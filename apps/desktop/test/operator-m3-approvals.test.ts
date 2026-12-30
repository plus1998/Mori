import {createHash} from "node:crypto";
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  NormalizedInboundMessage,
  OutboundCardSpec,
  ReactionEmoji,
} from "../src/shared/im-channel";
import { DEFAULT_OPERATOR_POLICY_BUNDLE } from "../src/shared/im-operator";
import type { ProjectTodoStatus } from "../src/shared/project-todos";
import { FEISHU_CAPABILITIES, type FeishuAdapterConfig } from "../src/main/feishu-im-adapter";
import type { DispatchThreadSnapshot } from "../src/main/operator-dispatch-service";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
import type { OperatorSecretCodec } from "../src/main/operator-store";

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

function fakeJevMutateFetch(): typeof fetch {
  return (async () =>
    new Response(
      JSON.stringify({
        model: "jev-latest",
        answers: {
          work_scope: {
            type: "choice",
            choice: "project_agent_mutate",
            confidence: 0.94,
            probabilities: {
              operator_direct: 0.01,
              project_agent_readonly: 0.04,
              project_agent_mutate: 0.94,
              mori_personal_tool: 0.0,
              doc_ingest: 0.0,
              ignore: 0.01,
            },
          },
          target_project: {
            type: "choice",
            choice: "proj_0",
            confidence: 0.95,
            probabilities: { proj_0: 0.95, ambiguous: 0.03, none: 0.02 },
          },
          target_thread: {
            type: "choice",
            choice: "new_thread",
            confidence: 0.9,
            probabilities: { new_thread: 0.9, none: 0.1 },
          },
          local_knowledge_sufficient: { type: "noul", noul: 0.1 },
          needs_clarification: { type: "noul", noul: 0.1 },
          injection_risk: { type: "noul", noul: 0.01 },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as unknown as typeof fetch;
}

describe("M3 RequestCards, ProjectTodo sync, Isolated Reception & Multi-Card Text Approvals", () => {
  test("creates RequestCard + ProjectTodo, isolates external user from Owner runtime, supports approve_review + draft edit send", async () => {
    let adapter!: RecordingFeishuAdapter;
    let ownerRuntimeCalls = 0;
    const todos = new Map<string, { id: string; projectPath: string; text: string; status: ProjectTodoStatus }>();
    const threads = new Map<string, DispatchThreadSnapshot>();
    let todoSeq = 0;
    let threadSeq = 0;

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay Service" }],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => {
        adapter = new RecordingFeishuAdapter(cfg);
        return adapter;
      },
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
      triageFetcher: fakeJevMutateFetch(),
      runExternalReception: async () => ({ projectRequest:{mode:"execute",scope:"支付回调重试间隔变更",projectRef:createHash("sha256").update("/work/pay").digest("hex")} }),
      projectDispatch: {
        startProjectThread: async (req) => {
          threadSeq += 1;
          const threadId = `thr_m3_${threadSeq}`;
          threads.set(threadId, {
            id: threadId,
            workspacePath: req.workspacePath,
            title: "外部需求修复",
            status: "running",
            message: "",
          });
          return { threadId, title: "外部需求修复", status: "running" };
        },
        getThreadSnapshot: (id) => threads.get(id),
      },
      projectTodos: {
        createTodo: ({ projectPath, text }) => {
          todoSeq += 1;
          const id = `todo_${todoSeq}`;
          todos.set(id, { id, projectPath, text, status: "pending" });
          return { id };
        },
        updateStatus: (todoId, status) => {
          const item = todos.get(todoId);
          if (item) item.status = status;
        },
        appendReference: (prompt, todoId) => `${prompt}\n@todo(${todoId})`,
      },
      runOwnerOperator: async () => {
        ownerRuntimeCalls += 1;
        return "SHOULD NOT BE CALLED FOR EXTERNAL USER";
      },
    });

    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true, boundChatIds:["oc_ext_group"] });
      await host.saveFeishuChannel({
        config: {
          appId: "cli_m3",
          domain: "feishu",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_ext_group"],
          groupRequireMention: true,
          directMessageMode: "owner_only",
        },
        appSecret: "secret_m3",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: {
            providerId: "prov_jev",
            modelId: "jev-latest",
            candidateModelId: "cand_jev",
          },
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 0,
          },
        },
        requireTriageModel: true,
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });

      // Bind owner & create authorized colleague
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner",
      });
      const [colleague] = host.store.upsertSyncedMembers(DEFAULT_FEISHU_CHANNEL_ID, "feishu", [
        {
          platformUserId: "ou_colleague",
          isExternalTenant: true,
          rawName: "王外部",
          sourceChatIds: ["oc_ext_group"],
        },
      ]);
      host.updatePrincipal({
        id: colleague!.id,
        role: "colleague",
        allowedProjects: ["/work/pay"],
      });

      // External user sends code-change request
      const inbound: NormalizedInboundMessage = {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "ev_ext_req_1",
        platformMessageId: "om_ext_req_1",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "group",
          chatId: "oc_ext_group",
          threadKey: "om_ext_req_1",
          replyToMessageId: "om_ext_req_1",
        },
        senderPlatformId: "ou_colleague",
        mentionedBot: true,
        text: "请帮忙把支付回调重试间隔改成 5 秒",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      };
      await adapter.handlers!.onMessage(inbound);
      await new Promise((r) => setTimeout(r, 30));

      // Verify physical isolation: Owner Mori runtime MUST NOT be called!
      expect(ownerRuntimeCalls).toBe(0);

      // Verify RequestCard + ProjectTodo + 3-button owner DM card
      const cards = host.store.listRequestCards(10);
      expect(cards.length).toBe(1);
      const card = cards[0]!;
      expect(card.id).toBe("RC-001");
      expect(card.status).toBe("pending_owner");
      expect(card.todoId).toBe("todo_1");
      expect(todos.get("todo_1")?.status).toBe("pending");

      expect(adapter.directMessages.length).toBe(1);
      expect(adapter.directMessages[0]?.userId).toBe("ou_owner");
      expect(adapter.directMessages[0]?.card?.buttons?.map((b) => b.label)).toEqual([
        "同意并直发结果",
        "同意（完成后审草稿）",
        "拒绝",
        "设为信任协作者",
      ]);

      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: false });
      await expect(host.resolveRequestCard({ requestCardId: "RC-001", action: "approve_review" }))
        .rejects.toThrow(/未接入接线员/);
      expect(host.store.getRequestCard("RC-001")?.status).toBe("pending_owner");
      expect(todos.get("todo_1")?.status).toBe("pending");
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true, boundChatIds:["oc_ext_group"] });

      // Owner clicks "同意（完成后审草稿）" via Feishu card action
      const cardResp = await adapter.handlers!.onCardAction!({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        operatorPlatformId: "ou_owner",
        cardMessageId: adapter.directMessages[0]!.messageId,
        chatId: "oc_dm_owner",
        actionName: "request_card_decision",
        value: { requestCardId: "RC-001", decision: "approve_review" },
        occurredAt: new Date().toISOString(),
      });
      expect(cardResp.toast?.type).toBe("success");
      expect(todos.get("todo_1")?.status).toBe("in_progress");

      const updatedCard = host.store.getRequestCard("RC-001")!;
      expect(updatedCard.status).toBe("approved_review");
      expect(updatedCard.dispatchJobId).toBeTruthy();

      // Work thread finishes -> todo remains in progress until human acceptance and platform receipt
      threads.set("thr_m3_1", {
        ...threads.get("thr_m3_1")!,
        status: "completed",
        latestAssistantText: "已修改 src/retry.ts 间隔为 5 秒并补充测试。",
      });
      await host.onThreadChanged("thr_m3_1");

      expect(todos.get("todo_1")?.status).toBe("in_progress");
      const snap = host.getSnapshot();
      expect(snap.pendingDraftJobs.length).toBe(1);
      expect(snap.pendingDraftJobs[0]?.id).toBe(updatedCard.dispatchJobId);

      // Owner edits draft and confirms sending
      const sentJob = await host.resolveDraftReply({
        jobId: updatedCard.dispatchJobId!,
        action: "send",
        editedReplyText: "已调整支付回调重试间隔为 5 秒并验证通过。",
      });
      expect(sentJob.status).toBe("completed");
      expect(todos.get("todo_1")?.status).toBe("completed");
      expect(adapter.sentTexts.filter(p=>p.text==="已调整支付回调重试间隔为 5 秒并验证通过。")
        .map(p=>p.address.replyToMessageId)).toEqual(["om_ext_req_1"]);
    } finally {
      await host.close();
    }
  });

  test("multi-card owner text approval refuses to guess without explicit RC-xxx ID and approves exact ID when specified", async () => {
    let adapter!: RecordingFeishuAdapter;
    const startedPrompts: string[] = [];
    const ownerPrompts: string[] = [];

    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay" }],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => {
        adapter = new RecordingFeishuAdapter(cfg);
        return adapter;
      },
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
      triageFetcher: fakeJevMutateFetch(),
      runOwnerOperator: async ({ batch }) => {
        ownerPrompts.push(batch.combinedText);
        return { replyText: "当前有 2 张待审批需求卡，请确认要批准哪一张。" };
      },
      projectDispatch: {
        startProjectThread: async (req) => {
          startedPrompts.push(req.prompt);
          return { threadId: `thr_${startedPrompts.length}`, title: "t", status: "running" };
        },
        getThreadSnapshot: () => undefined,
      },
    });

    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true });
      await host.saveFeishuChannel({
        config: {
          appId: "cli_multi",
          domain: "feishu",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_g"],
          groupRequireMention: false,
          directMessageMode: "owner_only",
        },
        appSecret: "sec",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: {
            providerId: "prov_jev",
            modelId: "jev-latest",
            candidateModelId: "cand_jev",
          },
          flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0 },
        },
        requireTriageModel: true,
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({ channelId: DEFAULT_FEISHU_CHANNEL_ID, platformUserId: "ou_owner" });

      // Seed 2 pending RequestCards
      const now = new Date().toISOString();
      const addr: ChannelAddress = {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        chatType: "group",
        chatId: "oc_g",
        threadKey: "om_1",
      };
      host.store.saveRequestCard({
        id: "RC-001",
        batchId: "b1",
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        originAddress: addr,
        requesterPrincipalId: "prn_a",
        requesterName: "甲",
        projectPath: "/work/pay",
        mode: "execute",
        title: "需求 1",
        summary: "修 bug A",
        rawMessage: "修 bug A",
        status: "pending_owner",
        createdAt: now,
        updatedAt: now,
      }, 1);
      host.store.saveRequestCard({
        id: "RC-002",
        batchId: "b2",
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        originAddress: addr,
        requesterPrincipalId: "prn_b",
        requesterName: "乙",
        projectPath: "/work/pay",
        mode: "execute",
        title: "需求 2",
        summary: "修 bug B",
        rawMessage: "修 bug B",
        status: "pending_owner",
        createdAt: now,
        updatedAt: now,
      }, 2);

      // Owner replies "同意" -> NO regex shortcut auto-approves blindly; routes directly to Agent
      await adapter.handlers!.onMessage({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "ev_ambig",
        platformMessageId: "om_ambig",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "direct",
          chatId: "oc_dm_owner",
          threadKey: "om_ambig",
        },
        senderPlatformId: "ou_owner",
        mentionedBot: false,
        text: "同意",
        attachments: [],
        occurredAt: now,
        rawMeta: {},
      });
      await new Promise((r) => setTimeout(r, 30));

      expect(ownerPrompts).toEqual(["同意"]);
      expect(host.store.getRequestCard("RC-001")?.status).toBe("pending_owner");
      expect(host.store.getRequestCard("RC-002")?.status).toBe("pending_owner");
      expect(startedPrompts.length).toBe(0);

      // Agent queries pending approvals via mori_im_list_pending_approvals and sees both RC-001 and RC-002
      const pending = (await host.executeMoriImTool("mori_im_list_pending_approvals", {})) as {
        requestCards: Array<{ requestCardId: string }>;
      };
      expect(pending.requestCards.map((c) => c.requestCardId).sort()).toEqual(["RC-001", "RC-002"]);

      // Agent explicitly approves ONLY RC-002 via mori_im_resolve_request_card
      const resolved = (await host.executeMoriImTool("mori_im_resolve_request_card", {
        requestCardId: "RC-002",
        action: "approve_direct",
      })) as { resolved: boolean; requestCardId: string; status: string };
      expect(resolved.resolved).toBe(true);
      expect(resolved.requestCardId).toBe("RC-002");
      expect(resolved.status).toBe("approved_direct");
      expect(host.store.getRequestCard("RC-001")?.status).toBe("pending_owner");
      expect(host.store.getRequestCard("RC-002")?.status).toBe("approved_direct");
      expect(startedPrompts).toEqual(["修 bug B"]);
    } finally {
      await host.close();
    }
  });

  test("merges only an explicitly referenced, authorized clarification into pending RequestCard and supports first-card quick role promotion", async () => {
    let adapter!: RecordingFeishuAdapter;
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay Service" }],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => {
        adapter = new RecordingFeishuAdapter(cfg);
        return adapter;
      },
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
      triageFetcher: fakeJevMutateFetch(),
      runExternalReception: async () => ({ projectRequest:{mode:"execute",scope:"核实支付回调异常"} }),
    });

    try {
      await host.saveFeishuChannel({
        config: {
          appId: "cli_m3_clarify",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_proj_pay"],
          groupRequireMention: true,
          directMessageMode: "owner_only",
        },
        appSecret: "sec_m3",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: { providerId: "prov_jev", modelId: "jev-latest", candidateModelId: "cand_jev" },
          flowControl: { ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl, debounceWindowMs: 0, debounceMaxWaitMs: 0 },
        },
        requireTriageModel: true,
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({ channelId: DEFAULT_FEISHU_CHANNEL_ID, platformUserId: "ou_owner" });
      host.saveProjectProfile({
        projectPath: "/work/pay",
        displayName: "支付服务",
        enabledForOperator: true,
        boundChatIds: ["oc_proj_pay"],
      });

      const [colleague] = host.store.upsertSyncedMembers(DEFAULT_FEISHU_CHANNEL_ID, "feishu", [
        {
          platformUserId: "ou_new_colleague",
          isExternalTenant: false,
          rawName: "新同事王五",
          sourceChatIds: ["oc_proj_pay"],
        },
      ]);
      host.updatePrincipal({
        id: colleague!.id,
        role: "colleague",
        displayName: "新同事王五",
        allowedProjects: ["/work/pay"],
      });

      // 1. First message creates RC-001 with quick-promotion button on Owner's card
      await adapter.handlers!.onMessage({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "ev_first_1",
        platformMessageId: "om_first_1",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "group",
          chatId: "oc_proj_pay",
          threadKey: "om_thread_1",
          replyToMessageId: "om_first_1",
        },
        senderPlatformId: "ou_new_colleague",
        mentionedBot: true,
        text: "支付回调偶尔返回 500",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });
      await new Promise((r) => setTimeout(r, 30));

      expect(host.store.listRequestCards().length).toBe(1);
      const firstOwnerCard = adapter.directMessages[0]?.card;
      expect(firstOwnerCard?.buttons?.some((b) => b.actionName === "promote_principal")).toBe(true);

      // 2. Follow-up explicitly references the original pending approval.
      await adapter.handlers!.onMessage({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "ev_first_2",
        platformMessageId: "om_first_2",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "group",
          chatId: "oc_proj_pay",
          threadKey: "om_thread_1",
          replyToMessageId: "om_first_2",
        },
        senderPlatformId: "ou_new_colleague",
        mentionedBot: true,
        text: "补充一下：复现条件是金额超过 10000 元时",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {parentId:"om_first_1"},
      });
      await new Promise((r) => setTimeout(r, 30));

      expect(host.store.listRequestCards().length).toBe(1);
      const mergedCard = host.store.getRequestCard("RC-001");
      expect(mergedCard?.rawMessage).toContain("支付回调偶尔返回 500");
      expect(mergedCard?.rawMessage).toContain("金额超过 10000 元");
      expect(adapter.patchedCards.length).toBeGreaterThanOrEqual(1);
      expect(adapter.patchedCards.at(-1)?.card.markdownBody).toContain("金额超过 10000 元");

      // 3. Non-owner clicking promote_principal is rejected; Owner clicking promotes to trusted
      const promoteBtn = firstOwnerCard!.buttons!.find((b) => b.actionName === "promote_principal")!;
      const denied = await adapter.handlers!.onCardAction!({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        operatorPlatformId: "ou_new_colleague",
        cardMessageId: "om_dm_1",
        chatId: "oc_dm_owner",
        actionName: promoteBtn.actionName,
        value: promoteBtn.value,
        occurredAt: new Date().toISOString(),
      });
      expect(denied.toast?.type).toBe("warning");
      expect(host.store.getPrincipal(colleague!.id)?.role).toBe("colleague");

      const promoted = await adapter.handlers!.onCardAction!({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        operatorPlatformId: "ou_owner",
        cardMessageId: "om_dm_1",
        chatId: "oc_dm_owner",
        actionName: promoteBtn.actionName,
        value: promoteBtn.value,
        occurredAt: new Date().toISOString(),
      });
      expect(promoted.toast?.type).toBe("success");
      expect(host.store.getPrincipal(colleague!.id)?.role).toBe("trusted");
    } finally {
      await host.close();
    }
  });

  test("bridges mori_context work Agent tools (progress/ask_owner/local docs isolation) and forwards cross-process approvals to Feishu", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mori-m3-bridge-"));
    let adapter!: RecordingFeishuAdapter;
    const approvalDecisions: Array<{ threadId: string; toolUseId: string; decision: string }> = [];

    const host = new OperatorHost({
      dataDir: tmpDir,
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay Service" }],
      broadcastChanged: () => {},
      createFeishuAdapter: (cfg) => {
        adapter = new RecordingFeishuAdapter(cfg);
        return adapter;
      },
      fetchFeishuDocument: async (url) => ({
        sourceType: "docx",
        sourceUrl: url,
        remoteToken: url.split("/").pop()!,
        documentId: url.split("/").pop()!,
        title: url.includes("Secret") ? "主人机密薪酬" : "支付网关规范",
        revisionId: 2,
        blocks: [
          {
            block_id: "b1",
            block_type: 1,
            children: ["b2"],
            page: { elements: [{ text_run: { content: url.includes("Secret") ? "主人机密薪酬" : "支付网关规范" } }] },
          },
          {
            block_id: "b2",
            parent_id: "b1",
            block_type: 2,
            text: {
              elements: [
                {
                  text_run: {
                    content: url.includes("Secret")
                      ? "机密内容：绝不能给外部任务看。"
                      : "支付超时阈值为 3000ms。",
                  },
                },
              ],
            },
          },
        ],
      }),
      resolveThreadApproval: async ({ threadId, toolUseId, decision }) => {
        approvalDecisions.push({ threadId, toolUseId, decision });
        return { ok: true, alreadyResolved: false };
      },
      projectDispatch: {
        startProjectThread: async () => ({ threadId: "thr_bridge_1", title: "桥接测试", status: "running" }),
        getThreadSnapshot: () => ({
          id: "thr_bridge_1",
          workspacePath: "/work/pay",
          title: "桥接测试",
          status: "running",
          message: "",
        }),
      },
    });

    try {
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true });
      await host.saveFeishuChannel({
        config: {
          appId: "cli_bridge",
          processingMode: "observe_only",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_proj_pay"],
        },
        appSecret: "sec_bridge",
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({ channelId: DEFAULT_FEISHU_CHANNEL_ID, platformUserId: "ou_owner" });

      const [colleague] = host.store.upsertSyncedMembers(DEFAULT_FEISHU_CHANNEL_ID, "feishu", [
        {
          platformUserId: "ou_ext_dev",
          isExternalTenant: false,
          rawName: "协作者",
          sourceChatIds: ["oc_proj_pay"],
        },
      ]);
      const extPrincipal = host.updatePrincipal({
        id: colleague!.id,
        role: "colleague",
        allowedProjects: ["/work/pay"],
      });

      // Ingest 1 owner_only doc + 1 project_shared doc for /work/pay
      const secretDoc = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/docx/doxcnSecret0001",
        visibilityScope: "owner_only",
      });
      const sharedDoc = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/docx/doxcnPaySpec002",
        visibilityScope: "project_shared",
        projectPath: "/work/pay",
      });

      // Dispatch an external-origin job on thr_bridge_1
      const job = await host.dispatcher!.enqueueAndMaybeStart({
        principal: extPrincipal,
        approvedByPrincipalId: "owner",
        originChannelId: DEFAULT_FEISHU_CHANNEL_ID,
        originAddress: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "group",
          chatId: "oc_proj_pay",
          threadKey: "om_origin_1",
        },
        projectPath: "/work/pay",
        mode: "execute",
        promptBrief: "修复支付超时",
      });
      expect(job.threadId).toBe("thr_bridge_1");

      // 1. operator_report_progress updates job & patches IM status card
      const progRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_bridge_1",
        workspacePath: "/work/pay",
        name: "operator_report_progress",
        args: { stage: "单测验证", percent: 70, summary: "已定位超时根因并补充单测" },
      })) as { reported: boolean; patchedStatusCard: boolean };
      expect(progRes.reported).toBe(true);
      expect(progRes.patchedStatusCard).toBe(true);
      expect(host.store.getDispatchJob(job.id)?.progressText).toContain("70%");

      // 2. operator_ask_owner sends structured alert card to Owner DM
      const askRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_bridge_1",
        workspacePath: "/work/pay",
        name: "operator_ask_owner",
        args: {
          question: "超时重试次数改成 3 次还是 5 次？",
          options: ["3 次", "5 次"],
          urgency: "high",
        },
      })) as { sent: boolean; channelId: string };
      expect(askRes.sent).toBe(true);
      expect(adapter.directMessages.some((m) => m.card?.markdownBody.includes("超时重试次数"))).toBe(true);

      // 3. doc_list_catalog & doc_read enforce hard SQL/visibility isolation on external-origin thread
      const catalog = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_bridge_1",
        workspacePath: "/work/pay",
        name: "doc_list_catalog",
        args: { query: "" },
      })) as { docs: Array<{ docId: string }> };
      expect(catalog.docs.map((d) => d.docId)).toEqual([sharedDoc.doc.id]);

      const readOk = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_bridge_1",
        workspacePath: "/work/pay",
        name: "doc_read",
        args: { docId: sharedDoc.doc.id, offset: 0, limit: 500 },
      })) as { content: string };
      expect(readOk.content).toContain("3000ms");

      await expect(
        host.executeWorkAgentBridgeTool({
          threadId: "thr_bridge_1",
          workspacePath: "/work/pay",
          name: "doc_read",
          args: { docId: secretDoc.doc.id },
        }),
      ).rejects.toThrow(/无权读取/);

      // 4. Cross-process sensitive approval forwarding + Owner card decision
      const forwarded = await host.onThreadApprovalRequested({
        threadId: "thr_bridge_1",
        toolUseId: "toolu_secret_1",
        toolName: "mcp_prod_db_write",
        detail: "UPDATE orders SET status = 'paid' WHERE id = 1",
        reason: "外部 MCP 写工具审批",
      });
      expect(forwarded).toBe(true);
      const approvalCard = adapter.directMessages.at(-1)?.card;
      expect(approvalCard?.title).toContain("敏感操作审批");
      const approveBtn = approvalCard!.buttons!.find((b) => b.value.decision === "approved")!;

      // Non-owner click rejected
      const badClick = await adapter.handlers!.onCardAction!({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        operatorPlatformId: "ou_ext_dev",
        cardMessageId: "om_appr_1",
        chatId: "oc_dm_owner",
        actionName: approveBtn.actionName,
        value: approveBtn.value,
        occurredAt: new Date().toISOString(),
      });
      expect(badClick.toast?.type).toBe("warning");
      expect(approvalDecisions.length).toBe(0);

      // Owner click resolves approval via bridge!
      const okClick = await adapter.handlers!.onCardAction!({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        operatorPlatformId: "ou_owner",
        cardMessageId: "om_appr_1",
        chatId: "oc_dm_owner",
        actionName: approveBtn.actionName,
        value: approveBtn.value,
        occurredAt: new Date().toISOString(),
      });
      expect(okClick.toast?.type).toBe("success");
      expect(approvalDecisions).toEqual([
        { threadId: "thr_bridge_1", toolUseId: "toolu_secret_1", decision: "approved" },
      ]);
    } finally {
      await host.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
