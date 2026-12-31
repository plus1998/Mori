import { UserFacingErrorText } from "./UserFacingErrorText";
import { useTranslation } from "react-i18next";
import {i18n} from "./i18n";
import { moriOperatorUiText } from "./mori-ui-copy";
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
  ListChecks,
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
import {
  type AssistantKind,
  defaultFeishuChannelIdForAssistant,
} from "../shared/mori-assistants";
import type { MoriAssistantSnapshot } from "../shared/mori-assistant";
import {
  evaluateOperatorSetupReadiness,
  evaluatePersonalSetupReadiness,
  type OperatorSetupStepId,
  type PersonalSetupStepId,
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
import { MoriOperatorMembersTab } from "./MoriOperatorMembersTab";
import { MoriOperatorMemoryTab } from "./MoriOperatorMemoryTab";
import { MoriOperatorOnboarding } from "./MoriOperatorOnboarding";
import { MoriOperatorPolicyTab, TriageRunWhiteboxCard } from "./MoriOperatorPolicyTab";
import { MoriOperatorProjectsTab } from "./MoriOperatorProjectsTab";
import { MoriOperatorSetupWizard } from "./MoriOperatorSetupWizard";
import { MoriOperatorWorkTrackerTab } from "./MoriOperatorWorkTrackerTab";
import { MoriPersonalSetupWizard } from "./MoriPersonalSetupWizard";

type InspectorTab = "messages" | "approvals" | "work_tracker" | "memory" | "knowledge" | "policy" | "projects" | "members";
// Derived from the enum rather than restated, so a new ingest status stays filterable.
type EventFilter = "all" | InboundEventIngestStatus;
type MemberFilter = "all" | "owner" | "external" | "internal" | "guest";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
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
  return <span className="mori-op-role-tag">{moriOperatorUiText(ROLE_SHORT_LABELS[role])}</span>;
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
  received: { label: "已收到", tone: "wait" },
  ignored_duplicate: { label: "重复推送", tone: "muted" },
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
  "received",
  "ignored_duplicate",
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
  gate1_triage: "历史判别记录",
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
  defaultGrokAccountId: string;
  defaultDispatchMode: "recommended" | "manual" | "";
  defaultRecommendedAccounts: import("../shared/recommended-accounts").RecommendedAccountPolicy | null;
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
    defaultGrokAccountId: project.defaultGrokAccountId ?? "",
    defaultDispatchMode: project.defaultDispatchMode ?? "",
    defaultRecommendedAccounts: project.defaultRecommendedAccounts ?? null,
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
  mode = "full",
  assistantId,
  assistantKind,
  initialTab,
  initialWizardOpen,
  onWizardClose,
  assistantSnapshot,
  onRefreshAssistant,
  onOpenSettings,
  onOpenWizard,
  onOpenFeishuSettings,
  onOpenModelProviders,
  settingsOpen = false,
}: {
  mode?: "inbox" | "full" | undefined;
  assistantId?: string;
  assistantKind?: AssistantKind;
  initialTab?: InspectorTab;
  initialWizardOpen?: boolean | undefined;
  onWizardClose?: (() => void) | undefined;
  assistantSnapshot?: MoriAssistantSnapshot | undefined;
  onRefreshAssistant?: (() => Promise<void>) | undefined;
  onOpenSettings?: (() => void) | undefined;
  onOpenWizard?: (() => void) | undefined;
  onOpenFeishuSettings?: (() => void) | undefined;
  onOpenModelProviders?: (() => void) | undefined;
  settingsOpen?: boolean | undefined;
}) {
  const { i18n: uiLocale } = useTranslation();
  const isInboxOnly = mode === "inbox";
  const isPersonal = assistantKind === "personal" || assistantId === "personal";
  const defaultChannelId = assistantId ? defaultFeishuChannelIdForAssistant(assistantId) : "feishu:default";
  const [tab, setTab] = useState<InspectorTab>(
    initialTab ?? (isInboxOnly ? "messages" : isPersonal ? "memory" : "messages"),
  );
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [snapshot, setSnapshot] = useState<OperatorSnapshot>();
  const [localAssistantSnapshot, setLocalAssistantSnapshot] = useState<MoriAssistantSnapshot>();
  const [loading, setLoading] = useState(false);
  const [activationBusy, setActivationBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(Boolean(initialWizardOpen));
  const [wizardInitialStep, setWizardInitialStep] = useState<OperatorSetupStepId | undefined>(
    undefined,
  );
  const [personalWizardStep, setPersonalWizardStep] = useState<PersonalSetupStepId | undefined>(
    undefined,
  );
  useEffect(() => {
    setWizardOpen(Boolean(initialWizardOpen));
  }, [initialWizardOpen, assistantId]);
  const [error, setError] = useState("");
  const { state: appMessage, dismiss: dismissAppMessage, showSuccess } = useAppMessage();

  const resolvedAssistantId = assistantId ?? (isPersonal ? "personal" : undefined);
  const rawAssistantSnapshot = assistantSnapshot ?? localAssistantSnapshot;
  const effectiveAssistantSnapshot =
    rawAssistantSnapshot &&
    resolvedAssistantId &&
    rawAssistantSnapshot.assistantId &&
    rawAssistantSnapshot.assistantId !== resolvedAssistantId
      ? undefined
      : rawAssistantSnapshot;
  const operatorLoadSeqRef = useRef(0);
  const localAsstLoadSeqRef = useRef(0);

  const loadLocalAssistant = useCallback(async () => {
    if (assistantSnapshot !== undefined) return;
    const seq = ++localAsstLoadSeqRef.current;
    try {
      const next = await desktopApi().moriAssistantSnapshot(undefined, false, assistantId);
      if (seq !== localAsstLoadSeqRef.current) return;
      if (!resolvedAssistantId || !next.assistantId || next.assistantId === resolvedAssistantId) {
        setLocalAssistantSnapshot(next);
      }
    } catch {
      // Surface operator snapshot errors separately; assistant snapshot retries on refresh.
    }
  }, [assistantSnapshot, assistantId, resolvedAssistantId]);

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
    const seq = ++operatorLoadSeqRef.current;
    setLoading(true);
    try {
      const next = await desktopApi().moriOperatorSnapshot(assistantId);
      if (seq !== operatorLoadSeqRef.current) return;
      setSnapshot(next);
      setError("");
    } catch (err) {
      if (seq !== operatorLoadSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === operatorLoadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [assistantId]);

  const reloadAll = useCallback(async () => {
    await Promise.all([
      loadSnapshot(),
      onRefreshAssistant ? onRefreshAssistant() : loadLocalAssistant(),
    ]);
  }, [loadSnapshot, onRefreshAssistant, loadLocalAssistant]);

  useEffect(() => {
    operatorLoadSeqRef.current += 1;
    localAsstLoadSeqRef.current += 1;
    setSnapshot(undefined);
    setLocalAssistantSnapshot(undefined);
    setSelectedBatchId(null);
    setTraceDetail(null);
    setProjectDraft(null);
    void loadSnapshot();
    void loadLocalAssistant();
    const offOperator = desktopApi().onMoriOperatorChanged((changedId) => {
      if (!changedId || !assistantId || changedId === assistantId) {
        void loadSnapshot();
      }
    });
    const offAssistant =
      assistantSnapshot === undefined
        ? window.eco?.onMoriAssistantsChanged?.((evt) => {
            if (evt.reason === "registry") return;
            if (!evt.assistantId || !resolvedAssistantId || evt.assistantId === resolvedAssistantId) {
              void loadLocalAssistant();
            }
          })
        : undefined;
    return () => {
      operatorLoadSeqRef.current += 1;
      localAsstLoadSeqRef.current += 1;
      offOperator();
      offAssistant?.();
    };
  }, [loadSnapshot, loadLocalAssistant, assistantSnapshot, assistantId, resolvedAssistantId]);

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
      const detail = await desktopApi().moriOperatorGetTraceDetail(batchId, assistantId);
      setTraceDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTrace(false);
    }
  }, [assistantId]);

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
      const projects = await desktopApi().moriOperatorListProjects(assistantId);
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
      }, assistantId);
      if (enabled) {
        setProjectCandidates(null);
        selectProject(saved);
      } else {
        setProjectDraft(null);
        setProjectCandidates(null);
      }
      showSuccess(enabled ? moriOperatorUiText("已接入项目「{{v0}}」。", {v0: saved.displayName}) : moriOperatorUiText("已移除项目「{{v0}}」的接线。", {v0: saved.displayName}));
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
        defaultGrokAccountId: projectDraft.defaultGrokAccountId.trim() || null,
        defaultDispatchMode: projectDraft.defaultDispatchMode || null,
        defaultRecommendedAccounts: projectDraft.defaultRecommendedAccounts,
        defaultBashReviewMode: projectDraft.defaultBashReviewMode || null,
        boundChatIds: splitCommaList(projectDraft.boundChatIdsText),
        useWorktreeForIm: projectDraft.useWorktreeForIm,
      }, assistantId);
      setProjectDraft(toProjectDraft(saved));
      showSuccess(moriOperatorUiText("已保存项目「{{v0}}」的接线员描述与路由配置。", {v0: saved.displayName}));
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
      const res = await desktopApi().moriOperatorSyncMembers(defaultChannelId, assistantId);
      setSyncWarnings(res.warnings);
      showSuccess(moriOperatorUiText("已同步 {{v0}} 条飞书成员身份记录。", {v0: res.syncedCount}));
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMembers(false);
    }
  };

  const handleUpdateMember = async (
    id: string,
    patch: { role?: PrincipalRole; note?: string; allowedProjects?: string[] },
  ) => {
    setMemberBusyId(id);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorUpdatePrincipal({ id, ...patch }, assistantId);
      showSuccess(moriOperatorUiText("成员权限与备注已更新。"));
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
      await desktopApi().moriOperatorBindOwnerIdentity({ channelId, platformUserId }, assistantId);
      showSuccess(moriOperatorUiText("已将该飞书身份绑定为主人（owner）账号。"));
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
      setError(moriOperatorUiText("主进程/Preload 尚未重启以加载取消主人接口，请重启应用后重试。"));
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
      }, assistantId);
      showSuccess(moriOperatorUiText("已取消「{{v0}}」的主人身份，已恢复为普通成员。", {v0: displayLabel?.trim() || platformUserId}));
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleActivateOperator = async (platforms: IMPlatform[]) => {
    if (typeof desktopApi().moriOperatorSetActivation !== "function") {
      setError(moriOperatorUiText("主进程/Preload 尚未重启以加载接线员开通接口，请重启应用后重试。"));
      return;
    }
    setActivationBusy(true);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorSetActivation({
        enabled: true,
        enabledPlatforms: platforms,
      }, assistantId);
      await reloadAll();
      setWizardInitialStep("models");
      setWizardOpen(true);
      showSuccess(moriOperatorUiText("接线员功能已开通，已为你打开快速引导。"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActivationBusy(false);
    }
  };

  const handleDeactivateOperator = async () => {
    if (typeof desktopApi().moriOperatorSetActivation !== "function") {
      setError(moriOperatorUiText("主进程/Preload 尚未重启以加载接线员停用接口，请重启应用后重试。"));
      return;
    }
    setActivationBusy(true);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorSetActivation({ enabled: false }, assistantId);
      setConfirmDeactivate(false);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActivationBusy(false);
    }
  };

  const feishuChannel =
    snapshot?.channels.find((ch) => ch.id === defaultChannelId) ??
    snapshot?.channels.find((ch) => ch.platform === "feishu");
  const isActivated = isPersonal ? true : (snapshot?.activation ? snapshot.activation.enabled : false);

  const pendingApprovalCount = useMemo(() => {
    if (!snapshot) return undefined;
    const pendingCards = (snapshot.requestCards ?? []).filter((c) => c.status === "pending_owner").length;
    return pendingCards + (snapshot.pendingDraftJobs ?? []).length;
  }, [snapshot]);

  const readiness = useMemo(
    () =>
      !isPersonal && snapshot
        ? evaluateOperatorSetupReadiness(snapshot, effectiveAssistantSnapshot, { assistantId, translate: moriOperatorUiText })
        : undefined,
    [isPersonal, snapshot, effectiveAssistantSnapshot, assistantId, uiLocale.language],
  );

  const personalReadiness = useMemo(
    () => (isPersonal ? evaluatePersonalSetupReadiness(effectiveAssistantSnapshot, snapshot, moriOperatorUiText) : undefined),
    [isPersonal, effectiveAssistantSnapshot, snapshot, uiLocale.language],
  );

  const openWizard = (stepId?: OperatorSetupStepId) => {
    setWizardInitialStep(stepId ?? readiness?.firstIncompleteStepId ?? "models");
    setWizardOpen(true);
  };

  const openPersonalWizard = (stepId?: PersonalSetupStepId) => {
    setPersonalWizardStep(stepId ?? personalReadiness?.firstIncompleteStepId ?? "identity_model");
    setWizardOpen(true);
  };

  const closeWizard = () => {
    setWizardOpen(false);
    onWizardClose?.();
  };

  const openWorkItemCount = useMemo(
    () => (snapshot?.workItems ?? []).filter((item) => item.status !== "done" && item.status !== "cancelled").length,
    [snapshot?.workItems],
  );

  const tabs: Array<{ id: InspectorTab; label: string; icon: typeof Activity; badge?: number | undefined }> =
    isInboxOnly
      ? [
          { id: "messages", label: "消息与追踪", icon: Activity, badge: snapshot?.recentEvents?.length },
          { id: "approvals", label: "审批与草稿", icon: ClipboardCheck, badge: pendingApprovalCount },
          { id: "work_tracker", label: "跟进清单", icon: ListChecks, badge: openWorkItemCount },
        ]
      : [
          { id: "messages", label: "消息与追踪", icon: Activity, badge: snapshot?.recentEvents?.length },
          { id: "approvals", label: "审批与草稿", icon: ClipboardCheck, badge: pendingApprovalCount },
          { id: "work_tracker", label: "跟进清单", icon: ListChecks, badge: openWorkItemCount },
          { id: "memory", label: "记忆库", icon: Brain, badge: snapshot?.memories?.length },
          {
            id: "knowledge",
            label: "知识库",
            icon: BookOpen,
            badge: snapshot?.knowledgeIndex?.total ?? snapshot?.knowledgeDocs?.length,
          },
          { id: "policy", label: "策略配置", icon: Sliders },
          { id: "projects", label: "项目与描述", icon: FolderGit2, badge: snapshot?.projects?.length },
          { id: "members", label: "成员", icon: Users, badge: snapshot?.members?.length },
        ];

  if (wizardOpen && isPersonal) {
    return (
      <div className="mori-operator-inspector" style={{ flex: "1 1 auto", width: "100%", height: "100%", minHeight: 0, overflow: "hidden" }}>
        {effectiveAssistantSnapshot?<MoriPersonalSetupWizard
          assistantSnapshot={effectiveAssistantSnapshot}
          operatorSnapshot={snapshot}
          initialStep={personalWizardStep==="channels"?3:personalWizardStep==="identity_model"?1:0}
          onReloadAll={reloadAll} onClose={closeWizard}
        />:<p role="status">{moriOperatorUiText("正在读取个人助理配置…")}</p>}
      </div>
    );
  }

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
            <UserFacingErrorText error={error} />
          </p>
        ) : (
          <>
            <LoaderCircle size={15} className="spinning" />
            <span>{isPersonal ? moriOperatorUiText("正在加载个人助理记忆与知识…") : moriOperatorUiText("正在加载工作伙伴状态…")}</span>
          </>
        )}
      </div>
    );
  }

  if (!isActivated) {
    return (
      <MoriOperatorOnboarding
        assistantName={effectiveAssistantSnapshot?.settings.name}
        roleTitle={effectiveAssistantSnapshot?.settings.roleTitle}
        busy={activationBusy}
        error={error}
        onActivate={handleActivateOperator}
      />
    );
  }

  if (wizardOpen && readiness) {
    return (
      <div className="mori-operator-inspector" style={{ flex: "1 1 auto", width: "100%", height: "100%", minHeight: 0, overflow: "hidden" }}>
        <MoriOperatorSetupWizard
          assistantId={assistantId}
          operatorSnapshot={snapshot}
          assistantSnapshot={effectiveAssistantSnapshot}
          readiness={readiness}
          initialStep={wizardInitialStep}
          onOpenKnowledge={() => {
            setTab("knowledge");
            closeWizard();
          }}
          onReloadAll={reloadAll}
          onClose={closeWizard}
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
                <span>{moriOperatorUiText(label)}</span>
                {badge !== undefined ? (
                  <small style={{ opacity: 0.78, fontVariantNumeric: "tabular-nums" }}>({badge})</small>
                ) : null}
              </SettingsButton>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {!isPersonal || feishuChannel ? (
            <span className={`mori-status-pill ${feishuChannel?.status === "connected" ? "is-ready" : ""}`}>
              {isPersonal ? moriOperatorUiText("个人飞书") : moriOperatorUiText("工作飞书")}：
              {feishuChannel ? moriOperatorUiText(FEISHU_STATUS_LABELS[feishuChannel.status] ?? feishuChannel.status) : moriOperatorUiText("未配置")}
            </span>
          ) : null}
          {isPersonal ? (
            <SettingsButton
              variant={personalReadiness?.hasBlockingIssues ? "primary" : "secondary"}
              type="button"
              onClick={() => (onOpenWizard ? onOpenWizard() : openPersonalWizard())}
            >
              <Compass size={14} />
              <span>
                {personalReadiness?.hasBlockingIssues
                  ? moriOperatorUiText("个人快速引导 ({{v0}}/{{v1}})", {v0: personalReadiness.requiredDoneCount, v1: personalReadiness.requiredTotalCount})
                  : moriOperatorUiText("个人快速引导")}
              </span>
            </SettingsButton>
          ) : (
            <SettingsButton
              variant={readiness?.hasBlockingIssues ? "primary" : "secondary"}
              type="button"
              onClick={() => (onOpenWizard ? onOpenWizard() : openWizard())}
            >
              <Compass size={14} />
              <span>
                {readiness?.hasBlockingIssues
                  ? moriOperatorUiText("工作快速引导 ({{v0}}/{{v1}})", {v0: readiness.requiredDoneCount, v1: readiness.requiredTotalCount})
                  : moriOperatorUiText("工作快速引导")}
              </span>
            </SettingsButton>
          )}
          {onOpenSettings || onOpenFeishuSettings ? (
            <SettingsButton variant="ghost" type="button" onClick={onOpenSettings ?? onOpenFeishuSettings}>
              {isInboxOnly ? moriOperatorUiText("打开全部设置") : isPersonal ? moriOperatorUiText("个人飞书设置") : moriOperatorUiText("飞书设置")}
            </SettingsButton>
          ) : null}
          <SettingsButton
            variant="ghost"
            type="button"
            disabled={loading}
            onClick={() => void reloadAll()}
          >
            {loading ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
            <span>{moriOperatorUiText("刷新")}</span>
          </SettingsButton>
          {isPersonal ? null : confirmDeactivate ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={activationBusy}
                onClick={() => void handleDeactivateOperator()}
              >
                {activationBusy ? <LoaderCircle size={13} className="spinning" /> : <Power size={13} />}
                <span>{moriOperatorUiText("确认停用")}</span>
              </SettingsButton>
              <SettingsButton
                variant="ghost"
                type="button"
                disabled={activationBusy}
                onClick={() => setConfirmDeactivate(false)}
              >
                {moriOperatorUiText("取消")}
              </SettingsButton>
            </div>
          ) : (
            <SettingsButton
              variant="ghost"
              type="button"
              title={moriOperatorUiText("停用接线员（保留配置与数据，可随时重新开通）")}
              onClick={() => setConfirmDeactivate(true)}
            >
              <Power size={14} />
              <span>{moriOperatorUiText("停用")}</span>
            </SettingsButton>
          )}
        </div>
      </div>

      {isPersonal && personalReadiness && (personalReadiness.hasBlockingIssues || personalReadiness.hasRecommendedIssues) ? (
        <div
          className="mori-op-setup-banner"
          data-tone={personalReadiness.hasBlockingIssues ? "fail" : "block"}
        >
          <div className="mori-op-setup-banner-copy">
            <div className="mori-op-setup-banner-head">
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <strong>
                {personalReadiness.hasBlockingIssues
                  ? moriOperatorUiText("个人助理还有 {{v0}} 项必配设置未完成（{{v1}}/{{v2}}）", {v0: personalReadiness.blockingItems.length, v1: personalReadiness.requiredDoneCount, v2: personalReadiness.requiredTotalCount})
                  : moriOperatorUiText("个人助理基础已就绪，还有 {{v0}} 项建议完善", {v0: personalReadiness.recommendedItems.length})}
              </strong>
            </div>
            <div className="mori-op-setup-banner-items">
              {[...personalReadiness.blockingItems, ...personalReadiness.recommendedItems].slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="mori-op-setup-banner-chip"
                  data-tone={item.status === "blocked" ? "fail" : "block"}
                  onClick={() => openPersonalWizard(item.stepId)}
                  title={item.detail}
                >
                  <span>{item.title}</span>
                  <small>· {item.status === "blocked" ? moriOperatorUiText("缺口") : moriOperatorUiText("提示")}</small>
                </button>
              ))}
            </div>
          </div>
          <SettingsButton
            variant={personalReadiness.hasBlockingIssues ? "primary" : "secondary"}
            type="button"
            onClick={() => openPersonalWizard(personalReadiness.firstIncompleteStepId)}
          >
            <Compass size={14} />
            <span>{moriOperatorUiText("打开个人引导")}</span>
          </SettingsButton>
        </div>
      ) : null}

      {!isPersonal && readiness && (readiness.hasBlockingIssues || readiness.hasRecommendedIssues) ? (
        <div
          className="mori-op-setup-banner"
          data-tone={readiness.hasBlockingIssues ? "fail" : "block"}
        >
          <div className="mori-op-setup-banner-copy">
            <div className="mori-op-setup-banner-head">
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <strong>
                {readiness.hasBlockingIssues
                  ? moriOperatorUiText("还有 {{v0}} 项必配设置未完成（{{v1}}/{{v2}}）", {v0: readiness.blockingItems.length, v1: readiness.requiredDoneCount, v2: readiness.requiredTotalCount})
                  : moriOperatorUiText("基础已连通，还有 {{v0}} 项建议完善", {v0: readiness.recommendedItems.length})}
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
                  <small>· {item.status === "blocked" ? moriOperatorUiText("缺口") : moriOperatorUiText("提示")}</small>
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
            <span>{moriOperatorUiText("继续快速引导")}</span>
          </SettingsButton>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          <UserFacingErrorText error={error} />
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
              <span className="mori-op-section-title">{moriOperatorUiText("入站消息流")}</span>
              {/* Same ghost/primary pill filters the memory tab uses. The counts stay: a
                  filtering pipeline's story is its drop-off. */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <SettingsButton
                  type="button"
                  variant={eventFilter === "all" ? "primary" : "ghost"}
                  onClick={() => setEventFilter("all")}
                >
                  {moriOperatorUiText("全部 (")}{events.length})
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
                      {moriOperatorUiText(INGEST_STATUS_META[status].label)} ({count})
                    </SettingsButton>
                  );
                })}
              </div>

              {filteredEvents.length === 0 ? (
                <p className="mori-op-empty">
                  {readiness?.hasBlockingIssues
                    ? moriOperatorUiText("尚未完成全部必配项，请先点击上方「继续快速引导」完成模型、飞书应用与长连接配置。")
                    : moriOperatorUiText("暂无入站消息记录。在飞书白名单群中 @机器人 或私聊发送一条消息即可在此查看实际收件记录。")}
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
                          <span className="mori-op-badge">{moriOperatorUiText(statusMeta.label)}</span>
                          <strong>{senderName ?? ev.senderPlatformId}</strong>
                          {/* The owner is the one sender whose standing matters while reading a
                              stream; tagging every sender would put a second pill on each row. */}
                          {ev.principalId === OWNER_PRINCIPAL_ID ? <RoleTag role="owner" /> : null}
                          <small className="mori-muted mori-op-chat-source">
                            {ev.chatType === "group" ? (
                              <>
                                {moriOperatorUiText("群聊 ·")}{" "}
                                {groupChatName ? (
                                  <span className="mori-op-chat-name">{groupChatName}</span>
                                ) : (
                                  <code className="mori-op-mono">{ev.chatId}</code>
                                )}
                              </>
                            ) : (
                              moriOperatorUiText("私聊")
                            )}
                            {ev.mentionedBot ? moriOperatorUiText("· @机器人") : ""}
                          </small>
                          <small className="mori-muted mori-op-mono" style={{ marginLeft: "auto" }}>
                            {new Date(ev.receivedAt).toLocaleTimeString(i18n.language)}
                          </small>
                        </div>
                        <div className="mori-op-event-text" style={{ opacity: ev.textContent ? 1 : 0.65 }}>
                          {ev.textContent ||
                            (ev.attachments.length
                              ? moriOperatorUiText("[附件 × {{v0}}: {{v1}}]", {v0: ev.attachments.length, v1: ev.attachments.map((a) => a.unsupportedReason || a.fileName || a.kind).join(", ")})
                              : moriOperatorUiText("（空文本）"))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {/* Right pane: Trace detail & Gate 1 prompt preview slot */}
            <div className="mori-op-pane">
              <span className="mori-op-section-title">{moriOperatorUiText("收件记录与历史诊断")}</span>
              {loadingTrace ? (
                <p className="mori-op-empty">{moriOperatorUiText("正在加载追踪详情…")}</p>
              ) : !traceDetail ? (
                <p className="mori-op-empty">
                  {moriOperatorUiText("点击左侧任意「已接入」消息查看其处理轨迹；被白名单或私聊门禁拦截的消息不会进入分诊与执行链路。")}
                </p>
              ) : (
                <>
                  <div className="mori-op-batch-meta" data-tone={batchStatusMeta?.tone ?? "muted"}>
                    <span>
                      {moriOperatorUiText("批次")} <code className="mori-op-mono">{traceDetail.batch.id}</code>
                    </span>
                    <span
                      title={
                        traceDetail.batch.chatType === "group"
                          ? moriOperatorUiText("群 {{v0}}", {v0: traceDetail.batch.chatId})
                          : moriOperatorUiText("私聊 {{v0}}", {v0: traceDetail.batch.chatId})
                      }
                    >
                      {moriOperatorUiText("来源")}{" "}
                      {traceDetail.batch.chatType === "group" ? (
                        (() => {
                          const batchChatName = resolveGroupChatName(
                            traceDetail.batch.channelId,
                            traceDetail.batch.chatId,
                            traceDetail.batch.chatName,
                          );
                          return batchChatName ? (
                            <strong>{moriOperatorUiText("群聊 ·")} {batchChatName}</strong>
                          ) : (
                            <>
                              {moriOperatorUiText("群聊 ·")} <code className="mori-op-mono">{traceDetail.batch.chatId}</code>
                            </>
                          );
                        })()
                      ) : (
                        <strong>{moriOperatorUiText("私聊")}</strong>
                      )}
                    </span>
                    <span>
                      {moriOperatorUiText("状态")}{" "}
                      <strong className="mori-op-batch-state">
                        {moriOperatorUiText(batchStatusMeta?.label ?? traceDetail.batch.status)}
                      </strong>
                    </span>
                    <span>{moriOperatorUiText("优先级 P")}{traceDetail.batch.priority}</span>
                    {traceDetail.batch.policyRevision !== undefined ? (
                      <span>{moriOperatorUiText("策略版本 v")}{traceDetail.batch.policyRevision}</span>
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
                              {moriOperatorUiText(TRACE_STAGE_LABELS[step.stage] ?? step.stage)}
                            </strong>
                            <span className="mori-op-badge">{moriOperatorUiText(stepMeta.label)}</span>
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
                                  {moriOperatorUiText("打开关联工作会话")}
                                </SettingsButton>
                              ) : null}
                              <small className="mori-muted mori-op-mono">
                                {new Date(step.occurredAt).toLocaleTimeString(i18n.language)}
                              </small>
                            </div>
                          </div>
                          <p className="mori-op-timeline-summary">{step.summary}</p>
                          {step.error ? (
                            <p className="mori-error" style={{ margin: 0 }}>
                              <UserFacingErrorText error={step.error} />
                            </p>
                          ) : null}
                          {Object.keys(step.detail).length > 0 ? (
                            <details>
                              <summary
                                className="mori-muted"
                                style={{ cursor: "pointer", fontSize: 11, userSelect: "none" }}
                              >
                                {moriOperatorUiText("查看技术参数")}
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
                    <span className="mori-op-section-title">{moriOperatorUiText("历史判别记录")}</span>
                    {traceDetail.triageRuns.length === 0 ? (
                      <p className="mori-op-empty">
                        {moriOperatorUiText("暂无历史判别记录。")}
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
          <MoriOperatorApprovalsTab assistantId={assistantId} snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "work_tracker" && snapshot ? (
          <MoriOperatorWorkTrackerTab
            assistantId={assistantId}
            assistantKind={isPersonal ? "personal" : "work"}
            snapshot={snapshot}
            onReload={loadSnapshot}
          />
        ) : null}

        {tab === "memory" && snapshot ? (
          <MoriOperatorMemoryTab
            assistantId={assistantId}
            assistantKind={isPersonal ? "personal" : "work"}
            snapshot={snapshot}
            onReload={loadSnapshot}
          />
        ) : null}

        {tab === "knowledge" && snapshot ? (
          <MoriOperatorKnowledgeTab
            onOpenFeishuSettings={onOpenFeishuSettings}
            onOpenMemory={() => setTab("memory")}
            assistantId={assistantId}
            assistantKind={isPersonal ? "personal" : "work"}
            snapshot={snapshot}
            onReload={loadSnapshot}
          />
        ) : null}

        {tab === "policy" && snapshot ? (
          <MoriOperatorPolicyTab assistantId={assistantId} snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "projects" && snapshot ? (
          <MoriOperatorProjectsTab assistantId={assistantId} snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}

        {tab === "members" && snapshot ? (
          <MoriOperatorMembersTab assistantId={assistantId} snapshot={snapshot} onReload={loadSnapshot} />
        ) : null}
      </div>
    </div>
  );
}
