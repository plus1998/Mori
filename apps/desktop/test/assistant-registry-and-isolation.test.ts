import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_WORK_ASSISTANT_ID,
  PERSONAL_ASSISTANT_ID,
} from "../src/shared/mori-assistants";
import {
  isMoriBrowserScopeId,
  MORI_BROWSER_SCOPE_ID,
  moriBrowserScopeId,
  parseMoriBrowserScopeAssistantId,
  resolveBrowserScopePartition,
} from "../src/shared/browser";
import { AssistantRegistry } from "../src/main/assistant-registry";
import { OperatorHost } from "../src/main/operator-host";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";

const noopSecretCodec: OperatorSecretCodec = {
  isAvailable: () => true,
  encrypt: (v) => `enc:${v}`,
  decrypt: (v) => (v.startsWith("enc:") ? v.slice(4) : v),
};

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("Phase 1: AssistantRegistry, Browser Partition Isolation & WeChat Decoupling", () => {
  test("initializes built-in personal assistant, creates/updates/deletes isolated work assistants, and forbids deleting personal", () => {
    const dataDir = makeTempDir("mori-reg-");
    const personalWs = path.join(dataDir, "personal-ws");
    try {
      const reg = new AssistantRegistry({ dataDir, personalWorkspaceDir: personalWs });
      const init = reg.initialize();
      expect(init.migratedLegacyOperator).toBe(false);
      expect(reg.list().map((a) => a.id)).toEqual([PERSONAL_ASSISTANT_ID]);

      const dev = reg.createWorkAssistant({
        name: "研发助理",
        roleTitle: "后端研发",
        description: "负责代码排查与 PR 审查",
      });
      const pm = reg.createWorkAssistant({
        name: "产品助理",
        roleTitle: "产品文档",
        description: "负责 PRD 与需求澄清",
      });

      expect(dev.kind).toBe("work");
      expect(pm.kind).toBe("work");
      expect(dev.id).not.toBe(pm.id);

      const personalPaths = reg.resolvePaths(PERSONAL_ASSISTANT_ID);
      const devPaths = reg.resolvePaths(dev.id);
      const pmPaths = reg.resolvePaths(pm.id);

      // Every critical resource path is physically isolated across personal, dev, and pm.
      expect(new Set([personalPaths.stateFilePath, devPaths.stateFilePath, pmPaths.stateFilePath]).size).toBe(3);
      expect(new Set([personalPaths.vaultFilePath, devPaths.vaultFilePath, pmPaths.vaultFilePath]).size).toBe(3);
      expect(new Set([personalPaths.codexHomeDir, devPaths.codexHomeDir, pmPaths.codexHomeDir]).size).toBe(3);
      expect(new Set([personalPaths.workspaceDir, devPaths.workspaceDir, pmPaths.workspaceDir]).size).toBe(3);
      expect(new Set([personalPaths.storeDbPath, devPaths.storeDbPath, pmPaths.storeDbPath]).size).toBe(3);
      expect(new Set([personalPaths.knowledgeDir, devPaths.knowledgeDir, pmPaths.knowledgeDir]).size).toBe(3);
      expect(new Set([personalPaths.browserScopeId, devPaths.browserScopeId, pmPaths.browserScopeId]).size).toBe(3);
      expect(personalPaths.wechatFilePath).toBeTruthy();
      expect(devPaths.wechatFilePath).toBeUndefined();
      expect(pmPaths.wechatFilePath).toBeUndefined();

      // Persistence & reload
      reg.setActiveAssistantId(dev.id);
      const reloaded = new AssistantRegistry({ dataDir, personalWorkspaceDir: personalWs });
      reloaded.initialize();
      expect(reloaded.getActiveAssistantId()).toBe(dev.id);
      expect(reloaded.list().map((a) => a.id)).toEqual([PERSONAL_ASSISTANT_ID, dev.id, pm.id]);

      // Forbid deleting personal
      expect(() => reloaded.deleteWorkAssistant(PERSONAL_ASSISTANT_ID)).toThrow("不可删除");

      // Deleting active work assistant resets active back to personal and cleans data directory
      expect(reloaded.deleteWorkAssistant(dev.id, { deleteData: true })).toBe(true);
      expect(reloaded.getActiveAssistantId()).toBe(PERSONAL_ASSISTANT_ID);
      expect(fs.existsSync(devPaths.rootDir)).toBe(false);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("losslessly migrates legacy mori-operator.sqlite and operator-knowledge into work_default", () => {
    const dataDir = makeTempDir("mori-migrate-");
    const personalWs = path.join(dataDir, "personal-ws");
    try {
      // Create legacy operator database & knowledge directory
      const legacyDb = path.join(dataDir, "mori-operator.sqlite");
      const legacyStore = new OperatorStore(legacyDb, noopSecretCodec);
      legacyStore.saveMemory({
        type: "preference",
        visibilityScope: "owner_only",
        title: "工作规则",
        content: "周五封版不合非 P0",
      });
      legacyStore.close();

      const legacyKnowledgeDir = path.join(dataDir, "operator-knowledge");
      fs.mkdirSync(legacyKnowledgeDir, { recursive: true });
      fs.writeFileSync(path.join(legacyKnowledgeDir, "kdoc_legacy.md"), "# Legacy Doc\n", "utf8");

      const reg = new AssistantRegistry({ dataDir, personalWorkspaceDir: personalWs });
      const result = reg.initialize();
      expect(result.migratedLegacyOperator).toBe(true);
      expect(reg.list().map((a) => a.id)).toEqual([PERSONAL_ASSISTANT_ID, DEFAULT_WORK_ASSISTANT_ID]);

      const workPaths = reg.resolvePaths(DEFAULT_WORK_ASSISTANT_ID);
      expect(fs.existsSync(workPaths.storeDbPath)).toBe(true);
      expect(fs.existsSync(path.join(workPaths.knowledgeDir, "kdoc_legacy.md"))).toBe(true);
      expect(fs.existsSync(legacyDb)).toBe(false);

      // Verify migrated memory intact inside work_default store, and personal store is completely empty
      const workStore = new OperatorStore(workPaths.storeDbPath, noopSecretCodec);
      expect(workStore.listMemories().some((m) => m.title === "工作规则")).toBe(true);
      workStore.close();

      const personalPaths = reg.resolvePaths(PERSONAL_ASSISTANT_ID);
      const personalStore = new OperatorStore(personalPaths.storeDbPath, noopSecretCodec);
      expect(personalStore.listMemories()).toEqual([]);
      personalStore.close();
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("isolates browser scopeIds and Electron storage partitions per assistant", () => {
    const personalScope = moriBrowserScopeId(PERSONAL_ASSISTANT_ID);
    const workAScope = moriBrowserScopeId("work_alpha");
    const workBScope = moriBrowserScopeId("work_beta");

    expect(personalScope).toBe(MORI_BROWSER_SCOPE_ID);
    expect(isMoriBrowserScopeId(personalScope)).toBe(true);
    expect(isMoriBrowserScopeId(workAScope)).toBe(true);
    expect(parseMoriBrowserScopeAssistantId(personalScope)).toBe(PERSONAL_ASSISTANT_ID);
    expect(parseMoriBrowserScopeAssistantId(workAScope)).toBe("work_alpha");

    const personalPartition = resolveBrowserScopePartition(personalScope);
    const workAPartition = resolveBrowserScopePartition(workAScope);
    const workBPartition = resolveBrowserScopePartition(workBScope);

    expect(personalPartition).toBe("persist:eco-mori-browser");
    expect(workAPartition).toBe("persist:eco-mori-browser-work_alpha");
    expect(workBPartition).toBe("persist:eco-mori-browser-work_beta");
    expect(new Set([personalPartition, workAPartition, workBPartition]).size).toBe(3);
  });

  test("OperatorHost purges legacy WeChat channels and supports local Markdown knowledge docs & personal projectScopeMode=all", async () => {
    const dataDir = makeTempDir("mori-op-decouple-");
    try {
      const dbPath = path.join(dataDir, "work.sqlite");
      const knowledgeDir = path.join(dataDir, "work-knowledge");
      // Seed legacy wechat channel row before initialize
      const seed = new OperatorStore(dbPath, noopSecretCodec);
      seed.saveChannel({
        id: "wechat:default",
        platform: "wechat",
        displayName: "微信个人通道",
        enabled: true,
        config: {},
        capabilities: {
          reactions: false,
          typingIndicator: true,
          threads: false,
          interactiveCards: false,
          cardUpdateInPlace: false,
          groupChat: false,
          mentions: false,
          directMessageByUser: false,
          userDirectory: false,
          sharedChatMembers: false,
          richAttachments: false,
          recallMessage: false,
          urgentMessage: false,
        },
      });
      seed.close();

      const host = new OperatorHost({
        assistantId: "work_alpha",
        assistantKind: "work",
        dataDir,
        dbPath,
        knowledgeDir,
        secretCodec: noopSecretCodec,
        desktopProjects: () => [{ path: "/tmp/proj-a", name: "ProjA" }],
      });
      await host.initialize();

      // Legacy WeChat row must be purged completely from work assistant store
      expect(host.store.listChannelsPublic().some((c) => c.platform === "wechat")).toBe(false);

      // Local Markdown knowledge doc creation & FTS5 search without Feishu
      const savedDoc = host.saveLocalKnowledgeDoc({
        title: "研发规范手册",
        purpose: "记录分支命名与代码评审规范",
        markdownContent: "# 分支规范\n\n使用 feat/ 前缀并确保单测通过。",
        visibilityScope: "owner_only",
      });
      expect(savedDoc.sourcePlatform).toBe("manual");
      expect(savedDoc.localMarkdownPath.startsWith(path.resolve(knowledgeDir))).toBe(true);
      expect(fs.existsSync(savedDoc.localMarkdownPath)).toBe(true);
      const hits = host.knowledge.searchLocal({ query: "分支规范", limit: 5 });
      expect(hits.some((h) => h.id === savedDoc.id)).toBe(true);

      await host.close();

      // Personal OperatorHost with projectScopeMode="all" must NOT filter out desktop projects that lack enabledForOperator
      const personalHost = new OperatorHost({
        assistantId: PERSONAL_ASSISTANT_ID,
        assistantKind: "personal",
        projectScopeMode: "all",
        dataDir,
        dbPath: path.join(dataDir, "personal.sqlite"),
        knowledgeDir: path.join(dataDir, "personal-knowledge"),
        secretCodec: noopSecretCodec,
        desktopProjects: () => [{ path: "/tmp/personal-proj", name: "PersonalProj" }],
        searchConversationHistory: ({ query }) => [
          { conversationId: "thr_1", title: "Personal Chat", snippet: query, workspacePath: "/tmp/personal-proj" },
        ],
      });
      await personalHost.initialize();
      expect(personalHost.getSnapshot().projects.map(p => p.displayName)).toContain("PersonalProj");
      const historyResult = await personalHost.executeMoriMemoryTool("owner", "mori_session_search", { query: "test" }) as {
        hits: Array<{ conversationId: string }>;
      };
      expect(historyResult.hits.map((h) => h.conversationId)).toEqual(["thr_1"]);
      await personalHost.close();
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
