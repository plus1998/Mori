import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandRunner } from "@eco/workspace";
import { forceReviewFiles } from "../src/main/worktree-cleanup-files";
import {
  groupWorktreeReviewPaths,
  sortWorktreeReviewLevel,
  displayWorktreeReviewPath,
} from "../src/renderer/worktree-review-paths";

const compare = new Intl.Collator("en-US", { numeric: true }).compare;

test("infers parents, recognizes explicit empty folders, and keeps a same-name leaf distinct", () => {
  const paths = ["src/index.ts", "src/components/Form.tsx", "src/components/types.ts",
    "README.md", "cache", "old-empty/", "former", "former/nested.ts"];
  const tree = groupWorktreeReviewPaths(paths, { cache: "directory" });
  expect(tree.entries).toBe(paths.length);
  expect(sortWorktreeReviewLevel(tree, compare).map(row => [row.kind, row.name])).toEqual([
    ["directory", "cache"], ["directory", "former"], ["directory", "old-empty"], ["directory", "src"],
    ["file", "former"], ["file", "README.md"],
  ]);
  expect(tree.folders.get("cache")?.selfEntries).toBe(1);
  expect(tree.folders.get("cache")?.folders.size).toBe(0);
  expect(tree.folders.get("src")?.selfEntries).toBe(0);
  expect(tree.folders.get("src")?.entries).toBe(3);
  expect(tree.folders.get("src")?.folders.get("components")?.entries).toBe(2);
  expect(tree.folders.get("former")?.entries).toBe(1);
  expect(tree.files.get("former")?.kind).toBe("file");
});

test("links never acquire children, and special file-name characters show as text", () => {
  const linkTypes = Object.fromEntries([["linked-project", "symlink"], ["__proto__", "directory"]] as const);
  const tree = groupWorktreeReviewPaths(
    ["linked-project/", "linked-project/package.json", "__proto__", "root file"],
    linkTypes,
  );
  expect(tree.entries).toBe(4);
  expect(tree.folders.has("linked-project")).toBe(false);
  expect(tree.files.get("linked-project/")?.kind).toBe("symlink");
  expect(tree.files.get("linked-project/package.json")?.name).toBe("linked-project/package.json");
  expect(tree.folders.get("__proto__")?.kind).toBe("directory");
  expect(displayWorktreeReviewPath("line\nbreak/plane\tname")).toBe("line\\nbreak/plane\\tname");
});

test("a 16,925-entry frozen list groups to two root rows and keeps exact totals", () => {
  const files = [".tool.log", "node_modules", ...Array.from({ length: 16_923 }, (_, i) => `node_modules/@demo/package-${i + 1}`)];
  const tree = groupWorktreeReviewPaths(files, { node_modules: "directory" });
  expect(tree.entries).toBe(16_925);
  expect(sortWorktreeReviewLevel(tree, compare).map(r => r.name)).toEqual(["node_modules", ".tool.log"]);
  const dependencies = tree.folders.get("node_modules")!;
  expect(dependencies.selfEntries).toBe(1);
  expect(dependencies.entries).toBe(16_924);
  expect(dependencies.folders.get("@demo")?.files.size).toBe(16_923);
});

test.skipIf(process.platform === "win32")("preview reports real directory and symlink types from lstat without visiting a linked target", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-review-kinds-"));
  try {
    const worktree = path.join(tmp, "worktree");
    const target = path.join(tmp, "external");
    await fs.mkdir(path.join(worktree, "cache", "empty"), { recursive: true });
    await fs.mkdir(target);
    await fs.writeFile(path.join(worktree, "cache", "root.txt"), "fixture");
    await fs.writeFile(path.join(target, "do-not-visit.txt"), "fixture");
    await fs.symlink(target, path.join(worktree, "cache", "external-link"), "dir");
    await fs.symlink(target, path.join(worktree, "current-link"), "dir");
    const runner: CommandRunner = {
      async run(command, cwd) {
        expect(cwd).toBe(worktree);
        if (command[1] === "status") return { exitCode: 0, stdout: "?? current-link\0", stderr: "" };
        if (command[1] === "ls-files" && command.includes("--stage")) return { exitCode: 0, stdout: "", stderr: "" };
        if (command[1] === "ls-files" && command.includes("--ignored")) return { exitCode: 0, stdout: "cache/\0", stderr: "" };
        throw Error("Unexpected filesystem request");
      },
    };
    const preview = await forceReviewFiles(runner, worktree);
    expect(preview.changedFiles).toEqual(["current-link"]);
    expect(preview.ignoredFiles).toEqual(["cache", "cache/empty", "cache/external-link", "cache/root.txt"]);
    expect(preview.entryKinds).toEqual({
      changed: { "current-link": "symlink" },
      ignored: { cache: "directory", "cache/empty": "directory", "cache/external-link": "symlink" },
    });
    await fs.writeFile(path.join(target, "do-not-visit.txt"), "outside metadata changed");
    expect((await forceReviewFiles(runner, worktree)).digest).toBe(preview.digest);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
