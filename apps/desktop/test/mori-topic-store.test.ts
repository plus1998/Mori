import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { backupBeforeTopicUpgrade } from "../src/main/mori-topic-migration";
import { OperatorStore } from "../src/main/operator-store";
import type { TopicAuthority, TopicScopeInput } from "../src/shared/mori-topic";

function fixture(db = new DatabaseSync(":memory:")) {
  const o = new OperatorStore(db, {
    isAvailable: () => false,
    encrypt: () => {
      throw new Error("test");
    },
    decrypt: () => {
      throw new Error("test");
    },
  });
  const s = o.topics;
  function scope(input: Partial<TopicScopeInput> = {}) {
    const params: TopicScopeInput = {
      platform: "feishu",
      channelId: "bot-a",
      chatId: "chat-a",
      threadKey: "root-a",
      tenantKey: "tenant",
      chatType: "group",
      principalId: "alice",
      authorityVersion: "v1",
      ...input,
    };
    const sc = s.resolveScope(params);
    const auth: TopicAuthority = {
      scopeId: sc.id,
      principalId: params.principalId,
      authorityVersion: params.authorityVersion,
      contextFingerprint: "fingerprint:" + params.principalId,
    };
    return { sc, auth };
  }
  return { o, s, scope, db };
}

describe("persistent Topic catalog", () => {
  test("three concurrent items, independent topic turns, multi-action retry and update CAS", () => {
    const { o, s, scope } = fixture();
    const { sc, auth } = scope();
    const create = {
      scopeId: sc.id,
      title: "AI Coding update",
      auth,
      sourceKey: "first",
      actionKey: "topic",
    };
    const t = s.createTopic(create);
    expect(s.createTopic(create).id).toEqual(t.id);
    expect(() => s.createTopic({ ...create, title: "changed" })).toThrow();
    const t2 = s.createTopic({ scopeId: sc.id, title: "Another topic", auth });
    const items = ["Codex", "Claude", "Pi"].map((title, i) =>
      o.createTopicWorkItem({
        topicId: t.id,
        title,
        objective: "Check recent changes",
        auth,
        sourceKey: "first",
        actionKey: "create-" + i,
      }),
    );
    expect(s.catalog(sc.id, auth).find((e) => e.topic.id === t.id)?.items).toHaveLength(3);
    expect(
      o.createTopicWorkItem({
        topicId: t.id,
        title: "Codex",
        objective: "Check recent changes",
        auth,
        sourceKey: "first",
        actionKey: "create-0",
      }).id,
    ).toBe(items[0]!.id);
    expect(() =>
      o.createTopicWorkItem({
        topicId: t.id,
        title: "Changed",
        objective: "Check recent changes",
        auth,
        sourceKey: "first",
        actionKey: "create-0",
      }),
    ).toThrow();
    const s1 = s.bindSession({ topicId: t.id, threadId: "t1", auth });
    s.bindSession({ topicId: t2.id, threadId: "t2", auth });
    const l = s.acquireTurn(t.id, auth, "t1", "main", 1, 100)!;
    expect(s.acquireTurn(t.id, auth, "t1", "other", 500)).toBeUndefined();
    expect(s.acquireTurn(t2.id, auth, "t2", "other", 1)).toBeDefined();
    expect(s.validateLease(l, 2)).toBeTrue();
    expect(s.validateLease(l, 102)).toBeFalse();
    const renewed = s.renewTurn(l, 105, 100)!;
    expect(s.validateLease(renewed, 106)).toBeTrue();
    expect(s.renewTurn({ ...l, owner: "foreign" }, 107)).toBeUndefined();
    expect(() => s.bindSession({ topicId: t.id, threadId: "new", auth })).toThrow();
    s.markSessionInterrupted(t.id, s1.generation, true);
    expect(s.bindSession({ topicId: t.id, threadId: "new", auth }).generation).toBe(2);
    const command = {
      itemId: items[0]!.id,
      topicId: t.id,
      expectedSpecRevision: 1,
      objective: "Check update and whether Codex CLI supports Dot",
      auth,
      sourceKey: "follow-up",
      actionKey: "revise",
    };
    expect(s.mutateWorkItem(command).specRevision).toBe(2);
    expect(s.mutateWorkItem(command).specRevision).toBe(2);
    expect(() => s.mutateWorkItem({ ...command, actionKey: "stale" })).toThrow();
    expect(s.listWorkItems(t.id, auth).filter((i) => i.specRevision === 1)).toHaveLength(2);
  });
  test("completion is a fact not business acceptance, stale spec cannot settle revised goal", () => {
    const { o, s, scope } = fixture();
    const { sc, auth } = scope();
    const t = s.createTopic({ scopeId: sc.id, title: "Research", auth });
    const item = o.createTopicWorkItem({
      topicId: t.id,
      title: "Codex",
      objective: "Investigate",
      auth,
      sourceKey: "source",
      actionKey: "create",
    });
    const args = {
      executionKey: "subtask:native-a",
      itemId: item.id,
      topicId: t.id,
      specRevision: 1,
      attempt: "a",
      auth,
    };
    s.registerExecution({
      ...args,
      execution: { key: args.executionKey, status: "queued", subtaskId: "native-a" },
    });
    expect(() =>
      s.reviewWorkItem({
        itemId: item.id,
        topicId: t.id,
        expectedSpecRevision: 1,
        state: "accepted",
        evidence: { proof: "unverified" },
        auth,
      }),
    ).toThrow();
    s.mutateWorkItem({
      itemId: item.id,
      topicId: t.id,
      expectedSpecRevision: 1,
      objective: "Investigate Dot",
      auth,
      sourceKey: "next",
      actionKey: "revise",
    });
    s.recordExecution({ ...args, state: "succeeded", receipt: { result: "old goal" } });
    expect(o.getWorkItem(item.id)?.topicBusinessState).toBe("open");
    expect(() =>
      s.reviewWorkItem({
        itemId: item.id,
        topicId: t.id,
        expectedSpecRevision: 2,
        state: "accepted",
        evidence: "old goal",
        auth,
      }),
    ).toThrow();
    const args2 = { ...args, executionKey: "subtask:native-b", attempt: "b", specRevision: 2 };
    s.registerExecution({
      ...args2,
      execution: { key: args2.executionKey, status: "queued", subtaskId: "native-b" },
    });
    o.syncExecution({
      key: args2.executionKey,
      status: "completed",
      topicSpecRevision: 2,
      topicAttempt: "b",
    });
    expect(o.getWorkItem(item.id)?.topicBusinessState).toBe("awaiting_review");
    expect(o.getWorkItem(item.id)?.status).not.toBe("done");
    expect(() =>
      o.appendWorkItemLog({ workItemId: item.id, status: "done", summary: "Old close" }),
    ).toThrow();
    s.reviewWorkItem({
      itemId: item.id,
      topicId: t.id,
      expectedSpecRevision: 2,
      state: "accepted",
      evidence: "result meets revised goal",
      auth,
    });
    expect(o.getWorkItem(item.id)?.status).toBe("done");
    o.syncExecution({ key: args2.executionKey, status: "running", topicAttempt: "b", topicSpecRevision: 2 });
    expect(
      s.readExecutionFacts(item.id, t.id, auth).find((e) => e.executionKey === args2.executionKey)?.state,
    ).toBe("succeeded");
  });
  test("scope, principal, authority revocation and original reply address cannot be widened", () => {
    const { o, s, scope } = fixture();
    const a = scope(),
      b = scope({ principalId: "bob" }),
      c = scope({ channelId: "bot-b" });
    expect(a.sc.id).toBe(b.sc.id);
    expect(a.sc.id).not.toBe(c.sc.id);
    const t = s.createTopic({ scopeId: a.sc.id, title: "Secret", summary: "resource A", auth: a.auth }),
      t2 = s.createTopic({ scopeId: a.sc.id, title: "Other", auth: a.auth });
    const item = o.createTopicWorkItem({
      topicId: t.id,
      title: "Codex",
      objective: "private fact",
      auth: a.auth,
      sourceKey: "s1",
      actionKey: "create",
    });
    const grant = { ...b.auth, allowedTopicIds: [t.id] };
    expect(s.listTopics(a.sc.id, grant).find((e) => e.id === t.id)?.summary).toBe("");
    expect(s.listWorkItems(t.id, grant)).toHaveLength(0);
    expect(s.canReadWorkItemEvidence(item.id, t.id, grant)).toBeFalse();
    expect(() => s.getTopic(t.id, c.auth)).toThrow();
    const addr = {
      platform: "feishu" as const,
      channelId: a.sc.channelId,
      chatId: a.sc.chatId,
      threadKey: a.sc.threadKey,
      replyToMessageId: "om-original",
    };
    const sub = s.subscribeReply({
      topicId: t.id,
      itemId: item.id,
      requestRef: "s1",
      address: addr,
      auth: a.auth,
    });
    expect(() =>
      s.subscribeReply({
        topicId: t.id,
        itemId: item.id,
        requestRef: "s1",
        address: { ...addr, threadKey: "other" },
        auth: a.auth,
      }),
    ).toThrow();
    s.moveWorkItem({
      itemId: item.id,
      topicId: t.id,
      toTopicId: t2.id,
      expectedSpecRevision: 1,
      sourceKey: "move",
      actionKey: "move",
      auth: a.auth,
    });
    expect(s.getReplySubscription(sub.id, a.auth).address).toEqual(addr);
    s.revokeScopePrincipal(a.sc.id, a.auth.principalId);
    expect(() => s.getReplySubscription(sub.id, a.auth)).toThrow();
    expect(s.verifyAuthority(a.auth)).toBeFalse();
  });
  test("metadata migration maps trusted desktop and quarantines external/ambiguous items idempotently", () => {
    const { o, s, db } = fixture();
    const local = o.saveWorkItem({ title: "local task", objective: "retain" }),
      unknown = o.saveWorkItem({ title: "unbound", objective: "retain" });
    o.syncExecution(
      { key: "subtask:local", status: "running", sourceThreadId: "desktop-1", subtaskId: "local" },
      { title: "local task", itemId: local.id },
    );
    const meta = {
      sessions: [
        { threadId: "desktop-1", title: "old" },
        { threadId: "im-1", title: "old external", imPlatform: "feishu" },
      ],
      imSessionByKey: { "bot-a::chat-a": "im-1" },
    };
    expect(s.applyLegacyMetadata(meta, "owner")).toEqual({ topics: 1, items: 1, quarantined: 2 });
    expect(s.legacyMapping("work_item", local.id)?.mappedId).toBe(local.id);
    expect(s.legacyMapping("work_item", unknown.id)?.disposition).toBe("quarantined");
    expect(s.legacyMapping("session", "im-1")?.disposition).toBe("quarantined");
    expect(s.candidateReplySubscriptions(local.id)[0]?.address).toMatchObject({
      platform: "desktop",
      chatId: "desktop-1",
      threadKey: "desktop-1",
    });
    expect(s.candidateReplySubscriptions(unknown.id)).toHaveLength(0);
    const saved = o.getWorkItem(local.id);
    expect(saved?.title).toBe(local.title);
    expect(saved?.executions?.[0]?.status).toBe("running");
    expect(s.applyLegacyMetadata(meta, "owner").topics).toBe(0);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
  test("legacy SQLite snapshot restores exact pre-upgrade schema and rejects newer version", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mori-migrate-unit-"));
    const filename = path.join(dir, "old.sqlite");
    const d = new DatabaseSync(filename);
    try {
      d.exec(
        "CREATE TABLE assistant_work_items(id TEXT PRIMARY KEY, title TEXT); INSERT INTO assistant_work_items VALUES('legacy','test')",
      );
      const backup = backupBeforeTopicUpgrade(d, filename)!;
      const preserved = new DatabaseSync(backup, { readOnly: true });
      try {
        expect(preserved.prepare("SELECT id FROM assistant_work_items").get()?.id).toBe("legacy");
        expect(
          preserved.prepare("SELECT 1 FROM sqlite_master WHERE name='assistant_topic_schema'").get(),
        ).toBeUndefined();
      } finally {
        preserved.close();
      }
      d.exec(
        "CREATE TABLE assistant_topic_schema(singleton INTEGER,version INTEGER); INSERT INTO assistant_topic_schema VALUES(1,99)",
      );
      expect(() => backupBeforeTopicUpgrade(d, filename)).toThrow();
      expect(d.prepare("SELECT version FROM assistant_topic_schema").get()?.version).toBe(99);
    } finally {
      d.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  test("scoped schedule/progress and reply source binding replay; legacy tools cannot mutate topic item", () => {
    const { o, s, scope } = fixture();
    const { sc, auth } = scope();
    const topic = s.createTopic({
      scopeId: sc.id,
      title: "Periodic check",
      auth,
      sourceKey: "msg-a",
      actionKey: "new-topic",
    });
    const reply = {
      requestRef: "msg-a",
      address: {
        platform: "feishu" as const,
        channelId: sc.channelId,
        chatId: sc.chatId,
        threadKey: sc.threadKey,
        replyToMessageId: "original",
      },
    };
    const args = {
      topicId: topic.id,
      title: "Check balance",
      objective: "Check each day at 17:00",
      auth,
      sourceKey: "msg-a",
      actionKey: "new-item",
      reply,
    };
    const item = o.createTopicWorkItem(args);
    const session = s.bindSession({ topicId: topic.id, threadId: "native", auth });
    expect(s.resolveTopicForSource("msg-a", auth)).toEqual(session);
    expect(s.getReplySubscription(s.candidateReplySubscriptions(item.id)[0]!.id, auth).address).toEqual(
      reply.address,
    );
    expect(o.createTopicWorkItem(args).id).toBe(item.id);
    expect(() =>
      o.createTopicWorkItem({
        ...args,
        reply: { ...reply, address: { ...reply.address, replyToMessageId: "different" } },
      }),
    ).toThrow();
    const command = {
      itemId: item.id,
      topicId: topic.id,
      expectedRevision: item.revision,
      expectedSpecRevision: item.specRevision,
      nextFollowUpAt: "2030-01-01T17:00:00.000Z",
      sourceKey: "msg-a",
      actionKey: "schedule",
      auth,
    };
    const scheduled = s.updateWorkFollowUp(command);
    expect(s.updateWorkFollowUp(command).revision).toBe(scheduled.revision);
    expect(o.getWorkItem(item.id)?.nextFollowUpAt).toBe(command.nextFollowUpAt);
    expect(() => o.saveWorkItem({ id: item.id, objective: "unscoped" })).toThrow();
    expect(() =>
      o.appendWorkItemLog({ workItemId: item.id, summary: "old scheduler", nextFollowUpAt: null }),
    ).toThrow();
    const progress = s.recordWorkProgress({
      itemId: item.id,
      topicId: topic.id,
      expectedRevision: scheduled.revision,
      expectedSpecRevision: item.specRevision,
      summary: "Initial account checked",
      sourceKey: "occurrence-a",
      actionKey: "progress",
      auth,
    });
    expect(progress.revision).toBe(scheduled.revision + 1);
    expect(
      o.getWorkItemDetail(item.id)?.logs.some((log) => log.summary === "Initial account checked"),
    ).toBeTrue();
    s.cancelFutureFollowUp({
      itemId: item.id,
      topicId: topic.id,
      expectedRevision: progress.revision,
      expectedSpecRevision: item.specRevision,
      sourceKey: "cancel-a",
      actionKey: "cancel",
      auth,
    });
    expect(o.getWorkItem(item.id)?.nextFollowUpAt).toBeUndefined();
  });
  test("new physical attempt of the same worker supersedes only confirmed old terminal facts", () => {
    const { o, s, scope } = fixture();
    const { sc, auth } = scope();
    const t = s.createTopic({ scopeId: sc.id, title: "Retry", auth });
    const item = o.createTopicWorkItem({
      topicId: t.id,
      title: "Research",
      objective: "same goal",
      auth,
      sourceKey: "m",
      actionKey: "create",
    });
    const base = { topicId: t.id, itemId: item.id, specRevision: 1, auth };
    const first = { ...base, executionKey: "subtask:worker:run1:1", attempt: "run1" };
    s.registerExecution({
      ...first,
      execution: { key: first.executionKey, status: "queued", subtaskId: "worker" },
    });
    s.recordExecution({ ...first, state: "running" });
    const second = { ...base, executionKey: "subtask:worker:run2:1", attempt: "run2" };
    expect(() =>
      s.registerExecution({
        ...second,
        execution: { key: second.executionKey, status: "queued", subtaskId: "worker" },
      }),
    ).toThrow();
    s.recordExecution({ ...first, state: "failed" });
    s.registerExecution({
      ...second,
      execution: { key: second.executionKey, status: "queued", subtaskId: "worker" },
    });
    expect(
      s.readExecutionFacts(item.id, t.id, auth).find((f) => f.executionKey === first.executionKey)
        ?.superseded,
    ).toBeTrue();
    s.recordExecution({ ...second, state: "succeeded", receipt: { result: "actual result" } });
    s.reviewWorkItem({
      itemId: item.id,
      topicId: t.id,
      expectedSpecRevision: 1,
      state: "accepted",
      evidence: "verified latest result",
      auth,
      sourceKey: "review",
      actionKey: "accept",
    });
    expect(o.getWorkItem(item.id)?.topicBusinessState).toBe("accepted");
  });
  test("startup migration never creates a placeholder for an existing scoped session", () => {
    const { s, scope } = fixture();
    const { sc, auth } = scope({ platform: "desktop", chatType: "local", principalId: "owner" });
    const owner = { ...auth, isOwner: true };
    const topic = s.createTopic({ scopeId: sc.id, title: "Existing", auth: owner });
    s.bindSession({ topicId: topic.id, threadId: "existing", auth: owner });
    const old = { sessions: [{ threadId: "existing", title: "Do not duplicate" }] };
    expect(s.migrateLegacyOnce(old, "owner", () => owner)).toEqual({ topics: 0, items: 0, quarantined: 0 });
    expect(s.listTopics(sc.id, owner)).toHaveLength(1);
    expect(s.legacyMapping("session", "existing")?.disposition).toBe("existing");
    expect(
      s.migrateLegacyOnce({ sessions: [{ threadId: "later-new", title: "Not old" }] }, "owner", () => owner)
        .topics,
    ).toBe(0);
    expect(s.listTopics(sc.id, owner)).toHaveLength(1);
  });
  test("verified same-group original reply associates one Topic while isolating different principals' evidence", () => {
    const { o, s, scope } = fixture();
    const a = scope(),
      b = scope({ principalId: "bob" }),
      c = scope({ principalId: "charlie" });
    const t = s.createTopic({
      scopeId: a.sc.id,
      title: "private title",
      summary: "secret attachment",
      auth: a.auth,
      sourceKey: "verified-original",
      actionKey: "topic",
    });
    const hidden = o.createTopicWorkItem({
      topicId: t.id,
      title: "private action",
      objective: "secret resource content",
      auth: a.auth,
      sourceKey: "verified-original",
      actionKey: "item",
    });
    s.bindSession({ topicId: t.id, threadId: "native-a", auth: a.auth });
    expect(s.listTopics(b.sc.id, b.auth)).toHaveLength(0);
    expect(s.grantTopicForGroupReference("unverified", b.auth)).toBeUndefined();
    const shared = s.grantTopicForGroupReference("verified-original", b.auth)!;
    expect(shared.id).toBe(t.id);
    expect(shared.summary).toBe("");
    expect(shared.title).toBe("已关联话题");
    expect(s.listWorkItems(t.id, b.auth)).toHaveLength(0);
    expect(s.canReadWorkItemEvidence(hidden.id, t.id, b.auth)).toBeFalse();
    expect(s.currentSession(t.id, b.auth)).toBeUndefined();
    s.bindSession({ topicId: t.id, threadId: "native-b", auth: b.auth });
    const own = o.createTopicWorkItem({
      topicId: t.id,
      title: "my independent check",
      objective: "public query",
      auth: b.auth,
      sourceKey: "b-reply",
      actionKey: "new",
    });
    expect(s.listWorkItems(t.id, b.auth).map((x) => x.id)).toEqual([own.id]);
    expect(s.grantTopicForGroupReference("verified-original", c.auth)?.id).toBe(t.id);
    expect(s.revokeTopicGroupReference("verified-original")).toBe(2);
    expect(s.listTopics(c.sc.id, c.auth)).toHaveLength(0);
    const late = scope({ principalId: "late" });
    expect(s.grantTopicForGroupReference("verified-original", late.auth)).toBeUndefined();
    expect(s.grantTopicForGroupReference("verified-original", b.auth)).toBeUndefined();
    s.revokeScopePrincipal(a.sc.id, a.auth.principalId);
    expect(s.listTopics(c.sc.id, c.auth)).toHaveLength(0);
    expect(s.listWorkItems(t.id, b.auth).map((x) => x.id)).toEqual([own.id]); // own history survives, no A content
  });
  test("cross-group sharing needs exact dual approved summary, target original reply and live grants, without raw source data", () => {
    const { o, s, scope } = fixture();
    const a = scope(),
      b = scope({ chatId: "chat-b", threadKey: "root-b", principalId: "bob" });
    const ta = s.createTopic({
      scopeId: a.sc.id,
      title: "private A",
      summary: "never disclose",
      auth: a.auth,
    });
    const tb = s.createTopic({ scopeId: b.sc.id, title: "B", auth: b.auth });
    const item = o.createTopicWorkItem({
      topicId: ta.id,
      title: "A private work",
      objective: "secret detail",
      auth: a.auth,
      sourceKey: "origin",
      actionKey: "item",
    });
    const targetAddress = {
      platform: "feishu" as const,
      channelId: b.sc.channelId,
      chatId: b.sc.chatId,
      threadKey: b.sc.threadKey,
      replyToMessageId: "original-target",
    };
    const approval = {
      actionKey: "dual-approval1",
      sourceTopicId: ta.id,
      targetTopicId: tb.id,
      itemId: item.id,
      expectedSpecRevision: 1,
      sourceAuthority: a.auth,
      targetAuthority: b.auth,
      sourceApprovalRef: "original-a-approval",
      targetApprovalRef: "original-b-approval",
      approvedSummary: "Public outcome approved by both",
      targetAddress,
    };
    expect(() =>
      s.approveTopicShare({ ...approval, targetApprovalRef: approval.sourceApprovalRef }),
    ).toThrow();
    expect(() =>
      s.approveTopicShare({ ...approval, targetAddress: { ...targetAddress, chatId: "private" } }),
    ).toThrow();
    expect(s.revokeTopicSharesByApprovalRef("recalled-before-grant")).toBe(0);
    expect(() =>
      s.approveTopicShare({ ...approval, actionKey: "recalled", sourceApprovalRef: "recalled-before-grant" }),
    ).toThrow();
    const share = s.approveTopicShare(approval);
    expect(s.approveTopicShare(approval).id).toBe(share.id);
    expect(() =>
      s.approveTopicShare({
        ...approval,
        actionKey: "replay-other-target",
        targetApprovalRef: "new-but-old-source",
      }),
    ).toThrow();
    expect(() => s.approveTopicShare({ ...approval, approvedSummary: "replace approved content" })).toThrow();
    expect(s.listTopicSharedSummaries(tb.id, b.auth, () => true)).toEqual([
      { shareId: share.id, summary: approval.approvedSummary, state: "approved" },
    ]);
    expect(s.listWorkItems(tb.id, b.auth)).toHaveLength(0);
    expect(() => s.getTopic(ta.id, b.auth)).toThrow();
    expect(s.listTopicSharedSummaries(tb.id, b.auth, (x) => x.principalId !== "alice")).toHaveLength(0);
    expect(s.getTopicShare(share.id, a.auth, b.auth).targetAddress).toEqual(targetAddress);
    s.recordTopicShareDelivery(share.id, "sent", { messageId: "actual-target-receipt" });
    expect(s.recordTopicShareDelivery(share.id, "sent", { messageId: "actual-target-receipt" }).state).toBe(
      "sent",
    );
    expect(() => s.recordTopicShareDelivery(share.id, "sent", { messageId: "not original" })).toThrow();
    s.mutateWorkItem({
      itemId: item.id,
      topicId: ta.id,
      expectedSpecRevision: 1,
      objective: "new protected target",
      auth: a.auth,
      sourceKey: "change",
      actionKey: "change",
    });
    expect(() => s.getTopicShare(share.id, a.auth, b.auth)).toThrow();
    expect(s.listTopicSharedSummaries(tb.id, b.auth, () => true)).toHaveLength(0);
    const second = s.approveTopicShare({
      ...approval,
      actionKey: "dual-approval2",
      expectedSpecRevision: 2,
      sourceApprovalRef: "fresh-a",
      targetApprovalRef: "fresh-b",
      approvedSummary: "New explicit approved summary",
    });
    s.revokeScopePrincipal(b.sc.id, b.auth.principalId);
    expect(() => s.getTopicShare(second.id, a.auth, b.auth)).toThrow();
  });
  test("authority version change invalidates summarized material, old native session and active lease; confirmed new generation only", () => {
    const { o, s, scope } = fixture();
    const initial = scope();
    const t = s.createTopic({
      scopeId: initial.sc.id,
      title: "private A",
      summary: "old sensitive material",
      auth: initial.auth,
    });
    const item = o.createTopicWorkItem({
      topicId: t.id,
      title: "private goal",
      objective: "old authorized attachment",
      auth: initial.auth,
      sourceKey: "old",
      actionKey: "new",
    });
    const session = s.bindSession({ topicId: t.id, threadId: "native-old", auth: initial.auth });
    const lease = s.acquireTurn(t.id, initial.auth, "native-old", "active", 100, 100)!;
    const updated = scope({ authorityVersion: "v2" }),
      fresh = { ...updated.auth, contextFingerprint: "fresh-context" };
    expect(initial.sc.id).toBe(updated.sc.id);
    expect(s.verifyAuthority(initial.auth)).toBeFalse();
    expect(s.validateLease(lease, 101)).toBeFalse();
    expect(s.renewTurn(lease, 102)).toBeUndefined();
    expect(s.getTopic(t.id, fresh).summary).toBe("");
    expect(s.getTopic(t.id, fresh).needsClassification).toBeTrue();
    expect(s.canReadWorkItemEvidence(item.id, t.id, fresh)).toBeFalse();
    expect(s.currentSession(t.id, fresh)).toBeUndefined();
    expect(() => s.bindSession({ topicId: t.id, threadId: "native-old", auth: fresh })).toThrow();
    expect(() => s.markSessionInterrupted(t.id, session.generation, false)).toThrow();
    expect(() => s.bindSession({ topicId: t.id, threadId: "fresh-native", auth: fresh })).toThrow();
    s.markSessionInterrupted(t.id, session.generation, true);
    expect(() => s.bindSession({ topicId: t.id, threadId: "native-old", auth: fresh })).toThrow();
    expect(s.bindSession({ topicId: t.id, threadId: "fresh-native", auth: fresh }).generation).toBe(2);
  });
});


test("direct Main execution binding survives reopen; a new intentional round retains the uncertain old fact without accepting it",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"direct-start-ledger-"));
  const file=path.join(dir,"operator.sqlite");
  let db=new DatabaseSync(file),f=fixture(db);
  try{
    const {sc,auth}=f.scope();
    const topic=f.s.createTopic({scopeId:sc.id,title:"直接调查",auth});
    const item=f.o.createTopicWorkItem({topicId:topic.id,title:"核查",objective:"调查实际情况",sourceKey:"source",actionKey:"item",auth});
    const start={itemId:item.id,topicId:topic.id,specRevision:item.specRevision,auth,threadId:"main-thread",runId:"body-run",
      sourceKey:"source",actionKey:"direct-begin"};
    const begun=f.s.beginDirectWork(start);
    expect(f.s.readExecutionFacts(item.id,topic.id,auth)).toMatchObject([{executionKey:begun.executionKey,state:"running"}]);
    f.o.close();
    db=new DatabaseSync(file);f=fixture(db);
    expect(f.s.pendingDirectWorkStarts()).toEqual([start]);
    expect(()=>f.s.beginDirectWork({...start,runId:"unrelated-restart"})).toThrow("另一原生回合");
    f.s.finishUncompletedDirectWork(start,"interrupted","未获得原生执行完成证明");
    expect(f.s.pendingDirectWorkStarts()).toHaveLength(0);
    expect(f.s.readExecutionFacts(item.id,topic.id,auth)).toMatchObject([{state:"interrupted"}]);
    expect(()=>f.s.reviewWorkItem({itemId:item.id,topicId:topic.id,expectedSpecRevision:item.specRevision,state:"accepted",evidence:"伪造",auth})).toThrow("未完成");
    const other=f.s.beginDirectWork({...start,runId:"new-attempt",sourceKey:"other",actionKey:"other"});
    expect(other.executionKey).not.toBe(begun.executionKey);
    const facts=f.s.readExecutionFacts(item.id,topic.id,auth);
    expect(facts.find(x=>x.executionKey===begun.executionKey)?.state).toBe("interrupted");
    expect(facts.find(x=>x.executionKey===begun.executionKey)?.superseded).not.toBeTrue();
    expect(facts.find(x=>x.executionKey===other.executionKey)?.state).toBe("running");
    expect(()=>f.s.reviewWorkItem({itemId:item.id,topicId:topic.id,expectedSpecRevision:item.specRevision,state:"accepted",evidence:"伪造",auth})).toThrow("未完成");
  }finally{f.o.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test("Main review wake atomically survives SQLite restart, with no inferred review or historical backfill",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"main-review-outbox-"));
  const file=path.join(dir,"operator.sqlite");
  let f=fixture(new DatabaseSync(file));
  try{
    const {sc,auth}=f.scope(),topic=f.s.createTopic({scopeId:sc.id,title:"Main review",auth});
    const item=f.o.createTopicWorkItem({topicId:topic.id,title:"Direct",objective:"Verify and deliver",sourceKey:"original",actionKey:"create",auth});
    // Model completion intent alone is not evidence. Exact Main native proof is
    // required before the outbox exists.
    const direct=f.s.commitAction({scopeId:auth.scopeId,itemId:item.id,topicId:topic.id,sourceKey:"original",actionKey:"direct",intent:"direct_completion",
      targetRef:item.id,payload:{evidence:"actual result"},expectedSpecRevision:1,auth});
    f.s.prepareDirectWork({actionId:direct.id,itemId:item.id,topicId:topic.id,specRevision:1,auth,threadId:"main",runId:"actual",evidence:"actual"});
    expect(f.s.pendingMainReviewWakes()).toHaveLength(0);
    f.s.finishDirectWork(direct.id,{threadId:"main",runId:"actual",answerIds:["stored-answer"]},auth);
    const wake=f.s.pendingMainReviewWakes()[0]!;
    expect(wake).toMatchObject({itemId:item.id,topicId:topic.id,specRevision:1,originalSourceKey:"original"});
    expect(f.s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("awaiting_review");
    f.o.close();f=fixture(new DatabaseSync(file));
    expect(f.s.pendingMainReviewWakes()).toEqual([wake]);
    expect(f.s.mainReviewWake(wake.actionId,auth)).toEqual(wake);
    expect(f.s.prepareMainReviewWake({itemId:item.id,topicId:topic.id,specRevision:1,auth,originalSourceKey:"another-evidence-event"})).toEqual(wake);
    expect(f.s.isMainReviewDue(wake)).toBeTrue();
    f.s.finishMainReviewRegistration(wake,"durable-bus-id");
    f.o.close();f=fixture(new DatabaseSync(file));
    expect(f.s.pendingMainReviewWakes()).toHaveLength(0);
    expect(f.s.mainReviewWake(wake.actionId,auth)).toEqual(wake);
    expect(f.s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("awaiting_review");
    const changed=f.s.mutateWorkItem({itemId:item.id,topicId:topic.id,expectedSpecRevision:1,objective:"new user requirement",sourceKey:"new",actionKey:"revision",auth});
    expect(changed.specRevision).toBe(2);
    expect(f.s.mainReviewWake(wake.actionId,auth)).toBeUndefined();
    expect(f.s.isMainReviewDue(wake)).toBeFalse();
    const historical=f.o.createTopicWorkItem({topicId:topic.id,title:"Old unrelated",objective:"Legacy completed native result",sourceKey:"old",actionKey:"item",auth});
    f.s.registerExecution({executionKey:"old-native",itemId:historical.id,topicId:topic.id,specRevision:1,attempt:"old",auth,execution:{key:"old-native",status:"running",threadId:"project"}});
    f.s.recordExecution({executionKey:"old-native",itemId:historical.id,topicId:topic.id,specRevision:1,attempt:"old",state:"succeeded",auth,receipt:{native:"old"}});
    expect(f.s.getCurrentWorkItem(historical.id,auth)?.businessState).toBe("awaiting_review");
    expect(f.s.pendingMainReviewWakes()).toHaveLength(0);
  }finally{f.o.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test("review readiness waits for all actual branches; known failure or cancellation does not decide business acceptance",()=>{
  const {o,s,scope}=fixture();
  try{
    const {sc,auth}=scope(),topic=s.createTopic({scopeId:sc.id,title:"Two branches",auth});
    for(const terminal of ["failed","cancelled"] as const){
      const item=o.createTopicWorkItem({topicId:topic.id,title:terminal,objective:"Use any verified equivalent research result",sourceKey:terminal,actionKey:"item",auth});
      const a={itemId:item.id,topicId:topic.id,specRevision:1,auth,executionKey:terminal+":a",attempt:terminal+":a"};
      const b={...a,executionKey:terminal+":b",attempt:terminal+":b"};
      for(const fact of [a,b])s.registerExecution({...fact,execution:{key:fact.executionKey,status:"running"}});
      s.recordExecution({...b,state:"running"});
      s.recordExecution({...a,state:"succeeded",receipt:{result:"actual evidence"}});
      expect(s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("open");
      const prepare=()=>s.prepareMainReviewWake({itemId:item.id,topicId:topic.id,specRevision:1,auth,originalSourceKey:terminal});
      expect(prepare()).toBeUndefined();
      const review={itemId:item.id,topicId:topic.id,expectedSpecRevision:1,state:"accepted" as const,evidence:"Reviewed verified equivalent result",auth};
      expect(()=>s.reviewWorkItem(review)).toThrow("未完成");
      // The legacy native tracker sends objective terminal facts too.
      o.syncExecution({key:b.executionKey,topicSpecRevision:1,topicAttempt:b.attempt,status:terminal});
      const ready=s.getCurrentWorkItem(item.id,auth)!;
      expect(ready.businessState).toBe("awaiting_review");
      expect(o.getWorkItem(item.id)?.status).not.toBe("done");
      const wake=prepare()!;
      expect(wake.executionKeys.sort()).toEqual([a.executionKey,b.executionKey].sort());
      expect(s.isMainReviewDue(wake)).toBeTrue();
      expect(prepare()?.actionId).toBe(wake.actionId);
      expect(s.reviewWorkItem(review).businessState).toBe("accepted");
      expect(prepare()).toBeUndefined();
      expect(s.isMainReviewDue(wake)).toBeFalse();
    }
  }finally{o.close();}
});

test("unknown writers, historical unfinished branches, and durable human holds fence review despite a sibling receipt",()=>{
  const {o,s,scope}=fixture();
  try{
    const {sc,auth:grant}=scope({platform:"desktop",chatType:"local"}),auth={...grant,isOwner:true};
    const topic=s.createTopic({scopeId:sc.id,title:"Unsafe branch",auth});
    const make=(title:string)=>{
      const item=o.createTopicWorkItem({topicId:topic.id,title,objective:"Verify original goal",sourceKey:title,actionKey:"item",auth});
      const add=(suffix:string,specRevision=1)=>{
        const f={itemId:item.id,topicId:topic.id,executionKey:title+":"+suffix,attempt:title+":"+suffix,specRevision,auth};
        s.registerExecution({...f,execution:{key:f.executionKey,status:"running"}});return f;
      };
      const review=()=>s.reviewWorkItem({itemId:item.id,topicId:topic.id,expectedSpecRevision:s.getCurrentWorkItem(item.id,auth)!.specRevision,
        state:"accepted",evidence:"Actual evidence is sufficient",auth});
      const wake=()=>s.prepareMainReviewWake({itemId:item.id,topicId:topic.id,specRevision:s.getCurrentWorkItem(item.id,auth)!.specRevision,auth,originalSourceKey:title});
      return {item,add,review,wake};
    };
    for(const state of ["unknown","interrupted","blocked","failed"] as const){
      const x=make(state),a=x.add("a"),b=x.add("b");
      s.recordExecution({...a,state:"succeeded",receipt:{result:"done"}});
      s.recordExecution({...b,state,receipt:{needsReconciliation:true}});
      expect(x.wake()).toBeUndefined();
      expect(()=>x.review()).toThrow();
      expect(()=>s.reviewWorkItem({itemId:x.item.id,topicId:topic.id,expectedSpecRevision:1,state:"cancelled",auth,evidence:"do not ignore uncertainty"})).toThrow("核对");
    }
    const old=make("Old writer"),a=old.add("old");
    s.recordExecution({...a,state:"running"});
    s.mutateWorkItem({topicId:topic.id,itemId:old.item.id,expectedSpecRevision:1,objective:"New goal",sourceKey:"new",actionKey:"revise",auth});
    const newer=old.add("new",2);
    s.recordExecution({...newer,state:"succeeded",receipt:{result:"current evidence"}});
    expect(old.wake()).toBeUndefined();
    expect(()=>old.review()).toThrow();
    s.recordExecution({...a,state:"cancelled",receipt:{confirmed:true}});
    expect(s.getCurrentWorkItem(old.item.id,auth)?.businessState).toBe("awaiting_review");
    expect(old.review().businessState).toBe("accepted");
    const held=make("Human hold"),h=held.add("known");
    s.recordExecution({...h,state:"succeeded",receipt:{result:"done"}});
    const prior=s.getCurrentWorkItem(held.item.id,auth)!;
    s.requestOwnerReview({itemId:held.item.id,topicId:topic.id,expectedRevision:prior.revision,expectedSpecRevision:1,auth,prompt:"Human judgement required",sourceKey:"held",actionKey:"request"});
    expect(s.readOwnerReview(held.item.id,topic.id,auth)).toBeDefined();
    // The old obligation is still genuine even if the evidence fingerprint changes.
    const extra=held.add("extra");
    s.recordExecution({...extra,state:"failed",receipt:{reason:"ordinary known failure"}});
    expect(s.readOwnerReview(held.item.id,topic.id,auth)).toBeUndefined();
    expect(s.hasPendingOwnerReview(held.item.id,topic.id,auth)).toBeTrue();
    expect(held.wake()).toBeUndefined();
    expect(()=>held.review()).toThrow("待原用户确认");
  }finally{o.close();}
});

test("direct completion proof survives a premature model verdict while a parallel branch is still executing",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mixed-direct-review-"));
  const file=path.join(dir,"operator.sqlite");
  let f=fixture(new DatabaseSync(file));
  try{
    const {sc,auth}=f.scope(),topic=f.s.createTopic({scopeId:sc.id,title:"Mixed",auth});
    const item=f.o.createTopicWorkItem({topicId:topic.id,title:"Direct and worker",objective:"Independent work on the original goal",sourceKey:"original",actionKey:"item",auth});
    const start={itemId:item.id,topicId:topic.id,specRevision:1,auth,threadId:"native-main",runId:"native-direct",
      sourceKey:"original",actionKey:"direct-begin"};
    const started=f.s.beginDirectWork(start);
    const worker={itemId:item.id,topicId:topic.id,specRevision:1,auth,executionKey:"subtask:worker:native-worker:1",attempt:"native-worker"};
    f.s.registerExecution({...worker,execution:{key:worker.executionKey,status:"running",subtaskId:"worker"}});
    f.s.recordExecution({...worker,state:"running"});
    const action=f.s.commitAction({scopeId:auth.scopeId,itemId:item.id,topicId:topic.id,sourceKey:"original",actionKey:"direct-completion",intent:"direct_completion",
      targetRef:item.id,payload:{evidence:"actual independently completed work"},expectedSpecRevision:1,auth});
    f.s.prepareDirectWork({actionId:action.id,itemId:item.id,topicId:topic.id,specRevision:1,auth,threadId:start.threadId,runId:start.runId,
      evidence:"actual independently completed work",review:{sourceKey:"original",actionKey:"premature-review",evidence:"Premature review must not erase fact"}});
    const proof={threadId:start.threadId,runId:start.runId,answerIds:["real-final-answer"]};
    expect(f.s.finishDirectWork(action.id,proof,auth).businessState).toBe("open");
    expect(f.s.readExecutionFacts(item.id,topic.id,auth).find(x=>x.executionKey===started.executionKey)).toMatchObject({state:"succeeded",receipt:proof});
    expect(f.s.pendingDirectWork()).toHaveLength(0);
    expect(f.s.pendingMainReviewWakes()).toHaveLength(0);
    expect(f.s.findActionForSource(auth.scopeId,"original","direct-completion",auth)).toMatchObject({status:"committed",receipt:{...proof,reviewNotCommitted:true}});
    f.o.close();f=fixture(new DatabaseSync(file));
    expect(f.s.finishDirectWork(action.id,proof,auth).businessState).toBe("open");
    expect(f.s.readExecutionFacts(item.id,topic.id,auth).filter(x=>x.state==="succeeded")).toHaveLength(1);
    f.s.recordExecution({...worker,state:"failed",receipt:{reason:"definite alternate worker failure"}});
    expect(f.s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("awaiting_review");
    expect(f.s.pendingMainReviewWakes()).toHaveLength(0);
    expect(f.s.reviewWorkItem({itemId:item.id,topicId:topic.id,expectedSpecRevision:1,state:"accepted",auth,
      evidence:"New Main decision after reading every actual terminal result"}).businessState).toBe("accepted");
  }finally{f.o.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test("explicit mixed direct human hold persists before all results, confirmation token only after actual sibling terminal",()=>{
  const {o,s,scope}=fixture();
  try{
    const {sc,auth:grant}=scope({platform:"desktop",chatType:"local"}),auth={...grant,isOwner:true};
    const topic=s.createTopic({scopeId:sc.id,title:"Owner mixed",auth});
    const item=o.createTopicWorkItem({topicId:topic.id,title:"Owner mixed",objective:"Human judgment after independent evidence",sourceKey:"mixed-owner",actionKey:"item",auth});
    const start={itemId:item.id,topicId:topic.id,specRevision:1,auth,threadId:"native-main",runId:"native-direct",
      sourceKey:"mixed-owner",actionKey:"direct-begin"};
    const direct=s.beginDirectWork(start);
    const worker={itemId:item.id,topicId:topic.id,specRevision:1,auth,executionKey:"subtask:mixed-worker:run:1",attempt:"run"};
    s.registerExecution({...worker,execution:{key:worker.executionKey,status:"running",subtaskId:"mixed-worker"}});
    s.recordExecution({...worker,state:"running"});
    const action=s.commitAction({scopeId:auth.scopeId,itemId:item.id,topicId:topic.id,sourceKey:"mixed-owner",actionKey:"direct-completion",intent:"direct_completion",
      targetRef:item.id,payload:{evidence:"actual work"},expectedSpecRevision:1,auth});
    s.prepareDirectWork({actionId:action.id,itemId:item.id,topicId:topic.id,specRevision:1,auth,threadId:start.threadId,runId:start.runId,evidence:"actual"});
    const before=s.getCurrentWorkItem(item.id,auth)!;
    expect(()=>s.requestOwnerReview({itemId:item.id,topicId:topic.id,expectedRevision:before.revision,expectedSpecRevision:1,auth,
      prompt:"Owner must review",sourceKey:"bad",actionKey:"request",deferred:{executionKey:worker.executionKey,actionId:action.id}})).toThrow("原生完成证据");
    expect(s.requestOwnerReview({itemId:item.id,topicId:topic.id,expectedRevision:before.revision,expectedSpecRevision:1,auth,
      prompt:"Owner must review",sourceKey:"mixed-owner",actionKey:"request",deferred:{executionKey:direct.executionKey,actionId:action.id}}).state).toBe("awaiting_native_final");
    expect(s.hasPendingOwnerReview(item.id,topic.id,auth)).toBeTrue();
    expect(s.readOwnerReview(item.id,topic.id,auth)).toBeUndefined();
    expect(s.finishDirectWork(action.id,{threadId:start.threadId,runId:start.runId,answerIds:["actual-final"]},auth).businessState).toBe("open");
    expect(s.readOwnerReview(item.id,topic.id,auth)).toBeUndefined();
    s.recordExecution({...worker,state:"cancelled",receipt:{confirmed:true}});
    const ready=s.getCurrentWorkItem(item.id,auth)!;
    expect(ready.businessState).toBe("awaiting_review");
    expect(s.pendingMainReviewWakes()).toHaveLength(0);
    const hold=s.readOwnerReview(item.id,topic.id,auth)!;
    expect(hold.prompt).toBe("Owner must review");
    expect(()=>s.reviewWorkItem({itemId:item.id,topicId:topic.id,expectedSpecRevision:1,state:"accepted",evidence:"not delegated",auth})).toThrow("待原用户确认");
    expect(s.confirmOwnerReview({itemId:item.id,topicId:topic.id,expectedSpecRevision:1,expectedRevision:ready.revision,token:hold.token,auth,
      sourceKey:"desktop:real-user",actionKey:"review"}).businessState).toBe("accepted");
  }finally{o.close();}
});
