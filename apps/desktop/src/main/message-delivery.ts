import { isCompactCommand, type ConversationMessageOrigin } from "@eco/shared";

export type RemoteMessageOrigin = Extract<ConversationMessageOrigin, { kind: "remote_message" }>;

export const messageSourceLabels = {
  mobile: "消息来自客户手机移动端",
  wechat: "消息来自微信",
  feishu: "消息来自飞书",
} as const;

const previewRule = "预览勿给 localhost 等本机或内网地址。";
const publishedPage = "获准公开可用 publish_html 发布网页，只贴成功返回的公网 publicUrl。";

export const wechatTurnInstructions =
  messageSourceLabels.wechat + "。本会话后续微信消息同样适用。" + previewRule +
  "文字自动回传。用 mori_send_wechat 发预览图，成功才确认。委派可设 notifyWechat=true，获准公开可回传 Supabase 发布的公网 publicUrl。";

export const wechatReportInstructions =
  "本次摘要将自动回传微信。" + previewRule + "保留已发布的完整公网链接，不贴本地路径，未确认发图勿称已发。";

export function deliveryHint(origin: RemoteMessageOrigin, introduced: boolean): string {
  const label = messageSourceLabels[origin.source];
  if (introduced) return label;
  const instructions = origin.source === "mobile"
    ? "可给项目文件的 Markdown 链接。"
    : "有权限时发预览图，不贴路径，成功才确认。";
  return label + "。本会话后续同来源消息同样适用。" + previewRule + instructions + publishedPage;
}

export function appendDeliveryInstructions(prompt: string, hint?: string): string {
  return !hint || isCompactCommand(prompt) ? prompt : prompt + "\n\n" + hint;
}
