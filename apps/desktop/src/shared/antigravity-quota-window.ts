const WINDOW_ORDER: Record<string, number> = {
  "5h": 0,
  daily: 1,
  weekly: 2,
};

function antigravityQuotaWindowRank(window: string): number {
  return WINDOW_ORDER[window.trim().toLowerCase()] ?? 3;
}

/**
 * Orders Antigravity quota buckets so 5-hour windows appear above weekly
 * windows within each model group while preserving group order and the
 * original relative order of equal-rank buckets.
 */
export function sortAntigravityQuotaBuckets<T extends { group: string; window: string }>(
  buckets: readonly T[],
): T[] {
  if (buckets.length <= 1) return [...buckets];
  const groupOrder = new Map<string, number>();
  const indexed = buckets.map((bucket, index) => {
    const groupKey = bucket.group.trim().toLowerCase();
    let groupRank = groupOrder.get(groupKey);
    if (groupRank === undefined) {
      groupRank = groupOrder.size;
      groupOrder.set(groupKey, groupRank);
    }
    return {
      bucket,
      index,
      groupRank,
      windowRank: antigravityQuotaWindowRank(bucket.window),
    };
  });
  indexed.sort(
    (left, right) =>
      left.groupRank - right.groupRank ||
      left.windowRank - right.windowRank ||
      left.index - right.index,
  );
  return indexed.map((entry) => entry.bucket);
}
