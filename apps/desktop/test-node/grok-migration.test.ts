import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { GrokApiKeyStore } from "../src/main/grok-api-key-store";
import { migrateGrokAccounts, migrateGrokConfig, migrateGrokMultiAgents, migrateGrokThreads, migrateGrokWorkflow } from "../src/main/grok-migration";

test("legacy Grok accounts, credentials, assignments and settings survive reopening", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE cursor_api_keys(id TEXT PRIMARY KEY, name TEXT, api_key TEXT, enabled INTEGER,
      sort_order INTEGER, created_at TEXT, updated_at TEXT);
    INSERT INTO cursor_api_keys VALUES ('cursor-key-1','Cursor 1','cursor-secret',1,0,'a','b');
    CREATE TABLE cursor_api_key_assignments(thread_id TEXT PRIMARY KEY, api_key_id TEXT);
    INSERT INTO cursor_api_key_assignments VALUES ('thread','cursor-key-1');
    CREATE TABLE workflow_settings(key TEXT PRIMARY KEY, value_json TEXT);
    INSERT INTO workflow_settings VALUES ('acp_cursor_model_id','"model"'),('default_acp_agent_id','"cursor"'),
      ('acp_agents_enabled','{"cursor":true}'),('acp_cursor_api_key','"cursor-secret"');
  `);
  for (let i = 0; i < 2; i++) {
    const store = new GrokApiKeyStore(db);
    store.initialize();
    migrateGrokWorkflow(db);
    assert.equal(store.credentialForThread("thread", false)?.accountId, "cursor-key-1");
    assert.equal(store.list()[0]?.name, "Grok 1");
    assert.equal(store.listWithSecrets()[0]?.apiKey, "cursor-secret");
    assert.deepEqual(Object.fromEntries(db.prepare("SELECT * FROM workflow_settings").all().map(row => [row.key, row.value_json])), {
      acp_grok_model_id: '"model"', default_acp_agent_id: '"grok"', acp_agents_enabled: '{"grok":true}', acp_grok_api_key: '"cursor-secret"',
    });
  }
  db.close();
});

test("legacy sessions and account bindings retain opaque IDs and message content", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE threads(core_kind,acp_agent_id,runtime_config_json);
    INSERT INTO threads VALUES ('cursor',NULL,'{"cursorAccountId":"cursor-key-1","cursorModelId":"cursor-model"}');
    ALTER TABLE threads ADD COLUMN last_executed_binding_json;
    ALTER TABLE threads ADD COLUMN pending_handoff_json;
    UPDATE threads SET last_executed_binding_json='{"acpAgentId":"cursor","bindingKey":"acp:cursor:cursor-key-1"}',
      pending_handoff_json='{"from":{"bindingKey":"acp:cursor:cursor-key-1"},"to":{"bindingKey":"acp:antigravity"}}';
    CREATE TABLE thread_core_sessions(core_kind,external_session_id,metadata_json);
    INSERT INTO thread_core_sessions VALUES ('cursor','cursor-session','{"acpAgentId":"cursor"}');
    CREATE TABLE thread_harness_bindings(core_kind,acp_agent_id,binding_key,metadata_json);
    INSERT INTO thread_harness_bindings VALUES ('acp','cursor','acp:cursor:cursor-key-1',NULL);
    CREATE TABLE thread_context_handoffs(from_binding_key,to_binding_key,from_meta_json,to_meta_json);
    INSERT INTO thread_context_handoffs VALUES ('acp:cursor','acp:antigravity','{"acpAgentId":"cursor"}',NULL);
  `);
  migrateGrokThreads(db);
  migrateGrokThreads(db);
  assert.deepEqual({...db.prepare("SELECT * FROM threads").get()}, {
    last_executed_binding_json: '{"acpAgentId":"grok","bindingKey":"acp:grok:cursor-key-1"}',
    pending_handoff_json: '{"from":{"bindingKey":"acp:grok:cursor-key-1"},"to":{"bindingKey":"acp:antigravity"}}',
    core_kind: "acp", acp_agent_id: "grok", runtime_config_json: '{"grokAccountId":"cursor-key-1","grokModelId":"cursor-model"}',
  });
  assert.equal(db.prepare("SELECT * FROM thread_core_sessions").get()?.metadata_json, '{"acpAgentId":"grok"}');
  assert.equal(db.prepare("SELECT * FROM thread_core_sessions").get()?.external_session_id, "cursor-session");
  assert.equal(db.prepare("SELECT * FROM thread_harness_bindings").get()?.binding_key, "acp:grok:cursor-key-1");
  assert.equal(db.prepare("SELECT * FROM thread_context_handoffs").get()?.from_meta_json, '{"acpAgentId":"grok"}');
  const config = { settings: { agent: "cursor", cursorModel: "old", grokModel: "new" }, draft: "cursor" };
  assert.equal(migrateGrokConfig(config), true);
  assert.equal(migrateGrokConfig(config), false);
  assert.deepEqual(config, { settings: { agent: "grok", grokModel: "new" }, draft: "cursor" });
  db.close();
});

test("conflicting account tables roll back without losing either set", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE cursor_api_keys(id); CREATE TABLE cursor_api_key_assignments(id); CREATE TABLE grok_api_key_assignments(id)");
  assert.throws(() => migrateGrokAccounts(db), /停止迁移/);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='cursor_api_keys'").get());
  db.close();
});

test("multi-agent runs migrate member snapshots without rewriting results or MCP identifiers", () => {
  const db = new DatabaseSync(":memory:");
  const config = { members: [{ coreKind: "cursor", runtimeConfig: {
    cursorAccountId: "cursor-key-1", cursorModelId: "model", mcpServersEnabled: { cursorModelId: true },
  } }] };
  const result = { agent: "cursor", cursorModelId: "user data" };
  db.exec("CREATE TABLE multi_agents_configs(value_json); CREATE TABLE multi_agents_runs(value_json)");
  db.prepare("INSERT INTO multi_agents_configs VALUES (?)").run(JSON.stringify(config));
  db.prepare("INSERT INTO multi_agents_runs VALUES (?)").run(JSON.stringify({ config, result }));
  migrateGrokMultiAgents(db);
  migrateGrokMultiAgents(db);
  const expected = { members: [{ coreKind: "acp", acpAgentId: "grok", runtimeConfig: {
    grokAccountId: "cursor-key-1", grokModelId: "model", mcpServersEnabled: { cursorModelId: true },
  } }] };
  assert.deepEqual(JSON.parse(String(db.prepare("SELECT * FROM multi_agents_configs").get()?.value_json)), expected);
  assert.deepEqual(JSON.parse(String(db.prepare("SELECT * FROM multi_agents_runs").get()?.value_json)), { config: expected, result });
  db.close();
});

test("conflicting legacy provider keys cannot silently overwrite or delete credentials", () => {
  const db = new DatabaseSync(":memory:");
  const store = new GrokApiKeyStore(db);
  store.initialize();
  const { id } = store.save({ name: "Work", apiKey: "new-key" });
  db.exec("CREATE TABLE provider_api_keys(id, provider_id, name, api_key, enabled, sort_order, created_at, updated_at)");
  db.prepare("INSERT INTO provider_api_keys VALUES (?, 'cursor', 'Work', 'old-key', 1, 0, 'a', 'a')").run(id);
  assert.throws(() => store.initialize(), /冲突/);
  assert.equal(store.listWithSecrets()[0]?.apiKey, "new-key");
  assert.equal(db.prepare("SELECT api_key FROM provider_api_keys").get()?.api_key, "old-key");
  db.close();
});
