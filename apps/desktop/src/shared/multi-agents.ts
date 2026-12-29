import type { RecommendedAccountPolicy } from "./recommended-accounts";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { ModelRef } from "./agent-orchestration";
import type { ThreadPendingPlan, ThreadSummary } from "./ipc";
import type { ThreadRuntimeConfig } from "./thread-runtime-config";

export interface MultiAgentsMember {
  id: string;
  name: string;
  responsibility: string;
  coreKind: CoreKind;
  /** Present for automatic selection. The concrete harness is resolved per spawn. */
  recommendedAccounts?: RecommendedAccountPolicy;
  runtimeConfig: ThreadRuntimeConfig;
}

export interface MultiAgentsConfig {
  id: string;
  name: string;
  mode: "sessions" | "subagents";
  members: MultiAgentsMember[];
  agentKeys: string[];
  maxConcurrency: number;
}

export interface MultiAgentsTaskInput {
  id: string;
  memberId: string;
  title: string;
  instructions: string;
  scope: string[];
  dependsOn: string[];
  acceptance: string;
}

export type MultiAgentsTaskStatus = "queued" | "running" | "succeeded" | "failed" | "blocked" | "cancelled";
export type MultiAgentsTaskBusyState = "running" | "awaiting_user" | "idle";
export type MultiAgentsTaskDisplayStatus = MultiAgentsRun["status"] | MultiAgentsTaskStatus | "awaiting_plan";
export interface MultiAgentsResult {
  /** Immutable observation of one attempt for one target revision; never a business decision. */
  key: string;
  attemptKey: string;
  specRevision: number;
  outcome: string;
  content: string;
  observedAt: string;
  memberThreadId?:string;
  nativeOutput?:{messageId:string;turnId:string};
  quotaExhausted?:boolean;
  review: "pending" | "accepted" | "changes_requested";
  decision?: string;
  wake: "pending" | "deferred" | "accepted" | "consumed" | "unknown";
  wakeAttempts: number;
  retryAfterMs?: number;
  held?: boolean;
  detail?: string;
  busMessageId?: string;
}
export interface MultiAgentsTask extends MultiAgentsTaskInput {
  specRevision?: number;
  revisions?: Array<{revision:number; actionKey:string; objective:string; state:"pending"|"deferred"|"accepted"|"consumed"|"unknown";
    busMessageId?:string; detail?:string; consumedByAttempt?:string; attempts?:number; retryAfterMs?:number; held?:boolean}>;
  attemptSpecRevision?: number;
  executionState?: "running" | "completed" | "failed" | "blocked" | "cancelled" | "unknown";
  results?: MultiAgentsResult[];
  status: MultiAgentsTaskStatus;
  attempt: number;
  dispatchedAt?: number;
  attemptStartedAt?: number;
  threadId?: string;
  runtimeAttemptId?: string;
  /** Runtime-derived fields attached by formatRunStatus() / snapshot(), not persisted in SQLite. */
  conversationId?: string;
  busyState?: MultiAgentsTaskBusyState;
  worktreePath?: string;
  branchName?: string;
  targetBranch?: string;
  /** Attempt key for which the main agent explicitly set this task's status (host sync must not overwrite it). */
  agentStatusAttempt?: string;
  notifiedTerminalKey?: string;
  model?: Pick<ModelRef, "providerId" | "modelId" | "accountId">;
  baseCommit?: string;
  resultCommit?: string;
  result?: string;
  error?: string;
  reported?: boolean;
  reportAttemptId?: string;
  integratedCommit?: string;
  integrationError?: string;
  integrationResolution?: { review: string; workspaceCommit: string };
  history?: {
    attempt: number;
    status: MultiAgentsTaskStatus;
    result?: string;
    error?: string;
    baseCommit?: string;
    resultCommit?: string;
    integratedCommit?: string;
  }[];
}

export interface MultiAgentsRun {
  id: string;
  sourceThreadId: string;
  config: MultiAgentsConfig;
  plan?: ThreadPendingPlan;
  /** Agent-mode request selected through an explicit @Multi-Agents reference. */
  request?: string;
  additionalMessage: string;
  status: "planning" | "running" | "awaiting_review" | "completed" | "paused" | "stopping" | "cancelled" | "interrupted";
  tasks: MultiAgentsTask[];
  baselineCommit?: string;
  workspacePath: string;
  review?: string;
  message?: string;
  revision: number;
  notifiedRevision: number;
  pendingNotification?: { id: string; text: string };
  stop?: {
    includeSource: boolean;
    requestsIssued: boolean;
    /** Persisted before sending stop. No acknowledgment is inferred from a dropped runtime. */
    targets?: {threadId:string; attemptId?:string; state:"requested"|"confirmed"|"unknown"; evidence?:string}[];
    failures: { threadId: string; message: string }[];
  };
  createdAt: string;
}

export interface MultiAgentsSnapshot {
  configs: MultiAgentsConfig[];
  runs: MultiAgentsRun[];
  groups?: { source: ThreadSummary; children: ThreadSummary[] }[];
}

export const MULTI_AGENTS_CHANGED = "thread.multi_agents_updated";

export const MULTI_AGENTS_STATUS_LABELS: Record<MultiAgentsTaskDisplayStatus, string> = {
  planning: "待拆分",
  running: "执行中",
  awaiting_review: "待主代理验收",
  awaiting_plan: "等待审批",
  completed: "已验收",
  paused: "已暂停",
  stopping: "停止中",
  cancelled: "已停止",
  interrupted: "已中断",
  queued: "等待依赖 / 调度",
  succeeded: "执行完成，待验收",
  failed: "失败",
  blocked: "阻塞",
};

export function isMultiAgentsMemberThread(
  runs: readonly Pick<MultiAgentsRun, "sourceThreadId" | "tasks">[],
  threadId: string,
): boolean {
  if (!threadId) return false;
  return runs.some(
    (run) =>
      run.sourceThreadId !== threadId &&
      run.tasks.some((task) => task.threadId === threadId),
  );
}

export function collectMultiAgentsMemberThreadIds(
  runs: readonly Pick<MultiAgentsRun, "sourceThreadId" | "tasks">[],
): Set<string> {
  const ids = new Set<string>();
  for (const run of runs) {
    for (const task of run.tasks) {
      if (task.threadId && task.threadId !== run.sourceThreadId) {
        ids.add(task.threadId);
      }
    }
  }
  return ids;
}

export function resolveMultiAgentsTaskDisplayStatus(
  runStatus: MultiAgentsRun["status"],
  taskStatus: MultiAgentsTaskStatus,
  busyState?: MultiAgentsTaskBusyState,
): MultiAgentsTaskDisplayStatus {
  if (taskStatus === "running" && busyState === "awaiting_user") return "awaiting_plan";
  return runStatus === "completed" && taskStatus === "succeeded" ? "completed" : taskStatus;
}

export function summarizeMultiAgentsTasks(run: Pick<MultiAgentsRun, "status" | "tasks">): {
  completed: number;
  total: number;
  cancelled: number;
  needsAttention: boolean;
} {
  const activeTasks = run.tasks.filter((task) => task.status !== "cancelled");
  const effectiveTasks = activeTasks.length > 0 ? activeTasks : run.tasks;
  const completed = effectiveTasks.filter((task) => task.status === "succeeded").length;
  const cancelled = run.tasks.length - activeTasks.length;
  const needsAttention =
    run.status !== "completed" &&
    run.status !== "cancelled" &&
    activeTasks.some(
      (task) => task.status === "failed" || task.status === "blocked" || Boolean(task.error),
    );
  return {
    completed,
    total: effectiveTasks.length,
    cancelled,
    needsAttention,
  };
}
