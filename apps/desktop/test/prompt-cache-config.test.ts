import { expect, test } from "bun:test";
import {
  buildResourcesFromRouteProfile,
  type OrchestrationResourceBundle,
  resolveOrchestrationSnapshot,
} from "../src/shared/agent-orchestration";
import type { McpServerConfigView, ModelSettingsSnapshot } from "../src/shared/ipc";
import {
  buildOrchestrationRuntimeKey,
  formatPromptCacheConfigDriftHint,
  formatPromptCacheConfigDriftMessage,
  formatSnapshotModelStack,
  resolvePromptCacheConfigDrift,
  resolvePromptCacheOrchestrationLabel,
} from "../src/shared/prompt-cache-config";
import type { ThreadRuntimeConfig } from "../src/shared/thread-runtime-config";

function bundle(id: string): OrchestrationResourceBundle {
  return buildResourcesFromRouteProfile(
    {
      id: "coding-default",
      name: "Default coding",
      routes: [
        { role: "main", providerId: "p1", modelId: "m1" },
        { role: "explore", providerId: "p1", modelId: "m1" },
        { role: "architect", providerId: "p1", modelId: "m1" },
        { role: "coder", providerId: "p1", modelId: "m1" },
        { role: "reviewer", providerId: "p1", modelId: "m1" },
        { role: "tester", providerId: "p1", modelId: "m1" },
      ],
      createdAt: "2026-07-27T00:00:00.000Z",
      updatedAt: "2026-07-27T00:00:00.000Z",
    },
    {
      mainAgentConfigId: `${id}.main`,
      subagentOrchestrationId: `${id}.subagents`,
      updatedAt: "2026-07-27T00:00:00.000Z",
    },
  );
}

const bundleA = bundle("a");
const bundleB = bundle("b");
const settings: ModelSettingsSnapshot = {
  providers: [
    {
      id: "p1",
      name: "GPT",
      baseUrl: "https://example.com",
      requestPath: "",
      version: "v1",
      apiCompat: "anthropic",
      defaultModel: "m1",
      enabled: true,
      hasApiKey: true,
      createdAt: "2026-07-27T00:00:00.000Z",
      updatedAt: "2026-07-27T00:00:00.000Z",
    },
    {
      id: "p2",
      name: "DeepSeek",
      baseUrl: "https://example.com",
      requestPath: "",
      version: "v1",
      apiCompat: "anthropic",
      defaultModel: "m2",
      enabled: true,
      hasApiKey: true,
      createdAt: "2026-07-27T00:00:00.000Z",
      updatedAt: "2026-07-27T00:00:00.000Z",
    },
  ],
  routeProfiles: [],
  agentTemplates: [],
  mainAgentConfigs: [bundleA.mainAgentConfig, bundleB.mainAgentConfig],
  mainAgentPrompts: [],
  subagentOrchestrations: [bundleA.subagentOrchestration, bundleB.subagentOrchestration],
};
const mcpServers = [
  { name: "github", enabled: true },
  { name: "mongo", enabled: true },
] as McpServerConfigView[];

function config(
  resourceBundle: OrchestrationResourceBundle = bundleA,
  overrides: Partial<ThreadRuntimeConfig> = {},
): ThreadRuntimeConfig {
  const snapshot = resolveOrchestrationSnapshot(resourceBundle.selection, {
    mainAgentConfigs: settings.mainAgentConfigs,
    mainAgentPrompts: settings.mainAgentPrompts,
    subagentOrchestrations: settings.subagentOrchestrations,
  });
  return {
    orchestrationSelection: resourceBundle.selection,
    resolvedOrchestrationSnapshot: snapshot,
    subagentEnabled: {
      explore: true,
      architect: true,
      coder: true,
      reviewer: true,
      tester: true,
    },
    sessionMode: "agent",
    bashReviewMode: "always",
    ...overrides,
  };
}

test("resolvePromptCacheConfigDrift detects orchestration and MCP changes", () => {
  const baseline = config(bundleA, { mcpServersEnabled: { github: true, mongo: false } });
  expect(
    resolvePromptCacheConfigDrift({
      baseline,
      current: config(bundleB, { mcpServersEnabled: { github: true, mongo: false } }),
      settings,
      mcpServers,
    }),
  ).toEqual(["orchestration"]);
  expect(
    resolvePromptCacheConfigDrift({
      baseline,
      current: config(bundleA, { mcpServersEnabled: { github: true, mongo: true } }),
      settings,
      mcpServers,
    }),
  ).toEqual(["mcp"]);
});

test("orchestration runtime key includes snapshot content but ignores resolution time", () => {
  const original = config().resolvedOrchestrationSnapshot!;
  const edited = structuredClone(original);
  edited.mainAgent.prompt = "Changed prompt content";
  edited.resolvedAt = "2027-01-01T00:00:00.000Z";
  expect(buildOrchestrationRuntimeKey(original, original.selection)).not.toBe(
    buildOrchestrationRuntimeKey(edited, edited.selection),
  );
  const timestampOnly = { ...original, resolvedAt: "2027-01-01T00:00:00.000Z" };
  expect(buildOrchestrationRuntimeKey(original, original.selection)).toBe(
    buildOrchestrationRuntimeKey(timestampOnly, timestampOnly.selection),
  );
});

test("reordering main model fields does not report orchestration drift", () => {
  const selection = {
    mainModel: {
      providerId: "openai",
      modelId: "gpt-6.2-sol",
      accountId: "account",
      thinkingEffort: "high",
      serviceTier: "fast",
    },
    mainPrompt: { mode: "builtin" },
    subagents: { mode: "none" },
  } as const;
  const snapshot = resolveOrchestrationSnapshot(selection, settings);
  const storedSnapshot = {
    ...snapshot,
    selection: {
      ...selection,
      mainModel: {
        accountId: "account",
        modelId: "gpt-6.2-sol",
        providerId: "openai",
        serviceTier: "fast",
        thinkingEffort: "high",
      } as const,
    },
  };
  expect(
    resolvePromptCacheConfigDrift({
      baseline: config(bundleA, { resolvedOrchestrationSnapshot: storedSnapshot }),
      current: config(bundleA, { resolvedOrchestrationSnapshot: snapshot }),
      settings,
      mcpServers,
    }),
  ).toEqual([]);
});

test("resolvePromptCacheConfigDrift detects model, prompt, Skill and MCP changes", () => {
  const baseline = config();
  expect(
    resolvePromptCacheConfigDrift({
      baseline,
      current: config(bundleA, {
        mainAgentModelOverride: { providerId: "p1", modelId: "m2", thinkingEffort: "high" },
      }),
      settings,
      mcpServers,
    }),
  ).toEqual(["main_model"]);
  expect(
    resolvePromptCacheConfigDrift({
      baseline,
      current: config(bundleA, { mainAgentSystemPromptPresetOverride: "custom_append" }),
      settings,
      mcpServers,
    }),
  ).toEqual(["system_prompt"]);
  expect(
    resolvePromptCacheConfigDrift({
      baseline: config(bundleA, { skillsEnabled: { "project:a": true } }),
      current: config(bundleA, { skillsEnabled: { "project:a": true, "user:b": true } }),
      settings,
      mcpServers,
    }),
  ).toEqual(["skills"]);
});

test("orchestration label and model stack use snapshot display names", () => {
  const runtimeConfig = config();
  const snapshot = structuredClone(runtimeConfig.resolvedOrchestrationSnapshot!);
  const explore = snapshot.agents.find((agent) => agent.agentKey === "explore");
  if (!explore) throw new Error("Missing Explore fixture.");
  explore.modelRef = { providerId: "p2", modelId: "m2" };
  runtimeConfig.resolvedOrchestrationSnapshot = snapshot;
  expect(resolvePromptCacheOrchestrationLabel(settings, runtimeConfig)).toEqual({
    modelStack: "GPT+DeepSeek",
    orchestrationName: "Default coding Main Config / 内置提示词 / Default coding Subagents",
  });
  expect(formatSnapshotModelStack(snapshot, settings.providers)).toBe("GPT+DeepSeek");
});

test("prompt cache drift messages describe orchestration changes", () => {
  const orchestrationLabel = { modelStack: "GPT+DeepSeek", orchestrationName: "Composer" };
  expect(formatPromptCacheConfigDriftHint(["orchestration", "mcp"], { orchestrationLabel })).toContain(
    "已经变更为 GPT+DeepSeek（Composer）",
  );
  expect(formatPromptCacheConfigDriftMessage(["orchestration"], { orchestrationLabel })).toBe(
    "已经变更为 GPT+DeepSeek（Composer）",
  );
});

test("resolvePromptCacheConfigDrift returns empty when signatures match", () => {
  expect(
    resolvePromptCacheConfigDrift({
      baseline: config(bundleA, { mcpServersEnabled: { github: true } }),
      current: config(bundleA, { mcpServersEnabled: { github: true } }),
      settings,
      mcpServers,
    }),
  ).toEqual([]);
});

test("reopening a Codex conversation with an independent roster cannot erase roles or fake a model switch", async () => {
  const { pruneThreadRuntimeConfigReferences, resolveThreadRuntimeConfigEdit } =
    await import("../src/shared/thread-runtime-config-references");
  const selection = { mainModel: { providerId: "openai", modelId: "gpt-6.1-terra", accountId: "synthetic-A" },
    mainPrompt: { mode: "builtin" as const }, subagents: { mode: "none" as const } };
  const baseline = config();
  const nativeRole = structuredClone(baseline.resolvedOrchestrationSnapshot!.agents[0]!);
  nativeRole.modelRef = selection.mainModel;
  const requested: ThreadRuntimeConfig = {
    ...baseline, orchestrationSelection: selection,
    resolvedOrchestrationSnapshot: {
      ...resolveOrchestrationSnapshot(selection, settings), agents: [nativeRole],
    },
  };
  const wasPrunedOnRead = pruneThreadRuntimeConfigReferences(settings, requested);
  expect(wasPrunedOnRead.resolvedOrchestrationSnapshot?.agents).toEqual([]);
  expect(resolvePromptCacheConfigDrift({
    baseline: requested, current: wasPrunedOnRead, settings, mcpServers,
  })).toEqual(["subagents"]);
  const options = { preserveUnavailableMain: true, preserveManagedSubagents: true };
  const ordinary = resolveThreadRuntimeConfigEdit(settings, requested, requested, () => true, options);
  expect(ordinary.resolvedOrchestrationSnapshot?.agents).toEqual([nativeRole]);
  expect(resolvePromptCacheConfigDrift({ baseline: requested, current: ordinary, settings, mcpServers })).toEqual([]);
  // A real model selection still changes the signature; a real roster edit has
  // its own warning and cannot claim the chat moved to another provider.
  const changed = { ...ordinary, mainAgentModelOverride: { ...selection.mainModel, modelId: "gpt-6.2-sol" } };
  expect(resolvePromptCacheConfigDrift({ baseline: ordinary, current: changed, settings, mcpServers })).toEqual(["main_model"]);
  const editedRoster = { ...ordinary, resolvedOrchestrationSnapshot: {
    ...ordinary.resolvedOrchestrationSnapshot!, agents: [{ ...nativeRole, enabled: false }],
  } };
  const roleDrift = resolvePromptCacheConfigDrift({ baseline: ordinary, current: editedRoster, settings, mcpServers });
  expect(roleDrift).toEqual(["subagents"]);
  expect(formatPromptCacheConfigDriftHint(roleDrift)).toContain("SubAgents 配置已变更");
  expect(formatPromptCacheConfigDriftHint(roleDrift)).not.toContain("已经变更为");
});

test("normalizing dormant legacy role rows is not effective prompt cache drift", () => {
  const previous = config();
  const row = previous.resolvedOrchestrationSnapshot!.agents[0]!;
  row.enabled = false;
  const next = { ...previous, resolvedOrchestrationSnapshot: {
    ...previous.resolvedOrchestrationSnapshot!, agents: previous.resolvedOrchestrationSnapshot!.agents.slice(1),
  } };
  expect(resolvePromptCacheConfigDrift({ baseline: previous, current: next, settings, mcpServers })).toEqual([]);
});
