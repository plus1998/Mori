import { UserFacingErrorText } from "./UserFacingErrorText";
import {i18n} from "./i18n";
import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle,CheckCircle2,ChevronRight,ClipboardCheck,FileCheck2,Inbox,KeyRound,LoaderCircle,MessageCircle,RefreshCw,ShieldCheck,X } from "lucide-react";
import type { MoriAssistantPendingInput } from "../shared/mori-assistant";
import type { TopicActivityCommand,TopicActivityControl,TopicActivityItem,TopicActivityStage,TopicActivityView,TopicSidebarView } from "../shared/assistant-topic-activity";
import type { PendingActivityApproval,PendingActivityApprovalCommand,PendingActivityApprovalResult,PendingActivityApprovalSnapshot } from "../shared/mori-activity-pending";
import { SettingsButton,SettingsInput,SettingsSelect,SettingsTextarea } from "./components/SettingsControls";
import { moriOperatorUiText as ui } from "./mori-ui-copy";
import { stageText } from "./AssistantTopicActivity";
import { ActivityExecutionBranches,activityChoices,sameActivityChoice,activityChoiceLabel,activityChoiceKey,multiActivityBranches,type ActivityChoice } from "./ActivityExecutionBranches";
import {initialPendingActivityRead,PendingActivityReader} from "./mori-pending-activity-reader";
import "./mori-activity-pending.css";

type TopicPending={topicId:string;itemId:string;threadId?:string;topicTitle:string;title:string;stage:TopicActivityStage;platform?:string;prompt?:string};
type PendingRow={key:string;kind:"primary";input:MoriAssistantPendingInput;title:string;label:string;hint:string;rank:number}
  | {key:string;kind:"approval";entry:PendingActivityApproval;title:string;label:string;hint:string;rank:number}
  | {key:string;kind:"topic";topic:TopicPending;title:string;label:string;hint:string;rank:number};

const stages:Partial<Record<TopicActivityStage,string>>={decision:"待确认",user_review:"待你验收"};
const natural=(text:string|undefined,fallback="")=>(text??"").replace(/\b(?:RC-\d+|W-\d{3,}|S-[a-f\d]{12}|(?:thr|topic|scope|wi|job|dispatch|smsg|action|reply|share|lease|prn|principal|iev|batch|exec|out|grant)_[a-f\d-]{12,})\b/gi,"").replace(/^\s*[：:·-]\s*|\s*[：:·-]\s*$/g,"").trim()||fallback;
const projectName=(path:string|undefined,snapshot:PendingActivityApprovalSnapshot|undefined)=>
  natural(snapshot?.projects.find(p=>p.projectPath===path)?.displayName ?? path?.split(/[\\/]/).filter(Boolean).at(-1),ui("未指定项目"));
function audience(snapshot:PendingActivityApprovalSnapshot|undefined,channelId:string,chatId:string,chatType:string,requester?:string){
  const channel=natural(snapshot?.channelNames[channelId],ui("原飞书"));
  const room=natural(snapshot?.chatNames[channelId+":"+chatId],chatType==="direct"?natural(requester,ui("原私聊")):ui("原群聊（名称暂不可用）"));
  return channel+" · "+room;
}
function approvalCopy(entry:PendingActivityApproval,snapshot:PendingActivityApprovalSnapshot){
  switch(entry.kind){
    case "request": return {title:natural(entry.record.title,natural(entry.record.requesterName,ui("项目需求"))),label:"待授权",hint:natural(entry.record.requesterName,ui("原请求人"))+" · "+(entry.record.mode==="execute"?ui("项目执行"):ui("只读排查")),rank:2};
    case "draft": return {title:natural(entry.record.promptBrief,ui("回复草稿")).slice(0,90),label:entry.actionable?"待审核回复":"待核对回执",
      hint:audience(snapshot,entry.record.originChannelId,entry.record.originAddress.chatId,entry.record.originAddress.chatType),rank:entry.actionable?3:5};
    case "document": return {title:natural(entry.record.title,ui("飞书文档")),label:"待确认写入",hint:entry.record.mode==="replace"?ui("覆盖文档"):entry.record.mode==="append"?ui("追加内容"):ui("新建文档"),rank:2};
    case "memory": return {title:natural(entry.record.title,ui("记忆提议")),label:"待确认记忆",hint:ui("记忆提议"),rank:4};
    case "share":return {title:natural(entry.record.itemName,ui("摘要分享")),label:entry.record.state==="ready"?"待确认分享":entry.record.state==="unknown"?"待核对回执":entry.record.state==="ambiguous"?"待澄清":"未能送达",
      hint:natural(entry.record.sourceName)+" → "+natural(entry.record.targetName),rank:entry.actionable?2:5};
  }
}

/** Pure, status-based ordering. Historical/queued/running/done rows never
 * appear as a user's approval, nor do unknown facts become an authorization. */
export function buildActivityPendingRows(snapshot:PendingActivityApprovalSnapshot|undefined,input:MoriAssistantPendingInput|undefined,view:TopicSidebarView|undefined):PendingRow[]{
  const rows:PendingRow[]=[];
  if(input)rows.push({key:"primary:"+input.id,kind:"primary",input,title:natural(input.title,ui("当前对话待处理")),
    label:input.kind==="approval"?"待授权":input.kind==="vault_save"?"待确认保存":"待回答",hint:ui("当前主对话"),rank:0});
  if(snapshot)for(const entry of snapshot.approvals)rows.push({key:entry.kind+":"+entry.ref,kind:"approval",entry,...approvalCopy(entry,snapshot)});
  for(const topic of view?.topics??[]){
    if(!topic.open)continue;
    const context=topic.detailContext;
    const local=context?.platform==="desktop"&&context.state==="current"&&context.threadId?context:undefined;
    const external=context?.platform==="feishu"||context?.platform==="wechat"?context:undefined;
    for(const item of topic.items){
      const label=stages[item.stage];
      if(!label||!item.attention||item.attention.kind!==(item.stage==="user_review"?"review":"decision"))continue;
      const target:TopicPending={topicId:topic.id,itemId:item.id,topicTitle:topic.title,title:item.title,stage:item.stage,prompt:natural(item.attention.prompt,"查看需确认内容"),
        ...(local?.threadId?{threadId:local.threadId}:external?.platform?{platform:external.platform}:{})};
      rows.push({key:"topic:"+topic.id+":"+item.id,kind:"topic",topic:target,title:natural(item.title,ui("跟进事项")),
        label,hint:natural(item.attention.prompt,ui("查看需确认内容"))+" · "+natural(topic.title,ui("原话题"))+(external&&!local?" · "+(external.platform==="feishu"?ui("飞书"):ui("微信")):""),
        rank:item.stage==="decision"?1:3});
    }
  }
  return rows.sort((a,b)=>a.rank-b.rank);
}

export function PendingActivityList({rows,loading,error,onSelect,onReload}:{
  rows:PendingRow[];loading:boolean;error:boolean;onSelect:(row:PendingRow)=>void;onReload:()=>void;
}){
  return <section className="mori-activity-pending" aria-label={ui("待处理")}>
    <header className="mori-activity-pending-head">
      <Inbox size={15} aria-hidden/><strong>{ui("待处理")}</strong>{rows.length>0&&<span className="mori-activity-pending-count">{rows.length}</span>}
      <button type="button" title={ui("刷新")} aria-label={ui("刷新待处理事项")} disabled={loading} onClick={onReload}
        className="mori-activity-pending-refresh"><RefreshCw size={13} className={loading?"spinning":""} aria-hidden/></button>
    </header>
    {error&&<p role="alert" className="mori-activity-pending-note">{ui("待处理状态暂不可读取，请刷新。")}</p>}
    <ul className="mori-activity-pending-list">
      {rows.map(row=>{
        const Icon=row.kind==="primary"?(row.input.kind==="question"?MessageCircle:KeyRound):
          row.kind==="approval"?(row.entry.kind==="document"?FileCheck2:row.entry.actionable?ShieldCheck:AlertCircle):
          row.topic.stage==="decision"?MessageCircle:row.topic.stage==="user_review"?ClipboardCheck:AlertCircle;
        return <li key={row.key}><button type="button" className="mori-activity-pending-row"
          onClick={()=>onSelect(row)} aria-label={ui(row.label)+"："+row.title}>
          <Icon size={15} aria-hidden className={row.rank>=5?"is-muted":"is-attention"}/>
          <span className="mori-activity-pending-copy"><strong>{row.title}</strong><small>{row.hint}</small></span>
          <span className={"mori-activity-pending-label"+(row.rank>=5?" is-muted":"")}>{ui(row.label)}</span>
          <ChevronRight size={13} aria-hidden/>
        </button></li>;
      })}
    </ul>
    {loading&&!rows.length&&<p role="status" className="mori-activity-pending-note">{ui("正在读取待处理事项…")}</p>}
    {!loading&&!error&&!rows.length&&<p className="mori-activity-pending-note">{ui("暂无待处理")}</p>}
  </section>;
}
const actualResult:Record<PendingActivityApprovalResult["state"],string>={
  approved:"已批准，后续执行或写入状态仍以实际进展为准。",
  rejected:"已拒绝。",sent:"已确认完成发送或写入。",discarded:"已放弃发送。",
  unknown:"处理结果待核对，未确认完成。",failed:"未能确认成功送达或写入。",
  submitted:"处理已提交，尚待实际结果确认。",
};
const visibility={"owner_only":"仅本人","project_shared":"项目内共享","external_safe":"可对外使用"};
type ScopeAction=PendingActivityApprovalCommand;

function PendingDialog({title,children,busy,onClose}:{title:string;children:React.ReactNode;busy:boolean;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const node=ref.current;node?.showModal();
    return()=>{if(node?.open)node.close();};
  },[]);
  return createPortal(<dialog ref={ref} className="mori-pending-dialog" aria-label={title}
    onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <header className="mori-pending-dialog-head"><h2>{title}</h2>
      <button type="button" disabled={busy} aria-label={ui("关闭")} onClick={onClose}><X size={18} aria-hidden/></button>
    </header>
    <div className="mori-pending-dialog-body">{children}</div>
  </dialog>,document.body);
}
function ApprovalContent({entry,snapshot,stale,busy,onSubmit,notice}:{
  entry:PendingActivityApproval;snapshot:PendingActivityApprovalSnapshot;stale:boolean;busy:boolean;
  onSubmit:(command:ScopeAction)=>void;notice:string;
}){
  const [project,setProject]=useState(entry.kind==="request"&&snapshot.projects.some(p=>p.projectPath===entry.record.projectPath)?entry.record.projectPath:"");
  const [note,setNote]=useState("");
  const [draft,setDraft]=useState(entry.kind==="draft"?entry.record.resultSummary??"":"");
  const [confirm,setConfirm]=useState<ScopeAction>();
  const base={ref:entry.ref,token:entry.token};
  const disabled=stale||busy||!entry.actionable||!!notice;
  const button=(label:string,command:ScopeAction,primary=false,blocked=false)=>
    <SettingsButton type="button" variant={primary?"primary":"secondary"} disabled={disabled||blocked} onClick={()=>setConfirm(command)}>{ui(label)}</SettingsButton>;
  const context=(title:string,copy:string)=><div className="mori-pending-context"><small>{ui(title)}</small><span>{copy}</span></div>;
  const body=(label:string,copy:string)=><section className="mori-pending-content"><h4>{ui(label)}</h4><pre>{copy||ui("暂无正文")}</pre></section>;
  let content:React.ReactNode;
  if(entry.kind==="request"){
    const r=entry.record;
    content=<>
      {context("请求人",natural(r.requesterName,ui("原请求人")))}
      {context("原会话",audience(snapshot,r.channelId,r.originAddress.chatId,r.originAddress.chatType,r.requesterName))}
      {context("执行范围",r.mode==="execute"?ui("工程执行，需要后续审核结果"):ui("只读排查"))}
      {body("原请求",r.rawMessage)}
      <label className="mori-pending-field"><span>{ui("目标项目")}</span><SettingsSelect disabled={disabled||!!confirm} value={project} onChange={e=>setProject(e.target.value)}>
        <option value="">{ui("请选择实际授权项目")}</option>{snapshot.projects.map(p=><option key={p.projectPath} value={p.projectPath}>{natural(p.displayName,projectName(p.projectPath,snapshot))}</option>)}
      </SettingsSelect></label>
      <label className="mori-pending-field"><span>{ui("说明（可选）")}</span><SettingsInput disabled={disabled||!!confirm} value={note} onChange={e=>setNote(e.target.value)}/></label>
      {!confirm&&<div className="mori-pending-actions">
        {button("拒绝请求",{...base,kind:"request",action:"reject",...(note.trim()?{note:note.trim()}:{})})}
        {button("同意处理，结果需审核",{...base,kind:"request",action:"approve_review",projectPathOverride:project,...(note.trim()?{note:note.trim()}:{})},true,!project)}
      </div>}
    </>;
  }else if(entry.kind==="draft"){
    const r=entry.record;
    content=<>{context("原回报地址",audience(snapshot,r.originChannelId,r.originAddress.chatId,r.originAddress.chatType))}
      {context("项目",projectName(r.projectPath,snapshot))}
      <label className="mori-pending-field"><span>{ui("将发送的完整回复")}</span><SettingsTextarea rows={7} value={draft} disabled={disabled||!!confirm} onChange={e=>setDraft(e.target.value)}/></label>
      {!entry.actionable&&<p className="mori-pending-warning">{ui("原发送意图已提交，实际回执待核对。不得重复发送或当作未发送的草稿放弃。")}</p>}
      {!confirm&&entry.actionable&&<div className="mori-pending-actions">
        {button("放弃外发回复",{...base,kind:"draft",action:"discard"})}
        {button("向原会话发送此回复",{...base,kind:"draft",action:"send",editedReplyText:draft},true,!draft.trim())}
      </div>}
    </>;
  }else if(entry.kind==="memory"){
    const r=entry.record;
    content=<>{context("保存范围",ui(visibility[r.visibilityScope]))}{context("原因",r.reason)}
      {r.sensitivityReason&&context("敏感内容说明",r.sensitivityReason)}
      {body("将保存的记忆",r.content)}
      {!confirm&&<div className="mori-pending-actions">
        {button("不保存",{...base,kind:"memory",action:"reject"})}
        {button("确认保存此记忆",{...base,kind:"memory",action:"approve"},true)}
      </div>}</>;
  }else if(entry.kind==="document"){
    const r=entry.record;
    content=<>{context("请求人",natural(snapshot.memberNames[r.requestedByPrincipalId],ui("原请求人")))}
      {context("写入方式",ui(r.mode==="replace"?"覆盖文档":r.mode==="append"?"追加内容":"新建文档"))}
      {context("可见范围",ui(visibility[r.visibilityScope]))}
      {r.targetUrl&&context("原目标文档",r.targetUrl)}
      {r.mode==="replace"&&<p className="mori-pending-warning">{ui("确认后会尝试覆盖原文档内容；原版本不匹配时不会写入。")}</p>}
      {body("将写入的完整内容",r.markdownContent)}
      {!confirm&&<div className="mori-pending-actions">
        {button("拒绝写入",{...base,kind:"document",action:"reject"})}
        {button("确认写入飞书",{...base,kind:"document",action:"approve"},true)}
      </div>}</>;
  }else{
    const r=entry.record;
    content=<>{context("来源群",r.sourceName+" · "+r.sourceTopicName)}
      {context("接收群",r.targetName+(r.targetTopicName?" · "+r.targetTopicName:""))}
      {body("双方批准的精确摘要",r.summary)}
      <p className="mori-pending-note">{ui("只分享获准的原文，不附聊天记录、文件或额外链接。")}</p>
      {!entry.actionable&&<p className="mori-pending-warning">{ui("原授权或送达状态待核对，不能自动再次发送。")}</p>}
      {!confirm&&entry.actionable&&<div className="mori-pending-actions">{button("核对并分享此摘要",{...base,kind:"share",action:"share"},true)}</div>}
    </>;
  }
  return <div aria-busy={busy}>
    {content}
    {confirm&&<div className="mori-pending-confirm">
      <p>{ui("确认以上具体内容和范围后提交本次处理。")}</p>
      <SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>setConfirm(undefined)}>{ui("返回")}</SettingsButton>
      <SettingsButton type="button" variant="primary" disabled={disabled} onClick={()=>onSubmit(confirm)}>
        {busy&&<LoaderCircle size={14} className="spinning"/>}{ui("确认")}
      </SettingsButton>
    </div>}
    {stale&&!notice&&<p role="alert" className="mori-pending-warning">{ui("原记录或权限已改变，请关闭后重新打开最新内容。")}</p>}
    {notice&&<p role="status" className="mori-pending-notice">{ui(notice)}</p>}
  </div>;
}

const topicActionLabels:Partial<Record<TopicActivityControl,string>>={
  approve:"仅允许此次操作",reject:"拒绝此次操作",answer:"提交回答",review:"确认验收通过",waive_review:"交由助理验收",retry_review:"重新核对",append:"补充要求",
  revise:"修订事项目标",recover:"核对后恢复",resume:"继续事项",stop:"停止当前工作",cancel_future:"取消后续跟进",move:"更正所属话题",
};
function TopicPendingContent({assistantId,row,busy,onBusyChange}:{assistantId:string;row:TopicPending;busy:boolean;onBusyChange:(b:boolean)=>void}){
  const [data,setData]=useState<TopicActivityView>();
  const [error,setError]=useState(""),[notice,setNotice]=useState("");
  const [selection,setSelection]=useState<ActivityChoice&{revision:number;specRevision:number}>();
  const [text,setText]=useState("");
  const [destination,setDestination]=useState("");
  const serial=useRef(0),inflight=useRef(false),attempt=useRef<{shape:string;commandId:string}|undefined>(undefined);
  const live=useRef(true);
  const reload=useCallback(async()=>{
    if(!row.threadId)return;
    const seq=++serial.current;
    try {
      const next=await window.eco?.moriAssistantSidebarTopicActivity(assistantId,row.threadId,row.topicId,row.itemId);
      if(seq===serial.current){setData(next);setError(next?"":ui("原事项授权或状态已改变。"));}
    }catch{
      if(seq===serial.current){setData(undefined);setError(ui("原事项已处理、状态或权限已改变，请重新打开最新内容。"));}
    }
  },[assistantId,row.threadId,row.topicId,row.itemId]);
  useEffect(()=>{
    live.current=true;void reload();let timer:number|undefined;
    const queue=()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>void reload(),100);};
    const off=window.eco?.onMoriOperatorChanged?.(id=>{if(!id||id===assistantId)queue();});
    const offA=window.eco?.onMoriAssistantsChanged?.(e=>{if(e.assistantId===assistantId)queue();});
    const offC=window.eco?.onMoriAssistantChanged?.(queue);
    window.addEventListener("focus",queue);
    return()=>{live.current=false;++serial.current;window.clearTimeout(timer);off?.();offA?.();offC?.();window.removeEventListener("focus",queue);};
  },[assistantId,reload]);
  if(!row.threadId)return <div>
    <p>{natural(row.topicTitle)} · {natural(row.title)}</p>
    {row.prompt&&<p>{natural(row.prompt)}</p>}
    <p className="mori-pending-warning">{ui(row.platform==="feishu"?"请在原飞书会话处理此事项，不能借用本机身份代为授权。":
      row.platform==="wechat"?"请在原微信会话处理此事项，不能借用本机身份代为授权。":"原可处理会话暂不可核验，保留事项待核对。")}</p>
  </div>;
  const item=data?.topics.find(t=>t.id===row.topicId)?.items.find(i=>i.id===row.itemId);
  const destinations=data?.topics.filter(t=>item?.moveTargets?.includes(t.id))??[];
  const token=(i:TopicActivityItem,a:TopicActivityControl)=>a==="review"?i.ownerReview?.token:a==="waive_review"?i.ownerReviewHold?.token:a==="retry_review"?i.reviewRecovery?.token:["approve","reject","answer"].includes(a)?i.decision?.token:undefined;
  const available=(i:TopicActivityItem)=>activityChoices(i,a=>token(i,a)).filter(c=>topicActionLabels[c.action]&&(c.action!=="move"||destinations.length>0));
  const multi=!!item&&multiActivityBranches(item);
  const choose=(choice:ActivityChoice)=>{
    if(!item)return;
    setNotice("");setSelection({...choice,revision:item.revision,specRevision:item.specRevision});setText(choice.action==="revise"?item.objective:"");setDestination("");
  };
  const current=Boolean(item&&selection&&available(item).some(c=>sameActivityChoice(c,selection))&&
    item.revision===selection.revision&&item.specRevision===selection.specRevision);
  const needsText=selection&&["answer","append","revise","recover"].includes(selection.action);
  const submit=async()=>{
    if(!item||!selection||!current||!row.threadId||inflight.current||!window.eco||
      (selection.action==="move"&&!destinations.some(t=>t.id===destination)))return;
    inflight.current=true;onBusyChange(true);setNotice("");setError("");
    const args:Omit<TopicActivityCommand,"commandId">={threadId:row.threadId,topicId:row.topicId,itemId:row.itemId,action:selection.action,
      expectedRevision:selection.revision,expectedSpecRevision:selection.specRevision,
      ...(selection.decisionToken?{decisionToken:selection.decisionToken}:{}),
      ...(selection.branchToken?{branchToken:selection.branchToken}:{}),...(selection.stopAllToken?{stopAllToken:selection.stopAllToken}:{}),...(needsText&&text.trim()?{text:text.trim()}:{}),
      ...(selection.action==="move"?{targetTopicId:destination}:{})};
    const shape=JSON.stringify(args);
    if(!attempt.current||attempt.current.shape!==shape)attempt.current={shape,commandId:crypto.randomUUID()};
    try{
      await window.eco.moriAssistantActOnSidebarTopicItem(assistantId,{...args,commandId:attempt.current.commandId});
      attempt.current=undefined;
      if(live.current){setNotice(ui("已提交处理，请以实际更新后的事项状态为准。"));setSelection(undefined);setText("");setDestination("");}
    }catch{if(live.current)setNotice(ui("处理未获确认，请核对最新事项，勿重复猜测。"));}
    finally{inflight.current=false;if(live.current){onBusyChange(false);await reload();}}
  };
  return <>
    {item?<>
      <div className="mori-pending-context"><small>{ui("原话题")}</small><span>{natural(row.topicTitle)}</span></div>
      <p><strong>{ui(stageText[item.stage]??"事项状态已改变")}</strong></p>
      {item.objective&&<p>{item.objective}</p>}{item.progress&&<p>{item.progress}</p>}
      {!multi&&item.decision&&<section className="mori-pending-content"><h4>{item.decision.prompt}</h4>{item.decision.detail&&<pre>{item.decision.detail}</pre>}</section>}
      {item.ownerReview&&<section className="mori-pending-content"><h4>{ui("需要你验收的内容")}</h4><p>{item.ownerReview.prompt}</p></section>}
      {item.ownerReviewHold&&!item.ownerReview&&<section className="mori-pending-content"><h4>{ui("人工验收要求仍有效")}</h4><p>{item.ownerReviewHold.prompt}</p><p>{ui("待新的实际结果后再请你验收。")}</p></section>}
      {item.stage==="review"&&<p className="mori-pending-notice">{ui("助理将核对执行结果，无需你处理。")}</p>}
      {item.stage==="review_pending"&&item.reviewRecovery&&<p className="mori-pending-notice">{ui(
        item.reviewRecovery.state==="no_conclusion"?"已核对一次，但未形成验收结论。可重新核对，不会重做工作。":
        item.reviewRecovery.token?"上次验收回合异常结束。可重新核对已有结果，不会重做工作。":"上次验收结果待核对；原回合状态尚未确认，不会自动重试。"
      )}</p>}
      {item.nextFollowUpAt&&<p>{ui("下次跟进")} · {new Date(item.nextFollowUpAt).toLocaleString(i18n.language)}</p>}
      {item.result&&<section className="mori-pending-content"><h4>{ui("实际结果")}</h4><pre>{item.result}</pre></section>}
      {item.files?.length? <details><summary>{ui("关联文件")} ({item.files.length})</summary>{item.files.map((f,i)=><p key={i}>{f}</p>)}</details>:null}
      {item.timeline.length>0&&<details><summary>{ui("进展记录")} ({item.timeline.length})</summary>{item.timeline.map((x,i)=><p key={i}>{x.summary}</p>)}</details>}
      <ActivityExecutionBranches item={item} choices={available(item)} labels={topicActionLabels} busy={busy} editing={!!selection} onChoose={choose}/>
      {!selection&&<div className="mori-pending-actions">{available(item).filter(c=>!multi||!c.branchToken).map(choice=><SettingsButton key={activityChoiceKey(choice)} type="button" disabled={busy}
        variant={["approve","answer","review"].includes(choice.action)?"primary":"secondary"}
        onClick={()=>choose(choice)}>{ui(activityChoiceLabel(choice,topicActionLabels,multi))}</SettingsButton>)}</div>}
      {selection&&<div className="mori-pending-confirm">
        <p>{ui(activityChoiceLabel(selection,topicActionLabels,multi))}{multi&&selection.branchToken?" · "+item.branches?.find(b=>b.token===selection.branchToken)?.title:""}</p>
        {needsText&&<SettingsTextarea rows={3} value={text} disabled={!current||busy} onChange={e=>setText(e.target.value)}/>}
        {selection.action==="move"&&<><SettingsSelect value={destination} disabled={!current||busy} onChange={e=>setDestination(e.target.value)}>
          <option value="">{ui("选择同一对话中的话题")}</option>{destinations.map(t=><option key={t.id} value={t.id}>{natural(t.title,ui("话题"))}</option>)}
        </SettingsSelect><small>{ui("只更正事项归属。原执行、历史和回复地址保持不变。")}</small></>}
        {selection.action==="stop"&&<small>{ui(selection.stopAllToken?"向当前每个可控制的工作发送停止请求，等待实际终止回执。不取消后续跟进。":"只停止这次工作，不取消后续跟进。已发生的操作不能由停止撤销。")}</small>}
        {selection.action==="waive_review"&&<small>{ui("仅撤销本版本的人工验收要求，之后由助理自行核对真实执行结果；此操作不表示已经验收通过。")}</small>}
        {selection.action==="cancel_future"&&<small>{ui("不再触发此事项的后续跟进。正在进行的工作不会因此停止。")}</small>}
        {selection.action==="recover"&&<small>{ui("请核对已经执行的操作；如果仍不确定，先不要恢复。")}</small>}
        {!current&&<p role="alert">{ui("事项已更新，请重新选择操作。")}</p>}
        <SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>{setSelection(undefined);setText("");}}>{ui("返回")}</SettingsButton>
        <SettingsButton type="button" variant="primary" disabled={!current||busy||(!!needsText&&selection.action!=="recover"&&!text.trim())||(selection.action==="move"&&!destinations.some(t=>t.id===destination))}
          onClick={()=>void submit()}>{ui("确认")}</SettingsButton>
      </div>}
    </>:!error&&!notice?<p role="status">{ui("正在读取原事项…")}</p>:null}
    {error&&<p role="alert" className="mori-pending-warning"><UserFacingErrorText error={error} /></p>}
    {notice&&<p role="status" className="mori-pending-notice">{notice}</p>}
  </>;
}

/** The same scoped activity detail is available from any legitimate item
 * row, without navigating or activating its native conversation. */
export function MoriActivityItemDialog(props:TopicPending&{assistantId:string;onClose:()=>void}){
  return <ActivityItemScope key={props.assistantId+":"+props.topicId+":"+props.itemId+":"+props.threadId} {...props}/>;
}
function ActivityItemScope({assistantId,onClose,...row}:TopicPending&{assistantId:string;onClose:()=>void}){
  const [busy,setBusy]=useState(false);
  return <PendingDialog title={natural(row.title,ui("事项详情"))} busy={busy} onClose={onClose}>
    <TopicPendingContent assistantId={assistantId} row={row} busy={busy} onBusyChange={setBusy}/>
  </PendingDialog>;
}

export interface MoriActivityPendingProps {
  assistantId:string;
  pendingInput?:MoriAssistantPendingInput|undefined;
  currentThreadId?:string|undefined;
  view?:TopicSidebarView|undefined;
  onOpenPrimaryPending:()=>void;
}
/** Re-key by selected assistant so stale asynchronous results and modal actions
 * cannot migrate to a different assistant. This component never selects a thread. */
export function MoriActivityPending(props:MoriActivityPendingProps){
  return <ActivityPendingScope key={props.assistantId} {...props}/>;
}
function ActivityPendingScope({assistantId,pendingInput,view,onOpenPrimaryPending}:MoriActivityPendingProps){
  const [{snapshot,loading,error},setReadState]=useState(initialPendingActivityRead);
  const reader=useRef<PendingActivityReader>(undefined);
  const [selected,setSelected]=useState<Exclude<PendingRow,{kind:"primary"}>>();
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [invalidated,setInvalidated]=useState(false);
  const live=useRef(true),inflight=useRef(false);
  const reload=useCallback(()=>reader.current?.refresh()??Promise.resolve(),[]);
  useEffect(()=>{
    live.current=true;
    const api=window.eco;
    if(!api){setReadState({loading:false,error:true});return;}
    const instance=new PendingActivityReader(assistantId,()=>api.moriAssistantPendingActivityApprovals(assistantId),setReadState);
    reader.current=instance;
    const queue=()=>instance.schedule();
    // Subscribe before initial read: revocation/completion can beat its IPC reply.
    const offPush=api.onMoriPendingActivityChanged?.(event=>instance.push(event));
    const off=api.onMoriOperatorChanged?.(id=>{if(!id||id===assistantId)queue();});
    const offA=api.onMoriAssistantsChanged?.(e=>{if(e.assistantId===assistantId&&e.reason!=="operator")queue();});
    window.addEventListener("focus",queue);
    void instance.refresh();
    return()=>{live.current=false;instance.dispose();reader.current=undefined;offPush?.();off?.();offA?.();window.removeEventListener("focus",queue);};
  },[assistantId]);
  const initialSnapshot=useRef<PendingActivityApprovalSnapshot|undefined>(undefined);
  // Once mounted, only the reader's freshly scoped projection can surface
  // non-primary pending topics. A failed/revoked read cannot fall back to a
  // previous Sidebar view containing former authority.
  const rows=buildActivityPendingRows(snapshot,pendingInput,snapshot?.pendingTopics??(snapshot?view:undefined));
  const choose=(row:PendingRow)=>{
    if(row.kind==="primary"){onOpenPrimaryPending();return;}
    initialSnapshot.current=row.kind==="approval"?snapshot:undefined;setInvalidated(false);setNotice("");setSelected(row);
  };
  const close=()=>{if(!busy){setSelected(undefined);setInvalidated(false);setNotice("");initialSnapshot.current=undefined;}};
  const action=async(command:ScopeAction)=>{
    if(invalidated||!selected||selected.kind!=="approval"||!snapshot||inflight.current||
      !snapshot.approvals.some(a=>a.kind===selected.entry.kind&&a.ref===selected.entry.ref&&a.token===selected.entry.token&&a.actionable))return;
    inflight.current=true;setBusy(true);setNotice("");
    try{
      if(!window.eco)throw Error("unavailable");
      const result=await window.eco.moriAssistantResolvePendingActivityApproval(assistantId,command);
      if(live.current)setNotice(ui(actualResult[result.state]));
    }catch{if(live.current)setNotice(ui("处理结果未获确认，请查看最新状态，勿重复操作。"));}
    finally{inflight.current=false;if(live.current){setBusy(false);await reload();}}
  };
  const selectedApproval=selected?.kind==="approval"?selected.entry:undefined;
  const stale=Boolean(selectedApproval&&(!initialSnapshot.current||!snapshot?.approvals.some(r=>r.kind===selectedApproval.kind&&r.ref===selectedApproval.ref&&r.token===selectedApproval.token)));
  const selectedTopic=selected?.kind==="topic"?selected.topic:undefined;
  const staleTopic=!!selectedTopic&&!rows.some(r=>r.kind==="topic"&&r.key===selected?.key&&r.topic.threadId===selectedTopic.threadId&&r.topic.platform===selectedTopic.platform);
  useEffect(()=>{
    if(stale||staleTopic||error){initialSnapshot.current=undefined;if(selected)setInvalidated(true);}
    // A live authority update can remove the exact Topic before its
    // in-flight action returns; the unmounted child cannot clear busy.
    if(staleTopic)setBusy(false);
  },[stale,staleTopic,error,selected]);
  const hidden=stale||staleTopic||error||invalidated;
  return <>
    <PendingActivityList rows={rows} loading={loading} error={error} onSelect={choose} onReload={()=>void reload()}/>
    {selected&&<PendingDialog title={hidden?ui("待处理"):selected.title} busy={busy} onClose={close}>
      {selected.kind==="approval"&&!hidden&&initialSnapshot.current&&<ApprovalContent key={selected.key+selected.entry.token}
        entry={selected.entry} snapshot={initialSnapshot.current} stale={stale||error} busy={busy} notice={notice} onSubmit={action}/>}
      {selected.kind==="topic"&&!hidden&&<TopicPendingContent assistantId={assistantId} row={selected.topic} busy={busy} onBusyChange={setBusy}/>}
      {hidden&&<p role="status" className="mori-pending-warning">{ui(notice||"原记录或权限已改变，请重新查看。")}</p>}
    </PendingDialog>}
  </>;
}
