import { buildEcoMcpHubToolUsage } from "./mcp-hub-tool-usage";
import type { ImageInputMode } from "./image-view-tool";

/** Built-in Eco Computer Use MCP server name (must stay sanitizable for MCP tool prefixes). */
export const ECO_COMPUTER_USE_MCP_SERVER = "mori_computer_use";

export {
  PACKAGED_SCREEN_RECORDING_APP_LABEL,
  resolveScreenRecordingAppLabel,
} from "./computer-use-screen-host";

export const ECO_COMPUTER_USE_ALLOWED_TOOL = `mcp__${ECO_COMPUTER_USE_MCP_SERVER}__*`;

/** Supported local Computer Use backends. */
export const COMPUTER_USE_ENGINES = ["open_computer_use", "cua"] as const;

export type ComputerUseEngine = (typeof COMPUTER_USE_ENGINES)[number];

export const DEFAULT_COMPUTER_USE_ENGINE: ComputerUseEngine = "open_computer_use";

export interface CuaDriverInstallStatus {
  installed: boolean;
  supported: boolean;
  version: string;
  installedVersion?: string;
  binaryPath?: string;
  source?: "env" | "installed" | "local_install" | "path";
  downloadSizeMb?: number;
  releaseUrl?: string;
  reason?: string;
}

export interface CuaDriverDownloadProgress {
  phase: "downloading" | "verifying" | "extracting" | "ready" | "error";
  receivedBytes: number;
  totalBytes?: number;
  percent?: number;
  message?: string;
}

export function isComputerUseEngine(value: unknown): value is ComputerUseEngine {
  return typeof value === "string" && (COMPUTER_USE_ENGINES as readonly string[]).includes(value);
}

/** Upstream open-computer-use MCP tools (9). */
export const OPEN_COMPUTER_USE_TOOLS = [
  "list_apps",
  "get_app_state",
  "click",
  "perform_secondary_action",
  "scroll",
  "drag",
  "type_text",
  "press_key",
  "set_value",
] as const;

/** Read-only / observation tools in open-computer-use. */
export const OPEN_COMPUTER_USE_READ_TOOLS = ["list_apps", "get_app_state"] as const;

/** Mutating desktop actions in open-computer-use. */
export const OPEN_COMPUTER_USE_ACTION_TOOLS = [
  "click",
  "perform_secondary_action",
  "scroll",
  "drag",
  "type_text",
  "press_key",
  "set_value",
] as const;

/** Read-only / observation tools exposed from cua-driver. */
export const CUA_COMPUTER_USE_READ_TOOLS = [
  "list_apps",
  "list_windows",
  "get_window_state",
  "get_desktop_state",
  "get_screen_size",
  "get_cursor_position",
  "zoom",
  "verify_state",
  "check_permissions",
  "health_report",
  "get_guide",
  "parse_visual_regions",
  "list_sessions",
  "get_session",
  "get_agent_cursor_state",
] as const;

/**
 * Mutating or privacy-sensitive desktop actions exposed from cua-driver.
 * Browser tools (handled by mori_agent_browser), deprecated tools, and
 * self-update/config/extension tools are intentionally excluded.
 */
export const CUA_COMPUTER_USE_ACTION_TOOLS = [
  "click",
  "double_click",
  "right_click",
  "drag",
  "scroll",
  "move_cursor",
  "type_text",
  "press_key",
  "hotkey",
  "set_value",
  "invoke_menu",
  "launch_app",
  "kill_app",
  "bring_to_front",
  "set_window_frame",
  "agent_display",
  "clipboard_read",
  "clipboard_write",
  "run_steps",
  "run_script",
  "start_session",
  "end_session",
  "set_agent_cursor_enabled",
  "set_agent_cursor_motion",
  "set_agent_cursor_theme",
  "set_agent_cursor_badge",
] as const;

export const CUA_COMPUTER_USE_TOOLS = [
  ...CUA_COMPUTER_USE_READ_TOOLS,
  ...CUA_COMPUTER_USE_ACTION_TOOLS,
] as const;

/** Backwards-compatible alias for open-computer-use tools. */
export const ECO_COMPUTER_USE_TOOLS = OPEN_COMPUTER_USE_TOOLS;

export type EcoComputerUseToolName =
  | (typeof OPEN_COMPUTER_USE_TOOLS)[number]
  | (typeof CUA_COMPUTER_USE_TOOLS)[number];

/** Read-only / observation tools across supported engines — never require action approval. */
export const ECO_COMPUTER_USE_READ_TOOLS = [
  ...new Set<string>([...OPEN_COMPUTER_USE_READ_TOOLS, ...CUA_COMPUTER_USE_READ_TOOLS]),
] as readonly string[];

/** Mutating or privacy-sensitive desktop actions across supported engines — gated by actionApprovalMode. */
export const ECO_COMPUTER_USE_ACTION_TOOLS = [
  ...new Set<string>([...OPEN_COMPUTER_USE_ACTION_TOOLS, ...CUA_COMPUTER_USE_ACTION_TOOLS]),
] as readonly string[];

export function computerUseToolsForEngine(engine: ComputerUseEngine): readonly string[] {
  return engine === "cua" ? CUA_COMPUTER_USE_TOOLS : OPEN_COMPUTER_USE_TOOLS;
}

export function isComputerUseReadToolLeaf(leafName: string): boolean {
  const leaf = leafName.trim().toLowerCase();
  return Boolean(leaf) && ECO_COMPUTER_USE_READ_TOOLS.includes(leaf);
}

/** Whether Agent may run mutating Computer Use tools without a human confirmation. */
export type ComputerUseActionApprovalMode = "always_allow" | "always_ask";

export const COMPUTER_USE_ACTION_APPROVAL_MODES = ["always_allow", "always_ask"] as const;

export function isComputerUseActionApprovalMode(
  value: unknown,
): value is ComputerUseActionApprovalMode {
  return (
    typeof value === "string" &&
    (COMPUTER_USE_ACTION_APPROVAL_MODES as readonly string[]).includes(value)
  );
}

export interface ComputerUseSettingsSnapshot {
  /**
   * When true, `mori_computer_use` may appear in Composer integrations.
   * Does not inject into sessions; each thread enables via integrationsEnabled.computerUse.
   */
  agentIntegrationEnabled: boolean;
  /**
   * Which local Computer Use backend to run.
   * Defaults to `open_computer_use` (bundled); `cua` downloads cua-driver on demand from GitHub Releases.
   */
  engine: ComputerUseEngine;
  /**
   * When Agent calls mutating tools (click / type_text / …).
   * always_allow auto-approves; always_ask shows the same approval card as tools.
   */
  actionApprovalMode: ComputerUseActionApprovalMode;
}

export function defaultComputerUseSettings(): ComputerUseSettingsSnapshot {
  return {
    agentIntegrationEnabled: false,
    engine: DEFAULT_COMPUTER_USE_ENGINE,
    actionApprovalMode: "always_ask",
  };
}

export function normalizeComputerUseSettingsSnapshot(value: unknown): ComputerUseSettingsSnapshot {
  if (!value || typeof value !== "object") {
    return defaultComputerUseSettings();
  }
  const record = value as Record<string, unknown>;
  return {
    agentIntegrationEnabled: record.agentIntegrationEnabled === true,
    engine: isComputerUseEngine(record.engine) ? record.engine : DEFAULT_COMPUTER_USE_ENGINE,
    actionApprovalMode: isComputerUseActionApprovalMode(record.actionApprovalMode)
      ? record.actionApprovalMode
      : "always_ask",
  };
}

export function isComputerUseSettingsSnapshot(value: unknown): value is ComputerUseSettingsSnapshot {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.agentIntegrationEnabled !== "boolean") {
    return false;
  }
  if (record.engine !== undefined && !isComputerUseEngine(record.engine)) {
    return false;
  }
  if (
    record.actionApprovalMode !== undefined &&
    !isComputerUseActionApprovalMode(record.actionApprovalMode)
  ) {
    return false;
  }
  return true;
}

export function shouldAutoApproveEcoComputerUseTools(mode: ComputerUseActionApprovalMode): boolean {
  return mode === "always_allow";
}

export function isEcoComputerUseRuntimeServerName(name: string): boolean {
  const n = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-");
  return n === ECO_COMPUTER_USE_MCP_SERVER;
}

export function extractComputerUseToolLeafName(toolName: string): string {
  const name = toolName.trim().toLowerCase();
  if (!name) {
    return "";
  }
  if (name.includes("__")) {
    const parts = name.split("__");
    return (parts[parts.length - 1] ?? "").trim();
  }
  if (name.includes(":")) {
    const parts = name.split(":");
    return (parts[parts.length - 1] ?? "").trim();
  }
  const serverPrefix = `${ECO_COMPUTER_USE_MCP_SERVER}-`;
  if (name.startsWith(serverPrefix)) {
    return name.slice(serverPrefix.length).trim();
  }
  return name;
}

/**
 * Broad match for any Computer Use tool name (eco server / upstream CLI naming).
 */
export function isEcoComputerUseToolName(toolName: string | undefined): boolean {
  const name = toolName?.trim().toLowerCase() ?? "";
  if (!name) return false;
  return (
    name.includes("mori_computer_use") ||
    name.includes("eco-computer-use") ||
    name.includes("open_computer_use") ||
    name.includes("open-computer-use") ||
    name.includes("cua_driver") ||
    name.includes("cua-driver") ||
    name.includes("mcp__mori_computer_use") ||
    name.includes("mcp__eco-computer-use")
  );
}

/**
 * Mutating or privacy-sensitive Computer Use tools gated by actionApprovalMode.
 * Fail-closed: any mori_computer_use tool not in ECO_COMPUTER_USE_READ_TOOLS requires approval.
 */
export function requiresComputerUseActionApproval(toolName: string): boolean {
  const name = toolName.trim().toLowerCase();
  if (!name || !name.includes(ECO_COMPUTER_USE_MCP_SERVER)) {
    return false;
  }
  const leaf = extractComputerUseToolLeafName(name);
  if (!leaf) {
    return true;
  }
  return !isComputerUseReadToolLeaf(leaf);
}

/**
 * Short system append when this thread enabled mori_computer_use MCP.
 * Desktop automation is OS-global — not isolated per conversation.
 */
export function buildEcoComputerUsePromptAppend(
  imageMode: ImageInputMode = "mori",
  engine: ComputerUseEngine = DEFAULT_COMPUTER_USE_ENGINE,
): string {
  const guidance =
    engine === "cua"
      ? "Inspect target windows via list_windows/list_apps and get_window_state before acting. Prefer background delivery and element_token targets to avoid stealing focus or moving the user's cursor; refresh window state after navigation or failed actions, and use foreground or coordinates only when needed."
      : "Act on current accessibility state; refresh it after navigation or failed actions. Prefer element indices, using coordinates only when no accessibility element matches.";
  return [
    "Built-in Computer Use (Mori): inspect and operate local applications and desktop interfaces through accessibility APIs.",
    buildEcoMcpHubToolUsage({ server: ECO_COMPUTER_USE_MCP_SERVER }),
    "Desktop state is shared across conversations; actions affect the same OS UI. Action approvals follow the current Mori settings.",
    guidance,
    imageMode === "inline"
      ? "Screenshots are included as image content in the tool result."
      : imageMode === "codex"
        ? "Screenshots are returned as local file paths. Inspect them with Codex's native view_image."
        : "Screenshots are always returned as local file paths, never inline images. To analyze a screenshot, call mori_image_view:view_image with its path and a specific prompt.",
  ].join("\n");
}

export const ECO_COMPUTER_USE_PROMPT_APPEND = buildEcoComputerUsePromptAppend();
