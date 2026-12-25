import type { DatabaseSync } from "node:sqlite";

// Only schema fields are translated. IDs, secrets, model names and user content are opaque.
const fields = new Map(Object.entries({
  cursorModelId: "grokModelId", cursorAccountId: "grokAccountId",
  cursorVersion: "grokVersion", cursorModel: "grokModel",
  acpCursorApiKey: "acpGrokApiKey", acpCursorModelId: "acpGrokModelId",
  defaultCursorAccountId: "defaultGrokAccountId", cursorCoreEnabled: "grokCoreEnabled",
}));
const agentFields = new Set(["agent", "subtaskAgent", "acpAgentId", "defaultAcpAgentId", "defaultAgent"]);

export function migrateGrokConfig(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  let changed = false;
  for (const [key, item] of Object.entries(record)) {
    // Map keys are user-defined IDs, even if they happen to match a retired field.
    if (["mcpServersEnabled", "mcpApprovalModes", "integrationsEnabled", "sourceByMessage", "imSessionByKey"].includes(key)) continue;
    if (item && typeof item === "object" && migrateGrokConfig(item)) changed = true;
    const target = fields.get(key);
    if (target) {
      if (!Object.hasOwn(record, target)) record[target] = item;
      delete record[key];
      changed = true;
    } else if (item === "cursor" && agentFields.has(key)) {
      record[key] = "grok";
      changed = true;
    } else if (item === "cursor" && (key === "coreKind" || key === "defaultCoreKind")) {
      record[key] = "acp";
      record[key === "coreKind" ? "acpAgentId" : "defaultAcpAgentId"] = "grok";
      changed = true;
    } else if (key === "bindingKey" && typeof item === "string" && /^acp:cursor(:|$)/.test(item)) {
      record[key] = item.replace(/^acp:cursor/, "acp:grok");
      changed = true;
    }
  }
  return changed;
}

function atomic(db: DatabaseSync, work: () => void) {
  db.exec("SAVEPOINT grok_migration");
  try {
    work();
    db.exec("RELEASE grok_migration");
  } catch (error) {
    db.exec("ROLLBACK TO grok_migration; RELEASE grok_migration");
    throw error;
  }
}

export function migrateGrokAccountName(name: string): string {
  return name.replace(/^Cursor(?= (?:API Key )?\d+$)/, "Grok");
}

export function migrateGrokAccounts(db: DatabaseSync) {
  atomic(db, () => {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
    for (const suffix of ["api_keys", "api_key_assignments"]) {
      if (!exists.get("cursor_" + suffix)) continue;
      if (exists.get("grok_" + suffix)) throw new Error("检测到两套 Grok 账号表，已停止迁移以保留原始数据。");
      db.exec(`ALTER TABLE cursor_${suffix} RENAME TO grok_${suffix}`);
    }
    if (exists.get("grok_api_keys")) {
      const rows = db.prepare("SELECT id, name FROM grok_api_keys WHERE name GLOB 'Cursor *'").all();
      for (const row of rows) {
        const name = migrateGrokAccountName(String(row.name));
        if (name !== row.name) db.prepare("UPDATE grok_api_keys SET name=? WHERE id=?").run(name, row.id!);
      }
    }
    db.exec("DROP INDEX IF EXISTS idx_cursor_api_keys_order");
  });
}

export function migrateGrokWorkflow(db: DatabaseSync) {
  atomic(db, () => {
    for (const key of ["acp_cursor_model_id", "acp_cursor_api_key", "cursor_core_enabled", "cursor_model_id"]) {
      const target = key.replace("cursor", "grok");
      db.prepare("UPDATE OR IGNORE workflow_settings SET key=? WHERE key=?").run(target, key);
      const conflict = db.prepare(`SELECT 1 FROM workflow_settings old JOIN workflow_settings current
        ON current.key=? WHERE old.key=? AND old.value_json <> current.value_json`).get(target, key);
      if (conflict && key === "acp_cursor_api_key") throw new Error("新旧 Grok API Key 配置冲突，已保留原始数据。");
      db.prepare("DELETE FROM workflow_settings WHERE key=?").run(key);
    }
    db.exec(`
      UPDATE workflow_settings SET value_json='"grok"'
        WHERE key IN ('default_core_kind','default_acp_agent_id') AND value_json='"cursor"';
      UPDATE workflow_settings SET value_json=replace(value_json, '"cursor"', '"grok"')
        WHERE key='acp_agents_enabled' AND value_json LIKE '%"cursor"%';
    `);
  });
}

function migrateJson(db: DatabaseSync, table: string, column: string, migrate = migrateGrokConfig) {
  const rows = db.prepare(`SELECT rowid AS rid, ${column} AS raw FROM ${table}
    WHERE ${column} LIKE '%cursor%' AND json_valid(${column})`).all();
  const update = db.prepare(`UPDATE ${table} SET ${column}=? WHERE rowid=?`);
  for (const row of rows) {
    const data: unknown = JSON.parse(String(row.raw));
    if (migrate(data)) update.run(JSON.stringify(data), row.rid!);
  }
}

export function migrateGrokMultiAgents(db: DatabaseSync) {
  atomic(db, () => {
    migrateJson(db, "multi_agents_configs", "value_json", migrateMembers);
    migrateJson(db, "multi_agents_runs", "value_json", (run) =>
      migrateMembers((run as { config?: unknown } | null)?.config));
  });

  function migrateMembers(config: unknown): boolean {
    const members = (config as { members?: unknown } | null)?.members;
    return Array.isArray(members) && migrateGrokConfig(members);
  }
}

export function migrateGrokOrchestration(db: DatabaseSync) {
  atomic(db, () => {
    for (const table of ["agent_templates", "subagent_orchestrations"]) migrateJson(db, table, "value_json");
  });
}

export function migrateGrokOperator(db: DatabaseSync) {
  atomic(db, () => {
    migrateJson(db, "operator_policy_revisions", "bundle_json");
    migrateJson(db, "assistant_executions", "execution_json");
    migrateJson(db, "operator_meta", "value_json");
  });
}

export function migrateGrokSchedules(db: DatabaseSync) {
  atomic(db, () => {
    for (const table of ["schedule_definitions", "schedule_occurrences"]) migrateJson(db, table, "data");
  });
}

export function migrateGrokThreads(db: DatabaseSync) {
  atomic(db, () => {
    for (const table of ["threads", "thread_harness_bindings"]) {
      db.exec(`UPDATE ${table} SET core_kind='acp', acp_agent_id='grok' WHERE core_kind='cursor';
        UPDATE ${table} SET acp_agent_id='grok' WHERE acp_agent_id='cursor'`);
    }
    db.exec("UPDATE thread_core_sessions SET core_kind='acp' WHERE core_kind='cursor'");
    for (const [table, key] of [
      ["thread_harness_bindings", "binding_key"],
      ["thread_context_handoffs", "from_binding_key"],
      ["thread_context_handoffs", "to_binding_key"],
    ]) {
      db.exec(`UPDATE ${table} SET ${key}='acp:grok'||substr(${key},11)
        WHERE ${key}='acp:cursor' OR ${key} GLOB 'acp:cursor:*'`);
    }
    for (const column of ["runtime_config_json", "last_executed_binding_json", "pending_handoff_json"]) {
      migrateJson(db, "threads", column);
    }
    migrateJson(db, "thread_core_sessions", "metadata_json");
    migrateJson(db, "thread_harness_bindings", "metadata_json");
    for (const key of ["from_meta_json", "to_meta_json"]) migrateJson(db, "thread_context_handoffs", key);
  });
}
