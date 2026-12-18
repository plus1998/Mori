import {
  AGY_OBSERVED_CHILD_ROLE,
  agyChildActivityId,
  normalizeAgyChildSessionId,
  readAgyChildActivitySessionId,
  readAgyForwardedChildSessionId,
  type ConversationAgent,
  type ConversationToolCall,
} from "@eco/shared";

function fields(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
}

/** Root-forwarded tool activity recorded by Agy before ACP exposed the child session. */
export function agyForwardedToolOwner(tool: ConversationToolCall): string | undefined {
  const child = readAgyForwardedChildSessionId(tool.toolCallId, fields(tool.input).subagentConversationId);
  return child ? agyChildActivityId(tool.conversationId, child) : undefined;
}

export function agyForwardedActivityAgent(
  conversationId: string,
  sessionId: string,
  sequence: number,
  at?: string,
): ConversationAgent {
  return {
    agentId: agyChildActivityId(conversationId, sessionId), conversationId,
    kind: "subagent", role: AGY_OBSERVED_CHILD_ROLE, status: "unknown", versionSeq: sequence,
    ...(at && { startedAt: at }),
  };
}

/** Live forwarding can precede the bootstrap or any ACP subagent_update. */
export function collectAgyForwardedActivityAgents(
  agents: ReadonlyMap<string, ConversationAgent>,
  tools: Iterable<ConversationToolCall>,
): ReadonlyMap<string, ConversationAgent> {
  let result: Map<string, ConversationAgent> | undefined;
  for (const tool of tools) {
    const owner = tool.agentInstanceId ?? tool.agentId;
    if (owner && agents.get(owner)?.kind === "subagent") continue;
    const key = agyForwardedToolOwner(tool);
    if (!key || (result ?? agents).has(key)) continue;
    const child = readAgyChildActivitySessionId(key, tool.conversationId);
    if (!child) continue;
    (result ??= new Map(agents)).set(key,
      agyForwardedActivityAgent(tool.conversationId, child, tool.createdSeq, tool.occurredAt));
  }
  return result ?? agents;
}

/** Match only an explicit SessionContent target to an already observed child. */
export function attachAgyActivityDelegations(
  agents: ReadonlyMap<string, ConversationAgent>,
  tools: Iterable<ConversationToolCall>,
): ReadonlyMap<string, ConversationAgent> {
  const byChild = new Map<string, ConversationToolCall | null>();
  const visibleCalls = new Set<string>();
  for (const tool of tools) {
    if (tool.name !== "Agent") continue;
    visibleCalls.add(tool.toolCallId);
    if (tool.status === "failed" || tool.status === "cancelled") continue;
    const child = normalizeAgyChildSessionId(fields(tool.input).agyDelegatedSessionId);
    if (!child) continue;
    const key = agyChildActivityId(tool.conversationId, child);
    if (!agents.has(key)) continue; // A reference is not evidence of a new child.
    // A child can be reused; never pick an arbitrary launch, role or prompt from multiple calls.
    byChild.set(key, byChild.has(key) ? null : tool);
  }
  let result: Map<string, ConversationAgent> | undefined;
  for (const [key, agent] of agents) {
    if (!readAgyChildActivitySessionId(key, agent.conversationId)) continue;
    const oldCallPresent = agent.parentToolCallId && visibleCalls.has(agent.parentToolCallId);
    const link = byChild.get(key);
    if (link === undefined && !oldCallPresent) continue; // Existing read-side history not present in this window.
    const next = { ...agent };
    if (!link || (agent.parentToolCallId && agent.parentToolCallId !== link.toolCallId)) {
      delete next.parentToolCallId;
      delete next.delegationPrompt;
      next.role = AGY_OBSERVED_CHILD_ROLE;
    } else {
      const data = fields(link.input);
      next.parentToolCallId = link.toolCallId;
      const role = typeof data.agyDelegationRole === "string" ? data.agyDelegationRole.trim() : undefined;
      const prompt = typeof data.agyDelegationPrompt === "string" ? data.agyDelegationPrompt.trim() : undefined;
      next.role = role || AGY_OBSERVED_CHILD_ROLE;
      if (prompt) next.delegationPrompt = prompt;
    }

    if (next.parentToolCallId !== agent.parentToolCallId || next.delegationPrompt !== agent.delegationPrompt ||
        next.role !== agent.role) {
      (result ??= new Map(agents)).set(key, next);
    }
  }
  return result ?? agents;
}
