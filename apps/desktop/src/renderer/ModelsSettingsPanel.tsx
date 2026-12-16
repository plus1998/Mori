import { isOrchestrationHarness, type OrchestrationHarness } from "../shared/project-orchestration-settings";
import { ModelFieldLabel } from "./ModelFieldLabel";
import { StatelessModelControl } from "./StatelessModelControl";
import { Switch } from "./components/Switch";
import { candidateEndpoints } from "../shared/provider-endpoints";
import { ProviderEndpointEditor } from "./ProviderEndpointEditor";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { LazyOpenAIAccountsPanel } from "./lazy-app-panels";
import { MainModelControl } from "./ComposerRoutePopover";
import { ChatGPTSubscriptionAccountsPanel } from "./ChatGPTSubscriptionAccountsPanel";
import { ClaudeLoginPanel } from "./ClaudeLoginPanel";
import { AntigravityAccountsPanel } from "./AntigravityAccountsPanel";
import type { SchedulingProjectOption } from "./SchedulingProjectField";
import { CursorApiKeysPanel } from "./CursorApiKeysPanel";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eraser,
  Globe2,
  LinkIcon,
  Network,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import {
  type Dispatch,
  memo,
  type SetStateAction,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useOpenAIAccountsData } from "./useOpenAIAccountsData";
import { API_COMPAT_THEME, isChatApiCompat, isMediaApiCompat, MEDIA_PROTOCOLS, requestPathPlaceholderForApiCompat } from "../shared/api-compat";
import type { CenterServerSyncDomain, CenterServerSyncDomainResult } from "../shared/center-server";
import type {
  AuxiliaryModelSelection,
  ApprovalModelSelection,
  CandidateModelView,
  McpServerConfigView,
  ModelSettingsSnapshot,
  ModelsDevModelOption,
  OrchestrationSelection,
  ProviderEndpoint,
  ProviderConfigInput,
  ProviderConfigView,
  ProviderDeleteReference,
  ProviderRequestError,
  SkillsListResult,
  VisionModelSelection,
} from "../shared/ipc";
import type { UpstreamModelOption } from "../shared/models";
import { hasCompleteOrchestrationSelection } from "../shared/thread-runtime-config";
import { AgentCompositionResourcesSection } from "./AgentCompositionResourcesSection";
import { allProtocolOptions, EndpointCompatSelect, protocolIcon } from "./EndpointCompatSelect";
import {
  changedEndpointIds,
  endpointAddress,
  endpointLabel,
  isLoopbackTarget,
  needsOriginConsent,
  protocolDefaults,
  providerErrorText,
  providerHasChanges,
  referenceLabel,
  referenceList,
  safeOrigin,
} from "./candidate-model-controls";
import { AppMessage, formatDurationMs, useAppMessage, type AppMessageKind } from "./AppMessage";
import { buildAgentTemplateCapabilityOptions } from "./agent-template-form";
import { AgentThemeColorField } from "./agent-theme-color-field";
import { CandidateModelPanel } from "./CandidateModelListSection";
import { CandidateModelEditor, type CandidateModelEditorHandle } from "./CandidateModelEditor";
import { ComposerFieldSelect } from "./ComposerFieldSelect";
import { CustomSelect } from "./components/CustomSelect";

import {
  applyProviderPreset,
  DEFAULT_NEW_PROVIDER_PRESET_ID,
  findPresetEndpointVariant,
  findPresetForForm,
  getProviderPresetById,
  getProviderPresetEndpointVariants,
  MAINSTREAM_PROVIDER_PRESETS,
} from "./provider-presets";
import { ProviderPresetTabs } from "./ProviderPresetTabs";
import { SettingsSyncControl } from "./SettingsSyncControl";
import { SubagentSettingsSection } from "./SubagentSettingsSection";
import { ToolCapabilityPanel } from "./ToolCapabilityPanel";
import "./provider-settings.css";
import "./runtime-settings.css";

export type ModelsSettingsTab =
  | "subagents"
  | "providers"
  | "compositionParts"
  | "openaiAccounts"
  | "claudeLogin"
  | "chatgptAccounts"
  | "cursorApiKeys"
  | "antigravityAccounts";

type RuntimeConfigTab = "defaults" | "prompt" | "orchestration";

export interface ModelsSettingsPanelProps {
  settings: ModelSettingsSnapshot;
  mcpServers?: McpServerConfigView[] | undefined;
  skillsSnapshot?: SkillsListResult | undefined;
  busy?: boolean | undefined;
  initialTab?: ModelsSettingsTab | undefined;
  initialChatGptAccountId?: string | undefined;
  onInitialChatGptAccountHandled?: (() => void) | undefined;
  mode?: "agentBuilder" | "providerSettings" | undefined;
  antigravityAvailable?: boolean | undefined;
  hideCategoryTabs?: boolean | undefined;
  heading?: string | undefined;
  onSettingsChange: (settings: ModelSettingsSnapshot) => void;
  defaultOrchestrationSelection?: OrchestrationSelection | undefined;
  defaultCoreKind?: string | undefined;
  onDefaultModelHarnessChange?: (coreKind: OrchestrationHarness) => void;
  onDefaultOrchestrationSelectionChange?:
    | ((selection: OrchestrationSelection | undefined) => void | Promise<void>)
    | undefined;
  defaultAuxiliaryModel?: AuxiliaryModelSelection | undefined;
  onDefaultAuxiliaryModelChange?:
    | ((selection: AuxiliaryModelSelection | undefined) => void | Promise<void>)
    | undefined;
  defaultApprovalModel?: ApprovalModelSelection | undefined;
  onDefaultApprovalModelChange?:
    | ((selection: ApprovalModelSelection | undefined) => void | Promise<void>)
    | undefined;
  defaultVisionModel?: VisionModelSelection | undefined;
  onDefaultVisionModelChange?:
    | ((selection: VisionModelSelection | undefined) => void | Promise<void>)
    | undefined;
  onSavingChange?: ((saving: boolean) => void) | undefined;
  projects?: readonly SchedulingProjectOption[] | undefined;
  currentProjectPath?: string | undefined;
  centerServerSyncVisible?: boolean;
  onOpenConnection?: (() => void) | undefined;
  onSyncDomain?: (
    domain: CenterServerSyncDomain,
    mode: "pull" | "push",
  ) => Promise<CenterServerSyncDomainResult>;
}

interface ModelsCacheEntry {
  models: UpstreamModelOption[];
  error?: string | undefined;
}

function providerProtocolPresentation(
  provider: Pick<ProviderConfigView, "apiCompat">,
  translate: (key: string) => string,
) {
  if (isMediaApiCompat(provider.apiCompat) || provider.apiCompat === "openai_embeddings") {
    return { label: API_COMPAT_THEME[provider.apiCompat].label, iconSrc: protocolIcon(provider.apiCompat) };
  }
  if (provider.apiCompat === "system_one") {
    return { label: "SystemOne", iconSrc: "./provider-icons/system-one.png" };
  }
  if (provider.apiCompat === "anthropic") {
    return { label: "Anthropic API", iconSrc: "./provider-icons/claude.ico" };
  }
  if (provider.apiCompat === "openai_responses") {
    return { label: "OpenAI Responses API", iconSrc: "./provider-icons/openai.svg" };
  }
  if (provider.apiCompat === "openai_chat_completions") {
    return { label: "OpenAI Chat Completions API", iconSrc: "./provider-icons/openai.svg" };
  }
  return { label: translate("settings.models.customApi"), iconSrc: undefined };
}

const OFFICIAL_PROVIDER_HOSTS: Record<string, { label: string; iconSrc: string }> = {
  "api.typesafe.ai": { label: "TypeSafe (Jev)", iconSrc: "./provider-icons/system-one.png" },
  "api.openai.com": { label: "OpenAI", iconSrc: "./provider-icons/openai.svg" },
  "api.anthropic.com": { label: "Anthropic", iconSrc: "./provider-icons/claude.ico" },
  "api.deepseek.com": { label: "DeepSeek", iconSrc: "./provider-icons/deepseek.ico" },
  "api.minimax.io": { label: "MiniMax", iconSrc: "./provider-icons/minimax.ico" },
  "api.moonshot.cn": { label: "Kimi", iconSrc: "./provider-icons/kimi.ico" },
  "dashscope.aliyuncs.com": { label: "百炼", iconSrc: "./provider-icons/bailian.png" },
  "tokenhub.tencentmaas.com": { label: "Tencent Hunyuan", iconSrc: "./provider-icons/tencent-hunyuan.png" },
  "api.xiaomimimo.com": { label: "Xiaomi MiMo", iconSrc: "./provider-icons/xiaomi-mimo.ico" },
  "opencode.ai": { label: "OpenCode Zen", iconSrc: "./provider-icons/opencode-zen.ico" },
};

function providerBrandPresentation(
  provider: Pick<ProviderConfigView, "id" | "baseUrl" | "apiCompat">,
  translate: (key: string) => string,
) {
  let hostname = "";
  try {
    hostname = new URL(provider.baseUrl).hostname.toLowerCase();
  } catch {
    // Keep protocol fallback for historical or incomplete URLs.
  }
  const official = OFFICIAL_PROVIDER_HOSTS[hostname];
  if (official) return hostname === "dashscope.aliyuncs.com"
    ? { ...official, label: translate("candidateModels.bailian") }
    : official;
  const preset = getProviderPresetById(provider.id);
  if (preset) {
    try {
      if (new URL(preset.baseUrl).hostname.toLowerCase() === hostname) {
        return { label: preset.name, iconSrc: preset.iconSrc };
      }
    } catch {
      // Keep protocol fallback for an invalid preset URL.
    }
  }
  return providerProtocolPresentation(provider, translate);
}

const ChatGptTabMenuButton = memo(function ChatGptTabMenuButton({
  activeTab,
  tabs,
  onSelectTab,
}: {
  activeTab: ModelsSettingsTab;
  tabs: ReadonlyArray<{ id: ModelsSettingsTab; label: string }>;
  onSelectTab: (tab: ModelsSettingsTab) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const active = tabs.some((tab) => tab.id === activeTab);

  useEffect(() => {
    setOpen(false);
  }, [activeTab]);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [open]);

  return (
    <div
      ref={menuRef}
      className="models-settings-tab-group"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        triggerRef.current?.focus();
        setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        role="tab"
        aria-selected={active}
        aria-haspopup="menu"
        aria-expanded={open}
        className={active ? "models-settings-tab active" : "models-settings-tab"}
        onClick={() => setOpen((current) => !current)}
      >
        <img className="models-settings-tab-icon" src="./provider-icons/openai.svg" alt="" width="14" height="14" />
        <span>ChatGPT</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="codex-account-actions-menu models-settings-tab-menu" role="menu" aria-label="ChatGPT">
          {tabs.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={activeTab === option.id}
              className="codex-account-actions-menu-item"
              onClick={() => {
                onSelectTab(option.id);
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <span>{option.label}</span>
              {activeTab === option.id && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

export const ModelsSettingsPanel = memo(function ModelsSettingsPanel({
  settings,
  mcpServers = [],
  skillsSnapshot,
  busy,
  initialTab = "subagents",
  initialChatGptAccountId,
  onInitialChatGptAccountHandled,
  mode = "agentBuilder",
  antigravityAvailable: antigravityAvailableProp,
  hideCategoryTabs = false,
  heading,
  onSettingsChange,
  defaultOrchestrationSelection,
  defaultCoreKind,
  onDefaultModelHarnessChange,
  onDefaultOrchestrationSelectionChange,
  defaultAuxiliaryModel,
  onDefaultAuxiliaryModelChange,
  defaultApprovalModel,
  onDefaultApprovalModelChange,
  defaultVisionModel,
  onDefaultVisionModelChange,
  onSavingChange,
  projects,
  currentProjectPath,
  centerServerSyncVisible = false,
  onOpenConnection,
  onSyncDomain,
}: ModelsSettingsPanelProps) {
  const { t } = useTranslation();
  const [probedAntigravityAvailable, setProbedAntigravityAvailable] = useState(false);
  const antigravityAvailable = antigravityAvailableProp ?? probedAntigravityAvailable;
  const providerSettingsTabItems: Array<{ id: ModelsSettingsTab; label: string; icon?: string }> = [
    { id: "providers", label: t("settings.providers") },
    {
      id: "openaiAccounts" as ModelsSettingsTab,
      label: t("settings.models.tab.openaiAccounts"),
      icon: "./provider-icons/openai.svg",
    },
    { id: "claudeLogin", label: "Anthropic", icon: "./provider-icons/claude.ico" },
    {
      id: "chatgptAccounts",
      label: t("settings.models.tab.chatgptAccounts"),
      icon: "./provider-icons/openai.svg",
    },
    {
      id: "cursorApiKeys",
      label: "Grok",
      icon: "./agent-icons/grok.ico",
    },
    { id: "antigravityAccounts", label: "Antigravity", icon: "./agent-icons/gemini.png" },
  ];
  const runtimeConfigTabItems: Array<{ id: RuntimeConfigTab; label: string }> = [
    { id: "defaults", label: t("settings.models.runtimeConfigTab.defaults") },
    { id: "prompt", label: t("settings.models.runtimeConfigTab.prompt") },
    { id: "orchestration", label: t("settings.models.runtimeConfigTab.subagent") },
  ];
  const resolvedInitialTab =
    mode === "providerSettings"
      ? providerSettingsTabItems.some((tab) => tab.id === initialTab) ? initialTab : "providers"
      : initialTab === "providers" ? "subagents" : initialTab;
  const [activeTab, setActiveTab] = useState<ModelsSettingsTab>(resolvedInitialTab);
  useEffect(() => {
    if (antigravityAvailableProp !== undefined || mode !== "providerSettings" || activeTab !== "antigravityAccounts") return;
    let cancelled = false;
    void window.eco?.getCoreAvailability?.()
      .then((value) => { if (!cancelled) setProbedAntigravityAvailable(value.antigravity?.available === true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [antigravityAvailableProp, mode, activeTab]);
  const chatgptTabs = useMemo(
    () => [
      { id: "openaiAccounts" as ModelsSettingsTab, label: t("settings.models.tab.openaiAccounts") },
      { id: "chatgptAccounts" as ModelsSettingsTab, label: t("settings.models.tab.chatgptAccounts") },
    ],
    [t],
  );
  const openAIAccountsData = useOpenAIAccountsData(mode === "providerSettings" || activeTab === "openaiAccounts");
  const [cursorKeysRevision, setCursorKeysRevision] = useState(0);
  const [runtimeConfigTab, setRuntimeConfigTab] = useState<RuntimeConfigTab>("defaults");
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [providerForm, setProviderForm] = useState<ProviderConfigInput>(() => providerToForm());
  const [savedForm, setSavedForm] = useState(providerForm);
  const [providerSaving, setProviderSaving] = useState(false);
  const [providerSearchQuery, setProviderSearchQuery] = useState("");

  const [modelsCache, setModelsCache] = useState<Record<string, ModelsCacheEntry>>({});
  const [loadingProviderId, setLoadingProviderId] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string>();
  const syncDomain: CenterServerSyncDomain | undefined =
    mode === "providerSettings"
      ? "providers"
      : activeTab === "compositionParts"
        ? "orchestration"
        : activeTab === "subagents"
          ? "agentLibrary"
          : undefined;
  const syncControl =
    syncDomain && onSyncDomain ? (
      <SettingsSyncControl
        domain={syncDomain}
        visible={centerServerSyncVisible}
        disabled={busy === true}
        onSync={async (domain, syncMode) => {
          const result = await onSyncDomain(domain, syncMode);
          if (syncMode === "pull") setCursorKeysRevision((value) => value + 1);
          return result;
        }}
      />
    ) : null;
  const [defaultOrchestrationDraft, setDefaultOrchestrationDraft] = useState<OrchestrationSelection>(
    () =>
      defaultOrchestrationSelection ?? {
        mainPrompt: { mode: "builtin" },
        subagents: { mode: "none" },
      },
  );

  useEffect(() => {
    setDefaultOrchestrationDraft(
      defaultOrchestrationSelection ?? {
        mainPrompt: { mode: "builtin" },
        subagents: { mode: "none" },
      },
    );
  }, [defaultOrchestrationSelection, defaultCoreKind]);

  const updateDefaultOrchestrationDraft = useCallback(
    (patch: Partial<OrchestrationSelection>) => {
      const next: OrchestrationSelection = {
        ...(!patch.mainModel && defaultOrchestrationDraft.mainAgentConfigId
          ? { mainAgentConfigId: defaultOrchestrationDraft.mainAgentConfigId } : {}),
        ...((patch.mainModel ?? defaultOrchestrationDraft.mainModel)
          ? { mainModel: patch.mainModel ?? defaultOrchestrationDraft.mainModel }
          : {}),
        mainPrompt: patch.mainPrompt ?? defaultOrchestrationDraft.mainPrompt,
        subagents: patch.subagents ?? defaultOrchestrationDraft.subagents,
      };
      setDefaultOrchestrationDraft(next);
      if (hasCompleteOrchestrationSelection(next)) {
        void Promise.resolve(onDefaultOrchestrationSelectionChange?.(next)).catch((error) => {
          setPanelError(error instanceof Error ? error.message : String(error));
        });
      }
    },
    [defaultOrchestrationDraft, onDefaultOrchestrationSelectionChange],
  );


  const selectDefaultAuxiliaryModel = useCallback(
    (selection: AuxiliaryModelSelection | undefined) => {
      void Promise.resolve(onDefaultAuxiliaryModelChange?.(selection)).catch((error) => {
        setPanelError(error instanceof Error ? error.message : String(error));
      });
    },
    [onDefaultAuxiliaryModelChange],
  );
  const selectDefaultApprovalModel = useCallback(
    (selection: ApprovalModelSelection | undefined) => {
      void Promise.resolve(onDefaultApprovalModelChange?.(selection)).catch((error) => {
        setPanelError(error instanceof Error ? error.message : String(error));
      });
    },
    [onDefaultApprovalModelChange],
  );
  const selectDefaultVisionModel = useCallback(
    (selection: VisionModelSelection | undefined) => {
      void Promise.resolve(onDefaultVisionModelChange?.(selection)).catch((error) => {
        setPanelError(error instanceof Error ? error.message : String(error));
      });
    },
    [onDefaultVisionModelChange],
  );
  const [modalError, setModalError] = useState<string>();
  const [testingProviderKey, setTestingProviderKey] = useState<string | null>(null);
  const {
    state: appMessage,
    dismiss: dismissAppMessage,
    showError: showAppMessageError,
    showSuccess: showAppMessageSuccess,
    showInfo: showAppMessageInfo,
  } = useAppMessage();
  const [modelsDevOptions, setModelsDevOptions] = useState<ModelsDevModelOption[]>([]);
  const [modelsDevLoading, setModelsDevLoading] = useState(false);

  useEffect(() => {
    setActiveTab(resolvedInitialTab);
  }, [resolvedInitialTab]);

  const modalProviderId = providerForm.id ?? "__draft__";
  const activeProvider = settings.providers.find((item) => item.id === providerForm.id);
  const providerDirty = providerHasChanges(providerForm, savedForm);
  const requestSequence = useRef(0);
  const modalCache = modelsCache[modalProviderId];

  const refreshSettings = useCallback(async () => {
    if (!window.eco) {
      return;
    }
    const snapshot = await window.eco.getModelSettings();
    onSettingsChange(snapshot);
  }, [onSettingsChange]);

  const loadModelSpecs = useCallback(() => {
    if (!window.eco?.listModelsDevModels || modelsDevOptions.length || modelsDevLoading) return;
    setModelsDevLoading(true);
    void window.eco.listModelsDevModels()
      .then(setModelsDevOptions)
      .catch(() => {})
      .finally(() => setModelsDevLoading(false));
  }, [modelsDevOptions.length, modelsDevLoading]);

  // Discovery is an explicit request for a persisted provider, never a side effect of typing
  // a URL, choosing a preset, opening settings, or entering a replacement credential.
  async function fetchModels() {
    const id = providerForm.id;
    if (!window.eco || !id || !providerForm.enabled || providerDirty || loadingProviderId) return;
    const sequence = ++requestSequence.current;
    dismissAppMessage();
    setLoadingProviderId(id);
    try {
      const result = await window.eco.listProviderModels({ providerId: id });
      if (sequence !== requestSequence.current) return;
      if (!result.ok) throw new Error(localizeProviderRequestError(result, t));
      setModelsCache((current) => ({ ...current, [id]: { models: result.models } }));
    } catch (caught) {
      if (sequence !== requestSequence.current) return;
      const error = t("settings.models.provider.modelsFailed", { detail: providerErrorText(caught) });
      setModelsCache((current) => ({ ...current, [id]: { models: [], error } }));
    } finally {
      if (sequence === requestSequence.current) setLoadingProviderId(null);
    }
  }

  function resetProviderForm(form: ProviderConfigInput) {
    requestSequence.current++;
    setLoadingProviderId(null);
    setModelsCache({});
    setSavedForm(form);
    setProviderForm(form);
  }

  function openCreateProvider() {
    setPanelError(undefined);
    setModalError(undefined);
    const defaultPreset =
      getProviderPresetById(DEFAULT_NEW_PROVIDER_PRESET_ID) ?? MAINSTREAM_PROVIDER_PRESETS[0]!;
    resetProviderForm(applyProviderPreset(providerToForm(), defaultPreset));
    setProviderModalOpen(true);
  }

  function openEditProvider(provider: ProviderConfigView) {
    setPanelError(undefined);
    setModalError(undefined);
    resetProviderForm(providerToForm(provider));
    setProviderModalOpen(true);
  }

  function showProviderTestMessage(kind: AppMessageKind, message: string) {
    if (kind === "success") {
      showAppMessageSuccess(message);
    } else if (kind === "info") {
      showAppMessageInfo(message);
    } else {
      showAppMessageError(message);
    }
  }

  function closeProviderModal() {
    setProviderModalOpen(false);
    setModalError(undefined);
    resetProviderForm(providerToForm());
  }

  async function saveProvider(options?: { closeOnSuccess?: boolean }) {
    if (!window.eco || providerSaving) return;
    const closeOnSuccess = options?.closeOnSuccess ?? Boolean(providerForm.id);
    setModalError(undefined);
    setProviderSaving(true);
    onSavingChange?.(true);
    try {
      const origin = safeOrigin(providerForm.baseUrl);
      if (!origin) throw new Error(t("candidateModels.invalidAddress"));
      const previousOrigin = safeOrigin(savedForm.baseUrl);
      const preservesKey = providerForm.id && activeProvider?.hasApiKey && !providerForm.apiKey?.trim();
      if (preservesKey && !previousOrigin) throw new Error(t("candidateModels.replaceInvalidAddressKey"));
      const usesStoredKey = preservesKey && origin !== previousOrigin;
      if (usesStoredKey && !window.confirm(t("candidateModels.confirmOrigin", { origin }))) return;
      for (const endpoint of providerForm.endpoints ?? []) {
        const baseUrl = endpoint.baseUrl?.trim() || providerForm.baseUrl;
        const target = safeOrigin(baseUrl);
        if (!target || !endpointAddress({ ...endpoint, baseUrl })) {
          throw new Error(t("candidateModels.invalidAddress"));
        }
        if (needsOriginConsent(savedForm, providerForm.baseUrl, endpoint)) {
          throw new Error(t("candidateModels.grantRequired", { origin: target }));
        }
      }
      if (providerForm.id) {
        const changed = changedEndpointIds(savedForm, providerForm);
        if (changed.size) {
          const candidates = await window.eco.listCandidateModels(providerForm.id);
          const impacted = candidates.filter((model) => changed.has(model.endpointId ?? "default"));
          const references = (await Promise.all(impacted.map((model) =>
            window.eco!.listCandidateReferences(model.id)))).flat();
          if (references.length) {
            throw new Error(t("candidateModels.inUse", {
              references: referenceList(references, t),
            }));
          }
        }
      }
      const provider = await window.eco.saveProvider({
        ...providerForm,
        ...(usesStoredKey ? { confirmedCredentialOrigin: origin } : {}),
      });
      resetProviderForm(providerToForm(provider));
      await refreshSettings();
      if (closeOnSuccess) closeProviderModal();
      return provider;
    } catch (caught) {
      setModalError(providerErrorText(caught, providerForm.apiKey));
      return undefined;
    } finally {
      setProviderSaving(false);
      onSavingChange?.(false);
    }
  }

  async function deleteProvider() {
    if (!window.eco || !providerForm.id) {
      return;
    }
    const providerName = providerForm.name.trim() || t("settings.models.providerFallback");
    if (!window.confirm(t("settings.models.confirmDeleteProvider", { name: providerName }))) {
      return;
    }

    const deletedId = providerForm.id;
    setModalError(undefined);
    onSavingChange?.(true);
    try {
      const result = await window.eco.deleteProvider(deletedId);
      if (!result.ok) {
        if (result.reason === "not_found") {
          setModalError(t("settings.models.providerDeleteNotFound"));
          await refreshSettings();
          return;
        }
        setModalError(
          t("settings.models.providerDeleteInUse", {
            references: result.references
              .map((reference) => formatProviderDeleteReference(reference, t))
              .join(t("settings.models.providerDeleteReferenceSeparator")),
          }),
        );
        return;
      }
      await refreshSettings();
      setModelsCache((current) => {
        const next = { ...current };
        delete next[deletedId];
        return next;
      });
      closeProviderModal();
    } catch (caught) {
      setModalError(providerErrorText(caught, providerForm.apiKey));
    } finally {
      onSavingChange?.(false);
    }
  }

  async function toggleProvider(provider: ProviderConfigView) {
    if (!window.eco) {
      return;
    }
    setPanelError(undefined);
    onSavingChange?.(true);
    try {
      await window.eco.saveProvider({ ...providerToForm(provider), enabled: !provider.enabled });
      await refreshSettings();
    } catch (caught) {
      setPanelError(providerErrorText(caught));
    } finally {
      onSavingChange?.(false);
    }
  }

  async function testCandidate(candidate: CandidateModelView, endpoint: ProviderEndpoint) {
    if (!window.eco || testingProviderKey || providerDirty || !providerForm.enabled ||
        candidate.providerId !== providerForm.id || endpoint.id !== (candidate.endpointId ?? "default")) return;
    const target = endpointAddress(endpoint);
    if (!target) {
      showProviderTestMessage("error", t("candidateModels.invalidAddress"));
      return;
    }
    const origin = safeOrigin(target);
    if (origin !== safeOrigin(providerForm.baseUrl) && endpoint.credentialOrigin !== origin) {
      showProviderTestMessage("error", t("candidateModels.grantRequired", { origin }));
      return;
    }
    const apiCompat = endpoint.apiCompat;
    const billable = isMediaApiCompat(apiCompat);
    if (billable && !window.confirm(t("candidateModels.confirmTest", {
      model: candidate.modelId,
      endpoint: endpointLabel(endpoint),
      address: target,
      sample: t("candidateModels.test." + MEDIA_PROTOCOLS[apiCompat].type),
    }))) return;
    dismissAppMessage();
    setTestingProviderKey(candidate.id);
    const startedAt = performance.now();
    try {
      const result = await window.eco.testCandidateConnection(candidate.id, billable);
      if (result.ok) {
        const duration = formatDurationMs(performance.now() - startedAt);
        showProviderTestMessage("success", t("settings.models.providerTestPassed", {
          provider: providerForm.name,
          model: candidate.modelId + " · " + endpointLabel(endpoint),
          duration,
        }));
      } else {
        showProviderTestMessage("error", providerErrorText(localizeProviderRequestError(result, t)));
      }
    } catch (caught) {
      showProviderTestMessage("error", providerErrorText(caught));
    } finally {
      setTestingProviderKey(null);
    }
  }

  // ChatGPT plan connections are managed from the account page, just like
  // Codex's auth.json. The provider row remains an internal routing object so
  // agents can select its models, but it must not look like a user-created
  // provider that can be edited, deleted, or configured with a base URL.
  const providerOptions = useMemo(
    () => settings.providers.filter((p) => p.id !== "openai" && p.id !== "eco-coding-chatgpt"),
    [settings.providers],
  );
  const filteredProviderOptions = useMemo(() => {
    const query = providerSearchQuery.trim().toLowerCase();
    if (!query) return providerOptions;
    return providerOptions.filter((provider) =>
      [provider.name, provider.baseUrl, provider.defaultModel, provider.authMethod ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [providerOptions, providerSearchQuery]);
  return (
    <div className={activeTab === "compositionParts" ? "runtime-settings" : undefined}>
      {appMessage && (
        <AppMessage kind={appMessage.kind} message={appMessage.message} onDismiss={dismissAppMessage} />
      )}
      {mode === "providerSettings" ? (
        <header className="mcp-page-header settings-page-header-with-action">
          <h1>{t("settings.models.providers")}</h1>
          {syncControl}
        </header>
      ) : (
        <header className="settings-page-header settings-page-header-with-action">
          <h1>{heading ?? t("settings.agentLibrary")}</h1>
          {syncControl}
        </header>
      )}

      {!hideCategoryTabs && (mode !== "providerSettings" || providerSettingsTabItems.length > 1) && (
        <div
          className="models-settings-tabs"
          role="tablist"
          aria-label={t("settings.models.providerCategories")}
        >
          {providerSettingsTabItems.filter(tab => tab.id !== "chatgptAccounts").map((tab) => tab.id === "openaiAccounts" ? (
            <ChatGptTabMenuButton
              key={tab.id}
              activeTab={activeTab}
              tabs={chatgptTabs}
              onSelectTab={setActiveTab}
            />
          ) : (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={activeTab === tab.id ? "models-settings-tab active" : "models-settings-tab"}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.icon ? <img className="models-settings-tab-icon" src={tab.icon} alt="" width="14" height="14" /> : null}
              {tab.id === "providers" && <Settings2 className="models-settings-tab-icon" size={14} aria-hidden="true" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      )}

      {panelError && <p className="settings-form-error mcp-list-error">{panelError}</p>}

      {activeTab === "subagents" && (
        <SubagentSettingsSection
          templates={settings.agentTemplates}
          mcpServers={mcpServers}
          registryDisabled={busy}
          onRegistryChange={refreshSettings}
          onSavingChange={onSavingChange}
        />
      )}

      {activeTab === "providers" && (
        <section className="provider-list-panel providers-list-section">
          <div className="provider-list-hero">
            <div className="provider-list-heading">
              {mode !== "providerSettings" ? <h2>{t("settings.models.providers")}</h2> : null}
              <p>{t("settings.models.providersDescription")}</p>
            </div>
            <button type="button" className="settings-primary-button" disabled={busy} onClick={openCreateProvider}>
              <Plus size={15} />
              {t("settings.models.addProvider")}
            </button>
          </div>

          <div className="provider-list-toolbar">
            <span>{t("settings.models.providerCount", { count: providerOptions.length })}</span>
            <div className="provider-list-search">
              <Search size={14} className="provider-list-search-icon" />
              <input
                type="search"
                value={providerSearchQuery}
                placeholder={t("settings.models.providerSearchPlaceholder")}
                aria-label={t("settings.models.providerSearchAria")}
                onChange={(event) => setProviderSearchQuery(event.target.value)}
              />
              {providerSearchQuery ? (
                <button type="button" aria-label={t("settings.models.providerSearchClear")} onClick={() => setProviderSearchQuery("")}>
                  <X size={13} />
                </button>
              ) : null}
            </div>
          </div>

          {providerOptions.length === 0 ? (
            <div className="provider-list-empty">
              <strong>{t("settings.models.noProviders")}</strong>
              <span>{t("settings.models.providersEmptyHint")}</span>
            </div>
          ) : filteredProviderOptions.length === 0 ? (
            <div className="provider-list-empty">
              <Search size={22} />
              <strong>{t("settings.models.providerSearchEmpty")}</strong>
              <span>{t("settings.models.providerSearchEmptyHint")}</span>
            </div>
          ) : (
            <div className="provider-card-list">
              {filteredProviderOptions.map((provider) => {
                const brand = providerBrandPresentation(provider, t);
                const protocol = providerProtocolPresentation(provider, t);
                const authLabel =
                  provider.authMethod === "oauth"
                    ? "OAuth"
                    : provider.authMethod === "auth_json"
                      ? t("settings.openaiAccounts.codexAuthAgent")
                      : provider.authMethod === "chatgpt_subscription"
                        ? t("settings.models.authChatGPTSubscription")
                        : provider.credentialError || (!provider.hasApiKey && !isLoopbackTarget(provider.baseUrl))
                          ? t("candidateModels.keyPending")
                          : "API Key";
                return (
                  <article key={provider.id} className={`provider-card ${provider.enabled ? "is-enabled" : "is-disabled"}`}>
                    <div className="provider-card-main">
                      <div className="provider-card-avatar">
                        {brand.iconSrc ? (
                          <img src={brand.iconSrc} alt={brand.label} title={brand.label} />
                        ) : (
                          <Globe2 size={18} aria-label={brand.label} />
                        )}
                      </div>
                      <div className="provider-card-identity">
                        <strong title={provider.name}>{provider.name}</strong>
                        <span title={provider.baseUrl}>{authLabel} · {provider.baseUrl}</span>
                      </div>
                      <button
                        type="button"
                        className={`provider-status-badge ${provider.enabled ? "is-enabled" : "is-disabled"}`}
                        onClick={() => void toggleProvider(provider)}
                        disabled={busy}
                        aria-pressed={provider.enabled}
                        title={
                          provider.enabled
                            ? t("settings.models.clickToDisable")
                            : t("settings.models.clickToEnable")
                        }
                      >
                        <i />
                        {provider.enabled ? t("common.enabled") : t("common.disabled")}
                      </button>
                      <div className="provider-card-actions">
                        <button
                          type="button"
                          className="provider-config-button"
                          onClick={() => openEditProvider(provider)}
                          aria-label={t("settings.models.configureProvider", { name: provider.name })}
                          disabled={busy}
                        >
                          <Settings2 size={14} />
                          {t("settings.models.providerConfigure")}
                        </button>
                      </div>
                    </div>
                    <div className="provider-card-meta">
                      <span>
                        {t("settings.models.providerDefaultModel", {
                          model: provider.defaultModel || t("common.notSet"),
                        })}
                      </span>
                      <span className="provider-card-protocol">
                        {t("settings.models.providerEndpointType", { protocol: protocol.label })}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === "openaiAccounts" && (
        <Suspense fallback={<div className="codex-empty-state" role="status" aria-busy="true">{t("common.loading")}</div>}>
          <LazyOpenAIAccountsPanel
            onError={showAppMessageError}
            data={openAIAccountsData}
            onOpenConnection={onOpenConnection}
            projects={projects}
            currentProjectPath={currentProjectPath}
          />
        </Suspense>
      )}

      {activeTab === "claudeLogin" && <ClaudeLoginPanel />}

      {activeTab === "chatgptAccounts" && (
        <ChatGPTSubscriptionAccountsPanel
          {...(initialChatGptAccountId && { initialAccountId: initialChatGptAccountId })}
          {...(onInitialChatGptAccountHandled && { onInitialAccountHandled: onInitialChatGptAccountHandled })}
        />
      )}
      {activeTab === "antigravityAccounts" && (
        <AntigravityAccountsPanel
          available={antigravityAvailable}
          projects={projects}
          currentProjectPath={currentProjectPath}
        />
      )}
      {activeTab === "cursorApiKeys" && (
        <CursorApiKeysPanel
          busy={busy}
          revision={cursorKeysRevision}
          projects={projects}
          currentProjectPath={currentProjectPath}
        />
      )}


      {activeTab === "compositionParts" && (
        <>
          <div
            className="models-settings-tabs"
            role="tablist"
            aria-label={t("settings.models.runtimeConfigCategories")}
          >
            {runtimeConfigTabItems.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={runtimeConfigTab === tab.id}
                className={runtimeConfigTab === tab.id ? "models-settings-tab active" : "models-settings-tab"}
                onClick={() => setRuntimeConfigTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {runtimeConfigTab === "defaults" ? (
            <section className="settings-global-orchestration">
              <div className="settings-global-orchestration-header">
                <div className="settings-global-orchestration-heading">
                  <span className="settings-global-orchestration-icon" aria-hidden>
                    <Globe2 size={18} strokeWidth={1.8} />
                  </span>
                  <div>
                    <h3>{t("settings.models.resources.globalOrchestration")}</h3>
                    <p>{t("settings.models.resources.globalOrchestrationHint")}</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="settings-global-orchestration-reset"
                  title={t("settings.models.resources.clearGlobalOrchestration")}
                  aria-label={t("settings.models.resources.clearGlobalOrchestration")}
                  disabled={busy || !defaultOrchestrationSelection}
                  onClick={() => {
                    setDefaultOrchestrationDraft({
                      mainPrompt: { mode: "builtin" },
                      subagents: { mode: "none" },
                    });
                    void Promise.resolve(onDefaultOrchestrationSelectionChange?.(undefined)).catch(
                      (error) => {
                        setPanelError(error instanceof Error ? error.message : String(error));
                      },
                    );
                  }}
                >
                  <Eraser size={17} aria-hidden />
                </button>
              </div>
              <div className="settings-global-orchestration-list">
                {onDefaultModelHarnessChange && (
                  <label className="settings-global-orchestration-row">
                    <span className="settings-global-orchestration-label">{t("settings.defaultAgent.runtimeSection")}</span>
                    <ComposerFieldSelect
                      value={defaultCoreKind ?? "codex"}
                      disabled={busy}
                      onChange={(value) => {
                        if (isOrchestrationHarness(value)) onDefaultModelHarnessChange(value);
                      }}
                    >
                      <option value="codex">Codex</option>
                      <option value="claude">Claude</option>
                      <option value="pi">Pi</option>
                    </ComposerFieldSelect>
                  </label>
                )}
                <div className="settings-global-orchestration-row">
                  <MainModelControl
                    key={defaultCoreKind}
                    model={defaultOrchestrationDraft.mainModel}
                    coreKind={defaultCoreKind}
                    disabled={busy}
                    invalid={false}
                    invalidLabel={t("settings.models.resources.missingMainAgentHint")}
                    onAddProvider={openCreateProvider}
                    onSelect={(mainModel) => updateDefaultOrchestrationDraft({ mainModel })}
                  />
                </div>
                <div className="settings-global-orchestration-row">
                  <ModelFieldLabel className="settings-global-orchestration-label"
                    label={t("composer.route.auxiliaryModel")}
                    hint={t("composer.route.auxiliaryModelHint")} />
                  <StatelessModelControl
                    value={defaultAuxiliaryModel} purpose="auxiliary"
                    mainModel={defaultOrchestrationDraft.mainModel}
                    disabled={busy}
                    onManageAccounts={() => setActiveTab("chatgptAccounts")}
                    onAddProvider={() => setActiveTab("providers")}
                    onChange={selectDefaultAuxiliaryModel}
                  />
                </div>
                <div className="settings-global-orchestration-row">
                  <ModelFieldLabel className="settings-global-orchestration-label"
                    label={t("composer.route.approvalModel")}
                    hint={t("composer.route.approvalModelHint")} />
                  <StatelessModelControl
                    value={defaultApprovalModel} purpose="approval"
                    mainModel={defaultOrchestrationDraft.mainModel}
                    disabled={busy}
                    onManageAccounts={() => setActiveTab("chatgptAccounts")}
                    onAddProvider={() => setActiveTab("providers")}
                    onChange={selectDefaultApprovalModel}
                  />
                </div>
                <div className="settings-global-orchestration-row">
                  <ModelFieldLabel className="settings-global-orchestration-label"
                    label={t("composer.route.visionModel")}
                    hint={t("composer.route.visionModelHint")} />
                  <StatelessModelControl
                    value={defaultVisionModel} purpose="vision"
                    mainModel={defaultOrchestrationDraft.mainModel}
                    disabled={busy}
                    onManageAccounts={() => setActiveTab("chatgptAccounts")}
                    onAddProvider={() => setActiveTab("providers")}
                    onChange={selectDefaultVisionModel}
                  />
                </div>
                <label className="settings-global-orchestration-row">
                  <span className="settings-global-orchestration-label">{t("composer.route.prompt")}</span>
                  <ComposerFieldSelect
                    value={
                      defaultOrchestrationDraft.mainPrompt.mode === "builtin"
                        ? "__builtin__"
                        : defaultOrchestrationDraft.mainPrompt.promptId
                    }
                    disabled={busy}
                    onChange={(value) =>
                      updateDefaultOrchestrationDraft({
                        mainPrompt:
                          value === "__builtin__"
                            ? { mode: "builtin" }
                            : { mode: "custom_append", promptId: value },
                      })
                    }
                  >
                    <option value="__builtin__">{t("composer.route.defaultBuiltinPrompt")}</option>
                    {settings.mainAgentPrompts
                      .filter((prompt) => prompt.mode === "custom_append")
                      .map((prompt) => (
                        <option key={prompt.id} value={prompt.id}>
                          {prompt.name}
                        </option>
                      ))}
                  </ComposerFieldSelect>
                </label>
                <label className="settings-global-orchestration-row">
                  <span className="settings-global-orchestration-label">
                    {t("composer.route.subagentOrchestration")}
                  </span>
                  <ComposerFieldSelect
                    value={
                      defaultOrchestrationDraft.subagents.mode === "none"
                        ? "__none__"
                        : defaultOrchestrationDraft.subagents.orchestrationId
                    }
                    disabled={busy}
                    searchable
                    searchPlaceholder={t("composer.fieldSelect.searchSubagent")}
                    onChange={(value) =>
                      updateDefaultOrchestrationDraft({
                        subagents:
                          value === "__none__"
                            ? { mode: "none" }
                            : { mode: "orchestration", orchestrationId: value },
                      })
                    }
                  >
                    <option value="__none__">{t("composer.route.noSubagents")}</option>
                    {settings.subagentOrchestrations.map((orchestration) => (
                      <option key={orchestration.id} value={orchestration.id}>
                        {orchestration.name} ({orchestration.agents.length})
                      </option>
                    ))}
                  </ComposerFieldSelect>
                </label>
              </div>
            </section>
          ) : (
            <AgentCompositionResourcesSection
              settings={settings}
              mainModel={defaultOrchestrationDraft.mainModel}
              mcpServers={mcpServers}
              busy={busy}
              activeScope={runtimeConfigTab}
              onRegistryChange={refreshSettings}
              onSavingChange={onSavingChange}
              onErrorMessage={(message: string) => showProviderTestMessage("error", message)}
            />
          )}
        </>
      )}

      {providerModalOpen && (
        <ProviderEditorModal
          form={providerForm}
          setForm={setProviderForm}
          hasExistingApiKey={activeProvider?.hasApiKey ?? false}
          credentialError={Boolean(activeProvider?.credentialError)}
          providerDirty={providerDirty}
          models={modalCache?.models ?? []}
          modelsLoading={loadingProviderId === modalProviderId}
          modelsError={modalCache?.error}
          loadModelSpecs={loadModelSpecs}
          modelsDevOptions={modelsDevOptions}
          modelsDevLoading={modelsDevLoading}
          error={modalError}
          testingModelKey={testingProviderKey}
          busy={busy || providerSaving}
          onClose={closeProviderModal}
          onSave={(options) => saveProvider(options)}
          onDelete={() => void deleteProvider()}
          onRefreshModels={() => void fetchModels()}
          onTestCandidate={testCandidate}
          onCandidatesChanged={() => void refreshSettings().catch((cause) => setModalError(providerErrorText(cause)))}
        />
      )}

    </div>
  );
});

function ProviderEditorModal({
  form,
  setForm,
  hasExistingApiKey,
  credentialError,
  providerDirty,
  models,
  modelsLoading,
  modelsError,
  loadModelSpecs,
  onCandidatesChanged,
  modelsDevOptions,
  modelsDevLoading,
  error,
  testingModelKey,
  busy,
  onClose,
  onSave,
  onDelete,
  onRefreshModels,
  onTestCandidate,
}: {
  form: ProviderConfigInput;
  setForm: Dispatch<SetStateAction<ProviderConfigInput>>;
  hasExistingApiKey: boolean;
  credentialError: boolean;
  providerDirty: boolean;
  models: UpstreamModelOption[];
  modelsLoading: boolean;
  modelsError?: string | undefined;
  loadModelSpecs: () => void;
  onCandidatesChanged: () => void;
  modelsDevOptions: readonly ModelsDevModelOption[];
  modelsDevLoading: boolean;
  error?: string | undefined;
  testingModelKey?: string | null | undefined;
  busy?: boolean | undefined;
  onClose: () => void;
  onSave: (options?: { closeOnSuccess?: boolean }) => Promise<ProviderConfigView | undefined>;
  onDelete: () => void;
  onRefreshModels: () => void;
  onTestCandidate: (candidate: CandidateModelView, endpoint: ProviderEndpoint) => void;
}) {
  const { t } = useTranslation();
  const isEditing = Boolean(form.id);
  const title = isEditing
    ? t("settings.models.provider.editTitle", {
        name: form.name.trim() || t("settings.models.providerFallback"),
      })
    : t("settings.models.provider.createTitle");
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    () => findPresetForForm(form)?.id ?? null,
  );
  // Editing starts with the candidate panel visible; creating starts form-only
  // and reveals the panel right after the first save.
  const [candidatesPanelOpen, setCandidatesPanelOpen] = useState(() => Boolean(form.id));
  // 编辑候选模型时，左侧服务商表单让位给编辑区（DOM 保留，只靠 CSS 收起）。
  const [editingCandidate, setEditingCandidate] = useState<CandidateModelView | null>(null);
  const [candidateRefreshToken, setCandidateRefreshToken] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [candidateSaveError, setCandidateSaveError] = useState<string | undefined>(undefined);
  const [candidatePending, setCandidatePending] = useState(false);
  const [candidateBusy, setCandidateBusy] = useState(false);
  const modalBusy = Boolean(busy || testingModelKey || candidateBusy);
  const candidateEditorRef = useRef<CandidateModelEditorHandle>(null);
  const prefersReducedMotion = useReducedMotion();
  const activePreset = selectedPresetId ? getProviderPresetById(selectedPresetId) : undefined;
  const apiCompat = form.apiCompat ?? "anthropic";
  const formError = error ?? (editingCandidate ? undefined : candidateSaveError);
  const endpoints = candidateEndpoints(form, t("candidateModels.defaultEndpoint"));
  const providerUnavailable = credentialError
    ? t("candidateModels.credentialError")
    : !form.enabled ? t("candidateModels.providerDisabled")
    : !hasExistingApiKey && (form.authMethod ?? "api_key") === "api_key" && !isLoopbackTarget(form.baseUrl)
      ? t("candidateModels.keyMissing") : undefined;

  function setAddress(next: ProviderConfigInput) {
    // Consent is tied to the original provider, not transferable when a preset changes.
    if (safeOrigin(next.baseUrl) !== safeOrigin(form.baseUrl)) {
      next.endpoints = (next.endpoints ?? []).map(({ credentialOrigin: _origin, ...endpoint }) => endpoint);
    }
    setForm(next);
  }

  async function handleSaveProvider() {
    setCandidateSaveError(undefined);
    try {
      if (candidatePending || modalBusy) return;
      if (candidateEditorRef.current) {
        await candidateEditorRef.current.savePendingEdits();
        onClose();
        return;
      }
      if (isEditing && !providerDirty) {
        onClose();
        return;
      }
      // On create: save and stay open so candidate models can be added immediately.
      // On edit: save and close.
      await onSave({ closeOnSuccess: isEditing });
    } catch (caught) {
      setCandidateSaveError(providerErrorText(caught));
    }
  }

  useEffect(() => {
    // Candidate models are the primary place to pick/test models —
    // reveal the panel as soon as a provider exists (edit, or right after first save).
    if (form.id) {
      setCandidatesPanelOpen(true);
    }
  }, [form.id]);

  const selectedPreset = selectedPresetId ? getProviderPresetById(selectedPresetId) : undefined;
  // ChatGPT OAuth is a built-in account connection, not a provider preset
  // users create manually. It is kept in the preset catalogue for migration
  // and matching existing records, but never offered in the editor.
  const visiblePresets = MAINSTREAM_PROVIDER_PRESETS
    .filter((preset) => preset.id !== "chatgpt-subscription")
    .map((preset) => preset.id === "bailian" ? { ...preset, name: t("candidateModels.bailian") } : preset);
  const selectedPresetVariants = selectedPreset ? getProviderPresetEndpointVariants(selectedPreset) : [];
  const endpointOptions = selectedPresetVariants.length > 0 ? selectedPresetVariants : allProtocolOptions;
  const endpointDisabled = busy || endpointOptions.length <= 1;

  function handleApiCompatChange(nextApiCompat: NonNullable<ProviderConfigInput["apiCompat"]>) {
    if (selectedPreset) {
      const variant = findPresetEndpointVariant(selectedPreset, nextApiCompat);
      if (!variant) {
        return;
      }
      setForm((current) => ({
        ...current,
        apiCompat: variant.apiCompat,
        requestPath: variant.requestPath,
        version: variant.version ?? selectedPreset.version,
      }));
      return;
    }
    setForm((current) => ({
      ...current,
      apiCompat: nextApiCompat,
      version: protocolDefaults(nextApiCompat, current.version).version,
      ...(!isChatApiCompat(nextApiCompat) ? { defaultModel: "" } : {}),
    }));
  }

  return (
    <div className="settings-modal-backdrop">
      <button
        type="button"
        className="settings-modal-backdrop-close"
        onClick={onClose}
        aria-label={t("common.close")}
        title={t("common.close")}
        disabled={modalBusy}
      />
      <div
        className={`settings-modal settings-modal-provider-editor${candidatesPanelOpen ? " is-candidates-open" : ""}${
          editingCandidate ? " is-candidate-editing" : ""
        }`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="provider-modal-title"
      >
        <header className="settings-modal-header">
          <h2 id="provider-modal-title" className="settings-modal-title">
            {title}
          </h2>
          <div className="settings-modal-header-actions">
            {form.id ? (
              <button
                type="button"
                className={`candidate-panel-toggle${candidatesPanelOpen ? " is-open" : ""}`}
                onClick={() => {
                  if (candidatesPanelOpen) {
                    setEditingCandidate(null);
                  }
                  setCandidatesPanelOpen((v) => !v);
                }}
                disabled={modalBusy || candidatePending}
                aria-expanded={candidatesPanelOpen}
                title={
                  candidatesPanelOpen
                    ? t("settings.models.provider.collapseCandidates")
                    : t("settings.models.provider.expandCandidates")
                }
              >
                <ChevronRight size={14} className="candidate-panel-toggle-icon" aria-hidden />
                {t("settings.models.candidateModels")}
              </button>
            ) : null}
            <button
              type="button"
              className="mcp-icon-button"
              onClick={onClose}
              aria-label={t("common.close")}
              title={t("common.close")}
              disabled={modalBusy}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="provider-modal-layout">
          <div
            className="provider-modal-form-main settings-modal-body mcp-editor-form models-editor-form"
            inert={editingCandidate || modalBusy || candidatePending ? true : undefined}
          >
            <section className="provider-form-section">
              <h3 className="provider-form-section-title">{t("settings.models.provider.basicInfo")}</h3>
              <div className="mcp-field models-provider-preset-field">
                <span className="mcp-field-label">{t("settings.models.provider.preset")}</span>
                <ProviderPresetTabs
                  presets={visiblePresets}
                  {...(selectedPresetId === null ? {} : { activePresetId: selectedPresetId })}
                  {...(busy === undefined ? {} : { disabled: busy })}
                  onSelectManual={() => setSelectedPresetId(null)}
                  onSelectPreset={(preset) => {
                    setSelectedPresetId(preset.id);
                    setAddress(applyProviderPreset(form, preset));
                  }}
                />
              </div>

              <label className="mcp-field">
                <span className="mcp-field-label">{t("settings.models.provider.name")}</span>
                <input
                  className="mcp-field-input"
                  value={form.name}
                  onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                />
              </label>

              <label className="mcp-field models-toggle-field provider-enable-row">
                <span className="mcp-field-label">{t("settings.models.provider.enable")}</span>
                <Switch
                  size="sm"
                  title={form.enabled ? t("common.enabled") : t("common.disabled")}
                  checked={form.enabled}
                  disabled={busy}
                  onCheckedChange={(checked) => setForm((current) => ({ ...current, enabled: checked }))}
                  aria-label={form.enabled ? t("common.enabled") : t("common.disabled")}
                />
              </label>
            </section>

            <section className="provider-form-section">
              <h3 className="provider-form-section-title">{t("settings.models.provider.authMethod")}</h3>
              {form.authMethod === "chatgpt_subscription" ? (
                <p className="mcp-field-hint">{t("settings.models.subscriptionAuthHint")}</p>
              ) : (
                <label className="mcp-field">
                <span className="models-provider-label-row">
                  <span className="mcp-field-label">{t("settings.models.provider.apiKey")}</span>
                  {activePreset ? (
                    <a
                      className="models-provider-inline-link"
                      href={activePreset.apiKeyUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <LinkIcon size={12} />
                      {t("settings.models.provider.createKey")}
                    </a>
                  ) : null}
                </span>
                <input
                  className="mcp-field-input"
                  type="password"
                  autoComplete="new-password"
                  value={form.apiKey ?? ""}
                  placeholder={hasExistingApiKey ? "••••••" : undefined}
                  onChange={(event) => setForm((current) => ({ ...current, apiKey: event.target.value }))}
                />
                {credentialError && !(form.apiKey ?? "").trim() ? (
                  <span className="provider-form-error" role="alert">{t("candidateModels.credentialError")}</span>
                ) : hasExistingApiKey && !(form.apiKey ?? "").trim() ? (
                  <span className="mcp-field-hint">{t("settings.models.provider.keepKey")}</span>
                ) : null}
                </label>
              )}
            </section>

            <section className="provider-form-section">
              <h3 className="provider-form-section-title">{t("settings.models.provider.connection")}</h3>
              {form.authMethod === "chatgpt_subscription" ? (
                <div className="provider-fixed-connection">
                  <div>
                    <span>{t("settings.models.subscriptionFixedEndpoint")}</span>
                    <strong>https://api.openai.com/v1/responses</strong>
                  </div>
                  <p>{t("settings.models.subscriptionFixedEndpointHint")}</p>
                </div>
              ) : (
                <>
                <label className="mcp-field">
                  <span className="mcp-field-label">baseURL</span>
                  <input
                    className="mcp-field-input"
                    value={form.baseUrl}
                    placeholder="https://api.deepseek.com"
                    onChange={(event) => setAddress({ ...form, baseUrl: event.target.value })}
                  />
                </label>

                <div className="mcp-field models-provider-endpoint-row">
                  <span className="mcp-field-label">{t("settings.models.provider.endpoint")}</span>
                  <div className="models-provider-endpoint-stack">
                    <EndpointCompatSelect
                      options={endpointOptions}
                      activeApiCompat={apiCompat}
                      onChange={handleApiCompatChange}
                      disabled={endpointDisabled}
                    />
                    <input
                      className="mcp-field-input models-provider-request-path-input"
                      value={form.requestPath ?? ""}
                      placeholder={requestPathPlaceholderForApiCompat(apiCompat)}
                      disabled={busy}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, requestPath: event.target.value }))
                      }
                    />
                  </div>
                </div>

                {apiCompat.startsWith("doubao_")
                  ? <span className="mcp-field-hint">{t("candidateModels.noVersion")}</span>
                  : <label className="mcp-field">
                  <span className="mcp-field-label">{t("settings.models.provider.version")}</span>
                  <input
                    className="mcp-field-input"
                    value={form.version ?? "v1"}
                    placeholder="v1"
                    disabled={busy}
                    onChange={(event) => setForm((current) => ({ ...current, version: event.target.value }))}
                  />
                  <span className="mcp-field-hint">{t("settings.models.provider.versionHint")}</span>
                </label>}
                </>
              )}
            </section>

            <section className="provider-form-section provider-advanced-section">
              <button
                type="button"
                className="provider-advanced-toggle"
                aria-expanded={advancedOpen}
                aria-controls="provider-advanced-body"
                onClick={() => setAdvancedOpen((v) => !v)}
              >
                <span>{t("settings.models.provider.advanced")}</span>
                <ChevronDown size={15} className="provider-advanced-toggle-icon" aria-hidden />
              </button>
              <AnimatePresence initial={false}>
                {advancedOpen ? (
                  <motion.div
                    key="provider-advanced-body"
                    id="provider-advanced-body"
                    className="provider-advanced-body"
                    initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={
                      prefersReducedMotion ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.34 }
                    }
                  >
                    {form.authMethod === "chatgpt_subscription" ? (
                      <div className="provider-account-proxy-note">
                        <Network size={15} />
                        <span>{t("settings.models.subscriptionProxyHint")}</span>
                      </div>
                    ) : (
                      <label className="mcp-field">
                        <span className="mcp-field-label">{t("settings.models.provider.upstreamProxy")}</span>
                        <input
                          className="mcp-field-input"
                          type={form.upstreamProxyUrl?.includes("@") ? "password" : "text"}
                          autoComplete="off"
                          value={form.upstreamProxyUrl ?? ""}
                          placeholder="socks5://127.0.0.1:7890"
                          disabled={busy}
                          onChange={(event) =>
                            setForm((current) => ({ ...current, upstreamProxyUrl: event.target.value }))
                          }
                        />
                        <span className="mcp-field-hint">
                          {t("settings.models.provider.upstreamProxyHint")}
                        </span>
                      </label>
                    )}
                    <label className="mcp-field">
                      <span className="mcp-field-label">{t("settings.models.provider.tokenCountMode")}</span>
                      <CustomSelect
                        className="mcp-field-input"
                        value={form.tokenCountMode ?? "provider_native"}
                        disabled={busy}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            tokenCountMode: event.target.value as NonNullable<
                              ProviderConfigInput["tokenCountMode"]
                            >,
                          }))
                        }
                      >
                        <option value="provider_native">
                          {t("settings.models.provider.nativeCount")}
                        </option>
                        <option value="anthropic_messages">
                          {t("settings.models.provider.anthropicCount")}
                        </option>
                        <option value="openai_responses">OpenAI /v1/responses/input_tokens</option>
                        <option value="llama_tokenize">llama.cpp /apply-template + /tokenize</option>
                      </CustomSelect>
                      <span className="mcp-field-hint">{t("settings.models.provider.tokenCountHint")}</span>
                    </label>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </section>

          </div>

          {/* 候选模型编辑区：服务商表单让位（不卸载，表单状态不丢），列表保持原位可切换。 */}
          {form.id && editingCandidate ? (
            <CandidateModelEditor
              key={editingCandidate.id}
              ref={candidateEditorRef}
              providerId={form.id}
              error={candidateSaveError}
              onSavingChange={setCandidateBusy}
              candidate={editingCandidate}
              endpoints={endpoints}
              modelsDevOptions={modelsDevOptions}
              modelsDevLoading={modelsDevLoading}
              busy={busy}
              onClose={() => { setCandidateSaveError(undefined); setEditingCandidate(null); }}
              onSaved={() => {
                setCandidateSaveError(undefined);
                setEditingCandidate(null);
                onCandidatesChanged();
                setCandidateRefreshToken((v) => v + 1);
              }}
              onError={(message) => setCandidateSaveError(message)}
            />
          ) : null}
          {form.id ? (
            <CandidateModelPanel
              endpoints={endpoints}
              providerDirty={providerDirty}
              hasExistingApiKey={hasExistingApiKey}
              providerUnavailable={providerUnavailable}
              onSaveProvider={async () => {
                if (await onSave({ closeOnSuccess: false })) setCandidateRefreshToken((value) => value + 1);
              }}
              onDraftChange={setCandidatePending}
              onSavingChange={setCandidateBusy}
              onCandidatesChanged={onCandidatesChanged}
              endpointEditor={(form.authMethod ?? "api_key") === "api_key" ? (candidates, locked) => (
                <ProviderEndpointEditor
                  endpoints={form.endpoints ?? []}
                  candidates={candidates}
                  baseUrl={form.baseUrl}
                  disabled={locked}
                  onChange={(endpoints) => setForm((current) => ({ ...current, endpoints }))}
                />
              ) : undefined}
              providerId={form.id}
              models={models}
              modelsError={modelsError}
              modelsLoading={modelsLoading}
              busy={busy || (Boolean(editingCandidate) && candidateBusy)}
              testingModelKey={testingModelKey}
              refreshToken={candidateRefreshToken}
              editingCandidateId={editingCandidate?.id ?? null}
              onEndpointChanged={(updated) => setEditingCandidate((editing) =>
                editing?.id === updated.id ? updated : editing)}
              onRefreshModels={onRefreshModels}
              onTestModel={onTestCandidate}
              onEditCandidate={(candidate) => {
                if (candidateEditorRef.current?.hasPendingEdits() && !window.confirm(t("candidateModels.discard"))) return;
                setCandidateSaveError(undefined);
                const current = endpoints.find((entry) => entry.id === (candidate.endpointId ?? "default"));
                if (isChatApiCompat(current?.apiCompat)) loadModelSpecs();
                setEditingCandidate(candidate);
              }}
              onCandidateDeleted={(candidateId) => {
                setEditingCandidate((current) => (current?.id === candidateId ? null : current));
              }}
            />
          ) : null}
        </div>

        {formError && (
          <div className="provider-form-error provider-modal-error" role="alert">{formError}</div>
        )}
        <footer className="settings-modal-footer settings-modal-footer-split">
          {isEditing ? (
            <button type="button" className="mcp-uninstall-button" onClick={onDelete} disabled={modalBusy || candidatePending || Boolean(editingCandidate)}>
              <Trash2 size={16} />
              {t("common.delete")}
            </button>
          ) : (
            <span />
          )}
          <div className="settings-modal-footer-actions">
            <button type="button" className="settings-modal-cancel" onClick={onClose} disabled={modalBusy}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="mcp-save-button"
              disabled={modalBusy || candidatePending}
              onClick={() => void handleSaveProvider()}
            >
              {isEditing ? t("common.save") : t("settings.models.provider.saveAndAdd")}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function formatProviderDeleteReference(
  reference: ProviderDeleteReference,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  const key = {
    route_profile: "settings.models.providerDeleteReference.routeProfile",
    subagent_orchestration: "settings.models.providerDeleteReference.subagentOrchestration",
    active_thread: "settings.models.providerDeleteReference.activeThread",
    candidate_binding: "candidateModels.bindingReference",
  }[reference.kind];
  return t(key, { name: reference.kind === "candidate_binding" ? referenceLabel(reference.name, t) : reference.name });
}

function localizeProviderRequestError(
  error: ProviderRequestError,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  switch (error.errorCode) {
    case "provider_not_found":
      return t("settings.models.providerNotFound", {
        id: error.providerId || t("settings.models.providerFallback"),
      });
    case "provider_base_url_missing":
      return t("settings.models.providerBaseUrlMissing", {
        name: error.providerName || t("settings.models.providerFallback"),
      });
    case "base_url_missing":
      return t("settings.models.baseUrlRequired");
    default:
      return error.error || t("settings.models.testFailed");
  }
}

function providerToForm(provider?: ProviderConfigView): ProviderConfigInput {
  const form: ProviderConfigInput = {
    endpoints: provider?.endpoints ?? [],
    name: provider?.name ?? "Anthropic compatible",
    baseUrl: provider?.baseUrl ?? "https://api.anthropic.com",
    requestPath: provider?.requestPath ?? "",
    version: provider?.version ?? "v1",
    apiCompat: provider?.apiCompat ?? "anthropic",
    tokenCountMode: provider?.tokenCountMode ?? "provider_native",
    apiKey: "",
    ...(provider?.authMethod ? { authMethod: provider.authMethod } : {}),
    ...(provider?.credentialPoolId ? { credentialPoolId: provider.credentialPoolId } : {}),
    upstreamProxyUrl: provider?.upstreamProxyUrl ?? "",
    defaultModel: provider?.defaultModel ?? "",
    enabled: provider?.enabled ?? true,
  };
  if (provider) {
    form.id = provider.id;
  }
  return form;
}
