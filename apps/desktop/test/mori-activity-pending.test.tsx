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
  items:[{id:"i-decision",title:"真实待决策事项",stage:"decision"},{id:"i-review",title:"待验收结果",stage:"review"},
    {id:"i-unknown",title:"原执行待核对",stage:"reconcile"},{id:"i-done",title:"旧事项验收完毕",stage:"done"},
    {id:"i-run",title:"仍在正常执行",stage:"running"}]},
  {id:"topic-archived",title:"已归档话题",updatedAt:now,open:false,sessions:[],items:[{id:"i-old",title:"归档旧决策",stage:"decision"}]},
  {id:"external",title:"原飞书话题",updatedAt:now,open:true,sessions:[{threadId:"native-im",title:"原群",kind:"conversation",platform:"feishu",state:"current"}],
    items:[{id:"i-external",title:"原群待处理",stage:"decision"}]}]};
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
    expect(rows.find(r=>r.title==="原执行待核对")).toMatchObject({label:"待核对"});
    const html=renderToStaticMarkup(<PendingActivityList rows={rows} loading={false} error={false} onSelect={()=>{}} onReload={()=>{}}/>);
    expect(html.indexOf("主对话需要授权")).toBeLessThan(html.indexOf("核对当前订单"));
    expect(html).toContain("待审核回复");
    expect(html).toContain("待核对回执");
    for(const title of ["已经处理的旧授权","已经发送的旧草稿","已确认旧记忆","已写入旧文档","已送达的摘要","等待别人批准","旧事项验收完毕","仍在正常执行","归档旧决策","private-chat-id","RC-001"])expect(html).not.toContain(title);
  });
  test("empty or unavailable requests never fabricate a decision",()=>{
    expect(renderToStaticMarkup(<PendingActivityList rows={[]} loading={false} error={false} onSelect={()=>{}} onReload={()=>{}}/>)).toBe("");
    const html=renderToStaticMarkup(<PendingActivityList rows={[]} loading={false} error={true} onSelect={()=>{}} onReload={()=>{}}/>);
    expect(html).toContain("暂不可读取");
    expect(html).not.toContain("待授权");
  });
});
