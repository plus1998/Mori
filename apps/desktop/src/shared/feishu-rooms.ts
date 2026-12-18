import type { MessageBatchStatus } from "./im-operator";

export interface FeishuGroup {
  chatId: string;
  name: string;
  preview: string;
  previewOwner?: boolean;
  at: string;
  sessionId?: string;
}

export interface GroupResponse {
  assistantId: string;
  status: MessageBatchStatus | "accepted" | "drop_ignore" | "low_confidence_ignore" | "block_injection";
  hop?: number;
}

export interface GroupPost {
  id: string;
  at: string;
  text: string;
  sender: string;
  isOwner?: boolean;
  bot?: boolean;
  assistantId?: string;
  sent?: boolean;
  recalled?: boolean;
  replyTo?: string;
  responses: GroupResponse[];
}

export interface FeishuRoomView {
  groups: FeishuGroup[];
  selectedId?: string;
  posts: GroupPost[];
  connected: boolean;
  more: boolean;
}

export const RESPONSE_LABELS = {
  accepted: "已接收",
  debouncing: "收集中",
  queued: "排队中",
  triaging: "分诊中",
  operating: "处理中",
  dispatched: "已派发",
  replied: "已处理",
  awaiting_owner: "待审批",
  drop_ignore: "无需处理",
  low_confidence_ignore: "低置信度忽略",
  block_injection: "安全拦截",
  ignored: "未回复",
  failed: "处理失败",
} satisfies Record<GroupResponse["status"], string>;
