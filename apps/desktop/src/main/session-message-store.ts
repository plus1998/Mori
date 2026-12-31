import type { DatabaseSync } from "node:sqlite";
import type {
  SessionConversationBusyState,
  SessionMessageControlState,
  SessionMessageDeliveryMode,
  SessionMessageRecord,
  SessionMessageStatus,
} from "../shared/session-messaging";

import type { SessionEndpointCommand, SessionEndpointReceipt } from "./session-endpoint";
import { SessionExecutionResources } from "./session-execution-resources";
import { sessionEndpointControlId, stableEndpointJson, type EndpointRecord } from "./session-endpoint-record";

export const GLOBAL_SESSION_MESSAGE_CONTROL_ID = "__global__";
export const PAIR_CONTROL_PREFIX = "pair:";

export const DEFAULT_LIST_MESSAGES_LIMIT = 50;
export const MAX_LIST_MESSAGES_LIMIT = 200;

export type SessionMessageDirection = "inbox" | "outbox" | "all";

export interface StoredSessionMessage extends SessionMessageRecord {
  pairKey: string;
  clientCommandId?: string;
  metaJson?: string;
  countsForWake: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  deliveredAtMs?: number;
}

export interface CreateSessionMessageInput {
  busMessageId: string;
  clientCommandId?: string;
  fromConversationId: string;
  fromTitle: string;
  fromProject?: string;
  toConversationId: string;
  toTitle: string;
  toProject?: string;
  delivery: SessionMessageDeliveryMode;
  body: string;
  replyTo?: string;
  metaKind?: string;
  metaJson?: string;
  status: SessionMessageStatus;
  statusReason?: string;
  error?: string;
  batchId?: string;
  coalescedCount?: number;
  coalescedIntoBusMessageId?: string;
  throttled?: boolean;
  followUpId?: string;
  v2MessageId?: string;
  turnId?: string;
  targetBusyState?: SessionConversationBusyState;
  countsForWake: boolean;
  createdAtMs: number;
  deliveredAtMs?: number;
}

export interface UpdateSessionMessagePatch {
  status?: SessionMessageStatus;
  statusReason?: string | null;
  error?: string | null;
  batchId?: string | null;
  coalescedCount?: number | null;
  coalescedIntoBusMessageId?: string | null;
  throttled?: boolean;
  followUpId?: string | null;
  v2MessageId?: string | null;
  turnId?: string | null;
  targetBusyState?: SessionConversationBusyState | null;
  countsForWake?: boolean;
  deliveredAtMs?: number | null;
  updatedAtMs: number;
}

export interface ListSessionMessagesQuery {
  threadId: string;
  direction?: SessionMessageDirection;
  peerConversationId?: string;
  messageId?: string;
  beforeCursor?: string;
  limit?: number;
}

export interface ListSessionMessagesResult {
  items: StoredSessionMessage[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface PairControlSnapshot {
  pairKey: string;
  circuitOpen: boolean;
  circuitOpenUntilMs?: number;
  circuitReason?: string;
  recentExchangeCount: number;
  windowStartedAtMs?: number;
  updatedAtMs: number;
}

interface MessageRow {
  bus_message_id: string;
  client_command_id: string | null;
  from_thread_id: string;
  from_title: string;
  from_project: string | null;
  to_thread_id: string;
  to_title: string;
  to_project: string | null;
  pair_key: string;
  delivery: SessionMessageDeliveryMode;
  body: string;
  reply_to_id: string | null;
  meta_kind: string | null;
  meta_json: string | null;
  status: SessionMessageStatus;
  status_reason: string | null;
  error: string | null;
  batch_id: string | null;
  coalesced_count: number | null;
  coalesced_into_bus_message_id: string | null;
  throttled: number;
  follow_up_id: string | null;
  v2_message_id: string | null;
  turn_id: string | null;
  target_busy_state: SessionConversationBusyState | null;
  counts_for_wake: number;
  created_at: string;
  created_at_ms: number;
  updated_at: string;
  updated_at_ms: number;
  delivered_at: string | null;
  delivered_at_ms: number | null;
}

interface ControlRow {
  thread_id: string;
  incoming_muted: number;
  circuit_open: number;
  circuit_open_until_ms: number | null;
  circuit_reason: string | null;
  recent_exchange_count: number;
  window_started_at_ms: number | null;
  throttled_until_ms: number | null;
  updated_at: string;
  updated_at_ms: number;
}

export function makeSessionMessagePairKey(threadA: string, threadB: string): string {
  return JSON.stringify(threadA <= threadB ? [threadA, threadB] : [threadB, threadA]);
}

function makePairControlId(threadA: string, threadB: string): string {
  return `${PAIR_CONTROL_PREFIX}${makeSessionMessagePairKey(threadA, threadB)}`;
}

function parsePairKeyFromControlId(controlId: string): [string, string] | undefined {
  if (!controlId.startsWith(PAIR_CONTROL_PREFIX)) return undefined;
  try {
    const parsed = JSON.parse(controlId.slice(PAIR_CONTROL_PREFIX.length)) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function encodeCursor(createdAtMs: number, busMessageId: string): string {
  return `${createdAtMs}:${busMessageId}`;
}

function decodeCursor(cursor: string): { createdAtMs: number; busMessageId: string } {
  const separator = cursor.indexOf(":");
  if (separator <= 0 || separator === cursor.length - 1) {
    throw new Error(`Invalid session message cursor: ${cursor}`);
  }
  const msText = cursor.slice(0, separator);
  const busMessageId = cursor.slice(separator + 1);
  if (!/^\d+$/.test(msText) || !busMessageId.trim()) {
    throw new Error(`Invalid session message cursor: ${cursor}`);
  }
  const createdAtMs = Number(msText);
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) {
    throw new Error(`Invalid session message cursor timestamp: ${cursor}`);
  }
  return { createdAtMs, busMessageId };
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function rowToStoredMessage(row: MessageRow): StoredSessionMessage {
  const statusReason = row.status_reason ?? row.error;
  return {
    busMessageId: row.bus_message_id,
    ...(row.client_command_id !== null ? { clientCommandId: row.client_command_id } : {}),
    fromConversationId: row.from_thread_id,
    fromTitle: row.from_title,
    ...(row.from_project !== null ? { fromProject: row.from_project } : {}),
    toConversationId: row.to_thread_id,
    toTitle: row.to_title,
    ...(row.to_project !== null ? { toProject: row.to_project } : {}),
    pairKey: row.pair_key,
    delivery: row.delivery,
    body: row.body,
    ...(row.reply_to_id !== null ? { replyTo: row.reply_to_id } : {}),
    ...(row.meta_kind !== null ? { metaKind: row.meta_kind } : {}),
    ...(row.meta_json !== null ? { metaJson: row.meta_json } : {}),
    status: row.status,
    ...(statusReason !== null ? { statusReason } : {}),
    ...(row.error !== null ? { error: row.error } : {}),
    ...(row.batch_id !== null ? { batchId: row.batch_id } : {}),
    ...(row.coalesced_count !== null ? { coalescedCount: row.coalesced_count } : {}),
    ...(row.coalesced_into_bus_message_id !== null
      ? { coalescedIntoBusMessageId: row.coalesced_into_bus_message_id }
      : {}),
    ...(row.throttled ? { throttled: true } : {}),
    ...(row.follow_up_id !== null ? { followUpId: row.follow_up_id } : {}),
    ...(row.v2_message_id !== null ? { v2MessageId: row.v2_message_id } : {}),
    ...(row.turn_id !== null ? { turnId: row.turn_id } : {}),
    ...(row.target_busy_state !== null ? { targetBusyState: row.target_busy_state } : {}),
    countsForWake: row.counts_for_wake === 1,
    createdAt: row.created_at,
    createdAtMs: row.created_at_ms,
    updatedAt: row.updated_at,
    updatedAtMs: row.updated_at_ms,
    ...(row.delivered_at !== null ? { deliveredAt: row.delivered_at } : {}),
    ...(row.delivered_at_ms !== null ? { deliveredAtMs: row.delivered_at_ms } : {}),
  };
}

export function toPublicSessionMessageRecord(stored: StoredSessionMessage): SessionMessageRecord {
  return {
    busMessageId: stored.busMessageId,
    fromConversationId: stored.fromConversationId,
    fromTitle: stored.fromTitle,
    ...(stored.fromProject !== undefined ? { fromProject: stored.fromProject } : {}),
    toConversationId: stored.toConversationId,
    toTitle: stored.toTitle,
    ...(stored.toProject !== undefined ? { toProject: stored.toProject } : {}),
    delivery: stored.delivery,
    body: stored.body,
    ...(stored.replyTo !== undefined ? { replyTo: stored.replyTo } : {}),
    ...(stored.metaKind !== undefined ? { metaKind: stored.metaKind } : {}),
    status: stored.status,
    ...(stored.statusReason !== undefined ? { statusReason: stored.statusReason } : {}),
    ...(stored.error !== undefined ? { error: stored.error } : {}),
    ...(stored.batchId !== undefined ? { batchId: stored.batchId } : {}),
    ...(stored.throttled ? { throttled: true } : {}),
    ...(stored.v2MessageId !== undefined ? { v2MessageId: stored.v2MessageId } : {}),
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    ...(stored.deliveredAt !== undefined ? { deliveredAt: stored.deliveredAt } : {}),
    ...(stored.coalescedCount !== undefined ? { coalescedCount: stored.coalescedCount } : {}),
    ...(stored.coalescedIntoBusMessageId !== undefined
      ? { coalescedIntoBusMessageId: stored.coalescedIntoBusMessageId }
      : {}),
    ...(stored.followUpId !== undefined ? { followUpId: stored.followUpId } : {}),
    ...(stored.turnId !== undefined ? { turnId: stored.turnId } : {}),
    ...(stored.targetBusyState !== undefined ? { targetBusyState: stored.targetBusyState } : {}),
  };
}

function rowToControlState(
  row: ControlRow,
  nowMs: number,
  circuitPeers?: string[],
): SessionMessageControlState {
  const throttledActive = row.throttled_until_ms !== null && row.throttled_until_ms > nowMs;
  const circuitActive =
    row.circuit_open === 1 &&
    (row.circuit_open_until_ms === null || row.circuit_open_until_ms > nowMs);
  return {
    conversationId: row.thread_id,
    muted: row.incoming_muted === 1,
    circuitOpen: circuitActive,
    ...(circuitActive && row.circuit_open_until_ms !== null
      ? { circuitOpenUntil: toIso(row.circuit_open_until_ms) }
      : {}),
    ...(circuitActive && row.circuit_reason !== null ? { circuitReason: row.circuit_reason } : {}),
    ...(circuitActive && circuitPeers && circuitPeers.length > 0 ? { circuitPeers } : {}),
    recentExchangeCount: row.recent_exchange_count,
    ...(row.window_started_at_ms !== null ? { windowStartedAt: toIso(row.window_started_at_ms) } : {}),
    ...(throttledActive && row.throttled_until_ms !== null
      ? { throttledUntil: toIso(row.throttled_until_ms) }
      : {}),
    updatedAt: row.updated_at,
  };
}

export class SessionMessageStore {
  readonly executionResources: SessionExecutionResources;
  constructor(private readonly db: DatabaseSync) {
    this.initialize();
    this.executionResources = new SessionExecutionResources(db);
  }

  private initialize(): void {
    this.db.exec(`
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS session_messages (
        bus_message_id TEXT PRIMARY KEY NOT NULL,
        client_command_id TEXT,
        from_thread_id TEXT NOT NULL,
        from_title TEXT NOT NULL,
        from_project TEXT,
        to_thread_id TEXT NOT NULL,
        to_title TEXT NOT NULL,
        to_project TEXT,
        pair_key TEXT NOT NULL,
        delivery TEXT NOT NULL CHECK (delivery IN ('steer', 'queue', 'log_only')),
        body TEXT NOT NULL,
        reply_to_id TEXT,
        meta_kind TEXT,
        meta_json TEXT,
        status TEXT NOT NULL,
        status_reason TEXT,
        error TEXT,
        batch_id TEXT,
        coalesced_count INTEGER,
        coalesced_into_bus_message_id TEXT,
        throttled INTEGER NOT NULL DEFAULT 0,
        follow_up_id TEXT,
        v2_message_id TEXT,
        turn_id TEXT,
        target_busy_state TEXT,
        counts_for_wake INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        delivered_at TEXT,
        delivered_at_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_session_messages_to_created
        ON session_messages (to_thread_id, created_at_ms DESC, bus_message_id DESC);

      CREATE INDEX IF NOT EXISTS idx_session_messages_from_created
        ON session_messages (from_thread_id, created_at_ms DESC, bus_message_id DESC);

      CREATE INDEX IF NOT EXISTS idx_session_messages_pair_created
        ON session_messages (pair_key, created_at_ms DESC, bus_message_id DESC);

      CREATE INDEX IF NOT EXISTS idx_session_messages_reply_to
        ON session_messages (reply_to_id)
        WHERE reply_to_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS session_message_controls (
        thread_id TEXT PRIMARY KEY NOT NULL,
        incoming_muted INTEGER NOT NULL DEFAULT 0,
        circuit_open INTEGER NOT NULL DEFAULT 0,
        circuit_open_until_ms INTEGER,
        circuit_reason TEXT,
        recent_exchange_count INTEGER NOT NULL DEFAULT 0,
        window_started_at_ms INTEGER,
        throttled_until_ms INTEGER,
        updated_at TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
    `);

    const existingColumns = new Set(
      (
        this.db.prepare("PRAGMA table_info(session_messages)").all() as unknown as Array<{
          name: string;
        }>
      ).map((col) => col.name),
    );
    if (!existingColumns.has("client_command_id")) {
      this.db.exec("ALTER TABLE session_messages ADD COLUMN client_command_id TEXT;");
    }
    if (!existingColumns.has("status_reason")) {
      this.db.exec("ALTER TABLE session_messages ADD COLUMN status_reason TEXT;");
    }
    // In-place, additive extension of the existing transport. No duplicate message/queue table.
    for (const [column, type] of Object.entries({
      endpoint_owner: "TEXT", endpoint_scope: "TEXT", endpoint_source: "TEXT", endpoint_action: "TEXT",
      endpoint_request: "TEXT", endpoint_receipt: "TEXT", endpoint_state: "TEXT",
      endpoint_epoch: "INTEGER NOT NULL DEFAULT 0", endpoint_attempts: "INTEGER NOT NULL DEFAULT 0",
      endpoint_next_turn: "INTEGER NOT NULL DEFAULT 0", endpoint_hold: "INTEGER NOT NULL DEFAULT 0",
      endpoint_after_ms: "INTEGER NOT NULL DEFAULT 0", native_input_state:"TEXT", native_input_attempt:"TEXT", native_input_ref:"TEXT", wake_at_ms:"INTEGER",
    })) if (!existingColumns.has(column)) this.db.exec(`ALTER TABLE session_messages ADD COLUMN ${column} ${type}`);
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_session_endpoint_action
        ON session_messages(endpoint_owner,endpoint_scope,endpoint_source,endpoint_action) WHERE endpoint_owner IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_session_delivery_wake_target ON session_messages(to_thread_id,coalesce(wake_at_ms,created_at_ms)) WHERE counts_for_wake=1;
      CREATE INDEX IF NOT EXISTS idx_session_delivery_wake_pair ON session_messages(pair_key,coalesce(wake_at_ms,created_at_ms)) WHERE counts_for_wake=1;
      CREATE INDEX IF NOT EXISTS idx_session_endpoint_ready
        ON session_messages(endpoint_owner,endpoint_state,endpoint_after_ms) WHERE endpoint_owner IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_session_messages_from_client_cmd
        ON session_messages (from_thread_id, client_command_id)
        WHERE client_command_id IS NOT NULL;
    `);
  }

  private withTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure when transaction is already aborted.
      }
      throw error;
    }
  }

  createMessage(input: CreateSessionMessageInput): StoredSessionMessage {
    const pairKey = makeSessionMessagePairKey(input.fromConversationId, input.toConversationId);
    const createdAt = toIso(input.createdAtMs);
    const deliveredAt = input.deliveredAtMs !== undefined ? toIso(input.deliveredAtMs) : null;
    const statusReason = input.statusReason ?? input.error ?? null;
    this.db
      .prepare(
        `INSERT INTO session_messages (
          bus_message_id, client_command_id, from_thread_id, from_title, from_project,
          to_thread_id, to_title, to_project, pair_key,
          delivery, body, reply_to_id, meta_kind, meta_json,
          status, status_reason, error, batch_id, coalesced_count, coalesced_into_bus_message_id,
          throttled, follow_up_id, v2_message_id, turn_id, target_busy_state,
          counts_for_wake, created_at, created_at_ms, updated_at, updated_at_ms,
          delivered_at, delivered_at_ms
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?
        )`,
      )
      .run(
        input.busMessageId,
        input.clientCommandId ?? null,
        input.fromConversationId,
        input.fromTitle,
        input.fromProject ?? null,
        input.toConversationId,
        input.toTitle,
        input.toProject ?? null,
        pairKey,
        input.delivery,
        input.body,
        input.replyTo ?? null,
        input.metaKind ?? null,
        input.metaJson ?? null,
        input.status,
        statusReason,
        input.error ?? null,
        input.batchId ?? null,
        input.coalescedCount ?? null,
        input.coalescedIntoBusMessageId ?? null,
        input.throttled ? 1 : 0,
        input.followUpId ?? null,
        input.v2MessageId ?? null,
        input.turnId ?? null,
        input.targetBusyState ?? null,
        input.countsForWake ? 1 : 0,
        createdAt,
        input.createdAtMs,
        createdAt,
        input.createdAtMs,
        deliveredAt,
        input.deliveredAtMs ?? null,
      );
    const created = this.getMessage(input.busMessageId);
    if (!created) {
      throw new Error(`Failed to read inserted session message: ${input.busMessageId}`);
    }
    return created;
  }

  reserveEndpoint(command: SessionEndpointCommand, busMessageId: string, now: number, validateFresh?:()=>void): EndpointRecord & {fresh:boolean} {
    const {body, ...metadata} = command;
    const encoded = stableEndpointJson(metadata);
    if (Buffer.byteLength(encoded) > 64 * 1024) throw new Error("会话动作元数据过长。");
    return this.withTransaction(() => {
      const old = this.db.prepare(`SELECT bus_message_id, endpoint_request, body FROM session_messages
        WHERE endpoint_owner=? AND endpoint_scope=? AND endpoint_source=? AND endpoint_action=?`)
        .get(command.assistantId,command.scopeId,command.sourceKey,command.actionKey);
      if (old) {
        if (old.endpoint_request !== encoded || old.body !== body) throw new Error("同一逻辑动作的目标、版本、权限或内容冲突，须重新核对。");
        return {...this.getEndpoint(command.assistantId,String(old.bus_message_id))!,fresh:false};
      }
      // A new business action must pass its current fact/revision gate before an effect is reserved.
      validateFresh?.();
      this.createMessage({
        busMessageId, fromConversationId:sessionEndpointControlId(command,command.from),fromTitle:command.from.kind,
        toConversationId:sessionEndpointControlId(command,command.to),toTitle:command.to.kind,
        body,delivery:command.delivery ?? "steer",metaKind:"endpoint."+command.operation,
        status:"queued",countsForWake:false,createdAtMs:now,
      });
      const receipt: SessionEndpointReceipt = {busMessageId,state:"queued"};
      this.db.prepare(`UPDATE session_messages SET endpoint_owner=?,endpoint_scope=?,endpoint_source=?,endpoint_action=?,
        endpoint_request=?,endpoint_receipt=?,endpoint_state=? WHERE bus_message_id=?`)
        .run(command.assistantId,command.scopeId,command.sourceKey,command.actionKey,encoded,JSON.stringify(receipt),receipt.state,busMessageId);
      return {...this.getEndpoint(command.assistantId,busMessageId)!,fresh:true};
    });
  }

  /** Exact durable logical action lookup; no reservation, delivery or retry. */
  getEndpointBySource(owner:string,scopeId:string,sourceKey:string,actionKey:string):EndpointRecord|undefined {
    const row=this.db.prepare(`SELECT bus_message_id FROM session_messages
      WHERE endpoint_owner=? AND endpoint_scope=? AND endpoint_source=? AND endpoint_action=?`)
      .get(owner,scopeId,sourceKey,actionKey);
    return row?this.getEndpoint(owner,String(row.bus_message_id)):undefined;
  }

  getEndpoint(owner: string, id: string): EndpointRecord | undefined {
    const row = this.db.prepare(`SELECT body,endpoint_request,endpoint_receipt,endpoint_epoch,endpoint_attempts,endpoint_next_turn,endpoint_hold
      FROM session_messages WHERE bus_message_id=? AND endpoint_owner=?`).get(id,owner);
    if (!row) return;
    return {command:{...JSON.parse(String(row.endpoint_request)),body:String(row.body)},receipt:JSON.parse(String(row.endpoint_receipt)),
      epoch:Number(row.endpoint_epoch),attempts:Number(row.endpoint_attempts),nextTurn:!!row.endpoint_next_turn,held:!!row.endpoint_hold};
  }

  resumeEndpointWakes(owner:string,to?:string):void {
    // Explicit log_only stays held for an intentional continue, never a background poll.
    this.db.prepare(`UPDATE session_messages SET endpoint_hold=0,endpoint_after_ms=0,endpoint_attempts=0
      WHERE endpoint_owner=? AND endpoint_state IN ('queued','deferred') AND delivery!='log_only' ${to?"AND to_thread_id=?":""}`)
      .run(owner,...(to?[to]:[]));
  }
  readyEndpointIds(owner: string, now: number, reconcile: boolean): string[] {
    return this.db.prepare(`SELECT bus_message_id FROM session_messages WHERE endpoint_owner=? AND endpoint_hold=0 AND endpoint_after_ms<=?
      AND endpoint_state IN ('queued','deferred'${reconcile ? ",'unknown','accepted'" : ""})
      ORDER BY CASE WHEN meta_kind='endpoint.cancel' AND endpoint_state IN ('queued','deferred') THEN 0 ELSE 1 END, endpoint_after_ms, created_at_ms, rowid LIMIT 64`).all(owner,now).map(x=>String(x.bus_message_id));
  }

  delayEndpointInspection(old:EndpointRecord,afterMs:number):void{
    // Scheduling only, not a logical transition; preserve epoch for a racing native ack.
    this.db.prepare("UPDATE session_messages SET endpoint_after_ms=? WHERE bus_message_id=? AND endpoint_owner=? AND endpoint_epoch=?")
      .run(afterMs,old.receipt.busMessageId,old.command.assistantId,old.epoch);
  }

  // Guard the actual boundary with a database CAS, not an in-memory per-process lock.
  // If the process dies after this claim, 'unknown' is durable and must be reconciled, never replayed.
  advanceEndpoint(old: EndpointRecord, r: SessionEndpointReceipt, now: number,
    options: {attempt?:boolean; nextTurn?:boolean; hold?:boolean; afterMs?:number; countsForWake?:boolean} = {}): EndpointRecord & {applied:boolean} {
    const status = r.state === "deferred" ? "logged_only" : r.state;
    const changed = this.db.prepare(`UPDATE session_messages SET endpoint_state=?,endpoint_receipt=?,status=?,status_reason=?,endpoint_epoch=endpoint_epoch+1,
      endpoint_attempts=endpoint_attempts+?,endpoint_next_turn=?,endpoint_hold=?,endpoint_after_ms=?,counts_for_wake=?,wake_at_ms=CASE WHEN ? THEN ? ELSE wake_at_ms END,updated_at=?,updated_at_ms=?
      WHERE bus_message_id=? AND endpoint_owner=? AND endpoint_epoch=?`).run(r.state,JSON.stringify(r),status,r.detail ?? null,
      options.attempt ? 1:0, (options.nextTurn ?? old.nextTurn) ? 1:0,(options.hold ?? old.held) ? 1:0,options.afterMs ?? 0,
      options.countsForWake || (r.state==="unknown" && old.attempts>0) || ["consumed","accepted","stopped"].includes(r.state) ? 1:0,options.attempt?1:0,now,
      toIso(now),now,r.busMessageId,old.command.assistantId,old.epoch);
    return {...this.getEndpoint(old.command.assistantId,r.busMessageId)!,applied:changed.changes===1};
  }

  /** Host-only proof from a typed native input observation. An unrelated target or a new
   * attempt must never consume/reassign an earlier logical command. No text lookup. */
  recordNativeInput(id:string, target:string, attempt:string, state:"consumed"|"unknown", reference?:string):boolean {
    if(!attempt || (state==="consumed" && !reference))return false;
    const result=this.db.prepare(`UPDATE session_messages SET native_input_state=?,native_input_attempt=?,native_input_ref=?
      WHERE bus_message_id=? AND endpoint_owner IS NULL AND to_thread_id=? AND (native_input_attempt IS NULL OR native_input_attempt=?)
      AND (native_input_state IS NULL OR native_input_state='unknown' OR (native_input_state='consumed' AND ?='consumed' AND native_input_ref=?))`)
      .run(state,attempt,reference??null,id,target,attempt,state,reference??null);
    return result.changes===1;
  }
  nativeInput(id:string,target:string):{state:"consumed"|"unknown";attemptId:string}|undefined{
    const row=this.db.prepare("SELECT native_input_state s,native_input_attempt a FROM session_messages WHERE bus_message_id=? AND to_thread_id=? AND endpoint_owner IS NULL").get(id,target);
    return row && typeof row.a==="string" && (row.s==="consumed"||row.s==="unknown")?{state:row.s,attemptId:row.a}:undefined;
  }

  claimUndeliveredNotice(id:string,now:number): boolean {
    return this.db.prepare("UPDATE session_messages SET status='unknown',updated_at_ms=?,updated_at=?,wake_at_ms=? WHERE bus_message_id=? AND endpoint_owner IS NULL AND status IN ('blocked_muted','blocked_circuit_open','not_delivered')").run(now,toIso(now),now,id).changes===1;
  }

  findByClientCommandId(
    fromThreadId: string,
    clientCommandId: string,
  ): StoredSessionMessage | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM session_messages
         WHERE from_thread_id = ? AND client_command_id = ?
         LIMIT 1`,
      )
      .get(fromThreadId, clientCommandId) as unknown as MessageRow | undefined;
    return row ? rowToStoredMessage(row) : undefined;
  }

  getMessage(busMessageId: string): StoredSessionMessage | undefined {
    const row = this.db
      .prepare("SELECT * FROM session_messages WHERE bus_message_id = ?")
      .get(busMessageId) as unknown as MessageRow | undefined;
    return row ? rowToStoredMessage(row) : undefined;
  }

  updateMessage(busMessageId: string, patch: UpdateSessionMessagePatch): StoredSessionMessage {
    const assignments: string[] = ["updated_at = ?", "updated_at_ms = ?"];
    const params: Array<string | number | null> = [toIso(patch.updatedAtMs), patch.updatedAtMs];

    if (patch.status !== undefined) {
      assignments.push("status = ?");
      params.push(patch.status);
    }
    if (patch.statusReason !== undefined) {
      assignments.push("status_reason = ?");
      params.push(patch.statusReason);
    }
    if (patch.error !== undefined) {
      assignments.push("error = ?");
      params.push(patch.error);
      if (patch.statusReason === undefined) {
        assignments.push("status_reason = ?");
        params.push(patch.error);
      }
    }
    if (patch.batchId !== undefined) {
      assignments.push("batch_id = ?");
      params.push(patch.batchId);
    }
    if (patch.coalescedCount !== undefined) {
      assignments.push("coalesced_count = ?");
      params.push(patch.coalescedCount);
    }
    if (patch.coalescedIntoBusMessageId !== undefined) {
      assignments.push("coalesced_into_bus_message_id = ?");
      params.push(patch.coalescedIntoBusMessageId);
    }
    if (patch.throttled !== undefined) {
      assignments.push("throttled = ?");
      params.push(patch.throttled ? 1 : 0);
    }
    if (patch.followUpId !== undefined) {
      assignments.push("follow_up_id = ?");
      params.push(patch.followUpId);
    }
    if (patch.v2MessageId !== undefined) {
      assignments.push("v2_message_id = ?");
      params.push(patch.v2MessageId);
    }
    if (patch.turnId !== undefined) {
      assignments.push("turn_id = ?");
      params.push(patch.turnId);
    }
    if (patch.targetBusyState !== undefined) {
      assignments.push("target_busy_state = ?");
      params.push(patch.targetBusyState);
    }
    if (patch.countsForWake !== undefined) {
      assignments.push("counts_for_wake = ?");
      params.push(patch.countsForWake ? 1 : 0);
    }
    if (patch.deliveredAtMs !== undefined) {
      assignments.push("delivered_at = ?", "delivered_at_ms = ?");
      params.push(patch.deliveredAtMs !== null ? toIso(patch.deliveredAtMs) : null, patch.deliveredAtMs);
    }

    params.push(busMessageId);
    const result = this.db
      .prepare(`UPDATE session_messages SET ${assignments.join(", ")} WHERE bus_message_id = ?`)
      .run(...params);
    if (result.changes === 0) {
      throw new Error(`Session message not found: ${busMessageId}`);
    }
    const updated = this.getMessage(busMessageId);
    if (!updated) {
      throw new Error(`Failed to reload updated session message: ${busMessageId}`);
    }
    return updated;
  }

  deleteMessage(busMessageId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM session_messages WHERE bus_message_id = ?")
      .run(busMessageId);
    return result.changes > 0;
  }

  listByBatchId(batchId: string): StoredSessionMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM session_messages
         WHERE batch_id = ?
         ORDER BY created_at_ms ASC, bus_message_id ASC`,
      )
      .all(batchId) as unknown as MessageRow[];
    return rows.map(rowToStoredMessage);
  }

  listMessages(query: ListSessionMessagesQuery): ListSessionMessagesResult {
    const direction = query.direction ?? "all";
    if (direction !== "inbox" && direction !== "outbox" && direction !== "all") {
      throw new Error(`Invalid direction: ${String(direction)}`);
    }
    const rawLimit = query.limit ?? DEFAULT_LIST_MESSAGES_LIMIT;
    if (!Number.isFinite(rawLimit)) {
      throw new Error(`Invalid limit: ${String(rawLimit)}`);
    }
    const limit = Math.max(1, Math.min(MAX_LIST_MESSAGES_LIMIT, Math.trunc(rawLimit)));

    const where: string[] = ["endpoint_owner IS NULL"];
    const params: Array<string | number> = [];

    if (direction === "inbox") {
      where.push("to_thread_id = ?");
      params.push(query.threadId);
      if (query.peerConversationId) {
        where.push("from_thread_id = ?");
        params.push(query.peerConversationId);
      }
    } else if (direction === "outbox") {
      where.push("from_thread_id = ?");
      params.push(query.threadId);
      if (query.peerConversationId) {
        where.push("to_thread_id = ?");
        params.push(query.peerConversationId);
      }
    } else {
      where.push("(from_thread_id = ? OR to_thread_id = ?)");
      params.push(query.threadId, query.threadId);
      if (query.peerConversationId) {
        where.push("pair_key = ?");
        params.push(makeSessionMessagePairKey(query.threadId, query.peerConversationId));
      }
    }

    if (query.messageId) {
      where.push("bus_message_id = ?");
      params.push(query.messageId);
    }

    if (query.beforeCursor !== undefined) {
      const cursor = decodeCursor(query.beforeCursor);
      where.push("(created_at_ms < ? OR (created_at_ms = ? AND bus_message_id < ?))");
      params.push(cursor.createdAtMs, cursor.createdAtMs, cursor.busMessageId);
    }

    params.push(limit + 1);
    const rows = this.db
      .prepare(
        `SELECT * FROM session_messages
         WHERE ${where.join(" AND ")}
         ORDER BY created_at_ms DESC, bus_message_id DESC
         LIMIT ?`,
      )
      .all(...params) as unknown as MessageRow[];

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items = pageRows.map(rowToStoredMessage);
    const last = items[items.length - 1];
    return {
      items,
      hasMore,
      ...(hasMore && last ? { nextCursor: encodeCursor(last.createdAtMs, last.busMessageId) } : {}),
    };
  }

  countTargetMessagesSince(toThreadId: string, sinceMs: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM session_messages
         WHERE to_thread_id = ?
           AND coalesce(wake_at_ms,created_at_ms) >= ?
           AND counts_for_wake = 1`,
      )
      .get(toThreadId, sinceMs) as unknown as { count: number };
    return Number(row.count);
  }

  countPairExchangesSince(threadA: string, threadB: string, sinceMs: number): number {
    const pairKey = makeSessionMessagePairKey(threadA, threadB);
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM session_messages
         WHERE pair_key = ?
           AND coalesce(wake_at_ms,created_at_ms) >= ?
           AND counts_for_wake = 1`,
      )
      .get(pairKey, sinceMs) as unknown as { count: number };
    return Number(row.count);
  }

  private getControlRow(threadId: string): ControlRow | undefined {
    return this.db
      .prepare("SELECT * FROM session_message_controls WHERE thread_id = ?")
      .get(threadId) as unknown as ControlRow | undefined;
  }

  private upsertControlRow(row: {
    threadId: string;
    incomingMuted: boolean;
    circuitOpen: boolean;
    circuitOpenUntilMs: number | null;
    circuitReason: string | null;
    recentExchangeCount: number;
    windowStartedAtMs: number | null;
    throttledUntilMs: number | null;
    updatedAtMs: number;
  }): ControlRow {
    this.db
      .prepare(
        `INSERT INTO session_message_controls (
          thread_id, incoming_muted, circuit_open, circuit_open_until_ms,
          circuit_reason, recent_exchange_count, window_started_at_ms,
          throttled_until_ms, updated_at, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          incoming_muted = excluded.incoming_muted,
          circuit_open = excluded.circuit_open,
          circuit_open_until_ms = excluded.circuit_open_until_ms,
          circuit_reason = excluded.circuit_reason,
          recent_exchange_count = excluded.recent_exchange_count,
          window_started_at_ms = excluded.window_started_at_ms,
          throttled_until_ms = excluded.throttled_until_ms,
          updated_at = excluded.updated_at,
          updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        row.threadId,
        row.incomingMuted ? 1 : 0,
        row.circuitOpen ? 1 : 0,
        row.circuitOpenUntilMs,
        row.circuitReason,
        row.recentExchangeCount,
        row.windowStartedAtMs,
        row.throttledUntilMs,
        toIso(row.updatedAtMs),
        row.updatedAtMs,
      );
    const saved = this.getControlRow(row.threadId);
    if (!saved) {
      throw new Error(`Failed to reload session message control: ${row.threadId}`);
    }
    return saved;
  }

  private expireCircuitIfNeeded(row: ControlRow, nowMs: number): ControlRow {
    if (
      row.circuit_open === 1 &&
      row.circuit_open_until_ms !== null &&
      row.circuit_open_until_ms <= nowMs
    ) {
      return this.upsertControlRow({
        threadId: row.thread_id,
        incomingMuted: row.incoming_muted === 1,
        circuitOpen: false,
        circuitOpenUntilMs: null,
        circuitReason: null,
        recentExchangeCount: 0,
        windowStartedAtMs: nowMs,
        throttledUntilMs:
          row.throttled_until_ms !== null && row.throttled_until_ms > nowMs
            ? row.throttled_until_ms
            : null,
        updatedAtMs: nowMs,
      });
    }
    return row;
  }

  private listActiveCircuitPeers(threadId: string, nowMs: number): string[] {
    const pairRows = this.db
      .prepare("SELECT * FROM session_message_controls WHERE thread_id LIKE ? AND circuit_open = 1")
      .all(`${PAIR_CONTROL_PREFIX}%`) as unknown as ControlRow[];
    const peers: string[] = [];
    for (const pairRow of pairRows) {
      const threads = parsePairKeyFromControlId(pairRow.thread_id);
      if (!threads) continue;
      if (threads[0] !== threadId && threads[1] !== threadId) continue;
      const normalized = this.expireCircuitIfNeeded(pairRow, nowMs);
      if (
        normalized.circuit_open === 1 &&
        (normalized.circuit_open_until_ms === null || normalized.circuit_open_until_ms > nowMs)
      ) {
        peers.push(threads[0] === threadId ? threads[1] : threads[0]);
      }
    }
    return peers;
  }

  getControl(threadId: string, nowMs = Date.now()): SessionMessageControlState {
    const existing = this.getControlRow(threadId);
    if (!existing) {
      return {
        conversationId: threadId,
        muted: false,
        circuitOpen: false,
        recentExchangeCount: 0,
        updatedAt: toIso(nowMs),
      };
    }
    const normalized = this.expireCircuitIfNeeded(existing, nowMs);
    const circuitPeers =
      normalized.circuit_open === 1 && !threadId.startsWith(PAIR_CONTROL_PREFIX) && threadId !== GLOBAL_SESSION_MESSAGE_CONTROL_ID
        ? this.listActiveCircuitPeers(threadId, nowMs)
        : undefined;
    return rowToControlState(normalized, nowMs, circuitPeers);
  }

  getPairControl(threadA: string, threadB: string, nowMs = Date.now()): PairControlSnapshot {
    const pairKey = makeSessionMessagePairKey(threadA, threadB);
    const controlId = makePairControlId(threadA, threadB);
    const existing = this.getControlRow(controlId);
    if (!existing) {
      return {
        pairKey,
        circuitOpen: false,
        recentExchangeCount: 0,
        updatedAtMs: nowMs,
      };
    }
    const normalized = this.expireCircuitIfNeeded(existing, nowMs);
    const circuitActive =
      normalized.circuit_open === 1 &&
      (normalized.circuit_open_until_ms === null || normalized.circuit_open_until_ms > nowMs);
    return {
      pairKey,
      circuitOpen: circuitActive,
      ...(circuitActive && normalized.circuit_open_until_ms !== null
        ? { circuitOpenUntilMs: normalized.circuit_open_until_ms }
        : {}),
      ...(circuitActive && normalized.circuit_reason !== null
        ? { circuitReason: normalized.circuit_reason }
        : {}),
      recentExchangeCount: normalized.recent_exchange_count,
      ...(normalized.window_started_at_ms !== null
        ? { windowStartedAtMs: normalized.window_started_at_ms }
        : {}),
      updatedAtMs: normalized.updated_at_ms,
    };
  }

  isGlobalPaused(nowMs = Date.now()): boolean {
    return this.getControl(GLOBAL_SESSION_MESSAGE_CONTROL_ID, nowMs).muted;
  }

  setGlobalPaused(paused: boolean, nowMs = Date.now()): SessionMessageControlState {
    return this.setMuted(GLOBAL_SESSION_MESSAGE_CONTROL_ID, paused, nowMs);
  }

  setMuted(threadId: string, muted: boolean, nowMs = Date.now()): SessionMessageControlState {
    const existing = this.getControlRow(threadId);
    const normalized = existing ? this.expireCircuitIfNeeded(existing, nowMs) : undefined;
    const saved = this.upsertControlRow({
      threadId,
      incomingMuted: muted,
      circuitOpen: normalized?.circuit_open === 1,
      circuitOpenUntilMs: normalized?.circuit_open_until_ms ?? null,
      circuitReason: normalized?.circuit_reason ?? null,
      recentExchangeCount: normalized?.recent_exchange_count ?? 0,
      windowStartedAtMs: normalized?.window_started_at_ms ?? null,
      throttledUntilMs:
        normalized?.throttled_until_ms !== null &&
        normalized?.throttled_until_ms !== undefined &&
        normalized.throttled_until_ms > nowMs
          ? normalized.throttled_until_ms
          : null,
      updatedAtMs: nowMs,
    });
    return rowToControlState(
      saved,
      nowMs,
      saved.circuit_open === 1 && !threadId.startsWith(PAIR_CONTROL_PREFIX) && threadId !== GLOBAL_SESSION_MESSAGE_CONTROL_ID
        ? this.listActiveCircuitPeers(threadId, nowMs)
        : undefined,
    );
  }

  setThrottledUntil(
    threadId: string,
    untilMs: number,
    nowMs = Date.now(),
  ): SessionMessageControlState {
    const existing = this.getControlRow(threadId);
    const normalized = existing ? this.expireCircuitIfNeeded(existing, nowMs) : undefined;
    const effectiveUntil = Math.max(normalized?.throttled_until_ms ?? 0, untilMs);
    const saved = this.upsertControlRow({
      threadId,
      incomingMuted: normalized?.incoming_muted === 1,
      circuitOpen: normalized?.circuit_open === 1,
      circuitOpenUntilMs: normalized?.circuit_open_until_ms ?? null,
      circuitReason: normalized?.circuit_reason ?? null,
      recentExchangeCount: normalized?.recent_exchange_count ?? 0,
      windowStartedAtMs: normalized?.window_started_at_ms ?? null,
      throttledUntilMs: effectiveUntil,
      updatedAtMs: nowMs,
    });
    return rowToControlState(
      saved,
      nowMs,
      saved.circuit_open === 1 && !threadId.startsWith(PAIR_CONTROL_PREFIX) && threadId !== GLOBAL_SESSION_MESSAGE_CONTROL_ID
        ? this.listActiveCircuitPeers(threadId, nowMs)
        : undefined,
    );
  }

  openPairCircuit(args: {
    threadA: string;
    threadB: string;
    untilMs: number;
    reason: string;
    recentExchangeCount: number;
    windowStartedAtMs: number;
    nowMs: number;
  }): {
    pair: PairControlSnapshot;
    controlA: SessionMessageControlState;
    controlB: SessionMessageControlState;
  } {
    return this.withTransaction(() => {
      const pairControlId = makePairControlId(args.threadA, args.threadB);
      this.upsertControlRow({
        threadId: pairControlId,
        incomingMuted: false,
        circuitOpen: true,
        circuitOpenUntilMs: args.untilMs,
        circuitReason: args.reason,
        recentExchangeCount: args.recentExchangeCount,
        windowStartedAtMs: args.windowStartedAtMs,
        throttledUntilMs: null,
        updatedAtMs: args.nowMs,
      });
      const controlA = this.applyThreadCircuit(args.threadA, args);
      const controlB = this.applyThreadCircuit(args.threadB, args);
      return {
        pair: this.getPairControl(args.threadA, args.threadB, args.nowMs),
        controlA,
        controlB,
      };
    });
  }

  private applyThreadCircuit(
    threadId: string,
    args: {
      untilMs: number;
      reason: string;
      recentExchangeCount: number;
      windowStartedAtMs: number;
      nowMs: number;
    },
  ): SessionMessageControlState {
    const existing = this.getControlRow(threadId);
    const normalized = existing ? this.expireCircuitIfNeeded(existing, args.nowMs) : undefined;
    const untilMs = Math.max(normalized?.circuit_open_until_ms ?? 0, args.untilMs);
    const saved = this.upsertControlRow({
      threadId,
      incomingMuted: normalized?.incoming_muted === 1,
      circuitOpen: true,
      circuitOpenUntilMs: untilMs,
      circuitReason: args.reason,
      recentExchangeCount: Math.max(
        normalized?.recent_exchange_count ?? 0,
        args.recentExchangeCount,
      ),
      windowStartedAtMs: normalized?.window_started_at_ms ?? args.windowStartedAtMs,
      throttledUntilMs:
        normalized?.throttled_until_ms !== null &&
        normalized?.throttled_until_ms !== undefined &&
        normalized.throttled_until_ms > args.nowMs
          ? normalized.throttled_until_ms
          : null,
      updatedAtMs: args.nowMs,
    });
    return rowToControlState(saved, args.nowMs, this.listActiveCircuitPeers(threadId, args.nowMs));
  }

  resetCircuit(
    threadId: string,
    nowMs = Date.now(),
  ): {
    control: SessionMessageControlState;
    affectedPeers: SessionMessageControlState[];
  } {
    return this.withTransaction(() => {
      const existing = this.getControlRow(threadId);
      const saved = this.upsertControlRow({
        threadId,
        incomingMuted: existing?.incoming_muted === 1,
        circuitOpen: false,
        circuitOpenUntilMs: null,
        circuitReason: null,
        recentExchangeCount: 0,
        windowStartedAtMs: nowMs,
        throttledUntilMs:
          existing?.throttled_until_ms !== null &&
          existing?.throttled_until_ms !== undefined &&
          existing.throttled_until_ms > nowMs
            ? existing.throttled_until_ms
            : null,
        updatedAtMs: nowMs,
      });

      const pairRows = this.db
        .prepare("SELECT * FROM session_message_controls WHERE thread_id LIKE ?")
        .all(`${PAIR_CONTROL_PREFIX}%`) as unknown as ControlRow[];

      const peersToReconcile = new Set<string>();
      const activePairRows: Array<{ threads: [string, string]; row: ControlRow }> = [];

      for (const pairRow of pairRows) {
        const threads = parsePairKeyFromControlId(pairRow.thread_id);
        if (!threads) continue;
        if (threads[0] === threadId || threads[1] === threadId) {
          this.upsertControlRow({
            threadId: pairRow.thread_id,
            incomingMuted: false,
            circuitOpen: false,
            circuitOpenUntilMs: null,
            circuitReason: null,
            recentExchangeCount: 0,
            windowStartedAtMs: nowMs,
            throttledUntilMs: null,
            updatedAtMs: nowMs,
          });
          peersToReconcile.add(threads[0] === threadId ? threads[1] : threads[0]);
          continue;
        }
        const normalized = this.expireCircuitIfNeeded(pairRow, nowMs);
        if (normalized.circuit_open === 1) {
          activePairRows.push({ threads, row: normalized });
        }
      }

      const affectedPeers: SessionMessageControlState[] = [];
      for (const peerId of peersToReconcile) {
        const peerRow = this.getControlRow(peerId);
        if (!peerRow) continue;
        const remaining = activePairRows.filter(
          (item) => item.threads[0] === peerId || item.threads[1] === peerId,
        );
        if (remaining.length === 0) {
          const updatedPeer = this.upsertControlRow({
            threadId: peerId,
            incomingMuted: peerRow.incoming_muted === 1,
            circuitOpen: false,
            circuitOpenUntilMs: null,
            circuitReason: null,
            recentExchangeCount: 0,
            windowStartedAtMs: nowMs,
            throttledUntilMs:
              peerRow.throttled_until_ms !== null && peerRow.throttled_until_ms > nowMs
                ? peerRow.throttled_until_ms
                : null,
            updatedAtMs: nowMs,
          });
          affectedPeers.push(rowToControlState(updatedPeer, nowMs));
        } else {
          let maxUntilMs: number | null = null;
          let reason: string | null = peerRow.circuit_reason;
          let maxCount = 0;
          const remainingPeers: string[] = [];
          for (const item of remaining) {
            remainingPeers.push(item.threads[0] === peerId ? item.threads[1] : item.threads[0]);
            if (
              item.row.circuit_open_until_ms !== null &&
              (maxUntilMs === null || item.row.circuit_open_until_ms > maxUntilMs)
            ) {
              maxUntilMs = item.row.circuit_open_until_ms;
              reason = item.row.circuit_reason;
            }
            maxCount = Math.max(maxCount, item.row.recent_exchange_count);
          }
          const updatedPeer = this.upsertControlRow({
            threadId: peerId,
            incomingMuted: peerRow.incoming_muted === 1,
            circuitOpen: true,
            circuitOpenUntilMs: maxUntilMs,
            circuitReason: reason,
            recentExchangeCount: maxCount,
            windowStartedAtMs: peerRow.window_started_at_ms,
            throttledUntilMs:
              peerRow.throttled_until_ms !== null && peerRow.throttled_until_ms > nowMs
                ? peerRow.throttled_until_ms
                : null,
            updatedAtMs: nowMs,
          });
          affectedPeers.push(rowToControlState(updatedPeer, nowMs, remainingPeers));
        }
      }

      return {
        control: rowToControlState(saved, nowMs),
        affectedPeers,
      };
    });
  }
}
