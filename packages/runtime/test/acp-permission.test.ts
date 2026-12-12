import { expect, test } from "bun:test";
import {
  acpPermissionAutoReviewReason,
  acpPermissionCommandPreview,
  acpPermissionDescription,
  acpPermissionFilesystemPath,
  acpPermissionIsExecute,
  acpPermissionToolName,
  isAcpSwitchModePermission,
  parseAcpAutoReviewMeta,
  parseAcpPermissionRequest,
  resolveAcpPermissionAutoAllow,
  shouldHostAutoAllowAcpPermission,
} from "../src/acp-permission.js";

const ALLOW_REJECT_OPTIONS = [
  { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
  { optionId: "reject-once", name: "Reject", kind: "reject_once" },
];

test("Eco 完全访问 auto-allows host-side; 替我审批/always do not", () => {
  const execute = parseAcpPermissionRequest({
    toolCall: { toolCallId: "call_sh", kind: "execute", title: "ls" },
    options: ALLOW_REJECT_OPTIONS,
  })!;
  expect(shouldHostAutoAllowAcpPermission({ bashReviewMode: "allow_all", request: execute })).toBe(true);
  expect(shouldHostAutoAllowAcpPermission({ bashReviewMode: "auto", request: execute })).toBe(false);
  expect(shouldHostAutoAllowAcpPermission({ bashReviewMode: "always", request: execute })).toBe(false);
});

test("parseAcpPermissionRequest requires toolCallId and selectable options", () => {
  expect(parseAcpPermissionRequest({})).toBeUndefined();
  expect(
    parseAcpPermissionRequest({
      toolCall: { toolCallId: "call_1" },
      options: ALLOW_REJECT_OPTIONS,
    })?.toolCall.toolCallId,
  ).toBe("call_1");
});

test("acpPermissionIsExecute treats rawInput.command as shell even without kind", () => {
  expect(
    acpPermissionIsExecute({ toolCallId: "call_sh", kind: "execute", rawInput: { command: "ls" } }),
  ).toBe(true);
  expect(acpPermissionIsExecute({ toolCallId: "call_sh", rawInput: { command: "ls -la" } })).toBe(true);
  expect(acpPermissionIsExecute({ toolCallId: "call_edit", kind: "edit", rawInput: { path: "a.ts" } })).toBe(
    false,
  );
});

test("switch_mode permissions auto-allow even when Eco is always", () => {
  const request = parseAcpPermissionRequest({
    toolCall: { toolCallId: "call_switch", kind: "switch_mode", title: "Ready" },
    options: [
      { optionId: "agent", name: "Yes", kind: "allow_always" },
      { optionId: "reject", name: "No", kind: "reject_once" },
    ],
  })!;
  expect(isAcpSwitchModePermission(request)).toBe(true);
  expect(shouldHostAutoAllowAcpPermission({ bashReviewMode: "always", request })).toBe(true);
  expect(
    shouldHostAutoAllowAcpPermission({
      bashReviewMode: "always",
      request: parseAcpPermissionRequest({
        toolCall: { toolCallId: "call_sh", kind: "execute", title: "ls" },
        options: ALLOW_REJECT_OPTIONS,
      })!,
    }),
  ).toBe(false);
});

test("resolveAcpPermissionAutoAllow prefers allow_once", () => {
  expect(
    resolveAcpPermissionAutoAllow({
      toolCall: { toolCallId: "c1" },
      options: ALLOW_REJECT_OPTIONS,
    }),
  ).toEqual({ outcome: { outcome: "selected", optionId: "allow-once" } });
});

test("supports Antigravity agy acp PascalCase rawInput fields on permission requests", () => {
  const runCmd = {
    toolCallId: "61a69a8a-069b-4aba-890f-ea9917262d53:call_1",
    name: "run_command",
    kind: "execute",
    title: "echo subA",
    rawInput: {
      CommandLine: "echo subA_start && sleep 12 && echo subA_done",
      toolSummary: "Run verification echo and sleep command",
    },
  };
  expect(acpPermissionIsExecute(runCmd)).toBe(true);
  expect(acpPermissionToolName(runCmd)).toBe("Bash");
  expect(acpPermissionCommandPreview(runCmd)).toBe("echo subA_start && sleep 12 && echo subA_done");
  expect(acpPermissionDescription(runCmd)).toBe("Run verification echo and sleep command");

  const editFile = {
    toolCallId: "call_edit_agy",
    name: "edit_file",
    kind: "edit",
    rawInput: { Path: "/repo/src/demo.ts" },
  };
  expect(acpPermissionToolName(editFile)).toBe("Edit");
  expect(acpPermissionFilesystemPath(editFile)).toBe("/repo/src/demo.ts");
  expect(acpPermissionIsExecute(editFile)).toBe(false);
});

test("parseAcpPermissionRequest extracts Antigravity 1.5.25+ autoReview metadata", () => {
  const request = parseAcpPermissionRequest({
    sessionId: "sess-1",
    toolCall: { toolCallId: "call_rm", kind: "execute", rawInput: { command: "rm -rf build" } },
    options: ALLOW_REJECT_OPTIONS,
    _meta: {
      antigravity: {
        autoReview: {
          approved: false,
          trigger: "destructive_command",
          reason: "Command deletes files",
        },
      },
    },
  })!;
  expect(request.autoReview).toEqual({
    approved: false,
    trigger: "destructive_command",
    reason: "Command deletes files",
  });
  expect(acpPermissionAutoReviewReason(request)).toBe("destructive_command: Command deletes files");
  expect(parseAcpAutoReviewMeta({})).toBeUndefined();
});
