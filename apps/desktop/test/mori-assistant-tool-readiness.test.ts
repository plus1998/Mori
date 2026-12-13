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
  const cli = path.join(dir, "fake-cursor");
  const session = new AssistantAcpSession(
    {
      cwd: dir,
      tools,
      callTool: async () => { throw new Error("no tool calls expected"); },
      onText: () => {},
      onActivity: () => {},
    },
    { accountId: "account", loginGeneration: "v", model: "model" },
    { env: async () => ({ CURSOR_AGENT_EXECUTABLE: cli, HOME: dir, AGENT_CLI_CREDENTIAL_STORE: "memory" }) },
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
    await expect(session.send("hello", settings, "feishu")).rejects.toThrow(/Cursor.*mori_im_send_message.*超时/);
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
