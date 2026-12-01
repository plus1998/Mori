import fs from "node:fs/promises";
import path from "node:path";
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
    "列出用户在 Mori 设置中勾选给助手使用的 Skills，返回名称、描述和 SKILL.md 路径。unavailable 是已勾选但磁盘上已不存在的 Skills。没有勾选时 skills 为空，只能如实告知用户到 Mori 设置的 Skills 标签页勾选。",
    {},
  ),
  tool(
    "mori_read_skill",
    "读取 mori_list_skills 返回的 Skill。默认读取 SKILL.md；file 填相对 Skill 目录的路径可读取其附带文件（references、scripts 等）。内容超过 64KB 时返回 truncated=true。",
    { name: text, file: { type: "string" } },
    ["name"],
  ),
];

export const MORI_SKILL_TOOL_NAMES: readonly string[] = MORI_SKILL_TOOLS.map((item) => item.name);

export const MORI_SKILLS_INSTRUCTIONS =
  "Skills：只能使用用户在 Mori 设置中勾选的 Skills。用户要求使用某个 Skill、或任务可能匹配已有 Skill 时，调用 mori_list_skills 查看真实可用的 Skills，再用 mori_read_skill 读取 SKILL.md 并按其中说明执行；没有匹配或没有勾选时如实说明，不得凭名称臆测内容。需要把规范沉淀为项目 Skill 时，在明确的项目中通过 mori_run_project_bash 写入 .agents/skills/<name>/SKILL.md（含 name 与 description 的 YAML frontmatter），不是项目根目录下的 SKILLS.md。\n";

export interface MoriAssistantSkillsDeps {
  /** User-level Skills (the global Skills library); project Skills belong to Agent sessions. */
  discover(): Promise<SkillsListResult>;
}

export interface MoriAssistantSkillSummary {
  name: string;
  description: string;
  skillFilePath: string;
  directory: string;
}

export class MoriAssistantSkills {
  constructor(
    private readonly deps: MoriAssistantSkillsDeps,
    private readonly selectedKeys: () => readonly string[],
  ) {}

  private async selected(): Promise<{ skills: SkillInfo[]; unavailable: string[] }> {
    const keys = new Set(this.selectedKeys());
    if (!keys.size) return { skills: [], unavailable: [] };
    const discovered = (await this.deps.discover()).userSkills;
    const found = discovered.filter((skill) => keys.has(skill.settingsKey ?? skill.skillFilePath));
    const foundKeys = new Set(found.map((skill) => skill.settingsKey ?? skill.skillFilePath));
    return {
      skills: dedupeSkillsByName(found),
      unavailable: [...keys].filter((key) => !foundKeys.has(key)),
    };
  }

  async call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const { skills, unavailable } = await this.selected();
    signal.throwIfAborted();
    if (name === "mori_list_skills") {
      return {
        skills: skills.map(
          (skill): MoriAssistantSkillSummary => ({
            name: skill.name,
            description: skill.description,
            skillFilePath: skill.skillFilePath,
            directory: skill.directory,
          }),
        ),
        unavailable,
      };
    }
    if (name !== "mori_read_skill") throw new Error("未知的 Skills 工具。");
    const skillName = String(args.name).trim();
    const skill = skills.find((item) => item.name === skillName);
    if (!skill) throw new Error(`没有勾选可用的 Skill「${skillName}」，请先调用 mori_list_skills。`);
    const file = typeof args.file === "string" && args.file.trim() ? args.file.trim() : "SKILL.md";
    if (path.isAbsolute(file)) throw new Error("file 必须是相对 Skill 目录的路径。");
    const root = await fs.realpath(skill.directory);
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
