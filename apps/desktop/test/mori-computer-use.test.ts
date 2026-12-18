import { expect, test } from "bun:test";
import { MoriAssistantToolGateway } from "../src/main/mori-assistant-tool-gateway";
import { isMoriComputerAction, MoriComputerUse } from "../src/main/mori-computer-use";
import type { ComputerUseEngine } from "../src/shared/computer-use";

function fixture(initialEngine: ComputerUseEngine = "cua") {
  let enabled = true;
  let engine: ComputerUseEngine = initialEngine;
  const calls: string[] = [];
  const viewed: string[] = [];
  const computer = new MoriComputerUse({
    settings: () => ({ agentIntegrationEnabled: enabled, engine, actionApprovalMode: "always_ask" }),
    gateway: {
      isFeatureAvailableQuick: () =>
        enabled ? { available: true } : { available: false, reason: "电脑操作未开启" },
      listTools: async () => ({
        tools: [
          {
            name: engine === "cua" ? "get_window_state" : "get_app_state",
            inputSchema: { type: "object" },
          },
        ],
      }),
      callTool: async (name, _args, signal) => {
        signal?.throwIfAborted();
        calls.push(name);
        return {
          content: [
            {
              type: "text",
              text: '截图已保存："/tmp/mori-owned.png"。如需分析，请调用 mori_image_view:view_image。',
            },
          ],
        };
      },
    },
    imageView: {
      viewForThread: async (threadId, args) => {
        viewed.push(threadId);
        return { content: [{ type: "text", text: `分析：${args.prompt}` }] };
      },
    },
  });
  return {
    computer,
    calls,
    viewed,
    setEnabled: (value: boolean) => {
      enabled = value;
    },
    setEngine: (value: ComputerUseEngine) => {
      engine = value;
    },
  };
}

test("Mori computer tools obey the global switch, engine allowlist and cancellation", async () => {
  const { computer, calls, setEnabled, setEngine } = fixture("cua");
  const signal = new AbortController().signal;
  setEnabled(false);
  await expect(computer.listTools(signal)).rejects.toThrow("未开启");
  await expect(computer.callTool("one", "click", {}, signal)).rejects.toThrow("未开启");
  expect(calls).toEqual([]);
  setEnabled(true);
  await expect(computer.callTool("one", "shell", {}, signal)).rejects.toThrow("未知");
  await expect(computer.callTool("one", "browser_navigate", {}, signal)).rejects.toThrow("未知");
  await expect(computer.callTool("one", "get_app_state", {}, signal)).rejects.toThrow("未知");
  setEngine("open_computer_use");
  await expect(computer.callTool("one", "get_window_state", {}, signal)).rejects.toThrow("未知");
  const aborted = new AbortController();
  aborted.abort(new Error("stopped"));
  await expect(computer.callTool("one", "click", {}, aborted.signal)).rejects.toThrow("stopped");
  expect(calls).toEqual([]);
  expect(isMoriComputerAction("list_windows")).toBe(false);
  expect(isMoriComputerAction("get_window_state")).toBe(false);
  expect(isMoriComputerAction("get_app_state")).toBe(false);
  expect(isMoriComputerAction("hotkey")).toBe(true);
  expect(isMoriComputerAction("clipboard_read")).toBe(true);
  expect(isMoriComputerAction("run_steps")).toBe(true);
});

test("screenshot analysis is bound to the observing Mori thread and preserves the requested question", async () => {
  const { computer, viewed } = fixture("cua");
  const signal = new AbortController().signal;
  const observed = await computer.callTool("one", "get_window_state", {}, signal);
  expect(JSON.stringify(observed)).toContain("mori_computer_view");
  expect(JSON.stringify(observed)).not.toContain("mori_image_view");
  await expect(
    computer.viewScreenshot("two", "/tmp/mori-owned.png", "当前页面是什么", signal),
  ).rejects.toThrow("当前 Mori 会话");
  await expect(computer.viewScreenshot("one", "/tmp/arbitrary.png", "查看", signal)).rejects.toThrow(
    "当前 Mori 会话",
  );
  expect(await computer.viewScreenshot("one", "/tmp/mori-owned.png", "当前页面是什么", signal)).toEqual({
    content: [{ type: "text", text: "分析：当前页面是什么" }],
  });
  expect(viewed).toEqual(["one"]);
  computer.close();
  await expect(computer.viewScreenshot("one", "/tmp/mori-owned.png", "查看", signal)).rejects.toThrow(
    "当前 Mori 会话",
  );
});

test("Antigravity finishes OAuth discovery before listing authorized assistant tools", async () => {
  const tools = ["mori_im_send_message", "mori_im_send_card", "mori_start_task", "mori_start_subtask"].map(
    (name) => ({ name, description: name, inputSchema: { type: "object" } }),
  );
  const gateway = new MoriAssistantToolGateway(tools, async () => {}, "mori_mcp");
  const config = await gateway.start();
  try {
    const url = String(config.url);
    const headers: Record<string, string> = {
      ...(config.http_headers as Record<string, string>),
      "Content-Type": "application/json",
    };
    const post = (method: string, id?: number) =>
      fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", method, id, params: {} }),
      });
    const init = await post("initialize", 1);
    expect(init.status).toBe(200);
    const sessionId = init.headers.get("mcp-session-id");
    expect(sessionId).toBeTruthy();
    headers["Mcp-Session-Id"] = sessionId!;
    expect((await post("notifications/initialized")).status).toBe(202);

    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const probe = await fetch(new URL(path, url), { signal: AbortSignal.timeout(1500) });
      expect(probe.status).toBe(404);
    }
    const listed = await post("tools/list", 2);
    expect(await listed.json()).toMatchObject({ result: { tools } });
    expect((await fetch(url)).status).toBe(401);
  } finally {
    await gateway.close();
  }
});

test("Mori task gateway rejects a session it no longer knows with 404 so Codex re-initializes", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const gateway = new MoriAssistantToolGateway(
    [{ name: "mori_list_todos", description: "查询待办", inputSchema: { type: "object" } }],
    async (name, args) => {
      calls.push({ name, args });
      return { items: [], projectPath: args.projectPath ?? null };
    },
    "mori_tasks",
  );
  const config = await gateway.start();
  try {
    const headers: Record<string, string> = {
      ...(config.http_headers as Record<string, string>),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    const call = (id: number, args: Record<string, unknown>) =>
      fetch(String(config.url), {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name: "mori_list_todos", arguments: args },
        }),
      }).then(async (response) => ({ status: response.status, body: await response.json() }));

    headers["Mcp-Session-Id"] = "stale-session-evicted-by-idle-ttl";

    // Codex keeps the session ID from initialize. After the 30 minute idle TTL
    // the gateway forgets it, and the thread must not be stranded: 404 is the
    // session-expiry signal used by Codex's pinned rmcp client for recovery.
    const stale = await call(1, {});
    expect(stale.status).toBe(404);
    expect(stale.body).toEqual({ error: "MCP session not found" });
    expect(calls).toEqual([]);

    const initialized = await fetch(String(config.url), {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "codex-probe", version: "1" },
        },
      }),
    });
    expect(initialized.status).toBe(200);
    const session = initialized.headers.get("mcp-session-id");
    expect(session).toBeTruthy();
    headers["Mcp-Session-Id"] = session as string;

    const all = await call(2, {});
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({
      result: { content: [{ text: JSON.stringify({ items: [], projectPath: null }) }] },
    });
    const filtered = await call(3, { projectPath: "/test/project" });
    expect(filtered.status).toBe(200);
    expect(filtered.body).toMatchObject({
      result: { content: [{ text: JSON.stringify({ items: [], projectPath: "/test/project" }) }] },
    });
    expect(calls.map((entry) => entry.args)).toEqual([{}, { projectPath: "/test/project" }]);
  } finally {
    await gateway.close();
  }
});

test.each([
  "mori_computer",
  "mori_tasks",
  "mori_scheduling",
])("runtime %s MCP authenticates calls and propagates failures", async (serverName) => {
  const calls: string[] = [];
  const toolName = serverName === "mori_computer" ? "mori_computer_tools" : serverName === "mori_scheduling" ? "mori_list_schedules" : "mori_create_todo";
  const gateway = new MoriAssistantToolGateway(
    [{ name: toolName, description: "test", inputSchema: { type: "object" } }],
    async (name) => {
      calls.push(name);
      throw new Error("desktop not ready");
    },
    serverName,
  );
  const config = await gateway.start();
  try {
    const request = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: {} },
    };
    const response = await fetch(String(config.url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
    const headers: Record<string, string> = {
      ...(config.http_headers as Record<string, string>),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    const initialized = await fetch(String(config.url), {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      }),
    });
    const session = initialized.headers.get("mcp-session-id");
    if (session) headers["Mcp-Session-Id"] = session;
    const authorized = await fetch(String(config.url), {
      method: "POST",
      headers,
      body: JSON.stringify(request),
    });
    const body = (await authorized.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0]?.text).toBe("desktop not ready");
    expect(calls).toEqual([toolName]);
  } finally {
    await gateway.close();
  }
});

test("分身截图按轮次隔离，视觉模型按原会话解析，释放后不再可读", async () => {
  const { computer, viewed } = fixture();
  const signal = new AbortController().signal;
  const view = (key: string) => computer.viewScreenshot(key, "/tmp/mori-owned.png", "查看", signal, "owner");
  await computer.callTool("run1", "get_window_state", {}, signal);
  await expect(view("run2")).rejects.toThrow("当前 Mori 会话");
  await view("run1");
  computer.release("run1");
  await expect(view("run1")).rejects.toThrow("当前 Mori 会话");
  expect(viewed).toEqual(["owner"]);
});
