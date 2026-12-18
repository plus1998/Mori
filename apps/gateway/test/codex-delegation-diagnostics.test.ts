import { describe, expect, test } from "bun:test";
import { createGatewayFetchHandler } from "../src/public";
import type { CodexDelegationDiagnostic } from "../src/codex-delegation-diagnostics";
import type { GatewayProvider, GatewayRequestLifecycleEvent } from "../src/types";

const candidateId = "cand-12345678-1234-4567-9876-123456789abc";
const echoedKey = "credential-that-must-not-appear";
const privateCiphertext = "opaque-bytes-that-must-not-appear";
const privatePrompt = "plain-task-that-must-not-appear";
const owner = "account-that-must-not-appear";
const provider: GatewayProvider = {
  id: "unclassified-provider", name: "Unclassified", upstreamKind: "responses",
  baseUrl: "https://fixture.invalid", apiKey: echoedKey, upstreamModelId: "unknown-model",
  models: ["unknown-model"],
};
const childMetadata = {
  thread_id: "secret-child-thread", turn_id: "secret-turn",
  parent_thread_id: "secret-parent-thread", subagent_kind: "reviewer",
  request_kind: "turn",
};
const encrypted = { type: "agent_message", content: [{ type: "encrypted_content", encrypted_content: privateCiphertext }] };
const plaintext = { type: "agent_message", content: [{ type: "input_text", text: privatePrompt }] };
const compactItem = { type: "compaction", encrypted_content: privateCiphertext };
const reasoning = { type: "reasoning", encrypted_content: privateCiphertext, summary: [] };

function request(input: unknown[], metadata: typeof childMetadata | null = childMetadata, stream = false) {
  const headers = new Headers({
    "content-type": "application/json", "x-gateway-provider-id": provider.id,
    "x-gateway-requested-model": "cand-caller-not-a-verified-id",
    authorization: `Bearer ${echoedKey}`,
  });
  if (metadata) headers.set("x-codex-turn-metadata", JSON.stringify(metadata));
  return new Request("http://127.0.0.1/v1/responses", {
    method: "POST", headers,
    body: JSON.stringify({ model: "unknown-model", stream, store: false, input }),
  });
}

function setup(upstream: () => Response, includeObserver = true) {
  const events: CodexDelegationDiagnostic[] = [];
  const lifecycle: GatewayRequestLifecycleEvent[] = [];
  const logs: string[] = [];
  const calls: string[] = [];
  const handler = createGatewayFetchHandler({
    host: "127.0.0.1", port: 0, providers: [provider],
    ...(includeObserver ? { observeCodexDelegation: event => events.push(event) } : {}),
  }, (async (url) => { calls.push(String(url)); return upstream(); }) as typeof fetch, line => logs.push(line),
  undefined, event => { lifecycle.push(event); });
  return { handler, events, lifecycle, logs, calls };
}

const responseOk = () => Response.json({
  id: "private-upstream-id", model: "unknown-model", status: "completed",
  output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: privatePrompt }] }],
});
const upstreamError = (status: number, message: string, code = "invalid_request_error") => () =>
  Response.json({ error: { message, code, internalDetails: { owner, privateCiphertext, echoedKey } } }, { status });
const base = { mode: "v2", requestKind: "turn", upstreamKind: "responses", envelope: "encrypted" };

describe("Codex encrypted delegation's local diagnostic", () => {
  test("records only fixed fields and an internally supplied candidate, without blocking an unknown provider", async () => {
    const { handler, events, lifecycle, calls } = setup(responseOk);
    const response = await handler(request([encrypted]), provider, candidateId);
    expect(response.status).toBe(200);
    await response.json();
    expect(calls).toEqual(["https://fixture.invalid/v1/responses"]);
    expect(events).toEqual([
      { ...base, candidateId, phase: "request", outcome: "observed" },
      { ...base, candidateId, phase: "response", outcome: "completed" },
    ]);
    expect(lifecycle.some(event => event.type === "logical.completed")).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/private-upstream-id|secret-child|unclassified-provider|unknown-model|credential|opaque-bytes/);
  });

  test("distinguishes plaintext V2 and suppresses non-V2 reasoning, compaction items, and unrelated requests", async () => {
    const { handler, events } = setup(responseOk);
    await (await handler(request([reasoning, compactItem]))).text();
    await (await handler(request([encrypted], null))).text();
    await (await handler(request([encrypted], { ...childMetadata, parent_thread_id: "" }))).text();
    await (await handler(request([encrypted], { ...childMetadata, parent_thread_id: childMetadata.thread_id }))).text();
    await (await handler(request([encrypted], { ...childMetadata, request_kind: "prewarm" }))).text();
    expect(events).toHaveLength(0);
    await (await handler(request([plaintext], { ...childMetadata, request_kind: "compaction" }))).text();
    expect(events).toEqual([
      { ...base, requestKind: "compaction", envelope: "plaintext", phase: "request", outcome: "observed" },
      { ...base, requestKind: "compaction", envelope: "plaintext", phase: "response", outcome: "completed" },
    ]);
    expect(JSON.stringify(events)).not.toContain("cand-caller-not-a-verified-id");
    expect(JSON.stringify(events)).not.toContain(privatePrompt);
  });

  for (const [status, code, message, outcome] of [
    [400, "invalid_request_error", "Unsupported input item type: agent_message", "task-format-rejected"],
    [401, "invalid_api_key", "Unsupported input item type: agent_message", "authorization"],
    [403, "model_not_authorized", "Forbidden", "authorization"],
    [400, "insufficient_quota", "Subscription quota", "quota"],
    [403, "subscription_sharing_usage_limit_exceeded", "Subscription quota", "quota"],
    [400, "rate_limit_exceeded", "Rate limited", "rate-limit"],
    [400, "unsupported_parameter", "Unsupported request parameter", "protocol"],
    [400, "invalid_encrypted_content", "Unrelated invalid request or reasoning ciphertext", "other"],
    [400, "invalid_request_error", "Bad request", "other"],
  ] as const) {
    test(`classifies ${status}/${code} as ${outcome} without logging the provider echo`, async () => {
      const { handler, events, calls, logs, lifecycle } = setup(upstreamError(status, `${message}; echo ${privateCiphertext} ${echoedKey}`, code));
      const response = await handler(request([encrypted]), provider, "cand-invalid-non-uuid");
      expect(response.status).toBe(status);
      await response.text();
      expect(calls).toHaveLength(1);
      expect(events).toEqual([
        { ...base, phase: "request", outcome: "observed" },
        { ...base, phase: "http", outcome },
      ]);
      const recorded = JSON.stringify({ events, logs, lifecycle });
      for (const secret of [privateCiphertext, echoedKey, owner, "cand-invalid", "echo "]) {
        expect(recorded).not.toContain(secret);
      }
    });
  }

  test("reads the logical terminal on SSE, not the HTTP status alone", async () => {
    const frame = { type: "response.failed", response: { id: "secret-response", status: "failed",
      error: { code: "invalid_request_error", message: `Unsupported content part type: encrypted_content ${privateCiphertext}` } } };
    const { handler, events, logs, lifecycle } = setup(() => new Response(`event: response.failed\ndata: ${JSON.stringify(frame)}\n\n`,
      { headers: { "content-type": "text/event-stream" } }));
    const response = await handler(request([encrypted], childMetadata, true));
    expect(response.status).toBe(200);
    await response.text();
    expect(events).toEqual([
      { ...base, phase: "request", outcome: "observed" },
      { ...base, phase: "stream", outcome: "task-format-rejected" },
    ]);
    expect(JSON.stringify({ events, logs })).not.toMatch(/opaque-bytes|secret-response/);
    expect(JSON.stringify(lifecycle)).not.toContain(privateCiphertext);
    expect(lifecycle.some(event => event.type === "logical.failed" && event.error.includes("compatible model"))).toBe(true);
  });

  test("does not emit telemetry without the optional local observer", async () => {
    const { handler, events } = setup(responseOk, false);
    expect((await handler(request([encrypted]))).status).toBe(200);
    expect(events).toHaveLength(0);
  });
});
