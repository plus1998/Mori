import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { DatabaseSync } from "node:sqlite";
import { ProjectSubagentSettingsStore } from "../src/main/project-subagent-settings-store";
import { SchedulingService } from "../src/main/scheduling-service";
import { SchedulingStore } from "../src/main/scheduling-store";
import type { ScheduleCreateInput } from "../src/shared/scheduling";
import type { ThreadRuntimeConfig } from "../src/shared/thread-runtime-config";
import {
  assertSubagentDraftBinding, isOriginalScheduledSubagentMessage, parseSubagentDraft,
} from "../src/main/thread-subagent-draft";

const binding = "a".repeat(64);
const draftId = "8d9448a1-6b45-4e32-9c56-23cb209a2225";
const selection = { draftId, projectRevision: 1, binding, roles: [] as import("../src/shared/project-subagent-config").ProjectSubagentRole[] };

test("an explicit empty draft differs from inheriting the project defaults", () => {
  expect(parseSubagentDraft(selection)).toEqual(selection);
  expect(() => parseSubagentDraft(undefined)).toThrow("配置无效");
  expect(() => parseSubagentDraft({ ...selection, roles: null })).toThrow("配置无效");
});

test("only a bounded, versioned draft selection is accepted", () => {
  for (const payload of [
    { ...selection, draftId: "not-a-draft" }, { ...selection, binding: "binding" },
    { ...selection, projectRevision: -1 }, { ...selection, projectRevision: 1.5 },
    { ...selection, threadId: "existing-thread" },
    { ...selection, roles: [{ roleId: "agent/reviewer", enabled: true }] },
  ]) expect(() => parseSubagentDraft(payload)).toThrow("配置无效");
});

test("the exact project revision and model/role binding must both still match", () => {
  expect(() => assertSubagentDraftBinding(selection, 1, binding)).not.toThrow();
  expect(() => assertSubagentDraftBinding(selection, 2, binding)).toThrow("已变化");
  expect(() => assertSubagentDraftBinding(selection, 1, "b".repeat(64))).toThrow("已变化");
});

test("only the original scheduled first user message can use its scoped roster", () => {
  const first = { messageId: "first-message", origin: { kind: "scheduled_message", scheduleId: "original", name: "Test" } as const };
  const accepted = [first.messageId];
  expect(isOriginalScheduledSubagentMessage("original", accepted, [first], false)).toBeTrue();
  expect(isOriginalScheduledSubagentMessage("another", accepted, [first], false)).toBeFalse();
  expect(isOriginalScheduledSubagentMessage("original", ["different"], [first], false)).toBeFalse();
  expect(isOriginalScheduledSubagentMessage("original", accepted, [first], true)).toBeFalse();
  expect(isOriginalScheduledSubagentMessage("original", accepted, [{ ...first, isDeleted: true }], false)).toBeFalse();
  expect(isOriginalScheduledSubagentMessage("original", accepted, [{ messageId: first.messageId }], false)).toBeFalse();
  expect(isOriginalScheduledSubagentMessage("original", [...accepted, "also"], [first], false)).toBeFalse();
  expect(isOriginalScheduledSubagentMessage("original", accepted, [first, { messageId: "manual" }], false)).toBeFalse();
});

test("the scheduled first-turn proof is transaction scoped, durable, and consumable only once", () => {
  const db = new Database(":memory:");
  const store = new ProjectSubagentSettingsStore(db as unknown as DatabaseSync);
  store.initialize();
  const launch = { threadId: "thread-a", scheduleId: "scheduled-a", rosterRevision: 1, mainBinding: binding };
  try {
    db.exec("BEGIN IMMEDIATE");
    store.saveScheduledDraftLaunch(launch);
    db.exec("ROLLBACK");
    expect(store.getScheduledDraftLaunch(launch.threadId)).toBeUndefined();
    store.saveScheduledDraftLaunch(launch);
    const reopened = new ProjectSubagentSettingsStore(db as unknown as DatabaseSync);
    reopened.initialize();
    expect(reopened.getScheduledDraftLaunch(launch.threadId)).toEqual({ ...launch, messageId: null });
    expect(reopened.consumeScheduledDraftLaunch(launch)).toBeFalse();
    reopened.bindScheduledDraftMessage(launch.threadId, "scheduled-b", "unexpected");
    reopened.bindScheduledDraftMessage(launch.threadId, launch.scheduleId, "first-message");
    reopened.bindScheduledDraftMessage(launch.threadId, launch.scheduleId, "second-message");
    const bound = { ...launch, messageId: "first-message" };
    expect(reopened.getScheduledDraftLaunch(launch.threadId)).toEqual(bound);
    expect(reopened.getScheduledDraftLaunch("thread-b")).toBeUndefined();
    expect(reopened.consumeScheduledDraftLaunch({ ...bound, rosterRevision: 2 })).toBeFalse();
    expect(reopened.consumeScheduledDraftLaunch({ ...bound, scheduleId: "scheduled-b" })).toBeFalse();
    expect(reopened.consumeScheduledDraftLaunch({ ...bound, messageId: "second-message" })).toBeFalse();
    expect(reopened.consumeScheduledDraftLaunch(bound)).toBeTrue();
    expect(reopened.consumeScheduledDraftLaunch(bound)).toBeFalse();
    reopened.saveScheduledDraftLaunch(launch);
    reopened.deleteScheduledDraftLaunch(launch.threadId);
    expect(reopened.getScheduledDraftLaunch(launch.threadId)).toBeUndefined();
  } finally { db.close(); }
});

test("repinning the same schedule draft preserves its receipt but a changed roster does not", () => {
  const store = new SchedulingStore(":memory:");
  const now = Date.parse("2026-12-18T00:00:00.000Z");
  const service = new SchedulingService(store, {
    inheritProfile() { throw new Error("fixture uses a new conversation"); },
    assertThread() { throw new Error("fixture uses a new conversation"); },
    validateProfile() {},
    createThreadWithSchedule(definition, key) { store.insert(definition, key); },
    canDispatch: () => false,
    dispatch: async () => { throw new Error("fixture never dispatches"); },
    inspect: () => ({ status: "failed" }),
    onChanged() {},
    onError(error) { throw error; },
  }, () => now);
  function makeRequest(resolvedAt: string, roles = selection.roles): ScheduleCreateInput {
    return {
      kind: "session_message", threadId: "scheduled-thread", requestId: "same-user-attempt",
      name: "First timed message", prompt: "fixture",
      trigger: { type: "at", at: new Date(now + 60_000).toISOString() },
      newThread: {
        workspacePath: "/test/project",
        draftSubagents: { ...selection, roles },
        executionProfile: { coreKind: "pi",
          runtimeConfig: { resolvedOrchestrationSnapshot: { resolvedAt } } as ThreadRuntimeConfig },
      },
    };
  }
  try {
    const first = service.create(makeRequest("2026-12-18T00:00:00.001Z"));
    expect(service.create(makeRequest("2026-12-18T00:00:00.500Z")).id).toBe(first.id);
    expect(() => service.create(makeRequest("2026-12-18T00:00:00.500Z", [{
      roleId: "fixture/reviewer", enabled: true, selection: { mode: "follow-main" },
    }]))).toThrow("另一份定时配置");
    expect(store.list()).toHaveLength(1);
  } finally { store.close(); }
});
