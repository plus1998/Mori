import { expect, test } from "bun:test";
import { CodexAppServerClient } from "@eco/runtime";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CodexLoginLifecycleStore, codexLoginIntentFingerprint, sameCodexDispatchRoles } from "../src/main/codex-login-lifecycle-store";
import { assertCodexManualRetryHistory, retryUnsentCodexDispatch } from "../src/main/codex-manual-dispatch-retry";
import { prepareAcceptedConversationV2MessageFinalization } from "../src/main/conversation-v2-accepted-finalization";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { freezeCodexSessionRoleDefinitions, projectSubagentDefinitions } from "../src/main/project-subagent-runtime";
import type { PromptImageAttachment } from "../src/shared/ipc";

const mainBinding = codexLoginIntentFingerprint(["fake-model", "fixture-account"]);
const image: PromptImageAttachment = { mediaType: "image/png", byteLength: 73, contentRef: `sha256:${"a".repeat(64)}` };
const definitions = projectSubagentDefinitions(undefined, [], undefined, "codex");
const roleIds = definitions.map(role => role.roleId);
const order = [roleIds[1]!, roleIds[0]!, roleIds[2]!];
const frozen = () => freezeCodexSessionRoleDefinitions(order.map(roleId => ({ roleId, enabled: true, selection: { mode: "follow-main" } })), definitions).map(role => role.roleId);

function fixture(text = "Original local-only fixture", attachments: PromptImageAttachment[] = [image], first = true, dbPath = ":memory:") {
  const db = new DatabaseSync(dbPath);
  const ledger = new CodexLoginLifecycleStore(db);
  const v2 = new ConversationV2Store(db);
  ledger.initialize();
  v2.initialize();
  const saved = v2.sendMessage({ principalId: "desktop-local", conversationId: "mori-thread", clientCommandId: "original-send",
    text, attachments }, { onAccepted: (_db, reply) => ledger.accept({ threadId: "mori-thread", requestId: "original-dispatch",
      start: first, requestFingerprint: codexLoginIntentFingerprint([text, attachments]), rosterRevision: 1,
      roleId: roleIds[0]!, roleIds, scope: "roster", mainBindingFingerprint: mainBinding, messageId: reply.messageId,
    }) });
  const threadId = saved.conversationId, messageId = saved.messageId, requestId = "original-dispatch";
  const receipt = () => ledger.get(requestId)!;
  const failBubble = () => v2.appendRuntime({ conversationId: threadId, eventId: "original-failure", type: "message.finalized",
    occurredAt: "2026-12-18T03:03:21.462Z", messageId, payload: { status: "failed" } });
  const command = (clientCommandId = "clicked-retry") => ({ receipt: receipt(), message: v2.getMessage(threadId, messageId)!,
    expectedHistoryRevision: v2.head(threadId).historyRevision, requestedPrompt: text, hasImages: attachments.length > 0,
    desktopExplicitRetry: true, principalId: "desktop-local", clientCommandId });
  return { db, ledger, v2, threadId, messageId, requestId, receipt, failBubble, command };
}

// A deterministic stdio JSON-RPC peer. It never reads auth, starts tools, or opens a network connection.
async function fakeCodex() {
  const child = spawn(process.execPath, ["-e", `
    const { createInterface } = require('node:readline'); let turns = 0;
    createInterface({ input: process.stdin }).on('line', line => {
      const {id, method, params} = JSON.parse(line); if (id === undefined) return;
      const result = method === 'initialize' ? {} : { id: 'fixture-turn-' + (++turns), observed: params, turns };
      process.stdout.write(JSON.stringify({id, result}) + '\\n');
    });
  `], { stdio: ["pipe", "pipe", "pipe"], env: {} });
  const client = CodexAppServerClient.attachToProcess(child, { timeoutMs: 5000 });
  try { await client.initialize(); }
  catch (error) { child.kill(); throw error; }
  return { client, close: () => child.kill() };
}

test("the catalog and frozen first-send roster may disagree on order without changing native authorization", async () => {
  const f = fixture();
  const peer = await fakeCodex();
  try {
    expect(roleIds.map(id => id.split("/").at(-1))).toEqual(["default", "explorer", "worker"]);
    expect(frozen()).toEqual(order);
    expect(frozen()).not.toEqual(f.receipt().roleIds);
    expect(sameCodexDispatchRoles(f.receipt(), frozen())).toBeTrue();
    for (const changed of [[order[0]!, order[0]!, order[2]!], [order[0]!, order[1]!, "other/worker"], order.slice(1), []])
      expect(sameCodexDispatchRoles(f.receipt(), changed)).toBeFalse();
    expect(sameCodexDispatchRoles({ roleIds }, order)).toBeFalse();
    expect(f.ledger.attempt(f.requestId, f.threadId, 2, roleIds, "original-native", mainBinding, "roster")).toBeFalse();
    expect(f.ledger.attempt(f.requestId, f.threadId, 1, roleIds, "original-native", codexLoginIntentFingerprint(["another-account"]), "roster")).toBeFalse();
    expect(f.ledger.attempt(f.requestId, f.threadId, 1, order, "original-native", mainBinding, "roster")).toBeFalse();
    expect(f.ledger.attempt(f.requestId, f.threadId, 1, f.receipt().roleIds, "original-native", mainBinding, "roster")).toBeTrue();
    const ack = await peer.client.request<{id: string; turns: number}>("turn/start", { threadId: "original-native" });
    expect(ack.turns).toBe(1);
    expect(f.ledger.confirm(f.requestId, f.threadId, "original-native", ack.id)).toBeTrue();
  } finally { peer.close(); f.db.close(); }
});

test("explicit not_sent retry sends the original text and image once on the original thread, then confirms that same bubble", async () => {
  const f = fixture(undefined, [image], false);
  const peer = await fakeCodex();
  try {
    expect(f.ledger.settleLocalFailure(f.requestId, f.threadId)?.status).toBe("not_sent");
    f.failBubble();
    const original = f.command();
    let finish!: () => void;
    const latch = new Promise<void>(resolve => finish = resolve);
    let rpcCount = 0;
    const deps: Parameters<typeof retryUnsentCodexDispatch<string>>[1] = {
      ledger: f.ledger, v2: f.v2, getNativeThreadId: () => "original-native", assertReady: () => {},
      currentResult: () => "replayed", onPreparationFailure: () => {},
      start: async (retry, prompt, attachments) => {
        await latch;
        expect(retry.messageId).toBe(f.messageId);
        expect(retry.nativeThreadId).toBe("original-native");
        assertCodexManualRetryHistory(f.v2, f.threadId, retry);
        // A late callback from the original send cannot settle or adopt the retry.
        expect(f.ledger.settleLocalFailure(f.requestId, f.threadId)).toBeUndefined();
        expect(f.ledger.attempt(f.requestId, f.threadId, 1, roleIds, "original-native", mainBinding, "roster")).toBeFalse();
        expect(f.ledger.attempt(f.requestId, f.threadId, 1, roleIds, "original-native", mainBinding, "roster", retry.key)).toBeTrue();
        rpcCount++;
        const ack = await peer.client.request<{id: string; observed: unknown; turns: number}>("turn/start", {
          threadId: retry.nativeThreadId, prompt, attachments,
        });
        expect(ack.observed).toEqual({ threadId: "original-native", prompt: original.message.body, attachments: [image] });
        expect(ack.turns).toBe(1);
        expect(f.ledger.confirm(f.requestId, f.threadId, "original-native", ack.id)).toBeFalse();
        expect(f.ledger.confirm(f.requestId, f.threadId, "original-native", ack.id, retry.key)).toBeTrue();
        expect(f.ledger.confirmedUnfinalized().map(row => row.messageId)).toEqual([f.messageId]);
        const commit = await prepareAcceptedConversationV2MessageFinalization({ store: f.v2, conversationId: f.threadId,
          messageIds: [f.messageId], resolveAttachments: async (saved) => [...saved], createPreviews: () => [{ id: "test-image", mediaType: "image/png", data: "YWJj" }],
          hasConfirmedFailedDelivery: id => f.ledger.forMessage(f.threadId, id)?.status === "confirmed",
        });
        commit(); commit();
        return "submitted";
      },
    };
    const explicit = retryUnsentCodexDispatch(original, deps);
    await expect(retryUnsentCodexDispatch(f.command(), deps)).resolves.toBe("replayed");
    await expect(retryUnsentCodexDispatch(f.command("second-click"), deps)).rejects.toThrow("正在处理");
    expect(f.v2.getMessage(f.threadId, f.messageId)?.status).toBe("failed");
    finish();
    await expect(explicit).resolves.toBe("submitted");
    await expect(retryUnsentCodexDispatch(f.command(), deps)).resolves.toBe("replayed");
    await expect(retryUnsentCodexDispatch(f.command("after-ack"), deps)).rejects.toThrow("已接收");
    expect(rpcCount).toBe(1);
    const [updated] = f.v2.listUserMessages(f.threadId);
    expect(f.v2.listUserMessages(f.threadId)).toHaveLength(1);
    expect(updated).toMatchObject({ messageId: f.messageId, status: "final", body: original.message.body,
      occurredAt: original.message.occurredAt, attachments: [{ ...image, data: "YWJj" }] });
    expect(f.ledger.confirmedUnfinalized()).toHaveLength(0);
  } finally { peer.close(); f.db.close(); }
});

test("unknown, attempted, stale history, remotely invoked, or changed authorization do not claim a retry", async () => {
  for (const scenario of ["attempted", "unknown", "changed-history", "changed-model", "changed-roster", "changed-approval", "remote", "different-message", "bad-image", "missing-native"] as const) {
    const f = fixture(undefined, scenario === "bad-image" ? [{ mediaType: "image/png", data: "YWJj" }] : [image], scenario !== "missing-native");
    try {
      if (scenario === "attempted" || scenario === "unknown")
        expect(f.ledger.attempt(f.requestId, f.threadId, 1, roleIds, "original-native", mainBinding, "roster")).toBeTrue();
      if (scenario !== "attempted") f.ledger.settleLocalFailure(f.requestId, f.threadId);
      f.failBubble();
      if (scenario === "changed-approval") f.v2.appendRuntime({ conversationId: f.threadId,
        eventId: "runtime-change", type: "noop", occurredAt: "2026-12-18T03:04:21.462Z",
        payload: { reason: "thread configuration changed", source: { metadata: { liveType: "thread.runtime_config_updated" } } },
      });
      const command = f.command();
      if (scenario === "changed-history") command.expectedHistoryRevision++;
      if (scenario === "remote") command.desktopExplicitRetry = false;
      if (scenario === "different-message") command.requestedPrompt = "Different content";
      let starts = 0;
      await expect(retryUnsentCodexDispatch(command, { ledger: f.ledger, v2: f.v2, getNativeThreadId: () => undefined,
        currentResult: () => "replayed", onPreparationFailure: () => {}, assertReady: () => {
          if (scenario === "changed-model" || scenario === "changed-roster") throw new Error(scenario);
        }, start: async () => { starts++; return "submitted"; },
      })).rejects.toThrow();
      expect(starts, scenario).toBe(0);
      expect(f.receipt().retryKey, scenario).toBeUndefined();
    } finally { f.db.close(); }
  }
});

test("one manual command is not replayable after a second preflight failure; a genuinely new click may retry", async () => {
  const f = fixture("", [image]);
  try {
    f.ledger.settleLocalFailure(f.requestId, f.threadId);
    f.failBubble();
    let starts = 0;
    const deps: Parameters<typeof retryUnsentCodexDispatch<string>>[1] = {
      ledger: f.ledger, v2: f.v2, currentResult: () => "replayed", assertReady: () => {}, getNativeThreadId: () => undefined,
      start: async () => { starts++; throw new Error("local preflight failed"); },
      onPreparationFailure: retry => { f.ledger.settleLocalFailure(f.requestId, f.threadId, retry.key); },
    };
    await expect(retryUnsentCodexDispatch(f.command(), deps)).rejects.toThrow("local preflight");
    const firstRetryKey = f.receipt().retryKey;
    expect(f.receipt().status).toBe("not_sent");
    await expect(retryUnsentCodexDispatch(f.command(), deps)).resolves.toBe("replayed");
    await expect(retryUnsentCodexDispatch(f.command("another-click"), deps)).rejects.toThrow("local preflight");
    expect(starts).toBe(2);
    expect(f.receipt().retryKey).not.toBe(firstRetryKey);
    await expect(retryUnsentCodexDispatch(f.command(), deps)).resolves.toBe("replayed");
    expect(f.ledger.settleLocalFailure(f.requestId, f.threadId, firstRetryKey)).toBeUndefined();
  } finally { f.db.close(); }
});

test("restart recovery only settles the manual attempt, never gives the old click authority to replay", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mori-manual-retry-proof-"));
  try {
    for (const attempted of [false, true]) {
      const file = path.join(dir, `synthetic-${attempted}.sqlite`);
      const f = fixture(undefined, [], true, file);
      const key = codexLoginIntentFingerprint(["manual", attempted]), fp = codexLoginIntentFingerprint(["content", attempted]);
      try {
        f.ledger.settleLocalFailure(f.requestId, f.threadId);
        f.failBubble();
        expect(f.ledger.claimManualRetry(f.receipt(), key, fp)).toBe("claimed");
        if (attempted) expect(f.ledger.attempt(f.requestId, f.threadId, 1, roleIds, "fixture-native", mainBinding, "roster", key)).toBeTrue();
      } finally { f.db.close(); }
      const reopened = new DatabaseSync(file);
      try {
        const ledger = new CodexLoginLifecycleStore(reopened); ledger.initialize();
        expect(ledger.interrupted()).toHaveLength(1);
        const [interrupted] = ledger.interrupted();
        expect(interrupted?.retryKey).toBe(key);
        const settled = ledger.settleLocalFailure(f.requestId, f.threadId, interrupted?.retryKey);
        expect(settled?.status).toBe(attempted ? "unknown" : "not_sent");
        expect(ledger.claimManualRetry(settled!, key, fp)).toBe("replay");
        expect(ledger.attempt(f.requestId, f.threadId, 1, roleIds, "fixture-native", mainBinding, "roster", key)).toBeFalse();
      } finally { reopened.close(); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
