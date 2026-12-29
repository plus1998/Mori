import { ECO_AGENT_BROWSER_MCP_SERVER } from "../shared/browser";
import { ECO_COMPUTER_USE_MCP_SERVER } from "../shared/computer-use";
import { ECO_IMAGE_GENERATION_MCP_SERVER } from "../shared/image-generation";
import { ECO_ASR_MCP_SERVER } from "../shared/asr-tool";
import { ECO_TTS_MCP_SERVER } from "../shared/tts";
import { VIDEO_SERVER } from "../shared/video-generation";
import { isBuiltinHubServerName } from "../shared/composer-references";
import { INTEGRATION_IDS, type IntegrationId } from "../shared/integrations";
import { sanitizeMcpServerName } from "../shared/mcp";
import type { ThreadRuntimeConfig, ThreadToolToggle } from "../shared/ipc";

export const integrationServers: Record<IntegrationId, string> = {
  browser: ECO_AGENT_BROWSER_MCP_SERVER,
  computerUse: ECO_COMPUTER_USE_MCP_SERVER,
  imageGeneration: ECO_IMAGE_GENERATION_MCP_SERVER,
  videoGeneration: VIDEO_SERVER,
  asr: ECO_ASR_MCP_SERVER,
  tts: ECO_TTS_MCP_SERVER,
};

export function parseToolToggle(value: unknown): ThreadToolToggle {
  if (!value || typeof value !== "object") throw new Error("Invalid tool toggle.");
  const { kind, key, enabled } = value as Partial<ThreadToolToggle>;
  if ((kind !== "mcp" && kind !== "integration") || typeof enabled !== "boolean" || typeof key !== "string") {
    throw new Error("Invalid tool toggle.");
  }
  const valid = kind === "integration"
    ? Object.hasOwn(integrationServers, key)
    : sanitizeMcpServerName(key) === key && !isBuiltinHubServerName(key);
  if (!valid) throw new Error(`Invalid ${kind} key: ${key}`);
  return { kind, key, enabled };
}

export function applyToolToggle(config: ThreadRuntimeConfig, toggle: ThreadToolToggle): ThreadRuntimeConfig {
  const field = toggle.kind === "integration" ? "integrationsEnabled" : "mcpServersEnabled";
  return { ...config, [field]: { ...config[field], [toggle.key]: toggle.enabled } };
}

export function changedThreadTools(before: ThreadRuntimeConfig, after: ThreadRuntimeConfig) {
  const changes = new Map<string, boolean>();
  const integrations: IntegrationId[] = [];
  for (const id of INTEGRATION_IDS) {
    const enabled = after.integrationsEnabled?.[id] === true;
    if (enabled === (before.integrationsEnabled?.[id] === true)) continue;
    changes.set(integrationServers[id], enabled);
    if (enabled) integrations.push(id);
  }
  for (const name of new Set([...Object.keys(before.mcpServersEnabled ?? {}), ...Object.keys(after.mcpServersEnabled ?? {})])) {
    const enabled = after.mcpServersEnabled?.[name] === true;
    if (enabled === (before.mcpServersEnabled?.[name] === true)) continue;
    if (isBuiltinHubServerName(name)) throw new Error(`内置工具不支持通过外部 MCP 开关修改：${name}`);
    changes.set(name, enabled);
  }
  return { changes, integrations };
}
