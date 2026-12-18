import type { ConversationMessage } from "@eco/shared";
import type { PromptImageAttachment } from "../shared/ipc";
import { codexLoginIntentFingerprint, type CodexLoginDispatchReceipt, type CodexLoginLifecycleStore } from "./codex-login-lifecycle-store";
import { buildAcceptedConversationMessageSchedule } from "./conversation-v2-request";
import type { ConversationV2Store } from "./conversation-v2-store";
import { isPromptImageContentRef } from "./prompt-image-file-store";

/** An exact original Mori message, and the native history the retry must keep. */
export interface CodexManualDispatchRetry {
  key: string;
  messageId: string;
  contentVersion: number;
  historyRevision: number;
  nativeThreadId: string | undefined;
}

type RetryHistory = Pick<ConversationV2Store, "head" | "getMessage" | "latestUserMessageId" | "hasRetryBlockingProgress" | "hasRetryRuntimeConfigChange">;

export function assertCodexManualRetryHistory(v2: RetryHistory, threadId: string, retry: CodexManualDispatchRetry): void {
  const current = v2.getMessage(threadId, retry.messageId);
  if (!current || current.isDeleted || current.role !== "user" || current.status !== "failed" ||
      current.contentVersion !== retry.contentVersion || v2.head(threadId).historyRevision !== retry.historyRevision ||
      v2.latestUserMessageId(threadId) !== retry.messageId || v2.hasRetryBlockingProgress(threadId, retry.messageId)) {
    throw new Error("原消息或会话历史已改变，不能安全重试。没有重发。");
  }
  if (v2.hasRetryRuntimeConfigChange(threadId, current.createdSeq))
    throw new Error("原消息发送后更改了运行配置。请确认当前配置后手动发送新消息；没有重发。");
}

export async function retryUnsentCodexDispatch<T>(input: {
  receipt: CodexLoginDispatchReceipt;
  message: ConversationMessage;
  principalId: string;
  clientCommandId: string;
  expectedHistoryRevision: number;
  requestedPrompt: string;
  hasImages: boolean;
  desktopExplicitRetry: boolean;
}, deps: {
  ledger: Pick<CodexLoginLifecycleStore, "isManualRetryReplay" | "claimManualRetry">;
  v2: RetryHistory;
  getNativeThreadId: () => string | undefined;
  assertReady: (receipt: CodexLoginDispatchReceipt) => void;
  currentResult: () => T;
  start: (retry: CodexManualDispatchRetry, prompt: string, attachments: PromptImageAttachment[]) => Promise<T>;
  onPreparationFailure: (retry: CodexManualDispatchRetry, error: unknown) => void;
}): Promise<T> {
  const { receipt, message } = input;
  if (message.conversationId !== receipt.threadId || message.messageId !== receipt.messageId)
    throw new Error("无法确认这条 Codex 消息的发送记录。没有重发。");
  if (!input.desktopExplicitRetry || input.principalId !== "desktop-local")
    throw new Error("请在 Mori 桌面原对话中手动重试。没有重发。");
  const key = codexLoginIntentFingerprint(["codex-manual-retry", receipt.threadId, input.principalId, input.clientCommandId]);
  const fingerprint = codexLoginIntentFingerprint([message.messageId, input.expectedHistoryRevision, input.requestedPrompt, input.hasImages]);
  if (deps.ledger.isManualRetryReplay(key, receipt.requestId, fingerprint)) return deps.currentResult();

  if (receipt.status === "attempted" || receipt.status === "unknown")
    throw new Error("这条 Codex 消息是否送达仍未知，不能一键重发。原消息和附件仍保留。");
  if (receipt.status === "confirmed")
    throw new Error("Codex 已接收这条消息，不会重发原轮次。");
  if (receipt.status !== "not_sent" || receipt.nativeThreadId || receipt.nativeTurnId)
    throw new Error("这条 Codex 消息正在处理，不能重复提交。");
  if (!receipt.mainBindingFingerprint)
    throw new Error("旧发送记录缺少原模型或账号的验证信息，不能安全重试。没有重发。");
  if (input.requestedPrompt.trim() !== message.body.trim())
    throw new Error("重试目标与原消息不一致。请刷新后重试；没有重发。");

  const nativeThreadId = deps.getNativeThreadId();
  if (!receipt.start && !nativeThreadId)
    throw new Error("原 Codex 会话绑定不可用，不能另开会话重试。没有重发。");
  const retry = { key, messageId: message.messageId, contentVersion: message.contentVersion,
    historyRevision: input.expectedHistoryRevision, nativeThreadId };
  assertCodexManualRetryHistory(deps.v2, receipt.threadId, retry);
  deps.assertReady(receipt);

  // Reopen the original content objects only. Do not accept a client attachment, path, or preview as an original.
  const stored = buildAcceptedConversationMessageSchedule(message).attachments ?? [];
  if ((input.hasImages && !stored.length) || stored.some(image => !isPromptImageContentRef(image.contentRef)))
    throw new Error("找不到原消息的完整图片，不能一键重试。没有重发。");
  const attachments = stored.map(({ mediaType, contentRef, byteLength }) => ({ mediaType,
    ...(contentRef ? { contentRef } : {}), ...(byteLength !== undefined ? { byteLength } : {}) }));
  if (!message.body.trim() && !attachments.length) throw new Error("原消息没有可重试的内容。");

  const claim = deps.ledger.claimManualRetry(receipt, key, fingerprint);
  if (claim === "replay") return deps.currentResult();
  if (claim !== "claimed") throw new Error("发送状态已改变。请刷新后再试；没有重发。");
  try {
    return await deps.start(retry, message.body, attachments);
  } catch (error) {
    deps.onPreparationFailure(retry, error);
    throw error;
  }
}
