import { test } from "bun:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGatewayFetchHandler, type EcoGatewayServer } from "@eco/gateway";
import { CodexAppServerClient, CodexTurnRouteRegistry, buildCodexGatewayModelAlias,
  buildCodexModelProviderSlug, resumeCodexThread } from "@eco/runtime";
import { buildCodexGatewayProviderTomlLines } from "../../../packages/runtime/src/codex-config-sync";
import { resolveCandidateModelRequestRoute } from "../src/main/candidate-model-request-route";
import { CODEX_PROJECT_GATEWAY_HEADER, CodexProjectGatewayRoutes } from "../src/main/codex-project-gateway-routes";
import { loadCodexReasoningKey } from "../src/main/codex-reasoning-key";
import { startEcoSdkBridge } from "../src/main/eco-sdk-bridge";
import { projectSubagentEndpointFingerprint } from "../src/main/project-subagent-runtime";

test("the protected-reasoning verifier survives a fresh process without storing any provider/session data", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mori-reasoning-local-key-"));
  try {
    const concurrent = await Promise.all([loadCodexReasoningKey(dir), loadCodexReasoningKey(dir)]);
    assert.equal(concurrent[0]?.length, 32);
    assert.deepEqual(concurrent[0], concurrent[1]);
    assert.deepEqual(await loadCodexReasoningKey(dir), readFileSync(path.join(dir, "codex-reasoning-key.v1")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const ORIGIN = "offline-protected-reasoning-from-ordinary";
const SCOPED = "offline-protected-reasoning-before-tool";
for (const version of ["v1", "v2"]) test.skipIf(process.env.ECO_CODEX_REAL_APP_SERVER_TEST !== "1")(
  `Codex 0.180.0 ${version}: Anthropic reasoning survives an ordinary turn, enabling independent roles and a real tool result`,
  async () => {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mori-protected-reasoning-native-")));
    const cx = path.join(dir, "codex"), home = path.join(dir, "home"), ws = path.join(dir, "work");
    for (const sub of [cx, home, ws]) mkdirSync(sub);
    const image = path.join(ws, "fictional-pixel.png");
    writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAEElEQVR4nGP4z8AAQQxYWACPjgj4kWPEuQAAAABJRU5ErkJggg==", "base64"));
    const rootProvider = "local-fixture-anthropic", model = version === "v1" ? "gpt-5.2-codex" : "gpt-6.2-sol";
    const candidateId = "cand-12345678-1234-4567-9876-123456789abc";
    const mainAlias = buildCodexGatewayModelAlias(rootProvider, model, "anthropic", candidateId);
    const slug = buildCodexModelProviderSlug(rootProvider);
    const gatewayProvider = { id: rootProvider, name: "Fixture", apiCompat: "anthropic" as const,
      defaultModel: model, baseUrl: "https://local-fixture-anthropic.invalid", requestPath: "", version: "v1",
      enabled: true, upstreamKind: "anthropic-messages" as const, upstreamModelId: model, models: [model], apiKey: "offline-key",
      authMethod: "api_key" as const };
    const candidate = { id: candidateId, providerId: rootProvider, modelId: model, baseUrl: gatewayProvider.baseUrl,
      requestPath: "", version: "v1", apiCompat: gatewayProvider.apiCompat, capabilities: ["chat"] };
    const registry = new CodexTurnRouteRegistry(), scopes = new CodexProjectGatewayRoutes();
    const currentMain = { providerId: rootProvider, modelId: model, wireModel: mainAlias, apiCompat: candidate.apiCompat,
      candidateId, endpointFingerprint: projectSubagentEndpointFingerprint(candidate as any) };
    const independent = { ...currentMain, providerId: "unused-independent-fixture", modelId: "unused-independent-model" };
    const key = await loadCodexReasoningKey(dir);
    const actualUpstream: any[] = [], requests: Array<{ body: any; actor?: string }> = [];
    let root = "", phase = "ordinary", sequence = 0;
    const outEvents = (blocks: object[]) => {
      const msg = { type: "message", id: "msg_fixture_" + ++sequence, role: "assistant", model, content: [], usage: { input_tokens: 16 } };
      const frames = [{ type: "message_start", message: msg },
        ...blocks.flatMap((block, index) => [
          { type: "content_block_start", index, content_block: block },
          { type: "content_block_stop", index },
        ]),
        { type: "message_delta", delta: { stop_reason: blocks.some(b => (b as any).type === "tool_use") ? "tool_use" : "end_turn" },
          usage: { output_tokens: 6 } },
        { type: "message_stop" }];
      return new Response(frames.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream" } });
    };
    const handle = createGatewayFetchHandler({ host: "127.0.0.1", port: 0, providers: [gatewayProvider], codexReasoningKey: key },
      (async (url, init) => {
        assert.equal(String(url), gatewayProvider.baseUrl + "/v1/messages");
        const body = JSON.parse(String(init?.body));
        actualUpstream.push({ phase, body, redirect: init?.redirect });
        if (phase === "ordinary") return outEvents([{ type: "redacted_thinking", data: ORIGIN }, { type: "text", text: "Ordinary done." }]);
        if (actualUpstream.filter(call => call.phase === "scoped").length === 1) {
          const tool = body.tools.find((t: { name: string }) => t.name.endsWith("view_image"));
          assert(tool, "the pinned Codex should expose its read-only image tool");
          return outEvents([{ type: "redacted_thinking", data: SCOPED },
            { type: "tool_use", id: "toolu_fixture", name: tool.name, input: { path: image } }]);
        }
        return outEvents([{ type: "text", text: "Real tool loop with its protected state completed." }]);
      }) as typeof fetch, () => {});
    const gateway: EcoGatewayServer = {
      port: 0, stop() {}, getProviders: () => [gatewayProvider], setProviders() {}, setCredentialResolver() {}, setCredentialReporter() {},
      async handleRequest(request, ...args) {
        if (request.method === "POST") requests.push({ body: await request.clone().json(), actor: args[2]?.verifiedReasoningThreadId });
        return handle(request, ...args);
      },
    };
    const nativeThreads = { getEcoThreadId: (native: string) => native === root ? "fixture-eco-thread" : undefined,
      getThreadAttribution: () => undefined };
    const bridge = await startEcoSdkBridge("127.0.0.1", 0, { gateway, onLog: () => {},
      getTurnRouteRegistry: () => registry, resolveEcoThreadIdFromCodex: nativeThreads.getEcoThreadId,
      resolveCandidateModel: id => resolveCandidateModelRequestRoute({
        getCandidateModel: () => candidate as any, getProviderWithSecret: () => gatewayProvider as any,
      }, id),
      admitCodexProjectRoute: input => scopes.admit({ ...input, threads: nativeThreads, revision: () => 1,
        matchesHostTurn: (id, turnId) => id === root && registry.peek(id, turnId)?.aliasModelId === mainAlias,
      }),
    });
    let child: ReturnType<typeof spawn> | undefined, client: CodexAppServerClient | undefined;
    let lease: ReturnType<typeof scopes.begin> | undefined;
    try {
      const base = `http://127.0.0.1:${bridge.port}/v1`;
      writeFileSync(path.join(cx, "config.toml"), [
        `model_provider = "${slug}"`, `openai_base_url = "${base}"`, "check_for_update_on_startup = false",
        "thread_unload_delay_secs = 0", "[analytics]", "enabled = false", "[feedback]", "enabled = false",
        ...buildCodexGatewayProviderTomlLines(rootProvider, { gatewayBaseUrl: base, streamIdleTimeoutMs: 5_000, remoteCompaction: "unsupported" }),
      ].join("\n"));
      child = spawn(process.env.CODEX_EXECUTABLE ?? path.resolve(import.meta.dir, "../node_modules/.bin/codex"),
        ["app-server", "--stdio"], { cwd: ws, stdio: ["pipe","pipe","pipe"], env: {
          PATH: process.env.PATH, HOME: home, USER: "fixture", CODEX_HOME: cx, RUST_LOG: "error",
          HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "http://127.0.0.1:1",
          NO_PROXY: "localhost,127.0.0.1",
        } });
      child.stderr?.resume();
      client = CodexAppServerClient.attachToProcess(child, { timeoutMs: 8_000 });
      const c = client;
      assert.match((await c.initialize()).userAgent ?? "", /0\.180\.0/);
      const completed = new Map<string, any>();
      c.addNotificationHandler((method, payload: any) => {
        if (payload.threadId !== root || !payload.turn?.id) return;
        if (method === "turn/started") {
          registry.register(root, payload.turn.id, { aliasModelId: mainAlias, providerId: rootProvider,
            upstreamModelId: model, apiCompat: candidate.apiCompat });
          scopes.noteNativeTurn(c, root, payload.turn.id, false);
          scopes.notifyHostEvidence("fixture-eco-thread");
        }
        if (method === "turn/completed") {
          scopes.noteNativeTurn(c, root, payload.turn.id, true);
          completed.set(payload.turn.id, payload.turn);
        }
      });
      const start = await c.request<{ thread: { id: string } }>("thread/start", { cwd: ws, model: mainAlias,
        modelProvider: slug, config: { thread_unload_delay_secs: 0 } });
      root = start.thread.id;
      const turn = async (text: string) => {
        const { turn } = await c.request<{ turn: { id: string } }>("turn/start", { threadId: root, model: mainAlias,
          approvalPolicy: "never", sandboxPolicy: { type: "readOnly" }, input: [{ type: "text", text }] });
        for (let i = 0; i < 200 && !completed.has(turn.id); i++) await Bun.sleep(25);
        assert.equal(completed.get(turn.id)?.status, "completed", JSON.stringify({
          result: completed.get(turn.id)?.error, counts: actualUpstream.length,
          historyTypes: requests.map(({ body }) => body.input?.map((item: any) => item.type)),
        }));
      };
      await turn("Ordinary synthetic turn.");
      assert.equal(requests[0]?.actor, root);
      assert.equal(actualUpstream.length, 1);
      phase = "scoped";
      lease = scopes.begin("fixture-eco-thread", { revision: 1, main: currentMain, agents: { reviewer: independent } });
      lease.setOwner(c);
      const resumed = await resumeCodexThread(c, { threadId: root, cwd: ws, model: mainAlias, modelProvider: slug,
        requireSameThreadForConfig: true, config: { thread_unload_delay_secs: 0,
          features: { multi_agent: true, multi_agent_v2: version === "v2" },
          model_providers: { [slug]: { request_max_retries: 0, stream_max_retries: 0,
            http_headers: { [CODEX_PROJECT_GATEWAY_HEADER]: lease.token } } },
        },
      });
      assert.equal(resumed.thread.id, root);
      await turn("Run the synthetic read-only image tool.");
      assert.equal(actualUpstream.length, 3);
      assert(requests.every(r => r.actor === root));
      assert(requests[1]?.body.input.some((i: any) =>
        i.type === "reasoning" && i.encrypted_content?.startsWith("mori:anthropic-reasoning:v1:")));
      assert(JSON.stringify(actualUpstream[1]?.body.messages).includes(ORIGIN));
      const toolLoop = JSON.stringify(actualUpstream[2]?.body.messages);
      assert(toolLoop.includes(SCOPED) && toolLoop.includes("tool_result") && toolLoop.includes("base64"));
      assert(!toolLoop.includes("mori:anthropic-reasoning:v1:"));
      assert(actualUpstream.slice(1).every(r => r.redirect === "error"));
    } finally {
      lease?.release(); client?.close();
      if (child && child.exitCode === null && child.signalCode === null) {
        const ended = once(child, "exit"); child.kill("SIGTERM"); await ended;
      }
      bridge.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 18_000);
