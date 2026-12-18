import {
  type AcpGenerateImageHandler,
  type AcpGenerateImageOutcome,
  type AcpTaskHandler,
  type AcpTaskOutcome,
  type AcpUpdateTodosHandler,
  type AcpUpdateTodosOutcome,
  isCursorMethod,
  parseAcpGenerateImageRequest,
  parseAcpTaskRequest,
  parseAcpUpdateTodosRequest,
} from "./acp-cursor-extensions.js";
import {
  type AcpFsHandler,
  type AcpFsReadRequest,
  type AcpFsWriteRequest,
  PathEscapesWorkspaceError,
  parseAcpFsReadRequest,
  parseAcpFsWriteRequest,
} from "./acp-fs.js";
import type { AcpJsonRpcPeer, JsonRpcId, JsonRpcRequest } from "./acp-jsonrpc.js";
import type { AcpMcpServer } from "./acp-mcp.js";
import {
  parseAcpPermissionRequest,
  resolveAcpPermissionAutoAllow,
  resolveAcpPermissionReject,
} from "./acp-permission.js";
import { agentSupportsSessionDelete } from "./acp-session-delete.js";
import {
  ACP_IDLE_TIMEOUT_MS,
  ACP_LOAD_SESSION_UNSUPPORTED,
  ACP_PROTOCOL,
  ACP_SESSION_DELETE_UNSUPPORTED,
  ACP_SESSION_FORK_UNSUPPORTED,
  type AcpAskQuestionHandler,
  type AcpAskQuestionOutcome,
  type AcpAskQuestionRequest,
  type AcpClientInfo,
  type AcpClientOptions,
  type AcpObservedSubagent,
  type AcpSubagentEvent,
  type AcpCreatePlanHandler,
  type AcpCreatePlanOutcome,
  type AcpCreatePlanRequest,
  type AcpElicitationHandler,
  type AcpElicitationOutcome,
  type AcpElicitationRequest,
  type AcpInitializeResult,
  type AcpNewSessionResult,
  type AcpPermissionHandler,
  type AcpPermissionOutcome,
  type AcpSessionModeId,
} from "./acp-types.js";

// ACP v1 does not retire a child ID when it becomes idle. Retain ownership until
// the peer closes, but bound connection memory. The driver separately retires live resources.
const MAX_CONNECTION_CHILD_IDENTITIES = 65_536;
const MAX_CHILD_SESSION_ID_LENGTH = 512;

const DEFAULT_CLIENT_INFO: AcpClientInfo = {
  name: "eco",
  version: "0.0.0",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when `initialize` advertised standard ACP `sessionCapabilities.fork`. */
export function agentSupportsSessionFork(initializeResult: {
  agentCapabilities?: { sessionCapabilities?: unknown };
}): boolean {
  const caps = initializeResult.agentCapabilities?.sessionCapabilities;
  return isRecord(caps) && isRecord(caps.fork);
}

/** True when `initialize` advertised standard ACP `sessionCapabilities.close`. */
export function agentSupportsSessionClose(initializeResult: {
  agentCapabilities?: { sessionCapabilities?: unknown };
}): boolean {
  const caps = initializeResult.agentCapabilities?.sessionCapabilities;
  return isRecord(caps) && isRecord(caps.close);
}

/**
 * Antigravity CLI 1.5.28+ honors `_meta.jetbrains.air.fork.messageId` in `session/fork`.
 * Older CLIs (1.5.23–1.5.27) ignore `_meta` and silently fork the entire session tail,
 * so mid-history forks MUST check version >= 1.5.28 before calling `session/fork`.
 */
export function agentSupportsAntigravityPerTurnFork(initializeResult: {
  agentCapabilities?: { sessionCapabilities?: unknown };
  agentInfo?: { version?: unknown };
}): boolean {
  if (!agentSupportsSessionFork(initializeResult)) return false;
  const raw = typeof initializeResult.agentInfo?.version === "string" ? initializeResult.agentInfo.version.trim() : "";
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(raw);
  if (!match) return false;
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (major !== 1) return major > 1;
  if (minor !== 5) return minor > 5;
  return patch >= 28;
}

/**
 * Wire `_meta` payload for Antigravity 1.5.28+ per-turn `session/fork`.
 * Verified against `agy 1.5.29`: nested `{ jetbrains: { air: { fork: { messageId } } } }`.
 */
export function buildAntigravityPerTurnForkMeta(messageId: string): Record<string, unknown> {
  const trimmed = messageId.trim();
  if (!trimmed) {
    throw new Error("Antigravity per-turn session/fork requires a non-empty messageId.");
  }
  return {
    jetbrains: {
      air: {
        fork: {
          messageId: trimmed,
        },
      },
    },
  };
}

/** True when `initialize` advertised Antigravity CLI >= 1.5.31, which handles `/usage` in `agy acp`. */
export function agentSupportsAntigravityAcpUsage(initializeResult: {
  agentInfo?: unknown;
  [key: string]: unknown;
}): boolean {
  const agentInfo = isRecord(initializeResult.agentInfo) ? initializeResult.agentInfo : undefined;
  const raw = typeof agentInfo?.version === "string" ? agentInfo.version.trim() : "";
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(raw);
  if (!match) return false;
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (major !== 1) return major > 1;
  if (minor !== 5) return minor > 5;
  return patch >= 31;
}

/** True when `initialize` advertised Antigravity `_meta.antigravity.autoReview`. */
export function agentSupportsAutoReview(initializeResult: {
  agentCapabilities?: Record<string, unknown>;
}): boolean {
  const meta = initializeResult.agentCapabilities?._meta;
  if (!isRecord(meta) || !isRecord(meta.antigravity)) return false;
  return meta.antigravity.autoReview === true;
}

export class AcpClient {
  private readonly peer: AcpJsonRpcPeer;
  private readonly clientInfo: AcpClientInfo;
  private readonly onCreatePlan: AcpCreatePlanHandler | undefined;
  private readonly onAskQuestion: AcpAskQuestionHandler | undefined;
  private readonly onElicitation: AcpElicitationHandler | undefined;
  private readonly onRequestPermission: AcpPermissionHandler | undefined;
  private readonly fsHandler: import("./acp-fs.js").AcpFsHandler | undefined;
  private readonly onTask: AcpTaskHandler | undefined;
  private readonly onUpdateTodos: AcpUpdateTodosHandler | undefined;
  private readonly onGenerateImage: AcpGenerateImageHandler | undefined;
  private initializeResult: AcpInitializeResult | undefined;
  private activeSessionId: string | undefined;
  private readonly onSubagentEvent: ((event: AcpSubagentEvent) => void) | undefined;
  private readonly roots = new Set<string>();
  private readonly children = new Map<string, AcpObservedSubagent>();

  private supportsChildObservation(): boolean {
    return Boolean(this.onSubagentEvent && this.initializeResult?.protocolVersion === 1);
  }

  private rememberRoot(sessionId: string): void {
    this.assertNotChild(sessionId);
    if (this.supportsChildObservation()) this.roots.add(sessionId);
  }

  private assertNotChild(sessionId: string): void {
    if (this.children.has(sessionId)) throw new Error("ACP child sessions cannot be controlled by this method");
  }

  private handleSubagentUpdate(params: unknown): void {
    if (!this.supportsChildObservation() || !isRecord(params) || typeof params.sessionId !== "string" ||
      !isRecord(params.update)) return;
    const parentId = params.sessionId;
    const update = params.update;
    if (update.sessionUpdate !== "subagent_update") {
      const child = this.children.get(parentId);
      if (child) this.onSubagentEvent?.({ kind: "update", child: { ...child }, update });
      return;
    }
    if (!this.roots.has(parentId) && !this.children.has(parentId)) return;
    const id = update.sessionId;
    if (typeof id !== "string" || !id.trim() || id.length > MAX_CHILD_SESSION_ID_LENGTH || id === parentId || this.roots.has(id)) return;
    const previous = this.children.get(id);
    if ((previous && previous.parentSessionId !== parentId) || (!previous && this.children.size >= MAX_CONNECTION_CHILD_IDENTITIES)) return;
    const title = update.title === undefined ? previous?.title : typeof update.title === "string" ? update.title.slice(0, 512) : undefined;
    const reported = isRecord(update.state) ? update.state.state : undefined;
    const state = update.state === undefined ? previous?.state :
      reported === "running" || reported === "requires_action" || reported === "idle" || reported === "unknown" ? reported : undefined;
    const stopReason = update.state === undefined ? previous?.stopReason :
      isRecord(update.state) && typeof update.state.stopReason === "string" ? update.state.stopReason.slice(0, 64) : undefined;
    const child: AcpObservedSubagent = {
      sessionId: id, parentSessionId: parentId,
      rootSessionId: this.children.get(parentId)?.rootSessionId ?? parentId,
      ...(stopReason !== undefined ? { stopReason } : {}),
      canCancel: update.capabilities === undefined ? previous?.canCancel ?? false :
        isRecord(update.capabilities) && isRecord(update.capabilities.cancel),
      ...(title !== undefined ? { title } : {}),
      ...(state !== undefined ? { state } : {}),
    };
    this.children.set(id, child);
    this.onSubagentEvent?.({ kind: "subagent", child: { ...child } });
  }

  constructor(options: AcpClientOptions) {
    this.peer = options.peer;
    this.onSubagentEvent = options.onSubagentEvent;
    if (this.onSubagentEvent) {
      this.peer.onNotification(ACP_PROTOCOL.notifications.sessionUpdate, params => this.handleSubagentUpdate(params));
    }
    this.clientInfo = options.clientInfo ?? DEFAULT_CLIENT_INFO;
    this.onCreatePlan = options.onCreatePlan;
    this.onAskQuestion = options.onAskQuestion;
    this.onElicitation = options.onElicitation;
    this.onRequestPermission = options.onRequestPermission;
    this.fsHandler = options.fsHandler;
    this.onTask = options.onTask;
    this.onUpdateTodos = options.onUpdateTodos;
    this.onGenerateImage = options.onGenerateImage;
    this.peer.onRequest((request, signal) => this.handleIncomingRequest(request, signal));
    this.bindCursorExtensionNotifications();
  }

  async initialize(): Promise<AcpInitializeResult> {
    const result = await this.peer.request(ACP_PROTOCOL.methods.initialize, {
      protocolVersion: ACP_PROTOCOL.protocolVersion,
      // Empty fs/terminal capabilities: Cursor uses its own FS.
      // session/request_permission is answered by Eco (or auto-allow when no handler).
      clientCapabilities: {
        ...(this.onElicitation ? { elicitation: { form: {} } } : {}),
        ...(this.onSubagentEvent ? { subagents: {} } : {}),
      },
      clientInfo: this.clientInfo,
    });
    if (!isRecord(result) || typeof result.protocolVersion !== "number") {
      throw new Error("ACP initialize returned invalid result");
    }
    this.initializeResult = result as AcpInitializeResult;
    return this.initializeResult;
  }

  /** Send notifications/initialized */
  confInitialized(): void {
    this.peer.notify(ACP_PROTOCOL.notifications.initialized);
  }

  async newSession(input: {
    cwd: string;
    mcpServers?: readonly AcpMcpServer[];
    meta?: Record<string, unknown>;
  }): Promise<{ sessionId: string } & Record<string, unknown>> {
    const result = await this.peer.request(ACP_PROTOCOL.methods.sessionNew, {
      cwd: input.cwd,
      mcpServers: input.mcpServers ?? [],
      ...(input.meta ? { _meta: input.meta } : {}),
    });
    if (!isRecord(result) || typeof result.sessionId !== "string") {
      throw new Error("ACP session/new returned no sessionId");
    }
    const session = { ...(result as AcpNewSessionResult) };
    this.rememberRoot(session.sessionId);
    this.activeSessionId = session.sessionId;
    return session;
  }

  /**
   * Load an existing session.
   * Measured Cursor shape requires `mcpServers` (array); defaults to [].
   * Result includes `models` / `modes` (same shape as session/new) when the agent returns them.
   */
  async loadSession(input: {
    sessionId: string;
    cwd: string;
    mcpServers?: readonly AcpMcpServer[];
    meta?: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    this.assertNotChild(input.sessionId);
    const caps = this.initializeResult?.agentCapabilities;
    if (!caps || caps.loadSession !== true) {
      throw new Error(`${ACP_LOAD_SESSION_UNSUPPORTED}: agent did not advertise loadSession: true`);
    }
    try {
      const result = await this.peer.request(
        ACP_PROTOCOL.methods.sessionLoad,
        {
          sessionId: input.sessionId,
          cwd: input.cwd,
          mcpServers: input.mcpServers ?? [],
          ...(input.meta ? { _meta: input.meta } : {}),
        },
        { idleTimeoutMs: ACP_IDLE_TIMEOUT_MS },
      );
      this.rememberRoot(input.sessionId);
      this.activeSessionId = input.sessionId;
      return isRecord(result) ? result : {};
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/method not found/i.test(message)) {
        throw new Error(`${ACP_LOAD_SESSION_UNSUPPORTED}: session/load not available (${message})`);
      }
      throw error;
    }
  }

  /**
   * Fork an existing session into a new active ACP session (whole-session tail fork).
   * Requires `agentCapabilities.sessionCapabilities.fork` (e.g. Antigravity CLI >= 1.5.23).
   */
  async forkSession(input: {
    sessionId: string;
    cwd: string;
    mcpServers?: readonly AcpMcpServer[];
    meta?: Record<string, unknown>;
  }): Promise<{ sessionId: string } & Record<string, unknown>> {
    this.assertNotChild(input.sessionId);
    if (!agentSupportsSessionFork(this.initializeResult ?? {})) {
      throw new Error(
        `${ACP_SESSION_FORK_UNSUPPORTED}: agent did not advertise sessionCapabilities.fork`,
      );
    }
    try {
      const result = await this.peer.request(
        ACP_PROTOCOL.methods.sessionFork,
        {
          sessionId: input.sessionId,
          cwd: input.cwd,
          mcpServers: input.mcpServers ?? [],
          ...(input.meta ? { _meta: input.meta } : {}),
        },
        { idleTimeoutMs: ACP_IDLE_TIMEOUT_MS },
      );
      if (!isRecord(result) || typeof result.sessionId !== "string" || !result.sessionId.trim()) {
        throw new Error("ACP session/fork returned no sessionId");
      }
      const session = { ...(result as AcpNewSessionResult) };
      this.rememberRoot(session.sessionId);
      this.activeSessionId = session.sessionId;
      return session;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/method not found/i.test(message)) {
        throw new Error(`${ACP_SESSION_FORK_UNSUPPORTED}: session/fork not available (${message})`);
      }
      throw error;
    }
  }

  async setMode(input: { sessionId: string; modeId: AcpSessionModeId }): Promise<void> {
    this.assertNotChild(input.sessionId);
    try {
      await this.peer.request(ACP_PROTOCOL.methods.sessionSetMode, {
        sessionId: input.sessionId,
        modeId: input.modeId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`session/set_mode modeId=${JSON.stringify(input.modeId)}: ${message}`);
    }
  }

  async setModel(input: { sessionId: string; modelId: string }): Promise<void> {
    this.assertNotChild(input.sessionId);
    try {
      await this.peer.request(ACP_PROTOCOL.methods.sessionSetModel, {
        sessionId: input.sessionId,
        modelId: input.modelId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`session/set_model modelId=${JSON.stringify(input.modelId)}: ${message}`);
    }
  }

  async setConfigOption(input: { sessionId: string; configId: string; value: string }): Promise<unknown> {
    this.assertNotChild(input.sessionId);
    return this.peer.request(ACP_PROTOCOL.methods.sessionSetConfigOption, input);
  }

  async prompt(input: { sessionId: string; prompt: unknown; timeoutMs?: number }): Promise<unknown> {
    this.assertNotChild(input.sessionId);
    return this.peer.request(
      ACP_PROTOCOL.methods.sessionPrompt,
      {
        sessionId: input.sessionId,
        prompt: input.prompt,
      },
      input.timeoutMs !== undefined ? input.timeoutMs : { idleTimeoutMs: ACP_IDLE_TIMEOUT_MS },
    );
  }

  /**
   * Cancel in-flight prompt work.
   * Measured: `session/cancel` is a JSON-RPC **notification** (request → -32601).
   */
  async cancel(input: { sessionId: string }): Promise<void> {
    if (this.supportsChildObservation() && !this.roots.has(input.sessionId) &&
      !this.children.get(input.sessionId)?.canCancel) {
      throw new Error("ACP session does not allow cancellation");
    }
    this.peer.notify(ACP_PROTOCOL.notifications.sessionCancel, {
      sessionId: input.sessionId,
    });
  }

  /** Only observed, live ACP children of this exact root can be cancelled by the activity UI. */
  canCancelObservedSubagent(rootSessionId: string, childSessionId: string): boolean {
    const child = this.children.get(childSessionId);
    return this.supportsChildObservation() && child?.rootSessionId === rootSessionId && child.canCancel &&
      (child.state === "running" || child.state === "requires_action");
  }

  async closeSession(input: { sessionId: string }): Promise<void> {
    this.assertNotChild(input.sessionId);
    if (!agentSupportsSessionClose(this.initializeResult ?? {})) {
      return;
    }
    await this.peer.request(ACP_PROTOCOL.methods.sessionClose, {
      sessionId: input.sessionId,
    });
  }

  async deleteSession(input: { sessionId: string }): Promise<void> {
    this.assertNotChild(input.sessionId);
    if (!agentSupportsSessionDelete(this.initializeResult ?? {})) {
      throw new Error(
        `${ACP_SESSION_DELETE_UNSUPPORTED}: agent did not advertise sessionCapabilities.delete`,
      );
    }
    await this.peer.request(ACP_PROTOCOL.methods.sessionDelete, {
      sessionId: input.sessionId,
    });
  }

  onSessionUpdate(handler: (params: unknown) => void): () => void {
    return this.peer.onNotification(ACP_PROTOCOL.notifications.sessionUpdate, params => {
      if (isRecord(params) && isRecord(params.update) && params.update.sessionUpdate === "subagent_update") return;
      if (this.supportsChildObservation() &&
        (!isRecord(params) || typeof params.sessionId !== "string" || !this.roots.has(params.sessionId))) return;
      handler(params);
    });
  }

  private bindCursorExtensionNotifications(): void {
    const bind = (canonical: string, handler: (params: unknown) => void) => {
      const guarded = (params: unknown) => {
        if (this.supportsChildObservation() && (!isRecord(params) ||
          (typeof params.sessionId === "string" && !this.roots.has(params.sessionId)))) return;
        handler(params);
      };
      this.peer.onNotification(canonical, guarded);
      this.peer.onNotification(`_${canonical}`, guarded);
    };
    bind(ACP_PROTOCOL.clientMethods.cursorUpdateTodos, (params) => {
      void this.resolveUpdateTodos(params);
    });
    bind(ACP_PROTOCOL.clientMethods.cursorTask, (params) => {
      void this.resolveTask(params);
    });
    bind(ACP_PROTOCOL.clientMethods.cursorGenerateImage, (params) => {
      void this.resolveGenerateImage(params);
    });
  }

  private async handleIncomingRequest(request: JsonRpcRequest, signal: AbortSignal): Promise<unknown> {
    const sessionId = isRecord(request.params) ? request.params.sessionId : undefined;
    const scoped = request.method === ACP_PROTOCOL.clientMethods.sessionRequestPermission ||
      request.method === ACP_PROTOCOL.clientMethods.elicitationCreate ||
      request.method === ACP_PROTOCOL.clientMethods.fsReadTextFile ||
      request.method === ACP_PROTOCOL.clientMethods.fsWriteTextFile;
    if (this.supportsChildObservation() && (typeof sessionId === "string" ? !this.roots.has(sessionId) : scoped)) {
      if (request.method === ACP_PROTOCOL.clientMethods.sessionRequestPermission) {
        return { outcome: { outcome: "cancelled" } };
      }
      if (request.method === ACP_PROTOCOL.clientMethods.elicitationCreate) return { action: "cancel" };
      throw Object.assign(new Error("ACP child host operations are not enabled in read-only observation"), { code: -32602 });
    }
    if (request.method === ACP_PROTOCOL.clientMethods.sessionRequestPermission) {
      return this.resolvePermission(request.params);
    }
    if (request.method === ACP_PROTOCOL.clientMethods.elicitationCreate) {
      return this.resolveElicitation(request.params, request.id, signal);
    }
    if (isCursorMethod(request.method, ACP_PROTOCOL.clientMethods.cursorCreatePlan)) {
      return {
        outcome: await this.resolveCreatePlan(request.params),
      };
    }
    if (isCursorMethod(request.method, ACP_PROTOCOL.clientMethods.cursorAskQuestion)) {
      return {
        outcome: await this.resolveAskQuestion(request.params),
      };
    }
    if (isCursorMethod(request.method, ACP_PROTOCOL.clientMethods.cursorTask)) {
      return {
        outcome: await this.resolveTask(request.params),
      };
    }
    if (isCursorMethod(request.method, ACP_PROTOCOL.clientMethods.cursorUpdateTodos)) {
      return {
        outcome: await this.resolveUpdateTodos(request.params),
      };
    }
    if (isCursorMethod(request.method, ACP_PROTOCOL.clientMethods.cursorGenerateImage)) {
      return {
        outcome: await this.resolveGenerateImage(request.params),
      };
    }
    if (request.method === ACP_PROTOCOL.clientMethods.fsReadTextFile) {
      return this.resolveFsRead(request.params);
    }
    if (request.method === ACP_PROTOCOL.clientMethods.fsWriteTextFile) {
      return this.resolveFsWrite(request.params);
    }
    throw Object.assign(new Error(`Method not found: ${request.method}`), { code: -32601 });
  }

  private async resolveFsRead(params: unknown): Promise<Record<string, unknown>> {
    const parsed = parseAcpFsReadRequest(params);
    if (!parsed) {
      throw Object.assign(new Error("ACP fs/read_text_file missing path"), { code: -32000 });
    }
    if (!this.fsHandler) {
      throw Object.assign(
        new Error("Mori ACP host has no fs handler; install fs handler to allow agent file reads"),
        { code: -32000 },
      );
    }
    try {
      return await this.fsHandler.read(parsed);
    } catch (error) {
      if (error instanceof PathEscapesWorkspaceError) {
        throw Object.assign(new Error(error.message), { code: -32000 });
      }
      throw error;
    }
  }

  private async resolveFsWrite(params: unknown): Promise<Record<string, unknown>> {
    const parsed = parseAcpFsWriteRequest(params);
    if (!parsed) {
      throw Object.assign(new Error("ACP fs/write_text_file missing path or content"), { code: -32000 });
    }
    if (!this.fsHandler) {
      throw Object.assign(
        new Error("Mori ACP host has no fs handler; install fs handler to allow agent file writes"),
        { code: -32000 },
      );
    }
    try {
      return await this.fsHandler.write(parsed);
    } catch (error) {
      if (error instanceof PathEscapesWorkspaceError) {
        throw Object.assign(new Error(error.message), { code: -32000 });
      }
      throw error;
    }
  }

  private async resolvePermission(params: unknown): Promise<AcpPermissionOutcome> {
    if (!this.onRequestPermission) {
      return resolveAcpPermissionAutoAllow(params);
    }
    const parsed = parseAcpPermissionRequest(params);
    if (!parsed) {
      const rejected = resolveAcpPermissionReject(params);
      if (rejected) return rejected;
      throw new Error(
        "ACP session/request_permission missing toolCallId/options; Mori cannot take over approval",
      );
    }
    return this.onRequestPermission(parsed);
  }

  private async resolveElicitation(
    params: unknown,
    jsonRpcRequestId: JsonRpcId,
    signal: AbortSignal,
  ): Promise<AcpElicitationOutcome> {
    if (!this.onElicitation) {
      throw Object.assign(new Error("ACP elicitation/create form mode was not advertised"), { code: -32602 });
    }
    if (
      !isRecord(params) ||
      params.mode !== "form" ||
      typeof params.sessionId !== "string" ||
      !params.sessionId.trim() ||
      typeof params.message !== "string" ||
      !isRecord(params.requestedSchema) ||
      params.requestedSchema.type !== "object"
    ) {
      throw Object.assign(new Error("ACP elicitation/create has invalid form parameters"), { code: -32602 });
    }
    if (!this.activeSessionId || params.sessionId !== this.activeSessionId) {
      throw Object.assign(new Error("ACP elicitation/create sessionId does not match the active session"), {
        code: -32602,
      });
    }

    const request: AcpElicitationRequest = {
      jsonRpcRequestId,
      sessionId: params.sessionId,
      mode: "form",
      message: params.message,
      requestedSchema: params.requestedSchema,
      ...(typeof params.toolCallId === "string" ? { toolCallId: params.toolCallId } : {}),
      signal,
    };
    if (signal.aborted) return { action: "cancel" };

    let removeAbortListener = () => {};
    const aborted = new Promise<AcpElicitationOutcome>((resolve) => {
      const onAbort = () => resolve({ action: "cancel" });
      signal.addEventListener("abort", onAbort, { once: true });
      removeAbortListener = () => signal.removeEventListener("abort", onAbort);
      if (signal.aborted) onAbort();
    });
    const onElicitation = this.onElicitation;
    const handlerPromise = Promise.resolve().then(() => onElicitation(request));
    // Prevent unhandled rejection if abort wins the race and the handler rejects later.
    handlerPromise.catch(() => {});
    try {
      return await Promise.race([handlerPromise, aborted]);
    } finally {
      removeAbortListener();
    }
  }

  private async resolveCreatePlan(params: unknown): Promise<AcpCreatePlanOutcome> {
    const request = parseAcpCreatePlanRequest(params);
    if (!request) {
      return { outcome: "rejected", reason: "ACP cursor/create_plan missing toolCallId or plan" };
    }
    if (!this.onCreatePlan) {
      return {
        outcome: "rejected",
        reason: "Mori ACP host has no create_plan handler (plan approval not wired)",
      };
    }
    return this.onCreatePlan(request);
  }

  private async resolveAskQuestion(params: unknown): Promise<AcpAskQuestionOutcome> {
    const request = parseAcpAskQuestionRequest(params);
    if (!request) {
      return { outcome: "skipped", reason: "ACP cursor/ask_question missing toolCallId" };
    }
    if (!this.onAskQuestion) {
      return { outcome: "skipped", reason: "Mori ACP host has no ask_question handler" };
    }
    return this.onAskQuestion(request);
  }

  private async resolveTask(params: unknown): Promise<AcpTaskOutcome> {
    const request = parseAcpTaskRequest(params);
    if (!request) {
      return { outcome: "rejected", reason: "ACP cursor/task missing toolCallId" };
    }
    if (!this.onTask) {
      // Default: ACK completed so Cursor does not treat the host as unsupported / hang.
      return {
        outcome: "completed",
        ...(request.agentId ? { agentId: request.agentId } : {}),
        ...(request.durationMs !== undefined ? { durationMs: request.durationMs } : {}),
      };
    }
    return this.onTask(request);
  }

  private async resolveUpdateTodos(params: unknown): Promise<AcpUpdateTodosOutcome> {
    const request = parseAcpUpdateTodosRequest(params);
    if (!request) {
      // Do not wipe the list on a malformed payload; still accept so a request does not hang.
      return { outcome: "accepted", todos: [] };
    }
    if (!this.onUpdateTodos) {
      return { outcome: "accepted", todos: request.todos };
    }
    return this.onUpdateTodos(request);
  }

  private async resolveGenerateImage(params: unknown): Promise<AcpGenerateImageOutcome> {
    const request = parseAcpGenerateImageRequest(params);
    if (!request) {
      return { outcome: "rejected", reason: "ACP cursor/generate_image missing toolCallId" };
    }
    if (!this.onGenerateImage) {
      return {
        outcome: "rejected",
        reason: "Mori ACP host has no generate_image handler",
      };
    }
    return this.onGenerateImage(request);
  }
}

export function parseAcpCreatePlanRequest(params: unknown): AcpCreatePlanRequest | undefined {
  if (!isRecord(params) || typeof params.toolCallId !== "string" || !params.toolCallId.trim()) {
    return undefined;
  }
  if (typeof params.plan !== "string") {
    return undefined;
  }
  return {
    ...params,
    toolCallId: params.toolCallId.trim(),
    plan: params.plan,
    ...(typeof params.name === "string" ? { name: params.name } : {}),
    ...(typeof params.overview === "string" ? { overview: params.overview } : {}),
  };
}

export function parseAcpAskQuestionRequest(params: unknown): AcpAskQuestionRequest | undefined {
  if (!isRecord(params) || typeof params.toolCallId !== "string" || !params.toolCallId.trim()) {
    return undefined;
  }
  return {
    ...params,
    toolCallId: params.toolCallId.trim(),
    questions: Array.isArray(params.questions) ? params.questions : [],
    ...(typeof params.title === "string" ? { title: params.title } : {}),
  };
}

export type { AcpClientOptions, AcpObservedSubagent, AcpSubagentEvent } from "./acp-types.js";
