import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import type { AcpObservedChildActivity } from "@eco/runtime";
import { agyChildActivityId, createAgentEvent } from "@eco/shared";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { AcpChildObservationRecorder } from "../src/main/acp-child-observation";

const observedAt = "2026-12-18T14:00:00.000Z";
const threadId = "acp-observation-thread";
const agentId = `acp-observed:${"1".repeat(64)}`;
const nativeChild = { sessionId: "child-native", rootSessionId: "root", parentSessionId: "root",
  title: "Review docs", canCancel: false, state: "running" as const };

test("passive child result on an old run cannot replace the active retry or settle its usage", () => {
  const db = new DatabaseSync(":memory:");
  const store = new ConversationV2Store(db);
  const recorder = new AcpChildObservationRecorder();
  store.initialize();
  let n = 0;
  function activity(event: AcpObservedChildActivity["event"], id = agentId) {
    recorder.record(store, { event, threadId, acpAgentId: "cursor", rootSessionId: "root",
      agentId: id, eventId: `acp-child-observe:test-${++n}`, anchorRunId: "old", observedAt });
  }
  function runtime(runId: string, status: "run.started" | "run.completed" | "run.failed") {
    store.appendRuntime({
      conversationId: threadId, eventId: `run-${runId}-${status}`, type: status, occurredAt: observedAt,
      turnId: "turn", runId,
    });
  }
  function text(body: string) {
    activity({ kind: "update", child: nativeChild, update: { sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: body } } });
  }
  function tool(status: string) {
    activity({ kind: "update", child: nativeChild, update: {
      sessionUpdate: status === "pending" ? "tool_call" : "tool_call_update",
      toolCallId: "inspect-doc", title: "Inspect docs", kind: "read", status,
      ...(status === "completed" && { content: [{ type: "content", content: { type: "text", text: "document" } }] }),
    } });
  }
  try {
    runtime("old", "run.started");
    activity({ kind: "subagent", child: nativeChild });
    tool("pending");
    runtime("old", "run.failed");
    runtime("new", "run.started");
    expect(store.reconcileTerminalRunTools(threadId)).toEqual({ scanned: 0, settled: 0 });
    text("Finished ");
    text("reviewing.");
    tool("completed");
    activity({ kind: "subagent", child: { ...nativeChild, state: "idle", stopReason: "end_turn" } });
    const snapshot = store.bootstrap(threadId);
    expect(snapshot.turns.find(turn => turn.turnId === "turn")?.activeRunId).toBe("new");
    expect(store.getRun(threadId, "old")?.status).toBe("failed");
    expect(store.getRun(threadId, "new")?.status).toBe("running");
    expect(snapshot.agents.find(agent => agent.agentId === agentId)).toMatchObject({ status: "completed", taskName: "Review docs" });
    const page = store.subagentPage(threadId, agentId);
    expect(page.messages).toEqual([expect.objectContaining({ body: "Finished reviewing.", status: "final", agentInstanceId: agentId })]);
    expect(page.tools).toEqual([expect.objectContaining({ runId: "old", status: "completed", agentInstanceId: agentId })]);
    expect(snapshot.messages.filter(message => message.agentInstanceId !== agentId)).toEqual([]);
    expect(db.prepare("SELECT DISTINCT type FROM conversation_events_v2").all()).toEqual(expect.not.arrayContaining([
      expect.objectContaining({ type: "usage.recorded" }),
    ]));

    activity({ kind: "subagent", child: nativeChild });
    expect(store.bootstrap(threadId).agents.find(agent => agent.agentId === agentId)).toMatchObject({ status: "running" });
    expect(store.bootstrap(threadId).agents.find(agent => agent.agentId === agentId)?.endedAt).toBeUndefined();
    text("Partial from the resumed child");
    activity({ kind: "detached", child: nativeChild });
    expect(store.bootstrap(threadId).agents.find(agent => agent.agentId === agentId)?.status).toBe("unknown");
    expect(store.subagentPage(threadId, agentId).messages.find(message => message.body.startsWith("Partial"))?.status).toBe("streaming");
  } finally { db.close(); }
});

test("most recent and live ACP child cards survive a restore after more than one page of finished children", () => {
  const db = new DatabaseSync(":memory:");
  const store = new ConversationV2Store(db);
  const recorder = new AcpChildObservationRecorder();
  const record = (id: number, child: AcpObservedChildActivity["event"]["child"]) => {
    const agentId = `acp-observed:${id.toString(16).padStart(64, "0")}`;
    recorder.record(store, { threadId, acpAgentId: "cursor", rootSessionId: "root", anchorRunId: "old",
      agentId, eventId: `acp-child-observe:many-${id}`, observedAt, event: { kind: "subagent", child } });
    return agentId;
  };
  try {
    store.initialize();
    store.appendRuntime({ conversationId: threadId, eventId: "run", runId: "old",
      turnId: "turn", occurredAt: observedAt, type: "run.started" });
    const active = record(0, nativeChild);
    for (let i = 1; i < 120; i++) record(i, { ...nativeChild, sessionId: `child-${i}`, state: "idle", stopReason: "end_turn" });
    const recent = record(120, { ...nativeChild, sessionId: "last", state: "idle", stopReason: "end_turn" });
    const ids = store.bootstrap(threadId).agents.map(agent => agent.agentId);
    expect(ids).toContain(active);
    expect(ids).toContain(recent);
    expect(store.subagentPage(threadId, `acp-observed:${"0".repeat(63)}1`).messages).toEqual([]);
  } finally { db.close(); }
});

test("Agy mirror cannot change a native tool's owner or overwrite an alias from an older connection", () => {
  const db = new DatabaseSync(":memory:");
  const store = new ConversationV2Store(db);
  const recorder = new AcpChildObservationRecorder();
  const agyAliasSessionId = "2dd83496-2e83-4c9b-ae14-83dc0b4db7c5";
  const id = agyChildActivityId(threadId, agyAliasSessionId);
  const child = { ...nativeChild, sessionId: agyAliasSessionId };
  const anchor = { threadId, acpAgentId: "antigravity" as const, rootSessionId: "root",
    anchorRunId: "old", observedAt, agentId: id, agyAliasSessionId };
  try {
    store.initialize();
    store.appendRuntime({ conversationId: threadId, eventId: "run", runId: "old",
      turnId: "turn", occurredAt: observedAt, type: "run.started" });
    recorder.record(store, { ...anchor, eventId: "acp-child-observe:alias-lane", event: { kind: "subagent", child } });
    recorder.record(store, { ...anchor, eventId: "acp-child-observe:alias-tool", event: {
      kind: "update", child, update: { sessionUpdate: "tool_call", toolCallId: "read-notes", kind: "read",
        title: "Read notes", status: "pending" },
    } });
    const callId = `${agyAliasSessionId}:read-notes`;
    const event = createAgentEvent({
      id: "root-mirror-end", threadId, agentId: "root-run", role: "main", type: "tool.completed",
      payload: { tool_use_id: callId, subagent_conversation_id: agyAliasSessionId, output: "Notes reviewed" },
    });
    expect(recorder.recordAgyRootMirror(store, threadId, event, () => false)).toBe(true);
    expect(store.getTool(threadId, callId).status).toBe("running");
    expect(recorder.recordAgyRootMirror(store, threadId, event, alias => alias === agyAliasSessionId)).toBe(true);
    expect(store.getTool(threadId, callId)).toMatchObject({
      runId: "old", agentInstanceId: id, status: "completed", output: "Notes reviewed",
    });
    expect(store.subagentPage(threadId, id).tools).toHaveLength(1);
  } finally { db.close(); }
});
