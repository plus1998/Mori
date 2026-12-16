import { supportsModelCapability } from "../shared/api-compat";
import { assertEndpointCredentialOrigin } from "../shared/provider-endpoints";
import {
  DEFAULT_GLOBAL_CONTEXT_WINDOW_LIMIT,
  type GlobalMaxOutputTokens,
  resolveEffectiveContextLimit,
} from "@eco/runtime";
import type { AuxiliaryModelSelection } from "../shared/auxiliary-model";
import { type AnthropicProxyRoute, runtimeRouteToProxyRoute } from "./anthropic-proxy";
import type { ProviderStore } from "./provider-store";
import { resolveStatelessModelCandidate } from "./stateless-model-candidate";

export function resolveAuxiliaryModelRoute(
  selection: AuxiliaryModelSelection | undefined,
  providerStore: ProviderStore,
  options?: {
    globalMaxOutputTokens?: GlobalMaxOutputTokens;
    contextTokens?: number;
    catalogMaxOutputTokens?: number;
    globalContextWindowLimit?: number;
  },
  purpose: "辅助模型" | "审批模型" | "分诊模型" = "辅助模型",
): AnthropicProxyRoute {
  if (!selection) {
    throw new Error(`未配置${purpose}。请在 Composer 的运行配置中选择${purpose}。`);
  }
  const provider = providerStore
    .listProvidersWithSecrets()
    .find((candidate) => candidate.id === selection.providerId && candidate.enabled);
  if (!provider) {
    throw new Error(`${purpose}所属 Provider 不存在或已禁用：${selection.providerId}`);
  }
  if (provider.authMethod === "chatgpt_subscription" && !selection.accountId?.trim()) {
    throw new Error("ChatGPT OAuth 模型尚未选择账号，请重新选择账号和模型。");
  }
  const candidate = resolveStatelessModelCandidate(selection, provider, providerStore);
  if (!candidate) {
    throw new Error(`${purpose}已不在候选模型列表中：${selection.candidateModelId}`);
  }
  if (candidate.modelId.trim() !== selection.modelId.trim()) {
    throw new Error(
      `${purpose}配置已发生变化：预期 ${selection.modelId}，当前 ${candidate.modelId}。请重新选择。`,
    );
  }
  const contextTokens = options?.contextTokens ?? candidate.manualSpec?.contextTokens;
  if (candidate.apiCompat === "openai_embeddings") throw new Error("Embedding 端点不能用于对话。");
  if (candidate.apiCompat === "system_one") {
    throw new Error(
      `模型 ${candidate.modelId} 使用 SystemOne 协议，不支持作为${purpose}。请重新选择聊天模型。`,
    );
  }
  if (!supportsModelCapability(candidate, purpose === "分诊模型" ? "triage" : "chat", provider.apiCompat)) {
    throw new Error("候选模型未声明所需能力，请重新选择。");
  }
  assertEndpointCredentialOrigin(provider, candidate);
  if (!candidate.baseUrl || !candidate.apiCompat) {
    throw new Error(`模型 ${candidate.modelId} 缺少端点或协议配置，请重新编辑模型。`);
  }
  return runtimeRouteToProxyRoute(
    {
      role: "auxiliary",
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
    },
    {
      ...(options?.globalMaxOutputTokens !== undefined && {
        globalMaxOutputTokens: options.globalMaxOutputTokens,
      }),
      ...(contextTokens !== undefined && {
        contextTokens: resolveEffectiveContextLimit(
          contextTokens,
          options?.globalContextWindowLimit ?? DEFAULT_GLOBAL_CONTEXT_WINDOW_LIMIT,
        ),
      }),
      ...(options?.catalogMaxOutputTokens !== undefined && {
        catalogMaxOutputTokens: options.catalogMaxOutputTokens,
      }),
    },
  );
}
