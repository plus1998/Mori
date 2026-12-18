import { matchExplicitProjectSubagent } from "../shared/mori-subagent-mention";
import type { ProjectSubagentIssue, ProjectSubagentRole } from "../shared/project-subagent-config";
import type { ProjectSubagentDefinition } from "../shared/project-subagent-settings";
import type { ProjectSubagentTurnClaim, ProjectSubagentTurnGate } from "./project-subagent-turn-gate";

/** Before launch only; an explicit editor can add fresh definitions without changing an old one. */
export function freezePiSessionRoleDefinitions(
  roles: readonly ProjectSubagentRole[],
  available: readonly ProjectSubagentDefinition[],
  prior: readonly ProjectSubagentDefinition[] = [],
): ProjectSubagentDefinition[] {
  const byId = new Map(available.map(def => [def.roleId, def]));
  const oldTemplates = new Map(prior.flatMap(def => def.template ? [[def.templateId, def.template] as const] : []));
  for (const definition of prior) byId.set(definition.roleId, definition);
  return roles.flatMap(role => {
    const definition = byId.get(role.roleId);
    if (!definition?.template || definition.source === "codex-native") return [];
    const template = oldTemplates.get(definition.templateId) ?? definition.template;
    oldTemplates.set(definition.templateId, template);
    return [structuredClone({ ...definition, prompt: template.prompt, template })];
  });
}

export function mergePiSessionRoleChoices(live: readonly ProjectSubagentDefinition[],
  frozen: readonly ProjectSubagentDefinition[] | undefined,
): ProjectSubagentDefinition[] {
  if (!frozen) return [...live];
  const known = new Set(frozen.map(role => role.roleId));
  return [...frozen, ...live.filter(role => !known.has(role.roleId))];
}

/** A missing unrelated route is not fatal to an ordinary turn. The picker, however,
 * carries a stable identity and must not silently turn a failed explicit request into chat. */
export function resolvePiProjectSubagentTurn(input: {
  roles: readonly ProjectSubagentRole[];
  definitions: readonly ProjectSubagentDefinition[];
  issues: readonly ProjectSubagentIssue[];
  userText?: string;
  pickedRoleId?: string | undefined;
  approvedRoleId?: string | undefined;
}): { roles: ProjectSubagentRole[]; issue?: ProjectSubagentIssue } {
  const byIssue = new Map(input.issues.map(issue => [issue.roleId, issue]));
  const enabled = new Set(input.roles.filter(role => role.enabled).map(role => role.roleId));
  const definitions = input.definitions.filter(def => def.source !== "codex-native");
  const scopes = definitions.map(def => ({ roleId: def.roleId, selectionId: def.roleId, names: [def.name] }));
  const requested = input.pickedRoleId ?? definitions.find(def => def.agentKey === input.approvedRoleId)?.roleId;
  if (input.approvedRoleId && !requested) return { roles: [], issue: { roleId:input.approvedRoleId, code:"role-missing" } };
  if (requested !== undefined) {
    if (!scopes.some(scope => scope.roleId === requested))
      return { roles: [], issue: { roleId:requested, code:"role-missing" } };
    if (!enabled.has(requested)) return { roles: [], issue:{ roleId:requested, code:"role-disabled" } };
    if (input.pickedRoleId && matchExplicitProjectSubagent(input.userText ?? "", scopes, requested) !== requested)
      return { roles:[], issue:{ roleId:requested, code:"role-reference-mismatch" } };
    const issue = byIssue.get(requested);
    if (issue) return { roles: [], issue };
  }
  return { roles: input.roles.filter(role => !byIssue.has(role.roleId)) };
}

export function createPiProjectSubagentTurnGate(input: {
  keys: readonly string[];
  freshInteractiveExecution: boolean;
  harnessLabel?: "Claude";
  approvedRoleKey?: string | undefined;
  signal?: AbortSignal;
  stillValid: (role: string) => boolean;
}): ProjectSubagentTurnGate {
  const unique = new Set(input.keys.filter(key => key && input.keys.indexOf(key) === input.keys.lastIndexOf(key)));
  const eligible = new Set(input.approvedRoleKey
    ? unique.has(input.approvedRoleKey) ? [input.approvedRoleKey] : []
    : input.freshInteractiveExecution ? unique : []);
  const authorizedRoleIds = Object.freeze([...eligible]);
  let closed = false;
  const claimAfterRegistration = (role: string, register: () => ProjectSubagentTurnClaim): ProjectSubagentTurnClaim => {
    if (closed || input.signal?.aborted || !eligible.has(role))
      return { ok: false, reason: `该 ${input.harnessLabel ?? "π"} SubAgent 未在本轮启用，或本轮已结束。` };
    if (!input.stillValid(role)) return { ok: false, reason: `此 ${input.harnessLabel ?? "π"} SubAgent 的模型或会话配置已改变。` };
    const prepared = register();
    if (!prepared.ok) return prepared;
    // Ordinary π/Claude may reuse a role. A single approved plan is consumed
    // only after the selected child has been successfully registered.
    if (input.approvedRoleKey) eligible.delete(role);
    return { ok: true };
  };
  return {
    managedPiRoster: true,
    authorizedRoleIds,
    claim: role => claimAfterRegistration(role, () => ({ ok: true })),
    claimAfterRegistration,
    close() { closed = true; eligible.clear(); },
  };
}
