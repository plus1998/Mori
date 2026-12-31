import { createHash } from "node:crypto";
import type { WorkGroupFeed, WorkGroupMessage, WorkGroupReply } from "../shared/work-group-feed";
import type { InboundEventRecord } from "../shared/im-operator";
import type { TopicAuthority } from "../shared/mori-topic";
import type { ManagedAssistantInstance } from "./mori-assistant-manager";
import { normalizeFeishuChannelConfig } from "./operator-host";

function key(...parts:string[]):string {
  // Opaque React key only, never a visible task/conversation identifier or routing input.
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0,24);
}
function validTime(value: unknown, fallback:string):string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : fallback;
}
function label(value:unknown,fallback:string):string {
  return typeof value==="string" && value.trim() ? value.trim().slice(0,160) : fallback;
}
function sourceText(event:InboundEventRecord):string {
  // Quote enrichment, assistant context, paths, raw metadata and attachment
  // filenames/control instructions aren't part of the visible source message.
  // A forwarded bundle/card may contain other conversations; show its original
  // type, not the separately fetched/expanded contents.
  const kind = event.rawMeta.messageType;
  if(kind==="merge_forward")return "[合并转发消息]";
  if(kind==="interactive")return "[卡片消息]";
  const body = typeof event.rawMeta.groupDisplayText === "string" && event.rawMeta.groupDisplayText.trim()
    ? event.rawMeta.groupDisplayText : event.textContent;
  const attachments = event.attachments.filter(a=>a.platformMessageId===event.platformMessageId)
    .map(a=>a.kind==="image"?"[图片]":a.kind==="audio"?"[语音]":a.kind==="video"?"[视频]":"[附件]");
  const original=[body,...attachments].filter(Boolean).join("\n")||"[非文本消息]";
  return original.length>12000 ? original.slice(0,12000)+"\n…（显示原消息前 12000 字符）" : original;
}

/** Strictly a desktop owner read projection from the selected assistant's own
 * group-visible transport ledger, not the conversation/Topic native transcript.
 * It never mints scope grants, combines other bots' data, returns routing IDs,
 * calls a platform, or promotes a model result into a sent reply. */
export function readWorkGroupFeed(inst:ManagedAssistantInstance, requestedLimit=24):WorkGroupFeed {
  const result:WorkGroupFeed={assistantId:inst.id,messages:[],more:false};
  if(inst.kind!=="work")return result;
  const {operator,service}=inst,store=operator.store;
  const channel=store.getChannelPublic(operator.defaultFeishuChannelId);
  if(!channel?.enabled||channel.platform!=="feishu")return result;
  const cfg=normalizeFeishuChannelConfig(channel.config);
  if(cfg.processingMode!=="active")return result;
  const groupIds=cfg.groupScopeMode==="allowlist" ? cfg.allowedChatIds : store.groupChatIds(channel.id);
  const allowed=new Set(groupIds.filter(Boolean));
  if(!allowed.size)return result;
  const names=store.listChatNames();
  const limit=Math.max(1,Math.min(100,Math.trunc(requestedLimit)));
  const rows=store.workGroupActivity(channel.id,inst.id,[...allowed],Math.min(400,limit*4+1));
  const messages=new Map<string,WorkGroupMessage>();
  // Retain private exact source identity only in the host while correlating.
  const verifiedEvents=new Set<string>();
  function add(event:InboundEventRecord):WorkGroupMessage|undefined {
    if(event.channelId!==channel!.id||event.chatType!=="group"||!allowed.has(event.chatId)||
      !event.platformMessageId||event.rawMeta.senderType!=="user")return;
    const tenant=typeof event.rawMeta.eventTenantKey==="string"?event.rawMeta.eventTenantKey:undefined;
    const identity=key(event.channelId,tenant??"",event.chatId,event.platformMessageId);
    const existing=messages.get(identity);
    if(existing)return existing;
    if(verifiedEvents.has(event.id))return;
    verifiedEvents.add(event.id);
    const receipt=store.inbox.getBySourceRef(event.id);
    if(!receipt||!receipt.authorityVersion||receipt.identity.platform!=="feishu"||
      receipt.identity.channelId!==event.channelId||receipt.identity.targetId!==inst.id||
      receipt.identity.sourceId!==event.platformMessageId||receipt.sourceRef!==event.id||
      (receipt.state==="rejected"&&!receipt.recalledAt))return;
    const principal=store.findPrincipalByIdentity(event.channelId,event.senderPlatformId);
    if(!principal||principal.id!==receipt.principalId||event.principalId!==principal.id)return;
    const scope=store.topics.getScope(receipt.scopeId);
    const thread=event.rawMeta.inThread===true
      ? (typeof event.rawMeta.platformThreadId==="string"?event.rawMeta.platformThreadId:event.threadKey) : "main";
    if(!scope||scope.platform!=="feishu"||scope.chatType!=="group"||
      scope.channelId!==event.channelId||scope.chatId!==event.chatId||scope.threadKey!==thread||
      (scope.tenantKey??"")!==(tenant??"")||(receipt.identity.tenantKey??"")!==(tenant??""))return;
    const auth:TopicAuthority={scopeId:scope.id,principalId:principal.id,authorityVersion:receipt.authorityVersion,
      contextFingerprint:createHash("sha256").update(JSON.stringify([scope.id,principal.id,receipt.authorityVersion])).digest("hex"),
      ...(principal.role==="owner"?{isOwner:true}:{})};
    if(!operator.verifyTopicAuthority(auth))return;
    // Receipt is real, but only the actual sent audit below confers "replied".
    // Raw platform names are cosmetic and cannot establish any permission.
    const actor=principal.identities.find(p=>p.channelId===event.channelId&&p.platformUserId===event.senderPlatformId);
    if(!actor)return;
    const recalled=receipt.recalledAt!==undefined;
    const batchStatus=event.batchId?store.workGroupBatchStatus(event.batchId):undefined;
    const delivery=store.workGroupDeliveryState({channelId:event.channelId,chatId:event.chatId,messageId:event.platformMessageId,
      inboxKey:receipt.key,scopeId:scope.id,principalId:principal.id,authorityVersion:receipt.authorityVersion});
    // A provisional attention signal is not a terminal disposition: the
    // authorized Main may already be running (even after low-confidence JEV).
    // Preserve unknown delivery independently of any successful reply below.
    const status:WorkGroupMessage["status"]=recalled?"withdrawn":
      receipt.state==="unknown"||delivery==="unknown"?"unknown":receipt.state==="cancelled"?"cancelled":
      batchStatus==="awaiting_owner"?"awaiting_owner":
      receipt.state==="claimed"||receipt.state==="accepted"||delivery==="pending"?"working":
      batchStatus==="failed"||delivery==="failed"?"failed":
      receipt.state==="consumed"?(batchStatus==="ignored"?"quiet":"processed"):"received";
    const message:WorkGroupMessage={
      key:identity,group:label(names[event.channelId+":"+event.chatId]??cfg.allowedChatNames?.[event.chatId],"飞书群（群名未同步）"),
      sender:label(actor.rawName?.trim()|| (principal.displayName!==event.senderPlatformId ? principal.displayName : ""),"群成员（姓名未同步）"),
      at:validTime(event.rawMeta.occurredAt,event.receivedAt),
      text:recalled?"消息已撤回":sourceText(event),recalled,status,replies:[],
    };
    messages.set(identity,message);
    return message;
  }
  for(const event of rows.inbound)add(event);
  for(const outbound of rows.outbound){
    if(!outbound.replyToMessageId||!outbound.platformMessageId||outbound.channelId!==channel.id||
      outbound.chatType!=="group"||!allowed.has(outbound.chatId))continue;
    const parent=store.workGroupReplySource(channel.id,inst.id,outbound.chatId,outbound.replyToMessageId);
    const message=parent&&add(parent);
    if(!message)continue;
    const attachment=outbound.msgType==="image"||outbound.msgType==="file";
    // The audit's attachment labels can contain local file basenames that the
    // receiver never saw. Do not treat such local metadata as a sent message.
    const fullText=!attachment&&outbound.contentPreview.length>=1200 ? store.workGroupSentText(outbound) : undefined;
    const clipped=!attachment&&(fullText!==undefined ? fullText.length>12000 : outbound.contentPreview.length>=1200);
    const reply:WorkGroupReply={
      key:key(outbound.channelId,outbound.chatId,outbound.platformMessageId),
      at:outbound.createdAt,sender:label(service.settings.name,"工作助理"),
      text:outbound.recalledAt?"回复已撤回":attachment ? (outbound.msgType==="image"?"[已发送图片]":"[已发送文件]") : fullText?.slice(0,12000)||outbound.contentPreview||
        (outbound.msgType==="card"?"[卡片]":outbound.msgType==="image"?"[图片]":outbound.msgType==="file"?"[文件]":"[非文本消息]"),
      recalled:Boolean(outbound.recalledAt),previewOnly:!outbound.recalledAt&&clipped,
      ...(clipped?{previewLength:fullText!==undefined?12000:1200}:{}),
    };
    if(!message.replies.some(r=>r.key===reply.key))message.replies.push(reply);
  }
  for(const message of messages.values()){
    message.replies.sort((a,b)=>a.at.localeCompare(b.at)||a.key.localeCompare(b.key));
    if(!message.recalled&&message.replies.some(r=>!r.recalled)&&["received","processed","quiet"].includes(message.status))message.status="replied";
  }
  // Keep each request with its real reply even when that reply arrived later.
  // Order by the latest observed activity; all original timestamps remain intact.
  const activity=(m:WorkGroupMessage)=>m.replies.reduce((latest,r)=>r.at>latest?r.at:latest,m.at);
  const sorted=[...messages.values()].sort((a,b)=>activity(a).localeCompare(activity(b))||a.key.localeCompare(b.key));
  result.messages=sorted.slice(-limit);
  result.more=sorted.length>limit||rows.inbound.length>=Math.min(400,limit*4+1)||rows.outbound.length>=Math.min(400,limit*4+1);
  return result;
}
