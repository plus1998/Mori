import { UserFacingErrorText } from "./UserFacingErrorText";
import { Activity, ArrowDown, ArrowUp, Pencil, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { isMediaApiCompat, normalizeModelCapabilities, supportsModelCapability, type ModelCapability } from "../shared/api-compat";
import { endpointGroup } from "../shared/provider-endpoints";
import { CandidateCapabilities } from "./CandidateCapabilities";
import {
  candidateWithEndpoint,
  capabilitiesOnSwitch,
  endpointAddress,
  endpointGroups,
  endpointLabel,
  modelsForEndpoint,
  moveCandidate,
  providerErrorText,
  referenceList,
  safeOrigin,
} from "./candidate-model-controls";
import { CustomSelect } from "./components/CustomSelect";
import type { CandidateModelView, ProviderEndpoint, UpstreamModelOption } from "../shared/ipc";
import { CandidateModelSpecTable } from "./ModelSpecSummary";

function CandidateEndpointSelect({
  endpoints,
  value,
  disabled,
  onChange,
}: {
  endpoints: readonly ProviderEndpoint[];
  value: string;
  disabled?: boolean | undefined;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const current = endpoints.find((item) => item.id === value);
  return (
    <div className="candidate-endpoint-select">
      <span>{t("candidateModels.sectionEndpoint")}</span>
      <CustomSelect
        className="candidate-endpoint-control"
        title={current && [endpointLabel(current), endpointAddress(current)].filter(Boolean).join(" · ")}
        aria-label={t("candidateModels.supplierEndpoint")}
        value={value}
        disabled={disabled}
        placement="auto"
        menuMinWidth={280}
        menuAlign="end"
        onValueChange={onChange}
      >
        {!current && (
          <option disabled value={value}>{t("candidateModels.missingEndpoint")}</option>
        )}
        {endpoints.filter((item) => item.id === "default").map((item) => (
          <option value={item.id} key={item.id}>{endpointLabel(item)}</option>
        ))}
        {endpointGroups.map((group) => (
          <optgroup key={group} label={t("candidateModels.group." + group)}>
            {endpoints
              .filter((item) => item.id !== "default" && endpointGroup(item.apiCompat) === group)
              .map((item) => <option key={item.id} value={item.id}>{endpointLabel(item)}</option>)}
          </optgroup>
        ))}
      </CustomSelect>
    </div>
  );
}

interface CandidateModelPanelProps {
  endpoints: readonly ProviderEndpoint[];
  providerDirty: boolean;
  hasExistingApiKey: boolean;
  providerUnavailable?: string | undefined;
  onSaveProvider: () => Promise<unknown>;
  onCandidatesChanged: () => void;
  onDraftChange: (draft: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  endpointEditor?: ((candidates: readonly CandidateModelView[], locked: boolean) => React.ReactNode) | undefined;
  onEndpointChanged: (candidate: CandidateModelView) => void;
  providerId: string;
  models: UpstreamModelOption[];
  modelsLoading: boolean;
  modelsError?: string | undefined;
  busy: boolean | undefined;
  testingModelKey?: string | null | undefined;
  /** 编辑区保存后递增，让列表重新拉取最新 spec */
  refreshToken?: number | undefined;
  /** 编辑区里打开的候选模型；列表只负责标出它，表单本身在弹窗另一侧 */
  editingCandidateId?: string | null | undefined;
  onRefreshModels: () => void;
  onTestModel?: ((candidate: CandidateModelView, endpoint: ProviderEndpoint) => void) | undefined;
  onEditCandidate?: ((candidate: CandidateModelView) => void) | undefined;
  /** 候选模型被删除时通知外层（编辑区正在编辑它时要关掉） */
  onCandidateDeleted?: ((candidateId: string) => void) | undefined;
  /** Fired after candidate models are successfully imported (bulk add). */
  onCandidatesAdded?: ((candidates: CandidateModelView[]) => void) | undefined;
}

export function CandidateModelPanel({
  endpoints,
  providerDirty,
  hasExistingApiKey,
  providerUnavailable,
  onSaveProvider,
  onCandidatesChanged,
  onDraftChange,
  onSavingChange,
  endpointEditor,
  onEndpointChanged,
  providerId,
  models,
  modelsLoading,
  modelsError,
  busy,
  testingModelKey,
  refreshToken,
  editingCandidateId,
  onRefreshModels,
  onTestModel,
  onEditCandidate,
  onCandidateDeleted,
  onCandidatesAdded,
}: CandidateModelPanelProps) {
  const { t } = useTranslation();
  const [candidates, setCandidates] = useState<CandidateModelView[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    candidateId: string;
    endpointId: string;
    references?: string[];
    lookupError?: string;
  }>();
  const requestId = useRef(0);
  const locked = Boolean(busy || loading || saving || testingModelKey);
  const candidateLocked = locked || providerDirty || Boolean(editingCandidateId || pending);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<"list" | "manual">("list");

  useEffect(() => {
    onDraftChange(Boolean(pending || pickerOpen));
  }, [onDraftChange, pending, pickerOpen]);

  useEffect(() => {
    onSavingChange(saving);
  }, [onSavingChange, saving]);

  const loadCandidates = useCallback(async () => {
    if (!providerId) return;
    const id = ++requestId.current;
    setLoading(true);
    try {
      const result = await window.eco!.listCandidateModels(providerId);
      if (requestId.current === id) setCandidates(result);
    } catch (cause) {
      if (requestId.current === id) setError(providerErrorText(cause));
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }, [providerId]);

  useEffect(() => {
    void loadCandidates();
    return () => { requestId.current++; };
  }, [loadCandidates, refreshToken]);

  async function persist(write: () => Promise<void>) {
    if (locked || providerDirty) return;
    setSaving(true);
    setError("");
    try {
      await write();
      setPending(undefined);
      setPickerOpen(false);
      setPickerTab("list");
      onCandidatesChanged();
      await loadCandidates();
    } catch (cause) {
      setError(providerErrorText(cause));
    } finally {
      setSaving(false);
    }
  }

  async function changeEndpoint(candidate: CandidateModelView, endpointId: string) {
    setError("");
    if (endpointId === (candidate.endpointId ?? "default")) {
      setPending(undefined);
      return;
    }
    const draft = { candidateId: candidate.id, endpointId };
    setPending(draft);
    try {
      const references = await window.eco!.listCandidateReferences(candidate.id);
      setPending((current) => current === draft ? { ...draft, references } : current);
    } catch (cause) {
      setPending((current) => current === draft ? { ...draft, lookupError: providerErrorText(cause) } : current);
    }
  }

  function saveEndpoint(candidate: CandidateModelView, endpoint: ProviderEndpoint, duplicate: boolean) {
    void persist(async () => {
      const updated = await window.eco!.saveCandidateModel(candidateWithEndpoint(candidate, endpoint, duplicate));
      if (!duplicate) onEndpointChanged(updated);
      else onCandidatesAdded?.([updated]);
    });
  }

  const handleDelete = async (candidate: CandidateModelView, label: string) => {
    setError("");
    setSaving(true);
    try {
      const references = await window.eco!.listCandidateReferences(candidate.id);
      const inUse = references.length > 0;
      const prompt = t("candidateModels.confirmDelete", { model: candidate.modelId, endpoint: label });
      const warning = inUse
        ? "\n\n" + t("candidateModels.deleteWarning", { references: referenceList(references, t) })
        : "";
      if (!window.confirm(prompt + warning)) return;
      await window.eco!.deleteCandidateModel(candidate.id, inUse);
      onCandidatesChanged();
      await loadCandidates();
      onCandidateDeleted?.(candidate.id);
    } catch (cause) {
      setError(providerErrorText(cause));
    } finally {
      setSaving(false);
    }
  };

  function reorder(id: string, direction: -1 | 1) {
    void persist(async () => {
      await window.eco!.reorderCandidateModels(providerId, moveCandidate(candidates, id, direction));
    });
  }

  return (
    <aside className="candidate-panel">
      <div className="candidate-panel-header">
        <div className="candidate-panel-title-row">
          <span className="candidate-panel-title">{t("settings.models.candidateModels")}</span>
          {candidates.length > 0 ? (
            <span className="candidate-panel-count" aria-hidden="true">
              {candidates.length}
            </span>
          ) : null}
        </div>
        <div className="candidate-panel-header-actions">
          <button
            type="button"
            className="mcp-icon-button candidate-panel-icon-btn"
            disabled={locked || Boolean(pending)}
            onClick={() => { setError(""); void loadCandidates(); }}
            title={t("common.refresh")}
            aria-label={t("common.refresh")}
          >
            <RefreshCw size={14} className={loading ? "model-refresh-spin" : undefined} />
          </button>
          <button
            type="button"
            className="mcp-icon-button candidate-panel-icon-btn"
            disabled={candidateLocked}
            onClick={() => {
              setError("");
              setPickerOpen(true);
            }}
            title={t("candidateModels.add")}
            aria-label={t("candidateModels.add")}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      {error && !pickerOpen && !pending && (
        <div className="provider-form-error candidate-panel-error" role="alert"><UserFacingErrorText error={error} /></div>
      )}
      <div className="candidate-panel-body">
        {providerUnavailable && <p className="mcp-field-hint">{providerUnavailable}</p>}
        {providerDirty && (
          <div className="candidate-provider-draft">
            <span className="mcp-field-hint">{t("candidateModels.saveProviderFirst")}</span>
            <button
              type="button"
              className="settings-secondary-button"
              disabled={locked}
              onClick={() => void onSaveProvider()}
            >
              {t("candidateModels.applyProvider")}
            </button>
          </div>
        )}
        {endpointEditor && (
          <details className="candidate-endpoint-settings">
            <summary>{t("candidateModels.additionalEndpoints")}</summary>
            {endpointEditor(candidates, locked || Boolean(editingCandidateId || pending))}
          </details>
        )}
        {candidates.length === 0 ? (
          <p className="candidate-models-empty">{t("candidateModels.empty")}</p>
        ) : (
          <div className="candidate-models-list">
            {candidates.map((candidate, index) => {
              const currentId = candidate.endpointId ?? "default";
              const endpoint = endpoints.find((entry) => entry.id === currentId);
              const draft = pending?.candidateId === candidate.id ? pending : undefined;
              const next = draft && endpoints.find((entry) => entry.id === draft.endpointId);
              const duplicate = next && candidates.some((item) => item.modelId === candidate.modelId &&
                (item.endpointId ?? "default") === next.id);
              const label = endpoint ? endpointLabel(endpoint) : t("candidateModels.missingEndpoint");
              const referenceText = draft?.references && referenceList(draft.references, t);
              const requiresRepair = !endpoint || candidate.capabilities?.length === 0;
              const target = safeOrigin(endpoint?.baseUrl);
              const needsGrant = target && target !== safeOrigin(endpoints[0]?.baseUrl)
                && endpoint?.credentialOrigin !== target;
              const unavailableReason = needsGrant ? t("candidateModels.grantRequired", { origin: target })
                : !hasExistingApiKey && isMediaApiCompat(endpoint?.apiCompat)
                  ? t("candidateModels.keyMissing") : undefined;
              const displayProtocol = next?.apiCompat ?? candidate.apiCompat ?? endpoint?.apiCompat;
              const displayCapabilities = next ? capabilitiesOnSwitch(candidate, next) : candidate.capabilities;
              const displayName = candidate.displayName || candidate.modelsDevLabel || candidate.modelId;
              return (
                <div
                  key={candidate.id}
                  data-candidate-id={candidate.id}
                  className={`candidate-model-card${editingCandidateId === candidate.id ? " is-editing" : ""}`}
                >
                  <div className="candidate-model-summary">
                    <div className="candidate-model-summary-header">
                      <div className="candidate-model-summary-main">
                        <span
                          className="candidate-model-display-name"
                          title={displayName}
                        >
                          {displayName}
                        </span>
                        <span className="candidate-model-id" title={candidate.modelId}>
                          {candidate.modelId}
                        </span>
                      </div>
                      <div className="candidate-model-actions">
                        {candidates.length > 1 && <>
                          <button type="button" className="mcp-icon-button candidate-move"
                            aria-label={t("candidateModels.moveUp")} title={t("candidateModels.moveUp")}
                            disabled={candidateLocked || index === 0} onClick={() => reorder(candidate.id, -1)}>
                            <ArrowUp size={13} />
                          </button>
                          <button type="button" className="mcp-icon-button candidate-move"
                            aria-label={t("candidateModels.moveDown")} title={t("candidateModels.moveDown")}
                            disabled={candidateLocked || index === candidates.length - 1} onClick={() => reorder(candidate.id, 1)}>
                            <ArrowDown size={13} />
                          </button>
                        </>}
                        {onTestModel && endpoint ? (
                          <button
                            type="button"
                            className="mcp-icon-button"
                            title={t("settings.models.testConnectivity", { name: [candidate.modelId, label].join(" · ") })}
                            aria-label={t("settings.models.testConnectivity", { name: [candidate.modelId, label].join(" · ") })}
                            disabled={candidateLocked || Boolean(providerUnavailable || unavailableReason) || requiresRepair}
                            onClick={() => onTestModel(candidate, endpoint)}
                          >
                            {testingModelKey === candidate.id ? (
                              <RefreshCw size={14} className="model-refresh-spin" />
                            ) : (
                              <Activity size={14} />
                            )}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="mcp-icon-button candidate-model-edit-btn"
                          title={t("common.edit")}
                          aria-label={t("common.edit")}
                          disabled={locked || providerDirty || Boolean(pending) || editingCandidateId === candidate.id}
                          onClick={() => onEditCandidate?.(candidate)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="mcp-icon-button candidate-model-delete"
                          title={t("common.delete")}
                          aria-label={t("common.delete")}
                          disabled={candidateLocked}
                          onClick={() => void handleDelete(candidate, label)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <CandidateEndpointSelect
                      endpoints={endpoints}
                      value={draft?.endpointId ?? currentId}
                      disabled={candidateLocked && (!draft || locked || providerDirty)}
                      onChange={(id) => void changeEndpoint(candidate, id)}
                    />
                    {draft && next && (
                      <div className="candidate-endpoint-pending">
                        <span className="mcp-field-hint">
                          {t("candidateModels.savedEndpoint", { name: label })}
                        </span>
                        {draft.lookupError ? (
                          <div className="provider-form-error" role="alert">
                            <UserFacingErrorText error={draft.lookupError} />
                            <button type="button" className="settings-secondary-button"
                              onClick={() => void changeEndpoint(candidate, draft.endpointId)}>
                              {t("common.refresh")}
                            </button>
                          </div>
                        ) : draft.references === undefined && <span role="status">{t("common.loading")}</span>}
                        {referenceText && (
                          <span role="status">{t("candidateModels.inUse", { references: referenceText })}</span>
                        )}
                        {duplicate && <span role="alert">{t("candidateModels.alreadyAdded")}</span>}
                        {error && <div className="provider-form-error" role="alert"><UserFacingErrorText error={error} /></div>}
                        <div className="candidate-endpoint-actions">
                          <button type="button" className="settings-secondary-button" disabled={saving}
                            onClick={() => { setPending(undefined); setError(""); }}>
                            {t("common.cancel")}
                          </button>
                          <button type="button" className="settings-secondary-button"
                            disabled={locked || !draft.references || duplicate || providerDirty}
                            onClick={() => saveEndpoint(candidate, next, true)}>
                            {t("candidateModels.newUsage")}
                          </button>
                          {!referenceText && <button type="button" className="mcp-save-button"
                            disabled={locked || !draft.references || duplicate || providerDirty}
                            onClick={() => saveEndpoint(candidate, next, false)}>
                            {t("common.save")}
                          </button>}
                        </div>
                      </div>
                    )}
                    {displayProtocol && (
                      <CandidateCapabilities
                        protocol={displayProtocol}
                        capabilities={displayCapabilities}
                      />
                    )}
                    {!providerUnavailable && !next && unavailableReason && (
                      <span className="mcp-field-hint">{unavailableReason}</span>
                    )}
                    {endpoint && !next && supportsModelCapability(candidate, "chat", endpoint.apiCompat) && (
                      <CandidateModelSpecTable candidate={candidate} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {pickerOpen && createPortal(
        <CandidateModelPickerModal
          models={models}
          candidates={candidates}
          canRefresh={!providerUnavailable && !providerDirty}
          loading={modelsLoading}
          tab={pickerTab}
          onTabChange={(tab) => { setError(""); setPickerTab(tab); }}
          onClose={() => {
            setError("");
            setPickerOpen(false);
            setPickerTab("list");
          }}
          endpoints={endpoints}
          saving={locked || providerDirty}
          error={error || (pickerTab === "list" ? modelsError || providerUnavailable || "" : "")}
          onConfirm={(ids, endpointId) =>
            void persist(async () => {
              const imported = await window.eco!.bulkImportCandidateModels(providerId, ids, endpointId);
              if (imported.length) onCandidatesAdded?.(imported);
            })
          }
          onManualAdd={(modelId, endpointId, capabilities, displayName) =>
            void persist(async () => {
              await window.eco!.saveCandidateModel({
                providerId,
                modelId,
                endpointId,
                capabilities,
                ...(displayName ? { displayName } : {}),
              });
            })
          }
          onRefreshModels={onRefreshModels}
        />,
        document.body,
      )}
    </aside>
  );
}

interface CandidateModelPickerModalProps {
  candidates: readonly CandidateModelView[];
  canRefresh: boolean;
  models: UpstreamModelOption[];
  loading: boolean;
  tab: "list" | "manual";
  onTabChange: (tab: "list" | "manual") => void;
  onClose: () => void;
  endpoints: readonly ProviderEndpoint[];
  saving: boolean;
  error: string;
  onConfirm: (selectedModelIds: string[], endpointId: string) => void;
  onManualAdd: (modelId: string, endpointId: string, capabilities: ModelCapability[], displayName?: string) => void;
  onRefreshModels: () => void;
}

function CandidateModelPickerModal({
  endpoints,
  saving,
  error,
  models: upstreamModels,
  candidates,
  canRefresh,
  loading,
  tab,
  onTabChange,
  onClose,
  onConfirm,
  onManualAdd,
  onRefreshModels,
}: CandidateModelPickerModalProps) {
  const { t } = useTranslation();
  const [endpointId, setEndpointId] = useState("default");
  const [declared, setDeclared] = useState<ModelCapability[]>();
  const endpoint = endpoints.find((item) => item.id === endpointId);
  const models = useMemo(
    () => modelsForEndpoint(upstreamModels, candidates, endpointId),
    [upstreamModels, candidates, endpointId],
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [manualModelId, setManualModelId] = useState("");
  const [manualDisplayName, setManualDisplayName] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedModelIds = models.filter((item) => selected.has(item.id)).map((item) => item.id);
  const alreadyAdded = candidates.some((candidate) =>
    candidate.modelId === manualModelId.trim() && (candidate.endpointId ?? "default") === endpointId);
  const handleManualSubmit = () => {
    const id = manualModelId.trim();
    if (!id || !endpoint || alreadyAdded || saving) return;
    onManualAdd(id, endpointId, normalizeModelCapabilities(endpoint.apiCompat, declared),
      manualDisplayName.trim() || undefined);
  };

  const filteredModels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return models;
    }
    return models.filter((model) => {
      const label = (model.displayName || model.id).toLowerCase();
      return label.includes(query) || model.id.toLowerCase().includes(query);
    });
  }, [models, searchQuery]);

  const toggleSelection = (modelId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(modelId)) {
        next.delete(modelId);
      } else {
        next.add(modelId);
      }
      return next;
    });
  };

  const selectAll = () => {
    if (searchQuery.trim()) {
      setSelected((prev) => {
        const next = new Set(prev);
        for (const model of filteredModels) {
          next.add(model.id);
        }
        return next;
      });
      return;
    }
    setSelected(new Set(models.map((m) => m.id)));
  };

  const clearSelection = () => {
    setSelected(new Set());
  };

  return (
    <div className="settings-modal-backdrop candidate-picker-backdrop">
      <div
        className="settings-modal candidate-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="candidate-picker-title"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          event.stopPropagation();
          if (!saving) onClose();
        }}
      >
        <header className="settings-modal-header">
          <h2 id="candidate-picker-title" className="settings-modal-title">
            {t("candidateModels.pickerTitle")}
          </h2>
          <button type="button" className="mcp-icon-button" disabled={saving} onClick={onClose} aria-label={t("common.close")}>
            <X size={18} />
          </button>
        </header>
        <div className="candidate-picker-body">
          <CandidateEndpointSelect
            endpoints={endpoints}
            value={endpointId}
            disabled={saving}
            onChange={(id) => {
              if (id === endpointId) return;
              setEndpointId(id);
              setDeclared(undefined);
              const available = modelsForEndpoint(upstreamModels, candidates, id);
              setSelected(new Set(available.filter((item) => selected.has(item.id)).map((item) => item.id)));
            }}
          />
          {endpoint && (
            <CandidateCapabilities
              protocol={endpoint.apiCompat}
              {...(tab === "manual" ? { capabilities: declared, onChange: setDeclared } : {})}
              disabled={saving}
            />
          )}
          {error && (
            <div className="provider-form-error" role="alert">
              <UserFacingErrorText error={error} />
            </div>
          )}
          <div className="candidate-picker-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              className={`candidate-picker-tab${tab === "list" ? " is-active" : ""}`}
              disabled={saving}
              aria-selected={tab === "list"}
              onClick={() => onTabChange("list")}
            >
              {t("candidateModels.tabList")}
            </button>
            <button
              type="button"
              role="tab"
              className={`candidate-picker-tab${tab === "manual" ? " is-active" : ""}`}
              disabled={saving}
              aria-selected={tab === "manual"}
              onClick={() => onTabChange("manual")}
            >
              {t("candidateModels.tabManual")}
            </button>
          </div>

          {tab === "manual" ? (
            <div className="candidate-picker-manual-form">
              <label className="candidate-picker-manual-field">
                <span className="candidate-picker-manual-label">
                  {endpoint?.apiCompat.startsWith("doubao_") ? t("candidateModels.resourceId") : "Model ID"}
                </span>
                <input
                  className="mcp-field-input"
                  disabled={saving}
                  aria-invalid={alreadyAdded}
                  value={manualModelId}
                  placeholder={t("candidateModels.manualModelIdPlaceholder")}
                  autoFocus
                  onChange={(e) => setManualModelId(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && handleManualSubmit()}
                />
              </label>
              <label className="candidate-picker-manual-field">
                <span className="candidate-picker-manual-label">{t("candidateModels.displayName")}</span>
                <input
                  className="mcp-field-input"
                  disabled={saving}
                  value={manualDisplayName}
                  placeholder={t("candidateModels.manualDisplayNamePlaceholder")}
                  onChange={(e) => setManualDisplayName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && handleManualSubmit()}
                />
              </label>
              {alreadyAdded && <span role="alert" className="provider-form-error">{t("candidateModels.alreadyAdded")}</span>}
            </div>
          ) : (
            <>
              <div className="candidate-picker-toolbar">
                <button type="button" className="settings-secondary-button" disabled={saving || !models.length} onClick={selectAll}>
                  {t("candidateModels.selectAll")}
                </button>
                <button type="button" className="settings-secondary-button" disabled={saving || !selectedModelIds.length} onClick={clearSelection}>
                  {t("candidateModels.clearSelection")}
                </button>
                <button
                  type="button"
                  className="settings-secondary-button"
                  disabled={loading || saving || !canRefresh}
                  onClick={onRefreshModels}
                >
                  <RefreshCw size={14} className={loading ? "model-refresh-spin" : undefined} />
                  {t("candidateModels.refreshList")}
                </button>
                <span className="candidate-picker-count">
                  {t("candidateModels.selectedCount", {
                    selected: selectedModelIds.length,
                    total: models.length,
                  })}
                </span>
              </div>
              <label className="candidate-picker-search">
                <Search size={14} aria-hidden />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  placeholder={t("candidateModels.searchPlaceholder")}
                  aria-label={t("candidateModels.searchPlaceholder")}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="candidate-picker-search-clear"
                    aria-label={t("common.close")}
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X size={12} aria-hidden />
                  </button>
                ) : null}
              </label>
              {loading && models.length === 0 ? (
                <p className="candidate-picker-loading">{t("candidateModels.loading")}</p>
              ) : models.length === 0 ? (
                <p className="candidate-picker-empty">{t("candidateModels.noneAvailable")}</p>
              ) : filteredModels.length === 0 ? (
                <p className="candidate-picker-empty">{t("modelCascade.noMatch")}</p>
              ) : (
                <div className="candidate-picker-list">
                  {filteredModels.map((model) => (
                    <label key={model.id} className="candidate-picker-item">
                      <input
                        type="checkbox"
                        disabled={saving}
                        checked={selected.has(model.id)}
                        onChange={() => toggleSelection(model.id)}
                      />
                      <span className="candidate-picker-item-label">
                        {model.displayName || model.id}
                        {model.displayName && model.displayName !== model.id && (
                          <span className="candidate-model-id">{model.id}</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <footer className="settings-modal-footer settings-modal-footer-split">
          <span />
          <div className="settings-modal-footer-actions">
            <button type="button" className="settings-modal-cancel" disabled={saving} onClick={onClose}>
              {t("common.cancel")}
            </button>
            {tab === "list" ? (
              <button
                type="button"
                className="mcp-save-button"
                disabled={saving || loading || !endpoint || selectedModelIds.length === 0}
                onClick={() => onConfirm(selectedModelIds, endpointId)}
              >
                {t("candidateModels.addCount", {
                  count: selectedModelIds.length > 0 ? `(${selectedModelIds.length})` : "",
                })}
              </button>
            ) : (
              <button
                type="button"
                className="mcp-save-button"
                disabled={saving || !endpoint || !manualModelId.trim() || alreadyAdded}
                onClick={handleManualSubmit}
              >
                {t("candidateModels.manualAdd")}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
