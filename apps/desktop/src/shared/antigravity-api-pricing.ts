import type { ModelCostRates, ParsedUsage } from "@eco/runtime";
import type { WakeModelPricing } from "./account-wake-model";

const DECEMBER = Date.UTC(2026, 11, 1);
const JANUARY = Date.UTC(2027, 0, 1);
const CACHE_WRITE_START = Date.UTC(2027, 0, 12);

/** Global Standard API equivalents in USD / 1M tokens, verified 2026-11-29.
 * https://cloud.google.com/model-garden/pricing
 * https://docs.cloud.google.com/gemini/enterprise/docs/quotas-and-pay-as-you-go-usage#claude-pricing
 */
export function resolveAntigravityApiRates(
  modelId: string | undefined,
  usage: ParsedUsage,
  observedAt: number,
): ModelCostRates | null {
  const hasCacheWrite = usage.cacheCreationTokens > 0;
  switch (modelId) {
    case "gemini-4-neon":
      if (hasCacheWrite && observedAt < CACHE_WRITE_START) return null;
      return { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 3.75 };
    case "gemini-4-hydrogen":
      if (hasCacheWrite && observedAt < CACHE_WRITE_START) return null;
      return { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.875 };
    case "gemini-4-carbon":
    case "gemini-4-argon":
      if (hasCacheWrite) return null;
      return observedAt < DECEMBER
        ? { input: 2, output: 10, cacheRead: 0.1 }
        : { input: 4, output: 20, cacheRead: 0.2 };
    case "gemini-3.8-flash":
      if (hasCacheWrite) return null;
      return observedAt < JANUARY
        ? { input: 0.75, output: 3.75, cacheRead: 0.075 }
        : { input: 1.5, output: 7.5, cacheRead: 0.15 };
    case "claude-opus-5-5":
      return hasCacheWrite ? null : { input: 4, output: 20, cacheRead: 0.2 };
    case "claude-sonnet-5-5":
      return hasCacheWrite ? null : { input: 2, output: 10, cacheRead: 0.2 };
    default:
      return null;
  }
}

export function resolveAntigravityModelUnitPricing(
  modelId: string | undefined,
  observedAt = Date.now(),
): WakeModelPricing | null {
  const rates = resolveAntigravityApiRates(
    modelId,
    { inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 },
    observedAt,
  );
  return rates ? { input: rates.input, output: rates.output } : null;
}
