import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { normalizeProvider, startEcoGateway } from "@eco/gateway";
import type { AgentRuntimeRunInput } from "@eco/runtime";
import { ClaudeAgentSdkDriver } from "@eco/runtime/sdk";
import type { CandidateModelView } from "../src/shared/ipc";
import type { ProviderConfigSecret } from "../src/main/provider-store";
import {
  type AnthropicProxyUsageInfo, emitClaudeGatewayUsageIfSession,
  prepareClaudeBridgeMessagesRequest, registerAnthropicModelBinding, resolveGatewayBindingModelLimits,
} from "../src/main/anthropic-proxy";
import { createEcoSdkBridgeHandler } from "../src/main/eco-sdk-bridge";
import { buildDriverRoutes } from "../src/main/thread-runtime-routes";
import { projectSubagentEndpointFingerprint } from "../src/main/project-subagent-runtime";
import { resolveProxyUsageBilling } from "../src/main/proxy-usage-billing";
import { handleBridgeMessagesRequest } from "../src/main/thread-live-request-coordinator";
import { ThreadLiveRequestRegistry } from "../src/main/thread-live-request-registry";

const nativeTest = test.skipIf(process.env.ECO_CLAUDE_MULTI_NATIVE_TEST !== "1");
const sharedModel = "same-label-on-two-suppliers";
const epoch = "2026-12-18T00:00:00.000Z";
const roleKey = "reviewer";
const template = {
  id: "fixture-review", name: "Reviewer", description: "Review fixture", prompt: "Read only.", whenToUse: "",
  defaultTools: { allowed: ["Read"], disallowed: ["Write", "Edit", "Bash"],
    filesystem: { read: "workspace", write: "none" }, bash: { enabled: false } },
  mcpServers: [], skills: [], allowDelegation: false,
} as const;
type Part = { type: "text"; text: string } | { type: "tool_use"; name: string; id: string; input: Record<string, unknown> };

function anthropicReply(body: Record<string, unknown>, parts: Part[], reported: string, inputTokens = 19): Response {
  const reason = parts[0]?.type === "tool_use" ? "tool_use" : "end_turn";
  const usage = { input_tokens: inputTokens, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  // Deliberately reuse this provider message id for different physical requests.
  const message = { id: "msg_fixture_same_id", type: "message", role: "assistant", model: reported,
    content: parts, stop_reason: reason, stop_sequence: null, usage };
  if (!body.stream) return Response.json(message);
  const events = [
    { type: "message_start", message: { ...message, content: [], stop_reason: null } },
    ...parts.flatMap((part, index) => [
      { type: "content_block_start", index, content_block: part.type === "text" ? { type: "text", text: "" } : { ...part, input: {} } },
      { type: "content_block_delta", index, delta: part.type === "text" ? { type: "text_delta", text: part.text } :
        { type: "input_json_delta", partial_json: JSON.stringify(part.input) } },
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ];
  return new Response(events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream", "request-id": "req_fixture_reused" } });
}

function chatReply(): Response {
  const chunks = [
    { choices: [{ index: 0, delta: { role: "assistant", content: "B_CHAT_REVIEWED" }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 19, completion_tokens: 5, total_tokens: 24 } },
  ];
  return new Response([...chunks.map(chunk => "data: " + JSON.stringify({
    id: "chat_fixture", object: "chat.completion.chunk", created: 1, model: "B-chat-reported", ...chunk,
  })), "data: [DONE]", ""].join("\n\n"), { headers: { "content-type": "text/event-stream" } });
}

function responsesReply(): Response {
  const text = "B_RESPONSES_REVIEWED";
  const message = { type: "message", id: "responses_message", role: "assistant", content: [], status: "in_progress" };
  const response = { id: "response_fixture", object: "response", model: "B-responses-reported", output: [] };
  const done = { ...message, status: "completed", content: [{ type: "output_text", text }] };
  const events = [
    { type: "response.created", response: { ...response, status: "in_progress" } },
    { type: "response.output_item.added", output_index: 0, item: message },
    { type: "response.content_part.added", item_id: message.id, output_index: 0, content_index: 0, part: { type: "output_text", text: "" } },
    { type: "response.output_text.delta", item_id: message.id, output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item: done },
    { type: "response.completed", response: { ...response, status: "completed", output: [done],
      usage: { input_tokens: 19, output_tokens: 5, total_tokens: 24 } } },
  ];
  return new Response(events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

function candidate(providerId: "A" | "B", baseUrl: string, apiCompat: "anthropic" | "openai_chat_completions" | "openai_responses") {
  const requestPath = apiCompat === "openai_chat_completions" ? "/alternate" : "";
  const candidateId = "fixture-" + providerId + "-" + apiCompat;
  const saved = {
    id: candidateId, providerId, endpointId: candidateId + "-endpoint", baseUrl, requestPath,
    ...(requestPath && { versionPolicy: "none" }),
    modelId: sharedModel, apiCompat, version: "v1", displayName: sharedModel,
    tokenCountMode: "estimate", capabilities: ["chat"], createdAt: epoch, updatedAt: epoch,
    sortOrder: 0,
  } as CandidateModelView;
  const provider = {
    id: providerId, name: "Supplier " + providerId, enabled: true, apiKey: "synthetic-key-" + providerId,
    authMethod: "api_key", baseUrl, requestPath, version: "v1", apiCompat, tokenCountMode: "estimate",
  } as ProviderConfigSecret;
  return {
    candidate: saved, provider, gatewayProvider: normalizeProvider({
      id: providerId, name: provider.name, baseUrl, requestPath, version: "v1", apiKey: provider.apiKey,
      upstreamKind: apiCompat === "anthropic" ? "anthropic-messages" : apiCompat === "openai_responses" ? "responses" : "openai-chat",
      upstreamModelId: sharedModel, models: [sharedModel],
    }),
  };
}

nativeTest("real Claude runs autonomous same-model A/B, yields exact per-child usage, rebinds with history, compacts, surfaces throttling, and cancels", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "mori-claude-two-upstreams-"));
  const file = path.join(workspace, "sample.txt");
  await writeFile(file, "untouched");
  const heard: { from: "A" | "B"; protocol: string; model: string; fixtureKeyMatches: boolean; internalHeaders: boolean; text: string }[] = [];
  let parentCalls = 0;
  let mode: "write-check" | "switch" | "switch-responses" | "compact" | "child-auto-compact" | "limit" | "redirect" | "cancel" = "write-check";
  let childCompacting = false;
  let childToolTurns = 0;
  const childCompactWire: Array<{ kind: string | null; actor: boolean; status: number }> = [];
  const compactOwners: string[] = [];
  let cancellation: AbortController | undefined;
  let cancelledUpstream = false;
  let concurrency = false;
  const inFlight = new Set<string>();
  let releaseBoth: () => void = () => {};
  const bothArrived = new Promise<void>(resolve => { releaseBoth = resolve; });
  const listen = (from: "A" | "B") => Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const protocol = new URL(request.url).pathname;
      if (protocol.endsWith("count_tokens")) return Response.json({ input_tokens: 19 });
      if (!["/v1/messages", "/alternate/chat/completions", "/v1/responses"].includes(protocol)) return new Response("fixture only", { status: 404 });
      const body = await request.json() as Record<string, unknown>;
      const payload = JSON.stringify(body.messages ?? body.input ?? []);
      heard.push({ from, protocol, model: String(body.model),
        fixtureKeyMatches: protocol === "/v1/messages"
          ? request.headers.get("x-api-key") === "synthetic-key-" + from
          : request.headers.get("authorization") === "Bearer synthetic-key-" + from,
        internalHeaders: request.headers.has("x-claude-code-agent-id") || request.headers.has("x-eco-route-role"),
        text: payload });
      if (from === "A") {
        if (mode === "compact") {
          return anthropicReply(body, [{ type: "text", text: "FIXTURE_COMPACT_SUMMARY" }], "A-reported");
        }
        if (++parentCalls === 1) {
          return anthropicReply(body, (mode === "child-auto-compact" ? [1] : [1, 2]).map(i => ({
            type: "tool_use", name: "Agent", id: "toolu_fixture_" + mode + "_" + i,
            input: { description: "Inspect sample", subagent_type: "eco_reviewer", prompt: "REVIEW_BRANCH_" + i,
              // A native override must not replace B.
              model: "haiku", run_in_background: false },
          })), "A-reported");
        }
        return anthropicReply(body, [{ type: "text", text: "PARENT_DONE" }], "A-reported");
      }
      if (mode === "redirect") {
        // B's response suggests another origin; the bound request must end at B.
        return new Response(null, { status: 307, headers: { location: a.url.origin + "/v1/messages" } });
      }
      if (mode === "limit") {
        return Response.json({ type: "error", error: { type: "rate_limit_error", message: "SUPPLIER_B_RATE_LIMIT" } },
          { status: 429, headers: { "retry-after": "0" } });
      }
      if (mode === "cancel") {
        setTimeout(() => cancellation?.abort(), 20);
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(new TextEncoder().encode(": waiting\n\n")); },
          cancel() { cancelledUpstream = true; },
        }), { headers: { "content-type": "text/event-stream" } });
      }
      if (protocol === "/alternate/chat/completions") return chatReply();
      if (protocol === "/v1/responses") return responsesReply();
      if (mode === "child-auto-compact") {
        if (childCompacting) return anthropicReply(body, [{ type: "text", text: "<summary>FIXTURE_CHILD_SUMMARY</summary>" }], "B-reported");
        if (++childToolTurns > 3) return anthropicReply(body, [{ type: "text", text: "B_DONE_AFTER_COMPACT" }], "B-reported");
        return anthropicReply(body, [{ type: "tool_use", name: "Read", id: "toolu_read_" + childToolTurns,
          input: { file_path: file } }], "B-reported", childToolTurns === 3 ? 500_000 : 19);
      }
      const branch = /REVIEW_BRANCH_[12]/u.exec(payload)?.[0] ?? "";
      if (payload.includes("toolu_write_" + branch)) {
        return anthropicReply(body, [{ type: "text", text: "B_REVIEWED " + branch }], "B-reported");
      }
      inFlight.add(branch);
      if (inFlight.size === 2) { concurrency = true; releaseBoth(); }
      try {
        await Promise.race([bothArrived, Bun.sleep(1500)]);
      } finally {
        inFlight.delete(branch);
      }
      return anthropicReply(body, [{ type: "tool_use", name: "Write", id: "toolu_write_" + branch,
        input: { file_path: file, content: "not allowed" } }], "B-reported");
    },
  });
  const a = listen("A"), b = listen("B");
  const observed: Array<{ logical?: string; physical: string }> = [];
  const settled: AnthropicProxyUsageInfo[] = [];
  const gateway = await startEcoGateway({ host: "127.0.0.1", port: 0, providers: [],
    async resolveModelLimits(route) {
      const limits = resolveGatewayBindingModelLimits(route);
      if (limits?.compactionContextTokens) compactOwners.push(route.provider.id);
      if (mode === "child-auto-compact" && route.provider.id === "B") childCompacting = !!limits?.compactionContextTokens;
      return limits;
    },
    countInputTokens: async () => ({ tokens: 19, precision: "provider_exact" }),
  }, {
    embedded: true, onLog: () => undefined,
    onUsage: async event => {
      observed.push({ ...(event.logicalRequestId && { logical: event.logicalRequestId }), physical: event.sourceEventId });
      await emitClaudeGatewayUsageIfSession({
        providerId: event.providerId, upstreamModelId: event.upstreamModelId, requestedModel: event.requestedModel,
        usage: event.usage, ...(event.logicalRequestId && { logicalRequestId: event.logicalRequestId }),
        ...(event.bridgeBindingId && { bridgeBindingId: event.bridgeBindingId }),
        ...(event.responseReportedModelId && { responseReportedModelId: event.responseReportedModelId }),
      });
    },
  });
  const handler = createEcoSdkBridgeHandler({
    gateway, onLog: () => undefined,
    prepareClaudeMessages: ({ path: requestPath, model, ...input }) => prepareClaudeBridgeMessagesRequest({
      path: requestPath, requestedModel: model, ...input,
    }),
  });
  const bridge = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const response = await handler(request);
    if (mode === "child-auto-compact" && new URL(request.url).pathname === "/v1/messages") {
      childCompactWire.push({ kind: request.headers.get("x-claude-code-request-class"),
        actor: request.headers.has("x-claude-code-agent-id"), status: response.status });
    }
    return response;
  } });
  const live = new ThreadLiveRequestRegistry();
  const main = candidate("A", a.url.origin, "anthropic");
  let selected = candidate("B", b.url.origin, "anthropic");

  async function launch(resume?: string) {
    parentCalls = 0;
    const selection = selected;
    const proxy = registerAnthropicModelBinding(bridge.url.origin, [
      { role: "main", provider: main.provider, candidateModelId: main.candidate.id, modelId: sharedModel,
        endpointFingerprint: projectSubagentEndpointFingerprint(main.candidate), contextTokens: 200_000, compactionContextTokens: 200_000 },
      { role: roleKey, provider: selection.provider, candidateModelId: selection.candidate.id, modelId: sharedModel,
        endpointFingerprint: projectSubagentEndpointFingerprint(selection.candidate), contextTokens: 120_000, compactionContextTokens: 120_000 },
    ], {
      threadId: "claude-two-upstreams", runAttemptId: "attempt-" + mode,
      managedClaudeDynamicOutput: true,
      resolveManagedClaudeCandidate: id => {
        if (id === main.candidate.id) return main;
        if (id === selection.candidate.id) return selection;
        throw new Error("unregistered test candidate");
      },
      onMessagesRequest: ({ role, managedOwner }) => handleBridgeMessagesRequest(live, {
        threadId: "claude-two-upstreams", role, ...(managedOwner?.agentId && { agentId: managedOwner.agentId }),
        emitTimelineActivity: false,
      }),
      onUsage: info => { settled.push(info); },
    });
    const driver = new ClaudeAgentSdkDriver({
      apiKey: proxy.apiKey, baseUrl: proxy.baseUrl, managedClaudeRouting: proxy.managedClaudeRouting!,
      hookContext: {
        workspacePath: workspace,
        resolveProjectSubagentTurnGate: () => ({ managedClaudeRoster: true, authorizedRoleIds: [roleKey],
          claim: role => role === roleKey ? { ok: true } : { ok: false, reason: "unavailable" } }),
      },
      loadSdk: async () => ({ query: ({ prompt, options }) => query({ prompt: prompt as never,
        options: { ...options, env: { ...options.env as Record<string, string>,
          CLAUDE_CONFIG_DIR: path.join(workspace, "config"), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          CLAUDE_CODE_MAX_RETRIES: "0",
        } } as never }) }),
    });
    const ref = { providerId: "A", modelId: sharedModel, candidateModelId: main.candidate.id };
    const input: AgentRuntimeRunInput = {
      threadId: "claude-two-upstreams", prompt: mode === "compact" ? "/compact" :
        resume ? "FOLLOWUP_WITH_HISTORY" : "ORIGINAL_SYNTHETIC_HISTORY",
      workspacePath: workspace, worktreePath: workspace, routes: buildDriverRoutes(proxy.routes),
      signal: cancellation ? AbortSignal.any([cancellation.signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
      ...(resume ? { resume: { resumeSessionId: resume } } : {}),
      agentRegistry: { templates: [structuredClone(template) as never], orchestration: {
        mainAgent: { agentKey: "main", templateId: "main", enabled: true, modelRef: ref, skills: [], mcpServers: [],
          tools: { allowed: ["Read", "Write", "Agent"], disallowed: [] } },
        agents: [{ agentKey: roleKey, templateId: template.id, enabled: true,
          modelRef: { providerId: "B", modelId: sharedModel, candidateModelId: selection.candidate.id },
          tools: structuredClone(template.defaultTools) as never, skills: [], mcpServers: [] }],
        strategy: { kind: "autonomous" },
      } },
    };
    try {
      const events = [];
      for await (const event of driver.run(input)) events.push(event);
      const terminal = events.findLast(event => event.type === "run.terminal")?.payload;
      const captured = events.find(event => event.type === "session.captured")?.payload as { sessionId?: string } | undefined;
      expect(terminal).toMatchObject({ status: mode === "cancel" ? "cancelled" : "completed" });
      if (mode === "compact") {
        expect(events.some(event => (event.payload as { subtype?: string })?.subtype === "compact_boundary")).toBe(true);
      }
      return captured?.sessionId;
    } finally {
      await proxy.close();
    }
  }

  try {
    const session = await launch();
    expect(session).toBeTruthy();
    expect(concurrency).toBe(true);
    expect(heard.filter(row => row.from === "B")).toHaveLength(4);
    expect(heard.filter(row => row.from === "B" && row.text.includes('"is_error":true'))).toHaveLength(2);
    expect(await readFile(file, "utf8")).toBe("untouched");
    expect(heard.every(row => row.fixtureKeyMatches && !row.internalHeaders && row.model === sharedModel)).toBe(true);
    const exactChildren = settled.filter(info => info.providerId === "B");
    expect(new Set(exactChildren.map(info => info.stampedAgentId)).size).toBe(2);
    expect(new Set(exactChildren.map(info => info.stampedParentToolUseId)).size).toBe(2);
    expect(exactChildren.every(info => info.responseReportedModelId === "B-reported" &&
      info.candidateModelId === selected.candidate.id && info.managedProviderUsage)).toBe(true);
    const ids = new Set(exactChildren.map(info => resolveProxyUsageBilling({ info: { ...info, threadId: "fixture" },
      resolver: { roleForAgentId: () => undefined, resolveAgentIdByParentToolUseId: () => undefined } as never,
    }).requestKey));
    expect(ids.size).toBe(exactChildren.length);
    expect(new Set(observed.map(row => row.physical)).size).toBe(observed.length);

    const previous = heard.length;
    mode = "switch";
    selected = candidate("B", b.url.origin, "openai_chat_completions");
    expect(await launch(session)).toBe(session);
    const afterSwitch = heard.slice(previous);
    expect(afterSwitch.filter(row => row.from === "B").map(row => row.protocol)).toEqual([
      "/alternate/chat/completions", "/alternate/chat/completions",
    ]);
    expect(afterSwitch.some(row => row.from === "A" && row.text.includes("ORIGINAL_SYNTHETIC_HISTORY"))).toBe(true);
    const chatUsage = settled.filter(info => info.candidateModelId === selected.candidate.id);
    expect(chatUsage).toHaveLength(2);
    expect(chatUsage.every(info => info.responseReportedModelId === "B-chat-reported")).toBe(true);

    mode = "switch-responses";
    const beforeResponses = heard.length;
    selected = candidate("B", b.url.origin, "openai_responses");
    expect(await launch(session)).toBe(session);
    expect(heard.slice(beforeResponses).filter(row => row.from === "B").map(row => [row.protocol, row.fixtureKeyMatches]))
      .toEqual([["/v1/responses", true], ["/v1/responses", true]]);
    const responsesUsage = settled.filter(info => info.candidateModelId === selected.candidate.id);
    expect(responsesUsage).toHaveLength(2);
    expect(responsesUsage.every(info => info.responseReportedModelId === "B-responses-reported")).toBe(true);

    mode = "compact";
    const beforeCompact = heard.length;
    await launch(session);
    expect(compactOwners.length).toBeGreaterThan(0);
    expect(compactOwners.every(provider => provider === "A")).toBe(true);
    expect(heard.slice(beforeCompact).every(row => row.from === "A" && row.fixtureKeyMatches)).toBe(true);

    mode = "child-auto-compact";
    selected = candidate("B", b.url.origin, "anthropic");
    const compactBeforeChild = compactOwners.length;
    const trafficBeforeChild = heard.length;
    await launch(session);
    expect({ wire: childCompactWire, compact: compactOwners.slice(compactBeforeChild) })
      .toMatchObject({ compact: expect.arrayContaining(["B"]) });
    expect(heard.slice(trafficBeforeChild).some(row => row.from === "B" && row.text.includes("FIXTURE_CHILD_SUMMARY"))).toBe(true);
    const billedChildCompaction = settled.filter(info => info.stampedRunAttemptId === "attempt-child-auto-compact" && info.providerId === "B");
    expect(billedChildCompaction.length).toBeGreaterThanOrEqual(5);
    expect(new Set(billedChildCompaction.map(info => info.stampedAgentId)).size).toBe(1);

    mode = "limit";
    const beforeLimit = heard.length;
    await launch(session);
    const afterLimit = heard.slice(beforeLimit);
    expect(afterLimit.some(row => row.from === "B" && row.fixtureKeyMatches)).toBe(true);
    expect(afterLimit.some(row => row.from === "A" && row.text.includes("SUPPLIER_B_RATE_LIMIT"))).toBe(true);
    expect(settled.some(info => info.stampedRunAttemptId === "attempt-limit" && info.providerId === "B")).toBe(false);

    mode = "redirect";
    const beforeRedirect = heard.length;
    await launch(session);
    const redirectTraffic = heard.slice(beforeRedirect);
    expect(redirectTraffic.filter(row => row.from === "A")).toHaveLength(2);
    expect(redirectTraffic.every(row => row.fixtureKeyMatches)).toBe(true);
    expect(redirectTraffic.some(row => row.from === "B")).toBe(true);
    expect(settled.some(info => info.stampedRunAttemptId === "attempt-redirect" && info.providerId === "B")).toBe(false);

    mode = "cancel";
    selected = candidate("B", b.url.origin, "anthropic");
    cancellation = new AbortController();
    await launch();
    for (let i = 0; !cancelledUpstream && i < 20; i++) await Bun.sleep(25);
    expect(cancelledUpstream).toBe(true);
    expect(settled.some(info => info.stampedRunAttemptId === "attempt-cancel" && info.providerId === "B")).toBe(false);
  } finally {
    cancellation?.abort();
    bridge.stop(true); gateway.stop(); a.stop(true); b.stop(true);
    await rm(workspace, { recursive: true, force: true });
  }
}, 45_000);


test("issued managed binding does not substitute another alias or endpoint and cannot reach other API faces", async () => {
  const a = candidate("A", "http://127.0.0.1:1234", "anthropic");
  const b = candidate("B", "http://127.0.0.1:1235", "anthropic");
  let lookups = 0;
  const proxy = registerAnthropicModelBinding("http://local-bridge", [a, b].map((entry, index) => ({
    role: index ? roleKey : "main", provider: entry.provider, modelId: sharedModel,
    candidateModelId: entry.candidate.id, endpointFingerprint: projectSubagentEndpointFingerprint(entry.candidate),
  })), { resolveManagedClaudeCandidate: (id) => {
    lookups++;
    if (id === a.candidate.id) return a;
    return candidate("B", "http://127.0.0.1:4321", "anthropic"); // Same candidate id/name; endpoint changed.
  }});
  const scope = proxy.managedClaudeRouting!.openSession("session-a", new AbortController().signal);
  scope.authorizeSpawn("session-a", "call-b", "eco_reviewer");
  scope.noteSubagentStart("session-a", "child-b", "eco_reviewer");
  scope.noteSdkMessage({ type: "system", subtype: "task_started", session_id: "session-a",
    task_id: "child-b", tool_use_id: "call-b" });
  let physicalCalls = 0;
  const handle = createEcoSdkBridgeHandler({
    gateway: { handleRequest: async () => { physicalCalls++; return Response.json({}); } } as never,
    resolveCandidateModel: () => { throw new Error("ordinary candidate resolver must not be consulted"); },
    prepareClaudeMessages: ({ path: requestPath, model, ...input }) => prepareClaudeBridgeMessagesRequest({
      path: requestPath, requestedModel: model, ...input,
    }),
  });
  function send(model: string, kind = "subagent", url = "/v1/messages", token = proxy.apiKey) {
    return handle(new Request("http://local-bridge" + url, {
      method: "POST", headers: { "x-api-key": token, "x-claude-code-session-id": "session-a",
        "x-claude-code-request-class": kind, "x-claude-code-agent-id": "child-b" },
      body: JSON.stringify({ model, messages: [], max_tokens: 100 }),
    }));
  }
  async function assertCode(response: Response, status: number, code: string) {
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  }
  try {
    const [mainAlias, childAlias] = proxy.routes.map(route => route.aliasModelId);
    await assertCode(await send(sharedModel), 400, "claude_route_unknown_alias");
    await assertCode(await send(mainAlias!), 409, "claude_route_identity_conflict");
    await assertCode(await send(childAlias!, "subagent", "/v1/responses/compact"), 400, "claude_route_face_unsupported");
    expect(lookups).toBe(0);
    expect((await send(childAlias!, "subagent", "/v1/messages", "not-issued")).status).toBe(401);
    await assertCode(await send(childAlias!), 409, "claude_route_candidate_unavailable");
    expect(lookups).toBe(1);
    expect(physicalCalls).toBe(0);
  } finally {
    scope.close();
    await proxy.close();
  }
});

test("Claude native requests inherit the parent alias with separate role attribution", async () => {
  const a = candidate("A", "http://127.0.0.1:1234", "anthropic");
  const proxy = registerAnthropicModelBinding("http://local-bridge", ["main", "claude_native_explore"].map(role => ({
    role, provider: a.provider, modelId: sharedModel, candidateModelId: a.candidate.id,
    endpointFingerprint: projectSubagentEndpointFingerprint(a.candidate),
  })), { resolveManagedClaudeCandidate: () => a });
  const scope = proxy.managedClaudeRouting!.openSession("session-a", new AbortController().signal);
  try {
    scope.authorizeSpawn("session-a", "call-a", "Explore");
    scope.noteSubagentStart("session-a", "child-a", "Explore");
    scope.noteSdkMessage({ type: "system", subtype: "task_started", session_id: "session-a",
      task_id: "child-a", tool_use_id: "call-a", subagent_type: "Explore" });
    const model = proxy.routes[0]!.aliasModelId;
    const result = await prepareClaudeBridgeMessagesRequest({
      path: "/v1/messages", requestedModel: model, body: { model, messages: [], max_tokens: 100 },
      headers: new Headers({ "x-api-key": proxy.apiKey, "x-claude-code-session-id": "session-a",
        "x-claude-code-request-class": "subagent", "x-claude-code-agent-id": "child-a" }),
    });
    if (result.kind === "response") throw new Error(await result.response.text());
    if (result.kind !== "forward") throw new Error("Missing native Claude binding");
    result.releaseLease();
    expect(result.role).toBe("claude_native_explore");
    expect(result.managedCandidateId).toBe(a.candidate.id);
  } finally {
    scope.close();
    await proxy.close();
  }
});
