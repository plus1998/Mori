import { matchSubtaskCommand } from "../shared/assistant-subtask";
import { randomUUID } from "node:crypto";
import type { NormalizedInboundMessage } from "../shared/im-channel";
import type {
  InboundEventIngestStatus,
  MessageBatchRecord,
  OperatorPolicyBundle,
  PrincipalRecord,
  PrincipalRole,
} from "../shared/im-operator";

export interface InboundCoordinatorFlowControl {
  debounceWindowMs: number;
  debounceMaxWaitMs: number;
  maxTriageConcurrency: number;
  nonOwnerRpmLimit: number;
  sleepBacklogThresholdMinutes: number;
}

export interface InboundEnqueueResult {
  status: "debouncing" | "queued" | "rate_limited" | "backlog_held";
  batchId?: string;
  ingestStatus: InboundEventIngestStatus;
  reason?: string;
}

interface PendingDebounceBucket {
  key: string;
  batch: MessageBatchRecord;
  principal: PrincipalRecord;
  latestMessage: NormalizedInboundMessage;
  firstArrivedMs: number;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

interface QueuedBatchItem {
  urgent?:boolean;
  batch: MessageBatchRecord;
  principal: PrincipalRecord;
  latestMessage: NormalizedInboundMessage;
}

export interface OperatorInboundCoordinatorDeps {
  ownerSubtaskControls?: boolean;
  colleagueSessions?: boolean;
  independentMessages?: boolean;
  getFlowControl(): InboundCoordinatorFlowControl;
  getPolicyRevision(): number;
  onBatchUpdated(batch: MessageBatchRecord): void;
  onDispatchBatch(
    batch: MessageBatchRecord,
    message: NormalizedInboundMessage,
    principal: PrincipalRecord,
  ): Promise<void>;
  now?: () => number;
}

function priorityForRole(role: PrincipalRole): 0 | 1 | 2 | 3 {
  if (role === "owner") return 0;
  if (role === "trusted") return 1;
  if (role === "colleague") return 2;
  return 3;
}

/**
 * Coordinates inbound message flow control:
 * - Sleep backlog guard (drops/holds stale messages older than sleepBacklogThresholdMinutes)
 * - Non-owner sliding-window RPM rate limiting
 * - Same-sender/same-thread debounce coalescing with hard max wait
 * - P0..P3 priority queue with reserved concurrency slot for Owner (P0)
 */
export class OperatorInboundCoordinator {
  private readonly buckets = new Map<string, PendingDebounceBucket>();
  private readonly queue: QueuedBatchItem[] = [];
  private readonly rpmWindows = new Map<string, number[]>();
  private readonly controls: QueuedBatchItem[] = [];
  private controlRunning = false;
  private activeTotal = 0;
  private activeNonOwner = 0;
  private closed = false;

  constructor(private readonly deps: OperatorInboundCoordinatorDeps) {}

  get busy():boolean{return this.activeTotal>0||this.queue.length>0||this.controlRunning;}

  private nowMs(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /**
   * Pre-check sleep backlog and non-owner RPM before creating/coalescing a batch.
   */
  checkPreGuards(
    message: NormalizedInboundMessage,
    principal: PrincipalRecord,
  ): { allowed: true } | { allowed: false; ingestStatus: "backlog_held" | "rate_limited"; reason: string } {
    const fc = this.deps.getFlowControl();
    const now = this.nowMs();

    // 1. Sleep backlog guard
    const occurredMs = Date.parse(message.occurredAt);
    if (Number.isFinite(occurredMs) && fc.sleepBacklogThresholdMinutes > 0) {
      const ageMinutes = (now - occurredMs) / 60_000;
      if (ageMinutes > fc.sleepBacklogThresholdMinutes) {
        return {
          allowed: false,
          ingestStatus: "backlog_held",
          reason: `消息产生于 ${Math.round(ageMinutes)} 分钟前（超过休眠积压保护阈值 ${fc.sleepBacklogThresholdMinutes} 分钟），已挂起避免误发。`,
        };
      }
    }

    // 2. Non-owner RPM sliding window (60 seconds)
    if (principal.role !== "owner") {
      const limit = principal.rateLimitRpm ?? fc.nonOwnerRpmLimit;
      const cutoff = now - 60_000;
      const timestamps = (this.rpmWindows.get(principal.id) ?? []).filter((ts) => ts > cutoff);
      if (timestamps.length >= limit) {
        this.rpmWindows.set(principal.id, timestamps);
        return {
          allowed: false,
          ingestStatus: "rate_limited",
          reason: `触发非主人频率限流（最近 1 分钟已达 ${limit} 条上限）。`,
        };
      }
      timestamps.push(now);
      this.rpmWindows.set(principal.id, timestamps);
    }

    return { allowed: true };
  }

  /**
   * Submit an already-persisted inbound event into debounce coalescing & priority scheduling.
   */
  submit(input: {
    eventId: string;
    message: NormalizedInboundMessage;
    principal: PrincipalRecord;
    batchId?: string;
    urgent?:boolean;
  }): { batch: MessageBatchRecord; coalesced: boolean } {
    if (this.closed) {
      throw new Error("OperatorInboundCoordinator 已关闭。");
    }

    const fc = this.deps.getFlowControl();
    const now = this.nowMs();
    const isoNow = new Date(now).toISOString();
    const key = [
      input.message.channelId,
      input.message.address.chatId,
      this.deps.colleagueSessions && input.principal.role !== "owner" &&
        !input.message.address.inThread && !input.message.rawMeta.parentId && !input.message.rawMeta.quotedMessageId
        ? "main" : input.message.address.threadKey,
      input.principal.id,
      input.message.senderPlatformId,
      // Do not merge ambient discussion with an explicit call for help.
      input.message.address.chatType === "group" && input.message.mentionedBot ? "mention" : "ordinary",
    ].join("::");

    const { message, principal } = input;
    const quote = message.rawMeta?.quotedMessageId && typeof message.rawMeta.quotedText === "string"
      ? message.rawMeta.quotedText : undefined;
    const control = this.deps.ownerSubtaskControls && principal.role === "owner" &&
      message.platform === "feishu" && !message.attachments.length &&
      !!matchSubtaskCommand(message.text, quote);
    const existing = !control && !this.deps.independentMessages && this.buckets.get(key);
    if (existing) {
      const nextText = [existing.batch.combinedText, input.message.text]
        .map((s) => s.trim())
        .filter(Boolean)
        .join("\n");
      existing.batch = {
        ...existing.batch,
        combinedText: nextText,
        attachments: [...existing.batch.attachments, ...input.message.attachments],
        eventIds: [...existing.batch.eventIds, input.eventId],
        updatedAt: isoNow,
      };
      existing.latestMessage = input.message;
      this.deps.onBatchUpdated(existing.batch);

      if (existing.timer) {
        clearTimeout(existing.timer);
        existing.timer = undefined;
      }
      const elapsed = now - existing.firstArrivedMs;
      const remainingCap = Math.max(0, fc.debounceMaxWaitMs - elapsed);
      const nextWait = Math.min(fc.debounceWindowMs, remainingCap);
      if (nextWait <= 0) {
        this.flushBucket(key);
      } else {
        existing.timer = setTimeout(() => this.flushBucket(key), nextWait);
      }
      return { batch: existing.batch, coalesced: true };
    }

    const batchId = input.batchId ?? `batch_${randomUUID()}`;
    const batch: MessageBatchRecord = {
      id: batchId,
      channelId: input.message.channelId,
      chatType: input.message.address.chatType,
      chatId: input.message.address.chatId,
      threadKey: input.message.address.threadKey,
      principalId: input.principal.id,
      priority: priorityForRole(input.principal.role),
      combinedText: input.message.text.trim(),
      attachments: [...input.message.attachments],
      eventIds: [input.eventId],
      status: !control && fc.debounceWindowMs > 0 ? "debouncing" : "queued",
      policyRevision: this.deps.getPolicyRevision(),
      createdAt: isoNow,
      updatedAt: isoNow,
    };

    this.deps.onBatchUpdated(batch);

    if (control) {
      // A steering or stop command must not merge with another message or wait for a model slot.
      this.controls.push({ batch, principal, latestMessage: message });
      this.pumpControl();
      return { batch, coalesced: false };
    }

    if (fc.debounceWindowMs <= 0 || this.deps.independentMessages) {
      this.enqueueReady({
        batch,
        principal: input.principal,
        latestMessage: input.message,
        ...(input.urgent?{urgent:true}:{}),
      });
      return { batch, coalesced: false };
    }

    const bucket: PendingDebounceBucket = {
      key,
      batch,
      principal: input.principal,
      latestMessage: input.message,
      firstArrivedMs: now,
    };
    const wait = Math.min(fc.debounceWindowMs, Math.max(0, fc.debounceMaxWaitMs));
    bucket.timer = setTimeout(() => this.flushBucket(key), wait);
    this.buckets.set(key, bucket);
    return { batch, coalesced: false };
  }

  /** Force-flush all pending debounce buckets (useful in tests or graceful drain). */
  flushAll(): void {
    for (const key of [...this.buckets.keys()]) {
      this.flushBucket(key);
    }
  }

  getStats(): {
    debouncing: number;
    queued: number;
    activeTotal: number;
    activeNonOwner: number;
  } {
    return {
      debouncing: this.buckets.size,
      queued: this.queue.length + this.controls.length,
      activeTotal: this.activeTotal + Number(this.controlRunning),
      activeNonOwner: this.activeNonOwner,
    };
  }

  close(): void {
    this.closed = true;
    for (const bucket of this.buckets.values()) {
      if (bucket.timer) clearTimeout(bucket.timer);
    }
    this.buckets.clear();
    this.queue.length = 0;
    this.controls.length = 0;
  }

  private flushBucket(key: string): void {
    const bucket = this.buckets.get(key);
    if (!bucket) return;
    if (bucket.timer) {
      clearTimeout(bucket.timer);
      bucket.timer = undefined;
    }
    this.buckets.delete(key);
    if (this.closed) return;

    const queuedBatch: MessageBatchRecord = {
      ...bucket.batch,
      status: "queued",
      updatedAt: new Date(this.nowMs()).toISOString(),
    };
    this.deps.onBatchUpdated(queuedBatch);
    this.enqueueReady({
      batch: queuedBatch,
      principal: bucket.principal,
      latestMessage: bucket.latestMessage,
    });
  }

  private enqueueReady(item: QueuedBatchItem): void {
    this.queue.push(item);
    this.queue.sort((a, b) => {
      if(Boolean(a.urgent)!==Boolean(b.urgent))return a.urgent?-1:1;
      if (a.batch.priority !== b.batch.priority) {
        return a.batch.priority - b.batch.priority;
      }
      return a.batch.createdAt.localeCompare(b.batch.createdAt);
    });
    this.pump();
  }

  private pumpControl(): void {
    if (this.closed || this.controlRunning) return;
    const item = this.controls.shift();
    if (!item) return;
    this.controlRunning = true;
    void this.deps.onDispatchBatch(item.batch, item.latestMessage, item.principal).finally(() => {
      this.controlRunning = false;
      this.pumpControl();
    });
  }

  private pump(): void {
    if (this.closed) return;
    const fc = this.deps.getFlowControl();
    const maxTotal = Math.max(1, fc.maxTriageConcurrency);
    // Reserve at least 1 slot exclusively for Owner (P0) when maxTotal >= 2
    const maxNonOwner = maxTotal >= 2 ? maxTotal - 1 : 1;

    while (this.activeTotal < maxTotal && this.queue.length > 0) {
      let nextIndex = -1;
      const aged=this.nowMs()-30_000;
      // Bounded aging means an ongoing stream of owner's work cannot starve a colleague.
      for(let i=0;i<this.queue.length;i++){
        const item=this.queue[i]!;
        if(item.batch.priority!==0 && this.activeNonOwner>=maxNonOwner)continue;
        if(Date.parse(item.batch.createdAt)<=aged &&
            (nextIndex<0 || Date.parse(item.batch.createdAt)<Date.parse(this.queue[nextIndex]!.batch.createdAt))) nextIndex=i;
      }
      if(nextIndex<0)nextIndex=this.queue.findIndex(item=>item.batch.priority===0||this.activeNonOwner<maxNonOwner);
      if (nextIndex === -1) break;

      const [next] = this.queue.splice(nextIndex, 1);
      if (!next) break;

      const isOwner = next.batch.priority === 0;
      this.activeTotal += 1;
      if (!isOwner) this.activeNonOwner += 1;

      void this.runItem(next, isOwner);
    }
  }

  private async runItem(item: QueuedBatchItem, isOwner: boolean): Promise<void> {
    try {
      await this.deps.onDispatchBatch(item.batch, item.latestMessage, item.principal);
    } finally {
      this.activeTotal = Math.max(0, this.activeTotal - 1);
      if (!isOwner) {
        this.activeNonOwner = Math.max(0, this.activeNonOwner - 1);
      }
      this.pump();
    }
  }
}

export function extractFlowControl(policy: OperatorPolicyBundle): InboundCoordinatorFlowControl {
  return {
    debounceWindowMs: policy.flowControl.debounceWindowMs,
    debounceMaxWaitMs: policy.flowControl.debounceMaxWaitMs,
    maxTriageConcurrency: policy.flowControl.maxTriageConcurrency,
    nonOwnerRpmLimit: policy.flowControl.nonOwnerRpmLimit,
    sleepBacklogThresholdMinutes: policy.flowControl.sleepBacklogThresholdMinutes,
  };
}
