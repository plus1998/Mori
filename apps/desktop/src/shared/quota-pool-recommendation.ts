import {
  compareDispatchQuota,
  DispatchQuotaDataError,
  type DispatchQuota,
  type QuotaPurpose,
} from "./operator-dispatch-quota";

export function rankPoolAccounts<T extends { id: string }>(
  ids: readonly string[],
  accounts: ReadonlyMap<string, T>,
  summarize: (account: T, purpose: QuotaPurpose) => DispatchQuota | undefined,
  now: number,
  continuingId?: string,
) {
  const read = (account: T, purpose: QuotaPurpose) => {
    try {
      return summarize(account, purpose);
    } catch (error) {
      if (!(error instanceof DispatchQuotaDataError)) throw error;
      return undefined;
    }
  };
  const rows = ids.flatMap(id => {
    const account = accounts.get(id);
    if (!account) return [];
    const quota = read(account, "recommend");
    return [{ account, quota: quota?.blocked ? undefined : quota }];
  });
  // Check the continuation threshold even for accounts outside the watched pool.
  // Missing telemetry alone is not a reason to switch.
  const current = continuingId ? accounts.get(continuingId) : undefined;
  const keepCurrent = current && !read(current, "continue")?.blocked;
  rows.sort((a, b) => a.quota && b.quota
    ? compareDispatchQuota(a.quota, b.quota, now)
    : Number(!a.quota) - Number(!b.quota));
  return {
    accounts: rows.map(row => row.account),
    recommended: !keepCurrent && rows[0]?.quota ? rows[0].account : undefined,
  };
}

import type { OpenAIAccount } from "./openai-account";
import { canUseOpenAIAccountCredentials } from "./openai-account";
import type { AntigravityAccountView, AntigravityAccountQuota, GrokApiKeyView, GrokAccountQuotaResult } from "./ipc";
import { codexQuotaPredatesSubscriptionEnd } from "./codex-quota-refresh";
import { codexQuotaResetAt } from "./codex-quota-window";
import type { AcpModelOption } from "./acp-model-vendor";
import { codexDispatchQuota, agyDispatchQuota, antigravityPoolQuota, grokDispatchQuota } from "./operator-dispatch-quota";
import { canSwitchCodexAccount, canSwitchAntigravityAccount, canSwitchGrokAccount, antigravityQuotaResetIsDue, grokQuotaResetIsDue } from "./quota-pool-policy";

export function canRefreshCodexQuota(account: OpenAIAccount): boolean {
  return canUseOpenAIAccountCredentials(account) && account.sharedSource?.online !== false;
}

export function codexQuotaResetIsDue(account: OpenAIAccount, now: number): boolean {
  const quota = account.quota;
  if (!quota) return false;
  if (codexQuotaPredatesSubscriptionEnd(quota, account.subscription, now)) return true;
  return [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].some((window) => {
    if (!window) return false;
    const resetAt = codexQuotaResetAt(window, quota.fetchedAt);
    return resetAt !== undefined && resetAt <= now && quota.fetchedAt < resetAt;
  });
}

/** Known failure or stale snapshots are not a recommendation. Missing telemetry does
 * not by itself cause an existing account to switch (rankPoolAccounts continuation). */
export function summarizeCodexPoolAccount(account: OpenAIAccount, purpose: QuotaPurpose, now: number): DispatchQuota | undefined {
  if (!canSwitchCodexAccount(account) || !canRefreshCodexQuota(account)) return { blocked: "accountUnavailable" };
  if (!account.quota || account.quotaRefresh?.error || codexQuotaResetIsDue(account, now)) return;
  return codexDispatchQuota(account.quota, account.subscription, purpose);
}

export function summarizeAntigravityPoolAccount(
  account: AntigravityAccountView, purpose: QuotaPurpose, now: number, model?: AcpModelOption,
  state?: { quota?: AntigravityAccountQuota | undefined; error?: string | undefined },
): DispatchQuota | undefined {
  if (!canSwitchAntigravityAccount(account)) return { blocked: "accountUnavailable" };
  const quota = state?.quota ?? account.quota;
  if (state?.error || !quota || antigravityQuotaResetIsDue(quota, now)) return;
  return model ? agyDispatchQuota(quota, model, purpose) : antigravityPoolQuota(quota, undefined, now, purpose);
}

export function summarizeGrokPoolAccount(
  account: GrokApiKeyView, now: number, result?: GrokAccountQuotaResult,
): DispatchQuota | undefined {
  if (!canSwitchGrokAccount(account)) return { blocked: "accountUnavailable" };
  if (!result?.ok || grokQuotaResetIsDue(result.quota, now)) return;
  return grokDispatchQuota(result.quota);
}
