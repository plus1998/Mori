import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { buildFtsIndexedText, buildFtsMatchQuery } from "../src/main/operator-fts-tokenizer";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";
import type { IMChannelCapabilities } from "../src/shared/im-channel";
import { DEFAULT_OPERATOR_POLICY_BUNDLE, OWNER_PRINCIPAL_ID } from "../src/shared/im-operator";
import { validateOperatorPolicyBundle } from "../src/shared/im-operator-policy-validator";

function createTestCodec(available = true): OperatorSecretCodec {
  return {
    isAvailable: () => available,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => {
      if (!ciphertext.startsWith("enc:")) throw new Error("Invalid ciphertext");
      return Buffer.from(ciphertext.slice(4), "base64").toString("utf8");
    },
  };
}

const FEISHU_CAPABILITIES: IMChannelCapabilities = {
  reactions: true,
  typingIndicator: false,
  threads: true,
  interactiveCards: true,
  cardUpdateInPlace: true,
  groupChat: true,
  mentions: true,
  directMessageByUser: true,
  userDirectory: true,
  sharedChatMembers: true,
  richAttachments: true,
};

describe("operator-fts-tokenizer", () => {
  test("indexes and queries 2-char Chinese words, 3-char phrases, and English tokens", () => {
    const indexed = buildFtsIndexedText("支付中台接口文档里的订单超时配置30s payment_id");
    expect(indexed).toContain("支付");
    expect(indexed).toContain("中台");
    expect(indexed).toContain("超时");
    expect(indexed).toContain("30s");
    expect(indexed).toContain("payment_id");

    // Special characters must be safely quoted without FTS5 syntax errors.
    const match = buildFtsMatchQuery('支付 "foo-bar":OR 超时', "and");
    expect(match).toContain('"支付"');
    expect(match).toContain('"超时"');
  });
});

describe("validateOperatorPolicyBundle", () => {
  test("accepts default bundle without triageModel when requireTriageModel is false, rejects when true", () => {
    const draftCheck = validateOperatorPolicyBundle(DEFAULT_OPERATOR_POLICY_BUNDLE);
    expect(draftCheck.ok).toBe(true);

    const enableCheck = validateOperatorPolicyBundle(DEFAULT_OPERATOR_POLICY_BUNDLE, {
      requireTriageModel: true,
    });
    expect(enableCheck.ok).toBe(false);
    expect(enableCheck.issues.some((i) => i.field === "triageModel")).toBe(true);
  });

  test("rejects missing required prompt placeholders, unknown enum keys, and invalid thresholds", () => {
    const broken = structuredClone(DEFAULT_OPERATOR_POLICY_BUNDLE);
    broken.llmPrompt.systemTemplate = "没有占位符的系统提示词";
    broken.llmPrompt.userTemplate = "没有状态占位符";
    broken.thresholds.fastDispatchMinConfidence = 0.7;
    broken.thresholds.projectRouteMinConfidence = 0.85;
    broken.flowControl.debounceMaxWaitMs = 500;
    broken.flowControl.debounceWindowMs = 1000;
    (broken.systemOneQuestions.workScope.criteria as Record<string, string>).hacked_enum = "illegal";

    const result = validateOperatorPolicyBundle(broken);
    expect(result.ok).toBe(false);
    const fields = result.issues.map((i) => i.field);
    expect(fields).toContain("llmPrompt.systemTemplate");
    expect(fields).toContain("llmPrompt.userTemplate");
    expect(fields).toContain("systemOneQuestions.workScope.criteria");
    expect(fields).toContain("thresholds.fastDispatchMinConfidence");
    expect(fields).toContain("flowControl.debounceMaxWaitMs");
  });
});

describe("OperatorStore", () => {
  test("bootstraps owner principal and published default policy", () => {
    const db = new DatabaseSync(":memory:");
    const store = new OperatorStore(db, createTestCodec());

    const owner = store.getPrincipal(OWNER_PRINCIPAL_ID);
    expect(owner?.role).toBe("owner");

    const published = store.getPublishedPolicy();
    expect(published.revision).toBe(1);
    expect(published.status).toBe("published");
    expect(published.bundle.thresholds.directAnswerMinConfidence).toBe(0.85);
  });

  test("encrypts channel secrets write-only and preserves existing ciphertext on config-only updates", () => {
    const db = new DatabaseSync(":memory:");
    const store = new OperatorStore(db, createTestCodec());

    const saved = store.saveChannel({
      id: "feishu:default",
      platform: "feishu",
      displayName: "飞书企业应用",
      enabled: false,
      config: { appId: "cli_test_123" },
      secrets: { appSecret: "super-secret-value" },
      capabilities: FEISHU_CAPABILITIES,
    });
    expect(saved.hasSecret).toBe(true);

    // Raw database column must not contain plaintext secret.
    const rawRow = db
      .prepare("SELECT secret_ciphertext FROM im_channels WHERE id = ?")
      .get("feishu:default") as { secret_ciphertext: string };
    expect(rawRow.secret_ciphertext).not.toContain("super-secret-value");
    expect(store.getChannelSecrets("feishu:default")).toEqual({ appSecret: "super-secret-value" });

    // Omitting secrets preserves the existing encrypted secret.
    store.saveChannel({
      id: "feishu:default",
      platform: "feishu",
      displayName: "飞书企业应用-已改名",
      enabled: true,
      config: { appId: "cli_test_123", groupRequireMention: true },
      capabilities: FEISHU_CAPABILITIES,
    });
    expect(store.getChannelSecrets("feishu:default")).toEqual({ appSecret: "super-secret-value" });

    // Unavailable secretCodec must fail explicitly, never store plaintext.
    const unsafeStore = new OperatorStore(new DatabaseSync(":memory:"), createTestCodec(false));
    expect(() =>
      unsafeStore.saveChannel({
        id: "feishu:default",
        platform: "feishu",
        displayName: "飞书",
        enabled: false,
        config: { appId: "cli_1" },
        secrets: { appSecret: "plain" },
        capabilities: FEISHU_CAPABILITIES,
      }),
    ).toThrow("系统安全存储不可用");
  });

  test("binds multiple channels to owner and syncs external group members with role/name tracking", () => {
    const db = new DatabaseSync(":memory:");
    const store = new OperatorStore(db, createTestCodec());

    store.upsertSyncedMembers("feishu:default", "feishu", [
      {
        platformUserId: "ou_owner_feishu",
        tenantKey: "tenant_self",
        isExternalTenant: false,
        rawName: "刘老板",
        sourceChatIds: ["oc_ext_1"],
      },
      {
        platformUserId: "ou_ext_alice",
        tenantKey: "tenant_partner",
        isExternalTenant: true,
        rawName: "孙敏",
        sourceChatIds: ["oc_ext_1"],
      },
      {
        platformUserId: "ou_missing_name",
        tenantKey: "tenant_self",
        isExternalTenant: false,
        rawName: "",
        sourceChatIds: [],
        nameMissingReason: "missing_user_base_scope",
      },
    ]);

    // External member defaults to guest; internal member defaults to colleague.
    const ext = store.findPrincipalByIdentity("feishu:default", "ou_ext_alice");
    expect(ext?.role).toBe("guest");
    expect(ext?.displayName).toBe("孙敏");

    // Owner updates alias and promotes role; subsequent sync must preserve owner's custom alias.
    store.updatePrincipal({
      id: ext!.id,
      role: "trusted",
      displayName: "孙敏（合作方前端）",
      allowedProjects: ["/workspace/pay-center"],
    });
    store.upsertSyncedMembers("feishu:default", "feishu", [
      {
        platformUserId: "ou_ext_alice",
        tenantKey: "tenant_partner",
        isExternalTenant: true,
        rawName: "孙敏",
        sourceChatIds: ["oc_ext_2"],
      },
    ]);
    const refreshedExt = store.getPrincipal(ext!.id)!;
    expect(refreshedExt.displayName).toBe("孙敏（合作方前端）");
    expect(refreshedExt.identities[0]?.sourceChatIds).toEqual(["oc_ext_1", "oc_ext_2"]);

    // Bind both Feishu and WeChat accounts to single Owner principal.
    store.bindIdentityToOwner("feishu:default", "feishu", "ou_owner_feishu", { rawName: "刘老板" });
    store.bindIdentityToOwner("wechat:default", "wechat", "wx_owner_1", { rawName: "微信主人" });
    const owner = store.getPrincipal(OWNER_PRINCIPAL_ID)!;
    expect(owner.identities.map((i) => `${i.platform}:${i.platformUserId}`).sort()).toEqual([
      "feishu:ou_owner_feishu",
      "wechat:wx_owner_1",
    ]);

    // Missing name reason is surfaced explicitly.
    const missing = store.findPrincipalByIdentity("feishu:default", "ou_missing_name");
    expect(missing?.identities[0]?.nameMissingReason).toBe("missing_user_base_scope");

    // Unbind one identity from multi-identity Owner back into a standalone member
    const ownerAfterFirstUnbind = store.unbindIdentityFromOwner("feishu:default", "ou_owner_feishu");
    expect(ownerAfterFirstUnbind.identities.map((i) => i.platformUserId)).toEqual(["wx_owner_1"]);
    const restoredFeishu = store.findPrincipalByIdentity("feishu:default", "ou_owner_feishu");
    expect(restoredFeishu).toBeDefined();
    expect(restoredFeishu?.id).not.toBe(OWNER_PRINCIPAL_ID);
    expect(restoredFeishu?.role).toBe("colleague");
    expect(restoredFeishu?.displayName).toBe("刘老板");

    // Unbind an external-tenant member bound to Owner -> defaults to guest, or respects explicit targetRole
    store.bindIdentityToOwner("feishu:default", "feishu", "ou_ext_alice", { rawName: "孙敏" });
    store.unbindIdentityFromOwner("feishu:default", "ou_ext_alice");
    const restoredExt = store.findPrincipalByIdentity("feishu:default", "ou_ext_alice");
    expect(restoredExt?.role).toBe("guest");
    expect(restoredExt?.identities[0]?.sourceChatIds).toEqual(["oc_ext_1", "oc_ext_2"]);

    // Explicit targetRole override when demoting owner identity
    store.unbindIdentityFromOwner("wechat:default", "wx_owner_1", "trusted");
    const restoredWechat = store.findPrincipalByIdentity("wechat:default", "wx_owner_1");
    expect(restoredWechat?.role).toBe("trusted");
    expect(store.getPrincipal(OWNER_PRINCIPAL_ID)?.identities).toEqual([]);

    // Attempting to unbind a non-owner identity fails loudly
    expect(() => store.unbindIdentityFromOwner("feishu:default", "ou_ext_alice")).toThrow(/未绑定为主人/);
  });

  test("searches project profiles with 2-char Chinese FTS5 terms and updates index on edit", () => {
    const db = new DatabaseSync(":memory:");
    const store = new OperatorStore(db, createTestCodec());

    store.saveProjectProfile({
      projectPath: "/Users/dev/pay-center",
      displayName: "支付中台",
      aliases: ["收银台", "支付服务"],
      description: "负责订单支付回调与超时关闭逻辑",
      techStack: "Go + MySQL",
    });
    store.saveProjectProfile({
      projectPath: "/Users/dev/mori-desktop",
      displayName: "Mori 桌面端",
      aliases: ["eco-coding"],
      description: "Electron + Bun AI 编程助手客户端",
      techStack: "TypeScript + Electron",
    });

    const hit2Char = store.searchProjectProfiles("支付");
    expect(hit2Char.map((p) => p.projectPath)).toEqual(["/Users/dev/pay-center"]);

    const hitTimeout = store.searchProjectProfiles("超时");
    expect(hitTimeout.map((p) => p.projectPath)).toEqual(["/Users/dev/pay-center"]);

    const hitEnglish = store.searchProjectProfiles("eco-coding");
    expect(hitEnglish.map((p) => p.projectPath)).toEqual(["/Users/dev/mori-desktop"]);
  });

  test("manages policy draft, publish, revision history, and rollback", () => {
    const db = new DatabaseSync(":memory:");
    const store = new OperatorStore(db, createTestCodec());

    const v2Bundle = structuredClone(DEFAULT_OPERATOR_POLICY_BUNDLE);
    v2Bundle.llmPrompt.extraRules = "提到收银台一律路由到支付中台";
    v2Bundle.thresholds.directAnswerMinConfidence = 0.9;
    v2Bundle.dispatchDefaults = {
      coreKind: "codex", accountId: "A", bashReviewMode: "auto",
      additionalCandidates: [{ coreKind: "acp", antigravityAccountId: "B", modelId: "gemini" }],
    };

    const draft = store.savePolicyDraft(v2Bundle, "测试草稿");
    expect(draft.status).toBe("draft");
    expect(store.getPublishedPolicy().revision).toBe(1);

    const publishedV2 = store.publishPolicy(undefined, "发布新规则");
    expect(publishedV2.status).toBe("published");
    expect(publishedV2.bundle.dispatchDefaults).toEqual(v2Bundle.dispatchDefaults);
    expect(publishedV2.bundle.llmPrompt.extraRules).toBe("提到收银台一律路由到支付中台");
    expect(store.getDraftPolicy()).toBeUndefined();

    const rolledBack = store.rollbackPolicy(1);
    expect(rolledBack.status).toBe("published");
    expect(rolledBack.revision).toBeGreaterThan(publishedV2.revision);
    expect(rolledBack.bundle.thresholds.directAnswerMinConfidence).toBe(0.85);
    expect(rolledBack.bundle.dispatchDefaults?.additionalCandidates).toBeUndefined();
    expect(store.rollbackPolicy(publishedV2.revision).bundle.dispatchDefaults).toEqual(v2Bundle.dispatchDefaults);
  });

  test("deduplicates inbound events, tracks dispatch jobs, and coalesces pending outbox card patches", () => {
    const db = new DatabaseSync(":memory:");
    const store = new OperatorStore(db, createTestCodec());

    const inbound = {
      channelId: "feishu:default",
      platform: "feishu" as const,
      platformEventId: "evt_001",
      platformMessageId: "om_001",
      address: {
        channelId: "feishu:default",
        platform: "feishu" as const,
        chatType: "group" as const,
        chatId: "oc_1",
        threadKey: "om_001",
      },
      senderPlatformId: "ou_1",
      mentionedBot: true,
      text: "帮我看下登录报错",
      attachments: [],
      occurredAt: "2026-12-09T08:00:00.000Z",
      rawMeta: {},
    };
    const first = store.recordInboundEvent(inbound, "accepted");
    const duplicate = store.recordInboundEvent(inbound, "accepted");
    expect(first.inserted).toBe(true);
    expect(duplicate.inserted).toBe(false);
    expect(duplicate.record.id).toBe(first.record.id);

    // Outbox latest-wins coalescing for same card message patch.
    const out1 = store.enqueueOutbox({
      channelId: "feishu:default",
      opType: "patch_card",
      coalesceKey: "card_patch:om_card_1",
      payload: { progress: "10%" },
    });
    const out2 = store.enqueueOutbox({
      channelId: "feishu:default",
      opType: "patch_card",
      coalesceKey: "card_patch:om_card_1",
      payload: { progress: "80%" },
    });
    expect(out2.id).toBe(out1.id);
    expect(out2.payload).toEqual({ progress: "80%" });
    expect(store.listDueOutbox(10)).toHaveLength(1);

    // DispatchJob tracks multiple dispatches cleanly by dispatch ID and thread ID.
    const now = new Date().toISOString();
    store.saveDispatchJob({
      id: "dsp_1",
      principalId: OWNER_PRINCIPAL_ID,
      approvedByPrincipalId: OWNER_PRINCIPAL_ID,
      originChannelId: "feishu:default",
      originAddress: inbound.address,
      projectPath: "/Users/dev/pay-center",
      threadId: "thr_abc",
      targetTurnId: "msg_1",
      mode: "execute",
      autoDeliverReply: true,
      promptBrief: "修复登录 500",
      status: "running",
      createdAt: now,
      updatedAt: now,
    });
    expect(store.listDispatchJobsByThread("thr_abc", true)).toHaveLength(1);
  });
});
