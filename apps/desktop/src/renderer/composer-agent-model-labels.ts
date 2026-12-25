import type {
  ModelSettingsSnapshot,
  ResolvedOrchestrationSnapshot,
  RuntimeAgentRole,
  RuntimeRoleRouteConfig,
  SubagentRole,
} from "../shared/ipc";
import { SUBAGENT_ROLES } from "../shared/ipc";
import { pickDisplayModelId } from "../shared/model-id";
import { i18n } from "./i18n";
import { localizeMainAgentConfigName } from "./main-agent-config-display";

export interface ComposerAgentModelLabel {
  role: RuntimeAgentRole;
  displayName: string;
  modelId?: string | undefined;
  nativeClaude?: boolean;
  nativeCodex?: boolean;
  title: string;
  main: boolean;
  subagentRole?: SubagentRole | undefined;
}

export function buildComposerAgentModelLabels(input: {
  routes: readonly RuntimeRoleRouteConfig[];
  threadModelByRole?: Record<string, string> | undefined;
  snapshot?: ResolvedOrchestrationSnapshot | undefined;
  templates?: ModelSettingsSnapshot["agentTemplates"] | undefined;
}): ComposerAgentModelLabel[] {
  if (input.snapshot) {
    return buildSnapshotAgentModelLabels({ ...input, snapshot: input.snapshot });
  }
  // A legacy route profile contains five fixed model slots even without a
  // single registered child. It is not evidence of a child roster.
  return [buildLabelForRoute({
    role: "main", displayName: i18n.t("agent.role.main"),
    configuredModelId: input.routes.find(route => route.role === "main")?.modelId,
    liveModelId: input.threadModelByRole?.main, main: true,
  })];
}

function buildSnapshotAgentModelLabels(input: {
  routes: readonly RuntimeRoleRouteConfig[];
  threadModelByRole?: Record<string, string> | undefined;
  snapshot: ResolvedOrchestrationSnapshot;
  templates?: ModelSettingsSnapshot["agentTemplates"] | undefined;
}): ComposerAgentModelLabel[] {
  const displayNames = snapshotDisplayNames(input.snapshot, input.templates ?? []);
  return input.routes.filter(route => displayNames.has(route.role)).map((route) =>
    buildLabelForRoute({
      role: route.role,
      displayName: displayNames.get(route.role) ?? formatRuntimeRoleLabel(route.role),
      configuredModelId: route.modelId,
      liveModelId: input.threadModelByRole?.[route.role],
      main: route.role === "main",
      subagentRole: isSubagentRole(route.role) ? route.role : undefined,
    }),
  );
}

function buildLabelForRoute(input: {
  role: RuntimeAgentRole;
  displayName: string;
  configuredModelId?: string | undefined;
  liveModelId?: string | undefined;
  main: boolean;
  subagentRole?: SubagentRole | undefined;
}): ComposerAgentModelLabel {
  const configured = input.configuredModelId?.trim() || undefined;
  const modelId = pickDisplayModelId(input.liveModelId, configured);
  return {
    role: input.role,
    displayName: input.displayName,
    modelId,
    title: modelId ? `${input.displayName} · ${modelId}` : input.displayName,
    main: input.main,
    ...(input.subagentRole && { subagentRole: input.subagentRole }),
  };
}

function snapshotDisplayNames(
  snapshot: ResolvedOrchestrationSnapshot,
  templates: ModelSettingsSnapshot["agentTemplates"],
): Map<string, string> {
  const templateById = new Map(templates.map((template) => [template.id, template]));
  const names = new Map<string, string>();
  names.set(
    "main",
    localizeMainAgentConfigName(snapshot.selection.mainAgentConfigId ?? "", snapshot.mainAgent.name) ||
      i18n.t("agent.role.mainAgent"),
  );
  for (const agent of snapshot.agents) {
    const template = templateById.get(agent.templateId);
    names.set(agent.agentKey, agent.displayName?.trim() || template?.name || agent.agentKey);
  }
  return names;
}

function isSubagentRole(role: RuntimeAgentRole): role is SubagentRole {
  return (SUBAGENT_ROLES as readonly string[]).includes(role);
}

function formatRuntimeRoleLabel(role: RuntimeAgentRole): string {
  return role
    .replace(/^eco_/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (match) => match.toUpperCase());
}
