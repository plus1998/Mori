import { matchExplicitProjectSubagent, matchExplicitProjectSubagents } from "../shared/mori-subagent-mention";
export { explicitProjectSubagentName } from "../shared/mori-subagent-mention";

/** A process-local authorization for one user turn, never a preference or tool result. */
export type ProjectSubagentTurnClaim = { ok: true } | { ok: false; reason: string };
export interface ProjectSubagentTurnGate {
  readonly authorizedRoleIds: readonly string[];
  readonly managedPiRoster?: true;
  readonly managedClaudeRoster?: true;
  readonly requestedClaudeRoleKey?: string;
  claim(roleId: string): ProjectSubagentTurnClaim;
  /** Check the live roster, then finish registration before consuming a managed permit. */
  claimAfterRegistration?(roleId: string, register: () => ProjectSubagentTurnClaim): ProjectSubagentTurnClaim;
  close(): void;
}

export interface ProjectSubagentTurnRole {
  roleId: string;
  /** Stable selection key from the settings view. Never displayed in a message. */
  selectionId?: string;
  names?: readonly string[];
}

const denied = "本轮未明确授权该 SubAgents 角色，或调用许可已用完。";
export function createProjectSubagentTurnGate(input: {
  userText: string;
  roles: readonly ProjectSubagentTurnRole[];
  /** Passed only for an explicit, already approved plan target by the desktop host. */
  approvedRoleId?: string;
  pickedRoleId?: string;
  pickedRoleIds?: readonly string[];
  allowMultiple?: boolean;
  signal?: AbortSignal;
}): ProjectSubagentTurnGate {
  const approved = input.approvedRoleId
    ? input.roles.filter(role => role.roleId === input.approvedRoleId).map(role => role.roleId) : undefined;
  const authorizedRoleIds = Object.freeze(approved
    ? (approved.length === 1 ? approved : [])
    : input.allowMultiple
      ? matchExplicitProjectSubagents(input.userText, input.roles,
          input.pickedRoleIds ?? (input.pickedRoleId !== undefined ? [input.pickedRoleId] : undefined))
      : [matchExplicitProjectSubagent(input.userText, input.roles, input.pickedRoleId)].filter((id): id is string => id !== undefined));
  const allow = new Set(authorizedRoleIds);
  let closed = false;
  return {
    authorizedRoleIds,
    claim(roleId) {
      if (closed || input.signal?.aborted || !allow.delete(roleId)) return { ok: false, reason: denied };
      return { ok: true };
    },
    close() {
      closed = true;
      allow.clear();
    },
  };
}

/** Codex can choose any valid role from this exact live turn's frozen roster.
 * The native tool-call ID prevents replay at the authority, not by spending
 * an arbitrary one-use quota per selected role. */
export function createCodexEnabledProjectSubagentGate(input: {
  roles: readonly ProjectSubagentTurnRole[];
  signal?: AbortSignal;
}): ProjectSubagentTurnGate {
  const occurrences = new Map<string, number>();
  for (const { roleId } of input.roles) if (roleId.trim())
    occurrences.set(roleId, (occurrences.get(roleId) ?? 0) + 1);
  const enabled = new Set([...occurrences].filter(([, count]) => count === 1).map(([id]) => id));
  const authorizedRoleIds = Object.freeze([...enabled]);
  let closed = false;
  return {
    authorizedRoleIds,
    claim(roleId) {
      return !closed && !input.signal?.aborted && enabled.has(roleId)
        ? { ok: true }
        : { ok: false, reason: "该 SubAgent 未在本轮启用，或本轮已结束。" };
    },
    close() { closed = true; },
  };
}
