import { expect, test } from "bun:test";
import { createServer, request as httpRequest } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { ProxyBridgeSettingsStore } from "../src/main/proxy-bridge-settings-store";
import { setDefaultUpstreamUserAgent } from "../src/main/upstream-request-headers";
import { listProviderUpstreamModels, testProviderConnection } from "../src/main/provider-models";
import type { ProviderStore } from "../src/main/provider-store";

function providerStore(overrides: Record<string, unknown> = {}): ProviderStore {
  return {
    getProviderWithSecret: () => ({
      id: "p1", name: "P1", baseUrl: "http://127.0.0.1:2",
      requestPath: "", version: "v1", apiCompat: "anthropic", apiKey: "test-key", enabled: true,
      ...overrides,
    }),
  } as unknown as ProviderStore;
}

const answer = {
  type: "message", role: "assistant", model: "model-a",
  content: [{ type: "text", text: "hi" }], stop_reason: "end_turn",
  usage: { input_tokens: 1, output_tokens: 1 },
};

function startUpstream() {
  const paths: string[] = [];
  const receivedHeaders: Headers[] = [];
  const app = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(request) {
      paths.push(new URL(request.url).pathname);
      receivedHeaders.push(new Headers(request.headers));
      return Response.json(request.method === "GET" ? { data: [{ id: "model-a" }] } : answer);
    },
  });
  return { app, paths, receivedHeaders };
}

async function startTestProxy(targetPort: number, reject = false) {
  const sockets = new Set<Socket>();
  const endpoints: string[] = [];
  const expected = "127.0.0.1:" + targetPort;
  const proxy = createServer((request, response) => {
    const target = URL.parse(request.url ?? "");
    endpoints.push(target?.host ?? "");
    if (reject || target?.host !== expected) {
      response.writeHead(407).end();
      return;
    }
    const upstream = httpRequest({
      hostname: "127.0.0.1", port: targetPort, method: request.method,
      path: target.pathname + target.search, headers: { ...request.headers, host: expected },
    }, forwarded => {
      response.writeHead(forwarded.statusCode ?? 502, forwarded.headers);
      forwarded.pipe(response);
    });
    upstream.on("error", () => response.writeHead(502).end());
    request.pipe(upstream);
  });
  proxy.on("connection", socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  proxy.on("connect", (request, incoming, first) => {
    endpoints.push(request.url ?? "");
    if (reject || request.url !== "127.0.0.1:" + targetPort) {
      incoming.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const upstream = connect(targetPort, "127.0.0.1");
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    upstream.once("error", () => incoming.destroy());
    incoming.on("error", () => upstream.destroy());
    upstream.once("connect", () => {
      incoming.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (first.length) upstream.write(first);
      incoming.pipe(upstream).pipe(incoming);
    });
  });
  await new Promise<void>((resolve, rejectBind) => {
    proxy.once("error", rejectBind);
    proxy.listen(0, "127.0.0.1", () => resolve());
  });
  return {
    url: "http://127.0.0.1:" + (proxy.address() as AddressInfo).port,
    endpoints,
    stop: () => {
      for (const socket of sockets) socket.destroy();
      proxy.close();
    },
  };
}

test("with no provider proxy, discovery and connection test both access only the direct target", async () => {
  const { app, paths } = startUpstream();
  try {
    const provider = providerStore({ baseUrl: app.url.origin });
    expect(await listProviderUpstreamModels(provider, { providerId: "p1" }))
      .toEqual({ ok: true, models: [{ id: "model-a" }] });
    expect(await testProviderConnection(provider, { providerId: "p1", defaultModel: "model-a" }))
      .toEqual({ ok: true, reply: "hi" });
    expect(paths).toEqual(["/v1/models", "/v1/messages"]);
  } finally {
    app.stop(true);
  }
});

test("a saved provider uses one independent proxy for discovery and connection test", async () => {
  const { app, paths } = startUpstream();
  const proxy = await startTestProxy(app.port!);
  try {
    const provider = providerStore({ baseUrl: app.url.origin, upstreamProxyUrl: proxy.url });
    expect(await listProviderUpstreamModels(provider, { providerId: "p1" }))
      .toEqual({ ok: true, models: [{ id: "model-a" }] });
    expect(await testProviderConnection(provider, { providerId: "p1", defaultModel: "model-a" }))
      .toEqual({ ok: true, reply: "hi" });
    expect(paths).toEqual(["/v1/models", "/v1/messages"]);
    expect(proxy.endpoints).toEqual(["127.0.0.1:" + app.port, "127.0.0.1:" + app.port]);
  } finally {
    proxy.stop();
    app.stop(true);
  }
});

test("an inline proxy is used for testing a draft and failure never retries directly", async () => {
  const { app, paths } = startUpstream();
  const proxy = await startTestProxy(app.port!, true);
  try {
    const result = await testProviderConnection(providerStore(), {
      baseUrl: app.url.origin, defaultModel: "model-a", upstreamProxyUrl: proxy.url,
    });
    expect(result.ok).toBe(false);
    expect(proxy.endpoints).toEqual(["127.0.0.1:" + app.port]);
    expect(paths).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(proxy.url);
  } finally {
    proxy.stop();
    app.stop(true);
  }
});

test("an injected test fetcher is preserved when no proxy is selected", async () => {
  const calls: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    calls.push(input.toString());
    return Response.json(answer);
  }) as typeof fetch;
  const result = await testProviderConnection(
    providerStore(), { providerId: "p1", defaultModel: "model-a" }, fetcher,
  );
  expect(result).toEqual({ ok: true, reply: "hi" });
  expect(calls).toEqual(["http://127.0.0.1:2/v1/messages"]);
});

test("discovery and connection testing retain the software UA and credential headers despite a saved legacy override", async () => {
  const connection = new DatabaseSync(":memory:");
  const legacy = new ProxyBridgeSettingsStore(connection);
  legacy.initialize();
  const oldValues = {
    upstreamUserAgent: "fixture-old-header",
    upstreamUserAgents: { codex: "fixture-old-codex", claude: "fixture-old-claude", pi: "fixture-old-pi" },
  };
  legacy.save(oldValues);
  const { app, receivedHeaders } = startUpstream();
  setDefaultUpstreamUserAgent("Mori/fixture-release");
  try {
    const model = providerStore({ baseUrl: app.url.origin });
    expect((await listProviderUpstreamModels(model, { providerId: "p1" })).ok).toBe(true);
    expect((await testProviderConnection(model, { providerId: "p1", defaultModel: "model-a" })).ok).toBe(true);
    expect(receivedHeaders).toHaveLength(2);
    for (const headers of receivedHeaders) {
      expect(headers.get("user-agent")).toBe("Mori/fixture-release");
      expect(headers.get("x-api-key")).toBe("test-key");
      expect(headers.get("anthropic-version")).toBe("2023-06-01");
    }
    expect(legacy.get()).toEqual(oldValues);
  } finally {
    setDefaultUpstreamUserAgent(undefined);
    app.stop(true);
    connection.close();
  }
});
