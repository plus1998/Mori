import fs from "node:fs/promises";
import path from "node:path";
import type { GitCommandRunner } from "./workspace-git-setup";

export const MORI_ASSISTANT_GIT_REMOTE = "mori-backup";

export function legacyMoriAssistantWorkspace(dataDir: string): string {
  return path.join(dataDir, "mori-assistant", "workspace");
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.lstat(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function migrateMoriAssistantWorkspace(source: string, target: string): Promise<void> {
  if (source === target || !await pathExists(source)) return;
  if (await pathExists(target)) {
    throw new Error(`无法迁移 Mori 助手工作区，目标目录已存在：${target}。原工作区保留在 ${source}。`);
  }
  await fs.rename(source, target);
}

export async function configureMoriAssistantGit(
  workspace: string,
  remoteUrl: string,
  run: GitCommandRunner,
): Promise<void> {
  const git = async (...args: string[]) => {
    const result = await run(["git", ...args], workspace);
    if (result.exitCode !== 0) {
      throw new Error(`无法配置 Mori 助手的 Git 仓库：${(result.stderr || result.stdout).trim() || `Git 退出码 ${result.exitCode}`}`);
    }
    return result.stdout.trim();
  };

  if (remoteUrl) {
    await fs.mkdir(workspace, { recursive: true });
    if (!await pathExists(path.join(workspace, ".git"))) await git("init", "-b", "main");
  } else if (!await pathExists(path.join(workspace, ".git"))) {
    return;
  }

  const root = await git("rev-parse", "--show-toplevel");
  if (await fs.realpath(root) !== await fs.realpath(workspace)) {
    throw new Error("Mori 助手只能配置工作区自身的 Git 仓库。");
  }
  const remotes = await git("remote");
  const exists = remotes.split("\n").includes(MORI_ASSISTANT_GIT_REMOTE);
  if (remoteUrl) {
    await git("remote", exists ? "set-url" : "add", MORI_ASSISTANT_GIT_REMOTE, remoteUrl);
  } else if (exists) {
    await git("remote", "remove", MORI_ASSISTANT_GIT_REMOTE);
  }
}
