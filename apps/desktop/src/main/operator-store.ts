import { MoriAssistantInbox, inboxKey, type InboxAcceptInput } from "./mori-assistant-inbox";
import {
  validateRecommendedAccountPolicy,
  type RecommendedAccountPolicy,
} from "../shared/recommended-accounts";
import { migrateGrokOperator } from "./grok-migration";
import { KnowledgeIndex, knowledgeScope } from "./knowledge-index";
import { prepareKnowledge } from "./knowledge-chunks";
import type { ResolveEmbeddingProvider } from "./embedding-client";
import { Mem0Index } from "./mem0-index";
import { memoryReadScope, type MemoryFilters, type MemoryReader } from "./operator-memory-service";
import { EXECUTION_LABELS, WORK_ACTIONS, isWorkEvent, type WorkExecution, type WorkRules, type WorkAction } from "../shared/work-automation";
import { randomUUID } from "node:crypto";
import { MoriTopicStore } from "./mori-topic-store";
import {topicBusinessTerminal,topicWorkStatus} from "../shared/mori-topic-business-state";
const workOpenSql=(alias:string)=>`((${alias}.topic_id IS NULL AND ${alias}.status NOT IN ('done','cancelled')) OR (${alias}.topic_id IS NOT NULL AND ${alias}.topic_business_state NOT IN ('accepted','cancelled','legacy_closed')))`;
import { backupBeforeTopicUpgrade } from "./mori-topic-migration";
import type { TopicAuthority, TopicReplyAddress, TopicWorkItem } from "../shared/mori-topic";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CoreKind } from "@eco/runtime/core-runtime";
import { isBashReviewMode, type BashReviewMode } from "../shared/bash-review-ui";
import type {
  ChannelAddress,
  ChannelConnectionState,
  IMChannelCapabilities,
  IMPlatform,
  NormalizedInboundMessage,
  SyncedChannelMember,
} from "../shared/im-channel";
import {
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
  WORK_ITEM_FOLLOW_UP_POLICIES,
  WORK_ITEM_KINDS,
  WORK_ITEM_LOG_ACTORS,
  WORK_ITEM_LOG_EVENT_TYPES,
  WORK_ITEM_NOTIFY_CHANNELS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_WAITING_ON_TYPES,
  type AssistantWorkItemDetail,
  type AssistantWorkItemLogRecord,
  type AssistantWorkItemRecord,
  type WorkItemNotifyChannel,
  type WorkItemNotifyTarget,
  type DecisionTraceStage,
  type DecisionTraceStatus,
  type DecisionTraceStepRecord,
  type DispatchJobMode,
  type DispatchJobRecord,
  type DispatchJobStatus,
  type DocWriteRequestRecord,
  type DocWriteRequestStatus,
  type IMChannelPublicRecord,
  type InboundEventIngestStatus,
  type InboundEventRecord,
  type KnowledgeDocRecord,
  type KnowledgeSourcePlatform,
  type KnowledgeWritePolicy,
  type MemoryType,
  type MemoryProposalKind,
  type MemoryProposalStatus,
  type MemoryVisibilityScope,
  type MessageBatchRecord,
  type MessageBatchStatus,
  type OperatorActivationState,
  type OperatorAppendWorkItemLogInput,
  type OperatorDeleteWorkItemInput,
  type OperatorListWorkItemsInput,
  type OperatorMemoryProposalRecord,
  isMemoryType,
  MEMORY_VISIBILITY_SCOPES,
  type OperatorMemoryRecord,
  type OperatorMergeMemoriesInput,
  type OperatorPolicyBundle,
  type OperatorPolicyRevisionRecord,
  type OperatorSaveMemoryInput,
  type OperatorSaveWorkItemInput,
  type OutboxOpType,
  type OutboxRecord,
  type OutboxStatus,
  type PrincipalIdentityRecord,
  type PrincipalRecord,
  type PrincipalRole,
  type ProjectProfileRecord,
  type RequestCardRecord,
  type RequestCardStatus,
  type TriageRunRecord,
  type WorkItemFollowUpPolicy,
  type WorkItemKind,
  type WorkItemLogActor,
  type WorkItemLogEventType,
  type WorkItemPriority,
  type WorkItemStatus,
  type WorkItemWaitingOnType,
} from "../shared/im-operator";
import { validateOperatorPolicyBundle } from "../shared/im-operator-policy-validator";
import { buildFtsIndexedText, buildFtsMatchQuery } from "./operator-fts-tokenizer";

export interface OperatorSecretCodec {
  isAvailable(): boolean;
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export interface SaveChannelInput {
  id: string;
  platform: IMPlatform;
  displayName: string;
  enabled: boolean;
  config: Record<string, unknown>;
  /** Write-only secret object; omit or pass undefined to preserve existing secret ciphertext. */
  secrets?: Record<string, string>;
  capabilities: IMChannelCapabilities;
}

export interface UpdatePrincipalInput {
  id: string;
  role?: PrincipalRole;
  displayName?: string;
  note?: string;
  allowedProjects?: string[];
  allowedDocScopes?: string[];
  autoDeliverReply?: boolean;
  rateLimitRpm?: number | null;
}

export interface SaveProjectProfileInput {
  projectPath: string;
  displayName: string;
  aliases?: string[];
  description?: string;
  techStack?: string;
  defaultBranch?: string;
  defaultCoreKind?: CoreKind | null;
  defaultProviderId?: string | null;
  defaultModelId?: string | null;
  defaultAccountId?: string | null;
  defaultAntigravityAccountId?: string | null;
  defaultGrokAccountId?: string | null;
  defaultDispatchMode?: "recommended" | "manual" | null;
  defaultRecommendedAccounts?: RecommendedAccountPolicy | null;
  defaultBashReviewMode?: BashReviewMode | null;
  boundChatIds?: string[];
  useWorktreeForIm?: boolean;
  enabledForOperator?: boolean;
}

interface ChannelRow {
  id: string;
  platform: IMPlatform;
  display_name: string;
  enabled: number;
  config_json: string;
  secret_ciphertext: string | null;
  capabilities_json: string;
  status: ChannelConnectionState;
  last_error: string | null;
  last_connected_at: string | null;
  updated_at: string;
}

interface PrincipalRow {
  id: string;
  role: PrincipalRole;
  display_name: string;
  note: string;
  allowed_projects_json: string;
  allowed_doc_scopes_json: string;
  auto_deliver_reply: number;
  rate_limit_rpm: number | null;
  created_at: string;
  updated_at: string;
}

interface IdentityRow {
  channel_id: string;
  platform: IMPlatform;
  platform_user_id: string;
  union_id: string | null;
  tenant_key: string | null;
  is_external_tenant: number;
  raw_name: string;
  avatar_url: string | null;
  department_label: string | null;
  source_chats_json: string;
  name_missing_reason: PrincipalIdentityRecord["nameMissingReason"] | null;
  principal_id: string;
  last_seen_at: string;
}

interface ProjectProfileRow {
  project_path: string;
  display_name: string;
  aliases_json: string;
  description: string;
  tech_stack: string;
  default_branch: string;
  default_core_kind: CoreKind | null;
  default_provider_id: string | null;
  default_model_id: string | null;
  default_account_id: string | null;
  default_antigravity_account_id: string | null;
  default_grok_account_id: string | null;
  default_dispatch_mode: string | null;
  default_recommended_accounts_json: string | null;
  default_bash_review_mode: string | null;
  bound_chat_ids_json: string;
  use_worktree_for_im: number;
  enabled_for_operator: number;
  updated_at: string;
}

interface PolicyRevisionRow {
  revision: number;
  status: OperatorPolicyRevisionRecord["status"];
  bundle_json: string;
  change_note: string;
  created_at: string;
  published_at: string | null;
}

interface InboundEventRow {
  id: string;
  channel_id: string;
  platform_event_id: string;
  platform_message_id: string;
  chat_type: InboundEventRecord["chatType"];
  chat_id: string;
  thread_key: string;
  reply_to_message_id: string | null;
  sender_platform_id: string;
  principal_id: string | null;
  mentioned_bot: number;
  text_content: string;
  attachments_json: string;
  raw_meta_json: string;
  ingest_status: InboundEventIngestStatus;
  batch_id: string | null;
  received_at: string;
}

interface BatchRow {
  id: string;
  channel_id: string;
  chat_type: MessageBatchRecord["chatType"];
  chat_id: string;
  thread_key: string;
  principal_id: string;
  priority: number;
  combined_text: string;
  attachments_json: string;
  event_ids_json: string;
  status: MessageBatchStatus;
  policy_revision: number | null;
  triage_run_id: string | null;
  dispatch_job_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface TriageRunRow {
  id: string;
  batch_id: string | null;
  is_dry_run: number;
  replay_of_triage_id: string | null;
  policy_revision: number;
  backend: TriageRunRecord["backend"];
  provider_id: string;
  model_id: string;
  state_json: string;
  rendered_prompt_json: string;
  raw_response_text: string | null;
  decision_json: string | null;
  gate_outcome: TriageRunRecord["gateOutcome"];
  gate_reason: string;
  token_usage_json: string | null;
  latency_ms: number;
  error: string | null;
  created_at: string;
}

interface TraceStepRow {
  id: string;
  batch_id: string;
  seq: number;
  stage: DecisionTraceStage;
  status: DecisionTraceStatus;
  summary: string;
  detail_json: string;
  duration_ms: number | null;
  error: string | null;
  occurred_at: string;
}

interface DispatchJobRow {
  id: string;
  batch_id: string | null;
  request_card_id: string | null;
  todo_id: string | null;
  principal_id: string;
  approved_by_principal_id: string;
  owner_identity_json: string | null;
  origin_channel_id: string;
  origin_address_json: string;
  status_card_message_id: string | null;
  project_path: string;
  thread_id: string | null;
  target_turn_id: string | null;
  worktree_path: string | null;
  mode: DispatchJobMode;
  auto_deliver_reply: number;
  prompt_brief: string;
  status: DispatchJobStatus;
  progress_text: string | null;
  result_summary: string | null;
  error_diagnostics_json: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface OutboxRow {
  id: string;
  channel_id: string;
  coalesce_key: string | null;
  intent_key: string | null;
  message_id: string | null;
  receipt_json: string | null;
  first_attempt_at: string | null;
  op_type: OutboxOpType;
  payload_json: string;
  status: OutboxStatus;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

interface RequestCardRow {
  id: string;
  seq: number;
  batch_id: string;
  channel_id: string;
  origin_address_json: string;
  requester_principal_id: string;
  requester_name: string;
  project_path: string;
  mode: DispatchJobMode;
  title: string;
  summary: string;
  raw_message: string;
  todo_id: string | null;
  owner_card_channel_id: string | null;
  owner_card_message_id: string | null;
  dispatch_job_id: string | null;
  status: RequestCardStatus;
  resolution_note: string | null;
  resolved_by_principal_id: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface MemoryRow {
  id: string;
  layer: MemoryType;
  visibility_scope: MemoryVisibilityScope;
  project_path: string | null;
  subject_principal_id: string | null;
  title: string;
  content: string;
  pinned: number;
  importance: number;
  source_batch_id: string | null;
  created_at: string;
  updated_at: string;
  last_accessed_at: string | null;
}

interface MemoryProposalRow {
  id: string;
  source_job_id: string | null;
  source_thread_id: string | null;
  source_batch_id: string | null;
  project_path: string | null;
  subject_principal_id: string | null;
  layer: MemoryType;
  visibility_scope: MemoryVisibilityScope;
  title: string;
  content: string;
  importance: number;
  pinned: number;
  proposal_kind: MemoryProposalKind;
  sensitivity_reason: string | null;
  reason: string;
  status: MemoryProposalStatus;
  memory_id: string | null;
  resolved_by_principal_id: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface KnowledgeDocRow {
  id: string;
  source_platform: KnowledgeSourcePlatform;
  source_type: "docx" | "wiki_docx" | "markdown";
  source_url: string;
  remote_token: string;
  remote_revision: number | null;
  title: string;
  purpose: string;
  summary: string;
  visibility_scope: MemoryVisibilityScope;
  write_policy: KnowledgeWritePolicy | null;
  project_path: string | null;
  local_markdown_path: string;
  content_char_count: number;
  unsupported_block_count: number;
  synced_at: string;
  created_at: string;
  updated_at: string;
}

interface DocWriteRequestRow {
  id: string;
  thread_id: string | null;
  job_id: string | null;
  batch_id: string | null;
  requested_by_principal_id: string;
  mode: "create" | "replace" | "append";
  doc_id: string | null;
  target_url: string | null;
  folder_token: string | null;
  title: string;
  markdown_content: string;
  expected_revision_id: number | null;
  visibility_scope: MemoryVisibilityScope;
  project_path: string | null;
  purpose: string;
  status: DocWriteRequestStatus;
  result_url: string | null;
  result_revision_id: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseJsonArray<T>(raw: string): T[] {
  const parsed = JSON.parse(raw) as unknown;
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function parseJsonRecord(raw: string): Record<string, unknown> {
  const parsed = JSON.parse(raw) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

export interface ExternalSessionCheckpoint {
  file: string;
  through: string;
  references: string[];
  memories: Record<string, string>;
}

export class OperatorStore {
  readonly inbox: MoriAssistantInbox;
  readonly mem0: Mem0Index;
  readonly topics: MoriTopicStore;
  readonly knowledgeIndex: KnowledgeIndex;
  readonly knowledgeDbPath: string | undefined;
  readonly onClosing = new AbortController();
  private readonly db: DatabaseSync;
  private readonly ownsDb: boolean;

  constructor(
    dbOrPath: string | DatabaseSync,
    private readonly secretCodec: OperatorSecretCodec,
    private readonly trackDispatchWork = false,
    resolveEmbeddingProvider?: ResolveEmbeddingProvider,
  ) {
    if (typeof dbOrPath === "string") {
      if (dbOrPath !== ":memory:") {
        fs.mkdirSync(path.dirname(dbOrPath), { recursive: true });
      }
      this.db = new DatabaseSync(dbOrPath);
      this.ownsDb = true;
    } else {
      this.db = dbOrPath;
      this.ownsDb = false;
    }
    try {
      if(typeof dbOrPath==="string"&&dbOrPath!==":memory:")backupBeforeTopicUpgrade(this.db,dbOrPath);
      this.initializeSchema();
      const outboxColumns = new Set(this.db.prepare("PRAGMA table_info(im_outbox)").all().map(r=>String(r.name)));
      for (const col of ["intent_key","message_id","first_attempt_at","receipt_json"]) {
        if (!outboxColumns.has(col)) this.db.exec(`ALTER TABLE im_outbox ADD COLUMN ${col} TEXT`);
      }
      this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_im_outbox_intent ON im_outbox(channel_id,intent_key) WHERE intent_key IS NOT NULL");
      this.inbox = new MoriAssistantInbox(this.db);
      this.topics = new MoriTopicStore(this.db,(id)=>this.syncWorkItemFts(id));
    } catch(error) {
      if(this.ownsDb)this.db.close();
      throw error;
    }
    this.ensureDefaults();
    // Preserve stable IDs, visibility, proposal status and project/person links.
    for (const table of ["operator_memories", "operator_memory_proposals"]) {
      this.db.exec(`UPDATE ${table} SET layer = CASE layer
        WHEN 'owner_facts' THEN 'preference' WHEN 'episodic' THEN 'event' ELSE 'fact' END
        WHERE layer IN ('people','projects','owner_facts','episodic')`);
    }
    this.knowledgeDbPath = typeof dbOrPath === "string" && dbOrPath !== ":memory:" ? dbOrPath : undefined;
    this.knowledgeIndex = new KnowledgeIndex(this.db, (id) => this.getKnowledgeDoc(id));
    this.mem0 = new Mem0Index(this.db, this.secretCodec, resolveEmbeddingProvider);
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS operator_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS im_channels (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        display_name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        config_json TEXT NOT NULL,
        secret_ciphertext TEXT,
        capabilities_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disconnected',
        last_error TEXT,
        last_connected_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS principals (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        display_name TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        allowed_projects_json TEXT NOT NULL DEFAULT '[]',
        allowed_doc_scopes_json TEXT NOT NULL DEFAULT '[]',
        auto_deliver_reply INTEGER NOT NULL DEFAULT 0,
        rate_limit_rpm INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS principal_identities (
        channel_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        platform_user_id TEXT NOT NULL,
        union_id TEXT,
        tenant_key TEXT,
        is_external_tenant INTEGER NOT NULL DEFAULT 0,
        raw_name TEXT NOT NULL DEFAULT '',
        avatar_url TEXT,
        department_label TEXT,
        source_chats_json TEXT NOT NULL DEFAULT '[]',
        name_missing_reason TEXT,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY (channel_id, platform_user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_principal_identities_principal ON principal_identities(principal_id);

      CREATE TABLE IF NOT EXISTS project_profiles (
        project_path TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        description TEXT NOT NULL DEFAULT '',
        tech_stack TEXT NOT NULL DEFAULT '',
        default_branch TEXT NOT NULL DEFAULT '',
        default_core_kind TEXT,
        default_provider_id TEXT,
        default_model_id TEXT,
        bound_chat_ids_json TEXT NOT NULL DEFAULT '[]',
        use_worktree_for_im INTEGER NOT NULL DEFAULT 1,
        enabled_for_operator INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS project_profiles_fts USING fts5(
        project_path UNINDEXED,
        indexed_text,
        tokenize='unicode61'
      );

      CREATE TABLE IF NOT EXISTS operator_policy_revisions (
        revision INTEGER PRIMARY KEY AUTOINCREMENT,
        status TEXT NOT NULL,
        bundle_json TEXT NOT NULL,
        change_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        published_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_policy_status ON operator_policy_revisions(status, revision DESC);

      CREATE TABLE IF NOT EXISTS im_inbound_events (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        platform_event_id TEXT NOT NULL,
        platform_message_id TEXT NOT NULL,
        chat_type TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        thread_key TEXT NOT NULL,
        reply_to_message_id TEXT,
        sender_platform_id TEXT NOT NULL,
        principal_id TEXT,
        mentioned_bot INTEGER NOT NULL DEFAULT 0,
        text_content TEXT NOT NULL DEFAULT '',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        raw_meta_json TEXT NOT NULL DEFAULT '{}',
        ingest_status TEXT NOT NULL,
        batch_id TEXT,
        received_at TEXT NOT NULL,
        UNIQUE(channel_id, platform_event_id)
      );
      CREATE INDEX IF NOT EXISTS idx_inbound_recent ON im_inbound_events(received_at DESC);
      CREATE INDEX IF NOT EXISTS idx_inbound_chat_recent ON im_inbound_events(channel_id, chat_id, received_at DESC);
      CREATE INDEX IF NOT EXISTS idx_inbound_batch ON im_inbound_events(batch_id);

      CREATE TABLE IF NOT EXISTS im_message_batches (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        chat_type TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        thread_key TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        priority INTEGER NOT NULL,
        combined_text TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        event_ids_json TEXT NOT NULL,
        status TEXT NOT NULL,
        policy_revision INTEGER,
        triage_run_id TEXT,
        dispatch_job_id TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_batches_recent ON im_message_batches(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_batches_lane ON im_message_batches(channel_id, chat_id, thread_key, status);

      CREATE TABLE IF NOT EXISTS triage_runs (
        id TEXT PRIMARY KEY,
        batch_id TEXT,
        is_dry_run INTEGER NOT NULL DEFAULT 0,
        replay_of_triage_id TEXT,
        policy_revision INTEGER NOT NULL,
        backend TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        state_json TEXT NOT NULL,
        rendered_prompt_json TEXT NOT NULL,
        raw_response_text TEXT,
        decision_json TEXT,
        gate_outcome TEXT NOT NULL,
        gate_reason TEXT NOT NULL DEFAULT '',
        token_usage_json TEXT,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_triage_batch ON triage_runs(batch_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS decision_trace_steps (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        stage TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        duration_ms INTEGER,
        error TEXT,
        occurred_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_trace_batch ON decision_trace_steps(batch_id, seq ASC);

      CREATE TABLE IF NOT EXISTS dispatch_jobs (
        id TEXT PRIMARY KEY,
        batch_id TEXT,
        request_card_id TEXT,
        todo_id TEXT,
        principal_id TEXT NOT NULL,
        approved_by_principal_id TEXT NOT NULL,
        owner_identity_json TEXT,
        origin_channel_id TEXT NOT NULL,
        origin_address_json TEXT NOT NULL,
        status_card_message_id TEXT,
        project_path TEXT NOT NULL,
        thread_id TEXT,
        target_turn_id TEXT,
        worktree_path TEXT,
        mode TEXT NOT NULL,
        auto_deliver_reply INTEGER NOT NULL DEFAULT 1,
        prompt_brief TEXT NOT NULL,
        status TEXT NOT NULL,
        progress_text TEXT,
        result_summary TEXT,
        error_diagnostics_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_dispatch_thread ON dispatch_jobs(thread_id, status);
      CREATE INDEX IF NOT EXISTS idx_dispatch_status ON dispatch_jobs(status, created_at ASC);

      CREATE TABLE IF NOT EXISTS im_outbox (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        coalesce_key TEXT,
        op_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_due ON im_outbox(status, next_attempt_at ASC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_coalesce
        ON im_outbox(channel_id, coalesce_key)
        WHERE status = 'pending' AND coalesce_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS im_single_approvals (
        card_id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        kind TEXT NOT NULL,
        message_id TEXT,
        consumed_at TEXT,
        UNIQUE(channel_id, message_id)
      );

      CREATE TABLE IF NOT EXISTS operator_request_cards (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL UNIQUE,
        batch_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        origin_address_json TEXT NOT NULL,
        requester_principal_id TEXT NOT NULL,
        requester_name TEXT NOT NULL,
        project_path TEXT NOT NULL,
        mode TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        raw_message TEXT NOT NULL,
        todo_id TEXT,
        owner_card_channel_id TEXT,
        owner_card_message_id TEXT,
        dispatch_job_id TEXT,
        status TEXT NOT NULL,
        resolution_note TEXT,
        resolved_by_principal_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_request_cards_status ON operator_request_cards(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS operator_memories (
        id TEXT PRIMARY KEY,
        layer TEXT NOT NULL,
        visibility_scope TEXT NOT NULL,
        project_path TEXT,
        subject_principal_id TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        importance INTEGER NOT NULL DEFAULT 3,
        source_batch_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_memories_layer_vis ON operator_memories(layer, visibility_scope, pinned DESC, importance DESC, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memories_project ON operator_memories(project_path, visibility_scope);

      -- Preserve the old self-profile read grant without applying it to unrelated facts.
      CREATE TABLE IF NOT EXISTS operator_memory_self_grants (
        memory_id TEXT PRIMARY KEY REFERENCES operator_memories(id) ON DELETE CASCADE,
        principal_id TEXT NOT NULL
      );
      INSERT OR IGNORE INTO operator_memory_self_grants
        SELECT id, subject_principal_id FROM operator_memories
        WHERE layer = 'people' AND subject_principal_id IS NOT NULL AND visibility_scope != 'owner_only';
      DROP TABLE IF EXISTS operator_memories_fts;

      CREATE TABLE IF NOT EXISTS operator_memory_proposals (
        id TEXT PRIMARY KEY,
        source_job_id TEXT,
        source_thread_id TEXT,
        source_batch_id TEXT,
        project_path TEXT,
        subject_principal_id TEXT,
        layer TEXT NOT NULL,
        visibility_scope TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        importance INTEGER NOT NULL DEFAULT 3,
        pinned INTEGER NOT NULL DEFAULT 0,
        proposal_kind TEXT NOT NULL,
        sensitivity_reason TEXT,
        reason TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        memory_id TEXT,
        resolved_by_principal_id TEXT,
        resolution_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_memory_proposals_status
        ON operator_memory_proposals(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS operator_knowledge_docs (
        id TEXT PRIMARY KEY,
        source_platform TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_url TEXT NOT NULL,
        remote_token TEXT NOT NULL,
        remote_revision INTEGER,
        title TEXT NOT NULL,
        purpose TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        visibility_scope TEXT NOT NULL,
        project_path TEXT,
        local_markdown_path TEXT NOT NULL,
        content_char_count INTEGER NOT NULL DEFAULT 0,
        unsupported_block_count INTEGER NOT NULL DEFAULT 0,
        synced_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_platform, remote_token)
      );
      CREATE INDEX IF NOT EXISTS idx_knowledge_vis ON operator_knowledge_docs(visibility_scope, project_path, updated_at DESC);

      CREATE VIRTUAL TABLE IF NOT EXISTS operator_knowledge_fts USING fts5(
        doc_id UNINDEXED,
        search_tokens,
        tokenize = 'unicode61'
      );

      CREATE TABLE IF NOT EXISTS operator_doc_write_requests (
        id TEXT PRIMARY KEY,
        thread_id TEXT,
        job_id TEXT,
        batch_id TEXT,
        requested_by_principal_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        doc_id TEXT,
        target_url TEXT,
        folder_token TEXT,
        title TEXT NOT NULL,
        markdown_content TEXT NOT NULL,
        expected_revision_id INTEGER,
        visibility_scope TEXT NOT NULL DEFAULT 'owner_only',
        project_path TEXT,
        purpose TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending_owner',
        result_url TEXT,
        result_revision_id INTEGER,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_doc_write_requests_status
        ON operator_doc_write_requests(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS im_outbound_messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        platform_message_id TEXT NOT NULL,
        chat_type TEXT NOT NULL DEFAULT 'group',
        chat_id TEXT NOT NULL DEFAULT '',
        reply_to_message_id TEXT,
        msg_type TEXT NOT NULL DEFAULT 'text',
        content_preview TEXT NOT NULL DEFAULT '',
        recalled_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(channel_id, platform_message_id)
      );
      CREATE INDEX IF NOT EXISTS idx_outbound_messages_chat ON im_outbound_messages(channel_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS im_chat_directory (
        channel_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        name TEXT NOT NULL,
        is_external INTEGER NOT NULL DEFAULT 0,
        tenant_key TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (channel_id, chat_id)
      );

      CREATE TABLE IF NOT EXISTS assistant_work_items (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL UNIQUE,
        kind TEXT NOT NULL DEFAULT 'item',
        parent_id TEXT REFERENCES assistant_work_items(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        objective TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        priority TEXT NOT NULL DEFAULT 'normal',
        waiting_on_type TEXT NOT NULL DEFAULT 'none',
        waiting_on_principal_id TEXT,
        waiting_on_label TEXT NOT NULL DEFAULT '',
        waiting_since TEXT,
        next_action TEXT NOT NULL DEFAULT '',
        next_follow_up_at TEXT,
        deadline_at TEXT,
        follow_up_policy TEXT NOT NULL DEFAULT 'remind_owner',
        nudge_count INTEGER NOT NULL DEFAULT 0,
        max_nudges INTEGER NOT NULL DEFAULT 3,
        last_follow_up_at TEXT,
        notify_channel TEXT NOT NULL DEFAULT 'desktop',
        notify_target_json TEXT,
        visibility_scope TEXT NOT NULL DEFAULT 'owner_only',
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS assistant_executions (
        execution_key TEXT PRIMARY KEY,
        item_id TEXT REFERENCES assistant_work_items(id) ON DELETE SET NULL,
        execution_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_executions_item ON assistant_executions(item_id);
      CREATE INDEX IF NOT EXISTS idx_work_items_status_due
        ON assistant_work_items(status, next_follow_up_at ASC, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_work_items_parent
        ON assistant_work_items(parent_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_work_items_waiting_principal
        ON assistant_work_items(waiting_on_principal_id, status);

      CREATE VIRTUAL TABLE IF NOT EXISTS assistant_work_items_fts USING fts5(
        work_item_id UNINDEXED,
        search_tokens,
        tokenize = 'unicode61'
      );

      CREATE TABLE IF NOT EXISTS assistant_work_item_logs (
        id TEXT PRIMARY KEY,
        work_item_id TEXT NOT NULL REFERENCES assistant_work_items(id) ON DELETE CASCADE,
        actor TEXT NOT NULL DEFAULT 'assistant',
        event_type TEXT NOT NULL DEFAULT 'note',
        summary TEXT NOT NULL,
        source_ref_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_work_item_logs_item
        ON assistant_work_item_logs(work_item_id, created_at DESC);
    `);

    // Safe additive migrations for existing SQLite databases
    const projectCols = new Set(
      (this.db.prepare("PRAGMA table_info(project_profiles)").all() as Array<{ name: string }>).map(
        (col) => col.name,
      ),
    );
    if (!projectCols.has("default_account_id")) {
      this.db.exec("ALTER TABLE project_profiles ADD COLUMN default_account_id TEXT");
    }
    if (!projectCols.has("default_antigravity_account_id")) {
      this.db.exec("ALTER TABLE project_profiles ADD COLUMN default_antigravity_account_id TEXT");
    }
    migrateGrokOperator(this.db);
    if (!projectCols.has("default_grok_account_id")) {
      this.db.exec(projectCols.has("default_cursor_account_id")
        ? "ALTER TABLE project_profiles RENAME COLUMN default_cursor_account_id TO default_grok_account_id"
        : "ALTER TABLE project_profiles ADD COLUMN default_grok_account_id TEXT");
    }
    if (!projectCols.has("default_bash_review_mode")) {
      this.db.exec("ALTER TABLE project_profiles ADD COLUMN default_bash_review_mode TEXT");
    }
    if (!projectCols.has("default_dispatch_mode")) {
      this.db.exec("ALTER TABLE project_profiles ADD COLUMN default_dispatch_mode TEXT");
    }
    if (!projectCols.has("default_recommended_accounts_json")) {
      this.db.exec("ALTER TABLE project_profiles ADD COLUMN default_recommended_accounts_json TEXT");
    }

    const knowledgeCols = new Set(
      (this.db.prepare("PRAGMA table_info(operator_knowledge_docs)").all() as Array<{ name: string }>).map(
        (col) => col.name,
      ),
    );
    if (!knowledgeCols.has("write_policy")) {
      this.db.exec("ALTER TABLE operator_knowledge_docs ADD COLUMN write_policy TEXT NOT NULL DEFAULT 'owner_confirm'");
    }

    const workItemCols = new Set(
      (this.db.prepare("PRAGMA table_info(assistant_work_items)").all() as Array<{ name: string }>).map(
        (col) => col.name,
      ),
    );
    if (!workItemCols.has("notify_channel")) {
      this.db.exec("ALTER TABLE assistant_work_items ADD COLUMN notify_channel TEXT NOT NULL DEFAULT 'desktop'");
    }
    if (!workItemCols.has("notify_target_json")) {
      this.db.exec("ALTER TABLE assistant_work_items ADD COLUMN notify_target_json TEXT");
    }

    const dispatchCols = this.db.prepare("PRAGMA table_info(dispatch_jobs)").all() as Array<{ name: string }>;
    if (!dispatchCols.some((col) => col.name === "owner_identity_json")) {
      this.db.exec("ALTER TABLE dispatch_jobs ADD COLUMN owner_identity_json TEXT");
    }
  }

  private ensureDefaults(): void {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO principals(
          id, role, display_name, note, allowed_projects_json, allowed_doc_scopes_json,
          auto_deliver_reply, rate_limit_rpm, created_at, updated_at
        ) VALUES (?, 'owner', '主人', '', '[]', '[]', 1, NULL, ?, ?)`,
      )
      .run(OWNER_PRINCIPAL_ID, now, now);

    const hasPublished = this.db
      .prepare("SELECT 1 FROM operator_policy_revisions WHERE status = 'published' LIMIT 1")
      .get();
    if (!hasPublished) {
      this.db
        .prepare(
          `INSERT INTO operator_policy_revisions(status, bundle_json, change_note, created_at, published_at)
           VALUES ('published', ?, '系统默认策略', ?, ?)`,
        )
        .run(JSON.stringify(DEFAULT_OPERATOR_POLICY_BUNDLE), now, now);
    }
  }

  close(): void {
    this.onClosing.abort();
    this.mem0.close();
    if (this.ownsDb) this.db.close();
  }

  private transactionDepth = 0;

  private transaction<T>(fn: () => T): T {
    if (this.transactionDepth === 0) {
      this.db.exec("BEGIN IMMEDIATE");
      this.transactionDepth = 1;
      try {
        const result = fn();
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      } finally {
        this.transactionDepth = 0;
      }
    }
    const sp = `sp_${this.transactionDepth}`;
    this.transactionDepth += 1;
    this.db.exec(`SAVEPOINT ${sp}`);
    try {
      const result = fn();
      this.db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (error) {
      this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      this.db.exec(`RELEASE SAVEPOINT ${sp}`);
      throw error;
    } finally {
      this.transactionDepth -= 1;
    }
  }

  // ---------- Optional Feature Activation State ----------

  getActivationState(): OperatorActivationState {
    const row = this.db
      .prepare("SELECT value_json FROM operator_meta WHERE key = 'activation'")
      .get() as { value_json: string } | undefined;
    if (row) {
      const parsed = parseJsonRecord(row.value_json);
      const enabled = parsed.enabled === true;
      const enabledPlatforms = Array.isArray(parsed.enabledPlatforms)
        ? parsed.enabledPlatforms.filter((p): p is IMPlatform => p === "feishu" || p === "wechat")
        : [];
      const activatedAt = typeof parsed.activatedAt === "string" && parsed.activatedAt ? parsed.activatedAt : undefined;
      return {
        enabled,
        enabledPlatforms,
        ...(activatedAt ? { activatedAt } : {}),
      };
    }

    // Backward-compatible migration: if user already configured a Feishu channel before
    // activation gating existed, treat Operator (Feishu) as already activated; otherwise default OFF.
    const feishu = this.getChannelPublic("feishu:default");
    const cfg = (feishu?.config ?? {}) as Record<string, unknown>;
    const hasConfiguredFeishu =
      Boolean(feishu?.enabled) ||
      Boolean(feishu?.hasSecret) ||
      (typeof cfg.appId === "string" && cfg.appId.trim().length > 0);
    if (hasConfiguredFeishu) {
      return {
        enabled: true,
        enabledPlatforms: ["feishu"],
        ...(feishu?.updatedAt ? { activatedAt: feishu.updatedAt } : {}),
      };
    }
    return {
      enabled: false,
      enabledPlatforms: [],
    };
  }

  setActivationState(next: OperatorActivationState): OperatorActivationState {
    const now = nowIso();
    const normalized: OperatorActivationState = {
      enabled: Boolean(next.enabled),
      enabledPlatforms: [...new Set(next.enabledPlatforms.filter((p): p is IMPlatform => p === "feishu" || p === "wechat"))],
      ...(next.enabled ? { activatedAt: next.activatedAt ?? now } : next.activatedAt ? { activatedAt: next.activatedAt } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO operator_meta(key, value_json, updated_at)
         VALUES ('activation', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(normalized), now);
    return normalized;
  }

  // ---------- Channels (write-only encrypted secrets) ----------

  saveChannel(input: SaveChannelInput): IMChannelPublicRecord {
    const existing = this.db
      .prepare("SELECT secret_ciphertext, status, last_error, last_connected_at FROM im_channels WHERE id = ?")
      .get(input.id) as
      | Pick<ChannelRow, "secret_ciphertext" | "status" | "last_error" | "last_connected_at">
      | undefined;

    let secretCiphertext = existing?.secret_ciphertext ?? null;
    if (input.secrets !== undefined) {
      if (!this.secretCodec.isAvailable()) {
        throw new Error("系统安全存储不可用，无法加密保存通道密钥。");
      }
      secretCiphertext = this.secretCodec.encrypt(JSON.stringify(input.secrets));
    }

    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO im_channels(
          id, platform, display_name, enabled, config_json, secret_ciphertext,
          capabilities_json, status, last_error, last_connected_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          platform = excluded.platform,
          display_name = excluded.display_name,
          enabled = excluded.enabled,
          config_json = excluded.config_json,
          secret_ciphertext = excluded.secret_ciphertext,
          capabilities_json = excluded.capabilities_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.platform,
        input.displayName.trim(),
        Number(input.enabled),
        JSON.stringify(input.config),
        secretCiphertext,
        JSON.stringify(input.capabilities),
        existing?.status ?? "disconnected",
        existing?.last_error ?? null,
        existing?.last_connected_at ?? null,
        now,
      );
    const saved = this.getChannelPublic(input.id);
    if (!saved) throw new Error(`通道保存失败：${input.id}`);
    return saved;
  }

  updateChannelRuntimeStatus(
    channelId: string,
    status: ChannelConnectionState,
    options?: { error?: string | null; lastConnectedAt?: string },
  ): void {
    const now = nowIso();
    this.db
      .prepare(
        `UPDATE im_channels
         SET status = ?,
             last_error = ?,
             last_connected_at = COALESCE(?, last_connected_at),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(status, options?.error ?? null, options?.lastConnectedAt ?? null, now, channelId);
  }

  getChannelPublic(channelId: string): IMChannelPublicRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM im_channels WHERE id = ?")
      .get(channelId) as ChannelRow | undefined;
    return row ? this.mapChannelRow(row) : undefined;
  }

  listChannelsPublic(): IMChannelPublicRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM im_channels ORDER BY id ASC")
      .all() as unknown as ChannelRow[];
    return rows.map((row) => this.mapChannelRow(row));
  }

  deleteChannel(channelId: string): boolean {
    const info = this.db.prepare("DELETE FROM im_channels WHERE id = ?").run(channelId);
    return Number(info.changes ?? 0) > 0;
  }

  getChannelSecrets(channelId: string): Record<string, string> | undefined {
    const row = this.db
      .prepare("SELECT secret_ciphertext FROM im_channels WHERE id = ?")
      .get(channelId) as { secret_ciphertext: string | null } | undefined;
    if (!row?.secret_ciphertext) return undefined;
    if (!this.secretCodec.isAvailable()) {
      throw new Error("系统安全存储不可用，无法解密通道密钥。");
    }
    const raw = this.secretCodec.decrypt(row.secret_ciphertext);
    const parsed = parseJsonRecord(raw);
    const secrets: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") secrets[k] = v;
    }
    return secrets;
  }

  private mapChannelRow(row: ChannelRow): IMChannelPublicRecord {
    return {
      id: row.id,
      platform: row.platform,
      displayName: row.display_name,
      enabled: row.enabled === 1,
      config: parseJsonRecord(row.config_json),
      hasSecret: Boolean(row.secret_ciphertext),
      capabilities: JSON.parse(row.capabilities_json) as IMChannelCapabilities,
      status: row.status,
      ...(row.last_error ? { lastError: row.last_error } : {}),
      ...(row.last_connected_at ? { lastConnectedAt: row.last_connected_at } : {}),
      updatedAt: row.updated_at,
    };
  }

  // ---------- Principals & Multi-Channel Identities ----------

  bindIdentityToOwner(
    channelId: string,
    platform: IMPlatform,
    platformUserId: string,
    meta?: { rawName?: string; tenantKey?: string; unionId?: string; avatarUrl?: string },
  ): PrincipalRecord {
    return this.transaction(() => {
      const now = nowIso();
      const existing = this.db
        .prepare("SELECT * FROM principal_identities WHERE channel_id = ? AND platform_user_id = ?")
        .get(channelId, platformUserId) as IdentityRow | undefined;
      if (existing) {
        this.db
          .prepare(
            `UPDATE principal_identities
             SET principal_id = ?,
                 raw_name = CASE WHEN ? != '' THEN ? ELSE raw_name END,
                 tenant_key = COALESCE(?, tenant_key),
                 union_id = COALESCE(?, union_id),
                 avatar_url = COALESCE(?, avatar_url),
                 last_seen_at = ?
             WHERE channel_id = ? AND platform_user_id = ?`,
          )
          .run(
            OWNER_PRINCIPAL_ID,
            meta?.rawName ?? "",
            meta?.rawName ?? "",
            meta?.tenantKey ?? null,
            meta?.unionId ?? null,
            meta?.avatarUrl ?? null,
            now,
            channelId,
            platformUserId,
          );
        if (existing.principal_id !== OWNER_PRINCIPAL_ID) {
          const remaining = this.db
            .prepare("SELECT 1 FROM principal_identities WHERE principal_id = ? LIMIT 1")
            .get(existing.principal_id);
          if (!remaining) {
            this.db.prepare("DELETE FROM principals WHERE id = ?").run(existing.principal_id);
          }
        }
      } else {
        this.db
          .prepare(
            `INSERT INTO principal_identities(
              channel_id, platform, platform_user_id, union_id, tenant_key,
              is_external_tenant, raw_name, avatar_url, department_label,
              source_chats_json, name_missing_reason, principal_id, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL, '[]', NULL, ?, ?)`,
          )
          .run(
            channelId,
            platform,
            platformUserId,
            meta?.unionId ?? null,
            meta?.tenantKey ?? null,
            meta?.rawName ?? "",
            meta?.avatarUrl ?? null,
            OWNER_PRINCIPAL_ID,
            now,
          );
      }
      const owner = this.getPrincipal(OWNER_PRINCIPAL_ID);
      if (!owner) throw new Error("主人身份记录不存在。");
      return owner;
    });
  }

  unbindIdentityFromOwner(
    channelId: string,
    platformUserId: string,
    targetRole?: Exclude<PrincipalRole, "owner">,
  ): PrincipalRecord {
    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM principal_identities WHERE channel_id = ? AND platform_user_id = ?")
        .get(channelId, platformUserId) as IdentityRow | undefined;
      if (!existing) {
        throw new Error(`未找到平台身份：${platformUserId}`);
      }
      if (existing.principal_id !== OWNER_PRINCIPAL_ID) {
        throw new Error("该平台账号当前未绑定为主人。");
      }

      const restoredRole: Exclude<PrincipalRole, "owner"> =
        targetRole === "trusted" || targetRole === "colleague" || targetRole === "guest"
          ? targetRole
          : existing.is_external_tenant === 1
            ? "guest"
            : "colleague";

      const now = nowIso();
      const restoredPrincipalId = `prn_${randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO principals(
            id, role, display_name, note, allowed_projects_json, allowed_doc_scopes_json,
            auto_deliver_reply, rate_limit_rpm, created_at, updated_at
          ) VALUES (?, ?, ?, '', '[]', '[]', 0, NULL, ?, ?)`,
        )
        .run(restoredPrincipalId, restoredRole, existing.raw_name.trim(), now, now);

      this.db
        .prepare(
          `UPDATE principal_identities
           SET principal_id = ?, last_seen_at = ?
           WHERE channel_id = ? AND platform_user_id = ?`,
        )
        .run(restoredPrincipalId, now, channelId, platformUserId);

      this.db
        .prepare("UPDATE principals SET updated_at = ? WHERE id = ?")
        .run(now, OWNER_PRINCIPAL_ID);

      const downgradeJob = this.db.prepare(
        `UPDATE dispatch_jobs
         SET principal_id = ?, auto_deliver_reply = 0, updated_at = ?,
             completed_at = CASE WHEN status = 'queued' THEN ? ELSE completed_at END,
             progress_text = CASE WHEN status = 'queued' THEN '授权账号已解除主人绑定，任务已取消' ELSE progress_text END,
             status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END
         WHERE id = ?`,
      );
      for (const job of this.listDispatchJobsByStatus([
        "queued", "starting", "running", "waiting_owner", "awaiting_reply_review",
      ])) {
        if (job.principalId !== OWNER_PRINCIPAL_ID) continue;
        if (job.ownerIdentity) {
          if (
            job.ownerIdentity.channelId !== channelId || job.ownerIdentity.platformUserId !== platformUserId
          ) continue;
        } else {
          if (job.originChannelId !== channelId) continue;
          // Legacy jobs may only have the source message. Ambiguous jobs in this channel
          // cannot safely retain the shared owner grant after revocation.
          const messageId = job.originAddress.replyToMessageId;
          const sender = messageId && this.findInboundEventByPlatformMessageId(channelId, messageId);
          if (
            sender && sender.senderPlatformId !== platformUserId &&
            this.findPrincipalByIdentity(channelId, sender.senderPlatformId)?.role === "owner"
          ) continue;
        }
        downgradeJob.run(restoredPrincipalId, now, now, job.id);
      }

      const owner = this.getPrincipal(OWNER_PRINCIPAL_ID);
      if (!owner) throw new Error("主人身份记录不存在。");
      return owner;
    });
  }

  upsertSyncedMembers(
    channelId: string,
    platform: IMPlatform,
    members: readonly SyncedChannelMember[],
  ): PrincipalRecord[] {
    return this.transaction(() => {
      const now = nowIso();
      const updatedPrincipalIds = new Set<string>();
      for (const member of members) {
        const existing = this.db
          .prepare("SELECT * FROM principal_identities WHERE channel_id = ? AND platform_user_id = ?")
          .get(channelId, member.platformUserId) as IdentityRow | undefined;

        let principalId = existing?.principal_id;
        if (!principalId) {
          principalId = `prn_${randomUUID()}`;
          const defaultRole: PrincipalRole = member.isExternalTenant ? "guest" : "colleague";
          this.db
            .prepare(
              `INSERT INTO principals(
                id, role, display_name, note, allowed_projects_json, allowed_doc_scopes_json,
                auto_deliver_reply, rate_limit_rpm, created_at, updated_at
              ) VALUES (?, ?, ?, '', '[]', '[]', 0, NULL, ?, ?)`,
            )
            .run(principalId, defaultRole, member.rawName.trim(), now, now);
        } else if (member.rawName.trim()) {
          // Only backfill blank display_name; never overwrite an explicit owner alias.
          this.db
            .prepare(
              `UPDATE principals
               SET display_name = CASE WHEN display_name = '' THEN ? ELSE display_name END,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(member.rawName.trim(), now, principalId);
        }

        const mergedChats = [
          ...new Set([
            ...(existing ? parseJsonArray<string>(existing.source_chats_json) : []),
            ...member.sourceChatIds,
          ]),
        ];

        this.db
          .prepare(
            `INSERT INTO principal_identities(
              channel_id, platform, platform_user_id, union_id, tenant_key,
              is_external_tenant, raw_name, avatar_url, department_label,
              source_chats_json, name_missing_reason, principal_id, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(channel_id, platform_user_id) DO UPDATE SET
              union_id = COALESCE(excluded.union_id, principal_identities.union_id),
              tenant_key = COALESCE(excluded.tenant_key, principal_identities.tenant_key),
              is_external_tenant = excluded.is_external_tenant,
              raw_name = CASE WHEN excluded.raw_name != '' THEN excluded.raw_name ELSE principal_identities.raw_name END,
              avatar_url = COALESCE(excluded.avatar_url, principal_identities.avatar_url),
              department_label = COALESCE(excluded.department_label, principal_identities.department_label),
              source_chats_json = excluded.source_chats_json,
              name_missing_reason = excluded.name_missing_reason,
              last_seen_at = excluded.last_seen_at`,
          )
          .run(
            channelId,
            platform,
            member.platformUserId,
            member.unionId ?? null,
            member.tenantKey ?? null,
            Number(member.isExternalTenant),
            member.rawName.trim(),
            member.avatarUrl ?? null,
            member.departmentLabel ?? null,
            JSON.stringify(mergedChats),
            member.nameMissingReason ?? null,
            principalId,
            now,
          );
        updatedPrincipalIds.add(principalId);
      }

      return [...updatedPrincipalIds]
        .map((id) => this.getPrincipal(id))
        .filter((record): record is PrincipalRecord => Boolean(record));
    });
  }

  resolveOrCreatePrincipalForInbound(
    channelId: string,
    platform: IMPlatform,
    platformUserId: string,
    options?: { tenantKey?: string; isExternalTenant?: boolean; chatId?: string },
  ): PrincipalRecord {
    const existing = this.findPrincipalByIdentity(channelId, platformUserId);
    if (existing) return existing;

    const isExternal = options?.isExternalTenant ?? true;
    const synced: SyncedChannelMember = {
      platformUserId,
      isExternalTenant: isExternal,
      rawName: "",
      sourceChatIds: options?.chatId ? [options.chatId] : [],
      ...(options?.tenantKey ? { tenantKey: options.tenantKey } : {}),
      ...(isExternal ? { nameMissingReason: "external_dm_no_shared_chat" } : {}),
    };
    const [created] = this.upsertSyncedMembers(channelId, platform, [synced]);
    if (!created) throw new Error(`无法为 ${platformUserId} 创建身份档案。`);
    return created;
  }

  findPrincipalByIdentity(channelId: string, platformUserId: string): PrincipalRecord | undefined {
    const row = this.db
      .prepare("SELECT principal_id FROM principal_identities WHERE channel_id = ? AND platform_user_id = ?")
      .get(channelId, platformUserId) as { principal_id: string } | undefined;
    return row ? this.getPrincipal(row.principal_id) : undefined;
  }

  getPrincipal(principalId: string): PrincipalRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM principals WHERE id = ?")
      .get(principalId) as PrincipalRow | undefined;
    if (!row) return undefined;
    const identities = this.db
      .prepare("SELECT * FROM principal_identities WHERE principal_id = ? ORDER BY last_seen_at DESC")
      .all(principalId) as unknown as IdentityRow[];
    return this.mapPrincipalRow(row, identities);
  }

  listPrincipals(): PrincipalRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM principals
         ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'trusted' THEN 1 WHEN 'colleague' THEN 2 ELSE 3 END,
                  updated_at DESC`,
      )
      .all() as unknown as PrincipalRow[];
    const allIdentities = this.db
      .prepare("SELECT * FROM principal_identities ORDER BY last_seen_at DESC")
      .all() as unknown as IdentityRow[];
    const byPrincipal = new Map<string, IdentityRow[]>();
    for (const identity of allIdentities) {
      const list = byPrincipal.get(identity.principal_id) ?? [];
      list.push(identity);
      byPrincipal.set(identity.principal_id, list);
    }
    return rows.map((row) => this.mapPrincipalRow(row, byPrincipal.get(row.id) ?? []));
  }

  updatePrincipal(input: UpdatePrincipalInput): PrincipalRecord {
    const current = this.getPrincipal(input.id);
    if (!current) throw new Error(`成员身份不存在：${input.id}`);
    if (input.id === OWNER_PRINCIPAL_ID && input.role && input.role !== "owner") {
      throw new Error("不能降级主人的 Owner 身份。");
    }
    if (input.id !== OWNER_PRINCIPAL_ID && input.role === "owner") {
      throw new Error("请使用绑定主人账号操作，不能创建多个独立 Owner 主体。");
    }
    const now = nowIso();
    this.db
      .prepare(
        `UPDATE principals
         SET role = ?,
             display_name = ?,
             note = ?,
             allowed_projects_json = ?,
             allowed_doc_scopes_json = ?,
             auto_deliver_reply = ?,
             rate_limit_rpm = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.role ?? current.role,
        input.displayName !== undefined ? input.displayName.trim() : current.displayName,
        input.note !== undefined ? input.note.trim() : current.note,
        JSON.stringify(
          input.allowedProjects !== undefined
            ? [...new Set(input.allowedProjects.map((p) => path.resolve(p)))]
            : current.allowedProjects,
        ),
        JSON.stringify(input.allowedDocScopes ?? current.allowedDocScopes),
        Number(input.autoDeliverReply ?? current.autoDeliverReply),
        input.rateLimitRpm === undefined ? (current.rateLimitRpm ?? null) : input.rateLimitRpm,
        now,
        input.id,
      );
    return this.getPrincipal(input.id)!;
  }

  private mapPrincipalRow(row: PrincipalRow, identities: IdentityRow[]): PrincipalRecord {
    return {
      id: row.id,
      role: row.role,
      displayName: row.display_name,
      note: row.note,
      allowedProjects: parseJsonArray<string>(row.allowed_projects_json),
      allowedDocScopes: parseJsonArray<string>(row.allowed_doc_scopes_json),
      autoDeliverReply: row.auto_deliver_reply === 1,
      ...(row.rate_limit_rpm !== null ? { rateLimitRpm: row.rate_limit_rpm } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      identities: identities.map((id) => ({
        channelId: id.channel_id,
        platform: id.platform,
        platformUserId: id.platform_user_id,
        ...(id.union_id ? { unionId: id.union_id } : {}),
        ...(id.tenant_key ? { tenantKey: id.tenant_key } : {}),
        isExternalTenant: id.is_external_tenant === 1,
        rawName: id.raw_name,
        ...(id.avatar_url ? { avatarUrl: id.avatar_url } : {}),
        ...(id.department_label ? { departmentLabel: id.department_label } : {}),
        sourceChatIds: parseJsonArray<string>(id.source_chats_json),
        ...(id.name_missing_reason ? { nameMissingReason: id.name_missing_reason } : {}),
        principalId: id.principal_id,
        lastSeenAt: id.last_seen_at,
      })),
    };
  }

  // ---------- Project Profiles & Chinese-safe FTS5 Search ----------

  saveProjectProfile(input: SaveProjectProfileInput): ProjectProfileRecord {
    const projectPath = path.resolve(input.projectPath);
    if (!path.isAbsolute(projectPath)) throw new Error("项目路径必须是绝对路径。");
    const existing = this.getProjectProfile(projectPath);
    const now = nowIso();
    const displayName = input.displayName.trim() || path.basename(projectPath);
    const aliases = [...new Set((input.aliases ?? existing?.aliases ?? []).map((a) => a.trim()).filter(Boolean))];
    const description = (input.description ?? existing?.description ?? "").trim();
    const techStack = (input.techStack ?? existing?.techStack ?? "").trim();
    const defaultBranch = (input.defaultBranch ?? existing?.defaultBranch ?? "").trim();
    const defaultCoreKind =
      input.defaultCoreKind === undefined ? (existing?.defaultCoreKind ?? null) : input.defaultCoreKind;
    const defaultProviderId =
      input.defaultProviderId === undefined ? (existing?.defaultProviderId ?? null) : input.defaultProviderId;
    const defaultModelId =
      input.defaultModelId === undefined ? (existing?.defaultModelId ?? null) : input.defaultModelId;
    const defaultAccountId =
      input.defaultAccountId === undefined ? (existing?.defaultAccountId ?? null) : input.defaultAccountId;
    const defaultAntigravityAccountId =
      input.defaultAntigravityAccountId === undefined
        ? (existing?.defaultAntigravityAccountId ?? null)
        : input.defaultAntigravityAccountId;
    const defaultGrokAccountId =
      input.defaultGrokAccountId === undefined
        ? (existing?.defaultGrokAccountId ?? null)
        : input.defaultGrokAccountId;
    const defaultDispatchMode =
      input.defaultDispatchMode === undefined
        ? (existing?.defaultDispatchMode ?? null)
        : input.defaultDispatchMode;
    let defaultRecommendedAccountsJson: string | null;
    if (input.defaultRecommendedAccounts === undefined) {
      defaultRecommendedAccountsJson = existing?.defaultRecommendedAccounts
        ? JSON.stringify(existing.defaultRecommendedAccounts)
        : null;
    } else if (input.defaultRecommendedAccounts === null) {
      defaultRecommendedAccountsJson = null;
    } else {
      const checked = validateRecommendedAccountPolicy(
        input.defaultRecommendedAccounts,
        "defaultRecommendedAccounts",
      );
      if (!checked.ok) throw new Error(checked.error);
      defaultRecommendedAccountsJson = JSON.stringify(checked.value);
    }
    const defaultBashReviewMode =
      input.defaultBashReviewMode === undefined
        ? (existing?.defaultBashReviewMode ?? null)
        : input.defaultBashReviewMode;
    const boundChatIds = [
      ...new Set((input.boundChatIds ?? existing?.boundChatIds ?? []).map((c) => c.trim()).filter(Boolean)),
    ];
    const useWorktreeForIm = input.useWorktreeForIm ?? existing?.useWorktreeForIm ?? true;
    const enabledForOperator = input.enabledForOperator ?? existing?.enabledForOperator ?? false;

    const indexedText = buildFtsIndexedText(
      [displayName, aliases.join(" "), description, techStack, path.basename(projectPath)].join(" "),
    );

    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO project_profiles(
            project_path, display_name, aliases_json, description, tech_stack, default_branch,
            default_core_kind, default_provider_id, default_model_id,
            default_account_id, default_antigravity_account_id, default_grok_account_id, default_dispatch_mode, default_recommended_accounts_json, default_bash_review_mode,
            bound_chat_ids_json, use_worktree_for_im, enabled_for_operator, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(project_path) DO UPDATE SET
            display_name = excluded.display_name,
            aliases_json = excluded.aliases_json,
            description = excluded.description,
            tech_stack = excluded.tech_stack,
            default_branch = excluded.default_branch,
            default_core_kind = excluded.default_core_kind,
            default_provider_id = excluded.default_provider_id,
            default_model_id = excluded.default_model_id,
            default_account_id = excluded.default_account_id,
            default_antigravity_account_id = excluded.default_antigravity_account_id,
            default_grok_account_id = excluded.default_grok_account_id,
            default_dispatch_mode = excluded.default_dispatch_mode,
            default_recommended_accounts_json = excluded.default_recommended_accounts_json,
            default_bash_review_mode = excluded.default_bash_review_mode,
            bound_chat_ids_json = excluded.bound_chat_ids_json,
            use_worktree_for_im = excluded.use_worktree_for_im,
            enabled_for_operator = excluded.enabled_for_operator,
            updated_at = excluded.updated_at`,
        )
        .run(
          projectPath,
          displayName,
          JSON.stringify(aliases),
          description,
          techStack,
          defaultBranch,
          defaultCoreKind,
          defaultProviderId,
          defaultModelId,
          defaultAccountId,
          defaultAntigravityAccountId,
          defaultGrokAccountId,
          defaultDispatchMode,
          defaultRecommendedAccountsJson,
          defaultBashReviewMode,
          JSON.stringify(boundChatIds),
          Number(useWorktreeForIm),
          Number(enabledForOperator),
          now,
        );
      this.db.prepare("DELETE FROM project_profiles_fts WHERE project_path = ?").run(projectPath);
      this.db
        .prepare("INSERT INTO project_profiles_fts(project_path, indexed_text) VALUES (?, ?)")
        .run(projectPath, indexedText);
    });

    return this.getProjectProfile(projectPath)!;
  }

  getProjectProfile(projectPath: string): ProjectProfileRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM project_profiles WHERE project_path = ?")
      .get(path.resolve(projectPath)) as ProjectProfileRow | undefined;
    return row ? this.mapProjectRow(row) : undefined;
  }

  listProjectProfiles(): ProjectProfileRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM project_profiles ORDER BY display_name ASC")
      .all() as unknown as ProjectProfileRow[];
    return rows.map((row) => this.mapProjectRow(row));
  }

  searchProjectProfiles(query: string, limit = 10): ProjectProfileRecord[] {
    const match = buildFtsMatchQuery(query, "or");
    if (!match) return this.listProjectProfiles().slice(0, limit);
    const rows = this.db
      .prepare(
        `SELECT p.* FROM project_profiles_fts f
         JOIN project_profiles p ON p.project_path = f.project_path
         WHERE f.indexed_text MATCH ?
         ORDER BY bm25(project_profiles_fts) ASC
         LIMIT ?`,
      )
      .all(match, limit) as unknown as ProjectProfileRow[];
    return rows.map((row) => this.mapProjectRow(row));
  }

  private mapProjectRow(row: ProjectProfileRow): ProjectProfileRecord {
    return {
      projectPath: row.project_path,
      displayName: row.display_name,
      aliases: parseJsonArray<string>(row.aliases_json),
      description: row.description,
      techStack: row.tech_stack,
      defaultBranch: row.default_branch,
      ...(row.default_core_kind ? { defaultCoreKind: row.default_core_kind } : {}),
      ...(row.default_provider_id ? { defaultProviderId: row.default_provider_id } : {}),
      ...(row.default_model_id ? { defaultModelId: row.default_model_id } : {}),
      ...(row.default_account_id ? { defaultAccountId: row.default_account_id } : {}),
      ...(row.default_antigravity_account_id
        ? { defaultAntigravityAccountId: row.default_antigravity_account_id }
        : {}),
      ...(row.default_grok_account_id
        ? { defaultGrokAccountId: row.default_grok_account_id }
        : {}),
      ...(row.default_dispatch_mode === "recommended" || row.default_dispatch_mode === "manual"
        ? { defaultDispatchMode: row.default_dispatch_mode }
        : {}),
      ...(() => {
        if (!row.default_recommended_accounts_json) return {};
        try {
          const parsed = validateRecommendedAccountPolicy(JSON.parse(row.default_recommended_accounts_json));
          return parsed.ok ? { defaultRecommendedAccounts: parsed.value } : {};
        } catch {
          return {};
        }
      })(),
      ...(row.default_bash_review_mode && isBashReviewMode(row.default_bash_review_mode)
        ? { defaultBashReviewMode: row.default_bash_review_mode }
        : {}),
      boundChatIds: parseJsonArray<string>(row.bound_chat_ids_json),
      useWorktreeForIm: row.use_worktree_for_im === 1,
      enabledForOperator: row.enabled_for_operator === 1,
      updatedAt: row.updated_at,
    };
  }

  // ---------- Hot-Reload Policy Revisions ----------

  getPublishedPolicy(): OperatorPolicyRevisionRecord {
    const row = this.db
      .prepare("SELECT * FROM operator_policy_revisions WHERE status = 'published' ORDER BY revision DESC LIMIT 1")
      .get() as PolicyRevisionRow | undefined;
    if (!row) throw new Error("未找到已发布的接线员决策策略。");
    return this.mapPolicyRow(row);
  }

  getDraftPolicy(): OperatorPolicyRevisionRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM operator_policy_revisions WHERE status = 'draft' ORDER BY revision DESC LIMIT 1")
      .get() as PolicyRevisionRow | undefined;
    return row ? this.mapPolicyRow(row) : undefined;
  }

  listPolicyRevisions(limit = 30): OperatorPolicyRevisionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM operator_policy_revisions ORDER BY revision DESC LIMIT ?")
      .all(limit) as unknown as PolicyRevisionRow[];
    return rows.map((row) => this.mapPolicyRow(row));
  }

  savePolicyDraft(bundleInput: unknown, changeNote = ""): OperatorPolicyRevisionRecord {
    const validation = validateOperatorPolicyBundle(bundleInput, { requireTriageModel: false });
    if (!validation.ok || !validation.normalized) {
      throw new Error(
        `策略草稿校验失败：${validation.issues.map((i) => `${i.field}: ${i.message}`).join("；")}`,
      );
    }
    const now = nowIso();
    return this.transaction(() => {
      const existingDraft = this.db
        .prepare("SELECT revision FROM operator_policy_revisions WHERE status = 'draft' ORDER BY revision DESC LIMIT 1")
        .get() as { revision: number } | undefined;
      if (existingDraft) {
        this.db
          .prepare(
            "UPDATE operator_policy_revisions SET bundle_json = ?, change_note = ?, created_at = ? WHERE revision = ?",
          )
          .run(JSON.stringify(validation.normalized), changeNote.trim(), now, existingDraft.revision);
        return this.getPolicyRevision(existingDraft.revision)!;
      }
      const info = this.db
        .prepare(
          "INSERT INTO operator_policy_revisions(status, bundle_json, change_note, created_at, published_at) VALUES ('draft', ?, ?, ?, NULL)",
        )
        .run(JSON.stringify(validation.normalized), changeNote.trim(), now);
      return this.getPolicyRevision(Number(info.lastInsertRowid))!;
    });
  }

  publishPolicy(
    bundleInput?: unknown,
    changeNote = "",
    options?: { requireTriageModel?: boolean },
  ): OperatorPolicyRevisionRecord {
    const targetBundle = bundleInput ?? this.getDraftPolicy()?.bundle;
    if (!targetBundle) throw new Error("没有可发布的策略草稿。");
    const validation = validateOperatorPolicyBundle(targetBundle, {
      requireTriageModel: options?.requireTriageModel ?? false,
    });
    if (!validation.ok || !validation.normalized) {
      throw new Error(
        `策略发布校验失败：${validation.issues.map((i) => `${i.field}: ${i.message}`).join("；")}`,
      );
    }
    const now = nowIso();
    return this.transaction(() => {
      this.db.prepare("UPDATE operator_policy_revisions SET status = 'archived' WHERE status = 'published'").run();
      this.db.prepare("DELETE FROM operator_policy_revisions WHERE status = 'draft'").run();
      const info = this.db
        .prepare(
          `INSERT INTO operator_policy_revisions(status, bundle_json, change_note, created_at, published_at)
           VALUES ('published', ?, ?, ?, ?)`,
        )
        .run(JSON.stringify(validation.normalized), changeNote.trim(), now, now);
      return this.getPolicyRevision(Number(info.lastInsertRowid))!;
    });
  }

  rollbackPolicy(targetRevision: number): OperatorPolicyRevisionRecord {
    const target = this.getPolicyRevision(targetRevision);
    if (!target) throw new Error(`策略版本 v${targetRevision} 不存在。`);
    return this.publishPolicy(target.bundle, `回滚至版本 v${targetRevision}`);
  }

  getPolicyRevision(revision: number): OperatorPolicyRevisionRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM operator_policy_revisions WHERE revision = ?")
      .get(revision) as PolicyRevisionRow | undefined;
    return row ? this.mapPolicyRow(row) : undefined;
  }

  private mapPolicyRow(row: PolicyRevisionRow): OperatorPolicyRevisionRecord {
    return {
      revision: row.revision,
      status: row.status,
      bundle: JSON.parse(row.bundle_json) as OperatorPolicyBundle,
      changeNote: row.change_note,
      createdAt: row.created_at,
      ...(row.published_at ? { publishedAt: row.published_at } : {}),
    };
  }

  // ---------- Chat Directory ----------

  upsertChatSummaries(
    channelId: string,
    chats: ReadonlyArray<{
      chatId: string;
      name: string;
      isExternal?: boolean;
      tenantKey?: string;
    }>,
  ): boolean {
    const trimmedChannelId = channelId.trim();
    if (!trimmedChannelId || chats.length === 0) return false;
    const now = nowIso();
    const selectStmt = this.db.prepare(
      "SELECT name, is_external, tenant_key FROM im_chat_directory WHERE channel_id = ? AND chat_id = ?",
    );
    const upsertStmt = this.db.prepare(
      `INSERT INTO im_chat_directory(channel_id, chat_id, name, is_external, tenant_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_id, chat_id) DO UPDATE SET
         name = excluded.name,
         is_external = excluded.is_external,
         tenant_key = COALESCE(excluded.tenant_key, im_chat_directory.tenant_key),
         updated_at = excluded.updated_at`,
    );
    let changed = false;
    for (const chat of chats) {
      const chatId = chat.chatId?.trim();
      const name = chat.name?.trim();
      if (!chatId || !name) continue;
      const isExternal = chat.isExternal ? 1 : 0;
      const tenantKey = chat.tenantKey?.trim() || null;
      const existing = selectStmt.get(trimmedChannelId, chatId) as
        | { name: string; is_external: number; tenant_key: string | null }
        | undefined;
      if (
        !existing ||
        existing.name !== name ||
        existing.is_external !== isExternal ||
        (tenantKey !== null && existing.tenant_key !== tenantKey)
      ) {
        changed = true;
      }
      upsertStmt.run(trimmedChannelId, chatId, name, isExternal, tenantKey, now);
    }
    return changed;
  }

  seedChatNames(channelId: string, namesByChatId: Record<string, string>): boolean {
    const trimmedChannelId = channelId.trim();
    const entries = Object.entries(namesByChatId);
    if (!trimmedChannelId || entries.length === 0) return false;
    const now = nowIso();
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO im_chat_directory(channel_id, chat_id, name, is_external, tenant_key, updated_at)
       VALUES (?, ?, ?, 0, NULL, ?)`,
    );
    let changed = false;
    for (const [rawChatId, rawName] of entries) {
      const chatId = rawChatId.trim();
      const name = rawName.trim();
      if (!chatId || !name) continue;
      const info = stmt.run(trimmedChannelId, chatId, name, now);
      if (info.changes > 0) changed = true;
    }
    return changed;
  }

  getChatName(channelId: string, chatId: string): string | undefined {
    const row = this.db
      .prepare("SELECT name FROM im_chat_directory WHERE channel_id = ? AND chat_id = ?")
      .get(channelId.trim(), chatId.trim()) as { name?: string } | undefined;
    const trimmed = row?.name?.trim();
    return trimmed || undefined;
  }

  listChatNames(): Record<string, string> {
    const rows = this.db
      .prepare("SELECT channel_id, chat_id, name FROM im_chat_directory")
      .all() as Array<{ channel_id: string; chat_id: string; name: string }>;
    const result: Record<string, string> = {};
    for (const row of rows) {
      const name = row.name?.trim();
      if (row.channel_id && row.chat_id && name) {
        result[`${row.channel_id}:${row.chat_id}`] = name;
      }
    }
    return result;
  }

  // ---------- Inbound Events, Batches, Triage Runs & Decision Trace ----------

  /** The adapter can ACK after this transaction, before enrichment/models. */
  stageInbound(message: NormalizedInboundMessage, info: Omit<InboxAcceptInput, "sourceRef">): {
    record: InboundEventRecord; key: string; inserted: boolean; eligible: boolean;
  } {
    return this.transaction(() => {
      const key = inboxKey(info);
      const existing = this.inbox.get(key);
      // Distinct transport event IDs remain an audit trail; no target can consume another target's key.
      if (existing) {
        const duplicate = this.recordInboundEvent(message, "ignored_duplicate", { principalId: info.principalId });
        return { record: duplicate.record, key, inserted: false, eligible: false };
      }
      const source = this.recordInboundEvent(message, "received", { principalId: info.principalId });
      if (!source.inserted && source.record.ingestStatus !== "received") {
        return { record: source.record, key, inserted: false, eligible: false };
      }
      const accepted = this.inbox.accept({ ...info, sourceRef: source.record.id });
      return { record: source.record, key, inserted: accepted.inserted, eligible: accepted.record.state === "pending" };
    });
  }
  inboundEvent(id: string): InboundEventRecord | undefined {
    const row = this.db.prepare("SELECT * FROM im_inbound_events WHERE id=?").get(id) as unknown as InboundEventRow | undefined;
    return row ? this.mapInboundRow(row) : undefined;
  }
  /** Update enrichment of the same received event; never create another business unit. */
  finalizeInboundEvent(message: NormalizedInboundMessage, status: InboundEventIngestStatus, options?: { principalId?: string; batchId?: string }) {
    const row = this.db.prepare("SELECT * FROM im_inbound_events WHERE channel_id=? AND platform_event_id=?")
      .get(message.channelId,message.platformEventId) as unknown as InboundEventRow | undefined;
    if (!row) return this.recordInboundEvent(message,status,options);
    const inbox = this.inbox.getBySourceRef(row.id);
    if (!inbox || inbox.state !== "pending") return { inserted:false, record:this.mapInboundRow(row) };
    this.db.prepare(
      "UPDATE im_inbound_events SET ingest_status=?,principal_id=?,batch_id=?,text_content=?,attachments_json=?,raw_meta_json=? WHERE id=?"
    ).run(status,options?.principalId??row.principal_id,options?.batchId??row.batch_id,message.text,
      JSON.stringify(message.attachments),JSON.stringify({ ...message.rawMeta, senderType: message.senderType ?? "user", senderTenantKey: message.senderTenantKey, occurredAt: message.occurredAt, inThread: message.address.inThread === true, platformThreadId: message.address.platformThreadId }),row.id);
    return { inserted:true,record:this.inboundEvent(row.id)! };
  }

  recordInboundEvent(
    message: NormalizedInboundMessage,
    ingestStatus: InboundEventIngestStatus,
    options?: { principalId?: string; batchId?: string },
  ): { inserted: boolean; record: InboundEventRecord } {
    const id = `iev_${randomUUID()}`;
    const receivedAt = nowIso();
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO im_inbound_events(
          id, channel_id, platform_event_id, platform_message_id, chat_type, chat_id,
          thread_key, reply_to_message_id, sender_platform_id, principal_id, mentioned_bot,
          text_content, attachments_json, raw_meta_json, ingest_status, batch_id, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        message.channelId,
        message.platformEventId,
        message.platformMessageId,
        message.address.chatType,
        message.address.chatId,
        message.address.threadKey,
        message.address.replyToMessageId ?? null,
        message.senderPlatformId,
        options?.principalId ?? null,
        Number(message.mentionedBot),
        message.text,
        JSON.stringify(message.attachments),
        JSON.stringify({ ...message.rawMeta, senderType: message.senderType ?? "user", senderTenantKey: message.senderTenantKey, occurredAt: message.occurredAt, inThread: message.address.inThread === true, platformThreadId: message.address.platformThreadId }),
        ingestStatus,
        options?.batchId ?? null,
        receivedAt,
      );

    const row = this.db
      .prepare("SELECT * FROM im_inbound_events WHERE channel_id = ? AND platform_event_id = ?")
      .get(message.channelId, message.platformEventId) as unknown as InboundEventRow;
    return { inserted: info.changes > 0, record: this.mapInboundRow(row) };
  }

  hasInboundEvent(channelId: string, platformEventId: string): boolean {
    return Boolean(this.db
      .prepare("SELECT 1 FROM im_inbound_events WHERE channel_id = ? AND platform_event_id = ?")
      .get(channelId, platformEventId));
  }

  listRecentInboundEvents(limit = 50): InboundEventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM im_inbound_events ORDER BY received_at DESC LIMIT ?")
      .all(limit) as unknown as InboundEventRow[];
    return rows.map((row) => this.mapInboundRow(row));
  }

  groupChatIds(channelId: string): string[] {
    return this.db.prepare(`SELECT chat_id FROM im_inbound_events
      WHERE channel_id=? AND chat_type='group' AND ingest_status!='ignored_chat_not_allowed'
      UNION SELECT chat_id FROM im_outbound_messages WHERE channel_id=? AND chat_type='group' AND chat_id!=''`)
      .all(channelId,channelId).map(row => String(row.chat_id));
  }

  // For the directory do one indexed seek per chat, not a scan of every message
  // or a full snapshot of every assistant for every row in the list.
  groupHistory(channelId: string, chatIds: string[], recent = false) {
    const ids = JSON.stringify(chatIds);
    const inbound = this.db.prepare(`
      SELECT e.*, COALESCE(NULLIF(TRIM(i.raw_name), ''),
        CASE WHEN p.role != 'owner' OR p.display_name != '主人' THEN NULLIF(TRIM(p.display_name), '') END
      ) AS sender, p.role AS sender_role, b.status AS batch_status,
        CASE WHEN ixb.classification IN ('ambient_quiet','ambient_pending') THEN 'drop_ignore' ELSE t.gate_outcome END AS gate_outcome,
        CASE WHEN ixb.classification='ambient_quiet' THEN 1.0 WHEN ixb.classification='ambient_pending' THEN 0.0 ELSE json_extract(t.decision_json,'$.workScopeConfidence') END AS scope_confidence
      FROM json_each(?) AS g JOIN im_inbound_events AS e ON e.rowid IN (
        SELECT rowid FROM im_inbound_events
        WHERE channel_id=? AND chat_id=g.value AND chat_type='group'
          AND ingest_status!='ignored_chat_not_allowed'
        ORDER BY received_at DESC, rowid DESC LIMIT ?
      )
      LEFT JOIN principal_identities i ON i.channel_id=e.channel_id AND i.platform_user_id=e.sender_platform_id
      LEFT JOIN principals p ON p.id=COALESCE(i.principal_id,e.principal_id)
      LEFT JOIN im_message_batches b ON b.id=e.batch_id
      LEFT JOIN triage_runs t ON t.id=b.triage_run_id AND b.status='ignored'
      LEFT JOIN assistant_inbox ixb ON ixb.source_ref=e.id
    `).all(ids,channelId,recent ? 100 : 1) as unknown as (InboundEventRow & {
      sender: string | null; sender_role: string | null; batch_status: MessageBatchRecord["status"] | null;
      gate_outcome: TriageRunRecord["gateOutcome"] | null; scope_confidence: number | null;
    })[];
    const outbound = this.db.prepare(`
      SELECT o.* FROM json_each(?) AS g JOIN im_outbound_messages o ON o.rowid IN (
        SELECT rowid FROM im_outbound_messages
        WHERE channel_id=? AND chat_id=g.value AND chat_type='group'
        ORDER BY created_at DESC, rowid DESC LIMIT ?
      )
    `).all(ids,channelId,recent ? 100 : 1) as unknown as OutboundMessageRow[];
    return {
      inbound: inbound.map(row => ({ ...this.mapInboundRow(row), sender: row.sender, isOwner: row.sender_role === "owner",
        batchStatus: row.batch_status, gateOutcome: row.gate_outcome, scopeConfidence: row.scope_confidence,
      })),
      outbound: outbound.map(row => this.mapOutboundMessageRow(row)),
    };
  }

  /** Status only: the owner group projection never opens batch prompt/body. */
  workGroupBatchStatus(batchId:string):MessageBatchStatus|undefined {
    return (this.db.prepare("SELECT status FROM im_message_batches WHERE id=?").get(batchId) as {status:MessageBatchStatus}|undefined)?.status;
  }

  /** Inspect transport status only for this exact authorized original reply.
   * Another sent reply must not hide an unresolved independent send action. */
  workGroupDeliveryState(input:{channelId:string;chatId:string;messageId:string;inboxKey:string;scopeId:string;principalId:string;authorityVersion:string}):"unknown"|"pending"|"failed"|undefined {
    const row=this.db.prepare(`SELECT status FROM im_outbox WHERE channel_id=?
      AND op_type IN ('send_message','send_card','send_image','send_file') AND status IN ('unknown','pending','sending','failed')
      AND json_extract(payload_json,'$.address.platform')='feishu' AND json_extract(payload_json,'$.address.channelId')=?
      AND json_extract(payload_json,'$.address.chatType')='group' AND json_extract(payload_json,'$.address.chatId')=?
      AND json_extract(payload_json,'$.address.replyToMessageId')=?
      AND json_extract(payload_json,'$.authority.scopeId')=? AND json_extract(payload_json,'$.authority.principalId')=?
      AND json_extract(payload_json,'$.authority.authorityVersion')=?
      AND (json_extract(payload_json,'$.sourceKey')=? OR json_extract(payload_json,'$.originalReplyRef')=?)
      ORDER BY CASE status WHEN 'unknown' THEN 0 WHEN 'sending' THEN 1 WHEN 'pending' THEN 1 ELSE 2 END LIMIT 1`)
      .get(input.channelId,input.channelId,input.chatId,input.messageId,input.scopeId,input.principalId,input.authorityVersion,input.messageId,input.inboxKey) as {status:string}|undefined;
    return row?.status==="unknown"?"unknown":row?.status==="pending"||row?.status==="sending"?"pending":row?.status==="failed"?"failed":undefined;
  }

  /** Bounded, read-only group transport rows for the owner's main message view.
   * Join Inbox by original source row so rejected/duplicate unrelated traffic
   * cannot displace legitimate requests. Caller must revalidate live authority. */
  workGroupActivity(channelId: string, targetId: string, chatIds: readonly string[], limit: number) {
    const ids = JSON.stringify(chatIds);
    const n = Math.max(1, Math.min(400, Math.trunc(limit)));
    const inbound = this.db.prepare(`
      SELECT e.* FROM im_inbound_events e
      JOIN assistant_inbox i ON i.source_ref=e.id
      WHERE e.channel_id=? AND e.chat_type='group' AND e.chat_id IN (SELECT value FROM json_each(?))
        AND i.platform='feishu' AND i.target_id=? AND i.channel_id=e.channel_id AND i.source_id=e.platform_message_id
        AND (i.state!='rejected' OR i.recalled_at IS NOT NULL)
      ORDER BY e.received_at DESC,e.rowid DESC LIMIT ?
    `).all(channelId,ids,targetId,n) as unknown as InboundEventRow[];
    const outbound = this.db.prepare(`
      SELECT * FROM im_outbound_messages WHERE channel_id=? AND chat_type='group'
        AND chat_id IN (SELECT value FROM json_each(?)) AND reply_to_message_id IS NOT NULL
      ORDER BY created_at DESC,rowid DESC LIMIT ?
    `).all(channelId,ids,n) as unknown as OutboundMessageRow[];
    return { inbound: inbound.map(e => this.mapInboundRow(e)), outbound: outbound.map(o=>this.mapOutboundMessageRow(o)) };
  }

  /** Resolve the exact source row, never another duplicate event, tenant or chat. */
  workGroupReplySource(channelId:string,targetId:string,chatId:string,messageId:string):InboundEventRecord|undefined {
    const rows = this.db.prepare(`
      SELECT e.* FROM im_inbound_events e JOIN assistant_inbox i ON i.source_ref=e.id
      WHERE e.channel_id=? AND e.chat_type='group' AND e.chat_id=? AND e.platform_message_id=?
        AND i.channel_id=e.channel_id AND i.source_id=e.platform_message_id AND i.platform='feishu' AND i.target_id=?
      ORDER BY e.received_at DESC LIMIT 2
    `).all(channelId,chatId,messageId,targetId) as unknown as InboundEventRow[];
    return rows.length===1 ? this.mapInboundRow(rows[0]!) : undefined;
  }

  /** The audit preview truncates long messages. Recover more text only from
   * a uniquely identified *sent* transport command whose actual destination,
   * reply target, platform receipt and visible audit prefix all agree. */
  workGroupSentText(message:OutboundMessageRecord):string|undefined {
    if(message.msgType!=="text"||message.recalledAt||!message.replyToMessageId)return;
    const rows=this.db.prepare(`
      SELECT payload_json FROM im_outbox WHERE channel_id=? AND message_id=?
        AND op_type='send_message' AND status='sent' LIMIT 2
    `).all(message.channelId,message.platformMessageId) as {payload_json:string}[];
    if(rows.length!==1)return;
    const payload=parseJsonRecord(rows[0]!.payload_json);
    const address=payload.address as Record<string,unknown>|undefined;
    if(!address||address.platform!=="feishu"||address.channelId!==message.channelId||
       address.chatId!==message.chatId||address.chatType!=="group"||
       address.replyToMessageId!==message.replyToMessageId||typeof payload.text!=="string"||
       payload.text.slice(0,1200)!==message.contentPreview)return;
    return payload.text;
  }

  mentionCandidates(channelId: string, chatId: string, ids: readonly string[]) {
    if (!ids.length) return [];
    return this.db.prepare(`
      SELECT DISTINCT e.platform_message_id AS messageId,
        CASE WHEN e.ingest_status='received' THEN e.id WHEN b.status IN ('debouncing','queued','triaging') THEN b.id END AS pendingBatchId
      FROM im_inbound_events e
      LEFT JOIN im_message_batches b ON b.id=e.batch_id
      LEFT JOIN triage_runs t ON t.id=b.triage_run_id
      WHERE e.channel_id=? AND e.chat_id=? AND e.chat_type='group'
        AND e.platform_message_id IN (SELECT value FROM json_each(?))
        AND json_extract(e.raw_meta_json, '$.senderType') IS NOT 'app'
        AND json_extract(e.raw_meta_json, '$.senderType') IS NOT 'unknown'
        AND e.ingest_status IN ('ignored_no_mention','received','accepted')
        AND NOT EXISTS (SELECT 1 FROM assistant_inbox ixb WHERE ixb.source_ref=e.id AND ixb.recalled_at IS NOT NULL)
      ORDER BY e.received_at ASC
    `).all(channelId, chatId, JSON.stringify(ids)) as unknown as { messageId: string; pendingBatchId: string | null }[];
  }

  externalSession(key: string): ExternalSessionCheckpoint | undefined {
    const row = this.db.prepare("SELECT value_json FROM operator_meta WHERE key = ?")
      .get("external-session:" + key);
    return row ? JSON.parse(String(row.value_json)) : undefined;
  }

  saveExternalSession(key: string, value?: ExternalSessionCheckpoint) {
    if (!value) {
      this.db.prepare("DELETE FROM operator_meta WHERE key = ?").run("external-session:" + key);
      return;
    }
    this.db.prepare("INSERT OR REPLACE INTO operator_meta VALUES (?, ?, ?)")
      .run("external-session:" + key, JSON.stringify(value), new Date().toISOString());
  }

  colleagueRequests(scope: { channelId: string; chatId: string; topic: string; sender: string }, principal: string) {
    return this.db.prepare(`
      SELECT DISTINCT c.id, c.status, c.mode, c.created_at, j.status AS execution
      FROM operator_request_cards c JOIN im_inbound_events e ON e.batch_id = c.batch_id
      LEFT JOIN dispatch_jobs j ON j.id = c.dispatch_job_id
      WHERE c.channel_id = ? AND e.chat_id = ? AND COALESCE(json_extract(e.raw_meta_json, '$.threadId'), '') = ?
        AND e.sender_platform_id = ? AND c.requester_principal_id = ?
      ORDER BY c.created_at DESC LIMIT 5
    `).all(scope.channelId, scope.chatId, scope.topic, scope.sender, principal);
  }

  searchChatMessages(scope: { channelId: string; chatId: string; chatType: string; topic: string; before: string; sender: string; mentioned: boolean },
    query: string, limit = 16) {
    // Replies inherit the topic of their target. A main-chat search never reads topic bodies.
    const rows = this.db.prepare(`
      WITH visible AS (
        SELECT * FROM im_inbound_events WHERE channel_id = ? AND chat_id = ? AND chat_type = ?
          AND received_at <= ? AND (ingest_status = 'accepted' OR
            (? = 1 AND ingest_status = 'ignored_no_mention' AND json_extract(raw_meta_json, '$.senderType') IS NOT 'app'))
          AND COALESCE(json_extract(raw_meta_json, '$.threadId'), '') = ?
          AND (chat_type = 'group' OR sender_platform_id = ?)
          AND NOT EXISTS (SELECT 1 FROM assistant_inbox ixb WHERE ixb.source_ref=im_inbound_events.id AND ixb.recalled_at IS NOT NULL)
      )
      SELECT platform_message_id AS id, sender_platform_id AS sender, received_at AS time,
        json_extract(raw_meta_json, '$.parentId') AS parent,
        (SELECT display_name FROM principals WHERE id = visible.principal_id) AS name,
        text_content AS body, attachments_json AS attachments
        FROM visible WHERE instr(lower(text_content), lower(?)) > 0
      UNION ALL
      SELECT o.platform_message_id, 'assistant', o.created_at, o.reply_to_message_id, '助理', substr(o.content_preview,1,1200), '[]'
        FROM im_outbound_messages o JOIN visible v ON v.platform_message_id = o.reply_to_message_id
        WHERE o.channel_id = v.channel_id AND o.chat_id = v.chat_id AND o.recalled_at IS NULL
          AND o.created_at <= ? AND instr(lower(o.content_preview),lower(?)) > 0
      ORDER BY time DESC LIMIT ?
    `).all(scope.channelId, scope.chatId, scope.chatType, scope.before, Number(scope.mentioned), scope.topic, scope.sender, query, scope.before, query, limit);
    return rows.map(row => {
      const attachments = JSON.parse(String(row.attachments)) as InboundEventRecord["attachments"];
      const normalizedAttachments = attachments
        .filter((att) => att.platformFileKey || att.unsupportedReason)
        .map((att) => ({
          kind: att.kind,
          platformMessageId: att.platformMessageId || String(row.id),
          ...(att.platformFileKey ? { platformFileKey: att.platformFileKey } : {}),
          ...(att.fileName ? { fileName: att.fileName } : {}),
          ...(att.unsupportedReason ? { unsupportedReason: att.unsupportedReason } : {}),
        }));
      const sent=row.sender==="assistant"&&scope.chatType==="group"
        ?this.db.prepare("SELECT * FROM im_outbound_messages WHERE channel_id=? AND chat_id=? AND platform_message_id=? AND recalled_at IS NULL LIMIT 2")
           .all(scope.channelId,scope.chatId,String(row.id)) as unknown as OutboundMessageRow[]:undefined;
      const full=sent?.length===1?this.workGroupSentText(this.mapOutboundMessageRow(sent[0]!)):undefined;
      const raw=full??String(row.body);
      const marker="\n…[超长历史保留首尾]…\n", max=8192;
      const body=raw.length<=max?raw:raw.slice(0,Math.floor((max-marker.length)/3))+marker+raw.slice(-Math.ceil((max-marker.length)*2/3));
      return {
        id: String(row.id), sender: String(row.sender), name: row.name, parent: row.parent, time: String(row.time), body,
        image: attachments.some(a => a.kind === "image"),
        ...(normalizedAttachments.length > 0 ? { attachments: normalizedAttachments } : {}),
      };
    });
  }

  listRecentInboundEventsForChat(
    channelId: string,
    chatId: string,
    limit = 20,
  ): InboundEventRecord[] {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM im_inbound_events
         WHERE channel_id = ? AND chat_id = ?
         ORDER BY received_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(channelId, chatId, safeLimit) as unknown as InboundEventRow[];
    return rows.map((row) => this.mapInboundRow(row));
  }

  findInboundEventByPlatformMessageId(
    channelId: string,
    platformMessageId: string,
  ): InboundEventRecord | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM im_inbound_events WHERE channel_id = ? AND platform_message_id = ? ORDER BY received_at DESC LIMIT 1",
      )
      .get(channelId, platformMessageId) as unknown as InboundEventRow | undefined;
    return row ? this.mapInboundRow(row) : undefined;
  }

  listInboundEventsByBatch(batchId: string): InboundEventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM im_inbound_events WHERE batch_id = ? ORDER BY received_at ASC")
      .all(batchId) as unknown as InboundEventRow[];
    return rows.map((row) => this.mapInboundRow(row));
  }

  private mapInboundRow(row: InboundEventRow): InboundEventRecord {
    return {
      id: row.id,
      channelId: row.channel_id,
      platformEventId: row.platform_event_id,
      platformMessageId: row.platform_message_id,
      chatType: row.chat_type,
      chatId: row.chat_id,
      threadKey: row.thread_key,
      ...(row.reply_to_message_id ? { replyToMessageId: row.reply_to_message_id } : {}),
      senderPlatformId: row.sender_platform_id,
      ...(row.principal_id ? { principalId: row.principal_id } : {}),
      mentionedBot: row.mentioned_bot === 1,
      textContent: row.text_content,
      attachments: parseJsonArray(row.attachments_json),
      rawMeta: parseJsonRecord(row.raw_meta_json),
      ingestStatus: row.ingest_status,
      ...(row.batch_id ? { batchId: row.batch_id } : {}),
      receivedAt: row.received_at,
    };
  }

  saveMessageBatch(batch: MessageBatchRecord): MessageBatchRecord {
    this.db
      .prepare(
        `INSERT INTO im_message_batches(
          id, channel_id, chat_type, chat_id, thread_key, principal_id, priority,
          combined_text, attachments_json, event_ids_json, status, policy_revision,
          triage_run_id, dispatch_job_id, error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          combined_text = excluded.combined_text,
          attachments_json = excluded.attachments_json,
          event_ids_json = excluded.event_ids_json,
          status = excluded.status,
          policy_revision = excluded.policy_revision,
          triage_run_id = excluded.triage_run_id,
          dispatch_job_id = excluded.dispatch_job_id,
          error = excluded.error,
          updated_at = excluded.updated_at`,
      )
      .run(
        batch.id,
        batch.channelId,
        batch.chatType,
        batch.chatId,
        batch.threadKey,
        batch.principalId,
        batch.priority,
        batch.combinedText,
        JSON.stringify(batch.attachments),
        JSON.stringify(batch.eventIds),
        batch.status,
        batch.policyRevision ?? null,
        batch.triageRunId ?? null,
        batch.dispatchJobId ?? null,
        batch.error ?? null,
        batch.createdAt,
        batch.updatedAt,
      );
    for (const eventId of batch.eventIds) {
      this.db.prepare("UPDATE im_inbound_events SET batch_id = ? WHERE id = ?").run(batch.id, eventId);
    }
    return batch;
  }

  getMessageBatch(batchId: string): MessageBatchRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM im_message_batches WHERE id = ?")
      .get(batchId) as BatchRow | undefined;
    return row ? this.mapBatchRow(row) : undefined;
  }

  listMessageBatches(limit = 50): MessageBatchRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM im_message_batches ORDER BY created_at DESC LIMIT ?")
      .all(limit) as unknown as BatchRow[];
    return rows.map((row) => this.mapBatchRow(row));
  }

  private mapBatchRow(row: BatchRow): MessageBatchRecord {
    return {
      id: row.id,
      channelId: row.channel_id,
      chatType: row.chat_type,
      chatId: row.chat_id,
      threadKey: row.thread_key,
      principalId: row.principal_id,
      priority: row.priority as 0 | 1 | 2 | 3,
      combinedText: row.combined_text,
      attachments: parseJsonArray(row.attachments_json),
      eventIds: parseJsonArray<string>(row.event_ids_json),
      status: row.status,
      ...(row.policy_revision !== null ? { policyRevision: row.policy_revision } : {}),
      ...(row.triage_run_id ? { triageRunId: row.triage_run_id } : {}),
      ...(row.dispatch_job_id ? { dispatchJobId: row.dispatch_job_id } : {}),
      ...(row.error ? { error: row.error } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  saveTriageRun(run: TriageRunRecord): TriageRunRecord {
    this.db
      .prepare(
        `INSERT INTO triage_runs(
          id, batch_id, is_dry_run, replay_of_triage_id, policy_revision, backend,
          provider_id, model_id, state_json, rendered_prompt_json, raw_response_text,
          decision_json, gate_outcome, gate_reason, token_usage_json, latency_ms, error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.batchId ?? null,
        Number(run.isDryRun),
        run.replayOfTriageId ?? null,
        run.policyRevision,
        run.backend,
        run.providerId,
        run.modelId,
        JSON.stringify(run.state),
        JSON.stringify(run.renderedPrompt),
        run.rawResponseText ?? null,
        run.decision ? JSON.stringify(run.decision) : null,
        run.gateOutcome,
        run.gateReason,
        run.tokenUsage ? JSON.stringify(run.tokenUsage) : null,
        run.latencyMs,
        run.error ?? null,
        run.createdAt,
      );
    return run;
  }

  getTriageRun(id: string): TriageRunRecord | undefined {
    const row = this.db.prepare("SELECT * FROM triage_runs WHERE id = ?").get(id) as TriageRunRow | undefined;
    return row ? this.mapTriageRunRow(row) : undefined;
  }

  listTriageRunsForBatch(batchId: string): TriageRunRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM triage_runs WHERE batch_id = ? ORDER BY created_at DESC")
      .all(batchId) as unknown as TriageRunRow[];
    return rows.map((row) => this.mapTriageRunRow(row));
  }

  listRecentTriageRuns(
    limit = 30,
    options?: { includeDryRuns?: boolean },
  ): TriageRunRecord[] {
    const includeDryRuns = options?.includeDryRuns ?? true;
    const rows = (
      includeDryRuns
        ? this.db
            .prepare("SELECT * FROM triage_runs ORDER BY created_at DESC LIMIT ?")
            .all(limit)
        : this.db
            .prepare("SELECT * FROM triage_runs WHERE is_dry_run = 0 ORDER BY created_at DESC LIMIT ?")
            .all(limit)
    ) as unknown as TriageRunRow[];
    return rows.map((row) => this.mapTriageRunRow(row));
  }

  private mapTriageRunRow(row: TriageRunRow): TriageRunRecord {
    return {
      id: row.id,
      ...(row.batch_id ? { batchId: row.batch_id } : {}),
      isDryRun: row.is_dry_run === 1,
      ...(row.replay_of_triage_id ? { replayOfTriageId: row.replay_of_triage_id } : {}),
      policyRevision: row.policy_revision,
      backend: row.backend,
      providerId: row.provider_id,
      modelId: row.model_id,
      state: JSON.parse(row.state_json),
      renderedPrompt: parseJsonRecord(row.rendered_prompt_json),
      ...(row.raw_response_text !== null ? { rawResponseText: row.raw_response_text } : {}),
      ...(row.decision_json ? { decision: JSON.parse(row.decision_json) } : {}),
      gateOutcome: row.gate_outcome,
      gateReason: row.gate_reason,
      ...(row.token_usage_json ? { tokenUsage: parseJsonRecord(row.token_usage_json) } : {}),
      latencyMs: row.latency_ms,
      ...(row.error ? { error: row.error } : {}),
      createdAt: row.created_at,
    };
  }

  appendTraceStep(input: {
    batchId: string;
    stage: DecisionTraceStage;
    status: DecisionTraceStatus;
    summary: string;
    detail?: Record<string, unknown>;
    durationMs?: number;
    error?: string;
  }): DecisionTraceStepRecord {
    const seqRow = this.db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM decision_trace_steps WHERE batch_id = ?")
      .get(input.batchId) as { max_seq: number };
    const record: DecisionTraceStepRecord = {
      id: `trc_${randomUUID()}`,
      batchId: input.batchId,
      seq: seqRow.max_seq + 1,
      stage: input.stage,
      status: input.status,
      summary: input.summary,
      detail: input.detail ?? {},
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.error ? { error: input.error } : {}),
      occurredAt: nowIso(),
    };
    this.db
      .prepare(
        `INSERT INTO decision_trace_steps(
          id, batch_id, seq, stage, status, summary, detail_json, duration_ms, error, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.batchId,
        record.seq,
        record.stage,
        record.status,
        record.summary,
        JSON.stringify(record.detail),
        record.durationMs ?? null,
        record.error ?? null,
        record.occurredAt,
      );
    return record;
  }

  listTraceSteps(batchId: string): DecisionTraceStepRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM decision_trace_steps WHERE batch_id = ? ORDER BY seq ASC")
      .all(batchId) as unknown as TraceStepRow[];
    return rows.map((row) => ({
      id: row.id,
      batchId: row.batch_id,
      seq: row.seq,
      stage: row.stage,
      status: row.status,
      summary: row.summary,
      detail: parseJsonRecord(row.detail_json),
      ...(row.duration_ms !== null ? { durationMs: row.duration_ms } : {}),
      ...(row.error ? { error: row.error } : {}),
      occurredAt: row.occurred_at,
    }));
  }

  // ---------- Dispatch Jobs ----------

  workRules(): WorkRules {
    const row = this.db.prepare("SELECT value_json FROM operator_meta WHERE key = 'work_rules'").get();
    const saved = row ? JSON.parse(String(row.value_json)) : {};
    const defaults: WorkRules = {
      completed: "auto", failed: "active", cancelled: "active", blocked: "review",
      awaiting_plan: "review", waiting_owner: "review", awaiting_reply_review: "review",
    };
    return { ...defaults, ...saved };
  }

  setWorkRule(event: unknown, action: unknown): void {
    if (typeof event !== "string" || !isWorkEvent(event) ||
        typeof action !== "string" || !Object.hasOwn(WORK_ACTIONS, action) || (action === "auto" && event !== "completed")) {
      throw new Error("无效的工作自动化规则。");
    }
    this.transaction(() => {
      const rules = { ...this.workRules(), [event]: action };
      this.db.prepare(`INSERT INTO operator_meta(key, value_json, updated_at) VALUES('work_rules', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
        .run(JSON.stringify(rules), nowIso());
    });
  }

  pendingFeishuWork(threadId: string, channelId: string, chatId: string, owner: string) {
    const rows = this.db.prepare(WORK_ITEM_SELECT_WITH_LOG_SUMMARY + `
      WHERE w.topic_id IS NULL AND w.status IN ('active', 'waiting_owner') AND w.next_follow_up_at IS NULL
        AND json_extract(w.notify_target_json, '$.feishu.channelId') = ?
        AND json_extract(w.notify_target_json, '$.feishu.chatId') = ?
        AND json_extract(w.notify_target_json, '$.feishu.mentionPlatformUserId') = ?
        AND (SELECT count(*) FROM assistant_executions e WHERE e.item_id = w.id) = 1
        AND EXISTS (SELECT 1 FROM assistant_executions e WHERE e.item_id = w.id
          AND json_extract(e.execution_json, '$.sourceThreadId') = ?
          AND json_extract(e.execution_json, '$.standalone') = 1
          AND json_extract(e.execution_json, '$.status') = 'completed')
      ORDER BY w.updated_at DESC LIMIT 20`).all(channelId, chatId, owner, threadId) as unknown as WorkItemJoinedRow[];
    return rows.map(row => this.mapWorkItemRow(row));
  }

  applyWorkUpdates(updates: import("./mori-feishu-work").WorkUpdate[], sourceRef: Record<string, unknown>) {
    this.transaction(() => {
      for (const { code, status, revision, summary, nextAction } of updates) {
        this.appendWorkItemLog({
          workItemId: code, expectedRevision: revision, actor: "assistant", eventType: "check_result",
          status, summary, nextAction, sourceRef, waitingOnType: status === "waiting_owner" ? "owner" : "none",
          waitingOnLabel: "", waitingOnPrincipalId: null,
        });
      }
    });
  }

  requireDispatchItem(id: string): AssistantWorkItemRecord {
    const item = this.getWorkItem(id);
    if (!item || item.kind !== "item" || WORK_ITEM_CLOSED_STATUSES.has(item.status)) {
      throw new Error("请选择当前助理尚未关闭的跟进事项。");
    }
    return item;
  }

  // Enrol only on explicit dispatch. Later thread notifications (including replays
  // after a restart) must never recreate deleted work or adopt unrelated threads.
  syncExecution(update: WorkExecution, start?: { title: string; itemId?: string; question?: string; feishu?: WorkItemNotifyTarget["feishu"] }) {
    const row = this.db.prepare("SELECT item_id, execution_json FROM assistant_executions WHERE execution_key = ?")
      .get(update.key);
    if (row ? !row.item_id : !start) return;
    const previous: WorkExecution | undefined = row ? JSON.parse(String(row.execution_json)) : undefined;
    // Automatic retries share the original item, including its deletion tombstone.
    const original = !row && update.reworkOf
      ? this.db.prepare("SELECT item_id, execution_json FROM assistant_executions WHERE execution_key = ?")
          .get("subtask:" + update.reworkOf)
      : undefined;
    if (original && !original.item_id) return;
    const standalone = original ? JSON.parse(String(original.execution_json)).standalone : !start?.itemId;
    const execution = { ...(!row && standalone ? { standalone: true } : {}), ...previous, ...update };
    if (!update.review) delete execution.review;
    const json = JSON.stringify(execution);
    if (row?.execution_json === json) return;

    return this.transaction(() => {
      const item = row ? this.getWorkItem(String(row.item_id))!
        : original ? this.getWorkItem(String(original.item_id))!
        : start!.itemId ? this.requireDispatchItem(start!.itemId)
        : this.saveWorkItem({
          title: start!.title.trim().slice(0, 200) || "Agent 工作任务",
          status: "waiting_agent", visibilityScope: "owner_only",
          ...(start!.feishu ? { notifyChannel: "feishu", notifyTarget: { feishu: start!.feishu } } : {}),
        });
      if(item.topicId){
        const f=this.db.prepare("SELECT topic_spec_revision,topic_attempt,topic_execution_state FROM assistant_executions WHERE execution_key=?").get(update.key);
        // Registered native execution identities are immutable; stale or ambiguous updates cannot overwrite their evidence.
        if(f?.topic_attempt && ((update.topicAttempt && update.topicAttempt!==f.topic_attempt) || (update.topicSpecRevision!==undefined&&update.topicSpecRevision!==f.topic_spec_revision)))return item;
        if(f?.topic_execution_state==="succeeded" && execution.status!=="completed" || f?.topic_execution_state==="failed" && execution.status!=="failed" || f?.topic_execution_state==="cancelled" && execution.status!=="cancelled")return item;
      }
      this.db.prepare(`INSERT INTO assistant_executions(execution_key, item_id, execution_json)
        VALUES (?, ?, ?) ON CONFLICT(execution_key) DO UPDATE SET execution_json = excluded.execution_json`)
        .run(update.key, item.id, json);
      const { status } = execution;
      if (item.topicId) {
        // Topic business completion belongs to the Main's explicit review, not a host state transition.
        const topicSpecRevision = execution.topicSpecRevision ?? previous?.topicSpecRevision;
        const previousFact = this.db.prepare("SELECT topic_spec_revision,topic_attempt,topic_execution_state FROM assistant_executions WHERE execution_key=?").get(update.key) as {topic_spec_revision:number|null;topic_attempt:string|null;topic_execution_state:string|null}|undefined;
        const spec = topicSpecRevision ?? previousFact?.topic_spec_revision;
        const attempt = execution.topicAttempt ?? previousFact?.topic_attempt;
        const fact = status === "completed" ? "succeeded" : status === "running" || status === "starting" ? "running" : status === "queued" ? "queued" : status === "failed" ? "failed" : status === "cancelled" ? "cancelled" : status === "idle" ? "unknown" : "blocked";
        if(spec!==undefined && spec!==null && attempt && (!previousFact?.topic_attempt || previousFact.topic_attempt===attempt || (previousFact.topic_spec_revision ?? 0)<spec)
          &&!["succeeded","failed","cancelled"].includes(previousFact?.topic_execution_state??"")){
          this.db.prepare("UPDATE assistant_executions SET topic_spec_revision=?,topic_attempt=?,topic_execution_state=?,topic_receipt_json=? WHERE execution_key=?").run(spec,attempt,fact,JSON.stringify({status,key:execution.key}),execution.key);
          this.topics.reconcileWorkReviewReadiness(item.id);
        }
        return this.getWorkItem(item.id);
      }
      // Loading legacy subtask metadata must not replace an archived item's closure note.
      if ((previous?.status === status && previous.review === execution.review) ||
          (previous && execution.subtaskId && WORK_ITEM_CLOSED_STATUSES.has(item.status))) {
        return this.getWorkItem(item.id);
      }
      const event = isWorkEvent(status) ? status : undefined;
      const running = status === "queued" || status === "running" || status === "starting";
      const rules = this.workRules();
      const action: WorkAction | "wait" = event ? rules[event] : running ? "wait" : "log";
      const protectedStatus = WORK_ITEM_CLOSED_STATUSES.has(item.status) ||
        item.status === "snoozed" || item.status === "waiting_others";
      // A sibling still executing must not clear an outstanding decision.
      const keepDecision = item.status === "waiting_owner" && item.executions?.some(other =>
        other.key !== execution.key && isWorkEvent(other.status) && rules[other.status] === "review");
      const independent = execution.standalone && !item.nextFollowUpAt && !item.executions?.some(other =>
        other.key !== execution.key && other.review !== "rework" &&
        !(execution.reworkOf && other.subtaskId === execution.reworkOf));
      const accepted = action === "auto" && independent && (execution.review === "accepted" ||
        (execution.dispatchJobId && previous?.status === "awaiting_reply_review"));
      const next = protectedStatus || keepDecision || execution.review === "rework" || action === "log" ? undefined
        : accepted ? "done"
        : action === "wait" ? "waiting_agent" : action === "review" ? "waiting_owner" : "active";
      const label = execution.review === "rework" ? "已派发返工"
        : execution.review === "failed" ? "分身验收失败"
        : execution.review === "accepted" ? "助理已验收分身结果" : EXECUTION_LABELS[status];
      const outcome = next === "done" ? "已完成"
        : next === "waiting_owner" && status === "completed" ? "等待验收"
        : !next || action === "wait" || action === "auto" ? "" : WORK_ACTIONS[action];
      const nextAction = next === "waiting_owner" && event ? start?.question || OWNER_NEXT_ACTION[event]
        : next === "active" && action === "auto" ? "助理核对任务目标与交付结果。"
        : next === "active" && status === "failed" ? "助理核对失败原因及未完成内容。"
        : "";
      return this.appendWorkItemLog({
        workItemId: item.id, actor: "agent", eventType: "status_change",
        summary: [label, outcome].filter(Boolean).join(" · "),
        sourceRef: { ...execution, action, applied: Boolean(next) },
        ...(independent && next ? { nextAction } : {}),
        ...(next ? { status: next, waitingOnPrincipalId: null, waitingOnLabel: "",
          waitingOnType: next === "waiting_owner" ? "owner" : next === "waiting_agent" ? "agent" : "none" } : {}),
      }).item;
    });
  }

  saveDispatchJob(job: DispatchJobRecord): DispatchJobRecord {
    if (!this.trackDispatchWork) return this.writeDispatchJob(job);
    return this.transaction(() => {
      this.writeDispatchJob(job);
      const reason = job.errorDiagnostics?.threadStatus;
      const status = job.status === "waiting_owner" && (reason === "blocked" || reason === "awaiting_plan")
        ? reason : job.status;
      this.syncExecution({
        key: "job:" + job.id, dispatchJobId: job.id, projectPath: job.projectPath, status,
        ...(job.threadId ? { threadId: job.threadId } : {}),
        ...(job.requestCardId ? { requestCardId: job.requestCardId } : {}),
        ...(job.worktreePath ? { worktreePath: job.worktreePath } : {}),
        ...(job.todoId ? { todoId: job.todoId } : {}),
      }, { title: job.promptBrief.trim() || path.basename(job.projectPath) });
      return job;
    });
  }

  private writeDispatchJob(job: DispatchJobRecord): DispatchJobRecord {
    this.db
      .prepare(
        `INSERT INTO dispatch_jobs(
          id, batch_id, request_card_id, todo_id, principal_id, approved_by_principal_id, owner_identity_json,
          origin_channel_id, origin_address_json, status_card_message_id, project_path,
          thread_id, target_turn_id, worktree_path, mode, auto_deliver_reply, prompt_brief,
          status, progress_text, result_summary, error_diagnostics_json, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status_card_message_id = excluded.status_card_message_id,
          thread_id = excluded.thread_id,
          target_turn_id = excluded.target_turn_id,
          worktree_path = excluded.worktree_path,
          status = excluded.status,
          progress_text = excluded.progress_text,
          result_summary = excluded.result_summary,
          error_diagnostics_json = excluded.error_diagnostics_json,
          updated_at = excluded.updated_at,
          completed_at = excluded.completed_at`,
      )
      .run(
        job.id,
        job.batchId ?? null,
        job.requestCardId ?? null,
        job.todoId ?? null,
        job.principalId,
        job.approvedByPrincipalId,
        job.ownerIdentity ? JSON.stringify(job.ownerIdentity) : null,
        job.originChannelId,
        JSON.stringify(job.originAddress),
        job.statusCardMessageId ?? null,
        path.resolve(job.projectPath),
        job.threadId ?? null,
        job.targetTurnId ?? null,
        job.worktreePath ?? null,
        job.mode,
        Number(job.autoDeliverReply),
        job.promptBrief,
        job.status,
        job.progressText ?? null,
        job.resultSummary ?? null,
        job.errorDiagnostics ? JSON.stringify(job.errorDiagnostics) : null,
        job.createdAt,
        job.updatedAt,
        job.completedAt ?? null,
      );
    return job;
  }

  getDispatchJob(id: string): DispatchJobRecord | undefined {
    const row = this.db.prepare("SELECT * FROM dispatch_jobs WHERE id = ?").get(id) as DispatchJobRow | undefined;
    return row ? this.mapDispatchRow(row) : undefined;
  }

  listDispatchJobsByThread(threadId: string, activeOnly = false): DispatchJobRecord[] {
    const sql = activeOnly
      ? "SELECT * FROM dispatch_jobs WHERE thread_id = ? AND status IN ('queued','starting','running','waiting_owner','awaiting_reply_review') ORDER BY created_at ASC"
      : "SELECT * FROM dispatch_jobs WHERE thread_id = ? ORDER BY created_at DESC";
    const rows = this.db.prepare(sql).all(threadId) as unknown as DispatchJobRow[];
    return rows.map((row) => this.mapDispatchRow(row));
  }

  listDispatchJobsByStatus(statuses: readonly DispatchJobStatus[]): DispatchJobRecord[] {
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => "?").join(",");
    const rows = this.db
      .prepare(`SELECT * FROM dispatch_jobs WHERE status IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...statuses) as unknown as DispatchJobRow[];
    return rows.map((row) => this.mapDispatchRow(row));
  }

  private mapDispatchRow(row: DispatchJobRow): DispatchJobRecord {
    return {
      id: row.id,
      ...(row.batch_id ? { batchId: row.batch_id } : {}),
      ...(row.request_card_id ? { requestCardId: row.request_card_id } : {}),
      ...(row.todo_id ? { todoId: row.todo_id } : {}),
      principalId: row.principal_id,
      approvedByPrincipalId: row.approved_by_principal_id,
      ...(row.owner_identity_json
        ? { ownerIdentity: JSON.parse(row.owner_identity_json) as NonNullable<DispatchJobRecord["ownerIdentity"]> }
        : {}),
      originChannelId: row.origin_channel_id,
      originAddress: JSON.parse(row.origin_address_json) as ChannelAddress,
      ...(row.status_card_message_id ? { statusCardMessageId: row.status_card_message_id } : {}),
      projectPath: row.project_path,
      ...(row.thread_id ? { threadId: row.thread_id } : {}),
      ...(row.target_turn_id ? { targetTurnId: row.target_turn_id } : {}),
      ...(row.worktree_path ? { worktreePath: row.worktree_path } : {}),
      mode: row.mode,
      autoDeliverReply: row.auto_deliver_reply === 1,
      promptBrief: row.prompt_brief,
      status: row.status,
      ...(row.progress_text !== null ? { progressText: row.progress_text } : {}),
      ...(row.result_summary !== null ? { resultSummary: row.result_summary } : {}),
      ...(row.error_diagnostics_json ? { errorDiagnostics: parseJsonRecord(row.error_diagnostics_json) } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.completed_at ? { completedAt: row.completed_at } : {}),
    };
  }

  // ---------- Persistent Coalescing Outbox ----------

  enqueueOutbox(input: {
    channelId: string;
    opType: OutboxOpType;
    payload: Record<string, unknown>;
    coalesceKey?: string;
    intentKey?: string;
    nextAttemptAt?: string;
  }): OutboxRecord {
    const now = nowIso();
    const nextAttemptAt = input.nextAttemptAt ?? now;
    return this.transaction(() => {
      if(input.intentKey){
        const previous=this.db.prepare("SELECT * FROM im_outbox WHERE channel_id=? AND intent_key=?").get(input.channelId,input.intentKey) as OutboxRow|undefined;
        if(previous){
          if(previous.op_type!==input.opType || previous.payload_json!==JSON.stringify(input.payload))
            throw new Error("相同发送意图对应了不同目标或正文，待核对，不重复发送");
          return this.mapOutboxRow(previous);
        }
      }
      if (input.coalesceKey && !input.intentKey) {
        const existing = this.db
          .prepare(
            "SELECT * FROM im_outbox WHERE channel_id = ? AND coalesce_key = ? AND status = 'pending' LIMIT 1",
          )
          .get(input.channelId, input.coalesceKey) as OutboxRow | undefined;
        if (existing) {
          this.db
            .prepare("UPDATE im_outbox SET payload_json = ?, next_attempt_at = ?, updated_at = ? WHERE id = ?")
            .run(JSON.stringify(input.payload), nextAttemptAt, now, existing.id);
          return this.mapOutboxRow(
            this.db.prepare("SELECT * FROM im_outbox WHERE id = ?").get(existing.id) as unknown as OutboxRow,
          );
        }
      }
      const id = `out_${randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO im_outbox(
            id, channel_id, coalesce_key, intent_key, op_type, payload_json, status,
            attempts, next_attempt_at, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?)`,
        )
        .run(
          id,
          input.channelId,
          input.coalesceKey ?? null,
          input.intentKey ?? null,
          input.opType,
          JSON.stringify(input.payload),
          nextAttemptAt,
          now,
          now,
        );
      return this.mapOutboxRow(this.db.prepare("SELECT * FROM im_outbox WHERE id = ?").get(id) as unknown as OutboxRow);
    });
  }

  listDueOutbox(limit = 20, asOf = nowIso()): OutboxRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM im_outbox WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at ASC LIMIT ?",
      )
      .all(asOf, limit) as unknown as OutboxRow[];
    return rows.map((row) => this.mapOutboxRow(row));
  }

  updateOutboxStatus(
    id: string,
    status: OutboxStatus,
    options?: { attempts?: number; nextAttemptAt?: string; lastError?: string | null; messageId?:string;receipt?:Record<string,unknown> },
  ): void {
    const now = nowIso();
    this.db
      .prepare(
        `UPDATE im_outbox
         SET status = ?,
             attempts = COALESCE(?, attempts),
             next_attempt_at = COALESCE(?, next_attempt_at),
             last_error = ?,
             message_id=COALESCE(?,message_id),
             receipt_json=COALESCE(?,receipt_json),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(status, options?.attempts ?? null, options?.nextAttemptAt ?? null, options?.lastError ?? null,options?.messageId??null,options?.receipt?JSON.stringify(options.receipt):null, now, id);
  }

  claimOutbox(id:string,now=nowIso()):OutboxRecord|undefined {
    const change=this.db.prepare("UPDATE im_outbox SET status='sending',attempts=attempts+1,first_attempt_at=COALESCE(first_attempt_at,?),updated_at=? WHERE id=? AND status='pending' AND next_attempt_at<=?").run(now,now,id,now);
    return change.changes ? this.getOutboxRecord(id) : undefined;
  }

  enqueueOutboxBatch(inputs:Array<Parameters<OperatorStore["enqueueOutbox"]>[0]>):OutboxRecord[]{
    return this.transaction(()=>inputs.map(input=>this.enqueueOutbox(input)));
  }
  findOutboxByIntent(channelId:string,intentKey:string):OutboxRecord|undefined{
    const row=this.db.prepare("SELECT * FROM im_outbox WHERE channel_id=? AND intent_key=?").get(channelId,intentKey) as OutboxRow|undefined;
    return row?this.mapOutboxRow(row):undefined;
  }
  /** Exact business address and source, never compare message text or merely
   * another delivery in the same group. Host rechecks authority and version. */
  wakeBusinessOutbox(channelId:string,chatId:string,messageId:string):OutboxRecord[] {
    const rows=this.db.prepare(`SELECT * FROM im_outbox WHERE channel_id=? AND op_type='send_message'
      AND status IN ('sent','pending','sending','unknown')
      AND json_extract(payload_json,'$.sourceKey')=?
      AND json_extract(payload_json,'$.address.chatId')=?
      AND json_extract(payload_json,'$.address.replyToMessageId')=?
      ORDER BY updated_at DESC`).all(channelId,messageId,chatId,messageId) as unknown as OutboxRow[];
    return rows.map(row=>this.mapOutboxRow(row));
  }
  outboundByReceipt(channelId:string,messageId:string):OutboundMessageRecord|undefined {
    const row=this.db.prepare(`SELECT * FROM im_outbound_messages WHERE channel_id=? AND platform_message_id=?`).get(channelId,messageId) as OutboundMessageRow|undefined;
    return row?this.mapOutboundMessageRow(row):undefined;
  }
  getOutboxRecord(id: string): OutboxRecord | undefined {
    const row = this.db.prepare("SELECT * FROM im_outbox WHERE id = ?").get(id) as OutboxRow | undefined;
    return row ? this.mapOutboxRow(row) : undefined;
  }

  listOutboxByStatus(statuses: OutboxStatus[], limit = 50): OutboxRecord[] {
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT * FROM im_outbox WHERE status IN (${placeholders}) ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(...statuses, limit) as unknown as OutboxRow[];
    return rows.map((row) => this.mapOutboxRow(row));
  }

  recoverStaleSendingOutbox(staleBeforeIso: string): number {
    const now = nowIso();
    // Legacy sending rows lack a stable request UUID. With an expired window
    // or unsupported delivery kind a crash means unknown, never blind resend.
    return Number(this.db.prepare(`
      UPDATE im_outbox SET status='unknown',last_error='先前发送中断，须核对实际送达',
      updated_at=? WHERE status='sending' AND updated_at<=?
    `).run(now,staleBeforeIso).changes);
  }

  // ---------- External Request Cards ----------

  allocateRequestCardId(): { id: string; seq: number } {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM operator_request_cards")
      .get() as { max_seq: number } | undefined;
    const seq = Number(row?.max_seq ?? 0) + 1;
    const id = `RC-${String(seq).padStart(3, "0")}`;
    return { id, seq };
  }

  saveRequestCard(card: RequestCardRecord, seqOverride?: number): RequestCardRecord {
    const existingSeqRow = this.db
      .prepare("SELECT seq FROM operator_request_cards WHERE id = ?")
      .get(card.id) as { seq: number } | undefined;
    const seq =
      existingSeqRow?.seq ??
      seqOverride ??
      (() => {
        const parsed = /^RC-(\d+)$/i.exec(card.id);
        if (parsed?.[1]) return Number(parsed[1]);
        return this.allocateRequestCardId().seq;
      })();

    this.db
      .prepare(
        `INSERT INTO operator_request_cards(
          id, seq, batch_id, channel_id, origin_address_json, requester_principal_id, requester_name,
          project_path, mode, title, summary, raw_message, todo_id, owner_card_channel_id,
          owner_card_message_id, dispatch_job_id, status, resolution_note, resolved_by_principal_id,
          created_at, updated_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          project_path = excluded.project_path,
          mode = excluded.mode,
          title = excluded.title,
          summary = excluded.summary,
          raw_message = excluded.raw_message,
          todo_id = COALESCE(excluded.todo_id, operator_request_cards.todo_id),
          owner_card_channel_id = COALESCE(excluded.owner_card_channel_id, operator_request_cards.owner_card_channel_id),
          owner_card_message_id = COALESCE(excluded.owner_card_message_id, operator_request_cards.owner_card_message_id),
          dispatch_job_id = COALESCE(excluded.dispatch_job_id, operator_request_cards.dispatch_job_id),
          status = excluded.status,
          resolution_note = excluded.resolution_note,
          resolved_by_principal_id = excluded.resolved_by_principal_id,
          updated_at = excluded.updated_at,
          resolved_at = excluded.resolved_at`,
      )
      .run(
        card.id,
        seq,
        card.batchId,
        card.channelId,
        JSON.stringify(card.originAddress),
        card.requesterPrincipalId,
        card.requesterName,
        card.projectPath,
        card.mode,
        card.title,
        card.summary,
        card.rawMessage,
        card.todoId ?? null,
        card.ownerCardChannelId ?? null,
        card.ownerCardMessageId ?? null,
        card.dispatchJobId ?? null,
        card.status,
        card.resolutionNote ?? null,
        card.resolvedByPrincipalId ?? null,
        card.createdAt,
        card.updatedAt,
        card.resolvedAt ?? null,
      );
    return this.getRequestCard(card.id) ?? card;
  }

  getRequestCard(id: string): RequestCardRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM operator_request_cards WHERE id = ?")
      .get(id) as unknown as RequestCardRow | undefined;
    return row ? this.mapRequestCardRow(row) : undefined;
  }

  createImApproval(card: RequestCardRecord, seq: number, owner: string, scope: string, kind: "project" | "other") {
    return this.transaction(() => {
      const saved = this.saveRequestCard(card, seq);
      this.db.prepare("INSERT INTO im_single_approvals(card_id,channel_id,owner_id,scope,kind) VALUES(?,?,?,?,?)")
        .run(card.id, card.channelId, owner, scope, kind);
      this.setRequestDeadline(card.id, new Date(Date.parse(card.createdAt) + 86_400_000).toISOString());
      return saved;
    });
  }

  markImApprovalSent(id: string, messageId: string) {
    this.db.prepare("UPDATE im_single_approvals SET message_id = ? WHERE card_id = ?").run(messageId, id);
  }

  imApproval(id: string) {
    return this.db.prepare("SELECT * FROM im_single_approvals WHERE card_id = ?").get(id) as
      { owner_id: string; scope: string; kind: "project" | "other"; message_id: string | null; consumed_at: string | null } | undefined;
  }

  imApprovalForReply(channel: string, parent: string) {
    return this.db.prepare("SELECT card_id FROM im_single_approvals WHERE channel_id = ? AND message_id = ?")
      .get(channel, parent)?.card_id as string | undefined;
  }

  consumeImApproval(id: string) {
    return this.db.prepare(`UPDATE im_single_approvals SET consumed_at = ? WHERE card_id = ?
      AND consumed_at IS NULL AND message_id IS NOT NULL`).run(new Date().toISOString(), id).changes === 1;
  }

  desktopRequestCards(limit: number) {
    const rows = this.db.prepare(`SELECT c.* FROM operator_request_cards c
      WHERE NOT EXISTS (SELECT 1 FROM im_single_approvals a WHERE a.card_id = c.id)
      ORDER BY c.created_at DESC LIMIT ?`).all(limit) as unknown as RequestCardRow[];
    return rows.map(row => this.mapRequestCardRow(row));
  }

  setRequestDeadline(id: string, deadline: string) {
    this.db.prepare("INSERT INTO operator_meta VALUES (?, ?, ?)")
      .run("request-deadline:" + id, JSON.stringify(deadline), new Date().toISOString());
  }

  dueRequestCards(now: string, id?: string) {
    const rows = this.db.prepare(`
      SELECT c.* FROM operator_request_cards c JOIN operator_meta m ON m.key = 'request-deadline:' || c.id
      WHERE c.status = 'pending_owner' AND json_extract(m.value_json, '$') <= ?
        AND (? IS NULL OR c.id = ?) ORDER BY c.created_at LIMIT 100
    `).all(now, id ?? null, id ?? null) as unknown as RequestCardRow[];
    return rows.map(row => this.mapRequestCardRow(row));
  }

  listRequestCards(limit = 50, status?: RequestCardStatus): RequestCardRecord[] {
    const rows = (
      status
        ? this.db
            .prepare("SELECT * FROM operator_request_cards WHERE status = ? ORDER BY created_at DESC LIMIT ?")
            .all(status, limit)
        : this.db
            .prepare("SELECT * FROM operator_request_cards ORDER BY created_at DESC LIMIT ?")
            .all(limit)
    ) as unknown as RequestCardRow[];
    return rows.map((row) => this.mapRequestCardRow(row));
  }

  private mapRequestCardRow(row: RequestCardRow): RequestCardRecord {
    return {
      id: row.id,
      batchId: row.batch_id,
      channelId: row.channel_id,
      originAddress: JSON.parse(row.origin_address_json),
      requesterPrincipalId: row.requester_principal_id,
      requesterName: row.requester_name,
      projectPath: row.project_path,
      mode: row.mode,
      title: row.title,
      summary: row.summary,
      rawMessage: row.raw_message,
      ...(row.todo_id ? { todoId: row.todo_id } : {}),
      ...(row.owner_card_channel_id ? { ownerCardChannelId: row.owner_card_channel_id } : {}),
      ...(row.owner_card_message_id ? { ownerCardMessageId: row.owner_card_message_id } : {}),
      ...(row.dispatch_job_id ? { dispatchJobId: row.dispatch_job_id } : {}),
      status: row.status,
      ...(row.resolution_note ? { resolutionNote: row.resolution_note } : {}),
      ...(row.resolved_by_principal_id ? { resolvedByPrincipalId: row.resolved_by_principal_id } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.resolved_at ? { resolvedAt: row.resolved_at } : {}),
    };
  }

  // ---------- Assistant memory and visibility ----------

  saveMemory(
    input: OperatorSaveMemoryInput,
  ): { record: OperatorMemoryRecord } {
    if (!isMemoryType(input.type)) throw new Error("无效的记忆类型。");
    if (!MEMORY_VISIBILITY_SCOPES.includes(input.visibilityScope)) throw new Error("无效的记忆可见范围。");
    const title = input.title.trim();
    const content = input.content.trim();
    if (!title || !content) {
      throw new Error("记忆标题与正文均不能为空。");
    }
    const projectPath = input.projectPath?.trim() || null;
    if (input.visibilityScope === "project_shared" && !projectPath) {
      throw new Error("可见性为 project_shared 的记忆必须关联具体的项目路径。");
    }
    const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)));
    const pinned = input.pinned === true;
    const now = nowIso();
    const id = input.id?.trim() || `mem_${randomUUID()}`;

    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT created_at, last_accessed_at, subject_principal_id FROM operator_memories WHERE id = ?")
        .get(id) as Pick<MemoryRow, "created_at" | "last_accessed_at" | "subject_principal_id"> | undefined;

      this.db
        .prepare(
          `INSERT INTO operator_memories(
            id, layer, visibility_scope, project_path, subject_principal_id,
            title, content, pinned, importance, source_batch_id,
            created_at, updated_at, last_accessed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            layer = excluded.layer,
            visibility_scope = excluded.visibility_scope,
            project_path = excluded.project_path,
            subject_principal_id = excluded.subject_principal_id,
            title = excluded.title,
            content = excluded.content,
            pinned = excluded.pinned,
            importance = excluded.importance,
            updated_at = excluded.updated_at`,
        )
        .run(
          id,
          input.type,
          input.visibilityScope,
          projectPath,
          input.subjectPrincipalId === undefined ? existing?.subject_principal_id ?? null : input.subjectPrincipalId?.trim() || null,
          title,
          content,
          Number(pinned),
          importance,
          input.sourceBatchId ?? null,
          existing?.created_at ?? now,
          now,
          existing?.last_accessed_at ?? null,
        );

      const saved = this.getMemory(id);
      if (!saved) throw new Error(`记忆保存失败：${id}`);
      return { record: saved };
    });
  }

  getMemory(id: string): OperatorMemoryRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM operator_memories WHERE id = ?")
      .get(id) as unknown as MemoryRow | undefined;
    return row ? this.mapMemoryRow(row) : undefined;
  }

  deleteMemory(id: string): boolean {
    return this.transaction(() => {
      const info = this.db.prepare("DELETE FROM operator_memories WHERE id = ?").run(id);
      return info.changes > 0;
    });
  }

  listMemories(options?: {
    type?: MemoryType;
    visibilityScope?: MemoryVisibilityScope;
    projectPath?: string;
    limit?: number;
  }): OperatorMemoryRecord[] {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (options?.type) {
      where.push("layer = ?");
      params.push(options.type);
    }
    if (options?.visibilityScope) {
      where.push("visibility_scope = ?");
      params.push(options.visibilityScope);
    }
    if (options?.projectPath?.trim()) {
      where.push("project_path = ?");
      params.push(options.projectPath.trim());
    }
    const limit = options?.limit === undefined ? -1 : Math.max(1, options.limit);
    const sql = `SELECT * FROM operator_memories ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY pinned DESC, importance DESC, updated_at DESC LIMIT ?`;
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as unknown as MemoryRow[];
    return rows.map((row) => this.mapMemoryRow(row));
  }

  mergeMemories(
    input: OperatorMergeMemoriesInput,
  ): { record: OperatorMemoryRecord; removedIds: string[] } {
    const uniqueIds = [...new Set(input.sourceIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length < 2) {
      throw new Error("合并记忆至少需要选择 2 条不同的记忆条目。");
    }
    const existingRows = uniqueIds.map((id) => this.getMemory(id));
    const missing = uniqueIds.filter((_, idx) => !existingRows[idx]);
    if (missing.length > 0) {
      throw new Error(`找不到要合并的记忆条目：${missing.join(", ")}`);
    }
    const targetId = input.targetId?.trim() && uniqueIds.includes(input.targetId.trim())
      ? input.targetId.trim()
      : uniqueIds[0]!;
    const removeIds = uniqueIds.filter((id) => id !== targetId);

    return this.transaction(() => {
      for (const removeId of removeIds) {
        this.db.prepare("DELETE FROM operator_memories WHERE id = ?").run(removeId);
      }
      const saved = this.saveMemory(
        {
          id: targetId,
          type: input.type,
          visibilityScope: input.visibilityScope,
          ...(input.projectPath !== undefined ? { projectPath: input.projectPath } : {}),
          subjectPrincipalId: input.subjectPrincipalId ?? null,
          title: input.title,
          content: input.content,
          ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
          ...(input.importance !== undefined ? { importance: input.importance } : {}),
        },
      );
      return {
        record: saved.record,
        removedIds: removeIds,
      };
    });
  }

  saveMemoryProposal(record: OperatorMemoryProposalRecord): OperatorMemoryProposalRecord {
    this.db
      .prepare(
        `INSERT INTO operator_memory_proposals(
          id, source_job_id, source_thread_id, source_batch_id, project_path, subject_principal_id,
          layer, visibility_scope, title, content, importance, pinned,
          proposal_kind, sensitivity_reason, reason, status, memory_id,
          resolved_by_principal_id, resolution_note, created_at, updated_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          layer = excluded.layer,
          visibility_scope = excluded.visibility_scope,
          title = excluded.title,
          content = excluded.content,
          importance = excluded.importance,
          pinned = excluded.pinned,
          proposal_kind = excluded.proposal_kind,
          sensitivity_reason = excluded.sensitivity_reason,
          reason = excluded.reason,
          status = excluded.status,
          memory_id = excluded.memory_id,
          resolved_by_principal_id = excluded.resolved_by_principal_id,
          resolution_note = excluded.resolution_note,
          updated_at = excluded.updated_at,
          resolved_at = excluded.resolved_at`,
      )
      .run(
        record.id,
        record.sourceJobId ?? null,
        record.sourceThreadId ?? null,
        record.sourceBatchId ?? null,
        record.projectPath ?? null,
        record.subjectPrincipalId ?? null,
        record.type,
        record.visibilityScope,
        record.title,
        record.content,
        record.importance,
        Number(record.pinned),
        record.proposalKind,
        record.sensitivityReason ?? null,
        record.reason,
        record.status,
        record.memoryId ?? null,
        record.resolvedByPrincipalId ?? null,
        record.resolutionNote ?? null,
        record.createdAt,
        record.updatedAt,
        record.resolvedAt ?? null,
      );
    return this.getMemoryProposal(record.id)!;
  }

  getMemoryProposal(id: string): OperatorMemoryProposalRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM operator_memory_proposals WHERE id = ?")
      .get(id) as unknown as MemoryProposalRow | undefined;
    return row ? this.mapMemoryProposalRow(row) : undefined;
  }

  listMemoryProposals(options?: {
    status?: MemoryProposalStatus;
    limit?: number;
  }): OperatorMemoryProposalRecord[] {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (options?.status) {
      where.push("status = ?");
      params.push(options.status);
    }
    const limit = Math.max(1, Math.min(200, options?.limit ?? 80));
    const sql = `SELECT * FROM operator_memory_proposals ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE WHEN status = 'pending_owner' THEN 0 ELSE 1 END, created_at DESC LIMIT ?`;
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as unknown as MemoryProposalRow[];
    return rows.map((row) => this.mapMemoryProposalRow(row));
  }

  private mapMemoryProposalRow(row: MemoryProposalRow): OperatorMemoryProposalRecord {
    return {
      id: row.id,
      ...(row.source_job_id ? { sourceJobId: row.source_job_id } : {}),
      ...(row.source_thread_id ? { sourceThreadId: row.source_thread_id } : {}),
      ...(row.source_batch_id ? { sourceBatchId: row.source_batch_id } : {}),
      ...(row.project_path ? { projectPath: row.project_path } : {}),
      ...(row.subject_principal_id ? { subjectPrincipalId: row.subject_principal_id } : {}),
      type: row.layer,
      visibilityScope: row.visibility_scope,
      title: row.title,
      content: row.content,
      importance: row.importance,
      pinned: row.pinned === 1,
      proposalKind: row.proposal_kind,
      ...(row.sensitivity_reason ? { sensitivityReason: row.sensitivity_reason } : {}),
      reason: row.reason,
      status: row.status,
      ...(row.memory_id ? { memoryId: row.memory_id } : {}),
      ...(row.resolved_by_principal_id ? { resolvedByPrincipalId: row.resolved_by_principal_id } : {}),
      ...(row.resolution_note ? { resolutionNote: row.resolution_note } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.resolved_at ? { resolvedAt: row.resolved_at } : {}),
    };
  }

  visibleMemories(
    principal: MemoryReader,
    options: MemoryFilters = {},
    ids?: readonly string[],
  ): OperatorMemoryRecord[] {
    const where: string[] = [];
    const params: Array<string | null> = [];
    if (ids) {
      if (!ids.length) return [];
      where.push("id IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(ids));
    }
    const scope = memoryReadScope(principal);
    if (!scope.all) {
      where.push(`(visibility_scope = 'external_safe' OR
        (visibility_scope = 'project_shared' AND project_path IN (SELECT value FROM json_each(?))) OR
        (visibility_scope != 'owner_only' AND layer = 'fact' AND subject_principal_id = ?
          AND id IN (SELECT memory_id FROM operator_memory_self_grants WHERE principal_id = ?)))`);
      params.push(JSON.stringify(scope.projects), scope.self, scope.self);
    }
    if (options.type) {
      where.push("layer = ?");
      params.push(options.type);
    }
    if (options.projectPath) {
      where.push("project_path = ?");
      params.push(options.projectPath);
    }
    const rows = this.db.prepare(`SELECT * FROM operator_memories
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY pinned DESC, importance DESC, updated_at DESC`).all(...params) as unknown as MemoryRow[];
    return rows.map((row) => this.mapMemoryRow(row));
  }

  private mapMemoryRow(row: MemoryRow): OperatorMemoryRecord {
    return {
      id: row.id,
      type: row.layer,
      visibilityScope: row.visibility_scope,
      ...(row.project_path ? { projectPath: row.project_path } : {}),
      ...(row.subject_principal_id ? { subjectPrincipalId: row.subject_principal_id } : {}),
      title: row.title,
      content: row.content,
      pinned: row.pinned === 1,
      importance: row.importance,
      ...(row.source_batch_id ? { sourceBatchId: row.source_batch_id } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.last_accessed_at ? { lastAccessedAt: row.last_accessed_at } : {}),
    };
  }

  // ---------- Local Organized Knowledge Docs (User-Fed External Docs) ----------

  saveKnowledgeDoc(
    doc: KnowledgeDocRecord,
    fullBodyForIndex: string,
  ): KnowledgeDocRecord {
    const body = fullBodyForIndex.trim();
    const parts = prepareKnowledge(doc.title, doc.purpose, body);
    const indexed = buildFtsIndexedText(
      [doc.title, doc.purpose, doc.summary, doc.projectPath ?? "", body.slice(0, 60_000)].join(" "),
    );
    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT id, created_at FROM operator_knowledge_docs WHERE source_platform = ? AND remote_token = ?")
        .get(doc.sourcePlatform, doc.remoteToken) as { id: string; created_at: string } | undefined;

      const effectiveId = existing?.id ?? doc.id;
      const createdAt = existing?.created_at ?? doc.createdAt;

      this.db
        .prepare(
          `INSERT INTO operator_knowledge_docs(
            id, source_platform, source_type, source_url, remote_token, remote_revision,
            title, purpose, summary, visibility_scope, write_policy, project_path, local_markdown_path,
            content_char_count, unsupported_block_count, synced_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            source_type = excluded.source_type,
            source_url = excluded.source_url,
            remote_revision = excluded.remote_revision,
            title = excluded.title,
            purpose = excluded.purpose,
            summary = excluded.summary,
            visibility_scope = excluded.visibility_scope,
            write_policy = excluded.write_policy,
            project_path = excluded.project_path,
            local_markdown_path = excluded.local_markdown_path,
            content_char_count = excluded.content_char_count,
            unsupported_block_count = excluded.unsupported_block_count,
            synced_at = excluded.synced_at,
            updated_at = excluded.updated_at`,
        )
        .run(
          effectiveId,
          doc.sourcePlatform,
          doc.sourceType,
          doc.sourceUrl,
          doc.remoteToken,
          doc.remoteRevision ?? null,
          doc.title,
          doc.purpose,
          doc.summary,
          doc.visibilityScope,
          doc.writePolicy ?? "owner_confirm",
          doc.projectPath ?? null,
          doc.localMarkdownPath,
          doc.contentCharCount,
          doc.unsupportedBlockCount,
          doc.syncedAt,
          createdAt,
          doc.updatedAt,
        );

      this.db.prepare("DELETE FROM operator_knowledge_fts WHERE doc_id = ?").run(effectiveId);
      this.knowledgeIndex.replace({ ...doc, id: effectiveId }, parts);
      this.db
        .prepare("INSERT INTO operator_knowledge_fts(doc_id, search_tokens) VALUES (?, ?)")
        .run(effectiveId, indexed);

      return this.getKnowledgeDoc(effectiveId)!;
    });
  }

  getKnowledgeDoc(id: string): KnowledgeDocRecord | undefined {
    const row = this.db
      .prepare(
        "SELECT d.*,v.local_only FROM operator_knowledge_docs d LEFT JOIN operator_knowledge_versions v ON v.doc_id=d.id WHERE id = ?",
      )
      .get(id) as unknown as KnowledgeDocRow | undefined;
    return row ? this.mapKnowledgeDocRow(row) : undefined;
  }

  findKnowledgeDocByRemote(
    sourcePlatform: KnowledgeSourcePlatform,
    remoteToken: string,
  ): KnowledgeDocRecord | undefined {
    const row = this.db
      .prepare(
        "SELECT d.*,v.local_only FROM operator_knowledge_docs d LEFT JOIN operator_knowledge_versions v ON v.doc_id=d.id WHERE source_platform = ? AND remote_token = ?",
      )
      .get(sourcePlatform, remoteToken) as unknown as KnowledgeDocRow | undefined;
    return row ? this.mapKnowledgeDocRow(row) : undefined;
  }

  listKnowledgeDocs(limit = 100): KnowledgeDocRecord[] {
    const rows = this.db
      .prepare(
        "SELECT d.*,v.local_only FROM operator_knowledge_docs d LEFT JOIN operator_knowledge_versions v ON v.doc_id=d.id ORDER BY updated_at DESC LIMIT ?",
      )
      .all(limit) as unknown as KnowledgeDocRow[];
    return rows.map((row) => this.mapKnowledgeDocRow(row));
  }

  deleteKnowledgeDoc(id: string): KnowledgeDocRecord | undefined {
    return this.transaction(() => {
      const existing = this.getKnowledgeDoc(id);
      if (!existing) return undefined;
      this.db.prepare("DELETE FROM operator_knowledge_docs WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM operator_knowledge_fts WHERE doc_id = ?").run(id);
      return existing;
    });
  }

  /**
   * Local-only FTS5 knowledge recall with strict SQL-level visibilityScope filtering.
   * NEVER triggers any remote Feishu API call.
   */
  recallKnowledgeForPrincipal(
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects">,
    query: string,
    limit = 5,
  ): KnowledgeDocRecord[] {
    return this.knowledgeIndex.page(knowledgeScope(principal, {}), { query, limit }, [], true).docs;
  }

  private mapKnowledgeDocRow(row: KnowledgeDocRow): KnowledgeDocRecord {
    const writePolicy: KnowledgeWritePolicy =
      row.write_policy === "read_only" ||
      row.write_policy === "owner_confirm" ||
      row.write_policy === "auto_draft"
        ? row.write_policy
        : "owner_confirm";
    return {
      id: row.id,
      localOnly: Boolean((row as KnowledgeDocRow & { local_only?: number }).local_only),
      sourcePlatform: row.source_platform,
      sourceType: row.source_type,
      sourceUrl: row.source_url,
      remoteToken: row.remote_token,
      ...(row.remote_revision !== null ? { remoteRevision: row.remote_revision } : {}),
      title: row.title,
      purpose: row.purpose,
      summary: row.summary,
      visibilityScope: row.visibility_scope,
      writePolicy,
      ...(row.project_path ? { projectPath: row.project_path } : {}),
      localMarkdownPath: row.local_markdown_path,
      contentCharCount: row.content_char_count,
      unsupportedBlockCount: row.unsupported_block_count,
      syncedAt: row.synced_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // ---------- Cloud Doc Write-Back Confirmation Requests (M5) ----------

  saveDocWriteRequest(req: DocWriteRequestRecord): DocWriteRequestRecord {
    this.db
      .prepare(
        `INSERT INTO operator_doc_write_requests(
          id, thread_id, job_id, batch_id, requested_by_principal_id, mode,
          doc_id, target_url, folder_token, title, markdown_content, expected_revision_id,
          visibility_scope, project_path, purpose, status, result_url, result_revision_id,
          error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          result_url = excluded.result_url,
          result_revision_id = excluded.result_revision_id,
          error_message = excluded.error_message,
          updated_at = excluded.updated_at`,
      )
      .run(
        req.id,
        req.threadId ?? null,
        req.jobId ?? null,
        req.batchId ?? null,
        req.requestedByPrincipalId,
        req.mode,
        req.docId ?? null,
        req.targetUrl ?? null,
        req.folderToken ?? null,
        req.title,
        req.markdownContent,
        req.expectedRevisionId ?? null,
        req.visibilityScope,
        req.projectPath ?? null,
        req.purpose ?? "",
        req.status,
        req.resultUrl ?? null,
        req.resultRevisionId ?? null,
        req.errorMessage ?? null,
        req.createdAt,
        req.updatedAt,
      );
    return this.getDocWriteRequest(req.id)!;
  }

  getDocWriteRequest(id: string): DocWriteRequestRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM operator_doc_write_requests WHERE id = ?")
      .get(id) as unknown as DocWriteRequestRow | undefined;
    return row ? this.mapDocWriteRequestRow(row) : undefined;
  }

  listDocWriteRequests(status?: DocWriteRequestStatus, limit = 50): DocWriteRequestRecord[] {
    const rows = status
      ? (this.db
          .prepare("SELECT * FROM operator_doc_write_requests WHERE status = ? ORDER BY created_at DESC LIMIT ?")
          .all(status, limit) as unknown as DocWriteRequestRow[])
      : (this.db
          .prepare("SELECT * FROM operator_doc_write_requests ORDER BY created_at DESC LIMIT ?")
          .all(limit) as unknown as DocWriteRequestRow[]);
    return rows.map((row) => this.mapDocWriteRequestRow(row));
  }

  private mapDocWriteRequestRow(row: DocWriteRequestRow): DocWriteRequestRecord {
    return {
      id: row.id,
      ...(row.thread_id ? { threadId: row.thread_id } : {}),
      ...(row.job_id ? { jobId: row.job_id } : {}),
      ...(row.batch_id ? { batchId: row.batch_id } : {}),
      requestedByPrincipalId: row.requested_by_principal_id,
      mode: row.mode,
      ...(row.doc_id ? { docId: row.doc_id } : {}),
      ...(row.target_url ? { targetUrl: row.target_url } : {}),
      ...(row.folder_token ? { folderToken: row.folder_token } : {}),
      title: row.title,
      markdownContent: row.markdown_content,
      ...(row.expected_revision_id !== null ? { expectedRevisionId: row.expected_revision_id } : {}),
      visibilityScope: row.visibility_scope,
      ...(row.project_path ? { projectPath: row.project_path } : {}),
      ...(row.purpose ? { purpose: row.purpose } : {}),
      status: row.status,
      ...(row.result_url ? { resultUrl: row.result_url } : {}),
      ...(row.result_revision_id !== null ? { resultRevisionId: row.result_revision_id } : {}),
      ...(row.error_message ? { errorMessage: row.error_message } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapOutboxRow(row: OutboxRow): OutboxRecord {
    return {
      id: row.id,
      channelId: row.channel_id,
      ...(row.coalesce_key ? { coalesceKey: row.coalesce_key } : {}),
      ...(row.intent_key ? { intentKey: row.intent_key } : {}),
      ...(row.message_id ? { messageId: row.message_id } : {}),
      ...(row.receipt_json?{receipt:parseJsonRecord(row.receipt_json)}:{}),
      ...(row.first_attempt_at ? { firstAttemptAt: row.first_attempt_at } : {}),
      opType: row.op_type,
      payload: parseJsonRecord(row.payload_json),
      status: row.status,
      attempts: row.attempts,
      nextAttemptAt: row.next_attempt_at,
      ...(row.last_error ? { lastError: row.last_error } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // ---------- Outbound IM Message History (for Mori update/recall/audit) ----------

  recordOutboundMessage(input: {
    channelId: string;
    platformMessageId: string;
    chatType?: "direct" | "group";
    chatId?: string;
    replyToMessageId?: string;
    msgType?: "text" | "card" | "image" | "file";
    contentPreview?: string;
  }): OutboundMessageRecord {
    const now = nowIso();
    const id = `outm_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO im_outbound_messages(
          id, channel_id, platform_message_id, chat_type, chat_id,
          reply_to_message_id, msg_type, content_preview, recalled_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
        ON CONFLICT(channel_id, platform_message_id) DO UPDATE SET
          content_preview = CASE WHEN excluded.content_preview != '' THEN excluded.content_preview ELSE im_outbound_messages.content_preview END,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.channelId,
        input.platformMessageId,
        input.chatType ?? "group",
        input.chatId ?? "",
        input.replyToMessageId ?? null,
        input.msgType ?? "text",
        (input.contentPreview ?? "").slice(0, 1200),
        now,
        now,
      );
    const row = this.db
      .prepare("SELECT * FROM im_outbound_messages WHERE channel_id = ? AND platform_message_id = ?")
      .get(input.channelId, input.platformMessageId) as unknown as OutboundMessageRow;
    return this.mapOutboundMessageRow(row);
  }

  markOutboundMessageRecalled(channelId: string, platformMessageId: string): void {
    const now = nowIso();
    this.db
      .prepare(
        `UPDATE im_outbound_messages
         SET recalled_at = ?, updated_at = ?
         WHERE channel_id = ? AND platform_message_id = ?`,
      )
      .run(now, now, channelId, platformMessageId);
  }

  /** Resolve a verified quoted platform message to the original persisted
   * business request, never by textual identifiers or title similarity. */
  inboxSourceForReply(channelId:string,chatId:string,parentId:string):string|undefined {
    const row=this.db.prepare("SELECT platform_message_id FROM im_inbound_events WHERE channel_id=? AND chat_id=? AND platform_message_id=? ORDER BY received_at DESC LIMIT 1")
      .get(channelId,chatId,parentId) as {platform_message_id:string}|undefined;
    const sent=!row?this.db.prepare("SELECT reply_to_message_id FROM im_outbound_messages WHERE channel_id=? AND chat_id=? AND platform_message_id=? AND recalled_at IS NULL LIMIT 1")
      .get(channelId,chatId,parentId) as {reply_to_message_id:string|null}|undefined:undefined;
    const ref=row?.platform_message_id??sent?.reply_to_message_id;
    if(!ref)return;
    const receipt=this.db.prepare(`SELECT i.inbox_key FROM assistant_inbox i
      JOIN im_inbound_events e ON e.id=i.source_ref WHERE e.channel_id=? AND e.chat_id=? AND e.platform_message_id=? AND i.recalled_at IS NULL LIMIT 1`)
      .get(channelId,chatId,ref) as {inbox_key:string}|undefined;
    return receipt?.inbox_key;
  }
  isChatReplyTarget(channelId: string, chatId: string, id: string) {
    return Boolean(this.db.prepare(`SELECT 1 FROM im_outbound_messages
      WHERE channel_id = ? AND chat_id = ? AND platform_message_id = ? AND recalled_at IS NULL`)
      .get(channelId, chatId, id));
  }

  listRecentOutboundMessages(options?: {
    channelId?: string;
    chatId?: string;
    sinceIso?: string;
    limit?: number;
  }): OutboundMessageRecord[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options?.channelId) {
      clauses.push("channel_id = ?");
      params.push(options.channelId);
    }
    if (options?.chatId) {
      clauses.push("chat_id = ?");
      params.push(options.chatId);
    }
    if (options?.sinceIso) {
      clauses.push("created_at >= ?");
      params.push(options.sinceIso);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(100, options?.limit ?? 30));
    params.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM im_outbound_messages ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...(params as string[])) as unknown as OutboundMessageRow[];
    return rows.map((row) => this.mapOutboundMessageRow(row));
  }

  private mapOutboundMessageRow(row: OutboundMessageRow): OutboundMessageRecord {
    return {
      id: row.id,
      channelId: row.channel_id,
      platformMessageId: row.platform_message_id,
      chatType: row.chat_type === "direct" ? "direct" : "group",
      chatId: row.chat_id,
      ...(row.reply_to_message_id ? { replyToMessageId: row.reply_to_message_id } : {}),
      msgType:
        row.msg_type === "card"
          ? "card"
          : row.msg_type === "image"
            ? "image"
            : row.msg_type === "file"
              ? "file"
              : "text",
      contentPreview: row.content_preview,
      ...(row.recalled_at ? { recalledAt: row.recalled_at } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // ---------- Assistant Work Tracker (Goals, Follow-up Items & Logs) ----------

  resolveWorkItemId(idOrCode: string): string | undefined {
    const trimmed = idOrCode.trim();
    if (!trimmed) return undefined;
    const direct = this.db
      .prepare("SELECT id FROM assistant_work_items WHERE id = ?")
      .get(trimmed) as { id: string } | undefined;
    if (direct) return direct.id;
    const codeMatch = /^W-(\d+)$/i.exec(trimmed);
    if (codeMatch) {
      const seq = Number.parseInt(codeMatch[1]!, 10);
      if (Number.isInteger(seq) && seq > 0) {
        const bySeq = this.db
          .prepare("SELECT id FROM assistant_work_items WHERE seq = ?")
          .get(seq) as { id: string } | undefined;
        if (bySeq) return bySeq.id;
      }
    }
    return undefined;
  }

  getWorkItem(idOrCode: string): AssistantWorkItemRecord | undefined {
    const resolvedId = this.resolveWorkItemId(idOrCode);
    if (!resolvedId) return undefined;
    const row = this.db
      .prepare(WORK_ITEM_SELECT_WITH_LOG_SUMMARY + " WHERE w.id = ?")
      .get(resolvedId) as unknown as WorkItemJoinedRow | undefined;
    return row ? this.mapWorkItemRow(row) : undefined;
  }

  getWorkItemDetail(idOrCode: string, logLimit = 50): AssistantWorkItemDetail | undefined {
    const item = this.getWorkItem(idOrCode);
    if (!item) return undefined;
    const clampedLimit = Math.max(1, Math.min(200, Math.round(logLimit)));
    const logRows = this.db
      .prepare(
        `SELECT * FROM assistant_work_item_logs
         WHERE work_item_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(item.id, clampedLimit) as unknown as WorkItemLogRow[];
    const childRows = this.db
      .prepare(
        WORK_ITEM_SELECT_WITH_LOG_SUMMARY +
          ` WHERE w.parent_id = ?
            ORDER BY CASE WHEN w.status IN ('done', 'cancelled') THEN 1 ELSE 0 END ASC,
                     CASE w.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
                     w.updated_at DESC`,
      )
      .all(item.id) as unknown as WorkItemJoinedRow[];
    const parent = item.parentId ? this.getWorkItem(item.parentId) : undefined;
    return {
      item,
      logs: logRows.map((row) => this.mapWorkItemLogRow(row)),
      children: childRows.map((row) => this.mapWorkItemRow(row)),
      ...(parent ? { parent } : {}),
    };
  }

  /** Historical tracker records with no current Topic and no external target.
   * Never filter the normal bounded 200-row catalogue after reading it. */
  hasUnresolvedScheduledWorkItem():boolean {
    // A future arrangement is an unresolved obligation, even when the worker is idle.
    // This is a scoped assistant DB, not a global catalogue; query existence directly.
    return Boolean(this.db.prepare(`
      SELECT 1 FROM assistant_work_items w WHERE next_follow_up_at IS NOT NULL
        AND ${workOpenSql("w")}
      LIMIT 1`).get());
  }

  listLegacyLocalFollowUps():AssistantWorkItemRecord[]{
    return (this.db.prepare(`${WORK_ITEM_SELECT_WITH_LOG_SUMMARY}
      WHERE w.topic_id IS NULL AND w.notify_channel='desktop' AND w.notify_target_json IS NULL
        AND w.visibility_scope='owner_only' ORDER BY w.updated_at DESC`).all() as unknown as WorkItemJoinedRow[]).map(row=>this.mapWorkItemRow(row));
  }

  listWorkItems(input?: OperatorListWorkItemsInput): AssistantWorkItemRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (input?.kind) {
      if (!WORK_ITEM_KINDS.includes(input.kind)) {
        throw new Error(`无效的事项类型：${input.kind}`);
      }
      clauses.push("w.kind = ?");
      params.push(input.kind);
    }
    if (input?.status) {
      if (input.status === "open") {
        clauses.push(workOpenSql("w"));
      } else if (input.status === "closed") {
        clauses.push("NOT "+workOpenSql("w"));
      } else {
        if (!WORK_ITEM_STATUSES.includes(input.status)) {
          throw new Error(`无效的事项状态：${input.status}`);
        }
        clauses.push("w.status = ?");
        params.push(input.status);
      }
    }
    if (input?.parentId) {
      const resolvedParentId = this.resolveWorkItemId(input.parentId);
      if (!resolvedParentId) return [];
      clauses.push("w.parent_id = ?");
      params.push(resolvedParentId);
    }
    if (input?.waitingOnPrincipalId) {
      clauses.push("w.waiting_on_principal_id = ?");
      params.push(input.waitingOnPrincipalId.trim());
    }
    if (input?.dueOnly) {
      clauses.push(workOpenSql("w"));
      clauses.push("w.next_follow_up_at IS NOT NULL");
      clauses.push("w.next_follow_up_at <= ?");
      params.push(nowIso());
    }

    const limit = Math.max(1, Math.min(200, Math.round(input?.limit ?? 100)));
    const query = input?.query?.trim() ?? "";

    if (query) {
      const ftsMatch = buildFtsMatchQuery(query);
      if (ftsMatch) {
        const whereSql = clauses.length > 0 ? `AND ${clauses.join(" AND ")}` : "";
        const rows = this.db
          .prepare(
            `${WORK_ITEM_SELECT_WITH_LOG_SUMMARY}
             JOIN assistant_work_items_fts f ON f.work_item_id = w.id
             WHERE f.search_tokens MATCH ? ${whereSql}
             ORDER BY bm25(assistant_work_items_fts) ASC, w.updated_at DESC
             LIMIT ?`,
          )
          .all(ftsMatch, ...params, limit) as unknown as WorkItemJoinedRow[];
        if (rows.length > 0) {
          return rows.map((row) => this.mapWorkItemRow(row));
        }
      }
      // Also support exact short-code or substring fallback for symbols/numbers FTS may skip
      const likePattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      const likeClauses = [
        ...clauses,
        "(w.title LIKE ? ESCAPE '\\' OR w.objective LIKE ? ESCAPE '\\' OR w.next_action LIKE ? ESCAPE '\\' OR w.waiting_on_label LIKE ? ESCAPE '\\' OR ('W-' || printf('%03d', w.seq)) LIKE ? ESCAPE '\\')",
      ];
      const rows = this.db
        .prepare(
          `${WORK_ITEM_SELECT_WITH_LOG_SUMMARY}
           WHERE ${likeClauses.join(" AND ")}
           ORDER BY CASE WHEN w.status IN ('done', 'cancelled') THEN 1 ELSE 0 END ASC,
                    w.updated_at DESC
           LIMIT ?`,
        )
        .all(...params, likePattern, likePattern, likePattern, likePattern, likePattern, limit) as unknown as WorkItemJoinedRow[];
      return rows.map((row) => this.mapWorkItemRow(row));
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderSql = input?.dueOnly
      ? "ORDER BY w.next_follow_up_at ASC, CASE w.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC"
      : `ORDER BY CASE WHEN w.status IN ('done', 'cancelled') THEN 1 ELSE 0 END ASC,
                  CASE WHEN w.next_follow_up_at IS NOT NULL THEN 0 ELSE 1 END ASC,
                  w.next_follow_up_at ASC,
                  CASE w.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
                  w.updated_at DESC`;
    const rows = this.db
      .prepare(`${WORK_ITEM_SELECT_WITH_LOG_SUMMARY} ${whereSql} ${orderSql} LIMIT ?`)
      .all(...params, limit) as unknown as WorkItemJoinedRow[];
    return rows.map((row) => this.mapWorkItemRow(row));
  }

  listDueWorkItems(atIso: string = nowIso(), limit = 20): AssistantWorkItemRecord[] {
    const clampedLimit = Math.max(1, Math.min(50, Math.round(limit)));
    const rows = this.db
      .prepare(
        `${WORK_ITEM_SELECT_WITH_LOG_SUMMARY}
         WHERE ${workOpenSql("w")}
           AND w.next_follow_up_at IS NOT NULL
           AND w.next_follow_up_at <= ?
         ORDER BY w.next_follow_up_at ASC,
                  CASE w.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC
         LIMIT ?`,
      )
      .all(atIso, clampedLimit) as unknown as WorkItemJoinedRow[];
    return rows.map((row) => this.mapWorkItemRow(row));
  }

  createTopicWorkItem(input: {topicId:string;title:string;objective:string;auth:TopicAuthority;sourceKey:string;actionKey:string;reply?:{requestRef:string;address:TopicReplyAddress}}): TopicWorkItem {
    return this.transaction(()=>{
      const action=this.topics.commitAction({sourceKey:input.sourceKey,actionKey:input.actionKey,scopeId:input.auth.scopeId,topicId:input.topicId,intent:"create_work",targetRef:input.topicId,payload:{title:input.title,objective:input.objective,reply:input.reply??null},auth:input.auth});
      if(action.status==="committed"){
        const id=(action.receipt as {itemId?:string}|undefined)?.itemId;
        const known=id?this.topics.getCurrentWorkItem(id,input.auth):undefined;
        if(!known)throw new Error("已提交事项已关闭或授权失效");return known;
      }
      if(action.status!=="prepared")throw new Error("事项创建意图未确认");
      const item=this.saveWorkItem({title:input.title,objective:input.objective,visibilityScope:input.auth.isOwner?"owner_only":"external_safe"});
      const scoped=this.topics.bindWorkItem({topicId:input.topicId,itemId:item.id,auth:input.auth,createdInCurrentTransaction:true});
      if(input.reply)this.topics.subscribeReply({topicId:input.topicId,itemId:item.id,requestRef:input.reply.requestRef,address:input.reply.address,auth:input.auth});
      this.topics.settleAction(action.id,"committed",{itemId:item.id});
      return scoped;
    });
  }

  saveWorkItem(input: OperatorSaveWorkItemInput): AssistantWorkItemRecord {
    const now = nowIso();
    const isUpdate = Boolean(input.id && input.id.trim());

    return this.transaction(() => {
      let existing: AssistantWorkItemRecord | undefined;
      if (isUpdate) {
        existing = this.getWorkItem(input.id!);
        if (!existing) {
          throw new Error(`未找到跟进事项：${input.id}`);
        }
        if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
          throw new Error(
            `跟进事项 ${existing.code} 已被修改（当前 revision=${existing.revision}，传入=${input.expectedRevision}），请重新读取最新内容后再更新。`,
          );
        }
      }

      const kind: WorkItemKind = input.kind ?? existing?.kind ?? "item";
      if (!WORK_ITEM_KINDS.includes(kind)) {
        throw new Error(`无效的事项类型：${kind}`);
      }

      let parentId: string | null = existing?.parentId ?? null;
      if (input.parentId !== undefined) {
        if (input.parentId === null || !input.parentId.trim()) {
          parentId = null;
        } else {
          const resolvedParent = this.getWorkItem(input.parentId);
          if (!resolvedParent) {
            throw new Error(`未找到所属大目标：${input.parentId}`);
          }
          if (resolvedParent.kind !== "goal") {
            throw new Error(`「${resolvedParent.code} ${resolvedParent.title}」不是大目标（goal），不能作为父级目标。`);
          }
          if (existing && resolvedParent.id === existing.id) {
            throw new Error("事项不能将自身设为所属大目标。");
          }
          parentId = resolvedParent.id;
        }
      }
      if (kind === "goal" && parentId !== null) {
        throw new Error("大目标（goal）不支持嵌套父级大目标，请保持两级结构（大目标 → 具体事项）。");
      }
      if (existing && existing.kind === "goal" && kind === "item") {
        const childCount = (
          this.db
            .prepare("SELECT COUNT(*) AS count FROM assistant_work_items WHERE parent_id = ?")
            .get(existing.id) as { count: number }
        ).count;
        if (childCount > 0) {
          throw new Error(`大目标 ${existing.code} 下仍有 ${childCount} 个子事项，请先解除关联后再变更类型。`);
        }
      }

      const title = (input.title !== undefined ? input.title : existing?.title ?? "").trim();
      if (!title) {
        throw new Error("事项标题不能为空。");
      }
      if (title.length > 200) {
        throw new Error("事项标题不能超过 200 个字符。");
      }

      const objective = (input.objective !== undefined ? input.objective : existing?.objective ?? "").trim().slice(0, 2000);
      const status: WorkItemStatus = input.status ?? existing?.status ?? "active";
      if (!WORK_ITEM_STATUSES.includes(status)) {
        throw new Error(`无效的事项状态：${status}`);
      }

      const priority: WorkItemPriority = input.priority ?? existing?.priority ?? "normal";
      if (!WORK_ITEM_PRIORITIES.includes(priority)) {
        throw new Error(`无效的优先级：${priority}`);
      }

      const waitingOnPrincipalId =
        input.waitingOnPrincipalId === undefined
          ? (existing?.waitingOnPrincipalId ?? null)
          : input.waitingOnPrincipalId?.trim() || null;

      let waitingOnType: WorkItemWaitingOnType;
      if (input.waitingOnType !== undefined) {
        if (!WORK_ITEM_WAITING_ON_TYPES.includes(input.waitingOnType)) {
          throw new Error(`无效的等待对象类型：${input.waitingOnType}`);
        }
        waitingOnType = input.waitingOnType;
      } else if (existing && input.status === undefined && input.waitingOnPrincipalId === undefined) {
        waitingOnType = existing.waitingOnType;
      } else {
        waitingOnType = inferWaitingOnType(status, waitingOnPrincipalId, existing?.waitingOnType);
      }

      const waitingOnLabel = (
        input.waitingOnLabel !== undefined ? input.waitingOnLabel : existing?.waitingOnLabel ?? ""
      )
        .trim()
        .slice(0, 120);

      const isWaitingStatus = WORK_ITEM_WAITING_STATUSES.has(status);
      const wasWaitingStatus = existing ? WORK_ITEM_WAITING_STATUSES.has(existing.status) : false;
      const waitingTargetChanged =
        existing !== undefined &&
        (waitingOnType !== existing.waitingOnType ||
          (waitingOnPrincipalId ?? undefined) !== existing.waitingOnPrincipalId ||
          waitingOnLabel !== existing.waitingOnLabel);
      let waitingSince: string | null;
      if (!isWaitingStatus) {
        waitingSince = null;
      } else if (!wasWaitingStatus || waitingTargetChanged || !existing?.waitingSince) {
        waitingSince = now;
      } else {
        waitingSince = existing.waitingSince;
      }

      const nextAction = (input.nextAction !== undefined ? input.nextAction : existing?.nextAction ?? "").trim().slice(0, 1000);

      const isClosed = WORK_ITEM_CLOSED_STATUSES.has(status);
      const parsedNextFollowUp = parseOptionalIsoDate(input.nextFollowUpAt, "下次跟进时间");
      let nextFollowUpAt: string | null;
      if (parsedNextFollowUp !== undefined) {
        nextFollowUpAt = parsedNextFollowUp;
      } else if (isClosed) {
        nextFollowUpAt = null;
      } else {
        nextFollowUpAt = existing?.nextFollowUpAt ?? null;
      }

      const parsedDeadline = parseOptionalIsoDate(input.deadlineAt, "截止时间");
      const deadlineAt = parsedDeadline !== undefined ? parsedDeadline : (existing?.deadlineAt ?? null);

      const followUpPolicy: WorkItemFollowUpPolicy =
        input.followUpPolicy ?? existing?.followUpPolicy ?? "remind_owner";
      if (!WORK_ITEM_FOLLOW_UP_POLICIES.includes(followUpPolicy)) {
        throw new Error(`无效的主动跟进策略：${followUpPolicy}`);
      }

      const maxNudgesRaw = input.maxNudges ?? existing?.maxNudges ?? 3;
      if (!Number.isFinite(maxNudgesRaw) || maxNudgesRaw < 0 || maxNudgesRaw > 20) {
        throw new Error("最大催办次数必须为 0 到 20 之间的整数。");
      }
      const maxNudges = Math.round(maxNudgesRaw);

      const notifyChannel: WorkItemNotifyChannel =
        input.notifyChannel ?? existing?.notifyChannel ?? "desktop";
      if (!WORK_ITEM_NOTIFY_CHANNELS.includes(notifyChannel)) {
        throw new Error(`无效的提醒渠道：${notifyChannel}`);
      }
      let notifyTarget: WorkItemNotifyTarget | undefined;
      if (input.notifyTarget === null) {
        notifyTarget = undefined;
      } else if (input.notifyTarget !== undefined) {
        notifyTarget = input.notifyTarget;
      } else {
        notifyTarget = existing?.notifyTarget;
      }
      if (notifyChannel === "desktop") {
        notifyTarget = undefined;
      }
      const notifyTargetJson = notifyTarget ? JSON.stringify(notifyTarget) : null;

      const visibilityScope: MemoryVisibilityScope =
        input.visibilityScope ?? existing?.visibilityScope ?? "owner_only";
      if (
        visibilityScope !== "owner_only" &&
        visibilityScope !== "project_shared" &&
        visibilityScope !== "external_safe"
      ) {
        throw new Error(`无效的可见范围：${visibilityScope}`);
      }

      if (existing?.topicId) {
        throw new Error("话题事项必须通过当前授权话题操作更新。");
      }
      const completedAt = isClosed ? (existing?.completedAt ?? now) : null;
      let targetId: string;

      if (existing) {
        targetId = existing.id;
        this.db
          .prepare(
            `UPDATE assistant_work_items
             SET kind = ?, parent_id = ?, title = ?, objective = ?, status = ?, priority = ?,
                 waiting_on_type = ?, waiting_on_principal_id = ?, waiting_on_label = ?, waiting_since = ?,
                 next_action = ?, next_follow_up_at = ?, deadline_at = ?, follow_up_policy = ?,
                 max_nudges = ?, notify_channel = ?, notify_target_json = ?, visibility_scope = ?, revision = revision + 1,
                 updated_at = ?, completed_at = ?
             WHERE id = ?`,
          )
          .run(
            kind,
            parentId,
            title,
            objective,
            status,
            priority,
            waitingOnType,
            waitingOnPrincipalId,
            waitingOnLabel,
            waitingSince,
            nextAction,
            nextFollowUpAt,
            deadlineAt,
            followUpPolicy,
            maxNudges,
            notifyChannel,
            notifyTargetJson,
            visibilityScope,
            now,
            completedAt,
            existing.id,
          );
      } else {
        const nextSeq = (
          this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM assistant_work_items").get() as {
            next_seq: number;
          }
        ).next_seq;
        targetId = `wi_${randomUUID().slice(0, 12)}`;
        this.db
          .prepare(
            `INSERT INTO assistant_work_items (
               id, seq, kind, parent_id, title, objective, status, priority,
               waiting_on_type, waiting_on_principal_id, waiting_on_label, waiting_since,
               next_action, next_follow_up_at, deadline_at, follow_up_policy,
               nudge_count, max_nudges, last_follow_up_at, notify_channel, notify_target_json, visibility_scope,
               revision, created_at, updated_at, completed_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, 1, ?, ?, ?)`,
          )
          .run(
            targetId,
            nextSeq,
            kind,
            parentId,
            title,
            objective,
            status,
            priority,
            waitingOnType,
            waitingOnPrincipalId,
            waitingOnLabel,
            waitingSince,
            nextAction,
            nextFollowUpAt,
            deadlineAt,
            followUpPolicy,
            maxNudges,
            notifyChannel,
            notifyTargetJson,
            visibilityScope,
            now,
            now,
            completedAt,
          );
        const initialNote = input.initialNote?.trim();
        if (initialNote) {
          this.db
            .prepare(
              `INSERT INTO assistant_work_item_logs (
                 id, work_item_id, actor, event_type, summary, source_ref_json, created_at
               ) VALUES (?, ?, 'assistant', 'note', ?, NULL, ?)`,
            )
            .run(`wlog_${randomUUID().slice(0, 12)}`, targetId, initialNote.slice(0, 2000), now);
        }
      }

      this.syncWorkItemFts(targetId);
      return this.getWorkItem(targetId)!;
    });
  }

  appendWorkItemLog(input: OperatorAppendWorkItemLogInput): {
    item: AssistantWorkItemRecord;
    log: AssistantWorkItemLogRecord;
  } {
    const summary = input.summary.trim();
    if (!summary) {
      throw new Error("跟进记录内容不能为空。");
    }
    if (summary.length > 2000) {
      throw new Error("跟进记录内容不能超过 2000 个字符。");
    }
    const actor: WorkItemLogActor = input.actor ?? "assistant";
    if (!WORK_ITEM_LOG_ACTORS.includes(actor)) {
      throw new Error(`无效的记录来源角色：${actor}`);
    }
    const eventType: WorkItemLogEventType = input.eventType ?? "progress";
    if (!WORK_ITEM_LOG_EVENT_TYPES.includes(eventType)) {
      throw new Error(`无效的跟进事件类型：${eventType}`);
    }

    const now = nowIso();
    return this.transaction(() => {
      const existing = this.getWorkItem(input.workItemId);
      if (!existing) {
        throw new Error(`未找到跟进事项：${input.workItemId}`);
      }
      if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
        throw new Error(
          `跟进事项 ${existing.code} 已被修改（当前 revision=${existing.revision}，传入=${input.expectedRevision}），请重新读取最新内容后再记录。`,
        );
      }

      const logId = `wlog_${randomUUID().slice(0, 12)}`;
      const sourceRefJson =
        input.sourceRef && Object.keys(input.sourceRef).length > 0 ? JSON.stringify(input.sourceRef) : null;
      this.db
        .prepare(
          `INSERT INTO assistant_work_item_logs (
             id, work_item_id, actor, event_type, summary, source_ref_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(logId, existing.id, actor, eventType, summary, sourceRefJson, now);

      const status: WorkItemStatus = input.status ?? existing.status;
      if (existing.topicId && (status!==existing.status||input.nextFollowUpAt!==undefined||input.nextAction!==undefined||input.followUpPolicy!==undefined||input.deadlineAt!==undefined||input.waitingOnType!==undefined||input.waitingOnPrincipalId!==undefined||input.waitingOnLabel!==undefined)) {
        throw new Error("话题事项的进展或规则必须通过当前授权话题操作更新。");
      }
      if (!WORK_ITEM_STATUSES.includes(status)) {
        throw new Error(`无效的事项状态：${status}`);
      }
      const waitingOnPrincipalId =
        input.waitingOnPrincipalId === undefined
          ? (existing.waitingOnPrincipalId ?? null)
          : input.waitingOnPrincipalId?.trim() || null;
      let waitingOnType: WorkItemWaitingOnType;
      if (input.waitingOnType !== undefined) {
        if (!WORK_ITEM_WAITING_ON_TYPES.includes(input.waitingOnType)) {
          throw new Error(`无效的等待对象类型：${input.waitingOnType}`);
        }
        waitingOnType = input.waitingOnType;
      } else if (input.status === undefined && input.waitingOnPrincipalId === undefined) {
        waitingOnType = existing.waitingOnType;
      } else {
        waitingOnType = inferWaitingOnType(status, waitingOnPrincipalId, existing.waitingOnType);
      }
      const waitingOnLabel = (
        input.waitingOnLabel !== undefined ? input.waitingOnLabel : existing.waitingOnLabel
      )
        .trim()
        .slice(0, 120);

      const isWaitingStatus = WORK_ITEM_WAITING_STATUSES.has(status);
      const wasWaitingStatus = WORK_ITEM_WAITING_STATUSES.has(existing.status);
      const waitingTargetChanged =
        waitingOnType !== existing.waitingOnType ||
        (waitingOnPrincipalId ?? undefined) !== existing.waitingOnPrincipalId ||
        waitingOnLabel !== existing.waitingOnLabel;
      let waitingSince: string | null;
      if (!isWaitingStatus) {
        waitingSince = null;
      } else if (!wasWaitingStatus || waitingTargetChanged || !existing.waitingSince) {
        waitingSince = now;
      } else {
        waitingSince = existing.waitingSince;
      }

      const nextAction = (input.nextAction !== undefined ? input.nextAction : existing.nextAction)
        .trim()
        .slice(0, 1000);
      const isClosed = WORK_ITEM_CLOSED_STATUSES.has(status);
      const parsedNextFollowUp = parseOptionalIsoDate(input.nextFollowUpAt, "下次跟进时间");
      const nextFollowUpAt =
        parsedNextFollowUp !== undefined
          ? parsedNextFollowUp
          : isClosed
            ? null
            : (existing.nextFollowUpAt ?? null);
      const parsedDeadline = parseOptionalIsoDate(input.deadlineAt, "截止时间");
      const deadlineAt = parsedDeadline !== undefined ? parsedDeadline : (existing.deadlineAt ?? null);
      const followUpPolicy = input.followUpPolicy ?? existing.followUpPolicy;
      if (!WORK_ITEM_FOLLOW_UP_POLICIES.includes(followUpPolicy)) {
        throw new Error(`无效的主动跟进策略：${followUpPolicy}`);
      }

      let nudgeCount = existing.nudgeCount;
      if (input.resetNudgeCount) {
        nudgeCount = 0;
      } else if (input.incrementNudgeCount || eventType === "nudge_sent") {
        nudgeCount = existing.nudgeCount + 1;
      }
      const lastFollowUpAt =
        eventType === "check_result" || eventType === "nudge_sent" || eventType === "reply_received"
          ? now
          : (existing.lastFollowUpAt ?? null);
      const completedAt = isClosed ? (existing.completedAt ?? now) : null;

      this.db
        .prepare(
          `UPDATE assistant_work_items
           SET status = ?, waiting_on_type = ?, waiting_on_principal_id = ?, waiting_on_label = ?,
               waiting_since = ?, next_action = ?, next_follow_up_at = ?, deadline_at = ?,
               follow_up_policy = ?, nudge_count = ?, last_follow_up_at = ?,
               revision = revision + 1, updated_at = ?, completed_at = ?
           WHERE id = ?`,
        )
        .run(
          status,
          waitingOnType,
          waitingOnPrincipalId,
          waitingOnLabel,
          waitingSince,
          nextAction,
          nextFollowUpAt,
          deadlineAt,
          followUpPolicy,
          nudgeCount,
          lastFollowUpAt,
          now,
          completedAt,
          existing.id,
        );

      this.syncWorkItemFts(existing.id);
      const logRow = this.db
        .prepare("SELECT * FROM assistant_work_item_logs WHERE id = ?")
        .get(logId) as unknown as WorkItemLogRow;
      return {
        item: this.getWorkItem(existing.id)!,
        log: this.mapWorkItemLogRow(logRow),
      };
    });
  }

  touchWorkItemFollowUpAt(idOrCode: string, timestampIso: string = nowIso()): AssistantWorkItemRecord | undefined {
    const resolvedId = this.resolveWorkItemId(idOrCode);
    if (!resolvedId) return undefined;
    this.db
      .prepare("UPDATE assistant_work_items SET last_follow_up_at = ? WHERE id = ?")
      .run(timestampIso, resolvedId);
    return this.getWorkItem(resolvedId);
  }

  deleteWorkItem(input: OperatorDeleteWorkItemInput): boolean {
    const existing = this.getWorkItem(input.id);
    if (!existing) return false;
    if (existing.topicId)throw new Error("话题事项必须保留历史；请取消或归档而不是删除。");
    if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
      throw new Error(
        `跟进事项 ${existing.code} 已被修改（当前 revision=${existing.revision}，传入=${input.expectedRevision}），请重新读取后再删除。`,
      );
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM assistant_work_items_fts WHERE work_item_id = ?").run(existing.id);
      const res = this.db.prepare("DELETE FROM assistant_work_items WHERE id = ?").run(existing.id);
      this.db.exec("COMMIT");
      return res.changes > 0;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private syncWorkItemFts(workItemId: string): void {
    const row = this.db
      .prepare("SELECT seq, title, objective, waiting_on_label, next_action FROM assistant_work_items WHERE id = ?")
      .get(workItemId) as
      | { seq: number; title: string; objective: string; waiting_on_label: string; next_action: string }
      | undefined;
    this.db.prepare("DELETE FROM assistant_work_items_fts WHERE work_item_id = ?").run(workItemId);
    if (!row) return;
    const logs = this.db
      .prepare(
        "SELECT summary FROM assistant_work_item_logs WHERE work_item_id = ? ORDER BY created_at DESC LIMIT 5",
      )
      .all(workItemId) as Array<{ summary: string }>;
    const tokens = buildFtsIndexedText(
      [
        formatWorkItemCode(row.seq),
        row.title,
        row.objective,
        row.waiting_on_label,
        row.next_action,
        ...logs.map((l) => l.summary),
      ]
        .filter(Boolean)
        .join("\n"),
    );
    if (tokens) {
      this.db
        .prepare("INSERT INTO assistant_work_items_fts (work_item_id, search_tokens) VALUES (?, ?)")
        .run(workItemId, tokens);
    }
  }

  private mapWorkItemRow(row: WorkItemJoinedRow): AssistantWorkItemRecord {
    const status=row.topic_id?topicWorkStatus(row.topic_business_state,row.status):row.status;
    return {
      id: row.id,
      ...(row.topic_id ? {topicId:row.topic_id,specRevision:row.spec_revision,topicBusinessState:row.topic_business_state as import("../shared/mori-topic").TopicBusinessState}:{}),
      code: formatWorkItemCode(row.seq),
      ...(row.executions !== "[]" ? { executions: JSON.parse(row.executions) as WorkExecution[] } : {}),
      seq: row.seq,
      kind: row.kind === "goal" ? "goal" : "item",
      ...(row.parent_id ? { parentId: row.parent_id } : {}),
      title: row.title,
      objective: row.objective,
      status: WORK_ITEM_STATUSES.includes(status as WorkItemStatus)
        ? (status as WorkItemStatus)
        : "active",
      priority: WORK_ITEM_PRIORITIES.includes(row.priority as WorkItemPriority)
        ? (row.priority as WorkItemPriority)
        : "normal",
      waitingOnType: WORK_ITEM_WAITING_ON_TYPES.includes(row.waiting_on_type as WorkItemWaitingOnType)
        ? (row.waiting_on_type as WorkItemWaitingOnType)
        : "none",
      ...(row.waiting_on_principal_id ? { waitingOnPrincipalId: row.waiting_on_principal_id } : {}),
      waitingOnLabel: row.waiting_on_label,
      ...(row.waiting_since ? { waitingSince: row.waiting_since } : {}),
      nextAction: row.next_action,
      ...(row.next_follow_up_at ? { nextFollowUpAt: row.next_follow_up_at } : {}),
      ...(row.deadline_at ? { deadlineAt: row.deadline_at } : {}),
      followUpPolicy: WORK_ITEM_FOLLOW_UP_POLICIES.includes(row.follow_up_policy as WorkItemFollowUpPolicy)
        ? (row.follow_up_policy as WorkItemFollowUpPolicy)
        : "remind_owner",
      nudgeCount: row.nudge_count,
      maxNudges: row.max_nudges,
      ...(row.last_follow_up_at ? { lastFollowUpAt: row.last_follow_up_at } : {}),
      notifyChannel: WORK_ITEM_NOTIFY_CHANNELS.includes(row.notify_channel as WorkItemNotifyChannel)
        ? (row.notify_channel as WorkItemNotifyChannel)
        : "desktop",
      ...(row.notify_target_json ? { notifyTarget: parseJsonRecord(row.notify_target_json) as WorkItemNotifyTarget } : {}),
      visibilityScope: row.visibility_scope,
      revision: row.revision,
      logCount: Number(row.log_count ?? 0),
      ...(row.latest_log_summary ? { latestLogSummary: row.latest_log_summary } : {}),
      ...(row.latest_log_at ? { latestLogAt: row.latest_log_at } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.completed_at&&(!row.topic_id||topicBusinessTerminal(row.topic_business_state)) ? { completedAt: row.completed_at } : {}),
    };
  }

  private mapWorkItemLogRow(row: WorkItemLogRow): AssistantWorkItemLogRecord {
    const parsedSourceRef = row.source_ref_json ? parseJsonRecord(row.source_ref_json) : undefined;
    return {
      id: row.id,
      workItemId: row.work_item_id,
      actor: WORK_ITEM_LOG_ACTORS.includes(row.actor as WorkItemLogActor)
        ? (row.actor as WorkItemLogActor)
        : "assistant",
      eventType: WORK_ITEM_LOG_EVENT_TYPES.includes(row.event_type as WorkItemLogEventType)
        ? (row.event_type as WorkItemLogEventType)
        : "note",
      summary: row.summary,
      ...(parsedSourceRef && Object.keys(parsedSourceRef).length > 0 ? { sourceRef: parsedSourceRef } : {}),
      createdAt: row.created_at,
    };
  }
}

const WORK_ITEM_WAITING_STATUSES = new Set<WorkItemStatus>([
  "waiting_owner",
  "waiting_others",
  "waiting_agent",
]);

const OWNER_NEXT_ACTION: Record<keyof WorkRules, string> = {
  awaiting_plan: "请审核工作会话中的执行计划。",
  awaiting_reply_review: "请审核准备外发的回复草稿。",
  blocked: "请查看工作会话中的阻塞原因，确认如何继续。",
  waiting_owner: "请回复工作会话中的待确认问题。",
  completed: "请按手动验收规则核对交付结果。",
  failed: "请核对失败原因并决定是否重试。",
  cancelled: "请确认是否重新派发已取消的任务。",
};
const WORK_ITEM_CLOSED_STATUSES = new Set<WorkItemStatus>(["done", "cancelled"]);

const WORK_ITEM_SELECT_WITH_LOG_SUMMARY = `
  SELECT
    w.*,
    (SELECT json_group_array(json(e.execution_json)) FROM assistant_executions e WHERE e.item_id = w.id) AS executions,
    (SELECT COUNT(*) FROM assistant_work_item_logs l WHERE l.work_item_id = w.id) AS log_count,
    (SELECT l.summary FROM assistant_work_item_logs l WHERE l.work_item_id = w.id ORDER BY l.created_at DESC, l.rowid DESC LIMIT 1) AS latest_log_summary,
    (SELECT l.created_at FROM assistant_work_item_logs l WHERE l.work_item_id = w.id ORDER BY l.created_at DESC, l.rowid DESC LIMIT 1) AS latest_log_at
  FROM assistant_work_items w
`;

function formatWorkItemCode(seq: number): string {
  return `W-${String(seq).padStart(3, "0")}`;
}

function parseOptionalIsoDate(
  raw: string | null | undefined,
  fieldLabel: string,
): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new Error(`${fieldLabel} 格式无效，请提供有效的 ISO 时间（例如 2026-12-12T09:30:00+08:00）。`);
  }
  return new Date(ms).toISOString();
}

function inferWaitingOnType(
  status: WorkItemStatus,
  waitingOnPrincipalId: string | null,
  previous?: WorkItemWaitingOnType,
): WorkItemWaitingOnType {
  if (status === "waiting_owner") return "owner";
  if (status === "waiting_agent") return "agent";
  if (status === "waiting_others") {
    if (waitingOnPrincipalId) return "person";
    if (previous === "person" || previous === "external") return previous;
    return "person";
  }
  return "none";
}

interface WorkItemJoinedRow {
  topic_id: string|null;
  spec_revision: number;
  topic_business_state: string;
  executions: string;
  id: string;
  seq: number;
  kind: string;
  parent_id: string | null;
  title: string;
  objective: string;
  status: string;
  priority: string;
  waiting_on_type: string;
  waiting_on_principal_id: string | null;
  waiting_on_label: string;
  waiting_since: string | null;
  next_action: string;
  next_follow_up_at: string | null;
  deadline_at: string | null;
  follow_up_policy: string;
  nudge_count: number;
  max_nudges: number;
  last_follow_up_at: string | null;
  notify_channel: string;
  notify_target_json: string | null;
  visibility_scope: MemoryVisibilityScope;
  revision: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  log_count: number;
  latest_log_summary: string | null;
  latest_log_at: string | null;
}

interface WorkItemLogRow {
  id: string;
  work_item_id: string;
  actor: string;
  event_type: string;
  summary: string;
  source_ref_json: string | null;
  created_at: string;
}

export interface OutboundMessageRecord {
  id: string;
  channelId: string;
  platformMessageId: string;
  chatType: "direct" | "group";
  chatId: string;
  replyToMessageId?: string;
  msgType: "text" | "card" | "image" | "file";
  contentPreview: string;
  recalledAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface OutboundMessageRow {
  id: string;
  channel_id: string;
  platform_message_id: string;
  chat_type: string;
  chat_id: string;
  reply_to_message_id: string | null;
  msg_type: string;
  content_preview: string;
  recalled_at: string | null;
  created_at: string;
  updated_at: string;
}
