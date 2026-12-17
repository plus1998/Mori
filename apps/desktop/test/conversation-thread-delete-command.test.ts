import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createThreadDeleteCommandCoordinator } from "../src/main/conversation-thread-delete-command";
import { ConversationStore, createConversationStore } from "../src/main/conversation-store";
import type { ThreadSummary } from "../src/shared/ipc";
import { CodexLoginLifecycleStore } from "../src/main/codex-login-lifecycle-store";
import { DatabaseSync } from "node:sqlite";

test("thread delete coalesces one accepted command and resumes it after status drift", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-thread-delete-coordinator-"));
  const store = await createConversationStore(path.join(dir, "eco.sqlite"));
  const thread: ThreadSummary = {
    id: "thread-delete-coordinator",
    title: "Delete",
    prompt: "hello",
    workspacePath: "/tmp/project",
    status: "idle",
    message: "",
    createdAt: "2026-09-17T00:00:00.000Z",
    updatedAt: "2026-09-17T00:00:00.000Z",
  };
  store.saveThread(thread);
  store.conversationV2().ensureConversation(thread.id);
  const command = {
    principalId: "principal",
    threadId: thread.id,
    clientCommandId: "delete-command",
    expectedHistoryRevision: 0,
  };
  store.acceptThreadDeleteCommand(command);
  store.saveThread({ ...thread, status: "running" });

  let releaseCleanup!: () => void;
  const cleanupGate = new Promise<void>((resolve) => {
    releaseCleanup = resolve;
  });
  let cleanupCalls = 0;
  let deletedCallbacks = 0;
  const execute = createThreadDeleteCommandCoordinator({
    conversationStore: store,
    cleanupExternalState: async () => {
      cleanupCalls += 1;
      await cleanupGate;
    },
    onDeleted: () => {
      deletedCallbacks += 1;
    },
  });

  const first = execute(command);
  const second = execute(command);
  expect(cleanupCalls).toBe(1);
  releaseCleanup();
  expect(await first).toEqual({ ok: true, alreadyDeleted: false });
  expect(await second).toEqual({ ok: true, alreadyDeleted: false });
  expect(deletedCallbacks).toBe(1);
  expect(await execute(command)).toEqual({ ok: true, alreadyDeleted: true });
});

test("the Codex permanent cleanup tombstone cannot get ahead of conversation deletion or be lost after it", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-roster-delete-tombstone-"));
  const dbFile = path.join(dir, "eco.sqlite");
  const db = new DatabaseSync(dbFile);
  try {
    const store = new ConversationStore(db, { freshStorageMode: "v2_only", requiredStorageMode: "v2_only" });
    store.initialize();
    const roles = new CodexLoginLifecycleStore(db); roles.initialize();
    const thread: ThreadSummary = {
      id: "mori-codex-cleanup", title: "Synthetic", prompt: "", workspacePath: "/fixture/project",
      status: "idle", message: "", coreKind: "codex",
      createdAt: "2026-12-17T00:00:00.000Z", updatedAt: "2026-12-17T00:00:00.000Z",
    };
    store.saveThread(thread, (tx) => new CodexLoginLifecycleStore(tx).registerRosterScope(thread.id, thread.workspacePath, true));
    store.conversationV2().ensureConversation(thread.id);
    let injectFailure = true;
    const execute = createThreadDeleteCommandCoordinator({
      conversationStore: store,
      cleanupExternalState: async (id) => roles.beginCleanup(id, thread.workspacePath),
      onPermanentInTransaction: (tx, id) => {
        new CodexLoginLifecycleStore(tx).markPermanent(id);
        if (injectFailure) throw new Error("crash in the tombstone transaction");
      },
      // There is intentionally no post-commit callback marking it permanent.
    });
    const command = { principalId: "fixture", clientCommandId: "delete", threadId: thread.id, expectedHistoryRevision: 0 };
    await expect(execute(command)).rejects.toThrow("crash in the tombstone transaction");
    expect(store.getThread(thread.id)).toBeDefined();
    expect(roles.cleanupReceipts()[0]).toMatchObject({ permanent: 0, verified_closed: 0 });
    expect(roles.markTrackedCleanupReady(thread.id)).toBe(false);
    injectFailure = false;
    await expect(execute(command)).resolves.toEqual({ ok: true, alreadyDeleted: false });
    expect(store.getThread(thread.id)).toBeUndefined();
    expect(roles.hasCompletedDeleteCommand(thread.id)).toBe(true);
    expect(roles.cleanupReceipts()[0]).toMatchObject({ permanent: 1 });
    await expect(execute(command)).resolves.toEqual({ ok: true, alreadyDeleted: true });
  } finally { db.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
