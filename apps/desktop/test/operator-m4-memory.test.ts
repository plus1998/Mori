import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
  type PrincipalRecord,
} from "../src/shared/im-operator";
import type { ChannelAddress, IMChannelAdapter, OutboundCardSpec } from "../src/shared/im-channel";
import type { AnthropicProxyRoute } from "../src/main/anthropic-proxy";
import { ConversationStore } from "../src/main/conversation-store";

function makeTestLlmRoute(providerId = "p1", modelId = "m1"): AnthropicProxyRoute {
  return {
    role: "main",
    modelId,
    candidateModelId: modelId,
    apiCompat: "openai_chat_completions",
    provider: {
      id: providerId,
      name: "Test OpenAI",
      baseUrl: "http://127.0.0.1:9999/v1",
      apiCompat: "openai_chat_completions",
      apiKey: "test-key",
      enabled: true,
      defaultModel: modelId,
      authMethod: "api_key",
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
    },
  };
}
import { runIsolatedExternalReception } from "../src/main/operator-external-reception";
import { OperatorHost } from "../src/main/operator-host";
import {
  OperatorMemoryService,
  shouldQueryConversationHistoryFts,
} from "../src/main/operator-memory-service";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";

function createTestSecretCodec(): OperatorSecretCodec {
  return {
    isAvailable: () => true,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => Buffer.from(ciphertext.slice(4), "base64").toString("utf8"),
  };
}

function makePrincipal(
  id: string,
  role: PrincipalRecord["role"],
  allowedProjects: string[] = [],
): PrincipalRecord {
  return {
    id,
    role,
    displayName: id,
    note: "",
    allowedProjects,
    allowedDocScopes: [],
    autoDeliverReply: false,
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    identities: [],
  };
}

describe("M4 4-Layer Global Memory, SQL Visibility Filtering & Frozen Snapshot", () => {
  test("enforces SQL-level visibilityScope hard filtering including L1 self-profile and project filtering", () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const memory = new OperatorMemoryService({ store });

    try {
      memory.saveMemory({
        layer: "owner_facts",
        visibilityScope: "owner_only",
        title: "主人支付审批私密规则",
        content: "支付风控阈值调整前必须先私下同步财务总监。",
        pinned: true,
        importance: 5,
      });
      memory.saveMemory({
        layer: "projects",
        visibilityScope: "project_shared",
        projectPath: "/work/pay",
        title: "支付服务发布窗口",
        content: "支付网关仅在周二、周四上午发版。",
        pinned: false,
        importance: 4,
      });
      memory.saveMemory({
        layer: "projects",
        visibilityScope: "external_safe",
        title: "支付接口对外支持时间",
        content: "支付技术支持时间为工作日 9:30 - 18:30。",
        pinned: false,
        importance: 3,
      });
      // L1 People: self-visible basic profile vs owner_only relationship note
      memory.saveMemory({
        layer: "people",
        visibilityScope: "project_shared",
        projectPath: "/work/other",
        subjectPrincipalId: "prn_auth",
        title: "张三基础信息",
        content: "支付接口对接人，前端负责人。",
        pinned: false,
        importance: 3,
      });
      memory.saveMemory({
        layer: "people",
        visibilityScope: "owner_only",
        subjectPrincipalId: "prn_auth",
        title: "张三主人私密备注",
        content: "支付需求排期容易乐观，需多预留 2 天缓冲。",
        pinned: false,
        importance: 4,
      });

      const owner = makePrincipal(OWNER_PRINCIPAL_ID, "owner");
      const authorizedColleague = makePrincipal("prn_auth", "colleague", ["/work/pay"]);
      const unauthorizedGuest = makePrincipal("prn_guest", "guest", []);

      // 2-char Chinese query "支付"
      const ownerHits = store.recallMemoriesForPrincipal(owner, "支付");
      expect(ownerHits.length).toBe(5);

      // Authorized colleague sees: project_shared(/work/pay) + external_safe + own non-owner_only L1 profile,
      // NEVER owner_only rules or owner_only relationship note!
      const authHits = store.recallMemoriesForPrincipal(authorizedColleague, "支付");
      expect(authHits.map((m) => m.title).sort()).toEqual([
        "张三基础信息",
        "支付接口对外支持时间",
        "支付服务发布窗口",
      ]);
      expect(authHits.some((m) => m.content.includes("财务总监"))).toBe(false);
      expect(authHits.some((m) => m.content.includes("多预留 2 天"))).toBe(false);

      // Project filter works on recall
      const payOnlyHits = store.recallMemoriesForPrincipal(owner, "支付", {
        projectPath: "/work/pay",
        includePinned: false,
      });
      expect(payOnlyHits.map((m) => m.title)).toEqual(["支付服务发布窗口"]);

      // Unauthorized guest sees ONLY external_safe (never colleague's L1 profile or project_shared)!
      const guestHits = store.recallMemoriesForPrincipal(unauthorizedGuest, "支付");
      expect(guestHits.map((m) => m.visibilityScope)).toEqual(["external_safe"]);
    } finally {
      store.close();
    }
  });

  test("rejects secrets/private keys and freezes session Frozen Snapshot across mid-session mutations", () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const memory = new OperatorMemoryService({
      store,
      listVisibleProjects: () => [
        {
          projectPath: "/work/pay",
          displayName: "PayCore",
          aliases: ["支付", "收银台"],
          description: "负责清结算和回调处理",
        },
      ],
    });

    try {
      expect(() =>
        memory.saveMemory({
          layer: "owner_facts",
          visibilityScope: "owner_only",
          title: "OpenAI 密钥",
          content: "这是我的 key sk-proj-abcdefghijklmnopqrstuvwxyz123456",
        }),
      ).toThrow(/敏感凭据/);

      expect(() =>
        memory.saveMemory({
          layer: "owner_facts",
          visibilityScope: "owner_only",
          title: "SSH 私钥",
          content: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA",
        }),
      ).toThrow(/敏感凭据/);

      const saved = memory.saveMemory({
        layer: "owner_facts",
        visibilityScope: "owner_only",
        title: "代码风格",
        content: "回复保持简洁，优先列结论再列细节。",
        pinned: true,
        importance: 5,
      });

      const owner = makePrincipal(OWNER_PRINCIPAL_ID, "owner");
      const snap1 = memory.getFrozenSnapshot("owner", owner);
      const snap2 = memory.getFrozenSnapshot("owner", owner);
      expect(snap1.cacheHit).toBe(false);
      expect(snap2.cacheHit).toBe(true);
      expect(snap2.text).toBe(snap1.text);
      expect(snap2.revision).toBe(snap1.revision);

      // Session-scoped Frozen Snapshot: stays byte-identical across mid-session memory writes (protects Prompt Cache!)
      const sessionSnap1 = memory.getOrFreezeSessionSnapshot("thr_owner_1", owner, {
        budgets: { totalChars: 600 },
      });
      expect(sessionSnap1.frozen).toBe(false);
      expect(sessionSnap1.text).toContain("PayCore");
      expect(sessionSnap1.text).toContain("代码风格");
      expect(sessionSnap1.charCount).toBeLessThanOrEqual(600);

      // Mid-session write persists immediately to SQLite/FTS5...
      memory.saveMemory({
        layer: "owner_facts",
        visibilityScope: "owner_only",
        title: "新规则周五封版",
        content: "周五 18:00 后禁止发布非 P0 变更。",
        pinned: true,
        importance: 5,
      });
      expect(store.recallMemoriesForPrincipal(owner, "封版", { includePinned: false }).length).toBe(1);

      // ...but the active session's Frozen Snapshot MUST stay byte-identical!
      const sessionSnap2 = memory.getOrFreezeSessionSnapshot("thr_owner_1", owner);
      expect(sessionSnap2.frozen).toBe(true);
      expect(sessionSnap2.text).toBe(sessionSnap1.text);
      expect(sessionSnap2.revision).toBe(sessionSnap1.revision);

      // A brand-new session gets the updated snapshot
      const newSessionSnap = memory.getOrFreezeSessionSnapshot("thr_owner_2", owner);
      expect(newSessionSnap.frozen).toBe(false);
      expect(newSessionSnap.text).toContain("新规则周五封版");

      // Rolling non-session cache still invalidates on delete
      memory.deleteMemory(saved.record.id);
      const snap3 = memory.getFrozenSnapshot("owner", owner);
      expect(snap3.cacheHit).toBe(false);
      expect(snap3.revision).toBeGreaterThan(snap1.revision);
    } finally {
      store.close();
    }
  });

  test("enforces per-layer quota curation, supports atomic mergeMemories, and wires recall into TriageState", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const memory = new OperatorMemoryService({ store });
    try {
      const pinned = store.saveMemory(
        {
          layer: "episodic",
          visibilityScope: "owner_only",
          title: "置顶核心事件",
          content: "核心架构迁移完成",
          pinned: true,
          importance: 5,
        },
        { owner_facts: 40, people: 80, projects: 80, episodic: 3 },
      );
      const oldLow = store.saveMemory(
        {
          layer: "episodic",
          visibilityScope: "owner_only",
          title: "旧低优事件",
          content: "临时日志清理",
          pinned: false,
          importance: 1,
        },
        { owner_facts: 40, people: 80, projects: 80, episodic: 3 },
      );
      const mid = store.saveMemory(
        {
          layer: "episodic",
          visibilityScope: "owner_only",
          title: "接口重构",
          content: "重构支付网关签名",
          pinned: false,
          importance: 3,
        },
        { owner_facts: 40, people: 80, projects: 80, episodic: 3 },
      );
      const fourth = store.saveMemory(
        {
          layer: "episodic",
          visibilityScope: "owner_only",
          title: "最新事件",
          content: "上线监控告警",
          pinned: false,
          importance: 4,
        },
        { owner_facts: 40, people: 80, projects: 80, episodic: 3 },
      );

      expect(fourth.evictedCount).toBe(1);
      expect(store.getMemory(pinned.record.id)).toBeDefined();
      expect(store.getMemory(oldLow.record.id)).toBeUndefined();
      expect(store.listMemories({ layer: "episodic" }).length).toBe(3);

      // Atomic mergeMemories merges mid + fourth into 1 and removes the redundant ID
      const merged = memory.mergeMemories({
        sourceIds: [mid.record.id, fourth.record.id],
        targetId: mid.record.id,
        layer: "episodic",
        visibilityScope: "owner_only",
        title: "支付网关重构与监控告警",
        content: "已完成支付网关签名重构并补齐上线监控告警。",
        importance: 4,
      });
      expect(merged.removedIds).toEqual([fourth.record.id]);
      expect(store.getMemory(fourth.record.id)).toBeUndefined();
      expect(store.listMemories({ layer: "episodic" }).length).toBe(2);
      const owner = makePrincipal(OWNER_PRINCIPAL_ID, "owner");
      expect(store.recallMemoriesForPrincipal(owner, "监控告警").map((m) => m.id)).toContain(
        mid.record.id,
      );
    } finally {
      store.close();
    }
  });

  test("Conversation V2 SQLite FTS5 indexes all threads incrementally with Chinese 2-char search & workspace isolation", () => {
    const db = new DatabaseSync(":memory:");
    const convStore = new ConversationStore(db);
    convStore.initialize();
    try {
      const now = "2026-12-09T10:00:00.000Z";
      convStore.saveThread({
        id: "thr_pay_old",
        title: "支付连接池排障",
        prompt: "排查支付超时",
        workspacePath: "/work/pay",
        status: "completed",
        message: "已修复",
        createdAt: now,
        updatedAt: now,
      });
      convStore.saveThread({
        id: "thr_secret_proj",
        title: "财务结算密级脚本",
        prompt: "处理超时重试",
        workspacePath: "/work/finance",
        status: "completed",
        message: "已完成",
        createdAt: now,
        updatedAt: now,
      });

      const v2 = convStore.conversationV2();
      v2.appendBatch([
        {
          conversationId: "thr_pay_old",
          turnId: "turn_1",
          runId: "run_1",
          eventId: "evt_1",
          messageId: "msg_1",
          type: "message.created",
          occurredAt: now,
          payload: {
            role: "assistant",
            channel: "answer",
            body: "根本原因是下游支付连接池耗尽导致 504 超时，将 maxPoolSize 调整为 64 后恢复。",
            status: "final",
          },
        },
        {
          conversationId: "thr_secret_proj",
          turnId: "turn_2",
          runId: "run_2",
          eventId: "evt_2",
          messageId: "msg_2",
          type: "message.created",
          occurredAt: now,
          payload: {
            role: "assistant",
            channel: "answer",
            body: "财务对账任务超时是因为未加索引，现已修复。",
            status: "final",
          },
        },
      ]);

      // Owner sees hits across all workspaces via FTS5 BM25
      const ownerHits = convStore.searchConversationHistoryFts({ query: "超时", limit: 10 });
      expect(ownerHits.map((h) => h.conversationId).sort()).toEqual([
        "thr_pay_old",
        "thr_secret_proj",
      ]);

      // Non-owner restricted to /work/pay NEVER sees /work/finance thread
      const scopedHits = convStore.searchConversationHistoryFts({
        query: "超时",
        allowedProjects: ["/work/pay"],
        limit: 10,
      });
      expect(scopedHits.map((h) => h.conversationId)).toEqual(["thr_pay_old"]);
      expect(scopedHits[0]!.snippet).toContain("连接池耗尽");

      // Incremental sync picks up newly appended messages without re-scanning old ones
      v2.append({
        conversationId: "thr_pay_old",
        turnId: "turn_3",
        runId: "run_3",
        eventId: "evt_3",
        messageId: "msg_3",
        type: "message.created",
        occurredAt: "2026-12-09T10:05:00.000Z",
        payload: {
          role: "user",
          channel: "answer",
          body: "飞书长连接重连去重也顺便确认一下。",
          status: "final",
        },
      });
      const incrementalHits = convStore.searchConversationHistoryFts({ query: "重连", limit: 5 });
      expect(incrementalHits.map((h) => h.conversationId)).toEqual(["thr_pay_old"]);
    } finally {
      db.close();
    }
  });

  test("wires Owner Mori memory tools (add/search/replace/remove/session_search) and External Reception recalledMemories", async () => {
    const db = new DatabaseSync(":memory:");
    const convStore = new ConversationStore(db);
    convStore.initialize();
    const now = "2026-12-09T11:00:00.000Z";
    convStore.saveThread({
      id: "thr_hist_fts",
      title: "飞书重连修复",
      prompt: "修复飞书 WS 重连",
      workspacePath: "/work/pay",
      status: "completed",
      message: "done",
      createdAt: now,
      updatedAt: now,
    });
    convStore.conversationV2().append({
      conversationId: "thr_hist_fts",
      turnId: "t1",
      runId: "r1",
      eventId: "e1",
      messageId: "m1",
      type: "message.created",
      occurredAt: now,
      payload: {
        role: "assistant",
        channel: "answer",
        body: "修复了飞书长连接重连重复消费问题，采用 event_id 唯一约束幂等去重。",
        status: "final",
      },
    });

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay" }],
      broadcastChanged: () => {},
      searchConversationHistory: (input) => convStore.searchConversationHistoryFts(input),
    });
    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true });

      // 1. Owner says "记住：..." -> mori_memory_add -> search -> replace -> remove
      const added = (await host.executeMoriMemoryTool("mori_memory_add", {
        layer: "owner_facts",
        visibilityScope: "owner_only",
        title: "周五封版规则",
        content: "每周五下午 6 点后拒绝非 P0 上线。",
        pinned: true,
        importance: 5,
      })) as { saved: boolean; memory: { id: string; title: string } };
      expect(added.saved).toBe(true);

      const searched = (await host.executeMoriMemoryTool("mori_memory_search", {
        query: "封版",
      })) as { count: number; memories: Array<{ id: string }> };
      expect(searched.count).toBe(1);
      expect(searched.memories[0]!.id).toBe(added.memory.id);

      const replaced = (await host.executeMoriMemoryTool("mori_memory_replace", {
        id: added.memory.id,
        content: "每周五 17:00 后拒绝非 P0 生产发布。",
      })) as { replaced: boolean; memory: { content: string } };
      expect(replaced.replaced).toBe(true);
      expect(replaced.memory.content).toContain("17:00");

      // 2. mori_session_search hits real Conversation V2 FTS5 index
      const sessionHits = (await host.executeMoriMemoryTool("mori_session_search", {
        query: "重复消费",
      })) as { engine: string; count: number; hits: Array<{ conversationId: string }> };
      expect(sessionHits.engine).toBe("conversation_v2_fts5");
      expect(sessionHits.count).toBe(1);
      expect(sessionHits.hits[0]!.conversationId).toBe("thr_hist_fts");

      // 3. External Reception receives SQL-filtered recalledMemories (external_safe only, NEVER owner_only)
      host.saveMemory({
        layer: "projects",
        visibilityScope: "external_safe",
        title: "对外 SLA 口径",
        content: "线上故障响应时间为 15 分钟内。",
      });
      const guest = makePrincipal("prn_ext", "guest", []);
      const guestState = host.assembleTriageState({
        policyRevision: 1,
        platform: "feishu",
        chatType: "group",
        chatId: "oc_ext",
        threadKey: "tk_1",
        principal: guest,
        batchId: "bat_ext",
        combinedText: "线上故障多久响应？周五封版规则是什么？",
        attachmentSummary: [],
      });
      let capturedPayload = "";
      const reply = await runIsolatedExternalReception({
        messageText: "线上故障多久响应？",
        principal: guest,
        policy: DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageRun: {
          id: "trg_1",
          isDryRun: false,
          policyRevision: 1,
          backend: "llm",
          providerId: "p1",
          modelId: "m1",
          state: guestState,
          renderedPrompt: {},
          gateOutcome: "direct_answer",
          gateReason: "ok",
          latencyMs: 10,
          createdAt: now,
        },
        llmRoute: makeTestLlmRoute("p1", "m1"),
        fetcher: (async (_url, init) => {
          capturedPayload = String(init?.body ?? "");
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "线上故障响应时间为 15 分钟内。" } }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }) as typeof fetch,
      });
      expect(reply).toContain("15 分钟");
      expect(capturedPayload).toContain("对外 SLA 口径");
      expect(capturedPayload).not.toContain("周五封版规则");

      const removed = (await host.executeMoriMemoryTool("mori_memory_remove", {
        id: added.memory.id,
      })) as { deleted: boolean };
      expect(removed.deleted).toBe(true);
    } finally {
      await host.close();
      db.close();
    }
  });

  test("operator_deliver auto-archives ordinary lessons, gates sensitive proposals on Owner approval, and post-dispatch triggers episode + async reflection", async () => {
    const sentCards: Array<{ title: string; buttons?: unknown[] }> = [];
    const fakeFeishuAdapter: IMChannelAdapter = {
      id: "feishu:default",
      platform: "feishu",
      capabilities: {
        reactions: true,
        typingIndicator: false,
        threads: true,
        interactiveCards: true,
        cardUpdateInPlace: true,
        groupChat: true,
        mentions: true,
        directMessageByUser: true,
        userDirectory: true,
        richAttachments: true,
      },
      start: async () => {},
      stop: async () => {},
      getStatus: () => ({
        channelId: "feishu:default",
        platform: "feishu",
        state: "connected",
      }),
      sendText: async () => ({ messageId: "om_text_1" }),
      sendCard: async (_addr: ChannelAddress, card: OutboundCardSpec) => {
        sentCards.push({ title: card.title, buttons: card.buttons });
        return { messageId: `om_card_${sentCards.length}` };
      },
      patchCard: async () => {},
      sendDirectToUser: async (_userId: string, payload: { text?: string; card?: OutboundCardSpec }) => {
        if (payload.card) {
          sentCards.push({ title: payload.card.title, buttons: payload.card.buttons });
        }
        return { messageId: `om_dm_${sentCards.length}` };
      },
      addReaction: async () => {},
    };

    let threadStatus = "running";
    let threadLatestAssistantText = "";
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay" }],
      broadcastChanged: () => {},
      resolveTriageModelRoute: () => makeTestLlmRoute("p_reflect", "m_reflect"),
      triageFetcher: (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    proposals: [
                      {
                        layer: "projects",
                        visibilityScope: "project_shared",
                        title: "后台复盘：重试幂等键规范",
                        content: "支付回调必须使用 event_id 做唯一索引防重放。",
                        importance: 4,
                        reason: "可复用架构经验",
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
      projectDispatch: {
        startProjectThread: async () => ({
          threadId: "thr_work_1",
          title: "修复回调幂等",
          status: "running",
        }),
        sendToProjectThread: async () => ({ messageId: "m_sent" }),
        getThreadSnapshot: () => ({
          id: "thr_work_1",
          workspacePath: "/work/pay",
          title: "修复回调幂等",
          status: threadStatus,
          message: "",
          latestAssistantText: threadLatestAssistantText,
        }),
      },
    });

    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true });
      // Configure triageModel in published policy so background reflection can use it
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: {
            providerId: "p_reflect",
            modelId: "m_reflect",
            candidateModelId: "m_reflect",
          },
        },
        requireTriageModel: false,
      });

      // Register channel + bind owner Feishu identity so approval cards can be pushed
      host.store.saveChannel({
        id: "feishu:default",
        platform: "feishu",
        displayName: "飞书企业应用",
        enabled: true,
        config: {},
        capabilities: fakeFeishuAdapter.capabilities,
      });
      host.registry.register(fakeFeishuAdapter);
      host.bindOwnerIdentity({
        channelId: "feishu:default",
        platform: "feishu",
        platformUserId: "ou_owner_1",
        rawName: "主人",
      });

      // 1. operator_deliver: ordinary project lesson auto-archives, sensitive policy proposal waits for owner
      const deliverRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_deliver_1",
        workspacePath: "/work/pay",
        name: "operator_deliver",
        args: {
          technicalSummary: "已完成支付回调去重修复并补充单测。",
          memoryProposals: [
            {
              layer: "projects",
              visibilityScope: "project_shared",
              title: "支付回调签名算法",
              content: "回调验签使用 HMAC-SHA256，原始 body 不可先 JSON 重排。",
              importance: 4,
              reason: "踩坑经验",
            },
            {
              layer: "owner_facts",
              visibilityScope: "owner_only",
              title: "放宽外部成员审批规则",
              content: "允许张三跳过需求卡直接修改支付项目代码。",
              importance: 5,
              reason: "减少沟通成本",
            },
          ],
        },
      })) as {
        delivered: boolean;
        autoArchivedMemories: Array<{ memoryId: string; title: string }>;
        pendingOwnerProposals: Array<{ proposalId: string; title: string; sensitivityReason?: string }>;
      };

      expect(deliverRes.delivered).toBe(true);
      expect(deliverRes.autoArchivedMemories.map((m) => m.title)).toEqual(["支付回调签名算法"]);
      expect(deliverRes.pendingOwnerProposals.length).toBe(1);
      expect(deliverRes.pendingOwnerProposals[0]!.title).toBe("放宽外部成员审批规则");

      // Sensitive proposal MUST NOT be in operator_memories yet, and owner MUST have received an approval card
      const owner = host.store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      expect(host.store.recallMemoriesForPrincipal(owner, "跳过需求卡")).toEqual([]);
      expect(sentCards.some((c) => c.title.includes("敏感记忆提议待审批"))).toBe(true);

      // Owner approves the sensitive proposal -> now persisted into operator_memories
      const proposalId = deliverRes.pendingOwnerProposals[0]!.proposalId;
      const resolved = host.resolveMemoryProposal({
        proposalId,
        action: "approve",
        resolvedByPrincipalId: OWNER_PRINCIPAL_ID,
      });
      expect(resolved.proposal.status).toBe("approved");
      expect(resolved.savedMemory).toBeDefined();
      expect(host.store.recallMemoriesForPrincipal(owner, "跳过需求卡").length).toBe(1);

      // 2. Dispatch completion without operator_deliver -> auto records episodic memory + async reflection
      await host.dispatcher!.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: "feishu:default",
        originAddress: {
          channelId: "feishu:default",
          platform: "feishu",
          chatType: "direct",
          chatId: "oc_owner_dm",
          threadKey: "t_dm",
        },
        projectPath: "/work/pay",
        mode: "execute",
        promptBrief: "修复支付回调重复入账",
        autoDeliverReply: true,
      });

      threadStatus = "completed";
      threadLatestAssistantText = "已为回调表加上 event_id 唯一约束并验证单测通过。";
      await host.onThreadChanged("thr_work_1");
      await host.flushPendingReflections();

      const episodicList = host.store.listMemories({ layer: "episodic" });
      expect(episodicList.some((m) => m.content.includes("修复支付回调重复入账"))).toBe(true);

      const projectList = host.store.listMemories({ layer: "projects" });
      expect(projectList.some((m) => m.title.includes("后台复盘：重试幂等键规范"))).toBe(true);
    } finally {
      await host.close();
    }
  });

  test("skips Conversation V2 FTS5 cross-project recall for generic follow-ups like '再试试' and '你在做什么'", () => {
    expect(shouldQueryConversationHistoryFts("再试试")).toBe(false);
    expect(shouldQueryConversationHistoryFts("你在做什么")).toBe(false);
    expect(shouldQueryConversationHistoryFts("继续")).toBe(false);
    expect(shouldQueryConversationHistoryFts("好的！")).toBe(false);
    expect(shouldQueryConversationHistoryFts("@Kai 再试试")).toBe(false);
    expect(shouldQueryConversationHistoryFts("帮我查一下淘宝商品接口 301 问题")).toBe(true);
    expect(shouldQueryConversationHistoryFts("仓库服务器数据库整理")).toBe(true);

    const store = new OperatorStore(":memory:", createTestSecretCodec());
    let historyQueryCalls = 0;
    try {
      const memory = new OperatorMemoryService({
        store,
        searchConversationHistory: () => {
          historyQueryCalls += 1;
          return [
            {
              conversationId: "thr_old_taobao",
              title: "商品接口调试",
              workspacePath: "/work/taobao",
              snippet: "商品 ID 1010064864231 V8 返回 301",
              occurredAt: "2026-12-02T10:00:00.000Z",
            },
          ];
        },
      });
      const owner = makePrincipal(OWNER_PRINCIPAL_ID, "owner");
      const recalledOnFollowup = memory.recallForTriage(owner, "再试试");
      expect(historyQueryCalls).toBe(0);
      expect(recalledOnFollowup.some((m) => m.memoryId.startsWith("conv:"))).toBe(false);

      const recalledOnEntity = memory.recallForTriage(owner, "商品接口 1010064864231");
      expect(historyQueryCalls).toBe(1);
      expect(recalledOnEntity.some((m) => m.memoryId === "conv:thr_old_taobao")).toBe(true);
    } finally {
      store.close();
    }
  });
});
