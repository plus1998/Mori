import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  IMChannelAdapter,
  IMChannelCapabilities,
  IMChannelHandlers,
  NormalizedInboundMessage,
} from "../src/shared/im-channel";
import { PERSONAL_ASSISTANT_ID } from "../src/shared/mori-assistants";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import { MoriAssistantManager } from "../src/main/mori-assistant-manager";
import { McpStore } from "../src/main/mcp-store";
import { ConversationStore } from "../src/main/conversation-store";
import { SchedulingStore } from "../src/main/scheduling-store";
import type { OperatorSecretCodec } from "../src/main/operator-store";
import type { MoriVaultSecretCodec } from "../src/main/mori-vault-store";

const noopSecretCodec: OperatorSecretCodec & MoriVaultSecretCodec = {
  isAvailable: () => true,
  encrypt: (v) => `enc:${v}`,
  decrypt: (v) => (v.startsWith("enc:") ? v.slice(4) : v),
};

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

interface MockFeishuAdapterHandle {
  adapter: IMChannelAdapter;
  emitMessage(msg: NormalizedInboundMessage): Promise<void>;
}

function createMockFeishuAdapter(
  channelId: string,
  botOpenId: string,
  botName: string,
): MockFeishuAdapterHandle {
  let handlers: IMChannelHandlers | undefined;
  let state: "disconnected" | "connected" = "disconnected";
  const adapter: IMChannelAdapter = {
    id: channelId,
    platform: "feishu",
    capabilities: FEISHU_CAPABILITIES as IMChannelCapabilities,
    getStatus: () => ({ channelId, platform: "feishu", state }),
    getBotIdentity: () => ({ openId: botOpenId, name: botName }),
    async start(h) {
      handlers = h;
      state = "connected";
      h.onStatusChanged({ channelId, platform: "feishu", state: "connected" });
    },
    async stop() {
      state = "disconnected";
      handlers?.onStatusChanged({ channelId, platform: "feishu", state: "disconnected" });
    },
    async addReaction() {},
    async sendText() {
      return { messageId: `msg_${Date.now()}` };
    },
    async sendCard() {
      return { messageId: `card_${Date.now()}` };
    },
    async patchCard() {},
    async sendDirectToUser() {
      return { messageId: `dm_${Date.now()}` };
    },
  };
  return {
    adapter,
    async emitMessage(msg) {
      await handlers?.onMessage(msg);
    },
  };
}

function createTestManager(
  dataDir: string,
  adapterHandles: Map<string, MockFeishuAdapterHandle>,
  botIdByAppId: Record<string, { openId: string; name: string }>,
) {
  const convDb = new DatabaseSync(path.join(dataDir, "conversations.sqlite"));
  const conversations = new ConversationStore(convDb);
  conversations.initialize();
  const schedules = new SchedulingStore(path.join(dataDir, "schedules.sqlite"));
  const mcpStore = new McpStore(path.join(dataDir, "mcp.sqlite"), noopSecretCodec);

  const manager = new MoriAssistantManager({
    dataDir,
    personalWorkspaceDir: path.join(dataDir, "personal-workspace"),
    mcpStore,
    idleReleaseMs: 0,
    createBaseAssistantDeps: () => ({
      schedules,
      notifyScheduled: async () => {},
      dataDir,
      conversations,
      vaultSecretCodec: noopSecretCodec,
      runGit: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      accounts: async () =>
        ({
          listAccounts: async () => [],
          getAccountProxyConfig: async () => ({ mode: "direct" }),
          getExternalChatGptTokens: async () => {
            throw new Error("not used");
          },
        }) as never,
      executable: () => undefined,
      resolveSystemProxy: async () => ({ mode: "direct" }),
      invoke: async () => ({}),
      defaultRuntimeConfig: () => ({}) as never,
      modelSettings: () => ({}),
      manageModels: async () => ({}),
      defaultScheduleProfile: () => ({ coreKind: "codex", runtimeConfig: {} as never }),
      customProviders: () => [],
      prepareCustomProvider: async () => {
        throw new Error("not used");
      },
      currentProject: () => undefined,
      desktopProjects: () => [
        { path: "/tmp/proj-personal", name: "PersonalProj" },
        { path: "/tmp/proj-dev", name: "DevProj" },
        { path: "/tmp/proj-pm", name: "ProductProj" },
      ],
      computerUse: {
        status: () => ({ enabled: false, available: false, actionApprovalMode: "always_ask" }),
        listTools: async () => ({ tools: [] }),
        callTool: async () => ({}),
        close: () => {},
      } as never,
      skills: {
        discover: async () => ({ projectSkills: [], userSkills: [], warnings: [] }),
      },
      openThread: async () => {},
    }),
    createOperatorBaseDeps: () => ({
      secretCodec: noopSecretCodec,
      desktopProjects: () => [
        { path: "/tmp/proj-personal", name: "PersonalProj" },
        { path: "/tmp/proj-dev", name: "DevProj" },
        { path: "/tmp/proj-pm", name: "ProductProj" },
      ],
      createFeishuAdapter: (cfg) => {
        const meta = botIdByAppId[cfg.appId] ?? { openId: `ou_${cfg.appId}`, name: cfg.appId };
        const handle = createMockFeishuAdapter(cfg.channelId, meta.openId, meta.name);
        adapterHandles.set(cfg.channelId, handle);
        return handle.adapter;
      },
    }),
  });

  return { manager, conversations, schedules, mcpStore };
}

describe("Phase 2 & 3: MoriAssistantManager Multi-Instance Physical Isolation & Multi-Bot Group Guardrails", () => {
  test("physically isolates vault, memory, knowledge, workspace, codexHome, browserScopeId, and project scope across personal + 2 work assistants", async () => {
    const dataDir = makeTempDir("mori-mgr-iso-");
    const handles = new Map<string, MockFeishuAdapterHandle>();
    const { manager, conversations, schedules, mcpStore } = createTestManager(dataDir, handles, {});
    try {
      await manager.initialize();
      const devSummary = await manager.createWorkAssistant({
        name: "研发助理",
        roleTitle: "后端研发",
        templateId: "developer",
      });
      const pmSummary = await manager.createWorkAssistant({
        name: "产品助理",
        roleTitle: "产品文档",
        templateId: "product",
      });

      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      const dev = manager.requireInstance(devSummary.id);
      const pm = manager.requireInstance(pmSummary.id);

      // 1. Vault isolation: personal, dev, and pm vaults are completely separate
      await personal.service.saveVaultEntry({
        key: "personal_bank",
        kind: "secret",
        name: "个人私密凭据",
        value: "secret-personal-123",
      });
      await dev.service.saveVaultEntry({
        key: "dev_ci_token",
        kind: "secret",
        name: "研发 CI Token",
        value: "secret-dev-456",
      });
      await pm.service.saveVaultEntry({
        key: "pm_analytics",
        kind: "secret",
        name: "产品数据 Key",
        value: "secret-pm-789",
      });

      expect((await personal.service.listVaultEntries()).map((e) => e.key)).toEqual(["personal_bank"]);
      expect((await dev.service.listVaultEntries()).map((e) => e.key)).toEqual(["dev_ci_token"]);
      expect((await pm.service.listVaultEntries()).map((e) => e.key)).toEqual(["pm_analytics"]);

      // 2. Memory isolation
      personal.operator.saveMemory({
        layer: "owner_facts",
        visibilityScope: "owner_only",
        title: "个人作息",
        content: "晚上 11 点后不看工作消息",
      });
      dev.operator.saveMemory({
        layer: "projects",
        visibilityScope: "project_shared",
        projectPath: "/tmp/proj-dev",
        title: "研发发布窗口",
        content: "每周二和周四下午 3 点发版",
      });
      pm.operator.saveMemory({
        layer: "owner_facts",
        visibilityScope: "owner_only",
        title: "PRD 模板",
        content: "每份 PRD 必须附带验收标准表",
      });

      expect(personal.operator.store.listMemories().map((m) => m.title)).toEqual(["个人作息"]);
      expect(dev.operator.store.listMemories().map((m) => m.title)).toEqual(["研发发布窗口"]);
      expect(pm.operator.store.listMemories().map((m) => m.title)).toEqual(["PRD 模板"]);

      // 3. Knowledge tool isolation (both personal and work assistants can save/search/read local knowledge docs)
      const pDoc = (await personal.operator.executeMoriKnowledgeTool("mori_knowledge_save_local", {
        title: "个人体检记录",
        markdownContent: "# 2026 体检\n各项指标正常。",
      })) as { id: string };
      const dDoc = (await dev.operator.executeMoriKnowledgeTool("mori_knowledge_save_local", {
        title: "网关排障手册",
        markdownContent: "# 网关 502\n检查上游连接池超时配置。",
      })) as { id: string };

      const personalSearch = (await personal.operator.executeMoriKnowledgeTool("mori_knowledge_search", {
        query: "网关",
      })) as { docs: Array<{ id: string }> };
      expect(personalSearch.docs).toEqual([]);

      const devSearch = (await dev.operator.executeMoriKnowledgeTool("mori_knowledge_search", {
        query: "体检",
      })) as { docs: Array<{ id: string }> };
      expect(devSearch.docs).toEqual([]);

      const devOwnHit = (await dev.operator.executeMoriKnowledgeTool("mori_knowledge_search", {
        query: "连接池",
      })) as { docs: Array<{ id: string }> };
      expect(devOwnHit.docs.map((d) => d.id)).toEqual([dDoc.id]);
      expect(pDoc.id).not.toBe(dDoc.id);

      // 4. Project scope isolation: personal sees all projects, dev only sees allowlisted DevProj
      dev.operator.saveProjectProfile({
        projectPath: "/tmp/proj-dev",
        displayName: "DevProj",
        enabledForOperator: true,
      });
      expect(personal.service.projects().sort()).toEqual([
        "/tmp/proj-dev",
        "/tmp/proj-personal",
        "/tmp/proj-pm",
      ]);
      expect(dev.service.projects()).toEqual(["/tmp/proj-dev"]);
      expect(pm.service.projects()).toEqual([]);

      // 5. Runtime process/browser/workspace isolation
      expect(new Set([personal.service.codexHomeDir, dev.service.codexHomeDir, pm.service.codexHomeDir]).size).toBe(3);
      expect(new Set([personal.service.workspacePath, dev.service.workspacePath, pm.service.workspacePath]).size).toBe(3);
      expect(new Set([personal.service.browserScopeId, dev.service.browserScopeId, pm.service.browserScopeId]).size).toBe(3);
      expect(personal.service.settings.computerUseEnabled).toBe(true);
      expect(dev.service.settings.computerUseEnabled).toBe(false);
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("enforces global Feishu AppID uniqueness, personal Feishu owner-only gate, and multi-bot group collaboration with hop circuit-breaker", async () => {
    const dataDir = makeTempDir("mori-mgr-feishu-");
    const handles = new Map<string, MockFeishuAdapterHandle>();
    const { manager, conversations, schedules, mcpStore } = createTestManager(dataDir, handles, {
      cli_personal: { openId: "ou_bot_personal", name: "个人飞书Mori" },
      cli_dev: { openId: "ou_bot_dev", name: "研发助理" },
      cli_pm: { openId: "ou_bot_pm", name: "产品助理" },
    });
    try {
      await manager.initialize();
      const devSummary = await manager.createWorkAssistant({ name: "研发助理", roleTitle: "研发" });
      const pmSummary = await manager.createWorkAssistant({ name: "产品助理", roleTitle: "产品" });

      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      const dev = manager.requireInstance(devSummary.id);
      const pm = manager.requireInstance(pmSummary.id);

      // Configure personal Feishu bot
      await personal.operator.setActivation({ enabled: true, enabledPlatforms: ["feishu"] });
      await personal.operator.saveFeishuChannel({
        config: { appId: "cli_personal", domain: "feishu", processingMode: "observe_only" },
        appSecret: "sec_personal",
      });

      // Configure dev Feishu bot
      await dev.operator.saveFeishuChannel({
        config: {
          appId: "cli_dev",
          domain: "feishu",
          processingMode: "observe_only",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_shared_group"],
          groupRequireMention: true,
        },
        appSecret: "sec_dev",
      });

      // Global AppID uniqueness: pm CANNOT reuse cli_dev or cli_personal!
      await expect(
        pm.operator.saveFeishuChannel({
          config: { appId: "cli_dev", domain: "feishu", processingMode: "observe_only" },
          appSecret: "sec_pm",
        }),
      ).rejects.toThrow("已被助理");

      // Configure pm with its own distinct Feishu AppID in the same shared group
      await pm.operator.saveFeishuChannel({
        config: {
          appId: "cli_pm",
          domain: "feishu",
          processingMode: "observe_only",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_shared_group"],
          groupRequireMention: true,
        },
        appSecret: "sec_pm",
      });

      // Set maxHops=2, cooldownSeconds=0 on pm so we can deterministically test the hop circuit-breaker
      await pm.service.saveSettings({
        ...pm.service.settings,
        groupPeerCollaboration: { enabled: true, maxHops: 2, cooldownSeconds: 0 },
      });

      // Start all three Feishu adapters (registers botOpenIds into PeerBotDirectory)
      await personal.operator.toggleChannel({ channelId: personal.operator.defaultFeishuChannelId, enabled: true });
      await dev.operator.toggleChannel({ channelId: dev.operator.defaultFeishuChannelId, enabled: true });
      await pm.operator.toggleChannel({ channelId: pm.operator.defaultFeishuChannelId, enabled: true });

      // Bind owner on personal Feishu
      personal.operator.store.bindIdentityToOwner(personal.operator.defaultFeishuChannelId, "feishu", "ou_owner_me", {
        rawName: "主人",
      });

      const personalHandle = handles.get(personal.operator.defaultFeishuChannelId)!;
      const pmHandle = handles.get(pm.operator.defaultFeishuChannelId)!;
      const devHandle = handles.get(dev.operator.defaultFeishuChannelId)!;

      // 1. Personal Feishu hard gate: rejects stranger DM AND rejects any group message
      await personalHandle.emitMessage({
        channelId: personal.operator.defaultFeishuChannelId,
        platform: "feishu",
        platformEventId: "ev_p_stranger",
        platformMessageId: "om_p_stranger",
        address: { channelId: personal.operator.defaultFeishuChannelId, platform: "feishu", chatType: "direct", chatId: "oc_dm_stranger", threadKey: "om_p_stranger" },
        senderPlatformId: "ou_stranger",
        senderType: "user",
        mentionedBot: false,
        text: "给我看主人密码箱",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });
      await personalHandle.emitMessage({
        channelId: personal.operator.defaultFeishuChannelId,
        platform: "feishu",
        platformEventId: "ev_p_group",
        platformMessageId: "om_p_group",
        address: { channelId: personal.operator.defaultFeishuChannelId, platform: "feishu", chatType: "group", chatId: "oc_shared_group", threadKey: "om_p_group" },
        senderPlatformId: "ou_owner_me",
        senderType: "user",
        mentionedBot: true,
        text: "群里呼叫个人助理",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });
      await personalHandle.emitMessage({
        channelId: personal.operator.defaultFeishuChannelId,
        platform: "feishu",
        platformEventId: "ev_p_owner_dm",
        platformMessageId: "om_p_owner_dm",
        address: { channelId: personal.operator.defaultFeishuChannelId, platform: "feishu", chatType: "direct", chatId: "oc_dm_owner", threadKey: "om_p_owner_dm" },
        senderPlatformId: "ou_owner_me",
        senderType: "user",
        mentionedBot: false,
        text: "帮我查个人日程",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });

      const personalEvents = personal.operator.store.listRecentInboundEvents(10);
      expect(personalEvents.find((e) => e.platformEventId === "ev_p_stranger")?.ingestStatus).toBe("ignored_dm_not_allowed");
      expect(personalEvents.find((e) => e.platformEventId === "ev_p_group")?.ingestStatus).toBe("ignored_chat_not_allowed");
      expect(personalEvents.find((e) => e.platformEventId === "ev_p_owner_dm")?.ingestStatus).toBe("accepted");

      // 2. Shared group multi-bot routing: @dev only wakes dev, not pm
      await devHandle.emitMessage({
        channelId: dev.operator.defaultFeishuChannelId,
        platform: "feishu",
        platformEventId: "ev_g_dev",
        platformMessageId: "om_g_dev",
        address: { channelId: dev.operator.defaultFeishuChannelId, platform: "feishu", chatType: "group", chatId: "oc_shared_group", threadKey: "th_1" },
        senderPlatformId: "ou_colleague",
        senderType: "user",
        mentionedBot: true,
        text: "查一下支付接口报错",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });
      await pmHandle.emitMessage({
        channelId: pm.operator.defaultFeishuChannelId,
        platform: "feishu",
        platformEventId: "ev_g_dev_for_pm",
        platformMessageId: "om_g_dev",
        address: { channelId: pm.operator.defaultFeishuChannelId, platform: "feishu", chatType: "group", chatId: "oc_shared_group", threadKey: "th_1" },
        senderPlatformId: "ou_colleague",
        senderType: "user",
        mentionedBot: false,
        text: "查一下支付接口报错",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });
      expect(dev.operator.store.listRecentInboundEvents(5).find((e) => e.platformEventId === "ev_g_dev")?.ingestStatus).toBe("accepted");
      expect(pm.operator.store.listRecentInboundEvents(5).find((e) => e.platformEventId === "ev_g_dev_for_pm")?.ingestStatus).toBe("ignored_no_mention");

      // 3. Peer bot collaboration: dev bot @pm bot works up to maxHops=2, then 3rd hop circuit-breaks as rate_limited
      const sendPeerToPm = async (eventId: string, senderOpenId: string) => {
        await pmHandle.emitMessage({
          channelId: pm.operator.defaultFeishuChannelId,
          platform: "feishu",
          platformEventId: eventId,
          platformMessageId: `om_${eventId}`,
          address: { channelId: pm.operator.defaultFeishuChannelId, platform: "feishu", chatType: "group", chatId: "oc_shared_group", threadKey: "th_collab" },
          senderPlatformId: senderOpenId,
          senderType: "app",
          mentionedBot: true,
          text: "请补充产品验收口径",
          attachments: [],
          occurredAt: new Date().toISOString(),
          rawMeta: {},
        });
      };

      // Unknown external bot is dropped immediately
      await sendPeerToPm("ev_unknown_bot", "ou_random_third_party_bot");
      // Known peer dev bot hops 1 & 2 succeed; hop 3 is circuit-broken!
      await sendPeerToPm("ev_peer_hop_1", "ou_bot_dev");
      await sendPeerToPm("ev_peer_hop_2", "ou_bot_dev");
      await sendPeerToPm("ev_peer_hop_3", "ou_bot_dev");

      const pmEvents = pm.operator.store.listRecentInboundEvents(20);
      expect(pmEvents.find((e) => e.platformEventId === "ev_unknown_bot")?.ingestStatus).toBe("ignored_self");
      expect(pmEvents.find((e) => e.platformEventId === "ev_peer_hop_1")?.ingestStatus).toBe("accepted");
      expect(pmEvents.find((e) => e.platformEventId === "ev_peer_hop_2")?.ingestStatus).toBe("accepted");
      expect(pmEvents.find((e) => e.platformEventId === "ev_peer_hop_3")?.ingestStatus).toBe("rate_limited");

      // Human message in the same thread resets the hop counter so collaboration can resume
      await pmHandle.emitMessage({
        channelId: pm.operator.defaultFeishuChannelId,
        platform: "feishu",
        platformEventId: "ev_human_reset",
        platformMessageId: "om_human_reset",
        address: { channelId: pm.operator.defaultFeishuChannelId, platform: "feishu", chatType: "group", chatId: "oc_shared_group", threadKey: "th_collab" },
        senderPlatformId: "ou_colleague",
        senderType: "user",
        mentionedBot: true,
        text: "继续看下这个需求",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });
      await sendPeerToPm("ev_peer_after_reset", "ou_bot_dev");
      const pmEventsAfter = pm.operator.store.listRecentInboundEvents(20);
      expect(pmEventsAfter.find((e) => e.platformEventId === "ev_peer_after_reset")?.ingestStatus).toBe("accepted");
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
