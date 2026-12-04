/**
 * Cursor ACP often ends a turn with only a RetriableError / resource_exhausted
 * envelope as the assistant text while still returning stopReason `end_turn`.
 * That must become `run.terminal` failed — not a completed narrative reply.
 */
export function isAcpProviderExhaustionMessage(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) {
    return false;
  }
  if (/^(Error:\s*)?RetriableError\b/i.test(trimmed)) {
    return true;
  }
  if (/^(Error:\s*)?ConnectError:\s*\[resource_exhausted\]/i.test(trimmed)) {
    return true;
  }
  if (/^ERROR_RESOURCE_EXHAUSTED\b/i.test(trimmed)) {
    return true;
  }
  // Single-line short envelopes such as `Error: T: [resource_exhausted] Error`.
  if (
    !trimmed.includes("\n") &&
    trimmed.length < 240 &&
    /^(Error:|ConnectError:)/i.test(trimmed) &&
    /\[resource_exhausted\]/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}

/**
 * Split a Cursor ACP assistant payload into optional real body + trailing
 * exhaustion envelope. HAPI: narrative, blank line, then `Error: T: [resource_exhausted]`.
 * Returns null when the message is not an exhaustion envelope (whole or trailing).
 */
export function splitAcpProviderExhaustion(message: string): { body: string; envelope: string } | null {
  const trimmed = message.trim();
  if (!trimmed) {
    return null;
  }
  if (isAcpProviderExhaustionMessage(trimmed)) {
    return { body: "", envelope: trimmed };
  }
  const paragraphs = trimmed.split(/\n\s*\n/);
  if (paragraphs.length >= 2) {
    const last = paragraphs[paragraphs.length - 1]!.trim();
    if (isAcpProviderExhaustionMessage(last)) {
      return { body: paragraphs.slice(0, -1).join("\n\n").trim(), envelope: last };
    }
  }
  const lines = trimmed.split("\n");
  if (lines.length >= 2) {
    const last = lines[lines.length - 1]!.trim();
    if (isAcpProviderExhaustionMessage(last)) {
      return { body: lines.slice(0, -1).join("\n").trim(), envelope: last };
    }
  }
  return null;
}

/**
 * Antigravity CLI surfaces upstream/transport termination errors as an
 * `agent_message_chunk` prefixed with `⚠ ` and still ends `session/prompt`
 * with `stopReason: "end_turn"`. Keep this distinct from Cursor's retriable
 * exhaustion predicate so non-retriable errors (e.g. 400 INVALID_ARGUMENT)
 * are never blindly auto-retried or rewritten as generic overload copy.
 */
const ANTIGRAVITY_WARNING_PREFIX_RE = /^⚠\uFE0F?\s+/;
const ANTIGRAVITY_ERROR_RE =
  /^(?:[A-Z][A-Z0-9_]{2,}\s*\((?:code\s+)?\d{3}\)\s*:|HTTP\s+[45]\d\d\b|transport error\b|agent executor error:|Agent execution terminated due to error\b|ERROR_[A-Z0-9_]+\b)/;

export function isAntigravityIndividualQuotaError(error: string): boolean {
  return /^Individual quota reached\.(?:\s|$)/.test(error.trim());
}

export function isAntigravityNetworkIssueError(error: string): boolean {
  return error.trim() === "There was a network issue connecting to the server, please try again.";
}

export function isAntigravityErrorMessage(message: string): boolean {
  const trimmed = message.trim();
  if (trimmed.includes("\n") || !ANTIGRAVITY_WARNING_PREFIX_RE.test(trimmed)) {
    return false;
  }
  const error = stripAntigravityWarningPrefix(trimmed);
  return ANTIGRAVITY_ERROR_RE.test(error) ||
    isAntigravityIndividualQuotaError(error) ||
    isAntigravityNetworkIssueError(error);
}

function stripAntigravityWarningPrefix(message: string): string {
  return message.replace(ANTIGRAVITY_WARNING_PREFIX_RE, "").trim();
}

/**
 * Split an Antigravity ACP assistant payload into optional real body + trailing
 * `⚠ ...` error envelope. Returns null when no error envelope is present.
 */
export function splitAntigravityErrorMessage(
  message: string,
): { body: string; envelope: string; error: string } | null {
  const trimmed = message.trim();
  if (!trimmed) {
    return null;
  }
  if (isAntigravityErrorMessage(trimmed)) {
    return { body: "", envelope: trimmed, error: stripAntigravityWarningPrefix(trimmed) };
  }
  const paragraphs = trimmed.split(/\n\s*\n/);
  if (paragraphs.length >= 2) {
    const last = paragraphs[paragraphs.length - 1]!.trim();
    if (isAntigravityErrorMessage(last)) {
      return {
        body: paragraphs.slice(0, -1).join("\n\n").trim(),
        envelope: last,
        error: stripAntigravityWarningPrefix(last),
      };
    }
  }
  const lines = trimmed.split("\n");
  if (lines.length >= 2) {
    const last = lines[lines.length - 1]!.trim();
    if (isAntigravityErrorMessage(last)) {
      return {
        body: lines.slice(0, -1).join("\n").trim(),
        envelope: last,
        error: stripAntigravityWarningPrefix(last),
      };
    }
  }
  return null;
}

/**
 * Zero-output ACP failure: no tools, no thinking, and either no agent text
 * or only a provider error/exhaustion envelope. Callers should discard the turn.
 */
export function isAcpUnstartedProviderFailure(input: {
  agentText: string;
  sawTool: boolean;
  sawThought: boolean;
}): boolean {
  if (input.sawTool || input.sawThought) {
    return false;
  }
  const trimmed = input.agentText.trim();
  return !trimmed || isAcpProviderExhaustionMessage(trimmed) || isAntigravityErrorMessage(trimmed);
}
