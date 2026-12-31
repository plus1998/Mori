import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OperatorHost } from "../src/main/operator-host";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";
import { MORI_WORK_TOOLS, MORI_WORK_TOOL_NAME_SET } from "../src/main/mori-assistant-work-tools";
import { MORI_TOOL_ACTIVITIES } from "../src/main/mori-assistant-activity";
import { MoriAssistantScheduling } from "../src/main/mori-assistant-scheduling";
import { type AssistantSessionHost, assistantInstructions } from "../src/main/mori-assistant-session";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import { MoriAssistantService } from "../src/main/mori-assistant-service";
import { MoriScheduledActions } from "../src/main/mori-scheduled-actions";
import { ConversationStore } from "../src/main/conversation-store";
import { SchedulingStore } from "../src/main/scheduling-store";
import type { IMChannelAdapter, OutboundMention, NormalizedInboundMessage } from "../src/shared/im-channel";
import type { MoriScheduledNotification } from "../src/shared/mori-scheduled-action";

function createTestSecretCodec(): OperatorSecretCodec {
  return {
    isAvailable: () => true,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => Buffer.from(ciphertext.slice(4), "base64").toString("utf8"),
  };
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("Assistant Work Tracker (Store + MCP Tools + Proactive Follow-up)", () => {
  test("SDK 和 ACP 助理及授权分身收到周期跟进规则，验收和无权限会话不接管跟进", () => {
    const host: AssistantSessionHost = {
      cwd: os.tmpdir(),
      tools: MORI_WORK_TOOLS,
      callTool: async () => {},
      onActivity: () => {},
      onText: () => {},
    };
    const instructions = (overrides: Partial<AssistantSessionHost>) =>
      assistantInstructions({ ...host, ...overrides }, DEFAULT_MORI_ASSISTANT_SETTINGS, "test");
    expect(instructions({})).toContain("周期检查和持续监控优先使用跟进清单");
    expect(instructions({ worker: true })).toContain("mori_work_upsert");
    for (const variant of [{ worker: true, tools: [] }, { tools: [] }]) {
      expect(instructions(variant)).not.toContain("mori_work_upsert");
    }
  });

  test("supports two-level goals/items, short-code lookup, optimistic locking, FTS search, and due scanning", () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    try {
      // 1. Create a parent goal
      const goal = store.saveWorkItem({
        kind: "goal",
        title: "Q4 客户端 2.0 发布",
        objective: "完成灰度验证与全量上架，无 P0 故障",
        priority: "high",
        initialNote: "已拉齐研发与设计排期",
      });
      expect(goal.code).toBe("W-001");
      expect(goal.kind).toBe("goal");
      expect(goal.revision).toBe(1);
      expect(goal.logCount).toBe(1);
      expect(goal.latestLogSummary).toBe("已拉齐研发与设计排期");

      // 2. Create a child item referencing goal by short code
      const pastDue = new Date(Date.now() - 3600_000).toISOString();
      const child = store.saveWorkItem({
        kind: "item",
        parentId: "w-001",
        title: "催张三给登录页终稿",
        objective: "拿到 Figma 链接并确认切图尺寸",
        status: "waiting_others",
        waitingOnLabel: "张三",
        nextAction: "明天上午若还没发，在产品群提醒一次",
        nextFollowUpAt: pastDue,
        followUpPolicy: "check_only",
      });
      expect(child.code).toBe("W-002");
      expect(child.parentId).toBe(goal.id);
      expect(child.waitingOnType).toBe("person");
      expect(child.waitingSince).toBeTruthy();

      // 3. Hierarchy invariants
      expect(() =>
        store.saveWorkItem({
          kind: "goal",
          parentId: goal.id,
          title: "非法嵌套目标",
        }),
      ).toThrow();
      expect(() =>
        store.saveWorkItem({
          kind: "item",
          parentId: child.id,
          title: "不能把普通事项当大目标",
        }),
      ).toThrow();
      expect(() =>
        store.saveWorkItem({
          id: goal.id,
          expectedRevision: goal.revision,
          kind: "item",
        }),
      ).toThrow();

      // 4. Invalid ISO date is rejected honestly
      expect(() =>
        store.saveWorkItem({
          title: "错误时间",
          nextFollowUpAt: "明天下午三点",
        }),
      ).toThrow();

      // 5. Optimistic locking rejects stale revision
      const updatedChild = store.saveWorkItem({
        id: "W-002",
        expectedRevision: 1,
        nextAction: "下午两点前再次确认",
      });
      expect(updatedChild.revision).toBe(2);
      expect(() =>
        store.saveWorkItem({
          id: "W-002",
          expectedRevision: 1,
          nextAction: "覆盖失败",
        }),
      ).toThrow();

      // 6. Due scanning finds W-002 only
      const due = store.listDueWorkItems();
      expect(due.map((item) => item.code)).toEqual(["W-002"]);

      // 7. FTS5 search matches Chinese title, objective, and short code
      expect(store.listWorkItems({ query: "登录页" }).map((item) => item.code)).toEqual(["W-002"]);
      expect(store.listWorkItems({ query: "W-001" }).map((item) => item.code)).toEqual(["W-001"]);

      // 8. Append log atomically updates status, nextFollowUpAt, nudgeCount, and timeline
      const futureFollowUp = new Date(Date.now() + 24 * 3600_000).toISOString();
      const logged = store.appendWorkItemLog({
        workItemId: "W-002",
        expectedRevision: 2,
        actor: "assistant",
        eventType: "nudge_sent",
        summary: "已在产品群礼貌提醒张三，对方回复今晚发链接",
        nextAction: "明早检查是否已发 Figma 链接",
        nextFollowUpAt: futureFollowUp,
      });
      expect(logged.item.revision).toBe(3);
      expect(logged.item.nudgeCount).toBe(1);
      expect(logged.item.logCount).toBe(1);
      expect(store.listDueWorkItems()).toEqual([]);

      // 9. Detail includes parent, children, and logs
      const goalDetail = store.getWorkItemDetail("W-001");
      expect(goalDetail?.children.map((c) => c.code)).toEqual(["W-002"]);
      expect(goalDetail?.logs.length).toBe(1);
      const childDetail = store.getWorkItemDetail("W-002");
      expect(childDetail?.parent?.code).toBe("W-001");
      expect(childDetail?.logs[0]?.summary).toContain("张三");

      // 10. Marking done clears nextFollowUpAt and sets completedAt
      const doneItem = store.saveWorkItem({
        id: "W-002",
        expectedRevision: 3,
        status: "done",
      });
      expect(doneItem.completedAt).toBeTruthy();
      expect(doneItem.nextFollowUpAt).toBeUndefined();
      expect(doneItem.waitingSince).toBeUndefined();
      expect(store.listWorkItems({ status: "closed" }).map((i) => i.code)).toEqual(["W-002"]);
      expect(store.listWorkItems({ status: "open" }).map((i) => i.code)).toEqual(["W-001"]);
    } finally {
      store.close();
    }
  });

  test("MCP work tools enforce revisions, cover activity labels, and expose full CRUD lifecycle", async () => {
    for (const tool of MORI_WORK_TOOLS) {
      expect(MORI_WORK_TOOL_NAME_SET.has(tool.name)).toBe(true);
      expect(MORI_TOOL_ACTIVITIES[tool.name]).toBeTruthy();
    }

    const dir = makeTempDir("mori-work-mcp-");
    const host = new OperatorHost({
      assistantId: "personal",
      assistantKind: "personal",
      dataDir: dir,
      dbPath: path.join(dir, "personal.sqlite"),
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      workFollowUpScanIntervalMs: 0,
    });
    try {
      const created = (await host.executeMoriWorkTool("mori_work_upsert", {
        title: "核对供应商报价单",
        status: "waiting_others",
        waitingOnLabel: "李总",
        nextAction: "周五前催回复",
        followUpPolicy: "remind_owner",
      })) as { saved: boolean; item: { id: string; code: string; revision: number } };
      expect(created.saved).toBe(true);
      expect(created.item.code).toBe("W-001");

      // Updating without expectedRevision must fail
      await expect(
        host.executeMoriWorkTool("mori_work_upsert", {
          id: "W-001",
          nextAction: "缺少版本应报错",
        }),
      ).rejects.toThrow(/expectedRevision/);

      const logged = (await host.executeMoriWorkTool("mori_work_log", {
        workItemId: "W-001",
        expectedRevision: created.item.revision,
        eventType: "check_result",
        summary: "已检查邮件和群消息，暂未收到新报价",
        status: "waiting_owner",
        waitingOnLabel: "主人决定是否换供应商",
      })) as { logged: boolean; item: { revision: number; status: string } };
      expect(logged.logged).toBe(true);
      expect(logged.item.revision).toBe(2);
      expect(logged.item.status).toBe("waiting_owner");

      const listed = (await host.executeMoriWorkTool("mori_work_list", {
        status: "open",
        query: "供应商",
      })) as { total: number; items: Array<{ code: string }> };
      expect(listed.total).toBe(1);
      expect(listed.items[0]?.code).toBe("W-001");

      const detail = (await host.executeMoriWorkTool("mori_work_get", {
        workItemId: "W-001",
      })) as { item: { code: string }; logs: Array<{ summary: string }> };
      expect(detail.item.code).toBe("W-001");
      expect(detail.logs.length).toBe(1);

      const snapshot = host.getSnapshot();
      expect(snapshot.workItems?.map((item) => item.code)).toEqual(["W-001"]);

      const deleted = (await host.executeMoriWorkTool("mori_work_delete", {
        workItemId: "W-001",
        expectedRevision: 2,
      })) as { deleted: boolean };
      expect(deleted.deleted).toBe(true);
      expect(host.listWorkItems()).toEqual([]);
    } finally {
      await host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("proactive follow-up scanner skips when idle, enforces cooldown, respects disabled state, and isolates assistants", async () => {
    const dir = makeTempDir("mori-work-isolation-");
    let personalEnabled = true;
    const personalRuns: Array<{ trigger: string; codes: string[] }> = [];
    const workRuns: Array<{ trigger: string; codes: string[] }> = [];

    const personalHost = new OperatorHost({
      assistantId: "personal",
      assistantKind: "personal",
      dataDir: dir,
      dbPath: path.join(dir, "personal.sqlite"),
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      workFollowUpScanIntervalMs: 0,
      workFollowUpCooldownMs: 60_000,
      isAssistantEnabledForFollowUp: () => personalEnabled,
      runWorkTrackerFollowUp: async ({ items, trigger }) => {
        personalRuns.push({ trigger, codes: items.map((e) => e.item.code) });
        return { replyText: `已处理 ${items.map((e) => e.item.code).join(",")}` };
      },
    });
    const workHost = new OperatorHost({
      assistantId: "work_dev",
      assistantKind: "work",
      dataDir: dir,
      dbPath: path.join(dir, "work_dev.sqlite"),
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      workFollowUpScanIntervalMs: 0,
      isAssistantEnabledForFollowUp: () => true,
      runWorkTrackerFollowUp: async ({ items, trigger }) => {
        workRuns.push({ trigger, codes: items.map((e) => e.item.code) });
        return { replyText: `工作助理已处理 ${items.map((e) => e.item.code).join(",")}` };
      },
    });

    try {
      // 1. No due items => 0 LLM invocations
      const idleRes = await personalHost.runDueWorkFollowUpSweep("scheduled_scan");
      expect(idleRes.triggered).toBe(false);
      expect(personalRuns.length).toBe(0);

      // 2. Add due item to personal assistant only; work assistant remains isolated
      const dueItem = personalHost.saveWorkItem({
        title: "个人报销跟进",
        status: "waiting_others",
        waitingOnLabel: "财务",
        nextFollowUpAt: new Date(Date.now() - 60_000).toISOString(),
        followUpPolicy: "check_only",
      });
      workHost.saveWorkItem({
        title: "研发发版清单",
        status: "active",
      });
      expect(personalHost.listWorkItems().map((i) => i.title)).toEqual(["个人报销跟进"]);
      expect(workHost.listWorkItems().map((i) => i.title)).toEqual(["研发发版清单"]);
      expect(workHost.listWorkItems()[0]?.code).toBe("W-001"); // independent sequence

      // 3. Scheduled scan triggers personal assistant once, work assistant stays at 0
      const firstSweep = await personalHost.runDueWorkFollowUpSweep("scheduled_scan");
      expect(firstSweep.triggered).toBe(true);
      expect(firstSweep.itemIds).toEqual([dueItem.id]);
      expect(personalRuns).toEqual([{ trigger: "scheduled_scan", codes: ["W-001"] }]);
      expect((await workHost.runDueWorkFollowUpSweep("scheduled_scan")).triggered).toBe(false);
      expect(workRuns.length).toBe(0);

      // 4. Second immediate scheduled_scan is suppressed by cooldown
      const secondSweep = await personalHost.runDueWorkFollowUpSweep("scheduled_scan");
      expect(secondSweep.triggered).toBe(false);
      expect(personalRuns.length).toBe(1);

      // 5. Manual trigger bypasses cooldown
      const manualSweep = await personalHost.triggerWorkFollowUp();
      expect(manualSweep.triggered).toBe(true);
      expect(personalRuns.length).toBe(2);

      // 6. Disabled assistant skips scheduled scan and throws on manual trigger
      personalEnabled = false;
      expect((await personalHost.runDueWorkFollowUpSweep("scheduled_scan")).triggered).toBe(false);
      await expect(personalHost.triggerWorkFollowUp({ workItemId: dueItem.id })).rejects.toThrow(/启用/);

      // 7. Closed item rejects single-item manual follow-up
      personalEnabled = true;
      personalHost.saveWorkItem({
        id: dueItem.id,
        expectedRevision: dueItem.revision,
        status: "done",
      });
      await expect(personalHost.triggerWorkFollowUp({ workItemId: dueItem.id })).rejects.toThrow(/已结束/);
    } finally {
      await personalHost.close();
      await workHost.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("origin-channel reminder routing: Feishu reminders & work items stay on Feishu instead of desktop", async () => {
    const dir = makeTempDir("mori-feishu-origin-");
    const sentTexts: Array<{ chatId: string; text: string; replyToMessageId?:string; mentions?: OutboundMention[]; replyInThread?: boolean }> = [];

    const mockFeishuAdapter: IMChannelAdapter = {
      id: "feishu:work_dev",
      platform: "feishu",
      capabilities: {
        mentions: true,
        interactiveCards: true,
        cardUpdateInPlace: true,
        recallMessage: true,
        urgentMessage: true,
        reactions: true,
        threads: true,
        inboundImages: true,
        inboundFiles: true,
        directMessaging: true,
        memberSync: true,
      },
      async start() {},
      async stop() {},
      getStatus: () => ({ state: "connected", connectedAt: new Date().toISOString() }),
      async sendText(address, text, options) {
        sentTexts.push({
          chatId: address.chatId,
          text,
          ...(address.replyToMessageId?{replyToMessageId:address.replyToMessageId}:{}),
          ...(options?.mentions ? { mentions: options.mentions } : {}),
          ...(options?.replyInThread !== undefined ? { replyInThread: options.replyInThread } : {}),
        });
        return { messageId: `om_sent_${sentTexts.length}` };
      },
      async sendCard() {
        return { messageId: "om_card_1" };
      },
      async updateCard() {},
      async recallMessage() {},
      async addReaction() {},
      async syncMembers() {
        return { members: [], warnings: [] };
      },
      async listChats() {
        return [];
      },
    };

    const host = new OperatorHost({
      assistantId: "work_dev",
      assistantKind: "work",
      defaultFeishuChannelId: "feishu:work_dev",
      dataDir: dir,
      dbPath: path.join(dir, "work_dev.sqlite"),
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      workFollowUpScanIntervalMs: 0,
      runOwnerOperator: async () => "ok",
      createFeishuAdapter: () => mockFeishuAdapter,
    });

    try {
      // Save active Feishu channel
      await host.saveFeishuChannel({
        channelId: "feishu:work_dev",
        displayName: "研发飞书",
        appSecret: "secret_123",
        config: {
          appId: "cli_test_app",
          domain: "feishu",
          processingMode: "active",
          groupScopeMode: "all",
          allowedChatIds: [],
          groupRequireMention: true,
          directMessageMode: "all",
        },
      });
      await host.toggleChannel({ channelId: "feishu:work_dev", enabled: true });
      expect(host.canSendFeishuNotification("feishu:work_dev")).toBe(true);

      // 1. MoriAssistantScheduling automatically inherits Feishu channel + coordinates when called from Feishu
      const capturedCreatePayloads: Array<Record<string, unknown>> = [];
      const feishuTarget = {
        channelId: "feishu:work_dev",
        chatId: "oc_group_orders",
        chatType: "group" as const,
        chatName: "订单图工作台",
        replyToMessageId: "om_orig_001",
        mentionPlatformUserId: "ou_requester_1",
        mentionDisplayName: "黎家亮",
      };
      const scheduling = new MoriAssistantScheduling({
        invoke: async (_channel, args) => {
          const payload = args[0] as Record<string, unknown>;
          capturedCreatePayloads.push(payload);
          return {
            id: "sch_feishu_1",
            revision: 1,
            kind: "assistant_action",
            name: payload.name,
            prompt: payload.prompt,
            enabled: true,
            trigger: payload.trigger,
            nextRunAt: (payload.trigger as { at: string }).at,
            maxLatenessSeconds: 300,
            threadId: payload.threadId,
            action: payload.action,
            notification: payload.notification,
            source: "user",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        },
        defaultProfile: () => ({ coreKind: "codex", runtimeConfig: {} as never }),
        projectPath: (v) => v,
        workThread: () => undefined,
        assistantContext: () => ({
          threadId: "thr_feishu_chat",
          channel: "feishu",
          feishu: feishuTarget,
        }),
      });

      const createdSchedule = (await scheduling.call(
        "mori_create_assistant_schedule",
        {
          requestId: "req-feishu-remind-1",
          name: "提交订单图工作台代码",
          prompt: "提醒你提交“订单图工作台”的代码",
          action: { type: "reminder" },
          at: new Date(Date.now() + 3600_000).toISOString(),
        },
        new AbortController().signal,
      )) as { schedule: { notification: MoriScheduledNotification } };

      expect(createdSchedule.schedule.notification.channel).toBe("feishu");
      expect(createdSchedule.schedule.notification.feishu).toEqual(feishuTarget);
      expect(capturedCreatePayloads.length).toBe(1);

      // 2. MoriScheduledActions.assert validates Feishu channel readiness
      const actions = new MoriScheduledActions({
        store: {} as never,
        conversations: {} as never,
        session: (id) => (id === "thr_feishu_chat" ? ({ id } as never) : undefined),
        enabled: () => true,
        waiting: () => undefined,
        pendingTaskInput: () => false,
        enqueue: async () => ({ completion: Promise.resolve() }),
        notice: async () => {},
        notify: async () => {},
        canNotifyWechat: () => false,
        canNotifyFeishu: (cid) => host.canSendFeishuNotification(cid),
        projectPath: (v) => v,
        changed: () => {},
      });
      expect(() =>
        actions.assert("thr_feishu_chat", { type: "reminder" }, createdSchedule.schedule.notification),
      ).not.toThrow();
      expect(() =>
        actions.assert("thr_feishu_chat", { type: "reminder" }, { channel: "feishu" }),
      ).toThrow(/缺少目标会话信息/);

      // 3. A legacy destination fragment alone is not an authenticated
      // original request. Verify no fallback send, then stage the exact fake
      // platform human event and current owner authorization.
      await expect(host.sendFeishuScheduledNotification(feishuTarget,"未核验来源的提醒","legacy-unverified")).rejects.toThrow(/无法核验/);
      expect(sentTexts).toHaveLength(0);
      host.store.upsertSyncedMembers(feishuTarget.channelId,"feishu",[{
        platformUserId:feishuTarget.mentionPlatformUserId,rawName:feishuTarget.mentionDisplayName,
        isExternalTenant:false,sourceChatIds:[feishuTarget.chatId],
      }]);
      const requester=host.bindOwnerIdentity({channelId:feishuTarget.channelId,platformUserId:feishuTarget.mentionPlatformUserId});
      await expect(host.sendFeishuScheduledNotification(feishuTarget,"有账号但没有原消息","missing-anchor")).rejects.toThrow(/无法核验/);
      expect(sentTexts).toHaveLength(0);
      const original:NormalizedInboundMessage={platform:"feishu",channelId:feishuTarget.channelId,
        platformEventId:"ev_original_remind_001",platformMessageId:feishuTarget.replyToMessageId,
        senderType:"user",senderPlatformId:feishuTarget.mentionPlatformUserId,text:"提醒我提交订单图工作台的代码",
        mentionedBot:true,attachments:[],occurredAt:new Date().toISOString(),rawMeta:{},
        address:{platform:"feishu",channelId:feishuTarget.channelId,chatType:"group",chatId:feishuTarget.chatId,
          threadKey:"main",replyToMessageId:feishuTarget.replyToMessageId}};
      const authority=host.topicAuthority(original,requester);
      const inbox=host.store.stageInbound(original,{platform:"feishu",channelId:feishuTarget.channelId,targetId:"work_dev",
        sourceId:original.platformMessageId,scopeId:authority.scopeId,principalId:authority.principalId,authorityVersion:authority.authorityVersion});
      const consumed=host.store.inbox.claim(inbox.key)!;
      host.store.inbox.settle(inbox.key,consumed.attemptId!,{state:"consumed"});
      expect(host.verifyTopicAuthority(authority)).toBe(true);
      await expect(host.sendFeishuScheduledNotification({...feishuTarget,chatId:"forged-other-group"},"伪造目标","wrong-address")).rejects.toThrow(/无法核验/);
      expect(sentTexts).toHaveLength(0);

      // Historical project picker is inert even for an actual bound owner.
      const oldBatch="legacy-batch-pending";
      host.store.saveMessageBatch({id:oldBatch,channelId:feishuTarget.channelId,chatId:feishuTarget.chatId,
        chatType:"group",threadKey:"main",principalId:requester.id,priority:0,combinedText:"旧历史请求",attachments:[],
        eventIds:[inbox.record.id],status:"awaiting_owner",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
      const historical=await host["handleCardAction"]({platform:"feishu",channelId:feishuTarget.channelId,
        operatorPlatformId:requester.identities[0]!.platformUserId,cardMessageId:"old_picker",chatId:feishuTarget.chatId,
        actionName:"pick_project",value:{batchId:oldBatch,projectPath:"/tmp/other-project",mode:"execute"},occurredAt:new Date().toISOString()});
      expect(historical.toast).toMatchObject({type:"warning",content:expect.stringContaining("旧项目选择卡片已停用")});
      expect(host.store.getMessageBatch(oldBatch)?.status).toBe("awaiting_owner");

      // Actual authorized original Feishu reply, same occurrence intent.
      const deliveryRes = await host.sendFeishuScheduledNotification(
        feishuTarget,
        "提交订单图工作台代码\n提醒你提交“订单图工作台”的代码",
        "verified-occurrence-1",
      );
      expect(deliveryRes.messageId).toBe("om_sent_1");
      expect(sentTexts.length).toBe(1);
      expect(sentTexts[0]?.chatId).toBe("oc_group_orders");
      expect(sentTexts[0]?.replyToMessageId).toBe("om_orig_001");
      expect(await host.sendFeishuScheduledNotification(feishuTarget,
        "提交订单图工作台代码\n提醒你提交“订单图工作台”的代码","verified-occurrence-1")).toEqual(deliveryRes);
      expect(sentTexts).toHaveLength(1);
      expect(sentTexts[0]?.replyInThread).toBe(false);
      expect(sentTexts[0]?.mentions).toEqual([
        { platformUserId: "ou_requester_1", displayName: "黎家亮" },
      ]);

      // 4. Work-tracker items automatically capture origin Feishu / WeChat / Desktop notify channel
      const feishuWork = (await host.executeMoriWorkTool(
        "mori_work_upsert",
        {
          title: "跟进订单图工作台联调",
          nextFollowUpAt: new Date(Date.now() + 3600_000).toISOString(),
        },
        { channel: "feishu", feishu: feishuTarget },
      )) as { item: { notifyChannel: string; notifyTarget?: { feishu?: { chatId: string } } } };
      expect(feishuWork.item.notifyChannel).toBe("feishu");
      expect(feishuWork.item.notifyTarget?.feishu?.chatId).toBe("oc_group_orders");

      const wechatWork = (await host.executeMoriWorkTool(
        "mori_work_upsert",
        { title: "微信发起的跟进事项" },
        { channel: "wechat", messageId: "wx_msg_1" },
      )) as { item: { notifyChannel: string; notifyTarget?: { wechatMessageId?: string } } };
      expect(wechatWork.item.notifyChannel).toBe("wechat");
      expect(wechatWork.item.notifyTarget?.wechatMessageId).toBe("wx_msg_1");

      await expect(
        host.executeMoriWorkTool(
          "mori_work_upsert",
          { title: "缺少飞书坐标应报错", notifyChannel: "feishu" },
          { channel: "desktop" },
        ),
      ).rejects.toThrow(/缺少飞书目标会话信息/);
    } finally {
      await host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("MoriAssistantService real callTool schema validator accepts nextFollowUpAt, deadlineAt, parentId, and clearing with empty string", async () => {
    const dir = makeTempDir("mori-work-service-validate-");
    const conversations = new ConversationStore(path.join(dir, "conv.sqlite"));
    const schedules = new SchedulingStore(path.join(dir, "sched.sqlite"));
    const host = new OperatorHost({
      assistantId: "personal",
      assistantKind: "personal",
      dataDir: dir,
      dbPath: path.join(dir, "personal.sqlite"),
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      workFollowUpScanIntervalMs: 0,
    });
    const service = new MoriAssistantService({
      assistantId: "personal",
      assistantKind: "personal",
      dataDir: dir,
      workspacePath: path.join(dir, "workspace"),
      conversations,
      schedules,
      vaultSecretCodec: createTestSecretCodec(),
      accounts: () => ({ listAccounts: async () => [] }) as never,
      executable: () => undefined,
      resolveSystemProxy: async () => ({ mode: "direct" }),
      currentProject: () => undefined,
      desktopProjects: () => [],
      invoke: async () => undefined,
      openThread: async () => {},
      openProject: async () => {},
      notifyScheduled: async () => {},
      defaultScheduleProfile: () => ({ coreKind: "codex", runtimeConfig: {} as never }),
      computerUse: { close: () => {} } as never,
      mcp: { close: async () => {} } as never,
      changed: () => {},
      settingsChanged: async () => {},
    });
    service.onWorkToolCall = (name, args) =>
      host.executeMoriWorkTool(name, args, service.getActiveOriginContext());

    try {
      const invokeTool = (name: string, args: Record<string, unknown>) =>
        (service as unknown as {
          callTool(name: string, args: Record<string, unknown>, callId: string, signal?: AbortSignal): Promise<unknown>;
        }).callTool(name, args, "call-1", new AbortController().signal);

      // Exact payload shape that previously failed with "工具参数 nextFollowUpAt 的值无效。"
      const created = (await invokeTool("mori_work_upsert", {
        kind: "item",
        title: "提交“订单图工作台”代码",
        objective: "提醒主人于 2026-12-12 10:00（北京时间）提交代码",
        nextAction: "提交“订单图工作台”的代码",
        nextFollowUpAt: "2026-12-12T10:00:00+08:00",
        deadlineAt: "2026-12-12T18:00:00+08:00",
        followUpPolicy: "remind_owner",
        status: "active",
        priority: "normal",
        initialNote: "主人通过飞书要求提醒",
      })) as { saved: boolean; item: { id: string; code: string; revision: number; nextFollowUpAt?: string } };

      expect(created.saved).toBe(true);
      expect(created.item.code).toBe("W-001");
      expect(created.item.nextFollowUpAt).toBe("2026-12-12T02:00:00.000Z");

      // Clearing nextFollowUpAt via empty string through mori_work_log also passes schema validation
      const cleared = (await invokeTool("mori_work_log", {
        workItemId: "W-001",
        expectedRevision: created.item.revision,
        eventType: "progress",
        summary: "已提交代码，清空后续自动巡检",
        status: "done",
        nextFollowUpAt: "",
      })) as { logged: boolean; item: { status: string; nextFollowUpAt?: string } };

      expect(cleared.logged).toBe(true);
      expect(cleared.item.status).toBe("done");
      expect(cleared.item.nextFollowUpAt).toBeUndefined();
    } finally {
      await service.close();
      await host.close();
      schedules.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("dispatch events preserve work tree, approval provenance and owner decisions across restarts", () => {
  const dir = makeTempDir("mori-dispatch-work-");
  const file = path.join(dir, "operator.sqlite");
  let store = new OperatorStore(file, createTestSecretCodec(), true);
  try {
    const job: import("../src/shared/im-operator").DispatchJobRecord = {
      id: "job-ab", requestCardId: "request-ab", principalId: "owner", approvedByPrincipalId: "owner",
      originChannelId: "feishu:work", projectPath: "/tmp/example", mode: "execute", autoDeliverReply: false,
      originAddress: { channelId: "feishu:work", platform: "feishu", chatId: "c", chatType: "group", threadKey: "t" },
      status: "queued", promptBrief: "核查登录", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    store.saveDispatchJob(job);
    const running = { ...job, status: "running" as const, worktreePath: "/tmp/tree", threadId: "worker" };
    store.saveDispatchJob(running);
    store.setWorkRule("failed", "log");
    expect(() => store.setWorkRule("__proto__", "log")).toThrow();
    expect(() => store.setWorkRule("failed", "run")).toThrow();
    store.close();
    store = new OperatorStore(file, createTestSecretCodec(), true);
    expect(store.workRules().failed).toBe("log");
    store.saveDispatchJob(running);
    store.saveDispatchJob({ ...running, status: "awaiting_reply_review" });
    const item = store.listWorkItems()[0]!;
    expect(item).toMatchObject({ status: "waiting_owner", logCount: 3, executions: [
      { requestCardId: "request-ab", dispatchJobId: job.id, threadId: "worker", worktreePath: "/tmp/tree" },
    ] });
    store.saveWorkItem({ id: item.id, status: "done" });
    store.saveDispatchJob({ ...running, status: "completed" });
    expect(store.getWorkItem(item.id)?.status).toBe("done");
    store.deleteWorkItem({ id: item.id });
    store.saveDispatchJob({ ...running, status: "completed" });
    expect(store.listWorkItems()).toEqual([]);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("work home combines current and previous sessions without including another assistant's schedules", () => {
  const store = new SchedulingStore(":memory:");
  const now = new Date().toISOString();
  try {
    for (const threadId of ["first", "second", "other"]) {
      const definition = store.insert({
        id: "schedule-" + threadId, name: "定时提醒", kind: "assistant_action", prompt: "测试", threadId,
        enabled: true, trigger: { type: "at", at: now }, nextRunAt: now, source: "user", maxLatenessSeconds: 60,
        revision: 1, createdAt: now, updatedAt: now,
      }, threadId);
      store.saveOccurrence({
        id: "occurrence-" + threadId, scheduleId: definition.id, definition, scheduledAt: now,
        status: "completed", createdAt: now, updatedAt: now,
      });
    }
    const home = store.assistantSnapshot(["first", "second"]);
    expect(home.schedules.map(item => item.threadId).sort()).toEqual(["first", "second"]);
    expect(home.occurrences.map(item => item.definition.threadId).sort()).toEqual(["first", "second"]);
    expect(store.assistantSnapshot("second").schedules).toHaveLength(1);
    expect(store.assistantSnapshot([])).toEqual({ schedules: [], occurrences: [] });
  } finally {
    store.close();
  }
});

test("parallel runs preserve pending reviews and manual pauses; duplicate events cannot reopen a closed item", () => {
  const store = new OperatorStore(":memory:", createTestSecretCodec(), true);
  try {
    const first = { key: "thread:a", projectPath: "/tmp/a", threadId: "a", status: "running" as const };
    const second = { ...first, key: "thread:b", threadId: "b" };
    expect(store.syncExecution(first)).toBeUndefined();
    const item = store.syncExecution(first, { title: "回归测试" })!;
    store.syncExecution(second, { title: "并行核对", itemId: item.id });
    store.syncExecution({ ...first, status: "blocked" });
    store.setWorkRule("completed", "active");
    store.syncExecution({ ...second, status: "completed" });
    expect(store.getWorkItem(item.id)?.status).toBe("waiting_owner");
    store.saveWorkItem({ id: item.id, status: "snoozed" });
    store.syncExecution({ ...first, status: "failed" });
    expect(store.getWorkItem(item.id)?.status).toBe("snoozed");
    store.saveWorkItem({ id: item.id, status: "done" });
    store.syncExecution(first);
    store.syncExecution(first);
    expect(store.getWorkItem(item.id)?.status).toBe("done");
    expect(store.getWorkItem(item.id)?.executions).toHaveLength(2);
  } finally {
    store.close();
  }
});

test("独立分身返工共用一条记录，本体验收后关闭，关联事项和手动规则不被覆盖", () => {
  const store = new OperatorStore(":memory:", createTestSecretCodec(), true);
  try {
    const task = { key: "subtask:a", subtaskId: "a", status: "running" as const };
    const retry = { ...task, key: "subtask:b", subtaskId: "b", reworkOf: "a" };
    const item = store.syncExecution(task, { title: "核查" })!;
    expect(store.syncExecution(retry, { title: "返工" })?.id).toBe(item.id);
    store.syncExecution({ ...task, status: "cancelled", review: "rework" });
    expect(store.listWorkItems().map(i => i.status)).toEqual(["waiting_agent"]);
    store.syncExecution({ ...retry, status: "failed", review: "failed" });
    expect(store.getWorkItem(item.id)?.status).toBe("active");
    const accepted = { ...retry, status: "completed" as const, review: "accepted" as const };
    const done = store.syncExecution(accepted)!;
    expect(done).toMatchObject({ status: "done", waitingOnType: "none" });
    expect(store.syncExecution(accepted)).toBeUndefined();
    expect(store.getWorkItem(item.id)?.revision).toBe(done.revision);
    expect(store.listWorkItems({ status: "open" })).toHaveLength(0);
    const parent = store.saveWorkItem({ title: "持续跟进" });
    const linked = { ...task, key: "subtask:c", subtaskId: "c" };
    store.syncExecution(linked, { title: "其中一步", itemId: parent.id });
    expect(store.syncExecution({ ...linked, status: "completed", review: "accepted" })?.status).toBe("active");
    store.setWorkRule("completed", "review");
    expect(store.syncExecution({ key: "subtask:d", subtaskId: "d", status: "completed", review: "accepted" },
      { title: "手动验收" })?.status).toBe("waiting_owner");
    expect(() => store.setWorkRule("failed", "auto")).toThrow();
    store.deleteWorkItem({ id: item.id });
    expect(store.syncExecution({ ...retry, key: "subtask:e", subtaskId: "e" }, { title: "迟到的返工" })).toBeUndefined();
  } finally {
    store.close();
  }
});

test("飞书同会话主人可按回执批量更新，旧版本、暂停、其他会话与未完成执行不被误关", () => {
  const store = new OperatorStore(":memory:", createTestSecretCodec(), true);
  try {
    const feishu = { channelId: "fs", chatId: "group", chatType: "group" as const, mentionPlatformUserId: "owner" };
    const create = (id: string, status: "running" | "completed" = "completed") =>
      store.syncExecution({ key: "thread:" + id, threadId: id, sourceThreadId: "source", status }, { title: id, feishu })!;
    const first = create("first");
    const second = create("second");
    create("running", "running");
    store.saveWorkItem({ id: create("paused").id, status: "snoozed" });
    expect(first.status).toBe("active");
    const pending = () => store.pendingFeishuWork("source", "fs", "group", "owner");
    expect(pending().map(i => i.title).sort()).toEqual(["first", "second"]);
    expect(store.pendingFeishuWork("other", "fs", "group", "owner")).toEqual([]);
    expect(store.pendingFeishuWork("source", "fs", "other", "owner")).toEqual([]);
    expect(store.pendingFeishuWork("source", "fs", "group", "other")).toEqual([]);
    const updates = [first, second].map(({ code, revision }) =>
      ({ code, revision, status: "done" as const, nextAction: "", summary: "已按要求合并推送" }));
    store.saveWorkItem({ id: second.id, status: "snoozed" });
    expect(() => store.applyWorkUpdates(updates, {})).toThrow(/revision/);
    expect(store.getWorkItem(first.id)?.revision).toBe(first.revision);
    store.applyWorkUpdates([updates[0]!], { messageId: "receipt" });
    expect(store.getWorkItemDetail(first.id)?.logs[0]?.sourceRef).toMatchObject({ messageId: "receipt" });
    expect(store.getWorkItem(first.id)?.status).toBe("done");
    expect(store.getWorkItem(second.id)?.status).toBe("snoozed");
    expect(pending()).toHaveLength(0);
  } finally {
    store.close();
  }
});

test("follow-up scheduler does not let an in-flight item or same-item old cooldown suppress another due occurrence",async()=>{
  const dir=makeTempDir("mori-followup-independent-"),seen:string[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(r=>release=r);
  let slowId:string|undefined;
  const host=new OperatorHost({assistantId:"personal",assistantKind:"personal",dataDir:dir,dbPath:path.join(dir,"owner.sqlite"),
    secretCodec:createTestSecretCodec(),desktopProjects:()=>[],workFollowUpScanIntervalMs:0,workFollowUpCooldownMs:600000,
    isAssistantEnabledForFollowUp:()=>true,runWorkTrackerFollowUp:async({items})=>{
      expect(items).toHaveLength(1);
      const id=items[0]!.item.id;seen.push(id);
      if(id===slowId)await gate;
      return {attemptedItemIds:[id],replyText:"已核查"};
    }});
  try{
    const due=new Date(Date.now()-1000).toISOString();
    const slow=host.saveWorkItem({title:"长期检查",nextFollowUpAt:due,followUpPolicy:"check_only"});slowId=slow.id;
    const first=host.runDueWorkFollowUpSweep("scheduled_scan");
    for(let n=0;n<100&&!seen.includes(slow.id);n++)await Bun.sleep(5);
    expect(seen).toEqual([slow.id]);
    expect(host.store.getWorkItem(slow.id)?.lastFollowUpAt).toBeUndefined();
    const independent=host.saveWorkItem({title:"另一项定时提醒",nextFollowUpAt:due,followUpPolicy:"remind_owner"});
    expect((await host.runDueWorkFollowUpSweep("scheduled_scan")).itemIds).toEqual([independent.id]);
    expect(seen).toEqual([slow.id,independent.id]);
    // The next owner-scheduled occurrence has its own time, not the old
    // ten-minute repeat-safety cooldown.
    const soon=new Date(Date.now()+20).toISOString();
    host.saveWorkItem({id:independent.id,expectedRevision:host.store.getWorkItem(independent.id)!.revision,nextFollowUpAt:soon});
    await Bun.sleep(35);
    expect((await host.runDueWorkFollowUpSweep("scheduled_scan")).itemIds).toEqual([independent.id]);
    expect(seen).toEqual([slow.id,independent.id,independent.id]);
    release();expect((await first).itemIds).toEqual([slow.id]);
    expect(host.store.getWorkItem(slow.id)?.lastFollowUpAt).toBeTruthy();
  }finally{release();await host.close();fs.rmSync(dir,{recursive:true,force:true});}
});
