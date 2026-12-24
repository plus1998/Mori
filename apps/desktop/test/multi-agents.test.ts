import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { MultiAgentsService } from "../src/main/multi-agents-service";
import { recommendAntigravityAccount } from "../src/main/recommended-account-resolver";
import { groupSidebarThreads } from "../src/renderer/multi-agents-sidebar";
import { composerReferenceToken } from "../src/shared/composer-references";
import type { ThreadSummary } from "../src/shared/ipc";
import type { MultiAgentsConfig } from "../src/shared/multi-agents";
import { parseThreadApprovePlanPayload } from "../src/shared/plan-approval";
import { normalizeThreadRuntimeConfig } from "../src/shared/thread-runtime-config";

const services: MultiAgentsService[] = [];
afterEach(() => {
  services.splice(0).forEach((service) => service.close());
});

const config = (overrides: Partial<MultiAgentsConfig> = {}): MultiAgentsConfig => ({
  id: "pair",
  name: "双 Codex",
  mode: "sessions",
  maxConcurrency: 3,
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
  ...overrides,
});

const thread = (id: string, workspacePath = "/repo"): ThreadSummary => ({
  id,
  workspacePath,
  title: id,
  prompt: "implement",
  coreKind: "codex",
  status: "idle",
  message: "",
  runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent" }),
  createdAt: "2026-11-10T00:00:00Z",
  updatedAt: "2026-11-10T00:00:00Z",
});

function createHarness(initialThreads: ThreadSummary[] = [thread("main")]) {
  const threads = new Map<string, ThreadSummary>(initialThreads.map((item) => [item.id, item]));
  const busyThreads = new Set<string>();
  const attempts = new Map<string, { attemptId: string; status: string }>();
  const cancelled: string[] = [];
  const cancelErrors = new Map<string, string>();
  let changed = 0;

  const service = new MultiAgentsService(new DatabaseSync(":memory:"), {
    recommendAntigravity: async () => ({ accountId: "agy_default", generation: "gen-1" }),
    nativeAgentKeys: () => ["coder", "reviewer"],
    thread: (id) => threads.get(id),
    busy: (id) => busyThreads.has(id),
    latestAttempt: (id) => attempts.get(id),
    cancel: async (id) => {
      cancelled.push(id);
      const err = cancelErrors.get(id);
      if (err) throw new Error(err);
      busyThreads.delete(id);
      const t = threads.get(id);
      if (t) t.status = "idle";
    },
    cancelNotifications: () => {},
    changed: () => {
      changed++;
    },
    validateMember: () => {},
  });
  services.push(service);
  return { service, threads, busyThreads, attempts, cancelled, cancelErrors, getChanged: () => changed };
}

test("same memberId can spawn multiple concurrent sessions up to maxConcurrency", async () => {
  const h = createHarness();
  const singleMemberConfig = config({
    id: "helium",
    name: "Helium",
    maxConcurrency: 3,
    members: [config().members[0]!],
  });
  h.service.saveConfig(singleMemberConfig);

  const ref = h.service.resolveReference("main", "helium", "并行完成三个模块");
  const started = await h.service.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  });
  expect(started).toMatchObject({ run: { status: "running" } });
  expect((started as { instructions: string }).instructions).toContain("spawn_conversation");
  expect((started as { instructions: string }).instructions).toContain("同一 memberId 可以同时派生多个独立会话");

  const s1 = await h.service.prepareMemberSpawn("main", {
    memberId: "a",
    title: "模块 1",
    prompt: "实现模块 1",
    useWorktree: true,
  });
  h.threads.set(s1.threadId, { ...thread(s1.threadId), status: "running", title: s1.title });
  h.busyThreads.add(s1.threadId);

  const s2 = await h.service.prepareMemberSpawn("main", {
    memberId: "a",
    title: "模块 2",
    prompt: "实现模块 2",
    useWorktree: true,
  });
  h.threads.set(s2.threadId, { ...thread(s2.threadId), status: "running", title: s2.title });
  h.busyThreads.add(s2.threadId);

  const s3 = await h.service.prepareMemberSpawn("main", {
    memberId: "a",
    title: "模块 3",
    prompt: "实现模块 3",
    useWorktree: false,
  });
  h.threads.set(s3.threadId, { ...thread(s3.threadId), status: "running", title: s3.title });
  h.busyThreads.add(s3.threadId);

  expect(new Set([s1.threadId, s2.threadId, s3.threadId]).size).toBe(3);
  expect(s1.prompt).toContain("git commit");
  expect(s1.prompt).toContain("send_conversation_message");
  expect(s1.prompt).not.toContain("multi_agents_report");
  expect(s3.prompt).toContain("共享工作区目录");

  // 4th concurrent spawn hits maxConcurrency=3
  await expect(
    h.service.prepareMemberSpawn("main", { memberId: "a", prompt: "实现模块 4" }),
  ).rejects.toThrow("并发上限");

  // Once one finishes and goes idle, a new spawn succeeds immediately
  h.busyThreads.delete(s1.threadId);
  h.threads.get(s1.threadId)!.status = "idle";
  const s4 = await h.service.prepareMemberSpawn("main", {
    memberId: "a",
    title: "模块 4",
    prompt: "实现模块 4",
    useWorktree: true,
  });
  expect(s4.threadId).toBeTruthy();

  // Rollback releases never-created thread slot
  await h.service.rollbackMemberSpawn(s4.runId, s4.taskId, s4.threadId);
  const status = (await h.service.tool("main", "multi_agents_status", {})) as {
    tasks: Array<{ conversationId?: string; busyState?: string }>;
  };
  expect(status.tasks.map((item) => item.conversationId)).toEqual([s1.threadId, s2.threadId, s3.threadId]);
  expect(status.tasks[0]?.busyState).toBe("idle");
  expect(status.tasks[1]?.busyState).toBe("running");
});

test("legacy rigid pipeline tools are completely removed", async () => {
  const h = createHarness();
  h.service.saveConfig(config());
  const ref = h.service.resolveReference("main", "pair", "执行任务");
  await h.service.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  });

  for (const removed of [
    "multi_agents_submit_tasks",
    "multi_agents_report",
    "multi_agents_retry",
    "multi_agents_integrate",
    "multi_agents_resolve_integration",
    "multi_agents_accept",
  ]) {
    await expect(h.service.tool("main", removed, {})).rejects.toThrow("未知 Multi-Agents 工具");
  }
});

test("Antigravity auto-selected member spreads concurrent spawns across accounts by load", async () => {
  const threads = new Map<string, ThreadSummary>([["main", thread("main")]]);
  const busyThreads = new Set<string>();
  const service = new MultiAgentsService(new DatabaseSync(":memory:"), {
    recommendAntigravity: async (modelId, accountLoads) => {
      const { selected } = await recommendAntigravityAccount(
        { modelId },
        {
          listAntigravityAccounts: () => [
            { id: "agy_11111111-1111-4111-8111-111111111111", generation: "g1" },
            { id: "agy_22222222-2222-4222-8222-222222222222", generation: "g2" },
          ],
          agy: async (id) => ({
            quota: {
              accountId: id,
              fetchedAt: Date.now(),
              windows: [
                {
                  group: "gemini models",
                  window: "weekly",
                  remainingFraction: 1,
                  resetAt: Date.now() + 86_400_000,
                },
              ],
            },
            catalog: {
              modelId,
              models: [{ id: modelId, name: "Gemini Pro", description: "" }],
              thinkingLevels: [],
            },
          }),
        },
        { accountLoads },
      );
      return selected!;
    },
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: (id) => busyThreads.has(id),
    latestAttempt: () => undefined,
    cancel: async () => {},
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
  });
  services.push(service);

  service.saveConfig({
    id: "agy-auto",
    name: "AGY Auto",
    mode: "sessions",
    maxConcurrency: 4,
    agentKeys: [],
    members: [
      {
        id: "coder",
        name: "AGY Coder",
        responsibility: "写代码",
        coreKind: "acp",
        autoSelectAntigravityAccount: true,
        runtimeConfig: normalizeThreadRuntimeConfig({
          antigravityModelId: "gemini-2.5-pro",
          sessionMode: "agent",
          orchestrationSelection: { mainPrompt: { mode: "builtin" }, subagents: { mode: "none" } },
        }),
      },
    ],
  });
  const ref = service.resolveReference("main", "agy-auto", "并发两个任务");
  await service.tool("main", "multi_agents_start", { configId: ref.configId, requestId: ref.requestId });

  const first = await service.prepareMemberSpawn("main", { memberId: "coder", prompt: "任务 1" });
  threads.set(first.threadId, {
    ...thread(first.threadId),
    coreKind: "acp",
    status: "running",
    runtimeConfig: first.runtimeConfig,
  });
  busyThreads.add(first.threadId);

  const second = await service.prepareMemberSpawn("main", { memberId: "coder", prompt: "任务 2" });
  expect(first.runtimeConfig.antigravityAccountId).toBe("agy_11111111-1111-4111-8111-111111111111");
  expect(second.runtimeConfig.antigravityAccountId).toBe("agy_22222222-2222-4222-8222-222222222222");
});

test("multi_agents_stop cancels active member sessions without cancelling source thread; UI stop includes source", async () => {
  const h = createHarness();
  h.service.saveConfig(config());
  const ref = h.service.resolveReference("main", "pair", "协作");
  const started = (await h.service.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  })) as { run: { id: string } };

  const child = await h.service.prepareMemberSpawn("main", { memberId: "a", prompt: "子任务" });
  h.threads.set(child.threadId, { ...thread(child.threadId), status: "running" });
  h.busyThreads.add(child.threadId);

  await expect(h.service.tool(child.threadId, "multi_agents_stop", { runId: started.run.id })).rejects.toThrow(
    "当前主会话发起",
  );
  const stopped = await h.service.tool("main", "multi_agents_stop", { runId: started.run.id });
  expect(stopped).toMatchObject({ runId: started.run.id, status: "cancelled", failures: [] });
  expect(h.cancelled).toEqual([child.threadId]);
  expect(h.cancelled).not.toContain("main");

  // Start another run and test UI control stop (includes source)
  const ref2 = h.service.resolveReference("main", "pair", "第二次协作");
  const started2 = (await h.service.tool("main", "multi_agents_start", {
    configId: ref2.configId,
    requestId: ref2.requestId,
  })) as { run: { id: string } };
  const child2 = await h.service.prepareMemberSpawn("main", { memberId: "b", prompt: "子任务 2" });
  h.threads.set(child2.threadId, { ...thread(child2.threadId), status: "running" });
  h.busyThreads.add(child2.threadId);
  h.cancelled.length = 0;

  const uiStopped = await h.service.control(started2.run.id, "stop");
  expect(uiStopped.status).toBe("cancelled");
  expect(h.cancelled).toContain(child2.threadId);
  expect(h.cancelled).toContain("main");
});

test("spawned conversation links and member sessions group under parent in sidebar", async () => {
  const h = createHarness([thread("main", "/repo")]);
  h.service.saveConfig(config());
  const ref = h.service.resolveReference("main", "pair", "协作");
  await h.service.tool("main", "multi_agents_start", { configId: ref.configId, requestId: ref.requestId });

  const member = await h.service.prepareMemberSpawn("main", { memberId: "a", prompt: "成员任务" });
  const memberThread = thread(member.threadId, "/repo");
  const freeChild = thread("thr_free_child", "/repo");
  h.threads.set(memberThread.id, memberThread);
  h.threads.set(freeChild.id, freeChild);
  h.service.recordConversationLink("main", freeChild.id);

  const snapshot = h.service.snapshot();
  expect(snapshot.groups).toHaveLength(1);
  expect(snapshot.groups?.[0]?.children.map((item) => item.id).sort()).toEqual(
    [memberThread.id, freeChild.id].sort(),
  );

  const collapsed = groupSidebarThreads(
    [h.threads.get("main")!, memberThread, freeChild],
    [...h.threads.values()],
    snapshot.groups ?? [],
    new Set(),
  );
  expect(collapsed.map((row) => row.thread.id)).toEqual(["main"]);
  expect(collapsed[0]?.childCount).toBe(2);

  const expanded = groupSidebarThreads(
    [h.threads.get("main")!, memberThread, freeChild],
    [...h.threads.values()],
    snapshot.groups ?? [],
    new Set(["main"]),
  );
  expect(expanded.map((row) => row.thread.id)).toEqual(["main", memberThread.id, freeChild.id]);
});

test("plan approval payload and @Multi-Agents token parsing remain valid", () => {
  const parsed = parseThreadApprovePlanPayload({
    principalId: "user",
    clientCommandId: "cmd_1",
    threadId: "main",
    expectedHistoryRevision: 1,
    executionTarget: { kind: "multi_agents", configId: "pair" },
  });
  expect(parsed.executionTarget).toEqual({ kind: "multi_agents", configId: "pair" });

  const token = composerReferenceToken({
    kind: "multi_agents",
    id: "pair",
    label: "双 Codex",
    detail: "独立会话 · Coder a, Coder b · 并发 3",
  });
  expect(token).toContain("@multi_agents{");
});

test("native subagents mode validates enabled keys and rejects unsupported harnesses", async () => {
  const h = createHarness([thread("main")]);
  h.service.saveConfig({
    id: "native",
    name: "原生团队",
    mode: "subagents",
    maxConcurrency: 2,
    members: [],
    agentKeys: ["coder", "reviewer"],
  });
  const ref = h.service.resolveReference("main", "native", "用原生子代理执行");
  const started = (await h.service.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  })) as { run: { status: string }; instructions: string };
  expect(started.run.status).toBe("running");
  expect(started.instructions).toContain("原生子代理工具");
  expect(started.instructions).not.toContain("multi_agents_accept");
});
