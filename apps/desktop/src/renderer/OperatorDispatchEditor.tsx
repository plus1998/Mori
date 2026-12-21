import {
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
} from "../shared/recommended-accounts";
import { RecommendedAccountsEditor } from "./RecommendedAccountsEditor";
import { ArrowDown, ArrowUp, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { moriOperatorUiText as t } from "./mori-ui-copy";

const field = { display: "grid", gap: 4, minWidth: 0, fontSize: 12 };
const bar = { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } as const;
type Model = { id: string; displayName: string };
type Account = OperatorDispatchAccountOption;
type Props = { snapshot: OperatorSnapshot; value: Candidate; onChange(value: Candidate): void };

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
      <label style={field}>
        {t("模型")}
        <SettingsSelect
          disabled={loading || !models.length}
          value={modelId ?? ""}
          onChange={(e) => {
            const { modelId: old, providerId, ...base } = value;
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
      <div style={{ ...bar, gridColumn: "1 / -1", fontSize: 12 }}>
        <span
          className={problem || quota?.blocked ? "mori-error" : "mori-muted"}
          style={{ flex: 1, overflowWrap: "anywhere" }}
        >
          {problem || (quota ? quotaText(quota) : quotaUnsupported ? t("不提供额度") : t("加载中…"))}
        </span>
        <SettingsButton
          variant="ghost"
          disabled={loading || quotaLoading}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCw size={13} />
          {t("刷新")}
        </SettingsButton>
      </div>
    </>
  );
}

export function DispatchFields({ snapshot, value, onChange }: Props) {
  const accounts = (snapshot.dispatchAccountOptions ?? []).filter((a) =>
    value.coreKind === "acp"
      ? a.kind !== "codex_chatgpt"
      : value.coreKind === "codex" && a.kind === "codex_chatgpt",
  );
  const key = accountKey(value);
  const account = accounts.find((a) => a.kind + ":" + a.id === key);
  const options = snapshot.dispatchModelOptions ?? [];
  const selected = modelKey(value.providerId, value.modelId);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 170px), 1fr))",
        gap: 8,
      }}
    >
      <label style={field}>
        Harness
        <SettingsSelect
          value={value.coreKind}
          onChange={(e) => onChange({ coreKind: e.target.value as Candidate["coreKind"] })}
        >
          <option value="codex">Codex</option>
          <option value="claude">Claude Code</option>
          <option value="pi">Pi</option>
          <option value="acp">ACP (Antigravity / Grok)</option>
        </SettingsSelect>
      </label>
      {(value.coreKind === "codex" || value.coreKind === "acp") && (
        <label style={field}>
          {t("账号")}
          <SettingsSelect
            value={key}
            onChange={(e) => {
              const a = accounts.find((item) => item.kind + ":" + item.id === e.target.value);
              onChange({
                coreKind: value.coreKind,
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
              {value.coreKind === "acp" ? t("跟随桌面端 ACP 默认账号") : t("默认或自定义服务商")}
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
          <span className="mori-error">{t("账号不可用")}</span>
        )
      ) : value.coreKind === "acp" ? (
        <span className="mori-muted" style={{ fontSize: 12, alignSelf: "center" }}>
          {value.modelId || t("选择账号后可指定模型")}
        </span>
      ) : (
        <label style={field}>
          {t("模型")}
          <SettingsSelect
            value={selected}
            onChange={(e) => {
              const model = options.find((m) => modelKey(m.providerId, m.modelId) === e.target.value);
              onChange({
                coreKind: value.coreKind,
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
      {!key && (
        <span style={{ gridColumn: "1 / -1", fontSize: 12 }} className="mori-muted">
          {value.modelId ? t("不提供额度") : t("派发时解析默认配置")}
        </span>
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
  const rows = dispatchCandidates(value);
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
    <div
      style={{
        display: "grid",
        gap: 10,
        marginTop: 10,
        borderTop: "1px solid var(--border-subtle)",
        paddingTop: 10,
      }}
    >
      <div style={bar}>
        <strong style={{ flex: 1, fontSize: 13 }}>{t("任务 Agent 全局默认派发预设")}</strong>
        {mode === "manual" && (
          <SettingsButton onClick={() => commit([...rows, { coreKind: "codex" }])}>
            <Plus size={14} />
            {t("添加候选")}
          </SettingsButton>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 8 }}>
        <label style={field}>
          {t("账号选择方式")}
          <SettingsSelect
            value={mode}
            onChange={(e) => {
              const nextMode = e.target.value as "recommended" | "manual";
              if (nextMode === "recommended") {
                onChange({
                  ...value,
                  dispatchMode: "recommended",
                  recommendedAccounts:
                    value.recommendedAccounts?.providers.length
                      ? value.recommendedAccounts
                      : cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
                });
              } else {
                onChange({
                  ...value,
                  dispatchMode: "manual",
                });
              }
            }}
          >
            <option value="recommended">{t("推荐账号（默认）")}</option>
            <option value="manual">{t("手动指定候选列表")}</option>
          </SettingsSelect>
        </label>
        <label style={field}>
          {t("默认执行权限")}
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
        <>
          <span className="mori-muted" style={{ fontSize: 12 }}>
            {t("优先使用周额度最早重置的候选。周剩余低于 5% 或 5 小时额度耗尽时跳过。无周额度的候选排在后面。")}
          </span>
          {rows.map((row, index) => (
            <div
              key={index}
              style={{
                display: "grid",
                minWidth: 0,
                gap: 6,
                padding: 10,
                border: "1px solid var(--border-subtle)",
                borderRadius: 10,
              }}
            >
              <div style={bar}>
                <strong style={{ flex: 1, fontSize: 12 }}>
                  {t("候选")} {index + 1}
                </strong>
                <SettingsButton
                  variant="ghost"
                  aria-label={t("上移")}
                  disabled={!index}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={14} />
                </SettingsButton>
                <SettingsButton
                  variant="ghost"
                  aria-label={t("下移")}
                  disabled={index === rows.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </SettingsButton>
                <SettingsButton
                  variant="ghost"
                  aria-label={t("删除")}
                  disabled={rows.length === 1}
                  onClick={() => commit(rows.filter((_, i) => i !== index))}
                >
                  <Trash2 size={14} />
                </SettingsButton>
              </div>
              <DispatchFields
                snapshot={snapshot}
                value={row}
                onChange={(next) => commit(rows.map((r, i) => (i === index ? next : r)))}
              />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
