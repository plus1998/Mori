import type { OpenAIAccountImageQuota, OpenAIAccountQuota, OpenAIAccountSubscription } from "./openai-account";

export function codexBillingPeriodEndAt(subscription?: OpenAIAccountSubscription): number | undefined {
  if (subscription?.status !== "available") return undefined;
  const end = Date.parse(subscription.activeUntil);
  return Number.isFinite(end) ? end : undefined;
}

/** Only a confirmed non-renewal invalidates the quota snapshot at the billing boundary. */
export function codexSubscriptionEndAt(subscription?: OpenAIAccountSubscription): number | undefined {
  if (subscription?.status !== "available" || subscription.willRenew !== false) return undefined;
  return codexBillingPeriodEndAt(subscription);
}

export function codexQuotaPredatesSubscriptionEnd(
  quota: OpenAIAccountQuota, subscription: OpenAIAccountSubscription | undefined, now: number,
): boolean {
  const end = codexSubscriptionEndAt(subscription);
  return end !== undefined && quota.fetchedAt < end && end <= now;
}

/** Freshness/cooldown for quota reads triggered by opening an account view. */
export const CODEX_QUOTA_REFRESH_MS = 60_000;

export function nextImageQuotaResetCheckAt(quota?: OpenAIAccountImageQuota): number | undefined {
  if (quota?.status !== "available" || !quota.resetAt) return undefined;
  const resetAt = Date.parse(quota.resetAt);
  return Number.isFinite(resetAt) && resetAt > quota.fetchedAt ? resetAt : undefined;
}

/** A snapshot read after a window's reset already covers that reset. */
export function hasUnrefreshedCodexQuotaReset(quota: OpenAIAccountQuota, now = Date.now()): boolean {
  return [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].some((window) => {
    if (!window || !Number.isFinite(window.resetAt) || window.resetAt <= 0) return false;
    const resetAt = window.resetAt * 1_000;
    return quota.fetchedAt < resetAt && resetAt <= now;
  });
}
