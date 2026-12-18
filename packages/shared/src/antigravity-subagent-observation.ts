/** Display identity only. A reference here never grants control of an ACP session. */
export const AGY_OBSERVED_CHILD_ROLE = "agy-unconfirmed";
const PREFIX = "agy-child:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeAgyChildSessionId(value: unknown): string | undefined {
  // UUIDs are case-insensitive. Other ACP session IDs are opaque and case-sensitive.
  if (typeof value !== "string" || !value || value !== value.trim() ||
    value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  // JSON-RPC can carry an unpaired surrogate; do not let one break the stream encoder.
  try { encodeURIComponent(value); } catch { return undefined; }
  return UUID.test(value) ? value.toLowerCase() : value;
}

export function agyChildActivityId(conversationId: string, sessionId: string): string {
  return PREFIX + encodeURIComponent(conversationId) + ":" +
    encodeURIComponent(normalizeAgyChildSessionId(sessionId) ?? sessionId);
}

export function readAgyChildActivitySessionId(agentId: unknown, conversationId?: string): string | undefined {
  if (typeof agentId !== "string" || !agentId.startsWith(PREFIX)) return undefined;
  const separator = agentId.indexOf(":", PREFIX.length);
  if (separator < 0) return undefined;
  try {
    const conversation = decodeURIComponent(agentId.slice(PREFIX.length, separator));
    const session = normalizeAgyChildSessionId(decodeURIComponent(agentId.slice(separator + 1)));
    return session && (conversationId === undefined || conversationId === conversation) &&
      agyChildActivityId(conversation, session) === agentId ? session : undefined;
  } catch { return undefined; }
}

export function readAgyForwardedChildSessionId(toolCallId: string, reported: unknown): string | undefined {
  const native = normalizeAgyChildSessionId(reported);
  if (!native || !UUID.test(native)) return undefined;
  // A role name, model text or arbitrary field in a tool input is not evidence.
  // Older Agy activity includes both the original forwarded call ID and this explicit origin.
  return toolCallId.slice(0, 36).toLowerCase() === native &&
    toolCallId[36] === ":" && toolCallId.slice(37).trim() ? native : undefined;
}

export function agyObservedChildToolCallId(conversationId: string, sessionId: string, toolCallId: string): string {
  // Match Agy's forwarded call identity if the same UUID/call was already
  // visible on the parent transport; some native streams expose just one view.
  return UUID.test(sessionId) ? `${sessionId}:${toolCallId}` :
    `agy-tool:${encodeURIComponent(conversationId)}:${encodeURIComponent(sessionId)}:${toolCallId}`;
}
