import { expect, test } from "bun:test";
import { createGatewayFetchHandler } from "@eco/gateway";
import type { GatewayConfig, GatewayProvider, GatewayRequestLifecycleEvent } from "@eco/gateway";
import { createEcoSdkBridgeHandler } from "../src/main/eco-sdk-bridge";
import {
  CODEX_PROJECT_GATEWAY_HEADER, CodexProjectGatewayRoutes, codexProjectGatewayCandidateMatches, sanitizeBoundCodexChildBody,
} from "../src/main/codex-project-gateway-routes";
import { projectSubagentEndpointFingerprint } from "../src/main/project-subagent-runtime";
import { resolveCandidateModelRequestRoute } from "../src/main/candidate-model-request-route";
import type { CandidateModelView } from "../src/shared/ipc";
import type { ProviderConfigSecret } from "../src/main/provider-store";

const candidateA = {
  id: "cand-19872222-4488-4824-8024-af184b3a0b90", modelId: "same-model", providerId: "api-a",
  endpointId: "a-endpoint", apiCompat: "openai_responses", baseUrl: "https://a.invalid", sortOrder: 0,
} satisfies CandidateModelView;
const candidateB = {
  ...candidateA, id: "cand-4a7b442a-eef8-4146-abe4-8a6d9c48365a", providerId: "api-b",
  endpointId: "b-endpoint", baseUrl: "https://b.invalid",
} satisfies CandidateModelView;

function apiActor(candidate: CandidateModelView) {
  return { wireModel: candidate.id, providerId: candidate.providerId, modelId: candidate.modelId,
    apiCompat: candidate.apiCompat as "openai_responses" | "openai_chat_completions",
    candidateId: candidate.id, endpointFingerprint: projectSubagentEndpointFingerprint(candidate) };
}
const a = apiActor(candidateA), b = apiActor(candidateB);
const accountB = { wireModel: "oauth-wire", providerId: "eco-coding-chatgpt", modelId: "same-model", accountId: "account-B", apiCompat: "openai_responses" as const };
const local = "http://127.0.0.1/v1/responses";

function scenario(options?: { oauth?: boolean; pending?: boolean; proofTimeoutMs?: number; childMaxRuntimeMs?: number }) {
  const registry = new CodexProjectGatewayRoutes({ proofTimeoutMs: options?.proofTimeoutMs ?? 80,
    ...(options?.childMaxRuntimeMs ? { childMaxRuntimeMs: options.childMaxRuntimeMs } : {}) });
  const controller = new AbortController();
  const binding = { revision: 1, main: a, agents: { reviewer: b, oauth: accountB } };
  const lease = registry.begin("eco-A", binding, { signal: controller.signal });
  const owner = {};
  lease.setOwner(owner);
  const role = options?.oauth ? "oauth" : "reviewer";
  const childId = options?.oauth ? "oauth-native" : "child-native";
  const spawn = { threadId: "eco-A", parentId: "root-native", parentTurnId: "parent-turn", role, callId: "spawn-" + role, owner };
  const attribution = { parentThreadId: spawn.parentId, agentRole: role, spawnCallId: spawn.callId };
  let hasChildAttribution = false, mapped = !options?.pending, hasHostTurn = !options?.pending;
  let revision = 1;
  let allowed = true;
  const grant = () => registry.recordAuthorizedSpawn(spawn);
  const record = () => {
    hasChildAttribution = true;
    registry.noteChildAttribution(childId, attribution, spawn.parentTurnId);
  };
  const childTurn = (complete = false, client = owner, turn = "child-turn") => registry.noteNativeTurn(client, childId, turn, complete);
  if (!options?.pending) { grant(); record(); childTurn(); }
  const mkHeaders = (source: "main" | "child" | "oauth", options?: {
    turn?: string; parent?: string; token?: string | null; kind?: string;
  }) => {
    const h = new Headers({
      "content-type": "application/json",
      "authorization": "Bearer fake-parent",
      "x-api-key": "fake-parent",
      "openai-organization": "parent-only",
      "openai-project": "parent-only",
      "session-id": "parent-only",
      "x-eco-oauth-account-id": "pretend-account",
      "x-eco-provider-id": "pretend-provider",
      "x-codex-turn-metadata": JSON.stringify({
        thread_id: source === "main" ? "root-native" : source === "child" ? "child-native" : "oauth-native",
        turn_id: options?.turn ?? (source === "main" ? "parent-turn" : "child-turn"),
        request_kind: "turn",
        ...(source === "main" ? {} : {
          parent_thread_id: options?.parent ?? "root-native",
          subagent_kind: options?.kind ?? "thread_spawn",
        }),
      }),
    });
    if (options?.token !== null) h.set(CODEX_PROJECT_GATEWAY_HEADER, options?.token ?? lease.token);
    return h;
  };
  const admit = (input: {
    token: string | null; headers: Headers; model: string | undefined; signal: AbortSignal;
  }) => registry.admit({
    ...input, revision: () => revision,
    threads: {
      getEcoThreadId: (id) => mapped && id === "root-native" ? "eco-A" : undefined,
      getThreadAttribution: (id) => hasChildAttribution && id === childId ? attribution : undefined,
    },
    matchesHostTurn: (thread, turn, actor) => hasHostTurn && thread === "root-native" && turn === "parent-turn" && actor.wireModel === a.wireModel,
    matchesOrdinaryMainTurn: (thread, turn, model) => thread === "root-native" && turn === "next-turn" && model === a.wireModel,
    childCapabilityStillValid: () => allowed,
  });
  const check = (headers: Headers, model: string, signal = new AbortController().signal) =>
    admit({ token: headers.get(CODEX_PROJECT_GATEWAY_HEADER), headers, model, signal });
  return { registry, binding, lease, owner, controller, grant, record, childTurn, mkHeaders, admit, check,
    mapRoot: () => { mapped = true; registry.notifyHostEvidence("eco-A"); },
    confirmHostTurn: () => { hasHostTurn = true; registry.notifyHostEvidence("eco-A"); },
    bumpRevision: () => revision++, block: () => { allowed = false; } };
}

test("scoped Gateway admits only the exact native turn or authorized child and exact candidate", async () => {
  const s = scenario();
  expect(await s.check(s.mkHeaders("main"), a.wireModel)).toMatchObject({ kind: "bound", actor: a, child: false });
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toMatchObject({ kind: "bound", actor: b, child: true });
  const oauth = scenario({ oauth: true });
  expect(await oauth.check(oauth.mkHeaders("oauth"), accountB.wireModel)).toMatchObject({ kind: "bound", actor: accountB, child: true });
  expect(await s.check(s.mkHeaders("oauth"), accountB.wireModel)).toEqual({ kind: "denied" });
  oauth.lease.release();
  for (const [headers, model] of [
    [s.mkHeaders("main", { turn: "old-turn" }), a.wireModel],
    [s.mkHeaders("main", { token: null }), a.wireModel],
    [s.mkHeaders("child", { token: "wrong" }), b.wireModel],
    [s.mkHeaders("child", { kind: "other-child-source" }), b.wireModel],
    [s.mkHeaders("child", { parent: "unrelated" }), b.wireModel],
    [s.mkHeaders("child", { turn: "not-the-spawned-turn" }), b.wireModel],
    [s.mkHeaders("child"), a.wireModel],
    [s.mkHeaders("main"), b.wireModel],
  ] as const) expect(await s.check(headers, model)).toEqual({ kind: "denied" });
  s.block();
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  expect(await s.check(s.mkHeaders("main"), a.wireModel)).toMatchObject({ kind: "bound" });
  s.bumpRevision();
  expect(await s.check(s.mkHeaders("main"), a.wireModel)).toEqual({ kind: "denied" });
  s.lease.release();
});

test("released active route cancels the fetch and cannot be replayed; legacy has no inferred actor", async () => {
  const s = scenario();
  const checked = await s.check(s.mkHeaders("child"), b.wireModel);
  expect(checked.kind).toBe("bound");
  if (checked.kind !== "bound") return;
  expect(checked.valid()).toBe(true);
  s.lease.release();
  expect(checked.signal.aborted).toBe(true);
  expect(checked.valid()).toBe(false);
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  expect(await s.check(new Headers(), "legacy")).toEqual({ kind: "legacy" });
  s.registry.retire("eco-A");
  expect(s.registry.hasScope("eco-A")).toBe(false);
});

test("the gateway waits on local evidence arriving later than the old 300 ms budget, without starting upstream early", async () => {
  const s = scenario({ pending: true, proofTimeoutMs: 1500 });
  try {
    const parent = s.check(s.mkHeaders("main"), a.wireModel);
    s.confirmHostTurn();
    s.mapRoot();
    expect(await parent).toMatchObject({ kind: "bound", child: false });
    expect(s.grant()).toBeTrue();
    expect(s.grant()).toBeFalse();
    let outbound = 0;
    const bridge = createEcoSdkBridgeHandler({
      gateway: { handleRequest: async () => { outbound++; return new Response("scoped fixture"); } } as never,
      resolveCandidateModel: () => apiRoute(candidateB), admitCodexProjectRoute: s.admit,
    });
    const request = bridge(new Request(local, { method: "POST", headers: s.mkHeaders("child"),
      body: JSON.stringify({ model: b.wireModel, input: [] }) }));
    // Native child turn may be observed before its persisted spawn attribution.
    s.childTurn();
    await Bun.sleep(480);
    expect(outbound).toBe(0);
    s.record();
    expect(await (await request).text()).toBe("scoped fixture");
    expect(outbound).toBe(1);
  } finally {
    s.lease.release();
  }
});

test("normal parent completion drains only its exact authorized child, keeping other conversations independent", async () => {
  const s = scenario({ pending: true, proofTimeoutMs: 1200 });
  try {
    s.mapRoot();
    s.confirmHostTurn();
    expect(s.grant()).toBeTrue();
    const parent = await s.check(s.mkHeaders("main"), a.wireModel);
    if (parent.kind !== "bound") throw new Error("Parent fixture did not bind");
    const draining = s.lease.finishParent();
    expect(parent.signal.aborted).toBeTrue();
    expect(await s.check(s.mkHeaders("main"), a.wireModel)).toEqual({ kind: "denied" });
    expect(s.grant()).toBeFalse();
    expect(() => s.registry.begin("eco-A", s.binding)).toThrow("正在使用");
    const separate = s.registry.begin("eco-other", s.binding);
    separate.release();
    const pending = s.check(s.mkHeaders("child"), b.wireModel);
    s.record();
    s.childTurn(false, {}); // A different native process is not proof.
    let settled = false;
    void pending.then(() => { settled = true; });
    await Bun.sleep(20);
    expect(settled).toBeFalse();
    s.childTurn();
    const child = await pending;
    if (child.kind !== "bound") throw new Error("Expected confirmed child");
    expect(child.signal.aborted).toBeFalse();
    expect(child.valid()).toBeTrue();
    s.childTurn(true, s.owner, "another-native-turn");
    expect(child.signal.aborted).toBeFalse();
    s.childTurn(true);
    expect(await draining).toBe("finished");
    expect(child.signal.aborted).toBeTrue();
    expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  } finally {
    s.lease.release();
  }
  const next = s.registry.begin("eco-A", s.binding);
  expect(next.token).toBe(s.lease.token);
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  next.release();
});

test("Stop, route change and exact process exit cancel both pending proof and a draining child", async () => {
  for (const action of ["cancelled", "route-changed", "runtime-closed"] as const) {
    const s = scenario();
    const interrupted: Array<[string, string]> = [];
    s.lease.setOwner(s.owner, (thread, turn) => { interrupted.push([thread, turn]); });
    const child = await s.check(s.mkHeaders("child"), b.wireModel);
    if (child.kind !== "bound") throw new Error("Expected confirmed child");
    const draining = s.lease.finishParent();
    if (action === "cancelled") s.controller.abort();
    else if (action === "route-changed") s.registry.cancelTurn("eco-A");
    else {
      s.registry.closeOwner({});
      expect(child.signal.aborted).toBeFalse();
      s.registry.closeOwner(s.owner);
    }
    expect(await draining).toBe(action);
    expect(await s.lease.confirmInterruption()).toBeTrue();
    expect(interrupted).toEqual(action === "runtime-closed" ? [] : [["child-native", "child-turn"]]);
    expect(child.signal.aborted).toBeTrue();
    expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  }
  const waiting = scenario({ pending: true, proofTimeoutMs: 2_000 });
  waiting.mapRoot();
  waiting.grant();
  const request = waiting.check(waiting.mkHeaders("child"), b.wireModel);
  waiting.controller.abort();
  expect(await request).toEqual({ kind: "denied" });
  const stopFailure = scenario();
  stopFailure.lease.setOwner(stopFailure.owner, () => { throw new Error("fixture interrupt refused"); });
  stopFailure.controller.abort();
  expect(await stopFailure.lease.confirmInterruption()).toBeFalse();
});

test("missing native proof and expired child leases close without retries or replacement routes", async () => {
  const missing = scenario({ pending: true });
  try {
    missing.mapRoot();
    missing.grant();
    const request = missing.check(missing.mkHeaders("child"), b.wireModel);
    expect(await missing.lease.finishParent()).toBe("no-native-child");
    expect(await request).toEqual({ kind: "denied" });
    missing.record();
    missing.childTurn();
    expect(await missing.check(missing.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  } finally { missing.lease.release(); }
  const expired = scenario({ childMaxRuntimeMs: 65 });
  try {
    const child = await expired.check(expired.mkHeaders("child"), b.wireModel);
    if (child.kind !== "bound") throw new Error("Expected confirmed child");
    expect(await expired.lease.finishParent()).toBe("child-timeout");
    expect(child.signal.aborted).toBeTrue();
  } finally { expired.lease.release(); }
});

function apiRoute(candidate: CandidateModelView) {
  const provider: ProviderConfigSecret = {
    id: candidate.providerId, name: "Fixture", baseUrl: candidate.baseUrl!, requestPath: "",
    version: "v1", defaultModel: candidate.modelId, apiCompat: "openai_responses",
    enabled: true, apiKey: "mock-api-B", authMethod: "api_key",
  } as ProviderConfigSecret;
  return resolveCandidateModelRequestRoute({ getCandidateModel: () => candidate, getProviderWithSecret: () => provider }, candidate.id);
}

test("same-named candidate with a different endpoint or protocol fails before upstream", async () => {
  const s = scenario();
  const revised = { ...candidateB, baseUrl: "https://changed.invalid" };
  expect(codexProjectGatewayCandidateMatches(b, apiRoute(revised))).toBe(false);
  expect(codexProjectGatewayCandidateMatches(b, apiRoute(candidateA))).toBe(false);
  const handler = createEcoSdkBridgeHandler({
    gateway: { handleRequest: async () => { throw Error("No upstream expected"); } } as never,
    resolveCandidateModel: () => apiRoute(revised), admitCodexProjectRoute: s.admit,
  });
  const response = await handler(new Request(local, { method: "POST", headers: s.mkHeaders("child"),
    body: JSON.stringify({ model: b.wireModel, input: [], stream: false }) }));
  expect(response.status).toBe(400);
  s.lease.release();
});

test("bound Responses pick the child's API/OAuth credential, strip incoming identity, and never retry a 503", async () => {
  const s = scenario();
  const oauthScenario = scenario({ oauth: true });
  const outbound: Array<{ target: string; headers: Headers; body: string; redirect?: RequestRedirect }> = [];
  const lifecycle: GatewayRequestLifecycleEvent[] = [];
  const secretEcho = "ECHO_MUST_NOT_REACH_DIAGNOSTICS";
  const oauth: GatewayProvider = {
    id: accountB.providerId, name: "OAuth fixture", baseUrl: "https://api.openai.com",
    apiKey: "", authMethod: "chatgpt_subscription", upstreamKind: "responses", upstreamModelId: accountB.modelId,
    models: [accountB.modelId],
  };
  const accounts: string[] = [];
  const config: GatewayConfig = {
    host: "127.0.0.1", port: 0, providers: [oauth],
    resolveCredential: async ({ boundAccountId }) => {
      expect(boundAccountId).toBe("account-B");
      accounts.push(boundAccountId!);
      return { accessToken: "mock-oauth-B", accountId: boundAccountId! };
    },
  };
  const onLog: string[] = [];
  const gateway = createGatewayFetchHandler(config, async (target, init) => {
    outbound.push({ target: String(target), headers: new Headers(init?.headers), body: String(init?.body),
      ...(init?.redirect ? { redirect: init.redirect } : {}) });
    return Response.json({ error: { code: "server_error", message: secretEcho } }, { status: 503 });
  }, message => onLog.push(message), undefined, event => { lifecycle.push(event); });
  const bridge = createEcoSdkBridgeHandler({
    gateway: { handleRequest: gateway } as never, resolveCandidateModel: () => apiRoute(candidateB),
    admitCodexProjectRoute: input => input.token === oauthScenario.lease.token ? oauthScenario.admit(input) : s.admit(input),
  });
  const post = (source: "child" | "oauth", model: string, previous?: string) => bridge(new Request(local, {
    method: "POST", headers: (source === "oauth" ? oauthScenario : s).mkHeaders(source),
    body: JSON.stringify({ model, stream: true, store: false, input: [],
      client_metadata: "parent-only", metadata: { private: "parent-only" }, prompt_cache_key: "parent-only",
      ...(previous ? { previous_response_id: previous } : {}),
    }),
  }));
  expect((await post("child", b.wireModel, "response-from-A")).status).toBe(400);
  expect(outbound).toHaveLength(0);
  expect((await post("child", b.wireModel)).status).toBe(503);
  expect((await post("oauth", accountB.wireModel)).status).toBe(503);
  expect(accounts).toEqual(["account-B"]);
  expect(outbound).toHaveLength(2);
  expect(outbound.map(req => new URL(req.target).origin)).toEqual(["https://b.invalid", "https://api.openai.com"]);
  expect(outbound.map(req => req.headers.get("authorization"))).toEqual(["Bearer mock-api-B", "Bearer mock-oauth-B"]);
  for (const request of outbound) {
    expect(request.redirect).toBe("error");
    expect(request.headers.has(CODEX_PROJECT_GATEWAY_HEADER)).toBe(false);
    expect(request.headers.has("openai-organization")).toBe(false);
    expect(request.headers.has("openai-project")).toBe(false);
    expect(request.headers.has("session-id")).toBe(false);
    expect(JSON.parse(request.body).model).toBe("same-model");
    expect(request.body).not.toContain("parent-only");
  }
  expect(lifecycle.filter(event => event.type === "upstream.failed")).toHaveLength(2);
  expect(JSON.stringify({ onLog, lifecycle })).not.toContain(secretEcho);
  s.lease.release();
  oauthScenario.lease.release();
});


test("independent routes apply only the chosen effort; model default drops the parent's effort", () => {
  const selected = { ...b, childReasoningEffort: "high" as const };
  expect(codexProjectGatewayCandidateMatches(selected, apiRoute(candidateB))).toBeFalse();
  expect(codexProjectGatewayCandidateMatches(selected, apiRoute({ ...candidateB, codexGatewayReasoningEfforts: ["high"] }))).toBeTrue();
  const request = { reasoning: { effort: "persistent", summary: "auto" } };
  const child = structuredClone(request);
  expect(sanitizeBoundCodexChildBody(child, "high")).toBeTrue();
  expect(child.reasoning).toEqual({ effort: "high", summary: "auto" });
  const defaults = structuredClone(request);
  expect(sanitizeBoundCodexChildBody(defaults, null)).toBeTrue();
  expect(defaults.reasoning).toEqual({ summary: "auto" });
  expect(request.reasoning.effort).toBe("persistent");
});

test("closing the saved child roster returns only the new ordinary main to the old route", async () => {
  const s = scenario();
  expect(s.registry.deactivateIfIdle("eco-A")).toBeFalse();
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toMatchObject({ kind: "bound" });
  s.lease.release();
  expect(s.registry.deactivateIfIdle("eco-A")).toBeTrue();
  expect(s.registry.hasScope("eco-A")).toBeFalse();
  expect(await s.check(s.mkHeaders("main", { turn: "next-turn", token: null }), a.wireModel)).toEqual({ kind: "legacy" });
  expect(await s.check(s.mkHeaders("main", { turn: "next-turn" }), a.wireModel)).toEqual({ kind: "retired-main" });
  expect(await s.check(s.mkHeaders("main"), a.wireModel)).toEqual({ kind: "denied" });
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  expect(await s.check(s.mkHeaders("child", { token: null }), b.wireModel)).toEqual({ kind: "denied" });
});

test("a dormant API scope is only reopened by its new follow-main authorization, never by a late child", async () => {
  const s = scenario();
  const request = { hasIndependent: false, hasRoles: false, authorizedFollowMain: false };
  expect(s.registry.scopeForRun("eco-A", request)).toBe("busy"); // previous child still owns the route
  s.childTurn(true);
  expect(await s.lease.finishParent()).toBe("finished");
  s.lease.release();
  expect(s.registry.scopeForRun("eco-A", request)).toBe("ordinary");
  expect(s.registry.scopeForRun("eco-A", { ...request, hasRoles: true })).toBe("ordinary");
  expect(s.registry.scopeForRun("eco-A", { ...request, authorizedFollowMain: true })).toBe("ordinary");
  expect(s.registry.scopeForRun("eco-A", { ...request, hasRoles: true, authorizedFollowMain: true })).toBe("rescope");

  const reopened = s.registry.begin("eco-A", { revision: 2, main: a, agents: { reviewer: a } });
  reopened.setOwner(s.owner);
  s.bumpRevision();
  expect(reopened.token).not.toBe(s.lease.token);
  const spawn = { parentId: "root-native", parentTurnId: "new-turn", owner: s.owner, role: "reviewer", callId: "new-call" };
  expect(s.lease.recordAuthorizedSpawn(spawn)).toBe(false); // stale callback cannot spend permission on the new lease
  expect(reopened.recordAuthorizedSpawn({ ...spawn, role: "not-selected" })).toBe(false);
  expect(await s.check(s.mkHeaders("child"), b.wireModel)).toEqual({ kind: "denied" });
  expect(await s.check(s.mkHeaders("child", { token: null }), b.wireModel)).toEqual({ kind: "denied" });
  expect(reopened.recordAuthorizedSpawn(spawn)).toBe(true);
  expect(reopened.recordAuthorizedSpawn(spawn)).toBe(false);
  const headers = s.mkHeaders("child", { token: reopened.token, turn: "follow-child-turn" });
  headers.set("x-codex-turn-metadata", JSON.stringify({
    thread_id: "new-follow-child", turn_id: "follow-child-turn", request_kind: "turn",
    parent_thread_id: "root-native", subagent_kind: "thread_spawn",
  }));
  const exact = { parentThreadId: "root-native", agentRole: "reviewer", spawnCallId: "new-call" };
  s.registry.noteChildAttribution("new-follow-child", exact, "new-turn");
  s.registry.noteNativeTurn(s.owner, "new-follow-child", "follow-child-turn", false);
  const admission = await s.registry.admit({
    token: reopened.token, headers, model: a.wireModel, signal: new AbortController().signal,
    revision: () => 2,
    threads: { getEcoThreadId: (id) => id === "root-native" ? "eco-A" : undefined,
      getThreadAttribution: (id) => id === "new-follow-child" ? exact : undefined },
    matchesHostTurn: () => false,
  });
  expect(admission).toMatchObject({ kind: "bound", child: true, actor: a });
  reopened.release();
});

const candidateC = {
  ...candidateB, id: "cand-064ae2df-eb84-4ba7-be7f-a46293d9f1c8", providerId: "api-c",
  endpointId: "c-endpoint", baseUrl: "https://c.invalid",
} satisfies CandidateModelView;
const c = apiActor(candidateC);

function multiRoleScenario(options?: { sameActor?: boolean; proofTimeoutMs?: number }) {
  const registry = new CodexProjectGatewayRoutes({ proofTimeoutMs: options?.proofTimeoutMs ?? 120 });
  const controller = new AbortController();
  const lease = registry.begin("eco-multiple", {
    revision: 7, main: a, agents: { coder: b, explorer: options?.sameActor ? b : c, another: b },
  }, { signal: controller.signal });
  const owner = {};
  lease.setOwner(owner);
  const native = {
    coder: { id: "native-coder", turn: "coder-turn" },
    explorer: { id: "native-explorer", turn: "explorer-turn" },
    another: { id: "native-another", turn: "another-turn" },
  };
  type Role = keyof typeof native;
  const records = new Map<string, { parentThreadId: string; agentRole: Role; spawnCallId: string }>();
  const grantFor = (role: Role) => ({
    parentId: "native-main", parentTurnId: "main-turn-7", owner, role, callId: "call-" + role,
  });
  const grant = (role: Role) => lease.recordAuthorizedSpawn(grantFor(role));
  const record = (role: Role, id = native[role].id, parentTurn = "main-turn-7") => {
    const attribution = { parentThreadId: "native-main", agentRole: role, spawnCallId: "call-" + role };
    records.set(id, attribution);
    registry.noteChildAttribution(id, attribution, parentTurn);
  };
  const notify = (role: Role, completed = false, client = owner, turn = native[role].turn) =>
    registry.noteNativeTurn(client, native[role].id, turn, completed);
  const headers = (role: Role | "main", override?: { childId?: string; parent?: string; turn?: string; token?: string }) => new Headers({
    "content-type": "application/json", [CODEX_PROJECT_GATEWAY_HEADER]: override?.token ?? lease.token,
    "x-codex-turn-metadata": JSON.stringify({
      thread_id: override?.childId ?? (role === "main" ? "native-main" : native[role].id),
      turn_id: override?.turn ?? (role === "main" ? "main-turn-7" : native[role].turn),
      request_kind: "turn",
      ...(role === "main" ? {} : { parent_thread_id: override?.parent ?? "native-main", subagent_kind: "thread_spawn" }),
    }),
  });
  const admit = (input: { token: string | null; headers: Headers; model: string | undefined; signal: AbortSignal }) => registry.admit({
    ...input, revision: () => 7,
    threads: { getEcoThreadId: (id) => id === "native-main" ? "eco-multiple" : undefined,
      getThreadAttribution: id => records.get(id) },
    matchesHostTurn: (thread, turn, actor) => thread === "native-main" && turn === "main-turn-7" && actor.wireModel === a.wireModel,
  });
  const model = (role: Role | "main") =>
    role === "main" ? a.wireModel : role === "explorer" && !options?.sameActor ? c.wireModel : b.wireModel;
  const check = (role: Role | "main", override?: Parameters<typeof headers>[1], modelOverride?: string) =>
    admit({ token: lease.token, headers: headers(role, override), model: modelOverride ?? model(role), signal: new AbortController().signal });
  return { registry, lease, controller, native, owner, grant, grantFor, record, notify, headers, records, admit, model, check };
}

test("two explicitly granted roles use their own candidates after separate native proof arrives in reverse order", async () => {
  const s = multiRoleScenario();
  const outbound: Array<{ url: string; authorization: string | null }> = [];
  try {
    expect(s.grant("coder")).toBeTrue();
    expect(s.grant("coder")).toBeFalse(); // The same native call is not another child.
    expect(s.lease.recordAuthorizedSpawn({ ...s.grantFor("explorer"), callId: "call-coder" })).toBeFalse();
    expect(s.lease.recordAuthorizedSpawn({ ...s.grantFor("explorer"), parentTurnId: "old-turn" })).toBeFalse();
    expect(s.lease.recordAuthorizedSpawn({ ...s.grantFor("explorer"), parentId: "different-root" })).toBeFalse();
    expect(s.lease.recordAuthorizedSpawn({ ...s.grantFor("explorer"), owner: {} })).toBeFalse();
    expect(s.grant("explorer")).toBeTrue();
    expect(await s.check("explorer", { parent: "different-root" })).toEqual({ kind: "denied" });
    expect(await s.check("another", {}, a.wireModel)).toEqual({ kind: "denied" });

    const gateway = createGatewayFetchHandler({ host: "127.0.0.1", port: 0, providers: [] }, async (url, init) => {
      outbound.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization") });
      return Response.json({ output: [] });
    }, () => {});
    const bridge = createEcoSdkBridgeHandler({
      gateway: { handleRequest: gateway } as never, admitCodexProjectRoute: s.admit,
      resolveCandidateModel: (id) => {
        const candidate = id === b.wireModel ? candidateB : id === c.wireModel ? candidateC : undefined;
        if (!candidate) return undefined;
        return resolveCandidateModelRequestRoute({
          getCandidateModel: () => candidate,
          getProviderWithSecret: () => ({
            id: candidate.providerId, name: "Fixture", baseUrl: candidate.baseUrl, requestPath: "", version: "v1",
            defaultModel: candidate.modelId, apiCompat: candidate.apiCompat, enabled: true,
            apiKey: "mock-" + candidate.providerId, authMethod: "api_key",
          }) as ProviderConfigSecret,
        }, candidate.id);
      },
    });
    const post = (role: "coder" | "explorer") => bridge(new Request(local, {
      method: "POST", headers: s.headers(role), body: JSON.stringify({ model: s.model(role), input: [] }),
    }));
    const pendingCoder = post("coder");
    const pendingExplorer = post("explorer");
    s.notify("coder");
    s.notify("explorer");
    s.record("explorer");
    expect((await pendingExplorer).status).toBe(200);
    expect(outbound).toEqual([{ url: "https://c.invalid/v1/responses", authorization: "Bearer mock-api-c" }]);
    s.record("coder");
    expect((await pendingCoder).status).toBe(200);
    expect(outbound).toEqual([
      { url: "https://c.invalid/v1/responses", authorization: "Bearer mock-api-c" },
      { url: "https://b.invalid/v1/responses", authorization: "Bearer mock-api-b" },
    ]);
    expect(await s.check("coder", {}, c.wireModel)).toEqual({ kind: "denied" });
    expect(await s.check("explorer", { turn: s.native.coder.turn })).toEqual({ kind: "denied" });
  } finally {
    s.lease.release();
  }
});

test("roles sharing exactly the same wire model cannot share child attribution; parent drains both independently", async () => {
  const s = multiRoleScenario({ sameActor: true, proofTimeoutMs: 350 });
  try {
    expect(s.grant("coder")).toBeTrue();
    expect(s.grant("explorer")).toBeTrue();
    s.record("coder");
    s.notify("coder");
    // Trusted native map updates must not remap an already bound child ID
    // to any other role, even if both model aliases are indistinguishable.
    s.record("explorer", s.native.coder.id);
    expect(await s.check("coder")).toEqual({ kind: "denied" });
    s.record("coder");
    const coder = await s.check("coder");
    if (coder.kind !== "bound") throw Error("Coder fixture was not bound");
    const finished = s.lease.finishParent();
    let settled = false;
    void finished.then(() => { settled = true; });
    expect(s.grant("another")).toBeFalse(); // Parent already stopped emitting work.
    s.notify("coder", true);
    expect(coder.signal.aborted).toBeTrue();
    expect(settled).toBeFalse();
    expect(await s.check("coder")).toEqual({ kind: "denied" });
    s.record("explorer");
    s.notify("explorer", false, {});
    const pendingExplorer = s.check("explorer");
    s.notify("explorer");
    const explorer = await pendingExplorer;
    if (explorer.kind !== "bound") throw Error("Explorer fixture was not bound");
    expect(explorer.signal.aborted).toBeFalse();
    expect(settled).toBeFalse();
    s.notify("explorer", true);
    expect(await finished).toBe("finished");
  } finally {
    s.lease.release();
  }
});

test("Stop interrupts every exact known child even when one interrupt fails, never an unconfirmed sibling", async () => {
  const s = multiRoleScenario();
  const interrupts: Array<[string, string]> = [];
  s.lease.setOwner(s.owner, (threadId, turnId) => {
    interrupts.push([threadId, turnId]);
    if (threadId === s.native.coder.id) throw Error("simulated failed interrupt");
  });
  for (const role of ["coder", "explorer", "another"] as const) expect(s.grant(role)).toBeTrue();
  s.record("coder"); s.notify("coder");
  s.record("explorer"); s.notify("explorer");
  s.record("another"); // Attribution alone is not enough to interrupt a turn.
  const coder = await s.check("coder"), explorer = await s.check("explorer");
  expect(coder.kind).toBe("bound");
  expect(explorer.kind).toBe("bound");
  const unknown = s.check("another"), finished = s.lease.finishParent();
  s.controller.abort();
  expect(await finished).toBe("cancelled");
  expect(await unknown).toEqual({ kind: "denied" });
  expect(await s.lease.confirmInterruption()).toBeFalse();
  expect(interrupts).toEqual([["native-coder", "coder-turn"], ["native-explorer", "explorer-turn"]]);
  if (coder.kind === "bound" && explorer.kind === "bound")
    expect([coder.signal.aborted, explorer.signal.aborted]).toEqual([true, true]);
});

test("one unconfirmed role expires without cancelling a different running child", async () => {
  const s = multiRoleScenario({ proofTimeoutMs: 35 });
  try {
    expect(s.grant("coder")).toBeTrue();
    expect(s.grant("explorer")).toBeTrue();
    s.record("coder");
    s.notify("coder");
    const coder = await s.check("coder");
    if (coder.kind !== "bound") throw Error("Coder fixture was not bound");
    const expired = s.check("explorer"), finished = s.lease.finishParent();
    let settled = false;
    void finished.then(() => { settled = true; });
    expect(await expired).toEqual({ kind: "denied" });
    expect(coder.signal.aborted).toBeFalse();
    expect(settled).toBeFalse();
    s.notify("coder", true);
    expect(await finished).toBe("no-native-child");
  } finally {
    s.lease.release();
  }
});

test("Codex may spawn an enabled role repeatedly, while each native call binds only its own child thread", async () => {
  const s = multiRoleScenario({ sameActor: true, proofTimeoutMs: 350 });
  try {
    expect(s.grant("coder")).toBeTrue();
    const repeat = { ...s.grantFor("coder"), callId: "call-coder-again" };
    expect(s.lease.recordAuthorizedSpawn(repeat)).toBeTrue();
    expect(s.lease.recordAuthorizedSpawn(repeat)).toBeFalse();
    expect(s.lease.recordAuthorizedSpawn({ ...repeat, role: "not-enabled", callId: "call-not-enabled" })).toBeFalse();
    expect(s.lease.recordAuthorizedSpawn({ ...repeat, parentTurnId: "a-different-turn", callId: "call-other-turn" })).toBeFalse();
    s.record("coder");
    s.notify("coder");
    const first = await s.check("coder");
    if (first.kind !== "bound") throw Error("First coder was not bound");

    const secondId = "native-coder-again", secondTurn = "coder-turn-again";
    const secondHeaders = { childId: secondId, turn: secondTurn };
    const request = s.check("coder", secondHeaders);
    s.registry.noteNativeTurn(s.owner, secondId, secondTurn, false);
    s.record("coder", secondId); // Appropriating the original call cannot open a second route.
    expect(await request).toEqual({ kind: "denied" });
    const exactSecond = { parentThreadId: "native-main", agentRole: "coder" as const, spawnCallId: repeat.callId };
    s.records.set(secondId, exactSecond);
    s.registry.noteChildAttribution(secondId, exactSecond, repeat.parentTurnId);
    const second = await s.check("coder", secondHeaders);
    if (second.kind !== "bound") throw Error("Second coder was not bound");
    expect(s.records.get(secondId)?.spawnCallId).toBe(repeat.callId);
    expect(await s.check("coder", { ...secondHeaders, turn: s.native.coder.turn })).toEqual({ kind: "denied" });

    let stopped = false;
    const stoppedParent = s.lease.finishParent();
    void stoppedParent.then(() => { stopped = true; });
    s.notify("coder", true);
    expect(first.signal.aborted).toBeTrue();
    expect(second.signal.aborted).toBeFalse();
    expect(stopped).toBeFalse();
    s.registry.noteNativeTurn(s.owner, secondId, secondTurn, true);
    expect(await stoppedParent).toBe("finished");
  } finally {
    s.lease.release();
  }
});

test("a delayed spawn notice from an older parent turn cannot claim a reused call ID", async () => {
  const s = multiRoleScenario({ proofTimeoutMs: 45 });
  try {
    expect(s.grant("coder")).toBeTrue();
    const oldChildId = "previous-turn-coder";
    const oldChildTurn = "previous-coder-turn";
    // The parent native thread, role, and tool call ID all match the new
    // generation. Only the native spawn notification's turn tells them apart.
    s.record("coder", oldChildId, "main-turn-6");
    s.registry.noteNativeTurn(s.owner, oldChildId, oldChildTurn, false);
    const stale = s.check("coder", { childId: oldChildId, turn: oldChildTurn });
    // Genuine evidence for the current parent turn may still arrive later.
    const genuine = s.check("coder");
    s.notify("coder");
    s.record("coder");
    expect(await genuine).toMatchObject({ kind: "bound", actor: b });
    expect(await stale).toEqual({ kind: "denied" });
    // A second delayed event cannot overwrite the confirmed native child.
    s.record("coder", oldChildId, "main-turn-6");
    expect(await s.check("coder")).toMatchObject({ kind: "bound", actor: b });
    s.notify("coder", true);
    expect(await s.lease.finishParent()).toBe("finished");
  } finally {
    s.lease.release();
  }
});
