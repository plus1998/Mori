import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { CloakGeoResolver, type CloakGeoProfile } from "./cloakbrowser-geoip";
import type { CloakBrowserManager } from "./cloakbrowser-manager";
import { prepareBrowserProxyBridge, type LocalProxyBridge } from "./local-proxy-bridge";
import {
  type AccountWebBrowserEngine,
  type CloakBrowserActiveWindow,
  type CloakBrowserProfileVersionInfo,
  accountWebBrowserPreferenceKey,
  parseChromiumMajorVersion,
} from "../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../shared/ipc";

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
const HEADED_EARLY_EXIT_WINDOW_MS = 2_500;
// Chromium applies these rules in order. Restore explicit bypasses for local OAuth callbacks.
const PROXY_BYPASS_LIST = "<-loopback>;localhost;127.0.0.1";

export interface CloakAccountLaunchContext {
  provider: AccountBrowserProvider;
  accountId: string;
  accountName: string;
  proxyMode: string;
  proxyUrl?: string | undefined;
}

export interface CloakOriginFetchResult {
  status: number;
  contentType: string;
  json: boolean;
  body: unknown;
  finalUrl: string;
}

export interface CloakCdpCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
}

export interface CloakWebSessionObserver {
  urls: string[];
  checkCookies: (cookies: CloakCdpCookie[]) => boolean;
  onChanged?: (hasSession: boolean) => void;
  onPoll?: (hasSession: boolean, cookies: CloakCdpCookie[]) => void | Promise<void>;
  intervalMs?: number;
}

export interface CloakAccountCdpLease {
  client: SimpleCdpClient;
  isHeaded: boolean;
  close(): Promise<void>;
}

const WEB_SESSION_STATE_FILE = ".mori-web-session.json";
const DEFAULT_WEB_SESSION_POLL_MS = 2_000;

interface RunningHeadedInstance {
  key: string;
  provider: AccountBrowserProvider;
  accountId: string;
  accountName: string;
  child: ChildProcess;
  bridge: LocalProxyBridge | undefined;
  proxyKey: string;
  licenseKeyHash: string;
  wsEndpoint: string | undefined;
  profileDir: string;
  sessionObserver?: CloakWebSessionObserver | undefined;
  sessionPollTimer?: ReturnType<typeof setInterval> | undefined;
  sessionPollInFlight?: Promise<boolean | undefined> | undefined;
}

function cookieMatchesUrl(cookie: CloakCdpCookie, rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const domain = (cookie.domain ?? "").toLowerCase();
  if (!domain) return false;
  const domainMatches = domain.startsWith(".")
    ? host === domain.slice(1) || host.endsWith(domain)
    : host === domain;
  if (!domainMatches) return false;
  if (cookie.path && cookie.path !== "/" && !parsed.pathname.startsWith(cookie.path)) {
    return false;
  }
  if (typeof cookie.expires === "number" && cookie.expires > 0 && cookie.expires * 1_000 <= Date.now()) {
    return false;
  }
  return true;
}

export function hasGeminiWebSessionCookies(cookies: readonly CloakCdpCookie[]): boolean {
  const nowSec = Date.now() / 1_000;
  return cookies.some(
    (cookie) =>
      Boolean(cookie.value) &&
      /^\.?google\.com$/u.test(cookie.domain ?? "") &&
      ["SID", "__Secure-1PSID", "__Secure-3PSID"].includes(cookie.name) &&
      !(typeof cookie.expires === "number" && cookie.expires > 0 && cookie.expires <= nowSec),
  );
}

export function hasClaudeWebSessionCookies(cookies: readonly CloakCdpCookie[]): boolean {
  const nowSec = Date.now() / 1_000;
  return cookies.some(
    (cookie) =>
      Boolean(cookie.value) &&
      cookie.name === "sessionKey" &&
      /^\.?claude\.(?:ai|com)$/u.test(cookie.domain ?? "") &&
      !(typeof cookie.expires === "number" && cookie.expires > 0 && cookie.expires <= nowSec),
  );
}

export function hasChatGptWebSessionCookies(cookies: readonly CloakCdpCookie[]): boolean {
  const nowSec = Date.now() / 1_000;
  return cookies.some(
    (cookie) =>
      Boolean(cookie.value) &&
      /^__Secure-next-auth\.session-token(?:\.\d+)?$/u.test(cookie.name) &&
      /^\.?chatgpt\.com$/u.test(cookie.domain ?? "") &&
      !(typeof cookie.expires === "number" && cookie.expires > 0 && cookie.expires <= nowSec),
  );
}

function hashId(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function licenseKeyBucket(licenseKey: string | undefined): string {
  return licenseKey ? hashId(`key:${licenseKey}`) : "no-key";
}

export function classifyCloakBrowserStartupError(
  stderrText: string,
  exitCode: number | null,
  occupyingWindow?: CloakBrowserActiveWindow,
): string {
  // CloakBrowser Pro binary emits dedicated numeric exit codes without stderr text.
  if (exitCode === 76) {
    if (occupyingWindow) {
      return `当前 CloakBrowser 密钥已达到并发上限（退出码 76，免费密钥仅支持 1 个并发窗口），正被「${occupyingWindow.accountName}」占用。请先关闭该浏览器窗口，或更换/升级密钥。`;
    }
    return "当前 CloakBrowser 密钥已达到并发上限（退出码 76，免费密钥仅支持 1 个并发窗口）。请先关闭已打开的 CloakBrowser 窗口，或等待约 4 分钟释放异常退出的会话。";
  }
  if (exitCode === 77) {
    return "CloakBrowser 密钥无效、已过期或未提供（退出码 77），请在浏览器设置或账号 Web 菜单中检查并更新密钥。";
  }
  if (exitCode === 78) {
    return "CloakBrowser 无法连接密钥验证服务器（退出码 78），请检查网络或代理是否可以访问 cloakbrowser.dev。";
  }
  if (exitCode === 79) {
    return "CloakBrowser 本地配置目录（~/.cloakbrowser）不可写或启动参数异常（退出码 79）。";
  }

  const lower = stderrText.toLowerCase();
  const isConcurrency =
    /concurrent|session limit|max(?:imum)? sessions|already (?:active|running)|too many sessions|\b429\b/u.test(
      lower,
    );
  if (isConcurrency) {
    if (occupyingWindow) {
      return `当前 CloakBrowser 密钥已达到并发上限（免费密钥仅支持 1 个并发窗口），正被「${occupyingWindow.accountName}」占用。请先关闭该浏览器窗口，或更换/升级密钥。`;
    }
    return "当前 CloakBrowser 密钥已达到并发上限（免费密钥仅支持 1 个并发窗口）。请先关闭已打开的 CloakBrowser 窗口，或更换/升级密钥。";
  }
  const isLicenseError =
    /license|invalid key|missing key|key required|unauthorized|\b401\b|\b403\b|cloakbrowser_license_key/u.test(lower);
  if (isLicenseError) {
    return "CloakBrowser 密钥无效或未生效，请在浏览器设置或账号 Web 菜单中检查并更新密钥。";
  }
  const snippet = stderrText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !/^\[?\d+:\d+/u.test(line))
    .slice(-3)
    .join(" ");
  if (occupyingWindow && exitCode !== 0) {
    return `CloakBrowser 启动失败（退出码 ${exitCode ?? "未知"}）。当前「${occupyingWindow.accountName}」正在使用同一密钥，免费密钥仅支持 1 个并发窗口；请尝试关闭该窗口后重试。${snippet ? ` 详情：${snippet}` : ""}`;
  }
  return `CloakBrowser 启动失败（退出码 ${exitCode ?? "未知"}）${snippet ? `：${snippet}` : "。请检查安装状态与密钥配置。"}`;
}

/** Minimal zero-dependency CDP client over Node's built-in WebSocket. */
export class SimpleCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly eventListeners = new Map<string, Set<(params: Record<string, unknown>, sessionId?: string) => void>>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      let msg: {
        id?: number;
        result?: unknown;
        error?: { message?: string };
        method?: string;
        params?: Record<string, unknown>;
        sessionId?: string;
      };
      try {
        msg = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
      } catch {
        return;
      }
      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message ?? "CDP command failed"));
        } else {
          entry.resolve(msg.result);
        }
        return;
      }
      if (typeof msg.method === "string") {
        const listeners = this.eventListeners.get(msg.method);
        if (listeners) {
          for (const listener of listeners) {
            listener(msg.params ?? {}, msg.sessionId);
          }
        }
      }
    });
    ws.addEventListener("close", () => this.failAll(new Error("CDP connection closed")));
    ws.addEventListener("error", () => this.failAll(new Error("CDP connection error")));
  }

  static connect(wsUrl: string, timeoutMs = 10_000): Promise<SimpleCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error("连接 CloakBrowser CDP 超时。"));
      }, timeoutMs);
      const cleanup = () => clearTimeout(timer);
      ws.addEventListener(
        "open",
        () => {
          cleanup();
          resolve(new SimpleCdpClient(ws));
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        () => {
          cleanup();
          reject(new Error("连接 CloakBrowser CDP 失败。"));
        },
        { once: true },
      );
    });
  }

  private failAll(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  on(method: string, listener: (params: Record<string, unknown>, sessionId?: string) => void): () => void {
    let set = this.eventListeners.get(method);
    if (!set) {
      set = new Set();
      this.eventListeners.set(method, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 20_000,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error("CDP connection already closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 命令超时：${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      const payload: Record<string, unknown> = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.failAll(new Error("CDP client closed"));
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const done = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = () => done(true);
    child.once("exit", onExit);
    const timer = setTimeout(() => done(false), timeoutMs);
    timer.unref();
  });
}

/**
 * Gracefully close CloakBrowser via CDP `Browser.close` first so the binary
 * releases its license seat immediately (on Windows, `child.kill()` terminates
 * the process abruptly and leaves a free-tier seat locked on the server for ~4 min).
 */
async function closeBrowserGracefully(
  child: ChildProcess,
  cdpClient?: SimpleCdpClient,
  wsEndpoint?: string,
  connectCdp?: (wsUrl: string, timeoutMs?: number) => Promise<SimpleCdpClient>,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  let ownedClient: SimpleCdpClient | undefined;
  try {
    const client = cdpClient ?? (wsEndpoint && connectCdp ? (ownedClient = await connectCdp(wsEndpoint, 3_000)) : undefined);
    if (client) {
      await client.send("Browser.close", {}, undefined, 3_000).catch(() => {});
      if (await waitForExit(child, 5_000)) return;
    }
  } catch {
    // fall back to OS termination below
  } finally {
    ownedClient?.close();
  }
  await killProcessGracefully(child);
}

function killProcessGracefully(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      resolve();
    };
    child.once("exit", done);
    try {
      child.kill("SIGTERM");
    } catch {
      done();
      return;
    }
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
      done();
    }, 3_000);
    forceTimer.unref();
  });
}

export interface CloakBrowserRuntimeDeps {
  userDataDir: string;
  manager: CloakBrowserManager;
  onActiveWindowsChanged?: () => void;
  spawnProcess?: typeof spawn;
  prepareProxy?: typeof prepareBrowserProxyBridge;
  connectCdp?: (wsUrl: string, timeoutMs?: number) => Promise<SimpleCdpClient>;
  geoResolver?: CloakGeoResolver;
}

export class CloakBrowserRuntime {
  private readonly profilesRoot: string;
  private readonly spawnProcess: typeof spawn;
  private readonly prepareProxy: typeof prepareBrowserProxyBridge;
  private readonly connectCdp: (wsUrl: string, timeoutMs?: number) => Promise<SimpleCdpClient>;
  private readonly geoResolver: CloakGeoResolver;

  private readonly headedInstances = new Map<string, RunningHeadedInstance>();
  private readonly accountLocks = new Map<string, Promise<unknown>>();
  /** Per-license-key serial queues for headless quota/session jobs (concurrency = 1). */
  private readonly headlessKeyQueues = new Map<string, Promise<unknown>>();
  /** Cached session status flags to avoid spawning headless on every account list refresh. */
  private readonly cachedWebSessionFlags = new Map<string, boolean>();

  constructor(private readonly deps: CloakBrowserRuntimeDeps) {
    this.profilesRoot = path.join(deps.userDataDir, "external-browser-profiles", "cloakbrowser");
    this.spawnProcess = deps.spawnProcess ?? spawn;
    this.prepareProxy = deps.prepareProxy ?? prepareBrowserProxyBridge;
    this.connectCdp = deps.connectCdp ?? SimpleCdpClient.connect;
    this.geoResolver = deps.geoResolver ?? new CloakGeoResolver();
  }

  getActiveWindows(): CloakBrowserActiveWindow[] {
    return [...this.headedInstances.values()].map(({ provider, accountId, accountName }) => ({
      provider,
      accountId,
      accountName,
    }));
  }

  getCachedWebSessionFlag(provider: AccountBrowserProvider, accountId: string): boolean | undefined {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const inMemory = this.cachedWebSessionFlags.get(key);
    if (inMemory !== undefined) return inMemory;
    const statePath = path.join(this.profileDirFor(provider, accountId), WEB_SESSION_STATE_FILE);
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as { hasSession?: unknown };
      if (typeof raw?.hasSession === "boolean") {
        this.cachedWebSessionFlags.set(key, raw.hasSession);
        return raw.hasSession;
      }
    } catch {
      // No persisted session state yet.
    }
    return undefined;
  }

  setCachedWebSessionFlag(provider: AccountBrowserProvider, accountId: string, hasSession: boolean): void {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    this.cachedWebSessionFlags.set(key, hasSession);
    const profileDir = this.profileDirFor(provider, accountId);
    const statePath = path.join(profileDir, WEB_SESSION_STATE_FILE);
    const tmpPath = path.join(profileDir, `${WEB_SESSION_STATE_FILE}.${randomUUID()}.tmp`);
    const payload = JSON.stringify({ hasSession, updatedAt: Date.now() });
    void fsp
      .mkdir(profileDir, { recursive: true })
      .then(() => fsp.writeFile(tmpPath, payload, { mode: 0o600 }))
      .then(() => fsp.rename(tmpPath, statePath))
      .catch(() => fsp.rm(tmpPath, { force: true }).catch(() => {}));
  }

  private async persistWebSessionFlag(
    provider: AccountBrowserProvider,
    accountId: string,
    hasSession: boolean,
  ): Promise<void> {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    this.cachedWebSessionFlags.set(key, hasSession);
    const profileDir = this.profileDirFor(provider, accountId);
    const statePath = path.join(profileDir, WEB_SESSION_STATE_FILE);
    const tmpPath = path.join(profileDir, `${WEB_SESSION_STATE_FILE}.${randomUUID()}.tmp`);
    const payload = JSON.stringify({ hasSession, updatedAt: Date.now() });
    await fsp.mkdir(profileDir, { recursive: true });
    try {
      await fsp.writeFile(tmpPath, payload, { mode: 0o600 });
      await fsp.rename(tmpPath, statePath);
    } catch (error) {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  profileDirFor(provider: AccountBrowserProvider, accountId: string): string {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    return path.join(this.profilesRoot, hashId(key));
  }

  async readProfileVersionInfo(
    provider: AccountBrowserProvider,
    accountId: string,
  ): Promise<CloakBrowserProfileVersionInfo> {
    return this.readProfileVersionInfoAtDir(this.profileDirFor(provider, accountId));
  }

  private async readProfileVersionInfoAtDir(profileDir: string): Promise<CloakBrowserProfileVersionInfo> {
    const cookiesPath = path.join(profileDir, "Default", "Cookies");
    const networkCookiesPath = path.join(profileDir, "Default", "Network", "Cookies");
    const hasCookiesFile = fs.existsSync(cookiesPath) || fs.existsSync(networkCookiesPath);

    let chromeVersion: string | undefined;
    try {
      const prefs = JSON.parse(
        await fsp.readFile(path.join(profileDir, "Default", "Preferences"), "utf8"),
      ) as { extensions?: { last_chrome_version?: unknown } };
      if (typeof prefs?.extensions?.last_chrome_version === "string" && prefs.extensions.last_chrome_version.trim()) {
        chromeVersion = prefs.extensions.last_chrome_version.trim();
      }
    } catch {
      // No Preferences file yet or unreadable.
    }

    let webDataVersion: number | undefined;
    let webDataLastCompatibleVersion: number | undefined;
    const webDataPath = path.join(profileDir, "Default", "Web Data");
    if (fs.existsSync(webDataPath)) {
      try {
        const sqlite = await import("node:sqlite");
        const db = new sqlite.DatabaseSync(webDataPath, { readOnly: true });
        try {
          const rows = db
            .prepare("SELECT key, value FROM meta WHERE key IN ('version', 'last_compatible_version')")
            .all() as Array<{ key?: unknown; value?: unknown }>;
          for (const row of rows) {
            const parsed = Number.parseInt(String(row.value ?? ""), 10);
            if (!Number.isInteger(parsed) || parsed <= 0) continue;
            if (row.key === "version") webDataVersion = parsed;
            if (row.key === "last_compatible_version") webDataLastCompatibleVersion = parsed;
          }
        } finally {
          db.close();
        }
      } catch {
        // Locked by running browser or unreadable schema; rely on Preferences version.
      }
    }

    const chromeMajor = parseChromiumMajorVersion(chromeVersion);
    return {
      ...(chromeVersion ? { chromeVersion } : {}),
      ...(chromeMajor !== undefined ? { chromeMajor } : {}),
      ...(webDataVersion !== undefined ? { webDataVersion } : {}),
      ...(webDataLastCompatibleVersion !== undefined ? { webDataLastCompatibleVersion } : {}),
      hasCookiesFile,
    };
  }

  private async assertProfileVersionCompatible(profileDir: string, targetVersion: string | undefined): Promise<void> {
    const targetMajor = parseChromiumMajorVersion(targetVersion);
    if (targetMajor === undefined) return;
    const info = await this.readProfileVersionInfoAtDir(profileDir);
    if (info.chromeMajor === undefined || info.chromeMajor === targetMajor) return;
    if (targetMajor < info.chromeMajor) {
      throw new Error(
        `该账号的数据目录已由 Chromium ${info.chromeMajor} 写入，使用 Chromium ${targetMajor} 打开可能闪退或损坏数据。请在 CloakBrowser 配置中将该账号切回对应版本，或先备份并重置该账号会话。`,
      );
    }
    throw new Error(
      `该账号的数据目录由 Chromium ${info.chromeMajor} 创建，直接用 Chromium ${targetMajor} 打开可能导致登录态失效且无法降级回 ${info.chromeMajor}。请在 CloakBrowser 配置中将该账号固定为对应版本，或先备份并重置该账号会话。`,
    );
  }

  private async ensureFingerprintSeed(profileDir: string): Promise<number> {
    await fsp.mkdir(profileDir, { recursive: true });
    const seedPath = path.join(profileDir, ".cloakbrowser-seed");
    try {
      const raw = (await fsp.readFile(seedPath, "utf8")).trim();
      const parsed = Number.parseInt(raw, 10);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    } catch {
      // create fresh seed
    }
    const seed = randomInt(100_000, 999_999_999);
    await fsp.writeFile(seedPath, `${seed}\n`, { mode: 0o600 });
    return seed;
  }

  private runForAccount<T>(key: string, action: () => Promise<T>): Promise<T> {
    const prev = this.accountLocks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(action);
    this.accountLocks.set(key, next);
    void next
      .finally(() => {
        if (this.accountLocks.get(key) === next) this.accountLocks.delete(key);
      })
      .catch(() => {});
    return next;
  }

  private runInLicenseKeyQueue<T>(bucket: string, action: () => Promise<T>): Promise<T> {
    const prev = this.headlessKeyQueues.get(bucket) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(action);
    this.headlessKeyQueues.set(bucket, next);
    void next
      .finally(() => {
        if (this.headlessKeyQueues.get(bucket) === next) this.headlessKeyQueues.delete(bucket);
      })
      .catch(() => {});
    return next;
  }

  private async resolveBinaryAndKey(provider: AccountBrowserProvider, accountId: string): Promise<{
    build: "local" | "licensed";
    binaryPath: string;
    version?: string | undefined;
    licenseKey: string | undefined;
  }> {
    const resolved = await this.deps.manager.resolveBinaryForAccount(provider, accountId);
    const profileDir = this.profileDirFor(provider, accountId);
    await this.assertProfileVersionCompatible(profileDir, resolved.version);
    return {
      build: resolved.build,
      binaryPath: resolved.binaryPath,
      ...(resolved.version ? { version: resolved.version } : {}),
      licenseKey: resolved.licenseKey,
    };
  }

  private buildLaunchArgs(input: {
    profileDir: string;
    seed: number;
    proxyMode: string;
    proxyServerArg?: string | undefined;
    geo?: CloakGeoProfile | undefined;
    licenseKey?: string | undefined;
    headless: boolean;
    targetUrl?: string | undefined;
  }): string[] {
    const fingerprintPlatform = process.platform === "darwin" ? "macos" : "windows";
    const args = [
      `--user-data-dir=${input.profileDir}`,
      `--fingerprint=${input.seed}`,
      `--fingerprint-platform=${fingerprintPlatform}`,
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
    ];
    if (input.licenseKey) {
      args.push("--license-route=auto");
    }
    if (input.geo?.timezone) {
      args.push(`--fingerprint-timezone=${input.geo.timezone}`);
    }
    if (input.geo?.locale) {
      args.push(`--fingerprint-locale=${input.geo.locale}`);
      args.push(`--lang=${input.geo.locale}`);
    }
    if (input.geo?.exitIp && input.proxyMode !== "direct") {
      args.push(`--fingerprint-webrtc-ip=${input.geo.exitIp}`);
    }
    if (!input.headless || process.platform === "win32") {
      args.push("--ignore-gpu-blocklist");
    }
    if (input.headless) {
      args.push("--headless=new");
    }
    if (input.proxyMode === "direct") {
      args.push("--no-proxy-server");
    } else if (input.proxyServerArg) {
      args.push(`--proxy-server=${input.proxyServerArg}`);
      args.push(`--proxy-bypass-list=${PROXY_BYPASS_LIST}`);
    }
    if (input.targetUrl) {
      args.push(input.targetUrl);
    }
    return args;
  }

  private async resolveGeoForLaunch(
    ctx: CloakAccountLaunchContext,
    bridge?: LocalProxyBridge,
  ): Promise<CloakGeoProfile | undefined> {
    if (ctx.proxyMode === "direct") return undefined;
    const proxyCacheKey = JSON.stringify([ctx.proxyMode, ctx.proxyUrl ?? ""]);
    try {
      return await this.geoResolver.resolve({
        proxyMode: ctx.proxyMode,
        proxyCacheKey,
        httpProxyUrl: bridge?.proxyServerArg,
      });
    } catch {
      return undefined;
    }
  }

  private findOtherOccupyingWindow(accountKey: string, bucket: string): CloakBrowserActiveWindow | undefined {
    for (const instance of this.headedInstances.values()) {
      if (instance.key !== accountKey && instance.licenseKeyHash === bucket) {
        return {
          provider: instance.provider,
          accountId: instance.accountId,
          accountName: instance.accountName,
        };
      }
    }
    return undefined;
  }

  private spawnWithCdpDiscovery(input: {
    binaryPath: string;
    args: string[];
    licenseKey?: string | undefined;
    timeoutMs: number;
    occupyingWindow?: CloakBrowserActiveWindow | undefined;
    requireWsEndpoint: boolean;
    onWsEndpoint?: (wsEndpoint: string) => void;
  }): Promise<{ child: ChildProcess; wsEndpoint?: string | undefined; stderrSnapshot: () => string }> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { ...process.env };
      if (input.licenseKey) {
        env.CLOAKBROWSER_LICENSE_KEY = input.licenseKey;
      }
      const child = this.spawnProcess(input.binaryPath, input.args, {
        env,
        stdio: ["ignore", "ignore", "pipe"],
        detached: false,
      });

      let stderrBuf = "";
      let wsEndpoint: string | undefined;
      let settled = false;

      const finishResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (earlyTimer) clearTimeout(earlyTimer);
        resolve({ child, wsEndpoint, stderrSnapshot: () => stderrBuf });
      };
      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (earlyTimer) clearTimeout(earlyTimer);
        reject(error);
      };

      const timeout = setTimeout(() => {
        if (input.requireWsEndpoint && !wsEndpoint) {
          void killProcessGracefully(child);
          finishReject(new Error("等待 CloakBrowser 启动调试端口超时。"));
        } else {
          finishResolve();
        }
      }, input.timeoutMs);

      let earlyTimer: ReturnType<typeof setTimeout> | undefined;
      if (!input.requireWsEndpoint) {
        earlyTimer = setTimeout(() => finishResolve(), HEADED_EARLY_EXIT_WINDOW_MS);
      }

      child.stderr?.on("data", (chunk: Buffer) => {
        stderrBuf = (stderrBuf + chunk.toString("utf8")).slice(-16_384);
        if (!wsEndpoint) {
          const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s\r\n]+)/u.exec(
            stderrBuf,
          );
          if (match?.[1]) {
            wsEndpoint = match[1];
            input.onWsEndpoint?.(wsEndpoint);
            if (input.requireWsEndpoint) {
              finishResolve();
            }
          }
        }
      });

      child.once("error", (error) => {
        finishReject(new Error(`无法启动 CloakBrowser：${error.message}`));
      });

      child.once("exit", (code) => {
        if (!settled) {
          finishReject(new Error(classifyCloakBrowserStartupError(stderrBuf, code, input.occupyingWindow)));
        }
      });
    });
  }

  private stopSessionObserver(instance: RunningHeadedInstance): void {
    if (instance.sessionPollTimer) {
      clearInterval(instance.sessionPollTimer);
      instance.sessionPollTimer = undefined;
    }
  }

  private pollHeadedWebSession(instance: RunningHeadedInstance): Promise<boolean | undefined> {
    // Closing a profile must wait for any pending cookie and token writes.
    return instance.sessionPollInFlight ??= this.readHeadedWebSession(instance).finally(() => {
      instance.sessionPollInFlight = undefined;
    });
  }

  private async readHeadedWebSession(instance: RunningHeadedInstance): Promise<boolean | undefined> {
    const observer = instance.sessionObserver;
    if (!observer || !instance.wsEndpoint) return undefined;
    if (instance.child.exitCode !== null || instance.child.signalCode !== null) return undefined;
    try {
      const client = await this.connectCdp(instance.wsEndpoint, 5_000);
      try {
        const cookies = await this.readCookiesFromClient(client, observer.urls, false);
        const hasSession = observer.checkCookies(cookies);
        const prev = this.getCachedWebSessionFlag(instance.provider, instance.accountId);
        if (prev !== hasSession) {
          await this.persistWebSessionFlag(instance.provider, instance.accountId, hasSession);
          observer.onChanged?.(hasSession);
        }
        await observer.onPoll?.(hasSession, cookies);
        return hasSession;
      } finally {
        client.close();
      }
    } catch {
      return undefined;
    }
  }

  private attachSessionObserver(instance: RunningHeadedInstance, observer: CloakWebSessionObserver): void {
    this.stopSessionObserver(instance);
    instance.sessionObserver = observer;
    if (!instance.wsEndpoint) return;
    const intervalMs = Math.max(500, observer.intervalMs ?? DEFAULT_WEB_SESSION_POLL_MS);
    void this.pollHeadedWebSession(instance);
    const timer = setInterval(() => {
      void this.pollHeadedWebSession(instance);
    }, intervalMs);
    timer.unref();
    instance.sessionPollTimer = timer;
  }

  async openHeaded(
    ctx: CloakAccountLaunchContext,
    targetUrl: string,
    onClosed?: () => void,
    observeWebSession?: CloakWebSessionObserver,
  ): Promise<void> {
    const key = accountWebBrowserPreferenceKey(ctx.provider, ctx.accountId);
    return this.runForAccount(key, async () => {
      const { binaryPath, licenseKey } = await this.resolveBinaryAndKey(ctx.provider, ctx.accountId);
      const bucket = licenseKeyBucket(licenseKey);
      const proxyKey = JSON.stringify([binaryPath, ctx.proxyMode, ctx.proxyUrl ?? "", bucket]);
      const existing = this.headedInstances.get(key);

      if (existing && existing.child.exitCode === null && existing.child.signalCode === null) {
        if (existing.proxyKey === proxyKey) {
          if (observeWebSession) {
            this.attachSessionObserver(existing, observeWebSession);
          }
          if (existing.wsEndpoint) {
            try {
              const client = await this.connectCdp(existing.wsEndpoint, 5_000);
              try {
                const { targetId } = await client.send<{ targetId: string }>("Target.createTarget", {
                  url: targetUrl,
                });
                await client.send("Target.activateTarget", { targetId });
                return;
              } finally {
                client.close();
              }
            } catch {
              // Fall back to Chromium single-instance handoff via spawn
            }
          }
          // Chromium single-instance process handoff opens a tab in the running window.
          const handoff = this.spawnProcess(
            binaryPath,
            [`--user-data-dir=${existing.profileDir}`, targetUrl],
            { stdio: "ignore", detached: false },
          );
          handoff.on("error", () => {});
          return;
        }
        // The executable, proxy or license changed.
        await this.closeHeadedInstance(existing);
      }

      const profileDir = this.profileDirFor(ctx.provider, ctx.accountId);
      const seed = await this.ensureFingerprintSeed(profileDir);
      const bridge = await this.prepareProxy(ctx.proxyMode, ctx.proxyUrl);
      const occupying = licenseKey ? this.findOtherOccupyingWindow(key, bucket) : undefined;
      let lateInstance: RunningHeadedInstance | undefined;

      try {
        const geo = await this.resolveGeoForLaunch(ctx, bridge);
        const args = this.buildLaunchArgs({
          profileDir,
          seed,
          proxyMode: ctx.proxyMode,
          proxyServerArg: bridge?.proxyServerArg,
          geo,
          licenseKey,
          headless: false,
          targetUrl,
        });
        const { child, wsEndpoint } = await this.spawnWithCdpDiscovery({
          binaryPath,
          args,
          licenseKey,
          timeoutMs: DEFAULT_STARTUP_TIMEOUT_MS,
          occupyingWindow: occupying,
          requireWsEndpoint: false,
          onWsEndpoint: (discovered) => {
            if (lateInstance && !lateInstance.wsEndpoint) {
              lateInstance.wsEndpoint = discovered;
              if (lateInstance.sessionObserver && !lateInstance.sessionPollTimer) {
                this.attachSessionObserver(lateInstance, lateInstance.sessionObserver);
              }
            }
          },
        });

        const instance: RunningHeadedInstance = {
          key,
          provider: ctx.provider,
          accountId: ctx.accountId,
          accountName: ctx.accountName,
          child,
          bridge,
          proxyKey,
          licenseKeyHash: bucket,
          wsEndpoint,
          profileDir,
          sessionObserver: observeWebSession,
        };
        lateInstance = instance;
        this.headedInstances.set(key, instance);
        this.deps.onActiveWindowsChanged?.();
        if (observeWebSession) {
          this.attachSessionObserver(instance, observeWebSession);
        }

        child.once("exit", () => {
          this.stopSessionObserver(instance);
          if (this.headedInstances.get(key) === instance) {
            this.headedInstances.delete(key);
            this.deps.onActiveWindowsChanged?.();
          }
          bridge?.close();
          onClosed?.();
        });
      } catch (error) {
        bridge?.close();
        throw error;
      }
    });
  }

  private async closeHeadedInstance(instance: RunningHeadedInstance): Promise<void> {
    this.stopSessionObserver(instance);
    if (instance.sessionObserver && instance.wsEndpoint) {
      await this.pollHeadedWebSession(instance).catch(() => {});
    }
    if (this.headedInstances.get(instance.key) === instance) {
      this.headedInstances.delete(instance.key);
      this.deps.onActiveWindowsChanged?.();
    }
    try {
      await closeBrowserGracefully(instance.child, undefined, instance.wsEndpoint, this.connectCdp);
    } finally {
      instance.bridge?.close();
    }
  }

  async closeAccount(provider: AccountBrowserProvider, accountId: string): Promise<void> {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const existing = this.headedInstances.get(key);
    if (existing) {
      await this.closeHeadedInstance(existing);
    }
  }

  /**
   * Opens an OAuth authorization URL in a headed CloakBrowser instance and
   * optionally observes target URL changes via CDP (used on Windows where the
   * OAuth callback redirects to an HTTPS URL carrying `?code=...`).
   */
  async openAuthorizationSession(
    ctx: CloakAccountLaunchContext,
    authUrl: string,
    options?: {
      onUrlObserved?: (url: string) => void;
      onClosed?: () => void;
      observeWebSession?: CloakWebSessionObserver;
    },
  ): Promise<{ close: () => Promise<void> }> {
    const key = accountWebBrowserPreferenceKey(ctx.provider, ctx.accountId);
    const prev = this.headedInstances.get(key);

    let closed = false;
    let cdpClient: SimpleCdpClient | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    const stopListeners: Array<() => void> = [];

    const stopObserving = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = undefined;
      }
      for (const off of stopListeners) off();
      stopListeners.length = 0;
      cdpClient?.close();
      cdpClient = undefined;
    };

    const handleClosed = () => {
      stopObserving();
      if (!closed) {
        closed = true;
        options?.onClosed?.();
      }
    };
    await this.openHeaded(ctx, authUrl, handleClosed, options?.observeWebSession);

    const instance = this.headedInstances.get(key);
    const reused = Boolean(instance && instance === prev);
    if (reused && instance) {
      // The exit handler installed by openHeaded belongs to the original launch.
      instance.child.once("exit", handleClosed);
      stopListeners.push(() => instance.child.removeListener("exit", handleClosed));
    }
    if (options?.onUrlObserved && instance?.wsEndpoint) {
      try {
        const client = await this.connectCdp(instance.wsEndpoint, 10_000);
        cdpClient = client;
        const reportIfUrl = (candidate: unknown) => {
          if (typeof candidate === "string" && candidate && !closed) {
            options.onUrlObserved?.(candidate);
          }
        };
        const handleTargetInfo = (params: Record<string, unknown>) => {
          const info = params.targetInfo as { type?: unknown; url?: unknown } | undefined;
          if (info?.type === "page") reportIfUrl(info.url);
        };
        stopListeners.push(client.on("Target.targetCreated", handleTargetInfo));
        stopListeners.push(client.on("Target.targetInfoChanged", handleTargetInfo));
        await client.send("Target.setDiscoverTargets", { discover: true });

        // Poll targets periodically as a fallback in case a fast redirect settles before events fire.
        pollTimer = setInterval(() => {
          if (closed || !cdpClient) return;
          void cdpClient
            .send<{ targetInfos?: Array<{ type?: string; url?: string }> }>("Target.getTargets")
            .then((result) => {
              for (const info of result.targetInfos ?? []) {
                if (info.type === "page") reportIfUrl(info.url);
              }
            })
            .catch(() => {});
        }, 700);
        pollTimer.unref();
      } catch {
        // Best-effort observation; POSIX callbacks still work without CDP URL inspection.
      }
    }

    return {
      close: async () => {
        if (closed) return;
        closed = true;
        stopObserving();
        if (!reused && instance && this.headedInstances.get(key) === instance) {
          await this.closeHeadedInstance(instance);
        }
      },
    };
  }

  /**
   * Acquires a CDP lease against the account's CloakBrowser profile.
   * - Reuses the running headed instance's CDP if that same account is already open.
   * - Otherwise serializes headless launches per license key (concurrency = 1) and
   *   holds the queue slot until `lease.close()` finishes shutting down the browser.
   */
  async openAccountCdpLease(ctx: CloakAccountLaunchContext): Promise<CloakAccountCdpLease> {
    const key = accountWebBrowserPreferenceKey(ctx.provider, ctx.accountId);
    const { binaryPath, licenseKey } = await this.resolveBinaryAndKey(ctx.provider, ctx.accountId);
    const bucket = licenseKeyBucket(licenseKey);

    const headed = this.headedInstances.get(key);
    if (headed && headed.child.exitCode === null && headed.child.signalCode === null && headed.wsEndpoint) {
      const client = await this.connectCdp(headed.wsEndpoint, 10_000);
      let closed = false;
      return {
        client,
        isHeaded: true,
        close: async () => {
          if (closed) return;
          closed = true;
          client.close();
        },
      };
    }

    let resolveLease!: (lease: CloakAccountCdpLease) => void;
    let rejectLease!: (error: unknown) => void;
    const leaseReady = new Promise<CloakAccountCdpLease>((resolve, reject) => {
      resolveLease = resolve;
      rejectLease = reject;
    });

    const run = () =>
      this.runForAccount(key, async () => {
        // Re-check inside lock in case the user opened the headed window while queued.
        const currentHeaded = this.headedInstances.get(key);
        if (
          currentHeaded &&
          currentHeaded.child.exitCode === null &&
          currentHeaded.child.signalCode === null &&
          currentHeaded.wsEndpoint
        ) {
          let client: SimpleCdpClient;
          try {
            client = await this.connectCdp(currentHeaded.wsEndpoint, 10_000);
          } catch (error) {
            rejectLease(error);
            return;
          }
          let closed = false;
          resolveLease({
            client,
            isHeaded: true,
            close: async () => {
              if (closed) return;
              closed = true;
              client.close();
            },
          });
          return;
        }

        const profileDir = this.profileDirFor(ctx.provider, ctx.accountId);
        const seed = await this.ensureFingerprintSeed(profileDir);
        const bridge = await this.prepareProxy(ctx.proxyMode, ctx.proxyUrl);
        const occupying = licenseKey ? this.findOtherOccupyingWindow(key, bucket) : undefined;
        let child: ChildProcess | undefined;
        let client: SimpleCdpClient | undefined;
        let releaseDone!: () => void;
        const released = new Promise<void>((resolve) => {
          releaseDone = resolve;
        });
        let cleanupPromise: Promise<void> | undefined;

        const cleanup = () => {
          if (!cleanupPromise) {
            cleanupPromise = (async () => {
              try {
                if (child) {
                  await closeBrowserGracefully(child, client);
                }
              } finally {
                client?.close();
                bridge?.close();
              }
            })();
          }
          return cleanupPromise;
        };

        try {
          const geo = await this.resolveGeoForLaunch(ctx, bridge);
          const args = this.buildLaunchArgs({
            profileDir,
            seed,
            proxyMode: ctx.proxyMode,
            proxyServerArg: bridge?.proxyServerArg,
            geo,
            licenseKey,
            headless: true,
          });
          const launched = await this.spawnWithCdpDiscovery({
            binaryPath,
            args,
            licenseKey,
            timeoutMs: DEFAULT_STARTUP_TIMEOUT_MS,
            occupyingWindow: occupying,
            requireWsEndpoint: true,
          });
          child = launched.child;
          if (!launched.wsEndpoint) {
            throw new Error("未能获取 CloakBrowser 调试接口地址。");
          }
          client = await this.connectCdp(launched.wsEndpoint, 10_000);
        } catch (error) {
          await cleanup();
          rejectLease(error);
          return;
        }

        let closed = false;
        let closeWait!: Promise<void>;
        resolveLease({
          client,
          isHeaded: false,
          close: () => {
            if (!closed) {
              closed = true;
              closeWait = cleanup().finally(() => releaseDone());
            }
            return closeWait;
          },
        });
        await released;
      });

    void (licenseKey ? this.runInLicenseKeyQueue(bucket, run) : run()).catch((error) => {
      rejectLease(error);
    });
    return leaseReady;
  }

  /**
   * Executes a CDP callback against the account's CloakBrowser profile.
   * - Reuses the running headed instance's CDP if that same account is already open.
   * - Otherwise serializes headless launches per license key (concurrency = 1) so
   *   free single-concurrency keys queue cleanly without colliding.
   */
  async withAccountCdp<T>(
    ctx: CloakAccountLaunchContext,
    task: (client: SimpleCdpClient) => Promise<T>,
  ): Promise<T> {
    const lease = await this.openAccountCdpLease(ctx);
    try {
      return await task(lease.client);
    } finally {
      await lease.close();
    }
  }

  private async evaluateOriginJsonFetch(
    client: SimpleCdpClient,
    sessionId: string,
    originUrl: string,
    apiUrl: string,
    timeoutMs: number,
  ): Promise<CloakOriginFetchResult> {
    const expr = `(async () => {
      const finalUrl = location.href;
      if (location.origin !== ${JSON.stringify(new URL(originUrl).origin)}) {
        return { status: 401, contentType: "", json: false, body: null, finalUrl };
      }
      const response = await fetch(${JSON.stringify(apiUrl)}, {
        credentials: "include",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(${Math.max(5_000, timeoutMs - 5_000)}),
        headers: { Accept: "application/json", "Cache-Control": "no-cache" }
      });
      const contentType = response.headers.get("content-type") || "";
      const json = contentType.includes("application/json");
      return {
        status: response.status,
        contentType,
        json,
        body: json ? await response.json().catch(() => null) : null,
        finalUrl
      };
    })()`;

    const evaluated = await client.send<{
      result?: { value?: CloakOriginFetchResult };
      exceptionDetails?: { text?: string };
    }>(
      "Runtime.evaluate",
      {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
      timeoutMs,
    );

    if (evaluated.exceptionDetails) {
      throw new Error(evaluated.exceptionDetails.text ?? "页面内请求执行失败。");
    }
    const value = evaluated.result?.value;
    if (!value || typeof value.status !== "number") {
      throw new Error("CloakBrowser 未返回有效响应。");
    }
    return value;
  }

  private async findSameOriginPageTarget(client: SimpleCdpClient, originUrl: string): Promise<string | undefined> {
    const expectedOrigin = new URL(originUrl).origin;
    const targets = await client
      .send<{ targetInfos?: Array<{ targetId?: string; type?: string; url?: string }> }>("Target.getTargets", {})
      .catch(() => ({ targetInfos: [] }));
    for (const info of targets.targetInfos ?? []) {
      if (info.type !== "page" || !info.targetId || !info.url) continue;
      try {
        if (new URL(info.url).origin === expectedOrigin) return info.targetId;
      } catch {
        // ignore non-standard target URLs
      }
    }
    return undefined;
  }

  /**
   * Executes a same-origin JSON fetch inside an already-open page tab of a running
   * headed CloakBrowser window without spawning headless processes or creating new tabs.
   */
  async fetchJsonFromRunningOrigin(
    provider: AccountBrowserProvider,
    accountId: string,
    input: { originUrl: string; apiUrl: string; timeoutMs?: number },
  ): Promise<CloakOriginFetchResult | undefined> {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const headed = this.headedInstances.get(key);
    if (!headed || headed.child.exitCode !== null || headed.child.signalCode !== null || !headed.wsEndpoint) {
      return undefined;
    }
    const timeoutMs = input.timeoutMs ?? 20_000;
    const client = await this.connectCdp(headed.wsEndpoint, 5_000);
    try {
      const targetId = await this.findSameOriginPageTarget(client, input.originUrl);
      if (!targetId) return undefined;
      const { sessionId } = await client.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      try {
        await client.send("Runtime.enable", {}, sessionId);
        return await this.evaluateOriginJsonFetch(client, sessionId, input.originUrl, input.apiUrl, timeoutMs);
      } finally {
        await client.send("Target.detachFromTarget", { sessionId }).catch(() => {});
      }
    } finally {
      client.close();
    }
  }

  /**
   * Navigates a temporary CDP page target to `originUrl` and performs an in-page
   * credentialed JSON fetch against `apiUrl`, matching the built-in Electron behavior.
   */
  async fetchJsonInOrigin(
    ctx: CloakAccountLaunchContext,
    input: { originUrl: string; apiUrl: string; timeoutMs?: number },
  ): Promise<CloakOriginFetchResult> {
    const timeoutMs = input.timeoutMs ?? 25_000;
    const lease = await this.openAccountCdpLease(ctx);
    try {
      const { client, isHeaded } = lease;
      if (isHeaded) {
        const existingTargetId = await this.findSameOriginPageTarget(client, input.originUrl);
        if (existingTargetId) {
          const { sessionId } = await client.send<{ sessionId: string }>("Target.attachToTarget", {
            targetId: existingTargetId,
            flatten: true,
          });
          try {
            await client.send("Runtime.enable", {}, sessionId);
            return await this.evaluateOriginJsonFetch(client, sessionId, input.originUrl, input.apiUrl, timeoutMs);
          } finally {
            await client.send("Target.detachFromTarget", { sessionId }).catch(() => {});
          }
        }
      }

      const { targetId } = await client.send<{ targetId: string }>("Target.createTarget", {
        url: "about:blank",
      });
      try {
        const { sessionId } = await client.send<{ sessionId: string }>("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        await client.send("Page.enable", {}, sessionId);
        await client.send("Runtime.enable", {}, sessionId);

        const loadPromise = new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            off();
            reject(new Error("CloakBrowser 页面加载超时，请检查代理或网络。"));
          }, timeoutMs);
          const off = client.on("Page.loadEventFired", (_params, evtSessionId) => {
            if (evtSessionId !== sessionId) return;
            clearTimeout(timer);
            off();
            resolve();
          });
        });

        await client.send("Page.navigate", { url: input.originUrl }, sessionId, timeoutMs);
        await loadPromise;

        return await this.evaluateOriginJsonFetch(client, sessionId, input.originUrl, input.apiUrl, timeoutMs);
      } finally {
        await client.send("Target.closeTarget", { targetId }).catch(() => {});
      }
    } finally {
      await lease.close();
    }
  }

  private async readCookiesFromClient(
    client: SimpleCdpClient,
    urls: string[],
    allowCreateTarget: boolean,
  ): Promise<CloakCdpCookie[]> {
    try {
      const storageResult = await client.send<{ cookies?: CloakCdpCookie[] }>("Storage.getCookies", {});
      if (Array.isArray(storageResult.cookies)) {
        if (urls.length === 0) return storageResult.cookies;
        return storageResult.cookies.filter((cookie) => urls.some((url) => cookieMatchesUrl(cookie, url)));
      }
    } catch {
      // Fall back to page-scoped Network.getCookies below if Storage.getCookies is unavailable.
    }

    let targetId: string | undefined;
    let createdTarget = false;
    try {
      const targets = await client.send<{ targetInfos?: Array<{ targetId?: string; type?: string }> }>(
        "Target.getTargets",
        {},
      );
      targetId = targets.targetInfos?.find((info) => info.type === "page" && info.targetId)?.targetId;
    } catch {
      // ignore
    }

    if (!targetId) {
      if (!allowCreateTarget) return [];
      const created = await client.send<{ targetId: string }>("Target.createTarget", {
        url: "about:blank",
      });
      targetId = created.targetId;
      createdTarget = true;
    }

    try {
      const { sessionId } = await client.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      await client.send("Network.enable", {}, sessionId);
      const result = await client.send<{ cookies?: CloakCdpCookie[] }>(
        "Network.getCookies",
        { urls },
        sessionId,
      );
      return Array.isArray(result.cookies) ? result.cookies : [];
    } finally {
      if (createdTarget && targetId) {
        await client.send("Target.closeTarget", { targetId }).catch(() => {});
      }
    }
  }

  /**
   * Reads cookies from an already-running headed CloakBrowser instance without
   * spawning any headless process or opening any visible tab.
   */
  async readCookiesIfRunning(
    provider: AccountBrowserProvider,
    accountId: string,
    urls: string[],
  ): Promise<CloakCdpCookie[] | undefined> {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const headed = this.headedInstances.get(key);
    if (!headed || headed.child.exitCode !== null || headed.child.signalCode !== null || !headed.wsEndpoint) {
      return undefined;
    }
    const client = await this.connectCdp(headed.wsEndpoint, 5_000);
    try {
      return await this.readCookiesFromClient(client, urls, false);
    } finally {
      client.close();
    }
  }

  async readCookies(ctx: CloakAccountLaunchContext, urls: string[]): Promise<CloakCdpCookie[]> {
    const running = await this.readCookiesIfRunning(ctx.provider, ctx.accountId, urls).catch(() => undefined);
    if (running !== undefined) return running;
    return this.withAccountCdp(ctx, async (client) => this.readCookiesFromClient(client, urls, true));
  }

  async refreshWebSessionFlag(
    ctx: CloakAccountLaunchContext,
    urls: string[],
    checkCookies: (cookies: CloakCdpCookie[]) => boolean,
  ): Promise<boolean> {
    const cookies = await this.readCookies(ctx, urls);
    const hasSession = checkCookies(cookies);
    await this.persistWebSessionFlag(ctx.provider, ctx.accountId, hasSession);
    return hasSession;
  }

  async syncRunningWebSessionFlag(
    provider: AccountBrowserProvider,
    accountId: string,
    urls: string[],
    checkCookies: (cookies: CloakCdpCookie[]) => boolean,
  ): Promise<boolean | undefined> {
    const cookies = await this.readCookiesIfRunning(provider, accountId, urls).catch(() => undefined);
    if (cookies === undefined) return undefined;
    const hasSession = checkCookies(cookies);
    const prev = this.getCachedWebSessionFlag(provider, accountId);
    if (prev !== hasSession) {
      await this.persistWebSessionFlag(provider, accountId, hasSession).catch(() => {});
    }
    return hasSession;
  }

  /** Caller holds the account browser lock. The saved Web session can override a stale preference. */
  async switchAccountBrowser(input: {
    provider: AccountBrowserProvider;
    accountId: string;
    current: AccountWebBrowserEngine;
    next: AccountWebBrowserEngine;
    clearBuiltin: () => Promise<void>;
    onCleared: () => void;
  }) {
    const { provider, accountId, current, next } = input;
    if (current !== next) {
      if (current === "builtin") {
        // Check the destination before discarding a working session.
        await this.resolveBinaryAndKey(provider, accountId);
        await input.clearBuiltin();
      } else {
        await this.clearProfile(provider, accountId);
      }
      input.onCleared();
    }
    return this.deps.manager.setAccountEngine(provider, accountId, next);
  }

  async backupAndResetProfile(
    provider: AccountBrowserProvider,
    accountId: string,
  ): Promise<{ backupPath?: string | undefined }> {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    return this.runForAccount(key, async () => {
      await this.closeAccount(provider, accountId);
      const profileDir = this.profileDirFor(provider, accountId);
      let backupPath: string | undefined;
      if (fs.existsSync(profileDir)) {
        const backupsRoot = path.join(this.deps.userDataDir, "external-browser-profiles", "cloakbrowser-backups");
        await fsp.mkdir(backupsRoot, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
        backupPath = path.join(backupsRoot, `${hashId(key)}-${stamp}`);
        await fsp.rename(profileDir, backupPath);
      }
      this.cachedWebSessionFlags.delete(key);
      return backupPath ? { backupPath } : {};
    });
  }

  async clearProfile(provider: AccountBrowserProvider, accountId: string): Promise<void> {
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    return this.runForAccount(key, async () => {
      await this.closeAccount(provider, accountId);
      const profileDir = this.profileDirFor(provider, accountId);
      await fsp.rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      this.cachedWebSessionFlags.delete(key);
    });
  }

  async removeAccount(provider: AccountBrowserProvider, accountId: string): Promise<void> {
    await this.clearProfile(provider, accountId);
    await this.deps.manager.removeAccountPreference(provider, accountId);
  }

  async dispose(): Promise<void> {
    const instances = [...this.headedInstances.values()];
    await Promise.all(instances.map((instance) => this.closeHeadedInstance(instance)));
  }
}
