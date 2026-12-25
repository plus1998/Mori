import { isApprovalModelSelection, normalizeApprovalModelSelection } from "./approval-model";
import { validateRecommendedAccountPolicy } from "./recommended-accounts";
import { isBashReviewMode } from "./bash-review-ui";
import {
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  TRIAGE_WORK_SCOPES,
  type OperatorDispatchDefaults,
  type OperatorDispatchCandidate,
  hasCompatibleDispatchAccount,
  type OperatorPolicyBundle,
  type TriageWorkScope,
} from "./im-operator";

export interface PolicyValidationIssue {
  field: string;
  message: string;
}

export interface PolicyValidationResult {
  ok: boolean;
  issues: PolicyValidationIssue[];
  normalized?: OperatorPolicyBundle;
}

const REQUIRED_LLM_SYSTEM_PLACEHOLDER = "{{rules}}";
const REQUIRED_LLM_USER_PLACEHOLDER = "{{state_json}}";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requireNonEmptyString(
  issues: PolicyValidationIssue[],
  value: unknown,
  field: string,
  maxLength = 20_000,
): string {
  if (typeof value !== "string" || !value.trim()) {
    issues.push({ field, message: "不能为空。" });
    return "";
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    issues.push({ field, message: `长度不能超过 ${maxLength} 个字符。` });
  }
  return trimmed;
}

function optionalString(
  issues: PolicyValidationIssue[],
  value: unknown,
  field: string,
  maxLength = 20_000,
): string {
  if (typeof value !== "string") {
    issues.push({ field, message: "必须为文本。" });
    return "";
  }
  if (value.length > maxLength) {
    issues.push({ field, message: `长度不能超过 ${maxLength} 个字符。` });
  }
  return value.trim();
}

function requireProbability(
  issues: PolicyValidationIssue[],
  value: unknown,
  field: string,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    issues.push({ field, message: "必须为 0 到 1 之间的有效数值。" });
    return 0;
  }
  return value;
}

function requireIntRange(
  issues: PolicyValidationIssue[],
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    issues.push({ field, message: `必须为 ${min} 到 ${max} 之间的整数。` });
    return min;
  }
  return value;
}

/**
 * Strictly validates an OperatorPolicyBundle before saving a draft or publishing.
 * Never silently coerces broken prompts, missing placeholders, or invalid thresholds.
 */
export function validateOperatorPolicyBundle(
  input: unknown,
  options?: { requireTriageModel?: boolean },
): PolicyValidationResult {
  const issues: PolicyValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ field: "root", message: "策略配置必须是对象。" }] };
  }
  if (input.version !== 1) {
    issues.push({ field: "version", message: "策略配置版本必须为 1。" });
  }

  let triageModel: OperatorPolicyBundle["triageModel"] = null;
  if (input.triageModel === null || input.triageModel === undefined) {
    if (options?.requireTriageModel) {
      issues.push({ field: "triageModel", message: "必须先配置第一关分诊模型（SystemOne/Jev 或普通 LLM）。" });
    }
  } else if (!isApprovalModelSelection(input.triageModel)) {
    issues.push({ field: "triageModel", message: "第一关分诊模型配置无效。" });
  } else {
    triageModel = normalizeApprovalModelSelection(input.triageModel) ?? null;
  }

  // LLM Prompt validation
  const rawLlm = isRecord(input.llmPrompt) ? input.llmPrompt : {};
  if (!isRecord(input.llmPrompt)) {
    issues.push({ field: "llmPrompt", message: "缺少 llmPrompt 配置。" });
  }
  const systemTemplate = requireNonEmptyString(issues, rawLlm.systemTemplate, "llmPrompt.systemTemplate");
  if (systemTemplate && !systemTemplate.includes(REQUIRED_LLM_SYSTEM_PLACEHOLDER)) {
    issues.push({
      field: "llmPrompt.systemTemplate",
      message: `系统提示词模板必须包含必需占位符 ${REQUIRED_LLM_SYSTEM_PLACEHOLDER}。`,
    });
  }
  const userTemplate = requireNonEmptyString(issues, rawLlm.userTemplate, "llmPrompt.userTemplate");
  if (userTemplate && !userTemplate.includes(REQUIRED_LLM_USER_PLACEHOLDER)) {
    issues.push({
      field: "llmPrompt.userTemplate",
      message: `用户提示词模板必须包含必需占位符 ${REQUIRED_LLM_USER_PLACEHOLDER}。`,
    });
  }
  const extraRules = optionalString(issues, rawLlm.extraRules ?? "", "llmPrompt.extraRules");

  // SystemOne Questions validation (enum keys are locked; instructions/criteria are editable)
  const rawS1 = isRecord(input.systemOneQuestions) ? input.systemOneQuestions : {};
  if (!isRecord(input.systemOneQuestions)) {
    issues.push({ field: "systemOneQuestions", message: "缺少 systemOneQuestions 配置。" });
  }
  const rawWorkScope = isRecord(rawS1.workScope) ? rawS1.workScope : {};
  const workScopeInstructions = requireNonEmptyString(
    issues,
    rawWorkScope.instructions,
    "systemOneQuestions.workScope.instructions",
    4000,
  );
  const rawCriteria = isRecord(rawWorkScope.criteria) ? rawWorkScope.criteria : {};
  if (!isRecord(rawWorkScope.criteria)) {
    issues.push({ field: "systemOneQuestions.workScope.criteria", message: "缺少 workScope 选项标准。" });
  }
  const unknownCriteriaKeys = Object.keys(rawCriteria).filter(
    (key) => !(TRIAGE_WORK_SCOPES as readonly string[]).includes(key),
  );
  if (unknownCriteriaKeys.length > 0) {
    issues.push({
      field: "systemOneQuestions.workScope.criteria",
      message: `包含不允许修改或未知的枚举 Key：${unknownCriteriaKeys.join(", ")}。`,
    });
  }
  const criteria = {} as Record<TriageWorkScope, string>;
  for (const scope of TRIAGE_WORK_SCOPES) {
    criteria[scope] = requireNonEmptyString(
      issues,
      rawCriteria[scope],
      `systemOneQuestions.workScope.criteria.${scope}`,
      2000,
    );
  }

  const rawTargetProject = isRecord(rawS1.targetProject) ? rawS1.targetProject : {};
  const targetProject = {
    instructions: requireNonEmptyString(
      issues,
      rawTargetProject.instructions,
      "systemOneQuestions.targetProject.instructions",
      4000,
    ),
    ambiguousCriteria: requireNonEmptyString(
      issues,
      rawTargetProject.ambiguousCriteria,
      "systemOneQuestions.targetProject.ambiguousCriteria",
      2000,
    ),
    noneCriteria: requireNonEmptyString(
      issues,
      rawTargetProject.noneCriteria,
      "systemOneQuestions.targetProject.noneCriteria",
      2000,
    ),
  };

  const rawTargetThread = isRecord(rawS1.targetThread) ? rawS1.targetThread : {};
  const targetThread = {
    instructions: requireNonEmptyString(
      issues,
      rawTargetThread.instructions,
      "systemOneQuestions.targetThread.instructions",
      4000,
    ),
    newThreadCriteria: requireNonEmptyString(
      issues,
      rawTargetThread.newThreadCriteria,
      "systemOneQuestions.targetThread.newThreadCriteria",
      2000,
    ),
    noneCriteria: requireNonEmptyString(
      issues,
      rawTargetThread.noneCriteria,
      "systemOneQuestions.targetThread.noneCriteria",
      2000,
    ),
  };

  const rawLocalKb = isRecord(rawS1.localKnowledgeSufficient) ? rawS1.localKnowledgeSufficient : {};
  const localKnowledgeSufficient = {
    instructions: requireNonEmptyString(
      issues,
      rawLocalKb.instructions,
      "systemOneQuestions.localKnowledgeSufficient.instructions",
      4000,
    ),
  };

  const rawClarify = isRecord(rawS1.needsClarification) ? rawS1.needsClarification : {};
  const needsClarification = {
    instructions: requireNonEmptyString(
      issues,
      rawClarify.instructions,
      "systemOneQuestions.needsClarification.instructions",
      4000,
    ),
  };

  const rawInjection = isRecord(rawS1.injectionRisk) ? rawS1.injectionRisk : {};
  const injectionRisk = {
    instructions: requireNonEmptyString(
      issues,
      rawInjection.instructions,
      "systemOneQuestions.injectionRisk.instructions",
      4000,
    ),
  };

  // Thresholds
  const rawThresholds = isRecord(input.thresholds) ? input.thresholds : {};
  if (!isRecord(input.thresholds)) {
    issues.push({ field: "thresholds", message: "缺少 thresholds 配置。" });
  }
  const directAnswerMinConfidence = requireProbability(
    issues,
    rawThresholds.directAnswerMinConfidence,
    "thresholds.directAnswerMinConfidence",
  );
  const projectRouteMinConfidence = requireProbability(
    issues,
    rawThresholds.projectRouteMinConfidence,
    "thresholds.projectRouteMinConfidence",
  );
  const fastDispatchMinConfidence = requireProbability(
    issues,
    rawThresholds.fastDispatchMinConfidence,
    "thresholds.fastDispatchMinConfidence",
  );
  const clarificationThreshold = requireProbability(
    issues,
    rawThresholds.clarificationThreshold,
    "thresholds.clarificationThreshold",
  );
  const injectionBlockThreshold = requireProbability(
    issues,
    rawThresholds.injectionBlockThreshold,
    "thresholds.injectionBlockThreshold",
  );
  if (fastDispatchMinConfidence < projectRouteMinConfidence) {
    issues.push({
      field: "thresholds.fastDispatchMinConfidence",
      message: "主人直派阈值不能低于普通项目路由阈值。",
    });
  }

  // Flow control
  const rawFlow = isRecord(input.flowControl) ? input.flowControl : {};
  if (!isRecord(input.flowControl)) {
    issues.push({ field: "flowControl", message: "缺少 flowControl 配置。" });
  }
  const debounceWindowMs = requireIntRange(issues, rawFlow.debounceWindowMs, "flowControl.debounceWindowMs", 0, 10_000);
  const debounceMaxWaitMs = requireIntRange(issues, rawFlow.debounceMaxWaitMs, "flowControl.debounceMaxWaitMs", 0, 30_000);
  if (debounceMaxWaitMs < debounceWindowMs) {
    issues.push({
      field: "flowControl.debounceMaxWaitMs",
      message: "防抖最大等待时长不能小于防抖窗口时长。",
    });
  }
  const maxTriageConcurrency = requireIntRange(issues, rawFlow.maxTriageConcurrency, "flowControl.maxTriageConcurrency", 1, 20);
  const maxRunningAgents = requireIntRange(issues, rawFlow.maxRunningAgents, "flowControl.maxRunningAgents", 1, 16);
  const nonOwnerRpmLimit = requireIntRange(issues, rawFlow.nonOwnerRpmLimit, "flowControl.nonOwnerRpmLimit", 1, 120);
  const sleepBacklogThresholdMinutes = requireIntRange(
    issues,
    rawFlow.sleepBacklogThresholdMinutes,
    "flowControl.sleepBacklogThresholdMinutes",
    1,
    1440,
  );

  // Operator guidance
  const rawGuidance = isRecord(input.operatorGuidance) ? input.operatorGuidance : {};
  if (!isRecord(input.operatorGuidance)) {
    issues.push({ field: "operatorGuidance", message: "缺少 operatorGuidance 配置。" });
  }
  const ownerToneInstructions = optionalString(
    issues,
    rawGuidance.ownerToneInstructions ?? "",
    "operatorGuidance.ownerToneInstructions",
    10_000,
  );
  const externalToneInstructions = optionalString(
    issues,
    rawGuidance.externalToneInstructions ?? "",
    "operatorGuidance.externalToneInstructions",
    10_000,
  );
  if (typeof rawGuidance.defaultRequireReplyReviewForDelivery !== "boolean") {
    issues.push({ field: "operatorGuidance.defaultRequireReplyReviewForDelivery", message: "必须为布尔值。" });
  }
  if (typeof rawGuidance.defaultRequireReplyReviewForGroup !== "boolean") {
    issues.push({ field: "operatorGuidance.defaultRequireReplyReviewForGroup", message: "必须为布尔值。" });
  }
  const ownerPrimaryAlertChannelId = requireNonEmptyString(
    issues,
    rawGuidance.ownerPrimaryAlertChannelId,
    "operatorGuidance.ownerPrimaryAlertChannelId",
    120,
  );

  // Dispatch defaults (optional for backward compatibility; defaults to codex + allow_all 完全访问)
  const validCoreKinds = new Set(["claude", "codex", "pi", "acp"]);
  const rawDispatch = isRecord(input.dispatchDefaults) ? input.dispatchDefaults : undefined;
  let dispatchDefaults: OperatorDispatchDefaults = { ...DEFAULT_OPERATOR_DISPATCH_DEFAULTS };
  if (rawDispatch) {
    const rawBashMode =
      rawDispatch.bashReviewMode !== undefined
        ? rawDispatch.bashReviewMode
        : DEFAULT_OPERATOR_DISPATCH_DEFAULTS.bashReviewMode;
    if (!isBashReviewMode(rawBashMode)) {
      issues.push({
        field: "dispatchDefaults.bashReviewMode",
        message: `不支持的执行权限模式：${String(rawBashMode)}（仅支持 allow_all / auto / always）。`,
      });
    }
    const parseCandidate = (row: Record<string, unknown>, field: string): OperatorDispatchCandidate => {
      const rawCoreKind =
        typeof row.coreKind === "string" && row.coreKind.trim()
          ? row.coreKind.trim()
          : DEFAULT_OPERATOR_DISPATCH_DEFAULTS.coreKind;
      if (!validCoreKinds.has(rawCoreKind)) {
        issues.push({
          field: field + ".coreKind",
          message: `不支持的 Harness 类型：${rawCoreKind}（仅支持 claude / codex / pi / acp）。`,
        });
      }
      const providerId =
        typeof row.providerId === "string" ? row.providerId.trim() : "";
      const modelId =
        typeof row.modelId === "string" ? row.modelId.trim() : "";
      const accountId =
        typeof row.accountId === "string" ? row.accountId.trim() : "";
      const antigravityAccountId =
        typeof row.antigravityAccountId === "string"
          ? row.antigravityAccountId.trim()
          : "";
      const grokAccountId =
        typeof row.grokAccountId === "string"
          ? row.grokAccountId.trim()
          : "";
      if (modelId && !providerId && rawCoreKind !== "acp") {
        issues.push({
          field: field + ".providerId",
          message: "非 ACP 模式下指定默认模型时，必须同时指定对应的服务商 providerId。",
        });
      }
      const candidate: OperatorDispatchCandidate = {
        coreKind: validCoreKinds.has(rawCoreKind)
          ? (rawCoreKind as OperatorDispatchDefaults["coreKind"])
          : DEFAULT_OPERATOR_DISPATCH_DEFAULTS.coreKind,
        ...(providerId ? { providerId } : {}),
        ...(modelId ? { modelId } : {}),
        ...(accountId ? { accountId } : {}),
        ...(antigravityAccountId ? { antigravityAccountId } : {}),
        ...(grokAccountId ? { grokAccountId } : {}),
      };
      if (!hasCompatibleDispatchAccount(candidate)) {
        issues.push({ field, message: "请为派发候选选择与 Harness 匹配的账号和服务商。" });
      }
      return candidate;
    };
    const first = parseCandidate(rawDispatch, "dispatchDefaults");
    const extra = rawDispatch.additionalCandidates;
    const additionalCandidates: OperatorDispatchCandidate[] = [];
    if (extra !== undefined && !Array.isArray(extra)) {
      issues.push({ field: "dispatchDefaults.additionalCandidates", message: "派发候选必须是列表。" });
    }
    if (Array.isArray(extra)) {
      const seen = new Set([JSON.stringify(first)]);
      extra.forEach((row, index) => {
        const field = `dispatchDefaults.additionalCandidates[${index}]`;
        if (!isRecord(row) || !row.coreKind) {
          issues.push({ field, message: "请选择候选 Harness。" });
          return;
        }
        const candidate = parseCandidate(row, field);
        const key = JSON.stringify(candidate);
        if (seen.has(key)) issues.push({ field, message: `第 ${index + 2} 条派发候选重复。` });
        seen.add(key);
        additionalCandidates.push(candidate);
      });
    }
    const rawDispatchMode = rawDispatch.dispatchMode;
    let dispatchMode: "recommended" | "manual" | undefined;
    let recommendedAccounts: OperatorDispatchDefaults["recommendedAccounts"];
    if (rawDispatchMode !== undefined) {
      if (rawDispatchMode !== "recommended" && rawDispatchMode !== "manual") {
        issues.push({
          field: "dispatchDefaults.dispatchMode",
          message: `不支持的派发模式：${String(rawDispatchMode)}（仅支持 recommended / manual）。`,
        });
      } else {
        dispatchMode = rawDispatchMode;
      }
    }
    if (dispatchMode === "recommended") {
      const checked = validateRecommendedAccountPolicy(
        rawDispatch.recommendedAccounts,
        "dispatchDefaults.recommendedAccounts",
      );
      if (!checked.ok) {
        issues.push({ field: "dispatchDefaults.recommendedAccounts", message: checked.error });
      } else {
        recommendedAccounts = checked.value;
      }
    } else if (rawDispatch.recommendedAccounts !== undefined) {
      const checked = validateRecommendedAccountPolicy(
        rawDispatch.recommendedAccounts,
        "dispatchDefaults.recommendedAccounts",
      );
      if (!checked.ok) {
        issues.push({ field: "dispatchDefaults.recommendedAccounts", message: checked.error });
      } else {
        recommendedAccounts = checked.value;
      }
    }
    dispatchDefaults = {
      ...first,
      ...(dispatchMode ? { dispatchMode } : {}),
      ...(recommendedAccounts ? { recommendedAccounts } : {}),
      ...(additionalCandidates.length ? { additionalCandidates } : {}),
      bashReviewMode: isBashReviewMode(rawBashMode)
        ? rawBashMode
        : DEFAULT_OPERATOR_DISPATCH_DEFAULTS.bashReviewMode,
    };
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    issues: [],
    normalized: {
      version: 1,
      triageModel,
      llmPrompt: { systemTemplate, userTemplate, extraRules },
      systemOneQuestions: {
        workScope: { instructions: workScopeInstructions, criteria },
        targetProject,
        targetThread,
        localKnowledgeSufficient,
        needsClarification,
        injectionRisk,
      },
      thresholds: {
        directAnswerMinConfidence,
        projectRouteMinConfidence,
        fastDispatchMinConfidence,
        clarificationThreshold,
        injectionBlockThreshold,
      },
      flowControl: {
        debounceWindowMs,
        debounceMaxWaitMs,
        maxTriageConcurrency,
        maxRunningAgents,
        nonOwnerRpmLimit,
        sleepBacklogThresholdMinutes,
      },
      operatorGuidance: {
        ownerToneInstructions,
        externalToneInstructions,
        defaultRequireReplyReviewForDelivery: rawGuidance.defaultRequireReplyReviewForDelivery as boolean,
        defaultRequireReplyReviewForGroup: rawGuidance.defaultRequireReplyReviewForGroup as boolean,
        ownerPrimaryAlertChannelId,
      },
      dispatchDefaults,
    },
  };
}
