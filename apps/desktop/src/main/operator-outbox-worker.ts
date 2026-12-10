import type {
  ChannelAddress,
  OutboundCardSpec,
  OutboundSendOptions,
  ReactionEmoji,
} from "../shared/im-channel";
import type { OutboxRecord } from "../shared/im-operator";
import type { IMChannelRegistry } from "./im-channel-registry";
import type { OperatorStore } from "./operator-store";

export interface OutboxFlushSummary {
  processed: number;
  sent: number;
  retried: number;
  failed: number;
}

export interface OperatorOutboxWorkerOptions {
  store: OperatorStore;
  registry: IMChannelRegistry;
  pollIntervalMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxAttempts?: number;
  staleSendingMs?: number;
  now?: () => number;
  onCardSentForJob?: (jobId: string, messageId: string) => void;
  onPermanentFailure?: (record: OutboxRecord, errorMessage: string) => void;
  reportError?: (error: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asChannelAddress(value: unknown, fallbackChannelId: string): ChannelAddress | null {
  if (!isRecord(value)) return null;
  const chatId = typeof value.chatId === "string" ? value.chatId.trim() : "";
  if (!chatId) return null;
  const chatType = value.chatType === "group" ? "group" : "direct";
  const channelId =
    typeof value.channelId === "string" && value.channelId.trim()
      ? value.channelId.trim()
      : fallbackChannelId;
  const platform =
    typeof value.platform === "string" && value.platform.trim()
      ? value.platform.trim()
      : channelId.split(":")[0] || "feishu";
  const threadKey =
    typeof value.threadKey === "string" && value.threadKey.trim()
      ? value.threadKey.trim()
      : typeof value.replyToMessageId === "string" && value.replyToMessageId.trim()
        ? value.replyToMessageId.trim()
        : chatId;
  return {
    channelId,
    platform: platform as ChannelAddress["platform"],
    chatType,
    chatId,
    threadKey,
    ...(typeof value.replyToMessageId === "string" && value.replyToMessageId.trim()
      ? { replyToMessageId: value.replyToMessageId.trim() }
      : {}),
  };
}

/**
 * Reliable background consumer for SQLite `im_outbox`.
 *
 * - Drains due `pending` outbox records in FIFO order.
 * - Uses exponential backoff on transient channel/network/QPS failures.
 * - Caps retries at `maxAttempts` and surfaces permanent failures honestly
 *   (never silently drops failed deliveries).
 * - Recovers rows stranded in `sending` across process restarts.
 */
export class OperatorOutboxWorker {
  private readonly pollIntervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxAttempts: number;
  private readonly staleSendingMs: number;
  private readonly now: () => number;

  private timer: ReturnType<typeof setInterval> | null = null;
  private earlyTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;
  private stopped = false;

  constructor(private readonly opts: OperatorOutboxWorkerOptions) {
    this.pollIntervalMs = Math.max(500, opts.pollIntervalMs ?? 3_000);
    this.baseBackoffMs = Math.max(200, opts.baseBackoffMs ?? 5_000);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, opts.maxBackoffMs ?? 60_000);
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 6);
    this.staleSendingMs = Math.max(10_000, opts.staleSendingMs ?? 120_000);
    this.now = opts.now ?? (() => Date.now());
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.recoverStaleSending();
    this.timer = setInterval(() => {
      void this.flushDue().catch((error) => this.opts.reportError?.(error));
    }, this.pollIntervalMs);
    this.timer.unref?.();
    this.triggerSoon(50);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.earlyTimer) {
      clearTimeout(this.earlyTimer);
      this.earlyTimer = null;
    }
  }

  triggerSoon(delayMs = 50): void {
    if (this.stopped || this.earlyTimer) return;
    this.earlyTimer = setTimeout(() => {
      this.earlyTimer = null;
      if (this.stopped) return;
      void this.flushDue().catch((error) => this.opts.reportError?.(error));
    }, Math.max(0, delayMs));
    this.earlyTimer.unref?.();
  }

  recoverStaleSending(): number {
    const staleBefore = new Date(this.now() - this.staleSendingMs).toISOString();
    return this.opts.store.recoverStaleSendingOutbox(staleBefore);
  }

  async flushDue(limit = 20): Promise<OutboxFlushSummary> {
    if (this.stopped || this.flushing) {
      return { processed: 0, sent: 0, retried: 0, failed: 0 };
    }
    this.flushing = true;
    const summary: OutboxFlushSummary = { processed: 0, sent: 0, retried: 0, failed: 0 };
    try {
      this.recoverStaleSending();
      const asOf = new Date(this.now()).toISOString();
      const due = this.opts.store.listDueOutbox(limit, asOf);
      for (const record of due) {
        if (this.stopped) break;
        summary.processed += 1;
        const outcome = await this.deliverRecord(record);
        if (outcome === "sent") summary.sent += 1;
        else if (outcome === "retried") summary.retried += 1;
        else summary.failed += 1;
      }
      return summary;
    } finally {
      this.flushing = false;
    }
  }

  private computeNextAttemptIso(attemptNumber: number): string {
    const exp = Math.max(0, attemptNumber - 1);
    const delayMs = Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, exp));
    return new Date(this.now() + delayMs).toISOString();
  }

  private async deliverRecord(record: OutboxRecord): Promise<"sent" | "retried" | "failed"> {
    const nextAttempts = record.attempts + 1;
    this.opts.store.updateOutboxStatus(record.id, "sending", {
      attempts: nextAttempts,
      lastError: record.lastError ?? null,
    });

    try {
      const adapter = this.opts.registry.get(record.channelId);
      if (!adapter) {
        throw new Error(`未找到通道适配器：${record.channelId}`);
      }
      const status = adapter.getStatus();
      if (status.state !== "connected") {
        throw new Error(`通道 ${record.channelId} 当前状态为 ${status.state}，尚未就绪`);
      }

      const payload = record.payload;
      const sendOpts = isRecord(payload.opts) ? (payload.opts as OutboundSendOptions) : undefined;
      const jobId = typeof payload.jobId === "string" && payload.jobId.trim() ? payload.jobId.trim() : undefined;

      if (record.opType === "reaction") {
        const messageId = typeof payload.messageId === "string" ? payload.messageId.trim() : "";
        const emoji = typeof payload.emoji === "string" ? (payload.emoji.trim() as ReactionEmoji) : "get";
        if (!messageId) {
          throw new Error("Outbox reaction 缺少 messageId。");
        }
        await this.opts.registry.addReactionIfSupported(record.channelId, messageId, emoji);
      } else if (record.opType === "patch_card") {
        const cardMessageId =
          typeof payload.cardMessageId === "string" ? payload.cardMessageId.trim() : "";
        const card = isRecord(payload.card) ? (payload.card as unknown as OutboundCardSpec) : null;
        if (!cardMessageId || !card) {
          throw new Error("Outbox patch_card 缺少 cardMessageId 或 card。");
        }
        await this.opts.registry.patchCard(record.channelId, cardMessageId, card);
      } else if (record.opType === "send_card") {
        const address = asChannelAddress(payload.address, record.channelId);
        const card = isRecord(payload.card) ? (payload.card as unknown as OutboundCardSpec) : null;
        if (!address || !card) {
          throw new Error("Outbox send_card 缺少 address 或 card。");
        }
        if (adapter.capabilities.interactiveCards) {
          const sent = await this.opts.registry.sendCard(
            address,
            card,
            sendOpts ?? { replyInThread: Boolean(address.inThread) },
          );
          if (jobId && sent.messageId) {
            this.opts.onCardSentForJob?.(jobId, sent.messageId);
          }
        } else {
          const fallbackText =
            typeof payload.text === "string" && payload.text.trim()
              ? payload.text
              : `${card.title}\n${card.markdownBody}`;
          await this.opts.registry.sendText(address, fallbackText, sendOpts);
        }
      } else if (record.opType === "send_message") {
        const address = asChannelAddress(payload.address, record.channelId);
        const text = typeof payload.text === "string" ? payload.text : "";
        if (!address || !text.trim()) {
          throw new Error("Outbox send_message 缺少 address 或 text。");
        }
        await this.opts.registry.sendText(address, text, sendOpts);
      } else {
        throw new Error(`不支持的 Outbox 操作类型：${String(record.opType)}`);
      }

      this.opts.store.updateOutboxStatus(record.id, "sent", {
        attempts: nextAttempts,
        lastError: null,
      });
      return "sent";
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (nextAttempts >= this.maxAttempts) {
        this.opts.store.updateOutboxStatus(record.id, "failed", {
          attempts: nextAttempts,
          lastError: errorMessage,
        });
        this.opts.onPermanentFailure?.(
          { ...record, status: "failed", attempts: nextAttempts, lastError: errorMessage },
          errorMessage,
        );
        this.opts.reportError?.(
          new Error(`Outbox ${record.id}（${record.opType}）已达最大重试次数（${this.maxAttempts}）失败：${errorMessage}`),
        );
        return "failed";
      }

      const nextAttemptAt = this.computeNextAttemptIso(nextAttempts);
      this.opts.store.updateOutboxStatus(record.id, "pending", {
        attempts: nextAttempts,
        nextAttemptAt,
        lastError: errorMessage,
      });
      return "retried";
    }
  }
}
