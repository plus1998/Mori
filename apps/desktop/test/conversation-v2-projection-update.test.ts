import { expect, test } from "bun:test";
import { stableHash, type ConversationSyncEffect, type ConversationSyncPage } from "@eco/shared";
import { loadConversationV2ProjectionUpdate } from "../src/renderer/conversation-v2-projection-update";
import {
  applyConversationV2Effects,
  installConversationV2Bootstrap,
  installConversationV2ProjectionExtras,
} from "../src/renderer/conversation-v2-renderer-state";

const initial = installConversationV2ProjectionExtras(
  installConversationV2Bootstrap({
    protocolVersion: 2,
    storeEpoch: "epoch",
    conversationId: "thread",
    snapshotSeq: 1,
    historyRevision: 0,
    messages: [],
    runs: [],
    turns: [],
    tools: [],
    hasOlder: false,
  }),
  {
    requestSpans: [
      {
        requestId: "req",
        status: "completed",
        startedAt: "2026-01-01T00:00:00Z",
        writingTool: { name: "mongo/find", since: "2026-01-01T00:00:01Z", phase: "dispatching" },
      },
    ],
  },
);

const tool = {
  type: "tool.summary.upsert",
  toolCall: {
    toolCallId: "call",
    conversationId: "thread",
    runId: "run",
    name: "mongo/find",
    status: "running",
    createdSeq: 2,
    versionSeq: 2,
  },
} as const;
const effects: ConversationSyncEffect[] = [
  { seq: 2, effectVersion: 1, effectHash: stableHash(tool), effect: tool },
];
const page: ConversationSyncPage = {
  protocolVersion: 2,
  conversationId: "thread",
  storeEpoch: "epoch",
  fromSeq: 2,
  throughSeq: 2,
  headSeq: 2,
  hasMore: false,
  effects,
};
const head = {
  protocolVersion: 2 as const,
  conversationId: "thread",
  storeEpoch: "epoch",
  lastSeq: 2,
  historyRevision: 0,
};
type Api = Parameters<typeof loadConversationV2ProjectionUpdate>[1];

test("releasing a Feed during an in-flight projection prevents further reads and publication", async () => {
  let release!: (value: { requestSpans: [] }) => void;
  let current = true;
  let heads = 0;
  const api = {
    conversationV2Projection: () => new Promise<{ requestSpans: [] }>(resolve => { release = resolve; }),
    conversationV2Head: async () => { heads++; return head; },
  } as unknown as Api;
  const loading = loadConversationV2ProjectionUpdate(initial, api, () => initial, () => current);
  current = false;
  release({ requestSpans: [] });
  await expect(loading).rejects.toMatchObject({ name: "AbortError" });
  expect(heads).toBe(0);
});

test("a history window scopes mutable panels and stays at its snapshot boundary", async () => {
  const state = { ...initial, feedWindow: { mode: "history" as const, request: { conversationId: "thread", beforeCursor: "cursor" }, toolPages: {} } };
  let scope: string[] | undefined;
  let heads = 0;
  const api = {
    conversationV2Projection: async (_id: string, requestIds?: string[]) => { scope = requestIds; return { requestSpans: [] }; },
    conversationV2Head: async () => { heads++; return head; },
  } as unknown as Api;
  const result = await loadConversationV2ProjectionUpdate(state, api);
  expect(scope).toEqual([]);
  expect(heads).toBe(0);
  expect(result.appliedSeq).toBe(initial.appliedSeq);
});

test("a cleared preparation status waits for its actual tool row before either is published", async () => {
  let release!: (value: ConversationSyncPage) => void;
  let reachedSync!: () => void;
  const syncing = new Promise<void>((resolve) => {
    reachedSync = resolve;
  });
  const order: string[] = [];
  const api = {
    async conversationV2Projection() {
      order.push("extras");
      return { requestSpans: [] };
    },
    async conversationV2Head() {
      order.push("head");
      return head;
    },
    async conversationV2Capabilities() {
      return { maxEvents: 512, maxBytes: 2 * 1024 * 1024 };
    },
    conversationV2Sync() {
      reachedSync();
      return new Promise<ConversationSyncPage>((resolve) => {
        release = resolve;
      });
    },
  } as Api;
  let published = false;
  const update = loadConversationV2ProjectionUpdate(initial, api).then((state) => {
    published = true;
    return state;
  });
  await syncing;
  expect(order).toEqual(["extras", "head"]);
  expect(published).toBe(false);
  expect(initial.projectionExtras?.requestSpans[0]?.writingTool).toBeDefined();
  release(page);
  const next = await update;
  expect(next.tools.get("call")?.status).toBe("running");
  expect(next.projectionExtras?.requestSpans).toEqual([]);
  expect(next.appliedSeq).toBe(2);
});

test("projection catch-up preserves a newer live cursor while reading the sync page", async () => {
  let latest = initial;
  const noop = { type: "noop", reason: "newer live receipt" } as const;
  const api = {
    async conversationV2Projection() {
      return { requestSpans: [] };
    },
    async conversationV2Head() {
      return head;
    },
    async conversationV2Capabilities() {
      return { maxEvents: 512, maxBytes: 1024 * 1024 };
    },
    async conversationV2Sync() {
      latest = applyConversationV2Effects(initial, [
        ...effects,
        { seq: 3, effectVersion: 1, effectHash: stableHash(noop), effect: noop },
      ]);
      return page;
    },
  } as Api;
  const next = await loadConversationV2ProjectionUpdate(initial, api, () => latest);
  expect(next.appliedSeq).toBe(3);
  expect(next.tools.get("call")?.status).toBe("running");
});

test("projection updates reject another epoch instead of swapping out the current status", async () => {
  const api = {
    async conversationV2Projection() {
      return { requestSpans: [] };
    },
    async conversationV2Head() {
      return { ...head, storeEpoch: "another" };
    },
  } as Api;
  await expect(loadConversationV2ProjectionUpdate(initial, api)).rejects.toThrow("invalid stream boundary");
  expect(initial.projectionExtras?.requestSpans[0]?.writingTool).toBeDefined();
});

test("projection catch-up retries an oversized single sync effect then resumes batched syncing", async () => {
  const noop3 = { type: "noop", reason: "after oversized" } as const;
  const calls: Array<{ afterSeq: number; maxEvents: number; maxBytes: number }> = [];
  const api = {
    async conversationV2Projection() {
      return { requestSpans: [] };
    },
    async conversationV2Head() {
      return { ...head, lastSeq: 3 };
    },
    async conversationV2Capabilities() {
      return { maxEvents: 200, maxBytes: 512 * 1024 };
    },
    async conversationV2Sync(request: { afterSeq: number; maxEvents: number; maxBytes: number }) {
      calls.push({
        afterSeq: request.afterSeq,
        maxEvents: request.maxEvents,
        maxBytes: request.maxBytes,
      });
      if (request.afterSeq === 1 && request.maxBytes <= 512 * 1024) {
        const error = new Error("The first sync effect exceeds maxBytes.") as Error & {
          code?: string;
          data?: Record<string, unknown>;
        };
        error.code = "payload_too_large";
        error.data = { seq: 2, requiredBytes: 700_000, maxAllowedBytes: 8 * 1024 * 1024 };
        throw error;
      }
      if (request.afterSeq === 1) {
        return {
          ...page,
          headSeq: 3,
          throughSeq: 2,
          hasMore: true,
        };
      }
      return {
        protocolVersion: 2,
        storeEpoch: "epoch",
        conversationId: "thread",
        fromSeq: 3,
        throughSeq: 3,
        headSeq: 3,
        hasMore: false,
        effects: [{ seq: 3, effectVersion: 1, effectHash: stableHash(noop3), effect: noop3 }],
      };
    },
  } as Api;
  const next = await loadConversationV2ProjectionUpdate(initial, api);
  expect(next.appliedSeq).toBe(3);
  expect(calls).toEqual([
    { afterSeq: 1, maxEvents: 200, maxBytes: 512 * 1024 },
    { afterSeq: 1, maxEvents: 1, maxBytes: 700_000 },
    { afterSeq: 2, maxEvents: 200, maxBytes: 512 * 1024 },
  ]);
});
