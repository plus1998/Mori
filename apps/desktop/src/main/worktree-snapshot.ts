import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandRunner } from "@eco/workspace";
import type { WorktreeSnapshot } from "../shared/thread-worktree";
import { readCleanupFiles } from "./worktree-cleanup-files";

async function git(runner: CommandRunner, cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const result = await runner.run(["git", "-c", "core.hooksPath=" + os.devNull, ...args], cwd, {
    env: { GIT_NO_REPLACE_OBJECTS: "1", ...env },
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || "Git 快照操作失败：" + args[0]);
  return result.stdout.trimEnd();
}

async function fileDigest(file: string) {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink()) return "link:" + await fs.readlink(file);
  if (!stat.isFile()) throw new Error("快照无法保存特殊文件：" + file);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

// Git filters and line-ending conversions can be lossy. Check actual checkout bytes
// for the changed files before trusting the snapshot as the only copy.
async function verifyChangedFiles(
  runner: CommandRunner, cwd: string, temp: string, env: NodeJS.ProcessEnv, entries: string[], changed: string[],
) {
  const pending = new Set(changed);
  const paths = entries.map(line => line.slice(line.indexOf("\t") + 1)).filter(file => file && pending.has(file));
  const prefix = path.join(temp, "preview") + path.sep;
  for (let i = 0; i < paths.length; i += 64) {
    const batch = paths.slice(i, i + 64);
    await git(runner, cwd, ["checkout-index", "--prefix=" + prefix, "--", ...batch], env);
    for (const file of batch) {
      if (await fileDigest(path.join(cwd, file)) !== await fileDigest(path.join(prefix, file)))
        throw new Error("Git 转换后无法原样恢复文件：" + file);
    }
  }
}

// Preserve the real index, including staged changes later edited or deleted in the checkout.
async function captureTrees(runner: CommandRunner, cwd: string, preview = false) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-snapshot-"));
  const env = { GIT_INDEX_FILE: path.join(temp, "index") };
  try {
    const files = await readCleanupFiles(runner, cwd);
    if (files.protectedIgnoredFiles.length)
      throw new Error("工作树含快照无法保存的忽略项：" + files.protectedIgnoredFiles.join("、"));
    const flags = await git(runner, cwd, ["ls-files", "-v", "-z"]);
    if (flags.split("\0").some(line => line && !line.startsWith("H ")))
      throw new Error("工作树有冲突、稀疏检出或隐藏改动，请先处理。");
    const indexTree = await git(runner, cwd, ["write-tree"]);
    await git(runner, cwd, ["read-tree", indexTree], env);
    await git(runner, cwd, ["add", "-A", "--", "."], env);
    const staged = await git(runner, cwd, ["ls-files", "--stage", "-z"], env);
    const entries = staged.split("\0");
    if (entries.some(line => line.startsWith("160000 ")))
      throw new Error("工作树包含嵌套仓库，无法完整归档。");
    if (preview) await verifyChangedFiles(runner, cwd, temp, env, entries, files.changedFiles);
    const workTree = await git(runner, cwd, ["write-tree"], env);
    return { indexTree, workTree };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

export async function createWorktreeSnapshot(runner: CommandRunner, cwd: string, id: string, head: string) {
  const { indexTree, workTree } = await captureTrees(runner, cwd, true);
  const commitTree = (tree: string, parent: string, message: string) =>
    git(runner, cwd, ["-c", "user.name=Mori", "-c", "user.email=mori@localhost",
      "commit-tree", tree, "-p", parent, "-m", message]);
  const indexCommit = await commitTree(indexTree, head, "Mori worktree index");
  const commit = await commitTree(workTree, indexCommit, "Mori worktree snapshot");
  const ref = "refs/mori/snapshots/" + id + "/" + randomUUID();
  await git(runner, cwd, ["update-ref", "--no-deref", ref, commit, "0".repeat(commit.length)]);
  return { ref, commit, head, indexTree, workTree, createdAt: new Date().toISOString() };
}

export async function verifySnapshotRef(runner: CommandRunner, cwd: string, id: string, snapshot: WorktreeSnapshot) {
  if (!snapshot.ref.startsWith("refs/mori/snapshots/" + id + "/"))
    throw new Error("恢复快照与工作树不匹配。");
  const ref = snapshot.ref;
  const result = await git(runner, cwd, ["rev-parse", ref, ref + "^^", ref + "^^{tree}", ref + "^{tree}"]);
  if (result !== [snapshot.commit, snapshot.head, snapshot.indexTree, snapshot.workTree].join("\n"))
    throw new Error("恢复快照已变化，不能继续。");
}

export async function verifySnapshotCheckout(runner: CommandRunner, cwd: string, snapshot: WorktreeSnapshot) {
  const current = await captureTrees(runner, cwd);
  if (current.indexTree !== snapshot.indexTree || current.workTree !== snapshot.workTree ||
      await git(runner, cwd, ["rev-parse", "HEAD"]) !== snapshot.head)
    throw new Error("工作树与快照不一致，请刷新后重新操作。");
}

// Only called in a newly created, empty --no-checkout worktree.
export async function populateSnapshot(runner: CommandRunner, cwd: string, snapshot: WorktreeSnapshot) {
  await git(runner, cwd, ["read-tree", "-u", "--reset", snapshot.workTree]);
  await git(runner, cwd, ["read-tree", snapshot.indexTree]);
  await verifySnapshotCheckout(runner, cwd, snapshot);
}
