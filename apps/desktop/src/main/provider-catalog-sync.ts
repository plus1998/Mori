import type { DatabaseSync } from "node:sqlite";
import { isMediaApiCompat } from "../shared/api-compat";
import type { CandidateModelInput, ProviderConfigInput, ProviderEndpoint } from "../shared/ipc";
import { readSyncedAsrSystemPrompt } from "./asr-prompt-sync";
import { AsrSettingsStore } from "./asr-settings-store";
import { checkProviderEdit } from "./candidate-bindings";
import { isLocalMediaProvider, MediaCandidateCatalog } from "./media-candidates";
import type { ProviderSecretCodec } from "./provider-credentials";
import { ProviderStore } from "./provider-store";
import type { EcoSyncedSettingsPayload } from "./supabase-settings-sync";

export interface CatalogSyncContext {
  db: DatabaseSync;
  codec: ProviderSecretCodec;
  snapshotReady?: boolean;
  /** Catalog and route checks must observe the same transaction as feature bindings. */
  references: (candidateId: string, store: ProviderStore) => string[];
}

export type CatalogSyncDomain = "providers" | "asr";

export type CatalogStores = {
  providerStore: ProviderStore;
  asrSettingsStore: AsrSettingsStore;
  catalogSync?: CatalogSyncContext;
};

export function publicEndpoint(endpoint: ProviderEndpoint): ProviderEndpoint {
  const { credentialOrigin: _localConsent, ...metadata } = endpoint;
  return metadata;
}

/** A cloud record can supply a target, never consent to release this device's credentials. */
function localEndpoint(endpoint: ProviderEndpoint, previous?: ProviderEndpoint): ProviderEndpoint {
  const result = publicEndpoint(endpoint);
  if (
    previous?.credentialOrigin &&
    previous.baseUrl === endpoint.baseUrl &&
    previous.apiCompat === endpoint.apiCompat &&
    previous.requestPath === endpoint.requestPath &&
    previous.version === endpoint.version &&
    (previous.versionPolicy ?? "append") === (endpoint.versionPolicy ?? "append")
  ) {
    result.credentialOrigin = previous.credentialOrigin;
  }
  return result;
}

/** Legacy catalogs cannot describe media bindings, multi-endpoint names or providers absent from them.
 * Keep their independently encrypted key/proxy snapshot under the same guard as the metadata. */
export function retainedProviderIds(store: ProviderStore, payload: EcoSyncedSettingsPayload): Set<string> {
  const retained = new Set<string>();
  if (payload.providerCatalogVersion === 2 && payload.candidateModels !== undefined) return retained;
  const incoming = new Set(payload.providers.map((row) => row.id));
  for (const provider of store.listProviders()) {
    const models = store.listCandidateModels(provider.id);
    if (
      !incoming.has(provider.id) ||
      isMediaApiCompat(provider.apiCompat) ||
      models.some((row) => isMediaApiCompat(row.apiCompat)) ||
      new Set(models.map((row) => row.modelId)).size !== models.length
    ) {
      retained.add(provider.id);
    }
  }
  return retained;
}

function mergeProviders(input: CatalogStores, payload: EcoSyncedSettingsPayload) {
  const store = input.providerStore;
  const modern = payload.providerCatalogVersion === 2;
  const providerIds = new Set<string>();
  const candidateIds = new Set<string>();
  const endpoints = new Map<string, ProviderEndpoint[]>();
  const frozen = retainedProviderIds(store, payload);
  for (const provider of payload.providers) {
    if (!provider.id || providerIds.has(provider.id) || isLocalMediaProvider(provider.id)) {
      throw new Error("云端服务商 ID 重复、为空或与本地专属配置冲突。");
    }
    providerIds.add(provider.id);
    const current = store.getProvider(provider.id);
    if (current?.credentialError) throw new Error("本地服务商凭据未就绪，请先修复安全存储。");
    if (frozen.has(provider.id)) continue;
    const existing = current?.endpoints ?? [];
    const incoming = provider.endpoints?.map((e) =>
      localEndpoint(
        e,
        existing.find((old) => old.id === e.id),
      ),
    );
    if (incoming && modern) endpoints.set(provider.id, incoming);
    if (
      current &&
      input.catalogSync &&
      current.hasApiKey &&
      new URL(current.baseUrl).origin !== new URL(provider.baseUrl).origin
    ) {
      // The user may pull the provider first and its secrets later. Never send a retained key to the new origin.
      throw new Error("云端服务商地址已跨域变化，请先在本机确认目标地址，或另建服务商。");
    }
    const next: ProviderConfigInput = {
      id: provider.id,
      ...(incoming
        ? { endpoints: [...new Map([...existing, ...incoming].map((e) => [e.id, e])).values()] }
        : {}),
      name: provider.name,
      baseUrl: provider.baseUrl,
      requestPath: provider.requestPath,
      version: provider.version,
      apiCompat: provider.apiCompat as NonNullable<ProviderConfigInput["apiCompat"]>,
      ...(provider.tokenCountMode
        ? { tokenCountMode: provider.tokenCountMode as NonNullable<ProviderConfigInput["tokenCountMode"]> }
        : {}),
      ...(provider.authMethod
        ? { authMethod: provider.authMethod as NonNullable<ProviderConfigInput["authMethod"]> }
        : {}),
      ...(provider.credentialPoolId ? { credentialPoolId: provider.credentialPoolId } : {}),
      defaultModel: provider.defaultModel,
      enabled: provider.enabled,
    };
    const references = input.catalogSync?.references;
    if (current && references) {
      checkProviderEdit(current, next, store.listCandidateModels(current.id), (id) => references(id, store));
    }
    store.saveProvider(next);
  }
  const checkReferences = (id: string) => {
    const uses = input.catalogSync?.references(id, store) ?? [];
    if (uses.length) throw new Error("同步会覆盖仍被引用的候选模型，请先改绑：" + uses.join("、"));
  };
  for (const candidate of payload.candidateModels ?? []) {
    if (!providerIds.has(candidate.providerId) || (candidate.id && candidateIds.has(candidate.id))) {
      throw new Error("云端候选模型缺少服务商或存在重复 ID。");
    }
    if (candidate.id) candidateIds.add(candidate.id);
    if (frozen.has(candidate.providerId)) continue;
    const existing = candidate.id ? store.getCandidateModel(candidate.id) : undefined;
    const local = store.listCandidateModels(candidate.providerId);
    const sameName = local.filter((row) => row.modelId === candidate.modelId);
    if (
      !modern &&
      (sameName.length > 1 ||
        (existing && existing.endpointId !== (candidate.endpointId ?? existing.endpointId)))
    ) {
      throw new Error("旧版云端模型与多个端点冲突，请在原设备确认具体候选再同步。");
    }
    if (modern && (!candidate.id || !candidate.endpointId))
      throw new Error("云端候选缺少稳定 ID 或端点引用。");
    if (
      existing &&
      (existing.modelId !== candidate.modelId ||
        (candidate.endpointId && candidate.endpointId !== existing.endpointId) ||
        (candidate.capabilities &&
          existing.capabilities?.some((cap) => !candidate.capabilities?.includes(cap))))
    ) {
      checkReferences(existing.id);
    }
    // Do not import hidden connection overrides, credentials or accidental renderer-only fields.
    const saved: CandidateModelInput = {
      providerId: candidate.providerId,
      modelId: candidate.modelId,
      ...(candidate.id ? { id: candidate.id } : {}),
      ...(candidate.endpointId ? { endpointId: candidate.endpointId } : {}),
      ...(candidate.capabilities ? { capabilities: candidate.capabilities } : {}),
      ...(candidate.displayName ? { displayName: candidate.displayName } : {}),
      ...(candidate.modelsDevMapping ? { modelsDevMapping: candidate.modelsDevMapping } : {}),
      ...(candidate.manualSpec ? { manualSpec: candidate.manualSpec } : {}),
      ...(candidate.sortOrder !== undefined ? { sortOrder: candidate.sortOrder } : {}),
    };
    if (!modern && !candidate.endpointId && !existing) {
      if (candidate.apiCompat) saved.apiCompat = candidate.apiCompat;
      if (candidate.baseUrl) saved.baseUrl = candidate.baseUrl;
      if (candidate.requestPath) saved.requestPath = candidate.requestPath;
      if (candidate.version) saved.version = candidate.version;
    }
    store.saveCandidateModel(saved);
  }
  if (payload.routeProfiles !== undefined && (modern || payload.routeProfiles.length)) {
    store.replaceRouteProfilesForSync(payload.routeProfiles);
  }
  // Check the final synced routes. Local media selections, assistants, projects and
  // workflow preferences are outside this account slice and may still block removal.
  return () => {
    if (!modern || payload.candidateModels === undefined) return;
    const existing = store.listProviders().filter((provider) => !isLocalMediaProvider(provider.id));
    const removals = existing.flatMap((provider) =>
      store.listCandidateModels(provider.id).filter((model) => !candidateIds.has(model.id)),
    );
    for (const model of removals) checkReferences(model.id);
    const providersToRemove = existing.filter((provider) => !providerIds.has(provider.id));
    const removedProviderIds = new Set(providersToRemove.map((provider) => provider.id));
    // A legacy route can still refer to a provider without a candidate ID. Do not let
    // deleteProvider silently cascade that route if it remains in the final plan.
    if (
      store
        .listRouteProfiles()
        .some((profile) => profile.routes.some((route) => removedProviderIds.has(route.providerId)))
    ) {
      throw new Error("同步会删除仍被路由引用的服务商，请先改绑路由。");
    }
    for (const model of removals) store.deleteCandidateModel(model.id);
    for (const provider of providersToRemove) store.deleteProvider(provider.id);
    // Remove obsolete endpoints only after every moved candidate points at its new endpoint.
    for (const [id, list] of endpoints) {
      const current = store.getProvider(id);
      if (current) store.saveProvider({ ...current, endpoints: list });
    }
  };
}

function applyAsrPrompt(input: CatalogStores, payload: EcoSyncedSettingsPayload): void {
  const prompt = readSyncedAsrSystemPrompt(payload);
  if (prompt !== undefined) input.asrSettingsStore.saveActiveSystemPrompt(prompt);
}

export function applyProviderCatalog(
  input: CatalogStores,
  payload: EcoSyncedSettingsPayload,
  applyProtectedFields?: (stores: CatalogStores) => void,
  domain?: CatalogSyncDomain,
) {
  if (payload.providerCatalogVersion !== undefined && payload.providerCatalogVersion !== 2) {
    throw new Error("不支持此候选模型同步版本，请先更新客户端。");
  }
  if (domain === "asr") {
    applyAsrPrompt(input, payload);
    return;
  }
  if (!input.catalogSync) {
    // Compatibility for embedded clients which provide independent, already initialized stores.
    if (!domain || domain === "providers") {
      input.providerStore.runInTransaction(() => mergeProviders(input, payload)());
    }
    if (!domain) applyAsrPrompt(input, payload);
    applyProtectedFields?.(input);
    return;
  }
  // Desktop feature stores normally own separate connections. Bind adapters to one local connection for
  // this batch, after initialization only, so provider, endpoint, candidate and feature changes commit as one.
  const { db, codec } = input.catalogSync;
  const providers = new ProviderStore(db, codec);
  const catalog = new MediaCandidateCatalog(
    providers,
    db,
    undefined,
    input.catalogSync.snapshotReady ?? true,
  );
  const stores = {
    ...input,
    providerStore: providers,
    asrSettingsStore: new AsrSettingsStore(db, codec, catalog),
  };
  providers.runInTransaction(() => {
    const finalizeCatalog = !domain || domain === "providers" ? mergeProviders(stores, payload) : undefined;
    if (!domain) applyAsrPrompt(stores, payload);
    finalizeCatalog?.();
    applyProtectedFields?.(stores);
  });
}
