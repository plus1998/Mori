import { UserFacingErrorText } from "./UserFacingErrorText";
import { LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { classifyAcpModelVendor, antigravityQuotaGroups as quotaGroups } from "../shared/acp-model-vendor";
import { sortAntigravityQuotaBuckets } from "../shared/antigravity-quota-window";
import type {
  AntigravityAccountQuota,
  AntigravityQuotaChange,
  AntigravityQuotaCountedBucket,
  AntigravityQuotaUnavailableBucket,
} from "../shared/ipc";
import { AccountQuotaCard, AccountQuotaWindowBar, CodexQuotaMiniBars } from "./CodexQuotaReminder";
import { ThreadInfoFloatControl } from "./ThreadInfoPanel";

const GEMINI_QUOTA_GROUP = "gemini models";

export type AntigravityQuotaTab = "gemini" | "other";

function isGeminiQuotaGroup(group: string): boolean {
  return group.trim().toLowerCase() === GEMINI_QUOTA_GROUP;
}

function matchesAntigravityQuotaTab(group: string, tab: AntigravityQuotaTab): boolean {
  return tab === "gemini" ? isGeminiQuotaGroup(group) : !isGeminiQuotaGroup(group);
}

export function resolveDefaultAntigravityQuotaTab(
  model: { id: string; displayName?: string } | undefined,
): AntigravityQuotaTab {
  const group = model ? quotaGroups[classifyAcpModelVendor(model)] : undefined;
  return group && group !== GEMINI_QUOTA_GROUP ? "other" : "gemini";
}

export function filterAntigravityQuotaTabWindows(
  quota: AntigravityAccountQuota | undefined,
  tab: AntigravityQuotaTab,
): AntigravityAccountQuota["windows"] {
  return sortAntigravityQuotaBuckets(
    quota?.windows.filter(window => matchesAntigravityQuotaTab(window.group, tab)) ?? [],
  );
}

export function filterAntigravityQuotaTabCountedBuckets(
  quota: AntigravityAccountQuota | undefined,
  tab: AntigravityQuotaTab,
): AntigravityQuotaCountedBucket[] {
  return sortAntigravityQuotaBuckets(
    quota?.countedBuckets?.filter(bucket => matchesAntigravityQuotaTab(bucket.group, tab)) ?? [],
  );
}

export function filterAntigravityQuotaTabUnavailableBuckets(
  quota: AntigravityAccountQuota | undefined,
  tab: AntigravityQuotaTab,
): AntigravityQuotaUnavailableBucket[] {
  return sortAntigravityQuotaBuckets(
    quota?.unavailableBuckets?.filter(bucket => matchesAntigravityQuotaTab(bucket.group, tab)) ?? [],
  );
}

export function filterAntigravityQuotaTabInformationalGroups(
  quota: AntigravityAccountQuota | undefined,
  tab: AntigravityQuotaTab,
): string[] {
  return quota?.informationalGroups?.filter(group => matchesAntigravityQuotaTab(group, tab)) ?? [];
}

function formatAntigravityBucketLabel(
  t: ReturnType<typeof useTranslation>["t"],
  bucket: { group: string; window: string; name: string },
): string {
  const period = bucket.window === "weekly"
    ? t("settings.openaiAccounts.weeklyQuota")
    : bucket.window === "5h"
      ? t("settings.openaiAccounts.windowHours", { count: 5 })
      : bucket.name;
  return `${bucket.group} · ${period}`;
}

function AntigravityQuotaStatusRow({
  label,
  value,
  resetAt,
  level = "unknown",
}: {
  label: string;
  value: string;
  resetAt?: number | undefined;
  level?: "normal" | "low" | "unknown";
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="codex-quota-reminder-window" data-level={level}>
      <div className="codex-quota-reminder-window-label">
        <span>{label}</span>
        <span>{value}</span>
      </div>
      {resetAt ? <p>{t("codexQuota.resetsAt", {
        time: new Date(resetAt).toLocaleString(i18n.language, {
          month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
        }),
      })}</p> : null}
    </div>
  );
}

export function AntigravityQuotaPopoverBody({
  accountName,
  quota,
  activeTab,
  onSelectTab,
  loading,
  error,
  onRefresh,
  onDismiss,
}: {
  accountName?: string | undefined;
  quota?: AntigravityAccountQuota | undefined;
  activeTab: AntigravityQuotaTab;
  onSelectTab: (tab: AntigravityQuotaTab) => void;
  loading: boolean;
  error?: string | undefined;
  onRefresh: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const tabWindows = filterAntigravityQuotaTabWindows(quota, activeTab);
  const tabCounted = filterAntigravityQuotaTabCountedBuckets(quota, activeTab);
  const tabUnavailable = filterAntigravityQuotaTabUnavailableBuckets(quota, activeTab);
  const tabInformational = filterAntigravityQuotaTabInformationalGroups(quota, activeTab);
  const hasAnyTabEntry =
    tabWindows.length > 0 ||
    tabCounted.length > 0 ||
    tabUnavailable.length > 0 ||
    tabInformational.length > 0;
  const tabEmptyStatus = error
    ? t("codexQuota.refreshFailed")
    : t(loading ? "settings.openaiAccounts.quotaLoading" : quota
      ? "antigravityQuota.modelQuotaUnavailable" : "settings.openaiAccounts.quotaIdle");
  return (
    <div className="codex-quota-popover">
      <AccountQuotaCard title={t("antigravityQuota.accountQuota")} accountName={accountName ?? "Antigravity"}
        fetchedAt={quota?.fetchedAt} onDismiss={onDismiss} billing loading={loading}>
        <div className="antigravity-quota-tabs" role="tablist" aria-label={t("antigravityQuota.accountQuota")}>
          {(["gemini", "other"] as const).map(tab => {
            const selected = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`antigravity-quota-tab${selected ? " is-active" : ""}`}
                onClick={() => onSelectTab(tab)}
              >
                {t(tab === "gemini" ? "antigravityQuota.tabGemini" : "antigravityQuota.tabOther")}
              </button>
            );
          })}
        </div>
        {tabWindows.map(bucket => (
          <AccountQuotaWindowBar key={bucket.id}
            label={formatAntigravityBucketLabel(t, bucket)}
            remaining={Math.round(bucket.remainingFraction * 100)}
            resetAt={bucket.resetAt}
          />
        ))}
        {tabCounted.map(bucket => (
          <AntigravityQuotaStatusRow
            key={bucket.id}
            label={formatAntigravityBucketLabel(t, bucket)}
            value={t("antigravityQuota.countedRemaining", { count: bucket.remainingAmount })}
            resetAt={bucket.resetAt}
            level={bucket.remainingAmount <= 0 ? "low" : "normal"}
          />
        ))}
        {tabUnavailable.map(bucket => (
          <AntigravityQuotaStatusRow
            key={bucket.id}
            label={formatAntigravityBucketLabel(t, bucket)}
            value={t("antigravityQuota.bucketUnavailable")}
            resetAt={bucket.resetAt}
          />
        ))}
        {tabInformational.map(group => (
          <AntigravityQuotaStatusRow
            key={`info:${group}`}
            label={group}
            value={t("antigravityQuota.sharedPool")}
          />
        ))}
        {error ? <p className="codex-quota-reminder-error" role="alert"><UserFacingErrorText error={error} /></p> : !hasAnyTabEntry ? <p>{tabEmptyStatus}</p> : null}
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

export function AntigravityQuotaControl({ accountId, loginGeneration, accountName, model, initialQuota }: {
  accountId: string;
  loginGeneration?: string | undefined;
  accountName?: string | undefined;
  model: { id: string; displayName?: string } | undefined;
  initialQuota?: AntigravityAccountQuota | undefined;
}) {
  const { t } = useTranslation();
  const [quota, setQuota] = useState<AntigravityAccountQuota | undefined>(initialQuota);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const group = model ? quotaGroups[classifyAcpModelVendor(model)] : undefined;
  const defaultTab = resolveDefaultAntigravityQuotaTab(model);
  const [activeTab, setActiveTab] = useState<AntigravityQuotaTab>(defaultTab);
  const hasInitialQuotaRef = useRef(Boolean(initialQuota));
  const apply = useCallback((event: AntigravityQuotaChange) => {
    if (event.accountId !== accountId || (loginGeneration && event.loginGeneration !== loginGeneration)) return;
    if ("quota" in event) {
      setQuota(current => current && current.fetchedAt > event.quota.fetchedAt ? current : event.quota);
      setError(undefined);
    } else {
      setError(event.error);
    }
  }, [accountId, loginGeneration]);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  useEffect(() => {
    if (!initialQuota) return;
    hasInitialQuotaRef.current = true;
    setQuota(current => current && current.fetchedAt > initialQuota.fetchedAt ? current : initialQuota);
    setError(undefined);
  }, [initialQuota]);

  useEffect(() => window.eco?.onAntigravityQuotaChanged(apply), [apply]);
  const refresh = useCallback(async (force: boolean) => {
    if (!window.eco?.queryAntigravityAccountQuota) return;
    setLoading(true);
    setError(undefined);
    try {
      const next = await window.eco.queryAntigravityAccountQuota(accountId, force, loginGeneration);
      setQuota(current => current && current.fetchedAt > next.fetchedAt ? current : next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }, [accountId, loginGeneration]);

  useEffect(() => {
    if (!hasInitialQuotaRef.current) void refresh(false);
  }, [refresh]);

  const windows = group ? quota?.windows.filter(window => window.group.trim().toLowerCase() === group) ?? [] : [];
  const counted = group ? quota?.countedBuckets?.filter(bucket => bucket.group.trim().toLowerCase() === group) ?? [] : [];
  const remainingFor = (period: string) => {
    const fractions = windows.filter(bucket => bucket.window === period).map(bucket => bucket.remainingFraction);
    return fractions.length ? Math.min(...fractions) : undefined;
  };
  const fiveHour = remainingFor("5h");
  const weekly = remainingFor("weekly");
  const selected = weekly !== undefined && weekly < 0.1 ? weekly : fiveHour ?? weekly;
  const remaining = selected !== undefined ? selected * 100
    : windows.length ? Math.min(...windows.map(bucket => bucket.remainingFraction * 100)) : undefined;
  const countedRemaining = remaining === undefined && counted.length
    ? Math.min(...counted.map(bucket => bucket.remainingAmount))
    : undefined;
  const miniWindows = [fiveHour, weekly].flatMap(fraction =>
    fraction === undefined ? [] : [{ usedPercent: (1 - fraction) * 100 }],
  );
  const percent = remaining === undefined ? undefined : Math.round(remaining);
  const status = error ? t("codexQuota.refreshFailed") : percent !== undefined
    ? t("codexSwitch.remaining", { percent })
    : countedRemaining !== undefined
      ? t("antigravityQuota.countedRemaining", { count: countedRemaining })
      : t(loading ? "settings.openaiAccounts.quotaLoading" : quota
        ? "antigravityQuota.modelQuotaUnavailable" : "settings.openaiAccounts.quotaIdle");
  const pillLevel = error
    ? "error"
    : remaining !== undefined
      ? remaining <= 10 ? "low" : remaining <= 25 ? "warning" : "normal"
      : countedRemaining !== undefined
        ? countedRemaining <= 0 ? "low" : "normal"
        : "unknown";
  const pillValue = percent !== undefined
    ? `${percent}%`
    : countedRemaining !== undefined
      ? String(countedRemaining)
      : error ? "!" : "—";

  const tabHasEntries =
    filterAntigravityQuotaTabWindows(quota, activeTab).length > 0 ||
    filterAntigravityQuotaTabCountedBuckets(quota, activeTab).length > 0 ||
    filterAntigravityQuotaTabUnavailableBuckets(quota, activeTab).length > 0 ||
    filterAntigravityQuotaTabInformationalGroups(quota, activeTab).length > 0;

  return (
    <ThreadInfoFloatControl
      label={<span className="codex-quota-mini"
        data-level={pillLevel}
        aria-hidden="true">
        <CodexQuotaMiniBars windows={miniWindows} />
        <span className="codex-quota-mini-value">{pillValue}</span>
      </span>}
      ariaLabel={`${t("antigravityQuota.accountQuota")} · ${status}`}
      hoverTooltip={`Antigravity · ${status}`}
      width={320}
      minHeight={tabHasEntries ? 376 : 176}
      openOn="click"
      align="end"
    >
      {closePanel => (
        <AntigravityQuotaPopoverBody
          accountName={accountName}
          quota={quota}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          loading={loading}
          error={error}
          onRefresh={() => void refresh(true)}
          onDismiss={closePanel}
        />
      )}
    </ThreadInfoFloatControl>
  );
}
