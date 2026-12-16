import { test } from "bun:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type Server } from "node:http";
import net, { type Socket } from "node:net";
import {
  GATEWAY_PROVIDER_ID_HEADER,
  GATEWAY_UPSTREAM_KIND_HEADER,
  startEcoGateway,
  type GatewayProvider,
} from "../src/public.js";
import { createUpstreamFetchController, parseUpstreamProxyUrl, UPSTREAM_PROXY_URL } from "../src/upstream-proxy.js";

async function listen(server: Server) {
  const sockets = new Set<Socket>();
  server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => { sockets.delete(socket); });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  return {
    port: addr.port,
    url: `http://127.0.0.1:${addr.port}`,
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

/** CONNECT fixture only accepts this test's own loopback server, not arbitrary hosts. */
async function listenProxy(targetPort: number, deny = false) {
  const requests: (string | undefined)[] = [];
  const paths: string[] = [];
  const target = `http://127.0.0.1:${targetPort}`;
  const server = http.createServer((req, res) => {
    requests.push(req.headers["proxy-authorization"]);
    if (deny || !req.url?.startsWith(`${target}/`)) {
      res.writeHead(407).end("fixture-secret must not escape");
      return;
    }
    const path = req.url.slice(target.length);
    paths.push(path);
    const { ["proxy-authorization"]: _ignored, ...headers } = req.headers;
    const forward = http.request({ host: "127.0.0.1", port: targetPort, path, method: req.method, headers }, upstream => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(res);
    });
    forward.on("error", () => res.destroy());
    res.on("close", () => forward.destroy());
    req.pipe(forward);
  });
  server.on("connect", (req, client, head) => {
    requests.push(req.headers["proxy-authorization"]);
    client.on("error", () => {});
    if (deny || req.url !== `127.0.0.1:${targetPort}`) {
      client.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const local = net.connect(targetPort, "127.0.0.1");
    local.on("error", () => client.destroy());
    client.on("close", () => local.destroy());
    local.on("close", () => client.destroy());
    local.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) local.write(head);
      client.pipe(local).pipe(client);
    });
  });
  return { ...(await listen(server)), requests, paths };
}

test("proxy URL accepts configured modes and rejects invalid inputs without returning authentication", () => {
  for (const protocol of ["http", "https", "socks5", "socks"]) {
    assert.equal(parseUpstreamProxyUrl(` ${protocol}://127.0.0.1:8080 `), `${protocol}://127.0.0.1:8080`);
  }
  assert.equal(parseUpstreamProxyUrl(undefined), undefined);
  assert.equal(parseUpstreamProxyUrl("   "), undefined);
  assert.throws(() => parseUpstreamProxyUrl("ftp://test-secret@example.com:21"), (error: Error) =>
    /Unsupported proxy protocol/.test(error.message) && !error.message.includes("test-secret"));
  assert.throws(() => parseUpstreamProxyUrl("http://test-secret@:bad"), (error: Error) =>
    /Invalid upstream proxy URL/.test(error.message) && !error.message.includes("test-secret"));
  assert.throws(() => parseUpstreamProxyUrl("http://a\nb"), /must not contain newlines/i);
});

test("fixed connection test and request-bound proxy use the same transport; explicit direct overrides a pin", async () => {
  const seen: string[] = [];
  const upstream = await listen(http.createServer((req, res) => {
    seen.push(req.url ?? "");
    res.end("fixture");
  }));
  const proxy = await listenProxy(upstream.port);
  const scoped = createUpstreamFetchController();
  const pinned = createUpstreamFetchController(proxy.url);
  const deadline = AbortSignal.timeout(2_000);
  try {
    const headers = { method: "POST", body: "fixture", signal: deadline };
    assert.equal(await (await pinned.fetch(`${upstream.url}/probe`, headers)).text(), "fixture");
    assert.equal(proxy.requests.length, 1);
    assert.equal(await (await scoped.fetch(`${upstream.url}/generation`, {
      ...headers, [UPSTREAM_PROXY_URL]: proxy.url,
    } as RequestInit)).text(), "fixture");
    assert.equal(proxy.requests.length, 2);
    assert.equal(await (await pinned.fetch(`${upstream.url}/explicit-direct`, {
      ...headers, [UPSTREAM_PROXY_URL]: undefined,
    } as RequestInit)).text(), "fixture");
    assert.equal(await (await scoped.fetch(new Request(`${upstream.url}/default-direct`, headers))).text(), "fixture");
    assert.equal(proxy.requests.length, 2);
    assert.deepEqual(seen, ["/probe", "/generation", "/explicit-direct", "/default-direct"]);
  } finally {
    scoped.close();
    pinned.close();
    proxy.close();
    upstream.close();
  }
});

test("a refused proxy never retries directly or exposes its URL or password", async () => {
  let directCalls = 0;
  const upstream = await listen(http.createServer((_req, res) => { directCalls++; res.end("unexpected"); }));
  const deny = await listenProxy(upstream.port, true);
  const proxy = new URL(deny.url);
  proxy.username = "fixture-user";
  proxy.password = "fixture-secret";
  const controller = createUpstreamFetchController(proxy.href);
  try {
    await assert.rejects(controller.fetch(upstream.url, { signal: AbortSignal.timeout(2_000) }), {
      message: /^Upstream proxy (?:fetch|authentication) failed\.$/,
    });
    assert.equal(deny.requests.length, 1);
    assert.equal(directCalls, 0);
  } finally {
    controller.close();
    deny.close();
    upstream.close();
  }
});

const provider = (
  id: string,
  baseUrl: string,
  upstreamKind: GatewayProvider["upstreamKind"],
  upstreamProxyUrl?: string,
): GatewayProvider => ({
  id, name: id, baseUrl, upstreamKind, apiKey: "fixture-key", upstreamModelId: "m", models: ["m"],
  ...(upstreamProxyUrl ? { upstreamProxyUrl } : {}),
});

const fixtureResponses = JSON.stringify({
  id: "response-fixture", object: "response", status: "completed", model: "m", output: [],
});
const messages = [{ role: "user", content: "fixture" }];

test("gateway uses same-origin providers' own proxies, keeps no-proxy requests direct, and pins dynamic counting", async () => {
  const upstreamPaths: string[] = [];
  const upstream = await listen(http.createServer((req, res) => {
    upstreamPaths.push(req.url ?? "");
    req.resume();
    res.setHeader("content-type", "application/json");
    if (req.url === "/count" || req.url === "/v1/messages/count_tokens") return res.end('{"input_tokens":1}');
    if (req.url === "/v1/messages") return res.end('{"id":"message-fixture","type":"message","content":[],"model":"m","stop_reason":"end_turn"}');
    if (req.url === "/v1/chat/completions") return res.end('{"id":"chat-fixture","choices":[{"message":{"content":"ok"}}]}');
    if (req.url === "/v1/responses/compact") return res.end('{"output":[{"type":"compaction","encrypted_content":"fixture"}]}');
    return res.end(fixtureResponses);
  }));
  const [proxyA, proxyB, proxyUnused] = await Promise.all(
    [listenProxy(upstream.port), listenProxy(upstream.port), listenProxy(upstream.port, true)],
  );
  const a = provider("a", upstream.url, "responses", proxyA.url);
  const b = provider("b", upstream.url, "openai-chat", proxyB.url);
  const c = provider("c", upstream.url, "anthropic-messages", proxyA.url);
  const direct = provider("direct", upstream.url, "openai-chat");
  const gateway = await startEcoGateway({
    host: "127.0.0.1", port: 0, providers: [a, direct, b, c],
    countInputTokens: async ({ fetcher, signal }) => {
      const response = await fetcher(`${upstream.url}/count`, { signal });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).input_tokens, 1);
      return { tokens: 1, precision: "provider_exact", source: "fixture" };
    },
  }, { onLog: () => {} });
  const hit = async (route: GatewayProvider, face: string, body: Record<string, unknown>) => {
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/${face}`, {
      method: "POST",
      headers: {
        [GATEWAY_PROVIDER_ID_HEADER]: route.id,
        [GATEWAY_UPSTREAM_KIND_HEADER]: route.upstreamKind,
        "x-eco-upstream-proxy-url": proxyUnused.url,
      },
      body: JSON.stringify({ model: "m", ...body }),
      signal: AbortSignal.timeout(3_000),
    });
    await response.text();
    assert.equal(response.status, 200);
  };
  try {
    await hit(a, "responses", { input: "test" });
    assert(proxyA.requests.length > 0);
    assert.equal(proxyB.requests.length, 0);
    await hit(b, "chat/completions", { messages });
    assert(proxyB.requests.length > 0);
    const routeHits = [proxyA.requests.length, proxyB.requests.length];
    await hit(direct, "chat/completions", { messages });
    assert.deepEqual([proxyA.requests.length, proxyB.requests.length], routeHits);
    await hit(c, "messages", { messages, max_tokens: 128 });
    await hit(c, "messages/count_tokens", { messages });
    await hit(a, "responses/compact", { input: "test" });
    gateway.setProviders([a, c, direct, { ...b, modelContextTokens: { m: 128_000 } }]);
    await hit(b, "chat/completions", { messages });
    assert.deepEqual(upstreamPaths, [
      "/v1/responses", "/v1/chat/completions", "/v1/chat/completions", "/v1/messages",
      "/v1/messages/count_tokens", "/v1/responses/compact", "/count", "/v1/chat/completions",
    ]);
    assert.deepEqual(proxyA.paths, ["/v1/responses", "/v1/messages", "/v1/messages/count_tokens", "/v1/responses/compact"]);
    assert.deepEqual(proxyB.paths, ["/v1/chat/completions", "/count", "/v1/chat/completions"]);
    assert.equal(proxyUnused.requests.length, 0);
  } finally {
    gateway.stop();
    proxyA.close();
    proxyB.close();
    proxyUnused.close();
    upstream.close();
  }
});

test("a scoped candidate respects the selected account proxy, and disabled account proxy never inherits", async () => {
  let upstreamCalls = 0;
  const upstream = await listen(http.createServer((req, res) => {
    upstreamCalls++;
    req.resume();
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`event: response.completed\ndata: ${JSON.stringify({
      type: "response.completed", response: JSON.parse(fixtureResponses),
    })}\n\n`);
  }));
  const [providerProxy, accountProxy] = await Promise.all([listenProxy(upstream.port), listenProxy(upstream.port)]);
  const scoped: GatewayProvider = {
    ...provider("candidate", upstream.url, "responses", providerProxy.url),
    authMethod: "chatgpt_subscription",
  };
  const gateway = await startEcoGateway({
    host: "127.0.0.1", port: 0, providers: [],
    resolveCredential: async ({ request }) => {
      const account = request?.headers.get("x-eco-oauth-account-id");
      return {
        accessToken: "fixture-access",
        ...(account === "custom" ? { upstreamProxyUrl: accountProxy.url } : {}),
        ...(account === "direct" ? { upstreamProxyUrl: undefined } : {}),
      };
    },
  }, { embedded: true, onLog: () => {} });
  const hit = async (account: string) => {
    const res = await gateway.handleRequest(new Request("http://127.0.0.1/v1/responses", {
      method: "POST",
      headers: { [GATEWAY_PROVIDER_ID_HEADER]: scoped.id, "x-eco-oauth-account-id": account },
      body: JSON.stringify({ model: "m", input: [], store: false, stream: true }),
      signal: AbortSignal.timeout(2_000),
    }), scoped);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /response.completed/);
  };
  try {
    await hit("custom");
    assert.deepEqual(accountProxy.paths, ["/v1/responses"]);
    assert.deepEqual(providerProxy.paths, []);
    await hit("direct");
    assert.deepEqual(accountProxy.paths, ["/v1/responses"]);
    assert.deepEqual(providerProxy.paths, []);
    await hit("legacy");
    assert.deepEqual(providerProxy.paths, ["/v1/responses"]);
    assert.equal(upstreamCalls, 3);
  } finally {
    gateway.stop();
    providerProxy.close();
    accountProxy.close();
    upstream.close();
  }
});

test("direct controller ignores an explicitly installed process proxy", async () => {
  const { getGlobalDispatcher, setGlobalDispatcher, ProxyAgent } = await import("undici/index.js");
  const upstream = await listen(http.createServer((_req, res) => res.end("fixture")));
  const trap = await listenProxy(upstream.port, true);
  const prior = getGlobalDispatcher();
  const processProxy = new ProxyAgent(trap.url);
  const controller = createUpstreamFetchController();
  try {
    setGlobalDispatcher(processProxy);
    const result = await controller.fetch(upstream.url, { signal: AbortSignal.timeout(2_000) });
    assert.equal(await result.text(), "fixture");
    assert.deepEqual(trap.requests, []);
  } finally {
    setGlobalDispatcher(prior);
    await processProxy.destroy();
    controller.close();
    trap.close();
    upstream.close();
  }
});

test("cancelling a proxied request closes the loopback upstream rather than trying a different route", async () => {
  const started = Promise.withResolvers<void>();
  const disconnected = Promise.withResolvers<void>();
  let calls = 0;
  const upstream = await listen(http.createServer((req, res) => {
    calls++;
    req.resume();
    res.once("close", () => { if (!res.writableFinished) disconnected.resolve(); });
    started.resolve();
  }));
  const proxy = await listenProxy(upstream.port);
  const route = provider("cancel", upstream.url, "openai-chat", proxy.url);
  const gateway = await startEcoGateway({ host: "127.0.0.1", port: 0, providers: [route] }, { onLog: () => {} });
  const signal = new AbortController();
  const deadline = AbortSignal.timeout(2_000);
  const wait = (promise: Promise<void>) => Promise.race([
    promise, once(deadline, "abort").then(() => { throw deadline.reason; }),
  ]);
  try {
    const pending = fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: "POST", signal: signal.signal,
      headers: { [GATEWAY_PROVIDER_ID_HEADER]: route.id },
      body: JSON.stringify({ model: "m", messages }),
    });
    const cancelled = assert.rejects(pending, { name: "AbortError" });
    // Interrupted fixture cleanup can abort pending too; avoid an unhandled rejection.
    void cancelled.catch(() => {});
    await wait(started.promise);
    assert.deepEqual(proxy.paths, ["/v1/chat/completions"]);
    signal.abort();
    await cancelled;
    await wait(disconnected.promise);
    assert.equal(calls, 1);
    assert.deepEqual(proxy.paths, ["/v1/chat/completions"]);
  } finally {
    signal.abort();
    gateway.stop();
    proxy.close();
    upstream.close();
  }
});
