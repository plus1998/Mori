import {
  Activity,
  AlertTriangle,
  BookOpen,
  Brain,
  ClipboardCheck,
  Crown,
  FolderGit2,
  LoaderCircle,
  Power,
  RefreshCw,
  Save,
  Sliders,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { BashReviewMode } from "../shared/bash-review-ui";
import type { IMPlatform } from "../shared/im-channel";
import {
  OWNER_PRINCIPAL_ID,
  PRINCIPAL_ROLES,
  type InboundEventIngestStatus,
  type OperatorBatchTraceDetail,
  type OperatorProjectView,
  type OperatorSnapshot,
  type PrincipalRecord,
  type PrincipalRole,
} from "../shared/im-operator";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { Switch } from "./components/Switch";
import { MoriOperatorApprovalsTab } from "./MoriOperatorApprovalsTab";
import { MoriOperatorOnboarding } from "./MoriOperatorOnboarding";
import { MoriOperatorKnowledgeTab } from "./MoriOperatorKnowledgeTab";
import { MoriOperatorMemoryTab } from "./MoriOperatorMemoryTab";
import { MoriOperatorPolicyTab, TriageRunWhiteboxCard } from "./MoriOperatorPolicyTab";

type InspectorTab = "messages" | "approvals" | "memory" | "knowledge" | "policy" | "projects" | "members";
type EventFilter =
  | "all"
  | "accepted"
  | "ignored_chat_not_allowed"
  | "ignored_no_mention"
  | "ignored_dm_not_allowed"
  | "rate_limited"
  | "backlog_held";
type MemberFilter = "all" | "owner" | "external" | "internal" | "guest";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

const INGEST_STATUS_META: Record<InboundEventIngestStatus, { label: string; color: string; bg: string }> = {
  accepted: { label: "已接入", color: "#16a34a", bg: "rgba(34, 197, 94, 0.14)" },
  ignored_chat_not_allowed: { label: "非白名单群已拦截", color: "#d97706", bg: "rgba(245, 158, 11, 0.16)" },
  ignored_dm_not_allowed: { label: "私聊范围已拦截", color: "#d97706", bg: "rgba(245, 158, 11, 0.16)" },
  ignored_no_mention: { label: "未@机器人已忽略", color: "#6b7280", bg: "rgba(107, 114, 128, 0.14)" },
  ignored_self: { label: "自身消息已忽略", color: "#6b7280", bg: "rgba(107, 114, 128, 0.14)" },
  rate_limited: { label: "频率限流", color: "#dc2626", bg: "rgba(239, 68, 68, 0.14)" },
  backlog_held: { label: "休眠积压挂起", color: "#7c3aed", bg: "rgba(124, 58, 237, 0.14)" },
};

const ROLE_LABELS: Record<PrincipalRole, string> = {
  owner: "主人 (owner)",
  trusted: "信任协作者 (trusted)",
  colleague: "内部同事 (colleague)",
  guest: "外部/陌生人 (guest)",
};

const NAME_MISSING_LABELS: Record<string, string> = {
  missing_user_base_scope: "缺少飞书 contact:user.base:readonly 权限，姓名无法获取",
  external_dm_no_shared_chat: "外部用户纯私聊且无共同群，暂无法读取姓名",
};

interface ProjectEditorDraft {
  projectPath: string;
  displayName: string;
  aliasesText: string;
  description: string;
  techStack: string;
  defaultBranch: string;
  defaultCoreKind: CoreKind | "";
  defaultProviderId: string;
  defaultModelId: string;
  defaultAccountId: string;
  defaultAntigravityAccountId: string;
  defaultCursorAccountId: string;
  defaultBashReviewMode: BashReviewMode | "";
  boundChatIdsText: string;
  useWorktreeForIm: boolean;
  enabledForOperator: boolean;
}

function toProjectDraft(project: OperatorProjectView): ProjectEditorDraft {
  return {
    projectPath: project.projectPath,
    displayName: project.displayName,
    aliasesText: project.aliases.join(", "),
    description: project.description,
    techStack: project.techStack,
    defaultBranch: project.defaultBranch,
    defaultCoreKind: project.defaultCoreKind ?? "",
    defaultProviderId: project.defaultProviderId ?? "",
    defaultModelId: project.defaultModelId ?? "",
    defaultAccountId: project.defaultAccountId ?? "",
    defaultAntigravityAccountId: project.defaultAntigravityAccountId ?? "",
    defaultCursorAccountId: project.defaultCursorAccountId ?? "",
    defaultBashReviewMode: project.defaultBashReviewMode ?? "",
    boundChatIdsText: project.boundChatIds.join(", "),
    useWorktreeForIm: project.useWorktreeForIm,
    enabledForOperator: project.enabledForOperator,
  };
}

function splitCommaList(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function MoriOperatorInspector({
  onOpenFeishuSettings,
}: {
  onOpenFeishuSettings?: () => void;
}) {
  const [tab, setTab] = useState<InspectorTab>("messages");
  const [snapshot, setSnapshot] = useState<OperatorSnapshot>();
  const [loading, setLoading] = useState(false);
  const [activationBusy, setActivationBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Tab 1: Messages & Trace
  const [eventFilter, setEventFilter] = useState<EventFilter>("all");
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [traceDetail, setTraceDetail] = useState<OperatorBatchTraceDetail | null>(null);
  const [loadingTrace, setLoadingTrace] = useState(false);

  // Tab 3: Projects
  const [selectedProjectPath, setSelectedProjectPath] = useState<string | null>(null);
  const [projectDraft, setProjectDraft] = useState<ProjectEditorDraft | null>(null);
  const [savingProject, setSavingProject] = useState(false);

  // Tab 4: Members
  const [memberFilter, setMemberFilter] = useState<MemberFilter>("all");
  const [syncingMembers, setSyncingMembers] = useState(false);
  const [syncWarnings, setSyncWarnings] = useState<string[]>([]);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [editingNoteById, setEditingNoteById] = useState<Record<string, string>>({});

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const next = await desktopApi().moriOperatorSnapshot();
      setSnapshot(next);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    const off = desktopApi().onMoriOperatorChanged(() => {
      void loadSnapshot();
    });
    return off;
  }, [loadSnapshot]);

  const loadTrace = useCallback(async (batchId: string) => {
    setSelectedBatchId(batchId);
    setLoadingTrace(true);
    try {
      const detail = await desktopApi().moriOperatorGetTraceDetail(batchId);
      setTraceDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTrace(false);
    }
  }, []);

  // Auto-select latest batch when viewing Messages tab
  useEffect(() => {
    if (!selectedBatchId && snapshot?.recentBatches.length) {
      const first = snapshot.recentBatches[0];
      if (first) void loadTrace(first.id);
    }
  }, [selectedBatchId, snapshot?.recentBatches, loadTrace]);

  const principalMap = useMemo(() => {
    const map = new Map<string, PrincipalRecord>();
    for (const member of snapshot?.members ?? []) {
      map.set(member.id, member);
    }
    return map;
  }, [snapshot?.members]);

  const filteredEvents = useMemo(() => {
    const list = snapshot?.recentEvents ?? [];
    if (eventFilter === "all") return list;
    return list.filter((item) => item.ingestStatus === eventFilter);
  }, [snapshot?.recentEvents, eventFilter]);

  const filteredMembers = useMemo(() => {
    const list = snapshot?.members ?? [];
    return list.filter((member) => {
      if (memberFilter === "all") return true;
      if (memberFilter === "owner") return member.role === "owner";
      if (memberFilter === "guest") return member.role === "guest";
      const hasExternal = member.identities.some((id) => id.isExternalTenant);
      if (memberFilter === "external") return hasExternal;
      if (memberFilter === "internal") return !hasExternal && member.identities.length > 0;
      return true;
    });
  }, [snapshot?.members, memberFilter]);

  const selectProject = (project: OperatorProjectView) => {
    setSelectedProjectPath(project.projectPath);
    setProjectDraft(toProjectDraft(project));
    setNotice("");
    setError("");
  };

  const handleSaveProject = async () => {
    if (!projectDraft) return;
    setSavingProject(true);
    setError("");
    setNotice("");
    try {
      const saved = await desktopApi().moriOperatorSaveProjectProfile({
        projectPath: projectDraft.projectPath,
        displayName: projectDraft.displayName.trim() || projectDraft.projectPath,
        aliases: splitCommaList(projectDraft.aliasesText),
        description: projectDraft.description,
        techStack: projectDraft.techStack,
        defaultBranch: projectDraft.defaultBranch,
        defaultCoreKind: projectDraft.defaultCoreKind || null,
        defaultProviderId: projectDraft.defaultProviderId.trim() || null,
        defaultModelId: projectDraft.defaultModelId.trim() || null,
        defaultAccountId: projectDraft.defaultAccountId.trim() || null,
        defaultAntigravityAccountId: projectDraft.defaultAntigravityAccountId.trim() || null,
        defaultCursorAccountId: projectDraft.defaultCursorAccountId.trim() || null,
        defaultBashReviewMode: projectDraft.defaultBashReviewMode || null,
        boundChatIds: splitCommaList(projectDraft.boundChatIdsText),
        useWorktreeForIm: projectDraft.useWorktreeForIm,
        enabledForOperator: projectDraft.enabledForOperator,
      });
      setProjectDraft(toProjectDraft(saved));
      setNotice(`已保存项目「${saved.displayName}」的接线员描述与路由配置。`);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProject(false);
    }
  };

  const handleSyncMembers = async () => {
    setSyncingMembers(true);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorSyncMembers("feishu:default");
      setSyncWarnings(res.warnings);
      setNotice(`已同步 ${res.syncedCount} 条飞书成员身份记录。`);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMembers(false);
    }
  };

  const handleUpdateMember = async (
    id: string,
    patch: { role?: PrincipalRole; note?: string; allowedProjects?: string[]; autoDeliverReply?: boolean },
  ) => {
    setMemberBusyId(id);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorUpdatePrincipal({ id, ...patch });
      setNotice("成员权限与备注已更新。");
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleBindOwner = async (channelId: string, platformUserId: string) => {
    setMemberBusyId(platformUserId);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorBindOwnerIdentity({ channelId, platformUserId });
      setNotice("已将该飞书身份绑定为主人（owner）账号。");
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleActivateOperator = async (platforms: IMPlatform[]) => {
    if (typeof desktopApi().moriOperatorSetActivation !== "function") {
      setError("主进程/Preload 尚未重启以加载接线员开通接口，请重启应用后重试。");
      return;
    }
    setActivationBusy(true);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorSetActivation({
        enabled: true,
        enabledPlatforms: platforms,
      });
      await loadSnapshot();
      setNotice("接线员功能已开通（飞书）。可点击右上角「配置飞书与白名单」完成应用接入。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActivationBusy(false);
    }
  };

  const handleDeactivateOperator = async () => {
    if (typeof desktopApi().moriOperatorSetActivation !== "function") {
      setError("主进程/Preload 尚未重启以加载接线员停用接口，请重启应用后重试。");
      return;
    }
    setActivationBusy(true);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorSetActivation({ enabled: false });
      setConfirmDeactivate(false);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActivationBusy(false);
    }
  };

  const feishuChannel = snapshot?.channels.find((ch) => ch.id === "feishu:default");
  const isActivated = snapshot?.activation ? snapshot.activation.enabled : false;

  const pendingApprovalCount = useMemo(() => {
    if (!snapshot) return undefined;
    const pendingCards = (snapshot.requestCards ?? []).filter((c) => c.status === "pending_owner").length;
    return pendingCards + (snapshot.pendingDraftJobs ?? []).length;
  }, [snapshot]);

  const tabs: Array<{ id: InspectorTab; label: string; icon: typeof Activity; badge?: number | undefined }> = [
    { id: "messages", label: "最近消息与追踪", icon: Activity, badge: snapshot?.recentEvents?.length },
    { id: "approvals", label: "审批与草稿", icon: ClipboardCheck, badge: pendingApprovalCount },
    { id: "memory", label: "记忆库", icon: Brain, badge: snapshot?.memories?.length },
    { id: "knowledge", label: "知识库", icon: BookOpen, badge: snapshot?.knowledgeDocs?.length },
    { id: "policy", label: "策略配置", icon: Sliders },
    { id: "projects", label: "项目与描述", icon: FolderGit2, badge: snapshot?.projects?.length },
    { id: "members", label: "飞书/IM 成员", icon: Users, badge: snapshot?.members?.length },
  ];

  if (!snapshot) {
    return (
      <div
        className="mori-operator-inspector"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flex: "1 1 auto",
          width: "100%",
          height: "100%",
          gap: 8,
          fontSize: 13,
          opacity: 0.78,
        }}
      >
        {error ? (
          <p role="alert" className="mori-error" style={{ margin: 0 }}>
            {error}
          </p>
        ) : (
          <>
            <LoaderCircle size={15} className="spinning" />
            <span>正在加载接线员状态…</span>
          </>
        )}
      </div>
    );
  }

  if (!isActivated) {
    return (
      <MoriOperatorOnboarding
        busy={activationBusy}
        error={error}
        onActivate={handleActivateOperator}
      />
    );
  }

  return (
    <div
      className="mori-operator-inspector"
      style={{
        display: "flex",
        flexDirection: "column",
        flex: "1 1 auto",
        width: "100%",
        height: "100%",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
        padding: "12px 16px",
        gap: 12,
        boxSizing: "border-box",
        pointerEvents: "auto",
      }}
    >
      {/* Top status bar & tabs */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          borderBottom: "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
          paddingBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {tabs.map(({ id, label, icon: Icon, badge }) => {
            const active = tab === id;
            return (
              <SettingsButton
                key={id}
                type="button"
                variant={active ? "primary" : "ghost"}
                onClick={() => setTab(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
                {badge !== undefined ? (
                  <small style={{ opacity: 0.78, fontVariantNumeric: "tabular-nums" }}>
                    ({badge})
                  </small>
                ) : null}
              </SettingsButton>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={`mori-status-pill ${feishuChannel?.status === "connected" ? "is-ready" : ""}`}>
            飞书：{feishuChannel ? feishuChannel.status : "未配置"}
          </span>
          {onOpenFeishuSettings ? (
            <SettingsButton variant="secondary" type="button" onClick={onOpenFeishuSettings}>
              配置飞书与白名单
            </SettingsButton>
          ) : null}
          <SettingsButton
            variant="ghost"
            type="button"
            disabled={loading}
            onClick={() => void loadSnapshot()}
          >
            {loading ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
            <span>刷新</span>
          </SettingsButton>
          {confirmDeactivate ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={activationBusy}
                onClick={() => void handleDeactivateOperator()}
              >
                {activationBusy ? <LoaderCircle size={13} className="spinning" /> : <Power size={13} />}
                <span>确认停用</span>
              </SettingsButton>
              <SettingsButton
                variant="ghost"
                type="button"
                disabled={activationBusy}
                onClick={() => setConfirmDeactivate(false)}
              >
                取消
              </SettingsButton>
            </div>
          ) : (
            <SettingsButton
              variant="ghost"
              type="button"
              title="停用接线员（保留配置与数据，可随时重新开通）"
              onClick={() => setConfirmDeactivate(true)}
            >
              <Power size={14} />
              <span>停用</span>
            </SettingsButton>
          )}
        </div>
      </div>

      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 13 }}>
          {notice}
        </p>
      ) : null}

      {/* Main scrollable content area */}
      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        {tab === "messages" ? (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(280px, 1fr) minmax(320px, 1.3fr)",
              gap: 14,
              height: "100%",
              minHeight: 360,
            }}
          >
            {/* Left pane: Inbound event stream */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                minHeight: 0,
                overflow: "auto",
                paddingRight: 4,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: 13 }}>最近入站消息流（{filteredEvents.length}）</strong>
                <SettingsSelect
                  value={eventFilter}
                  onChange={(event) => setEventFilter(event.target.value as EventFilter)}
                >
                  <option value="all">全部状态</option>
                  <option value="accepted">已接入</option>
                  <option value="ignored_chat_not_allowed">非白名单群已拦截</option>
                  <option value="ignored_no_mention">未@机器人已忽略</option>
                  <option value="ignored_dm_not_allowed">私聊范围已拦截</option>
                  <option value="rate_limited">频率限流</option>
                  <option value="backlog_held">休眠积压挂起</option>
                </SettingsSelect>
              </div>

              {filteredEvents.length === 0 ? (
                <p className="mori-muted" style={{ fontSize: 13 }}>
                  暂无入站消息记录。可在「飞书设置」中勾选 1 个测试群并开启「仅观察模式」进行无副作用入站验证。
                </p>
              ) : null}

              {filteredEvents.map((ev) => {
                const statusMeta = INGEST_STATUS_META[ev.ingestStatus] ?? {
                  label: ev.ingestStatus,
                  color: "#6b7280",
                  bg: "rgba(107,114,128,0.14)",
                };
                const sender = ev.principalId ? principalMap.get(ev.principalId) : undefined;
                const isSelected = Boolean(ev.batchId && ev.batchId === selectedBatchId);
                return (
                  <div
                    key={ev.id}
                    onClick={() => {
                      if (ev.batchId) void loadTrace(ev.batchId);
                    }}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      cursor: ev.batchId ? "pointer" : "default",
                      border: isSelected
                        ? "1px solid #3b82f6"
                        : "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                      background: isSelected ? "rgba(59, 130, 246, 0.08)" : "transparent",
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "2px 7px",
                          borderRadius: 999,
                          color: statusMeta.color,
                          background: statusMeta.bg,
                          fontWeight: 500,
                        }}
                      >
                        {statusMeta.label}
                      </span>
                      <small className="mori-muted">
                        {new Date(ev.receivedAt).toLocaleTimeString("zh-CN")}
                      </small>
                    </div>
                    <div style={{ fontSize: 12, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <strong>{sender?.displayName || ev.senderPlatformId}</strong>
                      <span className="mori-muted">
                        · {ev.chatType === "group" ? `群 ${ev.chatId}` : `私聊 ${ev.chatId}`}
                        {ev.mentionedBot ? " · @机器人" : ""}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        opacity: ev.textContent ? 1 : 0.65,
                      }}
                    >
                      {ev.textContent ||
                        (ev.attachments.length
                          ? `[附件 × ${ev.attachments.length}: ${ev.attachments.map((a) => a.unsupportedReason || a.fileName || a.kind).join(", ")}]`
                          : "（空文本）")}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right pane: Trace detail & Gate 1 prompt preview slot */}
            <div
              style={{
                border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                borderRadius: 10,
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 12,
                minHeight: 0,
                overflow: "auto",
              }}
            >
              <strong style={{ fontSize: 13 }}>端到端决策轨迹与分诊白盒</strong>
              {loadingTrace ? (
                <p className="mori-muted" style={{ fontSize: 13 }}>正在加载追踪详情…</p>
              ) : !traceDetail ? (
                <p className="mori-muted" style={{ fontSize: 13 }}>
                  点击左侧任意「已接入」消息查看其处理轨迹；被白名单或私聊门禁拦截的消息不会进入分诊与执行链路。
                </p>
              ) : (
                <>
                  <div style={{ fontSize: 12, display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <span>批次：<code>{traceDetail.batch.id}</code></span>
                    <span>状态：<strong>{traceDetail.batch.status}</strong></span>
                    <span>优先级：P{traceDetail.batch.priority}</span>
                    {traceDetail.batch.policyRevision !== undefined ? (
                      <span>策略版本：v{traceDetail.batch.policyRevision}</span>
                    ) : null}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {traceDetail.steps.map((step) => {
                      const stepThreadId =
                        typeof step.detail.threadId === "string" && step.detail.threadId.trim()
                          ? step.detail.threadId.trim()
                          : typeof step.detail.targetThreadId === "string" &&
                              step.detail.targetThreadId.trim() &&
                              step.detail.targetThreadId !== "new_thread"
                            ? step.detail.targetThreadId.trim()
                            : undefined;
                      return (
                      <div
                        key={step.id}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 8,
                          border: "1px solid var(--border-subtle, rgba(128,128,128,0.18))",
                          fontSize: 12,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <strong>
                            #{step.seq} [{step.stage}] · {step.status}
                          </strong>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            {stepThreadId && typeof window.eco?.moriAssistantOpenTask === "function" ? (
                              <SettingsButton
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                  void window.eco!.moriAssistantOpenTask(stepThreadId).catch((err) => {
                                    setError(err instanceof Error ? err.message : String(err));
                                  });
                                }}
                              >
                                打开关联工作会话
                              </SettingsButton>
                            ) : null}
                            <small className="mori-muted">
                              {new Date(step.occurredAt).toLocaleTimeString("zh-CN")}
                            </small>
                          </div>
                        </div>
                        <p style={{ margin: "4px 0 0" }}>{step.summary}</p>
                        {step.error ? (
                          <p className="mori-error" style={{ margin: "4px 0 0" }}>
                            {step.error}
                          </p>
                        ) : null}
                        {Object.keys(step.detail).length > 0 ? (
                          <details style={{ marginTop: 6 }}>
                            <summary
                              className="mori-muted"
                              style={{ cursor: "pointer", fontSize: 11, userSelect: "none" }}
                            >
                              查看技术参数
                            </summary>
                            <pre
                              style={{
                                margin: "6px 0 0",
                                padding: 8,
                                borderRadius: 6,
                                background: "rgba(128,128,128,0.08)",
                                fontSize: 11,
                                overflowX: "auto",
                              }}
                            >
                              {JSON.stringify(step.detail, null, 2)}
                            </pre>
                          </details>
                        ) : null}
                      </div>
                      );
                    })}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>第一关分诊白盒详情</strong>
                    {traceDetail.triageRuns.length === 0 ? (
                      <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                        当前批次尚未执行第一关分诊调用（例如处于「仅观察模式」）。可在「策略配置」Tab 中配置模型后直接用 Dry-Run 测试。
                      </p>
                    ) : (
                      traceDetail.triageRuns.map((run) => (
                        <TriageRunWhiteboxCard key={run.id} run={run} />
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}

        {tab === "approvals" && snapshot ? (
          <MoriOperatorApprovalsTab snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "memory" && snapshot ? (
          <MoriOperatorMemoryTab snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "knowledge" && snapshot ? (
          <MoriOperatorKnowledgeTab snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "policy" && snapshot ? (
          <MoriOperatorPolicyTab snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "projects" ? (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(240px, 0.9fr) minmax(320px, 1.4fr)",
              gap: 14,
              minHeight: 360,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <strong style={{ fontSize: 13 }}>
                全部本地项目（{snapshot?.projects.length ?? 0}）
              </strong>
              {(snapshot?.projects ?? []).length === 0 ? (
                <p className="mori-muted" style={{ fontSize: 12 }}>
                  当前未检测到桌面工作区项目。请先在 Mori 主界面打开或添加项目目录。
                </p>
              ) : null}
              {(snapshot?.projects ?? []).map((proj) => {
                const active = selectedProjectPath === proj.projectPath;
                return (
                  <button
                    key={proj.projectPath}
                    type="button"
                    onClick={() => selectProject(proj)}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      borderRadius: 10,
                      cursor: "pointer",
                      border: active
                        ? "1px solid #3b82f6"
                        : "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                      background: active ? "rgba(59, 130, 246, 0.08)" : "transparent",
                      color: "inherit",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>{proj.displayName}</strong>
                      <small className="mori-muted">
                        会话 {proj.threadCount}
                        {proj.runningThreadCount ? ` · 运行中 ${proj.runningThreadCount}` : ""}
                      </small>
                    </div>
                    <small className="mori-muted" style={{ fontFamily: "monospace", fontSize: 11, wordBreak: "break-all" }}>
                      {proj.projectPath}
                    </small>
                    <small className="mori-muted" style={{ fontSize: 12 }}>
                      {proj.description
                        ? proj.description.slice(0, 72)
                        : "（尚未填写项目描述，建议补充以便第一关准确路由）"}
                    </small>
                  </button>
                );
              })}
            </div>

            <div
              style={{
                border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                borderRadius: 10,
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              {!projectDraft ? (
                <p className="mori-muted" style={{ fontSize: 13 }}>
                  点击左侧任意项目以编辑其别名、职责描述、绑定飞书群 ID 和 Worktree 隔离开关。
                </p>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <strong style={{ fontSize: 14 }}>编辑项目档案</strong>
                    <SettingsButton
                      variant="primary"
                      type="button"
                      disabled={savingProject}
                      onClick={() => void handleSaveProject()}
                    >
                      {savingProject ? <LoaderCircle size={14} className="spinning" /> : <Save size={14} />}
                      <span>保存项目描述</span>
                    </SettingsButton>
                  </div>
                  <small className="mori-muted" style={{ fontFamily: "monospace", fontSize: 11 }}>
                    {projectDraft.projectPath}
                  </small>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>项目显示名</span>
                    <SettingsInput
                      value={projectDraft.displayName}
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, displayName: e.target.value } : d))
                      }
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>口语别名（逗号分隔，例如：支付中心, billing, 结算）</span>
                    <SettingsInput
                      value={projectDraft.aliasesText}
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, aliasesText: e.target.value } : d))
                      }
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>项目业务与职责描述（喂给第一关分诊与接线员判断路由）</span>
                    <SettingsTextarea
                      rows={4}
                      value={projectDraft.description}
                      placeholder="例如：负责公司核心订单支付、微信/支付宝回调与对账服务，核心入口在 src/payment..."
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, description: e.target.value } : d))
                      }
                    />
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                      <span>技术栈</span>
                      <SettingsInput
                        value={projectDraft.techStack}
                        placeholder="TypeScript / Electron / SQLite"
                        onChange={(e) =>
                          setProjectDraft((d) => (d ? { ...d, techStack: e.target.value } : d))
                        }
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                      <span>默认分支</span>
                      <SettingsInput
                        value={projectDraft.defaultBranch}
                        placeholder="main"
                        onChange={(e) =>
                          setProjectDraft((d) => (d ? { ...d, defaultBranch: e.target.value } : d))
                        }
                      />
                    </label>
                  </div>

                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>强绑定的飞书群 chat_id（逗号分隔）</span>
                    <SettingsInput
                      value={projectDraft.boundChatIdsText}
                      placeholder="oc_xxx, oc_yyy"
                      onChange={(e) =>
                        setProjectDraft((d) => (d ? { ...d, boundChatIdsText: e.target.value } : d))
                      }
                    />
                  </label>

                  {/* Per-project Work Agent override (Harness + Provider + Model + Account + Permission) */}
                  {(() => {
                    const dispatchModels = snapshot?.dispatchModelOptions ?? [];
                    const dispatchAccounts = snapshot?.dispatchAccountOptions ?? [];
                    const codexAccounts = dispatchAccounts.filter((a) => a.kind === "codex_chatgpt");
                    const acpAccounts = dispatchAccounts.filter(
                      (a) => a.kind === "antigravity" || a.kind === "cursor",
                    );
                    const effectiveCore =
                      projectDraft.defaultCoreKind ||
                      snapshot?.policy.published.bundle.dispatchDefaults?.coreKind ||
                      "codex";
                    const selectedModelVal =
                      projectDraft.defaultProviderId && projectDraft.defaultModelId
                        ? `${projectDraft.defaultProviderId}::${projectDraft.defaultModelId}`
                        : "";
                    const selectedAcpAccountVal = projectDraft.defaultAntigravityAccountId
                      ? `antigravity::${projectDraft.defaultAntigravityAccountId}`
                      : projectDraft.defaultCursorAccountId
                        ? `cursor::${projectDraft.defaultCursorAccountId}`
                        : "";
                    return (
                      <div
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          background: "rgba(128, 128, 128, 0.06)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        <strong style={{ fontSize: 12 }}>
                          本项目专属任务 Agent 派发配置（留空则继承「策略配置」中的全局预设）
                        </strong>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                            <span>专属 Harness</span>
                            <SettingsSelect
                              value={projectDraft.defaultCoreKind}
                              onChange={(e) => {
                                const nextCore = e.target.value as CoreKind | "";
                                setProjectDraft((d) =>
                                  d
                                    ? {
                                        ...d,
                                        defaultCoreKind: nextCore,
                                        defaultProviderId: "",
                                        defaultModelId: "",
                                        defaultAccountId: "",
                                        defaultAntigravityAccountId: "",
                                        defaultCursorAccountId: "",
                                      }
                                    : d,
                                );
                              }}
                            >
                              <option value="">继承全局默认 ({snapshot?.policy.published.bundle.dispatchDefaults?.coreKind ?? "codex"})</option>
                              <option value="codex">Codex (codex)</option>
                              <option value="claude">Claude Code (claude)</option>
                              <option value="pi">Pi (pi)</option>
                              <option value="acp">ACP (Antigravity / Cursor)</option>
                            </SettingsSelect>
                          </label>

                          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                            <span>专属执行权限</span>
                            <SettingsSelect
                              value={projectDraft.defaultBashReviewMode}
                              onChange={(e) =>
                                setProjectDraft((d) =>
                                  d
                                    ? { ...d, defaultBashReviewMode: e.target.value as BashReviewMode | "" }
                                    : d,
                                )
                              }
                            >
                              <option value="">
                                继承全局默认 ({snapshot?.policy.published.bundle.dispatchDefaults?.bashReviewMode ?? "allow_all"})
                              </option>
                              <option value="allow_all">完全访问 (allow_all)</option>
                              <option value="auto">AI 自动审批 (auto)</option>
                              <option value="always">每次确认 (always)</option>
                            </SettingsSelect>
                          </label>

                          {effectiveCore !== "acp" ? (
                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                              <span>专属服务商 + 模型</span>
                              <SettingsSelect
                                value={selectedModelVal}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setProjectDraft((d) => {
                                    if (!d) return d;
                                    if (!val) return { ...d, defaultProviderId: "", defaultModelId: "" };
                                    const sep = val.indexOf("::");
                                    return {
                                      ...d,
                                      defaultProviderId: val.slice(0, sep),
                                      defaultModelId: val.slice(sep + 2),
                                    };
                                  });
                                }}
                              >
                                <option value="">继承全局默认模型</option>
                                {dispatchModels.map((opt) => {
                                  const val = `${opt.providerId}::${opt.modelId}`;
                                  return (
                                    <option key={val} value={val}>
                                      {opt.providerName} / {opt.displayName}
                                    </option>
                                  );
                                })}
                              </SettingsSelect>
                            </label>
                          ) : (
                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                              <span>专属 ACP 模型 ID（可选）</span>
                              <SettingsInput
                                value={projectDraft.defaultModelId}
                                placeholder="留空继承全局/账号默认"
                                onChange={(e) =>
                                  setProjectDraft((d) =>
                                    d ? { ...d, defaultModelId: e.target.value } : d,
                                  )
                                }
                              />
                            </label>
                          )}

                          {effectiveCore === "codex" ? (
                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                              <span>专属 Codex ChatGPT 账号</span>
                              <SettingsSelect
                                value={projectDraft.defaultAccountId}
                                onChange={(e) =>
                                  setProjectDraft((d) =>
                                    d ? { ...d, defaultAccountId: e.target.value } : d,
                                  )
                                }
                              >
                                <option value="">继承全局默认账号</option>
                                {codexAccounts.map((acc) => (
                                  <option key={acc.id} value={acc.id}>
                                    {acc.label}
                                  </option>
                                ))}
                              </SettingsSelect>
                            </label>
                          ) : null}

                          {effectiveCore === "acp" ? (
                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                              <span>专属 ACP 账号（Antigravity / Cursor）</span>
                              <SettingsSelect
                                value={selectedAcpAccountVal}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setProjectDraft((d) => {
                                    if (!d) return d;
                                    if (val.startsWith("antigravity::")) {
                                      return {
                                        ...d,
                                        defaultAntigravityAccountId: val.slice("antigravity::".length),
                                        defaultCursorAccountId: "",
                                      };
                                    }
                                    if (val.startsWith("cursor::")) {
                                      return {
                                        ...d,
                                        defaultAntigravityAccountId: "",
                                        defaultCursorAccountId: val.slice("cursor::".length),
                                      };
                                    }
                                    return {
                                      ...d,
                                      defaultAntigravityAccountId: "",
                                      defaultCursorAccountId: "",
                                    };
                                  });
                                }}
                              >
                                <option value="">继承全局默认 ACP 账号</option>
                                {acpAccounts.map((acc) => (
                                  <option key={`${acc.kind}::${acc.id}`} value={`${acc.kind}::${acc.id}`}>
                                    {acc.label}
                                  </option>
                                ))}
                              </SettingsSelect>
                            </label>
                          ) : null}
                        </div>
                      </div>
                    );
                  })()}

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
                    <span>IM 写任务自动开启 Git Worktree 隔离（保留工作 Agent 全权限）</span>
                    <Switch
                      checked={projectDraft.useWorktreeForIm}
                      onCheckedChange={(checked) =>
                        setProjectDraft((d) => (d ? { ...d, useWorktreeForIm: checked } : d))
                      }
                    />
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
                    <span>允许接线员路由到此项目</span>
                    <Switch
                      checked={projectDraft.enabledForOperator}
                      onCheckedChange={(checked) =>
                        setProjectDraft((d) => (d ? { ...d, enabledForOperator: checked } : d))
                      }
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}

        {tab === "members" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong style={{ fontSize: 13 }}>飞书 / IM 成员与权限映射（{filteredMembers.length}）</strong>
                <SettingsSelect
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value as MemberFilter)}
                >
                  <option value="all">全部成员</option>
                  <option value="owner">主人 (owner)</option>
                  <option value="external">外部租户成员</option>
                  <option value="internal">内部租户成员</option>
                  <option value="guest">陌生人 (guest)</option>
                </SettingsSelect>
              </div>
              <SettingsButton
                variant="primary"
                type="button"
                disabled={syncingMembers}
                onClick={() => void handleSyncMembers()}
              >
                {syncingMembers ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
                <span>{syncingMembers ? "同步中…" : "同步飞书成员（群聊 + 通讯录）"}</span>
              </SettingsButton>
            </div>

            {syncWarnings.length > 0 ? (
              <div
                role="alert"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "rgba(245, 158, 11, 0.14)",
                  color: "#b45309",
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                  <AlertTriangle size={15} />
                  <span>成员同步提示（权限缺口显式告知）：</span>
                </div>
                {syncWarnings.map((warning, idx) => (
                  <div key={idx}>• {warning}</div>
                ))}
              </div>
            ) : null}

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {filteredMembers.map((member) => {
                const isOwner = member.id === OWNER_PRINCIPAL_ID;
                const noteValue = editingNoteById[member.id] ?? member.note;
                const firstFeishuIdentity = member.identities.find((id) => id.platform === "feishu");
                return (
                  <div
                    key={member.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {isOwner ? <Crown size={15} color="#eab308" /> : null}
                        <strong style={{ fontSize: 13 }}>
                          {member.displayName || firstFeishuIdentity?.platformUserId || member.id}
                        </strong>
                        {member.identities.some((i) => i.isExternalTenant) ? (
                          <span
                            style={{
                              fontSize: 11,
                              padding: "1px 6px",
                              borderRadius: 999,
                              background: "rgba(245, 158, 11, 0.16)",
                              color: "#d97706",
                            }}
                          >
                            外部租户
                          </span>
                        ) : null}
                        <small className="mori-muted" style={{ fontFamily: "monospace", fontSize: 11 }}>
                          {member.id}
                        </small>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <SettingsSelect
                          value={member.role}
                          disabled={isOwner || memberBusyId === member.id}
                          onChange={(e) =>
                            void handleUpdateMember(member.id, {
                              role: e.target.value as PrincipalRole,
                            })
                          }
                        >
                          {PRINCIPAL_ROLES.map((role) => (
                            <option key={role} value={role} disabled={role === "owner" && !isOwner}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </SettingsSelect>

                        {!isOwner && firstFeishuIdentity ? (
                          <SettingsButton
                            variant="secondary"
                            type="button"
                            disabled={memberBusyId === firstFeishuIdentity.platformUserId}
                            onClick={() =>
                              void handleBindOwner(
                                firstFeishuIdentity.channelId,
                                firstFeishuIdentity.platformUserId,
                              )
                            }
                          >
                            <Crown size={13} />
                            <span>设为主人账号</span>
                          </SettingsButton>
                        ) : null}
                      </div>
                    </div>

                    {member.identities.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                        {member.identities.map((ident) => (
                          <div key={`${ident.channelId}:${ident.platformUserId}`} className="mori-muted">
                            <span>
                              [{ident.platform}] <code>{ident.platformUserId}</code>
                              {ident.rawName ? ` · 平台名：${ident.rawName}` : ""}
                              {ident.tenantKey ? ` · 租户：${ident.tenantKey}` : ""}
                              {ident.sourceChatIds.length ? ` · 共同群：${ident.sourceChatIds.length} 个` : ""}
                            </span>
                            {ident.nameMissingReason ? (
                              <span style={{ color: "#d97706", marginLeft: 6 }}>
                                ⚠ {NAME_MISSING_LABELS[ident.nameMissingReason] ?? ident.nameMissingReason}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <small className="mori-muted">尚未绑定任何飞书/微信平台账号</small>
                    )}

                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <SettingsInput
                        value={noteValue}
                        placeholder="备注（例如：支付系统后端负责人 / 客户方 PM）"
                        onChange={(e) =>
                          setEditingNoteById((prev) => ({ ...prev, [member.id]: e.target.value }))
                        }
                      />
                      <SettingsButton
                        variant="secondary"
                        type="button"
                        disabled={memberBusyId === member.id || noteValue === member.note}
                        onClick={() => void handleUpdateMember(member.id, { note: noteValue })}
                      >
                        保存备注
                      </SettingsButton>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
