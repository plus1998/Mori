import { UserFacingErrorText } from "./UserFacingErrorText";
import { X } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  CandidateModelInput,
  CandidateModelView,
  ModelsDevMapping,
  ModelsDevModelOption,
  ProviderEndpoint,
  RouteCapabilityHint,
  RoutePricingHint,
  RuntimeRoleRouteConfig,
} from "../shared/ipc";
import { isChatApiCompat, normalizeModelCapabilities, type ModelCapability } from "../shared/api-compat";
import { CODEX_GATEWAY_REASONING_EFFORTS, type CodexGatewayReasoningEffort } from "../shared/codex-gateway-reasoning";
import { CandidateCapabilities } from "./CandidateCapabilities";
import { endpointLabel, providerErrorText, referenceList } from "./candidate-model-controls";
import { resolveProviderBrandLogo } from "../shared/provider-brand-logo";
import {
  isRateFormValueValid,
  isTokenFormValueValid,
  type ManualSpecFormFields,
  prefillManualSpecFormFromCandidate,
  prefillManualSpecFormFromHints,
  tryFormToManualSpec,
} from "./agent-resource-manual-spec-form";
import { shortcutMatches } from "./keyboard-shortcuts";
import { ModelCascadeSelect } from "./ModelCascadeSelect";
import { ModelManualSpecPanel } from "./ModelManualSpecPanel";

export interface CandidateModelEditorHandle {
  hasPendingEdits: () => boolean;
  savePendingEdits: () => Promise<void>;
}

interface CandidateModelEditorProps {
  providerId: string;
  endpoints: readonly ProviderEndpoint[];
  candidate: CandidateModelView;
  modelsDevOptions: readonly ModelsDevModelOption[];
  modelsDevLoading: boolean;
  busy?: boolean | undefined;
  onSavingChange: (busy: boolean) => void;
  error?: string | undefined;
  onClose: () => void;
  onSaved: (candidateId: string) => void;
  onError: (message: string) => void;
}

async function lookupCandidateRouteHints(
  providerId: string,
  modelId: string,
  mapping?: ModelsDevMapping,
): Promise<{ capability?: RouteCapabilityHint; pricing?: RoutePricingHint }> {
  const route: RuntimeRoleRouteConfig = {
    role: "main",
    providerId,
    modelId,
    ...(mapping ? { modelsDevMapping: mapping } : {}),
  };
  const [capabilities, pricing] = await Promise.all([
    window.eco!.getRouteCapabilities([route]),
    window.eco!.getRoutePricing([route]),
  ]);
  return {
    ...(capabilities[0] ? { capability: capabilities[0] } : {}),
    ...(pricing[0] ? { pricing: pricing[0] } : {}),
  };
}

/**
 * 候选模型编辑区。
 *
 * 服务商配置表单在编辑候选模型时让位（CSS 收起、DOM 保留以不丢表单状态），
 * 这块区域接管左侧空间；候选模型列表保持原位可点击切换。
 */
export const CandidateModelEditor = forwardRef<CandidateModelEditorHandle, CandidateModelEditorProps>(
  function CandidateModelEditor(
    {
      providerId,
      endpoints,
      candidate,
      modelsDevOptions,
      modelsDevLoading,
      busy: parentBusy,
      error,
      onSavingChange,
      onClose,
      onSaved,
      onError,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const [modelId, setModelId] = useState(candidate.modelId);
    const endpointId = candidate.endpointId ?? "default";
    const endpoint = endpoints.find((entry) => entry.id === endpointId);
    const [capabilities, setCapabilities] = useState<ModelCapability[] | undefined>(candidate.capabilities);
    const chatProtocol = isChatApiCompat(endpoint?.apiCompat);
    const showChatSpec = chatProtocol && (!capabilities || capabilities.includes("chat"));
    const [displayName, setDisplayName] = useState(candidate.displayName ?? "");
    const [codexEfforts, setCodexEfforts] = useState<CodexGatewayReasoningEffort[]>(candidate.codexGatewayReasoningEfforts ?? []);
    const codexEffortsEdited = useRef(false);
    const [mapping, setMapping] = useState<ModelsDevMapping | undefined>(candidate.modelsDevMapping);
    const [form, setForm] = useState<ManualSpecFormFields>(() =>
      prefillManualSpecFormFromCandidate(candidate),
    );
    const [autoCapability, setAutoCapability] = useState<RouteCapabilityHint | undefined>(undefined);
    const [autoPricing, setAutoPricing] = useState<RoutePricingHint | undefined>(undefined);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const specEdited = useRef(false);
    const busy = parentBusy || saving;
    const candidateRef = useRef(candidate);
    candidateRef.current = candidate;

    const cascadeOptions = useMemo(
      () =>
        modelsDevOptions.map((option) => {
          const providerIcon = resolveProviderBrandLogo({
            name: option.providerKey,
            model: option.modelId,
          })?.iconSrc;
          return {
            key: `${option.providerKey}::${option.modelId}`,
            providerId: option.providerKey,
            providerName: option.providerKey,
            ...(providerIcon ? { providerIcon } : {}),
            modelId: option.modelId,
            label: option.displayName,
            description: option.modelId,
          };
        }),
      [modelsDevOptions],
    );

    const loadHints = useCallback(
      async (
        targetCandidateId: string,
        targetModelId: string,
        nextMapping?: ModelsDevMapping,
        replaceForm = false,
      ) => {
        try {
          const hints = await lookupCandidateRouteHints(providerId, targetModelId, nextMapping);
          if (candidateRef.current.id !== targetCandidateId) {
            return;
          }
          setAutoCapability(hints.capability);
          setAutoPricing(hints.pricing);
          if (replaceForm && !specEdited.current) {
            setForm((current) => ({
              ...prefillManualSpecFormFromHints(hints.capability, hints.pricing),
              supportsNativeWebSearch: current.supportsNativeWebSearch,
              supportsRemoteCompaction: current.supportsRemoteCompaction,
            }));
          }
        } catch {
          // Optional reference data should not prevent manual editing or expose upstream errors.
        }
      },
      [providerId],
    );

    const loadHintsRef = useRef(loadHints);
    loadHintsRef.current = loadHints;

    // 外层用 key={candidate.id} 挂载，切换编辑对象会重新挂载；这里只拉一次 catalog 参考值。
    useEffect(() => {
      const target = candidateRef.current;
      if (chatProtocol) void loadHintsRef.current(target.id, target.modelId, target.modelsDevMapping, !target.manualSpec);
    }, [chatProtocol]);

    const handleMappingChange = async (next: ModelsDevMapping | undefined) => {
      specEdited.current = false;
      setMapping(next);
      await loadHints(candidate.id, modelId.trim() || candidate.modelId, next, true);
    };

    const modelIdMissing = !modelId.trim();
    const hasInvalidField =
      showChatSpec && (!isTokenFormValueValid(form.contextTokens) ||
      !isTokenFormValueValid(form.maxOutputTokens) ||
      !isRateFormValueValid(form.inputPerM) ||
      !isRateFormValueValid(form.outputPerM) ||
      !isRateFormValueValid(form.cacheReadPerM) ||
      !isRateFormValueValid(form.cacheWritePerM) ||
      !isRateFormValueValid(form.priceMultiplier));

    const persist = useCallback(async () => {
      if (savingRef.current || parentBusy) throw new Error(t("common.loading"));
      if (!endpoint) throw new Error(t("candidateModels.missingEndpoint"));
      if (modelIdMissing) throw new Error(t("modelSpec.modelIdRequired"));
      if (hasInvalidField) {
        throw new Error(t("modelSpec.validation.positiveNumber", { field: t("modelSpec.pricingPerM") }));
      }
      const nextCapabilities = normalizeModelCapabilities(endpoint.apiCompat, capabilities);
      const priorCapabilities = candidate.capabilities ?? normalizeModelCapabilities(endpoint.apiCompat);
      const input: CandidateModelInput = {
        id: candidate.id,
        providerId,
        modelId: modelId.trim(),
        endpointId,
        capabilities: nextCapabilities,
        sortOrder: candidate.sortOrder,
      };
      const trimmedDisplayName = displayName.trim();
      if (trimmedDisplayName) input.displayName = trimmedDisplayName;
      if (mapping) input.modelsDevMapping = mapping;
      const manualSpec = chatProtocol && specEdited.current ? tryFormToManualSpec(form) : candidate.manualSpec;
      if (manualSpec) input.manualSpec = manualSpec;
      if (endpoint.apiCompat === "openai_responses" && (codexEffortsEdited.current || manualSpec?.supportsReasoning === false))
        input.codexGatewayReasoningEfforts = manualSpec?.supportsReasoning === false ? [] : codexEfforts;

      savingRef.current = true;
      setSaving(true);
      onSavingChange(true);
      try {
        if (input.modelId !== candidate.modelId || priorCapabilities.some((item) => !nextCapabilities.includes(item))) {
          const references = await window.eco!.listCandidateReferences(candidate.id);
          if (references.length) {
            throw new Error(t("candidateModels.inUse", {
              references: referenceList(references, t),
            }));
          }
        }
        await window.eco!.saveCandidateModel(input);
        onSaved(candidate.id);
      } finally {
        savingRef.current = false;
        setSaving(false);
        onSavingChange(false);
      }
    }, [
      candidate,
      capabilities,
      chatProtocol,
      codexEfforts,
      endpoint,
      endpointId,
      displayName,
      form,
      hasInvalidField,
      mapping,
      modelId,
      modelIdMissing,
      onSaved,
      onSavingChange,
      parentBusy,
      providerId,
      t,
    ]);

    const handleSave = useCallback(async () => {
      try {
        await persist();
      } catch (error) {
        onError(providerErrorText(error));
      }
    }, [onError, persist]);

    useImperativeHandle(
      ref,
      () => ({
        hasPendingEdits: () => modelId !== candidate.modelId || displayName !== (candidate.displayName ?? "") ||
          specEdited.current || codexEffortsEdited.current || mapping !== candidate.modelsDevMapping || capabilities !== candidate.capabilities,
        savePendingEdits: async () => {
          await persist();
        },
      }),
      [candidate, capabilities, displayName, mapping, modelId, persist],
    );

    // ⌘/Ctrl + S 保存，Esc 取消（只在弹窗内部生效，且优先于弹窗自身的 Esc 关闭）
    useEffect(() => {
      const onKeyDown = (event: KeyboardEvent) => {
        const target = event.target;
        if (!(target instanceof Element) || !target.closest(".settings-modal-provider-editor")) {
          return;
        }
        if (shortcutMatches(event, "model-save")) {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) void handleSave();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) onClose();
        }
      };
      document.addEventListener("keydown", onKeyDown, true);
      return () => document.removeEventListener("keydown", onKeyDown, true);
    }, [busy, handleSave, onClose]);

    const autoResolvedMapping = autoCapability?.resolvedModelsDevMapping;
    const autoResolvedLabel = autoCapability?.resolvedModelsDevLabel;
    const hasManualMapping = Boolean(mapping);
    const manualLabel = mapping
      ? (cascadeOptions.find(
          (option) => option.providerId === mapping.providerKey && option.modelId === mapping.modelId,
        )?.label ?? `${mapping.providerKey}/${mapping.modelId}`)
      : undefined;
    const autoMatchSummary =
      autoResolvedLabel ??
      (autoResolvedMapping ? `${autoResolvedMapping.providerKey}/${autoResolvedMapping.modelId}` : undefined);
    const autoMatchedKey = autoResolvedMapping
      ? `${autoResolvedMapping.providerKey}::${autoResolvedMapping.modelId}`
      : undefined;

    return (
      <section className="candidate-editor" aria-label={t("candidateModels.editTitle")}>
        <header className="candidate-editor-header">
          <div className="candidate-editor-heading">
            <span className="candidate-editor-eyebrow">{t("candidateModels.editTitle")}</span>
            <span className="candidate-editor-model-id" title={candidate.modelId}>
              {candidate.modelId}
            </span>
          </div>
          <button
            type="button"
            className="mcp-icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label={t("candidateModels.cancelEdit")}
            title={t("candidateModels.cancelEdit")}
          >
            <X size={15} />
          </button>
        </header>

        <div className="candidate-editor-body">
          <section className="provider-form-section">
            <h4 className="provider-form-section-title">{t("candidateModels.sectionIdentity")}</h4>
            <label className="mcp-field">
              <span className="mcp-field-label">
                {endpoint?.apiCompat.startsWith("doubao_") ? t("candidateModels.resourceId") : "Model ID"}
                <span className="candidate-editor-required" aria-hidden>
                  *
                </span>
              </span>
              <input
                className="mcp-field-input"
                value={modelId}
                disabled={busy}
                onChange={(event) => {
                  setModelId(event.target.value);
                  setCodexEfforts([]);
                  codexEffortsEdited.current = true;
                }}
              />
              <span className="mcp-field-hint">
                {modelIdMissing ? t("modelSpec.modelIdRequired") : t("candidateModels.upstreamModelIdHint")}
              </span>
            </label>
            <label className="mcp-field">
              <span className="mcp-field-label">{t("candidateModels.displayName")}</span>
              <input
                className="mcp-field-input"
                value={displayName}
                placeholder={modelId.trim() || candidate.modelId}
                disabled={busy}
                onChange={(event) => setDisplayName(event.target.value)}
              />
              <span className="mcp-field-hint">{t("candidateModels.displayNameHint")}</span>
            </label>
          </section>

          {endpoint && (
            <section className="candidate-editor-section">
              <h4 className="candidate-editor-section-title">{t("candidateModels.capabilities")}</h4>
              <span className="mcp-field-hint">{endpointLabel(endpoint)}</span>
              <CandidateCapabilities
                protocol={endpoint.apiCompat}
                capabilities={capabilities}
                disabled={busy}
                onChange={setCapabilities}
              />
            </section>
          )}

          {showChatSpec && <>
            {endpoint?.apiCompat === "openai_responses" && form.supportsReasoning !== "no" && (
              <details className="candidate-editor-section">
                <summary className="candidate-editor-section-title">{t("gatewayReasoning.label")}</summary>
                <p className="mcp-field-hint">{t("gatewayReasoning.providerHint")}</p>
                <div className="candidate-editor-codex-efforts">
                  {CODEX_GATEWAY_REASONING_EFFORTS.map(level => (
                    <label key={level}>
                      <input type="checkbox" checked={codexEfforts.includes(level)} disabled={busy}
                        onChange={event => {
                          codexEffortsEdited.current = true;
                          const checked = event.currentTarget.checked;
                          setCodexEfforts(values => checked ? [...values, level] : values.filter(value => value !== level));
                        }} /> {t("gatewayReasoning.effort." + level)}
                    </label>
                  ))}
                </div>
              </details>
            )}
            <section className="candidate-editor-section">
              <h4 className="candidate-editor-section-title">{t("modelSpec.modelsDevMapping")}</h4>
              <ModelCascadeSelect
                value={
                  mapping
                    ? {
                        key: `${mapping.providerKey}::${mapping.modelId}`,
                        providerId: mapping.providerKey,
                        modelId: mapping.modelId,
                      }
                    : undefined
                }
                secondaryValue={
                  autoResolvedMapping
                    ? {
                        key: `${autoResolvedMapping.providerKey}::${autoResolvedMapping.modelId}`,
                        providerId: autoResolvedMapping.providerKey,
                        modelId: autoResolvedMapping.modelId,
                      }
                    : undefined
                }
                options={cascadeOptions}
                loading={modelsDevLoading}
                disabled={busy}
                clearable
                clearLabel={
                  autoMatchSummary
                    ? `${t("modelsDevSelect.auto")}${t("modelsDevSelect.currentMatch", { model: autoMatchSummary })}`
                    : `${t("modelsDevSelect.auto")}${t("modelsDevSelect.inferFromId")}`
                }
                placeholder={t("modelsDevSelect.placeholder")}
                renderExtra={
                  autoMatchedKey && !hasManualMapping
                    ? (option) =>
                        option.key === autoMatchedKey ? (
                          <span className="model-cascade-model-extra">
                            {t("modelsDevSelect.autoMatchedSuffix")}
                          </span>
                        ) : null
                    : undefined
                }
                footer={
                  manualLabel ? (
                    <p className="model-cascade-hint">
                      {t("modelsDevSelect.manualMapping", { model: manualLabel })}
                    </p>
                  ) : autoMatchSummary ? (
                    <p className="model-cascade-hint">
                      {t("modelsDevSelect.autoMatch", { model: autoMatchSummary })}
                    </p>
                  ) : (
                    <p className="model-cascade-hint is-unresolved">{t("modelsDevSelect.unresolved")}</p>
                  )
                }
                onChange={(selection) =>
                  void handleMappingChange(
                    selection ? { providerKey: selection.providerId, modelId: selection.modelId } : undefined,
                  )
                }
              />
            </section>

            <ModelManualSpecPanel
              variant="editor"
              value={form}
              {...(autoCapability ? { autoCapability } : {})}
              {...(autoPricing ? { autoPricing } : {})}
              {...(mapping ? { mapping } : {})}
              {...(busy !== undefined ? { disabled: busy } : {})}
              onChange={(patch) => {
                specEdited.current = true;
                setForm((prev) => ({ ...prev, ...patch }));
              }}
            />
          </>}
        </div>

        {error && <div className="provider-form-error candidate-editor-save-error" role="alert"><UserFacingErrorText error={error} /></div>}
        <footer className="candidate-editor-footer">
          <span className="candidate-editor-hint">{t("modelSpec.shortcutHint")}</span>
          <div className="candidate-editor-actions">
            <button type="button" className="settings-secondary-button" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="mcp-save-button candidate-editor-save"
              disabled={busy || !endpoint || capabilities?.length === 0 || modelIdMissing || hasInvalidField}
              onClick={() => void handleSave()}
            >
              {t("common.save")}
            </button>
          </div>
        </footer>
      </section>
    );
  },
);
