import { LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { classifyAcpModelVendor, type AcpModelVendor } from "../shared/acp-model-vendor";
import type { AntigravityAccountQuota, AntigravityQuotaChange } from "../shared/ipc";
import { AccountQuotaCard, AccountQuotaWindowBar, CodexQuotaMiniBars } from "./CodexQuotaReminder";
import { ThreadInfoFloatControl } from "./ThreadInfoPanel";

const quotaGroups: Partial<Record<AcpModelVendor, string>> = {
  google: "gemini models",
  anthropic: "claude and gpt models",
  gpt: "claude and gpt models",
};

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

  const group = model ? quotaGroups[classifyAcpModelVendor(model)] : undefined;
  const windows = group ? quota?.windows.filter(window => window.group.trim().toLowerCase() === group) ?? [] : [];
  const remaining = windows.length ? Math.min(...windows.map(window => window.remainingFraction * 100)) : undefined;
  const miniWindows = ["5h", "weekly"].flatMap(period => {
    const periodWindows = windows.filter(window => window.window === period);
    return periodWindows.length ? [{ usedPercent: (1 - Math.min(...periodWindows.map(window => window.remainingFraction))) * 100 }] : [];
  });
  const percent = remaining === undefined ? undefined : Math.round(remaining * 100) / 100;
  const status = error ? t("codexQuota.refreshFailed") : percent === undefined
    ? t(loading ? "settings.openaiAccounts.quotaLoading" : quota
      ? "antigravityQuota.modelQuotaUnavailable" : "settings.openaiAccounts.quotaIdle")
    : t("codexSwitch.remaining", { percent });
  return (
    <ThreadInfoFloatControl
      label={<span className="codex-quota-mini"
        data-level={error ? "error" : remaining === undefined ? "unknown" : remaining <= 10 ? "low" : remaining <= 25 ? "warning" : "normal"}
        aria-hidden="true">
        <CodexQuotaMiniBars windows={miniWindows} />
        <span className="codex-quota-mini-value">{percent === undefined ? (error ? "!" : "—") : `${percent}%`}</span>
      </span>}
      ariaLabel={`${t("antigravityQuota.accountQuota")} · ${status}`}
      hoverTooltip={`Antigravity · ${status}`}
      width={320}
      minHeight={windows.length ? 340 : 140}
      openOn="click"
      align="end"
    >
      {closePanel => (
        <div className="codex-quota-popover">
          <AccountQuotaCard title={t("antigravityQuota.accountQuota")} accountName={accountName ?? "Antigravity"}
            fetchedAt={quota?.fetchedAt} onDismiss={closePanel} billing loading={loading}>
            {windows.map(bucket => (
              <AccountQuotaWindowBar key={bucket.id}
                label={`${bucket.group} · ${bucket.window === "weekly"
                  ? t("settings.openaiAccounts.weeklyQuota")
                  : bucket.window === "5h" ? t("settings.openaiAccounts.windowHours", { count: 5 }) : bucket.name}`}
                remaining={Math.round(bucket.remainingFraction * 10_000) / 100}
                resetAt={bucket.resetAt}
              />
            ))}
            {error ? <p className="codex-quota-reminder-error" role="alert">{error}</p> : !windows.length ? <p>{status}</p> : null}
            <div className="codex-quota-reminder-actions">
              <button type="button" disabled={loading} onClick={() => void refresh(true)}>
                {loading && <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" />}
                {t(loading ? "settings.openaiAccounts.refreshing" : "settings.openaiAccounts.refreshQuota")}
              </button>
            </div>
          </AccountQuotaCard>
        </div>
      )}
    </ThreadInfoFloatControl>
  );
}
