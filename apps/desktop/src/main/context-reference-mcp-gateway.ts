import { MEMORY_TYPES } from "../shared/im-operator";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { BROWSER_REFERENCE_ACTION_VALUES } from "../shared/browser-reference-actions";
import { CONTEXT_MCP_SERVER, CONTEXT_REFERENCE_PROMPT } from "../shared/composer-references";
import { BrowserMcpAuthRegistry, createBrowserMcpControlSecret } from "./browser-mcp-auth";
import type { ComposerReferenceService } from "./composer-reference-service";
import type { MultiAgentsService } from "./multi-agents-service";
import type {
  SessionListConversationsArgs,
  SessionMessageBus,
  SessionSendMessageArgs,
  SessionSpawnConversationArgs,
} from "./session-message-bus";
import {
  type ListSessionMessagesQuery,
  type SessionMessageDirection,
  toPublicSessionMessageRecord,
} from "./session-message-store";
import { PROJECT_TODO_STATUSES } from "../shared/project-todos";
import { buildEcoHttpInjection } from "./mcp-http-descriptor";
import {
  handleMcpStreamableHttpRequest,
  type McpToolDefinition,
  type McpToolCallResult,
} from "./mcp-streamable-http";

const string = { type: "string", minLength: 1 };
const limit = { type: "integer", minimum: 1, maximum: 50 };
function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  readOnly = true,
): McpToolDefinition {
  return {
    name,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, openWorldHint: !readOnly },
  };
}
export const contextReferenceTools = [
  tool("file_share", "Share a single saved workspace file only on explicit user request. create requires path and channel. Desktop creates the share directly and displays a QR code with a random password. list and stop only access this thread's shares. Never returns passwords or bearer links.", {
    action:{type:"string",enum:["create","list","stop"]}, path:string, channel:{type:"string",enum:["lan","tailscale","supabase"]},
    seconds:{type:"integer",enum:[600,3600,86400,604800]}, id:string, host:string,
  }, ["action"],false),
  tool("multi_agents_start", "Start collaboration in Agent mode using the exact saved configuration explicitly @Multi-Agents-referenced by the user. Pass configId and requestId from the reference. No approved plan is required. Returns the fixed roster and dispatch/acceptance instructions. Repeated calls for the same request are idempotent; unavailable configurations or native members fail explicitly.", { configId: string, requestId: string }, ["configId", "requestId"], false),
  tool("multi_agents_status", "Read the current Multi-Agents run, or the specified runId, including its members, tasks, results and worktree integration status. Main conversation only.", { runId: string }, []),
  tool("multi_agents_stop", "Main conversation only: stop the specified independent-session Multi-Agents run without interrupting this conversation. Use the runId from start or status. Discards queued tasks and requests cancellation of active members. Returns stopping until cancellation is confirmed; check status or retry the same stop if it reports a failure. Preserves worktrees and results. Native subagents use the Harness controls.", { runId: string }, ["runId"], false),
  tool("multi_agents_submit_tasks", "Dispatch the current Multi-Agents request or approved plan as structured tasks to configured independent member conversations. Host enforces member identity, concurrency, dependency DAG and isolated worktrees. End your turn after submission; the host delivers results as a follow-up.", {
    tasks: { type: "array", minItems: 1, maxItems: 64, items: { type: "object", additionalProperties: false, required: ["id", "memberId", "title", "instructions", "scope", "dependsOn", "acceptance"], properties: {
      id: string, memberId: string, title: string, instructions: string, acceptance: string,
      scope: { type: "array", items: string }, dependsOn: { type: "array", items: string },
    } } },
  }, ["tasks"], false),
  tool("multi_agents_report", "Member conversation only: report actual changes, tests and unresolved issues for your own task, then end your turn. The host verifies turn completion before collecting worktree changes.", { result: string }, ["result"], false),
  tool("multi_agents_retry", "Main conversation only: return one task to the same member conversation with concrete rework instructions.", { taskId: string, instructions: string }, ["taskId", "instructions"], false),
  tool("multi_agents_integrate", "Main conversation only: apply a completed member's changes into the main working directory, in dependency order. Fails without applying changes when a patch conflicts. Review and test after integration.", { taskId: string }, ["taskId"], false),
  tool("multi_agents_resolve_integration", "Main conversation only: after an integration conflict, manually inspect and resolve the member changes in your working directory, then record concrete review/test evidence here. Host snapshots the actual resolved workspace; it does not apply or silently skip the conflicting patch.", { taskId: string, review: string }, ["taskId", "review"], false),
  tool("multi_agents_accept", "Main conversation only: mark Multi-Agents complete after actual code review and testing. Independent tasks must all have succeeded and been integrated. Supply concrete acceptance evidence.", { review: string }, ["review"], false),
  tool(
    "list_todos",
    "List user-owned project todos in the authenticated conversation's project, separate from internal Agent plans. Returns todoId, revision, status, text preview and imageCount. Supports status/query filters and pagination.",
    {
      query: { type: "string" },
      status: { type: "string", enum: PROJECT_TODO_STATUSES },
      limit,
      offset: { type: "integer", minimum: 0 },
    },
    [],
  ),
  tool(
    "read_todo",
    "Read the latest original user todo by todoId in the current project or explicitly @todo-referenced in this conversation. Returns revision for status updates, paginated text, status and image metadata. Set includeImages=true to retrieve the attached images.",
    {
      todoId: string,
      offset: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 16000 },
      includeImages: { type: "boolean" },
    },
    ["todoId"],
  ),
  tool(
    "create_todo",
    "Create a user-owned todo in the authenticated conversation's project when requested by the user. Default status is pending. Returns the original todoId and revision; this is not an internal execution-plan tool.",
    {
      text: { type: "string", minLength: 1, maxLength: 100000 },
      status: { type: "string", enum: PROJECT_TODO_STATUSES },
    },
    ["text"],
    false,
  ),
  tool(
    "update_todo_status",
    "Update the original user todo to pending, in_progress or completed. Requires todoId and latest revision from read_todo; a stale revision fails without overwriting user edits. Mark in_progress when starting and completed only after the task is successfully finished. Current project or explicitly @todo-referenced entries only.",
    {
      todoId: string,
      revision: { type: "integer", minimum: 1 },
      status: { type: "string", enum: PROJECT_TODO_STATUSES },
    },
    ["todoId", "revision", "status"],
    false,
  ),
  tool(
    "read_plan",
    "Read an immutable referenced plan version by planId. Returns plan text, version and source conversation. Continue with nextOffset when hasMore is true; execution status is maintained by the host runtime.",
    { planId: string, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 16000 } },
    ["planId"],
  ),
  tool(
    "read_conversation",
    "Read a local Mori conversation across projects by conversationId. Returns bounded user/assistant text, role, messageId, runId, status, timestamps, truncation flags, and an older-page cursor. Excludes thinking, system prompts, runtime configuration and inline attachments. Long text can be continued with read_conversation_message. includeTools adds bounded tool summaries.",
    { conversationId: string, beforeCursor: string, limit, includeTools: { type: "boolean" } },
    ["conversationId"],
  ),
  tool(
    "read_conversation_message",
    "Read the next text chunk of one user/assistant message from an Mori conversation. Use messageId from read_conversation, with offset / nextOffset to continue a truncated message.",
    {
      conversationId: string,
      messageId: string,
      offset: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 16000 },
    },
    ["conversationId", "messageId"],
  ),
  tool(
    "read_conversation_tools",
    "Page through tool input/output summaries for a runId from read_conversation. Bodies are bounded by the transcript store; returned summaries are not a promise of complete raw tool output.",
    { conversationId: string, runId: string, cursor: string, limit },
    ["conversationId", "runId"],
  ),
  tool(
    "list_conversations",
    "List local Mori conversations across projects with live busyState (idle/running/awaiting_user), mute state, and circuit-breaker status. Returns { currentConversationId, items, hasMore, nextCursor? }. Excludes the current conversation by default unless includeCurrent=true. Supports filtering by query, project, workspacePath, status, includeMuted, limit, and cursor.",
    {
      query: { type: "string" },
      project: { type: "string" },
      workspacePath: { type: "string" },
      status: { type: "string", enum: ["idle", "running", "awaiting_user"] },
      includeCurrent: { type: "boolean" },
      includeMuted: { type: "boolean" },
      limit: { type: "integer", minimum: 1, maximum: 200 },
      cursor: { type: "string", minLength: 1 },
    },
    [],
    true,
  ),
  tool(
    "spawn_conversation",
    "Spawn a new independent Mori conversation inheriting the caller's workspacePath, coreKind, and permission configuration by default. Cannot escalate permissions. Supports optional useWorktree for isolated git worktree execution. Returns conversationId, title, workspacePath, status, startedMessageId, and metadata.",
    {
      prompt: { type: "string", minLength: 1, maxLength: 64000 },
      title: { type: "string", minLength: 1, maxLength: 200 },
      workspacePath: { type: "string", minLength: 1, maxLength: 4096 },
      coreKind: { type: "string", minLength: 1, maxLength: 64 },
      useWorktree: { type: "boolean" },
    },
    ["prompt"],
    false,
  ),
  tool(
    "send_conversation_message",
    "Send a cross-project message from the authenticated conversation to another conversation. Sender identity is enforced by the host. delivery is required: steer (nudge active turn or start idle turn, with short-window coalescing when busy), queue (enqueue for next turn), or log_only (persist without waking target). Returns honest delivery status, including blocked_muted, blocked_circuit_open, or failed when applicable.",
    {
      toConversationId: { type: "string", minLength: 1, maxLength: 200 },
      content: { type: "string", minLength: 1, maxLength: 64000 },
      delivery: { type: "string", enum: ["steer", "queue", "log_only"] },
      replyTo: { type: "string", minLength: 1, maxLength: 200 },
      meta: { type: "object", additionalProperties: true },
    },
    ["toConversationId", "content", "delivery"],
    false,
  ),
  tool(
    "list_conversation_messages",
    "List cross-session message records involving the authenticated conversation, newest first, with cursor pagination. Filter by direction (inbox/outbox/all), peerConversationId, messageId, or beforeCursor.",
    {
      direction: { type: "string", enum: ["inbox", "outbox", "all"] },
      peerConversationId: { type: "string", minLength: 1, maxLength: 200 },
      messageId: { type: "string", minLength: 1, maxLength: 200 },
      beforeCursor: { type: "string", minLength: 1 },
      limit: { type: "integer", minimum: 1, maximum: 200 },
    },
    [],
    true,
  ),
  tool(
    "read_browser_selection",
    "Read the immutable text/element snapshot explicitly selected and referenced by the user. Returns captured text, surrounding context, exact browserId, frame URL, selector path, timestamp, local screenshotPath and current live availability. Set includeScreenshot=true to retrieve the saved screenshot. Works after tab closure; a stale snapshot cannot authorize live actions.",
    { selectionId: string, includeScreenshot: { type: "boolean" } },
    ["selectionId"],
  ),
  tool(
    "browser_reference",
    "Read or interact with the exact existing browserId explicitly referenced by the user in this conversation. Use a listed action such as snapshot, screenshot, get_text, eval or cdp. Both the short name and its agent_browser_* spelling are accepted (for example snapshot and agent_browser_snapshot). eval arguments: {script} for live DOM/computed styles/inline SVG/JS state. cdp arguments: {method, params?, sessionId?, captureEvents?, waitMs? (0-5000), maxEvents? (1-10000), output? (inline/file)}; use Page.getResourceTree then Page.getResourceContent {frameId,url} to read browser-held JS/CSS/SVG/logo/image/font files including cross-origin resources. Resource URLs belong inside params, not top-level arguments. Debugger.enable with captureEvents:[Debugger.scriptParsed] discovers JS scriptIds for Debugger.getScriptSource; CSS.enable with captureEvents:[CSS.styleSheetAdded] discovers styleSheetIds for CSS.getStyleSheetText (DOM.enable first). Target.setAutoAttach with params:{autoAttach:true}, captureEvents:[Target.attachedToTarget] discovers child iframe/worker sessionIds for use in subsequent CDP calls. Large CDP results return a complete temporary JSON file. Use snapshot first for ref-based interaction. No new tabs or URL substitution. Page state and snapshot refs stay bound to browserId. Selection references require selectionId and original-document validation.",
    {
      browserId: string,
      selectionId: string,
      action: { ...string, enum: BROWSER_REFERENCE_ACTION_VALUES },
      arguments: { type: "object", additionalProperties: true },
    },
    ["browserId", "action"],
    false,
  ),
  tool(
    "operator_report_progress",
    "Report a structured milestone or progress update from a dispatched work Agent to the active IM status card (Feishu/IM). Fails explicitly if this conversation is not bound to an active IM dispatch job.",
    {
      summary: { type: "string", minLength: 1, maxLength: 2000 },
      stage: { type: "string", minLength: 1, maxLength: 120 },
      percent: { type: "integer", minimum: 0, maximum: 100 },
    },
    ["summary"],
    false,
  ),
  tool(
    "operator_ask_owner",
    "Escalate a concrete question or decision request from a work Agent directly to the Owner's connected IM channel (Feishu/WeChat). Use only when genuinely blocked on a decision or missing requirement.",
    {
      question: { type: "string", minLength: 1, maxLength: 4000 },
      options: { type: "array", maxItems: 6, items: string },
      urgency: { type: "string", enum: ["normal", "high"] },
    },
    ["question"],
    false,
  ),
  tool(
    "operator_deliver",
    "Submit structured delivery results from a dispatched work Agent back to Mori Operator: technical summary (for Owner), optional external reply suggestion, artifact paths, memoryProposals (only ordinary Owner-task proposals auto-archive. Members may propose project_shared memories for authorized projects with Owner approval. Guests cannot propose memories), and docWriteProposals.",
    {
      technicalSummary: { type: "string", minLength: 1, maxLength: 6000 },
      externalReplySuggestion: { type: "string", maxLength: 3000 },
      artifactPaths: { type: "array", maxItems: 20, items: string },
      memoryProposals: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["type", "title", "content"],
          properties: {
            type: { type: "string", enum: [...MEMORY_TYPES], description: "fact: stable fact, preference: user preference or rule, event: include when it happened, lesson: reusable learning" },
            visibilityScope: {
              type: "string",
              enum: ["owner_only", "project_shared", "external_safe"],
            },
            title: { type: "string", minLength: 1, maxLength: 100 },
            content: { type: "string", minLength: 1, maxLength: 1200 },
            importance: { type: "integer", minimum: 1, maximum: 5 },
            pinned: { type: "boolean" },
            reason: { type: "string", maxLength: 400 },
          },
        },
      },
      docWriteProposals: {
        type: "array",
        maxItems: 10,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title", "summary"],
          properties: {
            title: { type: "string", minLength: 1, maxLength: 200 },
            summary: { type: "string", minLength: 1, maxLength: 1000 },
            targetDocId: { type: "string" },
            localMarkdownPath: { type: "string" },
          },
        },
      },
    },
    ["technicalSummary"],
    false,
  ),
  tool(
    "doc_list_catalog",
    "Search or list locally organized knowledge documents (ingested from Feishu/docs into local Markdown + SQLite FTS5). Uses authorized search within this task.",
    {
      query: { type: "string", maxLength: 500 },
      cursor: { type: "integer", minimum: 0 },
      projectPath: string,
      docId: string,
      limit: { type: "integer", minimum: 1, maximum: 30 },
    },
    [],
    true,
  ),
  tool(
    "doc_read",
    "Read a locally organized knowledge document's lossless Markdown content by docId or reference with pagination. Strictly local-only (never calls remote Feishu APIs) and enforces visibilityScope permission boundaries.",
    {
      docId: string,
      reference: string,
      offset: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 16000 },
    },
    [],
    true,
  ),
  tool(
    "doc_write",
    "Create a new Feishu cloud docx or update (replace/append) an existing Feishu document from Markdown with revision_id optimistic lock. Enforces writePolicy: read_only docs are rejected; owner_confirm docs send an interactive confirmation card to the Owner before overwriting; auto_draft writes immediately and syncs the local knowledge library.",
    {
      mode: { type: "string", enum: ["create", "replace", "append"] },
      title: { type: "string", maxLength: 200 },
      markdownContent: { type: "string", minLength: 1, maxLength: 100000 },
      docId: { type: "string", maxLength: 120 },
      targetUrl: { type: "string", maxLength: 1000 },
      folderToken: { type: "string", maxLength: 200 },
      expectedRevisionId: { type: "integer", minimum: 1 },
      purpose: { type: "string", maxLength: 400 },
      visibilityScope: { type: "string", enum: ["owner_only", "project_shared", "external_safe"] },
    },
    ["mode", "markdownContent"],
    false,
  ),
];

const OPERATOR_BRIDGE_TOOL_NAMES = new Set([
  "operator_report_progress",
  "operator_ask_owner",
  "operator_deliver",
  "doc_list_catalog",
  "doc_read",
  "doc_write",
]);

const SESSION_MESSAGING_TOOL_NAMES = new Set([
  "list_conversations",
  "spawn_conversation",
  "send_conversation_message",
  "list_conversation_messages",
]);

const SESSION_MESSAGE_DELIVERIES = new Set(["steer", "queue", "log_only"]);
const SESSION_MESSAGE_DIRECTIONS = new Set(["inbox", "outbox", "all"]);
const SESSION_CONVERSATION_STATUSES = new Set(["idle", "running", "awaiting_user"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function readOptionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${key} 必须是字符串。`);
  return value;
}

function readOptionalNonEmptyString(
  args: Record<string, unknown>,
  key: string,
  maxLength?: number,
): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} 必须是非空字符串。`);
  if (maxLength !== undefined && value.length > maxLength) {
    throw new Error(`${key} 长度超出上限（最大 ${maxLength} 字符）。`);
  }
  return value;
}

function readRequiredNonEmptyString(
  args: Record<string, unknown>,
  key: string,
  maxLength: number,
): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} 必须是非空字符串。`);
  if (value.length > maxLength) {
    throw new Error(`${key} 长度超出上限（最大 ${maxLength} 字符）。`);
  }
  return value;
}

function readOptionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`${key} 必须是布尔值。`);
  return value;
}

function readOptionalInt(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${key} 必须是 ${min}..${max} 的整数。`);
  }
  return value;
}

function parseListConversationsArgs(args: Record<string, unknown>): SessionListConversationsArgs {
  const query = readOptionalString(args, "query");
  const project = readOptionalString(args, "project");
  const workspacePath = readOptionalString(args, "workspacePath");
  const status = args.status;
  if (status !== undefined && (typeof status !== "string" || !SESSION_CONVERSATION_STATUSES.has(status))) {
    throw new Error("status 必须是 idle、running 或 awaiting_user。");
  }
  const includeCurrent = readOptionalBoolean(args, "includeCurrent");
  const includeMuted = readOptionalBoolean(args, "includeMuted");
  const parsedLimit = readOptionalInt(args, "limit", 1, 200);
  const cursor = readOptionalNonEmptyString(args, "cursor");
  return {
    ...(query !== undefined ? { query } : {}),
    ...(project !== undefined ? { project } : {}),
    ...(workspacePath !== undefined ? { workspacePath } : {}),
    ...(status !== undefined ? { status: status as "idle" | "running" | "awaiting_user" } : {}),
    ...(includeCurrent !== undefined ? { includeCurrent } : {}),
    ...(includeMuted !== undefined ? { includeMuted } : {}),
    ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
  };
}

function parseSpawnConversationArgs(args: Record<string, unknown>): SessionSpawnConversationArgs {
  const prompt = readRequiredNonEmptyString(args, "prompt", 64000);
  const title = readOptionalNonEmptyString(args, "title", 200);
  const workspacePath = readOptionalNonEmptyString(args, "workspacePath", 4096);
  const coreKind = readOptionalNonEmptyString(args, "coreKind", 64);
  const useWorktree = readOptionalBoolean(args, "useWorktree");
  return {
    prompt,
    ...(title !== undefined ? { title } : {}),
    ...(workspacePath !== undefined ? { workspacePath } : {}),
    ...(coreKind !== undefined ? { coreKind } : {}),
    ...(useWorktree !== undefined ? { useWorktree } : {}),
  };
}

function parseSendConversationMessageArgs(args: Record<string, unknown>): SessionSendMessageArgs {
  const toConversationId = readRequiredNonEmptyString(args, "toConversationId", 200);
  const content = readRequiredNonEmptyString(args, "content", 64000);
  const delivery = args.delivery;
  if (typeof delivery !== "string" || !SESSION_MESSAGE_DELIVERIES.has(delivery)) {
    throw new Error("delivery 必须是 steer、queue 或 log_only。");
  }
  const replyTo = readOptionalNonEmptyString(args, "replyTo", 200);
  const meta = args.meta;
  if (meta !== undefined && !isPlainRecord(meta)) {
    throw new Error("meta 必须是普通对象。");
  }
  return {
    toConversationId,
    content,
    delivery: delivery as SessionSendMessageArgs["delivery"],
    ...(replyTo !== undefined ? { replyTo } : {}),
    ...(meta !== undefined ? { meta } : {}),
  };
}

function parseListConversationMessagesArgs(
  args: Record<string, unknown>,
): Omit<ListSessionMessagesQuery, "threadId"> {
  const direction = args.direction;
  if (
    direction !== undefined &&
    (typeof direction !== "string" || !SESSION_MESSAGE_DIRECTIONS.has(direction))
  ) {
    throw new Error("direction 必须是 inbox、outbox 或 all。");
  }
  const peerConversationId = readOptionalNonEmptyString(args, "peerConversationId", 200);
  const messageId = readOptionalNonEmptyString(args, "messageId", 200);
  const beforeCursor = readOptionalNonEmptyString(args, "beforeCursor");
  const parsedLimit = readOptionalInt(args, "limit", 1, 200);
  return {
    ...(direction !== undefined ? { direction: direction as SessionMessageDirection } : {}),
    ...(peerConversationId !== undefined ? { peerConversationId } : {}),
    ...(messageId !== undefined ? { messageId } : {}),
    ...(beforeCursor !== undefined ? { beforeCursor } : {}),
    ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
  };
}

export type SessionMessagingMcpHandler = Pick<
  SessionMessageBus,
  "listConversations" | "listConversationsPage" | "spawnConversation" | "sendMessage" | "listMessages"
>;

export type OperatorContextBridgeHandler = (input: {
  threadId: string;
  name: string;
  args: Record<string, unknown>;
}) => Promise<unknown>;

export class ContextReferenceMcpGateway {
  private readonly auth = new BrowserMcpAuthRegistry();
  private readonly secret = createBrowserMcpControlSecret();
  private server: http.Server | undefined;
  private starting: Promise<void> | undefined;
  fileShare?: (threadId:string,args:Record<string,unknown>,signal?:AbortSignal)=>Promise<unknown>;
  private operatorBridge: OperatorContextBridgeHandler | undefined;
  constructor(
    private readonly service: ComposerReferenceService,
    private readonly multiAgents?: MultiAgentsService,
    private sessionMessaging?: SessionMessagingMcpHandler,
  ) {}
  setSessionMessaging(handler: SessionMessagingMcpHandler | undefined): void {
    this.sessionMessaging = handler;
  }
  setOperatorBridge(handler: OperatorContextBridgeHandler | undefined): void {
    this.operatorBridge = handler;
  }
  async resolveInjection(threadId: string) {
    this.starting ??= this.start();
    await this.starting;
    return buildEcoHttpInjection({
      name: CONTEXT_MCP_SERVER,
      controlBaseUrl: `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`,
      controlSecretHeader: "X-Eco-Context-Secret",
      controlSecret: this.secret,
      authToken: this.auth.ensure(threadId).token,
      enabledTools: contextReferenceTools.map((item) => item.name),
    });
  }
  revokeThread(id: string) {
    this.auth.revokeThread(id);
  }
  disposeThread(id: string) {
    this.revokeThread(id);
    this.service.disposeThread(id);
  }
  async close() {
    if (this.server)
      await new Promise<void>((resolve, reject) =>
        this.server!.close((error) => (error ? reject(error) : resolve())),
      );
  }
  private async start() {
    this.server = http.createServer((request, response) => {
      void handleMcpStreamableHttpRequest(
        request,
        response,
        {
          serverName: CONTEXT_MCP_SERVER,
          instructions: CONTEXT_REFERENCE_PROMPT,
          listTools: async ({ authToken }) => {
            if (!this.auth.resolve(authToken)) throw new Error("缺少当前会话认证。");
            return { tools: contextReferenceTools };
          },
          callTool: async ({ name, arguments: args, authToken, signal }) => {
            try {
              const threadId = this.auth.resolve(authToken)?.threadId;
              if (!threadId) throw new Error("缺少当前会话认证。");
              const definition = contextReferenceTools.find((item) => item.name === name);
              if (!definition) throw new Error("未知引用工具。");
              const fields = definition.inputSchema!.properties as Record<string, unknown>;
              if (Object.keys(args).some((key) => !Object.hasOwn(fields, key)))
                throw new Error("工具参数包含不允许的字段。");
              if (name==="file_share") {
                if (!this.fileShare) throw Error("文件分享尚未初始化");
                const result=await this.fileShare(threadId,args,signal);
                return {content:[{type:"text",text:JSON.stringify(result)}]};
              }
              if (name.startsWith("multi_agents_")) {
                if (!this.multiAgents) throw new Error("Multi-Agents 尚未初始化。");
                const result = await this.multiAgents.tool(threadId, name, args);
                return { content: [{ type: "text", text: JSON.stringify(result) }] };
              }
              if (OPERATOR_BRIDGE_TOOL_NAMES.has(name)) {
                if (!this.operatorBridge) throw new Error("IM 接线员双向桥接尚未初始化。");
                const result = await this.operatorBridge({ threadId, name, args });
                return { content: [{ type: "text", text: JSON.stringify(result) }] };
              }
              if (SESSION_MESSAGING_TOOL_NAMES.has(name)) {
                if (!this.sessionMessaging) throw new Error("跨会话消息服务尚未初始化。");
                if (name === "list_conversations") {
                  const result = await this.sessionMessaging.listConversationsPage(
                    threadId,
                    parseListConversationsArgs(args),
                  );
                  return { content: [{ type: "text", text: JSON.stringify(result) }] };
                }
                if (name === "spawn_conversation") {
                  const result = await this.sessionMessaging.spawnConversation(
                    threadId,
                    parseSpawnConversationArgs(args),
                  );
                  return { content: [{ type: "text", text: JSON.stringify(result) }] };
                }
                if (name === "send_conversation_message") {
                  const result = await this.sessionMessaging.sendMessage(
                    threadId,
                    parseSendConversationMessageArgs(args),
                  );
                  return { content: [{ type: "text", text: JSON.stringify(result) }] };
                }
                const page = this.sessionMessaging.listMessages(
                  threadId,
                  parseListConversationMessagesArgs(args),
                );
                return {
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify({
                        items: page.items.map(toPublicSessionMessageRecord),
                        hasMore: page.hasMore,
                        ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
                      }),
                    },
                  ],
                };
              }
              if (name === "browser_reference")
                return (await this.service.browserTool(threadId, args, signal)) as McpToolCallResult;
              if (name === "read_browser_selection")
                return await this.service.readBrowserSelection(threadId, args);
              if (["list_todos", "read_todo", "create_todo", "update_todo_status"].includes(name))
                return this.service.todoTool(threadId, name, args);
              const result =
                name === "read_plan"
                  ? this.service.readPlan(args)
                  : name === "read_conversation"
                  ? this.service.readConversation(args)
                  : name === "read_conversation_message"
                    ? this.service.readMessage(args)
                    : this.service.readTools(args);
              return { content: [{ type: "text", text: JSON.stringify(result) }] };
            } catch (error) {
              return {
                isError: true,
                content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
              };
            }
          },
        },
        { controlSecretHeader: "x-eco-context-secret", controlSecret: this.secret },
      ).catch((error) => {
        if (!response.headersSent) response.writeHead(500);
        response.end(String(error));
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", resolve);
    });
  }
}
