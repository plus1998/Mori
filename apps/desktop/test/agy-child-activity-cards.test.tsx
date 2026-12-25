import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGY_OBSERVED_CHILD_ROLE, agyChildActivityId, type AgentEvent } from "@eco/shared";
import {
  mapAcpObservedSubagentEvent, mapAcpSessionUpdate, type AcpEventMapContext,
} from "../../../packages/runtime/src/acp-event-map";
import type { AcpObservedSubagent } from "../../../packages/runtime/src/acp-types";
import { appendAgyChildObservation } from "../src/main/agy-child-observation";
import { activityStreamKey, resolveActivityAgentId } from "../src/main/activity-agent-id";
import { appendProviderEventToConversationV2 } from "../src/main/conversation-v2-provider-events";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { SdkStreamActivityBridge, type SdkActivityEmit } from "../src/main/sdk-stream-activity";
import { buildThreadRunEventFromLiveEvent } from "../src/main/thread-run-event-normalizer";
import { buildConversationV2OnlyProjection, conversationV2SubagentPageTimeline, subagentCardVisibleRows } from "../src/renderer/ActivityLogView";
import { boundConversationFeedState } from "../src/renderer/conversation-v2-feed-window-state";
import { buildThreadRunProjectionViewModel } from "../src/renderer/conversation-v2-projection-view";
import { installConversationV2Bootstrap } from "../src/renderer/conversation-v2-renderer-state";
import { readSubagentModelBadge } from "../src/renderer/subagent-observed-model";
import { WorkspaceFloatingCards } from "../src/renderer/WorkspaceFloatingCards";
import { SUBAGENT_PAGE_LIMIT } from "../src/shared/conversation-feed-window";
import { renderLocalized } from "./i18n-test";

const root = "mori-parent";
const runId = "mori-run";
const t = "2026-12-18T06:00:00.000Z";
const childA = "03bbcd00-069b-4aba-890f-ea9917262d53";
const childB = "03bbcd99-069b-4aba-890f-ea9917262d53";
const keyA = agyChildActivityId(root, childA);
const keyB = agyChildActivityId(root, childB);

function useStore(db: DatabaseSync) {
  const store = new ConversationV2Store(db);
  store.initialize();
  store.appendRuntime({ conversationId: root, eventId: "run-start", type: "run.started",
    turnId: "parent-turn", runId, occurredAt: t, payload: {} });
  return store;
}

function fixture(db: DatabaseSync) {
  const store = useStore(db);
  const bridge = new SdkStreamActivityBridge();
  const ctx: AcpEventMapContext = {
    threadId: root, agentId: "acp-run-session", sessionRunId: "run", acpAgentId: "antigravity",
    tools: new Map(), agyDelegationLinks: new Map(),
  };
  const observed = new Map();
  let sequence = 0;
  const emit: SdkActivityEmit = (_id, liveType, message, role, stream, agentId, extras) => {
    const observedAt = new Date(Date.parse(t) + ++sequence * 10).toISOString();
    const directed = buildThreadRunEventFromLiveEvent({
      threadId: root, eventId: `activity-${sequence}`, liveType, message, role, stream, observedAt, runAttemptId: runId,
      ...(agentId ? { agentId } : {}), ...(extras?.tool ? { tool: extras.tool } : {}),
      ...(extras?.metadata ? { metadata: extras.metadata } : {}),
      ...(liveType === "message.delta" ? {
        streamKey: activityStreamKey(root, agentId, role, undefined,
          typeof extras?.metadata?.sdkStreamBlockKey === "string" ? extras.metadata.sdkStreamBlockKey : undefined, runId),
      } : {}),
    });
    if (directed) appendProviderEventToConversationV2(store, { ...directed, sequence }, { mode: "runtime" });
  };
  const ingest = (events: AgentEvent[]) => {
    for (const event of events) {
      if (appendAgyChildObservation(store, root, event, t)) continue;
      const owner = resolveActivityAgentId(root, event, { coreKind: "acp" });
      bridge.handleEvent(root, event, emit, undefined, { runAttemptId: runId, ...(owner && { activityAgentId: owner }) });
    }
  };
  const update = (update: object) => ingest(mapAcpSessionUpdate({ sessionId: "native-parent", update }, ctx));
  const child = (sessionId: string, state: AcpObservedSubagent["state"] = "running"): AcpObservedSubagent => ({
    sessionId, rootSessionId: "native-parent", parentSessionId: "native-parent", canCancel: false,
    ...(state && { state }),
  });
  const announce = (sessionId: string, state?: AcpObservedSubagent["state"], title?: string, stopReason?: string) => ingest(
    mapAcpObservedSubagentEvent({ kind: "subagent", child: {
      ...child(sessionId, state), ...(title && { title }), ...(stopReason && { stopReason }),
    } }, ctx, observed),
  );
  const fromChild = (sessionId: string, update: object) => ingest(
    mapAcpObservedSubagentEvent({ kind: "update", child: child(sessionId), update }, ctx, observed),
  );
  const runTool = (id: string, command: string) => ({
    sessionUpdate: "tool_call", toolCallId: id, name: "run_command", kind: "execute",
    status: "completed", rawInput: { CommandLine: command },
  });
  const delegate = (id: string, role: string, sessionId?: string) => update({
    sessionUpdate: "tool_call", toolCallId: id, name: "invoke_subagent", kind: "other", status: "completed",
    rawInput: { Role: role, Prompt: "task for " + role },
    ...(sessionId ? { content: [{ type: "session", sessionId }] } : {}),
  });
  const view = () => buildThreadRunProjectionViewModel(buildConversationV2OnlyProjection(installConversationV2Bootstrap(store.bootstrap(root))));
  const finish = () => {
    bridge.flushPendingAndReset(root, emit);
    store.appendRuntime({ conversationId: root, eventId: "run-end", type: "run.completed",
      turnId: "parent-turn", runId, occurredAt: t, payload: {} });
  };
  return { store, update, announce, fromChild, runTool, delegate, view, finish };
}

test("plain Agy invokes remain one summary each, while real forwarded child tools form neutral cards without guessing by short ID/order", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const f = fixture(db);
    f.delegate("inv-research", "Research");
    expect(f.view().subagentCards).toEqual([]);
    f.update(f.runTool(`${childB}:script`, "echo healthy-b"));
    f.delegate("inv-review", "Reviewer");
    f.update(f.runTool("parent-script", "echo parent-only"));
    f.update(f.runTool(`${childA}:script`, "echo healthy-a"));
    f.update(f.runTool(`${childA}:script2`, "echo another-a"));
    const projection = buildConversationV2OnlyProjection(installConversationV2Bootstrap(f.store.bootstrap(root)));
    const { subagentCards } = f.view();
    expect(projection.timeline.map(row => row.id)).toEqual([
      "conversation-v2:tool:inv-research", "conversation-v2:tool:inv-review", "conversation-v2:tool:parent-script",
    ]);
    expect(subagentCards.map(card => card.key).sort()).toEqual([keyA, keyB]);
    for (const card of subagentCards) {
      expect(card.agent.role).toBe(AGY_OBSERVED_CHILD_ROLE);
      expect(card.agent.parentToolUseId).toBeUndefined();
      expect(card.agent.status).toBe("unknown");
      expect(card.running).toBe(false);
      expect(card.openable).toBe(true);
      expect(readSubagentModelBadge(card.agent)).toBeUndefined();
    }
    expect(f.store.subagentPage(root, keyA).tools.map(row => row.toolCallId)).toEqual([`${childA}:script`, `${childA}:script2`]);
    expect(f.store.subagentPage(root, keyB).tools.map(row => row.toolCallId)).toEqual([`${childB}:script`]);
    expect(() => f.store.subagentPage(root, "03bbcd")).toThrow(/not in this conversation/);
  } finally { db.close(); }
});

test("an early SessionContent update and same-ID native tool upgrade the one card; related child text never becomes a main reply", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const f = fixture(db);
    // Confirmation of ownership arrives after a tool and link appeared at the root.
    f.update(f.runTool(`${childA}:command`, "echo early-forwarded"));
    f.update({
      sessionUpdate: "tool_call_update", toolCallId: "invoke-late", status: "pending",
      content: [{ type: "session", sessionId: childA }],
    });
    f.delegate("invoke-late", "Research");
    f.delegate("bad-guess", "Other", childB);
    f.announce(childA, "running", "Inspect workspace");
    f.fromChild(childA, f.runTool("command", "echo early-forwarded"));
    f.fromChild(childA, f.runTool("second", "echo native-second"));
    f.fromChild(childA, {
      sessionUpdate: "agent_message_chunk", messageId: "child-answer", content: { type: "text", text: "Child answer one." },
    });
    f.announce(childA, "idle", undefined, "end_turn");
    f.finish();
    const { subagentCards, mainItemIds } = f.view();
    expect(subagentCards).toHaveLength(1);
    const card = subagentCards[0]!;
    expect(card).toMatchObject({ key: keyA, running: false, missionText: "task for Research",
      agent: { role: "Research", status: "stopped", parentToolUseId: "invoke-late" } });
    expect(mainItemIds.join(" ")).not.toContain("tool:invoke-late");
    expect(mainItemIds.join(" ")).toContain("bad-guess");
    const page = f.store.subagentPage(root, keyA);
    expect(page.tools.map(row => row.toolCallId)).toEqual([`${childA}:command`,`${childA}:second`]);
    expect(page.messages.map(row => row.body)).toEqual(["Child answer one."]);
    const rows = subagentCardVisibleRows({ ...card.agent, timeline: conversationV2SubagentPageTimeline(page, t) });
    expect(JSON.stringify(rows)).toContain("Child answer one.");
    expect(JSON.stringify(f.view().mainFeedEntries.filter(row => row.kind !== "agent-card"))).not.toContain("Child answer one.");
    expect(f.store.bootstrap(root).agents.filter(row => row.kind === "subagent")).toHaveLength(1);
  } finally { db.close(); }
});

test("contradictory SessionContent remains unpaired; parent ending does not imply success or running for an unobserved child", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const f = fixture(db);
    f.update(f.runTool(`${childB}:command`, "echo b"));
    f.delegate("mixed", "Wrong", childB);
    f.update({ sessionUpdate: "tool_call_update", toolCallId: "mixed", status: "completed",
      content: [{ type: "session", sessionId: childA }] });
    f.announce(childA, "running");
    expect(f.view().subagentCards.find(row => row.key === keyA)?.running).toBe(true);
    f.finish();
    for (const card of f.view().subagentCards) {
      expect(card.running).toBe(false);
      expect(card.agent.status).toBe("unknown");
      expect(card.agent.role).toBe(AGY_OBSERVED_CHILD_ROLE);
      expect(card.agent.parentToolUseId).toBeUndefined();
    }
  } finally { db.close(); }
});

test("finished pre-card Agy histories reopen and page by complete identity without rewriting user events", () => {
  const tmp = mkdtempSync(join(tmpdir(), "mori-agy-history-"));
  const path = join(tmp, "isolated.sqlite");
  let db = new DatabaseSync(path);
  try {
    const store = useStore(db);
    for (let i = 0; i < SUBAGENT_PAGE_LIMIT + 3; i++) {
      store.appendRuntime({ conversationId: root, type: "tool.completed", eventId: `old-${i}`, runId,
        toolCallId: `${childA}:legacy-${i}`, occurredAt: t, payload: {
          name: "Bash", input: { subagentConversationId: childA.toUpperCase(), command: "echo retained" },
        } });
    }
    store.appendRuntime({ conversationId: root, type: "tool.completed", eventId: "wrong-origin", runId,
      toolCallId: `${childA}:not-a-child-tool`, occurredAt: t,
      payload: { name: "Bash", input: { subagentConversationId: childB, command: "ignore wrong prefix" } } });
    store.appendRuntime({ conversationId: root, type: "tool.completed", eventId: "legacy-sibling", runId,
      toolCallId: `${childB}:legacy-0`, occurredAt: t,
      payload: { name: "Bash", input: { subagentConversationId: childB, command: "echo sibling" } } });
    store.appendRuntime({ conversationId: root, type: "run.completed", eventId: "old-end", runId, occurredAt: t, payload: {} });
    const previous = store.head(root);
    db.close();
    db = new DatabaseSync(path);
    const reopen = new ConversationV2Store(db);
    reopen.initialize();
    expect(reopen.head(root)).toEqual(previous);
    expect(reopen.agentsOf(root)).toEqual([]);
    const base = reopen.feedWindow({ conversationId: root, skeleton: true });
    expect(base.tools).toEqual([]);
    expect(base.agents.map(agent => agent.agentId).sort()).toEqual([keyA, keyB]);
    const first = reopen.subagentPage(root, keyA);
    expect(first.tools).toHaveLength(SUBAGENT_PAGE_LIMIT);
    expect(first.olderCursor).toBeDefined();
    expect(() => reopen.subagentPage(root, keyB, first.olderCursor)).toThrow(/cursor belongs/);
    const older = reopen.subagentPage(root, keyA, first.olderCursor);
    expect(older.tools).toHaveLength(3);
    expect(older.tools.map(row => row.toolCallId)).toContain(`${childA}:legacy-0`);
    expect(reopen.subagentPage(root, keyB).tools.map(tool => tool.toolCallId)).toEqual([`${childB}:legacy-0`]);
  } finally { db.close(); rmSync(tmp, { recursive: true, force: true }); }
});

test("completed live run keeps its passive cards when the skeleton evicts tools", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const f = fixture(db);
    f.update(f.runTool(`${childA}:test`, "echo refresh"));
    f.finish();
    const state = installConversationV2Bootstrap(f.store.bootstrap(root));
    const bounded = boundConversationFeedState({ ...state, agents: new Map(), feedWindow: {
      mode: "latest", request: { conversationId: root, skeleton: true }, toolPages: {}, skeleton: true,
    } });
    expect(bounded.tools.size).toBe(0);
    expect(bounded.agents.get(keyA)).toMatchObject({ role: AGY_OBSERVED_CHILD_ROLE, status: "unknown" });
  } finally { db.close(); }
});

test("Agy config Cards show the three official references, without pretending any task ran or rendering management toggles", () => {
  const rosters = <WorkspaceFloatingCards hasActiveThread showAntigravityBuiltinReference />;
  const output = renderLocalized(rosters, "zh-CN");
  expect(output).toContain('aria-label="Agy 内置（官方参考）"');
  expect(output).not.toContain("agy-roster-group-title");
  expect(output).not.toContain(">Agy 内置（官方参考）<");
  expect(output).toContain("不代表当前版本或会话实际载入");
  for (const role of ["self", "research", "image-generator"]) expect(output).toContain(`>${role}<`);
  for (const role of ["default", "worker", "explorer", "Coder", "Reviewer", "browser"]) expect(output).not.toContain(`>${role}<`);
  expect(output).not.toContain("agy-roster-select");
  expect(output).not.toContain("workspace-subagent-run-item");
  expect(renderLocalized(<WorkspaceFloatingCards hasActiveThread />, "zh-CN")).not.toContain("Agy 内置");
});
