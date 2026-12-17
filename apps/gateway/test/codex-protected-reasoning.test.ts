import { describe, expect, test } from "bun:test";
import { createGatewayFetchHandler, type CodexGatewayRequestBoundary } from "../src/server.js";
import type { GatewayProvider, GatewayRequestLifecycleEvent } from "../src/types.js";

const original = "synthetic-anthropic-protected-content";
const candidate = "fixture-original-candidate";
const key = new Uint8Array(32).fill(29);
const actor = "native-actor-1";
const provider: GatewayProvider = {
  id: "fixture-provider", name: "Fixture", upstreamKind: "anthropic-messages",
  baseUrl: "https://reasoning-fixture.invalid", apiKey: "offline-fixture-key", authMethod: "api_key",
  upstreamModelId: "fixture-model", models: ["fixture-model", "another-model"],
};

const initial = [{ type: "message", role: "user", content: [{ type: "input_text", text: "Use tool." }] }];
const mockContent = [
  { type: "redacted_thinking", data: original },
  { type: "tool_use", id: "toolu_fixture", name: "fixture_read", input: { name: "fixture" } },
];
function anthropicStream() {
  const m = { type: "message", id: "msg_fixture", role: "assistant", model: "fixture-model", content: [],
    stop_reason: null, usage: { input_tokens: 2 } };
  const events = [
    { type: "message_start", message: m },
    { type: "content_block_start", index: 0, content_block: mockContent[0] },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: mockContent[1] },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } });
}
function makeFixture(options: { key?: Uint8Array; failure?: "http" | "stream"; redirected?: boolean; counter?: boolean } = {}) {
  const calls: { url: string; body: any; redirect: unknown }[] = [];
  const lifecycle: GatewayRequestLifecycleEvent[] = [], logs: string[] = [];
  let counts = 0;
  const sink = createGatewayFetchHandler({ host: "localhost", port: 0, providers: [provider],
    codexReasoningKey: options.key ?? key,
    ...(options.counter ? { countInputTokens: async () => {
      counts++;
      return { tokens: 20, precision: "provider_exact" as const, source: "provider_exact" as const };
    } } : {}),
  }, (async (url: URL | string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), body, redirect: init?.redirect });
    if (options.failure === "http") return Response.json({ error: { message: original } }, { status: 400 });
    if (options.failure === "stream") return new Response(
      `event: error\ndata: ${JSON.stringify({ type: "error", error: { message: original } })}\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    );
    if (String(url).endsWith("/responses")) return Response.json({
      id: "resp_fixture", object: "response", model: body.model, status: "completed", output: [],
    });
    const response = body.stream ? anthropicStream() : Response.json({
      type: "message", id: "msg_fixture", role: "assistant", model: body.model,
      content: mockContent, usage: { input_tokens: 2, output_tokens: 4 }, stop_reason: "tool_use",
    });
    if (options.redirected) Object.defineProperty(response, "redirected", { value: true });
    return response;
  }) as typeof fetch, log => logs.push(log), undefined, event => { lifecycle.push(event); });
  function request(body: { input: unknown; stream?: boolean; model?: string }, {
    route = provider, proof = { verifiedReasoningThreadId: actor } as CodexGatewayRequestBoundary | null,
    candidateId = candidate, path = "/v1/responses", workspaceId,
  }: { route?: GatewayProvider; proof?: CodexGatewayRequestBoundary | null; candidateId?: string; path?: string; workspaceId?: string } = {}) {
    return sink(new Request("http://127.0.0.1" + path, { method: "POST",
      headers: { "content-type": "application/json", "x-gateway-provider-id": route.id,
        "x-codex-turn-metadata": JSON.stringify({ thread_id: actor, turn_id: "synthetic-turn", request_kind: "turn" }),
        ...(workspaceId ? { "anthropic-workspace-id": workspaceId } : {}) },
      body: JSON.stringify({ model: route.upstreamModelId, ...body }),
    }), route, candidateId, proof ?? undefined);
  }
  return { request, calls, lifecycle, logs, counts: () => counts };
}

async function outputOf(response: Response): Promise<any[]> {
  expect(response.status).toBe(200);
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const frames = (await response.text()).split("\n").filter(l => l.startsWith("data: ")).map(l => JSON.parse(l.slice(6)));
    const added = frames.find(e => e.type === "response.output_item.added" && e.item.type === "reasoning");
    const done = frames.find(e => e.type === "response.output_item.done" && e.item.type === "reasoning");
    expect(added?.item.encrypted_content).toBe(done?.item.encrypted_content);
    return frames.filter(e => e.type === "response.output_item.done").map(e => e.item);
  }
  return (await response.json()).output;
}

async function validHistory(stream = false) {
  const fixture = makeFixture();
  // Real workflow: an ordinary user turn may create the protected block
  // before an independent role is enabled in this existing native thread.
  const history = await outputOf(await fixture.request({ input: initial, stream },
    { proof: { scoped: false, verifiedReasoningThreadId: actor } }));
  const sealed = history.find(x => x.type === "reasoning");
  const call = history.find(x => x.type === "function_call");
  expect(sealed.encrypted_content).not.toContain(original);
  expect(call).toBeDefined();
  expect(JSON.stringify(sealed)).not.toMatch(/fixture-model|offline-fixture-key|native-actor-1/);
  return [...initial, ...history,
    { type: "function_call_output", call_id: call.call_id, output: "tool output fixture" }];
}

describe("Codex protected Anthropic reasoning", () => {
  for (const stream of [false, true]) test(`same actor, exact connection and credential keep the Anthropic block and tool output (stream=${stream})`, async () => {
    const history = await validHistory(stream);
    // Recreate the handler to model a gateway restart with the same local key.
    const fixture = makeFixture({ counter: true });
    const route = { ...provider, modelContextTokens: { "fixture-model": 16_000 } };
    expect((await fixture.request({ input: history, stream }, { route })).status).toBe(200);
    expect(fixture.calls).toHaveLength(1);
    const call = fixture.calls[0]!;
    expect(call.redirect).toBe("error");
    expect(fixture.counts()).toBe(0);
    const sent = JSON.stringify(call.body.messages);
    expect(sent).toContain(original);
    expect(sent).toContain("tool output fixture");
    expect(sent).not.toContain("mori:anthropic-reasoning:v1:");
    expect(JSON.stringify(fixture.lifecycle)).not.toContain(original);
  });

  test("fails closed for a different endpoint, path, model, stored candidate, credential, actor, or missing authority", async () => {
    const history = await validHistory();
    const fixture = makeFixture();
    for (const change of [
      { route: { ...provider, baseUrl: "https://different-fixture.invalid" } },
      { route: { ...provider, requestPath: "/other" } },
      { route: { ...provider, upstreamModelId: "another-model" } },
      { route: { ...provider, apiKey: "different-offline-key" } },
      { route: { ...provider, credentialPoolId: "different-credential-binding" } },
      { route: { ...provider, upstreamKind: "responses" as const } },
      { route: { ...provider, upstreamKind: "openai-chat" as const } },
      { path: "/v1/responses/compact" },
      { candidateId: "different-model-record" },
      { workspaceId: "different-provider-workspace" },
      { proof: { verifiedReasoningThreadId: "different-native-actor" } },
      { proof: null },
    ]) {
      const response = await fixture.request({ input: history }, change);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "codex_incompatible_item", item: "reasoning.encrypted_content" } });
    }
    expect(fixture.calls).toHaveLength(0);
  });

  test("does not assume unsigned, corrupt, foreign-install, or redirected records are safe", async () => {
    const history = await validHistory();
    const use = (text: string) => history.map(i => i.type === "reasoning" ? { ...i, encrypted_content: text } : i);
    const fixture = makeFixture();
    expect((await fixture.request({ input: use(original) })).status).toBe(400);
    expect((await fixture.request({ input: use(original) }, { proof: null })).status).toBe(400);
    const sealed = history.find(i => i.type === "reasoning").encrypted_content;
    expect((await fixture.request({ input: use(sealed + "a") })).status).toBe(400);
    expect(fixture.calls).toHaveLength(0);
    const otherMachine = makeFixture({ key: new Uint8Array(32).fill(31) });
    expect((await otherMachine.request({ input: history })).status).toBe(400);
    expect(otherMachine.calls).toHaveLength(0);
    const redirected = makeFixture({ redirected: true });
    const result = await outputOf(await redirected.request({ input: initial }));
    expect(result.find(i => i.type === "reasoning").encrypted_content).toBe(original);
    expect((await fixture.request({ input: [...initial, ...result] })).status).toBe(400);
  });

  test("does not retain upstream HTTP or SSE error echoes from the return request", async () => {
    const history = await validHistory();
    for (const failure of ["http", "stream"] as const) {
      const fixture = makeFixture({ failure });
      const result = await fixture.request({ input: history, stream: failure === "stream" });
      expect(await result.text()).not.toContain(original);
      expect(JSON.stringify([...fixture.lifecycle, ...fixture.logs])).not.toContain(original);
      expect(fixture.calls).toHaveLength(1);
    }
  });

  test("leaves provider-native Responses reasoning unmodified", async () => {
    const fixture = makeFixture();
    const route = { ...provider, upstreamKind: "responses" as const };
    const history = [...initial, { type: "reasoning", encrypted_content: "native-responses-token", summary: [] }];
    expect((await fixture.request({ input: history }, { route })).status).toBe(200);
    expect(fixture.calls[0]?.body.input).toEqual(history);
  });
});
