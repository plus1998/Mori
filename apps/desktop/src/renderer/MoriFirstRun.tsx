import { useEffect, useId, useLayoutEffect,useRef,useState, type ReactNode } from "react";
import { Check, FolderOpen, MessageCircle, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FirstRunOutcome } from "../shared/first-run";
import type { ModelSettingsSnapshot, WorkspaceInfo } from "../shared/ipc";
import { FirstRunError } from "./FirstRunAccountConnection";
import { SettingsButton } from "./components/SettingsControls";
import { FIRST_RUN_HARNESSES, FIRST_RUN_HARNESS_NAMES, firstRunHarnessIcon, FirstRunModelChoice, type FirstRunRoute } from "./FirstRunModelChoice";
import "./first-run.css";

export function FirstRunActions({step,total,back,next,extra,busy=false}:{step:number;total:number;back:ReactNode;next:ReactNode;extra?:ReactNode;busy?:boolean}) {
  const {t}=useTranslation();
  return <footer className="first-run-footer" aria-busy={busy}>
    <div className="first-run-footer-left">{back}</div>
    <div className="first-run-dots" aria-label={t("firstRun.steps",{step:step+1,total})}>{Array.from({length:total},(_,i)=><span key={i} data-step={i===step?"active":i<step?"done":"next"}/>)}</div>
    <div className="first-run-footer-right">{extra}{next}</div>
  </footer>;
}
export function FirstRunHeading({step,total,title,description}:{step:number;total:number;title:string;description:string}) {
  const {t}=useTranslation();return <header className="first-run-heading"><small>{t("firstRun.steps",{step,total})}</small><h1>{title}</h1><p>{description}</p></header>;
}
export function FirstRunWelcomeOrbit(){
  return <div className="first-run-orbit" aria-hidden="true">
    <svg className="first-run-orbit-lines" viewBox="0 0 484 310" preserveAspectRatio="none"><path d="M242 160L242 49M242 160Q138 92 64 101M242 160Q346 92 420 101M242 160L116 239M242 160L368 239" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
    {(["codex","pi","antigravity","claude","grok"] as const).map(h=><div className={`first-run-orbit-harness orbit-${h}`} key={h}><span><img src={firstRunHarnessIcon(h)} alt=""/></span><small>{FIRST_RUN_HARNESS_NAMES[h]}</small></div>)}
    <div className="first-run-orbit-mori"><img src="./splash-icon.png" alt="Mori"/></div>
  </div>;
}
export function MoriFirstRun({theme,onThemeChange,onLocaleChange,onConfigure,onFinish,onModelSettingsChange}:{
  theme:"light"|"dark";onThemeChange:(theme:"light"|"dark")=>void;onLocaleChange:(locale:"zh-CN"|"en-US")=>void;onConfigure:(route:FirstRunRoute)=>Promise<void>;
  onFinish:(outcome:FirstRunOutcome,workspace?:WorkspaceInfo,prompt?:string,route?:FirstRunRoute)=>Promise<void>;
  onModelSettingsChange:(settings:ModelSettingsSnapshot)=>void;
}){
  const {t,i18n}=useTranslation();const title=useId();
  const [step,setStep]=useState(0),[route,setRoute]=useState<FirstRunRoute>({harness:"codex"}),[configured,setConfigured]=useState<FirstRunRoute>();
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
  const [project,setProject]=useState<WorkspaceInfo>(),[workspace,setWorkspace]=useState<"general"|"project">("general"),[suggestion,setSuggestion]=useState<number>();
  const [connectionOpen,setConnectionOpen]=useState(false),[modelPage,setModelPage]=useState(false);
  const bodyRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(bodyRef.current)bodyRef.current.scrollTop=0;},[step,connectionOpen]);
  useEffect(()=>{setError(undefined);},[step]);
  const perform=async(action:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError(undefined);try{await action();}catch(e){setError(e);}finally{setBusy(false);}};
  const finish=(outcome:FirstRunOutcome,selected?:WorkspaceInfo,prompt?:string)=>void perform(()=>onFinish(outcome,selected,prompt,configured));
  const chooseProject=()=>void perform(async()=>{const result=await window.eco!.openWorkspace();if(!result.canceled&&result.workspace){setProject(result.workspace);setWorkspace("project");setSuggestion(undefined);}});
  const suggestions=workspace==="project"?[t("firstRun.projectMessage1"),t("firstRun.projectMessage2")]:[t("firstRun.generalMessage1"),t("firstRun.generalMessage2")];
  return <section className="first-run-screen" role="dialog" aria-modal="true" aria-label={t("firstRun.software")} aria-labelledby={title}>
    <div className="first-run-titlebar"><div>
      <button type="button" onClick={()=>onLocaleChange(i18n.language.startsWith("zh")?"en-US":"zh-CN")} title={t("firstRun.language")} aria-label={t("firstRun.language")}>{i18n.language.startsWith("zh")?"EN":"中文"}</button>
      <button type="button" onClick={()=>onThemeChange(theme==="dark"?"light":"dark")} aria-label={t("firstRun.theme")} title={t("firstRun.theme")}>{theme==="dark"?<Sun size={17}/>:<Moon size={17}/>}</button>
    </div></div>
    <div ref={bodyRef} className={`first-run-body ${step===0?"is-welcome":""}`}>
      {step===0?<div className="first-run-welcome"><FirstRunWelcomeOrbit/><h1 id={title}>{t("firstRun.headline")}</h1></div>:null}
      {step===1?<div className="first-run-form" id={title}>{modelPage&&!connectionOpen&&<FirstRunHeading step={1} total={2} title={t("firstRun.engine")} description={t("firstRun.engineIntro")}/>}<FirstRunModelChoice route={route} onRoute={setRoute} onReady={setReady} onModelSettingsChange={onModelSettingsChange} disabled={busy} onConnectionOpenChange={setConnectionOpen} onModelPageChange={setModelPage}/></div>:null}
      {step===2?<div className="first-run-form" id={title}>
        <FirstRunHeading step={2} total={2} title={t("firstRun.workspace")} description={t("firstRun.workspaceIntro")}/>
        <div className="first-run-choice-list workspace-choices">
          <button type="button" className="first-run-choice" aria-pressed={workspace==="project"} disabled={busy} onClick={chooseProject}><FolderOpen size={22} aria-hidden/><div><strong>{t("firstRun.openProject")}</strong><small>{project?.path??t("firstRun.openProjectDesc")}</small></div><span className="first-run-radio">{workspace==="project"&&<Check size={12}/>}</span></button>
          <button type="button" className="first-run-choice" aria-pressed={workspace==="general"} disabled={busy} onClick={()=>{setWorkspace("general");setSuggestion(undefined);}}><MessageCircle size={22} aria-hidden/><div><strong>{t("firstRun.general")}</strong><small>{t("firstRun.generalDesc")}</small></div><span className="first-run-radio">{workspace==="general"&&<Check size={12}/>}</span></button>
        </div>
        <span className="first-run-label">{t("firstRun.firstMessage")}</span><div className="first-run-choice-list">{suggestions.map((message,i)=><button key={i} type="button" className="first-run-choice" aria-pressed={suggestion===i} onClick={()=>setSuggestion(s=>s===i?undefined:i)}><strong>{message}</strong><span className="first-run-radio">{suggestion===i&&<Check size={12}/>}</span></button>)}</div>
        <p className="first-run-hint">{t("firstRun.draftHint")}</p>
      </div>:null}
      <FirstRunError error={error}/>
    </div>
    {!connectionOpen&&<FirstRunActions step={step} total={3} busy={busy} back={step===0?<SettingsButton type="button" variant="ghost" disabled={busy} onClick={()=>finish("skipped")}>{t("firstRun.browse")}</SettingsButton>:<SettingsButton type="button" variant="ghost" disabled={busy||connectionOpen} onClick={()=>setStep(s=>s-1)}>{t("firstRun.back")}</SettingsButton>}
      extra={step===1?<SettingsButton type="button" variant="ghost" disabled={busy||connectionOpen} onClick={()=>setStep(2)}>{t("firstRun.connectLater")}</SettingsButton>:step===2?<SettingsButton type="button" variant="ghost" disabled={busy} onClick={()=>finish(configured?"completed":"skipped")}>{t("firstRun.noProject")}</SettingsButton>:null}
      next={step===0?<SettingsButton type="button" variant="primary" disabled={busy} onClick={()=>setStep(1)}>{t("firstRun.start")}</SettingsButton>:step===1?<SettingsButton type="button" variant="primary" disabled={busy||!ready||connectionOpen} onClick={()=>void perform(async()=>{await onConfigure(route);setConfigured(route);setStep(2);})}>{t("firstRun.next")}</SettingsButton>:<SettingsButton type="button" variant="primary" disabled={busy||workspace==="project"&&!project} onClick={()=>finish(configured?"completed":"skipped",workspace==="project"?project:undefined,suggestion===undefined?undefined:suggestions[suggestion])}>{t("firstRun.enter")}</SettingsButton>}/>}
  </section>;
}
