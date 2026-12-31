import path from "node:path";
import type {
  CardActionResponse,
  ChannelAddress,
  ChannelChatSummary,
  ChannelRuntimeStatus,
  DownloadedInboundFile,
  IMChannelAdapter,
  IMChannelHandlers,
  InboundFileDownloadOptions,
  MemberSyncResult,
  NormalizedCardAction,
  NormalizedInboundMessage,
  NormalizedInboundRecall,
  OutboundCardSpec,
  OutboundFileSource,
  OutboundImageSource,
  OutboundSendOptions,
  ReactionEmoji,
  UrgentMessageResult,
  UrgentMessageType,
} from "../shared/im-channel";

function formatOutboundImagePreview(image: OutboundImageSource): string {
  const local = image.path?.trim();
  if (local) {
    const base = path.basename(local);
    return base ? `[图片] ${base}` : "[图片]";
  }
  const remote = image.url?.trim();
  if (remote) {
    try {
      const parsed = new URL(remote);
      const base = path.basename(parsed.pathname);
      return base && base !== "/" ? `[图片] ${base}` : "[图片]";
    } catch {
      return "[图片]";
    }
  }
  return "[图片]";
}

function formatOutboundFilePreview(file: OutboundFileSource): string {
  const display = file.fileName?.trim() || path.basename(file.path.trim());
  return display ? `[文件] ${display}` : "[文件]";
}

export interface OutboundAuditEvent {
  action: "send_text" | "send_card" | "send_image" | "send_file" | "patch_card" | "send_direct" | "recall" | "urgent";
  channelId: string;
  platformMessageId: string;
  chatType?: "direct" | "group";
  chatId?: string;
  replyToMessageId?: string;
  msgType?: "text" | "card" | "image" | "file";
  contentPreview?: string;
}

export interface IMChannelRegistryCallbacks {
  onMessage(message: NormalizedInboundMessage): Promise<void>;
  onRecall?(recall: NormalizedInboundRecall): Promise<void>;
  onCardAction(action: NormalizedCardAction): Promise<CardActionResponse>;
  onStatusChanged(status: ChannelRuntimeStatus): void;
  onOutboundAudit?(event: OutboundAuditEvent): void;
}

/**
 * Platform-agnostic registry of IMChannelAdapters.
 * Enforces explicit capability checks without faking unsupported platform features.
 */
export class IMChannelRegistry {
  private readonly adapters = new Map<string, IMChannelAdapter>();
  private readonly started = new Set<string>();

  constructor(private readonly callbacks: IMChannelRegistryCallbacks) {}

  register(adapter: IMChannelAdapter): void {
    if (this.adapters.has(adapter.id)) {
      throw new Error(`IM 通道已注册：${adapter.id}`);
    }
    this.adapters.set(adapter.id, adapter);
  }

  unregister(channelId: string): void {
    if (this.started.has(channelId)) {
      throw new Error(`请先停止 IM 通道 ${channelId} 再注销。`);
    }
    this.adapters.delete(channelId);
  }

  get(channelId: string): IMChannelAdapter | undefined {
    return this.adapters.get(channelId);
  }

  require(channelId: string): IMChannelAdapter {
    const adapter = this.adapters.get(channelId);
    if (!adapter) throw new Error(`IM 通道未注册：${channelId}`);
    return adapter;
  }

  list(): IMChannelAdapter[] {
    return [...this.adapters.values()];
  }

  async startChannel(channelId: string): Promise<void> {
    const adapter = this.require(channelId);
    if (this.started.has(channelId)) return;
    const handlers: IMChannelHandlers = {
      onMessage: (message) => this.callbacks.onMessage(message),
      ...(this.callbacks.onRecall ? { onRecall: (recall) => this.callbacks.onRecall!(recall) } : {}),
      onCardAction: (action) => this.callbacks.onCardAction(action),
      onStatusChanged: (status) => this.callbacks.onStatusChanged(status),
    };
    await adapter.start(handlers);
    this.started.add(channelId);
  }

  async stopChannel(channelId: string): Promise<void> {
    const adapter = this.adapters.get(channelId);
    if (!adapter || !this.started.has(channelId)) return;
    try {
      await adapter.stop();
    } finally {
      this.started.delete(channelId);
    }
  }

  async stopAll(): Promise<void> {
    const ids = [...this.started];
    await Promise.allSettled(ids.map((id) => this.stopChannel(id)));
  }

  async notifySystemResume(): Promise<void> {
    const active = [...this.started]
      .map((id) => this.adapters.get(id))
      .filter((adapter): adapter is IMChannelAdapter => Boolean(adapter?.onSystemResume));
    await Promise.allSettled(active.map((adapter) => adapter.onSystemResume!()));
  }

  async addReactionIfSupported(
    channelId: string,
    messageId: string,
    emoji: ReactionEmoji,
  ): Promise<boolean> {
    const adapter = this.require(channelId);
    if (!adapter.capabilities.reactions || !adapter.addReaction) return false;
    await adapter.addReaction(messageId, emoji);
    return true;
  }

  async sendText(
    address: ChannelAddress,
    text: string,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }> {
    const adapter = this.require(address.channelId);
    if (opts?.mentions && opts.mentions.length > 0 && !adapter.capabilities.mentions) {
      throw new Error(`通道 ${address.channelId}（${adapter.platform}）不支持 @提及成员能力。`);
    }
    const replyInThread =
      (opts?.replyInThread ?? address.inThread === true) && adapter.capabilities.threads;
    const res = await adapter.sendText(address, text, {
      replyInThread,
      ...(opts?.mentions && opts.mentions.length > 0 ? { mentions: opts.mentions } : {}),
      ...(opts?.deliveryUuid ? {deliveryUuid:opts.deliveryUuid}:{}),
      ...(opts?.assertBeforeSend?{assertBeforeSend:opts.assertBeforeSend}:{}),
    });
    if (res.messageId) {
      this.callbacks.onOutboundAudit?.({
        action: "send_text",
        channelId: address.channelId,
        platformMessageId: res.messageId,
        chatType: address.chatType,
        chatId: address.chatId,
        ...(address.replyToMessageId ? { replyToMessageId: address.replyToMessageId } : {}),
        msgType: "text",
        contentPreview: text.slice(0, 1200),
      });
    }
    return res;
  }

  async sendCard(
    address: ChannelAddress,
    card: OutboundCardSpec,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }> {
    const adapter = this.require(address.channelId);
    if (!adapter.capabilities.interactiveCards || !adapter.sendCard) {
      throw new Error(`通道 ${address.channelId}（${adapter.platform}）不支持交互卡片能力。`);
    }
    if (opts?.mentions && opts.mentions.length > 0 && !adapter.capabilities.mentions) {
      throw new Error(`通道 ${address.channelId}（${adapter.platform}）不支持 @提及成员能力。`);
    }
    const replyInThread =
      (opts?.replyInThread ?? address.inThread === true) && adapter.capabilities.threads;
    const res = await adapter.sendCard(address, card, {
      replyInThread,
      ...(opts?.mentions && opts.mentions.length > 0 ? { mentions: opts.mentions } : {}),
      ...(opts?.deliveryUuid ? {deliveryUuid:opts.deliveryUuid}:{}),
      ...(opts?.assertBeforeSend?{assertBeforeSend:opts.assertBeforeSend}:{}),
    });
    if (res.messageId) {
      this.callbacks.onOutboundAudit?.({
        action: "send_card",
        channelId: address.channelId,
        platformMessageId: res.messageId,
        chatType: address.chatType,
        chatId: address.chatId,
        ...(address.replyToMessageId ? { replyToMessageId: address.replyToMessageId } : {}),
        msgType: "card",
        contentPreview: `[卡片] ${card.title}: ${card.markdownBody}`.slice(0, 1200),
      });
    }
    return res;
  }

  async sendImage(
    address: ChannelAddress,
    image: OutboundImageSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; imageKey?: string }> {
    const adapter = this.require(address.channelId);
    if (!adapter.capabilities.richAttachments || !adapter.sendImage) {
      throw new Error(`通道 ${address.channelId}（${adapter.platform}）不支持发送图片能力。`);
    }
    const replyInThread =
      (opts?.replyInThread ?? address.inThread === true) && adapter.capabilities.threads;
    const res = await adapter.sendImage(address, image, { replyInThread, ...(opts?.deliveryUuid?{deliveryUuid:opts.deliveryUuid}:{}),...(opts?.assertBeforeSend?{assertBeforeSend:opts.assertBeforeSend}:{}),...(opts?.approvedAttachmentSha256?{approvedAttachmentSha256:opts.approvedAttachmentSha256}:{}) });
    if (res.messageId) {
      this.callbacks.onOutboundAudit?.({
        action: "send_image",
        channelId: address.channelId,
        platformMessageId: res.messageId,
        chatType: address.chatType,
        chatId: address.chatId,
        ...(address.replyToMessageId ? { replyToMessageId: address.replyToMessageId } : {}),
        msgType: "image",
        contentPreview: formatOutboundImagePreview(image).slice(0, 1200),
      });
    }
    return res;
  }

  async sendFile(
    address: ChannelAddress,
    file: OutboundFileSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; fileKey?: string; fileName?: string }> {
    const adapter = this.require(address.channelId);
    if (!adapter.capabilities.richAttachments || !adapter.sendFile) {
      throw new Error(`通道 ${address.channelId}（${adapter.platform}）不支持发送文件能力。`);
    }
    const replyInThread =
      (opts?.replyInThread ?? address.inThread === true) && adapter.capabilities.threads;
    const res = await adapter.sendFile(address, file, { replyInThread, ...(opts?.deliveryUuid?{deliveryUuid:opts.deliveryUuid}:{}),...(opts?.assertBeforeSend?{assertBeforeSend:opts.assertBeforeSend}:{}),...(opts?.approvedAttachmentSha256?{approvedAttachmentSha256:opts.approvedAttachmentSha256}:{}) });
    if (res.messageId) {
      this.callbacks.onOutboundAudit?.({
        action: "send_file",
        channelId: address.channelId,
        platformMessageId: res.messageId,
        chatType: address.chatType,
        chatId: address.chatId,
        ...(address.replyToMessageId ? { replyToMessageId: address.replyToMessageId } : {}),
        msgType: "file",
        contentPreview: formatOutboundFilePreview({
          path: file.path,
          ...(res.fileName || file.fileName ? { fileName: res.fileName ?? file.fileName } : {}),
        }).slice(0, 1200),
      });
    }
    return res;
  }

  async patchCard(channelId: string, cardMessageId: string, card: OutboundCardSpec): Promise<void> {
    const adapter = this.require(channelId);
    if (!adapter.capabilities.cardUpdateInPlace || !adapter.patchCard) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持原地更新卡片能力。`);
    }
    await adapter.patchCard(cardMessageId, card);
    this.callbacks.onOutboundAudit?.({
      action: "patch_card",
      channelId,
      platformMessageId: cardMessageId,
      msgType: "card",
      contentPreview: `[更新卡片] ${card.title}: ${card.markdownBody}`.slice(0, 1200),
    });
  }

  async recallMessage(channelId: string, messageId: string): Promise<void> {
    const adapter = this.require(channelId);
    if (!adapter.capabilities.recallMessage || !adapter.recallMessage) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持撤回消息能力。`);
    }
    await adapter.recallMessage(messageId);
    this.callbacks.onOutboundAudit?.({
      action: "recall",
      channelId,
      platformMessageId: messageId,
    });
  }

  async urgentMessage(
    channelId: string,
    messageId: string,
    userIds: readonly string[],
    urgentType: UrgentMessageType = "app",
  ): Promise<UrgentMessageResult> {
    const adapter = this.require(channelId);
    if (!adapter.capabilities.urgentMessage || !adapter.urgentMessage) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持消息加急能力。`);
    }
    const result = await adapter.urgentMessage(messageId, userIds, urgentType);
    this.callbacks.onOutboundAudit?.({
      action: "urgent",
      channelId,
      platformMessageId: messageId,
    });
    return result;
  }

  async sendDirectToUser(
    channelId: string,
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec; image?: OutboundImageSource; file?: OutboundFileSource; deliveryUuid?:string; assertBeforeSend?:()=>void; approvedAttachmentSha256?:string },
  ): Promise<{ messageId: string; imageKey?: string; fileKey?: string; fileName?: string }> {
    const adapter = this.require(channelId);
    if (!adapter.capabilities.directMessageByUser || !adapter.sendDirectToUser) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持主动私聊指定用户。`);
    }
    if (payload.card && !adapter.capabilities.interactiveCards) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持交互卡片能力。`);
    }
    if ((payload.image || payload.file) && !adapter.capabilities.richAttachments) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持发送附件能力。`);
    }
    const res = await adapter.sendDirectToUser(platformUserId, payload);
    if (res.messageId) {
      this.callbacks.onOutboundAudit?.({
        action: "send_direct",
        channelId,
        platformMessageId: res.messageId,
        chatType: "direct",
        chatId: platformUserId,
        msgType: payload.card ? "card" : payload.file ? "file" : payload.image ? "image" : "text",
        contentPreview: (payload.card
          ? `[私聊卡片] ${payload.card.title}: ${payload.card.markdownBody}`
          : payload.file
            ? `[私聊文件] ${formatOutboundFilePreview({
                path: payload.file.path,
                ...(res.fileName || payload.file.fileName ? { fileName: res.fileName ?? payload.file.fileName } : {}),
              }).replace(/^\[文件\]\s*/, "")}`.trim()
            : payload.image
              ? `[私聊图片] ${formatOutboundImagePreview(payload.image).replace(/^\[图片\]\s*/, "")}`.trim()
              : payload.text ?? ""
        ).slice(0, 1200),
      });
    }
    return res;
  }

  async syncMembers(channelId: string): Promise<MemberSyncResult> {
    const adapter = this.require(channelId);
    if ((!adapter.capabilities.userDirectory && !adapter.capabilities.sharedChatMembers) || !adapter.syncMembers) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持成员同步能力。`);
    }
    return adapter.syncMembers();
  }

  async listChats(channelId: string): Promise<ChannelChatSummary[]> {
    const adapter = this.require(channelId);
    if (!adapter.capabilities.groupChat || !adapter.listChats) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）不支持群列表查询能力。`);
    }
    return adapter.listChats();
  }

  async downloadInboundImage(
    channelId: string,
    messageId: string,
    fileKey: string,
  ): Promise<{ bytes: Buffer; mimeType?: string }> {
    const adapter = this.require(channelId);
    if (!adapter.downloadInboundImage) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）暂不支持下载入站图片。`);
    }
    return adapter.downloadInboundImage(messageId, fileKey);
  }

  async downloadInboundFile(
    channelId: string,
    messageId: string,
    fileKey: string,
    options: InboundFileDownloadOptions,
  ): Promise<DownloadedInboundFile> {
    const adapter = this.require(channelId);
    if (!adapter.downloadInboundFile) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）暂不支持下载入站文件。`);
    }
    return adapter.downloadInboundFile(messageId, fileKey, options);
  }

  async testConnection(channelId: string): Promise<{ ok: true; botName?: string; botOpenId?: string; detail: string }> {
    const adapter = this.require(channelId);
    if (!adapter.testConnection) {
      throw new Error(`通道 ${channelId}（${adapter.platform}）未实现连接测试。`);
    }
    return adapter.testConnection();
  }
}
