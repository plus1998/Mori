import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { testSavedCandidateConnection } from "../src/main/candidate-connection-test";
import { embeddings } from "../src/main/embedding-client";
import { OperatorStore } from "../src/main/operator-store";
import { listProviderUpstreamModels, testProviderConnection } from "../src/main/provider-models";
import { ProviderStore } from "../src/main/provider-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";

const noMedia = { resolve(): never { throw new Error("Expected an embedding, not a media route"); } };

for (const scope of ["global", "provider"]) {
  test("local embedding discovery, probes and memory/document requests bypass the " + scope + " proxy", async () => {
    let proxyConnections = 0;
    const proxy = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { open(socket) { proxyConnections++; socket.end(); }, data() {} },
    });
    const proxyUrl = "http://127.0.0.1:" + proxy.port;
    const calls: string[] = [];
    const api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        calls.push(path);
        if (path === "/v1/models") return Response.json({ data: [{ id: "vec" }] });
        if (path !== "/v1/embeddings") return new Response(null, { status: 404 });
        const { input } = await request.json() as { input: string | string[] };
        if (input === "redirect") return Response.redirect(proxyUrl, 307);
        return Response.json({ data: [input].flat().map((_, index) => ({ index, embedding: [1, 2] })) });
      },
    });
    const db = new DatabaseSync(":memory:");
    const providers = new ProviderStore(db, testProviderCodec);
    providers.initialize();
    const memory = new OperatorStore(":memory:", testProviderCodec, false, (id, model, url) => {
      const saved = providers.resolveEmbeddingProvider(id, model, url);
      return { apiKey: saved.apiKey, proxyUrl: saved.proxyUrl || proxyUrl };
    });
    // A process-wide transport may itself be proxied, even without a Mori override.
    const originalFetch = globalThis.fetch;
    let inheritedCalls = 0;
    globalThis.fetch = (async () => {
      inheritedCalls++;
      throw new Error("Unexpected use of the process-wide fetch");
    }) as typeof fetch;
    try {
      const provider = providers.saveProvider({
        name: "Local", baseUrl: api.url.origin, enabled: true, defaultModel: "", apiCompat: "openai_embeddings",
        ...(scope === "provider" ? { upstreamProxyUrl: proxyUrl, apiKey: "fixture-key" } : {}),
      });
      const providerId = provider.id;
      const candidate = providers.saveCandidateModel({ providerId, modelId: "vec", endpointId: "default" });
      const globalProxyUrl = scope === "global" ? proxyUrl : undefined;
      const options = providers.listEmbeddingModels();
      expect(options).toHaveLength(1);
      expect(await listProviderUpstreamModels(providers, { providerId }, undefined, globalProxyUrl))
        .toEqual({ ok: true, models: [{ id: "vec" }] });
      expect(await testProviderConnection(providers, { providerId, defaultModel: "vec" }, fetch, undefined, globalProxyUrl))
        .toEqual({ ok: true, reply: "Embedding · 2" });
      expect(await testSavedCandidateConnection(providers, noMedia, candidate.id, { globalProxyUrl }))
        .toEqual({ ok: true, reply: "Embedding · 2" });
      await memory.mem0.configure(options[0]!);
      const client = memory.mem0.embeddingClient(new AbortController().signal);
      expect(await client.embedQuery("query")).toEqual([1, 2]);
      expect(await client.embedDocuments(["a", "b"])).toEqual([[1, 2], [1, 2]]);
      await expect(client.embedQuery("redirect")).rejects.toThrow();
      expect(calls).toEqual(["/v1/models", ...Array(6).fill("/v1/embeddings")]);
      expect(proxyConnections).toBe(0);
      expect(inheritedCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
      memory.close();
      db.close();
      api.stop(true);
      proxy.stop(true);
    }
  });
}

test("only canonical loopback targets bypass the configured proxy; no fallback for remote lookalikes", async () => {
  let directCalls = 0;
  const direct = (async (_input, init) => {
    directCalls++;
    expect(init?.redirect).toBe("error");
    return Response.json({ data: [{ index: 0, embedding: [1] }] });
  }) as typeof fetch;
  const probe = (host: string) => embeddings(
    { baseURL: "http://" + host + ":8900/v1", model: "vec", dimension: 1 },
    // An invalid proxy fails before any socket opens if the target is not local.
    () => ({ apiKey: "", proxyUrl: "unsupported://proxy.invalid" }),
    new AbortController().signal,
    direct,
  ).embedQuery("Mori");
  const local = ["LOCALHOST", "localhost.", "127.0.0.1", "127.0.0.2", "127.1", "[::1]", "[::ffff:127.0.0.1]"];
  for (const host of local) expect(await probe(host)).toEqual([1]);
  for (const host of ["localhost.example.invalid", "127.0.0.1.example.invalid", "192.168.0.1", "[::2]"]) {
    await expect(probe(host)).rejects.toThrow("Unsupported proxy protocol");
  }
  expect(directCalls).toBe(local.length);
});
