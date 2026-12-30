import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TopicSidebarHistory, TopicSidebarSession } from "../shared/assistant-topic-activity";
import { MarkdownContent } from "./MarkdownContent";
import { SettingsButton } from "./components/SettingsControls";
import { moriOperatorUiText } from "./mori-ui-copy";

/** The Activity drill-down is a native modal, never a conversation selection.
 * Every page is checked against the currently authenticated assistant/scope. */
export function MoriTopicHistoryDialog({assistantId,session,floating=false,onClose}:{
  assistantId:string;session:TopicSidebarSession;floating?:boolean;onClose:()=>void;
}) {
  const {t,i18n}=useTranslation();
  const dialog=useRef<HTMLDialogElement>(null),scroll=useRef<HTMLDivElement>(null);
  const [history,setHistory]=useState<TopicSidebarHistory>();
  const [error,setError]=useState(false),[loading,setLoading]=useState(true),[opening,setOpening]=useState(false);
  const request=useRef(0), mounted=useRef(true);
  useLayoutEffect(()=>{const node=dialog.current;node?.showModal();return()=>{if(node?.open)node.close();};},[]);
  async function read(cursor?:string):Promise<TopicSidebarHistory>{
    if(!window.eco)throw Error("Desktop unavailable");
    if(!floating)return window.eco.moriAssistantReadTopicSidebarHistory(assistantId,session.threadId,session.kind,cursor);
    // Pet history is strictly a desktop thread; reuse its existing trusted
    // read-only tray snapshot and never mutate the main conversation.
    const next=await window.eco.moriTraySnapshot(assistantId,session.threadId,cursor);
    if(next.currentThreadId!==session.threadId)throw Error(moriOperatorUiText("会话已改变"));
    return {session,messages:next.messages.flatMap(m=>m.isDeleted||m.role!=="user"&&!(m.role==="assistant"&&(m.channel==="answer"||m.channel==="commentary"))?[]:
      [{key:m.messageId,role:m.role as "user"|"assistant",body:m.body,...(m.occurredAt?{at:m.occurredAt}:{}),...(m.attachments?.length?{attachmentCount:m.attachments.length}:{})}]),
      ...(next.messageCursor?{olderCursor:next.messageCursor}:{})};
  }
  async function reload(cursor?:string){
    const seq=++request.current;
    setLoading(true);setError(false);
    const height=cursor?scroll.current?.scrollHeight??0:0;
    try{
      const page=await read(cursor);
      if(seq!==request.current||!mounted.current)return;
      setHistory(previous=>{
        if(!cursor||!previous||previous.historyRevision!==page.historyRevision)return page;
        const ids=new Set(previous.messages.map(m=>m.key));
        return {...page,messages:[...page.messages.filter(m=>!ids.has(m.key)),...previous.messages]};
      });
      requestAnimationFrame(()=>{if(scroll.current)scroll.current.scrollTop=cursor?scroll.current.scrollHeight-height:scroll.current.scrollHeight;});
    }catch{
      if(seq===request.current&&mounted.current){setHistory(undefined);setError(true);}
    }finally{if(seq===request.current&&mounted.current)setLoading(false);}
  }
  useEffect(()=>{
    mounted.current=true;void reload();
    const refresh=()=>{++request.current;setHistory(undefined);void reload();};
    const offA=window.eco?.onMoriAssistantsChanged(e=>{if(e.assistantId===assistantId&&e.reason==="registry")refresh();});
    const offO=window.eco?.onMoriOperatorChanged(id=>{if(!id||id===assistantId)refresh();});
    window.addEventListener("focus",refresh);
    return()=>{mounted.current=false;++request.current;offA?.();offO?.();window.removeEventListener("focus",refresh);};
  },[assistantId,session.threadId,session.kind,floating]);
  return createPortal(<dialog className="mori-customization-dialog mori-topic-history-dialog" aria-label={session.title} ref={dialog}
    onCancel={e=>{e.preventDefault();if(!opening)onClose();}}>
    <header className="mori-customization-header"><div><h2>{session.title}</h2>
      <small>{t("moriSidebar.historyReadOnly")}</small></div>
      <div className="mori-customization-header-actions">
        {!floating&&session.kind==="project"&&history?<SettingsButton disabled={opening} onClick={async()=>{
          setOpening(true);try{await window.eco!.moriAssistantOpenTopicSidebarSession(assistantId,session.threadId,"project");onClose();}
          catch{setError(true);setHistory(undefined);}finally{setOpening(false);}
        }}>{moriOperatorUiText("打开项目会话")}</SettingsButton>:null}
        <button className="mori-customization-close" type="button" aria-label={moriOperatorUiText("关闭")} disabled={opening} onClick={onClose}><X size={18}/></button>
      </div>
    </header>
    <div className="mori-topic-history-scroll" ref={scroll}>
      {error?<p role="alert">{t("moriSidebar.topicUnavailable")}</p>:null}
      {loading&&!history?<p role="status">{t("moriSidebar.loading")}</p>:null}
      {history?.olderCursor?<SettingsButton type="button" variant="ghost" disabled={loading} onClick={()=>void reload(history.olderCursor)}>
        {t("moriSidebar.olderHistory")}</SettingsButton>:null}
      {history?.messages.map(m=><article className={"mori-topic-history-message is-"+m.role} key={m.key}>
        <header><strong>{m.source||t(m.role==="user"?"moriSidebar.historyUser":"moriSidebar.historyAssistant")}</strong>
          {m.at?<time>{new Date(m.at).toLocaleString(i18n.language)}</time>:null}</header>
        <MarkdownContent text={m.body} userPrompt={m.role==="user"}/>
        {m.attachmentCount?<small>{t("moriSidebar.historyAttachments",{count:m.attachmentCount})}</small>:null}
      </article>)}
      {history&&!history.messages.length&&!history.olderCursor?<p role="status">{t("moriSidebar.noHistoryMessages")}</p>:null}
    </div>
  </dialog>,document.body);
}
