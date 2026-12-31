import {createHash} from "node:crypto";
import type {OperatorHost} from "./operator-host";
import type {
  PendingActivityApproval,PendingActivityApprovalSnapshot,PendingActivityApprovalCommand,PendingActivityApprovalResult,
} from "../shared/mori-activity-pending";
import type {OperatorSnapshot} from "../shared/im-operator";
import type {TopicShareCandidate} from "../shared/assistant-topic-activity";
import {OWNER_PRINCIPAL_ID} from "../shared/im-operator";

const token=(assistantId:string,kind:string,record:unknown)=>createHash("sha256")
  .update(JSON.stringify([assistantId,kind,record])).digest("hex");
const pendingDraftActionable=(job:OperatorSnapshot["pendingDraftJobs"][number])=>
  job.status==="awaiting_reply_review"&&!job.progressText?.includes("等待平台回执核对");

/** Narrow local-owner projection: don't return the complete operator snapshot
 * to an activity list, only actual unresolved approvals and factual states. */
type ApprovalSource=Pick<OperatorSnapshot,"requestCards"|"pendingDraftJobs"|"memoryProposals"|"pendingDocWriteRequests"|"projects"|"chatNames"|"channels"|"members">;
export function projectActivityApprovals(assistantId:string,snapshot:ApprovalSource,shares:TopicShareCandidate[]):PendingActivityApprovalSnapshot{
  const approvals:PendingActivityApproval[]=[
    ...snapshot.requestCards.filter(r=>r.status==="pending_owner").map(record=>({
      kind:"request" as const,record,ref:record.id,token:token(assistantId,"request",record),actionable:true as const})),
    ...snapshot.pendingDraftJobs.filter(r=>r.status==="awaiting_reply_review").map(record=>({
      kind:"draft" as const,record,ref:record.id,token:token(assistantId,"draft",record),actionable:pendingDraftActionable(record)})),
    ...snapshot.memoryProposals.filter(r=>r.status==="pending_owner").map(record=>({
      kind:"memory" as const,record,ref:record.id,token:token(assistantId,"memory",record),actionable:true as const})),
    ...(snapshot.pendingDocWriteRequests??[]).filter(r=>r.status==="pending_owner").map(record=>({
      kind:"document" as const,record,ref:record.id,token:token(assistantId,"document",record),actionable:true as const})),
    ...shares.filter(r=>!["sent","awaiting_target"].includes(r.state)).map(record=>({
      kind:"share" as const,record,ref:record.candidateId,token:token(assistantId,"share",record),actionable:record.state==="ready"})),
  ];
  return {approvals,projects:snapshot.projects.filter(p=>p.enabledForOperator).map(p=>({
    projectPath:p.projectPath,displayName:p.displayName})),chatNames:snapshot.chatNames??{},
    channelNames:Object.fromEntries(snapshot.channels.map(c=>[c.id,c.displayName])),
    memberNames:Object.fromEntries(snapshot.members.map(m=>[m.id,m.displayName]))};
}
export function loadActivityApprovals(operator:OperatorHost,assistantId:string):PendingActivityApprovalSnapshot {
  const store=operator.store;
  // Query pending rows directly. A recent-history snapshot (50 request
  // cards) can otherwise hide a still pending older request behind 50
  // already processed entries; don't read unrelated private memories/docs.
  const source:ApprovalSource={
    requestCards:store.listRequestCards(1000,"pending_owner").filter(card=>!store.imApproval(card.id)),
    pendingDraftJobs:store.listDispatchJobsByStatus(["awaiting_reply_review"]),
    memoryProposals:store.listMemoryProposals({status:"pending_owner",limit:200}),
    pendingDocWriteRequests:store.listDocWriteRequests("pending_owner",200),
    projects:operator.listProjects(),chatNames:store.listChatNames(),channels:store.listChannelsPublic(),members:store.listPrincipals(),
  };
  return projectActivityApprovals(assistantId,source,operator.listTopicShareApprovals());
}
function validString(value:unknown,max:number):value is string{return typeof value==="string"&&value.length<=max;}
function validate(value:unknown):PendingActivityApprovalCommand{
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("待处理内容已更新，请重新打开。");
  const v=value as Record<string,unknown>;
  if(!validString(v.ref,256)||!v.ref||!validString(v.token,64)||!/^[a-f0-9]{64}$/.test(v.token))throw Error("待处理内容已更新，请重新打开。");
  let keys=["kind","ref","token","action"];
  if(v.kind==="request"){
    if(v.action!=="approve_review"&&v.action!=="reject")throw Error("审批动作无效。");
    keys=keys.concat(["projectPathOverride","note"]);
    if((v.projectPathOverride!==undefined&&!validString(v.projectPathOverride,4096))||
      (v.note!==undefined&&!validString(v.note,4000)))throw Error("审批参数无效。");
  }else if(v.kind==="draft"){
    if(v.action!=="send"&&v.action!=="discard")throw Error("审批动作无效。");
    keys.push("editedReplyText");
    if(v.action==="send"&&(!validString(v.editedReplyText,32000)||!v.editedReplyText.trim()))throw Error("请填写确认外发的正文。");
    if(v.action==="discard"&&v.editedReplyText!==undefined)throw Error("审批参数无效。");
  }else if(v.kind==="share"){
    if(v.action!=="share")throw Error("审批动作无效。");
  }else if(v.kind==="memory"||v.kind==="document"){
    if(v.action!=="approve"&&v.action!=="reject")throw Error("审批动作无效。");
  }else throw Error("审批动作无效。");
  if(Object.keys(v).some(k=>!keys.includes(k)))throw Error("审批参数无效。");
  return value as PendingActivityApprovalCommand;
}

/** Callable only by ownerDesktopOnly manager IPC for its active assistant.
 * Re-read the original pending record/token; actual existing host approval
 * methods retain all project, requester, document revision and delivery gates. */
export async function resolveActivityApproval(operator:OperatorHost,assistantId:string,value:unknown):Promise<PendingActivityApprovalResult>{
  const command=validate(value),snapshot=loadActivityApprovals(operator,assistantId);
  const current=snapshot.approvals.find(a=>a.kind===command.kind&&a.ref===command.ref&&a.token===command.token&&a.actionable);
  if(!current)throw Error("待处理内容已变化或已经处理，请重新打开。");
  switch(command.kind){
    case "request":{
      if(current.kind!=="request")throw Error("审批已改变。");
      const project=command.projectPathOverride?.trim()||current.record.projectPath;
      if(command.action==="approve_review"&&!snapshot.projects.some(p=>p.projectPath===project))throw Error("请选择有权执行的项目。");
      const row=await operator.resolveRequestCard({requestCardId:current.ref,action:command.action,
        resolvedByPrincipalId:OWNER_PRINCIPAL_ID,...(command.action==="approve_review"?{projectPathOverride:project}:{}),
        ...(command.note?.trim()?{note:command.note.trim()}:{})});
      return {state:row.status==="rejected"?"rejected":row.status==="approved_review"?"approved":"submitted"};
    }
    case "draft":{
      const row=await operator.resolveDraftReply({jobId:current.ref,action:command.action,
        ...(command.action==="send"?{editedReplyText:command.editedReplyText!}:{})});
      return {state:row.status==="completed"?"sent":row.status==="cancelled"?"discarded":"unknown"};
    }
    case "memory":{
      const result=operator.resolveMemoryProposal(OWNER_PRINCIPAL_ID,{proposalId:current.ref,action:command.action,resolvedByPrincipalId:OWNER_PRINCIPAL_ID});
      return {state:result.proposal.status==="approved"&&result.savedMemory?"approved":result.proposal.status==="rejected"?"rejected":"unknown"};
    }
    case "document":{
      const result=await operator.resolveDocWriteRequest({requestId:current.ref,decision:command.action});
      return {state:result.request.status==="approved_written"?"sent":result.request.status==="rejected"?"rejected":result.request.status==="failed"?"failed":"unknown"};
    }
    case "share":{
      const result=await operator.approveAndSendTopicShare(current.ref);
      return {state:result.sent&&result.state==="sent"&&!!result.messageId?"sent":result.state==="failed"?"failed":result.state==="unknown"?"unknown":"submitted"};
    }
  }
}
