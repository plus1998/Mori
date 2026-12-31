import { FirstRunStore } from "../src/main/first-run-store";
import { readFeishuRooms } from "../src/main/feishu-rooms";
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
import { MoriAssistantService } from "../src/main/mori-assistant-service";
import { MORI_ASSISTANT_CHANNELS } from "../src/shared/mori-assistant";
import { DEFAULT_OPERATOR_POLICY_BUNDLE } from "../src/shared/im-operator";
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
  withProvider = false,
  ownerDesktop: Pick<import("../src/main/mori-assistant-manager").MoriAssistantManagerDeps, "ipcMain"|"isOwnerDesktopFrame"|"broadcastPendingActivityChanged"|"initialPersonalName"> = {},
) {
  const convDb = new DatabaseSync(path.join(dataDir, "conversations.sqlite"));
  const conversations = new ConversationStore(convDb);
  conversations.initialize();
  const schedules = new SchedulingStore(path.join(dataDir, "schedules.sqlite"));
  const mcpStore = new McpStore(new DatabaseSync(path.join(dataDir, "mcp.sqlite")));
  mcpStore.initialize();

  const selectedSessions: Array<{ assistantId: string; threadId: string }> = [];
  const dismissedNotices: Array<{ id: number; threadId: string; kind: string }> = [];
  const manager = new MoriAssistantManager({
    ...ownerDesktop,
    dataDir,
    personalWorkspaceDir: path.join(dataDir, "personal-workspace"),
    mcpStore,
    idleReleaseMs: 0,
    personalHostExtras: {
      showMain: async () => {},
      onNoticeDismissed: (notice) => {
        dismissedNotices.push({ id: notice.id, threadId: notice.threadId, kind: notice.kind });
      },
      onSessionSelected: (assistantId, threadId) => {
        selectedSessions.push({ assistantId, threadId });
      },
    },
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
      assistantGrok: { env: async () => ({}) },
      assistantAgy: { validate: async () => {}, launch: async () => { throw new Error("unexpected launch"); } },
      executable: () => withProvider ? "codex" : undefined,
      resolveSystemProxy: async () => ({ mode: "direct" }),
      invoke: async (channel, args) => {
        if (channel !== "thread:start") return {};
        const input = args[0] as import("../src/shared/ipc").ThreadStartRequest;
        const thread = {
          id: "work-test", title: "测试构建", prompt: input.prompt, workspacePath: input.workspacePath,
          coreKind: "codex" as const, status: "running" as const, message: "",
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          workLocation: { mode: input.developmentMode ?? "direct" },
        };
        conversations.saveThread(thread);
        conversations.saveThreadWorkLocation(thread.id, thread.workLocation);
        return { thread };
      },
      defaultRuntimeConfig: () => ({}) as never,
      modelSettings: () => ({}),
      manageModels: async () => ({}),
      defaultScheduleProfile: () => ({ coreKind: "codex", runtimeConfig: {} as never }),
      customProviders: () => withProvider ? [{ id: "test", name: "Test", models: [] }] : [],
      prepareCustomProvider: async () => {
        if (withProvider) return { providerId: "test", apiCompat: "anthropic", gatewayBaseUrl: "http://127.0.0.1:1" };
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

async function configureVerifiedTestOwner(operator:import("../src/main/operator-host").OperatorHost,chatId:string,userId="owner"){
  await operator.saveFeishuChannel({config:{appId:`cli_fixture_${Date.now()}_${Math.random().toString(16).slice(2)}`,processingMode:"active",
    groupScopeMode:"allowlist",allowedChatIds:[chatId],groupRequireMention:false,directMessageMode:"owner_only"},appSecret:"test"});
  await operator.toggleChannel({channelId:operator.defaultFeishuChannelId,enabled:true});
  operator.store.bindIdentityToOwner(operator.defaultFeishuChannelId,"feishu",userId,{rawName:"主人"});
  return operator.store.findPrincipalByIdentity(operator.defaultFeishuChannelId,userId)!;
}
test("verified fresh first-run initializes matching Bud registry/service without enabling or connecting anything",async()=>{
  const dataDir=makeTempDir("mori-first-run-manager-");
  const guide=new FirstRunStore(dataDir);
  const handles=new Map<string,MockFeishuAdapterHandle>();
  const {manager}=createTestManager(dataDir,handles,{},false,{initialPersonalName:guide.initialPersonalName!});
  try {
    await manager.initialize();
    expect(manager.registry.get(PERSONAL_ASSISTANT_ID)?.name).toBe("Bud");
    expect(manager.personal.service.settings.name).toBe("Bud");
    expect(manager.personal.service.settings.enabled).toBeFalse();
    expect(manager.personal.service.settings.wechatEnabled).toBeFalse();
    expect(manager.personal.service.settings.accountIds).toEqual([]);
    expect(handles.size).toBe(0);
    expect(guide.get()).toEqual({software:"pending",assistant:"pending"});
    expect(manager.personal.service.store.state.sessions).toEqual([]);
  } finally {await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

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
      personal.operator.saveMemory("owner", {
        type: "preference",
        visibilityScope: "owner_only",
        title: "个人作息",
        content: "晚上 11 点后不看工作消息",
      });
      dev.operator.saveMemory("owner", {
        type: "fact",
        visibilityScope: "project_shared",
        projectPath: "/tmp/proj-dev",
        title: "研发发布窗口",
        content: "每周二和周四下午 3 点发版",
      });
      pm.operator.saveMemory("owner", {
        type: "preference",
        visibilityScope: "owner_only",
        title: "PRD 模板",
        content: "每份 PRD 必须附带验收标准表",
      });

      expect(personal.operator.store.listMemories().map((m) => m.title)).toEqual(["个人作息"]);
      expect(dev.operator.store.listMemories().map((m) => m.title)).toEqual(["研发发布窗口"]);
      expect(pm.operator.store.listMemories().map((m) => m.title)).toEqual(["PRD 模板"]);

      const threadId = "task-without-dispatch-row";
      const state = dev.service.store.state;
      state.taskIds.push(threadId);
      const deliver = () => manager.executeWorkAgentBridgeTool({
        threadId, name: "operator_deliver", workspacePath: "/tmp/proj-dev",
        args: {
          technicalSummary: "done", taskRequester: "owner",
          memoryProposals: [{ type: "fact", title: "任务提议", content: "按周发布" }],
        },
      });
      expect(await deliver()).toMatchObject({ rejectedProposals: [{ error: expect.stringContaining("发起人") }] });
      const sender = { channelId: "feishu:work", senderPlatformId: "ou_old_owner" };
      state.taskRequesters = { [threadId]: sender };
      dev.operator.store.bindIdentityToOwner(sender.channelId, "feishu", sender.senderPlatformId);
      dev.operator.store.unbindIdentityFromOwner(sender.channelId, sender.senderPlatformId, "guest");
      expect(await deliver()).toMatchObject({ rejectedProposals: [{ error: expect.stringContaining("访客") }] });
      expect(dev.operator.store.listMemories()).toHaveLength(1);
      state.taskRequesters[threadId] = "owner";
      expect(await deliver()).toMatchObject({ autoArchivedMemories: [{ title: "任务提议" }] });
      expect(dev.operator.store.listMemories()).toHaveLength(2);
      expect(personal.operator.store.listMemories()).toHaveLength(1);

      // 3. Knowledge tool isolation (both personal and work assistants can save/search/read local knowledge docs)
      const pDoc = (await personal.operator.executeMoriKnowledgeTool("owner", "mori_knowledge_save_local", {
        title: "个人体检记录",
        markdownContent: "# 2026 体检\n各项指标正常。",
      })) as { id: string };
      const dDoc = (await dev.operator.executeMoriKnowledgeTool("owner", "mori_knowledge_save_local", {
        title: "网关排障手册",
        markdownContent: "# 网关 502\n检查上游连接池超时配置。",
      })) as { id: string };

      const personalSearch = (await personal.operator.executeMoriKnowledgeTool(
        "owner",
        "mori_knowledge_search",
        {
          query: "网关",
        },
      )) as { docs: Array<{ id: string }> };
      expect(personalSearch.docs).toEqual([]);

      const devSearch = (await dev.operator.executeMoriKnowledgeTool("owner", "mori_knowledge_search", {
        query: "体检",
      })) as { docs: Array<{ id: string }> };
      expect(devSearch.docs).toEqual([]);

      const devOwnHit = (await dev.operator.executeMoriKnowledgeTool("owner", "mori_knowledge_search", {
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

  test("enforces global Feishu AppID uniqueness, personal Feishu owner-only gate, and multi-bot group identity isolation without free-text bot instruction execution", async () => {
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
        accountMode: "manual",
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

      await Bun.sleep(20);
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
      await Bun.sleep(20);
      expect(dev.operator.store.listRecentInboundEvents(5).find((e) => e.platformEventId === "ev_g_dev")?.ingestStatus).toBe("accepted");
      expect(pm.operator.store.listRecentInboundEvents(5).find((e) => e.platformEventId === "ev_g_dev_for_pm")?.ingestStatus).toBe("ignored_no_mention");

      // The same account can be the owner of just one assistant in a shared group.
      const channel = dev.operator.defaultFeishuChannelId;
      dev.operator.store.bindIdentityToOwner(channel, "feishu", "ou_other_owner", { rawName: "林深" });
      dev.operator.store.bindIdentityToOwner(channel, "feishu", "ou_colleague", { rawName: "陈晨" });
      const ownerRoom = readFeishuRooms(dev, [pm, dev], "oc_shared_group");
      expect(ownerRoom.posts[0]).toMatchObject({ sender: "陈晨", isOwner: true });
      expect(ownerRoom.groups[0]).toMatchObject({ preview: "陈晨 · 查一下支付接口报错", previewOwner: true });
      expect(readFeishuRooms(pm, [pm, dev], "oc_shared_group").posts[0]?.isOwner).toBeUndefined();
      dev.operator.store.unbindIdentityFromOwner(channel, "ou_colleague");
      const unbound = readFeishuRooms(dev, [dev, pm], "oc_shared_group");
      expect(unbound.posts[0]?.sender).toBe("陈晨");
      expect(unbound.posts[0]?.isOwner).toBeUndefined();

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
      expect(pmEvents.find((e) => e.platformEventId === "ev_peer_hop_1")?.ingestStatus).toBe("ignored_self");
      expect(pmEvents.find((e) => e.platformEventId === "ev_peer_hop_2")?.ingestStatus).toBe("ignored_self");
      expect(pmEvents.find((e) => e.platformEventId === "ev_peer_hop_3")?.ingestStatus).toBe("ignored_self");

      const room = () => readFeishuRooms(dev, [dev, pm, personal], "oc_shared_group");
      expect(() => readFeishuRooms(personal, [dev, personal])).toThrow(/工作助理/);
      dev.operator.store.recordOutboundMessage({
        channelId: dev.operator.defaultFeishuChannelId, platformMessageId: "om_ev_peer_hop_1",
        chatId: "oc_shared_group", chatType: "group", contentPreview: "请补充产品验收口径", replyToMessageId: "om_g_dev",
      });
      for (const [chatId,chatType] of [["oc_shared_group","direct"],["oc_forbidden","group"]] as const) {
        pm.operator.store.recordOutboundMessage({
          channelId: pm.operator.defaultFeishuChannelId, platformMessageId: "private-" + chatId,
          chatId, chatType, contentPreview: "不可见消息",
        });
      }
      const view = room();
      expect(view.groups.map(g => g.chatId)).toEqual(["oc_shared_group"]);
      expect(view.posts.filter(m => m.id === "om_g_dev")).toHaveLength(1);
      expect(view.posts.find(m=>m.id==="om_g_dev")?.responses.map(r=>r.assistantId)).toEqual([dev.id]);
      expect(view.posts.find(m=>m.id==="om_ev_peer_hop_1")).toMatchObject({
        assistantId: dev.id, sent:true, replyTo:"om_g_dev", responses:[],
      });
      expect(view.posts.find(m=>m.id==="om_ev_peer_hop_2")?.text).toBe("请补充产品验收口径");
      expect(view.posts.find(m=>m.id==="om_ev_peer_hop_3")?.responses).toEqual([]);
      expect(JSON.stringify(view)).not.toContain("不可见消息");
      expect(JSON.stringify(view)).not.toContain("om_p_group");
      dev.operator.store.markOutboundMessageRecalled(dev.operator.defaultFeishuChannelId,"om_ev_peer_hop_1");
      expect(room().posts.find(m=>m.id==="om_ev_peer_hop_1")?.text).toBe("消息已撤回");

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
      expect(pmEventsAfter.find((e) => e.platformEventId === "ev_peer_after_reset")?.ingestStatus).toBe("ignored_self");
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

test("work assistant must choose whether to isolate each new task", async () => {
  const dataDir = makeTempDir("mori-work-mode-");
  const { manager, conversations } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const { id } = await manager.createWorkAssistant({ name: "构建助理", roleTitle: "研发" });
    const { operator, service } = manager.requireInstance(id);
    const projectPath = "/tmp/proj-dev";
    operator.saveProjectProfile({ projectPath, displayName: "Dev", enabledForOperator: true, useWorktreeForIm: true });
    const schema = service["assistantTools"]().tools.find(t => t.name === "mori_start_task")?.inputSchema;
    expect(schema?.required).toContain("useWorktree");
    const start = (args: Record<string, unknown>) => service["callTool"]("mori_start_task", {
      projectPath, prompt: "检查当前改动", ...args,
    }, "call-mode", new AbortController().signal);
    await expect(start({})).rejects.toThrow(/隔离|工作树|useWorktree/);
    await expect(start({useWorktree:true})).rejects.toThrow(/话题/);
    await expect(start({useWorktree:false})).rejects.toThrow(/话题/);
    expect(conversations.getThread("work-test")).toBeFalsy();
  } finally {
    await manager.close();
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
});

test("work task dispatch binds to the selected item, obeys project scope and receives Agent events", async () => {
  const dataDir = makeTempDir("mori-work-events-");
  const { manager, conversations } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const { id } = await manager.createWorkAssistant({ name: "构建助理", roleTitle: "研发" });
    const { operator, service } = manager.requireInstance(id);
    const item = operator.saveWorkItem({ title: "核实构建" });
    const start = (workItemId: string) => service["callTool"]("mori_start_task", {
      projectPath: "/tmp/proj-dev", prompt: "检查构建", workItemId, useWorktree: true,
    }, "call-1", new AbortController().signal);
    await expect(start(item.code)).rejects.toThrow(/未授权/);
    operator.saveProjectProfile({ projectPath: "/tmp/proj-dev", displayName: "Dev", enabledForOperator: true, useWorktreeForIm: false });
    await expect(start("W-999")).rejects.toThrow(/话题/);
    await expect(start(item.code)).rejects.toThrow(/话题/);
    expect(conversations.getThread("work-test")).toBeFalsy();
    expect(operator.listWorkItems()).toHaveLength(1);
    expect(operator.listWorkItems()[0]?.status).not.toBe("waiting_agent");
    expect(manager.requireInstance("personal").operator.listWorkItems()).toHaveLength(0);
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("custom work assistant keeps its nickname, avatar, independent role and instructions", async () => {
  const dataDir = makeTempDir("mori-work-identity-");
  const { manager } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const avatar = { petKey: "builtin:mori", animation: "idle" as const, frame: 0, zoom: 1.3 };
    const input = { name:"林舟", roleTitle:"客户成功经理", description:"负责客户回访", instructions:"先确认影响范围", avatar };
    const created = await manager.createWorkAssistant(input);
    expect(created.avatar).toEqual(avatar);
    expect(manager.requireInstance(created.id).service.settings).toMatchObject({
      name: input.name, roleTitle: input.roleTitle, roleDescription: input.description, instructions: input.instructions, avatar,
    });
    await expect(manager.createWorkAssistant({...input,avatar:{...avatar,zoom:100}})).rejects.toThrow(/头像/);
    expect(manager.listSummaries().filter(a=>a.name==="林舟")).toHaveLength(1);
  } finally {
    await manager.close();
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
});

test("work portrait uploads stay with the selected assistant across edits, restarts and reset", async () => {
  // Synthetic 128×128 PNGs. No user image, pet library or external image host is involved.
  const first = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACAAQAAAADrRVxmAAAAGUlEQVR42mNgGAWjYBSMglEwCkbBKKAvAAAIgAABw1fMHQAAAABJRU5ErkJggg==";
  const second = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACAAQAAAADrRVxmAAAAH0lEQVR42mP4jwYYRgVGBUYFRgVGBUYFRgVGBWgrAAAEoPhqTu77DgAAAABJRU5ErkJggg==";
  const dataDir = makeTempDir("mori-work-avatar-");
  let { manager } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const a = await manager.createWorkAssistant({ name: "Kai A", avatar: first });
    const b = await manager.createWorkAssistant({ name: "Kai B", avatar: second });
    const portrait = (id: string) => manager.listSummaries().find((item) => item.id === id)?.avatar;
    expect(portrait(a.id)).toBe(first);
    expect(portrait(b.id)).toBe(second);
    const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID).service;
    await expect(personal.saveSettings({ ...personal.settings, avatar: first })).rejects.toThrow(/头像/);
    await personal.saveSettings({ ...personal.settings, accountMode: "manual", avatar: "builtin:shroom" });
    expect(portrait(PERSONAL_ASSISTANT_ID)).toBe("builtin:shroom");
    await personal.saveSettings({ ...personal.settings, accountMode: "manual", avatar: "builtin:bud" });
    expect(portrait(PERSONAL_ASSISTANT_ID)).toBe("builtin:bud");
    await personal.saveSettings({ ...personal.settings, accountMode: "manual", avatar: null });
    expect(portrait(PERSONAL_ASSISTANT_ID)).toBeNull();
    const change = async (id: string, avatar: string | null) => {
      const { service } = manager.requireInstance(id);
      return service.saveSettings({ ...service.settings, accountMode: "manual", avatar });
    };
    for (const invalid of ["https://invalid.test/avatar.png", "data:image/png;base64,incomplete", first.slice(0, -8),
      "data:image/png;base64," + "0".repeat(100_000)]) {
      await expect(change(a.id, invalid)).rejects.toThrow(/头像/);
    }
    expect(portrait(a.id)).toBe(first);
    await change(b.id, first);
    await change(a.id, second);
    await manager.close();
    ({ manager } = createTestManager(dataDir, new Map(), {}));
    await manager.initialize();
    expect(portrait(a.id)).toBe(second);
    expect(portrait(b.id)).toBe(first);
    await change(a.id, null);
    expect(portrait(a.id)).toBeNull();
    expect(portrait(b.id)).toBe(first);
    expect(portrait(PERSONAL_ASSISTANT_ID)).toBeNull();
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("工作助理收到单独的飞书 @ 时要求回复，引用及免回复指令分别处理", async () => {
  const dataDir = makeTempDir("mori-feishu-mention-");
  const { manager } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const { id } = await manager.createWorkAssistant({ name: "工作助理", roleTitle: "研发" });
    const { service, operator } = manager.requireInstance(id);
    Object.assign(service.settings, { enabled: true, agent: "antigravity" });
    const channelId = operator.defaultFeishuChannelId;
    const owner=await configureVerifiedTestOwner(operator,"oc_chat");
    const run = operator["deps"].runOwnerOperator!;
    const received: Array<{ prompt: string; required?: boolean; chooses?:true; noReply?:true; candidates?: string[]; ambientReview?:true }> = [];
    service.send = async (prompt, source, _id, _images, options) => {
      expect(source).toBe("feishu");
      expect(options?.imMeta?.senderIsOwner).toBe(true);
      received.push({ prompt: String(prompt), required: options?.imMeta?.requireFeishuReply,chooses:options?.imMeta?.agentChoosesReply,noReply:options?.imMeta?.explicitNoFeishuReply, ambientReview:options?.imMeta?.ambientReview, candidates: options?.imMeta?.mentionCandidateIds });
    };
    service.getRunAnswerText = () => "ok";
    const receive = (text: string, rawMeta = {}, ambientReview=false) => run({
      ...(ambientReview?{ambientReview:true,ambientContext:"同一请求人的已验证上下文"}:{}),
      batch: { id: "batch", combinedText: text, attachments: [], eventIds: [], createdAt: new Date().toISOString() },
      triageRun: { state: { recalledMemories: [], recalledKnowledge: [] } },
      message: {
        channelId, platform: "feishu", platformMessageId: "om_ping",
        address: { channelId, platform: "feishu", chatType: "group", chatId: "oc_chat" },
        senderPlatformId: "owner", mentionedBot: !ambientReview, text, attachments: [], rawMeta,
      },
      principal: owner,
    } as unknown as Parameters<typeof run>[0]);
    const discussion = (id: string, text: string) => ({
      channelId, platform: "feishu" as const, platformEventId: id, platformMessageId: id,
      address: { channelId, platform: "feishu" as const, chatType: "group" as const, chatId: "oc_chat", threadKey: id },
      senderPlatformId: "colleague", mentionedBot: false, text, attachments: [], rawMeta: {}, occurredAt: new Date().toISOString(),
    });
    operator.store.recordInboundEvent(discussion("om_prev", "活动页访问超时"), "ignored_no_mention");
    operator.store.recordInboundEvent(discussion("om_more", "付款页也访问超时"), "ignored_no_mention");
    operator.store.recordInboundEvent(discussion("om_denied", "不应出现的消息"), "ignored_chat_not_allowed");
    operator.store.recordInboundEvent(discussion("om_recent", "域名昨天刚切换"), "accepted");
    await receive("");
    await receive("", { quotedMessageId: "om_previous", quotedText: "无需回复" });
    await receive("仅记录，不用在飞书回复");
    await receive("卡了吗");
    await receive("也检查这一项",{},true);
    expect(received.map(entry => entry.required)).toEqual([false,false,false,false,false]);
    expect(received.every(entry=>entry.chooses)).toBe(true);
    expect(received.map(entry=>entry.noReply)).toEqual([undefined,undefined,true,undefined,undefined]);
    expect(received[4]?.ambientReview).toBe(true);
    expect(received[4]?.prompt).toContain("直接安静结束");
    expect(received[4]?.prompt).toContain("同一请求人的已验证上下文");
    expect(received[4]?.prompt).not.toContain("活动页访问超时");
    expect(received[4]?.candidates).toBeUndefined();
    expect(received[2]?.prompt).not.toContain("progressOnly=true");
    expect(received[2]?.prompt).toContain('"requireFeishuReply":false');
    expect(received[3]?.prompt).toContain('"requireFeishuReply":false');
    expect(received[3]?.prompt).toContain("你决定本轮是否需要回复");
    expect(received[3]?.prompt).toContain("影响结论的重要风险和未验证范围可在同一份正文中简短说明");
    expect(received[3]?.prompt).toContain("由你判断是否另行回报");
    expect(received[3]?.prompt).toContain('"platformMessageId":"om_ping"');
    expect(received[3]?.prompt).not.toContain("progressOnly=true");
    expect(received[3]?.prompt).not.toContain("回复要求");
    expect(received[0]?.prompt).toContain("仅收到 @ 提及");
    expect(received[0]?.prompt).toContain("mori_im_acknowledge_messages");
    expect(received[0]?.candidates?.sort()).toEqual(["om_more", "om_prev","om_recent"]);
    expect(received[0]?.prompt).toContain("活动页访问超时");
    expect(received[0]?.prompt).toContain("域名昨天刚切换");
    expect(received[0]?.prompt).not.toContain("不应出现的消息");
    expect(received[0]?.prompt).toContain("能判断就直接简明回答");
    expect(received[1]?.prompt).not.toContain("仅收到 @ 提及");
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("positive JEV short answer retains the entire latest verified question in Main's new decision prompt",async()=>{
  const dataDir=makeTempDir("mori-jev-main-choice-");
  const {manager}=createTestManager(dataDir,new Map(),{});
  try{
    await manager.initialize();
    const {id}=await manager.createWorkAssistant({name:"工作助理",roleTitle:"研发"});
    const {service,operator}=manager.requireInstance(id);
    Object.assign(service.settings,{enabled:true,agent:"antigravity"});
    const chatId="oc_choice",channelId=operator.defaultFeishuChannelId;
    await configureVerifiedTestOwner(operator,chatId);
    const longQuestion="合成项目背景："+"队列分离后的任务账本一致性。".repeat(150)+"\n方案 A 保持原账本。方案 B 拆成独立队列。你选择方案 A 还是方案 B？";
    expect(longQuestion.length).toBeGreaterThan(1748);
    const jevInputs:Array<{message:string;context:string}>=[];
    operator["deps"].resolveTriageModelRoute=()=>({kind:"system_one",modelId:"jev-latest",provider:{id:"prov_jev",name:"synthetic",baseUrl:"https://fixture.invalid",requestPath:"",version:"v1",apiCompat:"system_one",apiKey:"fixture",enabled:true,defaultModel:"jev-latest",authMethod:"api_key",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}});
    operator["deps"].triageFetcher=(async(_url,init)=>{
      const {state}=JSON.parse(String(init?.body));jevInputs.push(state);
      const related=state.message==="B"&&state.context.includes(longQuestion)?0.99:0.01;
      return Response.json({answers:{attention:{type:"choice",choice:related>0.5?"engage":"ignore",confidence:Math.max(related,1-related),probabilities:{engage:related,ignore:1-related}},risk:{type:"noul",noul:0.01}}});
    }) as typeof fetch;
    operator.publishPolicy({bundle:{...DEFAULT_OPERATOR_POLICY_BUNDLE,triageModel:{providerId:"prov_jev",modelId:"jev-latest",candidateModelId:"cand_jev"},flowControl:{...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,maxTriageConcurrency:4,debounceWindowMs:0}},requireTriageModel:true});
    const mainPrompts:Array<{prompt:string;required?:boolean;ambientReview?:boolean;messageId?:string}>=[];
    service.send=async(prompt,_source,_command,_images,options)=>{
      const meta=options?.imMeta!;
      mainPrompts.push({prompt:String(prompt),required:meta.requireFeishuReply,ambientReview:meta.ambientReview,messageId:meta.platformMessageId});
      await operator.executeMoriImTool("mori_im_send_message",{channelId,chatId,chatType:"group",replyToMessageId:meta.platformMessageId,text:meta.platformMessageId==="om_choose"?longQuestion:"按 B 开始。"},meta,options?.topicAuthority);
    };
    service.getRunAnswerText=()=>"ok";
    const msg=(id:string,text:string,mentionedBot:boolean,sender="owner"):NormalizedInboundMessage=>({channelId,platform:"feishu",platformEventId:"evt_"+id,platformMessageId:id,
      address:{channelId,platform:"feishu",chatType:"group",chatId,threadKey:id,replyToMessageId:id},senderPlatformId:sender,senderType:"user",mentionedBot,text,attachments:[],rawMeta:{senderType:"user",messageType:"text",inThread:false},occurredAt:new Date().toISOString()});
    const receive=async(m:NormalizedInboundMessage)=>{
      await operator.handleInboundMessage(m);
      for(let i=0;i<1000;i++){
        const row=operator.store.findInboundEventByPlatformMessageId(channelId,m.platformMessageId);
        const batch=row?.batchId&&operator.store.getMessageBatch(row.batchId);
        if(batch&&["replied","ignored","failed"].includes(batch.status))return batch;
        await Bun.sleep(5);
      }
      throw Error("fixture message did not settle");
    };
    expect((await receive(msg("om_choose","给出备选方案",true))).status).toBe("replied");
    const question=operator.store.listRecentOutboundMessages({channelId,chatId}).find(out=>out.replyToMessageId==="om_choose")!;
    expect(question.contentPreview.length).toBe(1200);
    expect(question.contentPreview).not.toContain("你选择方案 A 还是方案 B？");
    expect(operator.store.workGroupSentText(question)).toBe(longQuestion);
    await Bun.sleep(5);
    expect((await receive(msg("om_B_short","B",false))).status).toBe("replied");
    expect(jevInputs.at(-1)?.context).toContain(longQuestion);
    expect(mainPrompts.at(-1)).toMatchObject({required:false,messageId:"om_B_short"});
    expect(mainPrompts.at(-1)?.ambientReview).toBeUndefined();
    expect(mainPrompts.at(-1)?.prompt).toContain(longQuestion);
    expect(mainPrompts.at(-1)?.prompt).toContain("不是新的执行授权");
    expect(mainPrompts.at(-1)?.prompt).toContain("主人最新消息内容：\nB");
    // A different sender must not have the owner's full exchange copied to JEV.
    const other=await receive(msg("om_foreign_B","B",false,"other"));
    expect(other.status).not.toBe("replied");
    expect(mainPrompts.some(x=>x.messageId==="om_foreign_B")).toBe(false);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("飞书截图和追问分批到达时，按原消息 ID 下载同一发件人、同一话题的图片", async () => {
  const dataDir = makeTempDir("mori-feishu-picture-");
  const { manager } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const {id}=await manager.createWorkAssistant({name:"截图助理",roleTitle:"研发"});
    const {service,operator}=manager.requireInstance(id);
    Object.assign(service.settings, { enabled: true, agent: "antigravity" });
    const channelId = operator.defaultFeishuChannelId;
    const owner=await configureVerifiedTestOwner(operator,"oc_chat");
    const message: NormalizedInboundMessage = {
      channelId, platform: "feishu", platformEventId: "ev_question", platformMessageId: "om_question",
      address: { channelId, platform: "feishu", chatType: "group", chatId: "oc_chat", threadKey: "topic", inThread: true },
      senderPlatformId: "owner", mentionedBot: true, text: "看下前面的截图", attachments: [],
      occurredAt: new Date().toISOString(), rawMeta: { threadId: "topic" },
    };
    for (const [id, sender, thread] of [["photo", "owner", "topic"], ["other", "other", "topic"], ["another", "owner", "elsewhere"]] as const) {
      operator.store.recordInboundEvent({
        ...message, platformEventId: "ev_" + id, platformMessageId: "om_" + id, text: "",
        senderPlatformId: sender, rawMeta: { threadId: thread },
        attachments: [{ kind: "image", platformFileKey: "img_" + id }],
      }, "accepted");
    }
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC", "base64");
    const downloads: string[][] = [];
    operator.downloadInboundImage = async (...args) => {
      downloads.push(args);
      return { bytes: png };
    };
    const sent: Array<{ prompt: string; attachments: string[]; context: string[] }> = [];
    service.send = async (prompt, source, _id, images, options) => {
      expect(source).toBe("feishu");
      sent.push({
        prompt: String(prompt),
        attachments: (images ?? []).map(image => image.path),
        context: (options?.contextImages ?? []).map(image => image.path),
      });
    };
    service.getRunAnswerText = () => "ok";
    const run = operator["deps"].runOwnerOperator!;
    const input = {
      batch: { id: "batch", combinedText: message.text, attachments: [], eventIds: [], createdAt: new Date().toISOString() },
      triageRun: { state: { recalledMemories: [], recalledKnowledge: [] } },
      message,
      principal: owner,
    } as unknown as Parameters<typeof run>[0];
    await run(input);
    expect(downloads).toEqual([[channelId, "om_photo", "img_photo"]]);
    expect(sent[0]?.prompt).toContain("先前的消息（msg=om_photo）");
    expect(sent[0]?.attachments).toEqual([]);
    expect(fs.readFileSync(sent[0]!.context[0]!)).toEqual(png);

    message.text = "我们的业务你记住了吗";
    input.batch.combinedText = message.text;
    await run(input);
    // The latest same-sender evidence is available without the old image keyword.
    expect(downloads).toEqual([[channelId,"om_photo","img_photo"],[channelId,"om_photo","img_photo"]]);
    expect(sent[1]?.prompt).toContain("先前的消息（msg=om_photo）");
    expect(sent[1]?.attachments).toEqual([]);
    expect(fs.readFileSync(sent[1]!.context[0]!)).toEqual(png);

    input.batch.attachments = [{ kind: "image", platformFileKey: "img_new" }];
    await run(input);
    expect(downloads.slice(2)).toEqual([[channelId, "om_question", "img_new"]]);
    expect(sent[2]?.prompt).not.toContain("先前的消息");
    expect(sent[2]?.attachments).toHaveLength(1);
    expect(fs.readFileSync(sent[2]!.attachments[0]!)).toEqual(png);
    expect(sent[2]?.context).toEqual([]);

    // Non-image attachments (file / audio / video) are NOT auto-downloaded; metadata is exposed so the AI downloads on demand via mori_im_download_file
    const downloadedFiles: string[] = [];
    operator.downloadInboundFile = async (_ch, msgId, key) => {
      downloadedFiles.push(`${msgId}:${key}`);
      throw new Error("should not auto-download");
    };
    message.text = "";
    input.batch.combinedText = "";
    input.batch.attachments = [
      { kind: "file", platformMessageId: "om_file_1", platformFileKey: "file_pdf", fileName: "需求.pdf" },
      { kind: "audio", platformMessageId: "om_audio_1", platformFileKey: "audio_1" },
      { kind: "video", platformMessageId: "om_video_1", platformFileKey: "video_1", fileName: "录屏.mp4" },
    ];
    await run(input);
    expect(downloadedFiles).toEqual([]);
    expect(sent[3]?.prompt).toContain("待按需下载的飞书文件「需求.pdf」");
    expect(sent[3]?.prompt).toContain('messageId="om_file_1"');
    expect(sent[3]?.prompt).toContain('fileKey="file_pdf"');
    expect(sent[3]?.prompt).toContain("待按需下载的飞书语音");
    expect(sent[3]?.prompt).toContain('fileKey="audio_1"');
    expect(sent[3]?.prompt).toContain("待按需下载的飞书视频「录屏.mp4」");
    expect(sent[3]?.prompt).toContain("mori_im_download_file");
    expect(sent[3]?.prompt).not.toContain("非图片文件暂未自动下载");

    // Non-vision image formats (e.g. BMP) are also surfaced with mori_im_download_file params instead of auto-writing to disk
    const bmpBytes = Buffer.from([0x42, 0x4d, 0x00, 0x00, 0x00, 0x00]);
    operator.downloadInboundImage = async () => ({ bytes: bmpBytes, mimeType: "image/bmp" });
    input.batch.attachments = [{ kind: "image", platformMessageId: "om_bmp", platformFileKey: "img_bmp" }];
    await run(input);
    expect(sent[4]?.attachments).toEqual([]);
    expect(sent[4]?.prompt).toContain("mori_im_download_file");
    expect(sent[4]?.prompt).toContain('messageId="om_bmp"');
    expect(sent[4]?.prompt).toContain('fileKey="img_bmp"');
    expect(sent[4]?.prompt).toContain('resourceType="image"');
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("飞书周期余额检查沿用同一条跟进事项，未触发提醒也能记录并推进下次巡检", async () => {
  const dataDir = makeTempDir("mori-followup-monitor-");
  const { manager, schedules } = createTestManager(dataDir, new Map(), {});
  try {
    await manager.initialize();
    const { id } = await manager.createWorkAssistant({ name: "工作助理", roleTitle: "研发" });
    const { service, operator } = manager.requireInstance(id);
    Object.assign(service.settings, { enabled: true });
    await configureVerifiedTestOwner(operator,"oc_balance","ou_owner");
    const feishu = {
      channelId: operator.defaultFeishuChannelId,
      chatId: "oc_balance",
      chatType: "group" as const,
      mentionPlatformUserId: "ou_owner",
    };
    const objective = "每天 17:00（Asia/Shanghai）查余额，低于 50 元才提醒我";
    const due = new Date();
    due.setUTCHours(9, 0, 0, 0);
    if (due.getTime() > Date.now()) due.setUTCDate(due.getUTCDate() - 1);
    const next = new Date(due.getTime() + 86_400_000).toISOString();
    await operator.executeMoriWorkTool("mori_work_upsert", {
      title: "每日余额检查",
      objective,
      nextAction: "只读查询余额",
      followUpPolicy: "check_only",
      nextFollowUpAt: due.toISOString(),
    }, { channel: "feishu", feishu });

    service.send = async (prompt, source, _commandId, _images, options) => {
      expect(source).toBe("feishu");
      expect(options?.imMeta?.chatId).toBe(feishu.chatId);
      expect(options?.imMeta?.requireFeishuReply).not.toBe(true);
      expect(prompt).toContain(objective);
      expect(prompt).toContain("未满足提醒条件的只记日志");
      expect(prompt).toContain("按原时区和周期推进");
      expect(prompt).toContain("mori_work_log");
      await operator.executeMoriWorkTool("mori_work_log", {
        workItemId: "W-001",
        eventType: "check_result",
        summary: "余额 50 元，未低于阈值",
        nextFollowUpAt: next,
      });
    };
    expect((await operator.runDueWorkFollowUpSweep("scheduled_scan")).triggered).toBe(true);
    const { item, logs } = operator.getWorkItemDetail("W-001");
    expect(logs[0]?.summary).toBe("余额 50 元，未低于阈值");
    expect(item.nextFollowUpAt).toBe(next);
    expect(item.notifyTarget?.feishu).toEqual(feishu);
    expect(item.status).toBe("active");
    expect(operator.listWorkItems()).toHaveLength(1);
    expect(operator.listWorkItems({ dueOnly: true })).toHaveLength(0);
    expect(schedules.list()).toHaveLength(0);
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("跟进巡检失败保留同一事项待核对，飞书原地址状态通知走统一意图且不自动重跑",async()=>{
  const dataDir=makeTempDir("mori-followup-failure-");
  const {manager}=createTestManager(dataDir,new Map(),{});
  try{
    await manager.initialize();
    const {id}=await manager.createWorkAssistant({name:"工作助理",roleTitle:"研发"});
    const {service,operator}=manager.requireInstance(id);
    Object.assign(service.settings,{enabled:true});
    await configureVerifiedTestOwner(operator,"oc_followup","ou_owner");
    const target={channelId:operator.defaultFeishuChannelId,chatId:"oc_followup",chatType:"group" as const,mentionPlatformUserId:"ou_owner"};
    const due=new Date(Date.now()-1000).toISOString();
    await operator.executeMoriWorkTool("mori_work_upsert",{title:"检查线上告警",objective:"核实告警",nextFollowUpAt:due,followUpPolicy:"check_only"},
      {channel:"feishu",feishu:target});
    const sent:Array<{target:unknown;text:string;key?:string}>=[];
    operator.sendFeishuScheduledNotification=async(target,text,key)=>{sent.push({target,text,key});return {messageId:"receipt"};};
    let runs=0;
    service.send=async()=>{runs++;throw new Error('Post "https://internal.example.com/sse": Bad Gateway');};
    await expect(operator.runDueWorkFollowUpSweep("scheduled_scan")).rejects.toThrow("Bad Gateway");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.target).toEqual(target);expect(sent[0]?.key).toContain("followup-status");
    expect(sent[0]?.text).toContain("检查线上告警");expect(sent[0]?.text).not.toContain("W-001");
    expect(sent[0]?.text).toContain("Bad Gateway");expect(sent[0]?.text).not.toContain("internal.example.com");
    expect(operator.getWorkItemDetail("W-001").logs[0]?.summary).toContain("Bad Gateway");
    await operator.runDueWorkFollowUpSweep("scheduled_scan");
    expect(runs).toBe(1);expect(sent).toHaveLength(1);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("一次巡检按事项执行，同群不同平台话题隔离，每个原订阅单独可靠回报",async()=>{
  const dataDir=makeTempDir("mori-topic-followup-fanout-");
  const handles=new Map<string,MockFeishuAdapterHandle>();
  let {manager}=createTestManager(dataDir,handles,{});
  try{
    await manager.initialize();
    const {id}=await manager.createWorkAssistant({name:"工作助理",roleTitle:"跟进"});
    const {service,operator}=manager.requireInstance(id);
    Object.assign(service.settings,{enabled:true});
    await configureVerifiedTestOwner(operator,"same-group","owner-a");
    const ch=operator.defaultFeishuChannelId;
    operator.store.bindIdentityToOwner(ch,"feishu","owner-b",{rawName:"另一授权账号"});
    operator.store.upsertSyncedMembers(ch,"feishu",[{platformUserId:"colleague",rawName:"未授权执行同事",sourceChatIds:["same-group"],isExternalTenant:false}]);
    const owner=operator.store.findPrincipalByIdentity(ch,"owner-a")!;
    const outsider=operator.store.findPrincipalByIdentity(ch,"colleague")!;
    const source=(id:string,thread:string,sender:string):NormalizedInboundMessage=>({platform:"feishu",channelId:ch,
      senderType:"user",senderPlatformId:sender,platformMessageId:id,platformEventId:"event-"+id,mentionedBot:true,
      text:"跟进该事项",attachments:[],occurredAt:new Date().toISOString(),rawMeta:{threadId:thread,inThread:true},
      address:{channelId:ch,platform:"feishu",chatId:"same-group",chatType:"group",threadKey:thread,platformThreadId:thread,inThread:true,replyToMessageId:id}});
    const capture=(id:string,thread:string,sender:string,principal=owner)=>{
      const message=source(id,thread,sender);const auth=operator.topicAuthority(message,principal);
      const receipt=operator.store.stageInbound(message,{platform:"feishu",channelId:ch,targetId:service.assistantId,
        sourceId:id,scopeId:auth.scopeId,principalId:auth.principalId,authorityVersion:auth.authorityVersion});
      const claim=operator.store.inbox.claim(receipt.key)!;operator.store.inbox.settle(receipt.key,claim.attemptId!,{state:"consumed"});
      return {auth,receipt,address:{platform:"feishu" as const,channelId:ch,chatId:"same-group",threadKey:thread,
        replyToMessageId:id,replyInThread:true,mentionPlatformUserId:sender}};
    };
    const due=new Date(Date.now()-1500).toISOString();
    const create=async(origin:ReturnType<typeof capture>,title:string,secondary?:ReturnType<typeof capture>)=>{
      const t=operator.store.topics.createTopic({scopeId:origin.auth.scopeId,title,auth:origin.auth,sourceKey:origin.receipt.key,actionKey:"topic"});
      const thread=await service.resolveOrCreateImSession("fixture:"+origin.auth.scopeId+":"+origin.auth.contextFingerprint,title,"feishu");
      operator.store.topics.bindSession({topicId:t.id,threadId:thread,auth:origin.auth});
      const item=operator.store.createTopicWorkItem({topicId:t.id,title,objective:"核实实际状态",auth:origin.auth,
        sourceKey:origin.receipt.key,actionKey:"item",reply:{requestRef:origin.receipt.key,address:origin.address}});
      if(secondary){
        // Stable primary is the earliest actual subscription; avoid an artificial
        // same-ms test collision where SQLite sorts random IDs for exact ties.
        await new Promise(r=>setTimeout(r,3));
        operator.store.topics.subscribeReply({topicId:t.id,itemId:item.id,requestRef:secondary.receipt.key,address:secondary.address,auth:secondary.auth});
      }
      operator.store.topics.updateWorkFollowUp({topicId:t.id,itemId:item.id,expectedRevision:item.revision,expectedSpecRevision:item.specRevision,
        nextFollowUpAt:due,sourceKey:origin.receipt.key,actionKey:"initial-schedule",auth:origin.auth});
      return {item,topic:t,thread,auth:origin.auth};
    };
    const a=capture("message-a","native-topic-a","owner-a");
    const b=capture("message-b","native-topic-a","owner-b");
    const c=capture("message-c","native-topic-b","owner-a");
    const denied=capture("message-not-approved","native-topic-b","colleague",outsider);
    const first=await create(a,"首事项",b);
    const second=await create(c,"另一话题的事项");
    const third=await create(denied,"同事未获自主巡检许可的事项");
    const attempts:Array<{anchor:string;thread:string;uuid?:string;recipient?:string}>=[];
    const effects=new Map<string,string>();
    const sendText:IMChannelAdapter["sendText"]=async(address,_text,opts)=>{
      opts?.assertBeforeSend?.();
      const anchor=address.replyToMessageId!,uuid=opts?.deliveryUuid;
      const recipient=opts?.mentions?.[0];
      attempts.push({anchor,thread:address.threadKey,uuid,recipient:recipient&&"platformUserId" in recipient?recipient.platformUserId:undefined});
      if(!effects.has(uuid!))effects.set(uuid!,"actual-receipt-"+effects.size);
      if(anchor==="message-b"&&attempts.filter(a=>a.anchor===anchor).length===1)throw Error("平台已接收但回执暂丢");
      return {messageId:effects.get(uuid!)!};
    };
    handles.get(ch)!.adapter.sendText=sendText;
    const modelRuns:string[]=[];
    service.getRunAnswerText=()=>"已检查";
    service.send=async(_prompt,source,_id,_images,options)=>{
      expect(source).toBe("feishu");
      const delivery=options?.imMeta?.scheduledDelivery!;
      expect(delivery).toBeDefined();
      modelRuns.push(delivery.itemId);
      expect(options?.targetThreadId).toBe(delivery.itemId===first.item.id?first.thread:second.thread);
      const meta=options!.imMeta!;
      await operator.executeMoriImTool("mori_im_send_message",{channelId:ch,chatId:meta.chatId,chatType:"group",
        replyToMessageId:meta.platformMessageId,replyInThread:true,text:"真实巡检结论"},meta,options!.topicAuthority);
    };
    const sweep=await operator.runDueWorkFollowUpSweep("scheduled_scan");
    expect(new Set(modelRuns)).toEqual(new Set([first.item.id,second.item.id]));
    expect(modelRuns).toHaveLength(2);
    expect(sweep.itemIds).not.toContain(third.item.id);
    expect(attempts.map(x=>x.anchor).sort()).toEqual(["message-a","message-b","message-c"]);
    expect(attempts.find(x=>x.anchor==="message-a")).toMatchObject({thread:"native-topic-a",recipient:"owner-a"});
    expect(attempts.find(x=>x.anchor==="message-b")).toMatchObject({thread:"native-topic-a",recipient:"owner-b"});
    expect(attempts.find(x=>x.anchor==="message-c")).toMatchObject({thread:"native-topic-b",recipient:"owner-a"});
    const pending=operator.store.listOutboxByStatus(["pending"]).find(r=>(r.payload.address as {replyToMessageId:string}).replyToMessageId==="message-b")!;
    expect(pending).toBeDefined();
    // Restart both manager and its OperatorStore. Recovery must deliver the
    // same pending platform UUID without re-running either consumed Main occurrence.
    const pendingId=pending.id;
    await manager.close();
    ({manager}=createTestManager(dataDir,handles,{}));
    await manager.initialize();
    const restarted=manager.requireInstance(id);
    Object.assign(restarted.service.settings,{enabled:true});
    for(let i=0;i<100&&restarted.operator.registry.get(ch)?.getStatus().state!=="connected";i++)await new Promise(r=>setTimeout(r,5));
    expect(restarted.operator.registry.get(ch)?.getStatus().state).toBe("connected");
    handles.get(ch)!.adapter.sendText=sendText;
    restarted.service.send=async()=>{modelRuns.push("unexpected-restart-model");throw Error("must not re-execute");};
    expect(restarted.operator.store.getOutboxRecord(pendingId)?.status).toBe("pending");
    restarted.operator.store.updateOutboxStatus(pendingId,"pending",{nextAttemptAt:new Date(Date.now()-10).toISOString()});
    await restarted.operator.outboxWorker.deliverIntent(pendingId);
    expect(restarted.operator.store.getOutboxRecord(pendingId)?.status).toBe("sent");
    expect(attempts.filter(x=>x.anchor==="message-b")).toHaveLength(2);
    expect(new Set(attempts.filter(x=>x.anchor==="message-b").map(x=>x.uuid)).size).toBe(1);
    expect(effects.size).toBe(3);
    const originalContexts=[first.item,second.item].map(item=>({item:restarted.operator.store.getWorkItemDetail(item.id)!.item,recentLogs:[]}));
    await restarted.operator["deps"].runWorkTrackerFollowUp!({items:originalContexts,trigger:"scheduled_scan"});
    expect(modelRuns).toHaveLength(2);
    expect(effects.size).toBe(3);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("同事会话随工作助理切换引擎和模型，不能沿用旧会话或替换不支持的引擎", async () => {
  const dataDir = makeTempDir("mori-work-engine-");
  const { manager } = createTestManager(dataDir, new Map(), {}, true);
  try {
    await manager.initialize();
    const work = await manager.createWorkAssistant({ name: "林莹", templateId: "developer" });
    const { service } = manager.requireInstance(work.id);
    const host = {
      restricted: { instructions: "仅限本群", verify() {} },
      cwd: dataDir, tools: [], onText() {}, onActivity() {}, callTool: async () => ({}),
    };
    let previous: Awaited<ReturnType<typeof service.prepareColleagueSession>> | undefined;
    for (const agent of ["codex", "claude", "pi", "grok", "antigravity"] as const) {
      service.store.state.settings = {
        ...service.settings,
        enabled: true,
        accountMode: "manual",
        agent,
        modelSource: "custom",
        providerId: "test",
        model: agent + "-model",
      };
      const prepared = await service.prepareColleagueSession();
      expect(prepared.settings.model).toBe(agent + "-model");
      expect(prepared.current()).toBe(true);
      expect(prepared.binding).not.toBe(previous?.binding);
      if (previous) expect(previous.current()).toBe(false);
      previous = prepared;
      const creating = prepared.create(host, dataDir, () => {});
      if (agent === "grok" || agent === "antigravity") {
        const session = await creating;
        expect(session.constructor.name).toBe("AssistantAcpSession");
        await session.close();
      } else {
        const session = await creating;
        expect(session.constructor.name).toBe(agent === "codex" ? "MoriAssistantRuntime" : "AssistantSdkSession");
        await session.close();
      }
    }
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("点击桌面提醒时个人助理会话优先在悬浮窗展示，工作助理和普通任务回退主窗口", async () => {
  const dataDir = makeTempDir("mori-notice-routing-");
  const convDb = new DatabaseSync(path.join(dataDir, "conversations.sqlite"));
  const conversations = new ConversationStore(convDb);
  conversations.initialize();
  const schedules = new SchedulingStore(path.join(dataDir, "schedules.sqlite"));
  const mcpStore = new McpStore(new DatabaseSync(path.join(dataDir, "mcp.sqlite")));
  mcpStore.initialize();

  const openedInMain: string[] = [];
  const showPanelCalls: Array<{ revealChat?: boolean } | undefined> = [];
  const dismissedNotices: Array<{ id: number; threadId: string; kind: string }> = [];
  const selectedSessions: Array<{ assistantId: string; threadId: string }> = [];
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const notices = new Map<
    number,
    {
      id: number;
      kind: "completion" | "approval" | "question" | "reminder";
      threadId: string;
      title: string;
      body: string;
      persistent: boolean;
      attentionId?: string;
    }
  >();

  const manager = new MoriAssistantManager({
    dataDir,
    personalWorkspaceDir: path.join(dataDir, "personal-workspace"),
    mcpStore,
    ipcMain: {
      handle(channel, listener) {
        handlers.set(channel, (...args: unknown[]) => listener({} as never, ...args));
      },
      removeHandler(channel) {
        handlers.delete(channel);
      },
    },
    idleReleaseMs: 0,
    personalHostExtras: {
      showMain: async () => {},
      onNoticeDismissed: (notice) => {
        dismissedNotices.push({ id: notice.id, threadId: notice.threadId, kind: notice.kind });
      },
      onSessionSelected: (assistantId, threadId) => {
        selectedSessions.push({ assistantId, threadId });
      },
    },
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
      assistantGrok: { env: async () => ({}) },
      assistantAgy: { validate: async () => {}, launch: async () => { throw new Error("unexpected launch"); } },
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
      desktopProjects: () => [],
      computerUse: {
        status: () => ({ enabled: false, available: false, actionApprovalMode: "always_ask" }),
        listTools: async () => ({ tools: [] }),
        callTool: async () => ({}),
        close: () => {},
      } as never,
      skills: {
        discover: async () => ({ projectSkills: [], userSkills: [], warnings: [] }),
      },
      openThread: async (id) => {
        openedInMain.push(id);
      },
    }),
    createPersonalHost: (personalDeps) => {
      const service = new MoriAssistantService({
        ...personalDeps,
        changed: personalDeps.onChanged,
        settingsChanged: async () => {},
      });
      return {
        service,
        windows: {
          async showPanel(options?: { revealChat?: boolean }) {
            showPanelCalls.push(options);
          },
          hidePanel() {},
          takeNotice(id: number) {
            const found = notices.get(id);
            notices.delete(id);
            return found;
          },
          close() {},
        },
        wechat: { status: { status: "disconnected" } },
        pets: { list: () => [] },
        initialize: async () => {
          await service.initialize();
        },
        close: async () => {
          await service.close();
        },
      } as never;
    },
    createOperatorBaseDeps: () => ({
      secretCodec: noopSecretCodec,
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => createMockFeishuAdapter(cfg.channelId, "ou_test", "Test").adapter,
      listThreads: () => [],
      listEmbeddingModels: () => [],
      resolveEmbeddingProvider: () => {
        throw new Error("not used");
      },
      listTriageModelOptions: () => [],
      runTriageModel: async () => ({ text: "{}" }),
      dispatchTask: async () => {
        throw new Error("not used");
      },
      replyDirectToThread: async () => {},
      readThreadDigest: () => "",
    }),
  });

  try {
    await manager.initialize();
    const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
    const work = await manager.createWorkAssistant({ name: "Kai", templateId: "developer" });
    const workInst = manager.requireInstance(work.id);

    personal.service.store.state.settings = { ...personal.service.settings, enabled: true };
    personal.service.store.state.sessions = [
      { threadId: "thr_personal_a", title: "日常提醒", updatedAt: "2026-12-22T09:00:00.000Z" },
      { threadId: "thr_personal_b", title: "当前对话", updatedAt: "2026-12-22T09:01:00.000Z" },
    ];
    personal.service.store.state.currentThreadId = "thr_personal_b";

    workInst.service.store.state.settings = { ...workInst.service.settings, enabled: true };
    workInst.service.store.state.sessions = [
      { threadId: "thr_work_1", title: "工作提醒", updatedAt: "2026-12-22T09:02:00.000Z" },
    ];
    workInst.service.store.state.currentThreadId = "thr_work_1";
    const stamp=new Date().toISOString();
    for(const [id,title,assistant] of [["thr_personal_a","日常提醒",personal],["thr_personal_b","当前对话",personal],["thr_work_1","工作提醒",workInst]] as const){
      conversations.saveThread({id,title,prompt:"",workspacePath:assistant.service.workspacePath,status:"idle",message:"",createdAt:stamp,updatedAt:stamp,coreKind:"codex"});
      const input="mori-user-"+crypto.randomUUID();
      conversations.conversationV2().appendRuntime({conversationId:id,eventId:crypto.randomUUID(),turnId:"mori-run-"+crypto.randomUUID(),
        messageId:input,occurredAt:stamp,type:"message.created",payload:{role:"user",channel:"answer",body:title,status:"final"}});
      assistant.service.store.state.sourceByMessage[input]="desktop";
    }

    let selectCount = 0;
    const origSelect = personal.service.selectSession.bind(personal.service);
    personal.service.selectSession = async (id: string) => {
      selectCount += 1;
      await origSelect(id);
    };

    const noticeOpen = handlers.get(MORI_ASSISTANT_CHANNELS.noticeOpen)!;

    // 1. Notification history is shown in a floating overlay; the main entry stays fixed.
    notices.set(1, { id: 1, kind: "reminder", threadId: "thr_personal_a", title: "Mori 个人助理提醒", body: "充电", persistent: true });
    await noticeOpen(1, false);
    expect(personal.service.store.state.currentThreadId).toBe("thr_personal_b");
    expect(selectCount).toBe(0);
    expect(showPanelCalls).toEqual([{ revealChat: true,historyThreadId:"thr_personal_a" }]);
    expect(openedInMain).toEqual([]);

    // 2. Personal assistant same session: opens floating panel without re-selecting.
    notices.set(2, { id: 2, kind: "reminder", threadId: "thr_personal_a", title: "Mori 个人助理提醒", body: "再提醒", persistent: true });
    await noticeOpen(2, false);
    expect(selectCount).toBe(0);
    expect(showPanelCalls).toEqual([{ revealChat: true,historyThreadId:"thr_personal_a" }, { revealChat: true,historyThreadId:"thr_personal_a" }]);
    expect(openedInMain).toEqual([]);

    // 3. Dismissed notice notifies desktop read sync without opening any window.
    notices.set(3, { id: 3, kind: "completion", threadId: "thr_personal_a", title: "Mori 个人助理提醒", body: "关闭", persistent: false, attentionId: "completed:thr_personal_a" });
    await noticeOpen(3, true);
    expect(showPanelCalls).toHaveLength(2);
    expect(openedInMain).toEqual([]);
    expect(dismissedNotices).toEqual([{ id: 3, threadId: "thr_personal_a", kind: "completion" }]);

    // 4. Work assistant session falls back to main window.
    notices.set(4, { id: 4, kind: "reminder", threadId: "thr_work_1", title: "Mori 定时提醒", body: "工作", persistent: true });
    await noticeOpen(4, false);
    expect(showPanelCalls).toHaveLength(2);
    expect(openedInMain).toEqual(["thr_work_1"]);

    // 5. Regular task thread falls back to main window.
    notices.set(5, { id: 5, kind: "completion", threadId: "thr_task_99", title: "任务完成", body: "完成", persistent: false });
    await noticeOpen(5, false);
    expect(showPanelCalls).toHaveLength(2);
    expect(openedInMain).toEqual(["thr_work_1", "thr_task_99"]);

    // 5b. Selecting a session via IPC notifies viewed-thread dismissal hook.
    const selectSessionHandler = handlers.get(MORI_ASSISTANT_CHANNELS.selectSession)!;
    await selectSessionHandler("thr_personal_b", PERSONAL_ASSISTANT_ID);
    expect(selectedSessions).toEqual([{ assistantId: PERSONAL_ASSISTANT_ID, threadId: "thr_personal_b" }]);

    // 6. Disabled personal assistant falls back to main window.
    personal.service.store.state.settings = { ...personal.service.settings, enabled: false };
    expect(await manager.openPersonalSessionInFloatingPanel("thr_personal_a")).toBe(false);
  } finally {
    await manager.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("F05 owner-only desktop share IPC refuses other frames and assistants, and forwards only the selected host candidate",async()=>{
  const dataDir=makeTempDir("mori-topic-share-ui-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const mainFrame={syntheticOwner:true};
  const {manager}=createTestManager(dataDir,new Map(),{},true,{
    isOwnerDesktopFrame:e=>e===mainFrame,
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}
  });
  try{
    await manager.initialize();
    const work=await manager.createWorkAssistant({name:"本地审批样本",templateId:"developer"});
    const inst=manager.requireInstance(work.id);
    await inst.service.saveSettings({...inst.service.settings,enabled:true,accountMode:"manual",agent:"codex",modelSource:"custom",providerId:"test",model:"synthetic"});
    const O=(await import("../src/shared/im-operator")).MORI_OPERATOR_CHANNELS;
    const list=handlers.get(O.listTopicShareApprovals)!, send=handlers.get(O.approveAndSendTopicShare)!;
    await expect(Promise.resolve(list({},work.id))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(send({},"a".repeat(64),work.id))).rejects.toThrow("主窗口");
    expect(await list(mainFrame,"personal")).toEqual([]);
    await expect(Promise.resolve(send(mainFrame,"a".repeat(64),"personal"))).rejects.toThrow("分享授权");
    manager.registry.setActiveAssistantId(work.id);
    expect(await list(mainFrame,work.id)).toEqual([]);
    await expect(Promise.resolve(send(mainFrame,{target:"另一个群",summary:"任意内容"},work.id))).rejects.toThrow("分享授权");
    await expect(Promise.resolve(send(mainFrame,"a".repeat(64),work.id))).rejects.toThrow();
    expect(inst.operator.store.listOutboxByStatus(["pending","sending","sent","failed","unknown"])).toHaveLength(0);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});


test("legacy saveWorkItem IPC cannot create unscoped work; explicit existing history remains editable",async()=>{
  const dataDir=makeTempDir("mori-work-history-only-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const {manager}=createTestManager(dataDir,new Map(),{},false,{
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}
  });
  try{
    await manager.initialize();
    const host=manager.requireInstance(PERSONAL_ASSISTANT_ID).operator;
    const O=(await import("../src/shared/im-operator")).MORI_OPERATOR_CHANNELS;
    const save=handlers.get(O.saveWorkItem)!;
    const before=host.store.listWorkItems().length;
    for(const input of [{title:"过时窗口的新事项"},{id:" ",title:"过时新事项"},{id:12,title:"无效修改"},null])
      await expect(Promise.resolve(save({},input,PERSONAL_ASSISTANT_ID))).rejects.toThrow("新事项请在助理对话中提出");
    expect(host.store.listWorkItems()).toHaveLength(before);
    const old=host.store.saveWorkItem({title:"已有历史记录",objective:"核对资料"});
    expect((await save({},{id:old.id,expectedRevision:old.revision,objective:"补充历史备注"},PERSONAL_ASSISTANT_ID) as {id:string}).id).toBe(old.id);
    expect(host.store.getWorkItem(old.id)?.objective).toBe("补充历史备注");
    expect(host.store.listWorkItems()).toHaveLength(before+1);
    await expect(Promise.resolve(save({},{id:"not-an-existing-item",title:"假冒旧记录"},PERSONAL_ASSISTANT_ID))).rejects.toThrow();
    expect(host.store.listWorkItems()).toHaveLength(before+1);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});


test("owner Topic sidebar lists real permitted topics across desktop sessions, opens historic originals, and denies revoked or external sessions",async()=>{
  const dataDir=makeTempDir("mori-sidebar-topic-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const owner={owner:true};
  const {manager}=createTestManager(dataDir,new Map(),{},false,{
    isOwnerDesktopFrame:e=>e===owner,
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}
  });
  try{
    await manager.initialize();
    const instance=manager.requireInstance(PERSONAL_ASSISTANT_ID),service=instance.service,store=instance.operator.store.topics;
    Object.assign(service.settings,{enabled:true});
    const {MORI_ASSISTANT_CHANNELS:M}=await import("../src/shared/mori-assistant");
    const read=handlers.get(M.topicSidebar)!,open=handlers.get(M.openTopicSidebarSession)!,history=handlers.get(M.readTopicSidebarHistory)!;
    const view=async()=>await read(owner,PERSONAL_ASSISTANT_ID) as import("../src/shared/assistant-topic-activity").TopicSidebarView;
    expect(await view()).toEqual({topics:[],unassigned:[]});
    const make=async(title:string)=>{
      await service.newSession();
      const first="thr_"+crypto.randomUUID(),now=new Date().toISOString();
      service["deps"].conversations.saveThread({id:first,title:title+" 原对话",prompt:"",workspacePath:dataDir,status:"idle",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
      service.store.state.sessions.unshift({threadId:first,title:title+" 原对话",createdAt:now});
      const input="mori-user-"+crypto.randomUUID();
      service["deps"].conversations.conversationV2().appendRuntime({conversationId:first,eventId:crypto.randomUUID(),
        turnId:"mori-run-"+crypto.randomUUID(),messageId:input,type:"message.created",occurredAt:now,
        payload:{role:"user",channel:"answer",body:title,status:"final"}});
      service.store.state.sourceByMessage[input]="desktop";
      const auth=service.resolveDesktopTopicAuthorityForMigration(first)!;
      const topic=store.createTopic({scopeId:auth.scopeId,title,auth});
      store.bindSession({topicId:topic.id,threadId:first,auth});
      return {first,auth,topic};
    };
    const a=await make("项目资料"),b=await make("另一项工作");
    // Rotate the first logical Topic into another real native context; both exact same-grant
    // history and current threads remain navigable, even while a different desktop scope is selected.
    const second=await service.createScopedDesktopDecisionSession(a.auth,"项目后续");store.bindSession({topicId:a.topic.id,threadId:second,auth:a.auth});
    await service.selectSession(b.first);
    const item=instance.operator.store.createTopicWorkItem({topicId:a.topic.id,title:"核对资料",objective:"整理资料",auth:a.auth,sourceKey:"real",actionKey:"create"});
    store.registerExecution({itemId:item.id,topicId:a.topic.id,executionKey:"real-fact",specRevision:1,attempt:"one",auth:a.auth,execution:{key:"real-fact",status:"queued"}});
    store.recordExecution({itemId:item.id,topicId:a.topic.id,executionKey:"real-fact",specRevision:1,attempt:"one",auth:a.auth,state:"running"});
    const im=await service.resolveOrCreateImSession("feishu:another-group","其他群私有记录","feishu");
    // Retain the old explicit desktop-owner project session in Activity (no invented Topic).
    // Never surface a different requester, IM origin, unverified requester or forbidden project.
    const oldProject = (name:string, project:string, owner:boolean|undefined, origin:"desktop"|"wechat")=>{
      const id="legacy-"+name,now=new Date().toISOString();
      service["deps"].conversations.saveThread({id,title:name,prompt:"",workspacePath:project,status:"failed",
        message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
      service.store.state.taskIds.push(id);
      service.store.state.taskRequesters??={};
      service.store.state.taskOrigins??={};
      if(owner!==undefined)service.store.state.taskRequesters[id]=owner?"owner":{channelId:"foreign",senderPlatformId:"other"};
      service.store.state.taskOrigins[id]={channel:origin};
      return id;
    };
    const legacy=oldProject("原桌面项目","/tmp/proj-personal",true,"desktop");
    const denied=[
      oldProject("群内他人项目","/tmp/proj-personal",false,"desktop"),
      oldProject("旧微信项目","/tmp/proj-personal",true,"wechat"),
      oldProject("主体未知","/tmp/proj-personal",undefined,"desktop"),
      oldProject("不在项目范围","/tmp/outside-fixture-project",true,"desktop"),
    ];
    const current=await view();
    expect(current.unassigned).toContainEqual({threadId:legacy,title:"原桌面项目",kind:"project"});
    for(const id of denied){
      expect(JSON.stringify(current)).not.toContain(id);
      await expect(Promise.resolve(open(owner,PERSONAL_ASSISTANT_ID,id,"project"))).rejects.toThrow("不可打开");
    }
    for(const id of [legacy,...denied])delete service.store.state.taskOrigins?.[id];
    await expect(Promise.resolve(open(owner,PERSONAL_ASSISTANT_ID,legacy,"project"))).rejects.toThrow("不可打开");
    expect(new Set(current.topics.map(t=>t.title))).toEqual(new Set(["项目资料","另一项工作"]));
    const group=current.topics.find(t=>t.id===a.topic.id)!;
    expect(group.sessions).toEqual([]);
    expect(group.detailContext).toMatchObject({threadId:second,platform:"desktop",state:"current"});
    expect(current.unassigned.some(s=>s.threadId===a.first&&s.state==="retired")).toBe(true);
    await expect(Promise.resolve(history(owner,PERSONAL_ASSISTANT_ID,second,"conversation"))).rejects.toThrow("不可查看");
    expect(group.items).toEqual([{id:item.id,title:"核对资料",stage:"running",progress:item.objective}]);
    expect(JSON.stringify(current)).not.toContain(im);
    await expect(Promise.resolve(read({},PERSONAL_ASSISTANT_ID))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(history(owner,PERSONAL_ASSISTANT_ID,im,"conversation"))).rejects.toThrow("不可查看");
    await expect(Promise.resolve(open(owner,PERSONAL_ASSISTANT_ID,a.first,"project"))).rejects.toThrow("不可打开");
    const selectionBefore=service.store.state.currentThreadId;
    await expect(Promise.resolve(history({},PERSONAL_ASSISTANT_ID,a.first,"conversation"))).rejects.toThrow("主窗口");
    const hist=await history(owner,PERSONAL_ASSISTANT_ID,a.first,"conversation") as import("../src/shared/assistant-topic-activity").TopicSidebarHistory;
    expect(hist.session).toMatchObject({threadId:a.first,state:"retired"});
    expect(service.store.state.currentThreadId).toBe(selectionBefore);
    const sessionsBefore=service.store.state.sessions.map(s=>s.threadId);
    const draftBefore=service.store.state.draft;
    await handlers.get(M.newSession)!(owner,PERSONAL_ASSISTANT_ID);
    expect(service.store.state.currentThreadId).toBe(selectionBefore);
    expect(service.store.state.primaryDesktopThreadId).toBe(selectionBefore);
    expect(service.store.state.sessions.map(s=>s.threadId)).toEqual(sessionsBefore);
    expect(service.store.state.draft).toBe(draftBefore);
    await expect(Promise.resolve(handlers.get(M.selectSession)!(owner,a.first,PERSONAL_ASSISTANT_ID))).rejects.toThrow("活动");
    await expect(Promise.resolve(open(owner,PERSONAL_ASSISTANT_ID,a.first,"conversation"))).rejects.toThrow("不可打开");
    store.revokeScopePrincipal(a.auth.scopeId,a.auth.principalId);
    expect((await view()).topics.map(t=>t.title)).toEqual(["另一项工作"]);
    await expect(Promise.resolve(history(owner,PERSONAL_ASSISTANT_ID,second,"conversation"))).rejects.toThrow("不可查看");
    // A synthetic *connected pairing* is the exact existing WeChat host's identity, not a desktop owner grant.
    const {MoriAssistantWechat}=await import("../src/main/mori-assistant-wechat");
    const wechat=new MoriAssistantWechat(path.join(dataDir,"synthetic-verified-wechat.json"),{changed:()=>{},receive:async()=>{throw Error("Unexpected network");}});
    const realPersonalHost=manager.personalHost;
    Object.defineProperty(manager,"personalHost",{value:{wechat},configurable:true});
    const originalState=wechat["state"],originalEnabled=wechat["enabled"],originalStatus=wechat.status;
    try{
      wechat["state"]={...originalState,userId:"fixture-paired-owner",token:"fixture-only-no-network"};
      wechat["enabled"]=true;wechat.status={status:"connected"};
      const key=wechat.currentTopicPairingKey()!;
      expect(key).toBeTruthy();
      const pairedThread=await service.resolveOrCreateImSession("wechat::owner:"+key,"原配对微信","wechat");
      const pairedAuth=service["desktopAuthority"](pairedThread,"wechat")!;
      const pairedTopic=store.createTopic({scopeId:pairedAuth.scopeId,title:"微信本人活动",auth:pairedAuth});
      store.bindSession({topicId:pairedTopic.id,threadId:pairedThread,auth:pairedAuth});
      expect((await view()).topics.find(t=>t.id===pairedTopic.id)).toMatchObject({sessions:[],detailContext:{platform:"wechat"}});
      expect((await view()).unassigned.find(s=>s.threadId===pairedThread)).toMatchObject({threadId:pairedThread,platform:"wechat"});
      const pairedHistory=await history(owner,PERSONAL_ASSISTANT_ID,pairedThread,"conversation") as import("../src/shared/assistant-topic-activity").TopicSidebarHistory;
      expect(pairedHistory.session).toMatchObject({threadId:pairedThread,platform:"wechat"});
      expect(service.store.state.currentThreadId).toBe(selectionBefore);
      await expect(service.enqueue("不应由桌面假冒配对渠道发送","desktop",crypto.randomUUID(),pairedThread)).rejects.toThrow("原渠道");
      wechat["state"]={...wechat["state"],userId:"another-pairing"};
      expect((await view()).topics.some(t=>t.id===pairedTopic.id)).toBe(false);
      await expect(Promise.resolve(history(owner,PERSONAL_ASSISTANT_ID,pairedThread,"conversation"))).rejects.toThrow("不可查看");
    }finally{
      wechat["state"]=originalState;wechat["enabled"]=originalEnabled;wechat.status=originalStatus;
      Object.defineProperty(manager,"personalHost",{value:realPersonalHost,configurable:true});
    }
    const work=await manager.createWorkAssistant({name:"隔离工作助理",templateId:"developer"});
    manager.registry.setActiveAssistantId(work.id);
    expect(await view()).toEqual({topics:[],unassigned:[]});
    await expect(Promise.resolve(history(owner,PERSONAL_ASSISTANT_ID,b.first,"conversation"))).rejects.toThrow("不可查看");
    const w=manager.requireInstance(work.id),op=w.operator,ownerPrincipal=await configureVerifiedTestOwner(op,"fixture-group","paired-owner");
    const channelId=op.defaultFeishuChannelId;
    op.store.upsertSyncedMembers(channelId,"feishu",[{platformUserId:"same-group-member",rawName:"同事",sourceChatIds:["fixture-group"],isExternalTenant:false}]);
    const otherPrincipal=op.store.findPrincipalByIdentity(channelId,"same-group-member")!;
    const makeExternal=async(principal:typeof ownerPrincipal,senderPlatformId:string,title:string)=>{
      const msg:NormalizedInboundMessage={platform:"feishu",channelId,senderType:"user",senderPlatformId,platformMessageId:"m-"+senderPlatformId,platformEventId:"e-"+senderPlatformId,
        text:title,mentionedBot:true,attachments:[],occurredAt:new Date().toISOString(),rawMeta:{},
        address:{channelId,platform:"feishu",chatId:"fixture-group",chatType:"group",threadKey:"main",inThread:false}};
      const auth=op.topicAuthority(msg,principal);
      const t=op.store.topics.createTopic({scopeId:auth.scopeId,title,auth});
      const thread=await w.service.resolveOrCreateImSession("fixture:"+senderPlatformId,title,"feishu");
      op.store.topics.bindSession({topicId:t.id,threadId:thread,auth});
      return {t,thread,auth};
    };
    const mine=await makeExternal(ownerPrincipal,"paired-owner","飞书本人活动"),other=await makeExternal(otherPrincipal,"same-group-member","同群同事私有活动");
    const workView=async()=>await read(owner,work.id) as import("../src/shared/assistant-topic-activity").TopicSidebarView;
    expect((await workView()).topics.map(t=>t.title)).toEqual(["飞书本人活动"]);
    expect((await workView()).topics[0]).toMatchObject({sessions:[],detailContext:{platform:"feishu"}});
    expect((await workView()).unassigned.find(s=>s.threadId===mine.thread)).toMatchObject({threadId:mine.thread,platform:"feishu"});
    const workSelected=w.service.store.state.currentThreadId;
    const v2=w.service["deps"].conversations.conversationV2();
    for(const who of ["owner","other"]){
      const id="mori-user-history-"+who,run="mori-run-history-"+who,now=new Date().toISOString();
      v2.sendMessage({principalId:"mori-assistant",conversationId:mine.thread,clientCommandId:id,messageId:id,turnId:run,text:who==="owner"?"已授权本人的历史请求":"PRIVATE FOREIGN HISTORY"});
      w.service.store.state.sourceByMessage[id]="feishu";
      w.service.store.state.imMessageMetaByMessage??={};
      w.service.store.state.imMessageMetaByMessage[id]={platform:"feishu",channelId,chatType:"group",chatId:"fixture-group",
        senderIsOwner:who==="owner",senderPlatformId:who==="owner"?"paired-owner":"same-group-member",senderDisplayName:who};
      const e={conversationId:mine.thread,runId:run,turnId:run,occurredAt:new Date(Date.now()+1).toISOString()};
      v2.appendRuntime({...e,eventId:crypto.randomUUID(),type:"run.started",payload:{status:"running"}});
      v2.appendRuntime({...e,eventId:crypto.randomUUID(),type:"message.created",messageId:"answer-"+who,payload:{role:"assistant",channel:"answer",status:"final",body:who==="owner"?"已授权本人的历史回复":"PRIVATE FOREIGN REPLY"}});
      v2.appendRuntime({...e,eventId:crypto.randomUUID(),type:"run.completed",payload:{status:"completed"}});
    }
    const workHistory=await history(owner,work.id,mine.thread,"conversation") as import("../src/shared/assistant-topic-activity").TopicSidebarHistory;
    expect(workHistory.session.threadId).toBe(mine.thread);
    expect(workHistory.messages.map(m=>m.body)).toEqual(["已授权本人的历史请求","已授权本人的历史回复"]);
    expect(JSON.stringify(workHistory)).not.toContain("PRIVATE FOREIGN");
    expect(w.service.store.state.currentThreadId).toBe(workSelected);
    await expect(Promise.resolve(history(owner,work.id,other.thread,"conversation"))).rejects.toThrow("不可查看");
    await op.toggleChannel({channelId,enabled:false});
    expect((await workView()).topics).toHaveLength(0);
    await expect(Promise.resolve(history(owner,work.id,mine.thread,"conversation"))).rejects.toThrow("不可查看");
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("assistant management refuses removing a work assistant with an existing active native project",async()=>{
  const dataDir=makeTempDir("mori-manage-busy-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>(),owner={owner:true};
  const {manager,conversations}=createTestManager(dataDir,new Map(),{},false,{
    isOwnerDesktopFrame:e=>e===owner,ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}
  });
  try{
    await manager.initialize();
    const entry=await manager.createWorkAssistant({name:"隔离在途样本",templateId:"developer"});
    const instance=manager.requireInstance(entry.id);
    const id="thr_"+crypto.randomUUID(),now=new Date().toISOString();
    conversations.saveThread({id,title:"原生项目在途",prompt:"本地测试",workspacePath:dataDir,status:"running",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
    instance.service.store.state.taskIds.push(id);
    expect(instance.service.removalBlocked).toBe(true);
    expect(manager.listSummaries().find(a=>a.id===entry.id)?.removalBlocked).toBe(true);
    expect(manager.listSummaries().find(a=>a.id===PERSONAL_ASSISTANT_ID)?.removalBlocked).toBe(true);
    await expect(manager.deleteWorkAssistant({assistantId:entry.id,deleteData:false})).rejects.toThrow("仍有运行");
    expect(manager.requireInstance(entry.id)).toBe(instance);
    expect(conversations.getThread(id)?.status).toBe("running");
    const {MORI_ASSISTANTS_CHANNELS}=await import("../src/shared/mori-assistants");
    const remove=handlers.get(MORI_ASSISTANTS_CHANNELS.delete)!;
    await expect(Promise.resolve(remove({}, {assistantId:entry.id,deleteData:false}))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(remove(owner,{assistantId:entry.id,deleteData:true}))).rejects.toThrow("保留");
    await expect(Promise.resolve(remove(owner,{assistantId:entry.id,deleteData:false}))).rejects.toThrow("仍有运行");
    manager.registry.setActiveAssistantId(PERSONAL_ASSISTANT_ID);
    await expect(Promise.resolve(remove(owner,{assistantId:entry.id,deleteData:false}))).rejects.toThrow("当前助理已改变");
    await expect(Promise.resolve(remove(owner,{assistantId:PERSONAL_ASSISTANT_ID,deleteData:false}))).rejects.toThrow("不可删除");
    expect(manager.requireInstance(entry.id)).toBe(instance);
    const idle=await manager.createWorkAssistant({name:"待审批的闲置助理",templateId:"developer"});
    const idleInstance=manager.requireInstance(idle.id);
    expect(manager.listSummaries().find(a=>a.id===idle.id)?.removalBlocked).toBe(false);
    const future=idleInstance.operator.store.saveWorkItem({title:"已安排后续",nextFollowUpAt:"2099-12-01T01:00:00.000Z",visibilityScope:"owner_only",notifyChannel:"desktop"});
    expect(manager.listSummaries().find(a=>a.id===idle.id)?.removalBlocked).toBe(true);
    await expect(Promise.resolve(remove(owner,{assistantId:idle.id,deleteData:false}))).rejects.toThrow("仍有运行");
    idleInstance.operator.store.saveWorkItem({id:future.id,expectedRevision:future.revision,nextFollowUpAt:null});
    expect(manager.listSummaries().find(a=>a.id===idle.id)?.removalBlocked).toBe(false);
    idleInstance.operator.store.saveMemoryProposal({
      id:"fixture-removal-review",type:"fact",visibilityScope:"owner_only",title:"需要确认记忆",content:"纯合成记忆",importance:.5,pinned:false,
      proposalKind:"ordinary",reason:"等待确认",status:"pending_owner",createdAt:now,updatedAt:now});
    expect(manager.listSummaries().find(a=>a.id===idle.id)?.removalBlocked).toBe(true);
    await expect(Promise.resolve(remove(owner,{assistantId:idle.id,deleteData:false}))).rejects.toThrow("仍有运行");
    expect(manager.requireInstance(idle.id)).toBe(idleInstance);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("saving personal identity via the one settings IPC keeps registry and service name in sync",async()=>{
  const dataDir=makeTempDir("mori-manage-identity-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const {manager}=createTestManager(dataDir,new Map(),{},true,{
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}
  });
  try{
    await manager.initialize();
    const instance=manager.requireInstance(PERSONAL_ASSISTANT_ID);
    await instance.service.saveSettings({...instance.service.settings,enabled:false,accountMode:"manual",agent:"codex",modelSource:"custom",providerId:"test",model:"synthetic"});
    const before=instance.service.settings;
    const save=handlers.get(MORI_ASSISTANT_CHANNELS.saveSettings)!;
    await save({}, {...before,name:"新名称",roleTitle:"研究伙伴",roleDescription:"独立身份"},PERSONAL_ASSISTANT_ID);
    expect(instance.service.settings).toMatchObject({name:"新名称",roleTitle:"研究伙伴",roleDescription:"独立身份",model:before.model,agent:before.agent,providerId:before.providerId});
    expect(manager.registry.get(PERSONAL_ASSISTANT_ID)).toMatchObject({name:"新名称",roleTitle:"研究伙伴",description:"独立身份"});
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("owner work group message feed projects only live-authorized original group traffic and actual same-group reply receipts",async()=>{
  const dataDir=makeTempDir("mori-work-group-feed-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const owner={owner:true},tray={tray:true};
  const {manager}=createTestManager(dataDir,new Map(),{},false,{
    isOwnerDesktopFrame:e=>e===owner,isOwnerTrayFrame:e=>e===tray,trayPlatform:"darwin",
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}
  });
  try {
    await manager.initialize();
    const entry=await manager.createWorkAssistant({name:"Shell 测试",roleTitle:"工作"});
    const peer=await manager.createWorkAssistant({name:"另一助理",roleTitle:"工作"});
    manager.registry.setActiveAssistantId(entry.id);
    const inst=manager.requireInstance(entry.id);
    const {operator,service}=inst,store=operator.store,channelId=operator.defaultFeishuChannelId;
    const {DEFAULT_FEISHU_CHANNEL_CONFIG}=await import("../src/shared/im-operator");
    const {MORI_ASSISTANTS_CHANNELS:A}=await import("../src/shared/mori-assistants");
    // Real OperatorStore and Topic authority. No adapters, upstream or generated replies.
    store.saveChannel({id:channelId,platform:"feishu",displayName:"测试飞书",enabled:true,
      config:{...DEFAULT_FEISHU_CHANNEL_CONFIG,appId:"fixture-app",processingMode:"active",groupScopeMode:"allowlist",
        allowedChatIds:["fixture-a","fixture-b"],allowedChatNames:{"fixture-a":"研发群","fixture-b":"运营群"}},
      capabilities:FEISHU_CAPABILITIES});
    store.upsertSyncedMembers(channelId,"feishu",[
      {platformUserId:"u-alice",rawName:"小王",sourceChatIds:["fixture-a"],isExternalTenant:false,tenantKey:"fixture-tenant"},
      {platformUserId:"u-bob",rawName:"小李",sourceChatIds:["fixture-b"],isExternalTenant:false,tenantKey:"fixture-tenant"},
      {platformUserId:"u-bad",rawName:"未授权人",sourceChatIds:["denied"],isExternalTenant:false,tenantKey:"fixture-tenant"},
      {platformUserId:"u-private",rawName:"私聊人",sourceChatIds:[],isExternalTenant:false,tenantKey:"fixture-tenant"},
    ]);
    Object.assign(service.settings,{enabled:true});
    Object.assign(manager.requireInstance(peer.id).service.settings,{enabled:true});
    const make=(group:string,sender:string,id:string,body:string,chatType:"group"|"direct"="group",original?:string,lifecycle?:{state:"pending"|"claimed"|"accepted"|"consumed"|"unknown";batch:import("../src/shared/im-operator").MessageBatchStatus;classification?:"ambient_pending"|"ambient_quiet"})=>{
      const principal=store.findPrincipalByIdentity(channelId,sender)!;
      const message:NormalizedInboundMessage={platform:"feishu",channelId,platformEventId:"event-"+id,platformMessageId:id,
        senderType:"user",senderPlatformId:sender,senderTenantKey:"fixture-tenant",text:body,attachments:[
          {kind:"image",platformMessageId:"foreign-att",fileName:"PRIVATE QUOTED ATTACHMENT"},
        ],mentionedBot:true,occurredAt:"2026-12-29T10:01:02.000Z",
        rawMeta:{eventTenantKey:"fixture-tenant",messageType:"text",quotedText:"PRIVATE QUOTED BODY",...(original?{groupDisplayText:original}:{})},
        address:{channelId,platform:"feishu",chatId:group,chatType,threadKey:id,inThread:false,replyToMessageId:id}};
      const auth=operator.topicAuthority(message,principal);
      const r=store.stageInbound(message,{platform:"feishu",channelId,targetId:entry.id,sourceId:id,
        scopeId:auth.scopeId,principalId:principal.id,authorityVersion:auth.authorityVersion,tenantKey:"fixture-tenant"});
      store.finalizeInboundEvent(message,"accepted",{principalId:principal.id});
      const wanted=lifecycle?.state??"consumed";
      const claim=wanted==="pending"?undefined:store.inbox.claim(r.key)!;
      if(claim&&wanted!=="claimed")store.inbox.settle(r.key,claim.attemptId!,{state:wanted,receipt:"local-test"});
      const at=new Date().toISOString();
      const batch=lifecycle&&store.saveMessageBatch({id:"batch-"+id,channelId,chatType,chatId:group,threadKey:id,principalId:principal.id,priority:0,combinedText:body,attachments:[],eventIds:[r.record.id],status:lifecycle.batch,createdAt:at,updatedAt:at});
      if(lifecycle?.classification)store.inbox.classifySource(r.record.id,lifecycle.classification);
      return {message,auth,claim,batch,key:r.key};
    };
    const a=make("fixture-a","u-alice","msg-a","清洗后的文字","group","@Shell 查一下订单");
    const b=make("fixture-b","u-bob","msg-b","盘点今天活动");
    make("denied","u-bad","msg-denied","DENIED GROUP SECRET");
    make("private","u-private","msg-private","DIRECT CHAT SECRET","direct");
    // This separate legacy/unverified event has no inbox scope proof.
    store.recordInboundEvent({...a.message,platformEventId:"legacy",platformMessageId:"legacy",text:"LEGACY UNVERIFIED"}, "accepted",{principalId:a.auth.principalId});
    const reply=(group:string,id:string,parent:string,text:string)=>store.recordOutboundMessage({
      channelId,chatId:group,chatType:"group",platformMessageId:id,replyToMessageId:parent,msgType:"text",contentPreview:text,
    });
    reply("fixture-a","reply-a","msg-a","已在订单模块核对。");
    reply("fixture-b","reply-b","msg-b","今天活动已盘点。");
    reply("fixture-a","wrong-group","msg-b","CROSS GROUP SECRET");
    reply("fixture-a","legacy-reply","legacy","UNVERIFIED REPLY SECRET");
    reply("fixture-b","recalled","msg-b","RECALLED SECRET");
    store.markOutboundMessageRecalled(channelId,"recalled");
    manager.requireInstance(peer.id).operator.store.recordOutboundMessage({channelId,chatId:"fixture-a",chatType:"group",
      platformMessageId:"peer-msg",replyToMessageId:"msg-a",contentPreview:"OTHER ASSISTANT SECRET"});
    const read=handlers.get(A.workGroupFeed)!;
    const view=async()=>await read(owner,entry.id,24) as import("../src/shared/work-group-feed").WorkGroupFeed;
    const currentThread=service.store.state.currentThreadId;
    const currentDraft=service.store.state.draft;
    const projected=await view();
    expect(projected.messages.map(m=>m.group).sort()).toEqual(["研发群","运营群"].sort());
    const {MORI_TRAY_CHANNELS:T}=await import("../src/shared/mori-tray");
    const trayRead=handlers.get(T.workGroupFeed)!;
    await expect(Promise.resolve(trayRead(owner,entry.id,24))).rejects.toThrow("菜单栏小窗");
    await expect(Promise.resolve(trayRead({},entry.id,24))).rejects.toThrow("菜单栏小窗");
    manager.registry.setActiveAssistantId(peer.id);
    expect(await trayRead(tray,entry.id,24)).toEqual(projected);
    expect(manager.registry.getActiveAssistantId()).toBe(peer.id);
    expect((await trayRead(tray,peer.id,24) as typeof projected).messages).toEqual([]);
    manager.registry.setActiveAssistantId(entry.id);
    const groupA=projected.messages.find(m=>m.group==="研发群")!;
    expect(groupA).toMatchObject({sender:"小王",text:"@Shell 查一下订单",at:"2026-12-29T10:01:02.000Z",status:"replied"});
    expect(groupA.replies).toHaveLength(1);
    expect(groupA.replies[0]).toMatchObject({sender:"Shell 测试",text:"已在订单模块核对。",recalled:false});
    const groupB=projected.messages.find(m=>m.group==="运营群")!;
    expect(groupB).toMatchObject({sender:"小李",text:"盘点今天活动",status:"replied"});
    expect(groupB.replies.map(r=>r.text).sort()).toEqual(["今天活动已盘点。","回复已撤回"].sort());
    expect(JSON.stringify(projected)).not.toMatch(/SECRET|PRIVATE|LEGACY|UNVERIFIED|msg-a|msg-b|u-alice|fixture-tenant/);
    const {createElement}=await import("react");
    const {renderLocalized}=await import("./i18n-test");
    const {WorkAssistantGroupFeed}=await import("../src/renderer/WorkAssistantGroupFeed");
    const html=renderLocalized(createElement(WorkAssistantGroupFeed,{view:projected}),"zh-CN");
    expect(html).toContain("飞书群消息");
    expect(html).toContain("小王");
    expect(html).toContain("研发群");
    expect(html).toContain("回复此群消息");
    expect(html).toContain("Shell 测试");
    expect(html).toContain("已在订单模块核对。");
    expect(html).not.toMatch(/SECRET|PRIVATE|LEGACY|UNVERIFIED/);
    expect(service.store.state.currentThreadId).toBe(currentThread);
    expect(service.store.state.draft).toBe(currentDraft);
    await expect(Promise.resolve(read({},entry.id,24))).rejects.toThrow("主窗口");
    expect((await read(owner,peer.id,24) as typeof projected).messages).toEqual([]);
    // A long reply uses the full matching sent command, never a pending draft or
    // a sent row with a different original address/audit prefix.
    const prefix="核对".repeat(600), longText=prefix+"完整末尾";
    reply("fixture-a","long-verified","msg-a",longText);
    const command=store.enqueueOutbox({channelId,opType:"send_message",payload:{text:longText,address:{
      platform:"feishu",channelId,chatType:"group",chatId:"fixture-a",replyToMessageId:"msg-a"}}});
    store.claimOutbox(command.id);
    store.updateOutboxStatus(command.id,"sent",{messageId:"long-verified",receipt:{messageId:"long-verified"}});
    reply("fixture-a","long-mismatch","msg-a",prefix+"不同已显示预览");
    const mismatch=store.enqueueOutbox({channelId,opType:"send_message",payload:{text:prefix+"PRIVATE OUTBOX CROSS ORIGIN",address:{
      platform:"feishu",channelId,chatType:"group",chatId:"fixture-b",replyToMessageId:"msg-a"}}});
    store.claimOutbox(mismatch.id);
    store.updateOutboxStatus(mismatch.id,"sent",{messageId:"long-mismatch",receipt:{messageId:"long-mismatch"}});
    store.recordOutboundMessage({channelId,chatId:"fixture-a",chatType:"group",platformMessageId:"image-actual",replyToMessageId:"msg-a",
      msgType:"image",contentPreview:"[图片] PRIVATE LOCAL BASENAME"});
    const longView=(await view()).messages.find(m=>m.group==="研发群")!.replies;
    expect(longView.some(r=>r.text===longText&&!r.previewOnly)).toBe(true);
    expect(longView.some(r=>r.text===prefix&&r.previewOnly&&r.previewLength===1200)).toBe(true);
    expect(JSON.stringify(longView)).not.toMatch(/PRIVATE OUTBOX|PRIVATE LOCAL BASENAME/);
    expect(longView.some(r=>r.text==="[已发送图片]")).toBe(true);
    make("fixture-a","u-alice","msg-queued","待处理消息","group",undefined,{state:"pending",batch:"queued",classification:"ambient_pending"});
    const inFlight=make("fixture-a","u-alice","msg-running","实际正在生成汇报","group",undefined,{state:"claimed",batch:"debouncing",classification:"ambient_pending"});
    const byText=async(text:string)=>(await view()).messages.find(m=>m.text===text);
    expect(await byText("待处理消息")).toMatchObject({status:"received",replies:[]});
    expect(await byText("实际正在生成汇报")).toMatchObject({status:"working",replies:[]});
    expect(renderLocalized(createElement(WorkAssistantGroupFeed,{view:await view()}),"zh-CN")).not.toContain("未触发回复");
    reply("fixture-a","first-progress","msg-running","已送达阶段结果");
    expect(await byText("实际正在生成汇报")).toMatchObject({status:"working",replies:[{text:"已送达阶段结果"}]});
    store.saveMessageBatch({...inFlight.batch!,status:"replied",updatedAt:new Date().toISOString()});
    store.inbox.settle(inFlight.key,inFlight.claim!.attemptId!,{state:"consumed",receipt:"main-finished"});
    expect(await byText("实际正在生成汇报")).toMatchObject({status:"replied"});
    // A different action on the same verified source can have unknown
    // transport state even while the first real sent reply remains visible.
    const unknown=store.enqueueOutbox({channelId,opType:"send_message",payload:{address:{platform:"feishu",channelId,chatType:"group",chatId:"fixture-a",replyToMessageId:"msg-running"},sourceKey:"msg-running",authority:inFlight.auth,text:"另一个真实发送动作"}});
    store.claimOutbox(unknown.id);store.updateOutboxStatus(unknown.id,"unknown",{lastError:"synthetic delivery timeout"});
    expect(await byText("实际正在生成汇报")).toMatchObject({status:"unknown",replies:[{text:"已送达阶段结果"}]});
    // An unauthorized/mismatched scope cannot mark another original unknown.
    const mismatchUnknown=store.enqueueOutbox({channelId,opType:"send_message",payload:{address:{platform:"feishu",channelId,chatType:"group",chatId:"fixture-b",replyToMessageId:"msg-b"},sourceKey:"msg-b",authority:inFlight.auth,text:"CROSS UNKNOWN"}});
    store.claimOutbox(mismatchUnknown.id);store.updateOutboxStatus(mismatchUnknown.id,"unknown");
    expect((await view()).messages.find(m=>m.group==="运营群")?.status).toBe("replied");
    make("fixture-a","u-alice","msg-quiet","群内普通消息","group",undefined,{state:"consumed",batch:"ignored",classification:"ambient_pending"});
    expect(await byText("群内普通消息")).toMatchObject({status:"quiet",replies:[]});
    make("fixture-a","u-alice","msg-confirm","真实等待授权消息","group",undefined,{state:"consumed",batch:"awaiting_owner"});
    expect(await byText("真实等待授权消息")).toMatchObject({status:"awaiting_owner"});
    make("fixture-a","u-alice","msg-failed","处理确定失败","group",undefined,{state:"consumed",batch:"failed"});
    expect(await byText("处理确定失败")).toMatchObject({status:"failed"});
    const labels=renderLocalized(createElement(WorkAssistantGroupFeed,{view:await view()}),"zh-CN");
    expect(labels).toContain("未触发回复");expect(labels).toContain("处理状态待核对");expect(labels).toContain("待确认");expect(labels).toContain("处理失败");
    // A recalled original is a placeholder even when the previous text remains on disk.
    store.inbox.recall({platform:"feishu",channelId,targetId:entry.id,sourceId:"msg-b"},"fixture-b",[b.auth.scopeId]);
    const afterRecall=(await view()).messages.find(m=>m.group==="运营群")!;
    expect(afterRecall).toMatchObject({text:"消息已撤回",recalled:true,status:"withdrawn"});
    store.topics.revokeScopePrincipal(a.auth.scopeId,a.auth.principalId);
    expect((await view()).messages.some(m=>m.group==="研发群")).toBe(false);
    expect((await trayRead(tray,entry.id,24) as typeof projected).messages.some(m=>m.group==="研发群")).toBe(false);
    const saved=store.getChannelPublic(channelId)!;
    store.saveChannel({id:channelId,platform:"feishu",displayName:saved.displayName,enabled:false,config:saved.config,capabilities:saved.capabilities});
    expect((await view()).messages).toEqual([]);
    expect((await trayRead(tray,entry.id,24) as typeof projected).messages).toEqual([]);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("owner activity pending IPC opens and processes an exact non-selected desktop item without changing main, denies stale/external/forged scope",async()=>{
  const dataDir=makeTempDir("mori-pending-owner-ipc-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>(),owner={owner:true};
  const {manager}=createTestManager(dataDir,new Map(),{},false,{
    isOwnerDesktopFrame:e=>e===owner,
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}},
  });
  try{
    await manager.initialize();
    const inst=manager.requireInstance(PERSONAL_ASSISTANT_ID),service=inst.service,store=inst.operator.store.topics;
    Object.assign(service.settings,{enabled:true});
    const M=(await import("../src/shared/mori-assistant")).MORI_ASSISTANT_CHANNELS;
    const read=handlers.get(M.sidebarTopicActivity)!,act=handlers.get(M.actOnSidebarTopicItem)!;
    const oldRead=handlers.get(M.topicActivity)!,oldAct=handlers.get(M.actOnTopicItem)!;
    const make=async(title:string)=>{
      const threadId="thr_"+crypto.randomUUID(),now=new Date().toISOString();
      service["deps"].conversations.saveThread({id:threadId,title,prompt:"",workspacePath:dataDir,status:"idle",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
      service.store.state.sessions.unshift({threadId,title,createdAt:now});
      const auth=service.resolveDesktopTopicAuthorityForMigration(threadId)!;
      const topic=store.createTopic({scopeId:auth.scopeId,title,auth});
      store.bindSession({topicId:topic.id,threadId,auth});
      const item=inst.operator.store.createTopicWorkItem({topicId:topic.id,title:title+" 核对",objective:"核对真实结果",auth,sourceKey:"source-"+threadId,actionKey:"create"});
      store.registerExecution({itemId:item.id,topicId:topic.id,executionKey:"exec-"+threadId,specRevision:item.specRevision,attempt:"actual-attempt",auth,execution:{key:"exec-"+threadId,status:"queued"}});
      store.recordExecution({itemId:item.id,topicId:topic.id,executionKey:"exec-"+threadId,specRevision:item.specRevision,attempt:"actual-attempt",auth,state:"succeeded",receipt:{status:"completed",result:"实际核对通过"}});
      return {threadId,auth,topic,item};
    };
    const a=await make("待验收事项"),b=await make("主对话");
    await service.selectSession(b.threadId);
    const pendingRead=handlers.get(M.pendingActivityApprovals)!;
    type PendingSnapshot=import("../src/shared/mori-activity-pending").PendingActivityApprovalSnapshot;
    const internal=(await read(owner,inst.id,a.threadId,a.topic.id,a.item.id) as import("../src/shared/assistant-topic-activity").TopicActivityView).topics[0]!.items[0]!;
    expect(internal.stage).toBe("review");expect(internal.actions).not.toContain("review");
    expect((await pendingRead(owner,inst.id) as PendingSnapshot).pendingTopics!.topics.flatMap(t=>t.items)).toHaveLength(0);
    const forged={threadId:a.threadId,topicId:a.topic.id,itemId:a.item.id,expectedRevision:internal.revision,expectedSpecRevision:internal.specRevision,commandId:"invented",action:"review",decisionToken:"fake"};
    await expect(Promise.resolve(act(owner,inst.id,forged))).rejects.toThrow("事项状态已改变");
    const explicit=store.getCurrentWorkItem(a.item.id,a.auth)!;
    store.requestOwnerReview({itemId:explicit.id,topicId:a.topic.id,expectedRevision:explicit.revision,expectedSpecRevision:explicit.specRevision,auth:a.auth,
      prompt:"请亲自核对合成结果",sourceKey:"main-request-owner-review",actionKey:"request"});
    expect((await pendingRead(owner,inst.id) as PendingSnapshot).pendingTopics!.topics.flatMap(t=>t.items)).toEqual([expect.objectContaining({
      id:a.item.id,stage:"user_review",attention:{kind:"review",prompt:"请亲自核对合成结果"}})]);
    const at=await read(owner,inst.id,a.threadId,a.topic.id,a.item.id) as import("../src/shared/assistant-topic-activity").TopicActivityView;
    expect(at.topics).toHaveLength(1);
    const current=at.topics[0]!.items[0]!;
    expect(current).toMatchObject({id:a.item.id,title:"待验收事项 核对",stage:"user_review",ownerReview:{prompt:"请亲自核对合成结果"}});
    expect(current.actions).toContain("review");
    expect(service.store.state.currentThreadId).toBe(b.threadId);
    expect(await oldRead(owner,inst.id,a.threadId)).toEqual({topics:[]});
    const command={threadId:a.threadId,topicId:a.topic.id,itemId:a.item.id,
      expectedRevision:current.revision,expectedSpecRevision:current.specRevision,commandId:"human-confirmed-review",action:"review",decisionToken:current.ownerReview!.token};
    await expect(Promise.resolve(read({},inst.id,a.threadId,a.topic.id,a.item.id))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(act({},inst.id,command))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(read(owner,inst.id,b.threadId,a.topic.id,a.item.id))).rejects.toThrow("原事项授权");
    await expect(Promise.resolve(oldAct(owner,inst.id,command))).rejects.toThrow("当前对话");
    await expect(Promise.resolve(act(owner,inst.id,{...command,action:"approve",decisionToken:"invented"}))).rejects.toThrow(/状态|审批/);
    await expect(Promise.resolve(act(owner,inst.id,{...command,expectedRevision:current.revision+1}))).rejects.toThrow(/更新/);
    expect(store.getCurrentWorkItem(a.item.id,a.auth)?.businessState).toBe("awaiting_review");
    await expect(Promise.resolve(act(owner,inst.id,{...command,decisionToken:"wrong-human-review-token"}))).rejects.toThrow(/请求|验收/);
    await act(owner,inst.id,command);
    expect(store.getCurrentWorkItem(a.item.id,a.auth)?.businessState).toBe("accepted");
    expect(service.store.state.currentThreadId).toBe(b.threadId);
    const done=await read(owner,inst.id,a.threadId,a.topic.id,a.item.id) as typeof at;
    expect(done.topics[0]!.items[0]).toMatchObject({stage:"done",actions:[]});
    expect((await pendingRead(owner,inst.id) as PendingSnapshot).pendingTopics!.topics.flatMap(t=>t.items)).toHaveLength(0);
    await expect(Promise.resolve(act(owner,inst.id,command))).rejects.toThrow("事项状态已改变");
    // The sidebar must preserve exact non-primary controls, not only reviews.
    const received=inst.operator.store.createTopicWorkItem({topicId:a.topic.id,title:"收到的待跟进事项",objective:"整理计划",auth:a.auth,sourceKey:"received-synthetic",actionKey:"create"});
    const dest=store.createTopic({scopeId:a.auth.scopeId,title:"同一范围的合法话题",auth:a.auth});
    inst.operator.store.createTopicWorkItem({topicId:dest.id,title:"不得投影的另一个事项",objective:"仅此目的话题可见详情",auth:a.auth,sourceKey:"dest-only",actionKey:"create"});
    store.updateWorkFollowUp({topicId:a.topic.id,itemId:received.id,expectedRevision:received.revision,expectedSpecRevision:received.specRevision,
      nextFollowUpAt:"2030-01-01T00:00:00.000Z",sourceKey:"set-future",actionKey:"schedule",auth:a.auth});
    const detail=await read(owner,inst.id,a.threadId,a.topic.id,received.id) as typeof at;
    const receivedRow=detail.topics.find(t=>t.id===a.topic.id)!.items[0]!;
    expect(receivedRow.stage).toBe("received");
    expect(receivedRow.actions).toEqual(expect.arrayContaining(["revise","append","cancel_future","move"]));
    expect(detail.topics.find(t=>t.id===dest.id)).toMatchObject({title:dest.title,summary:"",items:[]});
    expect(JSON.stringify(detail)).not.toContain("不得投影的另一个事项");
    const cancel={threadId:a.threadId,topicId:a.topic.id,itemId:received.id,expectedRevision:receivedRow.revision,expectedSpecRevision:receivedRow.specRevision,
      commandId:"confirmed-future-only",action:"cancel_future"};
    await act(owner,inst.id,cancel);
    expect(inst.operator.store.getWorkItem(received.id)?.nextFollowUpAt).toBeUndefined();
    const freshRow=(await read(owner,inst.id,a.threadId,a.topic.id,received.id) as typeof at).topics[0]!.items[0]!;
    expect(freshRow.actions).not.toContain("cancel_future");
    const move={...cancel,commandId:"confirmed-move",action:"move",expectedRevision:freshRow.revision,targetTopicId:dest.id};
    await expect(Promise.resolve(act(owner,inst.id,{...move,targetTopicId:b.topic.id}))).rejects.toThrow("事项状态已改变");
    await act(owner,inst.id,move);
    expect(store.getCurrentWorkItem(received.id,a.auth)?.topicId).toBe(dest.id);
    expect(service.store.state.currentThreadId).toBe(b.threadId);
    const stale=await make("授权变化事项");
    const staleItem=store.getCurrentWorkItem(stale.item.id,stale.auth)!;
    store.requestOwnerReview({itemId:staleItem.id,topicId:stale.topic.id,expectedRevision:staleItem.revision,expectedSpecRevision:staleItem.specRevision,auth:stale.auth,
      prompt:"需要原用户验收",sourceKey:"stale-owner-request",actionKey:"request"});
    const staleView=await read(owner,inst.id,stale.threadId,stale.topic.id,stale.item.id) as import("../src/shared/assistant-topic-activity").TopicActivityView;
    const seen=staleView.topics[0]!.items[0]!;
    store.revokeScopePrincipal(stale.auth.scopeId,stale.auth.principalId);
    await expect(Promise.resolve(act(owner,inst.id,{threadId:stale.threadId,topicId:stale.topic.id,itemId:stale.item.id,
      expectedRevision:seen.revision,expectedSpecRevision:seen.specRevision,commandId:"stale-review",action:"review",decisionToken:seen.ownerReview!.token}))).rejects.toThrow("原事项授权");

    // The same active-owner check, exact pending record and token apply to
    // real operator approvals, not just Topic controls.
    const pending=handlers.get(M.pendingActivityApprovals)!,resolve=handlers.get(M.resolvePendingActivityApproval)!;
    const seed=(target:typeof inst,content:string)=>target.operator.store.saveMemoryProposal({
      id:"same-proposal-id",type:"fact",visibilityScope:"owner_only",title:"需要确认记忆",content,importance:.5,pinned:false,
      proposalKind:"ordinary",reason:"待用户决定",status:"pending_owner",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
    seed(inst,"仅此助理的待确认内容");
    const approvals=await pending(owner,inst.id) as import("../src/shared/mori-activity-pending").PendingActivityApprovalSnapshot;
    const proposal=approvals.approvals.find(x=>x.kind==="memory")!;
    expect(proposal.kind).toBe("memory");
    await expect(Promise.resolve(resolve({},inst.id,{kind:"memory",ref:proposal.ref,token:proposal.token,action:"reject"}))).rejects.toThrow("主窗口");
    const other=await manager.createWorkAssistant({name:"另一助理",roleTitle:"测试"}),otherInst=manager.requireInstance(other.id);
    seed(otherInst,"不同助理的内容");
    manager.registry.setActiveAssistantId(inst.id);
    await expect(Promise.resolve(pending(owner,other.id))).rejects.toThrow("当前助理");
    await expect(Promise.resolve(resolve(owner,other.id,{kind:"memory",ref:proposal.ref,token:proposal.token,action:"reject"}))).rejects.toThrow("当前助理");
    manager.registry.setActiveAssistantId(other.id);
    await expect(Promise.resolve(resolve(owner,other.id,{kind:"memory",ref:proposal.ref,token:proposal.token,action:"reject"}))).rejects.toThrow("已变化");
    manager.registry.setActiveAssistantId(inst.id);
    await expect(Promise.resolve(resolve(owner,inst.id,{kind:"memory",ref:proposal.ref,token:proposal.token,action:"reject",recipient:"forged"}))).rejects.toThrow("参数无效");
    expect(await resolve(owner,inst.id,{kind:"memory",ref:proposal.ref,token:proposal.token,action:"reject"})).toEqual({state:"rejected"});
    expect((await pending(owner,inst.id) as typeof approvals).approvals).toHaveLength(0);
    await expect(Promise.resolve(resolve(owner,inst.id,{kind:"memory",ref:proposal.ref,token:proposal.token,action:"reject"}))).rejects.toThrow("已经处理");
    expect(otherInst.operator.store.getMemoryProposal("same-proposal-id")?.status).toBe("pending_owner");
    expect(service.store.state.currentThreadId).toBe(b.threadId);

    // Recent resolved history must never bury an older actual desktop
    // approval. Original IM-only authorization is not a desktop action.
    const commonCard={batchId:"fixture-card-batch",channelId:"feishu:fixture",originAddress:{platform:"feishu" as const,
      channelId:"feishu:fixture",chatType:"group" as const,chatId:"fixture-group",threadKey:"main"},
      requesterPrincipalId:"fixture-requester",requesterName:"合成同事",projectPath:"",mode:"readonly" as const,
      summary:"原请求",rawMessage:"原请求",createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-01T00:00:00.000Z"};
    inst.operator.store.saveRequestCard({...commonCard,id:"RC-001",title:"久待确认的真实旧请求",status:"pending_owner"},1);
    inst.operator.store.createImApproval({...commonCard,id:"RC-002",title:"仅原飞书批准",status:"pending_owner"},2,"fixture-owner","仅本次","project");
    for(let n=3;n<=57;n++)inst.operator.store.saveRequestCard({...commonCard,id:"RC-"+String(n).padStart(3,"0"),
      title:"已处理历史",status:"rejected",createdAt:"2026-12-28T00:00:00.000Z",updatedAt:"2026-12-28T00:00:00.000Z"},n);
    expect(inst.operator.getSnapshot().requestCards).not.toContainEqual(expect.objectContaining({id:"RC-001"}));
    const prioritized=await pending(owner,inst.id) as typeof approvals;
    expect(prioritized.approvals.filter(x=>x.kind==="request").map(x=>x.record.title)).toEqual(["久待确认的真实旧请求"]);

    const external=await service.resolveOrCreateImSession("feishu:fixture-external","原飞书对话","feishu");
    const channelId=inst.operator.defaultFeishuChannelId;
    const principal=await configureVerifiedTestOwner(inst.operator,"fixture-external","fixture-owner");
    const msg:NormalizedInboundMessage={channelId,platform:"feishu",platformEventId:"external-event",platformMessageId:"external-msg",
      senderType:"user",senderPlatformId:"fixture-owner",mentionedBot:true,text:"原飞书任务",attachments:[],occurredAt:new Date().toISOString(),rawMeta:{},
      address:{channelId,platform:"feishu",chatType:"direct",chatId:"fixture-external",threadKey:"main",replyToMessageId:"external-msg"}};
    const externalAuth=inst.operator.topicAuthority(msg,principal);
    const externalTopic=store.createTopic({scopeId:externalAuth.scopeId,title:"原飞书待处理",auth:externalAuth});
    store.bindSession({topicId:externalTopic.id,threadId:external,auth:externalAuth});
    const extItem=inst.operator.store.createTopicWorkItem({topicId:externalTopic.id,title:"飞书任务",objective:"检查原会话",auth:externalAuth,sourceKey:"external-root",actionKey:"item"});
    store.registerExecution({executionKey:"ext-fact",itemId:extItem.id,topicId:externalTopic.id,specRevision:1,attempt:"one",auth:externalAuth,execution:{key:"ext-fact",status:"queued"}});
    store.recordExecution({executionKey:"ext-fact",itemId:extItem.id,topicId:externalTopic.id,specRevision:1,attempt:"one",auth:externalAuth,state:"succeeded",receipt:{status:"completed"}});
    const extCurrent=store.getCurrentWorkItem(extItem.id,externalAuth)!;
    expect(()=>store.requestOwnerReview({itemId:extItem.id,topicId:externalTopic.id,expectedRevision:extCurrent.revision,expectedSpecRevision:extCurrent.specRevision,
      auth:externalAuth,prompt:"不借用桌面身份",sourceKey:"external-owner-review",actionKey:"request"})).toThrow(/原桌面主人/);
    await expect(Promise.resolve(read(owner,inst.id,external,externalTopic.id,extItem.id))).rejects.toThrow("原事项授权");
    expect(service.store.state.currentThreadId).toBe(b.threadId);
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("owner follow-up IPC lists only persisted original-scope work, updates future schedules and preserves main selection",async()=>{
  const dir=makeTempDir("mori-follow-ups-ipc-"),owner={owner:true};
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const {manager,schedules}=createTestManager(dir,new Map(),{},false,{isOwnerDesktopFrame:e=>e===owner,
    ipcMain:{handle:(k,cb)=>{handlers.set(k,cb)},removeHandler:k=>{handlers.delete(k)}}});
  try{
    await manager.initialize();
    const inst=manager.requireInstance(PERSONAL_ASSISTANT_ID),service=inst.service,store=inst.operator.store,topics=store.topics;
    const channels=(await import("../src/shared/mori-assistant")).MORI_ASSISTANT_CHANNELS;
    const list=handlers.get(channels.followUps)!,act=handlers.get(channels.actOnFollowUp)!;
    type Row=import("../src/shared/mori-follow-ups").MoriFollowUpRow;
    const make=(title:string)=>{
      const threadId="thr_"+crypto.randomUUID(),now=new Date().toISOString();
      service["deps"].conversations.saveThread({id:threadId,title,prompt:"",workspacePath:dir,status:"idle",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
      service.store.state.sessions.unshift({threadId,title,createdAt:now});
      const auth=service.resolveDesktopTopicAuthorityForMigration(threadId)!;
      const topic=topics.createTopic({scopeId:auth.scopeId,title,auth});topics.bindSession({topicId:topic.id,threadId,auth});
      const item=store.createTopicWorkItem({topicId:topic.id,title,objective:"实际安排",auth,sourceKey:threadId,actionKey:"create"});
      return {threadId,auth,topic,item};
    };
    const follow=make("真实跟进"),ambient=make("普通活动"),stale=make("撤权跟进");
    await service.selectSession(ambient.threadId);
    const future=new Date(Date.now()+3600000).toISOString(),later=new Date(Date.now()+7200000).toISOString();
    for(const seed of [follow,stale])topics.updateWorkFollowUp({itemId:seed.item.id,topicId:seed.topic.id,expectedRevision:seed.item.revision,expectedSpecRevision:seed.item.specRevision,auth:seed.auth,sourceKey:"schedule-"+seed.threadId,actionKey:"time",nextFollowUpAt:future});
    topics.revokeScopePrincipal(stale.auth.scopeId,stale.auth.principalId);
    const legacy=store.saveWorkItem({title:"合法旧跟进",objective:"旧事项",nextFollowUpAt:future,visibilityScope:"owner_only"});
    store.saveWorkItem({title:"未知旧群跟进",objective:"不应借本机读",notifyChannel:"feishu",visibilityScope:"owner_only"});
    const {SchedulingService}=await import("../src/main/scheduling-service");
    const svc=new SchedulingService(schedules,{inheritProfile:()=>({workspacePath:dir,executionProfile:{coreKind:"codex",runtimeConfig:{} as never}}),
      validateProfile:()=>{},assertThread:()=>{},assertAssistantAction:()=>{},canDispatch:()=>false,dispatch:async()=>{throw Error("no external dispatch in fixture")},
      inspect:()=>({status:"pending"}),onChanged:()=>{},onError:()=>{}});
    // Use the actual scheduling service with fake native command endpoint only.
    const invoke=service["deps"].invoke;
    service["deps"].invoke=async(channel,args)=>{
      if(channel==="scheduling:update")return svc.update(args[0] as import("../src/shared/scheduling").ScheduleUpdateInput);
      if(channel==="scheduling:delete"){svc.remove(args[0] as string,{source:"user"},args[1] as number);return;}
      return invoke(channel,args);
    };
    const scheduled=svc.create({kind:"assistant_action",name:"原定时提醒",prompt:"检查提醒",requestId:"synthetic-schedule",
      threadId:follow.threadId,action:{type:"reminder"},notification:{channel:"desktop"},trigger:{type:"at",at:future}});
    expect(schedules.hasUnresolvedAssistantSchedules([follow.threadId])).toBe(true);
    expect(schedules.hasUnresolvedAssistantSchedules([ambient.threadId])).toBe(false);
    expect(manager.listSummaries().find(a=>a.id===inst.id)?.removalBlocked).toBe(true);
    let rows=await list(owner,inst.id) as Row[];
    expect(rows.map(r=>r.title).sort()).toEqual(["原定时提醒","合法旧跟进","真实跟进"].sort());
    const get=(id:string)=>rows.find(r=>r.id===id)!;
    const cmd=(r:Row,action:string)=>({kind:r.kind,id:r.id,revision:r.revision,...(r.specRevision!==undefined?{specRevision:r.specRevision}:{}),commandId:crypto.randomUUID(),action});
    expect(get(follow.item.id)).toMatchObject({kind:"topic",group:"waiting",nextAt:future,canCancel:true,canReschedule:true});
    await expect(Promise.resolve(list({},inst.id))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(act({},inst.id,cmd(get(follow.item.id),"cancel")))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(act(owner,"other",cmd(get(follow.item.id),"cancel")))).rejects.toThrow("当前助理");
    await expect(Promise.resolve(act(owner,inst.id,{...cmd(get(follow.item.id),"reschedule"),nextAt:later,recipient:"forged"}))).rejects.toThrow("参数无效");
    await act(owner,inst.id,{...cmd(get(follow.item.id),"reschedule"),nextAt:later});
    expect(store.getWorkItem(follow.item.id)?.nextFollowUpAt).toBe(later);
    await expect(Promise.resolve(act(owner,inst.id,cmd(get(follow.item.id),"cancel")))).rejects.toThrow("跟进状态");
    rows=await list(owner,inst.id) as Row[];
    await act(owner,inst.id,cmd(get(follow.item.id),"cancel"));
    expect(store.getWorkItem(follow.item.id)?.nextFollowUpAt).toBeUndefined();
    await act(owner,inst.id,{...cmd(get(legacy.id),"edit_legacy"),title:"已编辑旧跟进",objective:"原事项更新"});
    expect(store.getWorkItem(legacy.id)?.title).toBe("已编辑旧跟进");
    await act(owner,inst.id,{...cmd(get(scheduled.id),"reschedule"),nextAt:later});
    expect(schedules.get(scheduled.id)?.nextRunAt).toBe(later);
    rows=await list(owner,inst.id) as Row[];
    expect(get(follow.item.id)).toMatchObject({group:"history",canCancel:false,canReschedule:false});
    await act(owner,inst.id,cmd(get(scheduled.id),"cancel"));
    expect(schedules.get(scheduled.id)).toBeUndefined();
    expect(schedules.hasUnresolvedAssistantSchedules([follow.threadId])).toBe(false);
    expect(service.store.state.currentThreadId).toBe(ambient.threadId);
  }finally{await manager.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test("migration keeps task-only legacy records in read-only history instead of the primary desktop entry or unfinished topics",async()=>{
  const dataDir=makeTempDir("mori-primary-origin-proof-");
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>(),owner={owner:true};
  const {manager,conversations}=createTestManager(dataDir,new Map(),{},false,{
    isOwnerDesktopFrame:e=>e===owner,ipcMain:{handle:(k,cb)=>handlers.set(k,cb),removeHandler:k=>handlers.delete(k)}
  });
  try {
    await manager.initialize();
    const assistant=await manager.createWorkAssistant({name:"主入口测试",roleTitle:"工作"});
    const inst=manager.requireInstance(assistant.id),service=inst.service,store=inst.operator.store.topics,s=service.store.state;
    manager.registry.setActiveAssistantId(assistant.id);Object.assign(service.settings,{enabled:true});
    const add=(id:string,title:string,source:"task"|"desktop"|"wechat"|"unknown",introduced=false)=>{
      const at="2026-12-13T01:00:00Z",turn="mori-run-"+id,user="mori-user-"+id;
      conversations.saveThread({id,title,prompt:"",workspacePath:service.workspacePath,status:"completed",message:"",createdAt:at,updatedAt:at,coreKind:"codex"});
      s.sessions.unshift({threadId:id,title,createdAt:at,...(introduced?{introducedChannels:["wechat" as const]}:{})});
      const v2=conversations.conversationV2();
      v2.appendRuntime({conversationId:id,eventId:crypto.randomUUID(),turnId:turn,messageId:user,type:"message.created",occurredAt:at,
        payload:{role:"user",channel:"answer",body:"隐藏内部提示-"+id,status:"final"}});
      v2.appendRuntime({conversationId:id,eventId:crypto.randomUUID(),turnId:turn,messageId:"answer-"+id,type:"message.created",occurredAt:at,
        payload:{role:"assistant",channel:"answer",body:"历史助理答复-"+id,status:"final"}});
      if(source!=="unknown")s.sourceByMessage[user]=source;
    };
    add("old-task","旧任务回投","task");add("mixed","混合外部会话","desktop",true);add("unsourced","来源未知","unknown");
    s.primaryDesktopThreadId="old-task";s.currentThreadId="old-task";s.draft="原草稿必须保留";
    store.applyLegacyMetadata({sessions:s.sessions}, "owner",id=>service.resolveDesktopTopicAuthorityForMigration(id));
    await service.store.save();
    const {MORI_ASSISTANT_CHANNELS:M}=await import("../src/shared/mori-assistant");
    const snapshot=await handlers.get(M.snapshot)!(owner,undefined,true,assistant.id) as import("../src/shared/mori-assistant").MoriAssistantSnapshot;
    expect(snapshot.currentThreadId).toBeUndefined();
    expect(snapshot.primaryDesktopThreadId).toBeUndefined();
    expect(snapshot.messages).toEqual([]);
    expect(snapshot.draft).toBe("原草稿必须保留");
    expect(s.sessions.map(x=>x.threadId)).toContain("old-task");
    const view=service.desktopTopicSidebar();
    const old=view.topics.find(t=>t.title==="旧任务回投")!;
    expect(old).toMatchObject({historyOnly:true,unfinished:false,items:[],open:false});
    expect(old.sessions).toEqual([]);
    expect(view.unassigned.find(s=>s.threadId==="old-task")).toMatchObject({threadId:"old-task",kind:"conversation",state:"interrupted"});
    expect(JSON.stringify(view)).not.toContain("混合外部会话");
    const history=await handlers.get(M.readTopicSidebarHistory)!(owner,assistant.id,"old-task","conversation") as import("../src/shared/assistant-topic-activity").TopicSidebarHistory;
    expect(history.messages.map(m=>[m.role,m.body,m.source])).toEqual([["assistant","历史助理答复-old-task","历史任务回报"]]);
    expect(s.currentThreadId).toBeUndefined();expect(s.draft).toBe("原草稿必须保留");
    await expect(Promise.resolve(handlers.get(M.readTopicSidebarHistory)!(owner,assistant.id,"mixed","conversation"))).rejects.toThrow("不可查看");
    await expect(Promise.resolve(handlers.get(M.readTopicSidebarHistory)!(owner,assistant.id,"unsourced","conversation"))).rejects.toThrow("不可查看");
    // A genuine original desktop input, even in an older legacy session,
    // remains available as the actual primary without synthesizing a new grant.
    add("real-desktop","真的桌面对话","desktop");
    store.applyLegacyMetadata({sessions:s.sessions},"owner",id=>service.resolveDesktopTopicAuthorityForMigration(id));
    await service.openMainDesktopConversation();
    const restored=await service.snapshot(undefined,true);
    expect(restored.primaryDesktopThreadId).toBe("real-desktop");
    expect(restored.currentThreadId).toBe("real-desktop");
    expect(restored.messages.map(m=>m.body)).toContain("历史助理答复-real-desktop");
    expect(restored.messages.map(m=>m.body)).not.toContain("历史助理答复-old-task");
    expect(restored.draft).toBe("原草稿必须保留");
  }finally{await manager.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("pending activity projection IPC publishes changed revisions only to the active owner scope, including real approval resolution and revocation",async()=>{
  const dir=makeTempDir("pending-owner-push-"),owner={owner:true};
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  type Event=import("../src/shared/mori-activity-pending").PendingActivityChanged;
  type Snapshot=import("../src/shared/mori-activity-pending").PendingActivityApprovalSnapshot;
  const events:Event[]=[];
  const {manager}=createTestManager(dir,new Map(),{},false,{isOwnerDesktopFrame:e=>e===owner,
    ipcMain:{handle:(k,cb)=>handlers.set(k,cb),removeHandler:k=>{handlers.delete(k);}},broadcastPendingActivityChanged:event=>events.push(event)});
  try{
    await manager.initialize();
    const inst=manager.requireInstance(PERSONAL_ASSISTANT_ID),service=inst.service,operator=inst.operator,store=operator.store.topics;
    const C=(await import("../src/shared/mori-assistant")).MORI_ASSISTANT_CHANNELS,read=handlers.get(C.pendingActivityApprovals)!,resolve=handlers.get(C.resolvePendingActivityApproval)!;
    const initial=await read(owner,inst.id) as Snapshot;
    expect(initial.approvals).toHaveLength(0);
    await expect(Promise.resolve(read({},inst.id))).rejects.toThrow("主窗口");
    operator.notifyChanged();operator.notifyChanged();expect(events).toHaveLength(0);
    const now=new Date().toISOString();
    const seed=(target:typeof inst,title:string)=>target.operator.store.saveMemoryProposal({
      id:"real-memory",type:"fact",visibilityScope:"owner_only",title,content:"真实待确认内容",importance:.5,pinned:false,
      proposalKind:"ordinary",reason:"待用户决定",status:"pending_owner",createdAt:now,updatedAt:now});
    seed(inst,"记忆审批出现");operator.notifyChanged();
    const added=events.at(-1)!;
    expect(added).toMatchObject({assistantId:inst.id,snapshot:{approvals:[{kind:"memory",record:{title:"记忆审批出现"}}]}});
    expect(added.revision).toBeGreaterThan(initial.revision!);
    const before=events.length;for(let n=0;n<50;n++)operator.notifyChanged();expect(events).toHaveLength(before);
    const row=added.snapshot!.approvals[0]!;
    await resolve(owner,inst.id,{kind:"memory",ref:row.ref,token:row.token,action:"reject"});
    expect(events.at(-1)!.snapshot!.approvals).toHaveLength(0);
    expect(events.at(-1)!.revision).toBeGreaterThan(added.revision);
    // Real native scoped result waiting for review, then scope revocation.
    const threadId="thr_"+crypto.randomUUID();
    service["deps"].conversations.saveThread({id:threadId,title:"授予的范围",prompt:"",workspacePath:dir,status:"idle",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
    service.store.state.sessions.unshift({threadId,title:"授予的范围",createdAt:now});
    const auth=service.resolveDesktopTopicAuthorityForMigration(threadId)!,topic=store.createTopic({scopeId:auth.scopeId,title:"授权话题",auth});
    store.bindSession({topicId:topic.id,threadId,auth});
    const item=operator.store.createTopicWorkItem({topicId:topic.id,title:"权限撤销前待验收",objective:"真实结果",auth,sourceKey:"real-review-source",actionKey:"create"});
    store.registerExecution({itemId:item.id,topicId:topic.id,executionKey:"receipt",specRevision:1,attempt:"one",auth,execution:{key:"receipt",status:"queued"}});
    store.recordExecution({itemId:item.id,topicId:topic.id,executionKey:"receipt",specRevision:1,attempt:"one",auth,state:"succeeded",receipt:{status:"completed",result:"真实完成"}});
    const previous=events.length;operator.notifyChanged();
    // Ordinary succeeded -> assistant reviewing does not create owner pending push.
    expect(events).toHaveLength(previous);
    const awaiting=store.getCurrentWorkItem(item.id,auth)!;
    store.requestOwnerReview({itemId:item.id,topicId:topic.id,expectedRevision:awaiting.revision,expectedSpecRevision:awaiting.specRevision,
      auth,prompt:"请本人确认结果",sourceKey:"explicit-owner-review",actionKey:"request"});
    operator.notifyChanged();
    const granted=events.at(-1)!;
    expect(granted.snapshot!.pendingTopics!.topics.flatMap(t=>t.items).map(i=>i.title)).toContain("权限撤销前待验收");
    store.revokeScopePrincipal(auth.scopeId,auth.principalId);operator.notifyChanged();
    const revoked=events.at(-1)!;
    expect(revoked.revision).toBeGreaterThan(granted.revision);
    expect(revoked.snapshot!.pendingTopics!.topics.flatMap(t=>t.items).map(i=>i.title)).not.toContain("权限撤销前待验收");
    // Inactive assistant changes must not deliver its approval content to current view.
    const other=await manager.createWorkAssistant({name:"另一个",roleTitle:"隔离"}),otherInst=manager.requireInstance(other.id);
    manager.registry.setActiveAssistantId(inst.id);const last=events.length;
    seed(otherInst,"另一助理私有审批");otherInst.operator.notifyChanged();
    expect(events).toHaveLength(last);
    await expect(Promise.resolve(read(owner,other.id))).rejects.toThrow("当前助理");
    manager.registry.setActiveAssistantId(other.id);
    const otherSnapshot=await read(owner,other.id) as Snapshot;
    expect(otherSnapshot.approvals[0]).toMatchObject({kind:"memory",record:{title:"另一助理私有审批"}});
    expect((await read(owner,other.id) as Snapshot).revision).toBe(otherSnapshot.revision);
  }finally{await manager.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test("P1 owner pending IPC retains manual review after same-scope move and exact fresh user confirmation",async()=>{
  const dir=makeTempDir("audit-owner-move-"),owner={owner:true};
  const handlers=new Map<string,(e:unknown,...args:unknown[])=>unknown>();
  const {manager}=createTestManager(dir,new Map(),{},false,{isOwnerDesktopFrame:e=>e===owner,
    ipcMain:{handle:(k,cb)=>handlers.set(k,cb),removeHandler:k=>{handlers.delete(k);}}});
  try{
    await manager.initialize();
    const inst=manager.requireInstance(PERSONAL_ASSISTANT_ID),service=inst.service,operator=inst.operator,store=operator.store.topics;
    Object.assign(service.settings,{enabled:true});
    const C=(await import("../src/shared/mori-assistant")).MORI_ASSISTANT_CHANNELS;
    const read=handlers.get(C.sidebarTopicActivity)!,act=handlers.get(C.actOnSidebarTopicItem)!,pending=handlers.get(C.pendingActivityApprovals)!;
    const threadId="thr_"+crypto.randomUUID(),now=new Date().toISOString();
    service["deps"].conversations.saveThread({id:threadId,title:"原桌面事项",prompt:"",workspacePath:dir,status:"idle",message:"",createdAt:now,updatedAt:now,coreKind:"codex"});
    service.store.state.sessions.unshift({threadId,title:"原桌面事项",createdAt:now});
    const auth=service.resolveDesktopTopicAuthorityForMigration(threadId)!;
    const source=store.createTopic({scopeId:auth.scopeId,title:"原话题",auth}),destination=store.createTopic({scopeId:auth.scopeId,title:"更正归属",auth});
    store.bindSession({topicId:source.id,threadId,auth});await service.selectSession(threadId);
    const make=(title:string)=>{
      const item=operator.store.createTopicWorkItem({topicId:source.id,title,objective:"核实合成事项",auth,sourceKey:title,actionKey:"create"});
      const common={itemId:item.id,topicId:source.id,executionKey:"exec-"+title,specRevision:1,attempt:"original",auth};
      store.registerExecution({...common,execution:{key:common.executionKey,status:"queued"}});
      store.recordExecution({...common,state:"succeeded",receipt:{status:"completed"}});
      const current=store.getCurrentWorkItem(item.id,auth)!;
      store.requestOwnerReview({itemId:item.id,topicId:source.id,expectedRevision:current.revision,expectedSpecRevision:1,auth,prompt:"请本人实际核对",sourceKey:title,actionKey:"review-request"});
      return store.getCurrentWorkItem(item.id,auth)!;
    };
    const legitimate=make("用户实际确认"),moved=make("仅更正事项归属");
    type View=import("../src/shared/assistant-topic-activity").TopicActivityView;
    type Pending=import("../src/shared/mori-activity-pending").PendingActivityApprovalSnapshot;
    const readItem=async(id:string)=>(await read(owner,inst.id,threadId,source.id,id) as View).topics[0]!.items[0]!;
    const getPending=async()=> (await pending(owner,inst.id) as Pending).pendingTopics!.topics.flatMap(t=>t.items).map(x=>x.id);
    expect(await getPending()).toEqual(expect.arrayContaining([legitimate.id,moved.id]));
    const valid=await readItem(legitimate.id);
    const confirm={threadId,topicId:source.id,itemId:legitimate.id,expectedRevision:valid.revision,expectedSpecRevision:valid.specRevision,
      commandId:"real-owner-accept",action:"review",decisionToken:valid.ownerReview!.token};
    await expect(Promise.resolve(act({},inst.id,confirm))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(act(owner,inst.id,{...confirm,decisionToken:"forged-owner"}))).rejects.toThrow(/请求|验收/);
    await act(owner,inst.id,confirm);
    expect(store.getCurrentWorkItem(legitimate.id,auth)?.businessState).toBe("accepted");
    expect(await getPending()).not.toContain(legitimate.id);
    expect(await getPending()).toContain(moved.id);
    const row=await readItem(moved.id);
    expect(row.stage).toBe("user_review");expect(row.moveTargets).toContain(destination.id);
    const regroup={threadId,topicId:source.id,itemId:moved.id,expectedRevision:row.revision,expectedSpecRevision:row.specRevision,
      commandId:"owner-regroup-only",action:"move",targetTopicId:destination.id};
    await act(owner,inst.id,regroup);
    expect(await getPending()).toContain(moved.id);
    expect(store.getCurrentWorkItem(moved.id,auth)).toMatchObject({topicId:destination.id,businessState:"awaiting_review",specRevision:1});
    expect(store.hasPendingOwnerReview(moved.id,destination.id,auth)).toBeTrue();
    const marker=(store as any).db.prepare("SELECT topic_id, receipt_json FROM assistant_message_bindings WHERE item_id=? AND intent='request_owner_review'").get(moved.id);
    expect(marker.topic_id).toBe(source.id);expect(JSON.parse(marker.receipt_json).settled).toBeUndefined();
    await expect(Promise.resolve(act(owner,inst.id,{...confirm,itemId:moved.id,commandId:"old-review",expectedRevision:row.revision,decisionToken:row.ownerReview!.token}))).rejects.toThrow("原事项授权");
    const destThread=store.currentSession(destination.id,auth)!.threadId;
    const movedRow=(await read(owner,inst.id,destThread,destination.id,moved.id) as View).topics[0]!.items[0]!;
    expect(movedRow.stage).toBe("user_review");
    expect(movedRow.ownerReview!.token).not.toBe(row.ownerReview!.token);
    const newConfirm={threadId:destThread,topicId:destination.id,itemId:moved.id,expectedRevision:movedRow.revision,expectedSpecRevision:1,commandId:"fresh-review",action:"review",decisionToken:movedRow.ownerReview!.token};
    await expect(Promise.resolve(act(owner,inst.id,{...newConfirm,decisionToken:row.ownerReview!.token}))).rejects.toThrow(/请求|验收/);
    await act(owner,inst.id,newConfirm);
    expect(store.getCurrentWorkItem(moved.id,auth)?.businessState).toBe("accepted");
    expect(await getPending()).not.toContain(moved.id);
    // Explicit user withdrawal is different from regrouping or rework and
    // is available only through the real owner-only guarded action.
    const waivable=make("明确转交助理验收"),waiveRow=await readItem(waivable.id);
    expect(waiveRow.actions).toContain("waive_review");
    const waiver={threadId,topicId:source.id,itemId:waivable.id,expectedRevision:waiveRow.revision,expectedSpecRevision:1,
      commandId:"actual-owner-waiver",action:"waive_review",decisionToken:waiveRow.ownerReviewHold!.token};
    await expect(Promise.resolve(act({},inst.id,waiver))).rejects.toThrow("主窗口");
    await expect(Promise.resolve(act(owner,inst.id,{...waiver,decisionToken:waiveRow.ownerReview!.token}))).rejects.toThrow(/要求|内容/);
    await act(owner,inst.id,waiver);
    expect(store.getCurrentWorkItem(waivable.id,auth)?.businessState).toBe("awaiting_review");
    expect(store.hasPendingOwnerReview(waivable.id,source.id,auth)).toBeFalse();
    expect(await getPending()).not.toContain(waivable.id);
    expect(service.store.state.currentThreadId).toBe(threadId);
  }finally{await manager.close();fs.rmSync(dir,{recursive:true,force:true});}
},20000);

test("cold startup restores only proved original personal owner reminders and keeps unavailable WeChat routing",async()=>{
  const dir=makeTempDir("legacy-personal-reminder-"),handles=new Map<string,MockFeishuAdapterHandle>();
  let host=createTestManager(dir,handles,{});
  const ids:string[]=[];
  try{
    await host.manager.initialize();
    const inst=host.manager.requireInstance(PERSONAL_ASSISTANT_ID),service=inst.service,store=inst.operator.store;
    Object.assign(service.settings,{enabled:true});await service.store.save();
    // Reproduce a pre-Topic body: exact command receipt, completed legacy
    // tracker tool output, source identity, and old work rows with no execution.
    const original=await service["acceptMessage"]("主人要求每日按时微信充电提醒","desktop","legacy-reminder-owner",undefined,[]);
    const v2=host.conversations.conversationV2(),runId="mori-run-legacy-reminder-owner";
    const append=(type:Parameters<typeof v2.appendRuntime>[0]["type"],payload:Record<string,unknown>,extra:Record<string,unknown>={})=>
      v2.appendRuntime({conversationId:original.threadId,eventId:crypto.randomUUID(),occurredAt:new Date().toISOString(),turnId:runId,runId,type,payload,...extra});
    append("message.finalized",{status:"final"},{messageId:"mori-user-legacy-reminder-owner"});
    append("run.started",{status:"running"});
    for(const hour of [15,17]){
      const args={title:hour===15?"每天15点手表充电":"每天17点手机充电",objective:`每日 ${hour}:00 +08:00 微信提醒，保留周期`,
        nextFollowUpAt:`2026-12-29T${hour}:00:00+08:00`,notifyChannel:"wechat",followUpPolicy:"remind_owner",
        visibilityScope:"owner_only",initialNote:"主人明确要求微信提醒"};
      const callId="create-"+hour;
      append("tool.started",{name:"mori_work_upsert",input:args},{toolCallId:callId});
      const output=await inst.operator.executeMoriWorkTool("mori_work_upsert",args,{channel:"desktop"}) as {saved:boolean;item:import("../src/shared/im-operator").AssistantWorkItemRecord};
      append("tool.completed",{name:"mori_work_upsert",output},{toolCallId:callId});
      ids.push(output.item.id);
    }
    append("run.completed",{status:"completed"});
    const unknown=store.saveWorkItem({title:"未知来源的微信提醒",objective:"不可猜权",nextFollowUpAt:"2026-12-29T15:00:00+08:00",notifyChannel:"wechat",followUpPolicy:"remind_owner",visibilityScope:"owner_only"});
    const foreign=store.saveWorkItem({title:"其他人的提醒",objective:"不可扩权",nextFollowUpAt:"2026-12-29T17:00:00+08:00",notifyChannel:"wechat",followUpPolicy:"remind_owner",visibilityScope:"external_safe"});
    // Model v1: all standalone legacy reminders had no execution link.
    store.topics.applyLegacyMetadata({sessions:service.store.state.sessions},"owner",id=>service.resolveDesktopTopicAuthorityForMigration(id));
    expect([...ids,unknown.id,foreign.id].map(id=>store.topics.legacyMapping("work_item",id)?.disposition)).toEqual(["quarantined","quarantined","quarantined","quarantined"]);
    const before=ids.map(id=>store.getWorkItem(id)!);
    await service.store.save();
    await host.manager.close();
    host=createTestManager(dir,handles,{});
    await host.manager.initialize();
    const restored=host.manager.requireInstance(PERSONAL_ASSISTANT_ID),rs=restored.operator.store;
    for(const [index,id] of ids.entries()){
      const item=rs.getWorkItem(id)!;
      expect(item.topicId).toBeTruthy();
      expect(item).toMatchObject({id,notifyChannel:"wechat",nextFollowUpAt:before[index]!.nextFollowUpAt,objective:before[index]!.objective,
        createdAt:before[index]!.createdAt,logCount:before[index]!.logCount,visibilityScope:"owner_only",followUpPolicy:"remind_owner"});
      expect(rs.topics.legacyPersonalReminderOrigin(id)).toBe(original.threadId);
    }
    expect(rs.getWorkItem(unknown.id)?.topicId).toBeUndefined();
    expect(rs.getWorkItem(foreign.id)?.topicId).toBeUndefined();
    const {listMoriFollowUps}=await import("../src/main/mori-follow-ups");
    const rows=listMoriFollowUps(restored.service,restored.operator);
    expect(rows.filter(r=>ids.includes(r.id)).map(r=>[r.platform,r.status.includes("原微信接收身份待核对")])).toEqual([["wechat",true],["wechat",true]]);
    Object.assign(restored.service.settings,{enabled:true});
    const calls:string[]=[];
    restored.service.send=async(prompt,source,_command,_images,options)=>{
      expect(source).toBe("schedule");expect(prompt).toContain("不要发微信、补发错过的通知或改发其他渠道");
      const id=options?.legacyPersonalReminderId!,auth=options!.topicAuthority!,item=rs.topics.getCurrentWorkItem(id,auth)!;
      expect(ids).toContain(id);
      expect(options?.topicId).toBe(item.topicId);
      expect(rs.topics.currentSession(item.topicId,auth)?.threadId).toBe(options?.targetThreadId);
      calls.push(id);
      const progress=rs.topics.recordWorkProgress({topicId:item.topicId,itemId:id,auth,expectedRevision:item.revision,expectedSpecRevision:item.specRevision,summary:"原微信接收身份待核对，未发送",sourceKey:_command,actionKey:"progress"});
      const next=new Date(Date.now()+86400000);next.setUTCHours(id===ids[0]?7:9,0,0,0);
      rs.topics.updateWorkFollowUp({topicId:item.topicId,itemId:id,auth,expectedRevision:progress.revision,expectedSpecRevision:item.specRevision,nextFollowUpAt:next.toISOString(),sourceKey:_command,actionKey:"next"});
    };
    const oldRows=ids.map(id=>({item:rs.getWorkItem(id)!,recentLogs:[]}));
    const sweep=await restored.operator["deps"].runWorkTrackerFollowUp!({items:oldRows,trigger:"scheduled_scan"});
    expect(sweep.attemptedItemIds).toEqual(ids);
    expect(calls).toEqual(ids);
    expect(ids.map(id=>rs.getWorkItem(id)?.nextFollowUpAt?.slice(11,16))).toEqual(["07:00","09:00"]);
    await restored.operator["deps"].runWorkTrackerFollowUp!({items:oldRows,trigger:"scheduled_scan"});
    expect(calls).toHaveLength(2); // exact same old versions cannot replay
    const mappedIds=ids.map(id=>rs.getWorkItem(id)?.topicId);
    await host.manager.close();
    host=createTestManager(dir,handles,{});
    await host.manager.initialize();
    const final=host.manager.requireInstance(PERSONAL_ASSISTANT_ID);
    expect(ids.map(id=>final.operator.store.getWorkItem(id)?.topicId)).toEqual(mappedIds);
  }finally{await host.manager.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test("due Topic checks still wake Main for active or unresolved original executions without redispatch",async()=>{
  const dir=makeTempDir("followup-observe-active-");
  const {manager,conversations}=createTestManager(dir,new Map(),{});
  try{
    await manager.initialize();
    const inst=manager.requireInstance(PERSONAL_ASSISTANT_ID),service=inst.service,store=inst.operator.store;
    Object.assign(service.settings,{enabled:true});
    const base=await service["acceptMessage"]("设置几个独立到期检查","desktop","followup-actual-owner",undefined,[]);
    const auth=service.resolveDesktopTopicAuthorityForMigration(base.threadId)!,scope=store.topics.getScope(auth.scopeId)!;
    const due=new Date(Date.now()-10000).toISOString(),ids:string[]=[];
    for(const state of ["running","blocked","unknown","failed"] as const){
      const topic=store.topics.createTopic({scopeId:auth.scopeId,title:state,auth});
      const item=store.createTopicWorkItem({topicId:topic.id,title:state,objective:"仅核查原执行进展",auth,sourceKey:state,actionKey:"create",
        reply:{requestRef:"owner:"+state,address:{platform:"desktop",channelId:scope.channelId,chatId:scope.chatId,threadKey:scope.threadKey}}});
      store.topics.updateWorkFollowUp({topicId:topic.id,itemId:item.id,auth,expectedRevision:item.revision,expectedSpecRevision:1,nextFollowUpAt:due,
        sourceKey:state,actionKey:"time"});
      store.topics.registerExecution({topicId:topic.id,itemId:item.id,specRevision:1,executionKey:"actual-"+state,attempt:"original",auth,execution:{key:"actual-"+state,status:"queued"}});
      store.topics.recordExecution({topicId:topic.id,itemId:item.id,specRevision:1,executionKey:"actual-"+state,attempt:"original",auth,state,...(state==="failed"?{receipt:{needsReconciliation:true}}:{})});
      ids.push(item.id);
    }
    const seen:string[]=[];
    service.send=async(prompt,source,command,_images,options)=>{
      expect(source).toBe("desktop");
      expect(prompt).toContain("本轮只做已授权的只读进展核对");
      expect(prompt).not.toContain("本次巡检无需提醒。");
      const grant=options!.topicAuthority!,key=options!.sourceKey!,action=store.topics.findActionForSource(grant.scopeId,key,"registered_followup_wake",grant)!;
      expect(action).toMatchObject({status:"committed",intent:"register_followup_wake",topicId:options!.topicId});
      expect(action.itemId).toBeTruthy();
      expect(store.topics.currentSession(action.topicId,grant)?.threadId).toBe(options!.targetThreadId);
      seen.push(action.itemId!);
      expect(command.startsWith("work-followup-scheduled-")).toBe(true);
    };
    const result=await inst.operator.runDueWorkFollowUpSweep("scheduled_scan");
    expect(new Set(result.itemIds)).toEqual(new Set(ids));
    expect(new Set(seen)).toEqual(new Set(ids));
    expect(ids.map(id=>store.topics.readExecutionFacts(id,store.getWorkItem(id)!.topicId!,auth)[0]?.state)).toEqual(["running","blocked","unknown","failed"]);
    expect(conversations.getThread(base.threadId)).toBeTruthy();
  }finally{await manager.close();fs.rmSync(dir,{recursive:true,force:true});}
});
