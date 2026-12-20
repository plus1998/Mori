import {
  compareDispatchQuota,
  DispatchQuotaDataError,
  type DispatchQuota,
} from "../shared/operator-dispatch-quota";

export function rankPoolAccounts<T extends { id: string }>(
  ids: readonly string[],
  accounts: ReadonlyMap<string, T>,
  summarize: (account: T) => DispatchQuota | undefined,
  now: number,
) {
  const rows = ids.flatMap(id => {
    const account = accounts.get(id);
    if (!account) return [];
    let quota: DispatchQuota | undefined;
    try {
      quota = summarize(account);
    } catch (error) {
      // Missing model groups and invalid snapshots cannot participate in dispatch.
      if (!(error instanceof DispatchQuotaDataError)) throw error;
    }
    return [{ account, quota: quota?.blocked ? undefined : quota }];
  });
  rows.sort((a, b) => a.quota && b.quota
    ? compareDispatchQuota(a.quota, b.quota, now)
    : Number(!a.quota) - Number(!b.quota));
  return {
    accounts: rows.map(row => row.account),
    recommended: rows[0]?.quota ? rows[0].account : undefined,
  };
}
