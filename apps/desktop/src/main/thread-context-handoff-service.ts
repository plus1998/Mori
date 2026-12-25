import { randomUUID } from "node:crypto";
import path from "node:path";
import type { CodexInjectHistoryOptions } from "@eco/runtime/codex-app-server-driver";
import {
  buildContextHandoffEndpoint,
  isSameHandoffHarness,
  type ContextHandoffDeliveryMode,
  type ContextHandoffDetailPayload,
  type ContextHandoffEndpoint,
  type PendingContextHandoffSummary,
} from "../shared/thread-context-handoff";
import type { PromptImageFileStore } from "./prompt-image-file-store";
import type { ThreadSummary } from "../shared/ipc";
import type { ConversationStore } from "./conversation-store";
import {
  buildContextHandoff,
  isLeadingSlashCommand,
  readWorkspaceGitHandoffSnapshot,
  withInlineHandoffContext,
  type BuiltContextHandoff,
} from "./context-handoff-builder";

export interface ThreadContextHandoffServiceDeps {
  conversationStore: ConversationStore;
  imageStore?: Pick<PromptImageFileStore, "historicalImagePath">;
  resolveCurrentRunAttemptId(threadId: string): string | undefined;
  scheduleProjectionUpdated(threadId: string): void;
  emitThreadUpdated?(thread: ThreadSummary): void;
  resolveEndpointAccountLabel?: (
    endpoint: ContextHandoffEndpoint,
  ) => Promise<string | undefined> | string | undefined;
  resolveEndpointAccountLabelSync?: (endpoint: ContextHandoffEndpoint) => string | undefined;
}

export interface PreparedContextHandoff {
  readonly handoffId: string;
  readonly pending: PendingContextHandoffSummary;
  readonly built: BuiltContextHandoff;
  readonly forceFreshSession: boolean;
  readonly reason?: string;
  inlinePrompt(userPrompt: string): string;
  codexInjectOptions(userPrompt: string): CodexInjectHistoryOptions;
  markDelivered(input: {
    mode: ContextHandoffDeliveryMode;
    targetExternalSessionId?: string;
    runAttemptId?: string;
  }): void;
  markFailed(input: {
    error: unknown;
    runAttemptId?: string;
    markTargetBindingUncertain?: boolean;
  }): void;
}

export type PrepareContextHandoffResult =
  | { kind: "none" }
  | { kind: "deferred" }
  | { kind: "ready"; prepared: PreparedContextHandoff };

function endpointDisplayName(
  endpoint: ContextHandoffEndpoint,
  options: { showAccount: boolean; source: boolean },
): string {
  const base =
    endpoint.coreKind === "acp"
      ? endpoint.acpAgentId === "antigravity"
        ? "Antigravity"
        : "Grok"
      : endpoint.coreKind === "claude"
        ? "Claude Code"
        : endpoint.coreKind === "codex"
          ? "Codex"
          : "Pi";
  if (!options.showAccount) return base;
  let detail = endpoint.accountLabel?.trim();
  if (!detail && endpoint.coreKind === "codex") {
    if (endpoint.codexAuthMode === "login") detail = "ChatGPT";
    if (endpoint.codexAuthMode === "api") detail = "API 提供商";
  }
  if (!detail && endpoint.coreKind === "acp") {
    detail = options.source ? "原账号" : "新账号";
  }
  return detail ? `${base} (${detail})` : base;
}

export function formatContextHandoffMessage(input: {
  stage: "completed" | "failed";
  from: ContextHandoffEndpoint;
  to: ContextHandoffEndpoint;
  reason?: string;
}): string {
  const showAccount = isSameHandoffHarness(input.from, input.to);
  const fromName = endpointDisplayName(input.from, { showAccount, source: true });
  const toName = endpointDisplayName(input.to, { showAccount, source: false });
  if (input.stage === "failed") {
    return input.reason
      ? `${fromName} 的上下文交接至 ${toName} 失败：${input.reason}`
      : `${fromName} 的上下文交接至 ${toName} 失败`;
  }
  return `${fromName} 的上下文已由 ${toName} 接管`;
}

export class ThreadContextHandoffService {
  private readonly activePreparedByThread = new Map<string, PreparedContextHandoff>();

  constructor(private readonly deps: ThreadContextHandoffServiceDeps) {}

  getArmedHandoff(threadId: string): PreparedContextHandoff | undefined {
    return this.activePreparedByThread.get(threadId);
  }

  clearArmedHandoff(threadId: string): void {
    this.activePreparedByThread.delete(threadId);
  }

  private async hydrateEndpoint(endpoint: ContextHandoffEndpoint): Promise<ContextHandoffEndpoint> {
    if (endpoint.accountLabel?.trim() || !this.deps.resolveEndpointAccountLabel) {
      return endpoint;
    }
    const label = (await this.deps.resolveEndpointAccountLabel(endpoint))?.trim();
    return label ? { ...endpoint, accountLabel: label } : endpoint;
  }

  async hydratePendingHandoff(
    pending: PendingContextHandoffSummary,
  ): Promise<PendingContextHandoffSummary> {
    const [from, to] = await Promise.all([
      this.hydrateEndpoint(pending.from),
      this.hydrateEndpoint(pending.to),
    ]);
    return from === pending.from && to === pending.to ? pending : { ...pending, from, to };
  }

  async prepareForTurn(input: {
    thread: ThreadSummary;
    cwd: string;
    prompt: string;
    excludeMessageIds?: readonly string[];
    imageAttachmentCount?: number;
    otherAttachmentCount?: number;
    modelContextWindow?: number;
    nativeUsedTokens?: number;
    /** True when the target Harness only supports inline prompt handoff (so leading /cmd must defer). */
    inlineOnly?: boolean;
  }): Promise<PrepareContextHandoffResult> {
    const rawPending = input.thread.pendingContextHandoff;
    if (!rawPending) {
      this.activePreparedByThread.delete(input.thread.id);
      return { kind: "none" };
    }
    const trimmedPrompt = input.prompt.trim();
    if (trimmedPrompt === "/compact" || (input.inlineOnly && isLeadingSlashCommand(trimmedPrompt))) {
      this.activePreparedByThread.delete(input.thread.id);
      return { kind: "deferred" };
    }
    const pending = await this.hydratePendingHandoff(rawPending);

    const store = this.deps.conversationStore;
    const v2 = store.conversationV2();
    const targetBinding = store.getThreadHarnessBinding(input.thread.id, pending.to.bindingKey);
    const canDelta = Boolean(
      pending.strategy === "delta" &&
        targetBinding &&
        targetBinding.status === "active" &&
        targetBinding.externalSessionId.trim() &&
        path.resolve(targetBinding.cwd) === path.resolve(input.cwd),
    );
    let strategy: "full" | "delta" = canDelta ? "delta" : "full";
    let afterSeq = canDelta ? targetBinding!.lastDeliveredSeq : 0;
    let forceFreshSession = !canDelta && Boolean(targetBinding);
    let reason: string | undefined;

    const pendingPlan = store.getPendingPlan(input.thread.id);
    const activePlan =
      pendingPlan && pendingPlan.plan.trim()
        ? {
            planId: pendingPlan.referenceId ?? `plan:${pendingPlan.threadId}`,
            text: pendingPlan.plan,
          }
        : undefined;
    const workspaceSummary = await readWorkspaceGitHandoffSnapshot(input.cwd);
    let source = v2.readHandoffSourceItems(input.thread.id, afterSeq);

    // Exclude the brand-new user message already appended for this exact turn (if present at the tail)
    // so we don't duplicate the user's current prompt inside historical context.
    const excludedMessageIdSet = input.excludeMessageIds?.length
      ? new Set(input.excludeMessageIds)
      : undefined;
    const prepareMessages = async (messages: typeof source.messages) => {
      let next = excludedMessageIdSet
        ? messages.filter((message) => !excludedMessageIdSet.has(message.messageId))
        : messages;
      if (!excludedMessageIdSet && trimmedPrompt && next.length > 0) {
        const last = next.at(-1);
        if (last && last.role === "user" && last.body.trim() === trimmedPrompt) {
          next = next.slice(0, -1);
        }
      }
      return Promise.all(next.map(async message => {
        if (!message.images.length) return message;
        const paths = await Promise.all(message.images.map(image => this.deps.imageStore?.historicalImagePath(image)));
        const references = paths.map((filePath, index) =>
          filePath
            ? `[Historical image ${index + 1} path=${JSON.stringify(filePath)}]`
            : `[Historical image ${index + 1} original unavailable]`,
        );
        return { ...message, body: [message.body, ...references].join("\n") };
      }));
    };
    const effectiveLatestSeqFor = (
      filteredMessages: typeof source.messages,
      tools: typeof source.tools,
      rawLatestSeq: number,
      minSeq: number,
    ) => {
      const removedCount = source.messages.length - filteredMessages.length;
      // The source query already excludes queued current-turn IDs, so they may never
      // reach prepareMessages. Keep their acceptance out of the reported coverage.
      if (removedCount === 0 && !excludedMessageIdSet) return rawLatestSeq;
      let maxSeq = minSeq;
      for (const message of filteredMessages) {
        if (message.createdSeq > maxSeq) maxSeq = message.createdSeq;
      }
      for (const tool of tools) {
        if (tool.createdSeq > maxSeq) maxSeq = tool.createdSeq;
      }
      return Math.min(rawLatestSeq, maxSeq);
    };

    const filteredMessages = await prepareMessages(source.messages);
    let built = buildContextHandoff({
      threadId: input.thread.id,
      from: pending.from,
      to: pending.to,
      strategy,
      afterSeq,
      latestSeq: effectiveLatestSeqFor(filteredMessages, source.tools, source.latestSeq, afterSeq),
      messages: filteredMessages,
      tools: source.tools,
      ...(activePlan ? { activePlan } : {}),
      ...(workspaceSummary ? { workspaceSummary } : {}),
      currentUserText: trimmedPrompt,
      ...(input.imageAttachmentCount !== undefined
        ? { imageAttachmentCount: input.imageAttachmentCount }
        : {}),
      ...(input.otherAttachmentCount !== undefined
        ? { otherAttachmentCount: input.otherAttachmentCount }
        : {}),
      ...(input.modelContextWindow !== undefined
        ? { modelContextWindow: input.modelContextWindow }
        : {}),
      ...(strategy === "delta" && input.nativeUsedTokens !== undefined
        ? { nativeUsedTokens: input.nativeUsedTokens }
        : {}),
    });

    // If delta handoff does not fit in the target's existing native context window, rebuild cleanly on a fresh session.
    if (strategy === "delta" && built.budgetExhausted) {
      strategy = "full";
      afterSeq = 0;
      forceFreshSession = true;
      reason = "budget_rebuild";
      store.markThreadHarnessBindingStatus(input.thread.id, pending.to.bindingKey, "abandoned");
      store.deleteThreadCoreSession(input.thread.id, pending.to.coreKind);
      if (pending.to.coreKind === "claude") {
        store.clearSdkSession(input.thread.id);
      }
      source = v2.readHandoffSourceItems(input.thread.id, 0);
      const rebuiltMessages = await prepareMessages(source.messages);
      built = buildContextHandoff({
        threadId: input.thread.id,
        from: pending.from,
        to: pending.to,
        strategy: "full",
        afterSeq: 0,
        latestSeq: effectiveLatestSeqFor(rebuiltMessages, source.tools, source.latestSeq, 0),
        messages: rebuiltMessages,
        tools: source.tools,
        ...(activePlan ? { activePlan } : {}),
        ...(workspaceSummary ? { workspaceSummary } : {}),
        currentUserText: trimmedPrompt,
        ...(input.imageAttachmentCount !== undefined
          ? { imageAttachmentCount: input.imageAttachmentCount }
          : {}),
        ...(input.otherAttachmentCount !== undefined
          ? { otherAttachmentCount: input.otherAttachmentCount }
          : {}),
        ...(input.modelContextWindow !== undefined
          ? { modelContextWindow: input.modelContextWindow }
          : {}),
      });
    }

    const handoffId = `ch_${randomUUID()}`;
    store.createContextHandoff({
      handoffId,
      threadId: input.thread.id,
      from: pending.from,
      to: pending.to,
      strategy,
      deliveryStatus: "pending",
      coveredSeqFrom: built.coveredSeqFrom,
      coveredSeqTo: built.coveredSeqTo,
      selectedCount: built.selectedItems.length,
      omittedCount: built.omittedCount,
      estimatedTokens: built.estimatedTokens,
      payloadJson: JSON.stringify({
        omittedItemIds: built.omittedItemIds,
        selectedItemIds: built.selectedItems.map((item) => item.itemId),
        ...(reason ? { reason } : {}),
      }),
    });

    let settled = false;
    const emitDetail = (
      stage: "completed" | "failed",
      deliveryMode: ContextHandoffDeliveryMode,
      detailReason?: string,
      explicitRunAttemptId?: string,
    ) => {
      const now = new Date().toISOString();
      const payload: ContextHandoffDetailPayload = {
        handoffId,
        from: pending.from,
        to: pending.to,
        strategy,
        deliveryMode,
        selectedCount: built.selectedItems.length,
        omittedCount: built.omittedCount,
        estimatedTokens: built.estimatedTokens,
        coveredSeqFrom: built.coveredSeqFrom,
        coveredSeqTo: built.coveredSeqTo,
        observedAt: now,
        ...(detailReason ? { reason: detailReason } : {}),
      };
      // Context handoff dividers mark a cross-turn boundary and must never attach
      // to the new run's attempt (otherwise they render inside its process disclosure).
      void explicitRunAttemptId;
      store.appendConversationRuntimeEvent({
        id: `tre:${input.thread.id}:context-handoff:${stage}:${handoffId}`,
        threadId: input.thread.id,
        eventType: `context.handoff.${stage}`,
        scope: "main",
        streamState: "none",
        message: formatContextHandoffMessage({
          stage,
          from: pending.from,
          to: pending.to,
          ...(detailReason ? { reason: detailReason } : {}),
        }),
        observedAt: now,
        metadata: {
          liveType: `context.handoff.${stage}`,
          handoff: payload,
        },
      });
      this.deps.scheduleProjectionUpdated(input.thread.id);
    };

    const prepared: PreparedContextHandoff = {
      handoffId,
      pending,
      built,
      forceFreshSession,
      ...(reason ? { reason } : {}),
      inlinePrompt: (userPrompt: string) => withInlineHandoffContext(built.inlineText, userPrompt),
      codexInjectOptions: (userPrompt: string): CodexInjectHistoryOptions => ({
        items: built.codexInjectItems,
        inlineFallbackPrompt: withInlineHandoffContext(built.inlineText, userPrompt),
        onBeforeInject: (codexThreadId) => {
          store.updateContextHandoffDelivery({
            handoffId,
            deliveryStatus: "pending",
            deliveryMode: "codex_inject_items",
            targetExternalSessionId: codexThreadId,
          });
        },
        onInjected: ({ codexThreadId, mode }) => {
          prepared.markDelivered({
            mode,
            targetExternalSessionId: codexThreadId,
          });
        },
        onInjectFailed: ({ codexThreadId, error }) => {
          prepared.markFailed({
            error,
            markTargetBindingUncertain: Boolean(codexThreadId),
          });
        },
      }),
      markDelivered: ({ mode, targetExternalSessionId, runAttemptId }) => {
        if (settled) return;
        settled = true;
        this.activePreparedByThread.delete(input.thread.id);
        store.updateContextHandoffDelivery({
          handoffId,
          deliveryStatus: mode === "codex_inject_items" ? "injected" : "inline",
          deliveryMode: mode,
          ...(targetExternalSessionId ? { targetExternalSessionId } : {}),
        });
        const latestSeq = Math.max(built.coveredSeqTo, v2.latestStreamSeq(input.thread.id));
        store.recordThreadLastExecutedBinding(input.thread.id, pending.to, latestSeq);
        emitDetail("completed", mode, reason, runAttemptId);
        const updatedThread = store.getThread(input.thread.id);
        if (updatedThread) this.deps.emitThreadUpdated?.(updatedThread);
      },
      markFailed: ({ error, runAttemptId, markTargetBindingUncertain }) => {
        if (settled) return;
        settled = true;
        this.activePreparedByThread.delete(input.thread.id);
        const message = error instanceof Error ? error.message : String(error);
        store.updateContextHandoffDelivery({
          handoffId,
          deliveryStatus: "failed",
          errorMessage: message,
        });
        if (markTargetBindingUncertain) {
          store.markThreadHarnessBindingStatus(input.thread.id, pending.to.bindingKey, "uncertain");
          store.deleteThreadCoreSession(input.thread.id, pending.to.coreKind);
        }
        emitDetail("failed", pending.to.coreKind === "codex" ? "codex_inject_items" : "inline_prompt", message, runAttemptId);
      },
    };

    this.activePreparedByThread.set(input.thread.id, prepared);
    return { kind: "ready", prepared };
  }

  recordCompletedTurnBinding(thread: ThreadSummary, accountLabel?: string): void {
    if (!thread.coreKind) return;
    const baseEndpoint = buildContextHandoffEndpoint({
      coreKind: thread.coreKind,
      ...(thread.acpAgentId ? { acpAgentId: thread.acpAgentId } : {}),
      ...(thread.runtimeConfig ? { runtimeConfig: thread.runtimeConfig } : {}),
      ...(accountLabel?.trim() ? { accountLabel: accountLabel.trim() } : {}),
    });
    const resolvedLabel =
      baseEndpoint.accountLabel ?? this.deps.resolveEndpointAccountLabelSync?.(baseEndpoint)?.trim();
    const endpoint =
      resolvedLabel && !baseEndpoint.accountLabel
        ? { ...baseEndpoint, accountLabel: resolvedLabel }
        : baseEndpoint;
    const seq = this.deps.conversationStore.conversationV2().latestStreamSeq(thread.id);
    this.deps.conversationStore.recordThreadLastExecutedBinding(thread.id, endpoint, seq);
  }
}
