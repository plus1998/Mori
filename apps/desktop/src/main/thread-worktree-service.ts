import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandRunner, WorktreePlan } from "@eco/workspace";
import type { ThreadSummary } from "../shared/ipc";
import { ANTIGRAVITY_SESSION_AGENTS_MARKER } from "../shared/antigravity-agent-management";
import { canReleaseAntigravitySessionRoles, type AntigravityRoleWriteGuard } from "./antigravity-agent-files";
import { forceReviewFiles, hasWorktreeSubmodules, readCleanupFiles, trashBuildArtifacts } from "./worktree-cleanup-files";
import { createWorktreeSnapshot, populateSnapshot, verifySnapshotCheckout, verifySnapshotRef } from "./worktree-snapshot";
import type {
  ThreadWorkLocation,
  ThreadWorkLocationRequest,
  ThreadWorktreeActionRequest,
  ThreadWorktreeRecord,
  ThreadWorktreeStatus,
  ManagedWorktree,
  ManagedWorktreeForceReview,
} from "../shared/thread-worktree";

interface WorktreeStore {
  getThread(id: string): ThreadSummary | undefined;
  saveThreadWorkLocation(id: string, location: ThreadWorkLocation): void;
  getWorktree(id: string): ThreadWorktreeRecord | undefined;
  listWorktrees(): ThreadWorktreeRecord[];
  saveWorktree(record: ThreadWorktreeRecord): void;
  listWorktreeThreads(worktreeId: string): ThreadSummary[];
}
interface Registration {
  head?: string;
  path: string;
  branch?: string;
  locked: boolean;
}

/** Only manages recorded worktrees. Snapshots use private Git refs and never advance a development branch. */
export class ThreadWorktreeService {
  private readonly pending = new Map<string, Promise<void>>();
  constructor(
    private readonly store: WorktreeStore,
    private readonly runner: CommandRunner,
    private readonly options: {
      rootPath: () => string;
      trashItem?: (absolutePath: string) => Promise<void>;
      assertIdle?: (id: string) => Promise<void>;
    },
  ) {}

  private async exclusive<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(id) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.pending.set(id, current);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.pending.get(id) === current) this.pending.delete(id);
    }
  }

  private exclusiveThread<T>(threadId: string, task: () => Promise<T>, ownerId?: string): Promise<T> {
    const owner = ownerId ?? this.store.getThread(threadId)?.workLocation?.worktree?.threadId;
    const keys = [...new Set([threadId, ...(owner ? [owner] : [])])].sort();
    const lock = (index: number): Promise<T> => index === keys.length
      ? task() : this.exclusive(keys[index]!, () => lock(index + 1));
    return lock(0);
  }

  private thread(id: string): ThreadSummary {
    const thread = this.store.getThread(id);
    if (!thread) throw new Error("找不到该对话。");
    return thread;
  }
  private async git(cwd: string, args: string[]): Promise<string> {
    const result = await this.runner.run(["git", ...args], cwd);
    if (result.exitCode !== 0)
      throw new Error(
        result.stderr.trim() || result.stdout.trim() || `git ${args.join(" ")} failed (${result.exitCode})`,
      );
    return result.stdout.trim();
  }
  private save(threadId: string, location: ThreadWorkLocation): void {
    this.store.saveThreadWorkLocation(threadId, location);
  }
  private async repository(workspace: string): Promise<string> {
    await this.git(workspace, ["rev-parse", "--show-toplevel"]);
    const common = await this.git(workspace, ["rev-parse", "--git-common-dir"]);
    return fs.realpath(path.resolve(workspace, common));
  }
  private async repositoryRoot(workspace: string): Promise<string> {
    return fs.realpath(await this.git(workspace, ["rev-parse", "--show-toplevel"]));
  }
  private async registrations(workspace: string): Promise<Registration[]> {
    const result = await this.runner.run(["git", "worktree", "list", "--porcelain", "-z"], workspace);
    if (result.exitCode !== 0) throw new Error(result.stderr || "无法核验工作树列表。");
    const entries: Registration[] = [];
    let current: Registration | undefined;
    for (const field of result.stdout.split("\0")) {
      if (field.startsWith("worktree ")) {
        current = { path: path.resolve(field.slice(9)), locked: false };
        entries.push(current);
      } else if (current && field.startsWith("HEAD ")) current.head = field.slice(5);
      else if (current && field.startsWith("branch ")) current.branch = field.slice(7);
      else if (current && (field === "locked" || field.startsWith("locked "))) current.locked = true;
    }
    return entries;
  }
  private async present(file: string): Promise<boolean> {
    try {
      await fs.lstat(file);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }
  private async commit(workspace: string, ref: string): Promise<string | undefined> {
    const result = await this.runner.run(
      ["git", "rev-parse", "--verify", "--quiet", `${ref}^{commit}`],
      workspace,
    );
    if (result.exitCode === 1) return undefined;
    if (result.exitCode !== 0) throw new Error(result.stderr || `无法读取 ${ref}`);
    return result.stdout.trim();
  }
  private ownedCommit(record: ThreadWorktreeRecord) {
    return record.branchName ? this.commit(record.workspacePath, `refs/heads/${record.branchName}`) : undefined;
  }
  private async tree(workspace: string, ref: string): Promise<string | undefined> {
    const result = await this.runner.run(
      ["git", "rev-parse", "--verify", "--quiet", `${ref}^{tree}`],
      workspace,
    );
    if (result.exitCode === 1) return undefined;
    if (result.exitCode !== 0) throw new Error(result.stderr || `无法读取 ${ref} 的目录树`);
    return result.stdout.trim();
  }
  private async ancestor(workspace: string, commit: string, target: string): Promise<boolean> {
    const result = await this.runner.run(["git", "merge-base", "--is-ancestor", commit, target], workspace);
    if (result.exitCode === 0) return true;
    if (result.exitCode === 1) return false;
    throw new Error(result.stderr || "无法核验提交包含关系。");
  }
  /**
   * Byte-exact tree-equivalence check for squash / rebase / cherry-pick / patch merges.
   * Uses a temporary GIT_OBJECT_DIRECTORY so the user's .git/objects is never mutated.
   * Never falls back to whitespace-insensitive `git cherry`.
   */
  private async contentMerged(
    workspace: string,
    repositoryPath: string,
    commit: string,
    target: string,
  ): Promise<boolean> {
    const targetTree = await this.tree(workspace, target);
    if (!targetTree) return false;
    const tmpObjDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-merge-tree-"));
    try {
      const result = await this.runner.run(
        ["git", "merge-tree", "--write-tree", "--no-messages", target, commit],
        workspace,
        {
          env: {
            GIT_OBJECT_DIRECTORY: tmpObjDir,
            GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(repositoryPath, "objects"),
          },
        },
      );
      if (result.exitCode !== 0) return false;
      const mergedTree = result.stdout.trim().split(/\r?\n/, 1)[0]?.trim();
      return Boolean(mergedTree && mergedTree === targetTree);
    } finally {
      await fs.rm(tmpObjDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  create(threadId: string): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(threadId, () => this.createInner(threadId));
  }

  attach(threadId: string, worktreeId: string): Promise<ThreadWorktreeStatus> {
    const record = this.store.getWorktree(worktreeId);
    return this.exclusiveThread(threadId, async () => {
      const thread = this.thread(threadId);
      if (thread.workLocation && (thread.workLocation.mode !== "needs_choice" || thread.workLocation.worktree))
        throw new Error("该对话已有工作位置。");
      // A failed request for isolation must not silently turn into work on the project directory.
      this.store.saveThreadWorkLocation(threadId, { mode: "needs_choice" });
      if (!record) throw new Error("找不到工作树管理记录。");
      const status = await this.managedStatusInner(worktreeId);
      if (status.record.state === "removed" || !status.exists || status.error)
        throw new Error(status.error || "工作树已清理或丢失，无法在其中新建聊天。");
      if (path.resolve(thread.workspacePath) !== path.resolve(status.record.workspacePath))
        throw new Error("工作树不属于所选项目。");
      await this.assertAntigravitySessionOwner(status.record, threadId);
      this.save(threadId, { mode: "isolated", worktree: status.record });
      return this.statusInner(threadId);
    }, record?.threadId);
  }

  /** Roles can be discovered in ancestor directories, so protect the whole exclusive checkout. */
  async assertAntigravityProjectAccess(workspacePath: string, threadId?: string): Promise<void> {
    const resolved = await fs.realpath(workspacePath);
    for (const candidate of this.store.listWorktrees()) {
      if (candidate.state === "removed" || !candidate.gitIdentity || !candidate.gitDirectory) continue;
      const checkout = await fs.realpath(candidate.worktreePath).catch(() => undefined);
      if (!checkout) continue;
      const relative = path.relative(checkout, resolved);
      if (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) {
        await this.assertAntigravitySessionOwner(candidate, threadId);
      }
    }
  }

  private async assertAntigravitySessionOwner(record: ThreadWorktreeRecord, threadId?: string) {
    if (!record.gitDirectory || !record.gitIdentity) return;
    const marker = path.join(record.gitDirectory, ANTIGRAVITY_SESSION_AGENTS_MARKER);
    const stat = await fs.lstat(marker).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    });
    if (!stat) return;
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 512 ||
        await fs.readFile(marker, "utf8") !== threadId) {
      throw new Error("这个工作树已有会话专用的 Antigravity 角色，不能给其他会话使用。");
    }
  }

  /** Lock against attaching/cleaning this checkout while changing its session-only definitions. */
  async withExclusiveAntigravityRoles<T>(
    threadId: string,
    expectedWorktreePath: string,
    operation: (commitRoleWrite: AntigravityRoleWriteGuard) => Promise<T>,
    assertProjectExclusive?: () => Promise<void>,
  ): Promise<T> {
    return this.exclusiveThread(threadId, async () => {
      const status = await this.statusInner(threadId);
      const record = status.location?.worktree;
      if (status.location?.mode !== "isolated" || !status.exists || status.error || !record?.gitDirectory ||
          !record.gitIdentity || await fs.realpath(record.worktreePath) !== expectedWorktreePath ||
          this.store.listWorktreeThreads(record.id).some(thread => thread.id !== threadId)) {
        throw new Error("会话专用角色需要此会话独占的工作树。");
      }
      const marker = path.join(record.gitDirectory, ANTIGRAVITY_SESSION_AGENTS_MARKER);
      await this.assertAntigravitySessionOwner(record, threadId);
      // Preflight and the file commit both hold the worktree lock. Do not reserve
      // the worktree until a role file is actually about to change.
      let releaseCandidate: Awaited<ReturnType<typeof fs.lstat>> | undefined;
      const result = await operation(async (write, options) => {
        // Store only the local owner in verified Git admin data, not in the worktree or its commits.
        const created = await fs.writeFile(marker, threadId, { mode: 0o600, flag: "wx" })
          .then(() => fs.lstat(marker), error => {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            return undefined;
          });
        await this.assertAntigravitySessionOwner(record, threadId);
        const releaseUnusedReservation = async () => {
          if (!created) return;
          const current = await fs.lstat(marker).catch(() => undefined);
          if (current?.isFile() && current.nlink === 1 &&
              current.ino === created.ino && current.dev === created.dev &&
              await fs.readFile(marker, "utf8").catch(() => undefined) === threadId) {
            await fs.unlink(marker).catch(() => undefined);
          }
        };
        try {
          // A direct-edit conversation that started before the reservation must
          // already be registered. A later one sees the reservation and stops.
          await assertProjectExclusive?.();
        } catch (error) {
          await releaseUnusedReservation();
          throw error;
        }
        try {
          const owner = options?.recheckSessionReservation ? await fs.lstat(marker) : undefined;
          const result = await write();
          if (owner) releaseCandidate = owner;
          return result;
        } catch (error) {
          // A failed atomic no-overwrite link cannot have published a role. Never
          // remove pre-existing markers or unlock after an uncertain/partial write.
          if (options?.atomicNoOverwrite && (error as NodeJS.ErrnoException).code === "EEXIST") {
            await releaseUnusedReservation();
          }
          throw error;
        }
      });
      // Keep the owner if anything is ambiguous. A successful file deletion
      // remains a successful deletion even if we cannot prove it is shareable.
      if (releaseCandidate) {
        try {
          await assertProjectExclusive?.();
          const current = await this.statusInner(threadId);
          const verified = current.location?.worktree;
          const owner = await fs.lstat(marker);
          if (current.exists && !current.error && verified?.gitDirectory === record.gitDirectory &&
              verified.gitIdentity === record.gitIdentity &&
              !this.store.listWorktreeThreads(record.id).some(thread => thread.id !== threadId) &&
              owner.isFile() && owner.nlink === 1 && owner.size <= 512 && owner.ino === releaseCandidate.ino &&
              owner.dev === releaseCandidate.dev && await fs.readFile(marker, "utf8") === threadId &&
              await canReleaseAntigravitySessionRoles(expectedWorktreePath, record.repositoryRoot ?? record.workspacePath)) {
            // Recheck after the directory walk so a replacement marker is never removed.
            const final = await fs.lstat(marker);
            if (final.isFile() && final.nlink === 1 && final.ino === owner.ino && final.dev === owner.dev &&
                final.size === owner.size && final.ctimeMs === owner.ctimeMs) await fs.unlink(marker);
          }
        } catch { /* Leave the worktree exclusive when proof is missing. */ }
      }
      return result;
    });
  }

  private async createInner(threadId: string): Promise<ThreadWorktreeStatus> {
    const thread = this.thread(threadId);
    const previous = thread.workLocation;
    if (
      previous?.mode === "isolated" &&
      previous.worktree &&
      !["missing", "removed", "error"].includes(previous.worktree.state)
    ) {
      throw new Error("该对话已有关联的活动工作树。");
    }
    if (
      previous?.worktree &&
      previous.worktree.state !== "removed" &&
      (await this.present(previous.worktree.worktreePath))
    ) {
      throw new Error("旧工作树仍存在，请先核验并清理。");
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const record: ThreadWorktreeRecord = {
      id,
      threadId,
      workspacePath: thread.workspacePath,
      threadTitle: thread.title,
      repositoryPath: "",
      worktreePath: path.join(
        this.options.rootPath(),
        createHash("sha256").update(thread.workspacePath).digest("hex").slice(0, 16),
        id,
      ),
      branchName: "",
      checkoutBranch: "",
      targetBranch: "",
      baseCommit: "",
      state: "creating",
      createdAt: now,
      updatedAt: now,
    };
    const location: ThreadWorkLocation = {
      mode: "isolated",
      worktree: record,
      ...(previous?.contextResetPending ? { contextResetPending: true } : {}),
    };
    this.save(threadId, location);
    try {
      const repositoryRoot = await this.repositoryRoot(thread.workspacePath);
      record.repositoryRoot = repositoryRoot;
      record.repositoryPath = await this.repository(thread.workspacePath);
      record.baseCommit = await this.git(thread.workspacePath, ["rev-parse", "--verify", "HEAD^{commit}"]);
      const branch = await this.runner.run(
        ["git", "symbolic-ref", "--quiet", "--short", "HEAD"],
        thread.workspacePath,
      );
      if (branch.exitCode !== 0) throw new Error("隔离开发需要有效的当前分支，不能从 detached HEAD 创建。");
      record.targetBranch = branch.stdout.trim();
      if (!record.targetBranch) throw new Error("隔离开发需要当前分支，不能从 detached HEAD 创建。");
      record.worktreePath = path.join(
        this.options.rootPath(),
        createHash("sha256").update(record.repositoryPath).digest("hex").slice(0, 16),
        id,
      );
      await fs.mkdir(path.dirname(record.worktreePath), { recursive: true });
      record.worktreePath = path.join(
        await fs.realpath(path.dirname(record.worktreePath)),
        path.basename(record.worktreePath),
      );
      this.save(threadId, location);
      await this.git(thread.workspacePath, [
        "worktree",
        "add",
        "--detach",
        record.worktreePath,
        record.baseCommit,
      ]);
      await this.bindGitIdentity(record);
      record.state = "active";
      record.updatedAt = new Date().toISOString();
      this.save(threadId, location);
    } catch (error) {
      record.state = "error";
      record.error = error instanceof Error ? error.message : String(error);
      record.updatedAt = new Date().toISOString();
      location.mode = "needs_choice";
      this.save(threadId, location);
      return this.statusInner(threadId);
    }
    return this.statusInner(threadId);
  }

  status(threadId: string): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(threadId, () => this.statusInner(threadId));
  }
  private async statusInner(threadId: string): Promise<ThreadWorktreeStatus> {
    const thread = this.thread(threadId);
    const location = thread.workLocation ?? { mode: "direct" as const };
    if (location.worktree) {
      const record = this.store.getWorktree(location.worktree.id);
      if (!record || path.resolve(record.workspacePath) !== path.resolve(thread.workspacePath))
        throw new Error("工作树管理记录缺失或所属项目不匹配。");
      location.worktree = record;
    }
    return this.inspect(location, thread.workspacePath, next => this.save(threadId, next));
  }

  private async bindGitIdentity(record: ThreadWorktreeRecord): Promise<void> {
    record.gitDirectory = await fs.realpath(await this.git(record.worktreePath, ["rev-parse", "--absolute-git-dir"]));
    record.gitIdentity = randomUUID();
    await fs.writeFile(path.join(record.gitDirectory, "mori-worktree-id"), record.gitIdentity, { flag: "wx" });
  }

  private async inspect(
    location: ThreadWorkLocation,
    workspacePath: string,
    persist: (location: ThreadWorkLocation) => void,
  ): Promise<ThreadWorktreeStatus> {
    const record = location.worktree;
    const reasons: string[] = [];
    const status: ThreadWorktreeStatus = {
      exists: false, workspacePath,
      worktreePath: location.mode === "direct" ? workspacePath : (record?.worktreePath ?? ""),
      changedFiles: [], ignoredFiles: [], location, blockingReasons: reasons,
    };
    if (!record || location.mode === "direct") return status;
    const before = JSON.stringify(location);
    try {
      status.exists = await this.present(record.worktreePath);
      if (!record.repositoryPath) {
        status.canForget = !status.exists && record.state === "error";
        throw new Error(record.error || "项目仓库与创建记录不匹配。");
      }
      if (!await this.present(workspacePath))
        throw new Error("原项目目录不存在，无法核验工作树。请先恢复原仓库及其 Git 登记；不要直接删除目录。");
      if ((await this.repository(workspacePath)) !== record.repositoryPath)
        throw new Error("项目仓库与创建记录不匹配。");
      if (!record.repositoryRoot) record.repositoryRoot = await this.repositoryRoot(workspacePath);
      const entries = await this.registrations(workspacePath);
      const entry = entries.find(e => e.path === path.resolve(record.worktreePath));
      if (record.state === "archived") {
        location.mode = "needs_choice";
        if (!record.snapshot) throw new Error("工作树缺少恢复快照。");
        if (status.exists || entry) throw new Error("归档工作树路径或 Git 登记已被占用，不能覆盖。");
        const snapshotCommit = await this.commit(workspacePath, record.snapshot.ref);
        if (!snapshotCommit) {
          status.canDeleteArchived = true;
          throw new Error("恢复快照已不存在，无法恢复，可删除此归档记录。");
        }
        if (snapshotCommit !== record.snapshot.commit)
          throw new Error("恢复快照已变化，不能继续。");
        await verifySnapshotRef(this.runner, workspacePath, record.id, record.snapshot);
        status.canRestore = true;
        status.canDeleteArchived = true;
        delete record.error;
        return status;
      }
      const ownedCommit = await this.ownedCommit(record);
      const targetCommit = await this.commit(workspacePath, `refs/heads/${record.targetBranch}`);
      if (ownedCommit) status.ownedBranchCommit = ownedCommit;
      let branchCommit: string | undefined;
      if (status.exists) {
        if (!entry) throw new Error("工作树路径与 Git 注册信息不匹配，拒绝操作。");
        if ((await fs.lstat(record.worktreePath)).isSymbolicLink())
          throw new Error("工作树路径已被符号链接替换，拒绝操作。");
        if ((await this.repository(record.worktreePath)) !== record.repositoryPath)
          throw new Error("工作树仓库与记录不匹配。");
        const gitDirectory = await fs.realpath(await this.git(record.worktreePath, ["rev-parse", "--absolute-git-dir"]));
        if (record.gitIdentity) {
          const identity = await fs.readFile(path.join(gitDirectory, "mori-worktree-id"), "utf8").catch(error => {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
            throw error;
          });
          if (record.gitDirectory !== gitDirectory || identity !== record.gitIdentity)
            throw new Error("工作树 Git 身份与创建记录不匹配，拒绝操作。");
        } else {
          if (entry.branch !== `refs/heads/${record.branchName}`)
            throw new Error("工作树 Git 身份与创建记录不匹配，拒绝操作。");
          await this.bindGitIdentity(record);
        }
        record.checkoutBranch = entry.branch?.replace(/^refs\/heads\//, "") ?? "";
        branchCommit = await this.commit(record.worktreePath, "HEAD");
        if (!branchCommit) throw new Error("工作树 HEAD 不是有效提交。");
        record.lastHeadCommit = branchCommit;
        const files = await readCleanupFiles(this.runner, record.worktreePath);
        status.changedFiles = files.changedFiles;
        status.ignoredFiles = files.ignoredFiles;
        status.dependencyDirs = files.dependencyDirs;
        status.buildOutputs = files.buildOutputs;
        status.shared = this.store.listWorktreeThreads(record.id).some(thread => thread.id !== record.threadId);
        status.protectedIgnoredFiles = files.protectedIgnoredFiles;
        if (status.changedFiles.length)
          reasons.push(`工作树仍有 ${status.changedFiles.length} 项未提交或未跟踪改动，请展开核对。`);
        if (files.protectedIgnoredFiles.length)
          reasons.push(`工作树仍有 ${files.protectedIgnoredFiles.length} 项受保护的忽略文件，请展开核对。`);
        status.canForceDelete = Boolean(this.options.trashItem && !entry.locked && record.gitIdentity &&
          await this.isUnderManagedRoot(record) && !await hasWorktreeSubmodules(this.runner, record.worktreePath));
        const hasArtifacts = files.dependencyDirs.length + files.buildOutputs.length > 0;
        status.canCleanArtifacts = status.canForceDelete && !status.shared && hasArtifacts;
        const archiveBlocked = (await fs.readdir(gitDirectory)).some(name =>
          [ANTIGRAVITY_SESSION_AGENTS_MARKER, "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD",
            "rebase-merge", "rebase-apply", "sequencer", "BISECT_START"].includes(name));
        status.canArchive = status.canForceDelete && !status.shared && !files.protectedIgnoredFiles.length && !archiveBlocked;
        if (archiveBlocked) reasons.push("工作树有进行中的 Git 操作或会话专用角色，不能自动清理或归档。");
        if (hasArtifacts && !status.canForceDelete)
          reasons.push("无法安全使用系统废纸篓清理此工作树的可重建产物。");
        if (record.state !== "removed") record.state = "active";
        delete record.error;
      } else {
        const checkoutBranch = record.checkoutBranch ?? record.branchName;
        if (entry && entry.branch !== (checkoutBranch ? `refs/heads/${checkoutBranch}` : undefined))
          throw new Error("残留工作树注册信息与记录不匹配。");
        const revision = checkoutBranch ? `refs/heads/${checkoutBranch}` : entry?.head ?? record.lastHeadCommit;
        if (revision && record.state !== "removed") branchCommit = await this.commit(workspacePath, revision);
        if (!checkoutBranch && branchCommit) record.lastHeadCommit = branchCommit;
        status.canForget = !entry && !ownedCommit && !branchCommit && record.state !== "removed";
        if (record.state === "creating") {
          record.state = "error";
          record.error = "上次创建工作树的过程未完成，目录不存在。请重新选择工作位置。";
        } else if (record.state !== "removed" && record.state !== "error") record.state = "missing";
        location.mode = "needs_choice";
        if (record.state === "error" && record.error) throw new Error(record.error);
        if (!branchCommit && record.state !== "removed") {
          const message = `记录中的工作树分支不存在：${checkoutBranch || "detached HEAD"}；可在核验无目录和分支后移除失效记录。`;
          status.error = message;
          record.error = message;
          reasons.push(message);
        }
      }
      status.branchExists = Boolean(branchCommit);
      if (branchCommit) status.branchCommit = branchCommit;
      if (targetCommit) status.targetCommit = targetCommit;
      if (entry?.locked) reasons.push("工作树已锁定，请先由 Agent 处理。");
      if (!targetCommit) reasons.push(`目标分支不存在：${record.targetBranch}`);
      status.merged = "unmerged";
      if (branchCommit && targetCommit) {
        if (await this.ancestor(workspacePath, branchCommit, targetCommit)) status.merged = "git";
        else if (await this.contentMerged(workspacePath, record.repositoryPath, branchCommit, targetCommit))
          status.merged = "content";
        else if (record.confirmedCommit === branchCommit && record.confirmedTargetCommit &&
          await this.ancestor(workspacePath, record.confirmedTargetCommit, targetCommit)) status.merged = "confirmed";
      }
      if (branchCommit && status.merged === "unmerged") reasons.push("尚未证明已并入目标分支；压缩合并后可由用户确认。");
      // Only delete the branch Mori created. A user's current branch is never owned by this record.
      if (ownedCommit && branchCommit && targetCommit &&
        !await this.ancestor(workspacePath, ownedCommit, targetCommit) &&
        !(ownedCommit === branchCommit && status.merged === "content") &&
        !(ownedCommit !== branchCommit && await this.contentMerged(workspacePath, record.repositoryPath, ownedCommit, targetCommit)) &&
        !(status.merged === "confirmed" && await this.ancestor(workspacePath, ownedCommit, branchCommit)))
        reasons.push(`Mori 创建的分支仍有未并入的提交：${record.branchName}`);
      if (entries.some(e => e.path !== path.resolve(record.worktreePath) && e.branch === `refs/heads/${record.branchName}`))
        reasons.push("记录中的分支已在其他工作树使用。");
      status.canReattach = !status.error && Boolean(branchCommit) && !entry?.locked && record.state !== "removed" &&
        (status.exists ? location.mode === "needs_choice" : status.merged === "unmerged");
      status.canClean = reasons.length === 0 && record.state !== "removed";
      // A user-selected checkout branch may have been deleted while Mori's
      // owned branch is still the only recoverable reference. The checkout is
      // already gone, so an explicit discard can safely remove that owned
      // branch as well.
      const missingCheckoutBranch = Boolean(
        status.error?.startsWith("记录中的工作树分支不存在：") && record.checkoutBranch && !branchCommit && ownedCommit,
      );
      status.canDiscardMissing = !status.exists && (!status.error || missingCheckoutBranch) && !entry?.locked &&
        record.state !== "removed" && !status.canClean && !status.canForget && Boolean(branchCommit || entry || ownedCommit) &&
        !entries.some(e => e.path !== path.resolve(record.worktreePath) && e.branch === `refs/heads/${record.branchName}`);
    } catch (error) {
      status.error = error instanceof Error ? error.message : String(error);
      reasons.push(status.error);
      status.canClean = false;
      status.canForceDelete = false;
      status.canArchive = false;
      status.canCleanArtifacts = false;
      status.canReattach = false;
      status.canDiscardMissing = false;
      record.error = status.error;
    }
    if (JSON.stringify(location) !== before) {
      record.updatedAt = new Date().toISOString();
      persist(location);
    }
    return status;
  }

  private persistManaged(location: ThreadWorkLocation, reactivated = false): void {
    const record = location.worktree;
    if (!record) throw new Error("工作树缺少管理记录。");
    this.store.saveWorktree(record);
    for (const thread of this.store.listWorktreeThreads(record.id)) {
      const current = thread.workLocation;
      if (!current) throw new Error("关联对话缺少工作位置记录。");
      this.store.saveThreadWorkLocation(thread.id, {
        ...current,
        worktree: record,
        ...(reactivated ? { mode: "isolated" as const } : location.mode === "needs_choice" ? { mode: "needs_choice" as const } : {}),
        ...((current.contextResetPending || location.contextResetPending)
          ? { contextResetPending: true } : {}),
      });
    }
  }

  private async managedStatusInner(worktreeId: string): Promise<ManagedWorktree> {
    const record = this.store.getWorktree(worktreeId);
    if (!record) throw new Error("找不到工作树管理记录。");
    const thread = this.store.getThread(record.threadId);
    const attached = thread?.workLocation?.worktree?.id === record.id && thread.workLocation.mode !== "direct";
    const location: ThreadWorkLocation = attached && thread?.workLocation
      ? { ...thread.workLocation, worktree: record } : { mode: "isolated", worktree: record };
    const status = await this.inspect(location, record.workspacePath, next => this.persistManaged(next));
    return {
      ...status,
      record: status.location?.worktree ?? record,
      threadTitle: thread?.title ?? record.threadTitle ?? record.threadId,
      threadExists: Boolean(thread),
      attached,
      busy: this.store.listWorktreeThreads(record.id).some(linked =>
        ["running", "queued", "awaiting_plan"].includes(linked.status)),
    };
  }

  async listManaged(): Promise<ManagedWorktree[]> {
    const records = this.store.listWorktrees().filter(record => record.state !== "removed");
    return Promise.all(records.map(record =>
      this.exclusive(record.threadId, () => this.managedStatusInner(record.id))));
  }

  forgetManaged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      const status = await this.managedStatusInner(request.worktreeId);
      if (status.record.threadId !== request.threadId) throw new Error("工作树记录已变化，请刷新后重试。");
      if (status.busy || !status.canForget) throw new Error("工作树仍有目录、分支或注册信息，不能移除记录。");
      status.record.state = "removed";
      delete status.record.error;
      status.record.updatedAt = new Date().toISOString();
      this.persistManaged({ mode: "needs_choice", worktree: status.record, contextResetPending: true });
      return this.managedStatusInner(request.worktreeId);
    });
  }

  /**
   * Discard a missing (prunable) worktree's stale Git registration and Mori-owned branch
   * after explicit user confirmation. Never deletes an existing checkout or a user-owned branch.
   */
  discardMissingManaged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      await this.options.assertIdle?.(request.worktreeId);
      const status = await this.checked(request, true, "discard_missing");
      const { location } = status;
      const record = location.worktree;
      if (status.exists || !status.canDiscardMissing) {
        throw new Error("工作树目录仍存在或当前状态不支持放弃残留记录，请刷新后重试。");
      }
      if (
        request.expectedBranchCommit !== undefined &&
        request.expectedBranchCommit !== status.branchCommit
      ) {
        throw new Error("分支提交已变化，请刷新状态后重新确认。");
      }
      if (await this.present(record.worktreePath)) {
        throw new Error("工作树目录已恢复存在，不能按缺失记录清理，请刷新后重试。");
      }
      const entries = await this.registrations(record.workspacePath);
      if (entries.some((e) => e.path !== path.resolve(record.worktreePath) && e.branch === `refs/heads/${record.branchName}`)) {
        throw new Error("记录中的分支已在其他工作树使用，不能删除。");
      }
      if (entries.some((e) => e.path === path.resolve(record.worktreePath))) {
        await this.git(record.workspacePath, ["worktree", "remove", record.worktreePath]);
      }
      if (status.ownedBranchCommit) {
        await this.git(record.workspacePath, [
          "update-ref",
          "-d",
          `refs/heads/${record.branchName}`,
          status.ownedBranchCommit,
        ]);
      }
      this.markRemoved(location);
      return this.managedStatusInner(request.worktreeId);
    });
  }

  private async isUnderManagedRoot(record: ThreadWorktreeRecord): Promise<boolean> {
    try {
      const actual = await fs.realpath(record.worktreePath);
      const root = await fs.realpath(this.options.rootPath());
      const relative = path.relative(root, actual);
      const [st, parent] = await Promise.all([fs.lstat(actual), fs.lstat(path.dirname(actual))]);
      return st.isDirectory() && st.dev === parent.dev && actual === path.resolve(record.worktreePath) && actual !== record.repositoryRoot &&
        actual !== path.resolve(record.workspacePath) && !path.isAbsolute(relative) && !relative.startsWith(".."+path.sep) &&
        !relative.startsWith("..") && relative.split(path.sep).length === 2 &&
        path.basename(actual) === record.id;
    } catch {
      return false;
    }
  }

  private async forceReview(status: ThreadWorktreeStatus): Promise<ManagedWorktreeForceReview> {
    if (status.canClean || status.canForget) throw new Error("当前工作树可以普通清理，请返回列表使用普通操作。");
    const record = status.location?.worktree;
    if (!status.canForceDelete || !status.exists || !status.branchCommit || !record ||
        !await this.isUnderManagedRoot(record) ||
        await hasWorktreeSubmodules(this.runner, record.worktreePath))
      throw new Error("工作树归属、锁定状态或子模块无法安全核验，不能强制删除。");
    const files = await forceReviewFiles(this.runner, record.worktreePath);
    const head = status.branchCommit;
    const branch = record.checkoutBranch || `mori-recovery/${record.id}-${head.slice(0, 12)}`;
    const token = createHash("sha256").update(JSON.stringify([record.id, record.gitIdentity, head,
      status.targetCommit, status.ownedBranchCommit, branch, files.digest])).digest("hex");
    return { token, changedFiles: files.changedFiles, ignoredFiles: files.ignoredFiles, entryKinds: files.entryKinds, branch, head };
  }

  prepareManagedForceDelete(request: ThreadWorktreeActionRequest): Promise<ManagedWorktreeForceReview> {
    return this.exclusiveThread(request.threadId, async () => {
      await this.options.assertIdle?.(request.worktreeId);
      return this.forceReview(await this.checked(request, true));
    });
  }

  /** Move through Git so the original registration can be recovered if the OS refuses Trash. */
  private async trashCheckout(record: ThreadWorktreeRecord, verify: (staged: string) => Promise<void>,
    beforeTrash?: () => void): Promise<void> {
    if (!this.options.trashItem || !await this.isUnderManagedRoot(record) ||
        await hasWorktreeSubmodules(this.runner, record.worktreePath))
      throw new Error("不能验证受管理的工作树，或工作树包含子模块；没有删除任何文件。");
    const original = record.worktreePath;
    const originalStat = await fs.lstat(original, { bigint: true });
    const stagingRoot = await fs.mkdtemp(path.join(path.dirname(original), `.mori-trash-${record.id}-`));
    const staged = path.join(stagingRoot, `mori-worktree-${record.id}`);
    let moved = false;
    let trashed = false;
    try {
      await this.options.assertIdle?.(record.id);
      await this.git(record.workspacePath, ["worktree", "move", original, staged]);
      moved = true;
      const stagedStat = await fs.lstat(staged, { bigint: true });
      const admin = await fs.realpath(await this.git(staged, ["rev-parse", "--absolute-git-dir"]));
      if (stagedStat.ino !== originalStat.ino || stagedStat.dev !== originalStat.dev ||
          !stagedStat.isDirectory() || admin !== record.gitDirectory ||
          !record.gitIdentity || await fs.readFile(path.join(admin, "mori-worktree-id"), "utf8") !== record.gitIdentity)
        throw new Error("移动后的工作树 Git 身份已变化，不能清理。");
      await verify(staged);
      await this.options.assertIdle?.(record.id);
      beforeTrash?.();
      await this.options.trashItem(staged);
      trashed = !await this.present(staged);
      if (!trashed) throw new Error("系统废纸篓未移走工作树。");
      // The staging path is absent; this unregisters only this worktree without --force.
      await this.git(record.workspacePath, ["worktree", "remove", staged]);
    } catch (error) {
      if (moved && !trashed && await this.present(staged)) {
        try { await this.git(record.workspacePath, ["worktree", "move", staged, original]); }
        catch { throw new Error(`未能还原工作树，但文件仍保留在 ${staged}。没有强制覆盖原路径。`); }
      }
      if (moved && (trashed || !await this.present(original)))
        throw new Error(`工作树可能已进入废纸篓，Git 登记尚未清理。分支未删除：${String(error)}`);
      throw error;
    } finally {
      await fs.rmdir(stagingRoot).catch(() => undefined); // Never recursively delete a failed staging directory.
    }
  }

  cleanManagedArtifacts(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      const status = await this.checked(request, true);
      const record = status.location.worktree;
      if (!status.canCleanArtifacts || !this.options.trashItem || !request.expectedArtifacts ||
          status.branchCommit !== request.expectedBranchCommit)
        throw new Error("可清理产物或工作树状态已变化，请刷新后重试。");
      await trashBuildArtifacts(this.runner, record.worktreePath, request.expectedArtifacts, this.options.trashItem,
        async () => {
          await this.options.assertIdle?.(record.id);
          const entry = (await this.registrations(record.workspacePath)).find(item => item.path === record.worktreePath);
          if (!entry || entry.locked || !record.gitDirectory || !await this.isUnderManagedRoot(record) ||
              await this.commit(record.worktreePath, "HEAD") !== status.branchCommit ||
              await this.git(record.worktreePath, ["rev-parse", "--absolute-git-dir"]) !== record.gitDirectory ||
              await fs.readFile(path.join(record.gitDirectory, "mori-worktree-id"), "utf8") !== record.gitIdentity)
            throw new Error("工作树身份已变化。");
        });
      return this.managedStatusInner(record.id);
    });
  }

  createBranch(request: ThreadWorktreeActionRequest, name: string): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      const status = await this.checked(request, true);
      const record = status.location.worktree;
      if (!status.exists || record.checkoutBranch !== "" || !status.branchCommit ||
          request.expectedBranchCommit !== status.branchCommit)
        throw new Error("工作树提交或分支已变化，请刷新后重试。");
      const branch = name.trim();
      if (!branch || branch.startsWith("-") || branch.startsWith("@{") ||
          await this.git(record.worktreePath, ["check-ref-format", "--branch", branch]) !== branch)
        throw new Error("分支名称无效。");
      await this.options.assertIdle?.(record.id);
      const entry = (await this.registrations(record.workspacePath)).find(item => item.path === record.worktreePath);
      if (!entry || entry.locked || entry.branch || entry.head !== status.branchCommit)
        throw new Error("工作树提交、分支或锁定状态已变化，请刷新后重试。");
      await this.git(record.worktreePath, ["switch", "-c", branch]);
      // This branch belongs to the user and must survive worktree cleanup.
      return this.managedStatusInner(record.id);
    });
  }

  archiveManaged(request: ThreadWorktreeActionRequest, assertEligible?: () => void): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      await this.options.assertIdle?.(request.worktreeId);
      const status = await this.checked(request, true);
      const { location } = status;
      const record = location.worktree;
      assertEligible?.();
      if (!status.canArchive || !status.branchCommit || (!assertEligible && request.expectedBranchCommit !== status.branchCommit))
        throw new Error("当前工作树无法归档，请检查分支、共享状态及受保护的忽略项。" +
          (status.protectedIgnoredFiles?.slice(0, 5).join("、") ?? ""));
      const snapshot = await createWorktreeSnapshot(this.runner, record.worktreePath, record.id, status.branchCommit);
      try {
        await this.trashCheckout(record, async staged => {
          await verifySnapshotRef(this.runner, staged, record.id, snapshot);
          await verifySnapshotCheckout(this.runner, staged, snapshot);
          const entry = (await this.registrations(record.workspacePath)).find(item => item.path === staged);
          if (!entry || entry.locked || (entry.branch ?? "") !== (record.checkoutBranch ? "refs/heads/" + record.checkoutBranch : ""))
            throw new Error("工作树分支或锁定状态已变化。");
        }, () => {
          assertEligible?.();
          // Persist the recovery pointer before the system can remove the only checkout.
          this.store.saveWorktree({ ...record, state: "archived", snapshot });
        });
      } catch (error) {
        if (await this.present(record.worktreePath)) {
          this.store.saveWorktree(record);
          await this.git(record.workspacePath, ["update-ref", "--no-deref", "-d", snapshot.ref, snapshot.commit]);
        }
        throw error;
      }
      record.snapshot = snapshot;
      record.state = "archived";
      record.updatedAt = snapshot.createdAt;
      location.mode = "needs_choice";
      location.contextResetPending = true;
      this.persistManaged(location);
      return this.managedStatusInner(record.id);
    });
  }

  restoreManaged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      await this.options.assertIdle?.(request.worktreeId);
      const status = await this.checked(request, true);
      const { location } = status;
      const record = location.worktree;
      const snapshot = record.snapshot;
      if (!status.canRestore || !snapshot || snapshot.commit !== request.expectedSnapshot)
        throw new Error("恢复快照已变化，请刷新后再试。");
      const parent = path.dirname(record.worktreePath);
      await fs.mkdir(parent, { recursive: true });
      if (await fs.realpath(parent) !== parent || path.basename(record.worktreePath) !== record.id)
        throw new Error("原工作树路径已变化，不能恢复。");
      const branch = record.checkoutBranch;
      const useBranch = branch && await this.commit(record.workspacePath, "refs/heads/" + branch) === snapshot.head &&
        !(await this.registrations(record.workspacePath)).some(entry => entry.branch === "refs/heads/" + branch);
      const staging = await fs.mkdtemp(path.join(parent, ".mori-restore-"));
      const checkout = path.join(staging, "checkout");
      try {
        await this.git(record.workspacePath, ["-c", "core.hooksPath=" + os.devNull, "worktree", "add",
          "--no-checkout", ...(useBranch ? [] : ["--detach"]), "--", checkout, useBranch ? branch : snapshot.head]);
        await populateSnapshot(this.runner, checkout, snapshot);
        const restored = { ...record, worktreePath: checkout };
        await this.bindGitIdentity(restored);
        record.gitDirectory = restored.gitDirectory!;
        record.gitIdentity = restored.gitIdentity!;
        await this.options.assertIdle?.(record.id);
        if (await this.present(record.worktreePath)) throw new Error("原路径已被占用。");
        await this.git(record.workspacePath, ["worktree", "move", checkout, record.worktreePath]);
      } catch (error) {
        if (await this.present(checkout)) {
          try {
            if (!this.options.trashItem) throw new Error("系统废纸篓不可用。");
            await this.options.trashItem(checkout);
            await this.git(record.workspacePath, ["worktree", "remove", checkout]);
          } catch {
            throw new Error("恢复未完成，快照仍在，请检查临时工作树 " + checkout + "。 " + String(error));
          }
        }
        throw error;
      } finally {
        await fs.rmdir(staging).catch(() => undefined);
      }
      record.state = "active";
      record.updatedAt = new Date().toISOString();
      record.lastUsedAt = record.updatedAt;
      record.checkoutBranch = useBranch ? branch : "";
      delete record.snapshot;
      location.mode = "isolated";
      location.contextResetPending = true;
      this.persistManaged(location, true);
      await this.git(record.workspacePath, ["update-ref", "--no-deref", "-d", snapshot.ref, snapshot.commit]);
      return this.managedStatusInner(record.id);
    });
  }

  deleteArchivedManaged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      await this.options.assertIdle?.(request.worktreeId);
      const status = await this.checked(request, true, "delete_archived");
      const { location } = status;
      const record = location.worktree;
      const snapshot = record.snapshot;
      if (record.state !== "archived" || !status.canDeleteArchived || !snapshot ||
          snapshot.commit !== request.expectedSnapshot)
        throw new Error("归档快照已变化，请刷新后再试。");
      if (await this.present(record.worktreePath))
        throw new Error("归档工作树路径已被占用，不能删除归档记录。");
      const entry = (await this.registrations(record.workspacePath))
        .find(item => item.path === path.resolve(record.worktreePath));
      if (entry)
        throw new Error("归档工作树 Git 登记已被占用，不能删除归档记录。");
      const snapshotCommit = await this.commit(record.workspacePath, snapshot.ref);
      if (snapshotCommit) {
        if (snapshotCommit !== snapshot.commit)
          throw new Error("恢复快照已变化，不能继续。");
        await verifySnapshotRef(this.runner, record.workspacePath, record.id, snapshot);
        await this.git(record.workspacePath, ["update-ref", "--no-deref", "-d", snapshot.ref, snapshot.commit]);
      }
      delete record.snapshot;
      this.markRemoved(location);
      return this.managedStatusInner(record.id);
    });
  }

  forceDeleteManaged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      await this.options.assertIdle?.(request.worktreeId);
      const status = await this.checked(request, true);
      const record = status.location.worktree;
      const review = await this.forceReview(status);
      if (!request.expectedForceReview || request.expectedForceReview !== review.token)
        throw new Error("工作树内容或分支已变化，请重新核验并确认强制删除。");
      // A detached HEAD might otherwise lose its last reference; keep an explicit recovery branch.
      if (!record.checkoutBranch) {
        const ref = `refs/heads/${review.branch}`;
        const existing = await this.commit(record.workspacePath, ref);
        if (!existing)
          await this.git(record.workspacePath, ["update-ref", ref, review.head, "0".repeat(review.head.length)]);
        else if (existing !== review.head)
          throw new Error("恢复分支已被占用，无法安全强制删除。");
      }
      await this.trashCheckout(record, async staged => {
        const stagedFiles = await forceReviewFiles(this.runner, staged);
        const head = await this.commit(staged, "HEAD");
        const target = await this.commit(record.workspacePath, `refs/heads/${record.targetBranch}`);
        const owned = await this.ownedCommit(record);
        const branchTip = await this.commit(record.workspacePath, `refs/heads/${review.branch}`);
        const token = createHash("sha256").update(JSON.stringify([record.id, record.gitIdentity, head,
          target, owned, review.branch, stagedFiles.digest])).digest("hex");
        if (token !== review.token || branchTip !== head)
          throw new Error("工作树内容或分支已变化，请重新核验并确认强制删除。");
      });
      this.markRemoved(status.location);
      return this.managedStatusInner(request.worktreeId);
    });
  }

  private markRemoved(location: ThreadWorkLocation & { worktree: ThreadWorktreeRecord }): void {
    const record = location.worktree;
    record.state = "removed";
    delete record.error;
    location.mode = "needs_choice";
    location.contextResetPending = true;
    record.updatedAt = new Date().toISOString();
    this.persistManaged(location);
  }

  private async checked(
    request: ThreadWorktreeActionRequest,
    managed = false,
    allowError?: "discard_missing" | "delete_archived",
  ): Promise<ThreadWorktreeStatus & { location: ThreadWorkLocation & { worktree: ThreadWorktreeRecord } }> {
    if (managed) {
      const record = this.store.getWorktree(request.worktreeId);
      if (!record || record.threadId !== request.threadId)
        throw new Error("工作树记录已变化，请刷新后重试。");
    }
    const status = managed ? await this.managedStatusInner(request.worktreeId) : await this.statusInner(request.threadId);
    if (!status.location?.worktree || status.location.worktree.id !== request.worktreeId ||
      (managed && status.location.worktree.threadId !== request.threadId))
      throw new Error("工作树记录已变化，请刷新后重试。");
    if (this.store.listWorktreeThreads(request.worktreeId).some(thread =>
      ["running", "queued", "awaiting_plan"].includes(thread.status)))
      throw new Error("请先结束当前运行或待批准的计划，再操作工作树。");
    const errorAllowed = (allowError === "discard_missing" && status.canDiscardMissing) ||
      (allowError === "delete_archived" && status.canDeleteArchived);
    if (status.error && !errorAllowed) throw new Error(status.error);
    if (request.bulk && status.shared) throw new Error("其他对话正在使用这个工作树，已跳过。");
    if (request.expectedArtifacts && JSON.stringify(request.expectedArtifacts) !==
        JSON.stringify([...(status.dependencyDirs ?? []), ...(status.buildOutputs ?? [])]))
      throw new Error("可清理产物已变化，请刷新后再试。");
    return status as ThreadWorktreeStatus & {
      location: ThreadWorkLocation & { worktree: ThreadWorktreeRecord };
    };
  }
  confirmMerged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.confirm(request, false);
  }
  confirmManagedMerged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.confirm(request, true);
  }
  private confirm(request: ThreadWorktreeActionRequest, managed: boolean): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      const status = await this.checked(request, managed);
      if (!status.branchCommit || !status.targetCommit)
        throw new Error("缺少可核验的分支提交，不能确认已并入。");
      if (
        request.expectedBranchCommit !== status.branchCommit ||
        request.expectedTargetCommit !== status.targetCommit
      ) {
        throw new Error("分支提交已变化，请刷新状态后重新确认。");
      }
      status.location.worktree.confirmedCommit = status.branchCommit;
      status.location.worktree.confirmedTargetCommit = status.targetCommit;
      status.location.worktree.updatedAt = new Date().toISOString();
      if (managed) this.persistManaged(status.location);
      else this.save(request.threadId, status.location);
      return managed ? this.managedStatusInner(request.worktreeId) : this.statusInner(request.threadId);
    });
  }
  cleanup(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.remove(request, false);
  }
  cleanupManaged(request: ThreadWorktreeActionRequest): Promise<ThreadWorktreeStatus> {
    return this.remove(request, true);
  }
  private remove(request: ThreadWorktreeActionRequest, managed: boolean): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      const status = await this.checked(request, managed);
      const { location } = status;
      const record = location.worktree;
      try {
        if ((request.expectedBranchCommit !== undefined && request.expectedBranchCommit !== status.branchCommit) ||
          (request.expectedTargetCommit !== undefined && request.expectedTargetCommit !== status.targetCommit))
          throw new Error("分支提交已变化，请刷新状态后重新确认清理。");
        if (!status.canClean) {
          const affected = [...status.changedFiles, ...(status.protectedIgnoredFiles ?? [])];
          throw new Error([
            ...(status.blockingReasons ?? ["不能清理该工作树。"]),
            ...(affected.length ? [affected.slice(0, 12).join("、") + (affected.length > 12 ? "（其余请在详情展开）" : "")] : []),
          ].join("\n"));
        }
        const entries = await this.registrations(record.workspacePath);
        if (entries.some((e) => e.path === path.resolve(record.worktreePath))) {
          if (status.dependencyDirs?.length || status.buildOutputs?.length) {
            await this.trashCheckout(record, async staged => {
              const fresh = await readCleanupFiles(this.runner, staged);
              if (fresh.changedFiles.length || fresh.protectedIgnoredFiles.length ||
                  await this.commit(staged, "HEAD") !== status.branchCommit ||
                  await this.commit(record.workspacePath, `refs/heads/${record.targetBranch}`) !== status.targetCommit ||
                  await this.ownedCommit(record) !== status.ownedBranchCommit)
                throw new Error("工作树或分支已变化，仍有改动或受保护的忽略文件，请刷新后再试。");
            });
          } else {
            if (status.exists) {
              const fresh = await readCleanupFiles(this.runner, record.worktreePath);
              if (fresh.changedFiles.length || fresh.ignoredFiles.length ||
                  await this.commit(record.worktreePath, "HEAD") !== status.branchCommit)
                throw new Error("工作树已变化，仍有改动或忽略文件，请刷新后再试。");
            }
            await this.git(record.workspacePath, ["worktree", "remove", record.worktreePath]);
          }
        }
        if (await this.present(record.worktreePath)) throw new Error("工作树目录仍存在，未删除分支。");
        // Compare-and-delete only the acknowledged/proven tip. Never use branch -D or worktree --force.
        if (status.ownedBranchCommit)
          await this.git(record.workspacePath, [
            "update-ref",
            "-d",
            `refs/heads/${record.branchName}`,
            status.ownedBranchCommit,
          ]);
        this.markRemoved(location);
      } catch (error) {
        record.error = error instanceof Error ? error.message : String(error);
        record.updatedAt = new Date().toISOString();
        this.persistManaged(location);
        throw error;
      }
      return managed ? this.managedStatusInner(request.worktreeId) : this.statusInner(request.threadId);
    });
  }
  selectLocation(request: ThreadWorkLocationRequest): Promise<ThreadWorktreeStatus> {
    return this.exclusiveThread(request.threadId, async () => {
      const status = await this.statusInner(request.threadId);
      const location = status.location;
      if (location?.mode !== "needs_choice") throw new Error("工作位置仍可使用，无需重新选择。");
      if (location.worktree && request.worktreeId !== location.worktree.id)
        throw new Error("工作树记录已变化，请刷新后重试。");
      if (request.choice === "project") {
        if (status.exists) throw new Error("旧工作树仍存在，请先核验并清理。");
        this.save(request.threadId, { ...location, mode: "direct", contextResetPending: true });
      } else if (request.choice === "new_worktree") {
        this.save(request.threadId, { ...location, contextResetPending: true });
        return this.createInner(request.threadId);
      } else if (request.choice === "reattach") {
        if (!status.canReattach || !location.worktree) throw new Error("旧分支当前不能重新挂载。");
        const record = location.worktree;
        try {
          if (status.exists) {
            location.mode = "isolated";
            location.contextResetPending = true;
            this.persistManaged(location, true);
            return this.statusInner(request.threadId);
          }
          // Remove only this verified missing registration; never prune unrelated worktrees.
          const entries = await this.registrations(record.workspacePath);
          if (entries.some((e) => e.path === path.resolve(record.worktreePath))) {
            await this.git(record.workspacePath, ["worktree", "remove", record.worktreePath]);
          }
          await fs.mkdir(path.dirname(record.worktreePath), { recursive: true });
          const branch = record.checkoutBranch ?? record.branchName;
          const revision = branch || record.lastHeadCommit;
          if (!revision) throw new Error("缺少可恢复的工作树提交。");
          await this.git(record.workspacePath, ["worktree", "add", ...(branch ? [] : ["--detach"]),
            record.worktreePath, revision]);
          await this.bindGitIdentity(record);
          record.state = "active";
          delete record.error;
          location.mode = "isolated";
          location.contextResetPending = true;
          record.updatedAt = new Date().toISOString();
          record.lastUsedAt = record.updatedAt;
          this.save(request.threadId, location);
          this.persistManaged(location, true);
        } catch (error) {
          record.error = error instanceof Error ? error.message : String(error);
          this.save(request.threadId, location);
          throw error;
        }
      } else throw new Error("无效的后续工作位置。");
      return this.statusInner(request.threadId);
    });
  }
  async resolve(threadId: string): Promise<{ cwd: string; worktreePlan: WorktreePlan; isolated: boolean }> {
    const status = await this.status(threadId);
    const thread = this.thread(threadId);
    if (status.location?.mode === "needs_choice")
      throw new Error("工作树已清理或丢失。请先选择「在项目目录继续」或「新建隔离工作树」。");
    const isolated = status.location?.mode === "isolated";
    if (isolated && (!status.exists || status.error)) throw new Error(status.error || "隔离工作树不可用。");
    const record = status.location?.worktree;
    if (isolated && !record) throw new Error("隔离工作树缺少创建记录，无法启动运行时。");
    const cwd = isolated && record ? record.worktreePath : thread.workspacePath;
    if (record && isolated) await this.assertAntigravitySessionOwner(record, threadId);
    if (thread.coreKind === "acp" && thread.acpAgentId === "antigravity") {
      await this.assertAntigravityProjectAccess(cwd, threadId);
    }
    return {
      cwd,
      isolated,
      worktreePlan: {
        workspacePath: thread.workspacePath,
        worktreePath: cwd,
        branchName: record?.checkoutBranch ?? record?.branchName ?? "",
      },
    };
  }
}
