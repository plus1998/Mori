import type {
  GatewayCodexTurnMetadata,
  GatewayRequestLifecycleEvent,
  GatewayUpstreamErrorInfo,
  UpstreamKind,
} from "./types.js";

type Envelope = "encrypted" | "plaintext" | "unknown";
type Failure = "authorization" | "quota" | "rate-limit" | "task-format-rejected" | "protocol" |
  "transport" | "other";
type Phase = "admission" | "response" | "transport" | "http" | "stream" | "protocol";

export interface CodexDelegationDiagnostic {
  mode: "v2";
  requestKind: "turn" | "compaction";
  envelope: Envelope;
  upstreamKind: UpstreamKind;
  /** Only a locally resolved opaque candidate ID, never a model name or caller-supplied alias. */
  candidateId?: string;
  phase: "request" | Phase;
  outcome: "observed" | "completed" | "cancelled" | Failure;
}

export type CodexDelegationDiagnosticObserver = (event: CodexDelegationDiagnostic) => void;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

/** The V2 agent message is distinct from reasoning and compaction items, which
 * can also contain an encrypted_content field. Never inspect task text or decode opaque bytes. */
function observeEnvelope(input: unknown): Envelope | undefined {
  if (!Array.isArray(input)) return undefined;
  let envelope: Envelope | undefined;
  for (const item of input) {
    const record = asRecord(item);
    if (record?.type !== "agent_message") continue;
    envelope ??= "unknown";
    if (!Array.isArray(record.content)) continue;
    for (const content of record.content) {
      const part = asRecord(content);
      if (part?.type === "encrypted_content" &&
          typeof part.encrypted_content === "string" && part.encrypted_content.length > 0) return "encrypted";
      if (part?.type === "input_text") envelope = "plaintext";
    }
  }
  return envelope;
}

/** Only categorize explicit task-format errors; a generic 4xx, auth error, or
 * encryption error with no evidence about the delegated task is not such a rejection. */
export function classifyCodexDelegationFailure(
  status: number | undefined,
  stage: Phase,
  error?: GatewayUpstreamErrorInfo,
): Failure {
  const code = error?.code?.toLowerCase();
  // Subscription admission can report a known quota error with HTTP 403.
  if (status === 402 || code === "insufficient_quota" || code === "subscription_sharing_usage_limit_exceeded") {
    return "quota";
  }
  if (status === 401 || status === 403 ||
      code === "invalid_api_key" || code === "authentication_error" || code === "model_not_authorized") {
    return "authorization";
  }
  if (status === 429 || code === "rate_limit_exceeded" || code === "rate_limit_error") return "rate-limit";
  if (stage === "transport") return "transport";
  const message = error?.message ?? "";
  if (/\b(?:unsupported|unknown|invalid) input item type:\s*["']?agent_message\b/i.test(message) ||
      /\b(?:unsupported|unknown|invalid) content part type:\s*["']?encrypted_content\b/i.test(message)) {
    return "task-format-rejected";
  }
  if (stage === "protocol" || code === "unsupported_protocol" ||
      code === "unsupported_parameter" || code === "incomplete_stream") return "protocol";
  return "other";
}

const SAFE_FAILURE_MESSAGES: Record<Failure, string> = {
  authorization: "The endpoint did not authorize this Codex SubAgents request.",
  quota: "The selected connection reported a usage limit.",
  "rate-limit": "The selected connection is rate limited.",
  "task-format-rejected": "The selected endpoint rejected this Codex V2 task format. Choose a compatible model.",
  protocol: "The selected endpoint could not handle this Codex SubAgents request.",
  transport: "Could not connect to the selected endpoint.",
  other: "The selected endpoint returned an error while running the Codex SubAgents request.",
};

/** Normal activity and credential handlers must not retain a provider echo
 * either. Preserve only known control codes used by existing consumers. */
export function safeCodexDelegationError(
  status: number | undefined, stage: Phase, error?: GatewayUpstreamErrorInfo,
): GatewayUpstreamErrorInfo {
  const code = error?.code;
  const controlCode = code === "subscription_sharing_usage_limit_exceeded" || code === "context_length_exceeded" ||
    code === "subscription_sharing_user_not_eligible" || code === "model_not_found" ? code : undefined;
  return { message: SAFE_FAILURE_MESSAGES[classifyCodexDelegationFailure(status, stage, error)],
    ...(controlCode ? { code: controlCode } : {}) };
}

export function safeCodexDelegationLifecycleEvent(event: GatewayRequestLifecycleEvent): GatewayRequestLifecycleEvent {
  if (event.type === "upstream.failed" || event.type === "logical.failed") {
    const errorInfo = safeCodexDelegationError(event.statusCode, event.stage ?? "response", event.errorInfo);
    return { ...event, error: errorInfo.message, errorInfo };
  }
  if (event.type === "upstream.cancelled" || event.type === "logical.cancelled")
    return { ...event, reason: "Cancelled" };
  return event;
}

export function startCodexDelegationDiagnostic(input: {
  requestInput: unknown;
  metadata?: GatewayCodexTurnMetadata | undefined;
  upstreamKind: UpstreamKind;
  candidateId?: string | undefined;
  emit?: CodexDelegationDiagnosticObserver | undefined;
}) {
  const { metadata, emit, upstreamKind } = input;
  if (!emit || !metadata?.parentThreadId || metadata.parentThreadId === metadata.threadId ||
      metadata.requestKind === "prewarm") return;
  const envelope = observeEnvelope(input.requestInput);
  if (!envelope) return;
  // Production candidate IDs are generated with randomUUID. Do not serialize
  // user-provided aliases, arbitrary strings, or old model names as IDs.
  const candidateId = input.candidateId && /^cand-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.candidateId)
    ? input.candidateId : undefined;
  const summary = { mode: "v2" as const, requestKind: metadata.requestKind, envelope, upstreamKind,
    ...(candidateId ? { candidateId } : {}) };
  const report = (phase: CodexDelegationDiagnostic["phase"], outcome: CodexDelegationDiagnostic["outcome"]) => {
    // Fixed fields only. Capture no headers, account identifiers, inputs,
    // opaque content, request IDs, or provider error/response material.
    try { emit({ ...summary, phase, outcome }); } catch { /* Diagnostics must never change the request. */ }
  };
  let terminal = false;
  const finish = (phase: Phase, outcome: CodexDelegationDiagnostic["outcome"]) => {
    if (terminal) return;
    terminal = true;
    report(phase, outcome);
  };
  report("request", "observed");
  return {
    blocked: (outcome: Failure) => finish("admission", outcome),
    observe(event: GatewayRequestLifecycleEvent) {
      switch (event.type) {
        case "logical.completed":
          finish("response", "completed");
          break;
        case "logical.failed": {
          const stage = event.stage ?? "response";
          finish(stage, classifyCodexDelegationFailure(event.statusCode, stage, event.errorInfo));
          break;
        }
        case "logical.cancelled":
          finish("response", "cancelled");
          break;
      }
    },
  };
}
