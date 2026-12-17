import { expect, test } from "bun:test";
import { CodexEventAdapter } from "../src/codex-event-adapter";

test("only live V1/V2 spawn items supply the parent turn as scoped gateway proof", () => {
  const root = "fixture-root";
  const evidence: Array<{ child: string; call?: string | undefined; parentTurn?: string }> = [];
  const adapter = new CodexEventAdapter({
    resolveEcoThreadId: id => id === root ? "eco-fixture" : undefined,
    recordThreadRunEvent: () => undefined,
    recordThreadAttribution: (child, record, parentTurn) => {
      evidence.push({ child, call: record.spawnCallId, ...(parentTurn ? { parentTurn } : {}) });
    },
    dequeueSpawnPayloadMatching: input => ({
      agentRole: "coder",
      ...(input.sessionId && input.turnId && { sessionId: input.sessionId, turnId: input.turnId }),
    }),
  });
  adapter.dispatch("thread/started", { thread: { id: "older-child", parentThreadId: root, agentRole: "coder" } });
  adapter.dispatch("item/completed", {
    threadId: root, turnId: "fixture-v1-parent",
    item: { type: "collabAgentToolCall", id: "fixture-v1-call", tool: "spawnAgent", status: "completed",
      senderThreadId: root, receiverThreadIds: ["fixture-v1-child"] },
  });
  adapter.dispatch("item/completed", {
    threadId: root, turnId: "fixture-v2-parent",
    item: { type: "subAgentActivity", id: "fixture-v2-call", kind: "started",
      agentThreadId: "fixture-v2-child", agentPath: "/root/fixture" },
  });
  adapter.dispatch("item/completed", {
    threadId: root, turnId: "late-event-turn",
    item: { type: "subAgentActivity", id: "stop-item", kind: "interrupted",
      agentThreadId: "fixture-v2-child", agentPath: "/root/fixture" },
  });
  expect(evidence.filter(item => item.parentTurn !== undefined)).toEqual([
    { child: "fixture-v1-child", call: "fixture-v1-call", parentTurn: "fixture-v1-parent" },
    { child: "fixture-v2-child", call: "fixture-v2-call", parentTurn: "fixture-v2-parent" },
  ]);
});
