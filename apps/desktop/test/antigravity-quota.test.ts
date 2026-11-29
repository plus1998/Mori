import { expect, test } from "bun:test";
import { parseAntigravityQuota } from "../src/main/antigravity-quota";

const quotaOutput = (remaining: unknown = 0.9988) => JSON.stringify({
  status: "SUCCESS",
  response: "Gemini Models\tFive Hour Limit Remaining\t100%",
  command: {
    name: "usage",
    data: {
      groups: [
        { name: "Gemini Models", buckets: [
          { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: remaining, reset_time: "2026-11-29T09:33:12Z" },
        ] },
        { name: "Claude and GPT models", buckets: [
          { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
        ] },
      ],
    },
  },
});

test("reads precise structured quotas and omits the epoch reset sentinel", () => {
  const fetchedAt = Date.parse("2026-11-29T05:00:00Z");
  expect(parseAntigravityQuota(quotaOutput(), fetchedAt)).toEqual({
    fetchedAt,
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.9988,
        resetAt: Date.parse("2026-11-29T09:33:12Z"),
      },
      {
        id: "3p-weekly",
        group: "Claude and GPT models",
        name: "Weekly Limit Remaining",
        window: "weekly",
        remainingFraction: 1,
      },
    ],
  });
});

test("rejects malformed quotas and ordinary agy print output", () => {
  for (const output of [quotaOutput(1.5), quotaOutput(null), '{"status":"SUCCESS","response":"unknown command"}']) {
    expect(() => parseAntigravityQuota(output, 0)).toThrow("invalid quota response");
  }
});
