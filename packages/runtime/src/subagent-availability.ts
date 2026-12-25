export const SUBAGENT_ROLES = ["explore", "architect", "coder", "reviewer", "tester"] as const;

/** Codex spawn without an orchestration agent_type uses the main-agent configuration. */
export const CODEX_GENERAL_SPAWN_ROLE = "general";

/** Claude SDK built-in Explore key. Separate from the custom eco_explore agent. */
export const SDK_EXPLORE_AGENT_KEY = "Explore";

/** Official Claude SDK built-in agent. Eco blocks it unless a session explicitly opts in. */
export const SDK_GENERAL_PURPOSE_AGENT_KEY = "general-purpose";

/** Official Claude SDK built-in research agent available during Plan Mode. */
export const SDK_PLAN_AGENT_KEY = "Plan";

/**
 * Built-in subagent keys Claude Agent SDK injects into session init and the Agent/Task schema.
 * @see https://github.com/anthropics/claude-agent-sdk-typescript/issues/87
 */
export const SDK_BUILTIN_SUBAGENT_NAMES = [
  SDK_GENERAL_PURPOSE_AGENT_KEY,
  "statusline-setup",
  "Explore",
  SDK_PLAN_AGENT_KEY,
  "Bash",
] as const;

// Stable host keys keep native Explore distinct from legacy eco_explore.
export const CLAUDE_NATIVE_SUBAGENTS = [
  { key: "claude_native_explore", name: SDK_EXPLORE_AGENT_KEY, description: "Search and inspect the codebase without editing files." },
  { key: "claude_native_plan", name: SDK_PLAN_AGENT_KEY, description: "Research and design an implementation plan." },
  { key: "claude_native_general", name: SDK_GENERAL_PURPOSE_AGENT_KEY, description: "Handle multi-step research and implementation tasks." },
] as const;

export function claudeNativeRole(name: string) {
  return CLAUDE_NATIVE_SUBAGENTS.find(role => role.name === name);
}

/** Block built-ins unless explicitly selected for this turn. */
export const SDK_BLOCKED_BUILTIN_SUBAGENT_NAMES = [
  SDK_GENERAL_PURPOSE_AGENT_KEY,
  "statusline-setup",
  "Explore",
  SDK_PLAN_AGENT_KEY,
  "Bash",
] as const;

export function sdkBuiltinSubagentDenyRules(allowedBuiltins: readonly string[] = []): readonly string[] {
  const allowed = new Set(allowedBuiltins);
  return SDK_BLOCKED_BUILTIN_SUBAGENT_NAMES.filter((name) => !allowed.has(name)).map(
    (name) => `Agent(${name})`,
  );
}

export type SubagentRole = (typeof SUBAGENT_ROLES)[number];

export const ECO_SUBAGENT_KEY_BY_ROLE = {
  explore: "eco_explore",
  architect: "eco_architect",
  coder: "eco_coder",
  reviewer: "eco_reviewer",
  tester: "eco_tester",
} as const satisfies Record<SubagentRole, string>;

export type EcoSubagentKey = (typeof ECO_SUBAGENT_KEY_BY_ROLE)[SubagentRole];

export function ecoSubagentKeyForRole(role: SubagentRole): EcoSubagentKey {
  return ECO_SUBAGENT_KEY_BY_ROLE[role];
}

export type EcoOrchestrationMode = "autonomous" | "manual";

/** @deprecated Use autonomous | manual */
export type LegacyEcoOrchestrationMode = "analyze_plan_execute" | "sdk_default";

export function normalizeEcoOrchestrationMode(
  mode: EcoOrchestrationMode | LegacyEcoOrchestrationMode,
): EcoOrchestrationMode {
  if (mode === "analyze_plan_execute") {
    return "manual";
  }
  if (mode === "sdk_default") {
    return "autonomous";
  }
  return mode;
}

export function isAutonomousOrchestration(mode: EcoOrchestrationMode): boolean {
  return mode === "autonomous";
}

export function isSubagentRole(role: string): role is SubagentRole {
  return (SUBAGENT_ROLES as readonly string[]).includes(role);
}

export type SubagentAvailability = Record<SubagentRole, boolean>;

export function defaultSubagentAvailability(): SubagentAvailability {
  return Object.fromEntries(SUBAGENT_ROLES.map((role) => [role, true])) as SubagentAvailability;
}

export function normalizeSubagentAvailability(
  input?: Partial<Record<SubagentRole, boolean>>,
): SubagentAvailability {
  const availability = defaultSubagentAvailability();
  if (!input) {
    return availability;
  }
  for (const role of SUBAGENT_ROLES) {
    if (typeof input[role] === "boolean") {
      availability[role] = input[role];
    }
  }
  return availability;
}

export function isSubagentEnabled(availability: SubagentAvailability, role: SubagentRole): boolean {
  return availability[role];
}

export function isThreadSubagentRoleEnabledForCodex(
  role: string,
  availability?: Partial<Record<SubagentRole, boolean>>,
): boolean {
  if (!availability || !isSubagentRole(role)) {
    return true;
  }
  if (role === "explore") {
    return availability.explore !== false;
  }
  return availability[role] === true;
}

export interface SubagentRouteLike {
  role: string;
  primary: { modelId: string };
}

/** Disable enabled subagents that have no resolved model route. */
export function effectiveSubagentAvailability(
  availability: SubagentAvailability,
  routes: readonly SubagentRouteLike[],
): SubagentAvailability {
  const routeByRole = new Map(routes.map((route) => [route.role, route]));
  const effective = { ...availability };
  for (const role of SUBAGENT_ROLES) {
    if (!isSubagentEnabled(effective, role)) {
      continue;
    }
    const modelId = routeByRole.get(role)?.primary.modelId?.trim();
    if (!modelId) {
      effective[role] = false;
    }
  }
  return effective;
}

export function listEnabledSubagents(availability: SubagentAvailability): SubagentRole[] {
  return SUBAGENT_ROLES.filter((role) => availability[role]);
}

export function agentDefinitionAvailabilityRole(key: string): SubagentRole | undefined {
  for (const role of SUBAGENT_ROLES) {
    if (key === ECO_SUBAGENT_KEY_BY_ROLE[role]) {
      return role;
    }
  }
  return isSubagentRole(key) ? key : undefined;
}

export function filterAgentDefinitions<T extends Record<string, unknown>>(
  definitions: T,
  availability: SubagentAvailability,
  allowNativeExplore = false,
): Partial<T> {
  const filtered: Partial<T> = {};
  for (const [key, value] of Object.entries(definitions)) {
    if (!allowNativeExplore && key === SDK_EXPLORE_AGENT_KEY) {
      continue;
    }
    const role = agentDefinitionAvailabilityRole(key);
    if (!role) {
      (filtered as Record<string, unknown>)[key] = value;
      continue;
    }
    if (availability[role]) {
      (filtered as Record<string, unknown>)[key] = value;
    }
  }
  return filtered;
}
