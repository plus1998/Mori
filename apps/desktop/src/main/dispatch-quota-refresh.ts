import type { CursorAccountQuota, CursorAccountQuotaResult } from "../shared/ipc";
import { nextDispatchQuotaResetAt, type DispatchQuotaSnapshot } from "../shared/operator-dispatch-quota";

// Mori writes newer usage snapshots as they arrive. Age alone never invalidates a snapshot.
export function canReuseDispatchQuota(quota: DispatchQuotaSnapshot | undefined, now = Date.now()): boolean {
  if (!quota || !Number.isFinite(quota.fetchedAt) || quota.fetchedAt <= 0 || quota.fetchedAt > now)
    return false;
  if ("rateLimit" in quota && !quota.rateLimit.primaryWindow && !quota.rateLimit.secondaryWindow)
    return false;
  if ("windows" in quota && !quota.windows.length) return false;
  if ("buckets" in quota && !quota.buckets.some((b) => b.kind === "total")) return false;
  const reset = nextDispatchQuotaResetAt(quota);
  return reset === undefined || reset > now;
}

export class CursorQuotaRequests {
  private readonly pending = new Map<string, Promise<CursorAccountQuotaResult>>();

  query(
    account: { id: string; updatedAt: string; quota?: CursorAccountQuota },
    reason: "dispatch" | "manual",
    refresh: () => Promise<CursorAccountQuotaResult>,
  ): Promise<CursorAccountQuotaResult> {
    const key = JSON.stringify([account.id, account.updatedAt]);
    const current = this.pending.get(key);
    if (current) return current;
    if (reason === "dispatch" && account.quota && canReuseDispatchQuota(account.quota)) {
      return Promise.resolve({ ok: true, quota: account.quota });
    }
    const request = refresh().finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }
}
