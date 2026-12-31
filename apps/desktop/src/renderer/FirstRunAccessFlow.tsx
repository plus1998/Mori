import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Code2, KeyRound, Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ChatApiCompat } from "../shared/api-compat";
import { coreIconSrc } from "./SidebarCoreSelector";
import { getProviderPresetById } from "./provider-presets";
import { FirstRunError, FirstRunProviderConnection, type FirstRunConnectedAccount } from "./FirstRunAccountConnection";
import { FirstRunSubscriptionConnection, type FirstRunSubscriptionKind } from "./FirstRunSubscriptionConnection";
import { SettingsButton, SettingsInput } from "./components/SettingsControls";

const brands=[
  {id:"codex",label:"Codex",icon:coreIconSrc("codex")},
  {id:"claude",label:"Claude",icon:coreIconSrc("claude")},
  {id:"antigravity",label:"Gemini",icon:coreIconSrc("acp","antigravity")},
  {id:"grok",label:"Grok",icon:coreIconSrc("acp")},
] as const;
type Brand=typeof brands[number]["id"];
type Page="access"|"subscription"|"api"|"official"|"provider"|"grok-key";
type Mode="subscription"|"api";
const officialPresets=["openai","anthropic","gemini","deepseek","bailian","minimax"] as const;

function AccessCard({title,description,icon,extra,onClick}:{title:string;description:string;icon:ReactNode;extra?:ReactNode;onClick:()=>void}){
  return <button type="button" className="first-run-access-card" onClick={onClick}>{icon}<div><strong>{title}</strong><small>{description}</small>{extra}</div><ArrowRight size={19} aria-hidden/></button>;
}
function BrandStack(){return <span className="first-run-brand-stack" aria-hidden>{brands.map(b=><img key={b.id} src={b.icon} alt=""/>)}</span>;}

function GrokKeyConnection({onBack,onConnected}:{onBack:()=>void;onConnected:(r:FirstRunConnectedAccount)=>void}){
  const {t}=useTranslation();const [name,setName]=useState("Grok API"),[key,setKey]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
  const lock=useRef(false),savedId=useRef<string|undefined>(undefined);
  const save=async()=>{
    if(lock.current||!name.trim()||!key.trim()&&!savedId.current)return;
    lock.current=true;setBusy(true);setError(undefined);
    try{
      const saved=await window.eco!.saveGrokApiKey({...(savedId.current?{id:savedId.current}:{}),name:name.trim(),proxyMode:"system",enabled:true,...(key.trim()?{apiKey:key.trim()}:{})});
      savedId.current=saved.id;
      const actual=(await window.eco!.listGrokApiKeys()).find(a=>a.id===saved.id);
      if(!actual?.enabled||!actual.apiKeyPreview||actual.oauthExpiresAt!==undefined)throw Error(t("firstRun.saveError"));
      setKey("");onConnected({kind:"grok",id:actual.id,name:actual.name,version:actual.updatedAt});
    }catch(cause){setError(cause);}finally{lock.current=false;setBusy(false);}
  };
  return <section className="first-run-connection-panel">
    <button type="button" className="first-run-subpage-back" disabled={busy} onClick={onBack}><ArrowLeft size={19}/>{t("firstRun.back")}</button>
    <h2>{t("firstRun.addAccount")}</h2><p className="first-run-connection-intro">Grok API</p>
    <div className="first-run-connection-form">
      <label className="first-run-connection-field"><span>{t("firstRun.accountName")}</span><SettingsInput value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></label>
      <label className="first-run-connection-field"><span>API Key</span><SettingsInput value={key} type="password" autoComplete="off" onChange={e=>setKey(e.target.value)} disabled={busy}/></label>
      <SettingsButton variant="primary" type="button" disabled={busy||!name.trim()||!key.trim()&&!savedId.current} onClick={()=>void save()}>{t("common.save")}</SettingsButton>
      <p className="first-run-hint">{t("firstRun.apiSavedNotVerified")}</p>
    </div><FirstRunError error={error} secrets={[key]}/>
  </section>;
}

/** Shared quick connection surface. It is independent of an onboarding marker,
 * never mounts global provider/account management, and can be embedded in a
 * day-to-day add-account dialog without changing the active composer route. */
export function FirstRunAccessFlow({initialMode,defaultProtocol,onBack,onConnected,onShowExisting,existingAvailable=false,onModeChange,homeBack=false}:{
  initialMode?:Mode;defaultProtocol:ChatApiCompat;onBack:()=>void;onConnected:(result:FirstRunConnectedAccount)=>void;
  onShowExisting?:()=>void;existingAvailable?:boolean;onModeChange?:(inside:boolean)=>void;homeBack?:boolean;
}){
  const {t}=useTranslation();
  const [page,setPage]=useState<Page>(initialMode??"access");
  const [brand,setBrand]=useState<Brand>();
  const [presetId,setPresetId]=useState<string>();
  const root=useRef<HTMLDivElement>(null);
  const inside=page!=="access";
  useEffect(()=>{onModeChange?.(inside);return()=>onModeChange?.(false);},[inside,onModeChange]);
  useLayoutEffect(()=>{const body=root.current?.closest(".first-run-body, .quick-model-connection-dialog");if(body)body.scrollTop=0;},[page,brand,presetId]);
  const back=()=>{
    if(page==="access")onBack();
    else if(page==="subscription"&&brand)setBrand(undefined);
    else if(page==="official"||page==="provider"&&!presetId)setPage("api");
    else if(page==="provider"||page==="grok-key"){setPresetId(undefined);setPage("official");}
    else if(initialMode)onBack();
    else setPage("access");
  };
  const chooseApi=(preset?:string)=>{setPresetId(preset);setPage("provider");};
  return <div ref={root} className="first-run-access-flow">
    {page==="provider"?<FirstRunProviderConnection key={presetId??"relay"} defaultProtocol={defaultProtocol} {...(presetId&&getProviderPresetById(presetId)?{preset:getProviderPresetById(presetId)!}:{})} onBack={back} onConnected={onConnected}/>
    :page==="grok-key"?<GrokKeyConnection onBack={back} onConnected={onConnected}/>
    :page==="subscription"&&brand&&brand!=="claude"?<FirstRunSubscriptionConnection key={brand} kind={brand as FirstRunSubscriptionKind} label={brands.find(b=>b.id===brand)!.label} onBack={back} onDefer={()=>{setBrand(undefined);setPage("access");}} onConnected={onConnected}/>
    :<section className="first-run-connection-panel">
      {inside||homeBack?<button type="button" className="first-run-subpage-back" onClick={back}><ArrowLeft size={19}/>{t("firstRun.back")}</button>:null}
      {page==="access"?<>
        <h1 className="first-run-access-title">{t("firstRun.accessQuestion")}</h1>
        <div className="first-run-access-options">
          <AccessCard title={t("firstRun.subscriptionAccess")} description={t("firstRun.subscriptionAccessDesc")} icon={<KeyRound size={24}/>} extra={<BrandStack/>} onClick={()=>setPage("subscription")}/>
          <AccessCard title={t("firstRun.apiAccess")} description={t("firstRun.apiAccessDesc")} icon={<Code2 size={24}/>} onClick={()=>setPage("api")}/>
        </div>
        {existingAvailable&&onShowExisting?<SettingsButton variant="ghost" type="button" onClick={onShowExisting}>{t("firstRun.useExisting")}<ArrowRight size={16}/></SettingsButton>:null}
      </>:page==="subscription"&&brand==="claude"?<>
        <h2>Claude</h2><p className="first-run-connection-intro">{t("firstRun.claudeSubscriptionUnavailable")}</p>
        <SettingsButton variant="primary" type="button" onClick={()=>chooseApi("anthropic")}>{t("firstRun.useAnthropicApi")}</SettingsButton>
      </>:page==="subscription"?<>
        <h2>{t("firstRun.chooseSubscription")}</h2>
        <div className="first-run-access-options">{brands.map(b=><AccessCard key={b.id} title={b.label} description={t(`firstRun.subscription.${b.id}`)} icon={<img className="first-run-brand-icon" src={b.icon} alt=""/>} onClick={()=>setBrand(b.id)}/>)}</div>
      </>:page==="api"?<>
        <h2>{t("firstRun.chooseApiAccess")}</h2>
        <div className="first-run-access-options">
          <AccessCard title={t("firstRun.officialApi")} description={t("firstRun.officialApiDesc")} icon={<KeyRound size={24}/>} onClick={()=>setPage("official")}/>
          <AccessCard title={t("firstRun.relayApi")} description={t("firstRun.relayApiDesc")} icon={<Link2 size={24}/>} onClick={()=>chooseApi()}/>
        </div>
      </>:<>
        <h2>{t("firstRun.chooseOfficialApi")}</h2>
        <div className="first-run-access-options first-run-official-options">
          {officialPresets.map(id=>{const preset=getProviderPresetById(id);return preset?<AccessCard key={id} title={id==="bailian"?t("candidateModels.bailian"):preset.name} description={preset.baseUrl} icon={<img className="first-run-brand-icon" src={preset.iconSrc} alt=""/>} onClick={()=>chooseApi(id)}/>:null;})}
          <AccessCard title="Grok" description="xAI API" icon={<img className="first-run-brand-icon" src={brands[3].icon} alt=""/>} onClick={()=>setPage("grok-key")}/>
          <AccessCard title={t("firstRun.otherApi")} description={t("firstRun.relayApiDesc")} icon={<Code2 size={24}/>} onClick={()=>chooseApi()}/>
        </div>
      </>}
    </section>}
  </div>;
}
