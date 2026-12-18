import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandRunner } from "@eco/workspace";
import type { WorktreeReviewEntryKind } from "../shared/thread-worktree";

export interface CleanupFiles {
  changedFiles: string[];
  ignoredFiles: string[];
  dependencyDirs: string[];
  protectedIgnoredFiles: string[];
  porcelain: string;
}

function validRelative(file: string): boolean {
  return Boolean(file) && !/[\\\x00-\x1f\x7f]/.test(file) &&
    !file.split("/").some(part => !part || part === "." || part === ".." || part.toLowerCase() === ".git") &&
    !path.isAbsolute(file) && !path.win32.isAbsolute(file);
}
function entries(raw: string): string[] {
  if (raw && !raw.endsWith("\0")) throw new Error("Git 返回的工作树清单不完整，请重新核验。");
  return raw.split("\0").filter(Boolean);
}
async function gitList(runner: CommandRunner, cwd: string, args: string[]): Promise<string> {
  const result = await runner.run(["git", ...args], cwd);
  if (result.exitCode !== 0) throw new Error(result.stderr || "无法完整读取 Git 工作树清单。");
  return result.stdout;
}
export async function hasWorktreeSubmodules(runner: CommandRunner, cwd: string): Promise<boolean> {
  return entries(await gitList(runner, cwd, ["ls-files", "--stage", "-z"])).some(item => item.startsWith("160000 "));
}

export async function readCleanupFiles(runner: CommandRunner, cwd: string, classifyDependencies = true): Promise<CleanupFiles> {
  const porcelain = await gitList(runner, cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const changed = entries(porcelain);
  const changedFiles: string[] = [];
  for (let i = 0; i < changed.length; i++) {
    const field = changed[i]!;
    if (field.length < 4 || field[2] !== " ") throw new Error("无法核验 Git 改动清单。");
    changedFiles.push(field.slice(3));
    if (/[RC]/.test(field.slice(0, 2))) {
      const original = changed[++i];
      if (!original) throw new Error("无法核验 Git 重命名记录。");
      changedFiles.push(original);
    }
  }
  const ignoredFiles = entries(await gitList(runner, cwd,
    ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]));
  const dependencyDirs: string[] = [];
  const protectedIgnoredFiles: string[] = [];
  for (const entry of ignoredFiles) {
    if (classifyDependencies && await isDependencyDirectory(runner, cwd, entry, ignoredFiles)) dependencyDirs.push(entry);
    else protectedIgnoredFiles.push(entry);
  }
  return { changedFiles, ignoredFiles, dependencyDirs, protectedIgnoredFiles, porcelain };
}

async function isDependencyDirectory(
  runner: CommandRunner, cwd: string, entry: string, allIgnored: string[],
): Promise<boolean> {
  if (!entry.endsWith("/") || allIgnored.some(other => other !== entry && other.endsWith("/") && entry.startsWith(other))) return false;
  const relative = entry.slice(0, -1);
  if (!validRelative(relative)) return false;
  const parts = relative.split("/");
  if (parts.at(-1) !== "node_modules" || parts.slice(0, -1).includes("node_modules")) return false;
  const parents = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
  const device = (await fs.lstat(cwd)).dev;
  try {
    for (const candidate of [...parents, relative]) {
      const stat = await fs.lstat(path.join(cwd, candidate));
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.dev !== device) return false;
    }
    // Do not mistake a directory inside some other ignored tree for self-contained dependencies.
    if (parents.length) {
      const match = await runner.run(["git", "check-ignore", "--no-index", "--", ...parents], cwd);
      if (match.exitCode !== 1) return false;
    }
    const manifest = [...parts.slice(0, -1), "package.json"].join("/");
    const locks = ["", ...parents].flatMap(dir =>
      ["bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]
        .map(lock => dir ? dir + "/" + lock : lock),
    );
    const installed = await gitList(runner, cwd, ["ls-files", "-z", "--", manifest, relative, ...locks]);
    const tracked = entries(installed);
    if (!tracked.includes(manifest) || tracked.some(name => name.startsWith(entry))) return false;
    const manifestFile = await fs.lstat(path.join(cwd, manifest));
    if (!manifestFile.isFile() || manifestFile.isSymbolicLink()) return false;
    if (!tracked.some(name => locks.includes(name))) return false;
    // Never traverse symlinks in package trees or allow an embedded repository/mounted subtree.
    await walkMetadata(cwd, [relative], 200_000, false);
    return true;
  } catch {
    return false; // An unverified dependency directory stays protected.
  }
}

/** Metadata only: never read user file contents or follow links. */
async function walkMetadata(root: string, inputs: string[], limit: number, allowMissing: boolean,
  kinds?: Map<string, WorktreeReviewEntryKind>) {
  const device = (await fs.lstat(root, { bigint: true })).dev;
  const seen = new Map<string, string>();
  const visit = async (relative: string, allowAbsent: boolean, verifiedParent = false): Promise<void> => {
    if (seen.has(relative)) return;
    if (!validRelative(relative)) throw new Error("清理清单包含无法安全核验的路径。");
    if (seen.size >= limit) throw new Error("工作树内容过多，无法安全核验完整清单。");
    const parts = relative.split("/");
    let candidate = root;
    for (const part of verifiedParent ? [] : parts.slice(0, -1)) {
      candidate = path.join(candidate, part);
      let ancestor;
      try { ancestor = await fs.lstat(candidate, { bigint: true }); }
      catch (error) {
        if (allowAbsent && (error as NodeJS.ErrnoException).code === "ENOENT") {
          seen.set(relative, "missing"); return;
        }
        throw error;
      }
      if (!ancestor.isDirectory() || ancestor.isSymbolicLink() || ancestor.dev !== device)
        throw new Error("工作树内有符号链接父目录或其他挂载点，不能安全清理。");
    }
    const full = path.join(root, ...parts);
    let s;
    try { s = await fs.lstat(full, { bigint: true }); }
    catch (error) {
      if (allowAbsent && (error as NodeJS.ErrnoException).code === "ENOENT") {
        seen.set(relative, "missing"); return;
      }
      throw error;
    }
    if (s.dev !== device || !(s.isDirectory() || s.isFile() || s.isSymbolicLink()))
      throw new Error("工作树内有挂载点或特殊文件，不能安全清理。");
    if (s.isDirectory()) kinds?.set(relative, "directory");
    else if (s.isSymbolicLink()) kinds?.set(relative, "symlink");
    seen.set(relative, [s.ino, s.mode, s.size, s.mtimeNs, s.ctimeNs].join(":"));
    if (s.isDirectory()) {
      const children = (await fs.readdir(full)).sort();
      for (const child of children) await visit(relative + "/" + child, false, true);
    }
  };
  for (const input of inputs) await visit(input.replace(/\/$/, ""), allowMissing);
  return seen;
}
export async function forceReviewFiles(runner: CommandRunner, cwd: string) {
  const files = await readCleanupFiles(runner, cwd, false);
  const changedFiles = [...new Set(files.changedFiles)];
  const changedKinds = new Map<string, WorktreeReviewEntryKind>();
  const ignoredKinds = new Map<string, WorktreeReviewEntryKind>();
  const changed = await walkMetadata(cwd, changedFiles, 100_000, true, changedKinds);
  const ignored = await walkMetadata(cwd, files.ignoredFiles, 100_000, false, ignoredKinds);
  return {
    changedFiles,
    ignoredFiles: [...ignored.keys()],
    entryKinds: {
      changed: Object.fromEntries(changedFiles.flatMap(file => {
        const kind = changedKinds.get(file.replace(/\/$/, ""));
        return kind ? [[file, kind]] : [];
      })),
      ignored: Object.fromEntries(ignoredKinds),
    },
    digest: createHash("sha256").update(JSON.stringify([files.porcelain, [...changed], [...ignored]])).digest("hex"),
  };
}
