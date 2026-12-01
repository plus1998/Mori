import { ConversationChatShell, ConversationWorkspaceLayout, type ConversationWorkspaceLayoutOptions } from "./ConversationWorkspaceLayout";
import { WorkspacePanelSection } from "./WorkspaceFloatingCards";
import { createPortal } from "react-dom";
import { startPointerDragSession } from "./pointer-drag-session";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  History,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  MessageCircle,
  Minus,
  Monitor,
  Plus,
  Search,
  Settings,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
  type MoriMcpApprovalMode,
  moriPetSize,
} from "../shared/mori-assistant";
import {
  type MoriPetAsset,
  type MoriPetHitMap,
  moriPetHitTest,
} from "../shared/mori-pet";
import type { SkillInfo } from "../shared/skills";
import { moriPetAction, moriPetActionState, type MoriPetReaction } from "../shared/mori-pet-actions";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { shortcutMatches, useKeyboardShortcuts } from "./keyboard-shortcuts";
import { LazyActivityLogView, LazyOpenAIAccountsPanel } from "./lazy-app-panels";
import { ComposerSurface } from "./ComposerSurface";
import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import { ComposerSkillsInput, type ComposerSkillsInputHandle } from "./ComposerSkillsInput";
import { ComposerFloatingSettings } from "./ComposerFloatingSettings";
import { FloatingConversationShell } from "./FloatingConversation";
import {
  APP_THEME_STORAGE_KEY,
  readStoredAppTheme,
  resolveAppTheme,
  subscribeToSystemTheme,
} from "./theme";
import { useComposerIconOnlyToolbar } from "./ComposerHoverTooltip";
import { COMPOSER_MAX_IMAGES, readImageFileAsAttachment, revokeComposerAttachmentPreviews, toPromptImageAttachments, type ComposerImageAttachment } from "./composer-attachments";
import { installConversationV2Bootstrap, type ConversationV2RendererState } from "./conversation-v2-renderer-state";
import { MORI_BROWSER_ATTACH_EVENT, BROWSER_SELECTION_INSERT_EVENT } from "./browser-selection-events";
import { MORI_BROWSER_SCOPE_ID } from "../shared/browser";
import type { BrowserSelection } from "../shared/browser-selection";

import { MoriAvatar } from "./MoriAvatar";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { MoriPetSettings } from "./MoriPetSettings";
import { MoriPetSprite } from "./MoriPetSprite";
import { MoriScheduledCards } from "./MoriScheduledCards";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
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

function MoriSkillsSettings({
  selected,
  disabled,
  onToggle,
}: {
  selected: readonly string[];
  disabled: boolean;
  onToggle: (key: string, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [skills, setSkills] = useState<SkillInfo[]>();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setSkills((await desktopApi().listSkills()).userSkills);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const keyOf = (skill: SkillInfo) => skill.settingsKey ?? skill.skillFilePath;
  const missing = skills ? selected.filter((key) => !skills.some((skill) => keyOf(skill) === key)) : [];
  return (
    <SettingsSection
      className="mori-settings-section"
      title={t("moriUi.moriAssistant.skills")}
      description={t("moriUi.moriAssistant.skillsHint")}
    >
      {error ? (
        <p className="mori-error" role="alert">
          {error}
        </p>
      ) : null}
      <SettingsGroup>
        {(skills ?? []).map((skill) => (
          <SettingsRow
            key={keyOf(skill)}
            label={skill.name}
            description={`${skill.layout} · ${skill.description}`}
            control={(controlProps) => (
              <Switch
                {...controlProps}
                checked={selected.includes(keyOf(skill))}
                disabled={disabled}
                onCheckedChange={(checked) => onToggle(keyOf(skill), checked)}
                aria-label={skill.name}
              />
            )}
          />
        ))}
        {missing.map((key) => (
          <SettingsRow
            key={key}
            label={t("moriUi.moriAssistant.deletedSkill")}
            description={`${key} · ${t("moriUi.moriAssistant.removeMissingSkillHint")}`}
            control={(controlProps) => (
              <input {...controlProps} type="checkbox" checked onChange={() => onToggle(key, false)} />
            )}
          />
        ))}
      </SettingsGroup>
      <p className="mori-settings-note">
        {skills
          ? skills.length
            ? t("moriUi.moriAssistant.skillsSelected", { count: selected.length })
            : t("moriUi.moriAssistant.noSkills")
          : t("moriUi.moriAssistant.loadingSkills")}
      </p>
      <SettingsButton variant="secondary" type="button" onClick={() => void load()}>
        {t("moriUi.moriAssistant.refreshSkills")}
      </SettingsButton>
    </SettingsSection>
  );
}

export function MoriAssistantSettingsPanel({
  onDone,
  onOpenComputerUse,
  onOpenMcp,
}: {
  onDone?: () => void;
  onOpenComputerUse?: () => void;
  onOpenMcp?: () => void;
}) {
  const { t } = useTranslation();
  const { conflicts: shortcutConflicts } = useKeyboardShortcuts();
  const { snapshot, error, setError, refresh } = useAssistant();
  const [settings, setSettings] = useState<MoriAssistantSettings>();
  const [tab, setTab] = useState<"conversation" | "desktop" | "mcp" | "skills" | "wechat">("conversation");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const dirty = !!settings && !!snapshot && JSON.stringify(settings) !== JSON.stringify(snapshot.settings);
  const running = snapshot?.status === "running" || snapshot?.status === "waiting";
  const previousSettings = useRef<MoriAssistantSettings | undefined>(undefined);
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
        mcpServerIds: mode === "disabled"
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
  const tabs = [
    { id: "conversation", label: "对话", icon: Sparkles },
    { id: "mcp", label: "MCP", icon: Settings },
    { id: "skills", label: "Skills", icon: BookOpen },
    { id: "desktop", label: "桌面", icon: Monitor },
    { id: "wechat", label: "微信", icon: MessageCircle },
  ] as const;
  return (
    <SettingsPage className="mori-settings" title="Mori" description={t("moriUi.moriAssistant.intro")}>
      <SettingsGroup>
        <SettingsRow
          label={<>{t("moriUi.moriAssistant.enable")}</>}
          description={<>{t("moriUi.moriAssistant.configureHint")}</>}
          control={(controlProps) => (
            <Switch
              {...controlProps}
              checked={settings.enabled}
              disabled={locked}
              onCheckedChange={(checked) => patch("enabled", checked)}
              aria-label={t("moriUi.moriAssistant.enable")}
            />
          )}
        />
      </SettingsGroup>
      <nav className="mori-settings-tabs" aria-label={t("moriUi.moriAssistant.settingsCategories")}>
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            aria-pressed={tab === id}
            className={tab === id ? "is-selected" : ""}
            onClick={() => setTab(id)}
          >
            <Icon size={14} strokeWidth={1.75} aria-hidden />
            {label}
          </button>
        ))}
      </nav>
      {running ? (
        <p className="mori-notice" role="status">
          {t("moriUi.moriAssistant.busySettings")}
        </p>
      ) : null}
      <fieldset disabled={locked}>
        {tab === "conversation" ? (
          <>
            <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.assistantAvatar")}>
              <MoriAvatarSettings value={settings.avatar} onChange={(value) => patch("avatar", value)} />
            </SettingsSection>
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
                    <p className="mori-field-error">{t("moriUi.moriAssistant.configureProviderHint")}</p>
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
                        <label key={account.id} className={`mori-account ${index >= 0 ? "is-selected" : ""}`}>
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
                            <small>{account.email ?? (account.isLoggedIn ? "已登录" : "需要登录")}</small>
                          </span>
                          <span className="mori-account-meta">
                            {quota
                              ? `已用 ${Math.round(quota.usedPercent)}%`
                              : account.isLoggedIn
                                ? "已登录"
                                : "需要登录"}
                            {index >= 0 ? <small>{index === 0 ? "首选账号" : `备用 ${index}`}</small> : null}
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
                    <span className="mori-account-meta">{t("moriUi.moriAssistant.uncheckToRemove")}</span>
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
            <SettingsSection
              className="mori-settings-section"
              title={<>{t("moriUi.moriAssistant.preferences")}</>}
            >
              <div className="mori-settings-grid">
                <label>
                  {t("moriUi.moriAssistant.model")}
                  <SettingsInput
                    list="mori-models"
                    value={settings.model}
                    aria-invalid={!settings.model.trim()}
                    onChange={(event) => patch("model", event.target.value)}
                  />
                  <datalist id="mori-models">
                    {modelChoices.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                    {!custom && !modelChoices.length ? (
                      <option value={DEFAULT_MORI_ASSISTANT_SETTINGS.model} />
                    ) : null}
                  </datalist>
                  <small>{custom ? "可选择或填写服务商支持的模型 ID" : "可选择或填写账号支持的模型"}</small>
                </label>
                <label>
                  {t("moriUi.moriAssistant.reasoning")}
                  <SettingsSelect
                    value={settings.reasoningEffort}
                    onChange={(event) =>
                      patch("reasoningEffort", event.target.value as MoriAssistantSettings["reasoningEffort"])
                    }
                  >
                    <option value="low">{t("moriUi.moriAssistant.reasoningLow")}</option>
                    <option value="medium">{t("moriUi.moriAssistant.reasoningMedium")}</option>
                    <option value="high">{t("moriUi.moriAssistant.reasoningHigh")}</option>
                  </SettingsSelect>
                </label>
              </div>
              <p className="mori-workspace-note">
                <FolderOpen size={14} />
                <span>{t("moriUi.moriAssistant.workspaceHint")}</span>
              </p>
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
          </>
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
                      value={settings.mcpServerIds.includes(server.id)
                        ? settings.mcpApprovalModes[server.id] ?? "always_ask"
                        : "disabled"}
                      disabled={locked || (!server.available && !settings.mcpServerIds.includes(server.id))}
                      onChange={(event) =>
                        setMcpAccess(server.id, event.target.value as MoriMcpApprovalMode | "disabled")
                      }
                    >
                      <option value="disabled">{t("moriUi.moriAssistant.disabled")}</option>
                      <option value="always_ask" disabled={!server.available}>{t("moriUi.moriAssistant.askEveryTime")}</option>
                      <option value="always_allow" disabled={!server.available}>{t("moriUi.moriAssistant.alwaysAllow")}</option>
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
          <MoriSkillsSettings selected={settings.skillKeys} disabled={locked} onToggle={setSkillSelected} />
        ) : null}
        {tab === "desktop" ? (
          <SettingsSection className="mori-settings-section" title={<>{t("moriUi.moriAssistant.invoke")}</>}>
            <div className="mori-computer-capability">
              <div>
                <Monitor size={16} />
                <strong>{t("moriUi.moriAssistant.computerUse")}</strong>
                <span className={`mori-status-pill ${snapshot.computerUse.available ? "is-ready" : ""}`}>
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
            </SettingsGroup>
            <MoriPetSettings
              value={settings.petKey}
              onChange={(value) => patch("petKey", value)}
              size={moriPetSize(settings)}
              onSizeChange={(size) =>
                patch("petSizes", { ...settings.petSizes, [settings.petKey || "builtin:mori"]: size })
              }
              actions={settings.petActions[settings.petKey || "builtin:mori"] ?? {}}
              onActionsChange={(actions) => {
                const next = { ...settings.petActions };
                const key = settings.petKey || "builtin:mori";
                if (Object.keys(actions).length) next[key] = actions;
                else delete next[key];
                patch("petActions", next);
              }}
            />
            <SettingsGroup>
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
            {busy ? (
              "正在处理…"
            ) : dirty ? (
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
          {dirty ? (
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={locked}
              onClick={() => {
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
            disabled={locked || invalid || !dirty}
            onClick={() => void action(persist)}
          >
            {busy ? <LoaderCircle size={14} className="spinning" /> : null}
            {t("moriUi.moriAssistant.saveSettings")}
          </SettingsButton>
          {snapshot.settings.enabled && !dirty ? (
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() => (onDone ? onDone() : void action(() => desktopApi().moriAssistantShowMain()))}
            >
              {t("moriUi.moriAssistant.startChat")}
              <ChevronRight size={14} />
            </SettingsButton>
          ) : null}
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
  cardsControl = null,
  browserFullscreen = false,
}: {
  floating?: boolean;
  layout?: ConversationWorkspaceLayoutOptions;
  cardsTarget?: HTMLElement | null;
  onSettings?: () => void;
  cardsControl?: ReactNode;
  browserFullscreen?: boolean;
}) {
  const { t } = useTranslation();
  useKeyboardShortcuts();
  const { snapshot, error, setError, refresh } = useAssistant(true);
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [embeddedSettingsOpen, setEmbeddedSettingsOpen] = useState(false);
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
  const feedEndAnchored = useRef(false);
  const followEnd = useRef(true);
  const remoteDraft = snapshot?.draft;
  const sessionId = snapshot?.currentThreadId;
  const previousSession = useRef<string | undefined>(undefined);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  const latestMessageBody = snapshot?.messages.at(-1)?.body;
  const pendingInput = snapshot?.pendingInput;
  useEffect(() => {
    if (remoteDraft !== undefined && (previousSession.current !== sessionId || (!editorFocused.current && !draftDirty.current))) {
      setDraft(remoteDraft);
      latestDraft.current = remoteDraft;
    }
  }, [remoteDraft, sessionId]);
  useEffect(() => {
    if (previousSession.current === sessionId) return;
    previousSession.current = sessionId;
    setOlder([]);
    setOlderCursor(undefined);
    setOlderDone(false);
    followEnd.current = true;
    setAwayFromEnd(false);
    setAnswer("");
  }, [sessionId]);
  useEffect(() => {
    if (pendingInput?.id) setAnswer("");
  }, [pendingInput?.id]);
  useEffect(() => {
    if (latestMessageBody !== undefined && followEnd.current && !feedEndAnchored.current) end.current?.scrollIntoView({ block: "end" });
  }, [latestMessageBody]);
  /* The pet window has no workspace card for the session list, so its history
   * popover owns its own outside-click and Escape dismissal. */
  useEffect(() => {
    if (!historyOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !historyRef.current?.contains(event.target) &&
        !historyTriggerRef.current?.contains(event.target)
      ) setHistoryOpen(false);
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
  useEffect(() => () => {
    attachmentRevision.current += 1;
    revokeComposerAttachmentPreviews(attachmentsRef.current);
  }, []);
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
    revokeComposerAttachmentPreviews(attachmentsRef.current.filter(image => image.id === id));
    attachmentsRef.current = attachmentsRef.current.filter(image => image.id !== id);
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
      if (selection.scopeId === MORI_BROWSER_SCOPE_ID) attachBrowser(selection.browserId, selection.text || selection.name);
    };
    window.addEventListener(MORI_BROWSER_ATTACH_EVENT, onAttach);
    window.addEventListener(BROWSER_SELECTION_INSERT_EVENT, onSelection);
    return () => {
      window.removeEventListener(MORI_BROWSER_ATTACH_EVENT, onAttach);
      window.removeEventListener(BROWSER_SELECTION_INSERT_EVENT, onSelection);
    };
  }, []);
  const send = async () => {
    if ((!draft.trim() && !attachmentsRef.current.length) || sending || sessionBusy || !snapshot?.settings.enabled) return;
    const text = draft;
    attachmentRevision.current += 1;
    const images = toPromptImageAttachments(attachmentsRef.current);
    setSending(true);
    setError("");
    if (draftTimer.current) clearTimeout(draftTimer.current);
    try {
      await draftWrite.current;
      await desktopApi().moriAssistantSend(text, crypto.randomUUID(), images);
      clearAttachments();
      if (latestDraft.current === text) {
        setDraft("");
        latestDraft.current = "";
        draftDirty.current = false;
        await desktopApi().moriAssistantSetDraft("");
      }
      followEnd.current = true;
      setAwayFromEnd(false);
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
  const openSettings = () => void perform(async () => {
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
    followEnd.current = false;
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
    followEnd.current = true;
    setAwayFromEnd(false);
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  };
  const busy = snapshot?.status === "running" || snapshot?.status === "waiting";
  const conversationFeed = useMemo(() => {
    if (!snapshot?.feed) return undefined;
    const current = installConversationV2Bootstrap(snapshot.feed);
    const messages = new Map(current.messages);
    const runs = new Map(current.runs);
    const tools = new Map(current.tools);
    const details = new Map(current.details);
    for (const page of older) {
      if (page.conversationId !== current.conversationId || page.historyRevision !== current.historyRevision) continue;
      for (const [id, message] of page.messages) if (!messages.has(id)) messages.set(id, message);
      for (const [id, run] of page.runs) if (!runs.has(id)) runs.set(id, run);
      for (const [id, tool] of page.tools) if (!tools.has(id)) tools.set(id, tool);
      for (const [id, detail] of page.details) if (!details.has(id)) details.set(id, detail);
    }
    return { ...current, messages, runs, tools, details };
  }, [older, snapshot?.feed]);
  const messageLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const message of conversationFeed?.messages.values() ?? []) {
      if (message.role !== "user") continue;
      const source = snapshot?.sourceByMessage[message.messageId];
      const origin = source === "wechat" ? t("moriUi.moriAssistant.wechatMessageOrigin")
        : source === "schedule" ? t("scheduling.messageOrigin") : undefined;
      const status = message.status === "queued" ? t("moriUi.moriAssistant.messageQueued")
        : message.status === "cancelled" ? t("moriUi.moriAssistant.messageStopped") : undefined;
      if (origin || status) labels[message.messageId] = [origin, status].filter(Boolean).join(" · ");
    }
    return labels;
  }, [conversationFeed, snapshot?.sourceByMessage, t]);
  const hasMessages = Boolean(conversationFeed?.messages.size);
  const liveActivityLabel = snapshot?.activeThreadId === sessionId ? snapshot?.activity : undefined;
  const settings = snapshot?.settings;
  const model = settings ? {
    providerId: settings.modelSource === "chatgpt" ? "openai" : settings.providerId,
    modelId: settings.model,
    thinkingEffort: settings.reasoningEffort,
  } : undefined;
  const modelProviders = useMemo(() => {
    if (!snapshot) return [];
    const reasoningEfforts = ["low", "medium", "high"] as const;
    const providers = snapshot.customProviders.map(provider => ({
      id: provider.id,
      name: provider.name,
      models: provider.models.map(entry => ({ id: entry.id, name: entry.label, reasoningEfforts: [...reasoningEfforts] })),
    }));
    // The assistant catalog is populated by the Login runtime after its first connection.
    const loginModels = snapshot.settings.modelSource === "chatgpt" ? snapshot.models : [];
    const ids = new Map(loginModels.map(entry => [entry.id, entry.label]));
    if (snapshot.settings.modelSource === "chatgpt") ids.set(snapshot.settings.model, snapshot.settings.model);
    for (const id of ["gpt-6-luna", "gpt-6.1-terra"]) if (!ids.has(id)) ids.set(id, id);
    return [{
      id: "login", name: "ChatGPT Login",
      models: [...ids].map(([id, name]) => ({ id, name, reasoningEfforts: [...reasoningEfforts] })),
    }, ...providers];
  }, [snapshot]);
  const conversationFeedContent = (
    <>
    <div
      className="activity-messages mori-messages"
      ref={feed}
      onScroll={() => {
        const element = feed.current;
        if (element) {
          const nearEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 100;
          followEnd.current = nearEnd;
          setAwayFromEnd(!nearEnd);
        }
      }}
    >
      {!snapshot && !error ? <p role="status">{t("moriUi.moriAssistant.loading")}</p> : null}
      {snapshot && !snapshot.settings.enabled && !hasMessages ? (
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
      {snapshot?.settings.enabled && !hasMessages ? (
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
      {conversationFeed && (hasMessages || liveActivityLabel) ? (
        <Suspense fallback={null}>
          <LazyActivityLogView
            key={sessionId}
            conversationV2={conversationFeed}
            userMessageLabels={messageLabels}
            showQueuedUserMessages
            feedUserDetached={awayFromEnd}
            {...(liveActivityLabel && { liveActivityLabel })}
            onFeedEndAnchorChange={endAnchored => { feedEndAnchored.current = endAnchored; }}
          />
        </Suspense>
      ) : null}
      {error || snapshot?.error ? (
        <p className="mori-error mori-chat-error" role="alert">
          {error || snapshot?.error}
        </p>
      ) : null}
      <div ref={end} />
    </div>
    {awayFromEnd ? (
      <SettingsButton variant="ghost" type="button" className="mori-to-latest" onClick={goToEnd}>
        <ArrowDown strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
        {t("moriUi.moriAssistant.latest")}
      </SettingsButton>
    ) : null}
    </>
  );
  /* The floating window is only 360-430px wide: the model picker moves into the
   * same above-input popover the maximized task panel uses, keeping the draft wide. */
  const mainModelPicker = (
    <ComposerMainModelPicker
      anchorRef={composer}
      compactLabel
      coreKind="codex"
      panelZIndex={floating ? 10001 : undefined}
      showTooltip={!floating}
      model={model} providerOptions={modelProviders}
      disabled={busy || configSaving || !settings?.enabled}
      onSelect={choice => updateConfig({
        model: choice.modelId,
        modelSource: choice.providerId === "openai" ? "chatgpt" : "custom",
        providerId: choice.providerId === "openai" ? "" : choice.providerId,
        ...(choice.thinkingEffort === "low" || choice.thinkingEffort === "medium" || choice.thinkingEffort === "high"
          ? { reasoningEffort: choice.thinkingEffort } : {}),
      })}
    />
  );
  const conversationComposer = (
    <>
    {pendingInput ? (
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
    ) : null}
    {snapshot && !snapshot.settings.enabled ? (
      <div className="mori-disabled-footer">
        <span>{t("moriUi.moriAssistant.configureToChat")}</span>
        {hasMessages ? (
          <SettingsButton variant="primary" type="button" onClick={openSettings}>
            {t("moriUi.moriAssistant.configure")}
            <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
          </SettingsButton>
        ) : null}
      </div>
    ) : (
      <div className="codex-composer-wrap mori-composer-wrap"
        onFocus={() => { editorFocused.current = true; }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) editorFocused.current = false;
        }}>
        <ComposerSurface ref={composer} compact iconOnly={iconOnly}
          onDragOver={event => {
            if (event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDrop={event => {
            if (!event.dataTransfer.files.length) return;
            event.preventDefault();
            void addImages(Array.from(event.dataTransfer.files));
          }}>
          <div className="composer-primary">
            <ComposerAttachmentStrip attachments={attachments} onRemove={removeImage} removeDisabled={sending} />
            <ComposerSkillsInput ref={editor} key={sessionId} value={draft} onChange={changeDraft}
              skillsByName={EMPTY_MORI_SKILLS}
              placeholder={t("moriUi.moriAssistant.messageLabel")}
              disabled={!settings?.enabled || sessionBusy}
              onPaste={event => {
                const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"));
                if (!files.length) return;
                event.preventDefault();
                void addImages(files);
              }}
              onPasteImageFiles={files => void addImages(files)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (shortcutMatches(event, "composer-newline")) {
                  event.preventDefault();
                  editor.current?.insertNewline();
                } else if (shortcutMatches(event, "composer-send")) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <div className="composer-footer">
              <div className="composer-footer-row composer-footer-config-row">
                <button type="button" className="composer-plus-trigger" onClick={() => imageInput.current?.click()}
                  disabled={!settings?.enabled || sending || sessionBusy}
                  title={t("composer.plus.image")} aria-label={t("composer.plus.image")}>
                  <ImagePlus size={18} strokeWidth={ICON_STROKE} aria-hidden />
                </button>
                <input ref={imageInput} className="composer-image-file-input" type="file" accept="image/*" multiple
                  tabIndex={-1} aria-hidden
                  onChange={event => {
                    void addImages(Array.from(event.target.files ?? []));
                    event.target.value = "";
                  }}
                />
              </div>
              <div className="composer-footer-spacer" aria-hidden />
              <div className="composer-footer-actions">
                {floating ? <ComposerFloatingSettings>{mainModelPicker}</ComposerFloatingSettings> : mainModelPicker}
                {busy ? (
                  <button type="button" className="send-button stop"
                    title={t("moriUi.moriAssistant.stopAndCancelQueue")}
                    aria-label={t("moriUi.moriAssistant.stopReply")}
                    disabled={stopping}
                    onClick={() => {
                      setStopping(true);
                      void perform(() => desktopApi().moriAssistantCancel()).finally(() => setStopping(false));
                    }}>
                    <Square size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                  </button>
                ) : null}
                <button type="button" className="send-button" title={busy ? "排队发送" : "发送"}
                  aria-label={busy ? "排队发送" : "发送"}
                  disabled={(!draft.trim() && !attachments.length) || sending || sessionBusy || !settings?.enabled}
                  onClick={() => void send()}>
                  {sending ? <LoaderCircle className="spinning" size={ICON_SIZE.md} aria-hidden />
                    : <ArrowUp size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />}
                </button>
              </div>
            </div>
          </div>
        </ComposerSurface>
      </div>
    )}
    </>
  );
  const query = historyQuery.trim().toLocaleLowerCase();
  const sessions = snapshot?.sessions.filter(item => item.title.toLocaleLowerCase().includes(query));
  const currentSession = snapshot?.sessions.find(item => item.threadId === sessionId);
  /* The standalone pet window reuses the maximized task panel's floating shell: same
   * header, Feed slot and Composer slot, only the geometry comes from CSS. */
  if (floating) {
    const floatingStatus =
      snapshot?.status === "waiting" || snapshot?.status === "error"
        ? "attention"
        : busy
          ? "running"
          : "ready";
    const floatingStatusText = stopping
      ? "正在停止…"
      : snapshot?.status === "waiting"
        ? pendingInput?.kind === "approval" ? "等待你确认操作" : "等待你的回答"
        : busy ? "正在处理" : undefined;
    const collapseWindow = () => void perform(async () => {
      await flushDraft();
      await desktopApi().moriAssistantFloating(false);
    });
    const expandInMain = () => void perform(async () => {
      await flushDraft();
      await desktopApi().moriAssistantShowMain();
    });
    return (
      <div className="mori-panel mori-floating-window">
        {embeddedSettingsOpen ? (
          <div className="mori-embedded-settings">
            <div className="mori-embedded-settings-bar">
              <SettingsButton variant="ghost" type="button" onClick={() => setEmbeddedSettingsOpen(false)}>
                <ArrowLeft strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                {t("moriUi.moriAssistant.backToChat")}
              </SettingsButton>
              <button type="button" className="floating-conversation-action" onClick={collapseWindow}
                title={t("moriUi.moriAssistant.collapse")} aria-label={t("moriUi.moriAssistant.collapse")}>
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
                <MoriAvatar avatar={snapshot?.settings.avatar} size={22} animated
                  mood={snapshot?.status === "waiting" ? "waiting"
                    : snapshot?.status === "error" ? "error" : busy ? "thinking" : "idle"} />
              </span>
            }
            status={floatingStatus}
            statusLabel={busy ? t("composer.floating.running") : ""}
            {...(floatingStatusText ? { statusText: floatingStatusText } : {})}
            minimizeLabel={t("moriUi.moriAssistant.collapse")}
            onMinimize={collapseWindow}
            headerActions={
              <div className="floating-conversation-actions">
                <button ref={historyTriggerRef} type="button"
                  className={`floating-conversation-action${historyOpen ? " is-selected" : ""}`}
                  title={t("moriUi.moriAssistant.history")} aria-label={t("moriUi.moriAssistant.history")}
                  aria-expanded={historyOpen} aria-controls="mori-floating-history"
                  onClick={() => {
                    setHistoryOpen(value => !value);
                    setHistoryQuery("");
                  }}>
                  <History strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button type="button" className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.newChat")} aria-label={t("moriUi.moriAssistant.newChat")}
                  disabled={!snapshot || sessionBusy || sending}
                  onClick={() => void switchSession()}>
                  <Plus strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button type="button" className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.assistantSettings")} aria-label={t("moriUi.moriAssistant.assistantSettings")}
                  onClick={openSettings}>
                  <Settings strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button type="button" className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.expandMain")} aria-label={t("moriUi.moriAssistant.expandMain")}
                  onClick={expandInMain}>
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
              <SettingsButton variant="ghost" type="button"
                aria-label={t("moriUi.moriAssistant.closeHistory")}
                onClick={() => {
                  setHistoryOpen(false);
                  historyTriggerRef.current?.focus();
                }}>
                <X strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </SettingsButton>
            </div>
            <label className="mori-history-search">
              <Search strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              <SettingsInput aria-label={t("moriUi.moriAssistant.searchHistory")}
                placeholder={t("moriUi.moriAssistant.searchPlaceholder")}
                value={historyQuery}
                onChange={event => setHistoryQuery(event.target.value)} />
            </label>
            <div className="mori-history-list">
              {sessions?.map(item => (
                <SettingsButton variant="ghost" type="button" key={item.threadId}
                  disabled={sessionBusy || sending} title={item.title}
                  aria-current={item.threadId === sessionId ? "true" : undefined}
                  className={item.threadId === sessionId ? "is-selected" : ""}
                  onClick={() => void switchSession(item.threadId)}>
                  <span>
                    {item.title}
                    <small>{new Date(item.createdAt).toLocaleDateString("zh-CN", { month: "short", day: "numeric" })}</small>
                  </span>
                  {item.threadId === sessionId ? <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} /> : null}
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
      {cardsTarget && createPortal(
        <section className="mori-card-sessions" aria-label={t("moriUi.moriAssistant.conversation")}>
          <button type="button" className="workspace-resource-row workspace-mori-card-action" disabled={!snapshot || sessionBusy || sending}
            onClick={() => void switchSession()}>
            <Plus size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
            {t("moriUi.moriAssistant.newChat")}
          </button>
          <button type="button" className="workspace-resource-row workspace-mori-card-action" onClick={openSettings}>
            <Settings size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
            {t("moriUi.moriAssistant.assistantSettings")}
          </button>
          <WorkspacePanelSection id="mori-conversation-history"
            title={t("moriUi.moriAssistant.history")} defaultExpanded={false} persistExpanded={false}
            maxBodyHeight={240}>
            {snapshot?.sessions.length ? (
              <label className="mori-history-search">
                <Search size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                <SettingsInput aria-label={t("moriUi.moriAssistant.searchHistory")}
                  placeholder={t("moriUi.moriAssistant.searchPlaceholder")}
                  value={historyQuery}
                  onChange={event => setHistoryQuery(event.target.value)} />
              </label>
            ) : null}
            <ul className="mori-card-history" aria-label={t("moriUi.moriAssistant.history")}>
              {sessions?.map(item => (
                <li key={item.threadId}>
                  <button type="button" className="workspace-resource-row workspace-mori-card-action"
                    title={item.title} disabled={sessionBusy || sending}
                    aria-current={item.threadId === sessionId ? "page" : undefined}
                    onClick={() => void switchSession(item.threadId)}>
                    <span className="workspace-resource-row-title">{item.title}</span>
                    {item.threadId === sessionId ? <Check size={ICON_SIZE.sm} aria-hidden /> : null}
                  </button>
                </li>
              ))}
            </ul>
            {snapshot && !sessions?.length ? (
              <p className="mori-muted">{t(query ? "moriUi.moriAssistant.noMatches" : "moriUi.moriAssistant.noHistory")}</p>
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
        </section>, cardsTarget,
      )}
      <ConversationWorkspaceLayout
        layout={layout}
        className="mori-panel"
        label={t("moriUi.moriAssistant.chatLabel")}
        inert={browserFullscreen}
        topbar="solid"
        header={(
          <header className="codex-main-topbar is-solid mori-panel-header">
            <span className="mori-mark">
              <MoriAvatar avatar={snapshot?.settings.avatar} size={28} animated
                mood={snapshot?.status === "waiting" ? "waiting" : snapshot?.status === "error" ? "error" : busy ? "thinking" : "idle"} />
            </span>
            <div className="mori-heading">
              <strong title={currentSession?.title}>{currentSession?.title ?? snapshot?.settings.name ?? "Mori"}</strong>
              {busy || stopping ? (
                <small role="status">
                  <span className="mori-presence is-busy" />
                  {stopping ? "正在停止…" : snapshot?.status === "waiting"
                    ? pendingInput?.kind === "approval" ? "等待你确认操作" : "等待你的回答"
                    : "正在处理"}
                </small>
              ) : null}
            </div>
            <div className="codex-main-topbar-actions">
              <div className="codex-main-topbar-action-group" data-group="workspace">
                {cardsControl}
              </div>
            </div>
          </header>
        )}
      >
        <ConversationChatShell>
          <div className="codex-feed-stack">{conversationFeedContent}</div>
          {conversationComposer}
        </ConversationChatShell>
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
          onMove: point => {
            const dx = point.screenX - screenX;
            const dy = point.screenY - screenY;
            if (Math.abs(dx) + Math.abs(dy) <= 3) return;
            moved = true;
            screenX = point.screenX;
            screenY = point.screenY;
            if (dx !== 0) setDragAnimation(dx > 0 ? "drag-right" : "drag-left");
            void desktopApi().moriAssistantMoveBall(dx, dy).catch(error => setPetError(String(error)));
          },
          onEnd: release => {
            stopDrag.current = undefined;
            setDragAnimation(undefined);
            void desktopApi().moriAssistantPetDragging(false).catch(error => setPetError(String(error)));
            if (release && !moved) void desktopApi().moriAssistantToggleFloating().catch(error => setPetError(String(error)));
          },
        });
        void desktopApi().moriAssistantPetDragging(true).catch(error => setPetError(String(error)));
      }}
      onPointerMove={greetOnBodyEntry}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          void desktopApi().moriAssistantToggleFloating().catch(error => setPetError(String(error)));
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
