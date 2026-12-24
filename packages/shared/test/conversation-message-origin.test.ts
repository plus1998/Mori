import { expect, test } from "bun:test";
import { isConversationMessageOrigin } from "../src";

const validScheduled = {
  kind: "scheduled_message" as const,
  scheduleId: "sched_123",
  name: "Daily report",
};

const validSessionMinimal = {
  kind: "session_message" as const,
  busMessageId: "bus_1",
  fromConversationId: "thr_src",
  fromTitle: "Coordinator",
  delivery: "steer" as const,
};

const validSessionFull = {
  kind: "session_message" as const,
  busMessageId: "bus_2",
  fromConversationId: "thr_src",
  fromTitle: "Worker A",
  fromProject: "/Users/example/repo",
  delivery: "queue" as const,
  replyTo: "bus_1",
  metaKind: "status_update",
};

test("accepts valid scheduled_message origins", () => {
  expect(isConversationMessageOrigin(validScheduled)).toBe(true);
  expect(
    isConversationMessageOrigin({
      kind: "scheduled_message",
      scheduleId: "a".repeat(200),
      name: "b".repeat(200),
    }),
  ).toBe(true);
});

test("rejects invalid scheduled_message origins", () => {
  expect(isConversationMessageOrigin({ kind: "scheduled_message", scheduleId: "sched_1" })).toBe(false);
  expect(isConversationMessageOrigin({ kind: "scheduled_message", name: "Daily" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, scheduleId: "" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, scheduleId: "   " })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, scheduleId: "a".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, name: "   " })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, name: "b".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, scheduleId: 123 })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, name: null })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, extra: "nope" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validScheduled, busMessageId: "bus_1" })).toBe(false);
});

test("accepts valid session_message origins", () => {
  expect(isConversationMessageOrigin(validSessionMinimal)).toBe(true);
  expect(isConversationMessageOrigin(validSessionFull)).toBe(true);
  expect(
    isConversationMessageOrigin({
      kind: "session_message",
      busMessageId: "m".repeat(200),
      fromConversationId: "c".repeat(200),
      fromTitle: "t".repeat(200),
      fromProject: "p".repeat(4096),
      delivery: "queue",
      replyTo: "r".repeat(200),
      metaKind: "k".repeat(200),
    }),
  ).toBe(true);
});

test("rejects session_message origins with missing required fields or invalid delivery", () => {
  expect(
    isConversationMessageOrigin({
      kind: "session_message",
      fromConversationId: "thr_src",
      fromTitle: "Coordinator",
      delivery: "steer",
    }),
  ).toBe(false);
  expect(
    isConversationMessageOrigin({
      kind: "session_message",
      busMessageId: "bus_1",
      fromTitle: "Coordinator",
      delivery: "steer",
    }),
  ).toBe(false);
  expect(
    isConversationMessageOrigin({
      kind: "session_message",
      busMessageId: "bus_1",
      fromConversationId: "thr_src",
      delivery: "steer",
    }),
  ).toBe(false);
  expect(
    isConversationMessageOrigin({
      kind: "session_message",
      busMessageId: "bus_1",
      fromConversationId: "thr_src",
      fromTitle: "Coordinator",
    }),
  ).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, delivery: "log_only" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, delivery: "invalid" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, delivery: 1 })).toBe(false);
});

test("rejects session_message origins with bad types, blank strings, overlong fields, or extra keys", () => {
  expect(isConversationMessageOrigin({ ...validSessionMinimal, busMessageId: "   " })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, busMessageId: "m".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, busMessageId: 42 })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromConversationId: "" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromConversationId: "c".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromTitle: "  " })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromTitle: "t".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromProject: "" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromProject: "p".repeat(4097) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, fromProject: null })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, replyTo: "   " })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, replyTo: "r".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, replyTo: false })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, metaKind: "" })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, metaKind: "k".repeat(201) })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, metaKind: {} })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, extra: true })).toBe(false);
  expect(isConversationMessageOrigin({ ...validSessionMinimal, scheduleId: "sched_1" })).toBe(false);
});

test("rejects non-object and unknown-kind origin values", () => {
  expect(isConversationMessageOrigin(null)).toBe(false);
  expect(isConversationMessageOrigin(undefined)).toBe(false);
  expect(isConversationMessageOrigin("scheduled_message")).toBe(false);
  expect(isConversationMessageOrigin([])).toBe(false);
  expect(isConversationMessageOrigin({})).toBe(false);
  expect(isConversationMessageOrigin({ kind: "unknown" })).toBe(false);
});
