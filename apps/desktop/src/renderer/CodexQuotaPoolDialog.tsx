import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import { i18n } from "./i18n";
import { useQuotaPools } from "./useQuotaPools";
import { ACP_MODEL_VENDOR_ICONS, type AcpModelOption, type AcpModelVendor } from "../shared/acp-model-vendor";
import { sortAntigravityQuotaBuckets } from "../shared/antigravity-quota-window";
import { codexQuotaPredatesSubscriptionEnd, codexSubscriptionEndAt } from "../shared/codex-quota-refresh";
import { agyDispatchQuota, antigravityPoolQuota, codexDispatchQuota, grokDispatchQuota } from "../shared/operator-dispatch-quota";
import { rankPoolAccounts } from "./quota-recommendation";
import { AlertCircle, ArrowRight, Check, Info, LoaderCircle, Plus, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type {
  AntigravityAccountQuota,
  AntigravityAccountView,
  AntigravityQuotaChange,
  GrokAccountQuotaResult,
  GrokApiKeyView,
} from "../shared/ipc";
import { type AppLocale, formatAppDateTime } from "../shared/locale";
import {
  canUseOpenAIAccountCredentials,
  type OpenAIAccount,
  type OpenAIAccountQuota,
} from "../shared/openai-account";
import { codexQuotaPeriod, codexQuotaResetAt, formatCodexSubscriptionText } from "./codex-quota-reminder";
import {
  QUOTA_POOL_PROVIDERS,
  QUOTA_POOL_PROVIDER_ICONS,
  type QuotaPoolProvider,
  antigravityQuotaResetIsDue,
  canSwitchAntigravityAccount,
  canSwitchCodexAccount,
  canSwitchGrokAccount,
  grokQuotaResetIsDue,
  fetchCachedGrokQuota,
  getCachedGrokQuota,
  quotaPoolProviderLabel,
  type QuotaPoolsState,
  resolveEffectiveGrokQuotaResult,
  setCachedGrokQuota,
  subscribeCachedGrokQuota,
} from "./quota-pool";
import { useOpenAIAccountsData } from "./useOpenAIAccountsData";
import "./codex-quota-pool.css";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function canRefreshCodexQuota(account: OpenAIAccount): boolean {
  return canUseOpenAIAccountCredentials(account) && account.sharedSource?.online !== false;
}

function antigravityQuotaKey(account: Pick<AntigravityAccountView, "id" | "loginGeneration">): string {
  return JSON.stringify([account.id, account.loginGeneration]);
}

interface MeterWindow {
  id: string;
  label: string;
  displayLabel?: string | undefined;
  vendorIcons?: readonly AcpModelVendor[] | undefined;
  remaining: number;
  resetAt?: number | undefined;
  fetchedAt: number;
  maximumFractionDigits?: number | undefined;
  showUnknownReset?: boolean | undefined;
}

export function resolveAntigravityQuotaGroupVendors(group: string): AcpModelVendor[] {
  const text = group.trim().toLowerCase();
  const vendors: AcpModelVendor[] = [];
  if (text.includes("gemini") || text.includes("gemma") || text.includes("google")) {
    vendors.push("google");
  }
  if (text.includes("claude") || text.includes("anthropic")) {
    vendors.push("anthropic");
  }
  if (text.includes("gpt") || text.includes("openai") || text.includes("chatgpt")) {
    vendors.push("gpt");
  }
  return vendors;
}

export function QuotaMeterWindows({ windows, now }: { windows: readonly MeterWindow[]; now: number }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? i18n.language) as AppLocale;
  return (
    <span className="codex-pool-windows">
      {windows.map((window) => {
        const clamped = Math.max(0, Math.min(100, window.remaining));
        const level = clamped <= 10 ? "limited" : clamped <= 20 ? "low" : "ok";
        const formattedPercent =
          window.maximumFractionDigits !== undefined
            ? new Intl.NumberFormat(locale, { maximumFractionDigits: window.maximumFractionDigits }).format(clamped)
            : String(Math.round(clamped));
        const numericPercent =
          window.maximumFractionDigits !== undefined
            ? Math.round(clamped * 100) / 100
            : Math.round(clamped);
        const resetDate = window.resetAt === undefined ? undefined : new Date(window.resetAt);
        const hasValidReset = Boolean(resetDate && Number.isFinite(resetDate.getTime()));
        const due = window.resetAt !== undefined && window.fetchedAt < window.resetAt && window.resetAt <= now;
        const visibleLabel = window.displayLabel ?? window.label;
        return (
          <span className="codex-pool-window" data-level={level} key={window.id}>
            <span className="codex-pool-window-heading">
              <span className="codex-pool-window-label" title={window.label}>
                {window.vendorIcons?.length ? (
                  <span className="codex-pool-group-icons" aria-hidden="true">
                    {window.vendorIcons.map((vendor) => (
                      <img
                        key={vendor}
                        className="codex-pool-group-icon"
                        data-vendor={vendor}
                        src={ACP_MODEL_VENDOR_ICONS[vendor]}
                        alt=""
                      />
                    ))}
                  </span>
                ) : null}
                <span className="codex-pool-window-label-text">{visibleLabel}</span>
              </span>
              <strong data-level={level}>{formattedPercent}%</strong>
            </span>
            <span
              className="codex-pool-meter"
              data-level={level}
              data-empty={clamped <= 0 ? "true" : undefined}
              role="meter"
              aria-label={window.label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={numericPercent}
              aria-valuetext={t("codexSwitch.remaining", { percent: formattedPercent })}
            >
              <span style={{ width: `${clamped}%` }} />
            </span>
            {hasValidReset && resetDate ? (
              <time className="codex-pool-reset" dateTime={resetDate.toISOString()}>
                {t("settings.openaiAccounts.quotaResetAtShort", {
                  time: formatAppDateTime(locale, resetDate, {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                })}
                {due ? <span className="codex-pool-due"> · {t("settings.openaiAccounts.quotaResetDueShort")}</span> : null}
              </time>
            ) : window.showUnknownReset ? (
              <span className="codex-pool-reset">{t("settings.openaiAccounts.quotaResetUnknown")}</span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

type CodexQuotaRequest = { status: "loading" } | { status: "error"; message: string; failedAt: number };
type AntigravityQuotaState = { loading: boolean; quota?: AntigravityAccountQuota; error?: string };
type GrokQuotaState = { loading: boolean; result?: GrokAccountQuotaResult };

function nextCodexQuotaResetAt(account: OpenAIAccount, now: number): number | undefined {
  const quota = account.quota;
  if (!quota) return undefined;
  const resetTimes = [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow]
    .filter((window): window is NonNullable<typeof window> => window !== null)
    .map((window) => codexQuotaResetAt(window, quota.fetchedAt))
    .filter((resetAt): resetAt is number => resetAt !== undefined && resetAt > now);
  const end = codexSubscriptionEndAt(account.subscription);
  if (end !== undefined && end > now && end > quota.fetchedAt) resetTimes.push(end);
  return resetTimes.length ? Math.min(...resetTimes) : undefined;
}

function codexQuotaResetIsDue(account: OpenAIAccount, now: number): boolean {
  const quota = account.quota;
  if (!quota) return false;
  if (codexQuotaPredatesSubscriptionEnd(quota, account.subscription, now)) return true;
  return [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].some((window) => {
    if (!window) return false;
    const resetAt = codexQuotaResetAt(window, quota.fetchedAt);
    return resetAt !== undefined && resetAt <= now && quota.fetchedAt < resetAt;
  });
}

function buildCodexMeterWindows(quota: OpenAIAccountQuota, t: ReturnType<typeof useTranslation>["t"]): MeterWindow[] {
  return [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].flatMap((window, index) => {
    if (!window) return [];
    const period = codexQuotaPeriod(window.limitWindowSeconds);
    const label =
      period === "month"
        ? t("settings.openaiAccounts.monthlyQuota")
        : period === "week"
          ? t("settings.openaiAccounts.weeklyQuota")
          : period === "hours"
            ? t("settings.openaiAccounts.windowHours", { count: window.limitWindowSeconds / 3_600 })
            : t("settings.openaiAccounts.quotaWindow");
    return [
      {
        id: String(index),
        label,
        remaining: 100 - window.usedPercent,
        resetAt: codexQuotaResetAt(window, quota.fetchedAt),
        fetchedAt: quota.fetchedAt,
        showUnknownReset: true,
      },
    ];
  });
}

export function buildAntigravityMeterWindows(
  quota: AntigravityAccountQuota,
  t: ReturnType<typeof useTranslation>["t"],
): MeterWindow[] {
  return sortAntigravityQuotaBuckets(quota.windows).map((bucket) => {
    const periodLabel =
      bucket.window === "weekly"
        ? t("settings.openaiAccounts.weeklyQuota")
        : bucket.window === "5h"
          ? t("settings.openaiAccounts.windowHours", { count: 5 })
          : bucket.name;
    const vendorIcons = resolveAntigravityQuotaGroupVendors(bucket.group);
    return {
      id: bucket.id,
      label: `${bucket.group} · ${periodLabel}`,
      ...(vendorIcons.length > 0 ? { displayLabel: periodLabel, vendorIcons } : {}),
      remaining: Math.round(bucket.remainingFraction * 100),
      resetAt: bucket.resetAt,
      fetchedAt: quota.fetchedAt,
      showUnknownReset: true,
    };
  });
}

export interface CodexQuotaPoolDialogProps {
  manageOnly?: false;
  antigravityModel: AcpModelOption | undefined;
  initialTab: QuotaPoolProvider;
  currentHarness: QuotaPoolProvider | undefined;
  canSwitchHarness: boolean;
  currentAccountByTab: Record<QuotaPoolProvider, string | undefined>;
  switchBlockedByTab: Record<QuotaPoolProvider, string | undefined>;
  onSwitch: (provider: QuotaPoolProvider, accountId: string) => Promise<void>;
  onClose: () => void;
}

function useQuotaPoolData(
  pools: QuotaPoolsState,
  activeTab: QuotaPoolProvider,
  editing: boolean,
  antigravityModel: AcpModelOption | undefined,
  suggestion: boolean,
  continuingId?: string,
) {
  const [now, setNow] = useState(Date.now);

  // Codex accounts + quota requests
  const { accounts: codexAccounts, error: codexError, refresh: reloadCodexAccounts } = useOpenAIAccountsData(!suggestion || activeTab === "codex");
  const [codexRequests, setCodexRequests] = useState<Record<string, CodexQuotaRequest>>({});
  const codexInFlight = useRef(new Set<string>());

  // Antigravity accounts + quotas
  const [antigravityAccounts, setAntigravityAccounts] = useState<AntigravityAccountView[]>();
  const [antigravityError, setAntigravityError] = useState<string>();
  const [antigravityQuotas, setAntigravityQuotas] = useState<Record<string, AntigravityQuotaState>>({});
  const antigravityInFlight = useRef(new Set<string>());
  const antigravityAutoFetched = useRef(new Set<string>());

  // Grok accounts + quotas
  const [grokAccounts, setGrokAccounts] = useState<GrokApiKeyView[]>();
  const [grokError, setGrokError] = useState<string>();
  const [grokQuotas, setGrokQuotas] = useState<Record<string, GrokQuotaState>>({});
  const grokInFlight = useRef(new Set<string>());
  const grokAutoFetched = useRef(new Set<string>());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Load Antigravity accounts
  const reloadAntigravityAccounts = useCallback(async () => {
    const eco = window.eco;
    if (!eco?.listAntigravityAccounts) return;
    setAntigravityError(undefined);
    try {
      const list = await eco.listAntigravityAccounts();
      setAntigravityAccounts(list);
      setAntigravityQuotas((current) => {
        let changed = false;
        const next = { ...current };
        for (const account of list) {
          if (!account.connected || !account.quota) continue;
          const key = antigravityQuotaKey(account);
          const existing = next[key];
          if (existing?.quota && existing.quota.fetchedAt >= account.quota.fetchedAt) continue;
          next[key] = { loading: existing?.loading ?? false, quota: account.quota };
          changed = true;
        }
        return changed ? next : current;
      });
    } catch (error) {
      setAntigravityError(errorMessage(error));
    }
  }, []);

  // Load Grok accounts
  const reloadGrokAccounts = useCallback(async () => {
    const eco = window.eco;
    if (!eco?.listGrokApiKeys) return;
    setGrokError(undefined);
    try {
      const list = await eco.listGrokApiKeys();
      setGrokAccounts(list);
      setGrokQuotas((current) => {
        let changed = false;
        const next = { ...current };
        for (const account of list) {
          if (next[account.id]) continue;
          const cached = getCachedGrokQuota(account.id);
          if (cached) {
            next[account.id] = { loading: false, result: cached };
            changed = true;
          }
        }
        return changed ? next : current;
      });
    } catch (error) {
      setGrokError(errorMessage(error));
    }
  }, []);

  const loadAntigravity = !suggestion || activeTab === "antigravity";
  const loadGrok = !suggestion || activeTab === "grok";
  useEffect(() => {
    if (loadAntigravity) void reloadAntigravityAccounts();
  }, [loadAntigravity, reloadAntigravityAccounts]);
  useEffect(() => {
    if (loadGrok) void reloadGrokAccounts();
  }, [loadGrok, reloadGrokAccounts]);

  // Live Grok quota updates from shared session cache
  useEffect(() => {
    return subscribeCachedGrokQuota(() => {
      setGrokQuotas((current) => {
        let changed = false;
        const next = { ...current };
        for (const account of grokAccounts ?? []) {
          const cached = getCachedGrokQuota(account.id);
          if (!cached) continue;
          const prev = next[account.id];
          if (!prev || prev.result !== cached) {
            next[account.id] = { loading: prev?.loading ?? false, result: cached };
            changed = true;
          }
        }
        return changed ? next : current;
      });
    });
  }, [grokAccounts]);

  // Live Antigravity quota updates from main process
  useEffect(() => {
    return window.eco?.onAntigravityQuotaChanged((event: AntigravityQuotaChange) => {
      const key = antigravityQuotaKey({ id: event.accountId, loginGeneration: event.loginGeneration });
      setAntigravityQuotas((current) => {
        if ("quota" in event) {
          const existing = current[key]?.quota;
          const resolved = existing && existing.fetchedAt > event.quota.fetchedAt ? existing : event.quota;
          return { ...current, [key]: { loading: false, quota: resolved } };
        }
        return { ...current, [key]: { ...current[key], loading: false, error: event.error } };
      });
    });
  }, []);

  // Refresh quota handlers per provider
  const refreshCodexQuota = useCallback(
    async (id: string, reason: "manual" | "reset") => {
      const eco = window.eco;
      if (!eco || codexInFlight.current.has(id)) return;
      codexInFlight.current.add(id);
      setCodexRequests((previous) => ({ ...previous, [id]: { status: "loading" } }));
      try {
        await eco.openAIAccountsQueryQuota(id, reason);
        await reloadCodexAccounts();
        setCodexRequests((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
      } catch (error) {
        setCodexRequests((previous) => ({
          ...previous,
          [id]: { status: "error", message: errorMessage(error), failedAt: Date.now() },
        }));
      } finally {
        codexInFlight.current.delete(id);
      }
    },
    [reloadCodexAccounts],
  );

  const refreshAntigravityQuota = useCallback(async (account: AntigravityAccountView, force: boolean) => {
    const eco = window.eco;
    if (!eco?.queryAntigravityAccountQuota) return;
    const key = antigravityQuotaKey(account);
    if (antigravityInFlight.current.has(key)) return;
    antigravityInFlight.current.add(key);
    setAntigravityQuotas((current) => ({ ...current, [key]: { ...current[key], loading: true } }));
    try {
      const quota = await eco.queryAntigravityAccountQuota(account.id, force, account.loginGeneration);
      setAntigravityQuotas((current) => {
        const existing = current[key]?.quota;
        const resolved = existing && existing.fetchedAt > quota.fetchedAt ? existing : quota;
        return { ...current, [key]: { loading: false, quota: resolved } };
      });
    } catch (error) {
      setAntigravityQuotas((current) => ({
        ...current,
        [key]: { ...current[key], loading: false, error: errorMessage(error) },
      }));
    } finally {
      antigravityInFlight.current.delete(key);
    }
  }, []);

  const refreshGrokQuota = useCallback(async (id: string) => {
    const eco = window.eco;
    if (!eco?.queryGrokAccountQuota || grokInFlight.current.has(id)) return;
    grokInFlight.current.add(id);
    setGrokQuotas((current) => ({ ...current, [id]: { ...current[id], loading: true } }));
    let result: GrokAccountQuotaResult;
    try {
      result = await fetchCachedGrokQuota(id, (accountId) => eco.queryGrokAccountQuota(accountId));
    } catch {
      result = { ok: false, code: "quotaRequestFailed" };
      setCachedGrokQuota(id, result);
    }
    setGrokQuotas((current) => ({ ...current, [id]: { loading: false, result } }));
    grokInFlight.current.delete(id);
  }, []);

  // Codex reset-due auto-refresh scheduler
  useEffect(() => {
    const codexIds = pools.codex.ids;
    if (!codexAccounts || !codexIds.length) return;
    let disposed = false;
    let timer: number | undefined;

    const schedule = () => {
      if (disposed) return;
      const currentTime = Date.now();
      const watchedAccounts = codexAccounts.filter(
        (account) => codexIds.includes(account.id) && canRefreshCodexQuota(account),
      );
      const dueAccounts = watchedAccounts.filter((account) => codexQuotaResetIsDue(account, currentTime));
      const retryAt = dueAccounts
        .map((account) => account.quotaRefresh?.retryAt)
        .filter((at): at is number => at !== undefined && at > currentTime);
      const due = dueAccounts.filter((account) => {
        const accountRetryAt = account.quotaRefresh?.retryAt;
        return accountRetryAt === undefined || accountRetryAt <= currentTime;
      });
      if (due.length) {
        for (const account of due) void refreshCodexQuota(account.id, "reset");
        return;
      }
      const nextAt = [...watchedAccounts.map((account) => nextCodexQuotaResetAt(account, currentTime)), ...retryAt].filter(
        (at): at is number => at !== undefined,
      );
      if (!nextAt.length) return;
      timer = window.setTimeout(schedule, Math.min(2_147_483_647, Math.max(1, Math.min(...nextAt) - currentTime)));
    };

    schedule();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [codexAccounts, pools.codex.ids, refreshCodexQuota]);

  // Auto-fetch uncached or reset-due watched Antigravity accounts when viewing Antigravity tab
  useEffect(() => {
    if (activeTab !== "antigravity" || editing || !antigravityAccounts) return;
    const watchedIds = new Set(pools.antigravity.ids);
    const currentTime = Date.now();
    for (const account of antigravityAccounts) {
      if (!watchedIds.has(account.id) || !account.connected) continue;
      const key = antigravityQuotaKey(account);

      const quota = antigravityQuotas[key]?.quota ?? account.quota;
      if (quota && !antigravityQuotaResetIsDue(quota, currentTime)) continue;
      const requestKey = JSON.stringify([key, quota?.fetchedAt]);
      if (antigravityAutoFetched.current.has(requestKey)) continue;
      antigravityAutoFetched.current.add(requestKey);
      void refreshAntigravityQuota(account, Boolean(quota));
    }
  }, [now, activeTab, editing, antigravityAccounts, pools.antigravity.ids, antigravityQuotas, refreshAntigravityQuota]);

  // Auto-fetch uncached or reset-due watched Grok accounts when viewing Grok tab
  useEffect(() => {
    if (activeTab !== "grok" || editing || !grokAccounts) return;
    const watchedIds = new Set(pools.grok.ids);
    const currentTime = Date.now();
    for (const account of grokAccounts) {
      if (!watchedIds.has(account.id)) continue;
      if (!account.enabled || account.oauthExpiresAt === undefined || account.oauthExpiresAt === 0) continue;

      const cached = resolveEffectiveGrokQuotaResult(
        grokQuotas[account.id]?.result ?? getCachedGrokQuota(account.id),
        account.quota,
      );
      if (cached && (!cached.ok || !grokQuotaResetIsDue(cached.quota, currentTime))) continue;
      const requestKey = JSON.stringify([account.id, cached?.ok && cached.quota.fetchedAt]);
      if (grokAutoFetched.current.has(requestKey)) continue;
      grokAutoFetched.current.add(requestKey);
      void refreshGrokQuota(account.id);
    }
  }, [now, activeTab, editing, grokAccounts, pools.grok.ids, grokQuotas, refreshGrokQuota]);

  const codexById = new Map(codexAccounts?.map(account => [account.id, account]));
  const antigravityById = new Map(antigravityAccounts?.map(account => [account.id, account]));
  const grokById = new Map(grokAccounts?.map(account => [account.id, account]));
  const { accounts: watchedCodex, recommended: codex } = rankPoolAccounts(pools.codex.ids, codexById, (account, purpose) => {
    if (!canSwitchCodexAccount(account) || !canRefreshCodexQuota(account)) return { blocked: i18n.t("desktopGlobal.quota.accountUnavailable") };
    if (!account.quota || account.quotaRefresh?.error || codexQuotaResetIsDue(account, now)) return;
    return codexDispatchQuota(account.quota, account.subscription, purpose);
  }, now, activeTab === "codex" ? continuingId : undefined);
  const { accounts: watchedAntigravity, recommended: antigravity } = rankPoolAccounts(
    pools.antigravity.ids, antigravityById, (account, purpose) => {
      if (!canSwitchAntigravityAccount(account)) return { blocked: i18n.t("desktopGlobal.quota.accountUnavailable") };
      const state = antigravityQuotas[antigravityQuotaKey(account)];
      const quota = state?.quota ?? account.quota;
      if (state?.error || !quota || antigravityQuotaResetIsDue(quota, now)) return;
      return antigravityModel ? agyDispatchQuota(quota, antigravityModel, purpose) : antigravityPoolQuota(quota, undefined, now, purpose);
    }, now, activeTab === "antigravity" ? continuingId : undefined);
  const { accounts: watchedGrok, recommended: grok } = rankPoolAccounts(pools.grok.ids, grokById, account => {
    if (!canSwitchGrokAccount(account)) return { blocked: i18n.t("desktopGlobal.quota.accountUnavailable") };
    const result = resolveEffectiveGrokQuotaResult(grokQuotas[account.id]?.result ?? getCachedGrokQuota(account.id), account.quota);
    if (!result?.ok || grokQuotaResetIsDue(result.quota, now)) return;
    return grokDispatchQuota(result.quota);
  }, now, activeTab === "grok" ? continuingId : undefined);
  return {
    now, codexAccounts, codexError, reloadCodexAccounts, codexRequests, refreshCodexQuota, codexById, watchedCodex,
    antigravityAccounts, antigravityError, reloadAntigravityAccounts, antigravityQuotas, refreshAntigravityQuota,
    antigravityById, watchedAntigravity, grokAccounts, grokError, reloadGrokAccounts, grokQuotas,
    refreshGrokQuota, grokById, watchedGrok,
    recommended: { codex, antigravity, grok }[activeTab],
  };
}

export function ComposerQuotaSuggestion({ pools, provider, currentId, existingThread, antigravityModel, onSwitch, onError }: {
  pools: QuotaPoolsState;
  provider: QuotaPoolProvider;
  currentId: string | undefined;
  existingThread: boolean;
  antigravityModel: AcpModelOption | undefined;
  onSwitch: CodexQuotaPoolDialogProps["onSwitch"];
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [switching, setSwitching] = useState(false);
  const { recommended } = useQuotaPoolData(pools, provider, false, antigravityModel, true, existingThread ? currentId : undefined);
  const [dismissed, setDismissed] = useState<string>();
  if (!recommended || recommended.id === currentId || recommended.id === dismissed) return null;
  const name = recommended.name;
  return createPortal(
    <div className="composer-quota-bubble">
      <button
        type="button"
        className="composer-quota-suggestion"
        title={name}
        disabled={switching}
        onClick={async () => {
          setSwitching(true);
          try {
            await onSwitch(provider, recommended.id);
          } catch (error) {
            onError(errorMessage(error));
          } finally {
            setSwitching(false);
          }
        }}
      >
        <span>{t("codexQuotaPool.suggestAccount")}</span>
        <strong>{name}</strong>
      </button>
      <button type="button" className="composer-quota-dismiss" aria-label={t("common.close")}
        onClick={() => setDismissed(recommended.id)}>
        <X size={12} aria-hidden />
      </button>
    </div>,
    document.body,
  );
}

type PoolManagementProps = Pick<CodexQuotaPoolDialogProps, "initialTab" | "onClose"> & { manageOnly: true };
const noBinding = { codex: undefined, antigravity: undefined, grok: undefined };

export function CodexQuotaPoolDialog(props: CodexQuotaPoolDialogProps | PoolManagementProps) {
  const { initialTab, onClose, manageOnly } = props;
  const { currentHarness, antigravityModel, canSwitchHarness, currentAccountByTab, switchBlockedByTab } =
    props.manageOnly ? { currentHarness: undefined, antigravityModel: undefined, canSwitchHarness: false,
      currentAccountByTab: noBinding, switchBlockedByTab: noBinding } : props;
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? i18n.language) as AppLocale;
  const titleId = useId();
  const radioName = useId();
  const tabIdPrefix = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [activeTab, setActiveTab] = useState<QuotaPoolProvider>(initialTab);
  const pools = useQuotaPools();
  const [storageErrors, setStorageErrors] = useState<Partial<Record<QuotaPoolProvider, string>>>({});
  const [editing, setEditing] = useState(Boolean(manageOnly));
  const [selectedByTab, setSelectedByTab] = useState<Record<QuotaPoolProvider, string | undefined>>(
    () => ({ ...currentAccountByTab }),
  );
  const [switchError, setSwitchError] = useState<string>();
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  const {
    now, codexAccounts, codexError, reloadCodexAccounts, codexRequests, refreshCodexQuota, codexById, watchedCodex,
    antigravityAccounts, antigravityError, reloadAntigravityAccounts, antigravityQuotas, refreshAntigravityQuota,
    antigravityById, watchedAntigravity, grokAccounts, grokError, reloadGrokAccounts, grokQuotas,
    refreshGrokQuota, grokById, watchedGrok,
  } = useQuotaPoolData(pools, activeTab, editing, antigravityModel, false);
  const watchedCountByTab: Record<QuotaPoolProvider, number> = {
    codex: pools.codex.ids.length,
    antigravity: pools.antigravity.ids.length,
    grok: pools.grok.ids.length,
  };

  const activePool = pools[activeTab];
  const activeAccountsLoaded =
    activeTab === "codex"
      ? codexAccounts !== undefined
      : activeTab === "antigravity"
        ? antigravityAccounts !== undefined
        : grokAccounts !== undefined;
  const activeAccountsError =
    activeTab === "codex" ? codexError : activeTab === "antigravity" ? antigravityError : grokError;
  const activeReloadAccounts =
    activeTab === "codex"
      ? reloadCodexAccounts
      : activeTab === "antigravity"
        ? reloadAntigravityAccounts
        : reloadGrokAccounts;

  const activeProviderLabel = quotaPoolProviderLabel(activeTab);
  const activeProviderIcon = QUOTA_POOL_PROVIDER_ICONS[activeTab];
  const activeCurrentAccountId = currentAccountByTab[activeTab];
  const activeTabBlocked = switchBlockedByTab[activeTab];
  const activeSelectedId = selectedByTab[activeTab];

  const codexRefreshable = watchedCodex.filter(canRefreshCodexQuota);
  const antigravityRefreshable = watchedAntigravity.filter((account) => account.connected);
  const grokRefreshable = watchedGrok;

  const hasRefreshable =
    activeTab === "codex"
      ? codexRefreshable.length > 0
      : activeTab === "antigravity"
        ? antigravityRefreshable.length > 0
        : grokRefreshable.length > 0;

  const refreshing =
    activeTab === "codex"
      ? codexRefreshable.some((account) => codexRequests[account.id]?.status === "loading")
      : activeTab === "antigravity"
        ? antigravityRefreshable.some((account) => antigravityQuotas[antigravityQuotaKey(account)]?.loading)
        : grokRefreshable.some((account) => grokQuotas[account.id]?.loading);

  const handleRefreshAll = () => {
    if (activeTab === "codex") {
      for (const account of codexRefreshable) void refreshCodexQuota(account.id, "manual");
    } else if (activeTab === "antigravity") {
      for (const account of antigravityRefreshable) void refreshAntigravityQuota(account, true);
    } else {
      for (const account of grokRefreshable) void refreshGrokQuota(account.id);
    }
  };

  async function setWatched(provider: QuotaPoolProvider, id: string, enabled: boolean) {
    try {
      await window.eco!.setQuotaPoolMember(provider, id, enabled);
      setStorageErrors((previous) => ({ ...previous, [provider]: undefined }));
      if (!enabled) {
        setSelectedByTab((previous) =>
          previous[provider] === id ? { ...previous, [provider]: undefined } : previous,
        );
      }
    } catch (error) {
      setStorageErrors((previous) => ({ ...previous, [provider]: errorMessage(error) }));
    }
  }

  const canSwitchAccount = (provider: QuotaPoolProvider, id: string): boolean => {
    if (manageOnly || switchBlockedByTab[provider]) return false;
    if (id === currentAccountByTab[provider]) return false;
    if (provider === "codex") {
      if (codexError) return false;
      const account = codexById.get(id);
      return Boolean(account && canSwitchCodexAccount(account));
    }
    if (provider === "antigravity") {
      if (antigravityError) return false;
      const account = antigravityById.get(id);
      return Boolean(account && canSwitchAntigravityAccount(account));
    }
    if (grokError) return false;
    const account = grokById.get(id);
    return Boolean(account && canSwitchGrokAccount(account));
  };

  const activeWatchedLength =
    activeTab === "codex"
      ? watchedCodex.length
      : activeTab === "antigravity"
        ? watchedAntigravity.length
        : watchedGrok.length;

  const activeSelectedWatched =
    activeSelectedId !== undefined &&
    (activeTab === "codex"
      ? watchedCodex.some((account) => account.id === activeSelectedId)
      : activeTab === "antigravity"
        ? watchedAntigravity.some((account) => account.id === activeSelectedId)
        : watchedGrok.some((account) => account.id === activeSelectedId));

  const canSwitchSelected =
    activeSelectedWatched && activeSelectedId !== undefined && canSwitchAccount(activeTab, activeSelectedId);

  async function switchAccount(provider: QuotaPoolProvider, accountId: string) {
    if (switching || !canSwitchAccount(provider, accountId)) return;
    setSelectedByTab((previous) => ({ ...previous, [provider]: accountId }));
    setSwitchError(undefined);
    setSwitching(true);
    try {
      if (props.manageOnly) return;
      await props.onSwitch(provider, accountId);
      onClose();
    } catch (error) {
      setSwitchError(errorMessage(error));
      setSwitching(false);
    }
  }

  const preferenceError = activePool.error ?? storageErrors[activeTab];
  const willSwitchHarness =
    !activeTabBlocked && canSwitchHarness && currentHarness !== undefined && activeTab !== currentHarness;
  const activeTabPanelId = `${tabIdPrefix}-panel-${activeTab}`;

  const renderEmptyState = (message: string, showManageButton: boolean) => (
    <div className="codex-pool-empty">
      <div className="codex-pool-empty-icon" aria-hidden>
        <img src={activeProviderIcon} alt="" />
      </div>
      <p>{message}</p>
      {showManageButton ? (
        <button
          type="button"
          className="codex-action-secondary codex-pool-empty-action"
          disabled={!activeAccountsLoaded || Boolean(activePool.error) || switching}
          onClick={() => {
            setSwitchError(undefined);
            setEditing(true);
          }}
        >
          <Plus size={14} aria-hidden />
          {t("codexQuotaPool.manage")}
        </button>
      ) : null}
    </div>
  );

  const renderWatchedRow = ({
    id,
    name,
    subtitle,
    subscriptionText,
    planBadge,
    isCurrent,
    selectable,
    loading,
    quotaContent,
    statusText,
    errorText,
  }: {
    id: string;
    name: string;
    subtitle?: string | undefined;
    subscriptionText?: string | undefined;
    planBadge?: string | undefined;
    isCurrent: boolean;
    selectable: boolean;
    loading: boolean;
    quotaContent: React.ReactNode;
    statusText?: string | undefined;
    errorText?: string | undefined;
  }) => {
    const radioId = `${radioName}-${activeTab}-${id}`;
    const nameId = `${radioId}-name`;
    const isChecked = activeTabBlocked ? isCurrent : id === activeSelectedId;
    const radioDisabled = switching || Boolean(activeTabBlocked) || !selectable;
    const normalizedPlan = planBadge?.trim().toLowerCase();
    return (
      <div
        className={[
          "codex-pool-row",
          isChecked ? "is-selected" : "",
          isCurrent ? "is-current" : "",
          activeTabBlocked ? "is-view-only" : "",
          !selectable && !activeTabBlocked ? "is-unavailable" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        key={id}
      >
        <input
          id={radioId}
          className="codex-pool-sr-input"
          type="radio"
          name={`${radioName}-${activeTab}`}
          checked={isChecked}
          disabled={radioDisabled}
          aria-labelledby={nameId}
          onChange={() => {
            setSelectedByTab((previous) => ({ ...previous, [activeTab]: id }));
            setSwitchError(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void switchAccount(activeTab, id);
          }}
        />
        <label
          className="codex-pool-row-main"
          htmlFor={radioId}
          onDoubleClick={() => {
            if (!radioDisabled && canSwitchAccount(activeTab, id)) {
              void switchAccount(activeTab, id);
            }
          }}
        >
          <span className="codex-pool-row-top">
            <span
              className={`codex-pool-radio-visual${isChecked ? " is-checked" : ""}${radioDisabled ? " is-disabled" : ""}`}
              aria-hidden
            >
              <span />
            </span>
            <span className="codex-pool-identity">
              <span className="codex-pool-identity-line">
                <strong id={nameId} title={name}>
                  {name}
                </strong>
                {planBadge ? (
                  <span className="codex-pool-plan" data-plan={normalizedPlan}>
                    {planBadge}
                  </span>
                ) : null}
              </span>
              {subtitle ? <span title={subtitle}>{subtitle}</span> : null}
              {subscriptionText ? (
                <span className="codex-pool-subscription" title={subscriptionText}>
                  {subscriptionText}
                </span>
              ) : null}
            </span>
            <span className="codex-pool-badges">
              {loading ? <LoaderCircle size={13} className="mcp-spin codex-pool-row-spinner" aria-hidden /> : null}
              {isCurrent ? <span className="codex-pool-current">{t("codexQuotaPool.current")}</span> : null}
            </span>
          </span>
          <span className="codex-pool-row-body">
            {quotaContent}
            {statusText ? (
              <span className="codex-pool-status-pill">
                <i aria-hidden />
                {statusText}
              </span>
            ) : null}
            {errorText ? (
              <span className="codex-pool-error-callout" title={errorText ? formatUserFacingError(errorText) : undefined}>
                <AlertCircle size={13} aria-hidden />
                <span><UserFacingErrorText error={errorText} /></span>
              </span>
            ) : null}
          </span>
        </label>
        <button
          type="button"
          className="mcp-icon-button codex-pool-remove"
          disabled={switching}
          aria-label={t("codexQuotaPool.removeAccount", { name })}
          title={t("codexQuotaPool.removeAccount", { name })}
          onClick={() => setWatched(activeTab, id, false)}
        >
          <X size={13} aria-hidden />
        </button>
      </div>
    );
  };

  const renderChoiceItem = ({
    id,
    name,
    subtitle,
    checked,
    stale = false,
  }: {
    id: string;
    name: string;
    subtitle?: string | undefined;
    checked: boolean;
    stale?: boolean;
  }) => (
    <label className={`codex-pool-choice${checked ? " is-checked" : ""}`} key={id} title={stale ? id : undefined}>
      <input
        className="codex-pool-sr-input"
        type="checkbox"
        checked={checked}
        disabled={Boolean(activePool.error)}
        onChange={(event) => setWatched(activeTab, id, event.target.checked)}
      />
      <span className={`codex-pool-checkbox-visual${checked ? " is-checked" : ""}`} aria-hidden>
        {checked ? <Check size={11} strokeWidth={2.8} /> : null}
      </span>
      <img className="codex-pool-choice-icon" src={activeProviderIcon} alt="" aria-hidden />
      <span className="codex-pool-identity">
        <strong title={name}>{name}</strong>
        {subtitle ? <span title={subtitle}>{subtitle}</span> : null}
      </span>
    </label>
  );

  const renderEditChoices = () => {
    if (activeTab === "codex" && codexAccounts) {
      if (codexAccounts.length === 0 && pools.codex.ids.length === 0) {
        return renderEmptyState(t("codexQuotaPool.noAccounts", { provider: activeProviderLabel }), false);
      }
      return (
        <div className="codex-pool-choices">
          {codexAccounts.map((account) =>
            renderChoiceItem({
              id: account.id,
              name: account.name,
              subtitle: account.email && account.email !== account.name ? account.email : undefined,
              checked: pools.codex.ids.includes(account.id),
            }),
          )}
          {pools.codex.ids
            .filter((id) => !codexById.has(id))
            .map((id) =>
              renderChoiceItem({
                id,
                name: t("codexQuotaPool.unavailableAccount"),
                checked: true,
                stale: true,
              }),
            )}
        </div>
      );
    }
    if (activeTab === "antigravity" && antigravityAccounts) {
      if (antigravityAccounts.length === 0 && pools.antigravity.ids.length === 0) {
        return renderEmptyState(t("codexQuotaPool.noAccounts", { provider: activeProviderLabel }), false);
      }
      return (
        <div className="codex-pool-choices">
          {antigravityAccounts.map((account) =>
            renderChoiceItem({
              id: account.id,
              name: account.name,
              subtitle: !account.connected ? t("settings.openaiAccounts.notLoggedIn") : undefined,
              checked: pools.antigravity.ids.includes(account.id),
            }),
          )}
          {pools.antigravity.ids
            .filter((id) => !antigravityById.has(id))
            .map((id) =>
              renderChoiceItem({
                id,
                name: t("codexQuotaPool.unavailableAccount"),
                checked: true,
                stale: true,
              }),
            )}
        </div>
      );
    }
    if (activeTab === "grok" && grokAccounts) {
      if (grokAccounts.length === 0 && pools.grok.ids.length === 0) {
        return renderEmptyState(t("codexQuotaPool.noAccounts", { provider: activeProviderLabel }), false);
      }
      return (
        <div className="codex-pool-choices">
          {grokAccounts.map((account) =>
            renderChoiceItem({
              id: account.id,
              name: account.name,
              subtitle: !account.enabled
                ? t("settings.grokApiKeys.stateDisabled")
                : account.oauthExpiresAt === 0
                  ? t("settings.grokApiKeys.oauthNotAuthorized")
                  : undefined,
              checked: pools.grok.ids.includes(account.id),
            }),
          )}
          {pools.grok.ids
            .filter((id) => !grokById.has(id))
            .map((id) =>
              renderChoiceItem({
                id,
                name: t("codexQuotaPool.unavailableAccount"),
                checked: true,
                stale: true,
              }),
            )}
        </div>
      );
    }
    return null;
  };

  const renderWatchedRows = () => {
    if (activeTab === "codex") {
      if (!watchedCodex.length) {
        return renderEmptyState(t("codexQuotaPool.empty", { provider: activeProviderLabel }), true);
      }
      return (
        <div className="codex-pool-rows" role="radiogroup" aria-label={`${t("codexQuotaPool.title")} · Codex`}>
          {watchedCodex.map((account) => {
            const request = codexRequests[account.id];
            const loading = request?.status === "loading";
            const quota = account.quota;
            const quotaError =
              account.quotaRefresh?.error ??
              (request?.status === "error" && (!quota || quota.fetchedAt < request.failedAt)
                ? request.message
                : undefined);
            const accountStatus =
              account.sharedSource?.online === false
                ? t("codexShare.offline")
                : account.quotaRefresh?.authRequired || !canUseOpenAIAccountCredentials(account)
                  ? t(
                      account.authState === "missing"
                        ? "settings.openaiAccounts.codexNotLoggedIn"
                        : "settings.openaiAccounts.reloginCodex",
                    )
                  : undefined;
            const windows = quota ? buildCodexMeterWindows(quota, t) : [];
            const subscriptionText = formatCodexSubscriptionText(account.subscription, t, locale, now);
            return renderWatchedRow({
              id: account.id,
              name: account.name,
              subtitle: account.email && account.email !== account.name ? account.email : undefined,
              subscriptionText,
              planBadge: quota?.planType,
              isCurrent: account.id === activeCurrentAccountId,
              selectable: canSwitchCodexAccount(account),
              loading,
              quotaContent: windows.length ? (
                <QuotaMeterWindows windows={windows} now={now} />
              ) : (
                <span className="codex-pool-note">
                  {t(
                    loading
                      ? "settings.openaiAccounts.quotaLoading"
                      : quota
                        ? "codexQuotaPool.noWindows"
                        : "settings.openaiAccounts.quotaIdle",
                  )}
                </span>
              ),
              statusText: accountStatus,
              errorText: quotaError ? t("settings.openaiAccounts.quotaError", { message: formatUserFacingError(quotaError, { translate: t }) }) : undefined,
            });
          })}
        </div>
      );
    }

    if (activeTab === "antigravity") {
      if (!watchedAntigravity.length) {
        return renderEmptyState(t("codexQuotaPool.empty", { provider: activeProviderLabel }), true);
      }
      return (
        <div className="codex-pool-rows" role="radiogroup" aria-label={`${t("codexQuotaPool.title")} · Antigravity`}>
          {watchedAntigravity.map((account) => {
            const key = antigravityQuotaKey(account);
            const quotaState = account.connected ? antigravityQuotas[key] : undefined;
            const loading = quotaState?.loading === true;
            const quota = account.connected ? (quotaState?.quota ?? account.quota) : undefined;
            const quotaError = account.connected && !loading ? quotaState?.error : undefined;
            const accountStatus = !account.connected ? t("settings.openaiAccounts.notLoggedIn") : undefined;
            const windows = quota ? buildAntigravityMeterWindows(quota, t) : [];
            return renderWatchedRow({
              id: account.id,
              name: account.name,
              isCurrent: account.id === activeCurrentAccountId,
              selectable: canSwitchAntigravityAccount(account),
              loading,
              quotaContent: windows.length ? (
                <QuotaMeterWindows windows={windows} now={now} />
              ) : (
                <span className="codex-pool-note">
                  {t(
                    loading
                      ? "settings.openaiAccounts.quotaLoading"
                      : quota
                        ? "codexQuotaPool.noWindows"
                        : "settings.openaiAccounts.quotaIdle",
                  )}
                </span>
              ),
              statusText: accountStatus,
              errorText: quotaError ? t("settings.openaiAccounts.quotaError", { message: formatUserFacingError(quotaError, { translate: t }) }) : undefined,
            });
          })}
        </div>
      );
    }

    if (!watchedGrok.length) {
      return renderEmptyState(t("codexQuotaPool.empty", { provider: activeProviderLabel }), true);
    }
    return (
      <div className="codex-pool-rows" role="radiogroup" aria-label={`${t("codexQuotaPool.title")} · Grok`}>
        {watchedGrok.map((account) => {
          const quotaState = grokQuotas[account.id];
          const loading = quotaState?.loading === true;
          const quotaResult = resolveEffectiveGrokQuotaResult(
            quotaState?.result ?? getCachedGrokQuota(account.id),
            account.quota,
          );
          const quota = quotaResult?.ok ? quotaResult.quota : undefined;
          const quotaError =
            !loading && quotaResult?.ok === false
              ? quotaResult.code === "quotaHttpError"
                ? t("settings.grokApiKeys.quotaHttpError", { status: quotaResult.status })
                : t(`settings.grokApiKeys.${quotaResult.code}`)
              : undefined;
          const accountStatus = !account.enabled
            ? t("settings.grokApiKeys.stateDisabled")
            : account.oauthExpiresAt === 0
              ? t("settings.grokApiKeys.oauthNotAuthorized")
              : account.oauthExpiresAt !== undefined && account.oauthExpiresAt <= now
                ? t("settings.grokApiKeys.oauthExpired")
                : undefined;
          const windows: MeterWindow[] = quota
            ? quota.buckets.map(({ kind, usedPercent }) => ({
                id: kind,
                label: t(`settings.grokApiKeys.quotaBucket.${kind}`),
                remaining: 100 - usedPercent,
                resetAt: quota.resetAt,
                fetchedAt: quota.fetchedAt,
              }))
            : [];
          return renderWatchedRow({
            id: account.id,
            name: account.name,
            planBadge: quota?.planType,
            isCurrent: account.id === activeCurrentAccountId,
            selectable: canSwitchGrokAccount(account),
            loading,
            quotaContent: windows.length ? (
              <QuotaMeterWindows windows={windows} now={now} />
            ) : (
              <span className="codex-pool-note">
                {t(
                  loading
                    ? "settings.openaiAccounts.quotaLoading"
                    : quota
                      ? "codexQuotaPool.noWindows"
                      : "settings.openaiAccounts.quotaIdle",
                )}
              </span>
            ),
            statusText: accountStatus,
            errorText: quotaError ? t("settings.openaiAccounts.quotaError", { message: formatUserFacingError(quotaError, { translate: t }) }) : undefined,
          });
        })}
      </div>
    );
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      className="codex-pool-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!switching) onClose();
      }}
      onKeyDown={(event) => {
        if (
          editing ||
          switching ||
          event.target instanceof HTMLInputElement ||
          (event.key !== "ArrowDown" && event.key !== "ArrowUp")
        )
          return;
        const radio =
          event.currentTarget.querySelector<HTMLInputElement>("input[type=radio]:checked:not(:disabled)") ??
          event.currentTarget.querySelector<HTMLInputElement>("input[type=radio]:not(:disabled)");
        if (radio) {
          event.preventDefault();
          radio.focus();
        }
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget && !switching) onClose();
      }}
    >
      <div className="codex-pool-surface">
        <header className="codex-pool-header">
          <div className="codex-pool-header-top">
            <h2 id={titleId}>{t("codexQuotaPool.title")}</h2>
            <div className="codex-pool-actions">
              {!editing && hasRefreshable ? (
                <button
                  type="button"
                  className="mcp-icon-button"
                  disabled={refreshing}
                  aria-label={t("settings.openaiAccounts.refreshQuota")}
                  title={t("settings.openaiAccounts.refreshQuota")}
                  onClick={handleRefreshAll}
                >
                  <RefreshCw size={15} className={refreshing ? "mcp-spin" : undefined} aria-hidden />
                </button>
              ) : null}
              <button
                type="button"
                className={`codex-action-secondary${editing ? " is-editing" : ""}`}
                disabled={!activeAccountsLoaded || Boolean(activePool.error) || switching}
                onClick={() => {
                  setSwitchError(undefined);
                  if (manageOnly) onClose();
                  else setEditing(!editing);
                }}
              >
                {editing ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
                {t(editing ? "common.done" : "codexQuotaPool.manage")}
              </button>
              <button
                type="button"
                className="mcp-icon-button"
                disabled={switching}
                aria-label={t("common.close")}
                title={t("common.close")}
                onClick={onClose}
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>
          <div
            className="codex-pool-tabs"
            role="tablist"
            aria-label={t("codexQuotaPool.title")}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              const index = QUOTA_POOL_PROVIDERS.indexOf(activeTab);
              const delta = event.key === "ArrowRight" ? 1 : -1;
              const nextTab =
                QUOTA_POOL_PROVIDERS[(index + delta + QUOTA_POOL_PROVIDERS.length) % QUOTA_POOL_PROVIDERS.length]!;
              event.preventDefault();
              setActiveTab(nextTab);
              setSwitchError(undefined);
              event.currentTarget
                .querySelector<HTMLButtonElement>(`#${CSS.escape(`${tabIdPrefix}-tab-${nextTab}`)}`)
                ?.focus();
            }}
          >
            {QUOTA_POOL_PROVIDERS.map((provider) => {
              const selected = provider === activeTab;
              const count = watchedCountByTab[provider];
              const isActiveHarness = provider === currentHarness;
              return (
                <button
                  key={provider}
                  id={`${tabIdPrefix}-tab-${provider}`}
                  type="button"
                  role="tab"
                  className={`codex-pool-tab${selected ? " is-active" : ""}`}
                  aria-selected={selected}
                  aria-controls={`${tabIdPrefix}-panel-${provider}`}
                  tabIndex={selected ? 0 : -1}
                  disabled={switching}
                  onClick={() => {
                    setActiveTab(provider);
                    setSwitchError(undefined);
                  }}
                >
                  <img
                    className="codex-pool-tab-icon"
                    src={QUOTA_POOL_PROVIDER_ICONS[provider]}
                    alt=""
                    aria-hidden
                  />
                  <span className="codex-pool-tab-label">{quotaPoolProviderLabel(provider)}</span>
                  {count > 0 ? <span className="codex-pool-tab-count">{count}</span> : null}
                  {isActiveHarness ? <span className="codex-pool-tab-dot" aria-hidden /> : null}
                </button>
              );
            })}
          </div>
        </header>
        <div
          className="codex-pool-body"
          id={activeTabPanelId}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-${activeTab}`}
        >
          {preferenceError ? (
            <p className="codex-pool-error-callout" role="alert">
              <AlertCircle size={13} aria-hidden />
              <span>{t("codexQuotaPool.storageError", { message: formatUserFacingError(preferenceError, { translate: t }) })}</span>
            </p>
          ) : null}
          {activeAccountsError ? (
            <div className="codex-pool-load-error">
              <p className="codex-pool-error-callout" role="alert">
                <AlertCircle size={13} aria-hidden />
                <span>
                  {t("codexQuotaPool.loadFailed", {
                    provider: activeProviderLabel,
                    message: activeAccountsError,
                  })}
                </span>
              </p>
              <button className="codex-action-secondary" type="button" onClick={() => void activeReloadAccounts()}>
                {t("common.retry")}
              </button>
            </div>
          ) : null}
          {!activeAccountsLoaded && !activeAccountsError ? (
            <div className="codex-pool-loading" role="status">
              <LoaderCircle size={16} className="mcp-spin" aria-hidden />
              <span>{t("codexSwitch.loading")}</span>
            </div>
          ) : null}
          {activeAccountsLoaded && (editing ? renderEditChoices() : renderWatchedRows())}
        </div>
        {!editing && activeWatchedLength > 0 ? (
          <footer className="codex-pool-footer">
            {switchError ? (
              <p className="codex-pool-footer-message is-error" role="alert">
                <AlertCircle size={13} aria-hidden />
                <span><UserFacingErrorText error={switchError} /></span>
              </p>
            ) : activeTabBlocked ? (
              <p className="codex-pool-footer-message">
                <Info size={13} aria-hidden />
                <span>{activeTabBlocked}</span>
              </p>
            ) : willSwitchHarness ? (
              <p className="codex-pool-footer-message is-harness-hint">
                <img className="codex-pool-footer-icon" src={activeProviderIcon} alt="" aria-hidden />
                <span>{t("codexQuotaPool.switchHarnessHint", { provider: activeProviderLabel })}</span>
              </p>
            ) : null}
            {!activeTabBlocked ? (
              <button
                type="button"
                className="settings-primary-button codex-pool-switch-button"
                disabled={switching || !canSwitchSelected}
                onClick={() => {
                  if (activeSelectedId) void switchAccount(activeTab, activeSelectedId);
                }}
              >
                {switching ? (
                  <LoaderCircle size={14} className="mcp-spin" aria-hidden />
                ) : (
                  <ArrowRight size={14} aria-hidden />
                )}
                {t("codexQuotaPool.useAccount")}
              </button>
            ) : null}
          </footer>
        ) : null}
      </div>
    </dialog>,
    document.body,
  );
}
