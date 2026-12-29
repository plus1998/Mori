import { expect, test } from "bun:test";
import { WorkspaceFloatingCards } from "../src/renderer/WorkspaceFloatingCards";
import { AgentModelRows } from "../src/renderer/ComposerAgentModels";
import type { ProjectSubagentSettingsView } from "../src/shared/project-subagent-settings";
import { renderLocalized } from "./i18n-test";

const fixture: ProjectSubagentSettingsView = {
  workspacePath: "/fixture", threadId: "fixture-thread", coreKind: "codex", revision: 3, issues: [],
  capability: { canEditModels: true, canSelectRoles: true, canDispatch: true },
  roles: [
    { roleId: "native/worker", enabled: true, selection: { mode: "explicit", model: {
      providerId: "openai", modelId: "fixture-codex-model", candidateModelId: "native-model-id",
    } } },
    { roleId: "native/explorer", enabled: false, selection: { mode: "follow-main" } },
    { roleId: "mori-review", enabled: true, selection: { mode: "follow-main" } },
  ],
  definitions: [
    { roleId: "native/worker", agentKey: "worker", name: "worker", templateId: "fixture.worker", source: "codex-native" },
    { roleId: "native/explorer", agentKey: "explorer", name: "explorer", templateId: "fixture.explorer", source: "codex-native" },
    { roleId: "mori-review", agentKey: "review", name: "Project review", templateId: "mori-review", source: "mori" },
  ],
  codexApplication: { phase: "pending", canRestorePrevious: false },
};

test("Cards shows the same saved role names and models, no unselected legacy or falsely running roles", () => {
  const output = renderLocalized(<WorkspaceFloatingCards
    hasActiveThread projectSubagents={{ view: fixture }}
    agentModelLabels={[{ role: "explore", displayName: "Stale legacy roster", title: "Old", main: false }]} />, "zh-CN");
  expect(output).toContain("SubAgents 配置");
  expect(output).toContain("已保存，下一轮应用");
  expect(output).toContain("worker");
  expect(output).toContain("Codex 内置");
  expect(output).toContain("Fixture Codex Model");
  expect(output).toContain("Project review");
  expect(output).toContain("跟随主模型");
  expect(output).not.toContain("explorer");
  expect(output).not.toContain("Stale legacy roster");
  expect(output).not.toContain("workspace-subagent-runs");
  expect(output).not.toContain('role="switch"');
});

test("the picker separates native and Mori options and does not insert @ for unselected native roles", () => {
  const output = renderLocalized(<AgentModelRows subagentSettings={null} canEditSubagents
    onMentionSubagent={() => {}} modelControls={{ coreKind: "codex", models: {},
      enabled: Object.fromEntries(fixture.roles.map(role => [role.roleId, role.enabled])),
      onSelect: () => {}, onToggle: () => {}, canMention: true,
    }} labels={fixture.definitions.map(def => ({
      role: def.roleId, displayName: def.name, main: false, title: def.name, nativeCodex: def.source === "codex-native",
    }))} />, "zh-CN");
  expect(output.indexOf("Codex 内置")).toBeLessThan(output.indexOf("Mori 角色"));
  expect(output).toContain("在本轮点名「worker」");
  expect(output).not.toContain("在本轮点名「explorer」");
  expect(output).toContain("explorer 已停用");
});

test("native names can be inspected in a read-only conversation without a switch or @ grant", () => {
  const output = renderLocalized(<AgentModelRows subagentSettings={null} canEditSubagents
    onMentionSubagent={() => {}} modelControls={{ coreKind: "codex", models: {}, enabled: {},
      onSelect: () => {}, canMention: false, codexRosterReadOnly: true,
    }} labels={fixture.definitions.filter(def => def.source === "codex-native").map(def => ({
      role: def.roleId, displayName: def.name, main: false, title: def.name, nativeCodex: true,
    }))} />, "zh-CN");
  expect(output).toContain("当前会话只能查看角色");
  expect(output).toContain("worker");
  expect(output).toContain("explorer");
  expect(output).not.toContain('role="switch"');
  expect(output).not.toContain("在本轮点名");
});

test("Claude workspace groups enabled native and custom roles separately", () => {
  const view: ProjectSubagentSettingsView = { ...fixture, coreKind: "claude", definitions: [
    { ...fixture.definitions[0]!, name: "Explore", source: "claude-native" }, fixture.definitions[2]!,
  ] };
  const output = renderLocalized(<WorkspaceFloatingCards hasActiveThread projectSubagents={{ view }} />, "zh-CN");
  expect(output).toMatch(/Claude 内置.*Explore.*自定义子代理.*Project review/s);
});

test("Claude picker keeps separate switches for built-in and custom roles", () => {
  const output = renderLocalized(<AgentModelRows subagentSettings={null} canEditSubagents
    onMentionSubagent={() => {}} modelControls={{ coreKind: "claude", models: {},
      enabled: { explore: true, plan: false, review: true },
      onSelect: () => {}, onToggle: () => {}, canMention: true,
    }} labels={[
      { role: "review", displayName: "Review", main: false, title: "Review" },
      { role: "explore", displayName: "Explore", main: false, title: "Explore", nativeClaude: true },
      { role: "plan", displayName: "Plan", main: false, title: "Plan", nativeClaude: true },
    ]} />, "zh-CN");
  expect(output).toMatch(/Claude 内置.*Explore.*Plan.*自定义子代理.*Review/s);
  expect(output.match(/role="switch"/g)).toHaveLength(3);
  expect(output).toContain("Plan 已停用");
  expect(output).toContain("在本轮点名「Explore」");
  expect(output).toContain("在本轮点名「Review」");
});

test("project subagents card collapses by default while loading or with more than three enabled roles", () => {
  const loadingOutput = renderLocalized(<WorkspaceFloatingCards hasActiveThread projectSubagents={{}} />, "zh-CN");
  expect(loadingOutput).toContain('aria-controls="workspace-agents-body"');
  expect(loadingOutput).toContain('aria-expanded="false"');
  expect(loadingOutput).not.toContain('id="workspace-agents-body"');

  const fourRoles: ProjectSubagentSettingsView = {
    ...fixture,
    roles: [
      { roleId: "r1", enabled: true, selection: { mode: "follow-main" } },
      { roleId: "r2", enabled: true, selection: { mode: "follow-main" } },
      { roleId: "r3", enabled: true, selection: { mode: "follow-main" } },
      { roleId: "r4", enabled: true, selection: { mode: "follow-main" } },
    ],
    definitions: [
      { roleId: "r1", agentKey: "r1", name: "R1", templateId: "r1", source: "mori" },
      { roleId: "r2", agentKey: "r2", name: "R2", templateId: "r2", source: "mori" },
      { roleId: "r3", agentKey: "r3", name: "R3", templateId: "r3", source: "mori" },
      { roleId: "r4", agentKey: "r4", name: "R4", templateId: "r4", source: "mori" },
    ],
  };
  const fourOutput = renderLocalized(<WorkspaceFloatingCards hasActiveThread projectSubagents={{ view: fourRoles }} />, "zh-CN");
  expect(fourOutput).toContain('aria-controls="workspace-agents-body"');
  expect(fourOutput).toContain('aria-expanded="false"');
  expect(fourOutput).not.toContain('id="workspace-agents-body"');

  const threeRoles: ProjectSubagentSettingsView = {
    ...fourRoles,
    roles: fourRoles.roles.slice(0, 3),
    definitions: fourRoles.definitions.slice(0, 3),
  };
  const threeOutput = renderLocalized(<WorkspaceFloatingCards hasActiveThread projectSubagents={{ view: threeRoles }} />, "zh-CN");
  expect(threeOutput).toContain('aria-controls="workspace-agents-body"');
  expect(threeOutput).toContain('aria-expanded="true"');
  expect(threeOutput).toContain('id="workspace-agents-body"');
});
