/** Matches `@eco/runtime` `ACP_SUBAGENT_AGENT_ID_PREFIX` / `acpSubagentAgentId`. */
export const ACP_SUBAGENT_AGENT_ID_PREFIX = "acp-sub:";

/** Cursor ACP nested subagent Cards are minted from `cursor/task` as `acp-sub:*`. */
export function isAcpSubagentAgentId(agentId: string | undefined | null): boolean {
  const id = typeof agentId === "string" ? agentId.trim() : "";
  return id.startsWith(ACP_SUBAGENT_AGENT_ID_PREFIX);
}

const ACP_SUBAGENT_FORWARDED_TOOL_CALL_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(.+)$/i;

export interface AcpSubagentForwardedToolCall {
  subagentConversationId: string;
  innerToolCallId: string;
}

/**
 * Antigravity `agy acp` forwards permission-gated subagent tool calls onto the
 * parent session with `<childConversationId>:<innerToolCallId>`.
 */
export function parseAcpSubagentForwardedToolCallId(
  toolCallId: string | undefined | null,
): AcpSubagentForwardedToolCall | undefined {
  const trimmed = typeof toolCallId === "string" ? toolCallId.trim() : "";
  if (!trimmed) {
    return undefined;
  }
  const match = ACP_SUBAGENT_FORWARDED_TOOL_CALL_RE.exec(trimmed);
  if (!match?.[1] || !match[2]?.trim()) {
    return undefined;
  }
  return {
    subagentConversationId: match[1].toLowerCase(),
    innerToolCallId: match[2].trim(),
  };
}

export function formatShortSubagentConversationId(conversationId: string): string {
  const trimmed = conversationId.trim();
  return trimmed.slice(0, 6);
}
