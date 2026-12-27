import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { GitWorktreeService, type CommandRunner } from "@eco/workspace";
import { ConversationStore } from "../src/main/conversation-store";
import { ThreadWorktreeService } from "../src/main/thread-worktree-service";
import { readCleanupFiles, forceReviewFiles } from "../src/main/worktree-cleanup-files";
import { WorktreeRetention } from "../src/main/worktree-retention";
import { WorktreeSettingsStore } from "../src/main/worktree-settings-store";
import {
  antigravityExportName, exportAntigravityAgentFile, listAntigravityAgentFiles, mutateAntigravityAgentFile,
} from "../src/main/antigravity-agent-files";
import { ANTIGRAVITY_SESSION_AGENTS_MARKER } from "../src/shared/antigravity-agent-management";
import type { ThreadSummary } from "../src/shared/ipc";

const exec = promisify(execFile);
const roots: string[] = [];
const databases: DatabaseSync[] = [];
async function openStore(filename: string) {
  const db = new DatabaseSync(filename);
  databases.push(db);
  const store = new ConversationStore(db, { freshStorageMode: "v2_only", requiredStorageMode: "v2_only" });
  store.initialize();
  return { store, db };
}
afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});
const calls: string[][] = [];
const runner: CommandRunner = {
  async run(command, cwd, options) {
    calls.push(command);
    try {
      const { stdout, stderr } = await exec(command[0]!, command.slice(1), {
        cwd,
        env: {
          ...process.env,
          ...options?.env,
          GIT_CONFIG_GLOBAL: os.devNull,
          GIT_CONFIG_NOSYSTEM: "1",
        },
      });
      return { exitCode: 0, stdout, stderr };
    } catch (error) {
      const failure = error as { code?: number; stdout?: string; stderr?: string };
      return {
        exitCode: typeof failure.code === "number" ? failure.code : 128,
        stdout: failure.stdout ?? "",
        stderr: failure.stderr ?? String(error),
      };
    }
  },
};
async function git(cwd: string, ...args: string[]) {
  const result = await runner.run(["git", ...args], cwd);
  if (result.exitCode) throw new Error(result.stderr);
  return result.stdout.trim();
}
async function fixture(
  options: {
    commits?: boolean;
    init?: boolean;
    coreKind?: ThreadSummary["coreKind"];
    workspaceSubdir?: string;
  } = {},
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-worktree-"));
  roots.push(root);
  const repo = path.join(root, "project");
  await fs.mkdir(repo);
  if (options.init !== false) {
    await git(repo, "init", "-b", "main");
    await git(repo, "config", "user.name", "Mori Test");
    await git(repo, "config", "user.email", "mori@example.test");
    if (options.commits !== false) {
      await fs.writeFile(path.join(repo, "file.txt"), "base\n");
      await git(repo, "add", ".");
      await git(repo, "commit", "-m", "base");
    }
  }
  const workspacePath = options.workspaceSubdir ? path.join(repo, options.workspaceSubdir) : repo;
  if (options.workspaceSubdir) await fs.mkdir(workspacePath, { recursive: true });
  const dbPath = path.join(root, "conversation.sqlite");
  const { store, db } = await openStore(dbPath);
  const now = new Date().toISOString();
  const thread: ThreadSummary = {
    id: "thr_test",
    title: "Worktree",
    prompt: "implement",
    workspacePath,
    coreKind: options.coreKind ?? "claude",
    status: "idle",
    message: "",
    createdAt: now,
    updatedAt: now,
  };
  store.saveThread(thread);
  const worktreeOptions = { rootPath: () => path.join(root, "managed-worktrees") };
  return { root, repo, store, db, thread, dbPath, worktreeOptions, service: new ThreadWorktreeService(store, runner, worktreeOptions) };
}
// Simulate a pre-detached Mori checkout for legacy branch ownership and migration tests.
async function legacyCheckout(f: Awaited<ReturnType<typeof fixture>>, service = f.service) {
  const status = await service.create(f.thread.id);
  const record = status.location!.worktree!;
  record.branchName = "mori/legacy/" + record.id;
  await git(record.worktreePath, "switch", "-c", record.branchName);
  record.checkoutBranch = record.branchName;
  f.store.saveThreadWorkLocation(f.thread.id, status.location!);
  return service.status(f.thread.id);
}

async function commitEdit(cwd: string, name = "change.txt") {
  await fs.writeFile(path.join(cwd, name), "changed\n");
  await git(cwd, "add", name);
  await git(cwd, "commit", "-m", name);
}

test("isolated creation starts at project HEAD without dirty files; records survive restart", async () => {
  const f = await fixture();
  await fs.writeFile(path.join(f.repo, "file.txt"), "dirty\n");
  await fs.writeFile(path.join(f.repo, "untracked.txt"), "local\n");
  const status = await f.service.create(f.thread.id);
  expect(status.error).toBeUndefined();
  expect(status.exists).toBe(true);
  const record = status.location!.worktree!;
  expect(record.targetBranch).toBe("main");
  expect(record.branchName).toBe("");
  expect(record.checkoutBranch).toBe("");
  expect(await git(record.worktreePath, "branch", "--show-current")).toBe("");
  expect(await git(f.repo, "branch", "--list", "mori/*")).toBe("");
  expect(await fs.readFile(path.join(record.worktreePath, "file.txt"), "utf8")).toBe("base\n");
  expect(await fs.exists(path.join(record.worktreePath, "untracked.txt"))).toBe(false);
  expect(await git(record.worktreePath, "rev-parse", "HEAD")).toBe(record.baseCommit);
  f.db.close();
  databases.splice(databases.indexOf(f.db), 1);
  const { store: reopened } = await openStore(f.dbPath);
  const restored = await new ThreadWorktreeService(reopened, runner, f.worktreeOptions).resolve(f.thread.id);
  expect(restored.cwd).toBe(record.worktreePath);
  expect(reopened.listThreadWorktrees(f.thread.id)).toHaveLength(1);
  expect(reopened.getThread(f.thread.id)?.workLocation?.worktree?.branchName).toBe(record.branchName);
});

test("opening a repository subdirectory uses the centralized worktree root", async () => {
  const f = await fixture({ workspaceSubdir: path.join("packages", "app") });
  const status = await f.service.create(f.thread.id);
  const record = status.location!.worktree!;
  const worktreeParent = await fs.realpath(f.worktreeOptions.rootPath());
  expect(path.relative(worktreeParent, record.worktreePath).split(path.sep)).toHaveLength(2);
  expect(record.repositoryRoot).toBe(await fs.realpath(f.repo));
  expect(record.worktreePath.startsWith(path.join(f.repo, ".mori-worktrees"))).toBe(false);
  expect(await fs.exists(path.join(f.repo, ".mori-worktrees"))).toBe(false);
  expect(await fs.exists(path.join(record.worktreePath, "file.txt"))).toBe(true);
});

test("normal merge is proven against pinned target branch and cleanup keeps conversation", async () => {
  const f = await fixture();
  const created = await legacyCheckout(f);
  const record = created.location!.worktree!;
  await commitEdit(record.worktreePath);
  expect((await f.service.status(f.thread.id)).merged).toBe("unmerged");
  await git(f.repo, "merge", "--no-ff", record.branchName, "-m", "merge");
  await git(f.repo, "checkout", "-b", "another");
  expect((await f.service.status(f.thread.id)).merged).toBe("git");
  f.store.conversationV2().sendMessage({
    principalId: "test",
    conversationId: f.thread.id,
    clientCommandId: "send",
    messageId: "m1",
    text: "saved history",
  });
  const cleaned = await f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id });
  expect(cleaned.location?.worktree?.state).toBe("removed");
  expect(cleaned.location?.mode).toBe("needs_choice");
  expect(cleaned.branchExists).toBe(false);
  expect(f.store.conversationV2().getMessage(f.thread.id, "m1")?.body).toBe("saved history");
  await expect(f.service.resolve(f.thread.id)).rejects.toThrow("请先选择");
  await f.service.selectLocation({ threadId: f.thread.id, choice: "project", worktreeId: record.id });
  expect((await f.service.resolve(f.thread.id)).cwd).toBe(f.repo);
});

test("unproven diverged squash requires explicit confirmation; new branch commits revoke it", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await commitEdit(record.worktreePath);
  await git(f.repo, "merge", "--squash", record.branchName);
  await fs.writeFile(path.join(f.repo, "change.txt"), "changed + follow-up edit on main\n");
  await git(f.repo, "add", "change.txt");
  await git(f.repo, "commit", "-m", "squash with follow-up edit");
  expect((await f.service.status(f.thread.id)).canClean).toBe(false);
  const request = { threadId: f.thread.id, worktreeId: record.id };
  const observed = await f.service.status(f.thread.id);
  const confirmRequest = {
    ...request,
    expectedBranchCommit: observed.branchCommit!,
    expectedTargetCommit: observed.targetCommit!,
  };
  expect((await f.service.confirmMerged(confirmRequest)).merged).toBe("confirmed");
  await commitEdit(record.worktreePath, "next.txt");
  expect((await f.service.status(f.thread.id)).merged).toBe("unmerged");
  await expect(f.service.confirmMerged(confirmRequest)).rejects.toThrow("已变化");
  const nextTip = await f.service.status(f.thread.id);
  await f.service.confirmMerged({
    ...request,
    expectedBranchCommit: nextTip.branchCommit!,
    expectedTargetCommit: nextTip.targetCommit!,
  });
  const offset = calls.length;
  expect((await f.service.cleanup(request)).location?.worktree?.state).toBe("removed");
  expect(calls.slice(offset).some((args) => args.includes("--force") || args.includes("-D"))).toBe(false);
});

test("tracked, untracked and ignored files block cleanup without staging or changing files", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  await fs.writeFile(path.join(record.worktreePath, "file.txt"), "dirty");
  await fs.writeFile(path.join(record.worktreePath, "loose.txt"), "loose");
  await fs.writeFile(path.join(record.worktreePath, ".gitignore"), "deps/\n");
  await fs.mkdir(path.join(record.worktreePath, "deps"));
  await fs.writeFile(path.join(record.worktreePath, "deps", "asset"), "keep");
  const before = await git(record.worktreePath, "diff", "--cached");
  const status = await f.service.status(f.thread.id);
  expect(status.canClean).toBe(false);
  expect(status.changedFiles).toContain("file.txt");
  expect(status.changedFiles).toContain("loose.txt");
  expect(status.changedFiles).not.toContain("deps/");
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow(
    "loose.txt",
  );
  expect(await fs.readFile(path.join(record.worktreePath, "file.txt"), "utf8")).toBe("dirty");
  expect(await git(record.worktreePath, "diff", "--cached")).toBe(before);
  expect(f.store.getThread(f.thread.id)?.workLocation?.worktree?.error).toContain("loose.txt");
});

test("hidden index changes block normal cleanup without changing the index or checkout", async () => {
  const f = await fixture();
  const names = ["local settings.txt", "日本語 config.txt", "unchanged.txt"];
  for (const name of names) await fs.writeFile(path.join(f.repo, name), "original\n");
  await git(f.repo, "add", ".");
  await git(f.repo, "commit", "-m", "tracked local settings");
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const wt = record.worktreePath;
  await git(wt, "update-index", "--assume-unchanged", "--", names[0]!, names[2]!);
  await git(wt, "update-index", "--skip-worktree", "--", names[1]!);

  // The flags alone are not dirty when an ordinary checkout matches the index.
  expect((await readCleanupFiles(runner, wt)).changedFiles).toEqual([]);
  expect((await f.service.status(f.thread.id)).canClean).toBe(true);
  await fs.writeFile(path.join(wt, names[0]!), "my local values\n");
  await fs.writeFile(path.join(wt, names[1]!), "another local value\n");
  expect(await git(wt, "status", "--porcelain=v1")).toBe("");
  const flags = await git(wt, "ls-files", "-v", "-z");
  const indexPath = path.join(record.gitDirectory!, "index");
  const before = await fs.readFile(indexPath);

  const status = await f.service.status(f.thread.id);
  expect(status.canClean).toBe(false);
  expect(new Set(status.changedFiles)).toEqual(new Set(names.slice(0, 2)));
  const review = await forceReviewFiles(runner, wt);
  expect(new Set(review.changedFiles)).toEqual(new Set(names.slice(0, 2)));

  const start = calls.length;
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("local settings.txt");
  expect(calls.slice(start).some(args => args[1] === "worktree" && args[2] === "remove")).toBe(false);
  expect(await fs.readFile(path.join(wt, names[0]!), "utf8")).toBe("my local values\n");
  expect(await fs.readFile(path.join(wt, names[1]!), "utf8")).toBe("another local value\n");
  expect(await fs.readFile(indexPath)).toEqual(before);
  expect(await git(wt, "ls-files", "-v", "-z")).toBe(flags);

  // A hidden path may also have been removed, rather than edited.
  await fs.unlink(path.join(wt, names[0]!));
  expect((await readCleanupFiles(runner, wt)).changedFiles).toContain(names[0]!);
});

test("a failed or incomplete hidden-index inspection never approves cleanup", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const request = { threadId: f.thread.id, worktreeId: record.id };
  for (const response of [
    { stdout: "", stderr: "injected list error", exitCode: 128 },
    { stdout: "h 100644 bad 0\tfile.txt\0", stderr: "", exitCode: 0 },
    { stdout: "H incomplete", stderr: "", exitCode: 0 },
  ]) {
    const failingRunner: CommandRunner = {
      run(args, cwd, options) {
        return args[1] === "ls-files" && args.includes("-v") && args.includes("--stage")
          ? Promise.resolve(response)
          : runner.run(args, cwd, options);
      },
    };
    const service = new ThreadWorktreeService(f.store, failingRunner, f.worktreeOptions);
    const status = await service.status(f.thread.id);
    expect(status.canClean).toBe(false);
    expect(status.error).toBeTruthy();
    await expect(service.cleanup(request)).rejects.toThrow();
    expect(await fs.readFile(path.join(record.worktreePath, "file.txt"), "utf8")).toBe("base\n");
  }
});

test("archive still refuses both hidden-index flags without moving a checkout", async () => {
  const f = await fixture();
  const { service, trashed } = fixtureTrash(f);
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: record.baseCommit };
  for (const [setFlag, unsetFlag] of [
    ["--assume-unchanged", "--no-assume-unchanged"],
    ["--skip-worktree", "--no-skip-worktree"],
  ]) {
    await git(record.worktreePath, "update-index", setFlag!, "--", "file.txt");
    expect((await readCleanupFiles(runner, record.worktreePath)).changedFiles).toEqual([]);
    await expect(service.archiveManaged(request)).rejects.toThrow("隐藏改动");
    expect(await fs.exists(trashed)).toBe(false);
    expect(await fs.readFile(path.join(record.worktreePath, "file.txt"), "utf8")).toBe("base\n");
    await git(record.worktreePath, "update-index", unsetFlag!, "--", "file.txt");
  }
});

test("ignored files block cleanup even after the branch is merged", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await fs.writeFile(path.join(record.worktreePath, ".gitignore"), "node_modules/\n");
  await fs.mkdir(path.join(record.worktreePath, "node_modules", "dependency"), { recursive: true });
  await fs.writeFile(path.join(record.worktreePath, "node_modules", "dependency", "index.js"), "module\n");
  await git(record.worktreePath, "add", ".gitignore");
  await git(record.worktreePath, "commit", "-m", "ignore dependencies");
  await git(f.repo, "merge", "--no-ff", record.branchName, "-m", "merge");
  const status = await f.service.status(f.thread.id);
  expect(status.changedFiles).toEqual([]);
  expect(status.ignoredFiles).toEqual(["node_modules/"]);
  expect(status.canClean).toBe(false);
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("忽略文件");
  expect(await fs.readFile(path.join(record.worktreePath, "node_modules/dependency/index.js"), "utf8")).toBe("module\n");
});

test("Agent removal requires explicit location choice, can reattach unmerged branch, then create another generation", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await commitEdit(record.worktreePath);
  await git(f.repo, "worktree", "remove", record.worktreePath);
  const missing = await f.service.status(f.thread.id);
  expect(missing.location?.worktree?.state).toBe("missing");
  expect(missing.location?.mode).toBe("needs_choice");
  expect(missing.canReattach).toBe(true);
  const attached = await f.service.selectLocation({
    threadId: f.thread.id,
    choice: "reattach",
    worktreeId: record.id,
  });
  expect(attached.exists).toBe(true);
  expect(attached.location?.mode).toBe("isolated");
  expect((await f.service.resolve(f.thread.id)).cwd).toBe(record.worktreePath);
  await git(f.repo, "worktree", "remove", record.worktreePath);
  await f.service.status(f.thread.id);
  const next = await f.service.selectLocation({
    threadId: f.thread.id,
    choice: "new_worktree",
    worktreeId: record.id,
  });
  expect(next.exists).toBe(true);
  expect(next.location?.worktree?.id).not.toBe(record.id);
  expect(f.store.listThreadWorktrees(f.thread.id)).toHaveLength(2);
  expect(await git(f.repo, "rev-parse", `refs/heads/${record.branchName}`)).toBeTruthy();
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("已变化");
});

for (const invalid of ["non-git", "unborn", "detached"] as const)
  test(`creation rejects ${invalid} with durable diagnostic and never starts in project directory`, async () => {
    const f = await fixture({ init: invalid !== "non-git", commits: invalid !== "unborn" });
    if (invalid === "detached") await git(f.repo, "checkout", "--detach");
    const status = await f.service.create(f.thread.id);
    expect(status.exists).toBe(false);
    expect(status.location?.mode).toBe("needs_choice");
    expect(f.store.listThreadWorktrees(f.thread.id)[0]?.error).toBeTruthy();
    await expect(f.service.resolve(f.thread.id)).rejects.toThrow("请先选择");
  });

test("mismatched branch and replacement path cannot be cleaned", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  await git(record.worktreePath, "checkout", "-b", "someone-else");
  expect((await f.service.status(f.thread.id)).error).toBeUndefined();
  expect((await f.service.resolve(f.thread.id)).worktreePlan.branchName).toBe("someone-else");
  expect(await fs.exists(record.worktreePath)).toBe(true);
  await git(f.repo, "worktree", "remove", record.worktreePath);
  await fs.mkdir(record.worktreePath);
  await fs.writeFile(path.join(record.worktreePath, "valuable"), "keep");
  expect((await f.service.status(f.thread.id)).canClean).toBe(false);
  expect(await fs.readFile(path.join(record.worktreePath, "valuable"), "utf8")).toBe("keep");
});

test("legacy conversations use project directory without requiring Git; deletion leaves worktree intact", async () => {
  const plain = await fixture({ init: false });
  expect((await plain.service.resolve(plain.thread.id)).cwd).toBe(plain.repo);
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  f.store.deleteThread(f.thread.id);
  expect(await fs.exists(record.worktreePath)).toBe(true);
  expect(f.store.listThreadWorktrees(f.thread.id)).toHaveLength(1);
});

for (const coreKind of ["claude", "codex", "pi", "acp"] as const)
  test(`${coreKind}: changing location clears old runtime binding but retains messages`, async () => {
    const f = await fixture({ coreKind });
    const record = (await f.service.create(f.thread.id)).location!.worktree!;
    if (coreKind === "claude") f.store.saveSdkSession(f.thread.id, "old-session", record.worktreePath);
    else
      f.store.saveThreadCoreSession({
        threadId: f.thread.id,
        coreKind,
        externalSessionId: "old-session",
        cwd: record.worktreePath,
      });
    f.store.conversationV2().sendMessage({
      principalId: "test",
      conversationId: f.thread.id,
      clientCommandId: "send",
      text: "keep this",
    });
    await git(f.repo, "worktree", "remove", record.worktreePath);
    await f.service.status(f.thread.id);
    await f.service.selectLocation({ threadId: f.thread.id, choice: "project", worktreeId: record.id });
    f.store.resetThreadRuntimeForWorkLocation(f.thread.id);
    expect(f.store.getSdkSession(f.thread.id)).toBeUndefined();
    expect(f.store.getThreadCoreSession(f.thread.id)).toBeUndefined();
    expect(f.store.getThread(f.thread.id)?.workLocation?.contextResetPending).toBe(true);
    f.store.saveThreadCoreSession({
      threadId: f.thread.id,
      coreKind,
      externalSessionId: "new-session",
      cwd: f.repo,
    });
    expect(f.store.getThread(f.thread.id)?.workLocation?.contextResetPending).toBeUndefined();
    expect(f.store.conversationV2().head(f.thread.id).lastSeq).toBeGreaterThan(0);
  });

test("missing directory with matching Git registration can reattach without pruning other records", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  await commitEdit(record.worktreePath);
  await fs.rm(record.worktreePath, { recursive: true });
  expect((await f.service.status(f.thread.id)).canReattach).toBe(true);
  const result = await f.service.selectLocation({
    threadId: f.thread.id,
    worktreeId: record.id,
    choice: "reattach",
  });
  expect(result.exists).toBe(true);
  expect(await fs.readFile(path.join(record.worktreePath, "change.txt"), "utf8")).toBe("changed\n");
});

test("missing branch cannot be treated as cleanable or merged", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await git(f.repo, "worktree", "remove", record.worktreePath);
  await git(f.repo, "branch", "-D", record.branchName);
  const status = await f.service.status(f.thread.id);
  expect(status.error).toContain("分支不存在");
  expect(status.canClean).toBe(false);
  expect(status.merged).toBe("unmerged");
  expect(status.canReattach).toBe(false);
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("分支不存在");
});

test("missing selected branch can discard the remaining Mori branch after the checkout is gone", async () => {
  const f = await fixture();
  const created = await legacyCheckout(f);
  const record = created.location!.worktree!;
  const ownedBranch = record.branchName;
  record.checkoutBranch = "user/branch-that-was-deleted";
  f.store.saveThreadWorkLocation(f.thread.id, created.location!);
  await git(f.repo, "worktree", "remove", record.worktreePath);

  const status = await f.service.status(f.thread.id);
  expect(status.error).toContain("分支不存在");
  expect(status.canForget).toBe(false);
  expect(status.canDiscardMissing).toBe(true);

  const discarded = await f.service.discardMissingManaged({
    threadId: f.thread.id,
    worktreeId: record.id,
    expectedBranchCommit: status.branchCommit,
  });
  expect(discarded.location?.worktree?.state).toBe("removed");
  expect(await runner.run(["git", "rev-parse", "--verify", `refs/heads/${ownedBranch}`], f.repo)).toMatchObject({
    exitCode: 128,
  });
});

test("cleanup command failure preserves exact record, branch, files and diagnostic", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  const failing = new ThreadWorktreeService(f.store, {
    run: (args, cwd, options) =>
      args[1] === "worktree" && args[2] === "remove"
        ? Promise.resolve({ exitCode: 1, stdout: "", stderr: "permission denied for test" })
        : runner.run(args, cwd, options),
  }, f.worktreeOptions);
  await expect(failing.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow(
    "permission denied",
  );
  expect(await fs.exists(record.worktreePath)).toBe(true);
  expect(f.store.getThread(f.thread.id)?.workLocation?.worktree?.error).toContain("permission denied");
  expect(await git(f.repo, "rev-parse", `refs/heads/${record.branchName}`)).toBe(record.baseCommit);
});

test("overlapping status reads and runtime resolution serialize without failing a run", async () => {
  const f = await fixture();
  const created = await f.service.create(f.thread.id);
  const results = await Promise.all([
    f.service.status(f.thread.id),
    f.service.resolve(f.thread.id),
    f.service.status(f.thread.id),
  ]);
  expect(results[1].cwd).toBe(created.worktreePath);
  await expect(f.service.create(f.thread.id)).rejects.toThrow("活动工作树");
});

test("global registry retains the latest chat title and allows cleanup after chat deletion", async () => {
  const f = await fixture();
  const created = await f.service.create(f.thread.id);
  const record = created.location!.worktree!;
  f.store.saveThread({ ...f.store.getThread(f.thread.id)!, title: "最新对话标题" });
  const head = f.store.conversationV2().head(f.thread.id);
  f.store.completeThreadDeleteCommand({ principalId: "test", clientCommandId: "delete-worktree-chat",
    threadId: f.thread.id, expectedHistoryRevision: head.historyRevision });
  const [managed] = await f.service.listManaged();
  expect(managed?.threadExists).toBe(false);
  expect(managed?.threadTitle).toBe("最新对话标题");
  expect(managed?.canClean).toBe(true);
  expect(await fs.exists(record.worktreePath)).toBe(true);
  await f.service.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id });
  expect(await fs.exists(record.worktreePath)).toBe(false);
  expect(await f.service.listManaged()).toEqual([]);
  expect(f.store.getWorktree(record.id)?.state).toBe("removed");
});

test("deleted chat worktrees retain unmerged commits, require exact confirmation, and reject stale cleanup", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await commitEdit(record.worktreePath);
  await git(f.repo, "merge", "--squash", record.branchName);
  await fs.writeFile(path.join(f.repo, "change.txt"), "changed + follow-up edit on main\n");
  await git(f.repo, "add", "change.txt");
  await git(f.repo, "commit", "-m", "squash with follow-up edit");
  f.store.deleteThread(f.thread.id);
  const [before] = await f.service.listManaged();
  expect(before?.canClean).toBe(false);
  await expect(f.service.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("尚未证明");
  const request = { threadId: f.thread.id, worktreeId: record.id,
    expectedBranchCommit: before!.branchCommit!, expectedTargetCommit: before!.targetCommit! };
  await f.service.confirmManagedMerged(request);
  expect((await f.service.listManaged())[0]?.canClean).toBe(true);
  await commitEdit(record.worktreePath, "another.txt");
  await expect(f.service.confirmManagedMerged(request)).rejects.toThrow("分支提交已变化");
  await expect(f.service.cleanupManaged(request)).rejects.toThrow("分支提交已变化");
  expect(await fs.exists(record.worktreePath)).toBe(true);
});

test("global cleanup of an older generation does not change the current chat worktree", async () => {
  const f = await fixture();
  const first = (await legacyCheckout(f)).location!.worktree!;
  await commitEdit(first.worktreePath);
  await fs.rm(first.worktreePath, { recursive: true });
  await f.service.status(f.thread.id);
  const next = await f.service.selectLocation({ threadId: f.thread.id, worktreeId: first.id, choice: "new_worktree" });
  const second = next.location!.worktree!;
  await git(f.repo, "merge", first.branchName);
  expect(await f.service.listManaged()).toHaveLength(2);
  await f.service.cleanupManaged({ threadId: f.thread.id, worktreeId: first.id });
  expect(f.store.getThread(f.thread.id)?.workLocation?.worktree?.id).toBe(second.id);
  expect((await f.service.resolve(f.thread.id)).cwd).toBe(second.worktreePath);
});

test("global operations block active chats and reject a mismatched record owner", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  f.store.saveThread({ ...f.store.getThread(f.thread.id)!, status: "running" });
  expect((await f.service.listManaged())[0]?.busy).toBe(true);
  await expect(f.service.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("结束当前运行");
  await expect(f.service.cleanupManaged({ threadId: "thr_other", worktreeId: record.id })).rejects.toThrow("记录已变化");
  expect(await fs.exists(record.worktreePath)).toBe(true);
});

test("legacy paths stay managed after changing the configured root and restarting", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const legacyPath = path.join(f.root, ".mori-worktrees", "legacy");
  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await git(f.repo, "worktree", "move", record.worktreePath, legacyPath);
  record.worktreePath = await fs.realpath(legacyPath);
  f.store.saveThreadWorkLocation(f.thread.id, { mode: "isolated", worktree: record });
  const restarted = new ThreadWorktreeService(f.store, runner, { rootPath: () => path.join(f.root, "new-root") });
  const [item] = await restarted.listManaged();
  expect(item?.exists).toBe(true);
  expect(item?.record.worktreePath).toBe(record.worktreePath);
  await restarted.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id });
  const next = await restarted.selectLocation({ threadId: f.thread.id, worktreeId: record.id, choice: "new_worktree" });
  expect(next.worktreePath.startsWith(await fs.realpath(path.join(f.root, "new-root")) + path.sep)).toBe(true);
});

test("new chats share an existing worktree without creating a new directory or changing project ownership", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const sibling = { ...f.thread, id: "thr_shared", title: "Another chat" };
  f.store.saveThread(sibling);
  const attached = await f.service.attach(sibling.id, record.id);
  expect(attached.worktreePath).toBe(record.worktreePath);
  expect(f.store.getThread(sibling.id)?.workspacePath).toBe(f.repo);
  expect(f.store.getWorktree(record.id)?.threadId).toBe(f.thread.id);
  expect(f.store.listWorktrees()).toHaveLength(1);
  expect(f.store.listWorktreeThreads(record.id).map(thread => thread.id).sort()).toEqual([sibling.id, f.thread.id].sort());
  f.store.deleteThread(f.thread.id);
  const restarted = new ThreadWorktreeService(f.store, runner, f.worktreeOptions);
  expect((await restarted.resolve(sibling.id)).cwd).toBe(record.worktreePath);
  expect((await restarted.listManaged())[0]?.exists).toBe(true);
});

test("a running shared chat blocks cleanup and successful cleanup resets all linked locations", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  f.store.saveThread({ ...f.thread, id: "thr_shared", title: "Shared chat" });
  await f.service.attach("thr_shared", record.id);
  f.store.saveThread({ ...f.store.getThread("thr_shared")!, status: "running" });
  expect((await f.service.listManaged())[0]?.busy).toBe(true);
  await expect(f.service.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("结束当前运行");
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("结束当前运行");
  f.store.saveThread({ ...f.store.getThread("thr_shared")!, status: "idle" });
  await Promise.all([f.service.status(f.thread.id), f.service.status("thr_shared")]);
  await f.service.cleanup({ threadId: "thr_shared", worktreeId: record.id });
  for (const id of [f.thread.id, "thr_shared"]) {
    expect(f.store.getThread(id)?.workLocation?.mode).toBe("needs_choice");
    expect(f.store.getThread(id)?.workLocation?.contextResetPending).toBe(true);
    await expect(f.service.resolve(id)).rejects.toThrow("请先选择");
  }
  await f.service.selectLocation({ threadId: "thr_shared", worktreeId: record.id, choice: "project" });
  expect((await f.service.resolve("thr_shared")).cwd).toBe(f.repo);
  expect(f.store.getThread(f.thread.id)?.workLocation?.mode).toBe("needs_choice");
});

test("unavailable worktrees and mismatched projects cannot silently become direct-edit chats", async () => {
  const f = await fixture();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  f.store.saveThread({ ...f.thread, id: "thr_wrong", workspacePath: f.root });
  await expect(f.service.attach("thr_wrong", record.id)).rejects.toThrow("不属于所选项目");
  await expect(f.service.resolve("thr_wrong")).rejects.toThrow("请先选择");
  await f.service.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id });
  f.store.saveThread({ ...f.thread, id: "thr_late" });
  await expect(f.service.attach("thr_late", record.id)).rejects.toThrow("清理或丢失");
  await expect(f.service.resolve("thr_late")).rejects.toThrow("请先选择");
  expect(f.store.getWorktree(record.id)?.state).toBe("removed");
});


test("switching branches preserves Git identity and cleanup deletes only Mori's owned branch", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await git(record.worktreePath, "checkout", "-b", "user-feature");
  await commitEdit(record.worktreePath);
  await git(f.repo, "merge", "--no-ff", "user-feature", "-m", "merge feature");
  const status = await f.service.status(f.thread.id);
  expect(status.error).toBeUndefined();
  expect(status.canClean).toBe(true);
  expect(status.location?.worktree?.checkoutBranch).toBe("user-feature");
  await f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id });
  expect(await git(f.repo, "rev-parse", "user-feature")).toBe(status.branchCommit!);
  expect((await runner.run(["git", "show-ref", "--verify", `refs/heads/${record.branchName}`], f.repo)).exitCode).not.toBe(0);
});

test("restoring a shared worktree reactivates every linked chat", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  const second = { ...f.thread, id: "thr_shared" };
  f.store.saveThread(second);
  await f.service.attach(second.id, record.id);
  await commitEdit(record.worktreePath);
  await git(f.repo, "worktree", "remove", record.worktreePath);
  await f.service.status(f.thread.id);
  await f.service.status(second.id);
  await f.service.selectLocation({ threadId: f.thread.id, worktreeId: record.id, choice: "reattach" });
  expect((await f.service.status(second.id)).location?.mode).toBe("isolated");
  expect((await f.service.resolve(second.id)).cwd).toBe(record.worktreePath);
  expect(f.store.getThread(second.id)?.workLocation?.contextResetPending).toBe(true);
});

test("stale records can be forgotten only after their directory, registration and branches are gone", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await expect(f.service.forgetManaged({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("不能移除");
  await git(f.repo, "worktree", "remove", record.worktreePath);
  await expect(f.service.forgetManaged({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("不能移除");
  await git(f.repo, "branch", "-D", record.branchName);
  expect((await f.service.listManaged())[0]?.canForget).toBe(true);
  await f.service.forgetManaged({ threadId: f.thread.id, worktreeId: record.id });
  expect(await f.service.listManaged()).toHaveLength(0);
  expect(f.store.getThread(f.thread.id)?.workLocation?.mode).toBe("needs_choice");
});

test("creation retains the detached HEAD diagnostic", async () => {
  const f = await fixture();
  await git(f.repo, "checkout", "--detach");
  const status = await f.service.create(f.thread.id);
  expect(status.error).toContain("detached HEAD");
  expect((await f.service.status(f.thread.id)).error).toContain("detached HEAD");
});

test("draft worktree binding survives reopen, empty text and legacy saves until explicitly cleared", async () => {
  const f = await fixture();
  const key = `landing:${f.repo}`;
  f.store.saveComposerDraft(key, "", [], undefined, "managed-id");
  const { store } = await openStore(f.dbPath);
  expect(store.getComposerDraft(key)?.managedWorktreeId).toBe("managed-id");
  store.saveComposerDraft(key, "resume prompt");
  expect(store.getComposerDraft(key)?.managedWorktreeId).toBe("managed-id");
  store.saveComposerDraft(key, "resume prompt", [], undefined, null);
  expect(store.getComposerDraft(key)?.managedWorktreeId).toBeUndefined();
  store.saveComposerDraft(key, "", [], undefined, null);
  expect(store.getComposerDraft(key)).toBeUndefined();
});

test("recreating a registered checkout at the same path cannot inherit its former identity", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await git(f.repo, "worktree", "remove", record.worktreePath);
  await git(f.repo, "worktree", "add", record.worktreePath, record.branchName);
  const status = await f.service.status(f.thread.id);
  expect(status.error).toContain("身份");
  await expect(f.service.cleanup({ threadId: f.thread.id, worktreeId: record.id })).rejects.toThrow("身份");
  expect(await fs.exists(record.worktreePath)).toBe(true);
});

test("a switched checkout cannot discard unmerged commits on the Mori-owned branch", async () => {
  const f = await fixture();
  const record = (await legacyCheckout(f)).location!.worktree!;
  await commitEdit(record.worktreePath);
  await git(record.worktreePath, "checkout", "-b", "already-merged", "main");
  const status = await f.service.status(f.thread.id);
  expect(status.merged).toBe("git");
  expect(status.canClean).toBe(false);
  expect(status.blockingReasons?.join()).toContain("Mori 创建的分支仍有未并入的提交");
});

function fixtureTrash(f: Awaited<ReturnType<typeof fixture>>, trashItem?: (src: string) => Promise<void>) {
  const trashed = path.join(f.root, "trash-snapshot");
  return {
    trashed,
    service: new ThreadWorktreeService(f.store, runner, {
      ...f.worktreeOptions, trashItem: trashItem ?? (async src => { await fs.rename(src, trashed); }),
    }),
  };
}

test("only actual project node_modules pass; manual recheck sees the last ignored path disappear", async () => {
  const f = await fixture();
  await fs.mkdir(path.join(f.repo, "apps", "web"), { recursive: true });
  for (const name of ["package.json", "apps/web/package.json", "bun.lock"])
    await fs.writeFile(path.join(f.repo, name), "{}\n");
  await fs.writeFile(path.join(f.repo, ".gitignore"), "node_modules/\nnode_modules-backup/\ndata/\nscratch/\n");
  await git(f.repo, "add", ".");
  await git(f.repo, "commit", "-m", "test dependency roots");
  const { service, trashed } = fixtureTrash(f);
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const at = (relative: string) => path.join(record.worktreePath, relative);
  for (const d of ["node_modules", "apps/web/node_modules", "data", "node_modules-backup", "scratch/node_modules"]) {
    await fs.mkdir(at(d), { recursive: true });
    await fs.writeFile(at(d + "/fixture"), "sample");
  }
  const previous = (await service.listManaged())[0]!;
  expect(previous.dependencyDirs?.sort()).toEqual(["apps/web/node_modules/", "node_modules/"]);
  expect(previous.protectedIgnoredFiles?.sort()).toEqual(["data/", "node_modules-backup/", "scratch/"]);
  expect(previous.canClean).toBe(false);
  // A Finder/terminal-like external change has no operation on the service itself.
  for (const d of ["data", "node_modules-backup", "scratch"]) await fs.rename(at(d), path.join(f.root, d));
  const refreshed = (await service.listManaged())[0]!;
  expect(refreshed.protectedIgnoredFiles).toEqual([]);
  expect(refreshed.canClean).toBe(true);
  await service.cleanupManaged({ threadId: f.thread.id, worktreeId: record.id });
  expect(await fs.exists(record.worktreePath)).toBe(false);
  expect(await fs.readFile(path.join(trashed, "node_modules/fixture"), "utf8")).toBe("sample");
  expect(await fs.readFile(path.join(f.root, "data/fixture"), "utf8")).toBe("sample");
  expect(await fs.exists(f.repo)).toBe(true);
});

test("force requires a fresh complete review, retains a detached commit and preserves local files in Trash", async () => {
  const f = await fixture();
  const { service, trashed } = fixtureTrash(f);
  const record = (await legacyCheckout(f, service)).location!.worktree!;
  const wt = record.worktreePath;
  await git(wt, "checkout", "--detach");
  await commitEdit(wt, "detached.txt");
  await fs.writeFile(path.join(wt, "draft.txt"), "one");
  await fs.writeFile(path.join(wt, ".gitignore"), "data/\n");
  await fs.mkdir(path.join(wt, "data"));
  for (let i = 0; i < 12; i++) await fs.writeFile(path.join(wt, "data", String(i)), "sample");
  const request = { threadId: f.thread.id, worktreeId: record.id };
  const from = calls.length;
  const review = await service.prepareManagedForceDelete(request);
  expect(review.changedFiles).toContain("draft.txt");
  expect(review.ignoredFiles).toHaveLength(13);
  expect(review.ignoredFiles).toContain("data/11");
  await fs.writeFile(path.join(wt, "draft.txt"), "two (updated externally)");
  await expect(service.forceDeleteManaged({ ...request, expectedForceReview: review.token })).rejects.toThrow("已变化");
  expect(await fs.exists(wt)).toBe(true);
  const confirmed = await service.prepareManagedForceDelete(request);
  const result = await service.forceDeleteManaged({ ...request, expectedForceReview: confirmed.token });
  expect(result.location?.worktree?.state).toBe("removed");
  expect(await fs.exists(wt)).toBe(false);
  expect(await git(f.repo, "rev-parse", "refs/heads/" + confirmed.branch)).toBe(confirmed.head);
  expect(await git(f.repo, "rev-parse", "refs/heads/" + record.branchName)).toBe(record.baseCommit);
  expect(await fs.readFile(path.join(trashed, "draft.txt"), "utf8")).toBe("two (updated externally)");
  expect(await fs.readFile(path.join(trashed, "data", "11"), "utf8")).toBe("sample");
  expect(calls.slice(from).filter(a => a.includes("--force"))).toEqual([]);
});

test("force cannot bypass a Git lock and a failed Trash request restores the original working tree", async () => {
  const f = await fixture();
  const { service } = fixtureTrash(f, async () => { throw new Error("fixture Trash denied"); });
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const request = { threadId: f.thread.id, worktreeId: record.id };
  await fs.writeFile(path.join(record.worktreePath, "file.txt"), "local draft");
  await git(f.repo, "worktree", "lock", record.worktreePath);
  await expect(service.prepareManagedForceDelete(request)).rejects.toThrow("不能强制删除");
  await git(f.repo, "worktree", "unlock", record.worktreePath);
  const review = await service.prepareManagedForceDelete(request);
  await expect(service.forceDeleteManaged({ ...request, expectedForceReview: review.token })).rejects.toThrow("fixture Trash denied");
  expect(await fs.readFile(path.join(record.worktreePath, "file.txt"), "utf8")).toBe("local draft");
  expect(await git(record.worktreePath, "rev-parse", "HEAD")).toBe(review.head);
});

test("a directory symlink named node_modules remains a protected ignored entry", async () => {
  const f = await fixture();
  for (const name of ["package.json", "bun.lock"]) await fs.writeFile(path.join(f.repo, name), "{}\n");
  await fs.writeFile(path.join(f.repo, ".gitignore"), "node_modules\n");
  await git(f.repo, "add", ".");
  await git(f.repo, "commit", "-m", "test ignored link");
  const { service } = fixtureTrash(f);
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const external = path.join(f.root, "external");
  await fs.mkdir(external);
  await fs.writeFile(path.join(external, "keep"), "outside");
  await fs.symlink(external, path.join(record.worktreePath, "node_modules"), "dir");
  const status = (await service.listManaged())[0]!;
  expect(status.canClean).toBe(false);
  expect(status.dependencyDirs).toEqual([]);
  expect(status.protectedIgnoredFiles).toEqual(["node_modules"]);
  expect(await fs.readFile(path.join(external, "keep"), "utf8")).toBe("outside");
});

test("a worktree that becomes normally deletable rejects an old force review", async () => {
  const f = await fixture();
  const { service, trashed } = fixtureTrash(f);
  const record = (await legacyCheckout(f, service)).location!.worktree!;
  await commitEdit(record.worktreePath, "merged-later.txt");
  const request = { threadId: f.thread.id, worktreeId: record.id };
  const review = await service.prepareManagedForceDelete(request);
  await git(f.repo, "merge", "--no-ff", record.branchName, "-m", "merge fixture");
  expect((await service.listManaged())[0]?.canClean).toBe(true);
  await expect(service.forceDeleteManaged({ ...request, expectedForceReview: review.token })).rejects.toThrow("普通清理");
  await expect(service.prepareManagedForceDelete(request)).rejects.toThrow("普通清理");
  expect(await fs.exists(record.worktreePath)).toBe(true);
  expect(await fs.exists(trashed)).toBe(false);
});

test("Antigravity session roles reserve only the actual worktree and prevent later reuse alongside the owner", async () => {
  const f = await fixture({ coreKind: "acp" });
  f.store.saveThread({ ...f.thread, acpAgentId: "antigravity" });
  f.store.saveThread({ ...f.thread, id: "thr_other", acpAgentId: "antigravity" });
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const physical = await fs.realpath(record.worktreePath);
  await expect(f.service.withExclusiveAntigravityRoles(f.thread.id, await fs.realpath(f.repo), async () => {})).rejects.toThrow("独占");
  let entered!: () => void, finish!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  const reserving = f.service.withExclusiveAntigravityRoles(f.thread.id, physical, commit => commit(async () => {
    entered();
    await release;
  }));
  await started;
  const attaching = f.service.attach("thr_other", record.id);
  finish();
  await reserving;
  await expect(attaching).rejects.toThrow("会话专用");
  expect((await f.service.resolve(f.thread.id)).cwd).toBe(physical);
  expect((await fs.readdir(physical)).some(name => name.startsWith("mori-antigravity"))).toBe(false);
  f.store.saveThread({ ...f.thread, id: "thr_direct", workspacePath: physical, acpAgentId: "antigravity" });
  await expect(f.service.resolve("thr_direct")).rejects.toThrow("会话专用");
  const nested = path.join(physical, "packages", "fixture");
  await fs.mkdir(nested, { recursive: true });
  f.store.saveThread({ ...f.thread, id: "thr_nested", workspacePath: nested, acpAgentId: "antigravity" });
  await expect(f.service.resolve("thr_nested")).rejects.toThrow("会话专用");
  await expect(f.service.assertAntigravityProjectAccess(nested)).rejects.toThrow("会话专用");
  const sibling = path.join(path.dirname(physical), path.basename(physical) + "-neighbor");
  await fs.mkdir(sibling);
  await expect(f.service.assertAntigravityProjectAccess(sibling)).resolves.toBeUndefined();
});

test("known Agy export conflicts leave the worktree shareable and do not remove an existing owner", async () => {
  const f = await fixture({ coreKind: "acp" });
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const physical = await fs.realpath(record.worktreePath);
  const marker = path.join(record.gitDirectory!, ANTIGRAVITY_SESSION_AGENTS_MARKER);
  const role = { id: "existing-review-role", name: "A sample role", description: "Synthetic", prompt: "Read only." };
  const agentsDir = path.join(f.repo, ".agents", "agents");
  await fs.mkdir(agentsDir, { recursive: true });
  const name = antigravityExportName(role.id);
  await fs.writeFile(path.join(agentsDir, name + ".md"), "---\nname: " + name + "\nsubagent: true\n---\nExisting");
  const exportRole = () => f.service.withExclusiveAntigravityRoles(f.thread.id, physical, commit =>
    exportAntigravityAgentFile({ projectPath: f.repo, workspacePath: physical, exclusiveWorktree: true },
      "session", role, commit));
  await expect(exportRole()).rejects.toThrow("already exists");
  expect(await fs.exists(marker)).toBe(false);

  const source = path.join(physical, "atomic-source.txt");
  const dest = path.join(physical, "atomic-dest.txt");
  await fs.writeFile(source, "source");
  await fs.writeFile(dest, "existing");
  const conflictAtCommit = () => f.service.withExclusiveAntigravityRoles(f.thread.id, physical,
    commit => commit(() => fs.link(source, dest), { atomicNoOverwrite: true }));
  await expect(conflictAtCommit()).rejects.toMatchObject({ code: "EEXIST" });
  expect(await fs.exists(marker)).toBe(false);
  expect(await fs.readFile(dest, "utf8")).toBe("existing");

  let wroteRole = false;
  await expect(f.service.withExclusiveAntigravityRoles(f.thread.id, physical,
    commit => commit(async () => { wroteRole = true; }),
    async () => {
      expect(await fs.readFile(marker, "utf8")).toBe(f.thread.id);
      throw new Error("occupied before commit");
    })).rejects.toThrow("occupied before commit");
  expect(wroteRole).toBe(false);
  expect(await fs.exists(marker)).toBe(false);

  await f.service.withExclusiveAntigravityRoles(f.thread.id, physical, commit => commit(async () => {}));
  await expect(conflictAtCommit()).rejects.toMatchObject({ code: "EEXIST" });
  expect(await fs.readFile(marker, "utf8")).toBe(f.thread.id);
});

test("removing the last Agy draft releases the worktree; an identical project-native role remains intact", async () => {
  const f = await fixture({ coreKind: "acp" });
  f.store.saveThread({ ...f.thread, acpAgentId: "antigravity" });
  f.store.saveThread({ ...f.thread, id: "thread_b", acpAgentId: "antigravity" });
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const workspacePath = await fs.realpath(record.worktreePath);
  const ctx = { projectPath: f.repo, workspacePath, exclusiveWorktree: true };
  const marker = path.join(record.gitDirectory!, ANTIGRAVITY_SESSION_AGENTS_MARKER);
  const shared = "---\nname: shared\nsubagent: true\n---\nShared project definition";
  const sharedPaths = [f.repo, workspacePath].map(base => path.join(base, ".agents", "agents", "shared.md"));
  for (const file of sharedPaths) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, shared);
  }
  const add = (id: string) => f.service.withExclusiveAntigravityRoles(f.thread.id, workspacePath, commit =>
    exportAntigravityAgentFile(ctx, "session", { id, name: id, description: "", prompt: "Review notes." }, commit));
  const drop = async (name: string) => {
    const row = (await listAntigravityAgentFiles(ctx)).agents.find(x => x.name === name)!;
    return f.service.withExclusiveAntigravityRoles(f.thread.id, workspacePath, commit =>
      mutateAntigravityAgentFile(ctx, "delete", row.ref, commit));
  };
  const first = await add("first-draft");
  const last = await add("last-draft");
  await drop(first.name);
  expect(await fs.readFile(marker, "utf8")).toBe(f.thread.id);
  await expect(f.service.attach("thread_b", record.id)).rejects.toThrow("会话专用");
  await drop(last.name);
  expect(await fs.exists(marker)).toBe(false);
  expect((await f.service.attach("thread_b", record.id)).location?.worktree?.id).toBe(record.id);
  for (const file of sharedPaths) expect(await fs.readFile(file, "utf8")).toBe(shared);
});

for (const privatePath of [".mori/agy-disabled/.agents/agents/parked.md", ".agents/agents/local-only.md"]) {
  test(`removing an Agy draft keeps the reservation while ${privatePath} remains`, async () => {
    const f = await fixture({ coreKind: "acp" });
    f.store.saveThread({ ...f.thread, id: "thread_b", acpAgentId: "antigravity" });
    const record = (await f.service.create(f.thread.id)).location!.worktree!;
    const workspacePath = await fs.realpath(record.worktreePath);
    const ctx = { projectPath: f.repo, workspacePath, exclusiveWorktree: true };
    const draft = await f.service.withExclusiveAntigravityRoles(f.thread.id, workspacePath, commit =>
      exportAntigravityAgentFile(ctx, "session", { id: "synthetic-review", name: "Review", description: "", prompt: "Review." }, commit));
    const roleFile = path.join(workspacePath, privatePath);
    await fs.mkdir(path.dirname(roleFile), { recursive: true });
    await fs.writeFile(roleFile, "---\nname: private-review\nsubagent: true\n---\nRead-only role definition");
    const row = (await listAntigravityAgentFiles(ctx)).agents.find(x => x.name === draft.name)!;
    await f.service.withExclusiveAntigravityRoles(f.thread.id, workspacePath, commit =>
      mutateAntigravityAgentFile(ctx, "delete", row.ref, commit));
    expect(await fs.exists(draft.filePath)).toBe(false);
    expect(await fs.exists(roleFile)).toBe(true);
    await expect(f.service.attach("thread_b", record.id)).rejects.toThrow("会话专用");
  });
}

test("restoring the last parked Agy project role releases a provably shared checkout", async () => {
  const f = await fixture({ coreKind: "acp" });
  f.store.saveThread({ ...f.thread, id: "thread_b", acpAgentId: "antigravity" });
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const workspacePath = await fs.realpath(record.worktreePath);
  const accountDir = path.join(f.root, "synthetic-account");
  await fs.mkdir(accountDir);
  const ctx = { projectPath: f.repo, workspacePath, exclusiveWorktree: true, accountDir, accountId: "fake-agy" };
  const rel = path.join(".agents", "agents", "shared.md");
  const shared = "---\nname: project-reader\nsubagent: true\n---\nShared project definition";
  for (const root of [f.repo, workspacePath]) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), shared);
  }
  const row = (await listAntigravityAgentFiles(ctx)).agents.find(x => x.filePath === path.join(workspacePath, rel))!;
  expect(row.canDisable).toBe(true);
  const parked = await f.service.withExclusiveAntigravityRoles(f.thread.id, workspacePath, commit =>
    mutateAntigravityAgentFile(ctx, "disable", row.ref, commit));
  const dormant = (await listAntigravityAgentFiles(ctx)).agents.find(x => x.filePath === parked.filePath)!;
  expect(dormant.canRestore).toBe(true);
  await f.service.withExclusiveAntigravityRoles(f.thread.id, workspacePath, commit =>
    mutateAntigravityAgentFile(ctx, "restore", dormant.ref, commit));
  expect(await fs.readFile(path.join(workspacePath, rel), "utf8")).toBe(shared);
  expect(await fs.exists(path.join(record.gitDirectory!, ANTIGRAVITY_SESSION_AGENTS_MARKER))).toBe(false);
  expect((await f.service.attach("thread_b", record.id)).location?.worktree?.id).toBe(record.id);
});

async function listGitLooseObjects(repo: string): Promise<string[]> {
  const objectsDir = path.join(repo, ".git", "objects");
  const dirs = await fs.readdir(objectsDir);
  const files: string[] = [];
  for (const entry of dirs) {
    if (!/^[0-9a-f]{2}$/.test(entry)) continue;
    for (const file of await fs.readdir(path.join(objectsDir, entry))) {
      files.push(`${entry}/${file}`);
    }
  }
  return files.sort();
}

test("squash merge is recognized as content-merged without writing to .git/objects and enables clean removal", async () => {
  const f = await fixture();
  const created = await legacyCheckout(f);
  const record = created.location!.worktree!;

  await fs.writeFile(path.join(record.worktreePath, "feature.txt"), "hello world\n");
  await git(record.worktreePath, "add", "feature.txt");
  await git(record.worktreePath, "commit", "-m", "feat: add feature");

  // Squash-merge into main (breaks ancestor lineage)
  await git(f.repo, "merge", "--squash", record.branchName);
  await git(f.repo, "commit", "-m", "feat: add feature (squash)");

  const objectsBefore = await listGitLooseObjects(f.repo);
  const status = await f.service.status(f.thread.id);
  const objectsAfter = await listGitLooseObjects(f.repo);

  expect(objectsAfter).toEqual(objectsBefore);
  expect(status.merged).toBe("content");
  expect(status.canClean).toBe(true);
  expect(status.blockingReasons).toEqual([]);

  const cleaned = await f.service.cleanupManaged({
    threadId: f.thread.id,
    worktreeId: record.id,
    expectedBranchCommit: status.branchCommit,
    expectedTargetCommit: status.targetCommit,
  });
  expect(cleaned.location?.worktree?.state).toBe("removed");
  expect(await fs.exists(record.worktreePath)).toBe(false);
});

test("content merge check is byte-exact and never misclassifies whitespace-only string differences (Orca #67115)", async () => {
  const f = await fixture();
  const created = await f.service.create(f.thread.id);
  const record = created.location!.worktree!;

  // Branch changes text to "A B" while main independently commits "AB"
  await fs.writeFile(path.join(record.worktreePath, "label.txt"), 'const s = "A B";\n');
  await git(record.worktreePath, "add", "label.txt");
  await git(record.worktreePath, "commit", "-m", "feat: label with space");

  await fs.writeFile(path.join(f.repo, "label.txt"), 'const s = "AB";\n');
  await git(f.repo, "add", "label.txt");
  await git(f.repo, "commit", "-m", "feat: label without space");

  const status = await f.service.status(f.thread.id);
  expect(status.merged).toBe("unmerged");
  expect(status.canClean).toBe(false);
});

test("missing worktree with unmerged Mori branch exposes canDiscardMissing and cleans registration + branch safely", async () => {
  const f = await fixture();
  const created = await legacyCheckout(f);
  const record = created.location!.worktree!;
  await commitEdit(record.worktreePath, "unmerged.txt");

  // Simulate external deletion of the worktree directory (prunable state)
  await fs.rm(record.worktreePath, { recursive: true, force: true });

  const status = (await f.service.listManaged()).find((item) => item.record.id === record.id)!;
  expect(status.exists).toBe(false);
  expect(status.merged).toBe("unmerged");
  expect(status.canClean).toBe(false);
  expect(status.canForget).toBe(false);
  expect(status.canDiscardMissing).toBe(true);

  const discarded = await f.service.discardMissingManaged({
    threadId: f.thread.id,
    worktreeId: record.id,
    expectedBranchCommit: status.branchCommit,
  });
  expect(discarded.location?.worktree?.state).toBe("removed");
  expect(await runner.run(["git", "rev-parse", "--verify", `refs/heads/${record.branchName}`], f.repo)).toMatchObject({
    exitCode: 128,
  });
});

test("archive survives restart and restores staged, unstaged and untracked work without merging", async () => {
  const f = await fixture();
  const { service, trashed } = fixtureTrash(f);
  const record = (await legacyCheckout(f, service)).location!.worktree!;
  const wt = record.worktreePath;
  await commitEdit(wt);
  await fs.writeFile(path.join(wt, "file.txt"), "staged");
  await git(wt, "add", "file.txt");
  await fs.writeFile(path.join(wt, "file.txt"), "unstaged");
  await fs.unlink(path.join(wt, "change.txt"));
  await fs.writeFile(path.join(wt, "new file-测试"), Buffer.from([0, 1, 255]));
  const before = await git(wt, "status", "--porcelain=v1", "-z");
  const head = await git(wt, "rev-parse", "HEAD");
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: head };
  const archived = await service.archiveManaged(request);
  expect(archived.canRestore).toBe(true);
  expect(archived.location?.mode).toBe("needs_choice");
  expect(await fs.exists(wt)).toBe(false);
  expect(await git(f.repo, "rev-parse", record.branchName)).toBe(head);
  expect(await git(f.repo, "rev-parse", "HEAD")).toBe(record.baseCommit);
  await fs.rm(trashed, { recursive: true });
  const { store } = await openStore(f.dbPath);
  const restarted = new ThreadWorktreeService(store, runner, f.worktreeOptions);
  const snapshot = (await restarted.listManaged())[0]!.record.snapshot!;
  expect(await git(f.repo, "rev-parse", snapshot.ref)).toBe(snapshot.commit);
  const restored = await restarted.restoreManaged({ ...request, expectedSnapshot: snapshot.commit });
  expect(restored.location?.mode).toBe("isolated");
  expect((await restarted.resolve(f.thread.id)).cwd).toBe(wt);
  expect(await git(wt, "status", "--porcelain=v1", "-z")).toBe(before);
  expect(await git(wt, "show", ":file.txt")).toBe("staged");
  expect(await fs.readFile(path.join(wt, "file.txt"), "utf8")).toBe("unstaged");
  expect(await fs.readFile(path.join(wt, "new file-测试"))).toEqual(Buffer.from([0, 1, 255]));
  expect(await git(wt, "branch", "--show-current")).toBe(record.branchName);
});

test("artifact cleanup only removes verified output and preserves dirty and ignored user files", async () => {
  const f = await fixture();
  for (const name of ["package.json", "bun.lock", "pubspec.yaml"]) await fs.writeFile(path.join(f.repo, name), "{}");
  await fs.writeFile(path.join(f.repo, ".gitignore"), "node_modules/\ndist/\nbuild/\n.dart_tool/\n.env\n*.tsbuildinfo\n");
  await git(f.repo, "add", ".");
  await git(f.repo, "commit", "-m", "artifacts");
  const { service, trashed } = fixtureTrash(f);
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const wt = record.worktreePath;
  for (const dir of ["node_modules", "dist", "build", ".dart_tool", "unknown/dist"]) {
    await fs.mkdir(path.join(wt, dir), { recursive: true });
    await fs.writeFile(path.join(wt, dir, "generated"), "test");
  }
  for (const file of [".env", "build/.env", "tsconfig.tsbuildinfo", "draft"]) await fs.writeFile(path.join(wt, file), "test");
  const status = await service.status(f.thread.id);
  expect(status.canCleanArtifacts).toBe(true);
  expect(status.canArchive).toBe(false);
  expect(status.buildOutputs).toEqual([".dart_tool/", "dist/", "tsconfig.tsbuildinfo"]);
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: record.baseCommit };
  await expect(service.archiveManaged(request)).rejects.toThrow("无法归档");
  await expect(service.cleanManagedArtifacts({ ...request, expectedArtifacts: ["../"] })).rejects.toThrow("变化");
  const next = await service.cleanManagedArtifacts({ ...request, expectedArtifacts: [...status.dependencyDirs!, ...status.buildOutputs!] });
  expect(next.canCleanArtifacts).toBe(false);
  expect(await fs.exists(path.join(trashed, "node_modules/generated"))).toBe(true);
  for (const file of [".env", "build/.env", "draft", "unknown/dist/generated"])
    expect(await fs.readFile(path.join(wt, file), "utf8")).toBe("test");
});

test("archive protects shared, busy, locked and stale worktrees and rolls back a Trash failure", async () => {
  const f = await fixture();
  const { service } = fixtureTrash(f, async () => { throw new Error("trash refused"); });
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: record.baseCommit };
  await fs.writeFile(path.join(record.worktreePath, "draft"), "keep");
  await expect(service.archiveManaged({ ...request, expectedBranchCommit: "old" })).rejects.toThrow("无法归档");
  await git(f.repo, "worktree", "lock", record.worktreePath);
  await expect(service.archiveManaged(request)).rejects.toThrow("无法归档");
  await git(f.repo, "worktree", "unlock", record.worktreePath);
  await expect(service.archiveManaged(request)).rejects.toThrow("trash refused");
  expect(f.store.getWorktree(record.id)?.state).toBe("active");
  expect(await git(f.repo, "for-each-ref", "refs/mori/snapshots/")).toBe("");
  f.store.saveThread({ ...f.thread, id: "other" });
  await service.attach("other", record.id);
  await expect(service.archiveManaged(request)).rejects.toThrow("无法归档");
  f.store.saveThread({ ...f.store.getThread("other")!, status: "running" });
  await expect(service.archiveManaged(request)).rejects.toThrow("结束当前运行");
  expect(await fs.readFile(path.join(record.worktreePath, "draft"), "utf8")).toBe("keep");
}, 15000);

test("restore refuses collisions and never rewinds a branch advanced after archive", async () => {
  const f = await fixture();
  const { service } = fixtureTrash(f);
  const record = (await legacyCheckout(f, service)).location!.worktree!;
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: record.baseCommit };
  await fs.writeFile(path.join(record.worktreePath, "draft"), "restore me");
  const snapshot = (await service.archiveManaged(request)).location!.worktree!.snapshot!;
  const restore = { ...request, expectedSnapshot: snapshot.commit };
  await expect(service.restoreManaged({ ...restore, expectedSnapshot: "old" })).rejects.toThrow("快照已变化");
  await fs.mkdir(record.worktreePath);
  await expect(service.restoreManaged(restore)).rejects.toThrow("占用");
  await fs.rmdir(record.worktreePath);
  await commitEdit(f.repo);
  const advanced = await git(f.repo, "rev-parse", "HEAD");
  await git(f.repo, "update-ref", "refs/heads/" + record.branchName, advanced);
  const result = await service.restoreManaged(restore);
  expect(result.location?.worktree?.checkoutBranch).toBe("");
  expect(await git(f.repo, "rev-parse", record.branchName)).toBe(advanced);
  expect(await git(record.worktreePath, "rev-parse", "HEAD")).toBe(record.baseCommit);
  expect(await fs.readFile(path.join(record.worktreePath, "draft"), "utf8")).toBe("restore me");
}, 15000);

test("merged builds can be cleaned, failed artifact removal restores outputs and embedded repositories stay protected", async () => {
  const f = await fixture();
  for (const name of ["package.json", "bun.lock"]) await fs.writeFile(path.join(f.repo, name), "{}");
  await fs.writeFile(path.join(f.repo, ".gitignore"), "dist/\n*.tsbuildinfo\n");
  await git(f.repo, "add", ".");
  await git(f.repo, "commit", "-m", "build settings");
  const { service } = fixtureTrash(f, async () => { throw new Error("trash refused"); });
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const dir = path.join(record.worktreePath, "dist");
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, "bundle.js"), "output");
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: record.baseCommit };
  expect((await service.status(f.thread.id)).canClean).toBe(true);
  await expect(service.cleanManagedArtifacts({ ...request, expectedArtifacts: ["dist/"] })).rejects.toThrow("trash refused");
  expect(await fs.readFile(path.join(dir, "bundle.js"), "utf8")).toBe("output");
  await fs.mkdir(path.join(dir, ".git"));
  expect((await service.status(f.thread.id)).canClean).toBe(false);
  await fs.rmdir(path.join(dir, ".git"));
  const retry = fixtureTrash(f);
  await retry.service.cleanupManaged(request);
  expect(await fs.exists(record.worktreePath)).toBe(false);
  expect(await fs.readFile(path.join(retry.trashed, "dist/bundle.js"), "utf8")).toBe("output");
}, 15000);

test("archive excludes rebuildable outputs, keeps a detached commit and rejects a missing snapshot", async () => {
  const f = await fixture();
  for (const name of ["package.json", "bun.lock"]) await fs.writeFile(path.join(f.repo, name), "{}");
  await fs.writeFile(path.join(f.repo, ".gitignore"), "dist/\nnode_modules/\n");
  await git(f.repo, "add", ".");
  await git(f.repo, "commit", "-m", "project");
  const { service } = fixtureTrash(f);
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const wt = record.worktreePath;
  await git(wt, "checkout", "--detach");
  await commitEdit(wt, "experiment");
  const head = await git(wt, "rev-parse", "HEAD");
  for (const dir of ["dist", "node_modules"]) {
    await fs.mkdir(path.join(wt, dir));
    await fs.writeFile(path.join(wt, dir, "output"), "generated");
  }
  const request = { threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: head };
  const snapshot = (await service.archiveManaged(request)).location!.worktree!.snapshot!;
  expect(await git(f.repo, "ls-tree", "-r", "--name-only", snapshot.ref)).not.toContain("output");
  await git(f.repo, "update-ref", "-d", snapshot.ref, snapshot.commit);
  const restore = { ...request, expectedSnapshot: snapshot.commit };
  await expect(service.restoreManaged(restore)).rejects.toThrow();
  expect(await fs.exists(wt)).toBe(false);
  await git(f.repo, "update-ref", snapshot.ref, snapshot.commit);
  expect((await service.restoreManaged(restore)).branchCommit).toBe(head);
  expect(await fs.exists(path.join(wt, "node_modules"))).toBe(false);
  expect(await fs.readFile(path.join(wt, "experiment"), "utf8")).toBe("changed\n");
}, 15000);

test("deleteArchivedManaged deletes the snapshot ref, removes the record, keeps branches and handles missing snapshots", async () => {
  const f = await fixture();
  let trashSeq = 0;
  const { service } = fixtureTrash(f, async src => {
    await fs.rename(src, path.join(f.root, `trash-${++trashSeq}`));
  });
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const wt = record.worktreePath;
  await commitEdit(wt, "feature.txt");
  const head = await git(wt, "rev-parse", "HEAD");
  await service.createBranch({ threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: head }, "feature/keep-me");
  await fs.writeFile(path.join(wt, "draft.txt"), "discardable draft");

  const archived = await service.archiveManaged({
    threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: head,
  });
  const snapshot = archived.location!.worktree!.snapshot!;
  expect(archived.canRestore).toBe(true);
  expect(archived.canDeleteArchived).toBe(true);

  const deleteReq = { threadId: f.thread.id, worktreeId: record.id, expectedSnapshot: snapshot.commit };
  await expect(service.deleteArchivedManaged({ ...deleteReq, expectedSnapshot: "stale" })).rejects.toThrow("快照已变化");

  // Refuse deletion when checkout path is occupied.
  await fs.mkdir(wt);
  await expect(service.deleteArchivedManaged(deleteReq)).rejects.toThrow("占用");
  await fs.rmdir(wt);

  // Refuse deletion if snapshot ref was tampered to another commit.
  await git(f.repo, "update-ref", snapshot.ref, head);
  await expect(service.deleteArchivedManaged(deleteReq)).rejects.toThrow("快照已变化");
  await git(f.repo, "update-ref", snapshot.ref, snapshot.commit);

  // Successful archive deletion removes snapshot ref and managed entry while keeping the user branch and thread.
  const deleted = await service.deleteArchivedManaged(deleteReq);
  expect(deleted.location?.worktree?.state).toBe("removed");
  expect(deleted.location?.worktree?.snapshot).toBeUndefined();
  expect(deleted.canRestore).toBeFalsy();
  expect(deleted.canDeleteArchived).toBeFalsy();
  expect(await git(f.repo, "for-each-ref", "refs/mori/snapshots/")).toBe("");
  expect(await git(f.repo, "rev-parse", "feature/keep-me")).toBe(head);
  expect((await service.listManaged()).map(item => item.record.id)).not.toContain(record.id);
  expect(f.store.getThread(f.thread.id)?.workLocation?.mode).toBe("needs_choice");

  // Also allow deleting an archived record whose snapshot ref was already removed externally.
  const second = (await service.selectLocation({
    threadId: f.thread.id, choice: "new_worktree", worktreeId: record.id,
  })).location!.worktree!;
  const secondArchived = await service.archiveManaged({
    threadId: f.thread.id, worktreeId: second.id, expectedBranchCommit: second.baseCommit,
  });
  const secondSnapshot = secondArchived.location!.worktree!.snapshot!;
  await git(f.repo, "update-ref", "-d", secondSnapshot.ref, secondSnapshot.commit);
  const broken = (await service.listManaged()).find(item => item.record.id === second.id)!;
  expect(broken.canRestore).toBeFalsy();
  expect(broken.canDeleteArchived).toBe(true);
  expect(broken.error).toContain("恢复快照已不存在");
  await service.deleteArchivedManaged({
    threadId: f.thread.id, worktreeId: second.id, expectedSnapshot: secondSnapshot.commit,
  });
  expect((await service.listManaged()).map(item => item.record.id)).not.toContain(second.id);
}, 15000);

test("lossy Git attributes cannot silently change untracked work during archive", async () => {
  const f = await fixture();
  const { service } = fixtureTrash(f);
  const record = (await service.create(f.thread.id)).location!.worktree!;
  const wt = record.worktreePath;
  await fs.writeFile(path.join(wt, ".gitattributes"), "*.txt text eol=lf\n");
  await fs.writeFile(path.join(wt, "important.txt"), "one\r\ntwo\r\n");
  await expect(service.archiveManaged({
    threadId: f.thread.id, worktreeId: record.id, expectedBranchCommit: record.baseCommit,
  })).rejects.toThrow("无法原样恢复");
  expect(await fs.readFile(path.join(wt, "important.txt"), "utf8")).toBe("one\r\ntwo\r\n");
  expect(await git(f.repo, "for-each-ref", "refs/mori/snapshots/")).toBe("");
});

test("creating a branch on demand keeps detached commits, unstaged changes and the user's branch after cleanup", async () => {
  const f = await fixture();
  const { worktreePath: wt, location } = await f.service.create(f.thread.id);
  await commitEdit(wt);
  const head = await git(wt, "rev-parse", "HEAD");
  const request = { threadId: f.thread.id, worktreeId: location!.worktree!.id, expectedBranchCommit: head };
  await fs.writeFile(path.join(wt, "file.txt"), "pending");
  await expect(f.service.createBranch({ ...request, expectedBranchCommit: "stale" }, "topic")).rejects.toThrow("变化");
  await expect(f.service.createBranch(request, "main")).rejects.toThrow();
  const next = await f.service.createBranch(request, "feature/topic");
  expect(next.location?.worktree?.checkoutBranch).toBe("feature/topic");
  expect(next.location?.worktree?.branchName).toBe("");
  expect(await git(wt, "rev-parse", "HEAD")).toBe(head);
  expect(next.changedFiles).toEqual(["file.txt"]);
  await git(wt, "restore", "file.txt");
  await git(f.repo, "merge", "--ff-only", "feature/topic");
  await f.service.cleanupManaged(request);
  expect(await git(f.repo, "rev-parse", "feature/topic")).toBe(head);
}, 15000);

test("pinning after the Git move rolls back automatic archive, then unpinning creates a recoverable snapshot", async () => {
  const f = await fixture();
  const settings = new WorktreeSettingsStore(f.db, f.worktreeOptions.rootPath());
  settings.initialize();
  const record = (await f.service.create(f.thread.id)).location!.worktree!;
  const wt = record.worktreePath;
  const trash = path.join(f.root, "trash");
  const local = path.join(wt, "uncommitted.txt");
  await fs.writeFile(local, "local work");
  let pinDuringMove = true;
  const service = new ThreadWorktreeService(f.store, runner, {
    ...f.worktreeOptions,
    trashItem: src => fs.rename(src, trash),
    assertIdle: async () => {
      if (pinDuringMove && !await fs.exists(wt)) settings.setThreadFlag(f.thread.id, "pinned", true);
    },
  });
  const retention = new WorktreeRetention({
    settings: () => settings.get(), sidebar: () => settings.sidebar(),
    records: () => f.store.listWorktreesForRetention(),
    archive: async (item, guard) => {
      await service.archiveManaged({ threadId: item.threadId, worktreeId: item.id }, guard);
    },
  });
  settings.migrateSidebar([f.thread.id]);
  settings.setThreadFlag(f.thread.id, "archived", true);
  await retention.request();
  expect(retention.failures.size).toBe(0);
  expect(await fs.exists(wt)).toBe(true);
  settings.setThreadFlag(f.thread.id, "pinned", false);
  const draft = "landing:" + f.repo;
  f.store.saveComposerDraft(draft, "", [], undefined, record.id);
  await retention.request();
  expect(retention.failures.size).toBe(0);
  expect(settings.sidebar()?.pinned).toEqual([]);
  expect(f.store.listWorktreesForRetention()).toEqual([]);
  f.store.deleteComposerDraft(draft);
  await retention.request();
  expect(retention.failures.get(record.id)).toContain("保留条件已变化");
  expect(await fs.readFile(local, "utf8")).toBe("local work");
  expect(await git(f.repo, "for-each-ref", "refs/mori/snapshots")).toBe("");
  expect(f.store.getWorktree(record.id)?.state).toBe("active");
  expect(await fs.exists(trash)).toBe(false);

  pinDuringMove = false;
  settings.setThreadFlag(f.thread.id, "pinned", false);
  await retention.request();
  expect([...retention.failures.values()]).toEqual([]);
  expect(await fs.exists(wt)).toBe(false);
  const archived = f.store.getThread(f.thread.id)!;
  expect(archived.title).toBe(f.thread.title);
  expect(archived.workLocation?.mode).toBe("needs_choice");
  expect((await service.status(f.thread.id)).canRestore).toBe(true);
  const snapshot = f.store.getWorktree(record.id)!.snapshot!;
  await service.restoreManaged({ threadId: f.thread.id, worktreeId: record.id, expectedSnapshot: snapshot.commit });
  settings.setThreadFlag(f.thread.id, "archived", false);
  f.store.markThreadReopened(f.thread.id);
  await retention.request();
  expect(await fs.readFile(local, "utf8")).toBe("local work");
  expect(await git(wt, "branch", "--show-current")).toBe("");
}, 20000);

test("review scope includes detached commits and local files when the project branch advances", async () => {
  const f = await fixture();
  const { worktreePath } = await f.service.create(f.thread.id);
  const { worktreePlan } = await f.service.resolve(f.thread.id);
  await commitEdit(worktreePath, "detached.txt");
  await commitEdit(f.repo, "only-in-project.txt");
  await fs.writeFile(path.join(worktreePath, "untracked.txt"), "pending");
  const review = new GitWorktreeService(runner);
  expect((await review.changedFiles(worktreePlan)).sort()).toEqual(["detached.txt", "untracked.txt"]);
  expect(await git(worktreePath, "status", "--porcelain")).toBe("?? untracked.txt");
});
