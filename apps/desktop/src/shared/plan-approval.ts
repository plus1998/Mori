import type { PlanExecutionTarget } from "@eco/runtime/forced-plan-delegation";
import type { ThreadApprovePlanRequest, ThreadRuntimeConfigInput } from "./ipc";
import { isThreadRuntimeConfig } from "./thread-runtime-config";

export type { PlanExecutionTarget };

/**
 * Require non-empty Multi-Agents execution context when a plan is approved with
 * `executionTarget.kind === "multi_agents"`. Never silently fall back to main-agent
 * execution if the prepared collaboration prompt is missing.
 */
export function requireApprovedPlanMultiAgentsContext(
  executionTarget: PlanExecutionTarget | undefined,
  multiAgentsPrompt: string | undefined,
): string | undefined {
  if (executionTarget?.kind !== "multi_agents") {
    return undefined;
  }
  const trimmed = multiAgentsPrompt?.trim() ?? "";
  if (!trimmed) {
    throw new Error("Multi-Agents 协作指令未生成，已中止计划执行。");
  }
  return trimmed;
}

/**
 * Append host-generated execution context (such as an active Multi-Agents team roster
 * for a resumed Codex turn) onto an already-resolved main prompt.
 *
 * Appending after reference/WeChat/skill resolution prevents plan body text from being
 * misinterpreted as user composer tokens or external tool authorization, while ensuring
 * Codex receives the instructions in `turn/start` input (working around openai/codex#19045
 * where `thread/resume` ignores updated `developerInstructions` on the resumed turn).
 */
export function appendApprovedPlanExecutionContext(
  resolvedPrompt: string,
  executionContext: string | undefined,
): string {
  const context = executionContext?.trim() ?? "";
  if (!context) {
    return resolvedPrompt;
  }
  const base = resolvedPrompt.trimEnd();
  return base ? `${base}\n\n${context}` : context;
}

function parsePlanExecutionTarget(raw: unknown): PlanExecutionTarget | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "object") {
    throw new Error("Invalid plan execution target.");
  }
  const record = raw as Record<string, unknown>;
  const kind = typeof record.kind === "string" ? record.kind.trim() : "";
  if (!kind) {
    return undefined;
  }
  if (kind === "main") {
    return { kind: "main" };
  }
  if (kind === "multi_agents") {
    const configId = typeof record.configId === "string" ? record.configId.trim() : "";
    if (!configId) throw new Error("请选择 Multi-Agents 配置。");
    return { kind, configId, ...(typeof record.additionalMessage === "string" ? { additionalMessage: record.additionalMessage } : {}) };
  }
  if (kind === "subagent") {
    const agentKey = typeof record.agentKey === "string" ? record.agentKey.trim() : "";
    if (!agentKey) {
      throw new Error("选择子代理执行计划时必须提供 agentKey。");
    }
    const additionalMessage =
      typeof record.additionalMessage === "string" ? record.additionalMessage : undefined;
    return {
      kind: "subagent",
      agentKey,
      ...(additionalMessage !== undefined ? { additionalMessage } : {}),
    };
  }
  throw new Error("未知的计划执行目标。");
}

export function parseThreadApprovePlanPayload(payload: unknown): ThreadApprovePlanRequest {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid plan approval command envelope.");
  }

  const record = payload as Record<string, unknown>;
  const principalId = typeof record.principalId === "string" ? record.principalId.trim() : "";
  const clientCommandId =
    typeof record.clientCommandId === "string" ? record.clientCommandId.trim() : "";
  const threadId = typeof record.threadId === "string" ? record.threadId.trim() : "";
  const expectedHistoryRevision = record.expectedHistoryRevision;
  if (
    !principalId ||
    !clientCommandId ||
    !threadId ||
    !Number.isInteger(expectedHistoryRevision) ||
    (expectedHistoryRevision as number) < 0
  ) {
    throw new Error("Invalid plan approval command envelope.");
  }
  const runtimeConfig = isThreadRuntimeConfig(record.runtimeConfig)
    ? (record.runtimeConfig as ThreadRuntimeConfigInput)
    : undefined;
  const executionTarget = parsePlanExecutionTarget(record.executionTarget);

  return {
    principalId,
    clientCommandId,
    threadId,
    expectedHistoryRevision: expectedHistoryRevision as number,
    ...(typeof record.plan === "string" ? { plan: record.plan } : {}),
    ...(typeof record.analysis === "string" ? { analysis: record.analysis } : {}),
    ...(runtimeConfig ? { runtimeConfig } : {}),
    ...(executionTarget ? { executionTarget } : {}),
  };
}

export function parseThreadDismissPlanPayload(payload: unknown): import("./ipc").ThreadDismissPlanRequest {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid plan dismissal command envelope.");
  }
  const record = payload as Record<string, unknown>;
  const principalId = typeof record.principalId === "string" ? record.principalId.trim() : "";
  const clientCommandId =
    typeof record.clientCommandId === "string" ? record.clientCommandId.trim() : "";
  const threadId = typeof record.threadId === "string" ? record.threadId.trim() : "";
  const expectedHistoryRevision = record.expectedHistoryRevision;
  if (
    !principalId ||
    !clientCommandId ||
    !threadId ||
    !Number.isInteger(expectedHistoryRevision) ||
    (expectedHistoryRevision as number) < 0
  ) {
    throw new Error("Invalid plan dismissal command envelope.");
  }
  return {
    principalId,
    clientCommandId,
    threadId,
    expectedHistoryRevision: expectedHistoryRevision as number,
  };
}
