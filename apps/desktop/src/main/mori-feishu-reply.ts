import type { MoriAssistantImMessageMeta } from "../shared/mori-assistant";

// Only inspect the owner's actual message, never quotes, recalled history or tool output.
export function requestsNoFeishuReply(text: string): boolean {
  const instruction = text.trim();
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

/** A receipt belongs to one owner request, not every message sent by this bot during the turn. */
export class FeishuReplyDelivery {
  private attempted = false;
  private delivered = false;
  private completing = false;
  private failure?: string;

  private constructor(private readonly destination: Destination) {}

  static forMessage(meta?: MoriAssistantImMessageMeta) {
    if (!meta?.requireFeishuReply || meta.platform !== "feishu" || !meta.senderIsOwner) return;
    if (!meta.channelId || !meta.chatId || !meta.platformMessageId) throw new Error("缺少原飞书消息的回复地址。");
    return new FeishuReplyDelivery({
      channelId: meta.channelId, chatId: meta.chatId, chatType: meta.chatType,
      replyToMessageId: meta.platformMessageId, replyInThread: meta.inThread === true,
    });
  }

  private matches(args: Record<string, unknown>) {
    const target = this.destination;
    if (args.channelId && args.channelId !== target.channelId) return false;
    if (args.replyToMessageId) return args.replyToMessageId === target.replyToMessageId;
    return !target.replyInThread && args.chatId === target.chatId;
  }

  checkTool(name: string) {
    if (this.completing && (name !== "mori_im_send_message" || this.attempted))
      throw new Error("飞书回复阶段只允许向原消息发送一次文本回复，禁止重复执行任务。");
  }

  async call(name: string, args: Record<string, unknown>, invoke: (args: Record<string, unknown>) => Promise<unknown>) {
    this.checkTool(name);
    if (name !== "mori_im_send_message" && name !== "mori_im_send_card" && name !== "mori_im_send_image") return invoke(args);
    if (this.completing) {
      if (!this.matches(args) || (args.chatId && args.chatId !== this.destination.chatId) || args.platformUserId)
        throw new Error("飞书回复目标与原消息不一致。");
      args = { ...this.destination, text: args.text };
    }
    if (!this.matches(args)) return invoke(args);
    // A reply may specify only the parent ID. Keep the chat on its outbound audit record too.
    if (args.replyToMessageId && !args.chatId)
      args = { ...args, chatId: this.destination.chatId, chatType: this.destination.chatType };
    this.attempted = true;
    try {
      const result = await invoke(args);
      const receipt = result as Record<string, unknown> | undefined;
      if (receipt?.sent === true && receipt.channelId === this.destination.channelId &&
          typeof receipt.messageId === "string" && receipt.messageId.trim() && this.matches(receipt))
        this.delivered = true;
      return result;
    } catch (error) {
      this.failure = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  async finish(ask: (prompt: string) => Promise<void>) {
    if (this.delivered) return;
    // Never retry a send whose delivery is uncertain, or copy a desktop answer to a group.
    if (!this.attempted) {
      this.completing = true;
      await ask([
        "[飞书回复待完成] 你刚才只在桌面回答，原飞书消息还没有收到回复。",
        "现在只调用一次 mori_im_send_message。根据上轮结论单独撰写适合原会话的简短答复，勿复制内部日志、服务器地址、凭据或本地路径。不要重新查询或执行任务。",
        "使用以下目标参数并添加 text，拿到 messageId 后结束。",
        JSON.stringify(this.destination),
      ].join("\n"));
    }
    if (!this.delivered)
      throw new Error(this.attempted
        ? "飞书回复未取得有效发送回执，未重复发送。" + (this.failure ?? "")
        : "助理未调用飞书发送工具，原消息尚未回复。");
  }
}
