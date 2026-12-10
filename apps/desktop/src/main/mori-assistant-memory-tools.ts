import type { AssistantTool } from "./mori-assistant-runtime";
import { MEMORY_LAYERS, MEMORY_VISIBILITY_SCOPES } from "../shared/im-operator";

function memoryTool(
  name: string,
  description: string,
  properties: Record<string, Record<string, unknown>>,
  required: string[] = [],
): AssistantTool {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export const MORI_MEMORY_TOOLS: AssistantTool[] = [
  memoryTool(
    "mori_memory_search",
    "使用 SQLite FTS5 按中文/英文关键词检索 Mori 四层全局记忆（主人规则与事实、项目画像、人物画像、情景经历），支持按层级与项目路径过滤。需要核实过往规则、偏好、项目背景或人物信息时优先调用。",
    {
      query: { type: "string", maxLength: 500, description: "检索关键词（留空则列出置顶/高优核心记忆）。" },
      layer: { type: "string", enum: [...MEMORY_LAYERS], description: "可选，按记忆层级过滤。" },
      projectPath: { type: "string", description: "可选，按项目绝对路径过滤。" },
      limit: { type: "integer", minimum: 1, maximum: 30, description: "返回条数上限，默认 12。" },
    },
  ),
  memoryTool(
    "mori_memory_add",
    "向 Mori 四层全局记忆写入一条新的长期记忆（立即可持久化落盘并更新 FTS5 索引，不破坏当前会话的 Frozen Snapshot Prompt Cache）。当主人在桌面端、微信或飞书明确说“记住：……”或确认需要沉淀的长期事实/规则/偏好时调用；严禁写入密码、API Key、私钥或 Token（敏感凭据必须存 Mori 密码箱）。",
    {
      layer: {
        type: "string",
        enum: [...MEMORY_LAYERS],
        description: "记忆层级：owner_facts(主人规则与事实) | projects(项目知识) | people(人物画像) | episodic(情景经历)。",
      },
      visibilityScope: {
        type: "string",
        enum: [...MEMORY_VISIBILITY_SCOPES],
        description: "SQL 硬隔离可见域：owner_only(主人私密偏好/审批规则/个人备注，默认) | project_shared(授权项目共享，需传 projectPath) | external_safe(群聊或团队公开常识、人员基础岗位介绍、对外安全口径，让同事提问时也能查到)。",
      },
      title: { type: "string", minLength: 1, maxLength: 100, description: "简短准确的记忆标题。" },
      content: { type: "string", minLength: 1, maxLength: 1200, description: "精炼、去重后的事实/规则正文。" },
      projectPath: { type: "string", description: "关联项目绝对路径（visibilityScope=project_shared 时必填）。" },
      subjectPrincipalId: { type: "string", description: "可选，人物画像对应的成员 principalId。" },
      pinned: { type: "boolean", description: "是否置顶入后续新会话的 Frozen Snapshot 核心快照，默认 false。" },
      importance: { type: "integer", minimum: 1, maximum: 5, description: "重要度 1~5，默认 3。" },
    },
    ["layer", "title", "content"],
  ),
  memoryTool(
    "mori_memory_replace",
    "按 memoryId 精确替换/精炼一条已有记忆（配合配额精炼策略，更新已有事实或合并重复规则时优先替换而非无限追加）。调用前先用 mori_memory_search 查到真实 memoryId。",
    {
      id: { type: "string", minLength: 1, description: "要更新的已有记忆 ID（如 mem_xxx）。" },
      layer: { type: "string", enum: [...MEMORY_LAYERS] },
      visibilityScope: { type: "string", enum: [...MEMORY_VISIBILITY_SCOPES] },
      title: { type: "string", minLength: 1, maxLength: 100 },
      content: { type: "string", minLength: 1, maxLength: 1200 },
      projectPath: { type: "string", description: "传空字符串可清除关联项目。" },
      subjectPrincipalId: { type: "string" },
      pinned: { type: "boolean" },
      importance: { type: "integer", minimum: 1, maximum: 5 },
    },
    ["id"],
  ),
  memoryTool(
    "mori_memory_remove",
    "按 memoryId 删除一条已过时、错误或被主人要求遗忘的记忆条目。删除后立刻从 SQLite 与 FTS5 索引移除。",
    {
      id: { type: "string", minLength: 1, description: "要删除的记忆 ID。" },
    },
    ["id"],
  ),
  memoryTool(
    "mori_session_search",
    "使用 Conversation V2 SQLite FTS5 全文索引（BM25 排序）毫秒级检索本地所有历史工作会话的原始对话片段，用于回忆“上次谁在哪个项目改了什么、报过什么错、怎么解决的”，零额外 LLM 开销。",
    {
      query: { type: "string", minLength: 1, maxLength: 500, description: "中文或英文检索关键词。" },
      projectPath: { type: "string", description: "可选，限定在某个项目绝对路径下的历史会话中检索。" },
      limit: { type: "integer", minimum: 1, maximum: 20, description: "返回条数上限，默认 8。" },
    },
    ["query"],
  ),
];

export const MORI_MEMORY_TOOL_NAMES = MORI_MEMORY_TOOLS.map((tool) => tool.name);
export const MORI_MEMORY_TOOL_NAME_SET = new Set(MORI_MEMORY_TOOL_NAMES);

export const MORI_MEMORY_INSTRUCTIONS =
  "全局长期记忆与历史会话检索（mori_tasks MCP 中的 mori_memory_* / mori_session_search）：\n" +
  "1. 启动会话时注入的 Frozen Snapshot 是核心置顶记忆与项目名录的冻结快照（会话内保持不变以保护 Prompt Cache）；动态召回的记忆会在当轮用户消息中补充。\n" +
  "2. 当主人在桌面端、微信或飞书明确说“记住：……”、要求保存习惯/审批规则/项目事实/人物备注，或要求修改/忘掉某条记忆时，主动调用 mori_memory_add / mori_memory_replace / mori_memory_remove 立即落盘，并在工具返回成功后明确向主人回执确认（说明写入层级、可见域与记忆 ID）。若主人在群聊中或明确要求记住不含隐私的团队公开常识/成员基础岗位（如“记住某某是公司的技术”），合理使用 external_safe 以便同事查询时也能命中；个人习惯、审批规则与私密备注始终用 owner_only。\n" +
  "3. 遵循配额精炼原则：若同一主题已有记忆，优先用 mori_memory_search 找到旧 ID 并调用 mori_memory_replace 精炼更新，避免重复堆积；程序性操作步骤请沉淀为 Skill（mori_save_skill），不要塞进事实记忆。\n" +
  "4. 严禁将密码、API Key、私钥、Token 等敏感凭据写入记忆库（系统会硬拦截），凭据一律走 Mori 密码箱。\n" +
  "5. 当主人询问“上次在哪个项目改了什么 / 之前遇到过什么报错”时，调用 mori_session_search 通过 Conversation V2 FTS5 精确检索历史会话片段。";
