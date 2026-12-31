import type {
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelCapabilities,
  IMChannelHandlers,
} from "../shared/im-channel";
import type { MoriAssistantWechat } from "./mori-assistant-wechat";

export const WECHAT_CAPABILITIES: IMChannelCapabilities = {
  reactions: false,
  typingIndicator: true,
  threads: false,
  interactiveCards: false,
  cardUpdateInPlace: false,
  groupChat: false,
  mentions: false,
  directMessageByUser: false,
  userDirectory: false,
  sharedChatMembers: false,
  richAttachments: false,
  recallMessage: false,
  urgentMessage: false,
};

/**
 * Thin adapter wrapping the existing MoriAssistantWechat channel so WeChat participates
 * in IMChannelRegistry alongside Feishu without breaking existing WeChat QR/iLink behavior.
 */
export class WeChatIMAdapter implements IMChannelAdapter {
  readonly id: string;
  readonly platform = "wechat" as const;
  readonly capabilities: IMChannelCapabilities = WECHAT_CAPABILITIES;
  private handlers: IMChannelHandlers | undefined;

  constructor(
    private readonly wechat: MoriAssistantWechat,
    channelId = "wechat:default",
  ) {
    this.id = channelId;
  }

  getStatus(): ChannelRuntimeStatus {
    const raw = this.wechat.status;
    const state: ChannelRuntimeStatus["state"] =
      raw.status === "connected"
        ? "connected"
        : raw.status === "waiting"
          ? "connecting"
          : raw.status === "error"
            ? "error"
            : "disconnected";
    return {
      channelId: this.id,
      platform: "wechat",
      state,
      ...(raw.error ? { error: raw.error } : {}),
    };
  }

  async start(handlers: IMChannelHandlers): Promise<void> {
    this.handlers = handlers;
    this.handlers.onStatusChanged(this.getStatus());
  }

  async stop(): Promise<void> {
    this.handlers?.onStatusChanged({
      channelId: this.id,
      platform: "wechat",
      state: "disconnected",
    });
  }

  async sendText(address: ChannelAddress, text: string): Promise<{ messageId: string }> {
    const id = `wechat-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await this.wechat.enqueueNotification(text, address.replyToMessageId, id);
    return { messageId: id };
  }
}
