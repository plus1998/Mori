import { expect, test } from "bun:test";
import { canReuseDispatchQuota, GrokQuotaRequests } from "../src/main/dispatch-quota-refresh";
import type { AntigravityAccountQuota, GrokAccountQuota } from "../src/shared/ipc";

const start = 1_800_000_000_000;
function agy(weekly: number, resetAt?: number): AntigravityAccountQuota {
  return {
    fetchedAt: start,
    windows: [
      { id: "one", group: "Gemini Models", name: "Weekly", window: "weekly", remainingFraction: weekly },
      {
        id: "two",
        group: "Gemini Models",
        name: "Short",
        window: "5h",
        remainingFraction: 0.02,
        ...(resetAt ? { resetAt } : {}),
      },
    ],
  };
}

test("Antigravity keeps even low balances across days and expires only when a reset is due", () => {
  expect(canReuseDispatchQuota(agy(0.1), start + 299_999)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.1), start + 300_000)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.0999), start + 59_999)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.0999), start + 60_000)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.01), start + 3 * 86_400_000)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.7, start + 501), start + 500)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.7, start + 501), start + 501)).toBe(false);
  expect(canReuseDispatchQuota(agy(0.7, start - 100), start + 501)).toBe(true);
  expect(canReuseDispatchQuota(agy(0.8), start - 1)).toBe(false);
  expect(canReuseDispatchQuota(undefined, start)).toBe(false);
  expect(canReuseDispatchQuota({ fetchedAt: start, windows: [] }, start)).toBe(false);
});

const grokQuota = (fetchedAt: number): GrokAccountQuota => ({
  fetchedAt,
  planType: "test",
  buckets: [{ kind: "total", usedPercent: 99 }],
});

test("Grok cache survives until the plan reset", () => {
  expect(canReuseDispatchQuota(grokQuota(start), start + 299_999)).toBe(true);
  expect(canReuseDispatchQuota(grokQuota(start), start + 86_400_000)).toBe(true);
  expect(canReuseDispatchQuota({ ...grokQuota(start), resetAt: start + 1 }, start + 1)).toBe(false);
});

test("Grok reuses panel data, manual forces, simultaneous callers share the refresh per account version", async () => {
  const pool = new GrokQuotaRequests();
  const account = { id: "c", updatedAt: "1", quota: grokQuota(Date.now()) };
  let queries = 0;
  const refresh = async () => {
    queries++;
    return { ok: true as const, quota: grokQuota(Date.now()) };
  };
  expect(await pool.query(account, "dispatch", refresh)).toEqual({ ok: true, quota: account.quota });
  expect(queries).toBe(0);
  const forced = pool.query(account, "manual", refresh);
  expect(pool.query(account, "dispatch", refresh)).toBe(forced);
  await Promise.all([forced, pool.query({ ...account, updatedAt: "2" }, "manual", refresh)]);
  expect(queries).toBe(2);
  const stale = { ...account, quota: { ...grokQuota(Date.now() - 301_000), resetAt: Date.now() - 1 } };
  await Promise.all(Array.from({ length: 8 }, () => pool.query(stale, "dispatch", refresh)));
  expect(queries).toBe(3);
  await expect(
    pool.query(stale, "dispatch", async () => {
      throw new Error("offline");
    }),
  ).rejects.toThrow("offline");
  await pool.query(stale, "dispatch", refresh);
  expect(queries).toBe(4);
});

test("100 cached accounts refresh only the two accounts crossing a reset", async () => {
  const pool = new GrokQuotaRequests();
  const refreshed: number[] = [];
  const now = Date.now();
  await Promise.all(
    Array.from({ length: 100 }, (_, i) => {
      const due = i === 0 || i === 75;
      const quota = { ...grokQuota(now - 86400000), resetAt: due ? now - 1 : now + 86400000 };
      return pool.query({ id: String(i), updatedAt: "1", quota }, "dispatch", async () => {
        refreshed.push(i);
        return { ok: true, quota: grokQuota(now) };
      });
    }),
  );
  expect(refreshed).toEqual([0, 75]);
});
