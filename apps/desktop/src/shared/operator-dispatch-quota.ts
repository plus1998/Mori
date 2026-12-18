import { antigravityQuotaGroups, classifyAcpModelVendor, type AcpModelOption } from "./acp-model-vendor";
import { codexQuotaPeriod, codexQuotaResetAt } from "./codex-quota-window";
import type { AntigravityAccountQuota, CursorAccountQuota } from "./ipc";
import type { OpenAIAccountQuota } from "./openai-account";

export type DispatchQuotaSnapshot = OpenAIAccountQuota | AntigravityAccountQuota | CursorAccountQuota;

/** Only resets after the snapshot can invalidate it, even when that reset is already overdue. */
export function nextDispatchQuotaResetAt(quota: DispatchQuotaSnapshot): number | undefined {
  const times =
    "rateLimit" in quota
      ? [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].map((w) =>
          w ? codexQuotaResetAt(w, quota.fetchedAt) : undefined,
        )
      : "windows" in quota
        ? quota.windows.map((w) => w.resetAt)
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
  resetAt?: number;
  fiveHourResetAt?: number;
  blocked?: string;
}

type Window = { period: string; remaining: number; resetAt: number | undefined };

function summarize(windows: Window[]): DispatchQuota {
  if (!windows.length) throw new Error("未获取到对应模型的额度");
  const result: DispatchQuota = {};
  const hasWeek = windows.some((w) => w.period === "weekly");
  for (const w of windows) {
    const key = w.period === "weekly" ? "weekly" : w.period === "5h" ? "fiveHour" : "other";
    if (!Number.isFinite(w.remaining)) throw new Error("额度数据无效");
    result[key] = Math.min(result[key] ?? 100, w.remaining);
    if (w.resetAt && (!hasWeek || key === "weekly"))
      result.resetAt = Math.min(result.resetAt ?? Infinity, w.resetAt);
    if (key === "fiveHour" && w.resetAt) result.fiveHourResetAt = w.resetAt;
  }
  if (result.weekly !== undefined && result.weekly < 5) result.blocked = "周剩余额度低于 5%";
  else if (result.fiveHour === 0) result.blocked = "5 小时额度已耗尽";
  else if ((result.other ?? 100) <= 0) result.blocked = "额度已耗尽";
  return result;
}

export function codexDispatchQuota(quota: OpenAIAccountQuota): DispatchQuota {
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
  );
  if (!limit.allowed || limit.limitReached) result.blocked = result.blocked ?? "账号已限额";
  return result;
}

export function agyDispatchQuota(quota: AntigravityAccountQuota, model: AcpModelOption): DispatchQuota {
  const group = antigravityQuotaGroups[classifyAcpModelVendor(model)];
  return summarize(
    quota.windows
      .filter((w) => w.group.trim().toLowerCase() === group)
      .map((w) => ({
        period: w.window,
        remaining: w.remainingFraction * 100,
        resetAt: w.resetAt,
      })),
  );
}

export function cursorDispatchQuota(quota: CursorAccountQuota): DispatchQuota {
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
