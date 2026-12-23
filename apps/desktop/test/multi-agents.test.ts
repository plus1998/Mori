import { afterEach, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MultiAgentsService } from "../src/main/multi-agents-service";
import { recommendAntigravityAccount } from "../src/main/recommended-account-resolver";
import { MultiAgentsWorkspace } from "../src/main/multi-agents-workspace";
import { groupSidebarThreads } from "../src/renderer/multi-agents-sidebar";
import type { ThreadSummary } from "../src/shared/ipc";
import {
  type MultiAgentsConfig,
  type MultiAgentsTaskInput,
  validateMultiAgentsTasks,
} from "../src/shared/multi-agents";
import { parseThreadApprovePlanPayload } from "../src/shared/plan-approval";
import { normalizeThreadRuntimeConfig } from "../src/shared/thread-runtime-config";
import { composerReferenceToken } from "../src/shared/composer-references";

const dirs: string[] = [],
  services: MultiAgentsService[] = [];
afterEach(async () => {
  services.splice(0).forEach((service) => service.close());
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
async function repo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-multi-agents-test-"));
  dirs.push(dir);
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@localhost");
  await fs.writeFile(path.join(dir, "base.txt"), "original\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "initial");
  return dir;
}
const config = (): MultiAgentsConfig => ({
  id: "pair",
  name: "双 Codex",
  mode: "sessions",
  maxConcurrency: 2,
  agentKeys: [],
  members: ["a", "b"].map((id) => ({
    id,
    name: `Coder ${id}`,
    responsibility: `负责 ${id}`,
    coreKind: "codex",
    runtimeConfig: normalizeThreadRuntimeConfig({
      orchestrationSelection: {
        mainModel: { providerId: "openai", modelId: "gpt-test", accountId: `account-${id}` },
        mainPrompt: { mode: "builtin" },
        subagents: { mode: "none" },
      },
      sessionMode: "agent",
    }),
  })),
});
const task = (id: string, memberId = "a", dependsOn: string[] = []): MultiAgentsTaskInput => ({
  id,
  memberId,
  dependsOn,
  title: id,
  instructions: `implement ${id}`,
  scope: [`${id}.txt`],
  acceptance: `test ${id}`,
});
const thread = (id: string, workspacePath: string): ThreadSummary => ({
  id,
  workspacePath,
  title: id,
  prompt: "implement",
  coreKind: "codex",
  status: "idle",
  message: "",
  createdAt: "2026-11-10T00:00:00Z",
  updatedAt: "2026-11-10T00:00:00Z",
});

test("task validation rejects spoofed members, duplicate ids, absent dependencies and cycles", () => {
  expect(() =>
    validateMultiAgentsTasks([{ ...task("x"), threadId: "another-user-thread" } as any], config()),
  ).toThrow("不能指定会话");
  expect(() => validateMultiAgentsTasks([task("x", "unknown")], config())).toThrow("未知成员");
  expect(() => validateMultiAgentsTasks([task("x"), task("x")], config())).toThrow("唯一");
  expect(() => validateMultiAgentsTasks([task("x", "a", ["absent"])], config())).toThrow("不存在");
  expect(() => validateMultiAgentsTasks([task("x", "a", ["y"]), task("y", "b", ["x"])], config())).toThrow(
    "成环",
  );
  validateMultiAgentsTasks([task("x"), task("y", "b", ["x"])], config());
});

test("snapshot includes staged, unstaged and untracked changes without touching the user's branch or index", async () => {
  const dir = await repo(),
    workspace = new MultiAgentsWorkspace();
  await fs.writeFile(path.join(dir, "staged.txt"), "staged\n");
  git(dir, "add", ".");
  await fs.writeFile(path.join(dir, "base.txt"), "changed\n");
  await fs.writeFile(path.join(dir, "untracked.txt"), "untracked\n");
  const head = git(dir, "rev-parse", "HEAD"),
    index = git(dir, "write-tree"),
    status = git(dir, "status", "--porcelain");
  const baseline = await workspace.capture(dir);
  expect(git(dir, "show", `${baseline}:base.txt`)).toBe("changed");
  expect(git(dir, "show", `${baseline}:untracked.txt`)).toBe("untracked");
  expect(git(dir, "show", `${baseline}:staged.txt`)).toBe("staged");
  expect(git(dir, "rev-parse", "HEAD")).toBe(head);
  expect(git(dir, "write-tree")).toBe(index);
  expect(git(dir, "status", "--porcelain")).toBe(status);
  const child = path.join(dir, "..", `${path.basename(dir)}-child`);
  dirs.push(child);
  git(dir, "worktree", "add", "-b", "member-a", child, head);
  await workspace.seed(child, baseline);
  await fs.writeFile(path.join(child, "result.txt"), "member result\n");
  const result = await workspace.capture(child);
  await workspace.integrate(dir, baseline, result);
  await workspace.integrate(dir, baseline, result);
  expect(await fs.readFile(path.join(dir, "result.txt"), "utf8")).toBe("member result\n");
  expect(git(dir, "write-tree")).toBe(index);
  // A conflict must preserve the parent's edits.
  await fs.writeFile(path.join(child, "base.txt"), "child\n");
  const conflict = await workspace.capture(child);
  await fs.writeFile(path.join(dir, "base.txt"), "parent\n");
  await expect(workspace.integrate(dir, baseline, conflict)).rejects.toThrow();
  expect(await fs.readFile(path.join(dir, "base.txt"), "utf8")).toBe("parent\n");
});

async function setup(initialConfig = config()) {
  const dir = await repo();
  // Put database outside the repository so it is never included in a snapshot.
  const dbDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-multi-agents-db-"));
  dirs.push(dbDir);
  const database = path.join(dbDir, "runs.sqlite");
  const threads = new Map<string, ThreadSummary>([["main", thread("main", dir)]]);
  const started: { id: string; accountId: string | undefined }[] = [],
    resumed: { id: string; key: string }[] = [],
    cancelled: string[] = [];
  let notifyFails = false;
  const cancelledNotifications: { threadId: string; runId: string }[] = [];
  const workspace = new MultiAgentsWorkspace();
  const host = {
    recommendAntigravity: async (_modelId: string, _loads: ReadonlyMap<string, number>): Promise<{ accountId: string; generation: string }> => {
      throw new Error("无可用推荐账号");
    },
    nativeAgentKeys: () => ["coder"],
    latestAttempt: (id: string) => ({
      attemptId: `${id}:attempt`,
      status:
        threads.get(id)?.status === "running"
          ? "running"
          : threads.get(id)?.status === "failed"
            ? "failed"
            : "completed",
    }),
    thread: (id: string) => threads.get(id),
    busy: () => false,
    changed: () => {},
    validateMember: () => {},
    start: async (request: any, id: string, title: string, baseline: string) => {
      const child = path.join(dbDir, id);
      git(dir, "worktree", "add", "-b", id, child, "HEAD");
      await workspace.seed(child, baseline);
      const item = {
        ...thread(id, dir),
        title,
        status: "running" as const,
        workLocation: { mode: "isolated" as const, worktree: { worktreePath: child } as any },
      };
      threads.set(id, item);
      item.coreKind = request.coreKind;
      item.runtimeConfig = request.runtimeConfig;
      started.push({ id, accountId: request.runtimeConfig.antigravityAccountId ??
        request.runtimeConfig.orchestrationSelection.mainModel?.accountId });
    },
    resume: async (id: string, _prompt: string, key: string) => {
      if (id === "main" && notifyFails) throw new Error("offline");
      resumed.push({ id, key });
      if (id !== "main") threads.get(id)!.status = "running";
    },
    cancel: async (id: string) => {
      cancelled.push(id);
      const item = threads.get(id);
      if (item) item.status = "idle";
    },
    cancelNotifications: (threadId: string, runId: string) => {
      cancelledNotifications.push({ threadId, runId });
    },
  };
  const service = new MultiAgentsService(new DatabaseSync(database), host);
  services.push(service);
  service.saveConfig(initialConfig);
  threads.get("main")!.runtimeConfig = normalizeThreadRuntimeConfig({ sessionMode: "agent" });
  const plan = {
    referenceId: "plan-1",
    version: 1,
    threadId: "main",
    workspacePath: dir,
    worktreePath: dir,
    userPrompt: "build",
    analysis: "analysis",
    plan: "Build A and B",
  };
  await service.prepare("run-1", "main", "pair", plan, dir);
  const finish = async (taskId: string, content = `${taskId} result\n`) => {
    const current = service.runs()[0]!.tasks.find((task) => task.id === taskId)!;
    const item = threads.get(current.threadId!)!;
    await fs.writeFile(path.join(item.workLocation!.worktree!.worktreePath, `${taskId}.txt`), content);
    await service.tool(item.id, "multi_agents_report", { result: `${taskId} tested` });
    item.status = "idle";
  };
  return {
    dir,
    database,
    host,
    threads,
    started,
    resumed,
    cancelled,
    cancelledNotifications,
    service,
    plan,
    finish,
    setNotifyFails: (value: boolean) => {
      notifyFails = value;
    },
  };
}

test("Agent references start once without a plan and dispatch through isolated sessions to acceptance", async () => {
  const { service, threads, started, finish, dir } = await setup();
  await service.control("run-1", "stop");
  const prompt = `实现新功能 ${composerReferenceToken(service.references()[0]!)}`;
  const reference = service.resolveReference("main", "pair", prompt);
  const args = { configId: reference.configId, requestId: reference.requestId };
  await expect(service.tool("other", "multi_agents_start", args)).rejects.toThrow("明确 @ 引用");
  const [first, second] = await Promise.all([
    service.tool("main", "multi_agents_start", args), service.tool("main", "multi_agents_start", args),
  ]) as any[];
  expect(first.run.id).toBe(second.run.id);
  expect(service.runs()).toHaveLength(2);
  expect(first.run.plan).toBeUndefined();
  expect(first.run.request).toContain("实现新功能");
  expect(first.instructions).toContain("<user_request>");
  expect(first.instructions).not.toContain("<approved_plan");
  expect(first.run.request).not.toContain("@multi_agents{");
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("newfeature")] });
  await service.tick();
  expect(started).toHaveLength(1);
  const childId = service.runs()[0]!.tasks[0]!.threadId!;
  expect(threads.get(childId)!.workLocation?.worktree?.worktreePath).not.toBe(dir);
  await finish("newfeature");
  await service.tick();
  await service.tool("main", "multi_agents_integrate", { taskId: "newfeature" });
  expect(await fs.readFile(path.join(dir, "newfeature.txt"), "utf8")).toContain("newfeature result");
  await service.tool("main", "multi_agents_accept", { review: "Checked actual isolated changes and integration." });
  expect(service.runs()[0]!.status).toBe("completed");
  await service.tool("main", "multi_agents_start", args);
  expect(service.runs()).toHaveLength(2);
});

test("Agent references reject plan mode, stale configurations, missing native members and recursive starts", async () => {
  const { service, threads, host } = await setup();
  await service.control("run-1", "stop");
  const ref = service.resolveReference("main", "pair", "implement feature");
  const args = { configId: ref.configId, requestId: ref.requestId };
  threads.get("main")!.runtimeConfig = normalizeThreadRuntimeConfig({ sessionMode: "plan" });
  await expect(service.tool("main", "multi_agents_start", args)).rejects.toThrow("Agent 模式");
  threads.get("main")!.runtimeConfig = normalizeThreadRuntimeConfig({ sessionMode: "agent" });
  service.deleteConfig("pair");
  await expect(service.tool("main", "multi_agents_start", args)).rejects.toThrow("配置已删除");
  expect(() => service.resolveReference("main", "pair", "task")).toThrow("配置已删除");
  service.saveConfig({ ...config(), mode: "subagents", agentKeys: ["coder", "reviewer"] });
  await expect(service.tool("main", "multi_agents_start", args)).rejects.toThrow("reviewer");
  host.nativeAgentKeys = () => ["coder", "reviewer"];
  const native = await service.tool("main", "multi_agents_start", args) as any;
  expect(native.run.config.mode).toBe("subagents");
  expect(native.instructions).toContain("原生子代理工具");
  expect(native.instructions).toContain("最多 2 个并行");
  await expect(service.tool("main", "multi_agents_stop", { runId: native.run.id })).rejects.toThrow("原生 SubAgents");
  await service.control(native.run.id, "stop");
  service.saveConfig(config());
  const next = service.resolveReference("main", "pair", "another task");
  await service.tool("main", "multi_agents_start", { configId: next.configId, requestId: next.requestId });
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  const childId = service.runs()[0]!.tasks[0]!.threadId!;
  threads.get(childId)!.runtimeConfig = normalizeThreadRuntimeConfig({ sessionMode: "agent" });
  const recursive = service.resolveReference(childId, "pair", "recursive task");
  await expect(service.tool(childId, "multi_agents_start", {
    configId: recursive.configId, requestId: recursive.requestId,
  })).rejects.toThrow("不能递归");
  service.disposeThread("main");
  await expect(service.tool("main", "multi_agents_start", args)).rejects.toThrow("明确 @ 引用");
});

test("Antigravity and Grok dispatch distinct ACP configurations into isolated sessions", async () => {
  const team = config();
  const [agy, grok] = team.members;
  const accountId = "agy_00000000-0000-0000-0000-000000000001";
  for (const member of team.members) {
    member.coreKind = "acp";
    delete member.runtimeConfig.orchestrationSelection!.mainModel;
  }
  agy!.runtimeConfig.antigravityAccountId = accountId;
  agy!.runtimeConfig.antigravityModelId = "gemini-test";
  grok!.runtimeConfig.grokModelId = "auto";
  const { service, started, threads } = await setup(team);
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x"), task("y", "b")] });
  await service.tick();
  const children = started.map(({ id }) => threads.get(id)!);
  expect(children.map(child => child.coreKind)).toEqual(["acp", "acp"]);
  expect(children[0]!.runtimeConfig?.antigravityAccountId).toBe(accountId);
  expect(children[0]!.runtimeConfig?.antigravityModelId).toBe("gemini-test");
  expect(children[1]!.runtimeConfig?.grokModelId).toBe("auto");
  expect(children[1]!.runtimeConfig?.antigravityAccountId).toBeUndefined();
  agy!.runtimeConfig.grokModelId = "auto";
  expect(() => service.saveConfig(team)).toThrow("不能同时配置");
  delete agy!.runtimeConfig.grokModelId;
  delete agy!.runtimeConfig.antigravityModelId;
  expect(() => service.saveConfig(team)).toThrow("请选择 Antigravity 模型");
  agy!.runtimeConfig.antigravityModelId = "gemini-test";
  delete agy!.runtimeConfig.antigravityAccountId;
  expect(() => service.saveConfig(team)).toThrow("请选择 Antigravity 账号");
});

function autoAntigravityTeam() {
  const team = config();
  const member = team.members[0]!;
  member.coreKind = "acp";
  member.autoSelectAntigravityAccount = true;
  delete member.runtimeConfig.orchestrationSelection!.mainModel;
  member.runtimeConfig.antigravityModelId = "gemini-test";
  return team;
}

const highQuota = "agy_00000000-0000-0000-0000-000000000001";
const lowQuota = "agy_00000000-0000-0000-0000-000000000002";

async function chooseAccount(modelId: string, accountLoads: ReadonlyMap<string, number>) {
  const result = await recommendAntigravityAccount({ modelId }, {
    listAntigravityAccounts: () => [lowQuota, highQuota].map(id => ({ id, generation: "login-" + id })),
    agy: async id => ({
      catalog: { models: [{ id: "gemini-test", displayName: "Gemini" }], thinkingLevels: [] },
      quota: {
        fetchedAt: 100,
        windows: [{
          id: "w", group: "Gemini Models", name: "Weekly", window: "weekly",
          remainingFraction: id === highQuota ? 0.9 : 0.05, resetAt: id === highQuota ? 300 : 200,
        }],
      },
    }),
  }, { now: 100, accountLoads });
  if (!result.selected) throw new Error(result.skipped.join(", "));
  return result.selected;
}

test("concurrent auto members spread across accounts, balance reuse, and release finished tasks", async () => {
  const team = autoAntigravityTeam();
  team.members = ["a", "b", "c", "d"].map(id => ({ ...team.members[0]!, id, name: id }));
  team.maxConcurrency = 4;
  const { service, host, started, finish } = await setup(team);
  host.recommendAntigravity = chooseAccount;
  await service.tool("main", "multi_agents_submit_tasks", {
    tasks: [task("x"), task("y", "b"), task("z", "c"), task("u", "d"), task("v", "b", ["y"])],
  });
  await service.tick();
  expect(started.map(item => item.accountId)).toEqual([lowQuota, highQuota, lowQuota, highQuota]);
  await finish("y");
  await service.tick();
  expect(started[4]?.accountId).toBe(highQuota);
});

test("automatic selection respects upcoming fixed members only inside the same dispatch batch", async () => {
  const team = autoAntigravityTeam();
  const fixed = team.members[1]!;
  fixed.coreKind = "acp";
  fixed.runtimeConfig = { ...team.members[0]!.runtimeConfig, antigravityAccountId: lowQuota };
  const { service, host, started, finish } = await setup(team);
  host.recommendAntigravity = chooseAccount;
  await service.tool("main", "multi_agents_submit_tasks", {
    tasks: [task("x"), task("y", "b"), task("z", "a", ["x", "y"]), task("v", "b", ["z"])],
  });
  await service.tick();
  expect(started.map(item => item.accountId)).toEqual([highQuota, lowQuota]);
  await finish("x");
  await finish("y");
  await service.tick();
  expect(started[2]?.accountId).toBe(lowQuota);
});

for (const elapsed of [29_999, 30_000]) {
  test(`Multi-Agents balances across running sessions only within 30s (elapsed ${elapsed}ms)`, async () => {
    const { service, host, started, threads, dir, plan } = await setup(autoAntigravityTeam());
    host.recommendAntigravity = chooseAccount;
    await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
    await service.tick();
    const firstDispatch = service.runs()[0]!.tasks[0]!.dispatchedAt!;
    threads.set("main-2", thread("main-2", dir));
    await service.prepare("run-2", "main-2", "pair", { ...plan, threadId: "main-2" }, dir);
    await service.tool("main-2", "multi_agents_submit_tasks", { tasks: [task("y")] });
    const clock = spyOn(Date, "now").mockReturnValue(firstDispatch + elapsed);
    try {
      await service.tick();
      expect(started.map(item => item.accountId)).toEqual([lowQuota, elapsed < 30_000 ? highQuota : lowQuota]);
    } finally {
      clock.mockRestore();
    }
  });
}

test("a finished session in a run awaiting reconciliation no longer occupies its account", async () => {
  const { service, host, started, threads, dir, plan, finish } = await setup(autoAntigravityTeam());
  host.recommendAntigravity = chooseAccount;
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  await finish("x");
  // The newest run is dispatched before the next tick reconciles the first run.
  threads.set("main-2", thread("main-2", dir));
  await service.prepare("run-2", "main-2", "pair", { ...plan, threadId: "main-2" }, dir);
  await service.tool("main-2", "multi_agents_submit_tasks", { tasks: [task("y")] });
  await service.tick();
  expect(started.map(item => item.accountId)).toEqual([lowQuota, lowQuota]);
});

test("automatic Antigravity selection resolves per new task and keeps the original session on rework", async () => {
  const { service, host, started, threads, resumed, finish } = await setup(autoAntigravityTeam());
  const models: string[] = [];
  host.recommendAntigravity = async modelId => {
    models.push(modelId);
    return { accountId: `agy_00000000-0000-0000-0000-00000000000${models.length}`, generation: `g${models.length}` };
  };
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x"), task("y", "a", ["x"])] });
  await service.tick();
  const first = threads.get(started[0]!.id)!;
  expect(first.runtimeConfig).toMatchObject({
    antigravityAccountId: "agy_00000000-0000-0000-0000-000000000001",
    antigravityLoginGeneration: "g1",
    antigravityModelId: "gemini-test",
  });
  first.status = "failed";
  await service.tick();
  await service.tool("main", "multi_agents_retry", { taskId: "x", instructions: "fix" });
  await service.tick();
  expect(resumed.some(row => row.id === first.id)).toBe(true);
  expect(models).toEqual(["gemini-test"]);
  await finish("x");
  await service.tick();
  expect(models).toEqual(["gemini-test", "gemini-test"]);
  expect(started[1]?.accountId).toBe("agy_00000000-0000-0000-0000-000000000002");
  expect(service.runs()[0]!.config.members[0]!.runtimeConfig.antigravityAccountId).toBeUndefined();
  expect(service.configs()[0]!.members[0]!.runtimeConfig.antigravityAccountId).toBeUndefined();
});

test("automatic Antigravity selection rejects conflicting settings and never launches with missing credentials", async () => {
  const team = autoAntigravityTeam();
  const { service, started } = await setup(team);
  const runtime = team.members[0]!.runtimeConfig;
  runtime.antigravityAccountId = "agy_00000000-0000-0000-0000-000000000001";
  expect(() => service.saveConfig(team)).toThrow("不能绑定");
  delete runtime.antigravityAccountId;
  delete runtime.antigravityModelId;
  expect(() => service.saveConfig(team)).toThrow("请选择 Antigravity 模型");
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  expect(started).toHaveLength(0);
  const failed = service.runs()[0]!.tasks[0]!;
  expect(failed).toMatchObject({ status: "failed", error: "无可用推荐账号" });
  expect(failed.threadId).toBeUndefined();
});

test("independent accounts, bounded concurrency, dependency snapshots, result wake-up and explicit acceptance", async () => {
  const { service, started, resumed, finish, dir, threads } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", {
    tasks: [task("x"), task("y", "b"), task("z", "a", ["x", "y"])],
  });
  await service.tick();
  expect(started.map((item) => item.accountId)).toEqual(["account-a", "account-b"]);
  await expect(service.tool("main", "multi_agents_accept", { review: "looks good" })).rejects.toThrow(
    "未完成",
  );
  await finish("x");
  await finish("y");
  await service.tick();
  const z = service.runs()[0]!.tasks.find((task) => task.id === "z")!;
  const zPath = threads.get(z.threadId!)!.workLocation!.worktree!.worktreePath;
  expect(await fs.readFile(path.join(zPath, "x.txt"), "utf8")).toBe("x result\n");
  expect(await fs.readFile(path.join(zPath, "y.txt"), "utf8")).toBe("y result\n");
  await finish("z");
  await service.tick();
  expect(service.runs()[0]!.status).toBe("awaiting_review");
  expect(resumed.filter((item) => item.id === "main")).toHaveLength(1);
  await service.tick();
  expect(resumed.filter((item) => item.id === "main")).toHaveLength(1);
  await expect(service.tool("main", "multi_agents_integrate", { taskId: "z" })).rejects.toThrow("先整合依赖");
  for (const taskId of ["x", "y", "z"]) await service.tool("main", "multi_agents_integrate", { taskId });
  expect(await fs.readFile(path.join(dir, "z.txt"), "utf8")).toBe("z result\n");
  await service.tool("main", "multi_agents_accept", { review: "Reviewed all changes; task tests passed." });
  expect(service.runs()[0]!.status).toBe("completed");
});

test("failed member blocks dependencies; rework reuses the same conversation and restores downstream scheduling", async () => {
  const { service, started, threads, resumed, finish } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x"), task("y", "b", ["x"])] });
  await service.tick();
  const childId = started[0]!.id;
  threads.get(childId)!.status = "failed";
  threads.get(childId)!.message = "test failed";
  await service.tick();
  expect(service.runs()[0]!.tasks.map((task) => task.status)).toEqual(["failed", "blocked"]);
  await service.tool("main", "multi_agents_retry", { taskId: "x", instructions: "fix the failure" });
  await service.tick();
  expect(started).toHaveLength(1);
  expect(resumed.some((item) => item.id === childId)).toBe(true);
  await finish("x");
  await service.tick();
  expect(started).toHaveLength(2);
  expect(service.runs()[0]!.tasks[1]!.status).toBe("running");
});

test("a manual retry in the member conversation reopens its task and unblocks dependents after reporting", async () => {
  const { service, host, threads, started, resumed, finish } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x"), task("y", "b", ["x"])] });
  await service.tick();
  const child = threads.get(started[0]!.id)!;
  child.status = "failed";
  child.message = "first provider failed";
  await service.tick();
  expect(service.runs()[0]!.status).toBe("awaiting_review");
  expect(service.runs()[0]!.tasks.map(({ status }) => status)).toEqual(["failed", "blocked"]);

  // A duplicate lifecycle notification from the failed attempt cannot reopen it.
  await service.memberAttemptStarted(child.id, `${child.id}:attempt`);
  expect(service.runs()[0]!.tasks[0]!.status).toBe("failed");

  const model = { providerId: "other-provider", modelId: "other-model" };
  child.runtimeConfig = normalizeThreadRuntimeConfig({
    sessionMode: "agent",
    orchestrationSelection: { mainModel: model, mainPrompt: { mode: "builtin" }, subagents: { mode: "none" } },
  });
  child.status = "running";
  child.message = "";
  const latestAttempt = host.latestAttempt;
  host.latestAttempt = (id) => id === child.id
    ? { attemptId: "manual-retry", status: child.status === "running" ? "running" : "completed" }
    : latestAttempt(id);
  const observed = service.memberAttemptStarted(child.id, "manual-retry");
  // Reporting can happen before the scheduler's next tick.
  await finish("x");
  await observed;
  expect(service.runs()[0]).toMatchObject({ status: "running" });
  expect(service.runs()[0]!.tasks[0]).toMatchObject({
    status: "running", threadId: child.id, attempt: 2, model,
    reportAttemptId: "manual-retry",
    history: [{ attempt: 1, status: "failed", error: "first provider failed" }],
  });
  expect(service.runs()[0]!.tasks[0]!.error).toBeUndefined();

  await service.tick();
  expect(service.runs()[0]!.tasks.map(({ status }) => status)).toEqual(["succeeded", "running"]);
  expect(started).toHaveLength(2);
  expect(resumed.some(({ id }) => id === child.id)).toBe(false);
});

test("a short manual retry records its latest failure without carrying over an old report", async () => {
  const { service, host, started, threads } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  const child = threads.get(started[0]!.id)!;
  await service.tool(child.id, "multi_agents_report", { result: "first attempt report" });
  child.status = "failed";
  child.message = "first error";
  await service.tick();

  const observation = service.memberAttemptStarted(child.id, "fast-retry");
  host.latestAttempt = () => ({ attemptId: "fast-retry", status: "failed" });
  child.message = "second error";
  await observation;
  await service.tick();
  expect(service.runs()[0]!.tasks[0]).toMatchObject({
    status: "failed", attempt: 2, error: "second error",
    history: [{ attempt: 1, status: "failed", result: "first attempt report", error: "first error" }],
  });
  expect(service.runs()[0]!.tasks[0]!.result).toBeUndefined();

  await service.control("run-1", "stop");
  await service.memberAttemptStarted(child.id, "after-stop");
  expect(service.runs()[0]).toMatchObject({ status: "cancelled", tasks: [{ status: "failed", attempt: 2 }] });
});

test("a preparation failure before conversation creation can be retried without resuming a nonexistent session", async () => {
  const { service, host, started, finish } = await setup();
  const start = host.start;
  host.start = async () => {
    throw new Error("Codex CLI unavailable");
  };
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  expect(service.runs()[0]!.tasks[0]!.status).toBe("failed");
  expect(service.runs()[0]!.tasks[0]!.error).toContain("Codex CLI unavailable");
  expect(service.runs()[0]!.tasks[0]!.threadId).toBeUndefined();
  host.start = start;
  await service.tool("main", "multi_agents_retry", {
    taskId: "x",
    instructions: "CLI installed; run the task",
  });
  await service.tick();
  expect(started).toHaveLength(1);
  await finish("x");
  await service.tick();
  expect(service.runs()[0]!.tasks[0]!.status).toBe("succeeded");
});

test("pause prevents new dispatch, stop cancels children, and result delivery survives a transient failure", async () => {
  const { service, started, finish, setNotifyFails, resumed, cancelled } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x"), task("y", "a")] });
  await service.control("run-1", "pause");
  await service.tick();
  expect(started).toHaveLength(0);
  await service.control("run-1", "resume");
  await service.tick();
  expect(started).toHaveLength(1);
  await finish("x");
  await service.tick();
  expect(started).toHaveLength(2);
  await finish("y");
  setNotifyFails(true);
  await service.tick();
  expect(service.runs()[0]!.pendingNotification).toBeDefined();
  setNotifyFails(false);
  await service.tick();
  expect(service.runs()[0]!.pendingNotification).toBeUndefined();
  expect(resumed.filter((item) => item.key.includes(":results:"))).toHaveLength(1);
  await service.control("run-1", "stop");
  expect(cancelled).toContain("main");
  expect(service.runs()[0]!.status).toBe("cancelled");
});

test("restart preserves identities and never silently restarts uncertain member executions", async () => {
  const { service, database, host, started } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  const id = started[0]!.id;
  const reopened = new MultiAgentsService(new DatabaseSync(database), host);
  services.push(reopened);
  expect(reopened.runs()[0]!.status).toBe("interrupted");
  expect(reopened.runs()[0]!.tasks[0]).toMatchObject({ threadId: id, status: "failed" });
  await reopened.tick();
  expect(started).toHaveLength(1);
});

test("Agent stop keeps the main turn alive and waits for member exit", async () => {
  const { service, host, threads, started, cancelled, cancelledNotifications } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("first"), task("next")] });
  await service.tick();
  const child = started[0]!;
  threads.get("main")!.status = "running";
  host.cancel = async (id) => { cancelled.push(id); };
  const args = { runId: "run-1" };
  await expect(service.tool(child.id, "multi_agents_stop", args)).rejects.toThrow("当前主会话发起");
  expect(await service.tool("main", "multi_agents_stop", args)).toMatchObject({
    status: "stopping",
    tasks: [{ id: "first", status: "running" }, { id: "next", status: "cancelled" }],
  });
  expect(cancelled).toEqual([child.id]);
  expect(cancelledNotifications).toEqual([{ threadId: "main", runId: "run-1" }]);
  await service.tick();
  expect(service.runs()[0]!.status).toBe("stopping");
  threads.get(child.id)!.status = "idle";
  await service.tick();
  expect(await service.tool("main", "multi_agents_status", args)).toMatchObject({ status: "cancelled" });
  expect(await service.tool("main", "multi_agents_stop", args)).toMatchObject({ status: "cancelled" });
  expect(started).toHaveLength(1);
  expect(cancelled).toEqual([child.id]);
  expect(threads.get("main")!.status).toBe("running");
});

test("stop during member launch prevents the next dispatch and reports a retryable cancellation failure", async () => {
  const { service, host, started, threads } = await setup();
  const start = host.start;
  const entering = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  host.start = async (...args) => {
    entering.resolve();
    await release.promise;
    await start(...args);
  };
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("first"), task("next", "b")] });
  const tick = service.tick();
  await entering.promise;
  const cancel = host.cancel;
  host.cancel = async () => { throw new Error("runtime unavailable"); };
  const args = { runId: "run-1" };
  const stopping = service.tool("main", "multi_agents_stop", args);
  const duplicate = service.tool("main", "multi_agents_stop", args);
  release.resolve();
  await tick;
  expect(await stopping).toMatchObject({
    status: "stopping",
    failures: [{ threadId: started[0]!.id, message: "runtime unavailable" }],
  });
  expect(await duplicate).toEqual(await stopping);
  await expect(service.control("run-1", "resume")).rejects.toThrow("正在停止");
  expect(started).toHaveLength(1);
  expect(threads.get(started[0]!.id)!.status).toBe("running");
  host.cancel = cancel;
  expect(await service.tool("main", "multi_agents_stop", args)).toMatchObject({ status: "cancelled", failures: [] });
});

test("desktop stop all during Agent stop also cancels the main turn", async () => {
  const { service, host, started, cancelled } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("first")] });
  await service.tick();
  const entering = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const cancel = host.cancel;
  host.cancel = async (id) => {
    if (id !== "main") {
      entering.resolve();
      await release.promise;
    }
    await cancel(id);
  };

  const agentStop = service.tool("main", "multi_agents_stop", { runId: "run-1" });
  await entering.promise;
  const desktopStop = service.control("run-1", "stop");
  release.resolve();
  expect(await desktopStop).toMatchObject({ status: "cancelled" });
  expect(await agentStop).toMatchObject({ status: "cancelled" });
  expect(cancelled).toEqual([started[0]!.id, "main"]);
});

test("a cancelled runtime cannot become success merely because it reported a result earlier", async () => {
  const { service, host, finish } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x")] });
  await service.tick();
  await finish("x");
  host.latestAttempt = (id) => ({ attemptId: `${id}:attempt`, status: "cancelled" });
  await service.tick();
  expect(service.runs()[0]!.tasks[0]!.status).toBe("failed");
});

test("rework preserves attempts, reuses member conversations and invalidates downstream results", async () => {
  const { service, finish, started, dir, threads } = await setup();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [task("x"), task("y", "b", ["x"])] });
  await service.tick();
  await finish("x");
  await service.tick();
  await finish("y");
  await service.tick();
  await service.tool("main", "multi_agents_integrate", { taskId: "x" });
  await service.tool("main", "multi_agents_integrate", { taskId: "y" });
  await service.tool("main", "multi_agents_retry", { taskId: "x", instructions: "fix x after integration" });
  expect(service.runs()[0]!.tasks.map((task) => task.status)).toEqual(["queued", "queued"]);
  await service.tick();
  await finish("x", "x revised\n");
  await service.tick();
  const y = service.runs()[0]!.tasks[1]!;
  expect(
    await fs.readFile(
      path.join(threads.get(y.threadId!)!.workLocation!.worktree!.worktreePath, "x.txt"),
      "utf8",
    ),
  ).toBe("x revised\n");
  await finish("y", "y revised\n");
  await service.tick();
  expect(started).toHaveLength(2);
  expect(service.runs()[0]!.tasks.map((task) => task.history?.length)).toEqual([1, 1]);
  await service.tool("main", "multi_agents_integrate", { taskId: "x" });
  await expect(service.tool("main", "multi_agents_integrate", { taskId: "y" })).rejects.toThrow("整合冲突");
  expect(await fs.readFile(path.join(dir, "y.txt"), "utf8")).toBe("y result\n");
  await fs.writeFile(path.join(dir, "y.txt"), "y revised\n");
  await service.tool("main", "multi_agents_resolve_integration", {
    taskId: "y",
    review: "Resolved dependency overlap; checked x and y revisions.",
  });
  await service.tool("main", "multi_agents_accept", { review: "Both revisions tested." });
  expect(service.runs()[0]!.status).toBe("completed");
});

test("native configurations discard irrelevant unfinished session drafts", async () => {
  const { service } = await setup();
  const native = service.saveConfig({
    ...config(),
    mode: "subagents",
    agentKeys: ["coder", "reviewer"],
    members: [{ id: "unfinished" } as any],
  });
  expect(native.members).toEqual([]);
  expect(native.agentKeys).toEqual(["coder", "reviewer"]);
});

test("plan approval parses stable Multi-Agents configuration id and extra instructions", () => {
  const request = {
    principalId: "desktop",
    clientCommandId: "approve",
    threadId: "main",
    expectedHistoryRevision: 1,
    executionTarget: { kind: "multi_agents", configId: " pair ", additionalMessage: "test first" },
  };
  expect(parseThreadApprovePlanPayload(request).executionTarget).toEqual({
    kind: "multi_agents",
    configId: "pair",
    additionalMessage: "test first",
  });
  expect(() =>
    parseThreadApprovePlanPayload({ ...request, executionTarget: { kind: "multi_agents" } }),
  ).toThrow("请选择");
});

test("sidebar replaces a busy child list position with its expandable source and avoids duplicates", () => {
  const main = thread("main", "/workspace"),
    a = thread("a", "/workspace"),
    b = thread("b", "/workspace"),
    other = thread("other", "/workspace");
  const groups = [{ source: main, children: [a, b] }];
  expect(
    groupSidebarThreads([a, main, other], [a, main, b, other], groups, new Set()).map((row) => row.thread.id),
  ).toEqual(["main", "other"]);
  expect(
    groupSidebarThreads([a, main, other], [a, main, b, other], groups, new Set(["main"])).map((row) => [
      row.thread.id,
      row.depth,
    ]),
  ).toEqual([
    ["main", 0],
    ["a", 1],
    ["b", 1],
    ["other", 0],
  ]);
});
