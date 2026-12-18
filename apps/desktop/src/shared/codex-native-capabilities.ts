import type { ThreadRuntimeConfig } from "./thread-runtime-config";

/** Steps 1–2 are auxiliary requests, steps 3–4 use the Login account's latest Luna. */
export const CODEX_TITLE_LAST_STEP = 4;

export function usesChatGptLogin(input: {
  coreKind?: string;
  runtimeConfig?: ThreadRuntimeConfig;
}): boolean {
  if (input.coreKind !== "codex") return false;
  const config = input.runtimeConfig;
  const model = config?.resolvedOrchestrationSnapshot?.mainAgent.modelRef
    ?? config?.orchestrationSelection?.mainModel;
  return model?.providerId === "openai";
}

export function usesCodexNativeTitle(input: {
  coreKind?: string;
  runtimeConfig?: ThreadRuntimeConfig;
  codexTitleStep?: number;
}): boolean {
  return usesChatGptLogin(input) && (!input.runtimeConfig?.auxiliaryModel || (input.codexTitleStep ?? 0) >= 3);
}
