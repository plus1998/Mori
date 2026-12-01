import { expect, test } from "bun:test";
import { buildResourcesFromRouteProfile } from "../src/shared/agent-orchestration";
import { freezeSchedulingProfile } from "../src/main/scheduling-profile";
import { materializeThreadOrchestrationSnapshot, buildAcpThreadRuntimeConfig, normalizeThreadRuntimeConfig, resolveThreadOrchestrationSnapshot, runtimeRoleRoutesFromOrchestrationSnapshot } from "../src/shared/thread-runtime-config";
import type { ModelSettingsSnapshot } from "../src/shared/ipc";

test("freezes effective main-model override and stays fixed when global configuration changes", () => {
  const bundle = buildResourcesFromRouteProfile({ id: "base", name: "Base", routes: (["main", "explore", "architect", "coder", "reviewer", "tester"] as const).map(role => ({ role, providerId: "provider", modelId: "expensive" })), createdAt: "2026-10-08T00:00:00Z", updatedAt: "2026-10-08T00:00:00Z" }, { mainAgentConfigId: "main", subagentOrchestrationId: "unused" });
  const settings: ModelSettingsSnapshot = { providers: [], routeProfiles: [], agentTemplates: [], mainAgentConfigs: [bundle.mainAgentConfig], mainAgentPrompts: [], subagentOrchestrations: [] };
  const selection = { mainAgentConfigId: "main", mainPrompt: { mode: "builtin" as const }, subagents: { mode: "none" as const } };
  const config = normalizeThreadRuntimeConfig({ ...buildAcpThreadRuntimeConfig(), ...materializeThreadOrchestrationSnapshot(settings, selection), mainAgentModelOverride: { providerId: "provider", modelId: "cheap", candidateModelId: "candidate" } });
  const saved = freezeSchedulingProfile({ coreKind: "pi", runtimeConfig: config }, settings, input => runtimeRoleRoutesFromOrchestrationSnapshot(resolveThreadOrchestrationSnapshot(settings, input)!, input.mainAgentModelOverride).map(route => ({ ...route, modelId: "effective-cheap" })), () => true);
  expect(saved.coreKind).toBe("pi");
  expect(saved.runtimeConfig.mainAgentModelOverride).toBeUndefined();
  expect(saved.runtimeConfig.resolvedOrchestrationSnapshot?.mainAgent.modelRef.modelId).toBe("effective-cheap");
  expect(saved.runtimeConfig.resolvedOrchestrationSnapshot?.mainAgent.modelRef.candidateModelId).toBeUndefined();
  settings.mainAgentConfigs[0]!.modelRef.modelId = "new-expensive-default";
  expect(resolveThreadOrchestrationSnapshot(settings, saved.runtimeConfig)?.mainAgent.modelRef.modelId).toBe("effective-cheap");
});

test("incomplete configuration and implicit Cursor model are rejected", () => {
  const settings: ModelSettingsSnapshot = { providers: [], routeProfiles: [], agentTemplates: [], mainAgentConfigs: [], mainAgentPrompts: [], subagentOrchestrations: [] };
  expect(() => freezeSchedulingProfile({ coreKind: "claude", runtimeConfig: buildAcpThreadRuntimeConfig() }, settings, () => [], () => true)).toThrow();
  expect(() => freezeSchedulingProfile({ coreKind: "acp", runtimeConfig: buildAcpThreadRuntimeConfig() }, settings, () => [], () => true)).toThrow();
});

test("freezes Antigravity scheduled task profile without requiring cursorModelId and rejects invalid account ids", () => {
  const settings: ModelSettingsSnapshot = { providers: [], routeProfiles: [], agentTemplates: [], mainAgentConfigs: [], mainAgentPrompts: [], subagentOrchestrations: [] };
  const accountId = "agy_4a53da62-af42-423b-af22-52bdf61807e0";
  const saved = freezeSchedulingProfile(
    {
      coreKind: "acp",
      runtimeConfig: buildAcpThreadRuntimeConfig({
        antigravityAccountId: accountId,
        antigravityModelId: "gemini-3-pro",
        cursorModelId: "stale-cursor-model",
      }),
    },
    settings,
    () => [],
    () => true,
  );
  expect(saved.coreKind).toBe("acp");
  expect(saved.runtimeConfig.antigravityAccountId).toBe(accountId);
  expect(saved.runtimeConfig.antigravityModelId).toBe("gemini-3-pro");
  expect(saved.runtimeConfig.cursorModelId).toBeUndefined();
  expect(saved.runtimeConfig.sessionMode).toBe("agent");

  expect(() =>
    freezeSchedulingProfile(
      {
        coreKind: "acp",
        runtimeConfig: buildAcpThreadRuntimeConfig({ antigravityAccountId: "invalid-account" }),
      },
      settings,
      () => [],
      () => true,
    ),
  ).toThrow("Antigravity 定时任务缺少有效的账号");
});
