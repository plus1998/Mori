import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectSubagentSettingsStore } from "../src/main/project-subagent-settings-store";
import { createPiProjectSubagentTurnGate, freezePiSessionRoleDefinitions, mergePiSessionRoleChoices, resolvePiProjectSubagentTurn } from "../src/main/pi-project-subagent-roster";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";
import type { ProjectSubagentDefinition } from "../src/shared/project-subagent-settings";
import type { ProjectSubagentRole } from "../src/shared/project-subagent-config";

const template = createBuiltInAgentTemplates().find(t => t.name === "Coder")!;
const coder: ProjectSubagentDefinition = { roleId:"project/coder", templateId:template.id, agentKey:"coder", name:"Coder",
  source:"mori", template:{ ...template, prompt:"first prompt" } };
const reviewer: ProjectSubagentDefinition = { ...coder, roleId:"project/review", agentKey:"review", name:"Reviewer" };
const roles: ProjectSubagentRole[] = [coder,reviewer].map(def => ({
  roleId:def.roleId, enabled:true, selection:{ mode:"follow-main" },
}));

test("Pi freeze preserves original prompt, display name, tools and template version; explicit additions do not overwrite it", () => {
  const initial = freezePiSessionRoleDefinitions(roles.slice(0,1), [coder,reviewer]);
  const edited = { ...coder, name:"Changed", template:{ ...template, prompt:"changed prompt",
    defaultTools:{ ...template.defaultTools, allowed: [] } } };
  const available = mergePiSessionRoleChoices([edited,reviewer], initial);
  const added = freezePiSessionRoleDefinitions(roles, available, initial);
  expect(available[0]?.name).toBe("Coder");
  expect(added[0]?.template?.prompt).toBe("first prompt");
  expect(added[0]?.template?.defaultTools).toEqual(template.defaultTools);
  expect(added[1]?.template?.prompt).toBe("first prompt");
  expect(added[1]?.agentKey).toBe("review");
  expect(freezePiSessionRoleDefinitions(roles, [{ ...coder, source:"codex-native" }])).toEqual([]);
});

test("programmatic, idle-recovery and non-execution Pi contexts have an empty managed gate; fresh execution can reuse roles", () => {
  const ac = new AbortController();
  let validBinding = true;
  const opts = { keys:["coder","review"], stillValid:() => validBinding, signal:ac.signal };
  const restored = createPiProjectSubagentTurnGate({ ...opts, freshInteractiveExecution:false });
  expect(restored.authorizedRoleIds).toEqual([]);
  expect(restored.claim("coder").ok).toBeFalse();
  const live = createPiProjectSubagentTurnGate({ ...opts, freshInteractiveExecution:true });
  expect(live.claim("coder").ok).toBeTrue();
  expect(live.claim("coder").ok).toBeTrue();
  expect(live.claim("unconfigured").ok).toBeFalse();
  validBinding = false;
  expect(live.claim("review").ok).toBeFalse();
  validBinding = true;
  const plan = createPiProjectSubagentTurnGate({ ...opts, freshInteractiveExecution:false, approvedRoleKey:"review" });
  expect(plan.claim("coder").ok).toBeFalse();
  expect(plan.claim("review").ok).toBeTrue();
  expect(plan.claim("review").ok).toBeFalse();
  ac.abort();
  expect(live.claim("coder").ok).toBeFalse();
  live.close();
  expect(live.claim("coder").ok).toBeFalse();
});

test("ordinary Pi filters an invalid role, while exact picked or formally approved stale target is not sent", () => {
  const input = { roles, definitions:[coder,reviewer], issues:[{ roleId:coder.roleId, code:"candidate-missing" }] } as const;
  expect(resolvePiProjectSubagentTurn({ ...input, userText:"Coder 好像出了问题，描述一下。" })).toEqual({ roles:[roles[1]] });
  const rejected = resolvePiProjectSubagentTurn({ ...input, userText:"请用 SubAgents「Coder」：看看任务", pickedRoleId:coder.roleId });
  expect(rejected.issue).toEqual({ roleId:coder.roleId, code:"candidate-missing" });
  expect(resolvePiProjectSubagentTurn({ ...input, userText:"请用 SubAgents「Reviewer」：看看任务", pickedRoleId:reviewer.roleId }).roles)
    .toEqual([roles[1]]);
  expect(resolvePiProjectSubagentTurn({ ...input, userText:"请用 SubAgents「Reviewer」：看看任务", pickedRoleId:coder.roleId }).issue?.code)
    .toBe("role-reference-mismatch");
  expect(resolvePiProjectSubagentTurn({ ...input, approvedRoleId:"coder" }).issue?.code).toBe("candidate-missing");
  expect(resolvePiProjectSubagentTurn({ ...input, approvedRoleId:"nonexistent" }).issue?.code).toBe("role-missing");
});

test("Pi snapshots survive SQLite reopen without writing project defaults, other sessions or baseline Codex", () => {
  const dir = mkdtempSync(join(tmpdir(),"mori-pi-frozen-roles-"));
  const file = join(dir,"state.sqlite");
  let db = new DatabaseSync(file);
  try {
    let store = new ProjectSubagentSettingsStore(db); store.initialize();
    const project = { workspacePath:"/fixture/work", coreKind:"pi" as const };
    const first = { ...project, threadId:"a" };
    const second = { ...project, threadId:"b" };
    const legacy = { ...project, threadId:"legacy" };
    store.save(project,roles,0);
    store.save(legacy,roles,0);
    store.snapshot(first,{ ...store.get(project)!, piRoleDefinitions:freezePiSessionRoleDefinitions(roles,[coder,reviewer]) });
    store.snapshot(second,{ revision:0, roles:[], piRoleDefinitions:[] });
    store.save({ ...first, coreKind:"codex" },[],0,[]);
    store.save(project,[],1);
    db.close(); db = new DatabaseSync(file); store = new ProjectSubagentSettingsStore(db); store.initialize();
    expect(store.get(legacy)?.piRoleDefinitions).toBeUndefined();
    expect(store.get(first)?.piRoleDefinitions?.[0]?.template?.prompt).toBe("first prompt");
    expect(store.get(second)?.piRoleDefinitions).toEqual([]);
    expect(store.get(project)).toEqual({ revision:2, roles:[] });
    expect(store.get({ ...first,coreKind:"codex" })?.codexRoleDefinitions).toEqual([]);
    const changed = [{ ...roles[0]!, enabled:false },roles[1]!];
    store.save(first,changed,1,freezePiSessionRoleDefinitions(changed,[coder,reviewer],store.get(first)?.piRoleDefinitions));
    expect(store.get(first)?.roles[0]?.enabled).toBeFalse();
    expect(store.get(second)?.roles).toEqual([]);
    expect(() => store.save(first,changed,1,[])).toThrow("其它窗口");
    db.exec("BEGIN IMMEDIATE");
    store.deletePiThreadScope(first.threadId);
    expect(store.get(first)).toBeUndefined();
    expect(store.get({ ...first, coreKind:"codex" })?.codexRoleDefinitions).toEqual([]);
    db.exec("ROLLBACK");
    expect(store.get(first)?.revision).toBe(2);
    store.deletePiThreadScope(first.threadId);
    expect(store.get(first)).toBeUndefined();
    expect(store.get(second)?.piRoleDefinitions).toEqual([]);
    expect(store.get(project)?.revision).toBe(2);
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});
