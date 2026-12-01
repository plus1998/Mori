import fs from "node:fs/promises";
import path from "node:path";
import type { SkillsEnabledSettings } from "../shared/composer-skills-settings";
import { dedupeSkillsByName, type SkillInfo, type SkillsListResult } from "../shared/skills";
import type { AssistantTool } from "./mori-assistant-runtime";

const MAX_SKILL_FILE_BYTES = 64 * 1024;
const MAX_LISTED_FILES = 100;
const MAX_LIST_DEPTH = 3;

const text = { type: "string", minLength: 1 };
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): AssistantTool => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
});

export const MORI_SKILL_TOOLS: AssistantTool[] = [
  tool(
    "mori_list_skills",
    "列出指定项目下 Mori 可用的 Skills（项目 Skills 默认可用；用户级 Skills 需在该项目的 Skills 设置中启用）。返回名称、描述、来源和 SKILL.md 路径。projectPath 必须是 mori_list_projects 返回的绝对路径。",
    { projectPath: text },
    ["projectPath"],
  ),
  tool(
    "mori_read_skill",
    "读取 mori_list_skills 返回的 Skill。默认读取 SKILL.md；file 填相对 Skill 目录的路径可读取其附带文件（references、scripts 等）。内容超过 64KB 时返回 truncated=true。",
    { projectPath: text, name: text, file: { type: "string" } },
    ["projectPath", "name"],
  ),
];

export const MORI_SKILL_TOOL_NAMES: readonly string[] = MORI_SKILL_TOOLS.map((item) => item.name);

export const MORI_SKILLS_INSTRUCTIONS =
  "Skills：用户要求使用某个 Skill、或任务可能匹配已有 Skill 时，先确定项目，调用 mori_list_skills 查看真实可用的 Skills，再用 mori_read_skill 读取 SKILL.md 并按其中说明执行；没有匹配的 Skill 时如实说明，不得凭名称臆测内容。需要把规范沉淀为项目 Skill 时，在明确的项目中通过 mori_run_project_bash 写入 .agents/skills/<name>/SKILL.md（含 name 与 description 的 YAML frontmatter），不是项目根目录下的 SKILLS.md。\n";

export interface MoriAssistantSkillsDeps {
  discover(projectPath: string): Promise<SkillsListResult>;
  enabled(projectPath: string): SkillsEnabledSettings;
}

export interface MoriAssistantSkillSummary {
  name: string;
  description: string;
  source: SkillInfo["source"];
  skillFilePath: string;
  directory: string;
}

export class MoriAssistantSkills {
  constructor(private readonly deps: MoriAssistantSkillsDeps) {}

  /** Project Skills default on, user Skills default off — same rule as thread Skills settings. */
  private async available(projectPath: string): Promise<SkillInfo[]> {
    const discovered = await this.deps.discover(projectPath);
    const enabled = this.deps.enabled(projectPath);
    const isEnabled = (skill: SkillInfo, fallback: boolean) =>
      enabled[skill.settingsKey ?? skill.skillFilePath] ?? fallback;
    const project = dedupeSkillsByName(discovered.projectSkills.filter((skill) => isEnabled(skill, true)));
    const projectNames = new Set(project.map((skill) => skill.name));
    const user = dedupeSkillsByName(
      discovered.userSkills.filter((skill) => isEnabled(skill, false) && !projectNames.has(skill.name)),
    );
    return [...project, ...user];
  }

  async call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const projectPath = String(args.projectPath ?? "");
    signal.throwIfAborted();
    const skills = await this.available(projectPath);
    signal.throwIfAborted();
    if (name === "mori_list_skills") {
      return {
        projectPath,
        skills: skills.map(
          (skill): MoriAssistantSkillSummary => ({
            name: skill.name,
            description: skill.description,
            source: skill.source,
            skillFilePath: skill.skillFilePath,
            directory: skill.directory,
          }),
        ),
      };
    }
    if (name !== "mori_read_skill") throw new Error("未知的 Skills 工具。");
    const skillName = String(args.name).trim();
    const skill = skills.find((item) => item.name === skillName);
    if (!skill) throw new Error(`项目 ${projectPath} 中没有可用的 Skill「${skillName}」，请先调用 mori_list_skills。`);
    const file = typeof args.file === "string" && args.file.trim() ? args.file.trim() : "SKILL.md";
    const root = await fs.realpath(skill.directory);
    if (path.isAbsolute(file)) throw new Error("file 必须是相对 Skill 目录的路径。");
    const target = await fs.realpath(path.resolve(root, file));
    if (target !== root && !target.startsWith(`${root}${path.sep}`))
      throw new Error("file 不能指向 Skill 目录之外。");
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw new Error(`${file} 不是文件。`);
    const handle = await fs.open(target, "r");
    let content: string;
    try {
      const buffer = Buffer.alloc(Math.min(stat.size, MAX_SKILL_FILE_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      content = buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
      await handle.close();
    }
    return {
      name: skill.name,
      source: skill.source,
      directory: skill.directory,
      file: path.relative(root, target) || "SKILL.md",
      content,
      truncated: stat.size > MAX_SKILL_FILE_BYTES,
      byteLength: stat.size,
      files: await listSkillFiles(root),
    };
  }
}

async function listSkillFiles(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  let truncated = false;
  const walk = async (directory: string, depth: number): Promise<void> => {
    const entries = (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (files.length >= MAX_LISTED_FILES) {
        truncated = true;
        return;
      }
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_LIST_DEPTH) await walk(full, depth + 1);
        else truncated = true;
      } else if (entry.isFile()) files.push(path.relative(root, full));
    }
  };
  await walk(root, 1);
  return { files, truncated };
}
