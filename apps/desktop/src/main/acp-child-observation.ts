import { createHash } from "node:crypto";
import { mapAcpSessionUpdate, type AcpObservedChildActivity } from "@eco/runtime";
import {
  AGY_OBSERVED_CHILD_ROLE,
  agyObservedChildToolCallId,
  readAgyChildActivitySessionId,
  readAgyForwardedChildSessionId,
  type AgentEvent,
  type ConversationEventInput,
  type ConversationMessageChannel,
  type ConversationToolCall,
} from "@eco/shared";
import type { ConversationV2Store } from "./conversation-v2-store";

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stableId(prefix: string, ...parts: string[]): string {
  return prefix + createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function observedStatus(event: AcpObservedChildActivity["event"]): string {
  if (event.kind === "detached") return "unknown";
  const { state, stopReason } = event.child;
  if (state !== "idle") return state ?? "unknown";
  if (stopReason === "end_turn") return "completed";
  if (stopReason === "cancelled") return "cancelled";
  if (stopReason === "error") return "failed";
  return "idle";
}

const terminalTool = (row: ConversationToolCall): boolean =>
  row.status === "completed" || row.status === "failed" || row.status === "cancelled";

const MAX_OPEN_MESSAGES_PER_CHILD = 128;

/** Passive ACP v1 evidence never enters the foreground run or billing pipelines. */
export class AcpChildObservationRecorder {
  private readonly messages = new Map<string, Map<string, string>>();

  record(store: ConversationV2Store, activity: AcpObservedChildActivity): void {
    const { threadId: conversationId, agentId, eventId, observedAt: occurredAt, event } = activity;
    const alias = readAgyChildActivitySessionId(agentId, conversationId);
    if (activity.agyAliasSessionId !== alias || (!alias && !/^acp-observed:[0-9a-f]{64}$/.test(agentId))) return;
    const run = store.getRun(conversationId, activity.anchorRunId);
    if (!run) {
      if (event.kind === "detached") this.forget(agentId);
      return;
    }
    const owner = { conversationId, occurredAt, agentId, agentInstanceId: agentId };
    if (event.kind !== "update") {
      const status = observedStatus(event);
      const old = this.messages.get(agentId);
      const terminalText = status === "completed" ? "final" : status === "cancelled" || status === "failed" ? status : undefined;
      const events: ConversationEventInput[] = [{
        ...owner, eventId, type: "agent.created",
        ...(activity.parentAgentId && { parentAgentInstanceId: activity.parentAgentId }),
        payload: {
          authority: "acp_child_observation", kind: "subagent",
          role: activity.acpAgentId === "antigravity" ? AGY_OBSERVED_CHILD_ROLE : "general-purpose",
          status,
          ...(event.child.title?.trim() && { taskName: event.child.title.trim() }),
        },
      }];
      if (terminalText && old) {
        for (const messageId of old.values()) {
          events.push({ ...owner, eventId: `${eventId}:${messageId}`, messageId,
            type: "message.finalized", payload: { status: terminalText } });
        }
      }
      store.appendBatch(events);
      if (status !== "running" && status !== "requires_action") this.forget(agentId);
      return;
    }
    // The identity announcement must have made it to durable storage before attached output.
    if (!store.hasAgentInstance(conversationId, agentId)) return;
    const update = event.update;
    if (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_thought_chunk") {
      const content = fields(update.content);
      if (content.type !== "text" || typeof content.text !== "string" || !content.text) return;
      const channel: ConversationMessageChannel = update.sessionUpdate === "agent_thought_chunk" ? "thinking" : "answer";
      const explicitId = typeof update.messageId === "string" ? update.messageId.slice(0, 512) : "";
      const slotKey = JSON.stringify([channel, explicitId]);
      const open = this.messages.get(agentId);
      const messageId = open?.get(slotKey);
      const status = observedStatus(event);
      const terminalText = status === "completed" ? "final" : status === "cancelled" || status === "failed" ? status : undefined;
      const canStream = status === "running" || status === "requires_action";
      if (messageId) {
        store.appendRuntime({ ...owner, eventId, messageId, type: "message.delta", payload: { delta: content.text } });
      } else {
        if (open && open.size >= MAX_OPEN_MESSAGES_PER_CHILD && canStream) return;
        const newId = stableId("acp-child-message:", agentId, eventId, slotKey);
        // turnId is only the ordering anchor. Omitting runId prevents a late message
        // from rewriting which retry/parent run this turn uses as its active run.
        // Draft body remains evidence even when an idle/disconnect has no final status.
        store.appendRuntime({
          ...owner, eventId, turnId: run.turnId, messageId: newId, type: "message.created",
          payload: { role: "assistant", channel, body: content.text, status: terminalText ?? "streaming" },
        });
        if (canStream) {
          const slots = open ?? new Map<string, string>();
          slots.set(slotKey, newId);
          this.messages.set(agentId, slots);
        }
      }
      return;
    }
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
    if (typeof update.toolCallId !== "string" || !update.toolCallId.trim() || update.toolCallId.length > 512) return;
    const toolCallId = alias
      ? agyObservedChildToolCallId(conversationId, alias, update.toolCallId)
      : stableId("acp-child-tool:", agentId, update.toolCallId);
    const previous = store.findTool(conversationId, toolCallId);
    const record = fields(previous?.input);
    // Agy can mirror the same command onto its root stream. Write the exact
    // matching row in place, never promote a different child's tool or move its run.
    if (previous && previous.agentInstanceId !== agentId &&
      (!alias || previous.runId !== run.runId ||
        readAgyForwardedChildSessionId(toolCallId, record.subagentConversationId) !== alias ||
        (previous.agentInstanceId && store.hasAgentInstance(conversationId, previous.agentInstanceId, "subagent")))) return;
    const toolStatus = update.status === "completed" ? "completed" :
      update.status === "failed" || update.status === "cancelled" ? "failed" : undefined;
    const contextTools = new Map<string, { tool_name: string; input: Record<string, unknown> }>();
    if (previous) contextTools.set(toolCallId, { tool_name: previous.name, input: record });
    const normalized = mapAcpSessionUpdate({
      sessionId: event.child.sessionId,
      update: { ...update, toolCallId },
    }, {
      threadId: conversationId, sessionRunId: run.runId, agentId,
      acpAgentId: activity.acpAgentId, tools: contextTools,
      ...(activity.acpAgentId === "antigravity" && { agyObservedChildSessionId: event.child.sessionId }),
    });
    const start = normalized.find(item => item.type === "tool.started");
    const finish = toolStatus ? normalized.find(item => item.type === "tool.completed" || item.type === "tool.failed") : undefined;
    const data = fields((finish ?? start)?.payload);
    const name = typeof data.tool_name === "string" ? data.tool_name : previous?.name ??
      (typeof update.title === "string" && update.title.trim() ? update.title.slice(0, 256) : "ACP tool");
    const type = toolStatus === "completed" ? "tool.completed" : toolStatus === "failed" ? "tool.failed" :
      previous ? "tool.updated" : "tool.started";
    const input = {
      ...record, ...fields(data.input), ...(alias && { subagentConversationId: alias }),
    };
    const output = data.output ?? data.content ?? update.content ?? update.rawOutput ??
      (toolStatus && update.status === "cancelled" ? "ACP：工具已取消" : undefined);
    if (previous && terminalTool(previous)) return;
    store.appendRuntime({
      conversationId, eventId, occurredAt, toolCallId, type, runId: previous?.runId ?? run.runId,
      ...(previous
        ? { ...(previous.agentId && { agentId: previous.agentId }),
            ...(previous.agentInstanceId && { agentInstanceId: previous.agentInstanceId }) }
        : { agentId, agentInstanceId: agentId }),
      payload: { authority: "acp_child_observation", name, input, ...(output !== undefined && { output }),
        ...(type === "tool.failed" ? { status: "failed" } : type === "tool.completed" ? { status: "completed" } : {}) },
    });
  }

  forget(agentId: string): void {
    this.messages.delete(agentId);
  }

  /** If the exact native tool already has a child owner, the root copy may add output but cannot change its owner. */
  recordAgyRootMirror(
    store: ConversationV2Store, conversationId: string, event: AgentEvent,
    currentConnectionClaims: (sessionId: string) => boolean,
  ): boolean {
    if (event.type !== "tool.started" && event.type !== "tool.completed" && event.type !== "tool.failed") return false;
    const data = fields(event.payload);
    if (typeof data.tool_use_id !== "string") return false;
    const alias = readAgyForwardedChildSessionId(data.tool_use_id, data.subagent_conversation_id);
    if (!alias) return false;
    const tool = store.findTool(conversationId, data.tool_use_id);
    if (!tool?.agentInstanceId ||
      !store.hasAgentInstance(conversationId, tool.agentInstanceId, "subagent") ||
      readAgyChildActivitySessionId(tool.agentInstanceId, conversationId) !== alias) return false;
    // A locally confirmed native owner may be from an older connection. A root
    // mirror cannot reassign it; only this connection's claimed alias may enrich it.
    if (!currentConnectionClaims(alias)) return true;
    if (event.type !== "tool.started" && !terminalTool(tool)) {
      const output = data.output ?? data.content;
      store.appendRuntime({
        conversationId, eventId: event.id, occurredAt: event.timestamp, toolCallId: tool.toolCallId,
        type: event.type, runId: tool.runId, agentInstanceId: tool.agentInstanceId,
        ...(tool.agentId && { agentId: tool.agentId }),
        payload: { name: tool.name, ...(output !== undefined && { output }) },
      });
    }
    return true;
  }
}
