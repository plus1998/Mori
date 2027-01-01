import { currentPolicyInput } from "./mori-retired-settings";
import fs from "node:fs";
import { sanitizeInboundFileName } from "./feishu-im-adapter";
import { dispatchRecommendation, recommendedToDispatchSelection, selectDispatch, type DispatchProbe } from "./operator-dispatch-selection";
import type { MoriAssistantImMessageMeta,MoriScheduledDelivery } from "../shared/mori-assistant";
import { randomUUID, createHash } from "node:crypto";
import { inboxKey } from "./mori-assistant-inbox";
import { MoriTopicShareHost, type TopicShareCandidateView } from "./mori-topic-share-host";
import {
  classifyJevAttention,
  classifyJevMessage,
  classifyJevTopic,
  boundJevAttentionText,
  JEV_ATTENTION_MAX_CHARS,
  JEV_ATTENTION_INITIAL_TIMEOUT_MS,
  JEV_ATTENTION_RETRY_TIMEOUT_MS,
  JEV_TOPIC_MAX_CANDIDATES,
  JEV_TOPIC_MATCH_MIN_CONFIDENCE,
  JEV_TOPIC_NO_TOPIC_MIN_CONFIDENCE,
  type JevSignal,
  type JevAttentionSignal,
  type JevTopicCandidate,
  type JevTopicSignal,
  type JevUnavailable,
} from "./mori-jev-classifier";
import type { TopicAuthority,TopicShareGrant,TopicRecord,TopicReplySubscription } from "../shared/mori-topic";
import path from "node:path";
import { matchSubtaskCommand } from "../shared/assistant-subtask";
import type { ApprovalModelSelection } from "../shared/approval-model";
import type {
  CardActionResponse,
  ChannelAddress,
  ChannelChatSummary,
  ChannelRuntimeStatus,
  DownloadedInboundFile,
  IMChannelAdapter,
  InboundFileDownloadOptions,
  NormalizedCardAction,
  NormalizedInboundMessage,
  NormalizedInboundRecall,
  OutboundCardButton,
  OutboundCardSpec,
  OutboundCardTone,
  OutboundMention,
  OutboundSendOptions,
} from "../shared/im-channel";
import type {
  ExternalDocumentWriteRequest,
  ExternalDocumentWriteResult,
} from "../shared/external-document";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  GROUP_IGNORE_MIN_CONFIDENCE,
  MORI_OPERATOR_CHANNELS as C,
  OWNER_PRINCIPAL_ID,
  type AssistantWorkItemDetail,
  type AssistantWorkItemLogRecord,
  type AssistantWorkItemRecord,
  type DispatchJobRecord,
  type DocWriteRequestRecord,
  type FeishuChannelConfig,
  type IMChannelPublicRecord,
  type InboundEventIngestStatus,
  type InboundEventRecord,
  type KnowledgeDocDetail,
  type KnowledgeConfig,
  type KnowledgeDocRecord,
  isMemoryType,
  type EmbeddingModelOption,
  type SaveMem0SettingsInput,
  type MemoryProposalStatus,
  type MemoryVisibilityScope,
  type MessageBatchRecord,
  type OperatorActivationState,
  type OperatorAppendWorkItemLogInput,
  type OperatorBatchTraceDetail,
  type OperatorBindOwnerIdentityInput,
  type OperatorDeleteWorkItemInput,
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  type OperatorDispatchCandidate,
  type OperatorDispatchAccountOption,
  type OperatorDispatchModelOption,
  type OperatorIngestKnowledgeUrlInput,
  type OperatorListChatsInput,
  type OperatorListWorkItemsInput,
  type OperatorMemberSyncResponse,
  type OperatorMemoryProposalRecord,
  type OperatorMemoryRecord,
  type OperatorMergeMemoriesInput,
  type OperatorPolicyBundle,
  type OperatorPolicyRevisionRecord,
  type OperatorPolicyState,
  type OperatorProjectView,
  type OperatorResolveDraftReplyInput,
  type OperatorResolveDocWriteRequestInput,
  type OperatorResolveMemoryProposalInput,
  type OperatorResolveRequestCardInput,
  type OperatorSaveFeishuChannelInput,
  type OperatorSaveMemoryInput,
  type OperatorSaveProjectProfileInput,
  type OperatorSaveWorkItemInput,
  type OperatorSearchKnowledgeInput,
  type OperatorSearchMemoriesInput,
  type OperatorSetActivationInput,
  type OperatorSnapshot,
  type OperatorSubmitMemoryProposalInput,
  type OperatorTestChannelInput,
  type OperatorTestChannelResult,
  type OperatorToggleChannelInput,
  type OperatorTriageModelOption,
  type OperatorTriggerWorkFollowUpInput,
  type OperatorTriggerWorkFollowUpResult,
  type OperatorUnbindOwnerIdentityInput,
  type OperatorUpdateKnowledgeMetaInput,
  type OperatorUpdatePrincipalInput,
  type OperatorWriteKnowledgeFeishuInput,
  type OperatorWriteKnowledgeFeishuResult,
  type PrincipalRecord,
  type PrincipalRole,
  type RequestCardRecord,
  type TriageRunRecord,
  type TriageState,
  type WorkItemFollowUpPolicy,
  type WorkItemKind,
  type WorkItemLogActor,
  type WorkItemLogEventType,
  type WorkItemPriority,
  type WorkItemStatus,
  type WorkItemWaitingOnType,
  WORK_ITEM_FOLLOW_UP_POLICIES,
  WORK_ITEM_KINDS,
  WORK_ITEM_LOG_ACTORS,
  WORK_ITEM_LOG_EVENT_TYPES,
  WORK_ITEM_NOTIFY_CHANNELS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_WAITING_ON_TYPES,
  type WorkItemNotifyChannel,
  type WorkItemNotifyTarget,
} from "../shared/im-operator";
import type { MoriScheduledFeishuTarget } from "../shared/mori-scheduled-action";
import type { ProjectTodoStatus } from "../shared/project-todos";
import { validateOperatorPolicyBundle } from "../shared/im-operator-policy-validator";
import type { AnthropicProxyRoute } from "./anthropic-proxy";
import type { TriageModelRoute } from "./operator-triage-model-route";
import {
  FEISHU_CAPABILITIES,
  FeishuIMAdapter,
  type FeishuAdapterConfig,
  type FetchedFeishuDocument,
} from "./feishu-im-adapter";
import { WECHAT_CAPABILITIES } from "./wechat-im-adapter";
import { extractFeishuDocUrlsFromText, parseFeishuDocumentUrl } from "./feishu-docx-markdown";
import { IMChannelRegistry } from "./im-channel-registry";
import {
  formatFeishuAssistantFailureNotice,
  markFeishuReplyNotDispatched,
  requestsNoFeishuReply,
} from "./mori-feishu-reply";
import {
  type AssistantKind,
  type AssistantProjectScopeMode,
  PERSONAL_ASSISTANT_ID,
} from "../shared/mori-assistants";
import type {
  OperatorSaveLocalKnowledgeInput,
} from "../shared/im-operator";
import {
  extractFlowControl,
  OperatorInboundCoordinator,
} from "./operator-inbound-coordinator";
import {
  OperatorDispatchService,
  resolveProjectDispatchDefaults,
  type DispatchStartThreadRequest,
  type DispatchStartThreadResult,
  type DispatchThreadSnapshot,
} from "./operator-dispatch-service";
import { detectInboundImageMediaType } from "./inbound-image";
import { UnsupportedIsolationError, type PreparedAssistantSession } from "./mori-assistant-session";
import { ColleagueImageError, colleagueScope, runColleagueAgent } from "./operator-colleague-agent";
import { runIsolatedExternalReception, type ReceptionResult } from "./operator-external-reception";
import {
  OperatorKnowledgeService,
  type KnowledgeCaller,
  type OperatorKnowledgeIngestResult,
} from "./operator-knowledge-service";
import {
  OperatorMemoryService,
  PUBLIC_MEMORY_PREVIEW,
  type MemoryCaller,
  type MemoryReadCaller,
  type ConversationHistoryHit,
} from "./operator-memory-service";
import { OperatorOutboxWorker } from "./operator-outbox-worker";
import { OperatorStore, type OperatorSecretCodec } from "./operator-store";
import type { SessionMessageBus } from "./session-message-bus";

export const DEFAULT_FEISHU_CHANNEL_ID = "feishu:default";
export const OPERATOR_SESSION_ID_PREFIX = "operator:";

export function operatorSessionIdForAssistant(assistantId: string): string {
  return `${OPERATOR_SESSION_ID_PREFIX}${assistantId}`;
}

export type OperatorSessionMessageKind =
  | "operator.dispatch"
  | "operator.progress"
  | "operator.ask_owner"
  | "operator.deliver"
  | "operator.dispatch_followup";

export interface OperatorSessionMessageMeta {
  kind: OperatorSessionMessageKind;
  jobId?: string;
  channelId: string;
  assistantId: string;
  [key: string]: unknown;
}

export type OperatorSessionMessageBus = Pick<SessionMessageBus, "sendMessage"> &
  Partial<Pick<SessionMessageBus, "onMessage" | "listConversations">>;

export interface OperatorDesktopProjectSummary {
  path: string;
  name?: string;
}

export interface OperatorThreadSummary {
  id: string;
  workspacePath: string;
  status: string;
  title?: string;
  rollingSummary?: string;
  updatedAt?: string;
}

export interface OperatorIpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface OperatorHostDeps {
  colleagueHome?: string;
  imOnlyApprovals?: boolean;
  prepareColleagueSession?: () => Promise<PreparedAssistantSession>;
  configuredAssistantModel?: () => string;
  /** Public assistant name/role label only; never instructions, memory or project data. */
  receptionIdentity?: () => {name:string;roleTitle:string};
  /** Assistant instance identity owning this operator/memory/knowledge engine. Defaults to "work_default" for legacy callers. */
  assistantId?: string;
  assistantKind?: AssistantKind;
  /** Default Feishu channel ID for this assistant instance. */
  defaultFeishuChannelId?: string;
  /** Project visibility mode: "all" (personal default) vs "allowlist" (work default). */
  projectScopeMode?: AssistantProjectScopeMode | (() => AssistantProjectScopeMode);
  /** Global Feishu AppID conflict validator across all assistant instances. */
  assertFeishuAppIdAvailable?: (appId: string, assistantId: string) => void;
  dataDir: string;
  /** Optional explicit SQLite path (e.g. ":memory:" in unit tests). */
  dbPath?: string;
  /** Optional explicit directory for local organized Markdown knowledge documents. */
  knowledgeDir?: string;
  /** Optional explicit directory where IM attachments downloaded on demand are saved. */
  inboundFilesDir?: string;
  secretCodec: OperatorSecretCodec;
  desktopProjects(): OperatorDesktopProjectSummary[];
  listThreads?: () => OperatorThreadSummary[];
  /** Lazily computes a short rolling summary for a candidate thread (only called for Top-8 triage candidates). */
  getThreadRollingSummary?: (threadId: string) => string;
  /** Electron ipcMain instance to bind IPC handlers (omit in unit tests). */
  ipcMain?: OperatorIpcMainLike;
  /** Optional custom change notifier (e.g. broadcasting MORI_OPERATOR_CHANNELS.changed to BrowserWindows). */
  broadcastChanged?: () => void;
  reportError?: (error: unknown) => void;
  onDiagLog?: (level: "error" | "warn" | "info", message: string) => void;
  createFeishuAdapter?: (config: FeishuAdapterConfig) => IMChannelAdapter;
  /** Optional Feishu document fetcher override (used in unit tests; defaults to FeishuIMAdapter.fetchFeishuDocument). */
  fetchFeishuDocument?: (url: string, channelId?: string) => Promise<FetchedFeishuDocument>;
  /** Optional Feishu document writer override (used in unit tests; defaults to FeishuIMAdapter.writeFeishuDocument). */
  writeFeishuDocument?: (
    request: ExternalDocumentWriteRequest,
    channelId?: string,
  ) => Promise<ExternalDocumentWriteResult>;
  /** List enabled SystemOne (Jev) and LLM models selectable for Gate 1 triage. */
  listTriageModelOptions?: () => OperatorTriageModelOption[];
  listEmbeddingModels?: () => EmbeddingModelOption[];
  resolveEmbeddingProvider?: import("./embedding-client").ResolveEmbeddingProvider;
  /** List enabled chat-capable providers/models selectable for dispatching work Agents. */
  listDispatchModelOptions?: () => OperatorDispatchModelOption[];
  /** List logged-in Codex ChatGPT / Antigravity / Grok accounts selectable for dispatching work Agents. */
  createDispatchProbe?: () => DispatchProbe;
  resolveRecommendedAccount?: (
    policy: import("../shared/recommended-accounts").RecommendedAccountPolicy,
  ) => Promise<import("./recommended-account-resolver").ResolvedRecommendedAccount>;
  listDispatchAccountOptions?: () => Promise<OperatorDispatchAccountOption[]> | OperatorDispatchAccountOption[];
  /** Resolve an ApprovalModelSelection into an executable SystemOne or LLM route. */
  resolveTriageModelRoute?: (selection: ApprovalModelSelection) => TriageModelRoute;
  /** Resolve a stateless chat LLM route (never SystemOne) for external reception. */
  resolveAuxiliaryChatRoute?: (policy: OperatorPolicyBundle) => AnthropicProxyRoute | undefined;
  /** Optional custom fetch for unit tests. */
  triageFetcher?: typeof fetch;
  /** Optional unified SessionMessageBus for bidirectional Operator <-> work thread messaging and audit logging. */
  sessionMessageBus?: OperatorSessionMessageBus;
  /** Optional bound Operator conversation ID on SessionMessageBus; defaults to `operator:${assistantId}`. */
  operatorThreadId?: string;
  /** Optional low-level override hook (bypassing default Gate 1 triage, mainly for tests). */
  onAcceptedBatch?: (
    batch: MessageBatchRecord,
    message: NormalizedInboundMessage,
    principal: PrincipalRecord,
  ) => Promise<void>;
  /** Project Agent execution hooks powering OperatorDispatchService (Worktree + allow_all). */
  projectDispatch?: {
    startProjectThread(request: DispatchStartThreadRequest): Promise<DispatchStartThreadResult>;
    cancelProjectThread?(threadId: string): Promise<void>;
    getThreadSnapshot(threadId: string): DispatchThreadSnapshot | undefined;
  };
  /** Real Mori ProjectTodoStore lifecycle bridge for external RequestCards & dispatched tasks. */
  projectTodos?: {
    createTodo(input: { projectPath: string; text: string }): { id: string };
    updateStatus(todoId: string, status: ProjectTodoStatus): void;
    appendReference(prompt: string, todoId: string): string;
  };
  /** Optional Conversation V2 FTS5 history recall scoped by principal authorization. */
  searchConversationHistory?: (input: {
    query: string;
    allowedProjects?: readonly string[];
    projectPath?: string;
    limit: number;
  }) => ConversationHistoryHit[];
  /** Cross-process approval bridge: resolves a pending work-Agent sensitive tool approval from Owner IM card. */
  resolveThreadApproval?: (input: {
    threadId: string;
    toolUseId: string;
    decision: "approved" | "rejected";
    feedback?: string;
  }) => Promise<{ ok: boolean; alreadyResolved?: boolean }>;
  /** Privileged Owner Mori Operator runtime (ONLY invoked for principal.role === "owner").
   * May return `{ completion }` once durably enqueued so the inbound coordinator
   * releases its concurrency slot immediately while final batch/inbox settlement
   * waits for `completion`. */
  runOwnerOperator?: (input: {
    singleApprovalId?: string;
    /** A bounded, authorized continuation needs Main to decide whether to engage; never force a group reply. */
    ambientReview?: boolean;
    /** Host-verified reference-only same-requester group context; also
     * available on a positive attention decision when the normal recent
     * transcript would truncate the actual latest question or answer. */
    ambientContext?: string;
    batch: MessageBatchRecord;
    triageRun: TriageRunRecord;
    message: NormalizedInboundMessage;
    principal: PrincipalRecord;
  }) => Promise<string | { completion: Promise<string> }>;
  /** Physically isolated unprivileged External Reception runtime (ZERO Mori privileged tools). */
  runExternalReception?: (input: {
    batch: MessageBatchRecord;
    triageRun: TriageRunRecord;
    message: NormalizedInboundMessage;
    principal: PrincipalRecord;
    policy: OperatorPolicyBundle;
    discretionary?:boolean;
  }) => Promise<string | ReceptionResult>;
  /** Returns whether this assistant instance is enabled and allowed to run proactive work-tracker follow-ups. */
  isAssistantEnabledForFollowUp?: () => boolean;
  /** Runs a focused assistant follow-up turn for due or manually triggered work-tracker items. */
  runWorkTrackerFollowUp?: (input: {
    items: Array<{
      item: AssistantWorkItemRecord;
      parent?: AssistantWorkItemRecord;
      recentLogs: AssistantWorkItemLogRecord[];
    }>;
    trigger: "scheduled_scan" | "manual";
  }) => Promise<{ replyText: string;attemptedItemIds?:string[] }>;
  /** Periodic SQL scan interval for due work-tracker items in ms (default 60_000; 0 disables timer). */
  workFollowUpScanIntervalMs?: number;
  /** Minimum cooldown between automatic follow-up scans for the same item in ms (default 600_000). */
  workFollowUpCooldownMs?: number;
}

export function normalizeFeishuChannelConfig(raw: unknown): FeishuChannelConfig {
  const input =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const appId = typeof input.appId === "string" ? input.appId.trim() : "";
  const domain = input.domain === "lark" ? "lark" : "feishu";
  const processingMode = input.processingMode === "active" ? "active" : "observe_only";
  const groupScopeMode = input.groupScopeMode === "all" ? "all" : "allowlist";
  const allowedChatIds = Array.isArray(input.allowedChatIds)
    ? [
        ...new Set(
          input.allowedChatIds
            .map((item) => (typeof item === "string" ? item.trim() : ""))
            .filter(Boolean),
        ),
      ]
    : [];
  const groupRequireMention =
    typeof input.groupRequireMention === "boolean"
      ? input.groupRequireMention
      : DEFAULT_FEISHU_CHANNEL_CONFIG.groupRequireMention;
  const directMessageMode =
    input.directMessageMode === "all" ||
    input.directMessageMode === "owner_only" ||
    input.directMessageMode === "disabled"
      ? input.directMessageMode
      : DEFAULT_FEISHU_CHANNEL_CONFIG.directMessageMode;
  // Display-only: keep names for chats that are actually allowlisted, so stale entries
  // cannot accumulate and nothing here feeds the access decision.
  const allowedSet = new Set(allowedChatIds);
  const allowedChatNames: Record<string, string> = {};
  if (input.allowedChatNames && typeof input.allowedChatNames === "object") {
    for (const [chatId, name] of Object.entries(input.allowedChatNames as Record<string, unknown>)) {
      if (!allowedSet.has(chatId)) continue;
      if (typeof name !== "string") continue;
      const trimmed = name.trim().slice(0, 120);
      if (trimmed) allowedChatNames[chatId] = trimmed;
    }
  }

  return {
    appId,
    domain,
    processingMode,
    groupScopeMode,
    allowedChatIds,
    allowedChatNames,
    groupRequireMention,
    directMessageMode,
  };
}

function priorityForRole(role: PrincipalRole): 0 | 1 | 2 | 3 {
  if (role === "owner") return 0;
  if (role === "trusted") return 1;
  if (role === "colleague") return 2;
  return 3;
}

function nowIso(): string {
  return new Date().toISOString();
}

export class OperatorHost {
  private readonly colleagueInputs = new Map<string, {
    batch: MessageBatchRecord; receive: (message: NormalizedInboundMessage) => void;
  }>();
  private readonly colleagueQueues = new Map<string, Promise<void>>();
  private readonly activeOwnerRuns = new Set<Promise<void>>();
  private readonly resolvingCards = new Set<string>();
  private readonly colleagueStop = new AbortController();
  readonly store: OperatorStore;
  private readonly topicShares:MoriTopicShareHost;
  readonly memory: OperatorMemoryService;
  readonly knowledge: OperatorKnowledgeService;
  readonly registry: IMChannelRegistry;
  readonly coordinator: OperatorInboundCoordinator;
  readonly outboxWorker: OperatorOutboxWorker;
  readonly dispatcher?: OperatorDispatchService;
  private readonly deps: OperatorHostDeps;
  private readonly ipcChannels: string[] = [];
  private unsubscribeSessionMessageBus: (() => void) | null = null;
  private cachedDispatchAccounts: OperatorDispatchAccountOption[] = [];
  private readonly rehydratingInbound = new Set<string>();
  private readonly inboundPreparation = new Map<string,Promise<void>>();
  private readonly enqueuedInbound = new Set<string>();
  private readonly readingInboundCards = new Set<string>();
  private readonly readingInboundMergeForwards = new Set<string>();
  private readonly readingInboundQuotes = new Set<string>();
  private readonly mentionGets = new Set<string>();
  private readonly mentionGetsInFlight=new Map<string,Promise<void>>();
  private readonly chatNameCache = new Map<string, { name: string; fetchedAt: number }>();
  private readonly chatNameChannelFetchedAt = new Map<string, number>();
  private readonly chatNameSingleFetchedAt = new Map<string, number>();
  private readonly inFlightChannelChatList = new Map<string, Promise<void>>();
  private readonly inFlightSingleChatLookup = new Map<string, Promise<string | undefined>>();
  private readonly pendingOwnerQuestions = new Map<
    string,
    {
      id: string;
      threadId: string;
      jobId?: string;
      batchId?: string;
      projectName: string;
      question: string;
      channelId: string;
      cardMessageId?: string;
      createdAt: string;
    }
  >();
  private readonly heldBacklogItems: Array<{
    eventId: string;
    message: NormalizedInboundMessage;
    principal: PrincipalRecord;
    reason: string;
  }> = [];
  private backlogFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly rateLimitNotifiedAt = new Map<string, number>();
  private readonly triageCircuit = {
    consecutiveFailures: 0,
    openUntilMs: 0,
    alertedAtMs: 0,
  };
  private readonly progressCardLastPatchedAt = new Map<string, number>();
  private readonly progressCardPendingPatch = new Map<
    string,
    {
      timer: ReturnType<typeof setTimeout>;
      channelId: string;
      cardMessageId: string;
      card: OutboundCardSpec;
    }
  >();
  private closed = false;
  private initialized = false;
  private workFollowUpScanTimer: ReturnType<typeof setInterval> | null = null;
  private workFollowUpWarmupTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly workFollowUpInFlight = new Set<string>();
  private readonly workFollowUpAttemptedAt = new Map<string,{occurrence:string|undefined;at:number}>();
  private readonly repliedOwnerFailureChatsByError = new WeakMap<Error, Set<string>>();

  constructor(deps: OperatorHostDeps) {
    this.deps = deps;
    const { searchConversationHistory } = deps;
    const dbPath = deps.dbPath ?? path.join(deps.dataDir, "mori-operator.sqlite");
    this.store = new OperatorStore(dbPath, deps.secretCodec, this.assistantKind === "work", deps.resolveEmbeddingProvider);
    this.topicShares=new MoriTopicShareHost(this);
    this.memory = new OperatorMemoryService({
      store: this.store,
      reportError: (error) => this.deps.reportError?.(error),
      onIndexed: () => { if (!this.closed) this.notifyChanged(); },
      ...(searchConversationHistory
        ? {
            searchConversationHistory: (input) => {
              if (this.getProjectScopeMode() === "all") {
                return searchConversationHistory(input);
              }
              const permitted = input.allowedProjects ? new Set(input.allowedProjects) : undefined;
              const allowedProjects = this.store.listProjectProfiles()
                .filter((project) => project.enabledForOperator && (!permitted || permitted.has(project.projectPath)))
                .map((project) => project.projectPath);
              if (!allowedProjects.length || (input.projectPath && !allowedProjects.includes(input.projectPath))) {
                return [];
              }
              return searchConversationHistory({ ...input, allowedProjects });
            },
          }
        : {}),
    });
    this.knowledge = new OperatorKnowledgeService({
      dataDir: deps.dataDir,
      ...(deps.knowledgeDir ? { knowledgeDir: deps.knowledgeDir } : {}),
      store: this.store,
      fetchFeishuDocument: (url, channelId) => this.fetchFeishuDocumentViaAdapter(url, channelId),
      writeFeishuDocument: (req, channelId) => this.writeFeishuDocumentViaAdapter(req, channelId),
      onChanged: () => this.notifyChanged(),
    });
    this.registry = new IMChannelRegistry({
      onMessage: (message) => this.acceptIncomingReceipt(message),
      onRecall: (recall) => this.handleInboundRecall(recall),
      onCardAction: (action) => this.handleCardAction(action),
      onStatusChanged: (status) => this.handleChannelStatusChanged(status),
      onOutboundAudit: (event) => {
        if (event.action === "recall") {
          this.store.markOutboundMessageRecalled(event.channelId, event.platformMessageId);
          this.notifyChanged();
          return;
        }
        if (event.action === "urgent") {
          return;
        }
        this.store.recordOutboundMessage({
          channelId: event.channelId,
          platformMessageId: event.platformMessageId,
          ...(event.chatType ? { chatType: event.chatType } : {}),
          ...(event.chatId ? { chatId: event.chatId } : {}),
          ...(event.replyToMessageId ? { replyToMessageId: event.replyToMessageId } : {}),
          ...(event.msgType ? { msgType: event.msgType } : {}),
          ...(event.contentPreview ? { contentPreview: event.contentPreview } : {}),
        });
        this.notifyChanged();
      },
    });
    this.coordinator = new OperatorInboundCoordinator({
      colleagueSessions: Boolean(deps.colleagueHome),
      independentMessages: true,
      ownerSubtaskControls: this.assistantKind === "work" && Boolean(deps.runOwnerOperator),
      getFlowControl: () => extractFlowControl(this.store.getPublishedPolicy().bundle),
      getPolicyRevision: () => this.store.getPublishedPolicy().revision,
      onBatchUpdated: (batch) => {
        this.store.saveMessageBatch(batch);
        this.notifyChanged();
      },
      onDispatchBatch: async (batch, message, principal) => {
        const run = async () => {
          const attempts = batch.eventIds.flatMap(id => {
            const entry = this.store.inbox.getBySourceRef(id);
            if(entry)this.enqueuedInbound.delete(entry.key);
            const claimed = entry && this.store.inbox.claim(entry.key,{contentVersion:entry.contentVersion});
            return claimed ? [claimed] : [];
          });
          if (batch.eventIds.length && !attempts.length) return;
          // New production batches have one original event. Never merge old
          // unclaimed/retracted content back into an authorized decision.
          if (attempts.length !== batch.eventIds.length) {
            for (const entry of attempts) this.store.inbox.settle(entry.key,entry.attemptId!,{state:"pending",reason:"批次部分已失效，等待重新校对"});
            return;
          }
          try {
            const live = this.store.findPrincipalByIdentity(message.channelId,message.senderPlatformId);
            const auth=live && this.topicAuthority(message,live);
            if (!live || !auth || live.id!==principal.id || live.role!==principal.role ||
                attempts.some(entry=>entry.scopeId!==auth.scopeId||entry.principalId!==auth.principalId||
                (entry.authorityVersion&&entry.authorityVersion!==auth.authorityVersion))) {
              for (const entry of attempts) this.store.inbox.settle(entry.key,entry.attemptId!,{state:"rejected",reason:"原发送人授权已变更"});
              return;
            }
            const settleAttempts = () => {
              if(this.closed)return;
              const actual=this.store.getMessageBatch(batch.id);
              for (const entry of attempts) {
                const latest=this.store.inbox.get(entry.key);
                if(latest?.recalledAt!==undefined)continue;
                this.store.inbox.settle(entry.key,entry.attemptId!,{
                  state:actual?.status==="failed" ? "unknown" : "consumed",
                  receipt:batch.id, ...(actual?.error ? {reason:actual.error} : {}),
                });
              }
            };
            const failAttempts = (error: unknown) => {
              if(this.closed)return;
              for (const entry of attempts) this.store.inbox.settle(entry.key,entry.attemptId!,{state:"unknown",reason:String(error)});
            };
            const outcome = await this.executeReadyBatch(batch,message,live,undefined,{
              onSettled: settleAttempts,
              onFailed: failAttempts,
            });
            if (outcome?.deferred) return;
            settleAttempts();
          } catch(error) {
            if(this.closed)return;
            for (const entry of attempts) this.store.inbox.settle(entry.key,entry.attemptId!,{state:"unknown",reason:String(error)});
            throw error;
          }
        };
        if (!deps.colleagueHome || principal.role === "owner") return run();
        const key = colleagueScope(message, principal);
        const previous = this.colleagueQueues.get(key);
        const work = previous ? previous.then(run, run) : run();
        this.colleagueQueues.set(key, work);
        try { await work; } finally {
          if (this.colleagueQueues.get(key) === work) this.colleagueQueues.delete(key);
        }
      },
    });
    this.outboxWorker = new OperatorOutboxWorker({
      store: this.store,
      registry: this.registry,
      authorizeSend: record => {
        if(typeof record.payload.topicShareGrantId==="string"){
          try {
            const share=this.topicShares.getLiveShare(record.payload.topicShareGrantId);
            const a=record.payload.address as ChannelAddress|undefined;
            if(share.state==="unknown"||share.state==="revoked"||record.payload.text!==share.approvedSummary||
              !a||a.channelId!==share.targetAddress.channelId||a.chatId!==share.targetAddress.chatId||
              a.replyToMessageId!==share.targetAddress.replyToMessageId||a.threadKey!==share.targetAddress.threadKey)
              return "共享的原目标地址、材料或送达状态已变化。";
          }catch{return "共享的双范围原授权已失效。";}
        }
        const auth=record.payload.authority as TopicAuthority|undefined;
        if(auth&&!this.verifyTopicAuthority(auth))return false;
        if(typeof record.payload.originalReplyRef==="string"){
          const address=record.payload.address as ChannelAddress|undefined;
          if(!auth||!address||!this.verifyOriginalReplyReceipt(record.payload.originalReplyRef,auth,address,typeof record.payload.originalReplyVersion==="number"?record.payload.originalReplyVersion:undefined))
            return "原飞书提醒请求人、消息或权限已失效。";
        }
        if(record.payload.scheduledDelivery && typeof record.payload.replySubscriptionId==="string"){
          try{
            if(!auth)return false;
            const scheduled=record.payload.scheduledDelivery as MoriScheduledDelivery;
            if(!scheduled.subscriptionIds.includes(record.payload.replySubscriptionId))return false;
            const verified=this.verifyScheduledReplySubscription(record.payload.replySubscriptionId,scheduled,auth);
            const destination=record.payload.address as ChannelAddress|undefined;
            if(!destination||destination.chatId!==verified.address.chatId||destination.channelId!==verified.address.channelId||
              destination.replyToMessageId!==verified.address.replyToMessageId||destination.threadKey!==verified.address.threadKey)return false;
          }catch{return "原定时回报事项或订阅授权已变化。";}
        }
        const destination=record.payload.address as ChannelAddress|undefined;
        if(auth && [record.payload.sourceKey,destination?.replyToMessageId].some(id=>typeof id==="string"&&this.store.inbox.outboundHeld(auth.scopeId,auth.principalId,id)))
          return "原请求人已暂停尚未发出的发送，已有送达状态须按原回执核对。";
        const channel=this.store.getChannelPublic(record.channelId);
        if(!channel||!channel.enabled||normalizeFeishuChannelConfig(channel.config).processingMode==="observe_only")return false;
        const address=record.payload.address as ChannelAddress|undefined;
        if(auth&&address){
          const scope=this.store.topics.getScope(auth.scopeId);
          if(!scope||scope.platform==="feishu"&&(scope.channelId!==address.channelId||scope.chatId!==address.chatId))return false;
          if(scope?.platform==="feishu"){
            const inThread=Boolean(address.inThread||(record.payload.opts as OutboundSendOptions|undefined)?.replyInThread);
            const origin=address.replyToMessageId?this.store.findInboundEventByPlatformMessageId(address.channelId,address.replyToMessageId):undefined;
            const originReceipt=origin&&this.store.inbox.getBySourceRef(origin.id);
            if(originReceipt?.recalledAt!==undefined)return "原飞书消息已撤回，未发送。";
            if(scope.threadKey!=="main"){
              if(!inThread||!origin||origin.threadKey!==scope.threadKey||origin.chatId!==scope.chatId)return false;
            }else{
              // Same chat is not the same native topic: do not widen or enter a
              // native thread merely because the channel/group ID matches.
              if(inThread||origin&&(origin.chatId!==scope.chatId||Boolean(origin.rawMeta?.inThread||origin.rawMeta?.threadId)))return false;
              if(address.replyToMessageId&&!origin)return false;
            }
          }
        }
        const cfg=normalizeFeishuChannelConfig(channel.config);
        if(address?.chatType==="group"&&cfg.groupScopeMode==="allowlist"&&!cfg.allowedChatIds.includes(address.chatId))return false;
        return true;
      },
      onDeliveryState: (record,state,messageId) => {
        const id=record.payload.topicShareGrantId;
        if(typeof id!=="string")return;
        if(state==="sent"&&messageId)this.store.topics.recordTopicShareDelivery(id,"sent",{messageId});
        else if(state==="unknown")this.store.topics.recordTopicShareDelivery(id,"unknown",{outboxId:record.id,state:"unknown"});
        this.notifyChanged();
      },
      onCardSentForJob: (jobId, messageId) => {
        const job = this.store.getDispatchJob(jobId);
        if (job && !job.statusCardMessageId) {
          this.store.saveDispatchJob({
            ...job,
            statusCardMessageId: messageId,
            updatedAt: nowIso(),
          });
          this.notifyChanged();
        }
      },
      onPermanentFailure: (record, errorMessage) => {
        const batchId =
          typeof record.payload.batchId === "string" && record.payload.batchId.trim()
            ? record.payload.batchId.trim()
            : undefined;
        if (batchId) {
          this.store.appendTraceStep({
            batchId,
            stage: "outbox",
            status: "error",
            summary: `出站重试 ${record.attempts} 次后仍失败（${record.opType}）`,
            detail: {
              outboxId: record.id,
              channelId: record.channelId,
              opType: record.opType,
              attempts: record.attempts,
            },
            error: errorMessage,
          });
          this.notifyChanged();
        }
      },
      ...(deps.reportError ? { reportError: deps.reportError } : {}),
    });

    if (deps.projectDispatch) {
      this.dispatcher = new OperatorDispatchService({
        store: this.store,
        registry: this.registry,
        getPolicy: () => this.store.getPublishedPolicy().bundle,
        getProjectProfile: (projectPath) => this.store.getProjectProfile(projectPath),
        selectDispatch: (projectPath) => this.resolveDispatchDefaultsForProject(projectPath),
        startProjectThread: async (request) => {
          const started = await deps.projectDispatch!.startProjectThread(request);
          if (
            this.deps.sessionMessageBus &&
            started.threadId &&
            started.status !== "blocked" &&
            started.status !== "failed"
          ) {
            await this.recordOperatorBusMessage({
              fromThreadId: this.operatorBusConversationId,
              toThreadId: started.threadId,
              content: request.prompt,
              clientCommandId: `op-start-${started.threadId}`,
              meta: {
                kind: "operator.dispatch",
                channelId: this.defaultFeishuChannelId,
                assistantId: this.assistantId,
                workspacePath: request.workspacePath,
                coreKind: request.coreKind,
              },
            });
          }
          return started;
        },
        sendToProjectThread: async (input) => {
          const jobId = input.clientCommandId.startsWith("op-dispatch-")
            ? input.clientCommandId.slice("op-dispatch-".length)
            : undefined;
          const job = jobId ? this.store.getDispatchJob(jobId) : undefined;
          return this.sendFollowUpViaBus({
            threadId: input.threadId,
            text: input.text,
            clientCommandId: input.clientCommandId,
            ...(jobId ? { jobId } : {}),
            channelId: job?.originChannelId ?? this.defaultFeishuChannelId,
          });
        },
        ...(deps.projectDispatch.cancelProjectThread
          ? { cancelProjectThread: deps.projectDispatch.cancelProjectThread }
          : {}),
        getThreadSnapshot: deps.projectDispatch.getThreadSnapshot,
        getEnabledProjectCount: () => this.listEnabledProjects().length,
        ...(deps.projectTodos
          ? {
              projectTodos: {
                updateStatus: deps.projectTodos.updateStatus,
                appendReference: deps.projectTodos.appendReference,
              },
            }
          : {}),
        deliverReviewedReply: async (job,text) => {
          const address=job.originAddress;
          if(job.ownerIdentity && this.store.findPrincipalByIdentity(job.ownerIdentity.channelId,job.ownerIdentity.platformUserId)?.role!=="owner")
            throw new Error("原审批授权已撤销，请核对。");
          const original=address.replyToMessageId?this.store.findInboundEventByPlatformMessageId(address.channelId,address.replyToMessageId):undefined;
          const requester=original&&this.store.findPrincipalByIdentity(address.channelId,original.senderPlatformId);
          if(!original || original.chatId!==address.chatId || original.threadKey!==address.threadKey || requester?.id!==job.principalId)
            throw new Error("原请求受众无法核验，保留待审核状态。");
          const auth=this.authorityFromImMeta({platform:address.platform,channelId:address.channelId,chatId:address.chatId,chatType:address.chatType,
            platformMessageId:original.platformMessageId,senderPlatformId:original.senderPlatformId,inThread:Boolean(address.inThread)});
          if(!auth)throw new Error("原请求授权已失效，保留待审核状态。");
          return this.sendViaOutbox(address,"send_message",{text},{replyInThread:Boolean(address.inThread)},`reviewed-reply:${job.id}`,auth,true);
        },
        notifyOwner: (payload) => this.notifyOwnerAlert(payload).then(() => undefined),
        onOutboxEnqueued: () => this.outboxWorker.triggerSoon(5_000),
        onChanged: () => this.notifyChanged(),
        ...(deps.reportError ? { reportError: deps.reportError } : {}),
      });
    }

    if (deps.sessionMessageBus?.onMessage) {
      this.unsubscribeSessionMessageBus = deps.sessionMessageBus.onMessage((message) => {
        if (this.closed) return;
        if (
          message.fromConversationId !== this.operatorBusConversationId &&
          message.toConversationId !== this.operatorBusConversationId
        ) {
          return;
        }
        if (message.metaKind?.startsWith("operator.")) {
          this.notifyChanged();
        }
      });
    }

    if (deps.ipcMain) {
      this.registerIpcHandlers();
    }
  }

  async onThreadChanged(threadId: string): Promise<void> {
    if (this.closed || !this.dispatcher) return;
    await this.dispatcher.onThreadChanged(threadId);
  }

  async onDesktopTakeover(
    threadId: string,
    action: "message" | "cancel",
    note?: string,
  ): Promise<boolean> {
    if (this.closed || !this.dispatcher) return false;
    return this.dispatcher.onDesktopTakeover(threadId, action, note);
  }

  /**
   * Forward pending sensitive tool/MCP/Bash approvals from an IM-dispatched work Agent
   * directly to the Owner's IM channel as an interactive 2-button Feishu card.
   */
  async onThreadApprovalRequested(input: {
    threadId: string;
    toolUseId: string;
    toolName: string;
    detail: string;
    reason?: string;
  }): Promise<boolean> {
    if (this.closed) return false;
    const activeJob = this.store.listDispatchJobsByThread(input.threadId, true)[0];
    if (!activeJob) return false;

    const projectName =
      this.store.getProjectProfile(activeJob.projectPath)?.displayName ||
      path.basename(activeJob.projectPath);
    const bodyLines = [
      `**项目**：${projectName} (\`${activeJob.projectPath}\`)`,
      `**工作会话**：\`${input.threadId}\` · 任务 \`${activeJob.id}\``,
      `**待审工具**：\`${input.toolName}\``,
      input.reason ? `**触发原因**：${input.reason}` : "",
      `**操作详情**：\n\`\`\`\n${input.detail.slice(0, 800)}\n\`\`\``,
    ].filter(Boolean);

    const card: OutboundCardSpec = {
      title: `敏感操作审批 · ${projectName}`,
      tone: "red",
      markdownBody: bodyLines.join("\n"),
      buttons: [
        {
          label: "允许本次操作",
          style: "primary",
          actionName: "thread_approval_decision",
          value: {
            threadId: input.threadId,
            toolUseId: input.toolUseId,
            decision: "approved",
            jobId: activeJob.id,
          },
        },
        {
          label: "拒绝操作",
          style: "danger",
          actionName: "thread_approval_decision",
          value: {
            threadId: input.threadId,
            toolUseId: input.toolUseId,
            decision: "rejected",
            jobId: activeJob.id,
          },
        },
      ],
    };

    const sent = await this.notifyOwnerAlert({
      originChannelId: activeJob.originChannelId,
      title: card.title,
      body: card.markdownBody,
      card,
      jobId: activeJob.id,
    });

    if (activeJob.batchId) {
      this.store.appendTraceStep({
        batchId: activeJob.batchId,
        stage: "agent_exec",
        status: "waiting",
        summary: `工作 Agent 触发敏感操作审批（${input.toolName}），${sent ? `已推送主人 ${sent.channelId}` : "未找到可达主人通道，请在桌面端审批"}。`,
        detail: {
          jobId: activeJob.id,
          threadId: input.threadId,
          toolUseId: input.toolUseId,
          toolName: input.toolName,
          notifiedChannelId: sent?.channelId,
          notifiedMessageId: sent?.messageId,
        },
      });
    }
    this.notifyChanged();
    return Boolean(sent);
  }

  get activePipelineReady(): boolean {
    return (
      typeof this.deps.onAcceptedBatch === "function" ||
      typeof this.deps.runOwnerOperator === "function" ||
      typeof this.deps.resolveTriageModelRoute === "function"
    );
  }

  async initialize(): Promise<void> {
    if (this.initialized || this.closed) return;
    this.initialized = true;
    this.store.inbox.recoverInterrupted();

    // WeChat is strictly reserved for the personal assistant direct channel; purge any legacy wechat rows from operator store.
    for (const channel of this.store.listChannelsPublic()) {
      if (channel.platform === "wechat") {
        this.store.deleteChannel(channel.id);
      }
    }

    // Rehydrate saved Feishu channels and auto-start enabled ones ONLY when Operator is activated.
    const activation = this.store.getActivationState();
    for (const channel of this.store.listChannelsPublic()) {
      if (channel.platform !== "feishu") continue;
      const cfg = normalizeFeishuChannelConfig(channel.config);
      if (cfg.allowedChatNames && Object.keys(cfg.allowedChatNames).length > 0) {
        this.store.seedChatNames(channel.id, cfg.allowedChatNames);
      }
      if (!cfg.appId || !channel.hasSecret) continue;
      try {
        this.registerFeishuAdapterFromStore(channel.id, cfg);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.store.updateChannelRuntimeStatus(channel.id, "error", { error: message });
        this.deps.reportError?.(error);
        continue;
      }

      if (activation.enabled && activation.enabledPlatforms.includes("feishu") && channel.enabled) {
        void this.startInitialFeishuChannel(channel.id, cfg);
      }
    }

    await this.refreshDispatchAccountOptions({ force: true });
    if (activation.enabled) {
      this.outboxWorker.start();
    }
    this.startWorkFollowUpScanner();
    this.recoverPendingInbound();
    this.notifyChanged();
  }

  private async startInitialFeishuChannel(channelId: string, cfg: FeishuChannelConfig): Promise<void> {
    if (this.closed) return;
    try {
      this.assertChannelCanEnable(cfg);
      await this.registry.startChannel(channelId);
      if (this.closed) return;
      void this.warmChatNamesForChannel(channelId);
      this.notifyChanged();
    } catch (error) {
      if (this.closed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.store.updateChannelRuntimeStatus(channelId, "error", { error: message });
      this.deps.reportError?.(error);
      this.notifyChanged();
    }
  }

  getActivation(): OperatorActivationState {
    return this.store.getActivationState();
  }

  async setActivation(input: OperatorSetActivationInput): Promise<OperatorActivationState> {
    const current = this.store.getActivationState();
    if (input.enabled) {
      const requested = input.enabledPlatforms && input.enabledPlatforms.length > 0
        ? input.enabledPlatforms
        : current.enabledPlatforms.length > 0
          ? current.enabledPlatforms
          : (["feishu"] as const);
      const platforms = [...new Set(requested.filter((p) => p === "feishu"))];
      if (platforms.length === 0) {
        throw new Error("请至少选择一个已支持的平台（目前支持：飞书）再开通接线员。");
      }
      const saved = this.store.setActivationState({
        enabled: true,
        enabledPlatforms: platforms,
        activatedAt: current.activatedAt ?? nowIso(),
      });
      this.outboxWorker.start();

      for (const channel of this.store.listChannelsPublic()) {
        if (channel.platform !== "feishu" || !channel.enabled) continue;
        const cfg = normalizeFeishuChannelConfig(channel.config);
        if (!cfg.appId || !channel.hasSecret) continue;
        try {
          if (!this.registry.get(channel.id)) {
            this.registerFeishuAdapterFromStore(channel.id, cfg);
          }
          this.assertChannelCanEnable(cfg);
          await this.registry.startChannel(channel.id);
          void this.warmChatNamesForChannel(channel.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.store.updateChannelRuntimeStatus(channel.id, "error", { error: message });
          this.deps.reportError?.(error);
        }
      }
      this.notifyChanged();
      return saved;
    }

    // Deactivating Operator: cleanly stop all Feishu channels while preserving saved config/data
    for (const channel of this.store.listChannelsPublic()) {
      if (channel.platform !== "feishu") continue;
      await this.registry.stopChannel(channel.id);
      this.store.updateChannelRuntimeStatus(channel.id, "disconnected", { error: null });
    }
    const saved = this.store.setActivationState({
      enabled: false,
      enabledPlatforms: current.enabledPlatforms,
      ...(current.activatedAt ? { activatedAt: current.activatedAt } : {}),
    });
    this.notifyChanged();
    return saved;
  }

  private cachedDispatchAccountsLoadedAt = 0;
  private dispatchAccountRefreshInFlight: Promise<OperatorDispatchAccountOption[]> | undefined;

  async refreshDispatchAccountOptions(options?: { force?: boolean }): Promise<OperatorDispatchAccountOption[]> {
    if (!this.deps.listDispatchAccountOptions) return this.cachedDispatchAccounts;
    const now = Date.now();
    const isFresh = this.cachedDispatchAccountsLoadedAt > 0 && now - this.cachedDispatchAccountsLoadedAt < 5_000;
    if (!options?.force && isFresh) {
      return this.cachedDispatchAccounts;
    }
    if (!options?.force && this.cachedDispatchAccountsLoadedAt > 0) {
      // Return cached options immediately so UI snapshots stay <5ms, and refresh in background.
      if (!this.dispatchAccountRefreshInFlight) {
        const loader = this.deps.listDispatchAccountOptions;
        this.dispatchAccountRefreshInFlight = Promise.resolve(loader())
          .then((next) => {
            const changed = JSON.stringify(next) !== JSON.stringify(this.cachedDispatchAccounts);
            this.cachedDispatchAccounts = next;
            this.cachedDispatchAccountsLoadedAt = Date.now();
            if (changed && !this.closed) this.notifyChanged();
            return next;
          })
          .catch((error: unknown) => {
            this.deps.reportError?.(error);
            return this.cachedDispatchAccounts;
          })
          .finally(() => {
            this.dispatchAccountRefreshInFlight = undefined;
          });
      }
      return this.cachedDispatchAccounts;
    }
    try {
      this.cachedDispatchAccounts = await this.deps.listDispatchAccountOptions();
      this.cachedDispatchAccountsLoadedAt = Date.now();
    } catch (error) {
      this.deps.reportError?.(error);
    }
    return this.cachedDispatchAccounts;
  }

  resolveRecommendedPolicyForProject(projectPath: string): import("../shared/recommended-accounts").RecommendedAccountPolicy | undefined {
    const policy = this.store.getPublishedPolicy().bundle;
    const profile = projectPath ? this.store.getProjectProfile(projectPath) : undefined;
    const defaults = policy.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS;
    try {
      return dispatchRecommendation(defaults, profile);
    } catch {
      return undefined;
    }
  }

  async resolveDispatchDefaultsForProject(projectPath: string, explicit?: Partial<OperatorDispatchCandidate>) {
    const policy = this.store.getPublishedPolicy().bundle;
    const profile = projectPath ? this.store.getProjectProfile(projectPath) : undefined;
    const defaults = policy.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS;
    const probe = this.deps.createDispatchProbe?.();
    const resolveRecommended = this.deps.resolveRecommendedAccount;
    if (!probe) {
      const policyForDispatch = !Object.keys(explicit ?? {}).length && dispatchRecommendation(defaults, profile);
      if (policyForDispatch) {
        if (!resolveRecommended) throw new Error("派发推荐账号服务未就绪");
        const bashReviewMode = profile?.defaultBashReviewMode ?? defaults.bashReviewMode;
        return recommendedToDispatchSelection(await resolveRecommended(policyForDispatch), bashReviewMode);
      }
      if (defaults.additionalCandidates?.length) throw new Error("派发额度服务未就绪");
      return { ...resolveProjectDispatchDefaults(policy, profile), skipped: [] as string[] };
    }
    return selectDispatch(defaults, projectPath, profile, probe, explicit, resolveRecommended);
  }

  async onSystemResume(): Promise<void> {
    if (this.closed) return;
    await this.registry.notifySystemResume();
    this.outboxWorker.triggerSoon(500);
    if (this.deps.runWorkTrackerFollowUp) {
      if (this.workFollowUpWarmupTimer) clearTimeout(this.workFollowUpWarmupTimer);
      this.workFollowUpWarmupTimer = setTimeout(() => {
        this.workFollowUpWarmupTimer = null;
        void this.runDueWorkFollowUpSweep("scheduled_scan").catch((error) => this.deps.reportError?.(error));
      }, 3_000);
      this.workFollowUpWarmupTimer.unref?.();
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.workFollowUpScanTimer) {
      clearInterval(this.workFollowUpScanTimer);
      this.workFollowUpScanTimer = null;
    }
    if (this.workFollowUpWarmupTimer) {
      clearTimeout(this.workFollowUpWarmupTimer);
      this.workFollowUpWarmupTimer = null;
    }
    if (this.backlogFlushTimer) {
      clearTimeout(this.backlogFlushTimer);
      this.backlogFlushTimer = null;
    }
    for (const pending of this.progressCardPendingPatch.values()) {
      clearTimeout(pending.timer);
    }
    this.progressCardPendingPatch.clear();
    this.unsubscribeSessionMessageBus?.();
    this.unsubscribeSessionMessageBus = null;
    this.outboxWorker.stop();
    this.coordinator.close();
    this.activeOwnerRuns.clear();
    this.colleagueStop.abort();
    await Promise.allSettled(this.colleagueQueues.values());
    for (const channel of this.ipcChannels) {
      this.deps.ipcMain?.removeHandler(channel);
    }
    this.ipcChannels.length = 0;
    await this.registry.stopAll();
    this.store.close();
  }

  getSnapshot(): OperatorSnapshot {
    const channels = this.listChannelsWithLiveStatus();
    const chatNames = this.buildKnownChatNamesMap(channels);
    const rawEvents = this.store.listRecentInboundEvents(60);
    const rawBatches = this.store.listMessageBatches(60);
    const recentEvents = rawEvents.map((ev) => this.attachEventChatName(ev, chatNames));
    const recentBatches = rawBatches.map((batch) => this.attachBatchChatName(batch, chatNames));

    const missingGroupChats: Array<{ channelId: string; chatId: string }> = [];
    const seenMissing = new Set<string>();
    for (const ev of recentEvents) {
      if (ev.chatType !== "group" || ev.chatName) continue;
      const key = `${ev.channelId}:${ev.chatId}`;
      if (seenMissing.has(key)) continue;
      seenMissing.add(key);
      missingGroupChats.push({ channelId: ev.channelId, chatId: ev.chatId });
    }
    if (missingGroupChats.length > 0) {
      void this.backfillMissingGroupChatNames(missingGroupChats);
    }

    const policy = this.getPolicyState();
    return {
      activation: this.store.getActivationState(),
      channels,
      chatNames,
      policy,
      externalChatModel: this.describeExternalChatModel(policy.published.bundle),
      recentEvents,
      recentBatches,
      recentTriageRuns: this.store.listRecentTriageRuns(30, { includeDryRuns: true }),
      requestCards: this.store.desktopRequestCards(50),
      pendingDraftJobs: this.store.listDispatchJobsByStatus(["awaiting_reply_review"]),
      memories: this.store.listMemories(),
      mem0: this.store.mem0.settings(),
      embeddingModelOptions: this.deps.listEmbeddingModels?.() ?? [],
      memoryProposals: this.store.listMemoryProposals({ limit: 80 }),
      knowledgeDocs: this.store.listKnowledgeDocs(100),
      knowledgeIndex: this.knowledge.status(),
      pendingDocWriteRequests: this.store.listDocWriteRequests("pending_owner", 30),
      workItems: this.store.listWorkItems({ limit: 200 }),
      ...(this.assistantKind === "work" ? { workRules: this.store.workRules() } : {}),
      members: this.store.listPrincipals(),
      projects: this.listEnabledProjects(),
      triageModelOptions: this.deps.listTriageModelOptions?.() ?? [],
      dispatchModelOptions: this.deps.listDispatchModelOptions?.() ?? [],
      dispatchAccountOptions: this.cachedDispatchAccounts,
      activePipelineReady: this.activePipelineReady,
      secretStorageAvailable: this.deps.secretCodec.isAvailable(),
    };
  }

  getPolicyState(): OperatorPolicyState {
    const published = this.store.getPublishedPolicy();
    const draft = this.store.getDraftPolicy();
    const revisions = this.store.listPolicyRevisions(30);
    return {
      published,
      ...(draft ? { draft } : {}),
      revisions,
    };
  }

  async saveFeishuChannel(input: OperatorSaveFeishuChannelInput): Promise<IMChannelPublicRecord> {
    const channelId = input.channelId?.trim() || this.defaultFeishuChannelId;
    const existing = this.store.getChannelPublic(channelId);
    const prevConfig = normalizeFeishuChannelConfig(existing?.config);
    const nextConfig = normalizeFeishuChannelConfig({
      ...prevConfig,
      ...input.config,
      // Personal assistant Feishu channels are strictly locked to Owner DMs only (never open to external groups or strangers).
      ...(this.assistantKind === "personal"
        ? {
            directMessageMode: "owner_only",
            groupScopeMode: "allowlist",
            allowedChatIds: [],
          }
        : {}),
    });
    const appSecret = typeof input.appSecret === "string" ? input.appSecret.trim() : "";

    if (nextConfig.appId) {
      this.deps.assertFeishuAppIdAvailable?.(nextConfig.appId, this.assistantId);
    }

    if (appSecret && !this.deps.secretCodec.isAvailable()) {
      throw new Error("当前系统安全加密存储不可用，无法保存飞书 App Secret（拒绝明文落盘）。");
    }

    // If channel is currently enabled and user switches to active mode, enforce Gate 1 mandatory check immediately.
    if (existing?.enabled && nextConfig.processingMode === "active") {
      this.assertChannelCanEnable(nextConfig);
    }

    const saved = this.store.saveChannel({
      id: channelId,
      platform: "feishu",
      displayName:
        input.displayName?.trim() ||
        existing?.displayName ||
        (this.assistantKind === "personal" ? "个人飞书机器人" : "飞书企业应用"),
      enabled: existing?.enabled ?? false,
      config: nextConfig as unknown as Record<string, unknown>,
      ...(appSecret ? { secrets: { appSecret } } : {}),
      capabilities: FEISHU_CAPABILITIES,
    });
    if (nextConfig.allowedChatNames && Object.keys(nextConfig.allowedChatNames).length > 0) {
      this.store.seedChatNames(channelId, nextConfig.allowedChatNames);
    }

    const credentialsChanged =
      prevConfig.appId !== nextConfig.appId ||
      prevConfig.domain !== nextConfig.domain ||
      Boolean(appSecret);

    if (nextConfig.appId && saved.hasSecret) {
      if (credentialsChanged || !this.registry.get(channelId)) {
        const wasEnabled = saved.enabled;
        if (this.registry.get(channelId)) {
          await this.registry.stopChannel(channelId);
          this.registry.unregister(channelId);
        }
        this.registerFeishuAdapterFromStore(channelId, nextConfig);
        if (wasEnabled) {
          await this.registry.startChannel(channelId);

        }
      }
      void this.warmChatNamesForChannel(channelId);
    }

    this.notifyChanged();
    return this.store.getChannelPublic(channelId) ?? saved;
  }

  async testFeishuChannel(input: OperatorTestChannelInput = {}): Promise<OperatorTestChannelResult> {
    try {
      const { adapter } = this.createEphemeralOrRegisteredFeishuAdapter(input);
      if (!adapter.testConnection) {
        return { ok: false, error: "当前通道适配器不支持连接探测。" };
      }
      const res = await adapter.testConnection();
      return {
        ok: true,
        ...(res.botName ? { botName: res.botName } : {}),
        ...(res.botOpenId ? { botOpenId: res.botOpenId } : {}),
        detail: res.detail,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async listFeishuChats(input: OperatorListChatsInput = {}): Promise<ChannelChatSummary[]> {
    const { adapter, channelId } = this.createEphemeralOrRegisteredFeishuAdapter(input);
    if (!adapter.listChats) {
      throw new Error("当前通道适配器不支持拉取群聊列表。");
    }
    const chats = await adapter.listChats();
    if (!this.closed && this.registry.get(channelId) === adapter && this.cacheChatSummaries(channelId, chats)) {
      this.notifyChanged();
    }
    return chats;
  }

  private buildKnownChatNamesMap(channels?: IMChannelPublicRecord[]): Record<string, string> {
    const result: Record<string, string> = {};
    const channelList = channels ?? this.store.listChannelsPublic();
    for (const channel of channelList) {
      if (channel.platform !== "feishu") continue;
      const cfg = normalizeFeishuChannelConfig(channel.config);
      for (const [chatId, name] of Object.entries(cfg.allowedChatNames ?? {})) {
        const trimmed = name.trim();
        if (chatId && trimmed) {
          result[`${channel.id}:${chatId}`] = trimmed;
        }
      }
    }
    for (const [key, name] of Object.entries(this.store.listChatNames())) {
      if (name.trim()) {
        result[key] = name.trim();
      }
    }
    for (const [key, entry] of this.chatNameCache.entries()) {
      const trimmed = entry.name.trim();
      if (trimmed) {
        result[key] = trimmed;
      }
    }
    return result;
  }

  private attachEventChatName(
    ev: InboundEventRecord,
    chatNames: Record<string, string>,
  ): InboundEventRecord {
    if (ev.chatType !== "group") return ev;
    const resolved = chatNames[`${ev.channelId}:${ev.chatId}`];
    return resolved ? { ...ev, chatName: resolved } : ev;
  }

  private attachBatchChatName(
    batch: MessageBatchRecord,
    chatNames: Record<string, string>,
  ): MessageBatchRecord {
    if (batch.chatType !== "group") return batch;
    const resolved = chatNames[`${batch.channelId}:${batch.chatId}`];
    return resolved ? { ...batch, chatName: resolved } : batch;
  }

  private cacheChatSummaries(channelId: string, chats: ChannelChatSummary[]): boolean {
    const now = Date.now();
    this.chatNameChannelFetchedAt.set(channelId, now);
    let memChanged = false;
    for (const chat of chats) {
      const name = chat.name?.trim();
      if (chat.chatId && name) {
        const key = `${channelId}:${chat.chatId}`;
        if (this.chatNameCache.get(key)?.name !== name) {
          memChanged = true;
        }
        this.chatNameCache.set(key, { name, fetchedAt: now });
      }
    }
    if (this.closed) return false;
    const storeChanged = this.store.upsertChatSummaries(channelId, chats);
    return memChanged || storeChanged;
  }

  private async refreshChannelChatNames(channelId: string): Promise<void> {
    if (this.closed) return;
    const existing = this.inFlightChannelChatList.get(channelId);
    if (existing) return existing;

    const adapter = this.registry.get(channelId);
    if (!adapter?.listChats) return;

    const task = (async () => {
      const now = Date.now();
      try {
        const chats = await adapter.listChats!();
        if (this.closed || this.registry.get(channelId) !== adapter) return;
        const changed = this.cacheChatSummaries(channelId, chats);
        if (changed) {
          this.notifyChanged();
        }
      } catch {
        if (this.registry.get(channelId) === adapter) this.chatNameChannelFetchedAt.set(channelId, now);
      } finally {
        this.inFlightChannelChatList.delete(channelId);
      }
    })();

    this.inFlightChannelChatList.set(channelId, task);
    return task;
  }

  private async warmChatNamesForChannel(channelId: string): Promise<void> {
    if (this.closed) return;
    const lastChannelFetch = this.chatNameChannelFetchedAt.get(channelId) ?? 0;
    if (Date.now() - lastChannelFetch < 60_000) return;
    await this.refreshChannelChatNames(channelId);
  }

  private async fetchSingleChatName(channelId: string, chatId: string): Promise<string | undefined> {
    if (this.closed) return undefined;
    const cacheKey = `${channelId}:${chatId}`;
    const existing = this.inFlightSingleChatLookup.get(cacheKey);
    if (existing) return existing;

    const adapter = this.registry.get(channelId);
    if (!adapter?.getChat) return undefined;

    const now = Date.now();
    const lastSingleFetch = this.chatNameSingleFetchedAt.get(cacheKey) ?? 0;
    if (now - lastSingleFetch < 60_000) return undefined;

    const task = (async () => {
      this.chatNameSingleFetchedAt.set(cacheKey, Date.now());
      try {
        const summary = await adapter.getChat!(chatId);
        if (this.closed || this.registry.get(channelId) !== adapter) return undefined;
        const name = summary?.name?.trim();
        if (!name || !summary) return undefined;
        const prev = this.chatNameCache.get(cacheKey)?.name;
        this.chatNameCache.set(cacheKey, { name, fetchedAt: Date.now() });
        const storeChanged = this.store.upsertChatSummaries(channelId, [summary]);
        if (prev !== name || storeChanged) {
          this.notifyChanged();
        }
        return name;
      } catch {
        return undefined;
      } finally {
        this.inFlightSingleChatLookup.delete(cacheKey);
      }
    })();

    this.inFlightSingleChatLookup.set(cacheKey, task);
    return task;
  }

  private async backfillMissingGroupChatNames(
    pairs: ReadonlyArray<{ channelId: string; chatId: string }>,
  ): Promise<void> {
    if (this.closed || pairs.length === 0) return;
    const channelIds = [...new Set(pairs.map((p) => p.channelId))];
    for (const channelId of channelIds) {
      await this.warmChatNamesForChannel(channelId);
    }
    if (this.closed) return;
    for (const { channelId, chatId } of pairs) {
      if (this.closed) return;
      const cacheKey = `${channelId}:${chatId}`;
      if (this.chatNameCache.has(cacheKey) || this.store.getChatName(channelId, chatId)) {
        continue;
      }
      await this.fetchSingleChatName(channelId, chatId);
    }
  }

  /**
   * Resolves a human-readable group chat name from cache, `adapter.listChats()` refresh
   * (10-minute TTL / 60s cooldown), single-chat `adapter.getChat(chatId)` lookup, or
   * persisted `im_chat_directory` history. Returns undefined honestly if unknown.
   */
  async downloadInboundImage(
    channelId: string,
    messageId: string,
    fileKey: string,
  ): Promise<{ bytes: Buffer; mimeType?: string }> {
    return this.registry.downloadInboundImage(channelId, messageId, fileKey);
  }

  async downloadInboundFile(
    channelId: string,
    messageId: string,
    fileKey: string,
    options: InboundFileDownloadOptions,
  ): Promise<DownloadedInboundFile> {
    return this.registry.downloadInboundFile(channelId, messageId, fileKey, options);
  }

  async resolveChatName(channelId: string, chatId: string): Promise<string | undefined> {
    const trimmedChatId = chatId.trim();
    if (!trimmedChatId) return undefined;
    const ttlMs = 10 * 60_000;
    const now = Date.now();
    const cacheKey = `${channelId}:${trimmedChatId}`;
    const cached = this.chatNameCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < ttlMs) {
      return cached.name;
    }

    const lastChannelFetch = this.chatNameChannelFetchedAt.get(channelId) ?? 0;
    if (now - lastChannelFetch >= 60_000 && this.registry.get(channelId)?.listChats) {
      await this.refreshChannelChatNames(channelId);
      const afterList = this.chatNameCache.get(cacheKey)?.name;
      if (afterList) return afterList;
    }

    const single = await this.fetchSingleChatName(channelId, trimmedChatId);
    if (single) return single;

    if (cached?.name) return cached.name;
    if (this.closed) return undefined;
    return this.store.getChatName(channelId, trimmedChatId);
  }

  /**
   * Builds a chronological transcript of recent inbound + outbound messages in the exact
   * (channelId, chatId) conversation, excluding the current in-flight message(s).
   * Used to ground Agent replies in the live IM conversation (including deterministic shortcuts
   * such as failed Feishu doc ingests) instead of drifting into unrelated desktop/project history.
   */
  buildRecentChatContext(options: {
    channelId: string;
    chatId: string;
    groupMention?: boolean;
    quotedMessageId?: string;
    before?: string;
    topicId?: string;
    excludeEventIds?: readonly string[];
    excludePlatformMessageId?: string;
    limit?: number;
    externalImageQuestion?: { sender: string; before: string; threadId?: string };
    imageFollowUp?: {
      senderPlatformId: string;
      threadId?: string;
      before: string;
      text: string;
    };
  }) {
    const channelId = options.channelId.trim();
    const chatId = options.chatId.trim();
    if (!channelId || !chatId) return { lines: [], images: [], mentionCandidateIds: [] };

    const limit = Math.max(1, Math.min(24, options.limit ?? 12));
    const excludeEventIdSet = new Set(options.excludeEventIds ?? []);
    const excludePlatformMsgId = options.excludePlatformMessageId?.trim();

    const principalNameById = new Map<string, string>();
    for (const principal of this.store.listPrincipals()) {
      principalNameById.set(principal.id, principal.displayName || principal.id);
    }

    type Entry = {
      ts: number;
      subOrder: number;
      seq: number;
      tsLabel: string;
      line: string;
      inbound?: InboundEventRecord;
    };
    const entries: Entry[] = [];
    const inboundIndexByMsgId = new Map<string, number>();
    let inboundCount = 0;

    const formatClock = (iso: string): { ts: number; label: string } => {
      const parsed = Date.parse(iso);
      if (Number.isNaN(parsed)) return { ts: 0, label: iso.slice(11, 19) || iso };
      const d = new Date(parsed);
      const pad = (n: number) => String(n).padStart(2, "0");
      return {
        ts: parsed,
        label: `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
      };
    };

    const inbound = this.store.listRecentInboundEventsForChat(channelId, chatId, options.topicId ? 100 : limit + 4).reverse();
    for (const ev of inbound) {
      const missed = options.groupMention && ev.chatType === "group" &&
        (ev.ingestStatus === "ignored_no_mention"||ev.ingestStatus==="received") && ev.rawMeta.senderType !== "app" && ev.rawMeta.senderType!=="unknown";
      if (ev.ingestStatus !== "accepted" && !missed) continue;
      if(this.store.inbox.getBySourceRef(ev.id)?.recalledAt!==undefined)continue;
      if (options.before && ev.receivedAt > options.before) continue;
      if (options.topicId && ev.threadKey !== options.topicId && ev.platformMessageId !== options.topicId) continue;
      if (excludeEventIdSet.has(ev.id)) continue;
      if (excludePlatformMsgId && ev.platformMessageId === excludePlatformMsgId) continue;
      const textPart = ev.textContent.trim();
      const imageCount = ev.attachments.filter((att) => att.kind === "image").length;
      const otherLabels = ev.attachments
        .filter((att) => att.kind !== "image")
        .map((att) =>
          att.kind === "unsupported" && att.unsupportedReason
            ? `[${att.unsupportedReason}]`
            : att.kind === "audio"
              ? att.fileName ? `[语音: ${att.fileName}]` : "[语音]"
              : att.kind === "video"
                ? att.fileName ? `[视频: ${att.fileName}]` : "[视频]"
                : att.fileName
                  ? `[文件: ${att.fileName}]`
                  : "[文件]",
        );
      const attPart = [
        ...(imageCount > 0 ? [imageCount > 1 ? `[图片×${imageCount}]` : "[图片]"] : []),
        ...otherLabels,
      ].join(" ");
      const body = [textPart, attPart].filter(Boolean).join(" ").trim();
      if (!body) continue;
      const { ts, label } = formatClock(ev.receivedAt);
      const sender =
        (ev.principalId ? principalNameById.get(ev.principalId) : undefined) ||
        ev.senderPlatformId ||
        "用户";
      const replyTag = ev.replyToMessageId && ev.replyToMessageId !== ev.platformMessageId ? `，引用 msg=${ev.replyToMessageId}` : "";
      // The Agent, not a head-only preview, needs the actual recent message.
      // Bound truly pathological inputs transparently while retaining the tail.
      const clippedBody=boundJevAttentionText(body,8192);
      const inboundIndex = inboundCount++;
      if (ev.platformMessageId) {
        inboundIndexByMsgId.set(ev.platformMessageId, inboundIndex);
      }
      entries.push({
        ts,
        subOrder: inboundIndex * 2,
        seq: entries.length,
        tsLabel: label,
        inbound: ev,
        line: `- [${label}] ${sender}（用户，msg=${ev.platformMessageId}${replyTag}）：${clippedBody}`,
      });
    }

    const outbound = this.store.listRecentOutboundMessages({
      channelId,
      chatId,
      limit: limit + 4,
    });
    for (const out of outbound) {
      if (out.recalledAt || (options.before && out.createdAt > options.before)) continue;
      if (options.topicId && !entries.some(entry => entry.inbound?.platformMessageId === out.replyToMessageId)) continue;
      const full=this.store.workGroupSentText(out);
      const body=(full??out.contentPreview).trim()+
        (!full&&out.msgType==="text"&&out.contentPreview.length===1200?" [旧消息仅保留预览]":"");
      if (!body) continue;
      const { ts, label } = formatClock(out.createdAt);
      const replyTag = out.replyToMessageId ? `，回复 msg=${out.replyToMessageId}` : "";
      const replyIdx = out.replyToMessageId ? inboundIndexByMsgId.get(out.replyToMessageId) : undefined;
      const subOrder =
        replyIdx !== undefined
          ? replyIdx * 2 + 1
          : out.replyToMessageId
            ? -1
            : Number.MAX_SAFE_INTEGER;
      entries.push({
        ts,
        subOrder,
        seq: entries.length,
        tsLabel: label,
        line: `- [${label}] 本助理（${out.msgType === "card" ? "卡片" : out.msgType === "image" ? "图片" : out.msgType === "file" ? "文件" : "消息"}，msg=${out.platformMessageId}${replyTag}）：${boundJevAttentionText(body,8192)}`,
      });
    }

    entries.sort((a, b) => a.ts - b.ts || a.subOrder - b.subOrder || a.seq - b.seq);
    const recent = entries.slice(-limit);
    // Prefer the latest complete exchanges, not an arbitrary head of each
    // reply. The overall bounded context and actual sender/thread remain.
    while(recent.length>2&&recent.reduce((n,e)=>n+e.line.length+1,0)>JEV_ATTENTION_MAX_CHARS)recent.shift();
    const lines = recent.map((item) => item.line);
    const visibleIds = recent.flatMap(({ inbound }) => {
      if (!inbound || (!options.topicId && inbound.rawMeta.threadId)) return [];
      return [inbound.platformMessageId];
    });
    if (options.quotedMessageId) visibleIds.push(options.quotedMessageId);
    const mentionCandidateIds = options.groupMention
      ? this.store.mentionCandidates(channelId, chatId, visibleIds)
          .map(item => item.messageId)
      : [];
    const question = options.externalImageQuestion;
    if (question) {
      const previous = recent.at(-1)?.inbound;
      const age = previous && Date.parse(question.before) - Date.parse(previous.receivedAt);
      if (previous && age !== undefined && age >= 0 && age <= 60_000 &&
          previous.senderPlatformId === question.sender && previous.rawMeta.threadId === question.threadId &&
          !previous.textContent.trim() && previous.attachments.some(att => att.kind === "image")) {
        // Do not carry an unrelated old conversation across a fresh screenshot.
        return { lines, images: [], mentionCandidateIds, imageSourceId: previous.platformMessageId };
      }
    }
    const followUp = options.imageFollowUp;
    if (!followUp) return { lines, images: [], mentionCandidateIds };

    // Ordinary group messages each have their own threadKey. Only actual
    // Feishu topics share a threadId. Never reuse another sender's attachments.
    for (const { inbound: ev } of recent.reverse()) {
      if (!ev || ev.receivedAt > followUp.before || ev.senderPlatformId !== followUp.senderPlatformId) continue;
      if (ev.rawMeta.threadId !== followUp.threadId) continue;
      const images = ev.attachments.filter((att) => att.kind === "image").map((att) => ({
        ...att,
        platformMessageId: att.platformMessageId || ev.platformMessageId,
      }));
      if (images.length) return { lines, images, mentionCandidateIds };
    }
    return { lines, images: [], mentionCandidateIds };
  }

  async toggleChannel(input: OperatorToggleChannelInput): Promise<IMChannelPublicRecord> {
    const channel = this.store.getChannelPublic(input.channelId);
    if (!channel) {
      throw new Error(`未找到通道配置：${input.channelId}`);
    }

    if (channel.platform === "feishu") {
      const cfg = normalizeFeishuChannelConfig(channel.config);
      if (input.enabled) {
        if (!cfg.appId || !channel.hasSecret) {
          throw new Error("请先填写并保存飞书 App ID 与 App Secret。");
        }
        this.assertChannelCanEnable(cfg);
        if (!this.registry.get(channel.id)) {
          this.registerFeishuAdapterFromStore(channel.id, cfg);
        }
        await this.registry.startChannel(channel.id);
        void this.warmChatNamesForChannel(channel.id);
      } else {
        await this.registry.stopChannel(channel.id);
        this.store.updateChannelRuntimeStatus(channel.id, "disconnected", { error: null });
      }
    } else if (input.enabled) {
      await this.registry.startChannel(channel.id);
    } else {
      await this.registry.stopChannel(channel.id);
    }

    const updated = this.store.saveChannel({
      id: channel.id,
      platform: channel.platform,
      displayName: channel.displayName,
      enabled: input.enabled,
      config: channel.config,
      capabilities: channel.capabilities,
    });
    this.notifyChanged();
    return this.store.getChannelPublic(channel.id) ?? updated;
  }

  async syncMembers(channelId = this.defaultFeishuChannelId): Promise<OperatorMemberSyncResponse> {
    const channel = this.store.getChannelPublic(channelId);
    if (!channel) {
      throw new Error(`未找到通道配置：${channelId}，请先保存飞书应用凭据。`);
    }
    if (channel.platform === "feishu" && !this.registry.get(channelId)) {
      const cfg = normalizeFeishuChannelConfig(channel.config);
      if (!cfg.appId || !channel.hasSecret) {
        throw new Error("请先填写并保存飞书 App ID 与 App Secret 后再同步成员。");
      }
      this.registerFeishuAdapterFromStore(channelId, cfg);
    }

    const result = await this.registry.syncMembers(channelId);
    this.store.upsertSyncedMembers(channelId, channel.platform, result.members);
    void this.warmChatNamesForChannel(channelId);
    this.notifyChanged();
    return {
      channelId,
      syncedCount: result.members.length,
      warnings: result.warnings,
      members: this.store.listPrincipals(),
    };
  }

  updatePrincipal(input: OperatorUpdatePrincipalInput): PrincipalRecord {
    const updated = this.store.updatePrincipal(input);
    this.notifyChanged();
    return updated;
  }

  bindOwnerIdentity(input: OperatorBindOwnerIdentityInput): PrincipalRecord {
    const channel = this.store.getChannelPublic(input.channelId);
    if (!channel) {
      throw new Error(`未找到通道：${input.channelId}`);
    }
    const existingPrincipal = this.store.findPrincipalByIdentity(
      input.channelId,
      input.platformUserId,
    );
    const existingIdentity = existingPrincipal?.identities.find(
      (item) =>
        item.channelId === input.channelId && item.platformUserId === input.platformUserId,
    );
    const owner = this.store.bindIdentityToOwner(
      input.channelId,
      channel.platform,
      input.platformUserId,
      {
        rawName: existingIdentity?.rawName ?? existingPrincipal?.displayName ?? input.platformUserId,
        ...(existingIdentity?.unionId ? { unionId: existingIdentity.unionId } : {}),
        ...(existingIdentity?.tenantKey ? { tenantKey: existingIdentity.tenantKey } : {}),
        ...(existingIdentity?.avatarUrl ? { avatarUrl: existingIdentity.avatarUrl } : {}),
      },
    );
    this.notifyChanged();
    return owner;
  }

  unbindOwnerIdentity(input: OperatorUnbindOwnerIdentityInput): PrincipalRecord {
    const channelId = input.channelId?.trim();
    const platformUserId = input.platformUserId?.trim();
    if (!channelId || !platformUserId) {
      throw new Error("缺少 channelId 或 platformUserId，无法取消主人绑定。");
    }
    const owner = this.store.unbindIdentityFromOwner(channelId, platformUserId, input.targetRole);
    this.notifyChanged();
    return owner;
  }

  listProjects(): OperatorProjectView[] {
    const desktopList = this.deps.desktopProjects();
    const desktopMap = new Map<string, OperatorDesktopProjectSummary>();
    for (const item of desktopList) {
      if (item.path) desktopMap.set(item.path, item);
    }

    const profiles = this.store.listProjectProfiles();
    const profileMap = new Map(profiles.map((profile) => [profile.projectPath, profile]));

    const threads = this.deps.listThreads?.() ?? [];
    const threadStats = new Map<string, { total: number; running: number }>();
    for (const thread of threads) {
      const current = threadStats.get(thread.workspacePath) ?? { total: 0, running: 0 };
      current.total += 1;
      if (thread.status === "running" || thread.status === "awaiting_plan" || thread.status === "waiting") {
        current.running += 1;
      }
      threadStats.set(thread.workspacePath, current);
    }

    const allPaths = [...new Set([...desktopMap.keys(), ...profileMap.keys()])];
    const result: OperatorProjectView[] = allPaths.map((projectPath) => {
      const desktop = desktopMap.get(projectPath);
      const profile = profileMap.get(projectPath);
      const stats = threadStats.get(projectPath) ?? { total: 0, running: 0 };
      if (profile) {
        return {
          ...profile,
          inDesktopWorkspace: Boolean(desktop),
          threadCount: stats.total,
          runningThreadCount: stats.running,
        };
      }
      return {
        projectPath,
        displayName: desktop?.name?.trim() || path.basename(projectPath) || projectPath,
        aliases: [],
        description: "",
        techStack: "",
        defaultBranch: "",
        boundChatIds: [],
        useWorktreeForIm: true,
        enabledForOperator: false,
        updatedAt: "",
        inDesktopWorkspace: true,
        threadCount: stats.total,
        runningThreadCount: stats.running,
      };
    });

    return result.sort((a, b) => {
      if (a.inDesktopWorkspace !== b.inDesktopWorkspace) {
        return a.inDesktopWorkspace ? -1 : 1;
      }
      return a.displayName.localeCompare(b.displayName, "zh-CN");
    });
  }

  get assistantId(): string {
    return this.deps.assistantId ?? "work_default";
  }

  get assistantKind(): AssistantKind {
    if (this.deps.assistantKind) return this.deps.assistantKind;
    return this.assistantId === PERSONAL_ASSISTANT_ID ? "personal" : "work";
  }

  get defaultFeishuChannelId(): string {
    return this.deps.defaultFeishuChannelId ?? DEFAULT_FEISHU_CHANNEL_ID;
  }

  private get operatorBusConversationId(): string {
    const bound = this.deps.operatorThreadId?.trim();
    return bound || operatorSessionIdForAssistant(this.assistantId);
  }

  private async recordOperatorBusMessage(input: {
    fromThreadId: string;
    toThreadId?: string;
    content: string;
    clientCommandId?: string;
    meta: OperatorSessionMessageMeta;
  }): Promise<void> {
    const bus = this.deps.sessionMessageBus;
    if (!bus) return;
    const trimmed = input.content.trim();
    if (!trimmed) {
      throw new Error(`Operator 总线记录内容不能为空（${input.meta.kind}）。`);
    }
    const maxLen = 64_000;
    let content = trimmed;
    if (content.length > maxLen) {
      const marker = `\n...[truncated from ${content.length} chars]`;
      content = `${content.slice(0, maxLen - marker.length)}${marker}`;
    }
    await bus.sendMessage(input.fromThreadId, {
      toConversationId: input.toThreadId ?? this.operatorBusConversationId,
      content,
      delivery: "log_only",
      ...(input.clientCommandId ? { clientCommandId: input.clientCommandId } : {}),
      meta: input.meta,
    });
  }

  private async resolveOperatorFollowUpDelivery(
    threadId: string,
    explicit?: "steer" | "queue",
  ): Promise<"steer" | "queue"> {
    if (explicit) return explicit;
    const snapshot = this.deps.projectDispatch?.getThreadSnapshot(threadId);
    if (snapshot?.status === "awaiting_plan") {
      return "queue";
    }
    const bus = this.deps.sessionMessageBus;
    if (bus?.listConversations) {
      const listed = await bus.listConversations(this.operatorBusConversationId, {
        query: threadId,
        includeMuted: true,
        limit: 20,
      });
      const entry = listed.find((item) => item.conversationId === threadId);
      if (entry?.busyState === "awaiting_user") {
        return "queue";
      }
    }
    return "steer";
  }

  private async sendFollowUpViaBus(input: {
    threadId: string;
    text: string;
    clientCommandId?: string;
    delivery?: "steer" | "queue";
    jobId?: string;
    channelId: string;
    extraMeta?: Record<string, unknown>;
  }): Promise<{ messageId?: string }> {
    const bus = this.deps.sessionMessageBus;
    if (!bus) {
      throw new Error("SessionMessageBus 未配置。");
    }
    const delivery = await this.resolveOperatorFollowUpDelivery(input.threadId, input.delivery);
    const result = await bus.sendMessage(this.operatorBusConversationId, {
      toConversationId: input.threadId,
      content: input.text,
      delivery,
      ...(input.clientCommandId ? { clientCommandId: input.clientCommandId } : {}),
      meta: {
        kind: "operator.dispatch_followup",
        ...(input.jobId ? { jobId: input.jobId } : {}),
        channelId: input.channelId,
        assistantId: this.assistantId,
        ...(input.extraMeta ?? {}),
      },
    });
    if (
      result.status !== "steered" &&
      result.status !== "started_turn" &&
      result.status !== "queued"
    ) {
      throw new Error(
        result.statusReason ||
          result.error ||
          `通过消息总线向工作会话投递指令失败（状态：${result.status}）。`,
      );
    }
    return {
      ...(result.v2MessageId ? { messageId: result.v2MessageId } : {}),
    };
  }

  private getProjectScopeMode(): AssistantProjectScopeMode {
    const mode = this.deps.projectScopeMode;
    if (typeof mode === "function") return mode();
    if (mode === "all" || mode === "allowlist") return mode;
    return this.assistantKind === "personal" ? "all" : "allowlist";
  }

  private listEnabledProjects(): OperatorProjectView[] {
    if (this.getProjectScopeMode() === "all") {
      return this.listProjects();
    }
    return this.listProjects().filter((project) => project.enabledForOperator);
  }

  getFeishuAppId(): string | undefined {
    for (const channel of this.store.listChannelsPublic()) {
      if (channel.platform !== "feishu") continue;
      const cfg = normalizeFeishuChannelConfig(channel.config);
      if (cfg.appId) return cfg.appId;
    }
    return undefined;
  }

  recallDynamicKnowledgeForOwner(query: string) {
    return this.knowledge.recallForTriage(OWNER_PRINCIPAL_ID, query);
  }

  private async knowledgeToolRead(
    caller: KnowledgeCaller,
    name: string,
    args: Record<string, unknown>,
    project?: string,
  ) {
    const str = (key: string) => (typeof args[key] === "string" ? args[key].trim() : "");
    const num = (key: string, def: number) =>
      typeof args[key] === "number" && Number.isFinite(args[key]) ? Math.max(0, Math.floor(args[key])) : def;
    const docId = str("docId");
    if (name === "mori_knowledge_read" || name === "doc_read") {
      const { content, ...detail } = this.knowledge.read(
        caller,
        {
          ...(docId ? { docId } : {}),
          reference: str("reference"),
          ...(typeof args.offset === "number" ? { offset: num("offset", 0) } : {}),
          ...(typeof args.limit === "number" ? { limit: num("limit", 8000) } : {}),
        },
        project,
      );
      return name === "doc_read" ? { ...detail, content } : { ...detail, markdownContent: content };
    }
    const { docs, ...page } = await this.knowledge.search(
      caller,
      {
        query: str("query"),
        projectPath: str("projectPath"),
        cursor: num("cursor", 0),
        limit: Math.min(30, num("limit", 10)),
        ...(docId ? { docId } : {}),
      },
      project,
    );
    const principalRole = this.knowledge.principal(caller).role;
    return {
      ...page,
      principalRole,
      count: docs.length,
      docs: docs.map((d) => ({
        id: d.id,
        docId: d.id,
        title: d.title,
        purpose: d.purpose,
        summary: d.match?.snippet ?? d.summary,
        ...(d.match ? { heading: d.match.heading, reference: d.match.reference } : {}),
        sourcePlatform: d.sourcePlatform,
        visibilityScope: d.visibilityScope,
        updatedAt: d.updatedAt,
        sourceType: d.sourceType,
        contentCharCount: d.contentCharCount,
        syncedAt: d.syncedAt,
        ...(principalRole === "owner" && d.projectPath ? { projectPath: d.projectPath } : {}),
      })),
    };
  }

  async executeMoriKnowledgeTool(
    caller: KnowledgeCaller,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (name === "mori_knowledge_search" || name === "mori_knowledge_read")
      return this.knowledgeToolRead(caller, name, args);
    this.knowledge.requireOwner(caller);
    const str = (key: string) => (typeof args[key] === "string" ? args[key].trim() : "");
    if (name === "mori_knowledge_save_local") {
      const title = str("title");
      const markdownContent = typeof args.markdownContent === "string" ? args.markdownContent : "";
      const id = str("id");
      const purpose = typeof args.purpose === "string" ? args.purpose : undefined;
      const visibilityScope =
        args.visibilityScope === "owner_only" ||
        args.visibilityScope === "project_shared" ||
        args.visibilityScope === "external_safe"
          ? args.visibilityScope
          : undefined;
      const projectPath = str("projectPath");
      const saved = this.saveLocalKnowledgeDoc({
        ...(args.localOnly === true ? { localOnly: true } : {}),
        ...(id ? { id } : {}),
        title,
        markdownContent,
        ...(purpose !== undefined ? { purpose } : {}),
        ...(visibilityScope ? { visibilityScope } : {}),
        ...(projectPath ? { projectPath } : {}),
      });
      return {
        saved: true,
        id: saved.id,
        title: saved.title,
        visibilityScope: saved.visibilityScope,
      };
    }
    if (name === "mori_knowledge_ingest_url") {
      const url = str("url");
      if (!url) throw new Error("缺少 url 参数。");
      const purpose = typeof args.purpose === "string" ? args.purpose : undefined;
      const visibilityScope =
        args.visibilityScope === "owner_only" ||
        args.visibilityScope === "project_shared" ||
        args.visibilityScope === "external_safe"
          ? args.visibilityScope
          : undefined;
      const projectPath = str("projectPath");
      const result = await this.knowledge.ingestUrl(
        {
          ...(args.localOnly === true ? { localOnly: true } : {}),
          url,
          channelId: this.defaultFeishuChannelId,
          ...(purpose !== undefined ? { purpose } : {}),
          ...(visibilityScope ? { visibilityScope } : {}),
          ...(projectPath ? { projectPath } : {}),
          forceRefresh: args.forceRefresh === true,
        },
        caller,
      );
      return {
        id: result.doc.id,
        title: result.doc.title,
        alreadyExisted: result.alreadyExisted,
        fetchedRemote: result.fetchedRemote,
        unsupportedBlockCount: result.doc.unsupportedBlockCount,
        visibilityScope: result.doc.visibilityScope,
      };
    }
    if (name === "mori_knowledge_refresh") {
      const docId = str("docId");
      if (!docId) throw new Error("缺少 docId 参数。");
      const result = await this.knowledge.refreshDoc(docId, this.defaultFeishuChannelId, caller);
      return {
        id: result.doc.id,
        title: result.doc.title,
        fetchedRemote: result.fetchedRemote,
        unsupportedBlockCount: result.doc.unsupportedBlockCount,
        updatedAt: result.doc.updatedAt,
      };
    }
    throw new Error(`未知的知识库工具：${name}`);
  }

  saveLocalKnowledgeDoc(input: OperatorSaveLocalKnowledgeInput): KnowledgeDocDetail {
    return this.knowledge.saveLocalDoc(input);
  }

  saveProjectProfile(input: OperatorSaveProjectProfileInput): OperatorProjectView {
    const saved = this.store.saveProjectProfile(input);
    this.notifyChanged();
    const match = this.listProjects().find((item) => item.projectPath === saved.projectPath);
    if (!match) {
      throw new Error(`保存项目描述后未找到项目：${input.projectPath}`);
    }
    return match;
  }

  getTraceDetail(batchId: string): OperatorBatchTraceDetail | null {
    const batch = this.store.getMessageBatch(batchId);
    if (!batch) return null;
    const chatNames = this.buildKnownChatNamesMap();
    return {
      batch: this.attachBatchChatName(batch, chatNames),
      events: this.store
        .listInboundEventsByBatch(batchId)
        .map((ev) => this.attachEventChatName(ev, chatNames)),
      triageRuns: this.store.listTriageRunsForBatch(batchId),
      steps: this.store.listTraceSteps(batchId),
    };
  }

  savePolicyDraft(bundle: unknown, changeNote = ""): OperatorPolicyRevisionRecord {
    const previous = this.store.getDraftPolicy()?.bundle ?? this.store.getPublishedPolicy().bundle;
    const draft = this.store.savePolicyDraft(currentPolicyInput(bundle,previous), changeNote);
    this.notifyChanged();
    return draft;
  }

  publishPolicy(options?: {
    bundle?: unknown;
    requireTriageModel?: boolean;
    changeNote?: string;
  }): OperatorPolicyRevisionRecord {
    const previous = this.store.getDraftPolicy()?.bundle ?? this.store.getPublishedPolicy().bundle;
    const published = this.store.publishPolicy(
      options?.bundle === undefined ? undefined : currentPolicyInput(options.bundle,previous),
      options?.changeNote ?? "",
      { requireTriageModel: options?.requireTriageModel ?? false },
    );
    this.notifyChanged();
    return published;
  }

  rollbackPolicy(targetRevision: number): OperatorPolicyRevisionRecord {
    const published = this.store.rollbackPolicy(targetRevision);
    this.notifyChanged();
    return published;
  }

  private groupKnowledgeCaller(caller: MemoryReadCaller): KnowledgeCaller {
    if (typeof caller === "object") return { ...caller, group: true };
    if (caller !== PUBLIC_MEMORY_PREVIEW) this.knowledge.principal(caller);
    return PUBLIC_MEMORY_PREVIEW;
  }

  async assembleTriageState(input: {
    ambientGroup?: boolean;
    memoryCaller?: MemoryReadCaller;
    policyRevision: number;
    platform: "feishu" | "wechat";
    chatType: "direct" | "group";
    chatId: string;
    threadKey: string;
    clarificationOrigin?: {channelId:string;messageId:string};
    principal: PrincipalRecord;
    batchId: string;
    combinedText: string;
    attachmentSummary: string[];
  }): Promise<TriageState> {
    const isOwner = input.principal.role === "owner";
    const allowedSet = new Set(input.principal.allowedProjects);
    // Native Agent sessions retrieve authorized material after the intent check.
    const checkIntentOnly = (input.ambientGroup && isOwner) || Boolean(!isOwner && this.deps.colleagueHome);
    const visibleProjects = checkIntentOnly ? [] : this.listEnabledProjects().filter((proj) => isOwner || allowedSet.has(proj.projectPath));
    const visibleProjectPathSet = new Set(visibleProjects.map((p) => p.projectPath));

    const allThreads = checkIntentOnly ? [] : this.deps.listThreads?.() ?? [];
    const candidateThreads = allThreads
      .filter((t) => visibleProjectPathSet.has(t.workspacePath))
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
      .slice(0, 8)
      .map((t) => {
        let rollingSummary = t.rollingSummary?.trim() || "";
        if (!rollingSummary && this.deps.getThreadRollingSummary) {
          try {
            rollingSummary = this.deps.getThreadRollingSummary(t.id).trim();
          } catch {
            rollingSummary = "";
          }
        }
        if (!rollingSummary) {
          const latestJob = this.store.listDispatchJobsByThread(t.id, false)[0];
          const jobSnippet = (latestJob?.resultSummary || latestJob?.progressText || "").trim();
          if (jobSnippet) {
            rollingSummary = jobSnippet.replace(/\s+/g, " ").slice(0, 180);
          }
        }
        return {
          threadId: t.id,
          projectPath: t.workspacePath,
          title: t.title?.trim() || t.id,
          status: t.status,
          rollingSummary,
          updatedAt: t.updatedAt ?? "",
        };
      });

    const isExternalTenant = input.principal.identities.some((i) => i.isExternalTenant);
    const activeClarificationCard = !isOwner && input.clarificationOrigin
      ? this.findActiveClarificationCard(
          input.principal.id,
          input.chatId,
          input.threadKey,
          input.chatType,
          input.clarificationOrigin,
        )
      : undefined;

    return {
      policyRevision: input.policyRevision,
      channel: {
        platform: input.platform,
        chatType: input.chatType,
        chatId: input.chatId,
        threadKey: input.threadKey,
      },
      sender: {
        principalId: input.principal.id,
        role: input.principal.role,
        displayName: input.principal.displayName || input.principal.id,
        isExternalTenant,
        allowedProjects: visibleProjects.map((p) => p.projectPath),
      },
      message: {
        batchId: input.batchId,
        combinedText: input.combinedText,
        attachmentSummary: input.attachmentSummary,
        ...(activeClarificationCard
          ? { isInClarificationWindow: { requestCardId: activeClarificationCard.id } }
          : {}),
      },
      projects: visibleProjects.map((p) => ({
        projectPath: p.projectPath,
        displayName: p.displayName,
        aliases: p.aliases,
        description: p.description,
        techStack: p.techStack,
        boundToCurrentChat: Boolean(input.chatId && p.boundChatIds.includes(input.chatId)),
      })),
      candidateThreads,
      recalledKnowledge: input.ambientGroup || checkIntentOnly
        ? []
        : await this.knowledge.recallForTriage(
            input.chatType === "group"
              ? this.groupKnowledgeCaller(input.memoryCaller ?? input.principal.id)
              : (input.memoryCaller ?? input.principal.id),
            input.combinedText,
          ),
      recalledMemories: input.ambientGroup || checkIntentOnly
        ? []
        : await this.memory.recallForTriage(input.memoryCaller ?? input.principal.id, input.combinedText),
    };
  }

  listKnowledgeDocs(limit = 100): KnowledgeDocRecord[] {
    return this.knowledge.listDocs(limit);
  }

  readKnowledgeDoc(docId: string): KnowledgeDocDetail {
    return this.knowledge.readDocDetail(docId);
  }

  async ingestKnowledgeUrl(
    input: OperatorIngestKnowledgeUrlInput,
  ): Promise<OperatorKnowledgeIngestResult> {
    return this.knowledge.ingestUrl(input);
  }

  async refreshKnowledgeDoc(
    docId: string,
    channelId?: string,
  ): Promise<OperatorKnowledgeIngestResult> {
    return this.knowledge.refreshDoc(docId, channelId);
  }

  updateKnowledgeDocMeta(input: OperatorUpdateKnowledgeMetaInput): KnowledgeDocDetail {
    return this.knowledge.updateDocMeta(input);
  }

  deleteKnowledgeDoc(docId: string): { deleted: boolean } {
    return this.knowledge.deleteDoc(docId);
  }

  knowledgePage(input: OperatorSearchKnowledgeInput) {
    return this.knowledge.search(input.principalId ?? OWNER_PRINCIPAL_ID, input);
  }

  configureKnowledge(input: KnowledgeConfig) {
    if (input.action === "retry") {
      this.knowledge.migrate();
      this.knowledge.vectors.schedule(this.knowledge.status().enabled || !!this.knowledge.status().error);
    } else {
      this.knowledge.vectors.configure(input.action === "enable", {
        endpoint: input.endpoint ?? "",
        model: input.model ?? "",
        ...(input.candidateModelId ? { candidateModelId: input.candidateModelId } : {}),
        ...(input.dimension !== undefined ? { dimension: input.dimension } : {}),
      });
    }
    this.notifyChanged();
  }

  searchKnowledgeDocs(input: OperatorSearchKnowledgeInput): KnowledgeDocRecord[] {
    return this.knowledge.searchLocal(input);
  }

  async writeKnowledgeFeishu(
    input: OperatorWriteKnowledgeFeishuInput,
  ): Promise<OperatorWriteKnowledgeFeishuResult> {
    return this.knowledge.writeToFeishu(input);
  }

  async resolveDocWriteRequest(
    input: OperatorResolveDocWriteRequestInput,
  ): Promise<{
    request: DocWriteRequestRecord;
    writeResult?: OperatorWriteKnowledgeFeishuResult;
  }> {
    const existing = this.store.getDocWriteRequest(input.requestId);
    if (!existing) {
      throw new Error(`未找到待确认的云文档写回申请：${input.requestId}`);
    }
    if (existing.status !== "pending_owner") {
      return { request: existing };
    }

    const now = nowIso();
    if (input.decision === "reject") {
      const rejected = this.store.saveDocWriteRequest({
        ...existing,
        status: "rejected",
        updatedAt: now,
      });
      if (existing.batchId) {
        this.store.appendTraceStep({
          batchId: existing.batchId,
          stage: "agent_exec",
          status: "skipped",
          summary: `主人已拒绝云文档写回申请 ${existing.id}（《${existing.title}》）。`,
          detail: { requestId: existing.id, mode: existing.mode, docId: existing.docId },
        });
      }
      this.notifyChanged();
      return { request: rejected };
    }

    try {
      const requester = this.knowledge.principal(existing.requestedByPrincipalId);
      if (
        requester.role === "guest" ||
        (requester.role !== "owner" &&
          (!existing.projectPath || !requester.allowedProjects.includes(existing.projectPath)))
      )
        throw new Error("申请人已无写回权限。");
      if (existing.docId) this.knowledge.visibleDoc(requester.id, existing.docId, existing.projectPath);
      const writeResult = await this.knowledge.writeToFeishu({
        mode: existing.mode,
        ...(existing.docId ? { docId: existing.docId } : {}),
        ...(existing.targetUrl ? { targetUrl: existing.targetUrl } : {}),
        ...(existing.folderToken ? { folderToken: existing.folderToken } : {}),
        title: existing.title,
        markdownContent: existing.markdownContent,
        ...(existing.expectedRevisionId !== undefined
          ? { expectedRevisionId: existing.expectedRevisionId }
          : {}),
        ...(existing.purpose ? { purpose: existing.purpose } : {}),
        visibilityScope: existing.visibilityScope,
        projectPath: existing.projectPath ?? null,
        ...(input.channelId ? { channelId: input.channelId } : {}),
      });
      const updated = this.store.saveDocWriteRequest({
        ...existing,
        status: "approved_written",
        resultUrl: writeResult.sourceUrl,
        resultRevisionId: writeResult.revisionId,
        updatedAt: nowIso(),
      });
      if (existing.batchId) {
        this.store.appendTraceStep({
          batchId: existing.batchId,
          stage: "agent_exec",
          status: "ok",
          summary: `主人已确认并写回飞书文档《${writeResult.doc.title}》（rev.${writeResult.revisionId}）`,
          detail: {
            requestId: existing.id,
            docId: writeResult.doc.id,
            sourceUrl: writeResult.sourceUrl,
            revisionId: writeResult.revisionId,
            blocksWritten: writeResult.blocksWritten,
          },
        });
      }
      this.notifyChanged();
      return { request: updated, writeResult };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.store.saveDocWriteRequest({
        ...existing,
        status: "failed",
        errorMessage,
        updatedAt: nowIso(),
      });
      this.notifyChanged();
      throw error;
    }
  }

  private async writeFeishuDocumentViaAdapter(
    request: ExternalDocumentWriteRequest,
    channelId?: string,
  ): Promise<ExternalDocumentWriteResult> {
    if (this.deps.writeFeishuDocument) {
      return this.deps.writeFeishuDocument(request, channelId);
    }
    const { adapter } = this.createEphemeralOrRegisteredFeishuAdapter(
      channelId ? { channelId } : {},
    );
    if (adapter instanceof FeishuIMAdapter) {
      return adapter.writeFeishuDocument(request);
    }
    throw new Error("当前飞书通道适配器不支持云文档写回（writeFeishuDocument）。");
  }

  private async fetchFeishuDocumentViaAdapter(
    url: string,
    channelId?: string,
  ): Promise<FetchedFeishuDocument> {
    if (this.deps.fetchFeishuDocument) {
      return this.deps.fetchFeishuDocument(url, channelId);
    }
    const { adapter } = this.createEphemeralOrRegisteredFeishuAdapter(
      channelId ? { channelId } : {},
    );
    if (adapter instanceof FeishuIMAdapter) {
      return adapter.fetchFeishuDocument(url);
    }
    const maybeCustom = adapter as IMChannelAdapter & {
      fetchFeishuDocument?: (rawUrl: string) => Promise<FetchedFeishuDocument>;
    };
    if (typeof maybeCustom.fetchFeishuDocument === "function") {
      return maybeCustom.fetchFeishuDocument(url);
    }
    throw new Error("当前飞书通道适配器不支持文档拉取接口（fetchFeishuDocument）。");
  }

  /** A pure @ is a wake signal, not an independent business destination.
   * Selection is proven by the caller's completed exact-turn Get tool receipt;
   * this verifies the original inbound identities and durable authorization.
   */
  resolveFeishuWakeBusinessReply(meta:MoriAssistantImMessageMeta,auth:TopicAuthority,messageId:string):
    import("../shared/mori-assistant").MoriFeishuBusinessReply|undefined {
    if(meta.platform!=="feishu"||meta.chatType!=="group"||!meta.mentionedBot||!meta.senderIsOwner||
       !meta.channelId||!meta.chatId||!meta.platformMessageId||!meta.senderPlatformId||
       !meta.mentionCandidateIds?.includes(messageId)||messageId===meta.platformMessageId)return;
    const wake=this.store.findInboundEventByPlatformMessageId(meta.channelId,meta.platformMessageId);
    if(!wake||wake.chatId!==meta.chatId||wake.senderPlatformId!==meta.senderPlatformId||
       wake.principalId!==auth.principalId||wake.rawMeta.senderType!=="user"||!wake.mentionedBot||wake.textContent.trim()||wake.attachments.length||
       wake.rawMeta.parentId||wake.rawMeta.quotedMessageId||wake.rawMeta.inThread||wake.rawMeta.threadId||wake.rawMeta.mentionedOther===true||
       this.store.topics.getScope(auth.scopeId)?.threadKey!=="main")return;
    const original=this.store.findInboundEventByPlatformMessageId(meta.channelId,messageId);
    if(!original)throw new Error("补接的原业务消息已不可核实，不发送结果。");
    if(original.chatType!=="group"||original.chatId!==wake.chatId||original.senderPlatformId!==wake.senderPlatformId||
       original.principalId!==wake.principalId||original.rawMeta.senderType!=="user"||original.rawMeta.inThread||original.rawMeta.threadId||
       original.receivedAt>=wake.receivedAt)return; // distinct user/thread/new request is not equivalent
    const source=this.store.inbox.getBySourceRef(original.id),trigger=this.store.inbox.getBySourceRef(wake.id);
    const valid=(r:typeof source)=>r&&r.scopeId===auth.scopeId&&r.principalId===auth.principalId&&
      r.authorityVersion===auth.authorityVersion&&r.recalledAt===undefined&&!["cancelled","rejected","unknown"].includes(r.state);
    if(!this.verifyTopicAuthority(auth)||!valid(source)||!valid(trigger)||!source||
       this.store.inbox.outboundHeld(auth.scopeId,auth.principalId,messageId))
      throw new Error("补接的原业务消息权限已变化、撤回或暂停发送，不发送结果。");
    return {messageId,sourceRef:original.id,inboxKey:source.key,contentVersion:source.contentVersion,
      ...(requestsNoFeishuReply(original.textContent)?{noReply:true as const}:{})};
  }

  /** An accepted Task has a durable subscription independently of whether the
   * initial group message called for immediate acknowledgement. Verify the
   * actual original inbound receipt; do not infer the reply from ambient text. */
  resolveFeishuTaskResultSource(meta:MoriAssistantImMessageMeta,auth:TopicAuthority,subscriptionId:string):
    {source:import("../shared/mori-assistant").MoriFeishuBusinessReply;noReply:boolean}|undefined {
    if(meta.platform!=="feishu"||!meta.senderIsOwner||!meta.channelId||!meta.chatId||!meta.platformMessageId||
       !meta.senderPlatformId||!this.verifyTopicAuthority(auth))return;
    let sub:ReturnType<OperatorStore["topics"]["getReplySubscription"]>;
    try{sub=this.store.topics.getReplySubscription(subscriptionId,auth);}catch{return;}
    const a=sub.address,scope=this.store.topics.getScope(auth.scopeId);
    if(a.platform!=="feishu"||a.channelId!==meta.channelId||a.chatId!==meta.chatId||a.replyToMessageId!==meta.platformMessageId||
       a.threadKey!==scope?.threadKey||Boolean(a.replyInThread)!==Boolean(meta.inThread))return;
    const original=this.store.findInboundEventByPlatformMessageId(a.channelId,meta.platformMessageId);
    const inThread=Boolean(original?.rawMeta.inThread||original?.rawMeta.threadId);
    if(!original||original.chatId!==a.chatId||original.chatType!==meta.chatType||inThread!==Boolean(meta.inThread)||
       (inThread?original.threadKey:"main")!==a.threadKey||
       original.principalId!==auth.principalId||original.senderPlatformId!==meta.senderPlatformId||original.rawMeta.senderType!=="user")return;
    const inbox=this.store.inbox.getBySourceRef(original.id);
    if(!inbox||inbox.key!==sub.requestRef||inbox.scopeId!==auth.scopeId||inbox.principalId!==auth.principalId||
       inbox.authorityVersion!==auth.authorityVersion||inbox.recalledAt!==undefined||
       !["pending","claimed","accepted","consumed"].includes(inbox.state)||
       [inbox.key,meta.platformMessageId].some(id=>this.store.inbox.outboundHeld(auth.scopeId,auth.principalId,id)))return;
    return {source:{messageId:original.platformMessageId,sourceRef:original.id,inboxKey:inbox.key,contentVersion:inbox.contentVersion},
      noReply:meta.explicitNoFeishuReply===true||requestsNoFeishuReply(original.textContent)};
  }

  /** A selected pure mention can be satisfied by the other turn's exact
   * business reply, but only if it was actually sent after the mention arrived.
   * A prior completed response may instead be the subject of a real follow-up.
   * Pending/unknown transport intents are never counted as sent or reissued. */
  private wakeBusinessCoverage(meta:MoriAssistantImMessageMeta,auth:TopicAuthority,proof:import("../shared/mori-assistant").MoriFeishuBusinessReply){
    const live=this.resolveFeishuWakeBusinessReply(meta,auth,proof.messageId);
    if(!live||live.sourceRef!==proof.sourceRef||live.inboxKey!==proof.inboxKey||live.contentVersion!==proof.contentVersion)
      throw new Error("补接的原业务消息已变化，未发送。");
    const wake=this.store.findInboundEventByPlatformMessageId(meta.channelId!,meta.platformMessageId!)!;
    const original=this.store.inboundEvent(proof.sourceRef)!;
    const rows=this.store.wakeBusinessOutbox(meta.channelId!,meta.chatId!,proof.messageId).filter(row=>{
      const p=row.payload, a=p.address as ChannelAddress|undefined, owner=p.authority as TopicAuthority|undefined;
      return a?.platform==="feishu"&&a.channelId===meta.channelId&&a.chatType==="group"&&a.chatId===meta.chatId&&a.replyToMessageId===proof.messageId&&
        owner?.scopeId===auth.scopeId&&owner.principalId===auth.principalId&&owner.authorityVersion===auth.authorityVersion&&
        (p.originalReplyRef===undefined?proof.contentVersion===1:p.originalReplyRef===proof.inboxKey&&p.originalReplyVersion===proof.contentVersion)&&
        row.createdAt>=original.receivedAt;
    });
    for(const row of rows){
      if(row.status!=="sent"||!row.messageId)continue;
      const out=this.store.outboundByReceipt(meta.channelId!,row.messageId);
      if(!out||out.recalledAt||out.createdAt<wake.receivedAt||out.chatId!==meta.chatId||out.replyToMessageId!==proof.messageId||!this.store.workGroupSentText(out))continue;
      return {state:"sent" as const,sent:true,channelId:meta.channelId!,chatId:meta.chatId!,replyToMessageId:proof.messageId,messageId:row.messageId,alreadyReplied:true};
    }
    for(const row of rows){
      if(row.status!=="sent"||(row.updatedAt>=wake.receivedAt&&!row.messageId))
        return {state:row.status==="pending"||row.status==="sending"?"pending" as const:"unknown" as const,sent:false,replyToMessageId:proof.messageId};
      // A sent record without a matching, visible audit receipt must never be
      // treated as successful coverage, nor recreated on the wake's address.
      if(row.messageId&&row.updatedAt>=wake.receivedAt&&!this.store.outboundByReceipt(meta.channelId!,row.messageId))
        return {state:"unknown" as const,sent:false,replyToMessageId:proof.messageId};
    }
    // When Gate 1 has positively admitted the exact source and the original
    // owner turn is still running, a naked wake is not another task. A merely
    // discretionary/ignored message must still be eligible for real pickup.
    const source=this.store.inbox.get(proof.inboxKey),batch=original.batchId?this.store.getMessageBatch(original.batchId):undefined;
    if(source?.classification==="related"&&batch&&["queued","triaging"].includes(batch.status))
      return {state:"pending" as const,sent:false,replyToMessageId:proof.messageId};
  }

  /**
   * Privileged Owner-only IM Bot Tool execution surface for MoriAssistantService.
   * Allows Mori to actively list chats/members/messages, reply with @mentions,
   * create/update interactive cards, and recall messages sent by the bot.
   */
  async executeMoriImTool(name: string, args: Record<string, unknown>, meta?: MoriAssistantImMessageMeta, capturedAuthority?:TopicAuthority): Promise<unknown> {
    if(meta?.ambientReview&&!capturedAuthority)throw new Error("待判断群消息缺少原授权。");
    if(meta?.businessReplyTarget&&!capturedAuthority)throw new Error("原业务结果缺少原授权，未发送。");
    if(meta?.topicResultReply&&["mori_im_send_message","mori_im_send_card","mori_im_update_card","mori_im_send_file","mori_im_send_image"].includes(name)){
      if(meta.topicResultReplyBlocked)throw new Error(meta.topicResultReplyBlocked==="suppressed"?"原用户明确要求免回复。":"原任务回复权限或位置待核对，未发送。");
      if(meta.topicResultSource){
        const proof=meta.topicResultSource;
        const live=capturedAuthority&&meta.topicResultSubscriptionId&&this.resolveFeishuTaskResultSource(meta,capturedAuthority,meta.topicResultSubscriptionId);
        if(!live||live.noReply||live.source.inboxKey!==proof.inboxKey||live.source.sourceRef!==proof.sourceRef||
           live.source.contentVersion!==proof.contentVersion||args.replyToMessageId!==proof.messageId||
           args.chatId!==meta.chatId||args.channelId!==meta.channelId||args.platformUserId)
          throw new Error("原任务回复位置、授权或消息版本已变化，结果未发送。");
      }
    }
    if(capturedAuthority&&!this.verifyTopicAuthority(capturedAuthority))throw new Error("原请求授权已变化");
    if(meta?.scheduledDelivery&&["mori_im_send_card","mori_im_update_card","mori_im_send_image","mori_im_send_file"].includes(name))
      throw new Error("定时事项请通过一次原址的简明文字回报，不自动复制卡片或附件。");
    if(capturedAuthority && ["mori_im_send_message","mori_im_send_card","mori_im_update_card","mori_im_send_file","mori_im_send_image"].includes(name)){
      if(!meta?.scheduledDelivery&&meta?.platformMessageId&&this.store.inbox.outboundHeld(capturedAuthority.scopeId,capturedAuthority.principalId,meta.platformMessageId))
        throw new Error("原请求人已暂停尚未发送的内容，必须重新确认，不得绕过发送。");
      if(meta?.businessReplyTarget&&name!=="mori_im_update_card"){
        const proof=meta.businessReplyTarget;
        const live=this.resolveFeishuWakeBusinessReply(meta,capturedAuthority,proof.messageId);
        if(!live||live.sourceRef!==proof.sourceRef||live.inboxKey!==proof.inboxKey||live.contentVersion!==proof.contentVersion||
           args.replyToMessageId!==proof.messageId||args.platformUserId)
          throw new Error("原业务回复位置或授权已变化，结果未发送。");
      }
      if(meta?.ambientReview) {
        // Discretionary reception is not authorization to proactively send
        // elsewhere. Even if Main elects to engage, address only this source.
        if(meta.platform!=="feishu"||meta.chatType!=="group"||!meta.platformMessageId||
          (args.channelId||this.defaultFeishuChannelId)!==meta.channelId||
          args.chatId!==meta.chatId||args.replyToMessageId!==meta.platformMessageId||
          args.platformUserId||args.chatType!=="group"||name==="mori_im_update_card")
          throw new Error("待判断的群消息只允许直接回复该条原消息，不得更换群聊、收件人或卡片。");
      }
      const internalPattern=/\b(?:S-[a-f\d]{12}|W-\d{3,}|(?:wi|topic|scope|action|reply|share|subscription|lease|smsg|worker|execution|attempt)_[a-f\d-]{12,})\b/i;
      const textFields=["text","title","markdownBody","fileName"];
      const labels=Array.isArray(args.buttons)?args.buttons.map(b=>b&&typeof b==="object"?(b as Record<string,unknown>).label:undefined):[];
      if([...textFields.map(k=>args[k]),...labels].some(value=>typeof value==="string"&&internalPattern.test(value)))
        throw new Error("请用事项自然名称和真实进度描述，不要发送内部话题、工作事项或执行编号。");
    }
    if (!this.store.getActivationState().enabled) {
      throw new Error("接线员功能尚未开通，请先在 Mori 界面点击「接线员」开通后再使用 IM 机器人工具。");
    }
    const str = (key: string): string => (typeof args[key] === "string" ? args[key].trim() : "");
    const bool = (key: string): boolean | undefined =>
      typeof args[key] === "boolean" ? args[key] : undefined;
    const num = (key: string): number | undefined =>
      typeof args[key] === "number" && Number.isFinite(args[key]) ? args[key] : undefined;

    const resolveChannelId = (): string => str("channelId") || this.defaultFeishuChannelId;

    if (name === "mori_im_acknowledge_messages")
      return this.acknowledgeSelectedMessages(meta, args.messageIds,capturedAuthority);

    if (name === "mori_im_list_channels") {
      return this.listChannelsWithLiveStatus().map((ch) => {
        const cfg = ch.platform === "feishu" ? normalizeFeishuChannelConfig(ch.config) : undefined;
        return {
          channelId: ch.id,
          platform: ch.platform,
          displayName: ch.displayName,
          enabled: ch.enabled,
          status: ch.status,
          ...(cfg
            ? {
                processingMode: cfg.processingMode,
                groupScopeMode: cfg.groupScopeMode,
                allowedChatIds: cfg.allowedChatIds,
                directMessageMode: cfg.directMessageMode,
              }
            : {}),
          capabilities: ch.capabilities,
          ...(ch.lastError ? { lastError: ch.lastError } : {}),
        };
      });
    }

    if (name === "mori_im_list_chats") {
      const channelId = resolveChannelId();
      const channel = this.store.getChannelPublic(channelId);
      const cfg = channel?.platform === "feishu" ? normalizeFeishuChannelConfig(channel.config) : undefined;
      const chats = await this.listFeishuChats({ channelId });
      return chats.map((chat) => ({
        ...chat,
        allowedByPolicy:
          !cfg || cfg.groupScopeMode === "all" || cfg.allowedChatIds.includes(chat.chatId),
      }));
    }

    if (name === "mori_im_list_members") {
      const channelId = str("channelId");
      const query = str("query").toLowerCase();
      const chatId = str("chatId");
      const limit = Math.max(1, Math.min(100, num("limit") ?? 40));
      const members = this.store.listPrincipals();
      const results: Array<{
        principalId: string;
        displayName: string;
        role: PrincipalRole;
        note: string;
        identities: Array<{
          channelId: string;
          platform: string;
          platformUserId: string;
          rawName: string;
          isExternalTenant: boolean;
          sourceChatIds: string[];
        }>;
      }> = [];
      for (const m of members) {
        const matchedIdentities = m.identities.filter((id) => {
          if (channelId && id.channelId !== channelId) return false;
          if (chatId && !id.sourceChatIds.includes(chatId)) return false;
          return true;
        });
        if ((channelId || chatId) && matchedIdentities.length === 0) continue;
        if (query) {
          const hay = [
            m.id,
            m.displayName,
            m.note,
            ...matchedIdentities.map((i) => `${i.rawName} ${i.platformUserId}`),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(query)) continue;
        }
        results.push({
          principalId: m.id,
          displayName: m.displayName,
          role: m.role,
          note: m.note,
          identities: matchedIdentities.map((i) => ({
            channelId: i.channelId,
            platform: i.platform,
            platformUserId: i.platformUserId,
            rawName: i.rawName,
            isExternalTenant: i.isExternalTenant,
            sourceChatIds: i.sourceChatIds,
          })),
        });
        if (results.length >= limit) break;
      }
      return results;
    }

    if (name === "mori_im_list_recent_messages") {
      const channelId = str("channelId") || undefined;
      const chatId = str("chatId") || undefined;
      const limit = Math.max(1, Math.min(50, num("limit") ?? 20));
      const chatNames = this.buildKnownChatNamesMap(this.listChannelsWithLiveStatus());
      const rawInbound =
        channelId && chatId
          ? this.store.listRecentInboundEventsForChat(channelId, chatId, limit)
          : this.store
              .listRecentInboundEvents(limit * 2)
              .filter((ev) => (!channelId || ev.channelId === channelId) && (!chatId || ev.chatId === chatId))
              .slice(0, limit);
      const inbound = rawInbound.map((ev) => {
        const resolvedChatName = chatNames[`${ev.channelId}:${ev.chatId}`];
        return {
          direction: "inbound" as const,
          channelId: ev.channelId,
          platformMessageId: ev.platformMessageId,
          chatType: ev.chatType,
          chatId: ev.chatId,
          ...(resolvedChatName ? { chatName: resolvedChatName } : {}),
          inThread: Boolean(ev.rawMeta?.inThread || ev.rawMeta?.threadId),
          senderPlatformId: ev.senderPlatformId,
          principalId: ev.principalId,
          mentionedBot: ev.mentionedBot,
          ingestStatus: ev.ingestStatus,
          text: ev.textContent,
          ...(ev.attachments.length > 0
            ? {
                attachments: ev.attachments.map((att) => ({
                  kind: att.kind,
                  platformMessageId: att.platformMessageId || ev.platformMessageId,
                  ...(att.platformFileKey ? { platformFileKey: att.platformFileKey } : {}),
                  ...(att.fileName ? { fileName: att.fileName } : {}),
                  ...(att.mimeType ? { mimeType: att.mimeType } : {}),
                  ...(att.unsupportedReason ? { unsupportedReason: att.unsupportedReason } : {}),
                })),
              }
            : {}),
          receivedAt: ev.receivedAt,
        };
      });
      const outbound = this.store
        .listRecentOutboundMessages({
          ...(channelId ? { channelId } : {}),
          ...(chatId ? { chatId } : {}),
          limit,
        })
        .map((ev) => {
          const resolvedChatName = chatNames[`${ev.channelId}:${ev.chatId}`];
          return {
            direction: "outbound" as const,
            channelId: ev.channelId,
            platformMessageId: ev.platformMessageId,
            chatType: ev.chatType,
            chatId: ev.chatId,
            ...(resolvedChatName ? { chatName: resolvedChatName } : {}),
            ...(ev.replyToMessageId ? { replyToMessageId: ev.replyToMessageId } : {}),
            msgType: ev.msgType,
            contentPreview: ev.contentPreview,
            ...(ev.recalledAt ? { recalledAt: ev.recalledAt } : {}),
            createdAt: ev.createdAt,
          };
        });
      return { inbound, outbound };
    }

    if (name === "mori_im_list_pending_approvals") {
      const limit = Math.max(1, Math.min(50, num("limit") ?? 20));
      const chatNames = this.buildKnownChatNamesMap(this.listChannelsWithLiveStatus());
      const requestCards = this.store.listRequestCards(limit, "pending_owner").filter(c => !this.store.imApproval(c.id)).map((card) => {
        const resolvedChatName = chatNames[`${card.channelId}:${card.originAddress.chatId}`];
        return {
          requestCardId: card.id,
          status: card.status,
          mode: card.mode,
          title: card.title,
          summary: card.summary,
          rawMessage: card.rawMessage,
          requesterPrincipalId: card.requesterPrincipalId,
          requesterName: card.requesterName,
          channelId: card.channelId,
          chatType: card.originAddress.chatType,
          chatId: card.originAddress.chatId,
          ...(resolvedChatName ? { chatName: resolvedChatName } : {}),
          ...(card.projectPath ? { projectPath: card.projectPath } : {}),
          ...(card.todoId ? { todoId: card.todoId } : {}),
          createdAt: card.createdAt,
        };
      });
      const ownerQuestions = [...this.pendingOwnerQuestions.values()].slice(0, limit).map((q) => ({
        questionId: q.id,
        threadId: q.threadId,
        ...(q.jobId ? { jobId: q.jobId } : {}),
        projectName: q.projectName,
        question: q.question,
        createdAt: q.createdAt,
      }));
      return { requestCards, ownerQuestions };
    }

    if (name === "mori_im_resolve_request_card") {
      const requestCardId = str("requestCardId").toUpperCase();
      const action = str("action");
      if (!requestCardId) {
        throw new Error("审批需求卡失败：requestCardId 不能为空。");
      }
      if (action !== "approve_review" && action !== "approve_direct" && action !== "reject") {
        throw new Error("审批需求卡失败：action 必须为 approve_review、approve_direct 或 reject。");
      }
      const note = str("note");
      const updated = await this.resolveRequestCard({
        requestCardId,
        action,
        ...(note ? { note } : {}),
        resolvedByPrincipalId: OWNER_PRINCIPAL_ID,
      });
      return {
        resolved: true,
        requestCardId: updated.id,
        status: updated.status,
        ...(updated.dispatchJobId ? { dispatchJobId: updated.dispatchJobId } : {}),
        ...(updated.projectPath ? { projectPath: updated.projectPath } : {}),
        ...(updated.resolutionNote ? { resolutionNote: updated.resolutionNote } : {}),
      };
    }

    if (name === "mori_im_download_file") {
      const channelId = resolveChannelId();
      const messageId = str("messageId");
      const fileKey = str("fileKey");
      const fileName = str("fileName");
      const resourceType = args.resourceType === "image" ? "image" : "file";
      if (!messageId || !fileKey) {
        throw new Error("下载 IM 附件失败：messageId 和 fileKey 均不能为空。");
      }
      const sanitizeSeg = (val: string) =>
        sanitizeInboundFileName(val.replace(/[^a-zA-Z0-9._-]/g, "_")) ?? "unknown";
      const baseDir = this.deps.inboundFilesDir ?? path.join(this.deps.dataDir, "inbound-files");
      const saveToDir = path.join(baseDir, sanitizeSeg(channelId), sanitizeSeg(messageId));
      const downloaded = await this.downloadInboundFile(channelId, messageId, fileKey, {
        resourceType,
        ...(fileName ? { fileName } : {}),
        saveToDir,
      });
      return {
        downloaded: true,
        channelId,
        messageId,
        fileKey,
        localPath: downloaded.localPath,
        fileName: downloaded.fileName,
        byteLength: downloaded.byteLength,
        ...(downloaded.mimeType ? { mimeType: downloaded.mimeType } : {}),
      };
    }

    if (name === "mori_im_reply_owner_question") {
      const questionId = str("questionId");
      const answer = str("answer");
      if (!questionId || !answer) {
        throw new Error("转交工作请示回复失败：questionId 和 answer 均不能为空。");
      }
      const result = await this.deliverOwnerQuestionReply(questionId, answer);
      return {
        delivered: true,
        questionId,
        threadId: result.threadId,
        projectName: result.projectName,
      };
    }

    // Mutating IM operations below require an active, non-observe_only channel
    const channelId = resolveChannelId();
    const channel = this.assertImChannelReadyForOutbound(channelId);
    const resolveReplyInThread = (
      targetMessageId: string,
      explicitArg: boolean | undefined,
    ): boolean => {
      if (!targetMessageId) return false;
      const inbound = this.store.findInboundEventByPlatformMessageId(channelId, targetMessageId);
      if (inbound) {
        // Strictly match the source message location: never create a new topic for normal group/DM messages,
        // and stay in-topic when replying to a message already inside a topic.
        return Boolean(inbound.rawMeta?.inThread || inbound.rawMeta?.threadId);
      }
      return explicitArg === true;
    };

    if (name === "mori_im_send_message") {
      const text = str("text");
      if (!text) throw markFeishuReplyNotDispatched(new Error("发送 IM 消息失败：text 不能为空。"));
      const mentions = this.parseMoriImMentions(args.mentions, channelId);
      const replyToMessageId = str("replyToMessageId");
      const replyInThread = resolveReplyInThread(replyToMessageId, bool("replyInThread"));
      const platformUserId = str("platformUserId");
      const chatId = str("chatId");
      if(meta?.scheduledDelivery){
        if(!capturedAuthority||!replyToMessageId||platformUserId)
          throw new Error("定时事项回报必须明确原授权回复地址。");
        if(meta.channelId!==channelId||meta.chatId!==chatId||meta.platformMessageId!==replyToMessageId||
          Boolean(meta.inThread)!==Boolean(replyInThread))
          throw new Error("定时事项不能改发其他会话或原消息。");
        return this.sendScheduledReport(meta.scheduledDelivery,capturedAuthority,text,"report");
      }

      if (platformUserId && !chatId && !replyToMessageId) {
        const authority=capturedAuthority??this.authorityFromImMeta(meta);
        if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
        const res=await this.sendViaOutbox({channelId,platform:channel.platform,chatType:"direct",chatId:platformUserId,threadKey:platformUserId},
          "send_direct",{text,platformUserId},{},meta?.platformMessageId??randomUUID(),authority);
        return {
          sent: true,
          channelId,
          messageId: res.messageId,
          target: { platformUserId },
        };
      }

      if (!chatId && !replyToMessageId) {
        throw markFeishuReplyNotDispatched(new Error("发送 IM 消息失败：请提供 chatId、replyToMessageId 或 platformUserId。"));
      }

      const chatType: "direct" | "group" = args.chatType === "direct" ? "direct" : "group";
      const address: ChannelAddress = {
        channelId,
        platform: channel.platform,
        chatType,
        chatId,
        threadKey: replyToMessageId ? `reply:${replyToMessageId}` : `${chatType}:${chatId}`,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
      const authority=capturedAuthority??this.authorityFromImMeta(meta);
      if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
      // The Get receipt satisfies an empty wake's reply obligation, but does
      // not veto a new explicit model action. Exact transport intents remain
      // idempotent in the durable Outbox, including unknown delivery states.
      const res=await this.sendViaOutbox(address,"send_message",{text},{replyInThread,
        ...(mentions.length?{mentions}:{})},meta?.businessReplyTarget?.messageId??meta?.platformMessageId??randomUUID(),authority,false,
        (meta?.businessReplyTarget??meta?.topicResultSource)?.inboxKey,(meta?.businessReplyTarget??meta?.topicResultSource)?.contentVersion,
        meta?.topicResultReply&&args.progressOnly!==true?meta.topicResultReplyId:undefined);
      return {
        sent: true,
        channelId,
        messageId: res.messageId,
        chatId,
        ...(replyToMessageId ? { replyToMessageId } : {}),
        mentionCount: mentions.length,
      };
    }

    if (name === "mori_im_send_card") {
      const title = str("title");
      const markdownBody = str("markdownBody");
      if (!title || !markdownBody) {
        throw markFeishuReplyNotDispatched(new Error("发送卡片失败：title 和 markdownBody 均不能为空。"));
      }
      const tone = this.parseMoriCardTone(args.tone);
      const buttons = this.parseMoriCardButtons(args.buttons);
      const card: OutboundCardSpec = {
        title,
        tone,
        markdownBody,
        ...(buttons.length > 0 ? { buttons } : {}),
      };
      const mentions = this.parseMoriImMentions(args.mentions, channelId);
      const replyToMessageId = str("replyToMessageId");
      const replyInThread = resolveReplyInThread(replyToMessageId, bool("replyInThread"));
      const platformUserId = str("platformUserId");
      const chatId = str("chatId");

      if (platformUserId && !chatId && !replyToMessageId) {
        const authority=capturedAuthority??this.authorityFromImMeta(meta);
        if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
        const res=await this.sendViaOutbox({channelId,platform:channel.platform,chatType:"direct",chatId:platformUserId,threadKey:platformUserId},
          "send_direct",{card,platformUserId},{},meta?.platformMessageId??randomUUID(),authority);
        return {
          sent: true,
          channelId,
          messageId: res.messageId,
          cardMessageId: res.messageId,
          target: { platformUserId },
        };
      }

      if (!chatId && !replyToMessageId) {
        throw markFeishuReplyNotDispatched(new Error("发送卡片失败：请提供 chatId、replyToMessageId 或 platformUserId。"));
      }

      const chatType: "direct" | "group" = args.chatType === "direct" ? "direct" : "group";
      const address: ChannelAddress = {
        channelId,
        platform: channel.platform,
        chatType,
        chatId,
        threadKey: replyToMessageId ? `reply:${replyToMessageId}` : `${chatType}:${chatId}`,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
      const authority=capturedAuthority??this.authorityFromImMeta(meta);
      if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
      const res=await this.sendViaOutbox(address,"send_card",{card},{replyInThread,
        ...(mentions.length?{mentions}:{})},meta?.businessReplyTarget?.messageId??meta?.platformMessageId??randomUUID(),authority,false,(meta?.businessReplyTarget??meta?.topicResultSource)?.inboxKey,(meta?.businessReplyTarget??meta?.topicResultSource)?.contentVersion);
      return {
        sent: true,
        channelId,
        messageId: res.messageId,
        cardMessageId: res.messageId,
        chatId,
        ...(replyToMessageId ? { replyToMessageId } : {}),
        mentionCount: mentions.length,
      };
    }

    if (name === "mori_im_send_image") {
      const imagePath = str("imagePath");
      const imageUrl = str("imageUrl");
      if (!imagePath && !imageUrl) {
        throw markFeishuReplyNotDispatched(new Error("发送图片失败：请提供 imagePath（本地绝对路径）或 imageUrl（图片链接）。"));
      }
      if (imagePath && imageUrl) {
        throw markFeishuReplyNotDispatched(new Error("发送图片失败：imagePath 和 imageUrl 只能提供其中之一。"));
      }
      const image = imagePath ? { path: imagePath } : { url: imageUrl };
      const replyToMessageId = str("replyToMessageId");
      const replyInThread = resolveReplyInThread(replyToMessageId, bool("replyInThread"));
      const platformUserId = str("platformUserId");
      const chatId = str("chatId");

      if (platformUserId && !chatId && !replyToMessageId) {
        const authority=capturedAuthority??this.authorityFromImMeta(meta);
        if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
        const res=await this.sendViaOutbox({channelId,platform:channel.platform,chatType:"direct",chatId:platformUserId,threadKey:platformUserId},
          "send_direct",{image,platformUserId},{},meta?.platformMessageId??randomUUID(),authority);
        return {
          sent: true,
          channelId,
          messageId: res.messageId,
          ...(res.imageKey ? { imageKey: res.imageKey } : {}),
          target: { platformUserId },
        };
      }

      if (!chatId && !replyToMessageId) {
        throw markFeishuReplyNotDispatched(new Error("发送图片失败：请提供 chatId、replyToMessageId 或 platformUserId。"));
      }

      const chatType: "direct" | "group" = args.chatType === "direct" ? "direct" : "group";
      const address: ChannelAddress = {
        channelId,
        platform: channel.platform,
        chatType,
        chatId,
        threadKey: replyToMessageId ? `reply:${replyToMessageId}` : `${chatType}:${chatId}`,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
      const authority=capturedAuthority??this.authorityFromImMeta(meta);
      if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
      const res=await this.sendViaOutbox(address,"send_image",{image},{replyInThread},meta?.businessReplyTarget?.messageId??meta?.platformMessageId??randomUUID(),authority,false,(meta?.businessReplyTarget??meta?.topicResultSource)?.inboxKey,(meta?.businessReplyTarget??meta?.topicResultSource)?.contentVersion);
      return {
        sent: true,
        channelId,
        messageId: res.messageId,
        ...(res.imageKey ? { imageKey: res.imageKey } : {}),
        chatId,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
    }

    if (name === "mori_im_send_file") {
      const filePath = str("filePath");
      const fileName = str("fileName");
      if (!filePath) {
        throw markFeishuReplyNotDispatched(new Error("发送文件失败：请提供 filePath（本地文件绝对路径）。"));
      }
      const file = {
        path: filePath,
        ...(fileName ? { fileName } : {}),
      };
      const replyToMessageId = str("replyToMessageId");
      const replyInThread = resolveReplyInThread(replyToMessageId, bool("replyInThread"));
      const platformUserId = str("platformUserId");
      const chatId = str("chatId");

      if (platformUserId && !chatId && !replyToMessageId) {
        const authority=capturedAuthority??this.authorityFromImMeta(meta);
        if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
        const res=await this.sendViaOutbox({channelId,platform:channel.platform,chatType:"direct",chatId:platformUserId,threadKey:platformUserId},
          "send_direct",{file,platformUserId},{},meta?.platformMessageId??randomUUID(),authority);
        return {
          sent: true,
          channelId,
          messageId: res.messageId,
          ...(res.fileKey ? { fileKey: res.fileKey } : {}),
          ...(res.fileName ? { fileName: res.fileName } : {}),
          target: { platformUserId },
        };
      }

      if (!chatId && !replyToMessageId) {
        throw markFeishuReplyNotDispatched(new Error("发送文件失败：请提供 chatId、replyToMessageId 或 platformUserId。"));
      }

      const chatType: "direct" | "group" = args.chatType === "direct" ? "direct" : "group";
      const address: ChannelAddress = {
        channelId,
        platform: channel.platform,
        chatType,
        chatId,
        threadKey: replyToMessageId ? `reply:${replyToMessageId}` : `${chatType}:${chatId}`,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
      const authority=capturedAuthority??this.authorityFromImMeta(meta);
      if(meta?.senderPlatformId&&!authority)throw new Error("原请求权限已失效，未发送");
      const res=await this.sendViaOutbox(address,"send_file",{file},{replyInThread},meta?.businessReplyTarget?.messageId??meta?.platformMessageId??randomUUID(),authority,false,(meta?.businessReplyTarget??meta?.topicResultSource)?.inboxKey,(meta?.businessReplyTarget??meta?.topicResultSource)?.contentVersion);
      return {
        sent: true,
        channelId,
        messageId: res.messageId,
        ...(res.fileKey ? { fileKey: res.fileKey } : {}),
        ...(res.fileName ? { fileName: res.fileName } : {}),
        chatId,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
    }

    if (name === "mori_im_update_card") {
      const cardMessageId = str("cardMessageId");
      const title = str("title");
      const markdownBody = str("markdownBody");
      if (!cardMessageId || !title || !markdownBody) {
        throw new Error("更新卡片失败：cardMessageId、title 和 markdownBody 均不能为空。");
      }
      const tone = this.parseMoriCardTone(args.tone);
      const buttons = this.parseMoriCardButtons(args.buttons);
      const card: OutboundCardSpec = {
        title,
        tone,
        markdownBody,
        ...(buttons.length > 0 ? { buttons } : {}),
      };
      await this.registry.patchCard(channelId, cardMessageId, card);
      return {
        updated: true,
        channelId,
        cardMessageId,
      };
    }

    if (name === "mori_im_recall_message") {
      const messageId = str("messageId");
      if (!messageId) {
        throw new Error("撤回消息失败：messageId 不能为空。");
      }
      await this.registry.recallMessage(channelId, messageId);
      return {
        recalled: true,
        channelId,
        messageId,
      };
    }

    if (name === "mori_im_urgent_message") {
      const messageId = str("messageId");
      if (!messageId) {
        throw new Error("发送加急消息失败：messageId 不能为空。");
      }
      const rawType = str("urgentType") || "app";
      if (rawType !== "app" && rawType !== "sms" && rawType !== "phone") {
        throw new Error("发送加急消息失败：urgentType 必须为 app、sms 或 phone。");
      }
      const userIds = this.parseMoriImUrgentRecipients(args.recipients, channelId);
      const result = await this.registry.urgentMessage(channelId, messageId, userIds, rawType);
      return {
        urgentSent: true,
        channelId,
        messageId,
        urgentType: result.urgentType,
        notifiedUserIds: result.notifiedUserIds,
        invalidUserIds: result.invalidUserIds,
      };
    }

    throw new Error(`未知的 Mori IM 工具：${name}`);
  }

  /**
   * M3 Bidirectional Operator Bridge tools exposed to project work Agents via `mori_context` MCP.
   * - `operator_report_progress`: updates active IM DispatchJob progress & patches status card in place.
   * - `operator_ask_owner`: escalates a structured question/confirmation to the Owner's IM channel.
   * - `doc_list_catalog` & `doc_read`: strictly local SQLite/Markdown knowledge access with hard visibility isolation.
   */
  async executeWorkAgentBridgeTool(
    input: { threadId: string; workspacePath?: string; name: string; args: Record<string, unknown> },
    taskRequester?: MemoryCaller,
  ): Promise<unknown> {
    const { threadId, workspacePath, name, args } = input;
    const str = (key: string): string => (typeof args[key] === "string" ? args[key].trim() : "");
    const num = (key: string): number | undefined =>
      typeof args[key] === "number" && Number.isFinite(args[key]) ? args[key] : undefined;

    const activeJobs = this.store.listDispatchJobsByThread(threadId, true);
    const activeJob = activeJobs[0];
    const effectiveProjectPath = activeJob?.projectPath || (workspacePath ? path.resolve(workspacePath) : undefined);

    const resolvePrincipalJob = () => activeJobs.find((job) => job.principalId !== OWNER_PRINCIPAL_ID) ??
      activeJob ?? this.store.listDispatchJobsByThread(threadId)[0];
    const knowledgeRequester = () => {
      const current = this.store.listDispatchJobsByThread(threadId, true);
      const job =
        current.find((j) => j.principalId !== OWNER_PRINCIPAL_ID) ??
        current[0] ??
        this.store.listDispatchJobsByThread(threadId)[0];
      const caller =
        job?.ownerIdentity && job.principalId === OWNER_PRINCIPAL_ID
          ? {
              channelId: job.ownerIdentity.channelId,
              senderPlatformId: job.ownerIdentity.platformUserId,
              expectedPrincipalId: job.principalId,
            }
          : (job?.principalId ?? taskRequester);
      if (!caller) throw new Error("无法确认知识库任务发起人。");
      const group = Boolean(
        job?.originAddress.chatType === "group" ||
          (typeof caller === "object" && "group" in caller && caller.group),
      );
      return {
        caller,
        group,
        project: job?.projectPath ?? effectiveProjectPath,
        jobId: job?.id,
        review: job?.autoDeliverReply === false,
      };
    };

    if (name === "operator_report_progress") {
      const summary = str("summary");
      if (!summary) throw new Error("上报进度失败：summary 不能为空。");
      if (!activeJob) {
        throw new Error("当前工作会话未关联进行中的 IM 派发任务（可能由桌面端直接发起或任务已结束）。");
      }
      const stage = str("stage");
      const rawPercent = num("percent");
      const percent =
        rawPercent !== undefined ? Math.max(0, Math.min(100, Math.round(rawPercent))) : undefined;
      const progressLine = [
        stage ? `[${stage}]` : "",
        percent !== undefined ? `(${percent}%)` : "",
        summary,
      ]
        .filter(Boolean)
        .join(" ");

      await this.recordOperatorBusMessage({
        fromThreadId: threadId,
        content: progressLine,
        meta: {
          kind: "operator.progress",
          jobId: activeJob.id,
          channelId: activeJob.originChannelId,
          assistantId: this.assistantId,
          ...(stage ? { stage } : {}),
          ...(percent !== undefined ? { percent } : {}),
        },
      });

      const updatedJob = this.store.saveDispatchJob({
        ...activeJob,
        progressText: progressLine,
        updatedAt: nowIso(),
      });

      if (activeJob.batchId) {
        this.store.appendTraceStep({
          batchId: activeJob.batchId,
          stage: "agent_exec",
          status: "ok",
          summary: `工作 Agent 主动上报进度：${progressLine.slice(0, 200)}`,
          detail: {
            jobId: activeJob.id,
            threadId,
            ...(stage ? { stage } : {}),
            ...(percent !== undefined ? { percent } : {}),
          },
        });
      }

      let patchedStatusCard = false;
      if (activeJob.statusCardMessageId) {
        const adapter = this.registry.get(activeJob.originChannelId);
        if (adapter?.capabilities.cardUpdateInPlace) {
          const projectName =
            this.store.getProjectProfile(activeJob.projectPath)?.displayName ||
            path.basename(activeJob.projectPath);
          const progressCard: OutboundCardSpec = {
            title: `任务执行中 · ${projectName}`,
            tone: "blue",
            markdownBody:
              activeJob.originAddress.chatType === "group" && !activeJob.autoDeliverReply
                ? percent === undefined
                  ? "任务处理中"
                  : `任务进度 ${percent}%`
                : [
                    `**会话**：\`${threadId}\``,
                    stage ? `**当前阶段**：${stage}` : "",
                    percent !== undefined ? `**进度**：${percent}%` : "",
                    `**最新进展**：${summary}`,
                  ]
                    .filter(Boolean)
                    .join("\n"),
            buttons: [
              {
                label: "取消任务",
                style: "danger",
                actionName: "dispatch_job_cancel",
                value: { jobId: activeJob.id },
              },
            ],
          };
          const nowMs = Date.now();
          const lastPatched = this.progressCardLastPatchedAt.get(activeJob.id) ?? 0;
          const throttleWindowMs = 1_500;
          const existingPending = this.progressCardPendingPatch.get(activeJob.id);

          if (nowMs - lastPatched >= throttleWindowMs && !existingPending) {
            this.progressCardLastPatchedAt.set(activeJob.id, nowMs);
            await this.registry.patchCard(
              activeJob.originChannelId,
              activeJob.statusCardMessageId,
              progressCard,
            );
            patchedStatusCard = true;
          } else {
            // Latest-Wins coalescing within 1.5s window to respect Feishu 3 QPS card edit limit
            if (existingPending) {
              clearTimeout(existingPending.timer);
            }
            const delayMs = Math.max(150, throttleWindowMs - (nowMs - lastPatched));
            const channelId = activeJob.originChannelId;
            const cardMessageId = activeJob.statusCardMessageId;
            const jobKey = activeJob.id;
            const timer = setTimeout(() => {
              const latest = this.progressCardPendingPatch.get(jobKey);
              this.progressCardPendingPatch.delete(jobKey);
              if (!latest || this.closed) return;
              // Do not overwrite terminal status cards with an older progress update
              const freshJob = this.store.getDispatchJob(jobKey);
              if (!freshJob || ["completed", "failed", "cancelled"].includes(freshJob.status)) return;
              this.progressCardLastPatchedAt.set(jobKey, Date.now());
              void this.registry
                .patchCard(latest.channelId, latest.cardMessageId, latest.card)
                .catch((error) => this.deps.reportError?.(error));
            }, delayMs);
            timer.unref?.();
            this.progressCardPendingPatch.set(jobKey, {
              timer,
              channelId,
              cardMessageId,
              card: progressCard,
            });
            patchedStatusCard = true;
          }
        }
      }
      this.notifyChanged();
      return {
        reported: true,
        jobId: updatedJob.id,
        patchedStatusCard,
        progressText: progressLine,
      };
    }

    if (name === "operator_ask_owner") {
      const question = str("question");
      if (!question) throw new Error("向主人请示失败：question 不能为空。");
      const urgency = args.urgency === "high" ? "high" : "normal";
      const options = Array.isArray(args.options)
        ? args.options
            .map((item) => (typeof item === "string" ? item.trim() : ""))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      const projectName = effectiveProjectPath
        ? this.store.getProjectProfile(effectiveProjectPath)?.displayName ||
          path.basename(effectiveProjectPath)
        : "未知项目";
      const primaryChannelId =
        activeJob?.originChannelId ||
        this.store.getPublishedPolicy().bundle.operatorGuidance.ownerPrimaryAlertChannelId ||
        DEFAULT_FEISHU_CHANNEL_ID;
      const questionId = `q_${randomUUID().slice(0, 8)}`;
      const bodyLines = [
        `**项目**：${projectName}${effectiveProjectPath ? ` (\`${effectiveProjectPath}\`)` : ""}`,
        `**工作会话**：\`${threadId}\`${activeJob ? ` · 任务 \`${activeJob.id}\`` : ""} · 请示编号 \`${questionId}\``,
        urgency === "high" ? "**优先级**：高（需要尽快确认）" : "",
        `**请示问题**：\n${question}`,
        options.length > 0
          ? `**可选方案**：\n${options.map((opt, i) => `${i + 1}. ${opt}`).join("\n")}`
          : "请直接引用回复本卡片（或私聊发送「回复 " + questionId + " 你的指示」），回复将自动转回给工作 Agent。",
      ].filter(Boolean);

      const optionButtons: OutboundCardButton[] = options.map((opt, idx) => ({
        label: opt.length > 26 ? `${idx + 1}. ${opt.slice(0, 24)}…` : opt,
        style: idx === 0 ? "primary" : "default",
        actionName: "ask_owner_reply",
        value: { questionId, answer: opt },
      }));

      const sent = await this.notifyOwnerAlert({
        originChannelId: primaryChannelId,
        title: `工作 Agent 请示 · ${projectName}`,
        body: bodyLines.join("\n"),
        card: {
          title: `工作 Agent 请示 · ${projectName}`,
          tone: urgency === "high" ? "red" : "orange",
          markdownBody: bodyLines.join("\n"),
          ...(optionButtons.length > 0 ? { buttons: optionButtons } : {}),
        },
        jobId: activeJob?.id ?? threadId,
      });

      if (!sent) {
        throw new Error(
          "未能送达主人 IM 通道：当前没有已连接且绑定主人身份的飞书或微信通道。",
        );
      }

      this.pendingOwnerQuestions.set(questionId, {
        id: questionId,
        threadId,
        ...(activeJob ? { jobId: activeJob.id } : {}),
        ...(activeJob?.batchId ? { batchId: activeJob.batchId } : {}),
        projectName,
        question,
        channelId: sent.channelId,
        ...(sent.messageId ? { cardMessageId: sent.messageId } : {}),
        createdAt: nowIso(),
      });

      if (activeJob) {
        this.store.saveDispatchJob({
          ...activeJob,
          status: "waiting_owner",
          progressText: `等待主人回复（${questionId}）：${question.slice(0, 150)}`,
          updatedAt: nowIso(),
        });
        if (activeJob.batchId) {
          this.store.appendTraceStep({
            batchId: activeJob.batchId,
            stage: "agent_exec",
            status: "waiting",
            summary: `工作 Agent 向主人发起 IM 请示（${questionId}）：${question.slice(0, 160)}`,
            detail: {
              questionId,
              jobId: activeJob.id,
              threadId,
              channelId: sent.channelId,
              messageId: sent.messageId,
              urgency,
              optionsCount: options.length,
            },
          });
        }
        this.notifyChanged();
      }

      await this.recordOperatorBusMessage({
        fromThreadId: threadId,
        content: [
          `[请示 ${questionId}${urgency === "high" ? " · 高优" : ""}] ${question}`,
          options.length > 0 ? `可选方案：${options.join(" / ")}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        meta: {
          kind: "operator.ask_owner",
          ...(activeJob ? { jobId: activeJob.id } : {}),
          channelId: sent.channelId,
          assistantId: this.assistantId,
          questionId,
          urgency,
        },
      });

      return {
        sent: true,
        questionId,
        status: "waiting_owner",
        channelId: sent.channelId,
        ...(sent.messageId ? { messageId: sent.messageId } : {}),
        ...(activeJob ? { jobId: activeJob.id } : {}),
      };
    }

    if (name === "operator_deliver") {
      const technicalSummary = str("technicalSummary");
      if (!technicalSummary) {
        throw new Error("提交结构化交付失败：technicalSummary 不能为空。");
      }
      const externalReplySuggestion = str("externalReplySuggestion");
      const artifactPaths = Array.isArray(args.artifactPaths)
        ? args.artifactPaths
            .map((item) => (typeof item === "string" ? item.trim() : ""))
            .filter(Boolean)
            .slice(0, 20)
        : [];
      const docWriteProposals = Array.isArray(args.docWriteProposals)
        ? args.docWriteProposals
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
            .slice(0, 10)
            .map((item) => ({
              title: typeof item.title === "string" ? item.title.trim() : "",
              summary: typeof item.summary === "string" ? item.summary.trim() : "",
              ...(typeof item.targetDocId === "string" && item.targetDocId.trim()
                ? { targetDocId: item.targetDocId.trim() }
                : {}),
              ...(typeof item.localMarkdownPath === "string" && item.localMarkdownPath.trim()
                ? { localMarkdownPath: item.localMarkdownPath.trim() }
                : {}),
            }))
            .filter((item) => item.title && item.summary)
        : [];

      // A dispatch approval only authorizes execution. Resolve the actual requester
      // separately for memory proposals, including assistant-started tasks.
      const proposalJob = resolvePrincipalJob();
      const rawMemoryProposals = Array.isArray(args.memoryProposals)
        ? args.memoryProposals
        : [];
      const autoArchivedMemories: Array<{ proposalId: string; memoryId: string; title: string }> = [];
      const pendingOwnerProposals: Array<{
        proposalId: string;
        title: string;
        sensitivityReason?: string;
      }> = [];
      const rejectedProposals: Array<{ title: string; error: string }> = [];

      for (const rawItem of rawMemoryProposals) {
        if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
        const item = rawItem as Record<string, unknown>;
        if (!isMemoryType(item.type)) {
          rejectedProposals.push({ title: String(item.title ?? ""), error: "请指定 fact、preference、event 或 lesson。" });
          continue;
        }
        const defaultScope: MemoryVisibilityScope =
          !proposalJob || proposalJob.principalId === OWNER_PRINCIPAL_ID ? "owner_only" : "project_shared";
        const pScope: MemoryVisibilityScope =
          item.visibilityScope === "owner_only" ||
          item.visibilityScope === "project_shared" ||
          item.visibilityScope === "external_safe"
            ? (item.visibilityScope as MemoryVisibilityScope)
            : defaultScope;
        const pTitle = typeof item.title === "string" ? item.title.trim() : "";
        const pContent = typeof item.content === "string" ? item.content.trim() : "";
        const pReason = typeof item.reason === "string" ? item.reason.trim() : "";
        const pImportance =
          typeof item.importance === "number" && Number.isFinite(item.importance)
            ? item.importance
            : 3;
        const pPinned = item.pinned === true;

        try {
          // A previous proposal may have awaited an IM owner notification.
          const job = proposalJob && this.store.getDispatchJob(proposalJob.id);
          if (proposalJob && (!job || job.principalId !== proposalJob.principalId))
            throw new Error("任务发起人已变更，无法提交记忆提议。");
          const caller = job?.principalId === OWNER_PRINCIPAL_ID && job.ownerIdentity
            ? {
                channelId: job.ownerIdentity.channelId,
                senderPlatformId: job.ownerIdentity.platformUserId,
                expectedPrincipalId: job.principalId,
              }
            : job?.principalId ?? taskRequester;
          if (!caller) throw new Error("无法确认任务发起人，不能提交记忆提议。");
          const projectPath = job?.projectPath ?? effectiveProjectPath;
          const outcome = await this.submitMemoryProposalAndNotifyOwner(caller, {
            ...(job ? { sourceJobId: job.id } : {}),
            sourceThreadId: threadId,
            ...(job?.batchId ? { sourceBatchId: job.batchId } : {}),
            ...(projectPath ? { projectPath } : {}),
            type: item.type,
            visibilityScope: pScope,
            title: pTitle,
            content: pContent,
            importance: pImportance,
            pinned: pPinned,
            ...(pReason ? { reason: pReason } : {}),
            ...(job?.originChannelId ? { originChannelId: job.originChannelId } : {}),
          });
          if (outcome.autoArchived && outcome.savedMemory) {
            autoArchivedMemories.push({
              proposalId: outcome.proposal.id,
              memoryId: outcome.savedMemory.id,
              title: outcome.savedMemory.title,
            });
          } else {
            pendingOwnerProposals.push({
              proposalId: outcome.proposal.id,
              title: outcome.proposal.title,
              ...(outcome.proposal.sensitivityReason
                ? { sensitivityReason: outcome.proposal.sensitivityReason }
                : {}),
            });
          }
        } catch (error) {
          rejectedProposals.push({
            title: pTitle || "(未命名提议)",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const currentJob = activeJob && this.store.getDispatchJob(activeJob.id);
      if (currentJob) {
        const preferredSummary =
          currentJob.principalId === OWNER_PRINCIPAL_ID
            ? technicalSummary
            : externalReplySuggestion || technicalSummary;
        const summaryWithArtifacts =
          artifactPaths.length > 0
            ? `${preferredSummary}\n\n产物路径：\n${artifactPaths.map((p) => `- \`${p}\``).join("\n")}`
            : preferredSummary;
        this.store.saveDispatchJob({
          ...currentJob,
          resultSummary: summaryWithArtifacts.slice(0, 4000),
          progressText: "工作 Agent 已提交结构化交付",
          updatedAt: nowIso(),
        });
        if (currentJob.batchId) {
          this.store.appendTraceStep({
            batchId: currentJob.batchId,
            stage: "agent_exec",
            status: "ok",
            summary: `工作 Agent 已通过 operator_deliver 交付（自动归档记忆 ${autoArchivedMemories.length} 条，待主人确认提议 ${pendingOwnerProposals.length} 条）。`,
            detail: {
              jobId: currentJob.id,
              threadId,
              artifactPaths,
              autoArchivedMemories,
              pendingOwnerProposals,
              rejectedProposals,
              docWriteProposalsCount: docWriteProposals.length,
            },
          });
        }
      }

      const deliverySummary =
        currentJob?.principalId === OWNER_PRINCIPAL_ID
          ? technicalSummary
          : externalReplySuggestion || technicalSummary;
      const deliveryContent =
        artifactPaths.length > 0
          ? `${deliverySummary}\n\n产物路径：\n${artifactPaths.map((p) => `- ${p}`).join("\n")}`
          : deliverySummary;
      const busJobId = currentJob?.id ?? proposalJob?.id;
      const busChannelId =
        currentJob?.originChannelId ?? proposalJob?.originChannelId ?? this.defaultFeishuChannelId;
      await this.recordOperatorBusMessage({
        fromThreadId: threadId,
        content: deliveryContent,
        meta: {
          kind: "operator.deliver",
          ...(busJobId ? { jobId: busJobId } : {}),
          channelId: busChannelId,
          assistantId: this.assistantId,
          autoArchivedCount: autoArchivedMemories.length,
          pendingProposalCount: pendingOwnerProposals.length,
          rejectedProposalCount: rejectedProposals.length,
          docWriteProposalsCount: docWriteProposals.length,
        },
      });

      this.notifyChanged();
      return {
        delivered: true,
        ...(activeJob ? { jobId: activeJob.id } : {}),
        autoArchivedMemories,
        pendingOwnerProposals,
        rejectedProposals,
        docWriteProposalsRecorded: docWriteProposals.length,
      };
    }

    if (name === "doc_list_catalog" || name === "doc_read") {
      const context = knowledgeRequester();
      const { caller, group, project } = context;
      const principal = this.knowledge.principal(caller);
      // Only reviewed drafts may use non-public project evidence in a group.
      const publicOnly = group && (!context.review || principal.role === "owner");
      const result = await this.knowledgeToolRead(
        publicOnly ? PUBLIC_MEMORY_PREVIEW : caller,
        name,
        args,
        project,
      );
      const current = knowledgeRequester();
      if (
        JSON.stringify(current) !== JSON.stringify(context) ||
        principal.role !== this.knowledge.principal(current.caller).role
      )
        throw new Error("任务权限已变更。");
      return { ...result, principalRole: principal.role };
    }

    if (name === "doc_write") {
      const modeRaw = str("mode");
      if (modeRaw !== "create" && modeRaw !== "replace" && modeRaw !== "append") {
        throw new Error("写回飞书文档失败：mode 必须是 create / replace / append。");
      }
      const markdownContent = str("markdownContent");
      if (!markdownContent) {
        throw new Error("写回飞书文档失败：markdownContent 不能为空。");
      }
      const docId = str("docId") || undefined;
      const targetUrl = str("targetUrl") || undefined;
      const folderToken = str("folderToken") || undefined;
      const expectedRevisionId = num("expectedRevisionId");
      const purpose = str("purpose") || undefined;
      const { caller, group, project } = knowledgeRequester();
      const principal = this.knowledge.principal(caller);
      if (principal.role === "guest" || (group && principal.role === "owner"))
        throw new Error("访客或群聊主人任务无权自动写回知识库。");
      const existingDoc = docId ? this.knowledge.visibleDoc(caller, docId, project) : undefined;
      if (existingDoc && targetUrl && targetUrl !== existingDoc.sourceUrl)
        throw new Error("写回目标与知识文档不符。");
      if (
        principal.role !== "owner" &&
        (!project ||
          !principal.allowedProjects.includes(project) ||
          (modeRaw !== "create" && (!existingDoc || existingDoc.projectPath !== project)))
      )
        throw new Error("无权申请写回该项目的文档。");
      if (
        modeRaw !== "create" &&
        !existingDoc &&
        targetUrl &&
        this.store.findKnowledgeDocByRemote("feishu", parseFeishuDocumentUrl(targetUrl).token)
      )
        throw new Error("请使用已收录文档的 docId 写回。");
      if (existingDoc && existingDoc.writePolicy === "read_only") {
        throw new Error(
          `文档《${existingDoc.title}》写回策略为只读（read_only），禁止写回飞书。`,
        );
      }
      if (modeRaw !== "create" && !targetUrl && !existingDoc?.sourceUrl) {
        throw new Error(`模式为 ${modeRaw} 时必须提供 targetUrl 或已绑定远端链接的 docId。`);
      }

      const rawVis = str("visibilityScope");
      const visibilityScope: MemoryVisibilityScope =
        rawVis === "owner_only" || rawVis === "project_shared" || rawVis === "external_safe"
          ? rawVis
          : (existingDoc?.visibilityScope ?? (effectiveProjectPath ? "project_shared" : "owner_only"));
      if (
        principal.role !== "owner" &&
        visibilityScope !== (existingDoc?.visibilityScope ?? "project_shared")
      )
        throw new Error("仅主人可变更知识库可见范围。");
      const effectiveTitle = str("title") || existingDoc?.title || "Mori 整理文档";

      // Policy gate:
      // - Auto-write ONLY when (a) updating a doc explicitly marked auto_draft, OR
      //   (b) owner-dispatched thread creating a brand-new draft doc.
      // - Updating existing shared/owner_confirm docs, or any non-owner write, requires Owner confirmation card!
      const canAutoWrite =
        principal.role === "owner" &&
        ((modeRaw === "create" && visibilityScope === "owner_only") ||
          existingDoc?.writePolicy === "auto_draft");

      if (canAutoWrite) {
        const written = await this.knowledge.writeToFeishu({
          mode: modeRaw,
          ...(docId ? { docId } : {}),
          ...(targetUrl ? { targetUrl } : {}),
          ...(folderToken ? { folderToken } : {}),
          title: effectiveTitle,
          markdownContent,
          ...(expectedRevisionId !== undefined ? { expectedRevisionId } : {}),
          ...(purpose ? { purpose } : {}),
          visibilityScope,
          projectPath: existingDoc?.projectPath ?? effectiveProjectPath ?? null,
        });
        return {
          status: "written",
          docId: written.doc.id,
          sourceUrl: written.sourceUrl,
          documentId: written.documentId,
          revisionId: written.revisionId,
          blocksWritten: written.blocksWritten,
          warnings: written.warnings,
        };
      }

      const now = nowIso();
      const requestId = `dwr_${randomUUID().slice(0, 10)}`;
      const resolvedTargetUrl = targetUrl || existingDoc?.sourceUrl;
      const resolvedProjectPath = existingDoc?.projectPath ?? effectiveProjectPath;
      const requesterDisplay = this.store.getPrincipal(principal.id)?.displayName || principal.id;
      const savedReq = this.store.saveDocWriteRequest({
        id: requestId,
        threadId,
        ...(activeJob ? { jobId: activeJob.id } : {}),
        ...(activeJob?.batchId ? { batchId: activeJob.batchId } : {}),
        requestedByPrincipalId: principal.id,
        mode: modeRaw,
        ...(docId ? { docId } : {}),
        ...(resolvedTargetUrl ? { targetUrl: resolvedTargetUrl } : {}),
        ...(folderToken ? { folderToken } : {}),
        title: effectiveTitle,
        markdownContent,
        ...(expectedRevisionId !== undefined
          ? { expectedRevisionId }
          : existingDoc?.remoteRevision !== undefined
            ? { expectedRevisionId: existingDoc.remoteRevision }
            : {}),
        visibilityScope,
        ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
        ...(purpose ? { purpose } : {}),
        status: "pending_owner",
        createdAt: now,
        updatedAt: now,
      });

      const modeLabel =
        modeRaw === "create" ? "新建飞书文档" : modeRaw === "replace" ? "覆写已有飞书文档" : "向飞书文档追加内容";
      const confirmCard: OutboundCardSpec = {
        title: `云文档写回确认 · ${effectiveTitle}`,
        tone: "orange",
        markdownBody: [
          `**操作类型**：${modeLabel}`,
          savedReq.targetUrl ? `**目标链接**：${savedReq.targetUrl}` : "",
          savedReq.expectedRevisionId !== undefined
            ? `**乐观锁版本**：rev.${savedReq.expectedRevisionId}`
            : "",
          `**来源会话**：\`${threadId}\`（发起人：${requesterDisplay} / ${principal.role}）`,
          `**正文预览**（共 ${markdownContent.length} 字）：\n> ${markdownContent.replace(/\s+/g, " ").slice(0, 260)}`,
        ]
          .filter(Boolean)
          .join("\n"),
        buttons: [
          {
            label: "确认写回飞书",
            style: "primary",
            actionName: "doc_write_decision",
            value: { requestId, decision: "approve" },
          },
          {
            label: "拒绝写回",
            style: "danger",
            actionName: "doc_write_decision",
            value: { requestId, decision: "reject" },
          },
        ],
      };

      const notified = await this.notifyOwnerAlert({
        originChannelId:
          activeJob?.originChannelId ||
          this.store.getPublishedPolicy().bundle.operatorGuidance.ownerPrimaryAlertChannelId ||
          DEFAULT_FEISHU_CHANNEL_ID,
        title: confirmCard.title,
        body: confirmCard.markdownBody,
        card: confirmCard,
        jobId: activeJob?.id ?? requestId,
      });

      if (activeJob?.batchId) {
        this.store.appendTraceStep({
          batchId: activeJob.batchId,
          stage: "agent_exec",
          status: "waiting",
          summary: `工作 Agent 请求写回飞书文档《${effectiveTitle}》（${modeLabel}），已等待主人确认（${requestId}）。`,
          detail: {
            requestId,
            mode: modeRaw,
            docId,
            targetUrl: savedReq.targetUrl,
            notifiedChannelId: notified?.channelId,
          },
        });
      }
      this.notifyChanged();

      return {
        status: "pending_owner",
        requestId,
        notifiedOwnerChannel: notified?.channelId,
        message: "该文档写回需要主人确认，已生成确认单并推送主人（也可在桌面端「知识库」Tab 审批）。",
      };
    }

    throw new Error(`未知的 Operator Bridge 工具：${name}`);
  }

  private assertImChannelReadyForOutbound(channelId: string): IMChannelPublicRecord {
    const channel = this.store.getChannelPublic(channelId);
    if (!channel) {
      throw new Error(`未找到 IM 通道配置：${channelId}，请先在 Mori 飞书设置中保存配置。`);
    }
    if (channel.platform === "feishu") {
      const cfg = normalizeFeishuChannelConfig(channel.config);
      if (cfg.processingMode === "observe_only") {
        throw new Error(
          "飞书通道当前处于「仅观察模式」，禁止主动发送、更新或撤回消息；请先在 Mori 飞书设置中切换为「自动处理模式」。",
        );
      }
      if (!this.registry.get(channelId)) {
        this.registerFeishuAdapterFromStore(channelId, cfg);
      }
    }
    if (!this.registry.get(channelId)) {
      throw new Error(`IM 通道 ${channelId} 尚未启用或未连接。`);
    }
    return channel;
  }

  canSendFeishuNotification(channelId: string): boolean {
    const channel = this.store.getChannelPublic(channelId);
    if (!channel || channel.platform !== "feishu" || !channel.enabled || !channel.hasSecret) {
      return false;
    }
    const cfg = normalizeFeishuChannelConfig(channel.config);
    if (cfg.processingMode === "observe_only") return false;
    return Boolean(cfg.appId);
  }

  /** Derive every occurrence destination from the currently authorized immutable
   * original subscription; never from model text or currently selected room. */
  verifyScheduledReplySubscription(id:string,item:Pick<MoriScheduledDelivery,"itemId"|"topicId"|"specRevision">,auth:TopicAuthority):
    {subscription:TopicReplySubscription;address:ChannelAddress;platformUserId:string} {
    if(!auth.isOwner||!this.verifyTopicAuthority(auth))throw Error("原回报权限已失效");
    const work=this.store.topics.getCurrentWorkItem(item.itemId,auth);
    if(!work||work.topicId!==item.topicId||work.specRevision!==item.specRevision||work.businessState==="cancelled")
      throw Error("原定时事项的目标版本已变化");
    const sub=this.store.topics.getReplySubscription(id,auth),scope=this.store.topics.getScope(auth.scopeId);
    if(sub.itemId!==item.itemId||sub.topicId!==item.topicId||sub.address.platform!=="feishu"||
      !scope||scope.platform!=="feishu"||!sub.address.replyToMessageId||sub.address.channelId!==scope.channelId||
      sub.address.chatId!==scope.chatId||sub.address.threadKey!==scope.threadKey)
      throw Error("原通知订阅或话题地址不可核验");
    const original=this.store.findInboundEventByPlatformMessageId(scope.channelId,sub.address.replyToMessageId);
    const receipt=original&&this.store.inbox.getBySourceRef(original.id);
    const principal=original&&this.store.findPrincipalByIdentity(scope.channelId,original.senderPlatformId);
    if(!original||!receipt||!principal||original.rawMeta.senderType!=="user"||original.chatId!==scope.chatId||
      receipt.key!==sub.requestRef||receipt.scopeId!==auth.scopeId||receipt.principalId!==auth.principalId||
      receipt.authorityVersion!==auth.authorityVersion||receipt.recalledAt!==undefined||
      ["rejected","cancelled","unknown"].includes(receipt.state)||principal.id!==auth.principalId||
      (sub.address.mentionPlatformUserId&&sub.address.mentionPlatformUserId!==original.senderPlatformId)||
      (scope.threadKey!=="main"&&original.threadKey!==scope.threadKey))
      throw Error("原订阅请求人、消息或回报地址已失效");
    return {subscription:sub,address:{platform:"feishu",channelId:scope.channelId,chatId:scope.chatId,
      chatType:scope.chatType==="group"?"group":"direct",threadKey:scope.threadKey,inThread:scope.threadKey!=="main",
      replyToMessageId:sub.address.replyToMessageId},platformUserId:original.senderPlatformId};
  }
  async sendScheduledReport(delivery:MoriScheduledDelivery,auth:TopicAuthority,text:string,kind:"report"|"failure"="report") {
    if(!text.trim()||!delivery.occurrenceKey||!delivery.subscriptionIds.includes(delivery.primarySubscriptionId))
      throw Error("原定时回报意图无效");
    if(/\b(?:S-[a-f\d]{12}|W-\d{3,}|(?:wi|topic|scope|action|reply|share|subscription|lease|smsg|worker|execution|attempt)_[a-f\d-]{12,})\b/i.test(text))
      throw Error("回报须使用事项自然名称，不能发送内部编号。");
    const destinations=[];
    const deliveredEarlier:import("../shared/im-operator").OutboxRecord[]=[];
    for(const id of [...new Set(delivery.subscriptionIds)]){
      try{
        const verified=this.verifyScheduledReplySubscription(id,delivery,auth);
        const opts:OutboundSendOptions={replyInThread:verified.address.inThread===true};
        if(verified.address.chatType==="group")opts.mentions=[{platformUserId:verified.platformUserId}];
        const intentKey=createHash("sha256").update(JSON.stringify(["work-followup",delivery.itemId,delivery.occurrenceKey,id,kind])).digest("hex");
        if(kind==="failure"){
          const reportKey=createHash("sha256").update(JSON.stringify(["work-followup",delivery.itemId,delivery.occurrenceKey,id,"report"])).digest("hex");
          const previous=this.store.findOutboxByIntent(verified.address.channelId,reportKey);
          if(previous?.status==="sent"&&previous.messageId){deliveredEarlier.push(previous);continue;}
        }
        destinations.push({channelId:verified.address.channelId,opType:"send_message" as const,intentKey,
          payload:{address:verified.address,text,opts,sourceKey:verified.address.replyToMessageId,authority:auth,
            scheduledDelivery:delivery,replySubscriptionId:id,reportKind:kind}});
      }catch(error){this.deps.reportError?.(error);}
    }
    // Persist ALL authorized destinations before the first network request.
    // Duplicate occurrence + subscription is one intent independent of runtime generations.
    const intents=this.store.enqueueOutboxBatch(destinations);
    const results=[...deliveredEarlier,...await Promise.all(intents.map(intent=>this.outboxWorker.deliverIntent(intent.id).catch(error=>{
      this.deps.reportError?.(error);return this.store.getOutboxRecord(intent.id);
    })))];
    const primary=results.find(r=>r?.payload.replySubscriptionId===delivery.primarySubscriptionId);
    this.notifyChanged();
    if(primary?.status!=="sent"||!primary.messageId)
      throw Error("原定时通知尚无确认送达回执，其他原订阅按各自实际回执核对，不重做事项。");
    return {sent:true,messageId:primary.messageId,chatId:(primary.payload.address as ChannelAddress).chatId,
      replyToMessageId:(primary.payload.address as ChannelAddress).replyToMessageId,
      channelId:primary.channelId,deliveries:{sent:results.filter(r=>r?.status==="sent").length,
        pending:results.filter(r=>r?.status==="pending"||r?.status==="sending").length,
        unknown:results.filter(r=>r?.status==="unknown").length,
        failed:delivery.subscriptionIds.length-results.filter(r=>r&&r.status!=="failed").length}};
  }

  listTopicShareApprovals():TopicShareCandidateView[] {
    if(this.assistantKind!=="work")return [];
    return this.topicShares.listTopicShareApprovals();
  }
  approveTopicShare(candidateId:string):TopicShareGrant {
    if(this.assistantKind!=="work")throw new Error("个人助理不启用跨群事项摘要共享。");
    return this.topicShares.approveTopicShare(candidateId);
  }
  async sendApprovedTopicShare(id:string):Promise<{sent:boolean;messageId?:string;state:string}> {
    const share=this.topicShares.getLiveShare(id);
    if(share.state==="unknown")return {sent:false,state:"unknown"};
    if(share.state==="sent"){
      const receipt=share.receipt as {messageId?:string}|undefined;
      return receipt?.messageId?{sent:true,messageId:receipt.messageId,state:"sent"}:{sent:false,state:"unknown"};
    }
    const a=share.targetAddress;
    const address:ChannelAddress={platform:"feishu",channelId:a.channelId,chatType:"group",chatId:a.chatId,threadKey:a.threadKey,
      ...(a.replyToMessageId?{replyToMessageId:a.replyToMessageId}:{}),inThread:a.replyInThread===true};
    const intentKey=createHash("sha256").update(JSON.stringify(["topic-share",share.id])).digest("hex");
    const record=this.store.enqueueOutbox({channelId:a.channelId,opType:"send_message",intentKey,
      payload:{address,text:share.approvedSummary,opts:{replyInThread:a.replyInThread===true},authority:share.targetAuthority,
        sourceKey:a.replyToMessageId,topicShareGrantId:share.id}});
    const result=await this.outboxWorker.deliverIntent(record.id);
    if(result?.status==="sent"&&result.messageId){
      this.store.topics.recordTopicShareDelivery(id,"sent",{messageId:result.messageId});
      this.notifyChanged();
      return {sent:true,state:"sent",messageId:result.messageId};
    }
    if(result?.status==="unknown"){
      this.store.topics.recordTopicShareDelivery(id,"unknown",{outboxId:record.id,state:"unknown"});
      this.notifyChanged();
      return {sent:false,state:"unknown"};
    }
    this.notifyChanged();
    return {sent:false,state:result?.status??"pending"};
  }
  async approveAndSendTopicShare(candidateId:string):Promise<{sent:boolean;messageId?:string;state:string}> {
    return this.sendApprovedTopicShare(this.approveTopicShare(candidateId).id);
  }
  /** Attach shared identity only to the group-visible original human quote, never
   * a cross-group reference, requested internal ID, or another audience's context. */
  grantTopicForVerifiedGroupQuote(message:NormalizedInboundMessage,auth:TopicAuthority):TopicRecord|undefined {
    if(message.platform!=="feishu"||message.address.chatType!=="group"||
      message.senderType==="app"||message.senderType==="unknown"||!this.verifyTopicAuthority(auth))return;
    const parentId=typeof message.rawMeta.parentId==="string"?message.rawMeta.parentId:undefined;
    if(!parentId)return;
    const row=this.store.findInboundEventByPlatformMessageId(message.channelId,parentId);
    const receipt=row&&this.store.inbox.getBySourceRef(row.id);
    if(!row||!receipt||row.chatId!==message.address.chatId||row.rawMeta.senderType!=="user"||
      receipt.scopeId!==auth.scopeId||receipt.recalledAt!==undefined||["rejected","cancelled","unknown"].includes(receipt.state))return;
    const origin=this.store.findPrincipalByIdentity(row.channelId,row.senderPlatformId);
    if(!origin||origin.id!==receipt.principalId||this.topicPrincipalVersion(origin,row.channelId)!==receipt.authorityVersion)return;
    return this.store.topics.grantTopicForGroupReference(receipt.key,auth);
  }

  private async sendViaOutbox(address:ChannelAddress,op:"send_message"|"send_card"|"send_image"|"send_file"|"send_direct",data:{text?:string;card?:OutboundCardSpec;image?:{path?:string;url?:string};file?:{path:string;fileName?:string};platformUserId?:string},
    opts:OutboundSendOptions, sourceKey:string, authority?:TopicAuthority, fixedAction=false,originalReplyRef?:string,originalReplyVersion?:number,resultIntentKey?:string):Promise<{messageId:string;imageKey?:string;fileKey?:string;fileName?:string}> {
    const local=data.file?.path??data.image?.path;
    let attachmentSha256:string|undefined;
    if(local){
      try{attachmentSha256=createHash("sha256").update(fs.readFileSync(local)).digest("hex");}
      catch(error){throw markFeishuReplyNotDispatched(new Error("无法核验发送附件："+String(error)));}
    }
    if(authority && [sourceKey,address.replyToMessageId].some(id=>typeof id==="string"&&this.store.inbox.outboundHeld(authority.scopeId,authority.principalId,id)))
      throw markFeishuReplyNotDispatched(new Error("原请求人已暂停尚未发送的内容，请重新确认。"));
    const payload={address,...data,opts,sourceKey,...(attachmentSha256?{attachmentSha256}:{}),...(authority?{authority}:{}),
      ...(originalReplyRef?{originalReplyRef}:{}),...(originalReplyVersion!==undefined?{originalReplyVersion}:{}),...(resultIntentKey?{resultIntentKey}:{})};
    const intentKey=createHash("sha256").update(JSON.stringify(resultIntentKey?[sourceKey,op,address,resultIntentKey]:fixedAction?[sourceKey,op,address]:[sourceKey,op,address,data,opts])).digest("hex");
    const queued=this.store.enqueueOutbox({channelId:address.channelId,opType:op,payload,intentKey});
    const receipt=await this.outboxWorker.deliverIntent(queued.id);
    if(receipt?.status!=="sent"||!receipt.messageId){
      // Even a queued send has a durable delivery intent; callers must not
      // compensate by sending another message via direct adapter.
      throw new Error(receipt?.status==="unknown"?"发送状态待核对，请勿重复发送":receipt?.status==="failed"?
        `原地址发送失败：${receipt.lastError??""}`:"发送意图已入队，尚无平台送达回执"+(receipt?.lastError?`：${receipt.lastError}`:""));
    }
    return {messageId:receipt.messageId,
      ...(typeof receipt.receipt?.imageKey==="string"?{imageKey:receipt.receipt.imageKey}:{}),
      ...(typeof receipt.receipt?.fileKey==="string"?{fileKey:receipt.receipt.fileKey}:{}),
      ...(typeof receipt.receipt?.fileName==="string"?{fileName:receipt.receipt.fileName}:{}),
    };
  }
  private authorityFromImMeta(meta?:MoriAssistantImMessageMeta):TopicAuthority|undefined {
    if(!meta?.channelId||!meta.chatId||!meta.senderPlatformId)return;
    const principal=this.store.findPrincipalByIdentity(meta.channelId,meta.senderPlatformId);
    if(!principal)return;
    const event=meta.platformMessageId?this.store.findInboundEventByPlatformMessageId(meta.channelId,meta.platformMessageId):undefined;
    if(meta.platform!=="feishu"&&meta.platform!=="wechat")return;
    const platform=meta.platform;
    const threadKey=event?.threadKey??meta.chatId;
    const eventTenantKey=event?.rawMeta.eventTenantKey;
    const authority=this.topicAuthority({
      platform,channelId:meta.channelId,platformEventId:meta.platformMessageId??threadKey,
      platformMessageId:meta.platformMessageId??threadKey,senderPlatformId:meta.senderPlatformId,mentionedBot:true,text:"",attachments:[],
      occurredAt:nowIso(),rawMeta:{...(typeof eventTenantKey==="string"?{eventTenantKey}:{})},
      address:{platform,channelId:meta.channelId,chatType:meta.chatType,chatId:meta.chatId,threadKey,inThread:meta.inThread===true},
    },principal);
    return this.verifyTopicAuthority(authority)?authority:undefined;
  }
  private verifyOriginalReplyReceipt(ref:string,auth:TopicAuthority,address:ChannelAddress,expectedVersion?:number):boolean {
    const receipt=this.store.inbox.get(ref),event=receipt&&this.store.inboundEvent(receipt.sourceRef);
    const principal=event&&this.store.findPrincipalByIdentity(event.channelId,event.senderPlatformId);
    const scope=this.store.topics.getScope(auth.scopeId);
    return Boolean(receipt&&event&&scope&&principal&&receipt.identity.platform==="feishu"&&
      event.rawMeta.senderType==="user"&&receipt.scopeId===auth.scopeId&&receipt.principalId===auth.principalId&&
      receipt.authorityVersion===auth.authorityVersion&&receipt.recalledAt===undefined&&
      (expectedVersion===undefined||receipt.contentVersion===expectedVersion)&&
      !["rejected","cancelled","unknown"].includes(receipt.state)&&principal.id===auth.principalId&&
      event.channelId===address.channelId&&event.chatId===address.chatId&&event.chatType===address.chatType&&
      event.platformMessageId===address.replyToMessageId&&scope.channelId===address.channelId&&scope.chatId===address.chatId&&
      Boolean(address.inThread)===(scope.threadKey!=="main")&&
      (scope.threadKey==="main"||event.threadKey===scope.threadKey)&&this.verifyTopicAuthority(auth));
  }

  async sendFeishuScheduledNotification(
    target: MoriScheduledFeishuTarget,
    text: string,
    sourceKey?:string,
  ): Promise<{ messageId?: string }> {
    // Old schedule metadata is not a permission grant. Prove the original
    // human request and its exact address from the durable receipt before
    // producing any effect; missing/uncertain legacy origin stays pending.
    this.assertImChannelReadyForOutbound(target.channelId);
    const origin=target.replyToMessageId?this.store.findInboundEventByPlatformMessageId(target.channelId,target.replyToMessageId):undefined;
    const receipt=origin&&this.store.inbox.getBySourceRef(origin.id);
    const principal=origin&&this.store.findPrincipalByIdentity(target.channelId,origin.senderPlatformId);
    if(!origin||!receipt||!principal||origin.senderPlatformId!==target.mentionPlatformUserId||
      origin.chatId!==target.chatId||origin.chatType!==target.chatType||origin.rawMeta.senderType!=="user"||
      Boolean(origin.rawMeta.inThread||origin.rawMeta.threadId)!==Boolean(target.replyInThread))
      throw Error("无法核验原通知受众及请求人授权，未发送。");
    const address:ChannelAddress={channelId:origin.channelId,platform:"feishu",chatType:origin.chatType,chatId:origin.chatId,
      threadKey:origin.threadKey,replyToMessageId:origin.platformMessageId,inThread:target.replyInThread===true,
      ...(typeof origin.rawMeta.platformThreadId==="string"?{platformThreadId:origin.rawMeta.platformThreadId}:{})};
    const authority=this.topicAuthority({platform:"feishu",channelId:origin.channelId,
      platformEventId:origin.platformEventId,platformMessageId:origin.platformMessageId,senderType:"user",
      senderPlatformId:origin.senderPlatformId,text:"",attachments:[],mentionedBot:true,occurredAt:origin.receivedAt,
      rawMeta:origin.rawMeta,address},principal);
    if(!this.verifyOriginalReplyReceipt(receipt.key,authority,address))
      throw Error("无法核验原通知受众及请求人授权，未发送。");
    const mentions:OutboundMention[]=target.chatType==="group"?[{
      platformUserId:origin.senderPlatformId,...(target.mentionDisplayName?{displayName:target.mentionDisplayName}:{})
    }]:[];
    return this.sendViaOutbox(address,"send_message",{text},{replyInThread:address.inThread===true,
      ...(mentions.length?{mentions}:{})},sourceKey??`legacy-original:${receipt.key}`,authority,Boolean(sourceKey),receipt.key);
  }

  private parseMoriImMentions(raw: unknown, channelId: string): OutboundMention[] {
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const principals = this.store.listPrincipals();
    const mentions: OutboundMention[] = [];
    for (const item of raw) {
      if (item === "all") {
        mentions.push({ all: true });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (obj.all === true) {
        mentions.push({ all: true });
        continue;
      }
      const principalId = typeof obj.principalId === "string" ? obj.principalId.trim() : "";
      let platformUserId = typeof obj.platformUserId === "string" ? obj.platformUserId.trim() : "";
      let displayName = typeof obj.displayName === "string" ? obj.displayName.trim() : "";

      if (principalId && !platformUserId) {
        const principal = principals.find((p) => p.id === principalId);
        const ident = principal?.identities.find((i) => i.channelId === channelId);
        if (!ident) {
          throw new Error(`无法 @提及成员 ${principalId}：未找到该成员在通道 ${channelId} 下的平台账号 ID。`);
        }
        platformUserId = ident.platformUserId;
        if (!displayName) displayName = principal?.displayName || ident.rawName;
      } else if (platformUserId && !displayName) {
        const ownerMatch = this.store.findPrincipalByIdentity(channelId, platformUserId);
        if (ownerMatch?.displayName) displayName = ownerMatch.displayName;
      }

      if (!platformUserId) {
        throw new Error("mentions 中的非全员项必须提供 platformUserId 或 principalId。");
      }
      mentions.push({
        platformUserId,
        ...(displayName ? { displayName } : {}),
      });
    }
    return mentions;
  }

  private parseMoriImUrgentRecipients(raw: unknown, channelId: string): string[] {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new Error("发送加急消息失败：recipients 不能为空，至少需要指定 1 位目标用户。");
    }
    const principals = this.store.listPrincipals();
    const userIds: string[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (item === "all") {
        throw new Error("飞书加急不支持直接指定全员，请先用 mori_im_list_members 查询具体成员后传入 platformUserId 或 principalId。");
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("发送加急消息失败：recipients 中的每一项必须是包含 platformUserId 或 principalId 的对象。");
      }
      const obj = item as Record<string, unknown>;
      if (obj.all === true) {
        throw new Error("飞书加急不支持直接指定全员，请先用 mori_im_list_members 查询具体成员后传入 platformUserId 或 principalId。");
      }
      const principalId = typeof obj.principalId === "string" ? obj.principalId.trim() : "";
      let platformUserId = typeof obj.platformUserId === "string" ? obj.platformUserId.trim() : "";
      if (principalId && !platformUserId) {
        const principal = principals.find((p) => p.id === principalId);
        const ident = principal?.identities.find((i) => i.channelId === channelId);
        if (!ident) {
          throw new Error(`无法加急成员 ${principalId}：未找到该成员在通道 ${channelId} 下的平台账号 ID。`);
        }
        platformUserId = ident.platformUserId.trim();
      }
      if (!platformUserId) {
        throw new Error("发送加急消息失败：recipients 中的每一项必须提供 platformUserId 或 principalId。");
      }
      if (!seen.has(platformUserId)) {
        seen.add(platformUserId);
        userIds.push(platformUserId);
      }
    }
    if (userIds.length === 0) {
      throw new Error("发送加急消息失败：至少需要指定 1 位有效的目标用户。");
    }
    if (userIds.length > 200) {
      throw new Error("发送加急消息失败：单次加急目标用户数不能超过 200 人。");
    }
    return userIds;
  }

  private parseMoriCardTone(raw: unknown): OutboundCardTone {
    if (raw === "blue" || raw === "green" || raw === "orange" || raw === "red" || raw === "grey") {
      return raw;
    }
    return "blue";
  }

  private parseMoriCardButtons(raw: unknown): OutboundCardButton[] {
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const buttons: OutboundCardButton[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      const actionName = typeof obj.actionName === "string" ? obj.actionName.trim() : "";
      if (!label || !actionName) continue;
      const style =
        obj.style === "primary" || obj.style === "danger" || obj.style === "default"
          ? obj.style
          : "default";
      const value =
        obj.value && typeof obj.value === "object" && !Array.isArray(obj.value)
          ? (obj.value as Record<string, unknown>)
          : {};
      buttons.push({ label, style, actionName, value });
    }
    return buttons;
  }

  saveMemory(caller: MemoryCaller, input: OperatorSaveMemoryInput): { record: OperatorMemoryRecord } {
    const res = this.memory.saveMemory(caller, input);
    this.notifyChanged();
    return res;
  }

  deleteMemory(caller: MemoryCaller, id: string): boolean {
    const ok = this.memory.deleteMemory(caller, id);
    if (ok) this.notifyChanged();
    return ok;
  }

  mergeMemories(
    caller: MemoryCaller,
    input: OperatorMergeMemoriesInput,
  ): { record: OperatorMemoryRecord; removedIds: string[] } {
    const res = this.memory.mergeMemories(caller, input);
    this.notifyChanged();
    return res;
  }

  listMemoryProposals(status?: MemoryProposalStatus, limit = 80): OperatorMemoryProposalRecord[] {
    return this.store.listMemoryProposals({ ...(status ? { status } : {}), limit });
  }

  async submitMemoryProposalAndNotifyOwner(
    caller: MemoryCaller,
    input: OperatorSubmitMemoryProposalInput & { originChannelId?: string },
  ): Promise<{
    proposal: OperatorMemoryProposalRecord;
    autoArchived: boolean;
    savedMemory?: OperatorMemoryRecord;
  }> {
    const outcome = this.memory.submitMemoryProposal(caller, input);
    if (!outcome.autoArchived) {
      const originChannelId =
        input.originChannelId ||
        this.store.getPublishedPolicy().bundle.operatorGuidance.ownerPrimaryAlertChannelId ||
        DEFAULT_FEISHU_CHANNEL_ID;
      const projectName = input.projectPath
        ? this.store.getProjectProfile(input.projectPath)?.displayName ||
          path.basename(input.projectPath)
        : "全局";
      const title = outcome.proposal.proposalKind === "sensitive_policy"
        ? `敏感记忆提议待审批 · ${outcome.proposal.title}`
        : `成员记忆提议待审批 · ${outcome.proposal.title}`;
      const cardBody = [
        `**提议编号**：\`${outcome.proposal.id}\``,
        `**来源**：${projectName}${input.sourceThreadId ? `（会话 \`${input.sourceThreadId}\`）` : ""}`,
        `**类型 / 可见域**：\`${outcome.proposal.type}\` / \`${outcome.proposal.visibilityScope}\``,
        outcome.proposal.sensitivityReason
          ? `**需确认原因**：${outcome.proposal.sensitivityReason}`
          : "",
        `**标题**：${outcome.proposal.title}`,
        `**内容**：\n${outcome.proposal.content}`,
      ]
        .filter(Boolean)
        .join("\n");
      await this.notifyOwnerAlert({
        originChannelId,
        title,
        body: cardBody,
        card: {
          title,
          tone: "orange",
          markdownBody: cardBody,
          buttons: [
            {
              label: "批准入库",
              style: "primary",
              actionName: "memory_proposal_decision",
              value: { proposalId: outcome.proposal.id, action: "approve" },
            },
            {
              label: "拒绝",
              style: "danger",
              actionName: "memory_proposal_decision",
              value: { proposalId: outcome.proposal.id, action: "reject" },
            },
          ],
        },
        jobId: outcome.proposal.id,
      });
    }
    this.notifyChanged();
    return outcome;
  }

  resolveMemoryProposal(
    caller: MemoryCaller,
    input: OperatorResolveMemoryProposalInput,
  ): { proposal: OperatorMemoryProposalRecord; savedMemory?: OperatorMemoryRecord } {
    const res = this.memory.resolveMemoryProposal(caller, input);
    this.notifyChanged();
    return res;
  }

  async saveMem0Settings(input: SaveMem0SettingsInput): Promise<void> {
    try {
      await this.store.mem0.configure(input);
      this.knowledge.vectors.settingsChanged();
      await this.store.mem0.syncPending();
    } finally {
      this.notifyChanged();
    }
  }

  async recallDynamicMemoriesForOwner(query: string): Promise<TriageState["recalledMemories"]> {
    return this.memory.recallForTriage(OWNER_PRINCIPAL_ID, query);
  }

  async executeMoriMemoryTool(
    caller: MemoryCaller,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const str = (key: string): string => (typeof args[key] === "string" ? args[key].trim() : "");
    const bool = (key: string): boolean | undefined =>
      typeof args[key] === "boolean" ? args[key] : undefined;
    const num = (key: string): number | undefined =>
      typeof args[key] === "number" && Number.isFinite(args[key]) ? args[key] : undefined;
    // Reject before looking up a target ID, including when it does not exist.
    if (name === "mori_memory_add" || name === "mori_memory_replace" || name === "mori_memory_remove") {
      this.memory.requireOwner(caller);
    }

    const type = args.type;
    if (type !== undefined && !isMemoryType(type)) throw new Error("无效的记忆类型。");
    if (name === "mori_memory_search") {
      const projectPath = str("projectPath");
      const hits = await this.memory.search(caller, str("query"), {
        ...(type ? { type } : {}),
        ...(projectPath ? { projectPath } : {}),
        limit: Math.round(num("limit") ?? 12),
      });
      return { count: hits.length, memories: hits };
    }

    if (name === "mori_memory_add") {
      if (!type) throw new Error("请指定 fact、preference、event 或 lesson。");
      const rawScope = str("visibilityScope");
      const visibilityScope: MemoryVisibilityScope =
        rawScope === "project_shared" || rawScope === "external_safe" || rawScope === "owner_only"
          ? rawScope
          : "owner_only";
      const title = str("title");
      const content = str("content");
      const projectPath = str("projectPath") || undefined;
      const subjectPrincipalId = str("subjectPrincipalId") || undefined;
      const pinned = bool("pinned") ?? false;
      const importance = num("importance") ?? 3;
      const result = this.saveMemory(caller, {
        type,
        visibilityScope,
        ...(projectPath ? { projectPath } : {}),
        ...(subjectPrincipalId ? { subjectPrincipalId } : {}),
        title,
        content,
        pinned,
        importance,
      });
      return {
        saved: true,
        memory: result.record,
        indexing: this.store.mem0.configured ? "queued" : "unconfigured",
      };
    }

    if (name === "mori_memory_replace") {
      const id = str("id");
      if (!id) throw new Error("更新记忆失败：id 不能为空。");
      const existing = this.store.getMemory(id);
      if (!existing) throw new Error(`未找到要更新的记忆条目：${id}`);
      const rawScope = str("visibilityScope");
      const visibilityScope: MemoryVisibilityScope =
        rawScope === "owner_only" || rawScope === "project_shared" || rawScope === "external_safe"
          ? rawScope
          : existing.visibilityScope;
      const hasProjectArg = typeof args.projectPath === "string";
      const nextProjectPath = hasProjectArg
        ? (args.projectPath as string).trim() || null
        : existing.projectPath ?? null;
      const hasSubjectArg = typeof args.subjectPrincipalId === "string";
      const nextSubjectId = hasSubjectArg
        ? (args.subjectPrincipalId as string).trim() || null
        : existing.subjectPrincipalId ?? null;
      const result = this.saveMemory(caller, {
        id,
        type: type ?? existing.type,
        visibilityScope,
        projectPath: nextProjectPath,
        subjectPrincipalId: nextSubjectId,
        title: str("title") || existing.title,
        content: str("content") || existing.content,
        pinned: bool("pinned") ?? existing.pinned,
        importance: num("importance") ?? existing.importance,
      });
      return {
        replaced: true,
        memory: result.record,
        indexing: this.store.mem0.configured ? "queued" : "unconfigured",
      };
    }

    if (name === "mori_memory_remove") {
      const id = str("id");
      if (!id) throw new Error("删除记忆失败：id 不能为空。");
      const deleted = this.deleteMemory(caller, id);
      if (!deleted) {
        throw new Error(`未找到要删除的记忆条目：${id}`);
      }
      return { deleted: true, id };
    }

    if (name === "mori_session_search") {
      const query = str("query");
      if (!query) throw new Error("检索历史会话失败：query 不能为空。");
      const projectPath = str("projectPath") || undefined;
      const limit = Math.max(1, Math.min(20, Math.round(num("limit") ?? 8)));
      const hits = this.memory.searchConversationHistoryForPrincipal(caller, query, {
        ...(projectPath ? { projectPath } : {}),
        limit,
      });
      return {
        engine: "conversation_v2_fts5",
        count: hits.length,
        hits,
      };
    }

    throw new Error(`未知的记忆工具：${name}`);
  }

  private resolveStatelessChatRoute(policy: OperatorPolicyBundle): AnthropicProxyRoute {
    const chat = this.deps.resolveAuxiliaryChatRoute?.(policy);
    if (!chat) throw new Error("未配置同事接待模型，请在工作流设置中选择默认辅助模型。");
    return chat;
  }

  private describeExternalChatModel(policy: OperatorPolicyBundle) {
    try {
      if (this.deps.configuredAssistantModel) return { modelId: this.deps.configuredAssistantModel() };
      return { modelId: this.resolveStatelessChatRoute(policy).modelId };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  async searchMemories(input: OperatorSearchMemoriesInput): Promise<OperatorMemoryRecord[]> {
    return this.memory.search(input.principalId ?? OWNER_PRINCIPAL_ID, input.query, input);
  }

  private resolveFeishuSenderName(channelId: string, platformUserId: string): string | undefined {
    const trimmedId = platformUserId.trim();
    if (!trimmedId) return undefined;
    const principal = this.store.findPrincipalByIdentity(channelId, trimmedId);
    const name = principal?.displayName?.trim();
    return name && name !== trimmedId ? name : undefined;
  }

  /** Stable Topic scope for an authenticated requester; the group main timeline is
   * one scope even when the platform generates a different message/root ID.
   */
  topicAuthority(message: NormalizedInboundMessage, principal: PrincipalRecord): TopicAuthority {
    const authorityVersion=this.topicPrincipalVersion(principal,message.channelId);
    const scope=this.store.topics.resolveScope({platform:message.platform,channelId:message.channelId,
      chatId:message.address.chatId,threadKey:message.address.inThread ? (message.address.platformThreadId??message.address.threadKey) : "main",
      chatType:message.address.chatType,principalId:principal.id,authorityVersion,
      ...(typeof message.rawMeta.eventTenantKey==="string" ? {tenantKey:message.rawMeta.eventTenantKey}:{}),
    });
    return {scopeId:scope.id,principalId:principal.id,authorityVersion,
      contextFingerprint:createHash("sha256").update(JSON.stringify([scope.id,principal.id,authorityVersion])).digest("hex"),
      ...(principal.role==="owner"?{isOwner:true}:{}),
    };
  }
  private topicPrincipalVersion(principal:PrincipalRecord,channelId:string):string {
    return createHash("sha256").update(JSON.stringify([
      principal.id,principal.role,[...principal.allowedProjects].sort(),[...principal.allowedDocScopes].sort(),
      principal.identities.map(i=>[i.channelId,i.platformUserId,i.tenantKey??null,i.sourceChatIds.slice().sort()]).sort(),
      this.store.getPublishedPolicy().revision,this.store.getChannelPublic(channelId)?.config??null,
    ])).digest("hex");
  }
  verifyTopicAuthority(auth:TopicAuthority):boolean {
    if(!this.store.topics.verifyAuthority(auth))return false;
    const scope=this.store.topics.getScope(auth.scopeId);
    if(!scope)return false;
    const principal=this.store.getPrincipal(auth.principalId);
    if(!principal)return false;
    if(scope.platform==="desktop"||scope.platform==="wechat")return principal.role==="owner" && auth.isOwner===true;
    if(scope.platform!=="feishu")return false;
    const channel=this.store.getChannelPublic(scope.channelId);
    if(!channel||!channel.enabled||!principal.identities.some(i=>i.channelId===scope.channelId))return false;
    const cfg=normalizeFeishuChannelConfig(channel.config);
    if(cfg.processingMode!=="active")return false;
    if(scope.chatType==="group"&&cfg.groupScopeMode==="allowlist"&&!cfg.allowedChatIds.includes(scope.chatId))return false;
    if(scope.chatType==="direct"&&(cfg.directMessageMode==="disabled"||(cfg.directMessageMode==="owner_only"&&principal.role!=="owner")))return false;
    const v=this.topicPrincipalVersion(principal,scope.channelId);
    return v===auth.authorityVersion&&auth.contextFingerprint===createHash("sha256").update(JSON.stringify([scope.id,principal.id,v])).digest("hex");
  }
  private applyExactSendHold(message:NormalizedInboundMessage,auth:TopicAuthority,controlKey:string):boolean {
    if(message.platform!=="feishu"||message.senderType==="app"||message.senderType==="unknown"||
      !/^(?:(?:先|暂时)(?:别|不要)(?:发|发送)(?:了|出去)?|暂停发送|停止发送)[。！!，,\s]*$/u.test(message.text.trim())||!this.verifyTopicAuthority(auth))return false;
    const parentId=typeof message.rawMeta.parentId==="string"?message.rawMeta.parentId.trim():"";
    if(!parentId||parentId===message.platformMessageId)return false;
    const original=this.store.findInboundEventByPlatformMessageId(message.channelId,parentId);
    const request=original&&this.store.inbox.getBySourceRef(original.id);
    const control=this.store.inbox.get(controlKey);
    if(!original||!request||!control||control.scopeId!==auth.scopeId||control.principalId!==auth.principalId||control.recalledAt!==undefined||control.state==="cancelled"||control.state==="rejected"||
      original.chatId!==message.address.chatId||request.scopeId!==auth.scopeId||request.principalId!==auth.principalId||
      request.authorityVersion!==auth.authorityVersion||original.senderPlatformId!==message.senderPlatformId||
      request.recalledAt!==undefined||["rejected","cancelled"].includes(request.state))return false;
    this.store.inbox.holdOutbound(auth.scopeId,auth.principalId,parentId,controlKey);
    this.notifyChanged();
    return true;
  }
  private stageIncoming(message:NormalizedInboundMessage) {
    const senderHuman = message.senderType === "user" || message.senderType === undefined;
    // Bot/unknown text is not an authorization token, even if it claims an owner.
    if (!senderHuman) {
      this.store.recordInboundEvent(message,"ignored_self");
      this.notifyChanged();
      return false;
    }
    const principal=this.store.resolveOrCreatePrincipalForInbound(message.channelId,message.platform,message.senderPlatformId,{
      ...(message.senderTenantKey?{tenantKey:message.senderTenantKey}:{}),chatId:message.address.chatId,
    });
    if(message.address.chatType==="group")void this.resolveChatName(message.channelId,message.address.chatId);
    const channel=this.store.getChannelPublic(message.channelId);
    const cfg=message.platform==="feishu" ? normalizeFeishuChannelConfig(channel?.config) : undefined;
    const denied=this.assistantKind==="personal"
      ? message.address.chatType!=="direct" || principal.role!=="owner"
      : cfg && (message.address.chatType==="group"
      ? cfg.groupScopeMode==="allowlist"&&!cfg.allowedChatIds.includes(message.address.chatId)
      : cfg.directMessageMode==="disabled" || (cfg.directMessageMode==="owner_only"&&principal.role!=="owner"));
    if(denied){this.store.recordInboundEvent(message,message.address.chatType==="group"?"ignored_chat_not_allowed":"ignored_dm_not_allowed",{principalId:principal.id});this.notifyChanged();return false;}
    const auth=this.topicAuthority(message,principal);
    const receipt=this.store.stageInbound(message,{
      platform:message.platform,channelId:message.channelId,targetId:this.assistantId,
      sourceId:message.platformMessageId,scopeId:auth.scopeId,principalId:principal.id,authorityVersion:auth.authorityVersion,
      ...(typeof message.rawMeta.eventTenantKey==="string"?{tenantKey:message.rawMeta.eventTenantKey}:{}),priority:priorityForRole(principal.role),
      receivedAt:Date.now(),
    });
    // Apply a precisely addressed, authenticated safety control before the
    // assistant or preparatory queue can be blocked. Replay is harmless.
    this.applyExactSendHold(message,auth,receipt.key);
    if(!receipt.eligible || !receipt.inserted)return false;
    return {key:receipt.key,scopeId:auth.scopeId};
  }
  /** Channel ACK is returned only after persistent receipt, never while awaiting a model. */
  private async acceptIncomingReceipt(message: NormalizedInboundMessage): Promise<void> {
    if (this.closed) throw new Error("助理已关闭，未接收入站请求。");
    const staged=this.stageIncoming(message);
    if(!staged)return;
    void this.prepareInboxMessage(staged.key,staged.scopeId,message).catch(error=>this.deps.reportError?.(error));
  }
  async handleInboundMessage(message: NormalizedInboundMessage): Promise<void> {
    if (this.closed) return;
    const staged=this.stageIncoming(message);
    if(staged)await this.prepareInboxMessage(staged.key,staged.scopeId,message);
  }
  private async prepareInboxMessage(key:string,scopeId:string,message:NormalizedInboundMessage):Promise<void>{
    if(this.enqueuedInbound.has(key)||this.rehydratingInbound.has(key))return;
    this.rehydratingInbound.add(key);
    // Scope order during enrichment is independent of the model-turn scheduler.
    // Cross-scope messages prepare concurrently; explicit card controls do not
    // wait for preparation. The durable receipt precedes all this work.
    const previous=this.inboundPreparation.get(scopeId)??Promise.resolve();
    const work=previous.catch(()=>{}).then(()=>this.processReceivedMessage(message));
    this.inboundPreparation.set(scopeId,work);
    try{await work;}finally{
      this.rehydratingInbound.delete(key);
      if(this.inboundPreparation.get(scopeId)===work)this.inboundPreparation.delete(scopeId);
    }
  }
  async handleInboundRecall(recall:NormalizedInboundRecall):Promise<void> {
    // A recall is a platform visibility event, not authority to cancel a business item.
    const matches=this.store.findInboundEventByPlatformMessageId(recall.channelId,recall.platformMessageId);
    if(matches && matches.chatId!==recall.chatId) return;
    const existing=matches && this.store.inbox.getBySourceRef(matches.id);
    this.store.inbox.recall({platform:recall.platform,channelId:recall.channelId,targetId:this.assistantId,
      sourceId:recall.platformMessageId},recall.chatId,existing?[existing.scopeId]:undefined);
    if(existing){
      this.store.topics.revokeTopicSharesByApprovalRef(existing.key);
      this.store.topics.revokeTopicGroupReference(existing.key);
    }
    this.notifyChanged();
  }
  private recoverPendingInbound():void {
    if(this.closed)return;
    for(const pending of this.store.inbox.listPending(1000)){
      if(this.rehydratingInbound.has(pending.key)||this.enqueuedInbound.has(pending.key)||pending.identity.platform!=="feishu")continue;
      const row=this.store.inboundEvent(pending.sourceRef);
      if(!row||this.registry.get(row.channelId)?.getStatus().state!=="connected")continue;
      const senderType=row.rawMeta.senderType==="app"?"app":row.rawMeta.senderType==="unknown"?"unknown":"user";
      if(senderType!=="user")continue;
      const message:NormalizedInboundMessage={channelId:row.channelId,platform:"feishu",platformEventId:row.platformEventId,
        platformMessageId:row.platformMessageId,senderPlatformId:row.senderPlatformId,senderType,mentionedBot:row.mentionedBot,
        text:row.textContent,attachments:row.attachments,occurredAt:typeof row.rawMeta.occurredAt==="string"?row.rawMeta.occurredAt:row.receivedAt,
        ...(typeof row.rawMeta.senderTenantKey==="string"?{senderTenantKey:row.rawMeta.senderTenantKey}:{}),rawMeta:row.rawMeta,
        address:{channelId:row.channelId,platform:"feishu",chatType:row.chatType,chatId:row.chatId,threadKey:row.threadKey,
          ...(row.replyToMessageId?{replyToMessageId:row.replyToMessageId}:{}),inThread:row.rawMeta.inThread===true,
          ...(typeof row.rawMeta.platformThreadId==="string"?{platformThreadId:row.rawMeta.platformThreadId}:{}),
        }};
      void this.prepareInboxMessage(pending.key,pending.scopeId,message).catch(error=>this.deps.reportError?.(error));
    }
  }

  /**
   * Core Stage 0 inbound pipeline:
   * - Enforces group allowlist, @mention gate, and DM scope gate BEFORE any model call or outbound action.
   * - Applies sleep backlog guard & non-owner RPM rate limit in active mode.
   * - Persists every event honestly into im_inbound_events so the Inspector shows both accepted and ignored traffic.
   */
  private async processReceivedMessage(message: NormalizedInboundMessage): Promise<void> {
    if (this.closed) return;
    const inbox = this.store.inbox.get(inboxKey({platform:message.platform,channelId:message.channelId,targetId:this.assistantId,
      sourceId:message.platformMessageId,...(typeof message.rawMeta.eventTenantKey==="string"?{tenantKey:message.rawMeta.eventTenantKey}:{})}));
    if (!inbox || inbox.state!=="pending") return;
    const settleWithoutExecution=(status:"rejected"|"consumed",reason:string) => {
      const claim=this.store.inbox.claim(inbox.key,{contentVersion:inbox.contentVersion});
      if(claim) this.store.inbox.settle(claim.key,claim.attemptId!,{state:status,reason});
    };
    const channel = this.store.getChannelPublic(message.channelId);
    if (message.address.chatType === "group" && message.address.chatId.trim()) {
      const cacheKey = `${message.channelId}:${message.address.chatId.trim()}`;
      const cached = this.chatNameCache.get(cacheKey);
      if (!cached || Date.now() - cached.fetchedAt >= 10 * 60_000) {
        void this.resolveChatName(message.channelId, message.address.chatId);
      }
    }
    const principal = this.store.resolveOrCreatePrincipalForInbound(
      message.channelId,
      message.platform,
      message.senderPlatformId,
      {
        ...(message.senderTenantKey ? { tenantKey: message.senderTenantKey } : {}),
        chatId: message.address.chatId,
      },
    );

    const auth=this.topicAuthority(message,principal);
    if(auth.principalId!==inbox.principalId||auth.scopeId!==inbox.scopeId||
      (inbox.authorityVersion&&auth.authorityVersion!==inbox.authorityVersion)){
      settleWithoutExecution("rejected","原发送人或权限范围已变化");
      return;
    }
    const exactSendHold=this.applyExactSendHold(message,auth,inbox.key);
    const isFeishu = message.platform === "feishu";
    const feishuConfig = isFeishu ? normalizeFeishuChannelConfig(channel?.config) : undefined;

    // 1. Evaluate Stage 0 scope gates
    let rejectedStatus: InboundEventIngestStatus | undefined;

    if (this.assistantKind === "personal") {
      // Personal assistant Feishu hard security gate: ONLY bound Owner in direct chat is allowed.
      if (message.address.chatType !== "direct") {
        rejectedStatus = "ignored_chat_not_allowed";
      } else if (principal.role !== "owner") {
        rejectedStatus = "ignored_dm_not_allowed";
      }
    } else if (feishuConfig) {
      if (message.address.chatType === "group") {
        if (
          feishuConfig.groupScopeMode === "allowlist" &&
          !feishuConfig.allowedChatIds.includes(message.address.chatId)
        ) {
          rejectedStatus = "ignored_chat_not_allowed";
        } else if (feishuConfig.groupRequireMention && !message.mentionedBot && !exactSendHold &&
            !(principal.role === "owner" && this.imDecision(message)) &&
            !(typeof message.rawMeta.parentId==="string" && this.store.isChatReplyTarget(message.channelId,message.address.chatId,message.rawMeta.parentId))) {
          rejectedStatus = "ignored_no_mention";
        }
      } else if (message.address.chatType === "direct") {
        if (feishuConfig.directMessageMode === "disabled") {
          rejectedStatus = "ignored_dm_not_allowed";
        } else if (
          feishuConfig.directMessageMode === "owner_only" &&
          principal.role !== "owner"
        ) {
          rejectedStatus = "ignored_dm_not_allowed";
        }
      }
    }

    const canExpandMergeForward =
      isFeishu &&
      message.rawMeta?.messageType === "merge_forward" &&
      (!rejectedStatus || (rejectedStatus === "ignored_no_mention" && message.senderType !== "app"));
    if (canExpandMergeForward) {
      const eventKey = JSON.stringify([message.channelId, message.platformEventId]);
      if (
        this.readingInboundMergeForwards.has(eventKey) ||
        this.store.inbox.get(inbox.key)?.state!=="pending"
      ) return;

      this.readingInboundMergeForwards.add(eventKey);
      try {
        const adapter = this.registry.get(message.channelId);
        if (!adapter?.readInboundMessage) throw new Error("飞书通道无法读取合并转发消息内容");
        const expanded = await adapter.readInboundMessage(message.platformMessageId, {
          resolveSenderName: (uid) => this.resolveFeishuSenderName(message.channelId, uid),
        });
        message = {
          ...message,
          text: expanded.text,
          ...(expanded.attachments.length > 0
            ? { attachments: [...message.attachments, ...expanded.attachments] }
            : {}),
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        message = {
          ...message,
          attachments: [
            ...message.attachments,
            {
              kind: "unsupported",
              platformMessageId: message.platformMessageId,
              unsupportedReason: `读取飞书合并转发消息失败：${reason}`,
            },
          ],
        };
      } finally {
        this.readingInboundMergeForwards.delete(eventKey);
      }
      if (this.closed) return;
    }

    if (rejectedStatus) {
      this.store.finalizeInboundEvent(message, rejectedStatus, {
        principalId: principal.id,
      });
      settleWithoutExecution("rejected",rejectedStatus);
      this.notifyChanged();
      return;
    }

    if (isFeishu && message.rawMeta?.messageType === "interactive") {
      const eventKey = JSON.stringify([message.channelId, message.platformEventId]);
      if (
        this.readingInboundCards.has(eventKey) ||
        this.store.inbox.get(inbox.key)?.state!=="pending"
      ) return;

      this.readingInboundCards.add(eventKey);
      try {
        const adapter = this.registry.get(message.channelId);
        if (!adapter?.readInboundCardText) throw new Error("飞书通道无法读取卡片内容");
        const text = await adapter.readInboundCardText(message.platformMessageId);
        message = { ...message, text };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        message = {
          ...message,
          attachments: [...message.attachments, {
            kind: "unsupported",
            unsupportedReason: `读取飞书卡片失败：${reason}`,
          }],
        };
      } finally {
        this.readingInboundCards.delete(eventKey);
      }
      if (this.closed) return;
    }

    const quotedParentId =
      isFeishu && typeof message.rawMeta?.parentId === "string"
        ? message.rawMeta.parentId.trim()
        : "";
    if (quotedParentId && quotedParentId !== message.platformMessageId) {
      const eventKey = JSON.stringify([message.channelId, message.platformEventId]);
      if (
        this.readingInboundQuotes.has(eventKey) ||
        this.store.inbox.get(inbox.key)?.state!=="pending"
      ) return;

      const adapter = this.registry.get(message.channelId);
      if (adapter?.readInboundMessage) {
        this.readingInboundQuotes.add(eventKey);
        try {
          const quoted = await adapter.readInboundMessage(quotedParentId, {
            resolveSenderName: (uid) => this.resolveFeishuSenderName(message.channelId, uid),
          });
          const isDownloadable = (kind: string) =>
            kind === "image" || kind === "file" || kind === "audio" || kind === "video";
          const existingKeys = new Set(
            message.attachments
              .filter((att) => isDownloadable(att.kind) && att.platformFileKey)
              .map((att) => `${att.kind}:${att.platformMessageId ?? message.platformMessageId}:${att.platformFileKey}`),
          );
          const quotedDownloadables = quoted.attachments
            .filter((att) => isDownloadable(att.kind) && att.platformFileKey)
            .map((att) => ({
              ...att,
              platformMessageId: att.platformMessageId || quoted.messageId || quotedParentId,
            }))
            .filter((att) => !existingKeys.has(`${att.kind}:${att.platformMessageId}:${att.platformFileKey}`));
          const quotedImages = quotedDownloadables.filter((att) => att.kind === "image");
          const quotedFiles = quotedDownloadables.filter((att) => att.kind !== "image");
          const existingUnsupportedReasons = new Set(
            message.attachments
              .filter((att) => att.kind === "unsupported" && att.unsupportedReason)
              .map((att) => att.unsupportedReason!),
          );
          const quotedUnsupported = quoted.attachments
            .filter(
              (att) =>
                att.kind === "unsupported" &&
                att.unsupportedReason &&
                !existingUnsupportedReasons.has(att.unsupportedReason),
            )
            .map((att) => ({
              ...att,
              platformMessageId: att.platformMessageId || quoted.messageId || quotedParentId,
            }));
          const quotedText = quoted.text.trim();
          const maxQuotedChars = quoted.messageType === "merge_forward" ? 16_000 : 600;
          const clippedQuotedText =
            quotedText.length > maxQuotedChars
              ? quoted.messageType === "merge_forward"
                ? `${quotedText.slice(0, maxQuotedChars)}\n…（被引用合并转发内容已截断，共 ${quotedText.length} 字符）`
                : quotedText.slice(0, maxQuotedChars)
              : quotedText;
          const inheritedAttachments = [...quotedDownloadables, ...quotedUnsupported];
          message = {
            ...message,
            ...(inheritedAttachments.length > 0
              ? { attachments: [...message.attachments, ...inheritedAttachments] }
              : {}),
            rawMeta: {
              ...message.rawMeta,
              quotedMessageId: quotedParentId,
              quotedMessageType: quoted.messageType,
              ...(clippedQuotedText ? { quotedText: clippedQuotedText } : {}),
              ...(quotedImages.length > 0 ? { quotedImageCount: quotedImages.length } : {}),
              ...(quotedFiles.length > 0 ? { quotedFileCount: quotedFiles.length } : {}),
            },
          };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          message = {
            ...message,
            rawMeta: {
              ...message.rawMeta,
              quotedMessageId: quotedParentId,
              quotedReadError: reason,
            },
          };
        } finally {
          this.readingInboundQuotes.delete(eventKey);
        }
        if (this.closed) return;
      }
    }

    const observeOnly =
      (feishuConfig?.processingMode ?? "observe_only") === "observe_only" ||
      !this.activePipelineReady;

    // 2. Active-mode pre-guards (sleep backlog & non-owner RPM)
    if (!observeOnly) {
      const preGuard = this.coordinator.checkPreGuards(message, principal);
      if (!preGuard.allowed) {
        const heldRec = this.store.finalizeInboundEvent(message, preGuard.ingestStatus, {
          principalId: principal.id,
        });
        if (heldRec.inserted) {
          if (preGuard.ingestStatus === "backlog_held") {
            this.enqueueHeldBacklogItem({
              eventId: heldRec.record.id,
              message,
              principal,
              reason: preGuard.reason,
            });
          } else if (preGuard.ingestStatus === "rate_limited" && (message.address.chatType !== "group" || message.mentionedBot)) {
            const nowMs = Date.now();
            const lastNotice = this.rateLimitNotifiedAt.get(principal.id) ?? 0;
            if (nowMs - lastNotice >= 60_000) {
              this.rateLimitNotifiedAt.set(principal.id, nowMs);
              void this.registry
                .sendText(
                  message.address,
                  `当前发送消息频率较快，已触发限流保护（${preGuard.reason}），请稍候 1 分钟后再试。`,
                  { replyInThread: Boolean(message.address.inThread) },
                )
                .catch((error) => this.deps.reportError?.(error));
            }
          }
        }
        if(preGuard.ingestStatus==="rate_limited") settleWithoutExecution("rejected",preGuard.reason);
        this.notifyChanged();
        return;
      }
    }

    // 3. Passed Stage 0: persist inbound event idempotently
    const pendingBatchId = `batch_${randomUUID()}`;
    const recorded = this.store.finalizeInboundEvent(message, "accepted", {
      principalId: principal.id,
      batchId: pendingBatchId,
    });
    if (!recorded.inserted) {
      // Duplicate platform event ID — idempotent drop
      return;
    }

    const ts = nowIso();
    const publishedPolicy = this.store.getPublishedPolicy();

    const decision = !observeOnly && this.imDecision(message);
    if (decision) {
      const batch: MessageBatchRecord = {
        id: pendingBatchId, channelId: message.channelId, chatId: message.address.chatId, chatType: message.address.chatType,
        threadKey: message.address.threadKey, principalId: principal.id, priority: priorityForRole(principal.role),
        combinedText: message.text, attachments: [], eventIds: [recorded.record.id], status: "operating",
        createdAt: ts, updatedAt: ts,
      };
      const claim=this.store.inbox.claim(inbox.key,{contentVersion:inbox.contentVersion});
      if(!claim)return;
      this.store.saveMessageBatch(batch);
      try { await this.handleImDecision(decision, message, principal, batch);
        this.store.inbox.settle(claim.key,claim.attemptId!,{state:"consumed",receipt:batch.id});
      }
      catch (error) {
        this.store.inbox.settle(claim.key,claim.attemptId!,{state:"unknown",reason:String(error)});
        this.store.saveMessageBatch({ ...batch, status: "failed", error: String(error), updatedAt: nowIso() });
        this.deps.reportError?.(error);
      }
      this.notifyChanged();
      return;
    }
    // A bare image has no reliable verbal classification. Keep it in the
    // normal authorized pipeline so the scoped Agent may judge image content.
    if (observeOnly) {
      const batch: MessageBatchRecord = {
        id: pendingBatchId,
        channelId: message.channelId,
        chatType: message.address.chatType,
        chatId: message.address.chatId,
        threadKey: message.address.threadKey,
        principalId: principal.id,
        priority: priorityForRole(principal.role),
        combinedText: message.text,
        attachments: message.attachments,
        eventIds: [recorded.record.id],
        status: "ignored",
        policyRevision: publishedPolicy.revision,
        createdAt: ts,
        updatedAt: ts,
      };
      this.store.saveMessageBatch(batch);

      this.store.appendTraceStep({
        batchId: pendingBatchId,
        stage: "stage0_ingest",
        status: "ok",
        summary: `已通过接入范围门禁（${message.address.chatType === "group" ? "白名单群聊" : "私聊"} · ${principal.displayName} / ${principal.role}）`,
        detail: {
          channelId: message.channelId,
          chatType: message.address.chatType,
          chatId: message.address.chatId,
          mentionedBot: message.mentionedBot,
          principalId: principal.id,
          principalRole: principal.role,
          attachmentCount: message.attachments.length,
        },
      });

      const reason = !this.activePipelineReady
        ? "当前阶段为仅观察/采集模式（分诊与调度管线尚未启用），未发送任何回复或表情。"
        : "飞书通道处于「仅观察模式」，已记录消息但未触发分诊模型或回复。";
      this.store.appendTraceStep({
        batchId: pendingBatchId,
        stage: "stage1_identity_rule",
        status: "skipped",
        summary: reason,
        detail: {
          processingMode: feishuConfig?.processingMode ?? "observe_only",
          activePipelineReady: this.activePipelineReady,
        },
      });
      settleWithoutExecution("rejected", reason);
      this.notifyChanged();
      return;
    }

    // Ambient group traffic must pass triage before producing any visible effect.
    if (message.address.chatType !== "group" || message.mentionedBot)
      this.acknowledgeInbound(message);

    // The optional bounded urgency hint can only prioritize an already authorized message.
    // Hardware/explicit card controls never depend on a model signal.
    const queueState=this.coordinator.getStats();
    const queueFull=queueState.queued>0||queueState.activeTotal>=
      Math.max(1,extractFlowControl(publishedPolicy.bundle).maxTriageConcurrency);
    const hint=!exactSendHold&&queueFull&&(message.mentionedBot||message.address.chatType!=="group")
      ? await this.classifyInboundJev(message.text)
      : undefined;
    const urgent=exactSendHold||(hint?.status==="classified"&&(hint.urgent>=0.8||hint.correction>=0.85)&&hint.risk<0.9);
    if(this.store.inbox.get(inbox.key)?.state!=="pending")return;
    this.enqueuedInbound.add(inbox.key);
    const { batch, coalesced } = this.coordinator.submit({
      eventId: recorded.record.id,
      message,
      principal,
      batchId: pendingBatchId,
      ...(urgent?{urgent:true}:{}),
    });

    if (!coalesced) {
      this.store.appendTraceStep({
        batchId: batch.id,
        stage: "stage0_ingest",
        status: "ok",
        summary: `已通过接入范围与流控门禁，进入 P${batch.priority} 优先级队列（${principal.displayName} / ${principal.role}）`,
        detail: {
          channelId: message.channelId,
          chatType: message.address.chatType,
          chatId: message.address.chatId,
          mentionedBot: message.mentionedBot,
          principalId: principal.id,
          principalRole: principal.role,
          priority: batch.priority,
        },
      });
    } else {
      this.store.appendTraceStep({
        batchId: batch.id,
        stage: "stage0_ingest",
        status: "ok",
        summary: `防抖窗口内合并第 ${batch.eventIds.length} 条连发消息`,
        detail: {
          eventCount: batch.eventIds.length,
          combinedLength: batch.combinedText.length,
        },
      });
    }
    this.notifyChanged();
  }

  private async addMentionGet(channelId: string, messageId: string, origin: "intake" | "selection") {
    const key = JSON.stringify([channelId, messageId]);
    const source=this.store.findInboundEventByPlatformMessageId(channelId,messageId);
    const receipt=source&&this.store.inbox.getBySourceRef(source.id);
    if(receipt?.recalledAt!==undefined||receipt?.state==="cancelled")throw Error("原消息已撤回或取消，未发送 Get。");
    if (this.mentionGets.has(key)) return "duplicate";
    const inflight=this.mentionGetsInFlight.get(key);
    if(inflight){await inflight;return "duplicate";}
    if (origin === "selection" && !source?.mentionedBot) {
      // Main can mark a reviewed message related after replying. Only the
      // original JEV verdict qualifies an unmentioned message for Get.
      const passed = source?.batchId && this.store.listTraceSteps(source.batchId).some(
        step => step.stage === "gate1_triage" && step.status === "ok" && step.detail.reason === "classified_related",
      );
      if (!passed) return "selected_without_get";
    }
    const send=(async()=>{
      if (!(await this.registry.addReactionIfSupported(channelId, messageId, "get")))throw Error("当前通道不支持表情回应。");
      // Only a successful transport completion confers an existing Get fact.
      this.mentionGets.add(key);
      if(this.mentionGets.size>256)this.mentionGets.delete(this.mentionGets.values().next().value!);
    })();
    this.mentionGetsInFlight.set(key,send);
    try{await send;return "added";}finally{this.mentionGetsInFlight.delete(key);}
  }

  private async acknowledgeSelectedMessages(meta: MoriAssistantImMessageMeta | undefined, ids: unknown,authority?:TopicAuthority) {
    if (meta?.platform !== "feishu" || !meta.mentionedBot || meta.chatType !== "group" ||
        !meta.senderIsOwner || !meta.channelId || !meta.chatId || !meta.senderPlatformId ||
        this.store.findPrincipalByIdentity(meta.channelId, meta.senderPlatformId)?.role !== "owner")
      throw new Error("仅支持主人在当前飞书群 @ 助理后补点 Get。");
    const { channelId, chatId } = meta;
    if (!Array.isArray(ids) || !ids.length ||
        !ids.every(id => typeof id === "string" && meta.mentionCandidateIds?.includes(id)))
      throw new Error("只能选择本轮 @ 提供的候选消息编号。");
    this.assertImChannelReadyForOutbound(channelId);
    const selected = [...new Set<string>(ids)];
    const proof=selected.length===1&&authority?this.resolveFeishuWakeBusinessReply(meta,authority,selected[0]!):undefined;
    const coverage=proof&&authority?this.wakeBusinessCoverage(meta,authority,proof):undefined;
    if(coverage)return {results:[{messageId:proof!.messageId,status:coverage.state==="sent"?"already_replied":"reply_pending"}],wakeReplyCoverage:coverage};
    const candidates = this.store.mentionCandidates(channelId, chatId, selected);
    if (candidates.length !== selected.length) throw new Error("部分消息已不符合补点条件，未发送。");
    const results = await Promise.all(candidates.map(async ({ messageId, pendingBatchId }) => {
      // The original intake will send Get only if JEV passes. Never queue a second send.
      if (pendingBatchId) return { messageId, status: "pending_triage" };
      try {
        return { messageId, status: await this.addMentionGet(channelId, messageId, "selection") };
      } catch (error) {
        return { messageId, status: "failed", error: error instanceof Error ? error.message : String(error) };
      }
    }));
    return { results };
  }

  /** Explicitly addressed ingress acceptance, not a promise to do work. */
  private acknowledgeInbound(message: NormalizedInboundMessage) {
    void this.addMentionGet(message.channelId,message.platformMessageId,"intake").catch(error=>this.deps.reportError?.(error));
  }

  private groupContext(batch: MessageBatchRecord, message: NormalizedInboundMessage) {
    if (batch.chatType !== "group") return;
    if (this.deps.colleagueHome && batch.principalId !== OWNER_PRINCIPAL_ID) {
      const current = new Set(this.store.listInboundEventsByBatch(batch.id).map(event => event.platformMessageId));
      const rows = this.store.searchChatMessages({
        channelId: batch.channelId, chatId: batch.chatId, chatType: batch.chatType, sender: message.senderPlatformId,
        topic: message.address.inThread ? batch.threadKey : "", before: batch.createdAt, mentioned: message.mentionedBot,
      }, "").filter(row => !current.has(row.id));
      const latest = rows[0];
      const context = latest?.image && latest.sender === message.senderPlatformId ? [latest] : rows.reverse();
      return {
        mentionedBot: message.mentionedBot,
        recentMessages: context.map(row => JSON.stringify(row)),
        ...(typeof message.rawMeta.quotedText === "string" ? { quotedText: message.rawMeta.quotedText } : {}),
      };
    }
    const { lines, imageSourceId } = this.buildRecentChatContext({
      ...(message.platform === "feishu" && batch.principalId !== OWNER_PRINCIPAL_ID &&
        !batch.attachments.length && !message.rawMeta.parentId && !message.rawMeta.quotedMessageId &&
        /截图|图片|照片|图中|图里|上图|这张|那张|^这|^那|^谁|^什么|^啥|^怎么|^咋|^哪|^为啥|^为什么|^[?？]/u.test(batch.combinedText.trim()) ? {
          externalImageQuestion: { sender: message.senderPlatformId, before: batch.createdAt,
            ...(message.address.inThread ? { threadId: batch.threadKey } : {}) },
        } : {}),
      channelId: batch.channelId,
      chatId: batch.chatId,
      groupMention: message.mentionedBot,
      before: batch.createdAt,
      excludeEventIds: batch.eventIds,
      excludePlatformMessageId: message.platformMessageId,
      ...(message.address.inThread ? { topicId: batch.threadKey } : {}),
    });
    return {
      mentionedBot: message.mentionedBot,
      recentMessages: lines,
      ...(imageSourceId ? { imageSourceId } : {}),
      ...(typeof message.rawMeta.quotedText === "string" ? { quotedText: message.rawMeta.quotedText } : {}),
    };
  }

  private async replyOwnerFailureToIm(
    batch: MessageBatchRecord,
    message: NormalizedInboundMessage,
    error: unknown,
  ): Promise<{ sent: boolean; deduplicated?: boolean; messageId?: string; sendError?: string }> {
    if (this.closed) return { sent: false };
    if (!this.registry.get(message.channelId)) return { sent: false };
    const channel = this.store.getChannelPublic(message.channelId);
    if (channel?.platform === "feishu") {
      const cfg = normalizeFeishuChannelConfig(channel.config);
      if (cfg.processingMode === "observe_only") return { sent: false };
    }
    if (
      this.store.findPrincipalByIdentity(message.channelId, message.senderPlatformId)?.role !== "owner"
    ) {
      return { sent: false };
    }
    if (
      message.platform === "feishu" &&
      batch.chatType === "group" &&
      requestsNoFeishuReply(batch.combinedText)
    ) {
      return { sent: false };
    }
    const chatKey=JSON.stringify([message.channelId,message.address.chatId,message.platformMessageId,message.address.inThread]);
    if (error instanceof Error) {
      let repliedChats = this.repliedOwnerFailureChatsByError.get(error);
      if (repliedChats?.has(chatKey)) {
        return { sent: false, deduplicated: true };
      }
      if (!repliedChats) {
        repliedChats = new Set<string>();
        this.repliedOwnerFailureChatsByError.set(error, repliedChats);
      }
      repliedChats.add(chatKey);
    }
    try {
      const principal=this.store.findPrincipalByIdentity(message.channelId,message.senderPlatformId);
      if(!principal)return {sent:false};
      const auth=this.topicAuthority(message,principal);
      if(!this.verifyTopicAuthority(auth))return {sent:false};
      const res=await this.sendViaOutbox(message.address,"send_message",{text:formatFeishuAssistantFailureNotice(error)},
        {replyInThread:Boolean(message.address.inThread)},`failure:${message.channelId}:${message.platformMessageId}`,auth);
      return { sent: true, ...(res.messageId ? { messageId: res.messageId } : {}) };
    } catch (sendErr) {
      if (error instanceof Error) {
        this.repliedOwnerFailureChatsByError.get(error)?.delete(chatKey);
      }
      this.deps.reportError?.(sendErr);
      return {
        sent: false,
        sendError: sendErr instanceof Error ? sendErr.message : String(sendErr),
      };
    }
  }

  /** One bounded lightweight circuit, shared by attention and urgency hints. */
  private async withJevCircuit<T extends {status:"classified"}>(
    classify:(route:TriageModelRoute|undefined)=>Promise<T|JevUnavailable>,
  ):Promise<T|JevUnavailable> {
    if(this.triageCircuit.openUntilMs>Date.now())return {status:"unavailable",cause:"circuit_open",reason:"轻分类临时熔断"};
    const selection=this.store.getPublishedPolicy().bundle.triageModel;
    try {
      const route=selection && this.deps.resolveTriageModelRoute?.(selection);
      const result=await classify(route??undefined);
      if(result.status==="classified"){this.triageCircuit.consecutiveFailures=0;this.triageCircuit.openUntilMs=0;}
      else if(route&&result.cause!=="not_configured"&&++this.triageCircuit.consecutiveFailures>=3){this.triageCircuit.openUntilMs=Date.now()+60_000;}
      return result;
    } catch{return {status:"unavailable",cause:"invalid_or_transport",reason:"轻分类服务未就绪"};}
  }

  /** Manual diagnostics and queue urgency retain the four signal contract. */
  async classifyInboundJev(text:string,context?:string,timeoutMs?:number):Promise<JevSignal> {
    return this.withJevCircuit(route=>classifyJevMessage({text,...(route?{route}:{}),...(context?{context}:{}),
      ...(timeoutMs?{timeoutMs}:{}),...(this.deps.triageFetcher?{fetcher:this.deps.triageFetcher}:{})}));
  }

  private async classifyInboundAttention(text:string,context:string|undefined,senderRole:PrincipalRole,timeoutMs:number):Promise<JevAttentionSignal> {
    return this.withJevCircuit(route=>classifyJevAttention({text,senderRole,timeoutMs,...(route?{route}:{}),...(context?{context}:{}),
      ...(this.deps.triageFetcher?{fetcher:this.deps.triageFetcher}:{})}));
  }

  /** Infer relevant existing Topic via Jev when configured. Never substitutes
   * keyword guessing: when Jev is unconfigured, unavailable, or low-confidence,
   * the Agent decides from the authorized catalog. */
  async classifyInboundTopic(input: {
    batchId: string;
    text: string;
    recentChatLines?: readonly string[];
    auth: TopicAuthority;
  }): Promise<JevTopicSignal & { matchedTitle?: string }> {
    const started = Date.now();
    if (!this.verifyTopicAuthority(input.auth)) {
      return { status: "unavailable", cause: "invalid_or_transport", reason: "话题授权已变更" };
    }
    const text = input.text.trim();
    if (!text) {
      return { status: "unavailable", cause: "invalid_or_transport", reason: "无文字内容，交由主助理自行判断" };
    }
    const catalog = this.store.topics.catalog(input.auth.scopeId, input.auth)
      .filter((entry) => entry.topic.lifecycle === "open" && this.store.topics.canReadTopicContent(entry.topic.id, input.auth))
      .slice(0, JEV_TOPIC_MAX_CANDIDATES);
    if (catalog.length === 0) {
      return { status: "unavailable", cause: "not_configured", reason: "当前授权范围无活跃话题，无需 Jev 匹配" };
    }
    const candidates: JevTopicCandidate[] = catalog.map((entry) => ({
      topicId: entry.topic.id,
      title: entry.topic.title,
      summary: entry.topic.summary,
      updatedAt: entry.topic.updatedAt,
      items: entry.items.slice(0, 4).map((item) => {
        const execs = this.store.topics.listTopicWorkExecutions(item.id, entry.topic.id, input.auth);
        const latestState = execs.length ? execs.map((e) => e.state).join("/") : undefined;
        return {
          title: item.title,
          ...(item.businessState ? { businessState: item.businessState } : {}),
          ...(latestState ? { executionSummary: latestState } : {}),
        };
      }),
    }));
    const context = input.recentChatLines?.length ? input.recentChatLines.slice(-8).join("\n") : undefined;
    const signal = await this.withJevCircuit((route) =>
      classifyJevTopic({
        text,
        candidates,
        ...(route ? { route } : {}),
        ...(context ? { context } : {}),
        ...(this.deps.triageFetcher ? { fetcher: this.deps.triageFetcher } : {}),
      }),
    );
    const matched =
      signal.status === "classified" && signal.decision === "existing"
        ? catalog.find((entry) => entry.topic.id === signal.topicId)
        : undefined;
    const durationMs = Math.max(0, Date.now() - started);
    if (signal.status === "classified") {
      const acceptedExisting =
        signal.decision === "existing" && signal.confidence >= JEV_TOPIC_MATCH_MIN_CONFIDENCE && Boolean(matched);
      const acceptedNoTopic =
        signal.decision === "no_topic" && signal.confidence >= JEV_TOPIC_NO_TOPIC_MIN_CONFIDENCE;
      const accepted = acceptedExisting || acceptedNoTopic;
      this.store.appendTraceStep({
        batchId: input.batchId,
        stage: "context_assemble",
        status: accepted ? "ok" : "skipped",
        durationMs,
        summary: acceptedExisting
          ? `Jev 预关联到已有话题「${matched!.topic.title}」`
          : acceptedNoTopic
            ? "Jev 判定为无需话题的轻量对话"
            : "Jev 未高置信命中已有话题，交由主助理自行判断",
        detail: {
          kind: "jev_topic_route",
          candidateCount: candidates.length,
          decision: signal.decision,
          confidence: signal.confidence,
          ...(signal.decision === "existing" ? { topicId: signal.topicId, topicTitle: matched?.topic.title } : {}),
          accepted,
        },
      });
    } else {
      this.store.appendTraceStep({
        batchId: input.batchId,
        stage: "context_assemble",
        status: "skipped",
        durationMs,
        summary:
          signal.cause === "not_configured"
            ? "未配置 Jev，话题归属交由主助理自行判断"
            : `Jev 话题推断不可用（${signal.cause}），交由主助理自行判断`,
        detail: {
          kind: "jev_topic_route",
          candidateCount: candidates.length,
          status: signal.status,
          cause: signal.cause,
          reason: signal.reason,
        },
      });
    }
    this.notifyChanged();
    return matched ? { ...signal, matchedTitle: matched.topic.title } : signal;
  }

  /** Build a small *group-visible* hint, not business routing or model memory.
   * Exact same channel/chat/tenant/platform-thread, requester and live Inbox
   * grant are required; raw quotedText, other people, private topics, tools,
   * paths and attachment content are deliberately not supplied. */
  private ambientContext(batch:MessageBatchRecord,message:NormalizedInboundMessage,auth:TopicAuthority): {
    text:string; anchor:"none"|"own_quote"|"recent_reply"|"older_reply"|"recent_pending"; sources:string[]; sentRefs:string[]; truncated?:boolean; expandedRecent?:string;
  } {
    const before=Date.parse(batch.createdAt);
    // Sparse groups continue conversations after a lunch break or a work
    // interval. Prefer a bounded count of genuine exchanges; the outer day
    // cap is a privacy/cost bound, not a five-minute conversation reset.
    const cutoff=before-24*60*60_000;
    const liveCutoff=before-2*60*60_000;
    const ids=new Set([message.rawMeta.parentId,message.rawMeta.quotedMessageId]
      .filter((id):id is string=>typeof id==="string"&&!!id&&id!==message.platformMessageId));
    const seen=new Set<string>();
    const lines:string[]=[];
    const latestLines:string[]=[];
    let latestExpanded=false;
    const sentRefs:string[]=[];
    let anchor:"none"|"own_quote"|"recent_reply"|"older_reply"|"recent_pending"="none";
    const safe=(event:InboundEventRecord|undefined) => {
      if(!event||event.ingestStatus!=="accepted"||event.chatType!=="group"||
        event.senderPlatformId!==message.senderPlatformId||event.principalId!==auth.principalId||
        event.channelId!==batch.channelId||event.chatId!==batch.chatId||
        batch.eventIds.includes(event.id)||event.platformMessageId===message.platformMessageId||
        event.rawMeta.senderType==="app"||event.rawMeta.senderType==="unknown")return;
      const when=Date.parse(event.receivedAt);
      if(!Number.isFinite(when)||when>before||when<cutoff)return;
      const receipt=this.store.inbox.getBySourceRef(event.id);
      if(!receipt||receipt.recalledAt!==undefined||!["claimed","accepted","consumed"].includes(receipt.state)||
        receipt.identity.platform!==message.platform||receipt.identity.channelId!==batch.channelId||
        receipt.identity.targetId!==this.assistantId||receipt.identity.sourceId!==event.platformMessageId||
        receipt.scopeId!==auth.scopeId||receipt.principalId!==auth.principalId||
        receipt.authorityVersion!==auth.authorityVersion)return;
      return {event,receipt};
    };
    const push=(event:InboundEventRecord,label:string,latest=false) => {
      if(seen.has(event.id))return;
      seen.add(event.id);
      const text=(latest?event.textContent.trim():event.textContent.trim().slice(0,280))|| (event.attachments.length?"[含附件]":"[无文字]");
      if(latest&&text.length>800)latestExpanded=true;
      const age=Math.max(0,Math.round((before-Date.parse(event.receivedAt))/60000));
      (latest?latestLines:lines).push(label+"（约"+age+"分钟前）："+text);
    };
    for(const id of ids) {
      const quoted=safe(this.store.workGroupReplySource(batch.channelId,this.assistantId,batch.chatId,id));
      if(quoted){push(quoted.event,"同一发件人刚才被引用的消息",true); anchor="own_quote";}
    }
    // A sent non-recalled reply linked to the same authorised requester is
    // a stronger continuation signal than simply being the latest group talk.
    const outbound=this.store.listRecentOutboundMessages({channelId:batch.channelId,chatId:batch.chatId,
      sinceIso:new Date(cutoff).toISOString(),limit:100});
    for(const out of outbound) {
      if(out.recalledAt||out.chatType!=="group"||!out.replyToMessageId||Date.parse(out.createdAt)>before)continue;
      const source=safe(this.store.workGroupReplySource(batch.channelId,this.assistantId,batch.chatId,out.replyToMessageId));
      if(!source)continue;
      if(anchor==="none")anchor=Date.parse(out.createdAt)>=liveCutoff?"recent_reply":"older_reply";
      push(source.event,"同一发件人已处理的消息",sentRefs.length===0);
      sentRefs.push(out.platformMessageId);
      const age=Math.max(0,Math.round((before-Date.parse(out.createdAt))/60000));
      // Long replies often end with a question or explicit options. The audit
      // preview is only the first 1200 characters; recover the exact sent
      // transport text after the source/authority checks above. Prioritize the
      // newest exchange and preserve its ending within the bounded context.
      const sentText=out.msgType==="text"?(this.store.workGroupSentText(out)??out.contentPreview):"[已回复附件]";
      const latest=sentRefs.length===1;
      if(latest&&sentText.length>800)latestExpanded=true;
      (latest?latestLines:lines).push("本助理在原群已送达的回复（约"+age+"分钟前）："+
        (latest?sentText:boundJevAttentionText(sentText,320)));
      if(sentRefs.length>=3)break;
    }
    if(!ids.size) {
      // The same previously unanswered request may explain a later pronoun.
      // Only short-gap pending messages count as live fallback anchors.
      let pendingCount=0;
      for(const row of this.store.listRecentInboundEventsForChat(batch.channelId,batch.chatId,100)) {
        const prior=safe(row);
        if(!prior||prior.receipt.classification==="ambient_quiet")continue;
        // In simultaneous ingress the older receipt may still be classifying.
        const pending=prior.receipt.classification==="ambient_pending"||
          (prior.receipt.state==="claimed"&&prior.receipt.classification===undefined);
        if(!pending)continue;
        push(row,"同一发件人前面的尚待判断消息（仅作指代参考）");
        if(anchor==="none"&&before-Date.parse(row.receivedAt)<=90_000)anchor="recent_pending";
        if(++pendingCount>=3)break;
      }
    }
    // If the person explicitly quoted another message unrelated to Shell,
    // older routine group replies must not by themselves become an anchor.
    if(ids.size&&anchor!=="own_quote")return {text:"",anchor:"none",sources:[],sentRefs:[]};
    const newest=latestLines.join("\n");
    // Reserve room for the verified assistant identity in the classifier.
    const budget=JEV_ATTENTION_MAX_CHARS-512;
    const recent=boundJevAttentionText(newest,budget);
    const olderBudget=Math.max(0,Math.min(2000,budget-recent.length-1));
    const older=lines.join("\n").slice(0,olderBudget);
    return {text:[recent,older].filter(Boolean).join("\n"),anchor,sources:[...seen],sentRefs,
      ...(newest.length>budget?{truncated:true}:{}),...(latestExpanded?{expandedRecent:recent}:{})};
  }

  private async executeReadyBatch(
    batch: MessageBatchRecord,
    message: NormalizedInboundMessage,
    principal: PrincipalRecord,
    singleApprovalId?: string,
    deferredSettle?: {
      onSettled: () => void;
      onFailed: (error: unknown) => void;
    },
  ): Promise<{ deferred: boolean } | void> {
    if (this.closed) return;
    const memoryCaller = {
      channelId: message.channelId,
      senderPlatformId: message.senderPlatformId,
      expectedPrincipalId: principal.id,
    };
    const assertOwnerStillBound = () => {
      if (
        principal.role === "owner" &&
        this.store.findPrincipalByIdentity(message.channelId, message.senderPlatformId)?.role !== "owner"
      ) {
        throw new Error("消息发送账号已解除主人绑定。");
      }
    };

    const ambient = batch.chatType === "group" && !message.mentionedBot;
    // Optional test override hook
    if (this.deps.onAcceptedBatch) {
      try {
        await this.deps.onAcceptedBatch(batch, message, principal);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.store.saveMessageBatch({
          ...batch,
          status: "failed",
          error: msg,
          updatedAt: nowIso(),
        });
        this.store.appendTraceStep({
          batchId: batch.id,
          stage: "gate1_triage",
          status: "error",
          summary: "入站批处理执行失败",
          detail: {},
          error: msg,
        });
        this.deps.reportError?.(error);
        this.notifyChanged();
      }
      return;
    }

    const currentPolicy = this.store.getPublishedPolicy();
    // Missing configuration must not turn a quiet group into a direct-response channel.
    const explicitReply=typeof message.rawMeta.parentId==="string" &&
      this.store.isChatReplyTarget(batch.channelId,batch.chatId,message.rawMeta.parentId);
    const holdControl=batch.eventIds.some(id=>{const receipt=this.store.inbox.getBySourceRef(id);return receipt&&this.store.inbox.isHoldControl(receipt.key);});
    const batchAuth=this.topicAuthority(message,principal);
    const current=()=>!this.closed&&this.verifyTopicAuthority(batchAuth)&&batch.eventIds.every(id=>{
      const entry=this.store.inbox.getBySourceRef(id);
      return entry?.recalledAt===undefined&&entry?.state==="claimed"&&entry.scopeId===batchAuth.scopeId&&
        entry.principalId===batchAuth.principalId&&entry.authorityVersion===batchAuth.authorityVersion;
    });
    const skipAmbient=(classification:"ambient_quiet"|"ambient_pending",reason:string,detail:Record<string,unknown>={})=>{
      if(this.closed)return;
      this.store.saveMessageBatch({...batch,status:"ignored",updatedAt:nowIso()});
      for(const id of batch.eventIds)if(this.store.inbox.getBySourceRef(id)?.recalledAt===undefined)
        this.store.inbox.classifySource(id,classification);
      this.store.appendTraceStep({batchId:batch.id,stage:"gate1_triage",status:"skipped",
        summary:"群消息保持静默，原消息已留存。",detail:{classification,reason,...detail}});
      this.store.appendTraceStep({batchId:batch.id,stage:"gate2_operator",status:"skipped",summary:"群消息未交助理处理",detail:{reason}});
      this.notifyChanged();
    };
    let ambientReview=false;
    let ambientReviewContext:string|undefined;
    let expandedPositiveContext:string|undefined;
    let attentionContextCurrent:(()=>boolean)|undefined;
    if(ambient&&message.rawMeta.mentionedOther===true&&!singleApprovalId&&!holdControl){
      skipAmbient("ambient_quiet","addressed_elsewhere");return;
    }
    if(ambient && !explicitReply && !singleApprovalId && !holdControl){
      const gateStarted=Date.now();
      if(!current()){skipAmbient("ambient_pending","authority_or_recall");return;}
      const cfg=normalizeFeishuChannelConfig(this.store.getChannelPublic(message.channelId)?.config);
      if(cfg.groupRequireMention){skipAmbient("ambient_quiet","mention_required");return;}
      const context=this.ambientContext(batch,message,batchAuth);
      const identity=this.deps.receptionIdentity?.();
      const contextCurrent=()=>context.sources.every(id=>{
        const source=this.store.inbox.getBySourceRef(id);
        return !!source&&source.recalledAt===undefined&&["claimed","accepted","consumed"].includes(source.state)&&
          source.scopeId===batchAuth.scopeId&&source.principalId===batchAuth.principalId&&source.authorityVersion===batchAuth.authorityVersion;
      })&&context.sentRefs.every(id=>this.store.isChatReplyTarget(batch.channelId,batch.chatId,id));
      attentionContextCurrent=contextCurrent;
      const classificationContext=[
        ...(identity?[JSON.stringify({助理:identity.name.slice(0,80),职责:identity.roleTitle.slice(0,80)})]:[]),
        context.text,
      ].filter(Boolean).join("\n");
      // For a verified owner, matching the old attention boundary means that
      // only a confident IGNORE is quiet. All other classified ambiguous
      // messages are judged by Main *without* obligatory acknowledgement/send.
      // Unavailable unanchored intent gets at most one bounded recheck.
      const mayReview=principal.role==="owner"&&Boolean(this.deps.runOwnerOperator);
      const concrete=context.anchor==="own_quote"||context.anchor==="recent_reply";
      const imageOnly=!batch.combinedText.trim()&&batch.attachments.some(a=>a.kind==="image");
      const samples: Array<Record<string,unknown>>=[];
      const classify=async(timeoutMs:number)=>{
        const started=Date.now();
        const signal=mayReview
          ? await this.classifyInboundAttention(batch.combinedText,classificationContext||undefined,principal.role,timeoutMs)
          : await this.classifyInboundJev(batch.combinedText,classificationContext||undefined,timeoutMs);
        samples.push(signal.status==="classified"?
          {status:signal.status,...("attention" in signal?{attention:signal.attention,confidence:signal.confidence}:{related:signal.related}),
            risk:signal.risk,latencyMs:Date.now()-started}:
          {status:signal.status,cause:signal.cause,latencyMs:Date.now()-started});
        return signal;
      };
      // JEV sees text, not image pixels. No text-only model verdict may
      // silently discard an authorized image needing the Agent's inspection.
      let signal:JevSignal|JevAttentionSignal=imageOnly?
        {status:"unavailable",cause:"not_configured",reason:"附图需由助理判断"}:
        await classify(mayReview?JEV_ATTENTION_INITIAL_TIMEOUT_MS:1800);
      if(!current()){skipAmbient("ambient_pending","authority_or_recall");return;}
      if(!contextCurrent()){skipAmbient("ambient_pending","context_recalled");return;}
      type Signal=JevSignal|JevAttentionSignal;
      const negative=(s:Signal)=>s.status==="classified"&&(s.risk>=0.9||
        ("attention" in s?s.attention==="ignore"&&s.confidence>=GROUP_IGNORE_MIN_CONFIDENCE:s.related<=0.2));
      const positive=(s:Signal)=>s.status==="classified"&&s.risk<0.9&&
        ("attention" in s?s.attention==="engage"&&s.confidence>=0.8:s.related>=0.8);
      const candidate=(s:Signal)=>s.status==="classified"&&!negative(s)&&!positive(s);
      if(mayReview&&!negative(signal)&&!positive(signal)&&!candidate(signal)&&
        !(signal.status==="unavailable"&&concrete)&&
        (signal.status==="classified"||signal.cause==="timeout"||signal.cause==="invalid_or_transport")){
        signal=await classify(JEV_ATTENTION_RETRY_TIMEOUT_MS);
        if(!current()){skipAmbient("ambient_pending","authority_or_recall");return;}
        if(!contextCurrent()){skipAmbient("ambient_pending","context_recalled");return;}
      }
      const detail={anchor:context.anchor,attempts:samples,gateLatencyMs:Date.now()-gateStarted,
        ...(context.truncated||batch.combinedText.length>JEV_ATTENTION_MAX_CHARS?{attentionInputTruncated:true}:{})};
      const reason=imageOnly?"image_discretionary":positive(signal)?"classified_related":
        negative(signal)?(signal.status==="classified"&&signal.risk>=0.9?"classified_risk":"classified_unrelated"):
        candidate(signal)?(mayReview?"owner_discretionary_context":"external_discretionary_context"):
        signal.status==="unavailable"?(mayReview?"owner_discretionary_unavailable":"external_discretionary_unavailable"):"not_confirmed";
      ambientReview=["owner_discretionary_context","owner_discretionary_unavailable","external_discretionary_context","external_discretionary_unavailable","image_discretionary"].includes(reason);
      if(ambientReview)ambientReviewContext=context.text;
      else if(mayReview&&positive(signal))expandedPositiveContext=context.expandedRecent;
      if(!positive(signal)&&!ambientReview){
        skipAmbient(reason==="classified_unrelated"?"ambient_quiet":"ambient_pending",reason,detail);return;
      }
      this.store.appendTraceStep({batchId:batch.id,stage:"gate1_triage",status:"ok",
        summary:ambientReview?"相关性待本助理判断，未强制回复或自动确认。":"轻分类确认相关，交给助理。",
        durationMs:Date.now()-gateStarted,detail:{...detail,reason,ambientReview}});
      for(const id of batch.eventIds)this.store.inbox.classifySource(id,ambientReview?"ambient_pending":"related");
      // Only an affirmative JEV verdict earns an automatic Get for an unmentioned group message.
      if (positive(signal) && current() && contextCurrent()) {
        for (const id of batch.eventIds) {
          const event = this.store.inboundEvent(id);
          if (event?.channelId === batch.channelId && event.chatId === batch.chatId && event.rawMeta.senderType === "user")
            void this.addMentionGet(event.channelId, event.platformMessageId, "intake").catch(error => this.deps.reportError?.(error));
        }
      }
    }
    // A genuine same-group human quote can grant shared identity only; the
    // other requester's original native context and work evidence stay private.
    this.grantTopicForVerifiedGroupQuote(message,this.topicAuthority(message,principal));
    // The old full business triage (project/thread selection + fast dispatch)
    // is never invoked for normal intake. Owner chooses via the assistant.
    // Retain isolated external reception and explicit approval flow.
    // Explicit owner calls and subtask controls must not get dropped by an intent classifier.
    if (principal.role === "owner" && this.deps.runOwnerOperator) {
      try {
        assertOwnerStillBound();
        if(!singleApprovalId&&!current()){if(ambient)skipAmbient("ambient_pending","authority_or_recall");return;}
        const startedAt = nowIso();
        const recalledMemories = singleApprovalId || ambientReview ? [] : await this.memory.recallForTriage(batch.chatType === "group" ? PUBLIC_MEMORY_PREVIEW : memoryCaller, batch.combinedText);
        assertOwnerStillBound();
        const recalledKnowledge = singleApprovalId || ambientReview ? [] : await this.knowledge.recallForTriage(
          batch.chatType === "group" ? this.groupKnowledgeCaller(memoryCaller) : memoryCaller,
          batch.combinedText,
        );
        assertOwnerStillBound();
        const directTriageState: TriageState = {
          policyRevision: this.store.getPublishedPolicy().revision,
          channel: {
            platform: message.platform,
            chatType: message.address.chatType,
            chatId: message.address.chatId,
            threadKey: message.address.threadKey,
          },
          sender: {
            principalId: principal.id,
            role: principal.role,
            displayName: principal.displayName,
            isExternalTenant: false,
            allowedProjects: principal.allowedProjects,
          },
          message: {
            batchId: batch.id,
            combinedText: batch.combinedText,
            attachmentSummary: batch.attachments.map(
              (att) => att.fileName || att.unsupportedReason || att.kind,
            ),
          },
          projects: [],
          candidateThreads: [],
          recalledMemories,
          recalledKnowledge,
        };
        const syntheticRun: TriageRunRecord = {
          id: `trg_direct_${batch.id}`,
          batchId: batch.id,
          isDryRun: false,
          policyRevision: directTriageState.policyRevision,
          backend: "llm",
          providerId: "direct",
          modelId: "direct",
          state: directTriageState,
          renderedPrompt: {},
          decision: {
            backend: "llm",
            workScope: "operator_direct",
            workScopeConfidence: 1,
            targetProjectPath: "none",
            targetProjectConfidence: 1,
            targetThreadId: "none",
            targetThreadConfidence: 1,
            localKnowledgeSufficient: false,
            localKnowledgeSufficientProb: 0,
            needsClarification: false,
            needsClarificationProb: 0,
            injectionRisk: false,
            injectionRiskProb: 0,
            rationale: "direct_agent_first",
          },
          gateOutcome: "to_operator",
          gateReason: "直进主 Agent：主人消息直接交由助理决定如何处理。",
          latencyMs: 0,
          createdAt: startedAt,
        };
        if (!singleApprovalId&&!current()){if(ambient)skipAmbient("ambient_pending","authority_or_recall");return;}
        if(attentionContextCurrent&&!attentionContextCurrent()){skipAmbient("ambient_pending","context_recalled");return;}
        if (!ambient || explicitReply || singleApprovalId || holdControl) this.store.appendTraceStep({
          batchId: batch.id, stage: "gate1_triage",status:"skipped",
          summary: "主人明确指向本助理，直接进入主助理。",
          detail: {reception:"authorized_main"},
        });
        const receipt=batch.eventIds.map(id=>this.store.inbox.getBySourceRef(id)).find(x=>x!==undefined);
        this.store.appendTraceStep({
          batchId: batch.id,
          stage: "context_assemble",status:"ok",
          summary: ambientReview ? "主人群消息进入本助理自行判断。" : "主人消息进入主助理。",
          detail: { reception: "authorized_main", ambientReview,
            ingressToDispatchMs:Math.max(0,Date.now()-(receipt?.receivedAt??Date.parse(batch.createdAt))),
            batchToDispatchMs:Math.max(0,Date.now()-Date.parse(batch.createdAt)) },
        });
        const finalizeOwnerSuccess = (desktopSummary: string) => {
          if (this.closed) return;
          const sentOutbound = this.store.listRecentOutboundMessages({
            channelId: message.channelId,
            chatId: message.address.chatId,
            sinceIso: startedAt,
            limit: 20,
          }).filter((outbound) => outbound.replyToMessageId
            ? outbound.replyToMessageId === message.platformMessageId
            : !ambientReview && !message.address.inThread);
          if(ambientReview&&sentOutbound.length>0)for(const id of batch.eventIds)this.store.inbox.classifySource(id,"related");
          this.store.saveMessageBatch({
            ...batch,
            status: sentOutbound.length > 0 ? "replied" : "ignored",
            updatedAt: nowIso(),
          });
          this.store.appendTraceStep({
            batchId: batch.id,
            stage: "gate2_operator",
            status: "ok",
            summary:
              sentOutbound.length > 0
                ? `助理已主动向 IM 发送 ${sentOutbound.length} 条消息/卡片。`
                : "助理已完成处理（本轮未向 IM 主动回复）。",
            detail: {
              runtime: "owner_direct",
              activeOutboundCount: sentOutbound.length,
              desktopSummaryLength: desktopSummary.length,
              ambientReview,
              operatorDurationMs:Math.max(0,Date.now()-Date.parse(startedAt)),
            },
          });
        };
        const finalizeOwnerFailure = async (error: unknown) => {
          if (this.closed) return;
          const msg = error instanceof Error ? error.message : String(error);
          this.store.saveMessageBatch({
            ...batch,
            status: "failed",
            error: msg,
            updatedAt: nowIso(),
          });
          const errorReply = ambientReview ? {sent:false} : await this.replyOwnerFailureToIm(batch, message, error);
          if (this.closed) return;
          this.store.appendTraceStep({
            batchId: batch.id,
            stage: "gate2_operator",
            status: "error",
            summary: "直进助理处理失败",
            detail: {
              errorReplySent: errorReply.sent,
              ...(errorReply.deduplicated ? { errorReplyDeduplicated: true } : {}),
              ...(errorReply.messageId ? { errorReplyMessageId: errorReply.messageId } : {}),
              ...(errorReply.sendError ? { errorReplyError: errorReply.sendError } : {}),
            },
            error: msg,
          });
          this.deps.reportError?.(error);
        };
        const ownerResult = await this.deps.runOwnerOperator({
          batch,
          triageRun: syntheticRun,
          ...(ambientReview?{ambientReview:true,ambientContext:ambientReviewContext??""}:expandedPositiveContext?{ambientContext:expandedPositiveContext}:{}),
          ...(singleApprovalId ? { singleApprovalId } : {}),
          message,
          principal,
        });
        if (ownerResult && typeof ownerResult === "object" && "completion" in ownerResult) {
          if (!deferredSettle) {
            const desktopSummary = await ownerResult.completion;
            finalizeOwnerSuccess(desktopSummary);
          } else {
            const tracked = ownerResult.completion
              .then(
                (desktopSummary) => {
                  finalizeOwnerSuccess(desktopSummary);
                  deferredSettle.onSettled();
                },
                async (error) => {
                  await finalizeOwnerFailure(error);
                  deferredSettle.onFailed(error);
                },
              )
              .finally(() => {
                this.activeOwnerRuns.delete(tracked);
                if (!this.closed) this.notifyChanged();
              });
            this.activeOwnerRuns.add(tracked);
            return { deferred: true };
          }
        } else {
          finalizeOwnerSuccess(ownerResult);
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.store.saveMessageBatch({
          ...batch,
          status: "failed",
          error: msg,
          updatedAt: nowIso(),
        });
        const errorReply = ambientReview ? {sent:false} : await this.replyOwnerFailureToIm(batch, message, error);
        this.store.appendTraceStep({
          batchId: batch.id,
          stage: "gate2_operator",
          status: "error",
          summary: "直进助理处理失败",
          detail: {
            errorReplySent: errorReply.sent,
            ...(errorReply.deduplicated ? { errorReplyDeduplicated: true } : {}),
            ...(errorReply.messageId ? { errorReplyMessageId: errorReply.messageId } : {}),
            ...(errorReply.sendError ? { errorReplyError: errorReply.sendError } : {}),
          },
          error: msg,
        });
        this.deps.reportError?.(error);
      } finally {
        if (!this.closed) this.notifyChanged();
      }
      return { deferred: false };
    }

    // Non-owner direct isolated reception with the same configured assistant runtime:
    // strictly enforces SQL visibility isolation and never touches Owner's privileged runtime.
    if (principal.role !== "owner") {
      try {
        const startedAt = nowIso();
        const attachmentSummary = batch.attachments.map(
          (att) => att.fileName || att.unsupportedReason || att.kind,
        );
        const state = await this.assembleTriageState({
          memoryCaller,
          policyRevision: currentPolicy.revision,
          platform: message.platform,
          chatType: batch.chatType,
          chatId: batch.chatId,
          threadKey: batch.threadKey,
          ...(typeof message.rawMeta.parentId==="string"?{clarificationOrigin:{channelId:message.channelId,messageId:message.rawMeta.parentId}}:{}),
          principal,
          batchId: batch.id,
          combinedText: batch.combinedText,
          attachmentSummary,
        });
        const group = this.groupContext(batch, message);
        if (group) state.message.groupContext = group;
        const syntheticRun: TriageRunRecord = {
          id: `trg_ext_direct_${batch.id}`,
          batchId: batch.id,
          isDryRun: false,
          policyRevision: currentPolicy.revision,
          backend: "llm",
          providerId: "direct",
          modelId: "direct",
          state,
          renderedPrompt: {},
          decision: {
            backend: "llm",
            workScope: "operator_direct",
            workScopeConfidence: 1,
            targetProjectPath: "none",
            targetProjectConfidence: 1,
            targetThreadId: "none",
            targetThreadConfidence: 1,
            localKnowledgeSufficient: false,
            localKnowledgeSufficientProb: 0,
            needsClarification: false,
            needsClarificationProb: 0,
            injectionRisk: false,
            injectionRiskProb: 0,
            rationale: "direct_external_reception",
          },
          gateOutcome: "to_operator",
          gateReason: "直进外部隔离接待：跳过第一关分诊，由隔离接待池按权限边界回复。",
          latencyMs: 0,
          createdAt: startedAt,
        };
        this.store.appendTraceStep({
          batchId: batch.id,
          stage: "gate1_triage",
          status: "skipped",
          summary: "当前消息跳过意图分类，直接进入同事会话。",
          detail: { principalRole: principal.role },
        });
        await this.handleGate1Outcome(batch, syntheticRun, message, principal, currentPolicy.bundle, ambient);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.store.saveMessageBatch({
          ...batch,
          status: "failed",
          error: msg,
          updatedAt: nowIso(),
        });
        this.store.appendTraceStep({
          batchId: batch.id,
          stage: "gate2_operator",
          status: "error",
          summary: "外部隔离接待处理失败",
          detail: {},
          error: msg,
        });
        this.deps.reportError?.(error);
      } finally {
        this.notifyChanged();
      }
      return;
    }

    this.store.saveMessageBatch({...batch,status:"failed",error:"未配置受授权的助理入口",updatedAt:nowIso()});
  }

  private colleagueProjectCandidates(principal:PrincipalRecord,chatId:string,group:boolean) {
    return this.listEnabledProjects().filter(p=>principal.allowedProjects.includes(p.projectPath)&&(!group||p.boundChatIds.includes(chatId)))
      .map(p=>({projectRef:createHash("sha256").update(p.projectPath).digest("hex"),name:p.displayName,description:p.description??"",path:p.projectPath}));
  }

  private async handleGate1Outcome(
    batch: MessageBatchRecord,
    run: TriageRunRecord,
    message: NormalizedInboundMessage,
    principal: PrincipalRecord,
    policy: OperatorPolicyBundle,
    discretionary=false,
  ): Promise<void> {
    const decision = run.decision;
    if (!decision) return;

    if(principal.role==="owner" || run.gateOutcome!=="to_operator")throw new Error("旧业务分诊结果不可触发新工作");
    const auth=this.topicAuthority(message,principal);
    if(!this.verifyTopicAuthority(auth))throw new Error("原请求授权已失效");
    const replyToOrigin=async(text:string)=>this.sendViaOutbox(message.address,"send_message",{text},
      {replyInThread:Boolean(message.address.inThread)},`reception:${message.platformMessageId}`,auth);

    const engineering = decision.workScope === "project_agent_mutate" || decision.workScope === "project_agent_readonly";
    const useAgent = Boolean(this.deps.colleagueHome);
    const imOnly = useAgent || this.deps.imOnlyApprovals;
    let result: ReceptionResult | undefined;
    if (useAgent || !engineering) {
      try {
        result = await this.invokeIsolatedExternalReception({ batch, triageRun: run, message, principal, policy, discretionary });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.store.saveMessageBatch({ ...batch, status: "failed", error: reason, updatedAt: nowIso() });
        this.store.appendTraceStep({
          batchId: batch.id, stage: "gate2_operator", status: "error", summary: "同事消息处理失败",
          detail: { runtime: "external_isolated" }, error: reason,
        });
        this.deps.reportError?.(error);
        if (!discretionary&&(!useAgent || this.colleagueChannelEnabled(message)) && this.registry.get(message.channelId)) {
          await replyToOrigin(error instanceof ColleagueImageError || error instanceof UnsupportedIsolationError ? error.message : "抱歉，这次处理消息时出错了，请稍后重试。");
        }
        return;
      }
    }
    if(result&&"quiet" in result){
      // Actual scoped Agent chose not to participate; not a classifier drop.
      this.store.saveMessageBatch({...batch,status:"ignored",updatedAt:nowIso()});
      for(const id of batch.eventIds)this.store.inbox.classifySource(id,"ambient_quiet");
      this.store.appendTraceStep({batchId:batch.id,stage:"gate2_operator",status:"ok",summary:"同事接待助理判断无需主动回复。",detail:{runtime:"external_isolated",agentQuiet:true}});
      return;
    }
    if(result&&"documentRequest" in result){
      const url=result.documentRequest.url;
      if(!["trusted","colleague"].includes(principal.role)||!extractFeishuDocUrlsFromText(batch.combinedText).includes(url)||
         !this.verifyTopicAuthority(auth))throw new Error("文档收录请求来源或权限无法核实。");
      // Validate the supplied document identity independently of model selection.
      parseFeishuDocumentUrl(url);
      const sent=await this.notifyOwnerExternalDocLinks([url],principal,message);
      this.store.saveMessageBatch({...batch,status:sent?"awaiting_owner":"ignored",updatedAt:nowIso()});
      return;
    }
    const application = result && "projectRequest" in result ? result.projectRequest : undefined;
    const requestText = application ? `${batch.combinedText}\n\n[申请范围及影响] ${application.scope}` : batch.combinedText;
    const chosen = application?.projectRef?this.colleagueProjectCandidates(principal,batch.chatId,batch.chatType==="group")
      .find(p=>p.projectRef===application.projectRef):undefined;
    if(application?.projectRef&&!chosen)throw new Error("申请项目已不在当前授权候选中。");
    // Only a semantic selection by the isolated Agent may prefill a project.
    // No implicit choice just because one project happens to be available.
    const resolvedProjectPath = application?(chosen?.path??""):"";
    // Legacy pending approvals can only be amended by an exact original-message reference,
    // never by matching the chat, time window or a free-text guess alone.
    const existingClarificationCard = typeof message.rawMeta.parentId === "string" ? this.findActiveClarificationCard(
      principal.id,
      message.address.chatId,
      message.address.threadKey,
      message.address.chatType,
      {channelId:message.channelId,messageId:message.rawMeta.parentId},
    ) : undefined;
    if (!imOnly && existingClarificationCard && application) {
      const mergedRaw = `${existingClarificationCard.rawMessage}\n\n[补充澄清] ${batch.combinedText}`;
      const nextProjectPath = existingClarificationCard.projectPath || resolvedProjectPath;
      const nextMode =
        existingClarificationCard.mode === "execute" || application.mode === "execute"
          ? "execute"
          : "readonly";
      const updatedCard = this.store.saveRequestCard({
        ...existingClarificationCard,
        projectPath: nextProjectPath,
        mode: nextMode,
        rawMessage: mergedRaw,
        summary: mergedRaw.slice(0, 300),
        updatedAt: nowIso(),
      });
      const isFirstForRequester =
        this.store.listRequestCards(200).filter((c) => c.requesterPrincipalId === principal.id).length <= 1;
      const patchedSpec = this.buildOwnerRequestCardSpec(updatedCard, principal, isFirstForRequester);
      await this.patchOwnerRequestCard(updatedCard, patchedSpec);

      if (this.registry.get(message.channelId)) {
        await replyToOrigin("已将补充说明同步到原需求，等待负责人确认。");
      }
      this.store.saveMessageBatch({
        ...batch,
        status: "awaiting_owner",
        updatedAt: nowIso(),
      });
      this.store.appendTraceStep({
        batchId: batch.id,
        stage: "gate2_operator",
        status: "waiting",
        summary: `已将补充澄清合并到 10 分钟活跃需求卡 ${updatedCard.id}（未重复建卡），并已刷新主人审批卡片。`,
        detail: {
          runtime: "external_isolated",
          mergedIntoRequestCardId: updatedCard.id,
          principalRole: principal.role,
        },
      });
      return;
    }

    const other = imOnly && result && "ownerRequest" in result ? result.ownerRequest : undefined;
    if (!result || "projectRequest" in result || other) {
      const mode = application?.mode ?? (decision.workScope === "project_agent_mutate" ? "execute" : "readonly");
      const allCards = this.store.listRequestCards(200);
      const hourlyLimit = Math.max(1, policy.flowControl.nonOwnerHourlyCardLimit ?? 6);
      const oneHourAgoIso = new Date(Date.now() - 60 * 60_000).toISOString();
      const recentCardsBySender = allCards.filter(
        (c) => c.requesterPrincipalId === principal.id && c.createdAt >= oneHourAgoIso,
      );
      if (recentCardsBySender.length >= hourlyLimit) {
        const limitMsg = `你在最近 1 小时内已提交 ${recentCardsBySender.length} 张需求卡（每小时上限 ${hourlyLimit} 张），请稍后再提交或直接联系主人处理。`;
        this.store.appendTraceStep({
          batchId: batch.id,
          stage: "gate2_operator",
          status: "skipped",
          summary: `触发非主人每小时建需求卡上限（${recentCardsBySender.length}/${hourlyLimit}），已拦截建卡。`,
          detail: { principalId: principal.id, hourlyLimit, recentCount: recentCardsBySender.length },
        });
        await replyToOrigin(limitMsg);
        this.store.saveMessageBatch({ ...batch, status: "ignored", updatedAt: nowIso() });
        return;
      }
      const isFirstCardForRequester = !allCards.some(
        (c) => c.requesterPrincipalId === principal.id,
      );
      const { id: cardId, seq } = this.store.allocateRequestCardId();
      const requesterName = principal.displayName || (imOnly ? "这位同事" : principal.id);
      const title = `${requesterName} 的${mode === "execute" ? "代码/修改" : "排查"}请求`;

      // Link to real Mori ProjectTodoStore when projectPath is resolved
      let todoId: string | undefined;
      if (!imOnly && resolvedProjectPath && this.deps.projectTodos) {
        try {
          const created = this.deps.projectTodos.createTodo({
            projectPath: resolvedProjectPath,
            text: `[IM 外部需求 ${cardId}] 来自 ${requesterName}（${message.channelId} / ${message.address.chatId}）：\n${requestText}`,
          });
          todoId = created.id;
        } catch (error) {
          this.deps.reportError?.(error);
        }
      }

      const now = nowIso();
      const proposed: RequestCardRecord = {
        id: cardId,
        batchId: batch.id,
        channelId: message.channelId,
        originAddress: message.address,
        requesterPrincipalId: principal.id,
        requesterName,
        projectPath: resolvedProjectPath,
        mode,
        title,
        summary: requestText.slice(0, 300),
        rawMessage: requestText,
        ...(todoId ? { todoId } : {}),
        status: "pending_owner",
        createdAt: now,
        updatedAt: now,
      };
      if (imOnly) {
        return this.requestImAuthorization(proposed, seq, batch, application?.scope ?? other ?? batch.combinedText, other ? "other" : "project");
      }
      let cardRecord = this.store.saveRequestCard(proposed, seq);

      // Send interactive approval card to Owner (plus quick-promotion button on requester's first card)
      const ownerCardSpec = this.buildOwnerRequestCardSpec(
        cardRecord,
        principal,
        isFirstCardForRequester,
      );

      const sentOwner = await this.notifyOwnerAlert({
        originChannelId: message.channelId,
        title: ownerCardSpec.title,
        body: ownerCardSpec.markdownBody,
        card: ownerCardSpec,
        jobId: cardRecord.id,
      });
      if (this.store.getRequestCard(cardId)?.status !== "pending_owner" || this.resolvingCards.has(cardId)) return;
      if (sentOwner) {
        cardRecord = this.store.saveRequestCard({
          ...cardRecord,
          ownerCardChannelId: sentOwner.channelId,
          ...(sentOwner.messageId ? { ownerCardMessageId: sentOwner.messageId } : {}),
          updatedAt: nowIso(),
        });
      }

      const ackText = "已登记需求，等待负责人确认。";
      if (this.registry.get(message.channelId)) {
        await replyToOrigin(ackText);
      }
      this.store.saveMessageBatch({
        ...batch,
        status: "awaiting_owner",
        updatedAt: nowIso(),
      });
      this.store.appendTraceStep({
        batchId: batch.id,
        stage: "gate2_operator",
        status: "waiting",
        summary: `已创建外部需求审批卡 ${cardRecord.id}${todoId ? `（联动待办 ${todoId}）` : ""}，${sentOwner ? "已通知主人确认" : "未能私信主人，请在桌面端审核"}。`,
        detail: {
          runtime: "external_isolated",
          requestCardId: cardRecord.id,
          todoId,
          principalRole: principal.role,
          targetProjectPath: resolvedProjectPath || "ambiguous",
        },
      });
      return;
    }

    let reply: string;
    let notified = false;
    if ("ownerRequest" in result) {
      const source = batch.chatType === "group"
        ? await this.resolveChatName(message.channelId, batch.chatId) || batch.chatId : "私聊";
      const sent = await this.notifyOwnerAlert({
        originChannelId: message.channelId,
        jobId: batch.id,
        title: "同事请求需要你确认",
        body: [
          `来源：${source} · ${principal.displayName || principal.id}`,
          `对方原话：${batch.combinedText.slice(0, 300)}`,
          `待核实事项：${result.ownerRequest.slice(0, 300)}`,
          "尚未执行。请核实原消息。如同意，请在原群或私聊中向助理明确说明允许的操作和范围。",
        ].join("\n"),
        plainText: true,
      });
      notified = Boolean(sent);
      reply = notified ? "这一步需要负责人确认，我已私下通知负责人，暂未执行。"
        : "这一步需要负责人确认，但我没能联系上负责人，请联系负责人确认。";
    } else {
      reply = result.reply;
    }
    await replyToOrigin(reply);
    const failed = "ownerRequest" in result && !notified;
    const summary = failed ? "未能通知主人确认同事请求" : notified ? "已私信主人，等待确认" : "已回复同事消息";
    this.store.saveMessageBatch({
      ...batch, status: failed ? "failed" : notified ? "awaiting_owner" : "replied",
      ...(failed ? { error: summary } : {}), updatedAt: nowIso(),
    });
    this.store.appendTraceStep({
      batchId: batch.id, stage: "gate2_operator", status: failed ? "error" : notified ? "waiting" : "ok",
      summary, detail: { runtime: "external_isolated", replyLength: reply.length },
    });
  }

  private async requestImAuthorization(
    card: RequestCardRecord, seq: number, batch: MessageBatchRecord,
    scope: string, kind: "project" | "other",
  ) {
    const group = card.originAddress.chatType === "group";
    const owner = this.store.getPrincipal(OWNER_PRINCIPAL_ID);
    const identities = owner?.identities.filter(i => i.channelId === card.channelId) ?? [];
    const identity = identities.find(i => i.sourceChatIds.includes(card.originAddress.chatId)) ?? identities[0];
    const fail = async (reason: string) => {
      this.store.saveMessageBatch({ ...batch, status: "failed", error: reason, updatedAt: nowIso() });
      await this.registry.sendText(card.originAddress, reason + "，本次操作未执行。", { replyInThread: Boolean(card.originAddress.inThread) });
    };
    if (!identity) return fail("当前机器人没有绑定可联系的主人账号");
    const clean = (value: string) => value.replace(/[<>\r\n\u202a-\u202e\u2066-\u2069]/g, " ").trim();
    const action = clean(scope);
    if (!action || action.length > 500) return fail("申请范围不够明确，请缩小到一个具体操作");
    if (!group && normalizeFeishuChannelConfig(this.store.getChannelPublic(card.channelId)?.config ?? {}).directMessageMode === "disabled")
      return fail("当前飞书机器人未启用私聊，无法接收主人授权");
    const project = kind === "project" && card.projectPath
      ? this.store.getProjectProfile(card.projectPath)?.displayName : undefined;
    const reason = kind === "other" ? "该操作超出申请人的当前权限"
      : card.mode === "execute" ? "本次需要修改项目，申请人没有直接修改权限" : "需要只读检查项目，当前会话无权访问源码或日志";
    const target = project ? "（项目 " + clean(project) + "）" : "";
    const suffix = kind === "project" && !project ? " 项目名" : "";
    const notice = [
      clean(card.requesterName) + " 需要你授权一次。" + reason + "。",
      "申请范围" + target + "：" + action,
      "仅限本次，24 小时内有效。结果将回复原会话。",
      "请回复「同意 " + card.id + suffix + "」或「拒绝 " + card.id + "」。",
    ].join("\n");
    this.store.createImApproval({ ...card, rawMessage: action, summary: action.slice(0, 300) },
      seq, identity.platformUserId, action, kind);
    try {
      const sent = group
        ? await this.registry.sendText(card.originAddress, notice, {
            mentions: [{ platformUserId: identity.platformUserId, displayName: identity.rawName || "主人" }],
            replyInThread: Boolean(card.originAddress.inThread),
          })
        : await this.registry.sendDirectToUser(card.channelId, identity.platformUserId, { text: notice });
      if (!sent.messageId) throw new Error("飞书未返回授权消息标识");
      this.store.markImApprovalSent(card.id, sent.messageId);
    } catch (error) {
      this.deps.reportError?.(error);
      this.store.saveRequestCard({ ...card, rawMessage: action, status: "expired", updatedAt: nowIso(), resolvedAt: nowIso() });
      return fail("未能确认授权请求已送达主人");
    }
    this.store.saveMessageBatch({ ...batch, status: "awaiting_owner", updatedAt: nowIso() });
    this.store.appendTraceStep({ batchId: batch.id, stage: "gate2_operator", status: "waiting",
      summary: "已在飞书请求单次授权", detail: { requestCardId: card.id } });
    if (!group) await this.registry.sendText(card.originAddress, "已通过飞书向主人申请单次授权，尚未执行。");
  }

  private imDecision(message: NormalizedInboundMessage) {
    if (message.platform !== "feishu" || message.senderType === "app" || message.attachments.length ||
        (message.rawMeta.messageType && message.rawMeta.messageType !== "text")) return;
    const match = /^(同意|批准|拒绝)(?:\s+(RC-\d+))?(?:\s+([^\r\n]+))?$/iu.exec(message.text.trim());
    if (!match) return;
    const parent = message.rawMeta.parentId ?? message.rawMeta.quotedMessageId;
    const quoted = typeof parent === "string" && this.store.imApprovalForReply(message.channelId, parent);
    const id = match[2]?.toUpperCase() ?? quoted;
    if (!id || !this.store.imApproval(id)) return;
    return { id, reject: match[1] === "拒绝", project: match[3]?.trim(), mismatch: !!quoted && quoted !== id };
  }

  private async handleImDecision(
    decision: NonNullable<ReturnType<OperatorHost["imDecision"]>>,
    message: NormalizedInboundMessage, principal: PrincipalRecord, batch: MessageBatchRecord,
  ) {
    const { id } = decision;
    const card = this.store.getRequestCard(id);
    const approval = this.store.imApproval(id);
    const respond = async (text: string) => {
      await this.registry.sendText(message.address, text, { replyInThread: Boolean(message.address.inThread) });
      this.store.saveMessageBatch({ ...batch, status: "replied", updatedAt: nowIso() });
    };
    if (!card || !approval || decision.mismatch || principal.role !== "owner" ||
        approval.owner_id !== message.senderPlatformId || card.channelId !== message.channelId ||
        card.originAddress.chatType !== message.address.chatType ||
        (message.address.chatType === "group" && (card.originAddress.chatId !== message.address.chatId ||
          (card.originAddress.inThread ? card.originAddress.threadKey : "") !==
          (message.address.inThread ? message.address.threadKey : "")))) {
      return respond("仅限收到申请的主人在原会话确认，未执行。");
    }
    if (approval.consumed_at || card.status !== "pending_owner" || !approval.message_id)
      return respond("该申请已处理或失效，不会重复执行。");
    if (this.store.dueRequestCards(nowIso(), id).length) {
      await this.expireRequest(card, nowIso());
      this.store.saveMessageBatch({ ...batch, status: "replied", updatedAt: nowIso() });
      return;
    }
    if (this.store.findPrincipalByIdentity(message.channelId, message.senderPlatformId)?.role !== "owner" ||
        !this.canSendFeishuNotification(card.channelId) || this.deps.isAssistantEnabledForFollowUp?.() === false)
      throw new Error("主人绑定或飞书通道已变更，未执行");
    const source = this.store.listInboundEventsByBatch(card.batchId)[0];
    const live = source && this.store.findPrincipalByIdentity(card.channelId, source.senderPlatformId);
    if (!source || live?.id !== card.requesterPrincipalId || !["trusted", "colleague"].includes(live.role))
      return respond("申请人身份已变更，未执行。");
    let projectPath = card.projectPath;
    if (!decision.reject && approval.kind === "project" && !projectPath) {
      const matches = this.listEnabledProjects().filter(p => p.displayName === decision.project || (decision.project && p.aliases.includes(decision.project)));
      if (matches.length !== 1) return respond("请指定唯一项目，回复「同意 " + id + " 项目名」。");
      projectPath = matches[0]!.projectPath;
    } else if (!decision.reject && decision.project) {
      return respond("不能修改申请范围。请按原申请确认或拒绝。");
    }
    if (!decision.reject && approval.kind === "other" && !this.deps.runOwnerOperator)
      return respond("当前助理无法执行该操作，尚未使用授权。");
    if (!this.store.consumeImApproval(id)) return respond("该授权已使用。");
    if (decision.reject || approval.kind === "project") {
      try {
        await this.applyRequestDecision({ requestCardId: id, action: decision.reject ? "reject" : "approve_direct",
          ...(projectPath ? { projectPathOverride: projectPath } : {}) });
        this.store.saveMessageBatch({ ...batch, status: "replied", updatedAt: nowIso() });
        if (!decision.reject) await respond("已收到本次授权，已提交处理。");
      } catch (error) {
        this.deps.reportError?.(error);
        if (this.store.getRequestCard(id)?.status === "pending_owner")
          this.store.saveRequestCard({ ...card, status: "expired", resolvedAt: nowIso(), updatedAt: nowIso() });
        await respond("未能确认处理结果，本次授权已失效，请核实进度后再申请。");
      }
      return;
    }
    const now = nowIso();
    this.store.saveRequestCard({ ...card, status: "approved_direct", resolvedAt: now, updatedAt: now,
      resolvedByPrincipalId: principal.id });
    // Only this authenticated owner turn receives the exact text shown in the approval.
    const origin = card.originAddress;
    const instruction = JSON.stringify({ singleApproval: id, scope: approval.scope, replyTo: origin });
    await this.executeReadyBatch({ ...batch, combinedText: "仅执行以下已确认的单次操作，结果回复指定原会话。不得更改权限或扩展范围。\n" + instruction },
      { ...message, address: origin, platformMessageId: source.platformMessageId, mentionedBot: true, rawMeta: {} },
      principal, id);
    const original = this.store.getMessageBatch(card.batchId);
    if (original) this.store.saveMessageBatch({ ...original,
      status: this.store.getMessageBatch(batch.id)?.status === "replied" ? "replied" : "failed", updatedAt: nowIso() });
  }

  private colleagueChannelEnabled(message: NormalizedInboundMessage) {
    if (this.closed || this.deps.isAssistantEnabledForFollowUp?.() === false ||
        !this.canSendFeishuNotification(message.channelId)) return false;
    const config = normalizeFeishuChannelConfig(this.store.getChannelPublic(message.channelId)!.config);
    if (message.address.chatType === "direct")
      return config.directMessageMode !== "disabled" && config.directMessageMode !== "owner_only";
    return (!config.groupRequireMention || message.mentionedBot) &&
      (config.groupScopeMode !== "allowlist" || config.allowedChatIds.includes(message.address.chatId));
  }

  private async invokeIsolatedExternalReception(input: {
    batch: MessageBatchRecord;
    triageRun: TriageRunRecord;
    message: NormalizedInboundMessage;
    principal: PrincipalRecord;
    policy: OperatorPolicyBundle;
    discretionary?:boolean;
  }): Promise<ReceptionResult> {
    if (this.deps.colleagueHome) {
      if (!this.deps.prepareColleagueSession) throw new Error("工作助理会话入口尚未接入");
      const key = colleagueScope(input.message, input.principal);
      const auth=this.topicAuthority(input.message,input.principal);
      const groupTopic=input.principal.role!=="guest"?this.grantTopicForVerifiedGroupQuote(input.message,auth):undefined;
      const ownReceipt=this.store.inbox.getBySourceRef(input.batch.eventIds[0]??"");
      const recordOwnTopicItem=(title:string)=>{
        if(!groupTopic||!ownReceipt||!this.verifyTopicAuthority(auth)||
          /\b(?:S-[a-f\d]{12}|W-\d{3,}|(?:wi|topic|scope|action|lease|smsg|worker)_[a-f\d-]{12,})\b/i.test(title))
          throw new Error("原同群事项授权或自然标题无效。");
        const current=this.store.inbox.get(ownReceipt.key);
        const live=this.grantTopicForVerifiedGroupQuote(input.message,auth);
        const event=current&&this.store.inboundEvent(current.sourceRef);
        const scope=this.store.topics.getScope(auth.scopeId);
        if(!current||!event||!scope||live?.id!==groupTopic.id||current.principalId!==auth.principalId||
          current.scopeId!==auth.scopeId||current.authorityVersion!==auth.authorityVersion||
          current.recalledAt!==undefined||["rejected","cancelled","unknown"].includes(current.state)||!event.textContent.trim())
          throw new Error("原群引用或记录权限已撤销。");
        const created=this.store.createTopicWorkItem({topicId:live.id,title,objective:event.textContent.trim(),
          auth,sourceKey:current.key,actionKey:"record-own-group-topic-request",
          reply:{requestRef:current.key,address:{platform:"feishu",channelId:event.channelId,chatId:event.chatId,
            threadKey:scope.threadKey,replyToMessageId:event.platformMessageId,replyInThread:scope.threadKey!=="main"}}});
        return {recorded:true as const,title:created.title};
      };
      return runColleagueAgent({
        ...input, home: this.deps.colleagueHome, store: this.store, knowledge: this.knowledge, memory: this.memory,
        projectCandidates:this.colleagueProjectCandidates(input.principal,input.batch.chatId,input.batch.chatType==="group").map(({path,...p})=>p),
        ...(groupTopic&&ownReceipt?{ownTopicItem:{contextKey:groupTopic.id,record:recordOwnTopicItem}}:{}),
        session: await this.deps.prepareColleagueSession(),
        collect: receive => {
          this.colleagueInputs.set(key, { batch: input.batch, receive });
          return () => { this.colleagueInputs.delete(key); };
        },
        enabled: () => this.colleagueChannelEnabled(input.message),
        download: (id, key) => this.downloadInboundImage(input.batch.channelId, id, key),
        downloadFile: (id, key, opts) => this.downloadInboundFile(input.batch.channelId, id, key, opts),
        signal: AbortSignal.any([this.colleagueStop.signal, AbortSignal.timeout(120_000)]),
      });
    }
    const verify = () => {
      const caller = {
        channelId: input.message.channelId,
        senderPlatformId: input.message.senderPlatformId,
        expectedPrincipalId: input.principal.id,
        ...(input.batch.chatType === "group" ? { group: true as const } : {}),
      };
      this.knowledge.verify(caller, input.triageRun.state.recalledKnowledge);
    };
    verify();
    if (this.deps.runExternalReception) {
      const reply = await this.deps.runExternalReception(input);
      verify();
      return typeof reply === "string" ? { reply } : reply;
    }
    const llmRoute = this.resolveStatelessChatRoute(input.policy);
    const { batch, message } = input;
    const sourceId = input.triageRun.state.message.groupContext?.imageSourceId;
    const source = sourceId && this.store.findInboundEventByPlatformMessageId(batch.channelId, sourceId);
    const attachments = source && source.chatId === batch.chatId && source.senderPlatformId === message.senderPlatformId
      ? source.attachments : batch.attachments;
    const images = [];
    try {
      const pictures = attachments.filter(att => att.kind === "image");
      if (sourceId && !pictures.length) throw new Error("追问对应的原图不可用");
      if (pictures.length > 5) return { reply: "一次最多能看 5 张图，请分开发送。" };
      for (const att of pictures) {
        if (!att.platformFileKey) throw new Error("图片缺少文件标识");
        const { bytes } = await this.downloadInboundImage(batch.channelId,
          att.platformMessageId || sourceId || message.platformMessageId, att.platformFileKey);
        images.push({ mediaType: detectInboundImageMediaType(bytes), data: bytes.toString("base64") });
      }
    } catch (error) {
      this.deps.reportError?.(error);
      return { reply: "我没能读取这张图，能重发一下或贴出图里的关键文字吗？" };
    }
    verify();
    const reply = await runIsolatedExternalReception({
      images,
      messageText: input.batch.combinedText,
      principal: input.principal,
      triageRun: input.triageRun,
      policy: input.policy,
      llmRoute,
      ...(input.discretionary?{discretionary:true}:{}),
      ...(this.deps.triageFetcher ? { fetcher: this.deps.triageFetcher } : {}),
    });
    verify();
    return reply;
  }

  private async expireRequest(card: RequestCardRecord, now: string) {
    this.store.saveRequestCard({ ...card, status: "expired", updatedAt: now, resolvedAt: now });
    const batch = this.store.getMessageBatch(card.batchId);
    if (batch) this.store.saveMessageBatch({ ...batch, status: "ignored", updatedAt: now });
    this.notifyChanged();
    if (this.canSendFeishuNotification(card.channelId)) {
      await this.registry.sendText(card.originAddress, `申请 ${card.id} 已过期，未执行。如仍需处理请重新申请。`);
    }
  }

  async resolveRequestCard(input: OperatorResolveRequestCardInput): Promise<RequestCardRecord> {
    const id = input.requestCardId.trim().toUpperCase();
    if (this.store.imApproval(id)) throw new Error("本次授权仅接受飞书原会话中的主人回复。");
    if (this.resolvingCards.has(id)) throw new Error("该申请正在处理中，请勿重复审批。");
    if (input.resolvedByPrincipalId && input.resolvedByPrincipalId !== OWNER_PRINCIPAL_ID)
      throw new Error("仅主人可以处理申请");
    this.resolvingCards.add(id);
    try {
      const now = nowIso();
      const expired = this.store.dueRequestCards(now, id)[0];
      if (expired) {
        await this.expireRequest(expired, now);
        throw new Error("审批已超过 24 小时，未执行");
      }
      return await this.applyRequestDecision(input);
    } finally {
      this.resolvingCards.delete(id);
    }
  }

  private async applyRequestDecision(input: OperatorResolveRequestCardInput): Promise<RequestCardRecord> {
    const cardId = input.requestCardId.trim().toUpperCase();
    const card = this.store.getRequestCard(cardId);
    if (!card) {
      throw new Error(`未找到需求审批卡：${cardId}`);
    }
    if (card.status !== "pending_owner") {
      throw new Error(`需求审批卡 ${card.id} 已处理（当前状态：${card.status}），请勿重复操作。`);
    }

    const resolverId = input.resolvedByPrincipalId || OWNER_PRINCIPAL_ID;
    const now = nowIso();

    if (input.action === "reject") {
      const note = input.note?.trim() || "负责人暂未批准此请求。";
      const rejected = this.store.saveRequestCard({
        ...card,
        status: "rejected",
        resolutionNote: note,
        resolvedByPrincipalId: resolverId,
        resolvedAt: now,
        updatedAt: now,
      });

      await this.patchOwnerRequestCard(rejected, {
        title: `已拒绝 · ${rejected.id}`,
        tone: "grey",
        markdownBody: `**请求人**：${rejected.requesterName}\n**处理结果**：已拒绝\n**说明**：${note}`,
      });

      if (this.registry.get(rejected.channelId)) {
        await this.registry
          .sendText(
            rejected.originAddress,
            `关于请求 ${rejected.id}：负责人暂未安排处理（${note}）。`,
            { replyInThread: Boolean(rejected.originAddress.inThread) },
          )
          .catch((error) => this.deps.reportError?.(error));
      }

      const batch = this.store.getMessageBatch(rejected.batchId);
      if (batch) {
        this.store.saveMessageBatch({ ...batch, status: "replied", updatedAt: now });
      }
      this.store.appendTraceStep({
        batchId: rejected.batchId,
        stage: "gate2_operator",
        status: "blocked",
        summary: `主人已拒绝需求卡 ${rejected.id}：${note}`,
        detail: { requestCardId: rejected.id, action: "reject" },
      });
      this.notifyChanged();
      return rejected;
    }

    if (this.deps.colleagueHome) {
      const origin = this.store.listInboundEventsByBatch(card.batchId)[0];
      const live = origin && this.store.findPrincipalByIdentity(card.channelId, origin.senderPlatformId);
      if (!origin || origin.chatId !== card.originAddress.chatId || live?.id !== card.requesterPrincipalId ||
        (live.role !== "colleague" && live.role !== "trusted") || resolverId !== OWNER_PRINCIPAL_ID)
        throw new Error("申请人或审批人身份已变更，不能派发");
    }
    // Approve (direct or review)
    const targetProjectPath = (input.projectPathOverride ?? card.projectPath).trim();
    if (!targetProjectPath || targetProjectPath === "ambiguous" || targetProjectPath === "none") {
      throw new Error(`批准需求卡 ${card.id} 前必须先指定明确的目标本地项目路径。`);
    }
    if (!this.dispatcher) {
      throw new Error("项目调度服务（OperatorDispatchService）尚未就绪，无法派发。");
    }
    this.dispatcher.requireEnabledProject(targetProjectPath);

    let todoId = card.todoId;
    if (!todoId && this.deps.projectTodos) {
      try {
        const created = this.deps.projectTodos.createTodo({
          projectPath: targetProjectPath,
          text: `[IM 外部需求 ${card.id}] 来自 ${card.requesterName}：\n${card.rawMessage}`,
        });
        todoId = created.id;
      } catch (error) {
        this.deps.reportError?.(error);
      }
    }

    const requester = this.store.getPrincipal(card.requesterPrincipalId);
    const effectivePrincipal: PrincipalRecord = requester
      ? {
          ...requester,
          // Explicit owner approval authorizes this single dispatch target project
          allowedProjects: [...new Set([...requester.allowedProjects, targetProjectPath])],
        }
      : {
          id: card.requesterPrincipalId,
          role: "colleague",
          displayName: card.requesterName,
          note: "",
          allowedProjects: [targetProjectPath],
          allowedDocScopes: [],
          autoDeliverReply: false,
          createdAt: now,
          updatedAt: now,
          identities: [],
        };

    // Historical cards may still carry the retired explicit "direct" action.
    // Preserve the original approval choice in audit status, but the only live
    // delivery path is a verified result review, not automatic direct output.
    const legacyDirectApproval = input.action === "approve_direct";
    const autoDeliverReply = false;
    const job = await this.dispatcher.enqueueAndMaybeStart({
      batchId: card.batchId,
      requestCardId: card.id,
      ...(todoId ? { todoId } : {}),
      principal: effectivePrincipal,
      approvedByPrincipalId: resolverId,
      originChannelId: card.channelId,
      originAddress: card.originAddress,
      projectPath: targetProjectPath,
      mode: card.mode,
      promptBrief: this.store.imApproval(card.id)?.scope ?? card.rawMessage,
      autoDeliverReply,
    });

    const approved = this.store.saveRequestCard({
      ...card,
      projectPath: targetProjectPath,
      ...(todoId ? { todoId } : {}),
      dispatchJobId: job.id,
      status: legacyDirectApproval ? "approved_direct" : "approved_review",
      ...(input.note?.trim() ? { resolutionNote: input.note.trim() } : {}),
      resolvedByPrincipalId: resolverId,
      resolvedAt: now,
      updatedAt: now,
    });

    const batch = this.store.getMessageBatch(approved.batchId);
    if (batch) {
      this.store.saveMessageBatch({
        ...batch,
        dispatchJobId: job.id,
        status: "dispatched",
        updatedAt: now,
      });
    }

    await this.patchOwnerRequestCard(approved, {
      title: `已同意并派发 · ${approved.id}`,
      tone: "green",
      markdownBody: [
        `**请求人**：${approved.requesterName}`,
        `**交付方式**：完成后等待结果验收`,
        `**目标项目**：\`${targetProjectPath}\``,
        `**调度任务**：\`${job.id}\`${job.threadId ? `（会话 \`${job.threadId}\`）` : ""}`,
        todoId ? `**关联待办**：\`${todoId}\`（已标记进行中）` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    });

    this.notifyChanged();
    return approved;
  }

  async resolveDraftReply(input: OperatorResolveDraftReplyInput): Promise<DispatchJobRecord> {
    if (!this.dispatcher) {
      throw new Error("项目调度服务尚未就绪。");
    }
    const result = await this.dispatcher.resolveDraftReply(input);
    this.notifyChanged();
    return result;
  }

  private async deliverOwnerQuestionReply(
    questionId: string,
    answer: string,
  ): Promise<{ threadId: string; projectName: string }> {
    const pending = this.pendingOwnerQuestions.get(questionId);
    if (!pending) {
      throw new Error(`该请示（${questionId}）不存在或已回复完成。`);
    }
    const text = `[主人回复请示 ${pending.id}]\n原问题：${pending.question}\n主人指示：${answer}`;
    await this.sendFollowUpViaBus({
      threadId: pending.threadId,
      text,
      clientCommandId: `op-owner-reply-${pending.id}`,
      ...(pending.jobId ? { jobId: pending.jobId } : {}),
      channelId: pending.channelId,
      extraMeta: { questionId: pending.id },
    });

    this.pendingOwnerQuestions.delete(questionId);

    if (pending.jobId) {
      const job = this.store.getDispatchJob(pending.jobId);
      if (job && job.status === "waiting_owner") {
        this.store.saveDispatchJob({
          ...job,
          status: "running",
          progressText: `主人已回复请示（${pending.id}），工作 Agent 继续执行中`,
          updatedAt: nowIso(),
        });
      }
    }
    if (pending.batchId) {
      this.store.appendTraceStep({
        batchId: pending.batchId,
        stage: "agent_exec",
        status: "ok",
        summary: `主人已回复工作 Agent 请示（${pending.id}）：${answer.slice(0, 140)}`,
        detail: {
          questionId: pending.id,
          threadId: pending.threadId,
          jobId: pending.jobId,
        },
      });
    }
    this.notifyChanged();
    return { threadId: pending.threadId, projectName: pending.projectName };
  }

  private enqueueHeldBacklogItem(item: {
    eventId: string;
    message: NormalizedInboundMessage;
    principal: PrincipalRecord;
    reason: string;
  }): void {
    if(this.heldBacklogItems.some(old=>old.eventId===item.eventId))return;
    this.heldBacklogItems.push(item);
    if (this.heldBacklogItems.length > 50) {
      this.heldBacklogItems.splice(0, this.heldBacklogItems.length - 50);
    }
    if (this.backlogFlushTimer) return;
    this.backlogFlushTimer = setTimeout(() => {
      this.backlogFlushTimer = null;
      void this.flushHeldBacklogSummaryCard().catch((error) => this.deps.reportError?.(error));
    }, 2_000);
    this.backlogFlushTimer.unref?.();
  }

  async flushHeldBacklogSummaryCard(): Promise<boolean> {
    if (this.closed || this.heldBacklogItems.length === 0) return false;
    const count = this.heldBacklogItems.length;
    const previewLines = this.heldBacklogItems.slice(0, 8).map((item, idx) => {
      const sender = item.principal.displayName || item.principal.id;
      const snippet = item.message.text.replace(/\s+/g, " ").trim().slice(0, 80);
      return `${idx + 1}. **${sender}**（${item.message.address.chatType === "group" ? "群聊" : "私聊"}）：${snippet}`;
    });
    if (count > 8) {
      previewLines.push(`… 其余 ${count - 8} 条已折叠`);
    }

    const card: OutboundCardSpec = {
      title: `离线积压汇总确认（${count} 条）`,
      tone: "orange",
      markdownBody: [
        `检测到 ${count} 条超过休眠/断线保护阈值的积压消息，已暂缓自动执行以防误触发：`,
        "",
        ...previewLines,
      ].join("\n"),
      buttons: [
        {
          label: `全部放行处理 (${count})`,
          style: "primary",
          actionName: "backlog_decision",
          value: { decision: "release" },
        },
        {
          label: "忽略这些积压",
          style: "danger",
          actionName: "backlog_decision",
          value: { decision: "ignore" },
        },
      ],
    };

    const originChannelId =
      this.heldBacklogItems[0]?.message.channelId ||
      this.store.getPublishedPolicy().bundle.operatorGuidance.ownerPrimaryAlertChannelId ||
      DEFAULT_FEISHU_CHANNEL_ID;
    const sent = await this.notifyOwnerAlert({
      originChannelId,
      title: card.title,
      body: card.markdownBody,
      card,
      jobId: `backlog_${Date.now()}`,
    });
    return Boolean(sent);
  }

  private async notifyOwnerExternalDocLinks(
    urls: string[],
    principal: PrincipalRecord,
    message: NormalizedInboundMessage,
  ): Promise<number> {
    let sentCount=0;
    for (const url of urls.slice(0, 3)) {
      const existing = (() => {
        try {
          const parsed = parseFeishuDocumentUrl(url);
          return this.store.findKnowledgeDocByRemote("feishu", parsed.token);
        } catch {
          return undefined;
        }
      })();
      if (existing) continue;

      const card: OutboundCardSpec = {
        title: "外部成员分享飞书文档 · 收录确认",
        tone: "blue",
        markdownBody: [
          `**分享人**：${principal.displayName || principal.id}（${principal.role}）`,
          `**文档链接**：${url}`,
          "非主人发送的文档链接不会自动覆盖本地知识库。是否批准拉取并收录为本地 Markdown 知识文档（默认仅主人可见，收录后可调整可见范围）？",
        ].join("\n"),
        buttons: [
          {
            label: "批准收录进知识库",
            style: "primary",
            actionName: "doc_ingest_decision",
            value: { url, decision: "approve" },
          },
          {
            label: "忽略",
            style: "default",
            actionName: "doc_ingest_decision",
            value: { url, decision: "ignore" },
          },
        ],
      };

      if(await this.notifyOwnerAlert({
        originChannelId: message.channelId,
        title: card.title,
        body: card.markdownBody,
        card,
        jobId: `ext_doc_${randomUUID().slice(0, 8)}`,
      }))sentCount++;
    }
    return sentCount;
  }

  private findActiveClarificationCard(
    principalId: string,
    chatId: string,
    threadKey: string,
    chatType: "direct" | "group",
    origin: {channelId:string;messageId:string},
    windowMs = 10 * 60_000,
  ): RequestCardRecord | undefined {
    const nowMs = Date.now();
    const pending = this.store
      .listRequestCards(50)
      .filter((card) => card.status === "pending_owner" && card.requesterPrincipalId === principalId && !this.store.imApproval(card.id));
    for (const card of pending) {
      if (card.originAddress.channelId !== origin.channelId ||
          card.originAddress.replyToMessageId !== origin.messageId ||
          card.originAddress.chatId !== chatId) continue;
      if (chatType === "group" && card.originAddress.threadKey !== threadKey) continue;
      const updatedMs = Date.parse(card.updatedAt || card.createdAt);
      if (Number.isFinite(updatedMs) && nowMs - updatedMs <= windowMs) {
        return card;
      }
    }
    return undefined;
  }

  private buildOwnerRequestCardSpec(
    cardRecord: RequestCardRecord,
    principal: PrincipalRecord,
    includeFirstCardQuickRoleButton: boolean,
  ): OutboundCardSpec {
    const projectLabel = cardRecord.projectPath
      ? this.store.getProjectProfile(cardRecord.projectPath)?.displayName ||
        path.basename(cardRecord.projectPath)
      : "待主人指定项目";
    const buttons: OutboundCardButton[] = [
      {
        label: "同意并直发结果",
        style: "primary",
        actionName: "request_card_decision",
        value: { requestCardId: cardRecord.id, decision: "approve_direct" },
      },
      {
        label: "同意（完成后审草稿）",
        style: "default",
        actionName: "request_card_decision",
        value: { requestCardId: cardRecord.id, decision: "approve_review" },
      },
      {
        label: "拒绝",
        style: "danger",
        actionName: "request_card_decision",
        value: { requestCardId: cardRecord.id, decision: "reject" },
      },
    ];
    if (
      includeFirstCardQuickRoleButton &&
      (principal.role === "colleague" || principal.role === "guest")
    ) {
      buttons.push({
        label: "设为信任协作者",
        style: "default",
        actionName: "promote_principal",
        value: {
          principalId: principal.id,
          targetRole: "trusted",
          requestCardId: cardRecord.id,
          ...(cardRecord.projectPath ? { projectPath: cardRecord.projectPath } : {}),
        },
      });
    }
    return {
      title: `外部需求审批 · ${cardRecord.id}`,
      tone: "orange",
      markdownBody: [
        `**请求编号**：\`${cardRecord.id}\``,
        `**请求人**：${cardRecord.requesterName}（${principal.role}）`,
        `**来源**：${cardRecord.originAddress.chatId} · ${cardRecord.originAddress.threadKey}`,
        this.deps.colleagueHome ? "申请 24 小时内有效，只批准本次操作。" : "",
        `**目标项目**：${projectLabel}${cardRecord.projectPath ? ` (\`${cardRecord.projectPath}\`)` : ""}`,
        `**任务类型**：${cardRecord.mode === "execute" ? "工程修改（将自动使用 Git Worktree 隔离）" : "只读排查"}`,
        cardRecord.todoId ? `**已建项目待办**：\`${cardRecord.todoId}\`` : "",
        `**需求内容**：\n> ${cardRecord.rawMessage.length > 1200
          ? cardRecord.rawMessage.slice(0, 560) + "…（中间省略，请核对原消息）…" + cardRecord.rawMessage.slice(-600)
          : cardRecord.rawMessage}`,
        `\n> 微信/文字审批请回复：\`直发 ${cardRecord.id}\`、\`同意 ${cardRecord.id}\` 或 \`拒绝 ${cardRecord.id} 理由\``,
      ]
        .filter(Boolean)
        .join("\n"),
      buttons,
    };
  }

  private async patchOwnerRequestCard(
    card: RequestCardRecord,
    spec: OutboundCardSpec,
  ): Promise<void> {
    if (!card.ownerCardChannelId || !card.ownerCardMessageId) return;
    const adapter = this.registry.get(card.ownerCardChannelId);
    if (!adapter?.capabilities.cardUpdateInPlace) return;
    try {
      await this.registry.patchCard(card.ownerCardChannelId, card.ownerCardMessageId, spec);
    } catch (error) {
      this.deps.reportError?.(error);
    }
  }

  private async notifyOwnerAlert(payload: {
    originChannelId: string;
    title: string;
    body: string;
    card?: OutboundCardSpec;
    plainText?: boolean;
    jobId: string;
  }): Promise<{ channelId: string; messageId?: string } | undefined> {
    const owner = this.store.getPrincipal(OWNER_PRINCIPAL_ID);
    const primaryChannelId =
      this.store.getPublishedPolicy().bundle.operatorGuidance.ownerPrimaryAlertChannelId ||
      this.defaultFeishuChannelId;

    // Origin-channel routing first, then configured owner primary channel (NEVER fall back to personal WeChat).
    const candidateChannels = [...new Set([payload.originChannelId, primaryChannelId])];
    for (const channelId of candidateChannels) {
      const adapter = this.registry.get(channelId);
      if (!adapter) continue;
      if (adapter.capabilities.directMessageByUser) {
        const ownerIdentity = owner?.identities.find((i) => i.channelId === channelId);
        if (!ownerIdentity) continue;
        try {
          if (!payload.plainText && adapter.capabilities.interactiveCards) {
            const sent = await this.registry.sendDirectToUser(channelId, ownerIdentity.platformUserId, {
              card: payload.card ?? {
                title: payload.title,
                tone: "orange",
                markdownBody: payload.body,
              },
            });
            return { channelId, messageId: sent.messageId };
          }
          const sent = await this.registry.sendDirectToUser(channelId, ownerIdentity.platformUserId, {
            text: `${payload.title}\n${payload.body}`,
          });
          return { channelId, messageId: sent.messageId };
        } catch (error) {
          this.deps.reportError?.(error);
        }
      }
    }
    return undefined;
  }

  private async handleCardAction(action: NormalizedCardAction): Promise<CardActionResponse> {
    if (action.actionName === "request_card_decision") {
      const requestCardId =
        typeof action.value.requestCardId === "string" ? action.value.requestCardId : "";
      const decision = action.value.decision;
      if (
        decision !== "approve_direct" &&
        decision !== "approve_review" &&
        decision !== "reject"
      ) {
        return { toast: { type: "error", content: "无效的审批动作。" } };
      }
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可审批外部需求卡片。" } };
      }
      try {
        const resolved = await this.resolveRequestCard({
          requestCardId,
          action: decision,
          resolvedByPrincipalId: operator.id,
        });
        return {
          toast: {
            type: "success",
            content:
              decision === "reject"
                ? `已拒绝 ${resolved.id}`
                : `已批准 ${resolved.id} 并开始处理`,
          },
        };
      } catch (error) {
        return {
          toast: {
            type: "error",
            content: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    const patchActionCard = async (card: OutboundCardSpec): Promise<void> => {
      const adapter = this.registry.get(action.channelId);
      if (adapter?.capabilities.cardUpdateInPlace && action.cardMessageId) {
        await this.registry
          .patchCard(action.channelId, action.cardMessageId, card)
          .catch((error) => this.deps.reportError?.(error));
      }
    };

    if (action.actionName === "ask_owner_reply") {
      const questionId = typeof action.value.questionId === "string" ? action.value.questionId.trim() : "";
      const answer = typeof action.value.answer === "string" ? action.value.answer.trim() : "";
      if (!questionId || !answer) {
        return { toast: { type: "error", content: "无效的请示回复参数。" } };
      }
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可回复工作 Agent 的请示。" } };
      }
      try {
        const result = await this.deliverOwnerQuestionReply(questionId, answer);
        await patchActionCard({
          title: `已回复请示 · ${result.projectName}`,
          tone: "green",
          markdownBody: `**主人选择/回复**：${answer}\n\n已转回工作会话 \`${result.threadId}\` 继续推进。`,
        });
        return {
          toast: { type: "success", content: `已回复并继续执行（${result.projectName}）` },
        };
      } catch (error) {
        return {
          toast: { type: "error", content: error instanceof Error ? error.message : String(error) },
        };
      }
    }

    if (action.actionName === "dispatch_job_cancel") {
      const jobId = typeof action.value.jobId === "string" ? action.value.jobId.trim() : "";
      if (!jobId || !this.dispatcher) {
        return { toast: { type: "error", content: "无法取消任务：任务 ID 或调度器不可用。" } };
      }
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      const job = this.store.getDispatchJob(jobId);
      if (!job) {
        return { toast: { type: "error", content: `未找到任务 ${jobId}。` } };
      }
      if (!operator || (operator.role !== "owner" && operator.id !== job.principalId)) {
        return { toast: { type: "warning", content: "仅主人或任务发起人可取消该任务。" } };
      }
      try {
        await this.dispatcher.cancelJob(jobId, `由 ${operator.displayName || operator.id} 在 IM 卡片上手动取消`);
        return { toast: { type: "info", content: "任务已取消" } };
      } catch (error) {
        return {
          toast: { type: "error", content: error instanceof Error ? error.message : String(error) },
        };
      }
    }

    if (action.actionName === "dispatch_job_reassign_picker") {
      const jobId = typeof action.value.jobId === "string" ? action.value.jobId.trim() : "";
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可改派任务目标项目。" } };
      }
      const job = jobId ? this.store.getDispatchJob(jobId) : undefined;
      if (!job) {
        return { toast: { type: "error", content: `未找到任务 ${jobId}。` } };
      }
      const others = this.listEnabledProjects()
        .filter((p) => p.projectPath !== job.projectPath)
        .slice(0, 6);
      if (others.length === 0) {
        return { toast: { type: "warning", content: "当前没有其他已启用的候选项目可供改派。" } };
      }
      await patchActionCard({
        title: "改派任务到其他项目",
        tone: "orange",
        markdownBody: `原任务 \`${job.id}\` 将被取消并在所选项目重新启动：\n\n> ${job.promptBrief.slice(0, 200)}`,
        buttons: others.map((proj) => ({
          label: proj.displayName,
          style: "primary",
          actionName: "dispatch_job_reassign",
          value: { jobId: job.id, projectPath: proj.projectPath },
        })),
      });
      return {
        toast: { type: "info", content: "请选择要改派的目标项目" },
      };
    }

    if (action.actionName === "dispatch_job_reassign") {
      const jobId = typeof action.value.jobId === "string" ? action.value.jobId.trim() : "";
      const projectPath = typeof action.value.projectPath === "string" ? action.value.projectPath.trim() : "";
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可改派任务。" } };
      }
      if (!jobId || !projectPath || !this.dispatcher) {
        return { toast: { type: "error", content: "无效的改派参数。" } };
      }
      const oldJob = this.store.getDispatchJob(jobId);
      if (!oldJob) {
        return { toast: { type: "error", content: `未找到原任务 ${jobId}。` } };
      }
      try {
        this.dispatcher.requireEnabledProject(projectPath);
        await this.dispatcher.cancelJob(oldJob.id, `主人已改派至 ${path.basename(projectPath)}`);
        const newJob = await this.dispatcher.enqueueAndMaybeStart({
          ...(oldJob.batchId ? { batchId: oldJob.batchId } : {}),
          principal: operator,
          approvedByPrincipalId: OWNER_PRINCIPAL_ID,
          ownerIdentity: { channelId: action.channelId, platformUserId: action.operatorPlatformId },
          originChannelId: oldJob.originChannelId,
          originAddress: oldJob.originAddress,
          projectPath,
          mode: oldJob.mode,
          promptBrief: oldJob.promptBrief,
          autoDeliverReply: oldJob.autoDeliverReply,
        });
        const newProjName = this.store.getProjectProfile(projectPath)?.displayName || path.basename(projectPath);
        await patchActionCard({
          title: `已改派 · ${newProjName}`,
          tone: "blue",
          markdownBody: `原任务 \`${oldJob.id}\` 已取消，新任务 \`${newJob.id}\` 已派发至 **${newProjName}**。`,
        });
        return {
          toast: { type: "success", content: `已改派到 ${newProjName}` },
        };
      } catch (error) {
        return {
          toast: { type: "error", content: error instanceof Error ? error.message : String(error) },
        };
      }
    }

    if (action.actionName === "backlog_decision") {
      const decision = action.value.decision;
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可处理离线积压消息。" } };
      }
      const items = this.heldBacklogItems.splice(0, this.heldBacklogItems.length);
      if (decision === "ignore") {
        for(const item of items){
          const entry=this.store.inbox.getBySourceRef(item.eventId);
          const claim=entry&&this.store.inbox.claim(entry.key);
          if(claim)this.store.inbox.settle(claim.key,claim.attemptId!,{state:"cancelled",reason:"主人确认忽略原离线请求"});
        }
        await patchActionCard({
          title: "已忽略离线积压消息",
          tone: "grey",
          markdownBody: `主人已忽略 ${items.length} 条离线期间的积压消息。`,
        });
        return {
          toast: { type: "info", content: `已忽略 ${items.length} 条离线积压消息` },
        };
      }
      if (decision === "release") {
        for (const item of items) {
          this.coordinator.submit({
            eventId: item.eventId,
            message: item.message,
            principal: item.principal,
          });
        }
        await patchActionCard({
          title: "已放行离线积压消息",
          tone: "green",
          markdownBody: `已将 ${items.length} 条离线积压消息依次放行进入分诊队列。`,
        });
        return {
          toast: { type: "success", content: `已放行 ${items.length} 条离线积压消息进入队列` },
        };
      }
      return { toast: { type: "error", content: "无效的积压处理操作。" } };
    }

    if (action.actionName === "doc_ingest_decision") {
      const url = typeof action.value.url === "string" ? action.value.url.trim() : "";
      const decision = action.value.decision;
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可决定是否将外部成员分享的文档收录进知识库。" } };
      }
      if (decision === "ignore" || !url) {
        await patchActionCard({
          title: "已忽略外链文档收录",
          tone: "grey",
          markdownBody: `主人已忽略收录该链接：${url || "（空）"}`,
        });
        return {
          toast: { type: "info", content: "已忽略该文档收录建议" },
        };
      }
      try {
        const res = await this.ingestKnowledgeUrl({
          url,
          channelId: action.channelId,
          visibilityScope: "owner_only",
        });
        await patchActionCard({
          title: `已收录 · ${res.doc.title}`,
          tone: "green",
          markdownBody: `已将外部成员分享的文档落盘到本地知识库（\`${res.doc.id}\`，共 ${res.doc.contentCharCount} 字，当前默认仅主人可见）。`,
        });
        return {
          toast: { type: "success", content: `已收录《${res.doc.title}》` },
        };
      } catch (error) {
        return {
          toast: { type: "error", content: error instanceof Error ? error.message : String(error) },
        };
      }
    }

    if (action.actionName === "doc_write_decision") {
      const requestId = typeof action.value.requestId === "string" ? action.value.requestId.trim() : "";
      const decision = action.value.decision;
      if (!requestId || (decision !== "approve" && decision !== "reject")) {
        return { toast: { type: "error", content: "无效的云文档写回审批参数。" } };
      }
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可确认或拒绝云文档写回操作。" } };
      }
      try {
        const res = await this.resolveDocWriteRequest({
          requestId,
          decision,
          channelId: action.channelId,
        });
        if (decision === "reject") {
          await patchActionCard({
            title: `已拒绝写回 · ${res.request.title}`,
            tone: "grey",
            markdownBody: `主人已拒绝本次飞书文档写回申请（\`${requestId}\`）。`,
          });
          return {
            toast: { type: "info", content: `已拒绝写回《${res.request.title}》` },
          };
        }
        await patchActionCard({
          title: `已写回飞书 · ${res.writeResult?.doc.title ?? res.request.title}`,
          tone: "green",
          markdownBody: [
            `已成功写回并同步本地知识库（共写入 ${res.writeResult?.blocksWritten ?? 0} 个文档块，版本 rev.${res.writeResult?.revisionId ?? "?"}）。`,
            res.writeResult?.sourceUrl ? `**文档链接**：${res.writeResult.sourceUrl}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        });
        return {
          toast: {
            type: "success",
            content: `已写回飞书（rev.${res.writeResult?.revisionId ?? "?"}）`,
          },
        };
      } catch (error) {
        return {
          toast: {
            type: "error",
            content: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    if (action.actionName === "thread_approval_decision") {
      const threadId = typeof action.value.threadId === "string" ? action.value.threadId.trim() : "";
      const toolUseId = typeof action.value.toolUseId === "string" ? action.value.toolUseId.trim() : "";
      const decision = action.value.decision;
      if (!threadId || !toolUseId || (decision !== "approved" && decision !== "rejected")) {
        return { toast: { type: "error", content: "无效的敏感操作审批参数。" } };
      }
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可审批工作 Agent 的敏感操作。" } };
      }
      if (!this.deps.resolveThreadApproval) {
        return { toast: { type: "error", content: "跨进程审批桥接未配置，请在桌面端手动审批。" } };
      }
      try {
        const res = await this.deps.resolveThreadApproval({
          threadId,
          toolUseId,
          decision,
          ...(decision === "rejected" ? { feedback: "主人通过飞书卡片拒绝了该操作。" } : {}),
        });
        const adapter = this.registry.get(action.channelId);
        if (adapter?.capabilities.cardUpdateInPlace && action.cardMessageId) {
          await this.registry
            .patchCard(action.channelId, action.cardMessageId, {
              title:
                decision === "approved"
                  ? "敏感操作审批 · 已允许"
                  : "敏感操作审批 · 已拒绝",
              tone: decision === "approved" ? "green" : "grey",
              markdownBody: [
                `**工作会话**：\`${threadId}\``,
                `**工具调用**：\`${toolUseId}\``,
                `**结果**：${
                  res.alreadyResolved
                    ? "该审批已在其他端处理完毕"
                    : decision === "approved"
                      ? "主人已允许本次操作，Agent 继续执行中"
                      : "主人已拒绝本次操作"
                }`,
              ].join("\n"),
            })
            .catch(() => {});
        }
        return {
          toast: {
            type: "success",
            content: res.alreadyResolved
              ? "该审批已被处理过"
              : decision === "approved"
                ? "已允许本次操作"
                : "已拒绝本次操作",
          },
        };
      } catch (error) {
        return {
          toast: {
            type: "error",
            content: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    if (action.actionName === "promote_principal") {
      const targetPrincipalId =
        typeof action.value.principalId === "string" ? action.value.principalId.trim() : "";
      const targetRole = action.value.targetRole;
      const projectPath =
        typeof action.value.projectPath === "string" ? action.value.projectPath.trim() : "";
      if (targetRole !== "trusted" && targetRole !== "colleague" && targetRole !== "guest") {
        return { toast: { type: "error", content: "无效的成员定级目标角色。" } };
      }
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可执行快捷定级操作。" } };
      }
      const target = this.store.getPrincipal(targetPrincipalId);
      if (!target || target.role === "owner") {
        return { toast: { type: "error", content: "未找到可定级的目标成员。" } };
      }
      const nextAllowedProjects = projectPath
        ? [...new Set([...target.allowedProjects, path.resolve(projectPath)])]
        : target.allowedProjects;
      const updated = this.updatePrincipal({
        id: target.id,
        role: targetRole,
        allowedProjects: nextAllowedProjects,
      });
      return {
        toast: {
          type: "success",
          content: `已将 ${updated.displayName || updated.id} 定级为 ${targetRole}${projectPath ? " 并授权该项目" : ""}`,
        },
      };
    }

    if (action.actionName === "memory_proposal_decision") {
      const proposalId = typeof action.value.proposalId === "string" ? action.value.proposalId : "";
      const decisionAction = action.value.action === "approve" ? "approve" : action.value.action === "reject" ? "reject" : undefined;
      const operator = this.store.findPrincipalByIdentity(action.channelId, action.operatorPlatformId);
      if (!operator || operator.role !== "owner") {
        return { toast: { type: "warning", content: "仅主人可审批记忆提议。" } };
      }
      if (!proposalId || !decisionAction) {
        return { toast: { type: "error", content: "记忆提议审批参数不完整。" } };
      }
      try {
        const result = this.resolveMemoryProposal(operator.id, {
          proposalId,
          action: decisionAction,
          resolvedByPrincipalId: operator.id,
        });
        return {
          toast: {
            type: "success",
            content:
              decisionAction === "approve"
                ? `已批准并入库：${result.savedMemory?.title ?? result.proposal.title}`
                : `已拒绝记忆提议 ${result.proposal.id}`,
          },
        };
      } catch (error) {
        return {
          toast: {
            type: "error",
            content: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    if (action.actionName === "pick_project") {
      // The normal Topic decision runtime no longer emits this legacy project
      // picker. Historical buttons are not authority to start a new job.
      return {toast:{type:"warning",content:"旧项目选择卡片已停用。原事项保持待核对，请在原话题重新确认项目和执行意图。"}};
    }

    return {
      toast: {
        type: "info",
        content: `未识别的卡片动作：${action.actionName}`,
      },
    };
  }

  private handleChannelStatusChanged(status: ChannelRuntimeStatus): void {
    if (this.closed) return;
    this.store.updateChannelRuntimeStatus(status.channelId, status.state, {
      error: status.error ?? null,
      ...(status.lastConnectedAt ? { lastConnectedAt: status.lastConnectedAt } : {}),
    });
    if (status.state === "connected") {
      this.outboxWorker.triggerSoon(150);
      this.recoverPendingInbound();
    }
    this.notifyChanged();
  }

  private assertChannelCanEnable(config: FeishuChannelConfig): void {
    if (config.processingMode === "observe_only") {
      return;
    }
    if (!this.activePipelineReady && !this.deps.runOwnerOperator && !this.deps.onAcceptedBatch) {
      throw new Error(
        "自动处理运行时尚未就绪，当前仅支持「仅观察模式」用于消息采集验证。",
      );
    }
  }

  private createFeishuAdapter(config: FeishuAdapterConfig): IMChannelAdapter {
    if (this.deps.createFeishuAdapter) {
      return this.deps.createFeishuAdapter(config);
    }
    return new FeishuIMAdapter(config);
  }

  private registerFeishuAdapterFromStore(channelId: string, cfg: FeishuChannelConfig): void {
    const secrets = this.store.getChannelSecrets(channelId);
    const appSecret = secrets?.appSecret?.trim() ?? "";
    if (!cfg.appId || !appSecret) {
      throw new Error(`通道 ${channelId} 缺少飞书 App ID 或已加密保存的 App Secret。`);
    }
    const adapter = this.createFeishuAdapter({
      channelId,
      appId: cfg.appId,
      appSecret,
      domain: cfg.domain,
      ...(this.deps.onDiagLog ? { onDiagLog: this.deps.onDiagLog } : {}),
    });
    this.registry.register(adapter);
  }

  private createEphemeralOrRegisteredFeishuAdapter(input: {
    channelId?: string;
    appId?: string;
    appSecret?: string;
    domain?: "feishu" | "lark";
  }): { adapter: IMChannelAdapter; channelId: string } {
    const channelId = input.channelId?.trim() || this.defaultFeishuChannelId;
    const saved = this.store.getChannelPublic(channelId);
    const savedCfg = normalizeFeishuChannelConfig(saved?.config);
    const appId = input.appId?.trim() || savedCfg.appId;
    const domain = input.domain ?? savedCfg.domain;
    const explicitSecret = input.appSecret?.trim();
    const storedSecret = explicitSecret
      ? explicitSecret
      : this.store.getChannelSecrets(channelId)?.appSecret?.trim() ?? "";

    if (!input.appId && !explicitSecret && !input.domain) {
      const existing = this.registry.get(channelId);
      if (existing) {
        return { adapter: existing, channelId };
      }
    }

    if (!appId || !storedSecret) {
      throw new Error("请先填写飞书 App ID 与 App Secret（或先保存凭据）。");
    }

    return {
      channelId,
      adapter: this.createFeishuAdapter({
        channelId,
        appId,
        appSecret: storedSecret,
        domain,
        ...(this.deps.onDiagLog ? { onDiagLog: this.deps.onDiagLog } : {}),
      }),
    };
  }

  private listChannelsWithLiveStatus(): IMChannelPublicRecord[] {
    return this.store.listChannelsPublic().map((channel) => {
      const adapter = this.registry.get(channel.id);
      const baseCapabilities = channel.platform === "feishu" ? FEISHU_CAPABILITIES : WECHAT_CAPABILITIES;
      const capabilities = adapter ? adapter.capabilities : { ...baseCapabilities, ...channel.capabilities };
      if (!adapter) return { ...channel, capabilities };
      const live = adapter.getStatus();
      return {
        ...channel,
        capabilities,
        status: live.state,
        ...(live.error ? { lastError: live.error } : {}),
        ...(live.lastConnectedAt ? { lastConnectedAt: live.lastConnectedAt } : {}),
      };
    });
  }

  notifyChanged(): void {
    if (this.closed) return;
    this.deps.broadcastChanged?.();
  }

  private handle(channel: string, handler: (...args: unknown[]) => unknown): void {
    if (!this.deps.ipcMain) return;
    this.deps.ipcMain.removeHandler(channel);
    this.deps.ipcMain.handle(channel, (_event, ...args) => handler(...args));
    this.ipcChannels.push(channel);
  }

  private registerIpcHandlers(): void {
    this.handle(C.snapshot, async () => {
      await this.refreshDispatchAccountOptions();
      return this.getSnapshot();
    });
    this.handle(C.setActivation, (input) =>
      this.setActivation(input as OperatorSetActivationInput),
    );
    this.handle(C.saveChannel, (input) =>
      this.saveFeishuChannel(input as OperatorSaveFeishuChannelInput),
    );
    this.handle(C.testChannel, (input) =>
      this.testFeishuChannel((input as OperatorTestChannelInput | undefined) ?? {}),
    );
    this.handle(C.toggleChannel, (input) =>
      this.toggleChannel(input as OperatorToggleChannelInput),
    );
    this.handle(C.listChats, (input) =>
      this.listFeishuChats((input as OperatorListChatsInput | undefined) ?? {}),
    );
    this.handle(C.listMembers, () => this.store.listPrincipals());
    this.handle(C.syncMembers, (channelId) =>
      this.syncMembers(typeof channelId === "string" && channelId ? channelId : this.defaultFeishuChannelId),
    );
    this.handle(C.updatePrincipal, (input) =>
      this.updatePrincipal(input as OperatorUpdatePrincipalInput),
    );
    this.handle(C.bindOwnerIdentity, (input) =>
      this.bindOwnerIdentity(input as OperatorBindOwnerIdentityInput),
    );
    this.handle(C.unbindOwnerIdentity, (input) =>
      this.unbindOwnerIdentity(input as OperatorUnbindOwnerIdentityInput),
    );
    this.handle(C.listProjects, () => this.listProjects());
    this.handle(C.saveProjectProfile, (input) =>
      this.saveProjectProfile(input as OperatorSaveProjectProfileInput),
    );
    this.handle(C.listBatches, (limit) =>
      this.store.listMessageBatches(typeof limit === "number" ? limit : 60),
    );
    this.handle(C.getTraceDetail, (batchId) =>
      this.getTraceDetail(String(batchId)),
    );
    this.handle(C.getPolicyState, () => this.getPolicyState());
    this.handle(C.savePolicyDraft, (payload) => {
      const { bundle, changeNote } = (payload ?? {}) as { bundle?: unknown; changeNote?: string };
      return this.savePolicyDraft(bundle, changeNote ?? "");
    });
    this.handle(C.publishPolicy, (payload) =>
      this.publishPolicy(
        payload as { bundle?: unknown; requireTriageModel?: boolean; changeNote?: string } | undefined,
      ),
    );
    this.handle(C.rollbackPolicy, (targetRevision) =>
      this.rollbackPolicy(Number(targetRevision)),
    );
    this.handle(C.classifyMessage, text => {
      if (typeof text !== "string" || !text.trim() || text.length > 8000) throw new Error("请输入一段简短的测试消息。");
      return this.classifyInboundJev(text.trim());
    });
    this.handle(C.listRequestCards, (limit) =>
      this.store.desktopRequestCards(typeof limit === "number" ? limit : 50),
    );
    this.handle(C.resolveRequestCard, (input) =>
      this.resolveRequestCard(input as OperatorResolveRequestCardInput),
    );
    this.handle(C.resolveDraftReply, (input) =>
      this.resolveDraftReply(input as OperatorResolveDraftReplyInput),
    );
    this.handle(C.saveMem0Settings, input => this.saveMem0Settings(input as SaveMem0SettingsInput));
    this.handle(C.listMemories, () => this.store.listMemories());
    this.handle(C.saveMemory, (input) =>
      this.saveMemory(OWNER_PRINCIPAL_ID, input as OperatorSaveMemoryInput),
    );
    this.handle(C.deleteMemory, (id) => this.deleteMemory(OWNER_PRINCIPAL_ID, String(id)));
    this.handle(C.mergeMemories, (input) =>
      this.mergeMemories(OWNER_PRINCIPAL_ID, input as OperatorMergeMemoriesInput),
    );
    this.handle(C.searchMemories, (input) =>
      this.searchMemories(input as OperatorSearchMemoriesInput),
    );
    this.handle(C.listMemoryProposals, (status) =>
      this.listMemoryProposals(
        typeof status === "string" ? (status as MemoryProposalStatus) : undefined,
      ),
    );
    this.handle(C.resolveMemoryProposal, (input) =>
      this.resolveMemoryProposal(OWNER_PRINCIPAL_ID, input as OperatorResolveMemoryProposalInput),
    );
    this.handle(C.listKnowledgeDocs, (limit) =>
      this.listKnowledgeDocs(typeof limit === "number" ? limit : 100),
    );
    this.handle(C.readKnowledgeDoc, (docId) =>
      this.readKnowledgeDoc(String(docId)),
    );
    this.handle(C.saveLocalKnowledgeDoc, (input) =>
      this.saveLocalKnowledgeDoc(input as OperatorSaveLocalKnowledgeInput),
    );
    this.handle(C.ingestKnowledgeUrl, (input) =>
      this.ingestKnowledgeUrl(input as OperatorIngestKnowledgeUrlInput),
    );
    this.handle(C.refreshKnowledgeDoc, (payload) => {
      if (typeof payload === "string") {
        return this.refreshKnowledgeDoc(payload);
      }
      const { id, channelId } = (payload ?? {}) as { id?: string; channelId?: string };
      return this.refreshKnowledgeDoc(String(id ?? ""), channelId);
    });
    this.handle(C.updateKnowledgeDocMeta, (input) =>
      this.updateKnowledgeDocMeta(input as OperatorUpdateKnowledgeMetaInput),
    );
    this.handle(C.deleteKnowledgeDoc, (docId) => this.deleteKnowledgeDoc(String(docId)));
    this.handle(C.knowledgePage, (input) => this.knowledgePage(input as OperatorSearchKnowledgeInput));
    this.handle(C.knowledgeCitation, (msg, ref) => this.knowledge.openCitation(String(msg), String(ref)));
    this.handle(C.configureKnowledge, (input) => this.configureKnowledge(input as KnowledgeConfig));
    this.handle(C.searchKnowledgeDocs, (input) =>
      this.searchKnowledgeDocs(input as OperatorSearchKnowledgeInput),
    );
    this.handle(C.writeKnowledgeFeishu, (input) =>
      this.writeKnowledgeFeishu(input as OperatorWriteKnowledgeFeishuInput),
    );
    this.handle(C.resolveDocWriteRequest, (input) =>
      this.resolveDocWriteRequest(input as OperatorResolveDocWriteRequestInput),
    );
    this.handle(C.setWorkRule, (id, event, action) => this.setWorkRule(id, event, action));
    this.handle(C.listWorkItems, (input) =>
      this.listWorkItems(input as OperatorListWorkItemsInput | undefined),
    );
    this.handle(C.getWorkItem, (id) => this.getWorkItemDetail(String(id)));
    this.handle(C.saveWorkItem, (input) =>
      this.saveExistingWorkItem(input as OperatorSaveWorkItemInput),
    );
    this.handle(C.appendWorkItemLog, (input) =>
      this.appendWorkItemLog(input as OperatorAppendWorkItemLogInput),
    );
    this.handle(C.deleteWorkItem, (input) =>
      this.deleteWorkItem(input as OperatorDeleteWorkItemInput),
    );
    this.handle(C.triggerWorkFollowUp, (input) =>
      this.triggerWorkFollowUp(input as OperatorTriggerWorkFollowUpInput | undefined),
    );
  }

  // ---------- Assistant Work Tracker & Proactive Follow-up Scanner ----------

  private startWorkFollowUpScanner(): void {
    if (this.closed || !this.deps.runWorkTrackerFollowUp) return;
    const intervalMs = this.deps.workFollowUpScanIntervalMs ?? 60_000;
    if (intervalMs <= 0) return;
    if (this.workFollowUpScanTimer) return;
    this.workFollowUpScanTimer = setInterval(() => {
      void this.runDueWorkFollowUpSweep("scheduled_scan").catch((error) => this.deps.reportError?.(error));
    }, intervalMs);
    this.workFollowUpScanTimer.unref?.();
    this.workFollowUpWarmupTimer = setTimeout(() => {
      this.workFollowUpWarmupTimer = null;
      void this.runDueWorkFollowUpSweep("scheduled_scan").catch((error) => this.deps.reportError?.(error));
    }, 15_000);
    this.workFollowUpWarmupTimer.unref?.();
  }

  setWorkRule(id: unknown, event: unknown, action: unknown): void {
    if (this.assistantKind !== "work" || id !== this.assistantId) throw new Error("请选择对应的工作助理。");
    this.store.setWorkRule(event, action);
    this.notifyChanged();
  }

  listWorkItems(input?: OperatorListWorkItemsInput): AssistantWorkItemRecord[] {
    return this.store.listWorkItems(input);
  }

  getWorkItemDetail(idOrCode: string, logLimit = 50): AssistantWorkItemDetail {
    const detail = this.store.getWorkItemDetail(idOrCode, logLimit);
    if (!detail) {
      throw new Error(`未找到跟进事项：${idOrCode}`);
    }
    return detail;
  }

  /** Historical tracker IPC edits existing records only. A new request must enter its scoped assistant Topic. */
  saveExistingWorkItem(input: OperatorSaveWorkItemInput): AssistantWorkItemRecord {
    if (typeof input?.id !== "string" || !input.id.trim())
      throw new Error("新事项请在助理对话中提出。这里仅可编辑已有的历史跟进记录。");
    return this.saveWorkItem(input);
  }

  saveWorkItem(input: OperatorSaveWorkItemInput): AssistantWorkItemRecord {
    const saved = this.store.saveWorkItem(input);
    this.notifyChanged();
    return saved;
  }

  appendWorkItemLog(input: OperatorAppendWorkItemLogInput): {
    item: AssistantWorkItemRecord;
    log: AssistantWorkItemLogRecord;
  } {
    const res = this.store.appendWorkItemLog(input);
    this.notifyChanged();
    return res;
  }

  deleteWorkItem(input: OperatorDeleteWorkItemInput): { deleted: boolean } {
    const deleted = this.store.deleteWorkItem(input);
    if (deleted) {
      this.notifyChanged();
    }
    return { deleted };
  }

  async triggerWorkFollowUp(
    input?: OperatorTriggerWorkFollowUpInput,
  ): Promise<OperatorTriggerWorkFollowUpResult> {
    if (this.closed) {
      throw new Error("当前助理宿主已关闭，无法执行跟进。");
    }
    if (!this.deps.runWorkTrackerFollowUp) {
      throw new Error("当前运行环境未接入助理跟进执行器。");
    }
    if (this.deps.isAssistantEnabledForFollowUp && !this.deps.isAssistantEnabledForFollowUp()) {
      throw new Error("请先启用当前助理后再触发跟进。");
    }
    const workItemId = input?.workItemId?.trim();
    if (!workItemId) {
      return this.runDueWorkFollowUpSweep("manual");
    }
    const detail = this.store.getWorkItemDetail(workItemId, 8);
    if (!detail) {
      throw new Error(`未找到跟进事项：${workItemId}`);
    }
    if (detail.item.status === "done" || detail.item.status === "cancelled") {
      throw new Error(`事项 ${detail.item.code} 已结束（${detail.item.status}），无需跟进；如需继续请先重新打开。`);
    }
    if(this.workFollowUpInFlight.has(detail.item.id))throw Error("原事项正在巡检，请等待该次回执。");
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    this.workFollowUpInFlight.add(detail.item.id);
    this.workFollowUpAttemptedAt.set(detail.item.id,{occurrence:detail.item.nextFollowUpAt,at:nowMs});
    this.notifyChanged();
    try {
      const result = await this.deps.runWorkTrackerFollowUp({
        items: [
          {
            item: this.store.getWorkItem(detail.item.id) ?? detail.item,
            ...(detail.parent ? { parent: detail.parent } : {}),
            recentLogs: detail.logs,
          },
        ],
        trigger: "manual",
      });
      const attempted=result.attemptedItemIds??[detail.item.id];
      if(attempted.includes(detail.item.id))this.store.touchWorkItemFollowUpAt(detail.item.id,now);
      this.notifyChanged();
      return {
        triggered: attempted.length>0,
        itemIds: attempted,
        ...(result.replyText ? { replyPreview: result.replyText.slice(0, 600) } : {}),
      };
    } finally {
      this.workFollowUpInFlight.delete(detail.item.id);
    }
  }

  async runDueWorkFollowUpSweep(
    trigger: "scheduled_scan" | "manual",
  ): Promise<OperatorTriggerWorkFollowUpResult> {
    if (this.closed || !this.deps.runWorkTrackerFollowUp) {
      return { triggered: false, itemIds: [], reason: "当前未启用跟进巡检执行器。" };
    }
    if (this.deps.isAssistantEnabledForFollowUp && !this.deps.isAssistantEnabledForFollowUp()) {
      return { triggered: false, itemIds: [], reason: "当前助理未启用。" };
    }
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    for (const card of this.store.dueRequestCards(now)) {
      if (this.closed) return { triggered: false, itemIds: [], reason: "助理已关闭" };
      if (this.resolvingCards.has(card.id) || this.store.getRequestCard(card.id)?.status !== "pending_owner") continue;
      await this.expireRequest(card, now).catch(error => this.deps.reportError?.(error));
    }
    const dueItems = this.store.listDueWorkItems(now, 50);
    if (dueItems.length === 0) {
      return { triggered: false, itemIds: [], reason: "当前没有到期需要跟进的事项。" };
    }
    const cooldownMs = this.deps.workFollowUpCooldownMs ?? 10 * 60_000;
    // Cooldown belongs to the same due occurrence, not an item's next
    // owner-specified time. One slow inspection cannot block another item.
    const candidates=dueItems.filter(item=>{
      if(this.workFollowUpInFlight.has(item.id))return false;
      if(trigger==="manual")return true;
      const mem=this.workFollowUpAttemptedAt.get(item.id);
      if(mem&&mem.occurrence===item.nextFollowUpAt&&nowMs-mem.at<cooldownMs)return false;
      const last=item.lastFollowUpAt?Date.parse(item.lastFollowUpAt):NaN;
      return !Number.isFinite(last)||!item.nextFollowUpAt||last<Date.parse(item.nextFollowUpAt)||nowMs-last>=cooldownMs;
    }).slice(0,10);
    if(!candidates.length)return {triggered:false,itemIds:[],reason:"原到期事项正在巡检或同次执行待检查。"};

    const contexts: Array<{
      item: AssistantWorkItemRecord;
      parent?: AssistantWorkItemRecord;
      recentLogs: AssistantWorkItemLogRecord[];
    }>=[];
    for(const candidate of candidates){
      const detail=this.store.getWorkItemDetail(candidate.id,6);
      if(!detail||detail.item.revision!==candidate.revision||detail.item.nextFollowUpAt!==candidate.nextFollowUpAt)continue;
      this.workFollowUpInFlight.add(candidate.id);
      this.workFollowUpAttemptedAt.set(candidate.id,{occurrence:candidate.nextFollowUpAt,at:nowMs});
      contexts.push({item:detail.item,...(detail.parent?{parent:detail.parent}:{}),recentLogs:detail.logs});
    }
    this.notifyChanged();

    const results=await Promise.allSettled(contexts.map(async context=>{
      try{
        const result=await this.deps.runWorkTrackerFollowUp!({items:[context],trigger});
        const attempted=result.attemptedItemIds??[context.item.id];
        if(attempted.includes(context.item.id))this.store.touchWorkItemFollowUpAt(context.item.id,now);
        return {...result,attemptedItemIds:attempted};
      }finally{this.workFollowUpInFlight.delete(context.item.id);}
    }));
    this.notifyChanged();
    const failure=results.find(r=>r.status==="rejected");
    if(failure?.status==="rejected")throw failure.reason;
    const successful=results.flatMap(r=>r.status==="fulfilled"?[r.value]:[]);
    const attempted=successful.flatMap(r=>r.attemptedItemIds);
    const reply=successful.map(r=>r.replyText).filter(Boolean).join("\n\n");
    return {triggered:attempted.length>0,itemIds:attempted,
      ...(!attempted.length?{reason:"原事项授权或送达状态待核对，未重复启动。"}:{}),
      ...(reply?{replyPreview:reply.slice(0,600)}:{})};
  }

  async executeMoriWorkTool(
    name: string,
    args: Record<string, unknown>,
    originContext?: {
      channel: WorkItemNotifyChannel;
      messageId?: string;
      feishu?: MoriScheduledFeishuTarget;
    },
  ): Promise<unknown> {
    const str = (key: string) => (typeof args[key] === "string" ? args[key].trim() : "");
    const nullableStr = (key: string): string | null | undefined => {
      if (args[key] === undefined) return undefined;
      if (args[key] === null) return null;
      return typeof args[key] === "string" ? args[key].trim() : undefined;
    };
    const intArg = (key: string): number | undefined =>
      typeof args[key] === "number" && Number.isInteger(args[key]) ? args[key] : undefined;

    if (name === "mori_work_list") {
      const kind =
        typeof args.kind === "string" && WORK_ITEM_KINDS.includes(args.kind as WorkItemKind)
          ? (args.kind as WorkItemKind)
          : undefined;
      const statusRaw = typeof args.status === "string" ? args.status.trim() : "";
      const status =
        statusRaw === "open" ||
        statusRaw === "closed" ||
        WORK_ITEM_STATUSES.includes(statusRaw as WorkItemStatus)
          ? (statusRaw as OperatorListWorkItemsInput["status"])
          : undefined;
      const parentId = str("parentId") || undefined;
      const waitingOnPrincipalId = str("waitingOnPrincipalId") || undefined;
      const dueOnly = args.dueOnly === true;
      const query = str("query") || undefined;
      const limit = intArg("limit") ?? 30;
      const items = this.listWorkItems({
        ...(kind ? { kind } : {}),
        ...(status ? { status } : {}),
        ...(parentId ? { parentId } : {}),
        ...(waitingOnPrincipalId ? { waitingOnPrincipalId } : {}),
        ...(dueOnly ? { dueOnly: true } : {}),
        ...(query ? { query } : {}),
        limit,
      });
      return {
        total: items.length,
        items,
      };
    }

    if (name === "mori_work_get") {
      const workItemId = str("workItemId");
      if (!workItemId) throw new Error("缺少 workItemId 参数。");
      const logLimit = intArg("logLimit") ?? 30;
      return this.getWorkItemDetail(workItemId, logLimit);
    }

    if (name === "mori_work_upsert") {
      const id = str("id") || undefined;
      const expectedRevision = intArg("expectedRevision");
      if (id && expectedRevision === undefined) {
        throw new Error("更新已有跟进事项时必须提供最新 expectedRevision，请先调用 mori_work_get 读取。");
      }
      const kind =
        typeof args.kind === "string" && WORK_ITEM_KINDS.includes(args.kind as WorkItemKind)
          ? (args.kind as WorkItemKind)
          : undefined;
      const status =
        typeof args.status === "string" && WORK_ITEM_STATUSES.includes(args.status as WorkItemStatus)
          ? (args.status as WorkItemStatus)
          : undefined;
      const priority =
        typeof args.priority === "string" && WORK_ITEM_PRIORITIES.includes(args.priority as WorkItemPriority)
          ? (args.priority as WorkItemPriority)
          : undefined;
      const waitingOnType =
        typeof args.waitingOnType === "string" &&
        WORK_ITEM_WAITING_ON_TYPES.includes(args.waitingOnType as WorkItemWaitingOnType)
          ? (args.waitingOnType as WorkItemWaitingOnType)
          : undefined;
      const followUpPolicy =
        typeof args.followUpPolicy === "string" &&
        WORK_ITEM_FOLLOW_UP_POLICIES.includes(args.followUpPolicy as WorkItemFollowUpPolicy)
          ? (args.followUpPolicy as WorkItemFollowUpPolicy)
          : undefined;
      const visibilityScope =
        args.visibilityScope === "owner_only" ||
        args.visibilityScope === "project_shared" ||
        args.visibilityScope === "external_safe"
          ? args.visibilityScope
          : undefined;
      const requestedNotifyChannel =
        typeof args.notifyChannel === "string" &&
        WORK_ITEM_NOTIFY_CHANNELS.includes(args.notifyChannel as WorkItemNotifyChannel)
          ? (args.notifyChannel as WorkItemNotifyChannel)
          : undefined;
      let notifyChannel: WorkItemNotifyChannel | undefined = requestedNotifyChannel;
      let notifyTarget: WorkItemNotifyTarget | null | undefined;
      if (!id && !notifyChannel && originContext) {
        notifyChannel = originContext.channel;
      }
      if (notifyChannel === "feishu") {
        if (originContext?.feishu) {
          notifyTarget = { feishu: originContext.feishu };
        } else if (!id) {
          throw new Error("当前会话缺少飞书目标会话信息，请在对应飞书群或私聊中创建飞书提醒的跟进事项。");
        }
      } else if (notifyChannel === "wechat") {
        notifyTarget = originContext?.messageId ? { wechatMessageId: originContext.messageId } : {};
      } else if (notifyChannel === "desktop") {
        notifyTarget = null;
      }
      const parentId = nullableStr("parentId");
      const waitingOnPrincipalId = nullableStr("waitingOnPrincipalId");
      const nextFollowUpAt = nullableStr("nextFollowUpAt");
      const deadlineAt = nullableStr("deadlineAt");
      const saved = this.saveWorkItem({
        ...(id ? { id } : {}),
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        ...(kind ? { kind } : {}),
        ...(parentId !== undefined ? { parentId } : {}),
        ...(typeof args.title === "string" ? { title: args.title } : {}),
        ...(typeof args.objective === "string" ? { objective: args.objective } : {}),
        ...(status ? { status } : {}),
        ...(priority ? { priority } : {}),
        ...(waitingOnType ? { waitingOnType } : {}),
        ...(waitingOnPrincipalId !== undefined ? { waitingOnPrincipalId } : {}),
        ...(typeof args.waitingOnLabel === "string" ? { waitingOnLabel: args.waitingOnLabel } : {}),
        ...(typeof args.nextAction === "string" ? { nextAction: args.nextAction } : {}),
        ...(nextFollowUpAt !== undefined ? { nextFollowUpAt } : {}),
        ...(deadlineAt !== undefined ? { deadlineAt } : {}),
        ...(followUpPolicy ? { followUpPolicy } : {}),
        ...(intArg("maxNudges") !== undefined ? { maxNudges: intArg("maxNudges")! } : {}),
        ...(notifyChannel ? { notifyChannel } : {}),
        ...(notifyTarget !== undefined ? { notifyTarget } : {}),
        ...(visibilityScope ? { visibilityScope } : {}),
        ...(typeof args.initialNote === "string" ? { initialNote: args.initialNote } : {}),
      });
      return { saved: true, item: saved };
    }

    if (name === "mori_work_log") {
      const workItemId = str("workItemId");
      if (!workItemId) throw new Error("缺少 workItemId 参数。");
      const summary = typeof args.summary === "string" ? args.summary : "";
      const expectedRevision = intArg("expectedRevision");
      const actor =
        typeof args.actor === "string" && WORK_ITEM_LOG_ACTORS.includes(args.actor as WorkItemLogActor)
          ? (args.actor as WorkItemLogActor)
          : undefined;
      const eventType =
        typeof args.eventType === "string" &&
        WORK_ITEM_LOG_EVENT_TYPES.includes(args.eventType as WorkItemLogEventType)
          ? (args.eventType as WorkItemLogEventType)
          : undefined;
      const status =
        typeof args.status === "string" && WORK_ITEM_STATUSES.includes(args.status as WorkItemStatus)
          ? (args.status as WorkItemStatus)
          : undefined;
      const waitingOnType =
        typeof args.waitingOnType === "string" &&
        WORK_ITEM_WAITING_ON_TYPES.includes(args.waitingOnType as WorkItemWaitingOnType)
          ? (args.waitingOnType as WorkItemWaitingOnType)
          : undefined;
      const followUpPolicy =
        typeof args.followUpPolicy === "string" &&
        WORK_ITEM_FOLLOW_UP_POLICIES.includes(args.followUpPolicy as WorkItemFollowUpPolicy)
          ? (args.followUpPolicy as WorkItemFollowUpPolicy)
          : undefined;
      const waitingOnPrincipalId = nullableStr("waitingOnPrincipalId");
      const nextFollowUpAt = nullableStr("nextFollowUpAt");
      const deadlineAt = nullableStr("deadlineAt");
      const sourceRef =
        args.sourceRef && typeof args.sourceRef === "object" && !Array.isArray(args.sourceRef)
          ? (args.sourceRef as Record<string, unknown>)
          : undefined;
      const result = this.appendWorkItemLog({
        workItemId,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        ...(actor ? { actor } : {}),
        ...(eventType ? { eventType } : {}),
        summary,
        ...(sourceRef ? { sourceRef } : {}),
        ...(status ? { status } : {}),
        ...(waitingOnType ? { waitingOnType } : {}),
        ...(waitingOnPrincipalId !== undefined ? { waitingOnPrincipalId } : {}),
        ...(typeof args.waitingOnLabel === "string" ? { waitingOnLabel: args.waitingOnLabel } : {}),
        ...(typeof args.nextAction === "string" ? { nextAction: args.nextAction } : {}),
        ...(nextFollowUpAt !== undefined ? { nextFollowUpAt } : {}),
        ...(deadlineAt !== undefined ? { deadlineAt } : {}),
        ...(followUpPolicy ? { followUpPolicy } : {}),
        ...(args.incrementNudgeCount === true ? { incrementNudgeCount: true } : {}),
        ...(args.resetNudgeCount === true ? { resetNudgeCount: true } : {}),
      });
      return { logged: true, item: result.item, log: result.log };
    }

    if (name === "mori_work_delete") {
      const workItemId = str("workItemId");
      const expectedRevision = intArg("expectedRevision");
      if (!workItemId) throw new Error("缺少 workItemId 参数。");
      if (expectedRevision === undefined) {
        throw new Error("删除跟进事项必须提供最新 expectedRevision。");
      }
      const res = this.deleteWorkItem({ id: workItemId, expectedRevision });
      return { deleted: res.deleted, workItemId };
    }

    throw new Error(`未知的 Mori 跟进清单工具：${name}`);
  }
}
