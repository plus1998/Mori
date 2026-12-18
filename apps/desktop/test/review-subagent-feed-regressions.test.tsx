import { expect, test } from "bun:test";
import React from "react";
import { buildConversationV2OnlyProjection, ProjectionSubagentDetailFeed } from "../src/renderer/ActivityLogView";
import { renderLocalized } from "./i18n-test";

test("live child detail uses the exact V2 instance, and parent completion cannot confirm a child result", () => {
  const conversationId = "fixture-conversation";
  const startedAt = "2026-12-18T06:00:00.000Z";
  const runId = "fixture-run";
  const agentId = "acp-observed:fixture-child";
  const projection = buildConversationV2OnlyProjection({
    conversationId,
    messages: new Map(),
    tools: new Map(),
    runs: new Map([[runId, {
      conversationId, runId, turnId: "fixture-turn", status: "completed",
      versionSeq: 4, timingQuality: "recorded", startedAt,
    }]]),
    agents: new Map([[agentId, { conversationId, agentId, kind: "subagent", role: "reader",
      runId, startedAt, status: "running", versionSeq: 2 }]]),
    details: new Map([["detail", {
      conversationId, itemId: "detail", runId, agentId, agentInstanceId: agentId,
      type: "context.compaction.started", createdSeq: 3, versionSeq: 5,
      content: JSON.stringify({ observedAt: startedAt, message: "Preparing a summary" }),
    }]]),
  });
  expect(projection.agents).toHaveLength(1);
  const [child] = projection.agents;
  expect(child).toMatchObject({ status: "unknown", durationMs: 0 });
  expect(child?.timeline[0]).toMatchObject({
    scope: "agent",
    metadata: { conversationV2AgentInstanceId: agentId, conversationV2VersionSeq: 5 },
  });
  expect(projection.timeline.filter(item => item.id === "detail")).toEqual([]);
  expect(renderLocalized(
    <ProjectionSubagentDetailFeed agent={child!} missionText="" requestSpansById={new Map()} threadActive={false} />,
    "zh-CN",
  )).toContain("未收到此子任务的最终结果。");
});

test("current ACP connection evidence, but never a finished parent or stale snapshot, can show a child still active", () => {
  const conversationId = "thread";
  const agentId = "acp-observed:" + "a".repeat(64);
  const runId = "parent";
  const state = {
    conversationId,
    messages: new Map(),
    tools: new Map(),
    details: new Map(),
    runs: new Map([[runId, { conversationId, runId, turnId: "turn", status: "completed" as const,
      versionSeq: 9, timingQuality: "recorded" as const }]]),
    agents: new Map([[agentId, { agentId, conversationId, role: "reader", kind: "subagent",
      status: "running", versionSeq: 3 }]]),
  };
  expect(buildConversationV2OnlyProjection({ ...state, projectionExtras: {
    requestSpans: [], observedAcpChildIds: [agentId],
  } }).agents[0]?.status).toBe("active");
  expect(buildConversationV2OnlyProjection({ ...state, projectionExtras: {
    requestSpans: [], observedAcpChildIds: [],
  } }).agents[0]?.status).toBe("unknown");
});
