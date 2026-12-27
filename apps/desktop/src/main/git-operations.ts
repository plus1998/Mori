import { sendGitInput } from "./git-stdin";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, open, readFile, readlink, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parseUnifiedDiffStats } from "../shared/worktree-merge";
import { getWorkspaceDiffSummary, type WorkspaceDiffContext } from "./workspace-diff-summary";
import { openWorkspaceFileForStreaming } from "./workspace-file-browser";
import { resolveGitExecutable } from "./workspace-inspect";

const execFileAsync = promisify(execFile);

export const COMMIT_DIFF_MAX_CHARS = 100_000;

export interface GitCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type GitRunner = (
  args: string[],
  cwd: string,
  options?: { stdin?: string; signal?: AbortSignal },
) => Promise<GitCommandResult>;

export interface GhAvailability {
  available: boolean;
  authenticated: boolean;
  reason?: string;
}

export interface GitWorkingTreeStatus {
  workspacePath: string;
  isGitRepository: boolean;
  hasGitCommits: boolean;
  branch?: string;
  branches: string[];
  dirtyFileCount: number;
  insertions: number;
  deletions: number;
  canCommit: boolean;
  aheadCount: number;
  behindCount: number;
  hasUpstream: boolean;
  remoteOriginUrl?: string;
  gh: GhAvailability;
}

export const DEFAULT_GIT_AUTOFETCH_PERIOD_SECONDS = 180;

const lastFetchAtByWorkspace = new Map<string, number>();

export function markWorkspaceFetched(workspacePath: string, at = Date.now()): void {
  lastFetchAtByWorkspace.set(path.resolve(workspacePath), at);
}

export function isWorkspaceFetchStale(
  workspacePath: string,
  maxAgeMs = DEFAULT_GIT_AUTOFETCH_PERIOD_SECONDS * 1000,
): boolean {
  const last = lastFetchAtByWorkspace.get(path.resolve(workspacePath));
  return last === undefined || Date.now() - last >= maxAgeMs;
}

export async function fetchFromOrigin(
  workspacePath: string,
  run: GitRunner = defaultGitRunner,
  options: { remote?: string; prune?: boolean } = {},
): Promise<{ ok: boolean; output: string }> {
  const cwd = path.resolve(workspacePath);
  const remote = options.remote?.trim() || "origin";
  const remoteUrl = await run(["git", "remote", "get-url", remote], cwd);
  if (remoteUrl.exitCode !== 0 || !remoteUrl.stdout.trim()) {
    return { ok: false, output: "" };
  }

  const args = ["git", "fetch", remote];
  if (options.prune) {
    args.push("--prune");
  }
  const result = await run(args, cwd);
  if (result.exitCode === 0) {
    markWorkspaceFetched(cwd);
  }
  return {
    ok: result.exitCode === 0,
    output: (result.stdout.trim() || result.stderr.trim()).trim(),
  };
}

async function resolveSyncRevRange(
  cwd: string,
  branch: string | undefined,
  run: GitRunner,
  prefetched?: { upstream?: GitCommandResult; hasOrigin?: boolean },
): Promise<{ revRange?: string; hasUpstream: boolean }> {
  const upstream =
    prefetched?.upstream ?? (await run(["git", "rev-parse", "--abbrev-ref", "@{upstream}"], cwd));
  if (upstream.exitCode === 0 && upstream.stdout.trim()) {
    return { revRange: "@{upstream}...HEAD", hasUpstream: true };
  }

  if (branch && branch !== "detached") {
    const originBranch = await run(["git", "rev-parse", "--verify", `refs/remotes/origin/${branch}`], cwd);
    if (originBranch.exitCode === 0) {
      return { revRange: `origin/${branch}...HEAD`, hasUpstream: true };
    }
  }

  if (prefetched?.hasOrigin !== undefined) {
    return { hasUpstream: prefetched.hasOrigin };
  }
  const originUrl = await run(["git", "remote", "get-url", "origin"], cwd);
  return { hasUpstream: originUrl.exitCode === 0 && Boolean(originUrl.stdout.trim()) };
}

export const GIT_COMMITS_PAGE_SIZE = 5;

export interface GitCommitRecord {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  relativeDate: string;
  decorations: string[];
  tags: string[];
  parents: string[];
  authorEmail?: string;
  authoredAt?: string;
  isHead?: boolean;
  branches?: string[];
  remoteBranches?: string[];
}

export interface GitGetCommitDetailRequest {
  workspacePath: string;
  sha: string;
}

export interface GitCommitDetailFile {
  path: string;
  previousPath?: string;
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "other";
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface GitCommitDetailResult {
  sha: string;
  shortSha: string;
  parents: string[];
  subject: string;
  body: string;
  author: string;
  authorEmail: string;
  authoredAt: string;
  relativeDate: string;
  committer: string;
  committedAt: string;
  decorations: string[];
  branches: string[];
  remoteBranches: string[];
  tags: string[];
  isHead: boolean;
  files: GitCommitDetailFile[];
  totalAdditions: number;
  totalDeletions: number;
}

export interface WorkspaceDiffResult {
  workspacePath: string;
  revision?: number;
  watchError?: string;
  patch: string;
  patchTruncated: boolean;
  fileCount: number;
  files: Array<{
    path: string;
    additions: number;
    deletions: number;
    status: "modified" | "untracked" | "added" | "deleted";
    revision?: number;
    previousPath?: string;
    binary?: boolean;
    originalContent: string;
    currentContent: string;
  }>;
  totalAdditions: number;
  totalDeletions: number;
}

export type WorkspaceDiffFileStatus = "modified" | "untracked" | "added" | "deleted";

/** 图片预览数据，随单文件 diff 惰性加载。 */
export interface WorkspaceFileDiffImagePreview {
  mimeType: string;
  base64: string;
  /** workingTree：当前工作区版本；head：文件已删除，回退为 HEAD 版本。 */
  source: "workingTree" | "head";
}

/** Single-file unified patch for lazy review/diff views. */
export interface WorkspaceFileDiffResult {
  path: string;
  patch: string;
  patchTruncated: boolean;
  additions: number;
  deletions: number;
  status: WorkspaceDiffFileStatus;
  /** git 判定为二进制内容，patch 中不含文本行，review 视图需特殊渲染。 */
  binary: boolean;
  /** 支持的二进制图片或 SVG 可同时携带预览。 */
  imagePreview?: WorkspaceFileDiffImagePreview;
}

export interface CommitDiffContext {
  stagedNameStatus: string;
  stagedStat: string;
  stagedPatch: string;
  stagedPatchTruncated: boolean;
  unstagedNameStatus?: string;
  unstagedPatch?: string;
  unstagedPatchTruncated?: boolean;
  untrackedFiles?: string[];
  untrackedTotalCount?: number;
  untrackedPatch?: string;
  untrackedPatchTruncated?: boolean;
  recentCommits: string;
}

function stripGitPrefix(args: string[]): string[] {
  return args[0] === "git" ? args.slice(1) : args;
}

export function createGitRunner(runCommand: GitRunner): GitRunner {
  return async (args, cwd, options) => runCommand(stripGitPrefix(args), cwd, options);
}

export async function defaultGitRunner(
  args: string[],
  cwd: string,
  options?: { stdin?: string; signal?: AbortSignal },
): Promise<GitCommandResult> {
  return new Promise((resolve) => {
    const child = execFile(
      resolveGitExecutable(),
      stripGitPrefix(args),
      {
        cwd,
        maxBuffer: 12 * 1024 * 1024,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      (error, stdout, stderr) => {
        const failed = (error ?? inputFailure()) as (NodeJS.ErrnoException & { code?: number }) | undefined;
        resolve({
          exitCode: failed ? (typeof failed.code === "number" ? failed.code : 1) : 0,
          stdout: String(stdout ?? ""),
          stderr: String(stderr || inputFailure()?.message || failed?.message || ""),
        });
      },
    );
    const inputFailure = sendGitInput(child, options?.stdin, "git.operations");
  });
}

async function runGitOk(run: GitRunner, cwd: string, args: string[]): Promise<string> {
  const result = await run(args, cwd);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `git ${args.join(" ")} failed`);
  }
  return result.stdout.trim();
}

function parseNumstat(stdout: string): { insertions: number; deletions: number } {
  let insertions = 0;
  let deletions = 0;
  for (const line of stdout.split("\n")) {
    const parts = line.trim().split("\t");
    if (parts.length < 3) {
      continue;
    }
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10);
    const removed = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10);
    if (!Number.isNaN(added)) {
      insertions += added;
    }
    if (!Number.isNaN(removed)) {
      deletions += removed;
    }
  }
  return { insertions, deletions };
}

function truncatePatch(patch: string, maxChars: number): { text: string; truncated: boolean } {
  if (patch.length <= maxChars) {
    return { text: patch, truncated: false };
  }
  return {
    text: `${patch.slice(0, maxChars)}\n\n…（diff 已截断，共 ${patch.length} 字符）`,
    truncated: true,
  };
}

const WORKSPACE_DIFF_FILE_MAX_CHARS = 2 * 1024 * 1024;

function isWorkspaceRelativePath(cwd: string, filePath: string): boolean {
  const absolutePath = path.resolve(cwd, filePath);
  const relativePath = path.relative(cwd, absolutePath);
  return relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
}

function limitDiffFileContent(content: string): string {
  if (content.length <= WORKSPACE_DIFF_FILE_MAX_CHARS) return content;
  return `${content.slice(0, WORKSPACE_DIFF_FILE_MAX_CHARS)}\n`;
}

async function readWorkspaceDiffContents(
  cwd: string,
  filePath: string,
  run: GitRunner,
): Promise<{ originalContent: string; currentContent: string }> {
  if (!isWorkspaceRelativePath(cwd, filePath)) {
    return { originalContent: "", currentContent: "" };
  }

  const original = await run(["git", "show", `HEAD:${filePath}`], cwd);
  let currentContent = "";
  try {
    currentContent = await readFile(path.resolve(cwd, filePath), "utf8");
  } catch {
    currentContent = "";
  }

  return {
    originalContent: original.exitCode === 0 ? limitDiffFileContent(original.stdout) : "",
    currentContent: limitDiffFileContent(currentContent),
  };
}

let cachedGhExecutable: string | undefined;

function resolveGhExecutable(): string | undefined {
  if (cachedGhExecutable !== undefined) {
    return cachedGhExecutable || undefined;
  }
  for (const candidate of ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", "gh"]) {
    if (candidate === "gh" || existsSync(candidate)) {
      cachedGhExecutable = candidate;
      return candidate;
    }
  }
  cachedGhExecutable = "";
  return undefined;
}

export async function checkGhAvailability(): Promise<GhAvailability> {
  const gh = resolveGhExecutable();
  if (!gh) {
    return { available: false, authenticated: false, reason: "未找到 gh 命令" };
  }
  try {
    const version = await execFileAsync(gh, ["--version"], { maxBuffer: 1024 * 1024 });
    if (!String(version.stdout).trim()) {
      return { available: false, authenticated: false, reason: "gh 不可用" };
    }
  } catch {
    return { available: false, authenticated: false, reason: "gh 不可用" };
  }
  try {
    await execFileAsync(gh, ["auth", "status"], { maxBuffer: 1024 * 1024 });
    return { available: true, authenticated: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { available: true, authenticated: false, reason: message.trim() || "未登录 GitHub CLI" };
  }
}

const UNCHECKED_GH_AVAILABILITY: GhAvailability = {
  available: false,
  authenticated: false,
};

export async function getGitWorkingTreeStatus(
  workspacePath: string,
  run: GitRunner = defaultGitRunner,
  options: {
    fetchIfStale?: boolean;
    includeGh?: boolean;
    readSummary?: () => Promise<WorkspaceDiffResult>;
  } = {},
): Promise<GitWorkingTreeStatus> {
  const resolvedPath = path.resolve(workspacePath);
  const ghPromise =
    options.includeGh === true ? checkGhAvailability() : Promise.resolve(UNCHECKED_GH_AVAILABILITY);
  const revParse = await run(["git", "rev-parse", "--show-toplevel"], resolvedPath);
  if (revParse.exitCode !== 0) {
    return {
      workspacePath: resolvedPath,
      isGitRepository: false,
      hasGitCommits: false,
      branches: [],
      dirtyFileCount: 0,
      insertions: 0,
      deletions: 0,
      canCommit: false,
      aheadCount: 0,
      behindCount: 0,
      hasUpstream: false,
      gh: await ghPromise,
    };
  }

  // Interactive status reads must stay purely local; remote fetch is handled by GitAutoFetcher or explicit fetch.
  if (options.fetchIfStale === true && isWorkspaceFetchStale(resolvedPath)) {
    await fetchFromOrigin(resolvedPath, run);
  }

  const readTreeStats = async (): Promise<{
    dirtyFileCount: number;
    insertions: number;
    deletions: number;
  }> => {
    if (options.readSummary) {
      const summary = await options.readSummary();
      return {
        dirtyFileCount: summary.fileCount,
        insertions: summary.totalAdditions,
        deletions: summary.totalDeletions,
      };
    }
    const [status, numstat] = await Promise.all([
      run(["git", "status", "--short"], resolvedPath),
      run(["git", "diff", "--numstat", "HEAD"], resolvedPath),
    ]);
    const dirtyFileCount =
      status.exitCode === 0 ? status.stdout.split("\n").filter((line) => line.trim()).length : 0;
    const { insertions, deletions } =
      numstat.exitCode === 0 ? parseNumstat(numstat.stdout) : { insertions: 0, deletions: 0 };
    return { dirtyFileCount, insertions, deletions };
  };

  const [headResult, branchResult, branchesRaw, upstreamResult, remote, treeStats, gh] = await Promise.all([
    run(["git", "rev-parse", "--verify", "HEAD"], resolvedPath),
    run(["git", "branch", "--show-current"], resolvedPath),
    run(["git", "branch", "--format=%(refname:short)"], resolvedPath),
    run(["git", "rev-parse", "--abbrev-ref", "@{upstream}"], resolvedPath),
    run(["git", "remote", "get-url", "origin"], resolvedPath),
    readTreeStats(),
    ghPromise,
  ]);

  const hasGitCommits = headResult.exitCode === 0;
  const branch = branchResult.exitCode === 0 ? branchResult.stdout.trim() || "detached" : undefined;
  const branches =
    branchesRaw.exitCode === 0
      ? branchesRaw.stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
      : branch
        ? [branch]
        : [];
  const remoteOriginUrl = remote.exitCode === 0 ? remote.stdout.trim() : undefined;

  let aheadCount = 0;
  let behindCount = 0;
  const { revRange, hasUpstream } = await resolveSyncRevRange(resolvedPath, branch, run, {
    upstream: upstreamResult,
    hasOrigin: Boolean(remoteOriginUrl),
  });
  if (revRange) {
    const counts = await run(["git", "rev-list", "--left-right", "--count", revRange], resolvedPath);
    if (counts.exitCode === 0) {
      const parts = counts.stdout.trim().split(/\s+/);
      behindCount = Number.parseInt(parts[0] ?? "0", 10) || 0;
      aheadCount = Number.parseInt(parts[1] ?? "0", 10) || 0;
    }
  }

  return {
    workspacePath: resolvedPath,
    isGitRepository: true,
    hasGitCommits,
    ...(branch && { branch }),
    branches,
    dirtyFileCount: treeStats.dirtyFileCount,
    insertions: treeStats.insertions,
    deletions: treeStats.deletions,
    canCommit: treeStats.dirtyFileCount > 0,
    aheadCount,
    behindCount,
    hasUpstream,
    ...(remoteOriginUrl && { remoteOriginUrl }),
    gh,
  };
}

function parseGitLogDecorations(raw: string): {
  decorations: string[];
  tags: string[];
  isHead: boolean;
  branches: string[];
  remoteBranches: string[];
} {
  const trimmed = raw.trim().replace(/^\(|\)$/g, "").trim();
  if (!trimmed) {
    return { decorations: [], tags: [], isHead: false, branches: [], remoteBranches: [] };
  }
  const labels = new Set<string>();
  const tags = new Set<string>();
  const branches = new Set<string>();
  const remoteBranches = new Set<string>();
  let isHead = false;

  for (const part of trimmed.split(",")) {
    const item = part.trim();
    if (!item) continue;

    const tagMatch = item.match(/^tag:\s*(.+)$/);
    if (tagMatch?.[1]) {
      const tagName = tagMatch[1].trim().replace(/^refs\/tags\//, "");
      if (tagName) tags.add(tagName);
      continue;
    }

    const headMatch = item.match(/^HEAD\s*->\s*(.+)$/);
    if (headMatch?.[1]) {
      isHead = true;
      const branchName = headMatch[1].trim().replace(/^refs\/heads\//, "");
      if (branchName) {
        labels.add(branchName);
        branches.add(branchName);
      }
      continue;
    }

    if (item === "HEAD") {
      isHead = true;
      continue;
    }

    // Remote symbolic HEAD like "origin/HEAD -> origin/main" or "refs/remotes/origin/HEAD"
    const remoteSymMatch = item.match(/^(?:refs\/remotes\/)?[^/\s]+\/HEAD(?:\s*->\s*(.+))?$/);
    if (remoteSymMatch) {
      if (remoteSymMatch[1]) {
        const target = remoteSymMatch[1].trim().replace(/^refs\/remotes\//, "");
        if (target) {
          labels.add(target);
          remoteBranches.add(target);
        }
      }
      continue;
    }

    if (item.startsWith("refs/remotes/")) {
      const remoteName = item.slice("refs/remotes/".length);
      if (remoteName) {
        labels.add(remoteName);
        remoteBranches.add(remoteName);
      }
      continue;
    }

    if (item.startsWith("refs/heads/")) {
      const branchName = item.slice("refs/heads/".length);
      if (branchName) {
        labels.add(branchName);
        branches.add(branchName);
      }
      continue;
    }

    if (item.startsWith("refs/tags/")) {
      const tagName = item.slice("refs/tags/".length);
      if (tagName) tags.add(tagName);
      continue;
    }

    if (item.startsWith("refs/stash")) {
      continue;
    }

    if (/^(?:origin|upstream|remotes)\//.test(item)) {
      const remoteName = item.replace(/^remotes\//, "");
      labels.add(remoteName);
      remoteBranches.add(remoteName);
      continue;
    }

    labels.add(item);
    branches.add(item);
  }
  return {
    decorations: [...labels],
    tags: [...tags],
    isHead,
    branches: [...branches],
    remoteBranches: [...remoteBranches],
  };
}

function parseGitLogLine(line: string): GitCommitRecord {
  const [
    sha = "",
    shortSha = "",
    subject = "",
    author = "",
    relativeDate = "",
    decorationsRaw = "",
    parentsRaw = "",
    authorEmail = "",
    authoredAt = "",
  ] = line.split("\x1f");
  const parsed = parseGitLogDecorations(decorationsRaw);
  return {
    sha,
    shortSha,
    subject,
    author,
    relativeDate,
    decorations: parsed.decorations,
    tags: parsed.tags,
    parents: parentsRaw ? parentsRaw.split(/\s+/).filter(Boolean) : [],
    ...(authorEmail ? { authorEmail } : {}),
    ...(authoredAt ? { authoredAt } : {}),
    ...(parsed.isHead ? { isHead: true } : {}),
    ...(parsed.branches.length ? { branches: parsed.branches } : {}),
    ...(parsed.remoteBranches.length ? { remoteBranches: parsed.remoteBranches } : {}),
  };
}

export async function listGitCommits(
  workspacePath: string,
  options: { skip: number; limit: number; all?: boolean },
  run: GitRunner = defaultGitRunner,
): Promise<{ commits: GitCommitRecord[]; hasMore: boolean }> {
  const cwd = path.resolve(workspacePath);
  const revParse = await run(["git", "rev-parse", "--show-toplevel"], cwd);
  if (revParse.exitCode !== 0) return { commits: [], hasMore: false };
  const hasGitCommits = (await run(["git", "rev-parse", "--verify", "HEAD"], cwd)).exitCode === 0;
  if (!hasGitCommits) return { commits: [], hasMore: false };
  const skip = Math.max(0, options.skip);
  const limit = Math.max(1, options.limit);
  const fetchCount = limit + 1;
  const args = [
    "git",
    "log",
    `--skip=${skip}`,
    "-n",
    String(fetchCount),
    "--decorate=full",
    "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%cr%x1f%d%x1f%P%x1f%ae%x1f%aI",
  ];
  if (options.all === true) {
    args.push("--all", "--date-order");
  } else {
    args.push("--date-order");
  }
  const result = await run(args, cwd);
  if (result.exitCode !== 0) return { commits: [], hasMore: false };
  const lines = result.stdout.split("\n").filter(Boolean);
  const hasMore = lines.length > limit;
  return { commits: lines.slice(0, limit).map(parseGitLogLine), hasMore };
}

function mapDiffStatus(code: string): GitCommitDetailFile["status"] {
  switch (code[0]) {
    case "A":
      return "added";
    case "M":
      return "modified";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "copied";
    default:
      return "other";
  }
}

export async function getGitCommitDetail(
  workspacePath: string,
  sha: string,
  run: GitRunner = defaultGitRunner,
): Promise<GitCommitDetailResult> {
  const cwd = path.resolve(workspacePath);
  const meta = await run(
    [
      "git",
      "show",
      "--no-patch",
      "--decorate=full",
      "--pretty=format:%H%x1f%h%x1f%P%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%cr%x1f%cn%x1f%cI%x1f%d",
      sha,
    ],
    cwd,
  );
  if (meta.exitCode !== 0) {
    throw new Error(meta.stderr.trim() || meta.stdout.trim() || `git show ${sha} failed`);
  }
  const parts = meta.stdout.split("\x1f");
  if (parts.length < 12) {
    throw new Error(`git show ${sha} returned unexpected format`);
  }
  const [
    fullSha = "",
    shortSha = "",
    parentsRaw = "",
    subject = "",
    body = "",
    author = "",
    authorEmail = "",
    authoredAt = "",
    relativeDate = "",
    committer = "",
    committedAt = "",
    decorationsRaw = "",
  ] = parts;
  const parsed = parseGitLogDecorations(decorationsRaw);
  const nameStatus = await run(
    ["git", "diff-tree", "--no-commit-id", "--name-status", "-r", "-m", "--first-parent", "--root", "-z", sha],
    cwd,
  );
  if (nameStatus.exitCode !== 0) {
    throw new Error(nameStatus.stderr.trim() || nameStatus.stdout.trim() || `git diff-tree --name-status ${sha} failed`);
  }
  const numstat = await run(
    ["git", "diff-tree", "--no-commit-id", "--numstat", "-r", "-m", "--first-parent", "--root", "-z", sha],
    cwd,
  );
  if (numstat.exitCode !== 0) {
    throw new Error(numstat.stderr.trim() || numstat.stdout.trim() || `git diff-tree --numstat ${sha} failed`);
  }

  const tokens = nameStatus.stdout.split("\0").filter((t) => t.length > 0);
  type Entry = { status: GitCommitDetailFile["status"]; path: string; previousPath?: string };
  const entries: Entry[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const code = tokens[i] ?? "";
    const status = mapDiffStatus(code);
    if (status === "renamed" || status === "copied") {
      const prev = tokens[i + 1] ?? "";
      const cur = tokens[i + 2] ?? "";
      i += 2;
      if (cur) {
        entries.push({ status, path: cur, ...(prev ? { previousPath: prev } : {}) });
      }
    } else {
      const filePath = tokens[i + 1] ?? "";
      i += 1;
      if (filePath) {
        entries.push({ status, path: filePath });
      }
    }
  }

  const rawNum = numstat.stdout.split("\0");
  type Stat = { additions: number; deletions: number; binary: boolean; path: string };
  const stats: Stat[] = [];
  for (let i = 0; i < rawNum.length; i += 1) {
    const rec = rawNum[i] ?? "";
    if (!rec) continue;
    const tabParts = rec.split("\t");
    if (tabParts.length < 3) continue;
    const [aStr = "0", dStr = "0", p = ""] = tabParts;
    const binary = aStr === "-" && dStr === "-";
    const additions = binary ? 0 : Number.parseInt(aStr, 10) || 0;
    const deletions = binary ? 0 : Number.parseInt(dStr, 10) || 0;
    let statPath = p;
    if (!statPath) {
      // git diff-tree --numstat -z emits "add\tdel\t\0oldPath\0newPath\0" for renames/copies
      const newPath = rawNum[i + 2] ?? rawNum[i + 1] ?? "";
      statPath = newPath;
      i += rawNum[i + 2] !== undefined ? 2 : 1;
    }
    if (statPath) {
      stats.push({ additions, deletions, binary, path: statPath });
    }
  }

  const statByPath = new Map<string, Stat>();
  for (const s of stats) {
    statByPath.set(s.path, s);
  }

  const files: GitCommitDetailFile[] = entries.map((e) => {
    const s = statByPath.get(e.path) ?? (e.previousPath ? statByPath.get(e.previousPath) : undefined);
    return {
      path: e.path,
      ...(e.previousPath ? { previousPath: e.previousPath } : {}),
      status: e.status,
      additions: s?.additions ?? 0,
      deletions: s?.deletions ?? 0,
      binary: s?.binary ?? false,
    };
  });
  const finalFiles = files.length
    ? files
    : stats.map((s) => ({
        path: s.path,
        status: "modified" as const,
        additions: s.additions,
        deletions: s.deletions,
        binary: s.binary,
      }));
  return {
    sha: fullSha,
    shortSha,
    parents: parentsRaw ? parentsRaw.split(/\s+/).filter(Boolean) : [],
    subject,
    body: body.replace(/\n+$/, ""),
    author,
    authorEmail,
    authoredAt,
    relativeDate,
    committer,
    committedAt,
    decorations: parsed.decorations,
    branches: parsed.branches,
    remoteBranches: parsed.remoteBranches,
    tags: parsed.tags,
    isHead: parsed.isHead,
    files: finalFiles,
    totalAdditions: finalFiles.reduce((sum, f) => sum + f.additions, 0),
    totalDeletions: finalFiles.reduce((sum, f) => sum + f.deletions, 0),
  };
}

export async function checkoutGitBranch(
  workspacePath: string,
  branch: string,
  run: GitRunner = defaultGitRunner,
): Promise<void> {
  const trimmed = branch.trim();
  if (!trimmed) {
    throw new Error("分支名不能为空");
  }
  await runGitOk(run, path.resolve(workspacePath), ["git", "checkout", trimmed]);
}

export async function createGitBranch(
  workspacePath: string,
  branch: string,
  run: GitRunner = defaultGitRunner,
): Promise<void> {
  const trimmed = branch.trim();
  if (!trimmed) {
    throw new Error("分支名不能为空");
  }
  await runGitOk(run, path.resolve(workspacePath), ["git", "checkout", "-b", trimmed]);
}

async function workspaceHasGitCommits(cwd: string, run: GitRunner): Promise<boolean> {
  return (await run(["git", "rev-parse", "--verify", "HEAD"], cwd)).exitCode === 0;
}

async function hasUntrackedWorkspacePath(cwd: string, filePath: string, run: GitRunner): Promise<boolean> {
  const result = await run(["git", "ls-files", "--others", "--exclude-standard", "--", filePath], cwd);
  if (result.exitCode !== 0) {
    return false;
  }
  return result.stdout.split("\n").some((line) => line.trim().length > 0);
}

export interface DiscardWorkspaceChangesResult {
  discardedPaths: string[];
}

export async function discardWorkspaceChanges(
  workspacePath: string,
  options: { path?: string } = {},
  run: GitRunner = defaultGitRunner,
): Promise<DiscardWorkspaceChangesResult> {
  const cwd = path.resolve(workspacePath);
  const revParse = await run(["git", "rev-parse", "--show-toplevel"], cwd);
  if (revParse.exitCode !== 0) {
    throw new Error("不是 Git 仓库，无法撤掉变更。");
  }

  const hasHead = await workspaceHasGitCommits(cwd, run);
  const targetPath = options.path?.trim();

  if (!targetPath) {
    if (hasHead) {
      await runGitOk(run, cwd, ["git", "reset", "--hard", "HEAD"]);
    }
    await runGitOk(run, cwd, ["git", "clean", "-fd"]);
    return { discardedPaths: [] };
  }

  let targetIsDirectory = false;
  try {
    targetIsDirectory = (await stat(path.resolve(cwd, targetPath))).isDirectory();
  } catch {
    // A deleted tracked path has no working-tree stat; git restore below handles it.
  }

  const hasUntracked = await hasUntrackedWorkspacePath(cwd, targetPath, run);
  if (hasUntracked) {
    await runGitOk(run, cwd, ["git", "clean", "-f", ...(targetIsDirectory ? ["-d"] : []), "--", targetPath]);
    if (!targetIsDirectory) {
      return { discardedPaths: [targetPath] };
    }
  }

  if (!hasHead) {
    if (hasUntracked && targetIsDirectory) {
      return { discardedPaths: [targetPath] };
    }
    throw new Error(`文件 ${targetPath} 没有可撤掉的变更。`);
  }

  let hasTrackedWorkspacePath = true;
  if (targetIsDirectory) {
    const tracked = await run(["git", "ls-files", "--", targetPath], cwd);
    hasTrackedWorkspacePath = tracked.exitCode === 0 && tracked.stdout.trim().length > 0;
  }
  if (hasTrackedWorkspacePath) {
    await runGitOk(run, cwd, ["git", "restore", "--source=HEAD", "--staged", "--worktree", "--", targetPath]);
  }
  return { discardedPaths: [targetPath] };
}

export async function getWorkspaceDiff(
  workspacePath: string,
  run: GitRunner = defaultGitRunner,
  options: { includeContents?: boolean; includePatch?: boolean } = {},
): Promise<WorkspaceDiffResult> {
  if (options.includeContents === false && options.includePatch === false) {
    return getWorkspaceDiffSummary(workspacePath, run);
  }
  const includeContents = options.includeContents !== false;
  const includePatch = options.includePatch !== false;
  const cwd = path.resolve(workspacePath);
  const revParse = await run(["git", "rev-parse", "--show-toplevel"], cwd);
  if (revParse.exitCode !== 0) {
    return {
      workspacePath: cwd,
      patch: "",
      patchTruncated: false,
      fileCount: 0,
      files: [],
      totalAdditions: 0,
      totalDeletions: 0,
    };
  }

  const patchParts: string[] = [];
  const headDiff = await run(["git", "diff", "HEAD"], cwd);
  if (headDiff.exitCode === 0 && headDiff.stdout.trim()) {
    patchParts.push(headDiff.stdout);
  }

  const untrackedPaths = new Set<string>();
  const untracked = await run(["git", "ls-files", "--others", "--exclude-standard"], cwd);
  if (untracked.exitCode === 0 && untracked.stdout.trim()) {
    for (const file of untracked.stdout
      .trim()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)) {
      untrackedPaths.add(file);
      const fileDiff = await run(["git", "diff", "--no-index", "--", "/dev/null", file], cwd);
      if (fileDiff.stdout.trim()) {
        patchParts.push(fileDiff.stdout);
      }
    }
  }

  const fullPatch = patchParts.join("\n");
  const truncated = truncatePatch(fullPatch, COMMIT_DIFF_MAX_CHARS);
  const summary = parseUnifiedDiffStats(fullPatch);
  const files = await Promise.all(
    summary.files.map(async (file) => {
      const contents = includeContents
        ? await readWorkspaceDiffContents(cwd, file.path, run)
        : { originalContent: "", currentContent: "" };
      let status: "modified" | "untracked" | "added" | "deleted" = "modified";
      if (untrackedPaths.has(file.path)) {
        status = "untracked";
      } else if (includeContents && !contents.originalContent && contents.currentContent) {
        status = "added";
      } else if (includeContents && contents.originalContent && !contents.currentContent) {
        status = "deleted";
      } else if (!includeContents) {
        // Status when contents are omitted: untracked set still known; otherwise modified.
        status = untrackedPaths.has(file.path) ? "untracked" : "modified";
      }
      return {
        ...file,
        status,
        ...contents,
      };
    }),
  );

  return {
    workspacePath: cwd,
    patch: includePatch ? truncated.text : "",
    patchTruncated: includePatch ? truncated.truncated : false,
    fileCount: files.length,
    files,
    totalAdditions: summary.totalAdditions,
    totalDeletions: summary.totalDeletions,
  };
}

function normalizeWorkspaceDiffPath(filePath: string): string {
  return path.sep === "\\" ? filePath.replace(/\\/g, "/") : filePath;
}

function inferDiffStatusFromPatch(patch: string, isUntracked: boolean): WorkspaceDiffFileStatus {
  if (isUntracked) {
    return "untracked";
  }
  if (/(^|\n)deleted file mode /m.test(patch) || /(^|\n)--- a\/.+\n\+\+\+ \/dev\/null/m.test(patch)) {
    return "deleted";
  }
  if (/(^|\n)new file mode /m.test(patch) || /(^|\n)--- \/dev\/null\n\+\+\+ b\//m.test(patch)) {
    return "added";
  }
  return "modified";
}

const SVG_MIME_TYPE = "image/svg+xml";
/** 可在 review 视图中直接预览的图片类型。 */
const IMAGE_PREVIEW_EXTENSIONS: ReadonlyMap<string, string> = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".svg", SVG_MIME_TYPE],
]);

const MAX_IMAGE_PREVIEW_BYTES = 20 * 1024 * 1024;

function isBinaryPatch(patch: string): boolean {
  return /(^|\n)Binary files [^\n]+ differ\n/.test(patch) || /(^|\n)GIT binary patch\n/.test(patch);
}

/**
 * SVG 的预览和文本 diff 独立。只有删除的 SVG 才从 HEAD 读取。
 */
async function readImagePreview(
  cwd: string,
  target: string,
  binary: boolean,
  status: WorkspaceDiffFileStatus,
): Promise<WorkspaceFileDiffImagePreview | undefined> {
  const mimeType = IMAGE_PREVIEW_EXTENSIONS.get(path.extname(target).toLowerCase());
  if (!mimeType || (!binary && mimeType !== SVG_MIME_TYPE)) return undefined;
  const worktreePath = path.join(cwd, target);
  if (mimeType !== SVG_MIME_TYPE || status !== "deleted") {
    try {
      const { handle, size } = await openWorkspaceFileForStreaming({
        workspacePath: cwd,
        filePath: worktreePath,
      });
      try {
        if (size > 0 && size <= MAX_IMAGE_PREVIEW_BYTES) {
          const bytes = await handle.readFile();
          if (bytes.length > 0 && bytes.length <= MAX_IMAGE_PREVIEW_BYTES) {
            return { mimeType, base64: bytes.toString("base64"), source: "workingTree" };
          }
        }
      } finally {
        await handle.close();
      }
    } catch {
      // Some change entries have no readable working-tree file.
    }
    if (mimeType === SVG_MIME_TYPE) return undefined;
  }
  try {
    const result = await execFileAsync(resolveGitExecutable(), ["cat-file", "blob", `HEAD:./${target}`], {
      cwd,
      encoding: "buffer",
      maxBuffer: MAX_IMAGE_PREVIEW_BYTES,
    });
    const stdout = result.stdout;
    if (!Buffer.isBuffer(stdout) || stdout.length === 0) return undefined;
    return { mimeType, base64: stdout.toString("base64"), source: "head" };
  } catch {
    return undefined;
  }
}

/** Single-file unified patch for lazy review/diff views. */
export async function getWorkspaceFileDiff(
  workspacePath: string,
  filePath: string,
  run: GitRunner = defaultGitRunner,
  options: {
    context?: WorkspaceDiffContext;
    file?: import("../shared/ipc").WorkspaceDiffResult["files"][number];
  } = {},
): Promise<WorkspaceFileDiffResult> {
  const cwd = path.resolve(workspacePath);
  const target = normalizeWorkspaceDiffPath(filePath);
  if (!target.trim()) {
    throw new Error("File path is required.");
  }
  if (!isWorkspaceRelativePath(cwd, target)) {
    throw new Error("Invalid file path.");
  }

  const empty: WorkspaceFileDiffResult = {
    path: target,
    patch: "",
    patchTruncated: false,
    additions: 0,
    deletions: 0,
    status: "modified",
    binary: false,
  };

  const revParse = options.context
    ? { exitCode: 0, stdout: options.context.root, stderr: "" }
    : await run(["git", "rev-parse", "--show-toplevel"], cwd);
  if (revParse.exitCode !== 0) {
    return empty;
  }
  const untracked = options.file
    ? { exitCode: 0, stdout: options.file.status === "untracked" ? target : "", stderr: "" }
    : await run(["git", "ls-files", "--others", "--exclude-standard", "-z", "--", target], cwd);
  if (untracked.exitCode !== 0) throw new Error(untracked.stderr || "Could not inspect Git file status");
  const isUntracked =
    untracked.exitCode === 0 &&
    untracked.stdout
      .split("\0")
      .map((line) => normalizeWorkspaceDiffPath(line))
      .filter(Boolean)
      .includes(target);

  let rawPatch = "";
  if (isUntracked || options.context?.hasHead === false) {
    const fileDiff = await run(["git", "diff", "--no-index", "--", "/dev/null", target], cwd);
    if (fileDiff.exitCode !== 0 && !(fileDiff.exitCode === 1 && fileDiff.stdout.trim())) {
      throw new Error(fileDiff.stderr || "Could not read untracked file diff");
    }
    rawPatch = fileDiff.stdout.trim() ? fileDiff.stdout : "";
  } else {
    const fileDiff = await run(
      options.context
        ? [
            "git",
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--relative",
            "HEAD",
            "--",
            ...[options.file?.previousPath, target]
              .filter((entry): entry is string => entry !== undefined)
              .map((entry) => `:(literal)${entry}`),
          ]
        : ["git", "diff", "HEAD", "--", target],
      cwd,
    );
    if (fileDiff.exitCode !== 0) throw new Error(fileDiff.stderr || "Could not read file diff");
    if (fileDiff.exitCode === 0 && fileDiff.stdout.trim()) {
      rawPatch = fileDiff.stdout;
    }
  }

  const truncated = truncatePatch(rawPatch, 2_000_000);
  const summary = parseUnifiedDiffStats(rawPatch);
  const fileStats =
    summary.files.find((file) => normalizeWorkspaceDiffPath(file.path) === target) ?? summary.files[0];
  const binary = isBinaryPatch(rawPatch);
  const status = inferDiffStatusFromPatch(rawPatch, isUntracked);
  const imagePreview = await readImagePreview(cwd, target, binary, status);

  return {
    path: target,
    patch: truncated.text,
    patchTruncated: truncated.truncated,
    additions: fileStats?.additions ?? 0,
    deletions: fileStats?.deletions ?? 0,
    status,
    binary,
    ...(imagePreview ? { imagePreview } : {}),
  };
}

const UNTRACKED_LIST_MAX_FILES = 200;
const UNTRACKED_PATCH_MAX_FILES = 50;
const UNTRACKED_BINARY_SNIFF_BYTES = 8_000;

async function readUntrackedFileDiffEntry(
  cwd: string,
  filePath: string,
  maxTextChars: number,
): Promise<{ patch: string; truncated: boolean } | undefined> {
  if (!isWorkspaceRelativePath(cwd, filePath)) {
    return undefined;
  }
  const absolutePath = path.resolve(cwd, filePath);
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }

  const normalizedPath = normalizeWorkspaceDiffPath(filePath);
  const header = `diff --git a/${normalizedPath} b/${normalizedPath}`;

  if (info.isSymbolicLink()) {
    const target = await readlink(absolutePath);
    return {
      patch: `${header}\nnew file mode 120000\n--- /dev/null\n+++ b/${normalizedPath}\n@@ -0,0 +1 @@\n+${target}\n`,
      truncated: false,
    };
  }

  if (info.isDirectory()) {
    return {
      patch: `${header}\nnew file mode 160000\n`,
      truncated: false,
    };
  }

  if (!info.isFile()) {
    return undefined;
  }

  const fileMode = (info.mode & 0o111) !== 0 ? "100755" : "100644";
  if (info.size === 0) {
    return {
      patch: `${header}\nnew file mode ${fileMode}\n`,
      truncated: false,
    };
  }

  const maxReadBytes = Math.min(
    info.size,
    Math.max(UNTRACKED_BINARY_SNIFF_BYTES, Math.min(maxTextChars * 4, COMMIT_DIFF_MAX_CHARS * 4)),
  );
  const handle = await open(absolutePath, "r");
  let bytesRead = 0;
  const buffer = Buffer.allocUnsafe(maxReadBytes);
  try {
    while (bytesRead < maxReadBytes) {
      const result = await handle.read(buffer, bytesRead, maxReadBytes - bytesRead, bytesRead);
      if (result.bytesRead === 0) break;
      bytesRead += result.bytesRead;
    }
  } finally {
    await handle.close();
  }

  const slice = buffer.subarray(0, bytesRead);
  const sniffLen = Math.min(bytesRead, UNTRACKED_BINARY_SNIFF_BYTES);
  if (slice.subarray(0, sniffLen).includes(0)) {
    return {
      patch: `${header}\nnew file mode ${fileMode}\nBinary files /dev/null and b/${normalizedPath} differ\n`,
      truncated: false,
    };
  }

  const partiallyRead = bytesRead < info.size;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const decoded = decoder.decode(slice, { stream: partiallyRead });
  const textTruncated = partiallyRead || decoded.length > maxTextChars;
  const text = decoded.length > maxTextChars ? decoded.slice(0, maxTextChars) : decoded;
  const normalizedText = text.replace(/\r\n/g, "\n");
  const endsWithNewline = normalizedText.endsWith("\n");
  const lines = endsWithNewline ? normalizedText.slice(0, -1).split("\n") : normalizedText.split("\n");
  const body = lines.map((line) => `+${line}`).join("\n");
  return {
    patch: `${header}\nnew file mode ${fileMode}\n--- /dev/null\n+++ b/${normalizedPath}\n@@ -0,0 +1,${lines.length} @@\n${body}\n`,
    truncated: textTruncated,
  };
}

async function collectUntrackedDiffContext(
  cwd: string,
  allUntrackedFiles: string[],
): Promise<{
  untrackedFiles: string[];
  untrackedTotalCount: number;
  untrackedPatch?: string;
  untrackedPatchTruncated?: boolean;
}> {
  const untrackedFiles = allUntrackedFiles.slice(0, UNTRACKED_LIST_MAX_FILES);
  const patchParts: string[] = [];
  let totalChars = 0;
  let truncated = allUntrackedFiles.length > UNTRACKED_PATCH_MAX_FILES;

  for (const file of allUntrackedFiles.slice(0, UNTRACKED_PATCH_MAX_FILES)) {
    const remainingChars = COMMIT_DIFF_MAX_CHARS - totalChars;
    if (remainingChars <= 0) {
      truncated = true;
      break;
    }
    const entry = await readUntrackedFileDiffEntry(cwd, file, remainingChars);
    if (!entry) {
      continue;
    }
    if (entry.truncated) {
      truncated = true;
    }
    patchParts.push(entry.patch);
    totalChars += entry.patch.length;
  }

  const rawPatch = patchParts.join("\n");
  if (!rawPatch) {
    return {
      untrackedFiles,
      untrackedTotalCount: allUntrackedFiles.length,
    };
  }
  const finalPatch = truncatePatch(rawPatch, COMMIT_DIFF_MAX_CHARS);
  return {
    untrackedFiles,
    untrackedTotalCount: allUntrackedFiles.length,
    untrackedPatch: finalPatch.text,
    untrackedPatchTruncated: truncated || finalPatch.truncated,
  };
}

export async function collectCommitDiffContext(
  workspacePath: string,
  includeUnstaged: boolean,
  run: GitRunner = defaultGitRunner,
): Promise<CommitDiffContext> {
  const cwd = path.resolve(workspacePath);

  const stagedNameStatus = await runGitOk(run, cwd, ["git", "diff", "--cached", "--name-status"]);
  const stagedStat = await runGitOk(run, cwd, ["git", "diff", "--cached", "--stat"]);
  const stagedPatchRaw = await runGitOk(run, cwd, ["git", "diff", "--cached"]);
  const stagedPatch = truncatePatch(stagedPatchRaw, COMMIT_DIFF_MAX_CHARS);

  let unstagedNameStatus: string | undefined;
  let unstagedPatch: { text: string; truncated: boolean } | undefined;
  let untracked:
    | {
        untrackedFiles: string[];
        untrackedTotalCount: number;
        untrackedPatch?: string;
        untrackedPatchTruncated?: boolean;
      }
    | undefined;
  if (includeUnstaged) {
    const [unstagedName, untrackedList] = await Promise.all([
      run(["git", "diff", "--name-status"], cwd),
      run(["git", "ls-files", "--others", "--exclude-standard", "-z"], cwd),
    ]);
    if (unstagedName.exitCode !== 0) {
      throw new Error("git diff --name-status failed");
    }
    if (unstagedName.stdout.trim()) {
      unstagedNameStatus = unstagedName.stdout.trim();
      const unstagedPatchRaw = await runGitOk(run, cwd, ["git", "diff"]);
      unstagedPatch = truncatePatch(unstagedPatchRaw, COMMIT_DIFF_MAX_CHARS);
    }
    if (untrackedList.exitCode !== 0) {
      throw new Error(untrackedList.stderr.trim() || untrackedList.stdout.trim() || "git ls-files failed");
    }
    const rawUntrackedFiles = untrackedList.stdout.split("\0").filter((entry) => entry.length > 0);
    if (rawUntrackedFiles.length > 0) {
      untracked = await collectUntrackedDiffContext(cwd, rawUntrackedFiles);
    }
  }

  const recent = await run(["git", "log", "-8", "--oneline"], cwd);
  const recentCommits = recent.exitCode === 0 ? recent.stdout.trim() : "";

  return {
    stagedNameStatus,
    stagedStat,
    stagedPatch: stagedPatch.text,
    stagedPatchTruncated: stagedPatch.truncated,
    ...(unstagedNameStatus && { unstagedNameStatus }),
    ...(unstagedPatch && {
      unstagedPatch: unstagedPatch.text,
      unstagedPatchTruncated: unstagedPatch.truncated,
    }),
    ...(untracked && {
      untrackedFiles: untracked.untrackedFiles,
      untrackedTotalCount: untracked.untrackedTotalCount,
      ...(untracked.untrackedPatch && {
        untrackedPatch: untracked.untrackedPatch,
        untrackedPatchTruncated: untracked.untrackedPatchTruncated ?? false,
      }),
    }),
    recentCommits,
  };
}

export async function stageChanges(
  workspacePath: string,
  options: { includeUnstaged: boolean },
  run: GitRunner = defaultGitRunner,
): Promise<void> {
  if (!options.includeUnstaged) {
    return;
  }
  const cwd = path.resolve(workspacePath);
  await runGitOk(run, cwd, ["git", "add", "-A"]);
}

export async function createCommit(
  workspacePath: string,
  message: string,
  run: GitRunner = defaultGitRunner,
): Promise<string> {
  const trimmed = message.trim();
  if (!trimmed) {
    throw new Error("提交信息不能为空");
  }
  const cwd = path.resolve(workspacePath);
  await runGitOk(run, cwd, ["git", "commit", "-m", trimmed]);
  const sha = await runGitOk(run, cwd, ["git", "rev-parse", "--short", "HEAD"]);
  return sha;
}

export interface GitPullResult {
  output: string;
  pulled: boolean;
  conflicted: boolean;
  conflictFiles: string[];
}

export async function listMergeConflictFiles(
  workspacePath: string,
  run: GitRunner = defaultGitRunner,
): Promise<string[]> {
  const cwd = path.resolve(workspacePath);
  const diff = await run(["git", "diff", "--name-only", "--diff-filter=U"], cwd);
  if (diff.exitCode === 0 && diff.stdout.trim()) {
    return diff.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }
  const status = await run(["git", "status", "--porcelain"], cwd);
  if (status.exitCode !== 0) {
    return [];
  }
  return status.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(?:U.|.U|AA|DD)/.test(line))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
}

function pullOutputIndicatesConflict(output: string): boolean {
  const text = output.toLowerCase();
  return text.includes("conflict") || text.includes("冲突");
}

/** Prefer stderr on failure so progress lines on stdout (e.g. "Updating a..b") are not the sole message. */
export function composeGitCommandOutput(stdout: string, stderr: string, preferStderr = false): string {
  const out = stdout.trim();
  const err = stderr.trim();
  if (preferStderr) {
    if (err && out) {
      return err.includes(out) ? err : out.includes(err) ? out : `${out}\n${err}`;
    }
    return err || out;
  }
  if (out && err) {
    return out.includes(err) ? out : err.includes(out) ? err : `${out}\n${err}`;
  }
  return out || err;
}

export async function pullChanges(
  workspacePath: string,
  options: { branch?: string } = {},
  run: GitRunner = defaultGitRunner,
): Promise<GitPullResult> {
  const cwd = path.resolve(workspacePath);
  const branch =
    options.branch?.trim() || (await runGitOk(run, cwd, ["git", "branch", "--show-current"])).trim();
  if (!branch || branch === "detached") {
    throw new Error("无法确定当前分支，无法拉取");
  }

  const pull = await run(["git", "pull", "--no-rebase", "origin", branch], cwd);
  const combinedPull = `${pull.stdout}\n${pull.stderr}`;
  const output = composeGitCommandOutput(pull.stdout, pull.stderr, pull.exitCode !== 0);
  let conflictFiles = await listMergeConflictFiles(cwd, run);
  const conflicted =
    conflictFiles.length > 0 || (pull.exitCode !== 0 && pullOutputIndicatesConflict(combinedPull));

  if (pull.exitCode !== 0 && !conflicted) {
    const fallback = await run(["git", "pull", "--no-rebase"], cwd);
    const combinedFallback = `${fallback.stdout}\n${fallback.stderr}`;
    const fallbackOutput = composeGitCommandOutput(fallback.stdout, fallback.stderr, fallback.exitCode !== 0);
    conflictFiles = await listMergeConflictFiles(cwd, run);
    const fallbackConflicted =
      conflictFiles.length > 0 || (fallback.exitCode !== 0 && pullOutputIndicatesConflict(combinedFallback));
    if (fallback.exitCode !== 0 && !fallbackConflicted) {
      throw new Error(fallbackOutput || output || "git pull 失败");
    }
    return {
      output: fallbackOutput || output,
      pulled: fallback.exitCode === 0 && conflictFiles.length === 0,
      conflicted: fallbackConflicted,
      conflictFiles,
    };
  }

  return {
    output,
    pulled: pull.exitCode === 0 && conflictFiles.length === 0,
    conflicted,
    conflictFiles,
  };
}

export async function pushChanges(
  workspacePath: string,
  options: { branch?: string } = {},
  run: GitRunner = defaultGitRunner,
): Promise<{ method: "git" | "gh"; output: string }> {
  const cwd = path.resolve(workspacePath);
  const branch =
    options.branch?.trim() || (await runGitOk(run, cwd, ["git", "branch", "--show-current"])).trim();
  if (!branch || branch === "detached") {
    throw new Error("无法确定当前分支，无法推送");
  }

  const gh = await checkGhAvailability();
  if (gh.available && gh.authenticated) {
    const ghExe = resolveGhExecutable();
    if (ghExe) {
      try {
        const { stdout, stderr } = await execFileAsync(ghExe, ["repo", "sync", "--source", branch], {
          cwd,
          maxBuffer: 4 * 1024 * 1024,
        });
        return { method: "gh", output: String(stdout || stderr).trim() };
      } catch {
        // fall through to git push
      }
    }
  }

  const push = await run(["git", "push", "-u", "origin", branch], cwd);
  if (push.exitCode !== 0) {
    const fallback = await run(["git", "push"], cwd);
    if (fallback.exitCode !== 0) {
      throw new Error(fallback.stderr.trim() || fallback.stdout.trim() || "git push 失败");
    }
    return { method: "git", output: fallback.stdout.trim() || fallback.stderr.trim() };
  }
  return { method: "git", output: push.stdout.trim() || push.stderr.trim() };
}
