import { test } from "bun:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import {
  GATEWAY_PROVIDER_ID_HEADER,
  GATEWAY_UPSTREAM_KIND_HEADER,
  startEcoGateway,
  type GatewayProvider,
  type GatewayRequestLifecycleEvent,
} from "@eco/gateway";
import { startEcoSdkBridge } from "../src/main/eco-sdk-bridge";

const provider: GatewayProvider = {
  id: "mock", name: "Mock", upstreamKind: "openai-chat", baseUrl: "http://127.0.0.1:0",
  apiKey: "test-only", upstreamModelId: "m", models: ["m"],
};
const localHeaders = {
  "content-type": "application/json",
  [GATEWAY_PROVIDER_ID_HEADER]: provider.id,
  [GATEWAY_UPSTREAM_KIND_HEADER]: "openai-chat",
  "x-eco-omit-log-content": "1",
};
const body = (stream: boolean) =>
  JSON.stringify({ model: "m", messages: [{ role: "user", content: "fixture" }], stream });

async function within<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

for (const phase of ["before headers", "during JSON", "during SSE"]) {
  test(`auxiliary HTTP disconnect aborts real loopback upstream ${phase}`, async () => {
    const stream = phase === "during SSE";
    const headers = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<void>();
    const terminal = Promise.withResolvers<void>();
    const events: string[] = [];
    let calls = 0;
    let marker: unknown;
    const upstream = http.createServer((req, res) => {
      calls++;
      marker = req.headers["x-eco-omit-log-content"];
      req.resume();
      res.once("close", () => {
        if (!res.writableFinished) disconnected.resolve();
      });
      req.once("end", () => {
        if (stream) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write('data: {"id":"test","choices":[{"delta":{"content":"draft"}}]}\n\n');
        } else if (phase === "during JSON") {
          res.writeHead(200, { "content-type": "application/json" });
          res.write('{"choices":[');
        }
        started.resolve();
      });
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    const address = upstream.address();
    assert(address && typeof address !== "string");
    const gateway = await startEcoGateway({
      host: "127.0.0.1", port: 0,
      providers: [{ ...provider, baseUrl: `http://127.0.0.1:${address.port}` }],
    }, {
      embedded: true,
      onRequestLifecycle: event => {
        events.push(event.type);
        if (event.type === "upstream.headers") headers.resolve();
        if (event.type === "logical.cancelled") terminal.resolve();
      },
    });
    const bridge = await startEcoSdkBridge("127.0.0.1", 0, { gateway, onLog: () => {} });
    const controller = new AbortController();
    try {
      const result = fetch(`${bridge.baseUrl}/v1/chat/completions`, {
        method: "POST", headers: localHeaders, body: body(stream), signal: controller.signal,
      }).then(async response => {
        if (!response.ok) throw new Error(`Unexpected HTTP ${response.status}`);
        if (stream) {
          const reader = response.body!.getReader();
          assert.equal((await reader.read()).done, false);
          controller.abort();
          await reader.read();
        } else {
          await response.text();
        }
      }).catch((error: unknown) => error);
      await within(started.promise, "upstream received POST");
      assert.equal(marker, undefined);
      if (phase === "during JSON") await within(headers.promise, "gateway received partial JSON");
      if (!stream) controller.abort();
      const error = await within(result, "client abort");
      assert.equal((error as Error)?.name, "AbortError");
      await within(disconnected.promise, "upstream socket closed on cancellation");
      await within(terminal.promise, "logical cancellation");
      assert.equal(calls, 1);
      assert.deepEqual(events.filter(type => !type.endsWith("started") && !type.endsWith("headers")),
        ["upstream.cancelled", "logical.cancelled"]);
    } finally {
      controller.abort();
      bridge.stop();
      gateway.stop();
      upstream.closeAllConnections();
      upstream.close();
    }
  });
}

test("private auxiliary errors reach the caller without logging the provider echo or forwarding the flag", async () => {
  const logs: string[] = [];
  const events: GatewayRequestLifecycleEvent[] = [];
  const marker = "fixture-error-with-diff";
  let forwarded = true;
  const gateway = await startEcoGateway({ host: "127.0.0.1", port: 0, providers: [provider] }, {
    embedded: true,
    onLog: line => { logs.push(line); },
    onRequestLifecycle: event => { events.push(event); },
    fetchImpl: async (_url, init) => {
      forwarded = new Headers(init?.headers).has("x-eco-omit-log-content");
      return Response.json({ error: { code: "context_length_exceeded", message: marker } }, { status: 400 });
    },
  });
  const bridge = await startEcoSdkBridge("127.0.0.1", 0, { gateway, onLog: line => { logs.push(line); } });
  try {
    const response = await fetch(`${bridge.baseUrl}/v1/chat/completions`, {
      method: "POST", headers: localHeaders, body: body(false),
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /context_length_exceeded/);
    assert.equal(forwarded, false);
    assert(events.some(event => event.type === "upstream.failed" && event.statusCode === 400));
    assert(!JSON.stringify([logs, events]).includes(marker));
  } finally {
    bridge.stop();
    gateway.stop();
  }
});

for (const face of ["messages", "responses"]) {
  test(`${face} binding rewrite preserves abort and releases its lease exactly once`, async () => {
    const client = new AbortController();
    const started = Promise.withResolvers<AbortSignal>();
    const gateway = await startEcoGateway({ host: "127.0.0.1", port: 0, providers: [] }, { embedded: true });
    let released = 0;
    const prepare = async () => ({
      kind: "forward" as const, clientModel: "m",
      resolution: { providerId: "mock", upstreamModelId: "m" },
      releaseLease: () => { released++; },
    });
    const bridge = await startEcoSdkBridge("127.0.0.1", 0, {
      gateway: { ...gateway, handleRequest: async request => {
        started.resolve(request.signal);
        await once(request.signal, "abort");
        throw request.signal.reason;
      } },
      onLog: () => {}, prepareClaudeMessages: prepare, prepareGatewayBindingForward: prepare,
    });
    try {
      const replied = bridge.handleRequest(new Request(`${bridge.baseUrl}/v1/${face}`, {
        method: "POST", body: body(false), signal: client.signal,
      }));
      const signal = await within(started.promise, "forwarded request");
      assert.equal(signal.aborted, false);
      client.abort();
      assert.equal(signal.aborted, true);
      await assert.rejects(replied, { name: "AbortError" });
      assert.equal(released, 1);
    } finally {
      bridge.stop();
      gateway.stop();
    }
  });
}
