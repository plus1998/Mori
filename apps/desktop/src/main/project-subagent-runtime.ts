import { CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN } from "@eco/shared";
import { createBuiltInAgentTemplates, isRetiredMoriTemplateId } from "../shared/agent-orchestration";
import { isMoriSubagentRoleId } from "../shared/mori-subagent-roles";
import { createHash } from "node:crypto";
import type { CoreKind } from "@eco/runtime/core-runtime";
import { CLAUDE_NATIVE_SUBAGENTS, CODEX_NATIVE_SUBAGENTS, materializeEcoToolPolicy, sanitizeCodexRoleId } from "@eco/runtime";
import { isChatApiCompat, supportsModelCapability } from "../shared/api-compat";
import type { AgentInstanceConfig, AgentTemplate, ModelRef, ResolvedOrchestrationSnapshot, ToolPolicy } from "../shared/agent-orchestration";
import type { CandidateModelView, ProviderConfigView } from "../shared/ipc";
import { assertEndpointCredentialOrigin } from "../shared/provider-endpoints";
import { knownCodexGatewayReasoningEfforts, type CodexGatewayReasoningEffort } from "../shared/codex-gateway-reasoning";
import { resolveMainAgentModelOverrideForProvider, type ThreadRuntimeConfig } from "../shared/thread-runtime-config";
import {
  validateProjectSubagentRole,
  type ProjectSubagentIssue,
  type ProjectSubagentModelRef,
  type ProjectSubagentResolution,
  type ProjectSubagentRole,
} from "../shared/project-subagent-config";
import { projectSubagentRoleId, type CodexGatewaySubagentChoice, type CodexLoginSubagentModel, type ProjectSubagentCapability, type ProjectSubagentDefinition } from "../shared/project-subagent-settings";
import { createProjectSubagentTurnGate } from "./project-subagent-turn-gate";

export interface ProjectSubagentCatalog {
  getProvider(id: string): ProviderConfigView | undefined;
  getCandidateModel(id: string): CandidateModelView | undefined;
  getClaudeCandidateContextTokens?(candidate: CandidateModelView): number | undefined;
  claudeContextWindowLimit?: number;
  oauthAccountAvailable?(id: string): boolean;
  listOAuthSubagentAccounts?(): readonly { id: string; name: string }[];
  getOAuthSubagentModels?(id: string): readonly { modelId: string; displayName: string; reasoningEfforts?: readonly string[] }[] | undefined;
  isCodexLoginSubagentAccountAvailable?(accountId: string): boolean | undefined;
  getCodexLoginSubagentModels?(): readonly CodexLoginSubagentModel[] | undefined;
}

export function projectSubagentCapability(coreKind: CoreKind): ProjectSubagentCapability {
  if (coreKind === "acp") return {
    canEditModels: false, canDispatch: false,
    reason: "ACP 原生子会话由该 Agent 创建。协议不允许 Mori 注册角色、换子会话模型或直接派活。",
  };
  if (coreKind === "codex") return {
    canEditModels: false, canSelectRoles: true, canDispatch: true,
    reason: "Codex SubAgents 只使用主会话的线路；已开始的对话保留原角色与模型。",
  };
  return { canEditModels: true, canDispatch: true };
}

function templateKey(template: AgentTemplate): string {
  const match = /^builtin\.coding\.(explore|architect|coder|reviewer|tester)$/.exec(template.id);
  return match?.[1] ?? `project_role_${createHash("sha256").update(template.id).digest("hex").slice(0, 18)}`;
}
export function projectSubagentDefinitions(
  snapshot: ResolvedOrchestrationSnapshot | undefined,
  templates: readonly AgentTemplate[],
  canonicalRoles?: ReadonlyMap<string, { usesLocalCompatibility?: true }>,
  coreKind?: CoreKind,
): ProjectSubagentDefinition[] {
  const definitions = new Map<string, ProjectSubagentDefinition>();
  const existingTemplates = new Set<string>();
  if (coreKind === "claude") for (const { key, name, description } of CLAUDE_NATIVE_SUBAGENTS) {
    const templateId = "claude.native." + key;
    const roleId = projectSubagentRoleId(templateId, key);
    const writable = name === "general-purpose";
    const template: AgentTemplate = {
      id: templateId, name, description, prompt: "", whenToUse: description,
      defaultTools: {
        allowed: writable ? ["Read", "Glob", "Grep", "Write", "Edit", "NotebookEdit", "Bash", "WebFetch", "WebSearch"] : ["Read", "Glob", "Grep"],
        disallowed: [], bash: { enabled: writable }, filesystem: { read: "workspace", write: writable ? "workspace" : "none" },
        delegation: { enabled: false },
      },
      mcpServers: [], skills: [], allowDelegation: false, builtIn: true, source: "built_in",
      updatedAt: "1970-01-01T00:00:00.000Z",
    };
    definitions.set(roleId, { roleId, agentKey: key, templateId, name, description, source: "claude-native", template });
    existingTemplates.add(templateId);
  }
  if (coreKind === "codex") for (const { key, templateId, description } of CODEX_NATIVE_SUBAGENTS) {
    const roleId = projectSubagentRoleId(templateId, key);
    const template: AgentTemplate = {
      id: templateId, name: key, description, prompt: "", whenToUse: "",
      defaultTools: { allowed: [], disallowed: [], delegation: { enabled: false } },
      mcpServers: [], skills: [], allowDelegation: false, builtIn: true, source: "built_in",
      updatedAt: "1970-01-01T00:00:00.000Z",
    };
    definitions.set(roleId, { roleId, agentKey: key, templateId, name: key, description, source: "codex-native", template });
    existingTemplates.add(templateId);
  }
  const add = (templateId: string, agentKey: string, displayName?: string) => {
    if (agentKey === "main" || (coreKind === "claude" && CLAUDE_NATIVE_SUBAGENTS.some(role => role.key === agentKey))) return;
    const template = templates.find((item) => item.id === templateId);
    const roleId = projectSubagentRoleId(templateId, agentKey);
    if (definitions.get(roleId)?.source === "codex-native") return;
    const canonical = canonicalRoles?.get(templateId);
    const isMoriRole = Boolean(canonical) || isMoriSubagentRoleId(templateId);
    definitions.set(roleId, {
      templateId, roleId, agentKey,
      name: isMoriRole && template ? template.name : displayName?.trim() || template?.name || agentKey,
      source: isMoriRole ? "mori" : "legacy",
      ...(canonical?.usesLocalCompatibility ? { usesLocalCompatibility: true } : {}),
      ...(template ? { description: template.description, prompt: template.prompt, template } : {}),
    });
  };
  for (const agent of snapshot?.agents ?? []) {
    existingTemplates.add(agent.templateId);
    add(agent.templateId, agent.agentKey, agent.displayName);
  }
  for (const template of templates) {
    if (!existingTemplates.has(template.id)) add(template.id, templateKey(template));
  }
  return [...definitions.values()];
}

/** Only a persisted choice in this scope can bring back its precise historical
 * definition. A default snapshot, a role name, or a stale UI is not a choice. */
export function scopedProjectSubagentDefinitions(
  snapshot: ResolvedOrchestrationSnapshot | undefined,
  templates: readonly AgentTemplate[],
  canonicalRoles: ReadonlyMap<string, { usesLocalCompatibility?: true }>,
  coreKind: CoreKind,
  savedRoles: readonly ProjectSubagentRole[] = [],
): ProjectSubagentDefinition[] {
  const catalog = templates.filter(t => !isRetiredMoriTemplateId(t.id));
  const chosen = new Set(savedRoles.map(r => r.roleId));
  const legacyIds = new Set(savedRoles.map(r => r.roleId.split("/")[0]!).filter(isRetiredMoriTemplateId));
  if (legacyIds.size) catalog.push(...createBuiltInAgentTemplates().filter(t => legacyIds.has(t.id)));
  const scopedSnapshot = snapshot && { ...snapshot, agents: snapshot.agents.filter(a =>
    !isRetiredMoriTemplateId(a.templateId) || chosen.has(projectSubagentRoleId(a.templateId, a.agentKey))) };
  return projectSubagentDefinitions(scopedSnapshot, catalog, canonicalRoles, coreKind)
    .filter(d => !isRetiredMoriTemplateId(d.templateId) || chosen.has(d.roleId));
}

/**
 * Default only missing native choices in the landing composer. A saved
 * disabled row remains authoritative. An explicitly saved empty project
 * roster and all existing conversation snapshots are also authoritative.
 */
export function mergeNativeSubagentDefaults(
  scope: { coreKind: CoreKind; threadId?: string | undefined },
  definitions: readonly ProjectSubagentDefinition[],
  revision: number,
  roles: ProjectSubagentRole[],
): ProjectSubagentRole[] {
  if (scope.threadId || (revision > 0 && roles.length === 0)) return roles;
  if (scope.coreKind === "claude") {
    const saved = new Set(roles.map(role => role.roleId));
    return [...roles, ...definitions.flatMap(({ source, roleId }): ProjectSubagentRole[] =>
      source === "claude-native" && !saved.has(roleId)
        ? [{ roleId, enabled: true, selection: { mode: "follow-main" } }] : [])];
  }
  if (scope.coreKind !== "codex") return roles;
  const saved = new Set(roles.map(role => role.roleId));
  const enabled = new Set(roles.filter(role => role.enabled).map(role => role.roleId));
  const takenNativeKeys = new Set<string>();
  for (const definition of definitions) {
    if (!enabled.has(definition.roleId)) continue;
    try { takenNativeKeys.add(sanitizeCodexRoleId(definition.agentKey)); }
    catch { /* Invalid entries remain the validator's responsibility. */ }
  }
  const defaults = CODEX_NATIVE_SUBAGENTS.flatMap(({ key, templateId }): ProjectSubagentRole[] => {
    const roleId = projectSubagentRoleId(templateId, key);
    if (saved.has(roleId) || !definitions.some(def => def.roleId === roleId && def.source === "codex-native")) return [];
    // Don't silently take over the wire name of a role saved by an older
    // custom orchestration. The user can choose the built-in instead.
    return [{ roleId, enabled: !takenNativeKeys.has(key), selection: { mode: "follow-main" } }];
  });
  return defaults.length ? [...roles, ...defaults] : roles;
}

/** The project role library supplies additions only. A saved definition wins
 * over a later rename, edit or deletion of the same role from that library. */
export function mergeCodexSessionRoleDefinitions(live: readonly ProjectSubagentDefinition[],
  frozen?: readonly ProjectSubagentDefinition[]): ProjectSubagentDefinition[] {
  if (!frozen) return [...live];
  const ids = new Set(frozen.map(role => role.roleId));
  return [...frozen, ...live.filter(role => !ids.has(role.roleId))];
}

export function freezeCodexSessionRoleDefinitions(
  roles: readonly ProjectSubagentRole[],
  current: readonly ProjectSubagentDefinition[],
  prior?: readonly ProjectSubagentDefinition[],
): ProjectSubagentDefinition[] {
  const choices = mergeCodexSessionRoleDefinitions(current, prior);
  const templates = new Map(prior?.flatMap(role => role.template ? [[role.templateId, role.template] as const] : []));
  return roles.flatMap(role => {
    const def = choices.find(item => item.roleId === role.roleId);
    if (!def?.template) return [];
    // A template id used by several historical instances cannot acquire
    // different versions inside one immutable session registry.
    const template = templates.get(def.templateId) ?? def.template;
    templates.set(def.templateId, template);
    return [structuredClone({ ...def, template, prompt: template.prompt })];
  });
}

export function projectSubagentEndpointFingerprint(candidate: CandidateModelView): string {
  return createHash("sha256").update(JSON.stringify([
    candidate.providerId, candidate.modelId, candidate.id, candidate.endpointId, candidate.baseUrl,
    candidate.requestPath, candidate.apiCompat, candidate.version, candidate.versionPolicy, candidate.tokenCountMode,
  ])).digest("hex");
}

function asProjectModel(ref: ModelRef, catalog: ProjectSubagentCatalog): ProjectSubagentModelRef {
  const candidate = ref.candidateModelId ? catalog.getCandidateModel(ref.candidateModelId) : undefined;
  return {
    providerId: ref.providerId, modelId: ref.modelId,
    ...(ref.candidateModelId ? { candidateModelId: ref.candidateModelId } : {}),
    ...(candidate?.endpointId ? { endpointId: candidate.endpointId, endpointFingerprint: projectSubagentEndpointFingerprint(candidate) } : {}),
    ...(ref.accountId ? { accountId: ref.accountId } : {}),
    ...(ref.thinkingEffort !== undefined ? { thinkingEffort: ref.thinkingEffort } : {}),
  };
}

function resolve(model: ProjectSubagentModelRef, catalog: ProjectSubagentCatalog): ProjectSubagentResolution {
  const provider = catalog.getProvider(model.providerId);
  if (!provider) return { issue: "provider-missing" };
  if (!provider.enabled) return { issue: "provider-disabled" };
  if (provider.authMethod === "auth_json") return { source: "login", model };
  if (provider.authMethod === "chatgpt_subscription") {
    return !model.accountId ? { issue: "account-missing" }
      : !catalog.oauthAccountAvailable?.(model.accountId) ? { issue: "account-unavailable" }
      : { source: "oauth", model };
  }
  if (!model.candidateModelId) return { issue: "candidate-missing" };
  const candidate = catalog.getCandidateModel(model.candidateModelId);
  if (!candidate) return { issue: "candidate-missing" };
  if (candidate.providerId !== model.providerId || candidate.modelId !== model.modelId)
    return { issue: "candidate-mismatch" };
  if (!candidate.endpointId || candidate.endpointId !== model.endpointId ||
      model.endpointFingerprint !== projectSubagentEndpointFingerprint(candidate))
    return { issue: "endpoint-mismatch" };
  if (!candidate.baseUrl || !candidate.apiCompat || !isChatApiCompat(candidate.apiCompat) ||
      !supportsModelCapability(candidate, "chat")) return { issue: "incompatible-route" };
  try {
    assertEndpointCredentialOrigin(provider, candidate);
  } catch {
    return { issue: "endpoint-not-authorized" };
  }
  return { source: "api", model };
}

export function emittedProjectMainModel(
  snapshot: ResolvedOrchestrationSnapshot | undefined,
  config?: ThreadRuntimeConfig,
): ModelRef | undefined {
  const main = snapshot?.mainAgent.modelRef;
  if (!main) return undefined;
  const override = resolveMainAgentModelOverrideForProvider(main.providerId, config?.mainAgentModelOverride);
  return override ? { ...override, ...(main.accountId ? { accountId: main.accountId } : {}) } : main;
}

/** Only a role explicitly saved as follow-main may move with a manually
 * switched Login main account. A legacy or pinned child keeps its own binding. */
export function rebindCodexLoginFollowingRoles(
  config: ThreadRuntimeConfig, previousMain: ModelRef | undefined, nextMain: ModelRef | undefined,
  roles: readonly ProjectSubagentRole[],
): ThreadRuntimeConfig {
  const snapshot = config.resolvedOrchestrationSnapshot;
  if (!snapshot || previousMain?.providerId !== "openai" || nextMain?.providerId !== "openai" ||
      !previousMain.accountId || !nextMain.accountId || previousMain.accountId === nextMain.accountId) return config;
  const followers = new Set(roles.filter(role => role.enabled && role.selection.mode === "follow-main").map(role => role.roleId));
  if (!followers.size) return config;
  const agents = snapshot.agents.map(agent =>
    agent.enabled && agent.modelRef.providerId === "openai" && agent.modelRef.accountId === previousMain.accountId &&
    followers.has(projectSubagentRoleId(agent.templateId, agent.agentKey))
      ? { ...agent, modelRef: { ...nextMain } }
      : agent);
  return { ...config, resolvedOrchestrationSnapshot: { ...snapshot, agents } };
}

function verifiedClaudeApiRoute(model: ProjectSubagentModelRef, catalog: ProjectSubagentCatalog): boolean {
  const provider = catalog.getProvider(model.providerId);
  return Boolean(provider?.enabled && !provider.credentialError &&
    (!provider.authMethod || provider.authMethod === "api_key") && model.candidateModelId && !model.accountId);
}

function insufficientClaudeContext(
  main: ProjectSubagentModelRef, child: ProjectSubagentModelRef, catalog: ProjectSubagentCatalog,
): boolean {
  const context = (ref: ProjectSubagentModelRef) => {
    const candidate = ref.candidateModelId ? catalog.getCandidateModel(ref.candidateModelId) : undefined;
    return candidate ? candidate.manualSpec?.contextTokens ?? candidate.resolvedContextTokens ??
      catalog.getClaudeCandidateContextTokens?.(candidate) : undefined;
  };
  return [catalog.claudeContextWindowLimit, context(main), context(child)]
    .some((tokens) => tokens !== undefined && tokens > 0 && tokens < CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN);
}

function shareVerifiedApiEndpoint(
  main: ProjectSubagentModelRef, child: ProjectSubagentModelRef, catalog: ProjectSubagentCatalog,
): boolean {
  const a = main.candidateModelId && catalog.getCandidateModel(main.candidateModelId);
  const b = child.candidateModelId && catalog.getCandidateModel(child.candidateModelId);
  return Boolean(a && b && a.apiCompat === b.apiCompat && a.providerId === b.providerId && a.endpointId === b.endpointId);
}

type ResolvedProjectModel = Extract<ProjectSubagentResolution, { source: string }>;

function isRoutableCodexGatewayModel(model: ResolvedProjectModel, catalog: ProjectSubagentCatalog): boolean {
  if (model.source === "oauth") return model.model.providerId === "eco-coding-chatgpt";
  const provider = catalog.getProvider(model.model.providerId);
  const candidate = model.model.candidateModelId ? catalog.getCandidateModel(model.model.candidateModelId) : undefined;
  // This checks only that the exact candidate is a supported chat route.
  // A particular task/operation may still need an explicit compatibility error.
  return model.source === "api" && Boolean(provider && !provider.credentialError &&
    (!provider.authMethod || provider.authMethod === "api_key") && isChatApiCompat(candidate?.apiCompat));
}

function compatibleCodexGatewayModels(main: ResolvedProjectModel, child: ResolvedProjectModel,
  catalog: ProjectSubagentCatalog): "verified" | "unverified" | "incompatible" {
  if (main.source === "login" || child.source === "login" || (main.source === "api" && child.source !== "api"))
    return "incompatible";
  if (child.source === "oauth" && (!child.model.accountId || child.model.candidateModelId ||
      child.model.endpointId || child.model.endpointFingerprint ||
      catalog.getOAuthSubagentModels?.(child.model.accountId)?.some(model => model.modelId === child.model.modelId) !== true))
    return "unverified";
  if (!isRoutableCodexGatewayModel(main, catalog) || !isRoutableCodexGatewayModel(child, catalog)) return "unverified";
  // This verifies local routing, not that an upstream decrypts V2 task items.
  return "verified";
}

/** Reuse the rows fetched in this directory view only; the send path builds
 * a new catalog and revalidates current endpoints and permissions. */
export function withProjectSubagentCandidateSnapshot(
  catalog: ProjectSubagentCatalog, candidates: readonly CandidateModelView[],
): ProjectSubagentCatalog {
  const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
  return { ...catalog, getCandidateModel: id => byId.get(id) ?? catalog.getCandidateModel(id) };
}

function declaredCandidateReasoningEfforts(candidate: CandidateModelView | undefined) {
  return candidate && candidate.apiCompat === "openai_responses" && candidate.manualSpec?.supportsReasoning !== false
    ? knownCodexGatewayReasoningEfforts(candidate.codexGatewayReasoningEfforts) : [];
}

export function codexGatewaySubagentReasoningEfforts(model: ProjectSubagentModelRef,
  catalog: ProjectSubagentCatalog): CodexGatewayReasoningEffort[] {
  const resolved = resolve(model, catalog);
  if ("issue" in resolved || resolved.source === "login") return [];
  if (resolved.source === "oauth") {
    const record = model.accountId && catalog.getOAuthSubagentModels?.(model.accountId)
      ?.find(entry => entry.modelId === model.modelId);
    return knownCodexGatewayReasoningEfforts(record ? record.reasoningEfforts : undefined);
  }
  return declaredCandidateReasoningEfforts(model.candidateModelId ? catalog.getCandidateModel(model.candidateModelId) : undefined);
}

export function listCodexGatewaySubagentChoices(
  mainModel: ModelRef | undefined,
  catalog: ProjectSubagentCatalog,
  candidates: readonly CandidateModelView[],
): CodexGatewaySubagentChoice[] | undefined {
  if (!mainModel) return;
  const main = resolve(asProjectModel(mainModel, catalog), catalog);
  if ("issue" in main || main.source === "login" || !isRoutableCodexGatewayModel(main, catalog)) return;
  const choices: CodexGatewaySubagentChoice[] = [];
  const nameKey = (candidate: CandidateModelView) => JSON.stringify([candidate.providerId, candidate.modelId]);
  const idsByName = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const key = nameKey(candidate);
    const ids = idsByName.get(key);
    if (ids) ids.add(candidate.id);
    else idsByName.set(key, new Set([candidate.id]));
  }
  for (const candidate of candidates) {
    const ref = asProjectModel({
      providerId: candidate.providerId, modelId: candidate.modelId, candidateModelId: candidate.id,
    }, catalog);
    const child = resolve(ref, catalog);
    const provider = catalog.getProvider(candidate.providerId);
    if ("issue" in child || child.source !== "api" || !provider ||
        compatibleCodexGatewayModels(main, child, catalog) !== "verified") continue;
    // Disambiguate identical model names at different endpoints without showing internal IDs.
    const duplicate = (idsByName.get(nameKey(candidate))?.size ?? 0) > 1;
    const endpoint = duplicate ? provider.endpoints?.find(entry => entry.id === candidate.endpointId) : undefined;
    const label = candidate.displayName?.trim() || candidate.modelId;
    let location: string | undefined;
    if (duplicate && candidate.baseUrl) {
      try { location = new URL(candidate.baseUrl).host; } catch { continue; }
    }
    choices.push({ source: "api", label: endpoint ? label + " · " + endpoint.name : location ? label + " · " + location : label,
      group: provider.name, groupId: provider.id, model: ref, reasoningEfforts: declaredCandidateReasoningEfforts(candidate) });
  }
  if (main.source === "oauth") {
    for (const account of catalog.listOAuthSubagentAccounts?.() ?? []) {
      if (!catalog.oauthAccountAvailable?.(account.id)) continue;
      for (const model of catalog.getOAuthSubagentModels?.(account.id) ?? []) {
        const ref: ProjectSubagentModelRef = { providerId: main.model.providerId, modelId: model.modelId, accountId: account.id };
        const child = resolve(ref, catalog);
        if ("issue" in child || compatibleCodexGatewayModels(main, child, catalog) !== "verified") continue;
        choices.push({ source: "oauth", label: model.displayName, group: account.name, groupId: account.id,
          model: ref, reasoningEfforts: knownCodexGatewayReasoningEfforts(model.reasoningEfforts) });
      }
    }
  }
  return choices;
}

export function sameCodexGatewaySubagentChoice(a: ProjectSubagentModelRef, b: ProjectSubagentModelRef): boolean {
  return a.providerId === b.providerId && a.modelId === b.modelId && a.accountId === b.accountId &&
    a.candidateModelId === b.candidateModelId && a.endpointId === b.endpointId &&
    a.endpointFingerprint === b.endpointFingerprint && a.thinkingEffort === b.thinkingEffort &&
    a.codexReasoningEffort === b.codexReasoningEffort;
}

export function listEligibleProjectSubagentCandidates(
  coreKind: CoreKind, model: ModelRef | undefined, catalog: ProjectSubagentCatalog, candidates: readonly CandidateModelView[],
): string[] {
  if (!model || !projectSubagentCapability(coreKind).canEditModels) return [];
  const main = resolve(asProjectModel(model, catalog), catalog);
  if ("issue" in main || main.source !== "api") return [];
  return candidates.flatMap((candidate) => {
    const child = resolve(asProjectModel({
      providerId: candidate.providerId, modelId: candidate.modelId, candidateModelId: candidate.id,
    }, catalog), catalog);
    return !("issue" in child) && child.source === "api" &&
      (coreKind === "claude"
        ? verifiedClaudeApiRoute(main.model, catalog) && verifiedClaudeApiRoute(child.model, catalog) &&
          !insufficientClaudeContext(main.model, child.model, catalog)
        : shareVerifiedApiEndpoint(main.model, child.model, catalog)) ? [candidate.id] : [];
  });
}

export function inspectProjectSubagents(input: {
  coreKind: CoreKind;
  roles: readonly ProjectSubagentRole[];
  definitions: readonly ProjectSubagentDefinition[];
  catalog: ProjectSubagentCatalog;
  mainModel?: ModelRef;
}): ProjectSubagentIssue[] {
  const { roles, definitions, coreKind, catalog } = input;
  const mainRef = input.mainModel && asProjectModel(input.mainModel, catalog);
  const mainKind = mainRef && catalog.getProvider(mainRef.providerId)?.authMethod;
  const main = mainRef && resolve(mainRef, catalog);
  // Agent keys are normalized by the native registry. Block both sides of
  // any collision (including a legacy role named Worker and built-in worker).
  const byRole = new Map(definitions.map(role => [role.roleId, role]));
  const agentKeys = new Map<string, string>();
  const keyCounts = new Map<string, number>();
  for (const role of roles) {
    const def = byRole.get(role.roleId);
    if (!role.enabled || !def?.template) continue;
    try {
      const key = coreKind === "codex" ? sanitizeCodexRoleId(def.agentKey) : def.agentKey;
      agentKeys.set(role.roleId, key);
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    } catch { /* Invalid native key is an incompatible route. */ }
  }
  return roles.flatMap((role): ProjectSubagentIssue[] => {
    if (!role.enabled) return [];
    const def = byRole.get(role.roleId);
    if (!def?.template) return [{ roleId: role.roleId, code: "role-missing" }];
    if (def.source === "claude-native" && (coreKind !== "claude" || role.selection.mode !== "follow-main"))
      return [{ roleId: role.roleId, code: "incompatible-route" }];
    const key = agentKeys.get(role.roleId);
    if (!key || keyCounts.get(key) !== 1) return [{ roleId: role.roleId, code: "incompatible-route" }];
    // Classify from the trusted provider before availability checks; a disconnected
    // account must not hide the API-parent rule.
    if (mainRef && mainKind !== "auth_json" && mainKind !== "chatgpt_subscription" &&
        role.selection.mode === "explicit") {
      const auth = catalog.getProvider(role.selection.model.providerId)?.authMethod;
      if (auth === "auth_json" || auth === "chatgpt_subscription")
        return [{ roleId: role.roleId, code: "api-main-account-role" }];
    }
    if (coreKind === "codex" && role.selection.mode === "explicit" && main && !("issue" in main) && main.source === "login") {
      const requested = role.selection.model;
      if (requested.providerId !== main.model.providerId || requested.providerId !== "openai")
        return [{ roleId: role.roleId, code: "login-provider-mismatch" }];
      if (!main.model.accountId || requested.accountId !== main.model.accountId)
        return [{ roleId: role.roleId, code: "login-account-mismatch" }];
      if (requested.endpointId || requested.endpointFingerprint || requested.thinkingEffort)
        return [{ roleId: role.roleId, code: "incompatible-route" }];
      if (catalog.isCodexLoginSubagentAccountAvailable?.(main.model.accountId) === false)
        return [{ roleId: role.roleId, code: "account-unavailable" }];
      const eligible = catalog.getCodexLoginSubagentModels?.();
      if (eligible === undefined) return [{ roleId: role.roleId, code: "login-model-catalog-unavailable" }];
      const choice = eligible.find(model => model.id === requested.candidateModelId && model.modelId === requested.modelId);
      if (!choice) return [{ roleId: role.roleId, code: "candidate-missing" }];
      if (choice.supportedReasoningEfforts?.length &&
          (!requested.codexReasoningEffort || !choice.supportedReasoningEfforts.includes(requested.codexReasoningEffort))) {
        return [{ roleId: role.roleId, code: "login-reasoning-effort-required" }];
      }
      if (!choice.supportedReasoningEfforts?.length && requested.codexReasoningEffort)
        return [{ roleId: role.roleId, code: "login-reasoning-effort-required" }];
    } else if (role.selection.mode === "explicit" && role.selection.model.codexReasoningEffort !== undefined) {
      return [{ roleId: role.roleId, code: "incompatible-route" }];
    }
    const issue = validateProjectSubagentRole(role, {
      harness: coreKind, supportsExecution: projectSubagentCapability(coreKind).canDispatch,
      main, resolve: (ref) => resolve(ref, catalog),
      checkCompatibility: ({ main, child }) => {
        if (coreKind === "codex") {
          if (role.selection.mode === "follow-main") return "verified";
          if (main.source === "login" || child.source === "login")
            return main.source === "login" && child.source === "login" &&
              main.model.providerId === "openai" && child.model.providerId === "openai" ? "verified" : "unverified";
          return compatibleCodexGatewayModels(main, child, catalog);
        }
        if (main.source !== "api" || child.source !== "api") return "unverified";
        const compatible = coreKind === "claude"
          ? verifiedClaudeApiRoute(main.model, catalog) && verifiedClaudeApiRoute(child.model, catalog)
          : shareVerifiedApiEndpoint(main.model, child.model, catalog);
        return compatible ? "verified" : "unverified";
      },
    });
    if (issue) return [issue];
    if (coreKind === "claude" && main && !("issue" in main) && insufficientClaudeContext(
      main.model, role.selection.mode === "explicit" ? role.selection.model : main.model, catalog,
    )) return [{ roleId: role.roleId, code: "claude-context-too-small" }];
    if (role.selection.mode === "explicit" && role.selection.model.codexGatewayReasoningEffort !== undefined) {
      const model = role.selection.model;
      const effort = model.codexGatewayReasoningEffort;
      if (coreKind !== "codex" || !effort || !codexGatewaySubagentReasoningEfforts(model, catalog).includes(effort))
        return [{ roleId: role.roleId, code: "gateway-reasoning-effort-unavailable" }];
    }
    return [];
  });
}

export function canDisableUnavailableCodexSubagents(before: readonly ProjectSubagentRole[],
  after: readonly ProjectSubagentRole[], issues: readonly ProjectSubagentIssue[]): boolean {
  const invalid = new Set(issues.map(issue => issue.roleId));
  const saved = new Map(before.map(role => [role.roleId, role]));
  let changed = false;
  return before.length === after.length && new Set(after.map(role => role.roleId)).size === after.length && after.every(role => {
    const prior = saved.get(role.roleId);
    if (!prior || JSON.stringify(prior.selection) !== JSON.stringify(role.selection) ||
        JSON.stringify(prior.disabledCodexFeatures) !== JSON.stringify(role.disabledCodexFeatures)) return false;
    if (prior.enabled === role.enabled) return true;
    if (!prior.enabled || role.enabled || !invalid.has(role.roleId)) return false;
    changed = true;
    return true;
  }) && changed;
}

export interface ProjectSubagentTurnIntent {
  userText: string;
  pickedRoleId?: string | undefined;
  pickedRoleIds?: readonly string[] | undefined;
  approvedRoleId?: string | undefined;
}

/** Ordinary Codex turns may use every valid configured child. A stale role is not
 * registered or replaced. An explicit picker reference to a stale role blocks sending. */
export function resolveExistingCodexProjectSubagentTurn(
  roles: readonly ProjectSubagentRole[], definitions: readonly ProjectSubagentDefinition[],
  issues: readonly ProjectSubagentIssue[], intent: ProjectSubagentTurnIntent,
): { roles: ProjectSubagentRole[]; issue?: ProjectSubagentIssue } {
  const enabled = new Set(roles.filter(role => role.enabled).map(role => role.roleId));
  const eligible = definitions.filter(def => enabled.has(def.roleId));
  const scopes = eligible.map(def => ({ roleId: def.agentKey, selectionId: def.roleId, names: [def.name] }));
  const picked = intent.pickedRoleIds ?? (intent.pickedRoleId !== undefined ? [intent.pickedRoleId] : undefined);
  const gate = createProjectSubagentTurnGate({
    userText: picked !== undefined ? intent.userText : "", roles: scopes, allowMultiple: true,
    ...(picked !== undefined ? { pickedRoleIds: picked } : {}),
    ...(intent.approvedRoleId ? { approvedRoleId: intent.approvedRoleId } : {}),
  });
  const targets = new Set(gate.authorizedRoleIds);
  gate.close();
  const named = eligible.filter(def => targets.has(def.agentKey));
  const byId = new Map(issues.map(issue => [issue.roleId, issue]));
  for (const roleId of picked ?? []) {
    if (!definitions.some(def => def.roleId === roleId))
      return { roles: [], issue: { roleId, code: "role-missing" } };
    if (!enabled.has(roleId))
      return { roles: [], issue: { roleId, code: "role-disabled" } };
    if (!named.some(def => def.roleId === roleId))
      return { roles: [], issue: { roleId, code: "role-reference-mismatch" } };
  }
  for (const role of named) {
    const issue = byId.get(role.roleId);
    if (issue) return { roles: [], issue };
  }
  return { roles: roles.filter(role => !byId.has(role.roleId)) };
}

export function projectSubagentIssueMessage(issue: ProjectSubagentIssue): string {
  const messages: Record<ProjectSubagentIssue["code"], string> = {
    "role-missing": "角色定义已移除",
    "role-disabled": "角色未开启",
    "role-reference-mismatch": "点名与启用的角色不一致，请移除引用或重新点名",
    "unsupported-harness": "当前 Harness 尚不支持这套 SubAgents 配置",
    "main-unavailable": "主模型尚未绑定可验证的候选",
    "provider-missing": "服务商已删除",
    "provider-disabled": "服务商已停用",
    "candidate-missing": "候选模型已删除或待重新选择",
    "candidate-mismatch": "候选模型不再匹配已保存的绑定",
    "endpoint-mismatch": "端点已变更",
    "endpoint-not-authorized": "端点凭据未授权",
    "account-missing": "未选择授权账号",
    "account-unavailable": "账号授权不可用",
    "api-main-account-role": "API 主模型不能使用登录账号 SubAgents",
    "login-main-required": "Codex Login SubAgents 需要 Codex Login 主模型",
    "login-account-mismatch": "Codex Login SubAgents 必须沿用主账号",
    "login-provider-mismatch": "Codex Login 的 SubAgents 不能使用其他提供商",
    "login-model-catalog-unavailable": "主模型列表尚未加载，请从主模型选择器更新",
    "login-reasoning-effort-required": "此模型的推理档位未确认，请选择支持的档位",
    "gateway-reasoning-effort-unavailable": "此子模型的已选推理档位无法核验，请改为模型默认或重选",
    "unverified-route": "当前模型组合还没有通过线路验证",
    "incompatible-route": "当前模型或协议不兼容",
    "claude-context-too-small": `Claude 独立压缩要求主模型、子模型和全局上限都至少为 ${CLAUDE_SUBAGENT_COMPACT_WINDOW_MIN} tokens`,
  };
  return messages[issue.code];
}

function restrictProjectSubagentTools(child: ToolPolicy, parent: ToolPolicy): ToolPolicy {
  const a = materializeEcoToolPolicy(child);
  const b = materializeEcoToolPolicy(parent);
  const confirmations = ["never", "on_risk", "always"] as const;
  const confirmation = confirmations[Math.max(confirmations.indexOf(child.confirmation ?? "on_risk"),
    confirmations.indexOf(parent.confirmation ?? "on_risk"))]!;
  return {
    ...child,
    // Never turn a parent denial into a permitted tool in a child.
    disallowed: [...new Set([...a.disallowed, ...b.disallowed, "Agent", "Task", "Workflow", "SendMessage"])],
    bash: { enabled: a.bash?.enabled !== false && b.bash?.enabled !== false },
    filesystem: {
      read: child.filesystem?.read === "none" || parent.filesystem?.read === "none" ? "none" : "workspace",
      write: child.filesystem?.write === "none" || parent.filesystem?.write === "none" ? "none" : "workspace",
    },
    network: {
      webSearch: parent.network?.webSearch === true && child.network?.webSearch !== false,
      webFetch: parent.network?.webFetch === true && child.network?.webFetch !== false,
    },
    ...(b.mcp ? {
      mcp: {
        allowedServers: b.mcp.allowedServers.filter((s) => !a.mcp || a.mcp.allowedServers.includes(s)),
        allowedTools: b.mcp.allowedTools.filter((s) => !a.mcp || a.mcp.allowedTools.includes(s)),
      },
    } : {}),
    confirmation,
    delegation: { enabled: false },
  };
}

export function materializeProjectSubagents(
  snapshot: ResolvedOrchestrationSnapshot,
  definitions: readonly ProjectSubagentDefinition[],
  roles: readonly ProjectSubagentRole[],
  mainModel: ModelRef,
  harness?: CoreKind,
  catalog?: ProjectSubagentCatalog,
): ResolvedOrchestrationSnapshot {
  const agents: AgentInstanceConfig[] = snapshot.agents.map((agent) => ({ ...agent, enabled: false }));
  const routedCodex = harness === "codex" && mainModel.providerId !== "openai" &&
    roles.some(role => role.enabled && role.selection.mode === "explicit");
  for (const selection of roles) {
    if (!selection.enabled) continue;
    const def = definitions.find((item) => item.roleId === selection.roleId);
    if (!def?.template) throw new Error("无法加载 SubAgents 角色。");
    const existing = snapshot.agents.find((item) => item.agentKey === def.agentKey && item.templateId === def.templateId);
    const explicit = selection.selection.mode === "explicit" ? selection.selection.model : undefined;
    const chosen = explicit ?? mainModel;
    const gatewayProtocol = !routedCodex ? undefined : chosen.providerId === "eco-coding-chatgpt"
      ? "openai_responses"
      : chosen.candidateModelId ? catalog?.getCandidateModel(chosen.candidateModelId)?.apiCompat : !explicit ? mainModel.apiCompat : undefined;
    const modelRef: ModelRef = explicit
      ? {
        providerId: explicit.providerId, modelId: explicit.modelId,
        ...(explicit.candidateModelId ? { candidateModelId: explicit.candidateModelId } : {}),
        ...(explicit.accountId ? { accountId: explicit.accountId } : {}),
        // Old routed snapshots may contain a generic slider value inferred
        // from another line. Only the new exact role setting reaches Codex.
        ...(!routedCodex && explicit.thinkingEffort !== undefined ? { thinkingEffort: explicit.thinkingEffort } : {}),
        ...(isChatApiCompat(gatewayProtocol) ? { apiCompat: gatewayProtocol } : {}),
      }
      : { ...mainModel, ...(isChatApiCompat(gatewayProtocol) ? { apiCompat: gatewayProtocol } : {}) };
    const isIsolatedRole = def.source === "claude-native" || def.source === "codex-native" || isMoriSubagentRoleId(def.templateId) ||
      (def.source === "mori" && !def.usesLocalCompatibility);
    const next: AgentInstanceConfig = {
      ...(existing ?? {
        agentKey: def.agentKey, templateId: def.templateId, tools: def.template.defaultTools,
        mcpServers: [], skills: [],
      }),
      displayName: def.name,
      ...(isIsolatedRole ? { mcpServers: [], skills: [] } : {}),
      tools: restrictProjectSubagentTools(
        (isIsolatedRole ? undefined : existing?.tools) ?? def.template.defaultTools,
        snapshot.mainAgent.tools,
      ),
      enabled: true,
      modelRef,
    };
    const index = agents.findIndex((item) => item.agentKey === def.agentKey && item.templateId === def.templateId);
    if (index < 0) agents.push(next);
    else agents[index] = next;
  }
  return { ...snapshot, agents };
}
