import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, MessageCircle } from "lucide-react";
import {
  matchPersonalPersonaPresetId,
  PERSONAL_ASSISTANT_PERSONA_PRESETS,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
} from "../shared/mori-assistant";
import type { OperatorSnapshot } from "../shared/im-operator";
import { PERSONAL_ASSISTANT_ID,defaultFeishuChannelIdForAssistant } from "../shared/mori-assistants";
import { defaultBuiltinMascotForAssistant } from "../shared/mori-avatar";
import { MoriGazePortrait } from "./MoriAssistantDock";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { FirstRunError } from "./FirstRunAccountConnection";
import { FirstRunActions,FirstRunHeading } from "./MoriFirstRun";
import { assistantInitialRoute,assistantRoutePatch,FirstRunModelChoice,validateFirstRunRoute,type FirstRunRoute } from "./FirstRunModelChoice";
import { SettingsButton,SettingsInput,SettingsSelect,SettingsTextarea } from "./components/SettingsControls";
import { MoriOperatorFeishuSettings,type FeishuSettingsHandle } from "./MoriOperatorFeishuSettings";
import { MoriWechatConnectionSettings } from "./MoriWechatConnectionSettings";

type Identity = Pick<MoriAssistantSettings,"name"|"avatar"|"roleTitle"|"roleDescription"|"instructions">;
const identity=(s:MoriAssistantSettings):Identity=>({name:s.name,avatar:s.avatar,roleTitle:s.roleTitle,roleDescription:s.roleDescription,instructions:s.instructions});
export interface MoriPersonalSetupWizardProps {
  assistantSnapshot: MoriAssistantSnapshot;
  operatorSnapshot?: OperatorSnapshot|undefined;
  onReloadAll:()=>Promise<void>;
  onClose:()=>void;
  onFormState?:(state:{dirty:boolean;saving:boolean})=>void;
  initialStep?:number;
}
/** Optional, local personal-assistant guide. It edits the existing personal
 * profile; it never creates an assistant or grants any new channel/project permission. */
export function MoriPersonalSetupWizard({assistantSnapshot,operatorSnapshot,onReloadAll,onClose,onFormState,initialStep}:MoriPersonalSetupWizardProps){
  const {t}=useTranslation();
  const [initialBase,setInitialBase]=useState(()=>identity(assistantSnapshot.settings));
  const [form,setForm]=useState<Identity>(()=>identity(assistantSnapshot.settings));
  const [route,setRoute]=useState<FirstRunRoute>(()=>assistantInitialRoute(assistantSnapshot.settings,assistantSnapshot));
  const [step,setStep]=useState(initialStep??0),[ready,setReady]=useState(false),[routeSaved,setRouteSaved]=useState(false);
  const [busy,setBusy]=useState(false),[avatarBusy,setAvatarBusy]=useState(false),[connectionOpen,setConnectionOpen]=useState(false),[modelPage,setModelPage]=useState(false),[error,setError]=useState<unknown>();
  const [channel,setChannel]=useState<"feishu"|"wechat">();
  const bodyRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(bodyRef.current)bodyRef.current.scrollTop=0;},[step,channel,connectionOpen]);
  const [feishuState,setFeishuState]=useState({canSave:false,saving:false});const feishu=useRef<FeishuSettingsHandle>(null);
  const [wechatEnabled,setWechatEnabled]=useState(assistantSnapshot.settings.wechatEnabled);
  const api=window.eco!;
  const dirty=JSON.stringify(form)!==JSON.stringify(initialBase)||step>0&&!routeSaved||feishuState.canSave||wechatEnabled!==assistantSnapshot.settings.wechatEnabled;
  useEffect(()=>{onFormState?.({dirty,saving:busy||avatarBusy||feishuState.saving||connectionOpen});return()=>onFormState?.({dirty:false,saving:false});},[dirty,busy,avatarBusy,feishuState.saving,connectionOpen,onFormState]);
  const perform=async(action:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError(undefined);try{await action();}catch(e){setError(e);}finally{setBusy(false);}};
  const patch=<K extends keyof Identity>(key:K,value:Identity[K])=>setForm(current=>({...current,[key]:value}));
  const save=async(withRoute:boolean)=>{
    if(withRoute&&!await validateFirstRunRoute(route,PERSONAL_ASSISTANT_ID))throw Error(t("firstRun.unavailable"));
    const latest=await api.moriAssistantSnapshot(undefined,false,PERSONAL_ASSISTANT_ID);
    if(latest.assistantId&&latest.assistantId!==PERSONAL_ASSISTANT_ID)throw Error(t("firstRun.changed"));
    if(!form.name.trim())throw Error(t("firstRun.name"));
    const diff:Partial<Identity>={};
    for(const key of Object.keys(form) as (keyof Identity)[]){
      if(JSON.stringify(form[key])===JSON.stringify(initialBase[key]))continue;
      if(JSON.stringify(latest.settings[key])!==JSON.stringify(initialBase[key])&&JSON.stringify(latest.settings[key])!==JSON.stringify(form[key]))throw Error(t("firstRun.changed"));
      Object.assign(diff,{[key]:form[key]});
    }
    const next={...latest.settings,...diff,...(withRoute?{...assistantRoutePatch(route,latest),enabled:true}:{})};
    const saved=JSON.stringify(next)===JSON.stringify(latest.settings)?latest:await api.moriAssistantSaveSettings(next,PERSONAL_ASSISTANT_ID);
    if(withRoute&&!saved.settings.enabled)throw Error(t("firstRun.saveError"));
    setInitialBase(identity(saved.settings));setForm(identity(saved.settings));setWechatEnabled(saved.settings.wechatEnabled);
    await onReloadAll();if(withRoute)setRouteSaved(true);
  };
  const exit=async(outcome:"completed"|"skipped")=>{await api.finishFirstRun("assistant",outcome);onClose();};
  const skip=()=>void perform(()=>exit("skipped"));
  const selectChannel=(next:"feishu"|"wechat")=>{setChannel(next);setError(undefined);};
  const returnChannel=()=>{
    if(channel==="feishu"&&feishuState.canSave||channel==="wechat"&&wechatEnabled!==assistantSnapshot.settings.wechatEnabled)return;
    setChannel(undefined);setError(undefined);
  };
  const feishuConnected=operatorSnapshot?.channels.find(c=>c.id===defaultFeishuChannelIdForAssistant(PERSONAL_ASSISTANT_ID))?.status==="connected";
  const wechatConnected=assistantSnapshot.wechat.status==="connected";
  const bindWechat=()=>void perform(async()=>{
    const latest=await api.moriAssistantSnapshot(undefined,false,PERSONAL_ASSISTANT_ID);
    if(!latest.settings.enabled||!wechatEnabled)throw Error(t("firstRun.notEnabled"));
    if(latest.settings.wechatEnabled!==wechatEnabled)await api.moriAssistantSaveSettings({...latest.settings,wechatEnabled},PERSONAL_ASSISTANT_ID);
    await api.moriAssistantBindWechat();await onReloadAll();
  });
  if(channel)return <div className="first-run-personal">
    <div ref={bodyRef} className="first-run-body"><div className="first-run-form">
      <SettingsButton variant="ghost" type="button" onClick={returnChannel} disabled={busy||feishuState.canSave||feishuState.saving||channel==="wechat"&&wechatEnabled!==assistantSnapshot.settings.wechatEnabled}>{t("firstRun.returnToGuide")}</SettingsButton>
      {channel==="feishu"?<MoriOperatorFeishuSettings assistantId={PERSONAL_ASSISTANT_ID} assistantKind="personal" ref={feishu} onStateChange={setFeishuState} disabled={busy}/>:<MoriWechatConnectionSettings snapshot={assistantSnapshot} enabled={wechatEnabled} onEnabledChange={setWechatEnabled} disabled={busy} dirty={wechatEnabled!==assistantSnapshot.settings.wechatEnabled} onBind={bindWechat} onDisconnect={()=>void perform(async()=>{await api.moriAssistantDisconnectWechat();await onReloadAll();})}/>}
      <FirstRunError error={error}/>
    </div></div>
    <FirstRunActions step={3} total={4} busy={busy} back={<SettingsButton type="button" variant="ghost" disabled={busy||feishuState.saving} onClick={()=>{feishu.current?.discard();setWechatEnabled(assistantSnapshot.settings.wechatEnabled);setFeishuState({canSave:false,saving:false});setChannel(undefined);}}>{t("common.cancel")}</SettingsButton>}
      next={<SettingsButton type="button" variant="primary" disabled={busy||feishuState.saving} onClick={()=>void perform(async()=>{if(channel==="feishu"&&feishuState.canSave){if(!await feishu.current?.save())return;await onReloadAll();}else if(channel==="wechat"&&wechatEnabled!==assistantSnapshot.settings.wechatEnabled){const latest=await api.moriAssistantSnapshot(undefined,false,PERSONAL_ASSISTANT_ID);await api.moriAssistantSaveSettings({...latest.settings,wechatEnabled},PERSONAL_ASSISTANT_ID);await onReloadAll();}setChannel(undefined);})}>{t("firstRun.returnToGuide")}</SettingsButton>}/>
  </div>;
  const stepHeading=step===1?<FirstRunHeading step={1} total={3} title={t("firstRun.identity")} description={t("firstRun.identityIntro")}/>
    :step===2&&modelPage&&!connectionOpen?<FirstRunHeading step={2} total={3} title={t("firstRun.assistantModel")} description={t("firstRun.assistantModelIntro")}/>
    :step===3?<FirstRunHeading step={3} total={3} title={t("firstRun.optional")} description={t("firstRun.optionalIntro")}/>
    :null;
  return <div className="first-run-personal" data-first-run-assistant="personal">
    {stepHeading?<div className="first-run-personal-header">{stepHeading}</div>:null}
    <div ref={bodyRef} className={`first-run-body ${step===0?"is-welcome":""}`}>
      {step===0?<div className="first-run-welcome">
        <div className="first-run-personal-portrait"><MoriGazePortrait kind="personal" name={form.name} avatar={form.avatar} size={158}/></div>
        <h1>{t("firstRun.hello",{name:form.name||"Bud"})}</h1>
        <div className="first-run-personal-intro">
          <p>{t("firstRun.assistantIntroLine1")}</p>
          <p>{t("firstRun.assistantIntroLine2")}</p>
        </div>
      </div>:null}
      {step===1?<div className="first-run-form">
        <div className="first-run-choice-list"><div className="first-run-choice" aria-pressed="true"><strong>{t("firstRun.personal")}</strong><small>{t("firstRun.personalDesc")}</small><span className="first-run-radio"><Check size={12}/></span></div></div>
        <MoriAvatarSettings value={form.avatar} defaultMascot={defaultBuiltinMascotForAssistant("personal")} allowCustomImage={false} onChange={value=>patch("avatar",value)} onBusyChange={setAvatarBusy} disabled={busy}/>
        <div className="first-run-fields"><label className="first-run-row"><span>{t("firstRun.name")}</span><SettingsInput value={form.name} maxLength={60} aria-invalid={!form.name.trim()} onChange={e=>patch("name",e.target.value)}/></label>
          <label className="first-run-row"><span>{t("firstRun.role")}</span><SettingsInput value={form.roleTitle} maxLength={60} onChange={e=>patch("roleTitle",e.target.value)}/></label>
          <label className="first-run-row"><span>{t("firstRun.description")}</span><SettingsInput value={form.roleDescription} maxLength={500} onChange={e=>patch("roleDescription",e.target.value)}/></label>
          <label className="first-run-row"><span>{t("firstRun.personaPreset")}</span><SettingsSelect value={matchPersonalPersonaPresetId(form.instructions)??"custom"} disabled={busy} onChange={e=>{const preset=PERSONAL_ASSISTANT_PERSONA_PRESETS.find(p=>p.id===e.target.value);if(preset)patch("instructions",preset.instructions);}}>{PERSONAL_ASSISTANT_PERSONA_PRESETS.map(p=><option key={p.id} value={p.id}>{t(`firstRun.persona.${p.id}`)}</option>)}<option value="custom" disabled={!!matchPersonalPersonaPresetId(form.instructions)}>{t("firstRun.personaCustom")}</option></SettingsSelect></label>
          <label className="first-run-row"><span>{t("firstRun.instructions")}</span><SettingsTextarea rows={4} value={form.instructions} onChange={e=>patch("instructions",e.target.value)}/></label></div></div>:null}
      {step===2?<div className="first-run-form"><FirstRunModelChoice assistantId={PERSONAL_ASSISTANT_ID} route={route} onRoute={setRoute} onReady={setReady} disabled={busy} onConnectionOpenChange={setConnectionOpen} onModelPageChange={setModelPage}/></div>:null}
      {step===3?<div className="first-run-form">
        <div className="first-run-choice-list">{(["feishu","wechat"] as const).map(key=><button type="button" className="first-run-choice" key={key} disabled={busy||!assistantSnapshot.settings.enabled} onClick={()=>selectChannel(key)}>{key==="feishu"?<img src="./platform-icons/feishu.png" alt=""/>:<MessageCircle size={21}/>}<strong>{t(`firstRun.${key}`)}</strong><small>{t((key==="feishu"?feishuConnected:wechatConnected)?"firstRun.connected":"firstRun.notConnected")}</small><ChevronRight size={15}/></button>)}</div>
        {!assistantSnapshot.settings.enabled?<p className="first-run-hint">{t("firstRun.notEnabled")}</p>:null}
      </div>:null}
      <FirstRunError error={error}/>
    </div>
    {!connectionOpen&&<FirstRunActions step={step} total={4} busy={busy||avatarBusy} back={step===0?<SettingsButton type="button" variant="ghost" disabled={busy} onClick={skip}>{t("firstRun.skip")}</SettingsButton>:<SettingsButton type="button" variant="ghost" disabled={busy||avatarBusy||connectionOpen} onClick={()=>{setError(undefined);setStep(s=>s-1);}}>{t("firstRun.back")}</SettingsButton>}
      extra={step===2?<SettingsButton type="button" variant="ghost" disabled={busy||connectionOpen} onClick={()=>void perform(async()=>{await save(false);setRouteSaved(false);setStep(3);})}>{t("firstRun.connectLater")}</SettingsButton>:null}
      next={step===0?<SettingsButton type="button" variant="primary" disabled={busy} onClick={()=>setStep(1)}>{t("firstRun.setup")}</SettingsButton>:step===1?<SettingsButton type="button" variant="primary" disabled={busy||avatarBusy||!form.name.trim()} onClick={()=>setStep(2)}>{t("firstRun.next")}</SettingsButton>:step===2?<SettingsButton type="button" variant="primary" disabled={busy||!ready||connectionOpen} onClick={()=>void perform(async()=>{await save(true);setStep(3);})}>{t("firstRun.next")}</SettingsButton>:<SettingsButton type="button" variant="primary" disabled={busy} onClick={()=>void perform(()=>exit(routeSaved?"completed":"skipped"))}>{t(assistantSnapshot.settings.enabled?"firstRun.chat":"firstRun.browseAssistant")}</SettingsButton>}/>}
  </div>;
}
