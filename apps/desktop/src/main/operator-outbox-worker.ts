import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { isFeishuReplyNotDispatchedError, markFeishuReplyNotDispatched } from "./mori-feishu-reply";
import type {
  ChannelAddress,
  OutboundCardSpec,
  OutboundImageSource,
  OutboundFileSource,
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
  onDeliveryState?: (record:OutboxRecord,state:"sent"|"unknown",messageId?:string)=>void;
  onCardSentForJob?: (jobId: string, messageId: string) => void;
  onPermanentFailure?: (record: OutboxRecord, errorMessage: string) => void;
  reportError?: (error: unknown) => void;
  /** Revalidates the original authority/subscription before network send. */
  authorizeSend?: (record:OutboxRecord)=>boolean|string;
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
    ...(value.inThread === true ? {inThread:true}:{}),
    ...(typeof value.platformThreadId==="string"?{platformThreadId:value.platformThreadId}:{}),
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
  private readonly deliveries=new Map<string,Promise<"sent"|"retried"|"failed">>();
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
      if(this.deliveries.size===0)this.recoverStaleSending();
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

  /** Explicit request to progress an already persisted intent. The durable CAS
   * prevents double sends against the periodic worker or repeated UI/model calls.
   */
  async deliverIntent(id:string):Promise<OutboxRecord|undefined>{
    const record=this.opts.store.getOutboxRecord(id);
    if(record?.status==="pending")await this.deliverRecord(record);
    else if(this.deliveries.has(id))await this.deliveries.get(id);
    return this.opts.store.getOutboxRecord(id);
  }
  private deliverRecord(record:OutboxRecord):Promise<"sent"|"retried"|"failed">{
    const current=this.deliveries.get(record.id);
    if(current)return current;
    const work=this.claimAndDeliver(record).finally(()=>this.deliveries.delete(record.id));
    this.deliveries.set(record.id,work);return work;
  }
  private reportDeliveryState(record:OutboxRecord,state:"sent"|"unknown",messageId?:string):void{
    try{this.opts.onDeliveryState?.(record,state,messageId);}catch(error){this.opts.reportError?.(error);}
  }
  private async claimAndDeliver(requested:OutboxRecord):Promise<"sent"|"retried"|"failed">{
    const record=this.opts.store.claimOutbox(requested.id,new Date(this.now()).toISOString());
    if(!record) return this.opts.store.getOutboxRecord(requested.id)?.status==="sent"?"sent":"retried";
    const nextAttempts=record.attempts;
    let started=false, messageId:string|undefined, fullReceipt:Record<string,unknown>|undefined;
    let uuidSafe=false, blockedReason:string|undefined;
    const assertAuthorized=()=>{
      const result=this.opts.authorizeSend?.(record);
      if(result===false||typeof result==="string"){
        blockedReason=typeof result==="string"?result:"原请求或通知地址授权已失效";
        throw markFeishuReplyNotDispatched(new Error(blockedReason));
      }
    };
    try {
      assertAuthorized();
      const adapter = this.opts.registry.get(record.channelId);
      if (!adapter) {
        throw new Error(`未找到通道适配器：${record.channelId}`);
      }
      const status = adapter.getStatus();
      if (status.state !== "connected") {
        throw new Error(`通道 ${record.channelId} 当前状态为 ${status.state}，尚未就绪`);
      }

      const payload = record.payload;
      uuidSafe=adapter.platform==="feishu" && (["send_message","send_card"].includes(record.opType)||
        (record.opType==="send_direct"&&!payload.image&&!payload.file)) && Boolean(record.intentKey);
      const attachment=(payload.image??payload.file) as {path?:string}|undefined;
      if(attachment?.path&&typeof payload.attachmentSha256==="string"){
        try{
          if(createHash("sha256").update(readFileSync(attachment.path)).digest("hex")!==payload.attachmentSha256)
            throw new Error("附件内容已变化，需重新审核");
        }catch(error){
          this.opts.store.updateOutboxStatus(record.id,"failed",{lastError:String(error)});return "failed";
        }
      }
      const age=this.now()-Date.parse(record.firstAttemptAt??record.updatedAt);
      if(uuidSafe && age>=3600_000 && record.attempts>1){
        this.opts.store.updateOutboxStatus(record.id,"unknown",{lastError:"超出飞书 UUID 去重窗口，须核对原消息送达"});
        this.reportDeliveryState(record,"unknown");
        return "failed";
      }
      const sendOpts:OutboundSendOptions={
        ...(isRecord(payload.opts)?payload.opts as OutboundSendOptions:{}),
        ...(adapter.platform==="feishu"&&record.intentKey?{deliveryUuid:createHash("sha256").update(record.id).digest("hex").slice(0,32)}:{}),
        assertBeforeSend:assertAuthorized,
        ...(typeof payload.attachmentSha256==="string"?{approvedAttachmentSha256:payload.attachmentSha256}:{}),
      };
      const jobId = typeof payload.jobId === "string" && payload.jobId.trim() ? payload.jobId.trim() : undefined;

      if (record.opType === "reaction") {
        const messageId = typeof payload.messageId === "string" ? payload.messageId.trim() : "";
        const emoji = typeof payload.emoji === "string" ? (payload.emoji.trim() as ReactionEmoji) : "get";
        if (!messageId) {
          throw new Error("Outbox reaction 缺少 messageId。");
        }
        started=true;
        await this.opts.registry.addReactionIfSupported(record.channelId, messageId, emoji);
      } else if (record.opType === "patch_card") {
        const cardMessageId =
          typeof payload.cardMessageId === "string" ? payload.cardMessageId.trim() : "";
        const card = isRecord(payload.card) ? (payload.card as unknown as OutboundCardSpec) : null;
        if (!cardMessageId || !card) {
          throw new Error("Outbox patch_card 缺少 cardMessageId 或 card。");
        }
        started=true;
        await this.opts.registry.patchCard(record.channelId, cardMessageId, card);
      } else if (record.opType === "send_card") {
        const address = asChannelAddress(payload.address, record.channelId);
        const card = isRecord(payload.card) ? (payload.card as unknown as OutboundCardSpec) : null;
        if (!address || !card) {
          throw new Error("Outbox send_card 缺少 address 或 card。");
        }
        if (adapter.capabilities.interactiveCards) {
          started=true;
          const sent = await this.opts.registry.sendCard(
            address,
            card,
            sendOpts ?? { replyInThread: Boolean(address.inThread) },
          );
          messageId=sent.messageId;
          if (!messageId) throw new Error("发送回执没有消息 ID");
          if (jobId && sent.messageId) {
            this.opts.onCardSentForJob?.(jobId, sent.messageId);
          }
        } else {
          const fallbackText =
            typeof payload.text === "string" && payload.text.trim()
              ? payload.text
              : `${card.title}\n${card.markdownBody}`;
          started=true;
          messageId=(await this.opts.registry.sendText(address, fallbackText, sendOpts)).messageId;
          if(!messageId)throw new Error("发送回执没有消息 ID");
        }
      } else if(record.opType==="send_image"||record.opType==="send_file"){
        const address=asChannelAddress(payload.address,record.channelId);
        if(!address)throw new Error("附件缺原发送地址");
        started=true;
        const res=record.opType==="send_image"
          ? await this.opts.registry.sendImage(address,payload.image as OutboundImageSource,sendOpts)
          : await this.opts.registry.sendFile(address,payload.file as OutboundFileSource,sendOpts);
        messageId=res.messageId;fullReceipt={...res};
        if(!messageId)throw new Error("附件发送回执无消息 ID");
      } else if(record.opType==="send_direct"){
        const platformUserId=String(payload.platformUserId??"");
        if(!platformUserId)throw new Error("私聊缺原收件人");
        started=true;
        const res=await this.opts.registry.sendDirectToUser(record.channelId,platformUserId,{
          ...(payload.text?{text:String(payload.text)}:{}),
          ...(payload.card?{card:payload.card as OutboundCardSpec}:{}),
          ...(payload.image?{image:payload.image as OutboundImageSource}:{}),
          ...(payload.file?{file:payload.file as OutboundFileSource}:{}),
          ...(sendOpts.deliveryUuid?{deliveryUuid:sendOpts.deliveryUuid}:{}),
          assertBeforeSend:assertAuthorized,
          ...(sendOpts.approvedAttachmentSha256?{approvedAttachmentSha256:sendOpts.approvedAttachmentSha256}:{}),
        });
        messageId=res.messageId;fullReceipt={...res};
        if(!messageId)throw new Error("私聊发送回执无消息 ID");
      } else if (record.opType === "send_message") {
        const address = asChannelAddress(payload.address, record.channelId);
        const text = typeof payload.text === "string" ? payload.text : "";
        if (!address || !text.trim()) {
          throw new Error("Outbox send_message 缺少 address 或 text。");
        }
        started=true;
        messageId=(await this.opts.registry.sendText(address, text, sendOpts)).messageId;
        if(!messageId)throw new Error("发送回执没有消息 ID");
      } else {
        throw new Error(`不支持的 Outbox 操作类型：${String(record.opType)}`);
      }

      this.opts.store.updateOutboxStatus(record.id, "sent", {
        attempts: nextAttempts,
        lastError: null,
        ...(messageId?{messageId}:{}),
        ...(fullReceipt?{receipt:fullReceipt}:{}),
      });
      this.reportDeliveryState(record,"sent",messageId);
      return "sent";
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const unknown=started && !isFeishuReplyNotDispatchedError(error);
      // A hold/revocation forbids another effect. If any earlier attempt could
      // have reached the platform, preserve uncertainty rather than say cancelled.
      const live=this.opts.authorizeSend?.(record);
      if(blockedReason||live===false||typeof live==="string"){
        const reason=blockedReason??(typeof live==="string"?live:"原请求或通知地址授权已失效");
        const status=unknown||nextAttempts>1?"unknown":"failed";
        this.opts.store.updateOutboxStatus(record.id,status,{lastError:reason});
        if(status==="unknown")this.reportDeliveryState(record,"unknown");
        return "failed";
      }
      // Only an intent that actually sent with the stable platform UUID may
      // retry ambiguous delivery within that API's documented window.
      if(unknown && (!uuidSafe || this.now()-Date.parse(record.firstAttemptAt??record.updatedAt)>=3600_000 || nextAttempts>=this.maxAttempts)){
        this.opts.store.updateOutboxStatus(record.id,"unknown",{lastError:errorMessage});
        this.reportDeliveryState(record,"unknown");
        this.opts.onPermanentFailure?.({...record,status:"unknown",lastError:errorMessage},errorMessage);
        return "failed";
      }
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
