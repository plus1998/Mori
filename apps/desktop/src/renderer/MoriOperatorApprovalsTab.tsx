import { UserFacingErrorText } from "./UserFacingErrorText";
import {i18n} from "./i18n";
import { TopicShareApprovalPanel } from "./TopicShareApprovalPanel";
import { moriOperatorUiText } from "./mori-ui-copy";
import { CheckCircle2, ClipboardCheck, LoaderCircle, Send, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import type {
  OperatorSnapshot,
  RequestCardDecisionAction,
  RequestCardStatus,
} from "../shared/im-operator";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

const CARD_STATUS_META: Record<RequestCardStatus, { label: string; color: string; bg: string }> = {
  pending_owner: { label: "待主人审批", color: "#b45309", bg: "rgba(245, 158, 11, 0.16)" },
  approved_direct: { label: "已同意（直发）", color: "#15803d", bg: "rgba(34, 197, 94, 0.16)" },
  approved_review: { label: "已同意（审草稿）", color: "#0369a1", bg: "rgba(14, 165, 233, 0.16)" },
  rejected: { label: "已拒绝", color: "#4b5563", bg: "rgba(107, 114, 128, 0.16)" },
  expired: { label: "已过期", color: "#6b7280", bg: "rgba(107, 114, 128, 0.14)" },
};

export function MoriOperatorApprovalsTab({
  assistantId,
  snapshot,
  onReload,
}: {
  assistantId?: string | undefined;
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
}) {
  const [filterPendingOnly, setFilterPendingOnly] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [projectOverrideByCard, setProjectOverrideByCard] = useState<Record<string, string>>({});
  const [noteByCard, setNoteByCard] = useState<Record<string, string>>({});
  const [draftTextByJob, setDraftTextByJob] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const cards = useMemo(() => {
    if (!filterPendingOnly) return snapshot.requestCards;
    return snapshot.requestCards.filter((c) => c.status === "pending_owner");
  }, [snapshot.requestCards, filterPendingOnly]);

  const handleResolveCard = async (cardId: string, action: RequestCardDecisionAction) => {
    setBusyId(cardId);
    setError("");
    setNotice("");
    try {
      const override = projectOverrideByCard[cardId]?.trim();
      const note = noteByCard[cardId]?.trim();
      const resolved = await desktopApi().moriOperatorResolveRequestCard({
        requestCardId: cardId,
        action,
        ...(override ? { projectPathOverride: override } : {}),
        ...(note ? { note } : {}),
      }, assistantId);
      setNotice(
        action === "reject"
          ? moriOperatorUiText("已拒绝需求卡 {{v0}} 并通知请求方。", {v0: resolved.id})
          : moriOperatorUiText("已批准需求卡 {{v0}}，调度任务 {{v1}}。", {v0: resolved.id, v1: resolved.dispatchJobId ?? moriOperatorUiText("已创建")}),
      );
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveDraft = async (jobId: string, action: "send" | "discard", fallbackText: string) => {
    setBusyId(jobId);
    setError("");
    setNotice("");
    try {
      const text = draftTextByJob[jobId] ?? fallbackText;
      await desktopApi().moriOperatorResolveDraftReply({
        jobId,
        action,
        ...(action === "send" ? { editedReplyText: text } : {}),
      }, assistantId);
      setNotice(action === "send" ? moriOperatorUiText("已发送回复草稿（任务 {{v0}}）。", {v0: jobId}) : moriOperatorUiText("已放弃外发草稿（任务 {{v0}}）。", {v0: jobId}));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}><UserFacingErrorText error={error} /></p>
      ) : null}
      {notice ? (
        <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
          <CheckCircle2 size={14} />
          <span>{notice}</span>
        </p>
      ) : null}

      {assistantId ? <TopicShareApprovalPanel key={assistantId} assistantId={assistantId}/> : null}

      {/* Section 1: Pending Draft Replies */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <strong style={{ fontSize: 13 }}>
            {moriOperatorUiText("待审核回复草稿（")}{snapshot.pendingDraftJobs.length}）
          </strong>
          <small className="mori-muted">{moriOperatorUiText("编辑润色后点击确认才会发送给外部群/请求方")}</small>
        </div>

        {snapshot.pendingDraftJobs.length === 0 ? (
          <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
            {moriOperatorUiText("暂无待审核的外发回复草稿。")}
          </p>
        ) : (
          snapshot.pendingDraftJobs.map((job) => {
            const currentText = draftTextByJob[job.id] ?? job.resultSummary ?? "";
            const isBusy = busyId === job.id;
            return (
              <div
                key={job.id}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  border: "1px solid #f59e0b",
                  background: "rgba(245, 158, 11, 0.06)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <strong>
                    {moriOperatorUiText("任务")} <code>{job.id}</code> {moriOperatorUiText("· 项目")} <code>{job.projectPath}</code>
                  </strong>
                  <small className="mori-muted">
                    {moriOperatorUiText("目标：")}{job.originChannelId} / {job.originAddress.chatId}
                    {job.requestCardId ? " " + moriOperatorUiText("· 需求卡 {{v0}}", {v0: job.requestCardId}) : ""}
                  </small>
                </div>
                <SettingsTextarea
                  rows={4}
                  value={currentText}
                  onChange={(e) =>
                    setDraftTextByJob((prev) => ({ ...prev, [job.id]: e.target.value }))
                  }
                />
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <SettingsButton
                    variant="secondary"
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleResolveDraft(job.id, "discard", currentText)}
                  >
                    <XCircle size={13} />
                    <span>{moriOperatorUiText("放弃外发")}</span>
                  </SettingsButton>
                  <SettingsButton
                    variant="primary"
                    type="button"
                    disabled={isBusy || !currentText.trim()}
                    onClick={() => void handleResolveDraft(job.id, "send", currentText)}
                  >
                    {isBusy ? <LoaderCircle size={13} className="spinning" /> : <Send size={13} />}
                    <span>{moriOperatorUiText("确认发送给请求方")}</span>
                  </SettingsButton>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Section 2: External Request Cards */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <strong style={{ fontSize: 13 }}>
            {moriOperatorUiText("外部需求审批卡（")}{cards.length}）
          </strong>
          <SettingsSelect
            value={filterPendingOnly ? "pending" : "all"}
            onChange={(e) => setFilterPendingOnly(e.target.value === "pending")}
          >
            <option value="all">{moriOperatorUiText("全部记录")}</option>
            <option value="pending">{moriOperatorUiText("仅看我待审批")}</option>
          </SettingsSelect>
        </div>

        {cards.length === 0 ? (
          <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
            {moriOperatorUiText("暂无外部需求审批卡。当非主人成员发出排查/修改代码请求时，系统会自动生成编号审批卡并联动项目待办（ProjectTodo），推送至主人飞书私聊或此处确认。")}
          </p>
        ) : (
          cards.map((card) => {
            const meta = CARD_STATUS_META[card.status] ?? CARD_STATUS_META.pending_owner;
            const isPending = card.status === "pending_owner";
            const isBusy = busyId === card.id;
            const requestedProject = projectOverrideByCard[card.id] ?? card.projectPath;
            const selectedProject = snapshot.projects.some((project) => project.projectPath === requestedProject)
              ? requestedProject
              : "";
            return (
              <div
                key={card.id}
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: isPending
                    ? "1px solid #f59e0b"
                    : "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <ClipboardCheck size={14} />
                    <strong>{card.id}</strong>
                    <span
                      style={{
                        fontSize: 11,
                        padding: "2px 7px",
                        borderRadius: 999,
                        color: meta.color,
                        background: meta.bg,
                        fontWeight: 600,
                      }}
                    >
                      {moriOperatorUiText(meta.label)}
                    </span>
                    <span>{card.requesterName}</span>
                    <span className="mori-muted">
                      · {card.mode === "execute" ? moriOperatorUiText("工程执行 (Worktree)") : moriOperatorUiText("只读排查")}
                    </span>
                  </div>
                  <small className="mori-muted">
                    {new Date(card.createdAt).toLocaleString(i18n.language)}
                  </small>
                </div>

                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "rgba(128,128,128,0.07)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {card.rawMessage}
                </div>

                <div className="mori-muted" style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                  <span>{moriOperatorUiText("来源：")}{card.channelId} / {card.originAddress.chatId}</span>
                  {card.todoId ? <span>{moriOperatorUiText("联动待办：")}<code>{card.todoId}</code></span> : null}
                  {card.dispatchJobId ? <span>{moriOperatorUiText("调度任务：")}<code>{card.dispatchJobId}</code></span> : null}
                  {card.resolutionNote ? <span>{moriOperatorUiText("处理说明：")}{card.resolutionNote}</span> : null}
                </div>

                {isPending ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <SettingsSelect
                        value={selectedProject}
                        onChange={(e) =>
                          setProjectOverrideByCard((prev) => ({ ...prev, [card.id]: e.target.value }))
                        }
                      >
                        <option value="">{moriOperatorUiText("-- 请选择目标本地项目 --")}</option>
                        {snapshot.projects.map((p) => (
                          <option key={p.projectPath} value={p.projectPath}>
                            {p.displayName} ({p.projectPath})
                          </option>
                        ))}
                      </SettingsSelect>
                      <SettingsInput
                        value={noteByCard[card.id] ?? ""}
                        placeholder={moriOperatorUiText("可选备注或拒绝理由")}
                        onChange={(e) =>
                          setNoteByCard((prev) => ({ ...prev, [card.id]: e.target.value }))
                        }
                      />
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <SettingsButton
                        variant="secondary"
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolveCard(card.id, "reject")}
                      >
                        <XCircle size={13} />
                        <span>{moriOperatorUiText("拒绝")}</span>
                      </SettingsButton>
                      <SettingsButton
                        variant="primary"
                        type="button"
                        disabled={isBusy || !selectedProject}
                        onClick={() => void handleResolveCard(card.id, "approve_review")}
                      >
                        {isBusy ? <LoaderCircle size={13} className="spinning" /> : <CheckCircle2 size={13} />}
                        <span>{moriOperatorUiText("同意（完成后审草稿）")}</span>
                      </SettingsButton>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
