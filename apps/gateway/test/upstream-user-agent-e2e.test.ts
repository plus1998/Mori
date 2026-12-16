import { test } from "bun:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type IncomingHttpHeaders } from "node:http";
import { GATEWAY_PROVIDER_ID_HEADER } from "../src/provider-router.js";
import { startEcoGateway } from "../src/server.js";
import type { GatewayProvider } from "../src/types.js";
import { GATEWAY_AGENT_CORE_HEADER } from "../src/upstream/user-agent.js";

const messages = [{ role: "user", content: "fixture" }];
const mockReplies: Record<string, object> = {
  "/v1/messages": {
    id: "msg_fixture", type: "message", role: "assistant", model: "fixture",
    content: [{ type: "text", text: "ok" }], stop_reason: "end_turn",
  },
  "/v1/messages/count_tokens": { input_tokens: 1 },
  "/v1/responses": { id: "response-fixture", object: "response", status: "completed", output: [] },
  "/v1/responses/compact": { output: [{ type: "compaction", encrypted_content: "fixture" }] },
  "/v1/chat/completions": { id: "chat-fixture", choices: [{ message: { content: "ok" } }] },
};

function post(port: number, path: string, body: object, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1", port, path, method: "POST", signal: AbortSignal.timeout(2_000),
      headers: { "content-type": "application/json", ...headers },
    }, response => {
      response.on("error", reject);
      response.resume();
      response.on("end", () => resolve(response.statusCode ?? 0));
    });
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
}

test("Gateway relays native UA or only the host fallback, without changing API auth or protocol headers", async () => {
  const seen: { path: string; headers: IncomingHttpHeaders }[] = [];
  const upstream = http.createServer((req, res) => {
    const path = req.url ?? "";
    seen.push({ path, headers: req.headers });
    req.resume();
    const reply = mockReplies[path];
    res.writeHead(reply ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(reply ?? { error: "unknown fixture" }));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  assert(address && typeof address !== "string");
  const providers = (["anthropic-messages", "responses", "openai-chat"] as const).map((upstreamKind): GatewayProvider => ({
    id: upstreamKind, name: upstreamKind, upstreamKind, baseUrl: `http://127.0.0.1:${address.port}`,
    apiKey: "fixture-provider-key", upstreamModelId: "fixture", models: ["fixture"],
  }));
  const fallback = "Mori/1.2.3 (darwin 1.2.3; arm64)";
  // A startup object can still contain obsolete keys (e.g. persisted settings in older installs).
  // They must not be read by the runtime, whether the client is identified or not.
  const obsolete = {
    upstreamUserAgent: "retired-global/9",
    upstreamUserAgents: { codex: "retired-codex/9", claude: "retired-claude/9", pi: "retired-pi/9" },
  };
  const server = await startEcoGateway({
    host: "127.0.0.1", port: 0, providers, userAgentDefault: fallback, ...obsolete,
  }, { onLog: () => {} });

  const cases = [
    { path: "/v1/messages", id: "anthropic-messages", core: "claude", ua: "Claude SDK/1", body: { messages, max_tokens: 10 } },
    { path: "/v1/messages/count_tokens", id: "anthropic-messages", core: "claude", body: { messages } },
    { path: "/v1/responses", id: "responses", core: "codex", ua: "Codex SDK/2", body: { input: "fixture" } },
    { path: "/v1/responses/compact", id: "responses", body: { input: "fixture" } },
    { path: "/v1/chat/completions", id: "openai-chat", core: "pi", ua: "Pi SDK/3", body: { messages } },
    { path: "/v1/chat/completions", id: "openai-chat", ua: "Other SDK/4", body: { messages } },
    { path: "/v1/chat/completions", id: "openai-chat", core: "unknown", ua: "  ", body: { messages } },
  ];
  try {
    assert.equal("setUpstreamUserAgent" in server, false);
    assert.equal("setUpstreamUserAgents" in server, false);
    for (const item of cases) {
      const status = await post(server.port, item.path, { model: "fixture", ...item.body }, {
        [GATEWAY_PROVIDER_ID_HEADER]: item.id,
        ...(item.core ? { [GATEWAY_AGENT_CORE_HEADER]: item.core } : {}),
        ...(item.ua === undefined ? {} : { "user-agent": item.ua }),
        "x-eco-upstream-user-agent": "retired-header/9",
        "x-api-key": "fixture-client-key",
        "authorization": "Bearer fixture-client-key",
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "fixture-beta",
        "openai-project": "fixture-project",
      });
      assert.equal(status, 200, item.path);
      const request = seen.at(-1);
      assert.equal(request?.path, item.path);
      const headers = request?.headers ?? {};
      assert.equal(headers["user-agent"], item.ua?.trim() || fallback);
      assert.equal(headers[GATEWAY_AGENT_CORE_HEADER], undefined);
      assert.equal(headers["x-eco-upstream-user-agent"], undefined);
      if (item.id === "anthropic-messages") {
        assert.equal(headers["x-api-key"], "fixture-provider-key");
        assert.equal(headers["anthropic-version"], "2023-06-01");
        assert.equal(headers["anthropic-beta"], "fixture-beta");
      } else {
        assert.equal(headers.authorization, "Bearer fixture-provider-key");
        assert.equal(headers["openai-project"], "fixture-project");
      }
    }
    assert.equal(seen.length, cases.length);
  } finally {
    server.stop();
    upstream.closeAllConnections();
    upstream.close();
  }
});
