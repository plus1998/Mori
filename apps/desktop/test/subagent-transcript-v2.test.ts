import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { estimateConversationBytes, type ConversationEventInput } from "@eco/shared";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { FEED_PAGE_BYTES, SUBAGENT_PAGE_LIMIT } from "../src/shared/conversation-feed-window";
import { buildConversationV2OnlyProjection, conversationV2SubagentPageTimeline, subagentCardVisibleRows } from "../src/renderer/ActivityLogView";
import { installConversationV2Bootstrap } from "../src/renderer/conversation-v2-renderer-state";
import { boundConversationFeedState } from "../src/renderer/conversation-v2-feed-window-state";

const t = "2026-12-18T03:29:00Z";
const sealed = "gAAAA" + "SEALED_BLOB_NOT_A_REPLY".repeat(8) + "=";
function writer(store: ConversationV2Store, conversationId: string) {
  let seq = 0;
  return (data: Pick<ConversationEventInput, "type" | "payload"> & Partial<ConversationEventInput>) => {
    return store.appendRuntime({
      conversationId, eventId: `${conversationId}-${++seq}`, turnId: `${conversationId}-turn`, runId: `${conversationId}-run`,
      occurredAt: new Date(Date.parse(t) + seq * 1000).toISOString(), ...data,
    });
  };
}

for (const core of ["pi", "claude", "codex-login", "codex-api"] as const) {
  test(`${core} keeps parent distinct and recovers sibling-isolated finished details across SQLite reopen`, () => {
    const dir = mkdtempSync(join(tmpdir(), "mori-child-page-v2-"));
    const path = join(dir, "synthetic.sqlite");
    let db = new DatabaseSync(path);
    try {
      let store = new ConversationV2Store(db);
      store.initialize();
      const id = `workspace-${core}`;
      const a = `${id}-child-a`, b = `${id}-child-b`, c = `${id}-child-c`;
      const append = writer(store, id);
      const reply = (key: string) => `${core} subagent ${key} independent answer`;
      append({ type: "run.started", payload: { status: "running" } });
      append({ type: "message.created", messageId: `${id}-user`, payload: { role: "user", body: "A safe synthetic task." } });
      for (const [key, instance] of [["a", a], ["b", b], ["c", c]] as const) {
        append({
          type: "agent.started", agentId: "same-native-role", agentInstanceId: instance,
          payload: { role: "explore", kind: "subagent", status: "active", delegationPrompt: key === "a" ? sealed : "A safe task." },
        });
      }
      for (let n = 0; n < SUBAGENT_PAGE_LIMIT + 2; n++) {
        append({
          type: "message.created", messageId: `${id}-a-${n}`, agentId: "same-native-role", agentInstanceId: a,
          payload: { role: "assistant", channel: "answer", body: `historic child A line ${n}`, status: "final" },
        });
      }
      append({ type: "message.created", messageId: `${id}-opaque`, agentId: "same-native-role", agentInstanceId: a,
        payload: { role: "user", body: sealed, status: "final" } });
      append({ type: "tool.started", toolCallId: `${id}-a-tool`, agentId: "same-native-role", agentInstanceId: a,
        payload: { name: "Read", input: { file_path: "scratch.txt" } } });
      append({ type: "tool.completed", toolCallId: `${id}-a-tool`, agentId: "same-native-role", agentInstanceId: a,
        payload: { output: "scratch fixture" } });
      append({ type: "detail.upserted", agentId: "same-native-role", agentInstanceId: a,
        payload: { itemId: `${id}-a-detail`, detailType: "clarification.requested", content: "synthetic detail" } });
      for (const [key, instance] of [["a", a], ["b", b]] as const) {
        append({ type: "message.created", messageId: `${id}-${key}-reply`, agentId: "same-native-role", agentInstanceId: instance,
          payload: { role: "assistant", body: reply(key), status: "final" } });
        append({ type: "agent.completed", agentId: "same-native-role", agentInstanceId: instance, payload: { status: "completed" } });
      }
      append({ type: "agent.completed", agentId: "same-native-role", agentInstanceId: c, payload: { status: "abandoned" } });
      append({ type: "message.created", messageId: `${id}-main`,
        payload: { role: "assistant", body: "PARENT ONLY", status: "final" } });
      append({ type: "run.completed", payload: {} });

      const other = writer(store, "other-workspace");
      other({ type: "run.started", payload: {} });
      other({ type: "message.created", messageId: `${id}-other-answer`,
        payload: { role: "assistant", body: "ANOTHER WORKSPACE", status: "final" } });

      const head = store.head(id);
      // Prove a saved event store from before the read-path change opens without rewriting events.
      db.close();
      db = new DatabaseSync(path);
      store = new ConversationV2Store(db);
      store.initialize();
      expect(store.head(id)).toEqual(head);
      const snapshot = store.feedWindow({ conversationId: id, skeleton: true });
      expect(snapshot.messages.map(row => row.body)).toEqual(["A safe synthetic task.", "PARENT ONLY"]);
      const bounded = boundConversationFeedState({ ...installConversationV2Bootstrap(store.bootstrap(id)),
        feedWindow: { mode: "latest", request: { conversationId: id, skeleton: true }, toolPages: {}, skeleton: true } });
      expect([...bounded.messages.values()].filter(row => row.role === "assistant").map(row => row.body)).toEqual(["PARENT ONLY"]);
      const projection = buildConversationV2OnlyProjection(installConversationV2Bootstrap(snapshot));
      expect(projection.agents.filter(row => row.kind === "subagent").map(row => row.agentInstanceId).sort()).toEqual([a, b, c]);
      const latest = store.subagentPage(id, a);
      expect(latest.olderCursor).toBeDefined();
      expect(latest.messages.some(m => m.body === reply("a"))).toBe(true);
      expect(latest.messages.every(m => m.agentInstanceId === a && m.agentId === a)).toBe(true);
      expect(latest.tools.map(tool => tool.toolCallId)).toEqual([`${id}-a-tool`]);
      expect(latest.details.map(detail => detail.itemId)).toEqual([`${id}-a-detail`]);
      expect(store.subagentPage(id, b).messages.map(m => m.body)).toEqual([reply("b")]);
      expect(store.subagentPage(id, c).messages).toEqual([]);
      expect(() => store.subagentPage(id, b, latest.olderCursor)).toThrow(/cursor belongs/);
      expect(() => store.subagentPage("other-workspace", a, latest.olderCursor)).toThrow(/not in this conversation/);
      expect(() => store.subagentPage(id, "same-native-role")).toThrow(/not in this conversation/);
      const older = store.subagentPage(id, a, latest.olderCursor);
      expect(older.messages.some(m => m.body === "historic child A line 0")).toBe(true);
      const pageIds = new Set(latest.messages.map(m => m.messageId));
      expect(older.messages.some(m => pageIds.has(m.messageId))).toBe(false);
      const projectionAgent = projection.agents.find(agent => agent.agentInstanceId === a)!;
      const view = subagentCardVisibleRows({ ...projectionAgent, timeline: conversationV2SubagentPageTimeline(latest, t) });
      expect(JSON.stringify(view)).toContain(reply("a"));
      expect(JSON.stringify(view)).not.toContain(reply("b"));
      expect(JSON.stringify(view)).not.toContain(sealed);
      expect(JSON.stringify(view)).not.toContain("PARENT ONLY");
      expect(JSON.stringify(view)).not.toContain("ANOTHER WORKSPACE");
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  });
}


test("oversized child message and detail make progress, and full text can be read in bounded Unicode chunks", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    const id = "long-page", instance = "owner", agent = "reviewer";
    const write = writer(store, id);
    write({ type: "run.started", payload: {} });
    for (const agentInstanceId of [instance, "sibling"]) {
      write({ type: "agent.started", agentId: agent, agentInstanceId,
        payload: { role: "explore", kind: "subagent", status: "active" } });
    }
    const child = (input: Parameters<typeof write>[0]) =>
      write({ ...input, agentId: agent, agentInstanceId: instance });
    const longMessage = "a".repeat(32 * 1024 - 1) + "😀" + "回复：\n".repeat(95_000);
    const longDetail = "细节\n".repeat(95_000);
    child({ type: "message.created", messageId: "short", payload: { role: "assistant", body: "earliest" } });
    child({ type: "message.created", messageId: "long-message", payload: { role: "assistant", body: longMessage } });
    child({ type: "detail.upserted", payload: { itemId: "long-detail", detailType: "clarification.requested", content: longDetail } });
    child({ type: "message.created", messageId: "opaque", payload: { role: "user", body: "gAAAA" + "z".repeat(550_000) } });

    const latest = store.subagentPage(id, instance);
    expect(latest.oversized?.[0]).toMatchObject({ kind: "message" });
    expect(latest.oversized?.[0]?.textCursor).toBeUndefined();
    expect(latest.olderCursor).toBeDefined();
    const detail = store.subagentPage(id, instance, latest.olderCursor);
    expect(detail.oversized?.[0]?.kind).toBe("detail");
    expect(typeof detail.oversized?.[0]?.textCursor).toBe("string");
    const message = store.subagentPage(id, instance, detail.olderCursor);
    expect(message.oversized?.[0]?.kind).toBe("message");
    expect(typeof message.oversized?.[0]?.textCursor).toBe("string");
    expect(message.messages.map(row => row.body)).toContain("earliest");
    for (const page of [latest, detail, message]) {
      expect(estimateConversationBytes(page)).toBeLessThan(FEED_PAGE_BYTES);
    }
    for (const [page, expected] of [[detail, longDetail], [message, longMessage]] as const) {
      const first = page.oversized?.[0]?.textCursor!;
      expect(typeof first).toBe("string");
      expect(() => store.subagentTextChunk(id, "sibling", first)).toThrow(/another detail/);
      expect(() => store.subagentPage(id, instance, first)).toThrow(/belongs/);
      let next: string | undefined = first;
      const parts: string[] = [];
      while (next && parts.length < 100) {
        const chunk = store.subagentTextChunk(id, instance, next);
        expect(estimateConversationBytes(chunk)).toBeLessThan(FEED_PAGE_BYTES);
        expect(chunk.text.charCodeAt(chunk.text.length - 1) >= 0xd800 && chunk.text.charCodeAt(chunk.text.length - 1) <= 0xdbff).toBe(false);
        parts.push(chunk.text);
        next = chunk.nextCursor;
      }
      expect(next).toBeUndefined();
      expect(parts.join("")).toBe(expected);
    }
    const previous = message.oversized?.[0]?.textCursor!;
    child({ type: "message.finalized", messageId: "long-message", payload: { status: "final" } });
    expect(() => store.subagentTextChunk(id, instance, previous)).toThrow(/stale/);
  } finally { db.close(); }
});
