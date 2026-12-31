/** Owner-desktop-only projection of actual group-visible transport records.
 * Never use this view as prompt/context, a delivery address, or approval input. */
export interface WorkGroupReply {
  key: string;
  at: string;
  sender: string;
  text: string;
  recalled: boolean;
  previewOnly: boolean;
  previewLength?: number;
}
export interface WorkGroupMessage {
  key: string;
  group: string;
  sender: string;
  at: string;
  text: string;
  recalled: boolean;
  status: "received" | "working" | "quiet" | "processed" | "unknown" | "withdrawn" | "cancelled" | "replied" | "awaiting_owner" | "failed";
  replies: WorkGroupReply[];
}
export interface WorkGroupFeed {
  assistantId: string;
  messages: WorkGroupMessage[];
  more: boolean;
}
