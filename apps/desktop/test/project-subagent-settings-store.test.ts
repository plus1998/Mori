import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { DatabaseSync } from "node:sqlite";
import { ProjectSubagentSettingsStore } from "../src/main/project-subagent-settings-store";

const role = { roleId: "template/review", enabled: true, selection: { mode: "follow-main" } } as const;
const a = { workspacePath: "/test/project-a", coreKind: "pi" } as const;
function setup() {
  const db = new Database(":memory:");
  const store = new ProjectSubagentSettingsStore(db as unknown as DatabaseSync);
  store.initialize();
  return { db, store };
}

test("project and Harness scopes do not back-write a thread snapshot", () => {
  const { db, store } = setup();
  try {
    const saved = store.save(a, [role], 0);
    const thread = { ...a, threadId: "thread-a" };
    const second = { ...a, threadId: "thread-b" };
    expect(store.get(thread)).toBeUndefined();
    store.snapshot(thread, saved);
    expect(store.hasManagedThread(a.workspacePath, thread.threadId)).toBeTrue();
    expect(store.hasManagedThread("/test/project-b", thread.threadId)).toBeFalse();
    expect(store.hasManagedThread(a.workspacePath, "")).toBeFalse();
    expect(store.get({ ...a, workspacePath: "/test/project-a/../project-a" })).toEqual(saved);
    expect(store.get({ ...a, workspacePath: "/test/project-b" })).toBeUndefined();
    expect(store.get({ ...a, coreKind: "claude" })).toBeUndefined();
    expect(store.get(second)).toBeUndefined();
    store.save(a, [], 1);
    expect(store.get(thread)?.roles).toEqual([role]);
    expect(store.get(a)?.roles).toEqual([]);
    store.save(thread, [{ ...role, enabled: false }], 1);
    expect(store.get(a)?.revision).toBe(2);
    expect(store.get(thread)?.roles[0]?.enabled).toBeFalse();
  } finally { db.close(); }
});

test("CAS refuses stale windows, and unknown fields cannot persist credentials", () => {
  const { db, store } = setup();
  try {
    store.save(a, [role], 0);
    expect(() => store.save(a, [], 0)).toThrow(/其它窗口/);
    expect(() => store.save(a, [], 20)).toThrow(/其它窗口/);
    expect(() => store.save(a, [{ ...role, apiKey: "not a real key" }], 1)).toThrow(/无效/);
    expect(store.get(a)).toEqual({ revision: 1, roles: [role] });
  } finally { db.close(); }
});

test("thread settings obey the caller's transaction boundary", () => {
  const { db, store } = setup();
  try {
    const saved = store.save(a, [role], 0);
    const thread = { ...a, threadId: "thread-rolled-back" };
    db.exec("BEGIN IMMEDIATE");
    store.snapshot(thread, saved);
    expect(store.get(thread)?.roles).toEqual([role]);
    db.exec("ROLLBACK");
    expect(store.get(thread)).toBeUndefined();
    expect(store.get(a)).toEqual(saved);
  } finally { db.close(); }
});

test("Codex project defaults, frozen definitions, role policy, and deletion have independent scopes", async () => {
  const { freezeCodexSessionRoleDefinitions, mergeCodexSessionRoleDefinitions } = await import("../src/main/project-subagent-runtime");
  const { createBuiltInAgentTemplates } = await import("../src/shared/agent-orchestration");
  const { db, store } = setup();
  try {
    const project = { ...a, coreKind: "codex" as const };
    const one = { ...project, threadId: "thread-a" };
    const two = { ...project, threadId: "thread-b" };
    const template = createBuiltInAgentTemplates().find(x => x.name === "Coder")!;
    const def = { roleId: role.roleId, agentKey: "coder", name: template.name, templateId: template.id, template };
    const start = store.save(project, [role], 0);
    store.snapshot(one, { ...start, codexRoleDefinitions: freezeCodexSessionRoleDefinitions(start.roles, [def]) });
    const changed = { ...def, name: "Changed library name", template: { ...template, prompt: "new project prompt" } };
    store.save(project, [{ ...role, enabled: true, disabledCodexFeatures: ["shell_tool"] }], 1);
    const next = store.get(project)!;
    store.snapshot(two, { ...next, codexRoleDefinitions: freezeCodexSessionRoleDefinitions(next.roles, [changed]) });
    expect(store.get(one)?.codexRoleDefinitions?.[0]?.template?.prompt).toBe(template.prompt);
    expect(store.get(two)?.codexRoleDefinitions?.[0]?.template?.prompt).toBe("new project prompt");
    expect(store.get(project)?.codexRoleDefinitions).toBeUndefined();
    expect(store.get(two)?.roles[0]?.disabledCodexFeatures).toEqual(["shell_tool"]);
    const onlyOne = [{ ...role, enabled: false }];
    const old = store.get(one)!;
    store.save(one, onlyOne, old.revision, freezeCodexSessionRoleDefinitions(onlyOne, [changed], old.codexRoleDefinitions));
    expect(mergeCodexSessionRoleDefinitions([changed], store.get(one)?.codexRoleDefinitions)[0]?.name).toBe("Coder");
    expect(store.get(two)?.roles[0]?.enabled).toBe(true);
    expect(store.get(project)?.roles[0]?.enabled).toBe(true);
    expect(() => store.save(one, [{ ...role, disabledCodexFeatures: ["apps"] }], 2)).toThrow("无效");
    expect(() => store.save(one, [{ ...role, disabledCodexFeatures: [true] }], 2)).toThrow("无效");
    expect(() => store.save(one, [{ ...role, disabledCodexFeatures: ["shell_tool", "shell_tool"] }], 2)).toThrow("无效");
    store.deleteThreadScope(one.threadId);
    expect(store.get(one)).toBeUndefined();
    expect(store.get(two)?.codexRoleDefinitions).toHaveLength(1);
    expect(store.get(project)?.revision).toBe(2);
  } finally { db.close(); }
});

test("an existing settings database migration leaves legacy rows untouched", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE project_subagent_settings (workspace_path TEXT, core_kind TEXT, thread_id TEXT, revision INTEGER, roles_json TEXT, PRIMARY KEY(workspace_path, core_kind, thread_id))");
    db.prepare("INSERT INTO project_subagent_settings VALUES (?, ?, ?, ?, ?)").run(a.workspacePath, "codex", "legacy", 1, JSON.stringify([role]));
    const store = new ProjectSubagentSettingsStore(db as unknown as DatabaseSync);
    store.initialize();
    store.initialize();
    expect(store.get({ ...a, coreKind: "codex", threadId: "legacy" })).toEqual({ revision: 1, roles: [role] });
  } finally { db.close(); }
});

test("Codex application acknowledgment is native-id and revision scoped; explicit restore can use only the last verified roster", () => {
  const { db, store } = setup();
  try {
    const project = { ...a, coreKind: "codex" as const };
    const one = { ...project, threadId: "A" };
    const two = { ...project, threadId: "B" };
    const first = store.save(one, [], 0, []);
    store.save(two, [], 0, []);
    expect(store.getCodexApplication(one, "native-A")).toEqual({ phase: "pending", canRestorePrevious: false });
    expect(store.markCodexApplied(one, first.revision, "native-A")).toBeTrue();
    expect(store.getCodexApplication(one, "native-A")).toEqual({ phase: "applied", canRestorePrevious: false });
    expect(store.getCodexApplication(one, "other-binding")).toEqual({ phase: "pending", canRestorePrevious: false });
    expect(store.markCodexApplicationFailed(one, first.revision)).toBeFalse();

    const second = store.save(one, [], 1, []);
    expect(store.getCodexApplication(one, "native-A")).toEqual({ phase: "pending", canRestorePrevious: true });
    expect(store.markCodexApplied(one, first.revision, "native-A")).toBeFalse();
    expect(store.markCodexApplicationFailed(one, second.revision)).toBeTrue();
    const reopened = new ProjectSubagentSettingsStore(db as unknown as DatabaseSync);
    reopened.initialize();
    expect(reopened.getCodexApplication(one, "native-A")).toEqual({ phase: "failed", canRestorePrevious: true });
    expect(reopened.getCodexApplication(two, "native-B")).toEqual({ phase: "pending", canRestorePrevious: false });
    expect(reopened.getPreviousAppliedCodex(one, "native-B")).toBeUndefined();
    const toRestore = reopened.getPreviousAppliedCodex(one, "native-A")!;
    expect(toRestore).toEqual(first);
    const restored = reopened.save(one, toRestore.roles, second.revision, toRestore.codexRoleDefinitions);
    expect(reopened.getCodexApplication(one, "native-A")).toEqual({ phase: "pending", canRestorePrevious: true });
    expect(reopened.markCodexApplied(one, restored.revision, "native-A")).toBeTrue();
    expect(reopened.getCodexApplication(one, "native-A")).toEqual({ phase: "applied", canRestorePrevious: false });
    expect(reopened.get(project)).toBeUndefined();
  } finally { db.close(); }
});

test("an exact API candidate remains protected by Codex project defaults and frozen conversations", () => {
  const { db, store } = setup();
  try {
    const scope = { ...a, coreKind: "codex" } as const;
    const thread = { ...scope, threadId: "frozen" };
    const explicit = { ...role, selection: { mode: "explicit", model: {
      providerId: "api-fixture", modelId: "shared-name", candidateModelId: "candidate-b",
    } } } as const;
    const saved = store.save(scope, [explicit], 0);
    expect(store.referencesCandidate("candidate-b")).toBeTrue();
    store.snapshot(thread, { ...saved, codexRoleDefinitions: [] });
    store.save(scope, [], saved.revision);
    expect(store.referencesCandidate("candidate-b")).toBeTrue();
    expect(store.referencesCandidate("same-name-but-other-candidate")).toBeFalse();
    store.deleteThreadScope(thread.threadId);
    expect(store.referencesCandidate("candidate-b")).toBeFalse();
  } finally { db.close(); }
});

test("closing one implicit Codex role survives reading the persistent preference and freezing a first conversation", async () => {
  const { mergeCodexNativeSubagentDefaults, freezeCodexSessionRoleDefinitions, projectSubagentDefinitions } =
    await import("../src/main/project-subagent-runtime");
  const { db, store } = setup();
  const project = { workspacePath: "/test/default-codex", coreKind: "codex" as const };
  const thread = { ...project, threadId: "first-conversation" };
  try {
    const defs = projectSubagentDefinitions(undefined, [], undefined, "codex");
    const roles = mergeCodexNativeSubagentDefaults(project, defs, 0, []);
    const closed = roles.map(role => ({ ...role, enabled: !role.roleId.endsWith("/worker") }));
    expect(store.get(project)).toBeUndefined();
    store.save(project, closed, 0);
    const reopening = new ProjectSubagentSettingsStore(db as unknown as DatabaseSync);
    const persisted = reopening.get(project)!;
    expect(mergeCodexNativeSubagentDefaults(project, defs, persisted.revision, persisted.roles)).toEqual(closed);
    const frozen = freezeCodexSessionRoleDefinitions(persisted.roles, defs);
    reopening.snapshot(thread, { ...persisted, codexRoleDefinitions: frozen });
    reopening.save(project, roles, persisted.revision);
    const previous = reopening.get(thread)!;
    expect(previous.roles).toEqual(closed);
    expect(previous.codexRoleDefinitions).toEqual(frozen);
    expect(reopening.get(project)?.roles.every(role => role.enabled)).toBe(true);
  } finally { db.close(); }
});
