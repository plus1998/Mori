import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import type { CodexAppServerClient } from "@eco/runtime";
import { generateCodexSessionTitle, isCodexTitleNotification, runCodexTitleAttempts } from "../src/main/codex-title-generation";
import { ConversationStore } from "../src/main/conversation-store";

function fixture(options: {
  models?: string[];
  name?: string;
  status?: string;
  silent?: boolean;
  response?: string;
  unsafe?: boolean;
  changeDuringRead?: boolean;
} = {}) {
  const calls: Array<{ method: string; params: any }> = [];
  const usage: unknown[] = [];
  const listeners = new Set<(method: string, params: unknown) => void>();
  let current = true;
  const models = options.models ?? ["gpt-5.6-luna", "gpt-6-luna", "gpt-6.10-luna", "gpt-6.9-luna", "gpt-7"];
  function send(method: string, params: Record<string, unknown>) {
    const notification = { threadId: "temp", ...params };
    expect(isCodexTitleNotification(client, method, notification)).toBe(notification.threadId === "temp");
    for (const listener of listeners) listener(method, notification);
  }
  const client: Pick<CodexAppServerClient, "request" | "addNotificationHandler"> = {
    addNotificationHandler(handler) {
      listeners.add(handler);
      return () => { listeners.delete(handler); };
    },
    async request<T>(method: string, params?: unknown, opts?: { onResult?: (result: T) => void }): Promise<T> {
      calls.push({ method, params });
      switch (method) {
        case "model/list": return { data: models.map(model => ({
          model, id: model, displayName: model, defaultReasoningEffort: "medium", supportedReasoningEfforts: [],
        })), nextCursor: null } as T;
        case "config/read": return { config: { mcp_servers: { files: { enabled: true }, browser: {} } } } as T;
        case "thread/start": {
          const result = {
            thread: { id: "temp", ephemeral: true, threadSource: "thread_title" },
            model: (params as { model: string }).model,
            modelProvider: "openai", sandbox: { type: options.unsafe ? "workspaceWrite" : "readOnly" },
          };
          expect(isCodexTitleNotification(client, "thread/started", result)).toBe(true);
          opts?.onResult?.(result as T);
          return result as T;
        }
        case "turn/start": {
          // Notifications can arrive before the response has been awaited.
          send("turn/started", { turn: { id: "turn" } });
          send("turn/completed", { threadId: "root", turn: { id: "unrelated" } });
          if (!options.silent) {
            const tokens = { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reasoningOutputTokens: 1, totalTokens: 14 };
            send("thread/tokenUsage/updated", { turnId: "turn", tokenUsage: { last: tokens, total: tokens } });
            send("item/completed", { turnId: "turn", item: {
              type: "agentMessage", text: options.response ?? '{"title":"修复标题同步"}',
            } });
            send("turn/completed", { turn: {
              id: "turn", status: options.status ?? "completed", error: { message: "quota exhausted" },
            } });
          }
          return { turn: { id: "turn" } } as T;
        }
        case "thread/read":
          if (options.changeDuringRead) current = false;
          return { thread: { id: "root", name: options.name ?? null } } as T;
        case "thread/name/set":
        case "turn/interrupt":
        case "thread/unsubscribe": return {} as T;
        default: throw new Error("Unexpected RPC " + method);
      }
    },
  };
  const run = () => generateCodexSessionTitle({
    client, accountId: "login", rootId: "root", prompt: "为什么标题丢失？",
    cwd: "/tmp", timeoutMs: 30, isCurrent: () => current, onUsage: row => usage.push(row),
  });
  const params = (method: string) => calls.find(call => call.method === method)?.params;
  const checkCleanup = () => {
    expect(listeners.size).toBe(0);
    expect(params("thread/unsubscribe")).toEqual({ threadId: "temp" });
    expect(isCodexTitleNotification(client, "item/completed", { threadId: "temp" })).toBe(false);
  };
  return { run, params, usage, checkCleanup };
}

test("Login generates an isolated structured title on the same client and writes only to the root", async () => {
  const f = fixture();
  expect(await f.run()).toBe("修复标题同步");
  expect(f.params("thread/start")).toMatchObject({
    model: "gpt-6.10-luna", modelProvider: "openai", threadSource: "thread_title", ephemeral: true,
    permissions: ":read-only", approvalPolicy: "never", dynamicTools: [], environments: [],
    config: {
      web_search: "disabled", "features.shell_tool": false, "features.multi_agent": false,
      mcp_servers: { files: { enabled: false }, browser: { enabled: false } },
    },
  });
  expect(f.params("turn/start")).toMatchObject({ threadId: "temp", effort: "low", outputSchema: { required: ["title"] } });
  expect(f.params("thread/read")).toEqual({ threadId: "root", includeTurns: false });
  expect(f.params("thread/name/set")).toEqual({ threadId: "root", name: "修复标题同步" });
  expect(f.usage).toEqual([expect.objectContaining({ accountId: "login", modelId: "gpt-6.10-luna" })]);
  f.checkCleanup();
});

test("no Luna in the account catalog never starts a main model turn", async () => {
  const f = fixture({ models: ["main", "gpt-6", "luna-preview"] });
  await expect(f.run()).rejects.toThrow("没有可用的 Luna");
  expect(f.params("thread/start")).toBeUndefined();
  expect(f.params("turn/start")).toBeUndefined();
});

test("respect a concurrent native rename", async () => {
  const f = fixture({ name: "手动命名" });
  expect(await f.run()).toBe("手动命名");
  expect(f.params("thread/name/set")).toBeUndefined();
  f.checkCleanup();
});

test("a replaced root or changed title policy cancels persistence", async () => {
  const f = fixture({ changeDuringRead: true });
  expect(await f.run()).toBeUndefined();
  expect(f.params("thread/name/set")).toBeUndefined();
  f.checkCleanup();
});

test("title timeout interrupts only the temporary turn", async () => {
  const f = fixture({ silent: true });
  await expect(f.run()).rejects.toThrow("超时");
  expect(f.params("turn/interrupt")).toEqual({ threadId: "temp", turnId: "turn" });
  expect(f.params("thread/name/set")).toBeUndefined();
  f.checkCleanup();
});

test("invalid output, failed turns and unsuitable permissions never replace a title", async () => {
  for (const opts of [{ response: "not JSON" }, { response: '{"title":"新任务"}' }, { status: "failed" }, { unsafe: true }]) {
    const f = fixture(opts);
    await expect(f.run()).rejects.toThrow();
    if (opts.unsafe) expect(f.params("turn/start")).toBeUndefined();
    expect(f.params("thread/name/set")).toBeUndefined();
    f.checkCleanup();
  }
});

test("Login stops on the first successful title at any of the four steps", async () => {
  const order = ["auxiliary", "auxiliary retry", "Luna", "Luna"];
  for (const success of [1, 2, 3, 4]) {
    const calls: string[] = [];
    const attempt = async (name: string) => {
      calls.push(name);
      return calls.length === success ? "标题" : undefined;
    };
    const result = await runCodexTitleAttempts({
      previousStep: 0, reserve: () => true, isCurrent: () => true,
      auxiliary: structured => attempt(structured ? "auxiliary" : "auxiliary retry"),
      luna: () => attempt("Luna"),
    });
    expect(result).toBe("标题");
    expect(calls).toEqual(order.slice(0, success));
  }
});

test("Login skips missing auxiliary and stops retrying when ownership changes", async () => {
  const steps: number[] = [];
  let current = true;
  const result = await runCodexTitleAttempts({
    previousStep: 0, reserve: (_, step) => { steps.push(step); return true; },
    isCurrent: () => current,
    luna: async () => { current = false; throw new Error("disconnected"); },
  });
  expect(result).toBeUndefined();
  expect(steps).toEqual([3]);
});

for (const configured of [true, false]) {
  test(`Login attempt limit survives a new scheduler and store (auxiliary=${configured})`, async () => {
    const db = new DatabaseSync(":memory:");
    const reopen = () => {
      const store = new ConversationStore(db, { freshStorageMode: "v2_only" });
      store.initialize();
      return store;
    };
    try {
      const original = reopen();
      original.saveThread({
        id: "login", title: "新任务", prompt: "test", workspacePath: "/tmp", status: "running",
        message: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), coreKind: "codex",
      });
      const calls: string[] = [];
      const schedule = (store: ConversationStore) => runCodexTitleAttempts({
        previousStep: store.getThread("login")?.codexTitleStep ?? 0,
        reserve: (previous, next) => store.reserveCodexTitleStep("login", previous, next),
        isCurrent: () => true,
        ...(configured ? { auxiliary: async () => { calls.push("aux"); throw new Error("aux failed"); } } : {}),
        luna: async () => { calls.push("luna"); throw new Error("luna failed"); },
      });
      await expect(schedule(original)).rejects.toThrow("luna failed");
      const restarted = reopen();
      expect(restarted.getThread("login")?.codexTitleStep).toBe(4);
      expect(restarted.getThread("login")?.title).toBe("新任务");
      expect(restarted.reserveCodexTitleStep("login", 0, 1)).toBe(false);
      expect(restarted.reserveCodexTitleStep("login", 4, 5)).toBe(false);
      expect(await schedule(restarted)).toBeUndefined();
      expect(calls).toEqual(configured ? ["aux", "aux", "luna", "luna"] : ["luna", "luna"]);
    } finally {
      db.close();
    }
  });
}
