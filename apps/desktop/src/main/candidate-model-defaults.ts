import type { ModelRef } from "../shared/agent-orchestration";
import { isChatApiCompat, supportsModelCapability } from "../shared/api-compat";
import type { CandidateModelView, ProviderConfigView, RuntimeRoleRouteConfig } from "../shared/ipc";
import { assertEndpointCredentialOrigin } from "../shared/provider-endpoints";

/** Never collapse same-name candidates across endpoints into an arbitrary route. */
export function uniqueLegacyCandidate(models: readonly CandidateModelView[], modelId: string) {
  const matches = models.filter((candidate) => candidate.modelId === modelId);
  if (matches.length > 1) throw new Error("模型 " + modelId + " 对应多个端点，请重新选择具体的候选模型。");
  return matches[0];
}

export function permittedChatCandidates(provider: ProviderConfigView, models: readonly CandidateModelView[]) {
  return models.filter((model) => {
    if (model.providerId !== provider.id || !supportsModelCapability(model, "chat", provider.apiCompat))
      return false;
    try {
      assertEndpointCredentialOrigin(provider, model);
      return true;
    } catch {
      return false;
    }
  });
}

/** Dispatch presets predate candidate IDs, so a selection can be a stable ID or one unambiguous
 * legacy upstream name. Always convert it to a pinned model override before starting a task. */
export function resolveDispatchModelReference(
  store: {
    getProvider(id: string): ProviderConfigView | undefined;
    listCandidateModels(id: string): readonly CandidateModelView[];
  },
  providerId: string,
  selection: string,
) {
  const provider = store.getProvider(providerId);
  if (!provider) {
    if (providerId === "openai" || providerId === "eco-coding-chatgpt")
      return { providerId, modelId: selection };
    throw new Error("派发模型的服务商已移除，请重新选择。");
  }
  if (!provider.enabled || provider.credentialError)
    throw new Error("派发模型服务商已停用或凭据不可用，请检查设置。");
  if (provider.authMethod === "chatgpt_subscription" || provider.authMethod === "auth_json") {
    return { providerId, modelId: selection };
  }
  const all = store.listCandidateModels(providerId);
  const candidate = all.find((row) => row.id === selection) ?? uniqueLegacyCandidate(all, selection);
  if (!candidate) {
    if (!all.length && provider.defaultModel === selection && isChatApiCompat(provider.apiCompat)) {
      return { providerId, modelId: selection };
    }
    throw new Error("派发候选模型已移除，请重新选择。");
  }
  if (!permittedChatCandidates(provider, [candidate]).length)
    throw new Error("派发模型不支持对话或端点未获授权。");
  return { providerId, modelId: candidate.modelId, candidateModelId: candidate.id };
}

interface CandidateModelRouteSource {
  getProvider?: (id: string) => ProviderConfigView | undefined;
  isBuiltInCodexProvider: (providerId: string) => boolean;
  isChatGptSubscriptionProvider: (providerId: string) => boolean;
  listCandidateModels: (providerId: string) => readonly CandidateModelView[];
}

/** A same-name legacy binding may not be selected by inference or treated as deleted. */
export function isAmbiguousLegacyCandidateReference(
  model: Pick<ModelRef, "candidateModelId" | "providerId" | "modelId">,
  source: CandidateModelRouteSource,
): boolean {
  return !model.candidateModelId?.trim() &&
    !source.isBuiltInCodexProvider(model.providerId) &&
    !source.isChatGptSubscriptionProvider(model.providerId) &&
    source.listCandidateModels(model.providerId).filter((entry) => entry.modelId === model.modelId).length > 1;
}

export function isCandidateModelReferenceAvailable(
  model: ModelRef,
  source: CandidateModelRouteSource,
): boolean {
  if (!model.candidateModelId) {
    if (
      source.isBuiltInCodexProvider(model.providerId) ||
      source.isChatGptSubscriptionProvider(model.providerId)
    )
      return true;
    const matches = source
      .listCandidateModels(model.providerId)
      .filter((entry) => entry.modelId === model.modelId);
    return !matches.length || (matches.length === 1 && supportsModelCapability(matches[0]!, "chat"));
  }
  if (
    source.isBuiltInCodexProvider(model.providerId) &&
    model.candidateModelId === codexCatalogCandidateId(model.modelId)
  )
    return true;
  if (
    source.isChatGptSubscriptionProvider(model.providerId) &&
    (model.candidateModelId === chatGptCatalogCandidateId(model.modelId) ||
      model.candidateModelId ===
        `account:${encodeURIComponent(model.providerId)}:${encodeURIComponent(model.modelId)}`)
  )
    return true;
  return source
    .listCandidateModels(model.providerId)
    .some(
      (candidate) => supportsModelCapability(candidate, "chat") && candidate.id === model.candidateModelId,
    );
}

export function codexCatalogCandidateId(modelId: string): string {
  return `cand-openai-${modelId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")}`;
}

export function chatGptCatalogCandidateId(modelId: string): string {
  return `cand-chatgpt-${modelId}`;
}

export function resolveCandidateModelRouteDefaults(
  routes: readonly RuntimeRoleRouteConfig[],
  source: CandidateModelRouteSource,
): RuntimeRoleRouteConfig[] {
  return routes.map((route) => {
    if (source.isChatGptSubscriptionProvider(route.providerId)) {
      route = { ...route, apiCompat: "openai_responses" };
    }
    // Frozen task routes already own a concrete endpoint; do not reconnect them
    // to a mutable catalog entry just because the model ID still matches.
    if (
      !route.candidateModelId &&
      !route.baseUrl &&
      !source.isBuiltInCodexProvider(route.providerId) &&
      !source.isChatGptSubscriptionProvider(route.providerId)
    ) {
      const existing = uniqueLegacyCandidate(source.listCandidateModels(route.providerId), route.modelId);
      if (existing) route = { ...route, candidateModelId: existing.id };
    }
    if (!route.candidateModelId) return route;

    // Account catalogs expose selection IDs, not ProviderStore candidate rows.
    // Match both the source and model so stale stored candidates still fail.
    const catalogSelection =
      (source.isBuiltInCodexProvider(route.providerId) &&
        route.candidateModelId === codexCatalogCandidateId(route.modelId)) ||
      (source.isChatGptSubscriptionProvider(route.providerId) &&
        (route.candidateModelId === chatGptCatalogCandidateId(route.modelId) ||
          route.candidateModelId ===
            `account:${encodeURIComponent(route.providerId)}:${encodeURIComponent(route.modelId)}`));
    if (catalogSelection) {
      const { candidateModelId: _catalogSelectionId, ...modelRoute } = route;
      return modelRoute;
    }

    const candidate = source
      .listCandidateModels(route.providerId)
      .find((entry) => entry.id === route.candidateModelId);
    if (!candidate)
      throw new Error(`模型 ${route.candidateModelId} 已不存在，请重新选择（角色：${route.role}）。`);
    if (candidate.apiCompat === "openai_embeddings") throw new Error("Embedding 端点不能用于对话。");
    if (candidate.apiCompat === "system_one") {
      throw new Error(`模型 ${candidate.modelId} 使用 SystemOne 协议，不能作为聊天模型。`);
    }
    if (!candidate.baseUrl || !candidate.apiCompat) {
      throw new Error(`模型 ${candidate.modelId} 缺少端点或协议配置，请重新编辑模型。`);
    }
    if (!supportsModelCapability(candidate, "chat")) throw new Error("当前端点不支持对话，请重新选择。");
    const provider = source.getProvider?.(route.providerId);
    if (provider) {
      if (!provider.enabled || provider.credentialError)
        throw new Error("服务商已停用或凭据不可用，请检查设置。");
      assertEndpointCredentialOrigin(provider, candidate);
    }
    const manualSpec =
      candidate.manualSpec || route.manualSpec ? { ...candidate.manualSpec, ...route.manualSpec } : undefined;
    return {
      ...route,
      modelId: candidate.modelId || route.modelId,
      baseUrl: candidate.baseUrl,
      requestPath: candidate.requestPath ?? "",
      version: candidate.version ?? "v1",
      ...(candidate.tokenCountMode ? { tokenCountMode: candidate.tokenCountMode } : {}),
      apiCompat: candidate.apiCompat,
      ...(route.modelsDevMapping
        ? { modelsDevMapping: route.modelsDevMapping }
        : candidate.modelsDevMapping
          ? { modelsDevMapping: candidate.modelsDevMapping }
          : {}),
      ...(manualSpec ? { manualSpec } : {}),
    };
  });
}
