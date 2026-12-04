import { describe, expect, test } from "bun:test";
import { resolvePersistedAntigravityRuntimeConfig } from "../src/main/antigravity-runtime-config";
import type { ThreadRuntimeConfig } from "../src/shared/ipc";

describe("resolvePersistedAntigravityRuntimeConfig", () => {
  test("preserves an explicit incoming antigravityModelId without querying catalog", async () => {
    let listCalls = 0;
    const incoming: ThreadRuntimeConfig = {
      subagentEnabled: {},
      sessionMode: "agent",
      antigravityAccountId: "agy_1",
      antigravityModelId: "MODEL_PLACEHOLDER_M37",
      antigravityThinkingLevel: "high",
    };

    const resolved = await resolvePersistedAntigravityRuntimeConfig({
      accountId: "agy_1",
      incoming,
      listModels: async () => {
        listCalls += 1;
        return { modelId: "other-model", currentThinkingLevel: "low" };
      },
    });

    expect(listCalls).toBe(0);
    expect(resolved).toEqual(incoming);
  });

  test("inherits stored antigravityModelId and thinking level when incoming omits them", async () => {
    let listCalls = 0;
    const incoming: ThreadRuntimeConfig = {
      subagentEnabled: {},
      sessionMode: "agent",
      antigravityAccountId: "agy_1",
    };
    const stored: ThreadRuntimeConfig = {
      subagentEnabled: {},
      sessionMode: "agent",
      antigravityAccountId: "agy_1",
      antigravityModelId: "gemini-3-pro",
      antigravityThinkingLevel: "medium",
    };

    const resolved = await resolvePersistedAntigravityRuntimeConfig({
      accountId: "agy_1",
      incoming,
      stored,
      listModels: async () => {
        listCalls += 1;
        return { modelId: "catalog-default", currentThinkingLevel: "low" };
      },
    });

    expect(listCalls).toBe(0);
    expect(resolved.antigravityModelId).toBe("gemini-3-pro");
    expect(resolved.antigravityThinkingLevel).toBe("medium");
  });

  test("resolves and persists account catalog default model when neither incoming nor stored specifies one", async () => {
    let queriedAccountId: string | null = null;
    const incoming: ThreadRuntimeConfig = {
      subagentEnabled: {},
      sessionMode: "agent",
      antigravityAccountId: "agy_1",
    };

    const resolved = await resolvePersistedAntigravityRuntimeConfig({
      accountId: "agy_1",
      incoming,
      listModels: async (accountId) => {
        queriedAccountId = accountId;
        return {
          modelId: "MODEL_PLACEHOLDER_M37",
          currentThinkingLevel: "high",
        };
      },
    });

    expect(queriedAccountId).toBe("agy_1");
    expect(resolved.antigravityModelId).toBe("MODEL_PLACEHOLDER_M37");
    expect(resolved.antigravityThinkingLevel).toBe("high");
  });
});
