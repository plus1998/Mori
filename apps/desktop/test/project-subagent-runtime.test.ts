import { resolvePiSubagentToolAllowlist } from "@eco/runtime";
import { expect, test } from "bun:test";
import { createBuiltInAgentTemplates, type ResolvedOrchestrationSnapshot } from "../src/shared/agent-orchestration";
import type { CandidateModelView, ProviderConfigView } from "../src/shared/ipc";
import {
  inspectProjectSubagents, listCodexGatewaySubagentChoices, listEligibleProjectSubagentCandidates, materializeProjectSubagents, mergeNativeSubagentDefaults, projectSubagentDefinitions,
  projectSubagentEndpointFingerprint, withProjectSubagentCandidateSnapshot, rebindCodexLoginFollowingRoles, type ProjectSubagentCatalog,
} from "../src/main/project-subagent-runtime";
import { type ProjectSubagentRole } from "../src/shared/project-subagent-config";

const templates = createBuiltInAgentTemplates();
const definitions = projectSubagentDefinitions(undefined, templates);
const role = definitions.find(({ agentKey }) => agentKey === "reviewer")!;
const provider = { id: "api-a", name: "Mock API", enabled: true, baseUrl: "http://127.0.0.1:9001", hasApiKey: false } as ProviderConfigView;
const oauth = { ...provider, id: "oauth", authMethod: "chatgpt_subscription" as const };
const candidate = (id: string, modelId: string, endpointId = "ep") => ({
  id, modelId, providerId: provider.id, endpointId, baseUrl: provider.baseUrl, apiCompat: "openai_responses", sortOrder: 0,
}) satisfies CandidateModelView;
const parent = candidate("main-id", "main");
const child = candidate("child-id", "child");
const asRef = (c: CandidateModelView) => ({
  providerId: c.providerId, modelId: c.modelId, candidateModelId: c.id, endpointFingerprint: projectSubagentEndpointFingerprint(c),
  ...(c.endpointId ? { endpointId: c.endpointId } : {}),
});
const scope = (candidates: CandidateModelView[], enabled = true): ProjectSubagentCatalog => ({
  getProvider: (id) => id === oauth.id ? oauth : id === provider.id ? { ...provider, enabled } : undefined,
  getCandidateModel: (id) => candidates.find((c) => c.id === id),
  oauthAccountAvailable: () => false,
});
const explicit: ProjectSubagentRole = { roleId: role.roleId, enabled: true, selection: { mode: "explicit", model: asRef(child) } };
const run = (catalog: ProjectSubagentCatalog, roles = [explicit]) => inspectProjectSubagents({
  coreKind: "pi", catalog, roles, definitions, mainModel: asRef(parent),
});

test("prepare saves explicit endpoint identity and never remaps a deleted same-name model", () => {
  expect(run(scope([parent, child]))).toEqual([]);
  expect(run(scope([parent, candidate("different-id", child.modelId)]))).toEqual([{ roleId: role.roleId, code: "candidate-missing" }]);
  expect(run(scope([parent, { ...child, requestPath: "/different-route" }]))).toEqual([{ roleId: role.roleId, code: "endpoint-mismatch" }]);
  expect(run(scope([parent, child]), [{ ...explicit, enabled: false }])).toEqual([]);
});

test("API main rejects OAuth even when that OAuth account is locally unavailable", () => {
  expect(run(scope([parent, child]), [{
    ...explicit, selection: { mode: "explicit", model: { providerId: "oauth", modelId: "child", accountId: "not-authorized" } },
  }])).toEqual([{ roleId: role.roleId, code: "api-main-account-role" }]);
});

test("picker only offers locally verified API endpoint models, and none for ACP/Codex", () => {
  const different = candidate("other-id", "elsewhere", "another-ep");
  const invalid = { ...candidate("emb-id", "embedding"), apiCompat: "openai_embeddings" as const };
  const candidates = [parent, child, different, invalid];
  expect(listEligibleProjectSubagentCandidates("pi", asRef(parent), scope(candidates), candidates)).toEqual([parent.id, child.id]);
  expect(listEligibleProjectSubagentCandidates("codex", asRef(parent), scope(candidates), candidates)).toEqual([]);
  expect(listEligibleProjectSubagentCandidates("acp", asRef(parent), scope(candidates), candidates)).toEqual([]);
});

test("unchanged candidate configured for another endpoint remains unverified", () => {
  const elsewhere = candidate("child-id", "child", "another-ep");
  expect(run(scope([parent, elsewhere]), [{
    ...explicit, selection: { mode: "explicit", model: asRef(elsewhere) },
  }])).toEqual([{ roleId: role.roleId, code: "unverified-route" }]);
});

test("explicit override only changes the selected role and carries no main credential into it", () => {
  const coder = definitions.find(({ agentKey }) => agentKey === "coder")!;
  const draft = {
    mainAgent: {
      modelRef: { providerId: provider.id, modelId: parent.modelId, candidateModelId: parent.id },
      tools: { allowed: [], disallowed: ["Write"], bash: { enabled: false }, filesystem: { read: "workspace", write: "none" },
        network: { webSearch: false, webFetch: false } },
    },
    agents: [], mainAgentConfigName: "", mainPromptDisplayName: "",
    selection: { mainPrompt: { mode: "builtin" }, subagents: { mode: "none" } },
    strategy: { kind: "autonomous" }, resolvedAt: "",
  } as ResolvedOrchestrationSnapshot;
  const next = materializeProjectSubagents(draft, definitions, [
    explicit, { roleId: coder.roleId, enabled: true, selection: { mode: "follow-main" } },
  ], asRef(parent));
  expect(next.mainAgent).toBe(draft.mainAgent);
  expect(next.agents.map(({ agentKey, modelRef }) => [agentKey, modelRef.candidateModelId])).toEqual([
    ["reviewer", child.id], ["coder", parent.id],
  ]);
  expect(next.agents.every(({ tools }) => tools.delegation?.enabled === false)).toBeTrue();
  expect(next.agents.every(({ tools }) => tools.disallowed.includes("Write") && tools.disallowed.includes("SendMessage")
    && tools.bash?.enabled === false && tools.filesystem?.write === "none" && tools.network?.webSearch === false)).toBeTrue();
});

test("a separately stored Mori role goes through normal route validation and cannot inherit a stale privileged snapshot", async () => {
  const { runtimeTemplateForMoriSubagentRole } = await import("../src/main/mori-subagent-role-runtime");
  const newRole = runtimeTemplateForMoriSubagentRole({
    id: "mori.role.6e2a13e0-67bc-44bb-a4fb-f752035e0270",
    name: "流程复核", description: "核对结果", instructions: "验证并返回摘要。", updatedAt: "2026-12-17",
  });
  const all = [...templates, newRole];
  const registered = projectSubagentDefinitions(undefined, all).find(({ templateId }) => templateId === newRole.id)!;
  expect(registered.source).toBe("mori");
  const picked = { roleId: registered.roleId, enabled: true, selection: { mode: "follow-main" } } as const;
  const privilegedTools = {
    allowed: [], disallowed: [], bash: { enabled: true }, filesystem: { read: "workspace", write: "workspace" },
    network: { webSearch: true, webFetch: true }, mcp: { allowedServers: ["private"], allowedTools: ["mcp__private__*"] },
    skills: { enabled: true }, delegation: { enabled: true },
  } as const;
  const snapshot = {
    mainAgent: { modelRef: asRef(parent), tools: privilegedTools },
    agents: [{
      templateId: newRole.id, agentKey: registered.agentKey, displayName: "Old name", enabled: true,
      modelRef: asRef(parent), mcpServers: ["private"], skills: ["legacy"], tools: privilegedTools,
    }],
  } as unknown as ResolvedOrchestrationSnapshot;
  const available = projectSubagentDefinitions(snapshot, all);
  expect(available.find(({ roleId }) => roleId === picked.roleId)?.name).toBe(newRole.name);
  for (const coreKind of ["pi", "claude"] as const) {
    expect(inspectProjectSubagents({ coreKind, definitions: available, roles: [picked], catalog: scope([parent]), mainModel: asRef(parent) })).toEqual([]);
  }
  const configured = materializeProjectSubagents(snapshot, available, [picked], asRef(parent)).agents[0]!;
  expect(configured.modelRef).toMatchObject(asRef(parent));
  expect(configured.mcpServers).toEqual([]);
  expect(configured.skills).toEqual([]);
  expect(configured.tools.mcp).toEqual({ allowedServers: [], allowedTools: [] });
  expect(configured.tools.bash?.enabled).toBe(false);
  expect(configured.tools.filesystem?.write).toBe("none");
  expect(resolvePiSubagentToolAllowlist(configured.tools, configured.mcpServers.length > 0)).toEqual(["read", "codemode"]);
  expect(inspectProjectSubagents({ coreKind: "pi", definitions: projectSubagentDefinitions(snapshot, templates),
    roles: [picked], catalog: scope([parent]), mainModel: asRef(parent) })).toEqual([{ roleId: picked.roleId, code: "role-missing" }]);
});

test("migrated templates preserve selected keys and original permissions, but cloud-only copies do not acquire them", async () => {
  const { withMoriSubagentRoleTemplates } = await import("../src/main/mori-subagent-role-runtime");
  const legacy = { ...templates[0]!, id: "imported.review.v1", name: "Old title", builtIn: false,
    source: "user" as const, skills: ["fixture-skill"], mcpServers: ["fixture-mcp"] };
  const canonical = { id: legacy.id, name: "Updated title", description: "Review", instructions: "Review carefully", updatedAt: "2026-12-16T10:00:00.000Z" };
  const oldTools = { allowed: ["Read", "Write", "Bash"], disallowed: [], bash: { enabled: true },
    filesystem: { read: "workspace", write: "workspace" } } as const;
  const snapshot = {
    mainAgent: { modelRef: asRef(parent), tools: oldTools },
    agents: [{
      templateId: legacy.id, agentKey: "existing_review_key", displayName: "Old title", enabled: true,
      modelRef: asRef(parent), mcpServers: ["fixture-mcp"], skills: ["fixture-skill"], tools: oldTools,
    }],
  } as unknown as ResolvedOrchestrationSnapshot;
  const oldDefinition = projectSubagentDefinitions(snapshot, [legacy])[0]!;
  const selected = { roleId: oldDefinition.roleId, enabled: true, selection: { mode: "follow-main" } } as const;
  for (const localAuthority of [true, false]) {
    const installed = localAuthority ? [{ ...canonical, usesLocalCompatibility: true as const }] : [canonical];
    const newDefinitions = projectSubagentDefinitions(snapshot,
      withMoriSubagentRoleTemplates([legacy], installed, [], localAuthority ? [legacy] : []),
      new Map(installed.map(role => [role.id, role])),
    );
    expect(newDefinitions[0]).toMatchObject({
      roleId: oldDefinition.roleId, agentKey: "existing_review_key", name: "Updated title", source: "mori",
      prompt: "Review carefully",
    });
    const active = materializeProjectSubagents(snapshot, newDefinitions, [selected], asRef(parent)).agents[0]!;
    expect(active.mcpServers).toEqual(localAuthority ? ["fixture-mcp"] : []);
    expect(active.skills).toEqual(localAuthority ? ["fixture-skill"] : []);
    expect(active.tools.bash?.enabled).toBe(localAuthority);
    expect(active.tools.filesystem?.write).toBe(localAuthority ? "workspace" : "none");
  }
  const hidden = projectSubagentDefinitions(snapshot, withMoriSubagentRoleTemplates([legacy], [], [legacy.id]));
  expect(inspectProjectSubagents({ coreKind: "pi", definitions: hidden, roles: [selected], catalog: scope([parent]), mainModel: asRef(parent) }))
    .toEqual([{ roleId: oldDefinition.roleId, code: "role-missing" }]);
});

test("Codex offers exact chat endpoints and checks actual operations instead of compaction declarations", () => {
  const outside = { ...child, providerId: "api-b", endpointId: "independent", baseUrl: "https://b.invalid" };
  const compaction = { ...outside, id: "declared-compact", manualSpec: { supportsRemoteCompaction: true } };
  const chat = { ...outside, id: "chat-only", apiCompat: "openai_chat_completions" as const };
  const distinctProvider = { ...provider, id: "api-b", name: "Fixture B", baseUrl: outside.baseUrl };
  const candidates = [parent, outside, compaction, chat];
  const catalog = { ...scope(candidates), getProvider: (id: string) => id === distinctProvider.id ? distinctProvider : scope(candidates).getProvider(id) };
  const input = { coreKind: "codex" as const, definitions, catalog, mainModel: asRef(parent) };
  expect(inspectProjectSubagents({ ...input,
    roles: [{ ...explicit, selection: { mode: "follow-main" } }],
  })).toEqual([]);
  expect(inspectProjectSubagents({ ...input, roles: [{ ...explicit,
    selection: { mode: "explicit", model: asRef(outside) },
  }] })).toEqual([]);
  expect(inspectProjectSubagents({ ...input, roles: [{ ...explicit,
    selection: { mode: "explicit", model: asRef(compaction) },
  }] })).toEqual([]);
  expect(inspectProjectSubagents({ ...input, roles: [{ ...explicit,
    selection: { mode: "explicit", model: asRef(chat) },
  }] })).toEqual([]);
  expect(listCodexGatewaySubagentChoices(asRef(parent), catalog, candidates)?.map(option => option.model.candidateModelId))
    .toEqual([parent.id, outside.id, compaction.id, chat.id]);
});

test("OAuth main can pick a connected account's exact current model or an API; API main never lists accounts", () => {
  const chatgpt = { ...oauth, id: "eco-coding-chatgpt" };
  const candidates = [parent, child];
  const catalog = { ...scope(candidates), getProvider: (id: string) => id === chatgpt.id ? chatgpt : scope(candidates).getProvider(id),
    oauthAccountAvailable: (id: string) => id === "one" || id === "two",
    listOAuthSubagentAccounts: () => [{ id: "one", name: "One" }, { id: "two", name: "Two" }, { id: "disconnected", name: "No" }],
    getOAuthSubagentModels: (id: string) => id === "two" ? [{ modelId: "remote-model", displayName: "Remote model" }] : undefined,
  };
  const main = { providerId: chatgpt.id, modelId: "main", accountId: "one" };
  const models = listCodexGatewaySubagentChoices(main, catalog, candidates)!;
  expect(models.map(entry => entry.source)).toEqual(["api", "api", "oauth"]);
  expect(models.at(-1)?.model).toMatchObject({ accountId: "two", modelId: "remote-model" });
  expect(listCodexGatewaySubagentChoices(asRef(parent), catalog, candidates)?.some(entry => entry.source === "oauth")).toBe(false);
  const selected = { ...explicit, selection: { mode: "explicit" as const, model: models.at(-1)!.model } };
  const input = { coreKind: "codex" as const, definitions, catalog, roles: [selected], mainModel: main };
  expect(inspectProjectSubagents(input)).toEqual([]);
  expect(inspectProjectSubagents({ ...input, mainModel: asRef(parent) })).toEqual([
    { roleId: explicit.roleId, code: "api-main-account-role" },
  ]);
  expect(inspectProjectSubagents({ ...input, catalog: { ...catalog, getOAuthSubagentModels: () => undefined } })).toEqual([
    { roleId: explicit.roleId, code: "unverified-route" },
  ]);
});

test("Codex does not require a custom candidate record to follow a selected native Login account", () => {
  const official = { ...provider, id: "openai", authMethod: "auth_json" as const, hasApiKey: false };
  const mainModel = { providerId: "openai", modelId: "gpt-fixture", accountId: "local-account-fixture" };
  const input = { coreKind: "codex" as const, definitions, mainModel,
    catalog: { getProvider: () => official, getCandidateModel: () => undefined },
    roles: [{ ...explicit, selection: { mode: "follow-main" as const } }],
  };
  expect(inspectProjectSubagents(input)).toEqual([]);
  expect(inspectProjectSubagents({ ...input, mainModel: { providerId: "openai", modelId: "gpt-fixture" } })).toEqual([
    { roleId: explicit.roleId, code: "account-missing" },
  ]);
});

test("Codex explicit Login models require proof for the same account and exact stable candidate", () => {
  const official = { ...provider, id: "openai", authMethod: "auth_json" as const, hasApiKey: false };
  const mainModel = { providerId: "openai", modelId: "main-model", accountId: "account-a" };
  const picked = { providerId: "openai", modelId: "child-model", candidateModelId: "codex-b", accountId: "account-a",
    codexReasoningEffort: "medium" as const };
  const choices = [{ id: "codex-b", modelId: "child-model", displayName: "Child",
    supportedReasoningEfforts: ["low" as const, "medium" as const], defaultReasoningEffort: "medium" as const }];
  const check = (model: import("../src/shared/project-subagent-config").ProjectSubagentModelRef, candidates: typeof choices | undefined = choices) =>
    inspectProjectSubagents({
      coreKind: "codex", definitions, mainModel, roles: [{ ...explicit, selection: { mode: "explicit", model } }],
      catalog: { getProvider: id => id === "openai" ? official : provider, getCandidateModel: () => undefined,
        getCodexLoginSubagentModels: () => candidates },
    });
  expect(check(picked)).toEqual([]);
  expect(check({ ...picked, accountId: "account-b" })[0]?.code).toBe("login-account-mismatch");
  expect(check({ ...picked, candidateModelId: "identical-label-wrong-id" })[0]?.code).toBe("candidate-missing");
  expect(check(picked, [])[0]?.code).toBe("candidate-missing");
  expect(check({ ...picked, modelId: "different-slug" })[0]?.code).toBe("candidate-missing");
  expect(check({ ...picked, providerId: "different-provider" })[0]).toBeDefined();
  expect(check({ ...picked, codexReasoningEffort: "persistent" })[0]?.code).toBe("login-reasoning-effort-required");
  const { codexReasoningEffort: _unset, ...previous } = picked;
  expect(check(previous)[0]?.code).toBe("login-reasoning-effort-required");
});

test("a directory timeout is not a disconnected Login account or a deleted model", () => {
  const official = { ...provider, id: "openai", authMethod: "auth_json" as const, hasApiKey: false };
  const mainModel = { providerId: "openai", modelId: "parent", accountId: "same-account" };
  const input = { coreKind: "codex" as const, roles: [{ ...explicit, selection: { mode: "explicit" as const,
    model: { ...mainModel, modelId: "child", candidateModelId: "child-id" } } }], definitions, mainModel };
  const check = (knownAccount: boolean | undefined, candidates: [] | undefined) => inspectProjectSubagents({
    ...input, catalog: { getProvider: () => official, getCandidateModel: () => undefined,
      isCodexLoginSubagentAccountAvailable: () => knownAccount, getCodexLoginSubagentModels: () => candidates },
  })[0]?.code;
  expect(check(true, undefined)).toBe("login-model-catalog-unavailable");
  expect(check(undefined, undefined)).toBe("login-model-catalog-unavailable");
  expect(check(false, undefined)).toBe("account-unavailable");
  expect(check(true, [])).toBe("candidate-missing");
});

test("old Codex leaves the broken exact child out of ordinary turns and never reassigns an explicit name", async () => {
  const { resolveExistingCodexProjectSubagentTurn, canDisableUnavailableCodexSubagents } = await import("../src/main/project-subagent-runtime");
  const custom = { ...role, roleId: "my-coder-id", agentKey: "my_coder", name: "Coder" };
  const builtin = definitions.find(({ agentKey }) => agentKey === "coder")!;
  const all = [custom, builtin];
  const roles = [{ ...explicit, roleId: custom.roleId }, {
    roleId: builtin.roleId, enabled: true, selection: { mode: "follow-main" as const },
  }];
  const issues = [{ roleId: custom.roleId, code: "login-model-catalog-unavailable" as const }];
  const ready = (userText: string, pickedRoleId?: string) =>
    resolveExistingCodexProjectSubagentTurn(roles, all, issues, { userText, pickedRoleId });
  expect(ready("继续回答")).toEqual({ roles: [roles[1]] });
  expect(ready("请用 SubAgents「Coder」：对照样式", custom.roleId).issue).toEqual(issues[0]);
  expect(ready("请用 SubAgents「Coder」：对照样式", builtin.roleId)).toEqual({ roles: [roles[1]] });
  expect(ready("请用 SubAgents「Coder」：对照样式", "a-deleted-role").issue?.code).toBe("role-missing");
  // Plain spelling cannot turn an ambiguous name into permission for the surviving role.
  expect(ready("请用 SubAgents「Coder」：对照样式")).toEqual({ roles: [roles[1]] });
  expect(roles[0]?.enabled).toBe(true);
  const off = [{ ...roles[0]!, enabled: false }, roles[1]!];
  expect(canDisableUnavailableCodexSubagents(roles, off, issues)).toBe(true);
  expect(canDisableUnavailableCodexSubagents(roles, roles, issues)).toBe(false);
  expect(canDisableUnavailableCodexSubagents(roles, off, [])).toBe(false);
  expect(canDisableUnavailableCodexSubagents(off, roles, issues)).toBe(false);
  expect(canDisableUnavailableCodexSubagents(roles, [off[0]!, { ...roles[1]!, enabled: false }], issues)).toBe(false);
  expect(canDisableUnavailableCodexSubagents(roles, [off[0]!, { ...roles[1]!, selection: explicit.selection }], issues)).toBe(false);
});


test("a manual Login account switch rebases the saved follow-main instance but never a pinned or another session's role", () => {
  const coder = definitions.find(role => role.agentKey === "coder")!;
  const reviewer = definitions.find(role => role.agentKey === "reviewer")!;
  const a = { providerId: "openai", modelId: "same", accountId: "login-a" };
  const b = { ...a, accountId: "login-b" };
  const snapshot = { agents: [
    { agentKey: coder.agentKey, templateId: coder.templateId, modelRef: a, enabled: true },
    { agentKey: reviewer.agentKey, templateId: reviewer.templateId, modelRef: { ...a, modelId: "pinned" }, enabled: true },
  ], mainAgent: { modelRef: b } } as ResolvedOrchestrationSnapshot;
  const config = { resolvedOrchestrationSnapshot: snapshot } as import("../src/shared/thread-runtime-config").ThreadRuntimeConfig;
  const chosen: ProjectSubagentRole[] = [
    { roleId: coder.roleId, selection: { mode: "follow-main" }, enabled: true },
    { roleId: reviewer.roleId, selection: { mode: "explicit", model: { ...a, modelId: "pinned" } }, enabled: true },
  ];
  const changed = rebindCodexLoginFollowingRoles(config, a, b, chosen).resolvedOrchestrationSnapshot!;
  expect(changed.agents[0]?.modelRef).toEqual(b);
  expect(changed.agents[1]?.modelRef).toEqual({ ...a, modelId: "pinned" });
  expect(snapshot.agents[0]?.modelRef).toBe(a);
  expect(rebindCodexLoginFollowingRoles(config, a, { ...b, providerId: "api" }, chosen)).toBe(config);
  expect(rebindCodexLoginFollowingRoles(config, a, b, [])).toBe(config);
});

test("Codex defines three native roles separately; they stay off until selected under their stable scope ID", () => {
  const codex = projectSubagentDefinitions(undefined, templates, undefined, "codex");
  const native = codex.filter(def => def.source === "codex-native");
  expect(native.map(def => def.agentKey)).toEqual(["default", "explorer", "worker"]);
  expect(native.every(def => def.template?.prompt === "" && def.template.builtIn)).toBe(true);
  expect(codex.some(def => def.agentKey === "explore" && def.source !== "codex-native")).toBe(true);
  expect(definitions.filter(def => def.source === "codex-native")).toEqual([]);
  const worker = native[2]!;
  const enabled: ProjectSubagentRole = { roleId: worker.roleId, enabled: true, selection: { mode: "follow-main" } };
  expect(inspectProjectSubagents({
    coreKind: "codex", definitions: codex, roles: [enabled], catalog: scope([parent]), mainModel: asRef(parent),
  })).toEqual([]);
  const duplicate = { ...worker, roleId: "legacy-Worker", source: "legacy" as const, agentKey: "Worker" };
  expect(inspectProjectSubagents({
    coreKind: "codex", definitions: [...codex, duplicate], roles: [enabled, { ...enabled, roleId: duplicate.roleId }],
    catalog: scope([parent]), mainModel: asRef(parent),
  }).map(issue => issue.roleId)).toEqual([worker.roleId, duplicate.roleId]);
});

test.each([100, 500])("Codex API choices reuse all %i rows in a single batch without per-candidate SQLite lookups", n => {
  const candidates = Array.from({ length: n }, (_, i) => candidate("stable-" + i, "model-" + i));
  const settings = scope(candidates);
  let databaseLookups = 0;
  const catalog: ProjectSubagentCatalog = { ...settings, getCandidateModel: id => {
    databaseLookups++;
    return settings.getCandidateModel(id);
  } };
  const original = listCodexGatewaySubagentChoices(asRef(candidates[0]!), catalog, candidates);
  expect(original).toHaveLength(n);
  expect(databaseLookups).toBe(4 * n + 3);
  databaseLookups = 0;
  const snapshot = withProjectSubagentCandidateSnapshot(catalog, candidates);
  const optimized = listCodexGatewaySubagentChoices(asRef(candidates[0]!), snapshot, candidates);
  expect(optimized).toEqual(original);
  expect(databaseLookups).toBe(0);
  // Across a new directory view an endpoint change is not masked.
  const last = candidates.at(-1)!;
  const changed = { ...last, requestPath: "/new-responses" };
  const nextRows = [...candidates.slice(0, -1), changed];
  expect(withProjectSubagentCandidateSnapshot(catalog, nextRows).getCandidateModel(last.id)).toEqual(changed);
});

test("an existing Codex selected question retains exact role failures and never becomes a plain turn", async () => {
  const { resolveExistingCodexProjectSubagentTurn } = await import("../src/main/project-subagent-runtime");
  const base = definitions.find(({ agentKey }) => agentKey === "coder")!;
  const custom = { ...base, roleId: "user/custom-coder", agentKey: "user_coder" };
  const roles: ProjectSubagentRole[] = [base, custom].map(d => ({
    roleId: d.roleId, enabled: true, selection: { mode: "follow-main" },
  }));
  const error = { roleId: custom.roleId, code: "candidate-missing" as const };
  const question = "请用 SubAgents「Coder」：能否先查数据库？";
  const resolve = (text: string, active = roles, id = custom.roleId) => resolveExistingCodexProjectSubagentTurn(active,
    [base, custom], [error], { userText: text, pickedRoleId: id });
  expect(resolve(question).issue).toEqual(error);
  expect(resolve(question, roles, base.roleId).issue).toBeUndefined();
  expect(resolve(question, [roles[0]!, { ...roles[1]!, enabled: false }]).issue?.code).toBe("role-disabled");
  expect(resolve(question, roles, "removed-identity").issue?.code).toBe("role-missing");
  expect(resolve(question.replace("Coder", "Reviewer")).issue?.code).toBe("role-reference-mismatch");
});

test("a routed Codex effort is accepted only for the exact API endpoint or OAuth account", () => {
  const external = { ...child, providerId: "api-b", endpointId: "e-b", baseUrl: "https://b.invalid",
    codexGatewayReasoningEfforts: ["high" as const] };
  const apiB = { ...provider, id: external.providerId, baseUrl: external.baseUrl };
  const oauthRoute = { ...oauth, id: "eco-coding-chatgpt" };
  const candidates = [parent, external];
  const catalog: ProjectSubagentCatalog = {
    ...scope(candidates),
    getProvider: id => id === apiB.id ? apiB : id === oauthRoute.id ? oauthRoute : scope(candidates).getProvider(id),
    oauthAccountAvailable: id => id === "oauth-A" || id === "oauth-B" || id === "unknown",
    listOAuthSubagentAccounts: () => [{ id: "oauth-A", name: "A" }, { id: "oauth-B", name: "B" }, { id: "unknown", name: "Unknown" }],
    getOAuthSubagentModels: id => [{ modelId: "same-name", displayName: "Same Name",
      reasoningEfforts: id === "oauth-B" ? ["low"] : id === "oauth-A" ? ["high"] : [] }],
  };
  const mainOAuth = { providerId: oauthRoute.id, modelId: "same-name", accountId: "oauth-A" };
  const apiRef = { ...asRef(external), codexGatewayReasoningEffort: "high" as const };
  const oauthRef = { providerId: oauthRoute.id, modelId: "same-name", accountId: "oauth-B", codexGatewayReasoningEffort: "low" as const };
  const validate = (model: typeof apiRef | typeof oauthRef, mainModel: typeof mainOAuth | ReturnType<typeof asRef>) =>
    inspectProjectSubagents({ coreKind: "codex", definitions, catalog, mainModel,
      roles: [{ ...explicit, selection: { mode: "explicit", model } }] });
  expect(validate(apiRef, asRef(parent))).toEqual([]);
  expect(validate({ ...apiRef, codexGatewayReasoningEffort: "low" } as typeof apiRef, asRef(parent))).toEqual([
    { roleId: explicit.roleId, code: "gateway-reasoning-effort-unavailable" },
  ]);
  expect(validate(oauthRef, mainOAuth)).toEqual([]);
  expect(validate({ ...oauthRef, accountId: "oauth-A" }, mainOAuth)).toEqual([
    { roleId: explicit.roleId, code: "gateway-reasoning-effort-unavailable" },
  ]);
  expect(validate({ ...oauthRef, accountId: "unknown" }, mainOAuth)).toEqual([
    { roleId: explicit.roleId, code: "gateway-reasoning-effort-unavailable" },
  ]);
  const choices = listCodexGatewaySubagentChoices(mainOAuth, catalog, candidates);
  expect(choices?.filter(choice => choice.source === "oauth").map(choice => [choice.model.accountId, choice.reasoningEfforts]))
    .toEqual([["oauth-A", ["high"]], ["oauth-B", ["low"]], ["unknown", []]]);
  // A legacy snapshot is still readable/runnable; it doesn't adopt its unproven generic slider.
  const oldRole = { ...explicit, selection: { mode: "explicit" as const, model: { ...asRef(external), thinkingEffort: "high" as const } } };
  const snapshot = { mainAgent: { modelRef: asRef(parent), tools: role.template!.defaultTools }, agents: [] } as unknown as ResolvedOrchestrationSnapshot;
  const next = materializeProjectSubagents(snapshot, definitions, [oldRole], asRef(parent), "codex");
  expect(next.agents[0]?.modelRef.thinkingEffort).toBeUndefined();
  expect(next.mainAgent).toBe(snapshot.mainAgent);
});

test("Codex landing only defaults native roles, and cannot overwrite explicit preferences or an existing conversation", () => {
  const defs = projectSubagentDefinitions(undefined, templates, undefined, "codex");
  const codex = { coreKind: "codex" as const };
  const names = (list: readonly ProjectSubagentRole[]) => list.map(role =>
    [defs.find(def => def.roleId === role.roleId)?.name, role.enabled, role.selection.mode]);
  const seeded = mergeNativeSubagentDefaults(codex, defs, 0, []);
  expect(names(seeded)).toEqual([
    ["default", true, "follow-main"], ["explorer", true, "follow-main"], ["worker", true, "follow-main"],
  ]);
  const worker = { ...seeded[2]!, enabled: false };
  const explicit = { ...worker, selection: { mode: "explicit", model: asRef(child) } } satisfies ProjectSubagentRole;
  expect(mergeNativeSubagentDefaults(codex, defs, 2, [explicit])).toEqual([explicit, ...seeded.slice(0, 2)]);
  expect(mergeNativeSubagentDefaults(codex, defs, 2, [])).toEqual([]);
  expect(mergeNativeSubagentDefaults({ ...codex, threadId: "old" }, defs, 0, [])).toEqual([]);
  expect(mergeNativeSubagentDefaults({ ...codex, threadId: "old" }, defs, 3, [worker])).toEqual([worker]);
  expect(mergeNativeSubagentDefaults({ coreKind: "pi" }, defs, 0, [])).toEqual([]);
  expect(mergeNativeSubagentDefaults({ coreKind: "claude" }, defs, 0, [])).toEqual([]);
  expect(mergeNativeSubagentDefaults({ coreKind: "acp" }, defs, 0, [])).toEqual([]);
  const legacy = { ...defs.find(def => def.agentKey === "coder")!, agentKey: "Worker" };
  const block = mergeNativeSubagentDefaults(codex, [legacy, ...defs], 1, [
    { roleId: legacy.roleId, enabled: true, selection: { mode: "follow-main" } },
  ]);
  expect(block.find(role => role.roleId === worker.roleId)?.enabled).toBe(false);
});

test("Codex implicit defaults share supported API, Login and OAuth main routes without picking another account", () => {
  const defs = projectSubagentDefinitions(undefined, templates, undefined, "codex");
  const roles = mergeNativeSubagentDefaults({ coreKind: "codex" }, defs, 0, []);
  const catalog = scope([parent]);
  const openAI = { ...provider, id: "openai", authMethod: "auth_json" as const };
  const authCatalog = { ...catalog, getProvider: (id: string) => id === "openai" ? openAI : catalog.getProvider(id),
    oauthAccountAvailable: () => true };
  const inputs = [asRef(parent), { providerId: "openai", modelId: "gpt-6.2-sol", accountId: "fixture-login" },
    { providerId: "oauth", modelId: "gpt-6.2-sol", accountId: "fixture-oauth" }];
  for (const mainModel of inputs) {
    expect(inspectProjectSubagents({ coreKind: "codex", definitions: defs, roles, catalog: authCatalog, mainModel })).toEqual([]);
    const tools = { allowed: [], disallowed: ["Write"], bash: { enabled: false } };
    const snapshot = { mainAgent: { tools, modelRef: mainModel }, agents: [] } as unknown as ResolvedOrchestrationSnapshot;
    const run = materializeProjectSubagents(snapshot, defs, roles, mainModel, "codex");
    expect(run.agents.map(agent => agent.modelRef)).toEqual([mainModel, mainModel, mainModel]);
    expect(run.agents.every(agent => agent.tools.disallowed.includes("Write"))).toBe(true);
  }
});

test("an implicit Codex role can be explicitly picked on the first turn without permitting ordinary prompts", async () => {
  const { createProjectSubagentTurnGate } = await import("../src/main/project-subagent-turn-gate");
  const defs = projectSubagentDefinitions(undefined, [], undefined, "codex");
  const prefs = mergeNativeSubagentDefaults({ coreKind: "codex" }, defs, 0, []).map(role =>
    role.roleId.endsWith("/explorer") ? { ...role, enabled: false } : role);
  const enabled = new Set(prefs.filter(role => role.enabled).map(role => role.roleId));
  const roles = defs.filter(def => enabled.has(def.roleId)).map(def =>
    ({ roleId: def.agentKey, names: [def.name], selectionId: def.roleId }));
  expect(createProjectSubagentTurnGate({ userText: "你有哪些子代理？", roles }).authorizedRoleIds).toEqual([]);
  expect(createProjectSubagentTurnGate({ userText: "请用 SubAgents「explorer」：查看这个任务", roles })
    .authorizedRoleIds).toEqual([]);
  const picked = createProjectSubagentTurnGate({ userText: "请用 SubAgents「worker」：查看这个任务", roles,
    pickedRoleId: defs.find(def => def.agentKey === "worker")!.roleId });
  expect(picked.authorizedRoleIds).toEqual(["worker"]);
  expect(picked.claim("default").ok).toBe(false);
  expect(picked.claim("worker").ok).toBe(true);
  expect(picked.claim("worker").ok).toBe(false);
});

test("discovery ignores retired Mori IDs in stale inputs; only a saved exact reference gets its legacy definition", async () => {
  const { scopedProjectSubagentDefinitions } = await import("../src/main/project-subagent-runtime");
  const sameName = { ...templates[2]!, id: "user.mine", name: "Coder", source: "user" as const, builtIn: false };
  const canonical = new Map([[sameName.id, {}]]);
  const stale = [...templates, sameName];
  const snapshot = { agents: templates.map(t => ({templateId:t.id, agentKey:t.id.split(".").at(-1)!})) } as ResolvedOrchestrationSnapshot;
  for (const harness of ["codex", "claude", "pi"] as const) {
    const fresh = scopedProjectSubagentDefinitions(snapshot, stale, canonical, harness);
    expect(fresh.filter(d=>d.source === "codex-native").map(d=>d.name)).toEqual(harness === "codex" ? ["default","explorer","worker"] : []);
    expect(fresh.filter(d=>d.source === "claude-native").map(d=>d.name)).toEqual(harness === "claude" ? ["Explore", "Plan", "general-purpose"] : []);
    expect(fresh.filter(d=>d.source !== "codex-native" && d.source !== "claude-native").map(d=>d.templateId)).toEqual([sameName.id]);
    const saved = { roleId:"builtin.coding.coder/coder", enabled:true, selection:{mode:"follow-main"} } as const;
    const old = scopedProjectSubagentDefinitions(undefined, [sameName], canonical, harness, [saved]);
    const picked = old.filter(d=>d.source === "legacy");
    expect(picked.map(d=>[d.roleId,d.template?.prompt])).toEqual([[saved.roleId,templates[2]!.prompt]]);
  }
});

test("Claude reuses compatible API candidates across suppliers with the same model name without changing Pi", () => {
  const secondProvider = { ...provider, id: "supplier-b", baseUrl: "https://example.com", hasApiKey: true };
  const secondary = { ...parent, id: "candidate-b", providerId: secondProvider.id, baseUrl: secondProvider.baseUrl,
    apiCompat: "anthropic" as const };
  const candidates = [parent, secondary];
  const base = scope(candidates);
  const cross = { ...explicit, selection: { mode: "explicit" as const, model: asRef(secondary) } };
  const catalog = (enabled: boolean) => withProjectSubagentCandidateSnapshot({
    ...base, getProvider: (id) => id === secondProvider.id ? { ...secondProvider, enabled } : base.getProvider(id),
  }, candidates);
  expect(listEligibleProjectSubagentCandidates("claude", asRef(parent), catalog(true), candidates)).toEqual([parent.id, secondary.id]);
  expect(listEligibleProjectSubagentCandidates("claude", asRef(parent), catalog(false), candidates)).toEqual([parent.id]);
  expect(inspectProjectSubagents({ coreKind: "claude", roles: [cross], definitions, mainModel: asRef(parent),
    catalog: catalog(true) })).toEqual([]);
  expect(inspectProjectSubagents({ coreKind: "claude", roles: [cross], definitions, mainModel: asRef(parent),
    catalog: catalog(false) })).toEqual([{ roleId: role.roleId, code: "provider-disabled" }]);
  expect(run(catalog(true), [cross])).toEqual([{ roleId: role.roleId, code: "unverified-route" }]);
});

test("Claude picker and saved-role inspection use the 100k floor without affecting Pi", () => {
  const main = { ...parent, manualSpec: { contextTokens: 200_000 } };
  const small = { ...child, manualSpec: { contextTokens: 32_000 }, resolvedContextTokens: 240_000 };
  const boundary = { ...child, id: "at-floor" };
  const candidates = [main, small, boundary];
  const catalog = { ...scope(candidates), claudeContextWindowLimit: 150_000,
    getClaudeCandidateContextTokens: () => 100_000 };
  expect(listEligibleProjectSubagentCandidates("claude", asRef(main), catalog, candidates)).toEqual([main.id, boundary.id]);
  expect(listEligibleProjectSubagentCandidates("pi", asRef(main), catalog, candidates)).toEqual(candidates.map(c => c.id));
  const issues = (roles: ProjectSubagentRole[], limit = catalog.claudeContextWindowLimit) => inspectProjectSubagents({
    coreKind: "claude", roles, definitions, mainModel: asRef(main), catalog: { ...catalog, claudeContextWindowLimit: limit },
  });
  const selection = (item: CandidateModelView): ProjectSubagentRole =>
    ({ ...explicit, selection: { mode: "explicit", model: asRef(item) } });
  expect(issues([selection(small)])).toEqual([{ roleId: role.roleId, code: "claude-context-too-small" }]);
  expect(issues([selection(boundary)])).toEqual([]);
  expect(issues([{ ...explicit, selection: { mode: "follow-main" } }], 99_999))
    .toEqual([{ roleId: role.roleId, code: "claude-context-too-small" }]);
});

test("Claude defaults are independent, preserve opt-outs and never expand existing conversations", () => {
  const defs = projectSubagentDefinitions(undefined, [], undefined, "claude");
  expect(defs.map(def => def.name)).toEqual(["Explore", "Plan", "general-purpose"]);
  const project = { coreKind: "claude" as const };
  const defaults = mergeNativeSubagentDefaults(project, defs, 0, []);
  expect(defaults.map(r => r.enabled)).toEqual([true, true, true]);
  const disabled = { ...defaults[0]!, enabled: false };
  const custom = { ...disabled, roleId: "custom", enabled: true };
  expect(mergeNativeSubagentDefaults(project, defs, 2, [disabled, custom]))
    .toEqual([disabled, custom, ...defaults.slice(1)]);
  expect(mergeNativeSubagentDefaults(project, defs, 1, [])).toEqual([]);
  expect(mergeNativeSubagentDefaults({ ...project, threadId: "existing" }, defs, 1, [custom])).toEqual([custom]);
});
