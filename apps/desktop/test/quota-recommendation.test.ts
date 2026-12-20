import { expect, test } from "bun:test";
import { rankPoolAccounts } from "../src/renderer/quota-recommendation";
import { antigravityPoolQuota, cursorDispatchQuota, type DispatchQuota } from "../src/shared/operator-dispatch-quota";

const now = 100;
function rank(quotas: Record<string, DispatchQuota | undefined>) {
  const ids = Object.keys(quotas);
  return rankPoolAccounts(ids, new Map(ids.map(id => [id, { id }])), row => quotas[row.id], now);
}

test("pool orders weekly resets first, preserves ties and never recommends blocked or missing data", () => {
  const result = rank({
    empty: undefined,
    blocked: { weekly: 1, resetAt: 101, blocked: "limited" },
    short: { fiveHour: 80, resetAt: 102 },
    unknown: { weekly: 90 },
    late: { weekly: 50, resetAt: 400 },
    first: { weekly: 5, resetAt: 200 },
    second: { weekly: 90, resetAt: 200 },
  });
  expect(result.accounts.map(a => a.id)).toEqual(["first", "second", "late", "unknown", "short", "empty", "blocked"]);
  expect(result.recommended?.id).toBe("first");
  expect(rank({ empty: undefined, blocked: { blocked: "limited" } }).recommended).toBeUndefined();
});

test("AGY uses the selected model group and skips missing groups", () => {
  const quota = { fetchedAt: now, windows: [
    { id: "a", group: "Gemini Models", name: "", window: "weekly", remainingFraction: 0.01, resetAt: 101 },
    { id: "b", group: "Claude and GPT models", name: "", window: "weekly", remainingFraction: 0.2, resetAt: 200 },
  ] };
  const group = (id: string) => antigravityPoolQuota(quota, { id, displayName: id }, now);
  expect(group("gemini")?.blocked).toBeTruthy();
  expect(group("claude")?.resetAt).toBe(200);
  expect(antigravityPoolQuota(quota, undefined, now)?.resetAt).toBe(200);
  expect(rankPoolAccounts(["a"], new Map([["a", { id: "a" }]]), () => group("unknown"), now).recommended).toBeUndefined();
});

test("Grok uses the next plan reset and excludes exhausted plans", () => {
  const plan = (resetAt: number, usedPercent: number) => cursorDispatchQuota({
    fetchedAt: now, planType: "pro", resetAt, buckets: [{ kind: "total", usedPercent }],
  });
  expect(rank({ exhausted: plan(101, 100), late: plan(300, 10), early: plan(200, 90) }).recommended?.id).toBe("early");
});
