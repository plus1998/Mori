import { describe, expect, test } from "bun:test";
import { createGatewayFetchHandler } from "../src/server.js";
import type { GatewayProvider, UpstreamKind } from "../src/types.js";

const query = "private-fixture-query";
const nativeSearchHistory = [
  { type: "message", role: "user", content: [{ type: "input_text", text: "Find the guide." }] },
  { type: "web_search_call", id: "private-fixture-search-id", status: "completed",
    action: { type: "search", query, sources: [{ type: "url", url: "https://private-fixture.invalid" }] } },
  { type: "message", role: "assistant", content: [{ type: "output_text", text: "I found it." }] },
  { type: "message", role: "user", content: [{ type: "input_text", text: "Summarize it." }] },
];
const metadata = { thread_id: "fixture-thread", turn_id: "fixture-turn", request_kind: "turn" };

function fixture(upstreamKind: UpstreamKind) {
  const provider: GatewayProvider = {
    id: "fixture-provider", name: "Fixture", upstreamKind, baseUrl: "https://fixture.invalid",
    apiKey: "isolated-fixture-api-key", upstreamModelId: "fixture-model", models: ["fixture-model"],
  };
  const calls: { url: string; body: { input?: unknown; messages?: unknown } }[] = [];
  const logs: string[] = [];
  const handle = createGatewayFetchHandler(
    { host: "127.0.0.1", port: 0, providers: [provider] },
    (async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      if (upstreamKind === "openai-chat") return Response.json({
        id: "fixture-chat", object: "chat.completion", model: "fixture-model",
        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      });
      if (upstreamKind === "anthropic-messages") return Response.json({
        id: "fixture-msg", type: "message", role: "assistant", model: "fixture-model",
        content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
      });
      return Response.json({ id: "fixture-response", object: "response", status: "completed", model: "fixture-model", output: [] });
    }) as typeof fetch,
    (log) => { logs.push(log); },
  );
  function request(input: unknown, options: { stream?: boolean; scoped?: boolean } = {}) {
    return handle(new Request("http://127.0.0.1/v1/responses", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-provider-id": provider.id,
        "x-codex-turn-metadata": JSON.stringify(metadata) },
      body: JSON.stringify({ model: "fixture-model", input, stream: options.stream ?? false }),
    }), provider, "fixture-candidate", options.scoped ? {} : undefined);
  }
  return { calls, logs, request };
}

for (const [kind, path] of [["openai-chat", "/chat/completions"], ["anthropic-messages", "/messages"]] as const) {
  describe("native Codex history → " + kind, () => {
    test("reports completed web search history instead of silently forwarding an incomplete transcript", async () => {
      const s = fixture(kind);
      const response = await s.request(nativeSearchHistory);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: {
        code: "codex_incompatible_item", item: "web_search_call", providerId: "fixture-provider", model: "fixture-model",
      } });
      const streamed = await s.request(nativeSearchHistory, { stream: true, scoped: true });
      expect(streamed.headers.get("content-type")).toBe("text/event-stream");
      const body = await streamed.text();
      expect(body).toContain("response.failed");
      expect(body).toContain("web_search_call");
      expect(body).not.toMatch(/private-fixture|isolated-fixture-api-key/);
      expect(s.logs.join("\n")).not.toMatch(/private-fixture|isolated-fixture-api-key/);
      expect(s.calls).toHaveLength(0);
    });

    test("names other unconvertible items and does not echo an unknown type", async () => {
      const s = fixture(kind);
      for (const type of ["item_reference", "mcp_call", "tool_search_call", "image_generation_call", "computer_call"]) {
        const response = await s.request([{ type, id: "private-fixture-item" }], { scoped: true });
        expect(await response.json()).toMatchObject({ error: { item: type } });
      }
      const unknown = await s.request([{ type: "private-fixture-unrecognized-title", action: { query } }]);
      const body = await unknown.text();
      expect(body).toContain("unknown_history_item");
      expect(body).not.toContain("private-fixture");
      expect(s.calls).toHaveLength(0);
    });

    test("regular function call and result still reach the selected adapter", async () => {
      const s = fixture(kind);
      const response = await s.request([
        { role: "user", content: [{ type: "input_text", text: "Use the regular tool." }] },
        { type: "function_call", id: "fc_fixture", call_id: "call_fixture", name: "read_file", arguments: '{"path":"guide.md"}' },
        { type: "function_call_output", call_id: "call_fixture", output: "fixture-tool-result" },
      ], { scoped: true });
      expect(response.status).toBe(200);
      expect(s.calls).toHaveLength(1);
      expect(s.calls[0]?.url).toBe("https://fixture.invalid/v1" + path);
      expect(JSON.stringify(s.calls[0]?.body.messages)).toContain("fixture-tool-result");
      expect(JSON.stringify(s.calls[0]?.body.messages)).toContain("read_file");
    });
  });
}

test("native Responses preserves the original web search history on the selected path", async () => {
  const s = fixture("responses");
  const response = await s.request(nativeSearchHistory, { scoped: true });
  expect(response.status).toBe(200);
  expect(s.calls).toEqual([{
    url: "https://fixture.invalid/v1/responses",
    body: { model: "fixture-model", input: nativeSearchHistory, stream: false },
  }]);
});
