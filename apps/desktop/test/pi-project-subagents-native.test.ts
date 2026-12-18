import { expect, test } from "bun:test";
import { AgentLifecycleService } from "../src/main/agent-lifecycle-service";
import { runThreadRequestWithLifecycle } from "../src/main/thread-run-attempt";
import { createConversationStore } from "../src/main/conversation-store";
import { configureEcoGatewayLifecycle, resetGlobalEcoGatewayForTests } from "../src/main/eco-gateway-lifecycle";
import { runtimeRouteToProxyRoute } from "../src/main/anthropic-proxy";
import { startGatewayRouteBinding } from "../src/main/gateway-route-binding";
import { resolveCandidateModelRequestRoute } from "../src/main/candidate-model-request-route";
import { disposePiThreadSession, startPiThreadRun, type PiRuntimeOrchestrationDeps } from "../src/main/pi-runtime-run";
import { runtimeTemplateForMoriSubagentRole } from "../src/main/mori-subagent-role-runtime";
import { createPiProjectSubagentTurnGate } from "../src/main/pi-project-subagent-roster";
import type { ProjectSubagentTurnGate } from "../src/main/project-subagent-turn-gate";
import type { RuntimeRoute } from "../src/main/billing-resolver";
import type { ProviderConfigSecret } from "../src/main/provider-store";
import type { RequestAttemptResult } from "../src/main/request-retry";
import type { CandidateModelView, ThreadSummary } from "../src/shared/ipc";
import type { AgentEvent, EcoAgentRuntimeConfig } from "@eco/runtime";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const native = test.skipIf(process.env.ECO_PI_PROJECT_NATIVE_TEST !== "1");
const mainModel = "fixture-main";
const childModel = "fixture-child";
const rootText = "MAIN_ONLY_NO_MENTION";
const readText = "FILE_ONLY_FIXTURE_CONTENT";
const childKey = "coder";
const candidateIds = {
  main: "cand-12345678-1234-4567-9876-123456789abc",
  child: "cand-12345678-1234-4567-9876-123456789abd",
};

type Turn = { text: string } | { use: string; id: string; input: Record<string, unknown> };
type Traffic = { at: "main" | "child"; model: string; tools: string[]; message: string; path: string; key: string | null };

function stream(model: string, turn: Turn): Response {
  const tool = "use" in turn;
  const rows = [
    { type: "message_start", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant",
      model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 15, output_tokens: 0 } } },
    { type: "content_block_start", index: 0,
      content_block: tool ? { type: "tool_use", name: turn.use, id: turn.id, input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0,
      delta: tool ? { type: "input_json_delta", partial_json: JSON.stringify(turn.input) } : { type: "text_delta", text: turn.text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } },
    { type: "message_stop" },
  ];
  return new Response(rows.map(row => "event: " + row.type + "\ndata: " + JSON.stringify(row) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
  });
}

async function createFixture(mode: "enabled" | "closed" | "stop" | "empty-policy" | "stale-role") {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-pi-subagents-native-"));
  const workspace = path.join(dir, "worktree");
  await mkdir(workspace);
  await writeFile(path.join(workspace, "fixture.txt"), readText);
  const thread = {
    id: "pi-" + randomUUID(), title: "π isolated project", prompt: "", workspacePath: workspace,
    status: "idle", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), message: "", coreKind: "pi",
  } satisfies ThreadSummary;
  const store = await createConversationStore(path.join(dir, "conversation.sqlite"));
  store.saveThread(thread);
  const lifecycle = new AgentLifecycleService(store);
  const traffic: Traffic[] = [];
  const events: AgentEvent[] = [];
  const routeClaims: string[] = [];
  let parentCalls = 0;
  let enabled = mode !== "closed";
  let continuation = false;
  let stoppedStream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let resolveChildStarted!: () => void;
  let resolveChildDisconnected!: () => void;
  const childStarted = new Promise<void>(resolve => { resolveChildStarted = resolve; });
  const childDisconnected = new Promise<void>(resolve => { resolveChildDisconnected = resolve; });
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/count_tokens")) return Response.json({ input_tokens: 10 });
    if (pathname !== "/v1/messages") return Response.json({ error: { message: "unexpected fixture path" } }, { status: 404 });
    const body = await request.json() as { model: string; tools?: Array<{ name: string }>; messages?: unknown[] };
    const isChild = body.model === childModel;
    const message = JSON.stringify(body.messages);
    traffic.push({ at: isChild ? "child" : "main", model: body.model, tools: (body.tools ?? []).map(x => x.name),
      message, path: pathname, key: request.headers.get("x-api-key") });
    if (isChild) {
      if (mode === "stop") {
        request.signal.addEventListener("abort", resolveChildDisconnected, { once: true });
        resolveChildStarted();
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) { stoppedStream = controller; controller.enqueue(new TextEncoder().encode(": pending\n\n")); },
          cancel() { resolveChildDisconnected(); },
        }), { headers: { "content-type": "text/event-stream" } });
      }
      if (mode === "empty-policy") return stream(body.model, { text: "NO_TOOLS_NEEDED" });
      const mission = message.includes("second-mission") ? "second" : "first";
      if (!message.includes(readText)) return stream(body.model, { use: "read", id: "file-" + mission, input: { path: "fixture.txt" } });
      return stream(body.model, { text: "CHILD_" + mission + "_OK" });
    }
    const call = ++parentCalls;
    if (!enabled) return stream(body.model, { text: "ORDINARY_OK" });
    if (call <= (mode === "enabled" ? 2 : 1)) return stream(body.model, {
      use: "Agent", id: "delegate-" + call, input: { agent: childKey, task: call === 1 ? "first-mission" : "second-mission" },
    });
    return stream(body.model, { text: "PARENT_OK" });
  } });

  const origin = "http://127.0.0.1:" + upstream.port;
  const provider: ProviderConfigSecret = {
    id: "fixture-provider", name: "Fixture", baseUrl: origin, requestPath: "", version: "v1",
    tokenCountMode: "local", defaultModel: mainModel, apiCompat: "anthropic", authMethod: "api_key",
    apiKey: "loopback-only-test-key", enabled: true, hasApiKey: true, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
  };
  const candidates: CandidateModelView[] = [[candidateIds.main, mainModel], [candidateIds.child, childModel]].map(
    ([id, modelId], sortOrder) => ({ id: id!, modelId: modelId!, providerId: provider.id, endpointId: "single-fixture-endpoint",
      baseUrl: origin, requestPath: "", version: "v1", apiCompat: "anthropic", capabilities: ["chat"], sortOrder,
      createdAt: thread.createdAt, updatedAt: thread.updatedAt }),
  );
  const candidateStore = {
    getCandidateModel: (id: string) => candidates.find(candidate => candidate.id === id),
    getProviderWithSecret: (id: string) => id === provider.id ? provider : undefined,
  };
  configureEcoGatewayLifecycle({
    ecoDataDir: dir, gatewayPort: 0,
    listProviders: () => [{ ...provider, modelIds: [mainModel, childModel] }],
    resolveCandidateModel: id => resolveCandidateModelRequestRoute(candidateStore, id),
    countInputTokens: async () => 16,
  });
  const toRoute = (role: "main" | typeof childKey, modelId: string, candidateModelId: string): RuntimeRoute => ({
    role, modelId, candidateModelId, provider, apiCompat: "anthropic", manualSpec: { contextTokens: 32_000, maxOutputTokens: 1024 },
  });
  const currentRoutes = () => [toRoute("main", mainModel, candidateIds.main),
    ...(enabled ? [toRoute(childKey, childModel, candidateIds.child)] : [])];
  const template = runtimeTemplateForMoriSubagentRole({
    id: "mori.role.12345678-1234-4123-8123-123456789abc", name: "Coder", description: "Inspect fixture",
    instructions: "Read the provided fixture file. Do not write files.", updatedAt: thread.createdAt,
  });
  const modelRef = { providerId: provider.id, modelId: mainModel, candidateModelId: candidateIds.main, apiCompat: "anthropic" as const };
  const registry = {
    templates: [template],
    orchestration: { strategy: { kind: "autonomous" },
      mainAgent: { agentKey: "main", templateId: "main", tools: { allowed: [], disallowed: [],
          ...(mode === "empty-policy" ? {
            filesystem: { read: "none", write: "none" }, bash: { enabled: false }, network: { webSearch: false, webFetch: false },
          } : {}),
        },
        skills: [], mcpServers: [], enabled: true, modelRef },
      agents: [{ agentKey: childKey, templateId: template.id, tools: template.defaultTools,
        skills: [], mcpServers: [], enabled: mode !== "closed",
        modelRef: { ...modelRef, modelId: childModel, candidateModelId: candidateIds.child } }],
    },
  } satisfies EcoAgentRuntimeConfig;
  let gateClosed = false;
  const createGate = (): ProjectSubagentTurnGate => {
    const realGate = createPiProjectSubagentTurnGate({
      keys: enabled ? [childKey] : [],
      freshInteractiveExecution: true,
      stillValid: () => mode !== "stale-role",
    });
    return {
      authorizedRoleIds: realGate.authorizedRoleIds,
      claim(role) { routeClaims.push(role); return realGate.claim(role); },
      close() { gateClosed = true; realGate.close(); },
    };
  };
  let controller: AbortController | undefined;
  let outcome: RequestAttemptResult | undefined;
  let failed: string | undefined;
  const worktreePlan = { workspacePath: workspace, worktreePath: workspace, branchName: "fixture" };
  const deps: PiRuntimeOrchestrationDeps = {
    ecoDataDir: dir,
    requireThreadCore: () => {},
    resolveSessionMode: () => "agent",
    startActiveRun: (_id, input) => { controller = input.controller; },
    createSessionPlan: () => worktreePlan,
    resolveThreadWorktree: async () => ({ cwd: workspace, worktreePlan }),
    runThreadRequestOnce: async (threadId, phase, signal, runOnce) => runThreadRequestWithLifecycle({
      threadId, phase, signal, runOnce, lifecycle, settlements: { queueInterruptedStreamSettlement: () => {} },
    }),
    resolveRuntimeConfigForThreadId: () => ({ ok: true, routes: currentRoutes() }),
    recordRouteFingerprint: () => {},
    startRuntimeProxy: (active, _attachments, context) =>
      startGatewayRouteBinding(active.map(route => runtimeRouteToProxyRoute(route, {
        contextTokens: 32_000, contextTokensResolved: true, globalMaxOutputTokens: 1024,
      })), { threadId: context.threadId, runAttemptId: context.runAttemptId }),
    resolvePromptImagesForMainContext: async ({ prompt }) => prompt,
    getGlobalContextWindowLimit: () => 32_000,
    consumeEvents: async ({ events: source, signal }) => {
      for await (const event of source) events.push(event);
      if (signal.aborted) return { ok: false, aborted: true, reason: "fixture stopped" };
      const terminal = events.filter(e => e.type === "run.terminal").at(-1)?.payload as { status?: string } | undefined;
      return terminal?.status === "completed"
        ? { ok: true } : { ok: false, reason: JSON.stringify(terminal ?? "missing terminal") };
    },
    applyRunDecision: result => { outcome = result.decision; },
    finalizeCleanup: async () => {},
    markInterrupted: (_thread, reason) => { failed = reason; },
    updateThread: () => {},
    captureSession: (threadId, externalSessionId, cwd, metadata) =>
      store.saveThreadCoreSession({ threadId, externalSessionId, cwd, coreKind: "pi", ...(metadata ? { metadata } : {}) }),
    getThreadCoreSession: id => store.getThreadCoreSession(id),
    errorMessage: error => error instanceof Error ? error.message : String(error),
    conversationStore: store,
    lifecycle,
    getToolPermissionHandler: () => async () => ({ behavior: "allow" }),
    getBashReviewMode: () => "allow_all",
    getIntegratedWebSearchRuntime: () => ({
      settings: { enabled: false, provider: "brave", hasApiKey: false, approvalMode: "always_ask" },
    }),
  };
  return {
    workspace, traffic, events, routeClaims, childStarted, childDisconnected,
    run: () => {
      gateClosed = false;
      return startPiThreadRun({
        workspace: { path: workspace, name: "fixture", isGitRepository: false, dirtyFileCount: 0 },
        thread, runtimeConfig: { routes: currentRoutes() }, prompt: continuation ? "NEXT_ORDINARY_WITHOUT_ROLE" : rootText,
        continuation,
        agentRegistry: { ...registry, orchestration: { ...registry.orchestration,
          agents: registry.orchestration.agents.map(role => ({ ...role, enabled })) } },
        projectSubagentTurnGate: createGate(),
      }, deps);
    },
    disableForNextTurn: () => { enabled = false; continuation = true; },
    session: () => store.getThreadCoreSession(thread.id),
    abort: () => controller?.abort(),
    result: () => ({ outcome, failed, gateClosed }),
    children: () => store.listAgentInstances(thread.id).filter(row => row.kind === "subagent"),
    close: async () => {
      try { stoppedStream?.close(); } catch { /* network abort can already have closed the stream */ }
      await disposePiThreadSession(thread.id);
      await resetGlobalEcoGatewayForTests();
      upstream.stop(true);
      await rm(dir, { recursive: true, force: true });
    },
  };
}

native("real π SDK delegates enabled roles without @, twice serially, on exact same-endpoint child candidate", async () => {
  const fixture = await createFixture("enabled");
  try {
    await fixture.run();
    const details = () => JSON.stringify({ result: fixture.result(), events: fixture.events.map(e => ({ type: e.type, role: e.role })),
      requests: fixture.traffic.map(req => ({ at: req.at, tools: req.tools })) });
    expect(fixture.result()).toEqual({ outcome: { ok: true }, failed: undefined, gateClosed: true });
    expect(fixture.traffic.map(req => req.at)).toEqual(["main", "child", "child", "main", "child", "child", "main"]);
    expect(fixture.routeClaims).toEqual([childKey, childKey]);
    const children = fixture.traffic.filter(req => req.at === "child");
    for (const request of children) {
      expect(request.model).toBe(childModel);
      expect(request.path).toBe("/v1/messages");
      expect(request.key).toBe("loopback-only-test-key");
      expect(request.tools.map(name => name.toLowerCase())).toEqual(["read"]);
      expect(request.message).not.toContain(rootText);
    }
    expect(children.slice(0, 2).every(req => req.message.includes("first-mission") && !req.message.includes("second-mission"))).toBeTrue();
    expect(children.slice(2).every(req => req.message.includes("second-mission") && !req.message.includes("first-mission"))).toBeTrue();
    expect(fixture.traffic.at(-1)?.message).toContain("CHILD_second_OK");
    const lifecycle = fixture.events.filter(event => ["agent.started", "agent.completed"].includes(event.type) && event.role === childKey);
    expect(lifecycle.map(event => event.type), details()).toEqual(["agent.started", "agent.completed", "agent.started", "agent.completed"]);
    expect(new Set(lifecycle.map(event => event.agentId)).size).toBe(2);
    const records = fixture.children();
    expect(records.map(record => record.agentId).sort()).toEqual([...new Set(lifecycle.map(event => event.agentId))].sort());
    expect(records.map(record => record.parentToolUseId).sort()).toEqual(["delegate-1", "delegate-2"]);
    expect(records.every(record => record.runAttemptId && record.parentAgentId && record.status === "stopped")).toBeTrue();
    expect(new Set(records.map(record => record.runAttemptId)).size).toBe(1);
    expect(await readFile(path.join(fixture.workspace, "fixture.txt"), "utf8")).toBe(readText);
  } finally { await fixture.close(); }
}, 15_000);

native("real π SDK all-off does not expose Agent or contact a child model", async () => {
  const fixture = await createFixture("closed");
  try {
    await fixture.run();
    expect(fixture.result()).toEqual({ outcome: { ok: true }, failed: undefined, gateClosed: true });
    expect(fixture.traffic.map(request => request.model)).toEqual([mainModel]);
    expect(fixture.traffic[0]?.tools.some(name => name.toLowerCase() === "agent")).toBeFalse();
    expect(fixture.routeClaims).toHaveLength(0);
  } finally { await fixture.close(); }
}, 12_000);

native("real π SDK stop during child streaming never publishes a completed child", async () => {
  const fixture = await createFixture("stop");
  try {
    const running = fixture.run();
    await Promise.race([fixture.childStarted, Bun.sleep(5000).then(() => { throw Error(JSON.stringify(fixture.result())); })]);
    fixture.abort();
    await Promise.race([running, Bun.sleep(5000).then(() => { throw Error("π does not settle after host stop"); })]);
    expect(fixture.result().outcome).toMatchObject({ ok: false, aborted: true });
    expect(fixture.events.some(event => event.type === "agent.completed" && event.role === childKey)).toBeFalse();
    expect(fixture.traffic.filter(request => request.at === "child")).toHaveLength(1);
    expect(fixture.children().map(record => ({ status: record.status, call: record.parentToolUseId })))
      .toEqual([{ status: "abandoned", call: "delegate-1" }]);
    expect(await Promise.race([fixture.childDisconnected.then(() => true), Bun.sleep(1000).then(() => false)])).toBeTrue();
  } finally { await fixture.close(); }
}, 15_000);

native("real π SDK does not reinstate tools when the parent/child policy intersection is empty", async () => {
  const fixture = await createFixture("empty-policy");
  try {
    await fixture.run();
    expect(fixture.result()).toEqual({ outcome: { ok: true }, failed: undefined, gateClosed: true });
    const children = fixture.traffic.filter(request => request.at === "child");
    expect(children).toHaveLength(1);
    expect(children[0]?.tools).toEqual([]);
    expect(fixture.traffic.at(-1)?.message).toContain("NO_TOOLS_NEEDED");
  } finally { await fixture.close(); }
}, 12_000);

native("real π SDK explicit runtime denial cannot start a stale route or use a default model", async () => {
  const fixture = await createFixture("stale-role");
  try {
    await fixture.run();
    expect(fixture.result()).toEqual({ outcome: { ok: true }, failed: undefined, gateClosed: true });
    expect(fixture.traffic.map(request => request.model)).toEqual([mainModel, mainModel]);
    expect(fixture.traffic.at(-1)?.message).toContain("模型或会话配置已改变");
    expect(fixture.routeClaims).toEqual([childKey]);
    expect(fixture.children()).toHaveLength(0);
  } finally { await fixture.close(); }
}, 12_000);

native("closing the saved roster preserves the same π session and its history on the next ordinary turn", async () => {
  const fixture = await createFixture("enabled");
  try {
    await fixture.run();
    expect(fixture.result().outcome).toEqual({ ok: true });
    const session = fixture.session();
    expect(session?.externalSessionId).toBeTruthy();
    expect(typeof session?.metadata?.sessionFile).toBe("string");
    const firstRequests = fixture.traffic.length;
    fixture.disableForNextTurn();
    await fixture.run();
    expect(fixture.result()).toEqual({ outcome: { ok: true }, failed: undefined, gateClosed: true });
    expect(fixture.session()?.externalSessionId).toBe(session?.externalSessionId);
    expect(fixture.session()?.metadata?.sessionFile).toBe(session?.metadata?.sessionFile);
    const subsequent = fixture.traffic.slice(firstRequests);
    expect(subsequent.map(request => request.model)).toEqual([mainModel]);
    expect(subsequent[0]?.tools.some(name => name.toLowerCase() === "agent")).toBeFalse();
    expect(subsequent[0]?.message).toContain(rootText);
    expect(subsequent[0]?.message).toContain("CHILD_second_OK");
    expect(subsequent[0]?.message).toContain("NEXT_ORDINARY_WITHOUT_ROLE");
    expect(fixture.children()).toHaveLength(2);
  } finally { await fixture.close(); }
}, 15_000);
