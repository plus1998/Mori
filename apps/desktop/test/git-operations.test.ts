import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  COMMIT_DIFF_MAX_CHARS,
  collectCommitDiffContext,
  createGitBranch,
  discardWorkspaceChanges,
  fetchFromOrigin,
  getGitCommitDetail,
  getGitWorkingTreeStatus,
  getWorkspaceDiff,
  getWorkspaceFileDiff,
  listGitCommits,
  listMergeConflictFiles,
  markWorkspaceFetched,
  pullChanges,
} from "../src/main/git-operations";

test("createGitBranch runs git checkout -b", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  await createGitBranch("/tmp/repo", "feature/new", run);
  expect(calls).toEqual([["git", "checkout", "-b", "feature/new"]]);
});

test("createGitBranch rejects empty branch name", async () => {
  const run = async (_args: string[], _cwd: string) => ({ exitCode: 0, stdout: "", stderr: "" });
  await expect(createGitBranch("/tmp/repo", "   ", run)).rejects.toThrow("分支名不能为空");
});

test("collectCommitDiffContext gathers staged diff via runner", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key.includes("diff --cached --name-status")) {
      return { exitCode: 0, stdout: "M\tfile.ts", stderr: "" };
    }
    if (key.includes("diff --cached --stat")) {
      return { exitCode: 0, stdout: " file.ts | 1 +\n", stderr: "" };
    }
    if (key === "git diff --cached") {
      return { exitCode: 0, stdout: "diff content", stderr: "" };
    }
    if (key.includes("log -8")) {
      return { exitCode: 0, stdout: "abc feat: init", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const context = await collectCommitDiffContext("/tmp/repo", false, run);
  expect(context.stagedNameStatus).toContain("file.ts");
  expect(context.recentCommits).toContain("feat: init");
  expect(calls.some((args) => args.includes("--cached"))).toBe(true);
  expect(calls.some((args) => args.includes("ls-files"))).toBe(false);
});

test("collectCommitDiffContext includes untracked text, binary, and non-ASCII files when includeUnstaged is true", async () => {
  const workspacePath = await mkdtemp(join(tmpdir(), "eco-untracked-commit-"));
  try {
    await mkdir(join(workspacePath, "docs"), { recursive: true });
    await writeFile(join(workspacePath, "docs", "波点毛衣话术.md"), "# 标题\n正文内容\n", "utf8");
    await writeFile(
      join(workspacePath, "docs", "报告.docx"),
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x14]),
    );
    await writeFile(join(workspacePath, "empty.txt"), "");

    const calls: string[][] = [];
    const run = async (args: string[], _cwd: string) => {
      calls.push(args);
      const key = args.join(" ");
      if (key === "git ls-files --others --exclude-standard -z") {
        return {
          exitCode: 0,
          stdout: "docs/波点毛衣话术.md\0docs/报告.docx\0empty.txt\0",
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    };

    const withUnstaged = await collectCommitDiffContext(workspacePath, true, run);
    expect(withUnstaged.untrackedFiles).toEqual(["docs/波点毛衣话术.md", "docs/报告.docx", "empty.txt"]);
    expect(withUnstaged.untrackedTotalCount).toBe(3);
    expect(withUnstaged.untrackedPatch).toContain("diff --git a/docs/波点毛衣话术.md b/docs/波点毛衣话术.md");
    expect(withUnstaged.untrackedPatch).toContain("+# 标题\n+正文内容");
    expect(withUnstaged.untrackedPatch).toContain("Binary files /dev/null and b/docs/报告.docx differ");
    expect(withUnstaged.untrackedPatch).toContain("diff --git a/empty.txt b/empty.txt");
    expect(withUnstaged.untrackedPatchTruncated).toBe(false);
    expect(calls.some((args) => args.includes("add"))).toBe(false);

    const stagedOnly = await collectCommitDiffContext(workspacePath, false, run);
    expect(stagedOnly.untrackedFiles).toBeUndefined();
    expect(stagedOnly.untrackedPatch).toBeUndefined();
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});

test("collectCommitDiffContext truncates oversized untracked files without reading them unboundedly", async () => {
  const workspacePath = await mkdtemp(join(tmpdir(), "eco-untracked-large-"));
  try {
    await writeFile(join(workspacePath, "large.txt"), "x".repeat(COMMIT_DIFF_MAX_CHARS + 5_000), "utf8");
    const run = async (args: string[], _cwd: string) => {
      if (args.join(" ") === "git ls-files --others --exclude-standard -z") {
        return { exitCode: 0, stdout: "large.txt\0", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    };

    const context = await collectCommitDiffContext(workspacePath, true, run);
    expect(context.untrackedFiles).toEqual(["large.txt"]);
    expect(context.untrackedPatchTruncated).toBe(true);
    expect(context.untrackedPatch?.length).toBeLessThanOrEqual(COMMIT_DIFF_MAX_CHARS + 100);
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});

test("COMMIT_DIFF_MAX_CHARS is large enough for real diffs", () => {
  expect(COMMIT_DIFF_MAX_CHARS).toBeGreaterThan(10_000);
});

test("Git status reuses the review summary for complete working-tree statistics", async () => {
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    return { exitCode: 0, stdout: args.includes("--show-toplevel") ? "/tmp/repo\n" : "", stderr: "" };
  };
  const status = await getGitWorkingTreeStatus("/tmp/repo", run, {
    fetchIfStale: false,
    readSummary: async () => ({
      workspacePath: "/tmp/repo",
      patch: "",
      patchTruncated: false,
      fileCount: 10,
      files: [],
      totalAdditions: 15,
      totalDeletions: 3,
    }),
  });
  expect(status).toMatchObject({ dirtyFileCount: 10, insertions: 15, deletions: 3 });
  expect(calls.some((args) => args.includes("status") || args.includes("--numstat"))).toBe(false);
});

test("getWorkspaceDiff combines HEAD diff and untracked files", async () => {
  const run = async (args: string[], _cwd: string) => {
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key === "git diff HEAD") {
      return {
        exitCode: 0,
        stdout: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
        stderr: "",
      };
    }
    if (key === "git ls-files --others --exclude-standard") {
      return { exitCode: 0, stdout: "src/new.ts\n", stderr: "" };
    }
    if (key.includes("diff --no-index")) {
      return {
        exitCode: 1,
        stdout:
          "diff --git a/src/new.ts b/src/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+hello\n",
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await getWorkspaceDiff("/tmp/repo", run);
  expect(result.fileCount).toBe(2);
  expect(result.files.map((file) => file.path)).toEqual(["src/a.ts", "src/new.ts"]);
  expect(result.files.find((file) => file.path === "src/a.ts")?.status).toBe("modified");
  expect(result.files.find((file) => file.path === "src/new.ts")?.status).toBe("untracked");
  expect(result.totalAdditions).toBeGreaterThan(0);
  expect(result.patch).toContain("src/a.ts");
  expect(result.patch).toContain("src/new.ts");
});

test("getWorkspaceDiff returns original and current file contents for merge views", async () => {
  const workspacePath = await mkdtemp(join(tmpdir(), "eco-workspace-diff-"));
  await mkdir(join(workspacePath, "src"));
  await writeFile(join(workspacePath, "src", "a.ts"), "const value = 2;\n", "utf8");

  const run = async (args: string[], _cwd: string) => {
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: `${workspacePath}\n`, stderr: "" };
    }
    if (key === "git diff HEAD") {
      return {
        exitCode: 0,
        stdout:
          "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const value = 1;\n+const value = 2;\n",
        stderr: "",
      };
    }
    if (key === "git ls-files --others --exclude-standard") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git show HEAD:src/a.ts") {
      return { exitCode: 0, stdout: "const value = 1;\n", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  try {
    const result = await getWorkspaceDiff(workspacePath, run);
    expect(result.files[0]).toMatchObject({
      path: "src/a.ts",
      originalContent: "const value = 1;\n",
      currentContent: "const value = 2;\n",
    });
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});

test("getWorkspaceDiff can omit file contents and patch for remote summaries", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel --show-prefix") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (args.includes("--raw")) {
      return {
        exitCode: 0,
        stdout: ":100644 100644 1111111 2222222 M\0src/a.ts\0" + "1\t1\tsrc/a.ts\0",
        stderr: "",
      };
    }
    if (args.includes("--porcelain=v1")) {
      return { exitCode: 0, stdout: " M src/a.ts\0", stderr: "" };
    }
    if (key.startsWith("git show ")) {
      throw new Error("should not load file contents for summary mode");
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await getWorkspaceDiff("/tmp/repo", run, {
    includeContents: false,
    includePatch: false,
  });
  expect(result.patch).toBe("");
  expect(result.files).toHaveLength(1);
  expect(result.files[0]).toMatchObject({
    path: "src/a.ts",
    originalContent: "",
    currentContent: "",
  });
});

test("getWorkspaceFileDiff returns unified patch for a tracked file", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key === "git ls-files --others --exclude-standard -z -- src/a.ts") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git diff HEAD -- src/a.ts") {
      return {
        exitCode: 0,
        stdout: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await getWorkspaceFileDiff("/tmp/repo", "src/a.ts", run);
  expect(result.path).toBe("src/a.ts");
  expect(result.status).toBe("modified");
  expect(result.patch).toContain("+new");
  expect(result.additions).toBe(1);
  expect(result.deletions).toBe(1);
  expect(result.patchTruncated).toBe(false);
  expect(result.binary).toBe(false);
});

test("getWorkspaceFileDiff returns unified patch for an untracked file", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key === "git ls-files --others --exclude-standard -z -- src/new.ts") {
      return { exitCode: 0, stdout: "src/new.ts\0", stderr: "" };
    }
    if (key === "git diff --no-index -- /dev/null src/new.ts") {
      return {
        exitCode: 1,
        stdout:
          "diff --git a/src/new.ts b/src/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+hello\n",
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await getWorkspaceFileDiff("/tmp/repo", "src/new.ts", run);
  expect(result.path).toBe("src/new.ts");
  expect(result.status).toBe("untracked");
  expect(result.patch).toContain("+hello");
  expect(result.additions).toBe(1);
});

test("getWorkspaceFileDiff marks binary patches and skips preview for missing image files", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key === "git ls-files --others --exclude-standard -z -- assets/logo.png") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git diff HEAD -- assets/logo.png") {
      return {
        exitCode: 0,
        stdout:
          "diff --git a/assets/logo.png b/assets/logo.png\nindex 1111111..2222222 100644\nBinary files a/assets/logo.png and b/assets/logo.png differ\n",
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await getWorkspaceFileDiff("/tmp/repo", "assets/logo.png", run);
  expect(result.binary).toBe(true);
  expect(result.patch).toContain("Binary files");
  // 工作区文件不存在且 HEAD 回退失败时，不携带预览数据，由 UI 降级提示。
  expect(result.imagePreview).toBeUndefined();
});

test("getWorkspaceFileDiff rejects empty and unsafe paths", async () => {
  const run = async () => ({ exitCode: 0, stdout: "", stderr: "" });
  await expect(getWorkspaceFileDiff("/tmp/repo", "  ", run)).rejects.toThrow("File path is required.");
  await expect(getWorkspaceFileDiff("/tmp/repo", "../outside.ts", run)).rejects.toThrow("Invalid file path.");
});

test("discardWorkspaceChanges resets tracked files and cleans untracked files", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key === "git rev-parse --verify HEAD") {
      return { exitCode: 0, stdout: "abc\n", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  await discardWorkspaceChanges("/tmp/repo", {}, run);
  expect(calls).toEqual([
    ["git", "rev-parse", "--show-toplevel"],
    ["git", "rev-parse", "--verify", "HEAD"],
    ["git", "reset", "--hard", "HEAD"],
    ["git", "clean", "-fd"],
  ]);
});

test("discardWorkspaceChanges restores a tracked file", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key === "git rev-parse --verify HEAD") {
      return { exitCode: 0, stdout: "abc\n", stderr: "" };
    }
    if (key.includes("ls-files --others --exclude-standard -- src/a.ts")) {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await discardWorkspaceChanges("/tmp/repo", { path: "src/a.ts" }, run);
  expect(result.discardedPaths).toEqual(["src/a.ts"]);
  expect(calls).toContainEqual([
    "git",
    "restore",
    "--source=HEAD",
    "--staged",
    "--worktree",
    "--",
    "src/a.ts",
  ]);
});

test("discardWorkspaceChanges removes an untracked file", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo\n", stderr: "" };
    }
    if (key.includes("ls-files --others --exclude-standard -- src/new.ts")) {
      return { exitCode: 0, stdout: "src/new.ts\n", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await discardWorkspaceChanges("/tmp/repo", { path: "src/new.ts" }, run);
  expect(result.discardedPaths).toEqual(["src/new.ts"]);
  expect(calls).toContainEqual(["git", "clean", "-f", "--", "src/new.ts"]);
});

test("discardWorkspaceChanges handles tracked and untracked changes in a directory", async () => {
  const workspacePath = await mkdtemp(join(tmpdir(), "eco-discard-directory-"));
  await mkdir(join(workspacePath, "src"), { recursive: true });
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: `${workspacePath}\n`, stderr: "" };
    }
    if (key === "git rev-parse --verify HEAD") {
      return { exitCode: 0, stdout: "abc\n", stderr: "" };
    }
    if (key === "git ls-files --others --exclude-standard -- src") {
      return { exitCode: 0, stdout: "src/new.ts\n", stderr: "" };
    }
    if (key === "git ls-files -- src") {
      return { exitCode: 0, stdout: "src/tracked.ts\n", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  try {
    const result = await discardWorkspaceChanges(workspacePath, { path: "src" }, run);
    expect(result.discardedPaths).toEqual(["src"]);
    expect(calls).toContainEqual(["git", "clean", "-f", "-d", "--", "src"]);
    expect(calls).toContainEqual([
      "git",
      "restore",
      "--source=HEAD",
      "--staged",
      "--worktree",
      "--",
      "src",
    ]);
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});

test("getWorkspaceDiff returns empty result for non-git workspace", async () => {
  const run = async (args: string[], _cwd: string) => {
    if (args.join(" ") === "git rev-parse --show-toplevel") {
      return { exitCode: 128, stdout: "", stderr: "not a git repository" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await getWorkspaceDiff("/tmp/plain", run);
  expect(result.fileCount).toBe(0);
  expect(result.patch).toBe("");
});

test("listGitCommits paginates git log output", async () => {
  const run = async (args: string[], _cwd: string) => {
    const key = args.join(" ");
    if (key.includes("rev-parse --show-toplevel")) {
      return { exitCode: 0, stdout: "/tmp/repo", stderr: "" };
    }
    if (key.includes("rev-parse --verify HEAD")) {
      return { exitCode: 0, stdout: "abc123", stderr: "" };
    }
    if (key.includes("log --skip=0") && key.includes("-n 6")) {
      return {
        exitCode: 0,
        stdout: [
          "sha1\x1fsh1\x1ffeat: one\x1fAlice\x1f2 hours ago\x1f (HEAD -> main)",
          "sha2\x1fsh2\x1ffix: two\x1fBob\x1f3 hours ago\x1f",
          "sha3\x1fsh3\x1fchore: three\x1fCara\x1f4 hours ago\x1f",
          "sha4\x1fsh4\x1frefactor: four\x1fDan\x1f5 hours ago\x1f",
          "sha5\x1fsh5\x1fdocs: five\x1fEve\x1f6 hours ago\x1f",
          "sha6\x1fsh6\x1ftest: six\x1fFinn\x1f7 hours ago\x1f",
        ].join("\n"),
        stderr: "",
      };
    }
    if (key.includes("log --skip=5") && key.includes("-n 6")) {
      return {
        exitCode: 0,
        stdout: "sha6\x1fsh6\x1ftest: six\x1fFinn\x1f7 hours ago\x1f",
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const firstPage = await listGitCommits("/tmp/repo", { skip: 0, limit: 5 }, run);
  expect(firstPage.commits).toHaveLength(5);
  expect(firstPage.commits[0]?.subject).toBe("feat: one");
  expect(firstPage.commits[0]?.decorations).toEqual(["main"]);
  expect(firstPage.hasMore).toBe(true);

  const secondPage = await listGitCommits("/tmp/repo", { skip: 5, limit: 5 }, run);
  expect(secondPage.commits).toHaveLength(1);
  expect(secondPage.hasMore).toBe(false);
});

test("pullChanges returns conflict files when merge fails", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key.includes("branch --show-current")) {
      return { exitCode: 0, stdout: "main\n", stderr: "" };
    }
    if (key.includes("git pull")) {
      return {
        exitCode: 1,
        stdout: "Auto-merging src/a.ts\nCONFLICT (content): Merge conflict in src/a.ts\n",
        stderr: "",
      };
    }
    if (key.includes("diff --name-only --diff-filter=U")) {
      return { exitCode: 0, stdout: "src/a.ts\n", stderr: "" };
    }
    if (key === "git status --porcelain") {
      return { exitCode: 0, stdout: "UU src/a.ts\n", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await pullChanges("/tmp/repo", {}, run);
  expect(result.conflicted).toBe(true);
  expect(result.conflictFiles).toEqual(["src/a.ts"]);
  expect(result.pulled).toBe(false);
  expect(calls.some((args) => args.join(" ").includes("git pull --no-rebase origin main"))).toBe(true);
});

test("pullChanges succeeds without conflicts", async () => {
  const run = async (args: string[], _cwd: string) => {
    const key = args.join(" ");
    if (key.includes("branch --show-current")) {
      return { exitCode: 0, stdout: "main\n", stderr: "" };
    }
    if (key.includes("git pull")) {
      return { exitCode: 0, stdout: "Already up to date.\n", stderr: "" };
    }
    if (key.includes("diff --name-only --diff-filter=U")) {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git status --porcelain") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await pullChanges("/tmp/repo", {}, run);
  expect(result.conflicted).toBe(false);
  expect(result.pulled).toBe(true);
  expect(result.conflictFiles).toEqual([]);
});

test("pullChanges throws with stderr when stdout only has updating range", async () => {
  let pullCount = 0;
  const run = async (args: string[], _cwd: string) => {
    const key = args.join(" ");
    if (key.includes("branch --show-current")) {
      return { exitCode: 0, stdout: "main\n", stderr: "" };
    }
    if (key.includes("git pull")) {
      pullCount += 1;
      return {
        exitCode: 1,
        stdout: "Updating c9acc8b5..d8a206d5\n",
        stderr:
          "error: Your local changes to the following files would be overwritten by merge:\n\tsrc/a.ts\n",
      };
    }
    if (key.includes("diff --name-only --diff-filter=U")) {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git status --porcelain") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  await expect(pullChanges("/tmp/repo", {}, run)).rejects.toThrow(/local changes|overwritten by merge/);
  expect(pullCount).toBe(2);
});

test("listMergeConflictFiles reads unmerged paths from porcelain status", async () => {
  const run = async (args: string[], _cwd: string) => {
    const key = args.join(" ");
    if (key.includes("diff --name-only --diff-filter=U")) {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git status --porcelain") {
      return { exitCode: 0, stdout: "UU src/conflict.ts\n", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const files = await listMergeConflictFiles("/tmp/repo", run);
  expect(files).toEqual(["src/conflict.ts"]);
});

test("fetchFromOrigin runs git fetch origin when remote exists", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git remote get-url origin") {
      return { exitCode: 0, stdout: "git@github.com:eco/repo.git", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await fetchFromOrigin("/tmp/repo", run);
  expect(result.ok).toBe(true);
  expect(calls).toContainEqual(["git", "fetch", "origin"]);
});

test("getGitWorkingTreeStatus uses upstream tracking branch for ahead/behind", async () => {
  markWorkspaceFetched("/tmp/repo");
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/repo", stderr: "" };
    }
    if (key === "git rev-parse --verify HEAD") {
      return { exitCode: 0, stdout: "abc123", stderr: "" };
    }
    if (key === "git branch --show-current") {
      return { exitCode: 0, stdout: "main", stderr: "" };
    }
    if (key === "git branch --format=%(refname:short)") {
      return { exitCode: 0, stdout: "main", stderr: "" };
    }
    if (key === "git status --short") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git diff --numstat HEAD") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (key === "git rev-parse --abbrev-ref @{upstream}") {
      return { exitCode: 0, stdout: "origin/main", stderr: "" };
    }
    if (key === "git rev-list --left-right --count @{upstream}...HEAD") {
      return { exitCode: 0, stdout: "2\t1", stderr: "" };
    }
    if (key === "git remote get-url origin") {
      return { exitCode: 0, stdout: "git@github.com:eco/repo.git", stderr: "" };
    }
    if (key.startsWith("git --version") || key.includes("gh ")) {
      return { exitCode: 1, stdout: "", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const status = await getGitWorkingTreeStatus("/tmp/repo", run, { fetchIfStale: false });
  expect(status.behindCount).toBe(2);
  expect(status.aheadCount).toBe(1);
  expect(status.hasUpstream).toBe(true);
  expect(
    calls.some((args) => args.join(" ") === "git rev-list --left-right --count @{upstream}...HEAD"),
  ).toBe(true);
});

test("getGitWorkingTreeStatus stays local by default without fetching origin or probing remote twice", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], _cwd: string) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "git rev-parse --show-toplevel") {
      return { exitCode: 0, stdout: "/tmp/stale-repo", stderr: "" };
    }
    if (key === "git rev-parse --verify HEAD") {
      return { exitCode: 0, stdout: "abc123", stderr: "" };
    }
    if (key === "git branch --show-current") {
      return { exitCode: 0, stdout: "main", stderr: "" };
    }
    if (key === "git branch --format=%(refname:short)") {
      return { exitCode: 0, stdout: "main", stderr: "" };
    }
    if (key === "git rev-parse --abbrev-ref @{upstream}") {
      return { exitCode: 1, stdout: "", stderr: "" };
    }
    if (key === "git rev-parse --verify refs/remotes/origin/main") {
      return { exitCode: 1, stdout: "", stderr: "" };
    }
    if (key === "git remote get-url origin") {
      return { exitCode: 0, stdout: "git@github.com:eco/repo.git", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const status = await getGitWorkingTreeStatus("/tmp/stale-repo", run);
  expect(status.hasUpstream).toBe(true);
  expect(status.remoteOriginUrl).toBe("git@github.com:eco/repo.git");
  expect(calls.some((args) => args.includes("fetch"))).toBe(false);
  expect(calls.filter((args) => args.join(" ") === "git remote get-url origin")).toHaveLength(1);
});

test("listGitCommits parses parents, decorations, author fields and all flag", async () => {
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    const key = args.join(" ");
    if (key.includes("rev-parse --show-toplevel")) return { exitCode: 0, stdout: "/tmp/repo", stderr: "" };
    if (key.includes("rev-parse --verify HEAD")) return { exitCode: 0, stdout: "abc", stderr: "" };
    if (key.includes("log --skip=0")) {
      return { exitCode: 0, stdout: "abc123\x1fabc1234\x1fMerge branch 'x'\x1fAlice\x1f2 hours ago\x1f (HEAD -> main, origin/main, tag: v1.0)\x1f111 222\x1falice@example.com\x1f2024-01-02T03:04:05+08:00", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const r = await listGitCommits("/tmp/repo", { skip: 0, limit: 5, all: true }, run);
  expect(r.commits[0]).toMatchObject({ parents: ["111", "222"], isHead: true, branches: ["main"], remoteBranches: ["origin/main"], tags: ["v1.0"], authorEmail: "alice@example.com", authoredAt: "2024-01-02T03:04:05+08:00" });
  expect(calls.some((a) => a.includes("--all") && a.includes("--date-order"))).toBe(true);
});

test("getGitCommitDetail parses merge, rename, binary and multiline body", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key.startsWith("git show ")) {
      return { exitCode: 0, stdout: "abc123\x1fabc1234\x1f111 222\x1fMerge commit\x1fline1\nline2\x1fAlice\x1falice@example.com\x1f2024-01-02T03:04:05+08:00\x1f2 hours ago\x1fAlice\x1f2024-01-02T03:04:05+08:00\x1f (HEAD -> main, origin/main, tag: v1.0)", stderr: "" };
    }
    if (key.includes("diff-tree") && key.includes("--name-status")) {
      return { exitCode: 0, stdout: "M\0src/a.ts\0R100\0old name.ts\0new name.ts\0A\0img.png\0", stderr: "" };
    }
    if (key.includes("diff-tree") && key.includes("--numstat")) {
      return { exitCode: 0, stdout: "2\t1\tsrc/a.ts\0-\t-\timg.png\0", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const d = await getGitCommitDetail("/tmp/repo", "abc123", run);
  expect(d.parents).toEqual(["111", "222"]);
  expect(d.body).toBe("line1\nline2");
  expect(d.isHead).toBe(true);
  expect(d.files).toEqual([
    { path: "src/a.ts", status: "modified", additions: 2, deletions: 1, binary: false },
    { path: "new name.ts", previousPath: "old name.ts", status: "renamed", additions: 0, deletions: 0, binary: false },
    { path: "img.png", status: "added", additions: 0, deletions: 0, binary: true },
  ]);
  expect(d.totalAdditions).toBe(2);
  expect(d.totalDeletions).toBe(1);
});

test("listGitCommits distinguishes local slash branches from remote branches and skips remote HEAD", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key.includes("rev-parse --show-toplevel")) return { exitCode: 0, stdout: "/tmp/repo", stderr: "" };
    if (key.includes("rev-parse --verify HEAD")) return { exitCode: 0, stdout: "abc", stderr: "" };
    if (key.includes("log --skip=0")) {
      return {
        exitCode: 0,
        stdout:
          "abc123\x1fabc1234\x1ffeat: branch\x1fAlice\x1f1m ago\x1f (HEAD -> refs/heads/beta, refs/heads/feature/graph, refs/remotes/origin/HEAD -> refs/remotes/origin/beta, refs/remotes/origin/beta, tag: refs/tags/v2.0)\x1f111\x1falice@x.com\x1f2026-01-01T00:00:00Z",
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const r = await listGitCommits("/tmp/repo", { skip: 0, limit: 5, all: true }, run);
  expect(r.commits[0]).toMatchObject({
    isHead: true,
    branches: ["beta", "feature/graph"],
    remoteBranches: ["origin/beta"],
    tags: ["v2.0"],
  });
});

test("getGitCommitDetail parses root commit with no parents", async () => {
  const run = async (args: string[]) => {
    const key = args.join(" ");
    if (key.startsWith("git show ")) return { exitCode: 0, stdout: "root1\x1froot1\x1f\x1finit\x1f\x1fBob\x1fbob@x.com\x1f2024-01-01T00:00:00+00:00\x1f1 day ago\x1fBob\x1f2024-01-01T00:00:00+00:00\x1f", stderr: "" };
    if (key.includes("--name-status")) return { exitCode: 0, stdout: "A\0a.txt\0", stderr: "" };
    if (key.includes("--numstat")) return { exitCode: 0, stdout: "3\t0\ta.txt\0", stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const d = await getGitCommitDetail("/tmp/repo", "root1", run);
  expect(d.parents).toEqual([]); expect(d.files[0]).toMatchObject({ path: "a.txt", status: "added", additions: 3 });
});
