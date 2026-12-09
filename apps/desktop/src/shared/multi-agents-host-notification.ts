import type { MultiAgentsTaskStatus } from "./multi-agents";

export interface MultiAgentsHostNotificationTask {
  id: string;
  status: MultiAgentsTaskStatus;
  result?: string;
  error?: string;
  threadId?: string;
}

export type MultiAgentsHostNotificationDisplay =
  | {
      kind: "results";
      runId: string;
      tasks: MultiAgentsHostNotificationTask[];
    }
  | {
      kind: "resumed";
      runId: string;
    };

const VALID_TASK_STATUSES = new Set<MultiAgentsTaskStatus>([
  "queued",
  "running",
  "succeeded",
  "failed",
  "blocked",
  "cancelled",
]);

const ALLOWED_TASK_KEYS = new Set(["id", "status", "result", "error", "threadId"]);

function parseTaskSummary(value: unknown): MultiAgentsHostNotificationTask | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_TASK_KEYS.has(key)) return undefined;
  }
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const status = record.status;
  if (!id || typeof status !== "string" || !VALID_TASK_STATUSES.has(status as MultiAgentsTaskStatus)) {
    return undefined;
  }
  if (record.result !== undefined && typeof record.result !== "string") return undefined;
  if (record.error !== undefined && typeof record.error !== "string") return undefined;
  if (record.threadId !== undefined && typeof record.threadId !== "string") return undefined;
  return {
    id,
    status: status as MultiAgentsTaskStatus,
    ...(record.result !== undefined ? { result: record.result } : {}),
    ...(record.error !== undefined ? { error: record.error } : {}),
    ...(record.threadId !== undefined ? { threadId: record.threadId } : {}),
  };
}

/**
 * Recognize complete host-injected Multi-Agents notification envelopes sent to the main thread
 * by MultiAgentsService (member execution completion and user-triggered resume).
 * The original message remains untouched for model delivery, copying and history.
 */
export function parseMultiAgentsHostNotification(text: string): MultiAgentsHostNotificationDisplay | undefined {
  const normalized = text.trim().replaceAll("\r\n", "\n");
  if (!normalized) return undefined;

  const resultsMatch =
    /^Multi-Agents ([^\n]+) 的成员执行已结束，尚未验收。\n(\[[^\n]*\])\n请检查结果，失败时返工；成功时整合、实际验收，再调用 multi_agents_accept。$/.exec(
      normalized,
    );
  if (resultsMatch) {
    const rawRunId = resultsMatch[1]?.trim();
    const tasksJson = resultsMatch[2];
    if (!rawRunId || !tasksJson) return undefined;
    try {
      const parsed: unknown = JSON.parse(tasksJson);
      if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
      const tasks: MultiAgentsHostNotificationTask[] = [];
      for (const item of parsed) {
        const task = parseTaskSummary(item);
        if (!task) return undefined;
        tasks.push(task);
      }
      return { kind: "results", runId: rawRunId, tasks };
    } catch {
      return undefined;
    }
  }

  const resumedMatch =
    /^Multi-Agents ([^\n]+) 已由用户恢复。请调用 multi_agents_status 检查状态并继续调度或验收。$/.exec(
      normalized,
    );
  if (resumedMatch) {
    const rawRunId = resumedMatch[1]?.trim();
    if (!rawRunId) return undefined;
    return { kind: "resumed", runId: rawRunId };
  }

  return undefined;
}
