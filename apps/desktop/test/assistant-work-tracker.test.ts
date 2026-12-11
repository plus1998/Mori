import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OperatorHost } from "../src/main/operator-host";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";
import { MORI_WORK_TOOLS, MORI_WORK_TOOL_NAME_SET } from "../src/main/mori-assistant-work-tools";
import { MORI_TOOL_ACTIVITIES } from "../src/main/mori-assistant-activity";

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
});
