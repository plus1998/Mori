import { watchChildStdin } from "./child-stdin";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface, type Interface as ReadlineInterface } from "node:readline";
import { type AgentEvent, createAgentEvent } from "../../shared/src";
import { AcpConnectionChildObservation, type AcpChildObservationTarget } from "./acp-child-observation.js";
import { AcpClient, agentSupportsAntigravityAcpUsage } from "./acp-client.js";
import {
  captureGrokAcpDiagnostics,
  grokAcpSpawnError,
  getGrokAcpDiagnostics,
  killChildProcessTree,
  resolveGrokAgentExecutable,
  spawnGrokAcpProcess,
  wrapForWindowsShellScript,
} from "./acp-grok-agent.js";
import {
  type AcpEventMapContext,
  mapAcpGrokTask,
  mapAcpGrokUpdateTodos,
  mapAcpSessionUpdate,
  mapAcpObservedSubagentEvent,
} from "./acp-event-map.js";
import { AcpFsHandler } from "./acp-fs.js";
import { AcpJsonRpcPeer } from "./acp-jsonrpc.js";
import type { AcpMcpServer } from "./acp-mcp.js";
import { resolveAcpPermissionSelection } from "./acp-permission.js";
import {
  ACP_IMAGE_ATTACHMENT_INVALID,
  ACP_IMAGE_CAPABILITY_MISSING,
  ACP_PROMPT_EMPTY,
  type AcpPromptImageAttachment,
  agentSupportsImagePrompt,
  buildAcpPromptBlocks,
} from "./acp-prompt.js";
import { isAcpUnstartedProviderFailure } from "./acp-provider-exhaustion.js";
import {
  type AcpAvailableModel,
  isAcpSessionModeId,
  parseAcpAvailableModels,
  parseAcpModeConfig,
  parseAcpModelConfig,
  parseAcpThoughtLevelConfig,
  resolveAcpWireModelId,
  resolveAntigravityAcpModeValue,
} from "./acp-session-config.js";
import type {
  AcpAskQuestionHandler,
  AcpCreatePlanHandler,
  AcpCreatePlanRequest,
  AcpElicitationHandler,
  AcpElicitationOutcome,
  AcpElicitationRequest,
  AcpInitializeResult,
  AcpPermissionHandler,
  AcpSessionModeId,
} from "./acp-types.js";
import { parseAntigravityPromptUsage } from "./antigravity-usage.js";
import type { AcpAgentId } from "./core-runtime.js";
import { parseGrokModelContextLimit } from "./grok-usage.js";
import { spawnManagedProcess } from "./managed-process.js";
import { ECO_MCP_HUB_MCP_SERVER } from "./mori-mcp-hub-tool.js";

/**
 * After cursor/create_plan is accepted, Grok often ends the planning turn without
 * executing (HAPI #1097 / Grok ACP dogfood). Eco must continue in the same session.
 */
export const ACP_PLAN_CONTINUE_PROMPT =
  "The user approved the plan. Implement it now with full Agent tools. Follow the approved plan toward the original request.";

export interface AcpProcessLaunch {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  verifyStorage: (peer: AcpJsonRpcPeer) => Promise<void>;
}

export type AcpAgentRunInput = {
  threadId: string;
  prompt: string;
  workspacePath: string;
  signal?: AbortSignal;
  acpAgentId: AcpAgentId;
  /** Bound account ID for Antigravity or Grok, used for process display and invalidation. */
  accountId?: string;
  /** Bound Antigravity login generation, used to guard fast ACP probes against stale sign-ins. */
  loginGeneration?: string;
  resumeSessionId?: string;
  prepareAntigravity?: () => Promise<AcpProcessLaunch>;
  antigravitySkillKeys?: readonly string[];
  model?: string;
  thinkingLevel?: string;
  sessionMode?: AcpSessionModeId;
  executable?: string;
  /** Extra env for the child (e.g. `{ CURSOR_API_KEY }`); merged over driver options env. */
  env?: NodeJS.ProcessEnv;
  /**
   * Upstream proxy this child's traffic really traverses (scheme + host + port, never
   * credentials). The child env may hold Mori's loopback forwarder instead, so the caller
   * passes the resolved route explicitly and `listProcesses()` reports it verbatim.
   */
  proxyEndpoint?: string;
  attachments?: readonly AcpPromptImageAttachment[];
  /** Eco MCP servers mapped to ACP `session/new` / `session/load` `mcpServers`. */
  mcpServers?: readonly AcpMcpServer[];
  /** Antigravity-only system prompt append, kept out of the user prompt for native title generation. */
  systemPromptAppend?: string;
  /**
   * Antigravity-only: explicit list of MCP server names to load eagerly via
   * `_meta.antigravity.eagerMcpServers`. When omitted, defaults to `[ECO_MCP_HUB_MCP_SERVER]`
   * if present (for the 2-tool Mori MCP Hub). Large gateways (such as Mori Assistant's
   * 100+ tool server) should pass `[]` and mark only essential tools with
   * `_meta["antigravity/alwaysLoad"]: true` so AGY's 20k-token eager budget never
   * evicts and drops tools.
   */
  eagerMcpServers?: readonly string[];
  /** Plan mode: park cursor/create_plan until Eco plan approval resolves. */
  onCreatePlan?: AcpCreatePlanHandler;
  onAskQuestion?: AcpAskQuestionHandler;
  /** Runtime-only AGY form elicitation bridge; Grok and account probes do not advertise it. */
  onElicitation?: AcpElicitationHandler;
  /** Eco host takes over session/request_permission (Zed/ACP: client decides). */
  onRequestPermission?: AcpPermissionHandler;
  /** User prompt context for plan.ready payload. */
  userPromptForPlan?: string;
  /** Override plan→execute continue text (defaults to ACP_PLAN_CONTINUE_PROMPT). */
  planContinuePrompt?: string;
  resolvePlanContinuePrompt?: () => string | undefined;
  /** Reset client-specific MCP handshake state only when actually creating or loading a session. */
  onSessionOpening?: () => void;
  /** Called once Antigravity's initial `session/prompt` is in flight and accepts mid-turn steering. */
  onMidTurnReady?: () => void;
  /** Durable read-side sink; observation outlives this foreground run. */
  childObservation?: AcpChildObservationTarget;
};

export type AcpMidTurnSteerResult =
  | { ok: true }
  | { ok: false; reason: string; retriable: boolean; deliveryUnknown: boolean };

export interface AcpDriverProcessSnapshot {
  pid: number;
  threadId: string;
  acpAgentId: AcpAgentId;
  executable: string;
  workspacePath: string;
  busy: boolean;
  lastActivityAt: number;
  accountId?: string;
  /** Sanitized proxy endpoint (scheme + host + port only; never credentials). */
  proxyEndpoint?: string;
}

export type AcpStopProcessResult = "stopped" | "busy" | "not_found";

export type AcpAgentDriverOptions = {
  /** The process sandbox must also cover host-side ACP file access and idle permission requests. */
  restrictedSpawn?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
  /** Explicit experimental opt-in: observational activity during the parent turn only. */
  observeStandardSubagents?: boolean;

  executable?: string;
  env?: NodeJS.ProcessEnv;
  spawnFn?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
  /** When positive, idle ACP connections are disposed automatically after this many milliseconds. */
  idleTimeoutMs?: number;
  /** Interval between idle sweeps when `idleTimeoutMs` is enabled. Defaults to 30 seconds. */
  idleSweepIntervalMs?: number;
};

type AcpPromptTiming = {
  startedAt: number;
  firstTokenAt?: number;
  sawTool: boolean;
};

type AcpPromptSteerHandoff = {
  next: AcpPromptSegment;
  outcome: Promise<"accepted" | "rejected">;
  resolve: (decision: "accepted" | "rejected") => void;
};

type AcpPromptSegment = {
  segmentIndex: number;
  promise: Promise<unknown>;
  modelBeforePrompt?: string;
  timing: AcpPromptTiming;
  settled: boolean;
  resolved?: { value: unknown };
  rejected?: { error: unknown };
  handoff?: AcpPromptSteerHandoff | undefined;
};

/** Per-turn hooks bound while `run()` is in flight; cleared when the turn ends. */
type AcpLiveTurn = {
  input: AcpAgentRunInput;
  sessionRunId: string;
  mapCtx: AcpEventMapContext;
  enqueue: (events: AgentEvent[]) => void;
  openToolCallIds: Set<string>;
  observedSubagents: Map<string, { agentId: string; toolCallId: string }>;
  observedCancelPending: Set<string>;
  openAnonymousToolCalls: number;
  suppressSessionUpdates: boolean;
  pendingContextUpdate?: { sessionId: string; events: AgentEvent[] };
  pendingAvailableCommands?: { sessionId: string; events: AgentEvent[] };
  pendingSessionConfig?: { sessionId: string; config: unknown };
  planAcceptedThisRun: boolean;
  acceptingMidTurn: boolean;
  abortController: AbortController;
  activeSegment: AcpPromptSegment | null;
  steerChain: Promise<void>;
  promptTiming?: AcpPromptTiming;
};

type AcpConnection = {
  threadId: string;
  acpAgentId: AcpAgentId;
  executable: string;
  accountId?: string;
  loginGeneration?: string;
  proxyEndpoint?: string;
  child: ChildProcess;
  peer: AcpJsonRpcPeer;
  client: AcpClient;
  rl: ReadlineInterface;
  workspacePath: string;
  processKey: string;
  envFingerprint: string;
  mcpFingerprint: string;
  elicitationEnabled: boolean;
  initializeResult?: AcpInitializeResult;
  availableModels: readonly AcpAvailableModel[];
  sessionConfig?: unknown;
  sessionOpenStage?: "session/new" | "session/load" | "reused";
  sessionId?: string;
  initializing: boolean;
  busy: boolean;
  cancelRequested: boolean;
  retireWhenIdle: boolean;
  lastActivityAt: number;
  turn: AcpLiveTurn | null;
  childObservation?: AcpConnectionChildObservation;
  /** Short-lived internal read-only probe (e.g. AGY `/usage`) serialized ahead of user turns. */
  internalProbe?: Promise<void>;
  internalProbeCapture?: { sessionId: string; chunks: string[] };
  disposing: boolean;
};

function acpFailedTerminalPayload(
  error: string,
  ctx?: Pick<AcpEventMapContext, "agentMessageText" | "turnProgress">,
): { status: "failed"; error: string; unstarted?: boolean } {
  const unstarted = isAcpUnstartedProviderFailure({
    agentText: ctx?.agentMessageText?.value ?? "",
    sawTool: Boolean(ctx?.turnProgress?.tools),
    sawThought: Boolean(ctx?.turnProgress?.thoughts),
  });
  return { status: "failed", error, ...(unstarted ? { unstarted: true } : {}) };
}

function acpStageError(
  stage:
    | "initialize"
    | "session/new"
    | "session/load"
    | "session/set_model"
    | "session/set_config_option"
    | "session/set_mode"
    | "session/prompt",
  error: unknown,
  agent: AcpAgentId = "grok",
): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`${agent === "antigravity" ? "Antigravity" : "Grok"} ACP ${stage} failed: ${message}`, {
    cause: error,
  });
}

function hasAcpConfigOptions(value: unknown): boolean {
  return Array.isArray((value as { configOptions?: unknown } | null)?.configOptions);
}

function describeAcpConfigOptions(value: unknown): string {
  const options = (value as { configOptions?: unknown } | null)?.configOptions;
  if (!Array.isArray(options)) return "missing";
  if (options.length === 0) return "[]";
  const ids = options.map((entry) => {
    if (!entry || typeof entry !== "object") return "invalid";
    const record = entry as { id?: unknown; category?: unknown; type?: unknown };
    const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "?";
    const category = typeof record.category === "string" && record.category.trim() ? record.category.trim() : undefined;
    const type = typeof record.type === "string" && record.type.trim() ? record.type.trim() : undefined;
    return [id, category && category !== id ? `category=${category}` : undefined, type && type !== "select" ? `type=${type}` : undefined]
      .filter(Boolean)
      .join(":");
  });
  return `[${ids.join(", ")}]`;
}

function withGrokProcessDiagnostics(error: unknown, child: ChildProcess): string {
  const message = error instanceof Error ? error.message : String(error);
  const diagnostics = getGrokAcpDiagnostics(child);
  const exit =
    diagnostics.exitCode !== undefined
      ? `exit code ${diagnostics.exitCode}`
      : diagnostics.exitSignal
        ? `exit signal ${diagnostics.exitSignal}`
        : "";
  const details = [exit, diagnostics.stderr ? `stderr: ${diagnostics.stderr}` : ""].filter(Boolean);
  return details.length > 0 ? `${message} (${details.join("; ")})` : message;
}

function fingerprintEnv(env: NodeJS.ProcessEnv | undefined): string {
  if (!env) return "{}";
  const keys = Object.keys(env).sort();
  const normalized: Record<string, string> = {};
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined) {
      normalized[key] = value;
    }
  }
  return JSON.stringify(normalized);
}

function resolveAntigravityEagerMcpServers(
  acpAgentId: AcpAgentId,
  mcpServers: readonly AcpMcpServer[] | undefined,
  eagerOverride: readonly string[] | undefined,
): string[] {
  if (acpAgentId !== "antigravity" || !mcpServers?.length) return [];
  const allowed =
    eagerOverride !== undefined
      ? new Set(eagerOverride)
      : new Set([ECO_MCP_HUB_MCP_SERVER]);
  return mcpServers.map((server) => server.name).filter((name) => allowed.has(name));
}

function fingerprintMcp(
  servers: readonly AcpMcpServer[] | undefined,
  eagerMcpServers?: readonly string[],
): string {
  return JSON.stringify({
    servers: servers ?? [],
    ...(eagerMcpServers && eagerMcpServers.length > 0 ? { eagerMcpServers } : {}),
  });
}

function childIsAlive(child: ChildProcess): boolean {
  return !child.killed && child.exitCode == null && child.signalCode == null;
}

const DEFAULT_IDLE_SWEEP_INTERVAL_MS = 30_000;

function extractProxyEndpoint(env: NodeJS.ProcessEnv | undefined): string | undefined {
  if (!env) return undefined;
  const raw =
    env.HTTPS_PROXY?.trim() ||
    env.https_proxy?.trim() ||
    env.HTTP_PROXY?.trim() ||
    env.http_proxy?.trim() ||
    env.ALL_PROXY?.trim() ||
    env.all_proxy?.trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (!parsed.hostname) return undefined;
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return undefined;
  }
}

function connectionIsBusy(connection: AcpConnection): boolean {
  return connection.initializing || connection.busy;
}

function linkAbortSignals(signals: readonly AbortSignal[]): {
  signal: AbortSignal;
  dispose: () => void;
} {
  const controller = new AbortController();
  const listeners: Array<{ signal: AbortSignal; listener: () => void }> = [];
  const dispose = () => {
    for (const { signal, listener } of listeners) signal.removeEventListener("abort", listener);
    listeners.length = 0;
  };
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      dispose();
      break;
    }
    const listener = () => {
      if (!controller.signal.aborted) controller.abort(signal.reason);
      dispose();
    };
    signal.addEventListener("abort", listener, { once: true });
    listeners.push({ signal, listener });
  }
  return { signal: controller.signal, dispose };
}

function extractSchemaQuestionTitles(schema: Record<string, unknown>): Set<string> {
  const titles = new Set<string>();
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return titles;
  for (const [key, value] of Object.entries(props as Record<string, unknown>)) {
    if (key.endsWith("_other")) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const title = (value as Record<string, unknown>).title;
    if (typeof title === "string" && title.trim()) titles.add(title.trim());
  }
  return titles;
}

function resolveActiveAskQuestionToolCallId(
  activeAskQuestions: Map<string, Record<string, unknown>> | undefined,
  schema: Record<string, unknown>,
): string | undefined {
  if (!activeAskQuestions || activeAskQuestions.size === 0) return undefined;
  const schemaTitles = extractSchemaQuestionTitles(schema);
  if (schemaTitles.size > 0) {
    for (const [toolCallId, input] of activeAskQuestions) {
      const questions = Array.isArray(input.questions) ? input.questions : [];
      const matched = questions.some((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
        const text = (entry as Record<string, unknown>).question;
        return typeof text === "string" && schemaTitles.has(text.trim());
      });
      if (matched) return toolCallId;
    }
  }
  if (activeAskQuestions.size === 1) {
    return activeAskQuestions.keys().next().value;
  }
  return undefined;
}

async function runAcpElicitationHandler(
  handler: AcpElicitationHandler,
  request: AcpElicitationRequest,
  turnSignal: AbortSignal,
): Promise<AcpElicitationOutcome> {
  const linked = linkAbortSignals([request.signal, turnSignal]);
  if (linked.signal.aborted) {
    linked.dispose();
    return { action: "cancel" };
  }
  let removeAbortListener = () => {};
  const aborted = new Promise<AcpElicitationOutcome>((resolve) => {
    const onAbort = () => resolve({ action: "cancel" });
    linked.signal.addEventListener("abort", onAbort, { once: true });
    removeAbortListener = () => linked.signal.removeEventListener("abort", onAbort);
    if (linked.signal.aborted) onAbort();
  });
  const handlerPromise = Promise.resolve().then(() => handler({ ...request, signal: linked.signal }));
  // Prevent unhandled rejection if abort wins the race and the handler rejects later.
  handlerPromise.catch(() => {});
  try {
    return await Promise.race([handlerPromise, aborted]);
  } finally {
    removeAbortListener();
    linked.dispose();
  }
}

function createAcpPromptSegment(input: {
  segmentIndex: number;
  promise: Promise<unknown>;
  modelBeforePrompt?: string;
  timing: AcpPromptTiming;
}): AcpPromptSegment {
  const segment: AcpPromptSegment = {
    segmentIndex: input.segmentIndex,
    promise: input.promise,
    ...(input.modelBeforePrompt ? { modelBeforePrompt: input.modelBeforePrompt } : {}),
    timing: input.timing,
    settled: false,
  };
  input.promise.then(
    (value) => {
      segment.settled = true;
      segment.resolved = { value };
    },
    (error: unknown) => {
      segment.settled = true;
      segment.rejected = { error };
    },
  );
  return segment;
}

function isAcpSessionPromptRpcError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const rpcError = error as Error & { code?: unknown; rpcMethod?: unknown };
  return (
    typeof rpcError.code === "number" &&
    Number.isFinite(rpcError.code) &&
    rpcError.rpcMethod === "session/prompt"
  );
}

function readAcpStopReason(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const stopReason = (value as { stopReason?: unknown }).stopReason;
  return typeof stopReason === "string" ? stopReason : undefined;
}

/**
 * Spawns Grok `grok acp` or Antigravity `agy acp`, drives AcpClient over stdio, maps to AgentEvent.
 * Keeps one long-lived process per thread (Zed-style); cancel is soft (session/cancel only).
 */
export class AcpAgentDriver {
  private readonly connections = new Map<string, AcpConnection>();
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: AcpAgentDriverOptions = {}) {}

  async *run(input: AcpAgentRunInput): AsyncGenerator<AgentEvent> {
    if (input.acpAgentId !== "grok" && input.acpAgentId !== "antigravity") {
      yield createAgentEvent({
        id: `${input.threadId}:acp:unsupported`,
        threadId: input.threadId,
        agentId: "acp",
        role: "main",
        type: "run.terminal",
        payload: acpFailedTerminalPayload(`Unsupported acpAgentId: ${String(input.acpAgentId)}`),
      });
      return;
    }

    const sessionRunId = randomUUID();
    const sessionMode: AcpSessionModeId = isAcpSessionModeId(input.sessionMode) ? input.sessionMode : "agent";
    const queue: AgentEvent[] = [];
    let wake: (() => void) | undefined;
    let finished = false;
    let connection: AcpConnection | undefined;
    let mapCtx: AcpEventMapContext | undefined;

    const trackToolEvent = (event: AgentEvent): void => {
      const turn = connection?.turn;
      if (!turn) return;
      const toolCallId =
        event.payload &&
        typeof event.payload === "object" &&
        typeof (event.payload as { tool_use_id?: unknown }).tool_use_id === "string"
          ? (event.payload as { tool_use_id: string }).tool_use_id.trim()
          : "";
      if (event.type === "tool.started") {
        if (toolCallId) {
          turn.openToolCallIds.add(toolCallId);
        } else {
          turn.openAnonymousToolCalls += 1;
        }
        return;
      }
      if (event.type === "tool.completed" || event.type === "tool.failed") {
        if (toolCallId) {
          turn.openToolCallIds.delete(toolCallId);
        } else {
          turn.openAnonymousToolCalls = Math.max(0, turn.openAnonymousToolCalls - 1);
        }
      }
    };
    const enqueue = (events: AgentEvent[]) => {
      if (events.length === 0) return;
      for (const event of events) {
        trackToolEvent(event);
      }
      queue.push(...events);
      wake?.();
      wake = undefined;
    };

    const isCancelled = () =>
      Boolean(
        input.signal?.aborted ||
          connection?.cancelRequested ||
          this.connections.get(input.threadId)?.cancelRequested,
      );

    const abort = () => {
      void this.cancel(input.threadId);
    };
    input.signal?.addEventListener("abort", abort, { once: true });

    try {
      const requestedModel = input.model?.trim() || undefined;
      const thinkingLevel = input.thinkingLevel?.trim() || undefined;
      const executable =
        input.acpAgentId === "antigravity"
          ? "agy"
          : resolveGrokAgentExecutable(input.executable?.trim() || this.options.executable?.trim(), {
              env: { ...process.env, ...(this.options.env ?? {}), ...(input.env ?? {}) },
            });

      yield createAgentEvent({
        id: `${input.threadId}:acp:${sessionRunId}:agent_start`,
        threadId: input.threadId,
        agentId: sessionRunId,
        role: "main",
        type: "agent.started",
        payload: {
          source: "acp",
          acpAgentId: input.acpAgentId,
          executable,
          sessionMode,
          ...(requestedModel ? { requestedModel } : {}),
        },
      });

      connection = await this.ensureConnection(input, executable);
      if (connection.internalProbe) {
        await connection.internalProbe;
        input.signal?.throwIfAborted();
        if (
          connection.disposing ||
          connection.retireWhenIdle ||
          !childIsAlive(connection.child) ||
          this.connections.get(input.threadId) !== connection
        ) {
          connection = await this.ensureConnection(input, executable);
        }
      }
      if (connection.busy) {
        throw new Error("ACP connection already has an in-flight prompt for this thread");
      }
      connection.busy = true;
      connection.initializing = false;
      connection.cancelRequested = false;
      connection.lastActivityAt = Date.now();

      mapCtx = {
        threadId: input.threadId,
        agentId: sessionRunId,
        sessionRunId,
        acpAgentId: input.acpAgentId,
        userPromptForPlan: (input.userPromptForPlan ?? input.prompt).trim() || input.prompt,
        tools: new Map<string, { tool_name: string; input: Record<string, unknown> }>(),
        activeAskQuestions: new Map<string, Record<string, unknown>>(),
        agentMessageText: { value: "" },
        turnProgress: { tools: false, thoughts: false },
        openSubagents: new Map(),
        ...(input.acpAgentId === "antigravity" && { agyDelegationLinks: new Map() }),
      };
      connection.turn = {
        input,
        sessionRunId,
        mapCtx,
        enqueue,
        openToolCallIds: new Set<string>(),
        observedSubagents: new Map(),
        observedCancelPending: new Set(),
        openAnonymousToolCalls: 0,
        suppressSessionUpdates: false,
        planAcceptedThisRun: false,
        acceptingMidTurn: false,
        abortController: new AbortController(),
        activeSegment: null,
        steerChain: Promise.resolve(),
      };
      if (input.signal?.aborted) {
        this.cancel(input.threadId);
        throw new Error("ACP turn cancelled");
      }

      const sessionId = await this.ensureSession(connection, input);
      const pendingContext = connection.turn.pendingContextUpdate;
      delete connection.turn.pendingContextUpdate;
      if (pendingContext?.sessionId === sessionId) enqueue(pendingContext.events);
      const pendingCommands = connection.turn.pendingAvailableCommands;
      delete connection.turn.pendingAvailableCommands;
      if (pendingCommands?.sessionId === sessionId) enqueue(pendingCommands.events);
      const availableModels = connection.availableModels;

      yield createAgentEvent({
        id: `${input.threadId}:acp:${sessionRunId}:session`,
        threadId: input.threadId,
        agentId: sessionRunId,
        role: "main",
        type: "session.captured",
        payload: {
          source: "acp",
          acpAgentId: input.acpAgentId,
          sessionId,
          cwd: input.workspacePath,
        },
      });

      if (this.options.observeStandardSubagents && input.childObservation) {
        const existing = connection.childObservation;
        if (existing?.rootSessionId === sessionId) {
          existing.bindTurn(input.childObservation);
        } else {
          existing?.dispose();
          connection.childObservation = new AcpConnectionChildObservation(
            input.threadId, input.acpAgentId, sessionId, input.childObservation,
          );
        }
      }

      let grokContextLimitModelId: string | undefined;
      if (requestedModel && input.acpAgentId === "grok") {
        try {
          const wireModelId = resolveAcpWireModelId(requestedModel, availableModels);
          await connection.client.setModel({ sessionId, modelId: wireModelId });
          grokContextLimitModelId = wireModelId;
        } catch (error) {
          throw acpStageError("session/set_model", error);
        }
      }
      if (input.acpAgentId === "grok") {
        const windowInfo = parseGrokModelContextLimit(connection.sessionConfig, grokContextLimitModelId);
        if (windowInfo) {
          yield createAgentEvent({
            id: `${input.threadId}:acp:${sessionRunId}:context-window`,
            threadId: input.threadId,
            agentId: sessionRunId,
            role: "main",
            type: "context.usage.updated",
            payload: {
              source: "grok",
              limit: windowInfo.limit,
              ...(windowInfo.modelId ? { modelId: windowInfo.modelId } : {}),
            },
          });
        }
      }
      if (input.acpAgentId === "antigravity") {
        try {
          const targetMode = resolveAntigravityAcpModeValue(sessionMode);
          const modeConfig = parseAcpModeConfig(connection.sessionConfig);
          if (modeConfig) {
            if (!modeConfig.options.some((option) => option.value === targetMode)) {
              throw new Error(`Antigravity does not offer mode "${targetMode}" for this session.`);
            }
            if (modeConfig.currentValue !== targetMode) {
              const updated = await connection.client.setConfigOption({
                sessionId,
                configId: modeConfig.configId,
                value: targetMode,
              });
              if (hasAcpConfigOptions(updated)) connection.sessionConfig = updated;
              if (parseAcpModeConfig(updated)?.currentValue !== targetMode) {
                throw new Error(`Antigravity did not apply mode "${targetMode}".`);
              }
            }
          } else if (sessionMode === "plan") {
            throw new Error("The Antigravity session did not expose a mode selector for Plan mode.");
          }
          if (requestedModel) {
            const config = parseAcpModelConfig(connection.sessionConfig);
            if (!config) {
              throw new Error(
                `The Antigravity session did not expose a model selector (stage=${connection.sessionOpenStage ?? "unknown"}, configOptions=${describeAcpConfigOptions(connection.sessionConfig)}).`,
              );
            }
            if (config.currentModelId !== requestedModel) {
              const updated = await connection.client.setConfigOption({
                sessionId,
                configId: config.configId,
                value: requestedModel,
              });
              if (hasAcpConfigOptions(updated)) connection.sessionConfig = updated;
              if (parseAcpModelConfig(updated)?.currentModelId !== requestedModel) {
                throw new Error(`Antigravity did not apply model "${requestedModel}".`);
              }
            }
          }
          if (thinkingLevel) {
            const config = parseAcpThoughtLevelConfig(connection.sessionConfig);
            if (!config?.options.some((option) => option.value === thinkingLevel)) {
              throw new Error(`Antigravity does not offer thinking level "${thinkingLevel}" for this model.`);
            }
            if (config.currentValue !== thinkingLevel) {
              const updated = await connection.client.setConfigOption({
                sessionId,
                configId: config.configId,
                value: thinkingLevel,
              });
              if (hasAcpConfigOptions(updated)) connection.sessionConfig = updated;
              if (parseAcpThoughtLevelConfig(updated)?.currentValue !== thinkingLevel) {
                throw new Error(`Antigravity did not apply thinking level "${thinkingLevel}".`);
              }
            }
          }
        } catch (error) {
          throw acpStageError("session/set_config_option", error, input.acpAgentId);
        }
      }
      if (input.acpAgentId === "grok") {
        try {
          await connection.client.setMode({ sessionId, modeId: sessionMode });
        } catch (error) {
          throw acpStageError("session/set_mode", error);
        }
      }

      const promptWork = (async () => {
        const active = connection!;
        const turn = active.turn!;
        const recordSegmentUsage = (segment: AcpPromptSegment, result: unknown, finishedAt: number): void => {
          if (input.acpAgentId !== "antigravity" || !result || typeof result !== "object") return;
          const usage = parseAntigravityPromptUsage((result as { usage?: unknown }).usage);
          if (!usage) return;
          const modelAfterPrompt = parseAcpModelConfig(active.sessionConfig)?.currentModelId;
          const ttftMs =
            segment.timing.firstTokenAt !== undefined &&
            segment.timing.firstTokenAt >= segment.timing.startedAt
              ? Math.round(segment.timing.firstTokenAt - segment.timing.startedAt)
              : undefined;
          const sawTool = segment.timing.sawTool || Boolean(turn.mapCtx.turnProgress?.tools);
          const generationMs =
            !sawTool && segment.timing.firstTokenAt !== undefined && finishedAt >= segment.timing.firstTokenAt
              ? Math.round(finishedAt - segment.timing.firstTokenAt)
              : undefined;
          const usageEventId =
            segment.segmentIndex === 0
              ? `${input.threadId}:acp:${sessionRunId}:usage`
              : `${input.threadId}:acp:${sessionRunId}:usage:${segment.segmentIndex}`;
          enqueue([
            createAgentEvent({
              id: usageEventId,
              threadId: input.threadId,
              agentId: sessionRunId,
              role: "main",
              type: "usage.recorded",
              payload: {
                source: "antigravity",
                usage,
                ...(segment.modelBeforePrompt && segment.modelBeforePrompt === modelAfterPrompt
                  ? { modelId: segment.modelBeforePrompt }
                  : {}),
                ...(ttftMs !== undefined && ttftMs > 0 ? { ttftMs } : {}),
                ...(generationMs !== undefined && generationMs > 0 ? { generationMs } : {}),
              },
            }),
          ]);
        };
        try {
          const prompt = buildAcpPromptBlocks({
            prompt: input.prompt,
            imageSupported: agentSupportsImagePrompt(active.initializeResult ?? {}),
            ...(input.attachments?.length ? { attachments: input.attachments } : {}),
          });
          const modelBeforePrompt =
            input.acpAgentId === "antigravity"
              ? parseAcpModelConfig(active.sessionConfig)?.currentModelId
              : undefined;
          const initialTiming: AcpPromptTiming = { startedAt: Date.now(), sawTool: false };
          const initialPromise = active.client.prompt({
            sessionId,
            prompt,
          });
          let current = createAcpPromptSegment({
            segmentIndex: 0,
            promise: initialPromise,
            ...(modelBeforePrompt ? { modelBeforePrompt } : {}),
            timing: initialTiming,
          });
          turn.activeSegment = current;
          turn.promptTiming = initialTiming;
          if (input.acpAgentId === "antigravity" && !isCancelled()) {
            turn.acceptingMidTurn = true;
            try {
              input.onMidTurnReady?.();
            } catch {
              // Caller readiness notification must not abort the active prompt turn.
            }
          }

          let finalResult: unknown;
          for (;;) {
            let segmentResult: unknown;
            try {
              segmentResult = await current.promise;
            } catch (error) {
              turn.acceptingMidTurn = false;
              throw error;
            }
            recordSegmentUsage(current, segmentResult, Date.now());
            const handoff = current.handoff;
            if (handoff) {
              const decision = await handoff.outcome;
              if (decision === "accepted") {
                current = handoff.next;
                continue;
              }
            }
            turn.acceptingMidTurn = false;
            finalResult = segmentResult;
            break;
          }

          enqueue(mapAcpSessionUpdate(finalResult, turn.mapCtx));

          // Grok ACP: accept alone often ends the planning turn with no execution (HAPI #1097).
          // Same-session continue is the standard client handoff — not a Pi/Codex-style new run.
          if (turn.planAcceptedThisRun && !isCancelled()) {
            turn.planAcceptedThisRun = false;
            const continueText =
              input.resolvePlanContinuePrompt?.()?.trim() ||
              input.planContinuePrompt?.trim() ||
              ACP_PLAN_CONTINUE_PROMPT;
            enqueue([
              createAgentEvent({
                id: `${input.threadId}:acp:${sessionRunId}:plan_continue`,
                threadId: input.threadId,
                agentId: sessionRunId,
                role: "main",
                type: "terminal.output",
                payload: {
                  source: "acp",
                  liveType: "acp.plan_continue",
                  prompt: continueText,
                },
              }),
            ]);
            try {
              await active.client.setMode({ sessionId, modeId: "agent" });
              const continueResult = await active.client.prompt({
                sessionId,
                prompt: buildAcpPromptBlocks({
                  prompt: continueText,
                  imageSupported: agentSupportsImagePrompt(active.initializeResult ?? {}),
                }),
              });
              enqueue(mapAcpSessionUpdate(continueResult, turn.mapCtx));
            } catch (continueError) {
              if (isCancelled()) {
                enqueue([
                  createAgentEvent({
                    id: `${input.threadId}:acp:${sessionRunId}:plan_continue_terminal`,
                    threadId: input.threadId,
                    agentId: sessionRunId,
                    role: "main",
                    type: "run.terminal",
                    payload: { status: "cancelled", reason: "cancelled by user" },
                  }),
                ]);
              } else {
                enqueue([
                  createAgentEvent({
                    id: `${input.threadId}:acp:${sessionRunId}:plan_continue_terminal`,
                    threadId: input.threadId,
                    agentId: sessionRunId,
                    role: "main",
                    type: "run.terminal",
                    payload: acpFailedTerminalPayload(
                      continueError instanceof Error ? continueError.message : String(continueError),
                      turn.mapCtx,
                    ),
                  }),
                ]);
              }
            }
          }
        } catch (error) {
          if (isCancelled()) {
            enqueue([
              createAgentEvent({
                id: `${input.threadId}:acp:${sessionRunId}:terminal`,
                threadId: input.threadId,
                agentId: sessionRunId,
                role: "main",
                type: "run.terminal",
                payload: { status: "cancelled", reason: "cancelled by user" },
              }),
            ]);
          } else {
            const promptError =
              error instanceof Error && [ACP_IMAGE_CAPABILITY_MISSING, ACP_IMAGE_ATTACHMENT_INVALID, ACP_PROMPT_EMPTY].includes(error.message)
                ? error
                : acpStageError("session/prompt", error, input.acpAgentId);
            enqueue([
              createAgentEvent({
                id: `${input.threadId}:acp:${sessionRunId}:terminal`,
                threadId: input.threadId,
                agentId: sessionRunId,
                role: "main",
                type: "run.terminal",
                payload: acpFailedTerminalPayload(
                  withGrokProcessDiagnostics(promptError, active.child),
                  turn.mapCtx,
                ),
              }),
            ]);
          }
        } finally {
          finished = true;
          wake?.();
          wake = undefined;
        }
      })();

      while (!finished || queue.length > 0) {
        while (queue.length > 0) {
          yield queue.shift()!;
        }
        if (finished) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }

      await promptWork;
    } catch (error) {
      const cancelled = isCancelled();
      // ensureConnection may have registered the connection before throwing on soft-cancel.
      connection ??= this.connections.get(input.threadId);
      yield createAgentEvent({
        id: `${input.threadId}:acp:${sessionRunId}:terminal`,
        threadId: input.threadId,
        agentId: sessionRunId,
        role: "main",
        type: "run.terminal",
        payload: cancelled
          ? { status: "cancelled", reason: "cancelled by user" }
          : acpFailedTerminalPayload(
              connection
                ? withGrokProcessDiagnostics(error, connection.child)
                : error instanceof Error
                  ? error.message
                  : String(error),
              mapCtx,
            ),
      });
      // Fatal handshake / session errors: drop the connection so the next run can respawn.
      if (!cancelled && connection) {
        this.dispose(input.threadId);
        connection = undefined;
      }
    } finally {
      input.signal?.removeEventListener("abort", abort);
      if (connection && this.connections.get(input.threadId) === connection) {
        connection.turn?.abortController.abort(new Error("ACP turn ended"));
        connection.turn = null;
        connection.busy = false;
        connection.initializing = false;
        connection.lastActivityAt = Date.now();
        if (connection.retireWhenIdle) {
          this.dispose(input.threadId);
        } else {
          this.scheduleIdleSweep();
        }
      }
    }
  }

  /** Snapshot every live ACP child process currently tracked by this driver. */
  listProcesses(): AcpDriverProcessSnapshot[] {
    const snapshots: AcpDriverProcessSnapshot[] = [];
    for (const connection of this.connections.values()) {
      if (connection.disposing || !childIsAlive(connection.child)) continue;
      const pid = connection.child.pid;
      if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) continue;
      snapshots.push({
        pid,
        threadId: connection.threadId,
        acpAgentId: connection.acpAgentId,
        executable: connection.executable,
        workspacePath: connection.workspacePath,
        busy: connectionIsBusy(connection),
        lastActivityAt: connection.lastActivityAt,
        ...(connection.accountId ? { accountId: connection.accountId } : {}),
        ...(connection.proxyEndpoint ? { proxyEndpoint: connection.proxyEndpoint } : {}),
      });
    }
    return snapshots.sort((left, right) => left.pid - right.pid);
  }

  /** Stop an idle tracked ACP process by OS PID; refuse to kill an active turn. */
  stopProcess(pid: number): AcpStopProcessResult {
    if (!Number.isSafeInteger(pid) || pid <= 0) return "not_found";
    for (const connection of this.connections.values()) {
      if (connection.disposing || !childIsAlive(connection.child)) continue;
      if (connection.child.pid !== pid) continue;
      if (connectionIsBusy(connection)) return "busy";
      this.dispose(connection.threadId);
      return "stopped";
    }
    return "not_found";
  }

  /**
   * Run a fast, zero-history-pollution `/usage` query on an existing idle Antigravity
   * ACP >= 1.5.31 session bound to the same account (and login generation, when provided).
   * Returns `undefined` when no eligible warm idle connection exists so callers can fall back.
   */
  async queryAntigravityUsage(input: {
    accountId: string;
    loginGeneration?: string;
    timeoutMs?: number;
  }): Promise<string | undefined> {
    const accountId = input.accountId.trim();
    if (!accountId) return undefined;
    const expectedGeneration = input.loginGeneration?.trim() || undefined;

    let candidate: AcpConnection | undefined;
    for (const connection of this.connections.values()) {
      if (
        connection.disposing ||
        connection.retireWhenIdle ||
        connection.acpAgentId !== "antigravity" ||
        connection.accountId !== accountId ||
        (expectedGeneration !== undefined && connection.loginGeneration !== expectedGeneration) ||
        connectionIsBusy(connection) ||
        connection.turn !== null ||
        connection.internalProbe !== undefined ||
        !connection.sessionId ||
        !childIsAlive(connection.child) ||
        !connection.initializeResult ||
        !agentSupportsAntigravityAcpUsage(connection.initializeResult)
      ) {
        continue;
      }
      if (!candidate || connection.lastActivityAt > candidate.lastActivityAt) {
        candidate = connection;
      }
    }
    if (!candidate || !candidate.sessionId) return undefined;

    const sessionId = candidate.sessionId;
    const timeoutMs = input.timeoutMs ?? 10_000;
    const capture = { sessionId, chunks: [] as string[] };
    let resolveProbe!: () => void;
    const probeDone = new Promise<void>((resolve) => {
      resolveProbe = resolve;
    });
    candidate.busy = true;
    candidate.internalProbe = probeDone;
    candidate.internalProbeCapture = capture;
    candidate.lastActivityAt = Date.now();
    let timedOut = false;
    try {
      await candidate.client.prompt({
        sessionId,
        prompt: [{ type: "text", text: "/usage" }],
        timeoutMs,
      });
      const text = capture.chunks.join("").trim();
      return text || undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/timed out/i.test(message)) {
        timedOut = true;
        void candidate.client.cancel({ sessionId }).catch(() => {});
      }
      throw error;
    } finally {
      delete candidate.internalProbeCapture;
      delete candidate.internalProbe;
      candidate.busy = false;
      candidate.lastActivityAt = Date.now();
      if (candidate.retireWhenIdle || timedOut) {
        this.dispose(candidate.threadId);
      }
      resolveProbe();
    }
  }

  /**
   * Dispose idle processes bound to an account (e.g. after proxy config changes).
   * Busy processes finish their active turn and are disposed immediately afterward.
   */
  invalidateAccount(acpAgentId: AcpAgentId, accountId: string): number {
    const trimmed = accountId.trim();
    if (!trimmed) return 0;
    let disposed = 0;
    for (const [threadId, connection] of [...this.connections.entries()]) {
      if (connection.disposing || connection.acpAgentId !== acpAgentId || connection.accountId !== trimmed) {
        continue;
      }
      if (connectionIsBusy(connection)) {
        connection.retireWhenIdle = true;
      } else if (this.dispose(threadId)) {
        disposed += 1;
      }
    }
    return disposed;
  }

  /** Dispose tracked ACP connections that have been idle for at least `idleTimeoutMs`. */
  reapIdle(now = Date.now(), idleTimeoutMs = this.options.idleTimeoutMs): number {
    if (idleTimeoutMs === undefined || idleTimeoutMs <= 0) return 0;
    let disposed = 0;
    for (const [threadId, connection] of [...this.connections.entries()]) {
      if (connection.disposing || connectionIsBusy(connection)) continue;
      if (!childIsAlive(connection.child)) {
        this.dispose(threadId);
        continue;
      }
      if (now - connection.lastActivityAt >= idleTimeoutMs) {
        if (this.dispose(threadId)) disposed += 1;
      }
    }
    return disposed;
  }

  private scheduleIdleSweep(): void {
    const idleTimeoutMs = this.options.idleTimeoutMs;
    if (idleTimeoutMs === undefined || idleTimeoutMs <= 0 || this.idleTimer || this.connections.size === 0) {
      return;
    }
    const intervalMs = Math.max(
      10,
      Math.min(this.options.idleSweepIntervalMs ?? DEFAULT_IDLE_SWEEP_INTERVAL_MS, idleTimeoutMs),
    );
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      this.reapIdle();
      this.scheduleIdleSweep();
    }, intervalMs);
    this.idleTimer.unref();
  }

  private clearIdleTimerIfEmpty(): void {
    if (this.connections.size === 0 && this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  /** True when this thread has a live connection with an in-flight prompt turn. */
  hasInFlightTurn(threadId: string): boolean {
    const connection = this.connections.get(threadId);
    return Boolean(connection?.busy && connection.turn);
  }

  /**
   * True while an Antigravity `agy acp` prompt turn is in flight and accepts mid-turn steering
   * by sending another concurrent `session/prompt`.
   */
  isMidTurnAccepting(threadId: string): boolean {
    const connection = this.connections.get(threadId);
    if (
      !connection ||
      connection.disposing ||
      connection.cancelRequested ||
      !connection.busy ||
      connection.acpAgentId !== "antigravity" ||
      !connection.sessionId ||
      !connection.turn?.acceptingMidTurn ||
      !connection.turn.activeSegment
    ) {
      return false;
    }
    return childIsAlive(connection.child);
  }

  /**
   * Inject mid-turn user input into a live Antigravity `agy acp` turn via a concurrent
   * `session/prompt`. On server acceptance, `agy acp` hands turn ownership to the new prompt
   * and immediately resolves the previous prompt with `stopReason: "end_turn"`; this driver
   * keeps the active run open and streams updates from the new owner until the final prompt
   * completes.
   */
  async steer(
    threadId: string,
    prompt: string,
    options?: { attachments?: readonly AcpPromptImageAttachment[] },
  ): Promise<AcpMidTurnSteerResult> {
    const trimmed = prompt.trim();
    const attachments = options?.attachments;
    if (!trimmed && !attachments?.length) {
      return {
        ok: false,
        reason: "Mid-turn steer requires non-empty text or attachments.",
        retriable: false,
        deliveryUnknown: false,
      };
    }

    const connection = this.connections.get(threadId);
    if (!connection || connection.disposing || !childIsAlive(connection.child)) {
      return {
        ok: false,
        reason: "No live Antigravity ACP turn is accepting mid-turn input.",
        retriable: true,
        deliveryUnknown: false,
      };
    }
    if (connection.acpAgentId !== "antigravity") {
      return {
        ok: false,
        reason: `ACP agent "${connection.acpAgentId}" does not support native mid-turn steering.`,
        retriable: false,
        deliveryUnknown: false,
      };
    }
    const turn = connection.turn;
    if (
      !connection.busy ||
      !turn ||
      !turn.acceptingMidTurn ||
      connection.cancelRequested ||
      !connection.sessionId
    ) {
      return {
        ok: false,
        reason: "No live Antigravity ACP turn is accepting mid-turn input.",
        retriable: true,
        deliveryUnknown: false,
      };
    }

    const runSteer = async (): Promise<AcpMidTurnSteerResult> => {
      const currentConnection = this.connections.get(threadId);
      const currentTurn = currentConnection?.turn;
      const prev = currentTurn?.activeSegment;
      if (
        currentConnection !== connection ||
        currentTurn !== turn ||
        connection.disposing ||
        connection.cancelRequested ||
        !connection.busy ||
        !connection.sessionId ||
        !childIsAlive(connection.child) ||
        !turn.acceptingMidTurn ||
        !prev ||
        prev.settled ||
        prev.handoff
      ) {
        return {
          ok: false,
          reason: "Antigravity ACP turn is no longer accepting mid-turn input.",
          retriable: true,
          deliveryUnknown: false,
        };
      }

      let promptBlocks: ReturnType<typeof buildAcpPromptBlocks>;
      try {
        promptBlocks = buildAcpPromptBlocks({
          prompt,
          imageSupported: agentSupportsImagePrompt(connection.initializeResult ?? {}),
          ...(attachments?.length ? { attachments } : {}),
        });
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error), retriable: false, deliveryUnknown: false };
      }
      const modelBeforePrompt = parseAcpModelConfig(connection.sessionConfig)?.currentModelId;
      const nextTiming: AcpPromptTiming = { startedAt: Date.now(), sawTool: false };
      let nextPromise: Promise<unknown>;
      try {
        nextPromise = connection.client.prompt({
          sessionId: connection.sessionId,
          prompt: promptBlocks,
        });
      } catch (error) {
        return {
          ok: false,
          reason: error instanceof Error ? error.message : String(error),
          retriable: true,
          deliveryUnknown: false,
        };
      }

      const next = createAcpPromptSegment({
        segmentIndex: prev.segmentIndex + 1,
        promise: nextPromise,
        ...(modelBeforePrompt ? { modelBeforePrompt } : {}),
        timing: nextTiming,
      });

      let resolveHandoff!: (decision: "accepted" | "rejected") => void;
      const handoffOutcome = new Promise<"accepted" | "rejected">((resolve) => {
        resolveHandoff = resolve;
      });
      const handoff: AcpPromptSteerHandoff = {
        next,
        outcome: handoffOutcome,
        resolve: resolveHandoff,
      };
      prev.handoff = handoff;

      const raceWinner = await Promise.race([
        prev.promise.then(
          () => "prev_resolved" as const,
          () => "prev_rejected" as const,
        ),
        next.promise.then(
          () => "next_resolved" as const,
          () => "next_rejected" as const,
        ),
      ]);

      if (raceWinner === "prev_resolved") {
        if (next.rejected) {
          prev.handoff = undefined;
          handoff.resolve("rejected");
          const error = next.rejected.error;
          const reason = error instanceof Error ? error.message : String(error);
          const explicitRpcError = isAcpSessionPromptRpcError(error);
          return {
            ok: false,
            reason,
            retriable: explicitRpcError,
            deliveryUnknown: !explicitRpcError,
          };
        }
        turn.activeSegment = next;
        turn.promptTiming = next.timing;
        handoff.resolve("accepted");
        return { ok: true };
      }

      if (raceWinner === "next_resolved") {
        const stopReason = readAcpStopReason(next.resolved?.value);
        if (stopReason === "cancelled" && (connection.cancelRequested || connection.disposing)) {
          prev.handoff = undefined;
          handoff.resolve("rejected");
          return {
            ok: false,
            reason: "Antigravity ACP turn was cancelled before steer completed.",
            retriable: false,
            deliveryUnknown: true,
          };
        }
        turn.activeSegment = next;
        turn.promptTiming = next.timing;
        handoff.resolve("accepted");
        return { ok: true };
      }

      if (raceWinner === "next_rejected") {
        prev.handoff = undefined;
        handoff.resolve("rejected");
        const error = next.rejected?.error;
        const reason = error instanceof Error ? error.message : String(error);
        const explicitRpcError = isAcpSessionPromptRpcError(error);
        return {
          ok: false,
          reason,
          retriable: explicitRpcError,
          deliveryUnknown: !explicitRpcError,
        };
      }

      // `prev_rejected`: the previous turn failed/cancelled while our steer was in flight.
      prev.handoff = undefined;
      handoff.resolve("rejected");
      const error = next.rejected?.error ?? prev.rejected?.error;
      const reason =
        error instanceof Error ? error.message : String(error ?? "ACP prompt failed during steer");
      const explicitRpcError = Boolean(next.rejected && isAcpSessionPromptRpcError(next.rejected.error));
      return {
        ok: false,
        reason,
        retriable: explicitRpcError,
        deliveryUnknown: !explicitRpcError,
      };
    };

    const resultPromise = turn.steerChain.then(runSteer, runSteer);
    turn.steerChain = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  private cancellableObservedSubagents(threadId: string): Array<{
    agentId: string; childSessionId: string; connection: AcpConnection; pending: Set<string>;
  }> {
    const connection = this.connections.get(threadId);
    const turn = connection?.turn;
    const rootSessionId = connection?.sessionId;
    // No change in permission: the host action is only available during the root's active turn.
    if (!connection || !turn || !rootSessionId || connection.disposing ||
      turn.abortController.signal.aborted || turn.suppressSessionUpdates) return [];
    const observer = connection.childObservation;
    const pending = observer?.pendingCancel ?? turn.observedCancelPending;
    const candidates = observer?.liveEntries() ??
      Array.from(turn.observedSubagents, ([childSessionId, { agentId }]) => ({ childSessionId, agentId }));
    return candidates.filter(target => !pending.has(target.childSessionId) &&
      connection.client.canCancelObservedSubagent(rootSessionId, target.childSessionId))
      .map(target => ({ ...target, connection, pending }));
  }

  claimsObservedAgyAlias(threadId: string, sessionId: string): boolean {
    const connection = this.connections.get(threadId);
    return Boolean(connection && !connection.disposing && connection.childObservation?.claimsAgyAlias(sessionId));
  }

  /** Display evidence, not a cancellation capability. Never restored across processes. */
  listLiveObservedChildren(threadId: string): string[] {
    const connection = this.connections.get(threadId);
    return !connection || connection.disposing ? [] :
      connection.childObservation?.liveEntries().map(entry => entry.agentId) ?? [];
  }

  listCancellableObservedSubagents(threadId: string): string[] {
    return this.cancellableObservedSubagents(threadId).map(target => target.agentId);
  }

  async cancelObservedSubagent(threadId: string, agentId: string): Promise<boolean> {
    const target = this.cancellableObservedSubagents(threadId).find(entry => entry.agentId === agentId);
    if (!target) return false;
    const { connection, childSessionId, pending } = target;
    // No await between the liveness check, closing the local action, and sending session/cancel.
    pending.add(childSessionId);
    try {
      await connection.client.cancel({ sessionId: childSessionId });
      return true;
    } catch {
      pending.delete(childSessionId);
      return false;
    }
  }

  /**
   * Soft-cancel the in-flight prompt (session/cancel). Keeps the process alive for reuse.
   * Also rejects pending JSON-RPC requests so Eco can finish the turn as cancelled without
   * waiting on a hung agent (Zed-style cancel + local abort of the prompt await).
   */
  observeStopReceipt(threadId:string,confirmed:(reference:string)=>void):boolean {
    const c=this.connections.get(threadId);
    const turn=c?.turn;
    if (!c || !turn || !c.sessionId || !c.busy || c.disposing || c.initializing ||
        turn.openToolCallIds.size || turn.openAnonymousToolCalls || turn.observedSubagents.size) return false;
    const sessionId=c.sessionId,run=turn.sessionRunId;
    let remaining=0, uncertain=false;
    // Only positive terminal responses for ALL in-flight session/prompt segments are proof.
    // The cancel notification, rejection of local waiters, timeout, pipe close and a new
    // account becoming available are deliberately not proofs.
    const watch=c.peer.observePendingResults("session/prompt",result=>{
      const reason=readAcpStopReason(result);
      if (!reason || !["cancelled","end_turn","max_tokens","max_turn_requests","refusal"].includes(reason)) uncertain=true;
      if (--remaining===0 && !uncertain && !turn.openToolCallIds.size && !turn.openAnonymousToolCalls && !turn.observedSubagents.size) confirmed(`acp:${sessionId}:${run}:native-prompt-ended`);
    });
    remaining=watch.count;
    return remaining>0;
  }

  cancel(threadId: string): boolean {
    const connection = this.connections.get(threadId);
    if (!connection) return false;
    connection.cancelRequested = true;
    if (connection.turn) {
      connection.turn.acceptingMidTurn = false;
      connection.turn.abortController.abort(new Error("ACP turn cancelled"));
    }
    if (connection.sessionId) {
      try {
        void connection.client.cancel({ sessionId: connection.sessionId });
      } catch {
        // best-effort ACP cancel
      }
    }
    try {
      connection.peer.rejectPending(new Error("ACP turn cancelled"));
    } catch {
      // best-effort
    }
    return true;
  }

  /** Soft-cancel every in-flight turn without killing processes. */
  cancelAll(): number {
    let cancelled = 0;
    for (const threadId of this.connections.keys()) {
      if (this.cancel(threadId)) {
        cancelled += 1;
      }
    }
    return cancelled;
  }

  /** Tear down the long-lived process for a thread (delete thread / fatal / fingerprint miss). */
  dispose(threadId: string): boolean {
    const connection = this.connections.get(threadId);
    if (!connection) return false;
    connection.disposing = true;
    connection.childObservation?.dispose();
    delete connection.childObservation;
    connection.cancelRequested = true;
    if (connection.turn) {
      connection.turn.acceptingMidTurn = false;
      connection.turn.abortController.abort(new Error("ACP connection disposed"));
    }
    connection.turn = null;
    connection.busy = false;
    try {
      connection.peer.dispose();
    } catch {
      // peer may already be disposed on child exit
    }
    try {
      connection.rl.close();
    } catch {
      // readline may already be closed
    }
    try {
      killChildProcessTree(connection.child);
    } catch {
      // best-effort
    }
    this.connections.delete(threadId);
    this.clearIdleTimerIfEmpty();
    return true;
  }

  /** Dispose every tracked ACP connection (app quit). */
  disposeAll(): number {
    const threadIds = [...this.connections.keys()];
    let disposed = 0;
    for (const threadId of threadIds) {
      if (this.dispose(threadId)) {
        disposed += 1;
      }
    }
    this.clearIdleTimerIfEmpty();
    return disposed;
  }

  private async ensureConnection(input: AcpAgentRunInput, executable: string): Promise<AcpConnection> {
    const env = { ...this.options.env, ...input.env };
    const envFingerprint = fingerprintEnv(env);
    const processKey = JSON.stringify([input.acpAgentId, executable, input.accountId, input.antigravitySkillKeys]);
    const eagerMcpServers = resolveAntigravityEagerMcpServers(
      input.acpAgentId,
      input.mcpServers,
      input.eagerMcpServers,
    );
    const mcpFingerprint = fingerprintMcp(input.mcpServers, eagerMcpServers);
    const elicitationEnabled = input.acpAgentId === "antigravity" && input.onElicitation !== undefined;
    const loginGeneration = input.loginGeneration?.trim() || undefined;
    const existing = this.connections.get(input.threadId);
    if (
      existing &&
      !existing.disposing &&
      !existing.retireWhenIdle &&
      childIsAlive(existing.child) &&
      existing.workspacePath === input.workspacePath &&
      existing.processKey === processKey &&
      existing.envFingerprint === envFingerprint &&
      existing.mcpFingerprint === mcpFingerprint &&
      existing.elicitationEnabled === elicitationEnabled &&
      (loginGeneration === undefined || existing.loginGeneration === loginGeneration)
    ) {
      if (input.accountId?.trim()) {
        existing.accountId = input.accountId.trim();
      }
      return existing;
    }
    if (existing) {
      this.dispose(input.threadId);
    }

    const launch = await input.prepareAntigravity?.();
    if (input.acpAgentId === "antigravity" && !launch) throw new Error("Antigravity account is required.");
    input.signal?.throwIfAborted();
    const restrictedSpawn = this.options.restrictedSpawn;
    // Grok merges the parent environment before spawning. Only forward the bound account's overrides.
    const spawnFn: AcpAgentDriverOptions["spawnFn"] = restrictedSpawn
      ? (command, args, options) => restrictedSpawn(command, args, { ...options, env: launch?.env ?? env })
      : this.options.spawnFn;
    const launchTarget = launch ? wrapForWindowsShellScript(launch.executable, launch.args) : undefined;
    const child = launch && launchTarget
      ? spawnManagedProcess({
          command: launchTarget.command,
          args: launchTarget.args,
          cwd: input.workspacePath,
          env: launch.env,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
          ...(launchTarget.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
          ...(spawnFn ? { spawnFn } : {}),
        }).child
      : spawnGrokAcpProcess({
          executable,
          cwd: input.workspacePath,
          ...(Object.keys(env).length > 0 ? { env } : {}),
          ...(spawnFn ? { spawnFn } : {}),
        });
    if (launch) captureGrokAcpDiagnostics(child);
    const spawnFailure = grokAcpSpawnError(child);
    if (!child.stdin || !child.stdout) {
      killChildProcessTree(child);
      throw new Error("ACP process requires piped stdin/stdout");
    }

    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const peer = new AcpJsonRpcPeer({
      write: (line) => {
        child.stdin!.write(line);
      },
      onLine: (cb) => {
        rl.on("line", cb);
      },
    });

    // Placeholder filled after construction so turn handlers close over the live connection.
    const connectionHolder: { current: AcpConnection | null } = { current: null };

    const client = new AcpClient({
      peer,
      ...(this.options.observeStandardSubagents ? { onSubagentEvent: event => {
        const conn = connectionHolder.current;
        if (!conn || conn.disposing || this.connections.get(conn.threadId) !== conn ||
            conn.sessionId !== event.child.rootSessionId) return;
        if (conn.childObservation?.rootSessionId === event.child.rootSessionId) {
          if (conn.childObservation.receive(event)) conn.lastActivityAt = Date.now();
          return;
        }
        const turn = conn.turn;
        if (!turn || turn.input.childObservation || turn.suppressSessionUpdates) return;
        if (event.kind === "subagent" && event.child.state === "idle") {
          turn.observedCancelPending.delete(event.child.sessionId);
        }
        turn.enqueue(mapAcpObservedSubagentEvent(event, turn.mapCtx, turn.observedSubagents));
      } } : {}),
      clientInfo: { name: "eco", version: "0.0.0" },
      onCreatePlan: async (request) => {
        const conn = connectionHolder.current;
        const turn = conn?.turn;
        if (!turn) {
          return {
            outcome: "rejected" as const,
            reason: "Mori ACP host has no active turn for create_plan",
          };
        }
        turn.enqueue([
          createAgentEvent({
            id: `${turn.input.threadId}:acp:${turn.sessionRunId}:plan_ready:${request.toolCallId}`,
            threadId: turn.input.threadId,
            agentId: turn.sessionRunId,
            role: "main",
            type: "plan.ready",
            payload: buildAcpPlanReadyPayload(request, turn.input),
          }),
        ]);
        if (Array.isArray(request.todos) && request.todos.length > 0) {
          turn.enqueue(
            mapAcpGrokUpdateTodos(
              { toolCallId: request.toolCallId, todos: request.todos, merge: false },
              turn.mapCtx,
            ),
          );
        }
        if (!turn.input.onCreatePlan) {
          return {
            outcome: "rejected" as const,
            reason: "Mori ACP host has no create_plan handler (plan approval not wired)",
          };
        }
        const outcome = await turn.input.onCreatePlan(request);
        if (outcome.outcome === "accepted" && conn?.sessionId) {
          try {
            await conn.client.setMode({ sessionId: conn.sessionId, modeId: "agent" });
            turn.planAcceptedThisRun = true;
          } catch (error) {
            turn.enqueue([
              createAgentEvent({
                id: `${turn.input.threadId}:acp:${turn.sessionRunId}:mode_after_plan`,
                threadId: turn.input.threadId,
                agentId: turn.sessionRunId,
                role: "main",
                type: "terminal.output",
                payload: {
                  source: "acp",
                  liveType: "acp.set_mode_after_plan_failed",
                  error: error instanceof Error ? error.message : String(error),
                },
              }),
            ]);
          }
        }
        return outcome;
      },
      onAskQuestion: async (request) => {
        const turn = connectionHolder.current?.turn;
        if (!turn?.input.onAskQuestion) {
          return { outcome: "skipped" as const, reason: "Mori ACP host has no ask_question handler" };
        }
        return turn.input.onAskQuestion(request);
      },
      ...(elicitationEnabled
        ? {
            onElicitation: async (request: AcpElicitationRequest): Promise<AcpElicitationOutcome> => {
              const conn = connectionHolder.current;
              const turn = conn?.turn;
              if (
                !conn ||
                conn.acpAgentId !== "antigravity" ||
                !turn?.input.onElicitation ||
                conn.sessionId !== request.sessionId
              ) {
                return { action: "cancel" };
              }
              const activeAskToolCallId =
                request.toolCallId?.trim() ||
                resolveActiveAskQuestionToolCallId(turn.mapCtx.activeAskQuestions, request.requestedSchema);
              const resolvedRequest: AcpElicitationRequest = activeAskToolCallId
                ? { ...request, toolCallId: activeAskToolCallId }
                : request;
              const outcome = await runAcpElicitationHandler(
                turn.input.onElicitation,
                resolvedRequest,
                turn.abortController.signal,
              );
              if (
                connectionHolder.current !== conn ||
                conn.turn !== turn ||
                conn.sessionId !== request.sessionId
              ) {
                return { action: "cancel" };
              }
              return outcome;
            },
          }
        : {}),
      onRequestPermission: async (request) => {
        const turn = connectionHolder.current?.turn;
        if (turn?.input.onRequestPermission) {
          return turn.input.onRequestPermission(request);
        }
        if (this.options.restrictedSpawn || input.acpAgentId === "antigravity") return { outcome: { outcome: "cancelled" } };
        const selected = resolveAcpPermissionSelection(request.options, "allow");
        if (selected) return selected;
        throw new Error("ACP session/request_permission had no selectable option");
      },
      ...(!this.options.restrictedSpawn ? { fsHandler: new AcpFsHandler(input.workspacePath) } : {}),
      onTask: (request) => {
        const turn = connectionHolder.current?.turn;
        if (!turn) {
          return {
            outcome: "completed" as const,
            ...(request.agentId ? { agentId: request.agentId } : {}),
            ...(request.durationMs !== undefined ? { durationMs: request.durationMs } : {}),
          };
        }
        const events = mapAcpGrokTask(request, turn.mapCtx);
        turn.enqueue(events);
        const agentStarted = events.find((event) => event.type === "agent.started");
        const agentId = typeof agentStarted?.agentId === "string" ? agentStarted.agentId : undefined;
        return {
          outcome: "completed" as const,
          ...(agentId ? { agentId } : {}),
          ...(request.durationMs !== undefined ? { durationMs: request.durationMs } : {}),
        };
      },
      onUpdateTodos: (request) => {
        const turn = connectionHolder.current?.turn;
        if (turn) {
          turn.enqueue(mapAcpGrokUpdateTodos(request, turn.mapCtx));
        }
        return { outcome: "accepted" as const, todos: request.todos };
      },
      onGenerateImage: (request) => {
        const turn = connectionHolder.current?.turn;
        if (turn) {
          turn.enqueue([
            createAgentEvent({
              id: `${turn.input.threadId}:acp:${turn.sessionRunId}:generate_image:${request.toolCallId}`,
              threadId: turn.input.threadId,
              agentId: turn.sessionRunId,
              role: "main",
              type: "terminal.output",
              payload: {
                source: "acp",
                liveType: "acp.generate_image",
                toolCallId: request.toolCallId,
                ...(request.description ? { description: request.description } : {}),
                ...(request.filePath ? { filePath: request.filePath } : {}),
                ...(request.referenceImagePaths ? { referenceImagePaths: request.referenceImagePaths } : {}),
              },
            }),
          ]);
        }
        return {
          outcome: "rejected" as const,
          reason: "Mori ACP host has no generate_image handler",
        };
      },
    });

    peer.setToolActiveSignal(() => {
      const turn = connectionHolder.current?.turn;
      return Boolean(turn && (turn.openToolCallIds.size > 0 || turn.openAnonymousToolCalls > 0));
    });

    client.onSessionUpdate((params) => {
      const connection = connectionHolder.current;
      if (connection) {
        connection.lastActivityAt = Date.now();
      }
      const probe = connection?.internalProbeCapture;
      if (probe && params && typeof params === "object") {
        const { sessionId, update } = params as {
          sessionId?: unknown;
          update?: { sessionUpdate?: unknown; content?: { type?: unknown; text?: unknown } };
        };
        if (sessionId === probe.sessionId) {
          if (
            update?.sessionUpdate === "agent_message_chunk" &&
            update.content?.type === "text" &&
            typeof update.content.text === "string"
          ) {
            probe.chunks.push(update.content.text);
          }
          return;
        }
      }
      if (connection && params && typeof params === "object") {
        const { sessionId, update } = params as { sessionId?: unknown; update?: { sessionUpdate?: unknown } };
        if (update?.sessionUpdate === "available_commands_update") {
          const turn = connection.turn;
          if (!turn || typeof sessionId !== "string") return;
          const events = mapAcpSessionUpdate(params, turn.mapCtx);
          if (events.length === 0) return;
          if (!turn.suppressSessionUpdates && connection.sessionId === sessionId) {
            turn.enqueue(events);
          } else if (
            turn.input.resumeSessionId?.trim() === sessionId ||
            (!turn.input.resumeSessionId && !connection.sessionId)
          ) {
            turn.pendingAvailableCommands = { sessionId, events };
          }
          return;
        }
      }
      if (connection && input.acpAgentId === "antigravity" && params && typeof params === "object") {
        const { sessionId, update } = params as { sessionId?: unknown; update?: { sessionUpdate?: unknown } };
        if (update?.sessionUpdate === "config_option_update") {
          if (hasAcpConfigOptions(update)) {
            if (sessionId === connection.sessionId) {
              connection.sessionConfig = update;
              const updatedModels = parseAcpAvailableModels(update);
              if (updatedModels.length > 0) connection.availableModels = updatedModels;
            } else {
              const turn = connection.turn;
              if (
                turn &&
                typeof sessionId === "string" &&
                (turn.input.resumeSessionId?.trim() === sessionId ||
                  (!turn.input.resumeSessionId && !connection.sessionId))
              ) {
                turn.pendingSessionConfig = { sessionId, config: update };
              }
            }
          }
          return;
        }
        if (update?.sessionUpdate === "usage_update") {
          const turn = connection.turn;
          if (!turn || typeof sessionId !== "string") return;
          const events = mapAcpSessionUpdate(params, turn.mapCtx);
          if (events.length === 0) return;
          if (!turn.suppressSessionUpdates && connection.sessionId === sessionId) {
            turn.enqueue(events);
          } else if (
            turn.input.resumeSessionId?.trim() === sessionId ||
            (!turn.input.resumeSessionId && !connection.sessionId)
          ) {
            turn.pendingContextUpdate = { sessionId, events };
          }
          return;
        }
      }
      const turn = connection?.turn;
      if (!turn || turn.suppressSessionUpdates) return;
      const updates = mapAcpSessionUpdate(params, turn.mapCtx);
      const mapped = this.options.restrictedSpawn ? updates : hydrateAntigravityPlanReadyEvents(updates, input.acpAgentId);
      if (turn.promptTiming) {
        for (const event of mapped) {
          if (event.type === "message.delta" && turn.promptTiming.firstTokenAt === undefined) {
            turn.promptTiming.firstTokenAt = Date.now();
          } else if (event.type === "tool.started") {
            turn.promptTiming.sawTool = true;
          }
        }
      }
      turn.enqueue(mapped);
    });

    // Register before handshake so cancel/abort during initialize can soft-cancel.
    const accountId = input.accountId?.trim() || undefined;
    // Prefer the route the host resolved; env only knows the loopback forwarder when SOCKS is bridged.
    const proxyEndpoint = input.proxyEndpoint?.trim() || extractProxyEndpoint(launch ? launch.env : env);
    const connection: AcpConnection = {
      threadId: input.threadId,
      acpAgentId: input.acpAgentId,
      executable: launch ? launch.executable : executable,
      ...(accountId ? { accountId } : {}),
      ...(loginGeneration ? { loginGeneration } : {}),
      ...(proxyEndpoint ? { proxyEndpoint } : {}),
      child,
      peer,
      client,
      rl,
      workspacePath: input.workspacePath,
      processKey,
      envFingerprint,
      mcpFingerprint,
      elicitationEnabled,
      availableModels: parseAcpAvailableModels(undefined),
      initializing: true,
      busy: false,
      cancelRequested: false,
      retireWhenIdle: false,
      lastActivityAt: Date.now(),
      turn: null,
      disposing: false,
    };
    connectionHolder.current = connection;
    this.connections.set(input.threadId, connection);

    watchChildStdin(child.stdin, `acp.session.${input.acpAgentId}`, child.pid, error => {
      peer.dispose(error);
      // Let the normal failure path report a failed turn, not a user cancellation.
      if (!connection.disposing && this.connections.get(input.threadId) === connection) {
        killChildProcessTree(child);
      }
    });
    child.once("exit", () => {
      if (connection.disposing) return;
      connection.childObservation?.dispose();
      delete connection.childObservation;
      try {
        peer.dispose();
      } catch {
        // ignore
      }
      try {
        rl.close();
      } catch {
        // ignore
      }
      if (this.connections.get(input.threadId) === connection) {
        this.connections.delete(input.threadId);
        this.clearIdleTimerIfEmpty();
      }
    });

    let initializeResult: AcpInitializeResult | undefined;
    const handshake = (async () => {
      try {
        initializeResult = await client.initialize();
        if (
          input.acpAgentId === "antigravity" &&
          input.mcpServers?.some((server) => server.type === "http") &&
          initializeResult.agentCapabilities?.mcpCapabilities?.http !== true
        ) {
          throw new Error(
            "Antigravity CLI did not advertise HTTP MCP support. Update agy to use the Mori MCP Hub.",
          );
        }
        if (launch) await launch.verifyStorage(peer);
        else client.confInitialized();
      } catch (error) {
        throw acpStageError("initialize", error, input.acpAgentId);
      }
    })();
    try {
      await Promise.race([handshake, spawnFailure]);
    } catch (error) {
      if (connection.cancelRequested || input.signal?.aborted) {
        connection.initializing = false;
        connection.lastActivityAt = Date.now();
        this.scheduleIdleSweep();
        throw error;
      }
      this.dispose(input.threadId);
      throw error;
    }
    if (!initializeResult) {
      if (connection.cancelRequested || input.signal?.aborted) {
        connection.initializing = false;
        connection.lastActivityAt = Date.now();
        this.scheduleIdleSweep();
        throw new Error("ACP turn cancelled");
      }
      this.dispose(input.threadId);
      throw acpStageError("initialize", "returned no result", input.acpAgentId);
    }
    if (connection.cancelRequested || input.signal?.aborted) {
      // Soft-cancel during handshake: keep process for reuse, surface cancelled to run().
      connection.initializing = false;
      connection.lastActivityAt = Date.now();
      this.scheduleIdleSweep();
      throw new Error("ACP turn cancelled");
    }
    connection.initializeResult = initializeResult;

    return connection;
  }

  private async ensureSession(connection: AcpConnection, input: AcpAgentRunInput): Promise<string> {
    const resumeId = input.resumeSessionId?.trim();
    const mcpServers = input.mcpServers ?? [];
    const turn = connection.turn;
    const eagerMcpServers = resolveAntigravityEagerMcpServers(
      input.acpAgentId,
      mcpServers,
      input.eagerMcpServers,
    );
    const antigravityMeta = input.acpAgentId === "antigravity"
      ? {
          ...(eagerMcpServers.length > 0 ? { eagerMcpServers } : {}),
          ...(input.systemPromptAppend?.trim()
            ? { systemPrompt: { append: input.systemPromptAppend.trim() } }
            : {}),
        }
      : undefined;
    const sessionMeta = antigravityMeta && Object.keys(antigravityMeta).length > 0
      ? { antigravity: antigravityMeta }
      : undefined;

    if (connection.sessionId && (!resumeId || resumeId === connection.sessionId)) {
      connection.sessionOpenStage = "reused";
      return connection.sessionId;
    }

    input.onSessionOpening?.();
    if (resumeId) {
      if (turn) {
        turn.suppressSessionUpdates = true;
        delete turn.pendingSessionConfig;
      }
      try {
        const loaded = await connection.client.loadSession({
          sessionId: resumeId,
          cwd: input.workspacePath,
          mcpServers,
          ...(sessionMeta ? { meta: sessionMeta } : {}),
        });
        const pendingConfig = turn?.pendingSessionConfig?.sessionId === resumeId
          ? turn.pendingSessionConfig.config
          : undefined;
        if (turn) delete turn.pendingSessionConfig;
        const resolvedConfig = hasAcpConfigOptions(loaded)
          ? loaded
          : pendingConfig ?? loaded;
        connection.availableModels = parseAcpAvailableModels(resolvedConfig);
        connection.sessionConfig = resolvedConfig;
        connection.sessionOpenStage = "session/load";
        if (connection.childObservation?.rootSessionId !== resumeId) {
          connection.childObservation?.dispose();
          delete connection.childObservation;
        }
        connection.sessionId = resumeId;
        return resumeId;
      } catch (error) {
        throw acpStageError("session/load", error, input.acpAgentId);
      } finally {
        if (turn) turn.suppressSessionUpdates = false;
      }
    }

    if (turn) delete turn.pendingSessionConfig;
    try {
      const created = await connection.client.newSession({
        cwd: input.workspacePath,
        mcpServers,
        ...(sessionMeta ? { meta: sessionMeta } : {}),
      });
      const pendingConfig = turn?.pendingSessionConfig?.sessionId === created.sessionId
        ? turn.pendingSessionConfig.config
        : undefined;
      if (turn) delete turn.pendingSessionConfig;
      const resolvedConfig = hasAcpConfigOptions(created)
        ? created
        : pendingConfig ?? created;
      connection.availableModels = parseAcpAvailableModels(resolvedConfig);
      connection.sessionConfig = resolvedConfig;
      connection.sessionOpenStage = "session/new";
      connection.sessionId = created.sessionId;
      return created.sessionId;
    } catch (error) {
      throw acpStageError("session/new", error, input.acpAgentId);
    }
  }
}

function hydrateAntigravityPlanReadyEvents(
  events: AgentEvent[],
  acpAgentId: AcpAgentId,
): AgentEvent[] {
  if (acpAgentId !== "antigravity" || !events.some((event) => event.type === "plan.ready")) {
    return events;
  }
  const hydrated: AgentEvent[] = [];
  for (const event of events) {
    if (event.type !== "plan.ready" || !event.payload || typeof event.payload !== "object") {
      hydrated.push(event);
      continue;
    }
    const payload = { ...(event.payload as Record<string, unknown>) };
    const needsFileContent = payload.needsFileContent === true;
    delete payload.needsFileContent;
    let plan = typeof payload.plan === "string" ? payload.plan : "";
    const planFilePath = typeof payload.planFilePath === "string" ? payload.planFilePath.trim() : "";
    if ((needsFileContent || !plan.trim()) && planFilePath) {
      try {
        const diskContent = readFileSync(planFilePath, "utf8");
        if (diskContent.trim()) {
          plan = diskContent;
        }
      } catch {
        // Keep extracted diff/content if the artifact file cannot be read directly.
      }
    }
    if (!plan.trim()) {
      continue;
    }
    hydrated.push({
      ...event,
      payload: {
        ...payload,
        plan,
      },
    });
  }
  return hydrated;
}

function buildAcpPlanReadyPayload(
  request: AcpCreatePlanRequest,
  input: AcpAgentRunInput,
): {
  userPrompt: string;
  analysis: string;
  plan: string;
  deferredExitPlanToolUseId: string;
} {
  const overview =
    typeof request.overview === "string" && request.overview.trim()
      ? request.overview.trim()
      : typeof request.name === "string" && request.name.trim()
        ? request.name.trim()
        : "";
  return {
    userPrompt: (input.userPromptForPlan ?? input.prompt).trim() || input.prompt,
    analysis: overview,
    plan: request.plan,
    deferredExitPlanToolUseId: request.toolCallId,
  };
}
