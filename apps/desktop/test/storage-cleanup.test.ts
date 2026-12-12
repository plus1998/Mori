import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeClaudeProjectDirName } from "../src/main/claude-session-paths";
import { createConversationStore } from "../src/main/conversation-store";
import { clearCodexHomeCaches, clearLogs, isStorageCleanupAction, runStorageCleanup } from "../src/main/storage-cleanup";
import { createStorageCleanupService } from "../src/main/storage-cleanup-service";
import { isStorageCleanupRequest, type ThreadSummary } from "../src/shared/ipc";
import type { StorageCleanupProgress } from "../src/shared/storage-usage";
import { removeTempDirectory } from "./helpers/temp-directory";

/** 跨平台的工作区 fixture：POSIX 上是 `/Users/me/repo`，Windows 上是 `<当前盘>:/Users/me/repo`。 */
const WORKSPACE_ROOT = path.resolve(path.parse(process.cwd()).root, "Users", "me", "repo");

const sqliteAvailable = await (async () => {
  try {
    await import("node:sqlite");
    return true;
  } catch {
    return false;
  }
})();

let tempDir = "";

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-storage-cleanup-"));
});

afterEach(async () => {
  await removeTempDirectory(tempDir);
});

test("clearLogs deletes only upstream-*.log and not other files", async () => {
  const logsDir = path.join(tempDir, "logs");
  await fs.mkdir(logsDir, { recursive: true });
  await fs.writeFile(path.join(logsDir, "upstream-2026-01-01.log"), "log-one");
  await fs.writeFile(path.join(logsDir, "upstream-2026-01-02.log"), "log-two");
  await fs.writeFile(path.join(logsDir, "readme.txt"), "keep-me");

  const result = await clearLogs(logsDir);
  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(2);
  expect(result.freedBytes).toBe("log-one".length + "log-two".length);
  expect(await fs.readdir(logsDir)).toEqual(["readme.txt"]);
});

test("clearLogs respects olderThanDays using mtime", async () => {
  const logsDir = path.join(tempDir, "logs-age");
  await fs.mkdir(logsDir, { recursive: true });
  const oldPath = path.join(logsDir, "upstream-2020-01-01.log");
  const newPath = path.join(logsDir, "upstream-2026-08-01.log");
  await fs.writeFile(oldPath, "old");
  await fs.writeFile(newPath, "new");
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  await fs.utimes(oldPath, tenDaysAgo, tenDaysAgo);

  const result = await clearLogs(logsDir, 3);
  expect(result.deletedCount).toBe(1);
  expect(await fs.readdir(logsDir)).toEqual(["upstream-2026-08-01.log"]);
});

test("clearCodexHomeCaches only removes whitelisted dirs", async () => {
  const codexHome = path.join(tempDir, "codex");
  await fs.mkdir(path.join(codexHome, "eco-pending-spawns"), { recursive: true });
  await fs.mkdir(path.join(codexHome, "agents"), { recursive: true });
  await fs.writeFile(path.join(codexHome, "config.toml"), "keep");
  await fs.writeFile(path.join(codexHome, "eco-pending-spawns", "x.json"), "{}");
  await fs.writeFile(path.join(codexHome, "agents", "a.md"), "agent");

  const result = await clearCodexHomeCaches(codexHome);
  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(1);
  expect(await fs.readdir(codexHome)).toEqual(expect.arrayContaining(["agents", "config.toml"]));
  await expect(fs.access(path.join(codexHome, "eco-pending-spawns"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});

test("clearClaudeSessions orphansOnly removes Eco worktree projects only", async () => {
  const projectsDir = path.join(tempDir, "claude-projects");
  const historyDir = path.join(tempDir, "claude-history");
  // Claude 的 project 目录名由工作区绝对路径编码而来，所以 fixture 用同一个编码函数生成：
  // POSIX 与 Windows 上都指向同一个"还活着的 worktree"。
  const liveWorktree = path.join(WORKSPACE_ROOT, ".eco", "worktrees", "thr-live");
  const ecoOrphan = encodeClaudeProjectDirName(path.join(WORKSPACE_ROOT, ".eco", "worktrees", "thr-gone"));
  const ecoActive = encodeClaudeProjectDirName(liveWorktree);
  const cliProject = encodeClaudeProjectDirName(path.join(WORKSPACE_ROOT, "other"));
  for (const name of [ecoOrphan, ecoActive, cliProject]) {
    await fs.mkdir(path.join(projectsDir, name), { recursive: true });
    await fs.writeFile(path.join(projectsDir, name, "sess.jsonl"), "data");
  }
  await fs.mkdir(historyDir, { recursive: true });
  await fs.writeFile(path.join(historyDir, "keep"), "history");

  const store = {
    listThreads: () => [
      {
        id: "t1",
        workspacePath: liveWorktree,
        status: "idle" as const,
      },
    ],
    getSdkSession: () => ({
      sessionId: "live-session",
      cwd: liveWorktree,
    }),
  };

  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: store as never,
      deleteThreadWithExternalState: async () => {},
      claudeProjectsDir: projectsDir,
      claudeFileHistoryDir: historyDir,
    },
    { action: "clearClaudeSessions", options: { orphansOnly: true } },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(1);
  const remaining = (await fs.readdir(projectsDir)).sort();
  expect(remaining).toEqual([cliProject, ecoActive].sort());
  // File history untouched on orphan pass
  expect(await fs.readFile(path.join(historyDir, "keep"), "utf8")).toBe("history");
});

test.skipIf(!sqliteAvailable)("clearAllConversations skips running threads", async () => {
  const userDataDir = path.join(tempDir, "userdata-clear");
  const store = await createConversationStore(path.join(userDataDir, "eco-coding.sqlite"));

  const idle: ThreadSummary = {
    id: "idle-thread-id-0001",
    title: "Idle",
    prompt: "p",
    workspacePath: "/tmp",
    status: "idle",
    message: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const running: ThreadSummary = {
    id: "running-thread-id-01",
    title: "Run",
    prompt: "p",
    workspacePath: "/tmp",
    status: "running",
    message: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  store.saveThread(idle);
  store.saveThread(running);

  const deleted: string[] = [];
  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "eco-coding.sqlite"),
      conversationStore: store,
      deleteThreadWithExternalState: async (threadId) => {
        deleted.push(threadId);
        store.deleteThread(threadId);
      },
    },
    { action: "clearAllConversations" },
  );

  expect(deleted).toEqual(["idle-thread-id-0001"]);
  expect(result.skippedThreadIds).toEqual(["running-thread-id-01"]);
  expect(result.ok).toBe(false);
  expect(store.listThreads().map((thread) => thread.id)).toEqual(["running-thread-id-01"]);
});

test("clearOldConversations deletes by updatedAt and skips busy", async () => {
  const userDataDir = path.join(tempDir, "userdata-old");
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  const oneDayAgo = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();
  const threads = [
    {
      id: "old-idle-thread-00001",
      status: "idle" as const,
      updatedAt: tenDaysAgo,
    },
    {
      id: "recent-idle-thread-01",
      status: "idle" as const,
      updatedAt: oneDayAgo,
    },
    {
      id: "old-running-thread-01",
      status: "running" as const,
      updatedAt: tenDaysAgo,
    },
  ];

  const deleted: string[] = [];
  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "eco-coding.sqlite"),
      conversationStore: {
        listThreads: () => threads,
        listCleanupThreads: () => threads.map((thread) => ({ ...thread })),
        getThread: (id: string) => threads.find((thread) => thread.id === id),
      } as never,
      deleteThreadWithExternalState: async (threadId) => {
        deleted.push(threadId);
        const index = threads.findIndex((thread) => thread.id === threadId);
        if (index >= 0) {
          threads.splice(index, 1);
        }
      },
    },
    {
      action: "clearOldConversations",
      options: { olderThanValue: 7, olderThanUnit: "days" },
    },
  );

  expect(deleted).toEqual(["old-idle-thread-00001"]);
  expect(result.deletedCount).toBe(1);
  expect(result.skippedThreadIds).toEqual(["old-running-thread-01"]);
  expect(result.ok).toBe(false);
  expect(threads.map((thread) => thread.id).sort()).toEqual([
    "old-running-thread-01",
    "recent-idle-thread-01",
  ]);
});

test("clearOldConversations rejects missing retention options", async () => {
  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: { listThreads: () => [] } as never,
      deleteThreadWithExternalState: async () => {},
    },
    { action: "clearOldConversations" },
  );
  expect(result.ok).toBe(false);
  expect(result.errors?.[0]).toMatch(/olderThanValue/i);
});

test.skipIf(!sqliteAvailable)("vacuumDatabase reclaims space and preserves running threads", async () => {
  const userDataDir = path.join(tempDir, "userdata-vac");
  const databasePath = path.join(userDataDir, "eco-coding.sqlite");
  const store = await createConversationStore(databasePath);
  const thread: ThreadSummary = {
    id: "thr_vacuum_running",
    title: "Running",
    prompt: "test",
    workspacePath: WORKSPACE_ROOT,
    status: "running",
    message: "working",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  store.saveThread(thread);
  const beforeThread = store.getThread(thread.id)!;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(databasePath);
  db.exec("CREATE TABLE vacuum_fixture (data BLOB); INSERT INTO vacuum_fixture VALUES (zeroblob(1048576)); DELETE FROM vacuum_fixture; PRAGMA wal_checkpoint(TRUNCATE);");
  db.close();
  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath,
      conversationStore: store,
      deleteThreadWithExternalState: async () => {},
    },
    { action: "vacuumDatabase" },
  );
  expect(result.ok).toBe(true);
  expect(result.freedBytes).toBeGreaterThan(0);
  expect(store.getThread(thread.id)).toEqual(beforeThread);
  store.saveThread({ ...beforeThread, message: "still working" });
  expect(store.getThread(thread.id)?.message).toBe("still working");
});

test("clearPiAgent orphansOnly removes thread dirs absent from conversation list", async () => {
  const userDataDir = path.join(tempDir, "userdata-pi");
  const piAgentDir = path.join(userDataDir, "pi-agent");
  await fs.mkdir(path.join(piAgentDir, "thr_keep", "sessions"), { recursive: true });
  await fs.mkdir(path.join(piAgentDir, "thr_orphan", "sessions"), { recursive: true });
  await fs.writeFile(path.join(piAgentDir, "thr_keep", "sessions", "a.jsonl"), "keep");
  await fs.writeFile(path.join(piAgentDir, "thr_orphan", "sessions", "b.jsonl"), "gone");

  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "eco-coding.sqlite"),
      conversationStore: {
        listThreads: () => [{ id: "thr_keep", status: "idle" as const, coreKind: "pi" as const }],
      } as never,
      deleteThreadWithExternalState: async () => {},
      piAgentDir,
    },
    { action: "clearPiAgent", options: { orphansOnly: true } },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(1);
  expect(await fs.readdir(piAgentDir)).toEqual(["thr_keep"]);
});

test("clearPiAgent full wipe deletes Eco PI threads and leftover agent dirs", async () => {
  const userDataDir = path.join(tempDir, "userdata-pi-full");
  const piAgentDir = path.join(userDataDir, "pi-agent");
  await fs.mkdir(path.join(piAgentDir, "thr_pi_idle", "sessions"), { recursive: true });
  await fs.mkdir(path.join(piAgentDir, "thr_pi_run", "sessions"), { recursive: true });
  await fs.mkdir(path.join(piAgentDir, "thr_orphan", "sessions"), { recursive: true });
  await fs.writeFile(path.join(piAgentDir, "thr_pi_idle", "sessions", "a.jsonl"), "idle");
  await fs.writeFile(path.join(piAgentDir, "thr_pi_run", "sessions", "b.jsonl"), "run");
  await fs.writeFile(path.join(piAgentDir, "thr_orphan", "sessions", "c.jsonl"), "orphan");

  const deleted: string[] = [];
  const threads = [
    { id: "thr_pi_idle", status: "idle" as const, coreKind: "pi" as const },
    { id: "thr_pi_run", status: "running" as const, coreKind: "pi" as const },
    { id: "thr_claude", status: "idle" as const, coreKind: "claude" as const },
  ];

  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "x.sqlite"),
      conversationStore: {
        listThreads: () => threads,
        listCleanupThreads: () => threads.map((thread) => ({ ...thread })),
        getThread: (id: string) => threads.find((thread) => thread.id === id),
      } as never,
      deleteThreadWithExternalState: async (threadId) => {
        deleted.push(threadId);
        const index = threads.findIndex((thread) => thread.id === threadId);
        if (index >= 0) {
          threads.splice(index, 1);
        }
        await fs.rm(path.join(piAgentDir, threadId), { recursive: true, force: true });
      },
      piAgentDir,
    },
    { action: "clearPiAgent" },
  );

  expect(deleted).toEqual(["thr_pi_idle"]);
  expect(result.skippedThreadIds).toEqual(["thr_pi_run"]);
  expect(result.ok).toBe(false);
  expect(await fs.readdir(piAgentDir)).toEqual(["thr_pi_run"]);
  expect(threads.map((thread) => thread.id).sort()).toEqual(["thr_claude", "thr_pi_run"]);
});

test("clearPiAgent full wipe with no running PI threads removes all agent dirs", async () => {
  const userDataDir = path.join(tempDir, "userdata-pi-full-ok");
  const piAgentDir = path.join(userDataDir, "pi-agent");
  await fs.mkdir(path.join(piAgentDir, "thr_pi", "sessions"), { recursive: true });
  await fs.writeFile(path.join(piAgentDir, "thr_pi", "sessions", "a.jsonl"), "x");

  const deleted: string[] = [];
  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "x.sqlite"),
      conversationStore: {
        listThreads: () => [],
        listCleanupThreads: () =>
          deleted.length ? [] : [{ id: "thr_pi", status: "idle" as const, coreKind: "pi" as const }],
        getThread: () => ({ id: "thr_pi", status: "idle", coreKind: "pi" }),
      } as never,
      deleteThreadWithExternalState: async (threadId) => {
        deleted.push(threadId);
        await fs.rm(path.join(piAgentDir, threadId), { recursive: true, force: true });
      },
      piAgentDir,
    },
    { action: "clearPiAgent" },
  );

  expect(result.ok).toBe(true);
  expect(deleted).toEqual(["thr_pi"]);
  expect(
    await fs.readdir(piAgentDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    }),
  ).toEqual([]);
});

function batchFixture(threads: Array<{ id: string; status: string; updatedAt: string; coreKind?: string }>) {
  return {
    userDataDir: tempDir,
    databasePath: path.join(tempDir, "batch.sqlite"),
    conversationStore: {
      listCleanupThreads: () => threads.map((thread) => ({ ...thread })),
      getThread: (id: string) => threads.find((thread) => thread.id === id),
    } as never,
    deleteThreadWithExternalState: async (id: string) => {
      const index = threads.findIndex((thread) => thread.id === id);
      if (index >= 0) threads.splice(index, 1);
    },
  };
}

test("conversation cleanup gives timers a turn between deletions and reports incremental progress", async () => {
  const threads = Array.from({ length: 5 }, (_, i) => ({
    id: `batch-${i}`,
    status: "idle",
    updatedAt: "2020-01-01",
  }));
  const deps = batchFixture(threads);
  const progress: StorageCleanupProgress["processedCount"][] = [];
  let heartbeat = 0;
  const beatsAtDeletion: number[] = [];
  const timer = setInterval(() => heartbeat++, 1);
  const deleteThread = deps.deleteThreadWithExternalState;
  try {
    await runStorageCleanup(
      {
        ...deps,
        onProgress: (next) => progress.push(next.processedCount),
        deleteThreadWithExternalState: async (id) => {
          beatsAtDeletion.push(heartbeat);
          await deleteThread(id);
        },
      },
      { action: "clearAllConversations" },
    );
  } finally {
    clearInterval(timer);
  }
  expect(progress).toEqual([0, 1, 2, 3, 4, 5]);
  expect(beatsAtDeletion).toHaveLength(5);
  let previousBeat = 0;
  for (const beat of beatsAtDeletion) {
    expect(beat).toBeGreaterThan(previousBeat);
    previousBeat = beat;
  }
});

test("cleanup rechecks candidates, skips changed/busy conversations and excludes new arrivals", async () => {
  const threads = ["first", "became-running", "became-queued", "updated", "removed"].map((id) => ({
    id,
    status: "idle",
    updatedAt: "2020-01-01",
  }));
  const deps = batchFixture(threads);
  const deleteThread = deps.deleteThreadWithExternalState;
  const result = await runStorageCleanup(
    {
      ...deps,
      deleteThreadWithExternalState: async (id) => {
        await deleteThread(id);
        for (const thread of threads) {
          if (thread.id === "became-running") thread.status = "running";
          if (thread.id === "became-queued") thread.status = "queued";
          if (thread.id === "updated") thread.updatedAt = new Date().toISOString();
        }
        threads.pop();
        threads.push({ id: "new", status: "idle", updatedAt: "2020-01-01" });
      },
    },
    { action: "clearAllConversations" },
  );
  expect(result.deletedCount).toBe(1);
  expect(result.skippedThreadIds).toEqual(["became-running", "became-queued", "updated", "removed"]);
  expect(threads.map((thread) => thread.id)).toContain("new");
});

test("cleanup service rejects concurrent work, retains progress and reports partial failures", async () => {
  const threads = ["fail", "ok"].map((id) => ({ id, status: "idle", updatedAt: "2020-01-01" }));
  const deps = batchFixture(threads);
  const updates: StorageCleanupProgress[] = [];
  const service = createStorageCleanupService((next) => updates.push(next));
  const deleteThread = deps.deleteThreadWithExternalState;
  const task = service.run(
    {
      ...deps,
      deleteThreadWithExternalState: async (id) => {
        if (id === "fail") throw new Error("cannot delete");
        expect(service.getProgress()?.processedCount).toBe(1);
        await deleteThread(id);
      },
    },
    { action: "clearAllConversations" },
  );
  expect(service.getProgress()?.status).toBe("running");
  await expect(service.run(deps, { action: "clearAllConversations" })).rejects.toThrow(/already running/);
  const result = await task;
  expect(result.ok).toBe(false);
  expect(result.deletedCount).toBe(1);
  expect(result.errors).toEqual(["fail: cannot delete"]);
  expect(service.getProgress()).toMatchObject({
    status: "completed",
    processedCount: 2,
    deletedCount: 1,
    failedCount: 1,
    result,
  });
  expect(updates.map((next) => next.status)).toEqual([
    "running",
    "running",
    "running",
    "running",
    "completed",
  ]);
  // A new operation is allowed once the previous one has completed.
  expect((await service.run(deps, { action: "clearAllConversations" })).ok).toBe(true);
});

test("PI cleanup preserves files of failed deletions and newly created conversations", async () => {
  const piAgentDir = path.join(tempDir, "pi-agent-preserved");
  for (const id of ["failed", "ok", "orphan"]) {
    await fs.mkdir(path.join(piAgentDir, id), { recursive: true });
    await fs.writeFile(path.join(piAgentDir, id, "session.jsonl"), "history");
  }
  const threads = ["failed", "ok"].map((id) => ({
    id,
    status: "idle",
    updatedAt: "2020-01-01",
    coreKind: "pi",
  }));
  const deps = batchFixture(threads);
  const deleteThread = deps.deleteThreadWithExternalState;
  const result = await runStorageCleanup(
    {
      ...deps,
      piAgentDir,
      deleteThreadWithExternalState: async (id) => {
        if (id === "failed") throw new Error("keep me");
        await deleteThread(id);
        threads.push({ id: "new", status: "idle", updatedAt: "2020-01-01", coreKind: "pi" });
        await fs.mkdir(path.join(piAgentDir, "new"));
      },
    },
    { action: "clearPiAgent" },
  );
  expect(result.ok).toBe(false);
  expect(result.errors).toEqual(["failed: keep me"]);
  expect((await fs.readdir(piAgentDir)).sort()).toEqual(["failed", "new"]);
  expect(await fs.readFile(path.join(piAgentDir, "failed", "session.jsonl"), "utf8")).toBe("history");
});

test("storage cleanup validators accept Cursor and Antigravity actions", () => {
  for (const action of [
    "clearCursorSessions",
    "clearAntigravityCaches",
    "clearAntigravitySessions",
  ] as const) {
    expect(isStorageCleanupAction(action)).toBe(true);
    expect(isStorageCleanupRequest({ action })).toBe(true);
  }
  expect(isStorageCleanupRequest({ action: "clearCursorSessions", options: { orphansOnly: true } })).toBe(true);
});

test("clearCursorSessions orphansOnly removes unlinked session dirs and keeps linked/non-dir entries", async () => {
  const cursorSessionsDir = path.join(tempDir, "cursor-acp-sessions");
  await fs.mkdir(path.join(cursorSessionsDir, "sess-keep"), { recursive: true });
  await fs.mkdir(path.join(cursorSessionsDir, "sess-orphan"), { recursive: true });
  await fs.writeFile(path.join(cursorSessionsDir, "sess-keep", "meta.json"), "keep");
  await fs.writeFile(path.join(cursorSessionsDir, "sess-orphan", "meta.json"), "orphan-data");
  await fs.writeFile(path.join(cursorSessionsDir, "stray.txt"), "keep-file");

  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: {
        listThreads: () => [
          { id: "thr_cursor", status: "idle" as const, coreKind: "acp" as const, acpAgentId: "cursor" as const },
          { id: "thr_agy", status: "idle" as const, coreKind: "acp" as const, acpAgentId: "antigravity" as const },
        ],
        getThreadCoreSession: (id: string) =>
          id === "thr_cursor"
            ? { threadId: id, coreKind: "acp" as const, externalSessionId: "sess-keep", cwd: WORKSPACE_ROOT }
            : id === "thr_agy"
              ? { threadId: id, coreKind: "acp" as const, externalSessionId: "sess-orphan", cwd: WORKSPACE_ROOT }
              : undefined,
      } as never,
      deleteThreadWithExternalState: async () => {},
      cursorSessionsDir,
    },
    { action: "clearCursorSessions", options: { orphansOnly: true } },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(1);
  expect(result.freedBytes).toBe("orphan-data".length);
  expect((await fs.readdir(cursorSessionsDir)).sort()).toEqual(["sess-keep", "stray.txt"]);
});

test("clearCursorSessions full wipe deletes Cursor ACP threads only and preserves running/failed/other dirs", async () => {
  const cursorSessionsDir = path.join(tempDir, "cursor-acp-full");
  for (const dir of ["sess-idle", "sess-run", "sess-fail", "sess-orphan"]) {
    await fs.mkdir(path.join(cursorSessionsDir, dir), { recursive: true });
    await fs.writeFile(path.join(cursorSessionsDir, dir, "meta.json"), dir);
  }
  const sessionByThread = new Map<string, string>([
    ["thr_cur_idle", "sess-idle"],
    ["thr_cur_run", "sess-run"],
    ["thr_cur_fail", "sess-fail"],
    ["thr_agy_idle", "sess-agy"],
  ]);
  const threads: Array<{
    id: string;
    status: "idle" | "running";
    updatedAt: string;
    coreKind: "acp" | "claude";
    acpAgentId?: "cursor" | "antigravity";
  }> = [
    { id: "thr_cur_idle", status: "idle", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "cursor" },
    { id: "thr_cur_run", status: "running", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "cursor" },
    { id: "thr_cur_fail", status: "idle", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "cursor" },
    { id: "thr_agy_idle", status: "idle", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "antigravity" },
    { id: "thr_claude", status: "idle", updatedAt: "2026-01-01", coreKind: "claude" },
  ];
  const deleted: string[] = [];

  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: {
        listCleanupThreads: () => threads.map((thread) => ({ ...thread })),
        getThread: (id: string) => threads.find((thread) => thread.id === id),
        getThreadCoreSession: (id: string) => {
          const externalSessionId = sessionByThread.get(id);
          return externalSessionId
            ? { threadId: id, coreKind: "acp" as const, externalSessionId, cwd: WORKSPACE_ROOT }
            : undefined;
        },
      } as never,
      deleteThreadWithExternalState: async (threadId) => {
        if (threadId === "thr_cur_fail") throw new Error("delete failed");
        deleted.push(threadId);
        const index = threads.findIndex((thread) => thread.id === threadId);
        if (index >= 0) threads.splice(index, 1);
        const sessId = sessionByThread.get(threadId);
        if (sessId) await fs.rm(path.join(cursorSessionsDir, sessId), { recursive: true, force: true });
      },
      cursorSessionsDir,
    },
    { action: "clearCursorSessions" },
  );

  expect(deleted).toEqual(["thr_cur_idle"]);
  expect(result.skippedThreadIds).toEqual(["thr_cur_run"]);
  expect(result.errors).toEqual(["thr_cur_fail: delete failed"]);
  expect(result.ok).toBe(false);
  expect((await fs.readdir(cursorSessionsDir)).sort()).toEqual(["sess-fail", "sess-run"]);
  expect(threads.map((thread) => thread.id).sort()).toEqual([
    "thr_agy_idle",
    "thr_claude",
    "thr_cur_fail",
    "thr_cur_run",
  ]);
});

test("clearAntigravityCaches removes logs, caches, signed-out and deleted leftovers while preserving accounts and busy profiles", async () => {
  const accountsDir = path.join(tempDir, "antigravity-accounts");
  const idleAccount = "agy_11111111-1111-1111-1111-111111111111";
  const busyAccount = "agy_22222222-2222-2222-2222-222222222222";
  const hash64 = "a".repeat(64);

  // Idle account: mix of cleanable leftovers and protected files.
  await fs.mkdir(path.join(accountsDir, idleAccount, ".signed-out-old"), { recursive: true });
  await fs.writeFile(path.join(accountsDir, idleAccount, ".signed-out-old", "old.db"), "retired-history");
  await fs.mkdir(path.join(accountsDir, idleAccount, "mori-logs"), { recursive: true });
  await fs.writeFile(path.join(accountsDir, idleAccount, "mori-logs", "run.log"), "log-a");
  await fs.writeFile(path.join(accountsDir, idleAccount, "mori-logs", "run.log.1234"), "log-b");
  await fs.mkdir(path.join(accountsDir, idleAccount, "antigravity-cli", "brain", "sess-1"), { recursive: true });
  await fs.writeFile(path.join(accountsDir, idleAccount, "profile.json"), '{"name":"A","proxyMode":"direct"}');
  await fs.writeFile(path.join(accountsDir, idleAccount, "verified"), "gen-1");
  await fs.writeFile(path.join(accountsDir, idleAccount, "antigravity-cli", "antigravity-oauth-token"), "secret");
  await fs.writeFile(path.join(accountsDir, idleAccount, "antigravity-cli", "settings.json"), "{}");
  await fs.writeFile(path.join(accountsDir, idleAccount, "antigravity-cli", "brain", "sess-1", "t.jsonl"), "live");
  await fs.writeFile(path.join(accountsDir, idleAccount, "antigravity-cli", `mori-quota-v1-${hash64}.json`), "{}");
  await fs.writeFile(path.join(accountsDir, idleAccount, "antigravity-cli", `mori-models-v1-${hash64}.json`), "{}");

  // Busy account: must not be touched.
  await fs.mkdir(path.join(accountsDir, busyAccount, "mori-logs"), { recursive: true });
  await fs.writeFile(path.join(accountsDir, busyAccount, "mori-logs", "busy.log"), "keep-busy");

  // Top-level interrupted deletion and in-progress creation.
  await fs.mkdir(path.join(accountsDir, ".deleted-stale"), { recursive: true });
  await fs.writeFile(path.join(accountsDir, ".deleted-stale", "leftover"), "dead");
  await fs.mkdir(path.join(accountsDir, ".new-creating"), { recursive: true });
  await fs.writeFile(path.join(accountsDir, ".new-creating", "profile.json"), "creating");

  const clearedCacheAccounts: string[] = [];
  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: {} as never,
      deleteThreadWithExternalState: async () => {},
      antigravityAccountsDir: accountsDir,
      isAntigravityAccountBusy: (id) => id === busyAccount,
      hasActiveAntigravityAccountMutations: () => false,
      onAntigravityAccountCachesCleared: (id) => clearedCacheAccounts.push(id),
    },
    { action: "clearAntigravityCaches" },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(6); // .deleted-stale, .signed-out-old, 2 logs, 2 cache jsons
  expect(result.freedBytes).toBeGreaterThan(0);
  expect(clearedCacheAccounts).toEqual([idleAccount]);

  expect((await fs.readdir(accountsDir)).sort()).toEqual([".new-creating", idleAccount, busyAccount].sort());
  expect((await fs.readdir(path.join(accountsDir, idleAccount))).sort()).toEqual([
    "antigravity-cli",
    "mori-logs",
    "profile.json",
    "verified",
  ]);
  expect(await fs.readdir(path.join(accountsDir, idleAccount, "mori-logs"))).toEqual([]);
  expect((await fs.readdir(path.join(accountsDir, idleAccount, "antigravity-cli"))).sort()).toEqual([
    "antigravity-oauth-token",
    "brain",
    "settings.json",
  ]);
  expect(await fs.readdir(path.join(accountsDir, busyAccount, "mori-logs"))).toEqual(["busy.log"]);
});

test("clearAntigravitySessions deletes only Antigravity ACP threads and skips running ones", async () => {
  const accountsDir = path.join(tempDir, "antigravity-accounts-clear");
  const sessionFile = path.join(accountsDir, "agy_11111111-1111-1111-1111-111111111111", "antigravity-cli", "s.jsonl");
  await fs.mkdir(path.dirname(sessionFile), { recursive: true });
  await fs.writeFile(sessionFile, "antigravity-history-payload");

  const threads: Array<{
    id: string;
    status: "idle" | "running";
    updatedAt: string;
    coreKind: "acp" | "codex";
    acpAgentId?: "cursor" | "antigravity";
  }> = [
    { id: "thr_agy_idle", status: "idle", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "antigravity" },
    { id: "thr_agy_run", status: "running", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "antigravity" },
    { id: "thr_cur_idle", status: "idle", updatedAt: "2026-01-01", coreKind: "acp", acpAgentId: "cursor" },
    { id: "thr_codex", status: "idle", updatedAt: "2026-01-01", coreKind: "codex" },
  ];
  const deleted: string[] = [];

  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: {
        listCleanupThreads: () => threads.map((thread) => ({ ...thread })),
        getThread: (id: string) => threads.find((thread) => thread.id === id),
      } as never,
      deleteThreadWithExternalState: async (threadId) => {
        deleted.push(threadId);
        const index = threads.findIndex((thread) => thread.id === threadId);
        if (index >= 0) threads.splice(index, 1);
        await fs.rm(sessionFile, { force: true });
      },
      antigravityAccountsDir: accountsDir,
    },
    { action: "clearAntigravitySessions" },
  );

  expect(deleted).toEqual(["thr_agy_idle"]);
  expect(result.skippedThreadIds).toEqual(["thr_agy_run"]);
  expect(result.ok).toBe(false);
  expect(result.freedBytes).toBe("antigravity-history-payload".length);
  expect(threads.map((thread) => thread.id).sort()).toEqual([
    "thr_agy_run",
    "thr_codex",
    "thr_cur_idle",
  ]);
});

test.skipIf(!sqliteAvailable)("listCleanupThreads exposes normalized acpAgentId for Cursor and Antigravity", async () => {
  const userDataDir = path.join(tempDir, "userdata-cleanup-acp");
  const store = await createConversationStore(path.join(userDataDir, "eco-coding.sqlite"));
  const now = new Date().toISOString();
  store.saveThread({
    id: "thr_cursor_1",
    title: "Cursor",
    prompt: "p",
    workspacePath: WORKSPACE_ROOT,
    status: "idle",
    message: "",
    coreKind: "acp",
    acpAgentId: "cursor",
    createdAt: now,
    updatedAt: now,
  });
  store.saveThread({
    id: "thr_agy_1",
    title: "AGY",
    prompt: "p",
    workspacePath: WORKSPACE_ROOT,
    status: "idle",
    message: "",
    coreKind: "acp",
    acpAgentId: "antigravity",
    createdAt: now,
    updatedAt: now,
  });

  const rows = Object.fromEntries(store.listCleanupThreads().map((row) => [row.id, row]));
  expect(rows.thr_cursor_1?.coreKind).toBe("acp");
  expect(rows.thr_cursor_1?.acpAgentId).toBe("cursor");
  expect(rows.thr_agy_1?.coreKind).toBe("acp");
  expect(rows.thr_agy_1?.acpAgentId).toBe("antigravity");
});

test("storage cleanup validators accept all expanded cleanup actions", () => {
  for (const action of [
    "clearCodexSessions",
    "clearAntigravityOrphanSessions",
    "clearMediaAttachments",
    "purgeImageLibraryTrash",
    "clearBrowserCaches",
    "clearOrphanWorktrees",
  ] as const) {
    expect(isStorageCleanupAction(action)).toBe(true);
    expect(isStorageCleanupRequest({ action })).toBe(true);
  }
  expect(isStorageCleanupRequest({ action: "clearCodexSessions", options: { orphansOnly: true } })).toBe(true);
  expect(isStorageCleanupRequest({ action: "clearMediaAttachments", options: { orphansOnly: true } })).toBe(true);
});

test("clearCodexSessions orphansOnly removes unlinked rollouts and prunes empty date dirs", async () => {
  const userDataDir = path.join(tempDir, "userdata-codex-sess");
  const codexHome = path.join(userDataDir, "codex");
  const dayDir = path.join(codexHome, "sessions", "2026", "12", "08");
  const orphanDayDir = path.join(codexHome, "sessions", "2026", "12", "07");
  await fs.mkdir(dayDir, { recursive: true });
  await fs.mkdir(orphanDayDir, { recursive: true });
  const keepId = "11111111-2222-3333-4444-555555555555";
  await fs.writeFile(path.join(dayDir, `rollout-2026-12-08-${keepId}.jsonl`), "keep-rollout");
  await fs.writeFile(path.join(orphanDayDir, "rollout-2026-12-07-deadbeef.jsonl"), "orphan-rollout");

  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "eco-coding.sqlite"),
      codexHomeDir: codexHome,
      conversationStore: {
        listThreads: () => [{ id: "thr_codex_live", status: "idle", coreKind: "codex" }],
        getThreadCoreSession: () => ({ coreKind: "codex", externalSessionId: keepId, cwd: WORKSPACE_ROOT }),
      } as never,
      deleteThreadWithExternalState: async () => {},
    },
    { action: "clearCodexSessions", options: { orphansOnly: true } },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(1);
  expect(result.freedBytes).toBe("orphan-rollout".length);
  expect(await fs.readdir(dayDir)).toEqual([`rollout-2026-12-08-${keepId}.jsonl`]);
  await expect(fs.access(orphanDayDir)).rejects.toMatchObject({ code: "ENOENT" });
});

test("clearClaudeSessions orphansOnly removes dead file-history dirs while preserving live CLI sessions", async () => {
  const projectsDir = path.join(tempDir, "claude-proj-fh");
  const historyDir = path.join(tempDir, "claude-fh");
  const externalProj = encodeClaudeProjectDirName(path.join(WORKSPACE_ROOT, "external-cli"));
  await fs.mkdir(path.join(projectsDir, externalProj), { recursive: true });
  await fs.writeFile(path.join(projectsDir, externalProj, "cli-live.jsonl"), "live");
  await fs.mkdir(path.join(historyDir, "cli-live"), { recursive: true });
  await fs.writeFile(path.join(historyDir, "cli-live", "snap"), "keep");
  await fs.mkdir(path.join(historyDir, "dead-session"), { recursive: true });
  await fs.writeFile(path.join(historyDir, "dead-session", "snap"), "orphan-history");

  const result = await runStorageCleanup(
    {
      userDataDir: tempDir,
      databasePath: path.join(tempDir, "x.sqlite"),
      conversationStore: {
        listThreads: () => [],
        getSdkSession: () => undefined,
      } as never,
      deleteThreadWithExternalState: async () => {},
      claudeProjectsDir: projectsDir,
      claudeFileHistoryDir: historyDir,
    },
    { action: "clearClaudeSessions", options: { orphansOnly: true } },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(1);
  expect(result.freedBytes).toBe("orphan-history".length);
  expect(await fs.readdir(historyDir)).toEqual(["cli-live"]);
});

test("clearMediaAttachments cleans orphan/expired artifacts without touching image-library or live media", async () => {
  const userDataDir = path.join(tempDir, "userdata-media");
  await fs.mkdir(path.join(userDataDir, "image-display", "thr_live"), { recursive: true });
  await fs.mkdir(path.join(userDataDir, "image-display", "thr_dead"), { recursive: true });
  await fs.mkdir(path.join(userDataDir, "image-display", encodeURIComponent("personal:1")), { recursive: true });
  await fs.mkdir(path.join(userDataDir, "computer-use-screenshots"), { recursive: true });
  await fs.mkdir(path.join(userDataDir, "browser-selections"), { recursive: true });
  await fs.mkdir(path.join(userDataDir, "image-library"), { recursive: true });

  await fs.writeFile(path.join(userDataDir, "image-display", "thr_live", "a.png"), "live");
  await fs.writeFile(path.join(userDataDir, "image-display", "thr_dead", "b.png"), "dead-media");
  await fs.writeFile(path.join(userDataDir, "image-display", encodeURIComponent("personal:1"), "p.png"), "personal");
  const oldShot = path.join(userDataDir, "computer-use-screenshots", "old.png");
  const freshShot = path.join(userDataDir, "computer-use-screenshots", "fresh.png");
  await fs.writeFile(oldShot, "old-shot");
  await fs.writeFile(freshShot, "fresh-shot");
  const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
  await fs.utimes(oldShot, twoDaysAgo, twoDaysAgo);
  await fs.writeFile(path.join(userDataDir, "browser-selections", "sel.json"), "selection");
  await fs.writeFile(path.join(userDataDir, "image-library", "master.png"), "protected-original");

  const orphanRes = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "x.sqlite"),
      conversationStore: {
        listThreads: () => [{ id: "thr_live", status: "idle" }],
      } as never,
      deleteThreadWithExternalState: async () => {},
    },
    { action: "clearMediaAttachments", options: { orphansOnly: true } },
  );

  expect(orphanRes.ok).toBe(true);
  expect(orphanRes.freedBytes).toBe("dead-media".length + "old-shot".length);
  expect(await fs.readdir(path.join(userDataDir, "computer-use-screenshots"))).toEqual(["fresh.png"]);
  expect(await fs.readdir(path.join(userDataDir, "browser-selections"))).toEqual(["sel.json"]);
  expect(await fs.readdir(path.join(userDataDir, "image-library"))).toEqual(["master.png"]);

  const fullRes = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "x.sqlite"),
      conversationStore: {
        listThreads: () => [{ id: "thr_live", status: "idle" }],
      } as never,
      deleteThreadWithExternalState: async () => {},
    },
    { action: "clearMediaAttachments", options: { orphansOnly: false } },
  );

  expect(fullRes.ok).toBe(true);
  expect(await fs.readdir(path.join(userDataDir, "computer-use-screenshots"))).toEqual([]);
  expect(await fs.readdir(path.join(userDataDir, "browser-selections"))).toEqual([]);
  expect(await fs.readdir(path.join(userDataDir, "image-display"))).toEqual(
    expect.arrayContaining(["thr_live", encodeURIComponent("personal:1")]),
  );
  expect(await fs.readdir(path.join(userDataDir, "image-library"))).toEqual(["master.png"]);
});

test("clearBrowserCaches wipes safe Chromium caches while preserving Cookies and Local Storage", async () => {
  const userDataDir = path.join(tempDir, "userdata-browser");
  await fs.mkdir(path.join(userDataDir, "Cache"), { recursive: true });
  await fs.writeFile(path.join(userDataDir, "Cache", "data_0"), "cached-bytes");
  const profileDir = path.join(userDataDir, "account-browser-profiles", "a".repeat(64), "gen-1");
  await fs.mkdir(path.join(profileDir, "Code Cache"), { recursive: true });
  await fs.mkdir(path.join(profileDir, "Local Storage"), { recursive: true });
  await fs.writeFile(path.join(profileDir, "Code Cache", "js.bin"), "compiled-js");
  await fs.writeFile(path.join(profileDir, "Cookies"), "keep-cookie");
  await fs.writeFile(path.join(profileDir, "Local Storage", "keep.ldb"), "keep-ls");

  const result = await runStorageCleanup(
    {
      userDataDir,
      databasePath: path.join(userDataDir, "x.sqlite"),
      conversationStore: {} as never,
      deleteThreadWithExternalState: async () => {},
    },
    { action: "clearBrowserCaches" },
  );

  expect(result.ok).toBe(true);
  expect(result.freedBytes).toBe("cached-bytes".length + "compiled-js".length);
  expect(await fs.readdir(path.join(userDataDir, "Cache"))).toEqual([]);
  expect(await fs.readdir(path.join(profileDir, "Code Cache"))).toEqual([]);
  expect(await fs.readFile(path.join(profileDir, "Cookies"), "utf8")).toBe("keep-cookie");
  expect(await fs.readFile(path.join(profileDir, "Local Storage", "keep.ldb"), "utf8")).toBe("keep-ls");
});

test("clearConversationBatch invokes batch pre-delete and runs post-batch housekeeping once", async () => {
  const threads = ["t1", "t2", "t3"].map((id) => ({
    id,
    status: "idle" as const,
    updatedAt: "2020-01-01",
    coreKind: "acp" as const,
    acpAgentId: "antigravity" as const,
  }));
  const deps = batchFixture(threads);
  let preDeleteCalls = 0;
  let housekeepingCalls = 0;
  const receivedOptions: Array<{ skipAgy?: boolean; defer?: boolean }> = [];
  const origDelete = deps.deleteThreadWithExternalState;

  const result = await runStorageCleanup(
    {
      ...deps,
      prepareBatchDeleteThreads: async (candidates) => {
        preDeleteCalls += 1;
        return {
          predeletedAntigravityThreadIds: new Set(candidates.map((c) => c.id)),
          predeletedCursorThreadIds: new Set(),
          failedThreadErrors: new Map(),
        };
      },
      runPostBatchHousekeeping: async () => {
        housekeepingCalls += 1;
      },
      deleteThreadWithExternalState: async (id, options) => {
        receivedOptions.push({
          skipAgy: options?.skipAntigravitySessionDelete,
          defer: options?.deferPostDeleteHousekeeping,
        });
        await origDelete(id);
      },
    },
    { action: "clearAllConversations" },
  );

  expect(result.ok).toBe(true);
  expect(result.deletedCount).toBe(3);
  expect(preDeleteCalls).toBe(1);
  expect(housekeepingCalls).toBe(1);
  expect(receivedOptions).toEqual([
    { skipAgy: true, defer: true },
    { skipAgy: true, defer: true },
    { skipAgy: true, defer: true },
  ]);
});
