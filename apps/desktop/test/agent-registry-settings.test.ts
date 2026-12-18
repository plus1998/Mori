import { expect, test } from "bun:test";
import { mergeAgentRegistrySettings } from "../src/main/agent-registry-settings";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";
import type { ModelSettingsSnapshot } from "../src/shared/ipc";

function emptySettings(): ModelSettingsSnapshot {
  return { providers: [], routeProfiles: [], agentTemplates: [],
    mainAgentConfigs: [], mainAgentPrompts: [], subagentOrchestrations: [] };
}

test("registry keeps prompts and templates but never exposes retired subagent orchestration", () => {
  const template = createBuiltInAgentTemplates()[0]!;
  const custom = { ...template, id: "custom.explore", builtIn: false, source: "user" as const };
  const prompt = { id: "prompt", name: "Prompt", mode: "custom_append" as const,
    prompt: "Do research", updatedAt: "", source: "user" as const };
  const orchestration = { id: "subagents", name: "Subagents", agents: [],
    strategy: { kind: "autonomous" as const }, updatedAt: "", source: "user" as const };
  const merged = mergeAgentRegistrySettings({ ...emptySettings(), subagentOrchestrations: [orchestration] }, {
    listAgentTemplates: () => [template, custom],
    listMainAgentPrompts: () => [prompt],
  });
  expect(merged.agentTemplates).toEqual([custom]);
  expect(merged.mainAgentPrompts).toEqual([prompt]);
  expect(merged.subagentOrchestrations).toEqual([]);
  expect(merged.mainAgentConfigs).toEqual([]);
});

test("Login provider is available for direct account selection", () => {
  const merged = mergeAgentRegistrySettings(emptySettings(), {
    listAgentTemplates: () => [],
    listMainAgentPrompts: () => [],
  });
  expect(merged.providers[0]?.id).toBe("openai");
  expect(merged.mainAgentConfigs).toEqual([]);
});

test("an empty registry stays empty, and stale sync flags cannot make reserved Mori IDs selectable", async () => {
  const { syncableAgentTemplates } = await import("../src/main/supabase-settings-sync");
  const { resolveAgentTemplateCatalog } = await import("../src/shared/agent-orchestration");
  const old = createBuiltInAgentTemplates().map(t => ({ ...t, source:"user" as const, builtIn:false }));
  const sameName = { ...old[2]!, id:"user.owned.coder" };
  expect(resolveAgentTemplateCatalog()).toEqual([]);
  expect(resolveAgentTemplateCatalog([...old, sameName])).toEqual([sameName]);
  expect(syncableAgentTemplates([...old, sameName])).toEqual([sameName]);
});
