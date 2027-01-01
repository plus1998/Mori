import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ConversationStore } from "../src/main/conversation-store";
import { MoriAssistantInbox } from "../src/main/mori-assistant-inbox";
import { MoriAssistantService } from "../src/main/mori-assistant-service";
import { SchedulingStore } from "../src/main/scheduling-store";
import { OperatorHost } from "../src/main/operator-host";
import { OperatorStore } from "../src/main/operator-store";
import { SessionMessageBus } from "../src/main/session-message-bus";
import { SessionMessageStore } from "../src/main/session-message-store";
import { classifyJevTopic, JEV_TOPIC_MATCH_MIN_CONFIDENCE } from "../src/main/mori-jev-classifier";
import type { IMChannelAdapter, NormalizedInboundMessage } from "../src/shared/im-channel";
import { OWNER_PRINCIPAL_ID } from "../src/shared/im-operator";

function makeFakeFeishuAdapter(cfg: { channelId: string }): IMChannelAdapter {
  let state: "stopped" | "connected" = "stopped";
  return {
    id: cfg.channelId,
    channelId: cfg.channelId,
    platform: "feishu",
    setEventHandlers: () => {},
    getStatus: () => ({
      channelId: cfg.channelId,
      platform: "feishu",
      state,
      reconnectAttempts: 0,
    }),
    start: async () => {
      state = "connected";
    },
    stop: async () => {
      state = "stopped";
    },
    sendText: async () => ({ messageId: `om_out_${Math.random().toString(36).slice(2, 8)}` }),
    sendCard: async () => ({ messageId: `om_card_${Math.random().toString(36).slice(2, 8)}` }),
    patchCard: async () => {},
    sendImage: async () => ({ messageId: `om_img_${Math.random().toString(36).slice(2, 8)}` }),
    sendFile: async () => ({ messageId: `om_file_${Math.random().toString(36).slice(2, 8)}` }),
    sendDirectToUser: async () => ({ messageId: `om_dm_${Math.random().toString(36).slice(2, 8)}` }),
    addReaction: async () => {},
    listChats: async () => [],
    downloadInboundImage: async () => ({ bytes: new Uint8Array(), mimeType: "image/png" }),
    downloadInboundFile: async () => ({ bytes: new Uint8Array(), fileName: "f.bin" }),
    testConnection: async () => ({ ok: true }),
  } as unknown as IMChannelAdapter;
}
import { createDefaultWorkAssistantSettings, type MoriAssistantSettings } from "../src/shared/mori-assistant";
import type { TriageModelRoute } from "../src/main/operator-triage-model-route";

const noopSecretCodec = {
  isAvailable: () => true,
  encrypt: (v: string) => v,
  decrypt: (v: string) => v,
};

function jevRoute(): TriageModelRoute {
  return {
    kind: "system_one",
    modelId: "jev-latest",
    provider: {
      id: "prov_jev",
      name: "Jev",
      baseUrl: "https://jev.example.test/v1",
      requestPath: "/messages",
      apiKey: "test-key",
    },
  };
}

function makeFeishuMessage(overrides: Partial<NormalizedInboundMessage> = {}): NormalizedInboundMessage {
  const id = overrides.platformMessageId ?? `om_${Math.random().toString(36).slice(2, 10)}`;
  const chatId = overrides.address?.chatId ?? "oc_work_group";
  return {
    channelId: "feishu:default",
    platform: "feishu",
    platformEventId: `evt_${id}`,
    platformMessageId: id,
    address: {
      channelId: "feishu:default",
      platform: "feishu",
      chatType: "group",
      chatId,
      threadKey: chatId,
      ...(overrides.address ?? {}),
    },
    senderPlatformId: overrides.senderPlatformId ?? "ou_owner",
    senderDisplayName: overrides.senderDisplayName ?? "主人",
    senderType: "user",
    mentionedBot: overrides.mentionedBot ?? true,
    text: overrides.text ?? "测试消息",
    attachments: overrides.attachments ?? [],
    rawMeta: overrides.rawMeta ?? {},
    occurredAt: overrides.occurredAt ?? new Date().toISOString(),
  };
}

function systemOneChoiceResponse(choice: string, confidence: number, allChoices: string[]): Response {
  const others = allChoices.filter((c) => c !== choice);
  const rest = others.length ? (1 - confidence) / others.length : 0;
  const probabilities: Record<string, number> = {};
  for (const c of allChoices) {
    probabilities[c] = c === choice ? confidence : rest;
  }
  return Response.json({
    answers: {
      topic: {
        type: "choice",
        choice,
        confidence,
        probabilities,
      },
    },
  });
}

describe("Jev 话题推断与未配置降级", () => {
  test("未配置 Jev 时返回 not_configured，不假猜也不发起请求", async () => {
    let called = false;
    const result = await classifyJevTopic({
      text: "能不能把广告停了",
      candidates: [
        {
          topicId: "topic_adq",
          title: "ADQ 广告持续推送排查",
          summary: "排查 adq-marketing 定时推送",
          updatedAt: new Date().toISOString(),
          items: [{ title: "查广告详情", businessState: "accepted" }],
        },
      ],
      fetcher: (async () => {
        called = true;
        return new Response("unexpected", { status: 500 });
      }) as typeof fetch,
    });
    expect(called).toBe(false);
    expect(result).toEqual({
      status: "unavailable",
      cause: "not_configured",
      reason: "未配置 SystemOne 轻分类",
    });
  });

  test("配置 Jev 时将候选话题映射为安全枚举键 t_i 并还原真实 topicId，支持 new_topic / no_topic", async () => {
    let capturedBody: Record<string, unknown> | undefined;
    const result = await classifyJevTopic({
      route: jevRoute(),
      text: "能不能把广告停了",
      context: "主人：这个广告怎么一直在推送\n助理：查到是 SZ0416C1-单品 广告组",
      candidates: [
        {
          topicId: "topic_adq_001",
          title: "ADQ 广告持续推送排查",
          summary: "排查 adq-marketing 定时推送 SZ0416C1",
          updatedAt: "2027-01-01T07:47:00.000Z",
          items: [{ title: "查广告详情", businessState: "accepted", executionSummary: "succeeded" }],
        },
        {
          topicId: "topic_checkin_002",
          title: "活动系统三倍签到核账",
          summary: "核查 #11187474",
          updatedAt: "2027-01-01T07:40:00.000Z",
          items: [{ title: "核账", businessState: "open", executionSummary: "running" }],
        },
      ],
      fetcher: (async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return systemOneChoiceResponse("t_0", 0.93, ["t_0", "t_1", "new_topic", "no_topic"]);
      }) as typeof fetch,
    });
    expect(result).toEqual({
      status: "classified",
      decision: "existing",
      topicId: "topic_adq_001",
      confidence: 0.93,
    });
    const questions = capturedBody?.questions as { topic?: { criteria?: Record<string, string> } } | undefined;
    expect(Object.keys(questions?.topic?.criteria ?? {})).toEqual(["t_0", "t_1", "new_topic", "no_topic"]);

    const noTopic = await classifyJevTopic({
      route: jevRoute(),
      text: "好的收到",
      candidates: [
        {
          topicId: "topic_adq_001",
          title: "ADQ 广告持续推送排查",
          summary: "排查 adq-marketing",
          updatedAt: "2027-01-01T07:47:00.000Z",
          items: [],
        },
      ],
      fetcher: (async () => systemOneChoiceResponse("no_topic", 0.91, ["t_0", "new_topic", "no_topic"])) as typeof fetch,
    });
    expect(noTopic).toEqual({
      status: "classified",
      decision: "no_topic",
      confidence: 0.91,
    });
  });

  test("OperatorHost.classifyInboundTopic 严格隔离授权范围，仅向 Jev 暴露同群同人可读 open 话题并记录 trace", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-jev-topic-host-"));
    const capturedCandidates: Array<Array<{ title: string }>> = [];
    const host = new OperatorHost({
      assistantId: "work_default",
      assistantKind: "work",
      dataDir: tmp,
      dbPath: path.join(tmp, "store.sqlite"),
      knowledgeDir: path.join(tmp, "knowledge"),
      secretCodec: noopSecretCodec,
      createFeishuAdapter: (cfg) => makeFakeFeishuAdapter(cfg),
      resolveTriageModelRoute: () => jevRoute(),
      triageFetcher: (async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          state?: { candidates?: Array<{ title: string }> };
          questions?: { topic?: { criteria?: Record<string, string> } };
        };
        capturedCandidates.push(body.state?.candidates ?? []);
        const keys = Object.keys(body.questions?.topic?.criteria ?? {});
        return systemOneChoiceResponse("t_0", 0.92, keys);
      }) as typeof fetch,
      runOwnerOperator: async () => "ok",
    });
    try {
      await host.initialize();
      const channelId = host.defaultFeishuChannelId;
      await host.saveFeishuChannel({
        config: {
          appId: "cli_test",
          processingMode: "active",
          groupScopeMode: "all",
          allowedChatIds: [],
          groupRequireMention: false,
          directMessageMode: "owner_only",
          replyMode: "reply",
          maxReplyChars: 3500,
        },
        appSecret: "sec_test",
      });
      await host.toggleChannel({ channelId, enabled: true });
      await host.setActivation({ activated: true });
      host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner" });
      const owner = host.store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      const colleague = host.store.resolveOrCreatePrincipalForInbound(channelId, "feishu", "ou_colleague", {
        chatId: "oc_group_a",
      });
      const policy = host.store.getPublishedPolicy().bundle;
      host.publishPolicy({
        bundle: {
          ...policy,
          triageModel: { providerId: "prov_jev", modelId: "jev-latest", candidateModelId: "cand_jev" },
        },
        requireTriageModel: true,
      });

      const msgA = makeFeishuMessage({ channelId, address: { channelId, platform: "feishu", chatType: "group", chatId: "oc_group_a", threadKey: "oc_group_a" }, text: "能不能把广告停了" });
      const msgB = makeFeishuMessage({ channelId, address: { channelId, platform: "feishu", chatType: "group", chatId: "oc_group_b", threadKey: "oc_group_b" }, text: "其他群" });
      const authOwnerA = host.topicAuthority(msgA, host.store.getPrincipal(OWNER_PRINCIPAL_ID)!);
      const authOwnerB = host.topicAuthority(msgB, host.store.getPrincipal(OWNER_PRINCIPAL_ID)!);
      const authColleagueA = host.topicAuthority(
        makeFeishuMessage({ channelId, senderPlatformId: "ou_colleague", address: { channelId, platform: "feishu", chatType: "group", chatId: "oc_group_a", threadKey: "oc_group_a" } }),
        colleague,
      );

      const topicOwnOpen = host.store.topics.createTopic({
        scopeId: authOwnerA.scopeId,
        title: "ADQ 广告持续推送排查",
        summary: "群 A 主人可见的活跃话题",
        auth: authOwnerA,
      });
      const topicOwnClosed = host.store.topics.createTopic({
        scopeId: authOwnerA.scopeId,
        title: "已关闭旧话题",
        summary: "不应被召回",
        auth: authOwnerA,
      });
      host.store.topics.updateTopic(topicOwnClosed.id, topicOwnClosed.revision, { lifecycle: "closed" }, authOwnerA);
      host.store.topics.createTopic({
        scopeId: authOwnerB.scopeId,
        title: "群 B 机密话题",
        summary: "跨群不可见",
        auth: authOwnerB,
      });
      host.store.topics.createTopic({
        scopeId: authColleagueA.scopeId,
        title: "同事独立话题",
        summary: "他人不可见",
        auth: authColleagueA,
      });

      const batchId = "batch_jev_route_1";
      host.store.saveMessageBatch({
        id: batchId,
        channelId,
        chatType: "group",
        chatId: "oc_group_a",
        threadKey: "oc_group_a",
        principalId: owner.id,
        priority: 0,
        combinedText: "能不能把广告停了",
        attachments: [],
        eventIds: [],
        status: "queued",
        policyRevision: host.store.getPublishedPolicy().revision,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const signal = await host.classifyInboundTopic({
        batchId,
        text: "能不能把广告停了",
        recentChatLines: ["主人：这个广告怎么一直在推送"],
        auth: authOwnerA,
      });
      expect(signal.status).toBe("classified");
      expect(signal.status === "classified" && signal.decision).toBe("existing");
      expect(signal.status === "classified" && signal.decision === "existing" && signal.topicId).toBe(topicOwnOpen.id);
      expect(signal.status === "classified" && signal.confidence).toBeGreaterThanOrEqual(JEV_TOPIC_MATCH_MIN_CONFIDENCE);
      expect(capturedCandidates).toHaveLength(1);
      expect(capturedCandidates[0]!.map((c) => c.title)).toEqual(["ADQ 广告持续推送排查"]);

      const traces = host.store.listTraceSteps(batchId);
      expect(traces.some((s) => s.detail.kind === "jev_topic_route" && s.detail.accepted === true)).toBe(true);
    } finally {
      await host.close();
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("OperatorInboundCoordinator 非阻塞槽位释放与延迟回执结算", () => {
  test("6 条主人消息连续到达且在助理服务中挂起执行时，Coordinator 入队即释放槽位，不堵死第 5/6 条且仅在 completion 后结算 inbox", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-coord-nonblocking-"));
    const resolvers: Array<{ batchId: string; resolve: (text: string) => void; reject: (err: Error) => void }> = [];
    const host = new OperatorHost({
      assistantId: "work_default",
      assistantKind: "work",
      dataDir: tmp,
      dbPath: path.join(tmp, "store.sqlite"),
      knowledgeDir: path.join(tmp, "knowledge"),
      secretCodec: noopSecretCodec,
      createFeishuAdapter: (cfg) => makeFakeFeishuAdapter(cfg),
      runOwnerOperator: async ({ batch }) => {
        const completion = new Promise<string>((resolve, reject) => {
          resolvers.push({ batchId: batch.id, resolve, reject });
        });
        return { completion };
      },
    });
    try {
      await host.initialize();
      const policy = host.store.getPublishedPolicy().bundle;
      host.publishPolicy({
        bundle: {
          ...policy,
          flowControl: { ...policy.flowControl, debounceWindowMs: 0, maxTriageConcurrency: 4 },
        },
        requireTriageModel: false,
      });
      const channelId = host.defaultFeishuChannelId;
      await host.saveFeishuChannel({
        config: {
          appId: "cli_nonblock",
          processingMode: "active",
          groupScopeMode: "all",
          allowedChatIds: [],
          groupRequireMention: false,
          directMessageMode: "owner_only",
          replyMode: "reply",
          maxReplyChars: 3500,
        },
        appSecret: "sec_nonblock",
      });
      await host.toggleChannel({ channelId, enabled: true });
      await host.setActivation({ activated: true });
      host.bindOwnerIdentity({ channelId, platformUserId: "ou_owner" });

      // Fire 6 owner messages sequentially (> maxTriageConcurrency=4).
      for (let i = 0; i < 6; i += 1) {
        await host.handleInboundMessage(
          makeFeishuMessage({
            channelId,
            platformMessageId: `om_burst_${i}`,
            text: `独立排查任务 ${i}`,
          }),
        );
      }

      // Wait briefly for all 6 to enter runOwnerOperator and release coordinator slots (without ANY of them completing!).
      for (let n = 0; n < 100 && (resolvers.length < 6 || host.coordinator.getStats().activeTotal > 0); n += 1) {
        await Bun.sleep(10);
      }
      expect(resolvers).toHaveLength(6);
      // Coordinator slots must already be free (0 active, 0 queued) even while all 6 runs are still in flight!
      expect(host.coordinator.getStats()).toMatchObject({ activeTotal: 0, queued: 0 });

      // Verify inbox receipts are still `claimed` (NOT prematurely settled as `consumed`)!
      const events = host.store.listRecentInboundEvents(10);
      const receiptsBefore = events.map((ev) => host.store.inbox.getBySourceRef(ev.id)?.state);
      expect(receiptsBefore.filter((s) => s === "claimed")).toHaveLength(6);

      // Complete 5 and fail 1 -> verify exact settlement after completion.
      resolvers[0]!.reject(new Error("模拟失败"));
      for (let i = 1; i < 6; i += 1) resolvers[i]!.resolve(`done-${i}`);

      for (let n = 0; n < 100; n += 1) {
        const states = events.map((ev) => host.store.inbox.getBySourceRef(ev.id)?.state);
        if (states.every((s) => s === "consumed" || s === "unknown")) break;
        await Bun.sleep(10);
      }
      const receiptsAfter = events.map((ev) => host.store.inbox.getBySourceRef(ev.id)?.state);
      expect(receiptsAfter.filter((s) => s === "consumed")).toHaveLength(5);
      expect(receiptsAfter.filter((s) => s === "unknown")).toHaveLength(1);
    } finally {
      await host.close();
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("工作助理本体收口、一步派分身、只读并发、no_topic 无锁与 collect 合批", () => {
  async function createLightweightWorkService() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mori-work-conc-"));
    const db = new DatabaseSync(":memory:");
    const conversations = new ConversationStore(db);
    conversations.initialize();
    const schedules = new SchedulingStore(path.join(tmp, "sched.sqlite"));
    const operator = new OperatorStore(":memory:", noopSecretCodec, true);
    const workspacePath = path.join(tmp, "workspace");
    await fs.mkdir(workspacePath, { recursive: true });
    const service = new MoriAssistantService({
      assistantId: "work_default",
      assistantKind: "work",
      dataDir: tmp,
      stateFilePath: path.join(tmp, "assistant.json"),
      vaultFilePath: path.join(tmp, "vault.json"),
      workspacePath,
      defaultSettings: {
        ...createDefaultWorkAssistantSettings({
          name: "Shell",
          roleTitle: "工作助理",
          roleDescription: "并发调度",
        }),
        enabled: true,
        subtasksEnabled: true,
      },
      conversations,
      schedules,
      executable: () => undefined,
      accounts: async () => {
        throw new Error("no codex accounts");
      },
      customProviders: () => [],
      prepareCustomProvider: async () => {
        throw new Error("no custom provider");
      },
      resolveSystemProxy: async () => ({ mode: "direct" }),
      invoke: async () => ({}),
      defaultRuntimeConfig: () => ({}),
      desktopProjects: () => [{ path: workspacePath, name: "workspace" }],
      skills: async () => [],
      mcp: {
        search: () => [],
        call: async () => ({}),
        revoke: () => {},
        close: async () => {},
      } as never,
      computerUse: {
        tools: () => [],
        call: async () => ({}),
        release: () => {},
        close: () => {},
      } as never,
      openThread: async () => {},
      changed: () => {},
      settingsChanged: async () => {},
    });
    const bus = new SessionMessageBus(new SessionMessageStore(db), {
      listThreads: () => [],
      getThread: () => undefined,
      getThreadLiveState: () => ({ busy: false, awaitingUser: false }),
      spawnThread: async () => {
        throw new Error("no project spawn");
      },
      deliverToThread: async () => {
        throw new Error("no project delivery");
      },
      notifyChanged: () => {},
    });
    service.topicStore = operator.topics;
    service.inbox = new MoriAssistantInbox(db);
    service.createTopicWorkItem = (input) => operator.createTopicWorkItem(input);
    service.verifyTopicAuthority = () => true;
    service.attachSessionBus(bus);
    await service.initialize();
    const scope = operator.topics.resolveScope({
      platform: "feishu",
      channelId: "feishu:default",
      chatId: "oc_group",
      threadKey: "main",
      chatType: "group",
      principalId: "owner",
      authorityVersion: "v1",
    });
    const auth = {
      scopeId: scope.id,
      principalId: "owner",
      authorityVersion: "v1",
      contextFingerprint: "fp_owner_main",
      isOwner: true,
    };
    return {
      tmp,
      db,
      operator,
      bus,
      service,
      auth,
      close: async () => {
        await service.close();
        bus.dispose();
        operator.close();
        schedules.close();
        db.close();
        await fs.rm(tmp, { recursive: true, force: true });
      },
    };
  }

  test("飞书工作助理本体隐藏并拒绝 mori_run_project_bash，但分身保留完整 bash 能力，且 subtaskLimit >= 6", async () => {
    const f = await createLightweightWorkService();
    try {
      const priv = f.service as unknown as {
        lane: { activeSource: string; topicAuthority: unknown };
        assistantTools(mainReviewFilter?: boolean, forWorker?: boolean): { tools: Array<{ name: string }> };
        subtasks: { host: { settings(): MoriAssistantSettings } };
      };
      priv.lane.activeSource = "feishu";
      priv.lane.topicAuthority = f.auth;
      const bodyToolNames = priv.assistantTools(true, false).tools.map((t) => t.name);
      const workerToolNames = priv.assistantTools(false, true).tools.map((t) => t.name);
      expect(bodyToolNames).not.toContain("mori_run_project_bash");
      expect(bodyToolNames).toContain("mori_start_subtask");
      expect(workerToolNames).toContain("mori_run_project_bash");
      expect(priv.subtasks.host.settings().subtaskLimit).toBeGreaterThanOrEqual(6);
    } finally {
      await f.close();
    }
  });

  test("mori_start_subtask 支持传 topicTitle / topicId 一步建/选话题并立即释放 unknownScopeTurns", async () => {
    const f = await createLightweightWorkService();
    try {
      const priv = f.service as unknown as {
        lane: {
          threadId: string;
          activeThreadId?: string;
          activeSource: string;
          activeCommand: string;
          runId?: string;
          topicAuthority?: typeof f.auth;
          sourceKey?: string;
          scopeDecisionKey?: string;
          selectedTopicId?: string;
          topicLeaseBody?: Record<string, unknown>;
        };
        unknownScopeTurns: Map<string, unknown>;
        ensureSelectedTopicForDispatch(
          args: Record<string, unknown>,
          fallbackTitle: string,
          actionKey: string,
        ): Promise<{ auth: typeof f.auth; topicId: string }>;
        releaseTopicLeases(lane: unknown): void;
      };
      const threadId = "thr_dispatch_onestep";
      const now = new Date().toISOString();
      f.service["deps"].conversations.saveThread({
        id: threadId,
        title: "新话题判断",
        prompt: "查广告详情",
        workspacePath: f.service.workspacePath,
        status: "idle",
        message: "",
        createdAt: now,
        updatedAt: now,
        coreKind: "codex",
        coreLockedAt: now,
      });
      f.service.store.state.sessions.unshift({ threadId, title: "新话题判断", createdAt: now, imPlatform: "feishu" });
      const lane = f.service["laneFor"](threadId);
      await f.service["laneContext"].run(lane, async () => {
        lane.activeThreadId = threadId;
        lane.activeSource = "feishu";
        lane.activeCommand = "cmd_1";
        lane.runId = "mori-run-cmd_1";
        lane.topicAuthority = f.auth;
        lane.sourceKey = "src_1";
        lane.scopeDecisionKey = "scope_key_1";
        lane.topicLeaseBody = {
          assistantId: "work_default",
          scopeId: f.auth.scopeId,
          threadId,
          commandId: "cmd_1",
          runId: "mori-run-cmd_1",
          messageId: "mori-user-cmd_1",
          sourceKey: "src_1",
          processId: process.pid,
          processEpoch: "test-epoch",
        };
        priv.unknownScopeTurns.set("scope_key_1", lane);

        const created = await priv.ensureSelectedTopicForDispatch(
          { topicTitle: "ADQ 广告持续推送排查", topicSummary: "排查广告推送详情" },
          "fallback",
          "key-adq",
        );
        expect(created.topicId).toBeTruthy();
        // unknownScopeTurns must be released immediately after one-step topic selection!
        expect(priv.unknownScopeTurns.has("scope_key_1")).toBe(false);
        expect(lane.selectedTopicId).toBe(created.topicId);
        const topics = f.operator.topics.catalog(f.auth.scopeId, f.auth);
        expect(topics).toHaveLength(1);
        expect(topics[0]!.topic.title).toBe("ADQ 广告持续推送排查");
        priv.releaseTopicLeases(lane);
      });
    } finally {
      await f.close();
    }
  });

  test("executeTool 允许纯只读工具并发执行，同时保持状态变更工具串行", async () => {
    const f = await createLightweightWorkService();
    try {
      const threadId = "thr_read_parallel";
      const lane = f.service["laneFor"](threadId);
      let inFlightReads = 0;
      let maxConcurrentReads = 0;
      let releaseReads!: () => void;
      const readBarrier = new Promise<void>((resolve) => {
        releaseReads = resolve;
      });
      const priv = f.service as unknown as {
        executeTool(name: string, args: Record<string, unknown>, callId: string): Promise<unknown>;
        executeToolBody: (name: string, args: Record<string, unknown>, callId: string) => Promise<unknown>;
      };
      priv.executeToolBody = async (name) => {
        if (name === "mori_list_projects" || name === "mori_memory_search") {
          inFlightReads += 1;
          maxConcurrentReads = Math.max(maxConcurrentReads, inFlightReads);
          if (inFlightReads === 2) releaseReads();
          await readBarrier;
          inFlightReads -= 1;
          return { ok: true, name };
        }
        return { ok: true, name };
      };
      await f.service["laneContext"].run(lane, async () => {
        lane.topicAuthority = f.auth;
        lane.runId = "mori-run-parallel-read";
        const [r1, r2] = await Promise.all([
          priv.executeTool("mori_list_projects", {}, "c1"),
          priv.executeTool("mori_memory_search", { query: "ADQ" }, "c2"),
        ]);
        expect(maxConcurrentReads).toBe(2);
        expect(r1).toEqual({ ok: true, name: "mori_list_projects" });
        expect(r2).toEqual({ ok: true, name: "mori_memory_search" });
      });
    } finally {
      await f.close();
    }
  });

  test("no_topic 轻量回合绕开 unknownScopeTurns 并发执行，且同源未绑定飞书连发消息触发 collect 合批", async () => {
    const f = await createLightweightWorkService();
    try {
      const startedPrompts: Array<{ commandId: string; prompt: string; threadId: string }> = [];
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let firstStarted!: () => void;
      const waitFirstStarted = new Promise<void>((resolve) => {
        firstStarted = resolve;
      });

      const priv = f.service as unknown as {
        run: (
          prompt: string,
          source: string,
          commandId: string,
          threadId: string,
        ) => Promise<void>;
      };
      priv.run = async (prompt, _source, commandId, threadId) => {
        startedPrompts.push({ commandId, prompt, threadId });
        if (commandId === "feishu_heavy_1") {
          firstStarted();
          await firstGate;
        }
      };

      // 1. Start first unknown-topic turn (holds unknownScopeTurns).
      const heavy1 = await f.service.enqueue("查一下广告详情", "feishu", "feishu_heavy_1", undefined, undefined, [], {
        topicAuthority: f.auth,
        sourceKey: "src_heavy_1",
      });
      await waitFirstStarted;

      // 2. While heavy1 holds unknownScopeTurns, enqueue a Jev-marked `no_topic` message -> MUST finish immediately without waiting for heavy1!
      const fastNoTopic1 = await f.service.enqueue("不改，没事了", "feishu", "feishu_notopic_1", undefined, undefined, [], {
        topicAuthority: f.auth,
        sourceKey: "src_notopic_1",
        topicRoutingHint: "no_topic",
      });
      await fastNoTopic1.completion;
      expect(startedPrompts.some((p) => p.commandId === "feishu_notopic_1")).toBe(true);
      const noTopicThread1 = startedPrompts.find((p) => p.commandId === "feishu_notopic_1")!.threadId;

      // A second `no_topic` message reuses the exact same warm lightweight thread!
      const fastNoTopic2 = await f.service.enqueue("好的收到", "feishu", "feishu_notopic_2", undefined, undefined, [], {
        topicAuthority: f.auth,
        sourceKey: "src_notopic_2",
        topicRoutingHint: "no_topic",
      });
      await fastNoTopic2.completion;
      const noTopicThread2 = startedPrompts.find((p) => p.commandId === "feishu_notopic_2")!.threadId;
      expect(noTopicThread2).toBe(noTopicThread1);

      // 3. While heavy1 is STILL running, enqueue TWO unlinked Feishu messages -> they should coalesce via `collect` into ONE run when heavy1 releases!
      const burstA = await f.service.enqueue("顺便查一下 #11187474", "feishu", "feishu_burst_a", undefined, undefined, [], {
        topicAuthority: f.auth,
        sourceKey: "src_burst_a",
      });
      const burstB = await f.service.enqueue("再查一下 #10175375", "feishu", "feishu_burst_b", undefined, undefined, [], {
        topicAuthority: f.auth,
        sourceKey: "src_burst_b",
      });

      releaseFirst();
      await Promise.all([heavy1.completion, burstA.completion, burstB.completion]);

      const coalescedRuns = startedPrompts.filter(
        (p) => p.commandId === "feishu_burst_a" || p.commandId === "feishu_burst_b",
      );
      expect(coalescedRuns).toHaveLength(1);
      expect(coalescedRuns[0]!.prompt).toContain("顺便查一下 #11187474");
      expect(coalescedRuns[0]!.prompt).toContain("再查一下 #10175375");
    } finally {
      await f.close();
    }
  });

  test("飞书工作助理前台调度思考档位降档提速，但不改变分身继承的完整 high 配置", async () => {
    const f = await createLightweightWorkService();
    try {
      f.service["deps"].assistantAgy = {
        validate: async () => {},
        launch: async () => {
          throw new Error("unused");
        },
        modelCatalog: async () => ({
          models: [{ id: "gemini-helium", label: "Gemini Helium" }],
          thinkingLevels: [
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ],
        }),
      };
      const priv = f.service as unknown as {
        resolveForegroundDispatcherTuning(
          settings: MoriAssistantSettings,
          agyThinkingLevel: string | undefined,
          source: "desktop" | "feishu" | "task",
        ): Promise<{ settings: MoriAssistantSettings; agyThinkingLevel?: string }>;
      };
      const baseSettings: MoriAssistantSettings = {
        ...f.service.settings,
        agent: "antigravity",
        agyAccountId: "agy_1",
        agyGeneration: "gen_1",
        agyModel: "gemini-helium",
        reasoningEffort: "high",
      };
      const feishuAgy = await priv.resolveForegroundDispatcherTuning(baseSettings, "high", "feishu");
      expect(feishuAgy.agyThinkingLevel).toBe("low");
      const desktopAgy = await priv.resolveForegroundDispatcherTuning(baseSettings, "high", "desktop");
      expect(desktopAgy.agyThinkingLevel).toBe("high");
      const feishuCodex = await priv.resolveForegroundDispatcherTuning(
        { ...baseSettings, agent: "codex", reasoningEffort: "high" },
        undefined,
        "feishu",
      );
      expect(feishuCodex.settings.reasoningEffort).toBe("low");
      expect(baseSettings.reasoningEffort).toBe("high");
    } finally {
      await f.close();
    }
  });
});
