import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { stableHash } from "@eco/shared";
import { createElement } from "react";
import { prepareAcceptedConversationV2MessageFinalization } from "../src/main/conversation-v2-accepted-finalization";
import { appendProviderEventToConversationV2 } from "../src/main/conversation-v2-provider-events";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { ActivityLogView, buildConversationV2OnlyProjection } from "../src/renderer/ActivityLogView";
import {
  applyConversationV2Effects,
  installConversationV2Bootstrap,
} from "../src/renderer/conversation-v2-renderer-state";
import type { ThreadRunEvent } from "../src/shared/thread-run-events";
import { renderLocalized } from "./i18n-test";

const start = "2026-10-16T00:00:00.000Z";
const firstContent = "2026-10-16T00:00:02.000Z";
const end = "2026-10-16T00:00:08.000Z";
const conversationId = "thinking_timing";

function thinkingEvent(final: boolean): ThreadRunEvent {
  return {
    id: final ? "thinking-final" : "thinking-delta",
    threadId: conversationId,
    sequence: final ? 2 : 1,
    eventType: final ? "thinking.final" : "thinking.delta",
    scope: "main",
    streamState: final ? "finalized" : "streaming",
    role: "thinking",
    message: final ? "完整的思考正文" : "完整的",
    streamKey: "thinking-block",
    runAttemptId: "run_1",
    observedAt: final ? end : firstContent,
    metadata: { thinkingStartedAt: start },
  };
}

function renderFeed(store: ConversationV2Store) {
  return renderLocalized(
    createElement(ActivityLogView, {
      conversationV2: installConversationV2Bootstrap(store.bootstrap(conversationId)),
      thinkingDisplayMode: "collapsed",
    }),
    "zh-CN",
  );
}

test("direct Codex delivery keeps the user above the running heading when confirmation arrives late", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db, { now: () => start });
    store.initialize();
    const prompt = "检查这两个改动";
    const { messageId } = store.sendMessage({
      principalId: "desktop-local", conversationId, clientCommandId: "direct", text: prompt,
    });
    store.appendRuntime({
      conversationId, eventId: "started", type: "run.started", turnId: "run_1", runId: "run_1",
      occurredAt: firstContent, payload: {},
    });
    const waiting = installConversationV2Bootstrap(store.bootstrap(conversationId));
    const commit = await prepareAcceptedConversationV2MessageFinalization({
      store, conversationId, messageIds: [messageId], deliveryKind: "direct",
      resolveAttachments: async () => [], createPreviews: () => [],
    });
    expect(store.getMessage(conversationId, messageId)?.status).toBe("queued");
    commit(end);
    const live = applyConversationV2Effects(
      waiting, store.sync(conversationId, waiting.storeEpoch, waiting.appliedSeq).effects,
    );
    store.rebuildReadModels(conversationId);
    for (const conversationV2 of [live, installConversationV2Bootstrap(store.bootstrap(conversationId))]) {
      const html = renderLocalized(createElement(ActivityLogView, { conversationV2 }), "zh-CN");
      expect(html).toContain(prompt);
      expect(html.indexOf(prompt)).toBeLessThan(html.indexOf("处理中"));
      expect(html.indexOf("处理中")).toBeLessThan(html.indexOf("正在思考"));
      expect(conversationV2.runs.get("run_1")?.startedAt).toBe(firstContent);
    }
  } finally {
    db.close();
  }
});

test("Mori shows its opening prompt before the run heading and uses one live status row", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    const conversationId = "mori-feed";
    const turnId = "mori-run-example";
    const messageId = "mori-user-example";
    const prompt = "检查余额";
    store.appendRuntime({
      conversationId, eventId: "previous-prompt", type: "message.created", messageId: "previous",
      occurredAt: "2026-10-15T00:00:00.000Z", payload: { role: "user", status: "final", body: "你好" },
    });
    store.sendMessage({
      principalId: "mori-assistant", conversationId, clientCommandId: "example", messageId, turnId, text: prompt,
    });
    // Reproduce the event order already written by earlier Mori versions.
    store.appendBatch([
      { conversationId, eventId: "started", type: "run.started", turnId, runId: turnId, occurredAt: start, payload: {} },
      { conversationId, eventId: "delivered", type: "message.finalized", turnId, messageId, occurredAt: firstContent, payload: {} },
    ]);
    const render = () =>
      renderLocalized(createElement(ActivityLogView, {
        conversationV2: installConversationV2Bootstrap(store.bootstrap(conversationId)),
      }), "zh-CN");
    const waiting = render();
    expect(waiting.match(/role="status"/g)).toHaveLength(1);
    expect(waiting.match(/class="run-log-turn-status"/g)).toHaveLength(1);
    expect(waiting.indexOf(prompt)).toBeLessThan(waiting.indexOf('class="run-log-turn-status"'));
    expect(waiting.indexOf('class="run-log-turn-status"')).toBeLessThan(waiting.indexOf("正在思考"));
    expect(waiting).not.toContain("run-log-thinking-spinner");

    store.appendBatch([
      { conversationId, eventId: "skill-started", type: "tool.started", turnId, runId: turnId, toolCallId: "skill", occurredAt: firstContent, payload: { name: "mori_read_skill" } },
      { conversationId, eventId: "skill-completed", type: "tool.completed", turnId, runId: turnId, toolCallId: "skill", occurredAt: end, payload: { name: "mori_read_skill" } },
    ]);
    const afterTool = render();
    expect(afterTool).toContain("读取了技能");
    expect(afterTool).not.toContain("run-log-active-tail");

    store.appendRuntime({
      conversationId, eventId: "answer", type: "message.created", turnId, runId: turnId, messageId: "answer",
      occurredAt: end, payload: { role: "assistant", channel: "answer", status: "final", body: "余额已查到" },
    });
    const replying = render();
    expect(replying.match(/class="run-log-turn-status"/g)).toHaveLength(1);
    expect(replying.indexOf(prompt)).toBeLessThan(replying.indexOf('class="run-log-turn-status"'));
    expect(replying).not.toContain("run-log-active-tail");
    store.appendRuntime({
      conversationId, eventId: "completed", type: "run.completed", turnId, runId: turnId, occurredAt: end, payload: {},
    });
    const completed = render();
    expect(completed).not.toContain("run-log-active-tail");
    expect(completed).toContain("余额已查到");
    expect(completed.indexOf(prompt)).toBeLessThan(completed.indexOf('class="run-log-turn-status"'));
  } finally {
    db.close();
  }
});

test("thinking duration survives provider conversion, live sync, reload and read-model replay", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    appendProviderEventToConversationV2(store, thinkingEvent(false));
    const streaming = installConversationV2Bootstrap(store.bootstrap(conversationId));
    expect([...streaming.messages.values()][0]?.startedAt).toBe(start);
    appendProviderEventToConversationV2(store, thinkingEvent(true));
    const completed = applyConversationV2Effects(
      streaming,
      store.sync(conversationId, streaming.storeEpoch, streaming.appliedSeq).effects,
    );
    const item = buildConversationV2OnlyProjection(completed).timeline[0];
    expect(item?.metadata?.thinkingStartedAt).toBe(start);
    expect(item?.at).toBe(end);
    expect(
      renderLocalized(
        createElement(ActivityLogView, { conversationV2: completed, thinkingDisplayMode: "collapsed" }),
        "zh-CN",
      ),
    ).toContain('已思考<span class="run-log-thinking-elapsed">8s</span>');
    expect(renderFeed(store)).toContain('已思考<span class="run-log-thinking-elapsed">8s</span>');
    store.rebuildReadModels(conversationId);
    expect(renderFeed(store)).toContain('已思考<span class="run-log-thinking-elapsed">8s</span>');
    store.validateIntegrity(conversationId);
  } finally {
    db.close();
  }
});

test("old databases recover the recorded thinking interval without changing event or effect hashes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    store.append({
      conversationId,
      eventId: "created",
      type: "message.created",
      messageId: "thinking",
      turnId: "turn",
      occurredAt: firstContent,
      payload: { role: "assistant", channel: "thinking", body: "思考正文", status: "streaming" },
    });
    store.append({
      conversationId,
      eventId: "finalized",
      type: "message.finalized",
      messageId: "thinking",
      turnId: "turn",
      occurredAt: end,
      payload: { status: "final" },
    });
    const rows = db.prepare("SELECT seq, effect_json FROM conversation_sync_effects_v2").all() as {
      seq: number;
      effect_json: string;
    }[];
    for (const row of rows) {
      const effect = JSON.parse(row.effect_json);
      if (effect.type !== "message.create") continue;
      delete effect.message.startedAt;
      db.prepare(
        "UPDATE conversation_sync_effects_v2 SET effect_json = ?, effect_hash = ? WHERE seq = ?",
      ).run(JSON.stringify(effect), stableHash(effect), row.seq);
    }
    db.exec("ALTER TABLE conversation_messages_v2 DROP COLUMN started_at");
    const hashes = db.prepare("SELECT effect_hash FROM conversation_sync_effects_v2 ORDER BY seq").all();
    const reopened = new ConversationV2Store(db);
    reopened.initialize();
    expect(reopened.getMessage(conversationId, "thinking")?.startedAt).toBe(firstContent);
    expect(renderFeed(reopened)).toContain('已思考<span class="run-log-thinking-elapsed">6s</span>');
    expect(db.prepare("SELECT effect_hash FROM conversation_sync_effects_v2 ORDER BY seq").all()).toEqual(
      hashes,
    );
    reopened.validateIntegrity(conversationId);
    const empty = installConversationV2Bootstrap({
      ...reopened.bootstrap(conversationId),
      messages: [],
      snapshotSeq: 0,
      runs: [],
      turns: [],
    });
    const synced = applyConversationV2Effects(
      empty,
      reopened.sync(conversationId, empty.storeEpoch, 0).effects,
    );
    expect([...synced.messages.values()][0]?.startedAt).toBe(firstContent);
  } finally {
    db.close();
  }
});

test("a final-only thinking message without recorded start does not borrow the request duration", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    appendProviderEventToConversationV2(store, { ...thinkingEvent(true), metadata: {} });
    const state = installConversationV2Bootstrap(store.bootstrap(conversationId));
    const row = buildConversationV2OnlyProjection(state).timeline[0];
    expect(row?.metadata?.thinkingStartedAt).toBe(end);
    const markup = renderFeed(store);
    expect(markup).toContain("已思考");
    expect(markup).not.toContain("run-log-thinking-elapsed");
  } finally {
    db.close();
  }
});
