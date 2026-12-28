import type { ThreadFollowUpPriority, ThreadPendingFollowUp, ThreadStatus } from "../shared/ipc";
import {
  formatCodexAsyncQuestionReplySummary,
  parseCodexAsyncQuestionReplyText,
} from "../shared/codex-async-questions";
import { parseMultiAgentsHostNotification } from "../shared/multi-agents-host-notification";
import { parseSessionMessageEnvelope, type ParsedSessionMessageEnvelope } from "../shared/session-messaging";
import { formatMergedFollowUpSummary, parseMergedFollowUpEnvelope } from "../shared/thread-follow-up-merge";
import { i18n } from "./i18n";

export function isLiveFollowUpThreadStatus(status?: ThreadStatus): boolean {
  return status === "running" || status === "queued";
}

/** Composer should enqueue while live, compacting, editing, or queue-paused. */
export function shouldComposerUseFollowUpQueue(input: {
  status?: ThreadStatus;
  contextCompactionInFlight?: boolean;
  editingFollowUpId?: string | null;
  followUpQueuePaused?: boolean;
}): boolean {
  return Boolean(
    isLiveFollowUpThreadStatus(input.status) || input.contextCompactionInFlight ||
      input.editingFollowUpId || input.followUpQueuePaused,
  );
}

/**
 * Whether the row's Guide action can be clicked.
 * Normal rows are always escalatable. An already-escalated row only becomes clickable
 * again while the queue is paused: there it is stuck (escalate does not auto-drain past
 * the pause), so a click is the user's "send this one now".
 */
export function canEscalateThreadFollowUp(input: {
  priority: ThreadFollowUpPriority;
  coreSupportsEscalate: boolean;
  queuePaused: boolean;
}): boolean {
  if (!input.coreSupportsEscalate) {
    return false;
  }
  return input.priority !== "escalated" || input.queuePaused;
}

/** A Guide receipt can return before a live ingress accepts the selected row. */
export function isThreadFollowUpGuidancePending(
  followUp: ThreadPendingFollowUp,
  input: { queuePaused: boolean; threadActive: boolean },
): boolean {
  return followUp.priority === "escalated" && followUp.status === "queued" &&
    (!input.queuePaused || input.threadActive);
}

export function sortThreadFollowUps(followUps: readonly ThreadPendingFollowUp[]): ThreadPendingFollowUp[] {
  return [...followUps].sort(compareThreadFollowUps);
}

export function queuedThreadFollowUps(followUps: readonly ThreadPendingFollowUp[]): ThreadPendingFollowUp[] {
  return sortThreadFollowUps(followUps).filter((followUp) => followUp.status === "queued");
}

export function mergeThreadFollowUp(
  current: readonly ThreadPendingFollowUp[],
  followUp: ThreadPendingFollowUp,
): ThreadPendingFollowUp[] {
  return mergeThreadFollowUps(current, [followUp]);
}

/** Merge RPC snapshots and live events without undoing a later queue transition. */
export function mergeThreadFollowUps(
  current: readonly ThreadPendingFollowUp[],
  incoming: readonly ThreadPendingFollowUp[],
): ThreadPendingFollowUp[] {
  const next = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    const existing = next.get(item.id);
    if (existing) {
      if (existing.updatedAt > item.updatedAt) continue;
      if (existing.updatedAt === item.updatedAt && isTerminalFollowUp(existing) && !isTerminalFollowUp(item))
        continue;
      if (
        existing.updatedAt === item.updatedAt &&
        ["cancelled", "superseded", "failed"].includes(existing.status) &&
        item.status === "applied"
      )
        continue;
    }
    next.set(item.id, item);
  }
  return sortThreadFollowUps([...next.values()]);
}

function isTerminalFollowUp(item: ThreadPendingFollowUp): boolean {
  return item.status !== "queued" && item.status !== "delivered";
}

export function formatSessionMessageEnvelopePreview(
  envelope: ParsedSessionMessageEnvelope,
): string {
  const bodySummary = envelope.displayBody.replace(/\s+/g, " ").trim();
  const first = envelope.items[0];
  if (first?.fromConversationId === "eco-multi-agents") {
    const badge = i18n.t("activity.multiAgentsNotification.badge");
    if (!bodySummary) return badge;
    return bodySummary.startsWith("【Multi-Agents") ? bodySummary : `${badge} · ${bodySummary}`;
  }
  const fromTitle = first?.fromTitle?.trim();
  if (fromTitle) {
    const origin = i18n.t("sessionMessaging.origin.label", { title: fromTitle });
    const prefix =
      envelope.items.length > 1
        ? `${origin} (${i18n.t("sessionMessaging.origin.batchCount", { count: envelope.items.length })})`
        : origin;
    return bodySummary ? `${prefix} · ${bodySummary}` : prefix;
  }
  return bodySummary;
}

export function formatThreadFollowUpPreview(followUp: ThreadPendingFollowUp, maxLength = 120): string {
  const mergedEnvelope = parseMergedFollowUpEnvelope(followUp.prompt);
  if (mergedEnvelope) {
    const summary = formatMergedFollowUpSummary(mergedEnvelope);
    const label = summary || i18n.t("thread.followUpMergeBadge", { count: mergedEnvelope.items.length });
    return label.length > maxLength ? `${label.slice(0, maxLength - 3)}...` : label;
  }
  const replies = parseCodexAsyncQuestionReplyText(followUp.prompt);
  const sessionEnvelope = replies ? undefined : parseSessionMessageEnvelope(followUp.prompt);
  const unwrappedPrompt = sessionEnvelope ? sessionEnvelope.displayBody : followUp.prompt;
  const hostNotification = replies ? undefined : parseMultiAgentsHostNotification(unwrappedPrompt);
  const prompt = replies
    ? formatCodexAsyncQuestionReplySummary(replies)
    : hostNotification
      ? `${i18n.t("activity.multiAgentsNotification.badge")} · ${i18n.t(
          hostNotification.kind === "results"
            ? "activity.multiAgentsNotification.resultsTitle"
            : "activity.multiAgentsNotification.resumedTitle",
        )}`
      : sessionEnvelope
        ? formatSessionMessageEnvelopePreview(sessionEnvelope)
        : followUp.prompt.trim();
  if (!prompt && !followUp.attachments?.length) return i18n.t("thread.followUpEmpty");
  return prompt.length > maxLength ? `${prompt.slice(0, maxLength - 3)}...` : prompt;
}

function compareThreadFollowUps(left: ThreadPendingFollowUp, right: ThreadPendingFollowUp): number {
  const positionDelta =
    (left.queuePosition ?? Number.MAX_SAFE_INTEGER) - (right.queuePosition ?? Number.MAX_SAFE_INTEGER);
  if (positionDelta !== 0) {
    return positionDelta;
  }
  const priorityDelta = priorityRank(left) - priorityRank(right);
  if (priorityDelta !== 0) {
    return priorityDelta;
  }
  if (positionDelta !== 0) {
    return positionDelta;
  }
  const createdDelta = left.createdAt.localeCompare(right.createdAt);
  if (createdDelta !== 0) {
    return createdDelta;
  }
  return left.id.localeCompare(right.id);
}

function priorityRank(followUp: ThreadPendingFollowUp): number {
  return followUp.priority === "escalated" ? 0 : 1;
}
