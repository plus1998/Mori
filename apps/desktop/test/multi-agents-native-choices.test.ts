import { expect, test } from "bun:test";
import { multiAgentsNativeChoices } from "../src/renderer/MultiAgentsPanel";
import type { ProjectSubagentDefinition, ProjectSubagentSettingsView as View } from "../src/shared/project-subagent-settings";

function def(key: string, source: ProjectSubagentDefinition["source"] = "mori"): ProjectSubagentDefinition {
  return { roleId: key, templateId: key, agentKey: key, name: "label-" + key, source };
}
function roster(threadId: string, definitions: ProjectSubagentDefinition[]): View {
  return { workspacePath: "/fixture", threadId, coreKind: "codex", revision: 1, definitions,
    capability: { canDispatch: true, canEditModels: true }, issues: [],
    roles: definitions.map(({ roleId }) => ({ roleId, enabled: true, selection: { mode: "follow-main" } })) };
}

test("native member options join enabled roles to their actual definitions by ID in one scope", () => {
  const a = roster("A", [def("agent"), def("explorer", "codex-native"), def("old", "legacy"), def("off"), def("invalid")]);
  a.issues.push({ roleId: "invalid", code: "candidate-missing" });
  a.roles.find(role => role.roleId === "off")!.enabled = false;
  a.definitions.push(def("not-selected"));
  a.roles.push({ roleId: "definition-missing", enabled: true, selection: { mode: "follow-main" } });
  expect([...multiAgentsNativeChoices(a)]).toEqual([["agent", "label-agent"], ["explorer", "label-explorer"]]);
  expect([...multiAgentsNativeChoices(roster("B", [def("only-b")])).keys()]).toEqual(["only-b"]);
  expect([...multiAgentsNativeChoices(undefined)]).toEqual([]);
});

test("a host-disabled or unsupported Harness never imports options; duplicate wire keys cannot pick a different role", () => {
  const a = roster("A", [def("name"), { ...def("another-id"), agentKey: "name" }, def("main"), def("safe")]);
  expect([...multiAgentsNativeChoices(a).keys()]).toEqual(["safe"]);
  expect([...multiAgentsNativeChoices({ ...a, coreKind: "acp" })]).toEqual([]);
  expect([...multiAgentsNativeChoices({ ...a, capability: { ...a.capability, canDispatch: false } })]).toEqual([]);
});

test("a built-in template explicitly selected by the modern roster is still eligible", () => {
  const built = def("reviewer", "legacy");
  built.template = { id: built.templateId, name: built.name, description: "", prompt: "", whenToUse: "",
    defaultTools: { allowed: [], disallowed: [], delegation: { enabled: false } }, allowDelegation: false,
    skills: [], mcpServers: [], builtIn: true, source: "built_in", updatedAt: "2026-01-01T00:00:00Z" };
  expect([...multiAgentsNativeChoices(roster("A", [built])).keys()]).toEqual(["reviewer"]);
});
