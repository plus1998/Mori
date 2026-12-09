import { expect, test } from "bun:test";
import type { AcpPermissionRequest } from "@eco/runtime";
import {
  createAcpPermissionHandler,
  mapAcpPermissionToBashApprovalRequest,
  mapBashResolutionToAcpPermission,
  shouldAutoAllowAcpEcoBrowserTool,
  shouldAutoAllowAcpEcoComputerUseTool,
} from "../src/main/acp-permission-bridge";
import type { BashApprovalRequest } from "../src/shared/ipc";

const EXECUTE_REQUEST: AcpPermissionRequest = {
  sessionId: "sess-1",
  toolCall: {
    toolCallId: "call_sh",
    kind: "execute",
    title: "ls -la",
    rawInput: { command: "ls -la" },
  },
  options: [
    { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
    { optionId: "allow-always", name: "Allow always", kind: "allow_always" },
    { optionId: "reject-once", name: "Reject", kind: "reject_once" },
  ],
};

const BROWSER_EVAL_REQUEST: AcpPermissionRequest = {
  toolCall: {
    toolCallId: "call_browser_eval",
    kind: "other",
    title: "mori_agent_browser-agent_browser_eval: agent_browser_eval",
    rawInput: { script: "1+1" },
  },
  options: [
    { optionId: "allow-once", kind: "allow_once" },
    { optionId: "reject-once", kind: "reject_once" },
  ],
};

const BROWSER_OPEN_REQUEST: AcpPermissionRequest = {
  toolCall: {
    toolCallId: "call_browser_open",
    kind: "other",
    title: "mori_agent_browser-agent_browser_open: agent_browser_open",
    rawInput: { url: "https://example.com" },
  },
  options: [
    { optionId: "allow-once", kind: "allow_once" },
    { optionId: "reject-once", kind: "reject_once" },
  ],
};

test("AGY Hub discovery and nested browser approval use separate policies", async () => {
  const reviewed: Array<{ toolName: string; input: unknown; toolUseId: string }> = [];
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "allow_all",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => { throw new Error("Expected the integration policy"); },
    registerPending: async () => { throw new Error("Expected the integration policy"); },
    rememberPrefix: () => {},
    emit: () => {},
    reviewMcpIntegration: async ({ toolName, input, toolUseId }) => {
      reviewed.push({ toolName, input, toolUseId });
      return { behavior: "deny", message: "Rejected by browser policy" };
    },
  });
  const run = (leaf: string, rawInput: Record<string, unknown>) => handler({
    ...BROWSER_OPEN_REQUEST,
    toolCall: { toolCallId: "agy-call", kind: "other", title: `Run mcp_mori_mcp_${leaf}`, rawInput },
  });
  expect(await run("search_tools", { query: "mori_agent_browser" })).toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(await run("call_tool", {
    name: "mori_agent_browser:agent_browser_open",
    arguments: { url: "https://example.com" },
  })).toEqual({ outcome: { outcome: "selected", optionId: "reject-once" } });
  expect(reviewed).toEqual([{
    toolName: "mcp__mori_agent_browser__agent_browser_open",
    input: { url: "https://example.com" },
    toolUseId: "agy-call",
  }]);
});

test("maps execute toolCall command into Eco bash approval request", () => {
  const mapped = mapAcpPermissionToBashApprovalRequest({
    threadId: "thr_1",
    request: EXECUTE_REQUEST,
    cwd: "/tmp/ws",
    agentId: "planner_1",
    reason: "needs confirmation",
  });
  expect(mapped.command).toBe("ls -la");
  expect(mapped.kind).toBe("command");
  expect(mapped.toolUseId).toBe("call_sh");
});

test("approved_remember_prefix selects allow_always when Cursor offers it", () => {
  expect(mapBashResolutionToAcpPermission(EXECUTE_REQUEST, { decision: "approved_remember_prefix" })).toEqual(
    { outcome: { outcome: "selected", optionId: "allow-always" } },
  );
  expect(mapBashResolutionToAcpPermission(EXECUTE_REQUEST, { decision: "approved" })).toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(mapBashResolutionToAcpPermission(EXECUTE_REQUEST, { decision: "denied" })).toEqual({
    outcome: { outcome: "selected", optionId: "reject-once" },
  });
});

test("Antigravity full access allows a tool once and does not choose unrelated options", async () => {
  const parked: BashApprovalRequest[] = [];
  const handler = createAcpPermissionHandler("thr_1", {
    agentName: "Antigravity",
    getBashReviewMode: () => "allow_all",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("should not evaluate when allow_all");
    },
    registerPending: async (_threadId, request) => {
      parked.push(request);
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });
  await expect(handler(EXECUTE_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  await expect(handler({ ...EXECUTE_REQUEST, options: [{ optionId: "custom-choice", name: "Custom choice" }] }))
    .resolves.toEqual({ outcome: { outcome: "cancelled" } });
  expect(parked).toEqual([]);
});

test("auto mode reviews script effects even when the preliminary shell policy allows", async () => {
  let reviewed = 0;
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "auto",
    getCwd: () => "/repo",
    getWorkspacePath: () => "/repo",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => ({
      action: "allow",
      reason: "Low preliminary score",
      userMessage: "Allowed",
    }),
    reviewApproval: async (_request, tool) => {
      reviewed += 1;
      expect(tool.toolInput).toEqual({ command: "python3 -c \"import shutil; shutil.rmtree('src')\"" });
      return { action: "deny", rationale: "Deletes uncommitted user work" };
    },
    registerPending: async (_threadId, request) => {
      expect(request.reviewRationale).toContain("Deletes uncommitted user work");
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });
  const result = await handler({
    ...EXECUTE_REQUEST,
    toolCall: {
      ...EXECUTE_REQUEST.toolCall,
      rawInput: { command: "python3 -c \"import shutil; shutil.rmtree('src')\"" },
    },
  });
  expect(result).toEqual({ outcome: { outcome: "selected", optionId: "allow-once" } });
  expect(reviewed).toBe(1);
});

test("always parks execute commands on Eco bash approval", async () => {
  const parked: BashApprovalRequest[] = [];
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "always",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => ({
      action: "ask",
      reason: "always mode",
      userMessage: "需要确认",
    }),
    registerPending: async (_threadId, request) => {
      parked.push(request);
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });
  await expect(handler(EXECUTE_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(parked).toHaveLength(1);
  expect(parked[0]?.command).toBe("ls -la");
});

function createAutoHandler(input: {
  parked: BashApprovalRequest[];
  reviewed: Array<{ toolName: string }>;
  reviewAction?: "allow" | "human_required" | "deny";
}) {
  return createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "auto",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => ({
      action: "ask",
      reason: "auto mode",
      userMessage: "需要确认",
    }),
    reviewApproval: async (_request, tool) => {
      input.reviewed.push({ toolName: tool.toolName });
      if (input.reviewAction === "human_required") {
        return {
          action: "human_required",
          rationale: "need a person",
          policyMatches: [],
        };
      }
      if (input.reviewAction === "deny") {
        return {
          action: "deny",
          rationale: "blocked",
          policyMatches: [],
        };
      }
      return {
        action: "allow",
        rationale: "safe",
        riskLevel: "low",
        policyMatches: [],
      };
    },
    registerPending: async (_threadId, request) => {
      input.parked.push(request);
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });
}

test("替我审批 uses Eco auxiliary review, not Cursor config", async () => {
  const parked: BashApprovalRequest[] = [];
  const reviewed: Array<{ toolName: string }> = [];
  const handler = createAutoHandler({ parked, reviewed });
  await expect(handler(EXECUTE_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toEqual([{ toolName: "Bash" }]);
  expect(parked).toEqual([]);
});

test("替我审批 reviews non-execute ACP tools instead of parking immediately", async () => {
  const parked: BashApprovalRequest[] = [];
  const reviewed: Array<{ toolName: string }> = [];
  const handler = createAutoHandler({ parked, reviewed });
  const edit: AcpPermissionRequest = {
    toolCall: {
      toolCallId: "call_edit",
      kind: "edit",
      title: "Write file",
      rawInput: { path: "/tmp/ws/a.ts" },
    },
    options: [
      { optionId: "allow-once", kind: "allow_once" },
      { optionId: "reject-once", kind: "reject_once" },
    ],
  };
  await expect(handler(edit)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toEqual([{ toolName: "Edit" }]);
  expect(parked).toEqual([]);
});

test("替我审批 parks after auxiliary review returns human_required", async () => {
  const parked: BashApprovalRequest[] = [];
  const reviewed: Array<{ toolName: string }> = [];
  const handler = createAutoHandler({ parked, reviewed, reviewAction: "human_required" });
  const search: AcpPermissionRequest = {
    toolCall: {
      toolCallId: "web_search_0",
      kind: "search",
      title: "Web search",
    },
    options: [
      { optionId: "allow-once", kind: "allow_once" },
      { optionId: "reject-once", kind: "reject_once" },
    ],
  };
  await expect(handler(search)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toEqual([{ toolName: "WebSearch" }]);
  expect(parked).toHaveLength(1);
  expect(parked[0]?.reviewRationale).toBe("need a person");
});

test("missing planner agentId rejects instead of inventing an id", async () => {
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "always",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => undefined,
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("should not evaluate without agentId");
    },
    registerPending: async () => {
      throw new Error("should not park without agentId");
    },
    rememberPrefix: () => {},
    emit: () => {},
  });
  await expect(handler(EXECUTE_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "reject-once" },
  });
});

test("switch_mode is auto-allowed; web search still parks in Eco always", async () => {
  const parked: BashApprovalRequest[] = [];
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "always",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("switch_mode/search should not use bash policy");
    },
    registerPending: async (_threadId, request) => {
      parked.push(request);
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  const switchMode: AcpPermissionRequest = {
    toolCall: { toolCallId: "call_switch", kind: "switch_mode", title: "Ready" },
    options: [
      { optionId: "agent", kind: "allow_always" },
      { optionId: "reject", kind: "reject_once" },
    ],
  };
  await expect(handler(switchMode)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "agent" },
  });
  expect(parked).toEqual([]);

  const search: AcpPermissionRequest = {
    toolCall: { toolCallId: "web_search_0", kind: "search", title: "Web search" },
    options: [
      { optionId: "allow-once", kind: "allow_once" },
      { optionId: "reject-once", kind: "reject_once" },
    ],
  };
  await expect(handler(search)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(parked).toHaveLength(1);
  expect(parked[0]?.kind).toBe("network");
});

test("shouldAutoAllowAcpEcoBrowserTool mirrors settings always_allow / always_ask", () => {
  expect(
    shouldAutoAllowAcpEcoBrowserTool({
      toolName: "mori_agent_browser-agent_browser_eval: agent_browser_eval",
      openApprovalMode: "always_allow",
    }),
  ).toBe(true);
  expect(
    shouldAutoAllowAcpEcoBrowserTool({
      toolName: "mori_agent_browser-agent_browser_open: agent_browser_open",
      openApprovalMode: "always_ask",
    }),
  ).toBe(false);
  expect(
    shouldAutoAllowAcpEcoBrowserTool({
      toolName: "mori_agent_browser-agent_browser_eval: agent_browser_eval",
      openApprovalMode: "always_ask",
    }),
  ).toBe(true);
  expect(
    shouldAutoAllowAcpEcoComputerUseTool({
      toolName: "mori_computer_use-click: click",
      actionApprovalMode: "always_allow",
    }),
  ).toBe(true);
  expect(
    shouldAutoAllowAcpEcoComputerUseTool({
      toolName: "mori_computer_use-list_windows: list_windows",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(true);
  expect(
    shouldAutoAllowAcpEcoComputerUseTool({
      toolName: "mori_computer_use-get_window_state: get_window_state",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(true);
  expect(
    shouldAutoAllowAcpEcoComputerUseTool({
      toolName: "mori_computer_use-hotkey: hotkey",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(false);
  expect(
    shouldAutoAllowAcpEcoComputerUseTool({
      toolName: "mori_computer_use-clipboard_read: clipboard_read",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(false);
  expect(
    shouldAutoAllowAcpEcoComputerUseTool({
      toolName: "mori_computer_use-run_steps: run_steps",
      actionApprovalMode: "always_ask",
    }),
  ).toBe(false);
});

test("browser always_allow skips auxiliary review under ACP auto mode", async () => {
  const parked: BashApprovalRequest[] = [];
  const reviewed: Array<{ toolName: string }> = [];
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "auto",
    getBrowserOpenApprovalMode: () => "always_allow",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("browser tools should not hit bash policy");
    },
    reviewApproval: async (_request, tool) => {
      reviewed.push({ toolName: tool.toolName });
      return {
        action: "human_required",
        rationale: "辅助模型审批失败或返回了无效 JSON，已按失败关闭策略转人工审批。",
        policyMatches: ["review_failed_closed"],
      };
    },
    registerPending: async (_threadId, request) => {
      parked.push(request);
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(handler(BROWSER_EVAL_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toEqual([]);
  expect(parked).toEqual([]);
});

test("browser always_ask still reviews open tools under ACP auto mode", async () => {
  const parked: BashApprovalRequest[] = [];
  const reviewed: Array<{ toolName: string }> = [];
  const handler = createAcpPermissionHandler("thr_1", {
    getBashReviewMode: () => "auto",
    getBrowserOpenApprovalMode: () => "always_ask",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("open tools should go to review, not bash policy");
    },
    reviewApproval: async (_request, tool) => {
      reviewed.push({ toolName: tool.toolName });
      return {
        action: "human_required",
        rationale: "need a person",
        policyMatches: [],
      };
    },
    registerPending: async (_threadId, request) => {
      parked.push(request);
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(handler(BROWSER_OPEN_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toHaveLength(1);
  expect(parked).toHaveLength(1);

  // Non-open tools remain auto-allowed even under always_ask.
  reviewed.length = 0;
  parked.length = 0;
  await expect(handler(BROWSER_EVAL_REQUEST)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toEqual([]);
  expect(parked).toEqual([]);
});

test("maps Antigravity subagent-forwarded run_command permission with CommandLine, toolSummary, and provenance", async () => {
  const agySubagentRequest: AcpPermissionRequest = {
    sessionId: "691af03d-522b-46be-9710-0b129fd6bd0e",
    toolCall: {
      toolCallId: "61a69a8a-069b-4aba-890f-ea9917262d53:call_6475510453276980935",
      name: "run_command",
      kind: "execute",
      title: "echo subA_start && sleep 12 && echo subA_done",
      rawInput: {
        CommandLine: "echo subA_start && sleep 12 && echo subA_done",
        toolSummary: "Run verification echo and sleep command",
      },
    },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  };

  const mapped = mapAcpPermissionToBashApprovalRequest({
    threadId: "thr_agy",
    request: agySubagentRequest,
    cwd: "/repo",
    agentId: "planner_1",
    reason: "needs confirmation",
  });
  expect(mapped.command).toBe("echo subA_start && sleep 12 && echo subA_done");
  expect(mapped.description).toBe("Run verification echo and sleep command");
  expect(mapped.agentType).toBe("subagent");
  expect(mapped.subagentConversationId).toBe("61a69a8a-069b-4aba-890f-ea9917262d53");

  let reviewedInput: Record<string, unknown> | undefined;
  const handler = createAcpPermissionHandler("thr_agy", {
    agentName: "Antigravity",
    getBashReviewMode: () => "auto",
    getCwd: () => "/repo",
    getWorkspacePath: () => "/repo",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => ({ action: "ask", reason: "auto", userMessage: "需要确认" }),
    reviewApproval: async (_req, tool) => {
      reviewedInput = tool.toolInput;
      return { action: "allow", rationale: "read-only echo", policyMatches: [] };
    },
    registerPending: async () => {
      throw new Error("should not park when reviewer allows");
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(handler(agySubagentRequest)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow" },
  });
  expect(reviewedInput?.command).toBe("echo subA_start && sleep 12 && echo subA_done");
});

test("Antigravity Plan mode honors allow_all without parking research commands or plan file writes", async () => {
  const parked: string[] = [];
  const writeReq: AcpPermissionRequest = {
    sessionId: "sess_agy_plan",
    toolCall: {
      toolCallId: "call_write_plan",
      name: "write_file",
      kind: "edit",
      title: "Write implementation_plan.md",
      rawInput: { Path: "/repo/implementation_plan.md", Content: "# Plan" },
    },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  };
  const execReq: AcpPermissionRequest = {
    sessionId: "sess_agy_plan",
    toolCall: {
      toolCallId: "call_exec",
      name: "run_command",
      kind: "execute",
      title: "grep -rn foo src/",
      rawInput: { CommandLine: "grep -rn foo src/" },
    },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  };

  const handler = createAcpPermissionHandler("thr_agy_plan", {
    agentName: "Antigravity",
    getBashReviewMode: () => "allow_all",
    getSessionMode: () => "plan",
    getCwd: () => "/repo",
    getWorkspacePath: () => "/repo",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("should not evaluate bash confirmation under allow_all");
    },
    registerPending: async (_threadId, req) => {
      parked.push(req.toolUseId);
      return { decision: "rejected" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(handler(writeReq)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow" },
  });
  await expect(handler(execReq)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow" },
  });
  expect(parked).toEqual([]);
});

test("Antigravity Plan mode honors auto auxiliary review and always remembered prefixes", async () => {
  const execReq: AcpPermissionRequest = {
    sessionId: "sess_agy_plan",
    toolCall: {
      toolCallId: "call_exec_grep",
      name: "run_command",
      kind: "execute",
      title: "grep -rn foo src/",
      rawInput: { CommandLine: "grep -rn foo src/" },
    },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  };

  let reviewed = 0;
  const autoHandler = createAcpPermissionHandler("thr_agy_plan_auto", {
    agentName: "Antigravity",
    getBashReviewMode: () => "auto",
    getSessionMode: () => "plan",
    getCwd: () => "/repo",
    getWorkspacePath: () => "/repo",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => ({ action: "ask", reason: "auto", userMessage: "需要确认" }),
    reviewApproval: async () => {
      reviewed += 1;
      return { action: "allow", rationale: "read-only grep", policyMatches: [] };
    },
    registerPending: async () => {
      throw new Error("should not park when auxiliary review allows");
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(autoHandler(execReq)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow" },
  });
  expect(reviewed).toBe(1);

  const alwaysHandler = createAcpPermissionHandler("thr_agy_plan_always", {
    agentName: "Antigravity",
    getBashReviewMode: () => "always",
    getSessionMode: () => "plan",
    getCwd: () => "/repo",
    getWorkspacePath: () => "/repo",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => ["grep -rn"],
    evaluateConfirmation: () => ({
      action: "allow",
      reason: "Previously approved for commands with this prefix in the current session.",
      userMessage: "bash.session.rememberedPrefix",
      matchedRule: "session_bash_prefix",
    }),
    registerPending: async () => {
      throw new Error("should not park when session prefix is already remembered");
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(alwaysHandler(execReq)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow" },
  });
});

test("image generation always_allow skips auxiliary review under ACP auto mode", async () => {
  const imageReq: AcpPermissionRequest = {
    sessionId: "sess_cursor_image",
    toolCall: {
      toolCallId: "call_create_image",
      name: "mori_image_generation-create_image",
      kind: "other",
      title: "mori_image_generation-create_image: create_image",
      rawInput: { prompt: "draw a cat" },
    },
    options: [
      { optionId: "allow-once", name: "Allow", kind: "allow_once" },
      { optionId: "reject-once", name: "Deny", kind: "reject_once" },
    ],
  };

  let reviewed = 0;
  let parked = 0;
  const allowHandler = createAcpPermissionHandler("thr_img_allow", {
    getBashReviewMode: () => "auto",
    getImageGenerationApprovalMode: () => "always_allow",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("image generation should not hit bash policy");
    },
    reviewApproval: async () => {
      reviewed += 1;
      return { action: "human_required", rationale: "need approval", policyMatches: [] };
    },
    registerPending: async () => {
      parked += 1;
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(allowHandler(imageReq)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toBe(0);
  expect(parked).toBe(0);

  const askHandler = createAcpPermissionHandler("thr_img_ask", {
    getBashReviewMode: () => "auto",
    getImageGenerationApprovalMode: () => "always_ask",
    getCwd: () => "/tmp/ws",
    getWorkspacePath: () => "/tmp/ws",
    getPlannerAgentId: () => "planner_1",
    getRememberPrefixes: () => [],
    evaluateConfirmation: () => {
      throw new Error("image generation should not hit bash policy");
    },
    reviewApproval: async () => {
      reviewed += 1;
      return { action: "human_required", rationale: "need approval", policyMatches: [] };
    },
    registerPending: async () => {
      parked += 1;
      return { decision: "approved" };
    },
    rememberPrefix: () => {},
    emit: () => {},
  });

  await expect(askHandler(imageReq)).resolves.toEqual({
    outcome: { outcome: "selected", optionId: "allow-once" },
  });
  expect(reviewed).toBe(1);
  expect(parked).toBe(1);
});
