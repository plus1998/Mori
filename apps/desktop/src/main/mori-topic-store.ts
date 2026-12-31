import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  TopicScopeInput,
  TopicScope,
  TopicAuthority,
  TopicRecord,
  TopicLifecycle,
  TopicSession,
  TopicLease,
  TopicLeaseBodyBinding,
  TopicLeaseRecoveryCandidate,
  TopicLeaseRecoveryProof,
  TopicLeaseRecoveryState,
  TopicWorkItem,
  TopicBusinessState,
  TopicExecutionState,
  TopicActionInput,
  TopicAction,
  TopicActionState,
  TopicReplyAddress,
  TopicReplySubscription,
  TopicCatalogEntry,
  TopicShareGrant,
  TopicShareApproval,
  TopicDirectWorkIntent,
  TopicDirectWorkStart,
  TopicMainReviewWake,
  DesktopRevisionDelivery,
} from "../shared/mori-topic";

import {topicBusinessTerminal,topicBusinessReviewAllowed,topicBusinessCanReceiveSuccess,topicWorkStatus,topicExecutionReadyForReview,topicExecutionKnownTerminal} from "../shared/mori-topic-business-state";
import { topicDirectExecutionKey } from "../shared/mori-topic";

import type { WorkExecution } from "../shared/work-automation";

type Row = Record<string, any>;
const stamp = () => new Date().toISOString();
const key = (kind: string) => `${kind}_${randomUUID()}`;
const hash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value) ?? "undefined")
    .digest("hex");
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}
const canonicalHash = (value: unknown) => hash(canonical(value));

/** Uses the existing per-assistant OperatorStore DB; no independent workspace or native runtime. */
export class MoriTopicStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly refreshWorkSearch?: (itemId: string) => void,
  ) {
    this.initialize();
  }
  private row(sql: string, ...args: any[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }
  private rows(sql: string, ...args: any[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private run(sql: string, ...args: any[]) {
    return this.db.prepare(sql).run(...args);
  }
  private transaction<T>(fn: () => T): T {
    // Savepoints also work under OperatorStore's existing outer transactions.
    const name = `topic_${randomUUID().replaceAll("-", "")}`;
    this.db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      this.db.exec(`RELEASE ${name}`);
      return result;
    } catch (err) {
      this.db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw err;
    }
  }
  private addColumn(table: string, column: string, definition: string) {
    if (!this.rows(`PRAGMA table_info(${table})`).some((r) => r.name === column))
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
  private initialize() {
    this.transaction(() => {
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS assistant_topic_schema (singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL,updated_at TEXT NOT NULL)",
      );
      const version = this.row("SELECT version FROM assistant_topic_schema WHERE singleton=1")?.version;
      assert(version === undefined || version === 1, "话题数据库版本超出支持范围，请先升级应用");

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS assistant_conversation_scopes (
          id TEXT PRIMARY KEY, identity_key TEXT NOT NULL UNIQUE, platform TEXT NOT NULL,
          channel_id TEXT NOT NULL, chat_id TEXT NOT NULL, thread_key TEXT NOT NULL,
          tenant_key TEXT, chat_type TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_scope_principals (
          scope_id TEXT NOT NULL REFERENCES assistant_conversation_scopes(id), principal_id TEXT NOT NULL,
          authority_version TEXT NOT NULL, updated_at TEXT NOT NULL,
          PRIMARY KEY(scope_id, principal_id)
        );
        CREATE TABLE IF NOT EXISTS assistant_topics (
          id TEXT PRIMARY KEY, scope_id TEXT NOT NULL REFERENCES assistant_conversation_scopes(id),
          title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', creator_principal_id TEXT NOT NULL,
          summary_fingerprint TEXT NOT NULL, lifecycle TEXT NOT NULL DEFAULT 'open', revision INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, legacy_thread_id TEXT UNIQUE,
          needs_classification INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS assistant_topics_scope ON assistant_topics(scope_id, lifecycle, updated_at);
        CREATE TABLE IF NOT EXISTS assistant_topic_sessions (
          topic_id TEXT NOT NULL REFERENCES assistant_topics(id), thread_id TEXT NOT NULL,
          generation INTEGER NOT NULL, state TEXT NOT NULL, principal_id TEXT NOT NULL,
          authority_version TEXT NOT NULL, context_fingerprint TEXT NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(topic_id,generation)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS assistant_topic_current ON assistant_topic_sessions(topic_id) WHERE state='current';
        CREATE UNIQUE INDEX IF NOT EXISTS assistant_topic_thread_current ON assistant_topic_sessions(thread_id) WHERE state='current';
        CREATE TABLE IF NOT EXISTS assistant_topic_leases (
          topic_id TEXT PRIMARY KEY REFERENCES assistant_topics(id), thread_id TEXT NOT NULL, generation INTEGER NOT NULL,
          token TEXT NOT NULL, owner TEXT NOT NULL, expires_at INTEGER NOT NULL, principal_id TEXT NOT NULL,
          authority_version TEXT NOT NULL, context_fingerprint TEXT NOT NULL
        );
        -- A turn binding is a separate append-only receipt relation, keeping
        -- old lease rows/IDs and their original schema readable. It is not a
        -- second scheduler, transport or execution-resource claim.
        CREATE TABLE IF NOT EXISTS assistant_topic_lease_bindings (
          token TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES assistant_topics(id), generation INTEGER NOT NULL,
          body_json TEXT, state TEXT NOT NULL, reason TEXT, evidence_json TEXT,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_message_bindings (
          id TEXT PRIMARY KEY, scope_id TEXT NOT NULL REFERENCES assistant_conversation_scopes(id),
          topic_id TEXT NOT NULL REFERENCES assistant_topics(id), item_id TEXT REFERENCES assistant_work_items(id),
          source_key TEXT NOT NULL, action_key TEXT NOT NULL, intent TEXT NOT NULL, target_ref TEXT NOT NULL,
          payload_hash TEXT NOT NULL, principal_id TEXT NOT NULL, authority_version TEXT NOT NULL, context_fingerprint TEXT,
          expected_spec_revision INTEGER, status TEXT NOT NULL, receipt_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          UNIQUE(scope_id,source_key,action_key)
        );
        CREATE TABLE IF NOT EXISTS assistant_reply_subscriptions (
          id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES assistant_topics(id),
          item_id TEXT NOT NULL REFERENCES assistant_work_items(id), request_ref TEXT NOT NULL,
          scope_id TEXT NOT NULL REFERENCES assistant_conversation_scopes(id), address_json TEXT NOT NULL,
          principal_id TEXT NOT NULL, authority_version TEXT NOT NULL, context_fingerprint TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, UNIQUE(item_id,request_ref,scope_id,principal_id)
        );
        CREATE TABLE IF NOT EXISTS assistant_topic_group_reference_revocations (
          source_key TEXT PRIMARY KEY,revoked_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_topic_share_approval_revocations (
          approval_ref TEXT PRIMARY KEY,revoked_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_topic_group_grants (
          topic_id TEXT NOT NULL REFERENCES assistant_topics(id),
          source_key TEXT NOT NULL,origin_principal_id TEXT NOT NULL,origin_authority_version TEXT NOT NULL,
          target_principal_id TEXT NOT NULL,target_authority_version TEXT NOT NULL,target_context_fingerprint TEXT NOT NULL,
          created_at TEXT NOT NULL,revoked_at TEXT,PRIMARY KEY(topic_id,source_key,target_principal_id)
        );
        CREATE TABLE IF NOT EXISTS assistant_topic_share_grants (
          id TEXT PRIMARY KEY,source_scope_id TEXT NOT NULL REFERENCES assistant_conversation_scopes(id),
          target_scope_id TEXT NOT NULL REFERENCES assistant_conversation_scopes(id),
          source_topic_id TEXT NOT NULL REFERENCES assistant_topics(id),
          target_topic_id TEXT NOT NULL REFERENCES assistant_topics(id),
          item_id TEXT NOT NULL REFERENCES assistant_work_items(id),
          spec_revision INTEGER NOT NULL,action_key TEXT NOT NULL,payload_hash TEXT NOT NULL,
          source_authority_json TEXT NOT NULL,target_authority_json TEXT NOT NULL,
          source_approval_ref TEXT NOT NULL,target_approval_ref TEXT NOT NULL,
          approved_summary TEXT NOT NULL,target_address_json TEXT NOT NULL,state TEXT NOT NULL,
          receipt_json TEXT,revoked_at TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
          UNIQUE(source_scope_id,action_key)
        );
        CREATE INDEX IF NOT EXISTS assistant_shared_summary_target ON assistant_topic_share_grants(target_scope_id,target_topic_id,state);
        CREATE UNIQUE INDEX IF NOT EXISTS assistant_shared_summary_approvals ON assistant_topic_share_grants(source_scope_id,source_approval_ref,target_scope_id,target_approval_ref);
        CREATE UNIQUE INDEX IF NOT EXISTS assistant_shared_summary_source_approval ON assistant_topic_share_grants(source_approval_ref);
        CREATE UNIQUE INDEX IF NOT EXISTS assistant_shared_summary_target_approval ON assistant_topic_share_grants(target_approval_ref);
        CREATE TABLE IF NOT EXISTS assistant_topic_migration_runs (
          version INTEGER PRIMARY KEY, receipt_json TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_topic_migration_map (
          legacy_kind TEXT NOT NULL, legacy_id TEXT NOT NULL, mapped_id TEXT, disposition TEXT NOT NULL,
          created_at TEXT NOT NULL, PRIMARY KEY(legacy_kind,legacy_id)
        );`);
      this.addColumn("assistant_message_bindings", "context_fingerprint", "TEXT");
      this.addColumn("assistant_message_bindings", "prepared_context_json", "TEXT");
      this.addColumn("assistant_topic_group_grants", "revoked_at", "TEXT");
      this.addColumn("assistant_work_items", "topic_id", "TEXT REFERENCES assistant_topics(id)");
      this.addColumn("assistant_work_items", "spec_revision", "INTEGER NOT NULL DEFAULT 1");
      this.addColumn("assistant_work_items", "topic_business_state", "TEXT NOT NULL DEFAULT 'open'");
      this.addColumn("assistant_work_items", "topic_review_evidence", "TEXT");
      const hadReworkFence=this.rows("PRAGMA table_info(assistant_work_items)").some(r=>r.name==="topic_rework_fence_json");
      this.addColumn("assistant_work_items", "topic_rework_fence_json", "TEXT");
      this.addColumn("assistant_work_items", "topic_principal_id", "TEXT");
      this.addColumn("assistant_work_items", "topic_context_fingerprint", "TEXT");
      this.addColumn("assistant_work_items", "topic_authority_version", "TEXT");
      this.addColumn("assistant_executions", "topic_spec_revision", "INTEGER");
      this.addColumn("assistant_executions", "topic_attempt", "TEXT");
      this.addColumn("assistant_executions", "topic_execution_state", "TEXT");
      this.addColumn("assistant_executions", "topic_receipt_json", "TEXT");
      this.addColumn("assistant_executions", "topic_supersedes_execution_key", "TEXT");
      this.db.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS assistant_topic_execution_successor ON assistant_executions(topic_supersedes_execution_key) WHERE topic_supersedes_execution_key IS NOT NULL",
      );
      this.db.exec("CREATE INDEX IF NOT EXISTS assistant_work_item_topic ON assistant_work_items(topic_id)");
      if(!hadReworkFence){
        // Existing unsettled rework has no trustworthy new-generation boundary.
        // Preserve all old facts and require fresh verification; never replay a
        // native effect. Terminal accepted/cancelled/history are untouched.
        for(const item of this.rows(`SELECT * FROM assistant_work_items w WHERE w.topic_id IS NOT NULL
          AND w.topic_business_state IN ('changes_requested','awaiting_review')
          AND (w.topic_business_state='changes_requested' OR EXISTS(SELECT 1 FROM assistant_message_bindings a
            WHERE a.item_id=w.id AND a.expected_spec_revision=w.spec_revision AND a.intent='review_work'
            AND a.status='committed' AND json_extract(a.receipt_json,'$.state')='changes_requested'))`)){
          const fence=this.reworkFence(item.id,item.spec_revision);
          this.run("UPDATE assistant_work_items SET topic_rework_fence_json=?,topic_business_state='changes_requested',revision=revision+1 WHERE id=?",JSON.stringify(fence),item.id);
        }
        // An older reopen could leave a cancelled legacy flag and completion
        // time on a new *open* specification. Repair the projection only.
        this.run(`UPDATE assistant_work_items SET status='active',completed_at=NULL,revision=revision+1
          WHERE topic_id IS NOT NULL AND topic_business_state IN ('open','awaiting_review','changes_requested')
          AND status IN ('cancelled','done') AND spec_revision>1
          AND EXISTS(SELECT 1 FROM assistant_message_bindings a WHERE a.item_id=assistant_work_items.id
            AND a.intent='revise_work' AND a.status='committed' AND a.expected_spec_revision=assistant_work_items.spec_revision-1)`);
      }
      this.run(
        "INSERT OR IGNORE INTO assistant_topic_schema(singleton,version,updated_at) VALUES(1,1,?)",
        stamp(),
      );
    });
  }
  resolveScope(input: TopicScopeInput): TopicScope {
    assert(
      ["desktop", "feishu", "wechat", "legacy"].includes(input.platform) &&
        ["direct", "group", "local", "legacy"].includes(input.chatType),
      "无效对话范围",
    );
    assert(
      input.channelId && input.chatId && input.threadKey && input.principalId && input.authorityVersion,
      "对话身份、来源或授权版本缺失",
    );
    const identity = canonicalHash([
      input.platform,
      input.tenantKey ?? null,
      input.channelId,
      input.chatId,
      input.threadKey,
      input.chatType,
      input.chatType === "group" ? null : input.principalId,
    ]);
    return this.transaction(() => {
      this.run(
        `INSERT OR IGNORE INTO assistant_conversation_scopes(id,identity_key,platform,channel_id,chat_id,thread_key,tenant_key,chat_type,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
        key("scope"),
        identity,
        input.platform,
        input.channelId,
        input.chatId,
        input.threadKey,
        input.tenantKey ?? null,
        input.chatType,
        stamp(),
      );
      const scope = this.row("SELECT * FROM assistant_conversation_scopes WHERE identity_key=?", identity)!;
      this.run(
        `INSERT INTO assistant_scope_principals(scope_id,principal_id,authority_version,updated_at) VALUES(?,?,?,?) ON CONFLICT(scope_id,principal_id) DO UPDATE SET authority_version=excluded.authority_version,updated_at=excluded.updated_at`,
        scope.id,
        input.principalId,
        input.authorityVersion,
        stamp(),
      );
      return {
        id: scope.id,
        platform: scope.platform,
        channelId: scope.channel_id,
        chatId: scope.chat_id,
        threadKey: scope.thread_key,
        ...(scope.tenant_key ? { tenantKey: scope.tenant_key } : {}),
        chatType: scope.chat_type,
      };
    });
  }
  getScope(id: string): TopicScope | undefined {
    const r = this.row("SELECT * FROM assistant_conversation_scopes WHERE id=?", id);
    return r
      ? {
          id: r.id,
          platform: r.platform,
          channelId: r.channel_id,
          chatId: r.chat_id,
          threadKey: r.thread_key,
          ...(r.tenant_key ? { tenantKey: r.tenant_key } : {}),
          chatType: r.chat_type,
        }
      : undefined;
  }
  verifyAuthority(auth: TopicAuthority): boolean {
    try {
      this.verify(auth, auth.scopeId);
      return true;
    } catch {
      return false;
    }
  }
  /** Host-only lookup for deriving authority from a trusted native thread binding. No topic contents are exposed. */
  topicSessionByThread(threadId: string): TopicSession | undefined {
    const r = this.row(
      "SELECT * FROM assistant_topic_sessions WHERE thread_id=? ORDER BY generation DESC LIMIT 1",
      threadId,
    );
    return r ? this.mapSession(r) : undefined;
  }
  getTopicScopeForThread(threadId: string): TopicScope | undefined {
    const r = this.row(
      `SELECT t.scope_id FROM assistant_topic_sessions s JOIN assistant_topics t ON t.id=s.topic_id WHERE s.thread_id=? ORDER BY s.generation DESC LIMIT 1`,
      threadId,
    );
    return r ? this.getScope(r.scope_id) : undefined;
  }
  /** Read an already-existing original local scope, including before its first Topic is bound. */
  desktopScopeForSourceThread(channelId: string, threadId: string): TopicScope | undefined {
    const r = this.row("SELECT id FROM assistant_conversation_scopes WHERE platform='desktop' AND chat_type='local' AND channel_id=? AND chat_id=? AND thread_key=?",channelId,threadId,threadId);
    return r ? this.getScope(r.id) : undefined;
  }

  revokeScopePrincipal(scopeId: string, principalId: string) {
    this.run(
      "DELETE FROM assistant_scope_principals WHERE scope_id=? AND principal_id=?",
      scopeId,
      principalId,
    );
  }
  /** Metadata-only dry runs must never initialize/modify the operator database. */
  legacyMapping(kind: string, id: string): { mappedId?: string; disposition: string } | undefined {
    const r = this.row(
      "SELECT * FROM assistant_topic_migration_map WHERE legacy_kind=? AND legacy_id=?",
      kind,
      id,
    );
    return r ? { ...(r.mapped_id ? { mappedId: r.mapped_id } : {}), disposition: r.disposition } : undefined;
  }
  recordLegacyMapping(kind: string, id: string, mappedId: string | undefined, disposition: string) {
    const old = this.legacyMapping(kind, id);
    if (old) {
      assert(old.mappedId === mappedId && old.disposition === disposition, "迁移映射冲突");
      return;
    }
    this.run(
      "INSERT INTO assistant_topic_migration_map VALUES(?,?,?,?,?)",
      kind,
      id,
      mappedId ?? null,
      disposition,
      stamp(),
    );
  }
  /** Pre-Topic standalone private reminders have no execution thread. Their
   * original creation receipt can independently prove the desktop owner;
   * it cannot prove an external recipient. Keep the original record/route. */
  legacyPersonalReminderCandidates():Array<{id:string;createdAt:string}> {
    return this.rows(`SELECT w.id,w.created_at FROM assistant_work_items w
      JOIN assistant_topic_migration_map m ON m.legacy_kind='work_item' AND m.legacy_id=w.id
      WHERE m.disposition='quarantined' AND w.topic_id IS NULL AND w.parent_id IS NULL
        AND w.visibility_scope='owner_only' AND w.follow_up_policy='remind_owner'
        AND w.notify_channel='wechat' AND (w.notify_target_json IS NULL OR w.notify_target_json='{}')
        AND w.status NOT IN ('done','cancelled') AND w.next_follow_up_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM assistant_work_items child WHERE child.parent_id=w.id)
        AND NOT EXISTS(SELECT 1 FROM assistant_executions e WHERE e.item_id=w.id)`)
      .map(r=>({id:r.id,createdAt:r.created_at}));
  }
  recoverLegacyPersonalReminder(id:string,createdAt:string,originalThreadId:string,auth:TopicAuthority):void {
    this.transaction(()=>{
      const scope=this.getScope(auth.scopeId);
      assert(auth.isOwner&&scope?.platform==='desktop'&&scope.chatType==='local'&&scope.threadKey===originalThreadId,
        "原个人提醒桌面授权待核对");
      this.verify(auth,auth.scopeId);
      if(this.legacyPersonalReminderOrigin(id))return;
      assert(this.legacyPersonalReminderCandidates().some(r=>r.id===id&&r.createdAt===createdAt),"原个人提醒已改变");
      const r=this.row("SELECT title FROM assistant_work_items WHERE id=?",id);
      assert(r,"原个人提醒不存在");
      const topic=this.createTopic({scopeId:auth.scopeId,auth,title:r.title});
      this.bindWorkItem({topicId:topic.id,itemId:id,auth});
      // The v1 quarantine remains historical evidence. The supplementary
      // mapping grants only local owner scheduling, never WeChat delivery.
      this.recordLegacyMapping("personal_owner_reminder",id,originalThreadId,"desktop_verified_wechat_unresolved");
    });
  }
  legacyPersonalReminderOrigin(id:string):string|undefined {
    const m=this.legacyMapping("personal_owner_reminder",id);
    return m?.disposition==="desktop_verified_wechat_unresolved"?m.mappedId:undefined;
  }

  /** Startup marker is written only after all mappings have committed. Failed runs roll back fully. */
  hasCompletedLegacyMigration(): boolean {
    return Boolean(this.row("SELECT 1 FROM assistant_topic_migration_runs WHERE version=1"));
  }
  migrateLegacyOnce(
    input: {
      sessions: Array<{
        threadId: string;
        title: string;
        imPlatform?: string;
        introducedChannels?: readonly string[];
      }>;
      imSessionByKey?: Record<string, string>;
    },
    ownerPrincipalId: string,
    resolveDesktopAuthority?: (threadId: string) => TopicAuthority | undefined,
  ): { topics: number; items: number; quarantined: number } {
    return this.transaction(() => {
      const prior = this.row("SELECT receipt_json FROM assistant_topic_migration_runs WHERE version=1");
      if (prior) return JSON.parse(prior.receipt_json);
      const result = this.applyLegacyMetadata(input, ownerPrincipalId, resolveDesktopAuthority);
      this.run(
        "INSERT INTO assistant_topic_migration_runs(version,receipt_json,created_at) VALUES(1,?,?)",
        JSON.stringify(result),
        stamp(),
      );
      return result;
    });
  }
  applyLegacyMetadata(
    input: {
      sessions: Array<{
        threadId: string;
        title: string;
        imPlatform?: string;
        introducedChannels?: readonly string[];
      }>;
      imSessionByKey?: Record<string, string>;
    },
    ownerPrincipalId: string,
    resolveDesktopAuthority?: (threadId: string) => TopicAuthority | undefined,
  ): { topics: number; items: number; quarantined: number } {
    return this.transaction(() => {
      let topics = 0,
        items = 0,
        quarantined = 0;
      const mapped = new Map<string, { topicId: string; auth: TopicAuthority }>();
      for (const session of input.sessions) {
        const keys = Object.entries(input.imSessionByKey ?? {})
          .filter(([, id]) => id === session.threadId)
          .map(([k]) => k);
        // Historical IM mappings alone are not fresh authorization. Keep as quarantine pending trusted identity reconciliation.
        const old = this.legacyMapping("session", session.threadId);
        if (old?.disposition === "quarantined") {
          quarantined++;
          continue;
        }
        // An existing mapping is a durable decision. Never overwrite newer authorization on startup.
        if (old?.mappedId) {
          const legacy = this.row("SELECT * FROM assistant_topics WHERE id=?", old.mappedId);
          if (legacy) {
            const scope = this.getScope(legacy.scope_id);
            const principal = this.row(
              "SELECT authority_version FROM assistant_scope_principals WHERE scope_id=? AND principal_id=?",
              legacy.scope_id,
              ownerPrincipalId,
            );
            if (scope && principal?.authority_version === "legacy-desktop-v1")
              mapped.set(session.threadId, {
                topicId: legacy.id,
                auth: {
                  scopeId: scope.id,
                  principalId: ownerPrincipalId,
                  authorityVersion: principal.authority_version,
                  contextFingerprint: legacy.summary_fingerprint,
                  isOwner: true,
                },
              });
          }
          continue;
        }
        const existingSession = this.topicSessionByThread(session.threadId);
        if (existingSession) {
          // This may be a new Topic session created by an earlier staged/dev build before the
          // one-time marker existed. Preserve the authoritative linkage; never mint a placeholder.
          this.recordLegacyMapping("session", session.threadId, existingSession.topicId, "existing");
          if (
            !session.imPlatform &&
            !session.introducedChannels?.length &&
            !keys.length &&
            resolveDesktopAuthority
          ) {
            const live = resolveDesktopAuthority(session.threadId);
            const current = live ? this.currentSession(existingSession.topicId, live) : undefined;
            if (
              live &&
              current?.threadId === session.threadId &&
              live.isOwner &&
              live.principalId === ownerPrincipalId
            )
              mapped.set(session.threadId, { topicId: current.topicId, auth: live });
          }
          continue;
        }
        if (session.imPlatform || session.introducedChannels?.length || keys.length) {
          this.recordLegacyMapping("session", session.threadId, undefined, "quarantined");
          quarantined++;
          continue;
        }
        const verified = resolveDesktopAuthority?.(session.threadId);
        if (resolveDesktopAuthority && !verified) {
          this.recordLegacyMapping("session", session.threadId, undefined, "quarantined");
          quarantined++;
          continue;
        }
        const scope = verified
          ? this.getScope(verified.scopeId)
          : this.resolveScope({
              platform: "desktop",
              channelId: "desktop",
              chatId: session.threadId,
              threadKey: session.threadId,
              chatType: "local",
              principalId: ownerPrincipalId,
              authorityVersion: "legacy-desktop-v1",
            });
        assert(
          scope && scope.platform === "desktop" && scope.chatType === "local",
          "旧会话范围不是已验证的桌面对话",
        );
        const auth: TopicAuthority = verified ?? {
          scopeId: scope.id,
          principalId: ownerPrincipalId,
          authorityVersion: "legacy-desktop-v1",
          contextFingerprint: canonicalHash(["legacy-desktop", ownerPrincipalId, session.threadId]),
          isOwner: true,
        };
        assert(
          auth.principalId === ownerPrincipalId && auth.isOwner && this.verifyAuthority(auth),
          "旧桌面会话授权无效",
        );
        let topicId = old?.mappedId;
        if (!topicId) {
          const t = this.createTopic({
            scopeId: scope.id,
            title: session.title || "历史对话",
            auth,
            legacyThreadId: session.threadId,
            needsClassification: true,
          });
          topicId = t.id;
          this.recordLegacyMapping("session", session.threadId, topicId, "mapped");
          topics++;
        }
        // Original native thread is linked as an interrupted generation, not a grant to resume private context.
        if (!this.row("SELECT 1 FROM assistant_topic_sessions WHERE topic_id=?", topicId)) {
          const now = stamp();
          this.run(
            "INSERT INTO assistant_topic_sessions(topic_id,thread_id,generation,state,principal_id,authority_version,context_fingerprint,created_at,updated_at) VALUES(?,?,1,'interrupted',?,?,?,?,?)",
            topicId,
            session.threadId,
            ownerPrincipalId,
            auth.authorityVersion,
            "legacy-native-unverified:" + auth.contextFingerprint,
            now,
            now,
          );
        }
        mapped.set(session.threadId, { topicId, auth });
      }
      const allItems = this.rows("SELECT id,parent_id,topic_id,notify_channel FROM assistant_work_items");
      const linked = allItems.filter((item) => !item.topic_id);
      const candidates = new Map<string, { topicId: string; auth: TopicAuthority }>();
      for (const item of linked) {
        if (this.legacyMapping("work_item", item.id)) continue;
        const executions = this.rows(
          "SELECT execution_json FROM assistant_executions WHERE item_id=?",
          item.id,
        );
        const ids = new Set<string>();
        let invalid = false;
        for (const e of executions) {
          try {
            const ex = JSON.parse(e.execution_json);
            if (typeof ex.sourceThreadId === "string" && ex.sourceThreadId) ids.add(ex.sourceThreadId);
            else invalid = true;
          } catch {
            invalid = true;
          }
        }
        const only = ids.size === 1 && !invalid ? mapped.get([...ids][0]!) : undefined;
        if (only) candidates.set(item.id, only);
      }
      // Existing parent/child relationships are business history. Never split an ambiguous hierarchy
      // across authorization scopes or expose its old aggregate through a newly mapped child.
      const byId = new Map(allItems.map((item) => [item.id, item]));
      const children = new Map<string, string[]>();
      for (const item of allItems)
        if (item.parent_id) {
          const list = children.get(item.parent_id) ?? [];
          list.push(item.id);
          children.set(item.parent_id, list);
        }
      const compatibleTopicByItem = new Map<string, string | null>();
      for (const start of allItems) {
        if (compatibleTopicByItem.has(start.id)) continue;
        const visited = new Set<string>(),
          stack = [start.id],
          topicsFound = new Set<string>();
        let incomplete = false;
        while (stack.length) {
          const id = stack.pop()!;
          if (visited.has(id)) continue;
          visited.add(id);
          const row = byId.get(id);
          if (!row) {
            incomplete = true;
            continue;
          }
          const topicId = row.topic_id ?? candidates.get(id)?.topicId;
          if (topicId) topicsFound.add(topicId);
          else incomplete = true;
          if (row.parent_id) stack.push(row.parent_id);
          stack.push(...(children.get(id) ?? []));
        }
        const same = !incomplete && topicsFound.size === 1 ? [...topicsFound][0]! : null;
        for (const id of visited) compatibleTopicByItem.set(id, same);
      }
      for (const item of linked) {
        if (this.legacyMapping("work_item", item.id)) continue;
        const only = candidates.get(item.id);
        const compatible = Boolean(only && compatibleTopicByItem.get(item.id) === only.topicId);
        if (!only || !compatible) {
          this.recordLegacyMapping("work_item", item.id, undefined, "quarantined");
          quarantined++;
          continue;
        }
        this.bindWorkItem({ topicId: only.topicId, itemId: item.id, auth: only.auth });
        // Only an independently verified local owner + exact desktop source can
        // automatically retain a desktop return route. Never repoint Feishu/WeChat
        // or unknown historical targets to whatever desktop chat is selected.
        const localScope = this.getScope(only.auth.scopeId);
        if (item.notify_channel === "desktop" && localScope?.platform === "desktop") {
          this.subscribeReply({
            topicId: only.topicId,
            itemId: item.id,
            requestRef: "legacy-desktop:" + item.id,
            address: {
              platform: "desktop",
              channelId: localScope.channelId,
              chatId: localScope.chatId,
              threadKey: localScope.threadKey,
            },
            auth: only.auth,
          });
        }
        this.run(
          "UPDATE assistant_work_items SET topic_business_state='legacy_closed' WHERE id=? AND status IN ('done','cancelled')",
          item.id,
        );
        this.run(
          "UPDATE assistant_executions SET topic_spec_revision=1,topic_execution_state='unknown' WHERE item_id=? AND topic_spec_revision IS NULL",
          item.id,
        );
        this.recordLegacyMapping("work_item", item.id, item.id, "mapped");
        items++;
      }
      return { topics, items, quarantined };
    });
  }
  private verify(auth: TopicAuthority, scopeId: string) {
    assert(auth.scopeId === scopeId && auth.contextFingerprint, "跨对话或缺少权限上下文");
    const p = this.row(
      "SELECT * FROM assistant_scope_principals WHERE scope_id=? AND principal_id=?",
      scopeId,
      auth.principalId,
    );
    assert(p && p.authority_version === auth.authorityVersion, "授权已失效或版本变化");
  }
  private hasTopicMembership(row: Row, auth: TopicAuthority): boolean {
    if (
      row.creator_principal_id === auth.principalId ||
      auth.allowedTopicIds?.includes(row.id) ||
      auth.isOwner
    )
      return true;
    if (
      this.row(
        "SELECT 1 FROM assistant_work_items WHERE topic_id=? AND topic_principal_id=? AND topic_authority_version=? AND topic_context_fingerprint=?",
        row.id,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
      )
    )
      return true;
    return Boolean(
      this.row(
        `SELECT 1 FROM assistant_topic_group_grants g JOIN assistant_scope_principals origin ON origin.scope_id=? AND origin.principal_id=g.origin_principal_id AND origin.authority_version=g.origin_authority_version WHERE g.topic_id=? AND g.target_principal_id=? AND g.target_authority_version=? AND g.target_context_fingerprint=? AND g.revoked_at IS NULL`,
        row.scope_id,
        row.id,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
      ),
    );
  }
  /** Host must authenticate an actual same-group quoted original message, not a
   * model-supplied key. Membership shares only Topic association, not other participants' evidence. */
  grantTopicForGroupReference(sourceKey: string, targetAuth: TopicAuthority): TopicRecord | undefined {
    return this.transaction(() => {
      this.verify(targetAuth, targetAuth.scopeId);
      if (this.row("SELECT 1 FROM assistant_topic_group_reference_revocations WHERE source_key=?", sourceKey))
        return;
      const scope = this.getScope(targetAuth.scopeId);
      if (scope?.chatType !== "group" || scope.platform !== "feishu") return;
      const rows = this.rows(
        `SELECT b.* FROM assistant_message_bindings b JOIN assistant_scope_principals p ON p.scope_id=b.scope_id AND p.principal_id=b.principal_id AND p.authority_version=b.authority_version WHERE b.scope_id=? AND b.source_key=? AND b.status='committed'`,
        targetAuth.scopeId,
        sourceKey,
      );
      const choices = new Map<string, Row>();
      const principals = new Set<string>();
      for (const r of rows) {
        const itemId = r.item_id ?? (r.receipt_json ? JSON.parse(r.receipt_json)?.itemId : undefined);
        const item = itemId
          ? this.row("SELECT topic_id FROM assistant_work_items WHERE id=?", itemId)
          : undefined;
        choices.set(item?.topic_id ?? r.topic_id, r);
        principals.add(r.principal_id);
      }
      if (choices.size !== 1 || principals.size !== 1) return;
      const [topicId, origin] = [...choices.entries()][0]!;
      const topic = this.row(
        "SELECT * FROM assistant_topics WHERE id=? AND scope_id=?",
        topicId,
        targetAuth.scopeId,
      );
      if (!topic || topic.lifecycle !== "open") return;
      if (
        this.row(
          "SELECT 1 FROM assistant_topic_group_grants WHERE topic_id=? AND source_key=? AND target_principal_id=? AND revoked_at IS NOT NULL",
          topicId,
          sourceKey,
          targetAuth.principalId,
        )
      )
        return;
      if (origin.principal_id !== targetAuth.principalId)
        this.run(
          `INSERT INTO assistant_topic_group_grants(topic_id,source_key,origin_principal_id,origin_authority_version,target_principal_id,target_authority_version,target_context_fingerprint,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(topic_id,source_key,target_principal_id) DO UPDATE SET origin_authority_version=excluded.origin_authority_version,target_authority_version=excluded.target_authority_version,target_context_fingerprint=excluded.target_context_fingerprint`,
          topicId,
          sourceKey,
          origin.principal_id,
          origin.authority_version,
          targetAuth.principalId,
          targetAuth.authorityVersion,
          targetAuth.contextFingerprint,
          stamp(),
        );
      return this.getTopic(topicId, targetAuth);
    });
  }
  /** Trusted recall of the actual original group source only. Preserve grant audit
   * and all work/effects created by the other authorized participant. */
  revokeTopicGroupReference(sourceKey: string): number {
    if (!sourceKey) return 0;
    return this.transaction(() => {
      const now = stamp();
      this.run(
        "INSERT OR IGNORE INTO assistant_topic_group_reference_revocations(source_key,revoked_at) VALUES(?,?)",
        sourceKey,
        now,
      );
      return Number(
        this.run(
          "UPDATE assistant_topic_group_grants SET revoked_at=COALESCE(revoked_at,?) WHERE source_key=? AND revoked_at IS NULL",
          now,
          sourceKey,
        ).changes,
      );
    });
  }
  private topicRow(id: string, auth: TopicAuthority): Row {
    const row = this.row("SELECT * FROM assistant_topics WHERE id=?", id);
    assert(row, "话题不存在");
    this.verify(auth, row.scope_id);
    assert(this.hasTopicMembership(row, auth), "无权限查看话题");
    return row;
  }
  private mapTopic(row: Row, auth: TopicAuthority): TopicRecord {
    // Summary/title can be derived from private resources; only disclose under the exact original context.
    const sameContext =
      row.creator_principal_id === auth.principalId && row.summary_fingerprint === auth.contextFingerprint;
    return {
      id: row.id,
      scopeId: row.scope_id,
      title: sameContext ? row.title : "已关联话题",
      summary: sameContext ? row.summary : "",
      creatorPrincipalId: row.creator_principal_id,
      lifecycle: row.lifecycle,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.legacy_thread_id ? { legacyThreadId: row.legacy_thread_id } : {}),
      needsClassification: Boolean(row.needs_classification) || !sameContext,
    };
  }
  listTopics(scopeId: string, auth: TopicAuthority): TopicRecord[] {
    this.verify(auth, scopeId);
    return this.rows("SELECT * FROM assistant_topics WHERE scope_id=? ORDER BY updated_at DESC,id", scopeId)
      .filter((r) => this.hasTopicMembership(r, auth))
      .map((r) => this.mapTopic(r, auth));
  }
  canReadTopicContent(id: string, auth: TopicAuthority): boolean {
    try{
      const r=this.topicRow(id,auth);
      return r.creator_principal_id===auth.principalId && r.summary_fingerprint===auth.contextFingerprint;
    }catch{return false;}
  }
  getTopic(id: string, auth: TopicAuthority): TopicRecord {
    return this.mapTopic(this.topicRow(id, auth), auth);
  }
  topicForThread(threadId: string, auth: TopicAuthority): TopicRecord | undefined {
    this.verify(auth, auth.scopeId);
    const r = this.row(
      `SELECT t.* FROM assistant_topic_sessions s JOIN assistant_topics t ON t.id=s.topic_id WHERE s.thread_id=? AND t.scope_id=? ORDER BY s.generation DESC LIMIT 1`,
      threadId,
      auth.scopeId,
    );
    if (!r || !this.hasTopicMembership(r, auth)) return undefined;
    return this.mapTopic(r, auth);
  }
  /** An exact verified original message reference may identify one Topic. Ambiguous or
   * revoked references return undefined and require the scoped semantic decision turn. */
  resolveTopicForSource(sourceKey: string, auth: TopicAuthority): TopicSession | undefined {
    try {
      this.verify(auth, auth.scopeId);
      const rows = this.rows(
        "SELECT topic_id,item_id,receipt_json FROM assistant_message_bindings WHERE scope_id=? AND source_key=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND status='committed'",
        auth.scopeId,
        sourceKey,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
      );
      const ids = new Set<string>();
      for (const r of rows) {
        const itemId = r.item_id ?? (r.receipt_json ? JSON.parse(r.receipt_json)?.itemId : undefined);
        const item = itemId
          ? this.row("SELECT topic_id FROM assistant_work_items WHERE id=?", itemId)
          : undefined;
        const t = item?.topic_id ?? r.topic_id;
        if (itemId) this.workRow(itemId, t, auth);
        else this.topicRow(t, auth);
        ids.add(t);
      }
      return ids.size === 1 ? this.currentSession([...ids][0]!, auth) : undefined;
    } catch {
      return undefined;
    }
  }
  /** Exact, authorized source binding for a trusted original reference. A message
   * that created or modified multiple independent items never picks an arbitrary one. */
  resolveWorkItemForSource(sourceKey: string, auth: TopicAuthority): TopicWorkItem | undefined {
    try {
      this.verify(auth, auth.scopeId);
      const rows = this.rows(
        "SELECT item_id,receipt_json FROM assistant_message_bindings WHERE scope_id=? AND source_key=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND status='committed'",
        auth.scopeId,
        sourceKey,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
      );
      const ids = new Set<string>();
      for (const r of rows) {
        const id = r.item_id ?? (r.receipt_json ? JSON.parse(r.receipt_json)?.itemId : undefined);
        if (typeof id === "string") ids.add(id);
      }
      return ids.size === 1 ? this.getCurrentWorkItem([...ids][0]!, auth) : undefined;
    } catch {
      return;
    }
  }
  createTopic(input: {
    scopeId: string;
    title: string;
    summary?: string;
    auth: TopicAuthority;
    legacyThreadId?: string;
    needsClassification?: boolean;
    sourceKey?: string;
    actionKey?: string;
  }): TopicRecord {
    return this.transaction(() => {
      this.verify(input.auth, input.scopeId);
      assert(input.title.trim(), "话题名称不能为空");
      assert(Boolean(input.sourceKey) === Boolean(input.actionKey), "逻辑来源和动作键必须同时提供");
      const payload = {
        title: input.title.trim(),
        summary: input.summary ?? "",
        needsClassification: Boolean(input.needsClassification),
      };
      if (input.sourceKey && input.actionKey) {
        const prior = this.row(
          "SELECT * FROM assistant_message_bindings WHERE scope_id=? AND source_key=? AND action_key=?",
          input.scopeId,
          input.sourceKey,
          input.actionKey,
        );
        if (prior) {
          assert(
            prior.intent === "create_topic" &&
              prior.payload_hash === canonicalHash(payload) &&
              prior.principal_id === input.auth.principalId &&
              prior.authority_version === input.auth.authorityVersion &&
              prior.context_fingerprint === input.auth.contextFingerprint &&
              prior.status === "committed",
            "逻辑话题动作冲突或未确认",
          );
          return this.getTopic(prior.topic_id, input.auth);
        }
      }
      const id = key("topic");
      const now = stamp();
      this.run(
        `INSERT INTO assistant_topics(id,scope_id,title,summary,creator_principal_id,summary_fingerprint,created_at,updated_at,legacy_thread_id,needs_classification) VALUES(?,?,?,?,?,?,?,?,?,?)`,
        id,
        input.scopeId,
        payload.title,
        payload.summary,
        input.auth.principalId,
        input.auth.contextFingerprint,
        now,
        now,
        input.legacyThreadId ?? null,
        input.needsClassification ? 1 : 0,
      );
      if (input.sourceKey && input.actionKey) {
        const action = this.commitAction({
          scopeId: input.scopeId,
          topicId: id,
          sourceKey: input.sourceKey,
          actionKey: input.actionKey,
          intent: "create_topic",
          targetRef: id,
          payload,
          auth: input.auth,
        });
        this.settleAction(action.id, "committed", { topicId: id });
      }
      return this.getTopic(id, input.auth);
    });
  }
  updateTopic(
    id: string,
    expectedRevision: number,
    patch: { title?: string; summary?: string; lifecycle?: TopicLifecycle; needsClassification?: boolean },
    auth: TopicAuthority,
    actionKeys?: { sourceKey: string; actionKey: string },
  ): TopicRecord {
    return this.transaction(() => {
      const t = this.topicRow(id, auth);
      const a = actionKeys
        ? this.commitAction({
            ...actionKeys,
            scopeId: auth.scopeId,
            topicId: id,
            intent: "update_topic",
            targetRef: id,
            payload: { expectedRevision, patch },
            auth,
          })
        : undefined;
      if (a?.status === "committed") return this.getTopic(id, auth);
      assert(!a || a.status === "prepared", "话题更新动作未确认");
      assert(t.revision === expectedRevision, "话题已更新，请重新读取");
      assert(t.creator_principal_id === auth.principalId || auth.isOwner, "无权改变话题资料");
      if (patch.lifecycle && patch.lifecycle !== "open")
        assert(
          !this.row(
            "SELECT 1 FROM assistant_work_items WHERE topic_id=? AND status NOT IN ('done','cancelled')",
            id,
          ),
          "仍有未完成事项，不得归档话题",
        );
      if (patch.lifecycle && patch.lifecycle !== "open")
        assert(
          !this.row(
            "SELECT 1 FROM assistant_topic_share_grants WHERE (source_topic_id=? OR target_topic_id=?) AND revoked_at IS NULL AND state IN ('approved','unknown')",
            id,
            id,
          ),
          "仍有未送达或待核对的授权分享，不得归档话题",
        );
      assert((patch.title ?? t.title).trim(), "话题标题不能为空");
      // Don't re-label a prior private summary under a different authority fingerprint.
      const same = t.summary_fingerprint === auth.contextFingerprint;
      this.run(
        `UPDATE assistant_topics SET title=?,summary=?,summary_fingerprint=?,lifecycle=?,needs_classification=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?`,
        patch.title ?? (same ? t.title : "已关联话题"),
        patch.summary ?? (same ? t.summary : ""),
        auth.contextFingerprint,
        patch.lifecycle ?? t.lifecycle,
        patch.needsClassification === undefined ? t.needs_classification : Number(patch.needsClassification),
        stamp(),
        id,
        expectedRevision,
      );
      if (a) this.settleAction(a.id, "committed", { revision: expectedRevision + 1 });
      return this.getTopic(id, auth);
    });
  }
  private mapSession(r: Row): TopicSession {
    return {
      topicId: r.topic_id,
      threadId: r.thread_id,
      generation: r.generation,
      state: r.state,
      principalId: r.principal_id,
      authorityVersion: r.authority_version,
      contextFingerprint: r.context_fingerprint,
    };
  }
  currentSession(topicId: string, auth: TopicAuthority): TopicSession | undefined {
    this.topicRow(topicId, auth);
    const r = this.row(
      "SELECT * FROM assistant_topic_sessions WHERE topic_id=? AND state='current'",
      topicId,
    );
    return r &&
      r.principal_id === auth.principalId &&
      r.authority_version === auth.authorityVersion &&
      r.context_fingerprint === auth.contextFingerprint
      ? this.mapSession(r)
      : undefined;
  }
  bindSession(input: { topicId: string; threadId: string; auth: TopicAuthority }): TopicSession {
    return this.transaction(() => {
      const { topicId, threadId, auth } = input;
      const t = this.topicRow(topicId, auth);
      assert(t.lifecycle === "open", "话题未打开");
      assert(threadId, "缺少原会话");
      const current = this.currentSession(topicId, auth);
      if (current?.threadId === threadId) return current;
      assert(
        !this.row("SELECT 1 FROM assistant_topic_leases WHERE topic_id=?", topicId),
        "旧回合尚未释放或确认停止",
      );
      const prior = this.row(
        "SELECT * FROM assistant_topic_sessions WHERE thread_id=? ORDER BY generation DESC LIMIT 1",
        threadId,
      );
      assert(
        !prior ||
          (prior.topic_id === topicId &&
            prior.principal_id === auth.principalId &&
            prior.authority_version === auth.authorityVersion &&
            prior.context_fingerprint === auth.contextFingerprint),
        "旧会话授权上下文不兼容，请创建新会话",
      );
      const generation = Number(
        this.row(
          "SELECT COALESCE(MAX(generation),0)+1 AS n FROM assistant_topic_sessions WHERE topic_id=?",
          topicId,
        )!.n,
      );
      const now = stamp();
      this.run(
        "UPDATE assistant_topic_sessions SET state='retired',updated_at=? WHERE topic_id=? AND state='current'",
        now,
        topicId,
      );
      this.run(
        "INSERT INTO assistant_topic_sessions(topic_id,thread_id,generation,state,principal_id,authority_version,context_fingerprint,created_at,updated_at) VALUES(?,?,?,'current',?,?,?,?,?)",
        topicId,
        threadId,
        generation,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
        now,
        now,
      );
      return this.currentSession(topicId, auth)!;
    });
  }
  acquireTurn(
    topicId: string,
    auth: TopicAuthority,
    threadId: string,
    owner: string,
    now = Date.now(),
    ttlMs = 300_000,
    body?: TopicLeaseBodyBinding,
  ): TopicLease | undefined {
    return this.transaction(() => {
      const s = this.currentSession(topicId, auth);
      assert(s && s.threadId === threadId, "当前会话绑定不匹配");
      // Expiry is not proof that an old body or its external effects stopped.
      if (this.row("SELECT 1 FROM assistant_topic_leases WHERE topic_id=?", topicId)) return undefined;
      if(body)assert(body.scopeId===auth.scopeId&&body.sourceKey===owner&&!!body.assistantId&&!!body.threadId&&
        !!body.commandId&&body.runId==="mori-run-"+body.commandId&&body.messageId==="mori-user-"+body.commandId&&
        Number.isSafeInteger(body.processId)&&body.processId>0&&!!body.processEpoch,"原本体租约与执行身份不匹配");
      const token = key("lease"),
        expiresAt = now + Math.max(1, ttlMs);
      this.run(
        "INSERT INTO assistant_topic_leases VALUES(?,?,?,?,?,?,?,?,?)",
        topicId,
        threadId,
        s.generation,
        token,
        owner,
        expiresAt,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
      );
      if(body)this.run("INSERT INTO assistant_topic_lease_bindings(token,topic_id,generation,body_json,state,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)",
        token,topicId,s.generation,JSON.stringify(body),now,now);
      return {
        topicId,
        threadId,
        generation: s.generation,
        token,
        owner,
        expiresAt,
        principalId: auth.principalId,
        authorityVersion: auth.authorityVersion,
        contextFingerprint: auth.contextFingerprint,
      };
    });
  }
  validateLease(lease: TopicLease, now = Date.now()): boolean {
    const r = this.row(
      `SELECT l.*,t.scope_id,s.state FROM assistant_topic_leases l JOIN assistant_topics t ON t.id=l.topic_id JOIN assistant_topic_sessions s ON s.topic_id=l.topic_id AND s.generation=l.generation WHERE l.topic_id=? AND l.token=?`,
      lease.topicId,
      lease.token,
    );
    return Boolean(
      r &&
        r.state === "current" &&
        r.expires_at > now &&
        r.generation === lease.generation &&
        r.thread_id === lease.threadId &&
        r.owner === lease.owner &&
        r.principal_id === lease.principalId &&
        r.authority_version === lease.authorityVersion &&
        r.context_fingerprint === lease.contextFingerprint &&
        this.row(
          "SELECT 1 FROM assistant_scope_principals WHERE scope_id=? AND principal_id=? AND authority_version=?",
          r.scope_id,
          r.principal_id,
          r.authority_version,
        ),
    );
  }
  /** A program-confirmed live holder may renew its own exact token even after a
   * long human approval wait. Expiry never transfers ownership or releases a lease. */
  renewTurn(lease: TopicLease, now = Date.now(), ttlMs = 300_000): TopicLease | undefined {
    return this.transaction(() => {
      const r = this.row(
        `SELECT l.*,t.scope_id,s.state FROM assistant_topic_leases l
        JOIN assistant_topics t ON t.id=l.topic_id
        JOIN assistant_topic_sessions s ON s.topic_id=l.topic_id AND s.generation=l.generation
        WHERE l.topic_id=? AND l.token=?`,
        lease.topicId,
        lease.token,
      );
      if (
        !r ||
        r.state !== "current" ||
        r.thread_id !== lease.threadId ||
        r.generation !== lease.generation ||
        r.owner !== lease.owner ||
        r.principal_id !== lease.principalId ||
        r.authority_version !== lease.authorityVersion ||
        r.context_fingerprint !== lease.contextFingerprint ||
        !this.row(
          "SELECT 1 FROM assistant_scope_principals WHERE scope_id=? AND principal_id=? AND authority_version=?",
          r.scope_id,
          r.principal_id,
          r.authority_version,
        )
      )
        return;
      const expiresAt = now + Math.max(1, ttlMs);
      this.run(
        "UPDATE assistant_topic_leases SET expires_at=? WHERE topic_id=? AND token=? AND generation=?",
        expiresAt,
        lease.topicId,
        lease.token,
        lease.generation,
      );
      return { ...lease, expiresAt };
    });
  }
  releaseTurn(lease: TopicLease): boolean {
    return this.transaction(()=>{
      const released=this.run("DELETE FROM assistant_topic_leases WHERE topic_id=? AND token=? AND generation=?",
        lease.topicId,lease.token,lease.generation).changes>0;
      if(released)this.run("UPDATE assistant_topic_lease_bindings SET state='released',reason=NULL,evidence_json=?,updated_at=? WHERE token=? AND topic_id=? AND generation=?",
        JSON.stringify({kind:"normal_finally"}),Date.now(),lease.token,lease.topicId,lease.generation);
      return released;
    });
  }
  /** Per-assistant host maintenance only. Never expose opaque lease IDs or proof data to a model. */
  recoveryCandidates(topicId?:string):TopicLeaseRecoveryCandidate[]{
    const rows=this.rows(`SELECT l.*,t.scope_id,b.body_json,b.state recovery_state,b.reason FROM assistant_topic_leases l
      JOIN assistant_topics t ON t.id=l.topic_id
      LEFT JOIN assistant_topic_lease_bindings b ON b.token=l.token AND b.topic_id=l.topic_id AND b.generation=l.generation
      WHERE (? IS NULL OR l.topic_id=?) ORDER BY l.topic_id`,topicId??null,topicId??null);
    return rows.map(r=>{
      let body:TopicLeaseBodyBinding|undefined,bindingMalformed=false;
      if(r.body_json)try{
        const v=JSON.parse(r.body_json) as TopicLeaseBodyBinding;
        if(!v||typeof v!=="object"||!v.commandId||!v.threadId||!v.scopeId||!v.assistantId||!v.processEpoch||
          !Number.isSafeInteger(v.processId)||v.processId<=0||v.runId!=="mori-run-"+v.commandId||v.messageId!=="mori-user-"+v.commandId||
          v.sourceKey!==r.owner)bindingMalformed=true;
        else body=v;
      }catch{bindingMalformed=true;}
      return {topicId:r.topic_id,scopeId:r.scope_id,threadId:r.thread_id,generation:r.generation,token:r.token,owner:r.owner,
        expiresAt:r.expires_at,principalId:r.principal_id,authorityVersion:r.authority_version,contextFingerprint:r.context_fingerprint,
        ...(body?{body}:{}),...(bindingMalformed?{bindingMalformed:true}:{}),
        ...(r.recovery_state==="needs_reconciliation"?{recovery:{state:"needs_reconciliation" as const,reason:r.reason??"原回合尚未确认。"}}:{})};
    });
  }
  private exactRecoveryCandidate(candidate:TopicLeaseRecoveryCandidate):TopicLeaseRecoveryCandidate|undefined{
    const current=this.recoveryCandidates(candidate.topicId)[0];
    // The old token, scoped owner, session generation AND execution binding
    // must still agree; a renewal or new lease may never be swept by this check.
    return current&&current.token===candidate.token&&current.generation===candidate.generation&&
      current.threadId===candidate.threadId&&current.owner===candidate.owner&&current.scopeId===candidate.scopeId&&
      current.expiresAt===candidate.expiresAt&&current.principalId===candidate.principalId&&
      current.authorityVersion===candidate.authorityVersion&&current.contextFingerprint===candidate.contextFingerprint&&
      !!current.bindingMalformed===!!candidate.bindingMalformed&&canonicalHash(current.body??null)===canonicalHash(candidate.body??null)?current:undefined;
  }
  /** Only the original live holder extends the binding with the actual Inbox
   * claim. A newly selected Topic later in this turn receives the same attempt. */
  bindTurnInboxAttempt(lease:TopicLease,body:TopicLeaseBodyBinding,attemptId:string):boolean{
    return this.transaction(()=>{
      const current=this.recoveryCandidates(lease.topicId)[0];
      if(!current||current.token!==lease.token||current.generation!==lease.generation||!current.body||
        current.bindingMalformed||!body.inboxKey||!attemptId||current.body.inboxAttemptId&&current.body.inboxAttemptId!==attemptId||
        canonicalHash({...current.body,inboxAttemptId:undefined})!==canonicalHash({...body,inboxAttemptId:undefined}))return false;
      this.run("UPDATE assistant_topic_lease_bindings SET body_json=?,updated_at=? WHERE token=? AND topic_id=? AND generation=?",
        JSON.stringify({...body,inboxAttemptId:attemptId}),Date.now(),lease.token,lease.topicId,lease.generation);
      return true;
    });
  }
  noteTurnReconciliation(candidate:TopicLeaseRecoveryCandidate,reason:string):boolean{
    return this.transaction(()=>{
      const current=this.exactRecoveryCandidate(candidate);if(!current)return false;
      if(current.recovery?.reason===reason)return true;
      const now=Date.now();
      this.run(`INSERT INTO assistant_topic_lease_bindings(token,topic_id,generation,body_json,state,reason,created_at,updated_at)
        VALUES(?,?,?,?,'needs_reconciliation',?,?,?)
        ON CONFLICT(token) DO UPDATE SET state='needs_reconciliation',reason=excluded.reason,updated_at=excluded.updated_at`,
        current.token,current.topicId,current.generation,current.body?JSON.stringify(current.body):null,reason.slice(0,500),now,now);
      return true;
    });
  }
  turnReconciliation(topicId:string,auth:TopicAuthority):TopicLeaseRecoveryState|undefined{
    this.topicRow(topicId,auth);
    const current=this.recoveryCandidates(topicId)[0];
    // Never project another principal's recovery facts through a shared Topic.
    // Same owner/scope may see a generic unresolved status after grant renewal.
    return current?.scopeId===auth.scopeId&&current.principalId===auth.principalId?current.recovery:undefined;
  }
  /** Trusted caller has verified exact persisted V2 proof. This is a logical
   * body-turn lease only; native project/worker and external effect fences are
   * NEVER released or edited here. No TTL-based or user-boolean takeover. */
  recoverProvenTurn(candidate:TopicLeaseRecoveryCandidate,proof:TopicLeaseRecoveryProof):boolean{
    return this.transaction(()=>{
      const current=this.exactRecoveryCandidate(candidate);
      if(!current||current.bindingMalformed||!proof.evidenceRef||proof.body.scopeId!==current.scopeId||proof.body.sourceKey!==current.owner||
        proof.body.runId!=="mori-run-"+proof.body.commandId||proof.body.messageId!=="mori-user-"+proof.body.commandId)return false;
      if(current.body&&canonicalHash(current.body)!==canonicalHash(proof.body))return false;
      // Legacy rows have no reliable pre-native boundary. Only a positively
      // verified terminal body receipt may clear such a historical row.
      if(!current.body&&proof.kind!=="body_completed")return false;
      const session=this.row("SELECT * FROM assistant_topic_sessions WHERE topic_id=? AND generation=? AND state='current'",current.topicId,current.generation);
      if(!session||session.thread_id!==current.threadId||session.principal_id!==current.principalId||
        session.authority_version!==current.authorityVersion||session.context_fingerprint!==current.contextFingerprint)return false;
      const removed=this.run("DELETE FROM assistant_topic_leases WHERE topic_id=? AND token=? AND generation=? AND expires_at=?",
        current.topicId,current.token,current.generation,current.expiresAt).changes>0;
      if(!removed)return false;
      if(proof.retireSession)this.run("UPDATE assistant_topic_sessions SET state='interrupted',updated_at=? WHERE topic_id=? AND generation=? AND state='current'",
        stamp(),current.topicId,current.generation);
      const now=Date.now();
      this.run(`INSERT INTO assistant_topic_lease_bindings(token,topic_id,generation,body_json,state,evidence_json,created_at,updated_at)
        VALUES(?,?,?,?,'recovered',?,?,?)
        ON CONFLICT(token) DO UPDATE SET body_json=COALESCE(assistant_topic_lease_bindings.body_json,excluded.body_json),state='recovered',reason=NULL,evidence_json=excluded.evidence_json,updated_at=excluded.updated_at`,
        current.token,current.topicId,current.generation,JSON.stringify(proof.body),JSON.stringify(proof),now,now);
      return true;
    });
  }
  markSessionInterrupted(topicId: string, generation: number, confirmedStopped: boolean) {
    assert(confirmedStopped, "旧资源停止未确认");
    return this.transaction(() => {
      this.run("DELETE FROM assistant_topic_leases WHERE topic_id=? AND generation=?", topicId, generation);
      this.run(
        "UPDATE assistant_topic_sessions SET state='interrupted',updated_at=? WHERE topic_id=? AND generation=?",
        stamp(),
        topicId,
        generation,
      );
    });
  }
  private workRow(itemId: string, topicId: string, auth: TopicAuthority): Row {
    const topic = this.topicRow(topicId, auth);
    const r = this.row("SELECT * FROM assistant_work_items WHERE id=? AND topic_id=?", itemId, topicId);
    assert(r, "事项未归属该话题");
    assert(
      (r.topic_principal_id === auth.principalId &&
        r.topic_context_fingerprint === auth.contextFingerprint &&
        r.topic_authority_version === auth.authorityVersion) ||
        (r.visibility_scope !== "owner_only" &&
          auth.allowedTopicIds?.includes(topicId) &&
          r.topic_context_fingerprint === auth.contextFingerprint),
      "事项不在当前授权上下文",
    );
    return r;
  }
  private mapWork(r: Row): TopicWorkItem {
    return {
      id: r.id,
      topicId: r.topic_id,
      title: r.title,
      objective: r.objective,
      status: topicWorkStatus(r.topic_business_state,r.status),
      revision: r.revision,
      specRevision: r.spec_revision,
      businessState: r.topic_business_state,
    };
  }
  bindWorkItem(input: {
    topicId: string;
    itemId: string;
    auth: TopicAuthority;
    createdInCurrentTransaction?: boolean;
  }): TopicWorkItem {
    return this.transaction(() => {
      const { topicId, itemId, auth } = input;
      const t = this.topicRow(topicId, auth);
      assert(t.lifecycle === "open", "话题未打开");
      const r = this.row("SELECT * FROM assistant_work_items WHERE id=?", itemId);
      assert(r, "事项不存在");
      assert(!r.topic_id || r.topic_id === topicId, "事项已归属其他话题");
      assert(
        auth.isOwner ||
          t.creator_principal_id === auth.principalId ||
          (input.createdInCurrentTransaction && this.hasTopicMembership(t, auth)),
        "无权绑定事项",
      );
      assert(auth.isOwner || r.visibility_scope !== "owner_only", "无权绑定私人事项");
      if (!r.topic_id)
        this.run(
          "UPDATE assistant_work_items SET topic_id=?,topic_principal_id=?,topic_context_fingerprint=?,topic_authority_version=? WHERE id=? AND topic_id IS NULL",
          topicId,
          auth.principalId,
          auth.contextFingerprint,
          auth.authorityVersion,
          itemId,
        );
      return this.mapWork(this.workRow(itemId, topicId, auth));
    });
  }
  getCurrentWorkItem(itemId: string, auth: TopicAuthority): TopicWorkItem | undefined {
    const r = this.row("SELECT topic_id FROM assistant_work_items WHERE id=?", itemId);
    if (!r?.topic_id) return;
    try {
      return this.mapWork(this.workRow(itemId, r.topic_id, auth));
    } catch {
      return;
    }
  }
  listWorkItems(topicId: string, auth: TopicAuthority): TopicWorkItem[] {
    this.topicRow(topicId, auth);
    return this.rows(
      "SELECT * FROM assistant_work_items WHERE topic_id=? ORDER BY updated_at DESC,id",
      topicId,
    ).flatMap((r) => {
      try {
        return [this.mapWork(this.workRow(r.id, topicId, auth))];
      } catch {
        return [];
      }
    });
  }
  canReadWorkItemEvidence(itemId: string, topicId: string, auth: TopicAuthority): boolean {
    try {
      const r = this.workRow(itemId, topicId, auth);
      return (
        r.topic_principal_id === auth.principalId &&
        r.topic_context_fingerprint === auth.contextFingerprint &&
        r.topic_authority_version === auth.authorityVersion
      );
    } catch {
      return false;
    }
  }
  readExecutionFacts(
    itemId: string,
    topicId: string,
    auth: TopicAuthority,
  ): Array<{
    state: TopicExecutionState;
    specRevision: number;
    attempt?: string;
    executionKey: string;
    receipt?: unknown;
    superseded?: boolean;
  }> {
    this.workRow(itemId, topicId, auth);
    if (!this.canReadWorkItemEvidence(itemId, topicId, auth)) return [];
    return this.rows(
      "SELECT e.*,EXISTS(SELECT 1 FROM assistant_executions newer WHERE newer.topic_supersedes_execution_key=e.execution_key) AS superseded FROM assistant_executions e WHERE e.item_id=?",
      itemId,
    ).map((r) => ({
      state: r.topic_execution_state ?? "unknown",
      specRevision: r.topic_spec_revision ?? 0,
      executionKey: r.execution_key,
      ...(r.superseded ? { superseded: true } : {}),
      ...(r.topic_attempt ? { attempt: r.topic_attempt } : {}),
      ...(r.topic_receipt_json ? { receipt: JSON.parse(r.topic_receipt_json) } : {}),
    }));
  }
  listTopicWorkExecutions(itemId: string, topicId: string, auth: TopicAuthority) {
    return this.readExecutionFacts(itemId, topicId, auth);
  }
  readWorkActivityDates(itemId:string,topicId:string,auth:TopicAuthority):{updatedAt:string;completedAt?:string}|undefined {
    if(!this.canReadWorkItemEvidence(itemId,topicId,auth))return;
    const r=this.workRow(itemId,topicId,auth);
    return {updatedAt:String(r.updated_at),...(topicBusinessTerminal(r.topic_business_state)&&r.completed_at?{completedAt:String(r.completed_at)}:{})};
  }
  readReviewResult(itemId: string, topicId: string, auth: TopicAuthority): string | undefined {
    if (!this.canReadWorkItemEvidence(itemId, topicId, auth)) return;
    const row = this.workRow(itemId, topicId, auth);
    if (!row.topic_review_evidence) return;
    const evidence = JSON.parse(row.topic_review_evidence);
    if (typeof evidence === "string") return evidence;
    return typeof evidence?.summary === "string"
      ? evidence.summary
      : typeof evidence?.review === "string"
        ? evidence.review
        : undefined;
  }
  /** True only for a committed follow-up action belonging to this exact visible item. */
  hasFollowUpHistory(itemId:string,topicId:string,auth:TopicAuthority):boolean {
    if(!this.canReadWorkItemEvidence(itemId,topicId,auth))return false;
    return Boolean(this.row("SELECT 1 FROM assistant_message_bindings WHERE scope_id=? AND item_id=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND status='committed' AND intent IN ('schedule_follow_up','cancel_follow_up') LIMIT 1",
      auth.scopeId,itemId,auth.principalId,auth.authorityVersion,auth.contextFingerprint));
  }

  updateWorkFollowUp(input: {
    itemId: string;
    topicId: string;
    expectedRevision: number;
    expectedSpecRevision: number;
    nextFollowUpAt: string | null;
    sourceKey: string;
    actionKey: string;
    auth: TopicAuthority;
  }): TopicWorkItem {
    return this.transaction(() => {
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      assert(this.canReadWorkItemEvidence(r.id, input.topicId, input.auth), "无权设置事项后续安排");
      assert(!topicBusinessTerminal(r.topic_business_state), "已结束事项不能新设跟进");
      const next = input.nextFollowUpAt === null ? null : new Date(input.nextFollowUpAt).toISOString();
      const action = this.commitAction({
        scopeId: input.auth.scopeId,
        topicId: input.topicId,
        itemId: r.id,
        sourceKey: input.sourceKey,
        actionKey: input.actionKey,
        intent: "schedule_follow_up",
        targetRef: r.id,
        payload: { expectedRevision: input.expectedRevision, nextFollowUpAt: next },
        expectedSpecRevision: input.expectedSpecRevision,
        auth: input.auth,
      });
      if (action.status === "committed") return this.mapWork(r);
      assert(
        action.status === "prepared" &&
          r.revision === input.expectedRevision &&
          r.spec_revision === input.expectedSpecRevision,
        "事项已更新，请重新确认",
      );
      this.run(
        "UPDATE assistant_work_items SET next_follow_up_at=?,revision=revision+1,updated_at=? WHERE id=?",
        next,
        stamp(),
        r.id,
      );
      this.settleAction(action.id, "committed", { nextFollowUpAt: next });
      return this.mapWork(this.workRow(r.id, input.topicId, input.auth));
    });
  }
  recordWorkProgress(input: {
    itemId: string;
    topicId: string;
    expectedRevision: number;
    expectedSpecRevision: number;
    summary: string;
    nextAction?: string;
    sourceKey: string;
    actionKey: string;
    auth: TopicAuthority;
  }): TopicWorkItem {
    return this.transaction(() => {
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      assert(this.canReadWorkItemEvidence(r.id, input.topicId, input.auth), "无权记录事项进展");
      assert(input.summary.trim().length > 0 && input.summary.length <= 2000, "进展摘要为空或过长");
      const a = this.commitAction({
        scopeId: input.auth.scopeId,
        topicId: input.topicId,
        itemId: r.id,
        sourceKey: input.sourceKey,
        actionKey: input.actionKey,
        intent: "record_progress",
        targetRef: r.id,
        payload: {
          expectedRevision: input.expectedRevision,
          summary: input.summary,
          nextAction: input.nextAction ?? null,
        },
        expectedSpecRevision: input.expectedSpecRevision,
        auth: input.auth,
      });
      if (a.status === "committed") return this.mapWork(r);
      assert(
        a.status === "prepared" &&
          r.revision === input.expectedRevision &&
          r.spec_revision === input.expectedSpecRevision,
        "事项已更新，请重新确认",
      );
      const now = stamp(),
        logId = key("wlog");
      this.run(
        "INSERT INTO assistant_work_item_logs(id,work_item_id,actor,event_type,summary,source_ref_json,created_at) VALUES(?,?,'assistant','progress',?,?,?)",
        logId,
        r.id,
        input.summary.trim(),
        JSON.stringify({ actionId: a.id }),
        now,
      );
      this.run(
        "UPDATE assistant_work_items SET next_action=?,revision=revision+1,updated_at=? WHERE id=?",
        input.nextAction?.slice(0, 1000) ?? r.next_action,
        now,
        r.id,
      );
      this.refreshWorkSearch?.(r.id);
      this.settleAction(a.id, "committed", { logId });
      return this.mapWork(this.workRow(r.id, input.topicId, input.auth));
    });
  }
  cancelFutureFollowUp(input: {
    topicId: string;
    itemId: string;
    expectedRevision: number;
    expectedSpecRevision: number;
    sourceKey: string;
    actionKey: string;
    auth: TopicAuthority;
  }): TopicWorkItem {
    return this.transaction(() => {
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      const action = this.commitAction({
        scopeId: input.auth.scopeId,
        topicId: input.topicId,
        itemId: input.itemId,
        sourceKey: input.sourceKey,
        actionKey: input.actionKey,
        intent: "cancel_follow_up",
        targetRef: input.itemId,
        payload: { expectedRevision: input.expectedRevision },
        expectedSpecRevision: input.expectedSpecRevision,
        auth: input.auth,
      });
      if (action.status === "committed") return this.mapWork(r);
      assert(
        action.status === "prepared" &&
          r.revision === input.expectedRevision &&
          r.spec_revision === input.expectedSpecRevision,
        "事项已更新，请重新确认",
      );
      this.run(
        "UPDATE assistant_work_items SET next_follow_up_at=NULL,revision=revision+1,updated_at=? WHERE id=?",
        stamp(),
        r.id,
      );
      this.settleAction(action.id, "committed", { cancelled: true });
      return this.mapWork(this.workRow(r.id, input.topicId, input.auth));
    });
  }
  moveWorkItem(input: {
    itemId: string;
    topicId: string;
    toTopicId: string;
    expectedSpecRevision: number;
    expectedRevision?: number;
    sourceKey: string;
    actionKey: string;
    auth: TopicAuthority;
  }): TopicWorkItem {
    return this.transaction(() => {
      const destination = this.topicRow(input.toTopicId, input.auth);
      assert(
        destination.lifecycle === "open" &&
          destination.scope_id === input.auth.scopeId &&
          destination.creator_principal_id === input.auth.principalId &&
          destination.summary_fingerprint === input.auth.contextFingerprint,
        "目标话题无权或未打开",
      );
      const existing = this.row(
        "SELECT * FROM assistant_message_bindings WHERE scope_id=? AND source_key=? AND action_key=?",
        input.auth.scopeId,
        input.sourceKey,
        input.actionKey,
      );
      if (existing?.status === "committed") {
        assert(
          existing.intent === "move_work" &&
            existing.item_id === input.itemId &&
            existing.target_ref === input.toTopicId &&
            existing.topic_id === input.topicId &&
            existing.expected_spec_revision === input.expectedSpecRevision &&
            existing.principal_id === input.auth.principalId &&
            existing.authority_version === input.auth.authorityVersion &&
            existing.context_fingerprint === input.auth.contextFingerprint,
          "动作冲突",
        );
        return this.mapWork(this.workRow(input.itemId, input.toTopicId, input.auth));
      }
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      assert(
        r.spec_revision === input.expectedSpecRevision &&
          (input.expectedRevision === undefined || r.revision === input.expectedRevision),
        "事项目标已更新",
      );
      assert(
        !r.parent_id && !this.row("SELECT id FROM assistant_work_items WHERE parent_id=?", r.id),
        "有父子关联的事项需要明确处理关联后才能移动",
      );
      const action = this.commitAction({
        scopeId: input.auth.scopeId,
        topicId: input.topicId,
        itemId: input.itemId,
        sourceKey: input.sourceKey,
        actionKey: input.actionKey,
        intent: "move_work",
        targetRef: input.toTopicId,
        payload: { toTopicId: input.toTopicId },
        expectedSpecRevision: input.expectedSpecRevision,
        auth: input.auth,
      });
      assert(action.status === "prepared", "动作未确认");
      this.run(
        "UPDATE assistant_work_items SET topic_id=?,revision=revision+1,updated_at=? WHERE id=?",
        input.toTopicId,
        stamp(),
        r.id,
      );
      this.settleAction(action.id, "committed", { topicId: input.toTopicId });
      return this.mapWork(this.workRow(input.itemId, input.toTopicId, input.auth));
    });
  }
  catalog(
    scopeId: string,
    auth: TopicAuthority,
    verifyLive?: (auth: TopicAuthority) => boolean,
  ): TopicCatalogEntry[] {
    return this.listTopics(scopeId, auth).map((topic) => ({
      topic,
      items: this.listWorkItems(topic.id, auth),
      ...(verifyLive ? { sharedSummaries: this.listTopicSharedSummaries(topic.id, auth, verifyLive) } : {}),
    }));
  }
  mutateWorkItem(input: {
    desktopDelivery?: Omit<DesktopRevisionDelivery, "state" | "busMessageId">;
    /** Host proof of a fresh human message, never model-supplied. */
    userChange?:{scopeId:string;principalId:string;sourceRef:string};
    itemId: string;
    topicId: string;
    expectedSpecRevision: number;
    objective: string;
    auth: TopicAuthority;
    sourceKey: string;
    actionKey: string;
  }): TopicWorkItem {
    return this.transaction(() => {
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      const a = this.commitAction({
        ...input,
        scopeId: input.auth.scopeId,
        intent: "revise_work",
        targetRef: input.itemId,
        payload: input.objective,
      });
      if (a.status === "committed") return this.mapWork(r); // a prior receipt is read-only, even after migration
      assert(r.topic_business_state !== "legacy_closed", "历史已关闭的事项不能修改目标。");
      assert(a.status === "prepared", "动作未确认");
      assert(r.spec_revision === input.expectedSpecRevision, "事项目标已更新，请重新确认");
      const userChange=!!input.desktopDelivery||!!(input.userChange&&input.userChange.scopeId===input.auth.scopeId&&
        input.userChange.principalId===input.auth.principalId&&input.userChange.sourceRef.trim());
      const held=this.ownerReviewObligation(input.itemId,input.topicId,input.auth);
      if(r.topic_business_state==="cancelled"||held){
        assert(userChange,"取消或人工验收中的事项，须原用户明确的新请求才能修订目标。");
        if(held){
          assert(input.sourceKey!==held.row.source_key,"同一原请求不能自行取消刚登记的人工验收要求；须原用户另行明确新目标。");
          assert(input.objective.trim()!==String(r.objective).trim(),"人工验收要求仍有效；同目标不能通过修订绕过，须用户明确撤销人工验收。");
        }
        if(r.topic_business_state==="cancelled"){
          const cancelled=this.row(`SELECT source_key FROM assistant_message_bindings WHERE scope_id=? AND item_id=? AND expected_spec_revision=?
            AND intent='review_work' AND status='committed' AND json_extract(receipt_json,'$.state')='cancelled' ORDER BY rowid DESC LIMIT 1`,input.auth.scopeId,input.itemId,r.spec_revision);
          assert(!cancelled||cancelled.source_key!==input.sourceKey,"原取消请求不能自行重新开始，须原用户另行明确新请求。");
        }
      }
      if (input.desktopDelivery) {
        assert(input.sourceKey.startsWith("desktop:") && input.actionKey === "revise" &&
          input.desktopDelivery.threadId && input.desktopDelivery.target.id, "缺少原桌面修改的授权目标");
        assert(r.revision === input.desktopDelivery.expectedRevision, "事项状态已更新，请重新确认");
      }
      this.run(
        "UPDATE assistant_work_items SET objective=?,spec_revision=spec_revision+1,topic_business_state='open',topic_review_evidence=NULL,topic_rework_fence_json=NULL,revision=revision+1,updated_at=?,status='active',completed_at=NULL WHERE id=? AND spec_revision=?",
        input.objective,
        stamp(),
        input.itemId,
        input.expectedSpecRevision,
      );
      this.refreshWorkSearch?.(input.itemId);
      this.settleAction(a.id, "committed", { specRevision: input.expectedSpecRevision + 1,
        ...(input.userChange?{userChange:input.userChange}:{}),
        ...(input.desktopDelivery?{desktopDelivery:{...input.desktopDelivery,state:"pending"}}:{}) });
      return this.mapWork(this.workRow(input.itemId, input.topicId, input.auth));
    });
  }
  private mapAction(r: Row): TopicAction {
    return {
      id: r.id,
      sourceKey: r.source_key,
      actionKey: r.action_key,
      topicId: r.topic_id,
      ...(r.item_id ? { itemId: r.item_id } : {}),
      intent: r.intent,
      targetRef: r.target_ref,
      status: r.status,
      payloadHash: r.payload_hash,
      ...(r.expected_spec_revision !== null ? { expectedSpecRevision: r.expected_spec_revision } : {}),
      ...(r.receipt_json ? { receipt: JSON.parse(r.receipt_json) } : {}),
    };
  }
  /** Completion of the objective CAS and the exact native delivery may sit in different durable databases.
   * Re-read just this currently verified actor's pending UI commands; no other source or authority is adopted. */
  pendingDesktopRevisions(auth:TopicAuthority):TopicAction[] {
    this.verify(auth,auth.scopeId);
    return this.rows(`SELECT * FROM assistant_message_bindings WHERE scope_id=? AND principal_id=? AND authority_version=?
      AND context_fingerprint=? AND intent='revise_work' AND action_key='revise' AND status='committed'
      AND json_extract(receipt_json,'$.desktopDelivery.state')='pending' ORDER BY created_at,id`,
      auth.scopeId,auth.principalId,auth.authorityVersion,auth.contextFingerprint).map(r=>this.mapAction(r));
  }
  finishDesktopRevision(action:TopicAction,auth:TopicAuthority,state:"registered"|"superseded",busMessageId?:string):void {
    this.transaction(()=>{
      const current=this.findActionForSource(auth.scopeId,action.sourceKey,action.actionKey,auth);
      if(!current || current.id!==action.id || current.intent!=="revise_work" || current.status!=="committed")return;
      const receipt=current.receipt as {specRevision?:number;desktopDelivery?:DesktopRevisionDelivery}|undefined;
      if(!receipt?.desktopDelivery || receipt.desktopDelivery.state!=="pending")return;
      this.run("UPDATE assistant_message_bindings SET receipt_json=?,updated_at=? WHERE id=?",JSON.stringify({...receipt,
        desktopDelivery:{...receipt.desktopDelivery,state,...(busMessageId?{busMessageId}:{})}}),stamp(),action.id);
    });
  }
  /** Trusted UI/controller retry lookup. This does not authorize any native effect;
   * the caller must revalidate exact payload, target, revision and current authority. */
  findActionForSource(
    scopeId: string,
    sourceKey: string,
    actionKey: string,
    auth: TopicAuthority,
  ): TopicAction | undefined {
    try {
      this.verify(auth, scopeId);
      const row = this.row(
        "SELECT * FROM assistant_message_bindings WHERE scope_id=? AND source_key=? AND action_key=? AND principal_id=? AND authority_version=? AND context_fingerprint=?",
        scopeId,
        sourceKey,
        actionKey,
        auth.principalId,
        auth.authorityVersion,
        auth.contextFingerprint,
      );
      return row ? this.mapAction(row) : undefined;
    } catch {
      return;
    }
  }
  commitAction(input: TopicActionInput): TopicAction {
    return this.transaction(() => {
      const t = this.topicRow(input.topicId, input.auth);
      assert(t.scope_id === input.scopeId, "跨范围动作");
      if (input.itemId) this.workRow(input.itemId, input.topicId, input.auth);
      const payloadHash = canonicalHash(input.payload);
      const old = this.row(
        "SELECT * FROM assistant_message_bindings WHERE scope_id=? AND source_key=? AND action_key=?",
        input.scopeId,
        input.sourceKey,
        input.actionKey,
      );
      if (old) {
        assert(
          old.topic_id === input.topicId &&
            old.item_id === (input.itemId ?? null) &&
            old.intent === input.intent &&
            old.target_ref === input.targetRef &&
            old.payload_hash === payloadHash &&
            old.principal_id === input.auth.principalId &&
            old.authority_version === input.auth.authorityVersion &&
            old.context_fingerprint === input.auth.contextFingerprint &&
            old.expected_spec_revision === (input.expectedSpecRevision ?? null),
          "逻辑动作标识冲突，需重新核对目标",
        );
        return this.mapAction(old);
      }
      const id = key("action"),
        now = stamp();
      this.run(
        "INSERT INTO assistant_message_bindings(id,scope_id,topic_id,item_id,source_key,action_key,intent,target_ref,payload_hash,principal_id,authority_version,context_fingerprint,expected_spec_revision,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'prepared',?,?)",
        id,
        input.scopeId,
        input.topicId,
        input.itemId ?? null,
        input.sourceKey,
        input.actionKey,
        input.intent,
        input.targetRef,
        payloadHash,
        input.auth.principalId,
        input.auth.authorityVersion,
        input.auth.contextFingerprint,
        input.expectedSpecRevision ?? null,
        now,
        now,
      );
      return this.mapAction(this.row("SELECT * FROM assistant_message_bindings WHERE id=?", id)!);
    });
  }
  isActionAuthorized(id: string, auth: TopicAuthority): boolean {
    try {
      const r = this.row("SELECT * FROM assistant_message_bindings WHERE id=?", id);
      if (
        !r ||
        r.scope_id !== auth.scopeId ||
        r.principal_id !== auth.principalId ||
        r.authority_version !== auth.authorityVersion ||
        r.context_fingerprint !== auth.contextFingerprint ||
        r.status !== "prepared"
      )
        return false;
      this.topicRow(r.topic_id, auth);
      if (r.item_id) {
        const w = this.workRow(r.item_id, r.topic_id, auth);
        if (r.expected_spec_revision !== null && w.spec_revision !== r.expected_spec_revision) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  settleAction(id: string, status: Exclude<TopicActionState, "prepared">, receipt: unknown): TopicAction {
    return this.transaction(() => {
      const old = this.row("SELECT * FROM assistant_message_bindings WHERE id=?", id);
      assert(old, "动作不存在");
      const serialized = JSON.stringify(receipt ?? null);
      if (old.status === "committed" || old.status === "cancelled" || old.status === "rejected") {
        assert(
          old.status === status &&
            canonicalHash(JSON.parse(old.receipt_json ?? "null")) === canonicalHash(receipt ?? null),
          "终态动作回执冲突",
        );
        return this.mapAction(old);
      }
      this.run(
        "UPDATE assistant_message_bindings SET status=?,receipt_json=?,updated_at=? WHERE id=?",
        status,
        serialized,
        stamp(),
        id,
      );
      return this.mapAction(this.row("SELECT * FROM assistant_message_bindings WHERE id=?", id)!);
    });
  }
  subscribeReply(input: {
    topicId: string;
    itemId: string;
    requestRef: string;
    address: TopicReplyAddress;
    auth: TopicAuthority;
  }): TopicReplySubscription {
    return this.transaction(() => {
      this.workRow(input.itemId, input.topicId, input.auth);
      const scope = this.row("SELECT * FROM assistant_conversation_scopes WHERE id=?", input.auth.scopeId)!;
      assert(
        scope.platform === input.address.platform &&
          scope.channel_id === input.address.channelId &&
          scope.chat_id === input.address.chatId &&
          scope.thread_key === input.address.threadKey,
        "回报地址越过原授权范围",
      );
      const existing = this.row(
        "SELECT * FROM assistant_reply_subscriptions WHERE item_id=? AND request_ref=? AND scope_id=? AND principal_id=?",
        input.itemId,
        input.requestRef,
        input.auth.scopeId,
        input.auth.principalId,
      );
      if (existing) {
        assert(
          existing.topic_id === input.topicId &&
            canonicalHash(JSON.parse(existing.address_json)) === canonicalHash(input.address) &&
            existing.authority_version === input.auth.authorityVersion &&
            existing.context_fingerprint === input.auth.contextFingerprint,
          "原回报订阅冲突",
        );
        return this.mapReply(existing);
      }
      const id = key("reply");
      this.run(
        "INSERT INTO assistant_reply_subscriptions(id,topic_id,item_id,request_ref,scope_id,address_json,principal_id,authority_version,context_fingerprint,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        id,
        input.topicId,
        input.itemId,
        input.requestRef,
        input.auth.scopeId,
        JSON.stringify(input.address),
        input.auth.principalId,
        input.auth.authorityVersion,
        input.auth.contextFingerprint,
        stamp(),
      );
      return this.mapReply(this.row("SELECT * FROM assistant_reply_subscriptions WHERE id=?", id)!);
    });
  }
  private mapReply(r: Row): TopicReplySubscription {
    return {
      id: r.id,
      topicId: r.topic_id,
      itemId: r.item_id,
      requestRef: r.request_ref,
      scopeId: r.scope_id,
      address: JSON.parse(r.address_json),
      principalId: r.principal_id,
      authorityVersion: r.authority_version,
      contextFingerprint: r.context_fingerprint,
      status: r.status,
      createdAt: r.created_at,
    };
  }
  /** Host-only candidates for a scheduler, never pass directly to a model or route without
   * freshly checking current principal/scope/permission and getReplySubscription(). */
  candidateReplySubscriptions(itemId: string): TopicReplySubscription[] {
    return this.rows(
      "SELECT * FROM assistant_reply_subscriptions WHERE item_id=? AND status='active' ORDER BY created_at,id",
      itemId,
    ).map((r) => this.mapReply(r));
  }
  listReplySubscriptions(itemId: string, topicId: string, auth: TopicAuthority): TopicReplySubscription[] {
    this.workRow(itemId, topicId, auth);
    return this.rows(
      "SELECT * FROM assistant_reply_subscriptions WHERE item_id=? AND scope_id=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND status='active'",
      itemId,
      auth.scopeId,
      auth.principalId,
      auth.authorityVersion,
      auth.contextFingerprint,
    ).map((r) => this.mapReply(r));
  }
  getReplySubscription(id: string, auth: TopicAuthority): TopicReplySubscription {
    const r = this.row("SELECT * FROM assistant_reply_subscriptions WHERE id=?", id);
    assert(
      r &&
        r.status === "active" &&
        r.scope_id === auth.scopeId &&
        r.principal_id === auth.principalId &&
        r.authority_version === auth.authorityVersion &&
        r.context_fingerprint === auth.contextFingerprint,
      "回报订阅授权失效",
    );
    this.topicRow(r.topic_id, auth);
    const item = this.row("SELECT topic_id FROM assistant_work_items WHERE id=?", r.item_id);
    assert(item?.topic_id, "原事项不存在");
    this.workRow(r.item_id, item.topic_id, auth);
    return this.mapReply(r);
  }
  /** Durable before the native result. Replaying a logical direct effect must
   * never silently bind it to another physical run or change its review. */
  /** The body itself is an executor. Before substantive tool work, persist the
   * exact authorized item, revision and native run, not a predicted result. */
  beginDirectWork(input:TopicDirectWorkStart):{executionKey:string;state:"running"} {
    return this.transaction(()=>{
      const item=this.getCurrentWorkItem(input.itemId,input.auth);
      assert(item&&item.topicId===input.topicId&&item.specRevision===input.specRevision,"原事项或目标版本已改变");
      assert(input.runId&&input.threadId&&input.sourceKey&&input.actionKey,"缺少直接工作原生绑定");
      const executionKey=topicDirectExecutionKey(item.id,input.runId,item.specRevision);
      const a=this.commitAction({sourceKey:input.sourceKey,actionKey:input.actionKey,scopeId:input.auth.scopeId,topicId:item.topicId,
        itemId:item.id,targetRef:item.id,intent:"direct_begin",payload:{itemId:item.id},expectedSpecRevision:item.specRevision,auth:input.auth});
      if(a.status==="committed"){
        const row=this.row("SELECT prepared_context_json FROM assistant_message_bindings WHERE id=?",a.id);
        const prior=row?.prepared_context_json?JSON.parse(row.prepared_context_json) as TopicDirectWorkStart:undefined;
        assert(prior?.threadId===input.threadId&&prior.runId===input.runId,"原直接工作已经绑定另一原生回合，请核对原结果");
        const fact=this.readExecutionFacts(item.id,item.topicId,input.auth).find(f=>f.executionKey===executionKey);
        assert(fact?.state==="running","原直接工作已结束或待核对，不得重新启动");
        return {executionKey,state:"running"};
      }
      assert(a.status==="prepared","原直接工作动作待核对");
      assert(["open","changes_requested","awaiting_review"].includes(item.businessState),"原事项已经关闭；有新要求先修订原事项");
      // This is a new exact, authorized native round. Its own action receipts
      // fence replay. A previous unknown attempt remains visible evidence;
      // it does not prevent another independent check or intentional action.
      this.registerExecution({executionKey,itemId:item.id,topicId:item.topicId,specRevision:item.specRevision,
        attempt:input.runId,auth:input.auth,execution:{key:executionKey,status:"running",threadId:input.threadId,sourceThreadId:input.threadId},
        preserveUncertainPrior:true});
      this.recordExecution({executionKey,itemId:item.id,topicId:item.topicId,specRevision:item.specRevision,
        attempt:input.runId,state:"running",auth:input.auth});
      this.run("UPDATE assistant_message_bindings SET prepared_context_json=? WHERE id=?",JSON.stringify(input),a.id);
      this.settleAction(a.id,"committed",{executionKey,threadId:input.threadId,runId:input.runId,state:"running"});
      return {executionKey,state:"running"};
    });
  }

  pendingDirectWorkStarts():TopicDirectWorkStart[]{
    return this.rows(`SELECT a.prepared_context_json FROM assistant_message_bindings a JOIN assistant_executions e
      ON e.execution_key=json_extract(a.receipt_json,'$.executionKey') WHERE a.intent='direct_begin' AND a.status='committed'
      AND a.prepared_context_json IS NOT NULL AND e.topic_execution_state IN ('queued','running')`)
      .map(r=>JSON.parse(r.prepared_context_json));
  }

  finishUncompletedDirectWork(input:TopicDirectWorkStart,state:"failed"|"interrupted"|"unknown",reason:string):void{
    const executionKey=topicDirectExecutionKey(input.itemId,input.runId,input.specRevision);
    const current=this.getCurrentWorkItem(input.itemId,input.auth);
    if(!current||current.topicId!==input.topicId)return;
    const fact=this.readExecutionFacts(input.itemId,input.topicId,input.auth).find(f=>f.executionKey===executionKey);
    if(!fact||!["queued","running"].includes(fact.state))return;
    this.recordExecution({executionKey,itemId:input.itemId,topicId:input.topicId,specRevision:input.specRevision,
      attempt:input.runId,state,auth:input.auth,receipt:{threadId:input.threadId,runId:input.runId,reason}});
  }

  prepareDirectWork(input: TopicDirectWorkIntent): void {
    return this.transaction(() => {
      assert(this.isActionAuthorized(input.actionId, input.auth), "直接工作授权或目标版本变更");
      const row = this.row("SELECT * FROM assistant_message_bindings WHERE id=?", input.actionId)!;
      assert(
        row.intent === "direct_completion" &&
          row.item_id === input.itemId &&
          row.topic_id === input.topicId &&
          row.expected_spec_revision === input.specRevision &&
          input.runId &&
          input.threadId,
        "直接工作原生绑定不匹配",
      );
      if (row.prepared_context_json) {
        const prior = JSON.parse(row.prepared_context_json) as TopicDirectWorkIntent;
        const original = { ...prior, review: undefined },
          proposed = { ...input, review: undefined };
        assert(
          canonicalHash(original) === canonicalHash(proposed),
          "旧直接工作已经绑定原生回合，先核对原结果",
        );
        if (prior.review)
          assert(
            !input.review || canonicalHash(prior.review) === canonicalHash(input.review),
            "原验收意图冲突",
          );
        if (!input.review || prior.review) return;
      }
      this.run(
        "UPDATE assistant_message_bindings SET prepared_context_json=?,updated_at=? WHERE id=? AND status='prepared'",
        JSON.stringify(input),
        stamp(),
        input.actionId,
      );
    });
  }
  pendingDirectWork(): TopicDirectWorkIntent[] {
    return this.rows(
      "SELECT prepared_context_json FROM assistant_message_bindings WHERE intent='direct_completion' AND status='prepared' AND prepared_context_json IS NOT NULL",
    ).map((r) => JSON.parse(r.prepared_context_json));
  }
  /** Host confirms exact durable native Main run and final answer IDs. One transaction
   * records fact, action receipt and optional original explicit review. No inference from text alone. */
  finishDirectWork(
    actionId: string,
    proof: { threadId: string; runId: string; answerIds: string[] },
    auth: TopicAuthority,
    prepareOrphan?: (input:{itemId:string;topicId:string;specRevision:number;auth:TopicAuthority;originalSourceKey:string})=>void,
  ): TopicWorkItem {
    return this.transaction(() => {
      const row = this.row("SELECT * FROM assistant_message_bindings WHERE id=?", actionId);
      assert(row && row.intent === "direct_completion", "直接工作意图不存在");
      if (row.status === "committed") {
        const received = JSON.parse(row.receipt_json ?? "null");
        assert(
          received?.threadId === proof.threadId &&
            received?.runId === proof.runId &&
            canonicalHash(received.answerIds) === canonicalHash(proof.answerIds),
          "真实回执与已提交结果冲突",
        );
        const current = this.getCurrentWorkItem(row.item_id, auth);
        assert(current, "事项授权已变更");
        return current;
      }
      this.verify(auth, row.scope_id);
      assert(
        row.status === "prepared" &&
          row.principal_id === auth.principalId &&
          row.authority_version === auth.authorityVersion &&
          row.context_fingerprint === auth.contextFingerprint &&
          row.prepared_context_json,
        "直接工作仍待核对",
      );
      const direct = JSON.parse(row.prepared_context_json) as TopicDirectWorkIntent;
      assert(
        direct.threadId === proof.threadId &&
          direct.runId === proof.runId &&
          proof.answerIds.length > 0 &&
          direct.auth.contextFingerprint === auth.contextFingerprint,
        "无法核验本体原生实际结果",
      );
      const current = this.getCurrentWorkItem(direct.itemId, auth);
      assert(current && current.specRevision === direct.specRevision, "直接工作目标已变更");
      const key = topicDirectExecutionKey(current.id,direct.runId,direct.specRevision);
      const executed = { ...proof, evidence: direct.evidence };
      this.registerExecution({
        executionKey: key,
        itemId: current.id,
        topicId: current.topicId,
        specRevision: current.specRevision,
        attempt: direct.runId,
        auth,
        execution: { key, status: "completed", sourceThreadId: direct.threadId },
      });
      this.recordExecution({
        executionKey: key,
        itemId: current.id,
        topicId: current.topicId,
        specRevision: current.specRevision,
        attempt: direct.runId,
        auth,
        state: "succeeded",
        receipt: executed,
      });
      this.settleAction(actionId, "committed", executed);
      const after=this.workRow(current.id,current.topicId,auth);
      // The native success is not conditional on the model's optional business
      // decision. A sibling may still be active, or a human review may now be
      // required. Keep the real receipt even if the nested review cannot commit.
      if(direct.review){
        let committed=false;
        if(after.topic_business_state==="awaiting_review"&&this.freshSuccessfulRework(after)&&
          topicExecutionReadyForReview(this.liveExecutionFacts(current.id),current.specRevision)&&!this.hasPendingOwnerReview(current.id,current.topicId,auth)){
          try{
            this.reviewWorkItem({itemId:current.id,topicId:current.topicId,expectedSpecRevision:current.specRevision,state:"accepted",
              evidence:{review:direct.review.evidence,execution:executed},auth,sourceKey:direct.review.sourceKey,actionKey:direct.review.actionKey});
            committed=true;
          }catch{/* reviewWorkItem has its own savepoint: retain the proven native fact, not an inferred verdict. */}
        }
        if(!committed)this.run("UPDATE assistant_message_bindings SET receipt_json=? WHERE id=?",JSON.stringify({...executed,reviewNotCommitted:true}),actionId);
      }
      const binding={itemId:current.id,topicId:current.topicId,specRevision:current.specRevision,auth,originalSourceKey:String(row.source_key)};
      const latest=this.getCurrentWorkItem(current.id,auth);
      if(latest?.businessState==="awaiting_review"&&!this.hasPendingOwnerReview(current.id,current.topicId,auth)){
        const facts=this.readExecutionFacts(current.id,current.topicId,auth).filter(f=>!f.superseded&&f.specRevision===current.specRevision);
        if(facts.length===1&&facts[0]?.executionKey===key)this.prepareMainReviewWake(binding);
        // A mixed execution needs exact native consumption of all other reports,
        // which only the host (not this store) may prove. Keep the existing
        // durable outbox atomic with this direct completion where it qualifies.
        else prepareOrphan?.(binding);
      }
      this.run("UPDATE assistant_message_bindings SET prepared_context_json=NULL WHERE id=?", actionId);
      return this.getCurrentWorkItem(current.id, auth)!;
    });
  }
  /** A new result awaiting Main review is durable in the existing business action
   * ledger. Do not scan/backfill old completed items and do not infer acceptance.
   * A second event for the same exact execution set reuses the first obligation. */
  prepareMainReviewWake(input:{itemId:string;topicId:string;specRevision:number;auth:TopicAuthority;originalSourceKey:string;manual?:{previousActionId:string;commandId:string;expectedRevision:number}}):TopicMainReviewWake|undefined{
    return this.transaction(()=>{
      const item=this.getCurrentWorkItem(input.itemId,input.auth);
      if(!item||item.topicId!==input.topicId||item.specRevision!==input.specRevision||item.businessState!=="awaiting_review")return;
      if(this.hasPendingOwnerReview(item.id,item.topicId,input.auth))return;
      const allFacts=this.readExecutionFacts(item.id,item.topicId,input.auth);
      if(!topicExecutionReadyForReview(allFacts,item.specRevision)||!this.freshSuccessfulRework(this.workRow(item.id,item.topicId,input.auth)))return;
      const facts=allFacts.filter(f=>!f.superseded&&f.specRevision===item.specRevision)
        .sort((a,b)=>a.executionKey.localeCompare(b.executionKey));
      const executionKeys=facts.map(f=>f.executionKey);
      const waiver=(this as MoriTopicStore & {ownerReviewWaiverId?:(itemId:string,topicId:string,auth:TopicAuthority)=>string|undefined}).ownerReviewWaiverId?.(item.id,item.topicId,input.auth);
      const identity=[input.auth.scopeId,item.id,item.specRevision,executionKeys,...(waiver?[waiver]:[])];
      const sourceKey=input.manual
        ?"main-review-manual:"+canonicalHash([...identity,input.manual.previousActionId,input.manual.commandId])
        :"main-review:"+canonicalHash(identity);
      const actionKey="verify_results";
      const prior=this.findActionForSource(input.auth.scopeId,sourceKey,actionKey,input.auth);
      if(prior)return this.mainReviewWake(prior.id,input.auth);
      if(input.manual){
        const previous=this.latestMainReviewWake(item.id,item.topicId,input.auth);
        assert(previous?.actionId===input.manual.previousActionId && previous.outcome && previous.outcome!=="settled" &&
          item.revision===input.manual.expectedRevision && this.sameMainReviewEvidence(previous,input.auth),"原验收或事项目标已变化。");
      }
      // The immutable evidence cites true persisted execution receipts; result text
      // is data for Main, never a programmatically generated business decision.
      const snapshot={topicId:item.topicId,itemId:item.id,revision:item.revision,specRevision:item.specRevision,title:item.title.slice(0,2000),objective:item.objective.slice(0,16000),
        evidenceTruncated:item.objective.length>16000,executions:facts.map(f=>({...f,receipt:JSON.stringify(f.receipt??null),
          superseded:undefined}))};
      const receiptLimit=Math.max(500,Math.min(12000,Math.floor(30000/facts.length)));
      for(const f of snapshot.executions)if(f.receipt.length>receiptLimit){f.receipt=f.receipt.slice(0,receiptLimit);snapshot.evidenceTruncated=true;}
      let body=JSON.stringify(snapshot);
      // Preserve a valid bounded evidence envelope. If the original objective or
      // any receipt cannot fit, the Main must not infer a complete verification.
      if(body.length>60000)body=JSON.stringify({...snapshot,evidenceTruncated:true,executions:snapshot.executions.slice(0,24).map(f=>({...f,receipt:f.receipt.slice(0,500)}))});
      if(body.length>60000)body=JSON.stringify({topicId:item.topicId,itemId:item.id,revision:item.revision,specRevision:item.specRevision,title:item.title.slice(0,1000),
        objective:item.objective.slice(0,8000),evidenceTruncated:true,executions:[]});
      const a=this.commitAction({sourceKey,actionKey,scopeId:input.auth.scopeId,topicId:item.topicId,itemId:item.id,intent:"main_review_wake",
        targetRef:item.id,expectedSpecRevision:item.specRevision,payload:{executionKeys,body},auth:input.auth});
      const {manual,...binding}=input;
      const wake:TopicMainReviewWake={...binding,actionId:a.id,sourceKey,actionKey,executionKeys,body,
        evidenceFingerprint:canonicalHash(facts),...(manual?{retryOf:manual.previousActionId}:{})};
      this.run("UPDATE assistant_message_bindings SET prepared_context_json=? WHERE id=? AND status='prepared'",JSON.stringify(wake),a.id);
      return wake;
    });
  }
  mainReviewWake(id:string,auth:TopicAuthority):TopicMainReviewWake|undefined{
    const r=this.row("SELECT * FROM assistant_message_bindings WHERE id=? AND intent='main_review_wake' AND status IN ('prepared','committed')",id);
    if(!r||!r.prepared_context_json||r.scope_id!==auth.scopeId||r.principal_id!==auth.principalId||
       r.authority_version!==auth.authorityVersion||r.context_fingerprint!==auth.contextFingerprint)return;
    const wake=JSON.parse(r.prepared_context_json) as TopicMainReviewWake;
    const item=this.getCurrentWorkItem(wake.itemId,auth);
    if(!item||item.topicId!==wake.topicId||item.specRevision!==wake.specRevision)return;
    return wake;
  }
  private sameMainReviewEvidence(wake:TopicMainReviewWake,auth:TopicAuthority):boolean{
    const allFacts=this.readExecutionFacts(wake.itemId,wake.topicId,auth);
    const facts=allFacts.filter(f=>!f.superseded&&f.specRevision===wake.specRevision)
      .sort((a,b)=>a.executionKey.localeCompare(b.executionKey));
    return topicExecutionReadyForReview(allFacts,wake.specRevision)&&this.freshSuccessfulRework(this.workRow(wake.itemId,wake.topicId,auth))&&
      canonicalHash(facts.map(f=>f.executionKey))===canonicalHash([...wake.executionKeys].sort())&&
      (!wake.evidenceFingerprint||wake.evidenceFingerprint===canonicalHash(facts));
  }
  isMainReviewDue(wake:TopicMainReviewWake):boolean{
    const current=this.mainReviewWake(wake.actionId,wake.auth);
    const item=this.getCurrentWorkItem(wake.itemId,wake.auth);
    return !!current&&!current.outcome&&!!item&&item.topicId===wake.topicId&&item.specRevision===wake.specRevision&&
      item.businessState==="awaiting_review"&&!this.hasPendingOwnerReview(item.id,item.topicId,wake.auth)&&this.sameMainReviewEvidence(current,wake.auth);
  }
  latestMainReviewWake(itemId:string,topicId:string,auth:TopicAuthority):TopicMainReviewWake|undefined{
    const item=this.getCurrentWorkItem(itemId,auth);
    if(!item||item.topicId!==topicId||!this.canReadWorkItemEvidence(itemId,topicId,auth))return;
    const row=this.row(`SELECT id FROM assistant_message_bindings WHERE intent='main_review_wake'
      AND scope_id=? AND item_id=? AND topic_id=? AND principal_id=? AND authority_version=? AND context_fingerprint=?
      AND expected_spec_revision=? AND status IN ('prepared','committed') ORDER BY created_at DESC,rowid DESC LIMIT 1`,
      auth.scopeId,itemId,topicId,auth.principalId,auth.authorityVersion,auth.contextFingerprint,item.specRevision);
    const wake=row&&this.mainReviewWake(row.id,auth);
    return wake&&this.sameMainReviewEvidence(wake,auth)?wake:undefined;
  }
  pendingMainReviewWakes():TopicMainReviewWake[]{
    return this.rows("SELECT prepared_context_json FROM assistant_message_bindings WHERE intent='main_review_wake' AND status='prepared' AND prepared_context_json IS NOT NULL ORDER BY created_at,id")
      .map(r=>JSON.parse(r.prepared_context_json));
  }
  /** Host-only lookup; callers revalidate the original scope before reading native receipts. */
  registeredMainReviewWakes():Array<{wake:TopicMainReviewWake;busMessageId:string}>{
    return this.rows("SELECT prepared_context_json,receipt_json FROM assistant_message_bindings WHERE intent='main_review_wake' AND status='committed' AND prepared_context_json IS NOT NULL ORDER BY created_at,id")
      .flatMap(r=>{
        const wake=JSON.parse(r.prepared_context_json) as TopicMainReviewWake;
        const receipt=JSON.parse(r.receipt_json??"null");
        return typeof receipt?.busMessageId==="string"&&!wake.outcome?[{wake,busMessageId:receipt.busMessageId}]:[];
      });
  }
  /** Persist before queue/native admission so every internal turn is excluded from public views, including streaming/crash. */
  bindMainReviewNative(wake:TopicMainReviewWake,native:NonNullable<TopicMainReviewWake["native"]>):void{
    const current=this.mainReviewWake(wake.actionId,wake.auth);
    assert(current&&this.isMainReviewDue(current)&&(!current.native||canonicalHash(current.native)===canonicalHash(native)),"原验收执行绑定已变化。");
    this.run("UPDATE assistant_message_bindings SET prepared_context_json=? WHERE id=?",JSON.stringify({...current,native}),wake.actionId);
  }
  recordMainReviewOutcome(wake:TopicMainReviewWake,outcome:NonNullable<TopicMainReviewWake["outcome"]>,native?:TopicMainReviewWake["native"]):void{
    const current=this.mainReviewWake(wake.actionId,wake.auth);
    if(!current)return;
    if(native&&current.native&&canonicalHash(native)!==canonicalHash(current.native))throw Error("原验收执行绑定已变化。");
    if(current.outcome && (current.outcome!=="unknown"||outcome==="unknown"))return;
    this.run("UPDATE assistant_message_bindings SET prepared_context_json=? WHERE id=?",JSON.stringify({...current,...(native?{native}:{}),outcome}),wake.actionId);
  }
  /** Local-only visibility filter on the host. No prompt or scope data leaves this method. */
  internalMainReviewRuns():Set<string>{
    const result=new Set<string>();
    for(const r of this.rows("SELECT prepared_context_json,receipt_json FROM assistant_message_bindings WHERE intent='main_review_wake' AND prepared_context_json IS NOT NULL")){
      const wake=JSON.parse(r.prepared_context_json) as TopicMainReviewWake, receipt=JSON.parse(r.receipt_json??"null");
      if(wake.native)result.add(wake.native.runId);
      if(typeof receipt?.busMessageId==="string")result.add("mori-run-"+receipt.busMessageId);
    }
    return result;
  }
  finishMainReviewRegistration(wake:TopicMainReviewWake,busMessageId:string):void{
    const current=this.mainReviewWake(wake.actionId,wake.auth);
    if(!current||current.sourceKey!==wake.sourceKey)return;
    this.settleAction(wake.actionId,"committed",{busMessageId});
  }

  private mapShare(r: Row): TopicShareGrant {
    return {
      id: r.id,
      sourceTopicId: r.source_topic_id,
      targetTopicId: r.target_topic_id,
      itemId: r.item_id,
      specRevision: r.spec_revision,
      sourceAuthority: JSON.parse(r.source_authority_json),
      targetAuthority: JSON.parse(r.target_authority_json),
      sourceApprovalRef: r.source_approval_ref,
      targetApprovalRef: r.target_approval_ref,
      approvedSummary: r.approved_summary,
      targetAddress: JSON.parse(r.target_address_json),
      state: r.revoked_at ? "revoked" : r.state,
      ...(r.receipt_json ? { receipt: JSON.parse(r.receipt_json) } : {}),
    };
  }
  /** Both approval references must have been verified by the authenticated host.
   * This is a material-limited projection, not a grant to the other scope's WorkItem/history. */
  approveTopicShare(input: TopicShareApproval): TopicShareGrant {
    return this.transaction(() => {
      const a = input.sourceAuthority,
        b = input.targetAuthority;
      assert(a.scopeId !== b.scopeId, "跨范围分享必须使用不同授权范围");
      assert(
        input.actionKey &&
          input.sourceApprovalRef &&
          input.targetApprovalRef &&
          input.sourceApprovalRef !== input.targetApprovalRef,
        "缺少双范围明确批准",
      );
      assert(
        !this.row(
          "SELECT 1 FROM assistant_topic_share_approval_revocations WHERE approval_ref IN (?,?)",
          input.sourceApprovalRef,
          input.targetApprovalRef,
        ),
        "原批准已经撤回",
      );
      assert(
        input.approvedSummary.trim().length > 0 && input.approvedSummary.length <= 12000,
        "批准分享的具体摘要为空或过长",
      );
      const item = this.workRow(input.itemId, input.sourceTopicId, a);
      assert(
        this.canReadWorkItemEvidence(item.id, input.sourceTopicId, a) &&
          item.spec_revision === input.expectedSpecRevision,
        "原事项权限或目标版本变化",
      );
      assert(this.topicRow(input.targetTopicId, b).lifecycle === "open", "目标话题已归档");
      const scope = this.getScope(b.scopeId);
      assert(
        scope &&
          scope.platform === input.targetAddress.platform &&
          scope.channelId === input.targetAddress.channelId &&
          scope.chatId === input.targetAddress.chatId &&
          scope.threadKey === input.targetAddress.threadKey &&
          Boolean(input.targetAddress.replyToMessageId),
        "分享回报地址必须是目标原授权请求",
      );
      const ph = canonicalHash(input);
      const old = this.row(
        "SELECT * FROM assistant_topic_share_grants WHERE source_scope_id=? AND action_key=?",
        a.scopeId,
        input.actionKey,
      );
      if (old) {
        assert(old.payload_hash === ph && !old.revoked_at, "分享动作、批准材料或授权冲突");
        return this.getTopicShare(old.id, a, b);
      }
      assert(
        !this.row(
          "SELECT 1 FROM assistant_topic_share_grants WHERE source_approval_ref IN (?,?) OR target_approval_ref IN (?,?)",
          input.sourceApprovalRef,
          input.targetApprovalRef,
          input.sourceApprovalRef,
          input.targetApprovalRef,
        ),
        "原明确批准已用于其他分享；需新的双范围批准",
      );
      const id = key("share"),
        now = stamp();
      this.run(
        `INSERT INTO assistant_topic_share_grants(id,source_scope_id,target_scope_id,source_topic_id,target_topic_id,item_id,spec_revision,action_key,payload_hash,source_authority_json,target_authority_json,source_approval_ref,target_approval_ref,approved_summary,target_address_json,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',?,?)`,
        id,
        a.scopeId,
        b.scopeId,
        input.sourceTopicId,
        input.targetTopicId,
        item.id,
        item.spec_revision,
        input.actionKey,
        ph,
        JSON.stringify(a),
        JSON.stringify(b),
        input.sourceApprovalRef,
        input.targetApprovalRef,
        input.approvedSummary,
        JSON.stringify(input.targetAddress),
        now,
        now,
      );
      return this.getTopicShare(id, a, b);
    });
  }
  /** Host-only metadata lookup; always live-revalidate both grants before returning visible content. */
  findTopicShareByAction(sourceScopeId: string, actionKey: string): TopicShareGrant | undefined {
    const r = this.row(
      "SELECT * FROM assistant_topic_share_grants WHERE source_scope_id=? AND action_key=?",
      sourceScopeId,
      actionKey,
    );
    return r ? this.mapShare(r) : undefined;
  }
  findTopicShareByApprovalRef(ref: string): TopicShareGrant | undefined {
    const r = this.row(
      "SELECT * FROM assistant_topic_share_grants WHERE source_approval_ref=? OR target_approval_ref=?",
      ref,
      ref,
    );
    return r ? this.mapShare(r) : undefined;
  }
  candidateTopicShare(id: string): TopicShareGrant | undefined {
    const r = this.row("SELECT * FROM assistant_topic_share_grants WHERE id=?", id);
    return r ? this.mapShare(r) : undefined;
  }
  getTopicShare(id: string, sourceAuth: TopicAuthority, targetAuth: TopicAuthority): TopicShareGrant {
    const share = this.candidateTopicShare(id);
    assert(share && share.state !== "revoked", "分享授权已撤回");
    const same = (x: TopicAuthority, y: TopicAuthority) =>
      x.scopeId === y.scopeId &&
      x.principalId === y.principalId &&
      x.authorityVersion === y.authorityVersion &&
      x.contextFingerprint === y.contextFingerprint;
    assert(
      same(share.sourceAuthority, sourceAuth) && same(share.targetAuthority, targetAuth),
      "分享双范围授权不匹配",
    );
    const item = this.getCurrentWorkItem(share.itemId, sourceAuth);
    assert(
      item &&
        this.canReadWorkItemEvidence(item.id, item.topicId, sourceAuth) &&
        item.specRevision === share.specRevision,
      "原事项目标或分享授权已变化",
    );
    this.topicRow(share.targetTopicId, targetAuth);
    return share;
  }
  listTopicSharedSummaries(
    targetTopicId: string,
    targetAuth: TopicAuthority,
    verifyLive: (auth: TopicAuthority) => boolean,
  ): Array<{ shareId: string; summary: string; state: TopicShareGrant["state"] }> {
    this.topicRow(targetTopicId, targetAuth);
    if (!verifyLive(targetAuth)) return [];
    return this.rows(
      "SELECT * FROM assistant_topic_share_grants WHERE target_topic_id=? AND target_scope_id=? AND revoked_at IS NULL",
      targetTopicId,
      targetAuth.scopeId,
    ).flatMap((r) => {
      try {
        const x = this.mapShare(r);
        if (!verifyLive(x.sourceAuthority)) return [];
        const approved = this.getTopicShare(x.id, x.sourceAuthority, targetAuth);
        return [{ shareId: approved.id, summary: approved.approvedSummary, state: approved.state }];
      } catch {
        return [];
      }
    });
  }
  /** A verified actual platform recall may revoke only projections tied to that
   * exact original approval. Preserve any factual sent/unknown receipt. */
  revokeTopicSharesByApprovalRef(ref: string): number {
    if (!ref) return 0;
    return this.transaction(() => {
      const now = stamp();
      this.run(
        "INSERT OR IGNORE INTO assistant_topic_share_approval_revocations(approval_ref,revoked_at) VALUES(?,?)",
        ref,
        now,
      );
      return Number(
        this.run(
          "UPDATE assistant_topic_share_grants SET revoked_at=COALESCE(revoked_at,?),updated_at=? WHERE revoked_at IS NULL AND (source_approval_ref=? OR target_approval_ref=?)",
          now,
          now,
          ref,
          ref,
        ).changes,
      );
    });
  }
  revokeTopicShare(id: string, actor: TopicAuthority): void {
    const g = this.candidateTopicShare(id);
    assert(g, "分享不存在");
    this.verify(actor, actor.scopeId);
    assert(
      [g.sourceAuthority, g.targetAuthority].some(
        (a) =>
          a.scopeId === actor.scopeId &&
          a.principalId === actor.principalId &&
          a.authorityVersion === actor.authorityVersion &&
          a.contextFingerprint === actor.contextFingerprint,
      ),
      "无权撤回此分享",
    );
    this.run(
      "UPDATE assistant_topic_share_grants SET revoked_at=COALESCE(revoked_at,?),updated_at=? WHERE id=?",
      stamp(),
      stamp(),
      id,
    );
  }
  recordTopicShareDelivery(id: string, state: "sent" | "unknown", receipt: unknown): TopicShareGrant {
    return this.transaction(() => {
      const r = this.row("SELECT * FROM assistant_topic_share_grants WHERE id=?", id);
      assert(r && receipt !== undefined && receipt !== null, "分享回执缺失");
      if (r.state === "sent") {
        assert(
          state === "sent" && canonicalHash(JSON.parse(r.receipt_json)) === canonicalHash(receipt),
          "分享终态回执冲突",
        );
        return this.mapShare(r);
      }
      this.run(
        "UPDATE assistant_topic_share_grants SET state=?,receipt_json=?,updated_at=? WHERE id=?",
        state,
        JSON.stringify(receipt),
        stamp(),
        id,
      );
      return this.mapShare(this.row("SELECT * FROM assistant_topic_share_grants WHERE id=?", id)!);
    });
  }
  private reworkFence(itemId:string,specRevision:number){
    return {specRevision,baseline:this.rows("SELECT execution_key,topic_attempt FROM assistant_executions WHERE item_id=? AND topic_spec_revision=? ORDER BY execution_key",itemId,specRevision)
      .map(r=>({key:String(r.execution_key),attempt:r.topic_attempt==null?null:String(r.topic_attempt)}))};
  }
  private freshSuccessfulRework(row:Row):boolean{
    if(!row.topic_rework_fence_json)return row.topic_business_state!=="changes_requested";
    const fence=JSON.parse(row.topic_rework_fence_json) as {specRevision:number;baseline:Array<{key:string;attempt:string|null}>};
    if(fence.specRevision!==row.spec_revision)return false;
    const current=this.rows(`SELECT e.* FROM assistant_executions e WHERE e.item_id=? AND e.topic_spec_revision=?
      AND e.topic_execution_state='succeeded' AND e.topic_receipt_json IS NOT NULL AND json_type(e.topic_receipt_json)<>'null'
      AND NOT EXISTS(SELECT 1 FROM assistant_executions newer WHERE newer.topic_supersedes_execution_key=e.execution_key)`,row.id,row.spec_revision);
    return current.some(f=>!!f.topic_attempt&&!fence.baseline.some(old=>old.key===f.execution_key||old.attempt===f.topic_attempt));
  }
  /** The factual readiness projection changes only when the complete unsuperseded
   * execution set is ready. Neither a single worker success nor an ordinary
   * definite failure decides whether the user's objective was achieved. */
  reconcileWorkReviewReadiness(itemId:string):void{
    return this.transaction(()=>{
      const r=this.row("SELECT * FROM assistant_work_items WHERE id=? AND topic_id IS NOT NULL",itemId);
      if(!r||!topicBusinessCanReceiveSuccess(r.topic_business_state))return;
      const facts=this.liveExecutionFacts(itemId);
      const ready=topicExecutionReadyForReview(facts,r.spec_revision)&&this.freshSuccessfulRework(r);
      const next=ready?"awaiting_review":r.topic_business_state==="awaiting_review"
        ?r.topic_rework_fence_json?"changes_requested":"open":r.topic_business_state;
      if(next===r.topic_business_state)return;
      const status=topicWorkStatus(next,r.status);
      this.run("UPDATE assistant_work_items SET topic_business_state=?,status=?,completed_at=NULL,revision=revision+1,updated_at=? WHERE id=?",next,status,stamp(),itemId);
    });
  }

  private liveExecutionFacts(itemId:string){
    return this.rows(`SELECT e.topic_execution_state,e.topic_spec_revision,e.topic_receipt_json FROM assistant_executions e
      WHERE e.item_id=? AND NOT EXISTS(SELECT 1 FROM assistant_executions newer WHERE newer.topic_supersedes_execution_key=e.execution_key)`,itemId)
      .map(e=>({state:(e.topic_execution_state??"unknown") as TopicExecutionState,specRevision:Number(e.topic_spec_revision??0),
        receipt:e.topic_receipt_json?JSON.parse(e.topic_receipt_json):undefined}));
  }

  registerExecution(input: {
    executionKey: string;
    itemId: string;
    topicId: string;
    specRevision: number;
    attempt: string;
    auth: TopicAuthority;
    execution: WorkExecution;
    supersedesExecutionKey?: string;
    continuationReceipt?: unknown;
    /** A distinct authorized native input, not proof that an earlier unknown
     * attempt ended. Keep its evidence as another branch. */
    preserveUncertainPrior?:boolean;
  }) {
    return this.transaction(() => {
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      assert(
        r.spec_revision === input.specRevision && input.execution.key === input.executionKey && input.attempt,
        "执行身份或目标版本无效",
      );
      if(r.topic_business_state==="changes_requested"&&!r.topic_rework_fence_json)
        this.run("UPDATE assistant_work_items SET topic_rework_fence_json=? WHERE id=?",JSON.stringify(this.reworkFence(r.id,r.spec_revision)),r.id);
      const previous = this.row(
        "SELECT * FROM assistant_executions WHERE execution_key=?",
        input.executionKey,
      );
      if (previous) {
        assert(
          previous.item_id === input.itemId &&
            previous.topic_attempt === input.attempt &&
            previous.topic_spec_revision === input.specRevision,
          "冲突的原生执行身份",
        );
        return;
      }
      const nativeId = input.execution.subtaskId ?? input.execution.threadId ?? input.execution.dispatchJobId;
      const candidates = this.rows(
        "SELECT e.* FROM assistant_executions e WHERE e.item_id=? AND NOT EXISTS(SELECT 1 FROM assistant_executions newer WHERE newer.topic_supersedes_execution_key=e.execution_key) ORDER BY e.rowid DESC",
        input.itemId,
      );
      const prior = input.supersedesExecutionKey
        ? candidates.find((e) => e.execution_key === input.supersedesExecutionKey)
        : nativeId
          ? candidates.find((e) => {
              const x = JSON.parse(e.execution_json);
              return (
                (e.topic_spec_revision === input.specRevision &&
                  (x.subtaskId ?? x.threadId ?? x.dispatchJobId) === nativeId) ||
                Boolean(
                  input.execution.reworkOf &&
                    x.subtaskId === input.execution.reworkOf &&
                    e.topic_spec_revision === input.specRevision,
                )
              );
            })
          : undefined;
      if (input.supersedesExecutionKey) assert(prior, "待替代执行不属于原事项或已经替代");
      let supersedes: string | null = null;
      if (prior) {
        const priorMeta = JSON.parse(prior.execution_json),
          priorNative = priorMeta.subtaskId ?? priorMeta.threadId ?? priorMeta.dispatchJobId;
        const sameNative = Boolean(nativeId && priorNative === nativeId);
        assert(
          sameNative || Boolean(input.execution.reworkOf && priorMeta.subtaskId === input.execution.reworkOf),
          "替代执行未证明原生血缘",
        );
        const isTerminal=topicExecutionKnownTerminal({state:prior.topic_execution_state,specRevision:prior.topic_spec_revision,
          receipt:prior.topic_receipt_json?JSON.parse(prior.topic_receipt_json):undefined});
        const sameRunRevised =
          sameNative &&
          prior.topic_attempt === input.attempt &&
          prior.topic_spec_revision < input.specRevision &&
          input.continuationReceipt !== undefined &&
          input.continuationReceipt !== null;
        if(isTerminal||sameRunRevised)supersedes=prior.execution_key;
        else assert(input.preserveUncertainPrior&&!input.supersedesExecutionKey,"旧执行未知或未确认停止，不得替代");
      }
      const execution = {
        ...input.execution,
        topicSpecRevision: input.specRevision,
        topicAttempt: input.attempt,
      };
      this.run(
        "INSERT INTO assistant_executions(execution_key,item_id,execution_json,topic_spec_revision,topic_attempt,topic_execution_state,topic_supersedes_execution_key) VALUES(?,?,?,?,?,'queued',?)",
        input.executionKey,
        input.itemId,
        JSON.stringify(execution),
        input.specRevision,
        input.attempt,
        supersedes,
      );
      this.reconcileWorkReviewReadiness(input.itemId);
    });
  }
  /** Persist the exact not-yet-confirmed project input before the native
   * call, in one transaction. This is an execution intent, not a success. */
  registerPendingProjectExecution(input:{executionKey:string;itemId:string;topicId:string;specRevision:number;attempt:string;
    auth:TopicAuthority;sourceThreadId:string}):void{
    this.transaction(()=>{
      this.registerExecution({...input,execution:{key:input.executionKey,status:"queued",sourceThreadId:input.sourceThreadId}});
      this.recordExecution({...input,state:"unknown",receipt:{nativeDelivery:"pending",needsReconciliation:true}});
    });
  }
  /** The accepted input receipt binds a previously registered, exact
   * project dispatch to its native thread. It does not complete the task. */
  bindAcceptedProjectExecution(input:{executionKey:string;itemId:string;topicId:string;specRevision:number;attempt:string;
    auth:TopicAuthority;execution:WorkExecution;requestId:string}):void{
    this.transaction(()=>{
      this.workRow(input.itemId,input.topicId,input.auth);
      const row=this.row("SELECT * FROM assistant_executions WHERE execution_key=?",input.executionKey);
      assert(row&&row.item_id===input.itemId&&row.topic_spec_revision===input.specRevision&&row.topic_attempt===input.attempt&&
        input.execution.key===input.executionKey&&input.execution.threadId&&input.requestId,"原项目派发事实不匹配");
      const old=JSON.parse(row.execution_json);
      assert(!old.threadId||old.threadId===input.execution.threadId,"已绑定其他原生项目会话");
      this.run("UPDATE assistant_executions SET execution_json=? WHERE execution_key=?",
        JSON.stringify({...input.execution,topicSpecRevision:input.specRevision,topicAttempt:input.attempt}),input.executionKey);
      const receipt=row.topic_receipt_json?JSON.parse(row.topic_receipt_json):undefined;
      if(row.topic_execution_state==="unknown"&&receipt?.nativeDelivery==="pending"){
        this.run("UPDATE assistant_executions SET topic_execution_state='queued',topic_receipt_json=? WHERE execution_key=?",
          JSON.stringify({threadId:input.execution.threadId,requestId:input.requestId,nativeDelivery:"accepted"}),input.executionKey);
      }
      this.reconcileWorkReviewReadiness(input.itemId);
    });
  }
  recordExecution(input: {
    executionKey: string;
    itemId: string;
    topicId: string;
    specRevision: number;
    attempt: string;
    state: TopicExecutionState;
    receipt?: unknown;
    auth: TopicAuthority;
  }) {
    return this.transaction(() => {
      this.workRow(input.itemId, input.topicId, input.auth);
      const execution = this.row(
        "SELECT * FROM assistant_executions WHERE execution_key=?",
        input.executionKey,
      );
      assert(execution && execution.item_id === input.itemId, "执行记录或绑定不存在");
      assert(
        execution.topic_spec_revision === input.specRevision && execution.topic_attempt === input.attempt,
        "旧执行版本或尝试不可覆盖",
      );
      const terminal = ["succeeded", "failed", "cancelled"];
      if (terminal.includes(execution.topic_execution_state)) {
        assert(execution.topic_execution_state === input.state, "终态执行不可回退或覆盖");
        return;
      }
      if (input.state === "succeeded")
        assert(input.receipt !== undefined && input.receipt !== null, "完成执行需要真实回执");
      this.run(
        "UPDATE assistant_executions SET topic_execution_state=?,topic_receipt_json=? WHERE execution_key=?",
        input.state,
        JSON.stringify(input.receipt ?? null),
        input.executionKey,
      );
      this.reconcileWorkReviewReadiness(input.itemId);
    });
  }
  /** Keep the requirement attached to the stable scoped WorkItem + spec +
   * original grant, not its mutable Topic label or one execution generation.
   * Current approval tokens are *separately* bound to the current real facts,
   * location and CAS revision. Rework never silently waives the requirement. */
  private ownerReviewObligation(itemId:string,topicId:string,auth:TopicAuthority){
    const scope=this.getScope(auth.scopeId);
    // The original durable grant is the protection boundary. A later
    // internal wake with the same granted identity but omitted isOwner
    // metadata cannot make an existing hold disappear.
    if(scope?.platform!=="desktop"||scope.chatType!=="local"||!this.canReadWorkItemEvidence(itemId,topicId,auth))return;
    const item=this.workRow(itemId,topicId,auth);
    if(topicBusinessTerminal(item.topic_business_state))return;
    const row=this.row(`SELECT * FROM assistant_message_bindings WHERE scope_id=? AND item_id=?
      AND principal_id=? AND authority_version=? AND context_fingerprint=? AND expected_spec_revision=?
      AND intent='request_owner_review' AND status='committed' ORDER BY rowid DESC LIMIT 1`,
      auth.scopeId,itemId,auth.principalId,auth.authorityVersion,auth.contextFingerprint,item.spec_revision);
    if(!row)return;
    assert(row.receipt_json,"原人工验收要求待核对，不能代为批准。");
    const receipt=JSON.parse(row.receipt_json) as {prompt:string;evidenceHash?:string;deferred?:{executionKey:string;actionId:string};settled?:boolean;resolution?:{kind:string;actionId?:string}};
    // Old releases marked *all* decisions settled, including changes_requested.
    // On nonterminal specs old 'settled' alone is not a verified human waiver.
    if(receipt.resolution&&["confirmed","withdrawn","cancelled"].includes(receipt.resolution.kind))return;
    assert(typeof receipt.prompt==="string"&&receipt.prompt.trim(),"原人工验收要求内容待核对，不能代为批准。");
    return {item,row,receipt};
  }
  private currentOwnerReviewFingerprint(itemId:string,topicId:string,auth:TopicAuthority,specRevision:number){
    const facts=this.readExecutionFacts(itemId,topicId,auth).filter(f=>f.specRevision===specRevision&&!f.superseded)
      .sort((a,b)=>a.executionKey.localeCompare(b.executionKey));
    return {facts,fingerprint:canonicalHash(facts)};
  }
  private ownerReviewBinding(itemId:string,topicId:string,auth:TopicAuthority,allowInFlight=false){
    const obligation=this.ownerReviewObligation(itemId,topicId,auth);
    if(!obligation)return;
    const {item,row,receipt}=obligation;
    const {facts,fingerprint}=this.currentOwnerReviewFingerprint(itemId,topicId,auth,item.spec_revision);
    const ready=item.topic_business_state==="awaiting_review"&&this.freshSuccessfulRework(item)&&
      topicExecutionReadyForReview(this.liveExecutionFacts(item.id),item.spec_revision);
    if(receipt.deferred){
      const direct=this.row("SELECT * FROM assistant_message_bindings WHERE id=? AND scope_id=? AND item_id=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND expected_spec_revision=? AND intent='direct_completion'",
        receipt.deferred.actionId,auth.scopeId,itemId,auth.principalId,auth.authorityVersion,auth.contextFingerprint,item.spec_revision);
      const fact=facts.find(f=>f.executionKey===receipt.deferred!.executionKey);
      const binding=direct?.status==="prepared"?JSON.parse(direct.prepared_context_json??"null"):JSON.parse(direct?.receipt_json??"null");
      if(!fact||!binding?.runId||fact.attempt!==binding.runId||fact.executionKey!==topicDirectExecutionKey(item.id,binding.runId,item.spec_revision))return;
      // The human obligation may be declared during the actual direct run,
      // even with independent siblings; no confirmation token until all facts
      // and the same direct native completion row have been verified.
      if(allowInFlight&&direct?.status==="prepared"&&fact.state==="running"&&["open","changes_requested"].includes(item.topic_business_state))
        return {token:"",prompt:receipt.prompt,requestId:row.id as string,ready:false};
      if(!ready||direct?.status!=="committed"||fact.state!=="succeeded"||fact.receipt==null)return;
    }else if(!ready||receipt.evidenceHash!==fingerprint)return;
    return {token:hash([row.id,auth.scopeId,auth.principalId,auth.authorityVersion,auth.contextFingerprint,topicId,item.revision,item.spec_revision,fingerprint]),
      prompt:receipt.prompt,requestId:row.id as string,ready:true};
  }
  readOwnerReview(itemId:string,topicId:string,auth:TopicAuthority):{token:string;prompt:string}|undefined{
    if(!auth.isOwner)return;
    const request=this.ownerReviewBinding(itemId,topicId,auth);
    return request?.ready?{token:request.token,prompt:request.prompt}:undefined;
  }
  hasPendingOwnerReview(itemId:string,topicId:string,auth:TopicAuthority):boolean {
    return !!this.ownerReviewObligation(itemId,topicId,auth);
  }
  readOwnerReviewHold(itemId:string,topicId:string,auth:TopicAuthority):{token:string;prompt:string}|undefined{
    if(!auth.isOwner)return;
    const obligation=this.ownerReviewObligation(itemId,topicId,auth);
    if(!obligation)return;
    const {item,row,receipt}=obligation;
    const {fingerprint}=this.currentOwnerReviewFingerprint(itemId,topicId,auth,item.spec_revision);
    return {token:hash(["withdraw",row.id,auth.scopeId,auth.principalId,auth.authorityVersion,auth.contextFingerprint,topicId,item.revision,item.spec_revision,fingerprint]),prompt:receipt.prompt};
  }
  ownerReviewWaiverId(itemId:string,topicId:string,auth:TopicAuthority):string|undefined{
    if(!this.canReadWorkItemEvidence(itemId,topicId,auth))return;
    const item=this.workRow(itemId,topicId,auth);
    const waiver=this.row(`SELECT id FROM assistant_message_bindings WHERE scope_id=? AND item_id=?
      AND principal_id=? AND authority_version=? AND context_fingerprint=? AND expected_spec_revision=?
      AND intent='withdraw_owner_review' AND status='committed' ORDER BY rowid DESC LIMIT 1`,
      auth.scopeId,itemId,auth.principalId,auth.authorityVersion,auth.contextFingerprint,item.spec_revision);
    return waiver?.id;
  }
  waiveOwnerReview(input:{itemId:string;topicId:string;expectedRevision:number;expectedSpecRevision:number;token:string;auth:TopicAuthority;sourceKey:string;actionKey:string}):TopicWorkItem{
    return this.transaction(()=>{
      const item=this.workRow(input.itemId,input.topicId,input.auth);
      assert(input.sourceKey.startsWith("desktop:")&&input.actionKey==="waive_review","仅原桌面主人明确处理可撤销人工验收要求。");
      const replay=this.commitAction({scopeId:input.auth.scopeId,topicId:input.topicId,itemId:input.itemId,sourceKey:input.sourceKey,actionKey:input.actionKey,
        intent:"withdraw_owner_review",targetRef:input.itemId,payload:{expectedRevision:input.expectedRevision,token:input.token},expectedSpecRevision:input.expectedSpecRevision,auth:input.auth});
      if(replay.status==="committed")return this.mapWork(item);
      const hold=this.readOwnerReviewHold(input.itemId,input.topicId,input.auth),request=this.ownerReviewObligation(input.itemId,input.topicId,input.auth);
      assert(replay.status==="prepared"&&request&&hold?.token===input.token&&item.revision===input.expectedRevision&&item.spec_revision===input.expectedSpecRevision,"人工验收要求、权限或内容已变化。");
      const now=stamp();
      this.run(`UPDATE assistant_message_bindings SET receipt_json=json_set(receipt_json,'$.settled',json('true'),'$.resolution',json(?)),updated_at=?
        WHERE id=?`,JSON.stringify({kind:"withdrawn",actionId:replay.id}),now,request.row.id);
      this.run("UPDATE assistant_work_items SET revision=revision+1,updated_at=? WHERE id=?",now,item.id);
      this.settleAction(replay.id,"committed",{requestId:request.row.id,withdrawn:true});
      // Even when a prior automatic review was cancelled by the human hold,
      // explicit waiver creates a new stable review obligation; no result is
      // marked accepted here. A rework still awaiting execution stays open.
      if(item.topic_business_state==="awaiting_review")
        this.prepareMainReviewWake({itemId:item.id,topicId:input.topicId,specRevision:item.spec_revision,auth:input.auth,originalSourceKey:input.sourceKey});
      return this.mapWork(this.workRow(item.id,input.topicId,input.auth));
    });
  }
  requestOwnerReview(input:{itemId:string;topicId:string;expectedRevision:number;expectedSpecRevision:number;auth:TopicAuthority;
    prompt:string;sourceKey:string;actionKey:string;deferred?:{executionKey:string;actionId:string}}):{state:"requested"|"awaiting_native_final";prompt:string}{
    return this.transaction(()=>{
      const scope=this.getScope(input.auth.scopeId),item=this.workRow(input.itemId,input.topicId,input.auth);
      assert(input.auth.isOwner&&scope?.platform==="desktop"&&scope.chatType==="local"&&this.canReadWorkItemEvidence(input.itemId,input.topicId,input.auth),
        "仅原桌面主人可请求人工验收；原飞书或微信请使用原会话的明确问题。");
      const prompt=input.prompt.trim();
      assert(prompt.length>0&&prompt.length<=2000,"请说明用户具体需要验收的内容。");
      const action=this.commitAction({scopeId:input.auth.scopeId,topicId:input.topicId,itemId:input.itemId,sourceKey:input.sourceKey,actionKey:input.actionKey,
        intent:"request_owner_review",targetRef:input.itemId,payload:{prompt,expectedRevision:input.expectedRevision,deferred:input.deferred??null},expectedSpecRevision:input.expectedSpecRevision,auth:input.auth});
      const existing=this.ownerReviewBinding(input.itemId,input.topicId,input.auth,true);
      if(action.status==="committed"){
        assert(existing?.requestId===action.id,"原人工验收已处理或证据改变。");
        return {state:existing.ready?"requested":"awaiting_native_final",prompt:existing.prompt};
      }
      assert(action.status==="prepared"&&!existing&&item.revision===input.expectedRevision&&item.spec_revision===input.expectedSpecRevision,"事项、现有人工请求或目标版本已改变。");
      const facts=this.readExecutionFacts(input.itemId,input.topicId,input.auth).filter(f=>f.specRevision===item.spec_revision&&!f.superseded).sort((a,b)=>a.executionKey.localeCompare(b.executionKey));
      let receipt:{prompt:string;evidenceHash?:string;deferred?:{executionKey:string;actionId:string}};
      if(input.deferred){
        const d=this.row("SELECT * FROM assistant_message_bindings WHERE id=? AND scope_id=? AND topic_id=? AND item_id=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND expected_spec_revision=? AND intent='direct_completion' AND status='prepared'",
          input.deferred.actionId,input.auth.scopeId,input.topicId,input.itemId,input.auth.principalId,input.auth.authorityVersion,input.auth.contextFingerprint,item.spec_revision);
        const direct=d?.prepared_context_json?JSON.parse(d.prepared_context_json):undefined;
        const fact=facts.find(f=>f.executionKey===input.deferred!.executionKey);
        assert(d&&direct?.runId&&["open","changes_requested"].includes(item.topic_business_state)&&
          fact?.state==="running"&&fact.attempt===direct.runId&&fact.executionKey===topicDirectExecutionKey(item.id,direct.runId,item.spec_revision),
          "原生完成证据尚未准备好，不能请求人工验收。");
        receipt={prompt,deferred:input.deferred};
      }else{
        assert(item.topic_business_state==="awaiting_review"&&this.freshSuccessfulRework(item)&&topicExecutionReadyForReview(this.liveExecutionFacts(item.id),item.spec_revision),
          "原执行未真实完成，不能请求人工验收。");
        receipt={prompt,evidenceHash:canonicalHash(facts)};
      }
      this.run("UPDATE assistant_work_items SET revision=revision+1,updated_at=? WHERE id=?",stamp(),input.itemId);
      this.settleAction(action.id,"committed",receipt);
      // An explicit human decision supersedes an unregistered internal review.
      // Already registered Bus commands retain their factual receipt and must
      // recheck the human hold before delivery rather than being erased here.
      for(const wake of this.rows(`SELECT id FROM assistant_message_bindings WHERE scope_id=? AND topic_id=? AND item_id=?
        AND principal_id=? AND authority_version=? AND context_fingerprint=? AND expected_spec_revision=?
        AND intent='main_review_wake' AND status='prepared'`,
        input.auth.scopeId,input.topicId,input.itemId,input.auth.principalId,input.auth.authorityVersion,input.auth.contextFingerprint,item.spec_revision))
        this.settleAction(wake.id,"cancelled",{reason:"原用户已被明确请求人工验收。"});
      return {state:input.deferred?"awaiting_native_final":"requested",prompt};
    });
  }
  confirmOwnerReview(input:{itemId:string;topicId:string;expectedRevision:number;expectedSpecRevision:number;token:string;auth:TopicAuthority;sourceKey:string;actionKey:string}):TopicWorkItem{
    return this.transaction(()=>{
      const item=this.workRow(input.itemId,input.topicId,input.auth);
      const request=this.ownerReviewBinding(input.itemId,input.topicId,input.auth);
      assert(input.auth.isOwner&&request?.ready&&request.token===input.token&&item.revision===input.expectedRevision&&item.spec_revision===input.expectedSpecRevision,
        "原人工验收请求、权限或结果已改变。");
      const evidence=this.readExecutionFacts(input.itemId,input.topicId,input.auth).filter(f=>f.specRevision===input.expectedSpecRevision&&!f.superseded&&f.state==="succeeded");
      return this.reviewWorkItem({...input,ownerConfirmationToken:input.token,state:"accepted",evidence:{humanReview:true,requestId:request.requestId,prompt:request.prompt,
        executions:evidence.map(f=>({executionKey:f.executionKey,attempt:f.attempt,receipt:f.receipt}))}});
    });
  }
  reviewWorkItem(input: {
    itemId: string;
    topicId: string;
    expectedSpecRevision: number;
    expectedRevision?:number;
    state: "accepted" | "changes_requested" | "cancelled";
    evidence: unknown;
    auth: TopicAuthority;
    /** Supplied only by confirmOwnerReview after exact owner action. */
    ownerConfirmationToken?:string;
    sourceKey?: string;
    actionKey?: string;
  }): TopicWorkItem {
    return this.transaction(() => {
      const r = this.workRow(input.itemId, input.topicId, input.auth);
      assert(this.canReadWorkItemEvidence(r.id, input.topicId, input.auth), "验收授权已失效");
      assert(Boolean(input.sourceKey) === Boolean(input.actionKey), "验收逻辑来源和动作键必须同时提供");
      const action =
        input.sourceKey && input.actionKey
          ? this.commitAction({
              scopeId: input.auth.scopeId,
              topicId: input.topicId,
              itemId: r.id,
              sourceKey: input.sourceKey,
              actionKey: input.actionKey,
              intent: "review_work",
              targetRef: r.id,
              payload: { state: input.state, evidence: input.evidence },
              expectedSpecRevision: input.expectedSpecRevision,
              auth: input.auth,
            })
          : undefined;
      if (action?.status === "committed") return this.mapWork(r);
      assert(!action || action.status === "prepared", "验收动作未确认");
      assert(r.spec_revision === input.expectedSpecRevision, "验收的目标版本已过时");
      assert(input.expectedRevision===undefined||r.revision===input.expectedRevision,"事项或验收证据已更新，请重新核对。");
      assert(topicBusinessReviewAllowed(r.topic_business_state,input.state),
        input.state==="accepted"&&r.topic_business_state==="open"?"最新目标并未完成执行，不能验收":
        "当前业务状态不能进行此验收；已经关闭须原用户明确新目标，返工须新的实际执行证明。");
      assert(
        input.evidence !== undefined && input.evidence !== null && input.evidence !== "",
        "验收必须附带真实证据或返工理由",
      );
      const executions = this.liveExecutionFacts(input.itemId);
      if (input.state === "accepted") {
        const hold=this.ownerReviewObligation(input.itemId,input.topicId,input.auth);
        const explicit=hold?this.ownerReviewBinding(input.itemId,input.topicId,input.auth,true):undefined;
        assert(!hold||(explicit?.ready&&input.ownerConfirmationToken===explicit.token),"明确的人工验收仍待原用户确认，请勿代为批准。");
        assert(this.freshSuccessfulRework(r),"返工后须新的实际执行尝试及成功证据，旧执行结果不能再次验收。");
        assert(topicExecutionReadyForReview(executions,r.spec_revision),"最新目标并未完成执行，不能验收");
      }
      if (input.state === "cancelled") {
        assert(executions.every(topicExecutionKnownTerminal),"存在尚未确认停止或核对的执行，不能标记已取消");
      }
      const now = stamp();
      this.run(
        "UPDATE assistant_work_items SET topic_business_state=?,topic_review_evidence=?,topic_rework_fence_json=?,status=?,completed_at=?,revision=revision+1,updated_at=? WHERE id=?",
        input.state,
        JSON.stringify(input.evidence),
        input.state==="changes_requested"?JSON.stringify(this.reworkFence(input.itemId,r.spec_revision)):r.topic_rework_fence_json,
        input.state === "accepted" ? "done" : input.state === "cancelled" ? "cancelled" : "active",
        input.state === "changes_requested" ? null : now,
        now,
        input.itemId,
      );
      if(input.state!=="changes_requested"){
        this.run(`UPDATE assistant_message_bindings SET receipt_json=json_set(receipt_json,'$.settled',json('true'),'$.resolution',json(?)),updated_at=?
          WHERE scope_id=? AND item_id=? AND principal_id=? AND authority_version=? AND context_fingerprint=? AND expected_spec_revision=?
          AND intent='request_owner_review' AND status='committed' AND json_extract(receipt_json,'$.resolution.kind') IS NULL`,
          JSON.stringify({kind:input.state==="cancelled"?"cancelled":"confirmed",...(action?{actionId:action.id}:{})}),
          now,input.auth.scopeId,input.itemId,input.auth.principalId,input.auth.authorityVersion,input.auth.contextFingerprint,r.spec_revision);
      }
      if (action)
        this.settleAction(action.id, "committed", { state: input.state, specRevision: r.spec_revision });
      return this.mapWork(this.workRow(input.itemId, input.topicId, input.auth));
    });
  }
}
