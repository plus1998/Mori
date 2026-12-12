import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import type { ConversationStore } from "../src/main/conversation-store";
import { ConversationV2RuntimeWriter } from "../src/main/conversation-v2-runtime-writer";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { createThreadRunEventLivePersister } from "../src/main/thread-run-event-live-persist";
import { ThreadLiveRequestRegistry } from "../src/main/thread-live-request-registry";
import type { ThreadRunEventInput } from "../src/shared/thread-run-events";

function createPersisterHarness(exists = true) {
  const appended: unknown[] = [];
  const existenceQueries: string[] = [];
  const steps: string[] = [];
  const projectionUpdates: Array<{ threadId: string; options?: { streaming?: boolean } }> = [];
  const store = {
    hasThread: (threadId: string) => {
      existenceQueries.push(threadId);
      return exists;
    },
    appendConversationRuntimeEvent: (event: unknown) => {
      steps.push("persisted");
      appended.push(event);
      return event;
    },
  } as unknown as ConversationStore;

  const persister = createThreadRunEventLivePersister({
    store,
    lifecycle: {} as never,
    metricsRegistry: {} as never,
    liveRequestRegistry: new ThreadLiveRequestRegistry(),
    resolveCurrentRunAttemptId: () => "att_1",
    resolveAgentIdByParentToolUseId: () => undefined,
    emitRequestTerminalEvent: () => {},
    onProjectionUpdated: (threadId, options) => {
      steps.push("notified");
      projectionUpdates.push({ threadId, ...(options ? { options } : {}) });
    },
  });

  return { persister, appended, projectionUpdates, existenceQueries, steps };
}

test("stream deltas persist synchronously before notifying projections", () => {
  const { persister, appended, existenceQueries, steps } = createPersisterHarness();
  for (const message of ["first", "second"]) {
    persister.persistFromLiveEvent({
      threadId: "thr_1", type: "message.delta", displayMessage: message, role: "assistant", stream: true,
    });
  }
  expect(existenceQueries).toEqual(["thr_1", "thr_1"]);
  expect(appended).toHaveLength(2);
  expect(steps).toEqual(["persisted", "notified", "persisted", "notified"]);
});

test("metrics-only updates do not query the database", () => {
  const { persister, existenceQueries } = createPersisterHarness();
  persister.persistFromLiveEvent({
    threadId: "thr_1", type: "thread.usage_updated", displayMessage: "Usage", role: "system", stream: false,
  });
  expect(existenceQueries).toEqual([]);
});

test("missing threads do not persist or notify", () => {
  const { persister, appended, projectionUpdates, existenceQueries } = createPersisterHarness(false);
  persister.persistFromLiveEvent({
    threadId: "deleted", type: "thread.completed", displayMessage: "Done", role: "system", stream: false,
  });
  expect(existenceQueries).toEqual(["deleted"]);
  expect(appended).toEqual([]);
  expect(projectionUpdates).toEqual([]);
});

test("shadow request starts need no thread query", () => {
  const { persister, existenceQueries } = createPersisterHarness();
  persister.persistFromLiveEvent({
    threadId: "thr_1", type: "request.started", displayMessage: "Start", role: "system", stream: false,
  });
  expect(existenceQueries).toEqual([]);
});

test("persistFromLiveEvent still schedules projection for omitted thread.completed", () => {
  const { persister, appended, projectionUpdates } = createPersisterHarness();

  persister.persistFromLiveEvent({
    threadId: "thr_1",
    type: "thread.completed",
    displayMessage: "状态已更新",
    role: "system",
    stream: false,
  });

  expect(appended).toEqual([]);
  expect(projectionUpdates).toEqual([{ threadId: "thr_1", options: { streaming: false } }]);
});

test("persistFromLiveEvent still schedules projection for omitted thread.started", () => {
  const { persister, appended, projectionUpdates } = createPersisterHarness();

  persister.persistFromLiveEvent({
    threadId: "thr_1",
    type: "thread.started",
    displayMessage: "状态已更新",
    role: "system",
    stream: false,
  });

  expect(appended).toEqual([]);
  expect(projectionUpdates).toEqual([{ threadId: "thr_1", options: { streaming: false } }]);
});

test("cross-run terminal events for still-running background tools bind back to their original run", () => {
  const db = new DatabaseSync(":memory:");
  const v2 = new ConversationV2Store(db);
  v2.initialize();
  v2.ensureConversation("thr_1");
  const writer = new ConversationV2RuntimeWriter(db, v2);
  const liveRequestRegistry = new ThreadLiveRequestRegistry();
  let currentRun: string | undefined = "run_1";
  const persistedEvents: ThreadRunEventInput[] = [];

  const startRun = (runId: string) =>
    v2.append({
      conversationId: "thr_1",
      eventId: `start_${runId}`,
      runId,
      turnId: runId,
      type: "run.started",
      occurredAt: "2026-12-10T08:26:57Z",
      payload: { status: "running" },
    });

  const store = {
    hasThread: (threadId: string) => threadId === "thr_1",
    appendConversationRuntimeEvent: (event: ThreadRunEventInput) => {
      persistedEvents.push(event);
      return writer.append(event).event;
    },
  } as unknown as ConversationStore;

  const persister = createThreadRunEventLivePersister({
    store,
    lifecycle: {} as never,
    metricsRegistry: {} as never,
    liveRequestRegistry,
    resolveCurrentRunAttemptId: () => currentRun,
    resolvePersistedToolOwner: (threadId, toolUseId) => v2.findTool(threadId, toolUseId),
    resolveAgentIdByParentToolUseId: () => undefined,
    emitRequestTerminalEvent: () => {},
    onProjectionUpdated: () => {},
  });

  try {
    startRun("run_1");
    persister.persistFromLiveEvent({
      threadId: "thr_1",
      type: "tool.started",
      displayMessage: "Tool: Bash · start electron preview",
      role: "tool",
      stream: false,
      observedAt: "2026-12-10T08:27:12Z",
      extras: {
        tool: {
          name: "Bash",
          toolUseId: "call_11762504748824481417",
          status: "started",
          input: { command: "electron ." },
        },
      },
    });
    persister.persistFromLiveEvent({
      threadId: "thr_1",
      type: "tool.started",
      displayMessage: "Tool: Bash · start vite",
      role: "tool",
      stream: false,
      observedAt: "2026-12-10T08:26:57Z",
      extras: {
        tool: {
          name: "Bash",
          toolUseId: "call_5363270497435233726",
          status: "started",
          input: { command: "vite" },
        },
      },
    });
    v2.append({
      conversationId: "thr_1",
      eventId: "complete_run_1",
      runId: "run_1",
      type: "run.completed",
      occurredAt: "2026-12-10T08:31:18Z",
      payload: { status: "completed" },
    });

    startRun("run_2");
    currentRun = "run_2";
    liveRequestRegistry.beginRequest("thr_1", { role: "main" });

    persister.persistFromLiveEvent({
      threadId: "thr_1",
      type: "tool.completed",
      displayMessage: "Tool: Bash · start electron preview",
      role: "tool",
      stream: false,
      observedAt: "2026-12-10T08:35:21Z",
      extras: {
        tool: {
          name: "Bash",
          toolUseId: "call_11762504748824481417",
          status: "completed",
          outputPreview: "Command exited with code 0.",
        },
      },
    });
    persister.persistFromLiveEvent({
      threadId: "thr_1",
      type: "tool.failed",
      displayMessage: "Tool: Bash · start vite",
      role: "tool",
      stream: false,
      observedAt: "2026-12-10T08:36:14Z",
      extras: {
        tool: {
          name: "Bash",
          toolUseId: "call_5363270497435233726",
          status: "failed",
          outputPreview: "Tool execution was canceled",
        },
      },
    });

    expect(persistedEvents.at(-2)).toMatchObject({
      runAttemptId: "run_1",
      eventType: "tool.completed",
    });
    expect(persistedEvents.at(-2)?.requestId).toBeUndefined();
    expect(persistedEvents.at(-1)).toMatchObject({
      runAttemptId: "run_1",
      eventType: "tool.failed",
    });
    expect(persistedEvents.at(-1)?.requestId).toBeUndefined();

    expect(v2.findTool("thr_1", "call_11762504748824481417")).toMatchObject({
      runId: "run_1",
      status: "completed",
    });
    expect(v2.findTool("thr_1", "call_5363270497435233726")).toMatchObject({
      runId: "run_1",
      status: "failed",
    });
    expect(v2.getRun("thr_1", "run_1")?.status).toBe("completed");
    expect(v2.getRun("thr_1", "run_2")?.status).toBe("running");

    // Reusing an already-terminal or existing tool ID for a new tool.started or
    // another terminal update in run_2 must still fail loudly at V2.
    expect(() =>
      persister.persistFromLiveEvent({
        threadId: "thr_1",
        type: "tool.started",
        displayMessage: "Tool: Bash · duplicate id",
        role: "tool",
        stream: false,
        observedAt: "2026-12-10T08:36:20Z",
        extras: {
          tool: {
            name: "Bash",
            toolUseId: "call_11762504748824481417",
            status: "started",
          },
        },
      }),
    ).toThrow(/belongs to another run/);
    expect(() =>
      persister.persistFromLiveEvent({
        threadId: "thr_1",
        type: "tool.failed",
        displayMessage: "Tool: Bash · conflicting late terminal",
        role: "tool",
        stream: false,
        observedAt: "2026-12-10T08:36:21Z",
        extras: {
          tool: {
            name: "Bash",
            toolUseId: "call_11762504748824481417",
            status: "failed",
          },
        },
      }),
    ).toThrow(/belongs to another run/);

    v2.rebuildReadModels("thr_1");
    expect(v2.validateIntegrity("thr_1").headSeq).toBe(v2.head("thr_1").lastSeq);
  } finally {
    db.close();
  }
});
