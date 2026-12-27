import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandRunner } from "@eco/workspace";
import type { WorktreeReviewEntryKind } from "../shared/thread-worktree";

export interface CleanupFiles {
  changedFiles: string[];
  ignoredFiles: string[];
  dependencyDirs: string[];
  buildOutputs: string[];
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
  const result = await runner.run(["git", ...args], cwd, { env: { GIT_OPTIONAL_LOCKS: "0" } });
  if (result.exitCode !== 0) throw new Error(result.stderr || "无法完整读取 Git 工作树清单。");
  return result.stdout;
}
export async function hasWorktreeSubmodules(runner: CommandRunner, cwd: string): Promise<boolean> {
  return entries(await gitList(runner, cwd, ["ls-files", "--stage", "-z"])).some(item => item.startsWith("160000 "));
}

// Git status omits tracked work with assume-unchanged or skip-worktree flags. Compare
// those entries against their index blobs without refreshing or clearing either flag.
// Compare raw checkout bytes: filters (including line-ending conversion) can lose local
// changes, so an unverifiable byte/mode match is deliberately treated as dirty.
function sameFileRevision(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode &&
    a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}
async function matchesHiddenIndexBlob(cwd: string, file: string, mode: string, oid: string): Promise<boolean> {
  if (!validRelative(file)) throw new Error("无法安全核验 Git 隐藏改动路径。");
  const parts = file.split("/");
  const root = await fs.lstat(cwd, { bigint: true });
  let candidate = cwd;
  try {
    for (const part of parts.slice(0, -1)) {
      candidate = path.join(candidate, part);
      const parent = await fs.lstat(candidate, { bigint: true });
      if (!parent.isDirectory() || parent.dev !== root.dev) return false;
    }
    const actual = path.join(candidate, parts.at(-1)!);
    const before = await fs.lstat(actual, { bigint: true });
    if (before.dev !== root.dev) return false;
    const hash = createHash(oid.length === 64 ? "sha256" : "sha1");
    if (mode === "120000" && before.isSymbolicLink()) {
      const link = await fs.readlink(actual, { encoding: "buffer" });
      hash.update(`blob ${link.length}\0`).update(link);
    } else if ((mode === "100644" || mode === "100755") && before.isFile()) {
      if (process.platform !== "win32" && Boolean(before.mode & 0o100n) !== (mode === "100755"))
        return false;
      const handle = await fs.open(actual, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        if (!sameFileRevision(before, await handle.stat({ bigint: true }))) return false;
        hash.update(`blob ${before.size}\0`);
        let bytes = 0n;
        for await (const chunk of handle.createReadStream({ autoClose: false })) {
          // Do not read beyond the observed size if the file is growing.
          bytes += BigInt(chunk.length);
          if (bytes > before.size) return false;
          hash.update(chunk);
        }
        if (bytes !== before.size || !sameFileRevision(before, await handle.stat({ bigint: true }))) return false;
      } finally {
        await handle.close();
      }
    } else {
      // Missing checkout files, changed file types and submodule entries cannot be
      // established clean through a blob comparison.
      return false;
    }
    return sameFileRevision(before, await fs.lstat(actual, { bigint: true })) &&
      hash.digest("hex") === oid;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR")
      return false;
    throw error; // A failed inspection must not authorize deletion.
  }
}

async function readTrackedFilesAndHiddenChanges(runner: CommandRunner, cwd: string, changedFiles: string[]): Promise<Set<string>> {
  const index = entries(await gitList(runner, cwd, ["ls-files", "-v", "--stage", "-z"]));
  const tracked = new Set<string>();
  const changed = new Set(changedFiles);
  for (const row of index) {
    const match = /^([A-Za-z]) ([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) ([0-3])\t([\s\S]+)$/u.exec(row);
    if (!match) throw new Error("无法核验 Git 索引与隐藏改动清单。");
    const flag = match[1]!, mode = match[2]!, oid = match[3]!, stage = match[4]!, file = match[5]!;
    tracked.add(file);
    if (flag !== "S" && flag !== flag.toLowerCase()) continue;
    if (file.includes("\uFFFD")) throw new Error("Git 隐藏改动路径编码无法核验。");
    if (changed.has(file)) continue;
    if (stage !== "0" || !await matchesHiddenIndexBlob(cwd, file, mode, oid)) {
      changed.add(file);
      changedFiles.push(file);
    }
  }
  return tracked;
}

export async function readCleanupFiles(runner: CommandRunner, cwd: string, classifyArtifacts = true): Promise<CleanupFiles> {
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
  const trackedFiles = await readTrackedFilesAndHiddenChanges(runner, cwd, changedFiles);
  const ignoredFiles = entries(await gitList(runner, cwd,
    ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]));
  const dependencyDirs: string[] = [];
  const buildOutputs: string[] = [];
  const protectedIgnoredFiles: string[] = [];
  // One index read per checkout, even for monorepos with dozens of package outputs.
  const tracked = classifyArtifacts && ignoredFiles.length ? trackedFiles : undefined;
  for (const entry of ignoredFiles) {
    if (tracked && await isBuildArtifact(runner, cwd, entry, ignoredFiles, tracked)) {
      (entry.endsWith("node_modules/") ? dependencyDirs : buildOutputs).push(entry);
    } else protectedIgnoredFiles.push(entry);
  }
  return { changedFiles, ignoredFiles, dependencyDirs, buildOutputs, protectedIgnoredFiles, porcelain };
}

const nodeOutputs = new Set(["node_modules", "dist", "build", ".turbo", ".vite", "coverage"]);
const dartOutputs = new Set([".dart_tool", "build", "coverage", ".flutter-plugins-dependencies"]);

async function isBuildArtifact(
  runner: CommandRunner, cwd: string, entry: string, allIgnored: string[], tracked: Set<string>,
): Promise<boolean> {
  const directory = entry.endsWith("/");
  const relative = directory ? entry.slice(0, -1) : entry;
  if (!validRelative(relative)) return false;
  const parts = relative.split("/");
  const name = parts.at(-1)!;
  const node = directory ? nodeOutputs.has(name) : name.endsWith(".tsbuildinfo");
  const dart = dartOutputs.has(name) && directory === (name !== ".flutter-plugins-dependencies");
  if ((!node && !dart) || parts.slice(0, -1).includes("node_modules") ||
    allIgnored.some(other => other !== entry && other.endsWith("/") && entry.startsWith(other))) return false;
  const parents = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
  const device = (await fs.lstat(cwd)).dev;
  try {
    for (const candidate of [...parents, relative]) {
      const stat = await fs.lstat(path.join(cwd, candidate));
      if (stat.dev !== device || (candidate === relative && !directory ? !stat.isFile() : !stat.isDirectory())) return false;
    }
    // ls-files --directory can also emit an unignored parent of ignored descendants.
    const ignored = await runner.run(["git", "check-ignore", "--quiet", "--no-index", "--", relative], cwd);
    if (ignored.exitCode !== 0) return false;
    if (parents.length) {
      const match = await runner.run(["git", "check-ignore", "--no-index", "--", ...parents], cwd);
      if (match.exitCode !== 1) return false;
    }
    const sibling = (file: string) => [...parts.slice(0, -1), file].join("/");
    const locks = ["", ...parents].flatMap(dir =>
      ["bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]
        .map(lock => dir ? dir + "/" + lock : lock),
    );
    if (tracked.has(relative)) return false;
    if (directory) {
      for (const file of tracked) if (file.startsWith(entry)) return false;
    }
    const manifest = node && locks.some(file => tracked.has(file)) && tracked.has(sibling("package.json"))
      ? sibling("package.json") : dart ? sibling("pubspec.yaml") : undefined;
    if (!manifest || !tracked.has(manifest) || !(await fs.lstat(path.join(cwd, manifest))).isFile()) return false;
    return !directory || await inspectOutputDirectory(path.join(cwd, relative), device);
  } catch {
    return false; // Unverified paths remain protected and are listed in the UI.
  }
}

// Dirents avoid one lstat per dependency file. Never descend into symlinks.
async function inspectOutputDirectory(root: string, device: number): Promise<boolean> {
  const todo = [root];
  while (todo.length) {
    const dir = todo.pop()!;
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.dev !== device) return false;
    const children = await fs.readdir(dir, { withFileTypes: true });
    if (children.some(child => child.name === "HEAD") && children.some(child => child.name === "objects")) return false;
    for (const child of children) {
      if (/^(?:\.git|\.env(?:\..*)?|local\.properties)$|\.(?:sqlite(?:-wal|-shm)?|db|p12|pfx|key|pem)$/i.test(child.name))
        return false;
      if (child.isDirectory()) todo.push(path.join(dir, child.name));
      else if (!child.isFile() && !child.isSymbolicLink()) return false;
    }
  }
  return true;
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

export async function trashBuildArtifacts(
  runner: CommandRunner, cwd: string, expected: string[], trash: (target: string) => Promise<void>,
  assertIdle: () => Promise<void>,
) {
  const files = await readCleanupFiles(runner, cwd);
  const targets = [...files.dependencyDirs, ...files.buildOutputs];
  if (!targets.length || JSON.stringify(targets) !== JSON.stringify(expected))
    throw new Error("可清理产物已变化，请刷新后再试。");
  const staging = await fs.mkdtemp(path.join(path.dirname(cwd), ".mori-artifacts-"));
  const moved: Array<[string, string]> = [];
  try {
    await assertIdle();
    for (const entry of targets) {
      const relative = entry.replace(/\/$/, "");
      const source = path.join(cwd, relative);
      const dest = path.join(staging, relative);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      if (await fs.realpath(source) !== source) throw new Error("产物路径已变化：" + source);
      const stat = await fs.lstat(source);
      await fs.rename(source, dest);
      moved.push([source, dest]);
      const actual = await fs.lstat(dest);
      if (actual.dev !== stat.dev || actual.ino !== stat.ino ||
          (entry.endsWith("/") ? !await inspectOutputDirectory(dest, stat.dev) : !actual.isFile()))
        throw new Error("无法安全核验产物：" + source);
    }
    await assertIdle();
    await trash(staging);
    await fs.lstat(staging).then(() => { throw new Error("系统废纸篓未移走产物。"); }, error => {
      if (error.code !== "ENOENT") throw error;
    });
  } catch (error) {
    const failed: string[] = [];
    for (const [source, dest] of moved.reverse()) {
      try {
        const exists = await fs.lstat(source).then(() => true, reason => {
          if (reason.code !== "ENOENT") throw reason;
          return false;
        });
        if (exists || await fs.realpath(path.dirname(source)) !== path.dirname(source)) failed.push(dest);
        else await fs.rename(dest, source);
      } catch { failed.push(dest); }
    }
    if (failed.length) throw new Error("部分产物未能还原，请检查 " + staging + "。 " + String(error));
    throw error;
  } finally {
    // Only remove empty directories. A failed rollback must never discard files.
    const parents = new Set<string>([staging]);
    for (const entry of targets) {
      for (let dir = path.dirname(path.join(staging, entry)); dir !== staging; dir = path.dirname(dir)) parents.add(dir);
    }
    for (const dir of [...parents].sort((a, b) => b.length - a.length)) await fs.rmdir(dir).catch(() => undefined);
  }
}
