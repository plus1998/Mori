import { describe, expect, mock, test } from "bun:test";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { encodeJsonRpcLine } from "../src/acp-jsonrpc.js";

function createFakeAcpChild() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = new EventEmitter() as ChildProcess & {
    kill: (signal?: string) => boolean;
    killed: boolean;
  };
  child.stdin = stdin as unknown as ChildProcess["stdin"];
  child.stdout = stdout as unknown as ChildProcess["stdout"];
  child.stderr = stderr as unknown as ChildProcess["stderr"];
  child.killed = false;
  child.kill = (_signal?: string) => {
    child.killed = true;
    child.emit("exit", 0, null);
    return true;
  };

  const written: string[] = [];
  stdin.on("data", (chunk) => {
    written.push(String(chunk));
  });

  return {
    child,
    written,
    emitLine(obj: object) {
      stdout.write(encodeJsonRpcLine(obj));
    },
    parseWritten() {
      return written
        .join("")
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as Record<string, unknown>);
    },
  };
}

const INIT_RESULT = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    promptCapabilities: { image: true },
  },
  authMethods: [],
};

/** After session/new (or load), driver always calls session/set_mode before prompt. */
async function answerSetMode(
  fake: ReturnType<typeof createFakeAcpChild>,
  sessionId: string,
  modeId = "agent",
  afterCount = 0,
) {
  await waitFor(
    () => fake.parseWritten().filter((m) => m.method === "session/set_mode").length > afterCount,
  );
  const modeReq = fake.parseWritten().filter((m) => m.method === "session/set_mode").at(-1)!;
  expect(modeReq.params).toEqual({ sessionId, modeId });
  fake.emitLine({ jsonrpc: "2.0", id: modeReq.id, result: {} });
}

describe("AcpAgentDriver", () => {
  test.each([{initial:"neon",target:"carbon",initialEffort:"high",targetEffort:"low"},{initial:"gemini-helium",target:"gemini-4-neon",initialEffort:"low",targetEffort:"high"}])("Antigravity applies exact $target, then its thinking level, before prompting", async ({initial,target,initialEffort,targetEffort}) => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const config = (model: string, effort = initialEffort) => ({
      configOptions: [{
        id: "model",
        category: "model",
        type: "select",
        currentValue: model,
        options: [{ value: initial, name: "Initial model" }, { value: target, name: "Selected model" }],
      }, {
        id: "thought_level",
        category: "thought_level",
        type: "select",
        currentValue: effort,
        options: model === target ? [{ value: "low", name: "Low" }, { value: "high", name: "High" }]
          : [{ value: initialEffort, name: initialEffort }],
      }],
    });
    const respond = async (method: string, result: object, index = 0) => {
      await waitFor(() => fake.parseWritten().filter(request => request.method === method).length > index);
      const request = fake.parseWritten().filter(item => item.method === method)[index]!;
      fake.emitLine({ jsonrpc: "2.0", id: request.id, result });
      return request;
    };
    try {
      const eventsPromise = Array.fromAsync(driver.run({
        threadId: "thr_agy_model",
        prompt: "hello",
        workspacePath: "/tmp/ws",
        acpAgentId: "antigravity",
        model: target,
        thinkingLevel: targetEffort,
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
      }));
      await respond("initialize", INIT_RESULT);
      await waitFor(() => fake.parseWritten().some(request => request.method === "session/new"));
      const sendContext = (sessionId: string, used: number, size: number) => fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId, update: { sessionUpdate: "usage_update", used, size } },
      });
      sendContext("agy-session", 0, 1_048_576);
      await respond("session/new", { sessionId: "agy-session", ...config(initial) });
      await waitFor(() => fake.parseWritten().some(request => request.method === "session/set_config_option"));
      expect(fake.parseWritten().some(request => request.method === "session/prompt")).toBe(false);
      const selection = await respond("session/set_config_option", config(target));
      expect(selection.params).toEqual({ sessionId: "agy-session", configId: "model", value: target });
      const effort = await respond("session/set_config_option", config(target, targetEffort), 1);
      expect(effort.params).toEqual({ sessionId: "agy-session", configId: "thought_level", value: targetEffort });
      await waitFor(() => fake.parseWritten().some(request => request.method === "session/prompt"));
      sendContext("different-session", 1, 128_000);
      sendContext("agy-session", 10_862, 0);
      sendContext("agy-session", 10_862, 262_144);
      await respond("session/prompt", {
        stopReason: "end_turn",
        usage: { inputTokens: 2163, outputTokens: 24, cachedReadTokens: 8675, cachedWriteTokens: 0, thoughtTokens: 22, totalTokens: 10862 },
      });
      const events = await eventsPromise;
      expect(events.filter(event => event.type === "context.usage.updated").map(event => event.payload)).toEqual([
        { used: 0, size: 1_048_576 },
        { used: 10_862, size: 262_144 },
      ]);
      expect(events.filter(event => event.type === "usage.recorded").map(event => event.payload)).toEqual([{
        source: "antigravity",
        modelId: target,
        usage: { inputTokens: 2163, outputTokens: 24, cacheReadTokens: 8675, cacheCreationTokens: 0, reasoningTokens: 22 },
      }]);
      expect(fake.parseWritten().some(request => request.method === "session/set_model")).toBe(false);
    } finally {
      driver.dispose("thr_agy_model");
    }
  });

  test("run: handshake → session/new → prompt; maps updates and stopReason", async () => {
    const fake = createFakeAcpChild();
    const spawnFn = mock(() => fake.child);

    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_1",
        prompt: "hello",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    // Wait until initialize request is written
    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "notifications/initialized"));
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    expect(newReq.params).toEqual({ cwd: "/tmp/ws", mcpServers: [] });
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-1" } });

    await answerSetMode(fake, "sess-1");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    expect(promptReq.params).toEqual({
      sessionId: "sess-1",
      prompt: [{ type: "text", text: "hello" }],
    });

    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "hi" },
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      id: promptReq.id,
      result: { stopReason: "end_turn" },
    });

    const events = await eventsPromise;
    expect(events.some((e) => e.type === "agent.started")).toBe(true);
    expect(events.some((e) => e.type === "session.captured")).toBe(true);
    const delta = events.find((e) => e.type === "message.delta");
    expect(delta?.payload).toMatchObject({ type: "eco_stream", text: "hi" });
    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toEqual({ status: "completed" });
    expect(spawnFn).toHaveBeenCalled();
  });

  test("Antigravity validates isolated storage before starting a session and cancels unhandled permissions", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const verifyStorage = mock(async () => {});
    const eventsPromise = Array.fromAsync(driver.run({
      threadId: "thr_antigravity",
      prompt: "hello",
      workspacePath: "/tmp/ws",
      acpAgentId: "antigravity",
      prepareAntigravity: async () => ({
        executable: "/tmp/agy",
        args: ["acp", "--sandbox"],
        env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" },
        verifyStorage,
      }),
    }));

    try {
      await waitFor(() => fake.parseWritten().some(m => m.method === "initialize"));
      const init = fake.parseWritten().find(m => m.method === "initialize")!;
      fake.emitLine({ jsonrpc: "2.0", id: init.id, result: INIT_RESULT });
      await waitFor(() => fake.parseWritten().some(m => m.method === "session/new"));
      expect(verifyStorage).toHaveBeenCalledTimes(1);
      const created = fake.parseWritten().find(m => m.method === "session/new")!;
      fake.emitLine({ jsonrpc: "2.0", id: created.id, result: { sessionId: "agy-session" } });
      await waitFor(() => fake.parseWritten().some(m => m.method === "session/prompt"));
      const prompt = fake.parseWritten().find(m => m.method === "session/prompt")!;
      expect(fake.parseWritten().some(m => m.method === "session/set_mode")).toBe(false);
      fake.emitLine({
        jsonrpc: "2.0", id: "permission", method: "session/request_permission",
        params: {
          sessionId: "agy-session",
          toolCall: { toolCallId: "t1", kind: "execute" },
          options: [{ optionId: "allow", kind: "allow_once" }],
        },
      });
      await waitFor(() => fake.parseWritten().some(m => m.id === "permission"));
      expect(fake.parseWritten().find(m => m.id === "permission")?.result).toEqual({
        outcome: { outcome: "cancelled" },
      });
      fake.emitLine({ jsonrpc: "2.0", id: prompt.id, result: { stopReason: "end_turn" } });
      const events = await eventsPromise;
      expect(events.find(event => event.type === "run.terminal")?.payload).toEqual({ status: "completed" });
    } finally {
      driver.dispose("thr_antigravity");
    }
  });

  test("run: session/new forwards Eco MCP servers in ACP wire shape", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const mcpServers = [
      {
        type: "stdio" as const,
        name: "github",
        command: "uvx",
        args: ["mcp-github"],
        env: [{ name: "TOKEN", value: "abc" }],
      },
    ];

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_mcp",
        prompt: "hello",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        mcpServers,
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    expect(newReq.params).toEqual({ cwd: "/tmp/ws", mcpServers });
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-mcp" } });

    await answerSetMode(fake, "sess-mcp");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
    await eventsPromise;
  });

  test("run: image attachments become ACP image content blocks", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_img",
        prompt: "look",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        attachments: [{ mediaType: "image/png", data: "abc" }],
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-img" } });

    await answerSetMode(fake, "sess-img");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    expect(promptReq.params).toEqual({
      sessionId: "sess-img",
      prompt: [
        { type: "text", text: "look" },
        { type: "image", mimeType: "image/png", data: "abc" },
      ],
    });

    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
    await eventsPromise;
  });

  test("run: attachments fail the turn when initialize does not advertise image", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_noimg",
        prompt: "look",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        attachments: [{ mediaType: "image/png", data: "abc" }],
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({
      jsonrpc: "2.0",
      id: initReq.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { image: false } },
      },
    });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-noimg" } });

    await answerSetMode(fake, "sess-noimg");

    const events = await eventsPromise;
    expect(fake.parseWritten().some((m) => m.method === "session/prompt")).toBe(false);
    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toEqual({
      status: "failed",
      error: "当前 ACP Agent 未声明图片输入能力，无法发送附件。",
      unstarted: true,
    });
  });

  test("run: session/load replay updates are not yielded into the Eco feed", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_resume",
        prompt: "follow up",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-1",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/load"));
    const loadReq = fake.parseWritten().find((m) => m.method === "session/load")!;
    expect(loadReq.params).toEqual({
      sessionId: "sess-1",
      cwd: "/tmp/ws",
      mcpServers: [],
    });
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-1",
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: "old user question" },
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "old assistant answer" },
        },
      },
    });
    fake.emitLine({ jsonrpc: "2.0", id: loadReq.id, result: null });

    await answerSetMode(fake, "sess-1");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "new follow-up answer" },
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      id: promptReq.id,
      result: { stopReason: "end_turn" },
    });

    const events = await eventsPromise;
    const deltas = events.filter((e) => e.type === "message.delta");
    expect(deltas).toHaveLength(1);
    expect(deltas[0]?.payload).toMatchObject({ text: "new follow-up answer" });
    expect(JSON.stringify(events)).not.toContain("old assistant answer");
    expect(JSON.stringify(events)).not.toContain("old user question");
  });

  test("run: session/load models map CLI auto onto wire id before set_model", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_resume_model",
        prompt: "follow up",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-1",
        model: "auto",
        sessionMode: "plan",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/load"));
    const loadReq = fake.parseWritten().find((m) => m.method === "session/load")!;
    fake.emitLine({
      jsonrpc: "2.0",
      id: loadReq.id,
      result: {
        models: {
          currentModelId: "default[]",
          availableModels: [
            { modelId: "default[]", name: "Auto" },
            { modelId: "composer-2.5[fast=true]", name: "composer-2.5" },
          ],
        },
      },
    });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/set_model"));
    const modelReq = fake.parseWritten().find((m) => m.method === "session/set_model")!;
    expect(modelReq.params).toEqual({ sessionId: "sess-1", modelId: "default[]" });
    fake.emitLine({ jsonrpc: "2.0", id: modelReq.id, result: {} });

    await answerSetMode(fake, "sess-1", "plan");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });

    const events = await eventsPromise;
    expect(events.some((e) => e.type === "run.terminal")).toBe(true);
    expect(JSON.stringify(events)).not.toContain("Invalid params");
  });

  test("run: resume without availableModels fails clearly for CLI model id", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_resume_no_models",
        prompt: "follow up",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-1",
        model: "auto",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/load"));
    const loadReq = fake.parseWritten().find((m) => m.method === "session/load")!;
    fake.emitLine({ jsonrpc: "2.0", id: loadReq.id, result: null });

    const events = await eventsPromise;
    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toMatchObject({ status: "failed" });
    expect(String((terminal?.payload as { error?: string })?.error)).toMatch(/availableModels missing/);
    expect(fake.parseWritten().some((m) => m.method === "session/set_model")).toBe(false);
  });

  test("run: session/load forwards Eco MCP servers in ACP wire shape", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const mcpServers = [
      {
        type: "http" as const,
        name: "docs",
        url: "https://example.com/mcp",
        headers: [],
      },
    ];

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_load_mcp",
        prompt: "follow up",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-1",
        mcpServers,
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/load"));
    const loadReq = fake.parseWritten().find((m) => m.method === "session/load")!;
    expect(loadReq.params).toEqual({
      sessionId: "sess-1",
      cwd: "/tmp/ws",
      mcpServers,
    });
    fake.emitLine({ jsonrpc: "2.0", id: loadReq.id, result: null });

    await answerSetMode(fake, "sess-1");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
    await eventsPromise;
  });

  test("cancel soft-cancels without killing; dispose tears down the process", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_cancel",
        prompt: "x",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().length > 0);
    expect(driver.cancel("thr_cancel")).toBe(true);
    expect(fake.child.killed).toBe(false);
    const events = await eventsPromise;
    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toEqual({
      status: "cancelled",
      reason: "cancelled by user",
    });
    expect(JSON.stringify(events)).not.toContain("AcpJsonRpcPeer disposed");
    expect(driver.dispose("thr_cancel")).toBe(true);
    expect(fake.child.killed).toBe(true);
  });

  test("local cancel settles promptly but stop is confirmed only by the exact late ACP session/prompt terminal",async()=>{
    const fake=createFakeAcpChild();
    const {AcpAgentDriver}=await import("../src/acp-agent-driver.js");
    const driver=new AcpAgentDriver({spawnFn:()=>fake.child});
    const observe:string[]=[];
    const id="thr_native_stop";
    try {
      const events=Array.fromAsync(driver.run({threadId:id,prompt:"fixture",workspacePath:"/tmp/ws",acpAgentId:"grok"}));
      await waitFor(()=>fake.parseWritten().some(m=>m.method==="initialize"));
      fake.emitLine({jsonrpc:"2.0",id:fake.parseWritten().find(m=>m.method==="initialize")!.id,result:INIT_RESULT});
      await waitFor(()=>fake.parseWritten().some(m=>m.method==="session/new"));
      fake.emitLine({jsonrpc:"2.0",id:fake.parseWritten().find(m=>m.method==="session/new")!.id,result:{sessionId:"old-session"}});
      await answerSetMode(fake,"old-session");
      await waitFor(()=>fake.parseWritten().some(m=>m.method==="session/prompt"));
      const pid=fake.parseWritten().find(m=>m.method==="session/prompt")!.id;
      expect(driver.observeStopReceipt(id,ref=>observe.push(ref))).toBe(true);
      driver.cancel(id);
      expect((await events).some(e=>e.type==="run.terminal" && e.payload.status==="cancelled")).toBe(true);
      expect(observe).toEqual([]);
      fake.emitLine({jsonrpc:"2.0",id:Number(pid)+99,result:{stopReason:"cancelled"}});
      expect(observe).toEqual([]);
      fake.emitLine({jsonrpc:"2.0",id:pid,result:{stopReason:"cancelled"}});
      await waitFor(()=>observe.length===1);
      fake.emitLine({jsonrpc:"2.0",id:pid,result:{stopReason:"cancelled"}});
      expect(observe).toHaveLength(1);expect(observe[0]).toContain("old-session");
    } finally {driver.dispose(id);}
  });

  test("AbortSignal abort yields run.terminal cancelled", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const ac = new AbortController();

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_abort",
        prompt: "x",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        signal: ac.signal,
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().length > 0);
    ac.abort();
    const events = await eventsPromise;
    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toEqual({
      status: "cancelled",
      reason: "cancelled by user",
    });
  });

  test("model option is recorded on agent.started without modelGap", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_model",
        prompt: "hi",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        model: "gpt-5",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    expect(driver.cancel("thr_model")).toBe(true);
    const events = await eventsPromise;
    const started = events.find((e) => e.type === "agent.started");
    expect(started?.payload).toMatchObject({
      source: "acp",
      acpAgentId: "grok",
      requestedModel: "gpt-5",
      sessionMode: "agent",
    });
    expect((started?.payload as { modelGap?: string } | undefined)?.modelGap).toBeUndefined();
  });

  test("run: sessionMode plan triggers session/set_mode before prompt", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_plan_mode",
        prompt: "plan it",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        sessionMode: "plan",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({
      jsonrpc: "2.0",
      id: newReq.id,
      result: {
        sessionId: "sess_plan",
        models: {
          currentModelId: "default[]",
          availableModels: [{ modelId: "default[]", name: "Auto" }],
        },
      },
    });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/set_mode"));
    const modeReq = fake.parseWritten().find((m) => m.method === "session/set_mode")!;
    expect(modeReq.params).toEqual({ sessionId: "sess_plan", modeId: "plan" });
    fake.emitLine({ jsonrpc: "2.0", id: modeReq.id, result: {} });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });

    const events = await eventsPromise;
    expect(events.some((e) => e.type === "run.terminal")).toBe(true);
  });

  test("run: session/new failure includes stage and redacted stderr", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_new_failed",
        prompt: "hi",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.child.stderr?.write("provider api_key=sk-abcdefghijklmnop exhausted");
    fake.emitLine({
      jsonrpc: "2.0",
      id: newReq.id,
      error: { code: -32000, message: "provider unavailable" },
    });

    const events = await eventsPromise;
    const terminal = events.find((event) => event.type === "run.terminal");
    const error = String((terminal?.payload as { error?: string } | undefined)?.error);
    expect(terminal?.payload).toMatchObject({ status: "failed", unstarted: true });
    expect(error).toContain("Grok ACP session/new failed");
    expect(error).toContain("provider unavailable");
    expect(error).toContain("api_key=[REDACTED]");
    expect(error).not.toContain("sk-abcdefghijklmnop");
    expect(events.some((event) => event.type === "session.captured")).toBe(false);
  });

  test("run: session/load failure identifies continuation stage", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_load_failed",
        prompt: "continue",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-missing",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/load"));
    const loadReq = fake.parseWritten().find((m) => m.method === "session/load")!;
    fake.emitLine({
      jsonrpc: "2.0",
      id: loadReq.id,
      error: { code: -32001, message: "session does not exist" },
    });

    const events = await eventsPromise;
    const terminal = events.find((event) => event.type === "run.terminal");
    expect(String((terminal?.payload as { error?: string } | undefined)?.error)).toContain(
      "Grok ACP session/load failed",
    );
    expect(events.some((event) => event.type === "session.captured")).toBe(false);
  });

  test("run: spawn ENOENT (Grok not installed) yields run.terminal failed, no crash", async () => {
    const fake = createFakeAcpChild();
    const spawnFn = mock(() => {
      // Real child_process delivers ENOENT asynchronously on the `error` event.
      setImmediate(() => {
        fake.child.emit("error", Object.assign(new Error("spawn agent ENOENT"), { code: "ENOENT" }));
      });
      return fake.child;
    });

    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn });

    const events = await (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_enoent",
        prompt: "hi",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toMatchObject({ status: "failed" });
    expect(String((terminal?.payload as { error?: string })?.error)).toContain("ENOENT");
  });

  test("run: per-run env (e.g. CURSOR_API_KEY) is merged into the spawned process env", async () => {
    const fake = createFakeAcpChild();
    let spawnOptions: SpawnOptions | undefined;
    const spawnFn = mock((_cmd: string, _args: readonly string[], opts: SpawnOptions) => {
      spawnOptions = opts;
      setImmediate(() => {
        fake.child.emit("error", Object.assign(new Error("spawn agent ENOENT"), { code: "ENOENT" }));
      });
      return fake.child;
    });

    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn });

    const events = await (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_env",
        prompt: "hi",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        env: { CURSOR_API_KEY: "ck-test-123" },
      })) {
        out.push(event);
      }
      return out;
    })();

    expect(events.some((e) => e.type === "run.terminal")).toBe(true);
    const env = (spawnOptions?.env ?? {}) as Record<string, string | undefined>;
    expect(env.CURSOR_API_KEY).toBe("ck-test-123");
  });

  test("run: create_plan accept → set_mode(agent) → same-session plan continue prompt", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver, ACP_PLAN_CONTINUE_PROMPT } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    let resolveApproval: ((v: { outcome: "accepted" }) => void) | undefined;
    let createPlanParked = false;

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_plan_continue",
        prompt: "plan a tiny change",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        sessionMode: "plan",
        onCreatePlan: () =>
          new Promise((resolve) => {
            createPlanParked = true;
            resolveApproval = resolve;
          }),
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({
      jsonrpc: "2.0",
      id: newReq.id,
      result: { sessionId: "sess-plan", modes: { currentModeId: "plan", availableModes: [] } },
    });

    await answerSetMode(fake, "sess-plan", "plan");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const firstPrompt = fake.parseWritten().find((m) => m.method === "session/prompt")!;

    fake.emitLine({
      jsonrpc: "2.0",
      id: 9001,
      method: "cursor/create_plan",
      params: {
        toolCallId: "call_plan_1",
        name: "Tiny",
        plan: "# Plan\n\nDo the thing.",
        todos: [],
      },
    });

    await waitFor(() => createPlanParked && Boolean(resolveApproval));
    resolveApproval!({ outcome: "accepted" });

    // set_mode(agent) runs before the create_plan JSON-RPC reply is written.
    await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/set_mode").length >= 2);
    const afterAcceptMode = fake
      .parseWritten()
      .filter((m) => m.method === "session/set_mode")
      .at(-1)!;
    expect(afterAcceptMode.params).toEqual({ sessionId: "sess-plan", modeId: "agent" });
    fake.emitLine({ jsonrpc: "2.0", id: afterAcceptMode.id, result: {} });

    await waitFor(() =>
      fake.parseWritten().some((m) => m.id === 9001 && JSON.stringify(m).includes('"accepted"')),
    );
    expect(fake.parseWritten().find((m) => m.id === 9001)).toMatchObject({
      id: 9001,
      result: { outcome: { outcome: "accepted" } },
    });

    // Planning turn ends — Eco continues in the same session.
    fake.emitLine({ jsonrpc: "2.0", id: firstPrompt.id, result: { stopReason: "end_turn" } });

    await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/set_mode").length >= 3);
    const beforeContinueMode = fake
      .parseWritten()
      .filter((m) => m.method === "session/set_mode")
      .at(-1)!;
    fake.emitLine({ jsonrpc: "2.0", id: beforeContinueMode.id, result: {} });

    await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length >= 2);
    const continueReq = fake
      .parseWritten()
      .filter((m) => m.method === "session/prompt")
      .at(-1)!;
    expect(JSON.stringify(continueReq.params)).toContain("approved the plan");
    fake.emitLine({ jsonrpc: "2.0", id: continueReq.id, result: { stopReason: "end_turn" } });

    const events = await eventsPromise;
    expect(
      events.some(
        (e) =>
          e.type === "terminal.output" &&
          (e.payload as { liveType?: string }).liveType === "acp.plan_continue",
      ),
    ).toBe(true);
    expect(ACP_PLAN_CONTINUE_PROMPT).toContain("approved the plan");
  });

  test("run: cursor/update_todos request emits todo.updated with statuses", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_todos",
        prompt: "track tasks",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-todos" } });

    await answerSetMode(fake, "sess-todos");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

    fake.emitLine({
      jsonrpc: "2.0",
      id: 9101,
      method: "cursor/update_todos",
      params: {
        toolCallId: "call_todos",
        todos: [
          { id: "1", content: "Todo #1", status: "completed" },
          { id: "2", content: "Todo #2", status: "in_progress" },
          { id: "3", content: "Todo #3", status: "pending" },
        ],
        merge: false,
      },
    });

    await waitFor(() => fake.parseWritten().some((m) => m.id === 9101));
    expect(fake.parseWritten().find((m) => m.id === 9101)).toMatchObject({
      id: 9101,
      result: {
        outcome: {
          outcome: "accepted",
          todos: [
            { id: "1", content: "Todo #1", status: "completed" },
            { id: "2", content: "Todo #2", status: "in_progress" },
            { id: "3", content: "Todo #3", status: "pending" },
          ],
        },
      },
    });

    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
    const events = await eventsPromise;
    const todo = events.find((e) => e.type === "todo.updated");
    expect(todo?.payload).toMatchObject({
      liveType: "acp.update_todos",
      merge: false,
      todos: [
        { id: "1", content: "Todo #1", status: "completed" },
        { id: "2", content: "Todo #2", status: "in_progress" },
        { id: "3", content: "Todo #3", status: "pending" },
      ],
    });
  });

  test("run: cursor/task opens subagent Cards via agent.started", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const eventsPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_task",
        prompt: "explore auth",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-task" } });

    await answerSetMode(fake, "sess-task");

    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

    fake.emitLine({
      jsonrpc: "2.0",
      id: 9201,
      method: "cursor/task",
      params: {
        toolCallId: "call_explore",
        description: "Explore codebase",
        prompt: "Find auth handlers",
        subagentType: "explore",
      },
    });

    await waitFor(() => fake.parseWritten().some((m) => m.id === 9201));
    expect(fake.parseWritten().find((m) => m.id === 9201)).toMatchObject({
      id: 9201,
      result: {
        outcome: {
          outcome: "completed",
          agentId: "acp-sub:call_explore",
        },
      },
    });

    fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
    const events = await eventsPromise;
    const started = events.find((e) => e.type === "agent.started" && e.agentId === "acp-sub:call_explore");
    expect(started?.payload).toMatchObject({
      liveType: "acp.grok_task",
      parentToolUseId: "call_explore",
      subagent_type: "explore",
      prompt: "Find auth handlers",
    });
    expect(events.some((e) => e.type === "tool.started")).toBe(true);
  });

  test("AGY reloads the same session only when its global Skill selection changes", async () => {
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const children: ReturnType<typeof createFakeAcpChild>[] = [];
    const driver = new AcpAgentDriver({ spawnFn: () => {
      const fake = createFakeAcpChild();
      children.push(fake);
      return fake.child;
    } });
    const threadId = "agy-skills";
    try {
      for (const turn of [0, 1, 2]) {
        const run = Array.fromAsync(driver.run({
          threadId, workspacePath: "/tmp/ws", prompt: "hello", acpAgentId: "antigravity",
          antigravitySkillKeys: turn === 2 ? [] : ["agy:a"],
          ...(turn ? { resumeSessionId: "existing" } : {}),
          prepareAntigravity: async () => ({ executable: "agy", args: ["acp"], env: {}, verifyStorage: async () => {} }),
        }));
        await waitFor(() => children.length === (turn === 2 ? 2 : 1));
        const fake = children.at(-1)!;
        const respond = async (method: string, result: object, index = 0) => {
          const requests = () => fake.parseWritten().filter(item => item.method === method);
          await waitFor(() => requests().length > index);
          const request = requests()[index]!;
          fake.emitLine({ jsonrpc: "2.0", id: request.id, result });
          return request;
        };
        if (turn !== 1) {
          await respond("initialize", INIT_RESULT);
          if (!turn) await respond("session/new", { sessionId: "existing" });
          else expect((await respond("session/load", {})).params).toMatchObject({ sessionId: "existing" });
        }
        await respond("session/prompt", { stopReason: "end_turn" }, turn === 1 ? 1 : 0);
        await run;
      }
      expect(children[0]!.child.killed).toBe(true);
    } finally {
      driver.dispose(threadId);
    }
  });

  test("reuses the same process across turns without re-initialize or session/new", async () => {
    const fake = createFakeAcpChild();
    const spawnFn = mock(() => fake.child);
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn });

    async function runPrompt(prompt: string, resumeSessionId?: string) {
      const eventsPromise = (async () => {
        const out = [];
        for await (const event of driver.run({
          threadId: "thr_reuse",
          prompt,
          workspacePath: "/tmp/ws",
          acpAgentId: "grok",
          ...(resumeSessionId ? { resumeSessionId } : {}),
        })) {
          out.push(event);
        }
        return out;
      })();
      return eventsPromise;
    }

    const first = runPrompt("one");
    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
    fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
    fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "sess-reuse" } });
    await answerSetMode(fake, "sess-reuse");
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const prompt1 = fake.parseWritten().filter((m) => m.method === "session/prompt").at(-1)!;
    fake.emitLine({ jsonrpc: "2.0", id: prompt1.id, result: { stopReason: "end_turn" } });
    const firstEvents = await first;
    expect(firstEvents.some((e) => e.type === "run.terminal")).toBe(true);
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(fake.child.killed).toBe(false);

    const beforeSecond = fake.parseWritten().length;
    const setModeBefore = fake.parseWritten().filter((m) => m.method === "session/set_mode").length;
    const second = runPrompt("two", "sess-reuse");
    await waitFor(() => fake.parseWritten().length > beforeSecond);
    await answerSetMode(fake, "sess-reuse", "agent", setModeBefore);
    await waitFor(
      () => fake.parseWritten().filter((m) => m.method === "session/prompt").length >= 2,
    );
    const prompt2 = fake.parseWritten().filter((m) => m.method === "session/prompt").at(-1)!;
    expect(prompt2.params).toEqual({
      sessionId: "sess-reuse",
      prompt: [{ type: "text", text: "two" }],
    });
    fake.emitLine({ jsonrpc: "2.0", id: prompt2.id, result: { stopReason: "end_turn" } });
    await second;

    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(fake.parseWritten().filter((m) => m.method === "initialize")).toHaveLength(1);
    expect(fake.parseWritten().filter((m) => m.method === "session/new")).toHaveLength(1);
    expect(fake.parseWritten().filter((m) => m.method === "session/load")).toHaveLength(0);
    expect(fake.child.killed).toBe(false);
  });

  test("cancel then next run reuses the same child and only sends a new prompt", async () => {
    const fake = createFakeAcpChild();
    const spawnFn = mock(() => fake.child);
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn });

    const first = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_cancel_reuse",
        prompt: "busy",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-cr" },
    });
    await answerSetMode(fake, "sess-cr");
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    expect(driver.cancel("thr_cancel_reuse")).toBe(true);
    expect(fake.child.killed).toBe(false);
    await first;
    expect(spawnFn).toHaveBeenCalledTimes(1);

    const setModeBefore = fake.parseWritten().filter((m) => m.method === "session/set_mode").length;
    const second = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_cancel_reuse",
        prompt: "after-cancel",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-cr",
      })) {
        out.push(event);
      }
      return out;
    })();
    await answerSetMode(fake, "sess-cr", "agent", setModeBefore);
    await waitFor(
      () => fake.parseWritten().filter((m) => m.method === "session/prompt").length >= 2,
    );
    const prompt2 = fake.parseWritten().filter((m) => m.method === "session/prompt").at(-1)!;
    expect(prompt2.params).toMatchObject({
      sessionId: "sess-cr",
      prompt: [{ type: "text", text: "after-cancel" }],
    });
    fake.emitLine({ jsonrpc: "2.0", id: prompt2.id, result: { stopReason: "end_turn" } });
    await second;
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(fake.parseWritten().filter((m) => m.method === "initialize")).toHaveLength(1);
  });

  test("dispose then run respawns a new process", async () => {
    const fake1 = createFakeAcpChild();
    const fake2 = createFakeAcpChild();
    let spawnCount = 0;
    const spawnFn = mock(() => {
      spawnCount += 1;
      return spawnCount === 1 ? fake1.child : fake2.child;
    });
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn });

    const first = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_dispose",
        prompt: "a",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
      })) {
        out.push(event);
      }
      return out;
    })();
    await waitFor(() => fake1.parseWritten().some((m) => m.method === "initialize"));
    fake1.emitLine({
      jsonrpc: "2.0",
      id: fake1.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake1.parseWritten().some((m) => m.method === "session/new"));
    fake1.emitLine({
      jsonrpc: "2.0",
      id: fake1.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-d1" },
    });
    await answerSetMode(fake1, "sess-d1");
    await waitFor(() => fake1.parseWritten().some((m) => m.method === "session/prompt"));
    const p1 = fake1.parseWritten().find((m) => m.method === "session/prompt")!;
    fake1.emitLine({ jsonrpc: "2.0", id: p1.id, result: { stopReason: "end_turn" } });
    await first;

    expect(driver.dispose("thr_dispose")).toBe(true);
    expect(fake1.child.killed).toBe(true);

    const second = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_dispose",
        prompt: "b",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        resumeSessionId: "sess-d1",
      })) {
        out.push(event);
      }
      return out;
    })();
    await waitFor(() => fake2.parseWritten().some((m) => m.method === "initialize"));
    fake2.emitLine({
      jsonrpc: "2.0",
      id: fake2.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake2.parseWritten().some((m) => m.method === "session/load"));
    fake2.emitLine({
      jsonrpc: "2.0",
      id: fake2.parseWritten().find((m) => m.method === "session/load")!.id,
      result: { sessionId: "sess-d1" },
    });
    await answerSetMode(fake2, "sess-d1");
    await waitFor(() => fake2.parseWritten().some((m) => m.method === "session/prompt"));
    const p2 = fake2.parseWritten().find((m) => m.method === "session/prompt")!;
    fake2.emitLine({ jsonrpc: "2.0", id: p2.id, result: { stopReason: "end_turn" } });
    await second;
    expect(spawnFn).toHaveBeenCalledTimes(2);
  });

  test("antigravity usage.recorded includes ttftMs and generationMs on tool-free turns", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const runPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_agy_speed",
        prompt: "hello",
        workspacePath: "/tmp/ws",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: {
        sessionId: "sess-agy-1",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "gemini-3.1-pro",
            options: [{ value: "gemini-3.1-pro", name: "Gemini 3.1 Pro" }],
          },
        ],
      },
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

    await new Promise((r) => setTimeout(r, 25));
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-agy-1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Hello!" },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 35));
    fake.emitLine({
      jsonrpc: "2.0",
      id: promptReq.id,
      result: {
        stopReason: "end_turn",
        usage: {
          inputTokens: 120,
          outputTokens: 60,
          cachedReadTokens: 0,
          cachedWriteTokens: 0,
          thoughtTokens: 10,
          totalTokens: 180,
        },
      },
    });

    const events = await runPromise;
    const usageEvent = events.find((e) => e.type === "usage.recorded");
    const payload = usageEvent?.payload as {
      source?: string;
      modelId?: string;
      ttftMs?: number;
      generationMs?: number;
    };
    expect(payload?.source).toBe("antigravity");
    expect(payload?.modelId).toBe("gemini-3.1-pro");
    expect(typeof payload?.ttftMs).toBe("number");
    expect(payload!.ttftMs!).toBeGreaterThanOrEqual(15);
    expect(typeof payload?.generationMs).toBe("number");
    expect(payload!.generationMs!).toBeGreaterThanOrEqual(20);
  });

  test("antigravity usage.recorded omits generationMs when the turn invokes tools", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const runPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_agy_tool_speed",
        prompt: "inspect files",
        workspacePath: "/tmp/ws",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: {
        sessionId: "sess-agy-2",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "gemini-3.1-pro",
            options: [{ value: "gemini-3.1-pro", name: "Gemini 3.1 Pro" }],
          },
        ],
      },
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

    await new Promise((r) => setTimeout(r, 25));
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-agy-2",
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Let me check..." },
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-agy-2",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "tc-1",
          title: "Read file",
          kind: "read",
          rawInput: { path: "README.md" },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 35));
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-agy-2",
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "tc-1",
          status: "completed",
          content: [{ type: "content", content: { type: "text", text: "done" } }],
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      id: promptReq.id,
      result: {
        stopReason: "end_turn",
        usage: {
          inputTokens: 200,
          outputTokens: 80,
          cachedReadTokens: 0,
          cachedWriteTokens: 0,
          thoughtTokens: 20,
          totalTokens: 280,
        },
      },
    });

    const events = await runPromise;
    const usageEvent = events.find((e) => e.type === "usage.recorded");
    const payload = usageEvent?.payload as {
      ttftMs?: number;
      generationMs?: number;
    };
    expect(typeof payload?.ttftMs).toBe("number");
    expect(payload!.ttftMs!).toBeGreaterThanOrEqual(15);
    expect(payload?.generationMs).toBeUndefined();
  });

  test.each([
    "NOT_FOUND (code 404): Requested entity was not found.",
    "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
    "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h28m2s.",
  ])("antigravity end_turn after ⚠ %s emits run.terminal failed", async (error) => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const runPromise = (async () => {
      const out = [];
      for await (const event of driver.run({
        threadId: "thr_agy_400",
        prompt: "query tenants",
        workspacePath: "/tmp/ws",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
      })) {
        out.push(event);
      }
      return out;
    })();

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-agy-400" },
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-agy-400",
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Checking query results..." },
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-agy-400",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: `⚠ ${error}`,
          },
        },
      },
    });
    fake.emitLine({
      jsonrpc: "2.0",
      id: promptReq.id,
      result: { stopReason: "end_turn" },
    });

    const events = await runPromise;
    driver.dispose("thr_agy_400");
    const terminal = events.find((e) => e.type === "run.terminal");
    expect(terminal?.payload).toEqual({
      status: "failed",
      error,
    });
  });

  test("listProcesses exposes sanitized proxy endpoint, refuses to stop busy process, and stops idle process", async () => {
    const fake = createFakeAcpChild();
    Object.defineProperty(fake.child, "pid", { value: 42420, configurable: true });
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const runPromise = Array.fromAsync(
      driver.run({
        threadId: "thr_agy_proc",
        prompt: "hello",
        workspacePath: "/tmp/ws-proc",
        acpAgentId: "antigravity",
        accountId: "agy_11111111-1111-1111-1111-111111111111",
        env: { HTTPS_PROXY: "http://alice:super-secret@127.0.0.1:7890" },
        prepareAntigravity: async () => ({
          executable: "/usr/local/bin/agy",
          args: ["acp", "--process-per-session"],
          env: { HTTPS_PROXY: "http://alice:super-secret@127.0.0.1:7890" },
          verifyStorage: async () => {},
        }),
      }),
    );

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    // Even during handshake initialization, the process must be reported as busy and protected from stop.
    expect(driver.listProcesses()).toMatchObject([
      {
        pid: 42420,
        threadId: "thr_agy_proc",
        acpAgentId: "antigravity",
        executable: "/usr/local/bin/agy",
        workspacePath: "/tmp/ws-proc",
        busy: true,
        accountId: "agy_11111111-1111-1111-1111-111111111111",
        proxyEndpoint: "http://127.0.0.1:7890",
      },
    ]);
    expect(driver.stopProcess(42420)).toBe("busy");
    expect(fake.child.killed).toBe(false);

    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-proc" },
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    expect(driver.stopProcess(42420)).toBe("busy");

    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/prompt")!.id,
      result: { stopReason: "end_turn" },
    });
    await runPromise;

    expect(driver.listProcesses()).toMatchObject([{ pid: 42420, busy: false }]);
    expect(driver.stopProcess(42420)).toBe("stopped");
    expect(fake.child.killed).toBe(true);
    expect(driver.listProcesses()).toEqual([]);
    expect(driver.stopProcess(42420)).toBe("not_found");
  });

  test("listProcesses reports the account upstream when Mori bridges a SOCKS proxy to loopback", async () => {
    const fake = createFakeAcpChild();
    Object.defineProperty(fake.child, "pid", { value: 42423, configurable: true });
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    const runPromise = Array.fromAsync(
      driver.run({
        threadId: "thr_agy_bridge",
        prompt: "hello",
        workspacePath: "/tmp/ws-bridge",
        acpAgentId: "antigravity",
        accountId: "agy_22222222-2222-2222-2222-222222222222",
        // The child env can only ever hold the credential-free loopback forwarder, so the host
        // passes the resolved route and it must be reported instead of the env value.
        proxyEndpoint: "socks5://proxy.example.test:1080",
        prepareAntigravity: async () => ({
          executable: "/usr/local/bin/agy",
          args: ["acp", "--process-per-session"],
          env: { HTTPS_PROXY: "http://127.0.0.1:55098" },
          verifyStorage: async () => {},
        }),
      }),
    );

    await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
    expect(driver.listProcesses()).toMatchObject([
      {
        pid: 42423,
        proxyEndpoint: "socks5://proxy.example.test:1080",
      },
    ]);

    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-bridge" },
    });
    await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
    fake.emitLine({
      jsonrpc: "2.0",
      id: fake.parseWritten().find((m) => m.method === "session/prompt")!.id,
      result: { stopReason: "end_turn" },
    });
    await runPromise;

    // The route stays the spawn-time snapshot while the idle process is still registered.
    expect(driver.listProcesses()).toMatchObject([
      { pid: 42423, proxyEndpoint: "socks5://proxy.example.test:1080" },
    ]);
    expect(driver.dispose("thr_agy_bridge")).toBe(true);
  });

  test("reapIdle disposes expired idle connections automatically and keeps busy connections alive", async () => {
    const idleFake = createFakeAcpChild();
    Object.defineProperty(idleFake.child, "pid", { value: 42421, configurable: true });
    const busyFake = createFakeAcpChild();
    Object.defineProperty(busyFake.child, "pid", { value: 42422, configurable: true });
    let spawns = 0;
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({
      spawnFn: () => (spawns++ === 0 ? idleFake.child : busyFake.child),
      idleTimeoutMs: 60,
      idleSweepIntervalMs: 20,
    });

    const idleRun = Array.fromAsync(
      driver.run({
        threadId: "thr_idle",
        prompt: "first",
        workspacePath: "/tmp/ws-idle",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
      }),
    );
    await waitFor(() => idleFake.parseWritten().some((m) => m.method === "initialize"));
    idleFake.emitLine({
      jsonrpc: "2.0",
      id: idleFake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => idleFake.parseWritten().some((m) => m.method === "session/new"));
    idleFake.emitLine({
      jsonrpc: "2.0",
      id: idleFake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-idle" },
    });
    await waitFor(() => idleFake.parseWritten().some((m) => m.method === "session/prompt"));
    idleFake.emitLine({
      jsonrpc: "2.0",
      id: idleFake.parseWritten().find((m) => m.method === "session/prompt")!.id,
      result: { stopReason: "end_turn" },
    });
    await idleRun;

    const busyRun = Array.fromAsync(
      driver.run({
        threadId: "thr_busy",
        prompt: "second",
        workspacePath: "/tmp/ws-busy",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
      }),
    );
    await waitFor(() => busyFake.parseWritten().some((m) => m.method === "initialize"));
    busyFake.emitLine({
      jsonrpc: "2.0",
      id: busyFake.parseWritten().find((m) => m.method === "initialize")!.id,
      result: INIT_RESULT,
    });
    await waitFor(() => busyFake.parseWritten().some((m) => m.method === "session/new"));
    busyFake.emitLine({
      jsonrpc: "2.0",
      id: busyFake.parseWritten().find((m) => m.method === "session/new")!.id,
      result: { sessionId: "sess-busy" },
    });
    await waitFor(() => busyFake.parseWritten().some((m) => m.method === "session/prompt"));

    try {
      // Wait for the automatic idle sweep to dispose the idle connection while keeping the busy one.
      await waitFor(() => idleFake.child.killed, 2000);
      expect(busyFake.child.killed).toBe(false);
      expect(driver.listProcesses().map((item) => item.pid)).toEqual([42422]);

      busyFake.emitLine({
        jsonrpc: "2.0",
        id: busyFake.parseWritten().find((m) => m.method === "session/prompt")!.id,
        result: { stopReason: "end_turn" },
      });
      await busyRun;
    } finally {
      driver.disposeAll();
    }
  });

  test("invalidateAccount disposes idle account processes immediately and retires busy ones once their turn ends", async () => {
    const idleFake = createFakeAcpChild();
    Object.defineProperty(idleFake.child, "pid", { value: 42431, configurable: true });
    const busyFake = createFakeAcpChild();
    Object.defineProperty(busyFake.child, "pid", { value: 42432, configurable: true });
    const otherFake = createFakeAcpChild();
    Object.defineProperty(otherFake.child, "pid", { value: 42433, configurable: true });
    const fakes = [idleFake.child, otherFake.child, busyFake.child];
    let index = 0;
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fakes[index++]! });

    const completeSimpleTurn = async (
      threadId: string,
      accountId: string,
      fake: ReturnType<typeof createFakeAcpChild>,
      sessionId: string,
    ) => {
      const p = Array.fromAsync(
        driver.run({
          threadId,
          prompt: "ping",
          workspacePath: `/tmp/${threadId}`,
          acpAgentId: "antigravity",
          accountId,
          prepareAntigravity: async () => ({
            executable: "agy",
            args: ["acp"],
            env: {},
            verifyStorage: async () => {},
          }),
        }),
      );
      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId },
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "session/prompt")!.id,
        result: { stopReason: "end_turn" },
      });
      await p;
    };

    try {
      await completeSimpleTurn("thr_acct_a_idle", "acct-a", idleFake, "sess-a1");
      await completeSimpleTurn("thr_acct_b_idle", "acct-b", otherFake, "sess-b1");

      const busyRun = Array.fromAsync(
        driver.run({
          threadId: "thr_acct_a_busy",
          prompt: "work",
          workspacePath: "/tmp/thr_acct_a_busy",
          acpAgentId: "antigravity",
          accountId: "acct-a",
          prepareAntigravity: async () => ({
            executable: "agy",
            args: ["acp"],
            env: {},
            verifyStorage: async () => {},
          }),
        }),
      );
      await waitFor(() => busyFake.parseWritten().some((m) => m.method === "initialize"));
      busyFake.emitLine({
        jsonrpc: "2.0",
        id: busyFake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => busyFake.parseWritten().some((m) => m.method === "session/new"));
      busyFake.emitLine({
        jsonrpc: "2.0",
        id: busyFake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "sess-a2" },
      });
      await waitFor(() => busyFake.parseWritten().some((m) => m.method === "session/prompt"));

      const disposedNow = driver.invalidateAccount("antigravity", "acct-a");
      expect(disposedNow).toBe(1);
      expect(idleFake.child.killed).toBe(true);
      expect(otherFake.child.killed).toBe(false);
      expect(busyFake.child.killed).toBe(false);

      busyFake.emitLine({
        jsonrpc: "2.0",
        id: busyFake.parseWritten().find((m) => m.method === "session/prompt")!.id,
        result: { stopReason: "end_turn" },
      });
      await busyRun;

      expect(busyFake.child.killed).toBe(true);
      expect(driver.listProcesses().map((item) => item.pid)).toEqual([42433]);
    } finally {
      driver.disposeAll();
    }
  });

  test("Antigravity mid-turn steer hands turn ownership to concurrent session/prompt and preserves both usages", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const readyCalls: number[] = [];

    const respondPrompt = async (index: number, result: object) => {
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length > index);
      const req = fake.parseWritten().filter((m) => m.method === "session/prompt")[index]!;
      fake.emitLine({ jsonrpc: "2.0", id: req.id, result });
      return req;
    };

    try {
      const eventsPromise = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_steer",
          prompt: "first task",
          workspacePath: "/tmp/ws",
          acpAgentId: "antigravity",
          prepareAntigravity: async () => ({
            executable: "agy",
            args: ["acp"],
            env: {},
            verifyStorage: async () => {},
          }),
          onMidTurnReady: () => readyCalls.push(Date.now()),
        }),
      );

      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      expect(driver.isMidTurnAccepting("thr_agy_steer")).toBe(false);
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });

      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      expect(driver.isMidTurnAccepting("thr_agy_steer")).toBe(false);
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "agy-steer-session" },
      });

      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);
      expect(readyCalls).toHaveLength(1);
      expect(driver.isMidTurnAccepting("thr_agy_steer")).toBe(true);

      // Stream text before steer
      fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "agy-steer-session",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "part 1 " } },
        },
      });

      // Trigger mid-turn steer while prompt #1 is still in flight
      const steerPromise = driver.steer("thr_agy_steer", "adjust direction", {
        attachments: [{ mediaType: "image/png", data: "aW1hZ2U=" }],
      });
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      const steerReq = fake.parseWritten().filter((m) => m.method === "session/prompt")[1]!;
      expect(steerReq.params).toEqual({
        sessionId: "agy-steer-session",
        prompt: [
          { type: "text", text: "adjust direction" },
          { type: "image", mimeType: "image/png", data: "aW1hZ2U=" },
        ],
      });

      // Simulate `agy acp` FinishSteer: prompt #1 resolves immediately with end_turn + segment 1 usage
      await respondPrompt(0, {
        stopReason: "end_turn",
        usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 120 },
      });

      expect(await steerPromise).toEqual({ ok: true });
      // Turn stays alive and still accepts further mid-turn steering
      expect(driver.isMidTurnAccepting("thr_agy_steer")).toBe(true);

      // Subsequent updates belong to prompt #2
      fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "agy-steer-session",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "part 2" } },
        },
      });

      // Final prompt #2 completes
      await respondPrompt(1, {
        stopReason: "end_turn",
        usage: { inputTokens: 150, outputTokens: 30, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 180 },
      });

      const events = await eventsPromise;
      expect(driver.isMidTurnAccepting("thr_agy_steer")).toBe(false);

      const deltas = events
        .filter((event) => event.type === "message.delta")
        .map((event) => (event.payload as { text?: string }).text);
      expect(deltas).toEqual(["part 1 ", "part 2"]);

      const usages = events.filter((event) => event.type === "usage.recorded");
      expect(usages).toHaveLength(2);
      expect(new Set(usages.map((event) => event.id)).size).toBe(2);
      expect(usages.map((event) => (event.payload as { usage: { inputTokens: number } }).usage.inputTokens)).toEqual([
        100,
        150,
      ]);

      const terminals = events.filter((event) => event.type === "run.terminal");
      expect(terminals).toHaveLength(1);
      expect(terminals[0]?.payload).toMatchObject({ status: "completed" });
    } finally {
      driver.dispose("thr_agy_steer");
    }
  });

  test("Antigravity supports chained mid-turn steers (P1 -> P2 -> P3) in strict order", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    try {
      const eventsPromise = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_chain",
          prompt: "p1",
          workspacePath: "/tmp/ws",
          acpAgentId: "antigravity",
          prepareAntigravity: async () => ({
            executable: "agy",
            args: ["acp"],
            env: {},
            verifyStorage: async () => {},
          }),
        }),
      );

      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "agy-chain" },
      });
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);

      // Fire two steers back-to-back; driver serializes P2 before sending P3
      const steer2 = driver.steer("thr_agy_chain", "p2");
      const steer3 = driver.steer("thr_agy_chain", "p3");

      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      expect(fake.parseWritten().filter((m) => m.method === "session/prompt")).toHaveLength(2);

      // P1 hands off to P2
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().filter((m) => m.method === "session/prompt")[0]!.id,
        result: { stopReason: "end_turn" },
      });
      expect(await steer2).toEqual({ ok: true });

      // Now P3 is sent
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 3);
      // P2 hands off to P3
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().filter((m) => m.method === "session/prompt")[1]!.id,
        result: { stopReason: "end_turn" },
      });
      expect(await steer3).toEqual({ ok: true });

      // P3 completes
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().filter((m) => m.method === "session/prompt")[2]!.id,
        result: { stopReason: "end_turn" },
      });

      const events = await eventsPromise;
      const terminals = events.filter((event) => event.type === "run.terminal");
      expect(terminals).toHaveLength(1);
      expect(terminals[0]?.payload).toMatchObject({ status: "completed" });
    } finally {
      driver.dispose("thr_agy_chain");
    }
  });

  test("Antigravity steer server RPC rejection leaves active prompt running and reports deliveryUnknown: false", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });

    try {
      const eventsPromise = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_steer_err",
          prompt: "p1",
          workspacePath: "/tmp/ws",
          acpAgentId: "antigravity",
          prepareAntigravity: async () => ({
            executable: "agy",
            args: ["acp"],
            env: {},
            verifyStorage: async () => {},
          }),
        }),
      );

      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "agy-err" },
      });
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);

      const steerPromise = driver.steer("thr_agy_steer_err", "bad steer");
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      const steerReq = fake.parseWritten().filter((m) => m.method === "session/prompt")[1]!;
      fake.emitLine({
        jsonrpc: "2.0",
        id: steerReq.id,
        error: { code: -32603, message: "Failed to send user message: backend busy" },
      });

      const steerResult = await steerPromise;
      expect(steerResult.ok).toBe(false);
      if (!steerResult.ok) {
        expect(steerResult.deliveryUnknown).toBe(false);
        expect(steerResult.retriable).toBe(true);
        expect(steerResult.reason).toContain("Failed to send user message");
      }

      // Original prompt #1 is still alive and completes normally
      expect(driver.isMidTurnAccepting("thr_agy_steer_err")).toBe(true);
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().filter((m) => m.method === "session/prompt")[0]!.id,
        result: { stopReason: "end_turn" },
      });

      const events = await eventsPromise;
      expect(events.filter((event) => event.type === "run.terminal").map((e) => e.payload)).toEqual([
        expect.objectContaining({ status: "completed" }),
      ]);
    } finally {
      driver.dispose("thr_agy_steer_err");
    }
  });

  test("AGY form elicitation returns on the active JSON-RPC id and keeps the same prompt turn running", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    let resolveElicitation: ((result: { action: "accept"; content: Record<string, unknown> }) => void) | undefined;
    let callbackRequest: Record<string, unknown> | undefined;
    try {
      const eventsPromise = Array.fromAsync(driver.run({
        threadId: "thr_agy_elicitation",
        prompt: "ask the test color",
        workspacePath: "/tmp/ws",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
        onElicitation: (request) => {
          callbackRequest = request;
          return new Promise((resolve) => { resolveElicitation = resolve; });
        },
      }));

      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
      expect(initReq.params).toMatchObject({ clientCapabilities: { elicitation: { form: {} } } });
      fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
      fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "agy-elicit-session" } });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
      const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

      fake.emitLine({
        jsonrpc: "2.0",
        id: 811,
        method: "elicitation/create",
        params: {
          sessionId: "agy-elicit-session",
          mode: "form",
          message: "The agent has a question.",
          requestedSchema: {
            type: "object",
            properties: {
              q1: {
                type: "string",
                title: "Which test color?",
                oneOf: [{ const: "1", title: "Blue" }, { const: "2", title: "Green" }],
              },
            },
          },
        },
      });
      await waitFor(() => callbackRequest !== undefined);
      expect(callbackRequest).toMatchObject({ jsonRpcRequestId: 811, sessionId: "agy-elicit-session", mode: "form" });
      expect(fake.parseWritten().some(
        (m) => m.id === promptReq.id && ("result" in m || "error" in m),
      )).toBe(false);

      resolveElicitation?.({ action: "accept", content: { q1: "2" } });
      await waitFor(() => fake.parseWritten().some((m) => m.id === 811));
      expect(fake.parseWritten().find((m) => m.id === 811)).toEqual({
        jsonrpc: "2.0",
        id: 811,
        result: { action: "accept", content: { q1: "2" } },
      });
      fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
      const events = await eventsPromise;
      expect(events.filter((event) => event.type === "run.terminal").map((event) => event.payload)).toEqual([
        expect.objectContaining({ status: "completed" }),
      ]);
      expect(fake.parseWritten().filter((m) => m.method === "session/prompt")).toHaveLength(1);
    } finally {
      driver.dispose("thr_agy_elicitation");
    }
  });

  test("AGY elicitation without wire toolCallId anchors to the in-flight ask_question tool_call", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    let callbackRequest: Record<string, unknown> | undefined;
    try {
      const eventsPromise = Array.fromAsync(driver.run({
        threadId: "thr_agy_elicitation_anchor",
        prompt: "ask the test color",
        workspacePath: "/tmp/ws",
        acpAgentId: "antigravity",
        prepareAntigravity: async () => ({
          executable: "agy",
          args: ["acp"],
          env: {},
          verifyStorage: async () => {},
        }),
        onElicitation: async (request) => {
          callbackRequest = request;
          return { action: "accept", content: { q1: "1" } };
        },
      }));

      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
      fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
      fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "agy-anchor-session" } });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
      const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;

      fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "agy-anchor-session",
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "call_ask_anchor_1",
            name: "ask_question",
            kind: "other",
            title: "Run ask_question",
            rawInput: { questions: [{ question: "Which test color?", options: ["Blue", "Green"] }] },
          },
        },
      });
      fake.emitLine({
        jsonrpc: "2.0",
        id: 812,
        method: "elicitation/create",
        params: {
          sessionId: "agy-anchor-session",
          mode: "form",
          message: "The agent has a question.",
          requestedSchema: {
            type: "object",
            properties: {
              q1: {
                type: "string",
                title: "Which test color?",
                oneOf: [{ const: "1", title: "Blue" }, { const: "2", title: "Green" }],
              },
              q1_other: { type: "string", title: "Other" },
            },
          },
        },
      });
      await waitFor(() => fake.parseWritten().some((m) => m.id === 812));
      expect(callbackRequest).toMatchObject({ toolCallId: "call_ask_anchor_1" });
      fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
      await eventsPromise;
    } finally {
      driver.dispose("thr_agy_elicitation_anchor");
    }
  });

  test("AGY cancellation resolves an outstanding elicitation once and late UI answers do not leak into the next turn", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    let resolveLate: ((result: { action: "accept"; content: Record<string, unknown> }) => void) | undefined;
    let callbackSignal: AbortSignal | undefined;
    let callbackCalls = 0;
    const base = {
      workspacePath: "/tmp/ws",
      acpAgentId: "antigravity" as const,
      prepareAntigravity: async () => ({
        executable: "agy",
        args: ["acp"],
        env: {},
        verifyStorage: async () => {},
      }),
      onElicitation: (request: { signal: AbortSignal }) => {
        callbackCalls += 1;
        callbackSignal = request.signal;
        return new Promise<{ action: "accept"; content: Record<string, unknown> }>((resolve) => {
          resolveLate = resolve;
        });
      },
    };
    try {
      const firstRun = Array.fromAsync(driver.run({
        ...base,
        threadId: "thr_agy_elicitation_cancel",
        prompt: "first turn",
      }));
      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
      fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
      fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "agy-cancel-session" } });
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);
      fake.emitLine({
        jsonrpc: "2.0",
        id: 812,
        method: "elicitation/create",
        params: {
          sessionId: "agy-cancel-session",
          mode: "form",
          message: "Question",
          requestedSchema: { type: "object", properties: { q1: { type: "string" } } },
        },
      });
      await waitFor(() => callbackSignal !== undefined);
      expect(driver.cancel("thr_agy_elicitation_cancel")).toBe(true);
      await waitFor(() => fake.parseWritten().some((m) => m.id === 812));
      expect(callbackSignal?.aborted).toBe(true);
      expect(fake.parseWritten().find((m) => m.id === 812)).toEqual({
        jsonrpc: "2.0",
        id: 812,
        result: { action: "cancel" },
      });
      const firstEvents = await firstRun;
      expect(firstEvents.filter((event) => event.type === "run.terminal").map((event) => event.payload)).toEqual([
        expect.objectContaining({ status: "cancelled" }),
      ]);

      const secondRun = Array.fromAsync(driver.run({
        ...base,
        threadId: "thr_agy_elicitation_cancel",
        prompt: "second turn",
      }));
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      const promptRequests = fake.parseWritten().filter((m) => m.method === "session/prompt");
      resolveLate?.({ action: "accept", content: { q1: "late" } });
      await Promise.resolve();
      expect(fake.parseWritten().filter((m) => m.id === 812)).toHaveLength(1);
      fake.emitLine({ jsonrpc: "2.0", id: promptRequests[1]!.id, result: { stopReason: "end_turn" } });
      await secondRun;
      expect(callbackCalls).toBe(1);
    } finally {
      driver.dispose("thr_agy_elicitation_cancel");
    }
  });

  test("Grok does not advertise AGY elicitation even if a caller supplies a handler", async () => {
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    let callbackCalls = 0;
    try {
      const eventsPromise = Array.fromAsync(driver.run({
        threadId: "thr_grok_no_elicitation",
        prompt: "hello",
        workspacePath: "/tmp/ws",
        acpAgentId: "grok",
        onElicitation: () => {
          callbackCalls += 1;
          return { action: "accept", content: {} };
        },
      }));
      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
      expect((initReq.params as { clientCapabilities?: unknown }).clientCapabilities).toEqual({});
      fake.emitLine({ jsonrpc: "2.0", id: initReq.id, result: INIT_RESULT });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
      fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "grok-elicitation" } });
      await answerSetMode(fake, "grok-elicitation");
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
      const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
      fake.emitLine({
        jsonrpc: "2.0",
        id: 813,
        method: "elicitation/create",
        params: {
          sessionId: "grok-elicitation",
          mode: "form",
          message: "Unsupported",
          requestedSchema: { type: "object", properties: {} },
        },
      });
      await waitFor(() => fake.parseWritten().some((m) => m.id === 813));
      expect(fake.parseWritten().find((m) => m.id === 813)).toMatchObject({
        id: 813,
        error: { code: -32602 },
      });
      expect(callbackCalls).toBe(0);
      fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
      await eventsPromise;
    } finally {
      driver.dispose("thr_grok_no_elicitation");
    }
  });

  test("Antigravity steer reports deliveryUnknown: true when transport dies in flight, and Grok ACP refuses steer", async () => {
    const agyFake = createFakeAcpChild();
    const grokFake = createFakeAcpChild();
    let spawnCount = 0;
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({
      spawnFn: () => (spawnCount++ === 0 ? agyFake.child : grokFake.child),
    });

    try {
      // 1. Antigravity transport drop during steer -> deliveryUnknown: true
      const agyRun = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_drop",
          prompt: "p1",
          workspacePath: "/tmp/ws",
          acpAgentId: "antigravity",
          prepareAntigravity: async () => ({
            executable: "agy",
            args: ["acp"],
            env: {},
            verifyStorage: async () => {},
          }),
        }),
      );
      await waitFor(() => agyFake.parseWritten().some((m) => m.method === "initialize"));
      agyFake.emitLine({
        jsonrpc: "2.0",
        id: agyFake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => agyFake.parseWritten().some((m) => m.method === "session/new"));
      agyFake.emitLine({
        jsonrpc: "2.0",
        id: agyFake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "agy-drop" },
      });
      await waitFor(() => agyFake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);

      const steerInFlight = driver.steer("thr_agy_drop", "might have landed");
      await waitFor(() => agyFake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      // Child crashes before replying to either prompt
      agyFake.child.emit("exit", 1, null);

      const droppedResult = await steerInFlight;
      expect(droppedResult.ok).toBe(false);
      if (!droppedResult.ok) {
        expect(droppedResult.deliveryUnknown).toBe(true);
        expect(droppedResult.retriable).toBe(false);
      }
      await agyRun;

      // 2. Grok ACP never accepts native mid-turn steer
      const grokRun = Array.fromAsync(
        driver.run({
          threadId: "thr_grok_no_steer",
          prompt: "p1",
          workspacePath: "/tmp/ws",
          acpAgentId: "grok",
        }),
      );
      await waitFor(() => grokFake.parseWritten().some((m) => m.method === "initialize"));
      grokFake.emitLine({
        jsonrpc: "2.0",
        id: grokFake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => grokFake.parseWritten().some((m) => m.method === "session/new"));
      grokFake.emitLine({
        jsonrpc: "2.0",
        id: grokFake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "grok-sess" },
      });
      await answerSetMode(grokFake, "grok-sess");
      await waitFor(() => grokFake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);

      expect(driver.isMidTurnAccepting("thr_grok_no_steer")).toBe(false);
      const grokSteer = await driver.steer("thr_grok_no_steer", "nope");
      expect(grokSteer).toEqual({
        ok: false,
        reason: 'ACP agent "grok" does not support native mid-turn steering.',
        retriable: false,
        deliveryUnknown: false,
      });

      grokFake.emitLine({
        jsonrpc: "2.0",
        id: grokFake.parseWritten().filter((m) => m.method === "session/prompt")[0]!.id,
        result: { stopReason: "end_turn" },
      });
      await grokRun;
    } finally {
      driver.disposeAll();
    }
  });

  test("switches Antigravity session mode via set_config_option, hydrates edited plan artifacts, and rejects Ask mode", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-plan-driver-test-"));
    const planFile = path.join(tmpDir, "implementation_plan.md");
    fs.writeFileSync(planFile, "# 完整最新计划\n\n- 步骤一\n- 步骤二", "utf8");

    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const modeConfig = (currentValue: string) => ({
      configOptions: [
        {
          id: "mode",
          name: "Mode",
          category: "mode",
          type: "select",
          currentValue,
          options: [
            { value: "default", name: "Default" },
            { value: "accept-edits", name: "Accept edits" },
            { value: "plan", name: "Plan" },
          ],
        },
      ],
    });
    const prepareAntigravity = async () => ({
      executable: "agy",
      args: ["acp"],
      env: {},
      verifyStorage: async () => {},
    });

    try {
      // 1. Plan mode switches mode config option from default -> plan and hydrates edit_file artifact from disk.
      const planRun = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_plan_mode",
          prompt: "制定改造计划",
          workspacePath: tmpDir,
          acpAgentId: "antigravity",
          sessionMode: "plan",
          prepareAntigravity,
        }),
      );
      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "initialize")!.id,
        result: INIT_RESULT,
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      fake.emitLine({
        jsonrpc: "2.0",
        id: fake.parseWritten().find((m) => m.method === "session/new")!.id,
        result: { sessionId: "agy-plan-sess", ...modeConfig("default") },
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/set_config_option"));
      const setPlanReq = fake.parseWritten().find((m) => m.method === "session/set_config_option")!;
      expect(setPlanReq.params).toEqual({
        sessionId: "agy-plan-sess",
        configId: "mode",
        value: "plan",
      });
      fake.emitLine({ jsonrpc: "2.0", id: setPlanReq.id, result: modeConfig("plan") });

      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 1);
      const prompt1 = fake.parseWritten().filter((m) => m.method === "session/prompt")[0]!;
      fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "agy-plan-sess",
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "call_edit_plan",
            name: "edit_file",
            status: "completed",
            kind: "edit",
            rawInput: {
              Path: planFile,
              Target: "old",
              Replacement: "new",
              ArtifactMetadata: {
                UserFacing: true,
                RequestFeedback: true,
                Summary: "更新后的计划",
              },
            },
          },
        },
      });
      fake.emitLine({ jsonrpc: "2.0", id: prompt1.id, result: { stopReason: "end_turn" } });
      const planEvents = await planRun;
      const planReady = planEvents.find((e) => e.type === "plan.ready");
      expect(planReady?.payload).toMatchObject({
        source: "antigravity",
        userPrompt: "制定改造计划",
        analysis: "更新后的计划",
        plan: "# 完整最新计划\n\n- 步骤一\n- 步骤二",
        planFilePath: planFile,
      });
      expect((planReady?.payload as Record<string, unknown>).needsFileContent).toBeUndefined();

      // 2. Switching back to Agent mode sets mode config option back to "default".
      const agentRun = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_plan_mode",
          prompt: "执行计划",
          workspacePath: tmpDir,
          acpAgentId: "antigravity",
          resumeSessionId: "agy-plan-sess",
          sessionMode: "agent",
          prepareAntigravity,
        }),
      );
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/set_config_option").length === 2);
      const setDefaultReq = fake.parseWritten().filter((m) => m.method === "session/set_config_option")[1]!;
      expect(setDefaultReq.params).toEqual({
        sessionId: "agy-plan-sess",
        configId: "mode",
        value: "default",
      });
      fake.emitLine({ jsonrpc: "2.0", id: setDefaultReq.id, result: modeConfig("default") });
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      const prompt2 = fake.parseWritten().filter((m) => m.method === "session/prompt")[1]!;
      fake.emitLine({ jsonrpc: "2.0", id: prompt2.id, result: { stopReason: "end_turn" } });
      const agentEvents = await agentRun;
      expect(agentEvents.at(-1)).toMatchObject({ type: "run.terminal", payload: { status: "completed" } });

      // 3. Ask mode is explicitly rejected rather than downgraded.
      const askEvents = await Array.fromAsync(
        driver.run({
          threadId: "thr_agy_plan_mode",
          prompt: "问个问题",
          workspacePath: tmpDir,
          acpAgentId: "antigravity",
          resumeSessionId: "agy-plan-sess",
          sessionMode: "ask",
          prepareAntigravity,
        }),
      );
      expect(askEvents.at(-1)).toMatchObject({
        type: "run.terminal",
        payload: {
          status: "failed",
          error: expect.stringContaining("Antigravity ACP does not support Ask mode."),
        },
      });
    } finally {
      driver.disposeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("queryAntigravityUsage: reuses idle AGY >= 1.5.31 session, serializes ahead of run(), and skips older/mismatched sessions", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-agy-usage-"));
    const fake = createFakeAcpChild();
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
    const prepareAntigravity = async () => ({
      executable: "agy",
      args: ["acp"],
      env: {},
      verifyStorage: async () => {},
    });

    try {
      // Warm up a session bound to agy_acct_1 / gen-1 on agy 1.5.31.
      const warmupRun = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_usage",
          prompt: "hi",
          workspacePath: tmpDir,
          acpAgentId: "antigravity",
          accountId: "agy_acct_1",
          loginGeneration: "gen-1",
          prepareAntigravity,
        }),
      );
      await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
      const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
      fake.emitLine({
        jsonrpc: "2.0",
        id: initReq.id,
        result: { ...INIT_RESULT, agentInfo: { name: "Antigravity ACP Server", version: "1.5.31" } },
      });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
      const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
      fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: "agy-usage-sess" } });
      await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
      const firstPrompt = fake.parseWritten().find((m) => m.method === "session/prompt")!;
      fake.emitLine({ jsonrpc: "2.0", id: firstPrompt.id, result: { stopReason: "end_turn" } });
      await warmupRun;

      // Mismatched account or loginGeneration returns undefined without sending RPC.
      expect(await driver.queryAntigravityUsage({ accountId: "agy_other", loginGeneration: "gen-1" })).toBeUndefined();
      expect(await driver.queryAntigravityUsage({ accountId: "agy_acct_1", loginGeneration: "gen-2" })).toBeUndefined();

      // Start a /usage probe and immediately queue a user turn on the same thread to verify serialization.
      const usagePromise = driver.queryAntigravityUsage({ accountId: "agy_acct_1", loginGeneration: "gen-1" });
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 2);
      const usageReq = fake.parseWritten().filter((m) => m.method === "session/prompt")[1]!;
      expect(usageReq.params).toEqual({
        sessionId: "agy-usage-sess",
        prompt: [{ type: "text", text: "/usage" }],
      });

      const nextUserRun = Array.fromAsync(
        driver.run({
          threadId: "thr_agy_usage",
          prompt: "real follow up",
          workspacePath: tmpDir,
          acpAgentId: "antigravity",
          accountId: "agy_acct_1",
          loginGeneration: "gen-1",
          prepareAntigravity,
        }),
      );
      // User prompt must wait while /usage is in flight.
      await new Promise((r) => setTimeout(r, 25));
      expect(fake.parseWritten().filter((m) => m.method === "session/prompt")).toHaveLength(2);

      // Emit /usage chunks and finish /usage; they must be captured by usagePromise and NOT leak into nextUserRun.
      fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "agy-usage-sess",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 88%" } },
        },
      });
      fake.emitLine({ jsonrpc: "2.0", id: usageReq.id, result: { stopReason: "end_turn" } });
      expect(await usagePromise).toContain("Weekly Limit Remaining: 88%");

      // Now the queued user turn runs cleanly.
      await waitFor(() => fake.parseWritten().filter((m) => m.method === "session/prompt").length === 3);
      const userReq = fake.parseWritten().filter((m) => m.method === "session/prompt")[2]!;
      expect(userReq.params).toEqual({
        sessionId: "agy-usage-sess",
        prompt: [{ type: "text", text: "real follow up" }],
      });
      fake.emitLine({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "agy-usage-sess",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "user reply" } },
        },
      });
      fake.emitLine({ jsonrpc: "2.0", id: userReq.id, result: { stopReason: "end_turn" } });
      const userEvents = await nextUserRun;
      const deltas = userEvents
        .filter((e) => e.type === "message.delta")
        .map((e) => (e.payload as { text?: string }).text)
        .join("");
      expect(deltas).toBe("user reply");
      expect(deltas).not.toContain("Weekly Limit Remaining");
    } finally {
      driver.disposeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("honors explicit eagerMcpServers override on Antigravity while keeping default mori_mcp eager", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "eco-acp-eager-override-"));
    const mcpServers = [{ name: "mori_mcp", type: "http" as const, url: "http://127.0.0.1:4321/mcp", headers: [] }];
    const runWith = async (threadId: string, eagerMcpServers?: readonly string[], systemPromptAppend?: string) => {
      const fake = createFakeAcpChild();
      const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
      try {
        const run = Array.fromAsync(
          driver.run({
            threadId,
            prompt: "hi",
            workspacePath: tmpDir,
            acpAgentId: "antigravity",
            accountId: "agy_acct_1",
            prepareAntigravity: async () => ({
              executable: "/usr/local/bin/agy",
              args: ["acp"],
              env: {},
              verifyStorage: async () => {},
            }),
            mcpServers,
            ...(eagerMcpServers !== undefined ? { eagerMcpServers } : {}),
            ...(systemPromptAppend ? { systemPromptAppend } : {}),
          }),
        );
        await waitFor(() => fake.parseWritten().some((m) => m.method === "initialize"));
        const initReq = fake.parseWritten().find((m) => m.method === "initialize")!;
        fake.emitLine({
          jsonrpc: "2.0",
          id: initReq.id,
          result: { ...INIT_RESULT, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } } },
        });
        await waitFor(() => fake.parseWritten().some((m) => m.method === "session/new"));
        const newReq = fake.parseWritten().find((m) => m.method === "session/new")!;
        fake.emitLine({ jsonrpc: "2.0", id: newReq.id, result: { sessionId: `sess-${threadId}` } });
        await waitFor(() => fake.parseWritten().some((m) => m.method === "session/prompt"));
        const promptReq = fake.parseWritten().find((m) => m.method === "session/prompt")!;
        fake.emitLine({ jsonrpc: "2.0", id: promptReq.id, result: { stopReason: "end_turn" } });
        await run;
        return newReq.params as Record<string, unknown>;
      } finally {
        driver.disposeAll();
      }
    };
    try {
      const defaultParams = await runWith("thr_default_eager");
      expect(defaultParams._meta).toEqual({ antigravity: { eagerMcpServers: ["mori_mcp"] } });

      const lazyParams = await runWith("thr_explicit_lazy", []);
      expect(lazyParams._meta).toBeUndefined();
      const appendedParams = await runWith("thr_system_prompt", [], "Use Mori MCP Hub tools.");
      expect(appendedParams._meta).toEqual({
        antigravity: { systemPrompt: { append: "Use Mori MCP Hub tools." } },
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor timed out");
    }
    await new Promise((r) => setTimeout(r, 5));
  }
}

test("ACP standard child appears in existing activity only for the opted-in parent turn", async () => {
  const fake = createFakeAcpChild();
  const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
  const driver = new AcpAgentDriver({ observeStandardSubagents: true, spawnFn: () => fake.child });
  const answer = async (method: string, result: object) => {
    await waitFor(() => fake.parseWritten().some(request => request.method === method));
    const request = fake.parseWritten().find(item => item.method === method)!;
    fake.emitLine({ jsonrpc: "2.0", id: request.id, result });
    return request;
  };
  const notify = (sessionId: string, update: object) => fake.emitLine({
    jsonrpc: "2.0", method: "session/update", params: { sessionId, update },
  });
  const eventsPromise = Array.fromAsync(driver.run({
    threadId: "standard-acp", prompt: "Analyse", workspacePath: "/tmp/ws",
    acpAgentId: "antigravity", prepareAntigravity: async () => ({
      executable: "fake-acp", args: [], env: {}, verifyStorage: async () => {},
    }),
  }));
  try {
    expect((await answer("initialize", INIT_RESULT)).params).toMatchObject({ clientCapabilities: { subagents: {} } });
    await answer("session/new", { sessionId: "root" });
    await waitFor(() => fake.parseWritten().some(q => q.method === "session/prompt"));
    notify("foreign", { sessionUpdate: "subagent_update", sessionId: "foreign-child", state: { state: "running" } });
    notify("foreign-child", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "foreign output" } });
    notify("root", { sessionUpdate: "subagent_update", sessionId: "child", title: "Review", state: { state: "running" }, capabilities: { cancel: {} } });
    notify("child", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "child output" } });
    await waitFor(() => driver.listCancellableObservedSubagents("standard-acp").length === 1);
    const visibleId = driver.listCancellableObservedSubagents("standard-acp")[0]!;
    expect(visibleId).not.toBe("child");
    expect(await driver.cancelObservedSubagent("other-thread", visibleId)).toBe(false);
    expect(await driver.cancelObservedSubagent("standard-acp", "root")).toBe(false);
    expect(await driver.cancelObservedSubagent("standard-acp", "child")).toBe(false);
    expect(await driver.cancelObservedSubagent("standard-acp", visibleId)).toBe(true);
    expect(await driver.cancelObservedSubagent("standard-acp", visibleId)).toBe(false);
    expect(fake.parseWritten().filter(request => request.method === "session/cancel")).toEqual([
      { jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "child" } },
    ]);
    expect(driver.listCancellableObservedSubagents("standard-acp")).toEqual([]);
    notify("root", { sessionUpdate: "subagent_update", sessionId: "child", state: { state: "idle", stopReason: "cancelled" } });
    await answer("session/prompt", { stopReason: "end_turn" });
    const events = await eventsPromise;
    const lifecycle = events.filter(event => event.payload.source === "agy_child_observation");
    expect(lifecycle.map(event => event.payload.status)).toEqual(["running", "cancelled"]);
    expect(lifecycle[0]?.agentId).toBe(visibleId);
    expect(lifecycle[1]?.agentId).toBe(visibleId);
    expect(events.some(event => event.type === "tool.started" && event.payload.tool_name === "Agent")).toBe(false);
    expect(events.filter(event => event.type === "message.delta").map(event => [event.agentId, event.payload.text]))
      .toEqual([[lifecycle[0]?.agentId, "child output"]]);
  } finally {
    fake.child.kill();
  }
});

test("ACP native child lifecycle remains observable after the parent ends and on the next prompt", async () => {
  const fake = createFakeAcpChild();
  const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
  const driver = new AcpAgentDriver({ observeStandardSubagents: true, spawnFn: () => fake.child });
  type Observation = import("../src/acp-child-observation.js").AcpObservedChildActivity;
  const observed: Observation[] = [];
  const run = (runId: string) => Array.fromAsync(driver.run({
    threadId: "acp-cross-turn", prompt: "Inspect", workspacePath: "/tmp/ws",
    acpAgentId: "antigravity", prepareAntigravity: async () => ({
      executable: "fake-acp", args: [], env: {}, verifyStorage: async () => {},
    }),
    childObservation: { runId, publish: activity => { observed.push(activity); } },
  }));
  const answer = async (method: string, result: object, index = 0) => {
    const requests = () => fake.parseWritten().filter(request => request.method === method);
    await waitFor(() => requests().length > index);
    fake.emitLine({ jsonrpc: "2.0", id: requests()[index]!.id, result });
  };
  const notify = (sessionId: string, update: object) => fake.emitLine({
    jsonrpc: "2.0", method: "session/update", params: { sessionId, update },
  });
  const lifecycle = (sessionId: string, state: object) => notify("parent", {
    sessionUpdate: "subagent_update", sessionId, state, capabilities: { cancel: {} },
  });
  const text = (sessionId: string, body: string) =>
    notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: body } });
  try {
    const turn1 = run("attempt-a");
    await answer("initialize", INIT_RESULT);
    await answer("session/new", { sessionId: "parent" });
    await waitFor(() => fake.parseWritten().some(m => m.method === "session/prompt"));
    lifecycle("child-a", { state: "running" });
    await waitFor(() => observed.length === 1);
    const childId = observed[0]!.agentId;
    expect(driver.listLiveObservedChildren("acp-cross-turn")).toEqual([childId]);
    await answer("session/prompt", { stopReason: "end_turn" });
    expect((await turn1).filter(event => event.agentId === childId)).toEqual([]);
    expect(driver.listLiveObservedChildren("acp-cross-turn")).toEqual([childId]);
    expect(driver.listCancellableObservedSubagents("acp-cross-turn")).toEqual([]);

    text("child-a", "late child output");
    lifecycle("child-a", { state: "idle", stopReason: "end_turn" });
    await waitFor(() => observed.length === 3);
    expect(observed.map(item => [item.agentId, item.anchorRunId, item.event.kind]))
      .toEqual([[childId, "attempt-a", "subagent"], [childId, "attempt-a", "update"], [childId, "attempt-a", "subagent"]]);
    expect(observed.at(-1)?.event.child.stopReason).toBe("end_turn");
    expect(driver.listLiveObservedChildren("acp-cross-turn")).toEqual([]);

    const turn2 = run("attempt-b");
    await waitFor(() => fake.parseWritten().filter(m => m.method === "session/prompt").length === 2);
    lifecycle("child-a", { state: "running" }); // Native reuse of the same child.
    lifecycle("child-b", { state: "running" });
    await waitFor(() => observed.length === 5);
    const newId = observed[4]!.agentId;
    expect(newId).not.toBe(childId);
    expect(observed.slice(3).map(item => [item.agentId, item.anchorRunId]))
      .toEqual([[childId, "attempt-a"], [newId, "attempt-b"]]);
    expect(fake.parseWritten().filter(m => m.method === "session/prompt").map(m => m.params))
      .toEqual([expect.objectContaining({ sessionId: "parent" }), expect.objectContaining({ sessionId: "parent" })]);
    expect(fake.parseWritten().filter(m => m.method === "session/load")).toEqual([]);
    await answer("session/prompt", { stopReason: "end_turn" }, 1);
    await turn2;

    expect(driver.dispose("acp-cross-turn")).toBe(true);
    expect(observed.slice(5).map(item => [item.agentId, item.event.kind]))
      .toEqual([[childId, "detached"], [newId, "detached"]]);
    expect(driver.listLiveObservedChildren("acp-cross-turn")).toEqual([]);
  } finally {
    driver.disposeAll();
  }
});

test("exact Agy forwarding aliases are not reassigned across different ACP connections", async () => {
  const { AcpConnectionChildObservation } = await import("../src/acp-child-observation.js");
  const seen = new Set<string>();
  const native = "2dd83496-2e83-4c9b-ae14-83dc0b4db7c5";
  const bind = (runId: string) => ({
    runId, publish: ({ agentId }: { agentId: string }) => { seen.add(agentId); },
    hasPriorAgyAlias: (id: string) => seen.has(id),
  });
  const first = new AcpConnectionChildObservation("thread", "antigravity", "parent", bind("one"));
  const last = new AcpConnectionChildObservation("thread", "antigravity", "parent", bind("two"));
  const observation = { kind: "subagent" as const, child: { sessionId: native, parentSessionId: "parent",
    rootSessionId: "parent", canCancel: false, state: "running" as const } };
  expect(first.receive(observation)).toBe(true);
  expect(first.liveEntries()[0]?.agentId).toBe(`agy-child:thread:${native}`);
  first.dispose();
  expect(last.receive(observation)).toBe(true);
  expect(last.liveEntries()[0]?.agentId).toStartWith("acp-observed:");
  expect(seen.size).toBe(2);
  last.dispose();
});

test("antigravity session/load preserves early config_option_update when loadSession omits configOptions", async () => {
  const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
  const fake = createFakeAcpChild();
  const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
  const config = (model: string) => ({
    configOptions: [
      { id: "mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default" }, { value: "plan" }] },
      { id: "model", category: "model", type: "select", currentValue: model, options: [{ value: "neon" }, { value: "carbon" }] },
    ],
  });
  const respond = async (method: string, result: object, index = 0) => {
    await waitFor(() => fake.parseWritten().filter(request => request.method === method).length > index);
    const request = fake.parseWritten().filter(item => item.method === method)[index]!;
    fake.emitLine({ jsonrpc: "2.0", id: request.id, result });
    return request;
  };
  try {
    const eventsPromise = Array.fromAsync(driver.run({
      threadId: "thr_agy_load_config_update",
      prompt: "continue",
      workspacePath: "/tmp/ws",
      acpAgentId: "antigravity",
      resumeSessionId: "agy-resumed",
      model: "carbon",
      prepareAntigravity: async () => ({
        executable: "agy",
        args: ["acp"],
        env: {},
        verifyStorage: async () => {},
      }),
    }));
    await respond("initialize", { ...INIT_RESULT, agentCapabilities: { loadSession: true, promptCapabilities: { image: false } } });
    await waitFor(() => fake.parseWritten().some(request => request.method === "session/load"));
    // AGY pushes config_option_update during session/load replay before loadSession resolves with `{}`.
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "agy-resumed",
        update: { sessionUpdate: "config_option_update", ...config("neon") },
      },
    });
    await respond("session/load", {});
    const selection = await respond("session/set_config_option", config("carbon"));
    expect(selection.params).toEqual({ sessionId: "agy-resumed", configId: "model", value: "carbon" });
    await respond("session/prompt", { stopReason: "end_turn" });
    const events = await eventsPromise;
    expect(events.at(-1)?.type).toBe("run.terminal");
    expect(events.at(-1)?.payload).toMatchObject({ status: "completed" });
  } finally {
    driver.dispose("thr_agy_load_config_update");
  }
});

test("antigravity missing model selector fails explicitly with stage, configOptions summary, and redacted stderr", async () => {
  const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
  const fake = createFakeAcpChild();
  const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
  const respond = async (method: string, result: object, index = 0) => {
    await waitFor(() => fake.parseWritten().filter(request => request.method === method).length > index);
    const request = fake.parseWritten().filter(item => item.method === method)[index]!;
    fake.emitLine({ jsonrpc: "2.0", id: request.id, result });
    return request;
  };
  try {
    const eventsPromise = Array.fromAsync(driver.run({
      threadId: "thr_agy_no_model_selector",
      prompt: "hello",
      workspacePath: "/tmp/ws",
      acpAgentId: "antigravity",
      model: "carbon",
      prepareAntigravity: async () => ({
        executable: "agy",
        args: ["acp"],
        env: {},
        verifyStorage: async () => {},
      }),
    }));
    await respond("initialize", INIT_RESULT);
    await waitFor(() => fake.parseWritten().some(request => request.method === "session/new"));
    fake.child.stderr?.write("model catalog fetch failed access_token=secret123456");
    await respond("session/new", {
      sessionId: "agy-empty-models",
      configOptions: [
        { id: "mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default" }] },
      ],
    });
    const events = await eventsPromise;
    const terminal = events.find(event => event.type === "run.terminal");
    expect(terminal?.payload).toMatchObject({ status: "failed" });
    const error = String((terminal?.payload as { error?: unknown } | undefined)?.error ?? "");
    expect(error).toContain("Antigravity ACP session/set_config_option failed:");
    expect(error).toContain("The Antigravity session did not expose a model selector");
    expect(error).toContain("stage=session/new");
    expect(error).toContain("configOptions=[mode]");
    expect(error).toContain("access_token=[REDACTED]");
    expect(error).not.toContain("secret123456");
  } finally {
    driver.dispose("thr_agy_no_model_selector");
  }
});

test("antigravity buffers early available_commands_update emitted during session/new and flushes it after session capture", async () => {
  const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
  const fake = createFakeAcpChild();
  const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
  const respond = async (method: string, result: object, index = 0) => {
    await waitFor(() => fake.parseWritten().filter(request => request.method === method).length > index);
    const request = fake.parseWritten().filter(item => item.method === method)[index]!;
    fake.emitLine({ jsonrpc: "2.0", id: request.id, result });
    return request;
  };
  try {
    const eventsPromise = Array.fromAsync(driver.run({
      threadId: "thr_agy_early_commands",
      prompt: "hello",
      workspacePath: "/tmp/ws",
      acpAgentId: "antigravity",
      prepareAntigravity: async () => ({
        executable: "agy",
        args: ["acp"],
        env: {},
        verifyStorage: async () => {},
      }),
    }));
    await respond("initialize", INIT_RESULT);
    await waitFor(() => fake.parseWritten().some(request => request.method === "session/new"));
    fake.emitLine({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "agy-cmd-sess",
        update: {
          sessionUpdate: "available_commands_update",
          availableCommands: [
            { name: "usage", description: "Show usage" },
            { name: "compact", description: "Compact history" },
          ],
        },
      },
    });
    await respond("session/new", { sessionId: "agy-cmd-sess" });
    await respond("session/prompt", { stopReason: "end_turn" });
    const events = await eventsPromise;
    const cmdEvent = events.find(event => event.type === "available_commands.updated");
    expect(cmdEvent?.payload).toEqual({
      commands: [
        { name: "usage", description: "Show usage" },
        { name: "compact", description: "Compact history" },
      ],
    });
  } finally {
    driver.dispose("thr_agy_early_commands");
  }
});

test("ACP stdin failure rejects initialization and retires the broken process", async () => {
  const fake = createFakeAcpChild();
  const { AcpAgentDriver } = await import("../src/acp-agent-driver.js");
  const driver = new AcpAgentDriver({ spawnFn: () => fake.child });
  const events = Array.fromAsync(driver.run({
    threadId: "thr_epipe", prompt: "hi", workspacePath: "/tmp/ws", acpAgentId: "grok",
  }));
  await waitFor(() => fake.parseWritten().some(request => request.method === "initialize"));
  fake.child.stdin!.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
  const terminal = (await events).find(event => event.type === "run.terminal");
  expect(terminal?.payload).toMatchObject({ status: "failed" });
  expect(JSON.stringify(terminal?.payload)).toContain("acp.session.grok stdin: write EPIPE");
  expect(fake.child.killed).toBe(true);
  expect(driver.listProcesses()).toHaveLength(0);
});
