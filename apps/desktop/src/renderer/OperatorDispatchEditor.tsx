import { ArrowDown, ArrowUp, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  dispatchCandidates,
  type OperatorDispatchCandidate as Candidate,
  type OperatorDispatchDefaults,
  type OperatorDispatchAccountOption,
  type OperatorSnapshot,
} from "../shared/im-operator";
import type { AntigravityAccountQuota } from "../shared/ipc";
import {
  agyDispatchQuota,
  codexDispatchQuota,
  grokDispatchQuota,
  type DispatchQuota,
  nextDispatchQuotaResetAt,
  type DispatchQuotaSnapshot,
} from "../shared/operator-dispatch-quota";
import {
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
} from "../shared/recommended-accounts";
import { RecommendedAccountsEditor } from "./RecommendedAccountsEditor";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { moriOperatorUiText as t } from "./mori-ui-copy";

type DispatchAgentChoice = "codex" | "antigravity" | "grok" | "claude" | "pi";
type Model = { id: string; displayName: string };
type Account = OperatorDispatchAccountOption;
type Props = { snapshot: OperatorSnapshot; value: Candidate; onChange(value: Candidate): void };

const AGENT_META: Record<DispatchAgentChoice, { label: string; icon: string }> = {
  codex: { label: "Codex", icon: "./agent-icons/codex.ico" },
  antigravity: { label: "Antigravity", icon: "./agent-icons/gemini.png" },
  grok: { label: "Grok", icon: "./agent-icons/grok.ico" },
  claude: { label: "Claude Code", icon: "./agent-icons/claude-code.ico" },
  pi: { label: "Pi", icon: "./agent-icons/pi.svg" },
};

const AGENT_CHOICES: readonly DispatchAgentChoice[] = [
  "codex",
  "antigravity",
  "grok",
  "claude",
  "pi",
];

function agentChoiceOf(c: Candidate, preferredAcp?: "antigravity" | "grok"): DispatchAgentChoice {
  if (c.coreKind === "acp") {
    if (c.grokAccountId) return "grok";
    if (c.antigravityAccountId) return "antigravity";
    return preferredAcp ?? "antigravity";
  }
  return c.coreKind;
}

function accountKey(c: Candidate) {
  if (c.antigravityAccountId) return "antigravity:" + c.antigravityAccountId;
  if (c.grokAccountId) return "grok:" + c.grokAccountId;
  return c.accountId ? "codex_chatgpt:" + c.accountId : "";
}

function modelKey(providerId?: string, id?: string) {
  return id ? JSON.stringify([providerId, id]) : "";
}

function quotaText(q: DispatchQuota) {
  const percent = (n: number) => Number(n.toFixed(2)) + "%";
  const date = (n: number) =>
    new Date(n).toLocaleString(undefined, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  return [
    q.weekly !== undefined && t("周剩余") + " " + percent(q.weekly),
    q.resetAt && t("重置") + " " + date(q.resetAt),
    q.fiveHour !== undefined && t("5 小时剩余") + " " + percent(q.fiveHour),
    q.fiveHourResetAt && q.fiveHourResetAt !== q.resetAt && t("重置") + " " + date(q.fiveHourResetAt),
    q.other !== undefined && t("其他额度剩余") + " " + percent(q.other),
    q.remainingCount !== undefined && t("剩余次数") + " " + q.remainingCount,
    q.blocked && t(q.blocked),
  ]
    .filter(Boolean)
    .join(" · ");
}

function AccountModels({ value, onChange, account }: Omit<Props, "snapshot"> & { account: Account }) {
  const [models, setModels] = useState<Model[]>([]);
  const [modelError, setModelError] = useState("");
  const [quotaError, setQuotaError] = useState("");
  const [summary, setSummary] = useState<DispatchQuota>();
  const [agyQuota, setAgyQuota] = useState<AntigravityAccountQuota>();
  const [currentId, setCurrentId] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [quotaLoading, setQuotaLoading] = useState(true);
  const { kind, id, loginGeneration, quotaUnsupported } = account;
  const { modelId } = value;
  useEffect(() => {
    let live = true;
    const api = window.eco;
    if (!api) {
      setModelError(t("桌面连接尚未就绪，请重新打开 Mori。"));
      setLoading(false);
      setQuotaLoading(false);
      return;
    }
    setLoading(true);
    setModelError("");
    setSummary(undefined);
    setAgyQuota(undefined);
    const loadModels = async () => {
      if (kind === "codex_chatgpt") {
        let catalog = refresh ? await api.refreshCodexModelCatalog() : await api.getCodexModelCatalog();
        if (!refresh && !catalog.models.length && !catalog.status.fetchedAt)
          catalog = await api.refreshCodexModelCatalog();
        return {
          models: catalog.models
            .filter((m) => !m.hidden)
            .map((m) => ({ id: m.modelId, displayName: m.displayName })),
          modelId: undefined,
        };
      }
      if (kind === "antigravity") return api.listAntigravityModels(id, undefined, !!refresh);
      const models = await api.listGrokModels(id);
      return { models, modelId: (models.find((m) => m.current) ?? models.find((m) => m.default))?.id };
    };
    const catalog = loadModels();
    void catalog
      .then((result) => {
        if (!live) return;
        setModels(result.models);
        setCurrentId(result.modelId);
        if (!result.models.length) setModelError(t("没有可用模型"));
      })
      .catch((error) => {
        if (live) {
          setModels([]);
          setModelError(String(error));
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    let timer: number | undefined;
    let lastReset = 0;
    const scheduleReset = (snapshot: DispatchQuotaSnapshot) => {
      const at = nextDispatchQuotaResetAt(snapshot);
      if (at === undefined) return;
      if (at <= lastReset) throw new Error(t("额度查询失败"));
      const wake = () => {
        if (!live) return;
        const delay = at - Date.now();
        if (delay > 0) timer = window.setTimeout(wake, Math.min(delay, 2_147_483_647));
        else {
          lastReset = at;
          void loadQuota(false);
        }
      };
      timer = window.setTimeout(wake, Math.min(Math.max(1, at - Date.now()), 2_147_483_647));
    };
    const loadQuota = async (manual: boolean) => {
      setQuotaLoading(true);
      setQuotaError("");
      try {
        if (kind === "codex_chatgpt") {
          const quota = await api.openAIAccountsQueryQuota(id, manual ? "manual" : "dispatch");
          if (!live) return;
          setSummary(codexDispatchQuota(quota));
          scheduleReset(quota);
        } else if (kind === "antigravity") {
          const quota = await api.queryAntigravityAccountQuota(
            id,
            manual ? true : "dispatch",
            loginGeneration,
          );
          if (!live) return;
          setAgyQuota(quota);
          scheduleReset(quota);
        } else if (!quotaUnsupported) {
          const result = await api.queryGrokAccountQuota(id, manual ? "manual" : "dispatch");
          if (!live) return;
          if (!result.ok) throw new Error(t("额度查询失败") + " · " + result.code);
          setSummary(grokDispatchQuota(result.quota));
          scheduleReset(result.quota);
        }
      } catch (error) {
        if (live) setQuotaError(String(error));
      } finally {
        if (live) setQuotaLoading(false);
      }
    };
    void loadQuota(refresh > 0);
    return () => {
      live = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [kind, id, loginGeneration, quotaUnsupported, refresh]);

  let quota = summary;
  let problem = modelError || quotaError;
  const selected = models.find((m) => m.id === (modelId ?? currentId));
  if (!loading && modelId && !selected) problem ||= t("没有可用模型");
  if (agyQuota && !loading) {
    if (!selected) problem ||= t("没有可用模型");
    else {
      try {
        quota = agyDispatchQuota(agyQuota, selected);
      } catch (error) {
        problem ||= String(error);
      }
    }
  }
  return (
    <>
      <label className="mori-dispatch-field">
        <span>{t("模型")}</span>
        <SettingsSelect
          disabled={loading || !models.length}
          value={modelId ?? ""}
          onChange={(e) => {
            const { modelId: _old, providerId: _provider, ...base } = value;
            onChange(
              e.target.value
                ? {
                    ...base,
                    modelId: e.target.value,
                    ...(kind === "codex_chatgpt" ? { providerId: "openai" } : {}),
                  }
                : base,
            );
          }}
        >
          <option value="">{loading ? t("加载中…") : t("使用默认模型")}</option>
          {modelId && !models.some((m) => m.id === modelId) && (
            <option disabled value={modelId}>
              {modelId} · {loading ? t("加载中…") : t("不可用")}
            </option>
          )}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName || m.id}
            </option>
          ))}
        </SettingsSelect>
      </label>
      <div className="mori-dispatch-quota-bar">
        <span className={problem || quota?.blocked ? "mori-error" : "mori-muted"}>
          {problem || (quota ? quotaText(quota) : quotaUnsupported ? t("不提供额度") : t("加载中…"))}
        </span>
        <SettingsButton
          type="button"
          variant="ghost"
          disabled={loading || quotaLoading}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCw size={12} />
          <span>{t("刷新")}</span>
        </SettingsButton>
      </div>
    </>
  );
}

export function DispatchFields({ snapshot, value, onChange }: Props) {
  const [acpChoice, setAcpChoice] = useState<"antigravity" | "grok">(() =>
    value.grokAccountId ? "grok" : "antigravity",
  );
  useEffect(() => {
    if (value.grokAccountId) setAcpChoice("grok");
    else if (value.antigravityAccountId) setAcpChoice("antigravity");
  }, [value.antigravityAccountId, value.grokAccountId]);

  const choice = agentChoiceOf(value, acpChoice);
  const supportsAccount = choice === "codex" || choice === "antigravity" || choice === "grok";
  const accountKind: Account["kind"] | undefined =
    choice === "codex" ? "codex_chatgpt" : choice === "antigravity" ? "antigravity" : choice === "grok" ? "grok" : undefined;

  const accounts = accountKind
    ? (snapshot.dispatchAccountOptions ?? []).filter((a) => a.kind === accountKind)
    : [];
  const key = accountKey(value);
  const account = accounts.find((a) => a.kind + ":" + a.id === key);
  const options = snapshot.dispatchModelOptions ?? [];
  const selected = modelKey(value.providerId, value.modelId);

  return (
    <div className="mori-dispatch-fields">
      <label className="mori-dispatch-field">
        <span>{t("执行 Agent")}</span>
        <SettingsSelect
          value={choice}
          onChange={(e) => {
            const next = e.target.value as DispatchAgentChoice;
            if (next === "antigravity" || next === "grok") {
              setAcpChoice(next);
              onChange({ coreKind: "acp" });
            } else {
              onChange({ coreKind: next });
            }
          }}
        >
          {AGENT_CHOICES.map((agent) => (
            <option key={agent} value={agent}>
              {AGENT_META[agent].label}
            </option>
          ))}
        </SettingsSelect>
      </label>

      {supportsAccount && (
        <label className="mori-dispatch-field">
          <span>{t("账号")}</span>
          <SettingsSelect
            value={key}
            onChange={(e) => {
              const a = accounts.find((item) => item.kind + ":" + item.id === e.target.value);
              onChange({
                coreKind: choice === "codex" ? "codex" : "acp",
                ...(a?.kind === "antigravity"
                  ? { antigravityAccountId: a.id }
                  : a?.kind === "grok"
                    ? { grokAccountId: a.id }
                    : a
                      ? { accountId: a.id }
                      : {}),
              });
            }}
          >
            <option value="">
              {choice === "antigravity"
                ? t("请选择 Antigravity 账号")
                : choice === "grok"
                  ? t("请选择 Grok 账号")
                  : t("默认或自定义服务商")}
            </option>
            {key && !account && (
              <option value={key} disabled>
                {key} · {t("不可用")}
              </option>
            )}
            {accounts.map((a) => (
              <option key={a.kind + a.id} disabled={!!a.unavailable} value={a.kind + ":" + a.id}>
                {a.label}
              </option>
            ))}
          </SettingsSelect>
        </label>
      )}

      {key ? (
        account && !account.unavailable ? (
          <AccountModels
            key={key + account.loginGeneration + account.version}
            account={account}
            value={value}
            onChange={onChange}
          />
        ) : (
          <div className="mori-dispatch-quota-bar">
            <span className="mori-error">{t("账号不可用")}</span>
          </div>
        )
      ) : choice === "antigravity" || choice === "grok" ? (
        <div className="mori-dispatch-quota-bar">
          <span className="mori-muted">
            {accounts.length === 0
              ? t("当前没有可用账号，请先在账号设置中登录或启用。")
              : t("选择账号后可指定模型")}
          </span>
        </div>
      ) : (
        <label className="mori-dispatch-field">
          <span>{t("模型")}</span>
          <SettingsSelect
            value={selected}
            onChange={(e) => {
              const model = options.find((m) => modelKey(m.providerId, m.modelId) === e.target.value);
              onChange({
                coreKind: choice === "codex" ? "codex" : choice,
                ...(model ? { providerId: model.providerId, modelId: model.modelId } : {}),
              });
            }}
          >
            <option value="">{t("使用默认模型")}</option>
            {selected && !options.some((m) => modelKey(m.providerId, m.modelId) === selected) && (
              <option value={selected} disabled>
                {value.modelId} · {t("不可用")}
              </option>
            )}
            {options.map((m) => (
              <option key={modelKey(m.providerId, m.modelId)} value={modelKey(m.providerId, m.modelId)}>
                {m.providerName} / {m.displayName}
              </option>
            ))}
          </SettingsSelect>
        </label>
      )}

      {!key && choice !== "antigravity" && choice !== "grok" && (
        <div className="mori-dispatch-quota-bar">
          <span className="mori-muted">
            {value.modelId ? t("不提供额度") : t("派发时解析默认配置")}
          </span>
        </div>
      )}
    </div>
  );
}

export function OperatorDispatchEditor({
  snapshot,
  value,
  onChange,
}: {
  snapshot: OperatorSnapshot;
  value: OperatorDispatchDefaults;
  onChange(value: OperatorDispatchDefaults): void;
}) {
  const mode = value.dispatchMode === "recommended" ? "recommended" : "manual";
  const isLegacyManual = value.dispatchMode === undefined;
  const rows = dispatchCandidates(value);

  const switchToRecommended = () => {
    onChange({
      ...value,
      dispatchMode: "recommended",
      recommendedAccounts:
        value.recommendedAccounts?.providers.length
          ? value.recommendedAccounts
          : cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
    });
  };

  function commit(next: Candidate[]) {
    const [first, ...additionalCandidates] = next;
    if (first)
      onChange({
        ...first,
        dispatchMode: "manual",
        ...(value.recommendedAccounts ? { recommendedAccounts: value.recommendedAccounts } : {}),
        bashReviewMode: value.bashReviewMode,
        ...(additionalCandidates.length ? { additionalCandidates } : {}),
      });
  }

  function move(index: number, offset: number) {
    const next = [...rows];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    commit(next);
  }

  return (
    <div className="mori-dispatch-editor">
      <div className="mori-dispatch-header">
        <strong className="mori-dispatch-title">{t("任务 Agent 全局默认派发预设")}</strong>
        <div className="mori-identity-tabs mori-dispatch-tabs" role="tablist" aria-label={t("账号选择方式")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "recommended"}
            className={mode === "recommended" ? "is-active" : ""}
            onClick={switchToRecommended}
          >
            <Sparkles size={13} aria-hidden />
            <span>{t("推荐账号（默认）")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "manual"}
            className={mode === "manual" ? "is-active" : ""}
            onClick={() => onChange({ ...value, dispatchMode: "manual" })}
          >
            <span>{t("手动指定候选")}</span>
          </button>
        </div>
      </div>

      <div className="mori-dispatch-perm-row">
        <label className="mori-dispatch-field" style={{ maxWidth: 280 }}>
          <span>{t("默认执行权限")}</span>
          <SettingsSelect
            value={value.bashReviewMode}
            onChange={(e) =>
              onChange({
                ...value,
                bashReviewMode: e.target.value as OperatorDispatchDefaults["bashReviewMode"],
              })
            }
          >
            <option value="allow_all">{t("完全访问 (allow_all)")}</option>
            <option value="auto">{t("AI 自动审批 (auto)")}</option>
            <option value="always">{t("每次确认 (always)")}</option>
          </SettingsSelect>
        </label>
      </div>

      {isLegacyManual && (
        <div className="mori-dispatch-legacy-tip">
          <span>{t("当前为旧版手动候选配置，可一键切换到推荐账号模式。")}</span>
          <SettingsButton type="button" variant="secondary" onClick={switchToRecommended}>
            <Sparkles size={13} aria-hidden />
            <span>{t("切换为推荐账号")}</span>
          </SettingsButton>
        </div>
      )}

      {mode === "recommended" ? (
        <RecommendedAccountsEditor
          value={value.recommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY}
          onChange={(next) =>
            onChange({
              ...value,
              dispatchMode: "recommended",
              recommendedAccounts: next,
            })
          }
        />
      ) : (
        <div className="mori-dispatch-manual">
          <div className="mori-dispatch-manual-head">
            <span className="mori-muted" style={{ fontSize: 12, flex: 1 }}>
              {t("优先使用当前订阅周期在 7 天内结束的 Codex 账号，包含自动续订账号。周期结束越早越优先，再按周额度刷新时间从早到晚、剩余额度从多到少排序。周剩余低于 5%、5 小时剩余低于 10% 或任一额度用尽时跳过。")}
            </span>
            <SettingsButton type="button" onClick={() => commit([...rows, { coreKind: "codex" }])}>
              <Plus size={14} />
              <span>{t("添加候选")}</span>
            </SettingsButton>
          </div>

          {rows.map((row, index) => {
            const agent = agentChoiceOf(row);
            const meta = AGENT_META[agent];
            return (
              <div key={index} className="mori-dispatch-card">
                <div className="mori-dispatch-card-head">
                  <div className="mori-dispatch-card-title">
                    <span className="mori-rec-priority">
                      {t("候选")} {index + 1}
                    </span>
                    <img src={meta.icon} alt="" width={14} height={14} aria-hidden />
                    <strong>{meta.label}</strong>
                  </div>
                  <div className="mori-dispatch-card-actions">
                    <SettingsButton
                      type="button"
                      variant="ghost"
                      aria-label={t("上移")}
                      disabled={!index}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={13} />
                    </SettingsButton>
                    <SettingsButton
                      type="button"
                      variant="ghost"
                      aria-label={t("下移")}
                      disabled={index === rows.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={13} />
                    </SettingsButton>
                    <SettingsButton
                      type="button"
                      variant="ghost"
                      aria-label={t("删除")}
                      disabled={rows.length === 1}
                      onClick={() => commit(rows.filter((_, i) => i !== index))}
                    >
                      <Trash2 size={13} />
                    </SettingsButton>
                  </div>
                </div>
                <DispatchFields
                  snapshot={snapshot}
                  value={row}
                  onChange={(next) => commit(rows.map((r, i) => (i === index ? next : r)))}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
