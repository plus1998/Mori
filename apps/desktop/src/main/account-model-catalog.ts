import fs from "node:fs/promises";
import path from "node:path";
import type { ModelCostRates, ParsedUsage } from "@eco/runtime";
import type { WakeModelPricing } from "../shared/account-wake-model";
import type {
  CodexApiPricing,
  CodexCatalogModelOrigin,
  CodexCatalogModelView,
  CodexModelCatalogStatusView,
} from "../shared/models";
import {
  isCodexApiPricing,
  OPENAI_API_PRICING_URL,
  parseOpenAiApiPricing,
  resolveOpenAiApiRates,
} from "./openai-api-pricing";

const ACCOUNT_MODEL_CATALOG_FETCH_TIMEOUT_MS = 15_000;
const ACCOUNT_MODEL_CATALOG_DOCUMENT_VERSION = 2;

interface CachedAccountModelList {
  models: CodexCatalogModelView[];
  fetchedAt: number;
}

interface AccountModelCatalogDocument {
  version: number;
  sourceUrl: string;
  fetchedAt?: number;
  lastError?: string;
  remote: CodexCatalogModelView[];
  manual: CodexCatalogModelView[];
  pricing: Record<string, CodexApiPricing>;
  pricingFetchedAt?: number;
  pricingLastError?: string;
  knownModelIds?: string[];
  accountModels?: Record<string, CachedAccountModelList>;
}

export interface AccountModelCatalogServiceOptions {
  cachePath: string;
  catalogName: string;
  sourceUrl: string;
  fetchModels: (signal: AbortSignal, accountId?: string) => Promise<CodexCatalogModelView[]>;
  pricingSourceUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  fetchTimeoutMs?: number;
  onContextWindowsChanged?: () => void;
}

export class AccountModelCatalogService {
  private readonly sourceUrl: string;
  private readonly pricingSourceUrl: string;
  private readonly fetchTimeoutMs: number;
  private readonly now: () => number;
  private document: AccountModelCatalogDocument | undefined;
  private loading: Promise<AccountModelCatalogDocument> | undefined;
  private pricingLoading: Promise<Record<string, CodexApiPricing>> | undefined;
  private readonly fetchingByKey = new Map<string, Promise<void>>();
  private persistChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: AccountModelCatalogServiceOptions) {
    this.sourceUrl = options.sourceUrl;
    this.pricingSourceUrl = options.pricingSourceUrl?.trim() || OPENAI_API_PRICING_URL;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? ACCOUNT_MODEL_CATALOG_FETCH_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
  }

  /** Synchronous settings snapshots use this after the startup disk read. */
  getLoadedDefaultModelId(): string | undefined {
    return this.document ? selectVisibleModels(this.document)[0]?.modelId : undefined;
  }

  /** Available after startup hydration; reads the current catalog without network I/O. */
  getLoadedModels(): CodexCatalogModelView[] {
    return this.document ? selectVisibleModels(this.document) : [];
  }

  /** Strict, already-cached account evidence for Codex routed roles. No shared or manually-added fallback. */
  getLoadedRemoteAccountModels(accountId: string): CodexCatalogModelView[] | undefined {
    const cached = this.document?.accountModels?.[accountId.trim()];
    return cached?.models.filter(entry => !entry.hidden && entry.origin === "remote")
      .map(entry => ({ ...entry, reasoningEfforts: [...entry.reasoningEfforts] }));
  }

  /** Visible models: non-hidden remote entries plus user-added ones, in Codex priority order. */
  async listModels(): Promise<CodexCatalogModelView[]> {
    const document = await this.ensureDocument();
    return selectVisibleModels(document);
  }

  /** Include hidden entries so persisted account threads keep their own window. */
  async listRuntimeModels(): Promise<CodexCatalogModelView[]> {
    const document = await this.ensureDocument();
    return [...document.remote, ...document.manual].map((model) => ({
      ...model,
      reasoningEfforts: [...model.reasoningEfforts],
    }));
  }

  /** Read only the manually refreshed official prices; billing never starts a network request. */
  async resolveApiRates(
    modelId: string,
    usage: ParsedUsage,
    isAggregate = false,
  ): Promise<ModelCostRates | null> {
    const document = await this.ensureDocument();
    return resolveOpenAiApiRates(document.pricing[modelId.trim()], usage, isAggregate);
  }

  /**
   * Ensure official API pricing has been fetched and cached at least once.
   * Returns cached pricing immediately when non-empty; throws on fetch/parse failure.
   */
  async ensurePricingLoaded(): Promise<Record<string, CodexApiPricing>> {
    const document = await this.ensureDocument();
    if (Object.keys(document.pricing).length > 0) {
      return structuredClone(document.pricing);
    }
    if (!this.pricingLoading) {
      this.pricingLoading = this.fetchPricingOnly(document).finally(() => {
        this.pricingLoading = undefined;
      });
    }
    return this.pricingLoading;
  }

  /** Read short-context input/output pricing for wake model selection, loading once if uncached. */
  async resolveShortContextPricing(modelId: string): Promise<WakeModelPricing | null> {
    const trimmed = modelId.trim();
    if (!trimmed) return null;
    const pricing = await this.ensurePricingLoaded();
    const entry = pricing[trimmed];
    if (!entry) return null;
    return {
      input: entry.shortContext.input,
      output: entry.shortContext.output,
    };
  }

  /** Force a network refresh. Throws when the catalog cannot be fetched or parsed. */
  async refresh(accountId?: string): Promise<CodexCatalogModelView[]> {
    const document = await this.ensureDocument();
    await this.fetchInto(document, accountId);
    return selectVisibleModels(document);
  }

  /**
   * Read per-account models from disk cache; fetches models and official pricing
   * automatically on the first uncached read or when `force` is true.
   */
  async listAccountModels(
    accountId: string,
    options?: { force?: boolean },
  ): Promise<{ models: CodexCatalogModelView[]; refreshed: boolean }> {
    const trimmed = accountId.trim();
    if (!trimmed) {
      throw new Error("Account ID is required.");
    }
    const document = await this.ensureDocument();
    const cached = document.accountModels?.[trimmed];
    if (!options?.force && cached && cached.models.length > 0) {
      return { models: selectAccountModels(document, cached.models), refreshed: false };
    }
    await this.fetchInto(document, trimmed);
    const updated = document.accountModels?.[trimmed];
    return {
      models: selectAccountModels(document, updated?.models ?? document.remote),
      refreshed: true,
    };
  }

  /** Clear one account's cached model list without discarding shared pricing or other accounts. */
  async clearAccountModels(accountId: string): Promise<boolean> {
    const trimmed = accountId.trim();
    if (!trimmed) return false;
    const document = await this.ensureDocument();
    let removed = false;
    await this.serializePersist(async () => {
      if (!document.accountModels?.[trimmed]) return;
      delete document.accountModels[trimmed];
      if (Object.keys(document.accountModels).length === 0) {
        delete document.accountModels;
      }
      await this.persist(document);
      removed = true;
    });
    return removed;
  }

  async getStatus(): Promise<CodexModelCatalogStatusView> {
    const document = await this.ensureDocument();
    const status: CodexModelCatalogStatusView = {
      sourceUrl: this.sourceUrl,
      remoteCount: document.remote.length,
      manualCount: document.manual.length,
      pricingSourceUrl: this.pricingSourceUrl,
    };
    if (document.pricingFetchedAt !== undefined) status.pricingFetchedAt = document.pricingFetchedAt;
    if (document.fetchedAt !== undefined) status.fetchedAt = document.fetchedAt;
    if (document.lastError) status.lastError = document.lastError;
    return status;
  }

  async addManualModel(input: { modelId: string; displayName?: string }): Promise<CodexCatalogModelView> {
    const modelId = input.modelId?.trim() ?? "";
    if (!modelId) {
      throw new Error("Model ID 不能为空。");
    }
    if (/\s/.test(modelId)) {
      throw new Error("Model ID 不能包含空格。");
    }
    const document = await this.ensureDocument();
    const existing = [...document.remote, ...document.manual].find((entry) => entry.modelId === modelId);
    if (existing) {
      throw new Error(
        existing.origin === "remote"
          ? `${modelId} 已存在于 ${this.options.catalogName} 模型目录中。`
          : `${modelId} 已在手动添加的模型中。`,
      );
    }
    const entry: CodexCatalogModelView = {
      modelId,
      displayName: input.displayName?.trim() || modelId,
      reasoningEfforts: [],
      hidden: false,
      origin: "manual",
    };
    await this.serializePersist(async () => {
      document.manual.push(entry);
      await this.persist(document);
    });
    return { ...entry };
  }

  /** Manual entries only: remote entries follow the upstream catalog and cannot be deleted. */
  async removeManualModel(modelId: string): Promise<boolean> {
    const trimmed = modelId.trim();
    const document = await this.ensureDocument();
    let removed = false;
    await this.serializePersist(async () => {
      const index = document.manual.findIndex((entry) => entry.modelId === trimmed);
      if (index < 0) return;
      document.manual.splice(index, 1);
      await this.persist(document);
      removed = true;
    });
    return removed;
  }

  private async ensureDocument(): Promise<AccountModelCatalogDocument> {
    if (this.document) {
      return this.document;
    }
    if (!this.loading) {
      this.loading = this.loadFromDisk().finally(() => {
        this.loading = undefined;
      });
    }
    return this.loading;
  }

  private async loadFromDisk(): Promise<AccountModelCatalogDocument> {
    if (this.document) {
      return this.document;
    }
    const empty = (): AccountModelCatalogDocument => ({
      version: ACCOUNT_MODEL_CATALOG_DOCUMENT_VERSION,
      sourceUrl: this.sourceUrl,
      remote: [],
      manual: [],
      pricing: {},
    });

    let raw: string;
    try {
      raw = await fs.readFile(this.options.cachePath, "utf8");
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
      this.document = empty();
      return this.document;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      this.document = empty();
      this.document.lastError = `本地 ${this.options.catalogName} 模型缓存已损坏，请手动刷新。`;
      return this.document;
    }

    this.document = normalizeCachedDocument(parsed, this.sourceUrl);
    return this.document;
  }

  private async fetchInto(document: AccountModelCatalogDocument, accountId?: string): Promise<void> {
    const key = accountId?.trim() ?? "";
    const existing = this.fetchingByKey.get(key);
    if (existing) return existing;
    const request = this.fetchAndPersist(document, key || undefined);
    this.fetchingByKey.set(key, request);
    try {
      await request;
    } finally {
      if (this.fetchingByKey.get(key) === request) this.fetchingByKey.delete(key);
    }
  }

  private async fetchPricingOnly(document: AccountModelCatalogDocument): Promise<Record<string, CodexApiPricing>> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs);
    try {
      const response = await fetchImpl(this.pricingSourceUrl, {
        headers: { accept: "text/markdown" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`官方 API 价格获取失败：HTTP ${response.status}`);
      }
      const pricingMarkdown = await response.text();
      const pricing = parseOpenAiApiPricing(pricingMarkdown);
      const fetchedAt = this.now();
      await this.serializePersist(async () => {
        const knownSet = collectKnownModelIds(document);
        for (const id of Object.keys(pricing)) knownSet.add(id);
        const refreshed: AccountModelCatalogDocument = {
          ...document,
          pricing,
          pricingFetchedAt: fetchedAt,
          knownModelIds: [...knownSet],
        };
        delete refreshed.pricingLastError;
        await this.persist(refreshed);
        Object.assign(document, refreshed);
        delete document.pricingLastError;
      });
      return structuredClone(document.pricing);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.serializePersist(async () => {
        document.pricingLastError = message;
        await this.persist(document);
      });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchAndPersist(document: AccountModelCatalogDocument, accountId?: string): Promise<void> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs);
    let attemptingPricing = false;
    try {
      const read = async (url: string, accept: string, label: string) => {
        const response = await fetchImpl(url, { headers: { accept }, signal: controller.signal });
        if (!response.ok) throw new Error(`${label}获取失败：HTTP ${response.status}`);
        return response.text();
      };
      const remote = await this.options.fetchModels(controller.signal, accountId);
      const knownSet = collectKnownModelIds(document);
      const hasNewModel = remote.some((model) => !knownSet.has(model.modelId));
      const hasUnpricedModel = remote.some((model) => !document.pricing[model.modelId]);
      const needsPricingFetch =
        document.pricingFetchedAt === undefined ||
        Object.keys(document.pricing).length === 0 ||
        hasNewModel ||
        (document.pricingLastError !== undefined && hasUnpricedModel);

      let pricing = document.pricing;
      let pricingFetchedAt = document.pricingFetchedAt;
      const fetchedAt = this.now();
      if (needsPricingFetch) {
        attemptingPricing = true;
        const pricingMarkdown = await read(this.pricingSourceUrl, "text/markdown", "官方 API 价格");
        pricing = parseOpenAiApiPricing(pricingMarkdown);
        pricingFetchedAt = fetchedAt;
      }

      let contextChanged = false;
      await this.serializePersist(async () => {
        const windows = (models: readonly CodexCatalogModelView[]) =>
          JSON.stringify(models.map((model) => [model.modelId, model.contextWindow]).sort());
        contextChanged = windows(document.remote) !== windows(remote);
        const accountModels = accountId
          ? {
              ...(document.accountModels ?? {}),
              [accountId]: { models: remote, fetchedAt },
            }
          : document.accountModels;
        for (const model of remote) knownSet.add(model.modelId);
        if (needsPricingFetch) {
          for (const id of Object.keys(pricing)) knownSet.add(id);
        }
        const refreshed: AccountModelCatalogDocument = {
          ...document,
          remote,
          pricing,
          fetchedAt,
          knownModelIds: [...knownSet],
          ...(pricingFetchedAt !== undefined ? { pricingFetchedAt } : {}),
          ...(accountModels ? { accountModels } : {}),
        };
        delete refreshed.lastError;
        if (needsPricingFetch) delete refreshed.pricingLastError;
        await this.persist(refreshed);
        Object.assign(document, refreshed);
        delete document.lastError;
        if (needsPricingFetch) delete document.pricingLastError;
      });
      if (contextChanged) this.options.onContextWindowsChanged?.();
    } catch (error) {
      controller.abort();
      const message = error instanceof Error ? error.message : String(error);
      await this.serializePersist(async () => {
        document.lastError = message;
        if (attemptingPricing) document.pricingLastError = message;
        await this.persist(document);
      });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async serializePersist(operation: () => Promise<void>): Promise<void> {
    const run = this.persistChain.catch(() => {}).then(operation);
    this.persistChain = run;
    await run;
  }

  private async persist(document: AccountModelCatalogDocument): Promise<void> {
    await fs.mkdir(path.dirname(this.options.cachePath), { recursive: true });
    const tempPath = `${this.options.cachePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(document, null, 2), "utf8");
    await fs.rename(tempPath, this.options.cachePath);
  }
}

function selectVisibleModels(document: AccountModelCatalogDocument): CodexCatalogModelView[] {
  const visible = [...document.remote.filter((entry) => !entry.hidden), ...document.manual].map((entry) => ({
    ...entry,
    ...(document.pricing[entry.modelId] && { apiPricing: structuredClone(document.pricing[entry.modelId]) }),
  }));
  return visible.sort((left, right) => {
    const leftPriority = left.priority ?? Number.MAX_SAFE_INTEGER;
    const rightPriority = right.priority ?? Number.MAX_SAFE_INTEGER;
    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }
    return left.modelId.localeCompare(right.modelId);
  });
}

function selectAccountModels(
  document: AccountModelCatalogDocument,
  remoteModels: readonly CodexCatalogModelView[],
): CodexCatalogModelView[] {
  const seen = new Set<string>();
  const combined: CodexCatalogModelView[] = [];
  for (const entry of [...remoteModels.filter((item) => !item.hidden), ...document.manual]) {
    if (seen.has(entry.modelId)) continue;
    seen.add(entry.modelId);
    combined.push({
      ...entry,
      reasoningEfforts: [...entry.reasoningEfforts],
      ...(document.pricing[entry.modelId] && { apiPricing: structuredClone(document.pricing[entry.modelId]) }),
    });
  }
  return combined;
}

function collectKnownModelIds(document: AccountModelCatalogDocument): Set<string> {
  const known = new Set<string>();
  for (const id of document.knownModelIds ?? []) {
    if (id.trim()) known.add(id.trim());
  }
  for (const model of document.remote) {
    if (model.modelId.trim()) known.add(model.modelId.trim());
  }
  for (const id of Object.keys(document.pricing)) {
    if (id.trim()) known.add(id.trim());
  }
  for (const entry of Object.values(document.accountModels ?? {})) {
    for (const model of entry.models) {
      if (model.modelId.trim()) known.add(model.modelId.trim());
    }
  }
  return known;
}

function normalizeCachedDocument(value: unknown, sourceUrl: string): AccountModelCatalogDocument {
  const document: AccountModelCatalogDocument = {
    version: ACCOUNT_MODEL_CATALOG_DOCUMENT_VERSION,
    sourceUrl,
    remote: [],
    manual: [],
    pricing: {},
  };
  if (!isRecord(value)) {
    return document;
  }
  const fetchedAt = readFiniteNumber(value.fetchedAt);
  if (fetchedAt !== undefined) document.fetchedAt = fetchedAt;
  // A v1 model-only cache remains usable, but has no verified official prices.
  if (value.version === ACCOUNT_MODEL_CATALOG_DOCUMENT_VERSION && isRecord(value.pricing)) {
    for (const [modelId, pricing] of Object.entries(value.pricing)) {
      if (isCodexApiPricing(pricing)) document.pricing[modelId] = structuredClone(pricing);
    }
    const pricingFetchedAt = readFiniteNumber(value.pricingFetchedAt);
    if (pricingFetchedAt !== undefined) document.pricingFetchedAt = pricingFetchedAt;
  }
  const lastError = readTrimmedString(value.lastError);
  if (lastError) document.lastError = lastError;
  const pricingLastError = readTrimmedString(value.pricingLastError);
  if (pricingLastError) document.pricingLastError = pricingLastError;
  if (Array.isArray(value.knownModelIds)) {
    document.knownModelIds = [
      ...new Set(
        value.knownModelIds
          .filter((id): id is string => typeof id === "string")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ];
  }
  if (Array.isArray(value.remote)) {
    document.remote = value.remote
      .filter(isRecord)
      .map((entry) => normalizeCachedEntry(entry, "remote"))
      .filter((entry) => entry.modelId);
  }
  if (Array.isArray(value.manual)) {
    document.manual = value.manual
      .filter(isRecord)
      .map((entry) => normalizeCachedEntry(entry, "manual"))
      .filter((entry) => entry.modelId);
  }
  if (isRecord(value.accountModels)) {
    const accountModels: Record<string, CachedAccountModelList> = {};
    for (const [accountId, cached] of Object.entries(value.accountModels)) {
      const trimmedId = accountId.trim();
      if (!trimmedId || !isRecord(cached) || !Array.isArray(cached.models)) continue;
      const entryFetchedAt = readFiniteNumber(cached.fetchedAt);
      if (entryFetchedAt === undefined) continue;
      const models = cached.models
        .filter(isRecord)
        .map((entry) => normalizeCachedEntry(entry, "remote"))
        .filter((entry) => entry.modelId);
      if (models.length > 0) {
        accountModels[trimmedId] = { models, fetchedAt: entryFetchedAt };
      }
    }
    if (Object.keys(accountModels).length > 0) {
      document.accountModels = accountModels;
    }
  }
  return document;
}

function normalizeCachedEntry(
  entry: Record<string, unknown>,
  origin: CodexCatalogModelOrigin,
): CodexCatalogModelView {
  const modelId = readTrimmedString(entry.modelId) ?? "";
  const normalized: CodexCatalogModelView = {
    modelId,
    displayName: readTrimmedString(entry.displayName) ?? modelId,
    reasoningEfforts: Array.isArray(entry.reasoningEfforts)
      ? entry.reasoningEfforts.filter((effort): effort is string => typeof effort === "string")
      : [],
    hidden: entry.hidden === true,
    origin,
  };
  if (typeof entry.supportsFast === "boolean") normalized.supportsFast = entry.supportsFast;
  const description = readTrimmedString(entry.description);
  if (description) normalized.description = description;
  const contextWindow = readPositiveNumber(entry.contextWindow);
  if (contextWindow !== undefined) normalized.contextWindow = contextWindow;
  const maxContextWindow = readPositiveNumber(entry.maxContextWindow);
  if (maxContextWindow !== undefined) normalized.maxContextWindow = maxContextWindow;
  const defaultReasoningEffort = readTrimmedString(entry.defaultReasoningEffort);
  if (defaultReasoningEffort) normalized.defaultReasoningEffort = defaultReasoningEffort;
  const priority = readFiniteNumber(entry.priority);
  if (priority !== undefined) normalized.priority = priority;
  if (typeof entry.supportsImageInput === "boolean") normalized.supportsImageInput = entry.supportsImageInput;
  return normalized;
}

function readTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readPositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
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
