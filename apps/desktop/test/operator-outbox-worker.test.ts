import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelCapabilities,
  OutboundCardSpec,
} from "../src/shared/im-channel";
import { IMChannelRegistry } from "../src/main/im-channel-registry";
import { markFeishuReplyNotDispatched } from "../src/main/mori-feishu-reply";
import { OperatorOutboxWorker } from "../src/main/operator-outbox-worker";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";

const noopSecretCodec: OperatorSecretCodec = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(plain, "utf8"),
  decrypt: (buf) => buf.toString("utf8"),
};

const caps: IMChannelCapabilities = {
  reactions: true,
  typingIndicator: false,
  threads: true,
  interactiveCards: true,
  cardUpdateInPlace: true,
  groupChat: true,
  mentions: true,
  directMessageByUser: true,
  userDirectory: true,
  sharedChatMembers: true,
  richAttachments: true,
  recallMessage: true,
  urgentMessage: true,
};

function makeAddress(chatId = "oc_test"): ChannelAddress {
  return {
    channelId: "feishu:default",
    platform: "feishu",
    chatType: "group",
    chatId,
    threadKey: "om_origin",
    replyToMessageId: "om_origin",
  };
}

describe("OperatorOutboxWorker", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setup(options?: {
    state?: ChannelRuntimeStatus["state"];
    failSendCardTimes?: number;
    failPatchCardAlways?: boolean;
  }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mori-outbox-worker-"));
    dirs.push(dir);
    const store = new OperatorStore(path.join(dir, "op.sqlite"), noopSecretCodec);
    const registry = new IMChannelRegistry({});

    let state: ChannelRuntimeStatus["state"] = options?.state ?? "connected";
    let remainingCardFailures = options?.failSendCardTimes ?? 0;
    const sentCards: Array<{ address: ChannelAddress; card: OutboundCardSpec }> = [];
    const patchedCards: Array<{ messageId: string; card: OutboundCardSpec }> = [];
    const sentTexts: Array<{ address: ChannelAddress; text: string }> = [];

    const adapter: IMChannelAdapter = {
      id: "feishu:default",
      platform: "feishu",
      capabilities: caps,
      getStatus: () => ({ channelId: "feishu:default", platform: "feishu", state }),
      start: async () => {
        state = "connected";
      },
      stop: async () => {
        state = "disconnected";
      },
      sendText: async (address, text) => {
        sentTexts.push({ address, text });
        return { messageId: `om_txt_${sentTexts.length}` };
      },
      sendCard: async (address, card) => {
        if (remainingCardFailures > 0) {
          remainingCardFailures -= 1;
          throw markFeishuReplyNotDispatched(new Error("Feishu QPS limit 99991400"));
        }
        sentCards.push({ address, card });
        return { messageId: `om_card_${sentCards.length}` };
      },
      patchCard: async (messageId, card) => {
        if (options?.failPatchCardAlways) {
          throw markFeishuReplyNotDispatched(new Error("card_expired"));
        }
        patchedCards.push({ messageId, card });
      },
      addReaction: async () => {},
    };
    registry.register(adapter);

    return {
      store,
      registry,
      sentCards,
      patchedCards,
      sentTexts,
      setState: (next: ChannelRuntimeStatus["state"]) => {
        state = next;
      },
    };
  }

  test("retries transient send_card failure with exponential backoff and updates job statusCardMessageId", async () => {
    const { store, registry, sentCards } = setup({ failSendCardTimes: 1 });
    let fakeNow = Date.parse("2026-12-09T12:00:00.000Z");
    const boundCards: Array<{ jobId: string; messageId: string }> = [];

    const rec = store.enqueueOutbox({
      channelId: "feishu:default",
      coalesceKey: "job-status:job_1",
      opType: "send_card",
      payload: {
        jobId: "job_1",
        address: makeAddress(),
        card: { title: "执行中", tone: "blue", markdownBody: "正在运行" },
      },
      nextAttemptAt: new Date(fakeNow).toISOString(),
    });

    const worker = new OperatorOutboxWorker({
      store,
      registry,
      baseBackoffMs: 5_000,
      maxAttempts: 4,
      now: () => fakeNow,
      onCardSentForJob: (jobId, messageId) => boundCards.push({ jobId, messageId }),
    });

    // Attempt 1 fails -> rescheduled +5s
    const r1 = await worker.flushDue();
    expect(r1).toEqual({ processed: 1, sent: 0, retried: 1, failed: 0 });
    const after1 = store.getOutboxRecord(rec.id)!;
    expect(after1.status).toBe("pending");
    expect(after1.attempts).toBe(1);
    expect(after1.lastError).toContain("99991400");
    expect(after1.nextAttemptAt).toBe(new Date(fakeNow + 5_000).toISOString());

    // Before backoff elapses -> not due yet
    fakeNow += 2_000;
    const rEarly = await worker.flushDue();
    expect(rEarly.processed).toBe(0);

    // After backoff elapses -> succeeds and binds card messageId
    fakeNow += 3_500;
    const r2 = await worker.flushDue();
    expect(r2).toEqual({ processed: 1, sent: 1, retried: 0, failed: 0 });
    expect(sentCards.length).toBe(1);
    expect(boundCards).toEqual([{ jobId: "job_1", messageId: "om_card_1" }]);
    const after2 = store.getOutboxRecord(rec.id)!;
    expect(after2.status).toBe("sent");
    expect(after2.attempts).toBe(2);
    expect(after2.lastError).toBeUndefined();

    store.close();
  });

  test("marks permanent failure honestly once maxAttempts is exhausted", async () => {
    const { store, registry } = setup({ failPatchCardAlways: true });
    let fakeNow = Date.parse("2026-12-09T12:00:00.000Z");
    const permanentFailures: Array<{ id: string; error: string }> = [];

    const rec = store.enqueueOutbox({
      channelId: "feishu:default",
      opType: "patch_card",
      payload: {
        cardMessageId: "om_old",
        card: { title: "完成", tone: "green", markdownBody: "done" },
      },
      nextAttemptAt: new Date(fakeNow).toISOString(),
    });

    const worker = new OperatorOutboxWorker({
      store,
      registry,
      baseBackoffMs: 1_000,
      maxAttempts: 2,
      now: () => fakeNow,
      onPermanentFailure: (record, err) => permanentFailures.push({ id: record.id, error: err }),
    });

    const r1 = await worker.flushDue();
    expect(r1.retried).toBe(1);

    fakeNow += 2_000;
    const r2 = await worker.flushDue();
    expect(r2.failed).toBe(1);

    const finalRec = store.getOutboxRecord(rec.id)!;
    expect(finalRec.status).toBe("failed");
    expect(finalRec.attempts).toBe(2);
    expect(finalRec.lastError).toContain("card_expired");
    expect(permanentFailures).toEqual([{ id: rec.id, error: "card_expired" }]);

    store.close();
  });

  test("retains a legacy stale sending record as unknown after a crash", async () => {
    const { store, registry, sentTexts } = setup();
    let fakeNow = Date.parse("2026-12-09T12:00:00.000Z");

    const rec = store.enqueueOutbox({
      channelId: "feishu:default",
      opType: "send_message",
      payload: {
        address: makeAddress(),
        text: "补偿消息",
      },
      nextAttemptAt: new Date(fakeNow).toISOString(),
    });
    store.updateOutboxStatus(rec.id, "sending", { attempts: 1 });

    // Advance time beyond staleSendingMs so recoverStaleSending reclaims it
    fakeNow = Date.now() + 5 * 60_000;
    const worker = new OperatorOutboxWorker({
      store,
      registry,
      staleSendingMs: 60_000,
      now: () => fakeNow,
    });

    const summary = await worker.flushDue();
    expect(summary).toEqual({ processed: 0, sent: 0, retried: 0, failed: 0 });
    expect(sentTexts).toHaveLength(0);
    expect(store.getOutboxRecord(rec.id)?.status).toBe("unknown");

    store.close();
  });
});
