import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import { QuotaRefreshedAt } from "./QuotaRefreshedAt";
import { isSharedCodexAccountId } from "../shared/codex-account-sharing";
import { CodexResetCreditExpiry } from "./CodexResetCreditExpiry";
import { hasUnrefreshedCodexQuotaReset } from "../shared/codex-quota-refresh";
import { LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ThreadSummary } from "../shared/ipc";
import type { AppLocale } from "../shared/locale";
import type { OpenAIAccountQuotaWindow } from "../shared/openai-account";
import {
  CodexQuotaMonitor,
  type CodexQuotaReminderSnapshot,
  codexQuotaDisplayWindow,
  codexQuotaReminderKey,
  formatCodexSubscriptionText,
  isCodexAuthConversation,
  lowCodexQuotaWindows,
} from "./codex-quota-reminder";
import { ThreadInfoFloatControl } from "./ThreadInfoPanel";
import "./CodexQuotaReminder.css";

type QuotaReminderBridge = Pick<
  NonNullable<Window["eco"]>,
  | "openAIAccountsList"
  | "openAIAccountsQueryQuota"
  | "openAIAccountsRefreshMetadata"
  | "openAIAccountsResetQuota"
  | "onOpenAIAccountsChanged"
>;

function quotaWindows(snapshot?: CodexQuotaReminderSnapshot): OpenAIAccountQuotaWindow[] {
  if (!snapshot) return [];
  return [snapshot.quota.rateLimit.primaryWindow, snapshot.quota.rateLimit.secondaryWindow].filter(
    (window): window is OpenAIAccountQuotaWindow =>
      window !== null &&
      Number.isFinite(window.usedPercent) &&
      window.usedPercent >= 0 &&
      window.usedPercent <= 100,
  );
}

function quotaLevel(remaining: number): "normal" | "warning" | "low" {
  return remaining <= 10 ? "low" : remaining <= 25 ? "warning" : "normal";
}

export function CodexQuotaMiniBars({ windows }: { windows: readonly Pick<OpenAIAccountQuotaWindow, "usedPercent">[] }) {
  return (
    <span className="codex-quota-mini-bars">
      {(windows.length ? windows : [null]).map((window, index) => {
        const remaining = window ? Math.round((100 - window.usedPercent) * 10) / 10 : undefined;
        return (
          <span
            className="codex-quota-mini-track"
            key={index}
            data-level={remaining === undefined ? "unknown" : quotaLevel(remaining)}
            data-empty={remaining === 0 || undefined}
          >
            {remaining !== undefined ? <span style={{ width: `${remaining}%` }} /> : null}
          </span>
        );
      })}
    </span>
  );
}

export function AccountQuotaWindowBar({ label, remaining, resetAt }: {
  label: string;
  remaining: number;
  resetAt?: number | undefined;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="codex-quota-reminder-window" data-level={quotaLevel(remaining)}>
      <div className="codex-quota-reminder-window-label">
        <span>{label}</span>
        <span>{t("codexSwitch.remaining", { percent: remaining })}</span>
      </div>
      <div className="codex-quota-reminder-track" role="progressbar" aria-label={label}
        aria-valuenow={remaining} aria-valuemin={0} aria-valuemax={100} data-empty={remaining === 0 || undefined}>
        <span style={{ width: `${remaining}%` }} />
      </div>
      {resetAt ? <p>{t("codexQuota.resetsAt", {
        time: new Date(resetAt).toLocaleString(i18n.language, {
          month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
        }),
      })}</p> : null}
    </div>
  );
}

export function AccountQuotaCard({ title, ariaLabel = title, accountName, accountMeta, fetchedAt, onDismiss, billing, loading, children }: {
  title: string;
  ariaLabel?: string;
  accountName?: string;
  accountMeta?: string | undefined;
  fetchedAt?: number | undefined;
  onDismiss?: (() => void) | undefined;
  billing?: boolean;
  loading?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section className={`codex-quota-reminder${billing ? " codex-quota-billing" : ""}`} aria-label={ariaLabel} aria-busy={loading}>
      <div className="codex-quota-reminder-heading">
        <strong>{title}</strong>
        {onDismiss && <button type="button" aria-label={t("common.close")} onClick={onDismiss}><X size={14} /></button>}
      </div>
      {accountName && <div className={`codex-quota-reminder-account${accountMeta ? " has-meta" : ""}`} title={accountName}>
        {t("codexQuota.currentAccount", { name: accountName })}
      </div>}
      {accountMeta && <div className="codex-quota-reminder-subscription" title={accountMeta}>
        {accountMeta}
      </div>}
      {children}
      {fetchedAt !== undefined && <footer className="codex-quota-reminder-footer"><QuotaRefreshedAt fetchedAt={fetchedAt} /></footer>}
    </section>
  );
}

export function CodexQuotaReminderCard({
  snapshot,
  error,
  busy = false,
  refreshing = false,
  onChangeModel,
  onReset,
  onDismiss,
  onRefresh,
  onRefreshResetCredits,
  refreshingResetCredits = false,
  resetCreditsError,
  variant = "reminder",
}: {
  snapshot: CodexQuotaReminderSnapshot;
  error?: string | undefined;
  busy?: boolean;
  refreshing?: boolean;
  onReset: () => void;
  onDismiss?: () => void;
  onRefresh?: () => void;
  onRefreshResetCredits?: () => void;
  refreshingResetCredits?: boolean;
  resetCreditsError?: string | undefined;
} & (
  | { variant?: "reminder"; onChangeModel: () => void }
  | { variant: "billing"; onChangeModel?: never }
)) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? i18n.language) as AppLocale;
  const windows = variant === "reminder" ? lowCodexQuotaWindows(snapshot.quota) : quotaWindows(snapshot);
  // The reminder variant is driven by `lowCodexQuotaWindows`; when nothing is low it renders
  // nothing at all, which is what keeps the sidebar card hidden above 10% headroom.
  if (windows.length === 0 && variant === "reminder") return null;
  const percent = windows[0] ? Math.round((100 - windows[0].usedPercent) * 10) / 10 : 0;
  const showsAccountQuota = variant === "billing";
  const subscriptionText = showsAccountQuota ? formatCodexSubscriptionText(snapshot.subscription, t, locale) : undefined;
  const shared = isSharedCodexAccountId(snapshot.accountId);
  const resetCredits = snapshot.resetCredits;
  const availableCount = resetCredits?.availableCount;
  return (
    <AccountQuotaCard title={t(showsAccountQuota ? "codexQuota.accountQuota" : "codexQuota.remaining", { percent })}
      ariaLabel={t(showsAccountQuota ? "codexQuota.accountQuota" : "codexQuota.label")}
      accountName={snapshot.accountName} accountMeta={subscriptionText} fetchedAt={snapshot.quota.fetchedAt} onDismiss={onDismiss} billing={showsAccountQuota}>
      {windows.length === 0 ? <p>{t("settings.openaiAccounts.quotaIdle")}</p> : null}
      {windows.map((window, index) => {
        const remaining = Math.round((100 - window.usedPercent) * 10) / 10;
        const hours = window.limitWindowSeconds / 3600;
        const label =
          hours >= 24 && hours % 24 === 0
            ? t("codexSwitch.days", { count: hours / 24 })
            : t("codexSwitch.hours", { count: hours });
        const resetAt =
          window.resetAt > 0
            ? window.resetAt * 1000
            : window.resetAfterSeconds > 0
              ? snapshot.quota.fetchedAt + window.resetAfterSeconds * 1000
              : undefined;
        return <AccountQuotaWindowBar key={index} label={label} remaining={remaining} resetAt={resetAt} />;
      })}
      {hasUnrefreshedCodexQuotaReset(snapshot.quota) ? <p>{t("settings.openaiAccounts.quotaResetDue")}</p> : null}
      {error ? (
        <p className="codex-quota-reminder-error" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      ) : null}
      {!shared && availableCount !== undefined ? (
        <p className="codex-quota-reset-count">
          {t(availableCount > 0 ? "codexQuota.resetCount" : "codexQuota.noCredit", { count: availableCount })}
        </p>
      ) : null}
      {resetCredits ? <CodexResetCreditExpiry {...resetCredits} /> : null}
      {resetCreditsError ? <p className="codex-quota-reminder-error" role="alert"><UserFacingErrorText error={resetCreditsError} /></p> : null}
      <div className="codex-quota-reminder-actions">
        {onRefresh ? (
          <button type="button" onClick={onRefresh} disabled={busy || refreshing} aria-busy={refreshing}>
            {refreshing ? <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" /> : null}
            {t(refreshing ? "settings.openaiAccounts.refreshing" : "settings.openaiAccounts.refreshQuota")}
          </button>
        ) : null}
        {variant === "reminder" ? (
          <button type="button" onClick={onChangeModel} disabled={busy || refreshing}
            title={t("codexQuota.changeModelHint")}>
            {t("codexQuota.changeModel")}
          </button>
        ) : null}
        {!shared && onRefreshResetCredits ? (
          <button type="button" onClick={onRefreshResetCredits} disabled={busy || refreshingResetCredits} aria-busy={refreshingResetCredits}>
            {refreshingResetCredits ? <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" /> : null}
            {t("settings.openaiAccounts.refreshResetCredits")}
          </button>
        ) : null}
        {shared ? <span>{t("codexShare.resetOnHost")}</span> : <button
          type="button"
          onClick={onReset}
          disabled={busy || refreshing || refreshingResetCredits || !availableCount}
          aria-busy={busy}
          title={t(availableCount === undefined ? "settings.openaiAccounts.refreshResetCredits"
            : availableCount > 0 ? "codexQuota.resetCount" : "codexQuota.noCredit", { count: availableCount })}
        >
          {busy ? <LoaderCircle size={12} className="mcp-spin" /> : null}
          {t("codexQuota.useReset")}
        </button>}
      </div>
    </AccountQuotaCard>
  );
}

/**
 * reminder: 侧边栏提醒，仅当当前会话使用 Codex 账号且某个窗口剩余不足 10% 时出现。
 * composer: 输入框上的迷你额度入口与独立弹层。
 */
export function CodexQuotaReminder(props: {
  threads: readonly ThreadSummary[];
  accountId?: string | undefined;
  eco?: QuotaReminderBridge | undefined;
  /** The conversation on screen; the sidebar reminder only shows while it uses the Codex account. */
  activeThreadId?: string | undefined;
} & (
  | { variant?: "reminder"; onChangeModel: () => void }
  | { variant: "composer"; onChangeModel?: never }
)) {
  const {
    threads,
    eco = window.eco,
    variant = "reminder",
    activeThreadId,
    accountId,
  } = props;
  const { t } = useTranslation();
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const activeThreadIdRef = useRef(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const monitor = useRef<CodexQuotaMonitor | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<CodexQuotaReminderSnapshot>();
  const snapshotRef = useRef<CodexQuotaReminderSnapshot | undefined>(undefined);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(Boolean(eco));
  const [resetting, setResetting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [resetCreditsQuery, setResetCreditsQuery] = useState<{ accountId: string; pending: boolean; error?: string }>();
  const [dismissed, setDismissed] = useState<string>();
  const resetAttempt = useRef<{ accountId: string; key: string } | undefined>(undefined);
  const resettingRef = useRef(false);
  const refreshingRef = useRef(false);
  const recentlyUsed =
    variant === "composer" || isCodexAuthConversation(threads, activeThreadId);
  const acceptSnapshot = useCallback((next: CodexQuotaReminderSnapshot | undefined) => {
    snapshotRef.current = next;
    setSnapshot(next);
    setError(undefined);
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!eco) return;
    const instance = new CodexQuotaMonitor(eco, {
      // Composer visibility is gated by its selected provider, including a fresh draft.
      enabled: () => variant === "composer" ||
        isCodexAuthConversation(threadsRef.current, activeThreadIdRef.current),
      accountId: () => accountIdRef.current,
      onChange: acceptSnapshot,
      onError: (message) => {
        setError(message);
        setLoading(false);
      },
    });
    monitor.current = instance;
    const unsubscribe = eco.onOpenAIAccountsChanged(() => void instance.accountsChanged());
    const onVisibility = () => { if (!document.hidden) void instance.refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      instance.dispose();
      unsubscribe();
      monitor.current = undefined;
    };
  }, [acceptSnapshot, eco, variant]);
  useEffect(() => {
    monitor.current?.invalidate();
  }, [accountId, recentlyUsed, eco, variant]);

  async function reset() {
    if (!snapshot || !eco || resettingRef.current || refreshingRef.current) return;
    const { accountId } = snapshot;
    if (!resetAttempt.current || resetAttempt.current.accountId !== accountId) {
      resetAttempt.current = { accountId, key: crypto.randomUUID() };
    }
    resettingRef.current = true;
    setResetting(true);
    setError(undefined);
    try {
      const result = await eco.openAIAccountsResetQuota(accountId, resetAttempt.current.key);
      resetAttempt.current = undefined;
      await monitor.current?.refresh();
      if (
        snapshotRef.current?.accountId === accountId &&
        (result.outcome === "noCredit" || result.outcome === "nothingToReset")
      ) {
        setError(t(result.outcome === "noCredit" ? "codexQuota.noCredit" : "codexQuota.nothingToReset"));
      }
    } catch (error) {
      // Keep the logical attempt's key after an uncertain network response.
      if (snapshotRef.current?.accountId === accountId)
        setError(error instanceof Error ? error.message : String(error));
    } finally {
      resettingRef.current = false;
      setResetting(false);
    }
  }
  async function refreshQuota(mode: true | "view" = true) {
    if (!monitor.current || refreshingRef.current || resettingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await monitor.current.refresh(mode);
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }
  async function refreshResetCredits() {
    if (!snapshot || !eco || resetCreditsQuery?.pending || resettingRef.current) return;
    const { accountId } = snapshot;
    setResetCreditsQuery({ accountId, pending: true });
    try {
      await eco.openAIAccountsRefreshMetadata(accountId, "resetCredits");
      await monitor.current?.refresh();
      setResetCreditsQuery(undefined);
    } catch (error) {
      setResetCreditsQuery({ accountId, pending: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const currentResetCreditsQuery = resetCreditsQuery?.accountId === snapshot?.accountId ? resetCreditsQuery : undefined;
  const reminderKey = snapshot ? codexQuotaReminderKey(snapshot) : undefined;

  if (props.variant === "composer") {
    if (!recentlyUsed) return null;
    const windows = quotaWindows(snapshot);
    const displayWindow = codexQuotaDisplayWindow(windows);
    const remaining = displayWindow
      ? Math.round((100 - displayWindow.usedPercent) * 10) / 10
      : undefined;
    const statusText = error
      ? t("codexQuota.refreshFailed")
      : remaining !== undefined
        ? t("codexSwitch.remaining", { percent: remaining })
        : t(loading ? "settings.openaiAccounts.quotaLoading" : "settings.openaiAccounts.quotaIdle");
    return (
      <ThreadInfoFloatControl
        label={
          <span
            className="codex-quota-mini"
            data-level={error ? "error" : remaining === undefined ? "unknown" : quotaLevel(remaining)}
            aria-hidden="true"
          >
            <CodexQuotaMiniBars windows={windows} />
            <span className="codex-quota-mini-value">
              {error ? "!" : remaining === undefined ? "—" : `${remaining}%`}
            </span>
          </span>
        }
        ariaLabel={`${t("codexQuota.accountQuota")} · ${statusText}`}
        hoverTooltip={`Codex · ${statusText}`}
        resetKey={activeThreadId ?? threads[0]?.id}
        width={320}
        minHeight={snapshot ? 280 : 140}
        openOn="click"
        onOpen={() => void refreshQuota("view")}
        align="end"
      >
        {(closePanel) => (
          <div className="codex-quota-popover">
            {snapshot ? (
              <CodexQuotaReminderCard
                snapshot={snapshot}
                error={error}
                busy={resetting}
                refreshing={refreshing}
                variant="billing"
                onReset={() => void reset()}
                onRefresh={() => void refreshQuota()}
                onRefreshResetCredits={() => void refreshResetCredits()}
                refreshingResetCredits={currentResetCreditsQuery?.pending ?? false}
                resetCreditsError={currentResetCreditsQuery?.error}
                onDismiss={closePanel}
              />
            ) : (
              <section className="codex-quota-reminder codex-quota-billing" aria-busy={loading}>
                <div className="codex-quota-reminder-heading">
                  <strong>{t("codexQuota.accountQuota")}</strong>
                  <button type="button" aria-label={t("common.close")} onClick={closePanel}>
                    <X size={14} />
                  </button>
                </div>
                {error ? (
                  <div className="codex-quota-refresh-error" role="alert">
                    <span>
                      {t("codexQuota.refreshFailed")}：<UserFacingErrorText error={error} />
                    </span>
                    <button type="button" onClick={() => void refreshQuota()} disabled={refreshing} aria-busy={refreshing}>
                      {refreshing ? <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" /> : null}
                      {t(refreshing ? "settings.openaiAccounts.refreshing" : "common.retry")}
                    </button>
                  </div>
                ) : (
                  <>
                    <p>{statusText}</p>
                    <button type="button" onClick={() => void refreshQuota()} disabled={loading || refreshing} aria-busy={loading || refreshing}>
                      {refreshing ? <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" /> : null}
                      {t(refreshing ? "settings.openaiAccounts.refreshing" : "settings.openaiAccounts.refreshQuota")}
                    </button>
                  </>
                )}
              </section>
            )}
          </div>
        )}
      </ThreadInfoFloatControl>
    );
  }
  if (!snapshot || reminderKey === undefined || dismissed === reminderKey) {
    return error && recentlyUsed ? (
      <div className="codex-quota-refresh-error" role="status">
        <span>{t("codexQuota.refreshFailed")}</span>
        <button type="button" title={error ? formatUserFacingError(error) : undefined} onClick={() => void refreshQuota()} disabled={refreshing} aria-busy={refreshing}>
          {refreshing ? <LoaderCircle size={12} className="mcp-spin" aria-hidden="true" /> : null}
          {t(refreshing ? "settings.openaiAccounts.refreshing" : "common.retry")}
        </button>
      </div>
    ) : null;
  }
  return (
    <CodexQuotaReminderCard
      snapshot={snapshot}
      error={error}
      busy={resetting}
      refreshing={refreshing}
      onChangeModel={props.onChangeModel}
      onReset={() => void reset()}
      onRefresh={() => void refreshQuota()}
      onRefreshResetCredits={() => void refreshResetCredits()}
      refreshingResetCredits={currentResetCreditsQuery?.pending ?? false}
      resetCreditsError={currentResetCreditsQuery?.error}
      onDismiss={() => setDismissed(reminderKey)}
    />
  );
}
