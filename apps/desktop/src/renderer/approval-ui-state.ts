import type { BashApprovalRequest } from "../shared/ipc";

const PER_ITEM_BASH_APPROVAL_CLEARING_EVENT_TYPES = new Set([
  "bash_approval.approved",
  "bash_approval.rejected",
  "bash_approval.denied",
  "bash_approval.resolved",
]);

const BASH_APPROVAL_CLEARING_EVENT_TYPES = new Set([
  ...PER_ITEM_BASH_APPROVAL_CLEARING_EVENT_TYPES,
  "plan_approval.denied",
  "thread.completed",
  "thread.failed",
  "thread.idle",
  "thread.stopped",
]);

export type PendingBashApprovalsByThread = Record<string, BashApprovalRequest[]>;

export function shouldClearPendingBashApproval(eventType: string): boolean {
  return BASH_APPROVAL_CLEARING_EVENT_TYPES.has(eventType);
}

/**
 * True when an approval clearing event resolves a single `toolUseId` rather than
 * tearing down the entire thread's pending approval queue.
 */
export function isPerItemBashApprovalClearingEvent(eventType: string): boolean {
  return PER_ITEM_BASH_APPROVAL_CLEARING_EVENT_TYPES.has(eventType);
}

export function shouldClearPendingPlanApproval(eventType: string): boolean {
  return eventType === "plan_approval.approved" || eventType === "plan_approval.denied";
}

/**
 * Enqueue a pending bash approval for a thread without clobbering the currently
 * displayed front item when concurrent subagent/tool approvals arrive together.
 */
export function enqueuePendingBashApproval(
  current: PendingBashApprovalsByThread,
  threadId: string,
  approval: BashApprovalRequest,
): PendingBashApprovalsByThread {
  const existing = current[threadId] ?? [];
  const index = existing.findIndex((item) => item.toolUseId === approval.toolUseId);
  const nextQueue =
    index >= 0
      ? existing.map((item, i) => (i === index ? approval : item))
      : [...existing, approval];
  return { ...current, [threadId]: nextQueue };
}

export function replacePendingBashApprovals(
  current: PendingBashApprovalsByThread,
  threadId: string,
  approvals: readonly BashApprovalRequest[],
): PendingBashApprovalsByThread {
  const seen = new Set<string>();
  const deduped: BashApprovalRequest[] = [];
  for (const approval of approvals) {
    if (seen.has(approval.toolUseId)) {
      continue;
    }
    seen.add(approval.toolUseId);
    deduped.push(approval);
  }
  if (deduped.length === 0) {
    if (!(threadId in current)) {
      return current;
    }
    const next = { ...current };
    delete next[threadId];
    return next;
  }
  return { ...current, [threadId]: deduped };
}

export function removePendingBashApproval(
  current: PendingBashApprovalsByThread,
  threadId: string,
  toolUseId?: string,
): PendingBashApprovalsByThread {
  const existing = current[threadId];
  if (!existing || existing.length === 0) {
    return current;
  }
  if (!toolUseId) {
    const next = { ...current };
    delete next[threadId];
    return next;
  }
  const remaining = existing.filter((item) => item.toolUseId !== toolUseId);
  if (remaining.length === existing.length) {
    return current;
  }
  if (remaining.length === 0) {
    const next = { ...current };
    delete next[threadId];
    return next;
  }
  return { ...current, [threadId]: remaining };
}

export function activePendingBashApproval(
  current: PendingBashApprovalsByThread,
  threadId: string,
): BashApprovalRequest | undefined {
  return current[threadId]?.[0];
}

export function pendingBashApprovalCount(
  current: PendingBashApprovalsByThread,
  threadId: string,
): number {
  return current[threadId]?.length ?? 0;
}

export function activePendingBashApprovalsMap(
  current: PendingBashApprovalsByThread,
): Record<string, BashApprovalRequest> {
  const active: Record<string, BashApprovalRequest> = {};
  for (const [threadId, queue] of Object.entries(current)) {
    const first = queue[0];
    if (first) {
      active[threadId] = first;
    }
  }
  return active;
}

/**
 * Cross-device race: PC already resolved the parked card, mobile/desktop still shows it.
 * Treat "not found" as discardable so the UI can drop the stale approval.
 */
export function isStalePendingBashApprovalError(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) {
    return false;
  }
  return (
    trimmed === "No pending Bash approval for this tool use." ||
    trimmed === "No pending approval request was found." ||
    trimmed === "找不到待处理的审批请求。" ||
    trimmed.includes("No pending Bash approval") ||
    trimmed.includes("pendingApprovalNotFound")
  );
}
