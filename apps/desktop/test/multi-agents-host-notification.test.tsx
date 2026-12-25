import { expect, test } from "bun:test";
import type { ConversationMessage } from "@eco/shared";
import { createElement } from "react";
import { ActivityLogView } from "../src/renderer/ActivityLogView";
import type { ConversationV2RendererState } from "../src/renderer/conversation-v2-renderer-state";
import { MultiAgentsHostNotificationCard } from "../src/renderer/MultiAgentsHostNotificationCard";
import { MultiAgentsRunPanel } from "../src/renderer/MultiAgentsPanel";
import { formatThreadFollowUpPreview } from "../src/renderer/thread-follow-up-ui";
import {
  resolveMultiAgentsTaskDisplayStatus,
  type MultiAgentsRun,
} from "../src/shared/multi-agents";
import { parseMultiAgentsHostNotification } from "../src/shared/multi-agents-host-notification";
import { renderLocalized } from "./i18n-test";

const failedResultsNotification = [
  "Multi-Agents multi_ref_6016b842-0488-4c21-9243-d87206d14bc7 的成员执行已结束，尚未验收。",
  JSON.stringify([
    {
      id: "order-created-at",
      status: "failed",
      error: "成员未提交结果，或宿主未确认对应运行成功结束（可能已停止 / 中断）。",
      threadId: "thr_a8918680-c1ff-4ecb-bd5f-1bd3b75db6d0",
    },
  ]),
  "请检查结果，失败时返工；成功时整合、实际验收，再调用 multi_agents_accept。",
].join("\n");

const mixedResultsNotification = [
  "Multi-Agents multi_ref_2 的成员执行已结束，尚未验收。",
  JSON.stringify([
    {
      id: "api-endpoint",
      status: "succeeded",
      result: "已新增订单日期编辑接口并通过单测。",
      threadId: "thr_member_1",
    },
    {
      id: "ui-form",
      status: "blocked",
      error: "上游依赖失败，已阻塞。",
      threadId: "thr_member_2",
    },
  ]),
  "请检查结果，失败时返工；成功时整合、实际验收，再调用 multi_agents_accept。",
].join("\n");

const succeededResultsNotification = [
  "Multi-Agents multi_ref_3 的成员执行已结束，尚未验收。",
  JSON.stringify([
    {
      id: "api-endpoint",
      status: "succeeded",
      result: "已新增接口并通过测试。",
      threadId: "thr_member_1",
    },
  ]),
  "请检查结果，失败时返工；成功时整合、实际验收，再调用 multi_agents_accept。",
].join("\n");

const resumedNotification =
  "Multi-Agents multi_ref_6016b842-0488-4c21-9243-d87206d14bc7 已由用户恢复。请调用 multi_agents_status 检查状态并继续调度或验收。";

test("parses host results and resume envelopes including CRLF", () => {
  expect(parseMultiAgentsHostNotification(failedResultsNotification)).toEqual({
    kind: "results",
    runId: "multi_ref_6016b842-0488-4c21-9243-d87206d14bc7",
    tasks: [
      {
        id: "order-created-at",
        status: "failed",
        error: "成员未提交结果，或宿主未确认对应运行成功结束（可能已停止 / 中断）。",
        threadId: "thr_a8918680-c1ff-4ecb-bd5f-1bd3b75db6d0",
      },
    ],
  });

  expect(parseMultiAgentsHostNotification(failedResultsNotification.replaceAll("\n", "\r\n"))).toEqual({
    kind: "results",
    runId: "multi_ref_6016b842-0488-4c21-9243-d87206d14bc7",
    tasks: [
      {
        id: "order-created-at",
        status: "failed",
        error: "成员未提交结果，或宿主未确认对应运行成功结束（可能已停止 / 中断）。",
        threadId: "thr_a8918680-c1ff-4ecb-bd5f-1bd3b75db6d0",
      },
    ],
  });

  expect(parseMultiAgentsHostNotification(resumedNotification)).toEqual({
    kind: "resumed",
    runId: "multi_ref_6016b842-0488-4c21-9243-d87206d14bc7",
  });
});

test("rejects ordinary, quoted, incomplete, empty or malformed notifications", () => {
  for (const candidate of [
    "普通消息",
    `请解释这条通知：\n${failedResultsNotification}`,
    `${failedResultsNotification}\n补充说明`,
    failedResultsNotification.slice(0, -1),
    failedResultsNotification.replace(/\[[^\n]*\]/, "[]"),
    failedResultsNotification.replace(/\[[^\n]*\]/, "[invalid]"),
    failedResultsNotification.replace('"status":"failed"', '"status":"unknown"'),
    failedResultsNotification.replace('"status":"failed"', '"status":"failed","extra":1'),
    `${resumedNotification}\n额外一行`,
  ]) {
    expect(parseMultiAgentsHostNotification(candidate)).toBeUndefined();
  }
});

test("renders localized host notification cards for failed, succeeded, mixed and resumed envelopes", () => {
  const failed = parseMultiAgentsHostNotification(failedResultsNotification)!;
  for (const [locale, title, action, failedBadge] of [
    ["zh-CN", "成员执行已结束，待主代理验收", "查看原始通知", "1 项失败"],
    ["en-US", "Member execution finished, awaiting review", "View raw notification", "1 failed"],
  ] as const) {
    const html = renderLocalized(
      createElement(MultiAgentsHostNotificationCard, {
        notification: failed,
        prompt: failedResultsNotification,
      }),
      locale,
    );
    expect(html).toContain('data-kind="results"');
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain(title);
    expect(html).toContain(action);
    expect(html).toContain(failedBadge);
    expect(html).toContain("order-created-at");
    expect(html).toContain("成员未提交结果");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("<pre>");
    expect(html).not.toContain("multi_agents_accept");
  }

  const succeeded = parseMultiAgentsHostNotification(succeededResultsNotification)!;
  const succeededHtml = renderLocalized(
    createElement(MultiAgentsHostNotificationCard, {
      notification: succeeded,
      prompt: succeededResultsNotification,
    }),
    "zh-CN",
  );
  expect(succeededHtml).toContain('data-tone="success"');
  expect(succeededHtml).toContain("1 项完成");
  expect(succeededHtml).toContain("已新增接口并通过测试。");

  const mixed = parseMultiAgentsHostNotification(mixedResultsNotification)!;
  const mixedHtml = renderLocalized(
    createElement(MultiAgentsHostNotificationCard, {
      notification: mixed,
      prompt: mixedResultsNotification,
    }),
    "zh-CN",
  );
  expect(mixedHtml).toContain('data-tone="danger"');
  expect(mixedHtml).toContain("1 项完成");
  expect(mixedHtml).toContain("1 项阻塞");

  const resumed = parseMultiAgentsHostNotification(resumedNotification)!;
  const resumedHtml = renderLocalized(
    createElement(MultiAgentsHostNotificationCard, {
      notification: resumed,
      prompt: resumedNotification,
    }),
    "zh-CN",
  );
  expect(resumedHtml).toContain('data-kind="resumed"');
  expect(resumedHtml).toContain("已恢复协作调度");
  expect(resumedHtml).not.toContain("multi_agents_status");
});

test("ActivityLogView renders host notification card while preserving raw V2 message body", () => {
  const message: ConversationMessage = {
    messageId: "host-notification-1",
    conversationId: "main-thread",
    turnId: "turn-2",
    role: "user",
    channel: "answer",
    createdSeq: 2,
    versionSeq: 2,
    contentVersion: 0,
    body: failedResultsNotification,
    status: "final",
    isDeleted: false,
  };
  const state: ConversationV2RendererState = {
    conversationId: "main-thread",
    storeEpoch: "epoch-1",
    appliedSeq: 2,
    historyRevision: 0,
    messages: new Map([[message.messageId, message]]),
    runs: new Map(),
    agents: new Map(),
    todos: new Map(),
    tools: new Map(),
    details: new Map(),
    effectHashes: new Map(),
    hasOlder: false,
  };

  const html = renderLocalized(createElement(ActivityLogView, { conversationV2: state }), "zh-CN");
  expect(html).toContain("multi-agents-host-card");
  expect(html).toContain("order-created-at");
  expect(html).not.toContain("run-log-user-prompt-bubble");
  expect(state.messages.get(message.messageId)?.body).toBe(failedResultsNotification);
});

const sampleRun = (status: MultiAgentsRun["status"] = "running"): MultiAgentsRun => ({
  id: "multi_ref_1",
  sourceThreadId: "thr_main",
  config: {
    id: "cfg_1",
    name: "本地模型",
    mode: "sessions",
    maxConcurrency: 2,
    agentKeys: [],
    members: [
      {
        id: "m1",
        name: "Coder1",
        responsibility: "后端",
        coreKind: "pi",
        runtimeConfig: {},
      },
      {
        id: "m2",
        name: "Coder2",
        responsibility: "前端",
        coreKind: "claude",
        runtimeConfig: {},
      },
    ],
  },
  request: "支持编辑下单日期",
  additionalMessage: "",
  status,
  tasks: [
    {
      id: "order-created-at",
      memberId: "m1",
      title: "列表与详情支持编辑下单日期",
      instructions: "实现接口",
      scope: ["src/api"],
      dependsOn: [],
      acceptance: "测试通过",
      status: "running",
      attempt: 3,
      threadId: "thr_member_1",
    },
    {
      id: "order-ui",
      memberId: "m2",
      title: "前端表单联动",
      instructions: "实现页面",
      scope: ["src/ui"],
      dependsOn: ["order-created-at"],
      acceptance: "页面正常",
      status: "queued",
      attempt: 1,
      threadId: "thr_member_2",
    },
  ],
  workspacePath: "/tmp/repo",
  revision: 1,
  notifiedRevision: 0,
  createdAt: "2026-12-09T00:00:00.000Z",
});

test("MultiAgentsRunPanel renders horizontal canvas with home return trigger and current node highlight", () => {
  const memberHtml = renderLocalized(
    createElement(MultiAgentsRunPanel, {
      runs: [sampleRun("completed")],
      currentThreadId: "thr_member_1",
      sourceThreadTitles: { thr_main: "订单日期优化主任务" },
      onNavigate: () => {},
    }),
    "zh-CN",
  );

  expect(memberHtml).toContain("multi-agents-canvas-svg");
  expect(memberHtml).toContain("返回主会话：订单日期优化主任务");
  expect(memberHtml).toContain("is-current");
  expect(memberHtml).toContain("<details class=\"multi-agents-run\" open=\"\"");

  const mainHtml = renderLocalized(
    createElement(MultiAgentsRunPanel, {
      runs: [sampleRun("running")],
      currentThreadId: "thr_main",
      sourceThreadTitles: { thr_main: "订单日期优化主任务" },
      onNavigate: () => {},
    }),
    "zh-CN",
  );

  expect(mainHtml).not.toContain("返回主会话");
  expect(mainHtml).toContain("主会话 · 编排");
  expect(mainHtml).toContain("Coder1");
  expect(mainHtml).toContain("Coder2");
});

test("formatThreadFollowUpPreview summarizes queued host notifications instead of raw JSON", () => {
  const preview = formatThreadFollowUpPreview({
    id: "fu-1",
    threadId: "thr_main",
    prompt: failedResultsNotification,
    status: "queued",
    deliveryMode: "follow_up",
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  });
  expect(preview).toContain("Multi-Agents");
  expect(preview).not.toContain("order-created-at");
  expect(preview).not.toContain("{");
});

test("accepted runs display succeeded member tasks as accepted and awaiting_user as awaiting_plan", () => {
  expect(resolveMultiAgentsTaskDisplayStatus("completed", "succeeded")).toBe("completed");
  expect(resolveMultiAgentsTaskDisplayStatus("awaiting_review", "succeeded")).toBe("succeeded");
  expect(resolveMultiAgentsTaskDisplayStatus("running", "succeeded")).toBe("succeeded");
  expect(resolveMultiAgentsTaskDisplayStatus("running", "running", "awaiting_user")).toBe("awaiting_plan");
  expect(resolveMultiAgentsTaskDisplayStatus("completed", "failed")).toBe("failed");

  const completedRun = sampleRun("completed");
  completedRun.tasks[0]!.status = "succeeded";
  const completedHtml = renderLocalized(
    createElement(MultiAgentsRunPanel, {
      runs: [completedRun],
      currentThreadId: "thr_main",
      onNavigate: () => {},
    }),
    "zh-CN",
  );
  expect(completedHtml).toContain("已验收");
  expect(completedHtml).not.toContain("执行完成，待验收");

  const awaitingRun = sampleRun("awaiting_review");
  awaitingRun.tasks[0]!.status = "succeeded";
  const awaitingHtml = renderLocalized(
    createElement(MultiAgentsRunPanel, {
      runs: [awaitingRun],
      currentThreadId: "thr_main",
      onNavigate: () => {},
    }),
    "zh-CN",
  );
  expect(awaitingHtml).toContain("执行完成，待验收");

  const approvalRun = sampleRun("running");
  approvalRun.tasks[0]!.status = "running";
  approvalRun.tasks[0]!.busyState = "awaiting_user";
  const approvalHtml = renderLocalized(
    createElement(MultiAgentsRunPanel, {
      runs: [approvalRun],
      currentThreadId: "thr_main",
      onNavigate: () => {},
    }),
    "zh-CN",
  );
  expect(approvalHtml).toContain("等待审批");
  expect(approvalHtml).toContain('data-tone="warning"');
});

test("MultiAgentsRunPanel excludes superseded cancelled tasks from completed progress denominator and collapses them", () => {
  const run = sampleRun("completed");
  run.tasks[0]!.status = "succeeded";
  run.tasks[1]!.status = "cancelled";
  delete run.tasks[1]!.error;
  const html = renderLocalized(
    createElement(MultiAgentsRunPanel, {
      runs: [run],
      currentThreadId: "thr_main",
      onNavigate: () => {},
    }),
    "zh-CN",
  );
  expect(html).toContain("1 / 1 个任务执行完成");
  expect(html).toContain("1/1");
  expect(html).toContain("+1 已改派");
});
