import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { EcoOrchestrationConfig } from "../../../packages/runtime/src/agent-orchestration";
import { buildCodexGatewayProviderTomlLines } from "../../../packages/runtime/src/codex-config-sync";
import { buildEcoCodexModelCatalogDocument, loadBundledCodexModelCatalog } from "../../../packages/runtime/src/codex-model-catalog-sync";
import {
  applyCodexExecutionConfirmation, DEFAULT_CODEX_TOOL_POLICY, ecoSandboxModeToTurnPolicy,
  toCodexAppServerSandboxPolicyWire, type CodexExecutionConfirmationMode,
} from "../../../packages/runtime/src/codex-tool-policy";
import {
  buildCodexGatewayModelAlias, buildCodexModelProviderSlug, CodexAppServerClient, syncOrchestrationAgentsToCodexRoles,
} from "@eco/runtime";
import { CodexEventAdapter, type CodexThreadAttributionRecord, type CodexThreadRunEventInput } from "../../../packages/runtime/src/codex-event-adapter";
import { CodexProjectTurnAuthority } from "../src/main/codex-project-subagents";
import { runtimeTemplateForMoriSubagentRole } from "../src/main/mori-subagent-role-runtime";
import { createProjectSubagentTurnGate } from "../src/main/project-subagent-turn-gate";

const modes = ["always", "auto", "allow_all"] satisfies CodexExecutionConfirmationMode[];
const nativeTest = test.skipIf(process.env.ECO_CODEX_REAL_APP_SERVER_TEST !== "1");

// The pinned native process sees synthetic Login or API configuration and can
// only contact loopback. The tool fixtures do not write to the filesystem.
for (const login of [true, false]) for (const v2 of [false, true]) for (const mode of modes) {
  nativeTest(`read-only native role / ${login ? "Login" : "API"} / ${v2 ? "V2" : "V1"} / ${mode}`, async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "mori-native-readonly-")));
    const home = path.join(root, "home"), cx = path.join(root, "codex"), ws = path.join(root, "ws");
    await Promise.all([home, cx, ws].map(dir => mkdir(dir)));
    const authority = new CodexProjectTurnAuthority();
    const providerId = login ? "openai" : "fixture-provider";
    const providerSlug = login ? "openai" : buildCodexModelProviderSlug(providerId);
    const model = v2 ? "gpt-6.2-sol" : "gpt-5.5";
    const roleModel = v2 ? "gpt-6.1-terra" : "gpt-5.6-luna";
    const wireModel = (id: string) => login ? id : buildCodexGatewayModelAlias(providerId, id, "openai_responses");
    const shellMarker = "MORI_READONLY_FIXTURE_EXECUTED";
    const role = runtimeTemplateForMoriSubagentRole({
      id: "fixture-reviewer", name: "Reviewer", instructions: "Review the fixture.",
      description: "Read-only review", updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const mainRef = { providerId, modelId: model, apiCompat: "openai_responses" as const };
    const orchestration: EcoOrchestrationConfig = {
      mainAgent: {
        agentKey: "main", name: "Main", systemPromptPreset: "custom_append", prompt: "Coordinate the fixture.",
        modelRef: mainRef, tools: DEFAULT_CODEX_TOOL_POLICY, skills: [],
      },
      agents: [{
        agentKey: "reviewer", templateId: role.id, enabled: true, displayName: role.name,
        modelRef: { ...mainRef, modelId: roleModel }, tools: role.defaultTools, skills: [], mcpServers: [],
      }],
      strategy: { kind: "autonomous" },
    };
    let mainCalls = 0, childCalls = 0, serial = 0, shellRan = false;
    let shellCall: string | undefined, patchCall: string | undefined;
    const blocked = new Set<string>();
    let releaseParent!: () => void;
    const bound = new Promise<void>(resolve => { releaseParent = resolve; });
    const observedAuth = new Set<string | null>();
    const requests: string[] = [];
    const api = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        requests.push(`${req.method} ${url.pathname}`);
        if (req.method === "GET" && url.pathname.endsWith("/models")) return Response.json({ models: [] });
        if (req.method !== "POST" || !url.pathname.endsWith("/responses")) {
          return new Response("", { status: req.headers.get("upgrade") ? 426 : 404 });
        }
        const bytes = new Uint8Array(await req.arrayBuffer());
        const body = JSON.parse(new TextDecoder().decode(
          req.headers.get("content-encoding") === "zstd" ? Bun.zstdDecompressSync(bytes) : bytes,
        )) as { model: string; input: Array<{ type: string; output?: unknown; call_id?: string }> };
        const id = String(++serial);
        const message = (text: string) => ({
          type: "message", id: "msg_" + id, role: "assistant", status: "completed",
          content: [{ type: "output_text", text, annotations: [] }],
        });
        const tool = (name: string, args: object, namespace?: string) => ({
          type: "function_call", name, ...(namespace ? { namespace } : {}), arguments: JSON.stringify(args),
          id: "fc_" + id, call_id: "call_" + id, status: "completed",
        });
        let output: Record<string, unknown>[];
        if (body.model === wireModel(roleModel)) {
          observedAuth.add(req.headers.get("chatgpt-account-id"));
          const returned = body.input.filter(item => item.type === "function_call_output" || item.type === "custom_tool_call_output");
          for (const item of returned) {
            if (item.call_id && JSON.stringify(item.output ?? null).includes("此 SubAgent 只读")) blocked.add(item.call_id);
          }
          shellRan ||= JSON.stringify(returned).includes(shellMarker);
          if (++childCalls === 1) {
            const exec = tool("exec_command", { cmd: "printf " + shellMarker });
            shellCall = exec.call_id;
            output = [exec];
          } else if (childCalls === 2) {
            patchCall = "call_patch_" + id;
            output = [{ type: "custom_tool_call", name: "apply_patch", id: "patch_" + id,
              call_id: patchCall, input: "*** Begin Patch\n*** End Patch\n", status: "completed" }];
          } else {
            output = [message("Review fixture finished.")];
          }
        } else if (++mainCalls === 1) {
          await bound;
          output = [tool("spawn_agent", { agent_type: "reviewer", task_name: "review", message: "Review fixture." },
            v2 ? "collaboration" : "multi_agent_v1")];
        } else {
          output = [message("Parent fixture finished.")];
        }
        const response = { id: "response_" + id, model: body.model, status: "completed", output,
          usage: { input_tokens: 10, output_tokens: 3, total_tokens: 13 } };
        const events = [
          { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
          ...output.map((item, output_index) => ({ type: "response.output_item.done", item, output_index })),
          { type: "response.completed", response },
        ];
        return new Response(events.map((event, sequence_number) =>
          `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream" } });
      },
    });
    let processHandle: ReturnType<typeof spawn> | undefined;
    let client: CodexAppServerClient | undefined;
    let releaseGrant: (() => void) | undefined;
    try {
      const url = `http://127.0.0.1:${api.port}`;
      const executable = process.env.CODEX_EXECUTABLE ?? path.resolve(import.meta.dir, "../node_modules/.bin/codex");
      const env = { PATH: process.env.PATH, HOME: home, USER: "fixture", CODEX_HOME: cx, RUST_LOG: "error",
        HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "http://127.0.0.1:1",
        NO_PROXY: "localhost,127.0.0.1" };
      const modelCatalog = path.join(cx, "fixture-models.json");
      if (!login) {
        const native = await loadBundledCodexModelCatalog(executable, { dumpHomeDir: cx, runCodex: async (bin) => {
          const process = Bun.spawn([bin, "debug", "models", "--bundled"], { env, stdout: "pipe", stderr: "pipe" });
          const [result, stderr, code] = await Promise.all([
            new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited,
          ]);
          if (code !== 0) throw new Error("Bundled fixture catalog could not load: " + stderr);
          return result;
        } });
        await writeFile(modelCatalog, JSON.stringify(buildEcoCodexModelCatalogDocument(native, [
          mainRef, { ...mainRef, modelId: roleModel },
        ])));
      }
      if (login) {
        const claims = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86_400,
          "https://api.openai.com/auth": { chatgpt_account_id: "fixture-account", chatgpt_plan_type: "plus" } })).toString("base64url");
        const jwt = "fixture." + claims + ".fixture";
        await writeFile(path.join(cx, "auth.json"), JSON.stringify({
          auth_mode: "chatgpt", last_refresh: new Date().toISOString(),
          tokens: { access_token: jwt, id_token: jwt, refresh_token: "fixture", account_id: "fixture-account" },
        }), { mode: 0o600 });
      }
      await writeFile(path.join(cx, "config.toml"), [
        `model_provider = "${providerSlug}"`, 'cli_auth_credentials_store = "file"',
        `openai_base_url = "${url}/v1"`, `chatgpt_base_url = "${url}/backend-api"`, "check_for_update_on_startup = false",
        ...(!login ? [`model_catalog_json = ${JSON.stringify(modelCatalog)}`] : []),
        "[analytics]", "enabled = false", "[feedback]", "enabled = false",
        ...(!login ? buildCodexGatewayProviderTomlLines(providerId, { gatewayBaseUrl: url + "/v1", streamIdleTimeoutMs: 4_000 }) : []),
        "[features]", "hooks = true", "multi_agent = true", `multi_agent_v2 = ${v2}`, "apps = false", "plugins = false",
        "[agents]", "max_depth = 1", "max_threads = 4",
      ].join("\n") + "\n");
      const synced = await syncOrchestrationAgentsToCodexRoles({
        codexHomeDir: cx, sessionRoleOwnerId: "fixture-thread", orchestration, templates: [role],
        executionConfirmationMode: mode,
      });
      expect(synced.roles[0]?.toolPolicy.sandboxMode).toBe("read-only");
      const gate = await authority.prepare(cx, synced.roles);
      processHandle = spawn(executable, ["app-server", "--stdio"], { cwd: ws,
        env, stdio: ["pipe", "pipe", "pipe"] });
      let diagnostics = "";
      processHandle.stderr?.on("data", (chunk) => { diagnostics = (diagnostics + String(chunk)).slice(-2048); });
      client = CodexAppServerClient.attachToProcess(processHandle, { timeoutMs: 8_000 });
      await client.initialize();
      const { thread } = await client.request<{ thread: { id: string } }>("thread/start", {
        cwd: ws, model: wireModel(model), modelProvider: providerSlug, config: { ...synced.threadConfig, hooks: gate.hooks },
      });
      await gate.verify(client, thread.id);
      const completed = new Map<string, string>();
      const events: CodexThreadRunEventInput[] = [];
      const attributions = new Map<string, CodexThreadAttributionRecord>();
      const adapter = new CodexEventAdapter({
        resolveEcoThreadId: (id) => id === thread.id ? "fixture-thread" : id,
        resolveThreadAttribution: (id) => attributions.has(id) ? {
          ecoThreadId: "fixture-thread", parentEcoThreadId: "fixture-thread",
          billingRole: "reviewer", isSubagentThread: true, agentId: id,
        } : undefined,
        getThreadAttributionRecord: (id) => attributions.get(id),
        recordThreadAttribution: (id, data) => {
          attributions.set(id, data);
          adapter.flushAllPendingEvents();
        },
        recordThreadRunEvent: (event) => events.push(event),
      });
      client.addNotificationHandler((method, params) => {
        adapter.dispatch(method, params);
        if (method === "error") diagnostics = (diagnostics + JSON.stringify(params)).slice(-2048);
        if (method !== "turn/completed" || !params || typeof params !== "object") return;
        const evt = params as { threadId: string; turn: { status: string } };
        completed.set(evt.threadId, evt.turn.status);
      });
      const input = "Use SubAgents「Reviewer」: Review fixture.";
      const parent = applyCodexExecutionConfirmation(DEFAULT_CODEX_TOOL_POLICY, mode);
      const { turn } = await client.request<{ turn: { id: string } }>("turn/start", { threadId: thread.id,
        model: wireModel(model), input: [{ type: "text", text: input }], approvalPolicy: parent.approvalPolicy,
        sandboxPolicy: toCodexAppServerSandboxPolicyWire(ecoSandboxModeToTurnPolicy(parent.sandboxMode)),
      });
      releaseGrant = authority.bind(thread.id, turn.id, createProjectSubagentTurnGate({ userText: input,
        roles: [{ roleId: "reviewer", names: [role.name] }] }));
      releaseParent();
      for (let i = 0; i < 140 && completed.size < 2; i++) await Bun.sleep(35);
      expect(completed.size, `Native turn did not finish; ${JSON.stringify({ requests, diagnostics, mainCalls, childCalls })}`).toBe(2);
      expect([...completed.values()]).toEqual(["completed", "completed"]);
      expect(childCalls).toBeGreaterThanOrEqual(3);
      expect(observedAuth.has("fixture-account")).toBe(login);
      expect(shellCall).toBeDefined();
      expect(patchCall).toBeDefined();
      expect([...blocked]).toEqual([shellCall, patchCall]);
      expect(shellRan).toBe(false);
      const nativeChild = [...completed.keys()].find((id) => id !== thread.id);
      expect(nativeChild).toBeDefined();
      expect(events.some((event) => event.agentId === nativeChild && event.eventType === "agent.started")).toBe(true);
      expect(events.some((event) => event.agentId === nativeChild && event.eventType === "agent.stopped")).toBe(true);
      expect(events.some((event) => event.agentId === nativeChild && event.scope === "agent" &&
        event.metadata?.itemType === "agentMessage" && event.message === "Review fixture finished.")).toBe(true);
      expect(events.some((event) => !event.agentId && event.scope === "main" &&
        event.metadata?.itemType === "agentMessage" && event.message === "Parent fixture finished.")).toBe(true);
      if (!v2) {
        // The physical route and current thread settings are verifiable, but a
        // legacy spawn does not report its launch model in native activity.
        const read = await client.request<{ thread: { id: string; parentThreadId: string; model: string } }>(
          "thread/read", { threadId: nativeChild, includeTurns: false },
        );
        expect(read.thread).toMatchObject({ id: nativeChild, parentThreadId: thread.id, model: wireModel(roleModel) });
        for (const start of events.filter(event => event.agentId === nativeChild && event.eventType === "agent.started")) {
          expect(start.metadata?.codexNativeLaunch).toEqual({});
        }
      } else {
        const launch = events.find((event) => event.agentId === nativeChild &&
          event.metadata?.itemType === "subAgentActivity" && event.eventType === "agent.started");
        expect(launch?.metadata?.codexNativeLaunch).toMatchObject({
          source: "subagent_activity_started", modelId: wireModel(roleModel),
        });
      }
    } finally {
      releaseParent();
      releaseGrant?.();
      client?.close();
      const exited = processHandle && processHandle.exitCode === null ? once(processHandle, "close") : undefined;
      processHandle?.kill();
      await exited;
      authority.close();
      api.stop(true);
      await rm(root, { force: true, recursive: true });
    }
  }, 16_000);
}
