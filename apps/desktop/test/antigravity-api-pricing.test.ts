import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveSingleUsageBillingArtifacts } from "../src/main/usage-billing-artifacts";
import { projectBillingFromUsageLedger } from "../src/main/billing-projector";
import {
  mergeAntigravityPricingMaps,
  parseGoogleModelGardenPartnerPricing,
  parseGoogleModelGardenPricing,
  resolveAntigravityApiRates,
} from "../src/main/antigravity-api-pricing";
import { AntigravityPricingCache } from "../src/main/antigravity-pricing-cache";
import { SAMPLE_MODEL_GARDEN_HTML, SAMPLE_PARTNER_PRICING_HTML } from "./antigravity-api-pricing-fixture";

const asFetch = (fn: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch =>
  Object.assign(
    ((input: RequestInfo | URL, init?: RequestInit) => fn(String(input), init)) as typeof fetch,
    { preconnect: () => {} },
  );

describe("Google Model Garden pricing parsers", () => {
  test("parses Standard Global tables, dated windows, cache write start dates, and long context tiers", () => {
    const firstParty = parseGoogleModelGardenPricing(SAMPLE_MODEL_GARDEN_HTML);
    const partner = parseGoogleModelGardenPartnerPricing(SAMPLE_PARTNER_PRICING_HTML);
    const merged = mergeAntigravityPricingMaps(firstParty, partner);

    // Priority and Non-global rates must not overwrite Standard Global rates.
    expect(merged["gemini-4-neon"]).toEqual({
      windows: [
        {
          shortContext: {
            input: 3,
            output: 15,
            cacheRead: 0.15,
            cacheWrite: 3.75,
            cacheWriteStartsAt: Date.UTC(2027, 0, 12),
          },
        },
      ],
    });
    expect(merged["gemini-helium"]?.windows[0]?.shortContext.input).toBe(1.5);
    expect(merged["gemini-4-carbon-cyber-permissive"]).toEqual({
      windows: [{ shortContext: { input: 4, output: 20, cacheRead: 0.2 } }],
    });

    // Cache write before effective date stays unresolved instead of falling back.
    const cacheWriteUsage = {
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheCreationTokens: 200,
    };
    expect(
      resolveAntigravityApiRates(merged["gemini-4-neon"], cacheWriteUsage, Date.UTC(2027, 0, 11)),
    ).toBeNull();
    expect(
      resolveAntigravityApiRates(merged["gemini-4-neon"], cacheWriteUsage, Date.UTC(2027, 0, 12)),
    ).toEqual({ input: 3, output: 15, cacheRead: 0.15, cacheWrite: 3.75 });

    // Long context tier selection & aggregate protection.
    const longUsage = { inputTokens: 250_000, outputTokens: 100, cacheReadTokens: 0, cacheCreationTokens: 0 };
    expect(
      resolveAntigravityApiRates(merged["gemini-3.1-pro-preview"], longUsage, Date.UTC(2026, 11, 20)),
    ).toEqual({ input: 4, output: 18, cacheRead: 0.4 });
    expect(
      resolveAntigravityApiRates(merged["gemini-3.1-pro-preview"], longUsage, Date.UTC(2026, 11, 20), true),
    ).toBeNull();

    // Partner Claude models: Global only, multi-TTL cache write stays undefined, 100K/200K tiers work.
    expect(merged["claude-opus-5-6"]).toEqual({
      windows: [{ shortContext: { input: 4, output: 20, cacheRead: 0.2 } }],
    });
    expect(merged["claude-sonnet-5-5"]).toEqual({
      windows: [{ shortContext: { input: 2, output: 10, cacheRead: 0.1 } }],
    });
    expect(
      resolveAntigravityApiRates(merged["claude-sonnet-5-5"], cacheWriteUsage, Date.UTC(2026, 11, 20)),
    ).toBeNull();
    expect(merged["claude-haiku-5-5"]).toEqual({
      windows: [
        {
          shortContext: { input: 0.1, output: 0.5, cacheRead: 0.01 },
          shortContextMaxInputTokens: 100_000,
          longContext: { input: 0.5, output: 2.5, cacheRead: 0.05 },
        },
      ],
    });
    // Opus 5.5 omits >200K input on the official page; must stay unresolved over 200K.
    expect(
      resolveAntigravityApiRates(merged["claude-opus-5-5"], longUsage, Date.UTC(2026, 11, 20)),
    ).toBeNull();
  });

  test("rejects unparseable pages explicitly instead of returning empty fallback maps", () => {
    expect(() => parseGoogleModelGardenPricing("<html><body>No tables</body></html>")).toThrow(
      "未找到 Standard 模型价格表",
    );
    expect(() => parseGoogleModelGardenPartnerPricing("<html><body>No tables</body></html>")).toThrow(
      "未找到 Global 模型价格表",
    );
    expect(() => parseGoogleModelGardenPricing('<html lang="zh-CN"><body></body></html>')).toThrow(
      "返回了非英文页面（lang=zh-CN）",
    );
    expect(() => parseGoogleModelGardenPartnerPricing('<html lang="zh-CN"><body></body></html>')).toThrow(
      "返回了非英文页面（lang=zh-CN）",
    );
  });
});

describe("AntigravityPricingCache and billing integration", () => {
  test("requests English official pages explicitly with hl=en and Accept-Language", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-pricing-lang-"));
    try {
      const seen: Array<{ url: string; acceptLanguage: string | null }> = [];
      const cache = new AntigravityPricingCache({
        cachePath: path.join(dir, "pricing-cache-v1.json"),
        fetchImpl: asFetch(async (url, init) => {
          const headers = new Headers(init?.headers);
          seen.push({ url, acceptLanguage: headers.get("accept-language") });
          return new Response(
            url.includes("partner-models") ? SAMPLE_PARTNER_PRICING_HTML : SAMPLE_MODEL_GARDEN_HTML,
            { status: 200 },
          );
        }),
      });

      await cache.syncForModels(["gemini-4-neon"]);
      expect(seen).toEqual([
        {
          url: "https://cloud.google.com/model-garden/pricing?hl=en",
          acceptLanguage: "en-US,en;q=0.9",
        },
        {
          url: "https://cloud.google.com/model-garden/partner-models/pricing?hl=en",
          acceptLanguage: "en-US,en;q=0.9",
        },
      ]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
  test("fetches once, reuses disk cache for known models, and refetches when a new model appears", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-pricing-cache-"));
    try {
      const cachePath = path.join(dir, "pricing-cache-v1.json");
      let mainHtml = SAMPLE_MODEL_GARDEN_HTML;
      let fetchCalls = 0;

      const fetchImpl = asFetch(async (url) => {
        fetchCalls += 1;
        if (url.includes("partner-models")) {
          return new Response(SAMPLE_PARTNER_PRICING_HTML, { status: 200 });
        }
        return new Response(mainHtml, { status: 200 });
      });

      const cache = new AntigravityPricingCache({
        cachePath,
        fetchImpl,
        now: () => Date.UTC(2026, 11, 24),
      });

      // First model sync fetches both official pages (2 requests).
      const first = await cache.syncForModels(["gemini-4-neon", "gemini-4-carbon", "claude-sonnet-5-5"]);
      expect(first).toEqual({
        refreshed: true,
        newModelIds: ["claude-sonnet-5-5", "gemini-4-carbon", "gemini-4-neon"],
      });
      expect(fetchCalls).toBe(2);

      // Repeating with the same models reuses cache with zero network calls.
      const second = await cache.syncForModels(["gemini-4-neon", "claude-sonnet-5-5"]);
      expect(second).toEqual({ refreshed: false, newModelIds: [] });
      expect(fetchCalls).toBe(2);

      // When AGY refreshes and reports a newly released model, cache refetches automatically.
      mainHtml = SAMPLE_MODEL_GARDEN_HTML.replace(
        "Gemini Helium",
        "Gemini 5 Oxygen",
      );
      const third = await cache.syncForModels(["gemini-4-neon", "gemini-5-oxygen"]);
      expect(third).toEqual({ refreshed: true, newModelIds: ["gemini-5-oxygen"] });
      expect(fetchCalls).toBe(4);
      expect(await cache.resolveModelUnitPricing("gemini-5-oxygen")).toEqual({ input: 1.5, output: 7.5 });

      // Reloading from disk reuses persisted pricing without network calls.
      const reloaded = new AntigravityPricingCache({
        cachePath,
        fetchImpl: asFetch(async () => {
          throw new Error("Unexpected network fetch on warm disk cache");
        }),
      });
      expect(await reloaded.resolveModelUnitPricing("gemini-5-oxygen")).toEqual({ input: 1.5, output: 7.5 });
      expect(
        await reloaded.syncForModels(["gemini-4-neon", "gemini-5-oxygen"]),
      ).toEqual({ refreshed: false, newModelIds: [] });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  test("preserves existing cache on fetch failure and retries unseen models on next refresh", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-pricing-fail-"));
    try {
      const cachePath = path.join(dir, "pricing-cache-v1.json");
      let fail = false;
      const cache = new AntigravityPricingCache({
        cachePath,
        fetchImpl: asFetch(async (url) => {
          if (fail) return new Response("unavailable", { status: 503 });
          return new Response(
            url.includes("partner-models") ? SAMPLE_PARTNER_PRICING_HTML : SAMPLE_MODEL_GARDEN_HTML,
            { status: 200 },
          );
        }),
      });

      await cache.syncForModels(["gemini-4-neon"]);
      expect(await cache.resolveModelUnitPricing("gemini-4-neon")).toEqual({ input: 3, output: 15 });

      fail = true;
      await expect(cache.syncForModels(["gemini-4-neon", "gemini-5-nova"])).rejects.toThrow("HTTP 503");
      // Existing cached model stays intact; unseen model stays unpriced (no fallback).
      expect(await cache.resolveModelUnitPricing("gemini-4-neon")).toEqual({ input: 3, output: 15 });
      expect(await cache.resolveModelUnitPricing("gemini-5-nova")).toBeNull();

      // Next refresh retries because gemini-5-nova was not marked known when fetch failed.
      fail = false;
      const retry = await cache.syncForModels(["gemini-4-neon", "gemini-5-nova"]);
      expect(retry).toEqual({ refreshed: true, newModelIds: ["gemini-5-nova"] });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  test("Antigravity billing uses cached dated API prices, preserves unknown prices, and counts each turn", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-billing-"));
    try {
      const cache = new AntigravityPricingCache({
        cachePath: path.join(dir, "pricing-cache-v1.json"),
        fetchImpl: asFetch(async (url) =>
          new Response(
            url.includes("partner-models") ? SAMPLE_PARTNER_PRICING_HTML : SAMPLE_MODEL_GARDEN_HTML,
            { status: 200 },
          ),
        ),
      });
      await cache.syncForModels(["gemini-4-carbon", "gemini-pro-orchestrator"]);

      const usage = {
        inputTokens: 2163,
        outputTokens: 24,
        cacheReadTokens: 8675,
        cacheCreationTokens: 0,
        reasoningTokens: 22,
      };
      const bill = (requestKey: string, modelId: string, observedAt: number) =>
        resolveSingleUsageBillingArtifacts({
          threadId: "agy-thread",
          role: "main",
          usage,
          source: "antigravity",
          modelId,
          requestKey,
          observedAt,
          runtimeRoutes: [],
          lookupPricing: async () => {
            throw new Error("Unexpected pricing lookup");
          },
          lookupAntigravityApiRates: (id, u, at) => cache.resolveApiRates(id, u, at),
        });
      const early = await bill("first-turn", "gemini-4-carbon", Date.UTC(2026, 10, 30));
      const standard = await bill("second-turn", "gemini-4-carbon", Date.UTC(2026, 11, 1));
      const unknown = await bill("third-turn", "gemini-pro-orchestrator", Date.UTC(2026, 11, 1));
      expect(early.requestBilling.ecoCostUsd).toBeCloseTo(0.0054335, 9);
      expect(standard.requestBilling.ecoCostUsd).toBeCloseTo(0.010867, 9);
      expect(unknown.requestBilling.pricingResolved).toBe(false);
      const projection = projectBillingFromUsageLedger({
        events: [early.ledgerEvent, standard.ledgerEvent, unknown.ledgerEvent],
        resolveRates: (event) =>
          event.requestKey === "first-turn" ? early : event.requestKey === "second-turn" ? standard : unknown,
      });
      expect(projection.snapshot?.primarySource).toBe("antigravity");
      expect(projection.snapshot?.totalTokens).toEqual({
        input: 6489,
        output: 72,
        cacheRead: 26025,
        cacheCreation: 0,
      });
      expect(projection.snapshot?.pricingResolved).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
