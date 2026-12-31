import { UserFacingErrorText } from "./UserFacingErrorText";
import { LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GrokAccountQuota, GrokAccountQuotaResult } from "../shared/ipc";
import { AccountQuotaCard, AccountQuotaWindowBar, CodexQuotaMiniBars } from "./CodexQuotaReminder";
import { ThreadInfoFloatControl } from "./ThreadInfoPanel";
import {
  grokQuotaResetIsDue,
  fetchCachedGrokQuota,
  getCachedGrokQuota,
  resolveEffectiveGrokQuotaResult,
  setCachedGrokQuota,
  subscribeCachedGrokQuota,
} from "./quota-pool";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function summarizeGrokQuota(quota: GrokAccountQuota | undefined): {
  remaining: number | undefined;
  percent: number | undefined;
  miniWindows: Array<{ usedPercent: number }>;
} {
  const buckets = quota?.buckets ?? [];
  const miniWindows = buckets.map((bucket) => ({
    usedPercent: clampPercent(bucket.usedPercent),
  }));
  const remaining = buckets.length
    ? Math.min(...buckets.map((bucket) => Math.round(clampPercent(100 - bucket.usedPercent) * 10) / 10))
    : undefined;
  return {
    remaining,
    percent: remaining === undefined ? undefined : Math.round(remaining),
    miniWindows,
  };
}

export function GrokQuotaPopoverBody({
  accountName,
  quota,
  loading,
  error,
  onRefresh,
  onDismiss,
}: {
  accountName?: string | undefined;
  quota?: GrokAccountQuota | undefined;
  loading: boolean;
  error?: string | undefined;
  onRefresh: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const baseName = accountName?.trim() || "Grok";
  const accountLabel = quota?.planType ? `${baseName} · ${quota.planType}` : baseName;
  const emptyStatus = error
    ? t("codexQuota.refreshFailed")
    : t(loading ? "settings.openaiAccounts.quotaLoading" : "settings.openaiAccounts.quotaIdle");

  return (
    <div className="codex-quota-popover">
      <AccountQuotaCard
        title={t("grokQuota.accountQuota")}
        accountName={accountLabel}
        fetchedAt={quota?.fetchedAt}
        onDismiss={onDismiss}
        billing
        loading={loading}
      >
        {quota?.buckets.map((bucket) => (
          <AccountQuotaWindowBar
            key={bucket.kind}
            label={t(`settings.grokApiKeys.quotaBucket.${bucket.kind}`)}
            remaining={Math.round(clampPercent(100 - bucket.usedPercent))}
            resetAt={quota.resetAt}
          />
        ))}
        {error ? (
          <p className="codex-quota-reminder-error" role="alert"><UserFacingErrorText error={error} /></p>
        ) : !quota?.buckets.length ? (
          <p>{emptyStatus}</p>
        ) : null}
        <div className="codex-quota-reminder-actions">
          <button type="button" disabled={loading} onClick={onRefresh}>
            {loading && <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" />}
            {t(loading ? "settings.openaiAccounts.refreshing" : "settings.openaiAccounts.refreshQuota")}
          </button>
        </div>
      </AccountQuotaCard>
    </div>
  );
}

export function GrokQuotaControl({
  accountId,
  accountName,
  initialQuota,
  canAutoQuery = false,
}: {
  accountId: string;
  accountName?: string | undefined;
  initialQuota?: GrokAccountQuota | undefined;
  canAutoQuery?: boolean;
}) {
  const { t } = useTranslation();
  const [result, setResult] = useState<GrokAccountQuotaResult | undefined>(() =>
    resolveEffectiveGrokQuotaResult(getCachedGrokQuota(accountId), initialQuota),
  );
  const [throwError, setThrowError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setResult(resolveEffectiveGrokQuotaResult(getCachedGrokQuota(accountId), initialQuota));
    setThrowError(undefined);
    const unsubscribeCache = subscribeCachedGrokQuota(() => {
      setResult(resolveEffectiveGrokQuotaResult(getCachedGrokQuota(accountId), initialQuota));
      setThrowError(undefined);
    });
    const unsubscribePush = window.eco?.onGrokQuotaChanged?.((event) => {
      if (event.accountId !== accountId) return;
      setCachedGrokQuota(accountId, { ok: true, quota: event.quota });
    });
    return () => {
      unsubscribeCache();
      unsubscribePush?.();
    };
  }, [accountId, initialQuota]);

  const refresh = useCallback(async () => {
    const query = window.eco?.queryGrokAccountQuota;
    if (!query) return;
    setLoading(true);
    setThrowError(undefined);
    try {
      const next = await fetchCachedGrokQuota(accountId, (id) => query(id));
      if (mountedRef.current) setResult(next);
    } catch (failure) {
      if (mountedRef.current) {
        setThrowError(failure instanceof Error && failure.message ? failure.message : t("settings.grokApiKeys.quotaRequestFailed"));
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [accountId, t]);

  useEffect(() => {
    if (!canAutoQuery) return;
    const effective = resolveEffectiveGrokQuotaResult(getCachedGrokQuota(accountId), initialQuota);
    if (!effective || (effective.ok && grokQuotaResetIsDue(effective.quota, Date.now()))) {
      void refresh();
    }
  }, [accountId, canAutoQuery, initialQuota, refresh]);

  const quota = result?.ok ? result.quota : undefined;
  const error = throwError ?? (
    result?.ok === false
      ? result.code === "quotaHttpError"
        ? t("settings.grokApiKeys.quotaHttpError", { status: result.status })
        : t(`settings.grokApiKeys.${result.code}`)
      : undefined
  );

  const { remaining, percent, miniWindows } = summarizeGrokQuota(quota);
  const status = error
    ? t("codexQuota.refreshFailed")
    : percent === undefined
      ? t(loading ? "settings.openaiAccounts.quotaLoading" : "settings.openaiAccounts.quotaIdle")
      : t("codexSwitch.remaining", { percent });

  const tooltipPrefix = quota?.planType ? `Grok (${quota.planType})` : "Grok";

  return (
    <ThreadInfoFloatControl
      label={
        <span
          className="codex-quota-mini"
          data-level={error ? "error" : remaining === undefined ? "unknown" : remaining <= 10 ? "low" : remaining <= 25 ? "warning" : "normal"}
          aria-hidden="true"
        >
          <CodexQuotaMiniBars windows={miniWindows} />
          <span className="codex-quota-mini-value">{percent === undefined ? (error ? "!" : "—") : `${percent}%`}</span>
        </span>
      }
      ariaLabel={`${t("grokQuota.accountQuota")} · ${status}`}
      hoverTooltip={`${tooltipPrefix} · ${status}`}
      width={320}
      minHeight={quota?.buckets.length ? 240 : 176}
      openOn="click"
      align="end"
    >
      {(closePanel) => (
        <GrokQuotaPopoverBody
          accountName={accountName}
          quota={quota}
          loading={loading}
          error={error}
          onRefresh={() => void refresh()}
          onDismiss={closePanel}
        />
      )}
    </ThreadInfoFloatControl>
  );
}
