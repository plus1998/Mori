import { KnowledgeAssistant } from "./MoriKnowledgeCitations";
import { FileShareHost } from "./FileSharePanel";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  CornerDownRight,
  ExternalLink,
  FolderGit2,
  FolderOpen,
  Globe,
  History,
  ImagePlus,
  KeyRound,
  ListChecks,
  LoaderCircle,
  Maximize2,
  MessageCircle,
  Minus,
  Monitor,
  Palette,
  Plus,
  Search,
  Send,
  Settings,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  type CSSProperties,
  type ReactNode,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { moriBrowserScopeId } from "../shared/browser";
import type { BrowserSelection } from "../shared/browser-selection";
import type { IMPlatform } from "../shared/im-channel";
import type { OperatorSnapshot } from "../shared/im-operator";
import type { FollowUpDeliveryMode, ThreadPendingFollowUp } from "../shared/ipc";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  EGO_LITE_GUIDE_URL,
  type MoriAssistantNotice,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
  type MoriMcpApprovalMode,
  moriPetSize,
} from "../shared/mori-assistant";
import { type AssistantProfileSummary, PERSONAL_ASSISTANT_ID } from "../shared/mori-assistants";
import { type MoriPetAsset, type MoriPetHitMap, type MoriPetList, moriPetHitTest } from "../shared/mori-pet";
import { type MoriPetReaction, moriPetAction, moriPetActionState } from "../shared/mori-pet-actions";
import { evaluateOperatorSetupReadiness } from "../shared/operator-setup-readiness";
import { AssistantAgentSettings, useAssistantAgentSettings } from "./AssistantAgentSettings";
import { AssistantHarnessModel, AssistantModelField, AssistantModelPicker } from "./AssistantModelPicker";
import { AssistantSubtasks, canDirect, hasCurrentSubtasks, latestDelivery } from "./AssistantSubtasks";
import { BROWSER_SELECTION_INSERT_EVENT, MORI_BROWSER_ATTACH_EVENT } from "./browser-selection-events";
import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";
import { ComposerFloatingLoading } from "./ComposerFloatingLoading";
import { ComposerFloatingSettings } from "./ComposerFloatingSettings";
import { useComposerIconOnlyToolbar } from "./ComposerHoverTooltip";
import { WORKSPACE_FILE_REFERENCE_EVENT, type WorkspaceFileReference } from "./workspace-file-reference";
import { formatComposerModelName } from "./ComposerModelLabel";
import { ComposerSkillsInput, type ComposerSkillsInputHandle } from "./ComposerSkillsInput";
import { ComposerSurface } from "./ComposerSurface";
import {
  ConversationChatShell,
  ConversationWorkspaceLayout,
  type ConversationWorkspaceLayoutOptions,
} from "./ConversationWorkspaceLayout";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import {
  COMPOSER_MAX_IMAGES,
  type ComposerImageAttachment,
  readImageFileAsAttachment,
  revokeComposerAttachmentPreviews,
  toPromptImageAttachments,
} from "./composer-attachments";
import { COMPOSER_SEND_ICON_PX } from "./composer-icon-metrics";
import {
  type ConversationV2RendererState,
  installConversationV2Bootstrap,
} from "./conversation-v2-renderer-state";
import { FeishuRooms } from "./FeishuRooms";
import { FloatingConversationShell } from "./FloatingConversation";
import { FollowUpQueuePanel } from "./FollowUpQueuePanel";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { shortcutMatches, useKeyboardShortcuts } from "./keyboard-shortcuts";
import { LazyActivityLogView, LazyOpenAIAccountsPanel } from "./lazy-app-panels";
import { petAvatar } from "../shared/mori-avatar";
import { MoriAssistantAvatar, MoriAvatar } from "./MoriAvatar";
import { WorkAvatarSettings } from "./WorkAvatarSettings";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { type FeishuSettingsHandle, MoriOperatorFeishuSettings } from "./MoriOperatorFeishuSettings";
import { MoriOperatorInspector } from "./MoriOperatorInspector";
import { MoriOperatorKnowledgeTab } from "./MoriOperatorKnowledgeTab";
import { MoriOperatorMembersTab } from "./MoriOperatorMembersTab";
import { MoriOperatorMemoryTab } from "./MoriOperatorMemoryTab";
import { MoriOperatorOnboarding } from "./MoriOperatorOnboarding";
import { MoriOperatorPolicyTab } from "./MoriOperatorPolicyTab";
import { MoriOperatorProjectsTab } from "./MoriOperatorProjectsTab";
import { MoriOperatorSetupWizard } from "./MoriOperatorSetupWizard";
import { MoriOperatorWorkTrackerTab } from "./MoriOperatorWorkTrackerTab";
import { MoriPersonalSetupWizard } from "./MoriPersonalSetupWizard";
import { MoriPetSettings } from "./MoriPetSettings";
import { MoriPetSprite } from "./MoriPetSprite";
import { MoriScheduledCards } from "./MoriScheduledCards";
import { MoriSkillsSettings } from "./MoriSkillsSettings";
import { MoriVaultSavePromptCard, MoriVaultSettings } from "./MoriVaultSettings";
import { MoriWorkHome } from "./MoriWorkHome";
import { shouldMarkTrayRead } from "./mori-tray-api";
import { assistantModelPatch } from "./mori-assistant-model";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
import { moriOperatorUiText } from "./mori-ui-copy";
import { startPointerDragSession } from "./pointer-drag-session";
import { APP_THEME_STORAGE_KEY, readStoredAppTheme, resolveAppTheme, subscribeToSystemTheme } from "./theme";
import {
  readStoredThinkingDisplayPreferences,
  THINKING_DISPLAY_CHANGE_EVENT,
  THINKING_DISPLAY_STORAGE_KEY,
  type ThinkingDisplayMode,
} from "./thinking-display-preferences";
import { useComposerInputOverlaysHeight } from "./use-composer-input-overlays-height";
import { NewWorkAssistant } from "./WorkIdentity";
import { WorkPortrait } from "./WorkPortrait";
import { WorkspacePanelSection } from "./WorkspaceFloatingCards";
import "./mori-assistant.css";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

function AssistantWelcomePortrait({ personal, settings }: { personal: boolean; settings: MoriAssistantSettings }) {
  return personal
    ? <MoriAvatar avatar={petAvatar(settings.avatar)} size={60} animated />
    : <WorkPortrait name={settings.name} avatar={settings.avatar} size={60} />;
}

function useAssistantsRegistry() {
  const [assistants, setAssistants] = useState<AssistantProfileSummary[]>([]);
  const [activeId, setActiveId] = useState<string>(PERSONAL_ASSISTANT_ID);
  const refreshRegistry = useCallback(async () => {
    if (typeof window.eco?.moriAssistantsList !== "function") return;
    try {
      const [list, active] = await Promise.all([
        window.eco.moriAssistantsList(),
        window.eco.moriAssistantsActiveGet?.() ?? Promise.resolve(PERSONAL_ASSISTANT_ID),
      ]);
      setAssistants(list);
      if (active) setActiveId(active);
    } catch {
      // Ignore if registry IPC is not yet initialized
    }
  }, []);
  useEffect(() => {
    void refreshRegistry();
    const off = window.eco?.onMoriAssistantsChanged?.(() => {
      void refreshRegistry();
    });
    return () => off?.();
  }, [refreshRegistry]);
  return { assistants, activeId, setActiveId, refreshRegistry };
}

function useAssistant(includeFeed = false, assistantId: string = PERSONAL_ASSISTANT_ID) {
  const [snapshot, setSnapshot] = useState<MoriAssistantSnapshot>();
  const [error, setError] = useState("");
  const targetRef = useRef({ assistantId, includeFeed });
  targetRef.current = { assistantId, includeFeed };
  const requestSeqRef = useRef(0);
  const inFlightForTargetRef = useRef<string | null>(null);
  const pendingRefetchRef = useRef(false);

  const refresh = useCallback(async () => {
    const targetKey = `${assistantId}::${includeFeed ? "1" : "0"}`;
    if (inFlightForTargetRef.current === targetKey) {
      pendingRefetchRef.current = true;
      return;
    }
    inFlightForTargetRef.current = targetKey;
    pendingRefetchRef.current = false;
    const seq = ++requestSeqRef.current;
    try {
      while (true) {
        const next = await desktopApi().moriAssistantSnapshot(undefined, includeFeed, assistantId);
        const stillCurrent =
          seq === requestSeqRef.current &&
          targetRef.current.assistantId === assistantId &&
          targetRef.current.includeFeed === includeFeed;
        if (!stillCurrent) return;
        if (!next.assistantId || next.assistantId === assistantId) {
          setSnapshot(next);
          setError("");
        }
        if (!pendingRefetchRef.current) break;
        pendingRefetchRef.current = false;
      }
    } catch (caught) {
      if (
        seq === requestSeqRef.current &&
        targetRef.current.assistantId === assistantId &&
        targetRef.current.includeFeed === includeFeed
      ) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      if (inFlightForTargetRef.current === targetKey) {
        inFlightForTargetRef.current = null;
      }
    }
  }, [includeFeed, assistantId]);

  useEffect(() => {
    // Immediately invalidate any previous assistant's in-flight request and stale snapshot
    requestSeqRef.current += 1;
    inFlightForTargetRef.current = null;
    pendingRefetchRef.current = false;
    setSnapshot((curr) =>
      curr && curr.assistantId && curr.assistantId !== assistantId ? undefined : curr,
    );
    setError("");
    void refresh();

    const offMulti = window.eco?.onMoriAssistantsChanged?.((evt) => {
      if (evt.reason === "registry") return;
      if (!evt.assistantId || evt.assistantId === assistantId) {
        void refresh();
      }
    });
    const offLegacy = offMulti
      ? undefined
      : desktopApi().onMoriAssistantChanged(() => {
          void refresh();
        });
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      requestSeqRef.current += 1;
      offMulti?.();
      offLegacy?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [assistantId, includeFeed, refresh]);

  const matchedSnapshot =
    snapshot && snapshot.assistantId && snapshot.assistantId !== assistantId ? undefined : snapshot;
  return { snapshot: matchedSnapshot, error, setError, refresh };
}

function useOperatorSnapshot(assistantId: string) {
  const [state, setState] = useState<{ id: string; snapshot: OperatorSnapshot } | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const next = await desktopApi().moriOperatorSnapshot(assistantId);
      if (seq !== seqRef.current) return;
      setState({ id: assistantId, snapshot: next });
      setError("");
    } catch (caught) {
      if (seq !== seqRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [assistantId]);

  useEffect(() => {
    seqRef.current += 1;
    setState((curr) => (curr && curr.id !== assistantId ? undefined : curr));
    setError("");
    void reload();
    const off = desktopApi().onMoriOperatorChanged((changedId) => {
      if (!changedId || changedId === assistantId) {
        void reload();
      }
    });
    return () => {
      seqRef.current += 1;
      off();
    };
  }, [assistantId, reload]);

  const matched = state && state.id === assistantId ? state.snapshot : undefined;
  return { operatorSnapshot: matched, operatorLoading: loading, operatorError: error, reloadOperator: reload };
}

function WorkHomePanel(props: Omit<React.ComponentProps<typeof MoriWorkHome>, "operator" | "reload">) {
  const { operatorSnapshot, operatorError, reloadOperator } = useOperatorSnapshot(props.id);
  return (
    <>
      {operatorError && <p role="alert">{operatorError} <button type="button" onClick={() => void reloadOperator()}>{moriOperatorUiText("重试")}</button></p>}
      {operatorSnapshot ? <MoriWorkHome {...props} operator={operatorSnapshot} reload={reloadOperator} />
        : !operatorError && <p role="status">{moriOperatorUiText("正在读取工作事项…")}</p>}
    </>
  );
}

function MoriAppearanceSettings({
  settings,
  onPatch,
}: {
  settings: MoriAssistantSettings;
  onPatch: <K extends keyof MoriAssistantSettings>(key: K, value: MoriAssistantSettings[K]) => void;
}) {
  const { t } = useTranslation();
  const [petList, setPetList] = useState<MoriPetList>();
  const [petListError, setPetListError] = useState("");
  const refreshPets = useCallback(async () => {
    setPetListError("");
    try {
      setPetList(await desktopApi().moriPetsList());
    } catch (error) {
      setPetListError(error instanceof Error ? error.message : String(error));
    }
  }, []);
  useEffect(() => {
    void refreshPets();
  }, [refreshPets]);
  return (
    <>
      {petListError ? (
        <p className="mori-error" role="alert">
          {petListError}
        </p>
      ) : null}
      <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.assistantAvatar")}>
        <MoriAvatarSettings
          value={petAvatar(settings.avatar)}
          onChange={(value) => onPatch("avatar", value)}
          petList={petList}
          onRefreshPets={refreshPets}
        />
      </SettingsSection>
      <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.floatingAppearance")}>
        {!settings.floatingEnabled ? (
          <SettingsGroup>
            <SettingsRow
              label={t("moriUi.moriAssistant.floatingDisabledTitle")}
              description={t("moriUi.moriAssistant.floatingAppearanceDisabledHint")}
              control={(controlProps) => (
                <SettingsButton
                  {...controlProps}
                  variant="secondary"
                  type="button"
                  onClick={() => onPatch("floatingEnabled", true)}
                >
                  {t("moriUi.moriAssistant.enableDesktopBall")}
                </SettingsButton>
              )}
            />
          </SettingsGroup>
        ) : null}
        <MoriPetSettings
          value={settings.petKey}
          onChange={(value) => onPatch("petKey", value)}
          size={moriPetSize(settings)}
          onSizeChange={(size) =>
            onPatch("petSizes", { ...settings.petSizes, [settings.petKey || "builtin:mori"]: size })
          }
          actions={settings.petActions[settings.petKey || "builtin:mori"] ?? {}}
          onActionsChange={(actions) => {
            const next = { ...settings.petActions };
            const key = settings.petKey || "builtin:mori";
            if (Object.keys(actions).length) next[key] = actions;
            else delete next[key];
            onPatch("petActions", next);
          }}
          petList={petList}
          onRefreshPets={refreshPets}
        />
      </SettingsSection>
    </>
  );
}

export type MoriAssistantSettingsTab =
  | "conversation"
  | "appearance"
  | "preferences"
  | "desktop"
  | "mcp"
  | "skills"
  | "vault"
  | "browser"
  | "work_tracker"
  | "memory"
  | "knowledge"
  | "wechat"
  | "feishu"
  | "policy"
  | "projects"
  | "members";

const INDEPENDENT_SETTINGS_TABS = new Set<MoriAssistantSettingsTab>([
  "work_tracker",
  "memory",
  "knowledge",
  "policy",
  "projects",
  "members",
]);

export function MoriAssistantSettingsPanel({
  assistantId: requestedAssistantId,
  onSelectAssistant,
  onDone,
  onOpenComputerUse,
  onOpenMcp,
  onOpenModelProviders,
  initialTab,
  tabRequestNonce,
  initialWizardOpen,
  wizardRequestNonce,
}: {
  assistantId?: string | undefined;
  onSelectAssistant?: ((assistantId: string) => void) | undefined;
  onDone?: (() => void) | undefined;
  onOpenComputerUse?: (() => void) | undefined;
  onOpenMcp?: (() => void) | undefined;
  onOpenModelProviders?: (() => void) | undefined;
  initialTab?: MoriAssistantSettingsTab | undefined;
  tabRequestNonce?: number | undefined;
  initialWizardOpen?: boolean | undefined;
  wizardRequestNonce?: number | undefined;
}) {
  const { t } = useTranslation();
  const { conflicts: shortcutConflicts } = useKeyboardShortcuts();
  const { assistants, refreshRegistry } = useAssistantsRegistry();
  const workAssistants = useMemo(
    () => assistants.filter((item) => item.kind === "work"),
    [assistants],
  );
  const [localAssistantId, setLocalAssistantId] = useState<string>(
    requestedAssistantId ?? PERSONAL_ASSISTANT_ID,
  );
  const [identityTab, setIdentityTab] = useState<"personal" | "work">(
    (requestedAssistantId ?? PERSONAL_ASSISTANT_ID) === PERSONAL_ASSISTANT_ID ? "personal" : "work",
  );
  const lastWorkAssistantIdRef = useRef<string | undefined>(
    requestedAssistantId && requestedAssistantId !== PERSONAL_ASSISTANT_ID
      ? requestedAssistantId
      : undefined,
  );
  const [creatingWorkInSettings, setCreatingWorkInSettings] = useState(false);
  useEffect(() => {
    if (!requestedAssistantId) return;
    setLocalAssistantId(requestedAssistantId);
    if (requestedAssistantId === PERSONAL_ASSISTANT_ID) {
      setIdentityTab("personal");
    } else {
      setIdentityTab("work");
      lastWorkAssistantIdRef.current = requestedAssistantId;
    }
  }, [requestedAssistantId]);

  const effectiveAssistantId = useMemo(() => {
    if (identityTab === "personal") return PERSONAL_ASSISTANT_ID;
    const candidate =
      requestedAssistantId && requestedAssistantId !== PERSONAL_ASSISTANT_ID
        ? requestedAssistantId
        : localAssistantId !== PERSONAL_ASSISTANT_ID
          ? localAssistantId
          : lastWorkAssistantIdRef.current;
    if (candidate && workAssistants.some((item) => item.id === candidate)) {
      return candidate;
    }
    return workAssistants[0]?.id ?? PERSONAL_ASSISTANT_ID;
  }, [identityTab, requestedAssistantId, localAssistantId, workAssistants]);

  const isWorkEmpty = identityTab === "work" && workAssistants.length === 0;
  const isPersonal = identityTab === "personal";
  const currentProfile = assistants.find((item) => item.id === effectiveAssistantId);

  const switchToAssistant = useCallback(
    (nextId: string) => {
      setLocalAssistantId(nextId);
      if (nextId === PERSONAL_ASSISTANT_ID) {
        setIdentityTab("personal");
      } else {
        setIdentityTab("work");
        lastWorkAssistantIdRef.current = nextId;
      }
      setCreatingWorkInSettings(false);
      onSelectAssistant?.(nextId);
    },
    [onSelectAssistant],
  );

  const handleSelectIdentityTab = (nextKind: "personal" | "work") => {
    if (nextKind === "personal") {
      switchToAssistant(PERSONAL_ASSISTANT_ID);
      return;
    }
    setIdentityTab("work");
    const targetWork =
      (lastWorkAssistantIdRef.current &&
      workAssistants.some((item) => item.id === lastWorkAssistantIdRef.current)
        ? lastWorkAssistantIdRef.current
        : undefined) ?? workAssistants[0]?.id;
    if (targetWork) {
      setLocalAssistantId(targetWork);
      lastWorkAssistantIdRef.current = targetWork;
      onSelectAssistant?.(targetWork);
    }
  };

  const { snapshot, error, setError, refresh } = useAssistant(false, effectiveAssistantId);
  const { operatorSnapshot, operatorLoading, operatorError, reloadOperator } =
    useOperatorSnapshot(effectiveAssistantId);
  const [wizardOpen, setWizardOpen] = useState(Boolean(initialWizardOpen));
  const [activationBusy, setActivationBusy] = useState(false);
  useEffect(() => {
    if (wizardRequestNonce !== undefined && initialWizardOpen !== undefined) {
      setWizardOpen(initialWizardOpen);
    }
  }, [initialWizardOpen, wizardRequestNonce]);
  const [settings, setSettings] = useState<MoriAssistantSettings>();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const agentOptions = useAssistantAgentSettings(settings);
  const { needsModelSettings } = agentOptions;
  const [tab, setTab] = useState<MoriAssistantSettingsTab>(initialTab ?? "conversation");
  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
      setWizardOpen(false);
    }
  }, [initialTab, tabRequestNonce]);
  useEffect(() => {
    if (!isPersonal && (tab === "desktop" || tab === "appearance" || tab === "wechat")) {
      setTab("conversation");
    }
  }, [isPersonal, tab]);
  const reloadBoth = useCallback(async () => {
    await Promise.all([refresh(), reloadOperator()]);
  }, [refresh, reloadOperator]);
  const handleActivateWorkInSettings = async (platforms: IMPlatform[]) => {
    setActivationBusy(true);
    setError("");
    try {
      await desktopApi().moriOperatorSetActivation(
        { enabled: true, enabledPlatforms: platforms },
        effectiveAssistantId,
      );
      await reloadBoth();
      setWizardOpen(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setActivationBusy(false);
    }
  };
  const workReadiness = useMemo(
    () =>
      !isPersonal && operatorSnapshot
        ? evaluateOperatorSetupReadiness(operatorSnapshot, snapshot, { assistantId: effectiveAssistantId })
        : undefined,
    [isPersonal, operatorSnapshot, snapshot, effectiveAssistantId],
  );
  const operatorActivated = isPersonal ? true : Boolean(operatorSnapshot?.activation?.enabled);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  // The Feishu tab keeps its own form state; the shared save bar drives it through this handle.
  const feishuSettingsRef = useRef<FeishuSettingsHandle>(null);
  const [feishuForm, setFeishuForm] = useState({ canSave: false, saving: false });
  const handleFeishuStateChange = useCallback(
    (state: { canSave: boolean; saving: boolean }) => setFeishuForm(state),
    [],
  );
  const [accountsOpen, setAccountsOpen] = useState(false);
  const dirty = !!settings && !!snapshot && JSON.stringify(settings) !== JSON.stringify(snapshot.settings);
  const running = snapshot?.status === "running" || snapshot?.status === "waiting";
  const previousSettings = useRef<MoriAssistantSettings | undefined>(undefined);
  const settingsTabsRef = useRef<HTMLElement>(null);
  const settingsPaneScrollRef = useRef<HTMLDivElement>(null);
  const hasSettingsBody = !accountsOpen && Boolean(settings) && Boolean(snapshot);
  useEffect(() => {
    if (settingsPaneScrollRef.current) {
      settingsPaneScrollRef.current.scrollTop = 0;
    }
  }, [tab]);
  useEffect(() => {
    const nav = settingsTabsRef.current;
    if (!hasSettingsBody || !nav) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.cancelable || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (nav.scrollWidth <= nav.clientWidth || event.deltaX || !event.deltaY) return;
      const step =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? nav.clientWidth
            : 1;
      const previous = nav.scrollLeft;
      nav.scrollLeft += event.deltaY * step;
      if (nav.scrollLeft !== previous) event.preventDefault();
    };
    nav.addEventListener("wheel", handleWheel, { passive: false });
    return () => nav.removeEventListener("wheel", handleWheel);
  }, [hasSettingsBody]);
  useEffect(() => {
    previousSettings.current = undefined;
    setSettings(undefined);
    setSaved(false);
    setError("");
  }, [effectiveAssistantId, setError]);

  useEffect(() => {
    if (!snapshot) return;
    const previous = previousSettings.current;
    setSettings((current) =>
      !current || JSON.stringify(current) === JSON.stringify(previous) ? snapshot.settings : current,
    );
    previousSettings.current = snapshot.settings;
  }, [snapshot]);
  const patch = <K extends keyof MoriAssistantSettings>(key: K, value: MoriAssistantSettings[K]) => {
    setSettings((current) => (current ? { ...current, [key]: value } : current));
    setSaved(false);
    setError("");
  };
  const setMcpAccess = (id: string, mode: MoriMcpApprovalMode | "disabled") => {
    setSettings((current) => {
      if (!current) return current;
      const mcpApprovalModes = { ...current.mcpApprovalModes };
      delete mcpApprovalModes[id];
      if (mode !== "disabled") mcpApprovalModes[id] = mode;
      return {
        ...current,
        mcpServerIds:
          mode === "disabled"
            ? current.mcpServerIds.filter((value) => value !== id)
            : [...new Set([...current.mcpServerIds, id])],
        mcpApprovalModes,
      };
    });
    setSaved(false);
    setError("");
  };
  const setSkillSelected = (key: string, checked: boolean) => {
    setSettings((current) =>
      current
        ? {
            ...current,
            skillKeys: checked
              ? [...new Set([...current.skillKeys, key])]
              : current.skillKeys.filter((value) => value !== key),
          }
        : current,
    );
    setSaved(false);
    setError("");
  };
  const setSkillsSelected = (keys: readonly string[], checked: boolean) => {
    if (keys.length === 0) return;
    const keySet = new Set(keys);
    setSettings((current) =>
      current
        ? {
            ...current,
            skillKeys: checked
              ? [...new Set([...current.skillKeys, ...keys])]
              : current.skillKeys.filter((value) => !keySet.has(value)),
          }
        : current,
    );
    setSaved(false);
    setError("");
  };
  const persist = async () => {
    if (!settings) throw new Error("助手设置尚未就绪。");
    const next = await desktopApi().moriAssistantSaveSettings(settings, effectiveAssistantId);
    setSettings(next.settings);
    setSaved(true);
    await refresh();
  };
  const action = async (callback: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await callback();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const manageAccounts = () => setAccountsOpen(true);
  if (accountsOpen)
    return (
      <section className="mori-settings mori-manage-accounts" aria-label={t("moriUi.moriAssistant.accounts")}>
        <SettingsButton
          variant="ghost"
          type="button"
          onClick={() => {
            setAccountsOpen(false);
            void refresh();
          }}
        >
          <ArrowLeft size={14} />
          {t("moriUi.moriAssistant.backToSettings")}
        </SettingsButton>
        <Suspense fallback={<p role="status">{t("moriUi.moriAssistant.loadingAccounts")}</p>}>
          <LazyOpenAIAccountsPanel onError={setError} />
        </Suspense>
        {error ? (
          <p className="mori-error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    );
  if (!settings || !snapshot) return <p role="status">{error || "正在读取助手设置…"}</p>;
  const recommendedAccountMode = settings.accountMode === "recommended";
  const custom = !recommendedAccountMode && settings.modelSource === "custom";
  const selectedProvider = snapshot.customProviders.find((provider) => provider.id === settings.providerId);
  const missingAccount = needsModelSettings && settings.enabled && !custom && !settings.accountIds.length;
  const unavailableAccountIds = recommendedAccountMode
    ? []
    : settings.accountIds.filter(
        (id) => !snapshot.accounts.some((account) => account.id === id),
      );
  const missingProvider = custom && !selectedProvider;
  const invalid =
    missingAccount ||
    agentOptions.invalid ||
    (needsModelSettings && settings.enabled && !custom && unavailableAccountIds.length > 0) ||
    (needsModelSettings && settings.enabled && missingProvider) ||
    (!recommendedAccountMode && !settings.model.trim()) ||
    !settings.name.trim();
  const locked = busy || running || avatarBusy;
  const isFeishuTab = tab === "feishu";
  const isIndependentTab = INDEPENDENT_SETTINGS_TABS.has(tab);
  const anyUnsaved = dirty || (isFeishuTab && feishuForm.canSave);
  // On the Feishu tab the save bar owns that form too, so its own validity rules apply there.
  // Assistant settings still must not be persisted while invalid, even from this tab.
  const saveDisabled = isFeishuTab
    ? locked || feishuForm.saving || !anyUnsaved || (dirty && invalid)
    : locked || invalid || !dirty;
  const tabGroups: ReadonlyArray<{
    title: string;
    items: ReadonlyArray<{ id: MoriAssistantSettingsTab; label: string; icon: typeof Sparkles; badge?: number | undefined }>;
  }> = [
    {
      title: "基础",
      items: [
        { id: "conversation", label: "对话", icon: Sparkles },
        { id: "preferences", label: t("moriUi.moriAssistant.preferencesTab"), icon: SlidersHorizontal },
        ...(isPersonal
          ? [
              { id: "desktop" as const, label: "桌面", icon: Monitor },
              { id: "appearance" as const, label: t("moriUi.moriAssistant.appearanceTab"), icon: Palette },
            ]
          : []),
      ],
    },
    {
      title: "能力与资料",
      items: [
        { id: "mcp", label: "MCP", icon: Settings },
        { id: "skills", label: "Skills", icon: BookOpen },
        { id: "vault", label: t("moriUi.moriAssistant.vaultTab"), icon: KeyRound },
        { id: "browser", label: t("settings.browser"), icon: Globe },
        {
          id: "work_tracker",
          label: "跟进清单",
          icon: ListChecks,
          badge: operatorSnapshot?.workItems?.filter(
            (item) => item.status !== "done" && item.status !== "cancelled",
          ).length,
        },
        { id: "memory", label: "记忆库", icon: Brain, badge: operatorSnapshot?.memories.length },
        {
          id: "knowledge",
          label: "知识库",
          icon: BookOpen,
          badge: operatorSnapshot?.knowledgeIndex?.total ?? operatorSnapshot?.knowledgeDocs.length,
        },
      ],
    },
    {
      title: "通道与路由",
      items: [
        ...(isPersonal ? [{ id: "wechat" as const, label: "微信", icon: MessageCircle }] : []),
        { id: "feishu", label: "飞书", icon: Send },
        { id: "policy", label: "分诊与策略", icon: Sliders },
        { id: "projects", label: "项目路由", icon: FolderGit2, badge: operatorSnapshot?.projects.length },
        { id: "members", label: "成员与权限", icon: Users, badge: operatorSnapshot?.members.length },
      ],
    },
  ];
  return (
    <SettingsPage
      className="mori-settings"
      title={
        isPersonal
          ? "Mori · 个人助理"
          : isWorkEmpty
            ? "Mori · 工作伙伴"
            : currentProfile
              ? `${currentProfile.name}${currentProfile.roleTitle ? ` · ${currentProfile.roleTitle}` : ""}`
              : "工作伙伴"
      }
      description={isPersonal ? "独立个人配置，与工作数据隔离" : "独立工作配置，审批不进微信"}
      actions={
        !isWorkEmpty ? (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <SettingsButton
              variant={wizardOpen ? "primary" : !settings.enabled ? "secondary" : "ghost"}
              type="button"
              onClick={() => setWizardOpen((open) => !open)}
            >
              <Compass size={14} strokeWidth={1.75} aria-hidden />
              <span>{wizardOpen ? "返回设置" : "快速引导"}</span>
            </SettingsButton>
            <label className="mori-toggle mori-header-enable" title={t("moriUi.moriAssistant.configureHint")}>
              <span>{t("moriUi.moriAssistant.enable")}</span>
              <Switch
                checked={settings.enabled}
                disabled={locked}
                onCheckedChange={(checked) => patch("enabled", checked)}
                aria-label={t("moriUi.moriAssistant.enable")}
              />
            </label>
          </div>
        ) : undefined
      }
    >
      <div className="mori-identity-bar">
        <div className="mori-identity-tabs" role="tablist" aria-label={moriOperatorUiText("助理类型切换")}>
          <button
            type="button"
            role="tab"
            aria-selected={isPersonal}
            className={isPersonal ? "is-active" : ""}
            disabled={busy || feishuForm.saving}
            onClick={() => handleSelectIdentityTab("personal")}
          >
            <User size={14} strokeWidth={1.75} aria-hidden />
            <span>{moriOperatorUiText("个人助理")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isPersonal}
            className={!isPersonal ? "is-active" : ""}
            disabled={busy || feishuForm.saving}
            onClick={() => handleSelectIdentityTab("work")}
          >
            <Bot size={14} strokeWidth={1.75} aria-hidden />
            <span>{moriOperatorUiText("工作伙伴")}</span>
            {workAssistants.length > 0 ? (
              <span className="mori-identity-count">{workAssistants.length}</span>
            ) : null}
          </button>
        </div>

        {!isPersonal ? (
          <div className="mori-identity-work-controls">
            {workAssistants.length > 1 ? (
              <SettingsSelect
                aria-label={moriOperatorUiText("选择工作伙伴")}
                value={effectiveAssistantId}
                disabled={busy || feishuForm.saving}
                onChange={(event) => switchToAssistant(event.target.value)}
                style={{ width: "auto", minWidth: 160 }}
              >
                {workAssistants.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.roleTitle ? ` · ${item.roleTitle}` : ""}
                  </option>
                ))}
              </SettingsSelect>
            ) : null}
            <SettingsButton
              type="button"
              variant={isWorkEmpty ? "primary" : "secondary"}
              disabled={busy || feishuForm.saving}
              onClick={() => setCreatingWorkInSettings((open) => !open)}
            >
              <Plus size={14} strokeWidth={1.75} aria-hidden />
              <span>{moriOperatorUiText("新建工作伙伴")}</span>
            </SettingsButton>
          </div>
        ) : null}
      </div>

      {!isPersonal && creatingWorkInSettings && (
        <NewWorkAssistant onClose={() => setCreatingWorkInSettings(false)} onCreated={id => {
          setCreatingWorkInSettings(false);
          void refreshRegistry().then(() => {
            switchToAssistant(id);
            setWizardOpen(true);
          });
        }} />
      )}

      {isWorkEmpty ? (
        <div className="mori-identity-empty">
          <Bot size={28} strokeWidth={1.5} className="mori-muted" />
          <strong>{moriOperatorUiText("暂无工作伙伴")}</strong>
          <p className="mori-muted">
            {moriOperatorUiText("可创建多个不同角色的工作伙伴（独立飞书应用、密码箱、浏览器与知识库），拉入同一飞书群协作。")}
          </p>
          {!creatingWorkInSettings ? (
            <SettingsButton
              type="button"
              variant="primary"
              onClick={() => setCreatingWorkInSettings(true)}
            >
              <Plus size={14} strokeWidth={1.75} aria-hidden />
              <span>{moriOperatorUiText("新建第一个工作伙伴")}</span>
            </SettingsButton>
          ) : null}
        </div>
      ) : wizardOpen ? (
        <div style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          {isPersonal ? (
            <MoriPersonalSetupWizard
              key={`personal-wizard-${effectiveAssistantId}`}
              assistantSnapshot={snapshot}
              operatorSnapshot={operatorSnapshot}
              onReloadAll={reloadBoth}
              onClose={() => setWizardOpen(false)}
              onOpenSettings={() => setWizardOpen(false)}
              onOpenModelProviders={onOpenModelProviders}
              onOpenKnowledge={() => {
                setWizardOpen(false);
                setTab("knowledge");
              }}
            />
          ) : !operatorSnapshot ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: 0.8 }}>
              <LoaderCircle size={15} className="spinning" />
              <span>{moriOperatorUiText("正在加载工作伙伴配置…")}</span>
            </div>
          ) : !operatorActivated ? (
            <MoriOperatorOnboarding
              assistantName={settings.name}
              roleTitle={settings.roleTitle}
              busy={activationBusy}
              error={error || operatorError}
              onActivate={handleActivateWorkInSettings}
            />
          ) : workReadiness ? (
            <MoriOperatorSetupWizard
              key={`work-wizard-${effectiveAssistantId}`}
              assistantId={effectiveAssistantId}
              operatorSnapshot={operatorSnapshot}
              assistantSnapshot={snapshot}
              readiness={workReadiness}
              onOpenKnowledge={() => {
                setWizardOpen(false);
                setTab("knowledge");
              }}
              onReloadAll={reloadBoth}
              onClose={() => setWizardOpen(false)}
              onOpenModelProviders={onOpenModelProviders}
            />
          ) : null}
        </div>
      ) : (
      <div className="mori-settings-layout">
        <nav
          ref={settingsTabsRef}
          className="mori-settings-tabs"
          aria-label={t("moriUi.moriAssistant.settingsCategories")}
        >
          {tabGroups.map((group) => (
            <div key={group.title} className="mori-settings-tab-group">
              <div className="mori-settings-tab-group-title">{group.title}</div>
              {group.items.map(({ id, label, icon: Icon, badge }) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={tab === id}
                  className={tab === id ? "is-selected" : ""}
                  disabled={busy || feishuForm.saving}
                  onClick={() => setTab(id)}
                >
                  <Icon size={14} strokeWidth={1.75} aria-hidden />
                  <span>{label}</span>
                  {badge !== undefined && badge > 0 ? (
                    <small className="mori-settings-tab-badge">{badge}</small>
                  ) : null}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="mori-settings-pane">
          <div ref={settingsPaneScrollRef} className="mori-settings-pane-scroll">
            {running ? (
              <p className="mori-settings-notice" role="status">
                {t("moriUi.moriAssistant.busySettings")}
              </p>
            ) : null}
            <fieldset disabled={locked}>
              {tab === "conversation" ? (
                  <>
                    <AssistantAgentSettings
                      snapshot={snapshot}
                      settings={settings}
                      options={agentOptions}
                      patch={patch}
                    />
                    {needsModelSettings && (
                <>
                  <SettingsSection
                    className="mori-settings-section"
                    title={<>{t("moriUi.moriAssistant.modelSource")}</>}
                  >
                    <label>
                      {t("moriUi.moriAssistant.usage")}
                      <SettingsSelect
                        aria-label={t("moriUi.moriAssistant.assistantModelSource")}
                        value={settings.modelSource}
                        onChange={(event) => {
                          const source = event.target.value as MoriAssistantSettings["modelSource"];
                          const provider = selectedProvider ?? snapshot.customProviders[0];
                          setSettings((current) =>
                            current
                              ? {
                                  ...current,
                                  modelSource: source,
                                  providerId: provider?.id ?? "",
                                  model:
                                    source === "custom"
                                      ? (provider?.models[0]?.id ?? "")
                                      : DEFAULT_MORI_ASSISTANT_SETTINGS.model,
                                }
                              : current,
                          );
                          setSaved(false);
                          setError("");
                        }}
                      >
                        <option value="chatgpt">{t("moriUi.moriAssistant.chatgptAccount")}</option>
                        <option value="custom">{t("moriUi.moriAssistant.customModel")}</option>
                      </SettingsSelect>
                    </label>
                    {custom ? (
                      <>
                        <label>
                          {t("moriUi.moriAssistant.provider")}
                          <SettingsSelect
                            aria-label={t("moriUi.moriAssistant.assistantProvider")}
                            value={settings.providerId}
                            aria-invalid={missingProvider}
                            onChange={(event) => {
                              const provider = snapshot.customProviders.find(
                                (provider) => provider.id === event.target.value,
                              );
                              setSettings((current) =>
                                current
                                  ? {
                                      ...current,
                                      providerId: event.target.value,
                                      model: provider?.models[0]?.id ?? "",
                                    }
                                  : current,
                              );
                              setSaved(false);
                              setError("");
                            }}
                          >
                            <option value="">{t("moriUi.moriAssistant.selectProvider")}</option>
                            {settings.providerId && !selectedProvider ? (
                              <option value={settings.providerId}>
                                {t("moriUi.moriAssistant.providerUnavailable")}
                              </option>
                            ) : null}
                            {snapshot.customProviders.map((provider) => (
                              <option key={provider.id} value={provider.id}>
                                {provider.name}
                              </option>
                            ))}
                          </SettingsSelect>
                        </label>
                        <p className="mori-muted">{t("moriUi.moriAssistant.enabledProvidersHint")}</p>
                        {missingProvider ? (
                          <p className="mori-field-error">
                            {t("moriUi.moriAssistant.configureProviderHint")}
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </SettingsSection>
                  {!custom ? (
                    <SettingsSection
                      className="mori-settings-section"
                      title={<>{t("moriUi.moriAssistant.selectedAccounts")}</>}
                      description={<>{t("moriUi.moriAssistant.independentAccount")}</>}
                    >
                      {snapshot.accounts.length === 0 ? (
                        <div className="mori-account-empty">
                          <p>{t("moriUi.moriAssistant.noAccounts")}</p>
                          <SettingsButton variant="secondary" type="button" onClick={manageAccounts}>
                            {t("moriUi.moriAssistant.addAccount")}
                            <ChevronRight size={14} />
                          </SettingsButton>
                        </div>
                      ) : (
                        <div className="mori-account-list">
                          {snapshot.accounts.map((account) => {
                            const index = settings.accountIds.indexOf(account.id);
                            const quota = account.quota?.rateLimit.primaryWindow;
                            return (
                              <label
                                key={account.id}
                                className={`mori-account ${index >= 0 ? "is-selected" : ""}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={index >= 0}
                                  onChange={(event) =>
                                    patch(
                                      "accountIds",
                                      event.target.checked
                                        ? [...settings.accountIds, account.id]
                                        : settings.accountIds.filter((id) => id !== account.id),
                                    )
                                  }
                                />
                                <span>
                                  <strong>{account.name}</strong>
                                  <small>
                                    {account.email ?? (account.isLoggedIn ? "已登录" : "需要登录")}
                                  </small>
                                </span>
                                <span className="mori-account-meta">
                                  {quota
                                    ? `已用 ${Math.round(quota.usedPercent)}%`
                                    : account.isLoggedIn
                                      ? "已登录"
                                      : "需要登录"}
                                  {index >= 0 ? (
                                    <small>{index === 0 ? "首选账号" : `备用 ${index}`}</small>
                                  ) : null}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {unavailableAccountIds.map((id) => (
                        <label key={id} className="mori-account is-selected">
                          <input
                            type="checkbox"
                            checked
                            onChange={() =>
                              patch(
                                "accountIds",
                                settings.accountIds.filter((item) => item !== id),
                              )
                            }
                          />
                          <span>
                            <strong>{t("moriUi.moriAssistant.missingAccount")}</strong>
                            <small>{id}</small>
                          </span>
                          <span className="mori-account-meta">
                            {t("moriUi.moriAssistant.uncheckToRemove")}
                          </span>
                        </label>
                      ))}
                      {missingAccount ? (
                        <p className="mori-field-error">{t("moriUi.moriAssistant.selectAccountHint")}</p>
                      ) : null}
                      {unavailableAccountIds.length ? (
                        <p className="mori-field-error">{t("moriUi.moriAssistant.removeMissingHint")}</p>
                      ) : null}
                      {snapshot.accounts.length > 0 ? (
                        <SettingsButton variant="ghost" type="button" onClick={manageAccounts}>
                          {t("moriUi.moriAssistant.manageAccounts")}
                          <ExternalLink size={12} />
                        </SettingsButton>
                      ) : null}
                      <SettingsGroup>
                        <SettingsRow
                          label={t("moriUi.moriAssistant.accountRotation")}
                          control={(controlProps) => (
                            <Switch
                              {...controlProps}
                              checked={settings.autoSwitchAccounts}
                              onCheckedChange={(checked) => patch("autoSwitchAccounts", checked)}
                            />
                          )}
                        />
                      </SettingsGroup>
                    </SettingsSection>
                  ) : null}
                </>
                    )}
                  </>
              ) : null}
              {tab === "appearance" ? <MoriAppearanceSettings settings={settings} onPatch={patch} /> : null}
              {tab === "preferences" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={<>{t("moriUi.moriAssistant.preferences")}</>}
                >
                  {!isPersonal && (
                    <WorkAvatarSettings
                      key={effectiveAssistantId}
                      name={settings.name}
                      value={settings.avatar}
                      disabled={locked}
                      onBusyChange={setAvatarBusy}
                      onChange={(value) => patch("avatar", value)}
                    />
                  )}
                    {needsModelSettings && (
                  <AssistantModelField
                    settings={settings}
                    snapshot={snapshot}
                    disabled={locked}
                    onPatch={(changes) => {
                      setSettings((current) => (current ? { ...current, ...changes } : current));
                      setSaved(false);
                      setError("");
                    }}
                  />
                    )}
                  <p className="mori-workspace-note">
                    <FolderOpen size={14} />
                    <span title={snapshot.workspacePath}>{snapshot.workspacePath}</span>
                  </p>
                  <label>
                    <span>{t("moriUi.moriAssistant.workspaceGitRemote")}</span>
                    <SettingsInput
                      value={settings.workspaceGitRemote}
                      onChange={(event) => patch("workspaceGitRemote", event.target.value)}
                      placeholder="git@github.com:owner/repository.git"
                      spellCheck={false}
                    />
                  </label>
                  <div className="mori-settings-grid">
                    <label>
                      {moriOperatorUiText("消息处理方式")}
                      <SettingsSelect
                        value={settings.routingMode}
                        onChange={(event) =>
                          patch("routingMode", event.target.value as MoriAssistantSettings["routingMode"])
                        }
                      >
                        <option value="direct">{moriOperatorUiText("直接响应（默认，速度最快）")}</option>
                        <option value="triage">{moriOperatorUiText("智能分流（自动识别并派发到对应项目）")}</option>
                      </SettingsSelect>
                      <small>
                        {isPersonal
                          ? "日常使用推荐保持「直接响应」；若希望自动把消息分流到不同项目，再开启智能分流。"
                          : "外部成员发来的消息会自动经过权限检查后再处理。"}
                      </small>
                    </label>
                    <label>
                      {moriOperatorUiText("可访问的本地项目")}
                      <SettingsSelect
                        value={settings.projectScopeMode}
                        onChange={(event) =>
                          patch(
                            "projectScopeMode",
                            event.target.value as MoriAssistantSettings["projectScopeMode"],
                          )
                        }
                      >
                        <option value="all">
                          {isPersonal ? "全部本地项目（推荐）" : "全部本地项目"}
                        </option>
                        <option value="allowlist">{moriOperatorUiText("仅允许指定的项目")}</option>
                      </SettingsSelect>
                      <small>{moriOperatorUiText("控制该助理可以查看哪些本地项目及其相关记忆和任务。")}</small>
                    </label>
                  </div>
                  <SettingsGroup>
                    <SettingsRow
                      label={moriOperatorUiText("本机电脑操作")}
                      description={
                        isPersonal
                          ? "允许个人助理查看并协助操作你电脑上的桌面应用。"
                          : "默认关闭；开启后该工作伙伴可操作当前电脑桌面，请仅在确实需要时开启。"
                      }
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.computerUseEnabled}
                          disabled={locked}
                          onCheckedChange={(checked) => patch("computerUseEnabled", checked)}
                        />
                      )}
                    />
                    {!isPersonal ? (
                      <SettingsRow
                        label={moriOperatorUiText("同群多工作助理协作")}
                        description={moriOperatorUiText("允许同一台 Mori 上的其他工作助理在共享飞书群中通过 @本助理 触发协作，达到最大跳数自动熔断防死循环。")}
                        control={(controlProps) => (
                          <Switch
                            {...controlProps}
                            checked={settings.groupPeerCollaboration.enabled}
                            disabled={locked}
                            onCheckedChange={(checked) =>
                              patch("groupPeerCollaboration", {
                                ...settings.groupPeerCollaboration,
                                enabled: checked,
                              })
                            }
                          />
                        )}
                      />
                    ) : null}
                  </SettingsGroup>
                  {!isPersonal && settings.groupPeerCollaboration.enabled ? (
                    <div className="mori-settings-grid">
                      <label>
                        {moriOperatorUiText("同伴协作最大连续跳数（1–5）")}
                        <SettingsInput
                          type="number"
                          min={1}
                          max={5}
                          value={settings.groupPeerCollaboration.maxHops}
                          onChange={(event) =>
                            patch("groupPeerCollaboration", {
                              ...settings.groupPeerCollaboration,
                              maxHops: Math.max(1, Math.min(5, Number(event.target.value) || 3)),
                            })
                          }
                        />
                      </label>
                      <label>
                        {moriOperatorUiText("同话题冷却秒数（0–300）")}
                        <SettingsInput
                          type="number"
                          min={0}
                          max={300}
                          value={settings.groupPeerCollaboration.cooldownSeconds}
                          onChange={(event) =>
                            patch("groupPeerCollaboration", {
                              ...settings.groupPeerCollaboration,
                              cooldownSeconds: Math.max(0, Math.min(300, Number(event.target.value) || 0)),
                            })
                          }
                        />
                      </label>
                    </div>
                  ) : null}
                  <details className="mori-personality" open={!isPersonal}>
                    <summary>
                      {t("moriUi.moriAssistant.nameAndInstructions")}
                      <ChevronDown size={14} />
                    </summary>
                    <div>
                      <div className="mori-settings-grid">
                        <label>
                          {t("moriUi.moriAssistant.name")}
                          <SettingsInput
                            value={settings.name}
                            maxLength={60}
                            aria-invalid={!settings.name.trim()}
                            onChange={(event) => patch("name", event.target.value)}
                          />
                        </label>
                        <label>
                          {isPersonal ? "身份标签" : "角色头衔"}
                          <SettingsInput
                            value={settings.roleTitle}
                            maxLength={60}
                            placeholder={isPersonal ? "个人助理" : "如：研发伙伴 / 产品文档伙伴"}
                            onChange={(event) => patch("roleTitle", event.target.value)}
                          />
                        </label>
                      </div>
                      <label>
                        {isPersonal ? "简介与风格说明（可选）" : "职责简介（用于区分不同工作伙伴的分工）"}
                        <SettingsInput
                          value={settings.roleDescription}
                          maxLength={500}
                          placeholder={
                            isPersonal
                              ? "例如：回答简洁直接，帮我处理日常与个人事务…"
                              : "一句话描述该工作伙伴负责什么…"
                          }
                          onChange={(event) => patch("roleDescription", event.target.value)}
                        />
                      </label>
                      <label>
                        {t("moriUi.moriAssistant.instructions")}
                        <SettingsTextarea
                          rows={4}
                          value={settings.instructions}
                          onChange={(event) => patch("instructions", event.target.value)}
                        />
                      </label>
                    </div>
                  </details>
                </SettingsSection>
              ) : null}
              {tab === "mcp" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={t("moriUi.moriAssistant.mcpServices")}
                  description={t("moriUi.moriAssistant.mcpPermissionsHint")}
                >
                  <SettingsGroup>
                    {snapshot.mcpServers.map((server) => (
                      <SettingsRow
                        key={server.id}
                        label={server.name}
                        description={`${server.transport.toUpperCase()}${server.reason ? ` · ${server.reason}` : ""}`}
                        control={(controlProps) => (
                          <SettingsSelect
                            {...controlProps}
                            value={
                              settings.mcpServerIds.includes(server.id)
                                ? (settings.mcpApprovalModes[server.id] ?? "always_ask")
                                : "disabled"
                            }
                            disabled={
                              locked || (!server.available && !settings.mcpServerIds.includes(server.id))
                            }
                            onChange={(event) =>
                              setMcpAccess(server.id, event.target.value as MoriMcpApprovalMode | "disabled")
                            }
                          >
                            <option value="disabled">{t("moriUi.moriAssistant.disabled")}</option>
                            <option value="always_ask" disabled={!server.available}>
                              {t("moriUi.moriAssistant.askEveryTime")}
                            </option>
                            <option value="always_allow" disabled={!server.available}>
                              {t("moriUi.moriAssistant.alwaysAllow")}
                            </option>
                          </SettingsSelect>
                        )}
                      />
                    ))}
                    {settings.mcpServerIds
                      .filter((id) => !snapshot.mcpServers.some((server) => server.id === id))
                      .map((id) => (
                        <SettingsRow
                          key={id}
                          label={t("moriUi.moriAssistant.deletedMcpServices")}
                          description={t("moriUi.moriAssistant.removeMissingMcpHint")}
                          control={(controlProps) => (
                            <input
                              {...controlProps}
                              type="checkbox"
                              checked
                              onChange={() => setMcpAccess(id, "disabled")}
                            />
                          )}
                        />
                      ))}
                  </SettingsGroup>
                  <p className="mori-settings-note">
                    {snapshot.mcpServers.length
                      ? `已启用 ${settings.mcpServerIds.length} 个服务。可在全局 MCP 设置中添加和管理服务。`
                      : "尚未配置 MCP 服务，请先在全局 MCP 设置中添加服务。"}
                  </p>
                  {onOpenMcp ? (
                    <SettingsButton variant="secondary" type="button" onClick={onOpenMcp}>
                      {t("moriUi.moriAssistant.manageMcpServices")}
                      <ChevronRight size={13} />
                    </SettingsButton>
                  ) : null}
                </SettingsSection>
              ) : null}
              {tab === "skills" ? (
                <MoriSkillsSettings
                  workspacePath={snapshot.workspacePath}
                  selected={settings.skillKeys}
                  disabled={locked}
                  onToggle={setSkillSelected}
                  onToggleMany={setSkillsSelected}
                />
              ) : null}
              {tab === "browser" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={t("settings.browser")}
                  description={
                    <>
                      {t("moriUi.moriAssistant.egoLiteHint")}{" "}
                      <a href={EGO_LITE_GUIDE_URL} target="_blank" rel="noreferrer">
                        {t("moriUi.moriAssistant.egoLiteGuide")}
                      </a>
                    </>
                  }
                >
                  <SettingsGroup>
                    <SettingsRow
                      label={t("moriUi.moriAssistant.builtInBrowser")}
                      description={`${t("moriUi.moriAssistant.builtInBrowserHint")} 登录状态与浏览记录独立保存，与其他助理互不干扰。`}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.builtInBrowserEnabled}
                          disabled={locked}
                          onCheckedChange={(checked) => patch("builtInBrowserEnabled", checked)}
                        />
                      )}
                    />
                  </SettingsGroup>
                </SettingsSection>
              ) : null}
              {tab === "desktop" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={<>{t("moriUi.moriAssistant.invoke")}</>}
                >
                  <div className="mori-computer-capability">
                    <div>
                      <Monitor size={16} />
                      <strong>{t("moriUi.moriAssistant.computerUse")}</strong>
                      <span
                        className={`mori-status-pill ${snapshot.computerUse.available ? "is-ready" : ""}`}
                      >
                        {snapshot.computerUse.available
                          ? "已接入"
                          : snapshot.computerUse.enabled
                            ? "不可用"
                            : "未开启"}
                      </span>
                    </div>
                    <p>
                      {snapshot.computerUse.available
                        ? `可让 Mori 查看和操作本机应用。${snapshot.computerUse.actionApprovalMode === "always_ask" ? "点击、输入等操作会先征求你的确认。" : "操作沿用电脑操作设置中的始终允许模式。"}`
                        : snapshot.computerUse.reason}
                    </p>
                    {onOpenComputerUse ? (
                      <SettingsButton variant="secondary" type="button" onClick={onOpenComputerUse}>
                        {t("moriUi.moriAssistant.computerUseSettings")}
                        <ChevronRight size={13} />
                      </SettingsButton>
                    ) : (
                      <small>{t("moriUi.moriAssistant.computerUseHint")}</small>
                    )}
                  </div>
                  <SettingsGroup>
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.desktopBall")}</>}
                      description={<>{t("moriUi.moriAssistant.desktopBallHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.floatingEnabled}
                          onCheckedChange={(checked) => patch("floatingEnabled", checked)}
                          aria-label={t("moriUi.moriAssistant.desktopBall")}
                        />
                      )}
                    />
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.keepRunning")}</>}
                      description={<>{t("moriUi.moriAssistant.keepRunningHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.backgroundEnabled}
                          onCheckedChange={(checked) => patch("backgroundEnabled", checked)}
                          aria-label={t("moriUi.moriAssistant.keepRunning")}
                        />
                      )}
                    />
                  </SettingsGroup>
                  <p className="mori-settings-hint">{t("moriUi.moriAssistant.shortcutHint")}</p>
                </SettingsSection>
              ) : null}
              {tab === "wechat" ? (
                <section className="mori-settings-section mori-wechat">
                  <SettingsGroup>
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.wechatInvoke")}</>}
                      description={<>{t("moriUi.moriAssistant.wechatHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.wechatEnabled}
                          onCheckedChange={(checked) => patch("wechatEnabled", checked)}
                          aria-label={t("moriUi.moriAssistant.wechatInvoke")}
                        />
                      )}
                    />
                  </SettingsGroup>
                  <div className="mori-wechat-connection">
                    <span
                      className={`mori-status-pill ${snapshot.wechat.status === "connected" ? "is-ready" : ""}`}
                    >
                      {
                        {
                          connected: "微信已连接",
                          waiting: "等待扫码",
                          disconnected: "尚未连接",
                          error: "连接异常",
                        }[snapshot.wechat.status]
                      }
                    </span>
                    {snapshot.wechat.qrContent ? (
                      <div className="mori-qr">
                        <QRCodeSVG value={snapshot.wechat.qrContent} size={172} />
                      </div>
                    ) : (
                      <MessageCircle size={32} className="mori-muted" />
                    )}
                    <strong>
                      {snapshot.wechat.status === "connected"
                        ? "可以从微信发消息了"
                        : snapshot.wechat.status === "waiting"
                          ? "用微信扫一扫，确认连接"
                          : "把 Mori 带到微信"}
                    </strong>
                    <p>
                      {snapshot.wechat.status === "connected"
                        ? "保持桌面端运行、电脑唤醒并联网。"
                        : "启用后生成二维码，使用微信扫码连接。"}
                    </p>
                    <div className="mori-settings-actions">
                      <SettingsButton
                        variant="primary"
                        type="button"
                        disabled={!settings.enabled || !settings.wechatEnabled || invalid}
                        onClick={() =>
                          void action(async () => {
                            if (dirty) await persist();
                            await desktopApi().moriAssistantBindWechat();
                          })
                        }
                      >
                        {snapshot.wechat.status === "connected"
                          ? "重新连接"
                          : snapshot.wechat.status === "waiting"
                            ? "刷新二维码"
                            : dirty
                              ? "保存并生成二维码"
                              : "生成登录二维码"}
                      </SettingsButton>
                      {snapshot.wechat.status !== "disconnected" ? (
                        <SettingsButton
                          variant="secondary"
                          type="button"
                          onClick={() => void action(() => desktopApi().moriAssistantDisconnectWechat())}
                        >
                          {t("moriUi.moriAssistant.disconnect")}
                        </SettingsButton>
                      ) : null}
                    </div>
                    {!settings.enabled || !settings.wechatEnabled ? (
                      <small>{t("moriUi.moriAssistant.qrPrerequisite")}</small>
                    ) : null}
                  </div>
                  {snapshot.wechat.error ? (
                    <p role="alert" className="mori-error">
                      {snapshot.wechat.error}
                    </p>
                  ) : null}
                  {snapshot.wechat.feedbackError ? (
                    <p role="status" className="mori-muted">
                      {snapshot.wechat.feedbackError}
                    </p>
                  ) : null}
                  <p className="mori-muted">{t("moriUi.moriAssistant.typingHint")}</p>
                  <p className="mori-muted">{t("moriUi.moriAssistant.wechatFormats")}</p>
                </section>
              ) : null}
            </fieldset>
            {tab === "vault" ? (
              <MoriVaultSettings
                assistantId={effectiveAssistantId}
                writeApprovalMode={settings.vaultWriteApprovalMode}
                writeApprovalDisabled={locked}
                onWriteApprovalModeChange={(mode) => patch("vaultWriteApprovalMode", mode)}
              />
            ) : null}
            {tab === "feishu" ? (
              <MoriOperatorFeishuSettings
                ref={feishuSettingsRef}
                assistantId={effectiveAssistantId}
                assistantKind={isPersonal ? "personal" : "work"}
                disabled={busy}
                onStateChange={handleFeishuStateChange}
              />
            ) : null}
            {isIndependentTab ? (
              !operatorSnapshot ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "20px 0", opacity: 0.78 }}>
                  {operatorError ? (
                    <p role="alert" className="mori-error" style={{ margin: 0 }}>{operatorError}</p>
                  ) : (
                    <>
                      <LoaderCircle size={14} className="spinning" />
                      <span>{operatorLoading ? "正在加载数据…" : "正在准备数据…"}</span>
                    </>
                  )}
                </div>
              ) : !isPersonal && !operatorActivated && (tab === "policy" || tab === "projects" || tab === "members") ? (
                <MoriOperatorOnboarding
                  assistantName={settings.name}
                  roleTitle={settings.roleTitle}
                  busy={activationBusy}
                  error={error || operatorError}
                  onActivate={handleActivateWorkInSettings}
                />
              ) : tab === "work_tracker" ? (
                <MoriOperatorWorkTrackerTab
                  assistantId={effectiveAssistantId}
                  assistantKind={isPersonal ? "personal" : "work"}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "memory" ? (
                <MoriOperatorMemoryTab
                  assistantId={effectiveAssistantId}
                  assistantKind={isPersonal ? "personal" : "work"}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "knowledge" ? (
                <MoriOperatorKnowledgeTab
                  onOpenFeishuSettings={() => setTab("feishu")}
                  onOpenMemory={() => setTab("memory")}
                  assistantId={effectiveAssistantId}
                  assistantKind={isPersonal ? "personal" : "work"}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "policy" ? (
                <MoriOperatorPolicyTab
                  assistantId={effectiveAssistantId}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "projects" ? (
                <MoriOperatorProjectsTab
                  assistantId={effectiveAssistantId}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "members" ? (
                <MoriOperatorMembersTab
                  assistantId={effectiveAssistantId}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : null
            ) : null}
          </div>
          {!isIndependentTab || dirty ? (
          <div className="mori-settings-savebar">
            {shortcutConflicts?.["mori-floating"] ? (
              <p className="mori-error" role="status">
                {t("moriUi.moriAssistant.shortcutConflict")}
              </p>
            ) : null}
            {error ? (
              <p className="mori-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="mori-settings-actions">
              <span role="status" className="mori-save-status">
                {busy || feishuForm.saving ? (
                  "正在处理…"
                ) : anyUnsaved ? (
                  "有未保存的更改"
                ) : saved ? (
                  <>
                    <Check size={13} />
                    {t("moriUi.moriAssistant.saved")}
                  </>
                ) : (
                  "设置已同步"
                )}
              </span>
              {anyUnsaved ? (
                <SettingsButton
                  variant="secondary"
                  type="button"
                  disabled={locked || feishuForm.saving}
                  onClick={() => {
                    if (isFeishuTab) feishuSettingsRef.current?.discard();
                    setSettings(snapshot.settings);
                    setError("");
                    setSaved(false);
                  }}
                >
                  {t("moriUi.moriAssistant.discard")}
                </SettingsButton>
              ) : null}
              <SettingsButton
                variant="primary"
                type="button"
                disabled={saveDisabled}
                onClick={() =>
                  void action(async () => {
                    // One 保存设置 for the whole page: assistant settings and the Feishu form
                    // each persist when they have pending edits, so neither is silently dropped.
                    if (dirty) await persist();
                    if (isFeishuTab && feishuForm.canSave) await feishuSettingsRef.current?.save();
                  })
                }
              >
                {busy || feishuForm.saving ? <LoaderCircle size={14} className="spinning" /> : null}
                {t("moriUi.moriAssistant.saveSettings")}
              </SettingsButton>
              {snapshot.settings.enabled && !dirty ? (
                <SettingsButton
                  variant="secondary"
                  type="button"
                  disabled={busy || feishuForm.saving}
                  onClick={() =>
                    onDone ? onDone() : void action(() => desktopApi().moriAssistantShowMain())
                  }
                >
                  {t("moriUi.moriAssistant.startChat")}
                  <ChevronRight size={14} />
                </SettingsButton>
              ) : null}
            </div>
          </div>
          ) : null}
        </div>
      </div>
      )}
    </SettingsPage>
  );
}

const taskStatus = {
  running: "正在执行",
  queued: "排队中",
  completed: "已完成",
  failed: "执行失败",
  awaiting_plan: "等待确认",
  blocked: "需要处理",
  idle: "空闲",
};

const LazyFileViewer = lazy(() =>
  import("./WorkspaceFileViewer").then(({ WorkspaceFileViewer }) => ({ default: WorkspaceFileViewer })),
);

const EMPTY_MORI_SKILLS = new Map();

/** The standalone pet window has no workspace cards, feed panel split or main-window
 * settings route, so those main-window props stay optional. The main window always
 * passes its real layout and card target. */
const FLOATING_WINDOW_LAYOUT: ConversationWorkspaceLayoutOptions = {
  hasWorkspacePanel: false,
  cardsDocked: false,
  feedPanelLayout: false,
};

export function MoriAssistantPanel({
  assistantId: controlledAssistantId,
  onActiveAssistantChange,
  floating = false,
  layout = FLOATING_WINDOW_LAYOUT,
  cardsTarget = null,
  onSettings,
  onOpenSettingsTab,
  onOpenWizard,
  onOpenFeishuSettings,
  onOpenModelProviders,
  settingsOpen = false,
  cardsControl = null,
  browserFullscreen = false,
  onBrowserEnabledChange,
  onWorkspaceChange,
  chatRequest,
  onChatRequestConsumed,
}: {
  assistantId?: string;
  onActiveAssistantChange?: (assistantId: string) => void;
  floating?: boolean;
  layout?: ConversationWorkspaceLayoutOptions;
  cardsTarget?: HTMLElement | null;
  onSettings?: () => void;
  onOpenSettingsTab?: (tab?: MoriAssistantSettingsTab) => void;
  onOpenWizard?: () => void;
  onOpenFeishuSettings?: () => void;
  onOpenModelProviders?: () => void;
  settingsOpen?: boolean;
  cardsControl?: ReactNode;
  browserFullscreen?: boolean;
  onBrowserEnabledChange?: (enabled: boolean) => void;
  onWorkspaceChange?: (workspace: { id: string; path: string }) => void;
  /** Menu-bar tray open: jump straight to this assistant's chat page instead of its default home/groups page. */
  chatRequest?: { assistantId: string; nonce: number };
  onChatRequestConsumed?: (nonce: number) => void;
}) {
  const { t } = useTranslation();
  useKeyboardShortcuts();
  const { assistants, activeId: registryActiveId, refreshRegistry } = useAssistantsRegistry();
  const activeAssistantId = floating
    ? PERSONAL_ASSISTANT_ID
    : (controlledAssistantId ?? registryActiveId ?? PERSONAL_ASSISTANT_ID);
  const activeAssistantProfile = useMemo(
    () => assistants.find((item) => item.id === activeAssistantId),
    [assistants, activeAssistantId],
  );
  const isPersonalAssistant = activeAssistantId === PERSONAL_ASSISTANT_ID;
  const [creatingWorkOpen, setCreatingWorkOpen] = useState(false);
  const [assistantActionBusy, setAssistantActionBusy] = useState(false);
  const [confirmDeleteAssistantId, setConfirmDeleteAssistantId] = useState<string | null>(null);

  const selectAssistant = useCallback(
    async (nextId: string) => {
      if (floating || nextId === activeAssistantId) return;
      setConfirmDeleteAssistantId(null);
      setPageChoice(undefined);
      onActiveAssistantChange?.(nextId);
      try {
        await window.eco?.moriAssistantsActiveSet?.(nextId);
      } catch {
        // Still keep local switch if persistence fails transiently
      }
    },
    [floating, activeAssistantId, onActiveAssistantChange],
  );

  const handleDeleteWorkAssistant = async (id: string) => {
    if (assistantActionBusy || id === PERSONAL_ASSISTANT_ID) return;
    setAssistantActionBusy(true);
    setError("");
    try {
      const res = await desktopApi().moriAssistantsDelete({ assistantId: id, deleteData: true });
      setConfirmDeleteAssistantId(null);
      await refreshRegistry();
      onActiveAssistantChange?.(res.activeAssistantId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setAssistantActionBusy(false);
    }
  };

  const { snapshot, error, setError, refresh } = useAssistant(true, activeAssistantId);
  const workspaceId = snapshot?.assistantId ?? PERSONAL_ASSISTANT_ID;
  const workspacePath = snapshot?.workspacePath;
  useLayoutEffect(() => {
    if (workspacePath) onWorkspaceChange?.({ id: workspaceId, path: workspacePath });
  }, [onWorkspaceChange, workspaceId, workspacePath]);
  // The standalone window has no App task drawer to receive file links.
  const [floatingFile, setFloatingFile] = useState<WorkspaceFileReference & { requestId: number }>();
  useEffect(() => {
    if (!floating) return;
    const openFile = (event: Event) => {
      const reference = (event as CustomEvent<WorkspaceFileReference>).detail;
      if (reference?.path) setFloatingFile(current => ({ ...reference, requestId: (current?.requestId ?? 0) + 1 }));
    };
    window.addEventListener(WORKSPACE_FILE_REFERENCE_EVENT, openFile);
    return () => window.removeEventListener(WORKSPACE_FILE_REFERENCE_EVENT, openFile);
  }, [floating]);
  const browserEnabled = snapshot?.settings.builtInBrowserEnabled ?? false;
  useEffect(() => {
    onBrowserEnabledChange?.(browserEnabled);
  }, [browserEnabled, onBrowserEnabledChange]);
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const [composerAgentSilenceVisible, setComposerAgentSilenceVisible] = useState(false);
  const [thinkingDisplayMode, setThinkingDisplayMode] = useState<ThinkingDisplayMode>(
    () => readStoredThinkingDisplayPreferences().mode,
  );
  const [followUpDeliveryMode, setFollowUpDeliveryMode] = useState<FollowUpDeliveryMode>("steer");
  const [editingFollowUpId, setEditingFollowUpId] = useState<string>();
  const [followUpPauseBusy, setFollowUpPauseBusy] = useState(false);
  const [followUpCancelBusyId, setFollowUpCancelBusyId] = useState<string>();
  const [followUpEscalateBusyId, setFollowUpEscalateBusyId] = useState<string>();
  const savedDraftBeforeEditRef = useRef<string>("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [embeddedSettingsOpen, setEmbeddedSettingsOpen] = useState(false);
  type WorkPage = "groups" | "home" | "chat" | "inbox";
  const [pageChoice, setPageChoice] = useState<{id: string; page: WorkPage}>();
  const setWorkPage = (page: WorkPage) => setPageChoice({id: activeAssistantId, page});
  const workPage = pageChoice?.id === activeAssistantId ? pageChoice.page : activeAssistantProfile?.hasFeishuChannel ? "groups" : "home";
  const groupsOpen = !isPersonalAssistant && workPage === "groups";
  const operatorConsoleOpen = !isPersonalAssistant && workPage === "inbox";
  const homeOpen = !isPersonalAssistant && workPage === "home";

  const openAssistantWizard = useCallback(() => {
    if (floating) {
      setEmbeddedSettingsOpen(true);
      return;
    }
    if (onOpenWizard) {
      onOpenWizard();
      return;
    }
    onSettings?.();
  }, [floating, onOpenWizard, onSettings]);
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    if (!floating) return;
    return window.eco?.onMoriAssistantOpenRequested?.(() => {
      setEmbeddedSettingsOpen(false);
      setFloatingFile(undefined);
      setHistoryOpen(false);
    });
  }, [floating]);
  const historyRef = useRef<HTMLDivElement>(null);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const editor = useRef<ComposerSkillsInputHandle>(null);
  const composer = useRef<HTMLDivElement>(null);
  const { ref: composerInputOverlaysRef, height: composerInputOverlaysHeight } =
    useComposerInputOverlaysHeight();
  const composerInputOverlaysStyle = useMemo(
    () =>
      ({
        "--composer-input-overlays-height": `${floating ? 0 : composerInputOverlaysHeight}px`,
      }) as CSSProperties,
    [composerInputOverlaysHeight, floating],
  );
  const imageInput = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<ComposerImageAttachment[]>([]);
  const attachmentsRef = useRef<ComposerImageAttachment[]>([]);
  const attachmentRevision = useRef(0);
  const iconOnly = useComposerIconOnlyToolbar();
  const [older, setOlder] = useState<ConversationV2RendererState[]>([]);
  const [olderCursor, setOlderCursor] = useState<string>();
  const [olderDone, setOlderDone] = useState(false);
  const editorFocused = useRef(false);
  const latestDraft = useRef("");
  const draftDirty = useRef(false);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftWrite = useRef<Promise<void>>(Promise.resolve());
  const end = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [feedContainer, setFeedContainer] = useState<HTMLDivElement | null>(null);
  const setFeedRef = useCallback((node: HTMLDivElement | null) => {
    feed.current = node;
    setFeedContainer(node);
  }, []);
  const feedEndAnchored = useRef(false);
  const handleFeedEndAnchorChange = useCallback((endAnchored: boolean) => {
    feedEndAnchored.current = endAnchored;
  }, []);
  const followEnd = useRef(true);
  const feedCacheRef = useRef<{ signature: string; state: ConversationV2RendererState } | undefined>(
    undefined,
  );
  const remoteDraft = snapshot?.draft;
  const sessionId = snapshot?.currentThreadId;
  const [workerTarget, setWorkerTarget] = useState<{
    assistantId: string;
    threadId: string;
    taskId: string;
    runId: string;
    title: string;
  }>();
  const [workerDrafts, setWorkerDrafts] = useState<Record<string, string>>({});
  const [sendingToWorkers, setSendingToWorkers] = useState<string[]>([]);
  const [subtaskHistoryOpen, setSubtaskHistoryOpen] = useState(false);
  const subtasks = snapshot?.subtasks ?? [];
  const activeSubtasksPresent = hasCurrentSubtasks(subtasks);
  const showSubtasksPanel = subtasks.length > 0 && (activeSubtasksPresent || subtaskHistoryOpen);
  const showSubtaskHistoryTrigger = subtasks.length > 0 && !activeSubtasksPresent;
  const directed =
    workerTarget && workerTarget.assistantId === activeAssistantId && workerTarget.threadId === sessionId
      ? workerTarget
      : undefined;
  const directedTask = directed
    ? subtasks.find((t) => t.taskId === directed.taskId && t.runId === directed.runId)
    : undefined;
  const targetUnavailable = Boolean(directed && (!directedTask || !canDirect(directedTask)));
  const delivery = directedTask && latestDelivery(directedTask);
  const workerSending = !!directed && sendingToWorkers.includes(directed.runId);
  const workerDraft = directed ? (workerDrafts[directed.runId] ?? "") : "";
  useEffect(() => {
    setWorkerTarget(undefined);
    setSubtaskHistoryOpen(false);
  }, [activeAssistantId, sessionId]);
  useEffect(() => {
    if (!subtasks.length) setSubtaskHistoryOpen(false);
  }, [subtasks.length]);
  const previousSession = useRef<string | undefined>(undefined);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  const latestMessageBody = snapshot?.messages.at(-1)?.body;
  const pendingInput = snapshot?.pendingInput;
  const setFeedDetached = useCallback((detached: boolean) => {
    followEnd.current = !detached;
    feed.current?.classList.toggle("is-reading-detached", detached);
    setAwayFromEnd(detached);
  }, []);
  useEffect(() => {
    const syncThinking = () => setThinkingDisplayMode(readStoredThinkingDisplayPreferences().mode);
    const onStorage = (event: StorageEvent) => {
      if (event.key === THINKING_DISPLAY_STORAGE_KEY) syncThinking();
    };
    const syncWorkflow = () => {
      void desktopApi()
        .getWorkflowSettings()
        .then((workflow) => {
          if (workflow?.followUpDeliveryMode === "queue" || workflow?.followUpDeliveryMode === "steer") {
            setFollowUpDeliveryMode(workflow.followUpDeliveryMode);
          }
        })
        .catch(() => {});
    };
    syncThinking();
    syncWorkflow();
    window.addEventListener(THINKING_DISPLAY_CHANGE_EVENT, syncThinking);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", syncWorkflow);
    return () => {
      window.removeEventListener(THINKING_DISPLAY_CHANGE_EVENT, syncThinking);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", syncWorkflow);
    };
  }, []);
  useEffect(() => {
    if (editingFollowUpId) return;
    if (
      remoteDraft !== undefined &&
      (previousSession.current !== sessionId || (!editorFocused.current && !draftDirty.current))
    ) {
      setDraft(remoteDraft);
      latestDraft.current = remoteDraft;
    }
  }, [remoteDraft, sessionId, editingFollowUpId]);
  useEffect(() => {
    if (previousSession.current === sessionId) return;
    previousSession.current = sessionId;
    setOlder([]);
    setOlderCursor(undefined);
    setOlderDone(false);
    setEditingFollowUpId(undefined);
    feedCacheRef.current = undefined;
    setFeedDetached(false);
    setAnswer("");
  }, [sessionId, setFeedDetached]);
  useEffect(() => {
    if (pendingInput?.id) setAnswer("");
  }, [pendingInput?.id]);
  // Menu-bar tray open: land on the chat page, not the work home/groups default.
  // Consumed once per nonce so returning to the same assistant does not force chat.
  const consumedChatRequestRef = useRef(0);
  useEffect(() => {
    if (!chatRequest || chatRequest.nonce === consumedChatRequestRef.current) return;
    if (chatRequest.assistantId !== activeAssistantId) return;
    consumedChatRequestRef.current = chatRequest.nonce;
    setPageChoice({ id: activeAssistantId, page: "chat" });
    onChatRequestConsumed?.(chatRequest.nonce);
  }, [chatRequest, activeAssistantId, onChatRequestConsumed]);
  // Mark a desktop thread read only when this chat is actually rendered and
  // visible: macOS only, chat page (not home/groups/inbox), no settings or
  // browser-fullscreen overlay, window focused, feed node present and in the
  // viewport, snapshot matching this assistant/session, and scrolled to the end.
  const lastTrayMarkedRef = useRef("");
  const trayMarkStateRef = useRef({ snapshot, activeAssistantId, sessionId, workPage, groupsOpen, homeOpen, operatorConsoleOpen, embeddedSettingsOpen, settingsOpen, browserFullscreen });
  trayMarkStateRef.current = { snapshot, activeAssistantId, sessionId, workPage, groupsOpen, homeOpen, operatorConsoleOpen, embeddedSettingsOpen, settingsOpen, browserFullscreen };
  const maybeMarkTrayRead = useCallback(() => {
    if (window.eco?.platform !== "darwin" || !window.eco.moriTrayMarkRead) return;
    const state = trayMarkStateRef.current;
    const { snapshot, activeAssistantId, sessionId } = state;
    if (!snapshot?.currentThreadId || snapshot.currentThreadId !== sessionId) return;
    if (snapshot.assistantId !== activeAssistantId) return;
    if (snapshot.sessions.find((item) => item.threadId === sessionId)?.imPlatform) return;
    if (state.groupsOpen || state.homeOpen || state.operatorConsoleOpen || state.embeddedSettingsOpen || state.settingsOpen || state.browserFullscreen) return;
    if (!isPersonalAssistant && state.workPage !== "chat") return;
    const node = feed.current;
    if (!node || !document.hasFocus() || document.visibilityState !== "visible") return;
    const rect = node.getBoundingClientRect();
    const visible = rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    const hasOverflow = node.scrollHeight > node.clientHeight + 1;
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    if (!shouldMarkTrayRead({ focused: true, hasNode: true, visible, hasOverflow, distanceFromBottom })) return;
    const key = `${activeAssistantId}::${snapshot.currentThreadId}::${snapshot.messages.at(-1)?.messageId ?? ""}::${snapshot.pendingInput?.id ?? ""}::${snapshot.status}`;
    if (lastTrayMarkedRef.current === key) return;
    lastTrayMarkedRef.current = key;
    void window.eco.moriTrayMarkRead(activeAssistantId, snapshot.currentThreadId).catch(() => {
      lastTrayMarkedRef.current = "";
    });
  }, [isPersonalAssistant]);
  useEffect(() => {
    maybeMarkTrayRead();
  }, [maybeMarkTrayRead, snapshot, feedContainer, workPage, settingsOpen, embeddedSettingsOpen, browserFullscreen]);
  useEffect(() => {
    const container = feedContainer;
    if (!container) return;
    const onScroll = () => maybeMarkTrayRead();
    const onFocus = () => maybeMarkTrayRead();
    container.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("focus", onFocus);
    return () => {
      container.removeEventListener("scroll", onScroll);
      window.removeEventListener("focus", onFocus);
    };
  }, [feedContainer, maybeMarkTrayRead]);
  useEffect(() => {
    if (groupsOpen || homeOpen || operatorConsoleOpen || embeddedSettingsOpen) {
      setFeedDetached(false);
    }
  }, [groupsOpen, homeOpen, operatorConsoleOpen, embeddedSettingsOpen, setFeedDetached]);
  useEffect(() => {
    if (latestMessageBody !== undefined && followEnd.current && !feedEndAnchored.current)
      end.current?.scrollIntoView({ block: "end" });
  }, [latestMessageBody]);
  useLayoutEffect(() => {
    if (floating || !composerInputOverlaysHeight || !followEnd.current || feedEndAnchored.current) return;
    const container = feed.current;
    if (!container) return;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (Math.abs(container.scrollTop - maxScrollTop) > 1) {
      container.scrollTop = maxScrollTop;
    }
  }, [composerInputOverlaysHeight, floating]);
  /* Mirror App.tsx's immediate user-gesture detach so small upward wheel/touch/keyboard
   * moves immediately release virtual-core's end-anchor instead of fighting a 100px band. */
  useEffect(() => {
    const container = feedContainer;
    if (!container) return;
    container.classList.toggle("is-reading-detached", !followEnd.current);
    let lastScrollTop = container.scrollTop;
    let touchStartY: number | undefined;
    let scrollbarDragging = false;
    let userScrollUntil = 0;
    let userScrollDirection: "up" | "down" | null = null;
    const detachNow = () => {
      if (!followEnd.current) return;
      flushSync(() => setFeedDetached(true));
    };
    const onScroll = () => {
      const currentTop = container.scrollTop;
      const distanceFromBottom = container.scrollHeight - currentTop - container.clientHeight;
      const movingDown = currentTop > lastScrollTop;
      const movingUp = currentTop < lastScrollTop;
      lastScrollTop = currentTop;
      if (!followEnd.current) {
        const activeUserDown =
          performance.now() < userScrollUntil && userScrollDirection === "down" && movingDown;
        if ((activeUserDown || scrollbarDragging) && distanceFromBottom <= 24) {
          userScrollDirection = null;
          setFeedDetached(false);
        }
      } else if (scrollbarDragging && (movingUp || distanceFromBottom > 24)) {
        userScrollDirection = "up";
        detachNow();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      userScrollUntil = performance.now() + 500;
      if (event.deltaY < 0) {
        userScrollDirection = "up";
        detachNow();
      } else {
        userScrollDirection = "down";
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented) return;
      if (target instanceof Element) {
        if (target.closest("input, textarea, [contenteditable=true]")) return;
        if (event.key === " " && target.closest("button")) return;
      }
      if (event.key === "End") {
        event.preventDefault();
        userScrollDirection = null;
        setFeedDetached(false);
        end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
        return;
      }
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "up";
        detachNow();
      } else if (["ArrowDown", "PageDown", " "].includes(event.key)) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "down";
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch") {
        touchStartY = event.clientY;
      } else if (
        event.target === container &&
        event.clientX >= container.getBoundingClientRect().right - 20
      ) {
        scrollbarDragging = true;
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) scrollbarDragging = false;
      if (touchStartY === undefined) return;
      const deltaY = event.clientY - touchStartY;
      if (deltaY > 2) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "up";
        detachNow();
      } else if (deltaY < -2) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "down";
      }
    };
    const onPointerUp = () => {
      scrollbarDragging = false;
      touchStartY = undefined;
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("wheel", onWheel, { passive: true });
    container.addEventListener("keydown", onKeyDown);
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("blur", onPointerUp);
    return () => {
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("keydown", onKeyDown);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", onPointerUp);
    };
  }, [feedContainer, sessionId, setFeedDetached]);
  /* The pet window has no workspace card for the session list, so its history
   * popover owns its own outside-click and Escape dismissal. */
  useEffect(() => {
    if (!historyOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !historyRef.current?.contains(event.target) &&
        !historyTriggerRef.current?.contains(event.target)
      )
        setHistoryOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setHistoryOpen(false);
      historyTriggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, [historyOpen]);
  const clearAttachments = useCallback(() => {
    attachmentRevision.current += 1;
    revokeComposerAttachmentPreviews(attachmentsRef.current);
    attachmentsRef.current = [];
    setAttachments([]);
  }, []);
  useEffect(
    () => () => {
      attachmentRevision.current += 1;
      revokeComposerAttachmentPreviews(attachmentsRef.current);
    },
    [],
  );
  const addImages = async (files: File[]) => {
    if (directed) {
      setError("分身定向消息只支持文字。");
      return;
    }
    if (!snapshot?.settings.enabled || sending || sessionBusy) return;
    const revision = attachmentRevision.current;
    try {
      for (const file of files) {
        if (attachmentsRef.current.length >= COMPOSER_MAX_IMAGES) break;
        const image = await readImageFileAsAttachment(file);
        if (!image) {
          setError(t("app.imageDropUnsupported"));
          continue;
        }
        if (attachmentRevision.current !== revision || attachmentsRef.current.length >= COMPOSER_MAX_IMAGES) {
          revokeComposerAttachmentPreviews([image]);
          break;
        }
        attachmentsRef.current = [...attachmentsRef.current, image];
        setAttachments(attachmentsRef.current);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  const removeImage = (id: string) => {
    revokeComposerAttachmentPreviews(attachmentsRef.current.filter((image) => image.id === id));
    attachmentsRef.current = attachmentsRef.current.filter((image) => image.id !== id);
    setAttachments(attachmentsRef.current);
  };
  useEffect(() => {
    const blur = () => {
      editorFocused.current = false;
    };
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("blur", blur);
      if (draftTimer.current) clearTimeout(draftTimer.current);
      if (draftDirty.current) void desktopApi().moriAssistantSetDraft(latestDraft.current, activeAssistantId);
    };
  }, [activeAssistantId]);
  const perform = async (callback: () => Promise<unknown>) => {
    setError("");
    try {
      await callback();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  const changeDraft = (text: string) => {
    setDraft(text);
    latestDraft.current = text;
    if (editingFollowUpId) return;
    draftDirty.current = true;
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      draftWrite.current = desktopApi()
        .moriAssistantSetDraft(text, activeAssistantId)
        .then(() => {
          if (latestDraft.current === text) draftDirty.current = false;
        })
        .catch((error) => setError(String(error)));
    }, 180);
  };
  const attachBrowser = useEffectEvent((id: string, selectedText?: string) => {
    if (!snapshot?.settings.enabled) return;
    const tab = t("moriUi.moriAssistant.browserTabInPrompt", { id });
    const reference = selectedText ? `${tab}\n> ${selectedText.replaceAll("\n", "\n> ")}\n` : tab;
    const draft = latestDraft.current;
    changeDraft(draft ? `${draft.trimEnd()}\n${reference} ` : `${reference} `);
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(latestDraft.current.length);
    });
  });
  const handleBrowserSelection = useEffectEvent((selection: BrowserSelection) => {
    const expectedScopeId = snapshot?.browserScopeId ?? moriBrowserScopeId(activeAssistantId);
    if (selection.scopeId === expectedScopeId) {
      attachBrowser(selection.browserId, selection.text || selection.name);
    }
  });
  useEffect(() => {
    const onAttach = (event: Event) => attachBrowser((event as CustomEvent<string>).detail);
    const onSelection = (event: Event) => {
      handleBrowserSelection((event as CustomEvent<BrowserSelection>).detail);
    };
    window.addEventListener(MORI_BROWSER_ATTACH_EVENT, onAttach);
    window.addEventListener(BROWSER_SELECTION_INSERT_EVENT, onSelection);
    return () => {
      window.removeEventListener(MORI_BROWSER_ATTACH_EVENT, onAttach);
      window.removeEventListener(BROWSER_SELECTION_INSERT_EVENT, onSelection);
    };
  }, []);
  const queuedFollowUps = snapshot?.pendingFollowUps ?? [];
  const queuePaused = Boolean(snapshot?.followUpQueuePaused);
  useEffect(() => {
    if (!editingFollowUpId) return;
    if (!queuedFollowUps.some((item) => item.id === editingFollowUpId)) {
      setEditingFollowUpId(undefined);
      const restored = savedDraftBeforeEditRef.current;
      savedDraftBeforeEditRef.current = "";
      setDraft(restored);
      latestDraft.current = restored;
    }
  }, [editingFollowUpId, queuedFollowUps]);
  const startEditingFollowUp = (followUp: ThreadPendingFollowUp) => {
    if (!editingFollowUpId) {
      savedDraftBeforeEditRef.current = latestDraft.current;
    }
    setEditingFollowUpId(followUp.id);
    setDraft(followUp.prompt);
    latestDraft.current = followUp.prompt;
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(followUp.prompt.length);
    });
  };
  const cancelEditingFollowUp = () => {
    if (!editingFollowUpId) return;
    setEditingFollowUpId(undefined);
    const restored = savedDraftBeforeEditRef.current;
    savedDraftBeforeEditRef.current = "";
    setDraft(restored);
    latestDraft.current = restored;
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(restored.length);
    });
  };
  const saveEditingFollowUp = async () => {
    if (!editingFollowUpId || !draft.trim() || sending) return;
    const id = editingFollowUpId;
    const nextPrompt = draft.trim();
    setSending(true);
    setError("");
    try {
      await desktopApi().moriAssistantFollowUpEdit(id, nextPrompt, activeAssistantId);
      setEditingFollowUpId(undefined);
      const restored = savedDraftBeforeEditRef.current;
      savedDraftBeforeEditRef.current = "";
      setDraft(restored);
      latestDraft.current = restored;
      await refresh();
      editor.current?.focus();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };
  const cancelQueuedFollowUp = async (followUp: ThreadPendingFollowUp) => {
    setFollowUpCancelBusyId(followUp.id);
    try {
      await perform(() => desktopApi().moriAssistantFollowUpCancel(followUp.id, activeAssistantId));
    } finally {
      setFollowUpCancelBusyId(undefined);
    }
  };
  const escalateQueuedFollowUp = async (followUp: ThreadPendingFollowUp) => {
    setFollowUpEscalateBusyId(followUp.id);
    try {
      await perform(() => desktopApi().moriAssistantFollowUpEscalate(followUp.id, activeAssistantId));
    } finally {
      setFollowUpEscalateBusyId(undefined);
    }
  };
  const reorderQueuedFollowUps = async (followUpIds: string[]) => {
    await perform(() => desktopApi().moriAssistantFollowUpReorder(followUpIds, activeAssistantId));
  };
  const toggleFollowUpQueuePaused = async (paused: boolean) => {
    setFollowUpPauseBusy(true);
    try {
      await perform(() => desktopApi().moriAssistantFollowUpPause(paused, activeAssistantId));
    } finally {
      setFollowUpPauseBusy(false);
    }
  };
  const send = async (deliveryOverride?: FollowUpDeliveryMode) => {
    if (directed) {
      if (workerSending || !workerDraft.trim() || !snapshot?.settings.enabled || sessionBusy) return;
      if (targetUnavailable) {
        setError("指定分身当前无法插话。草稿已保留，未发送给本体。");
        return;
      }
      setSendingToWorkers((ids) => [...ids, directed.runId]);
      setError("");
      try {
        await desktopApi().moriAssistantSubtask(activeAssistantId, {
          taskId: directed.taskId,
          runId: directed.runId,
          action: "steer",
          commandId: crypto.randomUUID(),
          text: workerDraft,
        });
        setWorkerDrafts((prev) =>
          prev[directed.runId] === workerDraft ? { ...prev, [directed.runId]: "" } : prev,
        );
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSendingToWorkers((ids) => ids.filter((id) => id !== directed.runId));
      }
      return;
    }
    if (editingFollowUpId) {
      await saveEditingFollowUp();
      return;
    }
    if (
      (!draft.trim() && !attachmentsRef.current.length) ||
      sending ||
      sessionBusy ||
      !snapshot?.settings.enabled
    )
      return;
    const text = draft;
    attachmentRevision.current += 1;
    const images = toPromptImageAttachments(attachmentsRef.current);
    const deliveryMode = deliveryOverride ?? followUpDeliveryMode;
    setSending(true);
    setError("");
    if (draftTimer.current) clearTimeout(draftTimer.current);
    try {
      await draftWrite.current;
      await desktopApi().moriAssistantSend(text, crypto.randomUUID(), images, deliveryMode, activeAssistantId);
      clearAttachments();
      if (latestDraft.current === text) {
        setDraft("");
        latestDraft.current = "";
        draftDirty.current = false;
        await desktopApi().moriAssistantSetDraft("", activeAssistantId);
      }
      setFeedDetached(false);
      editor.current?.focus();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };
  const flushDraft = async () => {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    await draftWrite.current;
    if (draftDirty.current) {
      await desktopApi().moriAssistantSetDraft(latestDraft.current, activeAssistantId);
      draftDirty.current = false;
    }
  };
  const openSettings = () =>
    void perform(async () => {
      await flushDraft();
      if (floating) {
        setHistoryOpen(false);
        setEmbeddedSettingsOpen(true);
        return;
      }
      onSettings?.();
    });
  const olderMessages = async () => {
    const cursor = olderCursor ?? snapshot?.feed?.olderCursor;
    if (!cursor || olderLoading) return;
    const height = feed.current?.scrollHeight ?? 0;
    const top = feed.current?.scrollTop ?? 0;
    setOlderLoading(true);
    setFeedDetached(true);
    await perform(async () => {
      const page = await desktopApi().moriAssistantSnapshot(cursor, true, activeAssistantId);
      if (!page.feed || page.feed.conversationId !== sessionRef.current) return;
      const state = installConversationV2Bootstrap(page.feed);
      setOlder((current) => [state, ...current]);
      setOlderCursor(page.feed.olderCursor);
      setOlderDone(!page.feed.hasOlder);
      requestAnimationFrame(() => {
        if (feed.current) feed.current.scrollTop = top + feed.current.scrollHeight - height;
      });
    });
    setOlderLoading(false);
  };
  const switchSession = async (id?: string) => {
    setWorkPage("chat");
    if (sessionBusy || sending) return;
    attachmentRevision.current += 1;
    setSessionBusy(true);
    await perform(async () => {
      await flushDraft();
      if (id) {
        await desktopApi().moriAssistantSelectSession(id, activeAssistantId);
      } else {
        await desktopApi().moriAssistantNewSession(activeAssistantId);
        latestDraft.current = "";
        setDraft("");
      }
      clearAttachments();
      editor.current?.focus();
    });
    setSessionBusy(false);
    if (floating) setHistoryOpen(false);
  };
  const configRef = useRef(snapshot?.settings);
  configRef.current = snapshot?.settings;
  const updateConfig = async (patch: Partial<MoriAssistantSettings>) => {
    if (!configRef.current) return;
    setConfigSaving(true);
    try {
      const next = await desktopApi().moriAssistantSaveSettings({ ...configRef.current, ...patch }, activeAssistantId);
      configRef.current = next.settings;
      await refresh();
    } finally {
      setConfigSaving(false);
    }
  };
  const insertPrompt = (text: string) => {
    changeDraft(text);
    editor.current?.focus();
  };
  const prepareFeishuImport = () => {
    const prompt = moriOperatorUiText("请把以下飞书文档收录到知识库，逐篇整理要点并告诉我导入结果。");
    const current = latestDraft.current;
    if (!current.startsWith(prompt)) changeDraft(`${prompt}\n${current}`);
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(latestDraft.current.length);
    });
  };
  const goToEnd = () => {
    setFeedDetached(false);
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  };
  const busy = snapshot?.status === "running" || snapshot?.status === "waiting";
  const conversationFeed = useMemo(() => {
    if (!snapshot?.feed) {
      feedCacheRef.current = undefined;
      return undefined;
    }
    const rawFeed = snapshot.feed;
    const signature = [
      rawFeed.conversationId,
      rawFeed.historyRevision,
      rawFeed.snapshotSeq,
      older.length,
      rawFeed.runs.map((run) => `${run.runId}:${run.status}`).join(","),
      rawFeed.tools.map((tool) => `${tool.toolCallId}:${tool.status}`).join(","),
      rawFeed.messages
        .map(
          (message) =>
            `${message.messageId}:${message.versionSeq}:${message.status}:${message.channel}:${message.body.length}`,
        )
        .join(","),
    ].join("|");
    if (feedCacheRef.current && feedCacheRef.current.signature === signature) {
      return feedCacheRef.current.state;
    }
    const current = installConversationV2Bootstrap(rawFeed);
    const messages = new Map(current.messages);
    const runs = new Map(current.runs);
    const tools = new Map(current.tools);
    const details = new Map(current.details);
    for (const page of older) {
      if (page.conversationId !== current.conversationId || page.historyRevision !== current.historyRevision)
        continue;
      for (const [id, message] of page.messages) if (!messages.has(id)) messages.set(id, message);
      for (const [id, run] of page.runs) if (!runs.has(id)) runs.set(id, run);
      for (const [id, tool] of page.tools) if (!tools.has(id)) tools.set(id, tool);
      for (const [id, detail] of page.details) if (!details.has(id)) details.set(id, detail);
    }
    const next = { ...current, messages, runs, tools, details };
    feedCacheRef.current = { signature, state: next };
    return next;
  }, [older, snapshot?.feed]);
  const messageLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const message of conversationFeed?.messages.values() ?? []) {
      if (message.role !== "user") continue;
      const source = snapshot?.sourceByMessage[message.messageId];
      const origin =
        source === "wechat"
          ? t("moriUi.moriAssistant.wechatMessageOrigin")
          : source === "feishu"
            ? "来自飞书"
            : source === "schedule"
              ? t("scheduling.messageOrigin")
              : undefined;
      const status =
        message.status === "queued"
          ? t("moriUi.moriAssistant.messageQueued")
          : message.status === "cancelled"
            ? t("moriUi.moriAssistant.messageStopped")
            : undefined;
      if (origin || status) labels[message.messageId] = [origin, status].filter(Boolean).join(" · ");
    }
    return labels;
  }, [conversationFeed, snapshot?.sourceByMessage, t]);
  const hasFeedContent = Boolean(
    conversationFeed &&
      (conversationFeed.messages.size || conversationFeed.runs.size || conversationFeed.tools.size),
  );
  const settings = snapshot?.settings;
  const activeAccountId =
    settings?.modelSource === "chatgpt"
      ? (snapshot?.accountId ??
        settings.accountIds.find((id) => snapshot?.accounts.some((account) => account.id === id)) ??
        settings.accountIds[0])
      : undefined;
  const activeAccountName = activeAccountId
    ? snapshot?.accounts.find((account) => account.id === activeAccountId)?.name
    : undefined;
  const conversationFeedContent = (
    <div className="activity-feed">
      <div className="activity-messages-shell">
        <div className="activity-messages mori-messages" ref={setFeedRef} tabIndex={0}>
          <div className="activity-feed-content" data-markdown-workspace={workspacePath}>
            {!snapshot && !error ? <p role="status">{t("moriUi.moriAssistant.loading")}</p> : null}
            {snapshot && !snapshot.settings.enabled && !hasFeedContent ? (
              <div className="mori-empty">
                <span className="mori-mark large">
                  <AssistantWelcomePortrait personal={isPersonalAssistant} settings={snapshot.settings} />
                </span>
                <h2>
                  {isPersonalAssistant
                    ? t("moriUi.moriAssistant.greeting")
                    : `工作伙伴「${snapshot.settings.name || activeAssistantProfile?.name || "工作助理"}」尚未配置`}
                </h2>
                <p>
                  {isPersonalAssistant
                    ? "你的专属个人助手，记忆、资料、密码箱与浏览记录均独立保存，与工作伙伴互不干扰。"
                    : "独立工作助手，拥有专属飞书应用、密码箱、知识库与浏览记录，可创建多个角色协作。"}
                </p>
                <div className="mori-onboarding">
                  {isPersonalAssistant ? (
                    <>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("选择你的对话模型或 ChatGPT 账号，开箱即用")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("扫码连接个人微信随时发消息（也可按需绑定个人飞书私聊）")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("按需开启本机电脑操作、个人密码箱、内置浏览器与知识库")}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("设定工作角色定位、启用模型与第一关分诊策略")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("绑定专属飞书应用（全局唯一 App ID）并配置群白名单/多 Bot 协作")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("绑定主人身份与工作项目（审批走桌面端与飞书，不经微信）")}
                      </span>
                    </>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                  <SettingsButton variant="primary" type="button" onClick={openAssistantWizard}>
                    <Compass strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                    <span>{isPersonalAssistant ? "开始个人助理引导" : "开始工作伙伴引导"}</span>
                  </SettingsButton>
                  <SettingsButton variant="secondary" type="button" onClick={openSettings}>
                    {t("moriUi.moriAssistant.configure")}
                  </SettingsButton>
                </div>
              </div>
            ) : null}
            {snapshot?.settings.enabled && !hasFeedContent ? (
              <div className="mori-empty">
                <span className="mori-mark large">
                  <AssistantWelcomePortrait personal={isPersonalAssistant} settings={snapshot.settings} />
                </span>
                <h2>{t("moriUi.moriAssistant.todayPrompt")}</h2>
                <p>{t("moriUi.moriAssistant.todayHint")}</p>
                <div className="mori-starters">
                  {!isPersonalAssistant && !directed && !editingFollowUpId && (
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      onClick={prepareFeishuImport}
                    >
                      <BookOpen strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                      <span>
                        <strong>{moriOperatorUiText("从飞书导入")}</strong>
                        <small>{moriOperatorUiText("粘贴机器人可读的文档链接，让助理收录并整理要点")}</small>
                      </span>
                      <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                    </SettingsButton>
                  )}
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    onClick={() => insertPrompt("帮我看看最近的工作会话，整理一下进展")}
                  >
                    <History strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                    <span>
                      <strong>{t("moriUi.moriAssistant.resumeWork")}</strong>
                      <small>{t("moriUi.moriAssistant.resumeWorkHint")}</small>
                    </span>
                    <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  </SettingsButton>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    onClick={() => insertPrompt("帮我新建一个工作任务：")}
                  >
                    <Plus strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                    <span>
                      <strong>{t("moriUi.moriAssistant.newTask")}</strong>
                      <small>{t("moriUi.moriAssistant.newTaskHint")}</small>
                    </span>
                    <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  </SettingsButton>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    onClick={() => insertPrompt("看看有哪些任务正在运行，哪些需要我处理")}
                  >
                    <Sparkles strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                    <span>
                      <strong>{t("moriUi.moriAssistant.attention")}</strong>
                      <small>{t("moriUi.moriAssistant.attentionHint")}</small>
                    </span>
                    <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  </SettingsButton>
                </div>
              </div>
            ) : null}
            {snapshot?.feed?.hasOlder && !olderDone ? (
              <SettingsButton
                variant="ghost"
                className="mori-history-more"
                type="button"
                disabled={olderLoading}
                onClick={() => void olderMessages()}
              >
                {olderLoading ? (
                  <LoaderCircle
                    strokeWidth={ICON_STROKE}
                    aria-hidden
                    size={ICON_SIZE.sm}
                    className="spinning"
                  />
                ) : null}
                {olderLoading ? "正在加载…" : "查看更早的消息"}
              </SettingsButton>
            ) : null}
            {snapshot && (
              <MoriScheduledCards
                schedules={snapshot.schedules.filter(item => item.threadId === snapshot.currentThreadId)}
                occurrences={snapshot.scheduledOccurrences.filter(item => item.definition.threadId === snapshot.currentThreadId)}
                onChanged={refresh}
              />
            )}
            {snapshot?.activeThreadId && snapshot.activeThreadId !== snapshot.currentThreadId && (
              <p className="mori-activity">
                {t("moriUi.moriAssistant.runningElsewhere")}
                <SettingsButton
                  variant="ghost"
                  type="button"
                  onClick={() => void switchSession(snapshot.activeThreadId)}
                >
                  {t("moriUi.moriAssistant.openRunningChat")}
                </SettingsButton>
              </p>
            )}
            {conversationFeed && hasFeedContent ? (
              <Suspense fallback={null}>
                <KnowledgeAssistant.Provider value={activeAssistantId}>
                <LazyActivityLogView
                  key={sessionId}
                  conversationV2={conversationFeed}
                  {...(snapshot?.pendingContextHandoff
                    ? { pendingContextHandoff: snapshot.pendingContextHandoff }
                    : {})}
                  userMessageLabels={messageLabels}
                  userMessageImMeta={snapshot?.imMessageMetaByMessage}
                  thinkingDisplayMode={thinkingDisplayMode}
                  feedUserDetached={awayFromEnd || !followEnd.current}
                  onComposerAgentSilenceChange={setComposerAgentSilenceVisible}
                  onFeedEndAnchorChange={handleFeedEndAnchorChange}
                />
                </KnowledgeAssistant.Provider>
              </Suspense>
            ) : null}
            {error || snapshot?.error ? (
              <p className="mori-error mori-chat-error" role="alert">
                {error || snapshot?.error}
              </p>
            ) : null}
            <div ref={end} className="activity-scroll-anchor" aria-hidden />
          </div>
        </div>
        {awayFromEnd ? (
          <button
            type="button"
            className="activity-feed-scroll-jump is-visible"
            onClick={goToEnd}
            aria-label={t("moriUi.moriAssistant.latest")}
            title={t("moriUi.moriAssistant.latest")}
          >
            <ArrowDown strokeWidth={ICON_STROKE} aria-hidden size={15} />
          </button>
        ) : null}
      </div>
    </div>
  );
  /* The floating window is only 360-430px wide: the model picker moves into the
   * same above-input popover the maximized task panel uses, keeping the draft wide. */
  const harnessModel =
    settings && (settings.accountMode === "recommended" || settings.agent !== "codex") ? (
      <AssistantHarnessModel settings={settings} />
    ) : null;
  const mainModelPicker = harnessModel ?? (
    <AssistantModelPicker
      anchorRef={composer}
      settings={settings}
      providers={snapshot?.customProviders}
      accountId={activeAccountId}
      floating={floating}
      disabled={busy || configSaving || !settings?.enabled}
      onSelect={(choice) => updateConfig(assistantModelPatch(choice, configRef.current?.accountIds ?? []))}
    />
  );
  const hasComposerContent = directed
    ? Boolean(workerDraft.trim())
    : Boolean(draft.trim() || attachments.length);
  const composerActionMode = directed
    ? "send"
    : editingFollowUpId
      ? "save-follow-up"
      : busy
        ? hasComposerContent
          ? "queue"
          : "stop"
        : "send";
  const composerActionBusy = directed ? workerSending : composerActionMode === "stop" ? stopping : sending;
  const composerActionDisabled =
    composerActionMode === "stop"
      ? stopping
      : composerActionMode === "save-follow-up"
        ? !draft.trim() || sending
        : targetUnavailable || !hasComposerContent || composerActionBusy || sessionBusy || !settings?.enabled;
  const composerActionLabel = directed
    ? "发给分身 " + directed.title
    : composerActionMode === "stop"
      ? stopping
        ? t("thread.action.stopping")
        : t("moriUi.moriAssistant.stopAndCancelQueue")
      : composerActionMode === "save-follow-up"
        ? t("thread.action.saveFollowUp")
        : composerActionMode === "queue"
          ? followUpDeliveryMode === "steer"
            ? t("thread.action.steer")
            : t("thread.action.queue")
          : t("thread.action.send");
  const composerActionClassName = ["send-button", composerActionMode].filter(Boolean).join(" ");
  const conversationComposer = (
    <>
      {pendingInput ? (
        pendingInput.kind === "vault_save" && pendingInput.vaultSave ? (
          <MoriVaultSavePromptCard
            pendingId={pendingInput.id}
            title={pendingInput.title}
            {...(pendingInput.detail ? { detail: pendingInput.detail } : {})}
            request={pendingInput.vaultSave}
            disabled={answering}
            onSubmit={async (payload) => {
              setAnswering(true);
              try {
                await perform(() => desktopApi().moriAssistantVaultSaveRespond(payload, activeAssistantId));
              } finally {
                setAnswering(false);
              }
            }}
          />
        ) : (
          <form
            className="mori-question"
            onSubmit={(event) => {
              event.preventDefault();
              if (pendingInput.kind === "approval" || answering || !answer.trim()) return;
              setAnswering(true);
              void perform(async () => {
                await desktopApi().moriAssistantRespond(pendingInput.id, answer, activeAssistantId);
                setAnswer("");
              }).finally(() => setAnswering(false));
            }}
          >
            <strong>{pendingInput.title}</strong>
            {pendingInput.detail ? <pre className="mori-approval-detail">{pendingInput.detail}</pre> : null}
            {pendingInput.kind === "approval" ? (
              <div className="mori-approval-actions">
                {["拒绝", "允许"].map((decision) => (
                  <SettingsButton
                    variant={decision === "允许" ? "primary" : "secondary"}
                    key={decision}
                    type="button"
                    disabled={answering}
                    onClick={() => {
                      setAnswering(true);
                      void perform(() =>
                        desktopApi().moriAssistantRespond(pendingInput.id, decision, activeAssistantId),
                      ).finally(() => setAnswering(false));
                    }}
                  >
                    {decision === "允许" ? "允许本次操作" : "拒绝"}
                  </SettingsButton>
                ))}
              </div>
            ) : (
              <>
                <SettingsInput
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                  placeholder={t("moriUi.moriAssistant.answerPlaceholder")}
                  aria-label={t("moriUi.moriAssistant.answerLabel")}
                  disabled={answering}
                />
                <SettingsButton variant="primary" type="submit" disabled={!answer.trim() || answering}>
                  {answering ? (
                    <LoaderCircle
                      strokeWidth={ICON_STROKE}
                      aria-hidden
                      size={ICON_SIZE.sm}
                      className="spinning"
                    />
                  ) : null}
                  {t("moriUi.moriAssistant.answerContinue")}
                </SettingsButton>
              </>
            )}
          </form>
        )
      ) : null}
      {snapshot && !snapshot.settings.enabled ? (
        <div className="mori-disabled-footer">
          <span>
            {isPersonalAssistant
              ? "个人助理尚未启用，可通过快速引导或设置页完成配置。"
              : `工作伙伴「${snapshot.settings.name || activeAssistantProfile?.name || "工作助理"}」尚未启用，可通过快速引导完成配置。`}
          </span>
          {hasFeedContent ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <SettingsButton variant="primary" type="button" onClick={openAssistantWizard}>
                <Compass strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                <span>{isPersonalAssistant ? "个人引导" : "工作引导"}</span>
              </SettingsButton>
              <SettingsButton variant="secondary" type="button" onClick={openSettings}>
                {t("moriUi.moriAssistant.configure")}
                <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </SettingsButton>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className="codex-composer-wrap mori-composer-wrap"
          style={composerInputOverlaysStyle}
          onFocus={() => {
            editorFocused.current = true;
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) editorFocused.current = false;
          }}
        >
          {showSubtasksPanel && (
            <AssistantSubtasks
              key={`${activeAssistantId}:${sessionId ?? ""}:${activeSubtasksPresent ? "live" : "history"}`}
              tasks={subtasks}
              enabled={Boolean(snapshot?.settings.subtasksEnabled)}
              targetRunId={directed?.runId}
              defaultOpen={!activeSubtasksPresent}
              {...(!activeSubtasksPresent ? { onClose: () => setSubtaskHistoryOpen(false) } : {})}
              onTarget={(task) => {
                if (editingFollowUpId) {
                  setError("请先保存或取消正在编辑的排队消息。");
                  return;
                }
                setWorkerTarget({
                  assistantId: activeAssistantId,
                  threadId: task.threadId,
                  taskId: task.taskId,
                  runId: task.runId,
                  title: task.title,
                });
                requestAnimationFrame(() => editor.current?.focus());
              }}
              control={async (input) => {
                await desktopApi().moriAssistantSubtask(activeAssistantId, input);
                await refresh();
              }}
            />
          )}
          {directed && (
            <div className="ma-target" data-unavailable={targetUnavailable}>
              <Bot size={16} aria-hidden />
              <strong title={directed.title}>{targetUnavailable ? "暂停发送" : "发给分身"} · {directed.title}</strong>
              <small role="status" title={directed.taskId}>
                {targetUnavailable ? "当前无法插话，草稿已保留" : workerSending ? "发送中" : delivery ?? directedTask?.progress}
              </small>
              <SettingsButton onClick={() => {
                setWorkerTarget(undefined);
                requestAnimationFrame(() => editor.current?.focus());
              }}>{t("moriUi.assistant.back")}</SettingsButton>
            </div>
          )}
          <div className="composer-input-stack">
            {!directed && composerAgentSilenceVisible && !pendingInput && queuedFollowUps.length === 0 ? (
              <ComposerFloatingLoading />
            ) : null}
            {!directed && queuedFollowUps.length > 0 ? (
              <div ref={composerInputOverlaysRef} className="composer-input-overlays">
                <FollowUpQueuePanel
                  variant={floating ? "floating" : "default"}
                  followUps={queuedFollowUps}
                  editingFollowUpId={editingFollowUpId}
                  queuePaused={queuePaused}
                  threadActive={busy && !stopping}
                  pauseBusy={followUpPauseBusy}
                  cancelBusyId={followUpCancelBusyId}
                  escalateBusyId={followUpEscalateBusyId}
                  allowEscalate
                  onCancel={(followUp) => void cancelQueuedFollowUp(followUp)}
                  onEscalate={(followUp) => void escalateQueuedFollowUp(followUp)}
                  onEdit={startEditingFollowUp}
                  onReorder={(followUpIds) => void reorderQueuedFollowUps(followUpIds)}
                  onTogglePause={(paused) => void toggleFollowUpQueuePaused(paused)}
                />
              </div>
            ) : null}
            <ComposerSurface
              ref={composer}
              compact
              iconOnly={iconOnly}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes("Files")) event.preventDefault();
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.files.length) return;
                event.preventDefault();
                void addImages(Array.from(event.dataTransfer.files));
              }}
            >
              <div className="composer-primary">
                <ComposerAttachmentStrip
                  attachments={directed ? [] : attachments}
                  onRemove={removeImage}
                  removeDisabled={sending}
                />
                <ComposerSkillsInput
                  ref={editor}
                  key={directed?.runId ?? sessionId}
                  value={directed ? workerDraft : draft}
                  onChange={
                    directed
                      ? (text) => setWorkerDrafts((prev) => ({ ...prev, [directed.runId]: text }))
                      : changeDraft
                  }
                  skillsByName={EMPTY_MORI_SKILLS}
                  placeholder={
                    directed
                      ? targetUnavailable ? "暂时无法发送，草稿已保留" : "向 " + directed.title + " 追加文字要求"
                      : editingFollowUpId
                        ? t("thread.composer.editFollowUp")
                        : t("moriUi.moriAssistant.messageLabel")
                  }
                  disabled={!settings?.enabled || sessionBusy}
                  onPaste={(event) => {
                    const files = Array.from(event.clipboardData.files).filter((file) =>
                      file.type.startsWith("image/"),
                    );
                    if (!files.length) return;
                    event.preventDefault();
                    void addImages(files);
                  }}
                  onPasteImageFiles={(files) => void addImages(files)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (editingFollowUpId && event.key === "Escape") {
                      event.preventDefault();
                      cancelEditingFollowUp();
                      return;
                    }
                    if (shortcutMatches(event, "composer-newline")) {
                      event.preventDefault();
                      editor.current?.insertNewline();
                      return;
                    }
                    if (
                      !directed &&
                      busy &&
                      !editingFollowUpId &&
                      shortcutMatches(event, "composer-opposite")
                    ) {
                      event.preventDefault();
                      const opposite: FollowUpDeliveryMode =
                        followUpDeliveryMode === "queue" ? "steer" : "queue";
                      void send(opposite);
                      return;
                    }
                    if (shortcutMatches(event, "composer-send")) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                />
                <div className="composer-footer">
                  <div className="composer-footer-row composer-footer-config-row">
                    <button
                      type="button"
                      className="composer-plus-trigger"
                      onClick={() => imageInput.current?.click()}
                      disabled={
                        Boolean(directed) ||
                        !settings?.enabled ||
                        sending ||
                        sessionBusy ||
                        Boolean(editingFollowUpId)
                      }
                      title={t("composer.plus.image")}
                      aria-label={t("composer.plus.image")}
                    >
                      <ImagePlus size={18} strokeWidth={ICON_STROKE} aria-hidden />
                    </button>
                    <input
                      ref={imageInput}
                      className="composer-image-file-input"
                      type="file"
                      accept="image/*"
                      multiple
                      tabIndex={-1}
                      aria-hidden
                      onChange={(event) => {
                        void addImages(Array.from(event.target.files ?? []));
                        event.target.value = "";
                      }}
                    />
                    {showSubtaskHistoryTrigger ? (
                      <button
                        type="button"
                        className="composer-plus-trigger ma-history-trigger"
                        aria-pressed={subtaskHistoryOpen}
                        title={`${t("moriUi.assistant.background")} · ${subtasks.length} ${t("moriUi.assistant.records")}`}
                        aria-label={`${t("moriUi.assistant.background")} · ${subtasks.length} ${t("moriUi.assistant.records")}`}
                        onClick={() => setSubtaskHistoryOpen((open) => !open)}
                      >
                        <Users size={16} strokeWidth={ICON_STROKE} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  <div className="composer-footer-spacer" aria-hidden />
                  <div className="composer-footer-actions">
                    {directed ? (
                      <small className="ma-worker-model">
                        {directedTask ? [directedTask.profile ?? directedTask.agent, directedTask.model].filter(Boolean).join(" · ") : "轮次已结束"}
                      </small>
                    ) : floating ? (
                      <ComposerFloatingSettings>{mainModelPicker}</ComposerFloatingSettings>
                    ) : (
                      mainModelPicker
                    )}
                    <button
                      type="button"
                      className={composerActionClassName}
                      title={composerActionLabel}
                      aria-label={composerActionLabel}
                      disabled={composerActionDisabled}
                      onClick={() => {
                        if (composerActionMode === "stop") {
                          setStopping(true);
                          void perform(() => desktopApi().moriAssistantCancel(activeAssistantId)).finally(() =>
                            setStopping(false),
                          );
                          return;
                        }
                        void send();
                      }}
                    >
                      {composerActionBusy ? (
                        <LoaderCircle
                          className="spinning"
                          size={COMPOSER_SEND_ICON_PX}
                          strokeWidth={ICON_STROKE}
                          aria-hidden
                        />
                      ) : composerActionMode === "stop" ? (
                        <Square size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} aria-hidden />
                      ) : composerActionMode === "queue" && followUpDeliveryMode === "queue" ? (
                        <CornerDownRight size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} aria-hidden />
                      ) : (
                        <ArrowUp size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </ComposerSurface>
          </div>
        </div>
      )}
    </>
  );
  const query = historyQuery.trim().toLocaleLowerCase();
  const sessions = snapshot?.sessions.filter((item) => item.title.toLocaleLowerCase().includes(query));
  const currentSession = snapshot?.sessions.find((item) => item.threadId === sessionId);
  /* The standalone pet window reuses the maximized task panel's floating shell: same
   * header, Feed slot and Composer slot, only the geometry comes from CSS. */
  if (floating) {
    const floatingStatus =
      snapshot?.status === "waiting" || snapshot?.status === "error"
        ? "attention"
        : busy
          ? "running"
          : "ready";
    const modelSummary = harnessModel ?? (settings?.model
      ? [
          formatComposerModelName(settings.model),
          settings.modelSource === "chatgpt"
            ? activeAccountName
            : snapshot?.customProviders.find((provider) => provider.id === settings.providerId)?.name,
        ]
          .filter(Boolean)
          .join(" · ")
      : undefined);
    const floatingStatusText = stopping
      ? "正在停止…"
      : snapshot?.status === "waiting"
        ? pendingInput?.kind === "approval"
          ? "等待你确认操作"
          : pendingInput?.kind === "vault_save"
            ? t("moriUi.moriAssistant.vaultWaitingPrompt")
            : "等待你的回答"
        : busy
          ? "正在处理"
          : modelSummary;
    const collapseWindow = () =>
      void perform(async () => {
        await flushDraft();
        await desktopApi().moriAssistantFloating(false);
      });
    const expandInMain = () =>
      void perform(async () => {
        await flushDraft();
        await desktopApi().moriAssistantShowMain();
      });
    return (
      <div className="codex-main mori-panel mori-floating-window">
        {embeddedSettingsOpen || floatingFile ? (
          <div className="mori-embedded-settings">
            <div className="mori-embedded-settings-bar">
              <SettingsButton variant="ghost" type="button" onClick={() => {
                setFloatingFile(undefined);
                setEmbeddedSettingsOpen(false);
              }}>
                <ArrowLeft strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                {t("moriUi.moriAssistant.backToChat")}
              </SettingsButton>
              <button
                type="button"
                className="floating-conversation-action"
                onClick={collapseWindow}
                title={t("moriUi.moriAssistant.collapse")}
                aria-label={t("moriUi.moriAssistant.collapse")}
              >
                <Minus strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </button>
            </div>
            <div className="mori-embedded-settings-body">
              {floatingFile && workspacePath ? (
                <Suspense fallback={<span>{t("fileBrowser.loadingPreview")}</span>}>
                  <LazyFileViewer
                    workspacePath={workspacePath}
                    target={floatingFile}
                    onViewedFileChange={setFloatingFile}
                    readOnly
                  />
                </Suspense>
              ) : (
                <MoriAssistantSettingsPanel
                  assistantId={activeAssistantId}
                  onDone={() => setEmbeddedSettingsOpen(false)}
                />
              )}
            </div>
          </div>
        ) : (
          <FloatingConversationShell
            variant="window"
            active
            feedOpen
            shellProps={{ style: composerInputOverlaysStyle }}
            title={currentSession?.title ?? snapshot?.settings.name ?? "Mori"}
            leading={
              <span className="mori-mark is-compact">
                {!isPersonalAssistant
                  ? <WorkPortrait name={snapshot?.settings.name ?? activeAssistantProfile?.name ?? ""} avatar={snapshot?.settings.avatar} size={22} />
                  : <MoriAvatar
                  avatar={petAvatar(snapshot?.settings.avatar)}
                  size={22}
                  animated
                  mood={
                    snapshot?.status === "waiting"
                      ? "waiting"
                      : snapshot?.status === "error"
                        ? "error"
                        : busy
                          ? "thinking"
                          : "idle"
                  }
                />}
              </span>
            }
            status={floatingStatus}
            statusLabel={busy ? t("composer.floating.running") : ""}
            {...(floatingStatusText ? { statusText: floatingStatusText } : {})}
            minimizeLabel={t("moriUi.moriAssistant.collapse")}
            onMinimize={collapseWindow}
            headerActions={
              <div className="floating-conversation-actions">
                <button
                  ref={historyTriggerRef}
                  type="button"
                  className={`floating-conversation-action${historyOpen ? " is-selected" : ""}`}
                  title={t("moriUi.moriAssistant.history")}
                  aria-label={t("moriUi.moriAssistant.history")}
                  aria-expanded={historyOpen}
                  aria-controls="mori-floating-history"
                  onClick={() => {
                    setHistoryOpen((value) => !value);
                    setHistoryQuery("");
                  }}
                >
                  <History strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button
                  type="button"
                  className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.newChat")}
                  aria-label={t("moriUi.moriAssistant.newChat")}
                  disabled={!snapshot || sessionBusy || sending}
                  onClick={() => void switchSession()}
                >
                  <Plus strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button
                  type="button"
                  className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.assistantSettings")}
                  aria-label={t("moriUi.moriAssistant.assistantSettings")}
                  onClick={openSettings}
                >
                  <Settings strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button
                  type="button"
                  className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.expandMain")}
                  aria-label={t("moriUi.moriAssistant.expandMain")}
                  onClick={expandInMain}
                >
                  <Maximize2 strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
              </div>
            }
            composer={conversationComposer}
          >
            <div className="codex-feed-stack">{conversationFeedContent}</div>
          </FloatingConversationShell>
        )}
        {historyOpen && !embeddedSettingsOpen ? (
          <div className="mori-history" id="mori-floating-history" ref={historyRef}>
            <div className="mori-history-heading">
              <strong>{t("moriUi.moriAssistant.conversation")}</strong>
              <SettingsButton
                variant="ghost"
                type="button"
                aria-label={t("moriUi.moriAssistant.closeHistory")}
                onClick={() => {
                  setHistoryOpen(false);
                  historyTriggerRef.current?.focus();
                }}
              >
                <X strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </SettingsButton>
            </div>
            <label className="mori-history-search">
              <Search strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              <SettingsInput
                aria-label={t("moriUi.moriAssistant.searchHistory")}
                placeholder={t("moriUi.moriAssistant.searchPlaceholder")}
                value={historyQuery}
                onChange={(event) => setHistoryQuery(event.target.value)}
              />
            </label>
            <div className="mori-history-list">
              {sessions?.map((item) => (
                <SettingsButton
                  variant="ghost"
                  type="button"
                  key={item.threadId}
                  disabled={sessionBusy || sending}
                  title={item.title}
                  aria-current={item.threadId === sessionId ? "true" : undefined}
                  className={item.threadId === sessionId ? "is-selected" : ""}
                  onClick={() => void switchSession(item.threadId)}
                >
                  <span className="mori-history-item-copy">
                    <span className="mori-history-item-title">
                      {item.imPlatform === "feishu" ? (
                        <img
                          className="mori-session-platform-icon"
                          src="./platform-icons/feishu.png"
                          alt={moriOperatorUiText("飞书")}
                          width={14}
                          height={14}
                        />
                      ) : null}
                      <span className="mori-history-item-title-text">{item.title}</span>
                    </span>
                    <small>
                      {new Date(item.createdAt).toLocaleDateString("zh-CN", {
                        month: "short",
                        day: "numeric",
                      })}
                    </small>
                  </span>
                  {item.threadId === sessionId ? (
                    <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  ) : null}
                </SettingsButton>
              ))}
              {snapshot && !sessions?.length ? (
                <p>{t(query ? "moriUi.moriAssistant.noMatches" : "moriUi.moriAssistant.noHistory")}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <>
      {creatingWorkOpen && <NewWorkAssistant onClose={() => setCreatingWorkOpen(false)} onCreated={id => {
        setCreatingWorkOpen(false);
        void refreshRegistry().then(() => {
          onActiveAssistantChange?.(id);
          if (onOpenWizard) onOpenWizard();
          else onSettings?.();
        });
      }} />}
      {cardsTarget &&
        createPortal(
          <section className="mori-card-sessions" aria-label={t("moriUi.moriAssistant.conversation")}>
            <WorkspacePanelSection
              id="mori-assistants-switcher"
              title={moriOperatorUiText("助理身份")}
              summary={assistants.length || 1}
              defaultExpanded
              persistExpanded={false}
              maxBodyHeight={260}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {(assistants.length
                  ? assistants
                  : [
                      {
                        id: PERSONAL_ASSISTANT_ID,
                        kind: "personal" as const,
                        name: snapshot?.settings.name ?? "Mori",
                        roleTitle: "个人助理",
                        description: "",
                        enabled: Boolean(snapshot?.settings.enabled),
                        status: "idle" as const,
                        hasFeishuChannel: false,
                        createdAt: "",
                        updatedAt: "",
                      },
                    ]
                ).map((item) => {
                  const selected = item.id === activeAssistantId;
                  return (
                    <div
                      key={item.id}
                      style={{ display: "flex", alignItems: "center", gap: 4 }}
                    >
                      <button
                        type="button"
                        className="workspace-resource-row workspace-mori-card-action"
                        aria-current={selected ? "page" : undefined}
                        style={{ flex: 1, minWidth: 0 }}
                        onClick={() => void selectAssistant(item.id)}
                      >
                        {item.kind === "personal" ? (
                          <MoriAssistantAvatar size={22} />
                        ) : (
                          <WorkPortrait name={item.name} avatar={item.avatar} size={22} />
                        )}
                        <span className="workspace-resource-row-title" title={`${item.name} · ${item.roleTitle}`}>
                          {item.name}
                        </span>
                        <span className="mori-muted" style={{ fontSize: 11, flexShrink: 0 }}>
                          {item.kind === "personal" ? "个人" : item.roleTitle || "工作"}
                        </span>
                        {selected ? <Check size={ICON_SIZE.sm} aria-hidden /> : null}
                      </button>
                      {item.kind === "work" ? (
                        confirmDeleteAssistantId === item.id ? (
                          <SettingsButton
                            type="button"
                            variant="danger"
                            disabled={assistantActionBusy}
                            onClick={() => void handleDeleteWorkAssistant(item.id)}
                            style={{ paddingInline: 6, fontSize: 11 }}
                          >
                            {moriOperatorUiText("确认删")}
                          </SettingsButton>
                        ) : (
                          <button
                            type="button"
                            className="workspace-resource-row workspace-mori-card-action"
                            title={`删除工作助理「${item.name}」`}
                            aria-label={`删除工作助理 ${item.name}`}
                            style={{ width: 26, justifyContent: "center", paddingInline: 0, flexShrink: 0 }}
                            onClick={() => setConfirmDeleteAssistantId(item.id)}
                          >
                            <Trash2 size={12} strokeWidth={ICON_STROKE} aria-hidden />
                          </button>
                        )
                      ) : null}
                    </div>
                  );
                })}
                <button type="button" className="workspace-resource-row workspace-mori-card-action"
                  onClick={() => setCreatingWorkOpen(true)}>
                  <Plus size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                  <span>{moriOperatorUiText("新建工作助理")}</span>
                </button>
              </div>
            </WorkspacePanelSection>
            <button
              type="button"
              className="workspace-resource-row workspace-mori-card-action"
              disabled={!snapshot || sessionBusy || sending}
              onClick={() => void switchSession()}
            >
              <Plus size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
              {t("moriUi.moriAssistant.newChat")}
            </button>
            <button
              type="button"
              className="workspace-resource-row workspace-mori-card-action"
              onClick={openSettings}
            >
              <Settings size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
              {isPersonalAssistant ? "个人助理设置" : "当前工作伙伴设置"}
            </button>
            <button
              type="button"
              className="workspace-resource-row workspace-mori-card-action"
              onClick={() => (onOpenSettingsTab ? onOpenSettingsTab("work_tracker") : openSettings())}
            >
              <ListChecks size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
              <span>{moriOperatorUiText("跟进清单")}</span>
            </button>
            <button
              type="button"
              className="workspace-resource-row workspace-mori-card-action"
              onClick={() => (onOpenSettingsTab ? onOpenSettingsTab("knowledge") : openSettings())}
            >
              <BookOpen size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
              <span>{isPersonalAssistant ? moriOperatorUiText("知识库与记忆") : moriOperatorUiText("知识库")}</span>
            </button>
            {!isPersonalAssistant && (
              <button
                type="button"
                className="workspace-resource-row workspace-mori-card-action"
                aria-current={operatorConsoleOpen ? "page" : undefined}
                onClick={() => setWorkPage(operatorConsoleOpen ? "chat" : "inbox")}
              >
                <Activity size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
                {operatorConsoleOpen ? "返回助理对话" : <span>{moriOperatorUiText("消息与审批")}</span>}
              </button>
            )}
            <WorkspacePanelSection
              id="mori-conversation-history"
              title={t("moriUi.moriAssistant.history")}
              defaultExpanded={false}
              persistExpanded={false}
              maxBodyHeight={240}
            >
              {snapshot?.sessions.length ? (
                <label className="mori-history-search">
                  <Search size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                  <SettingsInput
                    aria-label={t("moriUi.moriAssistant.searchHistory")}
                    placeholder={t("moriUi.moriAssistant.searchPlaceholder")}
                    value={historyQuery}
                    onChange={(event) => setHistoryQuery(event.target.value)}
                  />
                </label>
              ) : null}
              <ul className="mori-card-history" aria-label={t("moriUi.moriAssistant.history")}>
                {sessions?.map((item) => (
                  <li key={item.threadId}>
                    <button
                      type="button"
                      className="workspace-resource-row workspace-mori-card-action"
                      title={item.title}
                      disabled={sessionBusy || sending}
                      aria-current={item.threadId === sessionId ? "page" : undefined}
                      onClick={() => void switchSession(item.threadId)}
                    >
                      {item.imPlatform === "feishu" ? (
                        <img
                          className="mori-session-platform-icon"
                          src="./platform-icons/feishu.png"
                          alt={moriOperatorUiText("飞书")}
                          width={14}
                          height={14}
                        />
                      ) : null}
                      <span className="workspace-resource-row-title">{item.title}</span>
                      {item.threadId === sessionId ? <Check size={ICON_SIZE.sm} aria-hidden /> : null}
                    </button>
                  </li>
                ))}
              </ul>
              {snapshot && !sessions?.length ? (
                <p className="mori-muted">
                  {t(query ? "moriUi.moriAssistant.noMatches" : "moriUi.moriAssistant.noHistory")}
                </p>
              ) : null}
            </WorkspacePanelSection>
            {snapshot?.tasks.length ? (
              <WorkspacePanelSection
                id="mori-work-tasks"
                title={t("moriUi.moriAssistant.tasks")}
                summary={snapshot.tasks.length}
                defaultExpanded
                persistExpanded={false}
                maxBodyHeight={240}
              >
                <ul className="mori-card-tasks" aria-label={t("moriUi.moriAssistant.tasksLabel")}>
                  {snapshot.tasks.slice(-8).map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        className="workspace-resource-row workspace-mori-card-action mori-card-task"
                        title={task.title}
                        onClick={() => void perform(() => desktopApi().moriAssistantOpenTask(task.id))}
                      >
                        <span className={`mori-task-dot is-${task.status}`} aria-hidden />
                        <span className="mori-card-task-copy">
                          <span className="workspace-resource-row-title">{task.title}</span>
                          <small className="mori-card-task-status">{taskStatus[task.status]}</small>
                        </span>
                        <ExternalLink size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </WorkspacePanelSection>
            ) : null}
          </section>,
          cardsTarget,
        )}
      <ConversationWorkspaceLayout
        layout={layout}
        className="mori-panel"
        label={t("moriUi.moriAssistant.chatLabel")}
        inert={browserFullscreen}
        topbar="solid"
        header={
          <header className="codex-main-topbar is-solid mori-panel-header">
            <span className="mori-mark">
              {!isPersonalAssistant ? <WorkPortrait name={snapshot?.settings.name ?? activeAssistantProfile?.name ?? ""} avatar={snapshot?.settings.avatar} size={28} /> :
              <MoriAvatar
                avatar={petAvatar(snapshot?.settings.avatar)}
                size={28}
                animated
                mood={
                  snapshot?.status === "waiting"
                    ? "waiting"
                    : snapshot?.status === "error"
                      ? "error"
                      : busy
                        ? "thinking"
                        : "idle"
                }
              />}
            </span>
            <div className="mori-heading">
              <strong title={currentSession?.title}>
                {activeAssistantProfile
                  ? `${activeAssistantProfile.name} · ${activeAssistantProfile.roleTitle}`
                  : (currentSession?.title ?? snapshot?.settings.name ?? "Mori")}
              </strong>
              {busy || stopping ? (
                <small role="status">
                  <span className="mori-presence is-busy" />
                  {stopping
                    ? "正在停止…"
                    : snapshot?.status === "waiting"
                      ? pendingInput?.kind === "approval"
                        ? "等待你确认操作"
                        : pendingInput?.kind === "vault_save"
                          ? t("moriUi.moriAssistant.vaultWaitingPrompt")
                          : "等待你的回答"
                      : "正在处理"}
                </small>
              ) : null}
            </div>
            <div className="codex-main-topbar-actions">
              {!isPersonalAssistant && (
                <nav className="mori-work-nav" aria-label={moriOperatorUiText("工作助理视图")}>
                  {(["home", "chat", "groups", "inbox"] as const).map(page => (
                    <button key={page} type="button" aria-current={page === workPage ? "page" : undefined}
                      onClick={() => setWorkPage(page)}>
                      {{ groups: "群聊", home: "主页", chat: "对话", inbox: "审批" }[page]}
                    </button>
                  ))}
                </nav>
              )}
              <div className="codex-main-topbar-action-group" data-group="workspace">
                {cardsControl}
              </div>
            </div>
          </header>
        }
      >
        {groupsOpen ? (
          <ConversationChatShell style={{maxWidth:"none"}}>
            <div className="codex-feed-stack">
              <FeishuRooms key={activeAssistantId} id={activeAssistantId} profiles={assistants}
                onChat={id => void switchSession(id)} onSetup={onOpenFeishuSettings ?? openSettings} />
            </div>
          </ConversationChatShell>
        ) : homeOpen ? (
          <ConversationChatShell style={{ maxWidth: "none" }}>
            <div className="codex-feed-stack">
              {snapshot ? (
                <WorkHomePanel key={activeAssistantId} id={activeAssistantId} assistant={snapshot}
                  refresh={refresh} inbox={() => setWorkPage("inbox")}
                  chat={id => id ? void switchSession(id) : setWorkPage("chat")} />
              ) : <p role="status">{error || "正在加载工作助理…"}</p>}
            </div>
          </ConversationChatShell>
        ) : operatorConsoleOpen ? (
          <ConversationChatShell style={{ maxWidth: "none", width: "100%", paddingInline: 0 }}>
            <div className="codex-feed-stack" style={{ height: "100%", minHeight: 0, width: "100%" }}>
              <MoriOperatorInspector
                key={activeAssistantId}
                mode="inbox"
                initialTab="approvals"
                assistantId={activeAssistantId}
                assistantKind="work"
                assistantSnapshot={snapshot}
                onRefreshAssistant={refresh}
                onOpenSettings={openSettings}
                onOpenWizard={openAssistantWizard}
                onOpenFeishuSettings={onOpenFeishuSettings ?? openSettings}
                onOpenModelProviders={onOpenModelProviders}
                settingsOpen={settingsOpen}
              />
            </div>
          </ConversationChatShell>
        ) : (
          <ConversationChatShell style={composerInputOverlaysStyle}>
            <div className="codex-feed-stack">{conversationFeedContent}</div>
            {conversationComposer}
          </ConversationChatShell>
        )}
      </ConversationWorkspaceLayout>
    </>
  );
}

/** Standalone conversation window (?mori=panel). The panel itself owns the
 * assistant snapshot, so this entry only keeps the window chrome in sync. */
function MoriAssistantPanelWindow() {
  useEffect(() => {
    /* Each BrowserWindow has its own localStorage copy: follow the main window's
     * theme choice and the OS preference without a second assistant snapshot. */
    const sync = () => {
      document.documentElement.dataset.theme = resolveAppTheme(readStoredAppTheme());
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === APP_THEME_STORAGE_KEY) sync();
    };
    window.addEventListener("storage", onStorage);
    const offSystemTheme = subscribeToSystemTheme(sync);
    return () => {
      window.removeEventListener("storage", onStorage);
      offSystemTheme();
    };
  }, []);
  return (
    <>
      <MoriAssistantPanel floating />
      <FileShareHost />
    </>
  );
}

export function MoriAssistantSurface({ mode }: { mode: "ball" | "panel" | "notice" }) {
  useEffect(() => {
    document.documentElement.dataset.moriSurface = mode;
    return () => {
      delete document.documentElement.dataset.moriSurface;
    };
  }, [mode]);
  if (mode === "panel") return <MoriAssistantPanelWindow />;
  return <MoriAssistantPetSurface mode={mode} />;
}

function MoriAssistantPetSurface({ mode }: { mode: "ball" | "notice" }) {
  const { t } = useTranslation();
  const { snapshot, error } = useAssistant();
  const [notice, setNotice] = useState<MoriAssistantNotice>();
  const [pet, setPet] = useState<MoriPetAsset | undefined>(DEFAULT_MORI_PET);
  const [petError, setPetError] = useState("");
  const [direction, setDirection] = useState<number | null>(null);
  const [petPaused, setPetPaused] = useState(false);
  const [dragAnimation, setDragAnimation] = useState<"drag-right" | "drag-left">();
  const [reaction, setReaction] = useState<MoriPetReaction>();
  const reactionRef = useRef<MoriPetReaction | undefined>(undefined);
  reactionRef.current = reaction;
  const [greeting, setGreeting] = useState(false);
  const reactionTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const greetingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stopDrag.current?.(), [mode]);
  const inputHitMap = useRef<MoriPetHitMap | undefined>(undefined);
  const bodyHitMap = useRef<MoriPetHitMap | undefined>(undefined);
  const pointerInBody = useRef(false);
  const pointerPosition = useRef<{ x: number; y: number } | undefined>(undefined);
  const updateHitMap = useCallback((map: MoriPetHitMap, bodyMap?: MoriPetHitMap) => {
    inputHitMap.current = map;
    bodyHitMap.current = bodyMap;
    void desktopApi()
      .moriAssistantPetHitMap(map)
      .catch((error) => setPetError(String(error)));
  }, []);
  useEffect(() => {
    if (mode !== "ball") return;
    const size = snapshot ? moriPetSize(snapshot.settings) : 64;
    if (pet && !petError) return;
    const alpha = new Uint8Array(size * size);
    if (petError) {
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++)
          if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= 12) alpha[y * size + x] = 255;
    }
    updateHitMap({ width: size, height: size, alpha });
  }, [mode, pet, petError, snapshot?.settings.petKey, snapshot?.settings.petSizes, updateHitMap]);
  useEffect(() => {
    if (mode !== "notice") return;
    const refresh = () => {
      void desktopApi().moriAssistantNotice().then(setNotice);
    };
    refresh();
    return desktopApi().onMoriAssistantChanged(refresh);
  }, [mode]);
  useEffect(() => {
    if (mode !== "ball") return;
    const offLook = desktopApi().onMoriPetLook(setDirection);
    const offPaused = desktopApi().onMoriPetPaused(setPetPaused);
    const offReaction = desktopApi().onMoriPetReaction((kind) => {
      for (const timer of reactionTimers.current) clearTimeout(timer);
      reactionTimers.current = [];
      if (kind === "completion") {
        setReaction("completion");
        reactionTimers.current.push(setTimeout(() => setReaction("completion-review"), 1100));
        reactionTimers.current.push(setTimeout(() => setReaction(undefined), 5000));
      } else if (kind === "failed") {
        setReaction("task-failed");
        reactionTimers.current.push(setTimeout(() => setReaction(undefined), 4000));
      } else {
        setReaction(kind);
        reactionTimers.current.push(setTimeout(() => setReaction(undefined), 12000));
      }
    });
    const offReactionClear = desktopApi().onMoriPetReactionClear((kind) => {
      const current = reactionRef.current;
      const shouldClear =
        (kind === "completion" && (current === "completion" || current === "completion-review")) ||
        (kind === "failed" && current === "task-failed") ||
        current === kind;
      if (!shouldClear) return;
      for (const timer of reactionTimers.current) clearTimeout(timer);
      reactionTimers.current = [];
      setReaction(undefined);
    });
    return () => {
      offLook();
      offPaused();
      offReaction();
      offReactionClear();
      for (const timer of reactionTimers.current) clearTimeout(timer);
      reactionTimers.current = [];
      if (greetingTimer.current) clearTimeout(greetingTimer.current);
    };
  }, [mode]);
  useEffect(() => {
    if (mode !== "ball") return;
    let active = true;
    const key = snapshot?.settings.petKey;
    inputHitMap.current = bodyHitMap.current = undefined;
    pointerInBody.current = false;
    pointerPosition.current = undefined;
    if (greetingTimer.current) clearTimeout(greetingTimer.current);
    greetingTimer.current = undefined;
    setGreeting(false);
    setPet(key ? undefined : DEFAULT_MORI_PET);
    setPetError("");
    if (key)
      void desktopApi()
        .moriPetAsset(key)
        .then((asset) => {
          if (active) setPet(asset);
        })
        .catch((error) => {
          if (active) setPetError(error instanceof Error ? error.message : String(error));
        });
    return () => {
      active = false;
    };
  }, [mode, snapshot?.settings.petKey]);
  if (mode === "notice")
    return notice ? (
      <div className="mori-notice">
        <button className="mori-notice-open" type="button" onClick={() => void desktopApi().moriAssistantOpenNotice(notice.id)}>
          <strong>{notice.title}{notice.pending > 0 && <small> +{notice.pending}</small>}</strong>
          <span className="mori-notice-body">{notice.body.replace(/\*\*|`/g, "")}</span>
        </button>
        <button className="mori-notice-close" type="button" aria-label={t("common.close")}
          onClick={() => void desktopApi().moriAssistantOpenNotice(notice.id, true)}>
          <X size={14} aria-hidden />
        </button>
      </div>
    ) : null;
  const status =
    snapshot?.status === "error"
      ? "error"
      : snapshot?.status === "waiting" || snapshot?.hasPendingTasks
        ? "waiting"
        : snapshot?.status === "running" || snapshot?.hasRunningTasks
          ? "running"
          : "idle";
  const actionState = moriPetActionState({
    status: petError ? "error" : status,
    version: pet?.version ?? 1,
    direction,
    drag: dragAnimation,
    greeting,
    reaction,
  });
  const action = moriPetAction(
    actionState,
    snapshot?.settings.petActions[snapshot.settings.petKey || "builtin:mori"] ?? {},
  );
  const indicator = petError || status === "error" ? "error" : status === "waiting" ? "waiting" : undefined;
  const statusLabel =
    indicator === "error"
      ? "Mori 遇到错误，点击查看"
      : indicator === "waiting"
        ? "Mori 有待处理事项，点击查看"
        : "与 Mori 对话";
  const pointerHits = (
    event: { clientX: number; clientY: number; currentTarget: HTMLButtonElement },
    map: MoriPetHitMap | undefined,
  ) => {
    if (!map) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return moriPetHitTest(
      map,
      ((event.clientX - bounds.left) * map.width) / bounds.width,
      ((event.clientY - bounds.top) * map.height) / bounds.height,
    );
  };
  const greetOnBodyEntry = (event: {
    pointerType: string;
    clientX: number;
    clientY: number;
    screenX: number;
    screenY: number;
    currentTarget: HTMLButtonElement;
  }) => {
    if (event.pointerType !== "mouse" || stopDrag.current) return;
    const previous = pointerPosition.current;
    pointerPosition.current = { x: event.screenX, y: event.screenY };
    if (previous?.x === event.screenX && previous.y === event.screenY) return;
    const inside = pointerHits(event, bodyHitMap.current);
    const entered = inside && !pointerInBody.current;
    pointerInBody.current = inside;
    // Native input toggles and animation frames can generate boundary events.
    // A greeting starts only on a body hit and cannot restart its own timer.
    if (!entered || greetingTimer.current) return;
    setGreeting(true);
    greetingTimer.current = setTimeout(() => {
      greetingTimer.current = undefined;
      setGreeting(false);
    }, 700);
  };
  return (
    <button
      type="button"
      className={`mori-ball is-${status}`}
      title={petError || error || snapshot?.error || statusLabel}
      aria-label={petError ? `宠物加载失败：${petError}` : `${statusLabel}，打开或收起助手`}
      onPointerEnter={greetOnBodyEntry}
      onPointerLeave={(event) => {
        pointerInBody.current = false;
        pointerPosition.current = { x: event.screenX, y: event.screenY };
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || !pointerHits(event, inputHitMap.current)) return;
        stopDrag.current?.();
        let { screenX, screenY } = event;
        let moved = false;
        stopDrag.current = startPointerDragSession({
          handle: event.currentTarget,
          pointerId: event.pointerId,
          onMove: (point) => {
            const dx = point.screenX - screenX;
            const dy = point.screenY - screenY;
            if (Math.abs(dx) + Math.abs(dy) <= 3) return;
            moved = true;
            screenX = point.screenX;
            screenY = point.screenY;
            if (dx !== 0) setDragAnimation(dx > 0 ? "drag-right" : "drag-left");
            void desktopApi()
              .moriAssistantMoveBall(dx, dy)
              .catch((error) => setPetError(String(error)));
          },
          onEnd: (release) => {
            stopDrag.current = undefined;
            setDragAnimation(undefined);
            void desktopApi()
              .moriAssistantPetDragging(false)
              .catch((error) => setPetError(String(error)));
            if (release && !moved)
              void desktopApi()
                .moriAssistantToggleFloating()
                .catch((error) => setPetError(String(error)));
          },
        });
        void desktopApi()
          .moriAssistantPetDragging(true)
          .catch((error) => setPetError(String(error)));
      }}
      onPointerMove={greetOnBodyEntry}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          void desktopApi()
            .moriAssistantToggleFloating()
            .catch((error) => setPetError(String(error)));
        }
      }}
    >
      {pet && !petError ? (
        <MoriPetSprite
          pet={pet}
          animation={action === "look" ? "idle" : action}
          direction={action === "look" ? direction : null}
          paused={petPaused}
          size={snapshot ? moriPetSize(snapshot.settings) : 64}
          onError={setPetError}
          indicator={indicator}
          onHitMap={updateHitMap}
        />
      ) : null}
      {petError ? (
        <span className="mori-pet-load-error" aria-hidden="true">
          !
        </span>
      ) : null}
    </button>
  );
}
