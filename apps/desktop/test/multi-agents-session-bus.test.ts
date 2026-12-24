import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { MultiAgentsService } from "../src/main/multi-agents-service";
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
    recommendAntigravity: async () => ({ accountId: "agy_1", generation: "g1" }),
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
