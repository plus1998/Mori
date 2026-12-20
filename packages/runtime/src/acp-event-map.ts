import { randomUUID } from "node:crypto";
import {
  AGY_OBSERVED_CHILD_ROLE,
  agyChildActivityId,
  agyObservedChildToolCallId,
  normalizeAgyChildSessionId,
  type AgentEvent,
  createAgentEvent,
} from "../../shared/src";
import {
  type AcpTaskRequest,
  formatAcpCursorSubagentType,
  parseAcpTaskRequest,
  parseAcpUpdateTodosRequest,
} from "./acp-cursor-extensions.js";
import {
  isAcpUnstartedProviderFailure,
  splitAcpProviderExhaustion,
  splitAntigravityErrorMessage,
} from "./acp-provider-exhaustion.js";
import { parseAcpAutoReviewMeta } from "./acp-permission.js";
import type { AcpSubagentEvent } from "./acp-types.js";
import type { AcpAgentId } from "./core-runtime.js";
import { resolveAntigravityMcpHubToolName } from "./mori-mcp-hub-tool.js";

type JsonRecord = Record<string, unknown>;

export type AcpMappedTool = {
  tool_name: string;
  input: Record<string, unknown>;
};

type AcpObservedChildMap = Map<string, {
  agentId: string;
  toolCallId: string;
  tools?: Map<string, AcpMappedTool>;
}>;

export type AcpOpenSubagent = {
  toolCallId: string;
  /** Synthetic Eco agent id so Cards/Feed can own a subagent timeline. */
  agentId: string;
  subagentType: string;
  task: string;
};

/** Prefix for synthetic Eco agent ids minted for Cursor ACP nested Agent/Task calls. */
export const ACP_SUBAGENT_AGENT_ID_PREFIX = "acp-sub:";

const ACP_SUBAGENT_FORWARDED_TOOL_CALL_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(.+)$/i;

export type AcpSubagentForwardedToolCall = {
  subagentConversationId: string;
  innerToolCallId: string;
};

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

/** Stable agent id for an ACP nested Agent/Task tool call. */
export function acpSubagentAgentId(toolCallId: string): string {
  return `${ACP_SUBAGENT_AGENT_ID_PREFIX}${toolCallId}`;
}

/** True when this agent id was minted for a Cursor ACP nested subagent. */
export function isAcpSubagentAgentId(agentId: string | undefined | null): boolean {
  const id = typeof agentId === "string" ? agentId.trim() : "";
  return id.startsWith(ACP_SUBAGENT_AGENT_ID_PREFIX);
}

export type AcpEventMapContext = {
  threadId: string;
  agentId: string;
  sessionRunId: string;
  /** Identifies which ACP CLI produced the stream (e.g. cursor vs antigravity). */
  acpAgentId?: AcpAgentId;
  /** User prompt context for Antigravity plan artifact `plan.ready` payloads. */
  userPromptForPlan?: string;
  /** Child transcript owner; set only for an announced, root-validated ACP child. */
  agyObservedChildSessionId?: string;
  /** Exact standard SessionContent links, independent of tool/lifecycle arrival order. */
  agyDelegationLinks?: Map<string, string | null>;
  /** Remember start payloads so tool_call_update completed can emit Eco tool_result. */
  tools?: Map<string, AcpMappedTool>;
  /** In-flight AskUserQuestion tool calls (keyed by toolCallId) so elicitation can anchor to them. */
  activeAskQuestions?: Map<string, Record<string, unknown>>;
  /**
   * Accumulated `agent_message_chunk` text for the current prompt turn.
   * Used so `end_turn` with only a RetriableError envelope becomes `run.terminal` failed.
   */
  agentMessageText?: { value: string };
  /** Whether this prompt turn produced tools or thinking before it failed. */
  turnProgress?: { tools: boolean; thoughts: boolean };
  /**
   * Open Agent/Task subagent tool calls keyed by toolCallId.
   * Used to stream subagent output (tool_call_update content) as message.delta
   * attributed to the parent tool via `parent_tool_use_id`.
   */
  openSubagents?: Map<string, AcpOpenSubagent>;
};

function readSubagentOutputText(content: unknown): string | undefined {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const parts = content
      .map((entry) => readSubagentOutputText(entry))
      .filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join("") : undefined;
  }
  if (!isRecord(content)) return undefined;
  if (content.type === "text" && typeof content.text === "string") return content.text;
  // ACP content blocks: { type: "content", content: { type: "text", text } }
  if (content.type === "content") {
    return readSubagentOutputText(content.content);
  }
  // Some agents stream output as { type: "output", content: "..." }.
  if (typeof content.content === "string") return content.content;
  if (typeof content.output === "string") return content.output;
  if (typeof content.text === "string") return content.text;
  return undefined;
}

/**
 * Map ACP `session/update` params (or prompt `stopReason` result) → Eco AgentEvent[].
 *
 * Cursor `agent acp` (2026.08.11-e8db854) notifies:
 * `{ sessionId, update: { sessionUpdate, ... } }`.
 * Turn end is on `session/prompt` result `{ stopReason }`, not on session/update.
 */
/**
 * Parse ACP `available_commands_update` (`update.availableCommands`) into normalized
 * slash commands. Returns `undefined` if the payload omits the array so malformed
 * notifications do not wipe out previously advertised commands.
 */
export function parseAcpAvailableCommands(
  update: Record<string, unknown> | undefined,
): import("@eco/shared").AcpAvailableCommand[] | undefined {
  if (!update || !Array.isArray(update.availableCommands)) {
    return undefined;
  }
  const seen = new Set<string>();
  const result: import("@eco/shared").AcpAvailableCommand[] = [];
  for (const entry of update.availableCommands) {
    if (!isRecord(entry) || typeof entry.name !== "string") continue;
    const rawName = entry.name.trim().replace(/^\/+/u, "").trim();
    if (!rawName || /\s/u.test(rawName)) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description =
      typeof entry.description === "string" && entry.description.trim()
        ? entry.description.trim()
        : undefined;
    const inputHint =
      isRecord(entry.input) && typeof entry.input.hint === "string" && entry.input.hint.trim()
        ? entry.input.hint.trim()
        : undefined;
    result.push({
      name: rawName,
      ...(description ? { description } : {}),
      ...(inputHint ? { inputHint } : {}),
    });
  }
  return result;
}

export function mapAcpSessionUpdate(params: unknown, ctx: AcpEventMapContext): AgentEvent[] {
  const base = {
    threadId: ctx.threadId,
    agentId: ctx.agentId,
    role: ctx.agyObservedChildSessionId ? AGY_OBSERVED_CHILD_ROLE : "main",
  };
  const id = `${ctx.threadId}:acp:${ctx.sessionRunId}:${randomUUID()}`;

  if (!isRecord(params)) {
    return [rawOutput(id, base, params)];
  }

  // Prompt RPC result — Cursor does not emit end via session/update.
  if (typeof params.stopReason === "string" && !isRecord(params.update)) {
    return [mapStopReason(id, base, params.stopReason, params, ctx)];
  }

  const update = isRecord(params.update) ? params.update : undefined;
  const kind = update && typeof update.sessionUpdate === "string" ? update.sessionUpdate : undefined;

  if (kind === "usage_update" && ctx.acpAgentId === "antigravity") {
    const { used, size } = update ?? {};
    if (typeof used !== "number" || !Number.isSafeInteger(used) || used < 0 ||
      typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) return [];
    return [createAgentEvent({ id, ...base, type: "context.usage.updated", payload: { used, size } })];
  }

  // Eco already persisted the user prompt; load replay also emits these.
  if (kind === "user_message_chunk") {
    return [];
  }

  if (kind === "available_commands_update") {
    const commands = parseAcpAvailableCommands(update);
    if (!commands) return [];
    return [
      createAgentEvent({
        id,
        ...base,
        type: "available_commands.updated",
        payload: { commands },
      }),
    ];
  }

  if (kind === "session_info_update") {
    const title = typeof update?.title === "string" ? update.title.trim() : "";
    return title
      ? [
          createAgentEvent({
            id,
            ...base,
            type: "session.title",
            payload: { title },
          }),
        ]
      : [];
  }

  if (kind === "agent_message_chunk") {
    const text = readContentText(update?.content);
    if (!text) {
      return [];
    }
    if (ctx.agentMessageText) {
      ctx.agentMessageText.value = `${ctx.agentMessageText.value}${text}`;
    }
    return [
      createAgentEvent({
        id,
        ...base,
        type: "message.delta",
        payload: ecoStreamPayload({ text, raw: params, messageId: readMessageId(update) }),
      }),
    ];
  }

  if (kind === "agent_thought_chunk") {
    const text = readContentText(update?.content);
    if (text && ctx.turnProgress) {
      ctx.turnProgress.thoughts = true;
    }
    return text
      ? [
          createAgentEvent({
            id,
            ...base,
            type: "message.delta",
            payload: ecoStreamPayload({
              text,
              raw: params,
              blockKind: "thinking",
              messageId: readMessageId(update),
            }),
          }),
        ]
      : [];
  }

  if (kind === "tool_call") {
    const toolCallId = typeof update?.toolCallId === "string" ? update.toolCallId : undefined;
    const status = typeof update?.status === "string" ? update.status : undefined;
    const forwarded = parseAcpSubagentForwardedToolCallId(toolCallId);
    const mapped = mapAcpToolStart(update);
    const agyDelegationActivity = ctx.acpAgentId === "antigravity" && mapped.tool_name === "Agent";
    const agyDelegationSessionId = agyDelegationActivity && toolCallId
      ? readAgyDelegateLink(ctx, toolCallId, update?.content) : undefined;
    const agyParentScope = ctx.acpAgentId === "antigravity" && !ctx.agyObservedChildSessionId;
    const childOrigin = ctx.agyObservedChildSessionId ?? forwarded?.subagentConversationId;
    const childToolFacts = {
      ...(agyDelegationActivity && { delegation_observation: "tool_activity_only" }),
      ...(agyDelegationSessionId !== undefined && { agy_delegated_session_id: agyDelegationSessionId }),
      ...(childOrigin && { subagent_conversation_id: childOrigin }),
    };
    const openSubagent = toolCallId ? ctx.openSubagents?.get(toolCallId) : undefined;
    if (toolCallId && ctx.tools) {
      ctx.tools.set(toolCallId, openSubagent ? { tool_name: "Agent", input: mapped.input } : mapped);
    }
    if (ctx.turnProgress) {
      ctx.turnProgress.tools = true;
    }
    // Subagent Cards are opened by `cursor/task`. If already registered, skip a
    // second tool.started so the feed does not duplicate the parent tool row.
    if (openSubagent) {
      return [];
    }
    const autoReview =
      parseAcpAutoReviewMeta(update?._meta) ??
      parseAcpAutoReviewMeta(params._meta);
    const events: AgentEvent[] = [
      createAgentEvent({
        id,
        ...base,
        type: "tool.started",
        payload: {
          type: "tool_use",
          tool_name: mapped.tool_name,
          ...childToolFacts,
          ...(toolCallId && { tool_use_id: toolCallId }),
          ...(autoReview && { auto_review: autoReview }),
          input: mapped.input,
          raw: params,
        },
      }),
    ];
    const isSingleShotTerminal =
      ctx.acpAgentId === "antigravity" &&
      (status === "completed" || status === "failed" || status === "cancelled");
    if (toolCallId && ctx.activeAskQuestions && mapped.tool_name === "AskUserQuestion" && !isSingleShotTerminal) {
      ctx.activeAskQuestions.set(toolCallId, mapped.input);
    }
    // Antigravity `agy acp` can emit single-shot terminal `tool_call` frames
    // (e.g. `write_file` with `status: "completed"` and no follow-up `tool_call_update`).
    if (isSingleShotTerminal) {
      const cancelled = status === "cancelled";
      const failed = status === "failed" || cancelled;
      const outputText =
        readAcpToolOutputText(update?.content) ?? readAcpToolOutputText(update?.rawOutput);
      const exitCode = readAcpToolExitCode(update?.rawOutput);
      events.push(
        createAgentEvent({
          id: `${id}:result`,
          ...base,
          type: failed ? "tool.failed" : "tool.completed",
          payload: failed
            ? {
                type: "tool_result_error",
                tool_name: mapped.tool_name,
                ...childToolFacts,
                ...(toolCallId && { tool_use_id: toolCallId }),
                input: mapped.input,
                content: update?.content ?? update?.rawOutput,
                ...(outputText ? { output: outputText, message: outputText } : {}),
                ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
                ...(cancelled ? { non_execution_kind: "cancelled" } : {}),
                raw: params,
              }
            : {
                type: "tool_result",
                tool_name: mapped.tool_name,
                ...childToolFacts,
                ...(toolCallId && { tool_use_id: toolCallId }),
                input: mapped.input,
                content: update?.content ?? update?.rawOutput,
                ...(outputText ? { output: outputText } : {}),
                ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
                raw: params,
              },
        }),
      );
      if (status === "completed" && agyParentScope && !forwarded) {
        if (mapped.tool_name === "TodoWrite" && Array.isArray(mapped.input.todos)) {
          events.push(
            createAgentEvent({
              id: `${id}:plan`,
              ...base,
              type: "todo.updated",
              payload: {
                source: "acp",
                liveType: "acp.plan",
                entries: mapped.input.todos,
                raw: params,
              },
            }),
          );
        }
        const planReady = buildAntigravityPlanReadyEvent({
          id,
          base,
          update,
          input: mapped.input,
          toolCallId,
          ctx,
        });
        if (planReady) {
          events.push(planReady);
        }
      }
    }
    return events;
  }

  if (kind === "tool_call_update") {
    const status = typeof update?.status === "string" ? update.status : undefined;
    const toolCallId = typeof update?.toolCallId === "string" ? update.toolCallId : undefined;
    const forwarded = parseAcpSubagentForwardedToolCallId(toolCallId);
    const openSubagent = toolCallId ? ctx.openSubagents?.get(toolCallId) : undefined;
    const subagentBase = openSubagent
      ? {
          threadId: ctx.threadId,
          agentId: openSubagent.agentId,
          role: "general-purpose" as const,
        }
      : base;

    // Stream subagent in-progress output onto the synthetic subagent agentId so
    // Cards/Feed own a real timeline (parent_tool_use_id alone is not enough).
    if (openSubagent && (status === "in_progress" || status === "pending")) {
      const text = readSubagentOutputText(update?.content);
      if (text) {
        return [
          createAgentEvent({
            id,
            ...subagentBase,
            type: "message.delta",
            payload: ecoStreamPayload({
              text,
              raw: params,
              blockKind: "subagent_output",
              messageId: readMessageId(update),
              liveType: "acp.subagent_output",
              parent_tool_use_id: toolCallId,
            }),
          }),
        ];
      }
      return [];
    }

    const started = toolCallId ? ctx.tools?.get(toolCallId) : undefined;
    const tool_name = started?.tool_name ?? mapAcpToolName(update);
    const agy = ctx.acpAgentId === "antigravity";
    const agyDelegationActivity = agy && tool_name === "Agent";
    const priorLink = toolCallId ? ctx.agyDelegationLinks?.get(toolCallId) : undefined;
    // Remember SessionContent even if this patch precedes the original tool_call.
    const link = agy && toolCallId ? readAgyDelegateLink(ctx, toolCallId, update?.content) : undefined;
    const agyDelegationSessionId = agyDelegationActivity ? link : undefined;
    const terminal = status === "completed" || status === "failed" || status === "cancelled";
    if (status === "in_progress" || status === "pending" || ((agyDelegationActivity || ctx.agyObservedChildSessionId || (agy && forwarded)) && !terminal)) {
      // Ref-only patches enrich the same delegation row; they do not finish the call.
      return agyDelegationSessionId !== undefined && agyDelegationSessionId !== priorLink && toolCallId
        ? [createAgentEvent({ id, ...base, type: "tool.started", payload: {
          type: "tool_use", tool_name: "Agent", tool_use_id: toolCallId,
          input: { ...(started?.input ?? {}), ...resolveAcpToolInput(update) },
          delegation_observation: "tool_activity_only", agy_delegated_session_id: agyDelegationSessionId,
          raw: params,
        } })] : [];
    }
    const childOrigin = ctx.agyObservedChildSessionId ?? forwarded?.subagentConversationId;
    const childToolFacts = {
      ...(agyDelegationActivity && { delegation_observation: "tool_activity_only" }),
      ...(agyDelegationSessionId !== undefined && { agy_delegated_session_id: agyDelegationSessionId }),
      ...(childOrigin && { subagent_conversation_id: childOrigin }),
    };
    // Prefer update fields (incl. late-arriving ACP diff content) over the
    // snapshot from tool_call start — Cursor often streams diffs on complete.
    const input = {
      ...(started?.input ?? {}),
      ...resolveAcpToolInput(update),
    };
    const cancelled = status === "cancelled";
    const failed = status === "failed" || cancelled;
    const outputText =
      readAcpToolOutputText(update?.content) ?? readAcpToolOutputText(update?.rawOutput);
    const exitCode = readAcpToolExitCode(update?.rawOutput);

    // Close the subagent on terminal status so attribution stops.
    if (openSubagent && ctx.openSubagents) {
      ctx.openSubagents.delete(toolCallId!);
    }
    if (toolCallId && ctx.activeAskQuestions) {
      ctx.activeAskQuestions.delete(toolCallId);
    }
    const subagentOutput = openSubagent
      ? (readSubagentOutputText(update?.content) ?? readSubagentOutputText(update?.rawOutput))
      : undefined;
    const events: AgentEvent[] = [
      createAgentEvent({
        id,
        ...base,
        type: failed ? "tool.failed" : "tool.completed",
        payload: failed
          ? {
              type: "tool_result_error",
              tool_name: openSubagent ? "Agent" : tool_name,
              ...childToolFacts,
              ...(toolCallId && { tool_use_id: toolCallId }),
              input,
              content: update?.content ?? update?.rawOutput,
              ...(outputText ? { output: outputText, message: outputText } : {}),
              ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
              ...(cancelled ? { non_execution_kind: "cancelled" } : {}),
              ...(openSubagent ? { subagent_output: subagentOutput ?? null } : {}),
              raw: params,
            }
          : {
              type: "tool_result",
              tool_name: openSubagent ? "Agent" : tool_name,
              ...childToolFacts,
              ...(toolCallId && { tool_use_id: toolCallId }),
              input,
              content: update?.content ?? update?.rawOutput,
              ...(outputText ? { output: outputText } : {}),
              ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
              ...(openSubagent ? { subagent_output: subagentOutput ?? null } : {}),
              raw: params,
            },
      }),
    ];
    if (
      ctx.acpAgentId === "antigravity" &&
      status === "completed" &&
      !ctx.agyObservedChildSessionId &&
      tool_name === "TodoWrite" &&
      !forwarded &&
      !openSubagent &&
      Array.isArray(input.todos)
    ) {
      events.push(
        createAgentEvent({
          id: `${id}:plan`,
          ...base,
          type: "todo.updated",
          payload: {
            source: "acp",
            liveType: "acp.plan",
            entries: input.todos,
            raw: params,
          },
        }),
      );
    }
    if (ctx.acpAgentId === "antigravity" && !ctx.agyObservedChildSessionId && status === "completed" && !forwarded && !openSubagent) {
      const planReady = buildAntigravityPlanReadyEvent({
        id,
        base,
        update,
        input,
        toolCallId,
        ctx,
      });
      if (planReady) {
        events.push(planReady);
      }
    }
    if (openSubagent) {
      if (subagentOutput) {
        events.push(
          createAgentEvent({
            id: `${id}:subagent-output`,
            ...subagentBase,
            type: "message.delta",
            payload: ecoStreamPayload({
              text: subagentOutput,
              raw: params,
              blockKind: "subagent_output",
              messageId: readMessageId(update),
              liveType: "acp.subagent_output",
              parent_tool_use_id: toolCallId,
            }),
          }),
        );
      }
      events.push(
        createAgentEvent({
          id: `${id}:agent-completed`,
          ...subagentBase,
          type: "agent.completed",
          payload: {
            source: "acp",
            parentToolUseId: toolCallId,
            ...(failed ? { failed: true, error: update?.content ?? update?.rawOutput } : {}),
            raw: params,
          },
        }),
      );
    }
    return events;
  }

  if (kind === "current_mode_update") {
    const modeId = typeof update?.currentModeId === "string" ? update.currentModeId.trim() : "";
    return modeId
      ? [
          createAgentEvent({
            id,
            ...base,
            type: "terminal.output",
            payload: {
              source: "acp",
              liveType: "acp.current_mode_update",
              currentModeId: modeId,
              raw: params,
            },
          }),
        ]
      : [];
  }

  if (kind === "plan") {
    const entries = Array.isArray(update?.entries) ? update.entries : [];
    return [
      createAgentEvent({
        id,
        ...base,
        type: "todo.updated",
        payload: {
          source: "acp",
          liveType: "acp.plan",
          entries,
          raw: params,
        },
      }),
    ];
  }

  return kind ? [unhandledSessionUpdate(id, base, params, kind)] : [rawOutput(id, base, params)];
}

/** Map `cursor/update_todos` (request or notification params) → `todo.updated`. */
export function mapAcpCursorUpdateTodos(params: unknown, ctx: AcpEventMapContext): AgentEvent[] {
  const parsed = parseAcpUpdateTodosRequest(params);
  if (!parsed) {
    return [];
  }
  return [
    createAgentEvent({
      id: `${ctx.threadId}:acp:${ctx.sessionRunId}:${randomUUID()}`,
      threadId: ctx.threadId,
      agentId: ctx.agentId,
      role: "main",
      type: "todo.updated",
      payload: {
        source: "acp",
        liveType: "acp.update_todos",
        todos: parsed.todos,
        merge: parsed.merge,
        ...(parsed.toolCallId ? { toolCallId: parsed.toolCallId } : {}),
        raw: params,
      },
    }),
  ];
}

/**
 * Map `cursor/task` → Eco subagent Cards (`tool.started` + `agent.started`).
 * This is the source of truth for Cursor ACP nested agents — not tool_call titles.
 */
export function mapAcpCursorTask(params: unknown, ctx: AcpEventMapContext): AgentEvent[] {
  const request = parseAcpTaskRequest(params) ?? (isAcpTaskRequestShape(params) ? params : undefined);
  if (!request) {
    return [];
  }
  const toolCallId = request.toolCallId;
  const subagentType = formatAcpCursorSubagentType(request.subagentType);
  const task =
    (typeof request.prompt === "string" && request.prompt.trim()) ||
    (typeof request.description === "string" && request.description.trim()) ||
    (typeof request.title === "string" && request.title.trim()) ||
    "";
  const agentId = acpSubagentAgentId(request.agentId?.trim() || toolCallId);
  const input: Record<string, unknown> = {
    ...(task ? { prompt: task } : {}),
    ...(request.description ? { description: request.description } : {}),
    ...(request.model ? { model: request.model } : {}),
    subagent_type: subagentType,
  };

  if (!ctx.openSubagents) {
    ctx.openSubagents = new Map();
  }
  ctx.openSubagents.set(toolCallId, {
    toolCallId,
    agentId,
    subagentType,
    task,
  });
  const alreadyTracked = Boolean(ctx.tools?.has(toolCallId));
  if (ctx.tools) {
    ctx.tools.set(toolCallId, { tool_name: "Agent", input });
  }
  if (ctx.turnProgress) {
    ctx.turnProgress.tools = true;
  }

  const id = `${ctx.threadId}:acp:${ctx.sessionRunId}:${randomUUID()}`;
  const events: AgentEvent[] = [];
  if (!alreadyTracked) {
    events.push(
      createAgentEvent({
        id: `${id}:tool`,
        threadId: ctx.threadId,
        agentId: ctx.agentId,
        role: "main",
        type: "tool.started",
        payload: {
          type: "tool_use",
          tool_name: "Agent",
          tool_use_id: toolCallId,
          input,
          subagent_type: subagentType,
          ...(task ? { prompt: task } : {}),
          raw: params,
        },
      }),
    );
  }
  events.push(
    createAgentEvent({
      id: `${id}:agent-started`,
      threadId: ctx.threadId,
      agentId,
      role: subagentType,
      type: "agent.started",
      payload: {
        source: "acp",
        liveType: "acp.cursor_task",
        parentToolUseId: toolCallId,
        subagent_type: subagentType,
        ...(task ? { prompt: task } : {}),
        ...(request.model ? { model: request.model } : {}),
        ...(request.agentId ? { cursorAgentId: request.agentId } : {}),
        raw: params,
      },
    }),
  );

  // Completion-shaped updates (durationMs present) close the card immediately.
  if (typeof request.durationMs === "number") {
    ctx.openSubagents.delete(toolCallId);
    events.push(
      createAgentEvent({
        id: `${id}:tool-completed`,
        threadId: ctx.threadId,
        agentId: ctx.agentId,
        role: "main",
        type: "tool.completed",
        payload: {
          type: "tool_result",
          tool_name: "Agent",
          tool_use_id: toolCallId,
          input,
          subagent_output: null,
          raw: params,
        },
      }),
      createAgentEvent({
        id: `${id}:agent-completed`,
        threadId: ctx.threadId,
        agentId,
        role: subagentType,
        type: "agent.completed",
        payload: {
          source: "acp",
          liveType: "acp.cursor_task",
          parentToolUseId: toolCallId,
          durationMs: request.durationMs,
          raw: params,
        },
      }),
    );
  }

  return events;
}

function isAcpTaskRequestShape(value: unknown): value is AcpTaskRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { toolCallId?: unknown }).toolCallId === "string" &&
    Boolean((value as { toolCallId: string }).toolCallId.trim())
  );
}

function resetAcpTurnAccumulators(ctx: AcpEventMapContext): void {
  if (ctx.agentMessageText) {
    ctx.agentMessageText.value = "";
  }
  if (ctx.turnProgress) {
    ctx.turnProgress.tools = false;
    ctx.turnProgress.thoughts = false;
  }
}

function acpUnstartedFromContext(ctx: AcpEventMapContext, agentText = ""): boolean {
  return isAcpUnstartedProviderFailure({
    agentText,
    sawTool: Boolean(ctx.turnProgress?.tools),
    sawThought: Boolean(ctx.turnProgress?.thoughts),
  });
}

function mapStopReason(
  id: string,
  base: { threadId: string; agentId: string; role: string },
  stopReason: string,
  params: JsonRecord,
  ctx: AcpEventMapContext,
): AgentEvent {
  if (stopReason === "end_turn" || stopReason === "max_tokens" || stopReason === "max_turn_requests") {
    const agentText = ctx.agentMessageText?.value?.trim() ?? "";
    if (stopReason === "end_turn") {
      const split = splitAcpProviderExhaustion(agentText);
      if (split) {
        const unstarted = isAcpUnstartedProviderFailure({
          agentText: split.body || split.envelope,
          sawTool: Boolean(ctx.turnProgress?.tools),
          sawThought: Boolean(ctx.turnProgress?.thoughts),
        });
        resetAcpTurnAccumulators(ctx);
        return createAgentEvent({
          id,
          ...base,
          type: "run.terminal",
          payload: { status: "failed", error: split.envelope, ...(unstarted ? { unstarted: true } : {}) },
        });
      }
      if (ctx.acpAgentId === "antigravity") {
        const antigravityError = splitAntigravityErrorMessage(agentText);
        if (antigravityError) {
          const unstarted = isAcpUnstartedProviderFailure({
            agentText: antigravityError.body || antigravityError.envelope,
            sawTool: Boolean(ctx.turnProgress?.tools),
            sawThought: Boolean(ctx.turnProgress?.thoughts),
          });
          resetAcpTurnAccumulators(ctx);
          return createAgentEvent({
            id,
            ...base,
            type: "run.terminal",
            payload: { status: "failed", error: antigravityError.error, ...(unstarted ? { unstarted: true } : {}) },
          });
        }
      }
    }
    resetAcpTurnAccumulators(ctx);
    return createAgentEvent({
      id,
      ...base,
      type: "run.terminal",
      payload: { status: "completed" },
    });
  }
  const unstarted = acpUnstartedFromContext(ctx, ctx.agentMessageText?.value ?? "");
  resetAcpTurnAccumulators(ctx);
  if (stopReason === "cancelled") {
    return createAgentEvent({
      id,
      ...base,
      type: "run.terminal",
      payload: { status: "cancelled", reason: "cancelled" },
    });
  }
  const error =
    typeof params.error === "string"
      ? params.error
      : typeof params.message === "string"
        ? params.message
        : stopReason;
  return createAgentEvent({
    id,
    ...base,
    type: "run.terminal",
    payload: { status: "failed", error, ...(unstarted ? { unstarted: true } : {}) },
  });
}

function rawOutput(
  id: string,
  base: { threadId: string; agentId: string; role: string },
  raw: unknown,
  liveType?: string,
): AgentEvent {
  return createAgentEvent({
    id,
    ...base,
    type: "terminal.output",
    payload: { source: "acp", ...(liveType ? { liveType } : {}), raw },
  });
}

/**
 * Fallthrough for unrecognized `sessionUpdate` kinds. Explicitly tags the event
 * with the kind name so new shapes are observable instead of silently swallowed.
 */
function unhandledSessionUpdate(
  id: string,
  base: { threadId: string; agentId: string; role: string },
  params: JsonRecord,
  kind: string,
): AgentEvent {
  return rawOutput(id, base, params, `acp.unhandled_session_update.${kind}`);
}

function mapAcpToolStart(update: JsonRecord | undefined): AcpMappedTool {
  return {
    tool_name: mapAcpToolName(update),
    input: resolveAcpToolInput(update),
  };
}

/**
 * Cursor ACP kinds observed at runtime: execute / search / read.
 * Titles: command preview, "grep", "Find", "Read File".
 * Antigravity `agy acp` also sends `update.name` (e.g. `run_command`, `read_file`, `invoke_subagent`).
 */
function mapAcpToolName(update: JsonRecord | undefined): string {
  const kind = typeof update?.kind === "string" ? update.kind.trim().toLowerCase() : "";
  const title = typeof update?.title === "string" ? update.title.trim() : "";
  const titleKey = title.toLowerCase();
  const name = typeof update?.name === "string" ? update.name.trim() : "";
  const nameKey = name.toLowerCase();
  if (
    nameKey === "invoke_subagent" ||
    titleKey === "run invoke_subagent" ||
    titleKey === "agent" ||
    titleKey === "task"
  ) {
    return "Agent";
  }
  if (nameKey === "update_steps" || titleKey === "run update_steps" || titleKey === "update todos") {
    return "TodoWrite";
  }
  if (nameKey === "ask_question" || titleKey === "run ask_question") {
    return "AskUserQuestion";
  }
  if (nameKey === "send_message" || titleKey === "run send_message") {
    return "SendMessage";
  }
  if (nameKey === "manage_task" || titleKey === "run manage_task") {
    return "ManageTask";
  }
  if (nameKey === "schedule" || titleKey === "run schedule") {
    return "Schedule";
  }
  if (kind === "execute" || nameKey === "run_command") {
    return "Bash";
  }
  if (kind === "read" || nameKey === "read_file" || titleKey === "read file" || titleKey === "read") {
    return "Read";
  }
  if (nameKey === "write_file" || nameKey === "write_to_file") {
    return "Write";
  }
  if (kind === "edit" || nameKey === "edit_file") {
    return "Edit";
  }
  if (nameKey === "search_web" || nameKey === "web_search") {
    return "WebSearch";
  }
  if (titleKey === "grep") {
    return "Grep";
  }
  if (titleKey === "find" || titleKey === "glob") {
    return "Glob";
  }
  if (kind === "search") {
    return "Grep";
  }
  if (kind === "other" || kind === "fetch") {
    return (resolveAntigravityMcpHubToolName(title) ?? title) || (kind === "fetch" ? "Fetch" : "MCP");
  }
  if (title && !title.startsWith("`") && title.length <= 80) {
    return title;
  }
  return kind ? kind[0]!.toUpperCase() + kind.slice(1) : "Tool";
}

function resolveAcpToolInput(update: JsonRecord | undefined): Record<string, unknown> {
  const raw: Record<string, unknown> = isRecord(update?.rawInput)
    ? { ...update.rawInput }
    : isRecord(update?.args)
      ? { ...update.args }
      : {};
  normalizeAcpPascalToolInput(raw);
  const pathFromLocations = readFirstLocationPath(update?.locations);
  if (pathFromLocations && typeof raw.path !== "string" && typeof raw.file_path !== "string") {
    raw.file_path = pathFromLocations;
    raw.path = pathFromLocations;
  }
  mergeAcpDiffContentIntoToolInput(raw, update?.content);
  return raw;
}

/**
 * Antigravity `agy acp` emits PascalCase keys (`CommandLine`, `Path`, `StartLine`, `EndLine`,
 * `toolSummary`, `Prompt`, `Role`, `TypeName`, etc.). Map them into the canonical Eco tool input
 * fields without overwriting any canonical keys already present.
 */
function normalizeAcpPascalToolInput(raw: Record<string, unknown>): void {
  const commandLine = readNonEmptyString(raw.CommandLine);
  if (commandLine && !readNonEmptyString(raw.command)) {
    raw.command = commandLine;
  }
  const toolSummary = readNonEmptyString(raw.toolSummary);
  if (toolSummary && !readNonEmptyString(raw.description)) {
    raw.description = toolSummary;
  }
  const filePath =
    readNonEmptyString(raw.Path) ?? readNonEmptyString(raw.FilePath) ?? readNonEmptyString(raw.TargetFile);
  if (filePath) {
    if (!readNonEmptyString(raw.file_path)) {
      raw.file_path = filePath;
    }
    if (!readNonEmptyString(raw.path)) {
      raw.path = filePath;
    }
  }
  const startLine = readPositiveInt(raw.StartLine);
  const endLine = readPositiveInt(raw.EndLine);
  if (startLine !== undefined && readPositiveInt(raw.offset) === undefined) {
    raw.offset = startLine;
  }
  if (endLine !== undefined && readPositiveInt(raw.limit) === undefined) {
    const effectiveStart = readPositiveInt(raw.offset) ?? startLine ?? 1;
    if (raw.offset === undefined) {
      raw.offset = effectiveStart;
    }
    if (endLine >= effectiveStart) {
      raw.limit = Math.max(1, endLine - effectiveStart + 1);
    }
  }
  const prompt = readNonEmptyString(raw.Prompt);
  if (prompt && !readNonEmptyString(raw.prompt)) {
    raw.prompt = prompt;
  }
  const role = readNonEmptyString(raw.Role);
  const typeName = readNonEmptyString(raw.TypeName);
  if (typeName && !readNonEmptyString(raw.agent_type)) {
    raw.agent_type = typeName;
  }
  const subagentLabel = role ?? typeName;
  if (subagentLabel && !readNonEmptyString(raw.subagent_type)) {
    raw.subagent_type = subagentLabel;
  }
  const query = readNonEmptyString(raw.Query);
  if (query && !readNonEmptyString(raw.query)) {
    raw.query = query;
  }
  const pattern = readNonEmptyString(raw.Pattern);
  if (pattern && !readNonEmptyString(raw.pattern)) {
    raw.pattern = pattern;
  }
  const url = readNonEmptyString(raw.Url) ?? readNonEmptyString(raw.URL);
  if (url && !readNonEmptyString(raw.url)) {
    raw.url = url;
  }
  if (Array.isArray(raw.steps) && !Array.isArray(raw.todos)) {
    const todos = raw.steps
      .filter((entry): entry is JsonRecord => isRecord(entry))
      .map((entry) => {
        const content = readNonEmptyString(entry.title) ?? readNonEmptyString(entry.content);
        if (!content) {
          return undefined;
        }
        const rawStatus = readNonEmptyString(entry.status)?.toLowerCase();
        const status =
          rawStatus === "done" || rawStatus === "completed"
            ? "completed"
            : rawStatus === "in_progress" || rawStatus === "running"
              ? "in_progress"
              : "pending";
        return { content, status };
      })
      .filter((entry): entry is { content: string; status: string } => Boolean(entry));
    if (todos.length > 0 || raw.steps.length === 0) {
      raw.todos = todos;
    }
  }
  const recipient = readNonEmptyString(raw.Recipient);
  if (recipient && !readNonEmptyString(raw.to) && !readNonEmptyString(raw.recipient)) {
    raw.to = recipient;
  }
  const message = readNonEmptyString(raw.Message);
  if (message && !readNonEmptyString(raw.message)) {
    raw.message = message;
  }
  const action = readNonEmptyString(raw.Action);
  if (action && !readNonEmptyString(raw.action)) {
    raw.action = action;
  }
  const taskId = readNonEmptyString(raw.TaskId);
  if (taskId && !readNonEmptyString(raw.taskId)) {
    raw.taskId = taskId;
  }
  const taskInput = readNonEmptyString(raw.Input);
  if (taskInput && !readNonEmptyString(raw.input)) {
    raw.input = taskInput;
  }
  const durationSeconds = readPositiveInt(raw.DurationSeconds);
  if (durationSeconds !== undefined && readPositiveInt(raw.durationSeconds) === undefined) {
    raw.durationSeconds = durationSeconds;
  }
  const cronExpression = readNonEmptyString(raw.CronExpression);
  if (cronExpression && !readNonEmptyString(raw.cronExpression)) {
    raw.cronExpression = cronExpression;
  }
}

function readAcpToolOutputText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value.trim() ? value : undefined;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => readAcpToolOutputText(entry))
      .filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join("\n") : undefined;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  if (value.type === "diff") {
    return undefined;
  }
  if (value.type === "content") {
    return readAcpToolOutputText(value.content);
  }
  if (value.type === "text" && typeof value.text === "string") {
    return value.text.trim() ? value.text : undefined;
  }
  if (typeof value.output === "string" && value.output.trim()) {
    return value.output;
  }
  if (typeof value.text === "string" && value.text.trim()) {
    return value.text;
  }
  return undefined;
}

function readAcpToolExitCode(rawOutput: unknown): number | undefined {
  if (!isRecord(rawOutput)) {
    return undefined;
  }
  const candidate = rawOutput.exit_code ?? rawOutput.exitCode;
  return typeof candidate === "number" && Number.isFinite(candidate) ? Math.trunc(candidate) : undefined;
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readPositiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  const rounded = Math.trunc(value);
  return rounded >= 1 ? rounded : undefined;
}

/**
 * ACP edit tool calls may carry file diffs in `content[]` as
 * `{ type: "diff", path, oldText, newText }` (optionally wrapped in a
 * `{ type: "content", content: ... }` block). Fold those into tool input so
 * Eco's file-change UI can render a preview without `fs/write_text_file`.
 */
function mergeAcpDiffContentIntoToolInput(input: Record<string, unknown>, content: unknown): void {
  const diffs = collectAcpDiffBlocks(content);
  if (diffs.length === 0) {
    return;
  }

  const pathFromDiff = diffs.find((entry) => entry.path)?.path;
  if (pathFromDiff && typeof input.path !== "string" && typeof input.file_path !== "string") {
    input.path = pathFromDiff;
    input.file_path = pathFromDiff;
  }

  const hasOld = diffs.some((entry) => entry.oldText !== undefined);
  const hasNew = diffs.some((entry) => entry.newText !== undefined);
  if (hasOld) {
    input.oldText = diffs.map((entry) => entry.oldText ?? "").join("\n");
  }
  if (hasNew) {
    input.newText = diffs.map((entry) => entry.newText ?? "").join("\n");
  }
}

type AcpDiffBlock = {
  path?: string;
  oldText?: string | null;
  newText?: string | null;
};

function collectAcpDiffBlocks(content: unknown): AcpDiffBlock[] {
  if (Array.isArray(content)) {
    const blocks: AcpDiffBlock[] = [];
    for (const entry of content) {
      const block = readAcpDiffBlock(entry);
      if (block) {
        blocks.push(block);
      }
    }
    return blocks;
  }
  const single = readAcpDiffBlock(content);
  return single ? [single] : [];
}

function readAcpDiffBlock(value: unknown): AcpDiffBlock | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (value.type === "diff") {
    return normalizeAcpDiffBlock(value);
  }
  // Nested content block: { type: "content", content: { type: "diff", ... } }
  if (value.type === "content" && isRecord(value.content) && value.content.type === "diff") {
    return normalizeAcpDiffBlock(value.content);
  }
  return undefined;
}

function normalizeAcpDiffBlock(value: JsonRecord): AcpDiffBlock | undefined {
  const path =
    typeof value.path === "string" && value.path.trim()
      ? value.path.trim()
      : typeof value.file_path === "string" && value.file_path.trim()
        ? value.file_path.trim()
        : undefined;
  const hasOld = "oldText" in value || "old_text" in value || "old_string" in value;
  const hasNew = "newText" in value || "new_text" in value || "new_string" in value;
  if (!path && !hasOld && !hasNew) {
    return undefined;
  }
  return {
    ...(path ? { path } : {}),
    ...(hasOld
      ? { oldText: readNullableAcpDiffText(value.oldText ?? value.old_text ?? value.old_string) }
      : {}),
    ...(hasNew
      ? { newText: readNullableAcpDiffText(value.newText ?? value.new_text ?? value.new_string) }
      : {}),
  };
}

/** ACP allows `oldText: null` for new files; keep null distinct from missing. */
function readNullableAcpDiffText(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  return typeof value === "string" ? value : null;
}

function readFirstLocationPath(locations: unknown): string | undefined {
  if (!Array.isArray(locations)) {
    return undefined;
  }
  for (const entry of locations) {
    if (!isRecord(entry)) {
      continue;
    }
    if (typeof entry.path === "string" && entry.path.trim()) {
      return entry.path.trim();
    }
    if (typeof entry.file_path === "string" && entry.file_path.trim()) {
      return entry.file_path.trim();
    }
  }
  return undefined;
}

function ecoStreamPayload(input: {
  text: string;
  raw: unknown;
  blockKind?: "thinking" | "subagent_output";
  messageId?: string | null | undefined;
  liveType?: string | null | undefined;
  parent_tool_use_id?: string | null | undefined;
}): Record<string, unknown> {
  return {
    type: "eco_stream",
    ...(input.blockKind && { blockKind: input.blockKind }),
    text: input.text,
    ...(input.messageId && { messageId: input.messageId }),
    ...(input.liveType && { liveType: input.liveType }),
    ...(input.parent_tool_use_id && { parent_tool_use_id: input.parent_tool_use_id }),
    raw: input.raw,
  };
}

function readMessageId(update: JsonRecord | undefined): string | undefined {
  const value = update?.messageId;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readContentText(content: unknown): string | undefined {
  if (!isRecord(content)) return undefined;
  if (content.type === "text" && typeof content.text === "string") return content.text;
  return undefined;
}

function readAntigravityArtifactMetadata(
  update: JsonRecord | undefined,
  input: Record<string, unknown>,
): JsonRecord | undefined {
  const candidates = [
    isRecord(update?.rawInput) ? update.rawInput : undefined,
    isRecord(update?.args) ? update.args : undefined,
    input,
  ];
  for (const source of candidates) {
    if (!source) continue;
    if (isRecord(source.ArtifactMetadata)) return source.ArtifactMetadata;
    if (isRecord(source.artifactMetadata)) return source.artifactMetadata;
  }
  return undefined;
}

function readDiffNewText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  for (const entry of content) {
    if (!isRecord(entry)) continue;
    if (entry.type === "diff" && typeof entry.newText === "string" && entry.newText.trim()) {
      return entry.newText;
    }
  }
  return undefined;
}

function buildAntigravityPlanReadyEvent(args: {
  id: string;
  base: { threadId: string; agentId: string; role: string };
  update: JsonRecord | undefined;
  input: Record<string, unknown>;
  toolCallId?: string | undefined;
  ctx: AcpEventMapContext;
}): AgentEvent | undefined {
  const metadata = readAntigravityArtifactMetadata(args.update, args.input);
  if (!metadata) return undefined;
  const requestFeedback = metadata.RequestFeedback === true || metadata.requestFeedback === true;
  const userFacing = metadata.UserFacing !== false && metadata.userFacing !== false;
  if (!requestFeedback || !userFacing) return undefined;

  const rawInput = isRecord(args.update?.rawInput)
    ? args.update.rawInput
    : isRecord(args.update?.args)
      ? args.update.args
      : args.input;
  const directContent =
    (typeof rawInput.Content === "string" && rawInput.Content.trim() ? rawInput.Content : undefined) ??
    (typeof rawInput.content === "string" && rawInput.content.trim() ? rawInput.content : undefined);
  const diffNewText = readDiffNewText(args.update?.content);
  const planFilePath =
    readNonEmptyString(args.input.file_path) ??
    readNonEmptyString(args.input.path) ??
    readFirstLocationPath(args.update?.locations);
  const plan = directContent ?? diffNewText ?? "";
  if (!plan.trim() && !planFilePath) return undefined;

  const analysis =
    readNonEmptyString(metadata.Summary) ?? readNonEmptyString(metadata.summary) ?? "";
  const userPrompt = args.ctx.userPromptForPlan?.trim() ?? "";

  return createAgentEvent({
    id: `${args.id}:plan_ready`,
    ...args.base,
    type: "plan.ready",
    payload: {
      source: "antigravity",
      userPrompt,
      analysis,
      plan,
      ...(planFilePath ? { planFilePath } : {}),
      ...(args.toolCallId ? { deferredExitPlanToolUseId: args.toolCallId } : {}),
      ...(directContent === undefined && planFilePath ? { needsFileContent: true } : {}),
    },
  });
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}


/** Map standard read-only ACP events to the same activity surface as the legacy task adapter. */
export function mapAcpObservedSubagentEvent(
  event: AcpSubagentEvent,
  ctx: AcpEventMapContext,
  children: AcpObservedChildMap,
): AgentEvent[] {
  if (ctx.acpAgentId === "antigravity") return mapAgyObservedChild(event, ctx, children);
  const { child } = event;
  const id = `${ctx.threadId}:acp:${ctx.sessionRunId}:${randomUUID()}`;
  const root = { threadId: ctx.threadId, agentId: ctx.agentId, role: "main" as const };
  const events: AgentEvent[] = [];
  let active = children.get(child.sessionId);
  const update = event.kind === "update" ? event.update : undefined;
  const text = update?.sessionUpdate === "agent_message_chunk" && isRecord(update.content) &&
    update.content.type === "text" && typeof update.content.text === "string" ? update.content.text : undefined;

  if (!active && (child.state === "running" || child.state === "requires_action" || text)) {
    active = { agentId: `acp-observed:${randomUUID()}`, toolCallId: `acp-observed:${randomUUID()}` };
    children.set(child.sessionId, active);
    const title = child.title?.trim() || "ACP SubAgents";
    events.push(
      createAgentEvent({ ...root, id: `${id}:tool`, type: "tool.started", payload: {
        type: "tool_use", tool_name: "Agent", tool_use_id: active.toolCallId,
        input: { description: title, subagent_type: "general-purpose" }, subagent_type: "general-purpose",
      }}),
      createAgentEvent({ ...root, id: `${id}:start`, agentId: active.agentId, role: "general-purpose", type: "agent.started", payload: {
        source: "acp", liveType: "acp.standard_subagent", parentToolUseId: active.toolCallId,
        subagent_type: "general-purpose", prompt: title,
      }}),
    );
  }
  if (!active) return events;
  const worker = { threadId: ctx.threadId, agentId: active.agentId, role: "general-purpose" as const };
  if (text) events.push(createAgentEvent({ ...worker, id: `${id}:text`, type: "message.delta", payload: {
    text, blockKind: "subagent_output", liveType: "acp.subagent_output", parent_tool_use_id: active.toolCallId,
  }}));
  if (event.kind === "subagent" && child.state === "idle") {
    const cancelled = child.stopReason === "cancelled";
    const error = child.stopReason === "error" ? "ACP SubAgents 报告错误" :
      cancelled ? "ACP SubAgents 已取消" : undefined;
    // An idle observation alone is not proof the child actually succeeded.
    if (!error && child.stopReason !== "end_turn") return events;
    children.delete(child.sessionId);
    events.push(
      createAgentEvent({ ...root, id: `${id}:result`, type: error ? "tool.failed" : "tool.completed", payload: {
        type: "tool_result", tool_name: "Agent", tool_use_id: active.toolCallId,
        ...(error ? { is_error: true, error } : {}), ...(cancelled && { cancelled }),
      }}),
      createAgentEvent({ ...worker, id: `${id}:complete`, type: "agent.completed", payload: {
        source: "acp", liveType: "acp.standard_subagent", parentToolUseId: active.toolCallId,
        ...(error ? { failed: true, error } : {}), ...(cancelled && { cancelled }),
      }}),
    );
  }
  return events;
}


/** One exact SessionContent reference can associate an invoke call; a conflict removes the link. */
function readAgyDelegateLink(
  ctx: AcpEventMapContext,
  toolCallId: string,
  content: unknown,
): string | null | undefined {
  if (!ctx.agyDelegationLinks) return undefined;
  const previous = ctx.agyDelegationLinks.get(toolCallId);
  if (!Array.isArray(content) || previous === null) return previous;
  const ids = new Set(content.flatMap(item => {
    const id = isRecord(item) && item.type === "session" && normalizeAgyChildSessionId(item.sessionId);
    return id ? [id] : [];
  }));
  if (previous) ids.add(previous);
  const next = ids.size > 1 ? null : ids.values().next().value;
  if (next !== undefined) ctx.agyDelegationLinks.set(toolCallId, next);
  return next;
}

function mapAgyObservedChild(event: AcpSubagentEvent, ctx: AcpEventMapContext, children: AcpObservedChildMap): AgentEvent[] {
  const sessionId = normalizeAgyChildSessionId(event.child.sessionId);
  if (!sessionId) return [];
  const id = `${ctx.threadId}:acp:${ctx.sessionRunId}:${randomUUID()}`;
  const agentId = agyChildActivityId(ctx.threadId, sessionId);
  const worker = { threadId: ctx.threadId, agentId, role: AGY_OBSERVED_CHILD_ROLE };
  let childMap = children.get(event.child.sessionId);
  if (!childMap) {
    childMap = { agentId, toolCallId: "", tools: new Map() };
    children.set(event.child.sessionId, childMap);
  }
  if (event.kind === "subagent") {
    const state = event.child.state ?? "unknown";
    const status = state === "idle" && event.child.stopReason === "end_turn" ? "completed" :
      state === "idle" && event.child.stopReason === "error" ? "failed" :
      state === "idle" && event.child.stopReason === "cancelled" ? "cancelled" : state;
    // The desktop persists the observed state as display evidence. Do not mint an
    // Agent tool row, award billing, or infer completion from the parent's turn.
    return [createAgentEvent({ id, ...worker, type: "agent.started", payload: {
      source: "agy_child_observation", status,
      ...(event.child.title?.trim() && { title: event.child.title.trim() }),
    } })];
  }
  const update = event.update;
  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
    if (typeof update.toolCallId !== "string" || !update.toolCallId.trim()) return [];
    return mapAcpSessionUpdate({
      sessionId, update: { ...update, toolCallId: agyObservedChildToolCallId(ctx.threadId, sessionId, update.toolCallId) },
    }, {
      threadId: ctx.threadId, sessionRunId: ctx.sessionRunId, agentId,
      acpAgentId: "antigravity", agyObservedChildSessionId: sessionId,
      ...(childMap.tools && { tools: childMap.tools }),
      ...(ctx.agyDelegationLinks && { agyDelegationLinks: ctx.agyDelegationLinks }),
    });
  }
  const text = readContentText(update.content);
  if (!text || (update.sessionUpdate !== "agent_message_chunk" && update.sessionUpdate !== "agent_thought_chunk")) return [];
  return [createAgentEvent({ id, ...worker, type: "message.delta", payload: ecoStreamPayload({
    text,
    ...(update.sessionUpdate === "agent_thought_chunk" && { blockKind: "thinking" }),
    messageId: readMessageId(update),
    raw: { sessionId, update },
  }) })];
}
