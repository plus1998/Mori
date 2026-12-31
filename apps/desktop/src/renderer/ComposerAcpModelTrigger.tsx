import { formatUserFacingError } from "./user-facing-error";
import { Check, ChevronDown, LoaderCircle, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import {
  ACP_MODEL_VENDOR_ICONS,
  ACP_MODEL_VENDORS,
  type AcpModelOption,
  type AcpModelVendor,
  filterAcpModels,
  groupAcpModelsByVendor,
  resolveAcpModelVendor,
} from "../shared/acp-model-vendor";
import type { I18nKey } from "../shared/i18n-catalogs";
import type { AntigravityAccountQuota } from "../shared/ipc";
import { AcpModelTags, describeAcpModel, describeAcpModelId } from "./acp-model-display";
import { ComposerAbovePanel } from "./ComposerAbovePanel";
import { ComposerModelPickerTopbar, type ComposerHarnessControl } from "./ComposerHarnessPicker";
import { ComposerHoverTooltip } from "./ComposerHoverTooltip";
import { ComposerModelPickerHeading } from "./ComposerModelPickerHeading";
import { ComposerThinkingEffortControl } from "./ComposerThinkingEffortControl";
import {
  antigravityPickerQuotaEntries,
  antigravityQuotaGroupForVendor,
  ModelPickerAccountQuota,
} from "./ModelPickerAccountQuota";

export interface ComposerAcpModelTriggerProps {
  anchorRef: RefObject<HTMLElement | null>;
  models: readonly AcpModelOption[];
  /** Previously loaded models used solely to format `selectedModelId` while `models` is loading. */
  knownModels?: readonly AcpModelOption[] | undefined;
  selectedModelId?: string | undefined;
  disabled?: boolean;
  readOnly?: boolean;
  loading?: boolean;
  error?: string;
  onOpen?: () => void;
  onRefreshModels?: () => void;
  openRequest?: number;
  initialOpen?: boolean;
  accounts?: readonly { id: string; name: string; enabled: boolean; oauthExpiresAt?: number; antigravityQuota?: AntigravityAccountQuota | undefined; antigravityLoginGeneration?: string | undefined }[];
  antigravity?: boolean;
  thinking?: {
    options: readonly { value: string; label: string }[];
    value: string | undefined;
    loading: boolean;
    onChange: (value: string) => void;
  };
  selectedAccountId?: string | undefined;
  accountReadOnly?: boolean;
  onAccountChange?: (accountId: string | undefined) => void;
  onChange: (modelId: string | undefined) => void;
  panelZIndex?: number | undefined;
  /** Compact toolbar hides the account in the label; hover shows it instead. */
  showTooltip?: boolean;
  harness?: ComposerHarnessControl | undefined;
}

const VENDOR_LABEL_KEYS: Record<AcpModelVendor, I18nKey> = {
  anthropic: "settings.acpModel.vendor.anthropic",
  gpt: "settings.acpModel.vendor.gpt",
  grok: "settings.acpModel.vendor.grok",
  google: "settings.acpModel.vendor.google",
  other: "settings.acpModel.vendor.other",
};

const PANEL_FIXED_HEIGHT = 420;

/**
 * Grok Harness (ACP) model selection in the composer.
 * Mirrors ComposerMainModelPicker: AbovePanel, search, vendor column,
 * account list, and model grid — same interaction as Codex Login.
 */
export function ComposerAcpModelTrigger({
  anchorRef,
  models,
  knownModels,
  selectedModelId,
  disabled,
  readOnly,
  loading,
  error,
  onOpen,
  onRefreshModels,
  openRequest = 0,
  initialOpen = false,
  accounts,
  antigravity = false,
  thinking,
  selectedAccountId,
  accountReadOnly,
  onAccountChange,
  onChange,
  panelZIndex,
  showTooltip = true,
  harness,
}: ComposerAcpModelTriggerProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const vendorListRef = useRef<HTMLDivElement>(null);
  const accountListRef = useRef<HTMLDivElement>(null);
  const modelListRef = useRef<HTMLDivElement>(null);
  const [quotaByAccount, setQuotaByAccount] = useState<Record<string, { quota?: AntigravityAccountQuota; error?: string }>>({});
  const [open, setOpen] = useState(initialOpen && !disabled);
  const [query, setQuery] = useState("");
  const [activeVendor, setActiveVendor] = useState<AcpModelVendor>(() =>
    resolveAcpModelVendor(selectedModelId, models),
  );
  const previousOpenRequest = useRef(openRequest);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const openPanel = () => {
    if (disabled) return;
    setOpen(true);
    onOpenRef.current?.();
  };

  useEffect(() => {
    if (openRequest === previousOpenRequest.current) return;
    previousOpenRequest.current = openRequest;
    if (!disabled) {
      setOpen(true);
      onOpenRef.current?.();
    }
  }, [openRequest, disabled]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveVendor(resolveAcpModelVendor(selectedModelId, models));
  }, [open, selectedModelId, models]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      vendorListRef.current?.querySelector("button.is-selected")
        ?.scrollIntoView({ block: "nearest" });
      accountListRef.current?.querySelector("button.is-selected")
        ?.scrollIntoView({ block: "nearest" });
      modelListRef.current?.querySelector("button.is-selected")
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, activeVendor, selectedModelId, selectedAccountId, models.length]);

  const grouped = useMemo(() => groupAcpModelsByVendor(models), [models]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const accountTitle = antigravity ? "Antigravity" : t("settings.grokApiKeys.title");
  const showAccounts = Boolean(onAccountChange && (accounts?.length || selectedAccountId));
  const accountEntries = useMemo(() => {
    const list = [...(accounts ?? [])];
    if (selectedAccountId && !list.some((account) => account.id === selectedAccountId)) {
      list.push({
        id: selectedAccountId,
        name: t("settings.grokApiKeys.unavailableAccount"),
        enabled: false,
      });
    }
    return list;
  }, [accounts, selectedAccountId, t]);

  useEffect(() => {
    if (!open || !antigravity || !window.eco?.queryAntigravityAccountQuota) return;
    let cancelled = false;
    const eco = window.eco;
    const unsubscribe = eco.onAntigravityQuotaChanged?.((event) => {
      if (cancelled) return;
      const entry = accountEntries.find((account) => account.id === event.accountId);
      if (!entry || (entry.antigravityLoginGeneration && event.loginGeneration !== entry.antigravityLoginGeneration)) return;
      setQuotaByAccount((current) => {
        const existing = current[event.accountId];
        if ("quota" in event) {
          if (existing?.quota && existing.quota.fetchedAt > event.quota.fetchedAt) return current;
          return { ...current, [event.accountId]: { quota: event.quota } };
        }
        return { ...current, [event.accountId]: { ...(existing?.quota ? { quota: existing.quota } : {}), error: event.error } };
      });
    });
    for (const account of accountEntries) {
      if (!account.enabled) continue;
      void eco.queryAntigravityAccountQuota(account.id, false, account.antigravityLoginGeneration).then((quota) => {
        if (cancelled) return;
        setQuotaByAccount((current) => {
          const existing = current[account.id];
          if (existing?.quota && existing.quota.fetchedAt >= quota.fetchedAt) return current;
          return { ...current, [account.id]: { quota } };
        });
      }).catch((cause: unknown) => {
        if (cancelled) return;
        setQuotaByAccount((current) => {
          const existing = current[account.id];
          return {
            ...current,
            [account.id]: { ...(existing?.quota ? { quota: existing.quota } : {}), error: cause instanceof Error ? cause.message : String(cause) },
          };
        });
      });
    }
    return () => { cancelled = true; unsubscribe?.(); };
  }, [open, antigravity, accountEntries]);

  useEffect(() => {
    const list = accountListRef.current;
    if (!open || !antigravity || !list) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.cancelable || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.deltaX || !event.deltaY) return;
      const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? list.clientWidth : 1;
      const previous = list.scrollLeft;
      list.scrollLeft += event.deltaY * step;
      if (list.scrollLeft !== previous) event.preventDefault();
    };
    list.addEventListener("wheel", handleWheel, { passive: false });
    return () => list.removeEventListener("wheel", handleWheel);
  }, [open, antigravity]);

  const accountQuota = (account: { id: string; antigravityQuota?: AntigravityAccountQuota | undefined }) => {
    const live = quotaByAccount[account.id];
    return { quota: live?.quota ?? account.antigravityQuota, error: live?.error };
  };
  const showAccountQuotas = antigravity && accountEntries.some((account) => {
    const { quota, error } = accountQuota(account);
    return Boolean(quota || error);
  });


  const accountQueryMatches = Boolean(
    normalizedQuery &&
      accountEntries.some((account) => account.name.toLocaleLowerCase().includes(normalizedQuery)),
  );

  const searching = normalizedQuery.length > 0;
  // Mirror Codex Login search: account hits keep the active vendor's models;
  // otherwise filter models (cross-vendor when searching by model name).
  const visibleModels = useMemo(() => {
    if (!searching || accountQueryMatches) return grouped[activeVendor];
    const vendorName = t(VENDOR_LABEL_KEYS[activeVendor]).toLocaleLowerCase();
    if (vendorName.includes(normalizedQuery)) return grouped[activeVendor];
    return filterAcpModels(models, normalizedQuery);
  }, [searching, accountQueryMatches, grouped, activeVendor, models, normalizedQuery, t]);

  const vendorCounts = useMemo(() => {
    if (!searching || accountQueryMatches) return grouped;
    return groupAcpModelsByVendor(filterAcpModels(models, normalizedQuery));
  }, [searching, accountQueryMatches, grouped, models, normalizedQuery]);

  const visibleVendors = ACP_MODEL_VENDORS.filter((vendor) =>
    !searching ||
    vendor === activeVendor ||
    vendorCounts[vendor].length > 0 ||
    t(VENDOR_LABEL_KEYS[vendor]).toLocaleLowerCase().includes(normalizedQuery),
  );

  const visibleAccounts = accountEntries.filter((account) =>
    !accountQueryMatches || account.name.toLocaleLowerCase().includes(normalizedQuery),
  );

  const selectedModel =
    models.find((model) => model.id === selectedModelId) ??
    knownModels?.find((model) => model.id === selectedModelId);
  const selectedDisplay = selectedModel
    ? describeAcpModel(selectedModel, t)
    : selectedModelId
      ? describeAcpModelId(selectedModelId, t)
      : undefined;
  const selectedThinking = thinking?.options.find(option => option.value === thinking.value);
  const triggerLabel = selectedDisplay?.label ?? t("settings.acpModel.default");
  const selectedTags = selectedDisplay?.tags.map(tag => tag.label) ?? [];
  if (selectedThinking) selectedTags.push(selectedThinking.label);
  const triggerDetails = [triggerLabel, ...selectedTags].join(" · ");
  const selectedAccount = selectedAccountId
    ? accountEntries.find((account) => account.id === selectedAccountId)
    : undefined;
  const selectedAccountName = selectedAccountId
    ? selectedAccount?.name ?? t("settings.grokApiKeys.unavailableAccount")
    : t("settings.grokApiKeys.unavailableAccount");
  const hoverDetails = [
    ...(loading ? [t("settings.acpModel.loading")] : []),
    ...selectedTags,
    accountTitle,
    selectedAccountName,
  ].join(" · ");

  const chooseModel = (modelId: string | undefined) => {
    if (readOnly) return;
    onChange(modelId);
    if (!antigravity) setOpen(false);
  };

  const chooseAccount = (accountId: string | undefined) => {
    if (accountReadOnly || !onAccountChange) return;
    if (accountId === selectedAccountId || (!accountId && !selectedAccountId)) return;
    onAccountChange(accountId);
  };

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className={`composer-model-trigger composer-acp-model-trigger${open ? " is-active" : ""}`}
      aria-label={`${t("composer.model.triggerAria", { label: triggerDetails })} · ${selectedAccountName}`}
      title={!showTooltip && selectedTags.length ? triggerDetails : undefined}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-busy={loading || undefined}
      disabled={disabled}
      onClick={() => {
        if (open) setOpen(false);
        else openPanel();
      }}
    >
      <span className="composer-model-picker-selection">
        <span className="composer-model-label is-medium">
          <span className="composer-model-label-name">{triggerLabel}</span>
          {selectedThinking && <span className="composer-model-label-effort">{selectedThinking.label}</span>}
        </span>
      </span>
      {loading ? (
        <LoaderCircle size={13} className="composer-acp-model-loading-icon spinning" aria-hidden />
      ) : (
        <ChevronDown size={13} className="composer-model-picker-chevron" aria-hidden />
      )}
    </button>
  );

  return (
    <span className="composer-model-selector is-compact-label">
      <ComposerHoverTooltip content={hoverDetails} disabled={!showTooltip || open}>
        {trigger}
      </ComposerHoverTooltip>
      {open ? (
        <ComposerAbovePanel
          anchorRef={anchorRef}
          triggerRef={triggerRef}
          className="composer-main-model-picker"
          label={t("settings.acpModel.title")}
          width={Math.max(476, anchorRef.current?.getBoundingClientRect().width ?? 476)}
          zIndex={panelZIndex}
          fixedHeight={PANEL_FIXED_HEIGHT}
          minHeight={PANEL_FIXED_HEIGHT}
          onClose={() => setOpen(false)}
        >
          <ComposerModelPickerTopbar harness={harness} onSwitched={() => setOpen(false)}>
            <div className="composer-main-model-picker-search">
              <Search size={15} aria-hidden />
              <input
                data-panel-autofocus
                value={query}
                disabled={disabled || loading}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("settings.acpModel.searchPlaceholder")}
                aria-label={t("settings.acpModel.searchPlaceholder")}
              />
            </div>
          </ComposerModelPickerTopbar>
          {!antigravity && <button
            type="button"
            className={`model-cascade-clear${!selectedModelId ? " is-active" : ""}`}
            disabled={readOnly}
            onClick={() => chooseModel(undefined)}
          >
            <span className="model-cascade-clear-label">{t("settings.acpModel.default")}</span>
            {!selectedModelId ? <Check size={14} aria-hidden /> : null}
          </button>}
          <div className="composer-main-model-picker-body">
            <div className="composer-main-model-picker-provider-column">
              <div className="composer-main-model-picker-section-label">
                {t("settings.acpModel.vendors")}
              </div>
              <div
                ref={vendorListRef}
                className="composer-main-model-picker-providers"
                aria-label={t("settings.acpModel.vendors")}
              >
                {visibleVendors.map((vendor) => (
                  <button
                    key={vendor}
                    type="button"
                    className={vendor === activeVendor ? "is-selected" : ""}
                    aria-pressed={vendor === activeVendor}
                    onClick={() => {
                      setActiveVendor(vendor);
                      if (searching) setQuery("");
                    }}
                  >
                    <img
                      className="composer-main-model-picker-provider-icon"
                      src={ACP_MODEL_VENDOR_ICONS[vendor]}
                      alt=""
                      aria-hidden
                    />
                    <span>{t(VENDOR_LABEL_KEYS[vendor])}</span>
                    {vendor === activeVendor ? <Check size={14} aria-hidden /> : null}
                  </button>
                ))}
              </div>
            </div>
            <div className="composer-main-model-picker-content">
              {showAccounts ? (
                <div className="composer-main-model-picker-accounts">
                  <div className="composer-main-model-picker-account-heading">
                    <div className="composer-main-model-picker-section-label">
                      {accountTitle}
                    </div>
                  </div>
                  <div
                    ref={accountListRef}
                    className={`composer-main-model-picker-account-list${showAccountQuotas ? " is-horizontal" : ""}`}
                    role={showAccountQuotas ? "group" : undefined}
                    aria-label={showAccountQuotas ? accountTitle : undefined}
                    tabIndex={showAccountQuotas && visibleAccounts.length ? 0 : undefined}
                  >
                    {visibleAccounts.map((account) => {
                      const unavailable = !account.enabled || account.oauthExpiresAt === 0;
                      const selected = account.id === selectedAccountId;
                      const { quota, error: quotaError } = accountQuota(account);
                      return (
                        <button
                          key={account.id}
                          type="button"
                          className={selected ? "is-selected" : ""}
                          aria-pressed={selected}
                          disabled={accountReadOnly || unavailable}
                          onClick={() => chooseAccount(account.id)}
                        >
                          <span className="composer-main-model-picker-account-details">
                            <span
                              className="composer-main-model-picker-account-name"
                              title={account.name}
                            >
                              {account.name}
                            </span>
                            {unavailable ? (
                              <span className="composer-main-model-picker-account-status">
                                {t("settings.grokApiKeys.unavailableAccount")}
                              </span>
                            ) : null}
                            {antigravity && (quota || quotaError) ? (
                              <ModelPickerAccountQuota
                                entries={quota ? antigravityPickerQuotaEntries(quota, antigravityQuotaGroupForVendor(activeVendor), t) : []}
                                error={quotaError} />
                            ) : null}
                          </span>
                          {selected ? <Check size={14} aria-hidden /> : null}
                        </button>
                      );
                    })}
                    {!accountEntries.length ? (
                      <p className="composer-main-model-picker-hint">
                        {t(antigravity ? "settings.antigravityAccounts.empty" : "settings.grokApiKeys.empty")}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <ComposerModelPickerHeading onRefresh={onRefreshModels} loading={loading} refreshDisabled={disabled} />
              <div
                ref={modelListRef}
                className="composer-main-model-picker-models"
                aria-label={t("settings.acpModel.models")}
              >
                {loading && visibleModels.length === 0 ? (
                  <p className="composer-main-model-picker-hint">
                    {t("settings.acpModel.loading")}
                  </p>
                ) : visibleModels.length ? (
                  <div className="composer-main-model-picker-model-grid composer-acp-model-grid">
                    {visibleModels.map((model) => {
                      const selected = model.id === selectedModelId;
                      const { label, tags } = describeAcpModel(model, t);
                      const currentLabel = model.current ? t("settings.acpModel.current") : undefined;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          className={selected ? "composer-acp-model-option is-selected" : "composer-acp-model-option"}
                          aria-pressed={selected}
                          title={[label, ...tags.map(tag => tag.label), currentLabel].filter(Boolean).join(" · ")}
                          disabled={disabled || readOnly || loading}
                          onClick={() => chooseModel(model.id)}
                        >
                          <span className="composer-acp-model-label">
                            <span>{currentLabel ? `${label} · ${currentLabel}` : label}</span>
                            {tags.length > 0 && <AcpModelTags tags={tags} />}
                          </span>
                          {selected ? <Check size={14} aria-hidden /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="composer-main-model-picker-hint">
                    {searching
                      ? t("settings.acpModel.noMatches")
                      : t("settings.acpModel.emptyVendor")}
                  </p>
                )}
              </div>
            </div>
          </div>
          {thinking && (
            <div className="composer-main-model-picker-effort">
              <ComposerThinkingEffortControl
                key={`${selectedAccountId}:${selectedModelId}`}
                efforts={thinking.options.map(option => option.value)}
                value={thinking.value}
                disabled={readOnly || disabled || thinking.loading}
                {...(thinking.loading ? { statusLabel: t("composer.mainPicker.loading") } : {})}
                formatEffort={value => thinking.options.find(option => option.value === value)?.label ?? value}
                onCommit={thinking.onChange}
              />
            </div>
          )}
          {error ? (
            <div className="composer-main-model-picker-error" role="alert">
              {t("settings.acpModel.loadError", { error: formatUserFacingError(error, { translate: t }) })}
            </div>
          ) : null}
        </ComposerAbovePanel>
      ) : null}
    </span>
  );
}
