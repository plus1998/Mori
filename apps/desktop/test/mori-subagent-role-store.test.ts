import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { DatabaseSync } from "node:sqlite";
import { MoriSubagentRoleStore, projectBuiltinMoriRoles } from "../src/main/mori-subagent-role-store";
import { runtimeTemplateForMoriSubagentRole, withMoriSubagentRoleTemplates } from "../src/main/mori-subagent-role-runtime";
import { isMoriSubagentRoleId } from "../src/shared/mori-subagent-roles";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";

const draft = { name: "回归复核", description: "检查改动", instructions: "逐项核对预期和实际结果。" };

test("local role CRUD keeps an opaque id and never reads or migrates the old library", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE agent_templates (id TEXT, value_json TEXT); INSERT INTO agent_templates VALUES ('legacy.role', '{}')");
    const store = new MoriSubagentRoleStore(db as unknown as DatabaseSync);
    store.initialize();
    expect(store.list()).toEqual([]);
    const role = store.save(draft);
    expect(isMoriSubagentRoleId(role.id)).toBe(true);
    const changed = store.save({ ...draft, id: role.id, name: "流程复核" });
    expect(changed.id).toBe(role.id);
    expect(store.list()).toEqual([changed]);
    expect(() => store.save({ ...draft, id: "legacy.role" })).toThrow();
    expect(() => store.save({ ...draft, allowDelegation: true })).toThrow();
    expect(() => store.save({ ...draft, name: "bad\nname" })).toThrow();
    expect(() => store.save({ ...draft, name: "流程复核" })).toThrow();
    db.exec("BEGIN");
    store.delete(role.id);
    expect(store.list()).toEqual([]);
    expect(store.retiredIds()).toEqual([role.id]);
    db.exec("ROLLBACK");
    expect(store.list()).toEqual([changed]);
    expect(store.retiredIds()).toEqual([]);
    store.delete(role.id);
    expect(store.list()).toEqual([]);
    expect(() => store.save({ ...draft, id: role.id })).toThrow(/no longer exists/);
    expect(db.query("SELECT * FROM agent_templates").all()).toEqual([{ id: "legacy.role", value_json: "{}" }]);
  } finally {
    db.close();
  }
});

test("runtime adaptation is read-only and deleted aliases do not fall back to legacy templates", () => {
  const legacy = createBuiltInAgentTemplates();
  const role = { ...draft, updatedAt: "2026-12-17", id: "mori.role.6e2a13e0-67bc-44bb-a4fb-f752035e0270" };
  const template = runtimeTemplateForMoriSubagentRole(role);
  expect(template).toMatchObject({
    id: role.id, name: role.name, description: role.description, prompt: role.instructions,
    allowDelegation: false, mcpServers: [], skills: [],
    defaultTools: {
      filesystem: { read: "workspace", write: "none" },
      bash: { enabled: false }, mcp: { allowedServers: [], allowedTools: [] },
      network: { webFetch: false, webSearch: false }, delegation: { enabled: false },
      skills: { enabled: false },
    },
  });
  expect(template.defaultTools.disallowed).toEqual(expect.arrayContaining(["mcp__*", "Bash", "Skill", "WebSearch", "Write", "Agent"]));
  const forged = { ...legacy[0]!, id: role.id };
  expect(withMoriSubagentRoleTemplates([...legacy, forged], [role])).toEqual([...legacy, template]);
  expect(withMoriSubagentRoleTemplates([...legacy, forged], [], [role.id])).toEqual(legacy);
  expect(withMoriSubagentRoleTemplates(legacy, [])).toBe(legacy);
});

test("migration is idempotent, preserves old IDs and store, and never transfers old grants", () => {
  const a = new Database(":memory:");
  const b = new Database(":memory:");
  try {
    const local = new MoriSubagentRoleStore(a as unknown as DatabaseSync);
    const remote = new MoriSubagentRoleStore(b as unknown as DatabaseSync);
    local.initialize();
    remote.initialize();
    const original = createBuiltInAgentTemplates()[0]!;
    const originalKeys = {
      ...original, id: "legacy.review", name: draft.name, prompt: draft.instructions,
      source: "user" as const, builtIn: false, mcpServers: ["trusted-local-only"], skills: ["old-skill"],
      outputContract: "LOCAL OUTPUT CONTRACT", updatedAt: "2026-12-15T03:00:00.000Z",
    };
    const modern = local.save(draft);
    local.importLegacyTemplates([original, originalKeys, { ...originalKeys, id: modern.id }]);
    expect(local.list().map(role => role.id)).toEqual([originalKeys.id, modern.id]);
    expect(new Set(local.list().map(role => role.name))).toEqual(new Set([draft.name]));
    const migrated = local.list().find(role => role.id === originalKeys.id)!;
    expect(migrated.usesLocalCompatibility).toBe(true);
    const updated = local.save({ id: migrated.id, name: migrated.name, description: "精确核对", instructions: "新的指令" });
    local.importLegacyTemplates([{ ...originalKeys, prompt: "stale", updatedAt: "3000-01-01" }]);
    expect(local.list().find(role => role.id === originalKeys.id)).toEqual(updated);
    expect(local.localCompatibilityTemplates()).toEqual([originalKeys]);
    expect(withMoriSubagentRoleTemplates([originalKeys], local.list(), [], local.localCompatibilityTemplates())
      .find(template => template.id === originalKeys.id)).toMatchObject({
        id: originalKeys.id, prompt: "新的指令", skills: ["old-skill"],
        mcpServers: ["trusted-local-only"], outputContract: "LOCAL OUTPUT CONTRACT",
      });

    const payload = local.exportSyncSnapshot();
    expect(JSON.stringify(payload)).not.toMatch(/mcpServers|usesLocalCompatibility|outputContract|trusted-local-only|old-skill/u);
    expect(payload.roles).toHaveLength(2);
    remote.applySyncSnapshot(payload);
    expect(remote.exportSyncSnapshot()).toEqual(payload);
    expect(remote.localCompatibilityTemplates()).toEqual([]);
    expect(withMoriSubagentRoleTemplates([], remote.list()).find(template => template.id === originalKeys.id))
      .toMatchObject({ moriReadOnly: true, skills: [], mcpServers: [] });
    remote.delete(migrated.id);
    local.applySyncSnapshot(remote.exportSyncSnapshot());
    local.importLegacyTemplates([originalKeys]);
    local.applySyncSnapshot(payload);
    expect(local.retiredIds()).toEqual([migrated.id]);
    expect(local.list()).toEqual([modern]);
    expect(local.localCompatibilityTemplates()).toEqual([originalKeys]);
    expect(withMoriSubagentRoleTemplates([originalKeys], local.list(), local.retiredIds(), local.localCompatibilityTemplates())
      .find(template => template.id === migrated.id)).toBeUndefined();
  } finally { a.close(); b.close(); }
});

test("sync merging is deterministic, validates the whole envelope, and won't restore tombstones", () => {
  const a = new Database(":memory:");
  const b = new Database(":memory:");
  try {
    const local = new MoriSubagentRoleStore(a as unknown as DatabaseSync);
    const remote = new MoriSubagentRoleStore(b as unknown as DatabaseSync);
    local.initialize();
    remote.initialize();
    const original = local.save(draft);
    const other = { ...original, instructions: "新文本" };
    const snapshot = (roles: unknown[]) => ({ roles, retiredIds: [] });
    local.applySyncSnapshot(snapshot([other, original]));
    remote.applySyncSnapshot(snapshot([original, other]));
    expect(local.exportSyncSnapshot()).toEqual(remote.exportSyncSnapshot());
    expect(() => remote.applySyncSnapshot({ roles: [other, { ...other, id: "builtin.coding.reviewer" }], retiredIds: [original.id] })).toThrow();
    expect(remote.retiredIds()).toEqual([]);
    expect(remote.list()).toHaveLength(1);
    remote.applySyncSnapshot({ roles: [original], retiredIds: [original.id] });
    expect(remote.list()).toEqual([]);
  } finally { a.close(); b.close(); }
});


test("the unified settings list projects built-ins as three-field read-only records", () => {
  const db = new Database(":memory:");
  try {
    const builtin = createBuiltInAgentTemplates().find(template => template.id === "builtin.coding.architect")!;
    const user = { ...builtin, id: "a.user.role", builtIn: false, source: "user" as const };
    const projected = projectBuiltinMoriRoles([builtin, user]);
    expect(projected).toEqual([{
      id: builtin.id, name: builtin.name, description: builtin.description, instructions: builtin.prompt,
      updatedAt: builtin.updatedAt, builtIn: true,
    }]);
    const store = new MoriSubagentRoleStore(db as unknown as DatabaseSync);
    store.initialize();
    store.importLegacyTemplates([builtin, user]);
    expect(store.list().map(role => role.id)).toEqual([user.id]);
    expect(() => store.save({ ...draft, id: builtin.id })).toThrow();
    expect(() => store.delete(builtin.id)).toThrow();
    expect(store.exportSyncSnapshot().roles.map(role => role.id)).toEqual([user.id]);
  } finally { db.close(); }
});
