import type { IMChannelPublicRecord, FeishuChannelConfig, OperatorSnapshot } from "./im-operator";
import { DEFAULT_FEISHU_CHANNEL_CONFIG, OWNER_PRINCIPAL_ID } from "./im-operator";
import type { MoriAssistantSnapshot } from "./mori-assistant";
import { defaultFeishuChannelIdForAssistant, PERSONAL_ASSISTANT_ID } from "./mori-assistants";

export type OperatorSetupStepId = "models" | "feishu_app" | "scope_connect" | "owner_verify";

export type OperatorSetupCheckId =
  | "assistant"
  | "triage_model"
  | "external_chat_model"
  | "feishu_credentials"
  | "message_scope"
  | "feishu_connection"
  | "processing_mode"
  | "owner_binding"
  | "projects";

export type OperatorSetupCheckSeverity = "required" | "recommended" | "optional";

export type OperatorSetupStatus = "done" | "warn" | "blocked";

export interface OperatorSetupCheckItem {
  id: OperatorSetupCheckId;
  stepId: OperatorSetupStepId;
  severity: OperatorSetupCheckSeverity;
  status: OperatorSetupStatus;
  title: string;
  detail: string;
}

export interface OperatorSetupStepSummary {
  id: OperatorSetupStepId;
  title: string;
  subtitle: string;
  status: OperatorSetupStatus;
  blockingCount: number;
  warningCount: number;
  summary: string;
}

export interface OperatorSetupReadiness {
  steps: OperatorSetupStepSummary[];
  checks: OperatorSetupCheckItem[];
  requiredDoneCount: number;
  requiredTotalCount: number;
  hasBlockingIssues: boolean;
  hasRecommendedIssues: boolean;
  blockingItems: OperatorSetupCheckItem[];
  recommendedItems: OperatorSetupCheckItem[];
  firstIncompleteStepId: OperatorSetupStepId;
  feishuChannel: IMChannelPublicRecord | undefined;
  feishuConfig: FeishuChannelConfig;
  ownerFeishuBoundCount: number;
}

/** Localize presentation copy without changing readiness facts or default diagnostics. */
export type ReadinessCopy = (text: string, values?: Readonly<Record<string, string | number | boolean | undefined>>) => string;
const defaultReadinessCopy: ReadinessCopy = (text, values) => text.replace(/\{\{(v\d+)\}\}/g, (match, key: string) => values && key in values ? String(values[key]) : match);

const DEFAULT_FEISHU_CHANNEL_ID = "feishu:default";

function readAllowedChatNames(raw: unknown, allowedChatIds: string[]): Record<string, string> {
  const names: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return names;
  for (const [chatId, name] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowedChatIds.includes(chatId)) continue;
    if (typeof name !== "string") continue;
    const trimmed = name.trim();
    if (trimmed) names[chatId] = trimmed;
  }
  return names;
}

export function readFeishuChannelConfig(channel?: IMChannelPublicRecord): FeishuChannelConfig {
  const raw = (channel?.config ?? {}) as Record<string, unknown>;
  const allowedChatIds = Array.isArray(raw.allowedChatIds)
    ? [
        ...new Set(
          raw.allowedChatIds
            .map((item) => (typeof item === "string" ? item.trim() : ""))
            .filter(Boolean),
        ),
      ]
    : [];
  return {
    appId: typeof raw.appId === "string" ? raw.appId.trim() : DEFAULT_FEISHU_CHANNEL_CONFIG.appId,
    domain: raw.domain === "lark" ? "lark" : "feishu",
    processingMode: raw.processingMode === "active" ? "active" : "observe_only",
    groupScopeMode: raw.groupScopeMode === "all" ? "all" : "allowlist",
    allowedChatIds,
    allowedChatNames: readAllowedChatNames(raw.allowedChatNames, allowedChatIds),
    groupRequireMention:
      typeof raw.groupRequireMention === "boolean"
        ? raw.groupRequireMention
        : DEFAULT_FEISHU_CHANNEL_CONFIG.groupRequireMention,
    directMessageMode:
      raw.directMessageMode === "all" ||
      raw.directMessageMode === "owner_only" ||
      raw.directMessageMode === "disabled"
        ? raw.directMessageMode
        : DEFAULT_FEISHU_CHANNEL_CONFIG.directMessageMode,
  };
}

function summarizeStep(
  id: OperatorSetupStepId,
  title: string,
  subtitle: string,
  checks: OperatorSetupCheckItem[],
  tr: ReadinessCopy,
): OperatorSetupStepSummary {
  const stepChecks = checks.filter((item) => item.stepId === id);
  const blocking = stepChecks.filter((item) => item.status === "blocked");
  const warnings = stepChecks.filter((item) => item.status === "warn");

  let status: OperatorSetupStatus = "done";
  if (blocking.length > 0) status = "blocked";
  else if (warnings.length > 0) status = "warn";

  const firstIssue = blocking[0] ?? warnings[0];
  const summary = firstIssue ? firstIssue.detail : tr("已完成");

  return {
    id,
    title,
    subtitle,
    status,
    blockingCount: blocking.length,
    warningCount: warnings.length,
    summary,
  };
}

import { recommendedPolicySummary } from "./recommended-accounts";

function assistantModelReadiness({ settings, accounts, customProviders }: MoriAssistantSnapshot, tr: ReadinessCopy) {
  if (settings.accountMode === "recommended") {
    const hasProviders = settings.recommendedAccounts.providers.length > 0;
    return {
      missingAccount: !hasProviders,
      unavailableAccounts: [],
      missingProvider: false,
      missingModel: !hasProviders,
      sourceLabel: hasProviders
        ? tr("推荐账号 / {{v0}}", {v0: recommendedPolicySummary(settings.recommendedAccounts)})
        : tr("推荐账号 / 未选择提供商"),
    };
  }
  const cursor = settings.agent === "grok";
  const agy = settings.agent === "antigravity";
  const custom = settings.modelSource === "custom";
  const chatgpt = !cursor && !agy && !custom;
  const provider = customProviders.find((p) => p.id === settings.providerId);
  return {
    missingAccount: chatgpt && settings.accountIds.length === 0,
    unavailableAccounts: chatgpt
      ? settings.accountIds.filter((id) => !accounts.some((account) => account.id === id))
      : [],
    missingProvider: !cursor && !agy && custom && !provider,
    missingModel: cursor
      ? !settings.grokAccountId || !settings.grokVersion || !settings.grokModel
      : agy
        ? !settings.agyAccountId || !settings.agyGeneration || !settings.agyModel
        : !settings.model.trim(),
    sourceLabel: cursor
      ? `Grok / ${settings.grokModel}`
      : agy
        ? `Antigravity / ${settings.agyModel}`
        : tr("{{v0}} / {{v1}}", {v0: custom ? provider?.name : tr("ChatGPT 账号"), v1: settings.model}),
  };
}

/**
 * Computes honest, non-masked readiness diagnostics for Feishu Operator setup.
 * Every check mirrors the real runtime preconditions in OperatorHost & MoriAssistantService.
 */
export function evaluateOperatorSetupReadiness(
  operatorSnapshot: OperatorSnapshot,
  assistantSnapshot?: MoriAssistantSnapshot,
  options?: { assistantId?: string | undefined; translate?: ReadinessCopy },
): OperatorSetupReadiness {
  const tr = options?.translate ?? defaultReadinessCopy;
  const preferredChannelId = options?.assistantId
    ? defaultFeishuChannelIdForAssistant(options.assistantId)
    : DEFAULT_FEISHU_CHANNEL_ID;
  const feishuChannel =
    operatorSnapshot.channels.find((ch) => ch.id === preferredChannelId) ??
    operatorSnapshot.channels.find((ch) => ch.id === DEFAULT_FEISHU_CHANNEL_ID) ??
    operatorSnapshot.channels.find((ch) => ch.platform === "feishu");
  const feishuConfig = readFeishuChannelConfig(feishuChannel);
  const publishedBundle = operatorSnapshot.policy.published.bundle;
  const owner = operatorSnapshot.members.find((m) => m.id === OWNER_PRINCIPAL_ID);
  const ownerFeishuIdentities = (owner?.identities ?? []).filter((ident) => ident.platform === "feishu");

  const checks: OperatorSetupCheckItem[] = [];
  const assistantLabel = assistantSnapshot?.settings.name?.trim()
    ? tr("助理「{{v0}}」", {v0: assistantSnapshot.settings.name.trim()})
    : tr("当前工作助理");

  // 1. Current assistant runtime readiness (completely independent of the personal assistant!)
  if (!assistantSnapshot) {
    checks.push({
      id: "assistant",
      stepId: "models",
      severity: "required",
      status: "warn",
      title: assistantLabel,
      detail: tr("正在读取助理配置状态…"),
    });
  } else {
    const { missingAccount, unavailableAccounts, missingProvider, missingModel, sourceLabel } =
      assistantModelReadiness(assistantSnapshot, tr);

    if (!assistantSnapshot.settings.enabled) {
      checks.push({
        id: "assistant",
        stepId: "models",
        severity: "required",
        status: "blocked",
        title: assistantLabel,
        detail: tr("{{v0}}尚未启用，收到主人飞书消息时无法回复。", {v0: assistantLabel}),
      });
    } else if (missingAccount) {
      checks.push({
        id: "assistant",
        stepId: "models",
        severity: "required",
        status: "blocked",
        title: assistantLabel,
        detail: tr("{{v0}}使用 ChatGPT 账号模式，但未选择任何账号。", {v0: assistantLabel}),
      });
    } else if (unavailableAccounts.length > 0) {
      checks.push({
        id: "assistant",
        stepId: "models",
        severity: "required",
        status: "blocked",
        title: assistantLabel,
        detail: tr("{{v0}}绑定的 ChatGPT 账号已不可用，请重新选择或登录。", {v0: assistantLabel}),
      });
    } else if (missingProvider) {
      checks.push({
        id: "assistant",
        stepId: "models",
        severity: "required",
        status: "blocked",
        title: assistantLabel,
        detail: tr("{{v0}}使用自定义服务商模式，但所选服务商未启用或不存在。", {v0: assistantLabel}),
      });
    } else if (missingModel) {
      checks.push({
        id: "assistant",
        stepId: "models",
        severity: "required",
        status: "blocked",
        title: assistantLabel,
        detail: tr("{{v0}}尚未填写或选择具体模型。", {v0: assistantLabel}),
      });
    } else {
      checks.push({
        id: "assistant",
        stepId: "models",
        severity: "required",
        status: "done",
        title: assistantLabel,
        detail: tr("已启用（{{v0}}）", {v0: sourceLabel}),
      });
    }
  }

  // 2. Optional triage model (no longer required — messages route directly into Agent by default)
  const triageModel = publishedBundle.triageModel;
  const matchedTriageOption = triageModel
    ? operatorSnapshot.triageModelOptions.find(
        (opt) =>
          opt.backend === "system_one" && opt.providerId === triageModel.providerId &&
          opt.candidateModelId === triageModel.candidateModelId &&
          opt.modelId === triageModel.modelId,
      )
    : undefined;

  if (!triageModel) {
    checks.push({
      id: "triage_model",
      stepId: "models",
      severity: "optional",
      status: "done",
      title: tr("消息处理方式"),
      detail: tr("未配置轻分类服务，不影响正常收件。"),
    });
  } else if (!matchedTriageOption) {
    checks.push({
      id: "triage_model",
      stepId: "models",
      severity: "recommended",
      status: "warn",
      title: tr("消息轻分类（可选）"),
      detail: tr("已选轻分类模型（{{v0}} / {{v1}}）当前不可用或对应服务商已停用，不影响正常收件。", {v0: triageModel.providerId, v1: triageModel.modelId}),
    });
  } else {
    checks.push({
      id: "triage_model",
      stepId: "models",
      severity: "optional",
      status: "done",
      title: tr("消息轻分类（可选）"),
      detail: tr("已配置（{{v0}} · {{v1}} / {{v2}}）", {v0: matchedTriageOption.backend === "system_one" ? "SystemOne" : "LLM", v1: matchedTriageOption.providerName, v2: matchedTriageOption.displayName}),
    });
  }

  // Candidate lists alone cannot tell us which chat model will actually be used.
  const chat = operatorSnapshot.externalChatModel;
  const missingChat = "error" in chat;
  checks.push({
    id: "external_chat_model",
    stepId: "models",
    severity: missingChat ? "recommended" : "optional",
    status: missingChat ? "warn" : "done",
    title: tr("外部接待聊天模型"),
    detail: missingChat ? chat.error : tr("同事消息使用 {{v0}}", {v0: chat.modelId}),
  });

  // 4. Feishu credentials
  if (!operatorSnapshot.secretStorageAvailable) {
    checks.push({
      id: "feishu_credentials",
      stepId: "feishu_app",
      severity: "required",
      status: "blocked",
      title: tr("飞书应用凭据"),
      detail: tr("当前系统安全加密存储不可用，无法加密保存 App Secret。"),
    });
  } else if (!feishuConfig.appId || !feishuChannel?.hasSecret) {
    checks.push({
      id: "feishu_credentials",
      stepId: "feishu_app",
      severity: "required",
      status: "blocked",
      title: tr("飞书应用凭据"),
      detail: !feishuConfig.appId
        ? tr("尚未填写并保存飞书 App ID 与 App Secret。")
        : tr("尚未保存加密的飞书 App Secret。"),
    });
  } else {
    checks.push({
      id: "feishu_credentials",
      stepId: "feishu_app",
      severity: "required",
      status: "done",
      title: tr("飞书应用凭据"),
      detail: tr("已配置（{{v0}} · {{v1}}）", {v0: feishuConfig.domain === "lark" ? "Lark" : tr("飞书"), v1: feishuConfig.appId}),
    });
  }

  // 5. Message Scope Gate (prevent the silent drop-all trap)
  const groupAllowsAny = feishuConfig.groupScopeMode === "all" || feishuConfig.allowedChatIds.length > 0;
  const dmAllowsAny = feishuConfig.directMessageMode !== "disabled";
  if (!groupAllowsAny && !dmAllowsAny) {
    checks.push({
      id: "message_scope",
      stepId: "scope_connect",
      severity: "required",
      status: "blocked",
      title: tr("消息接入范围"),
      detail: tr("群聊白名单为空且已禁止所有私聊，所有入站消息都会被直接拦截。请至少勾选 1 个测试群或开启私聊。"),
    });
  } else {
    const scopeParts: string[] = [];
    if (feishuConfig.groupScopeMode === "all") {
      scopeParts.push(tr("全部已加入群{{v0}}", {v0: feishuConfig.groupRequireMention ? tr("（需@）") : ""}));
    } else if (feishuConfig.allowedChatIds.length > 0) {
      scopeParts.push(tr("{{v0}} 个白名单群{{v1}}", {v0: feishuConfig.allowedChatIds.length, v1: feishuConfig.groupRequireMention ? tr("（需@）") : ""}));
    }
    if (feishuConfig.directMessageMode === "owner_only") {
      scopeParts.push(tr("仅主人私聊"));
    } else if (feishuConfig.directMessageMode === "all") {
      scopeParts.push(tr("允许所有私聊"));
    }
    checks.push({
      id: "message_scope",
      stepId: "scope_connect",
      severity: "required",
      status: "done",
      title: tr("消息接入范围"),
      detail: scopeParts.join(" + "),
    });
  }

  // 6. Feishu Long Connection status
  if (!feishuChannel?.enabled) {
    checks.push({
      id: "feishu_connection",
      stepId: "scope_connect",
      severity: "required",
      status: "blocked",
      title: tr("飞书长连接"),
      detail: tr("飞书通道开关尚未开启，当前不会接收任何消息。"),
    });
  } else if (feishuChannel.status === "error") {
    checks.push({
      id: "feishu_connection",
      stepId: "scope_connect",
      severity: "required",
      status: "blocked",
      title: tr("飞书长连接"),
      detail: feishuChannel.lastError
        ? tr("连接异常：{{v0}}", {v0: feishuChannel.lastError})
        : tr("飞书长连接处于异常状态，请检查凭据、网络与开放平台长连接订阅。"),
    });
  } else if (feishuChannel.status === "connecting" || feishuChannel.status === "reconnecting") {
    checks.push({
      id: "feishu_connection",
      stepId: "scope_connect",
      severity: "required",
      status: "warn",
      title: tr("飞书长连接"),
      detail: feishuChannel.status === "connecting" ? tr("正在建立长连接…") : tr("正在重连飞书长连接…"),
    });
  } else if (feishuChannel.status !== "connected") {
    checks.push({
      id: "feishu_connection",
      stepId: "scope_connect",
      severity: "required",
      status: "blocked",
      title: tr("飞书长连接"),
      detail: tr("飞书通道已开启但尚未连接成功，请检查凭据或重新开关连接。"),
    });
  } else {
    checks.push({
      id: "feishu_connection",
      stepId: "scope_connect",
      severity: "required",
      status: "done",
      title: tr("飞书长连接"),
      detail: tr("长连接已建立并在线"),
    });
  }

  // 7. Processing Mode (active vs observe_only)
  if (feishuConfig.processingMode !== "active") {
    checks.push({
      id: "processing_mode",
      stepId: "scope_connect",
      severity: "recommended",
      status: "warn",
      title: tr("处理模式"),
      detail: tr("当前处于「仅观察模式」，只会记录入站消息，不会自动分诊或发送回复。"),
    });
  } else {
    checks.push({
      id: "processing_mode",
      stepId: "scope_connect",
      severity: "recommended",
      status: "done",
      title: tr("处理模式"),
      detail: tr("已开启「自动处理模式」"),
    });
  }

  // 8. Owner Feishu identity binding
  // If directMessageMode === "owner_only" and group scope is empty, missing owner binding blocks ALL messages!
  const ownerRequiredForDm = feishuConfig.directMessageMode === "owner_only" && !groupAllowsAny;
  if (ownerFeishuIdentities.length === 0) {
    checks.push({
      id: "owner_binding",
      stepId: "owner_verify",
      severity: ownerRequiredForDm ? "required" : "recommended",
      status: ownerRequiredForDm ? "blocked" : "warn",
      title: tr("绑定主人飞书账号"),
      detail:
        feishuConfig.directMessageMode === "owner_only"
          ? tr("尚未绑定你的飞书账号为主人：在「仅主人私聊」模式下，你的私聊消息也会被拦截，群里消息会被当普通同事处理。")
          : tr("尚未绑定你的飞书账号为主人，你在群里发的消息会被当成普通同事走审批流程。"),
    });
  } else {
    const ownerNames = ownerFeishuIdentities
      .map((i) => i.rawName.trim() || i.platformUserId)
      .join("、");
    checks.push({
      id: "owner_binding",
      stepId: "owner_verify",
      severity: "recommended",
      status: "done",
      title: tr("绑定主人飞书账号"),
      detail: tr("已绑定：{{v0}}", {v0: ownerNames}),
    });
  }

  // 9. Projects enabled (optional)
  if (operatorSnapshot.projects.length === 0) {
    checks.push({
      id: "projects",
      stepId: "owner_verify",
      severity: "optional",
      status: "done",
      title: tr("接入本地代码项目（可选）"),
      detail: tr("暂未接入项目（仅做日常问答/查知识库时可不配；需要飞书派发代码任务时可随时接入）"),
    });
  } else {
    checks.push({
      id: "projects",
      stepId: "owner_verify",
      severity: "optional",
      status: "done",
      title: tr("接入本地代码项目（可选）"),
      detail: tr("已接入 {{v0}} 个项目", {v0: operatorSnapshot.projects.length}),
    });
  }

  const steps: OperatorSetupStepSummary[] = [
    summarizeStep("models", tr("1. 角色与模型"), tr("设定工作角色、启用助理与对话模型"), checks, tr),
    summarizeStep("feishu_app", tr("2. 专属飞书应用"), tr("填写独立 App ID / Secret 并测试连通"), checks, tr),
    summarizeStep("scope_connect", tr("3. 群范围与多 Bot 协作"), tr("配置群白名单、多助理防环与启动长连接"), checks, tr),
    summarizeStep("owner_verify", tr("4. 主人、项目与验收"), tr("绑定主人、授权项目并验证跑通"), checks, tr),
  ];

  const requiredChecks = checks.filter((item) => item.severity === "required");
  const requiredDoneCount = requiredChecks.filter((item) => item.status === "done").length;
  const blockingItems = checks.filter((item) => item.status === "blocked");
  const recommendedItems = checks.filter((item) => item.status === "warn");

  const firstIncompleteStep =
    steps.find((step) => step.status === "blocked") ??
    steps.find((step) => step.status === "warn") ??
    steps[0]!;

  return {
    steps,
    checks,
    requiredDoneCount,
    requiredTotalCount: requiredChecks.length,
    hasBlockingIssues: blockingItems.length > 0,
    hasRecommendedIssues: recommendedItems.length > 0,
    blockingItems,
    recommendedItems,
    firstIncompleteStepId: firstIncompleteStep.id,
    feishuChannel,
    feishuConfig,
    ownerFeishuBoundCount: ownerFeishuIdentities.length,
  };
}

export type PersonalSetupStepId = "identity_model" | "channels" | "capabilities" | "verify";

export type PersonalSetupCheckId =
  | "personal_assistant"
  | "personal_classifier"
  | "wechat_channel"
  | "personal_feishu"
  | "personal_capabilities";

export interface PersonalSetupCheckItem {
  id: PersonalSetupCheckId;
  stepId: PersonalSetupStepId;
  severity: OperatorSetupCheckSeverity;
  status: OperatorSetupStatus;
  title: string;
  detail: string;
}

export interface PersonalSetupStepSummary {
  id: PersonalSetupStepId;
  title: string;
  subtitle: string;
  status: OperatorSetupStatus;
  blockingCount: number;
  warningCount: number;
  summary: string;
}

export interface PersonalSetupReadiness {
  steps: PersonalSetupStepSummary[];
  checks: PersonalSetupCheckItem[];
  requiredDoneCount: number;
  requiredTotalCount: number;
  hasBlockingIssues: boolean;
  hasRecommendedIssues: boolean;
  blockingItems: PersonalSetupCheckItem[];
  recommendedItems: PersonalSetupCheckItem[];
  firstIncompleteStepId: PersonalSetupStepId;
  feishuChannel: IMChannelPublicRecord | undefined;
  feishuConfig: FeishuChannelConfig;
  ownerFeishuBoundCount: number;
}

function summarizePersonalStep(
  id: PersonalSetupStepId,
  title: string,
  subtitle: string,
  checks: PersonalSetupCheckItem[],
  tr: ReadinessCopy,
): PersonalSetupStepSummary {
  const stepChecks = checks.filter((item) => item.stepId === id);
  const blocking = stepChecks.filter((item) => item.status === "blocked");
  const warnings = stepChecks.filter((item) => item.status === "warn");

  let status: OperatorSetupStatus = "done";
  if (blocking.length > 0) status = "blocked";
  else if (warnings.length > 0) status = "warn";

  const firstIssue = blocking[0] ?? warnings[0];
  const summary = firstIssue ? firstIssue.detail : tr("已完成");

  return {
    id,
    title,
    subtitle,
    status,
    blockingCount: blocking.length,
    warningCount: warnings.length,
    summary,
  };
}

/**
 * Computes honest readiness diagnostics for the Personal Assistant.
 * Unlike Work Assistants, WeChat is exclusive to Personal, Feishu is optional and locked
 * to bound Owner DMs only, and the optional relevance classifier never gates ordinary requests.
 */
export function evaluatePersonalSetupReadiness(
  assistantSnapshot?: MoriAssistantSnapshot,
  operatorSnapshot?: OperatorSnapshot,
  tr: ReadinessCopy = defaultReadinessCopy,
): PersonalSetupReadiness {
  const personalChannelId = defaultFeishuChannelIdForAssistant(PERSONAL_ASSISTANT_ID);
  const feishuChannel =
    operatorSnapshot?.channels.find((ch) => ch.id === personalChannelId) ??
    operatorSnapshot?.channels.find((ch) => ch.platform === "feishu");
  const feishuConfig = readFeishuChannelConfig(feishuChannel);
  const owner = operatorSnapshot?.members.find((m) => m.id === OWNER_PRINCIPAL_ID);
  const ownerFeishuIdentities = (owner?.identities ?? []).filter((ident) => ident.platform === "feishu");

  const checks: PersonalSetupCheckItem[] = [];
  const label = assistantSnapshot?.settings.name?.trim()
    ? tr("个人助理「{{v0}}」", {v0: assistantSnapshot.settings.name.trim()})
    : tr("个人助理");

  // 1. Personal Assistant runtime & model readiness
  if (!assistantSnapshot) {
    checks.push({
      id: "personal_assistant",
      stepId: "identity_model",
      severity: "required",
      status: "warn",
      title: label,
      detail: tr("正在读取个人助理配置…"),
    });
  } else {
    const { missingAccount, unavailableAccounts, missingProvider, missingModel, sourceLabel } =
      assistantModelReadiness(assistantSnapshot, tr);

    if (!assistantSnapshot.settings.enabled) {
      checks.push({
        id: "personal_assistant",
        stepId: "identity_model",
        severity: "required",
        status: "blocked",
        title: label,
        detail: tr("{{v0}}尚未启用，启用后即可在桌面端和微信中随时对话。", {v0: label}),
      });
    } else if (missingAccount) {
      checks.push({
        id: "personal_assistant",
        stepId: "identity_model",
        severity: "required",
        status: "blocked",
        title: label,
        detail: tr("{{v0}}当前为 ChatGPT 账号模式，但尚未勾选任何已登录账号。", {v0: label}),
      });
    } else if (unavailableAccounts.length > 0) {
      checks.push({
        id: "personal_assistant",
        stepId: "identity_model",
        severity: "required",
        status: "blocked",
        title: label,
        detail: tr("{{v0}}绑定的 ChatGPT 账号已不可用，请重新选择或登录。", {v0: label}),
      });
    } else if (missingProvider) {
      checks.push({
        id: "personal_assistant",
        stepId: "identity_model",
        severity: "required",
        status: "blocked",
        title: label,
        detail: tr("{{v0}}使用自定义服务商模式，但所选服务商未启用或不存在。", {v0: label}),
      });
    } else if (missingModel) {
      checks.push({
        id: "personal_assistant",
        stepId: "identity_model",
        severity: "required",
        status: "blocked",
        title: label,
        detail: tr("{{v0}}尚未填写或选择具体模型。", {v0: label}),
      });
    } else {
      checks.push({
        id: "personal_assistant",
        stepId: "identity_model",
        severity: "required",
        status: "done",
        title: label,
        detail: tr("已启用（{{v0}}）", {v0: sourceLabel}),
      });
    }
  }

  const selection = operatorSnapshot?.policy.published.bundle.triageModel;
  const classifier = selection && operatorSnapshot?.triageModelOptions.find(opt =>
    opt.backend === "system_one" && opt.providerId === selection.providerId &&
    opt.candidateModelId === selection.candidateModelId && opt.modelId === selection.modelId);
  checks.push({
    id: "personal_classifier", stepId: "identity_model", severity: "optional",
    status: selection && !classifier ? "warn" : "done", title: tr("消息轻分类（可选）"),
    detail: classifier ? tr("已配置（{{v0}} / {{v1}}）", {v0: classifier.providerName, v1: classifier.displayName}) :
      selection ? tr("先前选择的轻分类服务不可用；已授权的请求仍可接收。") : tr("未配置，不影响正常收件。"),
  });

  // 3. WeChat personal direct channel (exclusive to Personal Assistant)
  if (!assistantSnapshot) {
    checks.push({
      id: "wechat_channel",
      stepId: "channels",
      severity: "recommended",
      status: "warn",
      title: tr("微信个人直连（个人专属）"),
      detail: tr("正在读取微信连接状态…"),
    });
  } else if (assistantSnapshot.settings.wechatEnabled && assistantSnapshot.wechat.status === "connected") {
    checks.push({
      id: "wechat_channel",
      stepId: "channels",
      severity: "recommended",
      status: "done",
      title: tr("微信个人直连（个人专属）"),
      detail: tr("已连接个人微信（绝不接收任何工作助理的审批或通知）"),
    });
  } else if (assistantSnapshot.settings.wechatEnabled) {
    checks.push({
      id: "wechat_channel",
      stepId: "channels",
      severity: "recommended",
      status: "warn",
      title: tr("微信个人直连（个人专属）"),
      detail:
        assistantSnapshot.wechat.status === "waiting"
          ? tr("二维码已就绪，请用个人微信扫码完成连接。")
          : assistantSnapshot.wechat.error
            ? tr("微信连接异常：{{v0}}", {v0: assistantSnapshot.wechat.error})
            : tr("已开启微信直连，尚未扫码登录；可现在扫码或稍后在微信设置页连接。"),
    });
  } else {
    checks.push({
      id: "wechat_channel",
      stepId: "channels",
      severity: "optional",
      status: "done",
      title: tr("微信个人直连（可选）"),
      detail: tr("未开启微信直连（可仅在桌面端使用；开启后可在手机微信随时找个人助理）"),
    });
  }

  // 4. Optional Personal Feishu (strictly locked to bound Owner DM only)
  const hasPersonalFeishuCreds = Boolean(feishuConfig.appId && feishuChannel?.hasSecret);
  if (!hasPersonalFeishuCreds && !feishuChannel?.enabled) {
    checks.push({
      id: "personal_feishu",
      stepId: "channels",
      severity: "optional",
      status: "done",
      title: tr("个人飞书私聊（可选）"),
      detail: tr("未配置（可选；如需用个人飞书私聊，可随时绑定并仅限你本人私聊）"),
    });
  } else if (!feishuChannel?.enabled || feishuChannel.status !== "connected") {
    checks.push({
      id: "personal_feishu",
      stepId: "channels",
      severity: "optional",
      status: "warn",
      title: tr("个人飞书私聊（可选）"),
      detail: feishuChannel?.lastError
        ? tr("个人飞书连接异常：{{v0}}", {v0: feishuChannel.lastError})
        : tr("已填写个人飞书凭据，但长连接尚未开启或未连通。"),
    });
  } else if (ownerFeishuIdentities.length === 0) {
    checks.push({
      id: "personal_feishu",
      stepId: "channels",
      severity: "optional",
      status: "warn",
      title: tr("个人飞书私聊（需绑定本人账号）"),
      detail: tr("个人飞书已连通，但尚未绑定你的飞书账号；完成绑定后即可正常私聊。"),
    });
  } else {
    checks.push({
      id: "personal_feishu",
      stepId: "channels",
      severity: "optional",
      status: "done",
      title: tr("个人飞书私聊（可选）"),
      detail: tr("已连接，仅限本人私聊（{{v0}}）", {v0: feishuConfig.appId}),
    });
  }

  // 5. Personal isolated capabilities overview
  if (assistantSnapshot) {
    const caps: string[] = [];
    caps.push(assistantSnapshot.settings.computerUseEnabled ? tr("电脑操作已开") : tr("电脑操作已关"));
    caps.push(assistantSnapshot.settings.builtInBrowserEnabled ? tr("内置浏览器已开") : tr("内置浏览器已关"));
    caps.push(
      assistantSnapshot.settings.projectScopeMode === "allowlist"
        ? tr("项目范围：仅指定项目")
        : tr("项目范围：全部项目"),
    );
    caps.push(tr("MCP {{v0}} 个", {v0: assistantSnapshot.settings.mcpServerIds.length}));
    caps.push(tr("Skills {{v0}} 个", {v0: assistantSnapshot.settings.skillKeys.length}));
    checks.push({
      id: "personal_capabilities",
      stepId: "capabilities",
      severity: "optional",
      status: "done",
      title: tr("能力与权限"),
      detail: caps.join(" · "),
    });
  }

  const steps: PersonalSetupStepSummary[] = [
    summarizePersonalStep("identity_model", tr("1. 身份与模型"), tr("启用个人助理并选择对话模型"), checks, tr),
    summarizePersonalStep("channels", tr("2. 微信与个人通道"), tr("扫码连接微信，按需绑定个人飞书私聊"), checks, tr),
    summarizePersonalStep("capabilities", tr("3. 能力与安全边界"), tr("配置电脑操作、浏览器、密码箱与项目范围"), checks, tr),
    summarizePersonalStep("verify", tr("4. 自检与开始"), tr("检查配置状态并开始使用"), checks, tr),
  ];

  const requiredChecks = checks.filter((item) => item.severity === "required");
  const requiredDoneCount = requiredChecks.filter((item) => item.status === "done").length;
  const blockingItems = checks.filter((item) => item.status === "blocked");
  const recommendedItems = checks.filter((item) => item.status === "warn");

  const firstIncompleteStep =
    steps.find((step) => step.status === "blocked") ??
    steps.find((step) => step.status === "warn") ??
    steps[0]!;

  return {
    steps,
    checks,
    requiredDoneCount,
    requiredTotalCount: requiredChecks.length,
    hasBlockingIssues: blockingItems.length > 0,
    hasRecommendedIssues: recommendedItems.length > 0,
    blockingItems,
    recommendedItems,
    firstIncompleteStepId: firstIncompleteStep.id,
    feishuChannel,
    feishuConfig,
    ownerFeishuBoundCount: ownerFeishuIdentities.length,
  };
}
