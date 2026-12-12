import type { ModelRef } from "../shared/ipc";
import type { MoriAssistantSettings } from "../shared/mori-assistant";

export function assistantModelRef(settings: MoriAssistantSettings, accountId?: string): ModelRef {
  const login = settings.modelSource === "chatgpt";
  return {
    providerId: login ? "openai" : settings.providerId,
    modelId: settings.model,
    ...(login && accountId ? { accountId } : {}),
    thinkingEffort: settings.reasoningEffort,
  };
}

export function assistantModelPatch(
  choice: ModelRef,
  accountIds: readonly string[],
): Partial<MoriAssistantSettings> {
  const login = choice.providerId === "openai";
  return {
    model: choice.modelId,
    modelSource: login ? "chatgpt" : "custom",
    providerId: login ? "" : choice.providerId,
    ...(login && choice.accountId
      ? { accountIds: [choice.accountId, ...accountIds.filter((id) => id !== choice.accountId)] }
      : {}),
    ...(choice.thinkingEffort ? { reasoningEffort: choice.thinkingEffort } : {}),
  };
}
