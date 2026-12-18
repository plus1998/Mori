import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { ProjectSubagentSettingsStore } from "../src/main/project-subagent-settings-store";
import { freezePiSessionRoleDefinitions, resolvePiProjectSubagentTurn } from "../src/main/pi-project-subagent-roster";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";
test("Claude scopes pin templates locally and never rewrite Pi or project defaults", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ProjectSubagentSettingsStore(db); store.initialize();
    const project = {workspacePath:"/fixture", coreKind:"claude" as const};
    const a = {...project,threadId:"a"}, b={...project,threadId:"b"};
    const template=createBuiltInAgentTemplates()[0]!;
    const roles=[{roleId:"stable",enabled:true,selection:{mode:"follow-main" as const}}];
    const defs=[{roleId:"stable",agentKey:"fixture",name:"Fixture",templateId:template.id,template}];
    store.save(project,roles,0);
    store.snapshot(a,{revision:1,roles,claudeRoleDefinitions:freezePiSessionRoleDefinitions(roles,defs)});
    store.snapshot(b,{revision:1,roles:[],claudeRoleDefinitions:[]});
    store.save({...a,coreKind:"pi"},[],0,[]);
    store.save(project,[],1);
    expect(store.get(a)?.claudeRoleDefinitions?.[0]?.template?.prompt).toBe(template.prompt);
    expect(resolvePiProjectSubagentTurn({roles,definitions:defs,issues:[{roleId:"stable",code:"candidate-missing"}]}).roles).toEqual([]);
    expect(resolvePiProjectSubagentTurn({roles,definitions:defs,issues:[{roleId:"stable",code:"candidate-missing"}],userText:"请用 SubAgents「Fixture」：检查",pickedRoleId:"stable"}).issue?.code).toBe("candidate-missing");
    store.deleteClaudeThreadScope("a");
    expect(store.get(a)).toBeUndefined();
    expect(store.get(b)?.claudeRoleDefinitions).toEqual([]);
    expect(store.get({...a,coreKind:"pi"})?.piRoleDefinitions).toEqual([]);
  } finally { db.close(); }
});

test("same display name preserves two distinct runtime SDK keys without modifying the visible prompt", async () => {
  const { claudePickedRoleHint } = await import("../src/main/claude-subagent-picker-hint");
  const visible = "请用 SubAgents「Reviewer」：检查结果";
  const one = claudePickedRoleHint("reviewer-a");
  const two = claudePickedRoleHint("reviewer-b");
  expect(one).toContain('"reviewer-a"');
  expect(two).toContain('"reviewer-b"');
  expect(one).not.toEqual(two);
  expect(one).not.toContain(visible);
  expect(two).not.toContain(visible);
});
