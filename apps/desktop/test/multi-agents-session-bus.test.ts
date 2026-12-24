import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type ConversationMessageOrigin, isConversationMessageOrigin } from "@eco/shared";
import {
  type MultiAgentsMessageMeta,
  MultiAgentsService,
} from "../src/main/multi-agents-service";
import { MultiAgentsWorkspace } from "../src/main/multi-agents-workspace";
import { SessionMessageBus, type SessionThreadInfo } from "../src/main/session-message-bus";
import {
  SessionMessageStore,
  toPublicSessionMessageRecord,
} from "../src/main/session-message-store";
import type { ThreadSummary } from "../src/shared/ipc";
import type { MultiAgentsConfig, MultiAgentsTaskInput } from "../src/shared/multi-agents";
import { parseMultiAgentsHostNotification } from "../src/shared/multi-agents-host-notification";
import { parseMultiAgentsTaskPrompt } from "../src/shared/multi-agents-task-prompt";
import type { SessionMessagingChangedEvent } from "../src/shared/session-messaging";
import { normalizeThreadRuntimeConfig } from "../src/shared/thread-runtime-config";

const dirs: string[] = [];
const services: MultiAgentsService[] = [];
const buses: SessionMessageBus[] = [];
const dbs: DatabaseSync[] = [];

afterEach(async () => {
  services.splice(0).forEach((service) => service.close());
  buses.splice(0).forEach((bus) => bus.dispose());
  dbs.splice(0).forEach((db) => db.close());
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function createRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-ma-bus-test-"));
  dirs.push(dir);
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@localhost");
  await fs.writeFile(path.join(dir, "base.txt"), "original\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "initial");
  return dir;
}

const defaultSubagentEnabled = {
  explore: false,
  architect: false,
  coder: false,
  reviewer: false,
  tester: false,
};

const makeConfig = (): MultiAgentsConfig => ({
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
      subagentEnabled: defaultSubagentEnabled,
      sessionMode: "agent",
      bashReviewMode: "always",
    }),
  })),
});

const makeTask = (id: string, memberId = "a", dependsOn: string[] = []): MultiAgentsTaskInput => ({
  id,
  memberId,
  dependsOn,
  title: id,
  instructions: `implement ${id}`,
  scope: [`${id}.txt`],
  acceptance: `test ${id}`,
});

const makeThread = (id: string, workspacePath: string, title = id): ThreadSummary => ({
  id,
  workspacePath,
  title,
  prompt: "implement",
  coreKind: "codex",
  status: "idle",
  message: "",
  runtimeConfig: normalizeThreadRuntimeConfig({
    subagentEnabled: defaultSubagentEnabled,
    sessionMode: "agent",
    bashReviewMode: "always",
  }),
  createdAt: "2026-12-24T00:00:00Z",
  updatedAt: "2026-12-24T00:00:00Z",
});

interface RecordedV2Send {
  principalId: string;
  conversationId: string;
  clientCommandId: string;
  text: string;
  origin: ConversationMessageOrigin;
  messageId: string;
  turnId: string;
}

async function setupHarness() {
  const dir = await createRepo();
  const dbDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-ma-bus-db-"));
  dirs.push(dbDir);
  const runsDb = new DatabaseSync(path.join(dbDir, "runs.sqlite"));
  const busDb = new DatabaseSync(":memory:");
  dbs.push(busDb);

  const threads = new Map<string, ThreadSummary>([["main", makeThread("main", dir, "主会话")]]);
  const sdkBindings = new Map<string, string>();
  const coreBindings = new Map<string, string>();
  const busyThreads = new Set<string>();
  const changedEvents: SessionMessagingChangedEvent[] = [];
  const v2Sends: RecordedV2Send[] = [];
  const queuedFollowUps = new Map<string, Array<{ id: string; conversationMessageId: string; status: string }>>();
  let summaryDeliveryFails = false;
  let summaryDeliveryState: "delivered" | "queued" | "unknown" = "delivered";

  const workspace = new MultiAgentsWorkspace();
  const sessionMessageStore = new SessionMessageStore(busDb);
  const toSessionThreadInfo = (thread: ThreadSummary): SessionThreadInfo => ({
    conversationId: thread.id,
    title: thread.title,
    workspacePath: thread.workspacePath,
    projectName: path.basename(thread.workspacePath) || thread.workspacePath,
    ...(thread.coreKind !== undefined ? { coreKind: thread.coreKind } : {}),
    updatedAt: thread.updatedAt,
  });
  const emitSessionMessagingChanged = (event: SessionMessagingChangedEvent) => {
    changedEvents.push(event);
  };
  const sessionMessageBus = new SessionMessageBus(sessionMessageStore, {
    listThreads: () => [...threads.values()].map(toSessionThreadInfo),
    getThread: (id) => {
      const item = threads.get(id);
      return item ? toSessionThreadInfo(item) : undefined;
    },
    getThreadLiveState: (id) => ({
      busy: busyThreads.has(id) || threads.get(id)?.status === "running",
      awaitingUser: threads.get(id)?.status === "awaiting_plan",
    }),
    spawnThread: async () => {
      throw new Error("not used");
    },
    deliverToThread: async () => {
      throw new Error("multi-agents orchestration should not wrap prompts in deliverToThread");
    },
    notifyChanged: emitSessionMessagingChanged,
  });
  buses.push(sessionMessageBus);

  const v2 = {
    sendMessage: (input: {
      principalId: string;
      conversationId: string;
      clientCommandId: string;
      text: string;
      origin: ConversationMessageOrigin;
    }) => {
      const existing = v2Sends.find(
        (row) =>
          row.principalId === input.principalId &&
          row.conversationId === input.conversationId &&
          row.clientCommandId === input.clientCommandId,
      );
      if (existing) {
        return { messageId: existing.messageId, turnId: existing.turnId };
      }
      const record: RecordedV2Send = {
        ...input,
        messageId: `msg_${randomUUID()}`,
        turnId: `turn_${randomUUID()}`,
      };
      v2Sends.push(record);
      return { messageId: record.messageId, turnId: record.turnId };
    },
    listMessageIdsByCommandPrefix: (conversationId: string, principalId: string, prefix: string) =>
      v2Sends
        .filter(
          (row) =>
            row.conversationId === conversationId &&
            row.principalId === principalId &&
            row.clientCommandId.startsWith(prefix),
        )
        .map((row) => row.messageId),
  };

  const toOriginTitle = (value: string | undefined, fallback: string) => {
    const trimmed = value?.trim() ?? "";
    return (trimmed || fallback).slice(0, 200);
  };

  const recordBusMessage = (input: {
    fromConversationId: string;
    fromTitle: string;
    fromProject?: string;
    toConversationId: string;
    toTitle: string;
    toProject?: string;
    text: string;
    meta: MultiAgentsMessageMeta;
    targetBusyState?: "idle" | "running" | "awaiting_user";
  }) => {
    const busMessageId = `smsg_${randomUUID()}`;
    const nowMs = Date.now();
    const created = sessionMessageStore.createMessage({
      busMessageId,
      fromConversationId: input.fromConversationId,
      fromTitle: input.fromTitle,
      ...(input.fromProject ? { fromProject: input.fromProject } : {}),
      toConversationId: input.toConversationId,
      toTitle: input.toTitle,
      ...(input.toProject ? { toProject: input.toProject } : {}),
      delivery: "queue",
      body: input.text,
      metaKind: input.meta.kind,
      metaJson: JSON.stringify(input.meta),
      status: "accepted",
      ...(input.targetBusyState ? { targetBusyState: input.targetBusyState } : {}),
      countsForWake: false,
      createdAtMs: nowMs,
    });
    emitSessionMessagingChanged({
      conversationId: input.toConversationId,
      kind: "message",
      message: toPublicSessionMessageRecord(created),
      at: new Date(nowMs).toISOString(),
    });
    const origin: Extract<ConversationMessageOrigin, { kind: "session_message" }> = {
      kind: "session_message",
      busMessageId,
      fromConversationId: input.fromConversationId,
      fromTitle: input.fromTitle,
      ...(input.fromProject ? { fromProject: input.fromProject } : {}),
      delivery: "queue",
      metaKind: input.meta.kind,
    };
    return { busMessageId, origin };
  };

  const updateBusMessage = (
    toConversationId: string,
    busMessageId: string,
    patch: {
      status: "started_turn" | "queued" | "failed";
      error?: string | null;
      v2MessageId?: string | null;
      turnId?: string | null;
      followUpId?: string | null;
      deliveredAtMs?: number | null;
    },
  ) => {
    const updatedAtMs = Date.now();
    const updated = sessionMessageStore.updateMessage(busMessageId, {
      ...patch,
      updatedAtMs,
    });
    emitSessionMessagingChanged({
      conversationId: toConversationId,
      kind: "message",
      message: toPublicSessionMessageRecord(updated),
      at: new Date(updatedAtMs).toISOString(),
    });
  };

  const service = new MultiAgentsService(runsDb, {
    recommendAntigravity: async () => {
      throw new Error("无可用推荐账号");
    },
    nativeAgentKeys: () => ["coder"],
    latestAttempt: (id) => ({
      attemptId: `${id}:attempt`,
      status:
        threads.get(id)?.status === "running"
          ? "running"
          : threads.get(id)?.status === "failed"
            ? "failed"
            : "completed",
    }),
    thread: (id) => threads.get(id),
    busy: (id) => busyThreads.has(id),
    changed: () => {},
    validateMember: () => {},
    start: async (request, id, title, baseline) => {
      const child = path.join(dbDir, id);
      git(dir, "worktree", "add", "-b", id, child, "HEAD");
      await workspace.seed(child, baseline);
      const item: ThreadSummary = {
        ...makeThread(id, dir, title),
        status: "running",
        coreKind: request.coreKind,
        runtimeConfig: request.runtimeConfig,
        workLocation: { mode: "isolated", worktree: { worktreePath: child } as any },
      };
      threads.set(id, item);
      coreBindings.set(id, `ext_${id}`);
    },
    recordReport: async (request) => {
      await sessionMessageBus.sendMessage(request.fromConversationId, {
        toConversationId: request.toConversationId,
        content: request.text,
        delivery: "log_only",
        meta: { ...request.meta },
      });
    },
    resume: async (conversationId, text, clientCommandId, meta) => {
      const memberRun =
        meta?.kind === "multi_agents.summary"
          ? undefined
          : meta?.kind === "multi_agents.retry"
            ? service.runs().find((run) => run.id === meta.runId)
            : service
                .forThread(conversationId)
                .find((run) => run.tasks.some((task) => task.threadId === conversationId));
      if (memberRun) {
        if (busyThreads.has(conversationId)) {
          throw new Error("成员仍在运行，请等待本次执行结束再返工。");
        }
        const thread = threads.get(conversationId);
        if (thread?.status === "awaiting_plan") {
          throw new Error("成员有待批准计划，请先打开成员会话处理。");
        }
        const hasBinding =
          thread?.coreKind === "claude"
            ? Boolean(sdkBindings.get(conversationId))
            : Boolean(coreBindings.get(conversationId));
        if (!hasBinding) {
          throw new Error("成员的 Harness 会话绑定缺失，无法确认在原会话返工。请打开成员会话检查。");
        }
        const memberTask = meta?.taskId
          ? memberRun.tasks.find((task) => task.id === meta.taskId && task.threadId === conversationId)
          : memberRun.tasks.find((task) => task.threadId === conversationId);
        if (!memberTask) throw new Error("未找到对应的成员任务，无法在原会话返工。");
        const sourceThread = threads.get(memberRun.sourceThreadId);
        const messageMeta: MultiAgentsMessageMeta = meta ?? {
          kind: "multi_agents.retry",
          runId: memberRun.id,
          taskId: memberTask.id,
          memberId: memberTask.memberId,
        };
        const { busMessageId, origin } = recordBusMessage({
          fromConversationId: memberRun.sourceThreadId,
          fromTitle: toOriginTitle(sourceThread?.title, "Multi-Agents 主会话"),
          fromProject: path.basename(dir),
          toConversationId: conversationId,
          toTitle: toOriginTitle(thread?.title, conversationId),
          toProject: path.basename(dir),
          text,
          meta: messageMeta,
          targetBusyState: "idle",
        });
        const accepted = v2.sendMessage({
          principalId: "eco-session-bus",
          conversationId,
          clientCommandId,
          text,
          origin,
        });
        threads.get(conversationId)!.status = "running";
        updateBusMessage(conversationId, busMessageId, {
          status: "started_turn",
          v2MessageId: accepted.messageId,
          turnId: accepted.turnId,
          deliveredAtMs: Date.now(),
        });
        return accepted;
      }

      const targetThread = threads.get(conversationId);
      const messageMeta: MultiAgentsMessageMeta = meta ?? {
        kind: "multi_agents.summary",
        runId: clientCommandId.split(":")[0] || "unknown",
      };
      const { busMessageId, origin } = recordBusMessage({
        fromConversationId: "eco-multi-agents",
        fromTitle: "Multi-Agents",
        toConversationId: conversationId,
        toTitle: toOriginTitle(targetThread?.title, conversationId),
        toProject: path.basename(dir),
        text,
        meta: messageMeta,
      });
      const accepted = v2.sendMessage({
        principalId: "eco-session-bus",
        conversationId,
        clientCommandId,
        text,
        origin,
      });
      if (summaryDeliveryFails || summaryDeliveryState === "unknown") {
        const errorText = "主代理消息投递未确认，请检查会话后手动恢复。";
        updateBusMessage(conversationId, busMessageId, {
          status: "failed",
          error: errorText,
          v2MessageId: accepted.messageId,
          turnId: accepted.turnId,
          deliveredAtMs: null,
        });
        throw new Error(errorText);
      }
      const followUpId = summaryDeliveryState === "queued" ? `fu_${randomUUID()}` : undefined;
      if (followUpId) {
        const list = queuedFollowUps.get(conversationId) ?? [];
        list.push({ id: followUpId, conversationMessageId: accepted.messageId, status: "queued" });
        queuedFollowUps.set(conversationId, list);
      }
      updateBusMessage(conversationId, busMessageId, {
        status: followUpId ? "queued" : "started_turn",
        v2MessageId: accepted.messageId,
        turnId: accepted.turnId,
        followUpId: followUpId ?? null,
        deliveredAtMs: Date.now(),
      });
      return accepted;
    },
    cancel: async (id) => {
      const item = threads.get(id);
      if (item) item.status = "idle";
    },
    cancelNotifications: (threadId, runId) => {
      if (!threads.has(threadId)) return;
      const queued = (queuedFollowUps.get(threadId) ?? []).filter((row) => row.status === "queued");
      if (!queued.length) return;
      const messageIds = new Set([
        ...v2.listMessageIdsByCommandPrefix(threadId, "eco-session-bus", `${runId}:results:`),
        ...v2.listMessageIdsByCommandPrefix(threadId, "eco-session-bus", `${runId}:resume:`),
        ...v2.listMessageIdsByCommandPrefix(threadId, "eco-multi-agents", `${runId}:results:`),
        ...v2.listMessageIdsByCommandPrefix(threadId, "eco-multi-agents", `${runId}:resume:`),
      ]);
      for (const row of queued) {
        if (!messageIds.has(row.conversationMessageId)) continue;
        row.status = "cancelled";
      }
    },
  });
  services.push(service);
  service.saveConfig(makeConfig());
  await service.prepare(
    "run-1",
    "main",
    "pair",
    {
      referenceId: "plan-1",
      version: 1,
      threadId: "main",
      workspacePath: dir,
      worktreePath: dir,
      userPrompt: "build",
      analysis: "analysis",
      plan: "Build task A",
    },
    dir,
  );

  const finishTask = async (taskId: string, content = `${taskId} done\n`) => {
    const task = service.runs()[0]!.tasks.find((item) => item.id === taskId)!;
    const item = threads.get(task.threadId!)!;
    await fs.writeFile(path.join(item.workLocation!.worktree!.worktreePath, `${taskId}.txt`), content);
    await service.tool(item.id, "multi_agents_report", { result: `${taskId} report` });
    item.status = "idle";
  };

  return {
    dir,
    busDb,
    service,
    sessionMessageStore,
    sessionMessageBus,
    threads,
    coreBindings,
    busyThreads,
    changedEvents,
    v2,
    v2Sends,
    queuedFollowUps,
    finishTask,
    setSummaryDeliveryFails: (value: boolean) => {
      summaryDeliveryFails = value;
    },
    setSummaryDeliveryState: (value: "delivered" | "queued" | "unknown") => {
      summaryDeliveryState = value;
    },
  };
}

test("multi_agents_report, retry and summary all persist to session_messages with meta.kind and session_message origin", async () => {
  const {
    busDb,
    service,
    sessionMessageBus,
    threads,
    v2Sends,
    changedEvents,
    finishTask,
  } = await setupHarness();

  await service.tool("main", "multi_agents_submit_tasks", { tasks: [makeTask("task-a")] });
  await service.tick();
  const childId = service.runs()[0]!.tasks[0]!.threadId!;

  // 1. Report (member -> main, log_only)
  await finishTask("task-a");
  await service.tick();

  // 2. Retry (main -> member, queue + session_message origin)
  await service.tool("main", "multi_agents_retry", { taskId: "task-a", instructions: "fix edge case" });
  await service.tick();
  await finishTask("task-a", "task-a v2\n");
  await service.tick();

  // 3. Resume notification (eco-multi-agents -> main, queue + session_message origin)
  await service.control("run-1", "pause");
  await service.control("run-1", "resume");

  const rows = busDb
    .prepare("SELECT * FROM session_messages ORDER BY created_at_ms ASC, rowid ASC")
    .all() as Array<Record<string, unknown>>;

  const reports = rows.filter((row) => row.meta_kind === "multi_agents.report");
  const retries = rows.filter((row) => row.meta_kind === "multi_agents.retry");
  const summaries = rows.filter((row) => row.meta_kind === "multi_agents.summary");

  expect(reports).toHaveLength(2);
  expect(reports[0]).toMatchObject({
    from_thread_id: childId,
    to_thread_id: "main",
    delivery: "log_only",
    status: "logged_only",
    counts_for_wake: 0,
    body: "task-a report",
  });
  expect(JSON.parse(reports[0]!.meta_json as string)).toEqual({
    kind: "multi_agents.report",
    runId: "run-1",
    taskId: "task-a",
    memberId: "a",
  });

  expect(retries).toHaveLength(1);
  expect(retries[0]).toMatchObject({
    from_thread_id: "main",
    to_thread_id: childId,
    delivery: "queue",
    status: "started_turn",
    counts_for_wake: 0,
  });
  expect(JSON.parse(retries[0]!.meta_json as string)).toEqual({
    kind: "multi_agents.retry",
    runId: "run-1",
    taskId: "task-a",
    memberId: "a",
  });

  // Two results notifications + one user resume notification
  expect(summaries).toHaveLength(3);
  for (const summary of summaries) {
    expect(summary).toMatchObject({
      from_thread_id: "eco-multi-agents",
      to_thread_id: "main",
      delivery: "queue",
      status: "started_turn",
      counts_for_wake: 0,
    });
    expect(JSON.parse(summary.meta_json as string)).toEqual({
      kind: "multi_agents.summary",
      runId: "run-1",
    });
  }

  // Verify V2 provenance and unwrapped host envelopes for card rendering
  const retryV2 = v2Sends.find((row) => row.conversationId === childId)!;
  expect(retryV2.principalId).toBe("eco-session-bus");
  expect(retryV2.clientCommandId).toBe("run-1:task-a:2");
  expect(retryV2.origin.kind).toBe("session_message");
  expect(isConversationMessageOrigin(retryV2.origin)).toBe(true);
  if (retryV2.origin.kind === "session_message") {
    expect(retryV2.origin.busMessageId).toBe(retries[0]!.bus_message_id);
    expect(retryV2.origin.metaKind).toBe("multi_agents.retry");
    expect(retryV2.origin.delivery).toBe("queue");
  }
  expect(parseMultiAgentsTaskPrompt(retryV2.text)).toEqual({
    memberName: "Coder a",
    taskId: "task-a",
    title: "task-a",
  });

  const summaryV2s = v2Sends.filter((row) => row.conversationId === "main");
  expect(summaryV2s).toHaveLength(3);
  for (const entry of summaryV2s) {
    expect(entry.principalId).toBe("eco-session-bus");
    expect(entry.origin.kind).toBe("session_message");
    expect(isConversationMessageOrigin(entry.origin)).toBe(true);
    if (entry.origin.kind === "session_message") {
      expect(entry.origin.metaKind).toBe("multi_agents.summary");
      expect(entry.origin.delivery).toBe("queue");
    }
    expect(parseMultiAgentsHostNotification(entry.text)).toBeDefined();
  }
  expect(parseMultiAgentsHostNotification(summaryV2s[0]!.text)?.kind).toBe("results");
  expect(parseMultiAgentsHostNotification(summaryV2s[2]!.text)).toEqual({
    kind: "resumed",
    runId: "run-1",
  });

  // SessionMessageBus listMessages reflects all records per thread
  expect(sessionMessageBus.listMessages("main").items).toHaveLength(6);
  expect(sessionMessageBus.listMessages(childId, { direction: "outbox" }).items).toHaveLength(2);
  expect(sessionMessageBus.listMessages(childId, { direction: "inbox" }).items).toHaveLength(1);
  expect(changedEvents.some((event) => event.message?.metaKind === "multi_agents.report")).toBe(true);
  expect(changedEvents.some((event) => event.message?.metaKind === "multi_agents.retry")).toBe(true);
  expect(changedEvents.some((event) => event.message?.metaKind === "multi_agents.summary")).toBe(true);
  expect(threads.get(childId)).toBeDefined();
});

test("multi_agents_report stays un-reported when bus logging fails, and mute/global pause never block log_only", async () => {
  const { service, sessionMessageBus, threads, finishTask } = await setupHarness();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [makeTask("task-a")] });
  await service.tick();
  const childId = service.runs()[0]!.tasks[0]!.threadId!;

  // Global pause + target mute must not block log_only report audit logging.
  sessionMessageBus.setGlobalPaused(true);
  sessionMessageBus.setMuted("main", true);
  await finishTask("task-a");
  expect(service.runs()[0]!.tasks[0]!.reported).toBe(true);
  expect(sessionMessageBus.listMessages("main", { direction: "inbox" }).items[0]?.status).toBe("logged_only");

  // If the member thread is removed from the bus directory, report fails loudly without marking reported.
  await service.tick();
  await service.tool("main", "multi_agents_retry", { taskId: "task-a", instructions: "retry" });
  await service.tick();
  const mainThread = threads.get("main")!;
  threads.delete("main");
  await expect(
    service.tool(childId, "multi_agents_report", { result: "should fail" }),
  ).rejects.toThrow("目标会话不存在");
  expect(service.runs()[0]!.tasks[0]!.reported).toBe(false);
  threads.set("main", mainThread);
});

test("member rework preserves busy, awaiting_plan and harness binding guards without leaking bus rows", async () => {
  const { busDb, service, threads, coreBindings, busyThreads, v2Sends } = await setupHarness();
  await service.tool("main", "multi_agents_submit_tasks", { tasks: [makeTask("task-a")] });
  await service.tick();
  const childId = service.runs()[0]!.tasks[0]!.threadId!;
  threads.get(childId)!.status = "failed";
  await service.tick();
  await service.tool("main", "multi_agents_retry", { taskId: "task-a", instructions: "fix" });

  const beforeRows = (busDb.prepare("SELECT COUNT(*) AS count FROM session_messages").get() as { count: number }).count;

  // Missing Harness binding
  const savedBinding = coreBindings.get(childId)!;
  coreBindings.delete(childId);
  await service.tick();
  expect(service.runs()[0]!.tasks[0]!.status).toBe("failed");
  expect(service.runs()[0]!.tasks[0]!.error).toContain("会话绑定缺失");

  // awaiting_plan guard
  coreBindings.set(childId, savedBinding);
  threads.get(childId)!.status = "awaiting_plan";
  await service.tool("main", "multi_agents_retry", { taskId: "task-a", instructions: "fix again" });
  await service.tick();
  expect(service.runs()[0]!.tasks[0]!.status).toBe("failed");
  expect(service.runs()[0]!.tasks[0]!.error).toContain("待批准计划");

  // Busy guard
  threads.get(childId)!.status = "idle";
  busyThreads.add(childId);
  await service.tool("main", "multi_agents_retry", { taskId: "task-a", instructions: "fix third" });
  await service.tick();
  expect(service.runs()[0]!.tasks[0]!.status).toBe("failed");
  expect(service.runs()[0]!.tasks[0]!.error).toContain("仍在运行");

  const retryRows = (
    busDb
      .prepare(
        "SELECT COUNT(*) AS count FROM session_messages WHERE meta_kind = 'multi_agents.retry' OR to_thread_id = ?",
      )
      .get(childId) as { count: number }
  ).count;
  expect(retryRows).toBe(0);
  const summaryRows = (
    busDb
      .prepare(
        "SELECT COUNT(*) AS count FROM session_messages WHERE meta_kind = 'multi_agents.summary' AND to_thread_id = 'main'",
      )
      .get() as { count: number }
  ).count;
  expect(summaryRows).toBe(beforeRows + 3);
  expect(v2Sends.filter((row) => row.conversationId === childId)).toHaveLength(0);
});

test("transient summary failure records failed bus row and retries cleanly; cancelNotifications matches both principals", async () => {
  const {
    busDb,
    service,
    v2,
    queuedFollowUps,
    finishTask,
    setSummaryDeliveryFails,
    setSummaryDeliveryState,
  } = await setupHarness();

  await service.tool("main", "multi_agents_submit_tasks", { tasks: [makeTask("task-a")] });
  await service.tick();
  await finishTask("task-a");

  setSummaryDeliveryFails(true);
  await service.tick();
  expect(service.runs()[0]!.pendingNotification).toBeDefined();
  const failedSummary = busDb
    .prepare("SELECT * FROM session_messages WHERE meta_kind = 'multi_agents.summary' ORDER BY created_at_ms DESC LIMIT 1")
    .get() as Record<string, unknown>;
  expect(failedSummary.status).toBe("failed");

  setSummaryDeliveryFails(false);
  setSummaryDeliveryState("queued");
  await service.tick();
  expect(service.runs()[0]!.pendingNotification).toBeUndefined();

  // Add a legacy eco-multi-agents queued message and an unrelated run message.
  const legacyAccepted = v2.sendMessage({
    principalId: "eco-multi-agents",
    conversationId: "main",
    clientCommandId: "run-1:resume:99",
    text: "legacy resume",
    origin: {
      kind: "session_message",
      busMessageId: "smsg_legacy",
      fromConversationId: "eco-multi-agents",
      fromTitle: "Multi-Agents",
      delivery: "queue",
      metaKind: "multi_agents.summary",
    },
  });
  const otherRunAccepted = v2.sendMessage({
    principalId: "eco-session-bus",
    conversationId: "main",
    clientCommandId: "run-10:results:1",
    text: "other run",
    origin: {
      kind: "session_message",
      busMessageId: "smsg_other",
      fromConversationId: "eco-multi-agents",
      fromTitle: "Multi-Agents",
      delivery: "queue",
      metaKind: "multi_agents.summary",
    },
  });
  const mainQueue = queuedFollowUps.get("main")!;
  mainQueue.push(
    { id: "fu_legacy", conversationMessageId: legacyAccepted.messageId, status: "queued" },
    { id: "fu_other", conversationMessageId: otherRunAccepted.messageId, status: "queued" },
  );

  await service.tool("main", "multi_agents_stop", { runId: "run-1" });
  expect(mainQueue.find((row) => row.id === "fu_legacy")?.status).toBe("cancelled");
  expect(mainQueue.find((row) => row.id !== "fu_legacy" && row.id !== "fu_other")?.status).toBe("cancelled");
  expect(mainQueue.find((row) => row.id === "fu_other")?.status).toBe("queued");
});
