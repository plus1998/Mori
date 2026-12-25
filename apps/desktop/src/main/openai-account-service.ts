import { listCodexModelCatalog } from "@eco/runtime";
import { AccountWakeBatches } from "./account-wake-batches";
import { isSharedCodexAccountId, type SharedCodexAccountProvider, type SharedCodexTokens } from "../shared/codex-account-sharing";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { startSocksToHttpBridge, type SocksHttpBridge } from "./socks-http-bridge";
import type { AccountUsageRecord } from "./account-usage-store";
import type { WakeModelPricing } from "../shared/account-wake-model";
import type {
  CodexDesktopAccountSyncResult,
  CodexDesktopAccountSyncState,
  CodexDesktopExternalChange,
  CodexDesktopRestartResult,
  OpenAIAccount as OpenAIAccountShared,
  OpenAIAccountCreateInput,
  OpenAIAccountDetails,
  OpenAIAccountProxyConfig,
  OpenAIAccountProxyMode,
  OpenAIAccountQuota,
  OpenAIAccountImageQuota,
  OpenAIAccountSubscription,
  OpenAIAccountUpdateInput,
  OpenAIAccountWakeResult,
} from "../shared/openai-account";
import {
  buildAccessOnlyCodexAuthJson,
  describeCredentialsStoreIssue,
  inspectOfficialCodexCredentialsStore,
  needsProactiveDesktopRefresh,
  readOfficialCodexAuthJson,
  resolveOfficialCodexHomeDir,
  restartOfficialCodexDesktopApp,
  summarizeOfficialCodexAuthJson,
  writeOfficialCodexAuthJson,
} from "./codex-desktop-sync";
import { OpenAIAccountStore, type OpenAIAccountMetadata } from "./openai-account-store";
import { startCodexBrowserLogin, type CodexBrowserLogin } from "./codex-browser-login";
import {
  withIsolatedCodexAccountClient,
  readCodexAccountQuota,
  type CodexQuotaClient,
} from "./codex-account-quota";
import { CodexQuotaRefreshPolicy, type QuotaRefreshReason } from "./codex-quota-refresh-policy";
import { mergeCodexQuotaUpdate } from "./codex-quota-update";
import { wakeCodexAccount } from "./codex-account-wake";
import { isCodexReauthenticationRequired } from "./codex-reauthentication";
import { queryReadonlyAccountQuotas, readReadonlyQuota, ReadonlyQuotaError, redactAccountSummaryStrings } from "./readonly-account-quota";
import {
  resolveCodexProxyUrl,
  type CodexProxyEnvironment,
  type SystemProxyResolver,
} from "./codex-proxy";

export type { OpenAIAccount, OpenAIAccountQuota } from "../shared/openai-account";

/**
 * OpenAI Account Management Service
 *
 * Stores account data and raw auth.json content in eco-coding.sqlite. The
 * Main-process credential operations own refresh tokens. Each conversation
 * selects an account explicitly and receives only that account’s access token.
 *
 * Directory structure:
 *   <userData>/eco-coding.sqlite
 */

type OpenAIAccount = OpenAIAccountShared;
type MetadataReader<T> = (account: OpenAIAccountDetails, accessToken: string, chatgptAccountId: string) => Promise<T>;

export interface OpenAIAccountLoginResult {
  success: boolean;
  message: string;
}

export interface CodexDesktopSyncOptions {
  codexHomeDir?: string;
  restartApp?: () => Promise<CodexDesktopRestartResult>;
  maintenanceIntervalMs?: number;
}

const ACCOUNT_ID_PATTERN = /^oa_[A-Za-z0-9_-]+$/;

function assertProxyMode(value: unknown): asserts value is OpenAIAccountProxyMode | undefined {
  if (value !== undefined && value !== "system" && value !== "direct" && value !== "manual") {
    throw new Error("账号代理模式无效。");
  }
}

function parseAuthJson(content: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("JSON 格式无效");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("auth.json 必须是 JSON 对象");
  }
  const auth = parsed as Record<string, unknown>;
  const tokens = typeof auth.tokens === "object" && auth.tokens !== null
    ? (auth.tokens as Record<string, unknown>)
    : undefined;
  const accessToken = tokens?.access_token ?? auth.access_token;
  const accountId = tokens?.account_id ?? auth.account_id;
  if (typeof accessToken !== "string" || !accessToken.trim() || typeof accountId !== "string" || !accountId.trim()) {
    throw new Error("格式无效：缺少 access_token 或 account_id");
  }
  return auth;
}

function contentFingerprint(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function decodeJwtExpiry(token: string): number | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof parsed.exp === "number" && Number.isFinite(parsed.exp) ? parsed.exp : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `auth.json`'s refresh stamp in integer microseconds. Codex can write fractional
 * ISO timestamps past millisecond precision; Date.parse alone would treat those
 * as equal and could choose the wrong credential copy.
 */
export function readAuthRefreshStamp(content: string): number | undefined {
  try {
    const parsed = JSON.parse(content) as { last_refresh?: unknown };
    if (typeof parsed.last_refresh !== "string") return undefined;
    const ms = Date.parse(parsed.last_refresh);
    if (Number.isNaN(ms)) return undefined;
    const fractional = parsed.last_refresh.match(/\.(\d+)(?=Z|[+-]\d{2}:?\d{2}$)/i)?.[1] ?? "";
    const microsWithinMillisecond = fractional.slice(3, 6).padEnd(3, "0");
    return ms * 1_000 + (microsWithinMillisecond ? Number(microsWithinMillisecond) : 0);
  } catch {
    return undefined;
  }
}

/** ChatGPT account id inside `auth.json` — the guard against copying tokens across accounts. */
export function readAuthAccountId(content: string): string | undefined {
  try {
    const auth = JSON.parse(content) as { account_id?: unknown; tokens?: { account_id?: unknown } };
    const accountId = auth.tokens?.account_id ?? auth.account_id;
    return typeof accountId === "string" ? accountId : undefined;
  } catch {
    return undefined;
  }
}

export { startSocksToHttpBridge } from "./socks-http-bridge";

async function cleanupLoginHome(codexHomeDir: string): Promise<void> {
  try {
    await fs.rm(codexHomeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    // Detached plugin downloads may outlive the app-server. Cleanup cannot
    // change the outcome of authorization or the SQLite transaction.
    console.warn("[codex-oauth] 登录临时目录清理失败", codexHomeDir, error);
  }
}

export class OpenAIAccountService {
  private sharedAccounts: SharedCodexAccountProvider | undefined;

  setSharedAccountProvider(provider: SharedCodexAccountProvider): void {
    this.sharedAccounts = provider;
  }

  private sharedProvider(): SharedCodexAccountProvider {
    if (!this.sharedAccounts) throw new Error("共享账号服务尚未连接，请检查 Supabase 同步服务。");
    return this.sharedAccounts;
  }
  private readonly accountsDir: string;
  private readonly mainCodexDir: string;
  private readonly databasePath: string;
  private store: OpenAIAccountStore | undefined;
  private readonly accountWork = new Map<string, Promise<void>>();
  private initialized = false;
  private backgroundStarted = false;
  private readSubscription: MetadataReader<OpenAIAccountSubscription> | undefined;
  private readonly codexExecutableProvider: () => string | undefined;
  private readonly activeLogins = new Map<string, CodexBrowserLogin>();
  private readonly updatesDuringRead = new Map<string, { params: unknown; at: number }[]>();
  private readonly quotaQueries = new Map<string, Promise<OpenAIAccountQuota>>();
  private readonly credentialRefreshes = new Map<string, Promise<void>>();
  private readonly refreshingAccounts = new Set<string>();
  private readonly wakeRequests = new Map<string, Promise<OpenAIAccountWakeResult>>();
  private readonly quotaRefreshPolicy = new CodexQuotaRefreshPolicy();
  private readonly officialCodexHomeDir: string;
  private readonly restartOfficialCodexAppFn: () => Promise<CodexDesktopRestartResult>;
  private readonly codexDesktopMaintenanceIntervalMs: number;
  private codexDesktopMaintenanceTimer: ReturnType<typeof setInterval> | undefined;
  private codexDesktopLastSyncedAt: string | undefined;
  private codexDesktopLastSyncError: string | undefined;
  private disposing = false;
  wakeBatches!: AccountWakeBatches;

  constructor(
    userDataDir: string,
    codexExecutable: string | (() => string | undefined) = () => undefined,
    private readonly onAccountsChanged?: () => void,
    private readonly resolveSystemProxy?: SystemProxyResolver,
    private readonly onUsage?: (record:AccountUsageRecord,aggregate:boolean) => void,
    private readonly runAccountClient: typeof withIsolatedCodexAccountClient = withIsolatedCodexAccountClient,
    private readonly resolveWakeModelPricing?: (modelId: string) => Promise<WakeModelPricing | null>,
    codexDesktopSync?: CodexDesktopSyncOptions,
  ) {
    this.accountsDir = path.join(userDataDir, "codex-accounts");
    this.mainCodexDir = path.join(userDataDir, "codex");
    this.databasePath = path.join(userDataDir, "eco-coding.sqlite");
    this.codexExecutableProvider = typeof codexExecutable === "string" ? () => codexExecutable : codexExecutable;
    this.officialCodexHomeDir = codexDesktopSync?.codexHomeDir ?? resolveOfficialCodexHomeDir(process.env, os.homedir(), userDataDir);
    this.restartOfficialCodexAppFn = codexDesktopSync?.restartApp ?? (() => restartOfficialCodexDesktopApp());
    this.codexDesktopMaintenanceIntervalMs = codexDesktopSync?.maintenanceIntervalMs ?? 60 * 60 * 1_000;
  }

  async initialize(options: {
    startBackground?: boolean;
    readSubscription?: MetadataReader<OpenAIAccountSubscription>;
  } = {}): Promise<void> {
    if (this.initialized) return;
    this.disposing = false;
    await fs.mkdir(this.accountsDir, { recursive: true });
    await fs.mkdir(this.mainCodexDir, { recursive: true });
    this.store = await OpenAIAccountStore.open(this.databasePath);
    try {
      await this.store.migrateLegacyFiles(this.accountsDir);
      const mainAuth = await this.readFileOrNull(path.join(this.mainCodexDir, "auth.json"));
      this.store.migrateSessionAccounts(mainAuth);
      if (mainAuth !== null) {
        const archive = path.join(path.dirname(this.accountsDir), "codex-accounts-archive");
        await fs.mkdir(archive, { recursive: true });
        await fs.rename(path.join(this.mainCodexDir, "auth.json"), path.join(archive, `global-auth-${Date.now()}.json`));
      }
      this.wakeBatches = new AccountWakeBatches({
        load: () => this.getStore().getWakeBatches(),
        save: (state) => this.getStore().setWakeBatches(state),
        accounts: () => this.getStore().list().map(({ id, name }) => ({ id, name })),
        wake: (id) => this.wakeAccount(id),
        changed: () => this.onAccountsChanged?.(),
      });
      this.initialized = true;
      this.readSubscription = options.readSubscription;
      if (options.startBackground !== false) this.startBackgroundWork();
    } catch (error) {
      this.initialized = false;
      this.store.close();
      this.store = undefined;
      throw error;
    }
  }

  startBackgroundWork(): void {
    if (this.backgroundStarted) return;
    this.backgroundStarted = true;
    this.wakeBatches.start();
    this.startCodexDesktopMaintenance();
    if (!this.readSubscription) return;
    // Keep the startup sweep off the critical path and limit simultaneous credential refreshes.
    const pending = this.getStore().list()
      .filter(account => account.authJson && (!account.subscription || account.subscription.status === "error"))
      .map(({ id, subscription }) => ({ id, retryError: subscription?.status === "error" }));
    const worker = async () => {
      while (!this.disposing) {
        const next = pending.pop();
        if (!next) return;
        await this.ensureSubscription(next.id, next.retryError);
      }
    };
    for (let i = 0; i < 3; i++) void worker();
  }

  private getStore(): OpenAIAccountStore {
    if (!this.store) throw new Error("OpenAI account service is not initialized");
    return this.store;
  }

  /** The runtime supplies its bound identity; notifications never initiate another RPC. */
  observeQuotaUpdate(accountId: string, chatgptAccountId: string, params: unknown): void {
    if (!this.store || this.disposing) return;
    try {
      if (params && typeof params === "object" && "accountId" in params &&
          params.accountId != null && params.accountId !== chatgptAccountId) return;
      if (isSharedCodexAccountId(accountId)) {
        this.sharedAccounts?.observeQuotaUpdate(accountId, chatgptAccountId, params);
        return;
      }
      const account = this.store.get(accountId);
      if (!account?.authJson || readAuthAccountId(account.authJson) !== chatgptAccountId) return;
      const quota = mergeCodexQuotaUpdate(account.quota, params, Date.now(), account.email ?? "");
      if (!quota || JSON.stringify(quota) === JSON.stringify(account.quota)) return;
      this.store.saveQuota(accountId, chatgptAccountId, quota);
      this.updatesDuringRead.get(accountId)?.push({ params, at: quota.fetchedAt });
      this.quotaRefreshPolicy.observeUpdate(accountId, contentFingerprint(account.authJson));
      this.onAccountsChanged?.();
    } catch (error) {
      console.error(`[codex-quota] Invalid quota update for ${accountId}:`, error);
    }
  }

  private runAccountWork<T>(accountId: string, operation: () => Promise<T>): Promise<T> {
    if (this.disposing) return Promise.reject(new Error("账号服务正在关闭。"));
    const work = (this.accountWork.get(accountId) ?? Promise.resolve()).then(operation);
    const tail = work.then(() => undefined, () => undefined);
    this.accountWork.set(accountId, tail);
    void tail.then(() => {
      if (this.accountWork.get(accountId) === tail) this.accountWork.delete(accountId);
    });
    return work;
  }

  private async readFileOrNull(filePath: string): Promise<string | null> {
    try {
      return await fs.readFile(filePath, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return null;
    }
  }

  async dispose(): Promise<void> {
    this.disposing = true;
    this.backgroundStarted = false;
    if (this.codexDesktopMaintenanceTimer) {
      clearInterval(this.codexDesktopMaintenanceTimer);
      this.codexDesktopMaintenanceTimer = undefined;
    }
    await this.wakeBatches?.stop();
    const logins = [...this.activeLogins.values()];
    for (const login of logins) login.cancel();
    await Promise.allSettled(logins.map((login) => login.result));
    await Promise.allSettled([...this.quotaQueries.values(), ...this.credentialRefreshes.values()]);
    await Promise.allSettled([...this.accountWork.values(), ...this.wakeRequests.values()]);
    this.store?.close();
    this.store = undefined;
    this.initialized = false;
  }

  private accountDir(accountId: string): string {
    if (!ACCOUNT_ID_PATTERN.test(accountId)) {
      throw new Error("Invalid OpenAI account id.");
    }
    const accountsRoot = path.resolve(this.accountsDir);
    const resolved = path.resolve(accountsRoot, accountId);
    if (path.dirname(resolved) !== accountsRoot) {
      throw new Error("OpenAI account path escapes the accounts directory.");
    }
    return resolved;
  }

  private async requireAccount(accountId: string) {
    this.accountDir(accountId);
    const account = this.getStore().get(accountId);
    if (!account) {
      throw new Error(`OpenAI account not found: ${accountId}`);
    }
    return account;
  }

  private readAuthState(authJson: string | null): OpenAIAccount["authState"] {
    if (!authJson) return "missing";
    const auth = parseAuthJson(authJson);
    const tokens = typeof auth.tokens === "object" && auth.tokens !== null
      ? (auth.tokens as Record<string, unknown>)
      : undefined;
    const accessToken = (tokens?.access_token ?? auth.access_token) as string;
    const expiresAt = decodeJwtExpiry(accessToken);
    if (expiresAt !== undefined && expiresAt * 1000 <= Date.now()) {
      const refreshToken = tokens?.refresh_token ?? auth.refresh_token;
      return typeof refreshToken === "string" && refreshToken.trim() ? "refreshable" : "expired";
    }
    return "configured";
  }

  private accountAuthState(accountId: string, authJson: string | null): OpenAIAccount["authState"] {
    if (!authJson) return "missing";
    if (this.getStore().getRejectedCredentialFingerprint(accountId) === contentFingerprint(authJson)) {
      return "reauthorization_required";
    }
    if (this.refreshingAccounts.has(accountId)) return "refreshing";
    return this.readAuthState(authJson);
  }

  private recordCredentialFailure(accountId: string, authJson: string, error: unknown): void {
    if (isCodexReauthenticationRequired(error)) {
      this.getStore().rejectCredentials(accountId, contentFingerprint(authJson));
    }
  }

  /** Refresh on demand; operations on the same account share one credential owner. */
  ensureAccountCredentials(accountId: string): Promise<void> {
    if (isSharedCodexAccountId(accountId)) return this.sharedProvider().getTokens(accountId).then(() => undefined);
    const existing = this.credentialRefreshes.get(accountId);
    if (existing) return existing;
    const work = this.runAccountWork(accountId, () => this.ensureAccountCredentialsUnlocked(accountId));
    this.credentialRefreshes.set(accountId, work);
    void work.finally(() => this.credentialRefreshes.delete(accountId)).catch(() => undefined);
    return work;
  }

  /** External runtimes never receive refresh tokens or write their own auth.json. */
  async getExternalChatGptTokens(accountId: string, previousAccessToken?: string, previousVersion?: string): Promise<{
    accessToken: string;
    chatgptAccountId: string;
    chatgptPlanType?: string;
  }> {
    if (isSharedCodexAccountId(accountId)) return this.sharedProvider().getTokens(accountId, previousAccessToken);
    const work = this.runAccountWork(accountId, async () => {
      await this.ensureAccountCredentialsUnlocked(accountId);
      let account = await this.requireAccount(accountId);
      const read = (raw: string | null) => {
        if (!raw) throw new Error("账号没有登录凭据。");
        const auth = JSON.parse(raw);
        const tokens = auth.tokens ?? auth;
        if (typeof tokens.access_token !== "string" || !tokens.access_token) throw new Error("账号缺少 access token。");
        const identity = readAuthAccountId(raw);
        if (!identity) throw new Error("账号凭据缺少 ChatGPT 账号身份。");
        return { accessToken: tokens.access_token as string, chatgptAccountId: identity };
      };
      let tokens = read(account.authJson);
      // A second waiter reuses a refresh already completed by the first. The existing
      // credential operation is the sole refresh-token owner for this account.
      if ((previousAccessToken && tokens.accessToken === previousAccessToken)
        || (previousVersion && contentFingerprint(tokens.accessToken) === previousVersion)) {
        const original = account.authJson!;
        try {
          await this.withAccountClient(accountId, client => client.request("account/read", { refreshToken: true }, { timeoutMs: 30_000 }));
        } catch (error) {
          this.recordCredentialFailure(accountId, original, error);
          this.onAccountsChanged?.();
          throw error;
        }
        account = await this.requireAccount(accountId);
        tokens = read(account.authJson);
        if (tokens.accessToken === previousAccessToken || (previousVersion && contentFingerprint(tokens.accessToken) === previousVersion)) throw new Error("Codex 尚未回写新的访问令牌，请重新登录或重试。");
      }
      return { ...tokens, ...(account.quota?.planType ? { chatgptPlanType: account.quota.planType } : {}) };
    });
    return work;
  }

  async getAccountProxyConfig(accountId: string): Promise<OpenAIAccountProxyConfig> {
    if (isSharedCodexAccountId(accountId)) return { mode: "system" };
    const account = await this.requireAccount(accountId);
    return { mode: account.proxyMode, ...(account.proxyUrl ? { proxyUrl: account.proxyUrl } : {}) };
  }

  private async ensureAccountCredentialsUnlocked(accountId: string): Promise<void> {
    const account = await this.requireAccount(accountId);
    const state = this.accountAuthState(accountId, account.authJson);
    if (state === "configured") return;
    if (state !== "refreshable") throw new Error("账号需要重新登录：没有可刷新的凭据，或刷新凭据已明确失效。");
    const original = account.authJson!;
    this.refreshingAccounts.add(accountId);
    this.onAccountsChanged?.();
    try {
      await this.withAccountClient(accountId, async (client) => {
        await client.request("account/read", { refreshToken: true }, { timeoutMs: 30_000 });
      });
      // Some Codex versions return account metadata even if refresh failed. The
      // reconciled credential copy, not the RPC acknowledgement, proves freshness.
      const updated = await this.requireAccount(accountId);
      if (this.readAuthState(updated.authJson) !== "configured") {
        throw new Error("Codex 尚未写回有效的新访问令牌，请重试刷新；现有登录凭据已保留。");
      }
    } catch (error) {
      this.recordCredentialFailure(accountId, original, error);
      throw error;
    } finally {
      this.refreshingAccounts.delete(accountId);
      this.onAccountsChanged?.();
    }
  }

  saveWebAuth(accountId: string, auth: import("../shared/openai-account").OpenAIAccountWebAuth | undefined, error?: string): void {
    this.getStore().saveWebAuth(accountId, auth, error);
    this.onAccountsChanged?.();
  }

  /** Only local accounts can be published as a credential owner. */
  async getShareableTokens(accountId: string, previousVersion?: string): Promise<SharedCodexTokens> {
    if (isSharedCodexAccountId(accountId)) throw new Error("远端账号不能再次共享。");
    const tokens = await this.getExternalChatGptTokens(accountId, undefined, previousVersion);
    const expiry = decodeJwtExpiry(tokens.accessToken);
    if (expiry === undefined || expiry * 1000 <= Date.now()) throw new Error("账号没有有效的访问令牌，请在主设备重新登录。");
    return { ...tokens, expiresAt: expiry * 1000, version: contentFingerprint(tokens.accessToken) };
  }

  /** List all local and explicitly authorized remote accounts. */
  async listAccounts(): Promise<OpenAIAccount[]> {
    const local = (await this.listLocalAccounts()).map(account => ({
      ...account, sharedWithDeviceCount: this.sharedAccounts?.sharedDeviceCount?.(account.id) ?? 0,
    }));
    return [...local, ...(this.sharedAccounts?.listAccounts() ?? [])];
  }

  async listLocalAccounts(): Promise<OpenAIAccount[]> {
    const store = this.getStore();
    const rejectedFingerprints = store.listRejectedCredentialFingerprints();
    const now = Date.now();
    return store.list().map((account) => {
      let authState: OpenAIAccount["authState"] = "missing";
      let lastLogin: string | undefined;
      let quotaRefresh: ReturnType<OpenAIAccountService["quotaState"]>;
      if (account.authJson) {
        const fingerprint = contentFingerprint(account.authJson);
        const parsedAuth = parseAuthJson(account.authJson);
        if (typeof parsedAuth.last_refresh === "string") lastLogin = parsedAuth.last_refresh;
        if (rejectedFingerprints.get(account.id) === fingerprint) {
          authState = "reauthorization_required";
        } else if (this.refreshingAccounts.has(account.id)) {
          authState = "refreshing";
        } else {
          const tokens = typeof parsedAuth.tokens === "object" && parsedAuth.tokens !== null
            ? (parsedAuth.tokens as Record<string, unknown>)
            : undefined;
          const accessToken = (tokens?.access_token ?? parsedAuth.access_token) as string;
          const expiresAt = decodeJwtExpiry(accessToken);
          if (expiresAt !== undefined && expiresAt * 1000 <= now) {
            const refreshToken = tokens?.refresh_token ?? parsedAuth.refresh_token;
            authState = typeof refreshToken === "string" && refreshToken.trim() ? "refreshable" : "expired";
          } else {
            authState = "configured";
          }
        }
        quotaRefresh = this.quotaRefreshPolicy.state(account.id, fingerprint);
      }
      const hasProfileData = Boolean(account.email || account.password || account.pickupUrl || account.twoFactorSecret);
      return {
        id: account.id,
        name: account.name,
        createdAt: account.createdAt,
        isLoggedIn: authState === "configured",
        ...(account.webAuth ? { webAuthEngine: account.webAuth.engine ?? "builtin" as const } : {}),
        webAuthState: account.webAuth
          ? account.webAuth.expiresAt > now + 60_000 ? "configured" : "refreshable"
          : account.webAuthError ? "reauthorization_required" : "missing",
        ...(account.webAuthError ? { webAuthError: account.webAuthError } : {}),
        authState,
        hasProfileData,
        profileFields: { email: Boolean(account.email), password: Boolean(account.password), pickupUrl: Boolean(account.pickupUrl), twoFactorSecret: Boolean(account.twoFactorSecret) },
        ...(account.email ? { email: account.email } : {}),
        proxyMode: account.proxyMode,
        ...(account.proxyUrl ? { proxyUrl: account.proxyUrl } : {}),
        ...(lastLogin ? { lastLogin } : {}),
        ...(account.quota ? { quota: account.quota } : {}),
        ...(quotaRefresh ? { quotaRefresh } : {}),
        imageGenerationEnabled: account.imageGenerationEnabled ?? false,
        ...(account.imageQuota ? { imageQuota: account.imageQuota } : {}),
        ...(account.subscription ? { subscription: account.subscription } : {}),
        ...(account.resetCredits ? { resetCredits: account.resetCredits } : {}),
      };
    });
  }

  /** Create a new account (just registers it, doesn't log in yet). */
  async createAccount(nameOrInput: string | OpenAIAccountCreateInput, proxyUrl?: string): Promise<OpenAIAccount> {
    const input: OpenAIAccountCreateInput = typeof nameOrInput === "string"
      ? { name: nameOrInput, ...(proxyUrl !== undefined ? { proxyUrl } : {}) }
      : nameOrInput;
    assertProxyMode(input.proxyMode);
    if ((input.proxyMode ?? (input.proxyUrl?.trim() ? "manual" : "system")) === "manual" && !input.proxyUrl?.trim()) {
      throw new Error("手动代理模式需要填写代理地址。");
    }
    const account = this.getStore().create(input);
    await fs.mkdir(this.accountDir(account.id), { recursive: true });
    this.onAccountsChanged?.();
    const authState = this.accountAuthState(account.id, account.authJson);
    return {
      id: account.id,
      name: account.name,
      createdAt: account.createdAt,
      isLoggedIn: authState === "configured",
      authState,
      hasProfileData: Boolean(account.email || account.password || account.pickupUrl || account.twoFactorSecret),
      profileFields: { email: Boolean(account.email), password: Boolean(account.password), pickupUrl: Boolean(account.pickupUrl), twoFactorSecret: Boolean(account.twoFactorSecret) },
      ...(account.email ? { email: account.email } : {}),
      proxyMode: account.proxyMode,
      ...(account.proxyUrl ? { proxyUrl: account.proxyUrl } : {}),
    };
  }

  /** Delete an account and its auth data. */
  async deleteAccount(accountId: string): Promise<void> {
    await this.requireAccount(accountId);
    const login = this.activeLogins.get(accountId);
    if (login) {
      login.cancel();
      await login.result;
    }
    // Keep the account registered if filesystem cleanup fails so deletion can be retried.
    // Chromium can finish a profile write after its final guest closes. Retry
    // transient ENOTEMPTY/EBUSY filesystem errors; persistent failures still reject.
    await fs.rm(this.accountDir(accountId), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.quotaRefreshPolicy.forget(accountId);
    const wasDesktopBound = this.getStore().getCodexDesktopAccountId() === accountId;
    this.getStore().delete(accountId);
    if (wasDesktopBound) {
      this.codexDesktopLastSyncedAt = undefined;
      this.codexDesktopLastSyncError = undefined;
    }
    this.onAccountsChanged?.();
  }

  async getBrowserDataPath(accountId: string): Promise<string> {
    await this.requireAccount(accountId);
    return path.join(this.accountDir(accountId), "browser");
  }

  /** Check if an account has a valid auth.json. */
  async isAccountLoggedIn(accountId: string): Promise<boolean> {
    if (isSharedCodexAccountId(accountId)) return this.sharedProvider().listAccounts().some(a => a.id === accountId && a.isLoggedIn);
    const account = await this.requireAccount(accountId);
    return this.accountAuthState(accountId, account.authJson) === "configured";
  }

  /** Start login for a specific account. */
  async startLogin(
    accountId: string,
  ): Promise<CodexBrowserLogin | null> {
    const account = await this.requireAccount(accountId);
    this.activeLogins.get(accountId)?.cancel();
    const codexExecutable = this.codexExecutableProvider();
    if (!codexExecutable) throw new Error("Codex CLI 未找到，仍可导入和编辑账号资料");
    const codexHomeDir = path.join(this.accountDir(accountId), `oauth-login-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    let bridge: { close: () => void } | undefined;
    try {
      let proxyUrl = await resolveCodexProxyUrl({
        mode: account.proxyMode,
        ...(account.proxyUrl ? { proxyUrl: account.proxyUrl } : {}),
      }, this.resolveSystemProxy);
      if (proxyUrl && new URL(proxyUrl).protocol.startsWith("socks")) {
        const socksBridge = await startSocksToHttpBridge(proxyUrl);
        bridge = socksBridge;
        proxyUrl = `http://127.0.0.1:${socksBridge.port}`;
      }
      const proxyEnvironment: CodexProxyEnvironment = proxyUrl
        ? { mode: "proxy", url: proxyUrl }
        : { mode: "direct" };
      const login = await startCodexBrowserLogin({
        executable: codexExecutable,
        codexHomeDir,
        proxy: proxyEnvironment,
        onAuthenticated: async (signal) => {
          let saveError: unknown;
          for (let attempt = 0; attempt < 5; attempt += 1) {
            signal.throwIfAborted();
            try {
              const content = await fs.readFile(path.join(codexHomeDir, "auth.json"), "utf8");
              signal.throwIfAborted();
              parseAuthJson(content);
              this.saveCredentialsAfterLogin(accountId, content);
              return;
            } catch (error) {
              saveError = error;
              if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 150));
            }
          }
          throw saveError;
        },
      });
      const result = login.result.then(async (result) => {
        const authPath = path.join(codexHomeDir, "auth.json");
        if (!result.success && await this.readFileOrNull(authPath) !== null) {
          return { ...result, message: `${result.message}。登录凭据已保留：${authPath}；可在恢复存储后重新保存 auth.json。` };
        }
        await cleanupLoginHome(codexHomeDir);
        return result;
      }).finally(() => {
        bridge?.close();
        if (this.activeLogins.get(accountId)?.result === result) this.activeLogins.delete(accountId);
      });
      const session = { ...login, result };
      this.activeLogins.set(accountId, session);
      return session;
    } catch (error) {
      bridge?.close();
      // A failed startup is not a completed login; preserve any credential file.
      if (await this.readFileOrNull(path.join(codexHomeDir, "auth.json")) === null) {
        await cleanupLoginHome(codexHomeDir);
      }
      throw error;
    }
  }

  async submitLoginCallback(accountId: string, loginId: string, callbackUrl: string): Promise<void> {
    const login = this.activeLogins.get(accountId);
    if (!login || login.loginId !== loginId) throw new Error("登录已结束或已过期，请重新生成授权链接");
    await login.submitCallback(callbackUrl);
  }

  cancelLogin(accountId: string, loginId: string): void {
    const login = this.activeLogins.get(accountId);
    if (login?.loginId === loginId) login.cancel();
  }

  private saveCredentialsAfterLogin(accountId: string, content: string): void {
    this.getStore().saveAuthJson(accountId, content);
    this.onAccountsChanged?.();
    if (this.getStore().getCodexDesktopAccountId() === accountId) {
      void this.syncBoundCodexDesktopAccount(accountId);
    }
    if (this.backgroundStarted) void this.ensureSubscription(accountId);
  }

  private startCodexDesktopMaintenance(): void {
    if (this.codexDesktopMaintenanceTimer) clearInterval(this.codexDesktopMaintenanceTimer);
    void this.maintainBoundCodexDesktopAccount();
    this.codexDesktopMaintenanceTimer = setInterval(() => {
      void this.maintainBoundCodexDesktopAccount();
    }, this.codexDesktopMaintenanceIntervalMs);
    this.codexDesktopMaintenanceTimer.unref?.();
  }

  private async inspectManagedCodexDesktopDiskState(): Promise<
    | { status: "managed" }
    | { status: "external_change"; change: CodexDesktopExternalChange }
  > {
    const store = this.getStore();
    const expectedFingerprint = store.getCodexDesktopManagedFingerprint();
    const diskContent = await readOfficialCodexAuthJson(this.officialCodexHomeDir);
    if (diskContent === null) {
      return { status: "external_change", change: { kind: "deleted" } };
    }
    if (expectedFingerprint && contentFingerprint(diskContent) !== expectedFingerprint) {
      const summary = summarizeOfficialCodexAuthJson(diskContent, "");
      return {
        status: "external_change",
        change: {
          kind: "modified",
          ...(summary.authMode ? { authMode: summary.authMode } : {}),
          ...(summary.email ? { email: summary.email } : {}),
          ...(summary.accountId ? { accountId: summary.accountId } : {}),
        },
      };
    }
    return { status: "managed" };
  }

  async getCodexDesktopSyncState(): Promise<CodexDesktopAccountSyncState> {
    const store = this.getStore();
    const rawAccountId = store.getCodexDesktopAccountId();
    const accountId = rawAccountId && store.get(rawAccountId) ? rawAccountId : null;
    const storedBackup = store.getCodexDesktopAuthBackup();
    const backup = storedBackup
      ? {
          backedUpAt: storedBackup.backedUpAt,
          ...(storedBackup.authMode ? { authMode: storedBackup.authMode } : {}),
          ...(storedBackup.email ? { email: storedBackup.email } : {}),
          ...(storedBackup.accountId ? { accountId: storedBackup.accountId } : {}),
        }
      : undefined;
    const authPath = path.join(this.officialCodexHomeDir, "auth.json");
    let credentialsStoreWarning: string | undefined;
    try {
      const storeInfo = await inspectOfficialCodexCredentialsStore(this.officialCodexHomeDir);
      const issue = describeCredentialsStoreIssue(storeInfo);
      credentialsStoreWarning = issue.blockingError ?? issue.warning;
    } catch (error) {
      credentialsStoreWarning = `无法读取官方 Codex 配置文件：${error instanceof Error ? error.message : String(error)}`;
    }
    let externalChange: CodexDesktopExternalChange | undefined;
    let diskReadError: string | undefined;
    // Never touch or inspect the user's auth.json unless Mori is actively managing it.
    if (accountId !== null) {
      try {
        const diskState = await this.inspectManagedCodexDesktopDiskState();
        if (diskState.status === "external_change") {
          externalChange = diskState.change;
        }
      } catch (error) {
        diskReadError = `无法读取官方 Codex auth.json：${error instanceof Error ? error.message : String(error)}`;
      }
    }
    const lastSyncError = diskReadError ?? this.codexDesktopLastSyncError;
    return {
      accountId,
      authPath,
      ...(backup ? { backup } : {}),
      ...(externalChange ? { externalChange } : {}),
      ...(credentialsStoreWarning ? { credentialsStoreWarning } : {}),
      ...(this.codexDesktopLastSyncedAt ? { lastSyncedAt: this.codexDesktopLastSyncedAt } : {}),
      ...(lastSyncError ? { lastSyncError } : {}),
    };
  }

  async setCodexDesktopAccount(accountId: string | null): Promise<CodexDesktopAccountSyncResult> {
    const authPath = path.join(this.officialCodexHomeDir, "auth.json");
    if (accountId === null) {
      const store = this.getStore();
      store.setCodexDesktopAccountId(null);
      store.setCodexDesktopManagedFingerprint(null);
      this.codexDesktopLastSyncError = undefined;
      this.onAccountsChanged?.();
      return { accountId: null, authPath };
    }
    if (isSharedCodexAccountId(accountId)) {
      throw new Error("共享账号缺少完整本地凭据（id_token），无法绑定到官方 Codex 桌面端。");
    }
    return this.runAccountWork(accountId, async () => {
      const storeInfo = await inspectOfficialCodexCredentialsStore(this.officialCodexHomeDir);
      const issue = describeCredentialsStoreIssue(storeInfo);
      if (issue.blockingError) {
        throw new Error(issue.blockingError);
      }

      const initialAccount = await this.requireAccount(accountId);
      const state = this.accountAuthState(accountId, initialAccount.authJson);
      if (state === "missing") {
        throw new Error("该账号尚未登录 Codex，请先登录。");
      }
      if (state === "expired" || state === "reauthorization_required") {
        throw new Error("该账号登录凭据已失效，请重新登录后再试。");
      }
      if (state === "refreshable") {
        await this.ensureAccountCredentialsUnlocked(accountId);
      } else if (initialAccount.authJson && needsProactiveDesktopRefresh(initialAccount.authJson)) {
        await this.forceRefreshAccountCredentialsUnlocked(accountId);
      }

      const freshAccount = await this.requireAccount(accountId);
      if (!freshAccount.authJson) {
        throw new Error("该账号没有可用的登录凭据，请先登录。");
      }
      const accessOnlyAuthJson = buildAccessOnlyCodexAuthJson(freshAccount.authJson);

      const store = this.getStore();
      let backedUpOriginal = false;
      const existingAuth = await readOfficialCodexAuthJson(this.officialCodexHomeDir);
      const managedFingerprint = store.getCodexDesktopManagedFingerprint();
      const isExternalDiskAuth =
        existingAuth !== null &&
        existingAuth.trim().length > 0 &&
        (!managedFingerprint || contentFingerprint(existingAuth) !== managedFingerprint);
      // Back up only when switching from an external (unmanaged or externally modified) auth.json.
      // Never overwrite an existing backup with Mori's own access-only file or an empty/deleted file.
      if (isExternalDiskAuth) {
        const backedUpAt = new Date().toISOString();
        const summary = summarizeOfficialCodexAuthJson(existingAuth, backedUpAt);
        store.setCodexDesktopAuthBackup({ content: existingAuth, ...summary });
        backedUpOriginal = true;
      }

      const writtenPath = await writeOfficialCodexAuthJson(this.officialCodexHomeDir, accessOnlyAuthJson);
      const syncedAt = new Date().toISOString();
      store.setCodexDesktopAccountId(accountId);
      store.setCodexDesktopManagedFingerprint(contentFingerprint(accessOnlyAuthJson));
      this.codexDesktopLastSyncedAt = syncedAt;
      this.codexDesktopLastSyncError = undefined;
      this.onAccountsChanged?.();
      return {
        accountId,
        accountName: freshAccount.name,
        authPath: writtenPath,
        ...(backedUpOriginal ? { backedUpOriginal: true } : {}),
        ...(issue.warning ? { warning: issue.warning } : {}),
        syncedAt,
      };
    });
  }

  async restoreCodexDesktopAuthBackup(): Promise<CodexDesktopAccountSyncResult> {
    const store = this.getStore();
    const backup = store.getCodexDesktopAuthBackup();
    if (!backup) {
      throw new Error("没有可恢复的原有 auth.json 备份。");
    }
    const storeInfo = await inspectOfficialCodexCredentialsStore(this.officialCodexHomeDir);
    const issue = describeCredentialsStoreIssue(storeInfo);
    const warning = issue.blockingError ?? issue.warning;
    const writtenPath = await writeOfficialCodexAuthJson(this.officialCodexHomeDir, backup.content);
    const syncedAt = new Date().toISOString();
    store.setCodexDesktopAccountId(null);
    store.setCodexDesktopManagedFingerprint(null);
    store.setCodexDesktopAuthBackup(null);
    this.codexDesktopLastSyncedAt = syncedAt;
    this.codexDesktopLastSyncError = undefined;
    this.onAccountsChanged?.();
    return {
      accountId: null,
      authPath: writtenPath,
      restoredBackup: true,
      ...(warning ? { warning } : {}),
      syncedAt,
    };
  }

  async restartCodexDesktopApp(): Promise<CodexDesktopRestartResult> {
    return this.restartOfficialCodexAppFn();
  }

  private async forceRefreshAccountCredentialsUnlocked(accountId: string): Promise<void> {
    const account = await this.requireAccount(accountId);
    if (!account.authJson) throw new Error("账号没有登录凭据。");
    const original = account.authJson;
    this.refreshingAccounts.add(accountId);
    this.onAccountsChanged?.();
    try {
      await this.withAccountClient(accountId, async (client) => {
        await client.request("account/read", { refreshToken: true }, { timeoutMs: 30_000 });
      });
      const updated = await this.requireAccount(accountId);
      if (this.readAuthState(updated.authJson) !== "configured") {
        throw new Error("Codex 尚未写回有效的新访问令牌，请重试刷新；现有登录凭据已保留。");
      }
    } catch (error) {
      this.recordCredentialFailure(accountId, original, error);
      throw error;
    } finally {
      this.refreshingAccounts.delete(accountId);
      this.onAccountsChanged?.();
    }
  }

  private async syncBoundCodexDesktopAccount(accountId: string): Promise<void> {
    if (this.disposing) return;
    try {
      await this.runAccountWork(accountId, () => this.syncCodexDesktopAccountUnlocked(accountId));
    } catch (error) {
      if (this.disposing) return;
      console.warn(`[codex-desktop-sync] 自动同步账号 ${accountId} 失败:`, error);
    }
  }

  private async syncCodexDesktopAccountUnlocked(accountId: string): Promise<void> {
    if (this.disposing || !this.store || this.store.getCodexDesktopAccountId() !== accountId) return;
    const account = this.store.get(accountId);
    if (!account?.authJson) return;
    try {
      const diskState = await this.inspectManagedCodexDesktopDiskState();
      if (diskState.status === "external_change") {
        this.codexDesktopLastSyncError = diskState.change.kind === "deleted"
          ? "检测到官方 Codex 的 auth.json 已被外部删除，Mori 已暂停自动同步。"
          : "检测到官方 Codex 的 auth.json 已被外部修改，Mori 已暂停自动覆盖同步。";
        this.onAccountsChanged?.();
        return;
      }
      const storeInfo = await inspectOfficialCodexCredentialsStore(this.officialCodexHomeDir);
      const issue = describeCredentialsStoreIssue(storeInfo);
      if (issue.blockingError) {
        throw new Error(issue.blockingError);
      }
      const accessOnlyAuthJson = buildAccessOnlyCodexAuthJson(account.authJson);
      await writeOfficialCodexAuthJson(this.officialCodexHomeDir, accessOnlyAuthJson);
      this.store.setCodexDesktopManagedFingerprint(contentFingerprint(accessOnlyAuthJson));
      this.codexDesktopLastSyncedAt = new Date().toISOString();
      this.codexDesktopLastSyncError = undefined;
    } catch (error) {
      this.codexDesktopLastSyncError = error instanceof Error ? error.message : String(error);
      console.warn(`[codex-desktop-sync] 写回官方 Codex auth.json 失败 (${accountId}):`, error);
    }
    this.onAccountsChanged?.();
  }

  /** Proactively refresh the desktop-bound account before official Codex's 8-day refresh window. */
  async maintainBoundCodexDesktopAccount(): Promise<void> {
    if (this.disposing || !this.store) return;
    const accountId = this.store.getCodexDesktopAccountId();
    if (!accountId || isSharedCodexAccountId(accountId)) return;
    try {
      await this.runAccountWork(accountId, async () => {
        if (this.disposing || !this.store || this.store.getCodexDesktopAccountId() !== accountId) return;
        const diskState = await this.inspectManagedCodexDesktopDiskState();
        if (diskState.status === "external_change") {
          this.codexDesktopLastSyncError = diskState.change.kind === "deleted"
            ? "检测到官方 Codex 的 auth.json 已被外部删除，Mori 已暂停自动同步。"
            : "检测到官方 Codex 的 auth.json 已被外部修改，Mori 已暂停自动覆盖同步。";
          this.onAccountsChanged?.();
          return;
        }
        const account = this.store.get(accountId);
        if (!account?.authJson) return;
        const state = this.accountAuthState(accountId, account.authJson);
        if (state === "refreshable") {
          await this.ensureAccountCredentialsUnlocked(accountId);
          await this.syncCodexDesktopAccountUnlocked(accountId);
        } else if (state === "configured" && needsProactiveDesktopRefresh(account.authJson)) {
          await this.forceRefreshAccountCredentialsUnlocked(accountId);
          await this.syncCodexDesktopAccountUnlocked(accountId);
        }
      });
    } catch (error) {
      if (this.disposing) return;
      this.codexDesktopLastSyncError = error instanceof Error ? error.message : String(error);
      console.warn(`[codex-desktop-sync] 后台续期失败 (${accountId}):`, error);
      this.onAccountsChanged?.();
    }
  }

  /** Manually set auth.json content for an account. */
  async setAuthJson(accountId: string, content: string): Promise<OpenAIAccountLoginResult> {
    await this.requireAccount(accountId);
    try {
      parseAuthJson(content);
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : "auth.json 格式无效" };
    }
    this.saveCredentialsAfterLogin(accountId, content);
    return { success: true, message: "auth.json 已保存" };
  }

  /** Get the raw auth.json content for an account. */
  async getAuthJsonContent(accountId: string): Promise<string | null> {
    if (isSharedCodexAccountId(accountId)) throw new Error("共享账号的完整凭据仅保存在主设备，无法在本机导出。");
    await this.requireAccount(accountId);
    return this.getStore().getAuthJson(accountId);
  }

  async getAccountDetails(accountId: string): Promise<OpenAIAccountDetails> {
    if (isSharedCodexAccountId(accountId)) {
      const account = this.sharedProvider().listAccounts().find(a => a.id === accountId);
      if (!account) throw new Error("共享账号不存在或已取消授权。");
      return { id: account.id, name: account.name, proxyMode: "system", createdAt: account.createdAt,
        updatedAt: account.createdAt, authJson: null, ...(account.quota ? { quota: account.quota } : {}) };
    }
    const account = await this.requireAccount(accountId);
    const quotaRefresh = this.quotaState(account.id, account.authJson);
    return { ...account, ...(quotaRefresh ? { quotaRefresh } : {}) };
  }

  private quotaState(accountId: string, authJson: string | null) {
    return authJson ? this.quotaRefreshPolicy.state(accountId, contentFingerprint(authJson)) : undefined;
  }

  /** Update account metadata and optional profile fields; empty strings explicitly clear. */
  async updateAccount(inputOrId: OpenAIAccountUpdateInput | string, name?: string, proxyUrl?: string): Promise<{ success: boolean }> {
    let input: OpenAIAccountUpdateInput;
    if (typeof inputOrId === "string") {
      const existing = await this.requireAccount(inputOrId);
      input = {
        accountId: inputOrId,
        name: name ?? existing.name,
        email: existing.email ?? "",
        password: existing.password ?? "",
        pickupUrl: existing.pickupUrl ?? "",
        twoFactorSecret: existing.twoFactorSecret ?? "",
        ...(proxyUrl !== undefined ? { proxyUrl } : {}),
      };
    } else {
      input = inputOrId;
    }
    const existing = await this.requireAccount(input.accountId);
    assertProxyMode(input.proxyMode);
    const effectiveManualProxy = input.proxyUrl !== undefined
      ? input.proxyUrl.trim()
      : existing.proxyMode === "manual"
        ? existing.proxyUrl?.trim()
        : undefined;
    if (input.proxyMode === "manual" && !effectiveManualProxy) {
      throw new Error("手动代理模式需要填写代理地址。");
    }
    this.getStore().update(input);
    this.onAccountsChanged?.();
    return { success: true };
  }

  importAccounts(input: string): { added: number; updated: number } {
    const result = this.getStore().importProfiles(input);
    this.onAccountsChanged?.();
    return result;
  }

  async setImageGenerationEnabled(accountId: string, enabled: boolean): Promise<void> {
    await this.requireAccount(accountId);
    this.getStore().setImageGenerationEnabled(accountId, enabled);
    this.onAccountsChanged?.();
  }

  saveImageQuota(accountId: string, authJson: string, quota: OpenAIAccountImageQuota): void {
    this.getStore().saveImageQuota(accountId, authJson, quota);
    this.onAccountsChanged?.();
  }

  isLoginSubagentAccountAvailable(accountId: string): boolean | undefined {
    if (isSharedCodexAccountId(accountId)) return undefined;
    try {
      const authJson = this.getStore().get(accountId)?.authJson;
      return Boolean(authJson && readAuthAccountId(authJson) &&
        !["missing", "expired", "reauthorization_required"].includes(this.accountAuthState(accountId, authJson)));
    } catch {
      // Credentials or the local keychain may be unreadable; that alone does
      // not prove that the ChatGPT account became disconnected.
      return undefined;
    }
  }

  async listUltrafastModels(accountId: string): Promise<string[]> {
    if (isSharedCodexAccountId(accountId)) {
      throw new Error("共享账号无法从本机确认超快模式资格。");
    }
    return this.runAccountWork(accountId, async () => {
      await this.ensureAccountCredentialsUnlocked(accountId);
      return this.withAccountClient(accountId, async (client) => {
        const models = await listCodexModelCatalog(client, { modelProvider: "openai" });
        return models.filter((model) => model.supportsUltrafast).map((model) => model.model);
      });
    });
  }

  queryQuota(accountId: string, reason: QuotaRefreshReason = "manual"): Promise<OpenAIAccountQuota> {
    if (isSharedCodexAccountId(accountId)) return this.sharedProvider().queryQuota(accountId);
    const existing = this.quotaQueries.get(accountId);
    if (existing) return existing;
    // Serialize credential operations until refreshed tokens are saved to SQLite.
    const work = this.runAccountWork(accountId, async () => {
      const account = await this.requireAccount(accountId);
      if (!account.authJson) throw new Error("该账号没有登录凭据，请先登录。");
      const credentials = contentFingerprint(account.authJson);
      const decision = this.quotaRefreshPolicy.check(accountId, credentials, account.quota, reason, account.subscription);
      if (decision !== "query") {
        if (account.quota) return account.quota;
        throw new Error("尚无额度数据，请手动刷新。");
      }
      return this.trackQuotaQuery(accountId, async () => {
        await this.ensureAccountCredentialsUnlocked(accountId);
        return this.queryQuotaUnlocked(accountId);
      });
    });
    // An unavailable quota endpoint is not an auth-file synchronization error.
    this.quotaQueries.set(accountId, work);
    void work.finally(() => this.quotaQueries.delete(accountId)).catch(() => undefined);
    return work;
  }

  async queryDispatchQuota(accountId: string): Promise<{ quota: OpenAIAccountQuota } & Pick<OpenAIAccount, "subscription">> {
    // The newly discovered end date can invalidate an otherwise fresh quota.
    await this.ensureSubscription(accountId);
    const quota = await this.queryQuota(accountId, "dispatch");
    if (isSharedCodexAccountId(accountId)) return { quota };
    // Read both from the same identity-checked record after any credential refresh.
    const account = await this.requireAccount(accountId);
    if (!account.quota) throw new Error("查询期间账号额度已失效，请重试。");
    return { quota: account.quota, ...(account.subscription ? { subscription: account.subscription } : {}) };
  }

  private async ensureSubscription(accountId: string, retryError = false): Promise<void> {
    const read = this.readSubscription;
    if (!read || isSharedCodexAccountId(accountId) || this.disposing) return;
    try {
      await this.runAccountWork(accountId, async () => {
        // Check inside the account queue so concurrent dispatch and login share the result.
        const account = this.getStore().get(accountId);
        if (!account?.authJson) return;
        if (account.subscription && (!retryError || account.subscription.status !== "error")) return;
        const state = this.accountAuthState(accountId, account.authJson);
        if (state !== "configured" && state !== "refreshable") return;
        await this.refreshAccountMetadataUnlocked(accountId, async (...args) => {
          try {
            return { subscription: await read(...args) };
          } catch {
            // Report transport failures in account settings. Retry on next launch or manually.
            return { subscription: { status: "error" } };
          }
        });
      });
    } catch (error) {
      console.warn(`[codex-subscription] 自动查询失败 ${accountId}:`, error);
    }
  }

  async refreshAccountSubscription(accountId: string): Promise<void> {
    const read = this.readSubscription;
    if (!read) throw new Error("订阅查询服务尚未初始化。");
    await this.refreshAccountMetadata(accountId, async (...args) => ({ subscription: await read(...args) }));
  }

  async refreshAccountMetadata(accountId: string, read: MetadataReader<OpenAIAccountMetadata>): Promise<void> {
    if (isSharedCodexAccountId(accountId)) throw new Error("请在主设备查询共享账号的订阅或重置卡。");
    await this.runAccountWork(accountId, () => this.refreshAccountMetadataUnlocked(accountId, read));
  }

  private async refreshAccountMetadataUnlocked(accountId: string, read: MetadataReader<OpenAIAccountMetadata>): Promise<void> {
    await this.ensureAccountCredentialsUnlocked(accountId);
    const account = await this.requireAccount(accountId);
    const chatgptAccountId = account.authJson && readAuthAccountId(account.authJson);
    if (!account.authJson || !chatgptAccountId) throw new Error("账号缺少 ChatGPT 登录凭据。");
    const auth = parseAuthJson(account.authJson);
    const tokens = auth.tokens as Record<string, unknown> | undefined;
    const accessToken = (tokens?.access_token ?? auth.access_token) as string;
    const metadata = await read(account, accessToken, chatgptAccountId);
    if (!this.getStore().saveAccountMetadata(accountId, account.authJson, metadata)) {
      throw new Error("查询期间账号凭据已变更，请重试。");
    }
    this.onAccountsChanged?.();
  }

  /** Assistant-only read capability. Never joins refresh, reconciliation, switching or writeback paths. */
  listAccountChoicesReadonly() {
    const accounts = this.getStore().listReadonlyQuotaAccounts();
    return redactAccountSummaryStrings(accounts.map((account) => {
      let authState: OpenAIAccount["authState"] | "invalid";
      try { authState = this.accountAuthState(account.id, account.authJson); }
      catch { authState = "invalid"; }
      return { accountId: account.id, label: account.name, authState, selectable: authState === "configured" };
    }), accounts);
  }

  async queryAllAccountQuotasReadonly(
    source: "live" | "cache" = "live",
    signal?: AbortSignal,
    accountIds?: ReadonlySet<string>,
  ) {
    const store = this.getStore();
    const accounts = accountIds
      ? store.listReadonlyQuotaAccounts().filter((account) => accountIds.has(account.id))
      : store.listReadonlyQuotaAccounts();
    return queryReadonlyAccountQuotas({
      accounts, source,
      ...(signal ? { signal } : {}),
      authUnchanged: (account) => store.readonlyQuotaAuthUnchanged(account.id, account.authJson),
      query: async (account) => {
        const executable = this.codexExecutableProvider();
        if (!executable) throw new ReadonlyQuotaError("runtime_unavailable");
        const codexHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-readonly-quota-"));
        let bridge: { close: () => void } | undefined;
        try {
          let proxyUrl = await resolveCodexProxyUrl({
            mode: account.proxyMode ?? (account.proxyUrl ? "manual" : "system"),
            ...(account.proxyUrl ? { proxyUrl: account.proxyUrl } : {}),
          }, this.resolveSystemProxy);
          if (proxyUrl && new URL(proxyUrl).protocol.startsWith("socks")) {
            const socksBridge = await startSocksToHttpBridge(proxyUrl);
            bridge = socksBridge;
            proxyUrl = `http://127.0.0.1:${socksBridge.port}`;
          }
          let refreshRequested = false;
          return await withIsolatedCodexAccountClient({
            executable, codexHomeDir, credentialsStore: "ephemeral",
            ...(signal ? { signal } : {}),
            proxy: proxyUrl ? { mode: "proxy", url: proxyUrl } : { mode: "direct" },
            onServerRequest: (method) => {
              if (method === "account/chatgptAuthTokens/refresh") {
                refreshRequested = true;
                throw new ReadonlyQuotaError("refresh_required");
              }
              throw new Error("只读额度查询拒绝服务端交互请求。");
            },
          }, async (client) => {
            try {
              const snapshot = await readReadonlyQuota(client, account.authJson!);
              if (refreshRequested) throw new ReadonlyQuotaError("refresh_required");
              return snapshot;
            } catch (error) {
              if (refreshRequested) throw new ReadonlyQuotaError("refresh_required");
              throw error;
            }
          });
        } finally {
          bridge?.close();
          await fs.rm(codexHomeDir, { recursive: true, force: true });
        }
      },
    });
  }

  private async trackQuotaQuery<T>(accountId: string, operation: () => Promise<T>): Promise<T> {
    const before = await this.requireAccount(accountId);
    if (!before.authJson) throw new Error("该账号没有登录凭据，请先登录。");
    const original = contentFingerprint(before.authJson);
    this.quotaRefreshPolicy.begin(accountId, original);
    const credentials = () => {
      const auth = this.getStore().get(accountId)?.authJson;
      // A replaced identity must not inherit the previous identity's request outcome.
      return auth && readAuthAccountId(auth) === readAuthAccountId(before.authJson!) ? contentFingerprint(auth) : original;
    };
    try {
      const result = await operation();
      this.quotaRefreshPolicy.succeed(accountId, credentials());
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const displayedError = isCodexReauthenticationRequired(error)
        ? new Error(`登录凭据已失效，请重新登录该账号。（${message}）`, { cause: error })
        : /\b401\b/u.test(message)
          ? new Error(`额度查询未获授权，请稍后重试。（${message}）`, { cause: error })
          : error;
      this.quotaRefreshPolicy.fail(accountId, credentials(), error, displayedError instanceof Error ? displayedError.message : undefined);
      this.recordCredentialFailure(accountId, before.authJson, error);
      throw displayedError;
    } finally {
      this.onAccountsChanged?.();
    }
  }

  /** Execute a reset and publish its required fresh read before releasing the auth queue. */
  async resetQuota<T>(accountId: string, operation: (client: CodexQuotaClient) => Promise<T>): Promise<T> {
    const work = this.runAccountWork(accountId, async () => {
      await this.ensureAccountCredentialsUnlocked(accountId);
      return this.trackQuotaQuery(accountId, async () => {
      let result!: T;
      await this.queryQuotaUnlocked(accountId, async (client, _refreshToken, expectedAccountId) => {
        const account = await this.requireAccount(accountId);
        // Invalidate before dispatch: a lost response could still have consumed a credit.
        if (account.authJson && readAuthAccountId(account.authJson) === expectedAccountId &&
            account.resetCredits && this.getStore().saveAccountMetadata(accountId, account.authJson, { resetCredits: null })) {
          this.onAccountsChanged?.();
        }
        result = await operation(client);
      });
      return result;
      });
    });
    return work;
  }

  getWakeModel(): string | null {
    return this.getStore().getWakeModel();
  }

  setWakeModel(modelId: string | null): void {
    this.getStore().setWakeModel(modelId);
  }

  wakeAccount(accountId: string): Promise<OpenAIAccountWakeResult> {
    const existing = this.wakeRequests.get(accountId);
    if (existing) return existing;
    const modelId = this.getWakeModel();
    const work = this.runAccountWork(accountId, async () => {
      await this.ensureAccountCredentialsUnlocked(accountId);
      let reply: string | undefined;
      let wakeFailure: { error: unknown } | undefined;
      try {
        await this.trackQuotaQuery(accountId, () => this.queryQuotaUnlocked(accountId, async (client, refreshToken, expectedAccountId) => {
          // Verify this account and renew expired credentials before spending any quota.
          await readCodexAccountQuota(client, refreshToken, expectedAccountId);
          try {
            reply = await wakeCodexAccount(
              client,
              modelId,
              90_000,
              this.onUsage ? { accountId, onUsage: this.onUsage } : undefined,
              this.resolveWakeModelPricing,
            );
          } catch (error) {
            // Finish the independent quota read, then report the model failure
            // outside trackQuotaQuery so it cannot poison quota errors/backoff.
            wakeFailure = { error };
          }
        }));
      } catch (error) {
        if (wakeFailure) throw wakeFailure.error;
        if (reply === undefined) throw error;
        return { reply, quotaError: error instanceof Error ? error.message : String(error) };
      }
      if (wakeFailure) throw wakeFailure.error;
      if (reply === undefined) throw new Error("Codex 唤醒未收到回复。");
      return { reply };
    });
    this.wakeRequests.set(accountId, work);
    void work.finally(() => this.wakeRequests.delete(accountId)).catch(() => undefined);
    return work;
  }

  private async queryQuotaUnlocked(
    accountId: string,
    beforeRead?: (client: CodexQuotaClient, refreshToken: boolean, expectedAccountId: string) => Promise<void>,
  ): Promise<OpenAIAccountQuota> {
    // Reads are serialized per account. Replay any concurrent pushes over the
    // full response so it can still supply metadata and omitted windows.
    const updates: { params: unknown; at: number }[] = [];
    const result = await this.withAccountClient(accountId, async (client, refreshToken, expectedAccountId) => {
      await beforeRead?.(client, refreshToken, expectedAccountId);
      this.updatesDuringRead.set(accountId, updates);
      const quota = await readCodexAccountQuota(client, beforeRead ? false : refreshToken, expectedAccountId);
      return { quota, expectedAccountId };
    }).finally(() => this.updatesDuringRead.delete(accountId));
    const { expectedAccountId } = result;
    let quota = result.quota;
    for (const update of updates) {
      const merged = mergeCodexQuotaUpdate(quota, update.params, Math.max(quota.fetchedAt, update.at));
      if (merged) quota = merged;
    }
    // Publish a new quota snapshot only after credential writeback also succeeds.
    try {
      this.getStore().saveQuota(accountId, expectedAccountId, quota);
    } catch (error) {
      throw new Error(`额度已获取，但保存缓存失败：${error instanceof Error ? error.message : String(error)}`);
    }
    return quota;
  }

  private async withAccountClient<T>(
    accountId: string,
    operation: (client: CodexQuotaClient, refreshToken: boolean, expectedAccountId: string, codexHomeDir: string) => Promise<T>,
  ): Promise<T> {
    const account = await this.requireAccount(accountId);
    if (!account.authJson) throw new Error("该账号没有登录凭据，请先登录。");
    const chatgptAccountId = readAuthAccountId(account.authJson);
    if (!chatgptAccountId) throw new Error("账号凭据缺少 ChatGPT 账号身份，请重新登录。");
    const refreshToken = ["expired", "refreshable"].includes(this.readAuthState(account.authJson));
    let result: T;
    {
      const executable = this.codexExecutableProvider();
      if (!executable) throw new Error("Codex CLI 未找到，无法访问账号。");
      const codexHomeDir = await fs.mkdtemp(path.join(this.accountsDir, `quota-${accountId}-`));
      let bridge: SocksHttpBridge | undefined;
      let preserveCredentials = false;
      try {
        await fs.writeFile(path.join(codexHomeDir, "auth.json"), account.authJson, { mode: 0o600 });
        let proxyUrl = await resolveCodexProxyUrl({
          mode: account.proxyMode,
          ...(account.proxyUrl ? { proxyUrl: account.proxyUrl } : {}),
        }, this.resolveSystemProxy);
        if (proxyUrl && new URL(proxyUrl).protocol.startsWith("socks")) {
          const socksBridge = await startSocksToHttpBridge(proxyUrl);
          bridge = socksBridge;
          proxyUrl = `http://127.0.0.1:${socksBridge.port}`;
        }
        try {
          result = await this.runAccountClient({
            executable, codexHomeDir,
            proxy: proxyUrl ? { mode: "proxy", url: proxyUrl } : { mode: "direct" },
          }, (client) => operation(client, refreshToken, chatgptAccountId, codexHomeDir));
        } catch (error) {
          const failure = bridge?.getLastFailure();
          if (!failure) throw error;
          throw new Error(`${error instanceof Error ? error.message : String(error)}；最近一次代理桥接失败：${failure.destination}，${failure.phase}，${failure.code}：${failure.message}`, { cause: error });
        } finally {
          const updatedAuth = await this.readFileOrNull(path.join(codexHomeDir, "auth.json"));
          if (updatedAuth !== null && updatedAuth !== account.authJson) {
            try {
              parseAuthJson(updatedAuth);
              if (readAuthAccountId(updatedAuth) !== chatgptAccountId) throw new Error("刷新后的账号身份不匹配");
              if (this.getStore().get(accountId)?.authJson !== account.authJson) throw new Error("查询期间账号凭据已变更");
              this.getStore().saveAuthJson(accountId, updatedAuth);
              await this.syncCodexDesktopAccountUnlocked(accountId);
              this.onAccountsChanged?.();
            } catch (error) {
              preserveCredentials = true;
              throw new Error(`账号操作后的凭据保存失败，新凭据已保留在 ${codexHomeDir}：${error instanceof Error ? error.message : String(error)}`);
            }
          }
        }
      } finally {
        bridge?.close();
        if (!preserveCredentials) await fs.rm(codexHomeDir, { recursive: true, force: true });
      }
    }
    return result;
  }
}
