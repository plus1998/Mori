import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  acpSubagentAgentId,
  isAcpSubagentAgentId,
  mapAcpCursorTask,
  mapAcpCursorUpdateTodos,
  mapAcpObservedSubagentEvent,
  mapAcpSessionUpdate,
  parseAcpSubagentForwardedToolCallId,
} from "../src/acp-event-map.js";

const CTX = {
  threadId: "thr_1",
  agentId: "agent_cursor",
  sessionRunId: "run_1",
};

test("isAcpSubagentAgentId matches minted Cursor ACP nested agent ids", () => {
  expect(isAcpSubagentAgentId(acpSubagentAgentId("call_1"))).toBe(true);
  expect(isAcpSubagentAgentId("acp-sub:call_1")).toBe(true);
  expect(isAcpSubagentAgentId("coder_1")).toBe(false);
  expect(isAcpSubagentAgentId("")).toBe(false);
  expect(isAcpSubagentAgentId(undefined)).toBe(false);
});

/** Shapes locked from Cursor `agent acp` (2026.08.11-e8db854) sessionUpdate emitters. */
const FIXTURE_DIR = join(import.meta.dir, "fixtures");

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8"));
}

test("maps agent_message_chunk fixture to message.delta eco_stream", () => {
  const params = loadFixture("acp-session-update-agent-message.json");
  const events = mapAcpSessionUpdate(params, CTX);
  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("message.delta");
  expect(events[0]?.threadId).toBe(CTX.threadId);
  expect(events[0]?.agentId).toBe(CTX.agentId);
  expect(events[0]?.payload).toMatchObject({
    type: "eco_stream",
    text: "Hello from ACP",
    raw: params,
  });
});

test("maps tool_call pending fixture to Eco tool_use Read", () => {
  const params = loadFixture("acp-session-update-tool-call.json");
  const events = mapAcpSessionUpdate(params, CTX);
  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("tool.started");
  expect(events[0]?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Read",
    tool_use_id: "call_abc",
    input: { path: "/tmp/demo.txt" },
    raw: params,
  });
});

test("maps AGY MCP Hub tool calls to the runtime names used by Feed", () => {
  const tools = new Map();
  const ctx = { ...CTX, tools };
  for (const [leaf, input] of [
    ["search_tools", { query: "mori_agent_browser" }],
    ["call_tool", { name: "mori_agent_browser:snapshot", arguments: { tabId: "tab1" } }],
  ] as const) {
    const base = { sessionId: "session", update: { toolCallId: leaf } };
    const [start] = mapAcpSessionUpdate({
      ...base,
      update: { ...base.update, sessionUpdate: "tool_call", kind: "other", title: `Run mcp_mori_mcp_${leaf}`, rawInput: input },
    }, ctx);
    const [finish] = mapAcpSessionUpdate({
      ...base,
      update: { ...base.update, sessionUpdate: "tool_call_update", status: "completed" },
    }, ctx);
    expect(start?.payload).toMatchObject({ tool_name: `mcp__mori_mcp__${leaf}`, input });
    expect(finish?.payload).toMatchObject({ tool_name: `mcp__mori_mcp__${leaf}`, input });
  }
});

test("maps execute tool_call title (shell preview) to Bash, not the command text", () => {
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "call_sh",
      title: "`ls -la`",
      kind: "execute",
      status: "pending",
      rawInput: { command: "ls -la" },
    },
  };
  const [event] = mapAcpSessionUpdate(params, CTX);
  expect(event?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Bash",
    tool_use_id: "call_sh",
    input: { command: "ls -la" },
  });
});

test("maps ACP kind other/fetch titles to Eco tool_name (MCP-shaped calls)", () => {
  const other = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_mcp",
        title: "mcp__github__list_issues",
        kind: "other",
        status: "pending",
        rawInput: { owner: "acme" },
      },
    },
    CTX,
  )[0];
  expect(other?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "mcp__github__list_issues",
    input: { owner: "acme" },
  });

  const fetchTool = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_fetch",
        title: "WebFetch",
        kind: "fetch",
        status: "pending",
        rawInput: { url: "https://example.com" },
      },
    },
    CTX,
  )[0];
  expect(fetchTool?.payload).toMatchObject({ type: "tool_use", tool_name: "WebFetch" });
});

test("maps search grep/Find titles to Grep and Glob", () => {
  const grep = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_grep",
        title: "grep",
        kind: "search",
        status: "pending",
        rawInput: {},
      },
    },
    CTX,
  )[0];
  expect(grep?.payload).toMatchObject({ type: "tool_use", tool_name: "Grep" });

  const find = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_find",
        title: "Find",
        kind: "search",
        status: "pending",
        rawInput: {},
      },
    },
    CTX,
  )[0];
  expect(find?.payload).toMatchObject({ type: "tool_use", tool_name: "Glob" });
});

test("maps Read File locations into file_path when rawInput is empty", () => {
  const [event] = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_read",
        title: "Read File",
        kind: "read",
        status: "pending",
        rawInput: {},
        locations: [{ path: "/tmp/demo.txt" }],
      },
    },
    CTX,
  );
  expect(event?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Read",
    input: { file_path: "/tmp/demo.txt", path: "/tmp/demo.txt" },
  });
});

test("maps edit tool_call ACP diff content into Edit input for file-change UI", () => {
  const [event] = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_edit",
        title: "Editing file",
        kind: "edit",
        status: "pending",
        rawInput: {},
        content: [
          {
            type: "diff",
            path: "/repo/src/app.ts",
            oldText: "const a = 1;",
            newText: "const a = 2;",
          },
        ],
      },
    },
    CTX,
  );
  expect(event?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Edit",
    tool_use_id: "call_edit",
    input: {
      path: "/repo/src/app.ts",
      file_path: "/repo/src/app.ts",
      oldText: "const a = 1;",
      newText: "const a = 2;",
    },
  });
});

test("tool_call_update completed merges late ACP diff content into Edit input", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx = { ...CTX, tools };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_edit_late",
        title: "Editing file",
        kind: "edit",
        status: "pending",
        rawInput: {},
        locations: [{ path: "/repo/src/late.ts" }],
      },
    },
    ctx,
  );
  const [completed] = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_edit_late",
        status: "completed",
        content: [
          {
            type: "content",
            content: {
              type: "diff",
              path: "/repo/src/late.ts",
              oldText: null,
              newText: "export const ready = true;\n",
            },
          },
        ],
      },
    },
    ctx,
  );
  expect(completed?.type).toBe("tool.completed");
  expect(completed?.payload).toMatchObject({
    type: "tool_result",
    tool_name: "Edit",
    input: {
      path: "/repo/src/late.ts",
      file_path: "/repo/src/late.ts",
      oldText: "",
      newText: "export const ready = true;\n",
    },
  });
});

test("skips in_progress tool_call_update; completed uses cached Eco tool_name", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx = { ...CTX, tools };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_fixture_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_abc",
        title: "Read File",
        kind: "read",
        status: "pending",
        rawInput: { path: "/tmp/demo.txt" },
      },
    },
    ctx,
  );
  expect(
    mapAcpSessionUpdate(
      {
        sessionId: "sess_fixture_1",
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "call_abc",
          status: "in_progress",
        },
      },
      ctx,
    ),
  ).toEqual([]);

  const params = {
    sessionId: "sess_fixture_1",
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "call_abc",
      status: "completed",
      rawOutput: { ok: true },
    },
  };
  const events = mapAcpSessionUpdate(params, ctx);
  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("tool.completed");
  expect(events[0]?.payload).toMatchObject({
    type: "tool_result",
    tool_name: "Read",
    tool_use_id: "call_abc",
    input: { path: "/tmp/demo.txt" },
    content: { ok: true },
    raw: params,
  });
});

test("maps agent_thought_chunk to message.delta thinking", () => {
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "reasoning…" },
    },
  };
  const [event] = mapAcpSessionUpdate(params, CTX);
  expect(event?.type).toBe("message.delta");
  expect(event?.payload).toMatchObject({
    type: "eco_stream",
    blockKind: "thinking",
    text: "reasoning…",
    raw: params,
  });
  expect(event?.payload).not.toHaveProperty("messageId");
});

test("forwards ACP messageId on thought and message chunks", () => {
  const thought = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_thought_chunk",
        messageId: "msg_thought_1",
        content: { type: "text", text: "Thinking " },
      },
    },
    CTX,
  );
  expect(thought[0]?.payload).toMatchObject({
    type: "eco_stream",
    blockKind: "thinking",
    text: "Thinking ",
    messageId: "msg_thought_1",
  });

  const message = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "msg_agent_1",
        content: { type: "text", text: "Answer" },
      },
    },
    CTX,
  );
  expect(message[0]?.payload).toMatchObject({
    type: "eco_stream",
    text: "Answer",
    messageId: "msg_agent_1",
  });
});

test("maps prompt stopReason to run.terminal (Cursor emits on session/prompt result, not session/update)", () => {
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, CTX)[0]?.payload).toEqual({
    status: "completed",
  });
  expect(mapAcpSessionUpdate({ stopReason: "cancelled" }, CTX)[0]?.type).toBe("run.terminal");
  expect(mapAcpSessionUpdate({ stopReason: "cancelled" }, CTX)[0]?.payload).toEqual({
    status: "cancelled",
    reason: "cancelled",
  });
  expect(mapAcpSessionUpdate({ stopReason: "refusal", error: "nope" }, CTX)[0]?.payload).toEqual({
    status: "failed",
    error: "nope",
    unstarted: true,
  });
});

test("end_turn with only RetriableError agent text becomes run.terminal failed", () => {
  const ctx = {
    ...CTX,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Error: RetriableError: [resource_exhausted] Error" },
      },
    },
    ctx,
  );
  const terminal = mapAcpSessionUpdate({ stopReason: "end_turn" }, ctx)[0];
  expect(terminal?.type).toBe("run.terminal");
  expect(terminal?.payload).toEqual({
    status: "failed",
    error: "Error: RetriableError: [resource_exhausted] Error",
    unstarted: true,
  });
  expect(ctx.agentMessageText.value).toBe("");
});

test("end_turn trailing exhaustion after real body is a started failure", () => {
  const ctx = {
    ...CTX,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "I'll inspect the login page.\n\n" },
      },
    },
    ctx,
  );
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Error: T: [resource_exhausted] Error" },
      },
    },
    ctx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, ctx)[0]?.payload).toEqual({
    status: "failed",
    error: "Error: T: [resource_exhausted] Error",
  });
});

test("end_turn RetriableError after thinking is a started failure", () => {
  const ctx = {
    ...CTX,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Need to read the file first." },
      },
    },
    ctx,
  );
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Error: RetriableError: [resource_exhausted] Error" },
      },
    },
    ctx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, ctx)[0]?.payload).toEqual({
    status: "failed",
    error: "Error: RetriableError: [resource_exhausted] Error",
  });
});

test("end_turn RetriableError after a tool call is a started failure", () => {
  const ctx = {
    ...CTX,
    tools: new Map(),
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_1",
        title: "Read src/a.ts",
      },
    },
    ctx,
  );
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Error: RetriableError: [resource_exhausted] Error" },
      },
    },
    ctx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, ctx)[0]?.payload).toEqual({
    status: "failed",
    error: "Error: RetriableError: [resource_exhausted] Error",
  });
});

test("Antigravity end_turn with ⚠ upstream error after tools/thinking becomes started run.terminal failed", () => {
  const ctx = {
    ...CTX,
    acpAgentId: "antigravity" as const,
    tools: new Map(),
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_1",
        kind: "other",
        title: "Run mcp_mori_mcp_call_tool",
        rawInput: { name: "mongo:aggregate" },
      },
    },
    ctx,
  );
  mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Discrepancy in query results..." },
      },
    },
    ctx,
  );
  mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: "⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
        },
      },
    },
    ctx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, ctx)[0]?.payload).toEqual({
    status: "failed",
    error: "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
  });
  expect(ctx.agentMessageText.value).toBe("");
});

test("Antigravity end_turn with zero-output ⚠ error is unstarted; ordinary ⚠ prose stays completed", () => {
  const unstartedCtx = {
    ...CTX,
    acpAgentId: "antigravity" as const,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: "⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
        },
      },
    },
    unstartedCtx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, unstartedCtx)[0]?.payload).toEqual({
    status: "failed",
    error: "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
    unstarted: true,
  });

  const proseCtx = {
    ...CTX,
    acpAgentId: "antigravity" as const,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "⚠ 注意：不要直接修改生产库数据。" },
      },
    },
    proseCtx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, proseCtx)[0]?.payload).toEqual({
    status: "completed",
  });

  const cursorCtx = {
    ...CTX,
    acpAgentId: "cursor" as const,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_cur",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: "⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
        },
      },
    },
    cursorCtx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, cursorCtx)[0]?.payload).toEqual({
    status: "completed",
  });
});

test.each([
  'agent executor error: generating and executing: request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse": Bad Gateway',
  "There was a network issue connecting to the server, please try again.",
])("Antigravity reports %s as failed even when ACP returns end_turn", (error) => {
  const ctx = {
    ...CTX,
    acpAgentId: "antigravity" as const,
    agentMessageText: { value: "" },
    turnProgress: { tools: false, thoughts: false },
  };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `⚠ ${error}` },
      },
    },
    ctx,
  );
  expect(mapAcpSessionUpdate({ stopReason: "end_turn" }, ctx)[0]).toMatchObject({
    type: "run.terminal",
    payload: { status: "failed", error, unstarted: true },
  });
});

test("user_message_chunk is ignored because Eco already recorded the user prompt", () => {
  const events = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "What's the capital of France?" },
      },
    },
    CTX,
  );
  expect(events).toEqual([]);
});

test("available_commands_update maps normalized commands to available_commands.updated without polluting the feed", async () => {
  const { formatAgentEventLine } = await import("../src/runtime-activity-display");
  const events = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "available_commands_update",
        availableCommands: [
          { name: "/usage", description: "Show current usage" },
          { name: "compact", description: "Compact context", input: { hint: "optional focus" } },
          { name: "USAGE", description: "Duplicate ignored" },
          { name: "bad name with spaces" },
        ],
      },
    },
    CTX,
  );
  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("available_commands.updated");
  expect(events[0]?.payload).toEqual({
    commands: [
      { name: "usage", description: "Show current usage" },
      { name: "compact", description: "Compact context", inputHint: "optional focus" },
    ],
  });
  expect(formatAgentEventLine(events[0]!)).toBeNull();
});

test("maps session_info_update title to session.title", () => {
  const [event] = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "session_info_update",
        title: "  Investigate order export  ",
      },
    },
    CTX,
  );
  expect(event?.type).toBe("session.title");
  expect(event?.payload).toEqual({ title: "Investigate order export" });
});

test("session_info_update without a title is ignored", () => {
  expect(
    mapAcpSessionUpdate(
      {
        sessionId: "sess_1",
        update: { sessionUpdate: "session_info_update", title: null },
      },
      CTX,
    ),
  ).toEqual([]);
});

test("maps current_mode_update to structured terminal.output", () => {
  const [event] = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: { sessionUpdate: "current_mode_update", currentModeId: "plan" },
    },
    CTX,
  );
  expect(event?.type).toBe("terminal.output");
  expect(event?.payload).toMatchObject({
    source: "acp",
    liveType: "acp.current_mode_update",
    currentModeId: "plan",
  });
});

test("maps plan sessionUpdate to todo.updated", () => {
  const [event] = mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "plan",
        entries: [{ content: "Ship it", priority: "high", status: "pending" }],
      },
    },
    CTX,
  );
  expect(event?.type).toBe("todo.updated");
  expect(event?.payload).toMatchObject({
    source: "acp",
    liveType: "acp.plan",
    entries: [{ content: "Ship it", priority: "high", status: "pending" }],
  });
});

test("maps cursor/update_todos params to todo.updated with status", () => {
  const params = {
    toolCallId: "call_125",
    todos: [
      { id: "1", content: "Set up project structure", status: "completed" },
      { id: "2", content: "Add authentication", status: "in_progress" },
      { id: "3", content: "Write unit tests", status: "pending" },
    ],
    merge: true,
  };
  const [event] = mapAcpCursorUpdateTodos(params, CTX);
  expect(event?.type).toBe("todo.updated");
  expect(event?.payload).toMatchObject({
    source: "acp",
    liveType: "acp.update_todos",
    merge: true,
    toolCallId: "call_125",
    todos: [
      { id: "1", content: "Set up project structure", status: "completed" },
      { id: "2", content: "Add authentication", status: "in_progress" },
      { id: "3", content: "Write unit tests", status: "pending" },
    ],
  });
});

test("maps stream-json TODO_STATUS_* enums on cursor/update_todos", () => {
  const [event] = mapAcpCursorUpdateTodos(
    {
      toolCallId: "call_status",
      todos: [{ id: "1", content: "Todo #1", status: "TODO_STATUS_IN_PROGRESS" }],
      merge: false,
    },
    CTX,
  );
  expect(event?.payload).toMatchObject({
    liveType: "acp.update_todos",
    todos: [{ id: "1", content: "Todo #1", status: "in_progress" }],
    merge: false,
  });
});

test("unknown sessionUpdate becomes terminal.output tagged with the kind name", () => {
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "config_option_update",
      configOptions: [],
    },
  };
  const [event] = mapAcpSessionUpdate(params, CTX);
  expect(event?.type).toBe("terminal.output");
  expect(event?.payload).toEqual({
    source: "acp",
    liveType: "acp.unhandled_session_update.config_option_update",
    raw: params,
  });
});

test("non-object params become terminal.output with raw", () => {
  const [event] = mapAcpSessionUpdate("not-json-rpc", CTX);
  expect(event?.type).toBe("terminal.output");
  expect(event?.payload).toEqual({ source: "acp", raw: "not-json-rpc" });
});

test("maps Agent tool_call as a normal tool — Cards come from cursor/task, not title heuristics", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, tools };
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "call_agent_1",
      title: "Agent",
      kind: "other",
      status: "pending",
      rawInput: { prompt: "Investigate the login bug" },
    },
  };
  const events = mapAcpSessionUpdate(params, ctx);
  expect(events.map((e) => e.type)).toEqual(["tool.started"]);
  expect(events[0]?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Agent",
    tool_use_id: "call_agent_1",
  });
  expect(Boolean(ctx.openSubagents?.has("call_agent_1"))).toBe(false);
});

test("maps cursor/task to tool.started + agent.started for Cards", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx: Parameters<typeof mapAcpCursorTask>[1] = {
    ...CTX,
    tools,
    openSubagents: new Map(),
  };
  const events = mapAcpCursorTask(
    {
      toolCallId: "call_agent_1",
      description: "Explore codebase",
      prompt: "Find where authentication is handled",
      subagentType: "explore",
    },
    ctx,
  );
  expect(events.map((e) => e.type)).toEqual(["tool.started", "agent.started"]);
  expect(events[0]?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Agent",
    tool_use_id: "call_agent_1",
    subagent_type: "explore",
    prompt: "Find where authentication is handled",
  });
  expect(events[1]).toMatchObject({
    type: "agent.started",
    agentId: "acp-sub:call_agent_1",
    role: "explore",
    payload: {
      source: "acp",
      liveType: "acp.cursor_task",
      parentToolUseId: "call_agent_1",
      subagent_type: "explore",
      prompt: "Find where authentication is handled",
    },
  });
  expect(ctx.openSubagents?.get("call_agent_1")).toMatchObject({
    toolCallId: "call_agent_1",
    agentId: "acp-sub:call_agent_1",
    subagentType: "explore",
  });
});

test("cursor/task with durationMs closes the card immediately", () => {
  const ctx: Parameters<typeof mapAcpCursorTask>[1] = {
    ...CTX,
    tools: new Map(),
    openSubagents: new Map(),
  };
  const events = mapAcpCursorTask(
    {
      toolCallId: "call_done",
      description: "Done explore",
      prompt: "summarize",
      subagentType: "explore",
      durationMs: 1200,
      agentId: "sub_abc",
    },
    ctx,
  );
  expect(events.map((e) => e.type)).toEqual([
    "tool.started",
    "agent.started",
    "tool.completed",
    "agent.completed",
  ]);
  expect(events[1]?.agentId).toBe("acp-sub:sub_abc");
  expect(events[3]?.payload).toMatchObject({
    liveType: "acp.cursor_task",
    durationMs: 1200,
    parentToolUseId: "call_done",
  });
  expect(ctx.openSubagents?.has("call_done")).toBe(false);
});

test("cursor/task after tool_call does not duplicate tool.started", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const openSubagents = new Map<
    string,
    { toolCallId: string; agentId: string; subagentType: string; task: string }
  >();
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, tools, openSubagents };
  mapAcpSessionUpdate(
    {
      sessionId: "sess_1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_agent_1",
        title: "Task: Subagent task",
        kind: "other",
        status: "pending",
        rawInput: { prompt: "Investigate" },
      },
    },
    ctx,
  );
  const events = mapAcpCursorTask(
    {
      toolCallId: "call_agent_1",
      prompt: "Investigate",
      subagentType: "explore",
    },
    ctx,
  );
  expect(events.map((e) => e.type)).toEqual(["agent.started"]);
  expect(ctx.openSubagents?.has("call_agent_1")).toBe(true);
});

test("streams subagent in-progress output on the synthetic subagent agentId", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const openSubagents = new Map<
    string,
    { toolCallId: string; agentId: string; subagentType: string; task: string }
  >([
    [
      "call_agent_1",
      {
        toolCallId: "call_agent_1",
        agentId: "acp-sub:call_agent_1",
        subagentType: "Agent",
        task: "fix bug",
      },
    ],
  ]);
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, tools, openSubagents };
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "call_agent_1",
      status: "in_progress",
      content: { type: "text", text: "Reading login.ts…" },
    },
  };
  const [event] = mapAcpSessionUpdate(params, ctx);
  expect(event?.type).toBe("message.delta");
  expect(event?.agentId).toBe("acp-sub:call_agent_1");
  expect(event?.payload).toMatchObject({
    type: "eco_stream",
    blockKind: "subagent_output",
    text: "Reading login.ts…",
    liveType: "acp.subagent_output",
    parent_tool_use_id: "call_agent_1",
  });
});

test("subagent tool.completed closes open subagent and emits agent.completed with output", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>([
    ["call_agent_1", { tool_name: "Agent", input: { prompt: "fix bug" } }],
  ]);
  const openSubagents = new Map<
    string,
    { toolCallId: string; agentId: string; subagentType: string; task: string }
  >([
    [
      "call_agent_1",
      {
        toolCallId: "call_agent_1",
        agentId: "acp-sub:call_agent_1",
        subagentType: "Agent",
        task: "fix bug",
      },
    ],
  ]);
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, tools, openSubagents };
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "call_agent_1",
      status: "completed",
      content: { type: "text", text: "Fixed the login bug." },
    },
  };
  const events = mapAcpSessionUpdate(params, ctx);
  expect(events.map((e) => e.type)).toEqual(["tool.completed", "message.delta", "agent.completed"]);
  expect(events[0]?.payload).toMatchObject({
    type: "tool_result",
    tool_name: "Agent",
    tool_use_id: "call_agent_1",
    subagent_output: "Fixed the login bug.",
  });
  expect(events[1]).toMatchObject({
    type: "message.delta",
    agentId: "acp-sub:call_agent_1",
    payload: {
      text: "Fixed the login bug.",
      blockKind: "subagent_output",
      parent_tool_use_id: "call_agent_1",
    },
  });
  expect(events[2]).toMatchObject({
    type: "agent.completed",
    agentId: "acp-sub:call_agent_1",
    payload: { source: "acp", parentToolUseId: "call_agent_1" },
  });
  expect(ctx.openSubagents?.has("call_agent_1")).toBe(false);
});

test("in_progress update on a non-subagent tool is still ignored", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>([
    ["call_read_1", { tool_name: "Read", input: { path: "/tmp/x.txt" } }],
  ]);
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, tools };
  const params = {
    sessionId: "sess_1",
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "call_read_1",
      status: "in_progress",
      content: { type: "text", text: "partial" },
    },
  };
  expect(mapAcpSessionUpdate(params, ctx)).toEqual([]);
});

test("parseAcpSubagentForwardedToolCallId extracts child conversation UUID prefix", () => {
  expect(
    parseAcpSubagentForwardedToolCallId(
      "61a69a8a-069b-4aba-890f-ea9917262d53:call_6475510453276980935",
    ),
  ).toEqual({
    subagentConversationId: "61a69a8a-069b-4aba-890f-ea9917262d53",
    innerToolCallId: "call_6475510453276980935",
  });
  expect(parseAcpSubagentForwardedToolCallId("call_14527384701828835084")).toBeUndefined();
  expect(parseAcpSubagentForwardedToolCallId("not-a-uuid:call_1")).toBeUndefined();
  expect(parseAcpSubagentForwardedToolCallId(undefined)).toBeUndefined();
});

test("maps Antigravity agy acp subagent-forwarded run_command with CommandLine, toolSummary, and nested content", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, acpAgentId: "antigravity", tools };
  const toolCallId = "61a69a8a-069b-4aba-890f-ea9917262d53:call_6475510453276980935";

  const [started] = mapAcpSessionUpdate(
    {
      sessionId: "691af03d-522b-46be-9710-0b129fd6bd0e",
      update: {
        sessionUpdate: "tool_call",
        toolCallId,
        name: "run_command",
        status: "pending",
        kind: "execute",
        title: "echo subA_start && sleep 12 && echo subA_done",
        rawInput: {
          CommandLine: "echo subA_start && sleep 12 && echo subA_done",
          WaitMsBeforeAsync: 10000,
          toolSummary: "Run verification echo and sleep command",
        },
      },
    },
    ctx,
  );
  expect(started?.type).toBe("tool.started");
  expect(started?.payload).toMatchObject({
    type: "tool_use",
    tool_name: "Bash",
    tool_use_id: toolCallId,
    subagent_conversation_id: "61a69a8a-069b-4aba-890f-ea9917262d53",
    input: {
      command: "echo subA_start && sleep 12 && echo subA_done",
      description: "Run verification echo and sleep command",
    },
  });

  const [completed] = mapAcpSessionUpdate(
    {
      sessionId: "691af03d-522b-46be-9710-0b129fd6bd0e",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId,
        name: "run_command",
        status: "completed",
        kind: "execute",
        title: "echo subA_start && sleep 12 && echo subA_done",
        rawInput: {
          CommandLine: "echo subA_start && sleep 12 && echo subA_done",
          toolSummary: "Run verification echo and sleep command",
        },
        rawOutput: {
          output: "Command exited with code 0.\n\nCommand output:\nsubA_start\nsubA_done\n",
          exit_code: 0,
        },
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: "Command exited with code 0.\n\nCommand output:\nsubA_start\nsubA_done\n",
            },
          },
        ],
      },
    },
    ctx,
  );
  expect(completed?.type).toBe("tool.completed");
  expect(completed?.payload).toMatchObject({
    type: "tool_result",
    tool_name: "Bash",
    tool_use_id: toolCallId,
    subagent_conversation_id: "61a69a8a-069b-4aba-890f-ea9917262d53",
    output: "Command exited with code 0.\n\nCommand output:\nsubA_start\nsubA_done\n",
    exit_code: 0,
    input: {
      command: "echo subA_start && sleep 12 && echo subA_done",
      description: "Run verification echo and sleep command",
    },
  });
});

test("maps Antigravity agy acp read_file PascalCase Path/StartLine/EndLine and invoke_subagent without fake agent lifecycle", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, acpAgentId: "antigravity", tools };

  const [readStarted] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_read_agy",
        name: "read_file",
        status: "in_progress",
        kind: "read",
        title: "File package.json",
        locations: [{ path: "/repo/package.json" }],
        rawInput: { Path: "/repo/package.json", StartLine: 1, EndLine: 10 },
      },
    },
    ctx,
  );
  expect(readStarted?.payload).toMatchObject({
    tool_name: "Read",
    input: { file_path: "/repo/package.json", path: "/repo/package.json", offset: 1, limit: 10 },
  });

  const subagentStartEvents = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_sub_1",
        name: "invoke_subagent",
        status: "in_progress",
        kind: "other",
        title: "Run invoke_subagent",
        rawInput: {
          TypeName: "self",
          Role: "Subagent A Runner",
          Prompt: "Run echo subA_start && sleep 12 && echo subA_done",
        },
      },
    },
    ctx,
  );
  expect(subagentStartEvents.map((e) => e.type)).toEqual(["tool.started"]);
  expect(subagentStartEvents[0]?.payload).toMatchObject({
    tool_name: "Agent",
    tool_use_id: "call_sub_1",
    delegation_observation: "tool_activity_only",
    input: {
      subagent_type: "Subagent A Runner",
      agent_type: "self",
      prompt: "Run echo subA_start && sleep 12 && echo subA_done",
    },
  });

  for (const status of [undefined, "in_progress", "pending", "unknown"]) {
    expect(mapAcpSessionUpdate({
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call_update", toolCallId: "call_sub_1",
        ...(status ? { status } : {}),
        content: [{ type: "content", content: { type: "text", text: "partial activity" } }],
      },
    }, ctx)).toEqual([]);
  }

  const subagentEndEvents = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_sub_1",
        name: "invoke_subagent",
        status: "completed",
        kind: "other",
        title: "Run invoke_subagent",
        rawInput: {
          TypeName: "self",
          Role: "Subagent A Runner",
          Prompt: "Run echo subA_start && sleep 12 && echo subA_done",
        },
      },
    },
    ctx,
  );
  expect(subagentEndEvents.map((e) => e.type)).toEqual(["tool.completed"]);
  expect(subagentEndEvents[0]?.payload).toMatchObject({ delegation_observation: "tool_activity_only" });
  const cancelled = mapAcpSessionUpdate({
    sessionId: "sess_agy",
    update: { sessionUpdate: "tool_call_update", toolCallId: "call_sub_1", status: "cancelled" },
  }, ctx);
  expect(cancelled.map((event) => event.type)).toEqual(["tool.failed"]);
  expect(cancelled[0]?.payload).toMatchObject({
    delegation_observation: "tool_activity_only", non_execution_kind: "cancelled",
  });
});

test("maps cancelled ACP tool_call_update to tool.failed with non_execution_kind cancelled", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>([
    ["call_cancel_1", { tool_name: "Bash", input: { command: "sleep 30" } }],
  ]);
  const [failed] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_cancel_1",
        status: "cancelled",
      },
    },
    { ...CTX, tools },
  );
  expect(failed?.type).toBe("tool.failed");
  expect(failed?.payload).toMatchObject({
    type: "tool_result_error",
    tool_name: "Bash",
    tool_use_id: "call_cancel_1",
    non_execution_kind: "cancelled",
  });
});

test("maps successful Antigravity step updates to a conversation task snapshot", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, acpAgentId: "antigravity", tools };

  const [stepsEv] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_steps",
        name: "update_steps",
        kind: "other",
        title: "Run update_steps",
        rawInput: {
          steps: [
            { status: "done", title: "检查现状" },
            { status: "in_progress", title: "更新数据模型与日志集合" },
            { status: "pending", title: "补单测" },
          ],
        },
      },
    },
    ctx,
  );
  expect(stepsEv?.payload).toMatchObject({
    tool_name: "TodoWrite",
    input: {
      todos: [
        { content: "检查现状", status: "completed" },
        { content: "更新数据模型与日志集合", status: "in_progress" },
        { content: "补单测", status: "pending" },
      ],
    },
  });
  const completeSteps = (status: string) =>
    mapAcpSessionUpdate(
      {
        sessionId: "sess_agy",
        update: { sessionUpdate: "tool_call_update", toolCallId: "call_steps", status },
      },
      ctx,
    );
  expect(completeSteps("in_progress")).toEqual([]);
  expect(completeSteps("failed").map((event) => event.type)).toEqual(["tool.failed"]);
  expect(completeSteps("cancelled").map((event) => event.type)).toEqual(["tool.failed"]);
  const completedSteps = completeSteps("completed");
  expect(completedSteps.map((event) => event.type)).toEqual(["tool.completed", "todo.updated"]);
  expect(completedSteps[1]?.payload).toMatchObject({
    liveType: "acp.plan",
    entries: [
      { content: "检查现状", status: "completed" },
      { content: "更新数据模型与日志集合", status: "in_progress" },
      { content: "补单测", status: "pending" },
    ],
  });
});

test("limits Antigravity task snapshots to the parent conversation", () => {
  const completeSteps = (acpAgentId: "antigravity" | "cursor", toolCallId: string) =>
    mapAcpSessionUpdate(
      {
        sessionId: "sess_agy",
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId,
          name: "update_steps",
          status: "completed",
          rawInput: { steps: [] },
        },
      },
      { ...CTX, acpAgentId },
    );
  expect(completeSteps("antigravity", "call_steps")[1]?.payload).toMatchObject({
    liveType: "acp.plan",
    entries: [],
  });
  expect(
    completeSteps("antigravity", "c4f70715-c8a4-49f9-b9c6-6089da3fad9b:call_steps").map(
      (event) => event.type,
    ),
  ).toEqual(["tool.completed"]);
  expect(completeSteps("cursor", "call_steps").map((event) => event.type)).toEqual(["tool.completed"]);
});

test("maps Antigravity manage_task, schedule, ask_question, and send_message to structured Eco tools", () => {
  const tools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = { ...CTX, acpAgentId: "antigravity", tools };
  const [manageEv] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_manage",
        name: "manage_task",
        kind: "other",
        title: "Run manage_task",
        rawInput: { Action: "status", TaskId: "c4f70715-c8a4-49f9-b9c6-6089da3fad9b/task-185" },
      },
    },
    ctx,
  );
  expect(manageEv?.payload).toMatchObject({
    tool_name: "ManageTask",
    input: { action: "status", taskId: "c4f70715-c8a4-49f9-b9c6-6089da3fad9b/task-185" },
  });

  const [scheduleEv] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_sched",
        name: "schedule",
        kind: "other",
        title: "Run schedule",
        rawInput: { DurationSeconds: 120, Prompt: "已观察 2 分钟，请拉取运行日志" },
      },
    },
    ctx,
  );
  expect(scheduleEv?.payload).toMatchObject({
    tool_name: "Schedule",
    input: { durationSeconds: 120, prompt: "已观察 2 分钟，请拉取运行日志" },
  });

  const [askEv] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_ask",
        name: "ask_question",
        kind: "other",
        title: "Run ask_question",
        rawInput: { questions: [{ question: "需要部署到线上吗？", options: ["是", "否"] }] },
      },
    },
    ctx,
  );
  expect(askEv?.payload).toMatchObject({ tool_name: "AskUserQuestion" });

  const [sendEv] = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_msg",
        name: "send_message",
        kind: "other",
        title: "Run send_message",
        rawInput: { Recipient: "sub-1", Message: "请继续检查索引" },
      },
    },
    ctx,
  );
  expect(sendEv?.payload).toMatchObject({
    tool_name: "SendMessage",
    input: { to: "sub-1", message: "请继续检查索引" },
  });
});

test("maps Antigravity single-shot completed write_file plan artifact with RequestFeedback to plan.ready", () => {
  const ctx: Parameters<typeof mapAcpSessionUpdate>[1] = {
    ...CTX,
    acpAgentId: "antigravity",
    userPromptForPlan: "制定 CLI 实现计划",
    tools: new Map(),
  };
  const events = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_plan_1",
        name: "write_file",
        status: "completed",
        kind: "edit",
        locations: [{ path: "/tmp/brain/implementation_plan.md" }],
        rawInput: {
          Path: "/tmp/brain/implementation_plan.md",
          Content: "# 实现计划\n\n1. 创建入口\n2. 补测试",
          Overwrite: true,
          ArtifactMetadata: {
            UserFacing: true,
            RequestFeedback: true,
            Summary: "极简 CLI 实现计划",
          },
        },
      },
    },
    ctx,
  );
  expect(events.map((event) => event.type)).toEqual(["tool.started", "tool.completed", "plan.ready"]);
  expect(events[2]?.payload).toMatchObject({
    source: "antigravity",
    userPrompt: "制定 CLI 实现计划",
    analysis: "极简 CLI 实现计划",
    plan: "# 实现计划\n\n1. 创建入口\n2. 补测试",
    planFilePath: "/tmp/brain/implementation_plan.md",
    deferredExitPlanToolUseId: "call_plan_1",
  });

  // Artifacts with RequestFeedback=false or forwarded from subagents must not emit plan.ready.
  const noFeedback = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_walkthrough",
        name: "write_file",
        status: "completed",
        kind: "edit",
        rawInput: {
          Path: "/tmp/brain/walkthrough.md",
          Content: "# Walkthrough",
          ArtifactMetadata: { UserFacing: true, RequestFeedback: false, Summary: "done" },
        },
      },
    },
    ctx,
  );
  expect(noFeedback.map((event) => event.type)).toEqual(["tool.started", "tool.completed"]);

  const subagentPlan = mapAcpSessionUpdate(
    {
      sessionId: "sess_agy",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "c4f70715-c8a4-49f9-b9c6-6089da3fad9b:call_plan_sub",
        name: "write_file",
        status: "completed",
        rawInput: {
          Path: "/tmp/brain/sub_plan.md",
          Content: "# Subagent plan",
          ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "sub" },
        },
      },
    },
    ctx,
  );
  expect(subagentPlan.map((event) => event.type)).toEqual(["tool.completed"]);
});

test("standard ACP observation marks real failures and only completes a confirmed end turn", () => {
  const children = new Map();
  const child = {
    sessionId: "child", parentSessionId: "root", rootSessionId: "root",
    state: "running" as const, canCancel: false,
  };
  const map = (fields = {}) =>
    mapAcpObservedSubagentEvent({ kind: "subagent", child: { ...child, ...fields } }, CTX, children);
  expect(map().map(event => event.type)).toEqual(["tool.started", "agent.started"]);
  expect(map({ state: "idle" })).toEqual([]);
  const failure = map({ state: "idle", stopReason: "error" });
  expect(failure.map(event => event.type)).toEqual(["tool.failed", "agent.completed"]);
  expect(failure.at(-1)?.payload.failed).toBe(true);
  expect(map().map(event => event.type)).toEqual(["tool.started", "agent.started"]);
  expect(map({ state: "idle", stopReason: "end_turn" }).map(event => event.type)).toEqual([
    "tool.completed", "agent.completed",
  ]);
});
