import { describe, expect, test } from "bun:test";
import type {
  ChannelAddress,
  ChannelChatSummary,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  MemberSyncResult,
  NormalizedInboundMessage,
} from "../src/shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
} from "../src/shared/im-operator";
import { FEISHU_CAPABILITIES, type FeishuAdapterConfig } from "../src/main/feishu-im-adapter";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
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
  chatsToReturn: ChannelChatSummary[] = [
    { chatId: "oc_test_group_1", name: "Mori 测试群", isExternal: false, memberCount: 3 },
    { chatId: "oc_prod_group_999", name: "客户生产群", isExternal: true, memberCount: 42 },
  ];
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

  async sendText(address: ChannelAddress, text: string): Promise<{ messageId: string }> {
    this.sentTexts.push({ address, text });
    return { messageId: `om_reply_${this.sentTexts.length}` };
  }

  async listChats(): Promise<ChannelChatSummary[]> {
    return this.chatsToReturn;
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

describe("OperatorHost", () => {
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
      await fakeAdapter!.handlers!.onMessage(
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
          text: "生产群不要乱回",
        }),
      );

      // 2. Message from allowlisted group without @mention -> ignored_no_mention
      await fakeAdapter!.handlers!.onMessage(
        makeInbound({
          platformEventId: "ev_test_nomention",
          mentionedBot: false,
          text: "群内闲聊",
        }),
      );

      // 3. Message from allowlisted group WITH @mention -> accepted (observe_only -> batch ignored, no outbound)
      await fakeAdapter!.handlers!.onMessage(
        makeInbound({
          platformEventId: "ev_test_ok",
          mentionedBot: true,
          text: "@Mori 测试一下白名单采集",
        }),
      );

      // 4. Direct message from non-owner -> ignored_dm_not_allowed
      await fakeAdapter!.handlers!.onMessage(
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
      await fakeAdapter!.handlers!.onMessage(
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

  test("blocks enabling active mode when Gate 1 triageModel is missing, and allows once published", async () => {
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

      // Missing triageModel -> MUST throw honest error
      await expect(
        host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true }),
      ).rejects.toThrow(/分诊模型|triageModel/);

      // Configure triageModel and publish policy
      host.savePolicyDraft(
        {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: {
            providerId: "system_one_provider",
            modelId: "jev-fast",
            candidateModelId: "cand_jev_fast",
          },
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 0,
          },
        },
        "configure gate 1 model",
      );
      host.publishPolicy({ requireTriageModel: true });

      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      expect(fakeAdapter?.started).toBe(true);

      await fakeAdapter!.handlers!.onMessage(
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

  test("executes Dry-Run and Replay Diff through OperatorHost while enforcing project visibility isolation", async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          model: "jev-latest",
          answers: {
            work_scope: {
              type: "choice",
              choice: "project_agent_readonly",
              confidence: 0.92,
              probabilities: {
                operator_direct: 0.03,
                project_agent_readonly: 0.92,
                project_agent_mutate: 0.03,
                mori_personal_tool: 0.01,
                doc_ingest: 0.0,
                ignore: 0.01,
              },
            },
            target_project: {
              type: "choice",
              choice: "proj_0",
              confidence: 0.92,
              probabilities: {
                proj_0: 0.92,
                ambiguous: 0.05,
                none: 0.03,
              },
            },
            target_thread: {
              type: "choice",
              choice: "new_thread",
              confidence: 0.9,
              probabilities: {
                new_thread: 0.9,
                none: 0.1,
              },
            },
            local_knowledge_sufficient: { type: "noul", noul: 0.1 },
            needs_clarification: { type: "noul", noul: 0.1 },
            injection_risk: { type: "noul", noul: 0.02 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(true),
      desktopProjects: () => [
        { path: "/work/public-api", name: "Public API" },
        { path: "/work/private-finance", name: "Private Finance" },
      ],
      broadcastChanged: () => {},
      resolveTriageModelRoute: () => ({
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
      }),
      triageFetcher: fakeFetch,
    });

    try {
      await host.initialize();

      // Create an external colleague who is ONLY allowed to see /work/public-api
      const [colleague] = host.store.upsertSyncedMembers(DEFAULT_FEISHU_CHANNEL_ID, "feishu", [
        {
          platformUserId: "ou_colleague_1",
          isExternalTenant: true,
          rawName: "外部协作者",
          sourceChatIds: ["oc_test"],
        },
      ]);
      host.updatePrincipal({
        id: colleague!.id,
        role: "colleague",
        allowedProjects: ["/work/public-api"],
      });

      const bundleWithModel = {
        ...DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageModel: {
          providerId: "prov_jev",
          modelId: "jev-latest",
          candidateModelId: "cand_jev",
        },
      };
      host.publishPolicy({ bundle: bundleWithModel, requireTriageModel: true });

      const dryRun = await host.dryRunTriage({
        text: "帮我看看接口报错",
        principalId: colleague!.id,
      });

      // External colleague's TriageState MUST NOT contain /work/private-finance!
      expect(dryRun.state.projects.map((p) => p.projectPath)).toEqual(["/work/public-api"]);
      expect(dryRun.gateOutcome).toBe("to_operator");
      expect(dryRun.decision?.targetProjectPath).toBe("/work/public-api");

      // Replay Diff with stricter projectRouteMinConfidence=0.98 flips to_operator -> clarify
      const diff = await host.replayTriageDiff({
        bundleOverride: {
          ...bundleWithModel,
          thresholds: {
            ...bundleWithModel.thresholds,
            projectRouteMinConfidence: 0.98,
            fastDispatchMinConfidence: 0.99,
          },
        },
      });
      expect(diff.total).toBe(1);
      expect(diff.changedCount).toBe(1);
      expect(diff.items[0]?.oldOutcome).toBe("to_operator");
      expect(diff.items[0]?.newOutcome).toBe("clarify");
    } finally {
      await host.close();
    }
  });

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
});
