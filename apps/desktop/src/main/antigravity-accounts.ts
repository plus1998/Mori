import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { AcpClient, AcpJsonRpcPeer, killChildProcessTree, parseAcpModelConfig, parseAcpThoughtLevelConfig, spawnManagedProcess } from "@eco/runtime";
import type { AccountBrowserPage } from "./account-browser-page";
import { prepareAccountLoginBrowser } from "./account-login-locale";
import type { AccountProxyRoute } from "./cursor-account-proxy";
import { webChatProxyConfig } from "../shared/web-chat-list";
import type { AntigravityAccountInput, AntigravityAccount, AntigravityAccountQuota, AntigravityLoginMode, AntigravityLoginStatus, AntigravityModelCatalog, AntigravityQuotaChange } from "../shared/ipc";
import { parseAntigravityQuota, parseCachedAntigravityQuota } from "./antigravity-quota";

const ACCOUNT_ID = /^agy_[0-9a-f-]{36}$/u;

export function isAntigravityAccountId(id: unknown): id is `agy_${string}` {
  return typeof id === "string" && ACCOUNT_ID.test(id);
}
const PROFILE_READY = "verified";
const TOKEN_PATH = path.join("antigravity-cli", "antigravity-oauth-token");
const PROCESS_TIMEOUT = 10 * 60_000;
const STORAGE_MARKER = "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set";
const execFileAsync = promisify(execFile);

const MAX_RETAINED_MORI_LOG_FILES = 24;

let cachedAntigravityExecutable: { pathEnv: string; executable: string } | undefined;

export function findAntigravityExecutable(): string | undefined {
  if (process.platform !== "darwin") return undefined;
  const pathEnv = process.env.PATH ?? "";
  if (cachedAntigravityExecutable && cachedAntigravityExecutable.pathEnv === pathEnv) {
    try {
      accessSync(cachedAntigravityExecutable.executable, constants.X_OK);
      return cachedAntigravityExecutable.executable;
    } catch {
      cachedAntigravityExecutable = undefined;
    }
  }
  const locations = [...pathEnv.split(path.delimiter), path.join(os.homedir(), ".local/bin")];
  const found = locations.filter(location => path.isAbsolute(location)).map(location => path.join(location, "agy"))
    .find(executable => {
      try {
        accessSync(executable, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  if (found) {
    cachedAntigravityExecutable = { pathEnv, executable: found };
  }
  return found;
}

export async function findAntigravityExecutableAsync(): Promise<string | undefined> {
  if (process.platform !== "darwin") return undefined;
  const pathEnv = process.env.PATH ?? "";
  if (cachedAntigravityExecutable && cachedAntigravityExecutable.pathEnv === pathEnv) {
    try {
      await fs.access(cachedAntigravityExecutable.executable, constants.X_OK);
      return cachedAntigravityExecutable.executable;
    } catch {
      cachedAntigravityExecutable = undefined;
    }
  }
  const locations = [...pathEnv.split(path.delimiter), path.join(os.homedir(), ".local/bin")];
  const candidates = locations.filter(location => path.isAbsolute(location)).map(location => path.join(location, "agy"));
  for (const executable of candidates) {
    try {
      await fs.access(executable, constants.X_OK);
      cachedAntigravityExecutable = { pathEnv, executable };
      return executable;
    } catch {
      // continue searching PATH
    }
  }
  return undefined;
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
  private readonly saving = new Set<string>();
  private readonly quotaRequests = new Map<string, Promise<AntigravityAccountQuota>>();
  private readonly quotaCache = new Map<string, AntigravityAccountQuota>();
  private readonly catalogRequests = new Map<string, Promise<AntigravityModelCatalog>>();
  private readonly catalogRefreshes = new Map<string, Promise<AntigravityModelCatalog>>();
  private readonly catalogCache = new Map<string, AntigravityModelCatalog>();

  constructor(
    private readonly root: string,
    private readonly resolveProxyRoute: (profile: AntigravityAccountInput) => Promise<AccountProxyRoute>,
    private readonly createLoginPage: (id: string, allowNavigation: (url: string) => boolean) => Promise<AccountBrowserPage>,
    private readonly onQuotaChange?: (event: AntigravityQuotaChange) => void,
  ) {}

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
      if (!file.isFile() || (file.mode & 0o077) !== 0) throw new Error("Antigravity token file permissions are unsafe.");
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

  async profile(id: unknown): Promise<AntigravityAccountInput> {
    const dir = this.accountDir(id);
    const profile = await fs.readFile(path.join(dir, "profile.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (profile !== undefined) return this.parseProfile(JSON.parse(profile));
    return { name: await fs.readFile(path.join(dir, "name"), "utf8"), proxyMode: "system" };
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
      const profile = await this.profile(id);
      const dir = this.accountDir(id);
      const loginGeneration = !this.removingCredentials.has(id) && await this.connected(dir)
        ? await fs.readFile(path.join(dir, PROFILE_READY), "utf8").catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        })
        : undefined;
      const quota = loginGeneration ? await this.readCachedQuota(id, loginGeneration) : undefined;
      return {
        ...profile,
        id,
        connected: loginGeneration !== undefined,
        ...(loginGeneration ? { loginGeneration } : {}),
        ...(quota ? { quota } : {}),
      };
    }));
  }

  private parseProfile(input: unknown): AntigravityAccountInput {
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

  async save(input: unknown): Promise<AntigravityAccount> {
    const profile = this.parseProfile(input);
    const id = (input as AntigravityAccountInput).id;
    if (id !== undefined) {
      const dir = this.accountDir(id);
      if (this.busy(id)) throw new Error("Wait for the Antigravity account operation to finish.");
      this.saving.add(id);
      const temp = path.join(dir, `.profile-${randomUUID()}`);
      try {
        await fs.writeFile(temp, JSON.stringify(profile), { flag: "wx", mode: 0o600 });
        await fs.rename(temp, path.join(dir, "profile.json"));
        return { ...profile, id, connected: await this.connected(dir) };
      } finally {
        this.saving.delete(id);
        await fs.rm(temp, { force: true });
      }
    }
    const account = { ...profile, id: `agy_${randomUUID()}`, connected: false };
    const dir = this.accountDir(account.id);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const pending = await fs.mkdtemp(path.join(this.root, ".new-"));
    try {
      await fs.writeFile(path.join(pending, "profile.json"), JSON.stringify(profile), { mode: 0o600 });
      await fs.rename(pending, dir);
    } finally {
      await fs.rm(pending, { recursive: true, force: true });
    }
    return account;
  }

  private async launch(id: string, proxyEnv: NodeJS.ProcessEnv, { processPerSession = false } = {}) {
    const executable = await findAntigravityExecutableAsync();
    if (!executable) throw new Error("Install the Antigravity CLI (agy) on macOS.");
    const dir = this.accountDir(id);
    await this.profile(id);
    const cliDir = path.join(dir, "antigravity-cli");
    await fs.mkdir(cliDir, { mode: 0o700 })
      .catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    const settings = {
      toolPermission: "request-review",
      permissions: { deny: [`read_file(${this.root}/**)`, `write_file(${this.root}/**)`] },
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
    const args = ["acp", "--gemini-dir", dir, "--app-data-dir", "antigravity-cli",
      "--sandbox", "--disable-telemetry", "--log-file", logFile];
    if (processPerSession) args.push("--process-per-session");
    const env = this.processEnv(dir, proxyEnv);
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
    return {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: home,
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      LANG: process.env.LANG,
      TMPDIR: os.tmpdir(),
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
      ...proxyEnv,
    };
  }

  private busy(id: string): boolean {
    return (this.login?.id === id && this.login.status.state === "pending") || this.removingCredentials.has(id) || this.saving.has(id);
  }

  async assertReady(id: string): Promise<string> {
    if (!await findAntigravityExecutableAsync()) throw new Error("Install the Antigravity CLI (agy) on macOS.");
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

  async runtime(id: string, proxyEnv: NodeJS.ProcessEnv, generation: string | undefined, options?: { processPerSession?: boolean }) {
    await this.assertThreadReady(id, generation);
    const launch = await this.launch(id, proxyEnv, options);
    await this.assertThreadReady(id, generation);
    return launch;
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

  async queryQuota(id: unknown, force = true, expectedGeneration?: string): Promise<AntigravityAccountQuota> {
    if (!isAntigravityAccountId(id)) throw new Error("Antigravity account ID is invalid.");
    const generation = await this.assertReady(id);
    if (expectedGeneration !== undefined && generation !== expectedGeneration) {
      throw new Error("Antigravity sign-in changed.");
    }
    const key = JSON.stringify([id, generation]);
    const existing = this.quotaRequests.get(key);
    if (existing) return existing;
    if (!force) {
      const cached = await this.readCachedQuota(id, generation);
      if (cached) return cached;
    }
    const request = this.readQuota(id, generation).then(async quota => {
      this.quotaCache.set(key, quota);
      await this.writeCachedQuota(id, generation, quota);
      this.onQuotaChange?.({ accountId: id, loginGeneration: generation, quota });
      return quota;
    }, error => {
      this.onQuotaChange?.({ accountId: id, loginGeneration: generation, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }).finally(() => this.quotaRequests.delete(key));
    this.quotaRequests.set(key, request);
    return request;
  }

  private clearQuotaState(id: string): void {
    const prefix = `${JSON.stringify([id]).slice(0, -1)},`;
    for (const key of this.quotaCache.keys()) {
      if (key.startsWith(prefix)) this.quotaCache.delete(key);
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
    const executable = await findAntigravityExecutableAsync();
    if (!executable) throw new Error("Install the Antigravity CLI (agy) on macOS.");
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
      await fs.chmod(tokenPath, 0o600);
      await this.assertThreadReady(id, generation);
      const logPath = path.join(home, "usage.log");
      let stdout: string;
      try {
        ({ stdout } = await execFileAsync(executable, [
          "-p", "/usage", "--output-format", "json", "--print-timeout", "30s", "--sandbox", "--log-file", logPath,
        ], {
          cwd: home,
          env: { ...this.processEnv(home, proxyEnv), AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
          timeout: 45_000,
          killSignal: "SIGKILL",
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
    return cached;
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
    this.catalogCache.set(cacheFile, catalog);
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
    return catalog;
  }

  private async withConnection<T>(
    launch: Awaited<ReturnType<AntigravityAccounts["launch"]>>,
    cb: (peer: AcpJsonRpcPeer, client: AcpClient, init: Awaited<ReturnType<AcpClient["initialize"]>>) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    const { child } = spawnManagedProcess({
      command: launch.executable, args: launch.args, env: launch.env, cwd: launch.workspace,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stderr?.resume();
    const lines = createInterface({ input: child.stdout! });
    const peer = new AcpJsonRpcPeer({
      write: line => child.stdin!.write(line),
      onLine: callback => { lines.on("line", callback); },
    });
    const cancel = () => peer.dispose();
    signal?.addEventListener("abort", cancel, { once: true });
    child.stdin!.on("error", cancel);
    child.once("error", cancel);
    child.once("exit", cancel);
    const client = new AcpClient({ peer, clientInfo: { name: "Mori", version: "1" } });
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
    if (typeof id !== "string" || (mode !== "browser" && mode !== "code" && mode !== "refresh-token")) {
      throw new Error("Invalid Antigravity sign-in request.");
    }
    if (this.login?.status.state === "pending" || this.busy(id)) throw new Error("An Antigravity account operation is in progress.");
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
      const callback = URL.parse(value);
      const authorization = new URL(login.status.authorizationUrl);
      const redirect = URL.parse(authorization.searchParams.get("redirect_uri") ?? "");
      if (!callback || !redirect || callback.origin !== redirect.origin || callback.pathname !== redirect.pathname ||
        callback.username || callback.password || callback.hash || callback.searchParams.has("error") ||
        callback.searchParams.get("state") !== authorization.searchParams.get("state") ||
        callback.searchParams.getAll("code").length !== 1) {
        throw new Error("The returned URL does not match this Antigravity authorization.");
      }
      code = callback.searchParams.get("code") ?? "";
      if (!code || /\s/u.test(code)) throw new Error("The returned URL has no valid authorization code.");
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
      if (mode === "browser") {
        attempted = true;
        await this.browserLogin(login, launch);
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
    let page: AccountBrowserPage | undefined;
    let stopWatching: (() => void) | undefined;
    try {
      // agy invokes macOS open via PATH. Route just this login subprocess to Mori.
      await fs.writeFile(path.join(openerDir, "open"), [
        "#!/bin/sh",
        "umask 077",
        'printf "%s\\n" "$@" > "$MORI_AGY_AUTH_URL.tmp" && /bin/mv "$MORI_AGY_AUTH_URL.tmp" "$MORI_AGY_AUTH_URL"',
        "",
      ].join("\n"), { mode: 0o700 });
      const env = { ...launch.env, PATH: `${openerDir}:${launch.env.PATH}`, MORI_AGY_AUTH_URL: urlFile };
      await this.withConnection({ ...launch, env }, async (peer, _client, init) => {
        if (!init.authMethods?.some(method => method.id === "oauth-personal")) {
          throw new Error("This agy version does not advertise Google sign-in.");
        }
        await Promise.all([
          peer.request("authenticate", { methodId: "oauth-personal" }, PROCESS_TIMEOUT)
            .catch(() => { throw new Error("Google browser authorization did not complete."); }),
          (async () => {
            const url = await this.waitForBrowserAuthorizationUrl(urlFile, browserSignal);
            const redirect = URL.parse(url.searchParams.get("redirect_uri") ?? "");
            if (!redirect || redirect.protocol !== "http:" || !redirect.port ||
              !["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname) || redirect.username || redirect.password ||
              !url.searchParams.get("state")) {
              throw new Error("Antigravity did not provide a valid local authorization callback.");
            }
            const opened = await this.createLoginPage(login.id, target => {
              const destination = URL.parse(target);
              return Boolean(destination && (destination.protocol === "https:" ||
                (destination.origin === redirect.origin && destination.pathname === redirect.pathname)));
            });
            if (browserSignal.aborted) {
              await opened.close();
              browserSignal.throwIfAborted();
            }
            page = opened;
            stopWatching = opened.onClosed(() => login.controller.abort());
            await prepareAccountLoginBrowser(opened);
            browserSignal.throwIfAborted();
            await opened.webContents.loadURL(url.href);
          })(),
        ]);
      }, browserSignal);
    } finally {
      stop.abort();
      stopWatching?.();
      try {
        await page?.close();
      } finally {
        await fs.rm(openerDir, { recursive: true, force: true });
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
        const candidate = args.split("\n").find(arg => arg.startsWith("https://accounts.google.com/"));
        return new URL(this.authorizationUrl(candidate));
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
    const { child } = spawnManagedProcess({
      command: launch.executable, args: [...launch.args, "--login"],
      env: { ...launch.env, SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" },
      cwd: launch.workspace, stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error("Antigravity authorization did not finish."));
        const cancel = () => { fail(); };
        signal.addEventListener("abort", cancel, { once: true });
        child.once("error", fail);
        child.stdin!.on("error", fail);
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
    if (this.busy(id)) throw new Error("Wait for the Antigravity account operation to finish.");
    this.removingCredentials.add(id);
    try {
      await this.profile(id);
      await cleanup();
      // Remove the account from the list atomically before cleaning up its files.
      const removed = path.join(this.root, `.deleted-${randomUUID()}`);
      await fs.rename(dir, removed);
      this.clearQuotaState(id);
      await fs.rm(removed, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (this.login?.id === id) this.login = undefined;
    } finally {
      this.removingCredentials.delete(id);
    }
  }

  async logout(id: unknown, disposeSessions: (id: string) => void): Promise<void> {
    this.accountDir(id);
    if (typeof id !== "string" || this.busy(id)) throw new Error("An Antigravity account operation is in progress.");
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
