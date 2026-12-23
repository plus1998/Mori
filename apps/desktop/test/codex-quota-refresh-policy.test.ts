import { expect, test } from "bun:test";
import { CodexQuotaRefreshPolicy, readQuotaRetryAt } from "../src/main/codex-quota-refresh-policy";
import { mergeCodexQuotaUpdate } from "../src/main/codex-quota-update";
import {
  hasUnrefreshedCodexQuotaReset,
  nextImageQuotaResetCheckAt,
} from "../src/shared/codex-quota-refresh";
import type { OpenAIAccountQuota } from "../src/shared/openai-account";

const start = 1_800_000_000_000;
function quota(fetchedAt = start): OpenAIAccountQuota {
  return {
    fetchedAt,
    planType: "plus",
    email: "",
    resetCreditsAvailable: 0,
    rateLimit: {
      allowed: false,
      limitReached: true,
      primaryWindow: {
        usedPercent: 100,
        limitWindowSeconds: 18000,
        resetAfterSeconds: 60,
        resetAt: (start + 60_000) / 1000,
      },
      secondaryWindow: null,
    },
  };
}

test("opening a view uses a one-minute cooldown; manual requests read immediately", () => {
  let now = start;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  const cached = quota();
  policy.begin("a", "auth");
  policy.succeed("a", "auth");
  expect(policy.check("a", "auth", cached, "manual")).toBe("query");
  now = start + 59_999;
  for (const reason of ["view", "switch"] as const)
    expect(policy.check("a", "auth", cached, reason)).toBe("cached");
  expect(policy.check("a", "auth", undefined, "view")).toBe("skip");
  now = start + 60_000;
  for (const reason of ["view", "switch", "reset"] as const)
    expect(policy.check("a", "auth", cached, reason)).toBe("query");
  expect(policy.check("a", "auth", undefined, "view")).toBe("query");
  expect(policy.check("b", "auth", undefined, "view")).toBe("query");
});

test("native quota updates restart the same one-minute view cooldown", () => {
  let now = start + 120_000;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  const cached = quota();
  expect(policy.check("a", "auth", cached, "view")).toBe("query");
  const updated = mergeCodexQuotaUpdate(cached, { rateLimits: {
    primary: { usedPercent: 50 },
  } }, now)!;
  expect(updated.fetchedAt).toBe(now);
  expect(policy.check("a", "auth", updated, "view")).toBe("cached");
  expect(policy.check("a", "auth", updated, "manual")).toBe("query");
  now += 59_999;
  expect(policy.check("a", "auth", updated, "view")).toBe("cached");
  now += 1;
  expect(policy.check("a", "auth", updated, "view")).toBe("query");
});

test("automatic failures back off for 5, 15, then 30 minutes, while explicit requests can retry", () => {
  let now = start;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  for (const delay of [5, 15, 30, 30]) {
    policy.begin("a", "auth");
    policy.fail("a", "auth", new Error("503 offline"));
    expect(policy.state("a", "auth")?.retryAt).toBe(now + delay * 60_000);
    expect(() => policy.check("a", "auth", undefined, "view")).toThrow("503 offline");
    expect(policy.check("a", "auth", undefined, "manual")).toBe("query");
    now += delay * 60_000;
    expect(policy.check("a", "auth", undefined, "view")).toBe("query");
  }
  policy.succeed("a", "auth");
  expect(policy.state("a", "auth")?.error).toBeUndefined();
});

test("authentication failure stops automatic requests until credentials change or a manual request succeeds", () => {
  let now = start;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  policy.fail("a", "old", new Error("invalid_grant: refresh token revoked"));
  now += 24 * 60 * 60_000;
  expect(() => policy.check("a", "old", undefined, "view")).toThrow("invalid_grant");
  expect(policy.check("a", "old", undefined, "manual")).toBe("query");
  expect(policy.check("a", "new", undefined, "view")).toBe("query");
  expect(policy.state("a", "new")).toBeUndefined();
});

test("explicit upstream Retry-After also blocks manual refresh", () => {
  let now = start;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  const error = Object.assign(new Error("429 limited"), { data: { headers: { "retry-after": "600" } } });
  policy.fail("a", "auth", error);
  expect(() => policy.check("a", "auth", undefined, "manual")).toThrow("429");
  policy.observeUpdate("a", "auth");
  expect(policy.state("a", "auth")?.error).toBeUndefined();
  expect(policy.check("a", "auth", quota(), "view")).toBe("cached");
  expect(() => policy.check("a", "auth", quota(), "manual")).toThrow("额度服务要求稍后重试");
  now += 600_000;
  expect(policy.check("a", "auth", undefined, "manual")).toBe("query");
  expect(readQuotaRetryAt(new Error("Retry-After: 120"), start)).toBe(start + 120_000);
  expect(readQuotaRetryAt({ data: { retryAfter: new Date(start + 60_000).toUTCString() } }, start)).toBe(
    start + 60_000,
  );
});

test("reset checks never invent resets, and a post-reset snapshot covers that window", () => {
  for (const resetAt of [0, -1, NaN, Infinity]) {
    const cached = quota();
    cached.rateLimit.primaryWindow!.resetAt = resetAt;
    expect(hasUnrefreshedCodexQuotaReset(cached, start + 60_000)).toBe(false);
  }
  expect(hasUnrefreshedCodexQuotaReset(quota(), start + 59_999)).toBe(false);
  expect(hasUnrefreshedCodexQuotaReset(quota(), start + 60_000)).toBe(true);
  expect(hasUnrefreshedCodexQuotaReset(quota(start + 60_000), start + 60_000)).toBe(false);
  const policy = new CodexQuotaRefreshPolicy(() => start + 60_000);
  expect(policy.check("a", "auth", undefined, "reset")).toBe("skip");
});

test("image quota checks use only valid resets newer than the snapshot", () => {
  const image = { source: "chatgpt_image_gen" as const, status: "available" as const, fetchedAt: start, resetAt: new Date(start + 60_000).toISOString() };
  expect(nextImageQuotaResetCheckAt(image)).toBe(start + 60_000);
  expect(nextImageQuotaResetCheckAt({ ...image, fetchedAt: start + 60_000 })).toBeUndefined();
  expect(nextImageQuotaResetCheckAt({ ...image, resetAt: "invalid" })).toBeUndefined();
  expect(nextImageQuotaResetCheckAt({ ...image, status: "error" })).toBeUndefined();
  expect(nextImageQuotaResetCheckAt()).toBeUndefined();
});

test("an ordinary 401 remains retryable rather than permanently requiring login", () => {
  let now = start;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  policy.fail("a", "auth", new Error("401 unauthorized"));
  expect(policy.state("a", "auth")?.authRequired).toBeUndefined();
  now += 5 * 60_000;
  expect(policy.check("a", "auth", undefined, "view")).toBe("query");
});

test("dispatch keeps the latest quota even below 5%, bypasses cooldown at reset, and respects manual refresh", () => {
  let now = start;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  const cached = quota();
  const short = cached.rateLimit.primaryWindow!;
  short.resetAt = (start + 600_000) / 1000;
  const week = { ...short, limitWindowSeconds: 604800, usedPercent: 90 };
  cached.rateLimit.secondaryWindow = week;
  const check = () => policy.check("a", "auth", cached, "dispatch");
  now = start + 299_999;
  expect(check()).toBe("cached");
  now++;
  expect(check()).toBe("cached");
  week.usedPercent = 97;
  now = start + 59_999;
  expect(check()).toBe("cached");
  expect(policy.check("a", "auth", cached, "manual")).toBe("query");
  now++;
  expect(check()).toBe("cached");
  now = start + 5000;
  policy.succeed("a", "auth");
  short.resetAt = (start + 5000) / 1000;
  expect(check()).toBe("query");
  short.resetAt = 0;
  short.resetAfterSeconds = 5;
  expect(check()).toBe("query");
  short.resetAfterSeconds = 6;
  expect(check()).toBe("cached");
  week.resetAt = (start + 5000) / 1000;
  expect(check()).toBe("query");
});

test("a non-renewing subscription end invalidates pre-end snapshots once, even during the view cooldown", () => {
  const end = start + 1_000;
  let now = end - 1;
  const policy = new CodexQuotaRefreshPolicy(() => now);
  const subscription = { status: "available" as const, activeUntil: new Date(end).toISOString(), willRenew: false };
  policy.succeed("a", "auth");
  expect(policy.check("a", "auth", quota(), "dispatch", subscription)).toBe("cached");
  now = end;
  for (const reason of ["dispatch", "reset", "view", "switch"] as const)
    expect(policy.check("a", "auth", quota(), reason, subscription)).toBe("query");
  expect(policy.check("a", "auth", quota(end), "dispatch", subscription)).toBe("cached");
  expect(policy.check("a", "auth", quota(end), "reset", subscription)).toBe("skip");
  expect(policy.check("a", "auth", quota(), "dispatch", { ...subscription, willRenew: true })).toBe("cached");
  policy.fail("a", "auth", new Error("quota offline"));
  expect(() => policy.check("a", "auth", quota(), "dispatch", subscription)).toThrow("quota offline");
});
