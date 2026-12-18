import { uniqueLegacyCandidate } from "./candidate-model-defaults";
import type { AuxiliaryModelSelection } from "../shared/auxiliary-model";
import type { OperatorDispatchDefaults } from "../shared/im-operator";
import type { MoriAssistantSettings } from "../shared/mori-assistant";
import { resolveAuxiliaryModelRoute } from "./auxiliary-model-route";
import type { ProviderStore } from "./provider-store";

// Only use explicitly selected models. Candidate order says nothing about availability.
export function resolveReceptionRoute(
  store: ProviderStore,
  settings: Pick<MoriAssistantSettings, "agent" | "modelSource" | "providerId" | "model" | "accountIds">,
  dispatch: OperatorDispatchDefaults | undefined,
  auxiliary: AuxiliaryModelSelection | undefined,
) {
  const selected = (providerId: string, modelId: string, accountId?: string) => {
    const candidate = providerId === "eco-coding-chatgpt"
      ? { id: `account:${providerId}:${encodeURIComponent(modelId)}`, modelId }
      : store.listStatelessModelCandidates(providerId).find((c) => c.id === modelId)
        ?? uniqueLegacyCandidate(store.listCandidateModels?.(providerId) ?? store.listStatelessModelCandidates(providerId), modelId);
    if (!candidate) throw new Error(`同事接待模型未找到：${providerId} / ${modelId}`);
    return resolveAuxiliaryModelRoute({
      providerId, modelId: candidate.modelId, candidateModelId: candidate.id, ...(accountId ? { accountId } : {}),
    }, store);
  };

  if (settings.agent !== "antigravity" && settings.agent !== "cursor") {
    if (settings.modelSource === "custom" && settings.providerId && settings.model)
      return selected(settings.providerId, settings.model);
    if (settings.agent === "codex" && settings.modelSource === "chatgpt" && settings.accountIds[0])
      return selected("eco-coding-chatgpt", settings.model, settings.accountIds[0]);
  }
  if (dispatch?.providerId && dispatch.modelId)
    return selected(dispatch.providerId, dispatch.modelId, dispatch.accountId);
  if (auxiliary) return resolveAuxiliaryModelRoute(auxiliary, store);
  return undefined;
}
