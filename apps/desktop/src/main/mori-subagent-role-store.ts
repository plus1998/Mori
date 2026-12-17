import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  isMoriSubagentRoleId, isPersistedMoriSubagentRoleId, MORI_SUBAGENT_ROLE_ID_PREFIX, MORI_SUBAGENT_ROLE_LIMITS,
  type MoriSubagentRole, type MoriSubagentRoleInput, type MoriSubagentRoleSyncSnapshot,
} from "../shared/mori-subagent-roles";

import type { AgentTemplate } from "../shared/agent-orchestration";

type RoleRow = Omit<MoriSubagentRoleSyncSnapshot["roles"][number], "updatedAt"> & { updated_at: string };

function fromRow({ updated_at, ...row }: RoleRow): MoriSubagentRole {
  return { ...row, updatedAt: updated_at };
}

function parseDraft(value: unknown, existing?: MoriSubagentRole): MoriSubagentRoleInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid SubAgents role.");
  const draft = value as Record<string, unknown>;
  if (Reflect.ownKeys(draft).some(key => typeof key !== "string" || !["id", "name", "description", "instructions"].includes(key))) {
    throw new Error("Invalid SubAgents role fields.");
  }
  if (Object.hasOwn(draft, "id") && !isPersistedMoriSubagentRoleId(draft.id)) throw new Error("Invalid SubAgents role identity.");
  const values = {} as Omit<MoriSubagentRoleInput, "id">;
  for (const field of ["name", "description", "instructions"] as const) {
    const input = draft[field];
    if (typeof input !== "string") throw new Error("Invalid SubAgents role text.");
    if (existing && input === existing[field]) {
      values[field] = input;
      continue;
    }
    const text = input.trim();
    if ((!text && field !== "description") || text.length > MORI_SUBAGENT_ROLE_LIMITS[field] || text.includes("\u0000")) {
      throw new Error("SubAgents role text is empty or too long.");
    }
    values[field] = text;
  }
  // A name must be usable with the explicit 「name」 turn instruction.
  if (values.name !== existing?.name && /[\x00-\x1f\x7f\u0085\u2028\u2029\u202a-\u202e\u2066-\u2069「」]/u.test(values.name)) {
    throw new Error("Choose a single-line SubAgents role name without corner brackets.");
  }
  return { ...values, ...(typeof draft.id === "string" ? { id: draft.id } : {}) };
}

/** Canonical roles, separate from unchanged compatibility templates used by older orchestration. */
export class MoriSubagentRoleStore {
  constructor(private readonly db: DatabaseSync) {}

  initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mori_subagent_roles (
        id TEXT PRIMARY KEY NOT NULL,
        normalized_name TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        instructions TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mori_subagent_role_local_compat (id TEXT PRIMARY KEY NOT NULL, template TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mori_subagent_role_tombstones (id TEXT PRIMARY KEY NOT NULL);
    `);
  }

  list(): MoriSubagentRole[] {
    const localCompatibility = new Set(this.db.prepare("SELECT id FROM mori_subagent_role_local_compat").all().map(row => String(row.id)));
    return (this.db.prepare(`
      SELECT id, name, description, instructions, updated_at
      FROM mori_subagent_roles ORDER BY created_at, id
    `).all() as unknown as RoleRow[]).map(row => {
      const role = fromRow(row);
      return { ...role, ...(localCompatibility.has(role.id) ? { usesLocalCompatibility: true } : {}) };
    });
  }

  retiredIds(): string[] {
    return this.db.prepare("SELECT id FROM mori_subagent_role_tombstones ORDER BY id").all().map(row => String(row.id));
  }

  save(value: unknown): MoriSubagentRole {
    const roles = this.list();
    const savedId = value && typeof value === "object" ? (value as { id?: unknown }).id : undefined;
    const current = isPersistedMoriSubagentRoleId(savedId) ? roles.find(role => role.id === savedId) : undefined;
    const draft = parseDraft(value, current);
    const id = draft.id ?? `${MORI_SUBAGENT_ROLE_ID_PREFIX}${randomUUID()}`;
    if (draft.id && !current) throw new Error("This SubAgents role no longer exists.");
    const normalize = (name: string) => name.normalize("NFKC").toLowerCase();
    if ((!current || normalize(current.name) !== normalize(draft.name)) &&
      roles.some(role => role.id !== id && normalize(role.name) === normalize(draft.name))) {
      throw new Error("A SubAgents role already uses this name.");
    }
    const normalizedName = uniqueRowKey(id);
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(current?.updatedAt ?? "") + 1 || 0)).toISOString();
    const fields = [normalizedName, draft.name, draft.description, draft.instructions];
    if (draft.id) {
      const result = this.db.prepare(`
        UPDATE mori_subagent_roles SET normalized_name = ?, name = ?, description = ?, instructions = ?, updated_at = ?
        WHERE id = ?
      `).run(...fields, updatedAt, id);
      if (result.changes !== 1) throw new Error("This SubAgents role no longer exists.");
    } else {
      this.db.prepare(`
        INSERT INTO mori_subagent_roles (id, normalized_name, name, description, instructions, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, ...fields, updatedAt, updatedAt);
    }
    const { name, description, instructions } = draft;
    return { id, name, description, instructions, updatedAt, ...(current?.usesLocalCompatibility ? { usesLocalCompatibility: true } : {}) };
  }

  /** Only the original local template may supply old grants; cloud roles never carry grants. */
  localCompatibilityTemplates(): AgentTemplate[] {
    return this.db.prepare("SELECT template FROM mori_subagent_role_local_compat ORDER BY id").all()
      .map(row => JSON.parse(String(row.template)) as AgentTemplate);
  }

  importLegacyTemplates(templates: readonly AgentTemplate[]): void {
    this.atomic(() => {
      const backup = this.db.prepare("INSERT OR IGNORE INTO mori_subagent_role_local_compat (id, template) VALUES (?, ?)");
      const candidates = new Map(legacyMoriRoleSyncCandidates(templates).map(role => [role.id, role]));
      for (const template of templates) {
        const { id } = template;
        const canonical = candidates.get(id);
        if (!canonical || template.builtIn || template.source !== "user") continue;
        const inserted = this.db.prepare(`
          INSERT OR IGNORE INTO mori_subagent_roles (id, normalized_name, name, description, instructions, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM mori_subagent_role_tombstones WHERE id = ?)
        `).run(id, uniqueRowKey(id), canonical.name, canonical.description, canonical.instructions, canonical.updatedAt, canonical.updatedAt, id);
        // Do not attach old grants to an already-synced canonical role. Original local
        // template remains available to old orchestration even in that case.
        if (inserted.changes === 1) backup.run(id, JSON.stringify(template));
      }
    });
  }

  exportSyncSnapshot(): MoriSubagentRoleSyncSnapshot {
    return {
      roles: this.list().map(({ id, name, description, instructions, updatedAt }) => ({ id, name, description, instructions, updatedAt }))
        .sort((a, b) => a.id === b.id ? 0 : a.id > b.id ? 1 : -1),
      retiredIds: this.retiredIds(),
    };
  }

  applySyncSnapshot(value: unknown): void {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid SubAgents sync.");
    const { roles, retiredIds } = value as Partial<MoriSubagentRoleSyncSnapshot>;
    if (!Array.isArray(roles) || !Array.isArray(retiredIds) || !retiredIds.every(isPersistedMoriSubagentRoleId)) {
      throw new Error("Invalid SubAgents sync.");
    }
    const incoming = roles.map(role => {
      const parsed = parseSyncedRole(role);
      if (!parsed) throw new Error("Invalid SubAgents sync role.");
      return parsed;
    });
    this.atomic(() => {
      const retire = this.db.prepare("INSERT OR IGNORE INTO mori_subagent_role_tombstones (id) VALUES (?)");
      const remove = this.db.prepare("DELETE FROM mori_subagent_roles WHERE id = ?");
      for (const id of retiredIds) { retire.run(id); remove.run(id); }
      const upsert = this.db.prepare(`
        INSERT INTO mori_subagent_roles (id, normalized_name, name, description, instructions, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM mori_subagent_role_tombstones WHERE id = ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
          instructions = excluded.instructions, updated_at = excluded.updated_at
      `);
      const currentById = this.db.prepare("SELECT id, name, description, instructions, updated_at FROM mori_subagent_roles WHERE id = ?");
      for (const role of incoming) {
        const existing = currentById.get(role.id) as unknown as RoleRow | undefined;
        if (existing && compareMoriSyncedRoles(role, fromRow(existing)) <= 0) continue;
        upsert.run(role.id, uniqueRowKey(role.id), role.name, role.description,
          role.instructions, role.updatedAt, role.updatedAt, role.id);
      }
    });
  }

  private atomic(work: () => void): void {
    this.db.exec("SAVEPOINT mori_role_change");
    try {
      work();
      this.db.exec("RELEASE mori_role_change");
    } catch (error) {
      this.db.exec("ROLLBACK TO mori_role_change; RELEASE mori_role_change");
      throw error;
    }
  }

  delete(id: unknown): void {
    if (!isPersistedMoriSubagentRoleId(id)) throw new Error("Invalid SubAgents role identity.");
    // Keep existing project/thread selections intact. Their next validation sees a missing role.
    this.db.exec("SAVEPOINT mori_role_delete");
    try {
      this.db.prepare(`
        INSERT OR IGNORE INTO mori_subagent_role_tombstones (id)
        SELECT id FROM mori_subagent_roles WHERE id = ?
      `).run(id);
      this.db.prepare("DELETE FROM mori_subagent_roles WHERE id = ?").run(id);
      this.db.exec("RELEASE mori_role_delete");
    } catch (error) {
      this.db.exec("ROLLBACK TO mori_role_delete; RELEASE mori_role_delete");
      throw error;
    }
  }
}


function canonicalTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const time = Date.parse(value);
  if (Number.isFinite(time)) return new Date(time).toISOString();
}

function parseSyncedRole(value: unknown): MoriSubagentRoleSyncSnapshot["roles"][number] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { id, name, description, instructions, updatedAt } = value as Partial<MoriSubagentRole>;
  const time = canonicalTimestamp(updatedAt);
  if (!isPersistedMoriSubagentRoleId(id) || !time) return;
  // Old user records had no UI limits. Preserve their full text without changing
  // the smaller validation limits on new drafts.
  if (typeof name !== "string" || !name.trim() || name.length > 262144 || typeof description !== "string" ||
    description.length > 262144 || typeof instructions !== "string" || !instructions.trim() ||
    instructions.length > 1048576 || [name, description, instructions].some(text => text.includes("\u0000"))) return;
  return { id, name, description, instructions, updatedAt: time };
}


function uniqueRowKey(id: string): string {
  // The original table has a UNIQUE normalized_name column. Old and new
  // independent records may share a name; use a reserved key outside the
  // space of valid legacy-normalized names without a destructive table rebuild.
  return "\u0000" + id;
}

export function legacyMoriRoleSyncCandidates(
  templates: readonly AgentTemplate[],
): MoriSubagentRoleSyncSnapshot["roles"] {
  return templates.flatMap(template => {
    if (template.builtIn || template.source !== "user" || isMoriSubagentRoleId(template.id)) return [];
    const candidate = parseSyncedRole({ id: template.id, name: template.name, description: template.description,
      instructions: template.prompt, updatedAt: canonicalTimestamp(template.updatedAt) ?? "1970-01-01T00:00:00.000Z" });
    return candidate ? [candidate] : [];
  });
}

export function compareMoriSyncedRoles(
  a: MoriSubagentRoleSyncSnapshot["roles"][number],
  b: MoriSubagentRoleSyncSnapshot["roles"][number],
): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? 1 : -1;
  const left = JSON.stringify([a.name, a.description, a.instructions]);
  const right = JSON.stringify([b.name, b.description, b.instructions]);
  return left === right ? 0 : left > right ? 1 : -1;
}


/** The unified settings list may display packaged roles, but cannot own them. */
export function projectBuiltinMoriRoles(templates: readonly AgentTemplate[]): MoriSubagentRole[] {
  return templates.flatMap(template => template.builtIn || template.source === "built_in"
    ? [{ id: template.id, name: template.name, description: template.description,
        instructions: template.prompt, updatedAt: template.updatedAt, builtIn: true as const }]
    : []);
}
