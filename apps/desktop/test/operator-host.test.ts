import { createMoriSdkTestBridge } from "./helpers/mori-sdk-test-bridge";
import { describe, expect, spyOn, test } from "bun:test";
import type {
  ChannelAddress,
  ChannelChatSummary,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  InboundMessageDetail,
  MemberSyncResult,
  NormalizedInboundMessage,
  OutboundSendOptions,
} from "../src/shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  TRIAGE_WORK_SCOPES,
} from "../src/shared/im-operator";
import { readFeishuRooms } from "../src/main/feishu-rooms";
import { RESPONSE_LABELS } from "../src/shared/feishu-rooms";
import { FEISHU_CAPABILITIES, type FeishuAdapterConfig } from "../src/main/feishu-im-adapter";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
import { FeishuReplyDelivery } from "../src/main/mori-feishu-reply";
import type { ProviderStore } from "../src/main/provider-store";
import { resolveReceptionRoute } from "../src/main/operator-reception-route";
import type { OperatorSecretCodec } from "../src/main/operator-store";

function createTestSecretCodec(available = true): OperatorSecretCodec {
  return {
    isAvailable: () => available,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => {
      if (!ciphertext.startsWith("enc:")) throw new Error("invalid ciphertext");
      return Buffer.from(ciphertext.slice(4), "base64").toString("utf8");
    },
  };
}

class FakeFeishuAdapter implements IMChannelAdapter {
  readonly id: string;
  readonly platform = "feishu" as const;
  readonly capabilities = FEISHU_CAPABILITIES;
  handlers?: IMChannelHandlers;
  started = false;
  sentTexts: Array<{ address: ChannelAddress; text: string }> = [];
  reactions: Array<{ messageId: string; emoji: string }> = [];
  cardReads: string[] = [];
  messageReads: string[] = [];
  inboundMessagesToReturn = new Map<string, InboundMessageDetail | Error>();

  async readInboundCardText(messageId: string): Promise<string> {
    this.cardReads.push(messageId);
    return "飞书卡片正文";
  }

  async readInboundMessage(messageId: string): Promise<InboundMessageDetail> {
    this.messageReads.push(messageId);
    const entry = this.inboundMessagesToReturn.get(messageId);
    if (entry instanceof Error) throw entry;
    if (entry) return entry;
    return { messageId, messageType: "text", text: "", attachments: [] };
  }
  chatsToReturn: ChannelChatSummary[] = [
    { chatId: "oc_test_group_1", name: "Mori 测试群", isExternal: false, memberCount: 3 },
    { chatId: "oc_prod_group_999", name: "客户生产群", isExternal: true, memberCount: 42 },
  ];
  singleChatsToReturn = new Map<string, ChannelChatSummary>();
  syncResult: MemberSyncResult = {
    members: [
      {
        platformUserId: "ou_owner_001",
        tenantKey: "tenant_self",
        isExternalTenant: false,
        rawName: "张主人",
        sourceChatIds: ["oc_test_group_1"],
      },
      {
        platformUserId: "ou_ext_002",
        tenantKey: "tenant_partner",
        isExternalTenant: true,
        rawName: "李协作者",
        sourceChatIds: ["oc_prod_group_999"],
      },
    ],
    warnings: ["通讯录同步未返回姓名：缺少 contact:user.base:readonly 权限。"],
  };

  constructor(readonly config: FeishuAdapterConfig) {
    this.id = config.channelId;
  }

  getStatus(): ChannelRuntimeStatus {
    return {
      channelId: this.id,
      platform: "feishu",
      state: this.started ? "connected" : "disconnected",
    };
  }

  async start(handlers: IMChannelHandlers): Promise<void> {
    this.handlers = handlers;
    this.started = true;
    handlers.onStatusChanged({
      channelId: this.id,
      platform: "feishu",
      state: "connected",
      lastConnectedAt: new Date().toISOString(),
    });
  }

  async stop(): Promise<void> {
    this.started = false;
    this.handlers?.onStatusChanged({
      channelId: this.id,
      platform: "feishu",
      state: "disconnected",
    });
  }

  async addReaction(messageId: string, emoji: "get" | "eyes" | "ok" | "done"): Promise<void> {
    this.reactions.push({ messageId, emoji });
  }

  lastOptions?: OutboundSendOptions | undefined;
  async sendText(address: ChannelAddress, text: string, options?: OutboundSendOptions): Promise<{ messageId: string }> {
    this.lastOptions = options;
    this.sentTexts.push({ address, text });
    return { messageId: `om_reply_${this.sentTexts.length}` };
  }

  async listChats(): Promise<ChannelChatSummary[]> {
    return this.chatsToReturn;
  }

  async getChat(chatId: string): Promise<ChannelChatSummary | undefined> {
    return this.singleChatsToReturn.get(chatId);
  }

  async syncMembers(): Promise<MemberSyncResult> {
    return this.syncResult;
  }

  async testConnection() {
    return {
      ok: true as const,
      botName: "Mori Test Bot",
      botOpenId: "ou_bot_test",
      detail: "连接成功",
    };
  }
}

function makeInbound(overrides: Partial<NormalizedInboundMessage> = {}): NormalizedInboundMessage {
  const id = overrides.platformEventId ?? `ev_${Math.random().toString(36).slice(2, 8)}`;
  return {
    channelId: DEFAULT_FEISHU_CHANNEL_ID,
    platform: "feishu",
    platformEventId: id,
    platformMessageId: overrides.platformMessageId ?? `om_${id}`,
    address: overrides.address ?? {
      channelId: DEFAULT_FEISHU_CHANNEL_ID,
      platform: "feishu",
      chatType: "group",
      chatId: "oc_test_group_1",
      threadKey: `om_${id}`,
      replyToMessageId: `om_${id}`,
    },
    senderPlatformId: overrides.senderPlatformId ?? "ou_owner_001",
    senderTenantKey: overrides.senderTenantKey ?? "tenant_self",
    mentionedBot: overrides.mentionedBot ?? true,
    text: overrides.text ?? "帮我看看测试群消息",
    attachments: overrides.attachments ?? [],
    occurredAt: overrides.occurredAt ?? new Date().toISOString(),
    rawMeta: overrides.rawMeta ?? {},
  };
}

const testJevRoute = () => ({
  kind: "system_one",
  modelId: "jev-latest",
  provider: {
    id: "prov_jev",
    name: "Jev",
    baseUrl: "https://api.typesafe.ai",
    requestPath: "",
    version: "v1",
    apiCompat: "system_one",
    apiKey: "k",
    enabled: true,
    defaultModel: "jev-latest",
    authMethod: "api_key",
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  },
} as const);

function attentionChoice(related:number) {
  return {type:"choice",choice:related>=0.5?"engage":"ignore",confidence:Math.max(related,1-related),
    probabilities:{engage:related,ignore:1-related}};
}

function choice(key: string, keys: readonly string[]) {
  return {
    type: "choice", choice: key, confidence: 1,
    probabilities: Object.fromEntries(keys.map(name => [name, Number(key === name)])),
  };
}

describe("OperatorHost", () => {
  test("同事接待使用指定辅助模型，区分普通问答、敏感短回复和模型故障", async () => {
    const provider = { ...testJevRoute().provider, apiCompat: "anthropic", defaultModel: "offline" };
    const store = {
      listProvidersWithSecrets: () => [provider],
      listStatelessModelCandidates: () => ["offline", "active"].map(modelId => ({
        ...provider, id: "cand_" + modelId, modelId,
      })),
    } as unknown as ProviderStore;
    const settings = { agent: "antigravity" as const, modelSource: "chatgpt" as const, model: "unused", providerId: "", accountIds: [] };
    const selection = { providerId: provider.id, modelId: "active", candidateModelId: "cand_active" };
    const route = () => resolveReceptionRoute(store, settings, undefined, selection);
    expect(route()?.modelId).toBe("active");
    expect(resolveReceptionRoute(store, settings, undefined, undefined)).toBeUndefined();
    expect(() => resolveReceptionRoute(store, {
      ...settings, agent: "codex", modelSource: "custom", providerId: provider.id, model: "missing",
    }, undefined, selection)).toThrow("missing");

    let adapter!: FakeFeishuAdapter;
    let response = "请先开通权限，好了告诉我，我再重发截图。";
    let request = "";
    let ownerRuns = 0;
    const alerts: string[] = [];
    const host = new OperatorHost({
      dataDir: "/tmp", dbPath: ":memory:", secretCodec: createTestSecretCodec(),
      desktopProjects: () => [], broadcastChanged: () => {},
      createFeishuAdapter: cfg => (adapter = new FakeFeishuAdapter(cfg)),
      resolveTriageModelRoute: testJevRoute,
      resolveAuxiliaryChatRoute: route,
      runOwnerOperator: async () => { ownerRuns++; return ""; },
      triageFetcher: (async (_url, init) => {
        if (!String(_url).includes("/v1/messages")) return Response.json({
          model: "jev-latest",
          answers: {
            attention:attentionChoice(0.97),related:{type:"noul",noul:0.97},urgent:{type:"noul",noul:0.03},correction:{type:"noul",noul:0.05},risk:{type:"noul",noul:0.01},
            work_scope: choice("operator_direct", TRIAGE_WORK_SCOPES),
            target_project: choice("none", ["ambiguous", "none"]),
            target_thread: choice("none", ["new_thread", "none"]),
            local_knowledge_sufficient: { type: "noul", noul: 0.1 },
            needs_clarification: { type: "noul", noul: 0.1 }, injection_risk: { type: "noul", noul: 0 },
          },
        });
        request = String(init?.body);
        return response ? Response.json({ content: [{ type: "text", text: response }] })
          : new Response("private error", { status: 404 });
      }) as typeof fetch,
    });
    try {
      await host.initialize();
      const channelId = DEFAULT_FEISHU_CHANNEL_ID;
      await host.saveFeishuChannel({
        config: { appId: "cli_group", processingMode: "active", groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"], groupRequireMention: false },
        appSecret: "test",
      });
      host.publishPolicy({ bundle: {
        ...DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageModel: { providerId: "prov_jev", modelId: "jev-latest", candidateModelId: "cand_jev" },
        flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0 },
      }, requireTriageModel: true });
      await host.toggleChannel({ channelId, enabled: true });
      host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner_001" });
      (adapter as IMChannelAdapter).sendDirectToUser = async (id, payload) => {
        alerts.push(id + " " + payload.text);
        return { messageId: "om_alert" };
      };
      expect(host.getSnapshot().externalChatModel).toEqual({ modelId: "active" });
      const receive = async (id: string, text: string, mentionedBot = true) => {
        await host.handleInboundMessage(makeInbound({ platformEventId: id, senderPlatformId: "ou_li", text, mentionedBot }));
        const batchId = host.store.findInboundEventByPlatformMessageId(channelId, "om_" + id)!.batchId!;
        for (let i = 0; i < 100; i++) {
          if (host.store.listTraceSteps(batchId).some(step => step.stage === "gate2_operator"))
            return host.store.getMessageBatch(batchId)!;
          await Bun.sleep(5);
        }
        throw new Error("接待未结束");
      };
      expect((await receive("question", "怎么处理图片上传失败？")).status).toBe("replied");
      expect(adapter.sentTexts.at(-1)?.text).toBe(response);
      expect(alerts).toHaveLength(0);
      const downloads: string[] = [];
      const bytes = Buffer.from("89504e470d0a1a0a", "hex");
      (adapter as IMChannelAdapter).downloadInboundImage = async (id, key) => {
        downloads.push(id + "/" + key);
        return { bytes };
      };
      const sendPhoto = async (id: string, senderPlatformId: string) => {
        // The isolated Agent now sees bare images and may choose silence.
        const prior=response; response="NO_REPLY";
        await host.handleInboundMessage(makeInbound({
          platformEventId: id, senderPlatformId, text: "", mentionedBot: false,
          attachments: [{ kind: "image", platformFileKey: "photo" }],
        }));
        const batchId=host.store.findInboundEventByPlatformMessageId(channelId,"om_"+id)!.batchId!;
        for(let i=0;i<100;i++){
          const trace=host.store.listTraceSteps(batchId).find(step=>step.stage==="gate2_operator");
          if(trace){expect(trace.detail.agentQuiet).toBe(true);break;}
          await Bun.sleep(5);
        }
        response=prior;
      };
      await sendPhoto("screen", "ou_li");
      expect(adapter.sentTexts).toHaveLength(1);
      expect(adapter.reactions.some(r => r.messageId === "om_screen")).toBe(false);
      response = "图中发通知的是产出系统机器人。";
      expect((await receive("who", "这谁", false)).status).toBe("replied");
      expect(adapter.reactions.at(-1)).toEqual({ messageId: "om_who", emoji: "get" });
      expect(downloads).toEqual(["om_screen/photo","om_screen/photo"]);
      expect(request).toContain(bytes.toString("base64"));
      expect(request).toContain("这谁");
      await sendPhoto("other", "ou_other");
      await receive("who2", "这谁", false);
      expect(downloads).toEqual(["om_screen/photo","om_screen/photo","om_other/photo"]);
      expect(request).not.toContain(bytes.toString("base64"));
      await sendPhoto("missing", "ou_li");
      (adapter as IMChannelAdapter).downloadInboundImage = async () => { throw new Error("private error"); };
      request = "";
      await receive("unreadable", "这谁", false);
      expect(request).toBe("");
      expect(adapter.sentTexts.at(-1)?.text).toContain("没能读取");
      response = "OWNER_CONFIRM: 重发账单截图";
      expect((await receive("short", "1")).status).toBe("awaiting_owner");
      expect(request).toContain("好了告诉我");
      expect(alerts[0]).toContain("ou_owner_001");
      expect(alerts[0]).toContain("重发账单截图");
      expect(adapter.sentTexts.at(-1)?.text).toContain("已私下通知");
      (adapter as IMChannelAdapter).sendDirectToUser = async () => { throw new Error("dm disabled"); };
      expect((await receive("unreachable", "再试一次")).status).toBe("failed");
      expect(adapter.sentTexts.at(-1)?.text).toContain("没能联系");
      response = "";
      const failed = await receive("error", "另一个问题");
      expect(failed.status).toBe("failed");
      expect(failed.error).toContain("HTTP 404");
      expect(host.store.listTraceSteps(failed.id).at(-1)).toMatchObject({ stage: "gate2_operator", status: "error" });
      expect(adapter.sentTexts.at(-1)?.text).toContain("出错");
      expect(adapter.sentTexts.at(-1)?.text).not.toContain("private error");
      expect(ownerRuns).toBe(0);
    } finally {
      await host.close();
    }
  });

  test("群聊分诊静默保留讨论，明确 @ 时带回上文并保持主人和外部接待隔离", async () => {
    let adapter!: FakeFeishuAdapter;
    const owner: string[] = [];
    const external: string[][] = [];
    let scope = "ignore";
    let confidence = 0.95;
    const host = new OperatorHost({
      dataDir: "/tmp", dbPath: ":memory:", secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [], broadcastChanged: () => {},
      createFeishuAdapter: cfg => (adapter = new FakeFeishuAdapter(cfg)),
      resolveTriageModelRoute: testJevRoute,
      triageFetcher: (async () => Response.json({
        model: "jev-latest",
        answers: {
          attention:attentionChoice(scope==="operator_direct"?0.96:1-confidence),related:{type:"noul",noul:scope==="operator_direct"||confidence<0.65?0.96:0.02},urgent:{type:"noul",noul:0.01},correction:{type:"noul",noul:0.02},risk:{type:"noul",noul:0.01},
          work_scope: { ...choice(scope, TRIAGE_WORK_SCOPES), confidence },
          target_project: choice("none", ["ambiguous", "none"]),
          target_thread: choice("none", ["new_thread", "none"]),
          local_knowledge_sufficient: { type: "noul", noul: 0.1 },
          needs_clarification: { type: "noul", noul: 0.1 }, injection_risk: { type: "noul", noul: 0 },
        },
      })) as typeof fetch,
      runOwnerOperator: async ({ batch }) => { owner.push(batch.combinedText); return "ok"; },
      runExternalReception: async ({ triageRun }) => {
        external.push(triageRun.state.message.groupContext!.recentMessages);
        return "收到";
      },
    });
    try {
      await host.initialize();
      const channelId = DEFAULT_FEISHU_CHANNEL_ID;
      await host.saveFeishuChannel({
        config: {
          appId: "cli_group", processingMode: "active", groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"], groupRequireMention: false,
        },
        appSecret: "test",
      });
      host.publishPolicy({ bundle: {
        ...DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageModel: { providerId: "prov_jev", modelId: "jev-latest", candidateModelId: "cand_jev" },
        flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0 },
      }, requireTriageModel: true });
      await host.toggleChannel({ channelId, enabled: true });
      host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner_001" });
      const receive = async (id: string, text: string, mentionedBot: boolean, senderPlatformId = "ou_owner_001", rawMeta = {}) => {
        await host.handleInboundMessage(makeInbound({ platformEventId: id, senderPlatformId, text, mentionedBot, rawMeta }));
        const batchId = host.store.findInboundEventByPlatformMessageId(channelId, "om_" + id)!.batchId!;
        for (let i = 0; i < 100; i++) {
          const batch = host.store.getMessageBatch(batchId);
          if (batch?.status === "failed") throw new Error(batch.error);
          if (batch && ["ignored", "replied"].includes(batch.status)) return batch;
          await Bun.sleep(5);
        }
        throw new Error("批次未完成");
      };
      const searches: string[] = [];
      const recall = host.knowledge.recallForTriage.bind(host.knowledge);
      host.knowledge.recallForTriage = (actor, query) => {
        searches.push(query);
        return recall(actor, query);
      };
      expect((await receive("discussion", "小李，支付超时怎么处理？", false)).status).toBe("ignored");
      expect((await receive("answer", "上游接口有点慢", false, "ou_li")).status).toBe("ignored");
      expect(adapter.reactions).toEqual([]);
      expect(adapter.sentTexts).toEqual([]);
      expect(owner).toEqual([]);
      expect(external).toEqual([]);
      expect(host.store.listRecentTriageRuns(5)).toHaveLength(0); // JEV is not a new business triage run
      expect(searches).toEqual([]);
      await receive("ping", "", true);
      expect(owner).toEqual([""]);
      expect(adapter.reactions).toEqual([{ messageId: "om_ping", emoji: "get" }]);
      await receive("follow", "怎么看？", true, "ou_li");
      expect(external[0]?.join(" ")).toContain("支付超时");
      expect(external[0]?.join(" ")).toContain("上游接口有点慢");
      expect(owner).toHaveLength(1);
      scope = "operator_direct";
      await receive("help", "助理，帮我分析一下", false);
      expect(owner.at(-1)).toBe("助理，帮我分析一下");
      expect(searches.filter((text) => text === "助理，帮我分析一下")).toHaveLength(1);
      expect(adapter.reactions.map((r) => r.messageId)).toEqual(["om_ping","om_follow","om_help"]);

      const instance = {
        kind: "work", id: host.assistantId, operator: host,
        service: { settings: { name: "Kai" }, store: { state: {} } },
      } as Parameters<typeof readFeishuRooms>[0];
      const label = (id: string) => {
        const room = readFeishuRooms(instance, [instance], "oc_test_group_1");
        const response = room.posts.find(post => post.id === "om_" + id)!.responses[0]!;
        return RESPONSE_LABELS[response.status];
      };
      expect(label("discussion")).toBe("无需处理");
      expect(label("help")).toBe("未回复");

      scope = "ignore";
      confidence = 0.64;
      const proposal = "巡检服务超时时只记日志，建议连续三次查不到也发告警。";
      const batch = await receive("proposal", proposal, false);
      expect(owner.at(-1)).toBe(proposal);
      // A low-confidence result can reach Main for review without a visible Get.
      expect(adapter.reactions.some(r => r.messageId === "om_proposal")).toBe(false);
      expect(batch.triageRunId).toBeUndefined();
      expect(host.store.inbox.getBySourceRef(batch.eventIds[0]!)?.classification).toBe("ambient_pending");
      confidence = 0.65;
      await receive("chatter", "早上好", false);
      expect(label("chatter")).toBe("无需处理");
      expect(adapter.reactions.some(r => r.messageId === "om_chatter")).toBe(false);

      // A bare mention can select an earlier request without overriding JEV's ignore decision.
      await host.setActivation({ enabled: true, enabledPlatforms: ["feishu"] });
      const missed = await receive("missed", "也需要单独统计超时次数。", false);
      expect(host.store.inbox.getBySourceRef(missed.eventIds[0]!)?.classification).toBe("ambient_quiet");
      await receive("nudge", "", true);
      expect(adapter.reactions.at(-1)?.messageId).toBe("om_nudge");
      const chatId = "oc_test_group_1";
      const { mentionCandidateIds } = host.buildRecentChatContext({ channelId, chatId, groupMention: true });
      expect(mentionCandidateIds).toContain("om_missed");
      expect(mentionCandidateIds).toContain("om_chatter");
      expect(mentionCandidateIds).toContain("om_help");
      const meta = {
        platform: "feishu", channelId, chatId, chatType: "group" as const, mentionedBot: true,
        platformMessageId: "om_nudge", senderIsOwner: true, senderPlatformId: "ou_owner_001", mentionCandidateIds,
      };
      const tool = "mori_im_acknowledge_messages";
      const args = { messageIds: ["om_missed"] };
      await expect(host.executeMoriImTool(tool, args)).rejects.toThrow("主人");
      await expect(host.executeMoriImTool(tool, args, { ...meta, chatId: "other" })).rejects.toThrow("不符合");
      await expect(host.executeMoriImTool(tool, { messageIds: ["om_missed", "om_not_visible"] }, meta)).rejects.toThrow("候选");
      expect(adapter.reactions.at(-1)?.messageId).toBe("om_nudge");
      expect(await host.executeMoriImTool(tool, args, meta)).toEqual({
        results: [{ messageId: "om_missed", status: "selected_without_get" }],
      });
      expect(adapter.reactions.some(r => r.messageId === "om_chatter")).toBe(false);
      await host.executeMoriImTool(tool, args, meta);
      expect(adapter.reactions.some(r => r.messageId === "om_missed")).toBe(false);
      expect(await host.executeMoriImTool(tool, {messageIds:["om_help"]}, meta)).toEqual({
        results: [{ messageId: "om_help", status: "duplicate" }],
      });
      // A failed Get can still be retried for a JEV-positive source.
      scope = "operator_direct";
      const reaction = spyOn(adapter, "addReaction").mockRejectedValueOnce(new Error("synthetic transport failure"));
      try {
        await receive("retry", "助理，查一下超时原因", false);
      } finally {
        reaction.mockRestore();
      }
      const retryContext = host.buildRecentChatContext({ channelId, chatId, groupMention: true });
      expect(await host.executeMoriImTool(tool, {messageIds:["om_retry"]}, {
        ...meta, mentionCandidateIds: retryContext.mentionCandidateIds,
      })).toEqual({ results: [{ messageId: "om_retry", status: "added" }] });
      expect(adapter.reactions.filter(r => r.messageId === "om_retry")).toHaveLength(1);
      await receive("quote", "看这条", true, "ou_owner_001", { parentId: "om_discussion" });
      expect(adapter.reactions.at(-1)?.messageId).toBe("om_quote");
      expect(adapter.reactions.some(r => r.messageId === "om_discussion")).toBe(false);

      // The user can @ before the original batch finishes triage.
      for (scope of ["ignore", "operator_direct"]) {
        const id = "quick_" + scope;
        const messageId = "om_" + id;
        const pending = receive(id, "补充检查服务可用性", false);
        const quick = host.buildRecentChatContext({ channelId, chatId, groupMention: true });
        expect(quick.mentionCandidateIds).toContain(messageId);
        const result = await host.executeMoriImTool(tool, { messageIds: [messageId] }, {
          ...meta, mentionCandidateIds: quick.mentionCandidateIds,
        });
        expect(result).toEqual({ results: [{ messageId, status: "pending_triage" }] });
        await pending;
        expect(adapter.reactions.filter(r => r.messageId === messageId)).toHaveLength(scope === "ignore" ? 0 : 1);
      }
    } finally {
      await host.close();
    }
  });


  test("enforces group allowlist, @mention gate, and DM owner_only gate with zero outbound leakage", async () => {
    let fakeAdapter: FakeFeishuAdapter | undefined;
    const acceptedBatchIds: string[] = [];

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [{ path: "/work/pay-service", name: "pay-service" }],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => {
        fakeAdapter = new FakeFeishuAdapter(cfg);
        return fakeAdapter;
      },
      onAcceptedBatch: async (batch) => {
        acceptedBatchIds.push(batch.id);
      },
    });

    try {
      await host.initialize();

      // Save credentials + strict allowlist with only 1 test group in observe_only mode
      const saved = await host.saveFeishuChannel({
        config: {
          appId: "cli_test_app",
          domain: "feishu",
          processingMode: "observe_only",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
          groupRequireMention: true,
          directMessageMode: "owner_only",
        },
        appSecret: "top-secret-app-key",
      });
      expect(saved.hasSecret).toBe(true);
      expect(JSON.stringify(saved)).not.toContain("top-secret-app-key");

      // Read-only listChats & testConnection work before enabling channel
      const testRes = await host.testFeishuChannel();
      expect(testRes.ok).toBe(true);
      expect(testRes.botName).toBe("Mori Test Bot");

      const chats = await host.listFeishuChats();
      expect(chats.map((c) => c.chatId)).toEqual(["oc_test_group_1", "oc_prod_group_999"]);

      // Enable in observe_only mode succeeds without triageModel
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      expect(fakeAdapter?.started).toBe(true);

      // 1. Message from non-allowlisted production group -> MUST be blocked with ignored_chat_not_allowed
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_prod_1",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_prod_group_999",
            threadKey: "om_prod_1",
          },
          mentionedBot: true,
          text: "",
          rawMeta: { messageType: "interactive" },
        }),
      );

      // 2. Message from allowlisted group without @mention -> ignored_no_mention
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_test_nomention",
          mentionedBot: false,
          text: "群内闲聊",
        }),
      );

      // 3. Message from allowlisted group WITH @mention -> accepted (observe_only -> batch ignored, no outbound)
      const allowedCard = makeInbound({
        platformEventId: "ev_test_ok",
        mentionedBot: true,
        text: "",
        rawMeta: { messageType: "interactive" },
      });
      await Promise.all([
        host.handleInboundMessage(allowedCard),
        host.handleInboundMessage(allowedCard),
      ]);
      await host.handleInboundMessage(allowedCard);

      // 4. Direct message from non-owner -> ignored_dm_not_allowed
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_dm_stranger",
          senderPlatformId: "ou_ext_002",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "direct",
            chatId: "oc_dm_ext",
            threadKey: "om_dm_1",
          },
          mentionedBot: false,
          text: "陌生人私聊",
        }),
      );

      // Bind ou_owner_001 as owner, then owner DM should be accepted
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner_001",
      });
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_dm_owner",
          senderPlatformId: "ou_owner_001",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "direct",
            chatId: "oc_dm_owner",
            threadKey: "om_dm_2",
          },
          mentionedBot: false,
          text: "主人私聊测试",
        }),
      );

      const snapshot = host.getSnapshot();
      const byEvent = new Map(snapshot.recentEvents.map((e) => [e.platformEventId, e]));
      expect(byEvent.get("ev_prod_1")?.ingestStatus).toBe("ignored_chat_not_allowed");
      expect(byEvent.get("ev_prod_1")?.batchId).toBeUndefined();
      expect(byEvent.get("ev_test_nomention")?.ingestStatus).toBe("ignored_no_mention");
      expect(byEvent.get("ev_test_ok")?.ingestStatus).toBe("accepted");
      expect(byEvent.get("ev_test_ok")?.textContent).toBe("飞书卡片正文");
      expect(fakeAdapter!.cardReads).toEqual([allowedCard.platformMessageId]);
      expect(byEvent.get("ev_dm_stranger")?.ingestStatus).toBe("ignored_dm_not_allowed");
      expect(byEvent.get("ev_dm_owner")?.ingestStatus).toBe("accepted");

      // Observe-only never dispatches or sends any outbound messages/reactions
      expect(acceptedBatchIds.length).toBe(0);
      expect(fakeAdapter!.sentTexts.length).toBe(0);
      expect(fakeAdapter!.reactions.length).toBe(0);

      // Trace detail exists for accepted batch
      const okBatchId = byEvent.get("ev_test_ok")?.batchId;
      expect(okBatchId).toBeTruthy();
      const trace = host.getTraceDetail(okBatchId!);
      expect(trace?.steps.length).toBe(2);
      expect(trace?.steps[0]?.stage).toBe("stage0_ingest");
      expect(trace?.steps[1]?.status).toBe("skipped");
    } finally {
      await host.close();
    }
  });

  test("enables active mode directly without requiring Gate 1 triageModel and forwards messages to Agent", async () => {
    let fakeAdapter: FakeFeishuAdapter | undefined;
    const accepted: string[] = [];

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => {
        fakeAdapter = new FakeFeishuAdapter(cfg);
        return fakeAdapter;
      },
      onAcceptedBatch: async (batch) => {
        accepted.push(batch.combinedText);
      },
    });

    try {
      await host.initialize();
      await host.saveFeishuChannel({
        config: {
          appId: "cli_active_test",
          domain: "feishu",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
        },
        appSecret: "secret_1234",
      });

      host.savePolicyDraft(
        {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: null,
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 0,
          },
        },
        "direct agent mode without triage model",
      );
      host.publishPolicy({ requireTriageModel: false });

      // Active mode works out of the box without a Gate 1 triageModel
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      expect(fakeAdapter?.started).toBe(true);

      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_active_1",
          text: "帮我查一下支付回调超时原因",
        }),
      );
      expect(accepted).toEqual(["帮我查一下支付回调超时原因"]);
      expect(fakeAdapter!.reactions).toEqual([
        { messageId: "om_ev_active_1", emoji: "get" },
      ]);
    } finally {
      await host.close();
    }
  });

  test("merges desktop projects with profiles, refuses plaintext secret storage, and surfaces sync warnings", async () => {
    const hostNoSafeStorage = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(false),
      desktopProjects: () => [],
      broadcastChanged: () => {},
    });
    try {
      await expect(
        hostNoSafeStorage.saveFeishuChannel({
          config: { appId: "cli_x" },
          appSecret: "plain_secret",
        }),
      ).rejects.toThrow(/安全加密存储不可用/);
    } finally {
      await hostNoSafeStorage.close();
    }

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [
        { path: "/work/alpha", name: "Alpha" },
        { path: "/work/beta", name: "Beta" },
      ],
      listThreads: () => [
        { id: "thr_1", workspacePath: "/work/alpha", status: "running" },
        { id: "thr_2", workspacePath: "/work/alpha", status: "completed" },
      ],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => new FakeFeishuAdapter(cfg),
    });

    try {
      await host.initialize();
      const projectsBefore = host.listProjects();
      expect(projectsBefore.length).toBe(2);
      const alpha = projectsBefore.find((p) => p.projectPath === "/work/alpha");
      expect(alpha?.threadCount).toBe(2);
      expect(alpha?.runningThreadCount).toBe(1);
      expect(alpha?.useWorktreeForIm).toBe(true);
      expect(alpha?.enabledForOperator).toBe(false);
      expect(host.getSnapshot().projects).toEqual([]);

      const savedProfile = host.saveProjectProfile({
        projectPath: "/work/alpha",
        displayName: "Alpha 支付中心",
        aliases: ["支付", "billing"],
        description: "负责核心支付与对账",
        boundChatIds: ["oc_test_group_1"],
        useWorktreeForIm: true,
        enabledForOperator: true,
      });
      expect(savedProfile.displayName).toBe("Alpha 支付中心");
      expect(savedProfile.aliases).toEqual(["支付", "billing"]);
      expect(host.getSnapshot().projects.map((project) => project.projectPath)).toEqual(["/work/alpha"]);

      const enrollment = { projectPath: savedProfile.projectPath, displayName: savedProfile.displayName };
      host.saveProjectProfile({ ...enrollment, enabledForOperator: false });
      expect(host.getSnapshot().projects).toEqual([]);
      expect(host.listProjects().find((project) => project.projectPath === enrollment.projectPath)?.enabledForOperator)
        .toBe(false);
      const restoredProfile = host.saveProjectProfile({ ...enrollment, enabledForOperator: true });
      expect(restoredProfile.description).toBe(savedProfile.description);
      expect(restoredProfile.boundChatIds).toEqual(savedProfile.boundChatIds);

      // Sync members surfaces warnings explicitly
      await host.saveFeishuChannel({
        config: { appId: "cli_sync" },
        appSecret: "secret_sync",
      });
      const synced = await host.syncMembers(DEFAULT_FEISHU_CHANNEL_ID);
      expect(synced.syncedCount).toBe(2);
      expect(synced.warnings.length).toBe(1);
      expect(synced.warnings[0]).toContain("contact:user.base:readonly");
    } finally {
      await host.close();
    }
  });

  test("uses only bounded JEV hints for manual diagnostics and never sends historical private context", async () => {
    let supplied:Record<string,unknown>|undefined;
    const host=new OperatorHost({dataDir:"/tmp",dbPath:":memory:",secretCodec:createTestSecretCodec(),
      desktopProjects:()=>[{path:"/work/private-finance",name:"Private Finance"}],
      resolveTriageModelRoute:testJevRoute,triageFetcher:(async(_url,init)=>{
        supplied=JSON.parse(String(init?.body));
        return Response.json({answers:{attention:attentionChoice(0.97),related:{type:"noul",noul:0.97},urgent:{type:"noul",noul:0.91},correction:{type:"noul",noul:0.8},risk:{type:"noul",noul:0.01}}});
      }) as typeof fetch,
    });
    try{
      await host.initialize();
      host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,triageModel:{providerId:"prov_jev",modelId:"jev-latest",candidateModelId:"cand_jev"}},requireTriageModel:true});
      expect(await host.classifyInboundJev("先不要发布")).toEqual({status:"classified",related:0.97,urgent:0.91,correction:0.8,risk:0.01});
      expect(JSON.stringify(supplied)).not.toContain("/work/private-finance");
      expect(Object.keys(supplied?.questions as object).sort()).toEqual(["correction","related","risk","urgent"]);
      expect(host.store.listRecentTriageRuns(10)).toHaveLength(0);
    }finally{await host.close();}
  });


  test("non-@ owner continuation uses bounded same-source context, optional Main and durable quiet decisions", async () => {
    const {mkdtempSync,rmSync}=await import("node:fs");
    const {DatabaseSync}=await import("node:sqlite");
    const base=mkdtempSync("/tmp/mori-ambient-jev-");
    const channelId=DEFAULT_FEISHU_CHANNEL_ID;
    let adapter!:FakeFeishuAdapter;
    const seen:Array<{message:string;context:string}>=[], runs:Array<{source:string;review:boolean;context:string}>=[];
    const signals=new Map<string,Array<number|"error"|"timeout"|"delayed"|"slow-response">>();
    // The real reported choices were beyond both 280-character JEV and
    // 1200-character audit bounds. Require the exact full sent text.
    const longChoiceReply="合成的队列架构说明："+"分析调度与工作者的关系。".repeat(155)+"\n方案 A 保留现有账本。方案 B 拆为独立队列。你倾向按方案 A 还是方案 B？";
    let release!:()=>void, entered!:()=>void;
    const blocked=new Promise<void>(resolve=>release=resolve);
    const inFlight=new Promise<void>(resolve=>entered=resolve);
    let releaseMain!:()=>void,mainEntered!:()=>void;
    const mainBlocked=new Promise<void>(resolve=>releaseMain=resolve),mainStarted=new Promise<void>(resolve=>mainEntered=resolve);
    const host=new OperatorHost({
      dataDir:base,dbPath:base+"/operator.sqlite",secretCodec:createTestSecretCodec(),desktopProjects:()=>[{path:"/private/NEVER_SEND",name:"私人项目"}],
      createFeishuAdapter:cfg=>(adapter=new FakeFeishuAdapter(cfg)),resolveTriageModelRoute:testJevRoute,
      triageFetcher:(async(_url,init)=>{
        const payload=JSON.parse(String(init?.body)) as {state:{message:string;context:string;senderRole?:string};questions:Record<string,unknown>};
        const {state}=payload;
        seen.push(state);
        if(state.message==="这个文案可以改吗"){
          expect(Object.keys(payload.questions).sort()).toEqual(["attention","risk"]);
          expect(state.senderRole).toBe("owner");
          expect(JSON.stringify(payload.questions.attention)).toContain("即使没有");
          // Actual choice semantics: uncertainty explicitly selects IGNORE
          // at .60, below the old .65 ignore boundary, not affirmative .80.
          const p=state.context.includes("请查今天的积分签到")&&state.context.includes("合成结果")&&state.context.includes("37分钟前")?0.4:0.05;
          return Response.json({answers:{attention:attentionChoice(p),risk:{type:"noul",noul:0.01}}});
        }
        if(state.message==="B"){
          const related=state.context.includes(longChoiceReply)&&state.senderRole==="owner"?0.98:0.02;
          return Response.json({answers:{attention:attentionChoice(related),related:{type:"noul",noul:related},urgent:{type:"noul",noul:0.1},correction:{type:"noul",noul:0.1},risk:{type:"noul",noul:0.01}}});
        }
        if(state.message==="synthetic high risk")
          return Response.json({answers:{attention:attentionChoice(0.99),risk:{type:"noul",noul:0.96}}});
        const next=signals.get(state.message)?.shift()??0.05;
        if(next==="error")throw Error("synthetic connection failure");
        if(next==="timeout")await new Promise<void>((_res,rej)=>init?.signal?.addEventListener("abort",()=>rej(init.signal!.reason),{once:true}));
        if(next==="delayed"){entered();await blocked;}
        if(next==="slow-response")await new Promise<void>((resolve,reject)=>{
          // Real transport latency exceeds the old 5-second internal clamp,
          // not just the 1.8/2.4-second budgets at the host.
          const timer=setTimeout(resolve,5500);
          init?.signal?.addEventListener("abort",()=>{clearTimeout(timer);reject(init.signal!.reason);},{once:true});
        });
        const score=typeof next==="number"?next:0.97;
        return Response.json({answers:{attention:attentionChoice(score),related:{type:"noul",noul:score},urgent:{type:"noul",noul:0.1},correction:{type:"noul",noul:0.1},risk:{type:"noul",noul:0.02}}});
      }) as typeof fetch,
      runOwnerOperator:async({batch,message,principal,ambientReview,ambientContext})=>{
        runs.push({source:message.platformMessageId,review:ambientReview===true,context:ambientContext??""});
        if(batch.combinedText==="等待Main实际工作"){mainEntered();await mainBlocked;}
        if(batch.combinedText==="optional failure")throw Error("synthetic model failure");
        if(batch.combinedText==="optional quiet"||batch.combinedText==="circuit"||batch.combinedText.startsWith("lost-"))return ""; // successful Main decision not to engage
        const auth=host.topicAuthority(message,principal);
        const meta={platform:"feishu" as const,channelId,chatId:message.address.chatId,chatType:"group" as const,
          senderPlatformId:message.senderPlatformId,platformMessageId:message.platformMessageId,senderIsOwner:true,
          ...(ambientReview?{ambientReview:true as const}:{})};
        const args={channelId,chatId:message.address.chatId,chatType:"group",replyToMessageId:message.platformMessageId,text:batch.combinedText==="给出方案"?longChoiceReply:"合成结果"};
        if(ambientReview)await expect(host.executeMoriImTool("mori_im_send_message",{...args,chatId:"forbidden-group"},meta,auth)).rejects.toThrow("原消息");
        await host.executeMoriImTool("mori_im_send_message",args,meta,auth);
        return "合成结果";
      },
    });
    const msg=(id:string,text:string,ext:Partial<NormalizedInboundMessage>={})=>({...makeInbound({
      platformEventId:id,platformMessageId:"om_"+id,text,mentionedBot:false,...ext,
    }),senderType:"user" as const});
    const finish=async(message:NormalizedInboundMessage)=>{
      const deadline=Date.now()+9000;
      while(Date.now()<deadline){
        const row=host.store.findInboundEventByPlatformMessageId(channelId,message.platformMessageId);
        const receipt=row&&host.store.inbox.getBySourceRef(row.id);
        const batch=row?.batchId&&host.store.getMessageBatch(row.batchId);
        if(receipt&&["consumed","unknown","rejected","cancelled"].includes(receipt.state))return {row,receipt,batch:batch||undefined};
        if(row?.ingestStatus==="ignored_chat_not_allowed")return {row,receipt:undefined,batch:undefined};
        await Bun.sleep(5);
      }
      throw Error("synthetic event did not settle");
    };
    const receive=async(message:NormalizedInboundMessage)=>{await host.handleInboundMessage(message);return finish(message);};
    try {
      await host.initialize();
      const cfg={appId:"cli_ambient_test",processingMode:"active" as const,groupScopeMode:"allowlist" as const,
        allowedChatIds:["oc_test_group_1","oc_test_group_2"],groupRequireMention:false,directMessageMode:"owner_only" as const};
      await host.saveFeishuChannel({config:cfg,appSecret:"fixture"});
      await host.setActivation({enabled:true,enabledPlatforms:["feishu"]});
      host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageModel:{providerId:"prov_jev",modelId:"jev-latest",candidateModelId:"cand_jev"},
        flowControl:{...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,maxTriageConcurrency:4,debounceWindowMs:0}},requireTriageModel:true});
      await host.toggleChannel({channelId,enabled:true});
      host.bindOwnerIdentity({channelId,platformUserId:"ou_owner_001"});
      // Main can reply after discretionary review without retroactively triggering Get.
      signals.set("请查今天的积分签到",[0.74]);
      const first=msg("first","请查今天的积分签到");
      const a=await receive(first);
      expect(a.receipt?.classification).toBe("related");
      expect(a.batch?.status).toBe("replied");
      expect(runs.at(-1)).toMatchObject({source:first.platformMessageId,review:true});
      expect(adapter.sentTexts.at(-1)?.address.replyToMessageId).toBe(first.platformMessageId);
      expect(adapter.reactions).toEqual([]);
      // Reproduce the actual sparse-group gap without sleeping or touching
      // real data: these are real host/Outbox receipts in this isolated DB.
      const old=new Date(Date.now()-37*60_000).toISOString();
      const isolated=new DatabaseSync(base+"/operator.sqlite");
      try{
        isolated.prepare("UPDATE im_inbound_events SET received_at=? WHERE id=?").run(old,a.row!.id);
        isolated.prepare("UPDATE assistant_inbox SET received_at=? WHERE inbox_key=?").run(Date.parse(old),a.receipt!.key);
        isolated.prepare("UPDATE im_outbound_messages SET created_at=?,updated_at=? WHERE channel_id=? AND reply_to_message_id=?").run(old,old,channelId,first.platformMessageId);
      }finally{isolated.close();}
      const deictic=msg("deictic","这个文案可以改吗");
      const d=await receive(deictic);
      expect(d.receipt?.classification).toBe("related");
      expect(d.batch?.status).toBe("replied");
      expect(runs.at(-1)).toMatchObject({source:deictic.platformMessageId,review:true});
      expect(seen.at(-1)?.context).toContain("37分钟前");
      expect(host.store.listTraceSteps(d.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({
        anchor:"recent_reply",reason:"owner_discretionary_context",attempts:[{attention:"ignore",confidence:0.6}],
      });
      expect(adapter.reactions).toEqual([]);
      // At the positive JEV threshold, Get still precedes slow Main work.
      signals.set("等待Main实际工作",[0.8]);
      const slowMain=msg("slow-main","等待Main实际工作");
      await host.handleInboundMessage(slowMain);await mainStarted;
      expect(adapter.reactions.filter(r=>r.messageId===slowMain.platformMessageId)).toEqual([{messageId:slowMain.platformMessageId,emoji:"get"}]);
      expect(adapter.sentTexts.some(x=>x.address.replyToMessageId===slowMain.platformMessageId)).toBe(false);
      await host.handleInboundMessage(slowMain);
      expect(adapter.reactions.filter(r=>r.messageId===slowMain.platformMessageId)).toHaveLength(1);
      releaseMain();expect((await finish(slowMain)).batch?.status).toBe("replied");
      const choices=msg("long-choices","给出方案",{mentionedBot:true});
      expect((await receive(choices)).batch?.status).toBe("replied");
      expect(longChoiceReply.length).toBeGreaterThan(1748);
      const choice=msg("answer-B","B");
      expect((await receive(choice)).receipt?.classification).toBe("related");
      expect(seen.at(-1)?.context).toContain(longChoiceReply);
      expect(runs.at(-1)).toMatchObject({source:choice.platformMessageId,review:false});
      expect(runs.at(-1)?.context).toContain(longChoiceReply);
      const differentSender=msg("other-B","B",{senderPlatformId:"ou_colleague"});
      const outside=await receive(differentSender);
      expect(outside.batch?.status).not.toBe("replied");
      expect(runs.some(x=>x.source===differentSender.platformMessageId)).toBe(false);
      // Cold/unrelated context from another author or group is never sent to JEV.
      const quiet=msg("quiet","同事闲聊",{senderPlatformId:"ou_colleague"});
      expect((await receive(quiet)).receipt?.classification).toBe("ambient_quiet");
      const other=msg("outside","NEVER_OTHER_GROUP",{address:{...first.address,chatId:"outside",replyToMessageId:"om_outside"}});
      const beforeOther=seen.length;
      expect((await receive(other)).row?.ingestStatus).toBe("ignored_chat_not_allowed");
      expect(seen).toHaveLength(beforeOther);
      // The user's immediate exact self-quote provides context even if JEV is unavailable.
      signals.set("也看看为什么失败",["error"]);
      const quote=msg("quote","也看看为什么失败",{rawMeta:{parentId:first.platformMessageId}});
      expect((await receive(quote)).batch?.status).toBe("replied");
      expect(runs.at(-1)).toMatchObject({source:quote.platformMessageId,review:true});
      expect(seen.at(-1)?.context).toContain("请查今天的积分签到");
      expect(seen.at(-1)?.context).not.toContain("同事闲聊");
      expect(seen.at(-1)?.context).not.toContain("NEVER_OTHER_GROUP");
      expect(seen.at(-1)?.context).not.toContain("/private/NEVER_SEND");
      // A low, confident negative remains silent even with recent bot replies.
      const count=runs.length;
      expect((await receive(msg("chatter","今天吃什么"))).receipt?.classification).toBe("ambient_quiet");
      const mentions=seen.length;
      expect((await receive(msg("other-target","请小李回答",{rawMeta:{mentionedOther:true}}))).receipt?.classification).toBe("ambient_quiet");
      expect(seen).toHaveLength(mentions);
      expect(runs).toHaveLength(count);
      const risk=await receive(msg("risk","synthetic high risk"));
      expect(risk.receipt?.classification).toBe("ambient_pending");
      expect(runs).toHaveLength(count);
      expect(host.store.listTraceSteps(risk.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({reason:"classified_risk",attempts:[{attention:"engage",confidence:0.99,risk:0.96}]});
      // Unmarked continuation with a recent confirmed same-requester reply.
      signals.set("optional quiet",[0.53]);
      const optional=msg("optional-quiet","optional quiet");
      expect((await receive(optional)).receipt?.classification).toBe("ambient_pending");
      expect(runs.at(-1)).toMatchObject({source:optional.platformMessageId,review:true});
      expect(adapter.sentTexts.some(x=>x.address.replyToMessageId===optional.platformMessageId)).toBe(false);
      signals.set("optional failure",[0.53]);
      const failed=msg("optional-failed","optional failure");
      expect((await receive(failed)).receipt?.state).toBe("unknown");
      expect(adapter.sentTexts.some(x=>x.address.replyToMessageId===failed.platformMessageId)).toBe(false);
      // A foreign quote must not inherit the user's earlier reply context.
      signals.set("foreign quote",[0.1]);
      const foreign=msg("foreign-quote","foreign quote",{rawMeta:{parentId:quiet.platformMessageId}});
      const f=await receive(foreign);
      expect(f.receipt?.classification).toBe("ambient_quiet");
      expect(runs.some(x=>x.source===foreign.platformMessageId)).toBe(false);
      expect(seen.filter(x=>x.message==="foreign quote").every(x=>x.context==="")).toBe(true);
      expect(host.store.listTraceSteps(f.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({
        classification:"ambient_quiet",reason:"classified_unrelated",anchor:"none",attempts:[{status:"classified",attention:"ignore",confidence:0.9}],
      });
      // Concurrent explicit @ must proceed without awaiting slow JEV; recall
      // the ambiguous event before its classifier returns, never create a turn.
      signals.set("slow classification",["delayed"]);
      const slow=msg("slow","slow classification",{rawMeta:{parentId:quiet.platformMessageId}});
      await host.handleInboundMessage(slow);
      await inFlight;
      const ping=msg("explicit","看这个",{mentionedBot:true});
      const pingResult=await receive(ping);
      expect(pingResult.batch?.status).toBe("replied");
      expect(seen.some(x=>x.message==="看这个")).toBe(false);
      // A later selection cannot turn a discretionary reply or a risk rejection into a JEV pass.
      const selected=[first.platformMessageId, "om_risk"];
      const selection=await host.executeMoriImTool("mori_im_acknowledge_messages",{messageIds:selected},{
        platform:"feishu",channelId,chatId:ping.address.chatId,chatType:"group",senderPlatformId:ping.senderPlatformId,
        senderIsOwner:true,mentionedBot:true,platformMessageId:ping.platformMessageId,mentionCandidateIds:selected,
      });
      expect(selection).toEqual({results:selected.map(messageId=>({messageId,status:"selected_without_get"}))});
      await host.handleInboundRecall({channelId,platform:"feishu",platformMessageId:slow.platformMessageId,chatId:slow.address.chatId,occurredAt:new Date().toISOString(),recallType:"message_owner"});
      release();await Bun.sleep(25);
      expect((await finish(slow)).receipt?.recalledAt).toBeDefined();
      expect(runs.some(x=>x.source===slow.platformMessageId)).toBe(false);
      // Real slow request must survive the host's longer primary deadline and
      // the HTTP signal's old internal 5s clamp. It must reach Main exactly once.
      const nativeTimeout=AbortSignal.timeout.bind(AbortSignal);
      const budgets:number[]=[];
      const budgetSpy=spyOn(AbortSignal,"timeout").mockImplementation(ms=>{budgets.push(ms);return nativeTimeout(ms);});
      try{
        signals.set("slow successful request",["slow-response"]);
        const lengthy=msg("lengthy","slow successful request",{rawMeta:{parentId:quiet.platformMessageId}});
        await host.handleInboundMessage(lengthy);
        const started=Date.now();
        while(!seen.some(x=>x.message==="slow successful request")&&Date.now()-started<1000)await Bun.sleep(5);
        expect(seen.some(x=>x.message==="slow successful request")).toBe(true);
        expect(adapter.reactions.some(r=>r.messageId===lengthy.platformMessageId)).toBe(false);
        // Another authorized scope and an explicit mention are still served
        // during the actual 5.5-second classifier wait.
        const parallel=msg("parallel-mention","请回复这个群",{mentionedBot:true,address:{
          ...lengthy.address,chatId:"oc_test_group_2",threadKey:"om_parallel-mention",replyToMessageId:"om_parallel-mention",
        }});
        expect((await receive(parallel)).batch?.status).toBe("replied");
        expect(seen.some(x=>x.message==="请回复这个群")).toBe(false);
        expect(runs.some(x=>x.source===lengthy.platformMessageId)).toBe(false);
        expect(adapter.sentTexts.at(-1)?.address.chatId).toBe("oc_test_group_2");
        const fact=await finish(lengthy);
        expect(fact.batch?.status).toBe("replied");
        expect(runs.filter(x=>x.source===lengthy.platformMessageId)).toHaveLength(1);
        expect(host.store.listTraceSteps(fact.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({
          reason:"classified_related", attempts:[{status:"classified",attention:"engage",confidence:0.97}],
        });
        expect(budgets[0]).toBe(10_000);
      }finally{budgetSpy.mockRestore();}
      // Unanchored owner timeout permits a single longer recheck. Accelerate
      // only the first transport deadline (after capturing its exact value),
      // and let the retry actually take >5 s. Neither path can silently clamp.
      const retryBudgets:number[]=[];
      const retrySpy=spyOn(AbortSignal,"timeout").mockImplementation(ms=>{
        retryBudgets.push(ms);return nativeTimeout(ms===10_000?20:ms);
      });
      try{
        signals.set("timed request",["timeout","slow-response"]);
        const timed=msg("timed","timed request",{rawMeta:{parentId:quiet.platformMessageId}});
        const tr=await receive(timed);
        expect(tr.batch?.status).toBe("replied");
        expect(runs.filter(x=>x.source===timed.platformMessageId)).toHaveLength(1);
        expect(host.store.listTraceSteps(tr.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({
          reason:"classified_related", attempts:[{status:"unavailable",cause:"timeout"},{status:"classified",attention:"engage",confidence:0.97}],
        });
        expect(retryBudgets.slice(0,2)).toEqual([10_000,15_000]);
      }finally{retrySpy.mockRestore();}
      // Fast simulated expiry of both timers proves unavailable does not
      // silently discard an authorized request, without sleeping 25 seconds.
      const exhaustedBudgets:number[]=[];
      const exhaustionSpy=spyOn(AbortSignal,"timeout").mockImplementation(ms=>{
        exhaustedBudgets.push(ms);return nativeTimeout(ms===10_000||ms===15_000?20:ms);
      });
      try{
        signals.set("both deadlines expired",["timeout","timeout"]);
        const expired=msg("expired","both deadlines expired",{rawMeta:{parentId:quiet.platformMessageId}});
        const er=await receive(expired);
        expect(er.batch?.status).toBe("replied");
        expect(er.receipt?.state).toBe("consumed");
        expect(er.receipt?.classification).toBe("related");
        expect(runs.filter(x=>x.source===expired.platformMessageId)).toEqual([{source:expired.platformMessageId,review:true,context:""}]);
        expect(host.store.listTraceSteps(er.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({
          reason:"owner_discretionary_unavailable", attempts:[{status:"unavailable",cause:"timeout"},{status:"unavailable",cause:"timeout"}],
        });
        expect(exhaustedBudgets.slice(0,2)).toEqual([10_000,15_000]);
        expect(seen.filter(x=>x.message==="both deadlines expired")).toHaveLength(2);
      }finally{exhaustionSpy.mockRestore();}
      // Explicit platform reply to actual Shell audit bypasses classifier.
      const beforeReply=seen.length;
      const reply=msg("reply","继续核查",{rawMeta:{parentId:adapter.sentTexts.length?"om_reply_"+adapter.sentTexts.length:"never"}});
      expect((await receive(reply)).batch?.status).toBe("replied");
      expect(seen).toHaveLength(beforeReply);
      await host.handleInboundMessage(reply);await Bun.sleep(20);
      expect(runs.filter(x=>x.source===reply.platformMessageId)).toHaveLength(1);
      // Circuit: unknown/unavailable is distinguishable and not retried forever.
      for(let i=0;i<3;i++){
        signals.set("lost-"+i,["error","error"]);
        await receive(msg("lost-"+i,"lost-"+i,{rawMeta:{parentId:quiet.platformMessageId}}));
      }
      const n=seen.length;
      const cir=await receive(msg("circuit","circuit",{rawMeta:{parentId:quiet.platformMessageId}}));
      expect(cir.receipt?.classification).toBe("ambient_pending");
      expect(seen).toHaveLength(n);
      expect(runs.filter(x=>x.source===cir.row?.platformMessageId)).toHaveLength(1);
      expect(cir.batch?.status).toBe("ignored"); // actual Agent quiet, not a lost ingress
      expect(adapter.reactions.some(r=>r.messageId===cir.row?.platformMessageId)).toBe(false);
      expect(host.store.listTraceSteps(cir.batch!.id).find(x=>x.stage==="gate1_triage")?.detail).toMatchObject({
        reason:"owner_discretionary_unavailable",attempts:[{status:"unavailable",cause:"circuit_open"}]});
      // True @-only policy cannot be bypassed by context / circuit fallback.
      await host.saveFeishuChannel({config:{...cfg,groupRequireMention:true}});
      const strict=await receive(msg("strict","继续看看"));
      expect(strict.row?.ingestStatus).toBe("ignored_no_mention");
      expect(runs.some(x=>x.source==="om_strict")).toBe(false);
      // Only explicit mentions and JEV positives (including a successful retry) get an automatic receipt.
      expect(adapter.reactions.map(r=>r.messageId)).toEqual([
        "om_slow-main","om_long-choices","om_answer-B","om_explicit","om_parallel-mention","om_lengthy","om_timed",
      ]);
    } finally {release();releaseMain();await host.close();rmSync(base,{recursive:true,force:true});}
  },35000);
  test("defaults Operator to inactive on a fresh store, gates IM tools until activated, and supports clean deactivation", async () => {
    let fakeAdapter: FakeFeishuAdapter | undefined;
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        fakeAdapter = new FakeFeishuAdapter(cfg);
        return fakeAdapter;
      },
    });

    try {
      await host.initialize();
      // Fresh user: Operator is NOT activated by default
      expect(host.getSnapshot().activation).toEqual({
        enabled: false,
        enabledPlatforms: [],
      });

      // IM tools are gated while Operator is inactive
      await expect(host.executeMoriImTool("mori_im_list_channels", {})).rejects.toThrow(/尚未开通/);

      // User clicks "确认开通（飞书）"
      const activated = await host.setActivation({ enabled: true, enabledPlatforms: ["feishu"] });
      expect(activated.enabled).toBe(true);
      expect(activated.enabledPlatforms).toEqual(["feishu"]);
      expect(activated.activatedAt).toBeTruthy();

      // Now IM tools work
      const channels = (await host.executeMoriImTool("mori_im_list_channels", {})) as unknown[];
      expect(Array.isArray(channels)).toBe(true);

      // Configure and start Feishu channel, then deactivate -> channel is stopped cleanly while config persists
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        appSecret: "sec_opt",
        config: { ...DEFAULT_FEISHU_CHANNEL_CONFIG, appId: "cli_opt", processingMode: "observe_only" },
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      expect(fakeAdapter?.getStatus().state).toBe("connected");

      const deactivated = await host.setActivation({ enabled: false });
      expect(deactivated.enabled).toBe(false);
      expect(fakeAdapter?.getStatus().state).toBe("disconnected");
      expect(host.store.getChannelPublic(DEFAULT_FEISHU_CHANNEL_ID)?.hasSecret).toBe(true);
    } finally {
      await host.close();
    }
  });

  test("resolves and persists group chat names for accepted, blocked, and single-lookup events in snapshot and trace detail", async () => {
    let fakeAdapter: FakeFeishuAdapter | undefined;
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        fakeAdapter = new FakeFeishuAdapter(cfg);
        fakeAdapter.singleChatsToReturn.set("oc_overflow_group", {
          chatId: "oc_overflow_group",
          name: "超分页单查群",
          isExternal: false,
        });
        return fakeAdapter;
      },
    });

    try {
      await host.initialize();
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        appSecret: "sec_chat_names",
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_chat_names",
          processingMode: "observe_only",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
          allowedChatNames: { oc_test_group_1: "旧配置群名" },
        },
      });

      // Wait a tick for async warmChatNamesForChannel triggered by saveFeishuChannel
      await new Promise((r) => setTimeout(r, 20));

      // 1. Accepted group message (in allowlist & in listChats -> live name supersedes seeded name)
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_chat_allowed",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_test_group_1",
            threadKey: "om_chat_allowed",
            replyToMessageId: "om_chat_allowed",
          },
          mentionedBot: true,
          text: "白名单群测试",
        }),
      );

      // 2. Blocked non-allowlist group message (still resolved via listChats)
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_chat_blocked",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_prod_group_999",
            threadKey: "om_chat_blocked",
            replyToMessageId: "om_chat_blocked",
          },
          mentionedBot: true,
          text: "非白名单群消息",
        }),
      );

      // 3. Group missing from listChats -> resolved via getChat(chatId)
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_chat_overflow",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_overflow_group",
            threadKey: "om_chat_overflow",
            replyToMessageId: "om_chat_overflow",
          },
          mentionedBot: true,
          text: "超过 200 群分页的消息",
        }),
      );

      // 4. Unknown group (neither listChats nor getChat returns it) -> stays undefined honestly
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_chat_unknown",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_removed_group",
            threadKey: "om_chat_unknown",
            replyToMessageId: "om_chat_unknown",
          },
          mentionedBot: true,
          text: "已退群的历史消息",
        }),
      );

      await new Promise((r) => setTimeout(r, 20));

      const snapshot = host.getSnapshot();
      const byEventId = new Map(snapshot.recentEvents.map((ev) => [ev.platformEventId, ev]));

      expect(byEventId.get("ev_chat_allowed")?.chatName).toBe("Mori 测试群");
      expect(byEventId.get("ev_chat_blocked")?.chatName).toBe("客户生产群");
      expect(byEventId.get("ev_chat_overflow")?.chatName).toBe("超分页单查群");
      expect(byEventId.get("ev_chat_unknown")?.chatName).toBeUndefined();

      expect(snapshot.chatNames?.[`${DEFAULT_FEISHU_CHANNEL_ID}:oc_test_group_1`]).toBe("Mori 测试群");
      expect(snapshot.chatNames?.[`${DEFAULT_FEISHU_CHANNEL_ID}:oc_prod_group_999`]).toBe("客户生产群");
      expect(snapshot.chatNames?.[`${DEFAULT_FEISHU_CHANNEL_ID}:oc_overflow_group`]).toBe("超分页单查群");
      expect(snapshot.chatNames?.[`${DEFAULT_FEISHU_CHANNEL_ID}:oc_removed_group`]).toBeUndefined();

      // Persisted in im_chat_directory and seedChatNames does not overwrite live name
      expect(host.store.seedChatNames(DEFAULT_FEISHU_CHANNEL_ID, { oc_test_group_1: "过期名" })).toBe(false);
      expect(host.store.getChatName(DEFAULT_FEISHU_CHANNEL_ID, "oc_test_group_1")).toBe("Mori 测试群");

      // Trace detail also carries chatName on batch and events
      const acceptedBatchId = byEventId.get("ev_chat_allowed")?.batchId;
      expect(acceptedBatchId).toBeTruthy();
      const trace = host.getTraceDetail(acceptedBatchId!);
      expect(trace?.batch.chatName).toBe("Mori 测试群");
      expect(trace?.events[0]?.chatName).toBe("Mori 测试群");
    } finally {
      await host.close();
    }
  });

  test("keeps draft Feishu group previews out of the saved chat directory", async () => {
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        const adapter = new FakeFeishuAdapter(cfg);
        if (cfg.appId === "cli_draft" || cfg.domain === "lark" || cfg.appSecret === "draft_secret") {
          adapter.chatsToReturn = [{ chatId: "oc_draft", name: "草稿应用的群", isExternal: false }];
        }
        return adapter;
      },
    });

    try {
      await host.saveFeishuChannel({
        config: { ...DEFAULT_FEISHU_CHANNEL_CONFIG, appId: "cli_saved" },
        appSecret: "saved_secret",
      });

      for (const draft of [{ appId: "cli_draft" }, { domain: "lark" }, { appSecret: "draft_secret" }] as const) {
        const chats = await host.listFeishuChats(draft);
        expect(chats[0]?.chatId).toBe("oc_draft");
      }
      expect(host.store.getChatName(DEFAULT_FEISHU_CHANNEL_ID, "oc_draft")).toBeUndefined();
      expect(host.getSnapshot().chatNames?.[`${DEFAULT_FEISHU_CHANNEL_ID}:oc_draft`]).toBeUndefined();
      await host.listFeishuChats();
      expect(host.store.getChatName(DEFAULT_FEISHU_CHANNEL_ID, "oc_test_group_1")).toBe("Mori 测试群");
    } finally {
      await host.close();
    }
  });

  test("supports binding multiple identities to owner and revokes their dispatch grants on unbind", async () => {
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => new FakeFeishuAdapter(cfg),
    });

    try {
      await host.initialize();
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        appSecret: "sec_unbind",
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_unbind",
          processingMode: "observe_only",
        },
      });
      await host.syncMembers(DEFAULT_FEISHU_CHANNEL_ID);

      // Bind two Feishu users to owner (reproducing accidental double-bind)
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner_001",
      });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_ext_002",
      });

      const ownerWithTwo = host.store.getPrincipal("owner");
      expect(ownerWithTwo?.identities.map((i) => i.platformUserId).sort()).toEqual([
        "ou_ext_002",
        "ou_owner_001",
      ]);

      const channelId = DEFAULT_FEISHU_CHANNEL_ID;
      const now = new Date().toISOString();
      const legacyOrigin = makeInbound({ senderPlatformId: "ou_ext_002" });
      host.store.recordInboundEvent(legacyOrigin, "accepted", { principalId: "owner" });

      for (const id of ["owned", "other", "queued", "legacy"] as const) {
        const platformUserId = id === "other" ? "ou_owner_001" : "ou_ext_002";
        host.store.saveDispatchJob({
          id,
          principalId: "owner",
          approvedByPrincipalId: "owner",
          ...(id === "legacy" ? {} : { ownerIdentity: { channelId, platformUserId } }),
          originChannelId: channelId,
          originAddress: id === "legacy" ? legacyOrigin.address : makeInbound().address,
          projectPath: "/work/pay",
          threadId: `thr_${id}`,
          mode: "readonly",
          autoDeliverReply: true,
          promptBrief: "检查任务权限",
          status: id === "queued" ? "queued" : "running",
          createdAt: now,
          updatedAt: now,
        });
      }

      const catalog = (id: string) => host.executeWorkAgentBridgeTool({
        name: "doc_list_catalog",
        threadId: `thr_${id}`,
        args: {},
      });
      expect(await catalog("owned")).toMatchObject({ principalRole: "owner" });

      // Unbind the mistakenly bound external user -> restored as standalone guest while keeping real owner
      host.unbindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_ext_002",
      });
      expect(host.store.getPrincipal("owner")?.identities.map((i) => i.platformUserId)).toEqual([
        "ou_owner_001",
      ]);
      const restoredExternal = host.store.findPrincipalByIdentity(
        DEFAULT_FEISHU_CHANNEL_ID,
        "ou_ext_002",
      );
      expect(restoredExternal?.role).toBe("guest");
      expect(restoredExternal?.displayName).toBe("李协作者");
      expect(await catalog("owned")).toMatchObject({ principalRole: "guest" });
      expect(await catalog("legacy")).toMatchObject({ principalRole: "guest" });
      expect(await catalog("other")).toMatchObject({ principalRole: "owner" });
      expect(host.store.getDispatchJob("owned")?.autoDeliverReply).toBe(false);
      expect(host.store.getDispatchJob("other")?.autoDeliverReply).toBe(true);
      expect(host.store.getDispatchJob("queued")?.status).toBe("cancelled");
      expect(await catalog("queued")).toMatchObject({ principalRole: "guest" });

      // Unbind the remaining owner identity with explicit targetRole
      host.unbindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner_001",
        targetRole: "trusted",
      });
      expect(host.store.getPrincipal("owner")?.identities).toEqual([]);
      const restoredOwner = host.store.findPrincipalByIdentity(
        DEFAULT_FEISHU_CHANNEL_ID,
        "ou_owner_001",
      );
      expect(restoredOwner?.role).toBe("trusted");
      expect(restoredOwner?.displayName).toBe("张主人");
    } finally {
      await host.close();
    }
  });

  test("buildRecentChatContext preserves live chat inbound + outbound turns scoped to chatId and excludes current message", async () => {
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      broadcastChanged: () => {},
    });

    try {
      await host.initialize();
      const targetChat = "oc_group_alpha";
      const otherChat = "oc_group_beta";

      // Other group noise should NEVER leak into targetChat transcript
      host.store.recordInboundEvent(
        makeInbound({
          platformEventId: "ev_other_1",
          platformMessageId: "om_other_1",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: otherChat,
            threadKey: "om_other_1",
          },
          text: "无关群里的商品 ID 1010064864231",
          receivedAt: "2026-12-11T03:00:00.000Z",
        }),
        "accepted",
      );

      // Turn 1 in targetChat: Owner sends Feishu doc link -> bot replies with permission error
      host.store.recordInboundEvent(
        makeInbound({
          platformEventId: "ev_alpha_1",
          platformMessageId: "om_alpha_1",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: targetChat,
            threadKey: "om_alpha_1",
          },
          text: "记一下这些项目地址、账号和密码 https://acme.feishu.cn/docx/ABC123456",
          receivedAt: "2026-12-11T03:10:00.000Z",
        }),
        "accepted",
        { principalId: "owner" },
      );
      host.store.recordOutboundMessage({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformMessageId: "om_bot_1",
        chatType: "group",
        chatId: targetChat,
        replyToMessageId: "om_alpha_1",
        msgType: "text",
        contentPreview: "• https://acme.feishu.cn/docx/ABC123456\n  - 收录失败：缺少 docx:document:readonly 权限",
      });

      // Turn 2 (in-flight): Owner says "再试试"
      const currentRec = host.store.recordInboundEvent(
        makeInbound({
          platformEventId: "ev_alpha_2",
          platformMessageId: "om_alpha_2",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: targetChat,
            threadKey: "om_alpha_2",
          },
          text: "再试试",
          receivedAt: "2026-12-11T03:12:00.000Z",
        }),
        "accepted",
        { principalId: "owner" },
      );

      const { lines } = host.buildRecentChatContext({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: targetChat,
        excludeEventIds: [currentRec.record.id],
        excludePlatformMessageId: "om_alpha_2",
        limit: 12,
      });

      expect(lines.length).toBe(2);
      expect(lines[0]).toContain("https://acme.feishu.cn/docx/ABC123456");
      expect(lines[1]).toContain("收录失败：缺少 docx:document:readonly 权限");
      expect(lines.join("\n")).not.toContain("1010064864231");
      expect(lines.join("\n")).not.toContain("om_alpha_2");
    } finally {
      await host.close();
    }
  });

  test("resolves quoted parent image attachments with parent platformMessageId and surfaces quote read failures honestly", async () => {
    let fakeAdapter: FakeFeishuAdapter | undefined;
    const dispatched: Array<{ attachments: NormalizedInboundMessage["attachments"]; rawMeta: Record<string, unknown> }> = [];

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        fakeAdapter = new FakeFeishuAdapter(cfg);
        return fakeAdapter;
      },
      onAcceptedBatch: async (batch, message) => {
        dispatched.push({ attachments: batch.attachments, rawMeta: message.rawMeta });
      },
      broadcastChanged: () => {},
    });

    try {
      await host.initialize();
      await host.setActivation({ enabled: true, enabledPlatforms: ["feishu"] });
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_quote_img",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
          groupRequireMention: true,
        },
        appSecret: "secret_quote_1",
      });
      host.savePolicyDraft(
        {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: null,
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 0,
          },
        },
        "zero debounce for quoted image test",
      );
      host.publishPolicy({ requireTriageModel: false });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });

      fakeAdapter!.inboundMessagesToReturn.set("om_parent_photo", {
        messageId: "om_parent_photo",
        messageType: "image",
        text: "",
        attachments: [
          {
            kind: "image",
            platformMessageId: "om_parent_photo",
            platformFileKey: "img_v3_quoted_1",
          },
        ],
      });
      fakeAdapter!.inboundMessagesToReturn.set("om_parent_file", {
        messageId: "om_parent_file",
        messageType: "file",
        text: "",
        attachments: [
          {
            kind: "file",
            platformMessageId: "om_parent_file",
            platformFileKey: "file_v3_quoted_1",
            fileName: "预算表.xlsx",
          },
        ],
      });
      fakeAdapter!.inboundMessagesToReturn.set(
        "om_parent_denied",
        new Error("飞书应用缺少消息权限（im:message）"),
      );

      await host.handleInboundMessage(makeInbound({
        platformEventId: "ev_photo", platformMessageId: "om_parent_photo", mentionedBot: false,
        text: "", attachments: [{ kind: "image", platformFileKey: "img_v3_quoted_1" }],
      }));
      expect(fakeAdapter!.reactions).toEqual([]);

      // 1. Quoted reply to an image message inherits the parent's image attachment with parent's messageId
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_quote_ok",
          platformMessageId: "om_reply_with_mention",
          text: "帮我看看这张图里的问题",
          mentionedBot: true,
          rawMeta: { messageType: "text", parentId: "om_parent_photo" },
        }),
      );

      // 2. Quoted reply to a file message inherits the parent's file attachment and counts quotedFileCount
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_quote_file",
          platformMessageId: "om_reply_file",
          text: "总结下这个表",
          mentionedBot: true,
          rawMeta: { messageType: "text", parentId: "om_parent_file" },
        }),
      );

      // 3. Quote lookup failure is recorded honestly in rawMeta instead of silently dropped
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_quote_fail",
          platformMessageId: "om_reply_quote_fail",
          text: "看看被我引用的图",
          mentionedBot: true,
          rawMeta: { messageType: "text", parentId: "om_parent_denied" },
        }),
      );

      expect(fakeAdapter!.reactions.map(r => r.messageId)).toEqual([
        "om_reply_with_mention", "om_reply_file", "om_reply_quote_fail",
      ]);
      expect(fakeAdapter!.messageReads).toEqual(["om_parent_photo", "om_parent_file", "om_parent_denied"]);
      expect(dispatched.length).toBe(3);
      expect(dispatched[0]?.attachments).toEqual([
        {
          kind: "image",
          platformMessageId: "om_parent_photo",
          platformFileKey: "img_v3_quoted_1",
        },
      ]);
      expect(dispatched[0]?.rawMeta.quotedMessageId).toBe("om_parent_photo");
      expect(dispatched[0]?.rawMeta.quotedImageCount).toBe(1);
      expect(dispatched[1]?.attachments).toEqual([
        {
          kind: "file",
          platformMessageId: "om_parent_file",
          platformFileKey: "file_v3_quoted_1",
          fileName: "预算表.xlsx",
        },
      ]);
      expect(dispatched[1]?.rawMeta.quotedFileCount).toBe(1);
      expect(dispatched[2]?.attachments).toEqual([]);
      expect(String(dispatched[2]?.rawMeta.quotedReadError)).toContain("im:message");
    } finally {
      await host.close();
    }
  });

  test("expands Feishu merge_forward messages directly, in allowlisted group history, and when quoted, while honoring allowlist and surfacing errors", async () => {
    let fakeAdapter: FakeFeishuAdapter | undefined;
    const dispatched: Array<{ text: string; attachments: NormalizedInboundMessage["attachments"]; rawMeta: Record<string, unknown> }> = [];

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        fakeAdapter = new FakeFeishuAdapter(cfg);
        return fakeAdapter;
      },
      onAcceptedBatch: async (batch, message) => {
        dispatched.push({
          text: batch.combinedText,
          attachments: batch.attachments,
          rawMeta: message.rawMeta,
        });
      },
      broadcastChanged: () => {},
    });

    try {
      await host.initialize();
      await host.setActivation({ enabled: true, enabledPlatforms: ["feishu"] });
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_merge_forward",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
          groupRequireMention: true,
          directMessageMode: "owner_only",
        },
        appSecret: "secret_merge_1",
      });
      host.savePolicyDraft(
        {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: null,
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 0,
          },
        },
        "zero debounce for merge_forward test",
      );
      host.publishPolicy({ requireTriageModel: false });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner_001",
      });

      const longForwardText =
        "[合并转发消息（共 2 条）]\n" +
        "[12-15 10:00:00] 张三：" + "详细排查记录".repeat(160) + "\n" +
        "[12-15 10:01:00] 李四：[图片]";
      const forwardedImageDm = {
        kind: "image" as const,
        platformMessageId: "om_mf_dm",
        platformFileKey: "img_v3_mf_1",
      };
      const forwardedImageGroup = {
        kind: "image" as const,
        platformMessageId: "om_mf_group_ambient",
        platformFileKey: "img_v3_mf_group_1",
      };
      const forwardedImageQuoted = {
        kind: "image" as const,
        platformMessageId: "om_mf_quoted",
        platformFileKey: "img_v3_mf_quoted_1",
      };

      fakeAdapter!.inboundMessagesToReturn.set("om_mf_dm", {
        messageId: "om_mf_dm",
        messageType: "merge_forward",
        text: longForwardText,
        attachments: [forwardedImageDm],
      });
      fakeAdapter!.inboundMessagesToReturn.set("om_mf_group_ambient", {
        messageId: "om_mf_group_ambient",
        messageType: "merge_forward",
        text: longForwardText,
        attachments: [forwardedImageGroup],
      });
      fakeAdapter!.inboundMessagesToReturn.set("om_mf_quoted", {
        messageId: "om_mf_quoted",
        messageType: "merge_forward",
        text: longForwardText,
        attachments: [forwardedImageQuoted],
      });
      fakeAdapter!.inboundMessagesToReturn.set(
        "om_mf_fail",
        new Error("飞书接口错误 (230027)：无消息读取权限"),
      );

      // 1. Disallowed group merge_forward MUST NOT trigger readInboundMessage
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_mf_disallowed",
          platformMessageId: "om_mf_disallowed",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_prod_group_999",
            threadKey: "om_mf_disallowed",
          },
          mentionedBot: false,
          text: "",
          rawMeta: { messageType: "merge_forward" },
        }),
      );
      expect(fakeAdapter!.messageReads).toEqual([]);

      // 2. Owner DM merge_forward expands once even under concurrent duplicate delivery
      const dmMerge = makeInbound({
        platformEventId: "ev_mf_dm",
        platformMessageId: "om_mf_dm",
        senderPlatformId: "ou_owner_001",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "direct",
          chatId: "oc_dm_owner",
          threadKey: "om_mf_dm",
        },
        mentionedBot: false,
        text: "",
        rawMeta: { messageType: "merge_forward" },
      });
      await Promise.all([
        host.handleInboundMessage(dmMerge),
        host.handleInboundMessage(dmMerge),
      ]);
      expect(dispatched[0]?.text).toBe(longForwardText);
      expect(dispatched[0]?.attachments).toEqual([forwardedImageDm]);

      // 3. Allowlisted group merge_forward without @mention (Feishu cannot @ inside merge_forward)
      //    is expanded and stored so subsequent @mention can see the full forwarded transcript (> 800 chars)
      //    and follow-up image queries can download the forwarded images via the outer container ID.
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_mf_group_ambient",
          platformMessageId: "om_mf_group_ambient",
          mentionedBot: false,
          text: "",
          rawMeta: { messageType: "merge_forward" },
        }),
      );
      const recentCtx = host.buildRecentChatContext({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_test_group_1",
        groupMention: true,
        imageFollowUp: {
          senderPlatformId: "ou_owner_001",
          before: new Date(Date.now() + 10_000).toISOString(),
          text: "帮我看看上面转发里的图片",
        },
      });
      expect(recentCtx.lines.some((line) => line.includes("om_mf_group_ambient") && line.includes("李四：[图片]"))).toBe(true);
      expect(recentCtx.images).toEqual([forwardedImageGroup]);

      // 4. Quoting a merge_forward message preserves full text beyond 600 chars and inherits forwarded image attachments
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_mf_quote",
          platformMessageId: "om_reply_to_mf",
          text: "帮我总结这条转发",
          mentionedBot: true,
          rawMeta: { messageType: "text", parentId: "om_mf_quoted" },
        }),
      );
      expect(dispatched[1]?.rawMeta.quotedMessageType).toBe("merge_forward");
      expect(dispatched[1]?.rawMeta.quotedImageCount).toBe(1);
      expect(String(dispatched[1]?.rawMeta.quotedText).length).toBeGreaterThan(900);
      expect(String(dispatched[1]?.rawMeta.quotedText)).toContain("李四：[图片]");
      expect(dispatched[1]?.attachments).toEqual([forwardedImageQuoted]);

      // 5. Read failure is recorded honestly as unsupported attachment
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ev_mf_fail",
          platformMessageId: "om_mf_fail",
          senderPlatformId: "ou_owner_001",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "direct",
            chatId: "oc_dm_owner",
            threadKey: "om_mf_fail",
          },
          mentionedBot: false,
          text: "",
          rawMeta: { messageType: "merge_forward" },
        }),
      );
      expect(dispatched[2]?.text).toBe("");
      expect(dispatched[2]?.attachments[0]?.kind).toBe("unsupported");
      expect(dispatched[2]?.attachments[0]?.unsupportedReason).toContain("读取飞书合并转发消息失败");
      expect(dispatched[2]?.attachments[0]?.unsupportedReason).toContain("230027");

      expect(fakeAdapter!.messageReads).toEqual([
        "om_mf_dm",
        "om_mf_group_ambient",
        "om_mf_quoted",
        "om_mf_fail",
      ]);
    } finally {
      await host.close();
    }
  });

  test("主人飞书消息触发助理执行异常时，系统自动脱敏回复原会话并保留失败状态", async () => {
    let adapter!: FakeFeishuAdapter;
    const rawGatewayError = new Error(
      'agent executor error: generating and executing: request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse": Bad Gateway',
    );
    let nextError: Error = rawGatewayError;
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => (adapter = new FakeFeishuAdapter(cfg)),
      resolveTriageModelRoute: testJevRoute,
      runOwnerOperator: async () => {
        throw nextError;
      },
    });
    try {
      await host.initialize();
      const channelId = DEFAULT_FEISHU_CHANNEL_ID;
      await host.saveFeishuChannel({
        config: {
          appId: "cli_owner_fail",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
          groupRequireMention: true,
          directMessageMode: "owner_only",
        },
        appSecret: "test",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0 },
        },
      });
      await host.toggleChannel({ channelId, enabled: true });
      host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner_001" });

      const waitBatch = async (eventId: string) => {
        const batchId = host.store.findInboundEventByPlatformMessageId(channelId, `om_${eventId}`)!.batchId!;
        for (let i = 0; i < 100; i++) {
          const batch = host.store.getMessageBatch(batchId);
          if (batch?.status === "failed") return batch;
          await Bun.sleep(5);
        }
        throw new Error("批次未进入失败状态");
      };

      // 1. Direct owner group @ mention fails with upstream Bad Gateway -> Feishu receives sanitized error reply
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "owner_bad_gateway",
          senderPlatformId: "ou_owner_001",
          text: "帮我查下最新构建日志",
          mentionedBot: true,
          address: {
            channelId,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_test_group_1",
            threadKey: "om_owner_bad_gateway",
            replyToMessageId: "om_owner_bad_gateway",
            inThread: true,
          },
        }),
      );
      const batch1 = await waitBatch("owner_bad_gateway");
      expect(batch1.status).toBe("failed");
      expect(batch1.error).toContain("Bad Gateway");
      expect(adapter.sentTexts).toHaveLength(1);
      expect(adapter.sentTexts[0]).toMatchObject({
        address: {
          chatId: "oc_test_group_1",
          replyToMessageId: "om_owner_bad_gateway",
          inThread: true,
        },
      });
      expect(adapter.sentTexts[0]!.text).toContain("本轮处理异常中断");
      expect(adapter.sentTexts[0]!.text).toContain("Bad Gateway");
      expect(adapter.sentTexts[0]!.text).toContain("[URL_REDACTED]");
      expect(adapter.sentTexts[0]!.text).not.toContain("daily-cloudcode-pa.googleapis.com");
      expect(adapter.sentTexts[0]!.text).toContain("无需重复发送");
      for(let i=0;i<100&&!host.store.listTraceSteps(batch1.id).some(t=>t.stage==="gate2_operator"&&t.status==="error");i++)await Bun.sleep(5);
      const trace1 = host.store.listTraceSteps(batch1.id).at(-1);
      expect(trace1).toMatchObject({
        stage: "gate2_operator",
        status: "error",
        detail: { errorReplySent: true },
      });

      // 2. Shared Error instance in the same chat (e.g. steered turn failing together) is deduplicated
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "owner_shared_error",
          senderPlatformId: "ou_owner_001",
          text: "顺便看下另一个",
          mentionedBot: true,
          address: {
            channelId,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_test_group_1",
            threadKey: "om_owner_shared_error",
            replyToMessageId: "om_owner_shared_error",
          },
        }),
      );
      const batch2 = await waitBatch("owner_shared_error");
      expect(batch2.status).toBe("failed");
      for(let i=0;i<100&&adapter.sentTexts.length<2;i++)await Bun.sleep(5);
      expect(adapter.sentTexts).toHaveLength(2);
      expect(adapter.sentTexts[1]?.address.replyToMessageId).toBe("om_owner_shared_error");

      // 3. Explicit no-reply instruction in group suppresses group failure reply, while DM still notifies owner
      nextError = new Error("上游超时 token=secret_abc_123");
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "owner_group_silent",
          senderPlatformId: "ou_owner_001",
          text: "记一下这个链接，不用在飞书回复",
          mentionedBot: true,
          address: {
            channelId,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_test_group_1",
            threadKey: "om_owner_group_silent",
            replyToMessageId: "om_owner_group_silent",
          },
        }),
      );
      const batch3 = await waitBatch("owner_group_silent");
      expect(batch3.status).toBe("failed");
      expect(adapter.sentTexts).toHaveLength(2);

      nextError = new Error("上游超时 token=secret_abc_123");
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "owner_dm_fail",
          senderPlatformId: "ou_owner_001",
          text: "记一下这个链接，不用在飞书回复",
          mentionedBot: false,
          address: {
            channelId,
            platform: "feishu",
            chatType: "direct",
            chatId: "oc_owner_dm",
            threadKey: "om_owner_dm_fail",
            replyToMessageId: "om_owner_dm_fail",
          },
        }),
      );
      const batch4 = await waitBatch("owner_dm_fail");
      expect(batch4.status).toBe("failed");
      expect(adapter.sentTexts).toHaveLength(3);
      expect(adapter.sentTexts[2]!.text).toContain("上游超时");
      expect(adapter.sentTexts[2]!.text).toContain("[REDACTED]");
      expect(adapter.sentTexts[2]!.text).not.toContain("secret_abc_123");

      // 4. FeishuReplyDelivery failure (e.g. missing im:resource permission + no follow-up sent) also notifies Feishu chat with redacted URL
      nextError = new Error(
        "飞书发送前失败，且未能完成文字回复：飞书应用缺少上传图片权限（im:resource），请在飞书开放平台开通并重新发布版本。原始错误：飞书接口错误 (99991672): Access denied. https://open.feishu.cn/app/cli_ab81717d20b89d3e/auth?q=im:resource",
      );
      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "owner_img_perm_fail",
          senderPlatformId: "ou_owner_001",
          text: "把账单截图发到群里",
          mentionedBot: true,
          address: {
            channelId,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_test_group_1",
            threadKey: "om_owner_img_perm_fail",
            replyToMessageId: "om_owner_img_perm_fail",
          },
        }),
      );
      const batch5 = await waitBatch("owner_img_perm_fail");
      expect(batch5.status).toBe("failed");
      expect(adapter.sentTexts).toHaveLength(4);
      expect(adapter.sentTexts[3]!.text).toContain("im:resource");
      expect(adapter.sentTexts[3]!.text).not.toContain("open.feishu.cn");
    } finally {
      await host.close();
    }
  });

  test("轻分类判相关交给主人助理而处理失败时，同样自动回复原飞书会话", async () => {
    let adapter!: FakeFeishuAdapter;
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => (adapter = new FakeFeishuAdapter(cfg)),
      resolveTriageModelRoute: testJevRoute,
      triageFetcher: (async () =>
        Response.json({
          model: "jev-latest",
          answers: {
            attention:attentionChoice(0.97),related:{type:"noul",noul:0.97},urgent:{type:"noul",noul:0.01},correction:{type:"noul",noul:0.01},risk:{type:"noul",noul:0.01},
            work_scope: { ...choice("operator_direct", TRIAGE_WORK_SCOPES), confidence: 0.95 },
            target_project: choice("none", ["ambiguous", "none"]),
            target_thread: choice("none", ["new_thread", "none"]),
            local_knowledge_sufficient: { type: "noul", noul: 0.1 },
            needs_clarification: { type: "noul", noul: 0.1 },
            injection_risk: { type: "noul", noul: 0 },
          },
        })) as typeof fetch,
      runOwnerOperator: async () => {
        throw new Error('Post "https://api.example.com/v1": Bad Gateway');
      },
    });
    try {
      await host.initialize();
      const channelId = DEFAULT_FEISHU_CHANNEL_ID;
      await host.saveFeishuChannel({
        config: {
          appId: "cli_triage_owner_fail",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_test_group_1"],
          groupRequireMention: false,
        },
        appSecret: "test",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: { providerId: "prov_jev", modelId: "jev-latest", candidateModelId: "cand_jev" },
          flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0 },
        },
        requireTriageModel: true,
      });
      await host.toggleChannel({ channelId, enabled: true });
      host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner_001" });

      await host.handleInboundMessage(
        makeInbound({
          platformEventId: "ambient_owner_fail",
          senderPlatformId: "ou_owner_001",
          text: "查一下今天的告警",
          mentionedBot: false,
          address: {
            channelId,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_test_group_1",
            threadKey: "om_ambient_owner_fail",
            replyToMessageId: "om_ambient_owner_fail",
          },
        }),
      );
      const batchId = host.store.findInboundEventByPlatformMessageId(channelId, "om_ambient_owner_fail")!.batchId!;
      let batch = host.store.getMessageBatch(batchId);
      for (let i = 0; i < 100 && batch?.status !== "failed"; i++) {
        await Bun.sleep(5);
        batch = host.store.getMessageBatch(batchId);
      }
      expect(batch?.status).toBe("failed");
      expect(adapter.sentTexts).toHaveLength(1);
      expect(adapter.sentTexts[0]!.text).toContain("Bad Gateway");
      expect(adapter.sentTexts[0]!.text).toContain("[URL_REDACTED]");
      expect(adapter.sentTexts[0]!.text).not.toContain("api.example.com");
    } finally {
      await host.close();
    }
  });
});

test("同事 Pi 会话只加载受限工具，重启后恢复同一发言人的上下文", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { AssistantSdkSession } = await import("../src/main/mori-assistant-sdk");
  const { DEFAULT_MORI_ASSISTANT_SETTINGS } = await import("../src/shared/mori-assistant");
  const root = mkdtempSync("/tmp/mori-colleague-");
  const requests: { messages: { role: string; content: unknown }[]; tools: { function: { name: string } }[] }[] = [];
  let invoke: { name: string; arguments: string } | undefined;
  let duringModel: (() => Promise<void>) | undefined;
  let receivedPath = "";
  let dispatched = 0;
  let confirmation = "";
  const ownerRuns: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      receivedPath = new URL(req.url).pathname;
      const body = await req.json() as typeof requests[number];
      requests.push(body);
      const call = invoke;
      invoke = undefined;
      const during = duringModel;
      duringModel = undefined;
      await during?.();
      const delta = call ? { role: "assistant", tool_calls: [{ index: 0, id: "call_" + requests.length,
        type: "function", function: call }] } : { role: "assistant", content: confirmation || "模型回复" + requests.length };
      const payload = { id: "reply", model: "mock", object: "chat.completion.chunk",
        created: 1, choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] };
      return new Response("data: " + JSON.stringify(payload) + "\n\ndata: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  const sdkBridge=await createMoriSdkTestBridge(server.url.origin,"openai_chat_completions","local","mock");
  let adapter!: FakeFeishuAdapter;
  const channelId = DEFAULT_FEISHU_CHANNEL_ID;
  const start = async () => {
    const host = new OperatorHost({
      dataDir: root, dbPath: root + "/store.sqlite", secretCodec: createTestSecretCodec(),
      colleagueHome: root + "/sessions",
      prepareColleagueSession: async () => ({
        settings: { ...DEFAULT_MORI_ASSISTANT_SETTINGS, agent: "pi", model: "mock", modelSource: "custom", providerId: "local" },
        binding: "pi-test", current: () => true,
        create: async (host, home, captured) => new AssistantSdkSession(host, "pi", home, sdkBridge.route, captured),
      }),
      desktopProjects: () => [{ path: root, name: "Test" }], broadcastChanged: () => {},
      runOwnerOperator: async ({ batch, message, singleApprovalId }) => {
        ownerRuns.push(singleApprovalId + ":" + batch.combinedText);
        await host.registry.sendText(message.address, "已回复原会话");
        return "完成";
      },
      projectDispatch: {
        startProjectThread: async () => {
          dispatched++;
          return { threadId: "thr_approved", title: "检查", status: "running" };
        },
        getThreadSnapshot: () => undefined,
      },
      createFeishuAdapter: cfg => (adapter = new FakeFeishuAdapter(cfg)),
      resolveTriageModelRoute: testJevRoute,
    });
    await host.initialize();
    host.saveProjectProfile({ projectPath: root, displayName: "Test", enabledForOperator: true });
    await host.saveFeishuChannel({
      config: { appId: "cli_test", processingMode: "active", groupScopeMode: "allowlist",
        allowedChatIds: ["oc_test_group_1"], groupRequireMention: false, directMessageMode: "all" }, appSecret: "test",
    });
    host.publishPolicy({ bundle: { ...DEFAULT_OPERATOR_POLICY_BUNDLE,
      flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0, nonOwnerRpmLimit: 60 } } });
    await host.toggleChannel({ channelId, enabled: true });
    host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner_001" });
    return host;
  };
  let host = await start();
  const ask = async (id: string, senderPlatformId: string, text: string, address?: ChannelAddress) => {
    await host.handleInboundMessage(makeInbound({ platformEventId: id, senderPlatformId, text, ...(address && { address }) }));
    const batch = host.store.findInboundEventByPlatformMessageId(channelId, "om_" + id)!.batchId!;
    for (let i = 0; i < 1000; i++) {
      const result = host.store.getMessageBatch(batch);
      if (result?.status === "failed") throw new Error(result.error);
      if (result?.status === "replied" || result?.status === "awaiting_owner") return;
      await Bun.sleep(10);
    }
    throw new Error("会话未完成");
  };
  try {
    const member = host.store.resolveOrCreatePrincipalForInbound(channelId, "feishu", "ou_li");
    host.store.updatePrincipal({ id: member.id, role: "colleague" });
    await ask("first", "ou_li", "帮我查一下");
    expect(receivedPath).toBe("/v1/chat/completions");
    expect(requests[0]!.tools.map((t) => t.function.name).sort()).toEqual(
      ["download_file", "read_image", "request_change","request_document_ingest", "request_investigation", "search_chat", "search_knowledge", "search_memory"]);
    await host.close();
    host = await start();
    await ask("next", "ou_li", "继续");
    expect(requests[1]!.messages.some((m) => m.role === "assistant")).toBe(true);
    await ask("other", "ou_wu", "你好");
    expect(requests[2]!.tools.some(t => t.function.name.startsWith("request_"))).toBe(false);
    expect(requests[2]!.messages.some((m) => m.role === "assistant")).toBe(false);
    invoke = { name: "search_chat", arguments: JSON.stringify({ query: "查一下" }) };
    await ask("lookup", "ou_li", "昨天说什么了");
    expect(JSON.stringify(requests.at(-1)!.messages.filter(m => m.role === "tool"))).toContain("帮我查一下");
    const sent = adapter.sentTexts.length;
    duringModel = async () => {
      await host.handleInboundMessage(makeInbound({ senderPlatformId: "ou_li", platformEventId: "extra", text: "补充现象" }));
    };
    await ask("question", "ou_li", "这是怎么回事");
    for(let i=0;i<1000&&adapter.sentTexts.length<sent+2;i++)await Bun.sleep(10);
    expect(adapter.sentTexts).toHaveLength(sent+2);
    expect(JSON.stringify(requests.at(-1)!.messages.at(-1))).toContain("补充现象");
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    (adapter as IMChannelAdapter).downloadInboundImage = async () => ({ bytes });
    await host.handleInboundMessage(makeInbound({ platformEventId: "photo", senderPlatformId: "ou_li",
      mentionedBot: false, text: "", attachments: [{ kind: "image", platformFileKey: "img" }] }));
    await ask("who", "ou_li", "发通知的哪位");
    // The image is now an actual earlier Agent turn, so resumed native
    // history (not only the last user message) carries the visual evidence.
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain(bytes.toString("base64"));
    invoke = { name: "request_investigation", arguments: JSON.stringify({ scope: "只读检查异常通知来源" }) };
    await ask("project", "ou_li", "请核对代码");
    const card = host.store.listRequestCards()[0]!;
    expect(card.mode).toBe("readonly");
    expect(card.rawMessage).toContain("只读检查异常通知来源");
    expect(card.status).toBe("pending_owner");
    expect(dispatched).toBe(0);
    expect(adapter.lastOptions?.mentions).toMatchObject([{ platformUserId: "ou_owner_001" }]);
    expect(adapter.sentTexts.at(-1)?.text).toContain("只读检查异常通知来源");
    expect(adapter.sentTexts.at(-1)?.text).toContain("仅限本次");
    expect(host.getSnapshot().requestCards).toHaveLength(0);
    const decision = { requestCardId: card.id, action: "approve_direct" as const, projectPathOverride: root };
    await expect(host.resolveRequestCard(decision)).rejects.toThrow("仅接受飞书");
    const approve = (id: string, senderPlatformId = "ou_owner_001") => host.handleInboundMessage(makeInbound({
      platformEventId: id, senderPlatformId, mentionedBot: false, text: "同意 " + card.id + " Test",
    }));
    await approve("fake", "ou_li");
    expect(dispatched).toBe(0);
    await Promise.all([approve("accept"), approve("repeat")]);
    const approved = host.store.getRequestCard(card.id)!;
    expect(dispatched).toBe(1);
    expect(host.store.getDispatchJob(approved.dispatchJobId!)?.originAddress.chatId).toBe("oc_test_group_1");
    expect(host.store.getPrincipal(member.id)?.allowedProjects).toEqual([]);
    await ask("status", "ou_li", "进展如何");
    expect(JSON.stringify(requests.at(-1)!.messages.at(-1))).toContain("approved_direct");
    confirmation = "OWNER_CONFIRM: 为核对账单，本次仅重发指定凭证";
    await ask("other_action", "ou_li", "请重发凭证");
    const one = host.store.listRequestCards()[0]!;
    const parent = host.store.imApproval(one.id)!.message_id!;
    const reply = (id: string, text: string, parentId: string) => host.handleInboundMessage(makeInbound({
      platformEventId: id, text, mentionedBot: false, rawMeta: { parentId },
    }));
    expect(adapter.sentTexts.at(-1)?.text).toContain("为核对账单");
    await reply("accept_one", "同意", parent);
    await reply("again", "同意", parent);
    expect(ownerRuns).toHaveLength(1);
    expect(ownerRuns[0]).toContain("本次仅重发指定凭证");
    await ask("another", "ou_li", "再发一次");
    const second = host.store.listRequestCards()[0]!;
    expect(second.status).toBe("pending_owner");
    await reply("deny", "拒绝", host.store.imApproval(second.id)!.message_id!);
    expect(host.store.getRequestCard(second.id)?.status).toBe("rejected");
    expect(ownerRuns).toHaveLength(1);
    const send = adapter.sendText.bind(adapter);
    adapter.sendText = async (address, text, options) => {
      if (options?.mentions?.length) throw new Error("模拟无法提及主人");
      return send(address, text, options);
    };
    await expect(ask("missing_owner", "ou_li", "重新申请")).rejects.toThrow("未能确认授权");
    expect(host.store.listRequestCards()[0]?.status).toBe("expired");
    expect(host.getSnapshot().requestCards).toHaveLength(0);
    expect(adapter.sentTexts.at(-1)?.text).not.toContain("桌面");
    adapter.sendText = send;
    const direct: string[] = [];
    (adapter as IMChannelAdapter).sendDirectToUser = async (id, payload) => {
      direct.push(id + " " + payload.text);
      return { messageId: "om_dm_notice" };
    };
    const dm = { ...makeInbound().address, chatType: "direct" as const, chatId: "oc_private" };
    await ask("private", "ou_li", "重发凭证", dm);
    expect(direct[0]).toContain("ou_owner_001");
    expect(direct[0]).toContain("本次仅重发指定凭证");
    const privateCard = host.store.listRequestCards()[0]!;
    await reply("wrong_chat", "同意", "om_dm_notice");
    expect(host.store.getRequestCard(privateCard.id)?.status).toBe("pending_owner");
    await host.handleInboundMessage(makeInbound({ platformEventId: "dm_ok", text: "同意 " + privateCard.id,
      address: { ...dm, chatId: "oc_owner" } }));
    expect(ownerRuns).toHaveLength(2);
    expect(ownerRuns[1]).toContain("oc_private");
    expect(host.getSnapshot().requestCards).toHaveLength(0);
    confirmation = "";
    const staleId = "RC-099";
    host.store.saveRequestCard({ ...card, id: staleId });
    host.store.setRequestDeadline(staleId, new Date(0).toISOString());
    await expect(host.resolveRequestCard({ ...decision, requestCardId: staleId })).rejects.toThrow("未执行");
    expect(host.store.getRequestCard(staleId)?.status).toBe("expired");
    expect(dispatched).toBe(1);
    duringModel = async () => {
      const principal = host.store.findPrincipalByIdentity(channelId, "ou_li")!;
      host.store.updatePrincipal({ id: principal.id, role: "trusted" });
    };
    await expect(ask("revoke", "ou_li", "权限变更")).rejects.toThrow("授权已失效");
    expect(adapter.sentTexts.at(-1)?.text).not.toContain("模型回复");
    const beforeDisable = adapter.sentTexts.length;
    duringModel = async () => { await host.toggleChannel({ channelId, enabled: false }); };
    await expect(ask("disable", "ou_li", "关闭通道")).rejects.toThrow();
    expect(adapter.sentTexts).toHaveLength(beforeDisable);
  } finally {
    await host.close();
    sdkBridge.close(); server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

test("同事会话支持通过 download_file 按需下载可见附件并拦截越权跨会话下载", async () => {
  const { runColleagueAgent } = await import("../src/main/operator-colleague-agent");
  const { OperatorStore } = await import("../src/main/operator-store");
  const { OperatorKnowledgeService } = await import("../src/main/operator-knowledge-service");
  const { OperatorMemoryService } = await import("../src/main/operator-memory-service");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const root = mkdtempSync(path.join(tmpdir(), "colleague-download-"));
  const store = new OperatorStore(":memory:");
  try {
    const channelId = DEFAULT_FEISHU_CHANNEL_ID;
    const knowledge = new OperatorKnowledgeService({
      dataDir: root,
      knowledgeDir: path.join(root, "knowledge"),
      store,
      fetchFeishuDocument: async () => { throw new Error("unused"); },
    });
    const memory = new OperatorMemoryService({ store });
    const created = store.resolveOrCreatePrincipalForInbound(channelId, "feishu", "ou_colleague");
    store.updatePrincipal({ id: created.id, role: "colleague" });
    const principal = store.getPrincipal(created.id)!;

    // Historical file in the same group (visible)
    const now = new Date().toISOString();
    store.recordInboundEvent(makeInbound({
      platformEventId: "ev_hist_file",
      platformMessageId: "om_hist_file",
      senderPlatformId: "ou_other_member",
      text: "历史附件",
      attachments: [{ kind: "file", platformFileKey: "file_hist_ok", fileName: "方案.docx" }],
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
    }), "accepted");
    // File in another group (MUST NOT be downloadable)
    store.recordInboundEvent(makeInbound({
      platformEventId: "ev_other_group",
      platformMessageId: "om_other_group",
      senderPlatformId: "ou_secret",
      address: {
        channelId, platform: "feishu", chatType: "group", chatId: "oc_secret_group", threadKey: "om_other_group",
      },
      text: "机密附件",
      attachments: [{ kind: "file", platformFileKey: "file_secret", fileName: "机密.pdf" }],
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
    }), "accepted");

    const message = makeInbound({
      platformEventId: "ev_curr",
      platformMessageId: "om_curr",
      senderPlatformId: "ou_colleague",
      text: "帮我下载这个和刚才群里的方案",
      attachments: [
        { kind: "file", platformMessageId: "om_curr", platformFileKey: "file_curr", fileName: "报表.xlsx" },
        { kind: "image", platformMessageId: "om_curr", platformFileKey: "img_bmp" },
      ],
      occurredAt: now,
    });
    const batch = {
      id: "batch_colleague_dl",
      channelId,
      chatId: message.address.chatId,
      chatType: message.address.chatType,
      threadKey: message.address.threadKey,
      principalId: principal.id,
      priority: 1 as const,
      combinedText: message.text,
      attachments: message.attachments,
      eventIds: [],
      status: "operating" as const,
      createdAt: now,
      updatedAt: now,
    };

    const downloads: Array<{ id: string; key: string; resourceType?: string; fileName?: string }> = [];
    let capturedPrompt = "";
    let downloadResults: unknown[] = [];
    let crossGroupError = "";
    const bmpBytes = Buffer.from([0x42, 0x4d, 0x00, 0x00, 0x00, 0x00]);

    const result = await runColleagueAgent({
      home: path.join(root, "colleague"),
      store,
      knowledge,
      memory,
      batch,
      message,
      principal,
      policy: DEFAULT_OPERATOR_POLICY_BUNDLE,
      enabled: () => true,
      signal: new AbortController().signal,
      download: async () => ({ bytes: bmpBytes, mimeType: "image/bmp" }),
      downloadFile: async (id, key, opts) => {
        downloads.push({
          id,
          key,
          ...(opts.resourceType ? { resourceType: opts.resourceType } : {}),
          ...(opts.fileName ? { fileName: opts.fileName } : {}),
        });
        mkdirSync(opts.saveToDir, { recursive: true });
        const target = path.join(opts.saveToDir, opts.fileName || `${key}.bin`);
        writeFileSync(target, "colleague-file-bytes");
        return { localPath: target, fileName: path.basename(target), mimeType: "application/octet-stream", byteLength: 20 };
      },
      session: {
        settings: { agent: "codex" } as never,
        binding: "test-binding",
        current: () => true,
        create: async (deps) => ({
          openThread: async () => "thread_1",
          cancel: async () => {},
          close: async () => {},
          send: async (prompt) => {
            capturedPrompt = String(prompt);
            // Current message file
            downloadResults.push(await deps.callTool("download_file", {
              messageId: "om_curr",
              fileKey: "file_curr",
              fileName: "报表.xlsx",
            }));
            // Visible historical file in the same group
            downloadResults.push(await deps.callTool("download_file", {
              messageId: "om_hist_file",
              fileKey: "file_hist_ok",
            }));
            // Unauthorized cross-group file MUST fail
            try {
              await deps.callTool("download_file", {
                messageId: "om_other_group",
                fileKey: "file_secret",
              });
            } catch (err) {
              crossGroupError = err instanceof Error ? err.message : String(err);
            }
            deps.onText("msg_1", "已按需下载报表和方案，机密文件超出范围未下载。", true);
          },
        }),
      },
    });

    expect(result.reply).toContain("已按需下载");
    const parsedPrompt = JSON.parse(capturedPrompt) as {
      current: { attachments: Array<{ platformMessageId: string; platformFileKey?: string; fileName?: string }>; nonVisionImages?: Array<{ platformFileKey: string }> };
    };
    expect(parsedPrompt.current.attachments).toContainEqual({
      kind: "file",
      platformMessageId: "om_curr",
      platformFileKey: "file_curr",
      fileName: "报表.xlsx",
    });
    expect(parsedPrompt.current.nonVisionImages?.[0]?.platformFileKey).toBe("img_bmp");
    expect(downloads).toEqual([
      { id: "om_curr", key: "file_curr", resourceType: "file", fileName: "报表.xlsx" },
      { id: "om_hist_file", key: "file_hist_ok", resourceType: "file", fileName: "方案.docx" },
    ]);
    expect(downloadResults).toHaveLength(2);
    expect(crossGroupError).toContain("超出本会话可见范围");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("pure @ business result uses actual original-source Outbox receipt and blocks recalled source",async()=>{
  let adapter!:FakeFeishuAdapter;
  const host=new OperatorHost({
    dataDir:"/tmp",dbPath:":memory:",secretCodec:createTestSecretCodec(),desktopProjects:()=>[],broadcastChanged:()=>{},
    createFeishuAdapter:cfg=>(adapter=new FakeFeishuAdapter(cfg)),resolveTriageModelRoute:testJevRoute,
    runOwnerOperator:async()=>"",
    triageFetcher:(async()=>{throw Error("unexpected external classifier");}) as typeof fetch,
  });
  try{
    await host.initialize();
    const channelId=DEFAULT_FEISHU_CHANNEL_ID,chatId="oc_test_group_1",senderPlatformId="ou_owner_001";
    await host.saveFeishuChannel({config:{appId:"cli_pure_wake_result",processingMode:"active",groupScopeMode:"allowlist",
      allowedChatIds:[chatId],groupRequireMention:false,directMessageMode:"owner_only"},appSecret:"fixture"});
    host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,triageModel:{providerId:"prov_jev",modelId:"jev-latest",candidateModelId:"cand_jev"}},requireTriageModel:true});
    await host.toggleChannel({channelId,enabled:true});
    host.bindOwnerIdentity({channelId,platformUserId:senderPlatformId});
    const principal=host.store.findPrincipalByIdentity(channelId,senderPlatformId)!;
    const message=(id:string,text:string,mentionedBot:boolean):NormalizedInboundMessage=>makeInbound({
      platformEventId:"evt-"+id,platformMessageId:id,text,mentionedBot,senderType:"user",
      rawMeta:{senderType:"user",messageType:"text",inThread:false},
      address:{platform:"feishu",channelId,chatId,chatType:"group",threadKey:id,replyToMessageId:id},
    });
    const original=message("om_business","图片弹窗加重试",false);
    const auth=host.topicAuthority(original,principal);
    const stage=(m:NormalizedInboundMessage)=>host.store.stageInbound(m,{platform:"feishu",channelId,targetId:"work_default",
      sourceId:m.platformMessageId,scopeId:auth.scopeId,principalId:principal.id,authorityVersion:auth.authorityVersion});
    const prior=stage(original);host.store.inbox.classifySource(prior.record.id,"ambient_pending");
    const claim=host.store.inbox.claim(prior.key)!;host.store.inbox.settle(prior.key,claim.attemptId!,{state:"consumed"});
    await Bun.sleep(5);
    const wake=stage(message("om_wake","",true));
    const meta={platform:"feishu",channelId,chatId,chatType:"group" as const,senderPlatformId,
      senderIsOwner:true,mentionedBot:true,platformMessageId:wake.record.platformMessageId,
      requireFeishuReply:true,mentionCandidateIds:[original.platformMessageId]};
    const proof=host.resolveFeishuWakeBusinessReply(meta,auth,original.platformMessageId)!;
    expect(proof).toMatchObject({messageId:original.platformMessageId,inboxKey:prior.key,sourceRef:prior.record.id,contentVersion:1});
    const resultMeta={...meta,topicResultReply:true as const,topicResultReplyId:"result-first",businessReplyTarget:proof};
    const args={channelId,chatId,chatType:"group",replyToMessageId:original.platformMessageId,replyInThread:false,text:"已修复，测试通过。"};
    const reply=await host.executeMoriImTool("mori_im_send_message",args,resultMeta,auth);
    expect(reply).toMatchObject({sent:true,messageId:"om_reply_1",replyToMessageId:original.platformMessageId});
    expect(adapter.sentTexts).toHaveLength(1);
    const durable=host.store.listOutboxByStatus(["sent"]).find(r=>r.messageId==="om_reply_1");
    expect(durable?.payload).toMatchObject({sourceKey:original.platformMessageId,originalReplyRef:prior.key,originalReplyVersion:1,resultIntentKey:"result-first"});
    // Same logical result reuses its receipt, not another send, even with a new tool call.
    expect(await host.executeMoriImTool("mori_im_send_message",args,resultMeta,auth)).toMatchObject({messageId:"om_reply_1"});
    await expect(host.executeMoriImTool("mori_im_send_message",{...args,text:"另一个摘要"},resultMeta,auth)).rejects.toThrow("不重复发送");
    expect(adapter.sentTexts).toHaveLength(1);
    // An independent execution may legitimately have identical summary content.
    expect(await host.executeMoriImTool("mori_im_send_message",args,{...resultMeta,topicResultReplyId:"result-second"},auth)).toMatchObject({messageId:"om_reply_2"});
    expect(adapter.sentTexts).toHaveLength(2);
    expect(host.store.inbox.recall({platform:"feishu",channelId,targetId:"work_default",sourceId:original.platformMessageId},chatId,[auth.scopeId])).toBe(1);
    await expect(host.executeMoriImTool("mori_im_send_message",{...args,text:"禁止重发"},resultMeta,auth)).rejects.toThrow("撤回");
    expect(adapter.sentTexts).toHaveLength(2);
  }finally{await host.close();}
});


test("pure @ wake after B reuses the other Main turn's actual Outbox receipt; independent follow-ups remain independent",async()=>{
  let adapter!:FakeFeishuAdapter;
  const host=new OperatorHost({dataDir:"/tmp",dbPath:":memory:",secretCodec:createTestSecretCodec(),desktopProjects:()=>[],broadcastChanged:()=>{},
    createFeishuAdapter:cfg=>(adapter=new FakeFeishuAdapter(cfg)),resolveTriageModelRoute:testJevRoute,runOwnerOperator:async()=>""});
  try{
    await host.initialize();
    const channelId=DEFAULT_FEISHU_CHANNEL_ID,chatId="oc_test_group_1",senderPlatformId="ou_owner_001";
    await host.saveFeishuChannel({config:{appId:"cli_wake_ack",processingMode:"active",groupScopeMode:"allowlist",allowedChatIds:[chatId],groupRequireMention:false,directMessageMode:"owner_only"},appSecret:"fixture"});
    host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,triageModel:{providerId:"prov_jev",modelId:"jev-latest",candidateModelId:"cand_jev"}},requireTriageModel:true});
    await host.toggleChannel({channelId,enabled:true});host.bindOwnerIdentity({channelId,platformUserId:senderPlatformId});
    const principal=host.store.findPrincipalByIdentity(channelId,senderPlatformId)!;
    const stage=(id:string,text:string,mentionedBot:boolean)=>{
      const m=makeInbound({platformEventId:"evt-"+id,platformMessageId:id,text,mentionedBot,senderType:"user",rawMeta:{senderType:"user",messageType:"text",inThread:false},
        address:{platform:"feishu",channelId,chatId,chatType:"group",threadKey:id,replyToMessageId:id}});
      const authority=host.topicAuthority(m,principal);
      const input=host.store.stageInbound(m,{platform:"feishu",channelId,targetId:"work_default",sourceId:id,scopeId:authority.scopeId,principalId:principal.id,authorityVersion:authority.authorityVersion});
      return {input,authority};
    };
    const args=(id:string,text:string)=>({channelId,chatId,chatType:"group",replyToMessageId:id,replyInThread:false,text});
    const meta=(id:string,mentionedBot:boolean,ids?:string[])=>({platform:"feishu",channelId,chatId,chatType:"group" as const,senderPlatformId,
      senderIsOwner:true,mentionedBot,platformMessageId:id,requireFeishuReply:true,...(ids?{mentionCandidateIds:ids}:{})});
    const b=stage("om_B","B",false),auth=b.authority;
    host.store.inbox.classifySource(b.input.record.id,"ambient_pending");
    const claimed=host.store.inbox.claim(b.input.key)!;host.store.inbox.settle(b.input.key,claimed.attemptId!,{state:"consumed"});
    await Bun.sleep(5);stage("om_ping","",true);
    // Other original Main turn really sends after the pure @ has arrived.
    await Bun.sleep(5);
    const first=await host.executeMoriImTool("mori_im_send_message",args("om_B","收到，按方案 B 开始处理。"),meta("om_B",false),auth);
    expect(first).toMatchObject({sent:true,messageId:"om_reply_1"});
    const wakeMeta=meta("om_ping",true,["om_B"]);
    const ack=await host.executeMoriImTool("mori_im_acknowledge_messages",{messageIds:["om_B"]},wakeMeta,auth) as {results:unknown[];wakeReplyCoverage:unknown};
    expect(ack.results).toEqual([{messageId:"om_B",status:"already_replied"}]);
    const proof=host.resolveFeishuWakeBusinessReply(wakeMeta,auth,"om_B")!;
    const tracker=FeishuReplyDelivery.forMessage(wakeMeta)!;
    expect(tracker.bindWakeBusinessReply(proof,ack.wakeReplyCoverage)).toBe(true);
    expect(tracker.isDelivered).toBe(true);
    // A real earlier reply covers the empty wake: no synthetic second send.
    await tracker.finish(async()=>{throw Error("must not compensate");});
    expect(adapter.sentTexts).toHaveLength(1);
    // Already-replied is a fact, not a per-source business veto. Main can
    // decide a new dispatch or a distinct, authorized progress response.
    expect(()=>tracker.checkTool("mori_start_task")).not.toThrow();
    expect(()=>tracker.checkTool("mori_start_subtask")).not.toThrow();
    const extra=args("om_ping","新增进展：已确认队列拆分方案可行。");
    const invoke=(input:Record<string,unknown>)=>host.executeMoriImTool("mori_im_send_message",input,{...wakeMeta,businessReplyTarget:proof},auth);
    expect(await tracker.call("mori_im_send_message",extra,invoke)).toMatchObject({sent:true,messageId:"om_reply_2"});
    expect(await tracker.call("mori_im_send_message",extra,invoke)).toMatchObject({sent:true,messageId:"om_reply_2"});
    expect(adapter.sentTexts).toHaveLength(2);
    // The earlier actual reply predates a later genuine nudge, and text in a
    // new @ is independent: neither is collapsed into B.
    await Bun.sleep(5);stage("om_later","",true);stage("om_new","顺便查一下其他项目",true);
    const laterMeta=meta("om_later",true,["om_B"]);
    expect(host.resolveFeishuWakeBusinessReply(meta("om_new",true,["om_B"]),auth,"om_B")).toBeUndefined();
    await host.executeMoriImTool("mori_im_send_message",args("om_later","当前正在执行。"),laterMeta,auth);
    await host.executeMoriImTool("mori_im_send_message",args("om_new","收到另一项独立请求。"),meta("om_new",true),auth);
    expect(adapter.sentTexts.map(x=>x.address.replyToMessageId)).toEqual(["om_B","om_B","om_later","om_new"]);
    // Exact outbox unknown is not a fake successful delivery and must not be reissued.
    const uncertain=stage("om_uncertain","未确认的原业务",false);await Bun.sleep(5);stage("om_unknown_ping","",true);
    const unknownMeta=meta("om_unknown_ping",true,["om_uncertain"]),unknownProof=host.resolveFeishuWakeBusinessReply(unknownMeta,auth,"om_uncertain")!;
    const send=adapter.sendText.bind(adapter);let uncertainAttempts=0;
    adapter.sendText=async()=>{uncertainAttempts++;throw Error("synthetic transport uncertainty");};
    const unknownInvoke=(input:Record<string,unknown>)=>host.executeMoriImTool("mori_im_send_message",input,{...unknownMeta,businessReplyTarget:unknownProof},auth);
    await expect(unknownInvoke(args("om_uncertain","发送状态未知"))).rejects.toThrow("尚无平台送达回执");
    const originalIntent=host.store.wakeBusinessOutbox(channelId,chatId,"om_uncertain")[0]!;
    expect(originalIntent.status).toBe("pending"); // Feishu stable-UUID retry window
    // Simulate that this exact persisted intent exhausted its safe retry window.
    host.store.updateOutboxStatus(originalIntent.id,"unknown",{lastError:"synthetic transport uncertainty"});
    adapter.sendText=send;
    const pendingAck=await host.executeMoriImTool("mori_im_acknowledge_messages",{messageIds:["om_uncertain"]},unknownMeta,auth) as {results:unknown[];wakeReplyCoverage:unknown};
    expect(pendingAck.results).toEqual([{messageId:"om_uncertain",status:"reply_pending"}]);
    const deferred=FeishuReplyDelivery.forMessage(unknownMeta)!;
    deferred.bindWakeBusinessReply(unknownProof,pendingAck.wakeReplyCoverage);
    expect(deferred.isDelivered).toBe(false);
    expect(deferred.hasUncertainAttempt).toBe(true);
    expect(()=>deferred.checkTool("mori_start_task")).not.toThrow();
    await deferred.finish(async()=>{throw Error("must not send again");});
    await expect(deferred.call("mori_im_send_message",args("om_unknown_ping","发送状态未知"),unknownInvoke)).rejects.toThrow("待核对");
    expect(uncertainAttempts).toBe(1);
    // New text/action is distinct from replay of the uncertain original.
    expect(await deferred.call("mori_im_send_message",args("om_unknown_ping","独立核对完成，新结果已确认。"),unknownInvoke)).toMatchObject({sent:true});
    expect(adapter.sentTexts).toHaveLength(5);
    expect(host.store.inbox.recall({platform:"feishu",channelId,targetId:"work_default",sourceId:"om_B"},chatId,[auth.scopeId])).toBe(1);
    await expect(host.executeMoriImTool("mori_im_acknowledge_messages",{messageIds:["om_B"]},wakeMeta,auth)).rejects.toThrow("撤回");
    expect(adapter.sentTexts).toHaveLength(5);
  }finally{await host.close();}
});

test("ordinary accepted Task result retains actual original source and independent Outbox intents after progress or move",async()=>{
  let adapter!:FakeFeishuAdapter;
  const host=new OperatorHost({
    dataDir:"/tmp",dbPath:":memory:",secretCodec:createTestSecretCodec(),desktopProjects:()=>[],broadcastChanged:()=>{},
    createFeishuAdapter:cfg=>(adapter=new FakeFeishuAdapter(cfg)),resolveTriageModelRoute:testJevRoute,
    runOwnerOperator:async()=>"",
    triageFetcher:(async()=>{throw Error("unexpected external classifier");}) as typeof fetch,
  });
  try{
    await host.initialize();
    const channelId=DEFAULT_FEISHU_CHANNEL_ID,chatId="oc_test_group_1",senderPlatformId="ou_owner_001";
    await host.saveFeishuChannel({config:{appId:"cli_ordinary_task_result",processingMode:"active",groupScopeMode:"allowlist",
      allowedChatIds:[chatId],groupRequireMention:false,directMessageMode:"owner_only"},appSecret:"fixture"});
    host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,triageModel:{providerId:"prov_jev",modelId:"jev-latest",candidateModelId:"cand_jev"}},requireTriageModel:true});
    await host.toggleChannel({channelId,enabled:true});
    host.bindOwnerIdentity({channelId,platformUserId:senderPlatformId});
    const principal=host.store.findPrincipalByIdentity(channelId,senderPlatformId)!;
    const stage=(id:string,text:string)=>{
      const inbound=makeInbound({platformEventId:"evt-"+id,platformMessageId:id,text,mentionedBot:false,senderType:"user",
        rawMeta:{senderType:"user",messageType:"text",inThread:false},
        address:{platform:"feishu",channelId,chatId,chatType:"group",threadKey:id,replyToMessageId:id}});
      const auth=host.topicAuthority(inbound,principal);
      const event=host.store.stageInbound(inbound,{platform:"feishu",channelId,targetId:"work_default",sourceId:id,
        scopeId:auth.scopeId,principalId:principal.id,authorityVersion:auth.authorityVersion});
      const claim=host.store.inbox.claim(event.key)!;
      host.store.inbox.settle(event.key,claim.attemptId!,{state:"consumed"});
      const topic=host.store.topics.createTopic({scopeId:auth.scopeId,title:"Original "+id,auth});
      const item=host.store.createTopicWorkItem({topicId:topic.id,title:"Task",objective:"Actual delivery",sourceKey:event.key,actionKey:"item",auth});
      const subscription=host.store.topics.subscribeReply({topicId:topic.id,itemId:item.id,requestRef:event.key,
        address:{platform:"feishu",channelId,chatId,threadKey:"main",replyToMessageId:id},auth});
      const meta={platform:"feishu",channelId,chatId,chatType:"group" as const,senderPlatformId,
        senderIsOwner:true,mentionedBot:false,platformMessageId:id,requireFeishuReply:false,ambientReview:true as const};
      return {auth,event,topic,item,subscription,meta};
    };
    const first=stage("om_original_task","处理这项开发任务"),{auth,event,meta,subscription,item,topic}=first;
    const proof=host.resolveFeishuTaskResultSource(meta,auth,subscription.id)!;
    expect(proof).toMatchObject({noReply:false,source:{messageId:meta.platformMessageId,sourceRef:event.record.id,inboxKey:event.key,contentVersion:1}});
    expect(host.resolveFeishuTaskResultSource({...meta,chatId:"wrong-chat"},auth,subscription.id)).toBeUndefined();
    const addr={channelId,chatId,chatType:"group",replyToMessageId:meta.platformMessageId,replyInThread:false};
    // Original start/progress was already really sent; that fact is not a
    // prohibition on the later independent finished Task result.
    await host.executeMoriImTool("mori_im_send_message",{...addr,text:"已开始处理",progressOnly:true},meta,auth);
    const moved=host.store.topics.createTopic({scopeId:auth.scopeId,title:"Moved topic",auth});
    host.store.topics.moveWorkItem({itemId:item.id,topicId:topic.id,toTopicId:moved.id,expectedSpecRevision:item.specRevision,expectedRevision:item.revision,
      sourceKey:"user-move",actionKey:"move",auth});
    expect(host.store.topics.getCurrentWorkItem(item.id,auth)?.topicId).toBe(moved.id);
    expect(host.resolveFeishuTaskResultSource(meta,auth,subscription.id)).toEqual(proof);
    const resultMeta={...meta,requireFeishuReply:true,topicResultReply:true as const,topicResultReplyId:"task-result-1",
      topicResultSubscriptionId:subscription.id,topicResultSource:proof.source};
    const report={...addr,text:"已完成实际任务并核对结果。"};
    expect(await host.executeMoriImTool("mori_im_send_message",report,resultMeta,auth)).toMatchObject({sent:true,messageId:"om_reply_2",replyToMessageId:meta.platformMessageId});
    expect((await host.executeMoriImTool("mori_im_send_message",report,resultMeta,auth) as {messageId:string}).messageId).toBe("om_reply_2");
    await expect(host.executeMoriImTool("mori_im_send_message",{...report,text:"重复改写同一个最终结果"},resultMeta,auth)).rejects.toThrow("不重复发送");
    expect(adapter.sentTexts).toHaveLength(2);
    const receipt=host.store.listOutboxByStatus(["sent"]).find(r=>r.messageId==="om_reply_2");
    expect(receipt?.payload).toMatchObject({sourceKey:meta.platformMessageId,originalReplyRef:event.key,originalReplyVersion:1,resultIntentKey:"task-result-1"});
    // This is a new genuine task result, not a retry of the earlier result,
    // and an independently addressed progress update remains legitimate.
    await host.executeMoriImTool("mori_im_send_message",{...addr,text:"独立进度已核对",progressOnly:true},resultMeta,auth);
    expect(await host.executeMoriImTool("mori_im_send_message",report,{...resultMeta,topicResultReplyId:"task-result-2"},auth)).toMatchObject({messageId:"om_reply_4"});
    expect(adapter.sentTexts).toHaveLength(4);
    const silent=stage("om_silent_task","处理这项任务，不需要回复。");
    expect(host.resolveFeishuTaskResultSource(silent.meta,silent.auth,silent.subscription.id)?.noReply).toBeTrue();
    // Positive source version and recall checks stay intact at the actual
    // send boundary, not merely in the Main's first read of the source.
    expect(host.store.inbox.recall({platform:"feishu",channelId,targetId:"work_default",sourceId:meta.platformMessageId},chatId,[auth.scopeId])).toBe(1);
    expect(host.resolveFeishuTaskResultSource(meta,auth,subscription.id)).toBeUndefined();
    await expect(host.executeMoriImTool("mori_im_send_message",report,{...resultMeta,topicResultReplyId:"task-result-after-recall"},auth)).rejects.toThrow("未发送");
    expect(adapter.sentTexts).toHaveLength(4);
  }finally{await host.close();}
},20000);


test("Agent chooses exact authorized project and document intent; a sole candidate or URL never auto-selects",async()=>{
  const {createHash}=await import("node:crypto");
  const channelId=DEFAULT_FEISHU_CHANNEL_ID,project="/work/authorized-project";
  let adapter!:FakeFeishuAdapter;
  const cards:Array<{title?:string;body?:string}>=[];
  const projectRef=createHash("sha256").update(project).digest("hex");
  const url="https://fixture.feishu.cn/docx/MockDocumentABC123";
  const host=new OperatorHost({dataDir:"/tmp",dbPath:":memory:",secretCodec:createTestSecretCodec(),desktopProjects:()=>[{path:project,name:"Authorized Project"}],
    imOnlyApprovals:true,
    createFeishuAdapter:cfg=>(adapter=new FakeFeishuAdapter(cfg)),
    runOwnerOperator:async()=>"",
    runExternalReception:async({batch,discretionary})=>{
      switch(batch.combinedText){
        case "同事无关闲聊":expect(discretionary).toBeTrue();return {quiet:true};
        case "uncertain project":return {projectRequest:{mode:"readonly",scope:"核查实际来源"}};
        case "explicit project":return {projectRequest:{mode:"readonly",scope:"核查已确认项目",projectRef}};
        case "forged project":return {projectRequest:{mode:"readonly",scope:"测试越权",projectRef:"nonexistent"}};
        case "请收录 "+url:return {documentRequest:{url}};
        case "无真实链接":return {documentRequest:{url}};
        default:return {reply:"已看到资料。"};
      }
    },
  });
  try{
    await host.initialize();
    await host.saveFeishuChannel({config:{appId:"cli_semantic",processingMode:"active",groupScopeMode:"allowlist",allowedChatIds:["oc_test_group_1"],groupRequireMention:false},appSecret:"fixture"});
    host.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,flowControl:{...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,debounceWindowMs:0,nonOwnerRpmLimit:60}}});
    await host.toggleChannel({channelId,enabled:true});
    host.bindOwnerIdentity({channelId,platformUserId:"ou_owner_001"});
    host.saveProjectProfile({projectPath:project,displayName:"Authorized Project",boundChatIds:["oc_test_group_1"],enabledForOperator:true});
    const principal=host.store.resolveOrCreatePrincipalForInbound(channelId,"feishu","ou_li");
    host.store.updatePrincipal({id:principal.id,role:"colleague",allowedProjects:[project]});
    (adapter as IMChannelAdapter).sendDirectToUser=async(_id,payload)=>{
      cards.push({title:payload.card?.title,body:payload.card?.markdownBody??payload.text});return {messageId:"doc-approval-"+cards.length};
    };
    const receive=async(id:string,text:string,mentionedBot=true)=>{
      await host.handleInboundMessage(makeInbound({platformEventId:id,text,senderPlatformId:"ou_li",mentionedBot}));
      for(let i=0;i<200;i++){
        const event=host.store.findInboundEventByPlatformMessageId(channelId,"om_"+id);
        const batch=event?.batchId&&host.store.getMessageBatch(event.batchId);
        if(batch&&["ignored","replied","awaiting_owner","failed"].includes(batch.status))return batch;
        await Bun.sleep(5);
      }
      throw Error("synthetic reception not settled");
    };
    const initialReplies=adapter.sentTexts.length;
    const quiet=await receive("external_quiet","同事无关闲聊",false);
    expect(quiet.status).toBe("ignored");
    expect(adapter.sentTexts).toHaveLength(initialReplies);
    expect(host.store.listTraceSteps(quiet.id).some(s=>s.stage==="gate2_operator"&&s.detail.agentQuiet===true)).toBeTrue();
    expect((await receive("single","uncertain project")).status).toBe("awaiting_owner");
    expect(host.store.listRequestCards().find(c=>c.rawMessage.includes("核查实际来源"))?.projectPath).toBe("");
    expect((await receive("selected","explicit project")).status).toBe("awaiting_owner");
    expect(host.store.listRequestCards().find(c=>c.rawMessage.includes("核查已确认项目"))?.projectPath).toBe(project);
    const before=host.store.listRequestCards().length;
    expect((await receive("forged","forged project")).status).toBe("failed");
    expect(host.store.listRequestCards()).toHaveLength(before);
    const beforeDocs=cards.length;
    expect((await receive("shared","这个链接供参考 "+url)).status).toBe("replied");
    expect(cards).toHaveLength(beforeDocs);
    expect((await receive("doc","请收录 "+url)).status).toBe("awaiting_owner");
    expect(cards).toHaveLength(beforeDocs+1);
    expect(cards.at(-1)?.title).toContain("收录确认");
    expect((await receive("doc_forged","无真实链接")).status).toBe("failed");
    expect(cards).toHaveLength(beforeDocs+1);
  }finally{await host.close();}
});
