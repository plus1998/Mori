import { formatUserFacingError } from "./user-facing-error";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { antigravityQuotaGroups } from "../shared/acp-model-vendor";
import { sortAntigravityQuotaBuckets } from "../shared/antigravity-quota-window";
import type { AntigravityAccountQuota } from "../shared/ipc";
import type { OpenAIAccountQuota } from "../shared/openai-account";
import { codexQuotaPeriod, codexQuotaResetAt } from "./codex-quota-reminder";

/**
 * One quota window as shown inside a model-picker account card.
 * `remaining` is a 0–100 percentage; counted / unavailable buckets carry
 * `valueText` instead of a progress bar.
 */
export interface PickerQuotaEntry {
  key: string;
  label: string;
  remaining?: number | undefined;
  valueText?: string | undefined;
  resetAt?: number | undefined;
}

function formatPickerQuotaReset(
  t: TFunction,
  locale: string,
  resetAt: number | undefined,
  now: number,
): string {
  if (resetAt === undefined) return t("settings.openaiAccounts.quotaResetUnknown");
  if (resetAt <= now) return t("settings.openaiAccounts.quotaResetDueShort");
  return t("settings.openaiAccounts.quotaResetAtShort", {
    time: new Date(resetAt).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  });
}

/** Codex (ChatGPT Login) primary + secondary windows, as in the screenshot. */
export function codexPickerQuotaEntries(quota: OpenAIAccountQuota, t: TFunction): PickerQuotaEntry[] {
  return [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow]
    .filter((window): window is NonNullable<typeof window> => window !== null)
    .map((window, index) => {
      const period = codexQuotaPeriod(window.limitWindowSeconds);
      const label =
        period === "month"
          ? t("settings.openaiAccounts.monthlyQuota")
          : period === "week"
            ? t("settings.openaiAccounts.weeklyQuota")
            : window.limitWindowSeconds > 0
              ? t("settings.openaiAccounts.windowHours", { count: window.limitWindowSeconds / 3_600 })
              : t("settings.openaiAccounts.quotaWindow");
      return {
        key: `codex:${index}`,
        label,
        remaining: Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent))),
        resetAt: codexQuotaResetAt(window, quota.fetchedAt),
      };
    });
}

function antigravityPeriodLabel(t: TFunction, bucket: { window: string; name: string }): string {
  const window = bucket.window.trim().toLowerCase();
  if (window === "weekly") return t("settings.openaiAccounts.weeklyQuota");
  if (window === "5h") return t("settings.openaiAccounts.windowHours", { count: 5 });
  if (window === "daily") return t("settings.openaiAccounts.windowHours", { count: 24 });
  return bucket.name;
}

function inQuotaGroup(bucket: { group: string }, group: string | undefined): boolean {
  return group === undefined || bucket.group.trim().toLowerCase() === group.trim().toLowerCase();
}

/**
 * Antigravity windows for the vendor currently shown in the picker
 * (`antigravityQuotaGroups[activeVendor]`), falling back to every group when
 * the vendor has no quota group. Fraction windows get progress bars;
 * counted / unavailable buckets render as text rows.
 */
export function antigravityPickerQuotaEntries(
  quota: AntigravityAccountQuota,
  group: string | undefined,
  t: TFunction,
): PickerQuotaEntry[] {
  const windows = sortAntigravityQuotaBuckets(quota.windows.filter((bucket) => inQuotaGroup(bucket, group)));
  const counted = sortAntigravityQuotaBuckets(
    (quota.countedBuckets ?? []).filter((bucket) => inQuotaGroup(bucket, group)),
  );
  const unavailable = sortAntigravityQuotaBuckets(
    (quota.unavailableBuckets ?? []).filter((bucket) => inQuotaGroup(bucket, group)),
  );
  const groups = new Set([...windows, ...counted, ...unavailable].map((bucket) => bucket.group));
  const prefixGroup = groups.size > 1;
  const label = (bucket: { group: string; window: string; name: string }) =>
    prefixGroup
      ? `${bucket.group} · ${antigravityPeriodLabel(t, bucket)}`
      : antigravityPeriodLabel(t, bucket);
  return [
    ...windows.map((bucket) => ({
      key: bucket.id,
      label: label(bucket),
      remaining: Math.round(Math.max(0, Math.min(100, bucket.remainingFraction * 100))),
      ...(bucket.resetAt !== undefined ? { resetAt: bucket.resetAt } : {}),
    })),
    ...counted.map((bucket) => ({
      key: bucket.id,
      label: label(bucket),
      valueText: t("antigravityQuota.countedRemaining", { count: bucket.remainingAmount }),
      ...(bucket.resetAt !== undefined ? { resetAt: bucket.resetAt } : {}),
    })),
    ...unavailable.map((bucket) => ({
      key: bucket.id,
      label: label(bucket),
      valueText: t("antigravityQuota.bucketUnavailable"),
      ...(bucket.resetAt !== undefined ? { resetAt: bucket.resetAt } : {}),
    })),
  ];
}

export function antigravityQuotaGroupForVendor(vendor: string): string | undefined {
  return antigravityQuotaGroups[vendor as keyof typeof antigravityQuotaGroups];
}

/**
 * Shared quota block for model-picker account cards (Codex Login and
 * Antigravity). Renders the same heading / progress bar / reset line as the
 * Codex picker; callers adapt their quota shape with the helpers above.
 */
export function ModelPickerAccountQuota({
  entries,
  error,
  now = Date.now(),
}: {
  entries: readonly PickerQuotaEntry[];
  error?: string | undefined;
  now?: number;
}) {
  const { t, i18n } = useTranslation();
  return (
    <span className="composer-main-model-picker-account-quota" title={error ? formatUserFacingError(error, { translate: t }) : undefined}>
      {error ? (
        <span className="composer-main-model-picker-quota-error">{t("codexQuota.refreshFailed")}</span>
      ) : null}
      {entries.length
        ? entries.map((entry) => {
            const remainingText =
              entry.remaining !== undefined
                ? t("codexSwitch.remaining", { percent: entry.remaining })
                : undefined;
            return (
              <span className="composer-main-model-picker-quota-window" key={entry.key}>
                <span className="composer-main-model-picker-quota-heading">
                  <span>{entry.label}</span>
                  <span>{entry.remaining !== undefined ? `${entry.remaining}%` : entry.valueText}</span>
                </span>
                {entry.remaining !== undefined ? (
                  <span
                    className={`composer-main-model-picker-quota-track${entry.remaining <= 10 ? " is-limited" : entry.remaining <= 20 ? " is-low" : ""}`}
                    role="meter"
                    aria-label={entry.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={entry.remaining}
                    aria-valuetext={remainingText}
                  >
                    <span style={{ width: `${entry.remaining}%` }} />
                  </span>
                ) : null}
                <span className="composer-main-model-picker-quota-reset">
                  {formatPickerQuotaReset(t, i18n.language, entry.resetAt, now)}
                </span>
              </span>
            );
          })
        : !error
          ? t("settings.openaiAccounts.quotaIdle")
          : null}
    </span>
  );
}
