import { afterEach, describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import type { ConversationMessageOrigin } from "@eco/shared";
import type {
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  OutboundCardSpec,
  ReactionEmoji,
} from "../src/shared/im-channel";
import type { SessionMessagingChangedEvent } from "../src/shared/session-messaging";
import { FEISHU_CAPABILITIES, type FeishuAdapterConfig } from "../src/main/feishu-im-adapter";
import type { DispatchThreadSnapshot } from "../src/main/operator-dispatch-service";
import {
  DEFAULT_FEISHU_CHANNEL_ID,
  OperatorHost,
  operatorSessionIdForAssistant,
} from "../src/main/operator-host";
import type { OperatorSecretCodec } from "../src/main/operator-store";
import {
  SessionMessageBus,
  type SessionThreadInfo,
  type SessionThreadLiveState,
} from "../src/main/session-message-bus";
import {
  SessionMessageStore,
  type StoredSessionMessage,
} from "../src/main/session-message-store";

const dbs: DatabaseSync[] = [];
const buses: SessionMessageBus[] = [];
const hosts: OperatorHost[] = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) {
    await host.close();
  }
  for (const bus of buses.splice(0)) {
    bus.dispose();
  }
  for (const db of dbs.splice(0)) {
    db.close();
  }
});

function createTestSecretCodec(): OperatorSecretCodec {
  return {
    isAvailable: () => true,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => Buffer.from(ciphertext.slice(4), "base64").toString("utf8"),
  };
}

class RecordingFeishuAdapter implements IMChannelAdapter {
  readonly id: string;
  readonly platform = "feishu" as const;
  readonly capabilities = FEISHU_CAPABILITIES;
  handlers?: IMChannelHandlers;
  sentTexts: Array<{ address: ChannelAddress; text: string }> = [];
  sentCards: Array<{ address: ChannelAddress; card: OutboundCardSpec; messageId: string }> = [];
  patchedCards: Array<{ cardMessageId: string; card: OutboundCardSpec }> = [];
  directMessages: Array<{ userId: string; text?: string; card?: OutboundCardSpec; messageId: string }> = [];
  reactions: Array<{ messageId: string; emoji: ReactionEmoji }> = [];

  constructor(config: FeishuAdapterConfig) {
    this.id = config.channelId;
  }

  getStatus(): ChannelRuntimeStatus {
    return { channelId: this.id, platform: "feishu", state: "connected" };
  }
  async start(handlers: IMChannelHandlers): Promise<void> {
    this.handlers = handlers;
  }
  async stop(): Promise<void> {}
  async addReaction(messageId: string, emoji: ReactionEmoji): Promise<void> {
    this.reactions.push({ messageId, emoji });
  }
  async sendText(address: ChannelAddress, text: string): Promise<{ messageId: string }> {
    this.sentTexts.push({ address, text });
    return { messageId: `om_txt_${this.sentTexts.length}` };
  }
  async sendCard(address: ChannelAddress, card: OutboundCardSpec): Promise<{ messageId: string }> {
    const messageId = `om_card_${this.sentCards.length + 1}`;
    this.sentCards.push({ address, card, messageId });
    return { messageId };
  }
  async patchCard(cardMessageId: string, card: OutboundCardSpec): Promise<void> {
    this.patchedCards.push({ cardMessageId, card });
  }
  async sendDirectToUser(
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec },
  ): Promise<{ messageId: string }> {
    const messageId = `om_dm_${this.directMessages.length + 1}`;
    this.directMessages.push({ userId: platformUserId, ...payload, messageId });
    return { messageId };
  }
}

interface DeliveredBusEnvelope {
  conversationId: string;
  clientCommandId: string;
  text: string;
  delivery: "steer" | "queue";
  origin: Extract<ConversationMessageOrigin, { kind: "session_message" }>;
  v2MessageId: string;
}

function createBusHarness(options: { assistantId: string; operatorThreadId?: string }) {
  const db = new DatabaseSync(":memory:");
  dbs.push(db);
  const store = new SessionMessageStore(db);
  const operatorId =
    options.operatorThreadId?.trim() || operatorSessionIdForAssistant(options.assistantId);
  const threads = new Map<string, SessionThreadInfo>([
    [
      operatorId,
      {
        conversationId: operatorId,
        title: `Operator (${options.assistantId})`,
        workspacePath: "/work/pay",
        projectName: "IM Operator",
        updatedAt: "2026-12-24T00:00:00.000Z",
      },
    ],
  ]);
  const liveStates = new Map<string, SessionThreadLiveState>();
  const delivered: DeliveredBusEnvelope[] = [];
  const emittedEvents: SessionMessagingChangedEvent[] = [];
  const subscribedMessages: StoredSessionMessage[] = [];
  let v2Seq = 0;

  const bus = new SessionMessageBus(store, {
    listThreads: () => [...threads.values()],
    getThread: (id) => threads.get(id),
    getThreadLiveState: (id) => liveStates.get(id) ?? { busy: false, awaitingUser: false },
    spawnThread: async () => {
      throw new Error("unexpected spawnThread");
    },
    deliverToThread: async (request) => {
      v2Seq += 1;
      const v2MessageId = `v2_msg_${v2Seq}`;
      delivered.push({ ...request, v2MessageId });
      return {
        status: "started_turn",
        v2MessageId,
        turnId: `turn_${v2Seq}`,
      };
    },
    notifyChanged: (event) => {
      emittedEvents.push(event);
    },
  });
  buses.push(bus);
  bus.onMessage((msg) => {
    subscribedMessages.push(msg);
  });

  return {
    store,
    bus,
    operatorId,
    threads,
    liveStates,
    delivered,
    emittedEvents,
    subscribedMessages,
    registerThread(info: SessionThreadInfo) {
      threads.set(info.conversationId, info);
    },
  };
}

function parseMeta(raw?: string): Record<string, unknown> {
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

async function setupOperatorWithBus(options?: {
  assistantId?: string;
  operatorThreadId?: string;
  withBus?: boolean;
}) {
  const assistantId = options?.assistantId ?? "work_default";
  const withBus = options?.withBus ?? true;
  const busHarness = createBusHarness({
    assistantId,
    ...(options?.operatorThreadId ? { operatorThreadId: options.operatorThreadId } : {}),
  });
  let adapter!: RecordingFeishuAdapter;
  const threadSnapshots = new Map<string, DispatchThreadSnapshot>();

  const host = new OperatorHost({
    assistantId,
    dataDir: "/tmp",
    dbPath: ":memory:",
    secretCodec: createTestSecretCodec(),
    desktopProjects: () => [{ path: "/work/pay", name: "Pay Service" }],
    broadcastChanged: () => {},
    ...(withBus ? { sessionMessageBus: busHarness.bus } : {}),
    ...(options?.operatorThreadId ? { operatorThreadId: options.operatorThreadId } : {}),
    createFeishuAdapter: (cfg) => {
      adapter = new RecordingFeishuAdapter(cfg);
      return adapter;
    },
    projectDispatch: {
      startProjectThread: async (req) => {
        const threadId = "thr_op_bus_1";
        busHarness.registerThread({
          conversationId: threadId,
          title: "支付超时修复",
          workspacePath: req.workspacePath,
          projectName: "Pay Service",
          updatedAt: "2026-12-24T00:00:00.000Z",
        });
        threadSnapshots.set(threadId, {
          id: threadId,
          workspacePath: req.workspacePath,
          title: "支付超时修复",
          status: "running",
          message: "",
        });
        return { threadId, title: "支付超时修复", status: "running" };
      },
      getThreadSnapshot: (id) => threadSnapshots.get(id),
    },
    onAcceptedBatch: async () => undefined,
  });
  hosts.push(host);

  host.saveProjectProfile({
    projectPath: "/work/pay",
    displayName: "Pay",
    enabledForOperator: true,
  });
  await host.saveFeishuChannel({
    config: {
      appId: "cli_bus_test",
      domain: "feishu",
      processingMode: "active",
      groupScopeMode: "allowlist",
      allowedChatIds: ["oc_pay"],
      groupRequireMention: false,
      directMessageMode: "owner_only",
    },
    appSecret: "sec_bus_test",
  });
  await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
  host.bindOwnerIdentity({
    channelId: DEFAULT_FEISHU_CHANNEL_ID,
    platformUserId: "ou_owner",
  });

  const owner = host.store.findPrincipalByIdentity(DEFAULT_FEISHU_CHANNEL_ID, "ou_owner")!;
  const job = await host.dispatcher!.enqueueAndMaybeStart({
    principal: owner,
    approvedByPrincipalId: owner.id,
    originChannelId: DEFAULT_FEISHU_CHANNEL_ID,
    originAddress: {
      channelId: DEFAULT_FEISHU_CHANNEL_ID,
      platform: "feishu",
      chatType: "group",
      chatId: "oc_pay",
      threadKey: "om_origin",
    },
    projectPath: "/work/pay",
    mode: "execute",
    promptBrief: "修复支付超时",
  });

  return {
    host,
    adapter: adapter!,
    busHarness,
    threadSnapshots,
    owner,
    job,
  };
}

describe("Operator <-> SessionMessageBus bidirectional bridge", () => {
  test("logs operator_report_progress, operator_ask_owner and operator_deliver via SessionMessageBus without regressing cards or memory governance", async () => {
    const { host, adapter, busHarness, job } = await setupOperatorWithBus({
      assistantId: "work_pay",
    });

    // Global pause + muting Operator endpoint must NOT block log_only audit messages
    busHarness.bus.setGlobalPaused(true);
    busHarness.bus.setMuted(busHarness.operatorId, true);

    // 1. operator_report_progress
    const progressRes = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_report_progress",
      args: { stage: "单测", percent: 65, summary: "已定位重试超时根因" },
    })) as { reported: boolean; patchedStatusCard: boolean; jobId: string };
    expect(progressRes.reported).toBe(true);
    expect(progressRes.patchedStatusCard).toBe(true);
    expect(host.store.getDispatchJob(job.id)?.progressText).toContain("65%");
    expect(adapter.patchedCards.length).toBeGreaterThanOrEqual(1);

    // 2. operator_ask_owner
    const askRes = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_ask_owner",
      args: { question: "重试次数改为 3 次还是 5 次？", options: ["3 次", "5 次"], urgency: "high" },
    })) as { sent: boolean; questionId: string; status: string };
    expect(askRes.sent).toBe(true);
    expect(askRes.status).toBe("waiting_owner");
    expect(adapter.directMessages.some((m) => m.card?.markdownBody.includes("重试次数"))).toBe(true);

    // 3. operator_deliver (with 1 owner auto-archive memory proposal)
    const deliverRes = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_deliver",
      args: {
        technicalSummary: "已完成重试超时修复并通过单测。",
        artifactPaths: ["apps/pay/retry.ts"],
        memoryProposals: [
          {
            type: "lesson",
            visibilityScope: "owner_only",
            title: "支付回调重试间隔约束",
            content: "外部支付网关要求最短重试间隔不少于 3 秒。",
          },
        ],
      },
    })) as {
      delivered: boolean;
      autoArchivedMemories: Array<{ memoryId: string; title: string }>;
      pendingOwnerProposals: Array<{ proposalId: string; title: string }>;
    };
    expect(deliverRes.delivered).toBe(true);
    expect(
      deliverRes.autoArchivedMemories.length + deliverRes.pendingOwnerProposals.length,
    ).toBe(1);
    expect(host.store.getDispatchJob(job.id)?.resultSummary).toContain("apps/pay/retry.ts");

    // Verify initial dispatch + 3 bridge messages landed on SessionMessageBus with correct meta & delivery
    const logged = busHarness.subscribedMessages;
    expect(logged.map((m) => m.metaKind)).toEqual([
      "operator.dispatch",
      "operator.progress",
      "operator.ask_owner",
      "operator.deliver",
    ]);
    expect(logged[0]!.fromConversationId).toBe("operator:work_pay");
    expect(logged[0]!.toConversationId).toBe(job.threadId);
    expect(logged[0]!.delivery).toBe("log_only");
    expect(logged[0]!.status).toBe("logged_only");

    const workToOperator = logged.slice(1);
    for (const msg of workToOperator) {
      expect(msg.fromConversationId).toBe(job.threadId);
      expect(msg.toConversationId).toBe("operator:work_pay");
      expect(msg.delivery).toBe("log_only");
      expect(msg.status).toBe("logged_only");
      expect(msg.countsForWake).toBe(false);
      const meta = parseMeta(msg.metaJson);
      expect(meta.jobId).toBe(job.id);
      expect(meta.channelId).toBe(DEFAULT_FEISHU_CHANNEL_ID);
      expect(meta.assistantId).toBe("work_pay");
    }
    expect(parseMeta(workToOperator[0]!.metaJson).stage).toBe("单测");
    expect(parseMeta(workToOperator[0]!.metaJson).percent).toBe(65);
    expect(parseMeta(workToOperator[1]!.metaJson).questionId).toBe(askRes.questionId);
    expect(parseMeta(workToOperator[1]!.metaJson).urgency).toBe("high");
    expect(parseMeta(workToOperator[2]!.metaJson).autoArchivedCount).toBe(
      deliverRes.autoArchivedMemories.length,
    );
    expect(parseMeta(workToOperator[2]!.metaJson).pendingProposalCount).toBe(
      deliverRes.pendingOwnerProposals.length,
    );
  });

  test("delivers Owner card reply and MCP reply follow-ups through SessionMessageBus with origin envelope and meta.kind", async () => {
    const { host, adapter, busHarness, job } = await setupOperatorWithBus({
      assistantId: "work_default",
    });

    // Ask question #1 -> Owner replies via interactive Feishu card button
    const ask1 = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_ask_owner",
      args: { question: "选哪个超时策略？", options: ["指数退避", "固定 5 秒"] },
    })) as { questionId: string };
    const askCard = adapter.directMessages.at(-1)?.card;
    const optionBtn = askCard!.buttons!.find((b) => b.value.questionId === ask1.questionId)!;

    const cardResp = await adapter.handlers!.onCardAction!({
      channelId: DEFAULT_FEISHU_CHANNEL_ID,
      platform: "feishu",
      operatorPlatformId: "ou_owner",
      cardMessageId: adapter.directMessages.at(-1)!.messageId,
      chatId: "oc_dm_owner",
      actionName: optionBtn.actionName,
      value: optionBtn.value,
      occurredAt: new Date().toISOString(),
    });
    expect(cardResp.toast?.type).toBe("success");
    expect(host.store.getDispatchJob(job.id)?.status).toBe("running");

    // Ask question #2 -> Operator replies via mori_im_reply_owner_question MCP tool
    const ask2 = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_ask_owner",
      args: { question: "是否同步更新监控阈值？" },
    })) as { questionId: string };
    const mcpReply = (await host.executeMoriImTool("mori_im_reply_owner_question", {
      questionId: ask2.questionId,
      answer: "同步调整到 8 秒",
    })) as { delivered: boolean; threadId: string };
    expect(mcpReply.delivered).toBe(true);
    expect(mcpReply.threadId).toBe(job.threadId);

    // Must go through SessionMessageBus
    expect(busHarness.delivered.length).toBe(2);

    const [first, second] = busHarness.delivered;
    expect(first!.conversationId).toBe(job.threadId);
    expect(first!.delivery).toBe("steer");
    expect(first!.origin.kind).toBe("session_message");
    expect(first!.origin.fromConversationId).toBe("operator:work_default");
    expect(first!.origin.metaKind).toBe("operator.dispatch_followup");
    expect(first!.text).toContain("<mori_session_message ");
    expect(first!.text).toContain('meta_kind="operator.dispatch_followup"');
    expect(first!.text).toContain("指数退避");

    expect(second!.origin.metaKind).toBe("operator.dispatch_followup");
    expect(second!.text).toContain("同步调整到 8 秒");

    const storedFollowUps = busHarness.store
      .listMessages({ threadId: job.threadId!, direction: "inbox" })
      .items.filter((m) => m.metaKind === "operator.dispatch_followup");
    expect(storedFollowUps.length).toBe(2);
    for (const row of storedFollowUps) {
      expect(row.fromConversationId).toBe("operator:work_default");
      expect(row.status).toBe("started_turn");
      const meta = parseMeta(row.metaJson);
      expect(meta.kind).toBe("operator.dispatch_followup");
      expect(meta.jobId).toBe(job.id);
      expect(meta.channelId).toBe(DEFAULT_FEISHU_CHANNEL_ID);
      expect(meta.assistantId).toBe("work_default");
    }
  });

  test("routes OperatorDispatchService existing-thread follow-up through SessionMessageBus", async () => {
    const { host, busHarness, owner, job } = await setupOperatorWithBus({
      assistantId: "work_default",
    });

    expect(job.threadId).toBeDefined();
    const followupJob = await host.dispatcher!.enqueueAndMaybeStart({
      principal: owner,
      approvedByPrincipalId: owner.id,
      originChannelId: DEFAULT_FEISHU_CHANNEL_ID,
      originAddress: {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        chatType: "group",
        chatId: "oc_pay",
        threadKey: "om_followup",
      },
      projectPath: "/work/pay",
      targetThreadId: job.threadId!,
      mode: "execute",
      promptBrief: "补充校验空响应场景",
    });

    expect(followupJob.threadId).toBe(job.threadId);
    expect(followupJob.targetTurnId).toBe("v2_msg_1");
    expect(busHarness.delivered.length).toBe(1);
    const envelope = busHarness.delivered[0]!;
    expect(envelope.origin.fromConversationId).toBe("operator:work_default");
    expect(envelope.origin.metaKind).toBe("operator.dispatch_followup");
    expect(envelope.text).toContain("补充校验空响应场景");

    const stored = busHarness.store.getMessage(envelope.origin.busMessageId)!;
    expect(parseMeta(stored.metaJson).jobId).toBe(followupJob.id);
    expect(parseMeta(stored.metaJson).channelId).toBe(DEFAULT_FEISHU_CHANNEL_ID);
  });

  test("rejects honestly without fallback when bus log write fails or follow-up target is awaiting_user / muted", async () => {
    const { host, adapter, busHarness, job } = await setupOperatorWithBus({
      assistantId: "work_default",
    });

    // 1. Failing SessionMessageBus on operator_report_progress must NOT mutate job or patch card
    const originalSend = busHarness.bus.sendMessage.bind(busHarness.bus);
    let failNext = true;
    busHarness.bus.sendMessage = async (from, args) => {
      if (failNext) {
        failNext = false;
        throw new Error("bus write exploded");
      }
      return originalSend(from, args);
    };
    const progressBefore = host.store.getDispatchJob(job.id)?.progressText;
    const patchesBefore = adapter.patchedCards.length;
    await expect(
      host.executeWorkAgentBridgeTool({
        threadId: job.threadId!,
        workspacePath: "/work/pay",
        name: "operator_report_progress",
        args: { stage: "验证", percent: 50, summary: "不应写入" },
      }),
    ).rejects.toThrow("bus write exploded");
    expect(host.store.getDispatchJob(job.id)?.progressText).toBe(progressBefore);
    expect(adapter.patchedCards.length).toBe(patchesBefore);

    // 2. Follow-up when work thread is awaiting_user chooses queue delivery instead of failing mid-turn steer
    const ask = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_ask_owner",
      args: { question: "需要确认迁移脚本", options: ["继续"] },
    })) as { questionId: string };
    busHarness.liveStates.set(job.threadId!, {
      busy: false,
      awaitingUser: true,
      awaitingReason: "pending_bash_approval",
    });
    const askCard = adapter.directMessages.at(-1)!;
    const btn = askCard.card!.buttons![0]!;
    const queuedResp = await adapter.handlers!.onCardAction!({
      channelId: DEFAULT_FEISHU_CHANNEL_ID,
      platform: "feishu",
      operatorPlatformId: "ou_owner",
      cardMessageId: askCard.messageId,
      chatId: "oc_dm_owner",
      actionName: btn.actionName,
      value: btn.value,
      occurredAt: new Date().toISOString(),
    });
    expect(queuedResp.toast?.type).toBe("success");
    expect(busHarness.delivered.at(-1)?.delivery).toBe("queue");

    // 3. Follow-up when work thread is muted must still reject honestly without fallback
    const askMuted = (await host.executeWorkAgentBridgeTool({
      threadId: job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_ask_owner",
      args: { question: "静音后继续确认？", options: ["继续"] },
    })) as { questionId: string };
    busHarness.liveStates.set(job.threadId!, { busy: false, awaitingUser: false });
    busHarness.bus.setMuted(job.threadId!, true);
    await expect(
      host.executeMoriImTool("mori_im_reply_owner_question", {
        questionId: askMuted.questionId,
        answer: "请继续执行",
      }),
    ).rejects.toThrow(/静音/);
    expect(host.store.getDispatchJob(job.id)?.status).toBe("waiting_owner");
  });

  test("supports explicit operatorThreadId override and fails loudly when SessionMessageBus is missing", async () => {
    const withCustom = await setupOperatorWithBus({
      assistantId: "work_custom",
      operatorThreadId: "thr_operator_bound_1",
    });
    await withCustom.host.executeWorkAgentBridgeTool({
      threadId: withCustom.job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_report_progress",
      args: { summary: "使用绑定会话 ID" },
    });
    expect(withCustom.busHarness.subscribedMessages[0]?.metaKind).toBe("operator.dispatch");
    expect(withCustom.busHarness.subscribedMessages[0]?.fromConversationId).toBe(
      "thr_operator_bound_1",
    );
    const progressMsg = withCustom.busHarness.subscribedMessages.find(
      (item) => item.metaKind === "operator.progress",
    );
    expect(progressMsg?.toConversationId).toBe("thr_operator_bound_1");

    const withoutBus = await setupOperatorWithBus({
      assistantId: "work_no_bus",
      withBus: false,
    });
    const ask = (await withoutBus.host.executeWorkAgentBridgeTool({
      threadId: withoutBus.job.threadId!,
      workspacePath: "/work/pay",
      name: "operator_ask_owner",
      args: { question: "无总线配置测试？" },
    })) as { questionId: string };
    await expect(
      withoutBus.host.executeMoriImTool("mori_im_reply_owner_question", {
        questionId: ask.questionId,
        answer: "确认",
      }),
    ).rejects.toThrow(/SessionMessageBus/);
    expect(withoutBus.busHarness.delivered.length).toBe(0);
  });
});
