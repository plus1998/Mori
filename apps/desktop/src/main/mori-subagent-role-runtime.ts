import { materializeEcoToolPolicy } from "@eco/runtime/tool-permission-policy";
import type { AgentTemplate } from "../shared/agent-orchestration";
import type { MoriSubagentRole } from "../shared/mori-subagent-roles";

/** Adapt at the runtime seam, without publishing these definitions to the old catalog. */
export function runtimeTemplateForMoriSubagentRole(role: MoriSubagentRole): AgentTemplate {
  return {
    id: role.id,
    moriReadOnly: true,
    name: role.name,
    description: role.description,
    prompt: role.instructions,
    whenToUse: "",
    defaultTools: materializeEcoToolPolicy({
      allowed: ["Read", "Glob", "Grep", "LS", "NotebookRead"],
      disallowed: ["mcp__*", "Workflow", "SendMessage", "WebSearch", "WebFetch"],
      filesystem: { read: "workspace", write: "none" },
      bash: { enabled: false },
      network: { webSearch: false, webFetch: false },
      mcp: { allowedServers: [], allowedTools: [] },
      skills: { enabled: false },
      interaction: { askUser: false },
      taskProgress: { enabled: false },
      delegation: { enabled: false },
    }),
    mcpServers: [],
    skills: [],
    builtIn: false,
    source: "user",
    allowDelegation: false,
    updatedAt: role.updatedAt,
  };
}

export function withMoriSubagentRoleTemplates(
  legacyTemplates: AgentTemplate[],
  roles: readonly MoriSubagentRole[],
  retiredIds: readonly string[] = [],
  localCompatibilityTemplates: readonly AgentTemplate[] = [],
): AgentTemplate[] {
  if (!roles.length && !retiredIds.length) return legacyTemplates;
  const ids = new Set([...retiredIds, ...roles.map(({ id }) => id)]);
  // The new namespace is reserved; a duplicate old template cannot shadow the authoritative role.
  return [
    ...legacyTemplates.filter(({ id }) => !ids.has(id)),
    ...roles.map(role => {
      const fallback = localCompatibilityTemplates.find(template => template.id === role.id);
      if (!fallback) return runtimeTemplateForMoriSubagentRole(role);
      return {
        ...fallback, id: role.id, name: role.name, description: role.description,
        prompt: role.instructions, updatedAt: role.updatedAt,
      };
    }),
  ];
}
