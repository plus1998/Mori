import type { ThinkingEffort } from "./ipc";
import { isCodexGatewayReasoningEffort, type CodexGatewayReasoningEffort } from "./codex-gateway-reasoning";
import type { CodexSubagentDisabledFeature } from "@eco/runtime";

export const CODEX_SUBAGENT_REASONING_EFFORTS = [
  "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent",
] as const;
export type CodexSubagentReasoningEffort = (typeof CODEX_SUBAGENT_REASONING_EFFORTS)[number];

export function isCodexSubagentReasoningEffort(value: unknown): value is CodexSubagentReasoningEffort {
  return CODEX_SUBAGENT_REASONING_EFFORTS.some(effort => effort === value);
}

export const PROJECT_CODEX_SUBAGENT_DISABLE_OPTIONS: readonly CodexSubagentDisabledFeature[] = ["shell_tool"];

/** Durable selection contains references only; no endpoint URL, credential, or execution grant. */
export interface ProjectSubagentModelRef {
  providerId: string;
  modelId: string;
  candidateModelId?: string;
  endpointId?: string;
  endpointFingerprint?: string;
  accountId?: string;
  thinkingEffort?: ThinkingEffort;
  /** Pinned native Codex Login role effort; never used to select any non-Login route. */
  codexReasoningEffort?: CodexSubagentReasoningEffort;
  /** Exact API candidate/account capability, separate from the native Login role setting. */
  codexGatewayReasoningEffort?: CodexGatewayReasoningEffort;
}

export interface ProjectSubagentRole {
  roleId: string;
  enabled: boolean;
  /** Tighten only; omitted/removed entries inherit the parent, never force-enable a capability. */
  disabledCodexFeatures?: CodexSubagentDisabledFeature[];
  selection: { mode: "follow-main" } | { mode: "explicit"; model: ProjectSubagentModelRef };
}

export type ProjectSubagentRouteSource = "api" | "login" | "oauth";
export type ProjectSubagentIssueCode =
  | "role-missing"
  | "role-disabled"
  | "role-reference-mismatch"
  | "unsupported-harness"
  | "main-unavailable"
  | "provider-missing"
  | "provider-disabled"
  | "candidate-missing"
  | "candidate-mismatch"
  | "endpoint-mismatch"
  | "endpoint-not-authorized"
  | "account-missing"
  | "account-unavailable"
  | "api-main-account-role"
  | "login-main-required"
  | "login-account-mismatch"
  | "login-provider-mismatch"
  | "login-model-catalog-unavailable"
  | "login-reasoning-effort-required"
  | "gateway-reasoning-effort-unavailable"
  | "claude-context-too-small"
  | "unverified-route"
  | "incompatible-route";

export interface ProjectSubagentIssue {
  roleId: string;
  code: ProjectSubagentIssueCode;
}

export type ProjectSubagentResolution =
  | { issue: ProjectSubagentIssueCode }
  | {
      source: ProjectSubagentRouteSource;
      /** Stable resolved route identity (no display-name fallback). */
      model: ProjectSubagentModelRef;
    };

export interface ProjectSubagentValidationContext {
  harness: string;
  /** True only if a host-owned per-turn execution gate is installed for this harness. */
  supportsExecution: boolean;
  main: ProjectSubagentResolution | undefined;
  resolve(model: ProjectSubagentModelRef): ProjectSubagentResolution;
  /** Protocol, candidate capability, and dispatch provenance must be verified by the host. */
  checkCompatibility(input: {
    main: Extract<ProjectSubagentResolution, { source: ProjectSubagentRouteSource }>;
    child: Extract<ProjectSubagentResolution, { source: ProjectSubagentRouteSource }>;
  }): "verified" | "unverified" | "incompatible";
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) return value as Record<string, unknown>;
}

function token(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512 &&
    value.trim() === value && !/[\x00-\x1f\x7f]/u.test(value);
}

function exact(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Reflect.ownKeys(value).every((key) => typeof key === "string" && keys.includes(key));
}

export const MAX_PROJECT_SUBAGENT_ROSTER = 100;

export function parseProjectSubagentRoles(value: unknown): ProjectSubagentRole[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_PROJECT_SUBAGENT_ROSTER) return;
  const roleIds = new Set<string>();
  const result: ProjectSubagentRole[] = [];
  for (const item of value) {
    const role = record(item);
    if (!role || !exact(role, ["roleId", "enabled", "selection", "disabledCodexFeatures"]) || !token(role.roleId) ||
        roleIds.has(role.roleId) || typeof role.enabled !== "boolean") return;
    const spec = record(role.selection);
    if (!spec) return;
    let selection: ProjectSubagentRole["selection"];
    if (spec.mode === "follow-main" && exact(spec, ["mode"])) {
      selection = { mode: "follow-main" };
    } else if (spec.mode === "explicit" && exact(spec, ["mode", "model"])) {
      const model = record(spec.model);
      if (!model || !exact(model, ["providerId", "modelId", "candidateModelId", "endpointId", "endpointFingerprint", "accountId", "thinkingEffort", "codexReasoningEffort", "codexGatewayReasoningEffort"]) ||
          !token(model.providerId) || !token(model.modelId)) return;
      const parsed: ProjectSubagentModelRef = { providerId: model.providerId, modelId: model.modelId };
      for (const field of ["candidateModelId", "endpointId", "endpointFingerprint", "accountId"] as const) {
        if (Object.hasOwn(model, field)) {
          if (!token(model[field]) || (field === "endpointFingerprint" && !/^[a-f0-9]{64}$/.test(model[field]))) return;
          parsed[field] = model[field];
        }
      }
      if (Object.hasOwn(model, "thinkingEffort")) {
        const effort = model.thinkingEffort;
        if (typeof effort !== "string" || !["off", "low", "medium", "high", "xhigh", "max"].includes(effort)) return;
        parsed.thinkingEffort = effort as ThinkingEffort;
      }
      if (Object.hasOwn(model, "codexReasoningEffort")) {
        if (!isCodexSubagentReasoningEffort(model.codexReasoningEffort) ||
            model.providerId !== "openai" || !parsed.accountId || parsed.thinkingEffort !== undefined) return;
        parsed.codexReasoningEffort = model.codexReasoningEffort;
      }
      if (Object.hasOwn(model, "codexGatewayReasoningEffort")) {
        if (!isCodexGatewayReasoningEffort(model.codexGatewayReasoningEffort) || model.providerId === "openai" ||
            parsed.thinkingEffort !== undefined || parsed.codexReasoningEffort !== undefined) return;
        parsed.codexGatewayReasoningEffort = model.codexGatewayReasoningEffort;
      }
      selection = { mode: "explicit", model: parsed };
    } else return;
    let disabledCodexFeatures: CodexSubagentDisabledFeature[] = [];
    if (Object.hasOwn(role, "disabledCodexFeatures")) {
      const supplied = role.disabledCodexFeatures;
      if (!Array.isArray(supplied) || supplied.length > PROJECT_CODEX_SUBAGENT_DISABLE_OPTIONS.length) return;
      disabledCodexFeatures = PROJECT_CODEX_SUBAGENT_DISABLE_OPTIONS.filter(feature => supplied.includes(feature));
      if (disabledCodexFeatures.length !== supplied.length) return;
    }
    roleIds.add(role.roleId);
    result.push({ roleId: role.roleId, enabled: role.enabled, selection,
      ...(disabledCodexFeatures.length ? { disabledCodexFeatures } : {}) });
  }
  return result;
}

export function validateProjectSubagentRole(
  role: ProjectSubagentRole,
  context: ProjectSubagentValidationContext,
): ProjectSubagentIssue | undefined {
  if (!role.enabled) return;
  const fail = (code: ProjectSubagentIssueCode): ProjectSubagentIssue => ({ roleId: role.roleId, code });
  if (!context.supportsExecution || !["pi", "claude", "codex"].includes(context.harness)) {
    return fail("unsupported-harness");
  }
  const main = context.main;
  if (!main || "issue" in main) return fail("main-unavailable");
  const requested = role.selection.mode === "explicit" ? role.selection.model : main.model;
  const child = role.selection.mode === "explicit" ? context.resolve(requested) : main;
  if ("issue" in child) return fail(child.issue);
  if (main.source === "api" && child.source !== "api") return fail("api-main-account-role");
  const model = child.model;
  if (requested.providerId !== model.providerId || requested.modelId !== model.modelId ||
      requested.candidateModelId !== model.candidateModelId) return fail("candidate-mismatch");
  if (requested.endpointId !== model.endpointId || requested.endpointFingerprint !== model.endpointFingerprint)
    return fail("endpoint-mismatch");
  if (child.source === "api") {
    if (!requested.candidateModelId) return fail("candidate-missing");
    if (!requested.endpointId) return fail("endpoint-mismatch");
    if (requested.accountId || model.accountId) return fail("candidate-mismatch");
  } else if (child.source === "login") {
    if (context.harness !== "codex" || main.source !== "login") return fail("login-main-required");
    if (!main.model.accountId) return fail("account-missing");
    if ((requested.accountId && requested.accountId !== main.model.accountId) ||
        (model.accountId && model.accountId !== main.model.accountId)) return fail("login-account-mismatch");
  } else {
    if (!requested.accountId) return fail("account-missing");
    if (requested.accountId !== model.accountId) return fail("account-unavailable");
  }
  const verdict = context.checkCompatibility({ main, child });
  if (verdict === "incompatible") return fail("incompatible-route");
  if (verdict !== "verified") return fail("unverified-route");
}
