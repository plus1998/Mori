import { describe, expect, test } from "bun:test";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
  type IMChannelPublicRecord,
  type OperatorSnapshot,
  type PrincipalRecord,
} from "../src/shared/im-operator";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  type MoriAssistantSnapshot,
} from "../src/shared/mori-assistant";
import {
  evaluateOperatorSetupReadiness,
  evaluatePersonalSetupReadiness,
  readFeishuChannelConfig,
} from "../src/shared/operator-setup-readiness";

function makeAssistantSnapshot(
  overrides?: Partial<MoriAssistantSnapshot> & {
    settings?: Partial<MoriAssistantSnapshot["settings"]>;
  },
): MoriAssistantSnapshot {
  return {
    schedules: [],
    scheduledOccurrences: [],
    sessions: [],
    draft: "",
    messages: [],
    hasMoreMessages: false,
    sourceByMessage: {},
    status: "idle",
    hasRunningTasks: false,
    hasPendingTasks: false,
    pendingFollowUps: [],
    followUpQueuePaused: false,
    accounts: [
      {
        id: "acc-1",
        name: "Primary ChatGPT",
        email: "owner@example.com",
        isLoggedIn: true,
      } as MoriAssistantSnapshot["accounts"][number],
    ],
    customProviders: [
      {
        id: "prov-1",
        name: "OpenRouter",
        models: [{ id: "gpt-5-mini", label: "GPT-5 Mini" }],
      },
    ],
    models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }],
    workspacePath: "/tmp/mori",
    projects: [],
    tasks: [],
    computerUse: { enabled: false, available: false, actionApprovalMode: "always_ask" },
    mcpServers: [],
    wechat: { status: "disconnected" },
    ...overrides,
    settings: {
      ...DEFAULT_MORI_ASSISTANT_SETTINGS,
      enabled: true,
      modelSource: "chatgpt",
      accountIds: ["acc-1"],
      model: "gpt-6-luna",
      ...(overrides?.settings ?? {}),
    },
  };
}

function makeFeishuChannel(
  overrides?: Partial<IMChannelPublicRecord> & { config?: Record<string, unknown> },
): IMChannelPublicRecord {
  return {
    id: "feishu:default",
    platform: "feishu",
    displayName: "飞书企业应用",
    enabled: true,
    hasSecret: true,
    capabilities: {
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
      recallMessage: true,
      urgentMessage: true,
    },
    status: "connected",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
    config: {
      ...DEFAULT_FEISHU_CHANNEL_CONFIG,
      appId: "cli_test123",
      processingMode: "active",
      groupScopeMode: "allowlist",
      allowedChatIds: ["oc_group1"],
      directMessageMode: "owner_only",
      ...(overrides?.config ?? {}),
    },
  };
}

function makeOwnerPrincipal(withFeishuIdentity = true): PrincipalRecord {
  return {
    id: OWNER_PRINCIPAL_ID,
    role: "owner",
    displayName: "主人",
    note: "",
    allowedProjects: [],
    allowedDocScopes: [],
    autoDeliverReply: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    identities: withFeishuIdentity
      ? [
          {
            channelId: "feishu:default",
            platform: "feishu",
            platformUserId: "ou_owner1",
            isExternalTenant: false,
            rawName: "张三",
            sourceChatIds: ["oc_group1"],
            principalId: OWNER_PRINCIPAL_ID,
            lastSeenAt: "2026-01-01T00:00:00.000Z",
          },
        ]
      : [],
  };
}

function makeOperatorSnapshot(overrides?: Partial<OperatorSnapshot>): OperatorSnapshot {
  return {
    activation: {
      enabled: true,
      enabledPlatforms: ["feishu"],
      activatedAt: "2026-01-01T00:00:00.000Z",
    },
    channels: [makeFeishuChannel()],
    policy: {
      published: {
        revision: 1,
        status: "published",
        changeNote: "init",
        createdAt: "2026-01-01T00:00:00.000Z",
        publishedAt: "2026-01-01T00:00:00.000Z",
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: {
            providerId: "prov-1",
            modelId: "jev",
            candidateModelId: "cand-1",
          },
        },
      },
      revisions: [],
    },
    recentEvents: [],
    recentBatches: [],
    recentTriageRuns: [],
    requestCards: [],
    pendingDraftJobs: [],
    memories: [],
    mem0: { model: "", baseURL: "", dimension: 0, indexed: 0, hasApiKey: false },
    memoryProposals: [],
    knowledgeDocs: [],
    members: [makeOwnerPrincipal(true)],
    projects: [],
    triageModelOptions: [
      {
        providerId: "prov-1",
        providerName: "SystemOne",
        modelId: "jev",
        displayName: "Jev",
        candidateModelId: "cand-1",
        backend: "system_one",
      },
    ],
    externalChatModel: { modelId: "chat-model" },
    dispatchModelOptions: [
      {
        providerId: "prov-1",
        providerName: "OpenRouter",
        modelId: "gpt-5-mini",
        displayName: "GPT-5 Mini",
        apiCompat: "openai_responses",
      },
    ],
    dispatchAccountOptions: [],
    activePipelineReady: true,
    secretStorageAvailable: true,
    ...overrides,
  };
}

describe("operator-setup-readiness", () => {
  test("reports all clear when required and recommended settings are configured", () => {
    const readiness = evaluateOperatorSetupReadiness(
      makeOperatorSnapshot(),
      makeAssistantSnapshot(),
    );

    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.hasRecommendedIssues).toBe(false);
    expect(readiness.requiredDoneCount).toBe(readiness.requiredTotalCount);
    expect(readiness.ownerFeishuBoundCount).toBe(1);
    expect(readiness.steps.every((step) => step.status === "done")).toBe(true);
  });

  test("flags disabled Mori Assistant on step 1 without blocking on missing optional triage model", () => {
    const op = makeOperatorSnapshot({
      policy: {
        published: {
          revision: 1,
          status: "published",
          changeNote: "",
          createdAt: "2026-01-01T00:00:00.000Z",
          bundle: { ...DEFAULT_OPERATOR_POLICY_BUNDLE, triageModel: null },
        },
        revisions: [],
      },
    });
    const asst = makeAssistantSnapshot({ settings: { enabled: false } });
    const readiness = evaluateOperatorSetupReadiness(op, asst);

    expect(readiness.hasBlockingIssues).toBe(true);
    expect(readiness.firstIncompleteStepId).toBe("models");
    expect(readiness.blockingItems.map((i) => i.id)).toEqual(["assistant"]);
    expect(readiness.checks.find((i) => i.id === "triage_model")?.status).toBe("done");
  });

  test("warns honestly on stale optional triage model without blocking direct Agent mode", () => {
    const op = makeOperatorSnapshot({
      triageModelOptions: [],
    });
    const readiness = evaluateOperatorSetupReadiness(op, makeAssistantSnapshot());

    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.hasRecommendedIssues).toBe(true);
    expect(readiness.recommendedItems.some((i) => i.id === "triage_model")).toBe(true);
    expect(readiness.checks.find((i) => i.id === "triage_model")?.detail).toContain("当前不可用");
  });

  test("warns honestly when SystemOne triage is selected with zero chat LLM available", () => {
    const op = makeOperatorSnapshot({
      triageModelOptions: [
        {
          providerId: "s1",
          providerName: "SystemOne",
          modelId: "jev-v1",
          displayName: "Jev V1",
          candidateModelId: "cand-s1",
          backend: "system_one",
        },
      ],
      externalChatModel: { error: "未配置默认辅助模型" },
      dispatchModelOptions: [],
      policy: {
        published: {
          revision: 1,
          status: "published",
          changeNote: "",
          createdAt: "2026-01-01T00:00:00.000Z",
          bundle: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE,
            triageModel: {
              providerId: "s1",
              modelId: "jev-v1",
              candidateModelId: "cand-s1",
            },
          },
        },
        revisions: [],
      },
    });
    const readiness = evaluateOperatorSetupReadiness(op, makeAssistantSnapshot());

    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.hasRecommendedIssues).toBe(true);
    expect(readiness.recommendedItems.some((i) => i.id === "external_chat_model")).toBe(true);
  });

  test("flags silent drop-all trap when allowlist is empty and DM is disabled", () => {
    const op = makeOperatorSnapshot({
      channels: [
        makeFeishuChannel({
          config: {
            appId: "cli_test123",
            processingMode: "active",
            groupScopeMode: "allowlist",
            allowedChatIds: [],
            directMessageMode: "disabled",
          },
        }),
      ],
    });
    const readiness = evaluateOperatorSetupReadiness(op, makeAssistantSnapshot());

    expect(readiness.hasBlockingIssues).toBe(true);
    expect(readiness.firstIncompleteStepId).toBe("scope_connect");
    expect(readiness.blockingItems.map((i) => i.id)).toContain("message_scope");
  });

  test("escalates missing owner binding to blocking when only owner_only DM is enabled", () => {
    const op = makeOperatorSnapshot({
      channels: [
        makeFeishuChannel({
          config: {
            appId: "cli_test123",
            processingMode: "active",
            groupScopeMode: "allowlist",
            allowedChatIds: [],
            directMessageMode: "owner_only",
          },
        }),
      ],
      members: [makeOwnerPrincipal(false)],
    });
    const readiness = evaluateOperatorSetupReadiness(op, makeAssistantSnapshot());

    expect(readiness.hasBlockingIssues).toBe(true);
    expect(readiness.firstIncompleteStepId).toBe("owner_verify");
    const ownerCheck = readiness.checks.find((c) => c.id === "owner_binding");
    expect(ownerCheck?.severity).toBe("required");
    expect(ownerCheck?.status).toBe("blocked");
  });

  test("warns when channel is in observe_only mode", () => {
    const op = makeOperatorSnapshot({
      channels: [
        makeFeishuChannel({
          config: {
            appId: "cli_test123",
            processingMode: "observe_only",
            groupScopeMode: "allowlist",
            allowedChatIds: ["oc_group1"],
            directMessageMode: "owner_only",
          },
        }),
      ],
    });
    const readiness = evaluateOperatorSetupReadiness(op, makeAssistantSnapshot());

    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.hasRecommendedIssues).toBe(true);
    expect(readiness.recommendedItems.map((i) => i.id)).toContain("processing_mode");
  });

  test("readFeishuChannelConfig deduplicates chat IDs and filters stale chat names", () => {
    const cfg = readFeishuChannelConfig(
      makeFeishuChannel({
        config: {
          appId: "  cli_abc  ",
          allowedChatIds: [" oc_1 ", "oc_1", ""],
          allowedChatNames: { oc_1: "测试群", oc_stale: "旧群" },
        },
      }),
    );
    expect(cfg.appId).toBe("cli_abc");
    expect(cfg.allowedChatIds).toEqual(["oc_1"]);
    expect(cfg.allowedChatNames).toEqual({ oc_1: "测试群" });
  });

  test("work assistant readiness matches assistant-specific Feishu channel id", () => {
    const op = makeOperatorSnapshot({
      channels: [
        makeFeishuChannel({
          id: "feishu:work_dev",
          config: {
            appId: "cli_work_dev",
            processingMode: "active",
            groupScopeMode: "allowlist",
            allowedChatIds: ["oc_dev_group"],
            directMessageMode: "owner_only",
          },
        }),
      ],
    });
    const readiness = evaluateOperatorSetupReadiness(op, makeAssistantSnapshot(), {
      assistantId: "work_dev",
    });

    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.feishuChannel?.id).toBe("feishu:work_dev");
    expect(readiness.feishuConfig.appId).toBe("cli_work_dev");
  });
});

describe("evaluatePersonalSetupReadiness", () => {
  test("personal Grok setup uses its own account and model without ChatGPT", () => {
    const asst = makeAssistantSnapshot({
      settings: {
        enabled: true,
        accountMode: "manual",
        agent: "grok",
        grokAccountId: "grok-account",
        grokVersion: "v1",
        grokModel: "test-model",
        accountIds: [],
      },
    });
    const check = () => evaluatePersonalSetupReadiness(asst).checks.find((c) => c.id === "personal_assistant");
    expect(check()?.status).toBe("done");
    expect(check()?.detail).toContain("Grok / test-model");
    asst.settings.grokModel = "";
    expect(check()?.status).toBe("blocked");
  });

  test("personal direct mode does not require Feishu or triage model", () => {
    const asst = makeAssistantSnapshot({
      wechat: { status: "connected" },
      settings: {
        enabled: true,
        routingMode: "direct",
        wechatEnabled: true,
      },
    });
    const op = makeOperatorSnapshot({
      channels: [],
      policy: {
        ...makeOperatorSnapshot().policy,
        published: {
          ...makeOperatorSnapshot().policy.published,
          bundle: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE,
            triageModel: null,
          },
        },
      },
    });

    const readiness = evaluatePersonalSetupReadiness(asst, op);
    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.hasRecommendedIssues).toBe(false);
    expect(readiness.requiredDoneCount).toBe(1);
    expect(readiness.requiredTotalCount).toBe(1);
    expect(readiness.checks.find((c) => c.id === "personal_feishu")?.status).toBe("done");
    expect(readiness.checks.find((c) => c.id === "wechat_channel")?.status).toBe("done");
  });

  test("legacy routing preference does not block an authorized request without a classifier", () => {
    const asst = makeAssistantSnapshot({
      wechat: { status: "connected" },
      settings: {
        enabled: true,
        routingMode: "triage",
        wechatEnabled: true,
      },
    });
    const op = makeOperatorSnapshot({
      channels: [],
      policy: {
        ...makeOperatorSnapshot().policy,
        published: {
          ...makeOperatorSnapshot().policy.published,
          bundle: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE,
            triageModel: null,
          },
        },
      },
    });

    const readiness = evaluatePersonalSetupReadiness(asst, op);
    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.blockingItems.map((i) => i.id)).not.toContain("personal_classifier");
    expect(readiness.checks.find(c => c.id === "personal_classifier")?.severity).toBe("optional");
  });

  test("personal Feishu warns honestly when connected without owner binding", () => {
    const asst = makeAssistantSnapshot({
      wechat: { status: "connected" },
      settings: { enabled: true, routingMode: "direct", wechatEnabled: true },
    });
    const op = makeOperatorSnapshot({
      channels: [
        makeFeishuChannel({
          id: "feishu:personal",
          config: {
            appId: "cli_personal_1",
            processingMode: "active",
            groupScopeMode: "allowlist",
            allowedChatIds: [],
            directMessageMode: "owner_only",
          },
        }),
      ],
      members: [makeOwnerPrincipal(false)],
    });

    const readiness = evaluatePersonalSetupReadiness(asst, op);
    expect(readiness.hasBlockingIssues).toBe(false);
    expect(readiness.hasRecommendedIssues).toBe(true);
    const feishuCheck = readiness.checks.find((c) => c.id === "personal_feishu");
    expect(feishuCheck?.status).toBe("warn");
    expect(feishuCheck?.detail).toContain("绑定");
  });
});
