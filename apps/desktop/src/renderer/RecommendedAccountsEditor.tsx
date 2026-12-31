import { UserFacingErrorText } from "./UserFacingErrorText";
import { i18n } from "./i18n";
import "./recommended-accounts.css";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  RECOMMENDABLE_PROVIDERS,
  type RecommendableProvider,
  type RecommendedAccountPolicy,
  type RecommendedProviderRule,
  recommendedProviderLabel,
} from "../shared/recommended-accounts";
import { moriOperatorUiText } from "./mori-ui-copy";
import { QUOTA_POOL_PROVIDER_ICONS } from "./quota-pool";
import type { ThinkingEffort } from "../shared/ipc";
import { useTranslation } from "react-i18next";
import { useQuotaPools } from "./useQuotaPools";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";
const PoolDialog = lazy(() =>
  import("./CodexQuotaPoolDialog").then((m) => ({ default: m.CodexQuotaPoolDialog })),
);


export interface RecommendedAccountsEditorProps {
  value: RecommendedAccountPolicy;
  onChange: (next: RecommendedAccountPolicy) => void;
  disabled?: boolean;
  onPoolDialogClose?: () => void;
}

export function RecommendedAccountsEditor({
  value,
  onChange,
  disabled = false,
  onPoolDialogClose,
}: RecommendedAccountsEditorProps) {
  const { t: translate } = useTranslation();
  const pools = useQuotaPools();
  const [manage, setManage] = useState<RecommendableProvider>();
  const [advanced, setAdvanced] = useState(false);
  const selected = new Set(value.providers.map((rule) => rule.provider));
  return (
    <div className="mori-rec-editor">
      <div className="mori-rec-list">
        {RECOMMENDABLE_PROVIDERS.map((provider) => {
          const checked = selected.has(provider);
          const pool = pools[provider];
          return (
            <label className="mori-check mori-rec-provider" key={provider}>
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled || (checked && selected.size === 1)}
                onChange={() =>
                  onChange({
                    providers: checked
                      ? value.providers.filter((rule) => rule.provider !== provider)
                      : [...value.providers, { provider }],
                  })
                }
              />
              <img width="16" height="16" src={QUOTA_POOL_PROVIDER_ICONS[provider]} alt="" />
              <strong>{recommendedProviderLabel(provider)}</strong>
              <span><UserFacingErrorText error={pool.error || translate("quotaSelection.count", { count: pool.ids.length })} /></span>
            </label>
          );
        })}
      </div>
      <div className="mori-rec-controls">
        <span>{translate("quotaSelection.hint")}</span>
        <SettingsButton
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() =>
            setManage(
              value.providers.find((r) => !pools[r.provider].ids.length)?.provider ??
                value.providers[0]?.provider ??
                "codex",
            )
          }
        >
          {translate("quotaSelection.manage")} ↗
        </SettingsButton>
      </div>
      <SettingsButton
        type="button"
        variant="ghost"
        aria-expanded={advanced}
        onClick={() => setAdvanced(!advanced)}
      >
        {advanced ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {translate("quotaSelection.advanced")}
      </SettingsButton>
      {advanced && (
        <AdvancedOptions key={JSON.stringify(pools)} value={value} onChange={onChange} disabled={disabled} />
      )}
      {manage && (
        <Suspense fallback={<span>{translate("common.loading")}</span>}>
          <PoolDialog manageOnly initialTab={manage} onClose={() => { setManage(undefined); onPoolDialogClose?.(); }} />
        </Suspense>
      )}
    </div>
  );
}

function AdvancedOptions({ value, onChange, disabled = false }: RecommendedAccountsEditorProps) {
  const pools = useQuotaPools();
  const [expanded, setExpanded] = useState<Partial<Record<RecommendableProvider, boolean>>>({});
  const [catalogError, setCatalogError] = useState<Partial<Record<RecommendableProvider, string>>>({});
  const [codexModels, setCodexModels] = useState<
    Array<{ id: string; label: string; reasoningEfforts: string[]; defaultReasoningEffort?: string }>
  >([]);
  const [agyModels, setAgyModels] = useState<Array<{ id: string; label: string }>>([]);
  const [agyThinkingByModel, setAgyThinkingByModel] = useState<
    Record<string, Array<{ value: string; label: string }>>
  >({});
  const [agyThinkingLoading, setAgyThinkingLoading] = useState(false);
  const [agyThinkingError, setAgyThinkingError] = useState<string | null>(null);
  const [grokModels, setGrokModels] = useState<Array<{ id: string; label: string }>>([]);
  const [grokModelsLoading, setGrokModelsLoading] = useState(false);

  const selectedMap = new Map(value.providers.map((rule) => [rule.provider, rule]));
  const agySelected = selectedMap.has("antigravity");
  const agySelectedModelId = selectedMap.get("antigravity")?.modelId;
  useEffect(() => {
    if (!expanded.antigravity || !pools.antigravity.ids.length || !agySelected) return;
    let live = true;
    setAgyThinkingLoading(true);
    setAgyThinkingError(null);
    void (async () => {
      const api = window.eco!;
      const accounts = (await api.listAntigravityAccounts()).filter(
        (a) => a.connected && a.loginGeneration && pools.antigravity.ids.includes(a.id),
      );
      if (!live) return;
      if (!accounts.length) throw new Error(i18n.t("desktopGlobal.recommended.noAntigravity"));
      const results = await Promise.allSettled(
        accounts.map((a) => api.listAntigravityModels(a.id, agySelectedModelId)),
      );
      if (!live) return;
      const models = new Map<string, string>();
      const levels = new Map<string, string>();
      const errors: string[] = [];
      for (const result of results) {
        if (result.status === "rejected") {
          errors.push(String(result.reason));
          continue;
        }
        for (const model of result.value.models) models.set(model.id, model.displayName || model.id);
        if (agySelectedModelId && result.value.models.some((m) => m.id === agySelectedModelId))
          for (const level of result.value.thinkingLevels) levels.set(level.value, level.label);
      }
      setAgyModels([...models].map(([id, label]) => ({ id, label })));
      if (agySelectedModelId)
        setAgyThinkingByModel({
          [agySelectedModelId]: [...levels].map(([value, label]) => ({ value, label })),
        });
      setAgyThinkingError(errors.join(" · "));
    })()
      .catch((error) => {
        if (live) setAgyThinkingError(String(error));
      })
      .finally(() => {
        if (live) setAgyThinkingLoading(false);
      });
    return () => {
      live = false;
    };
  }, [expanded.antigravity, agySelectedModelId, pools, agySelected]);

  // Load model catalog lazily when a provider's advanced row is expanded
  useEffect(() => {
    const api = window.eco;
    if (!expanded.codex || !api?.getCodexModelCatalog || codexModels.length) return;
    let live = true;
    void api
      .getCodexModelCatalog()
      .then((catalog) => {
        if (!live) return;
        setCodexModels(
          catalog.models
            .filter((m) => !m.hidden)
            .map((m) => ({
              id: m.modelId,
              label: m.displayName || m.modelId,
              reasoningEfforts: m.reasoningEfforts ?? [],
              ...(m.defaultReasoningEffort ? { defaultReasoningEffort: m.defaultReasoningEffort } : {}),
            })),
        );
      })
      .catch((error) => {
        if (live) setCatalogError((prev) => ({ ...prev, codex: String(error) }));
      });
    return () => {
      live = false;
    };
  }, [expanded.codex, codexModels.length]);

  const modelsFor = (provider: RecommendableProvider): Array<{ id: string; label: string }> =>
    provider === "codex" ? codexModels : provider === "antigravity" ? agyModels : grokModels;

  const commit = (providers: RecommendedProviderRule[]) => {
    onChange({ providers });
  };

  const move = (index: number, offset: number) => {
    const next = [...value.providers];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    if (item) next.splice(target, 0, item);
    commit(next);
  };

  const updateRule = (
    provider: RecommendableProvider,
    patch: {
      modelId?: string;
      reasoningEffort?: ThinkingEffort | "";
      thinkingLevel?: string;
    },
  ) => {
    commit(
      value.providers.map((rule) => {
        if (rule.provider !== provider) return rule;
        const nextModelId = patch.modelId !== undefined ? patch.modelId : rule.modelId;
        let nextReasoningEffort: ThinkingEffort | undefined =
          patch.reasoningEffort !== undefined ? patch.reasoningEffort || undefined : rule.reasoningEffort;
        let nextThinkingLevel: string | undefined =
          patch.thinkingLevel !== undefined ? patch.thinkingLevel || undefined : rule.thinkingLevel;

        if (patch.modelId !== undefined && patch.modelId !== (rule.modelId ?? "")) {
          if (provider === "codex") {
            const targetModel = codexModels.find((m) => m.id === nextModelId);
            if (!nextModelId || !targetModel?.reasoningEfforts.includes(nextReasoningEffort ?? "")) {
              nextReasoningEffort = undefined;
            }
          } else if (provider === "antigravity") {
            nextThinkingLevel = undefined;
          }
        }

        const merged: RecommendedProviderRule = {
          provider: rule.provider,
          ...(nextModelId ? { modelId: nextModelId } : {}),
          ...(provider === "codex" && nextReasoningEffort ? { reasoningEffort: nextReasoningEffort } : {}),
          ...(provider === "antigravity" && nextThinkingLevel ? { thinkingLevel: nextThinkingLevel } : {}),
        };
        return merged;
      }),
    );
  };

  const loadGrokModels = async () => {
    const api = window.eco;
    if (!api || grokModelsLoading) return;
    setGrokModelsLoading(true);
    try {
      const accounts = (await api.listGrokApiKeys()).filter(
        (a) => a.enabled && a.oauthExpiresAt !== 0 && pools.grok.ids.includes(a.id),
      );
      if (!accounts.length) throw new Error(i18n.t("desktopGlobal.recommended.noGrok"));
      const results = await Promise.allSettled(accounts.map((a) => api.listGrokModels(a.id)));
      const models = new Map<string, string>();
      const errors: string[] = [];
      for (const result of results) {
        if (result.status === "rejected") errors.push(String(result.reason));
        else for (const model of result.value) models.set(model.id, model.displayName || model.id);
      }
      setGrokModels([...models].map(([id, label]) => ({ id, label })));
      setCatalogError((prev) => ({ ...prev, grok: errors.join(" · ") }));
    } catch (error) {
      setCatalogError((prev) => ({ ...prev, grok: String(error) }));
    } finally {
      setGrokModelsLoading(false);
    }
  };

  return (
    <div className="mori-rec-editor">
      <div className="ma-hint" style={{ margin: 0 }}>
        {moriOperatorUiText(
          "按服务商优先级选择。同层优先使用当前订阅周期在 7 天内结束的 Codex 账号，包含自动续订账号。周期结束越早越优先，再按周额度刷新时间从早到晚、剩余额度从多到少排序。周剩余低于 5% 或 5 小时剩余低于 10% 时不主动推荐，已有会话周剩余低于 2% 或 5 小时剩余低于 5% 时重新推荐。Claude Code、Pi 和自定义服务商仅支持手动指定。",
        )}
      </div>

      <div className="mori-rec-list">
        {value.providers.map((rule, index) => {
          const models = modelsFor(rule.provider);
          const isOpen = Boolean(expanded[rule.provider]);
          return (
            <div key={rule.provider} className="mori-rec-card">
              <div className="mori-rec-card-head">
                <span className="mori-rec-priority">
                  {i18n.t("desktopGlobal.recommended.priority")} {index + 1}
                </span>
                <img
                  src={QUOTA_POOL_PROVIDER_ICONS[rule.provider]}
                  alt=""
                  width={15}
                  height={15}
                  aria-hidden
                  className="mori-rec-icon"
                />
                <strong className="mori-rec-name">{recommendedProviderLabel(rule.provider)}</strong>
                <span className="mori-rec-summary">
                  {rule.modelId ? rule.modelId : i18n.t("desktopGlobal.recommended.defaultModel")}
                  {rule.provider === "codex" && rule.reasoningEffort ? ` · ${rule.reasoningEffort}` : ""}
                  {rule.provider === "antigravity" && rule.thinkingLevel ? ` · ${rule.thinkingLevel}` : ""}
                </span>
                <div className="mori-rec-card-actions">
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    aria-label={i18n.t("desktopGlobal.recommended.moveUp")}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={13} />
                  </SettingsButton>
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    aria-label={i18n.t("desktopGlobal.recommended.moveDown")}
                    disabled={disabled || index === value.providers.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={13} />
                  </SettingsButton>
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [rule.provider]: !prev[rule.provider] }))
                    }
                  >
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span style={{ fontSize: 12 }}>{i18n.t("desktopGlobal.recommended.options")}</span>
                  </SettingsButton>
                </div>
              </div>

              {isOpen ? (
                <div className="mori-rec-options">
                  <label className="mori-rec-field">
                    <span>{i18n.t("desktopGlobal.recommended.chooseModel")}</span>
                    <div className="mori-rec-model-row">
                      {models.length > 0 ? (
                        <SettingsSelect
                          disabled={disabled}
                          value={rule.modelId ?? ""}
                          onChange={(e) => updateRule(rule.provider, { modelId: e.target.value })}
                          style={{ flex: 1, minWidth: 160 }}
                        >
                          <option value="">{i18n.t("desktopGlobal.recommended.autoDefault")}</option>
                          {rule.modelId && !models.some((m) => m.id === rule.modelId) ? (
                            <option value={rule.modelId}>{rule.modelId}</option>
                          ) : null}
                          {models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </SettingsSelect>
                      ) : (
                        <SettingsInput
                          disabled={disabled}
                          value={rule.modelId ?? ""}
                          maxLength={160}
                          placeholder={i18n.t("desktopGlobal.recommended.modelIdPlaceholder")}
                          onChange={(e) => updateRule(rule.provider, { modelId: e.target.value.trim() })}
                          style={{ flex: 1, minWidth: 160 }}
                        />
                      )}
                      {rule.provider === "grok" && models.length === 0 ? (
                        <SettingsButton
                          type="button"
                          variant="ghost"
                          disabled={disabled || grokModelsLoading || !pools.grok.ids.length}
                          onClick={() => void loadGrokModels()}
                        >
                          {grokModelsLoading ? i18n.t("desktopGlobal.recommended.loading") : i18n.t("desktopGlobal.recommended.readModels")}
                        </SettingsButton>
                      ) : null}
                    </div>
                  </label>

                  {rule.provider === "codex"
                    ? (() => {
                        const selectedModel = rule.modelId
                          ? codexModels.find((m) => m.id === rule.modelId)
                          : undefined;
                        const efforts = selectedModel?.reasoningEfforts ?? [];
                        const hasStaleEffort = Boolean(
                          rule.reasoningEffort && !efforts.includes(rule.reasoningEffort),
                        );
                        const effortDisabled =
                          disabled ||
                          (!rule.modelId && !rule.reasoningEffort) ||
                          (Boolean(rule.modelId) && efforts.length === 0 && !hasStaleEffort);
                        return (
                          <label className="mori-rec-field">
                            <span>{i18n.t("desktopGlobal.recommended.effortWithWorkflow")}</span>
                            <SettingsSelect
                              disabled={effortDisabled}
                              value={rule.reasoningEffort ?? ""}
                              onChange={(e) =>
                                updateRule(rule.provider, {
                                  reasoningEffort: e.target.value as ThinkingEffort | "",
                                })
                              }
                            >
                              <option value="">
                                {!rule.modelId && !rule.reasoningEffort
                                  ? i18n.t("desktopGlobal.recommended.chooseModelFirst")
                                  : rule.modelId && efforts.length === 0 && !hasStaleEffort
                                    ? i18n.t("desktopGlobal.recommended.noEffort")
                                    : selectedModel?.defaultReasoningEffort
                                      ? `${i18n.t("desktopGlobal.recommended.default")} (${selectedModel.defaultReasoningEffort})`
                                      : i18n.t("desktopGlobal.recommended.workflowDefault")}
                              </option>
                              {hasStaleEffort && rule.reasoningEffort ? (
                                <option value={rule.reasoningEffort}>
                                  {rule.reasoningEffort} ({i18n.t("desktopGlobal.recommended.effortUnavailable")})
                                </option>
                              ) : null}
                              {efforts.map((effort) => (
                                <option key={effort} value={effort}>
                                  {effort}
                                </option>
                              ))}
                            </SettingsSelect>
                          </label>
                        );
                      })()
                    : null}

                  {rule.provider === "antigravity"
                    ? (() => {
                        const loaded = rule.modelId ? Object.hasOwn(agyThinkingByModel, rule.modelId) : false;
                        const levels = rule.modelId ? (agyThinkingByModel[rule.modelId] ?? []) : [];
                        const hasStaleLevel = Boolean(
                          rule.thinkingLevel && !levels.some((l) => l.value === rule.thinkingLevel),
                        );
                        const levelDisabled =
                          disabled ||
                          (!rule.modelId && !rule.thinkingLevel) ||
                          (Boolean(rule.modelId) && agyThinkingLoading) ||
                          (Boolean(rule.modelId) && loaded && levels.length === 0 && !hasStaleLevel);
                        return (
                          <label className="mori-rec-field">
                            <span>{i18n.t("desktopGlobal.recommended.effortWithModel")}</span>
                            <SettingsSelect
                              disabled={levelDisabled}
                              value={rule.thinkingLevel ?? ""}
                              onChange={(e) => updateRule(rule.provider, { thinkingLevel: e.target.value })}
                            >
                              <option value="">
                                {!rule.modelId && !rule.thinkingLevel
                                  ? i18n.t("desktopGlobal.recommended.chooseModelFirst")
                                  : agyThinkingLoading
                                    ? i18n.t("desktopGlobal.recommended.loadingEffort")
                                    : loaded && levels.length === 0 && !hasStaleLevel
                                      ? i18n.t("desktopGlobal.recommended.noEffort")
                                      : i18n.t("desktopGlobal.recommended.modelDefault")}
                              </option>
                              {hasStaleLevel && rule.thinkingLevel ? (
                                <option value={rule.thinkingLevel}>
                                  {rule.thinkingLevel} ({i18n.t("desktopGlobal.recommended.effortUnavailable")})
                                </option>
                              ) : null}
                              {levels.map((level) => (
                                <option key={level.value} value={level.value}>
                                  {level.label}
                                </option>
                              ))}
                            </SettingsSelect>
                            {agyThinkingError ? (
                              <span className="mori-muted" style={{ fontSize: 12 }}>
                                {i18n.t("desktopGlobal.recommended.fetchFailed")}
                                <UserFacingErrorText error={agyThinkingError} />
                              </span>
                            ) : null}
                          </label>
                        );
                      })()
                    : null}

                  {catalogError[rule.provider] && <span role="alert"><UserFacingErrorText error={catalogError[rule.provider]} /></span>}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
