import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AssistantAcpSession } from "../src/main/mori-assistant-acp";
import { type AssistantSessionHost, assistantInstructions } from "../src/main/mori-assistant-session";
import { AssistantSubtasks, SubtaskReportBlocked } from "../src/main/mori-assistant-subtasks";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";

const settings = {
  ...DEFAULT_MORI_ASSISTANT_SETTINGS,
  enabled: true,
  subtasksEnabled: true,
  subtaskLimit: 2,
};
const origin = { threadId: "main" };
const binding = {
  agent: "codex" as const,
  modelSource: "chatgpt" as const,
  model: "test",
  providerId: "",
  reasoningEffort: "high" as const,
};
async function until(ready: () => boolean) {
  for (let i = 0; i < 300 && !ready(); i++) await Bun.sleep(5);
  expect(ready()).toBe(true);
}

test("SDK 和 ACP 本体按实际配置获取派发指令，分身和验收会话不获取", () => {
  const host: AssistantSessionHost = {
    assistantKind: "work",
    cwd: tmpdir(),
    tools: ["mori_start_subtask", "mori_list_subtasks"].map((name) => ({
      name,
      description: "",
      inputSchema: {},
    })),
    callTool: async () => {},
    onText: () => {},
    onActivity: () => {},
  };
  const config = { ...settings, agent: "pi" as const, subtaskAgent: "codex" as const };
  const prompt = assistantInstructions(host, config, "test");
  expect(prompt).toContain("继承本轮实际模型、Harness、推理");
  expect(prompt).not.toContain("默认分身为 codex");
  expect(prompt).toContain("需要三个调查就派三个独立可寻址工作");
  expect(prompt).toContain("mori_steer_subtask");
  const personal = assistantInstructions({ ...host, assistantKind: "personal" }, config, "test");
  expect(personal).toContain("你是个人助理");
  expect(personal).toContain("不等待、不轮询");
  for (const variant of [{ worker: true }, { reviewer: true }, { tools: [] }]) {
    expect(assistantInstructions({ ...host, ...variant }, config, "test")).not.toContain(
      "mori_start_subtask",
    );
  }
});

test("原生执行串行插话、去重；未获真实终止证据时保留停止待核对", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-workers-"));
  const calls: string[] = [];
  const reports: string[] = [];
  const finish = new Map<string, () => void>();
  let busy = true;
  const workers = new AssistantSubtasks({
    dir,
    settings: () => settings,
    track: () => {},
    changed: () => {},
    error: (e) => {
      throw e;
    },
    busy: () => busy,
    question: async () => {},
    report: async (task) => {
      reports.push(task.title);
    },
    create: async (task, events) => ({
      canSteer: true,
      openThread: async () => task.taskId,
      close: async () => {},
      send: async () => {
        events.ready();
        await new Promise<void>((resolve) => finish.set(task.title, resolve));
        events.text("same-id", task.title, true);
      },
      cancel: async () => finish.get(task.title)?.(),
      steer: async (text, _source, _images, _id, clientId) => {
        calls.push(task.title + text);
        if (text === "1") await Bun.sleep(15);
        if (text === "unknown") throw new Error("timeout");
        events.consumed(clientId!);
      },
    }),
  });
  try {
    const a = workers.start(origin, "A", "A", "test", binding);
    expect(workers.start(origin, "A", "A", "test", binding).taskId).toBe(a.taskId);
    workers.start(origin, "B", "B", "test", binding);
    const c = workers.start(origin, "C", "C", "test", binding);
    expect(c.status).toBe("waiting");
    await until(() => finish.size === 2);
    const send = (text: string) =>
      workers.control({ action: "steer", taskId: a.taskId, runId: a.runId, text, commandId: text });
    await expect(
      workers.controlFromDesktop(
        { taskId: a.taskId, runId: a.runId, action: "cancel", commandId: "foreign" },
        "other",
      ),
    ).rejects.toThrow("当前会话");
    expect(workers.forThread("other")).toEqual([]);
    await Promise.all([send("1"), send("2"), send("1")]);
    await expect(send("unknown")).rejects.toThrow("送达未知");
    expect((await send("unknown")).inputs.at(-1)?.status).toBe("unknown");
    expect(calls).toEqual(["A1", "A2", "Aunknown"]);
    await workers.control({ taskId: a.taskId, runId: a.runId, action: "cancel", commandId: "stop" });
    await until(() => finish.has("C"));
    finish.get("B")!();
    finish.get("C")!();
    await until(() => workers.list().every((t) => t.status === "completed" || t.status === "interrupted"));
    expect(reports).toEqual([]);
    busy = false;
    workers.pump();
    await until(() => reports.length === 3);
    expect(reports).toEqual(["A","B","C"]);
    expect(workers.list().map((t) => t.result)).toEqual([undefined, "B", "C"]);
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("重启仅拉起未开始的任务，进行中标记中断，未知通知不得重投", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-recover-"));
  const runs: string[] = [];
  const host: ConstructorParameters<typeof AssistantSubtasks>[0] = {
    dir,
    settings: () => settings,
    changed: () => {},
    track: () => {},
    busy: () => false,
    error: (e) => {
      throw e;
    },
    question: async () => {},
    report: async (task) => {
      runs.push("report " + task.title);
    },
    create: async (task, events) => ({
      openThread: async () => task.taskId,
      canSteer: false,
      cancel: async () => {},
      close: async () => {},
      steer: async () => {},
      send: async () => {
        runs.push(task.title);
        events.text("id", task.title, true);
      },
    }),
  };
  try {
    const base = {
      origin,
      threadId: origin.threadId,
      runId: "r",
      agent: "codex",
      inputs: [],
      binding,
      prompt: "test",
      progress: "test",
    };
    for (const [index, status] of ["running", "waiting", "completed"].entries()) {
      const taskId = "S-" + String(index).padStart(12, "0");
      await writeFile(
        path.join(dir, taskId + ".json"),
        JSON.stringify({
          ...base,
          taskId,
          status,
          order: index + 1,
          title: status,
          key: status,
          ...(status === "completed" ? { report: "sending" } : {}),
        }),
      );
    }
    const workers = new AssistantSubtasks(host);
    workers.load();
    workers.pump();
    await until(() => workers.list()[1]?.report === "sent");
    expect(workers.list()[0]?.status).toBe("interrupted");
    expect(workers.list()[2]?.report).toBe("unknown");
    expect(runs).toEqual(["waiting", "report waiting"]);
    await workers.close();
    const again = new AssistantSubtasks(host);
    again.load();
    again.pump();
    await again.close();
    expect(runs).toHaveLength(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Grok 助理使用独立 ACP 绑定与 MCP，恢复原会话，不伪装原生插话", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-grok-"));
  try {
    const cli = path.join(dir, "fake-grok");
    await writeFile(
      cli,
      `#!/usr/bin/env node
const send=x=>console.log(JSON.stringify({jsonrpc:"2.0",...x}));
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,params,id}=JSON.parse(line);
 let result={};
 require("node:fs").appendFileSync("log",method+"\\n");
 if(method==="initialize")result={protocolVersion:1,agentCapabilities:{loadSession:true,mcpCapabilities:{http:true}},authMethods:[]};
 if(method==="session/new"||method==="session/load"){
   if(params.mcpServers?.[0]?.type!=="http"||!params.mcpServers[0].headers.length) process.exit(1);
   result={sessionId:"grok-session",models:{currentModelId:"model",availableModels:[{modelId:"model",name:"Model"}]}};
 }
 if(method==="session/prompt"){
   send({method:"session/update",params:{sessionId:params.sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"ok"}}}});
   result={stopReason:"end_turn"};
 }
 if(id!==undefined)send({id,result});
});`,
      { mode: 0o755 },
    );
    let native: string | undefined;
    for (const worker of [false, true]) {
      const answers: string[] = [];
      const session = new AssistantAcpSession(
        {
          worker,
          cwd: dir,
          tools: [],
          callTool: async () => {},
          onActivity: () => {},
          onText: (_, text, final) => {
            if (final) answers.push(text);
          },
        },
        { accountId: "account", loginGeneration: "version", model: "model" },
        {
          env: async () => ({
            GROK_EXECUTABLE: cli,
            HOME: dir,
            AGENT_CLI_CREDENTIAL_STORE: "memory",
          }),
        },
        (id) => {
          native = id;
        },
      );
      try {
        await session.openThread(settings, native);
        await session.send("hello", settings);
        expect(native).toBe("grok-session");
        expect(session.canSteer).toBe(false);
        expect(answers).toEqual(["ok"]);
      } finally {
        await session.close();
      }
    }
    expect(await readFile(path.join(dir, "log"), "utf8")).toContain("session/load");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("关闭派发后在途分身仍可停止和汇报，解绑与回执丢失均不会改投或重试", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-disabled-workers-"));
  const config = { ...settings, subtaskLimit: 3 };
  const sends: string[] = [];
  const finish = new Map<string, () => void>();
  const host: ConstructorParameters<typeof AssistantSubtasks>[0] = {
    dir,
    settings: () => config,
    busy: () => false,
    track: () => {},
    changed: () => {},
    error: (e) => {
      throw e;
    },
    question: async () => {},
    report: async (task) => {
      if (task.title === "blocked") throw new SubtaskReportBlocked("已解绑");
      sends.push(task.title);
      if (task.title === "lost") throw new Error("回执丢失");
    },
    create: async (task, events) => ({
      canSteer: false,
      openThread: async () => task.taskId,
      send: async () => {
        events.ready();
        await new Promise<void>((resolve) => finish.set(task.title, resolve));
        events.text("id", "done", true);
      },
      close: async () => {},
      cancel: async () => finish.get(task.title)?.(),
      steer: async () => {},
    }),
  };
  const workers = new AssistantSubtasks(host);
  try {
    const start = (title: string) => workers.start(origin, title, title, title, binding);
    const stop = start("stop");
    start("blocked");
    start("lost");
    start("waiting");
    await until(() => finish.size === 3);
    config.subtasksEnabled = false;
    expect(() => start("new")).toThrow("未启用");
    await workers.controlFromDesktop(
      { taskId: stop.taskId, runId: stop.runId, action: "cancel", commandId: "cancel" },
      origin.threadId,
    );
    finish.get("blocked")!();
    finish.get("lost")!();
    await until(() => workers.list()[2]?.report === "unknown");
    expect(workers.list()[1]).toMatchObject({ report: "failed", reportError: "已解绑" });
    expect(workers.list()[3]?.status).toBe("waiting");
    expect(finish.size).toBe(3);
    expect(sends).toEqual(["stop","lost"]);
    await workers.close();
    const again = new AssistantSubtasks(host);
    again.load();
    config.subtasksEnabled = true;
    again.pump();
    await until(() => finish.has("waiting"));
    finish.get("waiting")!();
    await until(() => again.list()[3]?.report === "sent");
    expect(sends).toEqual(["stop","lost", "waiting"]);
    await again.close();
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});
