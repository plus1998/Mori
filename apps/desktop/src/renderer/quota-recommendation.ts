import {
  compareDispatchQuota,
  DispatchQuotaDataError,
  type DispatchQuota,
  type QuotaPurpose,
} from "../shared/operator-dispatch-quota";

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
