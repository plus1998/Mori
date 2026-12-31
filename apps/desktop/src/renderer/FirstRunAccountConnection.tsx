import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, KeyRound, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CandidateModelView, ProviderConfigView, UpstreamModelOption } from "../shared/ipc";
import type { ChatApiCompat } from "../shared/api-compat";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { endpointAddress, safeOrigin } from "./candidate-model-controls";
import { splitFirstRunProviderAddress } from "./first-run-provider-address";
import { getUserFacingError } from "./user-facing-error";

export type FirstRunConnectionMethod="openaiAccounts"|"chatgptAccounts"|"providers"|"grokApiKeys"|"antigravityAccounts";
export type FirstRunConnectedAccount={id:string;name:string;version?:string;candidate?:CandidateModelView};

export function FirstRunError({error,secrets=[]}:{error:unknown;secrets?:readonly string[]}){
  const {t}=useTranslation();
  if(!error)return null;
  const friendly=getUserFacingError(error,{translate:t,fallback:t("firstRun.saveError"),draftSecrets:secrets});
  return <div className="first-run-error" role="alert"><p>{friendly.message}</p>{friendly.detail?<details><summary>{t("firstRun.diagnostics")}</summary><pre>{friendly.detail}</pre></details>:null}</div>;
}

const nameFor=(method:FirstRunConnectionMethod)=>method==="openaiAccounts"?"Codex":method==="chatgptAccounts"?"ChatGPT":method==="grokApiKeys"?"Grok":method==="antigravityAccounts"?"Antigravity":"";
type Pending={id:string;name:string;kind:Exclude<FirstRunConnectionMethod,"providers">;ticket?:string;link?:string};

/** One account only. The guide deliberately never mounts the provider/identity
 * management screen, never edits/removes unrelated accounts, and never starts
 * authorization, discovery or inference until the user explicitly requests it. */
export function FirstRunAccountConnection({method,methodName,defaultProtocol,onBack,onConnected}:{method:FirstRunConnectionMethod;methodName:string;defaultProtocol:ChatApiCompat;onBack:()=>void;onConnected:(account:FirstRunConnectedAccount)=>void}){
  const {t}=useTranslation();
  const api=window.eco!;
  const [name,setName]=useState(nameFor(method)),[baseUrl,setBaseUrl]=useState(""),[key,setKey]=useState("");
  const [protocol,setProtocol]=useState<ChatApiCompat>(defaultProtocol);
  const [grokMode,setGrokMode]=useState<"key"|"oauth">("key");
  const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[cancelFailed,setCancelFailed]=useState(false);
  const [provider,setProvider]=useState<ProviderConfigView>(),[editingProvider,setEditingProvider]=useState(false),[models,setModels]=useState<UpstreamModelOption[]>(),[selectedModel,setSelectedModel]=useState(""),[manual,setManual]=useState(false);
  const [created,setCreated]=useState<{id:string;name:string}>(),[pending,setPending]=useState<Pending>(),[code,setCode]=useState(""),[copied,setCopied]=useState(false);
  const credentialSecrets=useRef<string[]>([]);
  const live=useRef(true),pendingRef=useRef<Pending|undefined>(undefined),busyRef=useRef(false),doneRef=useRef(false);
  pendingRef.current=pending;
  const finish=useCallback((result:FirstRunConnectedAccount)=>{
    if(!live.current||doneRef.current)return;
    doneRef.current=true;pendingRef.current=undefined;setPending(undefined);setKey("");setCode("");onConnected(result);
  },[onConnected]);
  const cancel=useCallback(async(p:Pending|undefined)=>{
    if(!p)return;
    if(p.kind==="openaiAccounts"&&p.ticket)await api.openAIAccountsCancelLogin(p.id,p.ticket);
    else if(p.kind==="chatgptAccounts")await api.chatGptSubscriptionAccountCancelLogin(p.id);
    else if(p.kind==="antigravityAccounts")await api.cancelAntigravityLogin(p.id);
    else if(p.kind==="grokApiKeys"&&p.ticket)await api.cancelGrokExternalLogin(p.id,p.ticket);
  },[api]);
  useEffect(()=>{live.current=true;return()=>{live.current=false;void cancel(pendingRef.current).catch(()=>{});};},[cancel]);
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
    finish({id:provider.id,name:provider.name,candidate});
  });
  const startAccount=()=>void run(async()=>{
    if(!name.trim())return;
    let account=created;
    if(method==="openaiAccounts"){
      if(!account){const added=await api.openAIAccountsCreate({name:name.trim(),proxyMode:"system",initialBrowser:"builtin"});account={id:added.id,name:added.name};setCreated(account);}
      const result=await api.openAIAccountsStartLogin(account.id,"codex","builtin");
      if(!result.success)throw Error(result.message);
      const next:Pending={...account,kind:method,...(result.loginId?{ticket:result.loginId}:{})};
      if(!live.current){await cancel(next);return;}pendingRef.current=next;setPending(next);
    }else if(method==="chatgptAccounts"){
      if(!account){const added=await api.chatGptSubscriptionAccountCreate(name.trim()) as {accountId:string;displayName?:string};account={id:added.accountId,name:added.displayName??name.trim()};setCreated(account);}
      const result=await api.chatGptSubscriptionAccountLogin(account.id);
      if(!result.success)throw Error(result.message);
      const next:Pending={...account,kind:method};
      if(!live.current){await cancel(next);return;}pendingRef.current=next;setPending(next);
    }else if(method==="grokApiKeys"){
      if(!account){
        if(grokMode==="key"&&!key.trim())throw Error(t("candidateModels.keyMissing"));
        if(key.trim())credentialSecrets.current.push(key.trim());
        const added=await api.saveGrokApiKey({name:name.trim(),proxyMode:"system",enabled:true,...(grokMode==="oauth"?{authKind:"oauth" as const}:{apiKey:key.trim()})});
        account={id:added.id,name:added.name};setCreated(account);
        if(grokMode==="key"){
          if(!added.enabled||!added.apiKeyPreview)throw Error(t("firstRun.unavailable"));
          finish({...account,version:added.updatedAt});return;
        }
      }
      const ticket=await api.startGrokExternalLogin(account.id);
      const next:Pending={...account,kind:method,ticket};
      if(!live.current){await cancel(next);return;}pendingRef.current=next;setPending(next);
    }else if(method==="antigravityAccounts"){
      if(!account){const added=await api.saveAntigravityAccount({name:name.trim(),proxyMode:"system"});account={id:added.id,name:added.name};setCreated(account);}
      await api.startAntigravityLogin(account.id,"code");
      const next:Pending={...account,kind:method};
      if(!live.current){await cancel(next);return;}pendingRef.current=next;setPending(next);
    }
  });
  // The native authorization signal alone is not a connection receipt. Re-read
  // the actual newly created account and insist on its stored credential state.
  useEffect(()=>{
    if(!pending)return;
    const target=pending;let stopped=false;let timer:ReturnType<typeof setTimeout>|undefined;
    const check=async()=>{
      try{
        if(target.kind==="openaiAccounts"){
          const a=(await api.openAIAccountsList()).find(a=>a.id===target.id);
          if(!stopped&&a?.isLoggedIn){finish({id:a.id,name:a.name});return;}
        }else if(target.kind==="chatgptAccounts"){
          const a=(await api.chatGptSubscriptionAccountsList()).find(a=>a.accountId===target.id);
          if(!stopped&&a?.enabled&&a.hasCredentials&&a.status==="ready"){finish({id:a.accountId,name:a.displayName});return;}
          if(!stopped&&a&&!a.loginPending)throw Error(t("firstRun.authIncomplete"));
        }else if(target.kind==="grokApiKeys"&&target.ticket){
          const result=await api.getGrokExternalLoginStatus(target.id,target.ticket);
          if(stopped)return;
          if(result.state==="connected"&&result.account.enabled&&result.account.oauthExpiresAt&&result.account.oauthExpiresAt>Date.now()){finish({id:result.account.id,name:result.account.name,version:result.account.updatedAt});return;}
          if(result.state==="failed"||result.state==="cancelled")throw Error(result.state==="failed"?result.message:t("firstRun.authCancelled"));
          if(result.state==="pending"&&result.url){const link=result.url;setPending(p=>p?.id===target.id&&p.link!==link?{...p,link}:p);}
        }else if(target.kind==="antigravityAccounts"){
          const result=await api.getAntigravityLoginStatus(target.id);
          if(stopped)return;
          if(result.state==="connected"){
            const a=(await api.listAntigravityAccounts()).find(a=>a.id===target.id);
            if(!stopped&&a?.connected&&a.loginGeneration){finish({id:a.id,name:a.name,version:a.loginGeneration});return;}
          }else if(result.state==="failed"||result.state==="cancelled")throw Error(result.state==="failed"?result.message:t("firstRun.authCancelled"));
          else if(result.state==="pending"&&result.authorizationUrl){const link=result.authorizationUrl;setPending(p=>p?.id===target.id&&p.link!==link?{...p,link}:p);}
          else if(result.state==="idle")throw Error(t("firstRun.authIncomplete"));
        }
        if(!stopped)timer=setTimeout(()=>void check(),700);
      }catch(cause){if(!stopped){setError(cause);pendingRef.current=undefined;setPending(undefined);void cancel(target).catch(()=>{});}}
    };
    const off=target.kind==="openaiAccounts"?api.onCodexOauthLoginResult(result=>{
      if(result.accountId!==target.id||(target.ticket&&result.loginId&&result.loginId!==target.ticket)||stopped)return;
      if(!result.success){setError(result.message);pendingRef.current=undefined;setPending(undefined);}
    }):target.kind==="chatgptAccounts"?api.onChatGptSubscriptionLoginResult(result=>{
      const a=result.account as {accountId?:string}|undefined;
      if(stopped||a?.accountId!==target.id||result.success)return;
      setError(result.message??t("firstRun.authIncomplete"));pendingRef.current=undefined;setPending(undefined);
    }):undefined;
    void check();return()=>{stopped=true;if(timer)clearTimeout(timer);off?.();};
    // Link polling must not restart due solely to the link being updated.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[pending?.id,pending?.ticket,pending?.kind,api,finish,cancel]);
  const goBack=()=>void run(async()=>{
    try{await cancel(pendingRef.current);}catch(cause){setCancelFailed(true);throw cause;}
    pendingRef.current=undefined;setPending(undefined);onBack();
  });
  return <section className="first-run-connection-panel" aria-labelledby="first-run-account-title">
    <button type="button" className="first-run-subpage-back" disabled={busy} onClick={goBack}><ArrowLeft size={19} aria-hidden/>{t("firstRun.returnToGuide")}</button>
    <h2 id="first-run-account-title">{t("firstRun.addAccount")}</h2>
    <p className="first-run-connection-intro">{methodName}</p>
    {method==="providers"?provider&&!editingProvider?<div className="first-run-connection-form">
      <div className="first-run-created-account"><KeyRound size={19}/><strong>{provider.name}</strong><small>{t("firstRun.providerSaved")}</small></div>
      {models?.length&&!manual?<label className="first-run-connection-field"><span>{t("firstRun.chooseModel")}</span><SettingsSelect value={selectedModel} disabled={busy} onChange={e=>setSelectedModel(e.target.value)}><option value="">{t("firstRun.chooseModel")}</option>{models.map(m=><option key={m.id} value={m.id}>{m.displayName??m.id}</option>)}</SettingsSelect></label>:null}
      {manual?<label className="first-run-connection-field"><span>{t("firstRun.manualModel")}</span><SettingsInput autoComplete="off" value={selectedModel} onChange={e=>setSelectedModel(e.target.value)} disabled={busy}/><small>{t("firstRun.manualModelHint")}</small></label>:null}
      <div className="first-run-connection-actions"><SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>void run(()=>readModels(provider))}>{t("firstRun.fetchModels")}</SettingsButton>{!manual||!!models?.length?<SettingsButton type="button" variant="ghost" disabled={busy} onClick={()=>{setManual(v=>!v);setSelectedModel("");}}>{t(manual?"firstRun.chooseModel":"firstRun.manualModel")}</SettingsButton>:null}<SettingsButton type="button" variant="ghost" disabled={busy} onClick={startProviderEdit}>{t("firstRun.editConnection")}</SettingsButton></div>
      <SettingsButton type="button" variant="primary" disabled={busy||!selectedModel.trim()} onClick={addModel}>{t("firstRun.saveModel")}</SettingsButton>
    </div>:<div className="first-run-connection-form">
      <label className="first-run-connection-field"><span>{t("firstRun.providerName")}</span><SettingsInput value={name} onChange={e=>setName(e.target.value)} disabled={busy} autoComplete="off" placeholder={t("firstRun.provider")}/></label>
      <label className="first-run-connection-field"><span>{t("firstRun.baseUrl")}</span><SettingsInput value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} disabled={busy} autoComplete="off" placeholder="https://api.example.com/v1"/></label>
      <label className="first-run-connection-field"><span>{t("firstRun.protocol")}</span><SettingsSelect value={protocol} onChange={e=>setProtocol(e.target.value as ChatApiCompat)} disabled={busy}><option value="openai_responses">OpenAI Responses</option><option value="openai_chat_completions">OpenAI Chat Completions</option><option value="anthropic">Anthropic Messages</option></SettingsSelect></label>
      <label className="first-run-connection-field"><span>API Key · {t("firstRun.optionalField")}</span><SettingsInput value={key} type="password" onChange={e=>setKey(e.target.value)} disabled={busy} autoComplete="off" placeholder={provider?.hasApiKey?t("firstRun.keepKey"):undefined}/></label>
      <div className="first-run-connection-actions">
      {editingProvider?<SettingsButton type="button" variant="secondary" disabled={busy} onClick={()=>{setEditingProvider(false);setError(undefined);setKey("");}}>{t("common.cancel")}</SettingsButton>:null}
      <SettingsButton type="button" variant="primary" disabled={busy||!name.trim()||!splitFirstRunProviderAddress(baseUrl)} onClick={createProvider}>{busy?<LoaderCircle size={15} className="spinning"/>:null}{t("firstRun.saveAndFetch")}</SettingsButton></div>
    </div>:<div className="first-run-connection-form">
      <label className="first-run-connection-field"><span>{t("firstRun.accountName")}</span><SettingsInput value={name} onChange={e=>setName(e.target.value)} disabled={busy||!!created} maxLength={60}/></label>
      {method==="grokApiKeys"&&!pending?<label className="first-run-connection-field"><span>{t("firstRun.connection")}</span><SettingsSelect value={grokMode} disabled={busy||!!created} onChange={e=>{setGrokMode(e.target.value as "key"|"oauth");setKey("");}}><option value="key">API Key</option><option value="oauth">OAuth</option></SettingsSelect></label>:null}
      {method==="grokApiKeys"&&grokMode==="key"&&!pending&&!created?<label className="first-run-connection-field"><span>API Key</span><SettingsInput value={key} type="password" autoComplete="off" disabled={busy} onChange={e=>setKey(e.target.value)}/></label>:null}
      {pending?<div className="first-run-authorization" role="status"><LoaderCircle size={18} className="spinning"/><span>{t("firstRun.awaitAuthorization")}</span>{pending.link?<><label className="first-run-connection-field"><span>{t("settings.openaiAccounts.externalAuthUrl")}</span><SettingsInput readOnly value={pending.link}/></label><SettingsButton type="button" variant="secondary" onClick={()=>void run(async()=>{await navigator.clipboard.writeText(pending.link!);setCopied(true);})}><Copy size={15}/>{t(copied?"settings.openaiAccounts.externalCopyDone":"settings.openaiAccounts.externalCopy")}</SettingsButton></>:null}
        {pending.kind==="antigravityAccounts"&&pending.link?<><label className="first-run-connection-field"><span>{t("firstRun.authorizationCode")}</span><SettingsInput type="password" value={code} autoComplete="off" disabled={busy} onChange={e=>setCode(e.target.value)}/></label><SettingsButton type="button" variant="primary" disabled={busy||!code.trim()} onClick={()=>void run(async()=>{await api.submitAntigravityLoginCode(pending.id,code.trim());setCode("");})}>{t("firstRun.submitCode")}</SettingsButton></>:null}</div>:<SettingsButton type="button" variant="primary" disabled={busy||!name.trim()||method==="grokApiKeys"&&grokMode==="key"&&!key.trim()} onClick={startAccount}>{busy?<LoaderCircle size={15} className="spinning"/>:null}{t(created?"firstRun.retryConnection":method==="grokApiKeys"&&grokMode==="key"?"firstRun.addAccount":"firstRun.startAuthorization")}</SettingsButton>}
      {created?<p className="first-run-hint">{t("firstRun.accountSavedHint")}</p>:null}
    </div>}
    <FirstRunError error={error} secrets={[...credentialSecrets.current,key,code,pending?.link??""]}/>
    {cancelFailed?<SettingsButton variant="secondary" type="button" disabled={busy} onClick={onBack}>{t("firstRun.leaveAuthorization")}</SettingsButton>:null}
    {busy?<p className="first-run-hint" role="status">{t("firstRun.loading")}</p>:null}
  </section>;
}
