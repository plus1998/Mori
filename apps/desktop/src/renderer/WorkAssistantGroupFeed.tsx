import {i18n} from "./i18n";
import { ArrowDownLeft, ArrowUpRight, MessagesSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkGroupFeed, WorkGroupMessage } from "../shared/work-group-feed";
import { moriOperatorUiText } from "./mori-ui-copy";
import { WorkGroupMarkdown } from "./WorkGroupMarkdown";
import "./work-assistant-group-feed.css";

const initialLimit=24;
export function useWorkAssistantGroupFeed(assistantId:string|undefined,surface:"desktop"|"tray"="desktop") {
  const [view,setView]=useState<WorkGroupFeed>();
  const scope=useRef({assistantId,epoch:0});
  if(scope.current.assistantId!==assistantId)scope.current={assistantId,epoch:scope.current.epoch+1};
  const epoch=scope.current.epoch;
  const [initial,setInitial]=useState<{assistantId:string;epoch:number;ready:boolean;error:string}>();
  const retryRef=useRef<(()=>void)|undefined>(undefined);
  const [retry,setRetry]=useState(0);
  const reload=useCallback(()=>{if(retryRef.current)retryRef.current();else setRetry(n=>n+1);},[]);
  const [limit,setLimit]=useState({assistantId,count:initialLimit});
  const count=limit.assistantId===assistantId?limit.count:initialLimit;
  useEffect(()=>{
    const api=window.eco;
    const read=surface==="tray"?api?.moriTrayWorkGroupFeed:api?.moriWorkGroupFeed;
    if(!assistantId){setView(undefined);return;}
    if(!api||!read){setView(undefined);setInitial({assistantId,epoch,ready:false,error:moriOperatorUiText("无法加载已授权群消息，请重试。")});return;}
    const finish=(error="")=>setInitial(previous=>({assistantId,epoch,ready:!error||Boolean(previous?.assistantId===assistantId&&previous.epoch===epoch&&previous.ready),error}));
    setInitial(previous=>previous?.assistantId===assistantId&&previous.epoch===epoch?previous:{assistantId,epoch,ready:false,error:""});
    let disposed=false;
    let timer:number|undefined;
    let revision=0;
    const refresh=async()=>{
      const seq=++revision;
      if(surface==="tray"&&document.visibilityState!=="visible"){setView(undefined);return;}
      try{
        const next=await read(assistantId,count);
        if(!disposed&&seq===revision){
          if(next.assistantId!==assistantId)throw Error(moriOperatorUiText("当前助理群消息尚未确认。"));
          setView(next);finish();
        }
      }catch{
        // Never keep a previously authorized group's stale content on failure.
        if(!disposed&&seq===revision){setView(undefined);finish(moriOperatorUiText("无法加载已授权群消息，请重试。"));}
      }
    };
    retryRef.current=()=>{setInitial(previous=>previous?.assistantId===assistantId&&previous.epoch===epoch?{...previous,error:""}:{assistantId,epoch,ready:false,error:""});void refresh();};
    const refreshSoon=()=>{
      ++revision; // an older in-flight result must not overwrite the refreshed grant
      if(timer!==undefined)window.clearTimeout(timer);
      timer=window.setTimeout(()=>{timer=undefined;void refresh();},100);
    };
    const offOperator=api.onMoriOperatorChanged?.(id=>{
      if(id&&id!==assistantId)return;
      // Revalidate immediately; the host does not use cached permission grants.
      // The tray is frequently hidden/reopened. Discard its cached group
      // cards before revalidating an operator event rather than briefly
      // displaying a grant that may just have been revoked.
      if(surface==="tray")setView(undefined);
      void refresh();
    });
    const offAssistant=api.onMoriAssistantsChanged?.(event=>{
      if(event.assistantId&&event.assistantId!==assistantId&&event.reason!=="registry")return;
      if(event.reason==="registry"){setView(undefined);refreshSoon();}
    });
    const visibility=()=>{if(surface!=="tray")return;
      if(document.visibilityState==="visible")void refresh();
      else {++revision;setView(undefined);}
    };
    document.addEventListener("visibilitychange",visibility);
    void refresh();
    return()=>{disposed=true;retryRef.current=undefined;offOperator?.();offAssistant?.();document.removeEventListener("visibilitychange",visibility);if(timer!==undefined)window.clearTimeout(timer);};
  },[assistantId,count,surface,epoch,retry]);
  const current=view?.assistantId===assistantId&&initial?.epoch===epoch?view:undefined;
  return {view:current,ready:!assistantId||Boolean(initial?.assistantId===assistantId&&initial.epoch===epoch&&initial.ready),
    error:initial&&initial.assistantId===assistantId&&initial.epoch===epoch?initial.error:"",reload,
    canShowMore:Boolean(current?.more&&count<100),
    showMore:()=>setLimit({assistantId,count:Math.min(100,count+initialLimit)})};
}

const STATUS:Record<WorkGroupMessage["status"],string>={
  received:"已收到",working:"处理中",quiet:"群消息 · 未触发回复",processed:"已处理 · 暂无发送回执",
  unknown:"处理状态待核对",withdrawn:"已撤回",cancelled:"已取消",replied:"已回复",awaiting_owner:"待确认",failed:"处理失败",
};
function timeLabel(at:string) {
  const date=new Date(at);
  if(!Number.isFinite(date.getTime()))return moriOperatorUiText("时间未知");
  return date.toLocaleString(i18n.language,{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
}
function Stamp({at}:{at:string}){return <time dateTime={at} title={at}>{timeLabel(at)}</time>;}

export function WorkAssistantGroupFeed({view,canShowMore=false,showMore}:{
  view:WorkGroupFeed;canShowMore?:boolean;showMore?:()=>void;
}) {
  if(!view.messages.length)return null;
  return <section className="work-group-feed" aria-label={moriOperatorUiText("飞书群消息")}>
    <header className="work-group-feed-heading">
      <MessagesSquare size={16} aria-hidden />
      <h2>{moriOperatorUiText("飞书群消息")}</h2>
      <small>{moriOperatorUiText("来自已授权群聊 · 实际收发记录")}</small>
      {canShowMore&&<button type="button" onClick={showMore}>{moriOperatorUiText("查看更多消息")}</button>}
    </header>
    <div className="work-group-feed-cards">
      {view.messages.map(message=><article key={message.key} className="work-group-feed-card" aria-label={message.group}>
        <header className="work-group-feed-card-head">
          {/* This projection is constructed only from the verified Feishu channel.
              Use the same bundled brand asset as the authorized session list. */}
          <span className="work-group-feed-group"><img className="work-group-feed-platform-icon" src="./platform-icons/feishu.png" alt={moriOperatorUiText("飞书")} width={14} height={14}/>{message.group}</span>
          <span className={"work-group-feed-state is-"+message.status}>{moriOperatorUiText(STATUS[message.status])}</span>
        </header>
        <div className="work-group-feed-post is-inbound">
          <div className="work-group-feed-byline"><ArrowDownLeft size={14} aria-hidden /><strong>{message.sender}</strong>
            <small>{moriOperatorUiText("发来消息")}</small><Stamp at={message.at}/></div>
          <div className={"work-group-feed-body"+(message.recalled?" is-recalled":"")}>{message.recalled?moriOperatorUiText("消息已撤回"):<WorkGroupMarkdown text={message.text}/>}</div>
        </div>
        {message.replies.map(reply=><div className="work-group-feed-post is-outbound" key={reply.key}>
          <div className="work-group-feed-byline"><ArrowUpRight size={14} aria-hidden /><strong>{reply.sender}</strong>
            <small>{moriOperatorUiText("回复此群消息")}</small><Stamp at={reply.at}/></div>
          <div className={"work-group-feed-body"+(reply.recalled?" is-recalled":"")}>{reply.recalled?moriOperatorUiText("回复已撤回"):<WorkGroupMarkdown text={reply.text}/>}</div>
          {reply.previewOnly&&<small className="work-group-feed-preview">{moriOperatorUiText(reply.previewLength===12000?"显示本地发送记录的前 12000 字符":"显示本地发送记录的前 1200 字符")}</small>}
        </div>)}
      </article>)}
    </div>
  </section>;
}
