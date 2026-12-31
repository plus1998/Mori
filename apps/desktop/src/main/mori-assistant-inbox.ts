import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/** A receipt is an immutable command identity, not a physical runtime turn.
 * Message contents continue to live at sourceRef (IM event or ConversationV2).
 */
export type InboxState = "pending" | "claimed" | "accepted" | "consumed" | "unknown" | "cancelled" | "rejected";
export type InboxIdentity = {
  platform: string;
  channelId: string;
  tenantKey?: string;
  targetId: string;
  sourceId: string;
};
export type InboxAcceptInput = InboxIdentity & {
  scopeId: string;
  principalId: string;
  sourceRef: string;
  authorityVersion?: string;
  priority?: number;
  receivedAt?: number;
  contentVersion?: number;
  disposition?: "pending" | "rejected";
};
export interface InboxReceipt {
  key: string;
  identity: InboxIdentity;
  scopeId: string;
  principalId: string;
  sourceRef: string;
  authorityVersion?: string;
  contentVersion: number;
  priority: number;
  state: InboxState;
  receivedAt: number;
  updatedAt: number;
  attemptId?: string;
  attemptCount: number;
  generation?: number;
  turnId?: string;
  reason?: string;
  receipt?: string;
  recalledAt?: number;
  classification?: "ambient_quiet"|"ambient_pending"|"related"|"urgent";
}

import type { TopicAuthority } from "../shared/mori-topic";
import type { MoriAssistantImMessageMeta } from "../shared/mori-assistant";
import type { PersistedPromptImage } from "./prompt-image-file-store";
export type QueueImageRef = Omit<PersistedPromptImage,"path">;
export interface BodyQueueCommand {
  commandId:string; threadId:string; messageId:string; source:"desktop"|"wechat";
  sourceKey:string; auth:TopicAuthority; prompt:string; displayBody:string;
  images:QueueImageRef[]; contextImages?:QueueImageRef[]; knowledgeRefs?:string[];
  imMeta?:MoriAssistantImMessageMeta; preserveDraft?:boolean;
  topic?:{id:string;threadId:string;generation:number};
  work?:{itemId:string;specRevision:number;action:"append"|"revise";actionId?:string};
}
export interface BodyQueueRow {
  inboxKey:string; command:BodyQueueCommand; rank:number; controlVersion:number; contentVersion:number;
  priority:"normal"|"escalated"; state:"prepared"|"ready"|"held";
  createdAt:number; updatedAt:number; previousEdit?:{displayBody:string;contentVersion:number}; reason?:string;
}
function canonicalQueueValue(value:unknown):unknown{
  if(Array.isArray(value))return value.map(canonicalQueueValue);
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonicalQueueValue(v)]));
  return value;
}
const queueDigest=(value:unknown)=>createHash("sha256").update(JSON.stringify(canonicalQueueValue(value))).digest("hex");

type Row = Record<string, string | number | null>;

function requireField(value: string, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`Inbox requires ${name}`);
  return value;
}
export function inboxKey(identity: InboxIdentity): string {
  return createHash("sha256").update(JSON.stringify([
    requireField(identity.platform, "platform"), identity.tenantKey ?? "",
    requireField(identity.channelId, "channelId"),
    requireField(identity.targetId, "targetId"),
    requireField(identity.sourceId, "sourceId"),
  ])).digest("hex");
}
function map(row: Row): InboxReceipt {
  const opt = (key: string): string | undefined => row[key] === null ? undefined : String(row[key]);
  return {
    key: String(row.inbox_key),
    identity: { platform: String(row.platform), channelId: String(row.channel_id), targetId: String(row.target_id),
      sourceId: String(row.source_id), ...(row.tenant_key ? { tenantKey: String(row.tenant_key) } : {}) },
    scopeId: String(row.scope_id), principalId: String(row.principal_id), sourceRef: String(row.source_ref),
    ...(row.authority_version?{authorityVersion:String(row.authority_version)}:{}),
    contentVersion: Number(row.content_version), priority: Number(row.priority), state: String(row.state) as InboxState,
    receivedAt: Number(row.received_at), updatedAt: Number(row.updated_at), attemptCount: Number(row.attempt_count),
    ...(row.attempt_id ? { attemptId: opt("attempt_id")! } : {}),
    ...(row.generation !== null ? { generation: Number(row.generation) } : {}),
    ...(row.turn_id ? { turnId: opt("turn_id")! } : {}),
    ...(row.reason ? { reason: opt("reason")! } : {}),
    ...(row.receipt ? { receipt: opt("receipt")! } : {}),
    ...(row.recalled_at !== null ? { recalledAt: Number(row.recalled_at) } : {}),
    ...(["ambient_quiet","ambient_pending","related","urgent"].includes(String(row.classification)) ?
      {classification:row.classification as NonNullable<InboxReceipt["classification"]>} : {}),
  };
}

/** Persistent consumption ledger in the assistant's OperatorStore DB.
 * CAS fencing is tied to attemptId. A crash during uncertain delivery must not
 * auto-repeat a command. Pending (not attempted) and explicitly rejected
 * transport attempts may re-enter the same command safely.
 */
export class MoriAssistantInbox {
  constructor(private readonly db: DatabaseSync, private readonly now = Date.now) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS assistant_inbox (
        inbox_key TEXT PRIMARY KEY, platform TEXT NOT NULL, tenant_key TEXT NOT NULL,
        channel_id TEXT NOT NULL, target_id TEXT NOT NULL, source_id TEXT NOT NULL,
        scope_id TEXT NOT NULL, principal_id TEXT NOT NULL, source_ref TEXT NOT NULL, authority_version TEXT,
        priority INTEGER NOT NULL DEFAULT 3,
        content_version INTEGER NOT NULL DEFAULT 1,
        state TEXT NOT NULL, received_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        attempt_id TEXT, attempt_count INTEGER NOT NULL DEFAULT 0, generation INTEGER,
        turn_id TEXT, reason TEXT, receipt TEXT, recalled_at INTEGER, classification TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_assistant_inbox_scope ON assistant_inbox(state,scope_id,received_at);
      CREATE INDEX IF NOT EXISTS idx_assistant_inbox_source ON assistant_inbox(platform,channel_id,source_id,target_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_assistant_inbox_source_ref ON assistant_inbox(source_ref);
      CREATE TABLE IF NOT EXISTS assistant_inbox_retractions (
        platform TEXT NOT NULL, channel_id TEXT NOT NULL, target_id TEXT NOT NULL, source_id TEXT NOT NULL,
        chat_id TEXT NOT NULL, received_at INTEGER NOT NULL, PRIMARY KEY(platform,channel_id,target_id,source_id)
      );
      CREATE TABLE IF NOT EXISTS assistant_send_holds (
        scope_id TEXT NOT NULL, principal_id TEXT NOT NULL, source_id TEXT NOT NULL,
        control_key TEXT NOT NULL, held_at INTEGER NOT NULL,
        PRIMARY KEY(scope_id,principal_id,source_id)
      );
      CREATE TABLE IF NOT EXISTS assistant_collaboration_grants (
        id TEXT PRIMARY KEY,source_key TEXT NOT NULL,action_key TEXT NOT NULL,target_id TEXT NOT NULL,
        state TEXT NOT NULL,expires_at INTEGER NOT NULL,payload_json TEXT NOT NULL,result TEXT,
        UNIQUE(source_key,action_key,target_id)
      );
      CREATE TABLE IF NOT EXISTS assistant_body_queue (
        inbox_key TEXT PRIMARY KEY, command_json TEXT NOT NULL, original_hash TEXT NOT NULL,
        message_id TEXT NOT NULL UNIQUE, rank INTEGER NOT NULL, control_version INTEGER NOT NULL DEFAULT 1,
        content_version INTEGER NOT NULL, priority TEXT NOT NULL DEFAULT 'normal',
        state TEXT NOT NULL DEFAULT 'prepared', previous_edit_json TEXT, reason TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assistant_body_queue_rank ON assistant_body_queue(rank,inbox_key);
      CREATE TABLE IF NOT EXISTS assistant_body_queue_controls (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), paused INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO assistant_body_queue_controls(singleton,paused) VALUES(1,0);
      CREATE TABLE IF NOT EXISTS assistant_inbox_attempts (
        inbox_key TEXT NOT NULL, attempt_id TEXT PRIMARY KEY, content_version INTEGER NOT NULL,
        generation INTEGER, turn_id TEXT, started_at INTEGER NOT NULL, finished_at INTEGER,
        state TEXT NOT NULL, receipt TEXT, reason TEXT
      );
    `);
    if(!new Set(db.prepare("PRAGMA table_info(assistant_inbox)").all().map(row=>String(row.name))).has("authority_version"))
      db.exec("ALTER TABLE assistant_inbox ADD COLUMN authority_version TEXT");
    if(!new Set(db.prepare("PRAGMA table_info(assistant_inbox)").all().map(r=>String(r.name))).has("classification"))
      db.exec("ALTER TABLE assistant_inbox ADD COLUMN classification TEXT");
  }
  private queueTransaction<T>(body:()=>T):T{
    const name="bodyqueue_"+randomUUID().replaceAll("-","");
    this.db.exec("SAVEPOINT "+name);
    try{const result=body();this.db.exec("RELEASE "+name);return result;}
    catch(error){this.db.exec("ROLLBACK TO "+name);this.db.exec("RELEASE "+name);throw error;}
  }
  private queueRow(r:Row):BodyQueueRow {
    return {inboxKey:String(r.inbox_key),command:JSON.parse(String(r.command_json)),rank:Number(r.rank),
      controlVersion:Number(r.control_version),contentVersion:Number(r.content_version),priority:r.priority as BodyQueueRow["priority"],
      state:r.state as BodyQueueRow["state"],createdAt:Number(r.created_at),updatedAt:Number(r.updated_at),
      ...(r.previous_edit_json?{previousEdit:JSON.parse(String(r.previous_edit_json))}:{}),...(r.reason?{reason:String(r.reason)}:{})};
  }
  readBodyQueue(key:string):BodyQueueRow|undefined {
    const r=this.db.prepare("SELECT * FROM assistant_body_queue WHERE inbox_key=?").get(key) as Row|undefined;
    return r&&this.queueRow(r);
  }
  bodyQueueByMessage(id:string):BodyQueueRow|undefined{
    const r=this.db.prepare("SELECT * FROM assistant_body_queue WHERE message_id=?").get(id) as Row|undefined;
    return r&&this.queueRow(r);
  }
  listBodyQueue():BodyQueueRow[]{
    // Only outstanding inputs and terminal rows whose V2 projection needs verification
    // are relevant; the immutable queue ledger remains available for exact retries.
    return (this.db.prepare("SELECT q.* FROM assistant_body_queue q JOIN assistant_inbox i ON i.inbox_key=q.inbox_key WHERE i.state IN ('pending','cancelled','claimed','accepted','unknown') ORDER BY q.rank,q.inbox_key").all() as Row[]).map(r=>this.queueRow(r));
  }
  bodyQueuePaused():boolean{return Boolean(this.db.prepare("SELECT paused FROM assistant_body_queue_controls WHERE singleton=1").get()?.paused);}
  setBodyQueuePaused(paused:boolean):void{this.db.prepare("UPDATE assistant_body_queue_controls SET paused=? WHERE singleton=1").run(paused?1:0);}
  /** Reserve original immutable command + Inbox identity in one local transaction,
   * before V2 projects its display text. Existing Inbox identity is never duplicated. */
  reserveBodyQueue(input:InboxAcceptInput,command:BodyQueueCommand):{row:BodyQueueRow;record:InboxReceipt;fresh:boolean}{
    return this.queueTransaction(()=>{
      if(input.sourceId!==command.commandId||input.sourceRef!==command.messageId||input.platform!==command.source||
         input.scopeId!==command.auth.scopeId||input.principalId!==command.auth.principalId||input.authorityVersion!==command.auth.authorityVersion)
        throw Error("原队列命令或收件身份冲突。");
      const key=inboxKey(input),digest=queueDigest(command);
      const existing=this.readBodyQueue(key);
      if(existing){
        const old=this.db.prepare("SELECT original_hash FROM assistant_body_queue WHERE inbox_key=?").get(key);
        if(old?.original_hash!==digest)throw Error("同一排队命令的原授权或完整内容不一致。");
        const record=this.get(key);
        if(!record)throw Error("原队列收件记录不存在。");
        return {row:existing,record,fresh:false};
      }
      const {record}=this.accept(input);
      if(record.state!=="pending"||record.attemptCount!==0||record.recalledAt!==undefined||record.contentVersion!==(input.contentVersion??1)||
         record.sourceRef!==command.messageId||record.authorityVersion!==command.auth.authorityVersion)
        throw Error("原命令已有执行或收件版本改变，保留待核对。");
      const rank=Number(this.db.prepare("SELECT COALESCE(MAX(rank),0)+1 AS n FROM assistant_body_queue").get()!.n);
      const now=this.now();
      this.db.prepare(`INSERT INTO assistant_body_queue(inbox_key,command_json,original_hash,message_id,rank,control_version,content_version,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(key,JSON.stringify(command),digest,command.messageId,rank,record.contentVersion,record.contentVersion,now,now);
      return {row:this.readBodyQueue(key)!,record,fresh:true};
    });
  }
  readyBodyQueue(key:string,controlVersion:number):BodyQueueRow{
    const n=this.db.prepare(`UPDATE assistant_body_queue SET state='ready',previous_edit_json=NULL,reason=NULL,updated_at=?
      WHERE inbox_key=? AND control_version=? AND state IN ('prepared','ready') AND EXISTS(
       SELECT 1 FROM assistant_inbox i WHERE i.inbox_key=? AND i.state='pending' AND i.recalled_at IS NULL AND i.content_version=assistant_body_queue.content_version)`)
      .run(this.now(),key,controlVersion,key);
    if(!n.changes)throw Error("原队列命令已变化，不能接收。");
    return this.readBodyQueue(key)!;
  }
  holdBodyQueue(key:string,reason:string,expectedControlVersion?:number):void {
    this.db.prepare("UPDATE assistant_body_queue SET state='held',reason=?,updated_at=? WHERE inbox_key=? AND state IN ('ready','prepared') AND (? IS NULL OR control_version=?)")
      .run(reason,this.now(),key,expectedControlVersion??null,expectedControlVersion??null);
  }
  /** An old receipt without an exact queue envelope cannot authorize executing a
   * display string as a structured request. Preserve the original pending fact. */
  noteUnrestoredBodyQueue(key:string,reason:string):void{
    this.db.prepare("UPDATE assistant_inbox SET reason=?,updated_at=? WHERE inbox_key=? AND state='pending' AND recalled_at IS NULL").run(reason,this.now(),key);
  }
  private assertBodyQueueCas(key:string,controlVersion:number):BodyQueueRow{
    const q=this.readBodyQueue(key),r=this.get(key);
    if(!q||q.state!=="ready"||q.previousEdit||q.controlVersion!==controlVersion||!r||r.state!=="pending"||
       r.attemptCount!==0||r.recalledAt!==undefined||r.contentVersion!==q.contentVersion)
      throw Error("排队请求已改变，请刷新。");
    return q;
  }
  /** Split-database edit protocol: persist exact old and new projections plus
   * Inbox content CAS before replacing the V2 display. Replay only the verified
   * previous projection of this specific command after a process crash. */
  editBodyQueue(key:string,controlVersion:number,prompt:string):BodyQueueRow{
    return this.queueTransaction(()=>{
      const q=this.assertBodyQueueCas(key,controlVersion);
      if(q.command.work||q.command.displayBody!==q.command.prompt)throw Error("请在原事项卡片修改目标，结构化指令不可改写为普通消息。");
      if(!this.edit(key,q.contentVersion,q.command.messageId))throw Error("排队请求已变化。");
      this.db.prepare(`UPDATE assistant_body_queue SET command_json=?, previous_edit_json=?, content_version=content_version+1,
        control_version=control_version+1,updated_at=? WHERE inbox_key=? AND control_version=?`).run(
          JSON.stringify({...q.command,prompt,displayBody:prompt}),JSON.stringify({displayBody:q.command.displayBody,contentVersion:q.contentVersion}),
          this.now(),key,controlVersion);
      return this.readBodyQueue(key)!;
    });
  }
  reorderBodyQueue(entries:readonly {inboxKey:string;controlVersion:number}[]):BodyQueueRow[]{
    return this.queueTransaction(()=>{
      if(new Set(entries.map(x=>x.inboxKey)).size!==entries.length)throw Error("排队顺序重复。");
      const rows=entries.map(e=>this.assertBodyQueueCas(e.inboxKey,e.controlVersion)),slots=rows.map(r=>r.rank).sort((a,b)=>a-b);
      rows.forEach((r,i)=>this.db.prepare("UPDATE assistant_body_queue SET rank=?,control_version=control_version+1,updated_at=? WHERE inbox_key=? AND control_version=?")
        .run(slots[i]!,this.now(),r.inboxKey,r.controlVersion));
      return rows.map(r=>this.readBodyQueue(r.inboxKey)!);
    });
  }
  escalateBodyQueue(key:string,controlVersion:number):BodyQueueRow{
    return this.queueTransaction(()=>{
      const q=this.assertBodyQueueCas(key,controlVersion);
      const rank=Number(this.db.prepare("SELECT COALESCE(MIN(rank),0)-1 AS n FROM assistant_body_queue").get()!.n);
      this.db.prepare("UPDATE assistant_body_queue SET rank=?,priority='escalated',control_version=control_version+1,updated_at=? WHERE inbox_key=? AND control_version=?")
        .run(rank,this.now(),key,q.controlVersion);
      return this.readBodyQueue(key)!;
    });
  }
  claimBodyQueue(key:string,controlVersion:number,turnId:string,allowPaused=false):InboxReceipt|undefined{
    return this.queueTransaction(()=>{
      const q=this.assertBodyQueueCas(key,controlVersion);
      if(this.bodyQueuePaused()&&!allowPaused)return;
      if(turnId!=="mori-run-"+q.command.commandId)throw Error("排队原生回合标识不匹配。");
      return this.claim(key,{contentVersion:q.contentVersion,turnId,...(q.command.topic?{generation:q.command.topic.generation}:{})});
    });
  }
  cancelBodyQueue(key:string,controlVersion:number):void{
    this.queueTransaction(()=>{
      const q=this.assertBodyQueueCas(key,controlVersion);
      const r=this.claim(key,{contentVersion:q.contentVersion});
      if(!r?.attemptId||!this.settle(key,r.attemptId,{state:"cancelled",reason:"用户取消尚未执行的请求"}))throw Error("排队请求已改变。");
    });
  }
  holdOutbound(scopeId:string,principalId:string,sourceId:string,controlKey:string):void {
    this.db.prepare("INSERT OR IGNORE INTO assistant_send_holds(scope_id,principal_id,source_id,control_key,held_at) VALUES(?,?,?,?,?)")
      .run(scopeId,principalId,sourceId,controlKey,this.now());
  }
  outboundHeld(scopeId:string,principalId:string,sourceId:string):boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM assistant_send_holds WHERE scope_id=? AND principal_id=? AND source_id=?").get(scopeId,principalId,sourceId));
  }
  isHoldControl(controlKey:string):boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM assistant_send_holds WHERE control_key=?").get(controlKey));
  }
  getCollaboration<T>(id:string):CollaborationGrant<T>|undefined{
    const row=this.db.prepare("SELECT * FROM assistant_collaboration_grants WHERE id=?").get(id) as Row|undefined;
    return row?{id:String(row.id),sourceKey:String(row.source_key),actionKey:String(row.action_key),targetId:String(row.target_id),
      state:String(row.state) as CollaborationState,expiresAt:Number(row.expires_at),
      payload:JSON.parse(String(row.payload_json)) as T,...(row.result?{result:String(row.result)}:{})}:undefined;
  }
  reserveCollaboration<T>(input:{sourceKey:string;actionKey:string;targetId:string;payload:T;budget:number;expiresAt:number}):CollaborationGrant<T>{
    const id=createHash("sha256").update(JSON.stringify([input.sourceKey,input.actionKey,input.targetId])).digest("hex");
    const json=JSON.stringify(input.payload),existing=this.getCollaboration<T>(id);
    if(existing){if(JSON.stringify(existing.payload)!==json)throw new Error("协作动作重复但授权内容不一致");return existing;}
    this.db.prepare(`INSERT OR IGNORE INTO assistant_collaboration_grants(id,source_key,action_key,target_id,state,expires_at,payload_json)
      SELECT ?,?,?,?,'prepared',?,? WHERE (SELECT COUNT(*) FROM assistant_collaboration_grants WHERE source_key=?) < ?`)
      .run(id,input.sourceKey,input.actionKey,input.targetId,input.expiresAt,json,input.sourceKey,Math.max(1,Math.min(5,input.budget)));
    const grant=this.getCollaboration<T>(id);
    if(!grant)throw new Error("当前根请求协作预算已用尽");
    return grant;
  }
  setCollaborationState(id:string,expected:readonly CollaborationState[],state:CollaborationState,result?:string):boolean{
    if(!expected.length)return false;
    return Number(this.db.prepare(`UPDATE assistant_collaboration_grants SET state=?,result=COALESCE(?,result) WHERE id=? AND state IN (${expected.map(()=>"?").join(",")})`)
      .run(state,result??null,id,...expected).changes)>0;
  }
  recoverCollaborationGrants():number {
    // A crashed isolated runtime / returning Main may have actually consumed
    // the input. Do not automatically recreate either physical turn.
    return Number(this.db.prepare("UPDATE assistant_collaboration_grants SET state='unknown' WHERE state IN ('accepted','returning')").run().changes);
  }
  listCollaborationResults<T>():CollaborationGrant<T>[] {
    return this.db.prepare("SELECT id FROM assistant_collaboration_grants WHERE state='result_ready'")
      .all().map(r=>this.getCollaboration<T>(String(r.id))!).filter(Boolean);
  }
  get(key: string): InboxReceipt | undefined {
    const row = this.db.prepare("SELECT * FROM assistant_inbox WHERE inbox_key=?").get(key) as Row | undefined;
    return row && map(row);
  }
  classifySource(sourceRef:string,disposition:"ambient_quiet"|"ambient_pending"|"related"|"urgent"):void {
    this.db.prepare("UPDATE assistant_inbox SET classification=? WHERE source_ref=?").run(disposition,sourceRef);
  }
  getBySourceRef(sourceRef: string): InboxReceipt | undefined {
    const row = this.db.prepare("SELECT * FROM assistant_inbox WHERE source_ref=?").get(sourceRef) as Row | undefined;
    return row && map(row);
  }
  accept(input: InboxAcceptInput): { inserted: boolean; record: InboxReceipt } {
    const key = inboxKey(input);
    const existing = this.get(key);
    if (existing) {
      // Transport retries may have different event references, not different author or scope.
      if (existing.principalId !== input.principalId || existing.scopeId !== input.scopeId)
        throw new Error("同一收件身份的请求人/范围不一致，拒绝重复执行。");
      return { inserted: false, record: existing };
    }
    const now = this.now();
    const recalled = this.db.prepare(
      "SELECT received_at FROM assistant_inbox_retractions WHERE platform=? AND channel_id=? AND target_id=? AND source_id=?"
    ).get(input.platform,input.channelId,input.targetId,input.sourceId) as {received_at:number}|undefined;
    const state = recalled ? "cancelled" : input.disposition ?? "pending";
    const result = this.db.prepare(`
      INSERT OR IGNORE INTO assistant_inbox(
        inbox_key,platform,tenant_key,channel_id,target_id,source_id,scope_id,principal_id,source_ref,authority_version,
        priority,content_version,state,received_at,updated_at,recalled_at,reason
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(key,input.platform,input.tenantKey??"",input.channelId,input.targetId,input.sourceId,
      requireField(input.scopeId,"scopeId"),requireField(input.principalId,"principalId"),
      requireField(input.sourceRef,"sourceRef"),input.authorityVersion??null,input.priority??3,input.contentVersion??1,state,
      input.receivedAt??now,now,recalled?.received_at??null,recalled?"原消息已撤回":null);
    const record=this.get(key);
    if (!record) throw new Error("收件来源引用冲突");
    return {inserted:Number(result.changes)>0,record};
  }
  /** Only pre-consumption edits can change pending command content. New content is
   * stored by the caller at sourceRef first; consumed/unknown edits are amendments.
   */
  edit(key: string, expectedContentVersion: number, sourceRef: string): InboxReceipt | undefined {
    const n=this.db.prepare("UPDATE assistant_inbox SET content_version=content_version+1,source_ref=?,updated_at=? WHERE inbox_key=? AND state='pending' AND content_version=? AND recalled_at IS NULL")
      .run(requireField(sourceRef,"sourceRef"),this.now(),key,expectedContentVersion);
    return n.changes ? this.get(key) : undefined;
  }
  claim(key: string, opts: { contentVersion?:number; generation?: number; turnId?: string } = {}): InboxReceipt | undefined {
    const attemptId=randomUUID(), now=this.now();
    // The state change itself is the durable claim. Attempts are diagnostic;
    // a crash between these writes is still conservatively recovered as unknown.
    const n=this.db.prepare(`
      UPDATE assistant_inbox SET state='claimed',attempt_id=?,attempt_count=attempt_count+1,
        generation=?,turn_id=?,updated_at=?,reason=NULL,receipt=NULL
      WHERE inbox_key=? AND state='pending' AND recalled_at IS NULL AND (? IS NULL OR content_version=?)
    `).run(attemptId,opts.generation??null,opts.turnId??null,now,key,opts.contentVersion??null,opts.contentVersion??null);
    if (!n.changes) return undefined;
    const row=this.get(key)!;
    this.db.prepare(`INSERT INTO assistant_inbox_attempts(inbox_key,attempt_id,content_version,generation,turn_id,started_at,state) VALUES(?,?,?,?,?,?,'claimed')`)
      .run(key,attemptId,row.contentVersion,opts.generation??null,opts.turnId??null,now);
    return row;
  }
  settle(key:string,attemptId:string,result:{state:Exclude<InboxState,"claimed">;receipt?:string;reason?:string}): InboxReceipt | undefined {
    const now=this.now();
    const before=this.get(key);
    if (!before || before.attemptId!==attemptId || !["claimed","accepted","unknown"].includes(before.state)) return undefined;
    // A recalled request cannot be re-queued even when a late refusal arrives.
    const state=result.state==="pending" && before.recalledAt!==undefined ? "cancelled" : result.state;
    const n=this.db.prepare(`
      UPDATE assistant_inbox SET state=?,updated_at=?,receipt=?,reason=?
      WHERE inbox_key=? AND attempt_id=? AND state IN ('claimed','accepted','unknown')
    `).run(state,now,result.receipt??null,result.reason??null,key,attemptId);
    if(!n.changes)return undefined;
    this.db.prepare("UPDATE assistant_inbox_attempts SET state=?,receipt=?,reason=?,finished_at=? WHERE attempt_id=?").run(
      state,result.receipt??null,result.reason??null,state==="accepted"?null:now,attemptId);
    return this.get(key);
  }
  recoverInterrupted(): number {
    const now=this.now();
    const n=this.db.prepare(`UPDATE assistant_inbox SET state='unknown',updated_at=?,reason='重启后待核对实际消费' WHERE state IN ('claimed','accepted')`).run(now);
    this.db.prepare("UPDATE assistant_inbox_attempts SET state='unknown',reason='重启后待核对实际消费',finished_at=? WHERE state IN ('claimed','accepted')").run(now);
    this.db.prepare("UPDATE assistant_collaboration_grants SET state='unknown' WHERE state='accepted'").run();
    return Number(n.changes);
  }
  listPending(limit=100): InboxReceipt[] {
    // First each scope's oldest pending command; explicit priority wins unless a
    // normal command aged beyond the bounded waiting window.
    const rows=this.db.prepare(`
      WITH pending AS (
        SELECT *, ROW_NUMBER() OVER(PARTITION BY scope_id ORDER BY received_at,inbox_key) AS rank_in_scope
        FROM assistant_inbox WHERE state='pending' AND recalled_at IS NULL
      )
      SELECT * FROM pending ORDER BY CASE WHEN received_at<=? THEN -1 ELSE priority END,
        rank_in_scope, received_at, inbox_key LIMIT ?
    `).all(this.now()-30_000,Math.max(1,Math.min(1000,limit))) as Row[];
    return rows.map(map);
  }
  /** Trusted platform retraction, not business cancellation permission.
   * The associated original scope/chat must be verified by the caller.
   */
  recall(identity: Omit<InboxIdentity,"tenantKey">, chatId:string, scopeIds?:readonly string[]): number {
    const now=this.now();
    this.db.prepare(`
      INSERT OR IGNORE INTO assistant_inbox_retractions(platform,channel_id,target_id,source_id,chat_id,received_at)
      VALUES(?,?,?,?,?,?)`).run(identity.platform,identity.channelId,identity.targetId,identity.sourceId,chatId,now);
    const rows=this.db.prepare("SELECT * FROM assistant_inbox WHERE platform=? AND channel_id=? AND target_id=? AND source_id=?")
      .all(identity.platform,identity.channelId,identity.targetId,identity.sourceId) as Row[];
    let count=0;
    for (const row of rows.map(map)) {
      if (scopeIds && !scopeIds.includes(row.scopeId)) continue;
      if (row.recalledAt!==undefined) continue;
      const state=row.state==="pending"?"cancelled":row.state==="claimed"||row.state==="accepted"?"unknown":row.state;
      const n=this.db.prepare("UPDATE assistant_inbox SET state=?,recalled_at=?,updated_at=?,reason=? WHERE inbox_key=? AND recalled_at IS NULL")
        .run(state,now,now,"原消息已撤回；不自动撤销已执行工作",row.key);
      count+=Number(n.changes);
    }
    return count;
  }
}

/** Only host-verified, narrow collaboration grants are durable here. Delivery is
 * always the shared SessionMessageBus, not another queue. */
export type CollaborationState="prepared"|"accepted"|"result_ready"|"returning"|"returned"|"unknown"|"blocked";
export interface CollaborationGrant<T=unknown>{
  id:string; sourceKey:string; actionKey:string; targetId:string; state:CollaborationState;
  expiresAt:number; payload:T; result?:string;
}
