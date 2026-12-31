import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AntigravityModelCatalog, ModelRef, ModelSettingsSnapshot, CommitModelOptionView } from "../shared/ipc";
import type { MoriAssistantSnapshot, MoriAssistantSettings } from "../shared/mori-assistant";
import { type QuotaPoolsState } from "../shared/quota-pool";
import { DEFAULT_RECOMMENDED_ACCOUNT_POLICY, type RecommendedAccountPolicy } from "../shared/recommended-accounts";
import { isCodexLoginProvider, supportsMainModelProvider } from "../shared/codex-login-subagent-policy";
import { coreIconSrc } from "./SidebarCoreSelector";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import { RecommendedAccountsEditor } from "./RecommendedAccountsEditor";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { FirstRunError, type FirstRunConnectedAccount } from "./FirstRunAccountConnection";
import { FirstRunAccessFlow } from "./FirstRunAccessFlow";
import { assistantModelRef, assistantConversationModelPatch } from "./mori-assistant-model";

type CodexConnectionMode = "login" | "oauth" | "api";
const EMPTY_PROVIDER_IDS: ReadonlySet<string> = new Set();
export const FIRST_RUN_HARNESSES = ["codex", "pi", "claude", "grok", "antigravity"] as const;
export type FirstRunHarness = typeof FIRST_RUN_HARNESSES[number] | "recommended";
export const FIRST_RUN_HARNESS_NAMES: Record<FirstRunHarness, string> = { codex: "Codex", pi: "Pi", claude: "Claude Code", grok: "Grok", antigravity: "Antigravity", recommended: "" };
export const firstRunHarnessIcon = (id: Exclude<FirstRunHarness,"recommended">) => coreIconSrc(id === "grok" || id === "antigravity" ? "acp" : id, id === "antigravity" ? "antigravity" : undefined);
export type FirstRunRoute = { harness: FirstRunHarness; model?: ModelRef; accountId?: string; accountVersion?: string; acpModelId?: string; thinkingLevel?: string; recommendedAccounts?: RecommendedAccountPolicy };
const emptyRoute = (harness:FirstRunHarness):FirstRunRoute=>({harness});
export function assistantInitialRoute(settings:MoriAssistantSettings, snapshot:MoriAssistantSnapshot):FirstRunRoute {
  if(settings.accountMode === "recommended") return {harness:"recommended",recommendedAccounts:settings.recommendedAccounts};
  if(settings.agent === "grok") return {harness:"grok",accountId:settings.grokAccountId,accountVersion:settings.grokVersion,acpModelId:settings.grokModel};
  if(settings.agent === "antigravity") return {harness:"antigravity",accountId:settings.agyAccountId,accountVersion:settings.agyGeneration,acpModelId:settings.agyModel};
  if(settings.modelSource === "chatgpt" && !settings.accountIds.some(id=>snapshot.accounts.some(a=>a.id===id&&a.isLoggedIn))) return emptyRoute(settings.agent);
  if(settings.modelSource === "custom" && !snapshot.customProviders.some(p=>p.id===settings.providerId&&p.models.some(m=>m.id===settings.model||m.candidateModelId===settings.model))) return emptyRoute(settings.agent);
  return {harness:settings.agent,model:assistantModelRef(settings,settings.accountIds.find(id=>snapshot.accounts.some(a=>a.id===id&&a.isLoggedIn)),snapshot.customProviders)};
}
export function assistantRoutePatch(route:FirstRunRoute,latest:MoriAssistantSnapshot):Partial<MoriAssistantSettings> {
  if(route.harness==="recommended") return {accountMode:"recommended",...(route.recommendedAccounts?{recommendedAccounts:route.recommendedAccounts}:{})};
  if(route.harness==="grok") return {accountMode:"manual",agent:"grok",grokAccountId:route.accountId??"",grokVersion:route.accountVersion??"",grokModel:route.acpModelId??""};
  if(route.harness==="antigravity") return {accountMode:"manual",agent:"antigravity",agyAccountId:route.accountId??"",agyGeneration:route.accountVersion??"",agyModel:route.acpModelId??""};
  if(!route.model) throw Error("No model selected");
  return assistantConversationModelPatch(route.harness,route.model,latest.settings,latest.customProviders);
}

type Facts = {
  modelSettings: ModelSettingsSnapshot;
  candidates:CommitModelOptionView[];
  login: Awaited<ReturnType<NonNullable<Window["eco"]>["openAIAccountsList"]>>;
  oauth: Awaited<ReturnType<NonNullable<Window["eco"]>["chatGptSubscriptionAccountsList"]>>;
  grok: Awaited<ReturnType<NonNullable<Window["eco"]>["listGrokApiKeys"]>>;
  agy: Awaited<ReturnType<NonNullable<Window["eco"]>["listAntigravityAccounts"]>>;
  pools?: QuotaPoolsState;
  assistant?: MoriAssistantSnapshot;
};
const grokAvailable = (a:Facts["grok"][number])=>a.enabled&&(a.oauthExpiresAt===undefined?!!a.apiKeyPreview:a.oauthExpiresAt>Date.now());
const agyAvailable = (a:Facts["agy"][number])=>a.connected&&!!a.loginGeneration;
const oauthAvailable = (a:Facts["oauth"][number])=>a.enabled&&a.hasCredentials&&a.status==="ready";
const recommendedAvailable = (f:Facts,policy?:RecommendedAccountPolicy)=>Boolean((policy??f.assistant?.settings.recommendedAccounts)?.providers.some(({provider})=>{
  const ids=f.pools?.[provider].ids??[];
  if(provider==="codex")return f.login.some(a=>a.isLoggedIn&&ids.includes(a.id));
  if(provider==="grok")return f.grok.some(a=>grokAvailable(a)&&ids.includes(a.id));
  return f.agy.some(a=>agyAvailable(a)&&ids.includes(a.id));
}));
async function getFacts(assistantId?:string):Promise<Facts> {
  const api=window.eco;if(!api)throw Error("Desktop API unavailable");
  // All are existing local configuration/read endpoints. Never log in, query quotas,
  // start a model or contact a channel simply because the guide opens.
  const [modelSettings,candidateCatalog,login,oauth,grok,agy,pools,assistant]=await Promise.all([
    api.getModelSettings(),api.listGitCommitModelOptions({includePricing:false}),api.openAIAccountsList(),api.chatGptSubscriptionAccountsList(),api.listGrokApiKeys(),api.listAntigravityAccounts(),
    assistantId?api.readQuotaPools():Promise.resolve(undefined),assistantId?api.moriAssistantSnapshot(undefined,false,assistantId):Promise.resolve(undefined),
  ]);
  return {modelSettings,candidates:candidateCatalog.options,login,oauth,grok,agy,...(pools?{pools}:{}),...(assistant?{assistant}:{})};
}
export function isStandardRouteReady(route:FirstRunRoute,f:Facts):boolean {
  const model=route.model;if(!model?.modelId.trim())return false;
  if(model.providerId==="openai"&&isCodexLoginProvider(model.providerId,f.modelSettings.providers))return route.harness==="codex"&&f.login.some(a=>a.id===model.accountId&&a.isLoggedIn);
  if(model.providerId==="eco-coding-chatgpt")return !f.assistant&&f.oauth.some(a=>a.accountId===model.accountId&&oauthAvailable(a));
  if(!supportsMainModelProvider(route.harness,model.providerId,id=>isCodexLoginProvider(id,f.modelSettings.providers)))return false;
  if(!f.modelSettings.providers.some(p=>p.id===model.providerId&&p.enabled&&!p.credentialError)||!model.candidateModelId||!f.candidates.some(c=>c.candidateModelId===model.candidateModelId&&c.providerId===model.providerId&&c.modelId===model.modelId))return false;
  // An assistant may only use its actual candidate set, not every global provider.
  return !f.assistant||f.assistant.customProviders.some(p=>p.id===model.providerId&&p.models.some(m=>m.candidateModelId===model.candidateModelId&&(!m.modelId||m.modelId===model.modelId)));
}
/** The existing model picker supplies the actual authorized candidate ID / account
 * and reasoning choices. Nothing here fabricates a model or a connected account. */
export function FirstRunModelChoice({route,onRoute,onReady,assistantId,onModelSettingsChange,disabled=false,onConnectionOpenChange,onModelPageChange}:{
  route:FirstRunRoute;onRoute:(route:FirstRunRoute)=>void;onReady:(ready:boolean)=>void;assistantId?:string;onModelSettingsChange?:(settings:ModelSettingsSnapshot)=>void;disabled?:boolean;onConnectionOpenChange?:(open:boolean)=>void;onModelPageChange?:(modelPage:boolean)=>void;
}) {
  const {t}=useTranslation();
  const anchor=useRef<HTMLDivElement>(null);
  const [f,setFacts]=useState<Facts>();const [error,setError]=useState<unknown>();const [reading,setReading]=useState(false);
  const [revision,bump]=useState(0);
  const [showModels,setShowModels]=useState(false),[insideConnection,setInsideConnection]=useState(false);
  const [fromModel,setFromModel]=useState(false),[initialAccessMode,setInitialAccessMode]=useState<"subscription"|"api">();
  const [codexModeChoice,setCodexModeChoice]=useState<CodexConnectionMode>();
  const [pickedCodexAccount,setPickedCodexAccount]=useState<{login?:string;oauth?:string}>({});
  const [connectedAccount,setConnectedAccount]=useState<FirstRunConnectedAccount>();
  const [catalog,setCatalog]=useState<{key:string;models:Array<{id:string;displayName:string}>;agy?:AntigravityModelCatalog}>();
  const [loadingModels,setLoadingModels]=useState(false);const [catalogError,setCatalogError]=useState<unknown>();
  const [think,setThink]=useState<{key:string;catalog:AntigravityModelCatalog}>();
  const api=window.eco;
  useEffect(()=>{let current=true;setReading(true);setError(undefined);setFacts(undefined);void getFacts(assistantId).then(next=>{if(current)setFacts(next);}).catch(e=>{if(current)setError(e);}).finally(()=>{if(current)setReading(false);});return()=>{current=false;};},[assistantId,revision]);
  const selectHarness=(harness:FirstRunHarness)=>{
    if(harness===route.harness)return;
    if(connectedAccount?.kind==="provider"&&route.model&&(["codex","pi","claude"] as FirstRunHarness[]).includes(harness)){
      onRoute({harness,model:route.model});return;
    }
    onRoute(emptyRoute(harness));setConnectedAccount(undefined);
  };
  const isAcp=route.harness==="grok"||route.harness==="antigravity";
  const isProviderOnly=route.harness==="pi"||route.harness==="claude";
  const isCodex=route.harness==="codex";
  const accounts=route.harness==="grok"?f?.grok.filter(grokAvailable).map(a=>({id:a.id,name:a.name,version:a.updatedAt}))??[]
    :route.harness==="antigravity"?f?.agy.filter(agyAvailable).map(a=>({id:a.id,name:a.name,version:a.loginGeneration??""}))??[]:[];
  const account=accounts.find(a=>a.id===route.accountId&&a.version===route.accountVersion);
  const key=account?`${route.harness}:${account.id}:${account.version}`:"";
  useEffect(()=>{let live=true;setCatalog(undefined);setCatalogError(undefined);setLoadingModels(false);if(!api||!key||!account)return;
    setLoadingModels(true);const promise=route.harness==="grok"?api.listGrokModels(account.id).then(models=>({key,models})):api.listAntigravityModels(account.id).then(agy=>({key,models:agy.models,agy}));
    void promise.then(value=>{if(live)setCatalog(value);}).catch(e=>{if(live)setCatalogError(e);}).finally(()=>{if(live)setLoadingModels(false);});return()=>{live=false;};
  },[api,key,revision]); // exact account generation changes invalidate its catalog
  const activeCatalog=catalog?.key===key?catalog:undefined;
  const chosenAcp=activeCatalog?.models.some(m=>m.id===route.acpModelId);
  const thinkingKey=!assistantId&&route.harness==="antigravity"&&key&&chosenAcp?`${key}:${route.acpModelId}`:"";
  useEffect(()=>{let live=true;setThink(undefined);if(!api||!thinkingKey||!account)return;
    void api.listAntigravityModels(account.id,route.acpModelId).then(c=>{if(live)setThink({key:thinkingKey,catalog:c});}).catch(e=>{if(live)setCatalogError(e);});return()=>{live=false;};},[api,thinkingKey,revision]);
  const thinking=think?.key===thinkingKey?think?.catalog:undefined;
  const recommendedPolicy=route.recommendedAccounts??f?.assistant?.settings.recommendedAccounts??DEFAULT_RECOMMENDED_ACCOUNT_POLICY;
  const recommendedReady=f&&recommendedAvailable(f,route.recommendedAccounts);
  const ready=!!f&&showModels&&!reading&&(route.harness==="recommended"?recommendedReady:isAcp?!!account&&Boolean(chosenAcp)&&(!thinking?.thinkingLevels.length||!route.thinkingLevel||thinking.thinkingLevels.some(l=>l.value===route.thinkingLevel)):isStandardRouteReady(route,f));
  useEffect(()=>{onReady(ready===true);return()=>onReady(false);},[ready,onReady]);
  const providerIds=useMemo(()=>new Set(f?.modelSettings.providers.filter(p=>p.enabled&&!p.credentialError&&supportsMainModelProvider(route.harness,p.id,id=>isCodexLoginProvider(id,f.modelSettings.providers))).filter(p=>!assistantId||f.assistant?.customProviders.some(a=>a.id===p.id)).map(p=>p.id)??[]),[f,route.harness,assistantId]);
  const candidateIds=useMemo(()=>f?.assistant?new Set(f.assistant.customProviders.flatMap(p=>p.models.flatMap(m=>m.candidateModelId?[m.candidateModelId]:[]))):undefined,[f?.assistant]);
  const candidateLabels=useMemo(()=>f?.assistant?new Map(f.assistant.customProviders.flatMap(p=>p.models.flatMap(m=>m.candidateModelId?[[m.candidateModelId,m.label] as const]:[]))):undefined,[f?.assistant]);
  const apiProviderIds=useMemo(()=>new Set(f?.modelSettings.providers.filter(p=>p.enabled&&!p.credentialError&&p.id!=="eco-coding-chatgpt"&&!isCodexLoginProvider(p.id,f.modelSettings.providers)&&supportsMainModelProvider(route.harness,p.id,id=>isCodexLoginProvider(id,f.modelSettings.providers))).filter(p=>!assistantId||f.assistant?.customProviders.some(a=>a.id===p.id)).map(p=>p.id)??[]),[f,route.harness,assistantId]);
  const codexLoginAccounts=useMemo(()=>f?.login.filter(a=>a.isLoggedIn)??[],[f]);
  const codexOAuthAccounts=useMemo(()=>!assistantId?f?.oauth.filter(oauthAvailable)??[]:[],[f,assistantId]);
  const routeCodexMode:CodexConnectionMode|undefined=route.harness==="codex"&&route.model&&f
    ?(isCodexLoginProvider(route.model.providerId,f.modelSettings.providers)?"login":route.model.providerId==="eco-coding-chatgpt"?"oauth":"api")
    :undefined;
  const codexMode:CodexConnectionMode=routeCodexMode??(codexModeChoice&&(assistantId?codexModeChoice!=="oauth":true)?codexModeChoice:undefined)
    ??(connectedAccount?.kind==="codex"?"login":connectedAccount?.kind==="provider"?"api"
      :codexLoginAccounts.length>0?"login":codexOAuthAccounts.length>0?"oauth":apiProviderIds.size>0?"api":"login");
  const selectCodexMode=(mode:CodexConnectionMode)=>{
    setCodexModeChoice(mode);
    if(route.model&&routeCodexMode&&routeCodexMode!==mode){
      onRoute(emptyRoute("codex"));
    }
  };
  const selectedCodexLoginAccount=codexLoginAccounts.find(a=>a.id===(routeCodexMode==="login"?route.model?.accountId:pickedCodexAccount.login))
    ??(connectedAccount?.kind==="codex"?codexLoginAccounts.find(a=>a.id===connectedAccount.id):undefined)
    ??codexLoginAccounts[0];
  const selectedCodexOAuthAccount=codexOAuthAccounts.find(a=>a.accountId===(routeCodexMode==="oauth"?route.model?.accountId:pickedCodexAccount.oauth))
    ??codexOAuthAccounts[0];
  const codexModeAccounts=codexMode==="login"?codexLoginAccounts.map(a=>({id:a.id,name:a.name})):codexMode==="oauth"?codexOAuthAccounts.map(a=>({id:a.accountId,name:a.displayName})):[];
  const selectedCodexAccountId=codexMode==="login"?selectedCodexLoginAccount?.id??"":codexMode==="oauth"?selectedCodexOAuthAccount?.accountId??"":"";
  useEffect(()=>{onModelPageChange?.(showModels);return()=>onModelPageChange?.(false);},[showModels,onModelPageChange]);
  useEffect(()=>{onConnectionOpenChange?.(!showModels&&(insideConnection||fromModel));return()=>onConnectionOpenChange?.(false);},[showModels,insideConnection,fromModel,onConnectionOpenChange]);
  const openConnection=(mode?:"subscription"|"api")=>{setFromModel(true);setInitialAccessMode(mode);setShowModels(false);onReady(false);};
  const closeConnection=()=>{setInsideConnection(false);setInitialAccessMode(undefined);setShowModels(true);bump(n=>n+1);};
  const connectionComplete=(result:FirstRunConnectedAccount)=>{
    setConnectedAccount(result);
    if(result.kind==="provider"&&result.candidate){
      const harness=result.candidate.apiCompat==="anthropic"?"claude":result.candidate.apiCompat==="openai_chat_completions"?"pi":"codex";
      onRoute({harness,model:{providerId:result.candidate.providerId,modelId:result.candidate.modelId,candidateModelId:result.candidate.id}});
    }else if(result.kind==="grok"||result.kind==="antigravity"){
      onRoute({harness:result.kind,accountId:result.id,...(result.version?{accountVersion:result.version}:{})});
    }else if(result.kind==="codex")onRoute(emptyRoute("codex"));
    if(api&&onModelSettingsChange)void api.getModelSettings().then(onModelSettingsChange).catch(setError);
    closeConnection();
  };
  const existingAvailable=!!f&&(f.login.some(a=>a.isLoggedIn)||(!assistantId&&f.oauth.some(oauthAvailable))||f.grok.some(grokAvailable)||f.agy.some(agyAvailable)||f.candidates.some(c=>!!c.candidateModelId&&f.modelSettings.providers.some(p=>p.id===c.providerId&&p.enabled&&!p.credentialError)&&(!f.assistant||f.assistant.customProviders.some(p=>p.id===c.providerId&&p.models.some(m=>m.candidateModelId===c.candidateModelId)))));
  const harnessAllowed=(h:FirstRunHarness)=>!connectedAccount||connectedAccount.kind==="provider"?(connectedAccount? h==="codex"||h==="pi"||h==="claude":true):h===connectedAccount.kind;
  const chosenLabel=route.model?.providerId==="openai"?f?.login.find(a=>a.id===route.model?.accountId&&a.isLoggedIn)?.name:route.model?.providerId==="eco-coding-chatgpt"?f?.oauth.find(a=>a.accountId===route.model?.accountId&&oauthAvailable(a))?.displayName:f?.modelSettings.providers.find(p=>p.id===route.model?.providerId&&p.enabled&&!p.credentialError)?.name;
  const newAccountLabel=connectedAccount&&f?f.login.find(a=>a.id===connectedAccount.id&&a.isLoggedIn)?.name??f.oauth.find(a=>a.accountId===connectedAccount.id&&oauthAvailable(a))?.displayName??f.grok.find(a=>a.id===connectedAccount.id&&grokAvailable(a))?.name??f.agy.find(a=>a.id===connectedAccount.id&&agyAvailable(a))?.name??f.modelSettings.providers.find(p=>p.id===connectedAccount.id&&p.enabled&&!p.credentialError)?.name:undefined;
  const currentAccountLabel=account?.name??chosenLabel??newAccountLabel;
  if(!showModels)return <><FirstRunAccessFlow {...(initialAccessMode?{initialMode:initialAccessMode}:{})}
    defaultProtocol={route.harness==="claude"?"anthropic":route.harness==="codex"?"openai_responses":"openai_chat_completions"}
    existingAvailable={existingAvailable} onShowExisting={()=>{setConnectedAccount(undefined);closeConnection();}} onModeChange={setInsideConnection}
    homeBack={fromModel} onBack={()=>{if(fromModel)closeConnection();}} onConnected={connectionComplete}/>
    {!insideConnection&&error?<><FirstRunError error={error}/><SettingsButton variant="ghost" type="button" onClick={()=>bump(n=>n+1)}>{t("firstRun.refresh")}</SettingsButton></>:null}</>;
  return <div className="first-run-model-choice">
    <span className="first-run-label">Harness</span>
    <div className="first-run-choice-list first-run-harness-list" role="group" aria-label="Harness">
      {([...(assistantId?["recommended" as const]:[]),...FIRST_RUN_HARNESSES]).map(harness=><button key={harness} type="button" className="first-run-choice" aria-pressed={route.harness===harness} disabled={disabled||!harnessAllowed(harness)} onClick={()=>selectHarness(harness)}>
        {harness==="recommended"?<Bot size={19} aria-hidden/>:<img src={firstRunHarnessIcon(harness)} alt=""/>}
        <strong>{harness==="recommended"?t("moriUi.assistant.recommendedLabel"):FIRST_RUN_HARNESS_NAMES[harness]}</strong><small>{t(`firstRun.${harness}Desc`)}</small><span className="first-run-radio">{route.harness===harness&&<Check size={12} aria-hidden/>}</span>
      </button>)}
    </div>
    {isCodex?<>
      <span className="first-run-label">{t("firstRun.connection")}</span>
      <div className="first-run-connection-mode" role="group" aria-label={t("firstRun.connection")}>
        {(["login",...(!assistantId?["oauth" as const]:[]),"api"] as const).map(mode=><button key={mode} type="button" aria-pressed={codexMode===mode} disabled={disabled} onClick={()=>selectCodexMode(mode)}>
          {mode==="login"?t("firstRun.codexLoginMode"):mode==="oauth"?t("firstRun.oauth"):t("firstRun.apiMode")}
        </button>)}
      </div>
    </>:null}
    {route.harness==="recommended"?<div className="first-run-recommended-panel">
      <RecommendedAccountsEditor
        value={recommendedPolicy}
        disabled={disabled||!f}
        onChange={recommendedAccounts=>onRoute({...route,harness:"recommended",recommendedAccounts})}
        onPoolDialogClose={()=>bump(n=>n+1)}
      />
    </div>:<div className="first-run-fields">
      {isCodex?codexMode==="api"?<div className="first-run-row"><span>{t("firstRun.model")}</span><div ref={anchor} className="first-run-model-anchor"><ComposerMainModelPicker key={`codex:api:${revision}`} anchorRef={anchor} coreKind="codex" model={routeCodexMode==="api"?route.model:undefined} purpose={assistantId?"assistant":"main"}
        allowedCustomProviderIds={apiProviderIds} assistantCandidateIds={candidateIds} assistantCandidateLabels={candidateLabels} allowLogin={false} includeOAuth={false} panelZIndex={10010} disabled={disabled||!f} onSelect={model=>onRoute({harness:"codex",model})}
        emptyLabel={t("firstRun.chooseModel")} addProviderInListLabel={t("firstRun.providerShort")} addProviderInListAriaLabel={t("firstRun.addProvider")} onAddProvider={()=>openConnection("api")}/></div></div>
        :codexModeAccounts.length===0?<div className="first-run-row"><span>{t("firstRun.account")}</span><div className="first-run-account-state"><small>{t("firstRun.notConnected")}</small><SettingsButton type="button" disabled={!f||disabled} variant="secondary" onClick={()=>openConnection("subscription")}>{t("firstRun.addAccount")}<ChevronRight size={13}/></SettingsButton></div></div>
        :<>
          <div className="first-run-row"><span>{t("firstRun.account")}</span><div className="first-run-account-select-wrap">
            <SettingsSelect aria-label={t("firstRun.chooseAccount")} value={selectedCodexAccountId} disabled={disabled} onChange={e=>{const nextId=e.target.value;setPickedCodexAccount(prev=>codexMode==="login"?{...prev,login:nextId}:{...prev,oauth:nextId});if(route.model&&routeCodexMode===codexMode&&route.model.accountId!==nextId)onRoute(emptyRoute("codex"));}}>
              {codexModeAccounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </SettingsSelect>
            <SettingsButton type="button" disabled={!f||disabled} variant="secondary" onClick={()=>openConnection("subscription")}>{t("firstRun.addAccount")}<ChevronRight size={13}/></SettingsButton>
          </div></div>
          <div className="first-run-row"><span>{t("firstRun.model")}</span><div ref={anchor} className="first-run-model-anchor"><ComposerMainModelPicker key={`codex:${codexMode}:${selectedCodexAccountId}:${revision}`} anchorRef={anchor} coreKind="codex" model={routeCodexMode===codexMode?route.model:undefined} purpose={assistantId?"assistant":"main"}
            allowedCustomProviderIds={EMPTY_PROVIDER_IDS} allowLogin={codexMode==="login"} includeOAuth={!assistantId&&codexMode==="oauth"} panelZIndex={10010} disabled={disabled||!f} onSelect={model=>onRoute({harness:"codex",model})}
            emptyLabel={t("firstRun.chooseModel")} initialLoginAccountId={codexMode==="login"?selectedCodexLoginAccount?.id:undefined} initialOAuthAccountId={codexMode==="oauth"?selectedCodexOAuthAccount?.accountId:undefined}/></div></div>
        </>:<>
      {!isProviderOnly?<div className="first-run-row"><span>{t("firstRun.account")}</span><div className="first-run-account-state"><small>{currentAccountLabel??t("firstRun.noModel")}</small><SettingsButton type="button" disabled={!f||disabled} variant="secondary" onClick={()=>openConnection()}>{t("firstRun.addAccount")}<ChevronRight size={13}/></SettingsButton></div></div>:null}
      {isAcp?<>
        <label className="first-run-row"><span>{t("firstRun.chooseAccount")}</span><SettingsSelect value={account?.id??""} disabled={disabled||!accounts.length} onChange={e=>{const a=accounts.find(a=>a.id===e.target.value);onRoute(a?{harness:route.harness,accountId:a.id,accountVersion:a.version}:emptyRoute(route.harness));}}><option value="">{t("firstRun.chooseAccount")}</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</SettingsSelect></label>
        <label className="first-run-row"><span>{t("firstRun.model")}</span><SettingsSelect value={chosenAcp?route.acpModelId:""} disabled={disabled||!activeCatalog||loadingModels} onChange={e=>{const {thinkingLevel:_old,...base}=route;onRoute({...base,acpModelId:e.target.value});}}><option value="">{loadingModels?t("firstRun.loading"):t("firstRun.chooseModel")}</option>{activeCatalog?.models.map(m=><option key={m.id} value={m.id}>{m.displayName}</option>)}</SettingsSelect></label>
        {!assistantId&&thinking?.thinkingLevels.length?<label className="first-run-row"><span>{t("firstRun.effort")}</span><SettingsSelect value={route.thinkingLevel??thinking.currentThinkingLevel??""} disabled={disabled} onChange={e=>onRoute({...route,thinkingLevel:e.target.value})}><option value="">{t("common.default")}</option>{thinking.thinkingLevels.map(l=><option key={l.value} value={l.value}>{l.label}</option>)}</SettingsSelect></label>:null}
      </>:<div className="first-run-row"><span>{t("firstRun.model")}</span><div ref={anchor} className="first-run-model-anchor"><ComposerMainModelPicker key={route.harness+":"+revision} anchorRef={anchor} coreKind={route.harness} model={route.model} purpose={assistantId?"assistant":"main"}
        allowedCustomProviderIds={providerIds} assistantCandidateIds={candidateIds} assistantCandidateLabels={candidateLabels} includeOAuth={!assistantId} panelZIndex={10010} disabled={disabled||!f} onSelect={model=>onRoute({harness:route.harness,model})}
        emptyLabel={t("firstRun.chooseModel")} addProviderInListLabel={isProviderOnly?t("firstRun.providerShort"):undefined} addProviderInListAriaLabel={isProviderOnly?t("firstRun.addProvider"):undefined} onAddProvider={()=>openConnection("api")} initialLoginAccountId={connectedAccount?.kind==="codex"?connectedAccount.id:undefined}/></div></div>}
      </>}
    </div>}
    {reading?<p role="status" className="first-run-hint">{t("firstRun.loading")}</p>:<p role="status" className="first-run-hint">{route.harness==="recommended"?t(ready?"firstRun.recommendedReady":"firstRun.recommendedMissing"):t(ready?"firstRun.configured":isProviderOnly||(isCodex&&codexMode==="api")?"firstRun.providerUnavailable":"firstRun.unavailable")}</p>}
    <FirstRunError error={error??catalogError}/>
    <SettingsButton type="button" variant="ghost" disabled={disabled||reading} onClick={()=>bump(n=>n+1)}>{t("firstRun.refresh")}</SettingsButton>
  </div>;
}

/** Revalidate on Continue against fresh local config and the exact catalog row.
 * This is configuration readiness, not a live inference test. */
export async function validateFirstRunRoute(route:FirstRunRoute,assistantId?:string):Promise<boolean>{
  const f=await getFacts(assistantId),api=window.eco!;
  if(route.harness==="recommended")return recommendedAvailable(f,route.recommendedAccounts);
  if(route.harness==="grok"){
    if(!f.grok.some(a=>a.id===route.accountId&&a.updatedAt===route.accountVersion&&grokAvailable(a)))return false;
    return (await api.listGrokModels(route.accountId)).some(m=>m.id===route.acpModelId);
  }
  if(route.harness==="antigravity"){
    if(!route.accountId||!f.agy.some(a=>a.id===route.accountId&&a.loginGeneration===route.accountVersion&&agyAvailable(a)))return false;
    const catalog=await api.listAntigravityModels(route.accountId,route.acpModelId);
    return catalog.models.some(m=>m.id===route.acpModelId)&&(!route.thinkingLevel||catalog.thinkingLevels.some(l=>l.value===route.thinkingLevel));
  }
  if(!isStandardRouteReady(route,f)||!route.model)return false;
  const model=route.model;
  if(model.providerId==="openai"&&isCodexLoginProvider(model.providerId,f.modelSettings.providers)){
    const catalog=await api.getCodexModelCatalog();return catalog.models.some(m=>m.modelId===model.modelId&&!m.hidden&&(!model.thinkingEffort||m.reasoningEfforts.includes(model.thinkingEffort)));
  }
  if(model.providerId==="eco-coding-chatgpt"&&model.accountId)return (await api.chatGptSubscriptionAccountModelsList(model.accountId)).some(m=>m.id===model.modelId);
  return (await api.listCandidateModels(model.providerId)).some(m=>m.id===model.candidateModelId&&m.providerId===model.providerId&&m.modelId===model.modelId);
}
