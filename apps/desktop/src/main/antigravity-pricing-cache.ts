import fs from "node:fs/promises";
import path from "node:path";
import type { ModelCostRates, ParsedUsage } from "@eco/runtime";
import type { WakeModelPricing } from "../shared/account-wake-model";
import {
  isAntigravityApiPricing,
  lookupAntigravityApiPricing,
  normalizeAntigravityPricingModelKey,
  resolveAntigravityApiRates,
  resolveAntigravityModelUnitPricing,
  type AntigravityApiPricing,
} from "../shared/antigravity-api-pricing";
import {
  GOOGLE_MODEL_GARDEN_PARTNER_PRICING_URL,
  GOOGLE_MODEL_GARDEN_PRICING_URL,
  mergeAntigravityPricingMaps,
  parseGoogleModelGardenPartnerPricing,
  parseGoogleModelGardenPricing,
} from "./antigravity-api-pricing";

const ANTIGRAVITY_PRICING_CACHE_VERSION = 1;
const DEFAULT_FETCH_TIMEOUT_MS = 20_000;

interface AntigravityPricingCacheDocument {
  version: number;
  sourceUrls: string[];
  fetchedAt?: number;
  lastError?: string;
  knownModelIds: string[];
  pricing: Record<string, AntigravityApiPricing>;
}

export interface AntigravityPricingCacheOptions {
  cachePath: string;
  pricingUrl?: string;
  partnerPricingUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  fetchTimeoutMs?: number;
}

export interface AntigravityPricingSyncResult {
  refreshed: boolean;
  newModelIds: string[];
}

export class AntigravityPricingCache {
  private readonly pricingUrl: string;
  private readonly partnerPricingUrl: string;
  private readonly fetchTimeoutMs: number;
  private readonly now: () => number;
  private document: AntigravityPricingCacheDocument | undefined;
  private loading: Promise<AntigravityPricingCacheDocument> | undefined;
  private fetching: Promise<Record<string, AntigravityApiPricing>> | undefined;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: AntigravityPricingCacheOptions) {
    this.pricingUrl = options.pricingUrl?.trim() || GOOGLE_MODEL_GARDEN_PRICING_URL;
    this.partnerPricingUrl =
      options.partnerPricingUrl?.trim() || GOOGLE_MODEL_GARDEN_PARTNER_PRICING_URL;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
  }

  /**
   * Synchronize official Model Garden pricing when cache is uninitialized,
   * when Antigravity reports any previously unseen model ID, or when a prior
   * pricing fetch failed while some reported models still lack cached prices.
   */
  async syncForModels(modelIds: readonly string[]): Promise<AntigravityPricingSyncResult> {
    const document = await this.ensureDocument();
    const normalizedIds = uniqueNormalizedModelIds(modelIds);
    const knownSet = new Set(document.knownModelIds);
    const newModelIds = normalizedIds.filter((id) => !knownSet.has(id));
    const hasUnpricedModel = normalizedIds.some(
      (id) => !lookupAntigravityApiPricing(document.pricing, id),
    );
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

  /**
   * Ensure official pricing has been fetched and cached at least once.
   * Reuses disk cache without network calls once fetched; throws explicitly on failure.
   */
  async ensureLoaded(): Promise<Record<string, AntigravityApiPricing>> {
    const document = await this.ensureDocument();
    if (document.fetchedAt !== undefined) {
      return structuredClone(document.pricing);
    }
    return this.fetchAndPersist(document, []);
  }

  /** Read only cached pricing; billing paths never initiate network requests. */
  async resolveApiRates(
    modelId: string | undefined,
    usage: ParsedUsage,
    observedAt: number,
    isAggregate = false,
  ): Promise<ModelCostRates | null> {
    const document = await this.ensureDocument();
    const pricing = lookupAntigravityApiPricing(document.pricing, modelId);
    return resolveAntigravityApiRates(pricing, usage, observedAt, isAggregate);
  }

  async getPricing(modelId: string | undefined): Promise<AntigravityApiPricing | undefined> {
    const document = await this.ensureDocument();
    const pricing = lookupAntigravityApiPricing(document.pricing, modelId);
    return pricing ? structuredClone(pricing) : undefined;
  }

  async getAllCachedPricing(): Promise<Record<string, AntigravityApiPricing>> {
    const document = await this.ensureDocument();
    return structuredClone(document.pricing);
  }

  async resolveModelUnitPricing(
    modelId: string | undefined,
    observedAt = this.now(),
  ): Promise<WakeModelPricing | null> {
    const document = await this.ensureDocument();
    const pricing = lookupAntigravityApiPricing(document.pricing, modelId);
    return resolveAntigravityModelUnitPricing(pricing, observedAt);
  }

  async resolveModelUnitPricingEnsuringLoaded(
    modelId: string | undefined,
    observedAt = this.now(),
  ): Promise<WakeModelPricing | null> {
    const pricingMap = await this.ensureLoaded();
    const pricing = lookupAntigravityApiPricing(pricingMap, modelId);
    return resolveAntigravityModelUnitPricing(pricing, observedAt);
  }

  private async ensureDocument(): Promise<AntigravityPricingCacheDocument> {
    if (this.document) return this.document;
    if (!this.loading) {
      this.loading = this.loadFromDisk().finally(() => {
        this.loading = undefined;
      });
    }
    return this.loading;
  }

  private async loadFromDisk(): Promise<AntigravityPricingCacheDocument> {
    if (this.document) return this.document;
    const empty = (): AntigravityPricingCacheDocument => ({
      version: ANTIGRAVITY_PRICING_CACHE_VERSION,
      sourceUrls: [this.pricingUrl, this.partnerPricingUrl],
      knownModelIds: [],
      pricing: {},
    });

    let raw: string;
    try {
      raw = await fs.readFile(this.options.cachePath, "utf8");
    } catch (error) {
      if (!isNotFoundError(error)) throw error;
      this.document = empty();
      return this.document;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      this.document = empty();
      this.document.lastError = "本地 Antigravity 定价缓存已损坏，将在下次刷新模型时重新获取。";
      return this.document;
    }

    this.document = normalizeCachedDocument(parsed, [this.pricingUrl, this.partnerPricingUrl]);
    return this.document;
  }

  private async fetchAndPersist(
    document: AntigravityPricingCacheDocument,
    observedModelIds: readonly string[],
  ): Promise<Record<string, AntigravityApiPricing>> {
    if (!this.fetching) {
      this.fetching = this.runFetch(document, observedModelIds).finally(() => {
        this.fetching = undefined;
      });
    } else if (observedModelIds.length > 0) {
      // Wait for the in-flight fetch, then record the observed model IDs once it succeeds.
      const pricing = await this.fetching;
      await this.recordKnownModelIds(document, observedModelIds);
      return structuredClone(pricing);
    }
    return structuredClone(await this.fetching);
  }

  private async runFetch(
    document: AntigravityPricingCacheDocument,
    observedModelIds: readonly string[],
  ): Promise<Record<string, AntigravityApiPricing>> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs);
    try {
      const fetchHtml = async (url: string, label: string): Promise<string> => {
        const response = await fetchImpl(url, {
          headers: {
            accept: "text/html,application/xhtml+xml",
            "accept-language": "en-US,en;q=0.9",
          },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`${label}获取失败：HTTP ${response.status}`);
        }
        return response.text();
      };

      const [firstPartyHtml, partnerHtml] = await Promise.all([
        fetchHtml(this.pricingUrl, "Google Model Garden 官方定价页"),
        fetchHtml(this.partnerPricingUrl, "Google Model Garden Partner 官方定价页"),
      ]);

      const pricing = mergeAntigravityPricingMaps(
        parseGoogleModelGardenPricing(firstPartyHtml),
        parseGoogleModelGardenPartnerPricing(partnerHtml),
      );
      const fetchedAt = this.now();
      await this.serializePersist(async () => {
        const knownSet = new Set(document.knownModelIds);
        for (const id of observedModelIds) knownSet.add(id);
        const refreshed: AntigravityPricingCacheDocument = {
          version: ANTIGRAVITY_PRICING_CACHE_VERSION,
          sourceUrls: [this.pricingUrl, this.partnerPricingUrl],
          fetchedAt,
          knownModelIds: [...knownSet].sort(),
          pricing,
        };
        await this.persist(refreshed);
        Object.assign(document, refreshed);
        delete document.lastError;
      });
      return document.pricing;
    } catch (error) {
      controller.abort();
      const message = error instanceof Error ? error.message : String(error);
      await this.serializePersist(async () => {
        document.lastError = message;
        await this.persist(document);
      }).catch(() => {});
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async recordKnownModelIds(
    document: AntigravityPricingCacheDocument,
    observedModelIds: readonly string[],
  ): Promise<void> {
    if (observedModelIds.length === 0) return;
    await this.serializePersist(async () => {
      const knownSet = new Set(document.knownModelIds);
      let changed = false;
      for (const id of observedModelIds) {
        if (!knownSet.has(id)) {
          knownSet.add(id);
          changed = true;
        }
      }
      if (!changed) return;
      document.knownModelIds = [...knownSet].sort();
      await this.persist(document);
    });
  }

  private async serializePersist(operation: () => Promise<void>): Promise<void> {
    const run = this.persistChain.catch(() => {}).then(operation);
    this.persistChain = run;
    await run;
  }

  private async persist(document: AntigravityPricingCacheDocument): Promise<void> {
    await fs.mkdir(path.dirname(this.options.cachePath), { recursive: true });
    const tempPath = `${this.options.cachePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(document, null, 2), "utf8");
    await fs.rename(tempPath, this.options.cachePath);
  }
}

function uniqueNormalizedModelIds(modelIds: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of modelIds) {
    const normalized = normalizeAntigravityPricingModelKey(raw);
    if (normalized) seen.add(normalized);
  }
  return [...seen].sort();
}

function normalizeCachedDocument(
  value: unknown,
  sourceUrls: string[],
): AntigravityPricingCacheDocument {
  const document: AntigravityPricingCacheDocument = {
    version: ANTIGRAVITY_PRICING_CACHE_VERSION,
    sourceUrls,
    knownModelIds: [],
    pricing: {},
  };
  if (!isRecord(value) || value.version !== ANTIGRAVITY_PRICING_CACHE_VERSION) {
    return document;
  }
  if (typeof value.fetchedAt === "number" && Number.isFinite(value.fetchedAt)) {
    document.fetchedAt = value.fetchedAt;
  }
  if (typeof value.lastError === "string" && value.lastError.trim()) {
    document.lastError = value.lastError.trim();
  }
  if (Array.isArray(value.knownModelIds)) {
    document.knownModelIds = uniqueNormalizedModelIds(
      value.knownModelIds.filter((item): item is string => typeof item === "string"),
    );
  }
  if (isRecord(value.pricing)) {
    for (const [modelId, entry] of Object.entries(value.pricing)) {
      const normalized = normalizeAntigravityPricingModelKey(modelId);
      if (normalized && isAntigravityApiPricing(entry)) {
        document.pricing[normalized] = structuredClone(entry);
      }
    }
  }
  return document;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
