import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { AgentTemplate } from "../src/shared/ipc";
import { SubagentSettingsSection } from "../src/renderer/SubagentSettingsSection";
import { renderLocalized } from "./i18n-test";

function template(index: number, builtIn: boolean): AgentTemplate {
  return {
    id: `internal-mori-role-${index}`,
    name: `Review ${index}`,
    description: "Inspect the diff.",
    prompt: "Do the review.",
    whenToUse: "When requested.",
    defaultTools: { allowed: [], disallowed: ["Bash"] },
    mcpServers: [], skills: [], allowDelegation: false, builtIn,
    source: builtIn ? "built_in" : "user",
    updatedAt: "2026-12-17T00:00:00.000Z",
  };
}

test("small libraries have no search, default permissions, internal IDs, or duplicate actions", () => {
  const html = renderLocalized(<SubagentSettingsSection onRegistryChange={() => {}}
    templates={[template(1, true), template(2, true), template(3, false)]} />, "en-US");
  expect(html).toContain("Review 1");
  expect(html).toContain("Built-in");
  expect(html).toContain("Custom");
  expect(html.match(/aria-expanded="false"/gu)).toHaveLength(3);
  for (const hidden of ["type=\"search\"", "internal-mori-role", "Inspect the diff.", "permission-chip", "Copy Review", "Edit Review"]) {
    expect(html).not.toContain(hidden);
  }
});

test("large libraries reuse the provider search styles and translated search label", () => {
  const html = renderLocalized(<SubagentSettingsSection onRegistryChange={() => {}}
    templates={Array.from({ length: 9 }, (_, index) => template(index + 1, true))} />, "zh-CN");
  expect(html).toContain("provider-list-search subagents-settings-search");
  expect(html).toContain("provider-list-search-icon");
  expect(html).toContain('aria-label="搜索角色"');
});

const appSource = readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
test("global SubAgents settings render definitions and cloud sync, not a conversation or project roster", () => {
  const start = appSource.indexOf('{settingsSection === "projectSubagents" && (');
  expect(start).toBeGreaterThan(-1);
  const end = appSource.indexOf('{settingsSection === "aboutMori"', start);
  const page = appSource.slice(start, end);
  expect(page).toContain("<MoriSubagentsRoleSettings");
  expect(page).toContain("onSync: syncCenterServerConfigDomain");
  expect(page).not.toMatch(/workspacePath|currentProject|activeThread|coreKind|ProjectSubagentsSettings/);
  expect(appSource).not.toMatch(/defaultProjectSubagents|settingsSubagentsProject/);
});

test("the conversation still opens the project roster and saves role settings", () => {
  const start = appSource.indexOf("const projectSubagents = useProjectSubagentControls(");
  const roster = appSource.slice(start, appSource.indexOf("  });", start));
  expect(roster).toContain("workspacePath: activeThread?.workspacePath || currentProjectPath");
  expect(roster).toContain("threadId: activeThread?.id");
  expect(roster).toContain("coreKind: composerCoreKind");
  expect(appSource).toContain("modelControls={projectSubagents.modelControls}");
  expect(appSource).toContain("renderComposerAgentModelsControl()");
});
