import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { CodexSubagentApplication, ProjectSubagentDefinition } from "../shared/project-subagent-settings";
import { parseProjectSubagentRoles, type ProjectSubagentRole } from "../shared/project-subagent-config";

export interface SubagentScope {
  workspacePath: string;
  coreKind: CoreKind;
  threadId?: string;
}
export interface StoredSubagentSelection {
  revision: number;
  roles: ProjectSubagentRole[];
  /** Present (also for an empty list) only on a versioned Codex conversation. */
  codexRoleDefinitions?: ProjectSubagentDefinition[];
  /** Present (including an empty roster) only after π adopted a stable session snapshot. */
  piRoleDefinitions?: ProjectSubagentDefinition[];
  claudeRoleDefinitions?: ProjectSubagentDefinition[];
}

function parseSessionRoleDefinitions(value: unknown, roles: readonly ProjectSubagentRole[]): ProjectSubagentDefinition[] | undefined {
  if (!Array.isArray(value) || value.length > roles.length) return undefined;
  const ids = new Set(roles.map(role => role.roleId));
  const seen = new Set<string>();
  for (const def of value) {
    if (!def || typeof def !== "object" || typeof def.roleId !== "string" || !ids.has(def.roleId) ||
        seen.has(def.roleId) || typeof def.agentKey !== "string" || !def.agentKey ||
        typeof def.name !== "string" || !def.name.trim() || typeof def.templateId !== "string" ||
        def.template?.id !== def.templateId || typeof def.template?.name !== "string" ||
        typeof def.template?.prompt !== "string" || !def.template?.defaultTools ||
        !Array.isArray(def.template.defaultTools.allowed) || !Array.isArray(def.template.defaultTools.disallowed) ||
        !Array.isArray(def.template.mcpServers) || !Array.isArray(def.template.skills)) return undefined;
    seen.add(def.roleId);
  }
  return value as ProjectSubagentDefinition[];
}

/** Authorizes only this schedule's original first message with this frozen session. */
export interface ScheduledDraftSubagentLaunch {
  threadId: string;
  scheduleId: string;
  rosterRevision: number;
  mainBinding: string;
  messageId?: string | null;
}

export class ProjectSubagentSettingsStore {
  constructor(private readonly db: DatabaseSync) {}

  initialize(): void {
    // Independent, additive table. Project-level writes never mutate the thread scopes.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS project_subagent_settings (
        workspace_path TEXT NOT NULL,
        core_kind TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        roles_json TEXT NOT NULL,
        codex_role_definitions_json TEXT,
        pi_role_definitions_json TEXT,
        claude_role_definitions_json TEXT,
        PRIMARY KEY (workspace_path, core_kind, thread_id)
      );
      CREATE INDEX IF NOT EXISTS project_subagent_thread_scope
        ON project_subagent_settings(workspace_path, thread_id) WHERE thread_id <> '';
      CREATE TABLE IF NOT EXISTS scheduled_draft_subagent_launch (
        thread_id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL,
        roster_revision INTEGER NOT NULL CHECK (roster_revision >= 1),
        main_binding TEXT NOT NULL,
        message_id TEXT
      );
      CREATE TABLE IF NOT EXISTS codex_subagent_application (
        workspace_path TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        applied_revision INTEGER,
        native_thread_id TEXT,
        applied_roles_json TEXT,
        applied_definitions_json TEXT,
        failed_revision INTEGER,
        PRIMARY KEY (workspace_path, thread_id)
      );
    `);
    const columns = this.db.prepare("PRAGMA table_info(project_subagent_settings)").all();
    if (!columns.some(column => column.name === "codex_role_definitions_json")) {
      this.db.exec("ALTER TABLE project_subagent_settings ADD COLUMN codex_role_definitions_json TEXT;");
    }
    if (!columns.some(column => column.name === "pi_role_definitions_json")) {
      this.db.exec("ALTER TABLE project_subagent_settings ADD COLUMN pi_role_definitions_json TEXT;");
    }
    if (!columns.some(column => column.name === "claude_role_definitions_json"))
      this.db.exec("ALTER TABLE project_subagent_settings ADD COLUMN claude_role_definitions_json TEXT;");
  }

  get(key: SubagentScope): StoredSubagentSelection | undefined {
    const row = this.db.prepare(`
      SELECT revision, roles_json, codex_role_definitions_json, pi_role_definitions_json, claude_role_definitions_json FROM project_subagent_settings
      WHERE workspace_path = ? AND core_kind = ? AND thread_id = ?
    `).get(...this.key(key)) as {
      revision: number; roles_json: string; codex_role_definitions_json: string | null; pi_role_definitions_json: string | null; claude_role_definitions_json: string | null;
    } | undefined;
    if (!row) return undefined;
    const roles = parseProjectSubagentRoles(JSON.parse(row.roles_json));
    if (!roles) throw new Error("SubAgents 选择已损坏；不会套用其它配置。");
    if (row.codex_role_definitions_json !== null) {
      const codexRoleDefinitions = parseSessionRoleDefinitions(JSON.parse(row.codex_role_definitions_json), roles);
      if (!key.threadId || key.coreKind !== "codex" || !codexRoleDefinitions) {
        throw new Error("此 Codex 会话的角色快照无效；不会回退到项目角色。");
      }
      return { revision: row.revision, roles, codexRoleDefinitions };
    }
    if (row.pi_role_definitions_json !== null) {
      const piRoleDefinitions = parseSessionRoleDefinitions(JSON.parse(row.pi_role_definitions_json), roles);
      if (!key.threadId || key.coreKind !== "pi" || !piRoleDefinitions ||
        piRoleDefinitions.some(definition => definition.source === "codex-native")) {
        throw new Error("此 π 会话的角色快照无效；不会回退到项目角色。");
      }
      return { revision: row.revision, roles, piRoleDefinitions };
    }
    if (row.claude_role_definitions_json !== null) {
      const claudeRoleDefinitions = parseSessionRoleDefinitions(JSON.parse(row.claude_role_definitions_json), roles);
      if (!key.threadId || key.coreKind !== "claude" || !claudeRoleDefinitions ||
        claudeRoleDefinitions.some(definition => definition.source === "codex-native")) {
        throw new Error("此 Claude 会话的角色快照无效；不会回退到项目角色。");
      }
      return { revision: row.revision, roles, claudeRoleDefinitions };
    }
    return { revision: row.revision, roles };
  }

  save(key: SubagentScope, value: unknown, expectedRevision: number,
    snapshot?: readonly ProjectSubagentDefinition[]): StoredSubagentSelection {
    const roles = parseProjectSubagentRoles(value);
    if (!roles || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER) {
      throw new Error("SubAgents 配置无效。");
    }
    const prior = snapshot === undefined ? this.get(key) : undefined;
    const definitions = snapshot === undefined ? prior?.codexRoleDefinitions ?? prior?.piRoleDefinitions ?? prior?.claudeRoleDefinitions
      : parseSessionRoleDefinitions(snapshot, roles);
    const supportsFrozen = Boolean(key.threadId && (key.coreKind === "codex" || key.coreKind === "pi" || key.coreKind === "claude"));
    if (snapshot !== undefined && (!supportsFrozen || !definitions))
      throw new Error("无效的会话角色快照。");
    if (definitions && (!parseSessionRoleDefinitions(definitions, roles) ||
        (key.coreKind === "pi" || key.coreKind === "claude") && definitions.some(definition => definition.source === "codex-native")))
      throw new Error("此会话的角色名单和快照不匹配。");
    const args = this.key(key);
    const json = JSON.stringify(roles);
    const codex = definitions && key.coreKind === "codex" ? JSON.stringify(definitions) : null;
    const pi = definitions && key.coreKind === "pi" ? JSON.stringify(definitions) : null;
    const claude = definitions && key.coreKind === "claude" ? JSON.stringify(definitions) : null;
    const result = expectedRevision === 0
      ? this.db.prepare(`
          INSERT INTO project_subagent_settings (
            workspace_path, core_kind, thread_id, revision, roles_json, codex_role_definitions_json, pi_role_definitions_json, claude_role_definitions_json
          )
          VALUES (?, ?, ?, 1, ?, ?, ?, ?) ON CONFLICT DO NOTHING
        `).run(...args, json, codex, pi, claude)
      : this.db.prepare(`
          UPDATE project_subagent_settings SET revision = revision + 1, roles_json = ?,
            codex_role_definitions_json = ?, pi_role_definitions_json = ?, claude_role_definitions_json = ?
          WHERE workspace_path = ? AND core_kind = ? AND thread_id = ? AND revision = ?
        `).run(json, codex, pi, claude, ...args, expectedRevision);
    if (result.changes !== 1) throw new Error("SubAgents 配置已在其它窗口更改，请重新打开后再试。");
    return { revision: expectedRevision + 1, roles, ...(definitions && key.coreKind === "codex" ? { codexRoleDefinitions: definitions } : {}),
      ...(definitions && key.coreKind === "pi" ? { piRoleDefinitions: definitions } : {}),
      ...(definitions && key.coreKind === "claude" ? { claudeRoleDefinitions: definitions } : {}) };
  }

  saveScheduledDraftLaunch(launch: ScheduledDraftSubagentLaunch): void {
    this.db.prepare(`
      INSERT INTO scheduled_draft_subagent_launch(thread_id,schedule_id,roster_revision,main_binding)
      VALUES (?,?,?,?)
    `).run(launch.threadId, launch.scheduleId, launch.rosterRevision, launch.mainBinding);
  }

  bindScheduledDraftMessage(threadId: string, scheduleId: string, messageId: string): void {
    this.db.prepare(`
      UPDATE scheduled_draft_subagent_launch SET message_id = ?
      WHERE thread_id = ? AND schedule_id = ? AND message_id IS NULL
    `).run(messageId, threadId, scheduleId);
  }

  getScheduledDraftLaunch(threadId: string): ScheduledDraftSubagentLaunch | undefined {
    const row = this.db.prepare(`
      SELECT thread_id AS threadId, schedule_id AS scheduleId, roster_revision AS rosterRevision, main_binding AS mainBinding,
        message_id AS messageId
      FROM scheduled_draft_subagent_launch WHERE thread_id = ?
    `).get(threadId) as unknown as ScheduledDraftSubagentLaunch | undefined;
    return row ?? undefined;
  }

  consumeScheduledDraftLaunch(launch: ScheduledDraftSubagentLaunch): boolean {
    return this.db.prepare(`
      DELETE FROM scheduled_draft_subagent_launch
      WHERE thread_id = ? AND schedule_id = ? AND roster_revision = ? AND main_binding = ? AND message_id = ?
    `).run(launch.threadId, launch.scheduleId, launch.rosterRevision, launch.mainBinding, launch.messageId ?? "").changes === 1;
  }

  deleteScheduledDraftLaunch(threadId: string): void {
    this.db.prepare("DELETE FROM scheduled_draft_subagent_launch WHERE thread_id = ?").run(threadId);
  }

  getCodexApplication(key: SubagentScope, nativeId: string | undefined): CodexSubagentApplication | undefined {
    if (key.coreKind !== "codex" || !key.threadId) return;
    const current = this.get(key);
    if (!current?.codexRoleDefinitions) return;
    const row = this.readCodexApplication(key);
    const sameNative = Boolean(nativeId && row?.native_thread_id === nativeId);
    const applied = sameNative && row?.applied_revision === current.revision;
    return {
      phase: applied ? "applied" : row?.failed_revision === current.revision ? "failed" : "pending",
      canRestorePrevious: sameNative && !applied && !!row?.applied_roles_json && !!row?.applied_definitions_json,
    };
  }

  private readCodexApplication(key: SubagentScope) {
    return this.db.prepare(`
      SELECT applied_revision, native_thread_id, applied_roles_json, applied_definitions_json, failed_revision
      FROM codex_subagent_application WHERE workspace_path = ? AND thread_id = ?
    `).get(path.resolve(key.workspacePath), key.threadId ?? "") as {
      applied_revision: number | null; native_thread_id: string | null;
      applied_roles_json: string | null; applied_definitions_json: string | null;
      failed_revision: number | null;
    } | undefined;
  }

  hasPreviouslyAppliedCodex(key: SubagentScope): boolean {
    if (key.coreKind !== "codex" || !key.threadId) return false;
    const row = this.readCodexApplication(key);
    return Boolean(row?.applied_revision && row.native_thread_id);
  }

  getPreviousAppliedCodex(key: SubagentScope, nativeId: string): StoredSubagentSelection | undefined {
    if (!this.getCodexApplication(key, nativeId)?.canRestorePrevious) return;
    const applied = this.readCodexApplication(key);
    if (!applied?.applied_revision || !applied.applied_roles_json || !applied.applied_definitions_json) return;
    const roles = parseProjectSubagentRoles(JSON.parse(applied.applied_roles_json));
    const defs = roles && parseSessionRoleDefinitions(JSON.parse(applied.applied_definitions_json), roles);
    if (!roles || !defs) throw new Error("上一份已应用的 SubAgents 配置无效；当前配置没有改变。");
    return { revision: applied.applied_revision, roles, codexRoleDefinitions: defs };
  }

  /** A late acknowledgment can never mark a newer choice applied. No credentials or diagnostics are stored. */
  markCodexApplied(key: SubagentScope, revision: number, nativeId: string): boolean {
    if (key.coreKind !== "codex" || !key.threadId || !nativeId || !Number.isSafeInteger(revision) || revision < 1) return false;
    return this.db.prepare(`
      INSERT INTO codex_subagent_application (
        workspace_path, thread_id, applied_revision, native_thread_id, applied_roles_json, applied_definitions_json
      )
      SELECT workspace_path, thread_id, revision, ?, roles_json, codex_role_definitions_json
      FROM project_subagent_settings
      WHERE workspace_path = ? AND core_kind = 'codex' AND thread_id = ? AND revision = ?
        AND codex_role_definitions_json IS NOT NULL
      ON CONFLICT(workspace_path, thread_id) DO UPDATE SET
        applied_revision = excluded.applied_revision, native_thread_id = excluded.native_thread_id,
        applied_roles_json = excluded.applied_roles_json, applied_definitions_json = excluded.applied_definitions_json,
        failed_revision = NULL
    `).run(nativeId, path.resolve(key.workspacePath), key.threadId, revision).changes === 1;
  }

  markCodexApplicationFailed(key: SubagentScope, revision: number): boolean {
    if (key.coreKind !== "codex" || !key.threadId || !Number.isSafeInteger(revision) || revision < 1) return false;
    return this.db.prepare(`
      INSERT INTO codex_subagent_application (workspace_path, thread_id, failed_revision)
      SELECT workspace_path, thread_id, revision FROM project_subagent_settings
      WHERE workspace_path = ? AND core_kind = 'codex' AND thread_id = ? AND revision = ?
        AND codex_role_definitions_json IS NOT NULL
      ON CONFLICT(workspace_path, thread_id) DO UPDATE SET failed_revision = excluded.failed_revision
      WHERE codex_subagent_application.applied_revision IS NULL
         OR codex_subagent_application.applied_revision <> excluded.failed_revision
    `).run(path.resolve(key.workspacePath), key.threadId, revision).changes === 1;
  }

  hasManagedThread(workspacePath: string, threadId: string): boolean {
    return !!this.db.prepare(`
      SELECT 1 FROM project_subagent_settings WHERE workspace_path = ? AND thread_id = ? AND thread_id <> '' LIMIT 1
    `).get(path.resolve(workspacePath), threadId);
  }

  /** Copy the accepted landing selection exactly; no live project default applies to old threads. */
  snapshot(key: SubagentScope & { threadId: string }, selected: StoredSubagentSelection): void {
    this.save(key, selected.roles, 0, key.coreKind === "pi" ? selected.piRoleDefinitions : key.coreKind === "claude" ? selected.claudeRoleDefinitions : selected.codexRoleDefinitions);
  }

  referencesCandidate(candidateId: string): boolean {
    if (!candidateId) return false;
    return Boolean(this.db.prepare(`
      SELECT 1 FROM project_subagent_settings AS scope,
        json_each(CASE WHEN json_valid(scope.roles_json) THEN scope.roles_json ELSE '[]' END) AS role
      WHERE scope.core_kind IN ('codex', 'claude', 'pi')
        AND json_extract(role.value, '$.selection.model.candidateModelId') = ?
      LIMIT 1
    `).get(candidateId));
  }

  /** π snapshots own only SQLite rows, not native role files. Remove them
   * atomically with permanent conversation deletion, not on archive. */
  deletePiThreadScope(threadId: string): void {
    if (!threadId) return;
    this.db.prepare("DELETE FROM project_subagent_settings WHERE core_kind = 'pi' AND thread_id = ? AND thread_id <> ''").run(threadId);
  }

  deleteClaudeThreadScope(threadId: string): void {
    if (!threadId) return;
    this.db.prepare("DELETE FROM project_subagent_settings WHERE core_kind = 'claude' AND thread_id = ? AND thread_id <> ''").run(threadId);
  }

  deleteThreadScope(threadId: string): void {
    if (!threadId) return;
    this.db.prepare("DELETE FROM project_subagent_settings WHERE thread_id = ? AND thread_id <> ''").run(threadId);
    this.db.prepare("DELETE FROM codex_subagent_application WHERE thread_id = ?").run(threadId);
  }

  private key(key: SubagentScope): [string, CoreKind, string] {
    return [path.resolve(key.workspacePath), key.coreKind, key.threadId ?? ""];
  }
}
