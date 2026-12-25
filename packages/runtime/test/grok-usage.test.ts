import { expect, test } from "bun:test";
import {
  isGrokQuotaExhaustedError,
  parseGrokModelContextLimit,
  parseGrokSessionUsageJson,
} from "../src/grok-usage.js";

test("parseGrokSessionUsageJson splits full inputTokens into disjoint uncached + cachedRead buckets", () => {
  const parsed = parseGrokSessionUsageJson({
    sessionId: "bd2fac37-716c-4fd8-a0b3-59ef1843cdec",
    updatedAt: "2026-12-25T04:16:43.130767+00:00",
    turns: [
      {
        turnNumber: 1,
        turnId: "918772e3-8627-402d-84ee-f553e99588e2",
        endedAt: "2026-12-25T04:09:58.008474+00:00",
        primaryModelId: "grok-4.7",
        modelUsage: {
          "grok-4.7": {
            inputTokens: 22233,
            outputTokens: 123,
            cachedReadTokens: 2560,
            cacheCreationTokens: 0,
            reasoningTokens: 113,
            totalTokens: 22356,
            modelCalls: 1,
          },
        },
      },
    ],
  });

  expect(parsed).toEqual({
    sessionId: "bd2fac37-716c-4fd8-a0b3-59ef1843cdec",
    updatedAt: "2026-12-25T04:16:43.130767+00:00",
    turns: [
      {
        turnNumber: 1,
        turnId: "918772e3-8627-402d-84ee-f553e99588e2",
        endedAt: "2026-12-25T04:09:58.008474+00:00",
        primaryModelId: "grok-4.7",
        models: [
          {
            modelId: "grok-4.7",
            modelCalls: 1,
            usage: {
              inputTokens: 22233 - 2560,
              outputTokens: 123,
              cacheReadTokens: 2560,
              cacheCreationTokens: 0,
              reasoningTokens: 113,
            },
          },
        ],
      },
    ],
  });
});

test("parseGrokSessionUsageJson drops turns with inconsistent cache or total invariants", () => {
  const parsed = parseGrokSessionUsageJson({
    sessionId: "sess-1",
    turns: [
      {
        turnNumber: 1,
        modelUsage: {
          "grok-4.7": {
            inputTokens: 100,
            outputTokens: 10,
            cachedReadTokens: 200,
            cacheCreationTokens: 0,
            totalTokens: 110,
          },
        },
      },
      {
        turnNumber: 2,
        modelUsage: {
          "grok-4.7": {
            inputTokens: 100,
            outputTokens: 10,
            cachedReadTokens: 20,
            cacheCreationTokens: 0,
            totalTokens: 999,
          },
        },
      },
    ],
  });
  expect(parsed?.turns).toEqual([]);
  expect(parseGrokSessionUsageJson({ turns: [] })).toBeNull();
});

test("parseGrokModelContextLimit reads totalContextTokens from session result and model update payloads", () => {
  expect(
    parseGrokModelContextLimit({
      models: {
        currentModelId: "grok-4.7",
        availableModels: [
          {
            modelId: "grok-4.7",
            name: "Grok 4.7",
            _meta: { agentType: "grok-build-plan", totalContextTokens: 256000 },
          },
        ],
      },
    }),
  ).toEqual({ limit: 256000, modelId: "grok-4.7" });

  expect(
    parseGrokModelContextLimit({
      currentModelId: "grok-4.7",
      availableModels: [
        { modelId: "grok-4.7", _meta: { totalContextTokens: 256000 } },
        { modelId: "grok-4.5", _meta: { totalContextTokens: 128000 } },
      ],
    }, "grok-4.5"),
  ).toEqual({ limit: 128000, modelId: "grok-4.5" });

  expect(
    parseGrokModelContextLimit({
      availableModels: [{ modelId: "default", _meta: { agentType: "grok-build-plan" } }],
    }),
  ).toBeUndefined();
});

test("isGrokQuotaExhaustedError matches verified grok 2.0.25 rate-limit payloads", () => {
  expect(isGrokQuotaExhaustedError("You've hit your usage limit: Premium gives you more Agent usage.")).toBe(true);
  expect(isGrokQuotaExhaustedError("Rate limited (-32003)")).toBe(true);
  expect(isGrokQuotaExhaustedError("failure: rate_limited_changeable")).toBe(true);
  expect(isGrokQuotaExhaustedError("Connection reset by peer")).toBe(false);
});
