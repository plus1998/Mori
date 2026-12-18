import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { MAX_EXPLICIT_CODEX_SUBAGENTS } from "../shared/mori-subagent-mention";
import { MAX_PROJECT_SUBAGENT_ROSTER } from "../shared/project-subagent-config";

/** This is a local proof ledger, not a replay queue. No tokens or prompts. */
export type CodexLoginDispatchStatus = "accepted" | "attempted" | "confirmed" | "not_sent" | "unknown";
export interface CodexLoginDispatchIntent {
  threadId: string;
  requestId: string;
  /** First send and continuation use differently scoped command identities. */
  start: boolean;
  requestFingerprint: string;
  rosterRevision: number;
  roleId: string;
  /** Default/legacy: explicit references. Roster includes exact enabled roles on a fresh ordinary turn. */
  scope?: "roster";
  /** Stable identities in selection order. Legacy one-role receipts omit it. */
  roleIds?: readonly string[];
  messageId?: string;
  /** A named Login or gateway turn is valid only on the accepted main binding. */
  mainBindingFingerprint?: string;
}
export interface CodexLoginDispatchReceipt extends CodexLoginDispatchIntent {
  roleIds: readonly string[];
  status: CodexLoginDispatchStatus;
  nativeThreadId?: string;
  nativeTurnId?: string;
  /** Identifies the current explicitly requested retry. Older callbacks cannot settle it. */
  retryKey?: string;
}
type DispatchRow = {
  thread_id: string; request_id: string; first_send: number; request_fingerprint: string; roster_revision: number;
  role_id: string; role_ids_json: string | null; message_id: string | null; native_thread_id: string | null; native_turn_id: string | null;
  status: CodexLoginDispatchStatus; main_binding_fingerprint: string | null; role_scope: "roster" | null;
  retry_key: string | null;
};
export interface CodexRosterCleanupReceipt {
  thread_id: string;
  workspace_path: string;
  native_thread_id: string | null;
  verified_closed: number;
  ownership_proof: number;
  permanent: number;
}
export interface CodexRosterBootIdentity { host: string; boot: string }
export interface CodexRosterUse {
  runtime_id: string;
  slot: string;
  native_thread_id: string | null;
  host: string | null;
  boot: string | null;
}
const okToken = (value: string): boolean => value.length > 0 && value.length <= 512 && !/[\x00-\x1f\x7f]/u.test(value);

function validRoleIds(ids: readonly string[], scope?: "roster" | null): boolean {
  return ids.length > 0 && ids.length <= (scope === "roster" ? MAX_PROJECT_SUBAGENT_ROSTER : MAX_EXPLICIT_CODEX_SUBAGENTS) &&
    new Set(ids).size === ids.length && ids.every(id => typeof id === "string" && okToken(id));
}
function encodedRoleGroup(ids: readonly string[]): string | null {
  return ids.length === 1 ? null : JSON.stringify(ids);
}
/** A full roster grants membership, not an invocation order. The recorded array is still
 * used verbatim when claiming the receipt; legacy explicitly picked groups are ordered. */
export function sameCodexDispatchRoles(receipt: Pick<CodexLoginDispatchReceipt, "roleIds" | "scope">,
  current: readonly string[] | undefined): boolean {
  if (!current || !validRoleIds(current, receipt.scope) || !validRoleIds(receipt.roleIds, receipt.scope) ||
      receipt.roleIds.length !== current.length) return false;
  if (receipt.scope !== "roster") return receipt.roleIds.every((id, index) => current[index] === id);
  const membership = new Set(current);
  return receipt.roleIds.every(id => membership.has(id));
}
/** Keep existing single-role idempotency hashes valid across upgrades. */
export const codexDispatchRoleFingerprintPart = (roleIds: readonly string[]): string | readonly string[] =>
  roleIds.length === 1 ? roleIds[0]! : roleIds;

/** SHA-256, not the UI/cache hash, since equality authorizes idempotence. */
export function codexLoginIntentFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export class CodexLoginLifecycleStore {
  constructor(private readonly db: DatabaseSync) {}
  initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS codex_login_dispatch_receipts (
        request_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, first_send INTEGER NOT NULL CHECK(first_send IN (0,1)),
        request_fingerprint TEXT NOT NULL, roster_revision INTEGER NOT NULL CHECK(roster_revision >= 1),
        role_id TEXT NOT NULL, role_ids_json TEXT, role_scope TEXT CHECK(role_scope IS NULL OR role_scope='roster'), message_id TEXT, native_thread_id TEXT, native_turn_id TEXT,
        main_binding_fingerprint TEXT,
        status TEXT NOT NULL CHECK(status IN ('accepted','attempted','confirmed','not_sent','unknown'))
      );
      CREATE INDEX IF NOT EXISTS codex_login_dispatch_status ON codex_login_dispatch_receipts(status)
        WHERE status IN ('accepted','attempted');
      CREATE INDEX IF NOT EXISTS codex_login_dispatch_thread ON codex_login_dispatch_receipts(thread_id);
      CREATE UNIQUE INDEX IF NOT EXISTS codex_login_dispatch_message ON codex_login_dispatch_receipts(thread_id,message_id)
        WHERE message_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS codex_login_manual_retries (
        retry_key TEXT PRIMARY KEY, request_id TEXT NOT NULL, request_fingerprint TEXT NOT NULL,
        FOREIGN KEY (request_id) REFERENCES codex_login_dispatch_receipts(request_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS codex_login_manual_retries_request ON codex_login_manual_retries(request_id);
      CREATE TABLE IF NOT EXISTS codex_roster_cleanup (
        thread_id TEXT PRIMARY KEY, workspace_path TEXT NOT NULL, native_thread_id TEXT,
        verified_closed INTEGER NOT NULL DEFAULT 0 CHECK(verified_closed IN (0,1)),
        ownership_proof INTEGER NOT NULL DEFAULT 0 CHECK(ownership_proof IN (0,1)),
        permanent INTEGER NOT NULL DEFAULT 0 CHECK(permanent IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS codex_roster_scopes (
        thread_id TEXT PRIMARY KEY, workspace_path TEXT NOT NULL,
        tracked_from_creation INTEGER NOT NULL CHECK(tracked_from_creation IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS codex_roster_native_uses (
        thread_id TEXT NOT NULL, runtime_id TEXT NOT NULL, slot TEXT NOT NULL,
        native_thread_id TEXT, host TEXT, boot TEXT,
        PRIMARY KEY(thread_id,runtime_id,slot)
      );
      CREATE INDEX IF NOT EXISTS codex_roster_native_uses_runtime ON codex_roster_native_uses(runtime_id);
      CREATE INDEX IF NOT EXISTS codex_roster_native_uses_native ON codex_roster_native_uses(native_thread_id);
      CREATE TABLE IF NOT EXISTS codex_roster_tracking_epoch (
        id INTEGER PRIMARY KEY CHECK(id=1), host TEXT NOT NULL, boot TEXT NOT NULL
      );
    `);
    // Retain the existing Login proof ledger and its interrupted receipts.
    const columns = this.db.prepare("PRAGMA table_info(codex_login_dispatch_receipts)").all();
    if (!columns.some(column => column.name === "main_binding_fingerprint"))
      this.db.exec("ALTER TABLE codex_login_dispatch_receipts ADD COLUMN main_binding_fingerprint TEXT");
    if (!columns.some(column => column.name === "role_ids_json"))
      this.db.exec("ALTER TABLE codex_login_dispatch_receipts ADD COLUMN role_ids_json TEXT");
    if (!columns.some(column => column.name === "role_scope"))
      this.db.exec("ALTER TABLE codex_login_dispatch_receipts ADD COLUMN role_scope TEXT CHECK(role_scope IS NULL OR role_scope='roster')");
    if (!columns.some(column => column.name === "retry_key"))
      this.db.exec("ALTER TABLE codex_login_dispatch_receipts ADD COLUMN retry_key TEXT");
    const cleanupColumns = this.db.prepare("PRAGMA table_info(codex_roster_cleanup)").all();
    if (!cleanupColumns.some(column => column.name === "ownership_proof"))
      this.db.exec("ALTER TABLE codex_roster_cleanup ADD COLUMN ownership_proof INTEGER NOT NULL DEFAULT 0 CHECK(ownership_proof IN (0,1))");
  }

  accept(intent: CodexLoginDispatchIntent): void {
    const roles = intent.roleIds ?? [intent.roleId];
    if ((intent.scope !== undefined && intent.scope !== "roster") || !okToken(intent.threadId) || !okToken(intent.requestId) || !validRoleIds(roles, intent.scope) || roles[0] !== intent.roleId ||
        !/^[a-f0-9]{64}$/u.test(intent.requestFingerprint) ||
        (intent.mainBindingFingerprint !== undefined && !/^[a-f0-9]{64}$/u.test(intent.mainBindingFingerprint)) ||
        !Number.isSafeInteger(intent.rosterRevision) || intent.rosterRevision < 1)
      throw new Error("Invalid Codex SubAgents dispatch intent.");
    this.db.prepare(`
      INSERT INTO codex_login_dispatch_receipts
        (request_id,thread_id,first_send,request_fingerprint,roster_revision,role_id,role_ids_json,role_scope,message_id,main_binding_fingerprint,status)
      VALUES (?,?,?,?,?,?,?,?,?,?,'accepted')
    `).run(intent.requestId, intent.threadId, intent.start ? 1 : 0, intent.requestFingerprint, intent.rosterRevision,
      intent.roleId, encodedRoleGroup(roles), intent.scope ?? null, intent.messageId ?? null, intent.mainBindingFingerprint ?? null);
  }
  get(requestId: string): CodexLoginDispatchReceipt | undefined {
    const row = this.db.prepare("SELECT * FROM codex_login_dispatch_receipts WHERE request_id = ?").get(requestId) as DispatchRow | undefined;
    if (!row) return undefined;
    const roleIds: unknown = row.role_ids_json === null ? [row.role_id] : JSON.parse(row.role_ids_json);
    if (!Array.isArray(roleIds) || !validRoleIds(roleIds, row.role_scope) || roleIds[0] !== row.role_id)
      throw new Error("Invalid saved Codex SubAgents role group.");
    return {
      requestId: row.request_id, threadId: row.thread_id, start: Boolean(row.first_send), status: row.status,
      requestFingerprint: row.request_fingerprint, rosterRevision: row.roster_revision, roleId: row.role_id, roleIds,
      ...(row.role_scope === "roster" ? { scope: row.role_scope } : {}),
      ...(row.main_binding_fingerprint ? { mainBindingFingerprint: row.main_binding_fingerprint } : {}),
      ...(row.message_id ? { messageId: row.message_id } : {}),
      ...(row.native_thread_id ? { nativeThreadId: row.native_thread_id } : {}),
      ...(row.native_turn_id ? { nativeTurnId: row.native_turn_id } : {}),
      ...(row.retry_key ? { retryKey: row.retry_key } : {}),
    };
  }
  forMessage(threadId: string, messageId: string): CodexLoginDispatchReceipt | undefined {
    const key = this.db.prepare("SELECT request_id FROM codex_login_dispatch_receipts WHERE thread_id=? AND message_id=?")
      .get(threadId, messageId) as { request_id: string } | undefined;
    return key && this.get(key.request_id);
  }
  isManualRetryReplay(retryKey: string, requestId: string, fingerprint: string): boolean {
    const row = this.db.prepare("SELECT request_id, request_fingerprint FROM codex_login_manual_retries WHERE retry_key=?")
      .get(retryKey) as { request_id: string; request_fingerprint: string } | undefined;
    if (!row) return false;
    if (row.request_id !== requestId || row.request_fingerprint !== fingerprint)
      throw new Error("这次 Codex 重试请求已用于另一条消息；没有重发。");
    return true;
  }
  claimManualRetry(receipt: CodexLoginDispatchReceipt, retryKey: string, fingerprint: string): "claimed" | "replay" | "unavailable" {
    this.db.exec("SAVEPOINT codex_manual_retry");
    try {
      this.assertRosterOpen(receipt.threadId);
      let result: "claimed" | "replay" | "unavailable" = "unavailable";
      if (this.isManualRetryReplay(retryKey, receipt.requestId, fingerprint)) result = "replay";
      else if (receipt.messageId && receipt.status === "not_sent" &&
          this.db.prepare(`UPDATE codex_login_dispatch_receipts SET status='accepted', retry_key=?
            WHERE request_id=? AND thread_id=? AND message_id=? AND retry_key IS ? AND status='not_sent'
              AND native_thread_id IS NULL AND native_turn_id IS NULL`)
            .run(retryKey, receipt.requestId, receipt.threadId, receipt.messageId, receipt.retryKey ?? null).changes === 1) {
        this.db.prepare("INSERT INTO codex_login_manual_retries (retry_key,request_id,request_fingerprint) VALUES (?,?,?)")
          .run(retryKey, receipt.requestId, fingerprint);
        result = "claimed";
      }
      this.db.exec("RELEASE codex_manual_retry");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK TO codex_manual_retry; RELEASE codex_manual_retry");
      throw error;
    }
  }
  attempt(requestId: string, threadId: string, rosterRevision: number, roleSelection: string | readonly string[], nativeThreadId: string,
    mainBindingFingerprint?: string, scope?: "roster", retryKey?: string): boolean {
    const roles = typeof roleSelection === "string" ? [roleSelection] : roleSelection;
    if (!okToken(nativeThreadId) || !validRoleIds(roles, scope)) return false;
    return this.db.prepare(`UPDATE codex_login_dispatch_receipts SET native_thread_id=?, status='attempted'
      WHERE request_id=? AND thread_id=? AND roster_revision=? AND role_id=? AND role_ids_json IS ? AND role_scope IS ? AND status='accepted'
        AND retry_key IS ? AND (main_binding_fingerprint IS NULL OR main_binding_fingerprint = ?)`)
      .run(nativeThreadId, requestId, threadId, rosterRevision, roles[0]!, encodedRoleGroup(roles), scope ?? null, retryKey ?? null, mainBindingFingerprint ?? null).changes === 1;
  }
  confirm(requestId: string, threadId: string, nativeThreadId: string, nativeTurnId: string, retryKey?: string): boolean {
    if (!okToken(nativeTurnId)) return false;
    return this.db.prepare(`UPDATE codex_login_dispatch_receipts SET native_turn_id=?, status='confirmed'
      WHERE request_id=? AND thread_id=? AND native_thread_id=? AND retry_key IS ? AND status='attempted'`)
      .run(nativeTurnId, requestId, threadId, nativeThreadId, retryKey ?? null).changes === 1;
  }
  settleLocalFailure(requestId: string, threadId: string, retryKey?: string): CodexLoginDispatchReceipt | undefined {
    this.db.prepare(`UPDATE codex_login_dispatch_receipts
      SET status=CASE status WHEN 'accepted' THEN 'not_sent' ELSE 'unknown' END
      WHERE request_id=? AND thread_id=? AND retry_key IS ? AND status IN ('accepted','attempted')`).run(requestId, threadId, retryKey ?? null);
    const receipt = this.get(requestId);
    return receipt?.threadId === threadId && receipt.retryKey === retryKey ? receipt : undefined;
  }
  /** Absent native acknowledgment after restart never grants authority to replay. */
  confirmedUnfinalized(): CodexLoginDispatchReceipt[] {
    const rows = this.db.prepare(`SELECT receipt.request_id FROM codex_login_dispatch_receipts AS receipt
      INNER JOIN conversation_messages_v2 AS message ON message.conversation_id=receipt.thread_id AND message.message_id=receipt.message_id
      WHERE receipt.status='confirmed' AND message.is_deleted=0 AND
        (message.status='queued' OR (receipt.retry_key IS NOT NULL AND message.status='failed'))`).all() as Array<{ request_id: string }>;
    return rows.flatMap(row => {
      const receipt = this.get(row.request_id);
      return receipt ? [receipt] : [];
    });
  }
  interrupted(): CodexLoginDispatchReceipt[] {
    const rows = this.db.prepare(`SELECT request_id FROM codex_login_dispatch_receipts
      WHERE status IN ('accepted','attempted') OR (status IN ('not_sent','unknown') AND EXISTS (
        SELECT 1 FROM conversation_messages_v2 AS message
        WHERE message.conversation_id=codex_login_dispatch_receipts.thread_id
          AND message.message_id=codex_login_dispatch_receipts.message_id AND message.status='queued'
      )) ORDER BY rowid`).all() as Array<{ request_id: string }>;
    return rows.flatMap(row => {
      const value = this.get(row.request_id);
      return value ? [value] : [];
    });
  }

  /** The first observed boot fences all pre-ledger Codex uses, including missing IDs. */
  recordRosterTrackingEpoch(identity: CodexRosterBootIdentity): void {
    this.db.prepare("INSERT OR IGNORE INTO codex_roster_tracking_epoch VALUES (1,?,?)").run(identity.host, identity.boot);
  }
  assertRosterOpen(threadId: string): void {
    if (this.db.prepare("SELECT 1 FROM codex_roster_cleanup WHERE thread_id=?").get(threadId))
      throw new Error("此 Codex 对话正在永久删除；没有发送角色配置。");
  }
  registerRosterScope(threadId: string, workspacePath: string, atCreation = false): void {
    if (atCreation) this.assertRosterOpen(threadId);
    this.db.prepare(`INSERT OR IGNORE INTO codex_roster_scopes VALUES (?,?,?)`)
      .run(threadId, workspacePath, atCreation ? 1 : 0);
  }
  beginRosterUse(threadId: string, workspacePath: string, runtimeId: string,
    identity?: CodexRosterBootIdentity, nativeThreadId?: string): string {
    if (![threadId, runtimeId].every(okToken) || (nativeThreadId !== undefined && !okToken(nativeThreadId)))
      throw new Error("Invalid Codex SubAgents runtime use.");
    // Once deletion is accepted, no new configuration loads can invalidate
    // a release proof, even while asynchronous external deletion is pending.
    this.assertRosterOpen(threadId);
    this.registerRosterScope(threadId, workspacePath);
    const slot = nativeThreadId ? "native:" + nativeThreadId : "pending:" + randomUUID();
    this.db.prepare(`INSERT OR IGNORE INTO codex_roster_native_uses
      (thread_id,runtime_id,slot,native_thread_id,host,boot) VALUES (?,?,?,?,?,?)`)
      .run(threadId, runtimeId, slot, nativeThreadId ?? null, identity?.host ?? null, identity?.boot ?? null);
    return slot;
  }
  bindRosterUse(threadId: string, runtimeId: string, slot: string, nativeId: string): void {
    if (!okToken(nativeId) || slot === "native:" + nativeId) return;
    const wasPending = slot.startsWith("pending:");
    this.db.exec("SAVEPOINT codex_roster_bind");
    try {
      // Insert the known root before dropping a pending slot. An unexpected
      // replacement also becomes a possible holder; keep both roots in that case.
      this.db.prepare(`INSERT OR IGNORE INTO codex_roster_native_uses
        SELECT thread_id,runtime_id,?, ?,host,boot FROM codex_roster_native_uses
        WHERE thread_id=? AND runtime_id=? AND slot=?`)
        .run("native:" + nativeId, nativeId, threadId, runtimeId, slot);
      if (wasPending)
        this.db.prepare("DELETE FROM codex_roster_native_uses WHERE thread_id=? AND runtime_id=? AND slot=?")
          .run(threadId, runtimeId, slot);
      this.db.exec("RELEASE codex_roster_bind");
    } catch (error) {
      this.db.exec("ROLLBACK TO codex_roster_bind; RELEASE codex_roster_bind");
      throw error;
    }
  }
  rosterUses(threadId: string): CodexRosterUse[] {
    return this.db.prepare(`SELECT runtime_id,slot,native_thread_id,host,boot FROM codex_roster_native_uses
      WHERE thread_id=? ORDER BY rowid`).all(threadId) as unknown as CodexRosterUse[];
  }
  releaseRosterUse(threadId: string, runtimeId: string, nativeId: string): void {
    this.db.prepare("DELETE FROM codex_roster_native_uses WHERE thread_id=? AND runtime_id=? AND native_thread_id=?")
      .run(threadId, runtimeId, nativeId);
  }
  /** Only called after this exact native process's exit is observed (never after transport loss). */
  releaseRosterRuntime(runtimeId: string): boolean {
    return this.db.prepare("DELETE FROM codex_roster_native_uses WHERE runtime_id=?").run(runtimeId).changes > 0;
  }
  releaseRosterUsesFromEarlierBoot(threadId: string, identity: CodexRosterBootIdentity): void {
    this.db.prepare("DELETE FROM codex_roster_native_uses WHERE thread_id=? AND host=? AND boot<>?")
      .run(threadId, identity.host, identity.boot);
  }
  canCleanRoster(threadId: string, identity?: CodexRosterBootIdentity): boolean {
    if (this.db.prepare("SELECT 1 FROM codex_roster_native_uses WHERE thread_id=? LIMIT 1").get(threadId)) return false;
    if (this.db.prepare("SELECT 1 FROM codex_roster_scopes WHERE thread_id=? AND tracked_from_creation=1").get(threadId))
      return true;
    const epoch = identity && this.db.prepare("SELECT host,boot FROM codex_roster_tracking_epoch WHERE id=1").get();
    return Boolean(epoch && epoch.host === identity!.host && epoch.boot !== identity!.boot);
  }

  beginCleanup(threadId: string, workspacePath: string, nativeThreadId?: string): void {
    this.db.prepare(`INSERT INTO codex_roster_cleanup (thread_id,workspace_path,native_thread_id)
      VALUES (?,?,?) ON CONFLICT(thread_id) DO UPDATE SET
      native_thread_id=excluded.native_thread_id,
      verified_closed=0,
      ownership_proof=0
      WHERE codex_roster_cleanup.permanent=0`).run(threadId, workspacePath, nativeThreadId ?? null);
  }
  proveCleanupClosed(threadId: string, nativeThreadId: string): boolean {
    return this.db.prepare(`UPDATE codex_roster_cleanup SET verified_closed=1
      WHERE thread_id=? AND native_thread_id=?`).run(threadId, nativeThreadId).changes === 1;
  }
  markTrackedCleanupReady(threadId: string, identity?: CodexRosterBootIdentity): boolean {
    if (!this.canCleanRoster(threadId, identity)) return false;
    return this.db.prepare("UPDATE codex_roster_cleanup SET verified_closed=1, ownership_proof=1 WHERE thread_id=? AND permanent=1")
      .run(threadId).changes === 1;
  }
  markPermanent(threadId: string): void {
    this.db.prepare("UPDATE codex_roster_cleanup SET permanent=1 WHERE thread_id=?").run(threadId);
  }
  hasCompletedDeleteCommand(threadId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM thread_delete_receipts_v2
      WHERE thread_id=? AND status='completed' LIMIT 1`).get(threadId);
  }
  hasPendingCleanupForThread(threadId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM codex_roster_cleanup WHERE thread_id=? AND permanent=1").get(threadId);
  }
  hasPendingCleanupForNative(nativeThreadId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM codex_roster_cleanup AS receipt
      WHERE permanent=1 AND (receipt.native_thread_id=? OR EXISTS (
        SELECT 1 FROM codex_roster_native_uses AS lease
        WHERE lease.thread_id=receipt.thread_id AND lease.native_thread_id=?
      )) LIMIT 1`).get(nativeThreadId, nativeThreadId);
  }
  cleanupReceipts(): CodexRosterCleanupReceipt[] {
    return this.db.prepare("SELECT * FROM codex_roster_cleanup ORDER BY rowid").all() as unknown as CodexRosterCleanupReceipt[];
  }
  finishCleanup(threadId: string, removeOwnedRows?: () => void): boolean {
    this.db.exec("SAVEPOINT codex_roster_clean");
    try {
      const cleared = this.db.prepare(`DELETE FROM codex_roster_cleanup WHERE thread_id=? AND permanent=1 AND ownership_proof=1
        AND NOT EXISTS (SELECT 1 FROM codex_roster_native_uses WHERE thread_id=?)`).run(threadId, threadId).changes === 1;
      if (cleared) {
        removeOwnedRows?.();
        this.db.prepare("DELETE FROM codex_roster_scopes WHERE thread_id=?").run(threadId);
        this.removeDispatchHistory(threadId);
      }
      this.db.exec("RELEASE codex_roster_clean");
      return cleared;
    } catch (error) {
      this.db.exec("ROLLBACK TO codex_roster_clean; RELEASE codex_roster_clean");
      throw error;
    }
  }
  removeDispatchHistory(threadId: string): void {
    this.db.prepare(`DELETE FROM codex_login_manual_retries WHERE request_id IN
      (SELECT request_id FROM codex_login_dispatch_receipts WHERE thread_id=?)`).run(threadId);
    this.db.prepare("DELETE FROM codex_login_dispatch_receipts WHERE thread_id=?").run(threadId);
  }
}
