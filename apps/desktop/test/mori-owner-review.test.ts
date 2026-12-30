import {expect,test} from "bun:test";
import {DatabaseSync} from "node:sqlite";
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
