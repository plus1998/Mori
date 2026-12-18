import { test } from "bun:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCodexTurnMetadataHeader } from "@eco/gateway";
import { buildCodexGatewayModelAlias, buildCodexModelProviderSlug, CodexAppServerClient,
  resumeCodexThread, syncEcoCodexHooks, syncOrchestrationAgentsToCodexRoles } from "@eco/runtime";
import { buildCodexGatewayProviderTomlLines } from "../../../packages/runtime/src/codex-config-sync";
import { dequeueCodexSpawnPayloadMatchingSync } from "../../../packages/runtime/src/codex-spawn-role-queue";
import { CodexProjectTurnAuthority } from "../src/main/codex-project-subagents";
import { CODEX_PROJECT_GATEWAY_HEADER, CodexProjectGatewayRoutes } from "../src/main/codex-project-gateway-routes";
import { createProjectSubagentTurnGate } from "../src/main/project-subagent-turn-gate";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";

type Phase = "independent" | "ordinary" | "follow-main";

// Real pinned App Server, entirely loopback. No provider credential or user state.
for (const v2 of [false, true]) test.skipIf(process.env.ECO_CODEX_REAL_APP_SERVER_TEST !== "1")(
  `V${v2 ? 2 : 1}: independent API role → all off → same thread @ follow-main`, async () => {
    const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mori-codex-reactivate-")));
    const cx = path.join(tmp, "codex"), home = path.join(tmp, "home"), ws = path.join(tmp, "ws");
    for (const dir of [cx, home, ws]) mkdirSync(dir);
    const rootModel = v2 ? "gpt-6.2-sol" : "gpt-5.2-codex", otherModel = v2 ? "gpt-6.1-terra" : "gpt-5.1-codex";
    const mainProvider = "fixture-A", otherProvider = "fixture-B";
    const modelRef = (providerId: string, modelId: string) => ({ providerId, modelId, apiCompat: "openai_responses" as const });
    const rootRef = modelRef(mainProvider, rootModel), otherRef = modelRef(otherProvider, otherModel);
    const actor = (ref: ReturnType<typeof modelRef>) => ({ ...ref,
      wireModel: buildCodexGatewayModelAlias(ref.providerId, ref.modelId, ref.apiCompat) });
    const main = actor(rootRef), independent = actor(otherRef);
    const provider = buildCodexModelProviderSlug(mainProvider);
    const registry = new CodexProjectGatewayRoutes({ proofTimeoutMs: 3_000 });
    const authority = new CodexProjectTurnAuthority();
    let phase: Phase = "independent", revision = 1, root = "", serial = 0, parentRequests = 0;
    let lease: ReturnType<typeof registry.begin> | undefined;
    let releaseGate: (() => void) | undefined;
    let pendingUserText: string | undefined;
    let attemptWithoutMention = false;
    const hostTurns = new Set<string>();
    const completed = new Set<string>();
    const accepted: Array<{ phase: Phase; threadId: string; providerId: string; modelId: string; child: boolean }> = [];
    const independentRequest: { headers?: Headers; model?: string } = {};
    const ordinaryWithoutChild = "Ordinary follow-up (no role selected).";
    const selected = "Use SubAgents「Reviewer」: Check whether this synthetic fixture is correct?";
    const stableId = "reviewer-fixture-role";
    const threads = {
      getEcoThreadId: (id: string) => id === root ? "eco-fixture" : undefined,
      getThreadAttribution: (id: string) => children.get(id),
    };
    const children = new Map<string, { parentThreadId: string; agentRole: string; spawnCallId: string }>();
    const admit = (headers: Headers, model: string, signal: AbortSignal) => registry.admit({
      token: headers.get(CODEX_PROJECT_GATEWAY_HEADER), headers, model, signal, threads,
      revision: () => revision,
      matchesHostTurn: (id, turn, actor) => id === root && hostTurns.has(turn) && actor.wireModel === main.wireModel,
      matchesOrdinaryMainTurn: (id, turn, wire) => id === root && hostTurns.has(turn) && wire === main.wireModel,
    });
    const gateway = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      const pathname = new URL(req.url).pathname;
      if (pathname.endsWith("/models")) return Response.json({ models: [] });
      if (req.method !== "POST" || !pathname.endsWith("/responses")) return new Response(null, { status: 426 });
      const raw = new Uint8Array(await req.arrayBuffer());
      const body = JSON.parse(new TextDecoder().decode(
        req.headers.get("content-encoding") === "zstd" ? Bun.zstdDecompressSync(raw) : raw,
      ));
      const meta = parseCodexTurnMetadataHeader(req.headers);
      const admission = await admit(req.headers, body.model, req.signal);
      if (!meta || admission.kind === "denied") return Response.json({ error: { message: "Fixture admission denied" } }, { status: 403 });
      const child = Boolean(meta.parentThreadId);
      if (admission.kind !== "bound") {
        assert(!child, "ordinary traffic never admits a child");
        assert.equal(body.model, main.wireModel);
        assert.equal(phase, "ordinary");
      } else assert.equal(admission.child, child);
      const physical = admission.kind === "bound" ? admission.actor : main;
      accepted.push({ phase, threadId: meta.threadId, providerId: physical.providerId, modelId: physical.modelId, child });
      if (child && phase === "independent") {
        independentRequest.headers = new Headers(req.headers);
        independentRequest.model = body.model;
      }
      const id = ++serial;
      const text = (message: string) => ({ type: "message", id: "m" + id, role: "assistant", status: "completed",
        content: [{ type: "output_text", text: message, annotations: [] }] });
      let output: object[];
      if (child || (phase === "ordinary" && !attemptWithoutMention))
        output = [text(child ? "SYNTHETIC_CHILD_OK" : "SYNTHETIC_ORDINARY_OK")];
      else if (parentRequests++ === 0) output = [{
        type: "function_call", name: "spawn_agent", namespace: v2 ? "collaboration" : "multi_agent_v1",
        id: "fc_" + id, call_id: "spawn_" + id, arguments: JSON.stringify({
          agent_type: "reviewer", task_name: "review_" + phase.replace("-", "_"),
          message: "Inspect the fixture.", fork_turns: "none",
        }), status: "completed",
      }];
      else output = [text("SYNTHETIC_PARENT_OK")];
      const response = { id: "resp_" + id, model: body.model, object: "response", status: "completed", output,
        usage: { input_tokens: 10, output_tokens: 3, total_tokens: 13 } };
      const events = [{ type: "response.created", response: { ...response, status: "in_progress", output: [] } },
        ...output.map((item, output_index) => ({ type: "response.output_item.done", item, output_index })),
        { type: "response.completed", response }];
      return new Response(events.map((e, sequence_number) => `event: ${e.type}\ndata: ${JSON.stringify({ ...e, sequence_number })}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream" } });
    } });
    let native: ReturnType<typeof spawn> | undefined;
    let client: CodexAppServerClient | undefined;
    try {
      const templates = createBuiltInAgentTemplates();
      const template = templates.find(item => item.name === "Reviewer")!;
      function prepare(ref: typeof rootRef) {
        const role = { agentKey: "reviewer", templateId: template.id, modelRef: ref,
          tools: template.defaultTools, skills: [], mcpServers: [], enabled: true };
        return syncOrchestrationAgentsToCodexRoles({ codexHomeDir: cx, templates, orchestration: {
          mainAgent: { ...role, agentKey: "main", templateId: "main", modelRef: rootRef },
          strategy: { kind: "autonomous" }, agents: [role],
        } as any });
      }
      const initial = await prepare(otherRef);
      const followed = await prepare(rootRef);
      const bridge = await syncEcoCodexHooks({ codexHomeDir: cx, enableSpawnAgent: true });
      const firstGate = await authority.prepare(cx, initial.roles);
      const followGate = await authority.prepare(cx, followed.roles);
      const base = `http://127.0.0.1:${gateway.port}/v1`;
      writeFileSync(path.join(cx,"config.toml"), [
        `model_provider = "${provider}"`, `openai_base_url = "${base}"`, "check_for_update_on_startup = false",
        "thread_unload_delay_secs = 0", "[analytics]", "enabled = false", "[feedback]", "enabled = false",
        ...buildCodexGatewayProviderTomlLines(mainProvider, { gatewayBaseUrl: base, streamIdleTimeoutMs: 5_000, remoteCompaction: "v2" }),
        "[features]", "hooks = true", "multi_agent = true", `multi_agent_v2 = ${v2}`,
        "[agents]", "max_depth = 1", "max_threads = 8", bridge.trustTomlBlock,
      ].join("\n"));
      native = spawn(process.env.CODEX_EXECUTABLE ?? path.resolve(import.meta.dir,"../node_modules/.bin/codex"),
        ["app-server","--stdio"], { cwd: ws, stdio: ["pipe","pipe","pipe"], env: {
          PATH: process.env.PATH, HOME: home, USER: "fixture", CODEX_HOME: cx, RUST_LOG: "error",
          HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "http://127.0.0.1:1",
          NO_PROXY: "localhost,127.0.0.1",
        } });
      native.stderr?.resume();
      client = CodexAppServerClient.attachToProcess(native, { timeoutMs: 8_000 });
      const c = client;
      assert.match((await c.initialize()).userAgent ?? "", /0\.177\.4/);
      const scoped = (synced: Awaited<ReturnType<typeof prepare>>, guard: typeof firstGate, nonce: string) => ({
        ...synced.threadConfig, thread_unload_delay_secs: 0, hooks: guard.hooks,
        model_providers: { [provider]: { request_max_retries: 0, stream_max_retries: 0,
          http_headers: { [CODEX_PROJECT_GATEWAY_HEADER]: nonce } } },
      });
      const readNative = () => c.request<{thread: { id: string; turns: Array<{id: string}> }}>("thread/read", { threadId: root, includeTurns: true });
      const off = c.addNotificationHandler((method, obj: any) => {
        if ((method === "turn/started" || method === "turn/completed") && obj.threadId && obj.turn?.id) {
          const done = method === "turn/completed";
          registry.noteNativeTurn(c, obj.threadId, obj.turn.id, done);
          if (done) completed.add(obj.turn.id);
          else if (obj.threadId === root) {
            hostTurns.add(obj.turn.id);
            registry.notifyHostEvidence("eco-fixture");
            if (pendingUserText && lease) {
              const grant = createProjectSubagentTurnGate({
                userText: pendingUserText, pickedRoleId: stableId,
                roles: [{ roleId: "reviewer", selectionId: stableId }],
              });
              const currentLease = lease;
              releaseGate = authority.bind(root, obj.turn.id, grant, undefined, (role, callId) =>
                currentLease.recordAuthorizedSpawn({ parentId: root, parentTurnId: obj.turn.id, owner: c, role, callId }));
            }
          }
        }
        const item = obj?.item;
        const childId = item?.type === "collabAgentToolCall" && item.tool === "spawnAgent" ? item.receiverThreadIds?.[0]
          : item?.type === "subAgentActivity" && item.kind === "started" ? item.agentThreadId : undefined;
        if (childId && obj.threadId === root && !children.has(childId)) {
          const receipt = dequeueCodexSpawnPayloadMatchingSync(cx, { toolUseId: item.id, sessionId: obj.threadId, turnId: obj.turnId, projectOnly: true });
          assert.equal(receipt?.agentRole, "reviewer");
          const evidence = { parentThreadId: root, agentRole: "reviewer", spawnCallId: item.id };
          children.set(childId, evidence);
          registry.noteChildAttribution(childId, evidence, obj.turnId);
        }
      });
      const wait = async (check: () => boolean) => {
        for (let i = 0; i < 180; i++) { if (check()) return; await Bun.sleep(25); }
        throw new Error("Native fixture timed out: " + JSON.stringify({ phase, accepted }));
      };
      const send = async (message: string, chosen: boolean) => {
        parentRequests = 0;
        pendingUserText = chosen ? message : undefined;
        const { turn } = await c.request<{ turn: { id: string } }>("turn/start", { threadId: root, model: main.wireModel,
          approvalPolicy: "never", sandboxPolicy: { type: "readOnly" }, input: [{ type: "text", text: message }] });
        await wait(() => completed.has(turn.id));
        if (lease) assert.equal(await lease.finishParent(), "finished");
        releaseGate?.(); releaseGate = undefined;
        pendingUserText = undefined;
        return turn.id;
      };
      const startScope = { hasIndependent: true, hasRoles: true, authorizedFollowMain: false };
      assert.equal(registry.scopeForRun("eco-fixture", startScope), "scoped");
      lease = registry.begin("eco-fixture", { revision, main, agents: { reviewer: independent } }); lease.setOwner(c);
      const old = lease;
      const start = await c.request<{ thread: { id: string } }>("thread/start", { cwd: ws, model: main.wireModel,
        modelProvider: provider, config: scoped(initial, firstGate, old.token) });
      root = start.thread.id;
      await firstGate.verify(c, root);
      const firstTurn = await send(selected, true);
      assert.equal(accepted.filter(x => x.child && x.phase === "independent").length, 1);
      assert(accepted.some(x => x.child && x.providerId === otherProvider && x.modelId === otherModel));
      old.release(); lease = undefined;

      revision++; phase = "ordinary";
      assert.equal(registry.scopeForRun("eco-fixture", { ...startScope, hasIndependent: false, hasRoles: false }), "ordinary");
      const plain = await resumeCodexThread(c, { threadId: root, cwd: ws, model: main.wireModel, modelProvider: provider,
        config: { thread_unload_delay_secs: 0, features: { hooks: false, multi_agent: false, multi_agent_v2: false } },
        requireSameThreadForConfig: true });
      assert.equal(plain.thread.id, root);
      const plainTurn = await send(ordinaryWithoutChild, false);
      assert(accepted.some(x => x.phase === "ordinary" && !x.child && x.providerId === mainProvider));
      assert(!accepted.some(x => x.phase === "ordinary" && x.child));
      // Re-enable the native role before sending; without @ it may appear in
      // Codex's list but even an attempted natural-model spawn stays blocked.
      assert.equal(registry.scopeForRun("eco-fixture", { ...startScope, hasIndependent: false }), "ordinary");
      const unmentioned = await resumeCodexThread(c, { threadId: root, cwd: ws, model: main.wireModel, modelProvider: provider,
        config: { ...followed.threadConfig, thread_unload_delay_secs: 0, hooks: followGate.hooks },
        requireSameThreadForConfig: true });
      assert.equal(unmentioned.thread.id, root);
      await followGate.verify(c, root);
      attemptWithoutMention = true;
      const withoutMention = await send(ordinaryWithoutChild, false);
      attemptWithoutMention = false;
      assert(parentRequests >= 2);
      assert(!accepted.some(x => x.phase === "ordinary" && x.child));

      revision++; phase = "follow-main";
      assert.equal(registry.scopeForRun("eco-fixture", { ...startScope, hasIndependent: false, authorizedFollowMain: true }), "rescope");
      lease = registry.begin("eco-fixture", { revision, main, agents: { reviewer: main } }); lease.setOwner(c);
      assert.notEqual(lease.token, old.token);
      assert(independentRequest.headers && independentRequest.model);
      assert.deepEqual(await admit(independentRequest.headers, independentRequest.model, new AbortController().signal), { kind: "denied" });
      const resumed = await resumeCodexThread(c, { threadId: root, cwd: ws, model: main.wireModel, modelProvider: provider,
        config: scoped(followed, followGate, lease.token), requireSameThreadForConfig: true });
      assert.equal(resumed.thread.id, root);
      await followGate.verify(c, root);
      const nextTurn = await send(selected, true);
      const followChild = accepted.filter(x => x.child && x.phase === "follow-main");
      assert.equal(followChild.length, 1);
      assert.equal(followChild[0]?.providerId, mainProvider);
      assert.equal(followChild[0]?.modelId, rootModel);
      assert.notEqual(followChild[0]?.threadId, accepted.find(x => x.child && x.phase === "independent")?.threadId);
      assert.deepEqual((await readNative()).thread.turns.map(turn => turn.id), [firstTurn, plainTurn, withoutMention, nextTurn]);
      off();
    } finally {
      releaseGate?.(); lease?.release(); authority.close(); client?.close();
      if (native && native.exitCode === null && native.signalCode === null) {
        const ended = once(native, "exit");
        native.kill("SIGTERM");
        await ended;
      }
      gateway.stop(true);
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 22_000,
);
