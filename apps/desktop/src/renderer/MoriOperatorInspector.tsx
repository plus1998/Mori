import type { CoreKind } from "@eco/runtime/core-runtime";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Brain,
  CircleHelp,
  ClipboardCheck,
  Compass,
  Crown,
  FolderGit2,
  Info,
  LoaderCircle,
  Plus,
  Power,
  RefreshCw,
  Save,
  Sliders,
  Users,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { BashReviewMode } from "../shared/bash-review-ui";
import type { IMPlatform } from "../shared/im-channel";
import {
  type DecisionTraceStage,
  type DecisionTraceStatus,
  type InboundEventIngestStatus,
  type MessageBatchStatus,
  type OperatorBatchTraceDetail,
  type OperatorProjectView,
  type OperatorSnapshot,
  OWNER_PRINCIPAL_ID,
  PRINCIPAL_ROLES,
  type PrincipalRecord,
  type PrincipalRole,
} from "../shared/im-operator";
import type { MoriAssistantSnapshot } from "../shared/mori-assistant";
import {
  evaluateOperatorSetupReadiness,
  type OperatorSetupStepId,
} from "../shared/operator-setup-readiness";
import { AppMessage, useAppMessage } from "./AppMessage";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { Switch } from "./components/Switch";
import { ICON_STROKE } from "./icon-metrics";
import { MoriOperatorApprovalsTab } from "./MoriOperatorApprovalsTab";
import { MoriOperatorKnowledgeTab } from "./MoriOperatorKnowledgeTab";
import { MoriOperatorMemoryTab } from "./MoriOperatorMemoryTab";
import { MoriOperatorOnboarding } from "./MoriOperatorOnboarding";
import { MoriOperatorPolicyTab, TriageRunWhiteboxCard } from "./MoriOperatorPolicyTab";
import { MoriOperatorSetupWizard } from "./MoriOperatorSetupWizard";

type InspectorTab = "messages" | "approvals" | "memory" | "knowledge" | "policy" | "projects" | "members";
// Derived from the enum rather than restated, so a new ingest status stays filterable.
type EventFilter = "all" | InboundEventIngestStatus;
type MemberFilter = "all" | "owner" | "external" | "internal" | "guest";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

/** The name a person is known by on their IM platform beats the local label ("主人"). */
function principalDisplayName(principal: PrincipalRecord | undefined, fallback: string): string {
  if (!principal) return fallback;
  // Prefer the Feishu identity, but keep looking when it has no name — an empty rawName on
  // the Feishu row must not hide a name that another identity does carry.
  const named =
    principal.identities.find((item) => item.platform === "feishu" && item.rawName?.trim()) ??
    principal.identities.find((item) => item.rawName?.trim());
  return named?.rawName || principal.displayName || fallback;
}

function RoleTag({ role }: { role: PrincipalRole }) {
  return <span className="mori-op-role-tag">{ROLE_SHORT_LABELS[role]}</span>;
}

const ID_POPUP_MAX_WIDTH = 300;
const POPUP_VIEWPORT_MARGIN = 8;
/** Long enough to cross the 6px gap onto the popup, short enough to feel immediate. */
const POPUP_CLOSE_DELAY_MS = 160;

interface OperatorIdField {
  label: string;
  value: string;
}
interface OperatorIdGroup {
  /** Stable list key; identities can share a platform, so the heading is not unique. */
  id: string;
  heading: string;
  fields: OperatorIdField[];
}

/**
 * Hover/focus popup for long identifiers.
 *
 * A native `title` was tried first and does not surface in this app's windows, so the
 * affordance is rendered instead. Portalled to <body> because the row clips its overflow.
 *
 * Closing is delayed rather than immediate on purpose: the popup is a sibling of the
 * trigger in the DOM, so leaving the icon would otherwise unmount it before the pointer
 * arrives, and the identifiers exist to be selected and copied.
 */
function OperatorHintPopup({
  label,
  icon: Icon = Info,
  children,
}: {
  label: string;
  /** Info for "what is this value", help for "what does this do". */
  icon?: typeof Info;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const anchorRef = useRef<DOMRect | null>(null);
  /** Guards the flip against re-running: correcting `pos` re-triggers the layout effect. */
  const placedRef = useRef(false);
  const popupId = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeNow = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, [cancelClose]);

  const scheduleClose = useCallback(
    (buttons?: number) => {
      // A drag-selection still holds a button; closing mid-drag would drop the selection.
      if (buttons !== undefined && buttons !== 0) return;
      cancelClose();
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setOpen(false);
      }, POPUP_CLOSE_DELAY_MS);
    },
    [cancelClose],
  );

  const show = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(ID_POPUP_MAX_WIDTH, window.innerWidth - POPUP_VIEWPORT_MARGIN * 2);
    anchorRef.current = rect;
    placedRef.current = false;
    setPos({
      top: rect.bottom + 6,
      left: Math.max(
        POPUP_VIEWPORT_MARGIN,
        Math.min(rect.left, window.innerWidth - width - POPUP_VIEWPORT_MARGIN),
      ),
    });
    cancelClose();
    setOpen(true);
  }, [cancelClose]);

  // A trigger near the bottom edge would push the popup past the viewport, so it is placed
  // provisionally below and then flipped above once its real height is known. Runs before
  // paint, so the wrong placement is never visible.
  useLayoutEffect(() => {
    if (!open || placedRef.current) return;
    const popup = popupRef.current;
    const anchor = anchorRef.current;
    if (!popup || !anchor) return;
    placedRef.current = true;
    const height = popup.offsetHeight;
    const fitsBelow = anchor.bottom + 6 + height <= window.innerHeight - POPUP_VIEWPORT_MARGIN;
    if (fitsBelow) return;
    const above = anchor.top - 6 - height;
    setPos((current) => ({
      ...current,
      // Flip up when there is room; otherwise pin the bottom edge inside the viewport.
      top:
        above >= POPUP_VIEWPORT_MARGIN
          ? above
          : Math.max(POPUP_VIEWPORT_MARGIN, window.innerHeight - POPUP_VIEWPORT_MARGIN - height),
    }));
    // `placedRef` is what stops this re-running after the correction; `pos` must stay out.
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeNow();
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".mori-op-idinfo-popup")) return;
      closeNow();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [open, closeNow]);

  useEffect(() => cancelClose, [cancelClose]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="mori-op-idinfo"
        aria-label={label}
        aria-describedby={open ? popupId : undefined}
        onPointerEnter={show}
        onPointerLeave={(event) => scheduleClose(event.buttons)}
        onFocus={show}
        onBlur={() => scheduleClose()}
      >
        <Icon size={13} strokeWidth={ICON_STROKE} />
      </button>
      {open
        ? createPortal(
            // No role="tooltip": that role is for non-interactive content, and this is
            // meant to be hovered into and text-selected.
            <div
              ref={popupRef}
              id={popupId}
              className="mori-op-idinfo-popup"
              style={{ top: pos.top, left: pos.left, maxWidth: ID_POPUP_MAX_WIDTH }}
              onPointerEnter={cancelClose}
              onPointerLeave={(event) => scheduleClose(event.buttons)}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * Outcome tones map to the --op-* tokens in mori-assistant.css, which are re-declared per
 * theme. Every value clears WCAG AA (4.5:1) on both the card and hover surfaces of both
 * themes; the hexes this replaced were tuned for neither.
 */
type OpTone = "pass" | "block" | "wait" | "fail" | "hold" | "muted";

const INGEST_STATUS_META: Record<InboundEventIngestStatus, { label: string; tone: OpTone }> = {
  accepted: { label: "已接入", tone: "pass" },
  ignored_chat_not_allowed: { label: "非白名单群", tone: "block" },
  ignored_dm_not_allowed: { label: "私聊超范围", tone: "block" },
  ignored_no_mention: { label: "未@机器人", tone: "muted" },
  ignored_self: { label: "自身消息", tone: "muted" },
  rate_limited: { label: "限流", tone: "fail" },
  backlog_held: { label: "积压挂起", tone: "hold" },
};

/** Chip order is fixed on purpose: it follows the funnel, so chips never reorder under you. */
const EVENT_FILTER_ORDER: InboundEventIngestStatus[] = [
  "accepted",
  "ignored_chat_not_allowed",
  "ignored_dm_not_allowed",
  "ignored_no_mention",
  "ignored_self",
  "rate_limited",
  "backlog_held",
];

const TRACE_STAGE_LABELS: Record<DecisionTraceStage, string> = {
  stage0_ingest: "入站采集",
  stage1_identity_rule: "身份与规则门禁",
  context_assemble: "上下文组装",
  gate1_triage: "第一关分诊",
  gate2_operator: "第二关接线员",
  dispatch: "派发",
  agent_exec: "Agent 执行",
  outbox: "回执发送",
};

const TRACE_STATUS_META: Record<DecisionTraceStatus, { label: string; tone: OpTone }> = {
  ok: { label: "通过", tone: "pass" },
  skipped: { label: "跳过", tone: "muted" },
  blocked: { label: "已阻断", tone: "block" },
  waiting: { label: "等待中", tone: "wait" },
  error: { label: "失败", tone: "fail" },
};

const BATCH_STATUS_META: Record<MessageBatchStatus, { label: string; tone: OpTone }> = {
  debouncing: { label: "合批等待", tone: "muted" },
  queued: { label: "排队中", tone: "muted" },
  triaging: { label: "分诊中", tone: "wait" },
  operating: { label: "接线员处理中", tone: "wait" },
  dispatched: { label: "已派发", tone: "pass" },
  replied: { label: "已回复", tone: "pass" },
  awaiting_owner: { label: "等待主人", tone: "block" },
  ignored: { label: "已忽略", tone: "muted" },
  failed: { label: "失败", tone: "fail" },
};

/** Group headings in the identifier popup read as prose, so the raw enum stays out of them. */
const PLATFORM_LABELS: Record<IMPlatform, string> = {
  feishu: "飞书",
  wechat: "微信",
};

/** Brand mark per platform, shipped under public/ and served from the renderer root. */
const PLATFORM_ICONS: Partial<Record<IMPlatform, string>> = {
  feishu: "./platform-icons/feishu.png",
};

/** Role names as the interface should say them: Chinese only, no enum leaked into the label. */
const ROLE_SHORT_LABELS: Record<PrincipalRole, string> = {
  owner: "主人",
  trusted: "信任协作者",
  colleague: "内部同事",
  guest: "外部/陌生人",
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

const FEISHU_STATUS_LABELS: Record<string, string> = {
  connected: "已连接",
  connecting: "连接中…",
  reconnecting: "重连中…",
  disconnected: "未连接",
  error: "连接异常",
};

export function MoriOperatorInspector({
  assistantSnapshot,
  onRefreshAssistant,
  onOpenFeishuSettings,
  onOpenModelProviders,
  settingsOpen = false,
}: {
  assistantSnapshot?: MoriAssistantSnapshot | undefined;
  onRefreshAssistant?: (() => Promise<void>) | undefined;
  onOpenFeishuSettings?: (() => void) | undefined;
  onOpenModelProviders?: (() => void) | undefined;
  settingsOpen?: boolean | undefined;
}) {
  const [tab, setTab] = useState<InspectorTab>("messages");
  const [snapshot, setSnapshot] = useState<OperatorSnapshot>();
  const [localAssistantSnapshot, setLocalAssistantSnapshot] = useState<MoriAssistantSnapshot>();
  const [loading, setLoading] = useState(false);
  const [activationBusy, setActivationBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardInitialStep, setWizardInitialStep] = useState<OperatorSetupStepId | undefined>(
    undefined,
  );
  const [error, setError] = useState("");
  const { state: appMessage, dismiss: dismissAppMessage, showSuccess } = useAppMessage();

  const effectiveAssistantSnapshot = assistantSnapshot ?? localAssistantSnapshot;

  const loadLocalAssistant = useCallback(async () => {
    if (assistantSnapshot !== undefined) return;
    try {
      const next = await desktopApi().moriAssistantSnapshot(undefined, false);
      setLocalAssistantSnapshot(next);
    } catch {
      // Surface operator snapshot errors separately; assistant snapshot retries on refresh.
    }
  }, [assistantSnapshot]);

  // Tab 1: Messages & Trace
  const [eventFilter, setEventFilter] = useState<EventFilter>("all");
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [traceDetail, setTraceDetail] = useState<OperatorBatchTraceDetail | null>(null);
  const batchStatusMeta = traceDetail
    ? (BATCH_STATUS_META[traceDetail.batch.status as MessageBatchStatus] ?? {
        label: traceDetail.batch.status,
        tone: "muted" as OpTone,
      })
    : undefined;
  const [loadingTrace, setLoadingTrace] = useState(false);

  // Tab 3: Projects
  const [projectDraft, setProjectDraft] = useState<ProjectEditorDraft | null>(null);
  const [savingProject, setSavingProject] = useState(false);
  const [projectCandidates, setProjectCandidates] = useState<OperatorProjectView[] | null>(null);
  const [projectToAdd, setProjectToAdd] = useState("");
  const selectedProject = snapshot?.projects.find((project) => project.projectPath === projectDraft?.projectPath);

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

  const reloadAll = useCallback(async () => {
    await Promise.all([
      loadSnapshot(),
      onRefreshAssistant ? onRefreshAssistant() : loadLocalAssistant(),
    ]);
  }, [loadSnapshot, onRefreshAssistant, loadLocalAssistant]);

  useEffect(() => {
    void loadSnapshot();
    void loadLocalAssistant();
    const offOperator = desktopApi().onMoriOperatorChanged(() => {
      void loadSnapshot();
    });
    const offAssistant =
      assistantSnapshot === undefined
        ? desktopApi().onMoriAssistantChanged(() => {
            void loadLocalAssistant();
          })
        : undefined;
    return () => {
      offOperator();
      offAssistant?.();
    };
  }, [loadSnapshot, loadLocalAssistant, assistantSnapshot]);

  // Reload both snapshots immediately after user returns from the Settings overlay (e.g. adding a model provider).
  const prevSettingsOpenRef = useRef(settingsOpen);
  useEffect(() => {
    if (prevSettingsOpenRef.current && !settingsOpen) {
      void reloadAll();
    }
    prevSettingsOpenRef.current = settingsOpen;
  }, [settingsOpen, reloadAll]);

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

  const senderNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const member of snapshot?.members ?? []) {
      for (const identity of member.identities) {
        const name = identity.rawName.trim() || (member.role === "owner" ? "" : member.displayName.trim());
        if (name) names.set(`${identity.channelId}:${identity.platformUserId}`, name);
      }
    }
    return names;
  }, [snapshot?.members]);

  const resolveGroupChatName = useCallback(
    (channelId: string, chatId: string, directName?: string): string | undefined => {
      const explicit = directName?.trim();
      if (explicit) return explicit;
      const fromSnapshot = snapshot?.chatNames?.[`${channelId}:${chatId}`]?.trim();
      if (fromSnapshot) return fromSnapshot;
      return undefined;
    },
    [snapshot?.chatNames],
  );

  // Memoised so the `?? []` fallback does not hand the memos a fresh array every render.
  const recentEvents = snapshot?.recentEvents;
  const events = useMemo(() => recentEvents ?? [], [recentEvents]);

  const eventCounts = useMemo(() => {
    const map = new Map<InboundEventIngestStatus, number>();
    for (const event of events) {
      map.set(event.ingestStatus, (map.get(event.ingestStatus) ?? 0) + 1);
    }
    return map;
  }, [events]);

  const filteredEvents = useMemo(() => {
    if (eventFilter === "all") return events;
    return events.filter((item) => item.ingestStatus === eventFilter);
  }, [events, eventFilter]);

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
    setProjectDraft(toProjectDraft(project));
    dismissAppMessage();
    setError("");
  };

  const openProjectPicker = async () => {
    setSavingProject(true);
    setError("");
    try {
      const projects = await desktopApi().moriOperatorListProjects();
      setProjectCandidates(projects.filter((project) => project.inDesktopWorkspace && !project.enabledForOperator));
      setProjectToAdd("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProject(false);
    }
  };

  const setProjectEnabled = async (project: OperatorProjectView, enabled: boolean) => {
    setSavingProject(true);
    setError("");
    dismissAppMessage();
    try {
      const saved = await desktopApi().moriOperatorSaveProjectProfile({
        projectPath: project.projectPath,
        displayName: project.displayName,
        enabledForOperator: enabled,
      });
      if (enabled) {
        setProjectCandidates(null);
        selectProject(saved);
      } else {
        setProjectDraft(null);
        setProjectCandidates(null);
      }
      showSuccess(enabled ? `已接入项目「${saved.displayName}」。` : `已移除项目「${saved.displayName}」的接线。`);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProject(false);
    }
  };

  const handleSaveProject = async () => {
    if (!projectDraft) return;
    setSavingProject(true);
    setError("");
    dismissAppMessage();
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
      });
      setProjectDraft(toProjectDraft(saved));
      showSuccess(`已保存项目「${saved.displayName}」的接线员描述与路由配置。`);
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
    dismissAppMessage();
    try {
      const res = await desktopApi().moriOperatorSyncMembers("feishu:default");
      setSyncWarnings(res.warnings);
      showSuccess(`已同步 ${res.syncedCount} 条飞书成员身份记录。`);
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
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorUpdatePrincipal({ id, ...patch });
      showSuccess("成员权限与备注已更新。");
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
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorBindOwnerIdentity({ channelId, platformUserId });
      showSuccess("已将该飞书身份绑定为主人（owner）账号。");
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleUnbindOwner = async (
    channelId: string,
    platformUserId: string,
    targetRole?: Exclude<PrincipalRole, "owner">,
    displayLabel?: string,
  ) => {
    if (typeof desktopApi().moriOperatorUnbindOwnerIdentity !== "function") {
      setError("主进程/Preload 尚未重启以加载取消主人接口，请重启应用后重试。");
      return;
    }
    setMemberBusyId(platformUserId);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorUnbindOwnerIdentity({
        channelId,
        platformUserId,
        ...(targetRole ? { targetRole } : {}),
      });
      showSuccess(`已取消「${displayLabel?.trim() || platformUserId}」的主人身份，已恢复为普通成员。`);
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
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorSetActivation({
        enabled: true,
        enabledPlatforms: platforms,
      });
      await reloadAll();
      setWizardInitialStep("models");
      setWizardOpen(true);
      showSuccess("接线员功能已开通，已为你打开快速引导。");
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
    dismissAppMessage();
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

  const readiness = useMemo(
    () => (snapshot ? evaluateOperatorSetupReadiness(snapshot, effectiveAssistantSnapshot) : undefined),
    [snapshot, effectiveAssistantSnapshot],
  );

  const openWizard = (stepId?: OperatorSetupStepId) => {
    setWizardInitialStep(stepId ?? readiness?.firstIncompleteStepId ?? "models");
    setWizardOpen(true);
  };

  const tabs: Array<{ id: InspectorTab; label: string; icon: typeof Activity; badge?: number | undefined }> =
    [
      { id: "messages", label: "消息与追踪", icon: Activity, badge: snapshot?.recentEvents?.length },
      { id: "approvals", label: "审批与草稿", icon: ClipboardCheck, badge: pendingApprovalCount },
      { id: "memory", label: "记忆库", icon: Brain, badge: snapshot?.memories?.length },
      { id: "knowledge", label: "知识库", icon: BookOpen, badge: snapshot?.knowledgeDocs?.length },
      { id: "policy", label: "策略配置", icon: Sliders },
      { id: "projects", label: "项目与描述", icon: FolderGit2, badge: snapshot?.projects?.length },
      { id: "members", label: "成员", icon: Users, badge: snapshot?.members?.length },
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
    return <MoriOperatorOnboarding busy={activationBusy} error={error} onActivate={handleActivateOperator} />;
  }

  if (wizardOpen && readiness) {
    return (
      <div className="mori-operator-inspector" style={{ flex: "1 1 auto", width: "100%", height: "100%", minHeight: 0, overflow: "hidden" }}>
        <MoriOperatorSetupWizard
          operatorSnapshot={snapshot}
          assistantSnapshot={effectiveAssistantSnapshot}
          readiness={readiness}
          initialStep={wizardInitialStep}
          onReloadAll={reloadAll}
          onClose={() => setWizardOpen(false)}
          onOpenModelProviders={onOpenModelProviders}
        />
      </div>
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
                  <small style={{ opacity: 0.78, fontVariantNumeric: "tabular-nums" }}>({badge})</small>
                ) : null}
              </SettingsButton>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className={`mori-status-pill ${feishuChannel?.status === "connected" ? "is-ready" : ""}`}>
            飞书：{feishuChannel ? (FEISHU_STATUS_LABELS[feishuChannel.status] ?? feishuChannel.status) : "未配置"}
          </span>
          <SettingsButton
            variant={readiness?.hasBlockingIssues ? "primary" : "secondary"}
            type="button"
            onClick={() => openWizard()}
          >
            <Compass size={14} />
            <span>
              {readiness?.hasBlockingIssues
                ? `快速引导 (${readiness.requiredDoneCount}/${readiness.requiredTotalCount})`
                : "快速引导"}
            </span>
          </SettingsButton>
          {onOpenFeishuSettings ? (
            <SettingsButton variant="ghost" type="button" onClick={onOpenFeishuSettings}>
              飞书设置
            </SettingsButton>
          ) : null}
          <SettingsButton
            variant="ghost"
            type="button"
            disabled={loading}
            onClick={() => void reloadAll()}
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

      {readiness && (readiness.hasBlockingIssues || readiness.hasRecommendedIssues) ? (
        <div
          className="mori-op-setup-banner"
          data-tone={readiness.hasBlockingIssues ? "fail" : "block"}
        >
          <div className="mori-op-setup-banner-copy">
            <div className="mori-op-setup-banner-head">
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <strong>
                {readiness.hasBlockingIssues
                  ? `还有 ${readiness.blockingItems.length} 项必配设置未完成（${readiness.requiredDoneCount}/${readiness.requiredTotalCount}）`
                  : `基础已连通，还有 ${readiness.recommendedItems.length} 项建议完善`}
              </strong>
            </div>
            <div className="mori-op-setup-banner-items">
              {[...readiness.blockingItems, ...readiness.recommendedItems].slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="mori-op-setup-banner-chip"
                  data-tone={item.status === "blocked" ? "fail" : "block"}
                  onClick={() => openWizard(item.stepId)}
                  title={item.detail}
                >
                  <span>{item.title}</span>
                  <small>· {item.status === "blocked" ? "缺口" : "提示"}</small>
                </button>
              ))}
            </div>
          </div>
          <SettingsButton
            variant={readiness.hasBlockingIssues ? "primary" : "secondary"}
            type="button"
            onClick={() => openWizard(readiness.firstIncompleteStepId)}
          >
            <Compass size={14} />
            <span>继续快速引导</span>
          </SettingsButton>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          {error}
        </p>
      ) : null}
      {appMessage ? (
        <AppMessage kind={appMessage.kind} message={appMessage.message} onDismiss={dismissAppMessage} />
      ) : null}

      {/* Main scrollable content area */}
      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        {tab === "messages" ? (
          <div className="mori-op-columns">
            {/* Left pane: Inbound event stream */}
            <div className="mori-op-pane">
              <span className="mori-op-section-title">入站消息流</span>
              {/* Same ghost/primary pill filters the memory tab uses. The counts stay: a
                  filtering pipeline's story is its drop-off. */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <SettingsButton
                  type="button"
                  variant={eventFilter === "all" ? "primary" : "ghost"}
                  onClick={() => setEventFilter("all")}
                >
                  全部 ({events.length})
                </SettingsButton>
                {EVENT_FILTER_ORDER.map((status) => {
                  const count = eventCounts.get(status) ?? 0;
                  if (count === 0) return null;
                  return (
                    <SettingsButton
                      key={status}
                      type="button"
                      variant={eventFilter === status ? "primary" : "ghost"}
                      onClick={() => setEventFilter(status)}
                    >
                      {INGEST_STATUS_META[status].label} ({count})
                    </SettingsButton>
                  );
                })}
              </div>

              {filteredEvents.length === 0 ? (
                <p className="mori-op-empty">
                  {readiness?.hasBlockingIssues
                    ? "尚未完成全部必配项，请先点击上方「继续快速引导」完成模型、飞书应用与长连接配置。"
                    : "暂无入站消息记录。在飞书白名单群中 @机器人 或私聊发送一条消息即可在此查看完整分诊轨迹。"}
                </p>
              ) : null}

              {filteredEvents.length > 0 ? (
                <div className="mori-op-list">
                  {filteredEvents.map((ev) => {
                    const statusMeta = INGEST_STATUS_META[ev.ingestStatus] ?? {
                      label: ev.ingestStatus,
                      tone: "muted" as OpTone,
                    };
                    const senderName = senderNames.get(`${ev.channelId}:${ev.senderPlatformId}`);
                    const isSelected = Boolean(ev.batchId && ev.batchId === selectedBatchId);
                    const groupChatName =
                      ev.chatType === "group"
                        ? resolveGroupChatName(ev.channelId, ev.chatId, ev.chatName)
                        : undefined;
                    const cardTitle =
                      ev.chatType === "group"
                        ? groupChatName
                          ? `群 ${groupChatName} (${ev.chatId})`
                          : `群（暂未获取到群名） ${ev.chatId}`
                        : `私聊 ${ev.chatId}`;
                    return (
                      <div
                        key={ev.id}
                        data-tone={statusMeta.tone}
                        className={["mori-op-card", "is-clickable", isSelected ? "is-selected" : ""]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => {
                          if (ev.batchId) void loadTrace(ev.batchId);
                        }}
                        title={cardTitle}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span className="mori-op-badge">{statusMeta.label}</span>
                          <strong>{senderName ?? ev.senderPlatformId}</strong>
                          {/* The owner is the one sender whose standing matters while reading a
                              stream; tagging every sender would put a second pill on each row. */}
                          {ev.principalId === OWNER_PRINCIPAL_ID ? <RoleTag role="owner" /> : null}
                          <small className="mori-muted mori-op-chat-source">
                            {ev.chatType === "group" ? (
                              <>
                                群聊 ·{" "}
                                {groupChatName ? (
                                  <span className="mori-op-chat-name">{groupChatName}</span>
                                ) : (
                                  <code className="mori-op-mono">{ev.chatId}</code>
                                )}
                              </>
                            ) : (
                              "私聊"
                            )}
                            {ev.mentionedBot ? " · @机器人" : ""}
                          </small>
                          <small className="mori-muted mori-op-mono" style={{ marginLeft: "auto" }}>
                            {new Date(ev.receivedAt).toLocaleTimeString("zh-CN")}
                          </small>
                        </div>
                        <div className="mori-op-event-text" style={{ opacity: ev.textContent ? 1 : 0.65 }}>
                          {ev.textContent ||
                            (ev.attachments.length
                              ? `[附件 × ${ev.attachments.length}: ${ev.attachments.map((a) => a.unsupportedReason || a.fileName || a.kind).join(", ")}]`
                              : "（空文本）")}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {/* Right pane: Trace detail & Gate 1 prompt preview slot */}
            <div className="mori-op-pane">
              <span className="mori-op-section-title">决策轨迹与分诊白盒</span>
              {loadingTrace ? (
                <p className="mori-op-empty">正在加载追踪详情…</p>
              ) : !traceDetail ? (
                <p className="mori-op-empty">
                  点击左侧任意「已接入」消息查看其处理轨迹；被白名单或私聊门禁拦截的消息不会进入分诊与执行链路。
                </p>
              ) : (
                <>
                  <div className="mori-op-batch-meta" data-tone={batchStatusMeta?.tone ?? "muted"}>
                    <span>
                      批次 <code className="mori-op-mono">{traceDetail.batch.id}</code>
                    </span>
                    <span
                      title={
                        traceDetail.batch.chatType === "group"
                          ? `群 ${traceDetail.batch.chatId}`
                          : `私聊 ${traceDetail.batch.chatId}`
                      }
                    >
                      来源{" "}
                      {traceDetail.batch.chatType === "group" ? (
                        (() => {
                          const batchChatName = resolveGroupChatName(
                            traceDetail.batch.channelId,
                            traceDetail.batch.chatId,
                            traceDetail.batch.chatName,
                          );
                          return batchChatName ? (
                            <strong>群聊 · {batchChatName}</strong>
                          ) : (
                            <>
                              群聊 · <code className="mori-op-mono">{traceDetail.batch.chatId}</code>
                            </>
                          );
                        })()
                      ) : (
                        <strong>私聊</strong>
                      )}
                    </span>
                    <span>
                      状态{" "}
                      <strong className="mori-op-batch-state">
                        {batchStatusMeta?.label ?? traceDetail.batch.status}
                      </strong>
                    </span>
                    <span>优先级 P{traceDetail.batch.priority}</span>
                    {traceDetail.batch.policyRevision !== undefined ? (
                      <span>策略版本 v{traceDetail.batch.policyRevision}</span>
                    ) : null}
                  </div>

                  <div className="mori-op-timeline">
                    {traceDetail.steps.map((step) => {
                      const stepThreadId =
                        typeof step.detail.threadId === "string" && step.detail.threadId.trim()
                          ? step.detail.threadId.trim()
                          : typeof step.detail.targetThreadId === "string" &&
                              step.detail.targetThreadId.trim() &&
                              step.detail.targetThreadId !== "new_thread"
                            ? step.detail.targetThreadId.trim()
                            : undefined;
                      const stepMeta = TRACE_STATUS_META[step.status] ?? {
                        label: step.status,
                        tone: "muted" as OpTone,
                      };
                      return (
                        <div
                          key={step.id}
                          data-tone={stepMeta.tone}
                          className="mori-op-card mori-op-timeline-item"
                        >
                          <div className="mori-op-timeline-head">
                            <span className="mori-op-mono mori-op-timeline-seq">{step.seq}</span>
                            <strong className="mori-op-timeline-stage">
                              {TRACE_STAGE_LABELS[step.stage] ?? step.stage}
                            </strong>
                            <span className="mori-op-badge">{stepMeta.label}</span>
                            {step.durationMs !== undefined ? (
                              <span className="mori-muted mori-op-mono mori-op-timeline-duration">
                                {step.durationMs} ms
                              </span>
                            ) : null}
                            <div className="mori-op-timeline-actions">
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
                              <small className="mori-muted mori-op-mono">
                                {new Date(step.occurredAt).toLocaleTimeString("zh-CN")}
                              </small>
                            </div>
                          </div>
                          <p className="mori-op-timeline-summary">{step.summary}</p>
                          {step.error ? (
                            <p className="mori-error" style={{ margin: 0 }}>
                              {step.error}
                            </p>
                          ) : null}
                          {Object.keys(step.detail).length > 0 ? (
                            <details>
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

                  <div className="mori-op-triage">
                    <span className="mori-op-section-title">第一关分诊</span>
                    {traceDetail.triageRuns.length === 0 ? (
                      <p className="mori-op-empty">
                        当前批次尚未执行第一关分诊调用（例如处于「仅观察模式」）。可在「策略配置」Tab
                        中配置模型后直接用 Dry-Run 测试。
                      </p>
                    ) : (
                      traceDetail.triageRuns.map((run) => <TriageRunWhiteboxCard key={run.id} run={run} />)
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
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: 13 }}>已接入项目（{snapshot.projects.length}）</strong>
                <SettingsButton
                  disabled={savingProject}
                  aria-expanded={projectCandidates !== null}
                  onClick={() => projectCandidates ? setProjectCandidates(null) : void openProjectPicker()}
                >
                  {projectCandidates ? "取消" : <><Plus size={14} /> 添加项目</>}
                </SettingsButton>
              </div>
              {projectCandidates ? (
                projectCandidates.length > 0 ? (
                  <div style={{ display: "grid", gap: 6 }}>
                    <SettingsSelect
                      aria-label="选择要接入的本地项目"
                      disabled={savingProject}
                      value={projectToAdd}
                      onChange={(event) => setProjectToAdd(event.target.value)}
                    >
                      <option value="">选择要接入的本地项目</option>
                      {projectCandidates.map((project) => (
                        <option key={project.projectPath} value={project.projectPath}>
                          {project.displayName} ({project.projectPath})
                        </option>
                      ))}
                    </SettingsSelect>
                    <SettingsButton
                      variant="primary"
                      disabled={savingProject || !projectToAdd}
                      onClick={() => {
                        const project = projectCandidates.find((item) => item.projectPath === projectToAdd);
                        if (project) void setProjectEnabled(project, true);
                      }}
                    >
                      确认接入
                    </SettingsButton>
                  </div>
                ) : (
                  <p className="mori-muted" style={{ fontSize: 12 }}>当前没有可添加的本地项目。</p>
                )
              ) : null}
              {snapshot.projects.length === 0 && !projectCandidates ? (
                <p className="mori-muted" style={{ fontSize: 12 }}>
                  暂无已接入项目。点击「添加项目」选择接线员可以路由到的项目。
                </p>
              ) : null}
              {snapshot.projects.map((proj) => {
                const active = selectedProject?.projectPath === proj.projectPath;
                return (
                  <button
                    key={proj.projectPath}
                    type="button"
                    disabled={savingProject}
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
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>{proj.displayName}</strong>
                      <small className="mori-muted">
                        会话 {proj.threadCount}
                        {proj.runningThreadCount ? ` · 运行中 ${proj.runningThreadCount}` : ""}
                      </small>
                    </div>
                    <small
                      className="mori-muted"
                      style={{ fontFamily: "monospace", fontSize: 11, wordBreak: "break-all" }}
                    >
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
              {!projectDraft || !selectedProject ? (
                <p className="mori-muted" style={{ fontSize: 13 }}>
                  选择已接入的项目，编辑项目描述和路由配置。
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
                              <option value="">
                                继承全局默认 (
                                {snapshot?.policy.published.bundle.dispatchDefaults?.coreKind ?? "codex"})
                              </option>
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
                                继承全局默认 (
                                {snapshot?.policy.published.bundle.dispatchDefaults?.bashReviewMode ??
                                  "allow_all"}
                                )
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
                                  setProjectDraft((d) => (d ? { ...d, defaultModelId: e.target.value } : d))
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
                                  setProjectDraft((d) => (d ? { ...d, defaultAccountId: e.target.value } : d))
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

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12,
                    }}
                  >
                    <span>IM 写任务自动开启 Git Worktree 隔离（保留工作 Agent 全权限）</span>
                    <Switch
                      checked={projectDraft.useWorktreeForIm}
                      onCheckedChange={(checked) =>
                        setProjectDraft((d) => (d ? { ...d, useWorktreeForIm: checked } : d))
                      }
                    />
                  </div>

                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <SettingsButton
                      variant="danger"
                      disabled={savingProject}
                      onClick={() => void setProjectEnabled(selectedProject, false)}
                    >
                      移除接线
                    </SettingsButton>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}

        {tab === "members" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong style={{ fontSize: 13 }}>成员（{filteredMembers.length}）</strong>
                <SettingsSelect
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value as MemberFilter)}
                >
                  <option value="all">全部成员</option>
                  <option value="owner">主人</option>
                  <option value="external">外部成员</option>
                  <option value="internal">内部成员</option>
                  <option value="guest">陌生人</option>
                </SettingsSelect>
              </div>
              {/* Wrapped so the space-between row keeps the action and its hint together
                  instead of spreading three children to both edges. */}
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <SettingsButton
                  variant="primary"
                  type="button"
                  disabled={syncingMembers}
                  onClick={() => void handleSyncMembers()}
                >
                  {syncingMembers ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
                  <span>{syncingMembers ? "同步中…" : "同步会话"}</span>
                </SettingsButton>
                {/* The label no longer carries the scope, so the question mark does. */}
                <OperatorHintPopup label="同步会话说明" icon={CircleHelp}>
                  <p className="mori-op-idinfo-prose">
                    从飞书拉取群聊与通讯录，补齐成员姓名、所属租户与共同群关系。只读操作，不会向任何会话发送消息。
                  </p>
                </OperatorHintPopup>
              </div>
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
                const singleOwnerIdentity =
                  isOwner && member.identities.length === 1 ? member.identities[0] : undefined;
                const hasMultipleOwnerIdentities = isOwner && member.identities.length > 1;
                const noteValue = editingNoteById[member.id] ?? member.note;
                const firstFeishuIdentity = member.identities.find((id) => id.platform === "feishu");
                // The name a person is known by on the IM platform is what the owner recognises,
                // so it leads the row; when owner has multiple bound accounts, avoid naming the
                // shared owner card after only one of them.
                const primaryIdentity = firstFeishuIdentity ?? member.identities[0];
                const memberTitle = hasMultipleOwnerIdentities
                  ? `主人（已绑定 ${member.identities.length} 个账号）`
                  : principalDisplayName(member, primaryIdentity?.platformUserId || member.id);
                const memberIdGroups: OperatorIdGroup[] = [
                  { id: member.id, heading: "成员", fields: [{ label: "成员 ID", value: member.id }] },
                  ...member.identities.map((ident) => ({
                    id: `${ident.channelId}:${ident.platformUserId}`,
                    heading:
                      member.identities.length > 1 && ident.platform === "feishu"
                        ? "飞书账号"
                        : (PLATFORM_LABELS[ident.platform] ?? ident.platform),
                    fields: [
                      { label: "用户 ID", value: ident.platformUserId },
                      // A bare `false` does not prove "same tenant": the contact-list path
                      // writes it as a default, and the chat path only compares when both
                      // tenant keys are known. Without a key there is nothing to state.
                      ...(ident.isExternalTenant
                        ? [{ label: "租户", value: "外部" }]
                        : ident.tenantKey
                          ? [{ label: "租户", value: "内部" }]
                          : []),
                      ...(ident.tenantKey ? [{ label: "租户 ID", value: ident.tenantKey }] : []),
                    ],
                  })),
                ];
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
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      {/* flex-basis 0 + min-width 0 is what keeps the title from evicting the
                        controls: a member without a platform name falls back to a 36-char
                        `ou_…` id that cannot break, and with basis auto it wrapped the whole
                        row instead of truncating. Wrapping now only happens when the controls
                        alone cannot fit. */}
                      <div
                        style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 0", minWidth: 0 }}
                      >
                        {isOwner ? <Crown size={15} color="#eab308" style={{ flex: "none" }} /> : null}
                        <strong
                          style={{
                            fontSize: 13,
                            minWidth: 0,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={memberTitle}
                        >
                          {memberTitle}
                        </strong>
                        <RoleTag role={member.role} />
                        {member.identities.some((i) => i.isExternalTenant) ? (
                          <span
                            style={{
                              flex: "none",
                              fontSize: 11,
                              padding: "1px 6px",
                              borderRadius: 999,
                              background: "rgba(245, 158, 11, 0.16)",
                              color: "#d97706",
                            }}
                          >
                            外部
                          </span>
                        ) : null}
                        {/* Identifiers are 36+ unbroken chars each and nobody reads them inline;
                            they live behind one hover affordance for the whole card. */}
                        <OperatorHintPopup label="查看成员标识符">
                          {memberIdGroups.map((group) => (
                            <div key={group.id} className="mori-op-idinfo-group">
                              <div className="mori-op-idinfo-heading">{group.heading}</div>
                              {group.fields.map((field) => (
                                <div key={field.label} className="mori-op-idinfo-field">
                                  <div className="mori-op-idinfo-label">{field.label}</div>
                                  <div className="mori-op-idinfo-value">{field.value}</div>
                                </div>
                              ))}
                            </div>
                          ))}
                        </OperatorHintPopup>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 0 auto" }}>
                        <SettingsSelect
                          value={member.role}
                          disabled={
                            (isOwner && !singleOwnerIdentity) ||
                            memberBusyId === member.id ||
                            (singleOwnerIdentity
                              ? memberBusyId === singleOwnerIdentity.platformUserId
                              : false)
                          }
                          title={
                            hasMultipleOwnerIdentities
                              ? "当前主人绑定了多个平台账号，请在下方逐个取消主人"
                              : undefined
                          }
                          onChange={(e) => {
                            const nextRole = e.target.value as PrincipalRole;
                            if (isOwner && singleOwnerIdentity && nextRole !== "owner") {
                              void handleUnbindOwner(
                                singleOwnerIdentity.channelId,
                                singleOwnerIdentity.platformUserId,
                                nextRole,
                                singleOwnerIdentity.rawName,
                              );
                              return;
                            }
                            void handleUpdateMember(member.id, { role: nextRole });
                          }}
                        >
                          {PRINCIPAL_ROLES.map((role) => (
                            <option key={role} value={role} disabled={role === "owner" && !isOwner}>
                              {ROLE_SHORT_LABELS[role]}
                            </option>
                          ))}
                        </SettingsSelect>

                        {singleOwnerIdentity ? (
                          <SettingsButton
                            variant="ghost"
                            type="button"
                            disabled={memberBusyId === singleOwnerIdentity.platformUserId}
                            onClick={() =>
                              void handleUnbindOwner(
                                singleOwnerIdentity.channelId,
                                singleOwnerIdentity.platformUserId,
                                undefined,
                                singleOwnerIdentity.rawName,
                              )
                            }
                          >
                            <span>取消主人</span>
                          </SettingsButton>
                        ) : null}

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
                          <div
                            key={`${ident.channelId}:${ident.platformUserId}`}
                            className="mori-muted"
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            {/* Platform reads as a brand mark and shared chats as icon + count;
                                both keep a text label, because a glyph alone says nothing. */}
                            <span className="mori-op-identity-facts">
                              {PLATFORM_ICONS[ident.platform] ? (
                                <img
                                  className="mori-op-platform-icon"
                                  src={PLATFORM_ICONS[ident.platform]}
                                  alt={PLATFORM_LABELS[ident.platform] ?? ident.platform}
                                  width={14}
                                  height={14}
                                />
                              ) : (
                                <span>{PLATFORM_LABELS[ident.platform] ?? ident.platform}</span>
                              )}
                              {ident.sourceChatIds.length > 0 ? (
                                <span
                                  className="mori-op-shared-chats"
                                  title={`共同群 ${ident.sourceChatIds.length} 个`}
                                >
                                  <Users size={12} strokeWidth={ICON_STROKE} />
                                  <span className="mori-op-mono">{ident.sourceChatIds.length}</span>
                                </span>
                              ) : null}
                              {ident.rawName &&
                              (hasMultipleOwnerIdentities || ident.rawName !== primaryIdentity?.rawName) ? (
                                <span>{ident.rawName}</span>
                              ) : null}
                              {ident.nameMissingReason ? (
                                <span className="mori-op-identity-warning">
                                  ⚠ {NAME_MISSING_LABELS[ident.nameMissingReason] ?? ident.nameMissingReason}
                                </span>
                              ) : null}
                            </span>
                            {hasMultipleOwnerIdentities ? (
                              <SettingsButton
                                variant="ghost"
                                type="button"
                                disabled={memberBusyId === ident.platformUserId}
                                onClick={() =>
                                  void handleUnbindOwner(
                                    ident.channelId,
                                    ident.platformUserId,
                                    undefined,
                                    ident.rawName,
                                  )
                                }
                              >
                                <span>取消主人</span>
                              </SettingsButton>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <small className="mori-muted">
                        尚未绑定任何飞书/微信平台账号，可在下方成员列表点击「设为主人账号」绑定
                      </small>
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
