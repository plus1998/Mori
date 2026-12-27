import { expect, test } from "bun:test";
import { WorktreeRetention } from "../src/main/worktree-retention";
import type { ThreadSummary } from "../src/shared/ipc";
import { defaultWorktreeKeepCount, type ThreadSidebarState, type ThreadWorktreeRecord } from "../src/shared/thread-worktree";

function fixture(count: number) {
  const rows = Array.from({ length: count }, (_, n) => {
    const createdAt = new Date(1700000000000 + n * 1000).toISOString();
    const record: ThreadWorktreeRecord = {
      id: String(n), threadId: "t" + n, workspacePath: "/project" + n % 2,
      gitIdentity: "identity" + n, gitDirectory: "/git/" + n, repositoryPath: "/repo",
      worktreePath: "/managed/" + n, state: "active", branchName: "", targetBranch: "main",
      baseCommit: "abc", createdAt, updatedAt: createdAt,
    };
    return { record, status: "idle" as ThreadSummary["status"], threadUpdatedAt: createdAt };
  });
  const settings = { rootPath: "", defaultRootPath: "/managed", keepCount: defaultWorktreeKeepCount, autoCleanup: true };
  const sidebar: ThreadSidebarState = { pinned: [], archived: [] };
  const archived: string[] = [];
  const options = {
    settings: () => settings,
    sidebar: (): ThreadSidebarState | undefined => sidebar,
    records: () => rows,
    archive: async (record: ThreadWorktreeRecord, check: () => void) => {
      check();
      record.state = "archived";
      archived.push(record.id);
    },
  };
  const retention = new WorktreeRetention(options);
  return { rows, settings, sidebar, archived, options, retention };
}

test("keeps the 15 most recently used worktrees across projects, ignoring inspection dates", async () => {
  const f = fixture(17);
  f.rows[0]!.threadUpdatedAt = new Date(1800000000000).toISOString();
  f.rows[1]!.record.lastUsedAt = new Date(1810000000000).toISOString();
  f.rows[2]!.record.updatedAt = new Date(1820000000000).toISOString();
  await Promise.all([f.retention.request(), f.retention.request()]);
  expect(f.archived).toEqual(["2", "3"]);
  f.settings.keepCount = 14;
  await f.retention.request();
  expect(f.archived).toEqual(["2", "3", "4"]);
});

test("protects busy and pinned conversations, skips unverified and inactive records", async () => {
  const f = fixture(10);
  f.settings.keepCount = 1;
  f.sidebar.pinned.push("t0");
  f.rows[1]!.status = "running";
  f.rows[2]!.status = "queued";
  f.rows[3]!.status = "awaiting_plan";
  f.rows[4]!.status = "blocked";
  delete f.rows[5]!.record.gitIdentity;
  f.rows[6]!.record.state = "missing";
  delete f.rows[7]!.record.gitDirectory;
  await f.retention.request();
  expect(f.archived).toEqual(["8"]);
  f.rows[1]!.status = "idle";
  await f.retention.request();
  expect(f.archived).toEqual(["8", "1"]);
});

test("archived conversations bypass the quota only after pin migration and when enabled", async () => {
  const f = fixture(2);
  f.sidebar.archived.push("t1");
  f.options.sidebar = () => undefined;
  await f.retention.request();
  f.options.sidebar = () => f.sidebar;
  f.settings.autoCleanup = false;
  await f.retention.request();
  expect(f.archived).toEqual([]);
  f.settings.autoCleanup = true;
  await f.retention.request();
  expect(f.archived).toEqual(["1"]);
});

test("a protected checkout reports its error, other candidates continue and the next pass retries", async () => {
  const f = fixture(3);
  f.settings.keepCount = 1;
  const archive = f.options.archive;
  f.options.archive = async (record, check) => {
    if (record.id === "0") throw new Error("protected .env");
    return archive(record, check);
  };
  await f.retention.request();
  expect(f.archived).toEqual(["1"]);
  expect(f.retention.failures.get("0")).toContain(".env");
  f.options.archive = archive;
  await f.retention.request();
  expect(f.archived).toEqual(["1", "0"]);
  expect(f.retention.failures.size).toBe(0);
});

test("turning cleanup off during an archive invalidates the pending action", async () => {
  const f = fixture(3);
  f.settings.keepCount = 1;
  const archive = f.options.archive;
  f.options.archive = async (record, check) => {
    f.settings.autoCleanup = false;
    void f.retention.request();
    return archive(record, check);
  };
  await f.retention.request();
  expect(f.archived).toEqual([]);
  expect(f.retention.failures.size).toBe(0);
});
