import type { AcpAgentId, CoreKind } from "@eco/runtime/core-runtime";
import type { ModelRef } from "./agent-orchestration";
import type { ThreadRuntimeConfig, ThreadRuntimeConfigInput } from "./thread-runtime-config";

export type CodexAuthMode = "login" | "api";

export interface HarnessBindingIdentity {
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
  /** Account/profile scope that isolates native session state (e.g. Antigravity accountId). */
  accountId?: string;
  /** Login generation for Antigravity accounts. */
  loginGeneration?: string;
  /** Codex auth mode: built-in ChatGPT Login (`openai`) vs custom API provider. */
  codexAuthMode?: CodexAuthMode;
  /** Custom API provider id when `codexAuthMode === "api"` (Codex pins each thread to its model_provider). */
  codexProviderId?: string;
}

export interface ContextHandoffEndpoint {
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
  accountId?: string;
  accountLabel?: string;
  loginGeneration?: string;
  codexAuthMode?: CodexAuthMode;
  codexProviderId?: string;
  bindingKey: string;
}

export type ContextHandoffStrategy = "full" | "delta";
export type ContextHandoffDeliveryMode = "codex_inject_items" | "inline_prompt";
export type ContextHandoffDeliveryStatus = "pending" | "injected" | "inline" | "failed";
export type ThreadHarnessBindingStatus = "active" | "abandoned" | "uncertain";

export interface PendingContextHandoffSummary {
  from: ContextHandoffEndpoint;
  to: ContextHandoffEndpoint;
  strategy: ContextHandoffStrategy;
  switchedAt: string;
  /** Latest V2 stream sequence at the moment the Harness was switched (anchors the divider in the Feed). */
  anchorSeq?: number;
}

export interface ContextHandoffDetailPayload {
  handoffId: string;
  from: ContextHandoffEndpoint;
  to: ContextHandoffEndpoint;
  strategy: ContextHandoffStrategy;
  deliveryMode: ContextHandoffDeliveryMode;
  selectedCount: number;
  omittedCount: number;
  estimatedTokens: number;
  coveredSeqFrom: number;
  coveredSeqTo: number;
  observedAt: string;
  reason?: string;
}

export const PREPARED_HARNESS_ERROR = {
  modelUnavailable: "PREPARED_HARNESS_MODEL_UNAVAILABLE",
  routeChanged: "PREPARED_HARNESS_ROUTE_CHANGED",
  antigravityNotReady: "PREPARED_HARNESS_ANTIGRAVITY_NOT_READY",
  grokNotReady: "PREPARED_HARNESS_GROK_NOT_READY",
} as const;

export interface ThreadHarnessSwitchRequest {
  principalId: string;
  clientCommandId: string;
  threadId: string;
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
  runtimeConfig: ThreadRuntimeConfigInput;
  expectedHistoryRevision: number;
  /** The picker never hydrates a remote catalog or substitutes a different target route. */
  requirePreparedTarget?: true;
}

export interface ThreadHarnessSwitchResult {
  thread: import("./ipc").ThreadSummary;
}

/** A prepared switch may resolve a unique candidate ID, but never change the model, provider, or account. */
export function matchesPreparedHarnessModel(expected: ModelRef, actual: ModelRef | undefined): boolean {
  return Boolean(actual && actual.providerId === expected.providerId &&
    actual.modelId.trim() === expected.modelId.trim() &&
    actual.accountId === expected.accountId &&
    (!expected.candidateModelId || actual.candidateModelId === expected.candidateModelId));
}

export function resolveCodexProviderId(
  runtimeConfig?: Pick<
    ThreadRuntimeConfig,
    "orchestrationSelection" | "mainAgentModelOverride" | "resolvedOrchestrationSnapshot"
  >,
): string | undefined {
  if (!runtimeConfig) return undefined;
  const providerId =
    runtimeConfig.orchestrationSelection?.mainModel?.providerId ??
    runtimeConfig.mainAgentModelOverride?.providerId ??
    runtimeConfig.resolvedOrchestrationSnapshot?.mainAgent.modelRef.providerId;
  const trimmed = typeof providerId === "string" ? providerId.trim() : "";
  if (!trimmed || trimmed === "openai") return undefined;
  return trimmed;
}

export function resolveCodexAuthMode(
  runtimeConfig?: Pick<
    ThreadRuntimeConfig,
    "orchestrationSelection" | "mainAgentModelOverride" | "resolvedOrchestrationSnapshot"
  >,
): CodexAuthMode | undefined {
  if (!runtimeConfig) return undefined;
  const providerId =
    runtimeConfig.orchestrationSelection?.mainModel?.providerId ??
    runtimeConfig.mainAgentModelOverride?.providerId ??
    runtimeConfig.resolvedOrchestrationSnapshot?.mainAgent.modelRef.providerId;
  if (
    providerId === "openai" ||
    (providerId === undefined &&
      runtimeConfig.orchestrationSelection?.mainAgentConfigId === "__openai_official__")
  ) {
    return "login";
  }
  if (typeof providerId === "string" && providerId.trim()) {
    return "api";
  }
  return undefined;
}

/**
 * Deterministic native-session isolation key for a Harness in a thread.
 *
 * - `claude` and `pi` each maintain one reusable native session binding per thread.
 * - `codex` separates ChatGPT Login (`codex:login`) from custom API providers (`codex:api:<providerId>`
 *   or legacy `codex:api`), because Codex pins each saved thread to its `model_provider` on resume,
 *   while keeping ChatGPT Login account-to-account switches on the same `codex:login` binding so
 *   native rollout handoff continues to work.
 * - `acp:antigravity` binds native sessions to `(accountId, loginGeneration)` on disk, so each
 *   Antigravity account/loginGeneration gets its own isolated bindingKey and triggers context
 *   handoff on switch.
 * - `acp:cursor` (Grok) isolates each account in its own `GROK_HOME`, so each Grok `accountId`
 *   gets its own bindingKey (`acp:cursor:<accountId>`) and triggers context handoff on switch.
 */
export function resolveHarnessBindingKey(input: {
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
  runtimeConfig?: Pick<
    ThreadRuntimeConfig,
    | "antigravityAccountId"
    | "antigravityLoginGeneration"
    | "cursorAccountId"
    | "orchestrationSelection"
    | "mainAgentModelOverride"
    | "resolvedOrchestrationSnapshot"
  >;
  accountId?: string;
  loginGeneration?: string;
  codexAuthMode?: CodexAuthMode;
  codexProviderId?: string;
}): string {
  if (input.coreKind === "acp") {
    const agent =
      input.acpAgentId ??
      (input.runtimeConfig?.antigravityAccountId
        ? "antigravity"
        : input.runtimeConfig?.cursorAccountId
          ? "cursor"
          : input.accountId
            ? "antigravity"
            : "cursor");
    if (agent === "antigravity") {
      const accountId = (input.accountId ?? input.runtimeConfig?.antigravityAccountId ?? "").trim();
      const loginGen = (input.loginGeneration ?? input.runtimeConfig?.antigravityLoginGeneration ?? "").trim();
      return accountId ? `acp:antigravity:${accountId}:${loginGen}` : "acp:antigravity";
    }
    const cursorAccountId = (input.accountId ?? input.runtimeConfig?.cursorAccountId ?? "").trim();
    return cursorAccountId ? `acp:${agent}:${cursorAccountId}` : `acp:${agent}`;
  }
  if (input.coreKind === "codex") {
    const codexProviderId = (input.codexProviderId ?? resolveCodexProviderId(input.runtimeConfig) ?? "").trim();
    const authMode = input.codexAuthMode ?? (codexProviderId ? "api" : resolveCodexAuthMode(input.runtimeConfig));
    if (authMode === "login") return "codex:login";
    if (authMode === "api") return codexProviderId ? `codex:api:${codexProviderId}` : "codex:api";
    return "codex";
  }
  return input.coreKind;
}

export function isSameHandoffHarness(
  from: Pick<ContextHandoffEndpoint, "coreKind" | "acpAgentId">,
  to: Pick<ContextHandoffEndpoint, "coreKind" | "acpAgentId">,
): boolean {
  if (from.coreKind !== to.coreKind) return false;
  if (from.coreKind === "acp") {
    const fromAgent = from.acpAgentId === "antigravity" ? "antigravity" : "cursor";
    const toAgent = to.acpAgentId === "antigravity" ? "antigravity" : "cursor";
    return fromAgent === toAgent;
  }
  return true;
}

export function buildContextHandoffEndpoint(input: {
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
  runtimeConfig?: Pick<
    ThreadRuntimeConfig,
    | "antigravityAccountId"
    | "antigravityLoginGeneration"
    | "cursorAccountId"
    | "orchestrationSelection"
    | "mainAgentModelOverride"
    | "resolvedOrchestrationSnapshot"
  >;
  accountId?: string;
  accountLabel?: string;
  loginGeneration?: string;
  codexAuthMode?: CodexAuthMode;
  codexProviderId?: string;
}): ContextHandoffEndpoint {
  const acpAgentId =
    input.coreKind === "acp"
      ? (input.acpAgentId ??
        (input.runtimeConfig?.antigravityAccountId
          ? "antigravity"
          : input.runtimeConfig?.cursorAccountId
            ? "cursor"
            : input.accountId
              ? "antigravity"
              : "cursor"))
      : undefined;
  const accountId =
    input.accountId ??
    (acpAgentId === "antigravity"
      ? input.runtimeConfig?.antigravityAccountId
      : acpAgentId === "cursor"
        ? input.runtimeConfig?.cursorAccountId
        : undefined);
  const loginGeneration =
    input.loginGeneration ??
    (acpAgentId === "antigravity" ? input.runtimeConfig?.antigravityLoginGeneration : undefined);
  const rawCodexProviderId =
    input.coreKind === "codex"
      ? (input.codexProviderId ?? resolveCodexProviderId(input.runtimeConfig))?.trim()
      : undefined;
  const codexAuthMode =
    input.coreKind === "codex"
      ? (input.codexAuthMode ?? (rawCodexProviderId ? "api" : resolveCodexAuthMode(input.runtimeConfig)))
      : undefined;
  const codexProviderId =
    codexAuthMode === "api" && rawCodexProviderId ? rawCodexProviderId : undefined;
  const bindingKey = resolveHarnessBindingKey({
    coreKind: input.coreKind,
    ...(acpAgentId ? { acpAgentId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(loginGeneration !== undefined ? { loginGeneration } : {}),
    ...(codexAuthMode ? { codexAuthMode } : {}),
    ...(codexProviderId ? { codexProviderId } : {}),
  });
  return {
    coreKind: input.coreKind,
    ...(acpAgentId ? { acpAgentId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(input.accountLabel ? { accountLabel: input.accountLabel } : {}),
    ...(loginGeneration !== undefined ? { loginGeneration } : {}),
    ...(codexAuthMode ? { codexAuthMode } : {}),
    ...(codexProviderId ? { codexProviderId } : {}),
    bindingKey,
  };
}

export function parseContextHandoffEndpoint(value: unknown): ContextHandoffEndpoint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const coreKind = record.coreKind;
  if (coreKind !== "claude" && coreKind !== "codex" && coreKind !== "pi" && coreKind !== "acp") {
    return undefined;
  }
  const bindingKey = typeof record.bindingKey === "string" && record.bindingKey.trim()
    ? record.bindingKey.trim()
    : undefined;
  if (!bindingKey) return undefined;
  const acpAgentId =
    record.acpAgentId === "antigravity" || record.acpAgentId === "cursor"
      ? record.acpAgentId
      : undefined;
  const accountId = typeof record.accountId === "string" && record.accountId.trim() ? record.accountId.trim() : undefined;
  const accountLabel =
    typeof record.accountLabel === "string" && record.accountLabel.trim() ? record.accountLabel.trim() : undefined;
  const loginGeneration =
    typeof record.loginGeneration === "string" && record.loginGeneration.trim()
      ? record.loginGeneration.trim()
      : undefined;
  const codexProviderFromKey =
    bindingKey.startsWith("codex:api:") && bindingKey.slice("codex:api:".length).trim()
      ? bindingKey.slice("codex:api:".length).trim()
      : undefined;
  const codexAuthMode: CodexAuthMode | undefined =
    record.codexAuthMode === "login" || record.codexAuthMode === "api"
      ? record.codexAuthMode
      : bindingKey === "codex:login"
        ? "login"
        : bindingKey === "codex:api" || Boolean(codexProviderFromKey)
          ? "api"
          : undefined;
  const codexProviderId =
    codexAuthMode === "api"
      ? ((typeof record.codexProviderId === "string" && record.codexProviderId.trim()
          ? record.codexProviderId.trim()
          : codexProviderFromKey) ?? undefined)
      : undefined;
  return {
    coreKind,
    ...(acpAgentId ? { acpAgentId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(accountLabel ? { accountLabel } : {}),
    ...(loginGeneration !== undefined ? { loginGeneration } : {}),
    ...(codexAuthMode ? { codexAuthMode } : {}),
    ...(codexProviderId ? { codexProviderId } : {}),
    bindingKey,
  };
}

export function parsePendingContextHandoffSummary(value: unknown): PendingContextHandoffSummary | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const from = parseContextHandoffEndpoint(record.from);
  const to = parseContextHandoffEndpoint(record.to);
  const strategy = record.strategy === "full" || record.strategy === "delta" ? record.strategy : undefined;
  const switchedAt = typeof record.switchedAt === "string" && record.switchedAt.trim() ? record.switchedAt : undefined;
  if (!from || !to || !strategy || !switchedAt) return undefined;
  const anchorSeq =
    typeof record.anchorSeq === "number" && Number.isFinite(record.anchorSeq) && record.anchorSeq >= 0
      ? Math.floor(record.anchorSeq)
      : undefined;
  return {
    from,
    to,
    strategy,
    switchedAt,
    ...(anchorSeq !== undefined ? { anchorSeq } : {}),
  };
}

export function parseContextHandoffDetailPayload(value: unknown): ContextHandoffDetailPayload | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const handoffId = typeof record.handoffId === "string" && record.handoffId.trim() ? record.handoffId.trim() : undefined;
  const from = parseContextHandoffEndpoint(record.from);
  const to = parseContextHandoffEndpoint(record.to);
  const strategy = record.strategy === "full" || record.strategy === "delta" ? record.strategy : undefined;
  const deliveryMode =
    record.deliveryMode === "codex_inject_items" || record.deliveryMode === "inline_prompt"
      ? record.deliveryMode
      : undefined;
  const selectedCount = typeof record.selectedCount === "number" && Number.isFinite(record.selectedCount) ? record.selectedCount : 0;
  const omittedCount = typeof record.omittedCount === "number" && Number.isFinite(record.omittedCount) ? record.omittedCount : 0;
  const estimatedTokens = typeof record.estimatedTokens === "number" && Number.isFinite(record.estimatedTokens) ? record.estimatedTokens : 0;
  const coveredSeqFrom = typeof record.coveredSeqFrom === "number" && Number.isFinite(record.coveredSeqFrom) ? record.coveredSeqFrom : 0;
  const coveredSeqTo = typeof record.coveredSeqTo === "number" && Number.isFinite(record.coveredSeqTo) ? record.coveredSeqTo : 0;
  const observedAt = typeof record.observedAt === "string" && record.observedAt.trim() ? record.observedAt : undefined;
  const reason = typeof record.reason === "string" && record.reason.trim() ? record.reason.trim() : undefined;
  if (!handoffId || !from || !to || !strategy || !deliveryMode || !observedAt) return undefined;
  return {
    handoffId,
    from,
    to,
    strategy,
    deliveryMode,
    selectedCount,
    omittedCount,
    estimatedTokens,
    coveredSeqFrom,
    coveredSeqTo,
    observedAt,
    ...(reason ? { reason } : {}),
  };
}
