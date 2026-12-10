import {
  ArrowDown,
  ArrowLeft,
  Bot,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ExternalLink,
  FolderOpen,
  Globe,
  History,
  ImagePlus,
  KeyRound,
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
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { MORI_BROWSER_SCOPE_ID } from "../shared/browser";
import type { BrowserSelection } from "../shared/browser-selection";
import type { FollowUpDeliveryMode, ThreadPendingFollowUp } from "../shared/ipc";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  EGO_LITE_GUIDE_URL,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
  type MoriMcpApprovalMode,
  moriPetSize,
} from "../shared/mori-assistant";
import { type MoriPetAsset, type MoriPetHitMap, type MoriPetList, moriPetHitTest } from "../shared/mori-pet";
import { type MoriPetReaction, moriPetAction, moriPetActionState } from "../shared/mori-pet-actions";
import { BROWSER_SELECTION_INSERT_EVENT, MORI_BROWSER_ATTACH_EVENT } from "./browser-selection-events";
import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";
import { ComposerFloatingLoading } from "./ComposerFloatingLoading";
import { ComposerFloatingSettings } from "./ComposerFloatingSettings";
import { useComposerIconOnlyToolbar } from "./ComposerHoverTooltip";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import { formatComposerModelName } from "./ComposerModelLabel";
import { ComposerSkillsInput, type ComposerSkillsInputHandle } from "./ComposerSkillsInput";
import { ComposerSurface } from "./ComposerSurface";
import {
  ConversationChatShell,
  ConversationWorkspaceLayout,
  type ConversationWorkspaceLayoutOptions,
} from "./ConversationWorkspaceLayout";
import { CustomCombobox } from "./components/CustomCombobox";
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
import { FloatingConversationShell } from "./FloatingConversation";
import { FollowUpQueuePanel } from "./FollowUpQueuePanel";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { shortcutMatches, useKeyboardShortcuts } from "./keyboard-shortcuts";
import { LazyActivityLogView, LazyOpenAIAccountsPanel } from "./lazy-app-panels";
import { MoriAvatar } from "./MoriAvatar";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { type FeishuSettingsHandle, MoriOperatorFeishuSettings } from "./MoriOperatorFeishuSettings";
import { MoriOperatorInspector } from "./MoriOperatorInspector";
import { MoriPetSettings } from "./MoriPetSettings";
import { MoriPetSprite } from "./MoriPetSprite";
import { MoriScheduledCards } from "./MoriScheduledCards";
import { MoriSkillsSettings } from "./MoriSkillsSettings";
import { MoriVaultSavePromptCard, MoriVaultSettings } from "./MoriVaultSettings";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
import { startPointerDragSession } from "./pointer-drag-session";
import { APP_THEME_STORAGE_KEY, readStoredAppTheme, resolveAppTheme, subscribeToSystemTheme } from "./theme";
import {
  readStoredThinkingDisplayPreferences,
  THINKING_DISPLAY_CHANGE_EVENT,
  THINKING_DISPLAY_STORAGE_KEY,
  type ThinkingDisplayMode,
} from "./thinking-display-preferences";
import { WorkspacePanelSection } from "./WorkspaceFloatingCards";
import "./mori-assistant.css";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

function useAssistant(includeFeed = false) {
  const [snapshot, setSnapshot] = useState<MoriAssistantSnapshot>();
  const [error, setError] = useState("");
  const loading = useRef(false);
  const requested = useRef(false);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    requested.current = true;
    if (loading.current) return;
    loading.current = true;
    try {
      while (requested.current && alive.current) {
        requested.current = false;
        const next = await desktopApi().moriAssistantSnapshot(undefined, includeFeed);
        if (alive.current) {
          setSnapshot(next);
          setError("");
        }
      }
    } catch (error) {
      if (alive.current) setError(error instanceof Error ? error.message : String(error));
    } finally {
      loading.current = false;
    }
  }, [includeFeed]);
  useEffect(() => {
    alive.current = true;
    void refresh();
    const off = desktopApi().onMoriAssistantChanged(() => {
      void refresh();
    });
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      alive.current = false;
      off();
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  return { snapshot, error, setError, refresh };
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
          value={settings.avatar}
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
  | "wechat"
  | "feishu";

export function MoriAssistantSettingsPanel({
  onDone,
  onOpenComputerUse,
  onOpenMcp,
  initialTab,
  tabRequestNonce,
}: {
  onDone?: (() => void) | undefined;
  onOpenComputerUse?: (() => void) | undefined;
  onOpenMcp?: (() => void) | undefined;
  initialTab?: MoriAssistantSettingsTab | undefined;
  tabRequestNonce?: number | undefined;
}) {
  const { t } = useTranslation();
  const { conflicts: shortcutConflicts } = useKeyboardShortcuts();
  const { snapshot, error, setError, refresh } = useAssistant();
  const [settings, setSettings] = useState<MoriAssistantSettings>();
  const [tab, setTab] = useState<MoriAssistantSettingsTab>(initialTab ?? "conversation");
  const [operatorFeishuActivated, setOperatorFeishuActivated] = useState(false);
  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab, tabRequestNonce]);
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
    let active = true;
    const syncOperatorActivation = () => {
      if (typeof window.eco?.moriOperatorSnapshot !== "function") return;
      void window.eco
        .moriOperatorSnapshot()
        .then((opSnap) => {
          if (!active) return;
          const enabled = Boolean(
            opSnap.activation?.enabled && opSnap.activation.enabledPlatforms.includes("feishu"),
          );
          setOperatorFeishuActivated(enabled);
          if (!enabled) {
            setTab((curr) => (curr === "feishu" ? "conversation" : curr));
          }
        })
        .catch(() => undefined);
    };
    syncOperatorActivation();
    const off = window.eco?.onMoriOperatorChanged?.(syncOperatorActivation);
    return () => {
      active = false;
      off?.();
    };
  }, []);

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
  const persist = async () => {
    if (!settings) throw new Error("助手设置尚未就绪。");
    const next = await desktopApi().moriAssistantSaveSettings(settings);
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
  const custom = settings.modelSource === "custom";
  const selectedProvider = snapshot.customProviders.find((provider) => provider.id === settings.providerId);
  const missingAccount = settings.enabled && !custom && !settings.accountIds.length;
  const unavailableAccountIds = settings.accountIds.filter(
    (id) => !snapshot.accounts.some((account) => account.id === id),
  );
  const missingProvider = custom && !selectedProvider;
  const invalid =
    missingAccount ||
    (settings.enabled && !custom && unavailableAccountIds.length > 0) ||
    (settings.enabled && missingProvider) ||
    !settings.model.trim() ||
    !settings.name.trim();
  const modelChoices = custom ? (selectedProvider?.models ?? []) : snapshot.models;
  const locked = busy || running;
  const isFeishuTab = tab === "feishu";
  const anyUnsaved = dirty || (isFeishuTab && feishuForm.canSave);
  // On the Feishu tab the save bar owns that form too, so its own validity rules apply there.
  // Assistant settings still must not be persisted while invalid, even from this tab.
  const saveDisabled = isFeishuTab
    ? locked || feishuForm.saving || !anyUnsaved || (dirty && invalid)
    : locked || invalid || !dirty;
  const tabs = [
    { id: "conversation", label: "对话", icon: Sparkles },
    { id: "desktop", label: "桌面", icon: Monitor },
    { id: "appearance", label: t("moriUi.moriAssistant.appearanceTab"), icon: Palette },
    { id: "preferences", label: t("moriUi.moriAssistant.preferencesTab"), icon: SlidersHorizontal },
    { id: "mcp", label: "MCP", icon: Settings },
    { id: "skills", label: "Skills", icon: BookOpen },
    { id: "vault", label: t("moriUi.moriAssistant.vaultTab"), icon: KeyRound },
    { id: "browser", label: t("settings.browser"), icon: Globe },
    { id: "wechat", label: "微信", icon: MessageCircle },
    ...(operatorFeishuActivated ? ([{ id: "feishu", label: "飞书", icon: Send }] as const) : []),
  ] as const;
  return (
    <SettingsPage
      className="mori-settings"
      title="Mori"
      description={t("moriUi.moriAssistant.intro")}
      actions={
        <label className="mori-toggle mori-header-enable" title={t("moriUi.moriAssistant.configureHint")}>
          <span>{t("moriUi.moriAssistant.enable")}</span>
          <Switch
            checked={settings.enabled}
            disabled={locked}
            onCheckedChange={(checked) => patch("enabled", checked)}
            aria-label={t("moriUi.moriAssistant.enable")}
          />
        </label>
      }
    >
      <div className="mori-settings-layout">
        <nav
          ref={settingsTabsRef}
          className="mori-settings-tabs"
          aria-label={t("moriUi.moriAssistant.settingsCategories")}
        >
          {tabs.map(({ id, label, icon: Icon }) => (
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
            </button>
          ))}
        </nav>
        <div className="mori-settings-pane">
          <div ref={settingsPaneScrollRef} className="mori-settings-pane-scroll">
            {running ? (
              <p className="mori-notice" role="status">
                {t("moriUi.moriAssistant.busySettings")}
              </p>
            ) : null}
            <fieldset disabled={locked}>
              {tab === "conversation" ? (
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
              ) : null}
              {tab === "appearance" ? <MoriAppearanceSettings settings={settings} onPatch={patch} /> : null}
              {tab === "preferences" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={<>{t("moriUi.moriAssistant.preferences")}</>}
                >
                  <div className="mori-settings-grid">
                    <label>
                      {t("moriUi.moriAssistant.model")}
                      <CustomCombobox
                        inputClassName="settings-ui-input"
                        value={settings.model}
                        aria-invalid={!settings.model.trim()}
                        onChange={(nextValue) => patch("model", nextValue)}
                        options={[
                          ...modelChoices.map((item) => ({
                            value: item.id,
                            label: item.label || item.id,
                          })),
                          ...(!custom && !modelChoices.length
                            ? [{ value: DEFAULT_MORI_ASSISTANT_SETTINGS.model }]
                            : []),
                        ]}
                      />
                      <small>
                        {custom ? "可选择或填写服务商支持的模型 ID" : "可选择或填写账号支持的模型"}
                      </small>
                    </label>
                    <label>
                      {t("moriUi.moriAssistant.reasoning")}
                      <SettingsSelect
                        value={settings.reasoningEffort}
                        onChange={(event) =>
                          patch(
                            "reasoningEffort",
                            event.target.value as MoriAssistantSettings["reasoningEffort"],
                          )
                        }
                      >
                        <option value="off">{t("settings.models.effort.off")}</option>
                        <option value="low">{t("moriUi.moriAssistant.reasoningLow")}</option>
                        <option value="medium">{t("moriUi.moriAssistant.reasoningMedium")}</option>
                        <option value="high">{t("moriUi.moriAssistant.reasoningHigh")}</option>
                        <option value="xhigh">{t("settings.models.effort.xhigh")}</option>
                        <option value="max">{t("settings.models.effort.max")}</option>
                      </SettingsSelect>
                    </label>
                  </div>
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
                  <details className="mori-personality">
                    <summary>
                      {t("moriUi.moriAssistant.nameAndInstructions")}
                      <ChevronDown size={14} />
                    </summary>
                    <div>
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
                      description={t("moriUi.moriAssistant.builtInBrowserHint")}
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
                writeApprovalMode={settings.vaultWriteApprovalMode}
                writeApprovalDisabled={locked}
                onWriteApprovalModeChange={(mode) => patch("vaultWriteApprovalMode", mode)}
              />
            ) : null}
            {tab === "feishu" ? (
              <MoriOperatorFeishuSettings
                ref={feishuSettingsRef}
                disabled={busy}
                onStateChange={handleFeishuStateChange}
              />
            ) : null}
          </div>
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
        </div>
      </div>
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
  floating = false,
  layout = FLOATING_WINDOW_LAYOUT,
  cardsTarget = null,
  onSettings,
  onOpenFeishuSettings,
  onOpenModelProviders,
  settingsOpen = false,
  cardsControl = null,
  browserFullscreen = false,
  onBrowserEnabledChange,
}: {
  floating?: boolean;
  layout?: ConversationWorkspaceLayoutOptions;
  cardsTarget?: HTMLElement | null;
  onSettings?: () => void;
  onOpenFeishuSettings?: () => void;
  onOpenModelProviders?: () => void;
  settingsOpen?: boolean;
  cardsControl?: ReactNode;
  browserFullscreen?: boolean;
  onBrowserEnabledChange?: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  useKeyboardShortcuts();
  const { snapshot, error, setError, refresh } = useAssistant(true);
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
  const [operatorConsoleOpen, setOperatorConsoleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const editor = useRef<ComposerSkillsInputHandle>(null);
  const composer = useRef<HTMLDivElement>(null);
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
  useEffect(() => {
    if (operatorConsoleOpen || embeddedSettingsOpen) {
      setFeedDetached(false);
    }
  }, [operatorConsoleOpen, embeddedSettingsOpen, setFeedDetached]);
  useEffect(() => {
    if (latestMessageBody !== undefined && followEnd.current && !feedEndAnchored.current)
      end.current?.scrollIntoView({ block: "end" });
  }, [latestMessageBody]);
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
      if (draftDirty.current) void desktopApi().moriAssistantSetDraft(latestDraft.current);
    };
  }, []);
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
        .moriAssistantSetDraft(text)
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
  useEffect(() => {
    const onAttach = (event: Event) => attachBrowser((event as CustomEvent<string>).detail);
    const onSelection = (event: Event) => {
      const selection = (event as CustomEvent<BrowserSelection>).detail;
      if (selection.scopeId === MORI_BROWSER_SCOPE_ID)
        attachBrowser(selection.browserId, selection.text || selection.name);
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
      await desktopApi().moriAssistantFollowUpEdit(id, nextPrompt);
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
      await perform(() => desktopApi().moriAssistantFollowUpCancel(followUp.id));
    } finally {
      setFollowUpCancelBusyId(undefined);
    }
  };
  const escalateQueuedFollowUp = async (followUp: ThreadPendingFollowUp) => {
    setFollowUpEscalateBusyId(followUp.id);
    try {
      await perform(() => desktopApi().moriAssistantFollowUpEscalate(followUp.id));
    } finally {
      setFollowUpEscalateBusyId(undefined);
    }
  };
  const reorderQueuedFollowUps = async (followUpIds: string[]) => {
    await perform(() => desktopApi().moriAssistantFollowUpReorder(followUpIds));
  };
  const toggleFollowUpQueuePaused = async (paused: boolean) => {
    setFollowUpPauseBusy(true);
    try {
      await perform(() => desktopApi().moriAssistantFollowUpPause(paused));
    } finally {
      setFollowUpPauseBusy(false);
    }
  };
  const send = async (deliveryOverride?: FollowUpDeliveryMode) => {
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
      await desktopApi().moriAssistantSend(text, crypto.randomUUID(), images, deliveryMode);
      clearAttachments();
      if (latestDraft.current === text) {
        setDraft("");
        latestDraft.current = "";
        draftDirty.current = false;
        await desktopApi().moriAssistantSetDraft("");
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
      await desktopApi().moriAssistantSetDraft(latestDraft.current);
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
      const page = await desktopApi().moriAssistantSnapshot(cursor, true);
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
    if (sessionBusy || sending) return;
    attachmentRevision.current += 1;
    setSessionBusy(true);
    await perform(async () => {
      await flushDraft();
      if (id) {
        await desktopApi().moriAssistantSelectSession(id);
      } else {
        await desktopApi().moriAssistantNewSession();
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
      const next = await desktopApi().moriAssistantSaveSettings({ ...configRef.current, ...patch });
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
  const model = settings
    ? {
        providerId: settings.modelSource === "chatgpt" ? "openai" : settings.providerId,
        modelId: settings.model,
        ...(activeAccountId ? { accountId: activeAccountId } : {}),
        thinkingEffort: settings.reasoningEffort,
      }
    : undefined;
  const allowedCustomProviderIds = useMemo(
    () => new Set(snapshot?.customProviders.map((provider) => provider.id) ?? []),
    [snapshot?.customProviders],
  );
  const conversationFeedContent = (
    <div className="activity-feed">
      <div className="activity-messages-shell">
        <div className="activity-messages mori-messages" ref={setFeedRef} tabIndex={0}>
          <div className="activity-feed-content">
            {!snapshot && !error ? <p role="status">{t("moriUi.moriAssistant.loading")}</p> : null}
            {snapshot && !snapshot.settings.enabled && !hasFeedContent ? (
              <div className="mori-empty">
                <span className="mori-mark large">
                  <MoriAvatar avatar={snapshot.settings.avatar} size={60} animated />
                </span>
                <h2>{t("moriUi.moriAssistant.greeting")}</h2>
                <p>{t("moriUi.moriAssistant.greetingHint")}</p>
                <div className="mori-onboarding">
                  <span>
                    <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                    {t("moriUi.moriAssistant.chooseChatgpt")}
                  </span>
                  <span>
                    <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                    {t("moriUi.moriAssistant.configureModel")}
                  </span>
                </div>
                <SettingsButton variant="primary" type="button" onClick={openSettings}>
                  {t("moriUi.moriAssistant.configure")}
                </SettingsButton>
              </div>
            ) : null}
            {snapshot?.settings.enabled && !hasFeedContent ? (
              <div className="mori-empty">
                <span className="mori-mark large">
                  <MoriAvatar avatar={snapshot.settings.avatar} size={60} animated />
                </span>
                <h2>{t("moriUi.moriAssistant.todayPrompt")}</h2>
                <p>{t("moriUi.moriAssistant.todayHint")}</p>
                <div className="mori-starters">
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
                schedules={snapshot.schedules}
                occurrences={snapshot.scheduledOccurrences}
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
                <LazyActivityLogView
                  key={sessionId}
                  conversationV2={conversationFeed}
                  userMessageLabels={messageLabels}
                  userMessageImMeta={snapshot?.imMessageMetaByMessage}
                  thinkingDisplayMode={thinkingDisplayMode}
                  feedUserDetached={awayFromEnd || !followEnd.current}
                  onComposerAgentSilenceChange={setComposerAgentSilenceVisible}
                  onFeedEndAnchorChange={handleFeedEndAnchorChange}
                />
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
  const mainModelPicker = (
    <ComposerMainModelPicker
      anchorRef={composer}
      compactLabel
      includeOAuth={false}
      allowedCustomProviderIds={allowedCustomProviderIds}
      coreKind="codex"
      panelZIndex={floating ? 10001 : undefined}
      showTooltip={!floating}
      model={model}
      disabled={busy || configSaving || !settings?.enabled}
      onSelect={(choice) => {
        const currentAccountIds = configRef.current?.accountIds ?? [];
        const nextAccountIds =
          choice.providerId === "openai" && choice.accountId
            ? [choice.accountId, ...currentAccountIds.filter((id) => id !== choice.accountId)]
            : currentAccountIds;
        return updateConfig({
          model: choice.modelId,
          modelSource: choice.providerId === "openai" ? "chatgpt" : "custom",
          providerId: choice.providerId === "openai" ? "" : choice.providerId,
          ...(choice.providerId === "openai" && choice.accountId ? { accountIds: nextAccountIds } : {}),
          ...(choice.thinkingEffort ? { reasoningEffort: choice.thinkingEffort } : {}),
        });
      }}
    />
  );
  const hasComposerContent = Boolean(draft.trim() || attachments.length);
  const composerActionMode = editingFollowUpId
    ? "save-follow-up"
    : busy
      ? hasComposerContent
        ? "queue"
        : "stop"
      : "send";
  const composerActionBusy = composerActionMode === "stop" ? stopping : sending;
  const composerActionDisabled =
    composerActionMode === "stop"
      ? stopping
      : composerActionMode === "save-follow-up"
        ? !draft.trim() || sending
        : !hasComposerContent || sending || sessionBusy || !settings?.enabled;
  const composerActionLabel =
    composerActionMode === "stop"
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
                await perform(() => desktopApi().moriAssistantVaultSaveRespond(payload));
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
                await desktopApi().moriAssistantRespond(pendingInput.id, answer);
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
                        desktopApi().moriAssistantRespond(pendingInput.id, decision),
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
          <span>{t("moriUi.moriAssistant.configureToChat")}</span>
          {hasFeedContent ? (
            <SettingsButton variant="primary" type="button" onClick={openSettings}>
              {t("moriUi.moriAssistant.configure")}
              <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
            </SettingsButton>
          ) : null}
        </div>
      ) : (
        <div
          className="codex-composer-wrap mori-composer-wrap"
          onFocus={() => {
            editorFocused.current = true;
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) editorFocused.current = false;
          }}
        >
          <div className="composer-input-stack">
            {composerAgentSilenceVisible && !pendingInput && queuedFollowUps.length === 0 ? (
              <ComposerFloatingLoading />
            ) : null}
            {queuedFollowUps.length > 0 ? (
              <div className="composer-input-overlays">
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
                  attachments={attachments}
                  onRemove={removeImage}
                  removeDisabled={sending}
                />
                <ComposerSkillsInput
                  ref={editor}
                  key={sessionId}
                  value={draft}
                  onChange={changeDraft}
                  skillsByName={EMPTY_MORI_SKILLS}
                  placeholder={
                    editingFollowUpId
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
                    if (busy && !editingFollowUpId && shortcutMatches(event, "composer-opposite")) {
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
                      disabled={!settings?.enabled || sending || sessionBusy || Boolean(editingFollowUpId)}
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
                  </div>
                  <div className="composer-footer-spacer" aria-hidden />
                  <div className="composer-footer-actions">
                    {floating ? (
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
                          void perform(() => desktopApi().moriAssistantCancel()).finally(() =>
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
    const modelSummary = settings?.model
      ? [
          formatComposerModelName(settings.model),
          settings.modelSource === "chatgpt"
            ? activeAccountName
            : snapshot?.customProviders.find((provider) => provider.id === settings.providerId)?.name,
        ]
          .filter(Boolean)
          .join(" · ")
      : undefined;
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
        {embeddedSettingsOpen ? (
          <div className="mori-embedded-settings">
            <div className="mori-embedded-settings-bar">
              <SettingsButton variant="ghost" type="button" onClick={() => setEmbeddedSettingsOpen(false)}>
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
              <MoriAssistantSettingsPanel onDone={() => setEmbeddedSettingsOpen(false)} />
            </div>
          </div>
        ) : (
          <FloatingConversationShell
            variant="window"
            active
            feedOpen
            title={currentSession?.title ?? snapshot?.settings.name ?? "Mori"}
            leading={
              <span className="mori-mark is-compact">
                <MoriAvatar
                  avatar={snapshot?.settings.avatar}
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
                />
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
                  <span>
                    {item.title}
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
      {cardsTarget &&
        createPortal(
          <section className="mori-card-sessions" aria-label={t("moriUi.moriAssistant.conversation")}>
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
              {t("moriUi.moriAssistant.assistantSettings")}
            </button>
            <button
              type="button"
              className="workspace-resource-row workspace-mori-card-action"
              aria-current={operatorConsoleOpen ? "page" : undefined}
              onClick={() => setOperatorConsoleOpen((open) => !open)}
            >
              <Bot size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
              {operatorConsoleOpen ? (
                "返回 Mori 对话"
              ) : (
                <>
                  <span>工作伙伴</span>
                  <span className="workspace-mori-beta">Beta</span>
                </>
              )}
            </button>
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
              <MoriAvatar
                avatar={snapshot?.settings.avatar}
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
              />
            </span>
            <div className="mori-heading">
              <strong title={currentSession?.title}>
                {currentSession?.title ?? snapshot?.settings.name ?? "Mori"}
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
              <div className="codex-main-topbar-action-group" data-group="workspace">
                <SettingsButton
                  variant={operatorConsoleOpen ? "primary" : "ghost"}
                  type="button"
                  onClick={() => setOperatorConsoleOpen((open) => !open)}
                >
                  <Bot size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                  <span>{operatorConsoleOpen ? "返回对话" : "工作伙伴"}</span>
                </SettingsButton>
                {cardsControl}
              </div>
            </div>
          </header>
        }
      >
        {operatorConsoleOpen ? (
          <ConversationChatShell style={{ maxWidth: "none", width: "100%", paddingInline: 0 }}>
            <div className="codex-feed-stack" style={{ height: "100%", minHeight: 0, width: "100%" }}>
              <MoriOperatorInspector
                assistantSnapshot={snapshot}
                onRefreshAssistant={refresh}
                onOpenFeishuSettings={onOpenFeishuSettings ?? openSettings}
                onOpenModelProviders={onOpenModelProviders}
                settingsOpen={settingsOpen}
              />
            </div>
          </ConversationChatShell>
        ) : (
          <ConversationChatShell>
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
  return <MoriAssistantPanel floating />;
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
  const [notice, setNotice] = useState<{ title: string; body: string; threadId: string }>();
  const [pet, setPet] = useState<MoriPetAsset | undefined>(DEFAULT_MORI_PET);
  const [petError, setPetError] = useState("");
  const [direction, setDirection] = useState<number | null>(null);
  const [petPaused, setPetPaused] = useState(false);
  const [dragAnimation, setDragAnimation] = useState<"drag-right" | "drag-left">();
  const [reaction, setReaction] = useState<MoriPetReaction>();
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
    return () => {
      offLook();
      offPaused();
      offReaction();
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
      <button
        className="mori-notice"
        type="button"
        onClick={() => void desktopApi().moriAssistantOpenNotice()}
      >
        <span className="mori-notice-label">{t("moriUi.moriAssistant.newActivity")}</span>
        <strong>{notice.title}</strong>
        <span className="mori-notice-body">{notice.body}</span>
      </button>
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
