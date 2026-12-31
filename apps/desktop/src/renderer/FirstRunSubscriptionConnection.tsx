import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Copy, Globe2, LoaderCircle, Monitor, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsButton, SettingsInput } from "./components/SettingsControls";
import { FirstRunError, type FirstRunConnectedAccount } from "./FirstRunAccountConnection";
import { isCloakBrowserReadyForAccount } from "./cloakbrowser-store";
import type { OpenAIAccountProxyMode } from "../shared/openai-account";
import { parseOptionalCodexLoginProxy } from "../shared/codex-login-proxy";

export type FirstRunSubscriptionKind="codex"|"grok"|"antigravity";
type AuthMode="external"|"builtin"|"cloakbrowser";
type OptionalLoginProxy=ReturnType<typeof parseOptionalCodexLoginProxy>;
type LoginProxyFact={id:string;name:string;proxyMode:OpenAIAccountProxyMode;proxyUrl?:string};
function sameProxy(a:{proxyMode:OpenAIAccountProxyMode;proxyUrl?:string},b:{proxyMode:OpenAIAccountProxyMode;proxyUrl?:string}){
  return a.proxyMode===b.proxyMode&&(a.proxyMode!=="manual"||a.proxyUrl?.trim()===b.proxyUrl?.trim());
}
type Draft={id:string;temporaryName:string;proposedName?:string};
type AccountFact={id:string;name:string;connected:boolean;version?:string;proxyMode?:OpenAIAccountProxyMode};
type Pending={id:string;token:string;mode:AuthMode;ticket?:string;expiresAt?:number;link?:string};
const draftKey=(kind:FirstRunSubscriptionKind)=>"mori:quick-connection:subscription:"+kind;
const fallback=new Map<FirstRunSubscriptionKind,Draft>();

function storedDraft(kind:FirstRunSubscriptionKind):Draft|undefined{
  try{
    const raw=localStorage.getItem(draftKey(kind));if(!raw)return fallback.get(kind);
    const value=JSON.parse(raw) as Partial<Draft>;
    return typeof value.id==="string"&&!!value.id&&typeof value.temporaryName==="string"&&!!value.temporaryName?{id:value.id,temporaryName:value.temporaryName,...(typeof value.proposedName==="string"&&value.proposedName.trim()?{proposedName:value.proposedName}:{})}:undefined;
  }catch{return fallback.get(kind);}
}
function rememberDraft(kind:FirstRunSubscriptionKind,draft:Draft|undefined){
  if(draft)fallback.set(kind,draft);else fallback.delete(kind);
  try{if(draft)localStorage.setItem(draftKey(kind),JSON.stringify(draft));else localStorage.removeItem(draftKey(kind));}catch{/* The same mounted guide still keeps its exact ID. */}
}

const reservedKey=(kind:FirstRunSubscriptionKind)=>draftKey(kind)+":reservation";
const volatileReservation=new Map<FirstRunSubscriptionKind,string>();
function reservedName(kind:FirstRunSubscriptionKind):string|undefined{
  try{return localStorage.getItem(reservedKey(kind))??volatileReservation.get(kind);}catch{return volatileReservation.get(kind);}
}
function reserveName(kind:FirstRunSubscriptionKind,value:string|undefined){
  if(value)volatileReservation.set(kind,value);else volatileReservation.delete(kind);
  try{if(value)localStorage.setItem(reservedKey(kind),value);else localStorage.removeItem(reservedKey(kind));}catch{/* memory fallback */}
}
async function actualAccounts(kind:FirstRunSubscriptionKind):Promise<AccountFact[]> {
  const api=window.eco!;
  if(kind==="codex")return (await api.openAIAccountsList()).map(a=>({id:a.id,name:a.name,connected:a.isLoggedIn&&a.authState!=="reauthorization_required"}));
  if(kind==="grok")return (await api.listGrokApiKeys()).map(a=>({id:a.id,name:a.name,connected:a.enabled&&a.oauthExpiresAt!==undefined&&a.oauthExpiresAt>Date.now(),version:a.updatedAt}));
  return (await api.listAntigravityAccounts()).map(a=>({id:a.id,name:a.name,connected:a.connected&&!!a.loginGeneration,...(a.loginGeneration?{version:a.loginGeneration}:{}),proxyMode:a.proxyMode}));
}
async function actualAccount(kind:FirstRunSubscriptionKind,id:string):Promise<AccountFact|undefined>{
  return (await actualAccounts(kind)).find(a=>a.id===id);
}
async function recoverReserved(kind:FirstRunSubscriptionKind,ambiguousMessage:string):Promise<AccountFact|undefined>{
  const name=reservedName(kind);if(!name)return undefined;
  const matches=(await actualAccounts(kind)).filter(a=>a.name===name);
  // Only this operation's persisted random reservation is accepted. Ordinary
  // account names and ambiguous matches are never used to claim a profile.
  if(matches.length>1)throw Error(ambiguousMessage);
  return matches[0];
}

/** An exact provisional account survives back/retry/reload without duplicating
 * it. No token, authorization URL, callback, or unrelated account is stored
 * in renderer preferences. Real credentials, not a login event alone, unlock
 * naming. Cancellation only stops this attempt and never deletes an account. */
export function FirstRunSubscriptionConnection({kind,label,onBack,onDefer,onConnected}:{kind:FirstRunSubscriptionKind;label:string;onBack:()=>void;onDefer?:()=>void;onConnected:(account:FirstRunConnectedAccount)=>void}){
  const {t}=useTranslation();const api=window.eco!;
  const root=useRef<HTMLElement>(null);
  const [phase,setPhase]=useState<"methods"|"browsers"|"cloak"|"authorize"|"name">("methods");
  const [mode,setMode]=useState<AuthMode>("external");
  const [draft,setDraft]=useState<Draft>();
  const [pending,setPending]=useState<Pending>();
  const [name,setName]=useState(""),[code,setCode]=useState(""),[copied,setCopied]=useState(false);
  const [proxyInput,setProxyInput]=useState("");
  // This sensitive value exists only in the mounted input. The native account
  // store owns saved proxy credentials; provisional renderer markers hold IDs/names only.
  const proxyBaseline=useRef<LoginProxyFact|undefined>(undefined);
  const proxySecrets=useRef(new Set<string>());
  const [busy,setBusy]=useState(false),[checking,setChecking]=useState(true),[error,setError]=useState<unknown>(),[cancelFailed,setCancelFailed]=useState(false);
  const [cloakReady,setCloakReady]=useState<boolean>();
  const live=useRef(true),busyRef=useRef(false),pendingRef=useRef<Pending|undefined>(undefined),done=useRef(false);
  const draftRef=useRef<Draft|undefined>(undefined);
  const updateDraft=(value:Draft|undefined)=>{draftRef.current=value;setDraft(value);rememberDraft(kind,value);};
  const readProxy=async(account:AccountFact):Promise<LoginProxyFact>=>{
    const details=kind==="codex"?await api.openAIAccountsGetDetails(account.id)
      :kind==="grok"?(await api.listGrokApiKeys()).find(a=>a.id===account.id&&a.oauthExpiresAt!==undefined)
      :await api.getAntigravityAccountDetails(account.id);
    if(!details||details.id!==account.id||details.name!==account.name)throw Error(t("firstRun.changed"));
    const {id,name,proxyUrl}=details,proxyMode=details.proxyMode??"system";
    if(proxyUrl)proxySecrets.current.add(proxyUrl);
    return {id,name,proxyMode,...(proxyUrl?{proxyUrl}:{})};
  };
  const showSavedProxy=(detail:LoginProxyFact)=>{
    proxyBaseline.current=detail;
    setProxyInput(detail.proxyMode==="manual"?detail.proxyUrl??"":"");
  };
  const updatePending=(value:Pending|undefined)=>{pendingRef.current=value;setPending(value);};
  const run=async(action:()=>Promise<void>)=>{
    if(busyRef.current)return;
    busyRef.current=true;setBusy(true);setError(undefined);
    try{await action();}catch(cause){if(live.current)setError(cause);}
    finally{busyRef.current=false;if(live.current)setBusy(false);}
  };
  const advanceName=(account:AccountFact)=>{
    if(!live.current||!account.connected||account.id!==draftRef.current?.id)return;
    updatePending(undefined);setCode("");setCopied(false);setError(undefined);setProxyInput("");proxyBaseline.current=undefined;setName(draftRef.current?.proposedName??"");setPhase("name");
  };
  const cancelNative=async(p:Pending|undefined)=>{
    if(!p)return;
    if(kind==="codex"&&p.ticket)await api.openAIAccountsCancelLogin(p.id,p.ticket);
    else if(kind==="grok"&&p.ticket)await api.cancelGrokExternalLogin(p.id,p.ticket);
    else if(kind==="antigravity")await api.cancelAntigravityLogin(p.id);
  };
  useEffect(()=>{
    live.current=true;
    let current=true;
    const restore=async()=>{
      let saved=storedDraft(kind);
      if(!saved){
        const recovered=await recoverReserved(kind,t("firstRun.creationAmbiguous"));
        if(!recovered||!current)return;
        saved={id:recovered.id,temporaryName:recovered.name};reserveName(kind,undefined);
      }
      const actual=await actualAccount(kind,saved.id);
      if(!current)return;
      if(!actual||(actual.name!==saved.temporaryName&&!(actual.connected&&actual.name===saved.proposedName))){updateDraft(undefined);return;}
      updateDraft(saved);
      if(actual.connected)advanceName(actual);
      else{
        const detail=await readProxy(actual);
        if(current)showSavedProxy(detail);
      }
    };
    void restore().catch(cause=>{if(current)setError(cause);}).finally(()=>{if(current)setChecking(false);});
    return()=>{current=false;live.current=false;void cancelNative(pendingRef.current).catch(()=>{});};
    // This component is keyed by its subscription kind and is never reused for another account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[kind]);
  useLayoutEffect(()=>{const body=root.current?.closest(".first-run-body, .quick-model-connection-dialog");if(body)body.scrollTop=0;},[phase]);
  useEffect(()=>{
    if(phase!=="cloak"||kind!=="codex")return;
    let current=true;setCloakReady(undefined);
    void Promise.all([api.getCloakBrowserStatus(),api.getAccountWebBrowserPreferences()]).then(([status,prefs])=>{
      if(current)setCloakReady(isCloakBrowserReadyForAccount(status,prefs,"codex",draftRef.current?.id??""));
    }).catch(cause=>{if(current){setCloakReady(false);setError(cause);}});
    return()=>{current=false;};
  },[phase,api,kind]);
  const ensureDraft=async(selectedMode:AuthMode,selectedProxy?:OptionalLoginProxy):Promise<AccountFact>=>{
    // Always re-read the exact remembered ID: a stale localStorage marker
    // cannot cause us to claim or rename another profile.
    const saved=draftRef.current??storedDraft(kind);
    if(saved){
      const actual=await actualAccount(kind,saved.id);
      if(actual&&(actual.name===saved.temporaryName||actual.connected&&actual.name===saved.proposedName)){if(!draftRef.current)updateDraft(saved);return actual;}
      updateDraft(undefined);proxyBaseline.current=undefined;setProxyInput("");
      throw Error(t("firstRun.changed"));
    }
    const recovered=await recoverReserved(kind,t("firstRun.creationAmbiguous"));
    if(recovered){
      updateDraft({id:recovered.id,temporaryName:recovered.name});reserveName(kind,undefined);
      return recovered;
    }
    const temporaryName=reservedName(kind)??t("firstRun.pendingAccountName",{name:label})+" · "+crypto.randomUUID();
    // Persist the unique reservation before the native create call so a lost
    // response can be reconciled without creating another ordinary profile.
    reserveName(kind,temporaryName);
    let id:string;
    if(kind==="codex"){
      const a=await api.openAIAccountsCreate({name:temporaryName,...(selectedProxy??{proxyMode:"system"}),initialBrowser:selectedMode==="cloakbrowser"?"cloakbrowser":"builtin"});id=a.id;
    }else if(kind==="grok"){
      const a=await api.saveGrokApiKey({name:temporaryName,authKind:"oauth",...(selectedProxy??{proxyMode:"system"}),enabled:true});id=a.id;
    }else{
      const a=await api.saveAntigravityAccount({name:temporaryName,...(selectedProxy??{proxyMode:"system"})});id=a.id;
    }
    const next={id,temporaryName};
    if(live.current)updateDraft(next);else rememberDraft(kind,next);
    reserveName(kind,undefined);
    const actual=await actualAccount(kind,id);
    if(!actual||actual.name!==temporaryName)throw Error(t("firstRun.changed"));
    return actual;
  };
  const start=()=>void run(async()=>{
    let desiredProxy:OptionalLoginProxy;
    // All three actual subscription clients use the same validated proxy format.
    // Validate before any create or mutation; never include a malformed URL in errors.
    try{desiredProxy=parseOptionalCodexLoginProxy(proxyInput);}
    catch{throw Error(t("firstRun.proxyInvalid"));}
    if(proxyInput.trim())proxySecrets.current.add(proxyInput.trim());
    let account=await ensureDraft(mode,desiredProxy);
    if(!live.current)return;
    if(account.connected){advanceName(account);return;}
    {
      const detail=await readProxy(account);
      if(!live.current)return;
      const baseline=proxyBaseline.current;
      // A stale or unread draft must not silently replace the actual saved
      // proxy. Restore it and require an explicit second confirmation.
      if((baseline?.id===account.id&&!sameProxy(baseline,detail))||(!sameProxy(detail,desiredProxy)&&baseline?.id!==account.id)){
        showSavedProxy(detail);throw Error(t("firstRun.proxyRestored"));
      }
      const current=await actualAccount(kind,account.id);
      if(!current||current.name!==account.name)throw Error(t("firstRun.changed"));
      if(current.connected){advanceName(current);return;}
      if(!sameProxy(detail,desiredProxy)){
        const proxyPatch={name:account.name,proxyMode:desiredProxy.proxyMode,proxyUrl:desiredProxy.proxyMode==="manual"?desiredProxy.proxyUrl:""};
        if(kind==="codex"){
          const result=await api.openAIAccountsUpdate({accountId:account.id,...proxyPatch});
          if(!result.success)throw Error(t("firstRun.proxySaveFailed"));
        }else if(kind==="grok")await api.saveGrokApiKey({id:account.id,authKind:"oauth",...proxyPatch});
        else await api.saveAntigravityAccount({id:account.id,...proxyPatch});
      }
      const verified=await readProxy(account);
      if(!sameProxy(verified,desiredProxy))throw Error(t("firstRun.proxySaveFailed"));
      if(!live.current)return;
      showSavedProxy(verified);
      const refreshed=await actualAccount(kind,account.id);
      if(!refreshed||refreshed.name!==account.name)throw Error(t("firstRun.changed"));
      account=refreshed;
      if(account.connected){advanceName(account);return;}
    }
    if(!live.current)return;
    setCode("");setCopied(false);
    const token=crypto.randomUUID();
    let next:Pending={id:account.id,token,mode};
    if(kind==="codex"){
      if(mode!=="external"){
        if(mode==="cloakbrowser"){
          const [status,prefs]=await Promise.all([api.getCloakBrowserStatus(),api.getAccountWebBrowserPreferences()]);
          if(!isCloakBrowserReadyForAccount(status,prefs,"codex",account.id))throw Error(t("firstRun.cloakNotReady"));
        }
        await api.setAccountWebBrowserPreference("codex",account.id,mode);
      }
      const result=mode==="external"?await api.openAIAccountsStartLogin(account.id,"external",undefined,false):await api.openAIAccountsStartLogin(account.id,"codex",mode,false);
      if(!result.success||!result.loginId||mode==="external"&&!result.authUrl){
        if(result.loginId)await api.openAIAccountsCancelLogin(account.id,result.loginId);
        throw Error(result.message||t("firstRun.authIncomplete"));
      }
      next={...next,ticket:result.loginId,...(result.authUrl?{link:result.authUrl}:{}),...(result.expiresAt?{expiresAt:result.expiresAt}:{})};
    }else if(kind==="grok"){
      next={...next,ticket:await api.startGrokExternalLogin(account.id)};
    }else{
      await api.startAntigravityLogin(account.id,"code");
    }
    if(!live.current){await cancelNative(next);return;}
    updatePending(next);
  });
  useEffect(()=>{
    if(!pending)return;
    const target=pending;let stopped=false;let timer:ReturnType<typeof setTimeout>|undefined;
    const current=()=>!stopped&&live.current&&pendingRef.current?.token===target.token;
    const check=async()=>{
      try{
        const actual=await actualAccount(kind,target.id);
        if(!current())return;
        if(!actual||actual.name!==draftRef.current?.temporaryName)throw Error(t("firstRun.changed"));
        if(actual.connected){advanceName(actual);return;}
        if(target.expiresAt&&Date.now()>=target.expiresAt)throw Error(t("firstRun.authExpired"));
        if(kind==="grok"&&target.ticket){
          const status=await api.getGrokExternalLoginStatus(target.id,target.ticket);
          if(!current())return;
          if(status.state==="failed"||status.state==="cancelled")throw Error(status.state==="failed"?status.message:t("firstRun.authCancelled"));
          if(status.state==="pending"&&status.url&&pendingRef.current?.link!==status.url)updatePending({...target,link:status.url});
        }else if(kind==="antigravity"){
          const status=await api.getAntigravityLoginStatus(target.id);
          if(!current())return;
          if(status.state==="failed"||status.state==="cancelled")throw Error(status.state==="failed"?status.message:t("firstRun.authCancelled"));
          if(status.state==="pending"&&status.authorizationUrl&&pendingRef.current?.link!==status.authorizationUrl)updatePending({...target,link:status.authorizationUrl});
          if(status.state==="idle")throw Error(t("firstRun.authIncomplete"));
        }
        timer=setTimeout(()=>void check(),700);
      }catch(cause){
        if(current()){updatePending(undefined);setError(cause);void cancelNative(target).catch(()=>{});}
      }
    };
    const off=kind==="codex"?api.onCodexOauthLoginResult(result=>{
      if(!current()||result.accountId!==target.id||result.loginId!==target.ticket)return;
      if(!result.success){updatePending(undefined);setError(result.message??t("firstRun.authIncomplete"));}
      else {if(timer)clearTimeout(timer);void check();}
    }):undefined;
    void check();
    return()=>{stopped=true;if(timer)clearTimeout(timer);off?.();};
    // Updating only the displayed authorization URL must not restart polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[pending?.token,api,kind]);
  const back=()=>void run(async()=>{
    if(pendingRef.current){try{await cancelNative(pendingRef.current);}catch(cause){setCancelFailed(true);throw cause;}updatePending(undefined);}
    setCancelFailed(false);
    setCopied(false);setCode("");
    if(phase==="methods"||phase==="name")onBack();
    else if(phase==="browsers")setPhase("methods");
    else if(phase==="cloak")setPhase("browsers");
    else setPhase(mode==="external"?"methods":"browsers");
  });
  const saveName=()=>void run(async()=>{
    const saved=draftRef.current;if(!saved||!name.trim())return;
    const before=await actualAccount(kind,saved.id);
    if(!before?.connected||(before.name!==saved.temporaryName&&before.name!==name.trim()))throw Error(t("firstRun.changed"));
    const desired=name.trim();
    if(before.name!==desired){
      updateDraft({...saved,proposedName:desired});
      if(kind==="codex")await api.openAIAccountsUpdate({accountId:saved.id,name:desired});
      else if(kind==="grok")await api.saveGrokApiKey({id:saved.id,name:desired,authKind:"oauth"});
      else{
        // Renaming an authorized account must keep the exact saved proxy.
        const proxy=await readProxy(before);
        await api.saveAntigravityAccount({id:saved.id,name:desired,proxyMode:proxy.proxyMode,...(proxy.proxyMode==="manual"&&proxy.proxyUrl?{proxyUrl:proxy.proxyUrl}:{})});
      }
      // If the following read fails, this is still the same provisional ID on retry.
      updateDraft({id:saved.id,temporaryName:desired});
    }
    const verified=await actualAccount(kind,saved.id);
    if(!verified?.connected||verified.name!==desired)throw Error(t("firstRun.saveError"));
    if(done.current||!live.current)return;
    done.current=true;updateDraft(undefined);
    onConnected({kind,id:verified.id,name:verified.name,...(verified.version?{version:verified.version}:{})});
  });
  const selectMode=(selected:AuthMode)=>{setMode(selected);setError(undefined);setPhase(selected==="cloakbrowser"?"cloak":"authorize");};
  return <section ref={root} className="first-run-connection-panel" aria-label={label}>
    <button type="button" className="first-run-subpage-back" disabled={busy||checking} onClick={back}><ArrowLeft size={19}/>{t("firstRun.back")}</button>
    <h2>{phase==="name"?t("firstRun.nameAfterAuthorization"):phase==="methods"?t("firstRun.authorizationMethod"):phase==="browsers"?t("firstRun.chooseMoriBrowser"):phase==="cloak"?t("firstRun.cloakTitle"):t("firstRun.authorizeBrand",{name:label})}</h2>
    <p className="first-run-connection-intro">{label}</p>
    {checking?<p className="first-run-hint" role="status">{t("firstRun.loading")}</p>:phase==="methods"?<div className="first-run-access-options">
      <button type="button" className="first-run-access-card" onClick={()=>selectMode("external")}><Globe2 size={24}/><div><strong>{t("firstRun.externalBrowser")}</strong><small>{t("firstRun.externalBrowserDesc")}</small></div><ArrowRight size={18}/></button>
      <button type="button" className="first-run-access-card" onClick={()=>setPhase("browsers")}><Monitor size={24}/><div><strong>{t("firstRun.insideMori")}</strong><small>{t(kind==="codex"?"firstRun.insideMoriDesc":"firstRun.insideMoriIsolationDesc")}</small></div><ArrowRight size={18}/></button>
    </div>:phase==="browsers"?<div className="first-run-access-options">
      {kind==="codex"?<button type="button" className="first-run-access-card" onClick={()=>selectMode("builtin")}><Monitor size={24}/><div><strong>{t("firstRun.useMoriBrowser")}</strong><small>{t("firstRun.useMoriBrowserDesc")}</small></div><ArrowRight size={18}/></button>:null}
      <button type="button" className="first-run-access-card" onClick={()=>selectMode("cloakbrowser")}><ShieldCheck size={24}/><div><strong>{t("firstRun.useCloak")}</strong><small>{t("firstRun.useCloakDesc")}</small></div><ArrowRight size={18}/></button>
    </div>:phase==="cloak"?<div className="first-run-connection-form">
      <p className="first-run-hint">{t("firstRun.cloakDesc")}</p>
      <p role="status">{kind!=="codex"?t("firstRun.cloakOtherSettings"):cloakReady===undefined?t("firstRun.loading"):cloakReady?t("firstRun.cloakReady"):t("firstRun.cloakNotReady")}</p>
      <div className="first-run-connection-actions">
        {cloakReady?<SettingsButton type="button" variant="primary" onClick={()=>setPhase("authorize")}>{t("firstRun.next")}</SettingsButton>:null}
        <SettingsButton type="button" variant="secondary" onClick={()=>onDefer?onDefer():setPhase("browsers")}>{t("firstRun.configureCloakLater")}</SettingsButton>
      </div>
    </div>:phase==="name"?<div className="first-run-connection-form">
      <div className="first-run-auth-success" role="status"><CheckCircle2 size={22}/>{t("firstRun.authorizationComplete")}</div>
      <label className="first-run-connection-field"><span>{t("firstRun.accountName")}</span><SettingsInput value={name} onChange={e=>setName(e.target.value)} autoFocus maxLength={60} disabled={busy} placeholder={label}/></label>
      <SettingsButton type="button" variant="primary" disabled={busy||!name.trim()} onClick={saveName}>{t("common.save")}</SettingsButton>
    </div>:<div className="first-run-connection-form">
      <p className="first-run-hint">{t(mode==="external"?"firstRun.externalAuthorizationHint":"firstRun.insideMoriDesc")}</p>
      <label className="first-run-connection-field">
        <span>{t("firstRun.proxyOptional")}</span>
        <SettingsInput type="password" autoComplete="off" spellCheck={false} value={proxyInput} onChange={e=>setProxyInput(e.target.value)} disabled={busy||!!pending} placeholder="http://127.0.0.1:7890"/>
        <small>{t(mode==="external"?"firstRun.proxyExternalHint":"firstRun.proxyHint")}</small>
      </label>
      {!pending?<SettingsButton type="button" variant="primary" disabled={busy} onClick={start}>{busy?<LoaderCircle className="spinning" size={16}/>:null}{t(mode==="external"?"firstRun.generateAuthorizationLink":"firstRun.startAuthorization")}</SettingsButton>:<div className="first-run-authorization">
        <p className="first-run-auth-pending" role="status"><LoaderCircle size={18} className="spinning"/>{t("firstRun.awaitAuthorization")}</p>
        {pending.link?<><label className="first-run-connection-field"><span>{t("settings.openaiAccounts.externalAuthUrl")}</span><SettingsInput readOnly value={pending.link} onFocus={e=>e.currentTarget.select()}/></label>
          <SettingsButton type="button" variant="primary" disabled={busy} onClick={()=>void run(async()=>{await navigator.clipboard.writeText(pending.link!);setCopied(true);})}><Copy size={16}/>{t(copied?"settings.openaiAccounts.externalCopyDone":"settings.openaiAccounts.externalCopy")}</SettingsButton>
          {kind==="codex"||kind==="antigravity"?<>
            <label className="first-run-connection-field"><span>{t(kind==="codex"?"firstRun.callbackUrl":"firstRun.authorizationCode")}</span><SettingsInput type="password" value={code} autoComplete="off" disabled={busy} onChange={e=>setCode(e.target.value)}/><small>{t(kind==="codex"?"firstRun.callbackHint":"firstRun.authorizationCodeHint")}</small></label>
            <SettingsButton type="button" variant="secondary" disabled={busy||!code.trim()} onClick={()=>void run(async()=>{
              if(kind==="codex"&&pending.ticket)await api.openAIAccountsSubmitLoginCallback(pending.id,pending.ticket,code.trim());
              else if(kind==="antigravity")await api.submitAntigravityLoginCode(pending.id,code.trim());
              setCode("");
            })}>{t("firstRun.submitCode")}</SettingsButton>
          </>:null}</>:null}
      </div>}
      {draft?<p className="first-run-hint">{t("firstRun.provisionalHint")}</p>:null}
    </div>}
    <FirstRunError error={error} secrets={[code,pending?.link??"",proxyInput,...proxySecrets.current]}/>
    {cancelFailed?<SettingsButton type="button" variant="secondary" onClick={onBack}>{t("firstRun.leaveAuthorization")}</SettingsButton>:null}
  </section>;
}
