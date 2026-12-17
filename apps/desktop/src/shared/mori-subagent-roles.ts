/** A reusable role definition. Model selection and execution grants are not role fields. */
export interface MoriSubagentRole {
  id: string;
  name: string;
  description: string;
  instructions: string;
  updatedAt: string;
  /** Existing local template settings are kept locally and applied only where supported. */
  usesLocalCompatibility?: true;
  /** Local read-only presentation of a built-in role; never part of sync. */
  builtIn?: true;
}

export interface MoriSubagentRoleInput {
  id?: string;
  name: string;
  description: string;
  instructions: string;
}

export interface MoriSubagentRoleSyncSnapshot {
  roles: Pick<MoriSubagentRole, "id" | "name" | "description" | "instructions" | "updatedAt">[];
  retiredIds: string[];
}

export const MORI_SUBAGENT_ROLE_LIMITS = { name: 80, description: 240, instructions: 16000 } as const;
export const MORI_SUBAGENT_ROLE_ID_PREFIX = "mori.role.";

export function isMoriSubagentRoleId(value: unknown): value is string {
  return typeof value === "string" &&
    /^mori\.role\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value);
}


// Legacy user-defined roles keep their original identity, never a name-based alias.
export function isPersistedMoriSubagentRoleId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512 &&
    value.trim() === value && !/[\x00-\x1f\x7f]/u.test(value) && !value.startsWith("builtin.") &&
    (!value.startsWith(MORI_SUBAGENT_ROLE_ID_PREFIX) || isMoriSubagentRoleId(value));
}
