import { createHash } from "node:crypto";
import type { AgentTemplate } from "../shared/agent-orchestration";
import {
  isPersistedMoriSubagentRoleId,
  type MoriSubagentRoleSyncSnapshot,
} from "../shared/mori-subagent-roles";
import { compareMoriSyncedRoles, legacyMoriRoleSyncCandidates } from "./mori-subagent-role-store";

export const MORI_SUBAGENT_CLOUD_VERSION = 2;
type Role = MoriSubagentRoleSyncSnapshot["roles"][number];
// Match the local compatibility store, not the intentionally shorter new-role editor.
const LEGACY_TEXT_LIMITS = { name: 262144, description: 262144, instructions: 1048576 } as const;

export interface MoriSubagentCloudSnapshot extends MoriSubagentRoleSyncSnapshot {
  version: typeof MORI_SUBAGENT_CLOUD_VERSION;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function keys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).length === allowed.length && Object.keys(record).every(key => allowed.includes(key));
}

function looksLikeLocalPath(id: string): boolean {
  return /^(?:[a-zA-Z]:[\\/]|[~.][\\/]|\.\.[\\/]|[\\/])/u.test(id);
}

function validPortableId(value: unknown): value is string {
  return isPersistedMoriSubagentRoleId(value) && !looksLikeLocalPath(value);
}

function portableRoleId(id: string): string {
  // Some historical imports used path-shaped IDs. Preserve references locally
  // without uploading the path, and keep their cross-device identity stable.
  return looksLikeLocalPath(id)
    ? "mori.opaque-legacy." + createHash("sha256").update(id).digest("hex") : id;
}

export function bindMoriCloudRoleIdsToLocal(
  incoming: MoriSubagentRoleSyncSnapshot,
  local: MoriSubagentRoleSyncSnapshot,
): MoriSubagentRoleSyncSnapshot {
  const aliases = new Map([...local.roles.map(({ id }) => id), ...local.retiredIds]
    .filter(looksLikeLocalPath).map(id => [portableRoleId(id), id]));
  if (!aliases.size) return incoming;
  return {
    roles: incoming.roles.map(role => ({ ...role, id: aliases.get(role.id) ?? role.id })),
    retiredIds: incoming.retiredIds.map(id => aliases.get(id) ?? id),
  };
}

function roleRecord(value: unknown): Role | undefined {
  const role = object(value);
  if (!role || !keys(role, ["id", "name", "description", "instructions", "updatedAt"]) ||
    !validPortableId(role.id) || typeof role.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(role.updatedAt))) return undefined;
  const text = (field: keyof typeof LEGACY_TEXT_LIMITS): string | undefined => {
    const raw = role[field];
    return typeof raw === "string" && raw.length <= LEGACY_TEXT_LIMITS[field] &&
      !raw.includes("\0") ? raw : undefined;
  };
  const name = text("name"), description = text("description"), instructions = text("instructions");
  if (!name?.trim() || description === undefined || !instructions?.trim()) return undefined;
  return { id: role.id, name, description, instructions, updatedAt: new Date(role.updatedAt).toISOString() };
}

/** Never replace a cloud payload that we cannot understand. Absence is distinct from an explicit empty V2. */
export function parseMoriSubagentCloudSnapshot(value: unknown): MoriSubagentCloudSnapshot | null {
  if (value === null || value === undefined) return null;
  const item = object(value);
  const invalid = () => new Error("SubAgents 云同步快照无效或来自不支持的版本；未覆盖任何角色。");
  if (!item || !keys(item, ["version", "roles", "retiredIds"]) ||
    item.version !== MORI_SUBAGENT_CLOUD_VERSION || !Array.isArray(item.roles) ||
    !Array.isArray(item.retiredIds) || item.roles.length > 2000 || item.retiredIds.length > 2000) throw invalid();
  const normalized = item.roles.map(roleRecord);
  if (normalized.some(role => !role) || !item.retiredIds.every(validPortableId) ||
      new Set(normalized.map(role => role?.id)).size !== normalized.length ||
      new Set(item.retiredIds).size !== item.retiredIds.length) throw invalid();
  return mergeMoriSubagentCloudSnapshots({ roles: normalized as Role[], retiredIds: item.retiredIds });
}

export function localMoriSubagentCloudSnapshot(snapshot: MoriSubagentRoleSyncSnapshot): MoriSubagentCloudSnapshot {
  // Explicit field selection prevents future model/permission/path fields escaping the local store.
  const roles = snapshot.roles.map(({ id, name, description, instructions, updatedAt }) =>
    ({ id: portableRoleId(id), name, description, instructions, updatedAt }));
  const retiredIds = snapshot.retiredIds.map(portableRoleId);
  return parseMoriSubagentCloudSnapshot(mergeMoriSubagentCloudSnapshots({ roles, retiredIds }))!;
}

export function legacyMoriSubagentCloudSnapshot(templates: readonly AgentTemplate[] | undefined) {
  const legacy = Array.isArray(templates) ? templates.filter((record): record is AgentTemplate =>
    Boolean(object(record)) && (record.source === "user" || record.source === undefined)) : [];
  const roles = legacyMoriRoleSyncCandidates(legacy.map(template => ({ ...template, source: "user" })))
    .map(role => ({ ...role, id: portableRoleId(role.id) }));
  return roles.length ? mergeMoriSubagentCloudSnapshots({ roles, retiredIds: [] }) : null;
}

export function mergeMoriSubagentCloudSnapshots(
  ...snapshots: readonly (MoriSubagentRoleSyncSnapshot | null)[]
): MoriSubagentCloudSnapshot {
  const retired = new Set(snapshots.flatMap(snapshot => snapshot?.retiredIds ?? []));
  const roles = new Map<string, Role>();
  for (const snapshot of snapshots) {
    for (const role of snapshot?.roles ?? []) {
      if (retired.has(role.id)) continue;
      const existing = roles.get(role.id);
      if (!existing || compareMoriSyncedRoles(role, existing) > 0) roles.set(role.id, role);
    }
  }
  return {
    version: MORI_SUBAGENT_CLOUD_VERSION,
    roles: [...roles.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    retiredIds: [...retired].sort(),
  };
}
