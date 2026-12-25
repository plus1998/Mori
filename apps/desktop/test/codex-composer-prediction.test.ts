import { describe, expect, test } from "bun:test";
import { CODEX_JSON_RPC_METHOD_NOT_FOUND } from "@eco/runtime/codex-app-server-client";
import {
  COMPOSER_PREDICTION_MAX_LENGTH,
  COMPOSER_PREDICTION_TURN_TRIGGER,
  CodexComposerPredictionController,
  parseComposerPredictionText,
} from "../src/main/codex-composer-prediction";
import type { ComposerPredictionUpdateEvent } from "../src/shared/ipc";

describe("parseComposerPredictionText", () => {
  test("parses valid suggestion string, trims whitespace, and collapses newlines", () => {
    expect(parseComposerPredictionText('{"suggestion":"  Run the tests now  "}')).toEqual({
      ok: true,
      suggestion: "Run the tests now",
    });
    expect(parseComposerPredictionText('{"suggestion":"Run tests\\n  and check logs"}')).toEqual({
      ok: true,
      suggestion: "Run tests and check logs",
    });
  });

  test("treats null, empty string, and whitespace-only suggestion as no suggestion", () => {
    expect(parseComposerPredictionText(null)).toEqual({ ok: true, suggestion: null });
    expect(parseComposerPredictionText(undefined)).toEqual({ ok: true, suggestion: null });
    expect(parseComposerPredictionText("   ")).toEqual({ ok: true, suggestion: null });
    expect(parseComposerPredictionText('{"suggestion":null}')).toEqual({
      ok: true,
      suggestion: null,
    });
    expect(parseComposerPredictionText('{"suggestion":"   "}')).toEqual({
      ok: true,
      suggestion: null,
    });
  });

  test("rejects non-string raw text, non-JSON, markdown fences, missing field, wrong type, and overly long text", () => {
    expect(parseComposerPredictionText(123)).toMatchObject({
      ok: false,
      reason: "Prediction response text is not a string.",
    });
    expect(parseComposerPredictionText({ suggestion: "hi" })).toMatchObject({
      ok: false,
      reason: "Prediction response text is not a string.",
    });
    expect(parseComposerPredictionText("Run the tests")).toMatchObject({ ok: false });
    expect(parseComposerPredictionText('```json\n{"suggestion":"hi"}\n```')).toMatchObject({
      ok: false,
    });
    expect(parseComposerPredictionText('{"text":"hi"}')).toMatchObject({ ok: false });
    expect(parseComposerPredictionText('{"suggestion":123}')).toMatchObject({ ok: false });
    const tooLong = "a".repeat(COMPOSER_PREDICTION_MAX_LENGTH + 1);
    expect(parseComposerPredictionText(JSON.stringify({ suggestion: tooLong }))).toMatchObject({
      ok: false,
    });
  });
});

describe("CodexComposerPredictionController", () => {
  test("schedules thread/sample and emits parsed suggestion", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const calls: Array<{ method: string; params: unknown; trackActivity?: boolean }> = [];
    const client = {
      async request<T>(method: string, params?: unknown, options?: { trackActivity?: boolean; onRequestId?: (id: number) => void }): Promise<T> {
        calls.push({ method, params, trackActivity: options?.trackActivity });
        options?.onRequestId?.(42);
        return {
          sourceTurnId: "turn-1",
          responseId: "resp-1",
          text: '{"suggestion":"运行单元测试确认修改"}',
        } as T;
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-1",
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("thread/sample");
    expect(calls[0]?.trackActivity).toBe(false);
    expect(calls[0]?.params).toMatchObject({
      threadId: "codex-1",
      expectedTurnId: "turn-1",
      stream: false,
      effort: "low",
      turnTrigger: COMPOSER_PREDICTION_TURN_TRIGGER,
      interruptOnCancel: true,
    });
    expect(events).toEqual([
      {
        threadId: "eco-1",
        sourceTurnId: "turn-1",
        suggestion: "运行单元测试确认修改",
      },
    ]);
  });

  test("cancels in-flight prediction via thread/sample/cancel and ignores late result", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const cancels: unknown[] = [];
    let resolveSample: ((value: unknown) => void) | undefined;

    const client = {
      request<T>(method: string, params?: unknown, options?: { onRequestId?: (id: number) => void }): Promise<T> {
        if (method === "thread/sample/cancel") {
          cancels.push(params);
          return Promise.resolve({} as T);
        }
        options?.onRequestId?.(77);
        return new Promise<T>((resolve) => {
          resolveSample = resolve as (value: unknown) => void;
        });
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-1",
    });

    controller.cancel("eco-1");
    expect(cancels).toEqual([{ requestId: 77 }]);

    resolveSample?.({
      sourceTurnId: "turn-1",
      responseId: "resp-1",
      text: '{"suggestion":"stale"}',
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([]);
  });

  test("disables future calls on the same client after -32601 without spamming", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const logs: string[] = [];
    let sampleCount = 0;

    const client = {
      async request<T>(): Promise<T> {
        sampleCount += 1;
        const err = Object.assign(new Error("thread/sample is not implemented"), {
          code: CODEX_JSON_RPC_METHOD_NOT_FOUND,
        });
        throw err;
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
      onLog: (msg) => logs.push(msg),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-1",
    });
    await Promise.resolve();
    await Promise.resolve();

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-2",
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(sampleCount).toBe(1);
    expect(events).toEqual([{ threadId: "eco-1", sourceTurnId: "turn-1", suggestion: null }]);
    expect(logs.some((line) => line.includes("disabled for current Codex client"))).toBe(true);
  });

  test("ignores response with mismatched sourceTurnId", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const logs: string[] = [];

    const client = {
      async request<T>(): Promise<T> {
        return {
          sourceTurnId: "turn-old",
          responseId: "resp-1",
          text: '{"suggestion":"wrong turn"}',
        } as T;
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
      onLog: (msg) => logs.push(msg),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-new",
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([]);
    expect(logs.some((line) => line.includes("mismatched sourceTurnId"))).toBe(true);
  });

  test("invalidate clears already-presented prediction even without an in-flight request", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const client = {
      async request<T>(): Promise<T> {
        return {
          sourceTurnId: "turn-1",
          responseId: "resp-1",
          text: '{"suggestion":"继续运行测试"}',
        } as T;
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-bg",
      codexThreadId: "codex-bg",
      sourceTurnId: "turn-1",
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([
      { threadId: "eco-bg", sourceTurnId: "turn-1", suggestion: "继续运行测试" },
    ]);

    // A new turn starts in the background after the previous prediction completed.
    controller.invalidate("eco-bg");
    expect(events).toEqual([
      { threadId: "eco-bg", sourceTurnId: "turn-1", suggestion: "继续运行测试" },
      { threadId: "eco-bg", sourceTurnId: "", suggestion: null },
    ]);

    // Redundant invalidate does not spam null events.
    controller.invalidate("eco-bg");
    expect(events).toHaveLength(2);
  });

  test("cancel stays silent for already-presented prediction while clearThread notifies and releases state", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const client = {
      async request<T>(): Promise<T> {
        return {
          sourceTurnId: "turn-1",
          responseId: "resp-1",
          text: '{"suggestion":"检查构建"}',
        } as T;
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-1",
    });
    await Promise.resolve();
    await Promise.resolve();

    controller.cancel("eco-1");
    expect(events).toHaveLength(1);

    controller.schedule({
      client,
      ecoThreadId: "eco-2",
      codexThreadId: "codex-2",
      sourceTurnId: "turn-1",
    });
    await Promise.resolve();
    await Promise.resolve();

    controller.clearThread("eco-2");
    expect(events).toEqual([
      { threadId: "eco-1", sourceTurnId: "turn-1", suggestion: "检查构建" },
      { threadId: "eco-2", sourceTurnId: "turn-1", suggestion: "检查构建" },
      { threadId: "eco-2", sourceTurnId: "", suggestion: null },
    ]);
  });

  test("scheduling a newer turn cancels the prior in-flight sample and clears stale presented text on mismatch", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const cancels: unknown[] = [];
    const resolvers: Array<(value: unknown) => void> = [];
    let nextId = 10;

    const client = {
      request<T>(method: string, params?: unknown, options?: { onRequestId?: (id: number) => void }): Promise<T> {
        if (method === "thread/sample/cancel") {
          cancels.push(params);
          return Promise.resolve({} as T);
        }
        options?.onRequestId?.(nextId++);
        return new Promise<T>((resolve) => {
          resolvers.push(resolve as (value: unknown) => void);
        });
      },
    };

    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
    });

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-1",
    });
    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-2",
    });

    expect(cancels).toEqual([{ requestId: 10 }]);

    resolvers[0]?.({ sourceTurnId: "turn-1", text: '{"suggestion":"stale"}' });
    resolvers[1]?.({ sourceTurnId: "turn-2", text: '{"suggestion":"fresh"}' });
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([
      { threadId: "eco-1", sourceTurnId: "turn-2", suggestion: "fresh" },
    ]);

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-3",
    });
    resolvers[2]?.({ sourceTurnId: "turn-old", text: '{"suggestion":"wrong"}' });
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([
      { threadId: "eco-1", sourceTurnId: "turn-2", suggestion: "fresh" },
      { threadId: "eco-1", sourceTurnId: "turn-3", suggestion: null },
    ]);
  });

  test("getLatest tracks the active cached suggestion across emit, cancel, invalidate, and clearThread", async () => {
    const events: ComposerPredictionUpdateEvent[] = [];
    const client = {
      request<T>(_method: string, params?: unknown): Promise<T> {
        const expectedTurnId = (params as { expectedTurnId?: string } | undefined)?.expectedTurnId ?? "turn-1";
        return Promise.resolve({ sourceTurnId: expectedTurnId, text: '{"suggestion":"Check CI logs"}' } as T);
      },
    };
    const controller = new CodexComposerPredictionController({
      onUpdated: (event) => events.push(event),
    });

    expect(controller.getLatest("eco-1")).toBeNull();
    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-1",
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(controller.getLatest("eco-1")).toEqual({
      threadId: "eco-1",
      sourceTurnId: "turn-1",
      suggestion: "Check CI logs",
    });

    controller.cancel("eco-1");
    expect(controller.getLatest("eco-1")).toBeNull();

    controller.schedule({
      client,
      ecoThreadId: "eco-1",
      codexThreadId: "codex-1",
      sourceTurnId: "turn-2",
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.getLatest("eco-1")?.sourceTurnId).toBe("turn-2");

    controller.invalidate("eco-1");
    expect(controller.getLatest("eco-1")).toBeNull();
    expect(events.at(-1)).toEqual({ threadId: "eco-1", sourceTurnId: "", suggestion: null });
  });
});
