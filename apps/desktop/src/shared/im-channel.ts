export const IM_PLATFORMS = ["feishu", "wechat"] as const;
export type IMPlatform = (typeof IM_PLATFORMS)[number];

export type IMChatType = "direct" | "group";

export interface IMChannelCapabilities {
  reactions: boolean;
  typingIndicator: boolean;
  threads: boolean;
  interactiveCards: boolean;
  cardUpdateInPlace: boolean;
  groupChat: boolean;
  mentions: boolean;
  directMessageByUser: boolean;
  userDirectory: boolean;
  /** Pull member names & tenant_key from shared (including external) group chats. */
  sharedChatMembers: boolean;
  richAttachments: boolean;
  /** Recall / delete a message previously sent by the bot. */
  recallMessage: boolean;
  /** Send an urgent / buzz notification for a message previously sent by the bot. */
  urgentMessage: boolean;
}

export type UrgentMessageType = "app" | "sms" | "phone";

export interface UrgentMessageResult {
  urgentType: UrgentMessageType;
  /** Platform user IDs accepted for the urgent notification. */
  notifiedUserIds: string[];
  /** Platform user IDs rejected by the platform (invalid or not in chat). */
  invalidUserIds: string[];
}

export type OutboundMention =
  | { all: true }
  | { platformUserId: string; displayName?: string };

export interface OutboundSendOptions {
  replyInThread?: boolean;
  mentions?: OutboundMention[];
  /** Stable platform UUID for retries of the same outbox delivery intent. */
  deliveryUuid?: string;
  /** Host-only synchronous fence, rechecked immediately before transport; never serialized. */
  assertBeforeSend?: () => void;
  /** Digest of exact local bytes authorized for this outbound intent. */
  approvedAttachmentSha256?:string;
}

export interface ChannelAddress {
  channelId: string;
  platform: IMPlatform;
  chatType: IMChatType;
  chatId: string;
  /** Platform thread grouping key (e.g., Feishu thread_id || root_id || message_id; WeChat "dm"). */
  threadKey: string;
  replyToMessageId?: string;
  /**
   * True ONLY when the inbound message itself originated inside an existing
   * platform topic/thread (e.g. Feishu `message.thread_id` is non-empty).
   * Replies stay inside a topic ONLY when this is true and NEVER create a new topic.
   */
  inThread?: boolean;
  /** Platform-native topic/thread identifier (e.g. Feishu `omt_...`) when `inThread` is true. */
  platformThreadId?: string;
}

export type InboundAttachmentKind = "image" | "file" | "audio" | "video" | "unsupported";

export interface InboundFileDownloadOptions {
  /** Platform resource category (Feishu maps file/audio/video to "file", image to "image"). */
  resourceType?: "file" | "image";
  /** Optional file name hint from message metadata (sanitized before saving). */
  fileName?: string;
  /** Local directory to stream the downloaded file into. */
  saveToDir: string;
}

export interface DownloadedInboundFile {
  localPath: string;
  fileName: string;
  mimeType?: string;
  byteLength: number;
}

export interface NormalizedInboundAttachment {
  kind: InboundAttachmentKind;
  platformMessageId?: string;
  platformFileKey?: string;
  fileName?: string;
  mimeType?: string;
  localPath?: string;
  unsupportedReason?: string;
}

export interface NormalizedInboundMessage {
  channelId: string;
  platform: IMPlatform;
  platformEventId: string;
  platformMessageId: string;
  address: ChannelAddress;
  senderPlatformId: string;
  senderTenantKey?: string;
  /** Distinguishes human messages from bot/app messages (used for peer-bot collaboration & loop protection). */
  senderType?: "user" | "app" | "unknown";
  mentionedBot: boolean;
  text: string;
  attachments: NormalizedInboundAttachment[];
  occurredAt: string;
  rawMeta: Record<string, unknown>;
}

export interface NormalizedInboundRecall {
  channelId: string;
  platform: IMPlatform;
  platformMessageId: string;
  chatId: string;
  occurredAt: string;
  recallType: "message_owner" | "group_owner" | "group_manager" | "enterprise_manager" | "unknown";
}

export interface NormalizedCardAction {
  channelId: string;
  platform: IMPlatform;
  operatorPlatformId: string;
  cardMessageId: string;
  chatId: string;
  actionName: string;
  value: Record<string, unknown>;
  occurredAt: string;
}

export type OutboundCardTone = "blue" | "green" | "orange" | "red" | "grey";
export type OutboundCardButtonStyle = "primary" | "default" | "danger";

export interface OutboundCardButton {
  label: string;
  style: OutboundCardButtonStyle;
  actionName: string;
  value: Record<string, unknown>;
}

export interface OutboundCardSpec {
  title: string;
  tone: OutboundCardTone;
  markdownBody: string;
  buttons?: OutboundCardButton[];
}

export interface OutboundImageSource {
  /** Absolute local image file path. */
  path?: string;
  /** HTTP(S) image URL. */
  url?: string;
}

export interface OutboundFileSource {
  /** Absolute local file path. */
  path: string;
  /** Optional display file name shown in IM (defaults to basename of path). */
  fileName?: string;
}

export interface CardActionResponse {
  toast?: {
    type: "info" | "success" | "warning" | "error";
    content: string;
  };
}

export type ChannelConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface ChannelRuntimeStatus {
  channelId: string;
  platform: IMPlatform;
  state: ChannelConnectionState;
  lastConnectedAt?: string;
  error?: string;
  reconnectAttempts?: number;
}

export type MemberNameMissingReason =
  | "missing_user_base_scope"
  | "external_dm_no_shared_chat";

export interface SyncedChannelMember {
  platformUserId: string;
  unionId?: string;
  tenantKey?: string;
  isExternalTenant: boolean;
  rawName: string;
  avatarUrl?: string;
  departmentLabel?: string;
  sourceChatIds: string[];
  nameMissingReason?: MemberNameMissingReason;
}

export interface MemberSyncResult {
  members: SyncedChannelMember[];
  warnings: string[];
}

export interface ChannelChatSummary {
  chatId: string;
  name: string;
  isExternal: boolean;
  tenantKey?: string;
  memberCount?: number;
}

export type ReactionEmoji = "get" | "eyes" | "ok" | "done";

export interface IMChannelHandlers {
  onMessage(message: NormalizedInboundMessage): Promise<void>;
  onRecall?(recall: NormalizedInboundRecall): Promise<void>;
  onCardAction?(action: NormalizedCardAction): Promise<CardActionResponse>;
  onStatusChanged(status: ChannelRuntimeStatus): void;
}

export interface InboundMessageDetail {
  messageId: string;
  messageType: string;
  text: string;
  attachments: NormalizedInboundAttachment[];
}

export interface ReadInboundMessageOptions {
  /** Optional local directory lookup to resolve platform user IDs (e.g. Feishu open_id) to display names. */
  resolveSenderName?: (platformUserId: string) => string | undefined;
}

export interface IMChannelAdapter {
  readonly id: string;
  readonly platform: IMPlatform;
  readonly capabilities: IMChannelCapabilities;

  start(handlers: IMChannelHandlers): Promise<void>;
  stop(): Promise<void>;
  onSystemResume?(): Promise<void>;
  getStatus(): ChannelRuntimeStatus;
  /** Optional bot identity resolved from platform API (e.g. Feishu bot open_id & name). */
  getBotIdentity?(): { openId?: string; name?: string } | undefined;

  addReaction?(messageId: string, emoji: ReactionEmoji): Promise<void>;
  sendText(
    address: ChannelAddress,
    text: string,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }>;
  sendCard?(
    address: ChannelAddress,
    card: OutboundCardSpec,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }>;
  sendImage?(
    address: ChannelAddress,
    image: OutboundImageSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; imageKey?: string }>;
  sendFile?(
    address: ChannelAddress,
    file: OutboundFileSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; fileKey?: string; fileName?: string }>;
  patchCard?(cardMessageId: string, card: OutboundCardSpec): Promise<void>;
  recallMessage?(messageId: string): Promise<void>;
  urgentMessage?(
    messageId: string,
    userIds: readonly string[],
    urgentType?: UrgentMessageType,
  ): Promise<UrgentMessageResult>;
  sendDirectToUser?(
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec; image?: OutboundImageSource; file?: OutboundFileSource; deliveryUuid?:string; assertBeforeSend?:()=>void; approvedAttachmentSha256?:string },
  ): Promise<{ messageId: string; imageKey?: string; fileKey?: string; fileName?: string }>;
  syncMembers?(): Promise<MemberSyncResult>;
  listChats?(): Promise<ChannelChatSummary[]>;
  getChat?(chatId: string): Promise<ChannelChatSummary | undefined>;
  readInboundCardText?(messageId: string): Promise<string>;
  readInboundMessage?(
    messageId: string,
    options?: ReadInboundMessageOptions,
  ): Promise<InboundMessageDetail>;
  downloadInboundImage?(
    messageId: string,
    fileKey: string,
  ): Promise<{ bytes: Buffer; mimeType?: string }>;
  downloadInboundFile?(
    messageId: string,
    fileKey: string,
    options: InboundFileDownloadOptions,
  ): Promise<DownloadedInboundFile>;
  testConnection?(): Promise<{ ok: true; botName?: string; botOpenId?: string; detail: string }>;
}
