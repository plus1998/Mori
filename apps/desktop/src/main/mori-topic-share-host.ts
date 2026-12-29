import { createHash } from "node:crypto";
import type { OperatorHost } from "./operator-host";
import type { InboundEventRecord } from "../shared/im-operator";
import type { NormalizedInboundMessage } from "../shared/im-channel";
import type { TopicAuthority,TopicShareApproval,TopicShareGrant,TopicReplyAddress,TopicWorkItem } from "../shared/mori-topic";

export interface TopicShareCandidateView {
  candidateId:string;sourceName:string;targetName:string;summary:string;sourceTopicName:string;itemName:string;
  targetTopicName?:string;state:"ready"|"awaiting_target"|"ambiguous"|"sent"|"unknown"|"failed";
}
type VerifiedReceipt={ref:string;relatedSourceId?:string;auth:TopicAuthority;event:InboundEventRecord;name:string;address:TopicReplyAddress;topicId:string;topicName:string;item?:TopicWorkItem};
type Candidate={view:TopicShareCandidateView;approval?:TopicShareApproval};
const digest=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const internalId=/\b(?:S-[a-f\d]{12}|W-\d{3,}|(?:wi|topic|scope|action|reply|share|subscription|lease|smsg|worker|execution|attempt)_[a-f\d-]{12,})\b/i;
const name=(value:string)=>value.trim().replace(/^[「『【“"']|[」』】”"']$/gu,"").trim();

function sourceConsent(text:string):{targetName:string;summary:string}|undefined {
  // Only a human's explicit consent and exact material, never an LLM classification.
  const match=text.trim().match(/^(?:同意|请)(?:向|给|在)\s*[「『【“"]?([^\n：:」』】”"]{1,100})[」』】”"]?\s*(?:共享|分享|同步|转发)(?:以下)?摘要[：:]\s*([\s\S]+)$/u);
  if(!match)return;
  const summary=match[2]!.trim(),targetName=name(match[1]!);
  if(!targetName||!summary||summary.length>12000||internalId.test(summary))return;
  return {targetName,summary};
}
function targetConsent(text:string):{sourceName:string;itemName?:string}|undefined {
  const m=text.trim().match(/^(?:同意|请)(?:在本群)?接收\s*来自\s*[「『【“"]?([^\n：:」』】”"]{1,100})[」』】”"]?\s*的\s*(?:[「『【“"]([^\n」』】”"]{1,150})[」』】”"]\s*)?(?:共享)?摘要[。！!\s]*$/u);
  if(!m)return;
  const sourceName=name(m[1]!);
  return sourceName?{sourceName,...(m[2]?{itemName:m[2].trim()}: {})}:undefined;
}
function sameAuthority(a:TopicAuthority,b:TopicAuthority):boolean{
  return a.scopeId===b.scopeId&&a.principalId===b.principalId&&a.authorityVersion===b.authorityVersion&&a.contextFingerprint===b.contextFingerprint;
}

/** Only the trusted desktop Operator confirmation path invokes this class.
 * No model tools enumerate cross-scope approvals or submit a recipient/body.
 */
export class MoriTopicShareHost {
  constructor(private readonly host:OperatorHost){}
  private read(ref:string):VerifiedReceipt|undefined {
    const {store}=this.host;
    const receipt=store.inbox.get(ref);
    const event=receipt&&store.inboundEvent(receipt.sourceRef);
    if(!receipt||!event||receipt.identity.platform!=="feishu"||event.chatType!=="group"||
      event.rawMeta.senderType!=="user"||receipt.recalledAt!==undefined||
      ["rejected","cancelled","unknown"].includes(receipt.state))return;
    const principal=store.findPrincipalByIdentity(event.channelId,event.senderPlatformId);
    if(principal?.id!==receipt.principalId||principal.role!=="owner")return;
    const message:NormalizedInboundMessage={platform:"feishu",senderType:"user",channelId:event.channelId,
      platformEventId:event.platformEventId,platformMessageId:event.platformMessageId,senderPlatformId:event.senderPlatformId,
      text:event.textContent,attachments:[],mentionedBot:event.mentionedBot,occurredAt:event.receivedAt,rawMeta:event.rawMeta,
      address:{platform:"feishu",channelId:event.channelId,chatId:event.chatId,chatType:"group",
        threadKey:event.threadKey,inThread:event.rawMeta.inThread===true,replyToMessageId:event.platformMessageId,
        ...(typeof event.rawMeta.platformThreadId==="string"?{platformThreadId:event.rawMeta.platformThreadId}:{})}};
    const auth=this.host.topicAuthority(message,principal);
    if(auth.scopeId!==receipt.scopeId||auth.authorityVersion!==receipt.authorityVersion||!this.host.verifyTopicAuthority(auth))return;
    const scope=store.topics.getScope(auth.scopeId);
    const groupName=store.getChatName(event.channelId,event.chatId);
    if(!scope||!groupName)return;
    // The approval may itself bind a Topic, or explicitly quote an original
    // message that already has a committed binding in this exact human scope.
    const parent=typeof event.rawMeta.parentId==="string"?event.rawMeta.parentId:undefined;
    const originalRef=parent?store.inboxSourceForReply(event.channelId,event.chatId,parent):undefined;
    const original=originalRef?store.inbox.get(originalRef):undefined;
    const exactRef=original&&original.scopeId===auth.scopeId&&original.principalId===auth.principalId&&
      original.authorityVersion===auth.authorityVersion&&original.recalledAt===undefined&&
      !["rejected","cancelled","unknown"].includes(original.state)?originalRef:undefined;
    const ownTopic=store.topics.resolveTopicForSource(ref,auth);
    const quotedTopic=exactRef?store.topics.resolveTopicForSource(exactRef,auth):undefined;
    if(ownTopic&&quotedTopic&&ownTopic.topicId!==quotedTopic.topicId)return;
    const topicId=ownTopic?.topicId??quotedTopic?.topicId;
    if(!topicId)return;
    const topic=store.topics.getTopic(topicId,auth);
    const ownItem=store.topics.resolveWorkItemForSource(ref,auth);
    const quotedItem=exactRef?store.topics.resolveWorkItemForSource(exactRef,auth):undefined;
    if(ownItem&&quotedItem&&ownItem.id!==quotedItem.id)return;
    const item=ownItem??quotedItem;
    if(item&&item.topicId!==topicId)return;
    return {ref,auth,event,name:groupName,topicId,topicName:topic.title,...(item?{item}:{}),
      ...(exactRef&&original?{relatedSourceId:original.identity.sourceId}:{}),
      address:{platform:"feishu",channelId:event.channelId,chatId:event.chatId,threadKey:scope.threadKey,
        replyToMessageId:event.platformMessageId,replyInThread:scope.threadKey!=="main"}};
  }
  private candidates():Candidate[] {
    const source:Array<{r:VerifiedReceipt;targetName:string;summary:string}>=[];
    const target:Array<{r:VerifiedReceipt;sourceName:string;itemName?:string}>=[];
    for(const event of this.host.store.listRecentInboundEvents(1000)){
      const send=sourceConsent(event.textContent),receive=targetConsent(event.textContent);
      if(!send&&!receive)continue;
      const ref=this.host.store.inbox.getBySourceRef(event.id)?.key;
      if(!ref)continue;
      let r:VerifiedReceipt|undefined;try{r=this.read(ref);}catch{continue;}
      if(!r)continue;
      if(send&&r.item)source.push({r,...send});
      if(receive)target.push({r,...receive});
    }
    // A repeated consent for the same item, exact text and destination does
    // not generate multiple possible publications. Latest original wins.
    const seenSources=new Set<string>();
    const sources=source.filter(s=>{
      const key=digest([s.r.auth.scopeId,s.r.item!.id,s.targetName,s.summary]);
      if(seenSources.has(key))return false;seenSources.add(key);return true;
    });
    const matches=(s:typeof source[number],t:typeof target[number])=>
      s.r.auth.scopeId!==t.r.auth.scopeId&&s.r.event.chatId!==t.r.event.chatId&&
      s.targetName===t.r.name&&s.r.name===t.sourceName&&(!t.itemName||t.itemName===s.r.item!.title);
    return sources.map(s=>{
      const item=s.r.item!;
      const view:TopicShareCandidateView={candidateId:digest([s.r.ref,item.id,item.specRevision,s.summary,s.targetName]),
        sourceName:s.r.name,targetName:s.targetName,summary:s.summary,sourceTopicName:s.r.topicName,itemName:item.title,state:"awaiting_target"};
      const candidateTargets=target.filter(t=>matches(s,t));
      if(!candidateTargets.length)return {view};
      // Multiple real groups with the same display name, several distinct
      // source items for a vague target consent, or multiple target topics
      // require clarification. Never guess or combine groups.
      const distinct=new Set(candidateTargets.map(t=>digest([t.r.auth.scopeId,t.r.topicId])));
      const directoryNames=Object.values(this.host.store.listChatNames());
      const duplicated=directoryNames.filter(n=>n===s.targetName).length>1||
        directoryNames.filter(n=>n===s.r.name).length>1;
      if(duplicated||distinct.size!==1||sources.filter(other=>candidateTargets.some(t=>matches(other,t))).length!==1){
        return {view:{...view,state:"ambiguous"}};
      }
      const t=candidateTargets[0]!;
      const actionKey=digest([s.r.ref,t.r.ref,item.id,item.specRevision,s.summary,s.r.topicId,t.r.topicId,t.r.address]);
      const approval:TopicShareApproval={actionKey,sourceTopicId:s.r.topicId,targetTopicId:t.r.topicId,itemId:item.id,
        expectedSpecRevision:item.specRevision,sourceAuthority:s.r.auth,targetAuthority:t.r.auth,sourceApprovalRef:s.r.ref,
        targetApprovalRef:t.r.ref,approvedSummary:s.summary,targetAddress:t.r.address};
      let prior=this.host.store.topics.findTopicShareByAction(s.r.auth.scopeId,actionKey);
      if(prior?.state==="revoked")return {view:{...view,state:"awaiting_target"}};
      let failed=false;
      if(prior){
        // Reconcile a crash between durable Outbox receipt and the separate
        // grant status. This is a read of existing delivery, never a new send.
        const attempt=this.host.store.findOutboxByIntent(t.r.address.channelId,digest(["topic-share",prior.id]));
        if(attempt?.status==="sent"&&attempt.messageId&&prior.state!=="sent")
          prior=this.host.store.topics.recordTopicShareDelivery(prior.id,"sent",{messageId:attempt.messageId});
        else if(attempt?.status==="unknown"&&prior.state!=="sent")
          prior=this.host.store.topics.recordTopicShareDelivery(prior.id,"unknown",{outboxId:attempt.id,state:"unknown"});
        else if(attempt?.status==="failed")failed=true;
      }
      return {view:{...view,candidateId:actionKey,targetTopicName:t.r.topicName,
        state:prior?.state==="sent"?"sent":prior?.state==="unknown"?"unknown":failed?"failed":"ready"},approval};
    });
  }
  listTopicShareApprovals():TopicShareCandidateView[]{return this.candidates().map(c=>c.view);}
  approveTopicShare(candidateId:string):TopicShareGrant {
    const c=this.candidates().find(candidate=>candidate.view.candidateId===candidateId);
    if(!c?.approval||!["ready","sent"].includes(c.view.state))throw Error("请重新核对双方原群授权及共享摘要，未发送。");
    return this.host.store.topics.approveTopicShare(c.approval);
  }
  getLiveShare(id:string):TopicShareGrant {
    const grant=this.host.store.topics.candidateTopicShare(id);
    if(!grant)throw Error("分享授权不存在。");
    const source=this.read(grant.sourceApprovalRef),target=this.read(grant.targetApprovalRef);
    if(!source||!target||!sameAuthority(source.auth,grant.sourceAuthority)||!sameAuthority(target.auth,grant.targetAuthority)||
      source.item?.id!==grant.itemId||target.topicId!==grant.targetTopicId||
      digest(target.address)!==digest(grant.targetAddress))
      throw Error("原共享请求或目标群授权已变化，停止发送。");
    const held=(r:VerifiedReceipt)=>[r.event.platformMessageId,r.relatedSourceId].some(id=>id&&this.host.store.inbox.outboundHeld(r.auth.scopeId,r.auth.principalId,id));
    const directory=Object.values(this.host.store.listChatNames());
    if(held(source)||held(target)||directory.filter(n=>n===source.name).length>1||directory.filter(n=>n===target.name).length>1)
      throw Error("原共享授权人已暂停发送，或原群名称不再唯一。");
    const send=sourceConsent(source.event.textContent),receive=targetConsent(target.event.textContent);
    if(!send||!receive||send.targetName!==target.name||receive.sourceName!==source.name||
      send.summary!==grant.approvedSummary||(receive.itemName&&receive.itemName!==source.item.title))
      throw Error("双范围明确批准的材料或受众已变化。");
    return this.host.store.topics.getTopicShare(id,source.auth,target.auth);
  }
}
