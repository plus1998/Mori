import {
  ApprovalInvestigation,
  MAX_REVIEW_QUERIES,
  REVIEW_TOOLS,
  type ReviewQuery,
} from "./approval-investigation";
import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { buildApprovalReviewSystemPrompt } from "./approval-policy";
import { postAuxiliaryBridgeRequest, resolveRouteApiCompat } from "./bridge-auxiliary-request";
import {
  type ApprovalActivityLine,
  type BuildApprovalEnvelopeResult,
  buildApprovalEnvelope,
  type EcoApprovalEnvelopeV2,
} from "./eco-approval-evidence";
import {
  type ApprovalHostEvidence,
  approvalHostEvidenceState,
  collectApprovalHostEvidence,
} from "./eco-approval-local-evidence";

const REVIEW_TIMEOUT_MS = 30_000;

/** Legacy simple envelope used by tests and partial callers. */
export interface EcoApprovalLegacyEnvelope {
  userRequest: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd: string;
  workspacePath: string;
  reason: string;
  riskScore?: number;
  riskLevel?: string;
  source?: string;
}

export type EcoApprovalEnvelope = EcoApprovalEnvelopeV2 | EcoApprovalLegacyEnvelope;

export type EcoApprovalReviewResult = (
  | { action: "allow"; rationale: string; riskLevel: string; policyMatches: string[] }
  | { action: "human_required"; rationale: string; riskLevel?: string; policyMatches: string[] }
  | { action: "deny"; rationale: string; policyMatches: string[] }
) & { reviewEvidence?: string[] };

const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    risk_level: { type: "string", enum: ["low", "medium", "high", "critical"] },
    user_authorization: { type: "string", enum: ["unknown", "low", "medium", "high"] },
    decision: { type: "string", enum: ["allow", "human_required", "deny"] },
    policy_matches: { type: "array", items: { type: "string" } },
    rationale: { type: "string" },
  },
  required: ["risk_level", "user_authorization", "decision", "policy_matches", "rationale"],
  additionalProperties: false,
} as const;

const STEP_SCHEMA = {
  type: "object",
  properties: {
    step: {
      anyOf: [
        REVIEW_SCHEMA,
        {
          type: "object",
          properties: {
            tool: { type: "string", enum: REVIEW_TOOLS },
            path: { type: "string" },
            query: { type: "string" },
          },
          required: ["tool", "path", "query"],
          additionalProperties: false,
        },
      ],
    },
  },
  required: ["step"],
  additionalProperties: false,
} as const;

function isV2Envelope(envelope: EcoApprovalEnvelope): envelope is EcoApprovalEnvelopeV2 {
  return (
    Array.isArray((envelope as EcoApprovalEnvelopeV2).transcript) &&
    Boolean((envelope as EcoApprovalEnvelopeV2).plannedAction)
  );
}

function normalizeEnvelope(envelope: EcoApprovalEnvelope): BuildApprovalEnvelopeResult {
  if (isV2Envelope(envelope)) {
    return {
      ok: true,
      envelope,
      serialized: JSON.stringify(envelope),
    };
  }

  return buildApprovalEnvelope({
    activityLines: [],
    initialPrompt: envelope.userRequest,
    toolName: envelope.toolName,
    toolInput: envelope.toolInput,
    cwd: envelope.cwd,
    workspacePath: envelope.workspacePath,
    reason: envelope.reason,
    ...(envelope.riskScore !== undefined ? { riskScore: envelope.riskScore } : {}),
    ...(envelope.riskLevel !== undefined ? { riskLevel: envelope.riskLevel } : {}),
    ...(envelope.source ? { source: envelope.source } : {}),
  });
}

export async function reviewEcoApproval(input: {
  route: AnthropicProxyRoute;
  envelope: EcoApprovalEnvelope;
  /** Pre-serialized user content; when set, reused for both retry attempts. */
  serializedEnvelope?: string;
  /** App locale (e.g. zh-CN / en-US); controls `rationale` language only. */
  locale?: string;
  fetcher?: typeof fetch;
}): Promise<EcoApprovalReviewResult> {
  const built = normalizeEnvelope(input.envelope);
  if (!built.ok) {
    return {
      action: "human_required",
      rationale: built.rationale,
      policyMatches: built.policyMatches,
    };
  }
  const serialized = input.serializedEnvelope ?? built.serialized;
  const english = input.locale?.startsWith("en") ?? false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REVIEW_TIMEOUT_MS);
  const investigation = new ApprovalInvestigation(built.envelope.plannedAction, controller.signal, english);
  const finish = async (result: EcoApprovalReviewResult): Promise<EcoApprovalReviewResult> => {
    let review = await revalidateAllowedEvidence(result, built.envelope);
    if (review.action === "allow" && !(await investigation.verify())) {
      review = {
        ...review,
        action: "human_required",
        rationale: english
          ? "Review evidence is incomplete or changed. Please check the action."
          : "调查证据不完整或文件已发生变化，请人工确认。",
        policyMatches: [...review.policyMatches, "investigation_incomplete"],
      };
    }
    controller.signal.throwIfAborted();
    return investigation.summary.length ? { ...review, reviewEvidence: investigation.summary } : review;
  };
  try {
    const { route } = input;
    const systemPrompt = buildApprovalReviewSystemPrompt(undefined, input.locale);
    const messages: Array<{ role: "user" | "assistant"; content: string }> = [
      { role: "user", content: serialized },
    ];
    let failures = 0;
    while (failures < 2) {
      controller.signal.throwIfAborted();
      const response = await postAuxiliaryBridgeRequest({
        route,
        prompt: {
          temperature: 0,
          disableThinking: true,
          maxTokens: Math.min(route.maxOutputTokens ?? 800, 800),
          system: systemPrompt,
          messages,
          jsonSchema: STEP_SCHEMA,
        },
        ...(resolveRouteApiCompat(route) === "anthropic"
          ? { anthropicExtraHeaders: { "anthropic-beta": "structured-outputs-2025-11-13" } }
          : {}),
        signal: controller.signal,
        logEventPrefix: "eco-approval-review",
        omitLogContent: true,
        ...(input.fetcher ? { fetcher: input.fetcher } : {}),
      });
      const parsed = parseReviewResponse(response.text);
      if (!response.ok || !parsed) {
        failures++;
        continue;
      }
      if (!("tool" in parsed)) return await finish(applyReviewDecision(parsed, input.locale));
      if (investigation.summary.length >= MAX_REVIEW_QUERIES) {
        return await finish({
          action: "human_required",
          policyMatches: ["investigation_limit"],
          rationale: english
            ? "Investigation limit reached. Please review the action."
            : "调查已达上限，仍缺少判断依据，请人工确认。",
        });
      }
      const result = await investigation.investigate(parsed);
      messages.push(
        { role: "assistant", content: JSON.stringify({ step: parsed }) },
        {
          role: "user",
          content: JSON.stringify({
            toolResult: result,
            remaining: MAX_REVIEW_QUERIES - investigation.summary.length,
          }),
        },
      );
    }
    return {
      action: "human_required",
      rationale: "审批模型审批失败或返回了无效 JSON，已按失败关闭策略转人工审批。",
      policyMatches: ["review_failed_closed"],
      ...(investigation.summary.length ? { reviewEvidence: investigation.summary } : {}),
    };
  } catch (error) {
    return {
      action: "human_required",
      rationale: `审批模型审批失败，已按失败关闭策略转人工审批：${
        error instanceof Error ? error.message : String(error)
      }`,
      policyMatches: ["review_failed_closed"],
      ...(investigation.summary.length ? { reviewEvidence: investigation.summary } : {}),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function revalidateAllowedEvidence(
  review: EcoApprovalReviewResult,
  envelope: EcoApprovalEnvelopeV2,
): Promise<EcoApprovalReviewResult> {
  const prior = envelope.hostEvidence;
  if (review.action !== "allow") return review;
  if (envelope.plannedAction.input._truncated === true) {
    return {
      ...review,
      action: "human_required",
      rationale: "审批动作详情被截断，无法完整复核实际作用范围，需人工审批。",
      policyMatches: [...review.policyMatches, "planned_action_incomplete"],
    };
  }
  if (
    ["invalid_json", "ambiguous_concurrent_calls", "conflicting_argument_sources"].includes(
      String(envelope.plannedAction.input._argumentsUnavailable),
    )
  ) {
    return {
      ...review,
      action: "human_required",
      rationale: "MCP 审批参数无效或无法唯一关联当前调用，不能依据缺失的动作详情自动放行，需人工审批。",
      policyMatches: [...review.policyMatches, "mcp_approval_evidence_incomplete"],
    };
  }
  if (!prior || (!prior.paths.length && !prior.repositories?.length)) return review;
  try {
    const current = await collectApprovalHostEvidence({
      toolName: envelope.plannedAction.tool,
      toolInput: envelope.plannedAction.input,
      cwd: envelope.plannedAction.cwd,
      workspacePath: envelope.plannedAction.workspacePath,
      ...(prior.worktreePath ? { worktreePath: prior.worktreePath } : {}),
    });
    if (approvalHostEvidenceState(prior) === approvalHostEvidenceState(current)) return review;
    return {
      ...review,
      action: "human_required",
      rationale: "审批期间目标文件或 Git 状态发生变化，原可恢复性证据已失效，需重新确认。",
      policyMatches: [...review.policyMatches, "host_evidence_changed"],
    };
  } catch (error) {
    return {
      ...review,
      action: "human_required",
      rationale: `无法复核审批目标的当前状态：${error instanceof Error ? error.message : String(error)}`,
      policyMatches: [...review.policyMatches, "host_evidence_revalidation_failed"],
    };
  }
}

export function buildThreadApprovalEnvelope(input: {
  activityLines: readonly ApprovalActivityLine[];
  initialPrompt: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd: string;
  workspacePath: string;
  reason: string;
  riskScore?: number;
  riskLevel?: string;
  source?: string;
  hostEvidence?: ApprovalHostEvidence;
}): BuildApprovalEnvelopeResult {
  return buildApprovalEnvelope(input);
}

interface ParsedReviewResponse {
  risk_level: "low" | "medium" | "high" | "critical";
  user_authorization: "unknown" | "low" | "medium" | "high";
  decision: "allow" | "human_required" | "deny";
  policy_matches: string[];
  rationale: string;
}

type ReviewStep = ParsedReviewResponse | ReviewQuery;

function parseReviewResponse(text: string | undefined): ReviewStep | undefined {
  const trimmed = text?.trim();
  if (!trimmed) {
    return undefined;
  }

  const candidates = splitAdjacentJsonObjects(trimmed);
  if (!candidates || candidates.length === 0) {
    return undefined;
  }

  const parsed = candidates.map(parseReviewObject);
  if (parsed.some((value) => value === undefined)) {
    return undefined;
  }
  const reviews = parsed as ReviewStep[];
  const canonical = JSON.stringify(reviews[0]);
  if (reviews.some((review) => JSON.stringify(review) !== canonical)) {
    return undefined;
  }
  return reviews[0];
}

function parseReviewObject(raw: string): ReviewStep | undefined {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  // Accept the original five-field final response as well as structured steps.
  if (Object.keys(value).length === 1 && "step" in value) {
    if (!value.step || typeof value.step !== "object") return undefined;
    value = value.step as Record<string, unknown>;
    if ("tool" in value) {
      if (
        Object.keys(value).length !== 3 ||
        !REVIEW_TOOLS.some((name) => name === value.tool) ||
        typeof value.path !== "string" ||
        typeof value.query !== "string"
      )
        return undefined;
      return value as unknown as ReviewQuery;
    }
  }
  const keys = Object.keys(value).sort();
  const expected = ["decision", "policy_matches", "rationale", "risk_level", "user_authorization"];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    return undefined;
  }
  if (!(["low", "medium", "high", "critical"] as unknown[]).includes(value.risk_level)) {
    return undefined;
  }
  if (!(["unknown", "low", "medium", "high"] as unknown[]).includes(value.user_authorization)) {
    return undefined;
  }
  if (value.decision !== "allow" && value.decision !== "human_required" && value.decision !== "deny") {
    return undefined;
  }
  if (!Array.isArray(value.policy_matches) || value.policy_matches.some((item) => typeof item !== "string")) {
    return undefined;
  }
  if (typeof value.rationale !== "string" || !value.rationale.trim()) {
    return undefined;
  }
  return value as unknown as ParsedReviewResponse;
}

function splitAdjacentJsonObjects(text: string): string[] | undefined {
  const objects: string[] = [];
  let offset = 0;

  while (offset < text.length) {
    while (/\s/.test(text[offset] ?? "")) {
      offset += 1;
    }
    if (offset >= text.length) {
      break;
    }
    if (text[offset] !== "{") {
      return undefined;
    }

    const start = offset;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (; offset < text.length; offset += 1) {
      const char = text[offset];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          objects.push(text.slice(start, offset + 1));
          offset += 1;
          break;
        }
      }
    }
    if (depth !== 0 || inString) {
      return undefined;
    }
  }

  return objects;
}

function applyReviewDecision(parsed: ParsedReviewResponse, locale?: string): EcoApprovalReviewResult {
  if (parsed.risk_level === "critical" || parsed.risk_level === "high" || parsed.decision === "deny") {
    return {
      action: "human_required",
      rationale: `${parsed.rationale} ${locale?.startsWith("en") ? "The model's high-risk or deny recommendation requires the user's decision." : "审批模型的高风险或拒绝建议已转交用户决定。"}`,
      riskLevel: parsed.risk_level,
      policyMatches: [...parsed.policy_matches, "model_recommendation_requires_human"],
    };
  }
  if (parsed.decision === "allow") {
    return {
      action: "allow",
      rationale: parsed.rationale,
      riskLevel: parsed.risk_level,
      policyMatches: parsed.policy_matches,
    };
  }
  return {
    action: "human_required",
    rationale: parsed.rationale,
    riskLevel: parsed.risk_level,
    policyMatches: parsed.policy_matches,
  };
}
