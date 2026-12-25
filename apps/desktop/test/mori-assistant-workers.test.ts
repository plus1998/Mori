import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reviewWorkerResults } from "../src/main/mori-assistant-review";
import type { MoriAssistantDeps } from "../src/main/mori-assistant-service";
import { parseAssistantSettings } from "../src/main/mori-assistant-store";
import { AssistantSubtasks, type WorkerEvents } from "../src/main/mori-assistant-subtasks";
import {
  withAssistantResource,
  workerToolAccess,
  writeSubtaskFile,
} from "../src/main/mori-assistant-worker-tools";
import { createDefaultWorkAssistantSettings } from "../src/shared/mori-assistant";

const settings = { ...createDefaultWorkAssistantSettings(), enabled: true };
const binding = {
  agent: "codex" as const,
  model: "m",
  providerId: "",
  modelSource: "chatgpt" as const,
  reasoningEffort: "high" as const,
};
const origin = { threadId: "owner" };
type Host = ConstructorParameters<typeof AssistantSubtasks>[0];
async function until(ready: () => boolean) {
  for (let i = 0; i < 250 && !ready(); i++) await Bun.sleep(5);
  expect(ready()).toBe(true);
}
function makeHost(dir: string): Host {
  return {
    dir,
    settings: () => settings,
    busy: () => false,
    track: () => {},
    error: (e) => {
      throw e;
    },
    question: async () => {},
    changed: () => {},
    report: async () => {},
    create: async (task, events) => ({
      openThread: async () => task.taskId,
      send: async () => {
        events.ready();
        events.text("a", task.title, true);
      },
      canSteer: false,
      steer: async () => {},
      cancel: async () => {},
      close: async () => {},
    }),
  };
}

test("共享资源排他执行，取消排队不提前放锁，其他资源不被阻塞", async () => {
  const order: string[] = [];
  const signal = new AbortController().signal;
  const wait = Promise.withResolvers<void>();
  const first = withAssistantResource("test-desktop", signal, async () => {
    order.push("one");
    await wait.promise;
    order.push("done");
  });
  const cancel = new AbortController();
  const second = withAssistantResource("test-desktop", cancel.signal, async () => order.push("cancelled"));
  const third = withAssistantResource("test-desktop", signal, async () => order.push("three"));
  cancel.abort(new Error("cancelled"));
  await expect(second).rejects.toThrow("cancelled");
  await withAssistantResource("test-browser", signal, async () => order.push("browser"));
  expect(order).toEqual(["one", "browser"]);
  wait.resolve();
  await Promise.all([first, third]);
  expect(order).toEqual(["one", "browser", "done", "three"]);
});

test("分身并发写入不覆盖、禁止路径穿越和任意脚本", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-file-"));
  try {
    const signal = new AbortController().signal;
    const write = (name: string, text: string) => writeSubtaskFile(dir, name, text, signal);
    const results = await Promise.allSettled([write("report.md", "first"), write("report.md", "second")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const original = await readFile(path.join(dir, "report.md"), "utf8");
    expect(["first", "second"]).toContain(original);
    await expect(write("../escape.md", "x")).rejects.toThrow("文件名");
    await expect(write("evil.js", "x")).rejects.toThrow("文件名");
    await expect(write("report.md", "x")).rejects.toThrow("已存在");
    expect(await readFile(path.join(dir, "report.md"), "utf8")).toBe(original);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("分身专属标签页、MCP 调用授权和等待审批时撤权", async () => {
  let calls = 0;
  const config = { ...settings, builtInBrowserEnabled: true, mcpServerIds: ["s"] };
  const deps = {
    callBrowserTool: async () => {
      calls++;
      return JSON.stringify({ tabId: "mine" });
    },
    mcp: {
      approvalTarget: (ids: string[]) => {
        if (!ids.includes("s")) throw new Error("撤权");
        return { serverId: "s" };
      },
      call: async () => {
        calls++;
        return "ok";
      },
    },
  } as unknown as MoriAssistantDeps;
  const signal = new AbortController().signal;
  const events = {
    signal,
    activity: () => {},
    ask: async () => {
      config.mcpServerIds = [];
      return "允许";
    },
  } as unknown as WorkerEvents;
  const tool = (name: string) => ({ name, description: "", inputSchema: {} });
  const access = () =>
    workerToolAccess({
      deps,
      viewScreenshot: async () => ({}),
      settings: () => config,
      resources: ["browser", "mcp"],
      scopeId: "a",
      key: "worker",
      mcpIds: ["s"],
      outputDir: tmpdir(),
      events,
      browser: [tool("agent_browser_tab_new"), tool("agent_browser_read"), tool("agent_browser_eval")],
      tools: [tool("mori_mcp_call_tool")],
    });
  const a = access(),
    b = access();
  await a.call("agent_browser_tab_new", {}, signal);
  await a.call("agent_browser_read", { tabId: "mine" }, signal);
  await expect(b.call("agent_browser_read", { tabId: "mine" }, signal)).rejects.toThrow("专用");
  await expect(a.call("agent_browser_eval", { tabId: "mine" }, signal)).rejects.toThrow("权限");
  await expect(a.call("mori_mcp_call_tool", { name: "s:write" }, signal)).rejects.toThrow("MCP");
  config.mcpServerIds = ["s"];
  config.mcpApprovalModes.s = "always_allow";
  const lock = Promise.withResolvers<void>();
  const previous = withAssistantResource("mcp:s", signal, () => lock.promise);
  const queued = a.call("mori_mcp_call_tool", { name: "s:write" }, signal);
  config.mcpApprovalModes.s = "always_ask";
  lock.resolve();
  await previous;
  await expect(queued).rejects.toThrow("审批设置已变更");
  expect(calls).toBe(2);
});

test("继承浏览器工具后分身可以审批执行脚本，列表和操作仅限自己的标签页", async () => {
  const signal = new AbortController().signal;
  const approvals: string[] = [];
  const access = workerToolAccess({
    deps: {
      callBrowserTool: async (name: string) => {
        if (name === "agent_browser_tab_new") return JSON.stringify({ tabId: "mine" });
        if (name === "agent_browser_tab_list") return "[other] private\n[mine] example";
        return "ok";
      },
    } as unknown as MoriAssistantDeps,
    settings: () => ({ ...settings, builtInBrowserEnabled: true }),
    inherited: true, resources: ["browser"], scopeId: "test", key: "worker", mcpIds: [],
    outputDir: tmpdir(), viewScreenshot: async () => ({}),
    events: { signal, ask: async (title: string) => { approvals.push(title); return "允许"; } } as WorkerEvents,
    browser: ["tab_new", "tab_list", "eval"].map(name => ({
      name: "agent_browser_" + name, description: "", inputSchema: {},
    })),
    tools: [],
  });
  await access.call("agent_browser_tab_new", {}, signal);
  expect(await access.call("agent_browser_tab_list", {}, signal)).toBe("[mine] example");
  await expect(access.call("agent_browser_eval", { tabId: "other" }, signal)).rejects.toThrow("专用");
  expect(await access.call("agent_browser_eval", { tabId: "mine", script: "1" }, signal)).toBe("ok");
  expect(approvals).toHaveLength(1);
});

test("本体验收按来源分组，返工限制写入权限，同组最终只汇报一次", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-review-"));
  const host = makeHost(dir);
  const reports: string[] = [];
  const groups: string[][] = [];
  host.review = async (items) => {
    groups.push(items.map((t) => t.title));
    const a = items.find((t) => t.title === "A");
    if (a && !a.revision) return { decision: "rework", taskId: a.taskId, text: "补全来源" };
    if (a) {
      expect(a.binding.resources).toEqual(["browser"]);
      expect(a.binding.assistantTools).toBeUndefined();
    }
    return {
      decision: "accept",
      text: items
        .map((t) => t.title)
        .sort()
        .join("+"),
    };
  };
  host.report = async (t) => {
    reports.push(t.threadId + " " + t.reviewText);
  };
  const workers = new AssistantSubtasks(host);
  try {
    for (const title of ["A", "B", "C"]) {
      workers.start(
        title === "C" ? { threadId: "other" } : origin,
        title,
        title,
        title,
        { ...binding, assistantTools: ["mori_run_project_bash"], resources: ["computer", "mcp", "files", "browser"] },
        undefined,
        undefined,
        "same",
      );
    }
    await until(() => reports.length === 2);
    expect(reports.sort()).toEqual(["other C", "owner A+B"]);
    expect(groups).toHaveLength(3);
    expect(workers.list(origin)[0]?.review).toBe("rework");
    expect(workers.list(origin).filter((t) => t.review === "accepted")).toHaveLength(2);
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("本体验收格式错误不外发，人工重试只重新验收", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-review-fail-"));
  const host = makeHost(dir);
  let attempts = 0,
    runs = 0;
  const reports: string[] = [];
  const create = host.create;
  host.create = (task, events) => {
    runs++;
    return create(task, events);
  };
  host.review = async (items, signal) =>
    reviewWorkerResults(items, settings, dir, signal, async (handlers) => ({
      openThread: async () => "isolated",
      canSteer: false,
      steer: async () => {},
      cancel: async () => {},
      close: async () => {},
      send: async () => {
        expect(handlers.tools).toHaveLength(0);
        handlers.onText(
          "r",
          attempts++ === 0 ? "bad" : JSON.stringify({ decision: "accept", text: "已验证" }),
          true,
        );
      },
    }));
  host.report = async (t) => {
    reports.push(t.reviewText!);
  };
  const workers = new AssistantSubtasks(host);
  try {
    const task = workers.start(origin, "first", "原始结果", "go", binding);
    await until(() => workers.list()[0]?.review === "failed");
    expect(reports).toEqual([]);
    await workers.controlFromDesktop(
      { action: "review", commandId: "retry", taskId: task.taskId, runId: task.runId },
      origin.threadId,
    );
    await until(() => reports.length === 1);
    expect(runs).toBe(1);
    expect(reports).toEqual(["已验证"]);
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("原生恢复需明确操作，只发送补充，不重放第一次指令，旧轮次无法停止新轮次", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-recover-native-"));
  const host = makeHost(dir);
  const messages: string[] = [];
  let attempts = 0;
  host.create = async (_, events) => ({
    openThread: async (_, id) => {
      expect(id).toBe("native-old");
      if (attempts++ === 0) events.captured("wrong-session");
      return id;
    },
    send: async (text) => {
      messages.push(text);
      events.ready();
      events.text("id", "finished", true);
    },
    canSteer: false,
    steer: async () => {},
    cancel: async () => {},
    close: async () => {},
  });
  const workers = new AssistantSubtasks(host);
  try {
    const taskId = "S-aaaaaaaaaaaa";
    await writeFile(
      path.join(dir, taskId + ".json"),
      JSON.stringify({
        taskId,
        threadId: "owner",
        origin,
        order: 1,
        agent: "codex",
        status: "running",
        nativeId: "native-old",
        runId: "old",
        key: "one",
        title: "任务",
        prompt: "不可重复操作",
        binding,
        inputs: [],
      }),
    );
    workers.load();
    workers.pump();
    expect(messages).toEqual([]);
    expect(workers.list()[0]?.canRecover).toBe(true);
    const failed = await workers.controlFromDesktop(
      { taskId, runId: "old", commandId: "try", action: "recover", text: "尝试恢复" },
      "owner",
    );
    await until(() => !!workers.forThread("owner")[0]?.canRecover);
    expect(workers.list()[0]?.inputs[0]?.status).toBe("rejected");
    expect(messages).toEqual([]);
    const task = await workers.controlFromDesktop(
      { taskId, runId: failed.runId, commandId: "recover", action: "recover", text: "仅检查进度" },
      "owner",
    );
    expect(task.runId).not.toBe("old");
    await expect(
      workers.control({ taskId, runId: "old", commandId: "stop", action: "cancel" }),
    ).rejects.toThrow("轮次");
    await until(() => workers.list()[0]?.status === "completed");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("仅检查进度");
    expect(messages[0]).not.toContain("不可重复操作");
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("分身独立配置仅保存账号引用，拒绝重复名称、未知默认项与无代次 ACP", () => {
  const p = {
    name: "调研",
    agent: "codex",
    model: "my-model",
    modelSource: "chatgpt",
    accountId: "a",
    token: "no",
  };
  const parsed = parseAssistantSettings({ subtaskProfiles: [p], defaultSubtaskProfile: "调研" });
  expect(parsed.subtaskProfiles[0]).not.toHaveProperty("token");
  expect(() => parseAssistantSettings({ subtaskProfiles: [p, p] })).toThrow("唯一名称");
  expect(() => parseAssistantSettings({ defaultSubtaskProfile: "missing" })).toThrow("不存在");
  expect(() =>
    parseAssistantSettings({ subtaskProfiles: [{ ...p, modelSource: "acp", agent: "grok" }] }),
  ).toThrow("ACP");
});

test("只有桌面卡片能读取审批参数和成果绝对路径", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-private-"));
  const host = makeHost(dir);
  const create = host.create;
  host.create = async (task, events) => ({
    ...(await create(task, events)),
    send: async () => {
      events.ready();
      events.file(path.join(dir, "result.md"));
      await events.ask("审批", events.signal, "private arguments");
      events.text("id", "done", true);
    },
  });
  const workers = new AssistantSubtasks(host);
  try {
    workers.start(origin, "private", "审批", "go", binding);
    await until(() => workers.list()[0]?.status === "question");
    const card = workers.forThread("owner")[0]!;
    expect(card.approvalDetail).toBe("private arguments");
    expect(card.files).toEqual([path.join(dir, "result.md")]);
    expect(workers.list(origin)[0]?.files).toEqual(["result.md"]);
    expect(workers.list(origin)[0]).not.toHaveProperty("approvalDetail");
    await workers.controlFromDesktop(
      {
        action: "reject",
        commandId: "reject",
        taskId: card.taskId,
        runId: card.runId,
        questionId: card.questionId,
      },
      "owner",
    );
    await until(() => workers.list()[0]?.status === "completed");
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("同组有失败时单独报告失败并标明汇总仅覆盖完成部分", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-partial-"));
  const host = makeHost(dir),
    reports: string[] = [];
  const create = host.create;
  host.create = async (task, events) => {
    if (task.title === "B") throw new Error("failed");
    return create(task, events);
  };
  host.review = async (items) => ({ decision: "accept", text: items.map((t) => t.title).join("+") });
  host.report = async (task) => {
    reports.push(task.reviewText ?? task.progress);
  };
  const workers = new AssistantSubtasks(host);
  try {
    for (const title of ["A", "B"])
      workers.start(origin, title, title, title, binding, undefined, undefined, "same");
    await until(() => reports.length === 2);
    expect(reports).toContain("failed");
    expect(reports.find((r) => r.endsWith("A"))).toContain("仅汇报已完成的部分");
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("删除验收失败的分身仅移除当前记录，重启后保留同组其他任务", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-delete-"));
  const host = makeHost(dir);
  host.review = async () => {
    throw new Error("额度不足");
  };
  const workers = new AssistantSubtasks(host);
  try {
    const first = workers.start(origin, "a", "A", "go", binding, undefined, undefined, "batch");
    const second = workers.start(origin, "b", "B", "go", binding, undefined, undefined, "batch");
    const action = { action: "delete" as const, commandId: "del", taskId: first.taskId, runId: first.runId };
    await expect(workers.controlFromDesktop(action, origin.threadId)).rejects.toThrow("仍在处理");
    await until(() => workers.list().every((task) => task.review === "failed"));
    await expect(workers.control(action, origin)).rejects.toThrow("桌面");
    await expect(workers.controlFromDesktop(action, "other")).rejects.toThrow("无此分身");
    await expect(workers.controlFromDesktop({ ...action, runId: "old" }, origin.threadId)).rejects.toThrow("轮次");
    await workers.controlFromDesktop(action, origin.threadId);
    expect(workers.list().map((task) => task.taskId)).toEqual([second.taskId]);
    const restored = new AssistantSubtasks(host);
    restored.load();
    expect(restored.list()).toEqual(workers.list());
    await restored.close();
  } finally {
    await workers.close();
    await rm(dir, { recursive: true, force: true });
  }
});
