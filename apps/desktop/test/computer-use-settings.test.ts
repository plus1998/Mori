import { expect, test } from "bun:test";
import {
  buildEcoComputerUsePromptAppend,
  computerUseToolsForEngine,
  CUA_COMPUTER_USE_TOOLS,
  defaultComputerUseSettings,
  ECO_COMPUTER_USE_ALLOWED_TOOL,
  ECO_COMPUTER_USE_MCP_SERVER,
  ECO_COMPUTER_USE_TOOLS,
  isComputerUseSettingsSnapshot,
  isEcoComputerUseToolName,
  normalizeComputerUseSettingsSnapshot,
  requiresComputerUseActionApproval,
  shouldAutoApproveEcoComputerUseTools,
} from "../src/shared/computer-use";
import { openComputerUseNativeRelativePath } from "../src/main/open-computer-use-resolve";
import { INTEGRATION_IDS } from "../src/shared/integrations";

test("normalizeComputerUseSettingsSnapshot defaults integration off, open_computer_use engine, and action always ask", () => {
  expect(normalizeComputerUseSettingsSnapshot({})).toEqual({
    agentIntegrationEnabled: false,
    engine: "open_computer_use",
    actionApprovalMode: "always_ask",
  });
  expect(normalizeComputerUseSettingsSnapshot({ agentIntegrationEnabled: true })).toEqual({
    agentIntegrationEnabled: true,
    engine: "open_computer_use",
    actionApprovalMode: "always_ask",
  });
  expect(
    normalizeComputerUseSettingsSnapshot({
      agentIntegrationEnabled: true,
      engine: "cua",
      actionApprovalMode: "always_allow",
    }),
  ).toEqual({
    agentIntegrationEnabled: true,
    engine: "cua",
    actionApprovalMode: "always_allow",
  });
  expect(normalizeComputerUseSettingsSnapshot({ agentIntegrationEnabled: "yes", engine: "unknown" })).toEqual({
    agentIntegrationEnabled: false,
    engine: "open_computer_use",
    actionApprovalMode: "always_ask",
  });
});

test("isComputerUseSettingsSnapshot validates shape", () => {
  expect(isComputerUseSettingsSnapshot(defaultComputerUseSettings())).toBe(true);
  expect(isComputerUseSettingsSnapshot({ agentIntegrationEnabled: false })).toBe(true);
  expect(
    isComputerUseSettingsSnapshot({
      agentIntegrationEnabled: true,
      engine: "cua",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(true);
  expect(
    isComputerUseSettingsSnapshot({
      agentIntegrationEnabled: true,
      engine: "open_computer_use",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(true);
  expect(
    isComputerUseSettingsSnapshot({
      agentIntegrationEnabled: true,
      engine: "invalid",
    }),
  ).toBe(false);
  expect(
    isComputerUseSettingsSnapshot({
      agentIntegrationEnabled: true,
      actionApprovalMode: "invalid",
    }),
  ).toBe(false);
  expect(isComputerUseSettingsSnapshot({})).toBe(false);
  expect(isComputerUseSettingsSnapshot(null)).toBe(false);
});

test("requiresComputerUseActionApproval gates mutating and sensitive tools across engines fail-closed", () => {
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__click")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__type_text")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__double_click")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__hotkey")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__run_steps")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__run_script")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__clipboard_read")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__clipboard_write")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__future_unknown_tool")).toBe(true);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__list_apps")).toBe(false);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__list_windows")).toBe(false);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__get_app_state")).toBe(false);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__get_window_state")).toBe(false);
  expect(requiresComputerUseActionApproval("mcp__mori_computer_use__get_desktop_state")).toBe(false);
  expect(requiresComputerUseActionApproval("mcp__mori_agent_browser__agent_browser_click")).toBe(false);
  expect(requiresComputerUseActionApproval("click")).toBe(false);
  expect(requiresComputerUseActionApproval("Bash")).toBe(false);
});

test("isEcoComputerUseToolName matches eco server tools only", () => {
  expect(isEcoComputerUseToolName("mcp__mori_computer_use__click")).toBe(true);
  expect(isEcoComputerUseToolName("mori_computer_use")).toBe(true);
  expect(isEcoComputerUseToolName("mcp__eco-computer-use__click")).toBe(true);
  expect(isEcoComputerUseToolName("open-computer-use")).toBe(true);
  expect(isEcoComputerUseToolName("cua-driver")).toBe(true);
  expect(isEcoComputerUseToolName("mcp__mori_agent_browser__agent_browser_click")).toBe(false);
  expect(isEcoComputerUseToolName("click")).toBe(false);
  expect(isEcoComputerUseToolName(undefined)).toBe(false);
});

test("shouldAutoApproveEcoComputerUseTools follows actionApprovalMode", () => {
  expect(shouldAutoApproveEcoComputerUseTools("always_allow")).toBe(true);
  expect(shouldAutoApproveEcoComputerUseTools("always_ask")).toBe(false);
});

test("computerUseToolsForEngine returns engine-specific allowlists", () => {
  expect(ECO_COMPUTER_USE_TOOLS).toHaveLength(9);
  expect(computerUseToolsForEngine("open_computer_use")).toEqual(ECO_COMPUTER_USE_TOOLS);
  expect(computerUseToolsForEngine("cua")).toEqual(CUA_COMPUTER_USE_TOOLS);
  expect(CUA_COMPUTER_USE_TOOLS).toContain("list_windows");
  expect(CUA_COMPUTER_USE_TOOLS).toContain("get_window_state");
  expect(CUA_COMPUTER_USE_TOOLS).not.toContain("browser_navigate");
  expect(CUA_COMPUTER_USE_TOOLS).not.toContain("install_extension");
  expect(CUA_COMPUTER_USE_TOOLS).not.toContain("set_config");
  expect(ECO_COMPUTER_USE_MCP_SERVER).toBe("mori_computer_use");
  expect(ECO_COMPUTER_USE_ALLOWED_TOOL).toBe("mcp__mori_computer_use__*");
});

test("buildEcoComputerUsePromptAppend tailors guidance per engine", () => {
  const cuaAppend = buildEcoComputerUsePromptAppend("mori", "cua");
  expect(cuaAppend).toContain("mori_computer_use");
  expect(cuaAppend).toContain("shared across conversations");
  expect(cuaAppend).toContain("do not launch substitute MCP servers or CLIs");
  expect(cuaAppend).toContain("get_window_state");
  expect(cuaAppend).toContain("background delivery");

  const ocuAppend = buildEcoComputerUsePromptAppend("mori", "open_computer_use");
  expect(ocuAppend).toContain("Prefer element indices");
});

test("openComputerUseNativeRelativePath maps current platforms", () => {
  expect(openComputerUseNativeRelativePath("win32", "x64")?.at(-1)).toBe("open-computer-use.exe");
  expect(openComputerUseNativeRelativePath("linux", "x64")?.at(-1)).toBe("open-computer-use");
  expect(openComputerUseNativeRelativePath("darwin", "arm64")?.at(-1)).toBe("OpenComputerUse");
  expect(openComputerUseNativeRelativePath("freebsd" as NodeJS.Platform, "x64")).toBeUndefined();
});

test("INTEGRATION_IDS includes computerUse", () => {
  expect(INTEGRATION_IDS).toContain("computerUse");
});
