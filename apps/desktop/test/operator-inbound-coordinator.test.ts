import { describe, expect, test } from "bun:test";
import type { NormalizedInboundMessage } from "../src/shared/im-channel";
import type { MessageBatchRecord, PrincipalRecord } from "../src/shared/im-operator";
import { OperatorInboundCoordinator } from "../src/main/operator-inbound-coordinator";

function makePrincipal(id: string, role: PrincipalRecord["role"]): PrincipalRecord {
  return {
    id,
    role,
    displayName: id,
    note: "",
    allowedProjects: [],
    allowedDocScopes: [],
    autoDeliverReply: false,
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    identities: [],
  };
}

function makeMessage(
  id: string,
  text: string,
  senderPlatformId: string,
  occurredAt = new Date().toISOString(),
): NormalizedInboundMessage {
  return {
    channelId: "feishu:default",
    platform: "feishu",
    platformEventId: `ev_${id}`,
    platformMessageId: `om_${id}`,
    address: {
      channelId: "feishu:default",
      platform: "feishu",
      chatType: "group",
      chatId: "oc_test",
      threadKey: "om_root",
    },
    senderPlatformId,
    mentionedBot: true,
    text,
    attachments: [],
    occurredAt,
    rawMeta: {},
  };
}

describe("OperatorInboundCoordinator", () => {
  test("enforces sleep backlog guard and non-owner RPM rate limit while exempting owner", () => {
    const now = Date.parse("2026-12-09T10:00:00.000Z");
    const coordinator = new OperatorInboundCoordinator({
      getFlowControl: () => ({
        debounceWindowMs: 0,
        debounceMaxWaitMs: 0,
        maxTriageConcurrency: 2,
        nonOwnerRpmLimit: 2,
        sleepBacklogThresholdMinutes: 30,
      }),
      getPolicyRevision: () => 1,
      onBatchUpdated: () => {},
      onDispatchBatch: async () => {},
      now: () => now,
    });

    try {
      const guest = makePrincipal("prn_guest", "guest");
      const owner = makePrincipal("owner", "owner");

      // Stale message (45 min old) -> backlog_held
      const stale = coordinator.checkPreGuards(
        makeMessage("stale", "老消息", "ou_g", "2026-12-09T09:15:00.000Z"),
        guest,
      );
      expect(stale.allowed).toBe(false);
      if (!stale.allowed) expect(stale.ingestStatus).toBe("backlog_held");

      // Non-owner RPM limit = 2 -> 3rd message within 1 min is rate_limited
      const freshIso = "2026-12-09T09:59:50.000Z";
      expect(coordinator.checkPreGuards(makeMessage("g1", "1", "ou_g", freshIso), guest).allowed).toBe(true);
      expect(coordinator.checkPreGuards(makeMessage("g2", "2", "ou_g", freshIso), guest).allowed).toBe(true);
      const third = coordinator.checkPreGuards(makeMessage("g3", "3", "ou_g", freshIso), guest);
      expect(third.allowed).toBe(false);
      if (!third.allowed) expect(third.ingestStatus).toBe("rate_limited");

      // Owner is exempt from non-owner RPM limit
      for (let i = 0; i < 5; i++) {
        expect(
          coordinator.checkPreGuards(makeMessage(`o${i}`, `cmd ${i}`, "ou_o", freshIso), owner).allowed,
        ).toBe(true);
      }
    } finally {
      coordinator.close();
    }
  });

  test("coalesces burst messages from same sender within debounce window into a single batch", async () => {
    const dispatched: MessageBatchRecord[] = [];
    const coordinator = new OperatorInboundCoordinator({
      getFlowControl: () => ({
        debounceWindowMs: 40,
        debounceMaxWaitMs: 200,
        maxTriageConcurrency: 2,
        nonOwnerRpmLimit: 10,
        sleepBacklogThresholdMinutes: 30,
      }),
      getPolicyRevision: () => 3,
      onBatchUpdated: () => {},
      onDispatchBatch: async (batch) => {
        dispatched.push(batch);
      },
    });

    try {
      const owner = makePrincipal("owner", "owner");
      const r1 = coordinator.submit({
        eventId: "iev_1",
        message: makeMessage("m1", "第一句：帮我看看", "ou_owner"),
        principal: owner,
      });
      const r2 = coordinator.submit({
        eventId: "iev_2",
        message: makeMessage("m2", "第二句：支付服务日志", "ou_owner"),
        principal: owner,
      });

      expect(r1.coalesced).toBe(false);
      expect(r2.coalesced).toBe(true);
      expect(r2.batch.id).toBe(r1.batch.id);
      expect(r2.batch.eventIds).toEqual(["iev_1", "iev_2"]);

      await new Promise((resolve) => setTimeout(resolve, 90));
      expect(dispatched.length).toBe(1);
      expect(dispatched[0]?.combinedText).toBe("第一句：帮我看看\n第二句：支付服务日志");
    } finally {
      coordinator.close();
    }
  });

  test("reserves at least one concurrency slot for Owner (P0) even when non-owner slots are saturated", async () => {
    const startedOrder: string[] = [];
    const resolvers = new Map<string, () => void>();

    const coordinator = new OperatorInboundCoordinator({
      getFlowControl: () => ({
        debounceWindowMs: 0,
        debounceMaxWaitMs: 0,
        maxTriageConcurrency: 2, // maxNonOwner = 1, 1 slot reserved for Owner (P0)
        nonOwnerRpmLimit: 20,
        sleepBacklogThresholdMinutes: 30,
      }),
      getPolicyRevision: () => 1,
      onBatchUpdated: () => {},
      onDispatchBatch: async (batch) => {
        startedOrder.push(batch.combinedText);
        await new Promise<void>((resolve) => {
          resolvers.set(batch.combinedText, resolve);
        });
      },
    });

    try {
      const guest1 = makePrincipal("prn_g1", "guest");
      const guest2 = makePrincipal("prn_g2", "guest");
      const owner = makePrincipal("owner", "owner");

      // Submit 2 guest messages: only 1 should start (1 slot reserved for P0)
      coordinator.submit({
        eventId: "e_g1",
        message: makeMessage("g1", "guest_1", "ou_g1"),
        principal: guest1,
      });
      coordinator.submit({
        eventId: "e_g2",
        message: makeMessage("g2", "guest_2", "ou_g2"),
        principal: guest2,
      });

      expect(startedOrder).toEqual(["guest_1"]);
      expect(coordinator.getStats().activeNonOwner).toBe(1);
      expect(coordinator.getStats().queued).toBe(1);

      // Owner message arrives while guest_1 is still running -> MUST start immediately in reserved slot!
      coordinator.submit({
        eventId: "e_o1",
        message: makeMessage("o1", "owner_urgent", "ou_owner"),
        principal: owner,
      });
      expect(startedOrder).toEqual(["guest_1", "owner_urgent"]);

      // Finish guest_1 -> guest_2 now runs
      resolvers.get("guest_1")?.();
      resolvers.get("owner_urgent")?.();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(startedOrder).toEqual(["guest_1", "owner_urgent", "guest_2"]);
      resolvers.get("guest_2")?.();
    } finally {
      coordinator.close();
    }
  });
});

test("飞书主人分身指令不合并，普通入站并发占满时仍可执行", async () => {
  const seen: string[] = [];
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const coordinator = new OperatorInboundCoordinator({
    ownerSubtaskControls: true,
    getFlowControl: () => ({
      debounceWindowMs: 500,
      debounceMaxWaitMs: 1000,
      maxTriageConcurrency: 1,
      nonOwnerRpmLimit: 5,
      sleepBacklogThresholdMinutes: 5,
    }),
    getPolicyRevision: () => 1,
    onBatchUpdated: () => {},
    onDispatchBatch: async (batch) => {
      seen.push(batch.combinedText);
      if (batch.combinedText === "普通消息") await held;
    },
  });
  const submit = (id: string, text: string, owner = true, quote?: string) =>
    coordinator.submit({
      eventId: id,
      principal: makePrincipal(owner ? "own" : "guest", owner ? "owner" : "colleague"),
      message: {
        ...makeMessage(id, text, owner ? "own" : "guest"),
        rawMeta: quote ? { quotedMessageId: "om_ref", quotedText: quote } : {},
      },
    });
  try {
    submit("1", "普通消息");
    coordinator.flushAll();
    submit("2", "S-0123456789ab 追加 国内");
    submit("3", "停止", true, "任务 S-0123456789ab");
    submit("4", "S-0123456789ab 停止", false);
    await Bun.sleep(5);
    expect(seen).toEqual(["普通消息", "S-0123456789ab 追加 国内", "停止"]);
    expect(coordinator.getStats().debouncing).toBe(1);
  } finally {
    finish();
    coordinator.close();
  }
});
