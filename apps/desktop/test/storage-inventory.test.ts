import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeClaudeProjectDirName, isEcoClaudeProjectDirName } from "../src/main/claude-session-paths";
import { buildStorageUsageSnapshot, measurePathBytes } from "../src/main/storage-inventory";

let tempDir = "";

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-storage-inventory-"));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

test("measurePathBytes sums files without following symlinks", async () => {
  const root = path.join(tempDir, "root");
  await fs.mkdir(path.join(root, "nested"), { recursive: true });
  await fs.writeFile(path.join(root, "a.txt"), "12345");
  await fs.writeFile(path.join(root, "nested", "b.txt"), "hello");
  const outside = path.join(tempDir, "outside.txt");
  await fs.writeFile(outside, "XXXXXXXX");
  await fs.symlink(outside, path.join(root, "link.txt"));

  const measured = await measurePathBytes(root);
  expect(measured.exists).toBe(true);
  expect(measured.fileCount).toBe(2);
  expect(measured.bytes).toBe(5 + 5);
});

test("encodeClaudeProjectDirName matches Claude projects folder style", () => {
  // Claude 用「把绝对路径里每个非字母数字字符换成 -」命名 projects/ 子目录，路径会先被解析成
  // 绝对路径，所以断言规则本身（尾部保留、只剩字母数字和 -），而不是某台机器上的盘符写法。
  const encoded = encodeClaudeProjectDirName("/Users/me/repo");
  expect(encoded.endsWith("-Users-me-repo")).toBe(true);
  expect(encoded).toMatch(/^[A-Za-z0-9-]+$/);
  expect(isEcoClaudeProjectDirName(`${encoded}--eco-worktrees-thr-1`)).toBe(true);
  expect(isEcoClaudeProjectDirName("-Users-me-other-project")).toBe(false);
});

test("buildStorageUsageSnapshot meters Claude projects + file-history JSONL", async () => {
  const userDataDir = path.join(tempDir, "userData");
  const logsDir = path.join(tempDir, "logs");
  const dbPath = path.join(userDataDir, "eco-coding.sqlite");
  const codexHomeDir = path.join(userDataDir, "codex");
  const claudeProjectsDir = path.join(tempDir, "claude-projects");
  const claudeFileHistoryDir = path.join(tempDir, "claude-file-history");

  // Leftover orphan dir that previously would have been its own category now
  // falls into otherUserData.
  const leftoverCheckpointsDir = path.join(userDataDir, "codex-file-checkpoints");
  await fs.mkdir(path.join(leftoverCheckpointsDir, "ghost", "items"), { recursive: true });
  await fs.writeFile(path.join(leftoverCheckpointsDir, "ghost", "items", "x.bin"), "Z".repeat(40));

  await fs.mkdir(path.join(codexHomeDir, "eco-pending-spawns"), { recursive: true });
  await fs.mkdir(logsDir, { recursive: true });
  await fs.mkdir(path.join(claudeProjectsDir, "proj-a"), { recursive: true });
  await fs.mkdir(claudeFileHistoryDir, { recursive: true });

  await fs.writeFile(dbPath, "A".repeat(100));
  await fs.writeFile(`${dbPath}-wal`, "B".repeat(20));
  await fs.writeFile(path.join(logsDir, "upstream-2026-01-01.log"), "C".repeat(30));
  await fs.writeFile(path.join(codexHomeDir, "config.toml"), "E".repeat(15));
  await fs.writeFile(path.join(userDataDir, "models-dev-pricing.json"), "F".repeat(25));
  await fs.writeFile(path.join(claudeProjectsDir, "proj-a", "session-1.jsonl"), "J".repeat(50));
  await fs.writeFile(path.join(claudeFileHistoryDir, "snap1"), "H".repeat(12));

  const piAgentDir = path.join(userDataDir, "pi-agent");
  await fs.mkdir(path.join(piAgentDir, "thr_pi", "sessions"), { recursive: true });
  await fs.writeFile(path.join(piAgentDir, "thr_pi", "sessions", "s.jsonl"), "P".repeat(18));

  const cursorSessionsDir = path.join(tempDir, "cursor-acp-sessions");
  await fs.mkdir(path.join(cursorSessionsDir, "cursor-sess-1"), { recursive: true });
  await fs.writeFile(path.join(cursorSessionsDir, "cursor-sess-1", "meta.json"), "K".repeat(22));

  const antigravityAccountsDir = path.join(userDataDir, "antigravity-accounts");
  const agyAccountId = "agy_11111111-1111-1111-1111-111111111111";
  await fs.mkdir(path.join(antigravityAccountsDir, agyAccountId, "antigravity-cli"), { recursive: true });
  await fs.writeFile(path.join(antigravityAccountsDir, agyAccountId, "profile.json"), "G".repeat(33));

  const worktreesDir = path.join(userDataDir, "worktrees");
  await fs.mkdir(path.join(worktreesDir, "wt-1"), { recursive: true });
  await fs.writeFile(path.join(worktreesDir, "wt-1", "file.ts"), "W".repeat(19));

  const mediaDir = path.join(userDataDir, "computer-use-screenshots");
  await fs.mkdir(mediaDir, { recursive: true });
  await fs.writeFile(path.join(mediaDir, "shot.png"), "M".repeat(27));

  const imageLibraryDir = path.join(userDataDir, "image-library");
  await fs.mkdir(imageLibraryDir, { recursive: true });
  await fs.writeFile(path.join(imageLibraryDir, "art.png"), "L".repeat(31));

  // Safe Chromium cache vs protected cookie file under browserCaches.
  await fs.mkdir(path.join(userDataDir, "Cache"), { recursive: true });
  await fs.writeFile(path.join(userDataDir, "Cache", "entry.bin"), "X".repeat(29));
  await fs.mkdir(path.join(userDataDir, "Partitions", "mori-tab"), { recursive: true });
  await fs.writeFile(path.join(userDataDir, "Partitions", "mori-tab", "Cookies"), "Y".repeat(11));

  // Extra Codex homes (mori-assistant/codex must not be double-counted into otherUserData).
  await fs.mkdir(path.join(userDataDir, "mori-assistant", "codex"), { recursive: true });
  await fs.writeFile(path.join(userDataDir, "mori-assistant", "codex", "rollout.jsonl"), "R".repeat(14));
  await fs.writeFile(path.join(userDataDir, "mori-assistant", "state.json"), "S".repeat(9));

  const appLogsDir = path.join(tempDir, "app-logs");
  await fs.mkdir(appLogsDir, { recursive: true });
  await fs.writeFile(path.join(appLogsDir, "main.log"), "N".repeat(13));

  const snapshot = await buildStorageUsageSnapshot({
    paths: {
      userDataDir,
      databasePath: dbPath,
      logsDir,
      appLogsDir,
      codexHomeDir,
      claudeProjectsDir,
      claudeFileHistoryDir,
      piAgentDir,
      cursorSessionsDir,
      antigravityAccountsDir,
      worktreesDir,
      imageLibraryDir,
    },
    threadCount: 3,
    databaseReclaimableBytes: 4096,
    worktreeCount: 1,
    imageLibraryTrash: { count: 1, bytes: 31 },
  });

  expect(snapshot.unmetered).toEqual([]);
  expect(snapshot.categories).toHaveLength(12);

  const byId = Object.fromEntries(snapshot.categories.map((category) => [category.id, category]));
  expect(byId.database?.bytes).toBe(120);
  expect(byId.database?.detail?.reclaimableBytes).toBe(4096);
  expect(byId.worktrees?.bytes).toBe(19);
  expect(byId.worktrees?.detail?.worktreeCount).toBe(1);
  expect(byId.logs?.bytes).toBe(30 + 13);
  expect(byId.claudeSessions?.bytes).toBe(50 + 12);
  expect(byId.claudeSessions?.path).toBe(claudeProjectsDir);
  expect(byId.codexHome?.bytes).toBe(15 + 14);
  expect(byId.piAgent?.bytes).toBe(18);
  expect(byId.piAgent?.path).toBe(piAgentDir);
  expect(byId.cursorSessions?.bytes).toBe(22);
  expect(byId.cursorSessions?.path).toBe(cursorSessionsDir);
  expect(byId.antigravityData?.bytes).toBe(33);
  expect(byId.antigravityData?.path).toBe(antigravityAccountsDir);
  expect(byId.mediaAttachments?.bytes).toBe(27);
  expect(byId.imageLibrary?.bytes).toBe(31);
  expect(byId.imageLibrary?.detail?.trashedCount).toBe(1);
  expect(byId.imageLibrary?.detail?.trashedBytes).toBe(31);
  expect(byId.browserCaches?.bytes).toBe(29 + 11);
  expect(byId.browserCaches?.detail?.reclaimableBytes).toBe(29);
  // models-dev-pricing.json (25) + leftover codex-file-checkpoints (40) + mori-assistant/state.json (9)
  // (mori-assistant/codex was excluded so it is never double-counted).
  expect(byId.otherUserData?.bytes).toBe(25 + 40 + 9);
  expect(byId.otherUserData?.detail?.topEntries?.[0]).toEqual({
    name: "codex-file-checkpoints",
    bytes: 40,
  });
  expect(snapshot.totalBytes).toBe(
    120 + 19 + 43 + 62 + 29 + 18 + 22 + 33 + 27 + 31 + 40 + 74,
  );
});
