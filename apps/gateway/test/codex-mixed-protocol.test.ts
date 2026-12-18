import { expect, test } from "bun:test";
import { createGatewayFetchHandler } from "../src/server.js";
import type { GatewayProvider, UpstreamKind } from "../src/types.js";

function fixture(kind: UpstreamKind) {
  const provider: GatewayProvider = {
    id: "fixture-B", name: "Fixture B", apiKey: "isolated-test-key", baseUrl: "https://fixture.invalid",
    upstreamKind: kind, upstreamModelId: "test-model", models: ["test-model"],
  };
  const outbound: Array<{ url: string; body: Record<string, unknown> }> = [];
  let status = 200;
  const handler = createGatewayFetchHandler({ host: "127.0.0.1", port: 0, providers: [provider] },
    async (url, init) => {
      outbound.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      if (status !== 200) return Response.json({ error: { message: "fixture upstream failed" } }, { status });
      if (kind === "anthropic-messages") return Response.json({
        id: "msg_test", type: "message", role: "assistant", model: "test-model",
        content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 2, output_tokens: 1 },
      });
      return Response.json({
        id: "chat_test", object: "chat.completion", model: "test-model",
        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
      });
    }, () => {});
  const request = (input: unknown, stream = false, path = "responses") => handler(new Request(
    "http://127.0.0.1/v1/" + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-provider-id": provider.id },
      body: JSON.stringify({ model: "test-model", input, stream }),
    },
  ), provider, "exact-candidate-B", {});
  return { outbound, request, upstreamStatus: (value: number) => { status = value; } };
}

for (const [kind, endpoint] of [["openai-chat", "chat/completions"], ["anthropic-messages", "messages"]] as const) {
  test(kind + " adapts only lossless plaintext without a protocol-wide denial", async () => {
    const s = fixture(kind);
    const result = await s.request([{ type: "agent_message", content: [{ type: "input_text", text: "known-text-task" }] }]);
    expect(result.status).toBe(200);
    expect(s.outbound).toHaveLength(1);
    expect(s.outbound[0]?.url.endsWith("/v1/" + endpoint)).toBe(true);
    expect(JSON.stringify(s.outbound[0]?.body.messages)).toContain("known-text-task");
    expect(await result.text()).toContain("ok");
  });

  test(kind + " reports incompatible data without dropping, exposing, or forwarding the item", async () => {
    const s = fixture(kind);
    const secret = "MOCK_PRIVATE_TASK_OR_CIPHERTEXT";
    const opaque = [{ type: "agent_message", content: [{ type: "encrypted_content", encrypted_content: secret }] }];
    const result = await s.request(opaque);
    expect(result.status).toBe(400);
    const payload = await result.text();
    expect(payload).toContain("agent_message.encrypted_content");
    expect(payload).toContain("fixture-B");
    expect(payload).not.toContain(secret);
    const streamed = await s.request(opaque, true);
    const events = await streamed.text();
    expect(events).toContain("response.failed");
    expect(events).toContain("codex_incompatible_item");
    expect(events).not.toContain(secret);
    const unconvertible = await s.request([{ type: "agent_message", sender: secret,
      content: [{ type: "input_text", text: "known-body" }] }]);
    expect(unconvertible.status).toBe(400);
    expect(await unconvertible.text()).not.toContain(secret);
    expect((await s.request([{ type: "reasoning", encrypted_content: secret }])).status).toBe(400);
    expect((await s.request([{ type: "compaction", encrypted_content: secret }])).status).toBe(400);
    expect((await s.request([{ type: "compaction_trigger", reason: "auto" }])).status).toBe(501);
    expect((await s.request([], false, "responses/compact")).status).toBe(501);
    expect(s.outbound).toHaveLength(0);
  });

  test(kind + " does not resend a refused scoped request", async () => {
    const s = fixture(kind);
    s.upstreamStatus(503);
    expect((await s.request("test-content")).status).toBe(503);
    expect(s.outbound).toHaveLength(1);
  });
}
