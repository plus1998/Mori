import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import path from "node:path";
import {
  CodexAppServerClient,
  type CodexAppServerClientOptions,
  type CodexRetryLogNotice,
  CodexRetryLogObserver,
  readCodexThreadStatus,
  resolveCodexHomeDir,
} from "@eco/runtime";
import { CODEX_APP_SERVER_IDLE_TIMEOUT_MS, type CodexAppServerProcessView } from "../shared/ipc";
import type { OpenAIAccountProxyConfig } from "../shared/openai-account";
import { moriCodexClientInfo } from "./codex-client-info";
import {
  buildCodexProxyArgs,
  buildCodexProxyEnv,
  type CodexProxyEnvironment,
  parseElectronProxyResolution,
  resolveCodexProxyUrl,
  type SystemProxyResolver,
} from "./codex-proxy";
import { startSocksToHttpBridge } from "./socks-http-bridge";
import { isDirectCodexNativeExecutable } from "./codex-roster-runtime-evidence";
import { appendUpstreamLogLine } from "./upstream-log";

export { type CodexProxyEnvironment, parseElectronProxyResolution, resolveCodexProxyUrl };

export interface CodexRuntimeLifecycleOptions {
  ecoDataDir: string;
  /** When set, the app-server stays bound to this exact ChatGPT Login account. */
  accountId?: string;
  /** Exact Codex provider selected by the conversation; omitted only for control-plane runtimes. */
  modelProvider?: string;
  codexExecutable?: string;
  modelCatalogPath?: string;
  clientOptions?: Omit<CodexAppServerClientOptions, "onNotification">;
  /** The client that emitted this notification, including after an idle restart. */
  onNotification?: (method: string, params: unknown, client: CodexAppServerClient) => void;
  onRetryNotice?: (notice: CodexRetryLogNotice) => void;
  onAccountRateLimitsUpdated?: (accountId: string, chatgptAccountId: string, params: unknown) => void;
  onStderr?: (chunk: string) => void;
}

let nextDiagnosticGeneration = 1;
type RuntimeExitObserver = (client: CodexAppServerClient, process: { executable: string; nativeExecutable: boolean }) => void;
const runtimeExitObservers = new Set<RuntimeExitObserver>();

/** Exact process exit, not a client close, settings change, or restart request. */
export function registerCodexRuntimeProcessExitObserver(listener: RuntimeExitObserver): () => void {
  runtimeExitObservers.add(listener);
  return () => { runtimeExitObservers.delete(listener); };
}

export interface CodexExternalAuth {
  accountId: string;
  accessToken: string;
  chatgptAccountId: string;
  chatgptPlanType?: string;
}
let externalAuthProvider: ((accountId?: string, previousAccessToken?: string) => Promise<CodexExternalAuth | undefined>) | undefined;
export function setCodexExternalAuthProvider(provider: typeof externalAuthProvider): void {
  externalAuthProvider = provider;
}

// Module-level configuration shared by the global and temporary runtimes.
let accountProxyConfigGetter:
  | ((accountId: string) => OpenAIAccountProxyConfig | Promise<OpenAIAccountProxyConfig>)
  | undefined;
export function setCodexAccountProxyConfigGetter(
  getter: ((accountId: string) => OpenAIAccountProxyConfig | Promise<OpenAIAccountProxyConfig>) | undefined,
): void {
  accountProxyConfigGetter = getter;
}

let systemProxyResolver: SystemProxyResolver | undefined;
export function setCodexSystemProxyResolver(resolver: SystemProxyResolver | undefined): void {
  systemProxyResolver = resolver;
}

export class CodexRuntimeLifecycle {
  private child: ChildProcessWithoutNullStreams | undefined;
  private client: CodexAppServerClient | undefined;
  private startPromise: Promise<CodexAppServerClient> | undefined;
  private stopPromise: Promise<void> | undefined;
  private generation = 0;
  private socksBridge: { close: () => void } | undefined;
  private processDetails: Omit<CodexAppServerProcessView, "pid" | "busy"> | undefined;

  constructor(private readonly options: CodexRuntimeLifecycleOptions) {}

  get codexHomeDir(): string {
    return resolveCodexHomeDir(this.options.ecoDataDir);
  }

  isRunning(): boolean {
    return this.child !== undefined && this.client !== undefined;
  }

  getClient(): CodexAppServerClient | undefined {
    return this.client;
  }

  isBusy(): boolean {
    return Boolean(this.startPromise || this.stopPromise || this.client?.hasPendingOperations ||
      (this.client && clientReservations.has(this.client)));
  }

  /** Return the OS PID while this lifecycle still owns a live child process. */
  getProcessId(): number | undefined {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return undefined;
    return child.pid ?? undefined;
  }

  getProcessView(): CodexAppServerProcessView | undefined {
    const pid = this.getProcessId();
    const details = this.processDetails;
    if (pid === undefined || !details) return undefined;
    return { pid, busy: this.isBusy(), account: details.account ? { ...details.account } : null, proxy: { ...details.proxy } };
  }

  async start(): Promise<CodexAppServerClient> {
    if (this.stopPromise) {
      await this.stopPromise;
      return this.start();
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    if (this.client) {
      this.client.markActivity();
      return this.client;
    }
    if (this.child) {
      if (this.child.exitCode === null && this.child.signalCode === null) {
        throw new Error("Codex app-server cannot restart because the previous process has not exited.");
      }
      this.child = undefined;
    }

    const startPromise = this.spawnAndInitialize(this.generation);
    this.startPromise = startPromise;
    try {
      const client = await startPromise;
      scheduleIdleSweep();
      return client;
    } finally {
      if (this.startPromise === startPromise) {
        this.startPromise = undefined;
      }
    }
  }

  async stop(): Promise<void> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    const stopPromise = this.stopCurrentLifecycle();
    this.stopPromise = stopPromise;
    try {
      await stopPromise;
    } finally {
      if (this.stopPromise === stopPromise) {
        this.stopPromise = undefined;
      }
    }
  }

  private async stopCurrentLifecycle(): Promise<void> {
    this.generation += 1;
    const pendingStart = this.startPromise;
    const child = this.child;
    const client = this.client;
    this.client = undefined;
    this.startPromise = undefined;

    client?.close();

    if (child) {
      await terminateCodexProcess(child);
      if (this.child === child) {
        this.child = undefined;
      }
    }

    // Clean up SOCKS bridge if active
    if (this.socksBridge) {
      this.socksBridge.close();
      this.socksBridge = undefined;
    }

    if (pendingStart) {
      try {
        await pendingStart;
      } catch {
        // A start interrupted by stop is expected to reject after its client/process closes.
      }
    }
  }

  private async spawnAndInitialize(generation: number): Promise<CodexAppServerClient> {
    const modelProvider = this.options.modelProvider?.trim();
    if (this.options.modelProvider !== undefined && !modelProvider) {
      throw new Error("Codex runtime requires a non-empty selected model provider.");
    }
    const providerArgs = modelProvider ? ["-c", `model_provider=${JSON.stringify(modelProvider)}`] : [];
    const catalogArgs = this.options.modelCatalogPath
      ? ["-c", `model_catalog_json=${JSON.stringify(this.options.modelCatalogPath)}`] : [];
    const codexHomeDir = this.codexHomeDir;
    await import("node:fs/promises").then((fs) => fs.mkdir(codexHomeDir, { recursive: true }));
    if (generation !== this.generation) {
      throw new Error("Codex app-server start was cancelled before process spawn.");
    }

    const executable =
      this.options.codexExecutable?.trim() || process.env.CODEX_EXECUTABLE?.trim() || "codex";

    // Resolve the explicit account proxy or the current OS proxy before spawning.
    let proxyEnvironment: CodexProxyEnvironment;
    let proxy: CodexAppServerProcessView["proxy"];
    try {
      const proxyConfig = this.options.accountId
        ? (await accountProxyConfigGetter?.(this.options.accountId)) ?? { mode: "system" }
        : { mode: "system" as const };
      const rawProxy = await resolveCodexProxyUrl(proxyConfig, systemProxyResolver);
      proxy = { mode: proxyConfig.mode };
      let proxyHttp = rawProxy;
      if (rawProxy) {
        const parsed = new URL(rawProxy);
        if (!["http:", "https:", "socks:", "socks4:", "socks5:", "socks5h:"].includes(parsed.protocol)) {
          throw new Error("Unsupported proxy protocol.");
        }
        const proxyEndpoint = `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
        proxy.endpoint = proxyEndpoint;
        if (parsed.protocol.startsWith("socks")) {
          // Codex's HTTP and WebSocket paths both consume an HTTP proxy URL.
          const bridge = await startSocksToHttpBridge(rawProxy);
          proxyHttp = `http://127.0.0.1:${bridge.port}`;
          proxy.bridgeEndpoint = proxyHttp;
          this.socksBridge = { close: bridge.close };
        }
        process.stderr.write(`[eco-codex] ${proxyConfig.mode} proxy configured endpoint=${proxyEndpoint}\n`);
        proxyEnvironment = { mode: "proxy", url: proxyHttp ?? rawProxy };
      } else {
        proxyEnvironment = { mode: "direct" };
      }
    } catch (error) {
      this.socksBridge?.close();
      this.socksBridge = undefined;
      throw new Error("Configured OpenAI account proxy could not be initialized.", { cause: error });
    }

    if (generation !== this.generation) {
      this.socksBridge?.close();
      this.socksBridge = undefined;
      throw new Error("Codex app-server start was cancelled before process spawn.");
    }

    const env = buildCodexAppServerEnv(process.env, codexHomeDir, proxyEnvironment);
    // Managed refresh tokens stay in the main-process credential broker. This also
    // prevents inherited environment credentials from changing the selected login.
    if (externalAuthProvider) {
      delete env.CODEX_ACCESS_TOKEN;
      delete env.OPENAI_API_KEY;
      delete env.CODEX_API_KEY;
    }
    const nativeExecutable = isDirectCodexNativeExecutable(executable);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(executable, ["app-server", "--stdio", ...providerArgs, ...catalogArgs, ...buildCodexProxyArgs(proxyEnvironment), ...(externalAuthProvider ? ["-c", 'cli_auth_credentials_store="ephemeral"'] : [])], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      this.socksBridge?.close();
      this.socksBridge = undefined;
      throw error;
    }

    const retryLogs = new CodexRetryLogObserver((notice) => this.options.onRetryNotice?.(notice));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      this.options.onStderr?.(chunk);
      if (generation !== this.generation || this.child !== child) return;
      retryLogs.push(chunk);
    });

    let boundAuth: CodexExternalAuth | undefined;
    const authProvider = externalAuthProvider;
    const clientOptions = {
      ...this.options.clientOptions,
      ...(authProvider ? { onServerRequest: async (method: string, params: unknown) => {
        if (method === "account/chatgptAuthTokens/refresh") {
          if (!boundAuth) throw new Error("运行实例没有绑定 ChatGPT 账号。");
          const previous = params as { previousAccountId?: string };
          if (previous.previousAccountId && previous.previousAccountId !== boundAuth.chatgptAccountId) throw new Error("刷新请求的账号身份不匹配。");
          const refreshed = await authProvider(boundAuth.accountId, boundAuth.accessToken);
          if (!refreshed || refreshed.accountId !== boundAuth.accountId) throw new Error("运行实例的账号已失效。");
          boundAuth = refreshed;
          return { accessToken: refreshed.accessToken, chatgptAccountId: refreshed.chatgptAccountId, ...(refreshed.chatgptPlanType ? { chatgptPlanType: refreshed.chatgptPlanType } : {}) };
        }
        return this.options.clientOptions?.onServerRequest?.(method, params);
      } } : {}),
      diagnosticGeneration: nextDiagnosticGeneration++,
      onStdinError: () => {
        if (this.child === child && !child.killed) child.kill("SIGTERM");
      },
      onNotification: (method: string, params: unknown) => {
        if (generation !== this.generation || this.client !== client) return;
        if (method === "account/rateLimits/updated" && boundAuth) {
          this.options.onAccountRateLimitsUpdated?.(boundAuth.accountId, boundAuth.chatgptAccountId, params);
        }
        this.options.onNotification?.(method, params, client);
        retryLogs.observeNotification(method, params);
      },
    };
    const client = CodexAppServerClient.attachToProcess(child, clientOptions);
    const spawnFailure = new Promise<never>((_resolve, reject) => {
      child.once("error", reject);
    });

    child.on("exit", () => {
      for (const observer of runtimeExitObservers) {
        try { observer(client, { executable, nativeExecutable }); }
        catch (error) { this.options.onStderr?.(`Codex runtime exit observer failed: ${String(error)}`); }
      }
      if (this.child === child) {
        this.child = undefined;
        this.client = undefined;
        this.socksBridge?.close();
        this.socksBridge = undefined;
      }
    });

    this.child = child;
    this.client = client;
    this.processDetails = {
      account: authProvider && this.options.accountId ? { id: this.options.accountId, status: "binding" } : null,
      proxy,
    };
    const spawnMessage =
      `[eco-codex] app-server spawned pid=${child.pid ?? "unknown"} scope=${this.options.accountId ? `account:${this.options.accountId}` : "global"} modelProvider=${modelProvider ?? "control-plane"} generation=${generation}`;
    this.options.onStderr?.(spawnMessage);
    appendUpstreamLogLine(`${spawnMessage}\n`);
    try {
      await Promise.race([
        client.initialize({
          clientInfo: moriCodexClientInfo(),
          capabilities: { experimentalApi: true, requiredHumanApproval: true },
        }),
        spawnFailure,
      ]);
      if (authProvider && this.options.accountId) {
        boundAuth = await authProvider(this.options.accountId);
        if (this.options.accountId && boundAuth?.accountId !== this.options.accountId) {
          throw new Error(`ChatGPT Login 账号 ${this.options.accountId} 已不可用。`);
        }
        if (boundAuth) {
          await client.request("account/login/start", {
            type: "chatgptAuthTokens", accessToken: boundAuth.accessToken,
            chatgptAccountId: boundAuth.chatgptAccountId,
            ...(boundAuth.chatgptPlanType ? { chatgptPlanType: boundAuth.chatgptPlanType } : {}),
          });
          this.processDetails.account = { id: boundAuth.accountId, status: "bound" };
        }
      }
      if (generation !== this.generation) {
        throw new Error("Codex app-server start was cancelled during initialization.");
      }
      return client;
    } catch (error) {
      if (this.client === client) {
        this.client = undefined;
      }
      client.close();
      try {
        await terminateCodexProcess(child);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "Codex app-server initialization failed and its process could not be stopped.",
        );
      }
      if (this.child === child) {
        this.child = undefined;
        this.socksBridge?.close();
        this.socksBridge = undefined;
      }
      throw error;
    }
  }
}

export function resolveEcoDataCodexHome(ecoDataDir: string): string {
  return path.join(ecoDataDir, "codex");
}

export function buildCodexAppServerEnv(
  source: NodeJS.ProcessEnv,
  codexHomeDir: string,
  proxy: CodexProxyEnvironment = { mode: "inherit" },
): NodeJS.ProcessEnv {
  return {
    ...buildCodexProxyEnv(source, proxy),
    CODEX_HOME: codexHomeDir,
    // Keep first-retry attribution and timing available even when JSON-RPC hides it.
    LOG_FORMAT: "json",
    RUST_LOG: [source.RUST_LOG?.trim(), "codex_core::responses_retry=warn"].filter(Boolean).join(","),
  };
}

function waitForProcessExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolve(false);
    }, timeoutMs);

    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };

    child.once("exit", onExit);
  });
}

export async function terminateCodexProcess(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  child.kill("SIGTERM");
  if (await waitForProcessExit(child, 1_000)) {
    return;
  }

  child.kill("SIGKILL");
  if (await waitForProcessExit(child, 500)) {
    return;
  }

  throw new Error(`Codex app-server process ${child.pid ?? "unknown"} did not exit after SIGKILL.`);
}

let globalLifecycle: CodexRuntimeLifecycle | undefined;
let globalStopPromise: Promise<void> | undefined;
let runtimeEpoch = 0;
let replacementTail: Promise<void> = Promise.resolve();
const startingReplacements = new Set<CodexRuntimeLifecycle>();
const retiringLifecycles = new Set<CodexRuntimeLifecycle>();
type ScopedRuntimeEntry = { lifecycle: CodexRuntimeLifecycle; revision: number | string };
const accountLifecycles = new Map<string, ScopedRuntimeEntry>();
const providerLifecycles = new Map<string, ScopedRuntimeEntry>();
const threadClients = new Map<string, CodexAppServerClient>();
const clientReservations = new Map<CodexAppServerClient, number>();
// A resource-panel/list probe can observe a background terminal after the
// native idle probe has already started. Keep that observation as a hard hold
// until a later successful probe confirms that the client has no terminals.
const clientsWithBackgroundTerminals = new Set<CodexAppServerClient>();
let retirementTimer: ReturnType<typeof setTimeout> | undefined;
let retirementSweep: Promise<void> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let idleSweep: Promise<void> | undefined;

function managedLifecycles(): Set<CodexRuntimeLifecycle> {
  return new Set([
    ...(globalLifecycle ? [globalLifecycle] : []),
    ...[...accountLifecycles.values()].map((entry) => entry.lifecycle),
    ...[...providerLifecycles.values()].map((entry) => entry.lifecycle),
    ...retiringLifecycles,
    ...startingReplacements,
  ]);
}

function scheduleIdleSweep(): void {
  if (
    globalStopPromise ||
    idleTimer ||
    idleSweep ||
    ![...managedLifecycles()].some((lifecycle) => lifecycle.getProcessId() !== undefined)
  )
    return;
  idleTimer = setTimeout(() => {
    idleTimer = undefined;
    idleSweep = reapIdleCodexRuntimes().finally(() => {
      idleSweep = undefined;
      scheduleIdleSweep();
    });
  }, 30_000);
  idleTimer.unref();
}

/** Probe native work without treating resource monitoring as user activity. */
async function hasRuntimeWork(client: CodexAppServerClient): Promise<boolean> {
  const monitor = {
    request: <T>(method: string, params?: unknown) =>
      client.request<T>(method, params, { trackActivity: false, timeoutMs: 5_000 }),
  };
  const ids = await listRuntimeThreadIds(monitor);
  const statuses = await Promise.all(ids.map((id) => readCodexThreadStatus(monitor, id)));
  if (statuses.some((status) => status === "active" || status === "unknown")) return true;
  const terminals = await Promise.all(
    ids.map((threadId) =>
      monitor.request<{ data: unknown[] }>("thread/backgroundTerminals/list", { threadId, limit: 1 }),
    ),
  );
  if (terminals.some((page) => !Array.isArray(page.data))) {
    throw new Error("Cannot release Codex runtime: invalid background terminal list.");
  }
  return terminals.some((page) => page.data.length > 0);
}

async function releaseRuntime(lifecycle: CodexRuntimeLifecycle, idleBefore?: number): Promise<boolean> {
  const client = lifecycle.getClient();
  if (!client?.isInitialized || lifecycle.isBusy()) return false;
  if (clientsWithBackgroundTerminals.has(client)) return false;
  if (idleBefore !== undefined && client.lastActivityAt > idleBefore) return false;
  const version = client.activityVersion;
  if (await hasRuntimeWork(client)) return false;
  // Acquisition, a new RPC or a native notification can race the status checks.
  if (
    lifecycle.getClient() !== client ||
    lifecycle.isBusy() ||
    client.activityVersion !== version ||
    clientsWithBackgroundTerminals.has(client)
  )
    return false;
  await lifecycle.stop();
  clientsWithBackgroundTerminals.delete(client);
  retiringLifecycles.delete(lifecycle);
  for (const [id, owner] of threadClients) if (owner === client) threadClients.delete(id);
  return true;
}

export async function stopCodexRuntimeProcess(pid: number): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid Codex app-server PID.");
  const lifecycle = [...managedLifecycles()].find((item) => item.getProcessId() === pid);
  if (!lifecycle) throw new Error("Codex app-server 进程已退出或不属于 Mori。");
  if (!(await releaseRuntime(lifecycle))) {
    throw new Error("该进程仍在使用中，请等待任务、请求或后台终端结束后再退出。");
  }
}

export async function reapIdleCodexRuntimes(now = Date.now()): Promise<void> {
  for (const lifecycle of managedLifecycles()) {
    if (globalStopPromise) return;
    try {
      await releaseRuntime(lifecycle, now - CODEX_APP_SERVER_IDLE_TIMEOUT_MS);
    } catch (error) {
      process.stderr.write(`[eco-codex] idle runtime cleanup failed: ${String(error)}\n`);
    }
  }
}

export function getCodexRuntimeClients(): CodexAppServerClient[] {
  return [
    ...new Set(
      [globalLifecycle, ...[...accountLifecycles.values()].map((entry) => entry.lifecycle), ...[...providerLifecycles.values()].map((entry) => entry.lifecycle), ...retiringLifecycles].flatMap((lifecycle) => {
        const client = lifecycle?.getClient();
        return client ? [client] : [];
      }),
    ),
  ];
}

/** Record resource-panel knowledge that must outlive a single idle probe. */
export function setCodexRuntimeBackgroundTerminalWork(
  client: CodexAppServerClient,
  hasWork: boolean,
): void {
  if (hasWork) clientsWithBackgroundTerminals.add(client);
  else clientsWithBackgroundTerminals.delete(client);
}

export function getCodexRuntimeClientForThread(
  threadId: string,
  defaultClient = globalLifecycle?.getClient(),
): CodexAppServerClient | undefined {
  const owner = getOwnedCodexRuntimeClientForThread(threadId);
  const clients = getCodexRuntimeClients();
  if (owner) return owner;
  return defaultClient && clients.includes(defaultClient) ? defaultClient : globalLifecycle?.getClient();
}

/** Live-turn operations require the actual owner; a control-plane client cannot steer them. */
export function getOwnedCodexRuntimeClientForThread(threadId: string): CodexAppServerClient | undefined {
  const owner = threadClients.get(threadId);
  return owner && getCodexRuntimeClients().includes(owner) ? owner : undefined;
}

/** Unload an idle thread before another generation tries to acquire its disk writer lock. */
export async function handoffCodexRuntimeThread(
  threadId: string,
  target: CodexAppServerClient,
  signal?: AbortSignal,
): Promise<void> {
  const owner = getCodexRuntimeClientForThread(threadId, target);
  if (!owner || owner === target) return;
  const release = retainCodexRuntimeClient(owner);
  try {
    signal?.throwIfAborted();
    const status = await readCodexThreadStatus(owner, threadId);
    if (status === "notLoaded") {
      threadClients.delete(threadId);
      return;
    }
    if (status !== "idle" && status !== "systemError") {
      throw new Error(`Codex thread ${threadId} is still ${status}; cannot move it to the new runtime.`);
    }
    let closed!: () => void;
    let failed!: (error: unknown) => void;
    const done = new Promise<void>((resolve, reject) => {
      closed = resolve;
      failed = reject;
    });
    const remove = owner.addNotificationHandler((method, params) => {
      if (method === "thread/closed" && (params as { threadId?: string })?.threadId === threadId) closed();
    });
    const timeout = setTimeout(
      () => failed(new Error(`Timed out releasing Codex thread ${threadId} from its old runtime.`)),
      15_000,
    );
    const onAbort = () => failed(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    // Attach rejection handling before awaiting the unsubscribe RPC.
    const completion = done.then(() => undefined);
    void completion.catch(() => {});
    try {
      signal?.throwIfAborted();
      await Promise.race([
        owner.request<{ status: string }>("thread/unsubscribe", { threadId }).then((result) => {
          if (result.status === "notLoaded") closed();
          return completion;
        }),
        completion,
      ]);
      threadClients.delete(threadId);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      remove();
    }
  } finally {
    release();
  }
}

export function recordCodexRuntimeThreadOwner(threadId: string, client: CodexAppServerClient): void {
  threadClients.set(threadId, client);
}

/** Hold a generation across preparation, driver startup and its final event delivery. */
export function retainCodexRuntimeClient(client: CodexAppServerClient): () => void {
  client.markActivity();
  clientReservations.set(client, (clientReservations.get(client) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (clientReservations.get(client) ?? 1) - 1;
    if (count > 0) clientReservations.set(client, count);
    else clientReservations.delete(client);
    client.markActivity();
    scheduleRetirementSweep();
    scheduleIdleSweep();
  };
}

function scheduleRetirementSweep(): void {
  if (globalStopPromise || retirementTimer || retirementSweep || retiringLifecycles.size === 0) return;
  retirementTimer = setTimeout(() => {
    retirementTimer = undefined;
    retirementSweep = reapRetiredCodexRuntimes().finally(() => {
      retirementSweep = undefined;
      scheduleRetirementSweep();
    });
  }, 250);
  retirementTimer.unref();
}

async function listRuntimeThreadIds(client: Pick<CodexAppServerClient, "request">): Promise<string[]> {
  const ids: string[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await client.request<{ data: string[]; nextCursor?: string | null }>("thread/loaded/list", {
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    if (!Array.isArray(page.data) || page.data.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error("Cannot retire Codex runtime: invalid loaded thread list.");
    }
    ids.push(...page.data);
    cursor = page.nextCursor ?? undefined;
    if (cursor) {
      if (cursors.has(cursor)) throw new Error("Cannot retire Codex runtime: repeated thread list cursor.");
      cursors.add(cursor);
    }
  } while (cursor);
  return ids;
}

/** Never stop an old generation while a driver or native child still owns work. */
export async function reapRetiredCodexRuntimes(): Promise<void> {
  for (const lifecycle of retiringLifecycles) {
    const client = lifecycle.getClient();
    if (client && (clientReservations.get(client) ?? 0) > 0) continue;
    try {
      if (client?.isInitialized) {
        const ids = await listRuntimeThreadIds(client);
        const statuses = await Promise.all(ids.map((id) => readCodexThreadStatus(client, id)));
        if (statuses.some((status) => status === "active" || status === "unknown")) continue;
        const terminals = await Promise.all(
          ids.map((threadId) =>
            client.request<{ data: unknown[] }>("thread/backgroundTerminals/list", { threadId, limit: 1 }),
          ),
        );
        if (terminals.some((page) => page.data.length > 0)) continue;
      }
      // A driver may have reserved this generation while the status RPC was in flight.
      if (client && (clientReservations.get(client) ?? 0) > 0) continue;
      await lifecycle.stop();
      if (client) clientsWithBackgroundTerminals.delete(client);
      retiringLifecycles.delete(lifecycle);
      for (const [id, owner] of threadClients) if (owner === client) threadClients.delete(id);
    } catch (error) {
      process.stderr.write(`[eco-codex] retired runtime cleanup failed: ${String(error)}\n`);
    }
  }
}

/** Publish only an initialized replacement; the old process keeps its existing turns. */
export async function replaceGlobalCodexRuntimeLifecycle(
  options: CodexRuntimeLifecycleOptions,
): Promise<CodexAppServerClient> {
  while (globalStopPromise) await globalStopPromise;
  const epoch = runtimeEpoch;
  const replacement = replacementTail.then(() => replaceCodexRuntime(options, epoch));
  replacementTail = replacement.then(
    () => {},
    () => {},
  );
  return replacement;
}

async function replaceCodexRuntime(
  options: CodexRuntimeLifecycleOptions,
  epoch: number,
): Promise<CodexAppServerClient> {
  if (epoch !== runtimeEpoch) throw new Error("Codex runtime replacement was cancelled by shutdown.");
  while (globalStopPromise) await globalStopPromise;
  if (epoch !== runtimeEpoch) throw new Error("Codex runtime replacement was cancelled by shutdown.");
  const previous = globalLifecycle;
  const replacement = new CodexRuntimeLifecycle(options);
  startingReplacements.add(replacement);
  let client: CodexAppServerClient;
  try {
    client = await replacement.start();
    if (epoch !== runtimeEpoch) {
      await replacement.stop();
      throw new Error("Codex runtime replacement was cancelled by shutdown.");
    }
  } catch (error) {
    await replacement.stop();
    throw error;
  } finally {
    startingReplacements.delete(replacement);
  }
  globalLifecycle = replacement;
  if (previous) retiringLifecycles.add(previous);
  scheduleRetirementSweep();
  return client;
}

export function getGlobalCodexRuntimeLifecycle(): CodexRuntimeLifecycle | undefined {
  return globalLifecycle;
}

/** Snapshot all app-server child processes currently owned by the desktop. */
export function getCodexRuntimeProcesses(): CodexAppServerProcessView[] {
  const lifecycles = managedLifecycles();
  const processes = new Map<number, CodexAppServerProcessView>();
  for (const lifecycle of lifecycles) {
    const view = lifecycle.getProcessView();
    if (view) processes.set(view.pid, view);
  }
  return [...processes.values()].sort((left, right) => left.pid - right.pid);
}

export async function ensureCodexAccountRuntimeLifecycle(
  accountId: string,
  options: CodexRuntimeLifecycleOptions,
  revision: number | string,
): Promise<CodexAppServerClient> {
  const id = accountId.trim();
  if (!id) throw new Error("ChatGPT Login 会话没有绑定账号。");
  if (options.modelProvider !== undefined && options.modelProvider !== "openai") {
    throw new Error("ChatGPT Login runtime requires the selected openai provider.");
  }
  return ensureScopedCodexRuntime(accountLifecycles, id, {
    ...options, accountId: id, modelProvider: "openai",
  }, revision);
}

/** Different conversation providers must never share a process-level selection. */
export async function ensureCodexProviderRuntimeLifecycle(
  modelProvider: string,
  options: CodexRuntimeLifecycleOptions,
  revision: number | string,
): Promise<CodexAppServerClient> {
  const id = modelProvider.trim();
  if (!id) throw new Error("Codex 会话没有选择供应商。");
  if (options.accountId || (options.modelProvider !== undefined && options.modelProvider !== id)) {
    throw new Error("Codex runtime selection does not match the conversation provider.");
  }
  return ensureScopedCodexRuntime(providerLifecycles, id, { ...options, modelProvider: id }, revision);
}

async function ensureScopedCodexRuntime(
  runtimes: Map<string, ScopedRuntimeEntry>,
  id: string,
  options: CodexRuntimeLifecycleOptions,
  revision: number | string,
): Promise<CodexAppServerClient> {
  while (globalStopPromise) await globalStopPromise;
  const epoch = runtimeEpoch;
  const current = runtimes.get(id);
  if (current?.revision === revision) return current.lifecycle.start();
  const lifecycle = new CodexRuntimeLifecycle(options);
  runtimes.set(id, { lifecycle, revision });
  try {
    const client = await lifecycle.start();
    if (epoch !== runtimeEpoch) throw new Error("Codex runtime startup was cancelled by shutdown.");
    if (current) retiringLifecycles.add(current.lifecycle);
    scheduleRetirementSweep();
    return client;
  } catch (error) {
    if (runtimes.get(id)?.lifecycle === lifecycle) {
      if (current && epoch === runtimeEpoch) runtimes.set(id, current);
      else runtimes.delete(id);
    }
    await lifecycle.stop();
    throw error;
  }
}

/** A changed proxy applies to the account's next turn; active turns retain their client. */
export function invalidateCodexAccountRuntimeLifecycle(accountId: string): void {
  const entry = accountLifecycles.get(accountId);
  if (!entry) return;
  accountLifecycles.delete(accountId);
  retiringLifecycles.add(entry.lifecycle);
  scheduleRetirementSweep();
}

/** Revoked remote credentials must not remain usable in an active app-server. */
export async function revokeCodexAccountRuntimeLifecycle(accountId: string): Promise<void> {
  const entry = accountLifecycles.get(accountId);
  accountLifecycles.delete(accountId);
  const lifecycles = new Set<CodexRuntimeLifecycle>();
  if (entry) lifecycles.add(entry.lifecycle);
  for (const lifecycle of retiringLifecycles) {
    if (lifecycle.getProcessView()?.account?.id === accountId) lifecycles.add(lifecycle);
  }
  for (const lifecycle of lifecycles) retiringLifecycles.delete(lifecycle);
  await Promise.all([...lifecycles].map(lifecycle => lifecycle.stop()));
}

export function setGlobalCodexRuntimeLifecycle(lifecycle: CodexRuntimeLifecycle | undefined): void {
  globalLifecycle = lifecycle;
}

export async function ensureGlobalCodexRuntimeLifecycle(
  options: CodexRuntimeLifecycleOptions,
): Promise<CodexAppServerClient> {
  while (globalStopPromise) {
    await globalStopPromise;
  }
  if (!globalLifecycle) {
    globalLifecycle = new CodexRuntimeLifecycle(options);
  }
  return globalLifecycle.start();
}

export async function stopGlobalCodexRuntimeLifecycle(): Promise<void> {
  if (globalStopPromise) {
    return globalStopPromise;
  }
  runtimeEpoch += 1;
  if (retirementTimer) clearTimeout(retirementTimer);
  retirementTimer = undefined;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = undefined;
  const lifecycles = [...managedLifecycles()];
  const stopPromise = (async () => {
    await Promise.all(lifecycles.map((lifecycle) => lifecycle?.stop?.()));
    await replacementTail;
    await retirementSweep;
    await idleSweep;
    retiringLifecycles.clear();
    clientsWithBackgroundTerminals.clear();
    accountLifecycles.clear();
    providerLifecycles.clear();
    threadClients.clear();
    clientReservations.clear();
  })();
  globalStopPromise = stopPromise;
  try {
    await stopPromise;
    globalLifecycle = undefined;
  } finally {
    if (globalStopPromise === stopPromise) {
      globalStopPromise = undefined;
    }
  }
}
