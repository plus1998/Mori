import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { MultiAgentsService } from "../src/main/multi-agents-service";
import { recommendAntigravityAccount } from "../src/main/recommended-account-resolver";
import { groupSidebarThreads } from "../src/renderer/multi-agents-sidebar";
import { composerReferenceToken } from "../src/shared/composer-references";
import type { ThreadSummary } from "../src/shared/ipc";
import {
  collectMultiAgentsMemberThreadIds,
  isMultiAgentsMemberThread,
  type MultiAgentsConfig,
} from "../src/shared/multi-agents";
import {
  appendApprovedPlanExecutionContext,
  parseThreadApprovePlanPayload,
  requireApprovedPlanMultiAgentsContext,
} from "../src/shared/plan-approval";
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

function createHarness(initialThreads: ThreadSummary[] = [thread("main")],
  resolveRecommended?: ConstructorParameters<typeof MultiAgentsService>[1]["resolveRecommended"]) {
  const threads = new Map<string, ThreadSummary>(initialThreads.map((item) => [item.id, item]));
  const busyThreads = new Set<string>();
  const attempts = new Map<string, { attemptId: string; status: string }>();
  const cancelled: string[] = [];
  const cancelErrors = new Map<string, string>();
  let changed = 0;

  const service = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: resolveRecommended ?? (async () => { throw new Error("unexpected automatic selection"); }),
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
      return {state:"confirmed",evidence:`fixture-native-terminal:${id}`};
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
    resolveRecommended: async (policy, loads) => {
      const modelId = policy.providers[0]!.modelId!;
      const accountLoads = loads.antigravity;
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
        { accountLoads, eligible: () => true },
      );
      return { ...selected!, provider: "antigravity", skipped: [] };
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
        recommendedAccounts: { providers: [{ provider: "antigravity", modelId: "gemini-2.5-pro" }] },
        runtimeConfig: normalizeThreadRuntimeConfig({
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
  const memberThread = {
    ...thread(member.threadId, "/repo"),
    status: "awaiting_plan" as const,
    workLocation: {
      worktree: {
        worktreePath: "/repo-wt/a",
        branchName: "wt/coder-a",
        checkoutBranch: "wt/coder-a",
        targetBranch: "main",
      },
    },
  };
  const freeChild = thread("thr_free_child", "/repo");
  h.threads.set(memberThread.id, memberThread);
  h.threads.set(freeChild.id, freeChild);
  h.service.recordConversationLink("main", freeChild.id);

  const snapshot = h.service.snapshot();
  expect(snapshot.runs[0]?.tasks[0]?.busyState).toBe("awaiting_user");
  expect(snapshot.runs[0]?.tasks[0]?.branchName).toBe("wt/coder-a");
  expect(snapshot.runs[0]?.tasks[0]?.worktreePath).toBe("/repo-wt/a");
  expect(snapshot.runs[0]?.tasks[0]?.targetBranch).toBe("main");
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

test("old automatic members migrate to single-provider policies without independent scopes", () => {
  const { service } = createHarness();
  const old = { ...config().members[0]!, coreKind: "acp" as const, autoSelectAntigravityAccount: true,
    antigravityAccountIds: ["old"], runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent",
      orchestrationSelection: { mainPrompt: { mode: "builtin" }, subagents: { mode: "none" } },
      antigravityModelId: "gemini-pro", antigravityThinkingLevel: "high" }) };
  const saved = service.saveConfig(config({ members: [old, {
    ...config().members[1]!, coreKind: "acp",
    runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent", grokModelId: "auto",
      orchestrationSelection: { mainPrompt: { mode: "builtin" }, subagents: { mode: "none" } } }),
  }] }));
  expect(saved.members[0]?.recommendedAccounts).toEqual({ providers: [{ provider: "antigravity", modelId: "gemini-pro", thinkingLevel: "high" }] });
  expect(saved.members[1]?.recommendedAccounts).toEqual({ providers: [{ provider: "grok" }] });
  expect(JSON.stringify(service.configs())).not.toContain("antigravityAccountIds");
  expect(saved.members[0]?.runtimeConfig.antigravityModelId).toBeUndefined();
});

test("each spawn resolves the current available provider, with no previous binding leaking", async () => {
  const picks = [
    { provider: "grok" as const, accountId: "g1", modelId: "grok-4", generation: "1", skipped: [] },
    { provider: "codex" as const, accountId: "c1", modelId: "gpt", reasoningEffort: "high" as const, skipped: [] },
  ];
  const { service } = createHarness([thread("main")], async (policy, loads) => {
    expect(policy.providers.map(rule => rule.provider)).toEqual(["codex", "grok"]);
    if (picks.length === 1) expect(loads.grok.get("g1")).toBe(1);
    if (!picks.length) throw new Error("额度池为空");
    return picks.shift()!;
  });
  const member = config().members[0]!;
  member.recommendedAccounts = { providers: [{ provider: "codex" }, { provider: "grok" }] };
  service.saveConfig(config({ members: [member] }));
  const { configId, requestId } = service.resolveReference("main", "pair", "spawn");
  await service.tool("main", "multi_agents_start", { configId, requestId });
  const spawn = () => service.prepareMemberSpawn("main", { memberId: "a", prompt: "任务" });
  const first = await spawn();
  expect(first.coreKind).toBe("acp");
  expect(first.runtimeConfig.grokAccountId).toBe("g1");
  expect(first.runtimeConfig.orchestrationSelection?.mainModel).toBeUndefined();
  const second = await spawn();
  expect(second.coreKind).toBe("codex");
  expect(second.runtimeConfig.orchestrationSelection?.mainModel).toMatchObject({ accountId: "c1", thinkingEffort: "high" });
  expect(second.runtimeConfig.grokAccountId).toBeUndefined();
  await expect(spawn()).rejects.toThrow("额度池为空");
  expect(service.runs()[0]?.tasks.map(task => task.model?.accountId)).toEqual(["g1", "c1"]);
});

test("tick notifies source thread when a member hits quota exhaustion or exits without reporting, without duplicating", async () => {
  const threads = new Map<string, ThreadSummary>([["main", thread("main")]]);
  const busyThreads = new Set<string>();
  const attempts = new Map<string, { attemptId: string; status: string }>();
  const reported = new Set<string>();
  const notifications: Array<{
    sourceThreadId: string;
    memberThreadId: string;
    clientCommandId: string;
    content: string;
    meta: Record<string, unknown>;
  }> = [];

  const service = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: async () => ({ provider: "antigravity", modelId: "gemini-pro", skipped: [], accountId: "agy_11111111-1111-4111-8111-111111111111", generation: "g1" }),
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: (id) => busyThreads.has(id),
    latestAttempt: (id) => attempts.get(id),
    cancel: async () => {},
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
    hasMemberReported: (memberThreadId) => reported.has(memberThreadId),
    notifySourceThread: async (input) => {
      notifications.push(input);
      return { status: "started_turn" };
    },
  });
  services.push(service);
  service.saveConfig(config());

  const ref = service.resolveReference("main", "pair", "并行执行");
  await service.tool("main", "multi_agents_start", { configId: ref.configId, requestId: ref.requestId });

  const workerQuota = await service.prepareMemberSpawn("main", { memberId: "a", title: "Worker 3", prompt: "开发后台 UI" });
  const workerReported = await service.prepareMemberSpawn("main", { memberId: "b", title: "Worker 2", prompt: "开发后端 API" });
  const workerSilent = await service.prepareMemberSpawn("main", { memberId: "a", title: "Worker 4", prompt: "开发模板" });

  threads.set(workerQuota.threadId, { ...thread(workerQuota.threadId), status: "running", title: workerQuota.title });
  threads.set(workerReported.threadId, { ...thread(workerReported.threadId), status: "running", title: workerReported.title });
  threads.set(workerSilent.threadId, { ...thread(workerSilent.threadId), status: "running", title: workerSilent.title });
  busyThreads.add(workerQuota.threadId);
  busyThreads.add(workerReported.threadId);
  busyThreads.add(workerSilent.threadId);

  // Worker 3 hits Antigravity individual quota reached
  busyThreads.delete(workerQuota.threadId);
  attempts.set(workerQuota.threadId, { attemptId: "att_quota_1", status: "failed" });
  threads.get(workerQuota.threadId)!.status = "failed";
  threads.get(workerQuota.threadId)!.message =
    "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 167h52m6s.";

  // Worker 2 reports back and finishes cleanly
  reported.add(workerReported.threadId);
  busyThreads.delete(workerReported.threadId);
  attempts.set(workerReported.threadId, { attemptId: "att_ok_1", status: "completed" });
  threads.get(workerReported.threadId)!.status = "idle";

  // Worker 4 finishes silently without calling send_conversation_message
  busyThreads.delete(workerSilent.threadId);
  attempts.set(workerSilent.threadId, { attemptId: "att_silent_1", status: "completed" });
  threads.get(workerSilent.threadId)!.status = "idle";

  await service.tick();
  expect(notifications).toHaveLength(2);

  const quotaNotice = notifications.find((n) => n.memberThreadId === workerQuota.threadId);
  expect(quotaNotice).toBeDefined();
  expect(quotaNotice?.content).toContain("账号额度耗尽");
  expect(quotaNotice?.content).toContain("Individual quota reached");
  expect(quotaNotice?.content).toContain('memberId: "a"');
  expect(quotaNotice?.meta).toMatchObject({ outcome: "failed", quotaExhausted: true });

  const silentNotice = notifications.find((n) => n.memberThreadId === workerSilent.threadId);
  expect(silentNotice).toBeDefined();
  expect(silentNotice?.content).toContain("未向主会话发送回报消息");
  expect(silentNotice?.meta).toMatchObject({ outcome: "idle_unreported" });

  // Worker 2 already reported via bus -> no duplicate host notification
  expect(notifications.find((n) => n.memberThreadId === workerReported.threadId)).toBeUndefined();

  // Subsequent ticks do not re-send already delivered notifications
  await service.tick();
  expect(notifications).toHaveLength(2);

  // If a new attempt starts on the failed worker and fails again, tick notifies once more
  await service.memberAttemptStarted(workerQuota.threadId, "att_quota_2");
  attempts.set(workerQuota.threadId, { attemptId: "att_quota_2", status: "failed" });
  threads.get(workerQuota.threadId)!.status = "failed";
  threads.get(workerQuota.threadId)!.message = "HTTP 503 Service Unavailable";
  await service.tick();
  expect(notifications).toHaveLength(3);
  expect(notifications[2]?.content).toContain("HTTP 503 Service Unavailable");
});

test("main agent owns Multi-Agents status via multi_agents_update and host tick never overwrites it", async () => {
  const h = createHarness();
  h.service.saveConfig(config());
  const ref = h.service.resolveReference("main", "pair", "完成全部模块");
  const started = (await h.service.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  })) as { run: { id: string } };

  const worker1 = await h.service.prepareMemberSpawn("main", { memberId: "a", title: "Worker 1", prompt: "模块 1" });
  const workerFailed = await h.service.prepareMemberSpawn("main", { memberId: "b", title: "Worker 2", prompt: "模块 2" });
  h.threads.set(worker1.threadId, { ...thread(worker1.threadId), status: "idle", title: worker1.title });
  h.threads.set(workerFailed.threadId, {
    ...thread(workerFailed.threadId),
    status: "failed",
    message: "Individual quota reached.",
    title: workerFailed.title,
  });
  h.attempts.set(workerFailed.threadId, { attemptId: "att_fail_1", status: "failed" });
  await h.service.tick();

  // Main agent spawns a retry worker and marks the old failed task cancelled via multi_agents_update
  const workerRetry = await h.service.prepareMemberSpawn("main", { memberId: "b", title: "Worker 2 (重试)", prompt: "模块 2 重试" });
  h.threads.set(workerRetry.threadId, { ...thread(workerRetry.threadId), status: "running", title: workerRetry.title });
  h.busyThreads.add(workerRetry.threadId);

  const afterRetire = (await h.service.tool("main", "multi_agents_update", {
    runId: started.run.id,
    tasks: [
      { conversationId: workerFailed.threadId, status: "cancelled", result: "已由重试会话接管" },
      { taskId: worker1.taskId, status: "succeeded", result: "已合并", resultCommit: "abc123", integratedCommit: "abc123" },
    ],
  })) as { tasks: Array<{ id: string; status: string; error?: string; result?: string }> };

  const retiredTask = afterRetire.tasks.find((t) => t.id === workerFailed.taskId);
  expect(retiredTask?.status).toBe("cancelled");
  expect(retiredTask?.error).toBeUndefined();
  expect(retiredTask?.result).toBe("已由重试会话接管");

  // Cannot mark completed while retry worker is still actively running
  await expect(
    h.service.tool("main", "multi_agents_update", { runId: started.run.id, status: "completed" }),
  ).rejects.toThrow("仍有运行中的成员会话");

  // Even if tick runs while workerFailed thread is still failed, host does NOT overwrite agent's status
  h.busyThreads.delete(workerRetry.threadId);
  h.threads.get(workerRetry.threadId)!.status = "idle";
  await h.service.tick();

  // Main agent marks the run completed with review summary (instead of calling multi_agents_stop)
  const completed = (await h.service.tool("main", "multi_agents_update", {
    runId: started.run.id,
    status: "completed",
    review: "全部模块已合入 main 并通过全量单测。",
    tasks: [
      { conversationId: workerRetry.threadId, status: "succeeded", result: "重试完成并合入" },
    ],
  })) as { status: string; review?: string; tasks: Array<{ id: string; status: string }> };

  expect(completed.status).toBe("completed");
  expect(completed.review).toBe("全部模块已合入 main 并通过全量单测。");
  expect(completed.tasks.find((t) => t.id === workerFailed.taskId)?.status).toBe("cancelled");
  expect(completed.tasks.find((t) => t.id === workerRetry.taskId)?.status).toBe("succeeded");

  // Unknown taskId fails explicitly rather than silently succeeding
  await expect(
    h.service.tool("main", "multi_agents_update", {
      runId: started.run.id,
      tasks: [{ taskId: "missing-task", status: "cancelled" }],
    }),
  ).rejects.toThrow("未找到目标任务");

  // Reopening to running allows spawning additional follow-up workers without re-referencing
  const reopened = (await h.service.tool("main", "multi_agents_update", {
    runId: started.run.id,
    status: "running",
  })) as { status: string };
  expect(reopened.status).toBe("running");
  const followUp = await h.service.prepareMemberSpawn("main", { memberId: "a", prompt: "补充回归测试" });
  expect(followUp.threadId).toBeTruthy();
});

test("parallel prepareMemberSpawn spreads Antigravity accounts before startNewThread registers threads", async () => {
  const agy1 = "agy_11111111-1111-4111-8111-111111111111";
  const agy2 = "agy_22222222-2222-4222-8222-222222222222";
  const agy3 = "agy_33333333-3333-4333-8333-333333333333";
  const threads = new Map<string, ThreadSummary>([["main", thread("main")]]);
  const service = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: async (policy, loads) => {
      const modelId = policy.providers[0]!.modelId!;
      const accountLoads = loads.antigravity;
      const { selected } = await recommendAntigravityAccount(
        { modelId },
        {
          listAntigravityAccounts: () => [
            { id: agy1, generation: "g1" },
            { id: agy2, generation: "g2" },
            { id: agy3, generation: "g3" },
          ],
          agy: async () => ({
            quota: {
              fetchedAt: Date.now(),
              windows: [
                {
                  id: "w",
                  group: "Gemini Models",
                  name: "Weekly",
                  window: "weekly",
                  remainingFraction: 0.9,
                  resetAt: Date.now() + 86_400_000,
                },
              ],
            },
            catalog: {
              modelId,
              models: [{ id: modelId, displayName: "Gemini Helium" }],
              thinkingLevels: [],
            },
          }),
        },
        { accountLoads, eligible: () => true },
      );
      return { ...selected!, provider: "antigravity", skipped: [] };
    },
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: () => false,
    latestAttempt: () => undefined,
    cancel: async () => {},
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
  });
  services.push(service);

  service.saveConfig({
    id: "agy-parallel",
    name: "AGY Parallel",
    mode: "sessions",
    maxConcurrency: 4,
    agentKeys: [],
    members: [
      {
        id: "coder",
        name: "AGY Coder",
        responsibility: "并行开发",
        coreKind: "acp",
        recommendedAccounts: { providers: [{ provider: "antigravity", modelId: "gemini-helium" }] },
        runtimeConfig: normalizeThreadRuntimeConfig({
          sessionMode: "agent",
          orchestrationSelection: { mainPrompt: { mode: "builtin" }, subagents: { mode: "none" } },
        }),
      },
    ],
  });
  const ref = service.resolveReference("main", "agy-parallel", "同时派发三个任务");
  await service.tool("main", "multi_agents_start", { configId: ref.configId, requestId: ref.requestId });

  // Simulate 3 concurrent spawn_conversation calls while startNewThread is still creating git worktrees
  // (none of the child threads exist in `threads` yet).
  const [s1, s2, s3] = await Promise.all([
    service.prepareMemberSpawn("main", { memberId: "coder", prompt: "任务 1", useWorktree: true }),
    service.prepareMemberSpawn("main", { memberId: "coder", prompt: "任务 2", useWorktree: true }),
    service.prepareMemberSpawn("main", { memberId: "coder", prompt: "任务 3", useWorktree: true }),
  ]);

  expect(
    new Set([
      s1.runtimeConfig.antigravityAccountId,
      s2.runtimeConfig.antigravityAccountId,
      s3.runtimeConfig.antigravityAccountId,
    ]),
  ).toEqual(new Set([agy1, agy2, agy3]));

  // Rolling back s2 releases agy2's reserved load so the next spawn reuses it ahead of loaded accounts.
  await service.rollbackMemberSpawn(s2.runId, s2.taskId, s2.threadId);
  const s4 = await service.prepareMemberSpawn("main", { memberId: "coder", prompt: "任务 4", useWorktree: true });
  expect(s4.runtimeConfig.antigravityAccountId).toBe(s2.runtimeConfig.antigravityAccountId);
});

test("snapshot skips latestAttempt when a historical member thread no longer exists", async () => {
  const threads = new Map<string, ThreadSummary>([["main", thread("main")]]);
  const service = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: async () => ({ provider: "antigravity", modelId: "gemini-pro", skipped: [], accountId: "agy_default", generation: "gen-1" }),
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: () => false,
    latestAttempt: (id) => {
      if (!threads.has(id)) {
        throw new Error(`Conversation V2 stream does not exist: ${id}`);
      }
      return undefined;
    },
    cancel: async () => {},
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
  });
  services.push(service);
  service.saveConfig(config());
  const ref = service.resolveReference("main", "pair", "协作");
  await service.tool("main", "multi_agents_start", { configId: ref.configId, requestId: ref.requestId });
  const spawned = await service.prepareMemberSpawn("main", { memberId: "a", prompt: "子任务" });
  // Ensure the member thread is absent (deleted / never registered).
  expect(threads.has(spawned.threadId)).toBe(false);

  const snapshot = service.snapshot();
  expect(snapshot.runs[0]?.tasks[0]?.busyState).toBe("idle");
});

test("prepared plan approval Multi-Agents prompt combines cleanly into Codex turn input", async () => {
  const h = createHarness([thread("main")]);
  h.service.saveConfig(config({ id: "helium", name: "Helium", maxConcurrency: 5 }));
  await h.service.prepare(
    "multi_plan_1",
    "main",
    "helium",
    {
      referenceId: "plan_main_1",
      version: 1,
      threadId: "main",
      workspacePath: "/repo",
      userPrompt: "重构模块",
      analysis: "分析",
      plan: "# 实施方案\n\n1. 更新服务",
      createdAt: "2026-12-25T02:00:00Z",
    },
    "/repo",
    "优先并行开发",
  );

  const context = requireApprovedPlanMultiAgentsContext(
    { kind: "multi_agents", configId: "helium" },
    h.service.prompt("main"),
  );
  const turnPrompt = appendApprovedPlanExecutionContext("Implement the plan.", context);
  expect(turnPrompt).toStartWith("Implement the plan.\n\n<Multi-Agents runId=\"multi_plan_1\">");
  expect(turnPrompt).toContain("Helium");
  expect(turnPrompt).toContain("\"memberId\":\"a\"");
  expect(turnPrompt).toContain("mori_context.spawn_conversation");
  expect(turnPrompt).toContain("<approved_plan version=\"1\" planId=\"plan_main_1\">");
  expect(turnPrompt).toContain("优先并行开发");
});

test("identifies Multi-Agents member sub-threads without matching source or ordinary linked threads", async () => {
  const h = createHarness([thread("main"), thread("plain-child")]);
  h.service.saveConfig(config());
  const resolved = h.service.resolveReference("main", "pair", "拆分任务");
  await h.service.tool("main", "multi_agents_start", {
    configId: resolved.configId,
    requestId: resolved.requestId,
  });
  const spawned = await h.service.prepareMemberSpawn("main", {
    memberId: "a",
    prompt: "实现 A",
  });
  h.threads.set(spawned.threadId, thread(spawned.threadId));
  h.service.recordConversationLink("main", "plain-child");

  expect(h.service.isMemberThread(spawned.threadId)).toBe(true);
  expect(h.service.isMemberThread("main")).toBe(false);
  expect(h.service.isMemberThread("plain-child")).toBe(false);
  expect(h.service.isMemberThread("")).toBe(false);

  const runs = h.service.snapshot().runs;
  expect(isMultiAgentsMemberThread(runs, spawned.threadId)).toBe(true);
  expect(isMultiAgentsMemberThread(runs, "main")).toBe(false);
  expect(isMultiAgentsMemberThread(runs, "plain-child")).toBe(false);
  expect([...collectMultiAgentsMemberThreadIds(runs)]).toEqual([spawned.threadId]);
});

test("multi_agents_update setting status='running' does not suppress lifecycle sync or idle_unreported notifications", async () => {
  const db = new DatabaseSync(":memory:");
  const threads = new Map<string, ThreadSummary>([["main", thread("main")]]);
  const busyThreads = new Set<string>();
  const attempts = new Map<string, { attemptId: string; status: string }>();
  const reported = new Set<string>();
  const notifications: Array<{
    runId: string;
    sourceThreadId: string;
    memberThreadId: string;
    content: string;
    meta: Record<string, unknown>;
  }> = [];

  const service = new MultiAgentsService(db, {
    resolveRecommended: async () => ({
      provider: "antigravity",
      modelId: "gemini-pro",
      skipped: [],
      accountId: "agy_default",
      generation: "gen-1",
    }),
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: (id) => busyThreads.has(id),
    latestAttempt: (id) => attempts.get(id),
    cancel: async () => {},
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
    hasMemberReported: (memberThreadId) => reported.has(memberThreadId),
    notifySourceThread: async (input) => {
      notifications.push(input);
      return { status: "started_turn" };
    },
  });
  services.push(service);
  service.saveConfig(config());

  const ref = service.resolveReference("main", "pair", "并行实现");
  const started = (await service.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  })) as { run: { id: string } };

  const worker = await service.prepareMemberSpawn("main", {
    memberId: "a",
    title: "原生窗口",
    prompt: "实现菜单栏窗口",
  });
  threads.set(worker.threadId, { ...thread(worker.threadId), status: "running", title: worker.title });
  busyThreads.add(worker.threadId);
  attempts.set(worker.threadId, { attemptId: "att_1", status: "running" });
  await service.memberAttemptStarted(worker.threadId, "att_1");

  // Main agent explicitly updates task progress with status="running" while worker is running.
  await service.tool("main", "multi_agents_update", {
    runId: started.run.id,
    tasks: [{ conversationId: worker.threadId, status: "running", title: "原生 · 菜单栏窗口" }],
  });

  // Worker stops silently without calling send_conversation_message.
  busyThreads.delete(worker.threadId);
  attempts.set(worker.threadId, { attemptId: "att_1", status: "completed" });
  threads.get(worker.threadId)!.status = "completed";

  await service.tick();

  expect(notifications).toHaveLength(1);
  expect(notifications[0]?.memberThreadId).toBe(worker.threadId);
  expect(notifications[0]?.meta).toMatchObject({ outcome: "idle_unreported" });
  const afterFirstStop = (await service.tool("main", "multi_agents_status", {
    runId: started.run.id,
  })) as { tasks: Array<{ threadId?: string; status: string; attempt: number }> };
  expect(afterFirstStop.tasks[0]?.status).toBe("succeeded");
  expect(afterFirstStop.tasks[0]?.attempt).toBe(1);

  // Main agent revives worker and marks it status="running" BEFORE memberAttemptStarted fires.
  await service.tool("main", "multi_agents_update", {
    runId: started.run.id,
    tasks: [{ conversationId: worker.threadId, status: "running" }],
  });
  busyThreads.add(worker.threadId);
  threads.get(worker.threadId)!.status = "running";
  attempts.set(worker.threadId, { attemptId: "att_2", status: "running" });
  await service.memberAttemptStarted(worker.threadId, "att_2");

  // Worker stops silently a second time; attempt must have incremented and notification must fire again.
  busyThreads.delete(worker.threadId);
  attempts.set(worker.threadId, { attemptId: "att_2", status: "completed" });
  threads.get(worker.threadId)!.status = "completed";
  await service.tick();

  expect(notifications).toHaveLength(2);
  expect(notifications[1]?.meta).toMatchObject({ outcome: "idle_unreported" });
  const afterSecondStop = (await service.tool("main", "multi_agents_status", {
    runId: started.run.id,
  })) as { tasks: Array<{ threadId?: string; status: string; attempt: number }> };
  expect(afterSecondStop.tasks[0]?.status).toBe("succeeded");
  expect(afterSecondStop.tasks[0]?.attempt).toBe(2);

  // Pre-existing persisted task with status="running" AND stale agentStatusAttempt self-heals on tick.
  const rawRow = db
    .prepare("SELECT value_json FROM multi_agents_runs WHERE id = ?")
    .get(started.run.id) as { value_json: string };
  const persisted = JSON.parse(rawRow.value_json) as {
    tasks: Array<Record<string, unknown>>;
  };
  persisted.tasks[0]!.status = "running";
  persisted.tasks[0]!.runtimeAttemptId = "att_legacy_3";
  persisted.tasks[0]!.agentStatusAttempt = "att_legacy_3";
  delete persisted.tasks[0]!.notifiedTerminalKey;
  db.prepare("UPDATE multi_agents_runs SET value_json = ? WHERE id = ?").run(
    JSON.stringify(persisted),
    started.run.id,
  );
  attempts.set(worker.threadId, { attemptId: "att_legacy_3", status: "completed" });
  await service.tick();

  expect(notifications).toHaveLength(3);
  expect(notifications[2]?.meta).toMatchObject({ outcome: "idle_unreported" });
  const afterLegacyHeal = (await service.tool("main", "multi_agents_status", {
    runId: started.run.id,
  })) as { tasks: Array<{ status: string; agentStatusAttempt?: string }> };
  expect(afterLegacyHeal.tasks[0]?.status).toBe("succeeded");
  expect(afterLegacyHeal.tasks[0]?.agentStatusAttempt).toBeUndefined();
});
