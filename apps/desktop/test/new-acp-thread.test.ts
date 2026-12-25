import { expect, test } from "bun:test";
import { prepareNewAcpThreadConfig } from "../src/main/new-acp-thread";
import { buildAcpThreadRuntimeConfig } from "../src/shared/thread-runtime-config";

const accountId = "agy_4a53da62-af42-423b-af22-52bdf61807e0";
const accounts = {
  assertReady: async (id: string) => {
    expect(id).toBe(accountId);
    return "current";
  },
  listModels: async (): Promise<never> => { throw new Error("Unexpected model lookup"); },
};

test("a reserved Antigravity conversation binds the current sign-in and keeps explicit choices", async () => {
  const input = buildAcpThreadRuntimeConfig({
    antigravityAccountId: accountId, antigravityModelId: "gemini-helium", antigravityThinkingLevel: "high",
    grokAccountId: "old-account", grokModelId: "old-model", sessionMode: "plan",
  });
  const saved = await prepareNewAcpThreadConfig(input, accounts, true);
  expect(saved).toMatchObject({
    antigravityAccountId: accountId, antigravityLoginGeneration: "current",
    antigravityModelId: "gemini-helium", antigravityThinkingLevel: "high", sessionMode: "plan",
  });
  expect(saved.grokAccountId).toBeUndefined();
  expect(saved.grokModelId).toBeUndefined();
});

test("invalid Antigravity identity, stale login and unsupported modes fail before reservation", async () => {
  const missing = buildAcpThreadRuntimeConfig({ antigravityModelId: "gemini-helium", grokModelId: "stale" });
  await expect(prepareNewAcpThreadConfig(missing, accounts, true)).rejects.toThrow("缺少账号");
  const config = buildAcpThreadRuntimeConfig({ antigravityAccountId: accountId });
  await expect(prepareNewAcpThreadConfig({ ...config, antigravityLoginGeneration: "old" }, accounts, true))
    .rejects.toThrow("登录状态已变更");
  await expect(prepareNewAcpThreadConfig({ ...config, sessionMode: "ask" }, accounts, true))
    .rejects.toThrow("Ask");
  await expect(prepareNewAcpThreadConfig(config, {
    ...accounts, assertReady: async () => { throw new Error("Account disconnected"); },
  }, true)).rejects.toThrow("Account disconnected");
});
