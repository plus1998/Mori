import { supportsModelCapability } from "../shared/api-compat";
import { assertEndpointCredentialOrigin } from "../shared/provider-endpoints";
import type { ApprovalModelSelection } from "../shared/approval-model";
import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { resolveAuxiliaryModelRoute } from "./auxiliary-model-route";
import type { ProviderConfigSecret, ProviderStore } from "./provider-store";
import { resolveStatelessModelCandidate } from "./stateless-model-candidate";

export interface SystemOneTriageRoute {
  kind: "system_one";
  provider: ProviderConfigSecret;
  modelId: string;
}
export type TriageModelRoute = AnthropicProxyRoute | SystemOneTriageRoute;

export function resolveTriageModelRoute(
  selection: ApprovalModelSelection | undefined,
  providerStore: ProviderStore,
): TriageModelRoute {
  if (!selection) throw new Error("未配置分诊模型。请在接线员设置中选择分诊模型。");
  const provider = providerStore
    .listProvidersWithSecrets()
    .find((entry) => entry.id === selection.providerId && entry.enabled);
  if (!provider) throw new Error(`分诊模型所属 Provider 不存在或已禁用：${selection.providerId}`);
  const candidate = resolveStatelessModelCandidate(selection, provider, providerStore);
  if (!candidate) throw new Error(`分诊模型已不在候选模型列表中：${selection.candidateModelId}`);
  if (candidate.modelId.trim() !== selection.modelId.trim()) {
    throw new Error(
      `分诊模型配置已发生变化：预期 ${selection.modelId}，当前 ${candidate.modelId}。请重新选择。`,
    );
  }
  if (!supportsModelCapability(candidate, "triage", provider.apiCompat)) throw new Error("候选模型未启用分诊能力。");
  assertEndpointCredentialOrigin(provider, candidate);
  if (candidate.apiCompat === "system_one") {
    if (!candidate.baseUrl) throw new Error(`分诊模型 ${candidate.modelId} 缺少端点地址。`);
    return {
      kind: "system_one",
      provider: {
        ...provider,
        baseUrl: candidate.baseUrl,
        requestPath: candidate.requestPath ?? "",
        version: candidate.version ?? "v1",
        apiCompat: "system_one",
      },
      modelId: candidate.modelId,
    };
  }
  return resolveAuxiliaryModelRoute(selection, providerStore, undefined, "分诊模型");
}
