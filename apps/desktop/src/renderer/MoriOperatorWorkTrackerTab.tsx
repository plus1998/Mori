import { moriOperatorUiText } from "./mori-ui-copy";
import {
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Flag,
  ListChecks,
  LoaderCircle,
  MessageSquarePlus,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Target,
  Trash2,
  User,
  X,
} from "lucide-react";
import { EXECUTION_LABELS } from "../shared/work-automation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  WORK_ITEM_FOLLOW_UP_POLICIES,
  WORK_ITEM_KINDS,
  WORK_ITEM_LOG_EVENT_TYPES,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_WAITING_ON_TYPES,
  type AssistantWorkItemDetail,
  type AssistantWorkItemRecord,
  type OperatorSnapshot,
  type WorkItemFollowUpPolicy,
  type WorkItemKind,
  type WorkItemLogEventType,
  type WorkItemPriority,
  type WorkItemStatus,
  type WorkItemWaitingOnType,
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

type ViewFilter =
  | "open"
  | "due"
  | "waiting_others"
  | "waiting_owner"
  | "active"
  | "goals"
  | "closed";

const STATUS_META: Record<WorkItemStatus, { label: string; color: string; bg: string }> = {
  active: { label: "推进中", color: "#0369a1", bg: "rgba(14, 165, 233, 0.14)" },
  waiting_owner: { label: "等我处理", color: "#b45309", bg: "rgba(245, 158, 11, 0.16)" },
  waiting_others: { label: "等别人", color: "#7c3aed", bg: "rgba(139, 92, 246, 0.15)" },
  waiting_agent: { label: "等 Agent", color: "#0f766e", bg: "rgba(20, 184, 166, 0.15)" },
  snoozed: { label: "已暂缓", color: "#475569", bg: "rgba(100, 116, 139, 0.16)" },
  done: { label: "已完成", color: "#15803d", bg: "rgba(34, 197, 94, 0.15)" },
  cancelled: { label: "已取消", color: "#64748b", bg: "rgba(148, 163, 184, 0.16)" },
};

const PRIORITY_META: Record<WorkItemPriority, { label: string; color: string; bg: string }> = {
  low: { label: "低", color: "#64748b", bg: "rgba(148, 163, 184, 0.15)" },
  normal: { label: "普通", color: "#334155", bg: "rgba(148, 163, 184, 0.14)" },
  high: { label: "高优", color: "#c2410c", bg: "rgba(249, 115, 22, 0.16)" },
  urgent: { label: "紧急", color: "#b91c1c", bg: "rgba(239, 68, 68, 0.16)" },
};

const POLICY_LABELS: Record<WorkItemFollowUpPolicy, string> = {
  remind_owner: "到期提醒我",
  check_only: "只读核查并汇报",
  auto_nudge: "允许自动催办",
};

function notifyChannelLabel(item: AssistantWorkItemRecord): string {
  if (item.notifyChannel === "feishu") {
    const target = item.notifyTarget?.feishu;
    if (target?.chatType === "group" && target.chatName) {
      return `飞书群 · ${target.chatName}`;
    }
    return target?.chatType === "direct" ? "飞书私聊提醒" : "飞书提醒";
  }
  if (item.notifyChannel === "wechat") return "微信提醒";
  return "桌面提醒";
}

const WAITING_TYPE_LABELS: Record<WorkItemWaitingOnType, string> = {
  none: "无特定等待对象",
  owner: "等主人",
  person: "等成员 / 同事",
  agent: "等工作 Agent",
  external: "等外部方 / 审核",
};

const LOG_EVENT_LABELS: Record<WorkItemLogEventType, string> = {
  progress: "进展更新",
  note: "备注",
  status_change: "状态变更",
  check_result: "核查结果",
  nudge_sent: "已发催办",
  reply_received: "收到回复",
};

const LOG_ACTOR_LABELS: Record<string, string> = {
  owner: "主人",
  assistant: "助理",
  agent: "Agent",
  external: "外部",
};

function isClosedStatus(status: WorkItemStatus): boolean {
  return status === "done" || status === "cancelled";
}

function isItemDue(item: AssistantWorkItemRecord, nowMs: number): boolean {
  if (isClosedStatus(item.status) || !item.nextFollowUpAt) return false;
  const ms = Date.parse(item.nextFollowUpAt);
  return Number.isFinite(ms) && ms <= nowMs;
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new Error("时间格式无效，请重新选择日期与时间。");
  }
  return date.toISOString();
}

function formatShortTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatWaitingDuration(sinceIso?: string, nowMs = Date.now()): string {
  if (!sinceIso) return "";
  const ms = Date.parse(sinceIso);
  if (!Number.isFinite(ms)) return "";
  const diffMinutes = Math.max(0, Math.floor((nowMs - ms) / 60_000));
  if (diffMinutes < 60) return diffMinutes <= 1 ? "刚刚开始" : `已等 ${diffMinutes} 分钟`;
  const hours = Math.floor(diffMinutes / 60);
  if (hours < 24) return `已等 ${hours} 小时`;
  const days = Math.floor(hours / 24);
  return `已等 ${days} 天`;
}

function presetFollowUpLocal(kind: "2h" | "tomorrow_morning" | "3d"): string {
  const now = new Date();
  if (kind === "2h") {
    return toDatetimeLocalValue(new Date(now.getTime() + 2 * 3600_000).toISOString());
  }
  if (kind === "tomorrow_morning") {
    const next = new Date(now);
    next.setDate(next.getDate() + 1);
    next.setHours(9, 30, 0, 0);
    return toDatetimeLocalValue(next.toISOString());
  }
  const next = new Date(now);
  next.setDate(next.getDate() + 3);
  next.setHours(10, 0, 0, 0);
  return toDatetimeLocalValue(next.toISOString());
}

export function MoriOperatorWorkTrackerTab({
  assistantId,
  assistantKind,
  initialId,
  onSource,
  snapshot,
  onReload,
}: {
  initialId?: string;
  onSource?: (id: string) => void;
  assistantId?: string | undefined;
  assistantKind?: "personal" | "work" | undefined;
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
}) {
  const isPersonal = assistantKind === "personal" || assistantId === "personal";
  const allItems = snapshot.workItems ?? [];
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const [view, setView] = useState<ViewFilter>("open");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialId || null);
  const [detail, setDetail] = useState<AssistantWorkItemDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<AssistantWorkItemRecord | null>(null);
  const [kind, setKind] = useState<WorkItemKind>("item");
  const [parentId, setParentId] = useState("");
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [status, setStatus] = useState<WorkItemStatus>("active");
  const [priority, setPriority] = useState<WorkItemPriority>("normal");
  const [waitingOnType, setWaitingOnType] = useState<WorkItemWaitingOnType>("none");
  const [waitingOnPrincipalId, setWaitingOnPrincipalId] = useState("");
  const [waitingOnLabel, setWaitingOnLabel] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [nextFollowUpLocal, setNextFollowUpLocal] = useState("");
  const [deadlineLocal, setDeadlineLocal] = useState("");
  const [followUpPolicy, setFollowUpPolicy] = useState<WorkItemFollowUpPolicy>("remind_owner");
  const [maxNudges, setMaxNudges] = useState(3);
  const [initialNote, setInitialNote] = useState("");

  // Inline log form state
  const [logSummary, setLogSummary] = useState("");
  const [logEventType, setLogEventType] = useState<WorkItemLogEventType>("progress");
  const [logStatus, setLogStatus] = useState<WorkItemStatus | "">("");
  const [logNextAction, setLogNextAction] = useState("");
  const [logNextFollowUpLocal, setLogNextFollowUpLocal] = useState("");
  const [logging, setLogging] = useState(false);

  // Busy & feedback states
  const [saving, setSaving] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const goalMap = useMemo(() => {
    const map = new Map<string, AssistantWorkItemRecord>();
    for (const item of allItems) {
      if (item.kind === "goal") map.set(item.id, item);
    }
    return map;
  }, [allItems]);

  const goals = useMemo(() => allItems.filter((item) => item.kind === "goal"), [allItems]);

  const memberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of snapshot.members) {
      const named = member.identities.find((id) => id.rawName?.trim())?.rawName || member.displayName;
      map.set(member.id, named || member.id);
    }
    return map;
  }, [snapshot.members]);

  const counts = useMemo(() => {
    let open = 0;
    let due = 0;
    let waitingOthers = 0;
    let waitingOwner = 0;
    let active = 0;
    let goalCount = 0;
    let closed = 0;
    for (const item of allItems) {
      if (item.kind === "goal") goalCount += 1;
      if (isClosedStatus(item.status)) {
        closed += 1;
        continue;
      }
      open += 1;
      if (isItemDue(item, nowMs)) due += 1;
      if (item.status === "waiting_others") waitingOthers += 1;
      if (item.status === "waiting_owner") waitingOwner += 1;
      if (item.status === "active") active += 1;
    }
    return { open, due, waitingOthers, waitingOwner, active, goals: goalCount, closed };
  }, [allItems, nowMs]);

  const displayedItems = useMemo(() => {
    const needle = searchQuery.trim().toLocaleLowerCase();
    return allItems.filter((item) => {
      if (view === "open" && isClosedStatus(item.status)) return false;
      if (view === "due" && !isItemDue(item, nowMs)) return false;
      if (view === "waiting_others" && item.status !== "waiting_others") return false;
      if (view === "waiting_owner" && item.status !== "waiting_owner") return false;
      if (view === "active" && item.status !== "active") return false;
      if (view === "goals" && item.kind !== "goal") return false;
      if (view === "closed" && !isClosedStatus(item.status)) return false;
      if (!needle) return true;
      const parentTitle = item.parentId ? goalMap.get(item.parentId)?.title ?? "" : "";
      const haystack = `${item.code}\n${item.title}\n${item.objective}\n${item.waitingOnLabel}\n${item.nextAction}\n${item.latestLogSummary ?? ""}\n${parentTitle}`.toLocaleLowerCase();
      return haystack.includes(needle);
    });
  }, [allItems, view, searchQuery, nowMs, goalMap]);

  const loadDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true);
      try {
        const res = await desktopApi().moriOperatorGetWorkItem(id, assistantId);
        setDetail(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setDetail(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [assistantId],
  );

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    if (!allItems.some((item) => item.id === selectedId)) {
      setSelectedId(null);
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, allItems, loadDetail]);

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingItem(null);
    setError("");
  };

  const openCreateEditor = (initialKind: WorkItemKind) => {
    setEditingItem(null);
    setKind(initialKind);
    setParentId("");
    setTitle("");
    setObjective("");
    setStatus("active");
    setPriority("normal");
    setWaitingOnType("none");
    setWaitingOnPrincipalId("");
    setWaitingOnLabel("");
    setNextAction("");
    setNextFollowUpLocal("");
    setDeadlineLocal("");
    setFollowUpPolicy("remind_owner");
    setMaxNudges(3);
    setInitialNote("");
    setError("");
    setNotice("");
    setEditorOpen(true);
  };

  const openEditEditor = (item: AssistantWorkItemRecord) => {
    setEditingItem(item);
    setKind(item.kind);
    setParentId(item.parentId ?? "");
    setTitle(item.title);
    setObjective(item.objective);
    setStatus(item.status);
    setPriority(item.priority);
    setWaitingOnType(item.waitingOnType);
    setWaitingOnPrincipalId(item.waitingOnPrincipalId ?? "");
    setWaitingOnLabel(item.waitingOnLabel);
    setNextAction(item.nextAction);
    setNextFollowUpLocal(toDatetimeLocalValue(item.nextFollowUpAt));
    setDeadlineLocal(toDatetimeLocalValue(item.deadlineAt));
    setFollowUpPolicy(item.followUpPolicy);
    setMaxNudges(item.maxNudges);
    setInitialNote("");
    setError("");
    setNotice("");
    setEditorOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const nextFollowUpAt = fromDatetimeLocalValue(nextFollowUpLocal);
      const deadlineAt = fromDatetimeLocalValue(deadlineLocal);
      const saved = await desktopApi().moriOperatorSaveWorkItem(
        {
          ...(editingItem ? { id: editingItem.id, expectedRevision: editingItem.revision } : {}),
          kind,
          parentId: kind === "goal" ? null : parentId || null,
          title,
          objective,
          status,
          priority,
          waitingOnType,
          waitingOnPrincipalId: waitingOnType === "person" ? waitingOnPrincipalId || null : null,
          waitingOnLabel,
          nextAction,
          nextFollowUpAt,
          deadlineAt,
          followUpPolicy,
          maxNudges,
          ...(!editingItem && initialNote.trim() ? { initialNote: initialNote.trim() } : {}),
        },
        assistantId,
      );
      setNotice(
        editingItem
          ? `已更新 ${saved.code}「${saved.title}」。`
          : `已创建 ${saved.code}「${saved.title}」。`,
      );
      closeEditor();
      setSelectedId(saved.id);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAppendLog = async () => {
    if (!detail) return;
    setLogging(true);
    setError("");
    setNotice("");
    try {
      const nextFollowUpAt = logNextFollowUpLocal.trim()
        ? fromDatetimeLocalValue(logNextFollowUpLocal)
        : undefined;
      const res = await desktopApi().moriOperatorAppendWorkItemLog(
        {
          workItemId: detail.item.id,
          expectedRevision: detail.item.revision,
          actor: "owner",
          eventType: logEventType,
          summary: logSummary,
          ...(logStatus ? { status: logStatus } : {}),
          ...(logNextAction.trim() ? { nextAction: logNextAction.trim() } : {}),
          ...(nextFollowUpAt !== undefined ? { nextFollowUpAt } : {}),
        },
        assistantId,
      );
      setLogSummary("");
      setLogStatus("");
      setLogNextAction("");
      setLogNextFollowUpLocal("");
      setNotice(`已为 ${res.item.code} 追加跟进记录。`);
      await onReload();
      await loadDetail(res.item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLogging(false);
    }
  };

  const handleToggleDone = async (item: AssistantWorkItemRecord) => {
    setBusyItemId(item.id);
    setError("");
    setNotice("");
    try {
      const nextStatus: WorkItemStatus = isClosedStatus(item.status) ? "active" : "done";
      const updated = await desktopApi().moriOperatorSaveWorkItem(
        {
          id: item.id,
          expectedRevision: item.revision,
          status: nextStatus,
        },
        assistantId,
      );
      setNotice(
        nextStatus === "done"
          ? `已将 ${updated.code} 标为已完成。`
          : `已重新打开 ${updated.code}。`,
      );
      await onReload();
      if (selectedId === item.id) {
        await loadDetail(item.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDelete = async (item: AssistantWorkItemRecord) => {
    setBusyItemId(item.id);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorDeleteWorkItem(
        { id: item.id, expectedRevision: item.revision },
        assistantId,
      );
      if (selectedId === item.id) {
        setSelectedId(null);
        setDetail(null);
      }
      if (editingItem?.id === item.id) {
        closeEditor();
      }
      setNotice(`已删除 ${item.code}「${item.title}」。`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleTriggerFollowUp = async (workItemId?: string) => {
    if (workItemId) setBusyItemId(workItemId);
    else setSweeping(true);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorTriggerWorkFollowUp(
        workItemId ? { workItemId } : {},
        assistantId,
      );
      if (!res.triggered) {
        setNotice(res.reason || "当前没有需要跟进的事项。");
      } else {
        setNotice(
          workItemId
            ? `已触发助理跟进，结果已写入助理对话与跟进记录。`
            : `已触发助理巡检 ${res.itemIds.length} 项到期事项，可在对话中查看详细汇报。`,
        );
      }
      await onReload();
      if (selectedId) await loadDetail(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyItemId(null);
      setSweeping(false);
    }
  };

  const waitingDisplay = (item: AssistantWorkItemRecord): string => {
    const memberLabel = item.waitingOnPrincipalId ? memberNameMap.get(item.waitingOnPrincipalId) : "";
    const target = item.waitingOnLabel || memberLabel;
    if (!target && item.waitingOnType === "none") return "";
    const base = target || WAITING_TYPE_LABELS[item.waitingOnType];
    const duration = formatWaitingDuration(item.waitingSince, nowMs);
    return duration ? `${base}（${duration}）` : base;
  };

  const filterChips: Array<{ id: ViewFilter; label: string; count: number; alert?: boolean }> = [
    { id: "open", label: "全部进行中", count: counts.open },
    { id: "due", label: "到期需跟进", count: counts.due, alert: counts.due > 0 },
    { id: "waiting_others", label: "等别人", count: counts.waitingOthers },
    { id: "waiting_owner", label: "等我处理", count: counts.waitingOwner },
    { id: "active", label: "推进中", count: counts.active },
    { id: "goals", label: "大目标", count: counts.goals },
    { id: "closed", label: "已结束", count: counts.closed },
  ];

  return (
    <div className="mori-mem-root">
      {/* Header */}
      <div className="mori-mem-header">
        <div className="mori-mem-title-group">
          <div className="mori-mem-title-row">
            <ListChecks size={15} />
            <span>{moriOperatorUiText(isPersonal ? "个人跟进清单" : "工作跟进清单")}</span>
            <span className="mori-mem-count">
              {moriOperatorUiText("· 进行中")} {counts.open} {moriOperatorUiText("项")}
              {counts.due > 0 && (
                <>{moriOperatorUiText("· 到期")} {counts.due} {moriOperatorUiText("项")}</>
              )}
            </span>
          </div>
          <span className="mori-mem-desc">
            {moriOperatorUiText("独立于项目待办与长期记忆，记录大目标、在做什么、跟进记录、当前状态、等谁处理与下一步；到点自动巡检并主动跟进。")}
          </span>
        </div>
        <div className="mori-mem-header-actions">
          <SettingsButton
            type="button"
            variant={counts.due > 0 ? "primary" : "secondary"}
            disabled={sweeping || counts.due === 0}
            onClick={() => void handleTriggerFollowUp()}
          >
            {sweeping ? <LoaderCircle size={13} className="spinning" /> : <BellRing size={13} />}
            <span>{counts.due > 0 ? `立即巡检到期项 (${counts.due})` : "暂无到期项"}</span>
          </SettingsButton>
          <SettingsButton
            type="button"
            variant="ghost"
            onClick={() => openCreateEditor("goal")}
          >
            <Target size={13} />
            <span>{moriOperatorUiText("新建大目标")}</span>
          </SettingsButton>
          <SettingsButton
            type="button"
            variant="primary"
            onClick={() => openCreateEditor("item")}
          >
            <Plus size={14} />
            <span>{moriOperatorUiText("新建事项")}</span>
          </SettingsButton>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>{error}</p>
      ) : null}
      {notice ? (
        <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 12 }}>{notice}</p>
      ) : null}

      {/* Collapsible create / edit form */}
      {editorOpen ? (
        <div className="mori-mem-editor">
          <div className="mori-mem-editor-head">
            <strong>
              {editingItem
                ? `编辑 ${editingItem.code}`
                : kind === "goal"
                  ? "新建大目标"
                  : "新建跟进事项"}
            </strong>
            <SettingsButton variant="ghost" type="button" onClick={closeEditor}>
              <X size={13} />
              <span>{moriOperatorUiText("收起")}</span>
            </SettingsButton>
          </div>

          <div className="mori-mem-field">
            <span className="mori-mem-field-label">{kind === "goal" ? "大目标标题" : "在做什么（标题）"}</span>
            <SettingsInput
              value={title}
              placeholder={
                kind === "goal"
                  ? "例如：Q4 客户端 v2.0 顺利发布上线"
                  : "例如：跟进张三确认登录页视觉稿与排期"
              }
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
            />
          </div>

          <div className="mori-mem-editor-fields">
            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("类型")}</span>
              <SettingsSelect
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as WorkItemKind;
                  setKind(next);
                  if (next === "goal") setParentId("");
                }}
              >
                {WORK_ITEM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k === "goal" ? "大目标" : "具体事项"}
                  </option>
                ))}
              </SettingsSelect>
            </div>

            {kind === "item" ? (
              <div className="mori-mem-field">
                <span className="mori-mem-field-label">{moriOperatorUiText("所属大目标（可选）")}</span>
                <SettingsSelect value={parentId} onChange={(e) => setParentId(e.target.value)}>
                  <option value="">{moriOperatorUiText("不归属大目标")}</option>
                  {goals
                    .filter((g) => g.id !== editingItem?.id)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.code} · {g.title}
                      </option>
                    ))}
                </SettingsSelect>
              </div>
            ) : null}

            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("当前状态")}</span>
              <SettingsSelect
                value={status}
                onChange={(e) => setStatus(e.target.value as WorkItemStatus)}
              >
                {WORK_ITEM_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_META[s].label}
                  </option>
                ))}
              </SettingsSelect>
            </div>

            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("优先级")}</span>
              <SettingsSelect
                value={priority}
                onChange={(e) => setPriority(e.target.value as WorkItemPriority)}
              >
                {WORK_ITEM_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_META[p].label}
                  </option>
                ))}
              </SettingsSelect>
            </div>
          </div>

          <div className="mori-mem-field">
            <span className="mori-mem-field-label">{moriOperatorUiText("目标背景 / 完成标准")}</span>
            <SettingsTextarea
              rows={2}
              value={objective}
              placeholder={moriOperatorUiText("做到什么程度算结束？助理在巡检核查时会以此为准。")}
              onChange={(e) => setObjective(e.target.value)}
            />
          </div>

          <div className="mori-mem-editor-fields">
            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("等谁处理（类型）")}</span>
              <SettingsSelect
                value={waitingOnType}
                onChange={(e) => {
                  const next = e.target.value as WorkItemWaitingOnType;
                  setWaitingOnType(next);
                  if (next !== "person") setWaitingOnPrincipalId("");
                }}
              >
                {WORK_ITEM_WAITING_ON_TYPES.map((w) => (
                  <option key={w} value={w}>
                    {WAITING_TYPE_LABELS[w]}
                  </option>
                ))}
              </SettingsSelect>
            </div>

            {waitingOnType === "person" && snapshot.members.length > 0 ? (
              <div className="mori-mem-field">
                <span className="mori-mem-field-label">{moriOperatorUiText("关联成员（可选）")}</span>
                <SettingsSelect
                  value={waitingOnPrincipalId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setWaitingOnPrincipalId(nextId);
                    if (nextId && !waitingOnLabel.trim()) {
                      setWaitingOnLabel(memberNameMap.get(nextId) ?? "");
                    }
                  }}
                >
                  <option value="">{moriOperatorUiText("不绑定通讯录成员")}</option>
                  {snapshot.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {memberNameMap.get(m.id) ?? m.displayName} ({m.role})
                    </option>
                  ))}
                </SettingsSelect>
              </div>
            ) : null}

            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("等待对象说明")}</span>
              <SettingsInput
                value={waitingOnLabel}
                placeholder={moriOperatorUiText("例如：张三 / 苹果审核 / 运维同事")}
                onChange={(e) => setWaitingOnLabel(e.target.value)}
              />
            </div>
          </div>

          <div className="mori-mem-field">
            <span className="mori-mem-field-label">{moriOperatorUiText("下一步是什么")}</span>
            <SettingsInput
              value={nextAction}
              placeholder={moriOperatorUiText("例如：明天上午若未收到原型，在产品群确认排期并同步给我")}
              onChange={(e) => setNextAction(e.target.value)}
            />
          </div>

          <div className="mori-mem-editor-fields">
            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("下次主动跟进时间")}</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <SettingsInput
                  type="datetime-local"
                  value={nextFollowUpLocal}
                  onChange={(e) => setNextFollowUpLocal(e.target.value)}
                  style={{ flex: "1 1 180px" }}
                />
                <SettingsButton
                  type="button"
                  variant="ghost"
                  onClick={() => setNextFollowUpLocal(presetFollowUpLocal("2h"))}
                >
                  {moriOperatorUiText("+2小时")}
                </SettingsButton>
                <SettingsButton
                  type="button"
                  variant="ghost"
                  onClick={() => setNextFollowUpLocal(presetFollowUpLocal("tomorrow_morning"))}
                >
                  {moriOperatorUiText("明早9:30")}
                </SettingsButton>
                <SettingsButton
                  type="button"
                  variant="ghost"
                  onClick={() => setNextFollowUpLocal(presetFollowUpLocal("3d"))}
                >
                  {moriOperatorUiText("3天后")}
                </SettingsButton>
                {nextFollowUpLocal ? (
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    onClick={() => setNextFollowUpLocal("")}
                  >
                    {moriOperatorUiText("清空")}
                  </SettingsButton>
                ) : null}
              </div>
            </div>

            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("最终截止时间（可选）")}</span>
              <SettingsInput
                type="datetime-local"
                value={deadlineLocal}
                onChange={(e) => setDeadlineLocal(e.target.value)}
              />
            </div>
          </div>

          <div className="mori-mem-editor-fields">
            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("到期主动跟进策略")}</span>
              <SettingsSelect
                value={followUpPolicy}
                onChange={(e) => setFollowUpPolicy(e.target.value as WorkItemFollowUpPolicy)}
              >
                {WORK_ITEM_FOLLOW_UP_POLICIES.map((p) => (
                  <option key={p} value={p}>
                    {POLICY_LABELS[p]}
                  </option>
                ))}
              </SettingsSelect>
            </div>

            {followUpPolicy === "auto_nudge" ? (
              <div className="mori-mem-field">
                <span className="mori-mem-field-label">{moriOperatorUiText("自动催办次数上限")}</span>
                <SettingsInput
                  type="number"
                  min={0}
                  max={20}
                  value={maxNudges}
                  onChange={(e) => setMaxNudges(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                />
              </div>
            ) : null}
          </div>

          {!editingItem ? (
            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{moriOperatorUiText("初始跟进记录（可选）")}</span>
              <SettingsInput
                value={initialNote}
                placeholder={moriOperatorUiText("例如：今天下午已经在群里同步过初版需求")}
                onChange={(e) => setInitialNote(e.target.value)}
              />
            </div>
          ) : null}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <SettingsButton type="button" variant="ghost" onClick={closeEditor}>
              {moriOperatorUiText("取消")}
            </SettingsButton>
            <SettingsButton
              type="button"
              variant="primary"
              disabled={saving || !title.trim()}
              onClick={() => void handleSave()}
            >
              {saving ? <LoaderCircle size={13} className="spinning" /> : <Check size={13} />}
              <span>{editingItem ? "保存修改" : "创建"}</span>
            </SettingsButton>
          </div>
        </div>
      ) : null}

      {/* Filters & search */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {filterChips.map((chip) => {
            const active = view === chip.id;
            return (
              <SettingsButton
                key={chip.id}
                type="button"
                variant={active ? "primary" : "ghost"}
                onClick={() => setView(chip.id)}
              >
                <span style={chip.alert && !active ? { color: "#dc2626", fontWeight: 600 } : undefined}>
                  {chip.label}
                </span>
                <small style={{ opacity: 0.78, fontVariantNumeric: "tabular-nums" }}>({chip.count})</small>
              </SettingsButton>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 220, flex: "0 1 260px" }}>
          <Search size={13} style={{ opacity: 0.6 }} />
          <SettingsInput
            placeholder={moriOperatorUiText("搜索编号、标题、等待对象、下一步…")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Main split: list + detail timeline */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: selectedId ? "minmax(0, 1.15fr) minmax(300px, 0.95fr)" : "minmax(0, 1fr)",
          gap: 12,
          alignItems: "start",
        }}
      >
        {/* List column */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          {displayedItems.length === 0 ? (
            <div
              className="mori-mem-editor"
              style={{ textAlign: "center", padding: "28px 16px", opacity: 0.78 }}
            >
              <p style={{ margin: 0, fontSize: 13 }}>
                {allItems.length === 0
                  ? "还没有跟进事项。你可以点右上角「新建事项 / 新建大目标」，或直接在对话里让助理帮你记进跟进清单。"
                  : "当前筛选条件下没有匹配的跟进事项。"}
              </p>
            </div>
          ) : (
            displayedItems.map((item) => {
              const statusMeta = STATUS_META[item.status];
              const priorityMeta = PRIORITY_META[item.priority];
              const due = isItemDue(item, nowMs);
              const parentGoal = item.parentId ? goalMap.get(item.parentId) : undefined;
              const waitingText = waitingDisplay(item);
              const isSelected = selectedId === item.id;
              const busy = busyItemId === item.id;
              const closed = isClosedStatus(item.status);

              return (
                <div
                  key={item.id}
                  className="mori-mem-editor"
                  style={{
                    gap: 8,
                    cursor: "pointer",
                    borderColor: isSelected
                      ? "var(--accent, #2563eb)"
                      : due
                        ? "rgba(220, 38, 38, 0.45)"
                        : undefined,
                  }}
                  onClick={() => setSelectedId((prev) => (prev === item.id ? null : item.id))}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                      <code style={{ fontSize: 11, opacity: 0.78 }}>{item.code}</code>
                      {item.kind === "goal" ? (
                        <span
                          className="mori-mem-pill"
                          style={{ color: "#0f766e", background: "rgba(20, 184, 166, 0.16)" }}
                        >
                          {moriOperatorUiText("大目标")}
                        </span>
                      ) : null}
                      <span
                        className="mori-mem-pill"
                        style={{ color: statusMeta.color, background: statusMeta.bg }}
                      >
                        {statusMeta.label}
                      </span>
                      {item.priority !== "normal" ? (
                        <span
                          className="mori-mem-pill"
                          style={{ color: priorityMeta.color, background: priorityMeta.bg }}
                        >
                          {priorityMeta.label}
                        </span>
                      ) : null}
                      {due ? (
                        <span
                          className="mori-mem-pill"
                          style={{ color: "#b91c1c", background: "rgba(239, 68, 68, 0.18)", fontWeight: 600 }}
                        >
                          {moriOperatorUiText("已到期需跟进")}
                        </span>
                      ) : null}
                      {parentGoal ? (
                        <span className="mori-mem-pill" title={parentGoal.title}>
                          {moriOperatorUiText("目标：")}{parentGoal.code} {parentGoal.title.slice(0, 18)}
                          {parentGoal.title.length > 18 ? "…" : ""}
                        </span>
                      ) : null}
                    </div>

                    <div
                      style={{ display: "flex", gap: 4, flexShrink: 0 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!closed ? (
                        <SettingsButton
                          type="button"
                          variant="ghost"
                          disabled={busy}
                          title={moriOperatorUiText("立即让助理跟进这项")}
                          onClick={() => void handleTriggerFollowUp(item.id)}
                        >
                          {busy ? <LoaderCircle size={12} className="spinning" /> : <Play size={12} />}
                          <span>{moriOperatorUiText("跟进")}</span>
                        </SettingsButton>
                      ) : null}
                      <SettingsButton
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        title={closed ? "重新打开" : "标为已完成"}
                        onClick={() => void handleToggleDone(item)}
                      >
                        {closed ? <RotateCcw size={12} /> : <CheckCircle2 size={12} />}
                      </SettingsButton>
                      <SettingsButton
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        title={moriOperatorUiText("编辑")}
                        onClick={() => openEditEditor(item)}
                      >
                        <Pencil size={12} />
                      </SettingsButton>
                      <SettingsButton
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        title={moriOperatorUiText("删除")}
                        onClick={() => void handleDelete(item)}
                      >
                        <Trash2 size={12} />
                      </SettingsButton>
                    </div>
                  </div>

                  <div style={{ fontWeight: 600, fontSize: 13.5, lineHeight: 1.4 }}>
                    {item.title}
                  </div>

                  {item.objective ? (
                    <div style={{ fontSize: 12, opacity: 0.78, lineHeight: 1.45 }}>
                      {moriOperatorUiText("目标：")}{item.objective}
                    </div>
                  ) : null}

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 12, opacity: 0.88 }}>
                    {waitingText ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <User size={12} />
                        <span>{moriOperatorUiText("等：")}{waitingText}</span>
                      </span>
                    ) : null}
                    {item.nextFollowUpAt ? (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          color: due ? "#dc2626" : undefined,
                          fontWeight: due ? 600 : undefined,
                        }}
                      >
                        <Clock size={12} />
                        <span>{moriOperatorUiText("下次跟进：")}{formatShortTime(item.nextFollowUpAt)}</span>
                      </span>
                    ) : null}
                    {item.deadlineAt ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <Flag size={12} />
                        <span>{moriOperatorUiText("截止：")}{formatShortTime(item.deadlineAt)}</span>
                      </span>
                    ) : null}
                    <span className="mori-mem-pill">
                      {POLICY_LABELS[item.followUpPolicy]}
                      {item.followUpPolicy === "auto_nudge" ? ` (${item.nudgeCount}/${item.maxNudges})` : ""}
                    </span>
                    <span className="mori-mem-pill">{notifyChannelLabel(item)}</span>
                  </div>

                  {item.nextAction ? (
                    <div style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                      <strong style={{ opacity: 0.75, fontWeight: 600 }}>{moriOperatorUiText("下一步：")}</strong>
                      <span>{item.nextAction}</span>
                    </div>
                  ) : null}

                  {item.latestLogSummary ? (
                    <div
                      style={{
                        fontSize: 11.5,
                        opacity: 0.74,
                        borderTop: "1px dashed var(--border-subtle, rgba(128,128,128,0.2))",
                        paddingTop: 6,
                      }}
                    >
                      {moriOperatorUiText("最近记录（共")} {item.logCount} {moriOperatorUiText("条 ·")} {formatShortTime(item.latestLogAt)}）：
                      {item.latestLogSummary}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        {/* Right detail & timeline drawer */}
        {selectedId ? (
          <div className="mori-mem-editor" style={{ gap: 10, position: "sticky", top: 0 }}>
            <div className="mori-mem-editor-head">
              <strong>
                {detail ? `${detail.item.code} · 跟进详情与记录` : "正在加载详情…"}
              </strong>
              <SettingsButton
                type="button"
                variant="ghost"
                onClick={() => {
                  setSelectedId(null);
                  setDetail(null);
                }}
              >
                <X size={13} />
                <span>{moriOperatorUiText("关闭")}</span>
              </SettingsButton>
            </div>

            {detailLoading && !detail ? (
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, opacity: 0.75 }}>
                <LoaderCircle size={13} className="spinning" />
                <span>{moriOperatorUiText("正在读取跟进时间线…")}</span>
              </div>
            ) : detail ? (
              <>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{detail.item.title}</div>
                {detail.item.executions?.map(run => (
                  <div key={run.key} style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                    <div>{run.subtaskId ? "后台分身" : moriOperatorUiText(run.dispatchJobId ? "飞书派发" : "项目 Agent")} · {moriOperatorUiText(EXECUTION_LABELS[run.status])} · {run.subtaskId || run.branch || run.projectPath}</div>
                    {run.worktreePath && <div>{run.worktreePath}</div>}
                    {run.threadId && <SettingsButton type="button" variant="ghost"
                      onClick={() => void desktopApi().moriAssistantOpenTask(run.threadId!).catch(err => setError(String(err)))}>
                      {moriOperatorUiText("打开工作会话")}
                    </SettingsButton>}
                    {run.sourceThreadId && onSource && <SettingsButton type="button" variant="ghost"
                      onClick={() => onSource(run.sourceThreadId!)}>{moriOperatorUiText("来源对话")}</SettingsButton>}
                  </div>
                ))}
                {detail.parent ? (
                  <div style={{ fontSize: 12, opacity: 0.8 }}>
                    {moriOperatorUiText("所属大目标：")}<strong>{detail.parent.code}</strong> {detail.parent.title}
                  </div>
                ) : null}
                {detail.item.objective ? (
                  <div style={{ fontSize: 12, opacity: 0.82, lineHeight: 1.5 }}>
                    {moriOperatorUiText("完成标准：")}{detail.item.objective}
                  </div>
                ) : null}

                {/* Children list when viewing a Goal */}
                {detail.item.kind === "goal" ? (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      padding: 8,
                      borderRadius: 8,
                      background: "var(--surface-subtle, rgba(128,128,128,0.08))",
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600 }}>
                      {moriOperatorUiText("关联子事项（")}
                      {detail.children.filter((c) => c.status === "done").length}/{detail.children.length} {moriOperatorUiText("已完成）")}
                    </div>
                    {detail.children.length === 0 ? (
                      <span style={{ fontSize: 12, opacity: 0.7 }}>{moriOperatorUiText("暂无归属此目标的具体事项。")}</span>
                    ) : (
                      detail.children.map((child) => (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => setSelectedId(child.id)}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                            textAlign: "left",
                            background: "transparent",
                            border: "none",
                            padding: "4px 2px",
                            cursor: "pointer",
                            color: "inherit",
                            fontSize: 12,
                          }}
                        >
                          <span>
                            <code>{child.code}</code> {child.title}
                          </span>
                          <span
                            className="mori-mem-pill"
                            style={{
                              color: STATUS_META[child.status].color,
                              background: STATUS_META[child.status].bg,
                            }}
                          >
                            {STATUS_META[child.status].label}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                ) : null}

                {/* Append follow-up log form */}
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    padding: 10,
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
                    <MessageSquarePlus size={13} />
                    <span>{moriOperatorUiText("追加跟进记录")}</span>
                  </div>
                  <SettingsTextarea
                    rows={2}
                    placeholder={moriOperatorUiText("记一条最新进展、回复内容或决策结果…")}
                    value={logSummary}
                    onChange={(e) => setLogSummary(e.target.value)}
                  />
                  <div className="mori-mem-editor-fields">
                    <SettingsSelect
                      value={logEventType}
                      onChange={(e) => setLogEventType(e.target.value as WorkItemLogEventType)}
                    >
                      {WORK_ITEM_LOG_EVENT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {LOG_EVENT_LABELS[t]}
                        </option>
                      ))}
                    </SettingsSelect>
                    <SettingsSelect
                      value={logStatus}
                      onChange={(e) => setLogStatus(e.target.value as WorkItemStatus | "")}
                    >
                      <option value="">{moriOperatorUiText("保持当前状态（")}{STATUS_META[detail.item.status].label}）</option>
                      {WORK_ITEM_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {moriOperatorUiText("改状态 →")} {STATUS_META[s].label}
                        </option>
                      ))}
                    </SettingsSelect>
                  </div>
                  <SettingsInput
                    placeholder={moriOperatorUiText("可选：顺手更新下一步动作")}
                    value={logNextAction}
                    onChange={(e) => setLogNextAction(e.target.value)}
                  />
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <SettingsInput
                      type="datetime-local"
                      value={logNextFollowUpLocal}
                      onChange={(e) => setLogNextFollowUpLocal(e.target.value)}
                      style={{ flex: "1 1 160px" }}
                      title={moriOperatorUiText("可选：顺手更新下次跟进时间")}
                    />
                    <SettingsButton
                      type="button"
                      variant="primary"
                      disabled={logging || !logSummary.trim()}
                      onClick={() => void handleAppendLog()}
                    >
                      {logging ? <LoaderCircle size={12} className="spinning" /> : <Check size={12} />}
                      <span>{moriOperatorUiText("写入记录")}</span>
                    </SettingsButton>
                  </div>
                </div>

                {/* Timeline */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, opacity: 0.85 }}>
                    {moriOperatorUiText("跟进记录时间线（")}{detail.logs.length}）
                  </div>
                  {detail.logs.length === 0 ? (
                    <span style={{ fontSize: 12, opacity: 0.7 }}>{moriOperatorUiText("还没有跟进记录。")}</span>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        maxHeight: 340,
                        overflowY: "auto",
                        paddingRight: 4,
                      }}
                    >
                      {detail.logs.map((log) => (
                        <div
                          key={log.id}
                          style={{
                            padding: "8px 10px",
                            borderRadius: 8,
                            background: "var(--surface-subtle, rgba(128,128,128,0.08))",
                            fontSize: 12,
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 6,
                              opacity: 0.75,
                              fontSize: 11,
                            }}
                          >
                            <span>
                              {LOG_ACTOR_LABELS[log.actor] ?? log.actor} · {LOG_EVENT_LABELS[log.eventType]}
                            </span>
                            <span>{formatShortTime(log.createdAt)}</span>
                          </div>
                          <div style={{ lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{log.summary}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
