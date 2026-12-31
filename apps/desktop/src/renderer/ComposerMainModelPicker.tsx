import "./user-error-details.css";
import { getUserFacingError, formatUserFacingError } from "./user-facing-error";
import { formatModelDisplayName } from "../shared/model-id";
import { ComposerHoverTooltip } from "./ComposerHoverTooltip";
import { withCodexLoginAccount } from "../shared/codex-auth-thread";
import { Check, ChevronDown, CircleHelp, Plus, Search, Settings2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { CandidateModelView, CommitModelOptionView, ModelRef, ThinkingEffort } from "../shared/ipc";
import type { CodexModelCatalogSnapshot } from "../shared/models";
import type { OpenAIAccountQuota } from "../shared/openai-account";
import { resolveConfiguredProviderBrandLogo } from "../shared/provider-brand-logo";
import { ComposerAbovePanel } from "./ComposerAbovePanel";
import { ComposerModelPickerTopbar, type ComposerHarnessControl } from "./ComposerHarnessPicker";
import { ComposerThinkingEffortControl } from "./ComposerThinkingEffortControl";
import { FastModeIcon } from "./FastModeIcon";
import { ComposerModelLabel, formatComposerModelName } from "./ComposerModelLabel";
import { ComposerModelPickerHeading } from "./ComposerModelPickerHeading";
import { codexPickerQuotaEntries, ModelPickerAccountQuota } from "./ModelPickerAccountQuota";

type Source = "login" | "oauth" | string;
type PickerPurpose = "main" | "assistant" | "subagent" | "auxiliary" | "vision" | "approval";
export function modelPickerAccountMode(source: Source, purpose: PickerPurpose): "select" | "inherit" | "none" {
  if (source === "oauth") return "select";
  if (source === "login") return purpose === "subagent" ? "inherit" : (purpose === "main" || purpose === "assistant") ? "select" : "none";
  return "none";
}
export function canEditProviderInPicker(providerId: string, managedCatalog: boolean): boolean {
  return !managedCatalog && providerId !== "login" && providerId !== "oauth";
}
type PickerDataKey = "custom" | "loginAccounts" | "oauthAccounts" | "loginModels";
type Account = { id: string; name: string; available?: boolean; statusLabel?: string; quota?: OpenAIAccountQuota | undefined; quotaError?: string | undefined };
type PickerModel = { id: string; name: string; candidateModelId?: string;
  supportsFast?: boolean;
  supportsPersistent?: boolean;
  reasoningEfforts?: ThinkingEffort[]; reasoningUnknown?: boolean; unsupportedCatalogEfforts?: string[] };
export type ComposerModelProviderOption = { id: Source; name: string; color?: string; icon?: string; models: PickerModel[] };
const THINKING_EFFORTS: readonly ThinkingEffort[] = ["off", "low", "medium", "high", "xhigh", "max"];
function catalogThinkingEfforts(levels: readonly string[]): ThinkingEffort[] {
  return [...new Set(levels.map((value) => value === "none" ? "off" : value)
    .filter((value): value is ThinkingEffort => THINKING_EFFORTS.includes(value as ThinkingEffort)))];
}

export function resolvePickerThinkingEffort(
  current: ThinkingEffort | undefined,
  supported: readonly ThinkingEffort[],
): ThinkingEffort | undefined {
  if (current && supported.includes(current)) return current;
  return supported.includes("low") ? "low" : supported[0];
}

export function thinkingEffortsForModel(entry: PickerModel | undefined,
  capabilities: Record<string, CandidateModelView>): readonly ThinkingEffort[] {
  if (!entry || entry.reasoningUnknown) return [];
  if (entry.reasoningEfforts) return entry.reasoningEfforts;
  if (entry.candidateModelId) {
    const capability = capabilities[entry.candidateModelId];
    if (!capability || capability.resolvedSupportsReasoning === false) return [];
  }
  return THINKING_EFFORTS;
}

export function associateOAuthModelEfforts(
  models: readonly PickerModel[],
  catalog: readonly { modelId: string; reasoningEfforts: string[] }[],
): PickerModel[] {
  const byId = new Map(catalog.map((entry) => [entry.modelId, entry]));
  return models.map((model) => {
    const entry = byId.get(model.id);
    if (!entry || entry.reasoningEfforts.length === 0) {
      return { ...model, reasoningEfforts: [], reasoningUnknown: true };
    }
    const reasoningEfforts = catalogThinkingEfforts(entry.reasoningEfforts);
    const unsupportedCatalogEfforts = entry.reasoningEfforts.filter((value) =>
      !THINKING_EFFORTS.includes((value === "none" ? "off" : value) as ThinkingEffort));
    return { ...model, reasoningEfforts, reasoningUnknown: reasoningEfforts.length === 0,
      unsupportedCatalogEfforts };
  });
}

export function buildMainModelProviderOptions(
  candidates: readonly CommitModelOptionView[],
  loginModels: readonly { modelId: string; displayName: string; reasoningEfforts?: string[]; supportsFast?: boolean }[],
  includeLogin: boolean,
  includeOAuth = true,
  allowedCustomProviderIds?: ReadonlySet<string>,
  eligibleCandidateIds?: ReadonlySet<string>,
  assistantCandidateLabels?: ReadonlyMap<string,string>,
): ComposerModelProviderOption[] {
  const custom = new Map<string, ComposerModelProviderOption>();
  for (const candidate of candidates) {
    if (!candidate.candidateModelId || candidate.providerId === "openai" ||
      candidate.providerId === "eco-coding-chatgpt") continue;
    if (allowedCustomProviderIds && !allowedCustomProviderIds.has(candidate.providerId)) continue;
    if (eligibleCandidateIds && !eligibleCandidateIds.has(candidate.candidateModelId)) continue;
    let provider = custom.get(candidate.providerId);
    if (!provider) {
      const icon = resolveConfiguredProviderBrandLogo({
        name: candidate.providerName,
        baseUrl: candidate.providerBaseUrl,
        apiCompat: candidate.providerApiCompat,
      })?.iconSrc;
      provider = { id: candidate.providerId, name: candidate.providerName,
        color: candidate.providerColor,
        ...(icon ? { icon } : {}),
        models: [] };
      custom.set(candidate.providerId, provider);
    }
    provider.models.push({ id: candidate.modelId, name: assistantCandidateLabels?.get(candidate.candidateModelId) ?? candidate.modelLabel,
      candidateModelId: candidate.candidateModelId });
  }
  return [
    ...custom.values(),
    ...(includeLogin ? [{ id: "login", name: "ChatGPT Login", icon: "./provider-icons/openai.svg",
      models: loginModels.map((entry) => ({
      id: entry.modelId, name: entry.displayName,
      ...(entry.supportsFast !== undefined ? { supportsFast: entry.supportsFast } : {}),
      ...(entry.reasoningEfforts?.includes("persistent") ? { supportsPersistent: true } : {}),
      ...(entry.reasoningEfforts ? { reasoningEfforts: catalogThinkingEfforts(entry.reasoningEfforts) } : {}),
    })) }] : []),
    ...(includeOAuth ? [{ id: "oauth", name: "ChatGPT OAuth", icon: "./provider-icons/openai.svg", models: [] }] : []),
  ];
}

export function shouldAutoFetchCodexCatalog(catalog: CodexModelCatalogSnapshot): boolean {
  return catalog.status.fetchedAt === undefined && catalog.models.length === 0;
}

export function ComposerMainModelPicker({
  anchorRef,
  model,
  coreKind,
  disabled,
  readOnly = false,
  invalid = false,
  invalidLabel,
  onSelect,
  onAddProvider,
  quickConnectLabel,
  addProviderInListLabel,
  addProviderInListAriaLabel,
  onEditProvider,
  openRequest = 0,
  initialOpen = false,
  panelZIndex,
  purpose = "main",
  compactLabel = false,
  showTooltip = true,
  includeOAuth = true,
  allowedCustomProviderIds,
  eligibleCandidateIds,
  assistantCandidateIds,
  assistantCandidateLabels,
  initialCustomProviderId,
  initialLoginAccountId,
  initialOAuthAccountId,
  mainAccountId,
  onClear,
  onManageAccounts,
  allowModelRefresh = true,
  localCatalogOnly = false,
  allowLogin = true,
  clearLabel,
  emptyLabel,
  providerOptions,
  harness,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  model?: ModelRef | undefined;
  coreKind: string;
  panelZIndex?: number | undefined;
  purpose?: PickerPurpose;
  /** Composer toolbar reserves its label for the model and thinking effort. */
  compactLabel?: boolean;
  showTooltip?: boolean;
  includeOAuth?: boolean;
  allowedCustomProviderIds?: ReadonlySet<string> | undefined;
  eligibleCandidateIds?: ReadonlySet<string> | undefined;
  /** Exact currently authorized custom candidates; Login remains available to Codex. */
  assistantCandidateIds?: ReadonlySet<string> | undefined;
  assistantCandidateLabels?: ReadonlyMap<string,string> | undefined;
  initialCustomProviderId?: string | undefined;
  /** Initial unsaved Codex authorization; never overrides an existing ModelRef. */
  initialLoginAccountId?: string | undefined;
  /** Initial OAuth account when pre-selected outside the picker; never overrides an existing ModelRef. */
  initialOAuthAccountId?: string | undefined;
  mainAccountId?: string | undefined;
  onClear?: (() => void | Promise<void>) | undefined;
  onManageAccounts?: (() => void) | undefined;
  allowModelRefresh?: boolean;
  localCatalogOnly?: boolean;
  allowLogin?: boolean;
  clearLabel?: string | undefined;
  emptyLabel?: string | undefined;
  /** A caller-owned catalog whose accounts are managed outside the Composer. */
  providerOptions?: readonly ComposerModelProviderOption[] | undefined;
  harness?: ComposerHarnessControl | undefined;
  openRequest?: number;
  initialOpen?: boolean;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  invalid?: boolean | undefined;
  invalidLabel?: string | undefined;
  onSelect: (model: ModelRef) => void | Promise<void>;
  onAddProvider?: (() => void) | undefined;
  /** Show the shared connection action even when configured models exist. */
  quickConnectLabel?: string | undefined;
  /** Render the add-provider button at the bottom of the provider list instead of a footer row. */
  addProviderInListLabel?: string | undefined;
  addProviderInListAriaLabel?: string | undefined;
  onEditProvider?: ((providerId: string) => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const providerListRef = useRef<HTMLDivElement>(null);
  const accountListRef = useRef<HTMLDivElement>(null);
  const modelListRef = useRef<HTMLDivElement>(null);
  const loadedAccountSourcesRef = useRef(new Set<"login" | "oauth">());
  const accountPositionedRef = useRef(false);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [open, setOpen] = useState(initialOpen && !disabled);
  const previousOpenRequest = useRef(openRequest);
  useEffect(() => {
    if (openRequest === previousOpenRequest.current) return;
    previousOpenRequest.current = openRequest;
    if (!disabled) setOpen(true);
  }, [openRequest, disabled]);
  const [activeChoice, setActiveChoice] = useState<ModelRef | undefined>(model);
  const [preferredEffort, setPreferredEffort] = useState<ThinkingEffort>(model?.thinkingEffort ?? "low");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<Source>(model?.providerId === "openai" ? "login"
    : model?.providerId === "eco-coding-chatgpt" ? "oauth" : model?.providerId ?? (initialLoginAccountId ? "login" : initialOAuthAccountId ? "oauth" : ""));
  const [accountId, setAccountId] = useState(model?.accountId ?? (!model ? initialLoginAccountId ?? initialOAuthAccountId ?? "" : ""));
  const [candidates, setCandidates] = useState<CommitModelOptionView[]>([]);
  const loginListRevision = useRef(0);
  const [loginAccounts, setLoginAccounts] = useState<Account[]>([]);
  const [oauthAccounts, setOauthAccounts] = useState<Account[]>([]);
  const [oauthAccountsLoaded, setOauthAccountsLoaded] = useState(false);
  const [loginModels, setLoginModels] = useState<CodexModelCatalogSnapshot["models"]>([]);
  const [loginCatalogNeedsInitialFetch, setLoginCatalogNeedsInitialFetch] = useState(false);
  const loginAutoFetchAttemptedRef = useRef(false);
  const loginModelsRefreshInFlight = useRef(false);
  const [loginModelsRefreshing, setLoginModelsRefreshing] = useState(false);
  const [accountModels, setAccountModels] = useState<{ accountId: string; models: PickerModel[] }>();
  const oauthModelsRequestIdRef = useRef(0);
  const [ultrafast, setUltrafast] = useState<{ accountId: string; modelIds: string[]; error?: string }>();
  const [accountModelsLoading, setAccountModelsLoading] = useState(false);
  const switchAccountIntent = useRef(false);
  const mainModel = purpose === "main" || purpose === "assistant";
  const includeLogin = allowLogin && (purpose === "subagent" || (mainModel && coreKind === "codex"));
  const managedCatalog = providerOptions !== undefined;
  const supportsThinking = mainModel || purpose === "subagent";
  const selectionLabel = t(purpose === "subagent" ? "composer.route.subagentModel" : mainModel ? "composer.route.mainModel" : purpose === "auxiliary"
    ? "composer.route.auxiliaryModel" : purpose === "vision" ? "composer.route.visionModel" : "composer.route.approvalModel");
  const [candidateCapabilities, setCandidateCapabilities] = useState<Record<string, CandidateModelView>>({});
  const [capabilitySettled, setCapabilitySettled] = useState<ReadonlySet<string>>(new Set());
  const [loadingData, setLoadingData] = useState<ReadonlySet<PickerDataKey>>(new Set());
  const [loadErrors, setLoadErrors] = useState<Partial<Record<PickerDataKey, string | undefined>>>({});
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (managedCatalog || !model?.providerId || !window.eco) return;
    let cancelled = false;
    if (model.providerId === "eco-coding-chatgpt") {
      void window.eco.chatGptSubscriptionAccountsList().then((accounts) => {
        if (!cancelled) {
          setOauthAccounts(accounts.map((account) => ({ id: account.accountId,
            name: account.displayName, available: account.enabled && account.hasCredentials && account.status === "ready" })));
          setOauthAccountsLoaded(true);
        }
      }).catch((cause: unknown) => { if (!cancelled) setError(String(cause)); });
    } else if (model.providerId === "openai") {
      if (!includeLogin || purpose === "subagent") return;
      const revision = loginListRevision.current;
      void window.eco.openAIAccountsList().then((accounts) => {
        if (!cancelled && revision === loginListRevision.current) setLoginAccounts(accounts.map((account) => ({ id: account.id, name: account.name })));
      }).catch((cause: unknown) => { if (!cancelled) setError(String(cause)); });
    } else {
      void window.eco.listGitCommitModelOptions({ includePricing: false }).then((result) => {
        if (!cancelled) setCandidates(result.options);
      }).catch((cause: unknown) => { if (!cancelled) setError(String(cause)); });
    }
    return () => { cancelled = true; };
  }, [model?.providerId, purpose, includeLogin, managedCatalog]);

  useEffect(() => {
    if (!open) return;
    setSource(model?.providerId === "openai" ? "login"
      : model?.providerId === "eco-coding-chatgpt" ? "oauth" : model?.providerId ?? (initialLoginAccountId ? "login" : initialOAuthAccountId ? "oauth" : ""));
    setAccountId(model?.accountId ?? (!model ? initialLoginAccountId ?? initialOAuthAccountId ?? "" : ""));
    setQuery("");
    setActiveChoice(model);
    setPreferredEffort(model?.thinkingEffort ?? "low");
  }, [open, model?.providerId, model?.accountId, initialLoginAccountId, initialOAuthAccountId]);

  useEffect(() => {
    if (managedCatalog || !open || !window.eco) return;
    let cancelled = false;
    const eco = window.eco;
    loadedAccountSourcesRef.current.clear();
    accountPositionedRef.current = false;
    const readLoginModels = !loginModelsRefreshInFlight.current;
    setLoadingData(new Set<PickerDataKey>(["custom",
      ...(includeOAuth ? ["oauthAccounts" as const] : []),
      ...(readLoginModels ? ["loginModels" as const] : []),
      ...(mainModel && includeLogin ? ["loginAccounts" as const] : [])]));
    setLoadErrors({});
    setError(undefined);
    function load<T>(key: PickerDataKey, request: Promise<T>, apply: (value: T) => void,
      isCurrent = () => !cancelled) {
      void request.then((value) => {
        if (isCurrent()) apply(value);
      }).catch((cause: unknown) => {
        if (isCurrent()) setLoadErrors((current) => ({
          ...current,
          [key]: cause instanceof Error ? cause.message : String(cause),
        }));
      }).finally(() => {
        if (isCurrent()) setLoadingData((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      });
    }
    // Each local read publishes immediately; unrelated accounts and pricing never gate it.
    load("custom", (purpose === "approval" ? eco.listApprovalModelOptions({ includePricing: false }) : eco.listGitCommitModelOptions({ includePricing: false })),
      (result) => setCandidates(result.options));
    const reloadLoginAccounts = () => {
      const revision = ++loginListRevision.current;
      load("loginAccounts", eco.openAIAccountsList(), (accounts) => {
        loadedAccountSourcesRef.current.add("login");
        setLoadErrors((current) => ({ ...current, loginAccounts: undefined }));
        setLoginAccounts(accounts.filter((account) => account.isLoggedIn || account.authState === "refreshable" ||
          account.authState === "refreshing")
        .map((account) => ({ id: account.id, name: account.name, quota: account.quota,
          ...(account.sharedSource ? { statusLabel: t("codexShare.source", { name: account.sharedSource.ownerDeviceName }) } : {}),
          quotaError: account.quotaRefresh?.error })));
      }, () => !cancelled && revision === loginListRevision.current);
    };
    let unsubscribe: (() => void) | undefined;
    if (mainModel && includeLogin) {
      unsubscribe = eco.onOpenAIAccountsChanged(reloadLoginAccounts);
      reloadLoginAccounts();
    }
    if (includeOAuth) load("oauthAccounts", eco.chatGptSubscriptionAccountsList(), (accounts) => {
      loadedAccountSourcesRef.current.add("oauth");
      setOauthAccountsLoaded(true);
      setOauthAccounts(accounts.map((account) => ({ id: account.accountId, name: account.displayName,
        available: account.enabled && account.hasCredentials && (account.status === "ready" || account.status === "refreshing"),
        statusLabel: !account.enabled ? t("settings.chatgptAccounts.statusDisabled")
          : account.status === "ready" ? t("settings.chatgptAccounts.statusReady")
          : account.status === "refreshing" ? t("settings.chatgptAccounts.statusRefreshing")
          : account.status === "rate_limited" ? t("settings.chatgptAccounts.statusRateLimited")
          : account.status === "subscription_usage_paused" ? t("settings.chatgptAccounts.statusUsagePaused")
          : account.status === "reauthorization_required" ? t("settings.chatgptAccounts.statusReauthorizationRequired")
          : t("settings.chatgptAccounts.statusTemporarilyUnavailable"),
      })));
    });
    if (readLoginModels) load("loginModels", eco.getCodexModelCatalog(), (catalog) => {
      setLoginModels(catalog.models.filter((entry) => !entry.hidden));
      setLoginCatalogNeedsInitialFetch(shouldAutoFetchCodexCatalog(catalog));
    });

    return () => { cancelled = true; unsubscribe?.(); };
  }, [open, purpose, mainModel, includeLogin, includeOAuth, managedCatalog]);

  const refreshLoginModels = async () => {
    const eco = window.eco;
    if (!eco || loginModelsRefreshInFlight.current || loadingData.has("loginModels")) return;
    loginModelsRefreshInFlight.current = true;
    setLoginModelsRefreshing(true);
    setLoadErrors((current) => ({ ...current, loginModels: undefined }));
    try {
      const catalog = await eco.refreshCodexModelCatalog();
      setLoginModels(catalog.models.filter((entry) => !entry.hidden));
      setLoginCatalogNeedsInitialFetch(false);
    } catch (cause) {
      setLoadErrors((current) => ({
        ...current,
        loginModels: cause instanceof Error ? cause.message : String(cause),
      }));
    } finally {
      loginModelsRefreshInFlight.current = false;
      setLoginModelsRefreshing(false);
    }
  };

  useEffect(() => {
    if (!open) {
      loginAutoFetchAttemptedRef.current = false;
      return;
    }
    if (localCatalogOnly || managedCatalog || (source !== "login" && source !== "oauth")) return;
    if (!loginCatalogNeedsInitialFetch || loadingData.has("loginModels")) return;
    if (loginAutoFetchAttemptedRef.current || loginModelsRefreshInFlight.current) return;
    loginAutoFetchAttemptedRef.current = true;
    void refreshLoginModels();
  }, [open, managedCatalog, localCatalogOnly, source, loginCatalogNeedsInitialFetch, loadingData]);

  useEffect(() => {
    if (!open || !includeLogin || source !== "login" || purpose !== "main" || !accountId || !window.eco) return;
    let cancelled = false;
    setUltrafast(undefined);
    void window.eco.openAIAccountsUltrafastModels(accountId).then((modelIds) => {
      if (!cancelled) setUltrafast({ accountId, modelIds });
    }).catch((cause: unknown) => {
      if (!cancelled) setUltrafast({ accountId, modelIds: [], error: cause instanceof Error ? cause.message : String(cause) });
    });
    return () => { cancelled = true; };
  }, [open, source, purpose, accountId, includeLogin]);

  const ultrafastForAccount = ultrafast?.accountId === accountId ? ultrafast : undefined;
  const loginAccountIds = loginAccounts.map((account) => account.id).join("\0");
  useEffect(() => {
    if (!open || !includeLogin || !mainModel || source !== "login" || !loginAccountIds || !window.eco) return;
    let cancelled = false;
    const eco = window.eco;
    for (const id of loginAccountIds.split("\0")) {
      void eco.openAIAccountsQueryQuota(id, "view").then((quota) => {
        if (!cancelled) setLoginAccounts((accounts) => accounts.map((account) =>
          account.id === id && (!account.quota || account.quota.fetchedAt <= quota.fetchedAt) ? { ...account, quota, quotaError: undefined } : account));
      }).catch((cause: unknown) => {
        if (!cancelled) setLoginAccounts((accounts) => accounts.map((account) =>
          account.id === id ? { ...account, quotaError: cause instanceof Error ? cause.message : String(cause) } : account));
      });
    }
    return () => { cancelled = true; };
  }, [open, source, loginAccountIds, mainModel, includeLogin]);

  useEffect(() => {
    if (managedCatalog || !open || source === "login" || source === "oauth" || !source || !window.eco) return;
    let cancelled = false;
    void window.eco.listCandidateModels(source).then((models) => {
      if (!cancelled) {
        setCandidateCapabilities((current) => ({ ...current,
          ...Object.fromEntries(models.map((entry) => [entry.id, entry])) }));
        setCapabilitySettled((current) => new Set(current).add(source));
      }
    }).catch((cause: unknown) => {
      if (!cancelled) {
        setCapabilitySettled((current) => new Set(current).add(source));
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });
    return () => { cancelled = true; };
  }, [open, source, managedCatalog]);

  const providers = useMemo(() => providerOptions ?? buildMainModelProviderOptions(candidates, loginModels,
    includeLogin, includeOAuth, allowedCustomProviderIds, eligibleCandidateIds ?? assistantCandidateIds, assistantCandidateLabels),
    [candidates, loginModels, includeLogin, includeOAuth, allowedCustomProviderIds, eligibleCandidateIds, assistantCandidateIds, assistantCandidateLabels, providerOptions]);
  // Scoped SubAgents only browse eligible candidates. Opening the only available API
  // catalog saves no model and avoids an empty first panel until the user clicks the provider.
  const onlyScopedProvider = purpose === "subagent" && eligibleCandidateIds && providers.length === 1
    && providers[0]?.id !== "login" && providers[0]?.id !== "oauth" ? providers[0]?.id : undefined;
  useEffect(() => {
    if (open && !model && !source && onlyScopedProvider) setSource(onlyScopedProvider);
  }, [open, model, source, onlyScopedProvider]);
  // Choosing a new assistant Harness is a browse action, not a model commit.
  // Keep the previous compatible custom provider (or the sole custom provider)
  // visible so the next interaction can select a model directly.
  const defaultAssistantProvider = purpose === "assistant" &&
    (providers.find(p=>p.id===initialCustomProviderId)?.id ??
      (providers.length === 1 && providers[0]?.id !== "login" && providers[0]?.id !== "oauth" ? providers[0]?.id : undefined));
  useEffect(() => {
    if (open && !model && !source && defaultAssistantProvider) setSource(defaultAssistantProvider);
  }, [open, model, source, defaultAssistantProvider]);
  const selectedProvider = providers.find((provider) => provider.id === source);
  const accountMode = modelPickerAccountMode(source, purpose);
  const accountSource = !managedCatalog && accountMode === "select";
  const horizontalAccounts = source === "login" && accountSource;
  const accounts = !accountSource ? [] : source === "login" ? loginAccounts : oauthAccounts;

  const oauthModels = useMemo(() => accountModels?.accountId === accountId
    ? associateOAuthModelEfforts(accountModels.models, loginModels) : [], [accountId, accountModels, loginModels]);
  const availableModels = source === "oauth" ? oauthModels : selectedProvider?.models ?? [];
  const accountsLoading = loadingData.has(source === "login" ? "loginAccounts" : "oauthAccounts");
  const modelsLoading = source === "oauth" ? accountModelsLoading
    : source === "login" ? loginModelsRefreshing || loadingData.has("loginModels") : loadingData.has("custom");
  const selectedAccount = oauthAccounts.find((account) => account.id === model?.accountId);
  const bindingError = model?.providerId === "eco-coding-chatgpt" && !model.accountId ? t("composer.route.selectAccount")
    : model?.providerId === "eco-coding-chatgpt" && oauthAccountsLoaded && !selectedAccount ? t("composer.mainPicker.accountRemoved")
    : model?.providerId === "eco-coding-chatgpt" && selectedAccount?.available === false ? t("settings.chatgptAccounts.statusTemporarilyUnavailable") : undefined;
  const displayedErrors = [bindingError, error, ...Object.values(loadErrors)]
    .filter((value): value is string => Boolean(value))
    .map(value => getUserFacingError(value, { translate: t }));
  const displayError = [...new Set(displayedErrors.map(value => value.message))].join(" · ");
  const errorDetails = [...new Set(displayedErrors.flatMap(value => value.detail ? [value.detail] : []))].join("\n");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const accountQueryMatches = Boolean(normalizedQuery && accounts.some((account) => account.name.toLocaleLowerCase().includes(normalizedQuery)));
  const visibleModels = availableModels.filter((entry) =>
    !normalizedQuery || accountQueryMatches || entry.name.toLocaleLowerCase().includes(normalizedQuery) ||
    entry.id.toLocaleLowerCase().includes(normalizedQuery) ||
    selectedProvider?.name.toLocaleLowerCase().includes(normalizedQuery));
  const visibleAccounts = accounts.filter((account) => !accountQueryMatches || account.name.toLocaleLowerCase().includes(normalizedQuery));
  const visibleProviders = providers.filter((provider) =>
    !normalizedQuery || provider.id === source ||
    provider.name.toLocaleLowerCase().includes(normalizedQuery) ||
    provider.models.some((entry) => entry.name.toLocaleLowerCase().includes(normalizedQuery) ||
      entry.id.toLocaleLowerCase().includes(normalizedQuery)));
  const activeProviderId = activeChoice?.providerId === "openai" ? "login"
    : activeChoice?.providerId === "eco-coding-chatgpt" ? "oauth" : activeChoice?.providerId;
  const activeModel = activeProviderId === source && (!accountSource || activeChoice?.accountId === accountId)
    ? availableModels.find((entry) => entry.id === activeChoice?.modelId &&
      (!entry.candidateModelId || entry.candidateModelId === activeChoice?.candidateModelId ||
        (purpose === "assistant" && !activeChoice?.candidateModelId && availableModels.filter(m => m.id === entry.id).length === 1)))
    : undefined;
  const supportsUltrafast = Boolean(activeModel && ultrafastForAccount?.modelIds.includes(activeModel.id));
  const speedTier = activeChoice?.serviceTier ?? "default";
  const speedName = (tier: NonNullable<ModelRef["serviceTier"]>) => tier === "default"
    ? t("composer.mainPicker.standardSpeed") : tier === "fast" ? "Fast" : "Ultrafast";
  const nextSpeed = speedTier === "default" && activeModel?.supportsFast ? "fast"
    : speedTier !== "ultrafast" && supportsUltrafast ? "ultrafast" : "default";
  const unavailableSpeed = speedTier === "ultrafast" && ultrafastForAccount && !supportsUltrafast;

  const supportedEfforts = thinkingEffortsForModel(activeModel, candidateCapabilities);
  const loginMain = purpose === "main" && coreKind === "codex" && source === "login";
  const persistent = Boolean(loginMain && activeModel && activeChoice?.persistentMode);
  const capabilitiesLoading = Boolean((source === "oauth" && (loadingData.has("loginModels") || loginModelsRefreshing)) ||
    (source !== "oauth" && activeModel?.candidateModelId &&
      !candidateCapabilities[activeModel.candidateModelId] && !capabilitySettled.has(source)));
  const sliderDisabled = persistent || capabilitiesLoading || Boolean(activeModel && supportedEfforts.length === 0);
  const sliderEfforts = activeModel && supportedEfforts.length > 0 ? supportedEfforts : THINKING_EFFORTS;

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      providerListRef.current?.querySelector("button.is-selected")
        ?.scrollIntoView({ block: "nearest" });
      modelListRef.current?.querySelector("button.is-selected")
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, source, providers.length, availableModels.length, model?.modelId]);

  useEffect(() => {
    const list = accountListRef.current;
    if (!open || !horizontalAccounts || !list) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.cancelable || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const unit = event.deltaMode;
      if (event.deltaX || !event.deltaY) return;
      const step = unit === WheelEvent.DOM_DELTA_LINE ? 16
        : unit === WheelEvent.DOM_DELTA_PAGE ? list.clientWidth : 1;
      const previous = list.scrollLeft;
      list.scrollLeft += event.deltaY * step;
      if (list.scrollLeft !== previous) event.preventDefault();
    };

    list.addEventListener("wheel", handleWheel, { passive: false });
    return () => list.removeEventListener("wheel", handleWheel);
  }, [open, horizontalAccounts]);

  useEffect(() => {
    if (!open || accountPositionedRef.current || (source !== "login" && source !== "oauth") ||
      !loadedAccountSourcesRef.current.has(source) || source !== activeProviderId ||
      !accountId || accountId !== activeChoice?.accountId) return;
    const selected = accountListRef.current?.querySelector("button.is-selected");
    if (!selected) return;
    selected.scrollIntoView({ block: "nearest", inline: "nearest" });
    accountPositionedRef.current = true;
  }, [open, source, accountId, activeProviderId, activeChoice?.accountId, accounts]);

  const saveChoice = (choice: ModelRef): Promise<boolean> => {
    if (disabled || readOnly || (choice.providerId === "openai" && !includeLogin)) return Promise.resolve(false);
    if ((assistantCandidateIds && choice.providerId !== "openai" && (!choice.candidateModelId || !assistantCandidateIds.has(choice.candidateModelId))) ||
      (eligibleCandidateIds && (!choice.candidateModelId || !eligibleCandidateIds.has(choice.candidateModelId)))) {
      return Promise.resolve(false);
    }
    const { accountId: _accountId, ...withoutAccount } = choice;
    const selection = purpose === "subagent" && choice.providerId === "openai" ? withoutAccount : choice;
    const next = saveQueueRef.current.catch(() => {}).then(() => onSelect(selection));
    saveQueueRef.current = next;
    return next.then(() => true).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    });
  };

  const chooseModel = (entry: PickerModel) => {
    if (disabled || readOnly || (source === "login" && !includeLogin)) return;
    const providerId = source === "login" ? "openai" : source === "oauth"
      ? "eco-coding-chatgpt" : source;
    if (!providerId || (accountSource && !accountId)) return;
    const initialEffort = supportsThinking ? resolvePickerThinkingEffort(preferredEffort,
      thinkingEffortsForModel(entry, candidateCapabilities)) : undefined;
    const choice: ModelRef = { providerId, modelId: entry.id,
      ...(entry.candidateModelId ? { candidateModelId: entry.candidateModelId } : {}),
      ...(accountSource ? { accountId } : {}),
      ...(initialEffort ? { thinkingEffort: initialEffort } : {}),
      ...(loginMain && entry.supportsPersistent && activeChoice?.persistentMode ? { persistentMode: true } : {}),
      ...(source === "login" && purpose !== "assistant" ? { serviceTier: activeChoice?.serviceTier === "ultrafast" && ultrafastForAccount?.modelIds.includes(entry.id)
        ? "ultrafast" : entry.supportsFast && activeChoice?.serviceTier === "fast" ? "fast" : "default" } : {}),
    };
    setActiveChoice(choice);
    if (initialEffort) setPreferredEffort(initialEffort);
    void saveChoice(choice).then((saved) => { if (saved && (!supportsThinking || localCatalogOnly)) setOpen(false); });
  };

  const chooseAccount = (nextAccountId: string) => {
    if (disabled || readOnly || nextAccountId === accountId) return;
    switchAccountIntent.current = true;
    setAccountId(nextAccountId);
    if (source === "login" && !readOnly && activeChoice?.providerId === "openai") {
      const choice = withCodexLoginAccount(activeChoice, nextAccountId);
      setActiveChoice(choice);
      void saveChoice(choice);
    }
  };

  const currentSelection = useRef({ activeChoice, readOnly, saveChoice });
  currentSelection.current = { activeChoice, readOnly, saveChoice };

  const loadOAuthModels = (targetAccountId: string, force: boolean) => {
    const eco = window.eco;
    if (!eco || !targetAccountId) return;
    const requestId = ++oauthModelsRequestIdRef.current;
    setAccountModelsLoading(true);
    setError(undefined);
    void eco.chatGptSubscriptionAccountModelsList(targetAccountId, force).then((models) => {
      if (oauthModelsRequestIdRef.current !== requestId) return;
      const entries = models.map((entry) => ({ id: entry.id,
        name: entry.displayName ?? entry.id,
        ...(purpose !== "main" ? { candidateModelId: `account:eco-coding-chatgpt:${encodeURIComponent(entry.id)}` } : {}),
      }));
      setAccountModels({ accountId: targetAccountId, models: entries });
      const { activeChoice: currentChoice, readOnly: browseOnly, saveChoice: saveCurrentChoice } = currentSelection.current;
      if (switchAccountIntent.current && !browseOnly && currentChoice?.providerId === "eco-coding-chatgpt") {
        const supported = entries.find((entry) => entry.id === currentChoice.modelId);
        if (supported) {
          const choice = { ...currentChoice, accountId: targetAccountId,
            ...(supported.candidateModelId ? { candidateModelId: supported.candidateModelId } : {}) };
          setActiveChoice(choice);
          void saveCurrentChoice(choice);
        } else {
          setActiveChoice(undefined);
          setError(t("composer.mainPicker.reselectModel"));
        }
      }
      switchAccountIntent.current = false;
    }).catch((cause: unknown) => {
      if (oauthModelsRequestIdRef.current === requestId) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }).finally(() => {
      if (oauthModelsRequestIdRef.current === requestId) {
        setAccountModelsLoading(false);
      }
    });
  };

  useEffect(() => {
    if (localCatalogOnly || !open || source !== "oauth" || !accountId || !window.eco) return;
    loadOAuthModels(accountId, false);
    return () => {
      oauthModelsRequestIdRef.current += 1;
      setAccountModelsLoading(false);
    };
  }, [open, source, accountId, purpose, localCatalogOnly]);

  const chooseEffort = (effort: ThinkingEffort) => {
    if (disabled || readOnly) return;
    setPreferredEffort(effort);
    if (!activeChoice || !activeModel || sliderDisabled || !supportedEfforts.includes(effort)) return;
    const choice: ModelRef = { ...activeChoice, thinkingEffort: effort };
    setActiveChoice(choice);
    void saveChoice(choice);
  };

  useEffect(() => {
    if (purpose === "assistant" || localCatalogOnly || !supportsThinking || readOnly || !open || !activeModel || !activeChoice || activeChoice.thinkingEffort || capabilitiesLoading) return;
    const effort = resolvePickerThinkingEffort(preferredEffort, supportedEfforts);
    if (effort) {
      setActiveChoice({ ...activeChoice, thinkingEffort: effort });
      setPreferredEffort(effort);
      void saveChoice({ ...activeChoice, thinkingEffort: effort });
    }
  }, [localCatalogOnly, supportsThinking, readOnly, open, activeModel?.id, activeChoice?.thinkingEffort, preferredEffort, supportedEfforts, capabilitiesLoading]);

  const providerName = model?.providerId === "eco-coding-chatgpt" ? "ChatGPT OAuth"
    : model?.providerId === "openai" ? "ChatGPT Login"
    : providers.find((provider) => provider.id === model?.providerId)?.name ?? model?.providerId;
  const accountName = model?.providerId === "eco-coding-chatgpt" ? selectedAccount?.name
    : model?.providerId === "openai" ? purpose === "subagent" ? t("composer.mainPicker.inheritMainAccount")
      : loginAccounts.find((account) => account.id === model.accountId)?.name
    : undefined;
  const speedLabel = model?.providerId === "openai" && model.serviceTier === "ultrafast" ? "Ultrafast"
    : model?.providerId === "openai" && model.serviceTier === "fast" ? "Fast" : undefined;
  const showPersistentBadge = model?.providerId === "openai" && model.persistentMode === true;
  const persistentLabel = showPersistentBadge ? t("composer.mainPicker.persistent") : undefined;
  // The SubAgents column clips once at its measured width; the toolbar's
  // middle-ellipsis would otherwise give it two sets of truncation marks.
  const roleModelName = purpose === "subagent" && compactLabel && model ? formatModelDisplayName(model.modelId) : undefined;
  const hoverDetails = [providerName, accountName, roleModelName && model?.modelId, speedLabel, persistentLabel,
    invalid && invalidLabel ? formatUserFacingError(invalidLabel, { translate: t }) : bindingError].filter(Boolean).join(" · ");
  const trigger = (
    <button ref={triggerRef} type="button"
      className={`composer-model-trigger${open ? " is-active" : ""}${model ? "" : " is-empty"}${invalid ? " is-invalid" : ""}`}
      aria-label={`${selectionLabel}：${model?.modelId ?? emptyLabel ?? t("composer.route.notConfigured")}${persistentLabel ? ` · ${persistentLabel}` : ""}${invalid && invalidLabel ? ` — ${formatUserFacingError(invalidLabel, { translate: t })}` : ""}`}
      aria-invalid={invalid || Boolean(bindingError) || undefined}
      title={invalid && invalidLabel ? formatUserFacingError(invalidLabel, { translate: t }) : bindingError}
      aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
      onClick={() => setOpen((current) => !current)}>
      {model ? <span className="composer-model-picker-selection">
        {!compactLabel ? (model.providerId === "eco-coding-chatgpt" ? `ChatGPT · ${selectedAccount?.name ?? (model.accountId && oauthAccountsLoaded ? t("composer.mainPicker.accountRemoved") : model.accountId ? t("composer.mainPicker.selectedAccount") : t("composer.route.selectAccount"))} · `
          : purpose !== "main" ? `${providerName} · ` : "") : null}
        {speedLabel ? <span className="composer-model-fast-badge" role="img" aria-label={speedLabel} title={speedLabel}><FastModeIcon enabled ultrafast={model.serviceTier === "ultrafast"} width={14} height={14} /></span> : null}
        {supportsThinking ? <ComposerModelLabel modelId={model.modelId} displayName={roleModelName} thinkingEffort={model.thinkingEffort} persistentMode={showPersistentBadge} size="medium" />
          : <span>{roleModelName ?? formatComposerModelName(model.modelId)}</span>}
      </span> : <span className="composer-model-empty-label">{emptyLabel ?? t("composer.route.selectModel")}</span>}
      <ChevronDown size={13} className="composer-model-picker-chevron" aria-hidden />
    </button>
  );

  return <span className={`composer-model-selector${compactLabel ? " is-compact-label" : ""}`}>
    {compactLabel ? <ComposerHoverTooltip content={hoverDetails} disabled={!showTooltip || open || !model}>
      {trigger}
    </ComposerHoverTooltip> : trigger}
    {open ? <ComposerAbovePanel anchorRef={anchorRef} triggerRef={triggerRef}
      className={purpose === "subagent" ? "composer-main-model-picker is-subagent-picker" : "composer-main-model-picker"} label={selectionLabel}
      width={Math.max(476, anchorRef.current?.getBoundingClientRect().width ?? 476)}
      fitWindow={purpose === "subagent"} zIndex={panelZIndex} fixedHeight={420} minHeight={420} onClose={() => setOpen(false)}>
      <ComposerModelPickerTopbar harness={harness} onSwitched={() => setOpen(false)}>
        <div className="composer-main-model-picker-search">
          <Search size={15} aria-hidden />
          <input data-panel-autofocus value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={t("composer.mainPicker.searchAccounts")} aria-label={t("composer.mainPicker.searchAccounts")} />
        </div>
      </ComposerModelPickerTopbar>
      {onClear ? <button type="button" className="model-cascade-clear" disabled={readOnly}
        onClick={() => { void Promise.resolve(onClear()).then(() => setOpen(false)).catch((cause: unknown) => setError(String(cause))); }}>{clearLabel ?? t("common.clear")}</button> : null}
      <div className="composer-main-model-picker-body">
        <div className="composer-main-model-picker-provider-column">
          <div className="composer-main-model-picker-section-label">{t("composer.mainPicker.providers")}</div>
          <div ref={providerListRef} className="composer-main-model-picker-providers"
            aria-label={t("composer.mainPicker.providers")}>
            {visibleProviders.map((provider) => {
              const selected = provider.id === source;
              const editable = Boolean(onEditProvider && canEditProviderInPicker(provider.id, managedCatalog));
              const content = <>
                {provider.icon ? <img className="composer-main-model-picker-provider-icon"
                  src={provider.icon} alt="" aria-hidden />
                  : <span className="composer-main-model-picker-provider-dot"
                    style={{ backgroundColor: provider.color }} aria-hidden />}
                <span>{provider.name}</span>
                {selected ? <Check size={14} {...(editable ? { className: "composer-main-model-picker-provider-check" } : {})} aria-hidden /> : null}
              </>;
              const onPick = () => { setSource(provider.id); setAccountId(""); if (!readOnly) setActiveChoice(undefined); };
              if (!editable) {
                return <button key={provider.id} type="button"
                  className={selected ? "is-selected" : ""}
                  aria-pressed={selected}
                  onClick={onPick}>
                  {content}
                </button>;
              }
              const editLabel = t("settings.models.configureProvider", { name: provider.name });
              return <div key={provider.id} className={`composer-main-model-picker-provider-row${selected ? " is-selected" : ""}`}>
                <button type="button"
                  className={`composer-main-model-picker-provider-option${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  onClick={onPick}>
                  {content}
                </button>
                <button type="button"
                  className="composer-main-model-picker-provider-edit"
                  title={editLabel}
                  aria-label={editLabel}
                  onClick={() => { setOpen(false); onEditProvider?.(provider.id); }}>
                  <Settings2 size={13} aria-hidden />
                </button>
              </div>;
            })}
            {onAddProvider && !readOnly && addProviderInListLabel ? <button type="button"
              className="composer-main-model-picker-add-provider-item"
              aria-label={addProviderInListAriaLabel ?? addProviderInListLabel}
              onClick={() => { setOpen(false); onAddProvider(); }}>
              <Plus size={14} aria-hidden />
              <span>{addProviderInListLabel}</span>
            </button> : null}
          </div>
        </div>
        <div className="composer-main-model-picker-content">
          {accountMode === "inherit" ? <div className="composer-main-model-picker-account-heading">
            <span className="composer-main-model-picker-section-label">{t("composer.mainPicker.inheritMainAccount")}</span>
            <ComposerHoverTooltip content={t("composer.mainPicker.loginSubagentAccountHint")}>
              <span tabIndex={0} aria-label={t("composer.mainPicker.loginSubagentAccountHint")}>
                <CircleHelp size={13} aria-hidden />
              </span>
            </ComposerHoverTooltip>
          </div> : null}
          {accountSource ? <div className={`composer-main-model-picker-accounts${source === "oauth" ? " is-oauth" : ""}`}>
            <div className="composer-main-model-picker-account-heading">
              <div className="composer-main-model-picker-section-label">{t("composer.mainPicker.accounts")}</div>
            {purpose !== "main" && mainAccountId && oauthAccounts.some((account) => account.id === mainAccountId && account.available) && source === "oauth" ? <button type="button"
              className="chatgpt-inline-link" disabled={readOnly} onClick={() => chooseAccount(mainAccountId)}>
              {t("composer.mainPicker.useMainAccount")}</button> : null}
            </div>
            <div ref={accountListRef}
              className={`composer-main-model-picker-account-list${horizontalAccounts ? " is-horizontal" : ""}`}
              role={horizontalAccounts ? "group" : undefined}
              aria-label={horizontalAccounts ? t("composer.mainPicker.accounts") : undefined}
              tabIndex={horizontalAccounts && visibleAccounts.length ? 0 : undefined}>
              {accounts.length ? visibleAccounts.map((account) => <button key={account.id} type="button"
                className={account.id === accountId ? "is-selected" : ""}
                aria-pressed={account.id === accountId}
                disabled={source === "oauth" && account.available === false}
                onClick={() => chooseAccount(account.id)}>
                <span className="composer-main-model-picker-account-details">
                  <span className="composer-main-model-picker-account-name" title={account.name}>{account.name}</span>
                  {account.statusLabel ? <span className="composer-main-model-picker-account-status">{account.statusLabel}</span> : null}
                  {source === "login" ? <ModelPickerAccountQuota
                    entries={account.quota ? codexPickerQuotaEntries(account.quota, t) : []}
                    error={account.quotaError} /> : null}
                </span>{account.id === accountId ? <Check size={14} aria-hidden /> : null}
              </button>) : <p className="composer-main-model-picker-hint">{accountsLoading
                ? t("composer.mainPicker.loading") : t("composer.mainPicker.noAccounts")}</p>}
            </div>
            {source === "oauth" && onManageAccounts ? <button type="button" className="chatgpt-inline-link"
              onClick={() => { setOpen(false); onManageAccounts(); }}>{t("composer.mainPicker.manageAccounts")}</button> : null}
          </div> : null}
          <ComposerModelPickerHeading
            onRefresh={!allowModelRefresh || managedCatalog ? undefined : source === "login" ? () => void refreshLoginModels()
              : source === "oauth" ? () => loadOAuthModels(accountId, true) : undefined}
            loading={modelsLoading}
            refreshDisabled={disabled || (source === "oauth" && !accounts.some((account) => account.id === accountId && account.available))}
          />
          <div ref={modelListRef} className="composer-main-model-picker-models"
            aria-label={t("composer.mainPicker.models")}>
            {accountSource && !accountId ? <p className="composer-main-model-picker-hint">
              {t("composer.route.selectAccount")}</p>
              : modelsLoading && availableModels.length === 0 ? <p className="composer-main-model-picker-hint">
                {t("composer.mainPicker.loading")}</p>
                : visibleModels.length ? <div className="composer-main-model-picker-model-grid">
                  {visibleModels.map((entry) => {
                    const selected = entry === activeModel;
                    return <button key={entry.candidateModelId ?? entry.id} type="button"
                      className={selected ? "is-selected" : ""} aria-pressed={selected}
                      title={entry.name} disabled={readOnly || (source === "oauth" && !accounts.some((account) => account.id === accountId && account.available))} onClick={() => chooseModel(entry)}>
                      <span>{entry.name}</span>{selected ? <Check size={14} aria-hidden /> : null}
                    </button>;
                  })}
                </div> : <p className="composer-main-model-picker-hint">{t("composer.mainPicker.noModels")}</p>}
          </div>
          {supportsThinking ? <div className="composer-main-model-picker-effort">
            <ComposerThinkingEffortControl key={`${source}:${accountId}:${activeModel?.candidateModelId ?? activeModel?.id ?? "none"}`}
              persistent={loginMain && activeChoice && (activeModel?.supportsPersistent || persistent) ? {
                enabled: persistent,
                disabled: readOnly || modelsLoading,
                onChange: () => {
                  const choice = { ...activeChoice };
                  if (persistent) delete choice.persistentMode;
                  else choice.persistentMode = true;
                  setActiveChoice(choice);
                  void saveChoice(choice).then((saved) => {
                    if (!saved) setActiveChoice((current) => current === choice ? activeChoice : current);
                  });
                },
              } : undefined}
              fast={purpose !== "assistant" && source === "login" && activeModel && activeChoice ? {
                enabled: speedTier !== "default",
                ultrafast: speedTier === "ultrafast",
                disabled: readOnly || nextSpeed === speedTier,
                label: `${t("composer.mainPicker.speed")}: ${speedName(speedTier)}`,
                hint: ultrafastForAccount?.error ? formatUserFacingError(ultrafastForAccount.error, { translate: t }) : (nextSpeed === speedTier
                  ? t("composer.mainPicker.fastUnavailable")
                  : `${speedName(speedTier)} → ${speedName(nextSpeed)} · ${t("composer.mainPicker.fastHint")}`),
                onChange: () => {
                  const choice: ModelRef = { ...activeChoice, serviceTier: nextSpeed };
                  setActiveChoice(choice);
                  void saveChoice(choice);
                },
              } : undefined}
              efforts={sliderEfforts} value={activeChoice?.thinkingEffort ?? preferredEffort}
              disabled={readOnly || sliderDisabled}
              {...(capabilitiesLoading ? { statusLabel: t("composer.mainPicker.loading") }
                : activeModel?.reasoningUnknown
                  ? { statusLabel: t("composer.mainPicker.unknownThinkingEfforts") }
                  : activeModel && supportedEfforts.length === 0
                    ? { statusLabel: t("composer.mainPicker.noThinkingEfforts") } : {})}
              onCommit={chooseEffort} />
            {source === "login" && unavailableSpeed ? <p className="composer-main-model-picker-hint" role="status">
              {ultrafastForAccount.error ? formatUserFacingError(ultrafastForAccount.error, { translate: t }) : t("composer.mainPicker.ultrafastUnavailable")}
            </p> : null}
            {activeModel?.unsupportedCatalogEfforts?.length ? <p className="composer-main-model-picker-hint">
              {t("composer.mainPicker.unsupportedCatalogEfforts", { efforts: activeModel.unsupportedCatalogEfforts.join(", ") })}
            </p> : null}
          </div> : null}
        </div>
      </div>
      {onAddProvider && !readOnly && !addProviderInListLabel && (quickConnectLabel || (!loadingData.has("custom") && candidates.length === 0)) ? <button type="button"
        className="composer-main-model-picker-add-provider"
        onClick={() => { setOpen(false); onAddProvider(); }}>
        {quickConnectLabel ?? t("composer.model.addProvider")}
      </button> : null}
      {displayError ? <div className="composer-main-model-picker-error" role="alert">
        {displayError}
        {errorDetails ? <details className="user-error-details"><summary>{t("userError.details")}</summary><pre>{errorDetails}</pre></details> : null}
      </div> : null}
    </ComposerAbovePanel> : null}
  </span>;
}
