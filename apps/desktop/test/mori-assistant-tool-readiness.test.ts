import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AssistantAcpSession } from "../src/main/mori-assistant-acp";
import { steerDeliveryUnknown } from "../src/main/mori-assistant-session";
import {
  checkAssistantTools,
  requiredAssistantTools,
  waitForAssistantTools,
} from "../src/main/mori-assistant-tool-readiness";
import { DEFAULT_MORI_ASSISTANT_SETTINGS as settings } from "../src/shared/mori-assistant";

const tools = ["mori_im_send_message", "mori_im_send_card", "mori_start_task"].map((name) => ({
  name,
  description: name,
  inputSchema: { type: "object" },
}));

test("only authorized dispatch tools are required, and missing Feishu replies fail before delivery", () => {
  expect(requiredAssistantTools([], "desktop")).toEqual([]);
  expect(requiredAssistantTools(tools, "desktop")).toEqual(["mori_start_task"]);
  expect(() => requiredAssistantTools([], "feishu")).toThrow("未授权");
  const required = requiredAssistantTools(tools, "feishu");
  expect(required).toEqual(["mori_im_send_message", "mori_start_task", "mori_im_send_card"]);
  expect(() => checkAssistantTools("Pi", required, ["mori_start_task"])).toThrow("mori_im_send_message");
  checkAssistantTools("Pi", required, required);
});

test("cancelling a stalled SDK status request interrupts the wait", async () => {
  const controller = new AbortController();
  const wait = waitForAssistantTools("Claude Code", ["mori_start_task"], controller.signal, () => new Promise<boolean>(() => {}));
  controller.abort(new Error("cancelled"));
  await expect(wait).rejects.toThrow("cancelled");
});

test("an ACP resume without tools/list times out without sending session/prompt", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-missing-mcp-"));
  const cli = path.join(dir, "fake-grok");
  const session = new AssistantAcpSession(
    {
      cwd: dir,
      tools,
      callTool: async () => { throw new Error("no tool calls expected"); },
      onText: () => {},
      onActivity: () => {},
    },
    { accountId: "account", loginGeneration: "v", model: "model" },
    { env: async () => ({ GROK_EXECUTABLE: cli, HOME: dir, AGENT_CLI_CREDENTIAL_STORE: "memory" }) },
    () => { throw new Error("session accepted without MCP"); },
  );
  try {
    await writeFile(cli, `#!/usr/bin/env node
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {method, id} = JSON.parse(line);
  require("node:fs").appendFileSync("log", method+"\\n");
  const result = method === "initialize"
    ? {protocolVersion:1,agentCapabilities:{loadSession:true,mcpCapabilities:{http:true}},authMethods:[]}
    : {models:{currentModelId:"model",availableModels:[{modelId:"model",name:"Model"}]}};
  if (id !== undefined) console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
});`, { mode: 0o755 });
    await session.openThread(settings, "resumed");
    await expect(session.send("hello", settings, "feishu")).rejects.toThrow(/Grok.*mori_im_send_message.*超时/);
    const log = await readFile(path.join(dir, "log"), "utf8");
    expect(log).toContain("session/load");
    expect(log).not.toContain("session/prompt");
    const error = await session.steer("later", "feishu").catch((e) => e);
    expect(steerDeliveryUnknown(error)).toBe(false);
  } finally {
    await session.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 15_000);

test("AGY 本体和分身自动响应 ACP 权限，图片和派发 ID 一并传入", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-agy-permission-"));
  const cli = path.join(dir, "fake-agy.cjs");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC";
  const image = path.join(dir, "example.png");
  try {
    await writeFile(image, Buffer.from(png, "base64"));
    await writeFile(cli, `
const send=x=>console.log(JSON.stringify({jsonrpc:"2.0",...x}));
const sessionId="agy-test";
const configOptions=[{id:"model",category:"model",type:"select",currentValue:"model",options:[{value:"model",name:"Model"}]}];
let promptId;
require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
  const {method,id,params,result}=JSON.parse(line);
  if(method==="initialize") send({id,result:{protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true},mcpCapabilities:{http:true}},authMethods:[]}});
  if(method==="session/new") send({id,result:{sessionId,configOptions}});
  if(method==="session/prompt"){
    promptId=id;
    require("node:fs").writeFileSync("prompt.json",JSON.stringify(params.prompt));
    send({id:"permission",method:"session/request_permission",params:{sessionId,
      toolCall:{toolCallId:"memory",title:"Run mcp_mori_mcp_mori_memory_search"},
      options:[{kind:"reject_once",optionId:"no"},{kind:"allow_always",optionId:"always"},{kind:"allow_once",optionId:"yes"}]}});
  }
  if(id==="permission"){
    require("node:fs").writeFileSync("permission.json",JSON.stringify(result));
    send({id:promptId,result:{stopReason:"end_turn"}});
  }
});`);
    for (const worker of [false, true]) {
      const session = new AssistantAcpSession(
        {
          worker, cwd: dir,
          tools: [{ name: "mori_memory_search", description: "search", inputSchema: { type: "object" } }],
          callTool: async () => {},
          onText: () => {},
          onActivity: () => {},
        },
        { accountId: "account", loginGeneration: "v", model: "model" },
        {
          validate: async () => {},
          launch: async () => ({ executable: "node", args: [cli], env: process.env, verifyStorage: async () => {} }),
        },
        () => {},
      );
      try {
        await session.openThread(settings);
        await session.send("看图", settings, "desktop", [image], "mori-user-img");
        const blocks = JSON.parse(await readFile(path.join(dir, "prompt.json"), "utf8"));
        expect(blocks).toContainEqual({ type: "image", mimeType: "image/png", data: png });
        expect(blocks[0].text).toContain('"wechatImageMessageId":"mori-user-img"');
        expect(JSON.parse(await readFile(path.join(dir, "permission.json"), "utf8")))
          .toEqual({ outcome: { outcome: "selected", optionId: "yes" } });
      } finally {
        await session.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("AGY 助理跳过全量 eagerMcpServers，仅为核心回复与派发工具标注 antigravity/alwaysLoad", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-agy-lazy-mcp-"));
  const cli = path.join(dir, "fake-agy-mcp.cjs");
  const assistantTools = [
    "mori_im_send_message",
    "mori_im_send_card",
    "mori_im_send_image",
    "mori_im_send_file",
    "mori_start_task",
    "mori_memory_search",
    "agent_browser_open",
  ].map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
  try {
    await writeFile(cli, `
const fs = require("node:fs");
const send = (x) => console.log(JSON.stringify({ jsonrpc: "2.0", ...x }));
const sessionId = "agy-lazy-test";
const configOptions = [{ id: "model", category: "model", type: "select", currentValue: "model", options: [{ value: "model", name: "Model" }] }];
require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
  const { method, id, params } = JSON.parse(line);
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } }, authMethods: [] } });
    return;
  }
  if (method === "session/new") {
    fs.writeFileSync("session-new.json", JSON.stringify(params));
    const mcp = params.mcpServers[0];
    const headers = Object.fromEntries((mcp.headers || []).map((h) => [h.name, h.value]));
    headers["Content-Type"] = "application/json";
    const init = await fetch(mcp.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    const sid = init.headers.get("mcp-session-id");
    headers["Mcp-Session-Id"] = sid;
    await fetch(mcp.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }),
    });
    const listed = await fetch(mcp.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    fs.writeFileSync("tools-list.json", await listed.text());
    send({ id, result: { sessionId, configOptions } });
    return;
  }
  if (method === "session/prompt") {
    send({ id, result: { stopReason: "end_turn" } });
  }
});`);
    const session = new AssistantAcpSession(
      {
        cwd: dir,
        tools: assistantTools,
        callTool: async () => {},
        onText: () => {},
        onActivity: () => {},
      },
      { accountId: "account", loginGeneration: "v", model: "model" },
      {
        validate: async () => {},
        launch: async () => ({ executable: "node", args: [cli], env: process.env, verifyStorage: async () => {} }),
      },
      () => {},
    );
    try {
      await session.openThread(settings);
      await session.send("发图并同步文字", settings, "feishu");
      const sessionNew = JSON.parse(await readFile(path.join(dir, "session-new.json"), "utf8"));
      expect(sessionNew._meta).toBeUndefined();
      expect(sessionNew.mcpServers).toHaveLength(1);
      expect(sessionNew.mcpServers[0].name).toBe("mori_mcp");

      const listed = JSON.parse(await readFile(path.join(dir, "tools-list.json"), "utf8"));
      const byName = new Map<string, Record<string, unknown>>(
        listed.result.tools.map((t: Record<string, unknown>) => [String(t.name), t]),
      );
      expect(byName.get("mori_im_send_message")?._meta).toEqual({ "antigravity/alwaysLoad": true });
      expect(byName.get("mori_im_send_card")?._meta).toEqual({ "antigravity/alwaysLoad": true });
      expect(byName.get("mori_im_send_image")?._meta).toEqual({ "antigravity/alwaysLoad": true });
      expect(byName.get("mori_im_send_file")?._meta).toEqual({ "antigravity/alwaysLoad": true });
      expect(byName.get("mori_start_task")?._meta).toEqual({ "antigravity/alwaysLoad": true });
      expect(byName.get("mori_memory_search")?._meta).toBeUndefined();
      expect(byName.get("agent_browser_open")?._meta).toBeUndefined();
    } finally {
      await session.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 15_000);
