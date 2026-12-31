import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { stableEndpointJson } from "./session-endpoint-record";

/** The concrete binding *actually used*, never a recommendation or desired default. */
export interface ExecutionSelection {
  provider: string;
  harness: string;
  model: string;
  effort?: string;
  pinnedAccountId?: string;
}
export interface SessionExecutionLease {
  resourceKey: string;
  assistantId: string;
  scopeId: string;
  subjectId: string;
  permissionKey: string;
  workRef: string;
  attemptId: string;
  /** Physical native owner of a tool invocation, not the broader Topic/item.
   * Legacy claims without this proof remain historical uncertainty. */
  nativeExecutionRef?:string;
  actual: ExecutionSelection;
  accountId: string;
  generation: number;
  token: string;
}
export interface ExecutionEffect {
  actionKey: string;
  payload: unknown;
}
export type SessionStopProof = { kind: "native_terminal" | "reconciled"; reference: string };
type Claim = Omit<SessionExecutionLease, "token" | "generation"> & { authorizedAccounts: readonly string[] };
type Row = Record<string, unknown>;
const requireText = (s: unknown) => {
  if (typeof s !== "string" || !s.trim()) throw new Error("缺少执行绑定或回执。");
};
const workIdentity = (l: Pick<SessionExecutionLease, "assistantId" | "scopeId" | "workRef">) =>
  stableEndpointJson([l.assistantId, l.scopeId, l.workRef]);

/**
 * Invocation evidence belongs to the exact physical attempt. Project paths
 * are historical locators, not exclusive resources: Agents coordinate their
 * own worktrees/concurrency. Preserve old records verbatim, including unknown
 * effects and missing native stop proofs. The exact logical effect remains
 * idempotent across process/account/attempt changes.
 * Non-project exclusive resources keep their existing safety semantics.
 */
/** Definite pre-dispatch denial. Nothing was sent to a provider; safe to keep
 * the original durable command queued. Authority/config mismatches are NOT busy. */
const isProjectLocator=(key:string)=>key.startsWith("mori-project:")||key.startsWith("mori-worktree-intent:");
export class SessionResourceBusy extends Error { readonly code="SESSION_RESOURCE_BUSY"; }

export class SessionExecutionResources {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS session_execution_claims (
      resource_key TEXT NOT NULL, generation INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
      work_key TEXT NOT NULL, binding TEXT NOT NULL, authority TEXT NOT NULL, attempt_id TEXT NOT NULL,
      lease_json TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('writing','stop_requested','stopped')), proof TEXT,
      PRIMARY KEY(resource_key,generation));
      CREATE INDEX IF NOT EXISTS idx_session_claim_work ON session_execution_claims(work_key,generation);
      CREATE TABLE IF NOT EXISTS session_execution_effects (
      work_key TEXT NOT NULL, action_key TEXT NOT NULL, payload TEXT NOT NULL, resource_key TEXT NOT NULL,
      token TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('unknown','applied','not_applied')), evidence TEXT,
      PRIMARY KEY(work_key,action_key));
      CREATE INDEX IF NOT EXISTS idx_session_resource_unknown ON session_execution_effects(resource_key) WHERE state='unknown';`);
  }
  private one(sql: string, ...args: string[]): Row | undefined {
    return this.db.prepare(sql).get(...args);
  }
  private atomic<T>(f: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const v = f();
      this.db.exec("COMMIT");
      return v;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  /** Host-only, no identity disclosure. Advisory only; claim atomically rechecks. */
  canAcquire(resourceKey:string, owner?:Pick<SessionExecutionLease,"assistantId"|"scopeId"|"workRef"> & {attemptId?:string}):boolean {
    requireText(resourceKey);
    const work=owner?workIdentity(owner):undefined;
    // Existing project rows remain factual history, not a preflight lock.
    // The effect identity, not a path or entire WorkItem, fences replay.
    if(isProjectLocator(resourceKey)){
      if(!work||!owner?.attemptId)return true;
      const attempt=this.one("SELECT state FROM session_execution_claims WHERE resource_key=? AND work_key=? AND attempt_id=?",
        resourceKey,work,owner.attemptId);
      return !attempt||attempt.state==="writing";
    }
    const row=this.one("SELECT state,work_key,attempt_id FROM session_execution_claims WHERE resource_key=? ORDER BY generation DESC LIMIT 1",resourceKey);
    if(row && row.state!=="stopped"){
      return row.state==="writing" && typeof owner?.attemptId==="string" && row.attempt_id===owner.attemptId && row.work_key===work;
    }
    if(work && this.one("SELECT 1 FROM session_execution_claims WHERE work_key=? AND state!='stopped' AND attempt_id!=? LIMIT 1",work,owner?.attemptId??""))return false;
    return !this.one("SELECT 1 FROM session_execution_effects WHERE state='unknown' AND (resource_key=? OR work_key=?) LIMIT 1",resourceKey,work??"");
  }
  /** A subject's own unresolved writers/effects are a safety fence, independent
   * of ordinary failed business results or another subject occupying a resource. */
  hasUnconfirmedSubject(input:{assistantId:string;scopeId:string;subjectId:string}):boolean {
    return !!this.one(`SELECT 1 FROM session_execution_claims c
      WHERE json_extract(c.lease_json,'$.assistantId')=? AND json_extract(c.lease_json,'$.scopeId')=?
      AND json_extract(c.lease_json,'$.subjectId')=? AND (c.state!='stopped' OR EXISTS(
        SELECT 1 FROM session_execution_effects e WHERE e.token=c.token AND e.state='unknown')) LIMIT 1`,
      input.assistantId,input.scopeId,input.subjectId);
  }

  /** Read-only uncertainty summary for Agent/owner context. No secret input
   * or raw payload is returned; callers must already hold the exact scope. */
  unconfirmedProjectActions(input:{assistantId:string;scopeId:string;subjectId?:string;resourceKey?:string;excludeWorkRef?:string;nativeExecutionRef?:string}):
    {unknownEffectCount:number;unconfirmedStopCount:number} {
    const sql=`SELECT c.lease_json,c.state,e.state AS effect_state FROM session_execution_claims c
      LEFT JOIN session_execution_effects e ON e.token=c.token
      WHERE (c.resource_key LIKE 'mori-project:%' OR c.resource_key LIKE 'mori-worktree-intent:%')
      AND json_extract(c.lease_json,'$.assistantId')=? AND json_extract(c.lease_json,'$.scopeId')=?
      AND (?='' OR json_extract(c.lease_json,'$.subjectId')=?)
      AND (?='' OR c.resource_key=?)
      AND (?='' OR json_extract(c.lease_json,'$.workRef')!=?)
      AND (?='' OR json_extract(c.lease_json,'$.nativeExecutionRef')=?)
      AND (c.state='stop_requested' OR e.state='unknown')`;
    const rows=this.db.prepare(sql).all(input.assistantId,input.scopeId,input.subjectId??"",input.subjectId??"",
      input.resourceKey??"",input.resourceKey??"",input.excludeWorkRef??"",input.excludeWorkRef??"",
      input.nativeExecutionRef??"",input.nativeExecutionRef??"") as Row[];
    return {unknownEffectCount:rows.filter(r=>r.effect_state==="unknown").length,
      unconfirmedStopCount:new Set(rows.filter(r=>r.state==="stop_requested").map(r=>r.lease_json)).size};
  }

  claim(input: Claim): SessionExecutionLease {
    const { authorizedAccounts, ...fields } = input;
    for (const s of [
      fields.resourceKey,
      fields.workRef,
      fields.assistantId,
      fields.scopeId,
      fields.subjectId,
      fields.permissionKey,
      fields.attemptId,
      fields.actual?.provider,
      fields.actual?.harness,
      fields.actual?.model,
      fields.accountId,
    ])
      requireText(s);
    if (
      !authorizedAccounts.includes(fields.accountId) ||
      (fields.actual.pinnedAccountId && fields.actual.pinnedAccountId !== fields.accountId)
    )
      throw new Error("当前账号不在本次授权且兼容的账号池中。");
    const projectLocator=isProjectLocator(fields.resourceKey);
    const work = workIdentity(fields),
      binding = stableEndpointJson(fields.actual),
      authority = stableEndpointJson([fields.subjectId, fields.permissionKey]);
    return this.atomic(() => {
      const prev = this.one(
        "SELECT * FROM session_execution_claims WHERE resource_key=? ORDER BY generation DESC LIMIT 1",
        fields.resourceKey,
      );
      const existing = this.one(
        "SELECT * FROM session_execution_claims WHERE work_key=? AND resource_key=? AND attempt_id=?",
        work,
        fields.resourceKey,
        fields.attemptId,
      );
      if (existing) {
        const lease: SessionExecutionLease = JSON.parse(String(existing.lease_json));
        if (
          (!projectLocator&&existing.token !== prev?.token) ||
          existing.state !== "writing" ||
          existing.binding !== binding ||
          existing.authority !== authority ||
          lease.accountId !== fields.accountId || lease.nativeExecutionRef!==fields.nativeExecutionRef
        )
          throw new Error("旧尝试已被隔离或绑定冲突。");
        return lease;
      }
      if(!projectLocator){
        if (prev && prev.state !== "stopped") throw new SessionResourceBusy("原写入者尚未证实停止，不可重用资源。");
        // Opening another checkout/window (or a different resource name) does not prove
        // that the previous physical worker of the same logical work has stopped.
        if(this.one("SELECT 1 FROM session_execution_claims WHERE work_key=? AND state!='stopped' AND (attempt_id!=? OR json_extract(lease_json,'$.accountId')!=?) LIMIT 1",
          work,fields.attemptId,fields.accountId)) throw new SessionResourceBusy("原工作执行者尚未证实停止，不可改派其他资源。");
        const orig = this.one(
          "SELECT binding,authority FROM session_execution_claims WHERE work_key=? LIMIT 1",
          work,
        );
        if (orig && (orig.binding !== binding || orig.authority !== authority))
          throw new Error("接管必须保持原模型、Harness、推理设置及有效授权。");
        if (
          this.one(
            "SELECT 1 FROM session_execution_effects WHERE state='unknown' AND (resource_key=? OR work_key=?) LIMIT 1",
            fields.resourceKey,
            work,
          )
        )
          throw new SessionResourceBusy("旧操作的外部效果待核对，不能启动接管。");
      }
      const lease: SessionExecutionLease = {
        ...fields,
        actual: { ...fields.actual },
        generation: Number(prev?.generation ?? 0) + 1,
        token: randomUUID(),
      };
      this.db
        .prepare(`INSERT INTO session_execution_claims(resource_key,generation,token,work_key,binding,authority,attempt_id,lease_json,state)
        VALUES(?,?,?,?,?,?,?,?,'writing')`)
        .run(
          fields.resourceKey,
          lease.generation,
          lease.token,
          work,
          binding,
          authority,
          fields.attemptId,
          stableEndpointJson(lease),
        );
      return lease;
    });
  }
  /** The owner can rehydrate only the exact recorded identity/permission and attempt, not discover another writer. */
  lookup(input: {
    resourceKey: string;
    workRef: string;
    assistantId: string;
    scopeId: string;
    subjectId: string;
    permissionKey: string;
    attemptId: string;
  }): SessionExecutionLease | undefined {
    const row = this.one(
      "SELECT lease_json FROM session_execution_claims WHERE resource_key=? AND work_key=? AND authority=? AND attempt_id=?",
      input.resourceKey,
      workIdentity(input),
      stableEndpointJson([input.subjectId, input.permissionKey]),
      input.attemptId,
    );
    return row ? JSON.parse(String(row.lease_json)) : undefined;
  }
  private verify(lease: SessionExecutionLease): Row {
    const row = this.one("SELECT * FROM session_execution_claims WHERE token=?", lease.token);
    if (!row || stableEndpointJson(lease) !== row.lease_json) throw new Error("无效的执行资源绑定。");
    return row;
  }
  assertWritable(lease: SessionExecutionLease): void {
    if (this.verify(lease).state !== "writing") throw new Error("旧 writer 已停用或停止待确认。");
  }
  requestStop(lease: SessionExecutionLease): void {
    this.verify(lease);
    this.db
      .prepare("UPDATE session_execution_claims SET state='stop_requested' WHERE token=? AND state='writing'")
      .run(lease.token);
  }
  confirmStopped(lease: SessionExecutionLease, proof: SessionStopProof): void {
    this.verify(lease);
    requireText(proof.reference);
    if (proof.kind !== "native_terminal" && proof.kind !== "reconciled")
      throw new Error("需要实际停止凭据。");
    this.db
      .prepare(
        "UPDATE session_execution_claims SET state='stopped', proof=? WHERE token=? AND state!='stopped'",
      )
      .run(stableEndpointJson(proof), lease.token);
  }
  beginEffect(
    lease: SessionExecutionLease,
    e: ExecutionEffect,
  ): { disposition: "execute" | "applied" | "unknown"; receipt?: unknown } {
    requireText(e.actionKey);
    const work = workIdentity(lease),
      payload = stableEndpointJson(e.payload);
    return this.atomic(() => {
      this.assertWritable(lease);
      const old = this.one(
        "SELECT * FROM session_execution_effects WHERE work_key=? AND action_key=?",
        work,
        e.actionKey,
      );
      if (old?.payload !== undefined && old.payload !== payload) throw new Error("同一外部动作的内容冲突。");
      if(old&&isProjectLocator(lease.resourceKey)){
        const original=this.one("SELECT authority,binding FROM session_execution_claims WHERE token=?",String(old.token));
        const current=this.verify(lease);
        if(!original||original.authority!==current.authority||original.binding!==current.binding)
          throw new Error("原动作的授权或实际执行绑定已改变，未重复执行。");
      }
      if (old?.state === "applied")
        return { disposition: "applied", receipt: JSON.parse(String(old.evidence)) };
      if (old?.state === "unknown") return { disposition: "unknown" };
      this.db
        .prepare(`INSERT INTO session_execution_effects(work_key,action_key,payload,resource_key,token,state) VALUES(?,?,?,?,?,'unknown')
        ON CONFLICT(work_key,action_key) DO UPDATE SET token=excluded.token,resource_key=excluded.resource_key,state='unknown',evidence=NULL
        WHERE session_execution_effects.state='not_applied'`)
        .run(work, e.actionKey, payload, lease.resourceKey, lease.token);
      return { disposition: "execute" };
    });
  }
  settleEffect(
    lease: SessionExecutionLease,
    e: ExecutionEffect & { state: "applied" | "not_applied"; evidence: unknown },
  ): void {
    this.atomic(() => {
      this.assertWritable(lease);
      this.recordEvidence(lease, e);
    });
  }
  /** Host read-only reconciliation can resolve a parked operation, never authorize a new action. */
  reconcileEffect(
    lease: SessionExecutionLease,
    e: ExecutionEffect & { state: "applied" | "not_applied"; evidence: unknown },
  ): void {
    this.atomic(() => {
      this.verify(lease);
      this.recordEvidence(lease, e);
    });
  }
  private recordEvidence(
    lease: SessionExecutionLease,
    e: ExecutionEffect & { state: "applied" | "not_applied"; evidence: unknown },
  ): void {
    if (!e.evidence || (e.state !== "applied" && e.state !== "not_applied"))
      throw new Error("缺少外部动作凭据。");
    const work = workIdentity(lease),
      old = this.one(
        "SELECT * FROM session_execution_effects WHERE work_key=? AND action_key=?",
        work,
        e.actionKey,
      );
    const evidence = stableEndpointJson(e.evidence);
    if (!old || old.token !== lease.token || old.payload !== stableEndpointJson(e.payload))
      throw new Error("回执与原尝试/目标不符。");
    if (old.state !== "unknown") {
      if (old.state === e.state && old.evidence === evidence) return;
      throw new Error("终态回执冲突。");
    }
    this.db
      .prepare(
        "UPDATE session_execution_effects SET state=?,evidence=? WHERE work_key=? AND action_key=? AND token=? AND state='unknown'",
      )
      .run(e.state, evidence, work, e.actionKey, lease.token);
  }
}
