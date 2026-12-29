import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CardActionResponse,
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  NormalizedCardAction,
  NormalizedInboundMessage,
  OutboundCardSpec,
} from "../src/shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
} from "../src/shared/im-operator";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
import type { OperatorSecretCodec } from "../src/main/operator-store";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mori-op-resilience-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const stubCodec: OperatorSecretCodec = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(plain, "utf8").toString("base64"),
  decrypt: (enc) => Buffer.from(enc, "base64").toString("utf8"),
};

class MockAdapter implements IMChannelAdapter {
  readonly platform = "feishu" as const;
  readonly capabilities = FEISHU_CAPABILITIES;
  readonly sentTexts: Array<{ address: ChannelAddress; text: string }> = [];
  readonly sentCards: Array<{ address: ChannelAddress; card: OutboundCardSpec }> = [];
  readonly patchedCards: Array<{ cardMessageId: string; card: OutboundCardSpec }> = [];
  readonly sentDirects: Array<{ platformUserId: string; payload: { text?: string; card?: OutboundCardSpec } }> = [];
  private handlers?: IMChannelHandlers;

  constructor(readonly id: string) {}

  getStatus(): ChannelRuntimeStatus {
    return { channelId: this.id, platform: "feishu", state: "connected" };
  }
  async start(handlers: IMChannelHandlers): Promise<void> {
    this.handlers = handlers;
  }
  async stop(): Promise<void> {}
  async addReaction(): Promise<void> {}
  async sendText(address: ChannelAddress, text: string): Promise<{ messageId: string }> {
    this.sentTexts.push({ address, text });
    return { messageId: `om_txt_${this.sentTexts.length}` };
  }
  async sendCard(address: ChannelAddress, card: OutboundCardSpec): Promise<{ messageId: string }> {
    this.sentCards.push({ address, card });
    return { messageId: `om_card_${this.sentCards.length}` };
  }
  async patchCard(cardMessageId: string, card: OutboundCardSpec): Promise<void> {
    this.patchedCards.push({ cardMessageId, card });
  }
  async sendDirectToUser(
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec },
  ): Promise<{ messageId: string }> {
    this.sentDirects.push({ platformUserId, payload });
    return { messageId: `om_dm_${this.sentDirects.length}` };
  }
  async emitInbound(msg: NormalizedInboundMessage): Promise<void> {
    await this.handlers?.onMessage(msg);
  }
  async emitCardAction(action: NormalizedCardAction): Promise<CardActionResponse> {
    return (await this.handlers?.onCardAction?.(action)) ?? {};
  }
}

describe("M2/M3 Resilience, Bidirectional Ask-Owner & Desktop Takeover Loops", () => {
  test("operator_ask_owner enters waiting_owner and routes Owner card click back into the work thread", async () => {
    const dataDir = createTempDir();
    let adapter!: MockAdapter;
    const injectedMessages: Array<{ threadId: string; text: string }> = [];
    const cancelledThreads: string[] = [];

    const host = new OperatorHost({
      dataDir,
      secretCodec: stubCodec,
      desktopProjects: () => [
        { path: "/repo/alpha", name: "alpha" },
        { path: "/repo/beta", name: "beta" },
      ],
      createFeishuAdapter: (cfg) => {
        adapter = new MockAdapter(cfg.channelId);
        return adapter;
      },
      sessionMessageBus: {
        sendMessage: async (from, args) => {
          if (args.delivery !== "log_only") {
            injectedMessages.push({ threadId: args.toConversationId, text: args.content });
          }
          const now = new Date().toISOString();
          const status = args.delivery === "log_only" ? "logged_only" : "started_turn";
          const busMessageId = `smsg_test_${injectedMessages.length}`;
          return {
            busMessageId,
            fromConversationId: from,
            toConversationId: args.toConversationId,
            delivery: args.delivery,
            status,
            v2MessageId: `msg_${injectedMessages.length}`,
            record: {
              busMessageId,
              fromConversationId: from,
              fromTitle: from,
              toConversationId: args.toConversationId,
              toTitle: args.toConversationId,
              delivery: args.delivery,
              body: args.content,
              status,
              createdAt: now,
              updatedAt: now,
            },
          };
        },
      },
      projectDispatch: {
        startProjectThread: async ({ workspacePath }) => ({
          threadId: `thr_${path.basename(workspacePath)}`,
          title: `Task ${path.basename(workspacePath)}`,
          status: "running",
        }),
        cancelProjectThread: async (threadId) => {
          cancelledThreads.push(threadId);
        },
        getThreadSnapshot: (threadId) => ({
          id: threadId,
          workspacePath: "/repo/alpha",
          title: "Alpha task",
          status: "running",
          message: "",
        }),
      },
    });

    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/repo/alpha", displayName: "Alpha", enabledForOperator: true });
      host.saveProjectProfile({ projectPath: "/repo/beta", displayName: "Beta", enabledForOperator: true });
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        appSecret: "sec",
        config: { ...DEFAULT_FEISHU_CHANNEL_CONFIG, appId: "cli_1", processingMode: "observe_only" },
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner",
        displayName: "主人",
      });

      const ownerPrincipal = host.store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      const job = await host.dispatcher!.enqueueAndMaybeStart({
        principal: ownerPrincipal,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: DEFAULT_FEISHU_CHANNEL_ID,
        originAddress: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "direct",
          chatId: "oc_owner_dm",
          threadKey: "dm_1",
        },
        projectPath: "/repo/alpha",
        mode: "execute",
        promptBrief: "修复支付超时",
        autoDeliverReply: true,
      });
      expect(job.status).toBe("running");
      expect(job.threadId).toBe("thr_alpha");
      // Running card includes Cancel & Reassign buttons for Owner
      const startButtons = adapter.sentCards[0]!.card.buttons ?? [];
      expect(startButtons.some((b) => b.actionName === "dispatch_job_cancel")).toBe(true);
      expect(startButtons.some((b) => b.actionName === "dispatch_job_reassign_picker")).toBe(true);

      // 1. Work Agent asks Owner with 2 options -> job becomes waiting_owner + Owner card gets buttons
      const askRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_alpha",
        workspacePath: "/repo/alpha",
        name: "operator_ask_owner",
        args: {
          question: "超时重试策略选哪一种？",
          options: ["指数退避 3 次", "立即报错不重试"],
          urgency: "high",
        },
      })) as { sent: boolean; questionId: string; status: string };
      expect(askRes.sent).toBe(true);
      expect(askRes.status).toBe("waiting_owner");
      expect(host.store.getDispatchJob(job.id)!.status).toBe("waiting_owner");
      expect(adapter.sentDirects).toHaveLength(1);
      const askCard = adapter.sentDirects[0]!.payload.card!;
      expect(askCard.buttons).toHaveLength(2);
      expect(askCard.buttons![0]!.actionName).toBe("ask_owner_reply");

      // 2. Owner clicks option 1 -> injected into thr_alpha & job resumes running
      const replyResp = await adapter.emitCardAction({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        actionName: "ask_owner_reply",
        value: { questionId: askRes.questionId, answer: "指数退避 3 次" },
        operatorPlatformId: "ou_owner",
        chatId: "oc_owner_dm",
        cardMessageId: "om_dm_1",
        occurredAt: new Date().toISOString(),
      });
      expect(replyResp.toast?.type).toBe("success");
      expect(injectedMessages).toHaveLength(1);
      expect(injectedMessages[0]!.threadId).toBe("thr_alpha");
      expect(injectedMessages[0]!.text).toContain("指数退避 3 次");
      expect(host.store.getDispatchJob(job.id)!.status).toBe("running");

      // 3. Desktop manual takeover sync -> patches IM status card
      const tookOver = await host.onDesktopTakeover("thr_alpha", "message", "顺便补一下集成测试");
      expect(tookOver).toBe(true);
      expect(adapter.patchedCards.some((p) => p.card.title.includes("桌面端接管"))).toBe(true);

      // 4. Owner cancels job via Feishu card button -> cancels thread & job
      const cancelResp = await adapter.emitCardAction({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        actionName: "dispatch_job_cancel",
        value: { jobId: job.id },
        operatorPlatformId: "ou_owner",
        chatId: "oc_owner_dm",
        cardMessageId: "om_card_1",
        occurredAt: new Date().toISOString(),
      });
      expect(cancelResp.toast?.type).toBe("info");
      expect(cancelledThreads).toEqual(["thr_alpha"]);
      expect(host.store.getDispatchJob(job.id)!.status).toBe("cancelled");
    } finally {
      await host.close();
    }
  });

  test("enforces queued rank card, offline backlog summary card release, and rate-limit notice", async () => {
    const dataDir = createTempDir();
    let adapter!: MockAdapter;
    const acceptedTexts: string[] = [];

    const host = new OperatorHost({
      dataDir,
      secretCodec: stubCodec,
      desktopProjects: () => [{ path: "/repo/pay", name: "pay" }],
      createFeishuAdapter: (cfg) => {
        adapter = new MockAdapter(cfg.channelId);
        return adapter;
      },
      onAcceptedBatch: async (batch) => {
        acceptedTexts.push(batch.combinedText);
      },
      projectDispatch: {
        startProjectThread: async () => ({
          threadId: `thr_${Math.random().toString(36).slice(2, 8)}`,
          title: "Run",
          status: "running",
        }),
        getThreadSnapshot: () => undefined,
      },
    });

    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/repo/pay", displayName: "Pay", enabledForOperator: true });
      const policy = {
        ...DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageModel: { providerId: "p1", modelId: "m1", candidateModelId: "cand_1" },
        flowControl: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
          debounceWindowMs: 20,
          debounceMaxWaitMs: 40,
          maxRunningAgents: 1,
          nonOwnerRpmLimit: 1,
          sleepBacklogThresholdMinutes: 30,
        },
      };
      host.publishPolicy({ bundle: policy, changeNote: "resilience test" });
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        appSecret: "sec",
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_2",
          processingMode: "active",
          groupScopeMode: "all",
          directMessageMode: "all",
        },
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner",
        displayName: "主人",
      });

      // 1. Fill concurrency slot (maxRunningAgents=1), second job gets queued rank card
      const owner = host.store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      const addr: ChannelAddress = {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        chatType: "direct",
        chatId: "oc_owner_dm",
        threadKey: "t1",
      };
      const j1 = await host.dispatcher!.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: DEFAULT_FEISHU_CHANNEL_ID,
        originAddress: addr,
        projectPath: "/repo/pay",
        mode: "readonly",
        promptBrief: "任务一",
      });
      const j2 = await host.dispatcher!.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: DEFAULT_FEISHU_CHANNEL_ID,
        originAddress: addr,
        projectPath: "/repo/pay",
        mode: "readonly",
        promptBrief: "任务二",
      });
      expect(j1.status).toBe("running");
      expect(j2.status).toBe("queued");
      expect(adapter.sentCards.some((c) => c.card.title.includes("排队中（第 1 位）"))).toBe(true);

      // 2. Stale message (>30min old) held in backlog -> summary card -> Owner releases
      const staleIso = new Date(Date.now() - 45 * 60_000).toISOString();
      await adapter.emitInbound({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "evt_stale_1",
        platformMessageId: "om_stale_1",
        address: addr,
        senderPlatformId: "ou_owner",
        mentionedBot: true,
        text: "离线期间发来的重要任务",
        attachments: [],
        occurredAt: staleIso,
        receivedAt: new Date().toISOString(),
        rawMeta: {},
      });
      const flushed = await host.flushHeldBacklogSummaryCard();
      expect(flushed).toBe(true);
      expect(adapter.sentDirects.some((d) => d.payload.card?.title.includes("离线积压汇总确认"))).toBe(true);

      const releaseResp = await adapter.emitCardAction({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        actionName: "backlog_decision",
        value: { decision: "release" },
        operatorPlatformId: "ou_owner",
        chatId: "oc_owner_dm",
        cardMessageId: "om_dm_backlog",
        occurredAt: new Date().toISOString(),
      });
      expect(releaseResp.toast?.type).toBe("success");
      await new Promise((r) => setTimeout(r, 80));
      expect(acceptedTexts).toContain("离线期间发来的重要任务");

      // 3. Non-owner exceeding RPM=1 receives zero-LLM polite rate-limit reply
      const colleagueAddr: ChannelAddress = {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        chatType: "group",
        chatId: "oc_grp",
        threadKey: "om_c1",
        replyToMessageId: "om_c1",
      };
      await adapter.emitInbound({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "evt_c1",
        platformMessageId: "om_c1",
        address: colleagueAddr,
        senderPlatformId: "ou_colleague_1",
        mentionedBot: true,
        text: "第一条问题",
        attachments: [],
        occurredAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        rawMeta: {},
      });
      await adapter.emitInbound({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "evt_c2",
        platformMessageId: "om_c2",
        address: { ...colleagueAddr, replyToMessageId: "om_c2", threadKey: "om_c2" },
        senderPlatformId: "ou_colleague_1",
        mentionedBot: true,
        text: "第二条刷屏问题",
        attachments: [],
        occurredAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        rawMeta: {},
      });
      // Receipt ACK is now independent of processing and the shared group send budget.
      // Wait for the actual original-address rate-limit notice, not an intake acknowledgement.
      for(let i=0;i<120&&!adapter.sentTexts.some(t=>t.text.includes("限流保护"));i++)await Bun.sleep(10);
      expect(adapter.sentTexts.some((t) => t.text.includes("限流保护"))).toBe(true);
    } finally {
      await host.close();
    }
  });
});
