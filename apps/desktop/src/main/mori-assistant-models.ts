import type { AssistantTool } from "./mori-assistant-runtime";
import { modelManagementTools } from "./model-management-service";

const PREFIX = "mori_models_";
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
  description: "只读查询本机 ChatGPT Login/Codex 账号额度，返回账号标识、额度桶与窗口、已用百分比、重置时间、缓存时间、新鲜度及逐账号错误。ordinaryUsageAllowed 为后端实时返回的普通额度可用性，null 表示未知。source=live（默认）使用现有 access token 实时查询，source=cache 仅读取有账号归属的缓存。需要更新凭据时明确报错。fetchedAt/cachedAt/checkedAt 为 Unix 毫秒，resetAt 为 Unix 秒。",
  inputSchema: { type: "object", properties: { source: { type: "string", enum: ["live", "cache"] } }, required: [], additionalProperties: false },
}, {
  name: MORI_ACCOUNT_LIST_TOOL,
  description: "只读列出本机 ChatGPT Login/Codex 账号及可选择状态、Mori 助手账号池、轮换设置和本轮连接账号。无凭据输出。创建任务或设置工作会话账号时使用返回的 accountId。",
  inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
}];
export function isMoriModelTool(name: string): boolean {
  return MORI_MODEL_TOOLS.some((tool) => tool.name === name);
}
export function modelManagementToolName(name: string): string {
  if (!isMoriModelTool(name) || isMoriAccountTool(name)) throw new Error("未知的 Mori 模型管理工具。");
  return name.slice(PREFIX.length);
}
export const MORI_ACCOUNT_SELECTION_INSTRUCTIONS =
  "用户查看账号时使用 mori_models MCP 的 mori_list_accounts，查额度时调用 mori_query_account_quotas。用户要求用指定账号或有额度的账号执行 Codex 任务时，解析账号名称为真实 accountId；按余量选账号时使用实时结果，ordinaryUsageAllowed=false 表示普通额度不可用，null 表示后端没有确认。创建时将 accountId 传给 mori_start_task，已有工作会话用 mori_set_thread_account 保存下一轮选择。只有收到含匹配 accountId 的回执，才确认工作会话已保存选择。Mori 助手自身使用助手设置中勾选的账号池，可按设置自动轮换。";

export const MORI_MODEL_MANAGEMENT_INSTRUCTIONS =
  "供应商和模型管理使用 mori_models MCP 中的工具，直接调用主进程管理能力，无需创建工作会话或操作设置页面。用户查询 ChatGPT Login/Codex 账号额度时，直接使用专用 mori_query_account_quotas 查询全部账号，不要读取其他设置、凭据或文件；区分实时与缓存，逐账号报告错误，refresh_required 表示只读边界阻止续期，不能静默改用凭据管理、登录或设置操作。不要索取或输出 API Key、access/refresh token、Cookie 或原始凭据。先读取现有供应商/模型，再按用户要求增删改查；未指定的配置保持原值。模型能力和价格只能依据真实资料或用户指定值，不能编造。API Key 只写入、不回显，不读取已有密钥。连接可用性必须以 test_provider 成功为准；账号登录供应商的连接测试和凭据管理仍使用账号设置。删除供应商会同时删除模型及依赖的主代理配置、子代理编排，先说明影响；正在使用它的会话会阻止删除。账号模型目录支持刷新和手动添加/移除，不支持修改远程目录模型。所有改动作用于全局设置，与当前项目无关。工具失败应明确说明，不得谎称成功。";

/** Keep write-only credentials out of the assistant's persisted tool input. */
export function modelManagementToolInput(
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (name === MORI_ACCOUNT_LIST_TOOL) return {};
  if (name === MORI_ACCOUNT_QUOTA_TOOL) return {
    ...(args.source !== undefined ? { source: args.source === "live" || args.source === "cache" ? args.source : "[invalid]" } : {}),
  };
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
