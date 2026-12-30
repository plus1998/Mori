import { KnowledgeAssistant } from "./MoriKnowledgeCitations";
import { FileShareHost } from "./FileSharePanel";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  CornerDownRight,
  ExternalLink,
  FolderOpen,
  History,
  ImagePlus,
  ListChecks,
  LoaderCircle,
  Maximize2,
  MessageCircle,
  Minus,
  Monitor,
  Palette,
  Plus,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  type CSSProperties,
  type ReactNode,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { moriBrowserScopeId } from "../shared/browser";
import type { BrowserSelection } from "../shared/browser-selection";
import type { IMPlatform } from "../shared/im-channel";
import type { OperatorSnapshot } from "../shared/im-operator";
import type { FollowUpDeliveryMode, ThreadPendingFollowUp } from "../shared/ipc";
import {
  EGO_LITE_GUIDE_URL,
  type MoriAssistantNotice,
  type MoriAssistantSettings,
  type MoriAssistantSnapshot,
  type MoriMcpApprovalMode,
  moriPetSize,
} from "../shared/mori-assistant";
import { type AssistantProfileSummary, PERSONAL_ASSISTANT_ID } from "../shared/mori-assistants";
import { type MoriPetAsset, type MoriPetHitMap, type MoriPetList, moriPetHitTest } from "../shared/mori-pet";
import { type MoriPetReaction, moriPetAction, moriPetActionState } from "../shared/mori-pet-actions";
import { evaluateOperatorSetupReadiness } from "../shared/operator-setup-readiness";
import { AssistantAgentSettings, useAssistantAgentSettings } from "./AssistantAgentSettings";
import { AssistantHarnessModel, AssistantConversationModelPicker } from "./AssistantModelPicker";
import { TopicActivity } from "./AssistantTopicActivity";
import { BROWSER_SELECTION_INSERT_EVENT, MORI_BROWSER_ATTACH_EVENT } from "./browser-selection-events";
import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";
import { ComposerFloatingLoading } from "./ComposerFloatingLoading";
import { ComposerFloatingSettings } from "./ComposerFloatingSettings";
import { useComposerIconOnlyToolbar } from "./ComposerHoverTooltip";
import { WORKSPACE_FILE_REFERENCE_EVENT, type WorkspaceFileReference } from "./workspace-file-reference";
import { formatComposerModelName } from "./ComposerModelLabel";
import { ComposerSkillsInput, type ComposerSkillsInputHandle } from "./ComposerSkillsInput";
import { ComposerSurface } from "./ComposerSurface";
import {
  ConversationChatShell,
  ConversationWorkspaceLayout,
  type ConversationWorkspaceLayoutOptions,
} from "./ConversationWorkspaceLayout";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import {
  COMPOSER_MAX_IMAGES,
  type ComposerImageAttachment,
  readImageFileAsAttachment,
  revokeComposerAttachmentPreviews,
  toPromptImageAttachments,
} from "./composer-attachments";
import { COMPOSER_SEND_ICON_PX } from "./composer-icon-metrics";
import {
  type ConversationV2RendererState,
  installConversationV2Bootstrap,
} from "./conversation-v2-renderer-state";
import { WorkAssistantGroupFeed, useWorkAssistantGroupFeed } from "./WorkAssistantGroupFeed";
import { FloatingConversationShell } from "./FloatingConversation";
import { FollowUpQueuePanel } from "./FollowUpQueuePanel";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { shortcutMatches, useKeyboardShortcuts } from "./keyboard-shortcuts";
import { LazyActivityLogView, LazyOpenAIAccountsPanel } from "./lazy-app-panels";
import { defaultBuiltinMascotForAssistant } from "../shared/mori-avatar";
import { MoriAssistantAvatar, MoriAvatar } from "./MoriAvatar";
import {
  MoriAssistantDock,
  MoriAssistantSidebar,
  MoriGazePortrait,
  MoriHeaderAssistantSwitcher,
  MoriRemoveAssistantAction,
  type MoriSidebarTab,
} from "./MoriAssistantDock";
import type { MoriIconMood } from "./MoriIcon";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { type FeishuSettingsHandle, MoriOperatorFeishuSettings } from "./MoriOperatorFeishuSettings";
import { MoriTopicHistoryDialog } from "./MoriTopicHistoryDialog";
import type { TopicSidebarSession } from "../shared/assistant-topic-activity";
import { MoriOperatorKnowledgeTab } from "./MoriOperatorKnowledgeTab";
import { MoriOperatorMembersTab } from "./MoriOperatorMembersTab";
import { MoriOperatorMemoryTab } from "./MoriOperatorMemoryTab";
import { MoriOperatorOnboarding } from "./MoriOperatorOnboarding";
import { MoriOperatorPolicyTab } from "./MoriOperatorPolicyTab";
import { MoriOperatorProjectsTab } from "./MoriOperatorProjectsTab";
import { MoriOperatorSetupWizard } from "./MoriOperatorSetupWizard";
import { MoriPersonalSetupWizard } from "./MoriPersonalSetupWizard";
import { MoriPetSettings } from "./MoriPetSettings";
import { MoriPetSprite } from "./MoriPetSprite";
import { MoriScheduledCards } from "./MoriScheduledCards";
import { MoriSkillsSettings } from "./MoriSkillsSettings";
import { MoriVaultSavePromptCard, MoriVaultSettings } from "./MoriVaultSettings";
import { WORK_ACTIONS, WORK_EVENTS, type WorkAction, type WorkEvent } from "../shared/work-automation";
import { shouldMarkTrayRead } from "./mori-tray-api";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
import { moriOperatorUiText } from "./mori-ui-copy";
import { assistantCustomizationGroups, customizationTitle, customizationDescription, type MoriCustomizationTab, type MoriCustomizationLocation } from "./mori-assistant-customizations";
import { startPointerDragSession } from "./pointer-drag-session";
import { APP_THEME_STORAGE_KEY, readStoredAppTheme, resolveAppTheme, subscribeToSystemTheme } from "./theme";
import {
  readStoredThinkingDisplayPreferences,
  THINKING_DISPLAY_CHANGE_EVENT,
  THINKING_DISPLAY_STORAGE_KEY,
  type ThinkingDisplayMode,
} from "./thinking-display-preferences";
import { useComposerInputOverlaysHeight } from "./use-composer-input-overlays-height";
import { NewWorkAssistant } from "./WorkIdentity";
import { WorkPortrait } from "./WorkPortrait";
import { WorkspacePanelSection } from "./WorkspaceFloatingCards";
import "./mori-assistant.css";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

function AssistantWelcomePortrait({ personal, settings }: { personal: boolean; settings: MoriAssistantSettings }) {
  return (
    <MoriGazePortrait
      kind={personal ? "personal" : "work"}
      name={settings.name}
      avatar={settings.avatar}
      size={64}
      gazeTracking
    />
  );
}

function useAssistantsRegistry() {
  const [data,setData]=useState<{assistants:AssistantProfileSummary[];activeId:string}>();
  const [error,setError]=useState("");
  const generation=useRef(0);
  const flight=useRef<{seq:number;again:boolean;invalidated:boolean;done:Promise<void>;finish:()=>void}|undefined>(undefined);
  const refreshRegistry=useCallback(async(invalidate=false)=>{
    if(flight.current){flight.current.again=true;flight.current.invalidated||=invalidate;return flight.current.done;}
    let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});
    const current={seq:++generation.current,again:false,invalidated:false,done,finish};flight.current=current;
    try{
      do{
        current.again=false;current.invalidated=false;
        const api=desktopApi();
        const [assistants,activeId]=await Promise.all([api.moriAssistantsList(),api.moriAssistantsActiveGet()]);
        if(current.seq!==generation.current)return;
        if(!current.invalidated){
          if(!activeId||!assistants.some(a=>a.id===activeId))throw Error(moriOperatorUiText("当前助理尚未确认。"));
          setData({assistants,activeId});setError("");
        }
      }while(current.again);
    }catch(caught){
      if(current.seq===generation.current)setError(caught instanceof Error?caught.message:String(caught));
    }finally{current.finish();if(flight.current===current)flight.current=undefined;}
  },[]);
  useEffect(()=>{
    void refreshRegistry();
    const off=window.eco?.onMoriAssistantsChanged?.(evt=>void refreshRegistry(evt.reason==="registry"));
    return()=>{++generation.current;flight.current=undefined;off?.();};
  },[refreshRegistry]);
  return {assistants:data?.assistants??[],activeId:data?.activeId,registryReady:!!data,registryError:error,refreshRegistry};
}

type AssistantRead={key:string;snapshot?:MoriAssistantSnapshot;error:string;initialLoading:boolean};
function useAssistant(includeFeed = false, assistantId: string = PERSONAL_ASSISTANT_ID, enabled=true) {
  const requested=enabled?assistantId+"::"+(includeFeed?"feed":"settings"):"disabled";
  const scope=useRef({requested,generation:0});
  if(scope.current.requested!==requested)scope.current={requested,generation:scope.current.generation+1};
  const key=requested+"::"+scope.current.generation;
  const [state,setState]=useState<AssistantRead>();
  const target=useRef(key);target.current=key;
  const flight=useRef<{key:string;seq:number;again:boolean}|undefined>(undefined);
  const generation=useRef(0);
  const refresh=useCallback(async()=>{
    if(!enabled||target.current!==key)return;
    if(flight.current?.key===key){flight.current.again=true;return;}
    const current={key,seq:++generation.current,again:false};
    flight.current=current;
    setState(before=>before?.key===key&&before.snapshot?before:{key,error:"",initialLoading:true});
    const valid=()=>flight.current===current&&target.current===key&&generation.current===current.seq;
    try{
      do{
        current.again=false;
        const next=await desktopApi().moriAssistantSnapshot(undefined,includeFeed,assistantId);
        if(!valid())return;
        if(next.assistantId!==assistantId)throw Error(moriOperatorUiText("助理已变化，请重试。"));
        setState({key,snapshot:next,error:"",initialLoading:false});
      }while(current.again);
    }catch(caught){
      if(valid())setState(before=>({key,...(before?.key===key&&before.snapshot?{snapshot:before.snapshot}:{}),
        error:caught instanceof Error?caught.message:String(caught),initialLoading:false}));
    }finally{if(flight.current===current)flight.current=undefined;}
  },[enabled,key,assistantId,includeFeed]);
  useEffect(()=>{
    ++generation.current;flight.current=undefined;
    if(!enabled)return;
    const offMulti=window.eco?.onMoriAssistantsChanged?.(evt=>{
      if(evt.reason!=="registry"&&(!evt.assistantId||evt.assistantId===assistantId))void refresh();
    });
    const offLegacy=offMulti?undefined:window.eco?.onMoriAssistantChanged?.(()=>void refresh());
    const onFocus=()=>void refresh();
    window.addEventListener("focus",onFocus);void refresh();
    return()=>{++generation.current;flight.current=undefined;offMulti?.();offLegacy?.();window.removeEventListener("focus",onFocus);};
  },[enabled,key,assistantId,refresh]);
  const matched=enabled&&state?.key===key?state:undefined;
  const setError=useCallback((error:string)=>{
    if(target.current!==key)return;
    setState(before=>before?.key===key?{...before,error}:{key,error,initialLoading:false});
  },[key]);
  return {snapshot:matched?.snapshot,error:matched?.error??"",initialLoading:!matched||matched.initialLoading,setError,refresh};
}

function MoriInitialLoading({error,onRetry}:{error?:string;onRetry:()=>void}){
  const {t}=useTranslation();
  return <div className="mori-initial-loading" role={error?"alert":"status"} aria-busy={!error}>
    {!error?<LoaderCircle className="mori-initial-loading-spinner" size={22} aria-hidden/>:null}
    <span>{t(error?"moriUi.moriAssistant.initialLoadFailed":"moriUi.moriAssistant.loading")}</span>
    {error?<SettingsButton type="button" variant="secondary" onClick={onRetry}>{t("moriUi.moriAssistant.retryLoad")}</SettingsButton>:null}
  </div>;
}

function useOperatorSnapshot(assistantId: string) {
  const [state, setState] = useState<{ id: string; snapshot: OperatorSnapshot } | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const next = await desktopApi().moriOperatorSnapshot(assistantId);
      if (seq !== seqRef.current) return;
      setState({ id: assistantId, snapshot: next });
      setError("");
    } catch (caught) {
      if (seq !== seqRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [assistantId]);

  useEffect(() => {
    seqRef.current += 1;
    setState((curr) => (curr && curr.id !== assistantId ? undefined : curr));
    setError("");
    void reload();
    const off = desktopApi().onMoriOperatorChanged((changedId) => {
      if (!changedId || changedId === assistantId) {
        void reload();
      }
    });
    return () => {
      seqRef.current += 1;
      off();
    };
  }, [assistantId, reload]);

  const matched = state && state.id === assistantId ? state.snapshot : undefined;
  return { operatorSnapshot: matched, operatorLoading: loading, operatorError: error, reloadOperator: reload };
}

function MoriFloatingPetSettings({
  settings,
  onPatch,
}: {
  settings: MoriAssistantSettings;
  onPatch: <K extends keyof MoriAssistantSettings>(key: K, value: MoriAssistantSettings[K]) => void;
}) {
  const { t } = useTranslation();
  const [petList, setPetList] = useState<MoriPetList>();
  const [petListError, setPetListError] = useState("");
  const refreshPets = useCallback(async () => {
    setPetListError("");
    try {
      setPetList(await desktopApi().moriPetsList());
    } catch (error) {
      setPetListError(error instanceof Error ? error.message : String(error));
    }
  }, []);
  useEffect(() => {
    void refreshPets();
  }, [refreshPets]);
  return (
    <>
      {petListError ? (
        <p className="mori-error" role="alert">
          {petListError}
        </p>
      ) : null}
      <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.floatingAppearance")}>
        {!settings.floatingEnabled ? <p className="mori-muted">{t("moriUi.moriAssistant.floatingAppearanceDisabledHint")}</p> : null}
        <MoriPetSettings
          value={settings.petKey}
          onChange={(value) => onPatch("petKey", value)}
          size={moriPetSize(settings)}
          onSizeChange={(size) =>
            onPatch("petSizes", { ...settings.petSizes, [settings.petKey || "builtin:mori"]: size })
          }
          actions={settings.petActions[settings.petKey || "builtin:mori"] ?? {}}
          onActionsChange={(actions) => {
            const next = { ...settings.petActions };
            const key = settings.petKey || "builtin:mori";
            if (Object.keys(actions).length) next[key] = actions;
            else delete next[key];
            onPatch("petActions", next);
          }}
          petList={petList}
          onRefreshPets={refreshPets}
        />
      </SettingsSection>
    </>
  );
}

type CustomizationFormState = { dirty: boolean; saving: boolean };
const cleanCustomizationForm: CustomizationFormState = { dirty: false, saving: false };

type AssistantGlobalSettings = "providers" | "computerUse" | "mcp";

function MoriAssistantRemovalDialog({assistant,onClose,onRemoved}:{
  assistant:AssistantProfileSummary;onClose:()=>void;onRemoved:(activeAssistantId:string)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const busyRef=useRef(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const titleId=useId(), descriptionId=useId();
  useLayoutEffect(()=>{
    const node=dialog.current;node?.showModal();
    return ()=>{if(node?.open)node.close();};
  },[]);
  async function confirm(){
    if(busyRef.current||assistant.kind!=="work")return;
    busyRef.current=true;setBusy(true);setError("");
    try{
      const api=desktopApi();
      const [list,active]=await Promise.all([api.moriAssistantsList(),api.moriAssistantsActiveGet()]);
      const current=list.find(a=>a.id===assistant.id);
      if(active!==assistant.id||!current||current.kind!=="work")throw Error(moriOperatorUiText("当前助理已改变，请重新打开。"));
      if(current.removalBlocked!==false||current.status==="running"||current.status==="waiting"||(current.pendingApprovalCount??0)>0)
        throw Error(moriOperatorUiText("仍有运行、排队、待确认、待核对或后续跟进，暂不能移除。"));
      const outcome=await api.moriAssistantsDelete({assistantId:assistant.id,deleteData:false});
      if(!outcome.deleted)throw Error(moriOperatorUiText("未能移除助理，请重试。"));
      onRemoved(outcome.activeAssistantId);
    }catch(err){setError(err instanceof Error?err.message:String(err));}
    finally{busyRef.current=false;setBusy(false);}
  }
  return createPortal(<dialog ref={dialog} className="mori-assistant-removal-dialog" role="alertdialog"
    aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event=>{event.preventDefault();if(!busyRef.current)onClose();}}>
    <h2 id={titleId}>{moriOperatorUiText("移除助理")}</h2>
    <p id={descriptionId}><strong>{assistant.name}</strong><br/>{moriOperatorUiText("仅从助理列表移除，本地资料不会删除。仍有未处理工作的助理不能移除。")}</p>
    {error?<p role="alert" className="mori-error">{error}</p>:null}
    <div className="mori-assistant-removal-actions">
      <SettingsButton type="button" autoFocus disabled={busy} onClick={onClose}>{moriOperatorUiText("取消")}</SettingsButton>
      <SettingsButton type="button" variant="danger" disabled={busy} onClick={()=>void confirm()}>{moriOperatorUiText("确认移除")}</SettingsButton>
    </div>
  </dialog>,document.body);
}

function MoriCustomizationDialog({ assistantId, assistantName, tab: initialTab, onClose, removalAssistant, onRemoveAssistant, onOpenAppSettings }: {
  assistantId: string;
  assistantName: string;
  tab: MoriCustomizationLocation;
  onClose: () => void;
  removalAssistant?: AssistantProfileSummary | undefined;
  onRemoveAssistant?: (()=>void) | undefined;
  onOpenAppSettings?: ((section:AssistantGlobalSettings)=>void)|undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState(cleanCustomizationForm);
  const [confirm, setConfirm] = useState<{ tab?: MoriCustomizationLocation; global?:AssistantGlobalSettings } | null>(null);
  const title = moriOperatorUiText(customizationTitle(tab));
  const description = customizationDescription(tab);
  const descriptionId = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  const proceed = (next?: MoriCustomizationLocation,global?:AssistantGlobalSettings) => {
    setConfirm(null);
    if(global){onClose();onOpenAppSettings?.(global);}
    else if (!next) onClose();
    else { setForm(cleanCustomizationForm); setTab(next); }
  };
  const request = (next?: MoriCustomizationLocation,global?:AssistantGlobalSettings) => {
    if (form.saving || next === tab) return;
    if (form.dirty) setConfirm(next ? { tab: next } : global?{global}:{});
    else proceed(next,global);
  };
  const isPersonal=assistantId===PERSONAL_ASSISTANT_ID;
  return createPortal(
    <dialog ref={dialog} className="mori-customization-dialog" aria-label={title} aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => { event.preventDefault(); if (confirm) setConfirm(null); else request(); }}>
      <header className="mori-customization-header">
        <div className="mori-customization-header-copy"><h2>{title}</h2><small>{assistantName}</small>
          {description ? <p id={descriptionId} className="mori-customization-description">{moriOperatorUiText(description)}</p> : null}</div>
        <div className="mori-customization-header-actions">
          {tab!=="directory"?<SettingsButton variant="ghost" type="button" disabled={form.saving} onClick={()=>request("directory")}>{moriOperatorUiText("全部自定义")}</SettingsButton>:null}
          <button type="button" className="mori-customization-close" disabled={form.saving}
            aria-label={moriOperatorUiText("关闭")} onClick={() => request()}><X size={18} aria-hidden /></button>
        </div>
      </header>
      <div className="mori-customization-content" inert={!!confirm}>
        {tab==="directory"?<div className="mori-customization-directory">
          {assistantCustomizationGroups(isPersonal).map(group=><section key={group.title}><h3>{moriOperatorUiText(group.title)}</h3>
            {group.entries.map(({id,label,icon:Icon})=>
              <button key={id} type="button" className="mori-sidebar-link" onClick={()=>request(id)}><Icon size={16} aria-hidden="true"/><span>{moriOperatorUiText(label)}</span><ChevronRight size={14} aria-hidden="true"/></button>)}
          </section>)}
          {removalAssistant && onRemoveAssistant ? <MoriRemoveAssistantAction assistant={removalAssistant} onRemove={onRemoveAssistant}/> : null}
        </div>:<MoriAssistantSettingsPanel key={tab} assistantId={assistantId} modalTab={tab}
          onCustomizationFormState={setForm} onOpenCustomization={request}
          {...(onOpenAppSettings?{onOpenAppSettings:(section:AssistantGlobalSettings)=>request(undefined,section)}:{})} />}
      </div>
      {confirm ? (
        <div className="mori-customization-discard" role="alert">
          <p>{tab==="setup"?moriOperatorUiText("离开快速引导？尚未保存的步骤不会生效。"):moriOperatorUiText("有未保存的更改。要放弃这些更改吗？")}</p>
          <SettingsButton onClick={() => setConfirm(null)}>{moriOperatorUiText("继续编辑")}</SettingsButton>
          <SettingsButton variant="primary" onClick={() => proceed(confirm.tab,confirm.global)}>{moriOperatorUiText("放弃更改")}</SettingsButton>
        </div>
      ) : null}
    </dialog>,
    document.body,
  );
}

const INDEPENDENT_SETTINGS_TABS = new Set<MoriCustomizationTab>([
  "work_rules",
  "memory",
  "knowledge",
  "policy",
  "projects",
  "members",
]);

function MoriAssistantSettingsPanel({
  assistantId: effectiveAssistantId,
  modalTab: tab,
  onCustomizationFormState,
  onOpenCustomization,
  onOpenAppSettings,
}: {
  assistantId: string;
  modalTab: MoriCustomizationTab;
  onCustomizationFormState: (state:CustomizationFormState)=>void;
  onOpenCustomization: (tab:MoriCustomizationLocation)=>void;
  onOpenAppSettings?: ((section:AssistantGlobalSettings)=>void)|undefined;
}) {
  const { t } = useTranslation();
  const { conflicts: shortcutConflicts } = useKeyboardShortcuts();
  const isPersonal=effectiveAssistantId===PERSONAL_ASSISTANT_ID;
  const openCustomization=onOpenCustomization;
  const onOpenComputerUse=onOpenAppSettings?()=>onOpenAppSettings("computerUse"):undefined;
  const onOpenMcp=onOpenAppSettings?()=>onOpenAppSettings("mcp"):undefined;
  const onOpenModelProviders=onOpenAppSettings?()=>onOpenAppSettings("providers"):undefined;
  const { snapshot, error, setError, refresh } = useAssistant(false, effectiveAssistantId);
  const { operatorSnapshot, operatorLoading, operatorError, reloadOperator } =
    useOperatorSnapshot(effectiveAssistantId);
  const wizardOpen=tab==="setup";
  const setWizardOpen=(open:boolean)=>openCustomization(open?"setup":"directory");
  const [activationBusy, setActivationBusy] = useState(false);
  const [settings, setSettings] = useState<MoriAssistantSettings>();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const agentOptions = useAssistantAgentSettings(settings);
  const { needsModelSettings } = agentOptions;
  const reloadBoth = useCallback(async () => {
    await Promise.all([refresh(), reloadOperator()]);
  }, [refresh, reloadOperator]);
  const handleActivateWorkInSettings = async (platforms: IMPlatform[]) => {
    setActivationBusy(true);
    setError("");
    try {
      await desktopApi().moriOperatorSetActivation(
        { enabled: true, enabledPlatforms: platforms },
        effectiveAssistantId,
      );
      await reloadBoth();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setActivationBusy(false);
    }
  };
  const workReadiness = useMemo(
    () =>
      !isPersonal && operatorSnapshot
        ? evaluateOperatorSetupReadiness(operatorSnapshot, snapshot, { assistantId: effectiveAssistantId, translate: moriOperatorUiText })
        : undefined,
    [isPersonal, operatorSnapshot, snapshot, effectiveAssistantId, t],
  );
  const operatorActivated = isPersonal ? true : Boolean(operatorSnapshot?.activation?.enabled);
  // Keep a newly started onboarding wizard intact past its first enable/save step.
  const setupInitiallyComplete=useRef<boolean|undefined>(undefined);
  if(setupInitiallyComplete.current===undefined && settings && (isPersonal||operatorSnapshot))
    setupInitiallyComplete.current=settings.enabled&&operatorActivated;
  const setupNeedsFinish=wizardOpen&&setupInitiallyComplete.current===false;
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  // The Feishu tab keeps its own form state; the shared save bar drives it through this handle.
  const feishuSettingsRef = useRef<FeishuSettingsHandle>(null);
  const [feishuForm, setFeishuForm] = useState({ canSave: false, saving: false });
  const handleFeishuStateChange = useCallback(
    (state: { canSave: boolean; saving: boolean }) => setFeishuForm(state),
    [],
  );
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [independentForm, setIndependentForm] = useState(cleanCustomizationForm);
  const dirty = !!settings && !!snapshot && JSON.stringify(settings) !== JSON.stringify(snapshot.settings);
  useEffect(() => {
    onCustomizationFormState?.({
      dirty: dirty || feishuForm.canSave || independentForm.dirty || setupNeedsFinish,
      saving: busy || avatarBusy || activationBusy || feishuForm.saving || independentForm.saving,
    });
  }, [dirty, feishuForm.canSave, feishuForm.saving, independentForm.dirty, independentForm.saving, busy, avatarBusy, activationBusy, setupNeedsFinish, onCustomizationFormState]);
  const running = snapshot?.status === "running" || snapshot?.status === "waiting";
  const previousSettings = useRef<MoriAssistantSettings | undefined>(undefined);
  const draftBase = useRef<MoriAssistantSettings | undefined>(undefined);
  const settingsPaneScrollRef = useRef<HTMLDivElement>(null);
  useEffect(()=>{if(settingsPaneScrollRef.current)settingsPaneScrollRef.current.scrollTop=0;},[tab]);
  useEffect(() => {
    previousSettings.current = undefined;
    draftBase.current = undefined;
    setSettings(undefined);
    setSaved(false);
    setError("");
  }, [effectiveAssistantId, setError]);

  useEffect(() => {
    if (!snapshot) return;
    const previous = previousSettings.current;
    setSettings((current) => {
      if (!current || !previous || JSON.stringify(current) === JSON.stringify(previous)) return snapshot.settings;
      // Preserve only fields edited in this settings form. A chat-route save
      // from another window must not be overwritten by an unrelated stale draft.
      return Object.assign({},snapshot.settings,Object.fromEntries(Object.entries(current).filter(([key,value]) =>
        JSON.stringify(value) !== JSON.stringify(previous[key as keyof MoriAssistantSettings]))));
    });
    previousSettings.current = snapshot.settings;
  }, [snapshot]);
  const patch = <K extends keyof MoriAssistantSettings>(key: K, value: MoriAssistantSettings[K]) => {
    setSettings((current) => (current ? { ...current, [key]: value } : current));
    setSaved(false);
    setError("");
  };
  const setMcpAccess = (id: string, mode: MoriMcpApprovalMode | "disabled") => {
    setSettings((current) => {
      if (!current) return current;
      const mcpApprovalModes = { ...current.mcpApprovalModes };
      delete mcpApprovalModes[id];
      if (mode !== "disabled") mcpApprovalModes[id] = mode;
      return {
        ...current,
        mcpServerIds:
          mode === "disabled"
            ? current.mcpServerIds.filter((value) => value !== id)
            : [...new Set([...current.mcpServerIds, id])],
        mcpApprovalModes,
      };
    });
    setSaved(false);
    setError("");
  };
  const setSkillSelected = (key: string, checked: boolean) => {
    setSettings((current) =>
      current
        ? {
            ...current,
            skillKeys: checked
              ? [...new Set([...current.skillKeys, key])]
              : current.skillKeys.filter((value) => value !== key),
          }
        : current,
    );
    setSaved(false);
    setError("");
  };
  const setSkillsSelected = (keys: readonly string[], checked: boolean) => {
    if (keys.length === 0) return;
    const keySet = new Set(keys);
    setSettings((current) =>
      current
        ? {
            ...current,
            skillKeys: checked
              ? [...new Set([...current.skillKeys, ...keys])]
              : current.skillKeys.filter((value) => !keySet.has(value)),
          }
        : current,
    );
    setSaved(false);
    setError("");
  };
  const persist = async () => {
    if (!settings) throw new Error(moriOperatorUiText("助手设置尚未就绪。"));
    let value = settings;
    if (draftBase.current) {
      const original = draftBase.current;
      const latest = (await desktopApi().moriAssistantSnapshot(undefined, false, effectiveAssistantId)).settings;
      const fields = Object.keys(settings) as (keyof MoriAssistantSettings)[];
      const diff: Partial<MoriAssistantSettings> = {};
      for (const key of fields) {
        if (JSON.stringify(settings[key]) === JSON.stringify(original[key])) continue;
        if (JSON.stringify(latest[key]) !== JSON.stringify(original[key]) &&
            JSON.stringify(latest[key]) !== JSON.stringify(settings[key])) {
          throw new Error(moriOperatorUiText("该设置已在其他位置修改，请放弃更改后重新编辑。"));
        }
        Object.assign(diff, { [key]: settings[key] });
      }
      value = { ...latest, ...diff };
    }
    const next = await desktopApi().moriAssistantSaveSettings(value, effectiveAssistantId);
    draftBase.current = next.settings;
    setSettings(next.settings);
    setSaved(true);
    await refresh();
  };
  const action = async (callback: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await callback();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const manageAccounts = () => setAccountsOpen(true);
  if (accountsOpen)
    return (
      <section className="mori-settings mori-manage-accounts" aria-label={t("moriUi.moriAssistant.accounts")}>
        <SettingsButton
          variant="ghost"
          type="button"
          onClick={() => {
            setAccountsOpen(false);
            void refresh();
          }}
        >
          <ArrowLeft size={14} />
          {t("moriUi.moriAssistant.backToSettings")}
        </SettingsButton>
        <Suspense fallback={<p role="status">{t("moriUi.moriAssistant.loadingAccounts")}</p>}>
          <LazyOpenAIAccountsPanel onError={setError} />
        </Suspense>
        {error ? (
          <p className="mori-error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    );
  if (!settings || !snapshot) return <p role="status">{error || moriOperatorUiText("正在读取助手设置…")}</p>;
  const recommendedAccountMode = settings.accountMode === "recommended";
  const custom = !recommendedAccountMode && settings.modelSource === "custom";
  const selectedProvider = snapshot.customProviders.find((provider) => provider.id === settings.providerId);
  const missingAccount = needsModelSettings && settings.enabled && !custom && !settings.accountIds.length;
  const unavailableAccountIds = recommendedAccountMode
    ? []
    : settings.accountIds.filter(
        (id) => !snapshot.accounts.some((account) => account.id === id),
      );
  const missingProvider = custom && !selectedProvider;
  const invalid =
    missingAccount ||
    agentOptions.invalid ||
    (needsModelSettings && settings.enabled && !custom && unavailableAccountIds.length > 0) ||
    (needsModelSettings && settings.enabled && missingProvider) ||
    (!recommendedAccountMode && !settings.model.trim()) ||
    !settings.name.trim();
  const locked = busy || running || avatarBusy;
  const isFeishuTab = tab === "feishu";
  const isIndependentTab = INDEPENDENT_SETTINGS_TABS.has(tab);
  const anyUnsaved = dirty || (isFeishuTab && feishuForm.canSave);
  // On the Feishu tab the save bar owns that form too, so its own validity rules apply there.
  // Assistant settings still must not be persisted while invalid, even from this tab.
  const saveDisabled = isFeishuTab
    ? locked || feishuForm.saving || !anyUnsaved || (dirty && invalid)
    : locked || invalid || !dirty;
  return (
    <SettingsPage
      className="mori-settings is-customization"
      title={moriOperatorUiText(customizationTitle(tab))}
      description={isPersonal?moriOperatorUiText("个人助理专属设置"):moriOperatorUiText("工作助理专属设置")}
    >
      {wizardOpen ? (
        <div className="mori-customization-setup" style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexDirection: "column" }}>
          {setupInitiallyComplete.current===true ? (
            <SettingsSection title={moriOperatorUiText("助理已启用")}>
              <p className="mori-muted">{moriOperatorUiText("在「自定义」中直接选择要修改的项目。Harness、模型与推理强度在对话输入区选择，不需要重新走一遍模型设置。")}</p>
              <div className="mori-settings-actions">
                <SettingsButton type="button" variant="primary" onClick={()=>openCustomization("directory")}>{moriOperatorUiText("查看全部自定义")}</SettingsButton>
                <SettingsButton type="button" variant="secondary" onClick={()=>openCustomization("feishu")}>{moriOperatorUiText("配置飞书")}</SettingsButton>
                <SettingsButton type="button" variant="secondary" onClick={()=>openCustomization("conversation")}>{moriOperatorUiText("启用与账号")}</SettingsButton>
              </div>
            </SettingsSection>
          ) : isPersonal ? (
            <MoriPersonalSetupWizard
              key={`personal-wizard-${effectiveAssistantId}`}
              assistantSnapshot={snapshot}
              operatorSnapshot={operatorSnapshot}
              onReloadAll={reloadBoth}
              onClose={() => setWizardOpen(false)}
              onOpenSettings={() => setWizardOpen(false)}
              onOpenModelProviders={onOpenModelProviders}
              onOpenKnowledge={() => openCustomization("knowledge")}
            />
          ) : !operatorSnapshot ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: 0.8 }}>
              <LoaderCircle size={15} className="spinning" />
              <span>{moriOperatorUiText("正在加载工作伙伴配置…")}</span>
            </div>
          ) : !operatorActivated ? (
            <MoriOperatorOnboarding
              assistantName={settings.name}
              roleTitle={settings.roleTitle}
              busy={activationBusy}
              error={error || operatorError}
              onActivate={handleActivateWorkInSettings}
            />
          ) : workReadiness ? (
            <MoriOperatorSetupWizard
              key={`work-wizard-${effectiveAssistantId}`}
              assistantId={effectiveAssistantId}
              operatorSnapshot={operatorSnapshot}
              assistantSnapshot={snapshot}
              readiness={workReadiness}
              onOpenKnowledge={() => openCustomization("knowledge")}
              onReloadAll={reloadBoth}
              onClose={() => setWizardOpen(false)}
              onOpenModelProviders={onOpenModelProviders}
            />
          ) : null}
        </div>
      ) : (
      <div className="mori-settings-layout is-customization">
        {/* Old page navigation removed; the directory and sidebar own the same modal registry. */}
        <div className="mori-settings-pane">
          <div ref={settingsPaneScrollRef} className="mori-settings-pane-scroll">
            {running ? (
              <p className="mori-settings-notice" role="status">
                {t("moriUi.moriAssistant.busySettings")}
              </p>
            ) : null}
            <fieldset disabled={locked}>
              {tab === "conversation" ? (
                  <>
                    <SettingsSection title={moriOperatorUiText("助理状态")} className="mori-settings-section">
                      <SettingsGroup><SettingsRow label={t("moriUi.moriAssistant.enable")} description={t("moriUi.moriAssistant.configureHint")}
                        control={props=><Switch {...props} checked={settings.enabled} onCheckedChange={checked=>patch("enabled",checked)}
                          aria-label={t("moriUi.moriAssistant.enable")}/>}/>
                      </SettingsGroup>
                    </SettingsSection>
                    <AssistantAgentSettings
                      settings={settings}
                      options={agentOptions}
                      patch={patch}
                      conversationOwnsRoute
                    />
                    {needsModelSettings && (
                <>
                  {!custom ? (
                    <SettingsSection
                      className="mori-settings-section"
                      title={<>{t("moriUi.moriAssistant.selectedAccounts")}</>}
                      description={<>{t("moriUi.moriAssistant.independentAccount")}</>}
                    >
                      {snapshot.accounts.length === 0 ? (
                        <div className="mori-account-empty">
                          <p>{t("moriUi.moriAssistant.noAccounts")}</p>
                          <SettingsButton variant="secondary" type="button" onClick={manageAccounts}>
                            {t("moriUi.moriAssistant.addAccount")}
                            <ChevronRight size={14} />
                          </SettingsButton>
                        </div>
                      ) : (
                        <div className="mori-account-list">
                          {snapshot.accounts.map((account) => {
                            const index = settings.accountIds.indexOf(account.id);
                            const quota = account.quota?.rateLimit.primaryWindow;
                            return (
                              <label
                                key={account.id}
                                className={`mori-account ${index >= 0 ? "is-selected" : ""}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={index >= 0}
                                  onChange={(event) =>
                                    patch(
                                      "accountIds",
                                      event.target.checked
                                        ? [...settings.accountIds, account.id]
                                        : settings.accountIds.filter((id) => id !== account.id),
                                    )
                                  }
                                />
                                <span>
                                  <strong>{account.name}</strong>
                                  <small>
                                    {account.email ?? (account.isLoggedIn ? moriOperatorUiText("已登录") : moriOperatorUiText("需要登录"))}
                                  </small>
                                </span>
                                <span className="mori-account-meta">
                                  {quota
                                    ? moriOperatorUiText("已用 {{v0}}%", {v0: Math.round(quota.usedPercent)})
                                    : account.isLoggedIn
                                      ? moriOperatorUiText("已登录")
                                      : moriOperatorUiText("需要登录")}
                                  {index >= 0 ? (
                                    <small>{index === 0 ? moriOperatorUiText("首选账号") : moriOperatorUiText("备用 {{v0}}", {v0: index})}</small>
                                  ) : null}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {unavailableAccountIds.map((id) => (
                        <label key={id} className="mori-account is-selected">
                          <input
                            type="checkbox"
                            checked
                            onChange={() =>
                              patch(
                                "accountIds",
                                settings.accountIds.filter((item) => item !== id),
                              )
                            }
                          />
                          <span>
                            <strong>{t("moriUi.moriAssistant.missingAccount")}</strong>
                            <small>{id}</small>
                          </span>
                          <span className="mori-account-meta">
                            {t("moriUi.moriAssistant.uncheckToRemove")}
                          </span>
                        </label>
                      ))}
                      {missingAccount ? (
                        <p className="mori-field-error">{t("moriUi.moriAssistant.selectAccountHint")}</p>
                      ) : null}
                      {unavailableAccountIds.length ? (
                        <p className="mori-field-error">{t("moriUi.moriAssistant.removeMissingHint")}</p>
                      ) : null}
                      {snapshot.accounts.length > 0 ? (
                        <SettingsButton variant="ghost" type="button" onClick={manageAccounts}>
                          {t("moriUi.moriAssistant.manageAccounts")}
                          <ExternalLink size={12} />
                        </SettingsButton>
                      ) : null}
                      <SettingsGroup>
                        <SettingsRow
                          label={t("moriUi.moriAssistant.accountRotation")}
                          control={(controlProps) => (
                            <Switch
                              {...controlProps}
                              checked={settings.autoSwitchAccounts}
                              onCheckedChange={(checked) => patch("autoSwitchAccounts", checked)}
                            />
                          )}
                        />
                      </SettingsGroup>
                    </SettingsSection>
                  ) : null}
                </>
                    )}
                  </>
              ) : null}
              {tab === "workspace" ? <SettingsSection className="mori-settings-section" title={moriOperatorUiText("工作区与本地项目")}>
                  <p className="mori-workspace-note">
                    <FolderOpen size={14} />
                    <span title={snapshot.workspacePath}>{snapshot.workspacePath}</span>
                  </p>
                  <label>
                    <span>{t("moriUi.moriAssistant.workspaceGitRemote")}</span>
                    <SettingsInput
                      value={settings.workspaceGitRemote}
                      onChange={(event) => patch("workspaceGitRemote", event.target.value)}
                      placeholder="git@github.com:owner/repository.git"
                      spellCheck={false}
                    />
                  </label>
                  <div className="mori-settings-grid">
                    <label>
                      {moriOperatorUiText("可访问的本地项目")}
                      <SettingsSelect
                        value={settings.projectScopeMode}
                        onChange={(event) =>
                          patch(
                            "projectScopeMode",
                            event.target.value as MoriAssistantSettings["projectScopeMode"],
                          )
                        }
                      >
                        <option value="all">
                          {isPersonal ? moriOperatorUiText("全部本地项目（推荐）") : moriOperatorUiText("全部本地项目")}
                        </option>
                        <option value="allowlist">{moriOperatorUiText("仅允许指定的项目")}</option>
                      </SettingsSelect>
                      <small>{moriOperatorUiText("控制该助理可以查看哪些本地项目及其相关记忆和任务。")}</small>
                    </label>
                  </div>
                </SettingsSection> : null}
              {tab === "collaboration" && !isPersonal ? <SettingsSection className="mori-settings-section" title={moriOperatorUiText("同群助理协作")}>
                <SettingsGroup>
                    {!isPersonal && <SettingsRow
                      label={moriOperatorUiText("同群多工作助理协作")}
                      description={moriOperatorUiText("允许在共享飞书群中与已授权的助理协作。其他助理不能代替成员授权。")}
                      control={props => <Switch {...props} checked={settings.groupPeerCollaboration.enabled}
                        disabled={locked} onCheckedChange={enabled => patch("groupPeerCollaboration", { ...settings.groupPeerCollaboration, enabled })} />}
                    />}
                </SettingsGroup>
              </SettingsSection> : null}
              {tab === "instructions" ? (
                <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.nameAndInstructions")}>
                    <div className="mori-customization-role-fields">
                      <MoriAvatarSettings value={settings.avatar}
                        defaultMascot={defaultBuiltinMascotForAssistant(isPersonal?"personal":"work")}
                        allowCustomImage={!isPersonal}
                        disabled={locked} onBusyChange={setAvatarBusy}
                        onChange={value=>patch("avatar",value)}/>
                      <div className="mori-settings-grid">
                        <label>
                          {t("moriUi.moriAssistant.name")}
                          <SettingsInput
                            value={settings.name}
                            maxLength={60}
                            aria-invalid={!settings.name.trim()}
                            onChange={(event) => patch("name", event.target.value)}
                          />
                        </label>
                        <label>
                          {isPersonal ? moriOperatorUiText("身份标签") : moriOperatorUiText("角色头衔")}
                          <SettingsInput
                            value={settings.roleTitle}
                            maxLength={60}
                            placeholder={isPersonal ? moriOperatorUiText("个人助理") : moriOperatorUiText("如：研发伙伴 / 产品文档伙伴")}
                            onChange={(event) => patch("roleTitle", event.target.value)}
                          />
                        </label>
                      </div>
                      <label>
                        {isPersonal ? moriOperatorUiText("简介与风格说明（可选）") : moriOperatorUiText("职责简介（用于区分不同工作伙伴的分工）")}
                        <SettingsInput
                          value={settings.roleDescription}
                          maxLength={500}
                          placeholder={
                            isPersonal
                              ? moriOperatorUiText("例如：回答简洁直接，帮我处理日常与个人事务…")
                              : moriOperatorUiText("一句话描述该工作伙伴负责什么…")
                          }
                          onChange={(event) => patch("roleDescription", event.target.value)}
                        />
                      </label>
                      <label>
                        {t("moriUi.moriAssistant.instructions")}
                        <SettingsTextarea
                          rows={4}
                          value={settings.instructions}
                          onChange={(event) => patch("instructions", event.target.value)}
                        />
                      </label>
                    </div>
                </SettingsSection>
              ) : null}
              {tab === "mcp" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={t("moriUi.moriAssistant.mcpServices")}
                  description={t("moriUi.moriAssistant.mcpPermissionsHint")}
                >
                  <SettingsGroup>
                    {snapshot.mcpServers.map((server) => (
                      <SettingsRow
                        key={server.id}
                        label={server.name}
                        description={`${server.transport.toUpperCase()}${server.reason ? ` · ${server.reason}` : ""}`}
                        control={(controlProps) => (
                          <SettingsSelect
                            {...controlProps}
                            value={
                              settings.mcpServerIds.includes(server.id)
                                ? (settings.mcpApprovalModes[server.id] ?? "always_ask")
                                : "disabled"
                            }
                            disabled={
                              locked || (!server.available && !settings.mcpServerIds.includes(server.id))
                            }
                            onChange={(event) =>
                              setMcpAccess(server.id, event.target.value as MoriMcpApprovalMode | "disabled")
                            }
                          >
                            <option value="disabled">{t("moriUi.moriAssistant.disabled")}</option>
                            <option value="always_ask" disabled={!server.available}>
                              {t("moriUi.moriAssistant.askEveryTime")}
                            </option>
                            <option value="always_allow" disabled={!server.available}>
                              {t("moriUi.moriAssistant.alwaysAllow")}
                            </option>
                          </SettingsSelect>
                        )}
                      />
                    ))}
                    {settings.mcpServerIds
                      .filter((id) => !snapshot.mcpServers.some((server) => server.id === id))
                      .map((id) => (
                        <SettingsRow
                          key={id}
                          label={t("moriUi.moriAssistant.deletedMcpServices")}
                          description={t("moriUi.moriAssistant.removeMissingMcpHint")}
                          control={(controlProps) => (
                            <input
                              {...controlProps}
                              type="checkbox"
                              checked
                              onChange={() => setMcpAccess(id, "disabled")}
                            />
                          )}
                        />
                      ))}
                  </SettingsGroup>
                  <p className="mori-settings-note">
                    {snapshot.mcpServers.length
                      ? moriOperatorUiText("已启用 {{v0}} 个服务。可在全局 MCP 设置中添加和管理服务。", {v0: settings.mcpServerIds.length})
                      : moriOperatorUiText("尚未配置 MCP 服务，请先在全局 MCP 设置中添加服务。")}
                  </p>
                  {onOpenMcp ? (
                    <SettingsButton variant="secondary" type="button" onClick={onOpenMcp}>
                      {t("moriUi.moriAssistant.manageMcpServices")}
                      <ChevronRight size={13} />
                    </SettingsButton>
                  ) : null}
                </SettingsSection>
              ) : null}
              {tab === "skills" ? (
                <MoriSkillsSettings
                  workspacePath={snapshot.workspacePath}
                  selected={settings.skillKeys}
                  disabled={locked}
                  onToggle={setSkillSelected}
                  onToggleMany={setSkillsSelected}
                />
              ) : null}
              {tab === "browser" ? (
                <SettingsSection
                  className="mori-settings-section"
                  title={t("settings.browser")}
                  description={
                    <>
                      {t("moriUi.moriAssistant.egoLiteHint")}{" "}
                      <a href={EGO_LITE_GUIDE_URL} target="_blank" rel="noreferrer">
                        {t("moriUi.moriAssistant.egoLiteGuide")}
                      </a>
                    </>
                  }
                >
                  <SettingsGroup>
                    <SettingsRow
                      label={t("moriUi.moriAssistant.builtInBrowser")}
                      description={moriOperatorUiText("{{v0}} 登录状态与浏览记录独立保存，与其他助理互不干扰。", {v0: t("moriUi.moriAssistant.builtInBrowserHint")})}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.builtInBrowserEnabled}
                          disabled={locked}
                          onCheckedChange={(checked) => patch("builtInBrowserEnabled", checked)}
                        />
                      )}
                    />
                  </SettingsGroup>
                </SettingsSection>
              ) : null}
              {tab === "computer" ? (
                <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.computerUse")}>
                  <SettingsGroup><SettingsRow label={moriOperatorUiText("本机电脑操作")}
                    description={isPersonal?moriOperatorUiText("允许个人助理协助操作你的电脑。"):moriOperatorUiText("默认关闭。仅在确实需要时允许工作助理操作当前电脑。")}
                    control={props=><Switch {...props} checked={settings.computerUseEnabled} onCheckedChange={checked=>patch("computerUseEnabled",checked)}/>}/>
                  </SettingsGroup>
                  <div className="mori-computer-capability">
                    <div>
                      <Monitor size={16} />
                      <strong>{t("moriUi.moriAssistant.computerUse")}</strong>
                      <span
                        className={`mori-status-pill ${snapshot.computerUse.available ? "is-ready" : ""}`}
                      >
                        {snapshot.computerUse.available
                          ? moriOperatorUiText("已接入")
                          : snapshot.computerUse.enabled
                            ? moriOperatorUiText("不可用")
                            : moriOperatorUiText("未开启")}
                      </span>
                    </div>
                    <p>
                      {snapshot.computerUse.available
                        ? moriOperatorUiText("可让 Mori 查看和操作本机应用。{{v0}}", {v0: snapshot.computerUse.actionApprovalMode === "always_ask" ? moriOperatorUiText("点击、输入等操作会先征求你的确认。") : moriOperatorUiText("操作沿用电脑操作设置中的始终允许模式。")})
                        : snapshot.computerUse.reason ? moriOperatorUiText(snapshot.computerUse.reason) : undefined}
                    </p>
                    {onOpenComputerUse ? (
                      <SettingsButton variant="secondary" type="button" onClick={onOpenComputerUse}>
                        {t("moriUi.moriAssistant.computerUseSettings")}
                        <ChevronRight size={13} />
                      </SettingsButton>
                    ) : (
                      <small>{t("moriUi.moriAssistant.computerUseHint")}</small>
                    )}
                  </div>
                </SettingsSection>
              ) : null}
              {tab === "desktop" && isPersonal ? (
                <>
                <SettingsSection className="mori-settings-section" title={t("moriUi.moriAssistant.invoke")}>
                  <SettingsGroup>
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.desktopBall")}</>}
                      description={<>{t("moriUi.moriAssistant.desktopBallHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.floatingEnabled}
                          onCheckedChange={(checked) => patch("floatingEnabled", checked)}
                          aria-label={t("moriUi.moriAssistant.desktopBall")}
                        />
                      )}
                    />
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.keepRunning")}</>}
                      description={<>{t("moriUi.moriAssistant.keepRunningHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.backgroundEnabled}
                          onCheckedChange={(checked) => patch("backgroundEnabled", checked)}
                          aria-label={t("moriUi.moriAssistant.keepRunning")}
                        />
                      )}
                    />
                  </SettingsGroup>
                  <p className="mori-settings-hint">{t("moriUi.moriAssistant.shortcutHint")}</p>
                </SettingsSection>
                <MoriFloatingPetSettings settings={settings} onPatch={patch}/>
                </>
              ) : null}
              {tab === "wechat" ? (
                <section className="mori-settings-section mori-wechat">
                  <SettingsGroup>
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.wechatInvoke")}</>}
                      description={<>{t("moriUi.moriAssistant.wechatHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps}
                          checked={settings.wechatEnabled}
                          onCheckedChange={(checked) => patch("wechatEnabled", checked)}
                          aria-label={t("moriUi.moriAssistant.wechatInvoke")}
                        />
                      )}
                    />
                  </SettingsGroup>
                  <div className="mori-wechat-connection">
                    <span
                      className={`mori-status-pill ${snapshot.wechat.status === "connected" ? "is-ready" : ""}`}
                    >
                      {
                        moriOperatorUiText({
                          connected: "微信已连接",
                          waiting: "等待扫码",
                          disconnected: "尚未连接",
                          error: "连接异常",
                        }[snapshot.wechat.status])
                      }
                    </span>
                    {snapshot.wechat.qrContent ? (
                      <div className="mori-qr">
                        <QRCodeSVG value={snapshot.wechat.qrContent} size={172} />
                      </div>
                    ) : (
                      <MessageCircle size={32} className="mori-muted" />
                    )}
                    <strong>
                      {snapshot.wechat.status === "connected"
                        ? moriOperatorUiText("可以从微信发消息了")
                        : snapshot.wechat.status === "waiting"
                          ? moriOperatorUiText("用微信扫一扫，确认连接")
                          : moriOperatorUiText("把 Mori 带到微信")}
                    </strong>
                    <p>
                      {snapshot.wechat.status === "connected"
                        ? moriOperatorUiText("保持桌面端运行、电脑唤醒并联网。")
                        : moriOperatorUiText("启用后生成二维码，使用微信扫码连接。")}
                    </p>
                    <div className="mori-settings-actions">
                      <SettingsButton
                        variant="primary"
                        type="button"
                        disabled={!settings.enabled || !settings.wechatEnabled || invalid}
                        onClick={() =>
                          void action(async () => {
                            if (dirty) await persist();
                            await desktopApi().moriAssistantBindWechat();
                          })
                        }
                      >
                        {snapshot.wechat.status === "connected"
                          ? moriOperatorUiText("重新连接")
                          : snapshot.wechat.status === "waiting"
                            ? moriOperatorUiText("刷新二维码")
                            : dirty
                              ? moriOperatorUiText("保存并生成二维码")
                              : moriOperatorUiText("生成登录二维码")}
                      </SettingsButton>
                      {snapshot.wechat.status !== "disconnected" ? (
                        <SettingsButton
                          variant="secondary"
                          type="button"
                          onClick={() => void action(() => desktopApi().moriAssistantDisconnectWechat())}
                        >
                          {t("moriUi.moriAssistant.disconnect")}
                        </SettingsButton>
                      ) : null}
                    </div>
                    {!settings.enabled || !settings.wechatEnabled ? (
                      <small>{t("moriUi.moriAssistant.qrPrerequisite")}</small>
                    ) : null}
                  </div>
                  {snapshot.wechat.error ? (
                    <p role="alert" className="mori-error">
                      {snapshot.wechat.error}
                    </p>
                  ) : null}
                  {snapshot.wechat.feedbackError ? (
                    <p role="status" className="mori-muted">
                      {snapshot.wechat.feedbackError}
                    </p>
                  ) : null}
                  <p className="mori-muted">{t("moriUi.moriAssistant.typingHint")}</p>
                  <p className="mori-muted">{t("moriUi.moriAssistant.wechatFormats")}</p>
                </section>
              ) : null}
            </fieldset>
            {tab === "vault" ? (
              <MoriVaultSettings
                onModalStateChange={setIndependentForm}
                assistantId={effectiveAssistantId}
                writeApprovalMode={settings.vaultWriteApprovalMode}
                writeApprovalDisabled={locked}
                onWriteApprovalModeChange={(mode) => patch("vaultWriteApprovalMode", mode)}
              />
            ) : null}
            {tab === "feishu" ? (
              <MoriOperatorFeishuSettings
                ref={feishuSettingsRef}
                assistantId={effectiveAssistantId}
                assistantKind={isPersonal ? "personal" : "work"}
                disabled={busy}
                onStateChange={handleFeishuStateChange}
              />
            ) : null}
            {isIndependentTab ? (
              !operatorSnapshot ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "20px 0", opacity: 0.78 }}>
                  {operatorError ? (
                    <p role="alert" className="mori-error" style={{ margin: 0 }}>{operatorError}</p>
                  ) : (
                    <>
                      <LoaderCircle size={14} className="spinning" />
                      <span>{operatorLoading ? moriOperatorUiText("正在加载数据…") : moriOperatorUiText("正在准备数据…")}</span>
                    </>
                  )}
                </div>
              ) : !isPersonal && !operatorActivated && (tab === "policy" || tab === "projects" || tab === "members") ? (
                <MoriOperatorOnboarding
                  assistantName={settings.name}
                  roleTitle={settings.roleTitle}
                  busy={activationBusy}
                  error={error || operatorError}
                  onActivate={handleActivateWorkInSettings}
                />
              ) : tab === "work_rules" && operatorSnapshot.workRules ? (
                <SettingsSection className="mori-settings-section" title={moriOperatorUiText("任务规则")}
                  description={moriOperatorUiText("规则从下一次事件生效。选择后立即保存。")}>
                  <SettingsGroup>
                    {(Object.keys(WORK_EVENTS) as WorkEvent[]).map(event => (
                      <SettingsRow key={event} label={moriOperatorUiText(WORK_EVENTS[event])}
                        control={props => <SettingsSelect {...props} value={operatorSnapshot.workRules![event]} disabled={busy}
                          onChange={e => {const next=e.target.value as WorkAction;void action(async()=>{
                            await desktopApi().moriOperatorSetWorkRule(effectiveAssistantId,event,next);
                            await reloadOperator();
                          });}}>
                          {Object.entries(WORK_ACTIONS).filter(([value]) => value!=="auto" || event==="completed").map(([value,label]) =>
                            <option key={value} value={value}>{moriOperatorUiText(label)}</option>)}
                        </SettingsSelect>} />
                    ))}
                  </SettingsGroup>
                  {(error || operatorError) && <p role="alert" className="mori-error">{error || operatorError}</p>}
                </SettingsSection>
              ) : tab === "memory" ? (
                <MoriOperatorMemoryTab
                  onModalStateChange={setIndependentForm}
                  assistantId={effectiveAssistantId}
                  assistantKind={isPersonal ? "personal" : "work"}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "knowledge" ? (
                <MoriOperatorKnowledgeTab
                  onModalStateChange={setIndependentForm}
                  onOpenFeishuSettings={() => openCustomization("feishu")}
                  onOpenMemory={() => openCustomization("memory")}
                  assistantId={effectiveAssistantId}
                  assistantKind={isPersonal ? "personal" : "work"}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "policy" ? (
                <MoriOperatorPolicyTab
                  onModalStateChange={setIndependentForm}
                  assistantId={effectiveAssistantId}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "projects" ? (
                <MoriOperatorProjectsTab
                  onModalStateChange={setIndependentForm}
                  assistantId={effectiveAssistantId}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : tab === "members" ? (
                <MoriOperatorMembersTab
                  onModalStateChange={setIndependentForm}
                  assistantId={effectiveAssistantId}
                  snapshot={operatorSnapshot}
                  onReload={reloadOperator}
                />
              ) : null
            ) : null}
          </div>
          {!isIndependentTab || dirty ? (
          <div className="mori-settings-savebar">
            {shortcutConflicts?.["mori-floating"] ? (
              <p className="mori-error" role="status">
                {t("moriUi.moriAssistant.shortcutConflict")}
              </p>
            ) : null}
            {error ? (
              <p className="mori-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="mori-settings-actions">
              <span role="status" className="mori-save-status">
                {busy || feishuForm.saving ? (
                  moriOperatorUiText("正在处理…")
                ) : anyUnsaved ? (
                  moriOperatorUiText("有未保存的更改")
                ) : saved ? (
                  <>
                    <Check size={13} />
                    {t("moriUi.moriAssistant.saved")}
                  </>
                ) : (
                  moriOperatorUiText("设置已同步")
                )}
              </span>
              {anyUnsaved ? (
                <SettingsButton
                  variant="secondary"
                  type="button"
                  disabled={locked || feishuForm.saving}
                  onClick={() => {
                    if (isFeishuTab) feishuSettingsRef.current?.discard();
                    draftBase.current = snapshot.settings;
                    setSettings(snapshot.settings);
                    setError("");
                    setSaved(false);
                  }}
                >
                  {t("moriUi.moriAssistant.discard")}
                </SettingsButton>
              ) : null}
              <SettingsButton
                variant="primary"
                type="button"
                disabled={saveDisabled}
                onClick={() =>
                  void action(async () => {
                    // One 保存设置 for this dialog: assistant settings and the Feishu form
                    // each persist when they have pending edits, so neither is silently dropped.
                    if (dirty) await persist();
                    if (isFeishuTab && feishuForm.canSave) await feishuSettingsRef.current?.save();
                  })
                }
              >
                {busy || feishuForm.saving ? <LoaderCircle size={14} className="spinning" /> : null}
                {t("moriUi.moriAssistant.saveSettings")}
              </SettingsButton>
            </div>
          </div>
          ) : null}
        </div>
      </div>
      )}
    </SettingsPage>
  );
}

const LazyFileViewer = lazy(() =>
  import("./WorkspaceFileViewer").then(({ WorkspaceFileViewer }) => ({ default: WorkspaceFileViewer })),
);

const EMPTY_MORI_SKILLS = new Map();

/** The standalone pet window has no workspace cards, feed panel split or main-window
 * settings route, so those main-window props stay optional. The main window always
 * passes its real layout and card target. */
const FLOATING_WINDOW_LAYOUT: ConversationWorkspaceLayoutOptions = {
  hasWorkspacePanel: false,
  cardsDocked: false,
  feedPanelLayout: false,
};

export function MoriAssistantPanel({
  assistantId: controlledAssistantId,
  assistantSelectionPending=false,
  onActiveAssistantChange,
  floating = false,
  layout = FLOATING_WINDOW_LAYOUT,
  cardsTarget = null,
  cardsOpen = false,
  onOpenCards,
  onCloseCards,
  onOpenAppSettings,
  settingsOpen = false,
  cardsControl = null,
  browserFullscreen = false,
  onBrowserEnabledChange,
  onOpenAssistantBrowser,
  onWorkspaceChange,
  chatRequest,
  onChatRequestConsumed,
}: {
  assistantId?: string;
  assistantSelectionPending?:boolean;
  onActiveAssistantChange?: (assistantId: string) => void;
  floating?: boolean;
  layout?: ConversationWorkspaceLayoutOptions;
  cardsTarget?: HTMLElement | null;
  cardsOpen?: boolean;
  onOpenCards?: () => void;
  onCloseCards?: () => void;
  onOpenAppSettings?: (section: AssistantGlobalSettings) => void;
  settingsOpen?: boolean;
  cardsControl?: ReactNode;
  browserFullscreen?: boolean;
  onBrowserEnabledChange?: (enabled: boolean) => void;
  onOpenAssistantBrowser?: (assistantId:string,browserId?:string)=>void;
  onWorkspaceChange?: (workspace: { id: string; path: string }) => void;
  /** Menu-bar tray open: show the selected assistant’s conversation and activity. */
  chatRequest?: { assistantId: string; nonce: number;historyThreadId?:string };
  onChatRequestConsumed?: (nonce: number) => void;
}) {
  const { t } = useTranslation();
  useKeyboardShortcuts();
  const { assistants, activeId: registryActiveId, registryReady, registryError, refreshRegistry } = useAssistantsRegistry();
  const activeAssistantId = floating
    ? PERSONAL_ASSISTANT_ID
    : (controlledAssistantId ?? registryActiveId ?? PERSONAL_ASSISTANT_ID);
  const activeAssistantProfile = useMemo(
    () => assistants.find((item) => item.id === activeAssistantId),
    [assistants, activeAssistantId],
  );
  const isPersonalAssistant = activeAssistantId === PERSONAL_ASSISTANT_ID;
  const selectionEpoch=useRef(0);
  const [selection,setSelection]=useState<{assistantId:string;pending:boolean;error?:string}>();
  const pendingSelection=selection?.assistantId===activeAssistantId?selection:undefined;
  const selectionReady=floating||(!assistantSelectionPending&&registryReady&&(!pendingSelection||!pendingSelection.pending&&!pendingSelection.error));

  // One navigation choice for the sidebar and main pane, scoped to the selected
  // assistant. The old home/groups default was not persisted; an absent or
  // previous-assistant choice always lands on Activity and its conversation.
  const [navigation, setNavigation] = useState<{ assistantId: string; tab: MoriSidebarTab }>();
  const sidebarTab = navigation?.assistantId === activeAssistantId ? navigation.tab : "topics";
  const setSidebarTab = (tab: MoriSidebarTab) => setNavigation({ assistantId: activeAssistantId, tab });
  const [customization, setCustomization] = useState<{ assistantId: string; tab: MoriCustomizationLocation }>();
  const [creatingAssistant,setCreatingAssistant]=useState(false);
  const [removalTarget,setRemovalTarget]=useState<string>();
  const openCustomization = (tab: MoriCustomizationLocation) => {
    setSidebarTab("customize");
    if(!floating)onOpenCards?.();
    setCustomization({ assistantId: activeAssistantId, tab });
  };
  useEffect(()=>{
    if(!floating&&!cardsOpen&&customization?.assistantId===activeAssistantId)onOpenCards?.();
  },[floating,cardsOpen,customization?.assistantId,activeAssistantId,onOpenCards]);
  const [historyTarget,setHistoryTarget]=useState<{assistantId:string;session:TopicSidebarSession}>();
  useEffect(() => {
    setNavigation(current => current?.assistantId === activeAssistantId ? current : undefined);
    setCustomization(current=>current?.assistantId===activeAssistantId?current:undefined);
    setHistoryTarget(current=>current?.assistantId===activeAssistantId?current:undefined);
    setRemovalTarget(current=>current===activeAssistantId?current:undefined);
  }, [activeAssistantId]);
  const selectAssistant = useCallback(
    async (nextId: string) => {
      if(floating)return;
      const seq=++selectionEpoch.current;
      setSelection({assistantId:nextId,pending:true});
      setNavigation({assistantId:nextId,tab:"topics"});
      onActiveAssistantChange?.(nextId);
      try{
        const confirmed=await desktopApi().moriAssistantsActiveSet(nextId);
        if(seq!==selectionEpoch.current)return;
        if(confirmed!==nextId)throw Error(moriOperatorUiText("未能确认所选助理。"));
        setSelection({assistantId:nextId,pending:false});
      }catch(caught){
        if(seq===selectionEpoch.current)setSelection({assistantId:nextId,pending:false,error:caught instanceof Error?caught.message:String(caught)});
      }
    },
    [floating, activeAssistantId, onActiveAssistantChange],
  );

  const openAssistantCreation=()=>setCreatingAssistant(true);
  const openAssistantRemoval=()=>{
    if(floating||!activeAssistantProfile||activeAssistantProfile.kind!=="work"||activeAssistantProfile.removalBlocked!==false)return;
    setCustomization(undefined);
    setRemovalTarget(activeAssistantId);
  };
  const createdAssistant=(id:string)=>{
    setCreatingAssistant(false);
    void refreshRegistry().then(()=>selectAssistant(id)).then(()=>{
      setNavigation({assistantId:id,tab:"customize"});
      onOpenCards?.();
      setCustomization({assistantId:id,tab:"setup"});
    });
  };
  const removedAssistant=(id:string)=>{
    setRemovalTarget(undefined);
    setCustomization(undefined);
    void refreshRegistry().then(()=>selectAssistant(id));
  };

  const { snapshot, error, setError, refresh } = useAssistant(true, activeAssistantId, selectionReady);
  const workspaceId = snapshot?.assistantId ?? PERSONAL_ASSISTANT_ID;
  const workspacePath = snapshot?.workspacePath;
  useLayoutEffect(() => {
    if (workspacePath) onWorkspaceChange?.({ id: workspaceId, path: workspacePath });
  }, [onWorkspaceChange, workspaceId, workspacePath]);
  // The standalone window has no App task drawer to receive file links.
  const [floatingFile, setFloatingFile] = useState<WorkspaceFileReference & { requestId: number }>();
  useEffect(() => {
    if (!floating) return;
    const openFile = (event: Event) => {
      const reference = (event as CustomEvent<WorkspaceFileReference>).detail;
      if (reference?.path) setFloatingFile(current => ({ ...reference, requestId: (current?.requestId ?? 0) + 1 }));
    };
    window.addEventListener(WORKSPACE_FILE_REFERENCE_EVENT, openFile);
    return () => window.removeEventListener(WORKSPACE_FILE_REFERENCE_EVENT, openFile);
  }, [floating]);
  const browserEnabled = snapshot?.assistantId===activeAssistantId ? snapshot.settings.builtInBrowserEnabled : undefined;
  useEffect(() => {
    onBrowserEnabledChange?.(browserEnabled===true);
  }, [browserEnabled, onBrowserEnabledChange]);
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [routePending, setRoutePending] = useState(false);
  const configSavingRef = useRef(false);
  const configAssistantRef = useRef(activeAssistantId);
  configAssistantRef.current = activeAssistantId;
  const [answering, setAnswering] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const [composerAgentSilenceVisible, setComposerAgentSilenceVisible] = useState(false);
  const [thinkingDisplayMode, setThinkingDisplayMode] = useState<ThinkingDisplayMode>(
    () => readStoredThinkingDisplayPreferences().mode,
  );
  const [followUpDeliveryMode, setFollowUpDeliveryMode] = useState<FollowUpDeliveryMode>("steer");
  const [editingFollowUpId, setEditingFollowUpId] = useState<string>();
  const [followUpPauseBusy, setFollowUpPauseBusy] = useState(false);
  const [followUpCancelBusyId, setFollowUpCancelBusyId] = useState<string>();
  const [followUpEscalateBusyId, setFollowUpEscalateBusyId] = useState<string>();
  const savedDraftBeforeEditRef = useRef<string>("");
  const editVersionRef = useRef<number | undefined>(undefined);
  const openAssistantWizard = () => openCustomization("setup");
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    if (!floating) return;
    return window.eco?.onMoriAssistantOpenRequested?.(historyThreadId => {
      setCustomization(undefined);
      setFloatingFile(undefined);
      setHistoryOpen(false);
      if(historyThreadId&&window.eco){
        void window.eco.moriTraySnapshot(PERSONAL_ASSISTANT_ID,historyThreadId).then(next=>{
          const session=next.sessions.find(s=>s.threadId===historyThreadId);
          if(session)setHistoryTarget({assistantId:PERSONAL_ASSISTANT_ID,session:{threadId:session.threadId,title:session.title,kind:"conversation"}});
        }).catch(()=>setHistoryTarget(undefined));
      }else setHistoryTarget(undefined);
    });
  }, [floating]);
  const historyRef = useRef<HTMLDivElement>(null);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const editor = useRef<ComposerSkillsInputHandle>(null);
  const composer = useRef<HTMLDivElement>(null);
  const { ref: composerInputOverlaysRef, height: composerInputOverlaysHeight } =
    useComposerInputOverlaysHeight();
  const composerInputOverlaysStyle = useMemo(
    () =>
      ({
        "--composer-input-overlays-height": `${floating ? 0 : composerInputOverlaysHeight}px`,
      }) as CSSProperties,
    [composerInputOverlaysHeight, floating],
  );
  const imageInput = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<ComposerImageAttachment[]>([]);
  const attachmentsRef = useRef<ComposerImageAttachment[]>([]);
  const attachmentRevision = useRef(0);
  const iconOnly = useComposerIconOnlyToolbar();
  const [older, setOlder] = useState<ConversationV2RendererState[]>([]);
  const [olderCursor, setOlderCursor] = useState<string>();
  const [olderDone, setOlderDone] = useState(false);
  const editorFocused = useRef(false);
  const latestDraft = useRef("");
  const draftDirty = useRef(false);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftWrite = useRef<Promise<void>>(Promise.resolve());
  const draftScope=useRef({assistantId:activeAssistantId,epoch:0});
  if(draftScope.current.assistantId!==activeAssistantId)draftScope.current={assistantId:activeAssistantId,epoch:draftScope.current.epoch+1};
  const end = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [feedContainer, setFeedContainer] = useState<HTMLDivElement | null>(null);
  const setFeedRef = useCallback((node: HTMLDivElement | null) => {
    feed.current = node;
    setFeedContainer(node);
  }, []);
  const feedEndAnchored = useRef(false);
  const handleFeedEndAnchorChange = useCallback((endAnchored: boolean) => {
    feedEndAnchored.current = endAnchored;
  }, []);
  const followEnd = useRef(true);
  const feedCacheRef = useRef<{ signature: string; state: ConversationV2RendererState } | undefined>(
    undefined,
  );
  const remoteDraft = snapshot?.draft;
  const sessionId = snapshot?.currentThreadId;
  const externalHistory = Boolean(snapshot?.sessions.find(s=>s.threadId===sessionId)?.imPlatform);
  const historyReadOnly=externalHistory||Boolean(snapshot&&sessionId!==snapshot.primaryDesktopThreadId);
  const previousSession = useRef<string | undefined>(undefined);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  const latestMessageBody = snapshot?.messages.at(-1)?.body;
  const pendingInput = snapshot?.pendingInput;
  const setFeedDetached = useCallback((detached: boolean) => {
    followEnd.current = !detached;
    feed.current?.classList.toggle("is-reading-detached", detached);
    setAwayFromEnd(detached);
  }, []);
  useEffect(() => {
    const syncThinking = () => setThinkingDisplayMode(readStoredThinkingDisplayPreferences().mode);
    const onStorage = (event: StorageEvent) => {
      if (event.key === THINKING_DISPLAY_STORAGE_KEY) syncThinking();
    };
    const syncWorkflow = () => {
      void desktopApi()
        .getWorkflowSettings()
        .then((workflow) => {
          if (workflow?.followUpDeliveryMode === "queue" || workflow?.followUpDeliveryMode === "steer") {
            setFollowUpDeliveryMode(workflow.followUpDeliveryMode);
          }
        })
        .catch(() => {});
    };
    syncThinking();
    syncWorkflow();
    window.addEventListener(THINKING_DISPLAY_CHANGE_EVENT, syncThinking);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", syncWorkflow);
    return () => {
      window.removeEventListener(THINKING_DISPLAY_CHANGE_EVENT, syncThinking);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", syncWorkflow);
    };
  }, []);
  useEffect(() => {
    if (editingFollowUpId) return;
    if (
      remoteDraft !== undefined &&
      (previousSession.current !== sessionId || (!editorFocused.current && !draftDirty.current))
    ) {
      setDraft(remoteDraft);
      latestDraft.current = remoteDraft;
    }
  }, [remoteDraft, sessionId, editingFollowUpId]);
  useEffect(() => {
    if (previousSession.current === sessionId) return;
    previousSession.current = sessionId;
    setOlder([]);
    setOlderCursor(undefined);
    setOlderDone(false);
    setEditingFollowUpId(undefined);
    feedCacheRef.current = undefined;
    setFeedDetached(false);
    setAnswer("");
  }, [sessionId, setFeedDetached]);
  useEffect(() => {
    if (pendingInput?.id) setAnswer("");
  }, [pendingInput?.id]);
  // Menu-bar tray open: select Activity so both the navigation and chat agree.
  // Consumed once per nonce so returning to the same assistant does not force chat.
  const consumedChatRequestRef = useRef(0);
  useEffect(() => {
    if (!chatRequest || chatRequest.nonce === consumedChatRequestRef.current) return;
    if (chatRequest.assistantId !== activeAssistantId) return;
    consumedChatRequestRef.current = chatRequest.nonce;
    setNavigation({ assistantId: activeAssistantId, tab: "topics" });
    if(chatRequest.historyThreadId&&window.eco){
      const id=chatRequest.historyThreadId;
      void window.eco.moriAssistantReadTopicSidebarHistory(activeAssistantId,id,"conversation").then(history=>{
        if(configAssistantRef.current===activeAssistantId)setHistoryTarget({assistantId:activeAssistantId,session:history.session});
      }).catch(()=>{/* Revoked history stays unavailable; primary chat is unchanged. */});
    }
    onChatRequestConsumed?.(chatRequest.nonce);
  }, [chatRequest, activeAssistantId, onChatRequestConsumed]);
  // Mark a desktop thread read only when this chat is actually rendered and
  // visible: macOS only, main chat, no history/settings or
  // browser-fullscreen overlay, window focused, feed node present and in the
  // viewport, snapshot matching this assistant/session, and scrolled to the end.
  const lastTrayMarkedRef = useRef("");
  const trayMarkStateRef = useRef({ snapshot, activeAssistantId, sessionId, historyOpen: !!historyTarget, customizationOpen: !!customization, settingsOpen, browserFullscreen });
  trayMarkStateRef.current = { snapshot, activeAssistantId, sessionId, historyOpen: !!historyTarget, customizationOpen: !!customization, settingsOpen, browserFullscreen };
  const maybeMarkTrayRead = useCallback(() => {
    if (window.eco?.platform !== "darwin" || !window.eco.moriTrayMarkRead) return;
    const state = trayMarkStateRef.current;
    const { snapshot, activeAssistantId, sessionId } = state;
    if (!snapshot?.currentThreadId || snapshot.currentThreadId !== sessionId) return;
    if (snapshot.assistantId !== activeAssistantId) return;
    if (snapshot.sessions.find((item) => item.threadId === sessionId)?.imPlatform) return;
    if (state.historyOpen || state.customizationOpen || state.settingsOpen || state.browserFullscreen) return;
    const node = feed.current;
    if (!node || !document.hasFocus() || document.visibilityState !== "visible") return;
    const rect = node.getBoundingClientRect();
    const visible = rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    const hasOverflow = node.scrollHeight > node.clientHeight + 1;
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    if (!shouldMarkTrayRead({ focused: true, hasNode: true, visible, hasOverflow, distanceFromBottom })) return;
    const key = `${activeAssistantId}::${snapshot.currentThreadId}::${snapshot.messages.at(-1)?.messageId ?? ""}::${snapshot.pendingInput?.id ?? ""}::${snapshot.status}`;
    if (lastTrayMarkedRef.current === key) return;
    lastTrayMarkedRef.current = key;
    void window.eco.moriTrayMarkRead(activeAssistantId, snapshot.currentThreadId).catch(() => {
      lastTrayMarkedRef.current = "";
    });
  }, []);
  useEffect(() => {
    maybeMarkTrayRead();
  }, [maybeMarkTrayRead, snapshot, feedContainer, settingsOpen, customization, historyTarget, browserFullscreen]);
  useEffect(() => {
    const container = feedContainer;
    if (!container) return;
    const onScroll = () => maybeMarkTrayRead();
    const onFocus = () => maybeMarkTrayRead();
    container.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("focus", onFocus);
    return () => {
      container.removeEventListener("scroll", onScroll);
      window.removeEventListener("focus", onFocus);
    };
  }, [feedContainer, maybeMarkTrayRead]);
  // Sidebar tab and modal changes must not replace the feed or reset its scroll.
  useEffect(() => {
    if (latestMessageBody !== undefined && followEnd.current && !feedEndAnchored.current)
      end.current?.scrollIntoView({ block: "end" });
  }, [latestMessageBody]);
  useLayoutEffect(() => {
    if (floating || !composerInputOverlaysHeight || !followEnd.current || feedEndAnchored.current) return;
    const container = feed.current;
    if (!container) return;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (Math.abs(container.scrollTop - maxScrollTop) > 1) {
      container.scrollTop = maxScrollTop;
    }
  }, [composerInputOverlaysHeight, floating]);
  /* Mirror App.tsx's immediate user-gesture detach so small upward wheel/touch/keyboard
   * moves immediately release virtual-core's end-anchor instead of fighting a 100px band. */
  useEffect(() => {
    const container = feedContainer;
    if (!container) return;
    container.classList.toggle("is-reading-detached", !followEnd.current);
    let lastScrollTop = container.scrollTop;
    let touchStartY: number | undefined;
    let scrollbarDragging = false;
    let userScrollUntil = 0;
    let userScrollDirection: "up" | "down" | null = null;
    const detachNow = () => {
      if (!followEnd.current) return;
      flushSync(() => setFeedDetached(true));
    };
    const onScroll = () => {
      const currentTop = container.scrollTop;
      const distanceFromBottom = container.scrollHeight - currentTop - container.clientHeight;
      const movingDown = currentTop > lastScrollTop;
      const movingUp = currentTop < lastScrollTop;
      lastScrollTop = currentTop;
      if (!followEnd.current) {
        const activeUserDown =
          performance.now() < userScrollUntil && userScrollDirection === "down" && movingDown;
        if ((activeUserDown || scrollbarDragging) && distanceFromBottom <= 24) {
          userScrollDirection = null;
          setFeedDetached(false);
        }
      } else if (scrollbarDragging && (movingUp || distanceFromBottom > 24)) {
        userScrollDirection = "up";
        detachNow();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      userScrollUntil = performance.now() + 500;
      if (event.deltaY < 0) {
        userScrollDirection = "up";
        detachNow();
      } else {
        userScrollDirection = "down";
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented) return;
      if (target instanceof Element) {
        if (target.closest("input, textarea, [contenteditable=true]")) return;
        if (event.key === " " && target.closest("button")) return;
      }
      if (event.key === "End") {
        event.preventDefault();
        userScrollDirection = null;
        setFeedDetached(false);
        end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
        return;
      }
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "up";
        detachNow();
      } else if (["ArrowDown", "PageDown", " "].includes(event.key)) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "down";
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch") {
        touchStartY = event.clientY;
      } else if (
        event.target === container &&
        event.clientX >= container.getBoundingClientRect().right - 20
      ) {
        scrollbarDragging = true;
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) scrollbarDragging = false;
      if (touchStartY === undefined) return;
      const deltaY = event.clientY - touchStartY;
      if (deltaY > 2) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "up";
        detachNow();
      } else if (deltaY < -2) {
        userScrollUntil = performance.now() + 500;
        userScrollDirection = "down";
      }
    };
    const onPointerUp = () => {
      scrollbarDragging = false;
      touchStartY = undefined;
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("wheel", onWheel, { passive: true });
    container.addEventListener("keydown", onKeyDown);
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("blur", onPointerUp);
    return () => {
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("keydown", onKeyDown);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", onPointerUp);
    };
  }, [feedContainer, sessionId, setFeedDetached]);
  /* The pet window has no workspace card for the session list, so its history
   * popover owns its own outside-click and Escape dismissal. */
  useEffect(() => {
    if (!historyOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !historyRef.current?.contains(event.target) &&
        !historyTriggerRef.current?.contains(event.target)
      )
        setHistoryOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setHistoryOpen(false);
      historyTriggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, [historyOpen]);
  const clearAttachments = useCallback(() => {
    attachmentRevision.current += 1;
    revokeComposerAttachmentPreviews(attachmentsRef.current);
    attachmentsRef.current = [];
    setAttachments([]);
  }, []);
  useEffect(
    () => () => {
      attachmentRevision.current += 1;
      revokeComposerAttachmentPreviews(attachmentsRef.current);
    },
    [],
  );
  const addImages = async (files: File[]) => {
    if (!snapshot?.settings.enabled || sending || sessionBusy) return;
    const revision = attachmentRevision.current;
    try {
      for (const file of files) {
        if (attachmentsRef.current.length >= COMPOSER_MAX_IMAGES) break;
        const image = await readImageFileAsAttachment(file);
        if (!image) {
          setError(t("app.imageDropUnsupported"));
          continue;
        }
        if (attachmentRevision.current !== revision || attachmentsRef.current.length >= COMPOSER_MAX_IMAGES) {
          revokeComposerAttachmentPreviews([image]);
          break;
        }
        attachmentsRef.current = [...attachmentsRef.current, image];
        setAttachments(attachmentsRef.current);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  const removeImage = (id: string) => {
    revokeComposerAttachmentPreviews(attachmentsRef.current.filter((image) => image.id === id));
    attachmentsRef.current = attachmentsRef.current.filter((image) => image.id !== id);
    setAttachments(attachmentsRef.current);
  };
  useEffect(() => {
    // Previous effect cleanup persisted the former assistant's scoped draft.
    // Nothing from that composer may survive into the next ready snapshot.
    draftDirty.current=false;editorFocused.current=false;latestDraft.current="";draftWrite.current=Promise.resolve();
    setDraft("");clearAttachments();setAnswer("");setEditingFollowUpId(undefined);setSending(false);
    setStopping(false);setAnswering(false);setRoutePending(false);setSessionBusy(false);
    const blur = () => {
      editorFocused.current = false;
    };
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("blur", blur);
      if(draftTimer.current)clearTimeout(draftTimer.current);
      const text=latestDraft.current,write=draftWrite.current;
      if(draftDirty.current)void write.catch(()=>{}).then(()=>desktopApi().moriAssistantSetDraft(text,activeAssistantId)).catch(()=>{});
    };
  }, [activeAssistantId,clearAttachments]);
  const perform = async (callback: () => Promise<unknown>) => {
    setError("");
    try {
      await callback();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  const changeDraft = (text: string) => {
    if(!snapshot||!selectionReady)return;
    setDraft(text);
    latestDraft.current = text;
    if (editingFollowUpId) return;
    draftDirty.current = true;
    if (draftTimer.current) clearTimeout(draftTimer.current);
    const scope=draftScope.current;
    draftTimer.current=setTimeout(()=>{
      if(draftScope.current!==scope)return;
      draftWrite.current=draftWrite.current.catch(()=>{}).then(()=>desktopApi().moriAssistantSetDraft(text,scope.assistantId)).then(()=>{
        if(draftScope.current===scope&&latestDraft.current===text)draftDirty.current=false;
      }).catch(caught=>{if(draftScope.current===scope)setError(String(caught));});
    },180);
  };
  const attachBrowser = useEffectEvent((id: string, selectedText?: string) => {
    if (!snapshot?.settings.enabled) return;
    const tab = t("moriUi.moriAssistant.browserTabInPrompt", { id });
    const reference = selectedText ? `${tab}\n> ${selectedText.replaceAll("\n", "\n> ")}\n` : tab;
    const draft = latestDraft.current;
    changeDraft(draft ? `${draft.trimEnd()}\n${reference} ` : `${reference} `);
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(latestDraft.current.length);
    });
  });
  const handleBrowserSelection = useEffectEvent((selection: BrowserSelection) => {
    const expectedScopeId = snapshot?.browserScopeId ?? moriBrowserScopeId(activeAssistantId);
    if (selection.scopeId === expectedScopeId) {
      attachBrowser(selection.browserId, selection.text || selection.name);
    }
  });
  useEffect(() => {
    const onAttach = (event: Event) => attachBrowser((event as CustomEvent<string>).detail);
    const onSelection = (event: Event) => {
      handleBrowserSelection((event as CustomEvent<BrowserSelection>).detail);
    };
    window.addEventListener(MORI_BROWSER_ATTACH_EVENT, onAttach);
    window.addEventListener(BROWSER_SELECTION_INSERT_EVENT, onSelection);
    return () => {
      window.removeEventListener(MORI_BROWSER_ATTACH_EVENT, onAttach);
      window.removeEventListener(BROWSER_SELECTION_INSERT_EVENT, onSelection);
    };
  }, []);
  const queuedFollowUps = snapshot?.pendingFollowUps ?? [];
  const queuePaused = Boolean(snapshot?.followUpQueuePaused);
  useEffect(() => {
    if (!editingFollowUpId) return;
    if (!queuedFollowUps.some((item) => item.id === editingFollowUpId)) {
      setEditingFollowUpId(undefined);
      const restored = savedDraftBeforeEditRef.current;
      savedDraftBeforeEditRef.current = "";
      setDraft(restored);
      latestDraft.current = restored;
    }
  }, [editingFollowUpId, queuedFollowUps]);
  const startEditingFollowUp = (followUp: ThreadPendingFollowUp) => {
    if (!followUp.contentVersion) {setError(moriOperatorUiText("排队消息已更新，请刷新后再试。")); return;}
    // Freeze the revision of the draft, not the latest version at the moment of saving it.
    editVersionRef.current = followUp.contentVersion;
    if (!editingFollowUpId) {
      savedDraftBeforeEditRef.current = latestDraft.current;
    }
    setEditingFollowUpId(followUp.id);
    setDraft(followUp.prompt);
    latestDraft.current = followUp.prompt;
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(followUp.prompt.length);
    });
  };
  const cancelEditingFollowUp = () => {
    if (!editingFollowUpId) return;
    setEditingFollowUpId(undefined);
    const restored = savedDraftBeforeEditRef.current;
    savedDraftBeforeEditRef.current = "";
    setDraft(restored);
    latestDraft.current = restored;
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(restored.length);
    });
  };
  const saveEditingFollowUp = async () => {
    if (!editingFollowUpId || !draft.trim() || sending) return;
    const id = editingFollowUpId;
    const nextPrompt = draft.trim();
    setSending(true);
    setError("");
    try {
      if (!editVersionRef.current) throw new Error(moriOperatorUiText("排队消息已更新，请刷新后再试。"));
      await desktopApi().moriAssistantFollowUpEdit({assistantId:activeAssistantId, followUpId:id, expectedContentVersion:editVersionRef.current, prompt:nextPrompt});
      setEditingFollowUpId(undefined);
      const restored = savedDraftBeforeEditRef.current;
      savedDraftBeforeEditRef.current = "";
      setDraft(restored);
      latestDraft.current = restored;
      await refresh();
      editor.current?.focus();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };
  const cancelQueuedFollowUp = async (followUp: ThreadPendingFollowUp) => {
    setFollowUpCancelBusyId(followUp.id);
    try {
      const version = followUp.contentVersion;
      if (!version) {setError(moriOperatorUiText("排队消息已更新，请刷新后再试。")); return;}
      await perform(() => desktopApi().moriAssistantFollowUpCancel({assistantId:activeAssistantId, followUpId:followUp.id, expectedContentVersion:version}));
    } finally {
      setFollowUpCancelBusyId(undefined);
    }
  };
  const escalateQueuedFollowUp = async (followUp: ThreadPendingFollowUp) => {
    setFollowUpEscalateBusyId(followUp.id);
    try {
      const version = followUp.contentVersion;
      if (!version) {setError(moriOperatorUiText("排队消息已更新，请刷新后再试。")); return;}
      await perform(() => desktopApi().moriAssistantFollowUpEscalate({assistantId:activeAssistantId, followUpId:followUp.id, expectedContentVersion:version}));
    } finally {
      setFollowUpEscalateBusyId(undefined);
    }
  };
  const reorderQueuedFollowUps = async (followUpIds: string[]) => {
    const expectedVersions: Record<string,number> = Object.create(null);
    for (const item of queuedFollowUps) {
      if (!item.contentVersion) {setError(moriOperatorUiText("排队消息已更新，请刷新后再试。")); return;}
      expectedVersions[item.id] = item.contentVersion;
    }
    await perform(() => desktopApi().moriAssistantFollowUpReorder({assistantId:activeAssistantId,followUpIds,expectedVersions}));
  };
  const toggleFollowUpQueuePaused = async (paused: boolean) => {
    setFollowUpPauseBusy(true);
    try {
      await perform(() => desktopApi().moriAssistantFollowUpPause(paused, activeAssistantId));
    } finally {
      setFollowUpPauseBusy(false);
    }
  };
  const send = async (deliveryOverride?: FollowUpDeliveryMode) => {
    if (historyReadOnly) return;
    if (editingFollowUpId) {
      await saveEditingFollowUp();
      return;
    }
    if (
      (!draft.trim() && !attachmentsRef.current.length) ||
      sending ||
      configSavingRef.current || routePending ||
      sessionBusy ||
      !snapshot?.settings.enabled
    )
      return;
    const text = draft;
    const sendScope=draftScope.current;
    attachmentRevision.current += 1;
    const images = toPromptImageAttachments(attachmentsRef.current);
    const deliveryMode = deliveryOverride ?? followUpDeliveryMode;
    setSending(true);
    setError("");
    if (draftTimer.current) clearTimeout(draftTimer.current);
    try {
      await draftWrite.current;
      await desktopApi().moriAssistantSend(text, crypto.randomUUID(), images, deliveryMode, activeAssistantId);
      if(draftScope.current!==sendScope)return;
      clearAttachments();
      if (latestDraft.current === text) {
        setDraft("");
        latestDraft.current = "";
        draftDirty.current = false;
        await desktopApi().moriAssistantSetDraft("", activeAssistantId);
      }
      setFeedDetached(false);
      editor.current?.focus();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      if(draftScope.current===sendScope)setSending(false);
    }
  };
  const flushDraft = async () => {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    const scope=draftScope.current,text=latestDraft.current,dirty=draftDirty.current,write=draftWrite.current;
    await write;
    if(dirty){
      await desktopApi().moriAssistantSetDraft(text,scope.assistantId);
      if(draftScope.current===scope&&latestDraft.current===text)draftDirty.current=false;
    }
  };
  const openSettings = () => void perform(async()=>{
    await flushDraft();setHistoryOpen(false);
    if(floating)openCustomization("directory");
    else {setSidebarTab("customize");onOpenCards?.();}
  });
  const olderMessages = async () => {
    const cursor = olderCursor ?? snapshot?.feed?.olderCursor;
    if (!cursor || olderLoading) return;
    const height = feed.current?.scrollHeight ?? 0;
    const top = feed.current?.scrollTop ?? 0;
    setOlderLoading(true);
    setFeedDetached(true);
    await perform(async () => {
      const page = await desktopApi().moriAssistantSnapshot(cursor, true, activeAssistantId);
      if (!page.feed || page.feed.conversationId !== sessionRef.current) return;
      const state = installConversationV2Bootstrap(page.feed);
      setOlder((current) => [state, ...current]);
      setOlderCursor(page.feed.olderCursor);
      setOlderDone(!page.feed.hasOlder);
      requestAnimationFrame(() => {
        if (feed.current) feed.current.scrollTop = top + feed.current.scrollHeight - height;
      });
    });
    setOlderLoading(false);
  };
  const openActivityHistory=(session:TopicSidebarSession)=>{
    if(sessionBusy||sending)return;
    setHistoryOpen(false);
    setHistoryTarget({assistantId:activeAssistantId,session});
  };
  const returnToPrimary=async()=>{
    if(sessionBusy||sending)return;
    setSessionBusy(true);
    await perform(async()=>{
      await flushDraft();
      await desktopApi().moriAssistantOpenMainConversation(activeAssistantId);
    });
    setSessionBusy(false);
  };
  const updateConfig = async (patch: Partial<MoriAssistantSettings>) => {
    if (configSavingRef.current || configAssistantRef.current !== activeAssistantId)
      throw new Error(t("moriUi.moriAssistant.busySettings"));
    configSavingRef.current = true;
    setConfigSaving(true);
    try {
      const latest = await desktopApi().moriAssistantSnapshot(undefined, false, activeAssistantId);
      if (configAssistantRef.current !== activeAssistantId || (latest.assistantId && latest.assistantId !== activeAssistantId) || latest.routeLocked || latest.status === "running" || latest.status === "waiting")
        throw new Error(t("moriUi.moriAssistant.busySettings"));
      const selectedAccount = patch.modelSource === "chatgpt" ? patch.accountIds?.[0] : undefined;
      const accountIds = selectedAccount ? [selectedAccount,...latest.settings.accountIds.filter(id=>id!==selectedAccount)] : patch.accountIds;
      await desktopApi().moriAssistantSaveSettings({ ...latest.settings, ...patch, ...(accountIds ? { accountIds } : {}) }, activeAssistantId);
      await refresh();
    } finally {
      configSavingRef.current = false;
      setConfigSaving(false);
    }
  };
  const insertPrompt = (text: string) => {
    changeDraft(text);
    editor.current?.focus();
  };
  const prepareFeishuImport = () => {
    const prompt = moriOperatorUiText("请把以下飞书文档收录到知识库，逐篇整理要点并告诉我导入结果。");
    const current = latestDraft.current;
    if (!current.startsWith(prompt)) changeDraft(`${prompt}\n${current}`);
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setCursor(latestDraft.current.length);
    });
  };
  const goToEnd = () => {
    setFeedDetached(false);
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  };
  const busy = snapshot?.status === "running" || snapshot?.status === "waiting";
  const conversationFeed = useMemo(() => {
    if (!snapshot?.feed) {
      feedCacheRef.current = undefined;
      return undefined;
    }
    const rawFeed = snapshot.feed;
    const signature = [
      rawFeed.conversationId,
      rawFeed.historyRevision,
      rawFeed.snapshotSeq,
      older.length,
      rawFeed.runs.map((run) => `${run.runId}:${run.status}`).join(","),
      rawFeed.tools.map((tool) => `${tool.toolCallId}:${tool.status}`).join(","),
      rawFeed.messages
        .map(
          (message) =>
            `${message.messageId}:${message.versionSeq}:${message.status}:${message.channel}:${message.body.length}`,
        )
        .join(","),
    ].join("|");
    if (feedCacheRef.current && feedCacheRef.current.signature === signature) {
      return feedCacheRef.current.state;
    }
    const current = installConversationV2Bootstrap(rawFeed);
    const messages = new Map(current.messages);
    const runs = new Map(current.runs);
    const tools = new Map(current.tools);
    const details = new Map(current.details);
    for (const page of older) {
      if (page.conversationId !== current.conversationId || page.historyRevision !== current.historyRevision)
        continue;
      for (const [id, message] of page.messages) if (!messages.has(id)) messages.set(id, message);
      for (const [id, run] of page.runs) if (!runs.has(id)) runs.set(id, run);
      for (const [id, tool] of page.tools) if (!tools.has(id)) tools.set(id, tool);
      for (const [id, detail] of page.details) if (!details.has(id)) details.set(id, detail);
    }
    const next = { ...current, messages, runs, tools, details };
    feedCacheRef.current = { signature, state: next };
    return next;
  }, [older, snapshot?.feed]);
  const messageLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const message of conversationFeed?.messages.values() ?? []) {
      if (message.role !== "user") continue;
      const source = snapshot?.sourceByMessage[message.messageId];
      const origin =
        source === "wechat"
          ? t("moriUi.moriAssistant.wechatMessageOrigin")
          : source === "feishu"
            ? moriOperatorUiText("来自飞书")
            : source === "schedule"
              ? t("scheduling.messageOrigin")
              : undefined;
      const status =
        message.status === "queued"
          ? t("moriUi.moriAssistant.messageQueued")
          : message.status === "cancelled"
            ? t("moriUi.moriAssistant.messageStopped")
            : undefined;
      if (origin || status) labels[message.messageId] = [origin, status].filter(Boolean).join(" · ");
    }
    return labels;
  }, [conversationFeed, snapshot?.sourceByMessage, t]);
  const hasFeedContent = Boolean(
    conversationFeed &&
      (conversationFeed.messages.size || conversationFeed.runs.size || conversationFeed.tools.size),
  );
  const settings = snapshot?.settings;
  const activeAccountId =
    settings?.modelSource === "chatgpt"
      ? (snapshot?.accountId ??
        settings.accountIds.find((id) => snapshot?.accounts.some((account) => account.id === id)) ??
        settings.accountIds[0])
      : undefined;
  const activeAccountName = activeAccountId
    ? snapshot?.accounts.find((account) => account.id === activeAccountId)?.name
    : undefined;
  const workGroupFeed=useWorkAssistantGroupFeed(isPersonalAssistant||!selectionReady?undefined:activeAssistantId);
  const panelReady=!!snapshot&&selectionReady&&(floating||!!activeAssistantProfile)&&(isPersonalAssistant||workGroupFeed.ready);
  const initialError=!floating&&(!registryReady||!activeAssistantProfile)?registryError:pendingSelection?.error??(!snapshot?error:!workGroupFeed.ready?workGroupFeed.error:"");
  const retryInitial=()=>{if(!floating&&(!registryReady||!activeAssistantProfile))void refreshRegistry();else if(pendingSelection?.error)void selectAssistant(activeAssistantId);else if(!snapshot)void refresh();else workGroupFeed.reload();};
  const hasWorkGroupMessages=Boolean(workGroupFeed.view?.messages.length);
  // Keep the newest actual communication nearest the single desktop input.
  // Groups are a separate read projection; neither aggregate group history nor
  // its replies are inserted into the native desktop conversation/model context.
  const workGroupLast=workGroupFeed.view?.messages.at(-1);
  const lastGroupAt=workGroupLast?.replies.reduce((at,r)=>r.at>at?r.at:at,workGroupLast.at)??"";
  const lastDesktopAt=(snapshot?.messages??[]).reduce((at,m)=>m.occurredAt&&m.occurredAt>at?m.occurredAt:at,"");
  const groupAfterDesktop=hasWorkGroupMessages&&(!lastDesktopAt||lastGroupAt>=lastDesktopAt);
  const latestGroupSignature=workGroupLast&&JSON.stringify([workGroupLast.key,workGroupLast.status,workGroupLast.text,
    workGroupLast.replies.map(r=>[r.key,r.at,r.text,r.recalled])]);
  useLayoutEffect(()=>{
    if(!groupAfterDesktop||!latestGroupSignature||!followEnd.current)return;
    // A group arrival is independent from latestMessageBody. This runs after
    // the new cards mount, even when the native feed's own end anchor is above them.
    const frame=requestAnimationFrame(()=>{if(followEnd.current)end.current?.scrollIntoView({block:"end"});});
    return ()=>cancelAnimationFrame(frame);
  },[groupAfterDesktop,latestGroupSignature,activeAssistantId]);
  const groupSection=workGroupFeed.view&&hasWorkGroupMessages?
    <WorkAssistantGroupFeed view={workGroupFeed.view} canShowMore={workGroupFeed.canShowMore} showMore={workGroupFeed.showMore} />:null;
  const conversationFeedContent = (
    <div className="activity-feed">
      <div className="activity-messages-shell">
        <div className="activity-messages mori-messages" ref={setFeedRef} tabIndex={0}>
          <div className="activity-feed-content" data-markdown-workspace={workspacePath}>
            {workGroupFeed.ready&&workGroupFeed.error?<p role="status">{moriOperatorUiText(workGroupFeed.error)} <SettingsButton type="button" variant="ghost" onClick={workGroupFeed.reload}>{t("moriUi.moriAssistant.retryLoad")}</SettingsButton></p>:null}
            {!snapshot && !error ? <p role="status">{t("moriUi.moriAssistant.loading")}</p> : null}
            {!groupAfterDesktop&&groupSection}
            {hasFeedContent&&hasWorkGroupMessages&&<div className="work-group-feed-desktop-divider">{moriOperatorUiText("你与助理的桌面对话")}</div>}
            {snapshot && !snapshot.settings.enabled && !hasFeedContent && !hasWorkGroupMessages ? (
              <div className="mori-empty">
                <span className="mori-mark large">
                  <AssistantWelcomePortrait personal={isPersonalAssistant} settings={snapshot.settings} />
                </span>
                <h2>
                  {isPersonalAssistant
                    ? t("moriUi.moriAssistant.greeting")
                    : moriOperatorUiText("工作伙伴「{{v0}}」尚未配置", {v0: snapshot.settings.name || activeAssistantProfile?.name || moriOperatorUiText("工作助理")})}
                </h2>
                <p>
                  {isPersonalAssistant
                    ? moriOperatorUiText("你的专属个人助手，记忆、资料、密码箱与浏览记录均独立保存，与工作伙伴互不干扰。")
                    : moriOperatorUiText("独立工作助手，拥有专属飞书应用、密码箱、知识库与浏览记录，可创建多个角色协作。")}
                </p>
                <div className="mori-onboarding">
                  {isPersonalAssistant ? (
                    <>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("选择你的对话模型或 ChatGPT 账号，开箱即用")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("扫码连接个人微信随时发消息（也可按需绑定个人飞书私聊）")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("按需开启本机电脑操作、个人密码箱、内置浏览器与知识库")}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("设置助理职责、模型和收件权限")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("绑定专属飞书应用（全局唯一 App ID）并配置群白名单/多 Bot 协作")}
                      </span>
                      <span>
                        <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                        {moriOperatorUiText("绑定主人身份与工作项目（审批走桌面端与飞书，不经微信）")}
                      </span>
                    </>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                  <SettingsButton variant="primary" type="button" onClick={openAssistantWizard}>
                    <Compass strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                    <span>{isPersonalAssistant ? moriOperatorUiText("开始个人助理引导") : moriOperatorUiText("开始工作伙伴引导")}</span>
                  </SettingsButton>
                  <SettingsButton variant="secondary" type="button" onClick={openSettings}>
                    {t("moriUi.moriAssistant.configure")}
                  </SettingsButton>
                </div>
              </div>
            ) : null}
            {snapshot?.settings.enabled && !hasFeedContent && !hasWorkGroupMessages ? (
              <div className="mori-empty">
                <span className="mori-mark large">
                  <AssistantWelcomePortrait personal={isPersonalAssistant} settings={snapshot.settings} />
                </span>
                <h2>{t("moriUi.moriAssistant.todayPrompt")}</h2>
                <p>{t("moriUi.moriAssistant.todayHint")}</p>
                <div className="mori-starters">
                  {!isPersonalAssistant && !editingFollowUpId && (
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      onClick={prepareFeishuImport}
                    >
                      <BookOpen strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                      <span>
                        <strong>{moriOperatorUiText("从飞书导入")}</strong>
                        <small>{moriOperatorUiText("粘贴机器人可读的文档链接，让助理收录并整理要点")}</small>
                      </span>
                      <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                    </SettingsButton>
                  )}
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    onClick={() => insertPrompt("帮我看看最近的工作会话，整理一下进展")}
                  >
                    <History strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                    <span>
                      <strong>{t("moriUi.moriAssistant.resumeWork")}</strong>
                      <small>{t("moriUi.moriAssistant.resumeWorkHint")}</small>
                    </span>
                    <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  </SettingsButton>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    onClick={() => insertPrompt("帮我新建一个工作任务：")}
                  >
                    <Plus strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                    <span>
                      <strong>{t("moriUi.moriAssistant.newTask")}</strong>
                      <small>{t("moriUi.moriAssistant.newTaskHint")}</small>
                    </span>
                    <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  </SettingsButton>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    onClick={() => insertPrompt("看看有哪些任务正在运行，哪些需要我处理")}
                  >
                    <Sparkles strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                    <span>
                      <strong>{t("moriUi.moriAssistant.attention")}</strong>
                      <small>{t("moriUi.moriAssistant.attentionHint")}</small>
                    </span>
                    <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  </SettingsButton>
                </div>
              </div>
            ) : null}
            {snapshot?.feed?.hasOlder && !olderDone ? (
              <SettingsButton
                variant="ghost"
                className="mori-history-more"
                type="button"
                disabled={olderLoading}
                onClick={() => void olderMessages()}
              >
                {olderLoading ? (
                  <LoaderCircle
                    strokeWidth={ICON_STROKE}
                    aria-hidden
                    size={ICON_SIZE.sm}
                    className="spinning"
                  />
                ) : null}
                {olderLoading ? moriOperatorUiText("正在加载…") : moriOperatorUiText("查看更早的消息")}
              </SettingsButton>
            ) : null}
            {snapshot && (
              <MoriScheduledCards
                schedules={snapshot.schedules.filter(item => item.threadId === snapshot.currentThreadId)}
                occurrences={snapshot.scheduledOccurrences.filter(item => item.definition.threadId === snapshot.currentThreadId)}
                onChanged={refresh}
              />
            )}
            {snapshot?.activeThreadId && snapshot.activeThreadId !== snapshot.currentThreadId && (
              <p className="mori-activity">
                {t("moriUi.moriAssistant.runningElsewhere")}
                <SettingsButton
                  variant="ghost"
                  type="button"
                  onClick={() => {if(snapshot.activeThreadId){const s=snapshot.sessions.find(s=>s.threadId===snapshot.activeThreadId);if(s)openActivityHistory({threadId:s.threadId,title:s.title,kind:"conversation"});}}}
                >
                  {t("moriUi.moriAssistant.openRunningChat")}
                </SettingsButton>
              </p>
            )}
            {conversationFeed && hasFeedContent ? (
              <Suspense fallback={null}>
                <KnowledgeAssistant.Provider value={activeAssistantId}>
                <LazyActivityLogView
                  key={sessionId}
                  conversationV2={conversationFeed}
                  {...(snapshot?.pendingContextHandoff
                    ? { pendingContextHandoff: snapshot.pendingContextHandoff }
                    : {})}
                  userMessageLabels={messageLabels}
                  userMessageImMeta={snapshot?.imMessageMetaByMessage}
                  thinkingDisplayMode={thinkingDisplayMode}
                  feedUserDetached={awayFromEnd || !followEnd.current}
                  onComposerAgentSilenceChange={setComposerAgentSilenceVisible}
                  onFeedEndAnchorChange={handleFeedEndAnchorChange}
                />
                </KnowledgeAssistant.Provider>
              </Suspense>
            ) : null}
            {groupAfterDesktop&&groupSection}
            {snapshot?.error?<p className="mori-error mori-chat-error" role="alert">{snapshot.error}</p>:null}
            {error&&error!==snapshot?.error?<p className="mori-error mori-chat-error" role="alert">{error}</p>:null}
            <div ref={end} className="activity-scroll-anchor" aria-hidden />
          </div>
        </div>
        {awayFromEnd ? (
          <button
            type="button"
            className="activity-feed-scroll-jump is-visible"
            onClick={goToEnd}
            aria-label={t("moriUi.moriAssistant.latest")}
            title={t("moriUi.moriAssistant.latest")}
          >
            <ArrowDown strokeWidth={ICON_STROKE} aria-hidden size={15} />
          </button>
        ) : null}
      </div>
    </div>
  );
  /* The floating window is only 360-430px wide: the model picker moves into the
   * same above-input popover the maximized task panel uses, keeping the draft wide. */
  const harnessModel = settings ? <AssistantHarnessModel settings={settings} providers={snapshot?.customProviders} /> : null;
  const mainModelPicker = settings && snapshot && (!snapshot.assistantId || snapshot.assistantId === activeAssistantId) ? (
    <AssistantConversationModelPicker
      key={activeAssistantId}
      anchorRef={composer}
      settings={settings}
      snapshot={snapshot}
      accountId={activeAccountId}
      floating={floating}
      disabled={busy || Boolean(snapshot.routeLocked) || configSaving || sending || sessionBusy || !settings.enabled}
      onPatch={updateConfig}
      onPendingChange={setRoutePending}
    />
  ) : null;
  const hasComposerContent = Boolean(draft.trim() || attachments.length);
  const composerActionMode = editingFollowUpId
      ? "save-follow-up"
      : busy
        ? hasComposerContent
          ? "queue"
          : "stop"
        : "send";
  const composerActionBusy = composerActionMode === "stop" ? stopping : sending;
  const composerActionDisabled =
    composerActionMode === "stop"
      ? stopping
      : composerActionMode === "save-follow-up"
        ? !draft.trim() || sending
        : !hasComposerContent || composerActionBusy || sessionBusy || configSaving || routePending || !settings?.enabled;
  const composerActionLabel = composerActionMode === "stop"
      ? stopping
        ? t("thread.action.stopping")
        : t("moriUi.moriAssistant.stopAndCancelQueue")
      : composerActionMode === "save-follow-up"
        ? t("thread.action.saveFollowUp")
        : composerActionMode === "queue"
          ? followUpDeliveryMode === "steer"
            ? t("thread.action.steer")
            : t("thread.action.queue")
          : t("thread.action.send");
  const composerActionClassName = ["send-button", composerActionMode].filter(Boolean).join(" ");
  const conversationComposer = historyReadOnly ? (
    <div className="mori-external-history-notice" role="status">
      <span>{t(externalHistory?"moriSidebar.externalHistory":"moriSidebar.readOnlyHistory")}</span>
      <SettingsButton type="button" variant="secondary" disabled={sessionBusy||sending}
        onClick={()=>void returnToPrimary()}>{t("moriSidebar.returnToAssistant")}</SettingsButton>
    </div>
  ) : (
    <>
      {pendingInput ? (
        pendingInput.kind === "vault_save" && pendingInput.vaultSave ? (
          <MoriVaultSavePromptCard
            pendingId={pendingInput.id}
            title={pendingInput.title}
            {...(pendingInput.detail ? { detail: pendingInput.detail } : {})}
            request={pendingInput.vaultSave}
            disabled={answering}
            onSubmit={async (payload) => {
              setAnswering(true);
              try {
                await perform(() => desktopApi().moriAssistantVaultSaveRespond(payload, activeAssistantId));
              } finally {
                setAnswering(false);
              }
            }}
          />
        ) : (
          <form
            className="mori-question"
            onSubmit={(event) => {
              event.preventDefault();
              if (pendingInput.kind === "approval" || answering || !answer.trim()) return;
              setAnswering(true);
              void perform(async () => {
                await desktopApi().moriAssistantRespond(pendingInput.id, answer, activeAssistantId);
                setAnswer("");
              }).finally(() => setAnswering(false));
            }}
          >
            <strong>{pendingInput.title}</strong>
            {pendingInput.detail ? <pre className="mori-approval-detail">{pendingInput.detail}</pre> : null}
            {pendingInput.kind === "approval" ? (
              <div className="mori-approval-actions">
                {["拒绝", "允许"].map((decision) => (
                  <SettingsButton
                    variant={decision === "允许" ? "primary" : "secondary"}
                    key={decision}
                    type="button"
                    disabled={answering}
                    onClick={() => {
                      setAnswering(true);
                      void perform(() =>
                        desktopApi().moriAssistantRespond(pendingInput.id, decision, activeAssistantId),
                      ).finally(() => setAnswering(false));
                    }}
                  >
                    {decision === "允许" ? moriOperatorUiText("允许本次操作") : moriOperatorUiText("拒绝")}
                  </SettingsButton>
                ))}
              </div>
            ) : (
              <>
                <SettingsInput
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                  placeholder={t("moriUi.moriAssistant.answerPlaceholder")}
                  aria-label={t("moriUi.moriAssistant.answerLabel")}
                  disabled={answering}
                />
                <SettingsButton variant="primary" type="submit" disabled={!answer.trim() || answering}>
                  {answering ? (
                    <LoaderCircle
                      strokeWidth={ICON_STROKE}
                      aria-hidden
                      size={ICON_SIZE.sm}
                      className="spinning"
                    />
                  ) : null}
                  {t("moriUi.moriAssistant.answerContinue")}
                </SettingsButton>
              </>
            )}
          </form>
        )
      ) : null}
      {snapshot && !snapshot.settings.enabled ? (
        <div className="mori-disabled-footer">
          <span>
            {isPersonalAssistant
              ? moriOperatorUiText("个人助理尚未启用，可在自定义的「快速引导」或「启用与账号」完成配置。")
              : moriOperatorUiText("工作伙伴「{{v0}}」尚未启用，可通过快速引导完成配置。", {v0: snapshot.settings.name || activeAssistantProfile?.name || moriOperatorUiText("工作助理")})}
          </span>
          {hasFeedContent ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <SettingsButton variant="primary" type="button" onClick={openAssistantWizard}>
                <Compass strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                <span>{isPersonalAssistant ? moriOperatorUiText("个人引导") : moriOperatorUiText("工作引导")}</span>
              </SettingsButton>
              <SettingsButton variant="secondary" type="button" onClick={openSettings}>
                {t("moriUi.moriAssistant.configure")}
                <ChevronRight strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </SettingsButton>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className="codex-composer-wrap mori-composer-wrap"
          style={composerInputOverlaysStyle}
          onFocus={() => {
            editorFocused.current = true;
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) editorFocused.current = false;
          }}
        >
          <div className="composer-input-stack">
            {composerAgentSilenceVisible && !pendingInput && queuedFollowUps.length === 0 ? (
              <ComposerFloatingLoading />
            ) : null}
            {sessionId || queuedFollowUps.length > 0 ? (
              <div ref={composerInputOverlaysRef} className="composer-input-overlays mori-input-overlays">
                {/* The expanded queue grows upwards from its compact slot.
                    Keep it above the work summary so neither can cover the other. */}
                {queuedFollowUps.length > 0 && <FollowUpQueuePanel
                  variant={floating ? "floating" : "default"}
                  followUps={queuedFollowUps}
                  editingFollowUpId={editingFollowUpId}
                  queuePaused={queuePaused}
                  threadActive={busy && !stopping}
                  pauseBusy={followUpPauseBusy}
                  cancelBusyId={followUpCancelBusyId}
                  escalateBusyId={followUpEscalateBusyId}
                  allowEscalate
                  onCancel={(followUp) => void cancelQueuedFollowUp(followUp)}
                  onEscalate={(followUp) => void escalateQueuedFollowUp(followUp)}
                  onEdit={startEditingFollowUp}
                  onReorder={(followUpIds) => void reorderQueuedFollowUps(followUpIds)}
                  onTogglePause={(paused) => void toggleFollowUpQueuePaused(paused)}
                />}
                {sessionId && <TopicActivity key={activeAssistantId + ":" + sessionId} assistantId={activeAssistantId} threadId={sessionId} />}
              </div>
            ) : null}
            <ComposerSurface
              ref={composer}
              compact
              iconOnly={iconOnly}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes("Files")) event.preventDefault();
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.files.length) return;
                event.preventDefault();
                void addImages(Array.from(event.dataTransfer.files));
              }}
            >
              <div className="composer-primary">
                <ComposerAttachmentStrip
                  attachments={attachments}
                  onRemove={removeImage}
                  removeDisabled={sending}
                />
                <ComposerSkillsInput
                  ref={editor}
                  key={sessionId}
                  value={draft}
                  onChange={changeDraft}
                  skillsByName={EMPTY_MORI_SKILLS}
                  placeholder={
                    editingFollowUpId
                        ? t("thread.composer.editFollowUp")
                        : t("moriUi.moriAssistant.messageLabel")
                  }
                  disabled={!settings?.enabled || sessionBusy}
                  onPaste={(event) => {
                    const files = Array.from(event.clipboardData.files).filter((file) =>
                      file.type.startsWith("image/"),
                    );
                    if (!files.length) return;
                    event.preventDefault();
                    void addImages(files);
                  }}
                  onPasteImageFiles={(files) => void addImages(files)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (editingFollowUpId && event.key === "Escape") {
                      event.preventDefault();
                      cancelEditingFollowUp();
                      return;
                    }
                    if (shortcutMatches(event, "composer-newline")) {
                      event.preventDefault();
                      editor.current?.insertNewline();
                      return;
                    }
                    if (
                      busy &&
                      !editingFollowUpId &&
                      shortcutMatches(event, "composer-opposite")
                    ) {
                      event.preventDefault();
                      const opposite: FollowUpDeliveryMode =
                        followUpDeliveryMode === "queue" ? "steer" : "queue";
                      void send(opposite);
                      return;
                    }
                    if (shortcutMatches(event, "composer-send")) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                />
                <div className="composer-footer">
                  <div className="composer-footer-row composer-footer-config-row">
                    <button
                      type="button"
                      className="composer-plus-trigger"
                      onClick={() => imageInput.current?.click()}
                      disabled={
                        !settings?.enabled ||
                        sending ||
                        sessionBusy ||
                        Boolean(editingFollowUpId)
                      }
                      title={t("composer.plus.image")}
                      aria-label={t("composer.plus.image")}
                    >
                      <ImagePlus size={18} strokeWidth={ICON_STROKE} aria-hidden />
                    </button>
                    <input
                      ref={imageInput}
                      className="composer-image-file-input"
                      type="file"
                      accept="image/*"
                      multiple
                      tabIndex={-1}
                      aria-hidden
                      onChange={(event) => {
                        void addImages(Array.from(event.target.files ?? []));
                        event.target.value = "";
                      }}
                    />
                  </div>
                  <div className="composer-footer-spacer" aria-hidden />
                  <div className="composer-footer-actions">
                    {floating ? (
                      <ComposerFloatingSettings>{mainModelPicker}</ComposerFloatingSettings>
                    ) : (
                      mainModelPicker
                    )}
                    <button
                      type="button"
                      className={composerActionClassName}
                      title={composerActionLabel}
                      aria-label={composerActionLabel}
                      disabled={composerActionDisabled}
                      onClick={() => {
                        if (composerActionMode === "stop") {
                          setStopping(true);
                          void perform(() => desktopApi().moriAssistantCancel(activeAssistantId)).finally(() =>
                            setStopping(false),
                          );
                          return;
                        }
                        void send();
                      }}
                    >
                      {composerActionBusy ? (
                        <LoaderCircle
                          className="spinning"
                          size={COMPOSER_SEND_ICON_PX}
                          strokeWidth={ICON_STROKE}
                          aria-hidden
                        />
                      ) : composerActionMode === "stop" ? (
                        <Square size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} aria-hidden />
                      ) : composerActionMode === "queue" && followUpDeliveryMode === "queue" ? (
                        <CornerDownRight size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} aria-hidden />
                      ) : (
                        <ArrowUp size={COMPOSER_SEND_ICON_PX} strokeWidth={ICON_STROKE} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </ComposerSurface>
          </div>
        </div>
      )}
    </>
  );
  const sessions = snapshot?.sessions.filter(item=>!item.imPlatform);
  const currentSession = snapshot?.sessions.find((item) => item.threadId === sessionId);
  /* The standalone pet window reuses the maximized task panel's floating shell: same
   * header, Feed slot and Composer slot, only the geometry comes from CSS. */
  const customizationDialog=customization && customization.assistantId===activeAssistantId ? (
    <MoriCustomizationDialog key={customization.assistantId+customization.tab}
      assistantId={customization.assistantId} assistantName={snapshot?.settings.name??activeAssistantProfile?.name??"Mori"} tab={customization.tab}
      onClose={()=>{setCustomization(undefined);void refresh();void refreshRegistry();}}
      {...(!floating?{removalAssistant:activeAssistantProfile,onRemoveAssistant:openAssistantRemoval}:{})}
      {...(onOpenAppSettings?{onOpenAppSettings}:{})}
    />
  ):null;
  const historyDialog=historyTarget?.assistantId===activeAssistantId?
    <MoriTopicHistoryDialog key={historyTarget.session.threadId+historyTarget.session.kind} assistantId={activeAssistantId}
      session={historyTarget.session} floating={floating} onClose={()=>setHistoryTarget(undefined)}/>:null;
  if (floating) {
    const floatingStatus =
      snapshot?.status === "waiting" || snapshot?.status === "error"
        ? "attention"
        : busy
          ? "running"
          : "ready";
    const modelSummary = harnessModel ?? (settings?.model
      ? [
          formatComposerModelName(settings.model),
          settings.modelSource === "chatgpt"
            ? activeAccountName
            : snapshot?.customProviders.find((provider) => provider.id === settings.providerId)?.name,
        ]
          .filter(Boolean)
          .join(" · ")
      : undefined);
    const floatingStatusText = stopping
      ? moriOperatorUiText("正在停止…")
      : snapshot?.status === "waiting"
        ? pendingInput?.kind === "approval"
          ? moriOperatorUiText("等待你确认操作")
          : pendingInput?.kind === "vault_save"
            ? t("moriUi.moriAssistant.vaultWaitingPrompt")
            : moriOperatorUiText("等待你的回答")
        : busy
          ? moriOperatorUiText("正在处理")
          : modelSummary;
    const collapseWindow = () =>
      void perform(async () => {
        await flushDraft();
        await desktopApi().moriAssistantFloating(false);
      });
    const expandInMain = () =>
      void perform(async () => {
        await flushDraft();
        await desktopApi().moriAssistantShowMain();
      });
    return (
      <div className="codex-main mori-panel mori-floating-window">
        {panelReady?customizationDialog:null}
        {panelReady?historyDialog:null}
        {floatingFile ? (
          <div className="mori-embedded-settings">
            <div className="mori-embedded-settings-bar">
              <SettingsButton variant="ghost" type="button" onClick={() => {
                setFloatingFile(undefined);
              }}>
                <ArrowLeft strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                {t("moriUi.moriAssistant.backToChat")}
              </SettingsButton>
              <button
                type="button"
                className="floating-conversation-action"
                onClick={collapseWindow}
                title={t("moriUi.moriAssistant.collapse")}
                aria-label={t("moriUi.moriAssistant.collapse")}
              >
                <Minus strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </button>
            </div>
            <div className="mori-embedded-settings-body">
              {floatingFile && workspacePath ? (
                <Suspense fallback={<span>{t("fileBrowser.loadingPreview")}</span>}>
                  <LazyFileViewer
                    workspacePath={workspacePath}
                    target={floatingFile}
                    onViewedFileChange={setFloatingFile}
                    readOnly
                  />
                </Suspense>
              ) : null}
            </div>
          </div>
        ) : (
          <FloatingConversationShell
            variant="window"
            active
            feedOpen
            shellProps={{ style: composerInputOverlaysStyle }}
            title={currentSession?.title ?? snapshot?.settings.name ?? "Mori"}
            leading={
              <span className="mori-mark is-compact">
                {!isPersonalAssistant
                  ? <WorkPortrait name={snapshot?.settings.name ?? activeAssistantProfile?.name ?? ""} avatar={snapshot?.settings.avatar} size={22} />
                  : <MoriAvatar
                  avatar={snapshot?.settings.avatar ?? defaultBuiltinMascotForAssistant("personal")}
                  size={22}
                  animated
                  mood={
                    snapshot?.status === "waiting"
                      ? "waiting"
                      : snapshot?.status === "error"
                        ? "error"
                        : busy
                          ? "thinking"
                          : "idle"
                  }
                />}
              </span>
            }
            status={floatingStatus}
            statusLabel={busy ? t("composer.floating.running") : ""}
            {...(floatingStatusText ? { statusText: floatingStatusText } : {})}
            minimizeLabel={t("moriUi.moriAssistant.collapse")}
            onMinimize={collapseWindow}
            headerActions={
              <div className="floating-conversation-actions">
                <button
                  ref={historyTriggerRef}
                  type="button"
                  className={`floating-conversation-action${historyOpen ? " is-selected" : ""}`}
                  title={t("moriUi.moriAssistant.history")}
                  aria-label={t("moriUi.moriAssistant.history")}
                  aria-expanded={historyOpen}
                  aria-controls="mori-floating-history"
                  onClick={() => setHistoryOpen(value=>!value)}
                >
                  <History strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button
                  type="button"
                  className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.assistantSettings")}
                  aria-label={t("moriUi.moriAssistant.assistantSettings")}
                  onClick={openSettings}
                >
                  <Settings strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
                <button
                  type="button"
                  className="floating-conversation-action"
                  title={t("moriUi.moriAssistant.expandMain")}
                  aria-label={t("moriUi.moriAssistant.expandMain")}
                  onClick={expandInMain}
                >
                  <Maximize2 strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.md} />
                </button>
              </div>
            }
            composer={panelReady?conversationComposer:null}
          >
            <div className="codex-feed-stack">{panelReady?conversationFeedContent:<MoriInitialLoading error={initialError} onRetry={retryInitial}/>}</div>
          </FloatingConversationShell>
        )}
        {panelReady && historyOpen && !customization ? (
          <div className="mori-history" id="mori-floating-history" ref={historyRef}>
            <div className="mori-history-heading">
              <strong>{t("moriUi.moriAssistant.conversation")}</strong>
              <SettingsButton
                variant="ghost"
                type="button"
                aria-label={t("moriUi.moriAssistant.closeHistory")}
                onClick={() => {
                  setHistoryOpen(false);
                  historyTriggerRef.current?.focus();
                }}
              >
                <X strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
              </SettingsButton>
            </div>
            <div className="mori-history-list">
              {sessions?.map((item) => (
                <SettingsButton
                  variant="ghost"
                  type="button"
                  key={item.threadId}
                  disabled={sessionBusy || sending}
                  title={item.title}
                  aria-current={item.threadId === sessionId ? "true" : undefined}
                  className={item.threadId === sessionId ? "is-selected" : ""}
                  onClick={() => openActivityHistory({threadId:item.threadId,title:item.title,kind:"conversation"})}
                >
                  <span className="mori-history-item-copy">
                    <span className="mori-history-item-title">
                      {item.imPlatform === "feishu" ? (
                        <img
                          className="mori-session-platform-icon"
                          src="./platform-icons/feishu.png"
                          alt={moriOperatorUiText("飞书")}
                          width={14}
                          height={14}
                        />
                      ) : null}
                      <span className="mori-history-item-title-text">{item.title}</span>
                    </span>
                    <small>
                      {new Date(item.createdAt).toLocaleDateString("zh-CN", {
                        month: "short",
                        day: "numeric",
                      })}
                    </small>
                  </span>
                  {item.threadId === sessionId ? (
                    <Check strokeWidth={ICON_STROKE} aria-hidden size={ICON_SIZE.sm} />
                  ) : null}
                </SettingsButton>
              ))}
              {snapshot && !sessions?.length ? (
                <p>{t("moriUi.moriAssistant.noHistory")}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  }
  const dockAssistants: AssistantProfileSummary[] = useMemo(() => {
    if (assistants.length) {
      return assistants.map((item) =>
        item.id === activeAssistantId && snapshot
          ? {
              ...item,
              name: snapshot.settings.name || item.name,
              avatar: snapshot.settings.avatar,
            }
          : item,
      );
    }
    return [
      {
        id: PERSONAL_ASSISTANT_ID,
        kind: "personal",
        name: snapshot?.settings.name ?? "Mori",
        roleTitle: "个人助理",
        description: "",
        avatar: snapshot?.settings.avatar ?? null,
        enabled: Boolean(snapshot?.settings.enabled),
        status: snapshot?.status === "waiting" ? "waiting" : busy ? "running" : "idle",
        hasFeishuChannel: false,
        createdAt: "",
        updatedAt: "",
      },
    ];
  }, [assistants, activeAssistantId, snapshot, busy]);

  const activeDockAssistant = useMemo(
    () => dockAssistants.find((item) => item.id === activeAssistantId) ?? dockAssistants[0]!,
    [dockAssistants, activeAssistantId],
  );

  const activeMood: MoriIconMood =
    snapshot?.status === "waiting"
      ? "waiting"
      : snapshot?.status === "error"
        ? "error"
        : busy
          ? "thinking"
          : "idle";

  return (
    <>
      {panelReady?customizationDialog:null}
      {panelReady?historyDialog:null}
      {creatingAssistant?<NewWorkAssistant onClose={()=>setCreatingAssistant(false)} onCreated={createdAssistant}/>:null}
      {panelReady&&removalTarget===activeAssistantId&&activeAssistantProfile?.kind==="work"?<MoriAssistantRemovalDialog assistant={activeAssistantProfile} onClose={()=>setRemovalTarget(undefined)} onRemoved={removedAssistant}/>:null}
      {cardsTarget &&
        createPortal(
          panelReady?<MoriAssistantSidebar
            assistant={activeDockAssistant}
            isPersonal={isPersonalAssistant}
            mood={activeMood}
            activeTab={sidebarTab}
            isOpen={cardsOpen}
            onSelectTab={setSidebarTab}
            onCustomize={() => openCustomization("instructions")}
            onCollapseSidebar={onCloseCards}
            onOpenTopicSession={openActivityHistory}
            currentSessionId={sessionId}
            sessionBusy={sessionBusy || sending}
            pendingInput={!historyReadOnly?pendingInput:undefined}
            onOpenPrimaryPending={()=>{
              const form=document.querySelector<HTMLElement>(".mori-panel .mori-question");
              form?.scrollIntoView({block:"nearest"});
              form?.querySelector<HTMLElement>("input:not(:disabled),textarea:not(:disabled),button:not(:disabled)")?.focus();
            }}
            onOpenCustomization={openCustomization}
            onRemoveAssistant={openAssistantRemoval}
            browserEnabled={browserEnabled}
            onOpenBrowser={onOpenAssistantBrowser}
          />:<MoriInitialLoading error={initialError} onRetry={retryInitial}/>,
          cardsTarget,
        )}
      <ConversationWorkspaceLayout
        layout={layout}
        className={`mori-panel${!cardsOpen ? " has-collapsed-assistant-dock" : ""}`}
        label={t("moriUi.moriAssistant.chatLabel")}
        inert={browserFullscreen}
        topbar={!cardsOpen ? "clear" : "solid"}
        overlay={
          !cardsOpen && registryReady && !assistantSelectionPending ? (
            <MoriAssistantDock
              assistants={dockAssistants}
              activeAssistantId={activeAssistantId}
              activeMood={activeMood}
              onSelectAssistant={(id) => void selectAssistant(id)}
              onCreateAssistant={openAssistantCreation}
              onOpenSidebar={() => {
                if (onOpenCards) onOpenCards();
                else openCustomization("directory");
              }}
            />
          ) : null
        }
        header={
          <header className={`codex-main-topbar ${!cardsOpen ? "is-clear" : "is-solid"} mori-panel-header`}>
            <div className="mori-header-leading">
              {busy || stopping ? (
                <small className="mori-header-status" role="status">
                  <span className="mori-presence is-busy" />
                  {stopping
                    ? moriOperatorUiText("正在停止…")
                    : snapshot?.status === "waiting"
                      ? pendingInput?.kind === "approval"
                        ? moriOperatorUiText("等待你确认操作")
                        : pendingInput?.kind === "vault_save"
                          ? t("moriUi.moriAssistant.vaultWaitingPrompt")
                          : moriOperatorUiText("等待你的回答")
                      : moriOperatorUiText("正在处理")}
                </small>
              ) : null}
            </div>
            <div className="codex-main-topbar-actions">
              {cardsOpen && registryReady && !assistantSelectionPending ? (
                <MoriHeaderAssistantSwitcher
                  assistants={dockAssistants}
                  activeAssistantId={activeAssistantId}
                  onSelectAssistant={(id) => void selectAssistant(id)}
                  onCreateAssistant={openAssistantCreation}
                />
              ) : null}
              <div className="codex-main-topbar-action-group" data-group="workspace">
                {cardsControl}
              </div>
            </div>
          </header>
        }
      >
          <ConversationChatShell style={composerInputOverlaysStyle}>
            <div className="codex-feed-stack">{panelReady?conversationFeedContent:<MoriInitialLoading error={initialError} onRetry={retryInitial}/>}</div>
            {panelReady?conversationComposer:null}
          </ConversationChatShell>
      </ConversationWorkspaceLayout>
    </>
  );
}

/** Standalone conversation window (?mori=panel). The panel itself owns the
 * assistant snapshot, so this entry only keeps the window chrome in sync. */
function MoriAssistantPanelWindow() {
  useEffect(() => {
    /* Each BrowserWindow has its own localStorage copy: follow the main window's
     * theme choice and the OS preference without a second assistant snapshot. */
    const sync = () => {
      document.documentElement.dataset.theme = resolveAppTheme(readStoredAppTheme());
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === APP_THEME_STORAGE_KEY) sync();
    };
    window.addEventListener("storage", onStorage);
    const offSystemTheme = subscribeToSystemTheme(sync);
    return () => {
      window.removeEventListener("storage", onStorage);
      offSystemTheme();
    };
  }, []);
  return (
    <>
      <MoriAssistantPanel floating />
      <FileShareHost />
    </>
  );
}

export function MoriAssistantSurface({ mode }: { mode: "ball" | "panel" | "notice" }) {
  useEffect(() => {
    document.documentElement.dataset.moriSurface = mode;
    return () => {
      delete document.documentElement.dataset.moriSurface;
    };
  }, [mode]);
  if (mode === "panel") return <MoriAssistantPanelWindow />;
  return <MoriAssistantPetSurface mode={mode} />;
}

function MoriAssistantPetSurface({ mode }: { mode: "ball" | "notice" }) {
  const { t } = useTranslation();
  const { snapshot, error } = useAssistant();
  const [notice, setNotice] = useState<MoriAssistantNotice>();
  const [pet, setPet] = useState<MoriPetAsset | undefined>(DEFAULT_MORI_PET);
  const [petError, setPetError] = useState("");
  const [direction, setDirection] = useState<number | null>(null);
  const [petPaused, setPetPaused] = useState(false);
  const [dragAnimation, setDragAnimation] = useState<"drag-right" | "drag-left">();
  const [reaction, setReaction] = useState<MoriPetReaction>();
  const reactionRef = useRef<MoriPetReaction | undefined>(undefined);
  reactionRef.current = reaction;
  const [greeting, setGreeting] = useState(false);
  const reactionTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const greetingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stopDrag.current?.(), [mode]);
  const inputHitMap = useRef<MoriPetHitMap | undefined>(undefined);
  const bodyHitMap = useRef<MoriPetHitMap | undefined>(undefined);
  const pointerInBody = useRef(false);
  const pointerPosition = useRef<{ x: number; y: number } | undefined>(undefined);
  const updateHitMap = useCallback((map: MoriPetHitMap, bodyMap?: MoriPetHitMap) => {
    inputHitMap.current = map;
    bodyHitMap.current = bodyMap;
    void desktopApi()
      .moriAssistantPetHitMap(map)
      .catch((error) => setPetError(String(error)));
  }, []);
  useEffect(() => {
    if (mode !== "ball") return;
    const size = snapshot ? moriPetSize(snapshot.settings) : 64;
    if (pet && !petError) return;
    const alpha = new Uint8Array(size * size);
    if (petError) {
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++)
          if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= 12) alpha[y * size + x] = 255;
    }
    updateHitMap({ width: size, height: size, alpha });
  }, [mode, pet, petError, snapshot?.settings.petKey, snapshot?.settings.petSizes, updateHitMap]);
  useEffect(() => {
    if (mode !== "notice") return;
    const refresh = () => {
      void desktopApi().moriAssistantNotice().then(setNotice);
    };
    refresh();
    return desktopApi().onMoriAssistantChanged(refresh);
  }, [mode]);
  useEffect(() => {
    if (mode !== "ball") return;
    const offLook = desktopApi().onMoriPetLook(setDirection);
    const offPaused = desktopApi().onMoriPetPaused(setPetPaused);
    const offReaction = desktopApi().onMoriPetReaction((kind) => {
      for (const timer of reactionTimers.current) clearTimeout(timer);
      reactionTimers.current = [];
      if (kind === "completion") {
        setReaction("completion");
        reactionTimers.current.push(setTimeout(() => setReaction("completion-review"), 1100));
        reactionTimers.current.push(setTimeout(() => setReaction(undefined), 5000));
      } else if (kind === "failed") {
        setReaction("task-failed");
        reactionTimers.current.push(setTimeout(() => setReaction(undefined), 4000));
      } else {
        setReaction(kind);
        reactionTimers.current.push(setTimeout(() => setReaction(undefined), 12000));
      }
    });
    const offReactionClear = desktopApi().onMoriPetReactionClear((kind) => {
      const current = reactionRef.current;
      const shouldClear =
        (kind === "completion" && (current === "completion" || current === "completion-review")) ||
        (kind === "failed" && current === "task-failed") ||
        current === kind;
      if (!shouldClear) return;
      for (const timer of reactionTimers.current) clearTimeout(timer);
      reactionTimers.current = [];
      setReaction(undefined);
    });
    return () => {
      offLook();
      offPaused();
      offReaction();
      offReactionClear();
      for (const timer of reactionTimers.current) clearTimeout(timer);
      reactionTimers.current = [];
      if (greetingTimer.current) clearTimeout(greetingTimer.current);
    };
  }, [mode]);
  useEffect(() => {
    if (mode !== "ball") return;
    let active = true;
    const key = snapshot?.settings.petKey;
    inputHitMap.current = bodyHitMap.current = undefined;
    pointerInBody.current = false;
    pointerPosition.current = undefined;
    if (greetingTimer.current) clearTimeout(greetingTimer.current);
    greetingTimer.current = undefined;
    setGreeting(false);
    setPet(key ? undefined : DEFAULT_MORI_PET);
    setPetError("");
    if (key)
      void desktopApi()
        .moriPetAsset(key)
        .then((asset) => {
          if (active) setPet(asset);
        })
        .catch((error) => {
          if (active) setPetError(error instanceof Error ? error.message : String(error));
        });
    return () => {
      active = false;
    };
  }, [mode, snapshot?.settings.petKey]);
  if (mode === "notice")
    return notice ? (
      <div className="mori-notice">
        <button className="mori-notice-open" type="button" onClick={() => void desktopApi().moriAssistantOpenNotice(notice.id)}>
          <strong>{notice.title}{notice.pending > 0 && <small> +{notice.pending}</small>}</strong>
          <span className="mori-notice-body">{notice.body.replace(/\*\*|`/g, "")}</span>
        </button>
        <button className="mori-notice-close" type="button" aria-label={t("common.close")}
          onClick={() => void desktopApi().moriAssistantOpenNotice(notice.id, true)}>
          <X size={14} aria-hidden />
        </button>
      </div>
    ) : null;
  const status =
    snapshot?.status === "error"
      ? "error"
      : snapshot?.status === "waiting" || snapshot?.hasPendingTasks
        ? "waiting"
        : snapshot?.status === "running" || snapshot?.hasRunningTasks
          ? "running"
          : "idle";
  const actionState = moriPetActionState({
    status: petError ? "error" : status,
    version: pet?.version ?? 1,
    direction,
    drag: dragAnimation,
    greeting,
    reaction,
  });
  const action = moriPetAction(
    actionState,
    snapshot?.settings.petActions[snapshot.settings.petKey || "builtin:mori"] ?? {},
  );
  const indicator = petError || status === "error" ? "error" : status === "waiting" ? "waiting" : undefined;
  const statusLabel =
    indicator === "error"
      ? moriOperatorUiText("Mori 遇到错误，点击查看")
      : indicator === "waiting"
        ? moriOperatorUiText("Mori 有待处理事项，点击查看")
        : moriOperatorUiText("与 Mori 对话");
  const pointerHits = (
    event: { clientX: number; clientY: number; currentTarget: HTMLButtonElement },
    map: MoriPetHitMap | undefined,
  ) => {
    if (!map) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return moriPetHitTest(
      map,
      ((event.clientX - bounds.left) * map.width) / bounds.width,
      ((event.clientY - bounds.top) * map.height) / bounds.height,
    );
  };
  const greetOnBodyEntry = (event: {
    pointerType: string;
    clientX: number;
    clientY: number;
    screenX: number;
    screenY: number;
    currentTarget: HTMLButtonElement;
  }) => {
    if (event.pointerType !== "mouse" || stopDrag.current) return;
    const previous = pointerPosition.current;
    pointerPosition.current = { x: event.screenX, y: event.screenY };
    if (previous?.x === event.screenX && previous.y === event.screenY) return;
    const inside = pointerHits(event, bodyHitMap.current);
    const entered = inside && !pointerInBody.current;
    pointerInBody.current = inside;
    // Native input toggles and animation frames can generate boundary events.
    // A greeting starts only on a body hit and cannot restart its own timer.
    if (!entered || greetingTimer.current) return;
    setGreeting(true);
    greetingTimer.current = setTimeout(() => {
      greetingTimer.current = undefined;
      setGreeting(false);
    }, 700);
  };
  return (
    <button
      type="button"
      className={`mori-ball is-${status}`}
      title={petError || error || snapshot?.error || statusLabel}
      aria-label={petError ? moriOperatorUiText("宠物加载失败：{{v0}}", {v0: petError}) : moriOperatorUiText("{{v0}}，打开或收起助手", {v0: statusLabel})}
      onPointerEnter={greetOnBodyEntry}
      onPointerLeave={(event) => {
        pointerInBody.current = false;
        pointerPosition.current = { x: event.screenX, y: event.screenY };
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || !pointerHits(event, inputHitMap.current)) return;
        stopDrag.current?.();
        let { screenX, screenY } = event;
        let moved = false;
        stopDrag.current = startPointerDragSession({
          handle: event.currentTarget,
          pointerId: event.pointerId,
          onMove: (point) => {
            const dx = point.screenX - screenX;
            const dy = point.screenY - screenY;
            if (Math.abs(dx) + Math.abs(dy) <= 3) return;
            moved = true;
            screenX = point.screenX;
            screenY = point.screenY;
            if (dx !== 0) setDragAnimation(dx > 0 ? "drag-right" : "drag-left");
            void desktopApi()
              .moriAssistantMoveBall(dx, dy)
              .catch((error) => setPetError(String(error)));
          },
          onEnd: (release) => {
            stopDrag.current = undefined;
            setDragAnimation(undefined);
            void desktopApi()
              .moriAssistantPetDragging(false)
              .catch((error) => setPetError(String(error)));
            if (release && !moved)
              void desktopApi()
                .moriAssistantToggleFloating()
                .catch((error) => setPetError(String(error)));
          },
        });
        void desktopApi()
          .moriAssistantPetDragging(true)
          .catch((error) => setPetError(String(error)));
      }}
      onPointerMove={greetOnBodyEntry}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          void desktopApi()
            .moriAssistantToggleFloating()
            .catch((error) => setPetError(String(error)));
        }
      }}
    >
      {pet && !petError ? (
        <MoriPetSprite
          pet={pet}
          animation={action === "look" ? "idle" : action}
          direction={action === "look" ? direction : null}
          paused={petPaused}
          size={snapshot ? moriPetSize(snapshot.settings) : 64}
          onError={setPetError}
          indicator={indicator}
          onHitMap={updateHitMap}
        />
      ) : null}
      {petError ? (
        <span className="mori-pet-load-error" aria-hidden="true">
          !
        </span>
      ) : null}
    </button>
  );
}
