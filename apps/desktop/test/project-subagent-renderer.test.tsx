import { expect, test } from "bun:test";
import { AgentModelRows } from "../src/renderer/ComposerAgentModels";
import { subagentIssueText } from "../src/renderer/project-subagent-controls";
import { renderLocalized } from "./i18n-test";

test("the shared roster row shows inheritance, enabled state and an invalid model without changing the main row", () => {
  const labels = [
    { role: "main", displayName: "主模型", title: "主模型", modelId: "main-fixture", main: true },
    { role: "review", displayName: "复核", title: "复核", main: false },
    { role: "build", displayName: "构建", title: "构建", main: false },
  ];
  const output = renderLocalized(<AgentModelRows labels={labels} subagentSettings={null} canEditSubagents
    modelControls={{
      coreKind: "pi",
      eligibleCandidateIds: new Set(["allowed-candidate"]),
      enabled: { review: true, build: false },
      models: { build: { providerId: "fixture", modelId: "removed-model", candidateModelId: "stable" } },
      issues: { build: subagentIssueText("candidate-missing", true) },
      onSelect: () => {},
      onToggle: () => {},
    }} />, "zh-CN");
  expect(output).toContain("Main Fixture");
  expect(output).toContain("跟随主模型");
  expect(output).toContain("候选模型已不存在");
  expect(output).toContain('aria-invalid="true"');
  expect(output.match(/aria-checked="true"/g)?.length).toBe(1);
  expect(output.match(/aria-checked="false"/g)?.length).toBe(1);
});

test("legacy roster without capability keeps its model label and has no model editor", () => {
  const output = renderLocalized(<AgentModelRows labels={[
    { role: "review", displayName: "Review", title: "Review", modelId: "legacy-model", main: false },
  ]} subagentSettings={null} canEditSubagents={false} />);
  expect(output).toContain("Legacy Model");
  expect(output).not.toContain("composer-model-trigger");
});

test("composer mention action and inline picker require an enabled role and a verified route", () => {
  const labels = [{ role: "review", displayName: "Review", title: "Review", main: false }];
  const base = { coreKind: "pi", enabled: { review: true }, models: {}, onSelect: () => {}, onToggle: () => {} };
  const options = { labels, subagentSettings: null, canEditSubagents: true, onMentionSubagent: () => {} };
  const ready = renderLocalized(<AgentModelRows {...options}
    modelControls={{ ...base, eligibleCandidateIds: new Set(["compatible"]) }} />, "en-US");
  expect(ready).toContain("Mention Review for this turn");
  expect(ready).toContain("composer-model-trigger");
  const unsupported = renderLocalized(<AgentModelRows {...options}
    modelControls={{ ...base, eligibleCandidateIds: new Set(), issues: { review: "Main route unavailable" } }} />, "en-US");
  expect(unsupported).not.toContain("Mention Review");
  expect(unsupported).not.toContain("composer-model-trigger");
  expect(unsupported).toContain("Main route unavailable");
});

test("ambiguous enabled names and disabled roles do not insert turn authorization", () => {
  const labels = ["Review", "Review", "Draft"].map((displayName, idx) =>
    ({ role: String(idx), displayName, title: displayName, main: false }));
  const output = renderLocalized(<AgentModelRows labels={labels} subagentSettings={null}
    canEditSubagents onMentionSubagent={() => {}}
    modelControls={{ coreKind: "pi", eligibleCandidateIds: new Set(["compatible"]),
      enabled: { "0": true, "1": true, "2": false }, models: {}, onSelect: () => {}, onToggle: () => {} }} />, "en-US");
  expect(output).not.toContain("Mention Review");
  expect(output).not.toContain("Mention Draft");
});

test("filtering duplicate role descriptions cannot authorize ambiguous names and preserves model, switch and hints", () => {
  const labels = ["Frontend", "Storage"].map(title => ({ role: title, displayName: "Coder", title, main: false }));
  const output = renderLocalized(<AgentModelRows labels={labels} query="Storage" subagentSettings={null}
    canEditSubagents onMentionSubagent={() => {}}
    modelControls={{ coreKind: "pi", eligibleCandidateIds: new Set(["compatible"]),
      enabled: { Frontend: true, Storage: true }, models: { Storage: {
        providerId: "private-endpoint", modelId: "very-long-model-name-for-subagent-0123456789",
      } }, onSelect: () => {}, onToggle: () => {} }} />, "en-US");
  expect(output).toContain("Enable only one role");
  expect(output).not.toContain("Mention Coder");
  expect(output).not.toContain("Frontend");
  expect(output).toContain("Storage");
  expect(output).toContain("very-long-model-name-for-subagent-0123456789");
  expect(output).not.toContain("private-endpoint · ");
  expect(output.match(/aria-checked="true"/g)).toHaveLength(1);
});

test("Codex follow-main roles can be picked and mentioned without offering a model change", () => {
  const labels = ["First scope", "Other scope"].map(title => ({ role: title, displayName: "Review", title, main: false }));
  const rendered = renderLocalized(<AgentModelRows labels={labels}
    subagentSettings={null} canEditSubagents onMentionSubagent={() => {}}
    modelControls={{ coreKind: "codex", canMention: true, eligibleCandidateIds: new Set(), models: {},
      enabled: { "First scope": true, "Other scope": true }, onSelect: () => {}, onToggle: () => {} }}
  />, "en-US");
  expect(rendered).toContain("Mention Review · First scope");
  expect(rendered).toContain("Mention Review · Other scope");
  expect(rendered).not.toContain("composer-model-trigger");
});

test("Codex Login presents only confirmed models for the selected account and keeps snapshots read-only", () => {
  const labels = [{ role: "review", displayName: "Reviewer", title: "Review", main: false }];
  const control = { coreKind: "codex", canMention: true, enabled: { review: true },
    models: { review: { providerId: "openai", modelId: "codex-b", accountId: "fixture-account", candidateModelId: "b", codexReasoningEffort: "medium" } },
    onSelect: () => {}, onToggle: () => {} };
  const readonly = renderLocalized(<AgentModelRows labels={labels} subagentSettings={null} canEditSubagents modelControls={control} />);
  expect(readonly).toContain("Codex B");
  expect(readonly).not.toContain('role="combobox"');
  const next = renderLocalized(<AgentModelRows labels={labels} subagentSettings={null} canEditSubagents modelControls={{
    ...control, canResetCodexModel: true, codexLoginChoices: { accountId: "fixture-account",
      models: [{ id: "b", modelId: "codex-b", displayName: "Account B model",
        supportedReasoningEfforts: ["medium"], defaultReasoningEffort: "medium" }] },
  }} />);
  expect(next).toContain('role="combobox"');
  expect(next).toContain("Account B model");
  expect(next).toContain("model default");
  expect(next).not.toContain("OAuth");
  expect(next).not.toContain("fixture-account");
});

test("the @ menu uses precise enabled project roles and distinguishes equal labels", async () => {
  const { projectSubagentReferences } = await import("../src/renderer/project-subagent-controls");
  const role = (id: string, description: string) => ({ roleId: id, agentKey: id, templateId: id, name: "Coder", description });
  const roles = ["builtin.coder", "custom-coder", "broken-coder", "off-coder"].map(roleId =>
    ({ roleId, enabled: roleId !== "off-coder", selection: { mode: "follow-main" as const } }));
  const view = { workspacePath: "/fixture", coreKind: "codex" as const, threadId: "fixture",
    revision: 8, roles, definitions: [role("builtin.coder", ""), role("custom-coder", "数据库与迁移"),
      role("broken-coder", "不可用"), role("off-coder", "尚未启用")],
    issues: [{ roleId: "broken-coder", code: "candidate-missing" as const }],
    capability: { canEditModels: false, canDispatch: true },
  };
  const matches = projectSubagentReferences(view, true);
  expect(matches.map(({ id, detail }) => [id, detail])).toEqual([
    ["builtin.coder", "#1 · 跟随主模型"], ["custom-coder", "数据库与迁移 · 跟随主模型"],
  ]);
  expect(projectSubagentReferences({ ...view, capability: { canEditModels: false, canDispatch: false } }, true)).toEqual([]);
});
