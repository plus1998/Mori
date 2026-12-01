import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { dedupeSkillsByName, type SkillInfo, type SkillsListResult } from "../shared/skills";
import type { AssistantTool } from "./mori-assistant-runtime";

const MAX_SKILL_FILE_BYTES = 64 * 1024;
const MAX_SAVE_BODY_CHARS = 200_000;
const MAX_LISTED_FILES = 100;
const MAX_LIST_DEPTH = 3;
const VALID_SKILL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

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
    "列出 Mori 助手可用的 Skills：包括 Mori 助手独立工作区内的项目 Skills（source=workspace，默认全部启用），以及用户在 Mori 设置中勾选的全局 Skills（source=global）。unavailable 是已勾选但磁盘上已不存在的全局 Skills。",
    {},
  ),
  tool(
    "mori_read_skill",
    "读取 mori_list_skills 返回的 Skill。默认读取 SKILL.md；file 填相对 Skill 目录的路径可读取其附带文件（references、scripts 等）。内容超过 64KB 时返回 truncated=true。",
    { name: text, file: { type: "string" } },
    ["name"],
  ),
  tool(
    "mori_save_skill",
    "在 Mori 助手独立工作区创建或更新项目内 Skill（保存至 .agents/skills/<name>/SKILL.md）。写入 SKILL.md 时必须提供 description 与 body（Markdown 正文，不含 YAML frontmatter，工具自动生成 name 与 description frontmatter）；若要写入附带文件（如 references/guide.md），传入相对路径 file 与内容 body。",
    {
      name: { type: "string", minLength: 1, maxLength: 64 },
      description: { type: "string", minLength: 1, maxLength: 1000 },
      body: { type: "string", minLength: 1, maxLength: MAX_SAVE_BODY_CHARS },
      file: { type: "string", maxLength: 260 },
    },
    ["name", "body"],
  ),
];

export const MORI_SKILL_TOOL_NAMES: readonly string[] = MORI_SKILL_TOOLS.map((item) => item.name);

export const MORI_SKILLS_INSTRUCTIONS =
  "Skills 工具由 mori_tasks MCP 提供。如工具需要按名称发现，搜索完整工具名（如 mcp__mori_tasks__mori_save_skill）。\n" +
  "用户要求创建或更新 Mori 助手的 Skill 时，调用 mori_save_skill，并传入 name、description 和 Markdown 正文 body。工具由 Mori 主进程在助手独立工作区保存 .agents/skills/<name>/SKILL.md，可通过 file 参数保存附带文件。助手原生文件系统只读，保存助手 Skills 必须调用 mori_save_skill，禁止使用 apply_patch 或终端写入。收到 saved=true 才确认保存成功，失败时报告工具返回的原因。若用户明确指定其他代码项目，使用该项目的 mori_run_project_bash 写入其 .agents/skills。\n" +
  "使用 Skill 时先调用 mori_list_skills，再用 mori_read_skill 读取 SKILL.md。助手工作区内的 Skills 默认启用，全局 Skills 由用户在 Mori 设置中勾选。没有匹配时如实说明。\n";

export interface MoriAssistantSkillsDeps {
  /** Discover user-level (global) Skills and Mori workspace (project-level) Skills. */
  discover(workspacePath: string): Promise<SkillsListResult>;
}

export type MoriAssistantSkillSource = "workspace" | "global";

export interface MoriAssistantSkillSummary {
  name: string;
  description: string;
  source: MoriAssistantSkillSource;
  skillFilePath: string;
  directory: string;
}

interface ResolvedAssistantSkill {
  info: SkillInfo;
  source: MoriAssistantSkillSource;
}

export class MoriAssistantSkills {
  constructor(
    private readonly deps: MoriAssistantSkillsDeps,
    private readonly workspacePath: string,
    private readonly selectedKeys: () => readonly string[],
  ) {}

  private async available(): Promise<{ skills: ResolvedAssistantSkill[]; unavailable: string[] }> {
    const discovered = await this.deps.discover(this.workspacePath);
    const resolvedWorkspace = path.resolve(this.workspacePath);
    // Workspace Skills live directly in Mori's own independent workspace and are always enabled.
    const workspaceSkills = dedupeSkillsByName(
      discovered.projectSkills.filter(
        (skill) => !skill.baseDir || path.resolve(skill.baseDir) === resolvedWorkspace,
      ),
    );
    const workspaceNames = new Set(workspaceSkills.map((skill) => skill.name));

    const keys = new Set(this.selectedKeys());
    const foundGlobal = keys.size
      ? discovered.userSkills.filter((skill) => keys.has(skill.settingsKey ?? skill.skillFilePath))
      : [];
    const foundKeys = new Set(foundGlobal.map((skill) => skill.settingsKey ?? skill.skillFilePath));
    const globalSkills = dedupeSkillsByName(foundGlobal).filter(
      (skill) => !workspaceNames.has(skill.name),
    );

    return {
      skills: [
        ...workspaceSkills.map((info): ResolvedAssistantSkill => ({ info, source: "workspace" })),
        ...globalSkills.map((info): ResolvedAssistantSkill => ({ info, source: "global" })),
      ],
      unavailable: [...keys].filter((key) => !foundKeys.has(key)),
    };
  }

  async call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    if (name === "mori_save_skill") {
      return this.saveSkill(args, signal);
    }
    const { skills, unavailable } = await this.available();
    signal.throwIfAborted();
    if (name === "mori_list_skills") {
      return {
        workspacePath: this.workspacePath,
        skills: skills.map(
          ({ info, source }): MoriAssistantSkillSummary => ({
            name: info.name,
            description: info.description,
            source,
            skillFilePath: info.skillFilePath,
            directory: info.directory,
          }),
        ),
        unavailable,
      };
    }
    if (name !== "mori_read_skill") throw new Error("未知的 Skills 工具。");
    const skillName = String(args.name).trim();
    const matched = skills.find((item) => item.info.name === skillName);
    if (!matched) throw new Error(`没有可用的 Skill「${skillName}」，请先调用 mori_list_skills。`);
    const file = typeof args.file === "string" && args.file.trim() ? args.file.trim() : "SKILL.md";
    if (path.isAbsolute(file)) throw new Error("file 必须是相对 Skill 目录的路径。");
    const root = await fs.realpath(matched.info.directory);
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
      name: matched.info.name,
      source: matched.source,
      directory: matched.info.directory,
      file: path.relative(root, target) || "SKILL.md",
      content,
      truncated: stat.size > MAX_SKILL_FILE_BYTES,
      byteLength: stat.size,
      files: await listSkillFiles(root),
    };
  }

  private async saveSkill(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const skillName = String(args.name ?? "").trim();
    if (!VALID_SKILL_NAME.test(skillName))
      throw new Error("Skill 名称仅允许字母、数字、点、横线和下划线，且须以字母或数字开头（1–64 字符）。");
    const body = String(args.body ?? "");
    if (!body.trim()) throw new Error("Skill 正文内容不能为空。");
    const rawFile = typeof args.file === "string" ? args.file.trim() : "";
    const relativeFile = rawFile || "SKILL.md";
    if (path.isAbsolute(relativeFile)) throw new Error("file 必须是相对 Skill 目录的路径。");
    const segments = relativeFile.split(/[\\/]+/);
    if (segments.some((segment) => !segment || segment.startsWith(".") || /[:\0]|[ .]$/.test(segment)))
      throw new Error("file 必须由有效的相对路径组成，且不能包含隐藏目录或上级目录。");

    const isMainFile = segments.length === 1 && segments[0]?.toLowerCase() === "skill.md";
    const description = typeof args.description === "string" ? args.description.replace(/\r?\n+/g, " ").trim() : "";
    if (isMainFile && !description)
      throw new Error("保存 SKILL.md 时必须提供 description。");

    await fs.mkdir(this.workspacePath, { recursive: true });
    const workspace = await fs.realpath(this.workspacePath);
    let parent = workspace;
    const skillDir = path.join(workspace, ".agents", "skills", skillName);
    for (const segment of [".agents", "skills", skillName, ...segments.slice(0, -1)]) {
      signal.throwIfAborted();
      parent = path.join(parent, segment);
      try {
        await fs.mkdir(parent);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      if (!(await fs.lstat(parent)).isDirectory())
        throw new Error("Skill 写入路径必须使用助手工作区内的实际目录。");
    }

    const finalTarget = path.join(parent, isMainFile ? "SKILL.md" : segments.at(-1)!);
    try {
      const existingStat = await fs.lstat(finalTarget);
      if (!existingStat.isFile())
        throw new Error(`目标路径 ${relativeFile} 不是普通文件。`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    const fileContent = isMainFile
      ? `---\nname: ${skillName}\ndescription: ${formatYamlScalar(description)}\n---\n\n${body.trimEnd()}\n`
      : body;
    signal.throwIfAborted();
    const temporary = path.join(parent, `.mori-skill-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, fileContent, { encoding: "utf8", flag: "wx" });
      signal.throwIfAborted();
      await fs.rename(temporary, finalTarget);
    } finally {
      await fs.rm(temporary, { force: true });
    }
    return {
      saved: true,
      name: skillName,
      source: "workspace" as const,
      file: path.relative(skillDir, finalTarget),
      skillFilePath: path.join(skillDir, "SKILL.md"),
      directory: skillDir,
    };
  }
}

function formatYamlScalar(value: string): string {
  if (/[:#"'[\]{}&*!|>%@`]|^\s|\s$/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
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
