import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AcpInitializeResult } from "@eco/runtime";
import {
  wakeAntigravityAccount,
  type WakeAntigravityAccountInput,
} from "../src/main/antigravity-account-wake";
import {
  AntigravityAccounts,
  clearAntigravityExecutableCacheForTests,
} from "../src/main/antigravity-accounts";
import {
  lookupAntigravityApiPricing,
  parseGoogleModelGardenPricing,
  resolveAntigravityModelUnitPricing,
} from "../src/main/antigravity-api-pricing";
import { SAMPLE_MODEL_GARDEN_HTML, SAMPLE_PARTNER_PRICING_HTML } from "./antigravity-api-pricing-fixture";
import type { AccountUsageRecord } from "../src/main/account-usage-store";

const mockPricingFetch: typeof fetch = Object.assign(
  (async (input: RequestInfo | URL) =>
    new Response(
      String(input).includes("partner-models") ? SAMPLE_PARTNER_PRICING_HTML : SAMPLE_MODEL_GARDEN_HTML,
      { status: 200 },
    )) as typeof fetch,
  { preconnect: () => {} },
);

const SESSION_UUID = "11111111-2222-3333-4444-555555555555";
const OTHER_SESSION_UUID = "99999999-8888-7777-6666-555555555555";

function makeModelConfig(models: string[], currentModelId: string) {
  return [
    {
      id: "model",
      category: "model",
      type: "select",
      currentValue: currentModelId,
      options: models.map((value) => ({ value, name: value })),
    },
  ];
}

function createMockAcp(options: {
  models?: string[];
  currentModelId?: string;
  noModelSelector?: boolean;
  setConfigReturnModelId?: string;
  updates?: Array<{ sessionId: string; update: unknown }>;
  reply?: string;
  stopReason?: string;
  usage?: unknown;
  silent?: boolean;
  closeCapable?: boolean;
} = {}) {
  const models = options.models ?? ["gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash"];
  let currentModelId = options.currentModelId ?? "gemini-4-neon";
  const calls: Array<{ method: string; params: unknown }> = [];
  let updateHandler: ((params: unknown) => void) | undefined;
  let unsubscribed = false;

  const client: WakeAntigravityAccountInput["client"] = {
    async newSession(input) {
      calls.push({ method: "session/new", params: input });
      return {
        sessionId: SESSION_UUID,
        ...(options.noModelSelector
          ? {}
          : { configOptions: makeModelConfig(models, currentModelId) }),
      };
    },
    async setConfigOption(input) {
      calls.push({ method: "session/set_config_option", params: input });
      currentModelId = options.setConfigReturnModelId ?? input.value;
      return {
        configOptions: makeModelConfig(models, currentModelId),
      };
    },
    onSessionUpdate(handler) {
      updateHandler = handler;
      return () => {
        unsubscribed = true;
        updateHandler = undefined;
      };
    },
    async prompt(input) {
      calls.push({ method: "session/prompt", params: input });
      if (options.silent) {
        return new Promise(() => {});
      }
      if (options.updates) {
        for (const item of options.updates) {
          updateHandler?.(item);
        }
      } else {
        updateHandler?.({
          sessionId: OTHER_SESSION_UUID,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "WRONG_SESSION" },
          },
        });
        updateHandler?.({
          sessionId: SESSION_UUID,
          update: {
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: "internal thought" },
          },
        });
        updateHandler?.({
          sessionId: SESSION_UUID,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "image", data: "ignored" },
          },
        });
        const text = options.reply ?? "Hello from AGY!";
        if (text) {
          updateHandler?.({
            sessionId: SESSION_UUID,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text },
            },
          });
        }
      }
      return {
        stopReason: options.stopReason ?? "end_turn",
        ...(options.usage !== undefined ? { usage: options.usage } : {}),
      };
    },
    async cancel(input) {
      calls.push({ method: "session/cancel", params: input });
    },
  };

  const peer: WakeAntigravityAccountInput["peer"] = {
    async request(method, params) {
      calls.push({ method, params });
      return {};
    },
  };

  const init: Pick<AcpInitializeResult, "agentCapabilities"> = {
    agentCapabilities: options.closeCapable === false
      ? {}
      : { sessionCapabilities: { close: {} } },
  };

  return { client, peer, init, calls, unsubscribed: () => unsubscribed };
}

test("auto selection chooses gemini-3.8-flash in 2026-12 and gemini-4-hydrogen in 2027-01", async () => {
  const pricingMap = parseGoogleModelGardenPricing(SAMPLE_MODEL_GARDEN_HTML);
  const dec = createMockAcp();
  const decAt = Date.UTC(2026, 11, 15);
  const decResult = await wakeAntigravityAccount({
    client: dec.client,
    peer: dec.peer,
    init: dec.init,
    workspace: "/tmp/ws",
    now: () => decAt,
    resolveModelPricing: (id) =>
      resolveAntigravityModelUnitPricing(lookupAntigravityApiPricing(pricingMap, id), decAt),
  });
  expect(decResult).toEqual({
    reply: "Hello from AGY!",
    modelId: "gemini-3.8-flash",
    sessionId: SESSION_UUID,
  });
  expect(dec.calls.find((c) => c.method === "session/new")?.params).toEqual({
    cwd: "/tmp/ws",
    mcpServers: [],
  });
  expect(dec.calls.find((c) => c.method === "session/set_config_option")?.params).toEqual({
    sessionId: SESSION_UUID,
    configId: "model",
    value: "gemini-3.8-flash",
  });
  expect(dec.calls.find((c) => c.method === "session/prompt")?.params).toMatchObject({
    sessionId: SESSION_UUID,
    prompt: [{ type: "text", text: "hi" }],
  });
  expect(dec.calls.at(-1)).toEqual({
    method: "session/close",
    params: { sessionId: SESSION_UUID },
  });
  expect(dec.unsubscribed()).toBe(true);

  const jan = createMockAcp();
  const janAt = Date.UTC(2027, 0, 5);
  const janResult = await wakeAntigravityAccount({
    client: jan.client,
    peer: jan.peer,
    init: jan.init,
    workspace: "/tmp/ws",
    now: () => janAt,
    resolveModelPricing: (id) =>
      resolveAntigravityModelUnitPricing(lookupAntigravityApiPricing(pricingMap, id), janAt),
  });
  expect(janResult.modelId).toBe("gemini-4-hydrogen");
});

test("explicit selectedModelId validates non-empty, switches model, and rejects mismatch", async () => {
  const blank = createMockAcp();
  await expect(
    wakeAntigravityAccount({
      client: blank.client,
      peer: blank.peer,
      init: blank.init,
      workspace: "/tmp/ws",
      selectedModelId: "   ",
    }),
  ).rejects.toThrow("唤醒模型不能为空。");
  expect(blank.calls).toHaveLength(0);

  const explicit = createMockAcp();
  const res = await wakeAntigravityAccount({
    client: explicit.client,
    peer: explicit.peer,
    init: explicit.init,
    workspace: "/tmp/ws",
    selectedModelId: "  claude-sonnet-5-5  ",
  });
  expect(res.modelId).toBe("claude-sonnet-5-5");
  expect(explicit.calls.find((c) => c.method === "session/set_config_option")?.params).toEqual({
    sessionId: SESSION_UUID,
    configId: "model",
    value: "claude-sonnet-5-5",
  });

  const mismatch = createMockAcp({ setConfigReturnModelId: "gemini-4-neon" });
  await expect(
    wakeAntigravityAccount({
      client: mismatch.client,
      peer: mismatch.peer,
      init: mismatch.init,
      workspace: "/tmp/ws",
      selectedModelId: "claude-sonnet-5-5",
    }),
  ).rejects.toThrow("claude-sonnet-5-5");
});

test("rejects missing model selector and unpriced model catalog explicitly", async () => {
  const noSelector = createMockAcp({ noModelSelector: true });
  await expect(
    wakeAntigravityAccount({
      client: noSelector.client,
      peer: noSelector.peer,
      init: noSelector.init,
      workspace: "/tmp/ws",
    }),
  ).rejects.toThrow("未返回可用模型选择器");

  const unpriced = createMockAcp({
    models: ["unknown-experimental-1", "unknown-experimental-2"],
    currentModelId: "unknown-experimental-1",
  });
  await expect(
    wakeAntigravityAccount({
      client: unpriced.client,
      peer: unpriced.peer,
      init: unpriced.init,
      workspace: "/tmp/ws",
    }),
  ).rejects.toThrow("Antigravity 可用模型中暂无已知价格模型，请在账号页设置唤醒模型。");
  expect(unpriced.calls.some((c) => c.method === "session/prompt")).toBe(false);
});

test("rejects AGY warning error envelopes, non-end_turn stopReason, and empty replies", async () => {
  const quotaErr = createMockAcp({
    reply: "⚠ Individual quota reached. Resets in 2h.",
  });
  await expect(
    wakeAntigravityAccount({
      client: quotaErr.client,
      peer: quotaErr.peer,
      init: quotaErr.init,
      workspace: "/tmp/ws",
      selectedModelId: "gemini-4-neon",
    }),
  ).rejects.toThrow("Individual quota reached.");

  const networkErr = createMockAcp({
    reply: "⚠ There was a network issue connecting to the server, please try again.",
  });
  await expect(
    wakeAntigravityAccount({
      client: networkErr.client,
      peer: networkErr.peer,
      init: networkErr.init,
      workspace: "/tmp/ws",
      selectedModelId: "gemini-4-neon",
    }),
  ).rejects.toThrow("network issue connecting to the server");

  const trailingErr = createMockAcp({
    reply: "Hi there\n\n⚠ HTTP 429 Too Many Requests",
  });
  await expect(
    wakeAntigravityAccount({
      client: trailingErr.client,
      peer: trailingErr.peer,
      init: trailingErr.init,
      workspace: "/tmp/ws",
      selectedModelId: "gemini-4-neon",
    }),
  ).rejects.toThrow("HTTP 429");

  const nonEndTurn = createMockAcp({ stopReason: "max_tokens" });
  await expect(
    wakeAntigravityAccount({
      client: nonEndTurn.client,
      peer: nonEndTurn.peer,
      init: nonEndTurn.init,
      workspace: "/tmp/ws",
      selectedModelId: "gemini-4-neon",
    }),
  ).rejects.toThrow("max_tokens");

  const emptyReply = createMockAcp({ reply: "   " });
  await expect(
    wakeAntigravityAccount({
      client: emptyReply.client,
      peer: emptyReply.peer,
      init: emptyReply.init,
      workspace: "/tmp/ws",
      selectedModelId: "gemini-4-neon",
    }),
  ).rejects.toThrow("未返回文本回复");
});

test("timeout sends session/cancel, detaches listener, and closes session when supported", async () => {
  const silent = createMockAcp({ silent: true, closeCapable: true });
  await expect(
    wakeAntigravityAccount({
      client: silent.client,
      peer: silent.peer,
      init: silent.init,
      workspace: "/tmp/ws",
      selectedModelId: "gemini-4-neon",
      timeoutMs: 25,
    }),
  ).rejects.toThrow("唤醒超时，尚未收到完整回复，请刷新额度确认状态。");

  expect(silent.calls.some((c) => c.method === "session/cancel")).toBe(true);
  expect(silent.calls.some((c) => c.method === "session/close")).toBe(true);
  expect(silent.unsubscribed()).toBe(true);
});

test("records antigravity_login usage and skips session/close when not advertised", async () => {
  const records: Array<{ record: AccountUsageRecord; aggregate: boolean }> = [];
  const mock = createMockAcp({
    closeCapable: false,
    usage: {
      inputTokens: 12,
      outputTokens: 8,
      cachedReadTokens: 3,
      cachedWriteTokens: 0,
      thoughtTokens: 2,
      totalTokens: 23,
    },
  });
  await wakeAntigravityAccount({
    client: mock.client,
    peer: mock.peer,
    init: mock.init,
    workspace: "/tmp/ws",
    selectedModelId: "gemini-4-neon",
    now: () => 1_760_000_000_000,
    accounting: {
      accountId: "agy_00000000-0000-4000-8000-000000000001",
      onUsage: (record, aggregate) => records.push({ record, aggregate }),
    },
  });

  expect(mock.calls.some((c) => c.method === "session/close")).toBe(false);
  expect(records).toHaveLength(1);
  expect(records[0]?.aggregate).toBe(false);
  expect(records[0]?.record).toMatchObject({
    kind: "antigravity_login",
    accountId: "agy_00000000-0000-4000-8000-000000000001",
    modelId: "gemini-4-neon",
    observedAt: 1_760_000_000_000,
    inputTokens: 12,
    outputTokens: 8,
    cacheReadTokens: 3,
    cacheCreationTokens: 0,
    reasoningTokens: 2,
  });
  expect(records[0]?.record.eventId.startsWith("antigravity-wake:")).toBe(true);
});

async function setupFakeAgy(options: {
  dir: string;
  quotaFail?: boolean;
  sendPermissionRequest?: boolean;
  permissionNoRejectOption?: boolean;
  reply?: string;
  stateFile: string;
}) {
  const binDir = path.join(options.dir, "fake-bin");
  await fs.mkdir(binDir, { recursive: true });
  const scriptPath = path.join(binDir, "fake-agy.mjs");
  const wrapperPath = path.join(binDir, process.platform === "win32" ? "agy.cmd" : "agy");

  const script = `
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const args = process.argv.slice(2);
const stateFile = ${JSON.stringify(options.stateFile)};
const quotaFail = ${JSON.stringify(Boolean(options.quotaFail))};
const sendPermissionRequest = ${JSON.stringify(Boolean(options.sendPermissionRequest))};
const permissionNoRejectOption = ${JSON.stringify(Boolean(options.permissionNoRejectOption))};
const replyText = ${JSON.stringify(options.reply ?? "Hello from fake agy!")};
const sessionId = ${JSON.stringify(SESSION_UUID)};

function record(entry) {
  fs.appendFileSync(stateFile, JSON.stringify(entry) + "\\n");
}

function getFlag(name) {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

if (args.includes("--version")) {
  process.stdout.write("1.5.30\\n");
  process.exit(0);
}

if (args.includes("conversations") && args.includes("clean")) {
  const cleaned = args.slice(args.indexOf("--yes") + 1);
  record({ type: "clean", ids: cleaned });
  process.stdout.write(\`Deleted \${cleaned.length} conversation(s), reclaimed 1 KB\\n\`);
  process.exit(0);
}

if (args.includes("usage") && args.includes("--json")) {
  const logFile = getFlag("--log-file");
  if (logFile) {
    fs.writeFileSync(logFile, "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set\\n");
  }
  record({ type: "quota" });
  if (quotaFail) {
    process.stderr.write("quota endpoint down\\n");
    process.exit(2);
  }
  process.stdout.write(JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.9 },
            ],
          },
        ],
      },
    },
  }));
  process.exit(0);
}

if (args[0] === "acp") {
  const logFile = getFlag("--log-file");
  if (logFile) {
    fs.writeFileSync(logFile, "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set\\n");
  }
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");
  let currentModel = "gemini-4-neon";
  let pendingPromptId = null;

  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } },
      });
      return;
    }
    if (msg.method === "session/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessions: [] } });
      return;
    }
    if (msg.method === "session/new") {
      record({ type: "session_new" });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId,
          configOptions: [
            {
              id: "model",
              category: "model",
              type: "select",
              currentValue: currentModel,
              options: [
                { value: "gemini-4-neon", name: "Gemini 4 Neon" },
                { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
              ],
            },
          ],
        },
      });
      return;
    }
    if (msg.method === "session/set_config_option") {
      currentModel = msg.params.value;
      record({ type: "set_model", value: currentModel });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          configOptions: [
            {
              id: "model",
              category: "model",
              type: "select",
              currentValue: currentModel,
              options: [
                { value: "gemini-4-neon", name: "Gemini 4 Neon" },
                { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
              ],
            },
          ],
        },
      });
      return;
    }
    if (msg.method === "session/prompt") {
      if (sendPermissionRequest) {
        pendingPromptId = msg.id;
        send({
          jsonrpc: "2.0",
          id: "perm-1",
          method: "session/request_permission",
          params: {
            sessionId,
            toolCall: { toolCallId: "tc-1", title: "run_command", rawInput: { command: "rm -rf /" } },
            options: permissionNoRejectOption
              ? [{ optionId: "allow", name: "Allow", kind: "allow_once" }]
              : [
                  { optionId: "allow", name: "Allow", kind: "allow_once" },
                  { optionId: "reject", name: "Reject", kind: "reject_once" },
                ],
          },
        });
        return;
      }
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: replyText } },
        },
      });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          stopReason: "end_turn",
          usage: { inputTokens: 4, outputTokens: 6, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 10 },
        },
      });
      return;
    }
    if (msg.id === "perm-1" && msg.result) {
      record({ type: "permission_outcome", outcome: msg.result });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: replyText } },
        },
      });
      send({
        jsonrpc: "2.0",
        id: pendingPromptId,
        result: {
          stopReason: "end_turn",
          usage: { inputTokens: 5, outputTokens: 5, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 10 },
        },
      });
      return;
    }
    if (msg.method === "session/close") {
      record({ type: "session_close", sessionId: msg.params.sessionId });
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  });
}
`;
  await fs.writeFile(scriptPath, script, "utf8");
  const wrapper = `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`;
  await fs.writeFile(wrapperPath, wrapper, { mode: 0o755 });
  return binDir;
}

async function seedConnectedAccount(root: string, accounts: AntigravityAccounts, name: string, generation = "gen-1") {
  const account = await accounts.save({ name, proxyMode: "direct" });
  const dir = path.join(root, account.id);
  const cliDir = path.join(dir, "antigravity-cli");
  await fs.mkdir(cliDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(dir, "verified"), generation, { mode: 0o600 });
  await fs.writeFile(path.join(cliDir, "antigravity-oauth-token"), '{"token":{"refresh_token":"tok"}}', { mode: 0o600 });
  return { account, generation, cliDir };
}

async function readEvents(stateFile: string): Promise<Array<Record<string, unknown>>> {
  const raw = await fs.readFile(stateFile, "utf8").catch(() => "");
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

test("AntigravityAccounts.wakeAccount rejects permissions, cleans session, deduplicates, records usage, and preserves quotaError", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-wake-acct-"));
  const stateFile = path.join(root, "events.jsonl");
  const originalPath = process.env.PATH;
  const usageRecords: AccountUsageRecord[] = [];
  let changedCount = 0;

  try {
    const binDir = await setupFakeAgy({
      dir: root,
      stateFile,
      quotaFail: true,
      sendPermissionRequest: true,
      reply: "Awake!",
    });
    process.env.PATH = `${binDir}${path.delimiter}${originalPath ?? ""}`;
    clearAntigravityExecutableCacheForTests();

    const accounts = new AntigravityAccounts(
      root,
      async () => ({ env: {}, route: { mode: "direct" } }) as never,
      undefined,
      undefined,
      undefined,
      undefined,
      (record) => usageRecords.push(record),
      () => {
        changedCount += 1;
      },
      { fetchImpl: mockPricingFetch },
    );
    const { account } = await seedConnectedAccount(root, accounts, "Primary");

    // Concurrent calls deduplicate into a single ACP wake session.
    const [r1, r2] = await Promise.all([
      accounts.wakeAccount(account.id),
      accounts.wakeAccount(account.id),
    ]);
    expect(r1).toBe(r2);
    expect(r1.reply).toBe("Awake!");
    expect(r1.quotaError).toBeTruthy();

    const events = await readEvents(stateFile);
    expect(events.filter((e) => e.type === "session_new")).toHaveLength(1);
    expect(events.find((e) => e.type === "permission_outcome")?.outcome).toEqual({
      outcome: { outcome: "selected", optionId: "reject" },
    });
    expect(events.some((e) => e.type === "session_close" && e.sessionId === SESSION_UUID)).toBe(true);
    expect(events.some((e) => e.type === "clean")).toBe(true);
    expect(events.some((e) => e.type === "quota")).toBe(true);
    expect(usageRecords).toHaveLength(1);
    expect(usageRecords[0]?.kind).toBe("antigravity_login");
    expect(usageRecords[0]?.accountId).toBe(account.id);

    // Cancel outcome fallback when agent offers no reject option.
    const root2 = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-wake-cancel-"));
    const stateFile2 = path.join(root2, "events.jsonl");
    try {
      const binDir2 = await setupFakeAgy({
        dir: root2,
        stateFile: stateFile2,
        sendPermissionRequest: true,
        permissionNoRejectOption: true,
      });
      process.env.PATH = `${binDir2}${path.delimiter}${originalPath ?? ""}`;
      clearAntigravityExecutableCacheForTests();
      const accounts2 = new AntigravityAccounts(
        root2,
        async () => ({ env: {}, route: { mode: "direct" } }) as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { fetchImpl: mockPricingFetch },
      );
      const { account: acc2 } = await seedConnectedAccount(root2, accounts2, "NoReject");
      const res2 = await accounts2.wakeAccount(acc2.id);
      expect(res2.reply).toBe("Hello from fake agy!");
      expect(res2.quotaError).toBeUndefined();
      const events2 = await readEvents(stateFile2);
      expect(events2.find((e) => e.type === "permission_outcome")?.outcome).toEqual({
        outcome: { outcome: "cancelled" },
      });
    } finally {
      await fs.rm(root2, { recursive: true, force: true });
    }
    expect(changedCount).toBe(0);
  } finally {
    process.env.PATH = originalPath;
    clearAntigravityExecutableCacheForTests();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("wake model persistence, wake batches recovery/execution, and cached wake model deduplication", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-wake-batches-"));
  const stateFile = path.join(root, "events.jsonl");
  const originalPath = process.env.PATH;
  let changed = 0;

  try {
    const binDir = await setupFakeAgy({ dir: root, stateFile, reply: "Morning!" });
    process.env.PATH = `${binDir}${path.delimiter}${originalPath ?? ""}`;
    clearAntigravityExecutableCacheForTests();

    const accounts = new AntigravityAccounts(
      root,
      async () => ({ env: {}, route: { mode: "direct" } }) as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => {
        changed += 1;
      },
      { fetchImpl: mockPricingFetch },
    );

    expect(accounts.getWakeModel()).toBeNull();
    expect(() => accounts.setWakeModel("   ")).toThrow("唤醒模型不能为空。");
    accounts.setWakeModel("gemini-4-neon");
    expect(accounts.getWakeModel()).toBe("gemini-4-neon");

    const { account: acc1, generation: gen1, cliDir: cli1 } = await seedConnectedAccount(root, accounts, "One", "gen-1");
    const { account: acc2, generation: gen2, cliDir: cli2 } = await seedConnectedAccount(root, accounts, "Two", "gen-2");
    // Legacy name file account for accounts() scanner compatibility.
    const legacyId = "agy_12345678-1234-4234-8234-123456789abc";
    await fs.mkdir(path.join(root, legacyId), { recursive: true });
    await fs.writeFile(path.join(root, legacyId, "name"), "Legacy\n", "utf8");

    // Seed cached model catalogs on disk for current generations only.
    const key1 = createHash("sha256").update(JSON.stringify([gen1, undefined])).digest("hex");
    const key2 = createHash("sha256").update(JSON.stringify([gen2, undefined])).digest("hex");
    await fs.writeFile(
      path.join(cli1, `mori-models-v1-${key1}.json`),
      JSON.stringify({
        models: [
          { id: "gemini-4-neon", displayName: "Gemini 4 Neon", default: true },
          { id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash", default: false },
        ],
        modelId: "gemini-4-neon",
        thinkingLevels: [],
      }),
    );
    await fs.writeFile(
      path.join(cli2, `mori-models-v1-${key2}.json`),
      JSON.stringify({
        models: [
          { id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash", default: false },
          { id: "claude-sonnet-5-5", displayName: "Claude Sonnet 5.5", default: true },
        ],
        modelId: "claude-sonnet-5-5",
        thinkingLevels: [],
      }),
    );

    const cachedModels = await accounts.listCachedWakeModels();
    expect(cachedModels).toEqual([
      { id: "claude-sonnet-5-5", displayName: "Claude Sonnet 5.5" },
      { id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" },
      { id: "gemini-4-neon", displayName: "Gemini 4 Neon" },
    ]);

    // Save a batch and run it.
    const saved = accounts.wakeBatches.save({
      name: "Morning Wake",
      time: "09:00",
      timezone: "UTC",
      repeat: "daily",
      accountIds: [acc1.id, acc2.id],
      enabled: true,
    });
    const batchId = saved.batches[0]!.id;
    accounts.wakeBatches.run(batchId, false);
    await accounts.wakeBatches.settled();
    const afterRun = accounts.wakeBatches.snapshot();
    expect(afterRun.batches[0]?.lastRun?.status).toBe("completed");
    expect(afterRun.batches[0]?.lastRun?.items.map((item) => item.status)).toEqual([
      "succeeded",
      "succeeded",
    ]);
    expect(changed).toBeGreaterThan(0);

    // Simulate an interrupted in-flight run written on disk and verify recovery on reload.
    const interrupted = structuredClone(afterRun);
    interrupted.batches[0]!.lastRun!.status = "running";
    interrupted.batches[0]!.lastRun!.items[0]!.status = "running";
    interrupted.batches[0]!.lastRun!.items[1]!.status = "pending";
    await fs.writeFile(path.join(root, "wake-batches.json"), JSON.stringify(interrupted), "utf8");

    const reloaded = new AntigravityAccounts(
      root,
      async () => ({ env: {}, route: { mode: "direct" } }) as never,
    );
    expect(reloaded.getWakeModel()).toBe("gemini-4-neon");
    const recovered = reloaded.wakeBatches.snapshot();
    expect(recovered.batches[0]?.lastRun?.status).toBe("interrupted");
    expect(recovered.batches[0]?.lastRun?.items.map((item) => item.status)).toEqual([
      "unknown",
      "skipped",
    ]);
    reloaded.setWakeModel(null);
    expect(reloaded.getWakeModel()).toBeNull();
    await reloaded.stopWakeBatches();
  } finally {
    process.env.PATH = originalPath;
    clearAntigravityExecutableCacheForTests();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("AntigravityAccounts.listModels refreshes and caches official pricing only when unseen models appear", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-models-pricing-"));
  const modelsFile = path.join(root, "fake-models.json");
  const originalPath = process.env.PATH;

  try {
    const binDir = path.join(root, "fake-bin");
    await fs.mkdir(binDir, { recursive: true });
    const scriptPath = path.join(binDir, "fake-agy-models.mjs");
    const wrapperPath = path.join(binDir, process.platform === "win32" ? "agy.cmd" : "agy");
    await fs.writeFile(
      modelsFile,
      JSON.stringify([
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
      ]),
      "utf8",
    );
    await fs.writeFile(
      scriptPath,
      `
import fs from "node:fs";
import readline from "node:readline";
const args = process.argv.slice(2);
const modelsFile = ${JSON.stringify(modelsFile)};
if (args.includes("--version")) { process.stdout.write("1.5.30\\n"); process.exit(0); }
if (args[0] === "acp") {
  const logIdx = args.indexOf("--log-file");
  if (logIdx >= 0 && args[logIdx + 1]) {
    fs.writeFileSync(args[logIdx + 1], "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set\\n");
  }
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } });
    } else if (msg.method === "session/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessions: [] } });
    } else if (msg.method === "session/new") {
      const options = JSON.parse(fs.readFileSync(modelsFile, "utf8"));
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: ${JSON.stringify(SESSION_UUID)},
          configOptions: [{ id: "model", category: "model", type: "select", currentValue: options[0].value, options }],
        },
      });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  });
}
`,
      "utf8",
    );
    await fs.writeFile(wrapperPath, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${binDir}${path.delimiter}${originalPath ?? ""}`;
    clearAntigravityExecutableCacheForTests();

    let pricingHtml = SAMPLE_MODEL_GARDEN_HTML;
    let pricingFetches = 0;
    const fetchImpl: typeof fetch = Object.assign(
      (async (input: RequestInfo | URL) => {
        pricingFetches += 1;
        return new Response(
          String(input).includes("partner-models") ? SAMPLE_PARTNER_PRICING_HTML : pricingHtml,
          { status: 200 },
        );
      }) as typeof fetch,
      { preconnect: () => {} },
    );

    const accounts = new AntigravityAccounts(
      root,
      async () => ({ env: {}, route: { mode: "direct" } }) as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { fetchImpl },
    );
    const { account } = await seedConnectedAccount(root, accounts, "Models");

    // 1. First listModels fetches and caches official pricing.
    const first = await accounts.listModels(account.id);
    expect(pricingFetches).toBe(2);
    expect(first.models.find((m) => m.id === "gemini-4-neon")?.apiPricing?.windows[0]?.shortContext.input).toBe(3);

    // 2. Refreshing with the exact same models reuses disk pricing cache (no extra fetch).
    const second = await accounts.listModels(account.id, undefined, true);
    expect(pricingFetches).toBe(2);
    expect(second.models.find((m) => m.id === "gemini-3.8-flash")?.apiPricing?.windows).toHaveLength(2);

    // 3. When AGY introduces a new model on refresh, pricing refetches and attaches to the new model.
    pricingHtml = SAMPLE_MODEL_GARDEN_HTML.replace("Gemini Helium", "Gemini 5 Oxygen");
    await fs.writeFile(
      modelsFile,
      JSON.stringify([
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "gemini-5-oxygen", name: "Gemini 5 Oxygen" },
      ]),
      "utf8",
    );
    const third = await accounts.listModels(account.id, undefined, true);
    expect(pricingFetches).toBe(4);
    expect(third.models.find((m) => m.id === "gemini-5-oxygen")?.apiPricing?.windows[0]?.shortContext).toEqual({
      input: 1.5,
      output: 7.5,
      cacheRead: 0.075,
      cacheWrite: 1.875,
      cacheWriteStartsAt: Date.UTC(2027, 0, 12),
    });

    // 4. Cached wake models carry the persisted pricing without network calls.
    const wakeModels = await accounts.listCachedWakeModels();
    expect(wakeModels.find((m) => m.id === "gemini-5-oxygen")?.apiPricing?.windows[0]?.shortContext.input).toBe(1.5);
  } finally {
    process.env.PATH = originalPath;
    clearAntigravityExecutableCacheForTests();
    await fs.rm(root, { recursive: true, force: true });
  }
});
