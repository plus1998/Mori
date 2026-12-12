import { expect, test } from "bun:test";
import {
  buildSdkTodoUpdatedPayload,
  extractSdkRunFailure,
  formatSdkPayloadMessage,
  formatSdkStartupFailureReason,
  mapSdkMessageToEvents,
} from "../src/claude-agent-sdk";
import {
  buildSdkTodoUpdatedPayload as buildDisplayTask,
  formatSdkPayloadMessage as formatDisplaySummary,
} from "../src/runtime-activity-display";
import { createSdkStreamContext } from "../src/sdk-stream-events";

test("maps Claude Agent SDK 0.3.339 aborted assistant messages with aborted: true", () => {
  const events = mapSdkMessageToEvents(
    {
      type: "assistant",
      session_id: "sess-1",
      uuid: "msg-aborted",
      parent_tool_use_id: null,
      aborted: true,
      message: {
        id: "api-msg-1",
        content: [{ type: "text", text: "partial stream before disconnect" }],
      },
    },
    "thread-1",
    createSdkStreamContext(),
  );
  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("message.delta");
  expect(events[0]?.payload).toMatchObject({
    text: "partial stream before disconnect",
    aborted: true,
  });
});

test("preserves tool_progress description in event payloads and activity summaries", () => {
  const events = mapSdkMessageToEvents(
    {
      type: "tool_progress",
      session_id: "sess-1",
      uuid: "prog-1",
      tool_use_id: "toolu_1",
      tool_name: "Bash",
      parent_tool_use_id: null,
      elapsed_time_seconds: 4.5,
      description: "Running integration tests",
    },
    "thread-1",
    createSdkStreamContext(),
  );
  expect(events).toHaveLength(1);
  expect(events[0]?.payload).toMatchObject({
    tool_name: "Bash",
    description: "Running integration tests",
  });
  expect(formatSdkPayloadMessage(events[0]!.payload)).toBe("Tool: Bash · Running integration tests (4.5s)");
  expect(formatDisplaySummary(events[0]!.payload)).toBe("Tool: Bash · Running integration tests (4.5s)");
});

test("extracts task_notification duration_ms and unfinished_at_resume in runtime and display builders", () => {
  const message = {
    type: "system",
    subtype: "task_notification",
    task_id: "task-shell-1",
    status: "stopped",
    reason: "unfinished_at_resume",
    task_type: "local_agent",
    duration_ms: 12345,
    summary: "Closed on resume",
  };
  for (const build of [buildSdkTodoUpdatedPayload, buildDisplayTask]) {
    expect(build(message)).toMatchObject({
      sdkKind: "task_notification",
      task_id: "task-shell-1",
      status: "stopped",
      reason: "unfinished_at_resume",
      task_type: "local_agent",
      duration_ms: 12345,
    });
  }
});

test("formats Claude Agent SDK 0.3.334+ startup_failure_reason enums with actionable Chinese guidance", () => {
  expect(formatSdkStartupFailureReason("resume_target_not_found")).toContain("resume_target_not_found");
  expect(formatSdkStartupFailureReason("consumer_terms_review_in_terminal")).toContain("claude");
  expect(formatSdkStartupFailureReason("consumer_terms_accept_on_web")).toContain("网页端");
  expect(formatSdkStartupFailureReason("org_signin_ended")).toContain("重新登录");
  expect(
    extractSdkRunFailure({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      startup_failure_reason: "resume_target_not_found",
      errors: [],
    }),
  ).toContain("无法恢复指定的 Claude 会话");
});

test("formats Claude Agent SDK 0.3.346 five_hour_line_reached terminal_reason", () => {
  expect(
    extractSdkRunFailure({
      type: "result",
      subtype: "success",
      is_error: false,
      terminal_reason: "five_hour_line_reached",
    }),
  ).toContain("five_hour_line_reached");
});
