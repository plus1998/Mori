import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { OperatorStore } from "../src/main/operator-store";
import { ConversationStore } from "../src/main/conversation-store";
import { SessionExecutionResources } from "../src/main/session-execution-resources";
import type { TopicAuthority,TopicLeaseBodyBinding } from "../src/shared/mori-topic";

const codec={isAvailable:()=>false,encrypt(){throw Error("synthetic only");},decrypt(){throw Error("synthetic only");}};
const binding=(scopeId:string,commandId:string,threadId="lane"):TopicLeaseBodyBinding=>({
  assistantId:"personal",scopeId,threadId,commandId,runId:"mori-run-"+commandId,messageId:"mori-user-"+commandId,
  sourceKey:"source-"+commandId,processId:12345,processEpoch:"old-process",inboxKey:"inbox-"+commandId,
});
test("lease recovery is exact scope/body/generation CAS and cannot clear the separate external write fence",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mori-lease-cas-"));
  let op=new OperatorStore(path.join(root,"operator.sqlite"),codec,true);
  const resourceDb=new DatabaseSync(path.join(root,"execution.sqlite"));
  try{
    let s=op.topics;
    const scope=s.resolveScope({platform:"desktop",channelId:"personal",chatId:"main",threadKey:"main",chatType:"local",principalId:"owner",authorityVersion:"v1"});
    const auth:TopicAuthority={scopeId:scope.id,principalId:"owner",authorityVersion:"v1",contextFingerprint:"v1",isOwner:true};
    const t=s.createTopic({scopeId:scope.id,title:"原话题",auth});
    s.bindSession({topicId:t.id,threadId:"topic-native",auth});
    const body=binding(scope.id,"command");
    const lease=s.acquireTurn(t.id,auth,"topic-native",body.sourceKey,1,100,body)!;
    expect(s.bindTurnInboxAttempt(lease,body,"actual-inbox-attempt")).toBeTrue();
    const candidate=s.recoveryCandidates(t.id)[0]!;
    expect(candidate.body).toEqual({...body,inboxAttemptId:"actual-inbox-attempt"});
    expect(candidate.threadId).not.toBe(candidate.body!.threadId);
    expect(s.noteTurnReconciliation(candidate,"原生状态待核对")).toBeTrue();
    op.close();op=new OperatorStore(path.join(root,"operator.sqlite"),codec,true);s=op.topics;
    const cold=s.recoveryCandidates(t.id)[0]!;
    expect(cold.recovery?.state).toBe("needs_reconciliation");
    expect(s.validateLease(lease,102)).toBeFalse();
    expect(s.acquireTurn(t.id,auth,"topic-native","another",102)).toBeUndefined();
    expect(()=>s.bindSession({topicId:t.id,threadId:"replacement",auth})).toThrow();
    const resource=new SessionExecutionResources(resourceDb),claim=resource.claim({
      resourceKey:"project:/synthetic",workRef:"work",assistantId:"personal",scopeId:scope.id,subjectId:"owner",
      permissionKey:"v1",attemptId:"physical-attempt",actual:{provider:"fixture",harness:"codex",model:"fixture",effort:"high"},
      accountId:"fixture",authorizedAccounts:["fixture"]});
    expect(resource.beginEffect(claim,{actionKey:"unknown-effect",payload:{safe:true}}).disposition).toBe("execute");
    const proof={kind:"body_completed" as const,body:cold.body!,evidenceRef:"real-terminal-reference",retireSession:false};
    expect(s.recoverProvenTurn({...cold,token:"another"},proof)).toBeFalse();
    expect(s.recoverProvenTurn({...cold,generation:2},proof)).toBeFalse();
    expect(s.recoverProvenTurn({...cold,owner:"another"},proof)).toBeFalse();
    expect(s.recoverProvenTurn(cold,{...proof,body:{...proof.body,threadId:"wrong-lane"}})).toBeFalse();
    expect(s.turnReconciliation(t.id,auth)?.reason).toBe("原生状态待核对");
    expect(s.recoverProvenTurn(cold,proof)).toBeTrue();
    expect(s.recoverProvenTurn(cold,proof)).toBeFalse();
    expect(s.turnReconciliation(t.id,auth)).toBeUndefined();
    const next=s.acquireTurn(t.id,auth,"topic-native","next",102)!;
    expect(next.generation).toBe(1); // same authorized completed context, no unnecessary rebind
    expect(s.releaseTurn(next)).toBeTrue();
    expect(resource.beginEffect(claim,{actionKey:"unknown-effect",payload:{safe:true}}).disposition).toBe("unknown");
    expect(resource.canAcquire(claim.resourceKey)).toBeFalse();
    expect(resourceDb.prepare("SELECT state FROM session_execution_claims").get()).toEqual({state:"writing"});
  }finally{op.close();resourceDb.close();await fs.rm(root,{recursive:true,force:true});}
});
test("exact accepted body proof distinguishes completed from queued, failure, foreign run and unknown",()=>{
  const db=new DatabaseSync(":memory:"),store=new ConversationStore(db);store.initialize();
  const v2=store.conversationV2();
  try{
    const t="fixture-thread";
    store.saveThread({id:t,title:"synthetic",prompt:"",workspacePath:"/tmp",status:"idle",message:"",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),coreKind:"codex"});
    const accepted=(id:string)=>{
      const msg="mori-user-"+id,run="mori-run-"+id;
      v2.sendMessage({principalId:"mori-assistant",conversationId:t,clientCommandId:id,messageId:msg,turnId:run,text:"synthetic"});
      return {msg,run};
    };
    const first=accepted("started");
    expect(v2.moriBodyLeaseEvidence(t,first.msg,first.run)?.kind).toBe("pre_native_unstarted");
    expect(v2.moriBodyLeaseEvidence(t,first.msg,"unrelated")).toBeUndefined();
    const push=(type:string,runId:string,payload:Record<string,unknown>,messageId?:string)=>
      v2.appendRuntime({conversationId:t,runId,turnId:runId,type,eventId:randomUUID(),occurredAt:new Date().toISOString(),payload,...(messageId?{messageId}:{})} as any);
    push("message.finalized",first.run,{status:"final"},first.msg);
    push("run.started",first.run,{status:"running"});
    expect(v2.moriBodyLeaseEvidence(t,first.msg,first.run)).toBeUndefined();
    push("run.failed",first.run,{status:"failed",error:"transport unknown"});
    expect(v2.moriBodyLeaseEvidence(t,first.msg,first.run)).toBeUndefined();
    const second=accepted("completed");
    push("message.finalized",second.run,{status:"final"},second.msg);
    push("run.started",second.run,{status:"running"});
    push("run.completed",second.run,{status:"completed"});
    expect(v2.moriBodyLeaseEvidence(t,second.msg,second.run)?.kind).toBe("body_completed");
    expect(v2.moriBodyLeaseEvidence(t,first.msg,second.run)).toBeUndefined();
    expect(v2.moriBodyLeaseEvidence(t,first.msg,first.run)).toBeUndefined();
    // A normal cancellation is not an actual stopped-receipt assertion.
    const third=accepted("cancelled");
    push("message.finalized",third.run,{status:"final"},third.msg);
    push("run.started",third.run,{status:"running"});
    push("run.cancelled",third.run,{status:"cancelled"});
    expect(v2.moriBodyLeaseEvidence(t,third.msg,third.run)).toBeUndefined();
  }finally{db.close();}
});

test("actual native process exit before finally / before native and unknown restart are distinguished",async()=>{
  const fixture=path.join(import.meta.dir,"fixtures/mori-topic-lease-crash.ts");
  for(const [mode,exit] of [["known",77],["legacy",77],["prestart",79],["unknown",78],["normal",0]] as const){
    const root=await fs.mkdtemp(path.join(os.tmpdir(),"mori-lease-native-"));
    try{
      const home=path.join(root,"home");await fs.mkdir(home);
      const invoke=async(phase:string)=>{
        const child=Bun.spawn([process.execPath,fixture,root,phase,mode],{
          env:{...process.env,HOME:home,CFFIXED_USER_HOME:home,CODEX_HOME:path.join(root,"codex"),PI_CODING_AGENT_DIR:path.join(root,"pi")},
          stdout:"pipe",stderr:"pipe"});
        const [code,out,err]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
        if(code!==(phase==="first"?exit:0))throw Error(out+"\n"+err+"\nexit="+code);
        return JSON.parse(out.trim().split("\n").at(-1)!);
      };
      const first=await invoke("first");
      if(mode==="normal")expect(first).toMatchObject({status:"completed",leases:0,starts:1});
      else expect(first).toMatchObject({leases:1,bound:mode!=="legacy"});
      const restart=await invoke("restart");
      if(mode==="unknown")expect(restart).toMatchObject({retained:1,visible:"needs_reconciliation",original:"running",next:null,before:1,after:1,remaining:1,independent:true});
      else expect(restart).toMatchObject({retained:0,visible:null,error:"",next:"completed",before:mode==="prestart"?0:1,after:mode==="prestart"?1:2,remaining:0});
    }finally{await fs.rm(root,{recursive:true,force:true});}
  }
},30000);
