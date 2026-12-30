import {topicBusinessTerminal} from "../shared/mori-topic-business-state";
import type { MoriFollowUpCommand,MoriFollowUpRow } from "../shared/mori-follow-ups";
import type { TopicAuthority } from "../shared/mori-topic";
import type { TopicActivityStage } from "../shared/assistant-topic-activity";
import type { AssistantWorkItemRecord } from "../shared/im-operator";
import type { OperatorHost } from "./operator-host";
import type { MoriAssistantService } from "./mori-assistant-service";

const trim=(value:string|undefined,fallback="")=>(value??"").replace(/\b(?:RC-\d+|W-\d{3,}|S-[a-f\d]{12}|(?:thr|topic|scope|wi|job|dispatch|smsg|action|reply|share|lease|prn|principal|iev|batch|exec|out|grant)_[a-f\d-]{12,})\b/gi,"").trim()||fallback;
const isClosed=(item:AssistantWorkItemRecord)=>item.topicId?topicBusinessTerminal(item.topicBusinessState):["done","cancelled"].includes(item.status);
function topicStatus(stage:TopicActivityStage,hasFuture:boolean,closed:boolean,nextAt?:string){
  if(stage==="reconcile")return "待核对";
  if(closed)return stage==="stopped"?"已停止":stage==="historical"?"历史已关闭":"已完成";
  if(stage==="running"||stage==="stopping")return (stage==="stopping"?"正在确认停止":"执行中")+(hasFuture?"":" · 无后续安排");
  if(stage==="decision"||stage==="review"||stage==="user_review")return stage==="decision"?"待确认":stage==="review"?"助理验收中":"待你验收";
  if(hasFuture)return Date.parse(nextAt!)<=Date.now()?"已到期待跟进":"等待下次跟进";
  return "暂无后续安排";
}
interface Target {row:MoriFollowUpRow; auth?:TopicAuthority; source?:AssistantWorkItemRecord}

/** Every target is derived from a fresh active-assistant owner projection.
 * IM grants are independently proven and remain read-only in the desktop list. */
function collect(service:MoriAssistantService,operator:OperatorHost,pairedWechat?:string):Target[]{
  const result:Target[]=[];
  const view=service.desktopTopicSidebar(pairedWechat),store=operator.store,topics=store.topics;
  const sessions=service.followUpContextSessions(pairedWechat);
  const auths=sessions.map(s=>service.followUpAuthority(s.threadId,pairedWechat)).filter((a):a is TopicAuthority=>!!a);
  for(const t of view.topics){
    const contexts=sessions.filter(s=>topics.topicSessionByThread(s.threadId)?.topicId===t.id);
    const session=contexts.find(s=>s.state==="current")??contexts[0];
    const auth=(session&&service.followUpAuthority(session.threadId,pairedWechat))??auths.find(a=>topics.canReadTopicContent(t.id,a))??
      t.items.map(i=>service.legacyPersonalReminderAuthority(i.id)).find(a=>a&&topics.canReadTopicContent(t.id,a));
    if(!auth||!topics.canReadTopicContent(t.id,auth))continue;
    const scope=topics.getScope(auth.scopeId);
    if(!scope||!["desktop","feishu","wechat"].includes(scope.platform))continue;
    const platform=scope.platform as MoriFollowUpRow["platform"];
    for(const projected of t.items){
      if(!topics.canReadWorkItemEvidence(projected.id,t.id,auth))continue;
      const item=store.getWorkItem(projected.id);
      if(!item||item.topicId!==t.id||item.specRevision===undefined)continue;
      // Ordinary tasks are not follow-ups. Durable scheduling/inspection evidence
      // also preserves entries after their next follow-up is cancelled/completed.
      if(!item.nextFollowUpAt&&!item.lastFollowUpAt&&!topics.hasFollowUpHistory(item.id,t.id,auth))continue;
      const legacyWechat=!!topics.legacyPersonalReminderOrigin(item.id);
      const closed=isClosed(item)||projected.stage==="done"||projected.stage==="historical";
      const ongoing=!closed&&!!item.nextFollowUpAt;
      const editable=platform==="desktop"&&t.open&&projected.stage!=="historical"&&
        (legacyWechat?!!service.legacyPersonalReminderAuthority(item.id):
          !!session&&session.state==="current"&&!!service.getDesktopTopicAuthority(session.threadId,true));
      const active=ongoing&&["running","stopping","decision","review","user_review","reconcile"].includes(projected.stage);
      result.push({auth,source:item,row:{kind:"topic",id:item.id,title:trim(item.title,"跟进事项"),sourceTitle:trim(t.title,"原话题"),platform:legacyWechat?"wechat":platform,
        stage:projected.stage,status:topicStatus(projected.stage,ongoing,closed,item.nextFollowUpAt)+
          (legacyWechat&&!closed?" · 原微信接收身份待核对":""),
        group:active?"active":ongoing?"waiting":"history",revision:item.revision,specRevision:item.specRevision,
        ...(item.nextFollowUpAt?{nextAt:item.nextFollowUpAt}:{}),...(item.lastFollowUpAt?{lastAt:item.lastFollowUpAt}:{}),
        ...(item.latestLogSummary?{summary:trim(item.latestLogSummary)}:{}),objective:trim(item.objective),
        topicId:t.id,...(platform==="desktop"&&session?{threadId:session.threadId}:{}),
        canReschedule:editable&&ongoing&&projected.stage!=="reconcile",canCancel:editable&&!!item.nextFollowUpAt,canEditLegacy:false}});
    }
  }
  // Unbound historical local tracker records, not newly created/unknown IM records.
  for(const item of store.listLegacyLocalFollowUps()){
    const closed=isClosed(item);
    const stage:TopicActivityStage=closed?(item.status==="cancelled"?"stopped":"historical"):item.status==="waiting_owner"?"decision":"received";
    result.push({source:item,row:{kind:"legacy",id:item.id,title:trim(item.title,"历史跟进"),sourceTitle:"历史跟进清单",platform:"desktop",
      stage,status:closed?item.status==="cancelled"?"已停止":"历史已关闭":item.nextFollowUpAt?Date.parse(item.nextFollowUpAt)<=Date.now()?"已到期待跟进":"等待下次跟进":item.status==="waiting_others"?"等待回应":"持续跟进",
      group:closed?"history":item.nextFollowUpAt?"waiting":"active",revision:item.revision,
      ...(item.nextFollowUpAt?{nextAt:item.nextFollowUpAt}:{}),...(item.lastFollowUpAt?{lastAt:item.lastFollowUpAt}:{}),
      ...(item.latestLogSummary?{summary:trim(item.latestLogSummary)}:{}),objective:trim(item.objective),
      canReschedule:!closed&&!!item.nextFollowUpAt,canCancel:!!item.nextFollowUpAt,canEditLegacy:!closed}});
  }
  // Real schedule definitions/occurrences: only verified conversation targets
  // of this assistant, never the global schedule catalogue or current selection.
  const sessionMap=new Map(sessions.map(s=>[s.threadId,s]));
  const scheduled=service.followUpSchedules([...sessionMap.keys()]);
  const records=new Map<string,{definition:typeof scheduled.schedules[number];occurrence?:typeof scheduled.occurrences[number];live:boolean}>();
  for(const o of scheduled.occurrences)if(!records.has(o.scheduleId))records.set(o.scheduleId,{definition:o.definition,occurrence:o,live:false});
  for(const d of scheduled.schedules)records.set(d.id,{definition:d,...(records.get(d.id)?.occurrence?{occurrence:records.get(d.id)!.occurrence!}:{}),live:true});
  for(const {definition:d,occurrence:o,live} of records.values()){
    const source=d.threadId&&sessionMap.get(d.threadId);
    if(!source||d.kind!=="assistant_action")continue;
    const platform=source.platform??"desktop";
    // A known historical native local binding can be viewed but not edited.
    const editable=platform==="desktop"&&(source.state===undefined||source.state==="current");
    const active=!!o&&["pending","dispatching","running","waiting_user","unknown"].includes(o.status);
    const future=!!(live&&d.enabled&&d.nextRunAt);
    const state=active?o!.status:future?"future":o?.status??(live?"paused":"cancelled");
    const labels:Record<string,string>={pending:"等待执行",dispatching:"正在投递",running:"执行中",waiting_user:"待确认",unknown:"执行状态待核对",future:"等待触发",completed:"已完成",failed:"执行失败",skipped:"错过执行",paused:"已暂停",cancelled:"已取消"};
    const stage:TopicActivityStage=state==="running"||state==="dispatching"?"running":state==="unknown"?"reconcile":state==="waiting_user"?"decision":state==="completed"?"done":state==="cancelled"?"stopped":state==="failed"||state==="skipped"?"blocked":"queued";
    const receipt=o?.assistant?.notification?.status;
    result.push({row:{kind:"schedule",id:d.id,title:trim(d.name,"定时跟进"),sourceTitle:trim(source.title,"原对话"),platform,
      stage,status:(labels[state]??"待核对")+(receipt==="unknown"?" · 回执待核对":receipt==="failed"?" · 通知失败":""),
      group:active?"active":future?"waiting":"history",revision:d.revision,
      ...(d.nextRunAt&&live?{nextAt:d.nextRunAt}:{}),...(o?{lastAt:o.scheduledAt}:{}),
      objective:trim(d.prompt),...(platform==="desktop"?{threadId:source.threadId}:{}),
      canReschedule:editable&&future&&!active,canCancel:editable&&live&&(future||o?.status==="pending"),canEditLegacy:false}});
  }
  return result;
}
export function listMoriFollowUps(service:MoriAssistantService,operator:OperatorHost,pairedWechat?:string):MoriFollowUpRow[]{
  return collect(service,operator,pairedWechat).map(t=>t.row).sort((a,b)=>
    (a.nextAt??"9999").localeCompare(b.nextAt??"9999")||(b.lastAt??"").localeCompare(a.lastAt??""));
}
function validate(value:unknown):MoriFollowUpCommand {
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("跟进操作参数无效。");
  const v=value as Record<string,unknown>;
  const keys=["kind","id","revision","specRevision","commandId","action","nextAt","title","objective"];
  if(Object.keys(v).some(k=>!keys.includes(k))||
    !["topic","schedule","legacy"].includes(String(v.kind))||!["reschedule","cancel","edit_legacy"].includes(String(v.action))||
    typeof v.id!=="string"||!v.id||v.id.length>256||typeof v.commandId!=="string"||!v.commandId||v.commandId.length>256||
    !Number.isSafeInteger(v.revision)||Number(v.revision)<1||
    (v.specRevision!==undefined&&(!Number.isSafeInteger(v.specRevision)||Number(v.specRevision)<1)))throw Error("跟进操作参数无效。");
  if(v.action==="reschedule"){
    if(typeof v.nextAt!=="string"||!Number.isFinite(Date.parse(v.nextAt))||Date.parse(v.nextAt)<=Date.now())throw Error("请选择未来时间。");
  }else if(v.nextAt!==undefined)throw Error("跟进操作参数无效。");
  if(v.action==="edit_legacy"){
    if(v.kind!=="legacy"||typeof v.title!=="string"||!v.title.trim()||v.title.length>200||typeof v.objective!=="string"||v.objective.length>2000)throw Error("请核对跟进内容。");
  }else if(v.title!==undefined||v.objective!==undefined)throw Error("跟进操作参数无效。");
  return v as unknown as MoriFollowUpCommand;
}
export async function actOnMoriFollowUp(service:MoriAssistantService,operator:OperatorHost,value:unknown,pairedWechat?:string){
  const c=validate(value),target=collect(service,operator,pairedWechat).find(t=>t.row.kind===c.kind&&t.row.id===c.id);
  const row=target?.row;
  if(!row||row.revision!==c.revision||row.specRevision!==c.specRevision||
    (c.action==="cancel"?!row.canCancel:c.action==="reschedule"?!row.canReschedule:!row.canEditLegacy))throw Error("跟进状态或原授权已改变，请重新查看。");
  if(c.kind==="topic"&&target?.auth&&row.topicId&&row.specRevision!==undefined){
    const base={topicId:row.topicId,itemId:row.id,expectedRevision:row.revision,expectedSpecRevision:row.specRevision,auth:target.auth,sourceKey:"desktop:"+c.commandId,actionKey:c.action==="cancel"?"cancel_future":"reschedule_follow_up"};
    if(c.action==="cancel")operator.store.topics.cancelFutureFollowUp(base);
    else operator.store.topics.updateWorkFollowUp({...base,nextFollowUpAt:c.nextAt!});
  }else if(c.kind==="legacy"){
    operator.saveExistingWorkItem({id:row.id,expectedRevision:row.revision,...(c.action==="edit_legacy"?{title:c.title!,objective:c.objective!}:{nextFollowUpAt:c.action==="cancel"?null:c.nextAt!})});
  }else if(c.kind==="schedule"&&c.action!=="edit_legacy"){
    await service.modifyFollowUpSchedule(row.id,row.revision,c.action,c.nextAt);
  }else throw Error("原跟进记录不可处理。");
  operator.notifyChanged();
}
