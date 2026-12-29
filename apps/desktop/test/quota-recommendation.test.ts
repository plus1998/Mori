import { expect, test } from "bun:test";
import { rankPoolAccounts } from "../src/renderer/quota-recommendation";
import { agyDispatchQuota, antigravityPoolQuota, grokDispatchQuota, type DispatchQuota } from "../src/shared/operator-dispatch-quota";

const now = 100;
function rank(quotas: Record<string, DispatchQuota | undefined>) {
  const ids = Object.keys(quotas);
  return rankPoolAccounts(ids, new Map(ids.map(id => [id, { id }])), row => quotas[row.id], now);
}

test("pool uses the earliest known weekly reset even at 5%, ahead of short windows and unknown resets", () => {
  const result = rank({
    empty: undefined,
    blocked: { weekly: 1, resetAt: 101, blocked: "limited" },
    short: { fiveHour: 80, resetAt: 102 },
    unknown: { weekly: 90 },
    late: { weekly: 50, resetAt: 400 },
    first: { weekly: 5, resetAt: 101 },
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

test("Grok compares plan balances before reset time and excludes exhausted plans", () => {
  const plan = (resetAt: number, usedPercent: number) => grokDispatchQuota({
    fetchedAt: now, planType: "pro", resetAt, buckets: [{ kind: "total", usedPercent }],
  });
  expect(rank({ exhausted: plan(101, 100), late: plan(300, 10), early: plan(200, 90) }).recommended?.id).toBe("late");
});

test("an exhausted count blocks the same AGY model group even with weekly quota left", () => {
  const quota = {
    fetchedAt: now,
    windows: [{ id: "w", group: "Gemini Models", name: "", window: "weekly", remainingFraction: 0.8, resetAt: 300 }],
    countedBuckets: [{ id: "d", group: "Gemini Models", name: "", window: "daily", remainingAmount: 0, resetAt: 200 }],
  };
  const model = { id: "gemini", displayName: "Gemini" };
  expect(antigravityPoolQuota(quota, model, now)?.blocked).toBeTruthy();
  expect(antigravityPoolQuota(quota, undefined, now)).toBeUndefined();
  quota.countedBuckets[0]!.remainingAmount = 1;
  expect(antigravityPoolQuota(quota, model, now)).toMatchObject({ weekly: 80, resetAt: 300 });
  quota.windows[0]!.window = "5h";
  expect(antigravityPoolQuota(quota, model, now)).toMatchObject({ fiveHour: 80, resetAt: 200 });
  quota.countedBuckets[0]!.remainingAmount = 0;
  quota.countedBuckets[0]!.group = "Claude and GPT models";
  expect(antigravityPoolQuota(quota, model, now)?.blocked).toBeUndefined();
});

test("weekly resets precede minimum remaining percentage and equal accounts stay in order", () => {
  const result = rank({
    shortLimited: { weekly: 90, fiveHour: 2, resetAt: 150 },
    weekLimited: { weekly: 5, fiveHour: 95, resetAt: 125 },
    later: { weekly: 60, fiveHour: 30, resetAt: 500 },
    earlier: { weekly: 30, fiveHour: 80, resetAt: 250 },
    tied: { weekly: 30, fiveHour: 80, resetAt: 250 },
    past: { weekly: 30, resetAt: now - 1 },
  });
  expect(result.accounts.map(a => a.id)).toEqual(["weekLimited", "shortLimited", "earlier", "tied", "later", "past"]);
});

test("count-only AGY quotas rank by messages left without treating counts as percentages", () => {
  const counted = (remainingAmount: number, resetAt: number) => antigravityPoolQuota({
    fetchedAt: now,
    windows: [],
    countedBuckets: [{ id: "d", group: "Gemini Models", name: "", window: "daily", remainingAmount, resetAt }],
  }, { id: "gemini", displayName: "Gemini" }, now);
  const many = counted(120, 400);
  expect(many?.remainingCount).toBe(120);
  expect(many?.other).toBeUndefined();
  const result = rank({ few: counted(1, 200), many, percent: { weekly: 80 }, unknown: {}, empty: counted(0, 150) });
  expect(result.accounts.map(a => a.id)).toEqual(["percent", "many", "few", "unknown", "empty"]);
});

test("pool gives expiring subscriptions priority only while eligible and in the final week", () => {
  const soon = { weekly: 20, resetAt: now + 300, subscriptionEndsAt: now + 5_000 };
  expect(rank({
    ample: { weekly: 90, resetAt: now + 100 },
    later: { weekly: 80, resetAt: now + 200, subscriptionEndsAt: now + 20_000 },
    expired: { weekly: 60, subscriptionEndsAt: now },
    blocked: { ...soon, subscriptionEndsAt: now + 1, blocked: "limited" },
    soon,
    distant: { weekly: 40, subscriptionEndsAt: now + 8 * 86_400_000 },
  }).accounts.map(account => account.id)).toEqual(["soon", "later", "ample", "expired", "distant", "blocked"]);
});


test("an existing thread suggests replacing an unwatched account only below 2% weekly", () => {
  const accounts = new Map(["new", "current"].map(id => [id, { id }]));
  const suggest = (remaining: number | undefined, current?: string) =>
    rankPoolAccounts(["new"], accounts, (account, purpose) => {
      if (account.id === "new") return { weekly: 99, resetAt: now + 1 };
      if (remaining === undefined) return;
      return agyDispatchQuota({
        fetchedAt: now,
        windows: [{ id: "a", group: "Gemini Models", name: "", window: "weekly", remainingFraction: remaining }],
      }, { id: "gemini", displayName: "Gemini" }, purpose);
    }, now, current).recommended?.id;
  expect(suggest(0.9)).toBe("new");
  expect(suggest(0.9, "current")).toBeUndefined();
  expect(suggest(0.02, "current")).toBeUndefined();
  expect(suggest(0.0199, "current")).toBe("new");
  expect(suggest(undefined, "current")).toBeUndefined();
  expect(suggest(0, "current")).toBe("new");
});

test("5h quota below 10% is not recommended even with an earlier weekly reset, and existing threads switch below 5%", () => {
  const model = { id: "gemini", displayName: "Gemini" };
  const makeQuota = (fiveHour: number, weekly: number, weeklyResetAt: number) => ({
    fetchedAt: now,
    windows: [
      { id: "h", group: "Gemini Models", name: "", window: "5h" as const, remainingFraction: fiveHour, resetAt: now + 10 },
      { id: "w", group: "Gemini Models", name: "", window: "weekly" as const, remainingFraction: weekly, resetAt: weeklyResetAt },
    ],
  });
  const quotas = new Map([
    ["low5h", makeQuota(0.04, 0.52, now + 100)],
    ["at10", makeQuota(0.1, 0.87, now + 200)],
    ["full", makeQuota(1, 0.97, now + 300)],
  ]);
  const accounts = new Map([...quotas.keys()].map(id => [id, { id }]));
  const ranked = rankPoolAccounts(["low5h", "at10", "full"], accounts, (account, purpose) =>
    agyDispatchQuota(quotas.get(account.id)!, model, purpose), now);
  expect(ranked.accounts.map(a => a.id)).toEqual(["at10", "full", "low5h"]);
  expect(ranked.recommended?.id).toBe("at10");

  const suggest5h = (fiveHour: number, current?: string) => {
    const map = new Map([["new", { id: "new" }], ["current", { id: "current" }]]);
    return rankPoolAccounts(["new"], map, (account, purpose) =>
      agyDispatchQuota(
        account.id === "new" ? makeQuota(0.1, 0.8, now + 200) : makeQuota(fiveHour, 0.8, now + 100),
        model,
        purpose,
      ), now, current).recommended?.id;
  };
  expect(suggest5h(0.0999)).toBe("new");
  expect(suggest5h(0.05, "current")).toBeUndefined();
  expect(suggest5h(0.0499, "current")).toBe("new");
  expect(suggest5h(0.04, "current")).toBe("new");
});
