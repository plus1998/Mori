import type { AssistantTool } from "./mori-assistant-runtime";
import { modelManagementTools } from "./model-management-service";

const PREFIX = "mori_models_";
const ACCOUNT_QUERY_PROVIDERS = ["all", "codex", "antigravity", "grok"] as const;
export const MORI_ACCOUNT_QUOTA_TOOL = "mori_query_account_quotas";
export const MORI_ACCOUNT_LIST_TOOL = "mori_list_accounts";
export function isMoriAccountTool(name: string): boolean {
  return [MORI_ACCOUNT_QUOTA_TOOL, MORI_ACCOUNT_LIST_TOOL].includes(name);
}
export const MORI_MODEL_TOOLS: AssistantTool[] = [...modelManagementTools.map((tool) => ({
  name: `${PREFIX}${tool.name}`,
  description: tool.description,
  inputSchema: tool.inputSchema,
})), {
  name: MORI_ACCOUNT_QUOTA_TOOL,
  description: "只读查询额度池内的账号额度（支持 Codex ChatGPT Login、Antigravity、Grok）。默认 provider=all、includeOutsidePool=false（仅查询额度池内账号）；只有用户明确要求查看全部（含池外）账号时才传 includeOutsidePool=true。Codex 返回额度桶与窗口、已用百分比、重置时间、新鲜度及逐账号错误，ordinaryUsageAllowed 为后端实时返回的普通额度可用性（null 表示未知）；Antigravity 返回模型窗口与余量比例；Grok 返回 OAuth 额度桶。source=live（默认）实时查询，source=cache 仅读本地缓存。fetchedAt/cachedAt/checkedAt 为 Unix 毫秒，resetAt 为 Unix 秒。",
  inputSchema: {
    type: "object",
    properties: {
      source: { type: "string", enum: ["live", "cache"] },
      provider: { type: "string", enum: [...ACCOUNT_QUERY_PROVIDERS] },
      includeOutsidePool: { type: "boolean" },
    },
    required: [],
    additionalProperties: false,
  },
}, {
  name: MORI_ACCOUNT_LIST_TOOL,
  description: "只读列出账号及可选择状态、各提供商额度池、Mori 助手账号池、轮换设置和本轮连接账号（支持 Codex ChatGPT Login、Antigravity、Grok）。无凭据输出。默认只返回额度池内账号（includeOutsidePool=false）；只有用户明确要求查看池外账号时才传 includeOutsidePool=true（池外账号 inQuotaPool=false、selectable=false，不可用于派发或切号）。",
  inputSchema: {
    type: "object",
    properties: {
      provider: { type: "string", enum: [...ACCOUNT_QUERY_PROVIDERS] },
      includeOutsidePool: { type: "boolean" },
    },
    required: [],
    additionalProperties: false,
  },
}];
export function isMoriModelTool(name: string): boolean {
  return MORI_MODEL_TOOLS.some((tool) => tool.name === name);
}
export function modelManagementToolName(name: string): string {
  if (!isMoriModelTool(name) || isMoriAccountTool(name)) throw new Error("未知的 Mori 模型管理工具。");
  return name.slice(PREFIX.length);
}
export const MORI_ACCOUNT_SELECTION_INSTRUCTIONS =
  "用户查看账号时使用 mori_models MCP 的 mori_list_accounts，查额度时调用 mori_query_account_quotas（支持 codex / antigravity / grok，默认仅查询额度池内账号；仅当用户明确要求查看全部/池外账号时才传 includeOutsidePool=true）。派发新任务（mori_start_task）和切换已有工作会话账号（mori_set_thread_account）严格只允许使用额度池内账号，池外账号不可用；严禁推荐或选用池外账号。当用户对已有工作会话要求「换一个」且未点名具体账号时，优先调用 mori_set_thread_account({ threadId, auto: true })（若用户指定了目标提供商如「换 AGY / Antigravity / Grok / Codex」，附带 provider 和可选 modelId），由系统排除当前账号并严格按额度池自动挑选下一个可用账号（支持跨 Harness 原地切换 Codex / Antigravity / Grok 并保留上下文交接）。当用户明确点名某个池内账号时，先通过 mori_list_accounts 解析真实 accountId，再传给 mori_start_task 或 mori_set_thread_account；按余量手动对比 Codex 账号时使用实时结果，ordinaryUsageAllowed=false 表示普通额度不可用，null 表示后端没有确认。只有收到含匹配 provider 和 accountId 的回执，才确认工作会话已保存切换。Mori 助手自身使用助手设置中勾选的账号池或推荐账号配置，可按设置自动轮换。";

export const MORI_MODEL_MANAGEMENT_INSTRUCTIONS =
  "供应商和模型管理使用 mori_models MCP 中的工具，直接调用主进程管理能力，无需创建工作会话或操作设置页面。用户查询账号额度时，直接使用专用 mori_query_account_quotas 查询（支持 codex / antigravity / grok，默认仅额度池内账号，用户明确要求查全部时再传 includeOutsidePool=true），不要读取其他设置、凭据或文件；区分实时与缓存，逐账号报告错误，refresh_required 表示只读边界阻止续期，不能静默改用凭据管理、登录或设置操作。不要索取或输出 API Key、access/refresh token、Cookie 或原始凭据。先读取现有供应商/模型，再按用户要求增删改查；未指定的配置保持原值。模型能力和价格只能依据真实资料或用户指定值，不能编造。API Key 只写入、不回显，不读取已有密钥。连接可用性必须以 test_provider 成功为准；账号登录供应商的连接测试和凭据管理仍使用账号设置。删除供应商会同时删除模型及依赖的主代理配置、子代理编排，先说明影响；正在使用它的会话会阻止删除。账号模型目录支持刷新和手动添加/移除，不支持修改远程目录模型。所有改动作用于全局设置，与当前项目无关。工具失败应明确说明，不得谎称成功。";

/** Keep write-only credentials out of the assistant's persisted tool input. */
export function modelManagementToolInput(
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (name === MORI_ACCOUNT_LIST_TOOL) {
    return {
      ...(args.provider !== undefined ? { provider: typeof args.provider === "string" && (ACCOUNT_QUERY_PROVIDERS as readonly string[]).includes(args.provider) ? args.provider : "[invalid]" } : {}),
      ...(args.includeOutsidePool !== undefined ? { includeOutsidePool: typeof args.includeOutsidePool === "boolean" ? args.includeOutsidePool : "[invalid]" } : {}),
    };
  }
  if (name === MORI_ACCOUNT_QUOTA_TOOL) {
    return {
      ...(args.source !== undefined ? { source: args.source === "live" || args.source === "cache" ? args.source : "[invalid]" } : {}),
      ...(args.provider !== undefined ? { provider: typeof args.provider === "string" && (ACCOUNT_QUERY_PROVIDERS as readonly string[]).includes(args.provider) ? args.provider : "[invalid]" } : {}),
      ...(args.includeOutsidePool !== undefined ? { includeOutsidePool: typeof args.includeOutsidePool === "boolean" ? args.includeOutsidePool : "[invalid]" } : {}),
    };
  }
  if (name !== `${PREFIX}save_provider`) return args;
  const input = { ...args };
  if ("apiKey" in input) input.apiKey = "[redacted]";
  if (typeof input.upstreamProxyUrl === "string" && input.upstreamProxyUrl) {
    try {
      const url = new URL(input.upstreamProxyUrl);
      if (url.username) url.username = "redacted";
      if (url.password) url.password = "redacted";
      input.upstreamProxyUrl = url.toString();
    } catch {
      input.upstreamProxyUrl = "[invalid URL redacted]";
    }
  }
  return input;
}
