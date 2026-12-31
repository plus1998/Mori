import {expect,test} from "bun:test";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {OperatorStore} from "../src/main/operator-store";
import type {TopicAuthority} from "../src/shared/mori-topic";

test("explicit owner review holds direct native completion without automatic acceptance; exact original user token and evidence settle it",()=>{
  const db=new DatabaseSync(":memory:"),op=new OperatorStore(db,{isAvailable:()=>false,encrypt(){throw Error("offline");},decrypt(){throw Error("offline");}});
  const s=op.topics;
  try{
    const sc=s.resolveScope({platform:"desktop",channelId:"test-assistant",chatId:"desktop",threadKey:"desktop",chatType:"local",principalId:"owner",authorityVersion:"v1"});
    const auth:TopicAuthority={scopeId:sc.id,principalId:"owner",authorityVersion:"v1",contextFingerprint:"v1",isOwner:true};
    const t=s.createTopic({scopeId:sc.id,title:"明确人工验收",auth});
    const item=op.createTopicWorkItem({topicId:t.id,title:"原真实事项",objective:"合并并推送，不部署",auth,sourceKey:"original",actionKey:"create"});
    const request={itemId:item.id,topicId:t.id,expectedRevision:item.revision,expectedSpecRevision:item.specRevision,
      auth,prompt:"请亲自检查确认的目标和实际推送结果",sourceKey:"original",actionKey:"request-owner"};
    expect(()=>s.requestOwnerReview(request)).toThrow("未真实完成");
    const start={itemId:item.id,topicId:t.id,specRevision:item.specRevision,auth,threadId:"native",runId:"native-run",sourceKey:"original",actionKey:"begin"};
    const begun=s.beginDirectWork(start);
    const action=s.commitAction({scopeId:sc.id,topicId:t.id,itemId:item.id,sourceKey:"original",actionKey:"complete",intent:"direct_completion",
      targetRef:item.id,payload:{evidence:"已实际核对"},expectedSpecRevision:item.specRevision,auth});
    s.prepareDirectWork({actionId:action.id,itemId:item.id,topicId:t.id,specRevision:1,auth,threadId:start.threadId,runId:start.runId,evidence:"原生实际完成"});
    const current=s.getCurrentWorkItem(item.id,auth)!;
    const deferred={...request,expectedRevision:current.revision,deferred:{executionKey:begun.executionKey,actionId:action.id}};
    expect(s.requestOwnerReview(deferred)).toMatchObject({state:"awaiting_native_final"});
    expect(s.requestOwnerReview(deferred)).toMatchObject({state:"awaiting_native_final"});
    expect(s.readOwnerReview(item.id,t.id,auth)).toBeUndefined();
    expect(s.hasPendingOwnerReview(item.id,t.id,auth)).toBeTrue();
    expect(s.finishDirectWork(action.id,{threadId:start.threadId,runId:start.runId,answerIds:["actual-final-message"]},auth).businessState).toBe("awaiting_review");
    expect(s.pendingMainReviewWakes()).toHaveLength(0);
    expect(s.prepareMainReviewWake({itemId:item.id,topicId:t.id,specRevision:item.specRevision,auth,originalSourceKey:"original"})).toBeUndefined();
    const explicit=s.readOwnerReview(item.id,t.id,auth)!;
    expect(explicit.prompt).toBe(request.prompt);
    const reviewed=s.getCurrentWorkItem(item.id,auth)!;
    expect(()=>s.reviewWorkItem({topicId:t.id,itemId:item.id,expectedSpecRevision:1,auth,state:"accepted",evidence:"ordinary model acceptance"})).toThrow("待原用户确认");
    const confirm={topicId:t.id,itemId:item.id,expectedRevision:reviewed.revision,expectedSpecRevision:reviewed.specRevision,auth,
      token:explicit.token,sourceKey:"desktop:owner-confirmation",actionKey:"review"};
    expect(()=>s.confirmOwnerReview({...confirm,token:"wrong"})).toThrow("已改变");
    expect(()=>s.confirmOwnerReview({...confirm,expectedRevision:reviewed.revision+1})).toThrow("已改变");
    expect(s.confirmOwnerReview(confirm).businessState).toBe("accepted");
    expect(s.readOwnerReview(item.id,t.id,auth)).toBeUndefined();
    expect(s.hasPendingOwnerReview(item.id,t.id,auth)).toBeFalse();
    expect(s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("accepted");
    expect(db.prepare("SELECT topic_review_evidence FROM assistant_work_items WHERE id=?").get(item.id)).toMatchObject({
      topic_review_evidence:expect.stringContaining('"humanReview":true')});
  }finally{op.close();}
});


test("a new explicit human request supersedes a previously prepared internal review without deleting its history",()=>{
  const db=new DatabaseSync(":memory:"),op=new OperatorStore(db,{isAvailable:()=>false,encrypt(){throw Error("offline");},decrypt(){throw Error("offline");}});
  const s=op.topics;
  try{
    const sc=s.resolveScope({platform:"desktop",channelId:"test-assistant",chatId:"desktop",threadKey:"desktop",chatType:"local",principalId:"owner",authorityVersion:"v1"});
    const auth:TopicAuthority={scopeId:sc.id,principalId:"owner",authorityVersion:"v1",contextFingerprint:"v1",isOwner:true};
    const topic=s.createTopic({scopeId:sc.id,title:"原任务",auth});
    const item=op.createTopicWorkItem({topicId:topic.id,title:"需要审阅的结果",objective:"核对原结果",auth,sourceKey:"source",actionKey:"create"});
    s.registerExecution({itemId:item.id,topicId:topic.id,executionKey:"actual",specRevision:1,attempt:"one",auth,execution:{key:"actual",status:"queued"}});
    s.recordExecution({itemId:item.id,topicId:topic.id,executionKey:"actual",specRevision:1,attempt:"one",auth,state:"succeeded",receipt:{result:"真实证据"}});
    const wake=s.prepareMainReviewWake({itemId:item.id,topicId:topic.id,specRevision:1,auth,originalSourceKey:"source"})!;
    expect(s.isMainReviewDue(wake)).toBeTrue();
    expect(s.pendingMainReviewWakes()).toHaveLength(1);
    const current=s.getCurrentWorkItem(item.id,auth)!;
    s.requestOwnerReview({itemId:item.id,topicId:topic.id,expectedRevision:current.revision,expectedSpecRevision:1,auth,prompt:"请亲自核对结果",sourceKey:"explicit",actionKey:"request"});
    expect(s.hasPendingOwnerReview(item.id,topic.id,auth)).toBeTrue();
    expect(s.isMainReviewDue(wake)).toBeFalse();
    expect(s.pendingMainReviewWakes()).toHaveLength(0);
    expect(db.prepare("SELECT status FROM assistant_message_bindings WHERE id=?").get(wake.actionId)).toEqual({status:"cancelled"});
    expect(s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("awaiting_review");
    expect(s.prepareMainReviewWake({itemId:item.id,topicId:topic.id,specRevision:1,auth,originalSourceKey:"source"})).toBeUndefined();
  }finally{op.db.close();}
});

test("P1 explicit owner withdrawal competes with confirmation by CAS and does not assert acceptance",()=>{
  const db=new DatabaseSync(":memory:"),op=new OperatorStore(db,{isAvailable:()=>false,encrypt(){throw Error("offline");},decrypt(){throw Error("offline");}});
  const s=op.topics;
  try{
    const sc=s.resolveScope({platform:"desktop",channelId:"test-assistant",chatId:"desktop",threadKey:"desktop",chatType:"local",principalId:"owner",authorityVersion:"v1"});
    const auth:TopicAuthority={scopeId:sc.id,principalId:"owner",authorityVersion:"v1",contextFingerprint:"v1",isOwner:true};
    const t=s.createTopic({scopeId:sc.id,title:"人工要求",auth});
    const item=op.createTopicWorkItem({topicId:t.id,title:"明确要本人验收",objective:"验证真实内容",auth,sourceKey:"original",actionKey:"create"});
    const fact={itemId:item.id,topicId:t.id,specRevision:1,attempt:"one",executionKey:"actual",auth};
    s.registerExecution({...fact,execution:{key:fact.executionKey,status:"queued"}});
    s.recordExecution({...fact,state:"succeeded",receipt:{status:"completed",result:"实际完成"}});
    const old=s.getCurrentWorkItem(item.id,auth)!;
    s.requestOwnerReview({itemId:item.id,topicId:t.id,expectedRevision:old.revision,expectedSpecRevision:1,auth,prompt:"请本人核对",sourceKey:"request",actionKey:"review"});
    const curr=s.getCurrentWorkItem(item.id,auth)!,ready=s.readOwnerReview(item.id,t.id,auth)!,hold=s.readOwnerReviewHold(item.id,t.id,auth)!;
    const waive={itemId:item.id,topicId:t.id,expectedSpecRevision:1,expectedRevision:curr.revision,token:hold.token,auth,sourceKey:"desktop:waive",actionKey:"waive_review"};
    expect(()=>s.waiveOwnerReview({...waive,token:ready.token})).toThrow("已变化");
    expect(()=>s.waiveOwnerReview({...waive,sourceKey:"model:fake"})).toThrow("仅原桌面主人");
    expect(s.hasPendingOwnerReview(item.id,t.id,auth)).toBeTrue();
    // Even a real authenticated source is not a new user message if the Main
    // uses the original same source to revise away its own freshly made hold.
    expect(()=>s.mutateWorkItem({itemId:item.id,topicId:t.id,expectedSpecRevision:1,objective:"model rewrites objective from same source",auth,
      sourceKey:"request",actionKey:"same-original-revise",userChange:{scopeId:auth.scopeId,principalId:auth.principalId,sourceRef:"original-message"}})).toThrow("同一原请求");
    const untouched=s.waiveOwnerReview(waive);
    expect(untouched.businessState).toBe("awaiting_review");
    expect(s.hasPendingOwnerReview(item.id,t.id,auth)).toBeFalse();
    expect(s.ownerReviewWaiverId(item.id,t.id,auth)).toBeTruthy();
    expect(s.waiveOwnerReview(waive)).toEqual(untouched);
    expect(()=>s.confirmOwnerReview({...waive,token:ready.token,sourceKey:"desktop:racing-accept",actionKey:"review"})).toThrow("已改变");
    expect(s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("awaiting_review");
    const accepted=s.reviewWorkItem({itemId:item.id,topicId:t.id,expectedSpecRevision:1,expectedRevision:untouched.revision,
      state:"accepted",evidence:"原用户明确放弃人工要求后，主体验证真实执行结果",auth,sourceKey:"main",actionKey:"actual"});
    expect(accepted.businessState).toBe("accepted");
    // A racing/fresh stale action may neither replace terminal evidence nor cancel it.
    expect(()=>s.reviewWorkItem({itemId:item.id,topicId:t.id,expectedSpecRevision:1,expectedRevision:untouched.revision,
      state:"changes_requested",evidence:"stale change",auth,sourceKey:"race",actionKey:"other"})).toThrow(/更新|业务状态/);
    expect(s.getCurrentWorkItem(item.id,auth)?.businessState).toBe("accepted");
  }finally{op.close();}
});

test("P1 cold legacy migration preserves rework and owner hold, normalizes old reopen, and resists stale host callbacks",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mori-review-state-migration-")),file=path.join(dir,"operator.sqlite");
  const codec={isAvailable:()=>false,encrypt(){throw Error("offline");},decrypt(){throw Error("offline");}};
  let op=new OperatorStore(file,codec,true);
  try{
    let s=op.topics;
    const sc=s.resolveScope({platform:"desktop",channelId:"test-assistant",chatId:"desktop",threadKey:"desktop",chatType:"local",principalId:"owner",authorityVersion:"v1"});
    const auth:TopicAuthority={scopeId:sc.id,principalId:"owner",authorityVersion:"v1",contextFingerprint:"v1",isOwner:true};
    const t=s.createTopic({scopeId:sc.id,title:"源话题",auth}),dst=s.createTopic({scopeId:sc.id,title:"归属更正",auth});
    const make=(name:string)=>{
      const i=op.createTopicWorkItem({topicId:t.id,title:name,objective:"旧目标",auth,sourceKey:name,actionKey:"create"});
      const fact={itemId:i.id,topicId:t.id,specRevision:1,attempt:"old-"+name,executionKey:"old-"+name,auth};
      s.registerExecution({...fact,execution:{key:fact.executionKey,status:"queued"}});
      s.recordExecution({...fact,state:"succeeded",receipt:{status:"completed",result:"真实旧证据"}});
      return {item:s.getCurrentWorkItem(i.id,auth)!,fact};
    };
    const rework=make("old-rework"),reopened=make("old-reopen"),closed=make("finished-history");
    s.requestOwnerReview({itemId:rework.item.id,topicId:t.id,expectedRevision:rework.item.revision,expectedSpecRevision:1,auth,
      prompt:"原本明确要求本人验收",sourceKey:"original-request",actionKey:"request"});
    const oldToken=s.readOwnerReview(rework.item.id,t.id,auth)!.token;
    s.reviewWorkItem({topicId:t.id,itemId:rework.item.id,expectedSpecRevision:1,state:"changes_requested",evidence:"旧结果需要实际返工",auth,sourceKey:"review",actionKey:"changes"});
    s.reviewWorkItem({topicId:t.id,itemId:reopened.item.id,expectedSpecRevision:1,state:"cancelled",evidence:"用户之前取消",auth,sourceKey:"cancel",actionKey:"review"});
    const oldCompleted=op.getWorkItem(reopened.item.id)!.completedAt;
    s.mutateWorkItem({topicId:t.id,itemId:reopened.item.id,expectedSpecRevision:1,objective:"新用户目标",auth,sourceKey:"new-human",actionKey:"revise",
      userChange:{scopeId:auth.scopeId,principalId:auth.principalId,sourceRef:"mori-user-new-human"}});
    const historical=s.reviewWorkItem({topicId:t.id,itemId:closed.item.id,expectedSpecRevision:1,state:"accepted",evidence:"真实历史验收",auth,sourceKey:"history",actionKey:"review"});
    op.close();
    // Recreate only the old database shape/known defects in synthetic fixture.
    const legacy=new DatabaseSync(file);
    try{
      legacy.prepare("UPDATE assistant_message_bindings SET receipt_json=json_set(receipt_json,'$.settled',json('true')) WHERE item_id=? AND intent='request_owner_review'").run(rework.item.id);
      legacy.prepare("UPDATE assistant_work_items SET status='cancelled',completed_at=? WHERE id=?").run(oldCompleted,reopened.item.id);
      legacy.exec("ALTER TABLE assistant_work_items DROP COLUMN topic_rework_fence_json");
    }finally{legacy.close();}
    op=new OperatorStore(file,codec,true);s=op.topics;
    const backups=fs.readdirSync(path.join(dir,"topic-migration-backups")).filter(n=>n.includes(".pre-topic-review-state."));
    expect(backups).toHaveLength(1);
    const snapshot=new DatabaseSync(path.join(dir,"topic-migration-backups",backups[0]!),{readOnly:true});
    try{expect(snapshot.prepare("PRAGMA table_info(assistant_work_items)").all().some(c=>c.name==="topic_rework_fence_json")).toBeFalse();}finally{snapshot.close();}
    const repaired=op.getWorkItem(reopened.item.id)!;
    expect(repaired).toMatchObject({topicBusinessState:"open",status:"active",specRevision:2});
    expect(repaired.completedAt).toBeUndefined();
    expect(s.getCurrentWorkItem(closed.item.id,auth)).toEqual(historical);
    // Old accepted boolean alone was not a human withdrawal; even equivalent
    // recovered grant missing optional isOwner metadata sees the durable hold.
    const recovered={scopeId:auth.scopeId,principalId:auth.principalId,authorityVersion:auth.authorityVersion,contextFingerprint:auth.contextFingerprint};
    expect(s.hasPendingOwnerReview(rework.item.id,t.id,recovered)).toBeTrue();
    expect(s.readOwnerReview(rework.item.id,t.id,recovered)).toBeUndefined();
    expect(s.getCurrentWorkItem(rework.item.id,auth)?.businessState).toBe("changes_requested");
    const beforeFacts=s.readExecutionFacts(rework.item.id,t.id,auth);
    // Late duplicate legacy worker update cannot overwrite original receipt or
    // drive the business item back into awaiting_review.
    op.syncExecution({key:rework.fact.executionKey,status:"completed",topicSpecRevision:1,topicAttempt:rework.fact.attempt,review:"accepted"});
    s.recordExecution({...rework.fact,state:"succeeded",receipt:{status:"completed",result:"late duplicate"}});
    expect(s.readExecutionFacts(rework.item.id,t.id,auth)).toEqual(beforeFacts);
    expect(s.getCurrentWorkItem(rework.item.id,auth)?.businessState).toBe("changes_requested");
    expect(()=>s.reviewWorkItem({topicId:t.id,itemId:rework.item.id,expectedSpecRevision:1,state:"accepted",evidence:"old proof",auth})).toThrow(/业务状态|返工/);
    const newFact={...rework.fact,attempt:"new-native-run",executionKey:"new-real-rework"};
    s.registerExecution({...newFact,execution:{key:newFact.executionKey,status:"running",topicAttempt:newFact.attempt,topicSpecRevision:1}});
    op.syncExecution({key:newFact.executionKey,status:"completed",topicSpecRevision:1,topicAttempt:newFact.attempt});
    expect(s.getCurrentWorkItem(rework.item.id,auth)?.businessState).toBe("awaiting_review");
    expect(s.hasPendingOwnerReview(rework.item.id,t.id,recovered)).toBeTrue();
    expect(()=>s.reviewWorkItem({topicId:t.id,itemId:rework.item.id,expectedSpecRevision:1,state:"accepted",evidence:"new proof without owner",auth:recovered})).toThrow("待原用户确认");
    const fresh=s.getCurrentWorkItem(rework.item.id,auth)!;
    s.requestOwnerReview({topicId:t.id,itemId:rework.item.id,expectedRevision:fresh.revision,expectedSpecRevision:1,prompt:"请核对最新返工",auth,sourceKey:"new-review",actionKey:"request"});
    const token1=s.readOwnerReview(rework.item.id,t.id,auth)!.token;
    expect(token1).not.toBe(oldToken);
    let current=s.getCurrentWorkItem(rework.item.id,auth)!;
    s.moveWorkItem({itemId:current.id,topicId:t.id,toTopicId:dst.id,expectedSpecRevision:1,expectedRevision:current.revision,auth,sourceKey:"move",actionKey:"move"});
    current=s.getCurrentWorkItem(current.id,auth)!;
    s.moveWorkItem({itemId:current.id,topicId:dst.id,toTopicId:t.id,expectedSpecRevision:1,expectedRevision:current.revision,auth,sourceKey:"move-back",actionKey:"move"});
    const token2=s.readOwnerReview(rework.item.id,t.id,auth)!.token;
    expect(token2).not.toBe(token1);
    op.close();op=new OperatorStore(file,codec,true);s=op.topics;
    expect(s.readOwnerReview(rework.item.id,t.id,auth)?.token).toBe(token2);
    expect(fs.readdirSync(path.join(dir,"topic-migration-backups")).filter(n=>n.includes(".pre-topic-review-state."))).toHaveLength(1);
    const final=s.getCurrentWorkItem(rework.item.id,auth)!;
    expect(()=>s.confirmOwnerReview({topicId:t.id,itemId:final.id,expectedRevision:final.revision,expectedSpecRevision:1,token:token1,auth,sourceKey:"desktop:stale",actionKey:"review"})).toThrow("已改变");
    expect(s.confirmOwnerReview({topicId:t.id,itemId:final.id,expectedRevision:final.revision,expectedSpecRevision:1,token:token2,auth,sourceKey:"desktop:fresh",actionKey:"review"}).businessState).toBe("accepted");
  }finally{op.close();fs.rmSync(dir,{recursive:true,force:true});}
});
