import type { AcpAgentId } from "@eco/runtime/core-runtime";
import type { AntigravityModelCatalog, ThreadRuntimeConfig } from "../shared/ipc";
import { resolvePersistedAntigravityRuntimeConfig } from "./antigravity-runtime-config";

/** New conversations select the ACP agent through the composer's account binding. */
export function newAcpAgentId(config: ThreadRuntimeConfig): AcpAgentId {
  if (config.antigravityAccountId) return "antigravity";
  if (config.antigravityModelId || config.antigravityThinkingLevel || config.antigravityLoginGeneration) {
    throw new Error("Antigravity 会话缺少账号。");
  }
  return "grok";
}

/** Bind the same identity whether the first message is immediate or scheduled. */
export async function prepareNewAcpThreadConfig(
  config: ThreadRuntimeConfig,
  accounts: {
    assertReady(id: string): Promise<string>;
    listModels(id: string): Promise<Pick<AntigravityModelCatalog, "modelId" | "currentThinkingLevel">>;
  },
  verifyGeneration = false,
): Promise<ThreadRuntimeConfig> {
  if (newAcpAgentId(config) === "grok") return config;
  const accountId = config.antigravityAccountId!;
  if (config.sessionMode === "ask") throw new Error("Antigravity 不支持 Ask 模式。");
  const generation = await accounts.assertReady(accountId);
  if (verifyGeneration && config.antigravityLoginGeneration && config.antigravityLoginGeneration !== generation) {
    throw new Error("Antigravity 账号登录状态已变更，请重新选择账号。");
  }
  const { grokAccountId: _account, grokModelId: _model, antigravityLoginGeneration: _generation, ...rest } = config;
  return resolvePersistedAntigravityRuntimeConfig({
    accountId,
    incoming: { ...rest, ...(generation ? { antigravityLoginGeneration: generation } : {}) },
    listModels: id => accounts.listModels(id),
  });
}
