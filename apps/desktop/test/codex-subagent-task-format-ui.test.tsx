import { expect, spyOn, test } from "bun:test";
import { AgentModelRows } from "../src/renderer/ComposerAgentModels";
import { renderLocalized } from "./i18n-test";

import * as select from "../src/renderer/components/CustomSelect";

// Closed menus render only the selected label. Inspect the options passed to the real trigger.
function renderWithOptions(row: Parameters<typeof renderLocalized>[0]) {
  const trigger = spyOn(select, "CustomSelect");
  try {
    const markup = renderLocalized(row, "en-US");
    const menus = trigger.mock.calls.map(([props]) => select.parseSelectChildren(props.children).options);
    return { markup, menus };
  } finally {
    trigger.mockRestore();
  }
}

const labels = [{ role: "reviewer", displayName: "Reviewer", title: "Review", main: false }];
const options = { labels, subagentSettings: null, canEditSubagents: true };
const controls = { enabled: { reviewer: true }, models: {
  reviewer: { providerId: "unknown-vendor", modelId: "unverified-candidate" },
}, onSelect: () => {}, onToggle: () => {} };

test("native Codex copy warns about format compatibility without deciding the model family", () => {
  const row = <AgentModelRows {...options} modelControls={{ ...controls, coreKind: "codex" }} />;
  const zh = renderLocalized(row, "zh-CN");
  expect(zh).toContain("目前沿用主会话线路");
  expect(zh).toContain("Codex V2 有时会传递加密的任务上下文");
  expect(zh).not.toContain("ChatGPT");
  expect(zh).not.toContain('role="combobox"');
  expect(renderLocalized(row, "en-US")).toContain("Codex V2 may send encrypted task context");
});

test("other harnesses, including an unknown provider, do not get the Codex warning", () => {
  for (const kind of ["claude", "pi", "acp"]) {
    const markup = renderLocalized(<AgentModelRows {...options} modelControls={{ ...controls, coreKind: kind }} />, "en-US");
    expect(markup).not.toContain("encrypted task context");
  }
});

test("routed Codex renders independent API and connected account options without moving the main model", () => {
  const { markup, menus } = renderWithOptions(<AgentModelRows {...options} modelControls={{
    ...controls, coreKind: "codex", codexGatewayChoices: [
      { source: "api", group: "Vendor A", groupId: "provider-a", label: "Same Model · A",
        model: { providerId: "provider-a", modelId: "same-model", candidateModelId: "candidate-a" } },
      { source: "oauth", group: "Team", groupId: "account-1", label: "Same Model",
        model: { providerId: "eco-coding-chatgpt", modelId: "same-model", accountId: "account-1" } },
      { source: "oauth", group: "Team", groupId: "account-2", label: "Same Model",
        model: { providerId: "eco-coding-chatgpt", modelId: "same-model", accountId: "account-2" } },
    ], codexGatewayOAuthPending: [{ id: "not-loaded-account", name: "Third seat" }], loadCodexGatewayOAuthModels: async () => {},
  }} />);
  expect(markup).toContain("without changing the main model");
  expect(menus[0]?.map(option => option.groupLabel).filter(Boolean)).toEqual([
    "Vendor A", "ChatGPT OAuth · Team", "ChatGPT OAuth · Team · 2",
  ]);
  expect(markup).toContain("Load models for a connected account");
  expect(markup).toContain("Third seat");
});

test("routed submodel only offers the exact proven efforts, separately from the main model", () => {
  const model = { providerId: "api-b", modelId: "same", candidateModelId: "candidate-b" };
  const display = (efforts: Array<"medium" | "high">, selected?: "high") =>
    renderWithOptions(<AgentModelRows {...options} modelControls={{
      ...controls, coreKind: "codex", models: {
        reviewer: { ...model, ...(selected ? { codexGatewayReasoningEffort: selected } : {}) },
      },
      codexGatewayChoices: [{ source: "api", group: "API B", groupId: "api-b", label: "Same Model",
        model, reasoningEfforts: efforts }],
    }} />);
  const { markup: known, menus } = display(["medium", "high"], "high");
  expect(known).toContain('aria-label="Reviewer · Codex reasoning effort"');
  expect(menus[1]?.[0]?.label).toBe("Model default");
  expect(known).toContain('data-value="high"');
  expect(menus[1]?.map(option => option.value)).toEqual(["", "medium", "high"]);
  expect(display([]).markup).toContain("Efforts unverified; using model default");
  expect(display([], "high").markup).toContain("Saved effort unavailable");
});
