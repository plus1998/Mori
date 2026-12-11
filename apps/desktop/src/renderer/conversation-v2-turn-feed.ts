import type { ThreadRunProjectionAttempt, ThreadRunProjectionSnapshot } from "../shared/ipc";
import type {
  ThreadRunProjectionAgentEchoFeedEntry,
  ThreadRunProjectionMainFeedEntry,
  ThreadRunProjectionTimelineFeedEntry,
} from "./conversation-v2-projection-view";
import {
  isInterruptedProjectionOutput,
  isProjectionUserPromptItem,
  projectionItemToDetailBlock,
} from "./conversation-v2-projection-view";
import { isContextCompactionEventType, isContextHandoffEventType } from "../shared/thread-run-events";
import {
  parseContextHandoffDetailPayload,
  type PendingContextHandoffSummary,
} from "../shared/thread-context-handoff";

export type ThreadRunTurnFeedSection =
  | {
      kind: "entry";
      key: string;
      entry: ThreadRunProjectionMainFeedEntry;
    }
  | {
      /** Pending cross-Harness takeover divider shown in-place before delivery completes. */
      kind: "pending-handoff";
      key: string;
      pending: PendingContextHandoffSummary;
    }
  | {
      /**
       * The live 「正在思考」/「正在写」 line. It is feed content and it must sit
       * **inside** the virtualized geometry: an end-anchored virtualizer can only
       * keep the tail visible for heights it owns, and a row rendered after the
       * virtual window silently pushes the live tail out of the viewport.
       */
      kind: "active-tail";
      key: string;
    }
  | {
      kind: "turn";
      key: string;
      attempt: ThreadRunProjectionAttempt;
      running: boolean;
      /** Output after a prompt inserted into an already running attempt. */
      continuation?: boolean;
      processEntries: ThreadRunProjectionMainFeedEntry[];
      finalEntry?: ThreadRunProjectionMainFeedEntry;
    };

type UserPromptBoundary = {
  sequence: number;
  at: string;
  deliverySequence?: number;
  failed?: boolean;
};

function compareUserPromptDelivery(left: UserPromptBoundary, right: UserPromptBoundary): number {
  return left.at.localeCompare(right.at) ||
    (left.deliverySequence ?? left.sequence) - (right.deliverySequence ?? right.sequence);
}

/**
 * Group main feed entries into user-prompt boundaries and turn segments.
 *
 * Mid-turn steer inserts a new `thread.user_prompt` mid-attempt. Later agent
 * output must render **after** that prompt (Codex-style). Segments are keyed by
 * (attemptId, last user-prompt sequence before the entry) so same-attempt
 * output cannot remain glued under attempt.startedAt ahead of the mid-turn user.
 */
export function buildThreadRunTurnFeedSections(
  entries: readonly ThreadRunProjectionMainFeedEntry[],
  projection: Pick<ThreadRunProjectionSnapshot, "attempts" | "timeline">,
  pendingHandoff?: PendingContextHandoffSummary,
): ThreadRunTurnFeedSection[] {
  const attempts = [...projection.attempts].sort((left, right) =>
    left.startedAt.localeCompare(right.startedAt),
  );
  const attemptById = new Map(attempts.map((attempt) => [attempt.attemptId, attempt]));
  type MutableTurnSection = Extract<ThreadRunTurnFeedSection, { kind: "turn" }> & {
    entries: ThreadRunProjectionMainFeedEntry[];
    afterUserSequence: number;
    boundaryAt?: string;
  };
  type OrderedSection = {
    section: ThreadRunTurnFeedSection;
    at: string;
    sequence: number;
  };

  const userBoundaries: UserPromptBoundary[] = [];
  const userBoundariesByMessageId = new Map<string, UserPromptBoundary>();
  for (const entry of entries) {
    if (entry.kind === "timeline" && isProjectionUserPromptItem(entry.item)) {
      const deliverySequence = entry.item.metadata?.conversationV2VersionSeq;
      const failed = entry.item.metadata?.conversationV2Status === "failed";
      const boundary: UserPromptBoundary = {
        sequence: entry.sequence,
        at: entry.at,
        ...(typeof deliverySequence === "number" && { deliverySequence }),
        ...(failed ? { failed: true } : {}),
      };
      userBoundaries.push(boundary);
      const messageId = entry.item.metadata?.conversationV2MessageId;
      if (typeof messageId === "string") userBoundariesByMessageId.set(messageId, boundary);
    }
  }
  const openingBoundary = (attempt: ThreadRunProjectionAttempt) =>
    attempt.openingPromptMessageId
      ? userBoundariesByMessageId.get(attempt.openingPromptMessageId)
      : undefined;
  const attemptFeedStart = (attempt: ThreadRunProjectionAttempt) => {
    const prompt = openingBoundary(attempt);
    return prompt && prompt.at > attempt.startedAt ? prompt.at : attempt.startedAt;
  };
  userBoundaries.sort((left, right) => left.sequence - right.sequence);
  // Queued prompts keep their acceptance sequence after delivery updates `at`.
  // Reordering the queue can therefore invert sequence order and delivery time.
  // Each boundary lookup must walk an index sorted by the clock it compares.
  const userBoundariesByTime = [...userBoundaries].sort(compareUserPromptDelivery);

  const sections: OrderedSection[] = [];
  const turnBySegmentKey = new Map<string, MutableTurnSection>();
  const visibleTimelineAttemptIds = new Set(
    projection.timeline.flatMap((item) => (item.runAttemptId?.trim() ? [item.runAttemptId.trim()] : [])),
  );

  const findNextUserBoundaryAfterSeq = (cutoffSeq: number): UserPromptBoundary | undefined =>
    userBoundaries.find((boundary) => !boundary.failed && boundary.sequence > cutoffSeq);
  const completedHandoffs: Array<{ toBindingKey: string; coveredSeqTo: number; observedAt: string }> = [];

  for (const entry of entries) {
    if (entry.kind === "timeline" && isProjectionUserPromptItem(entry.item)) {
      sections.push({
        section: { kind: "entry", key: `standalone:${entry.key}`, entry },
        at: entry.at,
        sequence: entry.sequence,
      });
      continue;
    }
    if (entry.kind === "timeline" && isContextHandoffEventType(entry.item.eventType)) {
      const handoff = parseContextHandoffDetailPayload(entry.item.metadata?.handoff);
      if (handoff && entry.item.eventType === "context.handoff.completed") {
        completedHandoffs.push({
          toBindingKey: handoff.to.bindingKey,
          coveredSeqTo: handoff.coveredSeqTo,
          observedAt: handoff.observedAt,
        });
      }
      // Anchor the handoff boundary divider directly before the first user prompt
      // sent after the covered historical sequence so it always separates the old
      // Harness turn from the new Harness user prompt + running turn.
      const triggerUser =
        handoff && handoff.coveredSeqTo > 0
          ? findNextUserBoundaryAfterSeq(handoff.coveredSeqTo)
          : undefined;
      sections.push({
        section: { kind: "entry", key: `standalone:${entry.key}`, entry },
        at: triggerUser ? triggerUser.at : entry.at,
        sequence: triggerUser ? triggerUser.sequence - 0.5 : entry.sequence,
      });
      continue;
    }
    const attempt = resolveEntryAttempt(entry, attempts, attemptById);
    if (!attempt) {
      sections.push({
        section: { kind: "entry", key: `standalone:${entry.key}`, entry },
        at: entry.at,
        sequence: entry.sequence,
      });
      continue;
    }
    const observedBoundary = lastUserBoundaryForEntry(
      shouldUseObservedAtForUserBoundary(entry) ? userBoundariesByTime : userBoundaries,
      entry,
    );
    const opening = openingBoundary(attempt);
    const boundary =
      opening && (!observedBoundary || compareUserPromptDelivery(observedBoundary, opening) < 0)
        ? opening
        : observedBoundary;
    const afterUserSequence = boundary?.sequence ?? 0;
    const segmentKey = `${attempt.attemptId}#after:${afterUserSequence}`;
    let turn = turnBySegmentKey.get(segmentKey);
    if (!turn) {
      turn = {
        kind: "turn",
        key: `turn:${segmentKey}`,
        attempt,
        running: attempt.status === "running",
        processEntries: [],
        entries: [],
        afterUserSequence,
        ...(boundary ? { boundaryAt: boundary.at } : {}),
      };
      turnBySegmentKey.set(segmentKey, turn);
    }
    turn.entries.push(entry);
  }

  for (const attempt of attempts) {
    const opening = openingBoundary(attempt);
    const afterUserSequence = opening?.sequence ?? 0;
    const rootKey = `${attempt.attemptId}#after:${afterUserSequence}`;
    const feedStart = attemptFeedStart(attempt);
    const hasInitialPrompt = userBoundariesByTime.some((boundary) => boundary.at <= feedStart);
    if (
      attempt.status === "completed" ||
      turnBySegmentKey.has(rootKey) ||
      [...turnBySegmentKey.values()].some(
        (turn) =>
          turn.attempt.attemptId === attempt.attemptId &&
          (attempt.status !== "running" ||
            !hasInitialPrompt ||
            !turn.boundaryAt ||
            turn.boundaryAt <= feedStart),
      ) ||
      (attempt.status !== "running" && !visibleTimelineAttemptIds.has(attempt.attemptId))
    ) {
      continue;
    }
    // Keep the original heading when the first output arrives only after a
    // mid-turn prompt, instead of moving that heading below the inserted user.
    const turn: MutableTurnSection = {
      kind: "turn",
      key: `turn:${rootKey}`,
      attempt,
      running: attempt.status === "running",
      processEntries: [],
      entries: [],
      afterUserSequence,
      ...(opening ? { boundaryAt: opening.at } : {}),
    };
    turnBySegmentKey.set(rootKey, turn);
  }

  for (const turn of turnBySegmentKey.values()) {
    const feedStart = attemptFeedStart(turn.attempt);
    const minEntrySequence =
      turn.entries.length > 0
        ? Math.min(...turn.entries.map((entry) => entry.sequence))
        : Number.MAX_SAFE_INTEGER;
    sections.push({
      section: turn,
      // Mid-turn segments sort from the preceding user bubble so steered output
      // cannot jump above the mid-turn prompt via attempt.startedAt.
      // A new attempt can continue the same user prompt after an earlier attempt
      // was cancelled. Its boundary is the original prompt's time, but sorting the
      // whole turn at that time would move the retry above the earlier stopped turn.
      // Keep a mid-turn segment anchored at the inserted prompt while keeping a
      // later attempt anchored at its own start.
      at:
        turn.boundaryAt && turn.boundaryAt > feedStart
          ? turn.boundaryAt
          : feedStart,
      // Stopped skeleton cards have empty agent timelines, so sequence may be 0.
      // Bump past the preceding user prompt (same rule as mobile) so the turn
      // cannot sort above the bubble that opened the segment.
      sequence:
        minEntrySequence === Number.MAX_SAFE_INTEGER
          ? turn.afterUserSequence > 0
            ? turn.afterUserSequence + 1
            : Number.MAX_SAFE_INTEGER
          : turn.afterUserSequence > 0
            ? Math.max(minEntrySequence, turn.afterUserSequence + 1)
            : minEntrySequence,
    });
  }

  if (pendingHandoff) {
    const alreadyCoveredByCompleted = completedHandoffs.some(
      (completed) =>
        completed.observedAt >= pendingHandoff.switchedAt ||
        (completed.toBindingKey === pendingHandoff.to.bindingKey &&
          pendingHandoff.anchorSeq !== undefined &&
          completed.coveredSeqTo >= pendingHandoff.anchorSeq),
    );
    if (!alreadyCoveredByCompleted) {
      const triggerUser =
        pendingHandoff.anchorSeq !== undefined
          ? findNextUserBoundaryAfterSeq(pendingHandoff.anchorSeq)
          : userBoundariesByTime.find(
              (boundary) => !boundary.failed && boundary.at >= pendingHandoff.switchedAt,
            );
      sections.push({
        section: {
          kind: "pending-handoff",
          key: `pending-handoff:${pendingHandoff.from.bindingKey}:${pendingHandoff.to.bindingKey}:${pendingHandoff.switchedAt}`,
          pending: pendingHandoff,
        },
        at: triggerUser ? triggerUser.at : "\uffff",
        sequence: triggerUser ? triggerUser.sequence - 0.5 : Number.MAX_SAFE_INTEGER,
      });
    }
  }

  sections.sort(compareOrderedSections);

  const seenAttemptIds = new Set<string>();
  return sections.map(({ section }) => {
    if (section.kind !== "turn") {
      return section;
    }
    const matched = [...turnBySegmentKey.values()].find((turn) => turn.key === section.key);
    const turnEntries = matched?.entries ?? [];
    const finalEntry = section.running ? undefined : resolveFinalOutputEntry(turnEntries, section.attempt.status);
    const continuation = seenAttemptIds.has(section.attempt.attemptId);
    seenAttemptIds.add(section.attempt.attemptId);
    return {
      kind: "turn",
      key: section.key,
      attempt: section.attempt,
      running: section.running,
      continuation,
      processEntries: finalEntry ? turnEntries.filter((entry) => entry.key !== finalEntry.key) : turnEntries,
      ...(finalEntry && { finalEntry }),
    };
  });
}

function lastUserBoundaryForEntry(
  boundaries: readonly UserPromptBoundary[],
  entry: ThreadRunProjectionMainFeedEntry,
): UserPromptBoundary | undefined {
  let found: UserPromptBoundary | undefined;
  const useObservedAt = shouldUseObservedAtForUserBoundary(entry);
  for (const boundary of boundaries) {
    if (useObservedAt) {
      // Stream rows often keep the first-delta sequence across mid-turn user prompts.
      // Wall-clock keeps steered / continued output in the segment after that prompt.
      // Agent cards on the skeleton Feed also need wall-clock: their timeline is
      // cleared, so sequence falls back to 0 and would otherwise open a second
      // empty turn (duplicate "已处理" / stopped headings) for the same attempt.
      // App-server can deliver the user item and the next delta in the same
      // millisecond. Compare durable sequences at that boundary.
      const sameTimeAfterDelivery =
        boundary.at === entry.at &&
        boundary.deliverySequence !== undefined &&
        entry.kind === "timeline" &&
        isConversationV2FeedEntry(entry) &&
        boundary.deliverySequence < entry.sequence;
      if (boundary.at > entry.at) break;
      if (boundary.at < entry.at || sameTimeAfterDelivery) found = boundary;
      continue;
    }
    if (boundary.sequence < entry.sequence) {
      found = boundary;
      continue;
    }
    break;
  }
  return found;
}

function shouldUseObservedAtForUserBoundary(entry: ThreadRunProjectionMainFeedEntry): boolean {
  if (entry.kind === "agent-card") {
    return true;
  }
  if (entry.kind === "tool-group") {
    return entry.entries.some(isConversationV2FeedEntry);
  }
  if (entry.kind !== "timeline") {
    return false;
  }
  return (
    isConversationV2FeedEntry(entry) ||
    // A queued user prompt keeps its acceptance sequence after finalization,
    // while `at` moves to the delivery time. Compaction rows carry the model's
    // observed time, so sequence comparison can pull an earlier compaction
    // past a prompt that was only delivered after the run had already ended.
    // Keep compaction on the same clock as messages when resolving boundaries.
    isContextCompactionEventType(entry.item.eventType) ||
    entry.item.eventType === "message.delta" ||
    entry.item.eventType === "message.final" ||
    entry.item.eventType === "thinking.delta" ||
    entry.item.eventType === "thinking.final"
  );
}

/**
 * A row the renderer took from the V2 stream rather than from a legacy row. Its
 * `sequence` is a V2 sequence the legacy skeleton never used, so it can only be
 * placed by wall clock — otherwise a tool row of a live turn resolves to an older
 * prompt's segment and opens a second, empty turn for that attempt above the
 * prompt that actually started it.
 */
function isConversationV2FeedEntry(
  entry: ThreadRunProjectionTimelineFeedEntry | ThreadRunProjectionAgentEchoFeedEntry,
): boolean {
  return entry.kind === "timeline" && entry.item.id.startsWith("conversation-v2:");
}

function compareOrderedSections(
  left: { section: ThreadRunTurnFeedSection; at: string; sequence: number },
  right: { section: ThreadRunTurnFeedSection; at: string; sequence: number },
): number {
  const atDiff = left.at.localeCompare(right.at);
  if (atDiff !== 0) {
    return atDiff;
  }
  const sequenceDiff = left.sequence - right.sequence;
  if (sequenceDiff !== 0) {
    return sequenceDiff;
  }
  if (left.section.kind !== right.section.kind) {
    // Same timestamp/sequence: user entry before the turn it opens.
    return left.section.kind === "entry" ? -1 : 1;
  }
  return left.section.key.localeCompare(right.section.key);
}

function resolveEntryAttempt(
  entry: ThreadRunProjectionMainFeedEntry,
  attempts: readonly ThreadRunProjectionAttempt[],
  attemptById: ReadonlyMap<string, ThreadRunProjectionAttempt>,
): ThreadRunProjectionAttempt | undefined {
  const explicitId = readEntryAttemptId(entry);
  if (explicitId) {
    const explicit = attemptById.get(explicitId);
    if (explicit) return explicit;
  }
  const at = entry.at;
  let candidate: ThreadRunProjectionAttempt | undefined;
  for (const attempt of attempts) {
    if (attempt.startedAt > at) break;
    candidate = attempt;
  }
  return candidate;
}

function readEntryAttemptId(entry: ThreadRunProjectionMainFeedEntry): string | undefined {
  if (entry.kind === "timeline" || entry.kind === "agent-echo") {
    return entry.item.runAttemptId?.trim() || undefined;
  }
  if (entry.kind === "tool-group") {
    for (const child of entry.entries) {
      const attemptId = child.item.runAttemptId?.trim();
      if (attemptId) return attemptId;
    }
    return undefined;
  }
  return entry.card.agent.runAttemptId?.trim() || undefined;
}

function resolveFinalOutputEntry(
  entries: readonly ThreadRunProjectionMainFeedEntry[],
  status: ThreadRunProjectionAttempt["status"],
): ThreadRunProjectionMainFeedEntry | undefined {
  // A progress message before a terminal failure must not hide the reason the run stopped.
  if (status === "failed") {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry?.kind !== "timeline") continue;
      const block = projectionItemToDetailBlock(entry.item);
      if (block?.kind === "api-error" || block?.kind === "tool-failed") return entry;
    }
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind !== "timeline" || entry.item.eventType !== "message.final" ||
        isInterruptedProjectionOutput(entry.item)) {
      continue;
    }
    if (entry.item.role === "user" || entry.item.role === "tool" || entry.item.role === "thinking") {
      continue;
    }
    const block = projectionItemToDetailBlock(entry.item);
    if (block?.kind === "narrative" && !block.streaming && block.text.trim()) {
      return entry;
    }
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind !== "timeline") continue;
    const block = projectionItemToDetailBlock(entry.item);
    if (block?.kind === "api-error" || block?.kind === "tool-failed") {
      return entry;
    }
  }
  return undefined;
}
