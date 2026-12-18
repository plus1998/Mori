import { expect, test } from "bun:test";
import { buildResourcesFromRouteProfile } from "../src/shared/agent-orchestration";
import { buildAcpThreadRuntimeConfig, materializeThreadOrchestrationSnapshot,
  runtimeRoleRoutesFromOrchestrationSnapshot, type ThreadRuntimeConfig } from "../src/shared/thread-runtime-config";
import { isRetiredSubagentPreset, projectRetiredSubagentPreset } from "../src/shared/retired-subagent-preset";
import { resolveHarnessOrchestrationSelection } from "../src/shared/project-orchestration-settings";
import { collectProviderDeleteReferences } from "../src/main/provider-deletion";
import type { ModelSettingsSnapshot, ThreadSummary } from "../src/shared/ipc";
import { AGENT_ROLES } from "../src/shared/ipc";

function fixture() {
  const bundle = buildResourcesFromRouteProfile({ id: "example", name: "Old preset", createdAt: "", updatedAt: "",
    routes: AGENT_ROLES.map(role => ({ role, providerId: role === "main" ? "canonical" : "old-only",
      modelId: role === "main" ? "formal-model" : "retired-model" })) },
    { mainAgentConfigId: "main", subagentOrchestrationId: "retired" });
  const config = { mainPrompt: { mode: "builtin" as const },
    mainModel: { providerId: "canonical", modelId: "formal-model", candidateModelId: "canonical-model-id" },
    subagents: { mode: "orchestration" as const, orchestrationId: "retired" } };
  const settings: ModelSettingsSnapshot = { providers: [], mainAgentConfigs: [bundle.mainAgentConfig],
    routeProfiles: [], agentTemplates: [], mainAgentPrompts: [], subagentOrchestrations: [{ ...bundle.subagentOrchestration,
      strategy: { kind: "autonomous", guidancePrompt: "RETIRED STRATEGY" },
    }] };
  const runtime: ThreadRuntimeConfig = {
    ...buildAcpThreadRuntimeConfig(),
    ...materializeThreadOrchestrationSnapshot(settings, config),
    auxiliaryModel: { providerId: "canonical", modelId: "aux", candidateModelId: "aux-id" },
    mainAgentModelOverride: { providerId: "canonical", modelId: "main-override", candidateModelId: "override-id" },
  };
  return { selection: config, runtime, settings };
}

test("an upgraded previous session keeps main/stateless settings and history, not retired dispatch", () => {
  const { runtime, settings } = fixture();
  const raw = structuredClone(runtime);
  expect(raw.resolvedOrchestrationSnapshot?.agents.length).toBeGreaterThan(0);
  expect(isRetiredSubagentPreset(runtime)).toBe(true);
  const projected = projectRetiredSubagentPreset(runtime);
  expect(projected.orchestrationSelection?.subagents).toEqual({ mode: "none" });
  expect(projected.resolvedOrchestrationSnapshot?.agents).toEqual([]);
  expect(projected.resolvedOrchestrationSnapshot?.subagentOrchestrationDisplayName).toBeUndefined();
  expect(projected.resolvedOrchestrationSnapshot?.strategy).toEqual({ kind: "autonomous" });
  expect(projected.resolvedOrchestrationSnapshot?.mainAgent).toEqual(raw.resolvedOrchestrationSnapshot?.mainAgent);
  expect(projected.auxiliaryModel).toEqual(raw.auxiliaryModel);
  expect(projected.mainAgentModelOverride).toEqual(raw.mainAgentModelOverride);
  expect(Object.values(projected.subagentEnabled).every(value => !value)).toBe(true);
  expect(runtime).toEqual(raw);
  expect(projectRetiredSubagentPreset(projected)).toBe(projected);
  expect(runtimeRoleRoutesFromOrchestrationSnapshot(projected.resolvedOrchestrationSnapshot!, projected.mainAgentModelOverride))
    .toMatchObject([{ role: "main", modelId: "main-override", candidateModelId: "override-id" }]);
  expect(resolveHarnessOrchestrationSelection("pi", settings, { orchestrationSelection: raw.orchestrationSelection! })?.subagents)
    .toEqual({ mode: "none" });
  const thread = { id: "running", title: "Fixture", status: "running", runtimeConfig: runtime } as ThreadSummary;
  expect(collectProviderDeleteReferences("old-only", [thread])).toEqual([]);
  expect(collectProviderDeleteReferences("canonical", [thread])).toHaveLength(1);
});

test("modern materialized children stay when managed, but injected unowned children never start", () => {
  const { runtime } = fixture();
  const clean = projectRetiredSubagentPreset(runtime);
  const modern = { ...clean, resolvedOrchestrationSnapshot: { ...clean.resolvedOrchestrationSnapshot!,
    agents: runtime.resolvedOrchestrationSnapshot!.agents } };
  expect(isRetiredSubagentPreset(modern)).toBe(false);
  expect(projectRetiredSubagentPreset(modern)).toBe(modern);
  expect(projectRetiredSubagentPreset(modern, true).resolvedOrchestrationSnapshot?.agents).toEqual([]);
  expect(modern.resolvedOrchestrationSnapshot.agents.length).toBeGreaterThan(0);
});
