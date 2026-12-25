import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { selectCheapestLatestWakeModel } from "../src/shared/account-wake-model";
import { lookupAntigravityApiPricing, resolveAntigravityModelUnitPricing } from "../src/shared/antigravity-api-pricing";
import { parseGoogleModelGardenPricing } from "../src/main/antigravity-api-pricing";
import { SAMPLE_MODEL_GARDEN_HTML } from "./antigravity-api-pricing-fixture";
import { AccountModelCatalogService } from "../src/main/account-model-catalog";

describe("selectCheapestLatestWakeModel", () => {
  test("prefers the cheapest total price, breaking ties by output then input", () => {
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "gpt-6-sol", pricing: { input: 2, output: 10 } },
        { modelId: "gpt-5.6-luna", pricing: { input: 0.5, output: 2 } },
        { modelId: "gpt-6-luna", pricing: { input: 0.6, output: 2 } },
      ]),
    ).toBe("gpt-5.6-luna");

    // Same total (3), lower output wins.
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "model-a", pricing: { input: 1, output: 2 } },
        { modelId: "model-b", pricing: { input: 1.5, output: 1.5 } },
      ]),
    ).toBe("model-b");

    // Floating-point sum equivalence treated as tie, falling through to version comparison.
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "gpt-5-luna", pricing: { input: 0.1, output: 0.2 } },
        { modelId: "gpt-6-luna", pricing: { input: 0.1, output: 0.20000000000000004 } },
      ]),
    ).toBe("gpt-6-luna");
  });

  test("breaks price ties by preferring the newest version and optional date suffix", () => {
    const samePrice = { input: 1, output: 2 };
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "gpt-5.6-luna", pricing: samePrice },
        { modelId: "gpt-6-luna", pricing: samePrice },
      ]),
    ).toBe("gpt-6-luna");

    expect(
      selectCheapestLatestWakeModel([
        { modelId: "gpt-6.9-luna", pricing: samePrice },
        { modelId: "gpt-6.10-luna", pricing: samePrice },
      ]),
    ).toBe("gpt-6.10-luna");

    expect(
      selectCheapestLatestWakeModel([
        { modelId: "claude-sonnet-4-6", pricing: samePrice },
        { modelId: "claude-sonnet-5-5", pricing: samePrice },
      ]),
    ).toBe("claude-sonnet-5-5");

    // 8-digit YYYYMMDD date suffix must not be treated as a minor version beating 4.6.
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "claude-sonnet-4-20250514", pricing: samePrice },
        { modelId: "claude-sonnet-4-6", pricing: samePrice },
      ]),
    ).toBe("claude-sonnet-4-6");

    // Same major version compares date suffix descending.
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "claude-sonnet-4-2025-01-15", pricing: samePrice },
        { modelId: "claude-sonnet-4-20250514", pricing: samePrice },
      ]),
    ).toBe("claude-sonnet-4-20250514");

    // Size suffixes such as 32k must not be treated as minor version numbers.
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "gpt-4-32k", pricing: samePrice },
        { modelId: "gpt-4-1", pricing: samePrice },
      ]),
    ).toBe("gpt-4-1");
  });

  test("selects Antigravity gemini-3.8-flash in 2026-12 and switches to gemini-4-hydrogen in 2027-01", () => {
    const pricingMap = parseGoogleModelGardenPricing(SAMPLE_MODEL_GARDEN_HTML);
    const models = ["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-4-neon", "gemini-pro-orchestrator"];
    const dec2026 = Date.UTC(2026, 11, 15);
    const jan2027 = Date.UTC(2027, 0, 15);

    expect(
      resolveAntigravityModelUnitPricing(
        lookupAntigravityApiPricing(pricingMap, "gemini-pro-orchestrator"),
        dec2026,
      ),
    ).toBeNull();

    expect(
      selectCheapestLatestWakeModel(
        models.map((modelId) => ({
          modelId,
          pricing: resolveAntigravityModelUnitPricing(
            lookupAntigravityApiPricing(pricingMap, modelId),
            dec2026,
          ),
        })),
      ),
    ).toBe("gemini-3.8-flash");

    expect(
      selectCheapestLatestWakeModel(
        models.map((modelId) => ({
          modelId,
          pricing: resolveAntigravityModelUnitPricing(
            lookupAntigravityApiPricing(pricingMap, modelId),
            jan2027,
          ),
        })),
      ),
    ).toBe("gemini-4-hydrogen");
  });

  test("excludes unpriced, invalid-price, and blank-id candidates without fallback", () => {
    expect(
      selectCheapestLatestWakeModel([
        { modelId: "no-pricing" },
        { modelId: "null-pricing", pricing: null },
        { modelId: "nan-input", pricing: { input: Number.NaN, output: 1 } },
        { modelId: "inf-output", pricing: { input: 1, output: Number.POSITIVE_INFINITY } },
        { modelId: "neg-input", pricing: { input: -0.1, output: 1 } },
        { modelId: "   ", pricing: { input: 0, output: 0 } },
      ]),
    ).toBeUndefined();

    expect(selectCheapestLatestWakeModel([])).toBeUndefined();

    expect(
      selectCheapestLatestWakeModel([
        { modelId: "unpriced-first" },
        { modelId: "priced-second", pricing: { input: 1, output: 5 } },
      ]),
    ).toBe("priced-second");
  });
});

describe("AccountModelCatalogService pricing loading", () => {
  const asFetch = (fn: () => Promise<Response>): typeof fetch =>
    Object.assign(fn, { preconnect: () => {} });

  const samplePricingMarkdown = `
## Standard

| Model | Input | Cached input | Output |
| --- | --- | --- | --- |
| gpt-6-luna | $0.50 | $0.05 | $2.00 |
| gpt-6.1-sol | $1.00 | $0.10 | $4.00 |
`;

  test("fetches official pricing once when uncached, persists it, and reuses cache without network calls", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-catalog-pricing-"));
    try {
      const cachePath = path.join(dir, "catalog.json");
      let fetchCount = 0;
      const catalog = new AccountModelCatalogService({
        cachePath,
        catalogName: "Codex",
        sourceUrl: "https://example.test/models",
        pricingSourceUrl: "https://example.test/pricing.md",
        fetchModels: async () => [],
        fetchImpl: asFetch(async () => {
          fetchCount += 1;
          return new Response(samplePricingMarkdown, { status: 200 });
        }),
        now: () => 1_700_000_000_000,
      });

      const [first, second] = await Promise.all([
        catalog.resolveShortContextPricing("gpt-6-luna"),
        catalog.resolveShortContextPricing("gpt-6.1-sol"),
      ]);
      expect(fetchCount).toBe(1);
      expect(first).toEqual({ input: 0.5, output: 2 });
      expect(second).toEqual({ input: 1, output: 4 });
      expect(await catalog.resolveShortContextPricing("unknown-model")).toBeNull();
      expect(fetchCount).toBe(1);

      // Fresh instance reads persisted cache without fetching.
      const reloaded = new AccountModelCatalogService({
        cachePath,
        catalogName: "Codex",
        sourceUrl: "https://example.test/models",
        pricingSourceUrl: "https://example.test/pricing.md",
        fetchModels: async () => [],
        fetchImpl: asFetch(async () => {
          throw new Error("Should not fetch when pricing cache already exists");
        }),
      });
      expect(await reloaded.resolveShortContextPricing("gpt-6-luna")).toEqual({ input: 0.5, output: 2 });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  test("throws explicitly when uncached pricing fetch fails instead of inventing prices", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-catalog-pricing-fail-"));
    try {
      const catalog = new AccountModelCatalogService({
        cachePath: path.join(dir, "catalog.json"),
        catalogName: "Codex",
        sourceUrl: "https://example.test/models",
        pricingSourceUrl: "https://example.test/pricing.md",
        fetchModels: async () => [],
        fetchImpl: asFetch(async () => new Response("boom", { status: 503 })),
      });

      await expect(catalog.ensurePricingLoaded()).rejects.toThrow("HTTP 503");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
