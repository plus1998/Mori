import { supportsModelCapability } from "../shared/api-compat";
import { assertEndpointCredentialOrigin } from "../shared/provider-endpoints";
import type { VisionModelSelection } from "../shared/vision-model";
import type { RuntimeRoute } from "./billing-resolver";
import type { ProviderStore } from "./provider-store";
import { resolveStatelessModelCandidate } from "./stateless-model-candidate";
import { ImageViewNativeRequiredError } from "./image-view-errors";

export function resolveThreadVisionAnalysisRoute(input: {
  coreKind?: string;
  visionSelection: VisionModelSelection | undefined;
  providerStore: ProviderStore;
  resolveEcoFallback: () => RuntimeRoute;
}): RuntimeRoute {
  if (input.visionSelection) {
    return resolveVisionModelRoute(input.visionSelection, input.providerStore);
  }
  if (input.coreKind === "acp") {
    throw new Error("未配置视觉模型。ACP 会话没有 Mori 主模型可回退，请在 Composer 运行配置中选择视觉模型。");
  }
  const route = input.resolveEcoFallback();
  if (route.provider.id === "openai") {
    throw new ImageViewNativeRequiredError();
  }
  return route;
}

export function resolveVisionModelRoute(
  selection: VisionModelSelection | undefined,
  providerStore: ProviderStore,
): RuntimeRoute {
  if (!selection) {
    throw new Error("未配置视觉模型。请在 Composer 的运行配置中选择视觉模型，或保持未配置以使用主模型。");
  }
  const provider = providerStore
    .listProvidersWithSecrets()
    .find((candidate) => candidate.id === selection.providerId && candidate.enabled);
  if (!provider) {
    throw new Error(`视觉模型所属 Provider 不存在或已禁用：${selection.providerId}`);
  }
  if (provider.authMethod === "chatgpt_subscription" && !selection.accountId?.trim()) {
    throw new Error("ChatGPT OAuth 模型尚未选择账号，请重新选择账号和模型。");
  }
  const candidate = resolveStatelessModelCandidate(selection, provider, providerStore);
  if (!candidate) {
    throw new Error(`视觉模型已不在候选模型列表中：${selection.candidateModelId}`);
  }
  if (candidate.modelId.trim() !== selection.modelId.trim()) {
    throw new Error(
      `视觉模型配置已发生变化：预期 ${selection.modelId}，当前 ${candidate.modelId}。请重新选择。`,
    );
  }
  if (candidate.apiCompat === "openai_embeddings") throw new Error("Embedding 端点不能用于对话。");
  if (candidate.apiCompat === "system_one") {
    throw new Error(`模型 ${candidate.modelId} 使用 SystemOne 协议，不能作为视觉模型。`);
  }
  if (!supportsModelCapability(candidate, "chat", provider.apiCompat)) {
    throw new Error("候选模型未声明所需能力，请重新选择。");
  }
  assertEndpointCredentialOrigin(provider, candidate);
  if (!candidate.baseUrl || !candidate.apiCompat) {
    throw new Error(`模型 ${candidate.modelId} 缺少端点或协议配置，请重新编辑模型。`);
  }
  return {
    role: "vision",
    ...(provider.authMethod === "chatgpt_subscription" ? { accountId: selection.accountId } : {}),
    provider: {
      ...provider,
      baseUrl: candidate.baseUrl,
      requestPath: candidate.requestPath ?? "",
      version: candidate.version ?? "v1",
      apiCompat: candidate.apiCompat,
      ...((candidate.tokenCountMode ?? provider.tokenCountMode)
        ? { tokenCountMode: candidate.tokenCountMode ?? provider.tokenCountMode }
        : {}),
    },
    candidateModelId: candidate.id,
    modelId: candidate.modelId,
    apiCompat: candidate.apiCompat,
    ...(candidate.manualSpec ? { manualSpec: candidate.manualSpec } : {}),
    ...(candidate.modelsDevMapping ? { modelsDevMapping: candidate.modelsDevMapping } : {}),
  };
}
