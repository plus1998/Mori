import { AGY_OBSERVED_CHILD_ROLE, readAgyChildActivitySessionId, type AgentEvent } from "@eco/shared";
import type { ConversationV2Store } from "./conversation-v2-store";

export function appendAgyChildObservation(
  store: ConversationV2Store,
  conversationId: string,
  event: AgentEvent,
  now = new Date().toISOString(),
): boolean {
  if (event.type !== "agent.started" || !event.agentId ||
      !readAgyChildActivitySessionId(event.agentId, conversationId) ||
      !event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) return false;
  const { source, status, title } = event.payload as Record<string, unknown>;
  if (source !== "agy_child_observation") return false;
  const state = status === "running" || status === "requires_action" || status === "idle" ||
    status === "failed" || status === "cancelled" || status === "completed" ? status : "unknown";
  // Passive read-side evidence. Agy owns execution/authorization; this is not a
  // lifecycle-billing fact, nor a grant to send a prompt or cancel a child.
  store.appendRuntime({
    conversationId, eventId: event.id, type: "agent.created", occurredAt: now,
    agentId: event.agentId, agentInstanceId: event.agentId,
    payload: {
      authority: "agy_child_observation", kind: "subagent", role: AGY_OBSERVED_CHILD_ROLE,
      status: state,
      ...(typeof title === "string" && title.trim() ? { taskName: title.trim() } : {}),
    },
  });
  return true;
}
