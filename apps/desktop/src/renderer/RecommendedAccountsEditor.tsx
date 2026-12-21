import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import {
  RECOMMENDABLE_PROVIDERS,
  type RecommendableProvider,
  type RecommendedAccountPolicy,
  type RecommendedProviderRule,
  recommendedProviderLabel,
} from "../shared/recommended-accounts";
import { QUOTA_POOL_PROVIDER_ICONS } from "./quota-pool";
import type { AntigravityAccountView, GrokApiKeyView } from "../shared/ipc";
import type { OpenAIAccount } from "../shared/openai-account";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";

const t = (text: string) => text;

type SimpleAccount = { id: string; label: string; available: boolean };

function desktopApi() {
  return window.eco;
}

export interface RecommendedAccountsEditorProps {
  value: RecommendedAccountPolicy;
  onChange: (next: RecommendedAccountPolicy) => void;
  disabled?: boolean;
  /** Optional preloaded accounts to avoid redundant IPC requests. */
  codexAccounts?: ReadonlyArray<OpenAIAccount>;
  agyAccounts?: ReadonlyArray<AntigravityAccountView>;
  grokAccounts?: ReadonlyArray<GrokApiKeyView>;
}

export function RecommendedAccountsEditor({
  value,
  onChange,
  disabled = false,
  codexAccounts: propCodexAccounts,
  agyAccounts: propAgyAccounts,
  grokAccounts: propGrokAccounts,
}: RecommendedAccountsEditorProps) {
  const [expanded, setExpanded] = useState<Partial<Record<RecommendableProvider, boolean>>>({});
  const [codexAccounts, setCodexAccounts] = useState<SimpleAccount[]>([]);
  const [agyAccounts, setAgyAccounts] = useState<SimpleAccount[]>([]);
  const [grokAccounts, setGrokAccounts] = useState<SimpleAccount[]>([]);
  const [codexModels, setCodexModels] = useState<Array<{ id: string; label: string }>>([]);
  const [agyModels, setAgyModels] = useState<Array<{ id: string; label: string }>>([]);
  const [grokModels, setGrokModels] = useState<Array<{ id: string; label: string }>>([]);
  const [grokModelsLoading, setGrokModelsLoading] = useState(false);

  const selectedMap = new Map(value.providers.map((rule) => [rule.provider, rule]));
  const unselected = RECOMMENDABLE_PROVIDERS.filter((provider) => !selectedMap.has(provider));

  useEffect(() => {
    if (propCodexAccounts) {
      setCodexAccounts(
        propCodexAccounts.map((a) => ({
          id: a.id,
          label: a.name || a.email || a.id,
          available: a.authState !== "missing" && a.authState !== "reauthorization_required",
        })),
      );
      return;
    }
    const api = desktopApi();
    if (!api?.openAIAccountsList) return;
    let live = true;
    void api
      .openAIAccountsList()
      .then((list) => {
        if (!live) return;
        setCodexAccounts(
          list.map((a) => ({
            id: a.id,
            label: a.name || a.email || a.id,
            available: a.authState !== "missing" && a.authState !== "reauthorization_required",
          })),
        );
      })
      .catch(() => {
        if (live) setCodexAccounts([]);
      });
    return () => {
      live = false;
    };
  }, [propCodexAccounts]);

  useEffect(() => {
    if (propAgyAccounts) {
      setAgyAccounts(
        propAgyAccounts.map((a) => ({
          id: a.id,
          label: a.name || a.email || a.id,
          available: a.connected && Boolean(a.loginGeneration),
        })),
      );
      return;
    }
    const api = desktopApi();
    if (!api?.listAntigravityAccounts) return;
    let live = true;
    void api
      .listAntigravityAccounts()
      .then((list) => {
        if (!live) return;
        setAgyAccounts(
          list.map((a) => ({
            id: a.id,
            label: a.name || a.email || a.id,
            available: a.connected && Boolean(a.loginGeneration),
          })),
        );
      })
      .catch(() => {
        if (live) setAgyAccounts([]);
      });
    return () => {
      live = false;
    };
  }, [propAgyAccounts]);

  useEffect(() => {
    if (propGrokAccounts) {
      setGrokAccounts(
        propGrokAccounts.map((a) => ({
          id: a.id,
          label: a.name || a.id,
          available: a.enabled && a.oauthExpiresAt !== 0,
        })),
      );
      return;
    }
    const api = desktopApi();
    if (!api?.listGrokApiKeys) return;
    let live = true;
    void api
      .listGrokApiKeys()
      .then((list) => {
        if (!live) return;
        setGrokAccounts(
          list.map((a) => ({
            id: a.id,
            label: a.name || a.id,
            available: a.enabled && a.oauthExpiresAt !== 0,
          })),
        );
      })
      .catch(() => {
        if (live) setGrokAccounts([]);
      });
    return () => {
      live = false;
    };
  }, [propGrokAccounts]);

  // Load model catalog lazily when a provider's advanced row is expanded
  useEffect(() => {
    const api = desktopApi();
    if (!expanded.codex || !api?.getCodexModelCatalog || codexModels.length) return;
    let live = true;
    void api
      .getCodexModelCatalog()
      .then((catalog) => {
        if (!live) return;
        setCodexModels(
          catalog.models
            .filter((m) => !m.hidden)
            .map((m) => ({ id: m.modelId, label: m.displayName || m.modelId })),
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [expanded.codex, codexModels.length]);

  useEffect(() => {
    const api = desktopApi();
    const firstAgy = agyAccounts.find((a) => a.available);
    if (!expanded.antigravity || !api?.listAntigravityModels || !firstAgy || agyModels.length) return;
    let live = true;
    void api
      .listAntigravityModels(firstAgy.id)
      .then((catalog) => {
        if (!live) return;
        setAgyModels(catalog.models.map((m) => ({ id: m.id, label: m.displayName || m.id })));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [expanded.antigravity, agyAccounts, agyModels.length]);

  const accountsFor = (provider: RecommendableProvider): SimpleAccount[] =>
    provider === "codex" ? codexAccounts : provider === "antigravity" ? agyAccounts : grokAccounts;

  const modelsFor = (provider: RecommendableProvider): Array<{ id: string; label: string }> =>
    provider === "codex" ? codexModels : provider === "antigravity" ? agyModels : grokModels;

  const commit = (providers: RecommendedProviderRule[]) => {
    onChange({ providers });
  };

  const toggleProvider = (provider: RecommendableProvider, checked: boolean) => {
    if (checked) {
      if (selectedMap.has(provider)) return;
      commit([...value.providers, { provider }]);
    } else {
      if (value.providers.length <= 1) return;
      commit(value.providers.filter((rule) => rule.provider !== provider));
    }
  };

  const move = (index: number, offset: number) => {
    const next = [...value.providers];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    if (item) next.splice(target, 0, item);
    commit(next);
  };

  const updateRule = (provider: RecommendableProvider, patch: Partial<RecommendedProviderRule>) => {
    commit(
      value.providers.map((rule) => {
        if (rule.provider !== provider) return rule;
        const merged: RecommendedProviderRule = {
          provider: rule.provider,
          ...(patch.modelId !== undefined
            ? patch.modelId
              ? { modelId: patch.modelId }
              : {}
            : rule.modelId
              ? { modelId: rule.modelId }
              : {}),
          ...(patch.accountIds !== undefined
            ? patch.accountIds.length
              ? { accountIds: patch.accountIds }
              : {}
            : rule.accountIds?.length
              ? { accountIds: rule.accountIds }
              : {}),
        };
        return merged;
      }),
    );
  };

  const loadGrokModels = async () => {
    const api = desktopApi();
    const firstGrok = grokAccounts.find((a) => a.available);
    if (!api?.listGrokModels || !firstGrok || grokModelsLoading) return;
    setGrokModelsLoading(true);
    try {
      const list = await api.listGrokModels(firstGrok.id);
      setGrokModels(list.map((m) => ({ id: m.id, label: m.displayName || m.id })));
    } finally {
      setGrokModelsLoading(false);
    }
  };

  return (
    <div className="mori-rec-editor">
      <div className="ma-hint" style={{ margin: 0 }}>
        {t("严格按优先级分层挑选：先在优先级 1 的可用账号里按周额度优先、最早重置时间选择；全部不可用或限额时，再切换到下一优先级。Claude Code、Pi 与自定义服务商仅支持手动指定。")}
      </div>

      <div className="mori-rec-list">
        {value.providers.map((rule, index) => {
          const accounts = accountsFor(rule.provider);
          const models = modelsFor(rule.provider);
          const isOpen = Boolean(expanded[rule.provider]);
          const availableCount = accounts.filter((a) => a.available).length;
          const subsetCount = rule.accountIds?.length ?? 0;
          return (
            <div key={rule.provider} className="mori-rec-card">
              <div className="mori-rec-card-head">
                <input
                  type="checkbox"
                  checked
                  disabled={disabled || value.providers.length <= 1}
                  title={value.providers.length <= 1 ? t("至少保留一个推荐提供商") : undefined}
                  onChange={(e) => toggleProvider(rule.provider, e.target.checked)}
                />
                <span className="mori-rec-priority">
                  {t("优先级")} {index + 1}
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
                  {rule.modelId ? rule.modelId : t("默认模型")}
                  {" · "}
                  {subsetCount
                    ? `${t("已限定")} ${subsetCount} ${t("个账号")}`
                    : `${t("全部可用账号")} (${availableCount})`}
                </span>
                <div className="mori-dispatch-card-actions">
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    aria-label={t("上移")}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={13} />
                  </SettingsButton>
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    aria-label={t("下移")}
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
                    <span style={{ fontSize: 12 }}>{t("选项")}</span>
                  </SettingsButton>
                </div>
              </div>

              {isOpen ? (
                <div className="mori-rec-options">
                  <label className="mori-rec-field">
                    <span>{t("指定模型（留空则自动使用该账号可用默认模型）")}</span>
                    <div className="mori-rec-model-row">
                      {models.length > 0 ? (
                        <SettingsSelect
                          disabled={disabled}
                          value={rule.modelId ?? ""}
                          onChange={(e) => updateRule(rule.provider, { modelId: e.target.value })}
                          style={{ flex: 1, minWidth: 160 }}
                        >
                          <option value="">{t("自动使用可用默认模型")}</option>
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
                          placeholder={t("留空使用默认模型，或输入模型 ID")}
                          onChange={(e) => updateRule(rule.provider, { modelId: e.target.value.trim() })}
                          style={{ flex: 1, minWidth: 160 }}
                        />
                      )}
                      {rule.provider === "grok" && models.length === 0 ? (
                        <SettingsButton
                          type="button"
                          variant="ghost"
                          disabled={disabled || grokModelsLoading || !grokAccounts.some((a) => a.available)}
                          onClick={() => void loadGrokModels()}
                        >
                          {grokModelsLoading ? t("加载中…") : t("读取模型")}
                        </SettingsButton>
                      ) : null}
                    </div>
                  </label>

                  <div className="mori-rec-accounts-block">
                    <div className="mori-rec-accounts-head">
                      <span>{t("账号范围（全不选表示使用该提供商的全部可用账号）")}</span>
                      {subsetCount > 0 ? (
                        <SettingsButton
                          type="button"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => updateRule(rule.provider, { accountIds: [] })}
                        >
                          {t("清空限定")}
                        </SettingsButton>
                      ) : null}
                    </div>
                    {accounts.length === 0 ? (
                      <span className="mori-muted" style={{ fontSize: 12 }}>
                        {t("当前未检测到该提供商的已登录/可用账号。")}
                      </span>
                    ) : (
                      <div className="mori-rec-account-grid">
                        {[...accounts]
                          .sort((a, b) => Number(b.available) - Number(a.available))
                          .map((acc) => {
                            const checked = Boolean(rule.accountIds?.includes(acc.id));
                            return (
                              <label
                                key={acc.id}
                                title={acc.label}
                                className={`mori-check mori-rec-account-item${checked ? " is-checked" : ""}${!acc.available ? " is-unavailable" : ""}`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={disabled}
                                  checked={checked}
                                  onChange={(e) => {
                                    const current = rule.accountIds ?? [];
                                    const next = e.target.checked
                                      ? [...new Set([...current, acc.id])]
                                      : current.filter((id) => id !== acc.id);
                                    updateRule(rule.provider, { accountIds: next });
                                  }}
                                />
                                <span className="mori-rec-account-label">{acc.label}</span>
                                {!acc.available ? (
                                  <span className="mori-rec-account-badge">{t("不可用")}</span>
                                ) : null}
                              </label>
                            );
                          })}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}

        {unselected.length > 0 ? (
          <div className="mori-rec-add-row">
            <span className="mori-muted">{t("可加入混选：")}</span>
            {unselected.map((provider) => (
              <label key={provider} className="mori-check mori-rec-add-chip">
                <input
                  type="checkbox"
                  checked={false}
                  disabled={disabled}
                  onChange={(e) => toggleProvider(provider, e.target.checked)}
                />
                <img src={QUOTA_POOL_PROVIDER_ICONS[provider]} alt="" width={13} height={13} aria-hidden />
                <span>{recommendedProviderLabel(provider)}</span>
              </label>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
