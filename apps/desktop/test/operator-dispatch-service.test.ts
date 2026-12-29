import { selectDispatch } from "../src/main/operator-dispatch-selection";
import { describe, expect, test } from "bun:test";
import type {
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  OutboundCardSpec,
  ReactionEmoji,
} from "../src/shared/im-channel";
import {
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
  type OperatorPolicyBundle,
} from "../src/shared/im-operator";
import { FEISHU_CAPABILITIES } from "../src/main/feishu-im-adapter";
import { IMChannelRegistry } from "../src/main/im-channel-registry";
import {
  OperatorDispatchService,
  resolveProjectDispatchDefaults,
  type DispatchStartThreadRequest,
  type DispatchThreadSnapshot,
} from "../src/main/operator-dispatch-service";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";

function createTestSecretCodec(): OperatorSecretCodec {
  return {
    isAvailable: () => true,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => Buffer.from(ciphertext.slice(4), "base64").toString("utf8"),
  };
}

class RecordingFeishuAdapter implements IMChannelAdapter {
  readonly id = "feishu:default";
  readonly platform = "feishu" as const;
  readonly capabilities = FEISHU_CAPABILITIES;
  reactions: Array<{ messageId: string; emoji: ReactionEmoji }> = [];
  sentCards: Array<{ address: ChannelAddress; card: OutboundCardSpec; messageId: string }> = [];
  patchedCards: Array<{ cardMessageId: string; card: OutboundCardSpec }> = [];
  sentTexts: Array<{ address: ChannelAddress; text: string }> = [];

  getStatus(): ChannelRuntimeStatus {
    return { channelId: this.id, platform: "feishu", state: "connected" };
  }
  async start(_handlers: IMChannelHandlers): Promise<void> {}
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
}

const SAMPLE_ADDRESS: ChannelAddress = {
  channelId: "feishu:default",
  platform: "feishu",
  chatType: "group",
  chatId: "oc_test_1",
  threadKey: "om_root_1",
  replyToMessageId: "om_root_1",
};

describe("OperatorDispatchService", () => {
  test("isolates execute tasks in Git Worktree and marks actual execution ended as awaiting business review", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const registry = new IMChannelRegistry({
      onMessage: async () => {},
      onCardAction: async () => ({}),
      onStatusChanged: () => {},
    });
    const adapter = new RecordingFeishuAdapter();
    registry.register(adapter);

    const startRequests: DispatchStartThreadRequest[] = [];
    const threads = new Map<string, DispatchThreadSnapshot>();

    const dispatcher = new OperatorDispatchService({
      store,
      registry,
      getPolicy: () => DEFAULT_OPERATOR_POLICY_BUNDLE,
      getProjectProfile: (p) => store.getProjectProfile(p),
      startProjectThread: async (req) => {
        startRequests.push(req);
        const threadId = "thr_work_1";
        threads.set(threadId, {
          id: threadId,
          workspacePath: req.workspacePath,
          title: "修复支付超时",
          status: "running",
          message: "",
          worktreePath: "/tmp/worktrees/thr_work_1",
        });
        return {
          threadId,
          title: "修复支付超时",
          status: "running",
          worktreePath: "/tmp/worktrees/thr_work_1",
        };
      },
      sendToProjectThread: async () => ({ messageId: "msg_1" }),
      getThreadSnapshot: (id) => threads.get(id),
    });

    try {
      store.saveProjectProfile({
        projectPath: "/work/pay",
        displayName: "支付中心",
        useWorktreeForIm: true,
        enabledForOperator: true,
      });

      const owner = store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      const job = await dispatcher.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: owner.id,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/pay",
        mode: "execute",
        promptBrief: "修复支付回调超时重试",
      });

      expect(startRequests.length).toBe(1);
      expect(startRequests[0]?.developmentMode).toBe("isolated");
      expect(startRequests[0]?.bashReviewMode).toBe("allow_all");
      expect(job.status).toBe("running");
      expect(job.worktreePath).toBe("/tmp/worktrees/thr_work_1");
      expect(adapter.reactions).toEqual([{ messageId: "om_root_1", emoji: "eyes" }]);
      expect(adapter.sentCards.length).toBe(1);
      expect(adapter.sentCards[0]?.card.tone).toBe("blue");

      // Thread completes -> patches status card in place to green & adds done reaction
      threads.set("thr_work_1", {
        ...threads.get("thr_work_1")!,
        status: "completed",
        latestAssistantText: "已修复支付回调超时，并补充 3 个单元测试全部通过。",
      });
      await dispatcher.onThreadChanged("thr_work_1");

      const finished = store.getDispatchJob(job.id);
      expect(finished?.status).toBe("awaiting_reply_review");
      expect(finished?.resultSummary).toContain("已修复支付回调超时");
      expect(adapter.patchedCards.length).toBe(1);
      expect(adapter.patchedCards[0]?.card.tone).toBe("orange");
      expect(adapter.patchedCards[0]?.card.markdownBody).not.toContain("已修复支付回调超时");
      expect(adapter.reactions.map((r) => r.emoji)).toEqual(["eyes"]);
    } finally {
      store.close();
    }
  });

  test("surfaces worktree/startup blocked state honestly and enforces maxRunningAgents concurrency queue", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const registry = new IMChannelRegistry({
      onMessage: async () => {},
      onCardAction: async () => ({}),
      onStatusChanged: () => {},
    });
    const adapter = new RecordingFeishuAdapter();
    registry.register(adapter);

    const policy: OperatorPolicyBundle = {
      ...DEFAULT_OPERATOR_POLICY_BUNDLE,
      flowControl: {
        ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
        maxRunningAgents: 1,
      },
    };
    const threads = new Map<string, DispatchThreadSnapshot>();
    let seq = 0;

    const dispatcher = new OperatorDispatchService({
      store,
      registry,
      getPolicy: () => policy,
      getProjectProfile: (p) => store.getProjectProfile(p),
      startProjectThread: async (req) => {
        seq += 1;
        const threadId = `thr_${seq}`;
        // First thread runs; second thread simulates blocked worktree creation
        const status = seq === 2 ? "blocked" : "running";
        const message = seq === 2 ? "隔离工作树创建失败：目录不是 Git 仓库" : "";
        threads.set(threadId, {
          id: threadId,
          workspacePath: req.workspacePath,
          title: `任务 ${seq}`,
          status,
          message,
        });
        return { threadId, title: `任务 ${seq}`, status, message };
      },
      sendToProjectThread: async () => ({}),
      getThreadSnapshot: (id) => threads.get(id),
    });

    try {
      const owner = store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      store.saveProjectProfile({ projectPath: "/work/a", displayName: "A", enabledForOperator: true });
      store.saveProjectProfile({ projectPath: "/work/b", displayName: "B", enabledForOperator: true });
      const job1 = await dispatcher.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: owner.id,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/a",
        mode: "readonly",
        promptBrief: "任务 1",
      });
      const job2 = await dispatcher.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: owner.id,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/b",
        mode: "execute",
        promptBrief: "任务 2",
      });

      expect(job1.status).toBe("running");
      expect(job2.status).toBe("queued"); // capped by maxRunningAgents = 1
      const removedProjectRequest = {
        principal: owner,
        approvedByPrincipalId: owner.id,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/c",
        mode: "readonly" as const,
        promptBrief: "任务 3",
      };
      await expect(dispatcher.enqueueAndMaybeStart(removedProjectRequest)).rejects.toThrow(/未接入接线员/);
      store.saveProjectProfile({ projectPath: "/work/c", displayName: "C", enabledForOperator: true });
      const job3 = await dispatcher.enqueueAndMaybeStart(removedProjectRequest);
      expect(job3.status).toBe("queued");
      store.saveProjectProfile({ projectPath: "/work/c", displayName: "C", enabledForOperator: false });

      // Fail job1 -> notifies red card AND drains queue to start job2 (which hits blocked worktree)
      threads.set("thr_1", {
        ...threads.get("thr_1")!,
        status: "failed",
        message: "模型连接超时",
      });
      await dispatcher.onThreadChanged("thr_1");

      expect(store.getDispatchJob(job1.id)?.status).toBe("failed");
      const job2After = store.getDispatchJob(job2.id);
      expect(job2After?.status).toBe("failed");
      expect(job2After?.progressText).toContain("目录不是 Git 仓库");
      expect(store.getDispatchJob(job3.id)?.progressText).toContain("未接入接线员");
      expect(seq).toBe(2);
      expect(adapter.sentCards.some((c) => c.card.title.includes("排队中"))).toBe(true);
      expect(
        adapter.sentCards.some((c) => c.card.tone === "red") ||
          adapter.patchedCards.some((c) => c.card.tone === "red"),
      ).toBe(true);
    } finally {
      store.close();
    }
  });

  test("enforces principal project authorization and holds external delivery for owner review when autoDeliverReply is false", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const registry = new IMChannelRegistry({
      onMessage: async () => {},
      onCardAction: async () => ({}),
      onStatusChanged: () => {},
    });
    const adapter = new RecordingFeishuAdapter();
    registry.register(adapter);

    const ownerAlerts: Array<{ title: string; body: string; jobId: string }> = [];
    const threads = new Map<string, DispatchThreadSnapshot>();

    const dispatcher = new OperatorDispatchService({
      store,
      registry,
      getPolicy: () => DEFAULT_OPERATOR_POLICY_BUNDLE,
      getProjectProfile: (p) => store.getProjectProfile(p),
      startProjectThread: async (req) => {
        const threadId = "thr_ext_1";
        threads.set(threadId, {
          id: threadId,
          workspacePath: req.workspacePath,
          title: "外部排查",
          status: "running",
          message: "",
        });
        return { threadId, title: "外部排查", status: "running" };
      },
      sendToProjectThread: async () => ({}),
      getThreadSnapshot: (id) => threads.get(id),
      notifyOwner: async (payload) => {
        ownerAlerts.push({ title: payload.title, body: payload.body, jobId: payload.jobId });
      },
    });

    try {
      store.saveProjectProfile({ projectPath: "/work/public", displayName: "Public", enabledForOperator: true });
      const [colleague] = store.upsertSyncedMembers("feishu:default", "feishu", [
        {
          platformUserId: "ou_ext_1",
          isExternalTenant: true,
          rawName: "外部同事",
          sourceChatIds: ["oc_test_1"],
        },
      ]);
      const updated = store.updatePrincipal({
        id: colleague!.id,
        role: "colleague",
        allowedProjects: ["/work/public"],
      });

      // Unauthorized project MUST throw
      await expect(
        dispatcher.enqueueAndMaybeStart({
          principal: updated,
          approvedByPrincipalId: OWNER_PRINCIPAL_ID,
          originChannelId: "feishu:default",
          originAddress: SAMPLE_ADDRESS,
          projectPath: "/work/secret",
          mode: "readonly",
          promptBrief: "看私密项目",
        }),
      ).rejects.toThrow(/无权调度项目/);

      // Authorized project with defaultRequireReplyReviewForGroup=true -> awaits owner review on completion
      const job = await dispatcher.enqueueAndMaybeStart({
        principal: updated,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/public",
        mode: "readonly",
        promptBrief: "排查公开接口错误",
      });

      threads.set("thr_ext_1", {
        ...threads.get("thr_ext_1")!,
        status: "completed",
        latestAssistantText: "排查结论：参数 timestamp 单位应为毫秒。",
      });
      await dispatcher.onThreadChanged("thr_ext_1");

      const after = store.getDispatchJob(job.id);
      expect(after?.status).toBe("awaiting_reply_review");
      expect(after?.resultSummary).toContain("毫秒");
      expect(ownerAlerts.length).toBe(1);
      expect(ownerAlerts[0]?.body).toContain("毫秒");
      // External group card should NOT leak the unreviewed draft yet
      const lastPatch = adapter.patchedCards.at(-1);
      expect(lastPatch?.card.tone).toBe("orange");
      expect(lastPatch?.card.markdownBody).not.toContain("毫秒");
    } finally {
      store.close();
    }
  });

  test("IM uses the next eligible cross-Harness candidate only for a new thread", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const registry = new IMChannelRegistry({
      onMessage: async () => {}, onCardAction: async () => ({}), onStatusChanged: () => {},
    });
    registry.register(new RecordingFeishuAdapter());
    const requests: DispatchStartThreadRequest[] = [];
    const projectPath = "/work/dispatch";
    let selections = 0;
    const dispatcher = new OperatorDispatchService({
      store, registry, getPolicy: () => DEFAULT_OPERATOR_POLICY_BUNDLE,
      getProjectProfile: path => store.getProjectProfile(path),
      selectDispatch: path => {
        selections++;
        return selectDispatch({
          coreKind: "codex", accountId: "a", bashReviewMode: "always",
          additionalCandidates: [{ coreKind: "acp", antigravityAccountId: "b", modelId: "gemini" }],
        }, path, store.getProjectProfile(path), async candidate => ({
          candidate, quota: candidate.accountId ? { blocked: "周剩余额度低于 5%" } : { weekly: 50 },
        }));
      },
      startProjectThread: async req => {
        requests.push(req);
        return { threadId: "new", title: "new", status: "running" };
      },
      sendToProjectThread: async () => ({}),
      getThreadSnapshot: id => ({ id, workspacePath: projectPath, status: "running", title: "old", message: "" }),
    });
    try {
      store.saveProjectProfile({ projectPath, displayName: "Dispatch", enabledForOperator: true });
      const job = { principal: store.getPrincipal(OWNER_PRINCIPAL_ID)!, approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: "feishu:default", originAddress: SAMPLE_ADDRESS, projectPath, mode: "execute" as const, promptBrief: "检查" };
      await dispatcher.enqueueAndMaybeStart(job);
      expect(requests[0]).toMatchObject({ coreKind: "acp", antigravityAccountId: "b", modelId: "gemini", bashReviewMode: "always" });
      expect(requests[0]?.accountId).toBeUndefined();
      const reused = await dispatcher.enqueueAndMaybeStart({ ...job, targetThreadId: "old" });
      expect(reused.status).toBe("running");
      expect(selections).toBe(1);
    } finally { store.close(); }
  });

  test("resolves Harness + Provider + Model + ACP/Codex Account + allow_all (完全访问) across policy global defaults and project overrides", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const registry = new IMChannelRegistry({
      onMessage: async () => {},
      onCardAction: async () => ({}),
      onStatusChanged: () => {},
    });
    registry.register(new RecordingFeishuAdapter());

    const capturedRequests: DispatchStartThreadRequest[] = [];
    const policyWithAcpDefault = {
      ...DEFAULT_OPERATOR_POLICY_BUNDLE,
      dispatchDefaults: {
        coreKind: "acp" as const,
        antigravityAccountId: "agy_acc_1",
        modelId: "gemini-3-pro",
        bashReviewMode: "allow_all" as const,
      },
    };

    const dispatcher = new OperatorDispatchService({
      store,
      registry,
      getPolicy: () => policyWithAcpDefault,
      getProjectProfile: (p) => store.getProjectProfile(p),
      startProjectThread: async (req) => {
        capturedRequests.push(req);
        return {
          threadId: `thr_${capturedRequests.length}`,
          title: "Test",
          status: "completed",
        };
      },
      sendToProjectThread: async () => ({}),
      getThreadSnapshot: () => undefined,
      notifyOwner: async () => {},
    });

    try {
      const owner = store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      store.saveProjectProfile({ projectPath: "/work/default-acp", displayName: "ACP", enabledForOperator: true });

      // 1. Project without overrides inherits global ACP + Antigravity account + model + allow_all
      await dispatcher.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/default-acp",
        mode: "execute",
        promptBrief: "用 ACP 跑一下修复",
      });
      expect(capturedRequests[0]?.coreKind).toBe("acp");
      expect(capturedRequests[0]?.antigravityAccountId).toBe("agy_acc_1");
      expect(capturedRequests[0]?.modelId).toBe("gemini-3-pro");
      expect(capturedRequests[0]?.bashReviewMode).toBe("allow_all");

      // 2. Project with Claude + custom provider + model override does NOT leak global ACP accountId
      store.saveProjectProfile({
        projectPath: "/work/claude-proj",
        displayName: "Claude Proj",
        defaultCoreKind: "claude",
        defaultProviderId: "prov_anthropic",
        defaultModelId: "claude-sonnet-4-6",
        defaultBashReviewMode: "allow_all",
      });
      const claudeResolved = resolveProjectDispatchDefaults(
        policyWithAcpDefault,
        store.getProjectProfile("/work/claude-proj"),
      );
      expect(claudeResolved).toEqual({
        coreKind: "claude",
        providerId: "prov_anthropic",
        modelId: "claude-sonnet-4-6",
        bashReviewMode: "allow_all",
      });

      // 3. Project with Codex + ChatGPT Login account persisted in SQLite
      const codexSaved = store.saveProjectProfile({
        projectPath: "/work/codex-proj",
        displayName: "Codex Proj",
        enabledForOperator: true,
        defaultCoreKind: "codex",
        defaultProviderId: "openai",
        defaultModelId: "gpt-5.3-codex",
        defaultAccountId: "chatgpt_acc_42",
        defaultBashReviewMode: "allow_all",
      });
      expect(codexSaved.defaultAccountId).toBe("chatgpt_acc_42");
      expect(codexSaved.defaultBashReviewMode).toBe("allow_all");

      await dispatcher.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: "feishu:default",
        originAddress: SAMPLE_ADDRESS,
        projectPath: "/work/codex-proj",
        mode: "execute",
        promptBrief: "用指定 Codex 账号修单测",
      });
      expect(capturedRequests[1]?.coreKind).toBe("codex");
      expect(capturedRequests[1]?.providerId).toBe("openai");
      expect(capturedRequests[1]?.modelId).toBe("gpt-5.3-codex");
      expect(capturedRequests[1]?.accountId).toBe("chatgpt_acc_42");
      expect(capturedRequests[1]?.antigravityAccountId).toBeUndefined();
      expect(capturedRequests[1]?.bashReviewMode).toBe("allow_all");
    } finally {
      store.close();
    }
  });
});
