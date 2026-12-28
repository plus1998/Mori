import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { listAntigravitySkills, listDiscoveredSkills } from "./skills-discovery";

export interface AntigravitySkillSession {
  threadId: string;
  keys: string[];
}

export function antigravitySessionHome(account: string, threadId: string): string {
  const hash = createHash("sha256").update(threadId).digest("hex");
  return path.join(account, "sessions", hash);
}

export async function prepareAntigravitySessionHome(
  account: string,
  session: AntigravitySkillSession,
  homedir?: string,
): Promise<string> {
  const home = antigravitySessionHome(account, session.threadId);
  const shared = path.join(account, "antigravity-cli", "skills");
  const entries = await fs.readdir(shared).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
  if (entries.some(entry => !entry.startsWith("."))) {
    throw new Error(`AGY 共享目录含有所有会话都会加载的 Skills，请先移出该目录：${shared}`);
  }

  // Never link an arbitrary path supplied by a renderer or remote client.
  const available = session.keys.length
    ? await listAntigravitySkills((await listDiscoveredSkills(undefined, homedir ? { homedir } : {})).userSkills, homedir)
    : [];
  const byKey = new Map(available.map(skill => [skill.settingsKey, skill]));
  const selected = session.keys.map(key => {
    const skill = byKey.get(key);
    if (!skill) throw new Error(`AGY 全局 Skill 已不可用，请重新选择：${key}`);
    return skill;
  });
  const dir = path.join(home, "config", "skills");
  await fs.mkdir(path.dirname(dir), { recursive: true, mode: 0o700 });
  // The CLI agents already live under the shared app-data-dir. Keep the
  // other account agent roots visible when gemini-dir moves to this thread.
  for (const rel of ["agents", "config/agents"]) {
    const source = path.join(account, rel);
    const target = path.join(home, rel);
    const exists = await fs.stat(source).then(stat => stat.isDirectory(), (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return false;
    });
    if (exists) {
      await fs.symlink(source, target, process.platform === "win32" ? "junction" : "dir")
        .catch(async (error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST" || await fs.realpath(target) !== await fs.realpath(source)) throw error;
        });
    }
  }
  // Only replace Mori's generated links after the previous connection was retired.
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { mode: 0o700 });
  for (const [index, skill] of selected.entries()) {
    await fs.symlink(skill.directory, path.join(dir, `skill-${index}`), process.platform === "win32" ? "junction" : "dir");
  }
  return home;
}
