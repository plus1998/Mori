import type { ModelCostRates, ParsedUsage } from "@eco/runtime";
import type { WakeModelPricing } from "./account-wake-model";

/** Official API Standard token rates in USD per 1M tokens. Missing cache rates stay unknown. */
export interface AntigravityApiTokenRates {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** Optional UTC ms timestamp when cacheWrite billing takes effect. */
  cacheWriteStartsAt?: number;
}

/** One effective date window for a model's Standard API rates. */
export interface AntigravityApiPricingWindow {
  /** Inclusive UTC ms start timestamp when this pricing window starts. */
  startsAt?: number;
  /** Exclusive UTC ms end timestamp when this pricing window ends. */
  endsAtExclusive?: number;
  shortContext: AntigravityApiTokenRates;
  longContext?: AntigravityApiTokenRates;
  shortContextMaxInputTokens?: number;
}

/** Cached official pricing for an Antigravity model (zero hardcoded fallback rates). */
export interface AntigravityApiPricing {
  windows: AntigravityApiPricingWindow[];
}

/**
 * Unambiguous key normalization for looking up exact models in the cached pricing map.
 * Never strips variant suffixes such as `-preview`, `-lite`, `-cyber`, or `-orchestrator`,
 * and never infers prices across model families or versions.
 */
export function normalizeAntigravityPricingModelKey(modelId: string): string {
  let key = modelId.trim().toLowerCase();
  if (!key) return "";
  key = key.replace(/^(?:google|anthropic|openai|meta|mistral|xai|deepseek)\//, "");
  key = key.replace(/@default$/, "");
  key = key.replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  if (key.startsWith("claude-")) {
    // Normalize Anthropic version separators (`claude-opus-5.5` / `claude-opus-5_5` -> `claude-opus-5-5`).
    key = key.replace(/(?<=\d)[._](?=\d)/g, "-");
  }
  return key;
}

export function lookupAntigravityApiPricing(
  pricingMap: Readonly<Record<string, AntigravityApiPricing>> | undefined,
  modelId: string | undefined,
): AntigravityApiPricing | undefined {
  if (!pricingMap || !modelId) return undefined;
  const trimmed = modelId.trim();
  if (!trimmed) return undefined;
  if (Object.prototype.hasOwnProperty.call(pricingMap, trimmed)) {
    return pricingMap[trimmed];
  }
  const normalized = normalizeAntigravityPricingModelKey(trimmed);
  if (!normalized) return undefined;
  if (Object.prototype.hasOwnProperty.call(pricingMap, normalized)) {
    return pricingMap[normalized];
  }
  return undefined;
}

function selectPricingWindow(
  pricing: AntigravityApiPricing,
  observedAt: number,
): AntigravityApiPricingWindow | null {
  if (!Number.isFinite(observedAt)) return null;
  const matching = pricing.windows.filter(
    (window) =>
      (window.startsAt === undefined || observedAt >= window.startsAt) &&
      (window.endsAtExclusive === undefined || observedAt < window.endsAtExclusive),
  );
  // Require a single unambiguous matching window; never guess between overlapping ranges.
  if (matching.length !== 1) return null;
  return matching[0] ?? null;
}

/**
 * Resolve exact official API rates from cached Model Garden pricing.
 * Returns null whenever the model, date window, long-context tier, or cache rate is unknown.
 */
export function resolveAntigravityApiRates(
  pricing: AntigravityApiPricing | undefined,
  usage: ParsedUsage,
  observedAt: number,
  isAggregate = false,
): ModelCostRates | null {
  if (!pricing) return null;
  const window = selectPricingWindow(pricing, observedAt);
  if (!window) return null;

  const totalInput = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
  if (
    isAggregate &&
    window.shortContextMaxInputTokens !== undefined &&
    totalInput > window.shortContextMaxInputTokens
  ) {
    return null;
  }

  const rates =
    window.shortContextMaxInputTokens !== undefined && totalInput > window.shortContextMaxInputTokens
      ? window.longContext
      : window.shortContext;
  if (!rates) return null;

  if (usage.cacheReadTokens > 0 && rates.cacheRead === undefined) return null;
  if (usage.cacheCreationTokens > 0) {
    if (rates.cacheWrite === undefined) return null;
    if (rates.cacheWriteStartsAt !== undefined && observedAt < rates.cacheWriteStartsAt) return null;
  }

  return {
    input: rates.input,
    output: rates.output,
    ...(rates.cacheRead !== undefined && { cacheRead: rates.cacheRead }),
    ...(rates.cacheWrite !== undefined && { cacheWrite: rates.cacheWrite }),
  };
}

export function resolveAntigravityModelUnitPricing(
  pricing: AntigravityApiPricing | undefined,
  observedAt = Date.now(),
): WakeModelPricing | null {
  if (!pricing) return null;
  const window = selectPricingWindow(pricing, observedAt);
  if (!window) return null;
  return {
    input: window.shortContext.input,
    output: window.shortContext.output,
  };
}

/** Reject corrupted or unknown cache entries rather than accepting guessed defaults. */
export function isAntigravityApiPricing(value: unknown): value is AntigravityApiPricing {
  const validNumber = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  const validTimestamp = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  const validRates = (rates: unknown): rates is AntigravityApiTokenRates => {
    if (!rates || typeof rates !== "object" || Array.isArray(rates)) return false;
    const record = rates as Record<string, unknown>;
    return (
      validNumber(record.input) &&
      validNumber(record.output) &&
      (record.cacheRead === undefined || validNumber(record.cacheRead)) &&
      (record.cacheWrite === undefined || validNumber(record.cacheWrite)) &&
      (record.cacheWriteStartsAt === undefined || validTimestamp(record.cacheWriteStartsAt))
    );
  };
  const validWindow = (window: unknown): window is AntigravityApiPricingWindow => {
    if (!window || typeof window !== "object" || Array.isArray(window)) return false;
    const record = window as Record<string, unknown>;
    if (!validRates(record.shortContext)) return false;
    if (record.longContext !== undefined && !validRates(record.longContext)) return false;
    if (
      record.shortContextMaxInputTokens !== undefined &&
      (typeof record.shortContextMaxInputTokens !== "number" ||
        !Number.isFinite(record.shortContextMaxInputTokens) ||
        record.shortContextMaxInputTokens <= 0)
    ) {
      return false;
    }
    if (record.startsAt !== undefined && !validTimestamp(record.startsAt)) return false;
    if (record.endsAtExclusive !== undefined && !validTimestamp(record.endsAtExclusive)) return false;
    if (
      typeof record.startsAt === "number" &&
      typeof record.endsAtExclusive === "number" &&
      record.startsAt >= record.endsAtExclusive
    ) {
      return false;
    }
    return true;
  };

  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Array.isArray(record.windows) && record.windows.length > 0 && record.windows.every(validWindow);
}
