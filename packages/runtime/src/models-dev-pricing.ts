import type { ModelCostRates } from "./billing";

const MODELS_DEV_API_URL = "https://models.dev/api.json";

/** Short aliases used in provider configs → models.dev family prefix. */
const MODEL_ALIASES: Record<string, string[]> = {
  sonnet: ["claude-sonnet"],
  opus: ["claude-opus"],
  haiku: ["claude-haiku"],
};

export interface ModelsDevProviderEntry {
  id: string;
  npm?: string;
  api?: string;
  name?: string;
  doc?: string;
  models: Record<string, ModelsDevModelEntry>;
}

export type ModelsDevProviderTier = "official" | "openrouter" | "other";

const PROVIDER_TIER_RANK: Record<ModelsDevProviderTier, number> = {
  official: 0,
  openrouter: 1,
  other: 2,
};

/** First-party labs that publish via OpenAI-compatible APIs in models.dev. */
const OFFICIAL_OPENAI_COMPATIBLE_PROVIDER_IDS = new Set([
  "alibaba",
  "alibaba-cn",
  "alibaba-coding-plan",
  "alibaba-coding-plan-cn",
  "deepseek",
  "inception",
  "llama",
  "moonshotai",
  "moonshotai-cn",
  "stepfun",
  "stepfun-ai",
  "upstage",
  "zai",
  "zai-coding-plan",
  "zhipuai",
  "zhipuai-coding-plan",
]);

export function isOpenRouterModelsDevProvider(
  providerKey: string,
  provider?: Pick<ModelsDevProviderEntry, "npm">,
): boolean {
  if (providerKey.trim().toLowerCase() === "openrouter") {
    return true;
  }
  return provider?.npm?.trim() === "@openrouter/ai-sdk-provider";
}

export function isOfficialModelsDevProvider(providerKey: string, provider: ModelsDevProviderEntry): boolean {
  if (isOpenRouterModelsDevProvider(providerKey, provider)) {
    return false;
  }
  const npm = provider.npm?.trim();
  if (!npm) {
    return true;
  }
  if (npm !== "@ai-sdk/openai-compatible") {
    return true;
  }
  return OFFICIAL_OPENAI_COMPATIBLE_PROVIDER_IDS.has(providerKey);
}

export function classifyModelsDevProvider(
  providerKey: string,
  provider: ModelsDevProviderEntry,
): ModelsDevProviderTier {
  if (isOpenRouterModelsDevProvider(providerKey, provider)) {
    return "openrouter";
  }
  return isOfficialModelsDevProvider(providerKey, provider) ? "official" : "other";
}

export function filterOfficialModelsDevProviders(catalog: ModelsDevCatalog): ModelsDevCatalog {
  const filtered: ModelsDevCatalog = {};
  for (const [providerKey, provider] of Object.entries(catalog)) {
    if (isOfficialModelsDevProvider(providerKey, provider)) {
      filtered[providerKey] = provider;
    }
  }
  return filtered;
}

/**
 * Ordered list of catalog providers to search:
 * explicit `providerHint` first (when present), then official providers,
 * then OpenRouter, then all other providers.
 */
export function getOrderedModelsDevProviders(
  catalog: ModelsDevCatalog,
  providerHint: string | null,
): Array<[string, ModelsDevProviderEntry]> {
  const ordered: Array<[string, ModelsDevProviderEntry]> = [];
  const seen = new Set<string>();

  if (providerHint && catalog[providerHint]) {
    ordered.push([providerHint, catalog[providerHint]!]);
    seen.add(providerHint);
  }

  const official: Array<[string, ModelsDevProviderEntry]> = [];
  const openrouter: Array<[string, ModelsDevProviderEntry]> = [];
  const other: Array<[string, ModelsDevProviderEntry]> = [];

  for (const [providerKey, provider] of Object.entries(catalog)) {
    if (seen.has(providerKey)) {
      continue;
    }
    const tier = classifyModelsDevProvider(providerKey, provider);
    if (tier === "official") {
      official.push([providerKey, provider]);
    } else if (tier === "openrouter") {
      openrouter.push([providerKey, provider]);
    } else {
      other.push([providerKey, provider]);
    }
  }

  return [...ordered, ...official, ...openrouter, ...other];
}

export interface ModelsDevModelEntry {
  id: string;
  name?: string;
  attachment?: boolean;
  reasoning?: boolean;
  modalities?: {
    input?: string[];
    output?: string[];
  };
  limit?: {
    context?: number;
    output?: number;
  };
  cost?: {
    input?: number;
    output?: number;
    cache_read?: number;
    cache_write?: number;
  };
}

export type ModelsDevCatalog = Record<string, ModelsDevProviderEntry>;

export interface ModelPricingLookup {
  providerKey: string;
  modelId: string;
  rates: ModelCostRates;
  displayName?: string;
}

export function resolveProviderKeyFromBaseUrl(baseUrl: string): string | null {
  const normalized = baseUrl.trim().toLowerCase().replace(/\/+$/, "");
  if (normalized.includes("api.anthropic.com")) {
    return "anthropic";
  }
  if (normalized.includes("openrouter.ai")) {
    return "openrouter";
  }
  if (normalized.includes("generativelanguage.googleapis.com") || normalized.includes("googleapis.com")) {
    return "google";
  }
  if (normalized.includes("api.openai.com")) {
    return "openai";
  }
  if (normalized.includes("api.deepseek.com")) {
    return "deepseek";
  }
  if (normalized.includes("api.mistral.ai")) {
    return "mistral";
  }
  if (normalized.includes("api.groq.com")) {
    return "groq";
  }
  if (normalized.includes("api.x.ai")) {
    return "xai";
  }
  return null;
}

export function extractRatesFromModelEntry(entry: ModelsDevModelEntry): ModelCostRates | null {
  const cost = entry.cost;
  if (!cost || typeof cost.input !== "number" || typeof cost.output !== "number") {
    return null;
  }
  return {
    input: cost.input,
    output: cost.output,
    ...(typeof cost.cache_read === "number" && { cacheRead: cost.cache_read }),
    ...(typeof cost.cache_write === "number" && { cacheWrite: cost.cache_write }),
  };
}

/**
 * Alternate model ids to try against models.dev (gateway naming differs from Anthropic API).
 */
export function expandModelLookupCandidates(modelId: string, providerHint: string | null): string[] {
  const trimmed = modelId.trim();
  if (!trimmed) {
    return [];
  }
  const candidates = new Set<string>([trimmed]);

  // API: claude-opus-4-7 · OpenRouter catalog: anthropic/claude-opus-4.7
  const dotVersion = trimmed.replace(/^(.*-)(\d+)-(\d+)$/, "$1$2.$3");
  if (dotVersion !== trimmed) {
    candidates.add(dotVersion);
  }

  if (providerHint === "openrouter" && !trimmed.includes("/")) {
    candidates.add(`anthropic/${trimmed}`);
    if (dotVersion !== trimmed) {
      candidates.add(`anthropic/${dotVersion}`);
    }
  }

  return [...candidates];
}

/**
 * Shared prioritized lookup across catalog providers:
 * explicit `providerHint` first (when present), then official providers,
 * then OpenRouter, then all other providers.
 *
 * Runs strict matching (exact, case-insensitive, alias, and OpenRouter
 * vendor-prefix suffix) across the priority order before falling back to fuzzy
 * substring matching, so a fuzzy hit in an earlier tier cannot shadow an exact
 * match in a later tier.
 */
export function lookupModelInCatalog<T>(
  catalog: ModelsDevCatalog,
  providerHint: string | null,
  modelId: string,
  extract: (entry: ModelsDevModelEntry) => T | null,
): { providerKey: string; value: T } | null {
  const trimmed = modelId.trim();
  if (!trimmed) {
    return null;
  }

  const orderedProviders = getOrderedModelsDevProviders(catalog, providerHint);
  const baseCandidates = expandModelLookupCandidates(trimmed, null);
  const openRouterCandidates = expandModelLookupCandidates(trimmed, "openrouter");

  const getCandidatesForProvider = (
    providerKey: string,
    provider: ModelsDevProviderEntry,
  ): string[] =>
    isOpenRouterModelsDevProvider(providerKey, provider) ? openRouterCandidates : baseCandidates;

  for (const [providerKey, provider] of orderedProviders) {
    const candidates = getCandidatesForProvider(providerKey, provider);
    for (const candidate of candidates) {
      const value = findStrictMatchInProvider(provider, candidate, extract);
      if (value !== null) {
        return { providerKey, value };
      }
    }
    if (isOpenRouterModelsDevProvider(providerKey, provider)) {
      for (const candidate of candidates) {
        const value = findVendorSuffixMatchInProvider(provider, candidate, extract);
        if (value !== null) {
          return { providerKey, value };
        }
      }
    }
  }

  for (const [providerKey, provider] of orderedProviders) {
    for (const candidate of getCandidatesForProvider(providerKey, provider)) {
      const value = findFuzzyMatchInProvider(provider, candidate, extract);
      if (value !== null) {
        return { providerKey, value };
      }
    }
  }

  return null;
}

export function lookupModelCostInCatalog(
  catalog: ModelsDevCatalog,
  providerHint: string | null,
  modelId: string,
): ModelPricingLookup | null {
  const result = lookupModelInCatalog(catalog, providerHint, modelId, matchFromEntry);
  return result ? buildPricingLookup(result.providerKey, result.value) : null;
}

function buildPricingLookup(
  providerKey: string,
  match: { modelId: string; rates: ModelCostRates; displayName?: string },
): ModelPricingLookup {
  return {
    providerKey,
    modelId: match.modelId,
    rates: match.rates,
    ...(match.displayName && { displayName: match.displayName }),
  };
}

export function findModelEntryByKey(
  catalog: ModelsDevCatalog,
  providerKey: string,
  modelId: string,
): { providerKey: string; entry: ModelsDevModelEntry } | null {
  const provider = catalog[providerKey];
  if (!provider) {
    return null;
  }
  const exact = provider.models[modelId];
  if (exact) {
    return { providerKey, entry: exact };
  }
  const lower = modelId.trim().toLowerCase();
  if (!lower) {
    return null;
  }
  for (const entry of Object.values(provider.models)) {
    if (entry.id.toLowerCase() === lower) {
      return { providerKey, entry };
    }
  }
  return null;
}

export function lookupModelCostByKey(
  catalog: ModelsDevCatalog,
  providerKey: string,
  modelId: string,
): ModelPricingLookup | null {
  const found = findModelEntryByKey(catalog, providerKey, modelId);
  if (!found) {
    return null;
  }
  const matched = matchFromEntry(found.entry);
  if (!matched) {
    return null;
  }
  return buildPricingLookup(found.providerKey, matched);
}

export interface ModelsDevCatalogModelOption {
  providerKey: string;
  modelId: string;
  displayName: string;
}

export function listModelsDevCatalogOptions(catalog: ModelsDevCatalog): ModelsDevCatalogModelOption[] {
  const options: Array<ModelsDevCatalogModelOption & { tierRank: number }> = [];
  for (const [providerKey, provider] of Object.entries(catalog)) {
    const tierRank = PROVIDER_TIER_RANK[classifyModelsDevProvider(providerKey, provider)];
    for (const entry of Object.values(provider.models)) {
      options.push({
        providerKey,
        modelId: entry.id,
        displayName: entry.name?.trim() || entry.id,
        tierRank,
      });
    }
  }
  return options
    .sort((left, right) => {
      if (left.tierRank !== right.tierRank) {
        return left.tierRank - right.tierRank;
      }
      const leftLabel = `${left.providerKey}/${left.displayName}`;
      const rightLabel = `${right.providerKey}/${right.displayName}`;
      return leftLabel.localeCompare(rightLabel);
    })
    .map(({ providerKey, modelId, displayName }) => ({ providerKey, modelId, displayName }));
}

function matchFromEntry(entry: ModelsDevModelEntry): {
  modelId: string;
  rates: ModelCostRates;
  displayName?: string;
} | null {
  const rates = extractRatesFromModelEntry(entry);
  if (!rates) {
    return null;
  }
  return {
    modelId: entry.id,
    rates,
    ...(entry.name && { displayName: entry.name }),
  };
}

function findStrictMatchInProvider<T>(
  provider: ModelsDevProviderEntry,
  modelId: string,
  extract: (entry: ModelsDevModelEntry) => T | null,
): T | null {
  const exact = provider.models[modelId];
  if (exact) {
    const matched = extract(exact);
    if (matched !== null) {
      return matched;
    }
  }

  const lower = modelId.toLowerCase();
  for (const entry of Object.values(provider.models)) {
    if (entry.id.toLowerCase() === lower) {
      const matched = extract(entry);
      if (matched !== null) {
        return matched;
      }
    }
  }

  const aliasPrefixes = MODEL_ALIASES[lower];
  if (aliasPrefixes) {
    const candidates = Object.values(provider.models)
      .filter((entry) => aliasPrefixes.some((prefix) => entry.id.toLowerCase().includes(prefix)))
      .sort((a, b) => b.id.localeCompare(a.id));
    for (const entry of candidates) {
      const matched = extract(entry);
      if (matched !== null) {
        return matched;
      }
    }
  }

  return null;
}

function findVendorSuffixMatchInProvider<T>(
  provider: ModelsDevProviderEntry,
  modelId: string,
  extract: (entry: ModelsDevModelEntry) => T | null,
): T | null {
  const lower = modelId.toLowerCase();
  if (lower.includes("/")) {
    return null;
  }
  for (const entry of Object.values(provider.models)) {
    const entryLower = entry.id.toLowerCase();
    const slashIndex = entryLower.lastIndexOf("/");
    if (slashIndex !== -1 && entryLower.slice(slashIndex + 1) === lower) {
      const matched = extract(entry);
      if (matched !== null) {
        return matched;
      }
    }
  }
  return null;
}

function findFuzzyMatchInProvider<T>(
  provider: ModelsDevProviderEntry,
  modelId: string,
  extract: (entry: ModelsDevModelEntry) => T | null,
): T | null {
  const lower = modelId.toLowerCase();
  const fuzzy = Object.values(provider.models)
    .filter((entry) => entry.id.toLowerCase().includes(lower) || lower.includes(entry.id.toLowerCase()))
    .sort((a, b) => b.id.length - a.id.length);
  for (const entry of fuzzy) {
    const matched = extract(entry);
    if (matched !== null) {
      return matched;
    }
  }

  return null;
}

export function parseModelsDevCatalog(payload: unknown): ModelsDevCatalog {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {};
  }
  return payload as ModelsDevCatalog;
}

export async function fetchModelsDevCatalog(
  fetchImpl: typeof fetch = fetch,
  url = MODELS_DEV_API_URL,
): Promise<ModelsDevCatalog> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`models.dev fetch failed: ${response.status}`);
  }
  const payload = (await response.json()) as unknown;
  return parseModelsDevCatalog(payload);
}

export interface ModelPricingSummary {
  modelLabel: string;
  inputPerM: number;
  outputPerM: number;
  cacheReadPerM?: number;
  cacheWritePerM?: number;
}

/** Compact USD rate for per-million token display (e.g. $5, $0.5, $6.25). */
export function formatRatePerMillion(usd: number): string {
  if (!Number.isFinite(usd)) {
    return "$?";
  }
  const text =
    usd >= 10 ? usd.toFixed(0) : Number.isInteger(usd) ? String(usd) : usd.toFixed(2).replace(/\.?0+$/, "");
  return `$${text}`;
}

export function buildModelPricingSummary(lookup: ModelPricingLookup): ModelPricingSummary {
  const { input, output, cacheRead, cacheWrite } = lookup.rates;
  return {
    modelLabel: lookup.displayName ?? lookup.modelId,
    inputPerM: input,
    outputPerM: output,
    ...(cacheRead !== undefined && { cacheReadPerM: cacheRead }),
    ...(cacheWrite !== undefined && { cacheWritePerM: cacheWrite }),
  };
}

/** Plain-text summary for tooltips and logs. */
export function formatModelPricingLabel(lookup: ModelPricingLookup): string {
  const summary = buildModelPricingSummary(lookup);
  const parts = [
    `输入 ${formatRatePerMillion(summary.inputPerM)}/M`,
    `输出 ${formatRatePerMillion(summary.outputPerM)}/M`,
  ];
  if (summary.cacheReadPerM !== undefined) {
    parts.push(`缓存读 ${formatRatePerMillion(summary.cacheReadPerM)}/M`);
  }
  if (summary.cacheWritePerM !== undefined) {
    parts.push(`缓存写 ${formatRatePerMillion(summary.cacheWritePerM)}/M`);
  }
  return `${summary.modelLabel} · ${parts.join(" · ")}`;
}
