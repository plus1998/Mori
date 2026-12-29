import { setTimeout as delay } from "node:timers/promises";
import {
  ACP_LOAD_SESSION_UNSUPPORTED,
  AcpAgentDriver,
  type AcpAskQuestionHandler,
  type AcpCreatePlanHandler,
  type AcpDriverProcessSnapshot,
  type AcpElicitationHandler,
  type AcpMcpServer,
  type AcpMidTurnSteerResult,
  type AcpObservedChildActivity,
  type AcpPermissionHandler,
  type AgentEvent,
  isAcpProviderExhaustionMessage,
  isAntigravityIndividualQuotaError,
  isAntigravityNetworkIssueError,
  killTrackedGrokAcpProcesses,
} from "@eco/runtime";
import type { AcpAgentId, CoreKind } from "@eco/runtime/core-runtime";
import { isGrokQuotaExhaustedError } from "@eco/runtime/grok-usage";
import { definedProps, isCompactCommand } from "@eco/shared";
import type { WorktreePlan } from "@eco/workspace";
import { buildEcoAgentBrowserPromptAppend } from "../shared/browser";
import { mergeEcoMcpHubPromptParts } from "../shared/mcp-hub-tool-usage";
import {
  ACP_PROCESS_IDLE_TIMEOUT_MS,
  type PromptImageAttachment,
  type ThreadSummary,
  type WorkspaceInfo,
} from "../shared/ipc";
import type { ActiveRunRuntimeStateInput } from "./active-run-runtime-state";
import { resolveAbortReason } from "./claude-run-terminal";
import type { PreparedConversationCommandDispatch } from "./conversation-command-dispatch";
import type { AccountProxyRoute } from "./grok-account-proxy";
import type { RequestAttemptResult } from "./request-retry";
import { resolveAcpThreadAgentId } from "./resolve-acp-thread-agent-id";
import {
  isRequestAttemptAborted,
  resolveAskRunOutcome,
  resolveAutonomousRunOutcome,
  resolvePlanningRunOutcome,
  type ThreadRunOutcomeDecision,
} from "./thread-run-outcome";

export interface AcpThreadStartRunInput {
  thread: ThreadSummary;
  workspace: WorkspaceInfo;
  prompt: string;
  attachments?: PromptImageAttachment[];
  continuation?: boolean;
  /** User-facing prompt to restore when the turn is discarded (may differ from ACP wire prompt). */
  restorePrompt?: string;
  /** Set only when this run recorded a new user bubble. */
  recordedUserActivityLineId?: string;
  runtimeDispatch?: PreparedConversationCommandDispatch;
}

export type AcpRuntimePrompt = {
  prompt: string;
  attachments?: readonly (PromptImageAttachment & { data: string })[];
};

export interface AcpRuntimeOrchestrationDeps {
  requireThreadCore: (thread: Pick<ThreadSummary, "id" | "coreKind">, expected: CoreKind, op: string) => void;
  resolveSessionMode: (runtimeConfig: ThreadSummary["runtimeConfig"]) => "agent" | "plan" | "ask";
  startActiveRun: (threadId: string, run: ActiveRunRuntimeStateInput) => void;
  resolveThreadWorktree: (workspace: WorkspaceInfo, threadId: string) => Promise<{ cwd: string; worktreePlan: WorktreePlan }>;
  runThreadRequestOnce: (
    threadId: string,
    phase: "execution" | "ask" | "planning" | "continuation",
    signal: AbortSignal,
    run: (context?: { runAttemptId: string }) => Promise<RequestAttemptResult>,
    retryIndex?: number,
    runtimeDispatch?: PreparedConversationCommandDispatch,
  ) => Promise<RequestAttemptResult>;
  recordObservedChildActivity?: (activity: AcpObservedChildActivity) => void;
  hasPriorAgyAlias?: (threadId: string, agentId: string) => boolean;
  consumeEvents: (input: {
    events: AsyncIterable<AgentEvent>;
    threadId: string;
    worktreePath: string;
    signal: AbortSignal;
  }) => Promise<RequestAttemptResult>;
  updateThread: (threadId: string, patch: Pick<ThreadSummary, "message" | "status">) => void;
  markInterrupted: (threadId: string, reason: string) => void;
  finalizeCleanup: (threadId: string) => Promise<void>;
  captureSession: (threadId: string, sessionId: string, cwd: string) => void;
  getThreadCoreSession: (
    threadId: string,
  ) => { coreKind: string; externalSessionId: string; cwd: string } | undefined;
  resolveAntigravityProxy?: (id: string) => Promise<AccountProxyRoute>;
  prepareAntigravity?: (id: string, proxyEnv: NodeJS.ProcessEnv, generation: string | undefined, skillSession: import("./antigravity-session-skills").AntigravitySkillSession) => Promise<import("@eco/runtime").AcpProcessLaunch>;
  /** Env (incl. `{ CURSOR_API_KEY }`) plus the resolved outbound route for the Grok ACP child. */
  resolveAcpGrokProxy?: (threadId: string, accountId?: string) => Promise<AccountProxyRoute | undefined>;
  resolveAcpMcpResources?: (input: {
    acpAgentId: AcpAgentId;
    threadId: string;
    workspacePath: string;
    prompt: string;
  }) => Promise<{ mcpServers: AcpMcpServer[]; promptAppend?: string; browserSkillPath?: string }>;
  resolveAcpPlanContinuePrompt?: (input: { threadId: string }) => string | undefined;
  resolveAcpPrompt: (input: {
    threadId: string;
    prompt: string;
    attachments?: readonly PromptImageAttachment[];
    signal?: AbortSignal;
  }) => Promise<AcpRuntimePrompt>;
  /** Plan: park cursor/create_plan on Eco approval bridge. */
  resolveAcpCreatePlanHandler?: (input: {
    threadId: string;
    workspacePath: string;
    userPrompt: string;
  }) => AcpCreatePlanHandler;
  /** Ask: park cursor/ask_question on Eco clarification bridge. */
  resolveAcpAskQuestionHandler?: (input: {
    threadId: string;
    workspacePath: string;
  }) => AcpAskQuestionHandler;
  resolveAcpElicitationHandler?: (input: {
    threadId: string;
    workspacePath: string;
  }) => AcpElicitationHandler;
  /** Eco takes over session/request_permission (always/auto ask; allow_all auto-allow). */
  resolveAcpPermissionHandler?: (input: { threadId: string; workspacePath: string; signal: AbortSignal }) => AcpPermissionHandler;
  /** True when Eco still has a stored pending plan for this thread. */
  hasStoredPendingPlan: (threadId: string) => boolean;
  /**
   * Drop a dead parked create_plan waiter but keep the stored pending plan so
   * approve can continue asynchronously (Grok may already have disconnected).
   */
  releasePlanBridgeKeepPending: (threadId: string, reason: string) => void;
  applyRunDecision: (input: { threadId: string; decision: ThreadRunOutcomeDecision }) => Promise<void>;
  /** Zero-output start failure: drop the user turn and restore composer. */
  discardUnstartedTurn: (input: {
    threadId: string;
    reason: string;
    restorePrompt: string;
    attachments?: PromptImageAttachment[];
    recordedUserActivityLineId?: string;
    continuation?: boolean;
  }) => Promise<void>;
  /** User-visible notice before an ACP automatic retry. */
  notifyAcprAutoRetry?: (input: {
    threadId: string;
    attempt: number;
    maxAttempts: number;
    reason: string;
    delayMs?: number;
  }) => void;
  errorMessage: (error: unknown) => string;
  /** Explicit gap copy when session/load fails on continuation. */
  loadSessionFailedMessage: (detail: string) => string;
  /** Continuation without a stored externalSessionId after prior agent output — refuse fake resume. */
  cannotResumeWithoutSessionMessage: () => string;
  /** Whether the thread already has substantive agent/model output in activity. */
  threadHasPriorAgentOutput: (threadId: string) => boolean;
  /** Called once Antigravity's in-flight `session/prompt` opens mid-turn steering. */
  onMidTurnReady?: (threadId: string) => void;
  /** Called once an Antigravity turn finishes after emitting billed `usage.recorded` and releasing its ACP connection. */
  onAntigravityUsageTurnFinished?: (input: { accountId: string; loginGeneration?: string }) => void;
  /** Immediate quota cache eviction + refresh when a live Antigravity turn hits individual quota exhaustion. */
  onAntigravityQuotaExhausted?: (input: {
    accountId: string;
    loginGeneration?: string;
    reason: string;
  }) => Promise<void> | void;
  /** Called once a Grok ACP turn finishes so Mori can sync persisted `usage.json` and proactively refresh quota. */
  onGrokTurnFinished?: (input: {
    threadId: string;
    accountId: string;
    externalSessionId?: string;
  }) => Promise<void> | void;
  /** Proactive quota refresh when a live Grok ACP turn hits a rate-limit / usage-limit error. */
  onGrokQuotaExhausted?: (input: {
    accountId: string;
    reason: string;
  }) => Promise<void> | void;
  /** Emits context.compaction.started/completed/failed for manual Antigravity `/compact` runs. */
  onContextCompactionStatus?: (
    threadId: string,
    input: { stage: "started" | "completed" | "failed"; trigger: "manual"; detail?: string },
  ) => void;
}

function createDefaultAcpDriver(): AcpAgentDriver {
  return new AcpAgentDriver({
    idleTimeoutMs: ACP_PROCESS_IDLE_TIMEOUT_MS,
    observeStandardSubagents: process.env.ECO_EXPERIMENTAL_ACP_SUBAGENT_OBSERVATION === "1",
  });
}

let activeDriver = createDefaultAcpDriver();

const ANTIGRAVITY_NOT_FOUND = "NOT_FOUND (code 404): Requested entity was not found.";
const ANTIGRAVITY_RETRY_DELAY_MS = 15_000;
const antigravityAutoRetries = new Map<string, AbortController>();
const ACP_TURN_PROGRESS_EVENT_TYPES = new Set<string>([
  "message.delta",
  "message.final",
  "thinking.delta",
  "thinking.final",
  "tool.started",
  "tool.completed",
  "tool.failed",
  "agent.completed",
  "plan.ready",
  "todo.updated",
  "file.checkpoint",
]);

/** Test seam — swap the module-level ACP driver (pass null to restore a fresh one). */
export function setAcpAgentDriverForTests(next: AcpAgentDriver | null): void {
  activeDriver = next ?? createDefaultAcpDriver();
}

/** Max automatic retries after an unstarted Grok ACP retriable failure. */
export const MAX_ACP_AUTORETRIES = 2;

/** Total attempts allowed for one ACP run when auto-retry applies. */
export const ACP_MAX_ATTEMPTS = MAX_ACP_AUTORETRIES + 1;

/**
 * Auto-retry gate for unstarted Grok ACP retriable failures.
 *
 * Retry only when the turn produced no tools/thoughts (no side effects), the
 * failure is a transient upstream RetriableError envelope, and the run was not
 * cancelled (e.g. a user steer = cancel + resume took over). Retries reuse the
 * same long-lived process and Grok session — callers must never dispose or
 * cancel the driver here.
 */
export function resolveAcprAutoRetry(input: {
  result: RequestAttemptResult;
  attempt: number;
  maxAttempts: number;
  aborted: boolean;
}): boolean {
  if (input.aborted) {
    return false;
  }
  if (input.result.ok || input.result.aborted || input.result.incomplete) {
    return false;
  }
  if (input.result.unstarted !== true) {
    return false;
  }
  if (!isAcpProviderExhaustionMessage(input.result.reason)) {
    return false;
  }
  return input.attempt < input.maxAttempts;
}

export type AcpResumeDecision =
  | { kind: "fresh" }
  | { kind: "resume"; sessionId: string }
  | { kind: "cannot_resume" };

/**
 * Pure ACP resume policy.
 *
 * - Fresh start: not a continuation, or continuation with no binding when the thread
 *   never produced agent output (first message failed before session/new persisted).
 * - Resume: continuation with a stored externalSessionId.
 * - Cannot resume: continuation without binding but prior agent output exists — session
 *   mapping was lost; do not silently session/new and pretend resume succeeded.
 */
export function decideAcpResume(input: {
  continuation?: boolean;
  externalSessionId?: string | null;
  hasPriorAgentOutput?: boolean;
  allowFreshForHandoff?: boolean;
}): AcpResumeDecision {
  if (!input.continuation) {
    return { kind: "fresh" };
  }
  const sessionId = input.externalSessionId?.trim() ?? "";
  if (sessionId) {
    return { kind: "resume", sessionId };
  }
  if (input.allowFreshForHandoff) {
    return { kind: "fresh" };
  }
  if (input.hasPriorAgentOutput) {
    return { kind: "cannot_resume" };
  }
  return { kind: "fresh" };
}

export function isAcpLoadSessionFailure(message: string): boolean {
  return message.includes(ACP_LOAD_SESSION_UNSUPPORTED) || /session\/load/i.test(message);
}

export function toAcpThreadStartRunInput(input: {
  thread: AcpThreadStartRunInput["thread"];
  workspace: AcpThreadStartRunInput["workspace"];
  prompt: string;
  attachments?: PromptImageAttachment[];
  continuation?: boolean;
  restorePrompt?: string;
  recordedUserActivityLineId?: string;
  runtimeDispatch?: PreparedConversationCommandDispatch;
}): AcpThreadStartRunInput {
  return {
    thread: input.thread,
    workspace: input.workspace,
    prompt: input.prompt,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    ...(input.continuation ? { continuation: true } : {}),
    ...(input.restorePrompt !== undefined ? { restorePrompt: input.restorePrompt } : {}),
    ...(input.recordedUserActivityLineId
      ? { recordedUserActivityLineId: input.recordedUserActivityLineId }
      : {}),
    ...(input.runtimeDispatch ? { runtimeDispatch: input.runtimeDispatch } : {}),
  };
}

export function resolveAcpRunPrompt(input: {
  prompt: string | undefined;
  attachments?: readonly PromptImageAttachment[];
}): string {
  return typeof input.prompt === "string" ? input.prompt.trim() : "";
}

/** Resolve thread status after an ACP turn, preserving awaiting_plan when a plan is pending. */
export function resolveAcpThreadRunDecision(input: {
  mode: "agent" | "plan" | "ask";
  result: RequestAttemptResult;
  hasPendingPlan: boolean;
}): ThreadRunOutcomeDecision {
  if (input.mode === "ask") {
    return resolveAskRunOutcome(input.result);
  }
  if (input.mode === "plan") {
    return resolvePlanningRunOutcome(input.result, { hasPendingPlan: input.hasPendingPlan });
  }
  return resolveAutonomousRunOutcome(input.result, {
    hasPendingPlan: input.hasPendingPlan,
    planCaptured: input.hasPendingPlan,
  });
}

export async function startAcpThreadRun(
  input: AcpThreadStartRunInput,
  deps: AcpRuntimeOrchestrationDeps,
): Promise<void> {
  return startAcpThreadRunWithDriver(input, deps, activeDriver);
}

export async function startAcpThreadRunWithDriver(
  input: AcpThreadStartRunInput,
  deps: AcpRuntimeOrchestrationDeps,
  acpDriver: AcpAgentDriver,
): Promise<void> {
  deps.requireThreadCore(input.thread, "acp", "start an ACP run");
  const acpAgentId = resolveAcpThreadAgentId(input.thread);
  const selected = await deps.resolveThreadWorktree(input.workspace, input.thread.id);
  const cwd = selected.cwd;
  const controller = new AbortController();

  const mode = deps.resolveSessionMode(input.thread.runtimeConfig);
  if (acpAgentId === "antigravity" && mode === "ask") {
    throw new Error("Antigravity 不支持 Ask 模式。");
  }
  const previous = input.continuation ? deps.getThreadCoreSession(input.thread.id) : undefined;
  const resume = decideAcpResume(
    definedProps({
      continuation: input.continuation,
      externalSessionId: previous?.cwd === cwd ? previous.externalSessionId : undefined,
      hasPriorAgentOutput: input.continuation && !input.thread.workLocation?.contextResetPending ? deps.threadHasPriorAgentOutput(input.thread.id) : false,
      allowFreshForHandoff: Boolean(input.thread.pendingContextHandoff),
    }),
  );
  const coldStartContinuation = input.continuation && resume.kind === "fresh";
  const phase =
    mode === "ask"
      ? "ask"
      : mode === "plan"
        ? "planning"
        : coldStartContinuation || !input.continuation
          ? "execution"
          : "continuation";

  let consumeSettled = false;
  let observedTurnProgress = false;
  let antigravityRetrySessionId: string | undefined;
  const manualCompact = acpAgentId === "antigravity" && isCompactCommand(input.prompt);
  let manualCompactStarted = false;
  try {
    deps.startActiveRun(input.thread.id, {
      controller,
      worktreePlan: selected.worktreePlan,
    });
    if (resume.kind === "cannot_resume") {
      deps.markInterrupted(input.thread.id, deps.cannotResumeWithoutSessionMessage());
      return;
    }
    if (manualCompact) {
      manualCompactStarted = true;
      deps.onContextCompactionStatus?.(input.thread.id, { stage: "started", trigger: "manual" });
    }
    if (coldStartContinuation) {
      process.stderr.write(
        `[eco-acp] continue cold-start thread=${input.thread.id} reason=no_session_binding_before_first_agent_output\n`,
      );
    }
    const accountId =
      acpAgentId === "antigravity"
        ? input.thread.runtimeConfig?.antigravityAccountId ?? ""
        : input.thread.runtimeConfig?.grokAccountId ?? "";
    const [mcpResources, { prompt: resolvedPrompt, attachments }, initialAntigravityProxy, initialGrokProxy] = await Promise.all([
      deps.resolveAcpMcpResources?.({
        acpAgentId,
        threadId: input.thread.id,
        workspacePath: cwd,
        prompt: input.prompt,
      }),
      deps.resolveAcpPrompt({
        threadId: input.thread.id,
        prompt: input.prompt,
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        signal: controller.signal,
      }),
      acpAgentId === "antigravity" ? deps.resolveAntigravityProxy?.(accountId) : Promise.resolve(undefined),
      acpAgentId === "grok" ? deps.resolveAcpGrokProxy?.(input.thread.id, accountId) : Promise.resolve(undefined),
    ]);
    // Antigravity already receives browser guidance with its own Hub tool names.
    // Grok only receives the service directory and context references by default.
    const browserSkillPath = mcpResources?.browserSkillPath;
    const promptAppend = mergeEcoMcpHubPromptParts([
      mcpResources?.promptAppend,
      browserSkillPath && acpAgentId === "grok" ? buildEcoAgentBrowserPromptAppend(input.thread.id) : undefined,
      browserSkillPath ? `Mori's bundled browser skill is at ${JSON.stringify(browserSkillPath)}.` : undefined,
    ]).join("\n\n");
    // agy dispatches native slash commands from the start of the user prompt.
    const antigravitySlashCommand = acpAgentId === "antigravity" && /^\/[\w-]+(?:\s|$)/u.test(resolvedPrompt.trimStart());
    const promptForAgent = promptAppend && acpAgentId !== "antigravity" && !antigravitySlashCommand
      ? `${promptAppend}\n\n${resolvedPrompt}`
      : resolvedPrompt;
    const onCreatePlan = deps.resolveAcpCreatePlanHandler?.({
      threadId: input.thread.id,
      workspacePath: cwd,
      userPrompt: input.prompt,
    });
    const onAskQuestion = deps.resolveAcpAskQuestionHandler?.({
      threadId: input.thread.id,
      workspacePath: cwd,
    });
    const onElicitation = acpAgentId === "antigravity"
      ? deps.resolveAcpElicitationHandler?.({ threadId: input.thread.id, workspacePath: cwd })
      : undefined;
    const onRequestPermission = deps.resolveAcpPermissionHandler?.({
      threadId: input.thread.id,
      workspacePath: cwd,
      signal: controller.signal,
    });
    const { prepareAntigravity, resolveAntigravityProxy, resolveAcpGrokProxy, hasPriorAgyAlias } = deps;
    const observationThreadId = input.thread.id;
    let cachedInitialAntigravityProxy = initialAntigravityProxy;
    let cachedInitialGrokProxy = initialGrokProxy;
    let usedInitialProxy = false;
    const runOnce = async (retrySessionId?: string, observedRunId?: string): Promise<RequestAttemptResult> => {
      const antigravityProxy =
        acpAgentId === "antigravity"
          ? !usedInitialProxy
            ? cachedInitialAntigravityProxy
            : await resolveAntigravityProxy?.(accountId)
          : undefined;
      const proxyEnv = antigravityProxy?.env;
      const grokProxy =
        acpAgentId === "grok"
          ? !usedInitialProxy
            ? cachedInitialGrokProxy
            : await resolveAcpGrokProxy?.(input.thread.id, accountId)
          : undefined;
      usedInitialProxy = true;
      cachedInitialAntigravityProxy = undefined;
      cachedInitialGrokProxy = undefined;
      const model = acpAgentId === "antigravity"
        ? input.thread.runtimeConfig?.antigravityModelId
        : input.thread.runtimeConfig?.grokModelId;
      const thinkingLevel = acpAgentId === "antigravity" ? input.thread.runtimeConfig?.antigravityThinkingLevel : undefined;
      const resumeSessionId = retrySessionId ?? (resume.kind === "resume" ? resume.sessionId : undefined);
      if (retrySessionId && controller.signal.aborted) {
        return { ok: false, aborted: true, reason: resolveAbortReason(controller.signal.reason) };
      }
      const skillKeys = Object.entries(input.thread.runtimeConfig?.skillsEnabled ?? {})
        .filter(([key, enabled]) => enabled && key.startsWith("agy:"))
        .map(([key]) => key).sort();
      const rawEvents = acpDriver.run({
        threadId: input.thread.id,
        prompt: retrySessionId
          ? "Continue the interrupted request from where you left off. Preserve completed work and continue with the remaining steps."
          : promptForAgent,
        workspacePath: cwd,
        signal: controller.signal,
        acpAgentId,
        ...(accountId ? { accountId } : {}),
        ...(acpAgentId === "antigravity" && input.thread.runtimeConfig?.antigravityLoginGeneration
          ? { loginGeneration: input.thread.runtimeConfig.antigravityLoginGeneration }
          : {}),
        sessionMode: mode,
        userPromptForPlan: input.prompt,
        ...(observedRunId && deps.recordObservedChildActivity ? {
          childObservation: {
            runId: observedRunId, publish: deps.recordObservedChildActivity,
            ...(hasPriorAgyAlias && { hasPriorAgyAlias: (agentId: string) => hasPriorAgyAlias(observationThreadId, agentId) }),
          },
        } : {}),
        resolvePlanContinuePrompt: () => deps.resolveAcpPlanContinuePrompt?.({ threadId: input.thread.id }),
        ...(model ? { model } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
        ...(acpAgentId === "antigravity" && prepareAntigravity && proxyEnv
          ? {
              env: proxyEnv,
              antigravitySkillKeys: skillKeys,
              prepareAntigravity: () => prepareAntigravity(accountId, proxyEnv,
                input.thread.runtimeConfig?.antigravityLoginGeneration, { threadId: input.thread.id, keys: skillKeys }),
            }
          : {}),
        ...(antigravityProxy?.endpoint ? { proxyEndpoint: antigravityProxy.endpoint } : {}),
        ...(grokProxy
          ? {
              env: grokProxy.env,
              ...(grokProxy.endpoint ? { proxyEndpoint: grokProxy.endpoint } : {}),
            }
          : {}),
        ...(resumeSessionId ? { resumeSessionId } : {}),
        ...(!retrySessionId && attachments?.length ? { attachments } : {}),
        mcpServers: mcpResources?.mcpServers ?? [],
        ...(acpAgentId === "antigravity" && promptAppend ? { systemPromptAppend: promptAppend } : {}),
        ...(onCreatePlan ? { onCreatePlan } : {}),
        ...(onAskQuestion ? { onAskQuestion } : {}),
        ...(onElicitation ? { onElicitation } : {}),
        ...(onRequestPermission ? { onRequestPermission } : {}),
        ...(deps.onMidTurnReady ? { onMidTurnReady: () => deps.onMidTurnReady?.(input.thread.id) } : {}),
      } as Parameters<AcpAgentDriver["run"]>[0]);
      let observedAntigravityUsage = false;
      const trackedEvents = (async function* () {
        for await (const event of rawEvents) {
          if (ACP_TURN_PROGRESS_EVENT_TYPES.has(event.type)) {
            observedTurnProgress = true;
          }
          if (acpAgentId === "antigravity" && event.type === "usage.recorded") {
            observedAntigravityUsage = true;
          }
          yield event;
        }
      })();
      const attemptResult = await deps.consumeEvents({
        events: trackedEvents,
        threadId: input.thread.id,
        worktreePath: cwd,
        signal: controller.signal,
      });
      if (observedAntigravityUsage && accountId) {
        const loginGeneration = input.thread.runtimeConfig?.antigravityLoginGeneration;
        deps.onAntigravityUsageTurnFinished?.({
          accountId,
          ...(loginGeneration ? { loginGeneration } : {}),
        });
      }
      if (acpAgentId === "grok" && accountId && (observedTurnProgress || attemptResult.ok)) {
        const session = deps.getThreadCoreSession(input.thread.id);
        const externalSessionId =
          session?.coreKind === "acp" && session.externalSessionId.trim()
            ? session.externalSessionId.trim()
            : undefined;
        deps.onGrokTurnFinished?.({
          threadId: input.thread.id,
          accountId,
          ...(externalSessionId ? { externalSessionId } : {}),
        });
      }
      return attemptResult;
    };

    let result: RequestAttemptResult;
    let attemptsUsed = 0;
    for (;;) {
      attemptsUsed += 1;
      result = await deps.runThreadRequestOnce(
        input.thread.id,
        phase,
        controller.signal,
        (context) => runOnce(antigravityRetrySessionId, context?.runAttemptId),
        attemptsUsed - 1,
        attemptsUsed === 1 ? input.runtimeDispatch : undefined,
      );
      if (result.ok || antigravityRetrySessionId) {
        break;
      }
      if (
        acpAgentId === "antigravity" &&
        !controller.signal.aborted &&
        !result.aborted &&
        !result.incomplete &&
        (result.reason.trim() === ANTIGRAVITY_NOT_FOUND || isAntigravityNetworkIssueError(result.reason))
      ) {
        const session = deps.getThreadCoreSession(input.thread.id);
        if (session?.coreKind !== "acp" || session.cwd !== cwd || !session.externalSessionId.trim()) {
          break;
        }
        // Keep the original turn and its tool effects. Resume through a new
        // prompt in the same native session, using a fresh run attempt.
        antigravityRetrySessionId = session.externalSessionId;
        consumeSettled = true;
        antigravityAutoRetries.set(input.thread.id, controller);
        deps.notifyAcprAutoRetry?.({
          threadId: input.thread.id,
          attempt: 1,
          maxAttempts: 2,
          reason: result.reason,
          delayMs: ANTIGRAVITY_RETRY_DELAY_MS,
        });
        try {
          await delay(ANTIGRAVITY_RETRY_DELAY_MS, undefined, { signal: controller.signal });
        } catch (error) {
          if (!controller.signal.aborted) throw error;
        }
        if (controller.signal.aborted) {
          result = { ok: false, aborted: true, reason: resolveAbortReason(controller.signal.reason) };
          break;
        }
        continue;
      }
      if (input.runtimeDispatch) {
        break;
      }
      if (
        !resolveAcprAutoRetry({
          result,
          attempt: attemptsUsed,
          maxAttempts: ACP_MAX_ATTEMPTS,
          aborted: controller.signal.aborted,
        })
      ) {
        break;
      }
      deps.notifyAcprAutoRetry?.({
        threadId: input.thread.id,
        attempt: attemptsUsed,
        maxAttempts: ACP_MAX_ATTEMPTS,
        reason: result.reason,
      });
      // A steer/cancel landing in the retry gap hands control to the new run.
      if (controller.signal.aborted) {
        break;
      }
    }
    consumeSettled = true;
    if (
      acpAgentId === "antigravity" &&
      !result.ok &&
      !isRequestAttemptAborted(result) &&
      isAntigravityIndividualQuotaError(result.reason)
    ) {
      if (accountId) {
        await deps.onAntigravityQuotaExhausted?.({
          accountId,
          ...(input.thread.runtimeConfig?.antigravityLoginGeneration
            ? { loginGeneration: input.thread.runtimeConfig.antigravityLoginGeneration }
            : {}),
          reason: result.reason,
        });
      }
      if (manualCompactStarted) {
        deps.onContextCompactionStatus?.(input.thread.id, {
          stage: "failed",
          trigger: "manual",
          detail: result.reason,
        });
      }
      deps.updateThread(input.thread.id, { status: "failed", message: result.reason });
      return;
    }
    if (
      acpAgentId === "grok" &&
      !result.ok &&
      !isRequestAttemptAborted(result) &&
      isGrokQuotaExhaustedError(result.reason)
    ) {
      if (accountId) {
        await deps.onGrokQuotaExhausted?.({ accountId, reason: result.reason });
      }
    }
    const hasPendingPlan = deps.hasStoredPendingPlan(input.thread.id);
    const decision = resolveAcpThreadRunDecision({ mode, result, hasPendingPlan });
    if (manualCompactStarted) {
      if (result.ok) {
        deps.onContextCompactionStatus?.(input.thread.id, { stage: "completed", trigger: "manual" });
      } else {
        deps.onContextCompactionStatus?.(input.thread.id, {
          stage: "failed",
          trigger: "manual",
          detail: result.reason,
        });
      }
    }
    if (decision.kind === "awaiting_plan") {
      // Disconnect fallback only: run already ended while create_plan was still pending.
      // Happy path keeps the RPC parked inside driver.run until the user decides.
      deps.releasePlanBridgeKeepPending(
        input.thread.id,
        "acp disconnect fallback: plan awaits Mori approval via continuation",
      );
    }
    if (decision.kind === "unstarted") {
      const reason = isAcpLoadSessionFailure(decision.reason)
        ? deps.loadSessionFailedMessage(decision.reason)
        : decision.reason;
      if (input.runtimeDispatch || antigravityRetrySessionId) {
        deps.markInterrupted(input.thread.id, reason);
        return;
      }
      await deps.discardUnstartedTurn({
        threadId: input.thread.id,
        reason,
        restorePrompt: input.restorePrompt ?? input.prompt,
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.recordedUserActivityLineId
          ? { recordedUserActivityLineId: input.recordedUserActivityLineId }
          : {}),
        ...(input.continuation ? { continuation: true } : {}),
      });
      return;
    }
    if (decision.kind === "failed" || decision.kind === "incomplete") {
      const reason = decision.reason;
      deps.markInterrupted(
        input.thread.id,
        isAcpLoadSessionFailure(reason) ? deps.loadSessionFailedMessage(reason) : reason,
      );
      return;
    }
    await deps.applyRunDecision({
      threadId: input.thread.id,
      decision,
    });
  } catch (error) {
    const hasPendingPlan = deps.hasStoredPendingPlan(input.thread.id);
    if (hasPendingPlan) {
      deps.releasePlanBridgeKeepPending(
        input.thread.id,
        "acp disconnect fallback: run threw while plan awaits Mori approval",
      );
      await deps.applyRunDecision({
        threadId: input.thread.id,
        decision: { kind: "awaiting_plan", message: "" },
      });
      return;
    }
    const message = deps.errorMessage(error);
    const reason = isAcpLoadSessionFailure(message) ? deps.loadSessionFailedMessage(message) : message;
    if (manualCompactStarted) {
      deps.onContextCompactionStatus?.(input.thread.id, {
        stage: "failed",
        trigger: "manual",
        detail: reason,
      });
    }
    if (consumeSettled || observedTurnProgress || input.runtimeDispatch || antigravityRetrySessionId) {
      deps.markInterrupted(input.thread.id, reason);
      return;
    }
    await deps.discardUnstartedTurn({
      threadId: input.thread.id,
      reason,
      restorePrompt: input.restorePrompt ?? input.prompt,
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      ...(input.recordedUserActivityLineId
        ? { recordedUserActivityLineId: input.recordedUserActivityLineId }
        : {}),
      ...(input.continuation ? { continuation: true } : {}),
    });
  } finally {
    if (antigravityAutoRetries.get(input.thread.id) === controller) {
      antigravityAutoRetries.delete(input.thread.id);
    }
    await deps.finalizeCleanup(input.thread.id);
  }
}

/** Observe the old session before cancelling local waiters. The callback is never inferred from idle state. */
export function observeAcpStopReceipt(threadId:string,confirmed:(reference:string)=>void):boolean {
  return activeDriver.observeStopReceipt(threadId,confirmed);
}
export function cancelAcpThread(threadId: string): void {
  antigravityAutoRetries.get(threadId)?.abort("cancelled by user");
  activeDriver.cancel(threadId);
}

/** Live synthetic IDs only; ACP session IDs never cross the renderer boundary. */
export function listCancellableAcpSubagents(threadId: string): string[] {
  return activeDriver.listCancellableObservedSubagents(threadId);
}

export function currentAcpConnectionClaimsAgyAlias(threadId: string, sessionId: string): boolean {
  return activeDriver.claimsObservedAgyAlias(threadId, sessionId);
}

export function listLiveAcpObservedChildren(threadId: string): string[] {
  return activeDriver.listLiveObservedChildren(threadId);
}

export function cancelAcpObservedSubagent(threadId: string, agentId: string): Promise<boolean> {
  return activeDriver.cancelObservedSubagent(threadId, agentId);
}

/** Whether the thread has an in-flight ACP prompt or a pending Antigravity retry. */
export function acpThreadHasInFlightTurn(threadId: string): boolean {
  return antigravityAutoRetries.has(threadId) || activeDriver.hasInFlightTurn(threadId);
}

/** True while an Antigravity ACP thread has an in-flight turn accepting mid-turn steering. */
export function isAntigravityAcpMidTurnAccepting(threadId: string): boolean {
  return activeDriver.isMidTurnAccepting(threadId);
}

/** Inject mid-turn user input into a live Antigravity ACP turn via concurrent `session/prompt`. */
export function steerAntigravityAcpMidTurn(
  threadId: string,
  prompt: string,
  attachments?: AcpRuntimePrompt["attachments"],
): Promise<AcpMidTurnSteerResult> {
  return activeDriver.steer(threadId, prompt, attachments ? { attachments } : undefined);
}

/** Tear down the long-lived ACP process for a thread (delete thread / fingerprint miss). */
export function disposeAcpThread(threadId: string): void {
  antigravityAutoRetries.get(threadId)?.abort("ACP session disposed");
  activeDriver.dispose(threadId);
}

/** Snapshot all live ACP child processes currently owned by the desktop. */
export function getAcpRuntimeProcesses(): AcpDriverProcessSnapshot[] {
  return activeDriver.listProcesses();
}

/** Stop an idle tracked ACP process by OS PID. */
export function stopAcpRuntimeProcess(pid: number): void {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error("Invalid ACP process PID.");
  }
  const outcome = activeDriver.stopProcess(pid);
  if (outcome === "not_found") {
    throw new Error("ACP 进程已退出或不属于 Mori。");
  }
  if (outcome === "busy") {
    throw new Error("该进程仍在使用中，请等待任务或请求结束后再退出。");
  }
}

/** Dispose idle ACP processes bound to an account and mark busy ones to retire once idle. */
export function invalidateAcpAccountProcesses(acpAgentId: AcpAgentId, accountId: string): number {
  return activeDriver.invalidateAccount(acpAgentId, accountId);
}

/**
 * Query Antigravity `/usage` on an already-warm idle ACP >= 1.5.31 session for the given
 * account + login generation. Returns `undefined` when no eligible idle connection exists.
 */
export function queryAntigravityUsageViaActiveAcp(
  accountId: string,
  loginGeneration?: string,
  timeoutMs?: number,
): Promise<string | undefined> {
  return activeDriver.queryAntigravityUsage({
    accountId,
    ...(loginGeneration ? { loginGeneration } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
}

/** Reap ACP connections that have been idle longer than the configured idle timeout. */
export function reapIdleAcpRuntimes(now = Date.now()): number {
  return activeDriver.reapIdle(now);
}

/**
 * App quit: dispose every Eco-tracked ACP connection and kill leftover managed trees.
 * Does not scan/kill other apps' Grok ACP processes.
 */
export function stopAllAcpRuntimes(): void {
  for (const controller of antigravityAutoRetries.values()) {
    controller.abort("ACP runtimes stopped");
  }
  activeDriver.disposeAll();
  killTrackedGrokAcpProcesses();
}
