import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isBuiltinAgentBrowserSkillName } from "../shared/browser";
import type { SkillsEnabledSettings } from "../shared/composer-skills-settings";
import { CODEX_SKILLS_REL, isSkillAvailableForCore, type SkillInfo } from "../shared/skills";
import {
  buildMoriAgentBrowserCodexSkillInfo,
  resolveBundledMoriAgentBrowserSkillDir,
  resolveMoriAgentBrowserSkillFile,
} from "./mori-agent-browser-skill";
import { listDiscoveredSkills } from "./skills-discovery";

// extraRoots/set replaces the whole process's list. Never vary it by thread.
export function resolveCodexSkillExtraRoots(homedir = os.homedir()): string[] {
  const userRoot = path.join(homedir, CODEX_SKILLS_REL);
  const roots = fs.existsSync(userRoot) ? [userRoot] : [];
  const browserDir = resolveBundledMoriAgentBrowserSkillDir();
  if (browserDir) roots.push(path.dirname(browserDir));
  return roots;
}

export async function resolveCodexThreadSkills(input: {
  workspacePath: string;
  skillsEnabled: SkillsEnabledSettings | undefined;
  browserEnabled: boolean;
  homedir?: string;
}): Promise<Array<{ skill: SkillInfo; enabled: boolean }>> {
  const discovered = await listDiscoveredSkills(input.workspacePath, input);
  const entries = [...discovered.userSkills, ...discovered.projectSkills]
    .filter((skill) => isSkillAvailableForCore(skill, "codex"))
    .map((skill) => ({
      skill,
      enabled:
        !isBuiltinAgentBrowserSkillName(skill.name) &&
        (input.skillsEnabled?.[skill.settingsKey ?? skill.skillFilePath] ?? skill.source === "project"),
    }));

  // Discovered skills default to enabled, including when the global browser switch is off.
  const file = resolveMoriAgentBrowserSkillFile();
  if (file) {
    entries.push({ skill: buildMoriAgentBrowserCodexSkillInfo(file), enabled: input.browserEnabled });
  } else if (input.browserEnabled) {
    throw new Error("本会话已开启内置浏览器，但未找到打包的 mori-agent-browser skill 文件。");
  }
  return entries;
}
