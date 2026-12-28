import { antigravitySessionHome, prepareAntigravitySessionHome, type AntigravitySkillSession } from "./antigravity-session-skills";
import { watchChildStdin } from "@eco/runtime/child-stdin";
import { canReuseDispatchQuota } from "./dispatch-quota-refresh";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  AcpClient,
  AcpJsonRpcPeer,
  killChildProcessTree,
  parseAcpModelConfig,
  parseAcpThoughtLevelConfig,
  resolveAcpPermissionReject,
  spawnManagedProcess,
  wrapForWindowsShellScript,
  type ModelCostRates,
  type ParsedUsage,
} from "@eco/runtime";
import type { AccountProxyRoute } from "./grok-account-proxy";
import { webChatProxyConfig } from "../shared/web-chat-list";
import type {
  AntigravityAccount,
  AntigravityAccountDetails,
  AntigravityAccountInput,
  AntigravityAccountProfileFields,
  AntigravityAccountQuota,
  AntigravityLoginMode,
  AntigravityLoginStatus,
  AntigravityModelCatalog,
  AntigravityQuotaChange,
} from "../shared/ipc";
import {
  parseAntigravityAcpUsageMarkdown,
  parseAntigravityQuota,
  parseCachedAntigravityQuota,
} from "./antigravity-quota";
import type { AccountWakeBatchState, AccountWakeResult } from "../shared/account-wake-batch";
import { AccountWakeBatches } from "./account-wake-batches";
import type { AccountUsageRecord } from "./account-usage-store";
import { wakeAntigravityAccount } from "./antigravity-account-wake";
import { AntigravityPricingCache, type AntigravityPricingCacheOptions } from "./antigravity-pricing-cache";
import { lookupAntigravityApiPricing, type AntigravityApiPricing } from "../shared/antigravity-api-pricing";
import { readCliVersionOutputAsync } from "./packaged-runtime-executables";

export interface AntigravitySecretCodec {
  encrypt(plain: string): string;
  decrypt(encoded: string): string;
}

interface StoredAntigravityProfile {
  name: string;
  proxyMode: AntigravityAccountInput["proxyMode"];
  proxyUrl?: string;
  email?: string;
  encryptedPassword?: string;
  encryptedTwoFactorSecret?: string;
}

const AGY_USAGE_SUBCOMMAND_MIN_VERSION = "1.5.22";

function parseNumericSemver(version: string | undefined): [number, number, number] | undefined {
  if (!version) return undefined;
  const match = version.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isAntigravityVersionAtLeast(
  version: string | undefined,
  minimum: string,
): boolean {
  const actual = parseNumericSemver(version);
  const target = parseNumericSemver(minimum);
  if (!actual || !target) return false;
  for (let i = 0; i < 3; i += 1) {
    if (actual[i]! !== target[i]!) return actual[i]! > target[i]!;
  }
  return true;
}

/**
 * AGY >= 1.5.22 provides a dedicated `agy usage --json` subcommand that queries
 * account quota without creating a conversation while still honoring pre-subcommand
 * `--log-file` and `HOME` / `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` isolation.
 */
export function buildAntigravityQuotaArgs(logPath: string, cliVersion?: string): string[] {
  if (isAntigravityVersionAtLeast(cliVersion, AGY_USAGE_SUBCOMMAND_MIN_VERSION)) {
    return ["--log-file", logPath, "usage", "--json"];
  }
  return ["-p", "/usage", "--output-format", "json", "--print-timeout", "30s", "--sandbox", "--log-file", logPath];
}

interface AntigravityLaunchOptions {
  processPerSession?: boolean;
  colleagueHome?: string;
  skillSession?: AntigravitySkillSession;
}

const ACCOUNT_ID = /^agy_[0-9a-f-]{36}$/u;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function isAntigravityAccountId(id: unknown): id is `agy_${string}` {
  return typeof id === "string" && ACCOUNT_ID.test(id);
}
const PROFILE_READY = "verified";
const TOKEN_PATH = path.join("antigravity-cli", "antigravity-oauth-token");
const PROCESS_TIMEOUT = 10 * 60_000;
const STORAGE_MARKER = "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set";
const execFileAsync = promisify(execFile);

const MAX_RETAINED_MORI_LOG_FILES = 24;
const ANTIGRAVITY_POST_USAGE_QUOTA_COOLDOWN_MS = 3 * 60_000;
const INSTALL_AGY_ERROR = "Install the Antigravity CLI (agy).";
const WINDOWS_DEFAULT_PATHEXT = [".EXE", ".CMD", ".BAT", ".COM"] as const;
const WINDOWS_PASSTHROUGH_ENV_KEYS = [
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "SYSTEMDRIVE",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMMONPROGRAMFILES",
  "LOCALAPPDATA",
  "APPDATA",
  "OS",
  "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS",
  "USERNAME",
  "USERDOMAIN",
  "COMPUTERNAME",
] as const;
const POSIX_PASSTHROUGH_ENV_KEYS = [
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "SHELL",
] as const;

export interface FindAntigravityExecutableOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  pathImpl?: typeof path.posix | typeof path.win32;
  isExecutableFileSync?: (target: string) => boolean;
  isExecutableFileAsync?: (target: string) => Promise<boolean>;
}

let cachedAntigravityExecutable: { cacheKey: string; executable: string } | undefined;

export function clearAntigravityExecutableCacheForTests(): void {
  cachedAntigravityExecutable = undefined;
}

function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const direct = env[key];
  if (typeof direct === "string") return direct;
  const target = key.toUpperCase();
  for (const [entryKey, entryValue] of Object.entries(env)) {
    if (entryKey.toUpperCase() === target && typeof entryValue === "string") {
      return entryValue;
    }
  }
  return undefined;
}

function resolveWindowsExecutableNames(env: NodeJS.ProcessEnv): string[] {
  const configured = (readEnvCaseInsensitive(env, "PATHEXT") ?? "")
    .split(";")
    .map(ext => ext.trim())
    .filter(Boolean)
    .map(ext => (ext.startsWith(".") ? ext : `.${ext}`).toLowerCase());
  const ordered = [".exe", ...(configured.length > 0 ? configured : WINDOWS_DEFAULT_PATHEXT.map(ext => ext.toLowerCase()))];
  return [...new Set(ordered)].map(ext => `agy${ext}`);
}

function resolveAntigravityExecutableCandidates(options: FindAntigravityExecutableOptions = {}): {
  platform: NodeJS.Platform;
  cacheKey: string;
  candidates: string[];
} {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin" && platform !== "linux" && platform !== "win32") {
    return { platform, cacheKey: platform, candidates: [] };
  }
  const env = options.env ?? process.env;
  const pathApi = options.pathImpl ?? (platform === "win32" ? path.win32 : path.posix);
  const delimiter = platform === "win32" ? ";" : ":";
  const pathEnv = readEnvCaseInsensitive(env, "PATH") ?? "";
  const home = options.homeDir
    ?? (platform === "win32"
      ? (readEnvCaseInsensitive(env, "USERPROFILE")?.trim() || os.homedir())
      : (env.HOME?.trim() || os.homedir()));
  const localAppData = platform === "win32"
    ? (readEnvCaseInsensitive(env, "LOCALAPPDATA")?.trim() || (home ? pathApi.join(home, "AppData", "Local") : ""))
    : "";
  const pathExt = platform === "win32" ? (readEnvCaseInsensitive(env, "PATHEXT") ?? "") : "";
  const cacheKey = JSON.stringify([platform, pathEnv, localAppData, home, pathExt]);

  const rawLocations = [
    ...pathEnv.split(delimiter).map(location => location.trim()),
    ...(platform === "win32"
      ? [
          localAppData ? pathApi.join(localAppData, "agy", "bin") : "",
          home ? pathApi.join(home, ".local", "bin") : "",
        ]
      : platform === "darwin"
        ? [
            home ? pathApi.join(home, ".local", "bin") : "",
            "/opt/homebrew/bin",
            "/usr/local/bin",
          ]
        : [
            home ? pathApi.join(home, ".local", "bin") : "",
            "/usr/local/bin",
          ]),
  ];
  const uniqueLocations = [...new Set(rawLocations.filter(location => location && pathApi.isAbsolute(location)))];
  const names = platform === "win32" ? resolveWindowsExecutableNames(env) : ["agy"];
  const candidates: string[] = [];
  for (const location of uniqueLocations) {
    for (const name of names) {
      candidates.push(pathApi.join(location, name));
    }
  }
  return { platform, cacheKey, candidates };
}

function defaultIsExecutableFileSync(target: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = statSync(target);
    if (!stat.isFile()) return false;
    if (platform !== "win32") accessSync(target, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function defaultIsExecutableFileAsync(target: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return false;
    if (platform !== "win32") await fs.access(target, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findAntigravityExecutable(options?: FindAntigravityExecutableOptions): string | undefined {
  const { platform, cacheKey, candidates } = resolveAntigravityExecutableCandidates(options);
  if (!candidates.length) return undefined;
  const check = options?.isExecutableFileSync ?? ((target: string) => defaultIsExecutableFileSync(target, platform));
  const useCache = options === undefined;
  if (useCache && cachedAntigravityExecutable && cachedAntigravityExecutable.cacheKey === cacheKey) {
    if (check(cachedAntigravityExecutable.executable)) return cachedAntigravityExecutable.executable;
    cachedAntigravityExecutable = undefined;
  }
  const found = candidates.find(check);
  if (useCache && found) {
    cachedAntigravityExecutable = { cacheKey, executable: found };
  }
  return found;
}

export async function findAntigravityExecutableAsync(options?: FindAntigravityExecutableOptions): Promise<string | undefined> {
  const { platform, cacheKey, candidates } = resolveAntigravityExecutableCandidates(options);
  if (!candidates.length) return undefined;
  const check = options?.isExecutableFileAsync ?? ((target: string) => defaultIsExecutableFileAsync(target, platform));
  const useCache = options === undefined;
  if (useCache && cachedAntigravityExecutable && cachedAntigravityExecutable.cacheKey === cacheKey) {
    if (await check(cachedAntigravityExecutable.executable)) return cachedAntigravityExecutable.executable;
    cachedAntigravityExecutable = undefined;
  }
  for (const executable of candidates) {
    if (await check(executable)) {
      if (useCache) cachedAntigravityExecutable = { cacheKey, executable };
      return executable;
    }
  }
  return undefined;
}

export function buildAntigravityProcessEnv(
  home: string,
  proxyEnv: NodeJS.ProcessEnv,
  options: {
    platform?: NodeJS.Platform;
    baseEnv?: NodeJS.ProcessEnv;
    tmpDir?: string;
  } = {},
): NodeJS.ProcessEnv {
  const platform = options.platform ?? process.platform;
  const baseEnv = options.baseEnv ?? process.env;
  const tmpDir = options.tmpDir ?? os.tmpdir();
  const env: NodeJS.ProcessEnv = {};

  if (platform === "win32") {
    for (const key of WINDOWS_PASSTHROUGH_ENV_KEYS) {
      const value = readEnvCaseInsensitive(baseEnv, key);
      if (value !== undefined) env[key] = value;
    }
    env.HOME = home;
    env.USERPROFILE = home;
    const driveMatch = /^([A-Za-z]:)([\\/].*)$/u.exec(home);
    if (driveMatch) {
      env.HOMEDRIVE = driveMatch[1];
      env.HOMEPATH = driveMatch[2];
    }
    env.TEMP = tmpDir;
    env.TMP = tmpDir;
    env.TMPDIR = tmpDir;
  } else {
    env.PATH = baseEnv.PATH ?? "/usr/bin:/bin";
    for (const key of POSIX_PASSTHROUGH_ENV_KEYS) {
      const value = baseEnv[key];
      if (value !== undefined) env[key] = value;
    }
    env.HOME = home;
    env.TMPDIR = tmpDir;
  }

  env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = "1";
  for (const [key, value] of Object.entries(proxyEnv)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export function extractAntigravityCallbackCode(callbackUrl: string, authorizationUrl: string): string {
  const callback = URL.parse(callbackUrl);
  const authorization = new URL(authorizationUrl);
  const redirect = URL.parse(authorization.searchParams.get("redirect_uri") ?? "");
  if (
    !callback || !redirect || callback.origin !== redirect.origin || callback.pathname !== redirect.pathname ||
    callback.username || callback.password || callback.hash || callback.searchParams.has("error") ||
    callback.searchParams.get("state") !== authorization.searchParams.get("state") ||
    callback.searchParams.getAll("code").length !== 1
  ) {
    throw new Error("The returned URL does not match this Antigravity authorization.");
  }
  const code = callback.searchParams.get("code") ?? "";
  if (!code || /\s/u.test(code)) throw new Error("The returned URL has no valid authorization code.");
  return code;
}

export function resolveAntigravityPosixBrowserOpener(platform: NodeJS.Platform = process.platform): "open" | "xdg-open" {
  return platform === "darwin" ? "open" : "xdg-open";
}

// Newer agy versions serve the ACP sign-in page from their own loopback server.
export function isAntigravityAcpOnboardingUrl(url: URL): boolean {
  return url.protocol === "http:" && url.hostname === "127.0.0.1" && Boolean(url.port) &&
    !url.username && !url.password && url.pathname === "/onboarding" && !url.hash &&
    url.searchParams.size === 2 && url.searchParams.get("login") === "true" &&
    url.searchParams.get("acpOnboarding") === "1";
}

type Login = {
  id: string;
  status: AntigravityLoginStatus;
  controller: AbortController;
  submit?: (code: string) => void;
};

export class AntigravityAccounts {
  private login: Login | undefined;
  private readonly removingCredentials = new Set<string>();
  private readonly deletingSessions = new Set<string>();
  private readonly saving = new Set<string>();
  private readonly quotaRequests = new Map<string, Promise<AntigravityAccountQuota>>();
  private readonly quotaCache = new Map<string, AntigravityAccountQuota>();
  private readonly quotaEpoch = new Map<string, number>();
  private readonly warmQuotaRefreshInFlight = new Set<string>();
  private readonly lastWarmQuotaRefreshAttemptAt = new Map<string, number>();
  private readonly catalogRequests = new Map<string, Promise<AntigravityModelCatalog>>();
  private readonly catalogRefreshes = new Map<string, Promise<AntigravityModelCatalog>>();
  private readonly catalogCache = new Map<string, AntigravityModelCatalog>();
  private readonly profileNameCache = new Map<string, string>();
  private readonly wakeRequests = new Map<string, Promise<AccountWakeResult>>();
  private wakeBatchesInstance: AccountWakeBatches | undefined;
  private readonly pricingCache: AntigravityPricingCache;

  constructor(
    private readonly root: string,
    private readonly resolveProxyRoute: (profile: AntigravityAccountInput) => Promise<AccountProxyRoute>,
    private readonly onQuotaChange?: (event: AntigravityQuotaChange) => void,
    private readonly openCloakAuthSession?: (
      id: string,
      authUrl: string,
      options?: {
        onUrlObserved?: (url: string) => void;
        onClosed?: () => void;
      },
    ) => Promise<{ close: () => Promise<void> }>,
    private readonly secretCodec?: AntigravitySecretCodec,
    private readonly queryWarmAcpUsage?: (accountId: string, loginGeneration: string) => Promise<string | undefined>,
    private readonly onUsage?: (record: AccountUsageRecord, aggregate: boolean) => void,
    private readonly onWakeBatchesChanged?: () => void,
    pricingOptions?: Partial<AntigravityPricingCacheOptions> & { pricingCache?: AntigravityPricingCache },
  ) {
    this.pricingCache =
      pricingOptions?.pricingCache ??
      new AntigravityPricingCache({
        cachePath: pricingOptions?.cachePath ?? path.join(this.root, "pricing-cache-v1.json"),
        ...(pricingOptions?.pricingUrl && { pricingUrl: pricingOptions.pricingUrl }),
        ...(pricingOptions?.partnerPricingUrl && { partnerPricingUrl: pricingOptions.partnerPricingUrl }),
        ...(pricingOptions?.fetchImpl && { fetchImpl: pricingOptions.fetchImpl }),
        ...(pricingOptions?.now && { now: pricingOptions.now }),
        ...(pricingOptions?.fetchTimeoutMs !== undefined && { fetchTimeoutMs: pricingOptions.fetchTimeoutMs }),
      });
  }

  /** Resolve official API rates from the local Antigravity pricing cache without network calls. */
  resolveApiRates(
    modelId: string | undefined,
    usage: ParsedUsage,
    observedAt: number,
    isAggregate = false,
  ): Promise<ModelCostRates | null> {
    return this.pricingCache.resolveApiRates(modelId, usage, observedAt, isAggregate);
  }

  private writeJsonAtomicSync(fileName: string, value: unknown): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const target = path.join(this.root, fileName);
    const temp = path.join(this.root, `.${fileName}.${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
      renameSync(temp, target);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }

  getWakeModel(): string | null {
    const file = path.join(this.root, "wake-model.json");
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Antigravity 唤醒模型配置无效。");
    }
    const modelId = (parsed as { modelId?: unknown }).modelId;
    if (modelId === null || modelId === undefined || modelId === "") return null;
    if (typeof modelId !== "string") {
      throw new Error("Antigravity 唤醒模型配置无效。");
    }
    const trimmed = modelId.trim();
    return trimmed || null;
  }

  setWakeModel(modelId: string | null): void {
    if (modelId !== null && (typeof modelId !== "string" || !modelId.trim())) {
      throw new Error("唤醒模型不能为空。");
    }
    this.writeJsonAtomicSync("wake-model.json", {
      modelId: modelId === null ? null : modelId.trim(),
    });
  }

  private loadWakeBatches(): AccountWakeBatchState {
    const file = path.join(this.root, "wake-batches.json");
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { version: 1, batches: [] };
      }
      throw error;
    }
    return JSON.parse(raw) as AccountWakeBatchState;
  }

  private saveWakeBatches(state: AccountWakeBatchState): void {
    this.writeJsonAtomicSync("wake-batches.json", state);
  }

  private listWakeBatchAccountsSync(): { id: string; name: string }[] {
    let entries;
    try {
      entries = readdirSync(this.root, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    return entries
      .filter((entry) => entry.isDirectory() && ACCOUNT_ID.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name: id }) => {
        const dir = path.join(this.root, id);
        let rawProfile: string | undefined;
        try {
          rawProfile = readFileSync(path.join(dir, "profile.json"), "utf8");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        const stored =
          rawProfile !== undefined
            ? this.parseStoredProfile(JSON.parse(rawProfile))
            : { name: readFileSync(path.join(dir, "name"), "utf8") };
        return { id, name: stored.name.trim() || id };
      });
  }

  get wakeBatches(): AccountWakeBatches {
    if (!this.wakeBatchesInstance) {
      this.wakeBatchesInstance = new AccountWakeBatches({
        load: () => this.loadWakeBatches(),
        save: (state) => this.saveWakeBatches(state),
        accounts: () => this.listWakeBatchAccountsSync(),
        wake: (id) => this.wakeAccount(id),
        changed: () => this.onWakeBatchesChanged?.(),
      });
    }
    return this.wakeBatchesInstance;
  }

  startWakeBatches(): void {
    this.wakeBatches.start();
  }

  async stopWakeBatches(): Promise<void> {
    await this.wakeBatchesInstance?.stop();
    await Promise.allSettled([...this.wakeRequests.values()]);
  }

  wakeAccount(id: string): Promise<AccountWakeResult> {
    if (!isAntigravityAccountId(id)) {
      return Promise.reject(new Error("Antigravity account ID is invalid."));
    }
    const existing = this.wakeRequests.get(id);
    if (existing) return existing;

    const work = (async (): Promise<AccountWakeResult> => {
      const generation = await this.assertReady(id);
      const profile = await this.profile(id);
      const proxyEnv = (await this.proxyRoute(id)).env;
      if (profile.proxyMode === "manual" && !proxyEnv.HTTPS_PROXY) {
        throw new Error("Could not configure this Antigravity account’s manual proxy.");
      }
      const launch = await this.runtime(id, proxyEnv, generation);
      const selectedModelId = this.getWakeModel();
      const woke = await this.withConnection(
        launch,
        (peer, client, init) =>
          wakeAntigravityAccount({
            client,
            peer,
            init,
            workspace: launch.workspace,
            selectedModelId,
            resolveModelPricing: (modelId) =>
              this.pricingCache.resolveModelUnitPricingEnsuringLoaded(modelId),
            ...(this.onUsage ? { accounting: { accountId: id, onUsage: this.onUsage } } : {}),
          }),
        undefined,
        { rejectPermissions: true },
      );

      await this.deleteSession(id, generation, woke.sessionId).catch((error) => {
        console.error("[antigravity-wake] Cleanup failed:", error);
      });

      try {
        await this.queryQuota(id, true, generation);
      } catch (error) {
        return {
          reply: woke.reply,
          quotaError: error instanceof Error ? error.message : String(error),
        };
      }
      return { reply: woke.reply };
    })();

    this.wakeRequests.set(id, work);
    void work.finally(() => this.wakeRequests.delete(id)).catch(() => undefined);
    return work;
  }

  /** Collect deduplicated models from connected accounts' local disk caches without launching CLI. */
  async listCachedWakeModels(): Promise<{ id: string; displayName: string; apiPricing?: AntigravityApiPricing }[]> {
    const [accounts, cachedPricing] = await Promise.all([
      this.list(),
      this.pricingCache.getAllCachedPricing(),
    ]);
    const seen = new Map<string, string>();
    for (const account of accounts) {
      if (!account.connected || !account.loginGeneration) continue;
      const cacheFile = this.modelCatalogCacheFile(account.id, account.loginGeneration);
      let cached: AntigravityModelCatalog | undefined;
      try {
        cached = this.catalogCache.get(cacheFile) ?? await this.readModelCatalogCache(cacheFile);
      } catch {
        continue;
      }
      if (!cached) continue;
      for (const model of cached.models) {
        const modelId = model.id.trim();
        if (!modelId || seen.has(modelId)) continue;
        seen.set(modelId, model.displayName?.trim() || modelId);
      }
    }
    return [...seen.entries()]
      .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
      .map(([id, displayName]) => {
        const apiPricing = lookupAntigravityApiPricing(cachedPricing, id);
        return {
          id,
          displayName,
          ...(apiPricing && { apiPricing: structuredClone(apiPricing) }),
        };
      });
  }

  private accountDir(id: unknown): string {
    if (!isAntigravityAccountId(id)) throw new Error("Antigravity account ID is invalid.");
    return path.join(this.root, id);
  }

  resolveAccountDir(id: unknown): string | undefined {
    return isAntigravityAccountId(id) ? path.join(this.root, id) : undefined;
  }

  private async tokenExists(dir: string): Promise<boolean> {
    try {
      const file = await fs.lstat(path.join(dir, TOKEN_PATH));
      if (!file.isFile() || (process.platform !== "win32" && (file.mode & 0o077) !== 0)) {
        throw new Error("Antigravity token file permissions are unsafe.");
      }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  private async connected(dir: string): Promise<boolean> {
    try {
      await fs.access(path.join(dir, PROFILE_READY));
      return await this.tokenExists(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  private async readStoredProfile(id: unknown): Promise<StoredAntigravityProfile> {
    const dir = this.accountDir(id);
    const accountId = id as string;
    const raw = await fs.readFile(path.join(dir, "profile.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    const stored =
      raw !== undefined
        ? this.parseStoredProfile(JSON.parse(raw))
        : { name: await fs.readFile(path.join(dir, "name"), "utf8"), proxyMode: "system" as const };
    const trimmedName = stored.name.trim();
    if (trimmedName) this.profileNameCache.set(accountId, trimmedName);
    return stored;
  }

  cachedAccountLabel(id: unknown): string | undefined {
    return isAntigravityAccountId(id) ? this.profileNameCache.get(id) : undefined;
  }

  async accountLabel(id: unknown): Promise<string | undefined> {
    if (!isAntigravityAccountId(id)) return undefined;
    try {
      const stored = await this.readStoredProfile(id);
      return stored.name.trim() || undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.profileNameCache.delete(id);
        return undefined;
      }
      throw error;
    }
  }

  private profileFieldsFor(stored: StoredAntigravityProfile): AntigravityAccountProfileFields {
    return {
      email: Boolean(stored.email),
      password: Boolean(stored.encryptedPassword),
      twoFactorSecret: Boolean(stored.encryptedTwoFactorSecret),
    };
  }

  private toPublicProfile(stored: StoredAntigravityProfile): AntigravityAccountInput {
    return {
      name: stored.name,
      proxyMode: stored.proxyMode,
      ...(stored.proxyMode === "manual" && stored.proxyUrl ? { proxyUrl: stored.proxyUrl } : {}),
      ...(stored.email ? { email: stored.email } : {}),
    };
  }

  async profile(id: unknown): Promise<AntigravityAccountInput> {
    return this.toPublicProfile(await this.readStoredProfile(id));
  }

  async details(id: unknown): Promise<AntigravityAccountDetails> {
    this.accountDir(id);
    const accountId = id as string;
    const stored = await this.readStoredProfile(accountId);
    const decryptSecret = (encoded: string | undefined): string | undefined => {
      if (!encoded) return undefined;
      if (!this.secretCodec) {
        throw new Error("系统凭据加密不可用，无法读取账号密码或 2FA 密钥。");
      }
      return this.secretCodec.decrypt(encoded);
    };
    const password = decryptSecret(stored.encryptedPassword);
    const twoFactorSecret = decryptSecret(stored.encryptedTwoFactorSecret);
    return {
      id: accountId,
      name: stored.name,
      proxyMode: stored.proxyMode,
      ...(stored.proxyMode === "manual" && stored.proxyUrl ? { proxyUrl: stored.proxyUrl } : {}),
      ...(stored.email ? { email: stored.email } : {}),
      ...(password ? { password } : {}),
      ...(twoFactorSecret ? { twoFactorSecret } : {}),
    };
  }

  /** Full outbound route: env for the CLI plus the upstream it really traverses. */
  async proxyRoute(id: string): Promise<AccountProxyRoute> {
    return this.resolveProxyRoute(await this.profile(id));
  }

  async proxyEnv(id: string): Promise<NodeJS.ProcessEnv> {
    return (await this.proxyRoute(id)).env;
  }

  async list(): Promise<AntigravityAccount[]> {
    const entries = await fs.readdir(this.root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    return Promise.all(entries.filter(entry => entry.isDirectory() && ACCOUNT_ID.test(entry.name)).sort((a, b) =>
      a.name.localeCompare(b.name)).map(async ({ name: id }) => {
      const stored = await this.readStoredProfile(id);
      const profileFields = this.profileFieldsFor(stored);
      const hasProfileData = profileFields.email || profileFields.password || profileFields.twoFactorSecret;
      const dir = this.accountDir(id);
      const loginGeneration = !this.removingCredentials.has(id) && await this.connected(dir)
        ? await fs.readFile(path.join(dir, PROFILE_READY), "utf8").catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        })
        : undefined;
      const quota = loginGeneration ? await this.readCachedQuota(id, loginGeneration) : undefined;
      return {
        id,
        name: stored.name,
        proxyMode: stored.proxyMode,
        ...(stored.proxyMode === "manual" && stored.proxyUrl ? { proxyUrl: stored.proxyUrl } : {}),
        ...(stored.email ? { email: stored.email } : {}),
        hasProfileData,
        profileFields,
        connected: loginGeneration !== undefined,
        ...(loginGeneration ? { loginGeneration } : {}),
        ...(quota ? { quota } : {}),
      };
    }));
  }

  private parseBaseProfile(input: unknown): { name: string; proxyMode: AntigravityAccountInput["proxyMode"]; proxyUrl?: string } {
    if (!input || typeof input !== "object") throw new Error("Invalid Antigravity account.");
    const { name, proxyMode, proxyUrl } = input as Partial<AntigravityAccountInput>;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80) throw new Error("Enter an account name (1–80 characters).");
    if (proxyMode !== "system" && proxyMode !== "direct" && proxyMode !== "manual") throw new Error("Invalid Antigravity proxy mode.");
    if (proxyMode !== "manual") return { name: name.trim(), proxyMode };
    if (typeof proxyUrl !== "string" || !proxyUrl.trim() || webChatProxyConfig(proxyUrl.trim()).mode !== "fixed_servers") {
      throw new Error("Enter a proxy URL in manual mode.");
    }
    return { name: name.trim(), proxyMode, proxyUrl: proxyUrl.trim() };
  }

  private parseStoredProfile(input: unknown): StoredAntigravityProfile {
    const base = this.parseBaseProfile(input);
    const candidate = input as Partial<StoredAntigravityProfile>;
    const email = typeof candidate.email === "string" && candidate.email.trim() ? candidate.email.trim() : undefined;
    const encryptedPassword = typeof candidate.encryptedPassword === "string" && candidate.encryptedPassword
      ? candidate.encryptedPassword
      : undefined;
    const encryptedTwoFactorSecret = typeof candidate.encryptedTwoFactorSecret === "string" && candidate.encryptedTwoFactorSecret
      ? candidate.encryptedTwoFactorSecret
      : undefined;
    return {
      ...base,
      ...(email ? { email } : {}),
      ...(encryptedPassword ? { encryptedPassword } : {}),
      ...(encryptedTwoFactorSecret ? { encryptedTwoFactorSecret } : {}),
    };
  }

  private buildStoredProfileForSave(
    input: unknown,
    existing?: StoredAntigravityProfile,
  ): StoredAntigravityProfile {
    const base = this.parseBaseProfile(input);
    const raw = input as Partial<AntigravityAccountInput>;

    let email = existing?.email;
    if (raw.email !== undefined) {
      if (typeof raw.email !== "string") throw new Error("Invalid Antigravity email.");
      const trimmed = raw.email.trim();
      if (trimmed.length > 320) throw new Error("Antigravity email is too long.");
      email = trimmed || undefined;
    }

    const encryptSecret = (plain: string): string => {
      if (!this.secretCodec) {
        throw new Error("系统凭据加密不可用，无法保存账号密码或 2FA 密钥。");
      }
      return this.secretCodec.encrypt(plain);
    };

    let encryptedPassword = existing?.encryptedPassword;
    if (raw.password !== undefined) {
      if (typeof raw.password !== "string") throw new Error("Invalid Antigravity password.");
      if (raw.password.length > 1024) throw new Error("Antigravity password is too long.");
      encryptedPassword = raw.password ? encryptSecret(raw.password) : undefined;
    }

    let encryptedTwoFactorSecret = existing?.encryptedTwoFactorSecret;
    if (raw.twoFactorSecret !== undefined) {
      if (typeof raw.twoFactorSecret !== "string") throw new Error("Invalid Antigravity 2FA secret.");
      const trimmed = raw.twoFactorSecret.trim();
      if (trimmed.length > 512) throw new Error("Antigravity 2FA secret is too long.");
      encryptedTwoFactorSecret = trimmed ? encryptSecret(trimmed) : undefined;
    }

    return {
      ...base,
      ...(email ? { email } : {}),
      ...(encryptedPassword ? { encryptedPassword } : {}),
      ...(encryptedTwoFactorSecret ? { encryptedTwoFactorSecret } : {}),
    };
  }

  async save(input: unknown): Promise<AntigravityAccount> {
    if (!input || typeof input !== "object") throw new Error("Invalid Antigravity account.");
    const id = (input as AntigravityAccountInput).id;
    if (id !== undefined) {
      const dir = this.accountDir(id);
      if (this.accountMutationBusy(id)) throw new Error("Wait for the Antigravity account operation to finish.");
      this.saving.add(id);
      const temp = path.join(dir, `.profile-${randomUUID()}`);
      try {
        const existing = await this.readStoredProfile(id);
        const stored = this.buildStoredProfileForSave(input, existing);
        await fs.writeFile(temp, JSON.stringify(stored), { flag: "wx", mode: 0o600 });
        await fs.rename(temp, path.join(dir, "profile.json"));
        this.profileNameCache.set(id, stored.name);
        const profileFields = this.profileFieldsFor(stored);
        return {
          id,
          name: stored.name,
          proxyMode: stored.proxyMode,
          ...(stored.proxyMode === "manual" && stored.proxyUrl ? { proxyUrl: stored.proxyUrl } : {}),
          ...(stored.email ? { email: stored.email } : {}),
          hasProfileData: profileFields.email || profileFields.password || profileFields.twoFactorSecret,
          profileFields,
          connected: await this.connected(dir),
        };
      } finally {
        this.saving.delete(id);
        await fs.rm(temp, { force: true });
      }
    }
    const stored = this.buildStoredProfileForSave(input);
    const profileFields = this.profileFieldsFor(stored);
    const account: AntigravityAccount = {
      id: `agy_${randomUUID()}`,
      name: stored.name,
      proxyMode: stored.proxyMode,
      ...(stored.proxyMode === "manual" && stored.proxyUrl ? { proxyUrl: stored.proxyUrl } : {}),
      ...(stored.email ? { email: stored.email } : {}),
      hasProfileData: profileFields.email || profileFields.password || profileFields.twoFactorSecret,
      profileFields,
      connected: false,
    };
    const dir = this.accountDir(account.id);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const pending = await fs.mkdtemp(path.join(this.root, ".new-"));
    try {
      await fs.writeFile(path.join(pending, "profile.json"), JSON.stringify(stored), { mode: 0o600 });
      await fs.rename(pending, dir);
      this.profileNameCache.set(account.id, stored.name);
    } finally {
      await fs.rm(pending, { recursive: true, force: true });
    }
    return account;
  }

  async removeSessionHome(id: string, threadId: string) {
    await fs.rm(antigravitySessionHome(this.accountDir(id), threadId), { recursive: true, force: true });
  }

  private async launch(id: string, proxyEnv: NodeJS.ProcessEnv, { processPerSession = false, colleagueHome = "", skillSession }: AntigravityLaunchOptions = {}) {
    const executable = await findAntigravityExecutableAsync();
    if (!executable) throw new Error(INSTALL_AGY_ERROR);
    const dir = colleagueHome || this.accountDir(id);
    await this.profile(id);
    const cliDir = path.join(dir, "antigravity-cli");
    await fs.mkdir(cliDir, { mode: 0o700 })
      .catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    const normalizedRoot = this.root.replace(/\\/g, "/");
    if (colleagueHome) {
      await fs.copyFile(path.join(this.accountDir(id), TOKEN_PATH), path.join(dir, TOKEN_PATH), constants.COPYFILE_EXCL);
    }
    const settings = colleagueHome ? {
      toolPermission: "request-review",
      permissions: {
        deny: ["read_file(*)", "write_file(*)", "command(*)", "read_url(*)", "execute_url(*)"],
        allow: ["mcp(mori_mcp/*)"],
      },
    } : {
      toolPermission: "request-review",
      permissions: { deny: [`read_file(${normalizedRoot}/**)`, `write_file(${normalizedRoot}/**)`] },
    };
    await fs.writeFile(path.join(cliDir, "settings.json"), JSON.stringify(settings), { flag: "wx", mode: 0o600 })
      .catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    const workspace = path.join(dir, "login-workspace");
    const logs = path.join(dir, "mori-logs");
    await Promise.all([workspace, logs].map(folder => fs.mkdir(folder, { mode: 0o700 })
      .catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; })));
    const logName = `${randomUUID()}.log`;
    const logFile = path.join(logs, logName);
    await fs.writeFile(logFile, "", { flag: "wx", mode: 0o600 });
    void this.pruneOldLogs(logs, logName);
    const home = skillSession ? await prepareAntigravitySessionHome(dir, skillSession) : dir;
    const args = ["acp", "--gemini-dir", home, "--app-data-dir", path.relative(home, cliDir),
      "--sandbox", "--disable-telemetry", "--log-file", logFile];
    if (colleagueHome) args.push("--include-default-customizations=false");
    if (processPerSession) args.push("--process-per-session");
    const env = this.processEnv(home, proxyEnv);
    const verifyStorage = async (peer?: AcpJsonRpcPeer) => {
      // agy initializes credential storage on its first authenticated RPC.
      // A read-only list request emits the marker even for an unsigned-in account.
      if (peer) await peer.request("session/list", { cwd: workspace }).catch(() => {});

      // The ACP router writes only routing events. Its session/list worker
      // initializes credential storage and writes to <log-file>.<worker pid>.
      const storageLogs = processPerSession
        ? (await fs.readdir(logs)).filter(name => name.startsWith(`${logName}.`)).map(name => path.join(logs, name))
        : [logFile];
      for (const storageLog of storageLogs) {
        if ((await fs.readFile(storageLog, "utf8")).includes(STORAGE_MARKER)) return;
      }
      throw new Error("Antigravity could not verify isolated token storage. Use a supported agy version.");
    };
    return { executable, args, env, dir, workspace, verifyStorage };
  }

  private async pruneOldLogs(logsDir: string, activeLogPrefix: string): Promise<void> {
    try {
      const entries = await fs.readdir(logsDir, { withFileTypes: true });
      const candidates = entries
        .filter((entry) => entry.isFile() && !entry.name.startsWith(activeLogPrefix))
        .map((entry) => path.join(logsDir, entry.name));
      if (candidates.length <= MAX_RETAINED_MORI_LOG_FILES) return;
      const stats = await Promise.all(
        candidates.map(async (file) => {
          try {
            const stat = await fs.stat(file);
            return { file, mtimeMs: stat.mtimeMs };
          } catch {
            return undefined;
          }
        }),
      );
      const sorted = stats
        .filter((item): item is { file: string; mtimeMs: number } => Boolean(item))
        .sort((left, right) => right.mtimeMs - left.mtimeMs);
      const stale = sorted.slice(MAX_RETAINED_MORI_LOG_FILES);
      await Promise.all(stale.map((item) => fs.rm(item.file, { force: true }).catch(() => {})));
    } catch {
      // Best-effort log directory maintenance; never interrupt launch.
    }
  }

  private processEnv(home: string, proxyEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return buildAntigravityProcessEnv(home, proxyEnv);
  }

  private busy(id: string): boolean {
    return (this.login?.id === id && this.login.status.state === "pending") || this.removingCredentials.has(id) || this.saving.has(id);
  }

  private accountMutationBusy(id: string): boolean {
    return this.busy(id) || this.deletingSessions.has(id);
  }

  isAccountBusy(id: string): boolean {
    return this.accountMutationBusy(id);
  }

  hasActiveAccountMutations(): boolean {
    return (
      this.login?.status.state === "pending" ||
      this.removingCredentials.size > 0 ||
      this.deletingSessions.size > 0 ||
      this.saving.size > 0
    );
  }

  clearAccountCaches(id: string): void {
    if (!isAntigravityAccountId(id)) return;
    this.clearQuotaState(id);
  }

  async assertReady(id: string): Promise<string> {
    if (!await findAntigravityExecutableAsync()) throw new Error(INSTALL_AGY_ERROR);
    if (this.busy(id)) throw new Error("Wait for the Antigravity account operation to finish.");
    const dir = this.accountDir(id);
    if (!await this.connected(dir)) throw new Error("Sign in to this Antigravity account in Settings.");
    return fs.readFile(path.join(dir, PROFILE_READY), "utf8");
  }

  async assertThreadReady(id: string, generation: string | undefined): Promise<void> {
    if (await this.assertReady(id) !== (generation ?? "")) {
      throw new Error("This conversation belongs to a previous Antigravity CLI sign-in. Start a new conversation.");
    }
  }

  async runtime(id: string, proxyEnv: NodeJS.ProcessEnv, generation: string | undefined, options?: AntigravityLaunchOptions) {
    await this.assertThreadReady(id, generation);
    const launch = await this.launch(id, proxyEnv, options);
    await this.assertThreadReady(id, generation);
    return launch;
  }

  async deleteSession(
    id: string,
    generation: string | undefined,
    sessionId: string,
    options?: { allowRetiredGeneration?: boolean },
  ): Promise<void> {
    await this.deleteSessionsBatch(id, generation, [sessionId], options);
  }

  /**
   * Batch-delete Antigravity CLI sessions for a single account/generation using
   * `agy conversations clean --yes <id...>` in chunks instead of spawning one
   * CLI process per conversation.
   */
  async deleteSessionsBatch(
    id: string,
    generation: string | undefined,
    sessionIds: readonly string[],
    options?: { allowRetiredGeneration?: boolean; chunkSize?: number },
  ): Promise<{ deletedIds: string[]; skippedRetiredGeneration: boolean }> {
    const uniqueIds = [...new Set(sessionIds.map((value) => value.trim()))];
    if (uniqueIds.length === 0) {
      return { deletedIds: [], skippedRetiredGeneration: false };
    }
    for (const sessionId of uniqueIds) {
      if (!SESSION_ID.test(sessionId)) throw new Error("A full Antigravity session ID is required.");
    }
    const dir = this.accountDir(id);
    if (this.accountMutationBusy(id)) {
      throw new Error("Wait for the Antigravity account operation to finish.");
    }
    this.deletingSessions.add(id);
    try {
      const account = await fs.lstat(dir).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      // Account deletion removes the entire native session store.
      if (!account) return { deletedIds: uniqueIds, skippedRetiredGeneration: false };
      if (!account.isDirectory()) throw new Error("Antigravity account directory is invalid.");
      const currentGeneration = await fs.readFile(path.join(dir, PROFILE_READY), "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (currentGeneration === undefined || currentGeneration !== (generation ?? "")) {
        if (options?.allowRetiredGeneration) {
          // Never invoke `agy` against a newer login generation; allow Mori to
          // remove its stale thread metadata while keeping the active login isolated.
          return { deletedIds: uniqueIds, skippedRetiredGeneration: true };
        }
        throw new Error("This conversation belongs to a previous Antigravity CLI sign-in. Its native history cannot be deleted from the current account profile.");
      }
      const executable = await findAntigravityExecutableAsync();
      if (!executable) throw new Error(INSTALL_AGY_ERROR);
      const profile = await this.profile(id);
      const proxyEnv = (await this.resolveProxyRoute(profile)).env;
      if (profile.proxyMode === "manual" && !proxyEnv.HTTPS_PROXY) {
        throw new Error("Could not configure this Antigravity account’s manual proxy.");
      }
      const env = { ...this.processEnv(dir, proxyEnv), AGY_CLI_DISABLE_AUTO_UPDATE: "true" };
      const chunkSize = Math.max(1, Math.min(50, options?.chunkSize ?? 50));
      const deletedIds: string[] = [];

      // Partition into sessions visible on disk vs not visible on disk so a
      // chunk of live sessions usually succeeds in a single `agy` invocation.
      const onDisk = await this.listNativeSessionIds(id);
      const orderedIds = onDisk.size > 0
        ? [
            ...uniqueIds.filter((sessionId) => onDisk.has(sessionId)),
            ...uniqueIds.filter((sessionId) => !onDisk.has(sessionId)),
          ]
        : uniqueIds;

      for (let offset = 0; offset < orderedIds.length; offset += chunkSize) {
        let remaining = orderedIds.slice(offset, offset + chunkSize);
        while (remaining.length > 0) {
          const target = wrapForWindowsShellScript(executable, [
            "--gemini_dir", dir, "--app_data_dir", "antigravity-cli",
            "conversations", "clean", "--yes", ...remaining,
          ]);
          let output: string;
          try {
            const result = await execFileAsync(target.command, target.args, {
              cwd: dir,
              env,
              timeout: Math.min(60_000, Math.max(15_000, remaining.length * 1000)),
              windowsHide: true,
              ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
              maxBuffer: 2 * 1024 * 1024,
            });
            output = result.stdout;
          } catch (error) {
            const failure = error as { code?: unknown; killed?: boolean; stderr?: string };
            const notFoundMatch = failure.code === 1
              ? /^Error: conversation "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})" not found$/u.exec(
                  failure.stderr?.trim() ?? "",
                )
              : null;
            if (notFoundMatch && remaining.includes(notFoundMatch[1]!)) {
              // An accepted delete can be replayed after the CLI already removed this session.
              const missingId = notFoundMatch[1]!;
              deletedIds.push(missingId);
              remaining = remaining.filter((entry) => entry !== missingId);
              continue;
            }
            if (failure.killed) throw new Error("Antigravity session deletion timed out.");
            const exitCode = typeof failure.code === "number" ? ` (exit code ${failure.code})` : "";
            throw new Error(`Antigravity CLI could not delete the session${exitCode}.`);
          }
          if (!/^Deleted [1-9]\d* conversation\(s\), reclaimed /mu.test(output)) {
            throw new Error("Antigravity CLI did not confirm deletion. Close the session in Antigravity and retry.");
          }
          deletedIds.push(...remaining);
          break;
        }
      }
      return { deletedIds, skippedRetiredGeneration: false };
    } finally {
      this.deletingSessions.delete(id);
    }
  }

  /** Scan native `antigravity-cli` session UUIDs on disk for an account. */
  async listNativeSessionIds(id: string): Promise<Set<string>> {
    const cliDir = path.join(this.accountDir(id), "antigravity-cli");
    const ids = new Set<string>();
    const brainEntries = await fs.readdir(path.join(cliDir, "brain"), { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
    for (const entry of brainEntries) {
      if (entry.isDirectory() && SESSION_ID.test(entry.name)) {
        ids.add(entry.name);
      }
    }
    const convEntries = await fs.readdir(path.join(cliDir, "conversations"), { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
    for (const entry of convEntries) {
      if (!entry.isFile()) continue;
      const base = entry.name.replace(/\.[^.]+$/u, "");
      if (SESSION_ID.test(base)) {
        ids.add(base);
      }
    }
    return ids;
  }

  /**
   * Delete native Antigravity CLI sessions that are no longer linked to any
   * Mori conversation, using `agy conversations clean --yes` per idle account.
   */
  async cleanOrphanSessions(
    linkedSessionIdsByAccount: ReadonlyMap<string, ReadonlySet<string>>,
    allLinkedSessionIds: ReadonlySet<string>,
  ): Promise<{ deletedCount: number; errors: string[] }> {
    let topEntries: string[];
    try {
      topEntries = await fs.readdir(this.root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { deletedCount: 0, errors: [] };
      }
      throw error;
    }

    let deletedCount = 0;
    const errors: string[] = [];
    for (const accountId of topEntries) {
      if (!isAntigravityAccountId(accountId) || this.isAccountBusy(accountId)) {
        continue;
      }
      const dir = this.accountDir(accountId);
      const currentGeneration = await fs.readFile(path.join(dir, PROFILE_READY), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      if (!currentGeneration) continue;
      try {
        const nativeIds = await this.listNativeSessionIds(accountId);
        const keepForAccount = linkedSessionIdsByAccount.get(accountId);
        const orphanIds = [...nativeIds].filter(
          (sessionId) => !keepForAccount?.has(sessionId) && !allLinkedSessionIds.has(sessionId),
        );
        if (orphanIds.length === 0) continue;
        const result = await this.deleteSessionsBatch(accountId, currentGeneration, orphanIds);
        deletedCount += result.deletedIds.length;
      } catch (error) {
        errors.push(`${accountId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { deletedCount, errors };
  }

  private quotaCacheFile(id: string, generation: string): string {
    const key = createHash("sha256").update(generation).digest("hex");
    return path.join(this.accountDir(id), "antigravity-cli", `mori-quota-v1-${key}.json`);
  }

  private async readCachedQuota(id: string, generation: string): Promise<AntigravityAccountQuota | undefined> {
    const key = JSON.stringify([id, generation]);
    const inMemory = this.quotaCache.get(key);
    if (inMemory) return inMemory;
    const raw = await fs.readFile(this.quotaCacheFile(id, generation), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (raw === undefined) return undefined;
    let parsed: AntigravityAccountQuota | undefined;
    try {
      parsed = parseCachedAntigravityQuota(JSON.parse(raw));
    } catch {
      return undefined;
    }
    if (!parsed) return undefined;
    const latest = this.quotaCache.get(key);
    if (latest) return latest;
    this.quotaCache.set(key, parsed);
    return parsed;
  }

  private async writeCachedQuota(id: string, generation: string, quota: AntigravityAccountQuota): Promise<void> {
    const cacheFile = this.quotaCacheFile(id, generation);
    const pending = `${cacheFile}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(path.dirname(cacheFile), { recursive: true, mode: 0o700 });
      await fs.writeFile(pending, JSON.stringify(quota), { flag: "wx", mode: 0o600 });
      await this.assertThreadReady(id, generation);
      await fs.rename(pending, cacheFile);
    } catch {
      // Cache persistence is best-effort; in-memory state already holds the fetched quota.
    } finally {
      await fs.rm(pending, { force: true }).catch(() => {});
    }
  }

  private bumpQuotaEpoch(key: string): number {
    const next = (this.quotaEpoch.get(key) ?? 0) + 1;
    this.quotaEpoch.set(key, next);
    return next;
  }

  async queryQuota(id: unknown, force: boolean | "dispatch" = true, expectedGeneration?: string): Promise<AntigravityAccountQuota> {
    if (!isAntigravityAccountId(id)) throw new Error("Antigravity account ID is invalid.");
    const generation = await this.assertReady(id);
    if (expectedGeneration !== undefined && generation !== expectedGeneration) {
      throw new Error("Antigravity sign-in changed.");
    }
    const key = JSON.stringify([id, generation]);
    const existing = this.quotaRequests.get(key);
    if (existing) return existing;
    const epochBeforeRead = this.quotaEpoch.get(key) ?? 0;
    if (force !== true) {
      const cached = await this.readCachedQuota(id, generation);
      // Another dispatch or a manual refresh may have started while reading the disk cache.
      const pending = this.quotaRequests.get(key);
      if (pending) return pending;
      if (
        cached &&
        (this.quotaEpoch.get(key) ?? 0) === epochBeforeRead &&
        (force === false || canReuseDispatchQuota(cached))
      ) {
        return cached;
      }
    }
    const requestEpoch = this.quotaEpoch.get(key) ?? 0;
    const request = this.readQuota(id, generation).then(async quota => {
      if ((this.quotaEpoch.get(key) ?? 0) === requestEpoch) {
        this.quotaCache.set(key, quota);
        await this.writeCachedQuota(id, generation, quota);
        this.onQuotaChange?.({ accountId: id, loginGeneration: generation, quota });
      }
      return quota;
    }, error => {
      if ((this.quotaEpoch.get(key) ?? 0) === requestEpoch) {
        this.onQuotaChange?.({ accountId: id, loginGeneration: generation, error: error instanceof Error ? error.message : String(error) });
      }
      throw error;
    }).finally(() => {
      if (this.quotaRequests.get(key) === request) this.quotaRequests.delete(key);
    });
    this.quotaRequests.set(key, request);
    return request;
  }

  /**
   * Immediately evict cached quota when a live turn hits Antigravity individual
   * quota exhaustion, then start a forced refresh so dispatchers cannot pick the
   * exhausted account again from a stale pre-exhaustion snapshot.
   */
  async invalidateQuotaAfterExhaustion(
    id: unknown,
    expectedGeneration?: string,
  ): Promise<void> {
    if (!isAntigravityAccountId(id)) return;
    let generation: string;
    try {
      generation = await this.assertReady(id);
    } catch {
      return;
    }
    if (expectedGeneration !== undefined && generation !== expectedGeneration) return;

    const key = JSON.stringify([id, generation]);
    this.bumpQuotaEpoch(key);
    this.quotaCache.delete(key);
    this.quotaRequests.delete(key);
    this.lastWarmQuotaRefreshAttemptAt.delete(key);
    await fs.rm(this.quotaCacheFile(id, generation), { force: true }).catch(() => {});
    void this.queryQuota(id, true, generation).catch(() => {});
  }

  /**
   * Silent post-turn quota refresh triggered after an Antigravity turn records billed usage.
   * Uses ONLY an already-warm idle ACP >= 1.5.31 `/usage` session with a 3-minute per-account
   * cooldown, never spawns cold `agy usage --json`, and never surfaces background errors to UI.
   */
  async refreshQuotaAfterUsage(
    id: unknown,
    expectedGeneration?: string,
    options?: { cooldownMs?: number; now?: number },
  ): Promise<AntigravityAccountQuota | undefined> {
    if (!this.queryWarmAcpUsage || !isAntigravityAccountId(id)) return undefined;
    let generation: string;
    try {
      generation = await this.assertReady(id);
    } catch {
      return undefined;
    }
    if (expectedGeneration !== undefined && generation !== expectedGeneration) return undefined;

    const key = JSON.stringify([id, generation]);
    if (this.quotaRequests.has(key) || this.warmQuotaRefreshInFlight.has(key)) return undefined;

    const cooldownMs = options?.cooldownMs ?? ANTIGRAVITY_POST_USAGE_QUOTA_COOLDOWN_MS;
    const now = options?.now ?? Date.now();
    const cached = await this.readCachedQuota(id, generation);
    const lastAttemptAt = this.lastWarmQuotaRefreshAttemptAt.get(key) ?? 0;
    const lastActivityAt = Math.max(cached?.fetchedAt ?? 0, lastAttemptAt);
    if (lastActivityAt > 0 && now - lastActivityAt < cooldownMs) return undefined;

    const epoch = this.quotaEpoch.get(key) ?? 0;
    this.warmQuotaRefreshInFlight.add(key);
    this.lastWarmQuotaRefreshAttemptAt.set(key, now);
    try {
      const markdown = await this.queryWarmAcpUsage(id, generation);
      if (typeof markdown !== "string" || !markdown.trim()) return undefined;
      const quota = parseAntigravityAcpUsageMarkdown(markdown, options?.now ?? Date.now());
      await this.assertThreadReady(id, generation);
      if ((this.quotaEpoch.get(key) ?? 0) !== epoch) return undefined;
      this.quotaCache.set(key, quota);
      await this.writeCachedQuota(id, generation, quota);
      this.onQuotaChange?.({ accountId: id, loginGeneration: generation, quota });
      return quota;
    } catch {
      return undefined;
    } finally {
      this.warmQuotaRefreshInFlight.delete(key);
    }
  }

  private clearQuotaState(id: string): void {
    const prefix = `${JSON.stringify([id]).slice(0, -1)},`;
    for (const key of this.quotaCache.keys()) {
      if (key.startsWith(prefix)) this.quotaCache.delete(key);
    }
    for (const key of this.quotaRequests.keys()) {
      if (key.startsWith(prefix)) this.quotaRequests.delete(key);
    }
    for (const key of this.quotaEpoch.keys()) {
      if (key.startsWith(prefix)) this.bumpQuotaEpoch(key);
    }
    for (const key of this.lastWarmQuotaRefreshAttemptAt.keys()) {
      if (key.startsWith(prefix)) this.lastWarmQuotaRefreshAttemptAt.delete(key);
    }
    this.clearModelCatalogCache(id);
  }

  private clearModelCatalogCache(id: string): void {
    const dir = path.join(this.accountDir(id), "antigravity-cli");
    for (const cacheFile of this.catalogCache.keys()) {
      if (path.dirname(cacheFile) === dir) this.catalogCache.delete(cacheFile);
    }
  }

  private async readQuota(id: string, generation: string): Promise<AntigravityAccountQuota> {
    if (this.queryWarmAcpUsage) {
      await this.assertThreadReady(id, generation);
      try {
        const markdown = await this.queryWarmAcpUsage(id, generation);
        if (typeof markdown === "string" && markdown.trim()) {
          const parsed = parseAntigravityAcpUsageMarkdown(markdown, Date.now());
          await this.assertThreadReady(id, generation);
          return parsed;
        }
      } catch {
        // Fall back to `agy usage --json` when no warm ACP session is usable or output is unparseable.
      }
      await this.assertThreadReady(id, generation);
    }
    const executable = await findAntigravityExecutableAsync();
    if (!executable) throw new Error(INSTALL_AGY_ERROR);
    const profile = await this.profile(id);
    const proxyEnv = (await this.proxyRoute(id)).env;
    if (profile.proxyMode === "manual" && !proxyEnv.HTTPS_PROXY) {
      throw new Error("Could not configure this Antigravity account’s manual proxy.");
    }
    // Print mode uses ~/.gemini and does not accept ACP's --gemini-dir.
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-quota-"));
    try {
      const tokenPath = path.join(home, ".gemini", TOKEN_PATH);
      await fs.mkdir(path.dirname(tokenPath), { recursive: true, mode: 0o700 });
      await fs.copyFile(path.join(this.accountDir(id), TOKEN_PATH), tokenPath, constants.COPYFILE_EXCL);
      if (process.platform !== "win32") await fs.chmod(tokenPath, 0o600);
      await this.assertThreadReady(id, generation);
      const logPath = path.join(home, "usage.log");
      const versionProbe = await readCliVersionOutputAsync(executable).catch(() => undefined);
      const cliVersion = versionProbe?.ok ? versionProbe.version : undefined;
      const target = wrapForWindowsShellScript(
        executable,
        buildAntigravityQuotaArgs(logPath, cliVersion),
      );
      let stdout: string;
      try {
        ({ stdout } = await execFileAsync(target.command, target.args, {
          cwd: home,
          env: { ...this.processEnv(home, proxyEnv), AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
          timeout: 45_000,
          ...(process.platform !== "win32" ? { killSignal: "SIGKILL" as const } : {}),
          windowsHide: true,
          ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
          maxBuffer: 1024 * 1024,
        }));
      } catch (error) {
        const failure = error as { killed?: boolean; code?: unknown };
        if (failure.killed) throw new Error("Antigravity quota query timed out.");
        const exitCode = typeof failure.code === "number" ? ` (exit code ${failure.code})` : "";
        throw new Error(`Antigravity CLI could not query quota${exitCode}.`);
      }
      const log = await fs.readFile(logPath, "utf8");
      if (!log.includes(STORAGE_MARKER)) throw new Error("Antigravity could not verify isolated token storage for the quota query.");
      await this.assertThreadReady(id, generation);
      return parseAntigravityQuota(stdout, Date.now());
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  }

  /** Local-only lookup for a Harness switch. Never starts a CLI or refreshes credentials/catalogs. */
  async readCachedHarnessModels(id: unknown, loginGeneration?: unknown): Promise<AntigravityModelCatalog | null> {
    if (!isAntigravityAccountId(id)) throw new Error("Antigravity account ID is invalid.");
    const generation = await this.assertReady(id);
    if (typeof loginGeneration === "string" && loginGeneration !== generation) return null;
    const cacheFile = this.modelCatalogCacheFile(id, generation);
    const cached = this.catalogCache.get(cacheFile) ?? await this.readModelCatalogCache(cacheFile);
    if (!cached?.modelId || !cached.models.some((model) => model.id === cached.modelId)) return null;
    await this.assertThreadReady(id, generation);
    this.catalogCache.set(cacheFile, cached);
    return this.attachCachedPricing(cached);
  }

  async listModels(id: unknown, modelId?: unknown, force = false): Promise<AntigravityModelCatalog> {
    if (!isAntigravityAccountId(id)) throw new Error("Antigravity account ID is invalid.");
    if (modelId !== undefined && (typeof modelId !== "string" || !modelId.trim() || modelId.length > 256)) {
      throw new Error("Antigravity model ID is invalid.");
    }
    const generation = await this.assertReady(id);
    const cacheFile = this.modelCatalogCacheFile(id, generation, modelId);
    for (let refresh = this.catalogRefreshes.get(id); refresh; refresh = this.catalogRefreshes.get(id)) {
      const catalog = await refresh;
      await this.assertThreadReady(id, generation);
      if (modelId === undefined || modelId === catalog.modelId) return catalog;
    }
    if (force && modelId === undefined) {
      const refresh = this.refreshModelCatalog(id, generation, cacheFile)
        .finally(() => this.catalogRefreshes.delete(id));
      this.catalogRefreshes.set(id, refresh);
      return refresh;
    }
    const existing = this.catalogRequests.get(cacheFile);
    if (existing) return existing;
    const request = this.loadModelCatalog(id, generation, cacheFile, modelId)
      .finally(() => this.catalogRequests.delete(cacheFile));
    this.catalogRequests.set(cacheFile, request);
    return request;
  }

  private async loadModelCatalog(
    id: string, generation: string, cacheFile: string, modelId: string | undefined,
  ): Promise<AntigravityModelCatalog> {
    let cached = this.catalogCache.get(cacheFile) ?? await this.readModelCatalogCache(cacheFile);
    if (cached === undefined && modelId !== undefined) {
      const defaultFile = this.modelCatalogCacheFile(id, generation);
      const defaultCatalog = this.catalogCache.get(defaultFile) ?? await this.readModelCatalogCache(defaultFile);
      if (defaultCatalog?.modelId === modelId) cached = defaultCatalog;
    }
    if (!cached) return this.fetchModelCatalog(id, generation, cacheFile, modelId);
    await this.assertThreadReady(id, generation);
    this.catalogCache.set(cacheFile, cached);
    return this.attachCachedPricing(cached);
  }

  private async refreshModelCatalog(
    id: string, generation: string, cacheFile: string,
  ): Promise<AntigravityModelCatalog> {
    const dir = path.dirname(cacheFile);
    // Finish earlier writes before clearing the files so an older query cannot restore them.
    await Promise.allSettled([...this.catalogRequests]
      .filter(([file]) => path.dirname(file) === dir)
      .map(([, pending]) => pending));
    const catalog = await this.fetchModelCatalog(id, generation, cacheFile, undefined);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    await this.assertThreadReady(id, generation);
    this.clearModelCatalogCache(id);
    this.catalogCache.set(cacheFile, this.stripCatalogPricing(catalog));
    await Promise.all(entries
      .filter(entry => entry.isFile() && /^mori-models-v1-[a-f0-9]{64}\.json$/u.test(entry.name))
      .map(entry => path.join(dir, entry.name))
      .filter(file => file !== cacheFile)
      .map(file => fs.rm(file, { force: true })));
    return catalog;
  }

  private modelCatalogCacheFile(id: string, generation: string, modelId?: string): string {
    const key = createHash("sha256").update(JSON.stringify([generation, modelId])).digest("hex");
    return path.join(this.accountDir(id), "antigravity-cli", `mori-models-v1-${key}.json`);
  }

  private async readModelCatalogCache(cacheFile: string): Promise<AntigravityModelCatalog | undefined> {
    const cached = await fs.readFile(cacheFile, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (cached === undefined) return undefined;
    let catalog: AntigravityModelCatalog;
    try {
      catalog = JSON.parse(cached);
    } catch {
      throw new Error("Antigravity model cache is invalid. Refresh models.");
    }
    if (!Array.isArray(catalog?.models) || !catalog.models.length || !Array.isArray(catalog.thinkingLevels)) {
      throw new Error("Antigravity model cache is invalid. Refresh models.");
    }
    return catalog;
  }

  private async fetchModelCatalog(
    id: string, generation: string, cacheFile: string, modelId: string | undefined,
  ): Promise<AntigravityModelCatalog> {
    const launch = await this.runtime(id, await this.proxyEnv(id), generation);
    const catalog = await this.withConnection(launch, async (peer, client, init) => {
      const session = await client.newSession({ cwd: launch.workspace });
      try {
        const config = parseAcpModelConfig(session);
        if (!config?.models.length) throw new Error("Antigravity did not report any available models.");
        let result: unknown = session;
        if (modelId && modelId !== config.currentModelId) {
          result = await client.setConfigOption({ sessionId: session.sessionId, configId: config.configId, value: modelId });
          if (parseAcpModelConfig(result)?.currentModelId !== modelId) {
            throw new Error(`Antigravity did not apply model "${modelId}".`);
          }
        }
        const thinking = parseAcpThoughtLevelConfig(result);
        const selectedModelId = parseAcpModelConfig(result)?.currentModelId;
        return {
          models: config.models.map(model => ({
            id: model.modelId,
            displayName: model.name ?? model.modelId,
            default: model.modelId === config.currentModelId,
          })),
          ...(selectedModelId ? { modelId: selectedModelId } : {}),
          thinkingLevels: thinking?.options.map(({ value, name }) => ({ value, label: name ?? value })) ?? [],
          ...(thinking?.currentValue ? { currentThinkingLevel: thinking.currentValue } : {}),
        };
      } finally {
        if (init.agentCapabilities?.sessionCapabilities?.close) await peer.request("session/close", { sessionId: session.sessionId });
      }
    }, AbortSignal.timeout(30_000));
    await this.assertThreadReady(id, generation);
    const pending = `${cacheFile}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(pending, JSON.stringify(catalog), { flag: "wx", mode: 0o600 });
      await this.assertThreadReady(id, generation);
      await fs.rename(pending, cacheFile);
    } finally {
      await fs.rm(pending, { force: true });
    }
    this.catalogCache.set(cacheFile, catalog);
    await this.syncPricingForCatalog(catalog);
    return this.attachCachedPricing(catalog);
  }

  private async syncPricingForCatalog(catalog: AntigravityModelCatalog): Promise<void> {
    try {
      await this.pricingCache.syncForModels(catalog.models.map((model) => model.id));
    } catch (error) {
      console.error("[antigravity-pricing] Failed to refresh official pricing:", error);
    }
  }

  private async attachCachedPricing(catalog: AntigravityModelCatalog): Promise<AntigravityModelCatalog> {
    const cachedPricing = await this.pricingCache.getAllCachedPricing();
    return {
      ...catalog,
      models: catalog.models.map((model) => {
        const apiPricing = lookupAntigravityApiPricing(cachedPricing, model.id);
        return {
          ...model,
          ...(apiPricing && { apiPricing: structuredClone(apiPricing) }),
        };
      }),
      thinkingLevels: catalog.thinkingLevels.map((level) => ({ ...level })),
    };
  }

  private stripCatalogPricing(catalog: AntigravityModelCatalog): AntigravityModelCatalog {
    return {
      ...catalog,
      models: catalog.models.map(({ apiPricing: _apiPricing, ...model }) => model),
      thinkingLevels: catalog.thinkingLevels.map((level) => ({ ...level })),
    };
  }

  private async withConnection<T>(
    launch: Awaited<ReturnType<AntigravityAccounts["launch"]>>,
    cb: (peer: AcpJsonRpcPeer, client: AcpClient, init: Awaited<ReturnType<AcpClient["initialize"]>>) => Promise<T>,
    signal?: AbortSignal,
    options?: { rejectPermissions?: boolean },
  ): Promise<T> {
    signal?.throwIfAborted();
    const target = wrapForWindowsShellScript(launch.executable, launch.args);
    const { child } = spawnManagedProcess({
      command: target.command,
      args: target.args,
      env: launch.env,
      cwd: launch.workspace,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    child.stderr?.resume();
    const lines = createInterface({ input: child.stdout! });
    const peer = new AcpJsonRpcPeer({
      write: line => child.stdin!.write(line),
      onLine: callback => { lines.on("line", callback); },
    });
    const cancel = () => peer.dispose();
    signal?.addEventListener("abort", cancel, { once: true });
    watchChildStdin(child.stdin!, "acp.antigravity.probe", child.pid, error => peer.dispose(error));
    child.once("error", cancel);
    child.once("exit", cancel);
    const client = new AcpClient({
      peer,
      clientInfo: { name: "Mori", version: "1" },
      ...(options?.rejectPermissions
        ? {
            onRequestPermission: async (req) =>
              resolveAcpPermissionReject(req) ?? { outcome: { outcome: "cancelled" } },
          }
        : {}),
    });
    try {
      const init = await client.initialize();
      await launch.verifyStorage(peer);
      signal?.throwIfAborted();
      return await cb(peer, client, init);
    } finally {
      signal?.removeEventListener("abort", cancel);
      peer.dispose();
      lines.close();
      killChildProcessTree(child);
    }
  }

  start(id: unknown, mode: unknown, input?: unknown): void {
    this.accountDir(id);
    if (mode === "browser") {
      throw new Error("Antigravity 不支持内置浏览器登录，请使用 CloakBrowser 授权。");
    }
    if (
      typeof id !== "string" ||
      (mode !== "cloakbrowser" && mode !== "code" && mode !== "refresh-token")
    ) {
      throw new Error("Invalid Antigravity sign-in request.");
    }
    if (this.login?.status.state === "pending" || this.accountMutationBusy(id)) throw new Error("An Antigravity account operation is in progress.");
    const refreshToken = mode === "refresh-token" && typeof input === "string" ? input.trim() : "";
    if (mode === "refresh-token" && !/^[A-Za-z0-9._~+/=-]{1,4096}$/u.test(refreshToken)) {
      throw new Error("Enter a valid Antigravity refresh token.");
    }
    const login: Login = { id, status: { state: "pending" }, controller: new AbortController() };
    this.login = login;
    void this.signIn(login, mode, refreshToken);
  }

  status(id: unknown): AntigravityLoginStatus {
    if (!this.login || this.login.id !== id) return { state: "idle" };
    return this.login.status;
  }

  submit(id: unknown, input: unknown): void {
    const login = this.login;
    const value = typeof input === "string" ? input.trim() : "";
    if (!login || login.id !== id || !login.submit || login.status.state !== "pending" ||
      !login.status.authorizationUrl || !value || value.length > 4096 || /\s/u.test(value)) {
      throw new Error("Enter a valid Antigravity authorization code.");
    }
    let code = value;
    if (value.startsWith("http://") || value.startsWith("https://")) {
      code = extractAntigravityCallbackCode(value, login.status.authorizationUrl);
    }
    const send = login.submit;
    delete login.submit;
    login.status = { state: "pending" };
    send(code);
  }

  cancel(id?: unknown): void {
    if (id === undefined || this.login?.id === id) this.login?.controller.abort();
  }

  private async signIn(login: Login, mode: AntigravityLoginMode, refreshToken: string): Promise<void> {
    const signal = login.controller.signal;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      login.controller.abort();
    }, PROCESS_TIMEOUT);
    let attempted = false;
    try {
      const profile = await this.profile(login.id);
      const proxyEnv = (await this.proxyRoute(login.id)).env;
      if (profile.proxyMode === "manual" && !proxyEnv.HTTPS_PROXY) throw new Error("Could not configure this Antigravity account’s manual proxy.");
      const launch = await this.launch(login.id, proxyEnv);
      if (await this.tokenExists(launch.dir)) throw new Error("Sign out before switching this Antigravity account.");
      if (mode === "cloakbrowser") {
        attempted = true;
        if (process.platform === "win32") {
          // Verify isolated file storage before starting the Windows browser login process.
          await this.withConnection(launch, async () => {}, signal);
          await this.windowsBrowserLogin(login, await this.launch(login.id, proxyEnv));
        } else {
          await this.browserLogin(login, launch);
        }
      } else if (mode === "code") {
        attempted = true;
        // Check isolated storage before starting the code login process.
        await this.withConnection(launch, async () => {}, signal);
        await this.codeLogin(login, await this.launch(login.id, proxyEnv));
      } else {
        await this.withConnection(launch, async () => {}, signal);
        signal.throwIfAborted();
        const credential = { auth_method: "consumer", token: { refresh_token: refreshToken } };
        // agy treats this token as expired and obtains an access token on startup.
        const file = await fs.open(path.join(launch.dir, TOKEN_PATH), "wx", 0o600);
        attempted = true;
        try {
          await file.writeFile(JSON.stringify(credential));
        } finally {
          await file.close();
        }
      }
      await this.withConnection(await this.launch(login.id, proxyEnv), async (peer, client, init) => {
        if (!await this.tokenExists(launch.dir)) throw new Error("Antigravity did not save an isolated credential.");
        let sessionId: string;
        try {
          ({ sessionId } = await client.newSession({ cwd: launch.workspace }));
        } catch {
          if (mode === "refresh-token") {
            throw new Error("Antigravity could not authenticate using this refresh token.");
          }
          throw new Error("Antigravity saved a credential but could not open an authenticated ACP session.");
        }
        if (init.agentCapabilities?.sessionCapabilities?.close) await peer.request("session/close", { sessionId });
      }, signal);
      signal.throwIfAborted();
      await fs.writeFile(path.join(launch.dir, PROFILE_READY), randomUUID(), { mode: 0o600 });
      login.status = { state: "connected" };
    } catch (error) {
      if (attempted) {
        try {
          await fs.rm(path.join(this.accountDir(login.id), TOKEN_PATH), { force: true });
        } catch {
          login.status = { state: "failed", message: "Antigravity could not remove the credential from the incomplete sign-in." };
          return;
        }
      }
      const timeoutMessage = mode === "refresh-token"
        ? "Antigravity refresh token sign-in timed out."
        : "Antigravity authorization expired. Generate a new authorization link.";
      login.status = timedOut
        ? { state: "failed", message: timeoutMessage }
        : signal.aborted
        ? { state: "cancelled" }
        : { state: "failed", message: error instanceof Error ? error.message : "Antigravity sign-in failed." };
    } finally {
      clearTimeout(timer);
      login.controller.abort();
      delete login.submit;
    }
  }

  private async browserLogin(
    login: Login,
    launch: Awaited<ReturnType<AntigravityAccounts["launch"]>>,
  ): Promise<void> {
    const signal = login.controller.signal;
    signal.throwIfAborted();
    const openerDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-browser-login-"));
    const urlFile = path.join(openerDir, "url");
    const stop = new AbortController();
    const browserSignal = AbortSignal.any([signal, stop.signal]);
    let cloakSession: { close: () => Promise<void> } | undefined;
    try {
      // agy invokes `open` on macOS and `xdg-open` on Linux via PATH. Route just this login subprocess to Mori.
      const openerName = resolveAntigravityPosixBrowserOpener();
      await fs.writeFile(path.join(openerDir, openerName), [
        "#!/bin/sh",
        "umask 077",
        'printf "%s\\n" "$@" > "$MORI_AGY_AUTH_URL.tmp" && mv "$MORI_AGY_AUTH_URL.tmp" "$MORI_AGY_AUTH_URL"',
        "",
      ].join("\n"), { mode: 0o700 });
      const env = { ...launch.env, PATH: `${openerDir}${path.delimiter}${launch.env.PATH ?? ""}`, MORI_AGY_AUTH_URL: urlFile };
      await this.withConnection({ ...launch, env }, async (peer, _client, init) => {
        if (!init.authMethods?.some(method => method.id === "oauth-personal")) {
          throw new Error("This agy version does not advertise Google sign-in.");
        }
        await Promise.all([
          peer.request("authenticate", { methodId: "oauth-personal" }, PROCESS_TIMEOUT)
            .catch(() => { throw new Error("Google browser authorization did not complete."); }),
          (async () => {
            const url = await this.waitForBrowserAuthorizationUrl(urlFile, browserSignal);
            if (!this.openCloakAuthSession) {
              throw new Error("CloakBrowser 授权服务尚未就绪。");
            }
            const session = await this.openCloakAuthSession(login.id, url.href, {
              onClosed: () => login.controller.abort(),
            });
            if (browserSignal.aborted) {
              await session.close();
              browserSignal.throwIfAborted();
            }
            cloakSession = session;
          })(),
        ]);
      }, browserSignal);
    } finally {
      stop.abort();
      try {
        await cloakSession?.close();
      } finally {
        await fs.rm(openerDir, { recursive: true, force: true });
      }
    }
  }

  private async windowsBrowserLogin(
    login: Login,
    launch: Awaited<ReturnType<AntigravityAccounts["launch"]>>,
  ): Promise<void> {
    const signal = login.controller.signal;
    signal.throwIfAborted();
    const target = wrapForWindowsShellScript(launch.executable, [...launch.args, "--login"]);
    const { child } = spawnManagedProcess({
      command: target.command,
      args: target.args,
      env: { ...launch.env, SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" },
      cwd: launch.workspace,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    const stop = new AbortController();
    const browserSignal = AbortSignal.any([signal, stop.signal]);
    let cloakSession: { close: () => Promise<void> } | undefined;
    let submittedCode = false;
    try {
      let resolveUrl!: (url: URL) => void;
      let rejectUrl!: (error: Error) => void;
      const urlPromise = new Promise<URL>((resolve, reject) => {
        resolveUrl = resolve;
        rejectUrl = reject;
      });
      urlPromise.catch(() => {});
      const urlTimer = setTimeout(() => {
        const timeoutError = new Error("Antigravity did not hand off a browser authorization link.");
        rejectUrl(timeoutError);
        stop.abort(timeoutError);
      }, 30_000);
      let openedUrl = false;
      const inspect = (stream: NodeJS.ReadableStream) => {
        let output = "";
        stream.on("data", (chunk: Buffer) => {
          if (openedUrl || browserSignal.aborted) return;
          output = (output + chunk.toString()).slice(-32_768);
          const match = output.match(/https:\/\/accounts\.google\.com\/[^\s\x1b<>"']+(?=[\s\x1b])/u);
          if (!match) return;
          openedUrl = true;
          clearTimeout(urlTimer);
          try {
            resolveUrl(new URL(this.authorizationUrl(match[0])));
          } catch (error) {
            rejectUrl(error instanceof Error ? error : new Error("Antigravity did not provide a valid Google authorization URL."));
          }
        });
      };
      inspect(child.stdout!);
      inspect(child.stderr!);

      const exitPromise = new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(urlTimer);
          rejectUrl(error);
          reject(error);
        };
        const onAbort = () => {
          const reason = browserSignal.reason;
          fail(reason instanceof Error ? reason : new Error("Google browser authorization did not complete."));
        };
        browserSignal.addEventListener("abort", onAbort, { once: true });
        child.once("error", () => fail(new Error("Google browser authorization did not complete.")));
        watchChildStdin(child.stdin!, "antigravity.browser-login", child.pid, () => fail(new Error("Google browser authorization did not complete.")));
        child.once("close", code => {
          browserSignal.removeEventListener("abort", onAbort);
          clearTimeout(urlTimer);
          if (settled) return;
          settled = true;
          if (code === 0 && submittedCode) {
            resolve();
          } else {
            const error = new Error("Google browser authorization did not complete.");
            rejectUrl(error);
            reject(error);
          }
        });
      });

      exitPromise.catch(() => {});
      const openBrowserTask = (async () => {
        const url = await urlPromise;
        const redirect = URL.parse(url.searchParams.get("redirect_uri") ?? "");
        if (!redirect || redirect.protocol !== "https:" || redirect.username || redirect.password ||
          !url.searchParams.get("state")) {
          throw new Error("Antigravity did not provide a valid Google authorization URL.");
        }
        if (!this.openCloakAuthSession) {
          throw new Error("CloakBrowser 授权服务尚未就绪。");
        }
        const session = await this.openCloakAuthSession(login.id, url.href, {
          onUrlObserved: destinationUrl => {
            if (submittedCode) return;
            const destination = URL.parse(destinationUrl);
            if (!destination || destination.protocol !== "https:") return;
            if (destination.origin === redirect.origin && destination.pathname === redirect.pathname) {
              try {
                const code = extractAntigravityCallbackCode(destinationUrl, url.href);
                submittedCode = true;
                child.stdin!.write(`${code}\n`);
              } catch (error) {
                stop.abort(error instanceof Error ? error : new Error("Google browser authorization did not complete."));
              }
            }
          },
          onClosed: () => {
            if (!submittedCode) login.controller.abort();
          },
        });
        if (browserSignal.aborted) {
          await session.close();
          browserSignal.throwIfAborted();
        }
        cloakSession = session;
      })();
      openBrowserTask.catch(error => {
        stop.abort(error instanceof Error ? error : new Error("Google browser authorization did not complete."));
      });

      await Promise.all([exitPromise, openBrowserTask]);
      await launch.verifyStorage();
    } finally {
      stop.abort();
      try {
        await cloakSession?.close();
      } finally {
        killChildProcessTree(child);
      }
    }
  }

  private async waitForBrowserAuthorizationUrl(file: string, signal: AbortSignal): Promise<URL> {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      const args = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (args !== undefined) {
        const argv = args.split("\n");
        for (const arg of argv) {
          const url = URL.parse(arg);
          if (url && isAntigravityAcpOnboardingUrl(url)) return url;
        }
        const candidate = argv.find(arg => arg.startsWith("https://accounts.google.com/"));
        const url = new URL(this.authorizationUrl(candidate));
        const redirect = URL.parse(url.searchParams.get("redirect_uri") ?? "");
        if (!redirect || redirect.protocol !== "http:" || !redirect.port ||
          !["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname) || redirect.username || redirect.password ||
          !url.searchParams.get("state")) {
          throw new Error("Antigravity did not provide a valid local authorization callback.");
        }
        return url;
      }
      await delay(100, undefined, { signal });
    }
    throw new Error("Antigravity did not hand off a browser authorization link.");
  }

  private authorizationUrl(value: string | undefined): string {
    const url = value ? URL.parse(value) : null;
    if (!url || url.origin !== "https://accounts.google.com" || url.username || url.password ||
      !url.pathname.startsWith("/o/oauth2/") || !url.searchParams.get("client_id") ||
      url.searchParams.get("response_type") !== "code") {
      throw new Error("Antigravity did not provide a valid Google authorization URL.");
    }
    return url.href;
  }

  private async codeLogin(
    login: Login,
    launch: Awaited<ReturnType<AntigravityAccounts["launch"]>>,
  ): Promise<void> {
    const signal = login.controller.signal;
    signal.throwIfAborted();
    const target = wrapForWindowsShellScript(launch.executable, [...launch.args, "--login"]);
    const { child } = spawnManagedProcess({
      command: target.command,
      args: target.args,
      env: { ...launch.env, SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" },
      cwd: launch.workspace,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error("Antigravity authorization did not finish."));
        const cancel = () => { fail(); };
        signal.addEventListener("abort", cancel, { once: true });
        child.once("error", fail);
        watchChildStdin(child.stdin!, "antigravity.login", child.pid, fail);
        let opened = false;
        const inspect = (stream: NodeJS.ReadableStream) => {
          let output = "";
          stream.on("data", (chunk: Buffer) => {
            if (opened || signal.aborted) return;
            output = (output + chunk.toString()).slice(-32_768);
            const match = output.match(/https:\/\/accounts\.google\.com\/[^\s\x1b<>"']+(?=[\s\x1b])/u);
            if (!match) return;
            opened = true;
            let url: string;
            try {
              url = this.authorizationUrl(match[0]);
            } catch {
              fail();
              return;
            }
            login.submit = code => { child.stdin!.write(`${code}\n`); };
            login.status = { state: "pending", authorizationUrl: url };
          });
        };
        inspect(child.stdout!);
        inspect(child.stderr!);
        child.once("close", code => {
          signal.removeEventListener("abort", cancel);
          if (code === 0 && opened) resolve();
          else fail();
        });
      });
      await launch.verifyStorage();
    } finally {
      killChildProcessTree(child);
    }
  }

  async deleteAccount(id: string, cleanup: () => Promise<void>): Promise<void> {
    const dir = this.accountDir(id);
    if (this.accountMutationBusy(id)) throw new Error("Wait for the Antigravity account operation to finish.");
    this.removingCredentials.add(id);
    try {
      await this.profile(id);
      await cleanup();
      // Remove the account from the list atomically before cleaning up its files.
      const removed = path.join(this.root, `.deleted-${randomUUID()}`);
      await fs.rename(dir, removed);
      this.profileNameCache.delete(id);
      this.clearQuotaState(id);
      await fs.rm(removed, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (this.login?.id === id) this.login = undefined;
    } finally {
      this.removingCredentials.delete(id);
    }
  }

  async logout(id: unknown, disposeSessions: (id: string) => void): Promise<void> {
    this.accountDir(id);
    if (typeof id !== "string" || this.accountMutationBusy(id)) throw new Error("An Antigravity account operation is in progress.");
    this.removingCredentials.add(id);
    try {
      disposeSessions(id);
      const launch = await this.launch(id, await this.proxyEnv(id));
      await this.withConnection(launch, async (peer, _client, init) => {
        const auth = init.agentCapabilities?.auth as { logout?: object } | undefined;
        if (!auth?.logout) throw new Error("This agy version does not support ACP logout.");
        await peer.request("logout", {});
        if (await this.tokenExists(launch.dir)) throw new Error("Antigravity still has a saved credential after logout.");
      });
      await fs.rm(path.join(launch.dir, PROFILE_READY), { force: true });
      this.clearQuotaState(id);
      // Retire native CLI history while keeping the account settings and its Web profile.
      await fs.rename(path.join(launch.dir, "antigravity-cli"), path.join(launch.dir, `.signed-out-${randomUUID()}`));
    } finally {
      this.removingCredentials.delete(id);
    }
  }
}
