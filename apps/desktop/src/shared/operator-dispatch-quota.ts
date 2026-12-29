import { antigravityQuotaGroups, classifyAcpModelVendor, type AcpModelOption } from "./acp-model-vendor";
import { codexQuotaPeriod, codexQuotaResetAt } from "./codex-quota-window";
import type { AntigravityAccountQuota, GrokAccountQuota } from "./ipc";
import { codexBillingPeriodEndAt } from "./codex-quota-refresh";
import type { OpenAIAccountQuota, OpenAIAccountSubscription } from "./openai-account";

export type DispatchQuotaSnapshot = OpenAIAccountQuota | AntigravityAccountQuota | GrokAccountQuota;

/** Only resets after the snapshot can invalidate it, even when that reset is already overdue. */
export function nextDispatchQuotaResetAt(quota: DispatchQuotaSnapshot): number | undefined {
  const times =
    "rateLimit" in quota
      ? [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].map((w) =>
          w ? codexQuotaResetAt(w, quota.fetchedAt) : undefined,
        )
      : "windows" in quota
        ? [
            ...quota.windows.map((w) => w.resetAt),
            ...(quota.countedBuckets ?? []).map((b) => b.resetAt),
            ...(quota.unavailableBuckets ?? []).map((b) => b.resetAt),
          ]
        : [quota.resetAt];
  const pending = times.filter(
    (at): at is number => at !== undefined && Number.isFinite(at) && at > quota.fetchedAt,
  );
  return pending.length ? Math.min(...pending) : undefined;
}

export interface DispatchQuota {
  weekly?: number;
  fiveHour?: number;
  other?: number;
  /** Absolute message count, never a percentage. */
  remainingCount?: number;
  resetAt?: number;
  fiveHourResetAt?: number;
  /** End of the current billing period, including auto-renewing subscriptions. */
  subscriptionEndsAt?: number;
  blocked?: string;
}

// Compare balances after upcoming billing dates and weekly resets.
function remainingPercent(quota: DispatchQuota): number | undefined {
  const value = Math.min(quota.weekly ?? Infinity, quota.fiveHour ?? Infinity, quota.other ?? Infinity);
  return Number.isFinite(value) ? value : undefined;
}

// Prioritize the final week of each billing period, regardless of renewal.
const CODEX_EXPIRY_PRIORITY_MS = 7 * 24 * 60 * 60 * 1000;

export function prioritySubscriptionEnd(endsAt: number | undefined, now: number): number | undefined {
  return endsAt !== undefined && endsAt > now && endsAt - now <= CODEX_EXPIRY_PRIORITY_MS ? endsAt : undefined;
}

export function compareDispatchQuota(a: DispatchQuota, b: DispatchQuota, now: number): number {
  const leftEnd = prioritySubscriptionEnd(a.subscriptionEndsAt, now) ?? Infinity;
  const rightEnd = prioritySubscriptionEnd(b.subscriptionEndsAt, now) ?? Infinity;
  if (leftEnd !== rightEnd) return leftEnd - rightEnd;
  const reset = (q: DispatchQuota) => (q.resetAt && q.resetAt > now ? q.resetAt : Infinity);
  const leftWeek = a.weekly === undefined ? Infinity : reset(a);
  const rightWeek = b.weekly === undefined ? Infinity : reset(b);
  if (leftWeek !== rightWeek) return leftWeek - rightWeek;
  const left = remainingPercent(a);
  const right = remainingPercent(b);
  if (left !== right) {
    if (left === undefined) return 1;
    if (right === undefined) return -1;
    return right - left;
  }
  if (left === undefined && a.remainingCount !== b.remainingCount)
    return (b.remainingCount ?? -1) - (a.remainingCount ?? -1);
  return Number(a.weekly === undefined) - Number(b.weekly === undefined) || reset(a) - reset(b) || 0;
}

type Window = { period: string; remaining: number; resetAt: number | undefined };

export class DispatchQuotaDataError extends Error {}

export type QuotaPurpose = "recommend" | "continue";

function summarize(windows: Window[], purpose: QuotaPurpose = "recommend"): DispatchQuota {
  if (!windows.length) throw new DispatchQuotaDataError("未获取到对应模型的额度");
  const result: DispatchQuota = {};
  const hasWeek = windows.some((w) => w.period === "weekly");
  for (const w of windows) {
    const key = w.period === "weekly" ? "weekly" : w.period === "5h" ? "fiveHour" : "other";
    if (!Number.isFinite(w.remaining)) throw new DispatchQuotaDataError("额度数据无效");
    result[key] = Math.min(result[key] ?? 100, w.remaining);
    if (w.resetAt && (!hasWeek || key === "weekly"))
      result.resetAt = Math.min(result.resetAt ?? Infinity, w.resetAt);
    if (key === "fiveHour" && w.resetAt) result.fiveHourResetAt = w.resetAt;
  }
  const weeklyFloor = purpose === "continue" ? 2 : 5;
  const fiveHourFloor = purpose === "continue" ? 5 : 10;
  if (result.weekly !== undefined && result.weekly < weeklyFloor) result.blocked = `周剩余额度低于 ${weeklyFloor}%`;
  else if (result.fiveHour !== undefined && result.fiveHour <= 0) result.blocked = "5 小时额度已耗尽";
  else if (result.fiveHour !== undefined && result.fiveHour < fiveHourFloor) result.blocked = `5 小时剩余额度低于 ${fiveHourFloor}%`;
  else if ((result.other ?? 100) <= 0) result.blocked = "额度已耗尽";
  return result;
}

export function codexDispatchQuota(
  quota: OpenAIAccountQuota, subscription?: OpenAIAccountSubscription, purpose: QuotaPurpose = "recommend",
): DispatchQuota {
  const limit = quota.rateLimit;
  const result = summarize(
    [limit.primaryWindow, limit.secondaryWindow].flatMap((w) =>
      w
        ? [
            {
              period:
                codexQuotaPeriod(w.limitWindowSeconds) === "week"
                  ? "weekly"
                  : w.limitWindowSeconds === 18000
                    ? "5h"
                    : "other",
              remaining: Math.max(0, 100 - w.usedPercent),
              resetAt: codexQuotaResetAt(w, quota.fetchedAt),
            },
          ]
        : [],
    ),
    purpose,
  );
  const end = codexBillingPeriodEndAt(subscription);
  if (end !== undefined && end > quota.fetchedAt) result.subscriptionEndsAt = end;
  if (!limit.allowed || limit.limitReached) result.blocked = result.blocked ?? "账号已限额";
  return result;
}

export function agyDispatchQuota(
  quota: AntigravityAccountQuota, model: AcpModelOption, purpose: QuotaPurpose = "recommend",
): DispatchQuota {
  const group = antigravityQuotaGroups[classifyAcpModelVendor(model)];
  return agyGroupDispatchQuota(quota, group, purpose);
}

// Outside an AGY conversation the pool shows every group. Rank by the best usable one.
export function antigravityPoolQuota(
  quota: AntigravityAccountQuota,
  model: AcpModelOption | undefined,
  now: number,
  purpose: QuotaPurpose = "recommend",
) {
  if (model) return agyDispatchQuota(quota, model, purpose);
  const groups = new Set([...quota.windows, ...(quota.countedBuckets ?? [])].map(b => b.group.trim().toLowerCase()));
  return [...groups].map(group => agyGroupDispatchQuota(quota, group, purpose))
    .filter(q => !q.blocked).sort((a, b) => compareDispatchQuota(a, b, now))[0];
}

function agyGroupDispatchQuota(
  quota: AntigravityAccountQuota, group: string | undefined, purpose: QuotaPurpose = "recommend",
): DispatchQuota {
  const matchingWindows = quota.windows.filter((w) => w.group.trim().toLowerCase() === group);
  const matchingCounted = (quota.countedBuckets ?? []).filter((b) => b.group.trim().toLowerCase() === group);
  if (!matchingWindows.length && !matchingCounted.length)
    throw new DispatchQuotaDataError("未获取到对应模型的额度");
  // Never interpret an absolute message count as a percentage.
  const summary: DispatchQuota = matchingWindows.length
    ? summarize(matchingWindows.map((w) => ({
        period: w.window,
        remaining: w.remainingFraction * 100,
        resetAt: w.resetAt,
      })), purpose)
    : {};
  for (const bucket of matchingCounted) {
    summary.remainingCount = Math.min(summary.remainingCount ?? Infinity, bucket.remainingAmount);
    if (bucket.remainingAmount <= 0) summary.blocked ??= "额度已耗尽";
    if (summary.weekly === undefined && bucket.resetAt !== undefined && Number.isFinite(bucket.resetAt))
      summary.resetAt = Math.min(summary.resetAt ?? Infinity, bucket.resetAt);
  }
  return summary;
}

export function grokDispatchQuota(quota: GrokAccountQuota): DispatchQuota {
  return summarize(
    quota.buckets
      .filter((b) => b.kind === "total")
      .map((b) => ({
        period: "plan",
        remaining: Math.max(0, 100 - b.usedPercent),
        resetAt: quota.resetAt,
      })),
  );
}
