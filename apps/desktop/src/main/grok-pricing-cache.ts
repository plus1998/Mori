import fs from "node:fs/promises";
import path from "node:path";
import type { ModelCostRates, ParsedUsage } from "@eco/runtime";
import {
  GROK_API_PRICING_URL,
  isGrokApiPricing,
  parseGrokApiPricing,
  resolveGrokApiRates,
  type GrokApiPricing,
} from "./grok-api-pricing";

const GROK_PRICING_CACHE_VERSION = 1;
const DEFAULT_FETCH_TIMEOUT_MS = 20_000;

interface GrokPricingCacheDocument {
  version: number;
  sourceUrl: string;
  fetchedAt?: number;
  lastError?: string;
  knownModelIds: string[];
  pricing: Record<string, GrokApiPricing>;
}

export interface GrokPricingCacheOptions {
  cachePath: string;
  pricingUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  fetchTimeoutMs?: number;
}

export interface GrokPricingSyncResult {
  refreshed: boolean;
  newModelIds: string[];
}

function uniqueNormalizedModelIds(modelIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of modelIds) {
    const id = raw.trim().toLowerCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Persistent official pricing cache for Grok models.
 * Mirrors `AntigravityPricingCache`: never refetches on a timer/TTL — only
 * fetches when uninitialized, when a previously unseen model ID appears, or
 * when a prior fetch failed while some reported models still lack prices.
 */
export class GrokPricingCache {
  private readonly pricingUrl: string;
  private readonly fetchTimeoutMs: number;
  private readonly now: () => number;
  private document: GrokPricingCacheDocument | undefined;
  private loading: Promise<GrokPricingCacheDocument> | undefined;
  private fetching: Promise<Record<string, GrokApiPricing>> | undefined;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: GrokPricingCacheOptions) {
    this.pricingUrl = options.pricingUrl?.trim() || GROK_API_PRICING_URL;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Read-only lookup against the cached official pricing snapshot.
   * Billing paths never block on network requests.
   */
  async resolveApiRates(
    modelId: string | undefined,
    usage: ParsedUsage,
    isAggregate = false,
  ): Promise<ModelCostRates | null> {
    if (!modelId?.trim()) return null;
    const document = await this.ensureDocument();
    const pricing = document.pricing[modelId.trim().toLowerCase()];
    return resolveGrokApiRates(pricing, usage, isAggregate);
  }

  /** Ensure official pricing has been fetched and cached at least once. */
  async ensureLoaded(): Promise<Record<string, GrokApiPricing>> {
    const document = await this.ensureDocument();
    if (document.fetchedAt !== undefined) {
      return structuredClone(document.pricing);
    }
    return this.fetchAndPersist(document, []);
  }

  /**
   * Synchronize official Grok pricing only when cache is uninitialized,
   * when any previously unseen model ID appears, or when a prior fetch failed
   * while some reported models still lack cached prices.
   */
  async syncForModels(modelIds: readonly string[]): Promise<GrokPricingSyncResult> {
    const document = await this.ensureDocument();
    const normalizedIds = uniqueNormalizedModelIds(modelIds);
    const knownSet = new Set(document.knownModelIds);
    const newModelIds = normalizedIds.filter((id) => !knownSet.has(id));
    const hasUnpricedModel = normalizedIds.some((id) => !document.pricing[id]);
    const needsFetch =
      document.fetchedAt === undefined ||
      newModelIds.length > 0 ||
      (document.lastError !== undefined && hasUnpricedModel);

    if (!needsFetch) {
      return { refreshed: false, newModelIds: [] };
    }

    await this.fetchAndPersist(document, normalizedIds);
    return { refreshed: true, newModelIds };
  }

  private async ensureDocument(): Promise<GrokPricingCacheDocument> {
    if (this.document) return this.document;
    if (this.loading) return this.loading;
    this.loading = this.loadFromDisk()
      .then((doc) => {
        this.document = doc;
        return doc;
      })
      .finally(() => {
        this.loading = undefined;
      });
    return this.loading;
  }

  private async loadFromDisk(): Promise<GrokPricingCacheDocument> {
    const empty = (): GrokPricingCacheDocument => ({
      version: GROK_PRICING_CACHE_VERSION,
      sourceUrl: this.pricingUrl,
      knownModelIds: [],
      pricing: {},
    });
    try {
      const raw = await fs.readFile(this.options.cachePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        const pricing: Record<string, GrokApiPricing> = {};
        if (record.pricing && typeof record.pricing === "object" && !Array.isArray(record.pricing)) {
          for (const [modelId, value] of Object.entries(record.pricing as Record<string, unknown>)) {
            if (isGrokApiPricing(value)) {
              pricing[modelId.trim().toLowerCase()] = value;
            }
          }
        }
        const knownModelIds = Array.isArray(record.knownModelIds)
          ? uniqueNormalizedModelIds(
              record.knownModelIds.filter((item): item is string => typeof item === "string"),
            )
          : [];
        return {
          version: GROK_PRICING_CACHE_VERSION,
          sourceUrl: typeof record.sourceUrl === "string" && record.sourceUrl ? record.sourceUrl : this.pricingUrl,
          ...(typeof record.fetchedAt === "number" && Number.isFinite(record.fetchedAt)
            ? { fetchedAt: record.fetchedAt }
            : {}),
          ...(typeof record.lastError === "string" && record.lastError ? { lastError: record.lastError } : {}),
          knownModelIds,
          pricing,
        };
      }
    } catch {
      // Missing or unreadable cache initializes empty; explicit fetch records errors.
    }
    return empty();
  }

  private async fetchAndPersist(
    document: GrokPricingCacheDocument,
    observedModelIds: readonly string[],
  ): Promise<Record<string, GrokApiPricing>> {
    if (!this.fetching) {
      this.fetching = this.runFetch(document, observedModelIds).finally(() => {
        this.fetching = undefined;
      });
    } else if (observedModelIds.length > 0) {
      const pricing = await this.fetching;
      await this.recordKnownModelIds(document, observedModelIds);
      return structuredClone(pricing);
    }
    return structuredClone(await this.fetching);
  }

  private async runFetch(
    document: GrokPricingCacheDocument,
    observedModelIds: readonly string[],
  ): Promise<Record<string, GrokApiPricing>> {
    const fetcher = this.options.fetchImpl ?? globalThis.fetch;
    try {
      const response = await fetcher(this.pricingUrl, {
        signal: AbortSignal.timeout(this.fetchTimeoutMs),
      });
      if (!response.ok) {
        throw new Error(`Grok 官方定价页请求失败（HTTP ${response.status}）。`);
      }
      const markdown = await response.text();
      const pricing = parseGrokApiPricing(markdown);
      const knownSet = new Set(document.knownModelIds);
      for (const id of Object.keys(pricing)) knownSet.add(id);
      for (const id of observedModelIds) knownSet.add(id);
      document.sourceUrl = this.pricingUrl;
      document.fetchedAt = this.now();
      document.pricing = pricing;
      document.knownModelIds = [...knownSet];
      delete document.lastError;
      await this.persist(document);
      return pricing;
    } catch (error) {
      document.lastError = error instanceof Error ? error.message : String(error);
      await this.persist(document).catch(() => {});
      throw error;
    }
  }

  private async recordKnownModelIds(
    document: GrokPricingCacheDocument,
    observedModelIds: readonly string[],
  ): Promise<void> {
    const knownSet = new Set(document.knownModelIds);
    let changed = false;
    for (const id of observedModelIds) {
      if (!knownSet.has(id)) {
        knownSet.add(id);
        changed = true;
      }
    }
    if (!changed) return;
    document.knownModelIds = [...knownSet];
    await this.persist(document);
  }

  private persist(document: GrokPricingCacheDocument): Promise<void> {
    const payload = JSON.stringify(document, null, 2);
    const next = this.persistChain.then(async () => {
      const dir = path.dirname(this.options.cachePath);
      await fs.mkdir(dir, { recursive: true });
      const tempPath = `${this.options.cachePath}.${process.pid}.${this.now()}.tmp`;
      await fs.writeFile(tempPath, payload, "utf8");
      await fs.rename(tempPath, this.options.cachePath);
    });
    this.persistChain = next.catch(() => {});
    return next;
  }
}
