import type { ModelRef } from "../shared/ipc";
import type { MoriAssistantCustomProvider, MoriAssistantSettings } from "../shared/mori-assistant";

export function assistantModelRef(settings: MoriAssistantSettings, accountId?: string,
  providers?: readonly MoriAssistantCustomProvider[]): ModelRef {
  const login = settings.modelSource === "chatgpt";
  const candidate = !login ? providers?.find(p => p.id === settings.providerId)?.models.find(m => m.id === settings.model || m.candidateModelId === settings.model) : undefined;
  return {
    providerId: login ? "openai" : settings.providerId,
    modelId: candidate?.modelId ?? settings.model,
    ...(candidate?.candidateModelId ? { candidateModelId: candidate.candidateModelId } : {}),
    ...(login && accountId ? { accountId } : {}),
    thinkingEffort: settings.reasoningEffort,
  };
}

export function assistantModelPatch(
  choice: ModelRef,
  accountIds: readonly string[],
  providers?: readonly MoriAssistantCustomProvider[],
): Partial<MoriAssistantSettings> {
  const login = choice.providerId === "openai";
  const models = !login ? providers?.find(p => p.id === choice.providerId)?.models : undefined;
  const candidate = models?.find(m => choice.candidateModelId
    ? m.candidateModelId === choice.candidateModelId || m.id === choice.candidateModelId
    : !m.candidateModelId && m.id === choice.modelId);
  // Raw model names are insufficient when two provider endpoints share the same name.
  // Persist the exact stable selection accepted by the assistant runtime.
  if (!login && providers && (!candidate || (candidate.modelId && candidate.modelId !== choice.modelId))) throw new Error("候选模型已失效，请重新选择。");
  return {
    model: candidate?.id ?? choice.modelId,
    modelSource: login ? "chatgpt" : "custom",
    providerId: login ? "" : choice.providerId,
    ...(login && choice.accountId
      ? { accountIds: [choice.accountId, ...accountIds.filter((id) => id !== choice.accountId)] }
      : {}),
    ...(choice.thinkingEffort ? { reasoningEffort: choice.thinkingEffort } : {}),
  };
}

export function assistantConversationModelPatch(
  agent: "codex" | "pi" | "claude", choice: ModelRef, settings: MoriAssistantSettings,
  providers: readonly MoriAssistantCustomProvider[],
): Partial<MoriAssistantSettings> {
  if (agent !== "codex" && choice.providerId === "openai") throw new Error("Pi 和 Claude Code 需要自定义模型服务商。");
  return { accountMode: "manual", agent, ...assistantModelPatch(choice,settings.accountIds,providers),
    reasoningEffort: choice.thinkingEffort ?? "off" };
}
