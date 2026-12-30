import {i18n} from "./i18n";
import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import {createPortal} from "react-dom";
import { AlertCircle,CalendarClock,ChevronRight,Clock3,History,LoaderCircle,RefreshCw,X } from "lucide-react";
import type {MoriFollowUpCommand,MoriFollowUpRow} from "../shared/mori-follow-ups";
import { SettingsButton,SettingsInput,SettingsTextarea } from "./components/SettingsControls";
import { MoriActivityItemDialog } from "./MoriActivityPending";
import {moriOperatorUiText as ui} from "./mori-ui-copy";
import {localScheduleDate} from "./schedule-form";
import "./mori-activity-pending.css";
import "./mori-follow-ups.css";

const groupNames={active:"正在跟进",waiting:"等待后续",history:"历史跟进"};
const groups=["active","waiting","history"] as const;
const key=(r:MoriFollowUpRow)=>r.kind+":"+r.id;
const source=(r:MoriFollowUpRow)=>(r.kind==="legacy"?ui("历史跟进"):r.sourceTitle)+(r.platform==="feishu"?" · "+ui("飞书"):r.platform==="wechat"?" · "+ui("微信"):"");
const state=(value:string)=>value.split(" · ").map(part=>ui(part)).join(" · ");
function time(value?:string){
  return value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(i18n.language,{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";
}
export function FollowUpList({rows,onOpen}:{rows:MoriFollowUpRow[];onOpen:(row:MoriFollowUpRow)=>void}){
  const [history,setHistory]=useState(false);
  return <div className="mori-followups-list">
    {groups.map(group=>{
      const items=rows.filter(r=>r.group===group);
      if(!items.length)return null;
      const Icon=group==="active"?CalendarClock:group==="waiting"?Clock3:History;
      const body=items.map(r=><button type="button" className="mori-followup-row" key={key(r)} onClick={()=>onOpen(r)}>
        <div><strong>{r.title}</strong><small>{source(r)}</small></div><span className="mori-followup-state"><span>{state(r.status)}</span>
        {(r.nextAt||r.lastAt)&&<small>{time(r.nextAt??r.lastAt)}</small>}</span><ChevronRight aria-hidden size={13}/>
      </button>);
      return <section key={group}>
        {group==="history"?<button className="mori-followup-group-title" type="button" aria-expanded={history} onClick={()=>setHistory(!history)}><Icon aria-hidden size={14}/>{ui(groupNames[group])} <span>{items.length}</span><ChevronRight aria-hidden size={13} className={history?"expanded":""}/></button>:
          <h3 className="mori-followup-group-title"><Icon aria-hidden size={14}/>{ui(groupNames[group])} <span>{items.length}</span></h3>}
        {group!=="history"||history?body:null}
      </section>;
    })}
    {!rows.length&&<p className="mori-followup-empty">{ui("暂无跟进安排。对助理说需要继续跟进的事，这里会显示真实安排。")}</p>}
  </div>;
}
function FollowUpDialog({assistantId,initial,current,onClose,onChanged,onOpenItem}:{
  assistantId:string;initial:MoriFollowUpRow;current:MoriFollowUpRow|undefined;onClose:()=>void;onChanged:()=>Promise<void>;onOpenItem:(row:MoriFollowUpRow)=>void;
}){
  const node=useRef<HTMLDialogElement>(null),live=useRef(true),inflight=useRef(false);
  const [busy,setBusy]=useState(false),[mode,setMode]=useState<MoriFollowUpCommand["action"]>();
  const [base,setBase]=useState<MoriFollowUpRow>(initial),[notice,setNotice]=useState("");
  const [next,setNext]=useState(""),[title,setTitle]=useState(initial.title),[objective,setObjective]=useState(initial.objective??"");
  const attempt=useRef<{key:string;id:string}|undefined>(undefined);
  useLayoutEffect(()=>{live.current=true;node.current?.showModal();const el=node.current;return()=>{live.current=false;if(el?.open)el.close();};},[]);
  const row=current??initial,stale=!current||current.revision!==base.revision||current.specRevision!==base.specRevision;
  const begin=(action:MoriFollowUpCommand["action"])=>{
    if(!current)return;
    setBase(current);setMode(action);setNotice("");setNext(current.nextAt?localScheduleDate(current.nextAt):"");
    setTitle(current.title);setObjective(current.objective??"");
  };
  const submit=async()=>{
    if(!mode||!current||stale||inflight.current||!window.eco)return;
    const date=mode==="reschedule"?new Date(next):undefined;
    if(date&&(!Number.isFinite(date.getTime())||date.getTime()<=Date.now())){setNotice(ui("请选择未来时间。"));return;}
    const command:Omit<MoriFollowUpCommand,"commandId">={kind:base.kind,id:base.id,revision:base.revision,...(base.specRevision!==undefined?{specRevision:base.specRevision}:{}),
      action:mode,...(date?{nextAt:date.toISOString()}:{}),...(mode==="edit_legacy"?{title:title.trim(),objective:objective.trim()}:{})};
    const k=JSON.stringify(command);
    if(!attempt.current||attempt.current.key!==k)attempt.current={key:k,id:crypto.randomUUID()};
    inflight.current=true;setBusy(true);setNotice("");
    try{
      await window.eco.moriAssistantActOnFollowUp(assistantId,{...command,commandId:attempt.current.id});
      attempt.current=undefined;
      if(live.current){setNotice(ui(mode==="cancel"?"已取消后续安排。正在进行的工作不因此停止。":"已更新原跟进安排。"));setMode(undefined);}
    }catch{if(live.current)setNotice(ui("未能确认处理结果，请核对当前状态。"));}
    finally{inflight.current=false;if(live.current){setBusy(false);await onChanged();}}
  };
  return createPortal(<dialog ref={node} className="mori-pending-dialog" aria-label={row.title} onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <header className="mori-pending-dialog-head"><h2>{row.title}</h2><button type="button" disabled={busy} onClick={onClose} aria-label={ui("关闭")}><X aria-hidden size={18}/></button></header>
    <div className="mori-pending-dialog-body">
      <div className="mori-pending-context"><small>{ui("原来源")}</small><span>{source(row)}</span></div>
      <p><strong>{state(row.status)}</strong></p>
      {row.nextAt&&<p>{ui("下次跟进")} · {new Date(row.nextAt).toLocaleString(i18n.language)}</p>}
      {row.lastAt&&<p>{ui("上次跟进")} · {new Date(row.lastAt).toLocaleString(i18n.language)}</p>}
      {row.objective&&<section className="mori-pending-content"><h4>{ui("跟进内容")}</h4><pre>{row.objective}</pre></section>}
      {row.summary&&<section className="mori-pending-content"><h4>{ui("实际进展")}</h4><p>{row.summary}</p></section>}
      {row.platform!=="desktop"&&<p className="mori-pending-warning">{ui(row.platform==="feishu"?"请在原飞书会话处理后续安排。":"请在原微信会话处理后续安排。")}</p>}
      {!current&&!notice&&<p role="alert">{ui("原记录或授权已改变，请重新打开。")}</p>}
      {!mode&&current&&<div className="mori-pending-actions">
        {current.canReschedule&&<SettingsButton type="button" onClick={()=>begin("reschedule")}>{ui("调整跟进时间")}</SettingsButton>}
        {current.canCancel&&<SettingsButton type="button" variant="secondary" onClick={()=>begin("cancel")}>{ui("取消后续跟进")}</SettingsButton>}
        {current.canEditLegacy&&<SettingsButton type="button" variant="secondary" onClick={()=>begin("edit_legacy")}>{ui("编辑跟进记录")}</SettingsButton>}
        {current.kind==="topic"&&current.topicId&&current.threadId&&<SettingsButton type="button" variant="secondary" onClick={()=>onOpenItem(current)}>{ui("查看事项详情")}</SettingsButton>}
      </div>}
      {mode&&<div className="mori-pending-confirm">
        {mode==="cancel"?<p>{ui("只取消这项未来的跟进安排。已经开始或发生的操作不会因此撤销。")}</p>:
         mode==="reschedule"?<label>{ui("新的跟进时间")}<SettingsInput type="datetime-local" value={next} onChange={e=>setNext(e.target.value)} disabled={busy||stale}/></label>:
          <><label>{ui("标题")}<SettingsInput value={title} onChange={e=>setTitle(e.target.value)} disabled={busy||stale}/></label>
            <label>{ui("跟进内容")}<SettingsTextarea rows={4} value={objective} onChange={e=>setObjective(e.target.value)} disabled={busy||stale}/></label></>}
        {stale&&<p role="alert">{ui("原记录已更新，请重新选择操作。")}</p>}
        <div className="mori-pending-actions"><SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>setMode(undefined)}>{ui("返回")}</SettingsButton>
          <SettingsButton type="button" variant="primary" disabled={busy||stale||(mode==="edit_legacy"&&!title.trim())||(mode==="reschedule"&&!next)} onClick={()=>void submit()}>{busy&&<LoaderCircle aria-hidden size={14} className="spinning"/>}{ui("确认")}</SettingsButton></div>
      </div>}
      {notice&&<p role="status" className="mori-pending-notice">{notice}</p>}
    </div>
  </dialog>,document.body);
}
export function MoriFollowUps({assistantId}:{assistantId:string}){
  return <FollowUpScope key={assistantId} assistantId={assistantId}/>;
}
function FollowUpScope({assistantId}:{assistantId:string}){
  const [rows,setRows]=useState<MoriFollowUpRow[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(false);
  const [selected,setSelected]=useState<MoriFollowUpRow>(),[item,setItem]=useState<MoriFollowUpRow>();
  const live=useRef(true),serial=useRef(0);
  const reload=useCallback(async()=>{
    const seq=++serial.current;setLoading(true);
    try{
      const next=await window.eco?.moriAssistantFollowUps(assistantId);
      if(!next)throw Error("unavailable");
      if(live.current&&seq===serial.current){setRows(next);setError(false);}
    }catch{if(live.current&&seq===serial.current){setRows([]);setError(true);}}
    finally{if(live.current&&seq===serial.current)setLoading(false);}
  },[assistantId]);
  useEffect(()=>{
    live.current=true;void reload();let timer:number|undefined;
    const queue=()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>void reload(),120);};
    const a=window.eco?.onMoriOperatorChanged?.(id=>{if(!id||id===assistantId)queue();});
    const b=window.eco?.onMoriAssistantsChanged?.(e=>{if(e.assistantId===assistantId)queue();});
    const c=window.eco?.onSchedulesChanged?.(queue);
    window.addEventListener("focus",queue);
    return()=>{live.current=false;++serial.current;window.clearTimeout(timer);a?.();b?.();c?.();window.removeEventListener("focus",queue);};
  },[assistantId,reload]);
  return <div className="mori-followups">
    <header><span>{ui("跟进安排")}</span><button type="button" onClick={()=>void reload()} aria-label={ui("刷新跟进")} disabled={loading}><RefreshCw aria-hidden size={13} className={loading?"spinning":""}/></button></header>
    {error?<p role="alert" className="mori-followup-empty"><AlertCircle aria-hidden size={14}/>{ui("无法读取当前助理的跟进，请刷新。")}</p>:
      loading&&!rows.length?<p role="status" className="mori-followup-empty">{ui("正在读取跟进…")}</p>:<FollowUpList rows={rows} onOpen={setSelected}/>}
    {selected&&<FollowUpDialog key={key(selected)} assistantId={assistantId} initial={selected} current={rows.find(r=>key(r)===key(selected))}
      onClose={()=>setSelected(undefined)} onChanged={reload} onOpenItem={r=>{setSelected(undefined);setItem(r);}}/>}
    {item&&item.topicId&&<MoriActivityItemDialog assistantId={assistantId} topicId={item.topicId} itemId={item.id} topicTitle={item.sourceTitle}
      title={item.title} stage={item.stage} {...(item.threadId?{threadId:item.threadId}:{})} platform={item.platform} onClose={()=>setItem(undefined)}/>}
  </div>;
}
