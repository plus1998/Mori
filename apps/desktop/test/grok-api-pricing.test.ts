import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseGrokApiPricing, resolveGrokApiRates } from "../src/main/grok-api-pricing";
import { GrokPricingCache } from "../src/main/grok-pricing-cache";

const SAMPLE_MODELS_MARKDOWN = `# Models

### Text API Pricing

| Model | Context | Input / 1M tokens | Cached input / 1M tokens | Output / 1M tokens |
| --- | --- | --- | --- | --- |
| grok-4.7 (< 200k prompt tokens) | 500k | $2.00 | $0.50 | $6.00 |
| grok-4.7 (≥ 200k prompt tokens) | 500k | $4.00 | $1.00 | $12.00 |
| grok-4.6 (< 200k prompt tokens) | 500k | $2.00 | $0.50 | $6.00 |
| grok-4.6 (≥ 200k prompt tokens) | 500k | $4.00 | $1.00 | $12.00 |
| grok-4.5 (< 200k prompt tokens) | 500k | $2.00 | $0.30 | $6.00 |
| grok-4.5 (≥ 200k prompt tokens) | 500k | $4.00 | $0.60 | $12.00 |
| grok-4.3 (< 200k prompt tokens) | 1M | $1.25 | $0.20 | $2.50 |
| grok-4.3 (≥ 200k prompt tokens) | 1M | $2.50 | $0.40 | $5.00 |
| grok-4.20-multi-agent-0309 (< 200k prompt tokens) | 1M | $1.25 | $0.20 | $2.50 |
| grok-4.20-multi-agent-0309 (≥ 200k prompt tokens) | 1M | $2.50 | $0.40 | $5.00 |

### Image & Video Pricing

| Model | Cost |
| --- | --- |
| grok-imagine-image | $0.02 / image |
`;

describe("Grok official pricing (docs.grok.com/developers/models.md)", () => {
  test("parses Text API Pricing table with short/long context tiers", () => {
    const prices = parseGrokApiPricing(SAMPLE_MODELS_MARKDOWN);
    expect(prices["grok-4.7"]).toEqual({
      shortContext: { input: 2, cacheRead: 0.5, output: 6 },
      longContext: { input: 4, cacheRead: 1, output: 12 },
      longContextThreshold: 200_000,
    });
    expect(prices["grok-4.5"]).toEqual({
      shortContext: { input: 2, cacheRead: 0.3, output: 6 },
      longContext: { input: 4, cacheRead: 0.6, output: 12 },
      longContextThreshold: 200_000,
    });
    expect(prices["grok-4.3"]).toEqual({
      shortContext: { input: 1.25, cacheRead: 0.2, output: 2.5 },
      longContext: { input: 2.5, cacheRead: 0.4, output: 5 },
      longContextThreshold: 200_000,
    });
    expect(prices["grok-imagine-image"]).toBeUndefined();
  });

  test("applies long-context tier at exact 200k threshold only for single-call usage", () => {
    const prices = parseGrokApiPricing(SAMPLE_MODELS_MARKDOWN);
    const grok47 = prices["grok-4.7"];

    expect(
      resolveGrokApiRates(grok47, { inputTokens: 100_000, cacheReadTokens: 99_999, cacheCreationTokens: 0 }, false),
    ).toEqual({ input: 2, cacheRead: 0.5, output: 6 });

    expect(
      resolveGrokApiRates(grok47, { inputTokens: 100_000, cacheReadTokens: 100_000, cacheCreationTokens: 0 }, false),
    ).toEqual({ input: 4, cacheRead: 1, output: 12 });

    // Multi-call aggregate turns must not falsely double rates.
    expect(
      resolveGrokApiRates(grok47, { inputTokens: 63_837, cacheReadTokens: 324_608, cacheCreationTokens: 0 }, true),
    ).toEqual({ input: 2, cacheRead: 0.5, output: 6 });

    // Missing cacheWrite rate stays unresolved when cacheCreationTokens > 0.
    expect(
      resolveGrokApiRates(grok47, { inputTokens: 100, cacheReadTokens: 0, cacheCreationTokens: 5 }, false),
    ).toBeNull();
  });

  test("throws loudly when official markdown schema changes", () => {
    expect(() => parseGrokApiPricing("# Models\n\nNo pricing table here\n")).toThrow();
    expect(() =>
      parseGrokApiPricing(`### Text API Pricing\n| Model | Context | Input / 1M tokens | Cached input / 1M tokens | Output / 1M tokens |\n| --- | --- | --- | --- | --- |\n| grok-4.7 | 500k | TBD | $0.50 | $6.00 |\n`),
    ).toThrow();
  });

  const tempDirs: string[] = [];
  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  test("GrokPricingCache persists fetched snapshot and keeps resolveApiRates read-only", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-pricing-"));
    tempDirs.push(dir);
    const cachePath = path.join(dir, "grok-api-pricing.json");
    let fetchCalls = 0;

    const cache = new GrokPricingCache({
      cachePath,
      fetchImpl: (async () => {
        fetchCalls += 1;
        return new Response(SAMPLE_MODELS_MARKDOWN, { status: 200 });
      }) as typeof fetch,
    });

    // Empty cache never hits the network during billing lookup.
    expect(
      await cache.resolveApiRates("grok-4.7", {
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      }),
    ).toBeNull();
    expect(fetchCalls).toBe(0);

    await cache.ensureLoaded();
    expect(fetchCalls).toBe(1);
    await cache.ensureLoaded();
    expect(fetchCalls).toBe(1);

    const reopened = new GrokPricingCache({
      cachePath,
      now: () => Date.now() + 90 * 24 * 60 * 60 * 1000,
      fetchImpl: (async () => {
        fetchCalls += 1;
        return new Response(SAMPLE_MODELS_MARKDOWN, { status: 200 });
      }) as typeof fetch,
    });
    expect(
      await reopened.resolveApiRates("grok-4.7", {
        inputTokens: 10_000,
        outputTokens: 1_000,
        cacheReadTokens: 5_000,
        cacheCreationTokens: 0,
      }),
    ).toEqual({ input: 2, cacheRead: 0.5, output: 6 });
    expect(fetchCalls).toBe(1);

    // Models returned by the initial fetch are already known; 90 days later still no refetch.
    expect(await reopened.syncForModels(["grok-4.7"])).toEqual({
      refreshed: false,
      newModelIds: [],
    });
    expect(fetchCalls).toBe(1);

    // Unseen model triggers exactly one refetch, even if absent from the official page yet.
    expect(await reopened.syncForModels(["grok-4.7", "grok-9.0"])).toEqual({
      refreshed: true,
      newModelIds: ["grok-9.0"],
    });
    expect(fetchCalls).toBe(2);
    expect(await reopened.syncForModels(["grok-4.7", "grok-9.0"])).toEqual({
      refreshed: false,
      newModelIds: [],
    });
    expect(fetchCalls).toBe(2);
  });

  test("GrokPricingCache retries a previously failed fetch when reported models remain unpriced", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-pricing-retry-"));
    tempDirs.push(dir);
    const cachePath = path.join(dir, "grok-api-pricing.json");
    let attempts = 0;

    const cache = new GrokPricingCache({
      cachePath,
      fetchImpl: (async () => {
        attempts += 1;
        if (attempts === 1) return new Response("boom", { status: 503 });
        return new Response(SAMPLE_MODELS_MARKDOWN, { status: 200 });
      }) as typeof fetch,
    });

    await expect(cache.syncForModels(["grok-4.7"])).rejects.toThrow();
    expect(attempts).toBe(1);

    expect(await cache.syncForModels(["grok-4.7"])).toEqual({
      refreshed: true,
      newModelIds: ["grok-4.7"],
    });
    expect(attempts).toBe(2);
    expect(await cache.syncForModels(["grok-4.7"])).toEqual({
      refreshed: false,
      newModelIds: [],
    });
    expect(attempts).toBe(2);
  });
});
