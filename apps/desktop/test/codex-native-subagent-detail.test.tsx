import { expect, test } from "bun:test";
import React from "react";
import { DatabaseSync } from "node:sqlite";
import { CodexEventAdapter, type CodexThreadAttributionRecord } from "../../../packages/runtime/src/codex-event-adapter";
import { readCodexNativeAgentLaunch } from "@eco/shared";
import { ConversationStore } from "../src/main/conversation-store";
import { normalizeCodexThreadRunEventForProjection } from "../src/main/codex-thread-run-event-normalizer";
import { bindCodexThreadRunEventAttempt } from "../src/main/codex-runtime-run";
import { buildConversationV2OnlyProjection, conversationV2SubagentPageTimeline, ProjectionSubagentDetailFeed, subagentCardVisibleRows } from "../src/renderer/ActivityLogView";
import { resolveSubagentCardMissionText } from "../src/renderer/conversation-v2-projection-view";
import { readObservedSubagentModel, readSubagentModelBadge } from "../src/renderer/subagent-observed-model";
import { renderLocalized } from "./i18n-test";

const parentId = "native-parent";
const threadId = "eco-conversation";
const runId = "eco-attempt";
const time = "2026-12-17T10:00:00Z";
const opaque = "gAAAA" + "FAKE_FIXTURE_NOT_AN_ACTUAL_PAYLOAD".repeat(4) + "=";

test("native V2 and legacy V1 child identity, readable input, results and optional launch report survive durable V2 replay", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationStore(db);
    store.initialize();
    store.conversationV2().ensureConversation(threadId);
    store.upsertRunAttempt({ threadId, attemptId: runId, phase: "execution", retryIndex: 0, startedAt: time, status: "running" });
    const attribution = new Map<string, CodexThreadAttributionRecord>();
    const adapter = new CodexEventAdapter({
      resolveEcoThreadId: (id) => id === parentId ? threadId : id,
      resolveThreadAttribution: (id) => attribution.has(id) ? {
        ecoThreadId: threadId,
        parentEcoThreadId: threadId,
        billingRole: "explore",
        isSubagentThread: true,
        agentId: id,
      } : undefined,
      getThreadAttributionRecord: (id) => attribution.get(id),
      recordThreadAttribution: (id, record) => {
        attribution.set(id, record);
        adapter.flushPendingEventsForThread(id);
      },
      recordThreadRunEvent: (event) => store.appendConversationRuntimeEvent(
        bindCodexThreadRunEventAttempt(normalizeCodexThreadRunEventForProjection(event), runId),
      ),
      dequeueSpawnPayloadMatching: ({ toolUseId }) => toolUseId === "spawn-a" ? {
        toolUseId, agentRole: "explore", taskName: "Inspect inputs", message: opaque,
      } : undefined,
    });
    const childA = "native-child-a", childB = "native-child-b", childC = "native-child-c";
    const parentItem = (item: Record<string, unknown>) => adapter.dispatch("item/completed", {
      threadId: parentId, turnId: "native-root-turn", item,
    });
    const childItem = (id: string, item: Record<string, unknown>) => adapter.dispatch("item/completed", {
      threadId: id, turnId: "turn-" + id, item,
    });
    parentItem({ type: "subAgentActivity", id: "spawn-a", kind: "started", agentThreadId: childA, agentPath: "/root/inspect" });
    parentItem({ type: "collabAgentToolCall", id: "spawn-b", tool: "spawnAgent", status: "completed",
      senderThreadId: parentId, receiverThreadIds: [childB], prompt: "Check the fixture routes.", model: "requested-is-not-observed" });
    // This final item arrived before the app-server announced the corresponding child.
    childItem(childC, { type: "agentMessage", id: "reply-c", text: "Early child reply." });
    parentItem({ type: "subAgentActivity", id: "spawn-c", kind: "started", agentThreadId: childC, agentPath: "/root/early" });
    childItem(childA, { type: "userMessage", id: "private-a", content: [{ type: "text", text: opaque }] });
    childItem(childA, { type: "userMessage", id: "input-a", content: [{ type: "text", text: "Inspect only the synthetic input." }] });
    parentItem({ type: "agentMessage", id: "parent-answer", text: "Parent-only answer." });
    childItem(childA, { type: "agentMessage", id: "reply-a", text: "Reply from A, not an input." });
    childItem(childB, { type: "agentMessage", id: "reply-b", text: "Reply from B." });
    parentItem({ type: "subAgentActivity", id: "completed-a", kind: "completed", agentThreadId: childA });
    // A richer replay cannot reopen the child or change its spawn-call identity.
    parentItem({ type: "subAgentActivity", id: "spawn-a", kind: "started", agentThreadId: childA,
      agentPath: "/root/inspect", model: "gpt-6-luna", reasoningEffort: "high" });
    // Generic thread metadata may describe a later configuration or a child
    // without a creation report. Neither is evidence of its launch model.
    for (const child of [childA, childB]) {
      adapter.dispatch("thread/started", { thread: { id: child, parentThreadId: parentId,
        agentRole: "explore", model: "later-thread-configuration", reasoningEffort: "max" } });
    }
    adapter.dispatch("turn/completed", { threadId: childB, turn: { id: "turn-" + childB, status: "completed" } });

    const v2 = store.conversationV2();
    v2.rebuildReadModels(threadId);
    const snapshot = v2.bootstrap(threadId);
    const projection = buildConversationV2OnlyProjection({
      conversationId: threadId,
      messages: new Map(snapshot.messages.map((m) => [m.messageId, m])),
      runs: new Map(snapshot.runs.map((r) => [r.runId, r])),
      tools: new Map(snapshot.tools.map((t) => [t.toolCallId, t])),
      details: new Map(),
      agents: new Map(snapshot.agents?.map((a) => [a.agentId, a]) ?? []),
    })!;
    const a = projection.agents.find((agent) => agent.agentId === childA)!;
    const b = projection.agents.find((agent) => agent.agentId === childB)!;
    const c = projection.agents.find((agent) => agent.agentId === childC)!;
    expect(a).toMatchObject({ status: "stopped", parentToolUseId: "spawn-a",
      codexNativeLaunch: { source: "subagent_activity_started", modelId: "gpt-6-luna", reasoningEffort: "high" } });
    expect(readObservedSubagentModel(a)).toBeUndefined();
    expect(readSubagentModelBadge(a)).toEqual({ modelId: "gpt-6-luna", source: "codex" });
    expect(b.codexNativeLaunch).toEqual({});
    expect(readSubagentModelBadge(b)).toBeUndefined();
    expect(resolveSubagentCardMissionText(b)).toBe("Check the fixture routes.");
    expect(subagentCardVisibleRows(a).map((item) => item.text)).toEqual([
      "Inspect only the synthetic input.", "Reply from A, not an input.",
    ]);
    expect(subagentCardVisibleRows(b).map((item) => item.text)).toEqual(["Reply from B."]);
    expect(subagentCardVisibleRows(c).map((item) => item.text)).toEqual(["Early child reply."]);
    for (const [child, expected] of [[a, "Reply from A, not an input."], [b, "Reply from B."], [c, "Early child reply."]] as const) {
      const detail = v2.subagentPage(threadId, child.agentInstanceId!);
      const rows = subagentCardVisibleRows({ ...child, timeline: conversationV2SubagentPageTimeline(detail, time) });
      expect(rows.filter(row => row.eventType === "message.final").map(row => row.text)).toContain(expected);
      expect(JSON.stringify(rows)).not.toContain("Parent-only answer.");
      expect(JSON.stringify(rows)).not.toContain(opaque);
    }
    expect(projection.timeline.some((item) => item.text === "Parent-only answer.")).toBe(true);
    expect(projection.timeline.some((item) => item.text.includes("Reply from"))).toBe(false);
    expect(JSON.stringify(store.listConversationRuntimeSources(threadId))).not.toContain(opaque);
    const nativeDetail = renderLocalized(
      <ProjectionSubagentDetailFeed agent={a} missionText="" requestSpansById={new Map()} threadActive={false} />,
      "zh-CN",
    );
    expect(nativeDetail).toContain("Codex 启动报告");
    expect(nativeDetail).toContain("Reply from A, not an input.");
    expect(nativeDetail).not.toContain("Reply from B.");
    expect(nativeDetail).not.toContain(opaque);
    expect(renderLocalized(
      <ProjectionSubagentDetailFeed agent={b} missionText="" requestSpansById={new Map()} threadActive={false} />,
      "zh-CN",
    )).toContain("未报告模型");
  } finally {
    db.close();
  }
});

test("old opaque task is excluded from parent summary and child detail without deleting old data", () => {
  const agent = {
    agentId: "old-child", role: "explore", kind: "subagent" as const, status: "stopped" as const,
    startedAt: time, durationMs: 0, delegationPrompt: opaque,
    delegationSummary: opaque.slice(0, 72) + "…",
    timeline: [{
      id: "old-mirrored-spawn", agentId: "old-child", at: time, sequence: 1,
      eventType: "message.final" as const, scope: "agent" as const,
      role: "assistant", text: opaque, streamState: "finalized" as const,
    }],
  };
  expect(resolveSubagentCardMissionText(agent)).toBe("");
  expect(subagentCardVisibleRows(agent)).toEqual([]);
  expect(renderLocalized(
    <ProjectionSubagentDetailFeed agent={agent} missionText={opaque} requestSpansById={new Map()} threadActive={false} />,
    "zh-CN",
  )).not.toContain(opaque);
  expect(agent.delegationPrompt).toBe(opaque);
});

test("untagged legacy Codex settings retain native identity but are not reported as launch evidence", () => {
  expect(readCodexNativeAgentLaunch({ modelId: "legacy-thread-settings", reasoningEffort: "ultra" })).toEqual({});
  expect(readCodexNativeAgentLaunch({ source: "subagent_activity_started", modelId: "launch-model" }))
    .toEqual({ source: "subagent_activity_started", modelId: "launch-model" });
  expect(readCodexNativeAgentLaunch({ source: "thread_read", modelId: "current-settings" })).toEqual({});
});
