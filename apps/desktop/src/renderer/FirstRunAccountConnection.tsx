import { useEffect, useRef, useState } from "react";
import { ArrowLeft, KeyRound, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CandidateModelView, ProviderConfigView, UpstreamModelOption } from "../shared/ipc";
import type { ChatApiCompat } from "../shared/api-compat";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { endpointAddress, safeOrigin } from "./candidate-model-controls";
import { splitFirstRunProviderAddress } from "./first-run-provider-address";
import { getUserFacingError } from "./user-facing-error";
import type { ProviderPresetDefinition } from "./provider-presets";

export type FirstRunConnectedAccount={id:string;name:string;kind:"provider"|"codex"|"grok"|"antigravity";version?:string;candidate?:CandidateModelView};

export function FirstRunError({error,secrets=[]}:{error:unknown;secrets?:readonly string[]}){
  const {t}=useTranslation();
  if(!error)return null;
  const friendly=getUserFacingError(error,{translate:t,fallback:t("firstRun.saveError"),draftSecrets:secrets});
  return <div className="first-run-error" role="alert"><p>{friendly.message}</p>{friendly.detail?<details><summary>{t("firstRun.diagnostics")}</summary><pre>{friendly.detail}</pre></details>:null}</div>;
}

type ProviderIdentity = {name:string;baseUrl:string;requestPath:string;version:string;apiCompat:ChatApiCompat};
type ProviderDraft = {id:string;identity:ProviderIdentity;savedAt?:string;before?:{identity:ProviderIdentity;savedAt:string};candidate?:{id:string;modelId:string}};
const providerDraftKey=(slot:string)=>"mori:quick-connection:provider:"+slot;
const providerDrafts=new Map<string,ProviderDraft>();
function providerIdentity(p:ProviderConfigView):ProviderIdentity {
  return {name:p.name,baseUrl:p.baseUrl,requestPath:p.requestPath,version:p.version,apiCompat:p.apiCompat as ChatApiCompat};
}
function matchingIdentity(p:ProviderConfigView,i:ProviderIdentity){
  return p.name===i.name&&p.baseUrl===i.baseUrl&&p.requestPath===i.requestPath&&p.version===i.version&&p.apiCompat===i.apiCompat&&p.enabled&&(!p.authMethod||p.authMethod==="api_key");
}
function readProviderDraft(slot:string):ProviderDraft|undefined {
  try{
    const raw=localStorage.getItem(providerDraftKey(slot));
    if(!raw)return undefined;
    const draft=JSON.parse(raw) as ProviderDraft;
    return /^provider-quick-[a-f0-9-]{36}$/.test(draft.id)&&draft.identity&&typeof draft.identity.name==="string"&&typeof draft.identity.baseUrl==="string"&&typeof draft.identity.requestPath==="string"&&typeof draft.identity.version==="string"&&["openai_responses","openai_chat_completions","anthropic"].includes(draft.identity.apiCompat)?draft:undefined;
  }catch{return providerDrafts.get(slot);}
}
function rememberProviderDraft(slot:string,draft:ProviderDraft|undefined){
  if(draft)providerDrafts.set(slot,draft);else providerDrafts.delete(slot);
  // No secret, authorization result, or API key is retained by the renderer.
  try{if(draft)localStorage.setItem(providerDraftKey(slot),JSON.stringify(draft));else localStorage.removeItem(providerDraftKey(slot));}catch{/* same process fallback */}
}

/** One supplier and one actual model. Official presets use the existing
 * trusted provider catalog; relay addresses retain the exact normalized root. */
export function FirstRunProviderConnection({preset,defaultProtocol,onBack,onConnected}:{preset?:ProviderPresetDefinition;defaultProtocol:ChatApiCompat;onBack:()=>void;onConnected:(account:FirstRunConnectedAccount)=>void}){
  const {t}=useTranslation();
  const api=window.eco!;
  const slot=preset?.id??"relay";
  const presetRoot=preset?endpointAddress({id:"default",name:preset.name,baseUrl:preset.baseUrl,requestPath:preset.requestPath,version:preset.version,apiCompat:preset.apiCompat}):undefined;
  const [name,setName]=useState(preset?.name??""),[baseUrl,setBaseUrl]=useState(presetRoot??""),[key,setKey]=useState("");
  const [protocol,setProtocol]=useState<ChatApiCompat>((preset?.apiCompat as ChatApiCompat|undefined)??defaultProtocol);
  const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
  const [provider,setProvider]=useState<ProviderConfigView>(),[editingProvider,setEditingProvider]=useState(false),[models,setModels]=useState<UpstreamModelOption[]>(),[selectedModel,setSelectedModel]=useState(""),[manual,setManual]=useState(false);
  const [checking,setChecking]=useState(true),[restoreBlocked,setRestoreBlocked]=useState(false),[restoreAttempt,setRestoreAttempt]=useState(0);
  const draftRef=useRef<ProviderDraft|undefined>(undefined);
  const credentialSecrets=useRef<string[]>([]);
  const live=useRef(true),busyRef=useRef(false),doneRef=useRef(false);
  const finish=(result:FirstRunConnectedAccount)=>{
    if(!live.current||doneRef.current)return;
    doneRef.current=true;rememberProviderDraft(slot,undefined);draftRef.current=undefined;setKey("");onConnected(result);
  };
  useEffect(()=>{
    live.current=true;
    let current=true;
    const restore=async()=>{
      const draft=readProviderDraft(slot);draftRef.current=draft;
      if(!draft)return;
      const actual=(await api.getModelSettings()).providers.find(p=>p.id===draft.id);
      if(!current)return;
      const restoreFields=(identity:ProviderIdentity)=>{
        setName(identity.name);setProtocol(identity.apiCompat);
        setBaseUrl(endpointAddress({id:"default",...identity})??identity.baseUrl);
      };
      if(!actual&&!draft.savedAt&&!draft.before){restoreFields(draft.identity);return;}
      const candidateCommitted=actual&&draft.candidate&&matchingIdentity(actual,draft.identity)&&(await api.listCandidateModels(actual.id)).some(c=>c.id===draft.candidate!.id&&c.providerId===actual.id&&c.modelId===draft.candidate!.modelId&&(c.endpointId??"default")==="default");
      if(!current)return;
      const committed=actual&&matchingIdentity(actual,draft.identity)&&(!draft.savedAt||actual.updatedAt===draft.savedAt||candidateCommitted);
      const prior=actual&&draft.before&&matchingIdentity(actual,draft.before.identity)&&actual.updatedAt===draft.before.savedAt;
      if(!actual||(!committed&&!prior)){
        setRestoreBlocked(true);setError(Error(t("firstRun.changed")));return;
      }
      const restored={id:actual.id,identity:providerIdentity(actual),savedAt:actual.updatedAt};
      draftRef.current=restored;rememberProviderDraft(slot,restored);
      restoreFields(restored.identity);setProvider(actual);setEditingProvider(false);
      // Do not poll, fetch models or modify an account merely by returning.
    };
    setChecking(true);setRestoreBlocked(false);setError(undefined);
    void restore().catch(cause=>{if(current){setRestoreBlocked(true);setError(cause);}}).finally(()=>{if(current)setChecking(false);});
    return()=>{current=false;live.current=false;};
    // The slot is keyed by its preset (or the one relay entry).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[slot,restoreAttempt]);
  const run=async(action:()=>Promise<void>)=>{
    if(busyRef.current)return;busyRef.current=true;setBusy(true);setError(undefined);
    try{await action();}catch(cause){if(live.current)setError(cause);}
    finally{busyRef.current=false;if(live.current)setBusy(false);}
  };
  const readModels=async(p:ProviderConfigView)=>{
    setModels(undefined);setSelectedModel("");
    const latest=(await api.getModelSettings()).providers.find(view=>view.id===p.id);
    if(!latest||latest.updatedAt!==p.updatedAt||!matchingIdentity(latest,providerIdentity(p)))throw Error(t("firstRun.changed"));
    const result=await api.listProviderModels({providerId:p.id});
    if(!result.ok)throw Error(result.error||t("firstRun.modelListFailed"));
    if(live.current){setModels(result.models);setSelectedModel("");setManual(result.models.length===0);}
  };
  const startProviderEdit=()=>{
    if(!provider)return;
    setName(provider.name);setProtocol(provider.apiCompat as ChatApiCompat);
    setBaseUrl(endpointAddress({id:"default",name:"",baseUrl:provider.baseUrl,requestPath:provider.requestPath,version:provider.version,apiCompat:provider.apiCompat})??provider.baseUrl);
    setKey("");setError(undefined);setEditingProvider(true);
  };
  const createProvider=()=>void run(async()=>{
    const address=splitFirstRunProviderAddress(baseUrl);
    if(!name.trim()||!address)throw Error(t("firstRun.invalidProvider"));
    if(preset&&!provider?.hasApiKey&&!key.trim())throw Error(t("candidateModels.keyMissing"));
    const remembered=readProviderDraft(slot);
    if(remembered?.id!==draftRef.current?.id)throw Error(t("firstRun.changed"));
    const intended:ProviderIdentity={name:name.trim(),...address,apiCompat:protocol};
    let latest:ProviderConfigView|undefined;
    if(draftRef.current){
      latest=(await api.getModelSettings()).providers.find(p=>p.id===draftRef.current?.id);
      if(!provider&&latest&&!draftRef.current.savedAt&&matchingIdentity(latest,draftRef.current.identity)){
        const committed={id:latest.id,identity:providerIdentity(latest),savedAt:latest.updatedAt};
        draftRef.current=committed;rememberProviderDraft(slot,committed);setProvider(latest);setKey("");setEditingProvider(false);await readModels(latest);return;
      }
      if(provider&&(!latest||latest.updatedAt!==provider.updatedAt||!matchingIdentity(latest,providerIdentity(provider)))||!provider&&latest)throw Error(t("firstRun.changed"));
    }
    if(latest){
      // Reuse a stored key only at its original origin. A different origin
      // requires the user to explicitly type a replacement credential; the
      // renderer never sends a stored credential to the new destination.
      if(latest.hasApiKey&&safeOrigin(latest.baseUrl)!==safeOrigin(address.baseUrl)&&!key.trim())throw Error(t("firstRun.replaceKeyForNewOrigin"));
    }
    if(key.trim())credentialSecrets.current.push(key.trim());
    const reserved:ProviderDraft={id:draftRef.current?.id??"provider-quick-"+crypto.randomUUID(),identity:intended,...(latest?{before:{identity:providerIdentity(latest),savedAt:latest.updatedAt}}:{})};
    // Reserve the exact upsert ID before the real save, so even a lost
    // response leaves one recoverable record rather than another account.
    draftRef.current=reserved;rememberProviderDraft(slot,reserved);
    const saved=await api.saveProvider({id:reserved.id,...intended,authMethod:"api_key",defaultModel:latest?.defaultModel??"",enabled:true,...(key.trim()?{apiKey:key.trim()}:{})});
    const committed={id:saved.id,identity:providerIdentity(saved),savedAt:saved.updatedAt};
    draftRef.current=committed;rememberProviderDraft(slot,committed);
    if(!live.current)return;
    setProvider(saved);setEditingProvider(false);setKey("");
    await readModels(saved);
  });
  const addModel=()=>void run(async()=>{
    if(!provider||!selectedModel.trim())return;
    const offered=models?.find(m=>m.id===selectedModel);
    if(!manual&&!offered)throw Error(t("firstRun.chooseModel"));
    const current=await api.getModelSettings();
    if(!current.providers.some(p=>p.id===provider.id&&p.enabled&&!p.credentialError&&p.baseUrl===provider.baseUrl&&p.requestPath===provider.requestPath&&p.version===provider.version&&p.apiCompat===provider.apiCompat))throw Error(t("firstRun.changed"));
    const existing=(await api.listCandidateModels(provider.id)).filter(m=>m.providerId===provider.id&&m.modelId===selectedModel.trim()&&(m.endpointId??"default")==="default");
    if(existing.length>1)throw Error(t("firstRun.changed"));
    const candidateId=existing[0]?.id??(draftRef.current?.candidate?.modelId===selectedModel.trim()?draftRef.current.candidate.id:"candidate-quick-"+crypto.randomUUID());
    if(draftRef.current){
      draftRef.current={...draftRef.current,candidate:{id:candidateId,modelId:selectedModel.trim()}};
      rememberProviderDraft(slot,draftRef.current);
    }
    const candidate=existing[0]??await api.saveCandidateModel({id:candidateId,providerId:provider.id,modelId:selectedModel.trim(),...(offered?.displayName?{displayName:offered.displayName}:{}),...(offered?.codexGatewayReasoningEfforts?{codexGatewayReasoningEfforts:offered.codexGatewayReasoningEfforts}:{}),endpointId:"default"});
    finish({id:provider.id,name:provider.name,kind:"provider",candidate});
  });
  return <section className="first-run-connection-panel" aria-labelledby="first-run-account-title">
    <button type="button" className="first-run-subpage-back" disabled={busy||checking} onClick={onBack}><ArrowLeft size={19} aria-hidden/>{t("firstRun.back")}</button>
    <h2 id="first-run-account-title">{t("firstRun.addAccount")}</h2>
    <p className="first-run-connection-intro">{preset?.name??t("firstRun.relayApi")}</p>
    {checking?<p className="first-run-hint" role="status">{t("firstRun.loading")}</p>:restoreBlocked?<div className="first-run-connection-actions">
      <SettingsButton type="button" variant="secondary" onClick={()=>setRestoreAttempt(n=>n+1)}>{t("common.retry")}</SettingsButton>
      <SettingsButton type="button" variant="ghost" onClick={()=>{rememberProviderDraft(slot,undefined);draftRef.current=undefined;setRestoreBlocked(false);setProvider(undefined);setEditingProvider(false);setError(undefined);setName(preset?.name??"");setBaseUrl(presetRoot??"");setProtocol((preset?.apiCompat as ChatApiCompat|undefined)??defaultProtocol);setKey("");}}>{t("firstRun.leaveProviderDraft")}</SettingsButton>
    </div>:provider&&!editingProvider?<div className="first-run-connection-form">
      <div className="first-run-created-account"><KeyRound size={19}/><strong>{provider.name}</strong><small>{t("firstRun.providerSaved")}</small></div>
      {models?.length&&!manual?<label className="first-run-connection-field"><span>{t("firstRun.chooseModel")}</span><SettingsSelect value={selectedModel} disabled={busy} onChange={e=>setSelectedModel(e.target.value)}><option value="">{t("firstRun.chooseModel")}</option>{models.map(m=><option key={m.id} value={m.id}>{m.displayName??m.id}</option>)}</SettingsSelect></label>:null}
      {manual?<label className="first-run-connection-field"><span>{t("firstRun.manualModel")}</span><SettingsInput autoComplete="off" value={selectedModel} onChange={e=>setSelectedModel(e.target.value)} disabled={busy}/><small>{t("firstRun.manualModelHint")}</small></label>:null}
      <div className="first-run-connection-actions"><SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>void run(()=>readModels(provider))}>{t("firstRun.fetchModels")}</SettingsButton>{!manual||!!models?.length?<SettingsButton type="button" variant="ghost" disabled={busy} onClick={()=>{setManual(v=>!v);setSelectedModel("");}}>{t(manual?"firstRun.chooseModel":"firstRun.manualModel")}</SettingsButton>:null}<SettingsButton type="button" variant="ghost" disabled={busy} onClick={startProviderEdit}>{t("firstRun.editConnection")}</SettingsButton></div>
      <SettingsButton type="button" variant="primary" disabled={busy||!selectedModel.trim()} onClick={addModel}>{t("firstRun.saveModel")}</SettingsButton>
    </div>:<div className="first-run-connection-form">
      <label className="first-run-connection-field"><span>{t("firstRun.providerName")}</span><SettingsInput value={name} onChange={e=>setName(e.target.value)} disabled={busy} autoComplete="off" placeholder={t("firstRun.provider")}/></label>
      <label className="first-run-connection-field"><span>{t("firstRun.baseUrl")}</span><SettingsInput value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} readOnly={!!preset} disabled={busy} autoComplete="off" placeholder="https://api.example.com/v1"/></label>
      <label className="first-run-connection-field"><span>{t("firstRun.protocol")}</span><SettingsSelect value={protocol} onChange={e=>setProtocol(e.target.value as ChatApiCompat)} disabled={busy||!!preset}><option value="openai_responses">OpenAI Responses</option><option value="openai_chat_completions">OpenAI Chat Completions</option><option value="anthropic">Anthropic Messages</option></SettingsSelect></label>
      <label className="first-run-connection-field"><span>API Key{!preset?` · ${t("firstRun.optionalField")}`:""}</span><SettingsInput value={key} type="password" onChange={e=>setKey(e.target.value)} disabled={busy} autoComplete="off" placeholder={provider?.hasApiKey?t("firstRun.keepKey"):undefined}/></label>
      <div className="first-run-connection-actions">
      {editingProvider?<SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>{setEditingProvider(false);setError(undefined);setKey("");}}>{t("common.cancel")}</SettingsButton>:null}
      <SettingsButton type="button" variant="primary" disabled={busy||!name.trim()||!splitFirstRunProviderAddress(baseUrl)||!!preset&&!provider?.hasApiKey&&!key.trim()} onClick={createProvider}>{busy?<LoaderCircle size={15} className="spinning"/>:null}{t("firstRun.saveAndFetch")}</SettingsButton></div>
    </div>}
    <FirstRunError error={error} secrets={[...credentialSecrets.current,key]}/>
    {busy?<p className="first-run-hint" role="status">{t("firstRun.loading")}</p>:null}
  </section>;
}
