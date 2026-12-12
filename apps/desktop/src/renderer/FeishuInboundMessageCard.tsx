import { moriOperatorUiText } from "./mori-ui-copy";
import { BookOpen, Brain, Crown, FolderGit2, MessageSquare, Users } from "lucide-react";
import type { ReactNode } from "react";
import {
  formatImGateOutcomeLabel,
  formatImWorkScopeLabel,
  type ImInboundMessageDisplay,
} from "../shared/im-inbound-message-display";
import "./FeishuInboundMessageCard.css";

export function FeishuInboundMessageCard({
  display,
  renderBody,
  statusLabel,
  imagesSlot,
}: {
  display: ImInboundMessageDisplay;
  renderBody: (body: string) => ReactNode;
  statusLabel?: string;
  imagesSlot?: ReactNode;
}) {
  const { meta, body } = display;
  const isFeishu = meta.platform === "feishu";
  const platformLabel = isFeishu ? "来自飞书" : `来自 ${meta.platform}`;
  const chatLabel =
    meta.chatType === "group" ? (meta.chatName?.trim() || "群聊") : "私聊";
  const gateLabel = formatImGateOutcomeLabel(meta.gateOutcome);
  const scopeLabel = formatImWorkScopeLabel(meta.workScope);

  const originParts = [
    platformLabel,
    chatLabel,
    meta.senderDisplayName?.trim() || undefined,
    meta.mentionedBot ? "提及机器人" : undefined,
    statusLabel?.trim() || undefined,
  ].filter((part): part is string => Boolean(part));

  const hasFooterMeta = Boolean(
    meta.targetProjectName ||
      gateLabel ||
      scopeLabel ||
      (meta.recalledMemoryCount ?? 0) > 0 ||
      (meta.recalledKnowledgeCount ?? 0) > 0,
  );

  return (
    <div
      className="feishu-inbound-wrap"
      data-platform={meta.platform}
      data-chat-type={meta.chatType}
      aria-label={`${platformLabel}的消息`}
    >
      <span className="run-log-user-prompt-origin feishu-inbound-origin">
        {meta.chatType === "group" ? (
          <Users size={12} aria-hidden />
        ) : (
          <MessageSquare size={12} aria-hidden />
        )}
        <span>{originParts.join(" · ")}</span>
        {meta.senderIsOwner && <Crown size={13} color="var(--owner-accent, #c18b22)" aria-label={moriOperatorUiText("主人")} />}
      </span>

      <div className="run-log-user-prompt-content feishu-inbound-content">
        <div className="run-log-user-prompt-bubble feishu-inbound-bubble">
          {imagesSlot ? <div className="feishu-inbound-images">{imagesSlot}</div> : null}

          <div className="run-log-user-prompt-body feishu-inbound-body">{renderBody(body)}</div>

          {hasFooterMeta ? (
            <div className="feishu-inbound-footer">
              {meta.targetProjectName ? (
                <span className="feishu-inbound-footer-item">
                  <FolderGit2 size={11} aria-hidden />
                  <span>{meta.targetProjectName}</span>
                </span>
              ) : null}
              {scopeLabel || gateLabel ? (
                <span className="feishu-inbound-footer-item">
                  <span>{[scopeLabel, gateLabel].filter(Boolean).join(" · ")}</span>
                </span>
              ) : null}
              {(meta.recalledMemoryCount ?? 0) > 0 ? (
                <span className="feishu-inbound-footer-item">
                  <Brain size={11} aria-hidden />
                  <span>{moriOperatorUiText("参考")} {meta.recalledMemoryCount} {moriOperatorUiText("条记忆")}</span>
                </span>
              ) : null}
              {(meta.recalledKnowledgeCount ?? 0) > 0 ? (
                <span className="feishu-inbound-footer-item">
                  <BookOpen size={11} aria-hidden />
                  <span>{moriOperatorUiText("参考")} {meta.recalledKnowledgeCount} {moriOperatorUiText("篇文档")}</span>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
