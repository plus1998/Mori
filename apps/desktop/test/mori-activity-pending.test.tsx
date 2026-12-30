import {describe,expect,test} from "bun:test";
import {renderToStaticMarkup} from "react-dom/server";
import {buildActivityPendingRows,PendingActivityList} from "../src/renderer/MoriActivityPending";
import {projectActivityApprovals} from "../src/main/mori-activity-pending";
import type {OperatorSnapshot} from "../src/shared/im-operator";
import type {TopicSidebarView,TopicShareCandidate} from "../src/shared/assistant-topic-activity";

const origin={channelId:"feishu-1",platform:"feishu",chatType:"group",chatId:"private-chat-id",threadKey:"main",replyToMessageId:"original"};
const now="2026-12-29T17:00:00.000Z";
const snapshot={
  requestCards:[{id:"RC-001",title:"核对当前订单",requesterName:"项目同事",mode:"execute",originAddress:origin,channelId:"feishu-1",status:"pending_owner"},
    {id:"RC-002",title:"已经处理的旧授权",status:"approved_review"}],
  pendingDraftJobs:[{id:"job_"+"1".repeat(24),promptBrief:"确认客服回复",originChannelId:"feishu-1",originAddress:origin,status:"awaiting_reply_review",resultSummary:"实际确认正文"},
    {id:"job_"+"2".repeat(24),promptBrief:"等待回执的回复",originChannelId:"feishu-1",originAddress:origin,status:"awaiting_reply_review",progressText:"回复意图已提交，等待平台回执核对"},
    {id:"done-draft",promptBrief:"已经发送的旧草稿",status:"completed"}],
  memoryProposals:[{id:"memory-propose",title:"待确认记忆",status:"pending_owner"},{id:"old-memory",title:"已确认旧记忆",status:"approved"}],
  pendingDocWriteRequests:[{id:"doc-approval",title:"待写入报告",mode:"replace",status:"pending_owner"},{id:"old-doc",title:"已写入旧文档",status:"approved_written"}],
  projects:[{projectPath:"/fixture/project",displayName:"研发项目",enabledForOperator:true},{projectPath:"/private/off",displayName:"未授权项目",enabledForOperator:false}],
  channels:[{id:"feishu-1",displayName:"工作飞书"}],chatNames:{"feishu-1:private-chat-id":"订单群"},members:[],
} as unknown as OperatorSnapshot;
const shareBase={candidateId:"share-a",sourceName:"来源群",targetName:"目标群",sourceTopicName:"订单话题",targetTopicName:"同步话题",itemName:"同步摘要",summary:"明确授权的摘要"};
const shares=[{...shareBase,state:"ready"},{...shareBase,candidateId:"share-closed",itemName:"已送达的摘要",state:"sent"},
  {...shareBase,candidateId:"share-missing",itemName:"等待别人批准",state:"awaiting_target"},
  {...shareBase,candidateId:"share-unknown",itemName:"待核对分享",state:"unknown"}] as TopicShareCandidate[];
const view:TopicSidebarView={unassigned:[],topics:[{id:"topic-visible",title:"项目事项",updatedAt:now,open:true,
  sessions:[{threadId:"native-local",title:"原对话",kind:"conversation",state:"current"}],
  items:[{id:"i-decision",title:"真实待决策事项",stage:"decision",attention:{kind:"decision",prompt:"请选择行程日期"}},{id:"i-review",title:"助理验收中的内部结果",stage:"review"},
    {id:"i-owner-review",title:"需要本人确认设计稿",stage:"user_review",attention:{kind:"review",prompt:"请确认设计稿的文字布局"}},
    {id:"i-stale",title:"旧状态无实际问题",stage:"decision"},{id:"i-blocked",title:"内部阻塞",stage:"blocked"},{id:"i-changes",title:"内部需修订",stage:"changes"},
    {id:"i-unknown",title:"原执行待核对",stage:"reconcile"},{id:"i-done",title:"旧事项验收完毕",stage:"done"},
    {id:"i-run",title:"仍在正常执行",stage:"running"}]},
  {id:"topic-archived",title:"已归档话题",updatedAt:now,open:false,sessions:[],items:[{id:"i-old",title:"归档旧决策",stage:"decision"}]},
  {id:"external",title:"原飞书话题",updatedAt:now,open:true,sessions:[{threadId:"native-im",title:"原群",kind:"conversation",platform:"feishu",state:"current"}],
    items:[{id:"i-external",title:"原群待处理",stage:"decision",attention:{kind:"decision",prompt:"需本人在原群批准"}}]}]};
describe("Mori Activity pending",()=>{
  test("actual unresolved approvals and decisions first; hidden completed records and unknown are not approvals",()=>{
    const pending=projectActivityApprovals("assistant-a",snapshot,shares);
    expect(pending.projects.map(p=>p.displayName)).toEqual(["研发项目"]);
    expect(pending.approvals.filter(a=>a.actionable).map(a=>a.kind).sort()).toEqual(["document","draft","memory","request","share"]);
    expect(pending.approvals.find(a=>a.kind==="draft"&&!a.actionable)?.record.promptBrief).toBe("等待回执的回复");
    expect(pending.approvals.find(a=>a.kind==="share"&&!a.actionable)?.record.state).toBe("unknown");
    expect(projectActivityApprovals("assistant-b",snapshot,shares).approvals[0]!.token).not.toBe(pending.approvals[0]!.token);
    const rows=buildActivityPendingRows(pending,{id:"main-approval",kind:"approval",title:"主对话需要授权"},view);
    expect(rows[0]).toMatchObject({kind:"primary",label:"待授权"});
    expect(rows.find(r=>r.title==="真实待决策事项")).toMatchObject({kind:"topic",label:"待确认",topic:{threadId:"native-local"}});
    expect(rows.find(r=>r.title==="原群待处理")).toMatchObject({kind:"topic",topic:{platform:"feishu"}});
    expect(rows.find(r=>r.title==="原执行待核对")).toBeUndefined();
    expect(rows.find(r=>r.title==="助理验收中的内部结果")).toBeUndefined();
    expect(rows.find(r=>r.title==="需要本人确认设计稿")).toMatchObject({label:"待你验收",hint:"请确认设计稿的文字布局 · 项目事项"});
    const html=renderToStaticMarkup(<PendingActivityList rows={rows} loading={false} error={false} onSelect={()=>{}} onReload={()=>{}}/>);
    expect(html.indexOf("主对话需要授权")).toBeLessThan(html.indexOf("核对当前订单"));
    expect(html).toContain("待你验收");expect(html).toContain("请确认设计稿的文字布局");
    expect(html).toContain("待审核回复");
    expect(html).toContain("待核对回执");
    for(const title of ["助理验收中的内部结果","原执行待核对","旧状态无实际问题","内部阻塞","内部需修订","已经处理的旧授权","已经发送的旧草稿","已确认旧记忆","已写入旧文档","已送达的摘要","等待别人批准","旧事项验收完毕","仍在正常执行","归档旧决策","private-chat-id","RC-001"])expect(html).not.toContain(title);
  });
  test("empty or unavailable requests never fabricate a decision",()=>{
    const settled=renderToStaticMarkup(<PendingActivityList rows={[]} loading={false} error={false} onSelect={()=>{}} onReload={()=>{}}/>);
    expect(settled).toContain("暂无待处理");
    expect(settled).not.toContain("正在读取");
    expect(settled).toContain("待处理");
    const html=renderToStaticMarkup(<PendingActivityList rows={[]} loading={false} error={true} onSelect={()=>{}} onReload={()=>{}}/>);
    expect(html).toContain("暂不可读取");
    expect(html).not.toContain("待授权");
  });
});

import {PendingActivityReader,type PendingActivityReadState} from "../src/renderer/mori-pending-activity-reader";
import type {PendingActivityApprovalSnapshot} from "../src/shared/mori-activity-pending";
const defer=()=>{let resolve!:(data:PendingActivityApprovalSnapshot)=>void,reject!:(reason:unknown)=>void;
  const promise=new Promise<PendingActivityApprovalSnapshot>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=(ms=0)=>new Promise<void>(r=>setTimeout(r,ms));
const data=(revision:number,hasApproval=false):PendingActivityApprovalSnapshot=>{
  const result=projectActivityApprovals("assistant-a",snapshot,[]);
  return {...result,revision,approvals:hasApproval?result.approvals.slice(0,1):[],pendingTopics:{unassigned:[],topics:[]}};
};
const rendered=(s:PendingActivityReadState)=>renderToStaticMarkup(<PendingActivityList rows={buildActivityPendingRows(s.snapshot,undefined,s.snapshot?.pendingTopics)}
  loading={s.loading} error={s.error} onSelect={()=>{}} onReload={()=>{}}/>);
test("pending reader settles on ordinary event bursts, retains last projection during refresh, and honors revision-fenced push",async()=>{
  const reads:Array<ReturnType<typeof defer>>=[],states:PendingActivityReadState[]=[];
  const reader=new PendingActivityReader("assistant-a",()=>{const d=defer();reads.push(d);return d.promise;},s=>states.push(s),2,100);
  try{
    const start=reader.refresh();await tick();
    for(let n=0;n<100;n++)reader.schedule();
    expect(reads).toHaveLength(1);
    reads[0]!.resolve(data(1));await start;
    expect(rendered(states.at(-1)!)).toContain("暂无待处理");
    await tick(5);expect(reads).toHaveLength(2);
    // Repeated notifications must not flash the settled empty state.
    expect(states).toHaveLength(1);
    reader.push({assistantId:"assistant-a",revision:2,snapshot:data(2,true)});
    expect(rendered(states.at(-1)!)).toContain("核对当前订单");
    // A foreign assistant cannot replace the visible projection.
    reader.push({assistantId:"assistant-b",revision:99,snapshot:data(99)});
    expect(rendered(states.at(-1)!)).toContain("核对当前订单");
    // Real approval completion or permission revocation is authoritative
    // even while an earlier request is waiting to return the previous row.
    reader.push({assistantId:"assistant-a",revision:3,snapshot:data(3)});
    expect(rendered(states.at(-1)!)).toContain("暂无待处理");
    reads[1]!.resolve(data(2,true));await tick();
    expect(rendered(states.at(-1)!)).not.toContain("核对当前订单");
    expect(states.every(s=>!s.loading)).toBe(true);
    // A revocation/error tombstone cannot be replaced by a prior response.
    const wait=reader.refresh();await tick();
    reader.push({assistantId:"assistant-a",revision:4});
    reads.at(-1)!.resolve(data(3,true));await wait;
    expect(rendered(states.at(-1)!)).toContain("暂不可读取");
    expect(rendered(states.at(-1)!)).not.toContain("核对当前订单");
  }finally{reader.dispose();}
});
test("pending reader cannot repopulate a switched assistant; unavailable is not an empty approval",async()=>{
  const old=defer(),newer=defer(),states:PendingActivityReadState[]=[];
  const a=new PendingActivityReader("assistant-a",()=>old.promise,s=>states.push(s),1,100);
  const first=a.refresh();await tick();a.dispose();
  const b=new PendingActivityReader("assistant-b",()=>newer.promise,s=>states.push(s),1,100);
  const second=b.refresh();newer.resolve(data(8));await second;
  old.resolve(data(100,true));await first;
  expect(states).toHaveLength(1);expect(rendered(states[0]!)).toContain("暂无待处理");
  expect(rendered(states[0]!)).not.toContain("核对当前订单");b.dispose();
  const timed=new PendingActivityReader("assistant-c",()=>new Promise(()=>{}),s=>states.push(s),1,5);
  await timed.refresh();expect(rendered(states.at(-1)!)).toContain("暂不可读取");
  expect(rendered(states.at(-1)!)).not.toContain("暂无待处理");timed.dispose();
});
