import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import {
  MultiAgentsService,
  resolveMultiAgentsSourceNotificationDelivery,
} from "../src/main/multi-agents-service";
import {
  SessionMessageBus,
  type SessionDeliverToThreadRequest,
  type SessionThreadInfo,
} from "../src/main/session-message-bus";
import { SessionMessageStore } from "../src/main/session-message-store";
import type { ThreadSummary } from "../src/shared/ipc";
import type { MultiAgentsConfig } from "../src/shared/multi-agents";
import { normalizeThreadRuntimeConfig } from "../src/shared/thread-runtime-config";

const services: MultiAgentsService[] = [];
const buses: SessionMessageBus[] = [];
const dbs: DatabaseSync[] = [];

afterEach(() => {
  services.splice(0).forEach((s) => s.close());
  buses.splice(0).forEach((b) => b.dispose());
  dbs.splice(0).forEach((d) => d.close());
});

const teamConfig = (): MultiAgentsConfig => ({
  id: "free-team",
  name: "自由协作组",
  mode: "sessions",
  maxConcurrency: 4,
  agentKeys: [],
  members: [
    {
      id: "coder",
      name: "Coder",
      responsibility: "实现功能与测试",
      coreKind: "codex",
      runtimeConfig: normalizeThreadRuntimeConfig({
        orchestrationSelection: {
          mainModel: { providerId: "openai", modelId: "gpt-test", accountId: "acct-1" },
          mainPrompt: { mode: "builtin" },
          subagents: { mode: "none" },
        },
        sessionMode: "agent",
      }),
    },
  ],
});

test("Multi-Agents free collaboration spawns concurrent same-member sessions and allows peer-to-peer bus messaging", async () => {
  const db = new DatabaseSync(":memory:");
  dbs.push(db);
  const store = new SessionMessageStore(db);
  const threads = new Map<string, ThreadSummary>([
    [
      "main",
      {
        id: "main",
        workspacePath: "/repo",
        title: "主会话",
        prompt: "拆分推进",
        coreKind: "claude",
        status: "idle",
        message: "",
        runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent" }),
        createdAt: "2026-12-24T00:00:00Z",
        updatedAt: "2026-12-24T00:00:00Z",
      },
    ],
  ]);
  const busy = new Set<string>();
  const delivered: SessionDeliverToThreadRequest[] = [];

  const multiAgents = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: async () => ({ provider: "antigravity", modelId: "gemini-pro", skipped: [], accountId: "agy_1", generation: "g1" }),
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: (id) => busy.has(id),
    latestAttempt: () => undefined,
    cancel: async (id) => {
      busy.delete(id);
    },
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
  });
  services.push(multiAgents);
  multiAgents.saveConfig(teamConfig());

  const toInfo = (t: ThreadSummary): SessionThreadInfo => ({
    conversationId: t.id,
    title: t.title,
    workspacePath: t.workspacePath,
    projectName: "repo",
    coreKind: t.coreKind,
    updatedAt: t.updatedAt,
  });

  const bus = new SessionMessageBus(store, {
    listThreads: () => [...threads.values()].map(toInfo),
    getThread: (id) => {
      const t = threads.get(id);
      return t ? toInfo(t) : undefined;
    },
    getThreadLiveState: (id) => ({ busy: busy.has(id), awaitingUser: false }),
    spawnThread: async (request) => {
      if (request.memberId) {
        const prepared = await multiAgents.prepareMemberSpawn(request.callerConversationId, {
          memberId: request.memberId,
          prompt: request.prompt,
          ...(request.title ? { title: request.title } : {}),
          ...(request.useWorktree !== undefined ? { useWorktree: request.useWorktree } : {}),
        });
        const created: ThreadSummary = {
          id: prepared.threadId,
          workspacePath: request.workspacePath,
          title: prepared.title,
          prompt: prepared.prompt,
          coreKind: prepared.coreKind,
          status: "running",
          message: "",
          runtimeConfig: prepared.runtimeConfig,
          createdAt: "2026-12-24T00:01:00Z",
          updatedAt: "2026-12-24T00:01:00Z",
        };
        threads.set(created.id, created);
        busy.add(created.id);
        return {
          conversationId: created.id,
          title: created.title,
          workspacePath: created.workspacePath,
          coreKind: created.coreKind,
          status: created.status,
          updatedAt: created.updatedAt,
          memberId: prepared.member.id,
          memberName: prepared.member.name,
          ...(prepared.useWorktree ? { branchName: `mori/${created.id}/wt` } : {}),
        };
      }
      throw new Error("unexpected non-member spawn");
    },
    deliverToThread: async (request) => {
      delivered.push(request);
      return { status: "started_turn", v2MessageId: `msg_${delivered.length}` };
    },
    notifyChanged: () => {},
  });
  buses.push(bus);

  const ref = multiAgents.resolveReference("main", "free-team", "并行推进前后端");
  await multiAgents.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  });

  // Main spawns two concurrent sessions using the SAME memberId "coder"
  const workerA = await bus.spawnConversation("main", {
    memberId: "coder",
    title: "后端 API",
    prompt: "实现后端接口",
    useWorktree: true,
  });
  const workerB = await bus.spawnConversation("main", {
    memberId: "coder",
    title: "前端页面",
    prompt: "实现前端界面",
    useWorktree: true,
  });

  expect(workerA.memberId).toBe("coder");
  expect(workerB.memberId).toBe("coder");
  expect(workerA.conversationId).not.toBe(workerB.conversationId);
  expect(workerA.branchName).toContain("mori/");

  // Workers can communicate directly peer-to-peer through SessionMessageBus
  busy.delete(workerB.conversationId);
  const peerSend = await bus.sendMessage(workerA.conversationId, {
    toConversationId: workerB.conversationId,
    content: "接口契约已确定：POST /api/v1/items 返回 { id, name }",
    delivery: "steer",
  });
  expect(peerSend.status).toBe("started_turn");

  // Worker reports back to main freely without any rigid multi_agents_report tool
  busy.delete("main");
  const toMain = await bus.sendMessage(workerA.conversationId, {
    toConversationId: "main",
    content: "已完成并提交到分支，测试通过。",
    delivery: "queue",
  });
  expect(toMain.status).toBe("started_turn");
  expect(delivered.map((d) => d.conversationId)).toEqual([workerB.conversationId, "main"]);
});

test("Multi-Agents automatically wakes main thread through SessionMessageBus when a worker fails with quota exhaustion", async () => {
  const db = new DatabaseSync(":memory:");
  dbs.push(db);
  const store = new SessionMessageStore(db);
  const threads = new Map<string, ThreadSummary>([
    [
      "main",
      {
        id: "main",
        workspacePath: "/repo",
        title: "主会话",
        prompt: "拆分推进",
        coreKind: "acp",
        status: "idle",
        message: "",
        runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent" }),
        createdAt: "2026-12-24T00:00:00Z",
        updatedAt: "2026-12-24T00:00:00Z",
      },
    ],
  ]);
  const busy = new Set<string>();
  const delivered: SessionDeliverToThreadRequest[] = [];

  const toInfo = (t: ThreadSummary): SessionThreadInfo => ({
    conversationId: t.id,
    title: t.title,
    workspacePath: t.workspacePath,
    projectName: "repo",
    coreKind: t.coreKind,
    updatedAt: t.updatedAt,
  });

  let multiAgents!: MultiAgentsService;
  const bus = new SessionMessageBus(store, {
    listThreads: () => [...threads.values()].map(toInfo),
    getThread: (id) => {
      if (id === "eco-multi-agents") {
        return {
          conversationId: "eco-multi-agents",
          title: "Multi-Agents",
          workspacePath: "/repo",
          projectName: "Multi-Agents",
          updatedAt: "2026-12-24T00:00:00Z",
          deliverable: false,
        };
      }
      const t = threads.get(id);
      return t ? toInfo(t) : undefined;
    },
    getThreadLiveState: (id) => ({ busy: busy.has(id), awaitingUser: false }),
    spawnThread: async (request) => {
      const prepared = await multiAgents.prepareMemberSpawn(request.callerConversationId, {
        memberId: request.memberId!,
        prompt: request.prompt,
        ...(request.title ? { title: request.title } : {}),
        ...(request.useWorktree !== undefined ? { useWorktree: request.useWorktree } : {}),
      });
      const created: ThreadSummary = {
        id: prepared.threadId,
        workspacePath: request.workspacePath,
        title: prepared.title,
        prompt: prepared.prompt,
        coreKind: prepared.coreKind,
        status: "running",
        message: "",
        runtimeConfig: prepared.runtimeConfig,
        createdAt: "2026-12-24T00:01:00Z",
        updatedAt: "2026-12-24T00:01:00Z",
      };
      threads.set(created.id, created);
      busy.add(created.id);
      return {
        conversationId: created.id,
        title: created.title,
        workspacePath: created.workspacePath,
        coreKind: created.coreKind,
        status: created.status,
        updatedAt: created.updatedAt,
        memberId: prepared.member.id,
        memberName: prepared.member.name,
      };
    },
    deliverToThread: async (request) => {
      delivered.push(request);
      return { status: "started_turn", v2MessageId: `msg_${delivered.length}` };
    },
    notifyChanged: () => {},
  });
  buses.push(bus);

  multiAgents = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: async () => ({ provider: "antigravity", modelId: "gemini-pro", skipped: [], accountId: "agy_11111111-1111-4111-8111-111111111111", generation: "g1" }),
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: (id) => busy.has(id),
    latestAttempt: () => undefined,
    cancel: async (id) => {
      busy.delete(id);
    },
    cancelNotifications: () => {},
    changed: () => {},
    validateMember: () => {},
    hasMemberReported: (memberThreadId, sourceThreadId, sinceMs) => {
      const page = bus.listMessages(sourceThreadId, {
        direction: "inbox",
        peerConversationId: memberThreadId,
        limit: 1,
      });
      const latest = page.items[0];
      return Boolean(latest && latest.createdAtMs >= sinceMs && latest.status !== "failed");
    },
    notifySourceThread: async ({ sourceThreadId, clientCommandId, content, meta }) => {
      const result = await bus.sendMessage("eco-multi-agents", {
        toConversationId: sourceThreadId,
        content,
        delivery: "queue",
        clientCommandId,
        meta,
      });
      return { status: result.status };
    },
  });
  services.push(multiAgents);
  multiAgents.saveConfig(teamConfig());

  const ref = multiAgents.resolveReference("main", "free-team", "并行开发");
  await multiAgents.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  });

  const worker = await bus.spawnConversation("main", {
    memberId: "coder",
    title: "Worker 3",
    prompt: "实现后台 UI",
    useWorktree: true,
  });

  // Worker fails due to Antigravity individual quota exhaustion without sending any bus message.
  busy.delete(worker.conversationId);
  threads.get(worker.conversationId)!.status = "failed";
  threads.get(worker.conversationId)!.message =
    "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 167h52m6s.";

  await multiAgents.tick();

  expect(delivered).toHaveLength(1);
  expect(delivered[0]?.conversationId).toBe("main");
  expect(delivered[0]?.text).toContain('from="eco-multi-agents"');
  expect(delivered[0]?.text).toContain("账号额度耗尽");
  expect(delivered[0]?.text).toContain("Individual quota reached");
  expect(delivered[0]?.text).toContain("spawn_conversation");
});

test("resolveMultiAgentsSourceNotificationDelivery prefers mid-turn steer only when safe", () => {
  expect(resolveMultiAgentsSourceNotificationDelivery({ coreKind: "codex", awaitingUser: false })).toBe("steer");
  expect(resolveMultiAgentsSourceNotificationDelivery({ coreKind: "claude", awaitingUser: false })).toBe("steer");
  expect(resolveMultiAgentsSourceNotificationDelivery({ coreKind: "pi", awaitingUser: false })).toBe("steer");
  expect(
    resolveMultiAgentsSourceNotificationDelivery({
      coreKind: "acp",
      acpAgentId: "antigravity",
      awaitingUser: false,
    }),
  ).toBe("steer");
  // Interrupt-for-steer cores (e.g. Grok ACP) stay on queue so notifications do not cancel the active turn.
  expect(
    resolveMultiAgentsSourceNotificationDelivery({
      coreKind: "acp",
      acpAgentId: "grok",
      awaitingUser: false,
    }),
  ).toBe("queue");
  // Any thread awaiting user input uses queue because SessionMessageBus rejects steer while awaitingUser.
  expect(resolveMultiAgentsSourceNotificationDelivery({ coreKind: "codex", awaitingUser: true })).toBe("queue");
});

test("peer-woken worker does not trigger false idle_unreported, while source-woken worker still notifies and completion cancels queued notifications", async () => {
  const db = new DatabaseSync(":memory:");
  dbs.push(db);
  const store = new SessionMessageStore(db);
  let nowMs = Date.now();
  const threads = new Map<string, ThreadSummary>([
    [
      "main",
      {
        id: "main",
        workspacePath: "/repo",
        title: "主会话",
        prompt: "协同联调",
        coreKind: "codex",
        status: "running",
        message: "",
        runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent" }),
        createdAt: "2026-12-25T06:40:00Z",
        updatedAt: "2026-12-25T06:40:00Z",
      },
    ],
  ]);
  const busy = new Set<string>(["main"]);
  const nativeAttempts=new Map<string,{attemptId:string;status:string}>();
  const delivered: SessionDeliverToThreadRequest[] = [];
  const cancelledRuns: Array<{ threadId: string; runId: string }> = [];

  const toInfo = (t: ThreadSummary): SessionThreadInfo => ({
    conversationId: t.id,
    title: t.title,
    workspacePath: t.workspacePath,
    projectName: "repo",
    coreKind: t.coreKind,
    updatedAt: t.updatedAt,
  });

  let multiAgents!: MultiAgentsService;
  const bus = new SessionMessageBus(
    store,
    {
      listThreads: () => [...threads.values()].map(toInfo),
      getThread: (id) => {
        if (id === "eco-multi-agents") {
          return {
            conversationId: "eco-multi-agents",
            title: "Multi-Agents",
            workspacePath: "/repo",
            projectName: "Multi-Agents",
            updatedAt: "2026-12-25T06:40:00Z",
            deliverable: false,
          };
        }
        const t = threads.get(id);
        return t ? toInfo(t) : undefined;
      },
      getThreadLiveState: (id) => ({ busy: busy.has(id), awaitingUser: false }),
      spawnThread: async (request) => {
        const prepared = await multiAgents.prepareMemberSpawn(request.callerConversationId, {
          memberId: request.memberId!,
          prompt: request.prompt,
          ...(request.title ? { title: request.title } : {}),
          ...(request.useWorktree !== undefined ? { useWorktree: request.useWorktree } : {}),
        });
        const created: ThreadSummary = {
          id: prepared.threadId,
          workspacePath: request.workspacePath,
          title: prepared.title,
          prompt: prepared.prompt,
          coreKind: prepared.coreKind,
          status: "running",
          message: "",
          runtimeConfig: prepared.runtimeConfig,
          createdAt: "2026-12-25T06:40:00Z",
          updatedAt: "2026-12-25T06:40:00Z",
        };
        threads.set(created.id, created);
        busy.add(created.id);
        return {
          conversationId: created.id,
          title: created.title,
          workspacePath: created.workspacePath,
          coreKind: created.coreKind,
          status: created.status,
          updatedAt: created.updatedAt,
          memberId: prepared.member.id,
          memberName: prepared.member.name,
        };
      },
      deliverToThread: async (request) => {
        delivered.push(request);
        return {
          status: request.delivery === "steer" && busy.has(request.conversationId) ? "steered" : "started_turn",
          v2MessageId: `msg_${delivered.length}`,
        };
      },
      notifyChanged: () => {},
    },
    { now: () => nowMs, steerCoalesceMs: 0 },
  );
  buses.push(bus);

  multiAgents = new MultiAgentsService(new DatabaseSync(":memory:"), {
    resolveRecommended: async () => ({
      provider: "antigravity",
      modelId: "gemini-pro",
      skipped: [],
      accountId: "agy_11111111-1111-4111-8111-111111111111",
      generation: "g1",
    }),
    nativeAgentKeys: () => [],
    thread: (id) => threads.get(id),
    busy: (id) => busy.has(id),
    latestAttempt: id=>nativeAttempts.get(id),
    cancel: async (id) => {
      busy.delete(id);
    },
    cancelNotifications: (threadId, runId) => {
      cancelledRuns.push({ threadId, runId });
    },
    changed: () => {},
    validateMember: () => {},
    hasMemberReported: (memberThreadId, sourceThreadId, sinceMs) => {
      const page = bus.listMessages(sourceThreadId, {
        direction: "inbox",
        peerConversationId: memberThreadId,
        limit: 20,
      });
      return page.items.some(
        (item) =>
          item.createdAtMs >= sinceMs &&
          item.status !== "failed" &&
          item.status !== "blocked_muted" &&
          item.status !== "blocked_circuit_open",
      );
    },
    latestSourceWakeupAt: (memberThreadId, sourceThreadId) => {
      const page = bus.listMessages(sourceThreadId, {
        direction: "outbox",
        peerConversationId: memberThreadId,
        limit: 20,
      });
      return page.items.find(
        (item) =>
          item.delivery !== "log_only" &&
          item.status !== "failed" &&
          item.status !== "blocked_muted" &&
          item.status !== "blocked_circuit_open",
      )?.createdAtMs;
    },
    notifySourceThread: async ({ sourceThreadId, clientCommandId, content, meta }) => {
      const sourceThread = threads.get(sourceThreadId);
      const delivery = resolveMultiAgentsSourceNotificationDelivery({
        coreKind: sourceThread?.coreKind,
        acpAgentId: sourceThread?.acpAgentId,
        awaitingUser: false,
      });
      const result = await bus.sendMessage("eco-multi-agents", {
        toConversationId: sourceThreadId,
        content,
        delivery,
        clientCommandId,
        meta,
      });
      return { status: result.status };
    },
  });
  services.push(multiAgents);
  multiAgents.saveConfig(teamConfig());

  const ref = multiAgents.resolveReference("main", "free-team", "联调测试");
  const started = (await multiAgents.tool("main", "multi_agents_start", {
    configId: ref.configId,
    requestId: ref.requestId,
  })) as { run: { id: string } };

  const workerApi = await bus.spawnConversation("main", { memberId: "coder", title: "API" , prompt: "实现 API" });
  const workerRender = await bus.spawnConversation("main", { memberId: "coder", title: "Render", prompt: "实现渲染" });

  // Both workers report back cleanly to main.
  nowMs += 5_000;
  await bus.sendMessage(workerApi.conversationId, {
    toConversationId: "main",
    content: "API 已完成并提交",
    delivery: "steer",
  });
  await bus.sendMessage(workerRender.conversationId, {
    toConversationId: "main",
    content: "渲染核心已完成并提交",
    delivery: "steer",
  });
  busy.delete(workerApi.conversationId);
  busy.delete(workerRender.conversationId);
  threads.get(workerApi.conversationId)!.status = "completed";
  threads.get(workerRender.conversationId)!.status = "completed";
  nativeAttempts.set(workerApi.conversationId,{attemptId:"att_api_initial",status:"completed"});
  nativeAttempts.set(workerRender.conversationId,{attemptId:"att_render_initial",status:"completed"});
  await multiAgents.tick();

  const hostNoticesBeforePeer = delivered.filter((d) => d.origin.fromConversationId === "eco-multi-agents");
  expect(hostNoticesBeforePeer).toHaveLength(0);

  // Peer workerRender sends a notification to workerApi, waking workerApi for a new attempt.
  // workerApi acknowledges locally without sending a redundant report to main.
  nowMs += 10_000;
  await bus.sendMessage(workerRender.conversationId, {
    toConversationId: workerApi.conversationId,
    content: "渲染分支已提交，供联调参考",
    delivery: "queue",
  });
  nativeAttempts.set(workerApi.conversationId,{attemptId:"att_peer_2",status:"running"});
  await multiAgents.memberAttemptStarted(workerApi.conversationId, "att_peer_2");
  busy.add(workerApi.conversationId);
  threads.get(workerApi.conversationId)!.status = "running";
  await multiAgents.tick();

  busy.delete(workerApi.conversationId);
  threads.get(workerApi.conversationId)!.status = "completed";
  nativeAttempts.get(workerApi.conversationId)!.status="completed";
  await multiAgents.tick();

  // Must NOT trigger false idle_unreported because main did not assign new work after workerApi's report.
  expect(delivered.filter((d) => d.origin.fromConversationId === "eco-multi-agents")).toHaveLength(0);

  // Now main sends a genuine follow-up instruction to workerApi, and workerApi finishes without reporting back.
  nowMs += 10_000;
  await bus.sendMessage("main", {
    toConversationId: workerApi.conversationId,
    content: "请补充错误码单测并回报",
    delivery: "steer",
  });
  nativeAttempts.set(workerApi.conversationId,{attemptId:"att_main_3",status:"running"});
  await multiAgents.memberAttemptStarted(workerApi.conversationId, "att_main_3");
  busy.add(workerApi.conversationId);
  threads.get(workerApi.conversationId)!.status = "running";
  await multiAgents.tick();

  busy.delete(workerApi.conversationId);
  threads.get(workerApi.conversationId)!.status = "completed";
  nativeAttempts.get(workerApi.conversationId)!.status="completed";
  await multiAgents.tick();

  // Must fire idle_unreported AND deliver via steer into the running Codex main thread.
  const hostNoticesAfterMain = delivered.filter((d) => d.origin.fromConversationId === "eco-multi-agents");
  expect(hostNoticesAfterMain).toHaveLength(1);
  expect(hostNoticesAfterMain[0]?.delivery).toBe("steer");
  expect(hostNoticesAfterMain[0]?.text).toContain("未向主会话发送回报消息");

  // Completing the run cancels any stale queued host notifications for that runId.
  await multiAgents.tool("main", "multi_agents_update", {
    runId: started.run.id,
    status: "completed",
    review: "全部验证通过",
  });
  expect(cancelledRuns).toEqual([{ threadId: "main", runId: started.run.id }]);
});
