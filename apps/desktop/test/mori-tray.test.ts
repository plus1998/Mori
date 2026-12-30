import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  desktopMoriSessions,
  isDesktopMoriSession,
  isMoriTraySupportedPlatform,
  parseMoriTrayPersistedState,
  resolveTrayThreadId,
  unreadAssistantIdsFrom,
} from "../src/shared/mori-tray";
import { MORI_TRAY_CHANNELS } from "../src/shared/mori-tray";
import { PERSONAL_ASSISTANT_ID } from "../src/shared/mori-assistants";
import { MoriAssistantManager } from "../src/main/mori-assistant-manager";
import { McpStore } from "../src/main/mcp-store";
import { ConversationStore } from "../src/main/conversation-store";
import { SchedulingStore } from "../src/main/scheduling-store";
import type { OperatorSecretCodec } from "../src/main/operator-store";
import type { MoriVaultSecretCodec } from "../src/main/mori-vault-store";
import type { IMChannelAdapter, IMChannelCapabilities, IMChannelHandlers } from "../src/shared/im-channel";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";

const noopSecretCodec: OperatorSecretCodec & MoriVaultSecretCodec = {
  isAvailable: () => true,
  encrypt: (v) => `enc:${v}`,
  decrypt: (v) => (v.startsWith("enc:") ? v.slice(4) : v),
};

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockFeishuAdapter(channelId: string): IMChannelAdapter {
  let handlers: IMChannelHandlers | undefined;
  let state: "disconnected" | "connected" = "disconnected";
  return {
    id: channelId,
    platform: "feishu",
    capabilities: FEISHU_CAPABILITIES as IMChannelCapabilities,
    getStatus: () => ({ channelId, platform: "feishu", state }),
    getBotIdentity: () => ({ openId: `ou_${channelId}`, name: channelId }),
    async start(h) { handlers = h; state = "connected"; h.onStatusChanged({ channelId, platform: "feishu", state: "connected" }); },
    async stop() { state = "disconnected"; handlers?.onStatusChanged({ channelId, platform: "feishu", state: "disconnected" }); },
    async addReaction() {},
    async sendText() { return { messageId: "msg_1" }; },
    async sendCard() { return { messageId: "card_1" }; },
    async patchCard() {},
    async sendDirectToUser() { return { messageId: "dm_1" }; },
  };
}

interface FakeIpc {
  handlers: Map<string, (...args: unknown[]) => unknown>;
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void; removeHandler: (channel: string) => void };
}

function createFakeIpc(): FakeIpc {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  return {
    handlers,
    ipcMain: {
      handle: (channel, fn) => handlers.set(channel, fn),
      removeHandler: (channel) => handlers.delete(channel),
    },
  };
}

function createTestManager(dataDir: string, extra: Record<string, unknown> = {}) {
  const convDb = new DatabaseSync(path.join(dataDir, "conversations.sqlite"));
  const conversations = new ConversationStore(convDb);
  conversations.initialize();
  const schedules = new SchedulingStore(path.join(dataDir, "schedules.sqlite"));
  const mcpStore = new McpStore(new DatabaseSync(path.join(dataDir, "mcp.sqlite")));
  mcpStore.initialize();
  const fake = createFakeIpc();
  const manager = new MoriAssistantManager({
    dataDir,
    personalWorkspaceDir: path.join(dataDir, "personal-workspace"),
    mcpStore,
    ipcMain: fake.ipcMain as never,
    idleReleaseMs: 0,
    trayPlatform: "darwin",
    ...extra,
    createBaseAssistantDeps: () => ({
      schedules,
      notifyScheduled: async () => {},
      dataDir,
      conversations,
      vaultSecretCodec: noopSecretCodec,
      runGit: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      accounts: async () => ({ listAccounts: async () => [] }) as never,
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
      prepareCustomProvider: async () => { throw new Error("not used"); },
      currentProject: () => undefined,
      desktopProjects: () => [{ path: "/tmp/proj-dev", name: "DevProj" }],
      computerUse: {
        status: () => ({ enabled: false, available: false, actionApprovalMode: "always_ask" }),
        listTools: async () => ({ tools: [] }),
        callTool: async () => ({}),
        close: () => {},
      } as never,
      skills: { discover: async () => ({ projectSkills: [], userSkills: [], warnings: [] }) },
      openThread: async () => {},
    }),
    createOperatorBaseDeps: () => ({
      secretCodec: noopSecretCodec,
      desktopProjects: () => [{ path: "/tmp/proj-dev", name: "DevProj" }],
      createFeishuAdapter: (cfg) => createMockFeishuAdapter(cfg.channelId),
    }),
  });
  return { manager, conversations, fake };
}

async function addDesktopSession(
  manager: MoriAssistantManager,
  assistantId: string,
  threadId: string,
  title = "桌面对话",
) {
  const inst = manager.requireInstance(assistantId);
  inst.service.store.state.sessions.unshift({ threadId, title, createdAt: new Date().toISOString() });
  (manager as unknown as { conversations?: unknown });
  // Persist a thread row so isDesktopThread() accepts it.
  const conv = (inst.service as unknown as { deps: { conversations: ConversationStore } }).deps.conversations;
  conv.saveThread({
    id: threadId, title, prompt: title, workspacePath: inst.service.workspacePath,
    status: "idle", message: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  } as never);
  const input="mori-user-"+crypto.randomUUID();
  conv.conversationV2().appendRuntime({conversationId:threadId,eventId:crypto.randomUUID(),turnId:"mori-run-"+crypto.randomUUID(),
    messageId:input,type:"message.created",occurredAt:new Date().toISOString(),payload:{role:"user",channel:"answer",body:title,status:"final"}});
  inst.service.store.state.sourceByMessage[input]="desktop";
  await inst.service.store.save();
  return inst;
}

describe("mori-tray shared helpers", () => {
  test("desktop filtering excludes imPlatform and imSessionByKey values", () => {
    const sessions = [
      { threadId: "thr_desktop", title: "d", createdAt: "2026-01-01" },
      { threadId: "thr_feishu", title: "f", createdAt: "2026-01-01", imPlatform: "feishu" as const },
      { threadId: "thr_wechat", title: "w", createdAt: "2026-01-01" },
    ];
    expect(isDesktopMoriSession(sessions[0]!, { "feishu:default::oc_1": "thr_wechat" })).toBe(true);
    expect(isDesktopMoriSession(sessions[1]!, {})).toBe(false);
    expect(isDesktopMoriSession(sessions[2]!, { "wechat:default::u1": "thr_wechat" })).toBe(false);
    expect(desktopMoriSessions(sessions, { "wechat:default::u1": "thr_wechat" }).map((s) => s.threadId)).toEqual(["thr_desktop"]);
  });

  test("resolveTrayThreadId validates explicit targets and falls back to desktop only", () => {
    const desktop = [{ threadId: "thr_new" }, { threadId: "thr_old" }];
    expect(resolveTrayThreadId({ requestedThreadId: "thr_old", desktopSessions: desktop })).toBe("thr_old");
    expect(() => resolveTrayThreadId({ requestedThreadId: "thr_im", desktopSessions: desktop })).toThrow(/桌面对话/);
    expect(() => resolveTrayThreadId({ requestedThreadId: "thr_forged", desktopSessions: desktop })).toThrow(/桌面对话/);
    expect(resolveTrayThreadId({ currentThreadId: "thr_im", desktopSessions: desktop })).toBe("thr_new");
    expect(resolveTrayThreadId({ currentThreadId: "thr_old", desktopSessions: desktop })).toBe("thr_old");
    expect(resolveTrayThreadId({ desktopSessions: [] })).toBeUndefined();
  });

  test("unread assistant derivation dedupes and skips unknown threads", () => {
    expect(unreadAssistantIdsFrom(["t1", "t2", "t1", "unknown"], { t1: "personal", t2: "work_a" })).toEqual(["personal", "work_a"]);
  });

  test("persisted state parsing validates and dedupes", () => {
    expect(parseMoriTrayPersistedState({ version: 1, enabled: false, unreadThreadIds: ["a", "a", "b"] })).toEqual({ version: 1, enabled: false, unreadThreadIds: ["a", "b"] });
    expect(() => parseMoriTrayPersistedState({ version: 2, enabled: true, unreadThreadIds: [] })).toThrow();
    expect(() => parseMoriTrayPersistedState({ version: 1, enabled: "yes", unreadThreadIds: [] })).toThrow();
  });

  test("only darwin is supported", () => {
    expect(isMoriTraySupportedPlatform("darwin")).toBe(true);
    expect(isMoriTraySupportedPlatform("win32")).toBe(false);
    expect(isMoriTraySupportedPlatform("linux")).toBe(false);
  });
});

describe("mori-tray manager", () => {
  test("trayState defaults enabled, lists only enabled assistants, and persists the switch", async () => {
    const dataDir = makeTempDir("mori-tray-state-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      expect(manager.trayState()).toMatchObject({ enabled: true, assistants: [], unreadThreadIds: [], unreadAssistantIds: [] });
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      expect(manager.trayState().assistants.map((a) => a.id)).toEqual([PERSONAL_ASSISTANT_ID]);
      manager.setTrayEnabled(false);
      expect(manager.trayState().enabled).toBe(false);
      expect(JSON.parse(fs.readFileSync(path.join(dataDir, "mori-tray.json"), "utf8"))).toMatchObject({ enabled: false });
      await manager.close();
      const reopened = createTestManager(dataDir);
      try {
        await reopened.manager.initialize();
        expect(reopened.manager.trayState().enabled).toBe(false);
      } finally {
        await reopened.manager.close();
      }
    } finally {
      await manager.close().catch(() => {});
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("non-darwin hosts report an empty tray state", async () => {
    const dataDir = makeTempDir("mori-tray-win-");
    const { manager } = createTestManager(dataDir, { trayPlatform: "win32" });
    try {
      await manager.initialize();
      Object.assign(manager.requireInstance(PERSONAL_ASSISTANT_ID).service.settings, { enabled: true });
      expect(manager.trayState()).toEqual({ enabled: false, assistants: [], unreadThreadIds: [], unreadAssistantIds: [] });
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("traySnapshot is read-only, desktop-only, and pendingInput is per-thread", async () => {
    const dataDir = makeTempDir("mori-tray-snap-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_a", "A");
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_b", "B");
      const imThreadId = await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      personal.service.store.state.currentThreadId = imThreadId;
      await personal.service.store.save();

      const snap = await manager.traySnapshot(PERSONAL_ASSISTANT_ID);
      expect(snap.currentThreadId).toBe("thr_desktop_b");
      expect(snap.sessions.map((s) => s.threadId)).not.toContain(imThreadId);
      expect(snap.sessions.every((s) => !s.imPlatform)).toBe(true);
      expect(personal.service.store.state.currentThreadId).toBe(imThreadId);

      await expect(manager.traySnapshot(PERSONAL_ASSISTANT_ID, imThreadId)).rejects.toThrow(/桌面对话/);
      await expect(manager.traySnapshot(PERSONAL_ASSISTANT_ID, "thr_forged")).rejects.toThrow(/桌面对话/);

      const lane = (personal.service as unknown as { laneFor(id: string): Record<string, unknown> }).laneFor("thr_desktop_a");
      lane.pendingInput = { id: "q1", kind: "question", title: "确认？" };
      lane.activeThreadId = "thr_desktop_a";
      // A is a genuine but read-only old conversation. An outstanding question
      // from its lane must never become an authorization button in history.
      expect((await manager.traySnapshot(PERSONAL_ASSISTANT_ID, "thr_desktop_a")).pendingInput).toBeUndefined();
      expect((await manager.traySnapshot(PERSONAL_ASSISTANT_ID)).pendingInput).toBeUndefined();
      const primaryLane=(personal.service as unknown as {laneFor(id:string):Record<string,unknown>}).laneFor("thr_desktop_b");
      primaryLane.activeThreadId="thr_desktop_b";primaryLane.pendingInput={id:"primary-q",kind:"question",title:"当前问题"};
      expect((await manager.traySnapshot(PERSONAL_ASSISTANT_ID)).pendingInput?.id).toBe("primary-q");
      primaryLane.pendingInput=undefined;primaryLane.activeThreadId=undefined;
      lane.pendingInput = undefined;
      lane.activeThreadId = undefined;
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("first tray send initializes one desktop entry without selecting an IM history", async () => {
    const dataDir = makeTempDir("mori-tray-send-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      const imThreadId = await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      expect(personal.service.store.state.currentThreadId).toBeUndefined();

      const first = await manager.traySend(PERSONAL_ASSISTANT_ID, undefined, "你好", "cmd-tray-1", []);
      expect(first.threadId).not.toBe(imThreadId);
      expect(personal.service.store.state.primaryDesktopThreadId).toBe(first.threadId);
      expect(personal.service.store.state.currentThreadId).toBeUndefined();
      expect(personal.service.desktopSessions().map((s) => s.threadId)).toEqual([first.threadId]);

      const second = await manager.traySend(PERSONAL_ASSISTANT_ID, undefined, "继续", "cmd-tray-2", []);
      expect(second.threadId).toBe(first.threadId);
      expect(personal.service.desktopSessions()).toHaveLength(1);

      await expect(manager.traySend(PERSONAL_ASSISTANT_ID, imThreadId, "误投", "cmd-tray-3", [])).rejects.toThrow(/桌面对话/);
      await expect(manager.traySend(PERSONAL_ASSISTANT_ID, "thr_forged", "误投", "cmd-tray-4", [])).rejects.toThrow(/桌面对话/);
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("traySend rejects another assistant's desktop thread", async () => {
    const dataDir = makeTempDir("mori-tray-cross-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const work = await manager.createWorkAssistant({ name: "研发助理", roleTitle: "研发" });
      Object.assign(manager.requireInstance(PERSONAL_ASSISTANT_ID).service.settings, { enabled: true });
      Object.assign(manager.requireInstance(work.id).service.settings, { enabled: true });
      await addDesktopSession(manager, work.id, "thr_work_desktop", "工作");
      await expect(manager.traySend(PERSONAL_ASSISTANT_ID, "thr_work_desktop", "越权", "cmd-cross-1", [])).rejects.toThrow(/桌面对话/);
      await expect(manager.traySnapshot(PERSONAL_ASSISTANT_ID, "thr_work_desktop")).rejects.toThrow(/桌面对话/);
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("unread is added only for new finals/pending on desktop threads and cleared only by markRead for that thread", async () => {
    const dataDir = makeTempDir("mori-tray-unread-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_a", "A");
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_b", "B");
      expect(manager.trayState().unreadThreadIds).toEqual([]);

      const svc = personal.service as unknown as Record<string, unknown>;
      const counts = svc.finalAnswerCounts as Map<string, number>;
      counts.set("thr_desktop_a", 1);
      (manager as unknown as { runTrayCheck: (id: string) => void }).runTrayCheck(PERSONAL_ASSISTANT_ID);
      expect(manager.trayState().unreadThreadIds).toEqual(["thr_desktop_a"]);
      expect(manager.trayState().unreadAssistantIds).toEqual([PERSONAL_ASSISTANT_ID]);

      // A pending question on B adds B only.
      const lane = (personal.service as unknown as { laneFor(id: string): Record<string, unknown> }).laneFor("thr_desktop_b");
      lane.pendingInput = { id: "q1", kind: "approval", title: "允许？" };
      lane.activeThreadId = "thr_desktop_b";
      svc.pendingInputRevisionCounter = (svc.pendingInputRevisionCounter as number) + 1;
      (manager as unknown as { runTrayCheck: (id: string) => void }).runTrayCheck(PERSONAL_ASSISTANT_ID);
      expect(manager.trayState().unreadThreadIds).toEqual(["thr_desktop_a", "thr_desktop_b"]);
      lane.pendingInput = undefined;
      lane.activeThreadId = undefined;

      manager.markTrayRead(PERSONAL_ASSISTANT_ID, "thr_desktop_a");
      expect(manager.trayState().unreadThreadIds).toEqual(["thr_desktop_b"]);
      // Re-running the probe must not resurrect the already-seen final.
      (manager as unknown as { runTrayCheck: (id: string) => void }).runTrayCheck(PERSONAL_ASSISTANT_ID);
      expect(manager.trayState().unreadThreadIds).toEqual(["thr_desktop_b"]);
      expect(() => manager.markTrayRead(PERSONAL_ASSISTANT_ID, "thr_forged")).toThrow();
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("trayOpenMain validates, selects the desktop session, then calls openTrayChat", async () => {
    const dataDir = makeTempDir("mori-tray-open-");
    const opened: string[] = [];
    const { manager } = createTestManager(dataDir, { openTrayChat: async (id: string) => { opened.push(id); } });
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_a", "A");
      const imThreadId = await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      await expect(manager.trayOpenMain(PERSONAL_ASSISTANT_ID, imThreadId)).rejects.toThrow(/桌面对话/);
      expect(opened).toEqual([]);
      await manager.trayOpenMain(PERSONAL_ASSISTANT_ID, "thr_desktop_a");
      expect(personal.service.store.state.currentThreadId).toBe("thr_desktop_a");
      expect(opened).toEqual([PERSONAL_ASSISTANT_ID]);
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("tray IPC handlers route state, snapshot, markRead and openMain", async () => {
    const dataDir = makeTempDir("mori-tray-ipc-");
    const opened: string[] = [];
    const { manager, fake } = createTestManager(dataDir, { openTrayChat: async (id: string) => { opened.push(id); } });
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_a", "A");
      const state = await fake.handlers.get(MORI_TRAY_CHANNELS.state)!(null);
      expect(state).toMatchObject({ enabled: true });
      const snap = await fake.handlers.get(MORI_TRAY_CHANNELS.snapshot)!(null, PERSONAL_ASSISTANT_ID, "thr_desktop_a", undefined);
      expect(snap.currentThreadId).toBe("thr_desktop_a");
      await fake.handlers.get(MORI_TRAY_CHANNELS.markRead)!(null, PERSONAL_ASSISTANT_ID, "thr_desktop_a");
      await fake.handlers.get(MORI_TRAY_CHANNELS.openMain)!(null, PERSONAL_ASSISTANT_ID, "thr_desktop_a");
      expect(opened).toEqual([PERSONAL_ASSISTANT_ID]);
      expect(fake.handlers.has(MORI_TRAY_CHANNELS.hide)).toBe(false);
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
  test("tray send preserves the main-window draft", async () => {
    const dataDir = makeTempDir("mori-tray-draft-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      await personal.service.setDraft("主窗口草稿");
      await manager.traySend(PERSONAL_ASSISTANT_ID, undefined, "测试", "cmd-draft-1", []);
      expect(personal.service.store.state.draft).toBe("主窗口草稿");
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("concurrent first tray sends share one new desktop session", async () => {
    const dataDir = makeTempDir("mori-tray-concurrent-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      const results = await Promise.all([
        manager.traySend(PERSONAL_ASSISTANT_ID, undefined, "first", "cmd-conc-1", []),
        manager.traySend(PERSONAL_ASSISTANT_ID, undefined, "second", "cmd-conc-2", []),
      ]);
      expect(results[0]!.threadId).toBe(results[1]!.threadId);
      expect(personal.service.desktopSessions()).toHaveLength(1);
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("marking one thread read does not swallow another thread's pending approval", async () => {
    const dataDir = makeTempDir("mori-tray-pending-thread-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "a");
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "b");
      const svc = personal.service as unknown as Record<string, unknown>;
      const lane = (personal.service as unknown as { laneFor(id: string): Record<string, unknown> }).laneFor("b");
      lane.activeThreadId = "b";
      lane.pendingInput = { id: "q", kind: "approval", title: "确认" };
      svc.pendingInputRevisionCounter = (svc.pendingInputRevisionCounter as number) + 1;
      manager.markTrayRead(PERSONAL_ASSISTANT_ID, "a");
      (manager as unknown as { runTrayCheck: (id: string) => void }).runTrayCheck(PERSONAL_ASSISTANT_ID);
      expect(manager.trayState().unreadThreadIds).toEqual(["b"]);
      lane.pendingInput = undefined;
      lane.activeThreadId = undefined;
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("trayOpenMain with only IM sessions enters a blank desktop chat and preserves the draft", async () => {
    const dataDir = makeTempDir("mori-tray-im-blank-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      const im = await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      await personal.service.setDraft("主窗口草稿");
      await manager.trayOpenMain(PERSONAL_ASSISTANT_ID);
      expect(personal.service.store.state.currentThreadId).not.toBe(im);
      expect(personal.service.store.state.currentThreadId).toBeUndefined();
      expect(personal.service.store.state.draft).toBe("主窗口草稿");
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("traySnapshot filters other threads' meta, source and activity", async () => {
    const dataDir = makeTempDir("mori-tray-snap-filter-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_desktop_a", "A");
      const lane = (personal.service as unknown as { laneFor(id: string): Record<string, unknown> }).laneFor("thr_other");
      lane.activeThreadId = "thr_other";
      lane.activity = "其他会话活动";
      lane.error = "其他会话错误";
      personal.service.store.state.imMessageMetaByMessage = { im1: { platform: "feishu", chatType: "group", chatName: "测试群" } };
      personal.service.store.state.sourceByMessage = {...personal.service.store.state.sourceByMessage,im1: "feishu" };
      const snap = await manager.traySnapshot(PERSONAL_ASSISTANT_ID, "thr_desktop_a");
      expect(snap.imMessageMetaByMessage?.im1).toBeUndefined();
      expect(snap.sourceByMessage.im1).toBeUndefined();
      expect(snap.activity).toBeUndefined();
      expect(snap.error).toBeUndefined();
      lane.activeThreadId = undefined;
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("non-macOS ignores a corrupt tray file and registers no tray IPC", async () => {
    const dataDir = makeTempDir("mori-tray-nonmac-corrupt-");
    fs.writeFileSync(path.join(dataDir, "mori-tray.json"), "invalid");
    const { manager, fake } = createTestManager(dataDir, { trayPlatform: "win32" });
    try {
      await manager.initialize();
      expect(manager.trayState()).toEqual({ enabled: false, assistants: [], unreadThreadIds: [], unreadAssistantIds: [] });
      expect(fake.handlers.has(MORI_TRAY_CHANNELS.state)).toBe(false);
      expect(fs.readFileSync(path.join(dataDir, "mori-tray.json"), "utf8")).toBe("invalid");
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("macOS corrupt tray file reports an error but does not block assistant startup", async () => {
    const dataDir = makeTempDir("mori-tray-mac-corrupt-");
    fs.writeFileSync(path.join(dataDir, "mori-tray.json"), "invalid");
    const errors: unknown[] = [];
    const { manager } = createTestManager(dataDir, { trayPlatform: "darwin", reportError: (e: unknown) => errors.push(e) });
    try {
      await manager.initialize();
      expect(manager.requireInstance(PERSONAL_ASSISTANT_ID)).toBeTruthy();
      expect(errors.some((e) => e instanceof Error && e.message.includes("菜单栏小窗状态文件损坏"))).toBe(true);
      expect(manager.trayState().enabled).toBe(true);
      expect(fs.readFileSync(path.join(dataDir, "mori-tray.json"), "utf8")).toBe("invalid");
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("trayOpenMain enters blank desktop chat while an IM turn is running", async () => {
    const dataDir = makeTempDir("mori-tray-im-busy-open-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      const im = await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      const lane = (personal.service as unknown as { laneFor(id: string): Record<string, unknown> }).laneFor(im);
      lane.activeTurnRunning = true;
      lane.activeThreadId = im;
      lane.status = "running";
      try {
        await manager.trayOpenMain(PERSONAL_ASSISTANT_ID);
        expect(personal.service.store.state.currentThreadId).not.toBe(im);
        expect(lane.activeThreadId).toBe(im);
        expect(lane.activeTurnRunning).toBe(true);
      } finally {
        lane.activeTurnRunning = false;
        lane.activeThreadId = undefined;
      }
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("traySnapshot for blank desktop chat is idle while an IM turn runs", async () => {
    const dataDir = makeTempDir("mori-tray-im-busy-snap-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      const im = await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      const lane = (personal.service as unknown as { laneFor(id: string): Record<string, unknown> }).laneFor(im);
      lane.activeTurnRunning = true;
      lane.activeThreadId = im;
      lane.status = "running";
      try {
        expect((await manager.traySnapshot(PERSONAL_ASSISTANT_ID)).status).toBe("idle");
      } finally {
        lane.activeTurnRunning = false;
        lane.activeThreadId = undefined;
      }
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("failed tray send surfaces the target thread's persisted error only", async () => {
    const dataDir = makeTempDir("mori-tray-failed-send-");
    const { manager } = createTestManager(dataDir);
    try {
      await manager.initialize();
      const personal = manager.requireInstance(PERSONAL_ASSISTANT_ID);
      Object.assign(personal.service.settings, { enabled: true });
      await personal.service.resolveOrCreateImSession("feishu:default::oc_1", "飞书群", "feishu");
      const sent = await manager.traySend(PERSONAL_ASSISTANT_ID, undefined, "无模型配置时提示错误", "cmd-failed-1", []);
      await Bun.sleep(320);
      const snap = await manager.traySnapshot(PERSONAL_ASSISTANT_ID, sent.threadId);
      expect(snap.status).toBe("error");
      expect(snap.error).toBeTruthy();
      await addDesktopSession(manager, PERSONAL_ASSISTANT_ID, "thr_other_idle", "其他");
      const other = await manager.traySnapshot(PERSONAL_ASSISTANT_ID, "thr_other_idle");
      expect(other.status).toBe("idle");
      expect(other.error).toBeUndefined();
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("tray IPC rejects malformed threadId instead of defaulting", async () => {
    const dataDir = makeTempDir("mori-tray-malformed-");
    const { manager, fake } = createTestManager(dataDir);
    try {
      await manager.initialize();
      Object.assign(manager.requireInstance(PERSONAL_ASSISTANT_ID).service.settings, { enabled: true });
      await expect(fake.handlers.get(MORI_TRAY_CHANNELS.send)!(null, PERSONAL_ASSISTANT_ID, { wrong: true }, "hi", "cmd-bad-1", [])).rejects.toThrow();
      await expect(fake.handlers.get(MORI_TRAY_CHANNELS.snapshot)!(null, PERSONAL_ASSISTANT_ID, 42, undefined)).rejects.toThrow();
      await expect(fake.handlers.get(MORI_TRAY_CHANNELS.openMain)!(null, PERSONAL_ASSISTANT_ID, "")).rejects.toThrow();
      await expect(fake.handlers.get(MORI_TRAY_CHANNELS.send)!(null, PERSONAL_ASSISTANT_ID, "", "hi", "cmd-bad-2", [])).rejects.toThrow();
    } finally {
      await manager.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

});
