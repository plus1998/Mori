import type { AntigravityModelCatalog, ThreadRuntimeConfig } from "../shared/ipc";

/**
 * Ensures an Antigravity conversation always persists an explicit model ID in
 * SQLite (`threads.runtime_config_json`) as the single source of truth across
 * desktop and mobile clients.
 */
export async function resolvePersistedAntigravityRuntimeConfig(input: {
  accountId: string;
  incoming: ThreadRuntimeConfig;
  stored?: ThreadRuntimeConfig;
  listModels: (accountId: string) => Promise<Pick<AntigravityModelCatalog, "modelId" | "currentThinkingLevel">>;
}): Promise<ThreadRuntimeConfig> {
  const incomingModelId = input.incoming.antigravityModelId?.trim();
  if (incomingModelId) {
    return input.incoming;
  }
  const storedModelId = input.stored?.antigravityModelId?.trim();
  if (storedModelId) {
    const storedThinkingLevel = input.stored?.antigravityThinkingLevel?.trim();
    return {
      ...input.incoming,
      antigravityModelId: storedModelId,
      ...(storedThinkingLevel && !input.incoming.antigravityThinkingLevel?.trim()
        ? { antigravityThinkingLevel: storedThinkingLevel }
        : {}),
    };
  }
  const catalog = await input.listModels(input.accountId);
  const resolvedModelId = catalog.modelId?.trim();
  if (!resolvedModelId) {
    return input.incoming;
  }
  const resolvedThinkingLevel = catalog.currentThinkingLevel?.trim();
  return {
    ...input.incoming,
    antigravityModelId: resolvedModelId,
    ...(resolvedThinkingLevel && !input.incoming.antigravityThinkingLevel?.trim()
      ? { antigravityThinkingLevel: resolvedThinkingLevel }
      : {}),
  };
}
