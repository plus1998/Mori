import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { BashApprovalPanel } from "../src/renderer/BashApprovalPanel";
import {
  activePendingBashApproval,
  activePendingBashApprovalsMap,
  enqueuePendingBashApproval,
  isPerItemBashApprovalClearingEvent,
  isStalePendingBashApprovalError,
  type PendingBashApprovalsByThread,
  pendingBashApprovalCount,
  removePendingBashApproval,
  replacePendingBashApprovals,
  shouldClearPendingBashApproval,
  shouldClearPendingPlanApproval,
} from "../src/renderer/approval-ui-state";
import { i18n } from "../src/renderer/i18n";
import type { BashApprovalRequest } from "../src/shared/ipc";

function makeApproval(
  toolUseId: string,
  command: string,
  extra?: Partial<BashApprovalRequest>,
): BashApprovalRequest {
  return {
    toolUseId,
    threadId: "thr_1",
    command,
    cwd: "/repo",
    reason: "needs confirmation",
    riskScore: 40,
    riskLevel: "medium",
    agentId: "main:1",
    ...extra,
  };
}

test("remote Bash approval resolution clears the desktop pending approval", () => {
  expect(shouldClearPendingBashApproval("bash_approval.resolved")).toBe(true);
  expect(isPerItemBashApprovalClearingEvent("bash_approval.resolved")).toBe(true);
  expect(isPerItemBashApprovalClearingEvent("bash_approval.approved")).toBe(true);
  expect(isPerItemBashApprovalClearingEvent("thread.stopped")).toBe(false);
});

test("unrelated live events keep the desktop pending Bash approval", () => {
  expect(shouldClearPendingBashApproval("message.delta")).toBe(false);
  expect(shouldClearPendingBashApproval("thread.usage_updated")).toBe(false);
});

test("plan approval resolution closes the pending plan card", () => {
  expect(shouldClearPendingPlanApproval("plan_approval.approved")).toBe(true);
  expect(shouldClearPendingPlanApproval("plan_approval.denied")).toBe(true);
  expect(shouldClearPendingPlanApproval("plan_approval.requested")).toBe(false);
});

test("stale Bash approval errors are discardable after a cross-device race", () => {
  expect(isStalePendingBashApprovalError("No pending Bash approval for this tool use.")).toBe(true);
  expect(isStalePendingBashApprovalError("找不到待处理的审批请求。")).toBe(true);
  expect(isStalePendingBashApprovalError("No pending approval request was found.")).toBe(true);
  expect(isStalePendingBashApprovalError("Wait for the current run to finish.")).toBe(false);
});

test("concurrent bash approvals queue in arrival order without clobbering the active card", () => {
  const first = makeApproval("61a69a8a-069b-4aba-890f-ea9917262d53:call_a", "echo subA && sleep 12", {
    subagentConversationId: "61a69a8a-069b-4aba-890f-ea9917262d53",
  });
  const second = makeApproval("bff59ba5-2722-45d0-be87-c61bf0a7e31a:call_b", "echo subB && sleep 8", {
    subagentConversationId: "bff59ba5-2722-45d0-be87-c61bf0a7e31a",
  });

  let state: PendingBashApprovalsByThread = {};
  state = enqueuePendingBashApproval(state, "thr_1", first);
  state = enqueuePendingBashApproval(state, "thr_1", second);

  expect(pendingBashApprovalCount(state, "thr_1")).toBe(2);
  expect(activePendingBashApproval(state, "thr_1")?.toolUseId).toBe(first.toolUseId);
  expect(activePendingBashApprovalsMap(state).thr_1?.toolUseId).toBe(first.toolUseId);

  // Removing the first approval advances the queue to the second instead of clearing the thread.
  state = removePendingBashApproval(state, "thr_1", first.toolUseId);
  expect(pendingBashApprovalCount(state, "thr_1")).toBe(1);
  expect(activePendingBashApproval(state, "thr_1")?.toolUseId).toBe(second.toolUseId);

  // Re-replacing deduplicates by toolUseId, and thread-wide clear empties the thread.
  state = replacePendingBashApprovals(state, "thr_1", [second, first, second]);
  expect(pendingBashApprovalCount(state, "thr_1")).toBe(2);
  state = removePendingBashApproval(state, "thr_1");
  expect(pendingBashApprovalCount(state, "thr_1")).toBe(0);
  expect(activePendingBashApproval(state, "thr_1")).toBeUndefined();
});

test("BashApprovalPanel renders queue count and subagent provenance badges", () => {
  const prevLang = i18n.language;
  void i18n.changeLanguage("zh-CN");
  try {
    const request = makeApproval(
      "61a69a8a-069b-4aba-890f-ea9917262d53:call_6475510453276980935",
      "echo subA_start && sleep 12 && echo subA_done",
      {
        description: "Run verification echo and sleep command",
        reviewEvidence: ["script.js · 已读取"],
        subagentConversationId: "61a69a8a-069b-4aba-890f-ea9917262d53",
      },
    );
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(BashApprovalPanel, {
          request,
          queueCount: 2,
          variant: "dock",
          onResolve: () => {},
          onSkip: () => {},
        }),
      ),
    );
    expect(html).toContain('<details class="bash-approval-evidence"><summary>审查证据 (1)</summary>');
    expect(html).toContain("script.js · 已读取");
    expect(html).toContain("待确认 1 / 2");
    expect(html).toContain("SubAgents · 61a69a");
    expect(html).toContain("Run verification echo and sleep command");
  } finally {
    void i18n.changeLanguage(prevLang);
  }
});
