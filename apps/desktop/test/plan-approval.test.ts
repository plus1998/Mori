import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import {
  appendApprovedPlanExecutionContext,
  parseThreadApprovePlanPayload,
  parseThreadDismissPlanPayload,
  requireApprovedPlanMultiAgentsContext,
} from "../src/shared/plan-approval";

const envelope = {
  principalId: "principal_1",
  clientCommandId: "plan_command_1",
  threadId: "thr_1",
  expectedHistoryRevision: 7,
};

test("parseThreadApprovePlanPayload accepts plan edits", () => {
  expect(
    parseThreadApprovePlanPayload({
      ...envelope,
      plan: "## Implementation Plan\n\nEdited",
      analysis: "summary",
    }),
  ).toEqual({
    ...envelope,
    plan: "## Implementation Plan\n\nEdited",
    analysis: "summary",
  });
});

test("parseThreadApprovePlanPayload rejects an incomplete command envelope", () => {
  expect(() => parseThreadApprovePlanPayload({ threadId: "thr_1" })).toThrow(
    "Invalid plan approval command envelope",
  );
});

test("parseThreadApprovePlanPayload accepts a subagent execution target", () => {
  expect(
    parseThreadApprovePlanPayload({
      ...envelope,
      executionTarget: { kind: "subagent", agentKey: "eco_explore", additionalMessage: "先补测试" },
    }),
  ).toEqual({
    ...envelope,
    executionTarget: { kind: "subagent", agentKey: "eco_explore", additionalMessage: "先补测试" },
  });
});

test("parseThreadApprovePlanPayload accepts the main execution target", () => {
  expect(parseThreadApprovePlanPayload({ ...envelope, executionTarget: { kind: "main" } })).toEqual({
    ...envelope,
    executionTarget: { kind: "main" },
  });
});

test("parseThreadApprovePlanPayload rejects a subagent target without agentKey", () => {
  expect(() =>
    parseThreadApprovePlanPayload({
      ...envelope,
      executionTarget: { kind: "subagent" },
    }),
  ).toThrow("agentKey");
});

test("parseThreadApprovePlanPayload rejects an unknown execution target kind", () => {
  expect(() =>
    parseThreadApprovePlanPayload({ ...envelope, executionTarget: { kind: "robot" } }),
  ).toThrow("未知的计划执行目标");
});

test("parseThreadApprovePlanPayload omits the execution target when absent", () => {
  expect(parseThreadApprovePlanPayload(envelope)).toEqual(envelope);
  expect(parseThreadApprovePlanPayload({ ...envelope, executionTarget: undefined })).toEqual(envelope);
});

test("parseThreadDismissPlanPayload requires the V2 command envelope", () => {
  expect(parseThreadDismissPlanPayload(envelope)).toEqual(envelope);
  expect(() => parseThreadDismissPlanPayload("thr_1")).toThrow(
    "Invalid plan dismissal command envelope",
  );
});

test("requireApprovedPlanMultiAgentsContext enforces non-empty prompt for multi_agents approvals", () => {
  expect(requireApprovedPlanMultiAgentsContext(undefined, "")).toBeUndefined();
  expect(requireApprovedPlanMultiAgentsContext({ kind: "main" }, "")).toBeUndefined();
  expect(requireApprovedPlanMultiAgentsContext({ kind: "subagent", agentKey: "coder" }, "")).toBeUndefined();
  expect(
    requireApprovedPlanMultiAgentsContext(
      { kind: "multi_agents", configId: "team-1" },
      "\n<Multi-Agents runId=\"r1\">body</Multi-Agents>\n",
    ),
  ).toBe("<Multi-Agents runId=\"r1\">body</Multi-Agents>");
  expect(() =>
    requireApprovedPlanMultiAgentsContext({ kind: "multi_agents", configId: "team-1" }, "   "),
  ).toThrow("Multi-Agents 协作指令未生成");
  expect(() =>
    requireApprovedPlanMultiAgentsContext({ kind: "multi_agents", configId: "team-1" }, undefined),
  ).toThrow("Multi-Agents 协作指令未生成");
});

test("appendApprovedPlanExecutionContext appends Multi-Agents context onto the resolved turn prompt", () => {
  expect(appendApprovedPlanExecutionContext("Implement the plan.", undefined)).toBe("Implement the plan.");
  expect(appendApprovedPlanExecutionContext("Implement the plan.", "  ")).toBe("Implement the plan.");
  expect(
    appendApprovedPlanExecutionContext(
      "Implement the plan.\n",
      "\n<Multi-Agents runId=\"r1\">team</Multi-Agents>\n",
    ),
  ).toBe("Implement the plan.\n\n<Multi-Agents runId=\"r1\">team</Multi-Agents>");
});

test("Codex plan approval forwards Multi-Agents context into turn/start prompt after prompt resolution", () => {
  const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
  const approveStart = source.indexOf('if (request.executionTarget?.kind === "multi_agents")');
  const piApproveStart = source.indexOf('if (approvalThread.coreKind === "pi")', approveStart);
  const codexApprovalSlice = source.slice(approveStart, piApproveStart);
  expect(codexApprovalSlice).toContain("requireApprovedPlanMultiAgentsContext");
  expect(codexApprovalSlice).toContain("multiAgentsService.prompt(threadId)");
  expect(codexApprovalSlice).toContain("turnContextAppend: multiAgentsExecutionContext");

  const codexRunStart = source.indexOf("async function startCodexThreadRun(");
  const codexRunEnd = source.indexOf("\nasync function ", codexRunStart + 1);
  expect(codexRunStart).toBeGreaterThan(-1);
  expect(codexRunEnd).toBeGreaterThan(codexRunStart);
  const codexRunSlice = source.slice(codexRunStart, codexRunEnd);
  const resolveIdx = codexRunSlice.indexOf("resolvePromptImagesForMainContext(");
  const appendIdx = codexRunSlice.indexOf("appendApprovedPlanExecutionContext(");
  const runInputIdx = codexRunSlice.indexOf("prompt: executionPrompt,");
  expect(resolveIdx).toBeGreaterThan(-1);
  expect(appendIdx).toBeGreaterThan(resolveIdx);
  expect(runInputIdx).toBeGreaterThan(appendIdx);
  expect(codexRunSlice).toContain("buildCodexSessionOptions(input.thread.id, mainPrompt, cwd)");
});
