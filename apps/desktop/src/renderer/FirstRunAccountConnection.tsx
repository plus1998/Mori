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

/** One supplier and one actual model. Official presets use the existing
 * trusted provider catalog; relay addresses retain the exact normalized root. */
export function FirstRunProviderConnection({preset,defaultProtocol,onBack,onConnected}:{preset?:ProviderPresetDefinition;defaultProtocol:ChatApiCompat;onBack:()=>void;onConnected:(account:FirstRunConnectedAccount)=>void}){
  const {t}=useTranslation();
  const api=window.eco!;
  const presetRoot=preset?endpointAddress({id:"default",name:preset.name,baseUrl:preset.baseUrl,requestPath:preset.requestPath,version:preset.version,apiCompat:preset.apiCompat}):undefined;
  const [name,setName]=useState(preset?.name??""),[baseUrl,setBaseUrl]=useState(presetRoot??""),[key,setKey]=useState("");
  const [protocol,setProtocol]=useState<ChatApiCompat>((preset?.apiCompat as ChatApiCompat|undefined)??defaultProtocol);
  const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
  const [provider,setProvider]=useState<ProviderConfigView>(),[editingProvider,setEditingProvider]=useState(false),[models,setModels]=useState<UpstreamModelOption[]>(),[selectedModel,setSelectedModel]=useState(""),[manual,setManual]=useState(false);
  const credentialSecrets=useRef<string[]>([]);
  const live=useRef(true),busyRef=useRef(false),doneRef=useRef(false);
  const finish=(result:FirstRunConnectedAccount)=>{
    if(!live.current||doneRef.current)return;
    doneRef.current=true;setKey("");onConnected(result);
  };
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const run=async(action:()=>Promise<void>)=>{
    if(busyRef.current)return;busyRef.current=true;setBusy(true);setError(undefined);
    try{await action();}catch(cause){if(live.current)setError(cause);}
    finally{busyRef.current=false;if(live.current)setBusy(false);}
  };
  const readModels=async(p:ProviderConfigView)=>{
    setModels(undefined);setSelectedModel("");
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
    if(provider){
      const latest=(await api.getModelSettings()).providers.find(p=>p.id===provider.id);
      if(!latest||latest.updatedAt!==provider.updatedAt||!latest.enabled)throw Error(t("firstRun.changed"));
      // Reuse a stored key only at its original origin. A different origin
      // requires the user to explicitly type a replacement credential; the
      // renderer never sends a stored credential to the new destination.
      if(latest.hasApiKey&&safeOrigin(latest.baseUrl)!==safeOrigin(address.baseUrl)&&!key.trim())throw Error(t("firstRun.replaceKeyForNewOrigin"));
    }
    if(key.trim())credentialSecrets.current.push(key.trim());
    const saved=await api.saveProvider({...(provider?{id:provider.id}:{}),name:name.trim(),...address,apiCompat:protocol,authMethod:"api_key",defaultModel:provider?.defaultModel??"",enabled:true,...(key.trim()?{apiKey:key.trim()}:{})});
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
    const candidate=await api.saveCandidateModel({providerId:provider.id,modelId:selectedModel.trim(),...(offered?.displayName?{displayName:offered.displayName}:{}),...(offered?.codexGatewayReasoningEfforts?{codexGatewayReasoningEfforts:offered.codexGatewayReasoningEfforts}:{}),endpointId:"default"});
    finish({id:provider.id,name:provider.name,kind:"provider",candidate});
  });
  return <section className="first-run-connection-panel" aria-labelledby="first-run-account-title">
    <button type="button" className="first-run-subpage-back" disabled={busy} onClick={onBack}><ArrowLeft size={19} aria-hidden/>{t("firstRun.back")}</button>
    <h2 id="first-run-account-title">{t("firstRun.addAccount")}</h2>
    <p className="first-run-connection-intro">{preset?.name??t("firstRun.relayApi")}</p>
    {provider&&!editingProvider?<div className="first-run-connection-form">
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
