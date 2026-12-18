import { isCodexCapacityFailureItem } from "../shared/codex-capacity-retry";
import { isCodexRetryBlockingProgressItem } from "../shared/codex-request-retry-gate";
import { CONVERSATION_RUNTIME_EVENT_FAILURE_ORIGIN } from "../shared/conversation-runtime-event-failure";
import type { ThreadRunProjectionAttempt, ThreadRunProjectionTimelineItem } from "../shared/ipc";
import { isContextCompactionEventType } from "../shared/thread-run-events";
import { readPromptImagePreviews } from "../shared/prompt-image-metadata";
import {
  isReconnectActivityOrigin,
  isRedundantApiFailureBlockedMessage,
  isUpstreamErrorPhaseOrigin,
  isUserInterruptedTurnFailure,
  resolveThreadActivityOrigin,
} from "../shared/thread-activity-origin";
import {
  requiresEmptyTurnForRequestRetry,
  supportsOneClickRequestRetry,
  usesLatestTurnOnlyRequestRetry,
} from "../shared/thread-request-retry";
import { isProjectionUserPromptItem, projectionItemToDetailBlock } from "./conversation-v2-projection-view";

export type RequestFailureRetryTarget = {
  activityLineId: string;
  prompt: string;
  hasImages: boolean;
  codexMidTurnPrompt?: string;
  sourceAttemptId?: string;
};

function readRewindActivityLineId(item: ThreadRunProjectionTimelineItem): string | undefined {
  const raw = item.metadata?.rewindTarget;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const activityLineId = (raw as { activityLineId?: unknown }).activityLineId;
  return typeof activityLineId === "string" && activityLineId.trim() ? activityLineId.trim() : undefined;
}

export function readUserPromptRetryIdentity(
  item: ThreadRunProjectionTimelineItem,
  options?: { allowEmptyPrompt?: boolean },
): RequestFailureRetryTarget | undefined {
  if (item.role !== "user" || item.scope === "agent") return undefined;
  const prompt = item.text.trim();
  const hasImages = readPromptImagePreviews(item.metadata, true).length > 0;
  const imageOnlyRecordedPrompt =
    (hasImages || options?.allowEmptyPrompt === true) &&
    !prompt &&
    (item.metadata?.liveType === "thread.user_prompt" || item.metadata?.liveType === "message.user");
  if (!isProjectionUserPromptItem(item) && !imageOnlyRecordedPrompt) {
    return undefined;
  }
  if (!prompt && !hasImages && !options?.allowEmptyPrompt) {
    return undefined;
  }
  // Retry operates on the durable Eco message even after native fork/edit identities
  // are exposed on the same row. A provider UUID must not replace that command key.
  const canonicalId = item.metadata?.conversationV2MessageId;
  const activityLineId =
    (typeof canonicalId === "string" ? canonicalId.trim() : "") ||
    readRewindActivityLineId(item) ||
    item.streamKey?.trim() ||
    item.id.trim();
  if (!activityLineId) {
    return undefined;
  }
  return {
    activityLineId,
    prompt,
    hasImages,
  };
}

function isMainTurnWorkTimelineItem(item: ThreadRunProjectionTimelineItem): boolean {
  if (item.scope === "agent" || isProjectionUserPromptItem(item)) {
    return false;
  }
  const eventType = item.eventType;
  return (
    eventType !== "thread.status" &&
    eventType !== "agent.started" &&
    eventType !== "agent.stopped" &&
    eventType !== "agent.abandoned" &&
    eventType !== "context.cache_config_drift" &&
    eventType !== "context.cache_invalidated" &&
    eventType !== "billing.cache_hit_dropped" &&
    eventType !== "diagnostic" &&
    !isContextCompactionEventType(eventType)
  );
}

/**
 * Resolve the opening user prompt for an interrupted Codex turn so provider-switch
 * forks cut cleanly before the failed turn rather than on a mid-turn steered prompt.
 */
export function resolveInterruptedCodexTurnOpeningPrompt(
  timeline: readonly ThreadRunProjectionTimelineItem[],
  attempt: Pick<ThreadRunProjectionAttempt, "attemptId" | "startedAt" | "openingPromptMessageId">,
): (RequestFailureRetryTarget & { sourceAttemptId: string }) | undefined {
  const attemptId = attempt.attemptId.trim();
  if (!attemptId) return undefined;
  const openingId = attempt.openingPromptMessageId?.trim();
  if (openingId) {
    for (const item of timeline) {
      const target = readUserPromptRetryIdentity(item, { allowEmptyPrompt: true });
      if (target && target.activityLineId === openingId) {
        return { ...target, sourceAttemptId: attemptId };
      }
    }
  }
  const firstCurrentIndex = timeline.findIndex(
    (item) => item.runAttemptId?.trim() === attemptId && isMainTurnWorkTimelineItem(item),
  );
  const upperBound = firstCurrentIndex >= 0 ? firstCurrentIndex : timeline.length;
  let lastEarlierIndex = -1;
  for (let i = upperBound - 1; i >= 0; i -= 1) {
    const item = timeline[i];
    if (!item) continue;
    const itemAttemptId = item.runAttemptId?.trim();
    if (itemAttemptId && itemAttemptId !== attemptId && isMainTurnWorkTimelineItem(item)) {
      lastEarlierIndex = i;
      break;
    }
  }
  const candidates: Array<{ target: RequestFailureRetryTarget; at: string }> = [];
  for (let i = lastEarlierIndex + 1; i < upperBound; i += 1) {
    const item = timeline[i];
    if (!item) continue;
    const target = readUserPromptRetryIdentity(item, { allowEmptyPrompt: true });
    if (target) candidates.push({ target, at: item.at });
  }
  if (candidates.length > 0) {
    const startedAt = attempt.startedAt?.trim();
    const beforeStart = startedAt ? candidates.filter((entry) => entry.at <= startedAt) : [];
    const chosen = (beforeStart.length > 0 ? beforeStart : candidates).at(-1);
    if (chosen) return { ...chosen.target, sourceAttemptId: attemptId };
  }
  for (let i = upperBound - 1; i >= 0; i -= 1) {
    const item = timeline[i];
    if (!item) continue;
    const target = readUserPromptRetryIdentity(item, { allowEmptyPrompt: true });
    if (target) return { ...target, sourceAttemptId: attemptId };
  }
  return undefined;
}

export function isRetryableRequestFailureItem(item: ThreadRunProjectionTimelineItem): boolean {
  if (item.scope === "agent") {
    return false;
  }
  if (isUserInterruptedTurnFailure({ eventType: item.eventType, text: item.text, metadata: item.metadata })) {
    return false;
  }
  const origin = resolveThreadActivityOrigin(item);
  if (origin === "sdk.api_retry" || origin === CONVERSATION_RUNTIME_EVENT_FAILURE_ORIGIN) {
    return false;
  }
  if (origin === "proxy.connection_error" || origin === "eco.thread_failed") {
    return true;
  }
  if (origin === "eco.thread_blocked") {
    return !isRedundantApiFailureBlockedMessage(item.text);
  }
  if (isUpstreamErrorPhaseOrigin(origin) && item.eventType === "message.final") {
    return true;
  }
  if (item.eventType === "api.error") {
    return true;
  }
  const block = projectionItemToDetailBlock(item);
  if (block?.kind === "api-error" && !block.subagent) {
    return true;
  }
  if (block?.kind === "phase" && block.reconnecting && block.reconnectFailed) {
    return true;
  }
  if (block?.kind === "phase" && isReconnectActivityOrigin(origin) && block.reconnectFailed) {
    return true;
  }
  return false;
}

export function buildRequestFailureRetryTargets(input: {
  items: readonly ThreadRunProjectionTimelineItem[];
  coreKind?: string;
  threadStatus?: string;
  codexLogin?: boolean;
}): Map<string, RequestFailureRetryTarget> {
  const targets = new Map<string, RequestFailureRetryTarget>();
  if (!supportsOneClickRequestRetry(input.coreKind)) {
    return targets;
  }
  // A Codex Login capacity notice is emitted while the provider turn remains
  // active. Keep an immediate action on that scheduled row even though the
  // ordinary settled-turn retry path is intentionally hidden while running.
  if (input.codexLogin && input.coreKind === "codex") {
    let latestUser: RequestFailureRetryTarget | undefined;
    for (const item of input.items) {
      const user = readUserPromptRetryIdentity(item, { allowEmptyPrompt: true });
      if (user) {
        latestUser = user;
        continue;
      }
      if (
        item.eventType === "request.retry_scheduled" &&
        item.scope !== "agent" &&
        item.runAttemptId &&
        isCodexCapacityFailureItem(item) &&
        latestUser
      ) {
        targets.set(item.id, {
          ...latestUser,
          codexMidTurnPrompt: "继续",
          sourceAttemptId: item.runAttemptId,
        });
      }
    }
  }
  if (input.threadStatus === "running" || input.threadStatus === "queued") {
    return targets;
  }

  const latestOnly = usesLatestTurnOnlyRequestRetry(input.coreKind);
  const requireEmptyTurn = requiresEmptyTurnForRequestRetry(input.coreKind);
  let latestUser: RequestFailureRetryTarget | undefined;
  let precedingUser: RequestFailureRetryTarget | undefined;
  const pendingFailureIds: string[] = [];
  let turnHadAgentProgress = false;

  const flushFailures = (user: RequestFailureRetryTarget | undefined, ids: string[]) => {
    const lastId = ids[ids.length - 1];
    if (!user || !lastId) {
      return;
    }
    if (requireEmptyTurn && turnHadAgentProgress) {
      return;
    }
    targets.set(lastId, user);
  };

  for (const item of input.items) {
    const user = readUserPromptRetryIdentity(item);
    if (user) {
      if (latestOnly) {
        targets.clear();
      } else {
        flushFailures(precedingUser, pendingFailureIds);
      }
      pendingFailureIds.length = 0;
      turnHadAgentProgress = false;
      precedingUser = user;
      latestUser = user;
      continue;
    }
    if (isRetryableRequestFailureItem(item)) {
      pendingFailureIds.push(item.id);
      continue;
    }
    if (requireEmptyTurn && isCodexRetryBlockingProgressItem(item)) {
      turnHadAgentProgress = true;
    }
  }
  flushFailures(latestOnly ? latestUser : precedingUser, pendingFailureIds);
  return targets;
}
