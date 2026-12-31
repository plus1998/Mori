import { createMoriSdkTestBridge } from "./helpers/mori-sdk-test-bridge";
import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startEcoGateway } from "@eco/gateway";
import { startEcoSdkBridge } from "../src/main/eco-sdk-bridge";
import { MoriAssistantRuntime } from "../src/main/mori-assistant-runtime";
import { MORI_SKILL_TOOLS, MoriAssistantSkills } from "../src/main/mori-assistant-skills";
import { listDiscoveredSkills } from "../src/main/skills-discovery";
import type { ChatApiCompat } from "../src/shared/api-compat";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";

const realCodexTest = process.env.ECO_CODEX_REAL_APP_SERVER_TEST === "1" ? test : test.skip;
const cases = (["openai_responses", "openai_chat_completions", "anthropic"] as ChatApiCompat[])
  .flatMap((apiCompat) => [false, true].map((withImage) => ({ apiCompat, withImage })));

realCodexTest("resumed Mori turns send only the current browser instructions and tools", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-browser-settings-"));
  const responses: Array<{ instructions: boolean; tools: boolean }> = [];
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const body = await request.json() as { tools?: Array<{ name?: string }> };
      responses.push({
        instructions: JSON.stringify(body).includes("优先使用 mori_browser"),
        tools: body.tools?.some(tool => tool.name === "mcp__mori_browser" ||
          tool.name?.startsWith("mcp__mori_browser__")) ?? false,
      });
      return new Response(responsesStream({
        id: "msg_local",
        type: "message",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text: "ok", annotations: [] }],
      }), { headers: { "content-type": "text/event-stream" } });
    },
  });
  const settings = {
    ...DEFAULT_MORI_ASSISTANT_SETTINGS,
    modelSource: "custom" as const,
    providerId: "custom",
    model: "custom-model",
  };
  let threadId: string | undefined;
  try {
    for (const browserEnabled of [true, false, true]) {
      const runtime = new MoriAssistantRuntime({
        executable: process.env.CODEX_EXECUTABLE?.trim() || path.resolve("apps/desktop/node_modules/.bin/codex"),
        home: path.join(root, "codex"),
        cwd: path.join(root, "workspace"),
        connection: {
          type: "custom",
          providerId: settings.providerId,
          apiCompat: "openai_responses",
          gatewayBaseUrl: `http://127.0.0.1:${upstream.port}/v1`,
        },
        resolveSystemProxy: async () => "DIRECT",
        tools: browserEnabled ? [{
          name: "agent_browser_tab_new",
          description: "Open a browser tab.",
          inputSchema: { type: "object", properties: { url: { type: "string" } } },
        }] : [],
        callTool: async () => { throw new Error("No tools expected"); },
        onText: () => {},
        onActivity: () => {},
      });
      try {
        const opened = await runtime.openThread(settings, threadId);
        threadId ??= opened;
        expect(opened).toBe(threadId);
        await runtime.send("Reply ok.", settings);
        expect(responses.at(-1)).toEqual({ instructions: browserEnabled, tools: browserEnabled });
      } finally {
        await runtime.close();
      }
    }
    expect(responses).toHaveLength(3);
  } finally {
    upstream.stop(true);
    await fs.rm(root, { recursive: true, force: true });
  }
}, 30_000);

for (const { apiCompat, withImage } of cases) {
  realCodexTest(
    withImage
      ? `isolated Mori Codex forwards local images through ${apiCompat}`
      : `isolated Mori Codex uses ${apiCompat} through Gateway without ChatGPT`,
    async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-custom-codex-"));
      const imagePath = path.join(root, "wechat.png");
      if (withImage)
        await fs.writeFile(imagePath, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC", "base64"));
      const upstreamRequests: Array<{ path: string; model: string; auth: string | null; hasImage: boolean }> = [];
      const upstream = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const body = (await request.json()) as { model: string };
          upstreamRequests.push({
            path: new URL(request.url).pathname,
            model: body.model,
            auth: request.headers.get("authorization") ?? request.headers.get("x-api-key"),
            hasImage: /image\/(?:png|jpeg|webp)/.test(JSON.stringify(body)),
          });
          return new Response(completedStream(apiCompat), {
            headers: { "content-type": "text/event-stream" },
          });
        },
      });
      const gateway = await startEcoGateway(
        {
          host: "127.0.0.1",
          port: 0,
          providers: ["custom", "other"].map((id) => ({
            id,
            name: "Local test",
            baseUrl: `http://127.0.0.1:${upstream.port}`,
            apiKey: "local-test-key",
            upstreamModelId: "custom-model",
            models: ["custom-model"],
            upstreamKind:
              apiCompat === "anthropic"
                ? ("anthropic-messages" as const)
                : apiCompat === "openai_responses"
                  ? ("responses" as const)
                  : ("openai-chat" as const),
          })),
          countInputTokens: async () => ({ tokens: 1, precision: "provider_exact", source: "local-test" }),
        },
        { embedded: true },
      );
      const bridge = await startEcoSdkBridge("127.0.0.1", 0, { gateway });
      const replies: string[] = [];
      const createRuntime = (providerId: string) =>
        new MoriAssistantRuntime({
          executable:
            process.env.CODEX_EXECUTABLE?.trim() || path.resolve("apps/desktop/node_modules/.bin/codex"),
          home: path.join(root, "codex"),
          cwd: path.join(root, "workspace"),
          connection: {
            type: "custom",
            providerId,
            apiCompat,
            gatewayBaseUrl: `${bridge.baseUrl}/v1`,
          },
          resolveSystemProxy: async () => "DIRECT",
          tools: [],
          callTool: async () => {
            throw new Error("No tools expected");
          },
          onText: (_id, text, final) => {
            if (final) replies.push(text);
          },
          onActivity: () => {},
        });
      let runtime = createRuntime("custom");
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const settings = {
          ...DEFAULT_MORI_ASSISTANT_SETTINGS,
          modelSource: "custom" as const,
          providerId: "custom",
          model: "custom-model",
        };
        await Promise.race([
          (async () => {
            const nativeId = await runtime.openThread(settings);
            await runtime.send("Reply ok.", settings);
            await runtime.close();
            const providerId = withImage ? "custom" : "other";
            runtime = createRuntime(providerId);
            const next = { ...settings, providerId };
            if (withImage) {
              expect(await runtime.openThread(next, nativeId)).toBe(nativeId);
            } else {
              // App Server binds a native thread to its original provider. Mori's
              // service-level handoff transfers history into a fresh native thread.
              await expect(runtime.openThread(next, nativeId)).rejects.toThrow(/model provider/i);
              expect(await runtime.openThread(next)).not.toBe(nativeId);
            }
            if (withImage) await runtime.send("Reply ok again.", next, "wechat", [imagePath], "mori-user-test-image");
            else await runtime.send("Reply ok again.", next);
          })(),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error("Local Codex smoke timed out")), 20_000);
          }),
        ]);
        expect(replies).toEqual(["ok", "ok"]);
        const expectedRequest = {
          path:
            apiCompat === "anthropic"
              ? "/v1/messages"
              : apiCompat === "openai_responses"
                ? "/v1/responses"
                : "/v1/chat/completions",
          model: "custom-model",
          auth: apiCompat === "anthropic" ? "local-test-key" : "Bearer local-test-key",
        };
        expect(upstreamRequests).toEqual([
          { ...expectedRequest, hasImage: false },
          { ...expectedRequest, hasImage: withImage },
        ]);
        const config = await fs.readFile(path.join(root, "codex", "config.toml"), "utf8");
        expect(config).not.toContain("local-test-key");
        await expect(fs.access(path.join(root, "codex", "auth.json"))).rejects.toThrow();
      } finally {
        clearTimeout(timeout);
        await runtime.close();
        bridge.stop();
        gateway.stop();
        upstream.stop(true);
        await fs.rm(root, { recursive: true, force: true });
      }
    },
    30_000,
  );
}

realCodexTest("resumed Mori sessions receive current Skill instructions and save through MCP", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-codex-skills-"));
  const cwd = path.join(root, "workspace");
  const skills = new MoriAssistantSkills(
    { discover: (workspace) => listDiscoveredSkills(workspace, { homedir: root }) },
    cwd,
    () => [],
  );
  let resumed = false;
  let sentSave = false;
  let receivedCurrentInstructions = false;
  const callArgs = { name: "weekly-report", description: "Weekly report", body: "# Weekly report" };
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const body = (await request.json()) as {
        input: Array<{ role?: string; content?: unknown }>;
        tools: Array<{ name?: string; tools?: Array<{ name: string }> }>;
      };
      let stream = completedStream("openai_responses");
      if (resumed && !sentSave) {
        const earlierReply = body.input.findIndex((item) => item.role === "assistant");
        receivedCurrentInstructions = earlierReply >= 0 && body.input.slice(earlierReply + 1).some((item) =>
          item.role === "developer" && JSON.stringify(item.content).includes("mcp__mori_tasks__mori_save_skill"));
        sentSave = true;
        if (body.tools.some((tool) => tool.name === "exec")) {
          stream = responsesStream({
            id: "ctc_save_skill",
            type: "custom_tool_call",
            name: "exec",
            call_id: "call_save_skill",
            input: `const save = ALL_TOOLS.find(tool => tool.name === "mcp__mori_tasks__mori_save_skill");
if (!save) throw new Error("Missing Mori Skills tool");
text(await tools[save.name](${JSON.stringify(callArgs)}));`,
            status: "completed",
          });
        } else if (body.tools.some((tool) =>
          tool.name === "mcp__mori_tasks" && tool.tools?.some((item) => item.name === "mori_save_skill"))) {
          stream = responsesStream({
            id: "fc_save_skill",
            type: "function_call",
            namespace: "mcp__mori_tasks",
            name: "mori_save_skill",
            call_id: "call_save_skill",
            arguments: JSON.stringify(callArgs),
            status: "completed",
          });
        }
      }
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const settings = {
    ...DEFAULT_MORI_ASSISTANT_SETTINGS,
    modelSource: "custom" as const,
    providerId: "custom",
    model: "custom-model",
  };
  const createRuntime = (tools: typeof MORI_SKILL_TOOLS) => new MoriAssistantRuntime({
    executable: process.env.CODEX_EXECUTABLE?.trim() || path.resolve("apps/desktop/node_modules/.bin/codex"),
    home: path.join(root, "codex"),
    cwd,
    connection: {
      type: "custom",
      providerId: settings.providerId,
      apiCompat: "openai_responses",
      gatewayBaseUrl: `http://127.0.0.1:${upstream.port}/v1`,
    },
    resolveSystemProxy: async () => "DIRECT",
    tools,
    callTool: (name, args, _id, signal) => {
      if (!signal) throw new Error("Expected the MCP gateway to call the Skills tool");
      return skills.call(name, args, signal);
    },
    onText: () => {},
    onActivity: () => {},
  });
  let runtime = createRuntime(MORI_SKILL_TOOLS.filter((tool) => tool.name !== "mori_save_skill"));
  try {
    const id = await runtime.openThread(settings);
    await runtime.send("Reply ok.", settings);
    await runtime.close();
    runtime = createRuntime(MORI_SKILL_TOOLS);
    expect(await runtime.openThread(settings, id)).toBe(id);
    resumed = true;
    await runtime.send("Create a weekly report Skill.", settings);
    expect(receivedCurrentInstructions).toBe(true);
    expect(await fs.readFile(path.join(cwd, ".agents", "skills", callArgs.name, "SKILL.md"), "utf8"))
      .toContain(callArgs.body);
  } finally {
    await runtime.close();
    upstream.stop(true);
    await fs.rm(root, { recursive: true, force: true });
  }
}, 30_000);

realCodexTest("isolated Mori Codex injects mid-turn WeChat text and image via turn/steer", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-codex-steer-"));
  const imagePath = path.join(root, "steer.png");
  await fs.writeFile(
    imagePath,
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC", "base64"),
  );
  const firstDelta = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const requests: unknown[] = [];
  const consumedSteers: string[] = [];
  const interruptedItems: string[] = [];
  const finals: Array<{ id: string; text: string }> = [];
  const encoder = new TextEncoder();
  let firstCancelled = false;
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const body = (await request.json()) as { model: string; input: unknown[] };
      const index = requests.push(body.input);
      const first = index === 1;
      const prefix = first ? "First partial " : "Steered final answer.";
      const text = first ? `${prefix}done.` : prefix;
      const item = {
        id: `msg_steer_${index}`,
        type: "message",
        role: "assistant",
        phase: first ? "commentary" : "final_answer",
      };
      const done = { ...item, status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
      const response = {
        id: `resp_steer_${index}`,
        object: "response",
        model: body.model,
        status: "completed",
        output: [done],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      };
      return new Response(
        new ReadableStream({
          async start(controller) {
            const send = (type: string, payload: Record<string, unknown>) => {
              controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`));
            };
            send("response.created", { response: { ...response, status: "in_progress", output: [] } });
            send("response.output_item.added", {
              output_index: 0,
              item: { ...item, status: "in_progress", content: [] },
            });
            send("response.output_text.delta", {
              output_index: 0,
              content_index: 0,
              item_id: item.id,
              delta: prefix,
            });
            if (first) {
              await releaseFirst.promise;
              if (firstCancelled) return;
              send("response.output_text.delta", {
                output_index: 0,
                content_index: 0,
                item_id: item.id,
                delta: text.slice(prefix.length),
              });
            }
            send("response.output_item.done", { output_index: 0, item: done });
            send("response.completed", { response });
            controller.close();
          },
          cancel() {
            if (first) firstCancelled = true;
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const settings = {
    ...DEFAULT_MORI_ASSISTANT_SETTINGS,
    modelSource: "custom" as const,
    providerId: "custom",
    model: "custom-model",
  };
  const runtime = new MoriAssistantRuntime({
    executable: process.env.CODEX_EXECUTABLE?.trim() || path.resolve("apps/desktop/node_modules/.bin/codex"),
    home: path.join(root, "codex"),
    cwd: path.join(root, "workspace"),
    connection: {
      type: "custom",
      providerId: settings.providerId,
      apiCompat: "openai_responses",
      gatewayBaseUrl: `http://127.0.0.1:${upstream.port}/v1`,
    },
    resolveSystemProxy: async () => "DIRECT",
    tools: [],
    callTool: async () => {
      throw new Error("No tools expected");
    },
    onText: (id, text, final) => {
      if (!final && id === "msg_steer_1") firstDelta.resolve();
      if (final) finals.push({ id, text });
    },
    onActivity: () => {},
    onItemInterrupted: (itemId) => interruptedItems.push(itemId),
    onSteerConsumed: (clientUserMessageId) => consumedSteers.push(clientUserMessageId),
  });
  try {
    await runtime.openThread(settings);
    const turn = runtime.send("Initial WeChat request", settings, "wechat", [], "mori-user-1");
    await firstDelta.promise;
    expect(runtime.canSteer).toBe(true);
    const steered = await runtime.steer(
      "Mid-turn WeChat addition",
      "wechat",
      [imagePath],
      "mori-user-2",
      "mori-user-2",
    );
    expect(steered.turnId).toBeTruthy();
    releaseFirst.resolve();
    await turn;
    expect(requests).toHaveLength(2);
    const secondPayload = JSON.stringify(requests[1]);
    expect(secondPayload).toContain("Mid-turn WeChat addition");
    expect(secondPayload).toContain("mori-user-2");
    expect(secondPayload).toContain("image/png");
    expect(consumedSteers).toEqual(["mori-user-2"]);
    expect(finals.at(-1)).toEqual({ id: "msg_steer_2", text: "Steered final answer." });
  } finally {
    releaseFirst.resolve();
    await runtime.close();
    upstream.stop(true);
    await fs.rm(root, { recursive: true, force: true });
  }
}, 30_000);

function completedStream(apiCompat: ChatApiCompat, toolName?: string): string {
  const event = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  if (apiCompat === "openai_chat_completions") {
    const chunk = (delta: unknown, finish_reason: string | null) =>
      `data: ${JSON.stringify({ id: "chat-local", object: "chat.completion.chunk", model: "custom-model", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    return [chunk({ role: "assistant", content: "ok" }, null), chunk({}, "stop"), "data: [DONE]\n\n"].join(
      "",
    );
  }
  if (apiCompat === "anthropic")
    return [
      event("message_start", {
        type: "message_start",
        message: {
          id: "msg-local",
          type: "message",
          role: "assistant",
          model: "custom-model",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      }),
      event("content_block_start", {
        type: "content_block_start",
        index: 0,
        content_block: toolName ? { type: "tool_use", id: "toolu_test", name: toolName, input: {} } : { type: "text", text: "" },
      }),
      event("content_block_delta", {
        type: "content_block_delta",
        index: 0,
        delta: toolName ? { type: "input_json_delta", partial_json: '{"topic":"check"}' } : { type: "text_delta", text: "ok" },
      }),
      event("content_block_stop", { type: "content_block_stop", index: 0 }),
      event("message_delta", {
        type: "message_delta",
        delta: { stop_reason: toolName ? "tool_use" : "end_turn" },
        usage: { output_tokens: 1 },
      }),
      event("message_stop", { type: "message_stop" }),
    ].join("");
  return responsesStream({
    id: "msg_local",
    type: "message",
    status: "completed",
    role: "assistant",
    content: [{ type: "output_text", text: "ok", annotations: [] }],
  });
}

function responsesStream(item: Record<string, unknown>): string {
  const event = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const response = {
    id: "resp_local",
    object: "response",
    status: "completed",
    model: "custom-model",
    output: [item],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  };
  return [
    event("response.created", {
      type: "response.created",
      response: { ...response, status: "in_progress", output: [] },
    }),
    event("response.output_item.done", { type: "response.output_item.done", output_index: 0, item }),
    event("response.completed", { type: "response.completed", response }),
  ].join("");
}

for (const agent of ["pi", "claude"] as const) {
  for (const worker of [false, true]) {
    realCodexTest(
      "SDK " +
        agent +
        (worker ? " worker" : " assistant") +
        " uses isolated home and resumes against local upstream",
      async () => {
        const { AssistantSdkSession } = await import("../src/main/mori-assistant-sdk");
        const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-assistant-sdk-"));
        const toolName = worker ? "mori_test" : "mori_im_send_message";
        const calls: unknown[] = [];
        let requested = false;
        const bodies: Array<{ model: string; messages: unknown[]; tools?: Array<{ name: string }> }> = [];
        const upstream = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async (request) => {
            if (new URL(request.url).pathname !== "/v1/messages") return new Response("no", { status: 404 });
            bodies.push((await request.json()) as (typeof bodies)[number]);
            const name = bodies.at(-1)?.tools?.find((t) => t.name.includes(toolName))?.name;
            const tool = requested ? undefined : name;
            if (tool) requested = true;
            return new Response(completedStream("anthropic", tool), {
              headers: { "Content-Type": "text/event-stream" },
            });
          },
        });
        const bridge=await createMoriSdkTestBridge(upstream.url.origin,"anthropic");
        try {
          const settings = {
            ...DEFAULT_MORI_ASSISTANT_SETTINGS,
            agent,
            modelSource: "custom" as const,
            model: "custom-model",
            providerId: "custom",
          };
          let native: string | undefined;
          for (const prompt of ["first message", "next question"]) {
            const answers: string[] = [];
            const session = new AssistantSdkSession(
              {
                worker,
                cwd: path.join(root, "workspace"),
                tools: [
                  {
                    name: toolName,
                    description: "read test",
                    inputSchema: {
                      type: "object",
                      properties: { topic: { type: "string" } },
                      required: ["topic"],
                    },
                  },
                  ...(!worker ? ["mori_start_subtask","mori_start_task"].map(name=>({name,description:"test dispatch",inputSchema:{type:"object",properties:{}}})) : []),
                ],
                callTool: async (name, args): Promise<string> => {
                  calls.push({ name, args });
                  if (worker && agent === "pi") await session.steer("add domestic products");
                  return "verified-tool-result";
                },
                onActivity: () => {},
                onText: (_, text, final) => {
                  if (final) answers.push(text);
                },
              },
              agent,
              path.join(root, agent),
              bridge.route,
              (id) => {
                if (native) expect(id).toBe(native);
                native = id;
              },
            );
            try {
              await session.openThread(settings, native, "test");
              await session.send(prompt, settings, worker ? "task" : "feishu");
              expect(answers).toEqual(["ok"]);
              expect(native).toBeTruthy();
            } finally {
              await session.close();
            }
          }
          expect(calls).toEqual([{ name: toolName, args: { topic: "check" } }]);
          const rendered=JSON.stringify(bodies);
          if(worker){
            expect(rendered).toContain("完成交办的任务，根据实际执行结果报告进度、证据和结论");
            expect(rendered).toContain("不要擅自扩大任务范围、另行派发或直接向用户回复");
            expect(rendered).not.toContain("项目开发用 mori_start_task");
          }else{
            expect(rendered).toContain("需要实际执行的工作，调用 mori_start_subtask 委派处理");
            expect(rendered).toContain("涉及具体项目的开发、修改、测试或提交，调用 mori_start_task");
          }
          expect(rendered).not.toContain("不必机械委派");
          if (worker && agent === "pi")
            expect(JSON.stringify(bodies[1]?.messages)).toContain("add domestic products");
          expect(JSON.stringify(bodies.at(-1)?.messages)).toContain("verified-tool-result");
          expect(JSON.stringify(bodies.at(-1)?.messages)).toContain("first message");
          expect(bodies.some((body) => body.tools?.some((t) => t.name.includes(toolName)))).toBe(true);
          expect(bodies.some((body) => body.tools?.some((t) => /^bash$/i.test(t.name)))).toBe(false);
        } finally {
          bridge.close();
          upstream.stop(true);
          await fs.rm(root, { recursive: true, force: true });
        }
      },
      30000,
    );
  }
}

realCodexTest(
  "真实 Codex 分身等待上游时本体能独立回答，两个会话隔离工具",
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-worker-codex-"));
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const answers: string[] = [];
    let workerTools: string[] = [];
    let continuedWithHistory = false;
    const upstream = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const body = (await request.json()) as { input: unknown; tools: { name?: string; type: string }[] };
        const worker = JSON.stringify(body.input).includes("slow_worker_request");
        if (JSON.stringify(body.input).includes("recovery_followup"))
          continuedWithHistory = worker && JSON.stringify(body.input).includes("worker done");
        if (worker) {
          workerTools = body.tools.map((tool) => tool.name ?? tool.type);
          ready.resolve();
          await release.promise;
        }
        return new Response(
          responsesStream({
            id: worker ? "msg_worker" : "msg_main",
            type: "message",
            phase: "final_answer",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: worker ? "worker done" : "main done", annotations: [] }],
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    const settings = {
      ...DEFAULT_MORI_ASSISTANT_SETTINGS,
      modelSource: "custom" as const,
      providerId: "custom",
      model: "custom-model",
      enabled: true,
      subtasksEnabled: true,
    };
    const session = (worker: boolean) =>
      new MoriAssistantRuntime({
        executable:
          process.env.CODEX_EXECUTABLE?.trim() || path.resolve("apps/desktop/node_modules/.bin/codex"),
        home: path.join(root, String(worker), "home"),
        cwd: path.join(root, String(worker), "workspace"),
        assistantKind: "work",
        worker,
        connection: {
          type: "custom",
          providerId: settings.providerId,
          apiCompat: "openai_responses",
          gatewayBaseUrl: `http://127.0.0.1:${upstream.port}/v1`,
        },
        resolveSystemProxy: async () => "DIRECT",
        tools: [
          {
            name: worker ? "mori_ask_subtask" : "mori_start_subtask",
            description: "test",
            inputSchema: { type: "object", properties: {} },
          },
        ],
        callTool: async () => {
          throw new Error("No tools expected");
        },
        onText: (_id, text, final) => {
          if (final) answers.push(String(worker) + ":" + text);
        },
        onActivity: () => {},
      });
    const main = session(false);
    let worker = session(true);
    try {
      const [mainId, workerId] = await Promise.all([main.openThread(settings), worker.openThread(settings)]);
      expect(mainId).not.toBe(workerId);
      const running = worker.send("slow_worker_request", settings, "task");
      await Promise.race([
        ready.promise,
        running.then(() => {
          throw new Error("分身提前结束");
        }),
      ]);
      await main.send("fast_request", settings, "desktop");
      expect(answers).toEqual(["false:main done"]);
      expect(worker.canSteer).toBe(true);
      expect(workerTools.some((tool) => /shell|mori_start_subtask|spawn_agent/.test(tool))).toBe(false);
      expect(workerTools.some((tool) => tool.includes("web_search"))).toBe(true);
      release.resolve();
      await running;
      expect(answers).toEqual(["false:main done", "true:worker done"]);
      await worker.close();
      worker = session(true);
      expect(await worker.openThread(settings, workerId)).toBe(workerId);
      await worker.send("recovery_followup", settings, "task");
      expect(continuedWithHistory).toBe(true);
    } finally {
      release.resolve();
      await Promise.all([main.close(), worker.close()]);
      upstream.stop(true);
      await fs.rm(root, { recursive: true, force: true });
    }
  },
  30000,
);

for (const agent of ["codex", "claude", "pi"] as const) {
  realCodexTest("同事会话使用配置的 " + agent + " 引擎并恢复原生上下文", async () => {
    const { AssistantSdkSession } = await import("../src/main/mori-assistant-sdk");
    const root = await fs.mkdtemp("/tmp/mori-im-runtime-");
    const bodies: Array<{ model: string; tools?: { type: string; name?: string }[] }> = [];
    const protocol = agent === "codex" ? "openai_responses" : "anthropic";
    const upstream = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch: async request => {
        const url = new URL(request.url);
        if (!["/v1/responses", "/v1/messages"].includes(url.pathname)) return new Response("no", { status: 404 });
        bodies.push(await request.json() as typeof bodies[number]);
        return new Response(completedStream(protocol), { headers: { "Content-Type": "text/event-stream" } });
      },
    });
    const bridge=agent==="codex"?undefined:await createMoriSdkTestBridge(upstream.url.origin,protocol);
    const route = bridge?.route??{ providerId: "custom", apiCompat: protocol, gatewayBaseUrl: "http://127.0.0.1:" + upstream.port + "/v1" } as const;
    const settings = { ...DEFAULT_MORI_ASSISTANT_SETTINGS, agent, name: "TestMori",
      model: "custom-model", modelSource: "custom" as const, providerId: "custom" };
    let native: string | undefined;
    const png = path.join(root, "photo.png");
    await fs.writeFile(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC", "base64"));
    try {
      for (const text of ["first restricted turn", "continue"]) {
        const answers: string[] = [];
        const host = {
          cwd: path.join(root, "workspace"),
          restricted: { instructions: "restricted-test", verify() {} },
          tools: [{ name: "search_chat", description: "查询本群", inputSchema: { type: "object", properties: {} } }],
          callTool: async () => { throw new Error("unexpected"); },
          onText(_id: string, output: string, final: boolean) { if (final) answers.push(output); },
          onActivity() {},
        };
        const home = path.join(root, agent);
        const runtime = agent === "codex" ? new MoriAssistantRuntime({
          ...host, executable: process.env.CODEX_EXECUTABLE || path.resolve("apps/desktop/node_modules/.bin/codex"),
          home, connection: { type: "custom", ...route }, resolveSystemProxy: async () => "DIRECT",
        }) : new AssistantSdkSession(host, agent, home, route, id => { native = id; });
        try {
          native = await runtime.openThread(settings, native, "im");
          await runtime.send(text, settings, "desktop", bodies.length ? [] : [png]);
          expect(answers).toEqual(["ok"]);
          expect(native).toBeTruthy();
        } finally { await runtime.close(); }
      }
      const names = bodies.flatMap(b => b.tools?.map(t => t.name ?? t.type) ?? []);
      expect(JSON.stringify(bodies[0])).toContain("image/png");
      expect(names.some(name => name.includes("search_chat"))).toBe(true);
      expect(names.some(name => /^(goals|bash|shell|exec_command|view_image|read|write|edit|web_search)$/i.test(name))).toBe(false);
      expect(JSON.stringify(bodies.at(-1))).toContain("first restricted turn");
      expect(JSON.stringify(bodies)).toContain("restricted-test");
      expect(JSON.stringify(bodies)).toContain("TestMori");
    } finally { bridge?.close(); upstream.stop(true); await fs.rm(root, { recursive: true, force: true }); }
  }, 30000);
}
