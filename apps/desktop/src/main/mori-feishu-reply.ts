import type { MoriAssistantImMessageMeta, MoriFeishuBusinessReply } from "../shared/mori-assistant";
import type { AssistantWorkItemRecord } from "../shared/im-operator";
import { parseWorkUpdates, workUpdatePrompt, type WorkUpdate } from "./mori-feishu-work";
import { redactThreadError } from "./mori-thread-errors";

const MAX_FEISHU_FAILURE_REASON_CHARS = 300;
const FEISHU_REPLY_NOT_DISPATCHED = Symbol.for("mori.feishuReplyNotDispatched");

export function markFeishuReplyNotDispatched<T extends Error>(error: T): T {
  (error as T & { [FEISHU_REPLY_NOT_DISPATCHED]?: boolean })[FEISHU_REPLY_NOT_DISPATCHED] = true;
  return error;
}

export function isFeishuReplyNotDispatchedError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      (error as { [FEISHU_REPLY_NOT_DISPATCHED]?: unknown })[FEISHU_REPLY_NOT_DISPATCHED] === true,
  );
}

export function sanitizeFeishuFailureReason(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const redacted = redactThreadError(raw).message
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!redacted) return "未知错误";
  return redacted.length > MAX_FEISHU_FAILURE_REASON_CHARS
    ? `${redacted.slice(0, MAX_FEISHU_FAILURE_REASON_CHARS)}…`
    : redacted;
}

export function formatFeishuAssistantFailureNotice(error: unknown): string {
  const reason = sanitizeFeishuFailureReason(error);
  return `本轮处理异常中断：${reason}\n原消息已保留；执行或投递结果未确认时请先核对事项状态，无需重复发送。`;
}

export function formatFeishuFollowUpFailureNotice(title: string, error: unknown): string {
  const reason = sanitizeFeishuFailureReason(error);
  return `跟进事项 ${title} 检查时异常中断：${reason}\n请在原事项查看待核对状态；不要自动重做已执行的动作。`;
}

// Only inspect the owner's actual message, never quotes, recalled history or tool output.
export function requestsNoFeishuReply(text: string): boolean {
  // Literal examples/quoted or pasted material are not the owner's new
  // delivery instruction. Only recognize standalone direct no-reply clauses.
  const instruction=text.replace(/```[\s\S]*?```/g," ").replace(/`[^`]*`/g," ")
    .replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"\r\n]*"/g," ").trim();
  return /(?:^|[，,。！!；;\s])(?:请)?(?:不用|不需要|无需|不要|别)(?:再)?(?:在|给|往|向|通过|去)?(?:飞书群?|群|原群|本群|这里)?(?:里|中|内)?(?:回(?:复)?|发(?:送)?消息|通知)(?:我|消息)?(?:了)?(?:$|[，,。！!；;\s])/u.test(instruction)
    || /只(?:需|要)?在桌面(?:端)?(?:回复|回答|显示)/u.test(instruction)
    || /^(?:no (?:reply|response) (?:needed|required)|(?:please )?do not reply)[.!]?$/i.test(instruction);
}

type Destination = {
  channelId: string;
  chatId: string;
  chatType: "direct" | "group";
  replyToMessageId: string;
  replyInThread: boolean;
};

interface WorkReview {
  items: AssistantWorkItemRecord[];
  apply(updates: WorkUpdate[], sourceRef: Record<string, unknown>): void;
}

/** A receipt belongs to one owner request, not every message sent by this bot during the turn. */
export class FeishuReplyDelivery {
  private uncertainAttempt = false;
  private completingAttempted = false;
  private delivered = false;
  private completing = false;
  private wakeReplyDeferred=false;
  private failure?: string;
  private preDispatchFailure?: string;

  private constructor(private destination: Destination, private readonly work?: WorkReview, private wakeMessageId?:string,private readonly taskResult=false,private readonly requiresCompletion=true) {}

  /** The native Get tool selected an exact, host-verified business message.
   * The selection alone never constitutes a send receipt. */
  bindWakeBusinessReply(proof:MoriFeishuBusinessReply,coverage?:unknown):boolean {
    if(this.taskResult||this.destination.chatType!=="group"||(!this.wakeMessageId&&this.delivered))return false;
    if(this.wakeMessageId&&this.destination.replyToMessageId!==proof.messageId){this.releaseWakeBusinessReply();return false;}
    this.wakeMessageId??=this.destination.replyToMessageId;
    this.destination={...this.destination,replyToMessageId:proof.messageId,replyInThread:false};
    this.observeWakeCoverage(coverage);
    return true;
  }
  releaseWakeBusinessReply(){
    if(!this.taskResult&&this.wakeMessageId){
      this.destination={...this.destination,replyToMessageId:this.wakeMessageId};
      this.wakeMessageId=undefined;this.wakeReplyDeferred=false;
    }
  }
  private observeWakeCoverage(value:unknown){
    if(!this.wakeMessageId||this.taskResult||!value||typeof value!=="object")return false;
    const receipt=value as Record<string,unknown>;
    if(receipt.replyToMessageId!==this.destination.replyToMessageId)return false;
    if(receipt.state==="sent"&&receipt.sent===true&&receipt.channelId===this.destination.channelId&&receipt.chatId===this.destination.chatId&&typeof receipt.messageId==="string"&&receipt.messageId.trim()){
      this.delivered=true;this.wakeReplyDeferred=false;return true;
    }
    if((receipt.state==="pending"||receipt.state==="unknown")&&receipt.sent===false){
      // No fictitious delivery: a distinct original turn/transport owns this
      // action. Do not synthesize a second reply or reissue an uncertain send.
      this.wakeReplyDeferred=true;
      if(receipt.state==="unknown")this.uncertainAttempt=true;
      return true;
    }
    return false;
  }

  get workPrompt() {
    return this.work?.items.length ? `\n\n${workUpdatePrompt(this.work.items)}` : "";
  }

  get isDelivered() {
    return this.delivered;
  }

  get hasUncertainAttempt() {
    return this.uncertainAttempt;
  }

  static forMessage(meta?: MoriAssistantImMessageMeta, work?: WorkReview) {
    if ((!meta?.requireFeishuReply && !meta?.agentChoosesReply) || meta.platform !== "feishu" || !meta.senderIsOwner ||
        meta.explicitNoFeishuReply || meta.topicResultReplyBlocked) return;
    if (!meta.channelId || !meta.chatId || !meta.platformMessageId) throw new Error("缺少原飞书消息的回复地址。");
    return new FeishuReplyDelivery({
      channelId: meta.channelId, chatId: meta.chatId, chatType: meta.chatType,
      replyToMessageId: meta.businessReplyTarget?.messageId??meta.platformMessageId, replyInThread: meta.businessReplyTarget?false:meta.inThread === true,
    }, work, meta.businessReplyTarget?meta.platformMessageId:undefined, meta.topicResultReply===true,
      meta.requireFeishuReply===true && (meta.topicResultReply===true || !meta.agentChoosesReply));
  }

  private matches(args: Record<string, unknown>) {
    const target = this.destination;
    if (args.channelId && args.channelId !== target.channelId) return false;
    if (args.replyToMessageId) return args.replyToMessageId === target.replyToMessageId;
    return !target.replyInThread && args.chatId === target.chatId;
  }

  checkTool(name: string) {
    if (this.completing && (name !== "mori_im_send_message" || this.completingAttempted))
      throw new Error("飞书回复阶段只允许向原消息发送一次文本回复，禁止重复执行任务。");
  }

  async call(name: string, args: Record<string, unknown>, invoke: (args: Record<string, unknown>) => Promise<unknown>) {
    this.checkTool(name);
    if (
      name !== "mori_im_send_message" &&
      name !== "mori_im_send_card" &&
      name !== "mori_im_send_image" &&
      name !== "mori_im_send_file"
    ) return invoke(args);
    const progressOnly = name === "mori_im_send_message" && args.progressOnly === true && !this.completing;
    if(this.wakeMessageId||this.taskResult){
      // The durable Outbox fences the same logical action/result even when
      // delivery is uncertain. Another factual reply or independent Agent
      // action is not a blanket source-message prohibition.
      if((args.channelId&&args.channelId!==this.destination.channelId)||(args.chatId&&args.chatId!==this.destination.chatId)||
         (args.chatType&&args.chatType!==this.destination.chatType)||args.platformUserId||
         (args.replyToMessageId&&args.replyToMessageId!==this.wakeMessageId&&args.replyToMessageId!==this.destination.replyToMessageId))
        throw new Error("任务结果只能发送到已经核实的原业务消息。");
      // Treat a send addressed to the pure @ as the same business reply.
      // Preserve attachment/content fields and force only the exact destination.
      args={...args,...this.destination};
    }
    // Review fields are local bookkeeping and must never reach an IM adapter.
    const { workUpdates, ...outbound } = args;
    args = outbound;
    if (this.completing) {
      if (!this.matches(args) || (args.chatId && args.chatId !== this.destination.chatId) || args.platformUserId)
        throw new Error("飞书回复目标与原消息不一致。");
      args = { ...this.destination, text: args.text };
      this.completingAttempted = true;
    }
    if (!this.matches(args)) return invoke(args);
    // A reply may specify only the parent ID. Keep the chat on its outbound audit record too.
    if (args.replyToMessageId && !args.chatId)
      args = { ...args, chatId: this.destination.chatId, chatType: this.destination.chatType };
    const updates = this.work?.items.length && !progressOnly && name === "mori_im_send_message"
      ? parseWorkUpdates(workUpdates, this.work.items) : [];
    try {
      const result = await invoke(args);
      const receipt = result as Record<string, unknown> | undefined;
      if (receipt?.sent === true && receipt.channelId === this.destination.channelId &&
          typeof receipt.messageId === "string" && receipt.messageId.trim() && this.matches(receipt)) {
        if (!progressOnly||(this.wakeMessageId&&!this.taskResult)) this.delivered = true;
        if (updates.length) {
          try {
            this.work!.apply(updates, { ...this.destination, messageId: receipt.messageId });
          } catch (error) {
            throw new Error("飞书已发送，禁止重发。跟进清单未更新，请核对最新版本：" +
              (error instanceof Error ? error.message : String(error)));
          }
        }
      } else {
        this.uncertainAttempt = true;
      }
      return result;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (isFeishuReplyNotDispatchedError(error)) {
        this.preDispatchFailure = detail;
      } else {
        this.uncertainAttempt = true;
        this.failure = detail;
      }
      throw error;
    }
  }

  async finish(ask: (prompt: string) => Promise<void>) {
    if (this.delivered||this.wakeReplyDeferred) return;
    // No send was chosen by the ordinary Agent: silence is an actual outcome.
    // Only explicit result subscriptions or an observed, failed send intent
    // justify the old narrowly fenced final delivery recovery.
    if(!this.requiresCompletion&&!this.preDispatchFailure&&!this.uncertainAttempt)return;
    // Never retry a send whose delivery is uncertain, or copy a desktop answer to a group.
    // Pre-dispatch failures (such as image upload permission errors) never reached the message send API,
    // so allow a single text-only follow-up reply to explain the result to the original Feishu chat.
    if (!this.uncertainAttempt && !this.completingAttempted) {
      this.completing = true;
      try {
        const failureHint = this.preDispatchFailure
          ? `（此前调用发送工具在发出消息前已失败：${sanitizeFeishuFailureReason(this.preDispatchFailure)}）`
          : "";
        await ask([
          `[飞书回复待完成] 原飞书消息尚未收到最终答复${failureHint}。`,
          "现在只调用一次 mori_im_send_message。根据上轮结论单独撰写适合原会话的简短答复（如遇权限或参数受阻请直接说明原因），勿复制内部日志、服务器地址、凭据或本地路径。不要重新查询或执行任务。",
          "使用以下目标参数并添加 text，拿到 messageId 后结束。",
          JSON.stringify(this.destination) + this.workPrompt,
        ].join("\n"));
      } finally {
        this.completing = false;
      }
    }
    if (!this.delivered)
      throw new Error(this.uncertainAttempt
        ? "飞书回复未取得有效发送回执，未重复发送。" + (this.failure ?? "")
        : this.preDispatchFailure
          ? "飞书发送前失败，且未能完成文字回复：" + this.preDispatchFailure
          : "助理未调用飞书发送工具，原消息尚未回复。");
  }
}
