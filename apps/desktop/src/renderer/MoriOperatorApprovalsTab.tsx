import { TopicShareApprovalPanel } from "./TopicShareApprovalPanel";
import { i18n } from "./i18n";
import { moriOperatorUiText } from "./mori-ui-copy";
import { CheckCircle2, ClipboardCheck, LoaderCircle, RefreshCw, Send, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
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
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

const CARD_STATUS_META: Record<RequestCardStatus, { label: string; color: string; bg: string }> = {
  pending_owner: { label: "待主人审批", color: "#b45309", bg: "rgba(245, 158, 11, 0.16)" },
  approved_direct: { label: "已同意（直发）", color: "#15803d", bg: "rgba(34, 197, 94, 0.16)" },
  approved_review: { label: "已同意（审草稿）", color: "#0369a1", bg: "rgba(14, 165, 233, 0.16)" },
  rejected: { label: "已拒绝", color: "#4b5563", bg: "rgba(107, 114, 128, 0.16)" },
  expired: { label: "已过期", color: "#6b7280", bg: "rgba(107, 114, 128, 0.14)" },
};

export type SelectedApprovalItem =
  | { kind: "draft"; id: string }
  | { kind: "card"; id: string };

export function useOperatorApprovalsSnapshot(assistantId?: string) {
  const [snapshot, setSnapshot] = useState<OperatorSnapshot>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    if (!window.eco) {
      setError("无法连接桌面端");
      return;
    }
    setLoading(true);
    try {
      const next = await window.eco.moriOperatorSnapshot(assistantId);
      setSnapshot(next);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [assistantId]);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    void reload();
    const off = window.eco?.onMoriOperatorChanged?.(() => {
      if (disposed || timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (!disposed) void reload();
      }, 250);
    });
    return () => {
      disposed = true;
      off?.();
      window.clearTimeout(timer);
    };
  }, [reload]);

  return { snapshot, loading, error, reload };
}

export function MoriApprovalsSidebarList({
  assistantId,
  selected,
  onSelect,
}: {
  assistantId?: string | undefined;
  selected: SelectedApprovalItem | null;
  onSelect: (item: SelectedApprovalItem) => void;
}) {
  const { snapshot, loading, error, reload } = useOperatorApprovalsSnapshot(assistantId);
  const [pendingOnly, setPendingOnly] = useState(false);

  const drafts = snapshot?.pendingDraftJobs ?? [];
  const cards = useMemo(() => {
    const all = snapshot?.requestCards ?? [];
    return pendingOnly ? all.filter((c) => c.status === "pending_owner") : all;
  }, [snapshot?.requestCards, pendingOnly]);

  const active = useMemo<SelectedApprovalItem | null>(() => {
    if (selected) {
      if (selected.kind === "draft" && drafts.some((d) => d.id === selected.id)) return selected;
      if (selected.kind === "card" && cards.some((c) => c.id === selected.id)) return selected;
    }
    if (drafts[0]) return { kind: "draft", id: drafts[0].id };
    const firstPending = cards.find((c) => c.status === "pending_owner") ?? cards[0];
    return firstPending ? { kind: "card", id: firstPending.id } : null;
  }, [selected, drafts, cards]);

  return (
    <div className="mori-approvals-sidebar">
      <header className="mori-approvals-sidebar-head">
        <strong>{i18n.t("moriSidebar.approvals")}</strong>
        <small>{drafts.length + cards.length}</small>
        <button
          type="button"
          className={`mori-approvals-filter-pill${pendingOnly ? " is-active" : ""}`}
          onClick={() => setPendingOnly((v) => !v)}
        >
          {i18n.t("moriSidebar.pending")}
        </button>
        <button
          type="button"
          className="mori-approvals-refresh-btn"
          title={i18n.t("moriSidebar.refresh")}
          disabled={loading}
          onClick={() => void reload()}
        >
          <RefreshCw size={13} className={loading ? "spinning" : ""} />
        </button>
      </header>

      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0, fontSize: 12 }}>
          {error}
        </p>
      ) : null}

      {drafts.length > 0 ? (
        <div className="mori-sidebar-group">
          <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.drafts", { count: drafts.length })}</div>
          <ul className="mori-sidebar-feed">
            {drafts.map((job) => {
              const isSelected = active?.kind === "draft" && active.id === job.id;
              return (
                <li key={job.id}>
                  <button
                    type="button"
                    className={`mori-approval-list-item${isSelected ? " is-active" : ""}`}
                    onClick={() => onSelect({ kind: "draft", id: job.id })}
                  >
                    <div className="mori-approval-list-top">
                      <strong>{i18n.t("moriSidebar.draft")} {job.id}</strong>
                      <span className="mori-approval-badge is-pending">{i18n.t("moriSidebar.outgoing")}</span>
                    </div>
                    <span className="mori-approval-list-preview">
                      {job.resultSummary || job.projectPath}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mori-sidebar-group">
        <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.requests", { count: cards.length })}</div>
        {cards.length > 0 ? (
          <ul className="mori-sidebar-feed">
            {cards.map((card) => {
              const meta = CARD_STATUS_META[card.status] ?? CARD_STATUS_META.pending_owner;
              const isSelected = active?.kind === "card" && active.id === card.id;
              return (
                <li key={card.id}>
                  <button
                    type="button"
                    className={`mori-approval-list-item${isSelected ? " is-active" : ""}`}
                    onClick={() => onSelect({ kind: "card", id: card.id })}
                  >
                    <div className="mori-approval-list-top">
                      <strong>{card.requesterName || card.id}</strong>
                      <span
                        className="mori-approval-badge"
                        style={{ color: meta.color, background: meta.bg }}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <span className="mori-approval-list-preview">{card.rawMessage}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mori-sidebar-empty">
            {pendingOnly ? "暂无待审批记录" : "暂无审批记录"}
          </p>
        )}
      </div>
    </div>
  );
}

export function MoriApprovalDetailView({
  assistantId,
  selected,
  onRefreshAssistant,
}: {
  assistantId?: string | undefined;
  selected: SelectedApprovalItem | null;
  onRefreshAssistant?: () => Promise<void>;
}) {
  const { snapshot, loading, error: loadError, reload } = useOperatorApprovalsSnapshot(assistantId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [projectOverrideByCard, setProjectOverrideByCard] = useState<Record<string, string>>({});
  const [noteByCard, setNoteByCard] = useState<Record<string, string>>({});
  const [draftTextByJob, setDraftTextByJob] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const drafts = snapshot?.pendingDraftJobs ?? [];
  const cards = snapshot?.requestCards ?? [];

  const active = useMemo<SelectedApprovalItem | null>(() => {
    if (selected) {
      if (selected.kind === "draft" && drafts.some((d) => d.id === selected.id)) return selected;
      if (selected.kind === "card" && cards.some((c) => c.id === selected.id)) return selected;
    }
    if (drafts[0]) return { kind: "draft", id: drafts[0].id };
    const firstPending = cards.find((c) => c.status === "pending_owner") ?? cards[0];
    return firstPending ? { kind: "card", id: firstPending.id } : null;
  }, [selected, drafts, cards]);

  const handleResolveCard = async (cardId: string, action: RequestCardDecisionAction) => {
    setBusyId(cardId);
    setError("");
    setNotice("");
    try {
      const override = projectOverrideByCard[cardId]?.trim();
      const note = noteByCard[cardId]?.trim();
      const resolved = await desktopApi().moriOperatorResolveRequestCard(
        {
          requestCardId: cardId,
          action,
          ...(override ? { projectPathOverride: override } : {}),
          ...(note ? { note } : {}),
        },
        assistantId,
      );
      setNotice(
        action === "reject"
          ? `已拒绝需求卡 ${resolved.id} 并通知请求方。`
          : `已批准需求卡 ${resolved.id}，调度任务 ${resolved.dispatchJobId ?? "已创建"}。`,
      );
      await Promise.all([reload(), onRefreshAssistant?.()]);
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
      await desktopApi().moriOperatorResolveDraftReply(
        {
          jobId,
          action,
          ...(action === "send" ? { editedReplyText: text } : {}),
        },
        assistantId,
      );
      setNotice(action === "send" ? `已发送回复草稿（任务 ${jobId}）。` : `已放弃外发草稿（任务 ${jobId}）。`);
      await Promise.all([reload(), onRefreshAssistant?.()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  if (!snapshot && loading) {
    return (
      <div className="mori-approval-detail-empty">
        <LoaderCircle size={22} className="spinning" />
        <span>{i18n.t("moriSidebar.loading")}</span>
      </div>
    );
  }

  if (!active) {
    return (
      <div className="mori-approval-detail-empty">
        <ClipboardCheck size={28} strokeWidth={1.6} />
        <strong>{i18n.t("moriSidebar.noPending")}</strong>
        <p className="mori-muted">
          {i18n.t("moriSidebar.help")}
        </p>
      </div>
    );
  }

  const activeDraft = active.kind === "draft" ? drafts.find((d) => d.id === active.id) : undefined;
  const activeCard = active.kind === "card" ? cards.find((c) => c.id === active.id) : undefined;

  return (
    <div className="mori-approval-detail-view">
      {loadError || error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          {error || loadError}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mori-approval-detail-notice">
          <CheckCircle2 size={14} />
          <span>{notice}</span>
        </p>
      ) : null}

      {activeDraft ? (
        <div className="mori-approval-detail-card">
          <header className="mori-approval-detail-head">
            <div className="mori-approval-detail-title">
              <ClipboardCheck size={16} />
              <strong>{i18n.t("moriSidebar.review")} {activeDraft.id}</strong>
              <span className="mori-approval-badge is-pending">{i18n.t("moriSidebar.outgoing")}</span>
            </div>
            <small className="mori-muted">
              {i18n.t("moriSidebar.target")}{activeDraft.originChannelId} / {activeDraft.originAddress.chatId}
              {activeDraft.requestCardId ? ` · 需求卡 ${activeDraft.requestCardId}` : ""}
            </small>
          </header>
          <div className="mori-approval-detail-meta">
            <span>{i18n.t("moriSidebar.project")}<code>{activeDraft.projectPath}</code></span>
          </div>
          <SettingsTextarea
            rows={8}
            value={draftTextByJob[activeDraft.id] ?? activeDraft.resultSummary ?? ""}
            onChange={(e) =>
              setDraftTextByJob((prev) => ({ ...prev, [activeDraft.id]: e.target.value }))
            }
          />
          <div className="mori-approval-detail-actions">
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={busyId === activeDraft.id}
              onClick={() =>
                void handleResolveDraft(
                  activeDraft.id,
                  "discard",
                  draftTextByJob[activeDraft.id] ?? activeDraft.resultSummary ?? "",
                )
              }
            >
              <XCircle size={13} />
              <span>{i18n.t("moriSidebar.discard")}</span>
            </SettingsButton>
            <SettingsButton
              variant="primary"
              type="button"
              disabled={
                busyId === activeDraft.id ||
                !(draftTextByJob[activeDraft.id] ?? activeDraft.resultSummary ?? "").trim()
              }
              onClick={() =>
                void handleResolveDraft(
                  activeDraft.id,
                  "send",
                  draftTextByJob[activeDraft.id] ?? activeDraft.resultSummary ?? "",
                )
              }
            >
              {busyId === activeDraft.id ? <LoaderCircle size={13} className="spinning" /> : <Send size={13} />}
              <span>{i18n.t("moriSidebar.send")}</span>
            </SettingsButton>
          </div>
        </div>
      ) : activeCard ? (() => {
        const meta = CARD_STATUS_META[activeCard.status] ?? CARD_STATUS_META.pending_owner;
        const isPending = activeCard.status === "pending_owner";
        const isBusy = busyId === activeCard.id;
        const requestedProject = projectOverrideByCard[activeCard.id] ?? activeCard.projectPath;
        const selectedProject = (snapshot?.projects ?? []).some(
          (project) => project.projectPath === requestedProject,
        )
          ? requestedProject
          : "";
        return (
          <div className="mori-approval-detail-card">
            <header className="mori-approval-detail-head">
              <div className="mori-approval-detail-title">
                <ClipboardCheck size={16} />
                <strong>{activeCard.id}</strong>
                <span className="mori-approval-badge" style={{ color: meta.color, background: meta.bg }}>
                  {meta.label}
                </span>
                <span>{activeCard.requesterName}</span>
                <span className="mori-muted">
                  · {activeCard.mode === "execute" ? "工程执行 (Worktree)" : "只读排查"}
                </span>
              </div>
              <small className="mori-muted">
                {new Date(activeCard.createdAt).toLocaleString("zh-CN")}
              </small>
            </header>

            <div className="mori-approval-detail-message">{activeCard.rawMessage}</div>

            <div className="mori-approval-detail-meta">
              <span>{i18n.t("moriSidebar.source")}{activeCard.channelId} / {activeCard.originAddress.chatId}</span>
              {activeCard.todoId ? <span>{i18n.t("moriSidebar.todo")}<code>{activeCard.todoId}</code></span> : null}
              {activeCard.dispatchJobId ? <span>{i18n.t("moriSidebar.job")}<code>{activeCard.dispatchJobId}</code></span> : null}
              {activeCard.resolutionNote ? <span>{i18n.t("moriSidebar.note")}{activeCard.resolutionNote}</span> : null}
            </div>

            {isPending ? (
              <div className="mori-approval-detail-form">
                <div className="mori-approval-detail-fields">
                  <SettingsSelect
                    value={selectedProject}
                    onChange={(e) =>
                      setProjectOverrideByCard((prev) => ({ ...prev, [activeCard.id]: e.target.value }))
                    }
                  >
                    <option value="">{i18n.t("moriSidebar.choose")}</option>
                    {(snapshot?.projects ?? []).map((p) => (
                      <option key={p.projectPath} value={p.projectPath}>
                        {p.displayName} ({p.projectPath})
                      </option>
                    ))}
                  </SettingsSelect>
                  <SettingsInput
                    value={noteByCard[activeCard.id] ?? ""}
                    placeholder={i18n.t("moriSidebar.reason")}
                    onChange={(e) =>
                      setNoteByCard((prev) => ({ ...prev, [activeCard.id]: e.target.value }))
                    }
                  />
                </div>
                <div className="mori-approval-detail-actions">
                  <SettingsButton
                    variant="secondary"
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleResolveCard(activeCard.id, "reject")}
                  >
                    <XCircle size={13} />
                    <span>{i18n.t("moriSidebar.reject")}</span>
                  </SettingsButton>
                  <SettingsButton
                    variant="secondary"
                    type="button"
                    disabled={isBusy || !selectedProject}
                    onClick={() => void handleResolveCard(activeCard.id, "approve_review")}
                  >
                    <span>{i18n.t("moriSidebar.approve")}</span>
                  </SettingsButton>
                  <SettingsButton
                    variant="primary"
                    type="button"
                    disabled={isBusy || !selectedProject}
                    onClick={() => void handleResolveCard(activeCard.id, "approve_direct")}
                  >
                    {isBusy ? <LoaderCircle size={13} className="spinning" /> : <CheckCircle2 size={13} />}
                    <span>{i18n.t("moriSidebar.direct")}</span>
                  </SettingsButton>
                </div>
              </div>
            ) : null}
          </div>
        );
      })() : null}
    </div>
  );
}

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
          ? `已拒绝需求卡 ${resolved.id} 并通知请求方。`
          : `已批准需求卡 ${resolved.id}，调度任务 ${resolved.dispatchJobId ?? "已创建"}。`,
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
      setNotice(action === "send" ? `已发送回复草稿（任务 ${jobId}）。` : `已放弃外发草稿（任务 ${jobId}）。`);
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
        <p role="alert" className="mori-error" style={{ margin: 0 }}>{error}</p>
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
                    {job.requestCardId ? ` · 需求卡 ${job.requestCardId}` : ""}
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
                      {meta.label}
                    </span>
                    <span>{card.requesterName}</span>
                    <span className="mori-muted">
                      · {card.mode === "execute" ? "工程执行 (Worktree)" : "只读排查"}
                    </span>
                  </div>
                  <small className="mori-muted">
                    {new Date(card.createdAt).toLocaleString("zh-CN")}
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
                        variant="secondary"
                        type="button"
                        disabled={isBusy || !selectedProject}
                        onClick={() => void handleResolveCard(card.id, "approve_review")}
                      >
                        <span>{moriOperatorUiText("同意（完成后审草稿）")}</span>
                      </SettingsButton>
                      <SettingsButton
                        variant="primary"
                        type="button"
                        disabled={isBusy || !selectedProject}
                        onClick={() => void handleResolveCard(card.id, "approve_direct")}
                      >
                        {isBusy ? <LoaderCircle size={13} className="spinning" /> : <CheckCircle2 size={13} />}
                        <span>{moriOperatorUiText("同意并直发结果")}</span>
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
