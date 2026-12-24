export type SessionMessageDeliveryMode = "steer" | "queue" | "log_only";

export type SessionMessageStatus =
  | "accepted"
  | "coalescing"
  | "steered"
  | "started_turn"
  | "queued"
  | "logged_only"
  | "blocked_muted"
  | "blocked_circuit_open"
  | "failed";

export type SessionConversationBusyState = "idle" | "running" | "awaiting_user";

export const DEFAULT_STEER_COALESCE_MS = 1500;
export const DEFAULT_THROTTLE_WINDOW_MS = 60_000;
export const DEFAULT_THROTTLE_SOFT_LIMIT = 20;
export const DEFAULT_THROTTLE_COALESCE_MS = 5000;
export const DEFAULT_CIRCUIT_WINDOW_MS = 60_000;
export const DEFAULT_CIRCUIT_MAX_EXCHANGES = 24;
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 300_000;

export interface SessionConversationListItem {
  conversationId: string;
  title: string;
  workspacePath: string;
  projectName?: string;
  coreKind?: string;
  busyState: SessionConversationBusyState;
  updatedAt: string;
  muted?: boolean;
  circuitOpen?: boolean;
  circuitOpenUntil?: string;
}

export interface SessionMessageRecord {
  busMessageId: string;
  fromConversationId: string;
  fromTitle: string;
  fromProject?: string;
  toConversationId: string;
  toTitle: string;
  toProject?: string;
  delivery: SessionMessageDeliveryMode;
  body: string;
  replyTo?: string;
  metaKind?: string;
  status: SessionMessageStatus;
  statusReason?: string;
  error?: string;
  batchId?: string;
  throttled?: boolean;
  v2MessageId?: string;
  createdAt: string;
  updatedAt: string;
  deliveredAt?: string;
  coalescedCount?: number;
  coalescedIntoBusMessageId?: string;
  followUpId?: string;
  turnId?: string;
  targetBusyState?: SessionConversationBusyState;
}

export interface SessionMessageControlState {
  conversationId: string;
  muted: boolean;
  circuitOpen: boolean;
  circuitOpenUntil?: string;
  circuitReason?: string;
  circuitPeers?: string[];
  recentExchangeCount: number;
  windowStartedAt?: string;
  throttledUntil?: string;
  updatedAt: string;
}

export interface SessionMessageSendResult {
  busMessageId: string;
  fromConversationId: string;
  toConversationId: string;
  delivery: SessionMessageDeliveryMode;
  status: SessionMessageStatus;
  statusReason?: string;
  targetBusyState?: SessionConversationBusyState;
  coalesceDelayMs?: number;
  batchId?: string;
  throttled?: boolean;
  v2MessageId?: string;
  followUpId?: string;
  turnId?: string;
  circuitOpenUntil?: string;
  error?: string;
  record: SessionMessageRecord;
}

export interface SessionMessagingChangedEvent {
  conversationId: string;
  kind: "message" | "control";
  message?: SessionMessageRecord;
  control?: SessionMessageControlState;
  at: string;
}
