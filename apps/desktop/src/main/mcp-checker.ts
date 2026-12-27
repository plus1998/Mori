import { watchChildStdin } from "@eco/runtime/child-stdin";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import {
  type McpServerCheckPhase,
  type McpServerCheckResult,
  type McpServerConfigInput,
  parseMcpArgsList,
  parseMcpEnvEntries,
  validateMcpServerInput,
} from "../shared/mcp";
import { resolveCommandExecutable, toSpawnEnv } from "./resolve-command-executable";

const MCP_PROTOCOL_VERSION = "2025-06-18";
export const DEFAULT_CHECK_TIMEOUT_MS = 10_000;
export const PACKAGE_RUNNER_CHECK_TIMEOUT_MS = 60_000;
const MAX_CAPTURED_TEXT = 4_000;
const MAX_PROGRESS_DETAIL_LENGTH = 160;
const JSON_RPC_VERSION = "2.0";

export type PackageRunnerKind = "npm" | "uv" | "bun" | "pnpm" | "yarn";

class CheckCancelledError extends Error {
  constructor() {
    super("已取消检测。");
    this.name = "CheckCancelledError";
  }
}

type JsonRpcId = number | string;

interface JsonRpcRequest {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  method: string;
  params?: unknown;
}

interface JsonRpcNotification {
  jsonrpc: typeof JSON_RPC_VERSION;
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  result?: unknown;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

interface ToolSummary {
  name: string;
}

interface InitializeSummary {
  protocolVersion?: string;
  capabilities: string[];
  serverInfo?: {
    name?: string;
    title?: string;
    version?: string;
  };
}

interface CheckSuccessInput extends InitializeSummary {
  tools?: ToolSummary[];
}

interface CheckProgressUpdate {
  phase: McpServerCheckPhase;
  detail?: string | undefined;
  timeoutMs?: number | undefined;
}

interface CheckOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: CheckProgressUpdate) => void;
}

export function detectPackageRunnerKind(
  command: string,
  args: readonly string[],
): PackageRunnerKind | undefined {
  const trimmed = command.trim();
  if (!trimmed) {
    return undefined;
  }
  const base = trimmed
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(exe|cmd|bat)$/i, "")
    .toLowerCase();
  if (!base) {
    return undefined;
  }
  if (base === "npx") {
    return "npm";
  }
  if (base === "uvx") {
    return "uv";
  }
  if (base === "bunx") {
    return "bun";
  }
  if (base === "pnpx") {
    return "pnpm";
  }
  const nonEmptyArgs = args.map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  if (base === "npm" && nonEmptyArgs[0] === "exec") {
    return "npm";
  }
  if (base === "pnpm" && nonEmptyArgs[0] === "dlx") {
    return "pnpm";
  }
  if (base === "yarn" && nonEmptyArgs[0] === "dlx") {
    return "yarn";
  }
  if (base === "uv" && nonEmptyArgs[0] === "tool" && nonEmptyArgs[1] === "run") {
    return "uv";
  }
  return undefined;
}

export function isPackageRunnerMcpCommand(command: string, args: readonly string[]): boolean {
  return detectPackageRunnerKind(command, args) !== undefined;
}

export function classifyPackageRunnerPhase(
  runner: PackageRunnerKind,
  line: string,
  currentPhase: McpServerCheckPhase,
): McpServerCheckPhase {
  if (currentPhase === "listing_tools") {
    return currentPhase;
  }
  if (currentPhase === "installing") {
    return isPackageRunnerInstallCompleteLine(runner, line) ? "handshaking" : "installing";
  }
  return isPackageRunnerInstallingLine(runner, line) ? "installing" : currentPhase;
}

function isPackageRunnerInstallingLine(runner: PackageRunnerKind, line: string): boolean {
  switch (runner) {
    case "npm":
      return (
        /^need to install the following packages:/i.test(line) ||
        /^npm warn exec\b.*\bwill be installed\b/i.test(line)
      );
    case "uv":
      return (
        /^downloading\s+\S+\s+\([^)]+\)/i.test(line) ||
        /^downloading\s+\S+(?:==|@)/i.test(line) ||
        /^building\s+\S+(?:==|@)/i.test(line) ||
        /^built\s+\S+(?:==|@)/i.test(line) ||
        /^prepared\s+\d+\s+packages?\s+in\b/i.test(line) ||
        /^resolved\s+\d+\s+packages?\s+in\b/i.test(line)
      );
    case "bun":
      return (
        /^resolving dependencies\b/i.test(line) ||
        /^resolved,\s+downloaded and extracted\b/i.test(line) ||
        /^downloading\s+\S+/i.test(line)
      );
    case "pnpm":
      return (
        /^progress:\s+resolved\b/i.test(line) ||
        /^packages:\s+\+\d+/i.test(line) ||
        /^downloading\s+\S+/i.test(line)
      );
    case "yarn":
      return /^➤\s*YN0000:\s*┌\s*(?:Resolution|Fetch|Link) step\b/i.test(line);
  }
}

function isPackageRunnerInstallCompleteLine(runner: PackageRunnerKind, line: string): boolean {
  switch (runner) {
    case "npm":
      return /^added \d+ packages?\b/i.test(line);
    case "uv":
      return /^installed\s+\d+\s+packages?\s+in\b/i.test(line);
    case "bun":
      return /^saved lockfile\b/i.test(line);
    case "pnpm":
      return /^done in\b/i.test(line);
    case "yarn":
      return /^➤\s*YN0000:\s*└\s*Completed in\b/i.test(line);
  }
}

export function resolveCheckTimeoutMs(input: McpServerConfigInput, explicitTimeoutMs?: number): number {
  if (explicitTimeoutMs !== undefined) {
    return explicitTimeoutMs;
  }
  if (input.timeoutSec !== undefined) {
    return input.timeoutSec * 1000;
  }
  if (
    input.transport === "stdio" &&
    isPackageRunnerMcpCommand(input.command ?? "", parseMcpArgsList(input.argsJson ?? "[]"))
  ) {
    return PACKAGE_RUNNER_CHECK_TIMEOUT_MS;
  }
  return DEFAULT_CHECK_TIMEOUT_MS;
}

interface SseEvent {
  event: string;
  data: string;
}

export async function checkMcpServerConnection(
  input: McpServerConfigInput,
  options: CheckOptions = {},
): Promise<McpServerCheckResult> {
  const startedAt = Date.now();

  try {
    throwIfCheckAborted(options.signal);
    validateMcpServerInput(input);
    const timeoutMs = resolveCheckTimeoutMs(input, options.timeoutMs);
    if (input.transport === "stdio") {
      return await checkStdioServer(input, startedAt, timeoutMs, options);
    }
    if (input.transport === "http") {
      return await checkStreamableHttpServer(input, startedAt, timeoutMs, options);
    }
    return await checkLegacySseServer(input, startedAt, timeoutMs, options);
  } catch (caught) {
    if (caught instanceof CheckCancelledError || options.signal?.aborted) {
      return cancelledResult(input, startedAt);
    }
    return failureResult(input, startedAt, errorMessage(caught));
  }
}

async function checkStdioServer(
  input: McpServerConfigInput,
  startedAt: number,
  timeoutMs: number,
  options: CheckOptions,
): Promise<McpServerCheckResult> {
  const command = input.command?.trim();
  if (!command) {
    throw new Error("stdio transport requires a command.");
  }

  const args = parseMcpArgsList(input.argsJson ?? "[]");
  const packageRunnerKind = detectPackageRunnerKind(command, args);
  const packageRunner = packageRunnerKind !== undefined;
  const initialPhase: McpServerCheckPhase = "handshaking";
  let currentPhase: McpServerCheckPhase = initialPhase;
  let lastProgressDetail: string | undefined;

  const emitProgress = (phase: McpServerCheckPhase, detail?: string) => {
    const normalized = detail?.trim() || undefined;
    if (phase === currentPhase && normalized !== undefined && normalized === lastProgressDetail) {
      return;
    }
    currentPhase = phase;
    lastProgressDetail = normalized;
    options.onProgress?.({
      phase,
      ...(normalized ? { detail: normalized } : {}),
      timeoutMs,
    });
  };

  emitProgress(initialPhase);

  const envEntries = Object.fromEntries(
    parseMcpEnvEntries(input.envJson ?? "{}").map((entry) => [entry.key, entry.value]),
  );
  const processEnv = { ...toSpawnEnv(), ...envEntries };
  const child = spawn(resolveCommandExecutable(command), args, {
    env: processEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const client = new StdioMcpClient(child, timeoutMs, {
    packageRunner,
    ...(options.signal ? { signal: options.signal } : {}),
    onStderrLines: (lines) => {
      if (currentPhase === "listing_tools") {
        return;
      }
      let nextPhase: McpServerCheckPhase = currentPhase;
      if (packageRunnerKind) {
        for (const line of lines) {
          nextPhase = classifyPackageRunnerPhase(packageRunnerKind, line, nextPhase);
        }
      }
      const latestLine = lines[lines.length - 1];
      if (latestLine) {
        emitProgress(nextPhase, latestLine);
      }
    },
  });
  try {
    const initialized = await initializeMcpClient(client);
    emitProgress("listing_tools");
    const tools = await maybeListTools(client, initialized.capabilities);
    return successResult(input, startedAt, { ...initialized, ...(tools ? { tools } : {}) });
  } finally {
    await client.close();
  }
}

async function checkStreamableHttpServer(
  input: McpServerConfigInput,
  startedAt: number,
  timeoutMs: number,
  options: CheckOptions,
): Promise<McpServerCheckResult> {
  const url = input.url?.trim();
  if (!url) {
    throw new Error(`${input.transport} transport requires a URL.`);
  }

  options.onProgress?.({ phase: "handshaking", timeoutMs });
  const headers = parsedHeaderEntries(input.headersJson ?? "{}");
  const client = new StreamableHttpMcpClient(url, headers, timeoutMs, options.signal);
  const initialized = await initializeMcpClient(client);
  options.onProgress?.({ phase: "listing_tools", timeoutMs });
  const tools = await maybeListTools(client, initialized.capabilities);
  return successResult(input, startedAt, { ...initialized, ...(tools ? { tools } : {}) });
}

async function checkLegacySseServer(
  input: McpServerConfigInput,
  startedAt: number,
  timeoutMs: number,
  options: CheckOptions,
): Promise<McpServerCheckResult> {
  const url = input.url?.trim();
  if (!url) {
    throw new Error(`${input.transport} transport requires a URL.`);
  }

  options.onProgress?.({ phase: "handshaking", timeoutMs });
  const headers = parsedHeaderEntries(input.headersJson ?? "{}");
  const client = await LegacySseMcpClient.connect(url, headers, timeoutMs, options.signal);
  try {
    const initialized = await initializeMcpClient(client);
    options.onProgress?.({ phase: "listing_tools", timeoutMs });
    const tools = await maybeListTools(client, initialized.capabilities);
    return successResult(input, startedAt, { ...initialized, ...(tools ? { tools } : {}) });
  } finally {
    await client.close();
  }
}

interface McpClientLike {
  request(method: string, params?: unknown): Promise<unknown>;
  notify(method: string, params?: unknown): Promise<void>;
}

async function initializeMcpClient(client: McpClientLike): Promise<InitializeSummary> {
  const result = await client.request("initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: {
      name: "Mori",
      version: "0.0.1",
    },
  });
  const initialized = parseInitializeResult(result);
  await client.notify("notifications/initialized");
  return initialized;
}

async function maybeListTools(
  client: McpClientLike,
  capabilities: readonly string[],
): Promise<ToolSummary[] | undefined> {
  if (!capabilities.includes("tools")) {
    return undefined;
  }
  const result = await client.request("tools/list", {});
  return parseToolsListResult(result);
}

class StdioMcpClient implements McpClientLike {
  private nextId = 1;
  private stdout = "";
  private stderr = "";
  private closed = false;
  private readonly onAbort?: () => void;
  private readonly pending = new Map<
    JsonRpcId,
    {
      method: string;
      resolve: (response: JsonRpcResponse) => void;
      reject: (error: Error) => void;
      timeout: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly timeoutMs: number,
    private readonly options: {
      packageRunner?: boolean;
      signal?: AbortSignal;
      onStderrLines?: (lines: string[]) => void;
    } = {},
  ) {
    watchChildStdin(child.stdin, "mcp.check", child.pid, error => {
      this.rejectAll(error);
      if (!this.closed && !child.killed) child.kill("SIGTERM");
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.handleStdout(chunk));
    child.stderr.on("data", (chunk: string) => {
      this.stderr = truncateTail(this.stderr + chunk, MAX_CAPTURED_TEXT);
      const lines = extractProgressLines(chunk);
      if (lines.length > 0) {
        this.options.onStderrLines?.(lines);
      }
    });
    child.on("error", (error) => this.rejectAll(new Error(`MCP 进程启动失败: ${error.message}`)));
    child.on("exit", (code, signal) => {
      this.closed = true;
      if (this.pending.size === 0) {
        return;
      }
      const suffix = this.stderr ? `\nstderr: ${this.stderr.trim()}` : "";
      this.rejectAll(
        new Error(`MCP 进程提前退出（code=${code ?? "null"}, signal=${signal ?? "null"}）。${suffix}`),
      );
    });
    if (options.signal) {
      const abortHandler = () => {
        this.rejectAll(new CheckCancelledError());
      };
      this.onAbort = abortHandler;
      if (options.signal.aborted) {
        abortHandler();
      } else {
        options.signal.addEventListener("abort", abortHandler, { once: true });
      }
    }
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    throwIfCheckAborted(this.options.signal);
    const id = this.nextId++;
    const request: JsonRpcRequest = {
      jsonrpc: JSON_RPC_VERSION,
      id,
      method,
      ...(params === undefined ? {} : { params }),
    };
    this.writeMessage(request);

    const response = await new Promise<JsonRpcResponse>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        const hint =
          method === "initialize" && this.options.packageRunner
            ? "首次下载或安装依赖可能耗时较长，可在高级选项中调大超时时间（秒）。"
            : "";
        const suffix = this.stderr ? ` stderr: ${this.stderr.trim()}` : "";
        reject(new Error(`等待 ${method} 响应超时（${this.timeoutMs}ms）。${hint}${suffix}`));
      }, this.timeoutMs);
      this.pending.set(id, { method, resolve, reject, timeout });
    });
    return unwrapJsonRpcResponse(response, method);
  }

  async notify(method: string, params?: unknown): Promise<void> {
    const notification: JsonRpcNotification = {
      jsonrpc: JSON_RPC_VERSION,
      method,
      ...(params === undefined ? {} : { params }),
    };
    this.writeMessage(notification);
  }

  async close(): Promise<void> {
    if (this.onAbort && this.options.signal) {
      this.options.signal.removeEventListener("abort", this.onAbort);
    }
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
    }
    this.pending.clear();
    try {
      this.child.stdin.end();
    } catch {
      // Ignore cleanup failures; a successful health check should not depend on graceful shutdown.
    }

    if (this.closed || this.child.exitCode !== null || this.child.signalCode !== null) {
      return;
    }
    const exitedAfterStdin = await waitForProcessExit(this.child, 500);
    if (exitedAfterStdin) {
      return;
    }
    this.child.kill("SIGTERM");
    const exitedAfterTerm = await waitForProcessExit(this.child, 500);
    if (!exitedAfterTerm) {
      this.child.kill("SIGKILL");
      await waitForProcessExit(this.child, 500);
    }
  }

  private writeMessage(message: JsonRpcRequest | JsonRpcNotification | JsonRpcResponse): void {
    if (this.closed || !this.child.stdin.writable) {
      throw new Error("MCP 进程 stdin 不可写。");
    }
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleStdout(chunk: string): void {
    this.stdout += chunk;
    for (;;) {
      const newlineIndex = this.stdout.indexOf("\n");
      if (newlineIndex < 0) {
        break;
      }
      const line = this.stdout.slice(0, newlineIndex).trim();
      this.stdout = this.stdout.slice(newlineIndex + 1);
      if (!line) {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        this.rejectAll(new Error(`MCP stdout 输出不是合法 JSON-RPC 消息: ${truncateMiddle(line, 500)}`));
        this.child.kill("SIGTERM");
        return;
      }
      this.handleJsonRpcMessage(parsed);
    }
  }

  private handleJsonRpcMessage(message: unknown): void {
    if (isJsonRpcResponse(message)) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timeout);
      this.pending.delete(message.id);
      pending.resolve(message);
      return;
    }

    if (isJsonRpcServerRequest(message)) {
      if (!this.closed && this.child.stdin.writable) this.respondToServerRequest(message);
    }
  }

  private respondToServerRequest(request: JsonRpcRequest): void {
    if (request.method === "ping") {
      this.writeMessage({ jsonrpc: JSON_RPC_VERSION, id: request.id, result: {} });
      return;
    }
    if (request.method === "roots/list") {
      this.writeMessage({ jsonrpc: JSON_RPC_VERSION, id: request.id, result: { roots: [] } });
      return;
    }
    this.writeMessage({
      jsonrpc: JSON_RPC_VERSION,
      id: request.id,
      error: {
        code: -32601,
        message: `Mori MCP 检测未实现客户端方法 ${request.method}。`,
      },
    });
  }

  private rejectAll(error: Error): void {
    for (const [id, pending] of this.pending.entries()) {
      clearTimeout(pending.timeout);
      this.pending.delete(id);
      pending.reject(error);
    }
  }
}

class StreamableHttpMcpClient implements McpClientLike {
  private nextId = 1;
  private sessionId: string | undefined;
  private protocolVersion = MCP_PROTOCOL_VERSION;

  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string>,
    private readonly timeoutMs: number,
    private readonly externalSignal?: AbortSignal,
  ) {}

  async request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    const response = await this.postJsonRpc({
      jsonrpc: JSON_RPC_VERSION,
      id,
      method,
      ...(params === undefined ? {} : { params }),
    });
    const result = unwrapJsonRpcResponse(response.message, method);
    if (method === "initialize") {
      const sessionId = response.headers.get("mcp-session-id");
      if (sessionId) {
        this.sessionId = sessionId;
      }
      const initialized = parseInitializeResult(result);
      if (initialized.protocolVersion) {
        this.protocolVersion = initialized.protocolVersion;
      }
    }
    return result;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    await this.postJsonRpc({
      jsonrpc: JSON_RPC_VERSION,
      method,
      ...(params === undefined ? {} : { params }),
    });
  }

  private async postJsonRpc(
    message: JsonRpcRequest | JsonRpcNotification,
  ): Promise<{ message: JsonRpcResponse; headers: Headers }> {
    throwIfCheckAborted(this.externalSignal);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const onExternalAbort = () => controller.abort(new CheckCancelledError());
    this.externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    try {
      const includeProtocolHeaders = message.method !== "initialize";
      const response = await fetch(this.url, {
        method: "POST",
        headers: this.buildHeaders(includeProtocolHeaders),
        body: JSON.stringify(message),
        signal: controller.signal,
      });
      if (!response.ok && response.status !== 202) {
        throw new Error(await httpErrorMessage(response));
      }
      if (!("id" in message)) {
        return { message: { jsonrpc: JSON_RPC_VERSION, id: 0, result: {} }, headers: response.headers };
      }
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (contentType.includes("application/json")) {
        return { message: parseJsonRpcResponse(await response.text()), headers: response.headers };
      }
      if (contentType.includes("text/event-stream")) {
        return {
          message: parseJsonRpcResponseFromSse(await response.text(), message.id),
          headers: response.headers,
        };
      }
      throw new Error(
        `HTTP 响应 Content-Type 不是 MCP 支持的 application/json 或 text/event-stream: ${contentType || "空"}`,
      );
    } catch (caught) {
      if (this.externalSignal?.aborted || caught instanceof CheckCancelledError) {
        throw new CheckCancelledError();
      }
      if (isAbortError(caught)) {
        throw new Error(`HTTP MCP 请求超时（${this.timeoutMs}ms）。`);
      }
      throw caught;
    } finally {
      clearTimeout(timeout);
      this.externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  private buildHeaders(includeProtocolHeaders: boolean): Record<string, string> {
    return {
      ...this.headers,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(includeProtocolHeaders && this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}),
      ...(includeProtocolHeaders ? { "MCP-Protocol-Version": this.protocolVersion } : {}),
    };
  }
}

class LegacySseMcpClient implements McpClientLike {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<
    JsonRpcId,
    {
      method: string;
      resolve: (response: JsonRpcResponse) => void;
      reject: (error: Error) => void;
      timeout: ReturnType<typeof setTimeout>;
    }
  >();

  private constructor(
    private readonly endpoint: string,
    private readonly headers: Record<string, string>,
    private readonly controller: AbortController,
    private readonly timeoutMs: number,
    private readonly externalSignal?: AbortSignal,
  ) {
    if (externalSignal) {
      const onExternalAbort = () => {
        this.rejectAll(new CheckCancelledError());
        this.controller.abort(new CheckCancelledError());
      };
      if (externalSignal.aborted) {
        onExternalAbort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }
  }

  static async connect(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number,
    externalSignal?: AbortSignal,
  ): Promise<LegacySseMcpClient> {
    throwIfCheckAborted(externalSignal);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort(new CheckCancelledError());
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { ...headers, Accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(await httpErrorMessage(response));
      }
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (!contentType.includes("text/event-stream")) {
        throw new Error(`SSE MCP 响应 Content-Type 不是 text/event-stream: ${contentType || "空"}`);
      }
      if (!response.body) {
        throw new Error("SSE MCP 响应没有可读取的 body。");
      }

      const reader = response.body.getReader();
      const endpoint = await readLegacyEndpoint(reader, url, timeoutMs);
      const client = new LegacySseMcpClient(endpoint, headers, controller, timeoutMs, externalSignal);
      client.readMessages(reader);
      return client;
    } catch (caught) {
      controller.abort();
      if (externalSignal?.aborted || caught instanceof CheckCancelledError) {
        throw new CheckCancelledError();
      }
      if (isAbortError(caught)) {
        throw new Error(`SSE MCP 连接超时（${timeoutMs}ms）。`);
      }
      throw caught;
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    const responsePromise = new Promise<JsonRpcResponse>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`等待 ${method} SSE 响应超时（${this.timeoutMs}ms）。`));
      }, this.timeoutMs);
      this.pending.set(id, { method, resolve, reject, timeout });
    });

    await this.post({
      jsonrpc: JSON_RPC_VERSION,
      id,
      method,
      ...(params === undefined ? {} : { params }),
    });
    return unwrapJsonRpcResponse(await responsePromise, method);
  }

  async notify(method: string, params?: unknown): Promise<void> {
    await this.post({
      jsonrpc: JSON_RPC_VERSION,
      method,
      ...(params === undefined ? {} : { params }),
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
    }
    this.pending.clear();
    this.controller.abort();
  }

  private async post(message: JsonRpcRequest | JsonRpcNotification): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: {
          ...this.headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(message),
        signal: controller.signal,
      });
      if (!response.ok && response.status !== 202) {
        throw new Error(await httpErrorMessage(response));
      }
    } catch (caught) {
      if (isAbortError(caught)) {
        throw new Error(`SSE MCP POST 请求超时（${this.timeoutMs}ms）。`);
      }
      throw caught;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async readMessages(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    const parser = new SseParser();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          if (event.event !== "message" || !event.data.trim()) {
            continue;
          }
          const message = parseJsonRpcResponse(event.data);
          const pending = this.pending.get(message.id);
          if (!pending) {
            continue;
          }
          clearTimeout(pending.timeout);
          this.pending.delete(message.id);
          pending.resolve(message);
        }
      }
      if (!this.closed) {
        this.rejectAll(new Error("SSE MCP 连接在检测完成前关闭。"));
      }
    } catch (caught) {
      if (!this.closed && !isAbortError(caught)) {
        this.rejectAll(new Error(`读取 SSE MCP 消息失败: ${errorMessage(caught)}`));
      }
    }
  }

  private rejectAll(error: Error): void {
    for (const [id, pending] of this.pending.entries()) {
      clearTimeout(pending.timeout);
      this.pending.delete(id);
      pending.reject(error);
    }
  }
}

async function readLegacyEndpoint(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  baseUrl: string,
  timeoutMs: number,
): Promise<string> {
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const remaining = Math.max(1, deadline - Date.now());
    const { value, done } = await withTimeout(reader.read(), remaining, "等待 SSE endpoint 事件超时。");
    if (done) {
      throw new Error("SSE MCP 连接在 endpoint 事件前关闭。");
    }
    for (const event of parser.push(decoder.decode(value, { stream: true }))) {
      if (event.event === "endpoint" && event.data.trim()) {
        return new URL(event.data.trim(), baseUrl).toString();
      }
    }
  }
}

class SseParser {
  private buffer = "";

  push(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    const events: SseEvent[] = [];
    for (;;) {
      const separator = this.buffer.indexOf("\n\n");
      if (separator < 0) {
        break;
      }
      const block = this.buffer.slice(0, separator);
      this.buffer = this.buffer.slice(separator + 2);
      const event = parseSseBlock(block);
      if (event) {
        events.push(event);
      }
    }
    return events;
  }
}

function parseSseBlock(block: string): SseEvent | undefined {
  let event = "message";
  const data: string[] = [];
  for (const rawLine of block.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(":")) {
      continue;
    }
    const separator = line.indexOf(":");
    const field = separator >= 0 ? line.slice(0, separator) : line;
    const value = separator >= 0 ? line.slice(separator + 1).replace(/^ /, "") : "";
    if (field === "event") {
      event = value || "message";
    } else if (field === "data") {
      data.push(value);
    }
  }
  if (data.length === 0) {
    return undefined;
  }
  return { event, data: data.join("\n") };
}

function parseInitializeResult(result: unknown): InitializeSummary {
  if (!isRecord(result)) {
    throw new Error("initialize 响应缺少 result 对象。");
  }
  const capabilitiesRecord = isRecord(result.capabilities) ? result.capabilities : {};
  const capabilities = Object.entries(capabilitiesRecord)
    .filter(([, value]) => value !== false && value !== null && value !== undefined)
    .map(([key]) => key)
    .sort();
  const serverInfo = parseServerInfo(result.serverInfo);
  const protocolVersion = typeof result.protocolVersion === "string" ? result.protocolVersion : undefined;
  return {
    ...(protocolVersion ? { protocolVersion } : {}),
    capabilities,
    ...(serverInfo ? { serverInfo } : {}),
  };
}

function parseServerInfo(value: unknown): InitializeSummary["serverInfo"] | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const info: NonNullable<InitializeSummary["serverInfo"]> = {};
  if (typeof value.name === "string") info.name = value.name;
  if (typeof value.title === "string") info.title = value.title;
  if (typeof value.version === "string") info.version = value.version;
  return Object.keys(info).length > 0 ? info : undefined;
}

function parseToolsListResult(result: unknown): ToolSummary[] {
  if (!isRecord(result) || !Array.isArray(result.tools)) {
    throw new Error("tools/list 响应缺少 tools 数组。");
  }
  return result.tools
    .map((tool): ToolSummary | undefined => {
      if (!isRecord(tool) || typeof tool.name !== "string" || !tool.name.trim()) {
        return undefined;
      }
      return { name: tool.name };
    })
    .filter((tool): tool is ToolSummary => Boolean(tool));
}

function successResult(
  input: McpServerConfigInput,
  startedAt: number,
  success: CheckSuccessInput,
): McpServerCheckResult {
  const toolsCount = success.tools?.length;
  const toolNames = success.tools?.slice(0, 20).map((tool) => tool.name);
  const capabilityText = success.capabilities.length > 0 ? success.capabilities.join(", ") : "未声明能力";
  const message =
    toolsCount === undefined
      ? `握手成功；服务能力：${capabilityText}。`
      : `握手成功；发现 ${toolsCount} 个工具。`;
  return {
    ok: true,
    serverName: input.name.trim(),
    transport: input.transport,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    message,
    capabilities: success.capabilities,
    ...(success.protocolVersion ? { protocolVersion: success.protocolVersion } : {}),
    ...(success.serverInfo ? { serverInfo: success.serverInfo } : {}),
    ...(toolsCount !== undefined ? { toolsCount } : {}),
    ...(toolNames && toolNames.length > 0 ? { toolNames } : {}),
  };
}

function failureResult(
  input: McpServerConfigInput,
  startedAt: number,
  message: string,
  details?: string,
): McpServerCheckResult {
  return {
    ok: false,
    serverName: input.name.trim() || "未命名 MCP",
    transport: input.transport,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    message,
    ...(details ? { details } : {}),
    capabilities: [],
  };
}

function cancelledResult(input: McpServerConfigInput, startedAt: number): McpServerCheckResult {
  return {
    ok: false,
    cancelled: true,
    serverName: input.name.trim() || "未命名 MCP",
    transport: input.transport,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    message: "已取消检测。",
    capabilities: [],
  };
}

function throwIfCheckAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new CheckCancelledError();
  }
}

function extractProgressLines(chunk: string): string[] {
  const cleaned = chunk.replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "\n");
  return cleaned
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line.length <= MAX_PROGRESS_DETAIL_LENGTH ? line : `${line.slice(0, MAX_PROGRESS_DETAIL_LENGTH - 1)}…`,
    );
}

function unwrapJsonRpcResponse(response: JsonRpcResponse, method: string): unknown {
  if (response.error) {
    const errorMessage = response.error.message || JSON.stringify(response.error);
    throw new Error(`${method} 返回 JSON-RPC 错误: ${errorMessage}`);
  }
  if (!("result" in response)) {
    throw new Error(`${method} 响应缺少 result。`);
  }
  return response.result;
}

function parseJsonRpcResponse(raw: string): JsonRpcResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`响应不是合法 JSON: ${truncateMiddle(raw.trim(), 500)}`);
  }
  if (!isJsonRpcResponse(parsed)) {
    throw new Error(`响应不是合法 JSON-RPC response: ${truncateMiddle(raw.trim(), 500)}`);
  }
  return parsed;
}

function parseJsonRpcResponseFromSse(raw: string, expectedId: JsonRpcId): JsonRpcResponse {
  for (const event of parseSseText(raw)) {
    if (event.event !== "message" || !event.data.trim()) {
      continue;
    }
    const response = parseJsonRpcResponse(event.data);
    if (response.id === expectedId) {
      return response;
    }
  }
  throw new Error(`SSE 响应中没有找到 id=${String(expectedId)} 的 JSON-RPC response。`);
}

function parseSseText(raw: string): SseEvent[] {
  const parser = new SseParser();
  return parser.push(`${raw}\n\n`);
}

function isJsonRpcResponse(value: unknown): value is JsonRpcResponse {
  return (
    isRecord(value) &&
    value.jsonrpc === JSON_RPC_VERSION &&
    (typeof value.id === "number" || typeof value.id === "string") &&
    ("result" in value || "error" in value)
  );
}

function isJsonRpcServerRequest(value: unknown): value is JsonRpcRequest {
  return (
    isRecord(value) &&
    value.jsonrpc === JSON_RPC_VERSION &&
    (typeof value.id === "number" || typeof value.id === "string") &&
    typeof value.method === "string"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsedHeaderEntries(raw: string): Record<string, string> {
  return Object.fromEntries(parseMcpEnvEntries(raw).map((entry) => [entry.key, entry.value]));
}

async function httpErrorMessage(response: Response): Promise<string> {
  const body = truncateMiddle((await response.text()).trim(), 800);
  return `HTTP ${response.status} ${response.statusText}${body ? `: ${body}` : ""}`;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncateTail(value: string, max: number): string {
  return value.length <= max ? value : value.slice(value.length - max);
}

function truncateMiddle(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  const half = Math.floor((max - 3) / 2);
  return `${value.slice(0, half)}...${value.slice(value.length - half)}`;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function waitForProcessExit(
  child: ChildProcessWithoutNullStreams,
  timeoutMs: number,
): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return true;
  }
  return Promise.race([
    once(child, "exit").then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]);
}
