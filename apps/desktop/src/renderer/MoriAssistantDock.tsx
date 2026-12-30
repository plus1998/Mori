import { i18n } from "./i18n";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  MessageCircle,
  ListChecks,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import type { AssistantProfileSummary } from "../shared/mori-assistants";
import type { MoriAssistantPendingInput } from "../shared/mori-assistant";
import type { TopicSidebarView, TopicSidebarSession } from "../shared/assistant-topic-activity";
import { stageText } from "./AssistantTopicActivity";
import { moriOperatorUiText } from "./mori-ui-copy";
import { assistantCustomizationGroups, type MoriCustomizationTab } from "./mori-assistant-customizations";
import {
  defaultBuiltinMascotForAssistant,
  isBuiltinMascotKey,
  petAvatar,
  type AssistantPortrait,
  type MoriAvatarSettings,
} from "../shared/mori-avatar";
import type { MoriPetAsset, MoriPetList } from "../shared/mori-pet";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
import { MoriAvatar } from "./MoriAvatar";
import type { MoriIconMood } from "./MoriIcon";
import {
  MoriMascot,
  computePetGazeDirection,
  subscribeGlobalPointer,
} from "./MoriMascot";
import { MoriPetSprite } from "./MoriPetSprite";
import { WorkPortrait } from "./WorkPortrait";
import { MoriActivityItemDialog, MoriActivityPending } from "./MoriActivityPending";
import { MoriFollowUps } from "./MoriFollowUps";
import { MoriBrowserSidebar } from "./MoriBrowserSidebar";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import "./mori-assistant-dock.css";

const petAssetCache = new Map<string, Promise<MoriPetAsset>>();

function loadPetAssetCached(petKey: string): Promise<MoriPetAsset> {
  if (petKey === "builtin:mori") return Promise.resolve(DEFAULT_MORI_PET);
  const existing = petAssetCache.get(petKey);
  if (existing) return existing;
  const loader = window.eco?.moriPetAsset?.(petKey);
  if (!loader) return Promise.reject(new Error("桌宠资源接口不可用。"));
  const pending = loader.catch((error: unknown) => {
    petAssetCache.delete(petKey);
    throw error;
  });
  if (petAssetCache.size >= 16) {
    const oldest = petAssetCache.keys().next().value;
    if (oldest) petAssetCache.delete(oldest);
  }
  petAssetCache.set(petKey, pending);
  return pending;
}


function GazePetOrImage({
  name,
  avatar,
  size,
  gazeTracking,
}: {
  name: string;
  avatar: MoriAvatarSettings | string;
  size: number;
  gazeTracking: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const petSettings = typeof avatar === "object" ? avatar : null;
  const petKey = petSettings?.petKey;
  const [petAsset, setPetAsset] = useState<MoriPetAsset | null>(null);
  const [direction, setDirection] = useState<number | null>(null);

  useEffect(() => {
    if (!petKey) {
      setPetAsset(null);
      return;
    }
    let active = true;
    void loadPetAssetCached(petKey)
      .then((asset) => {
        if (active) setPetAsset(asset);
      })
      .catch(() => {
        if (active) setPetAsset(null);
      });
    return () => {
      active = false;
    };
  }, [petKey]);

  useEffect(() => {
    if (!gazeTracking || !petAsset || petAsset.key !== petKey || petAsset.version !== 2) {
      setDirection(null);
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    return subscribeGlobalPointer((pointer) => {
      if (document.hidden) return;
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      setDirection(computePetGazeDirection(center, pointer));
    });
  }, [gazeTracking, petAsset?.version]);

  if (petAsset?.key === petKey && petAsset?.version === 2 && gazeTracking) {
    return (
      <span ref={ref} className="mori-gaze-pet" style={{ width: size, height: size }}>
        <MoriPetSprite pet={petAsset} animation="idle" direction={direction} size={size} />
      </span>
    );
  }

  return (
    <span ref={ref} className="mori-gaze-pet" style={{ width: size, height: size }}>
      {typeof avatar === "string" ? (
        <WorkPortrait name={name} avatar={avatar as AssistantPortrait} size={size} />
      ) : (
        <MoriAvatar avatar={avatar} size={size} />
      )}
    </span>
  );
}

/**
 * Renders any assistant portrait (built-in Bud / Acorn, pet from `pets`, or uploaded image)
 * with smooth mouse gaze-following when enabled.
 */
export function MoriGazePortrait({
  kind,
  name,
  avatar,
  size = 44,
  mood = "idle",
  gazeTracking = true,
}: {
  kind: "personal" | "work";
  name: string;
  avatar?: AssistantPortrait | null | undefined;
  size?: number;
  mood?: MoriIconMood;
  gazeTracking?: boolean;
}) {
  if (isBuiltinMascotKey(avatar)) {
    return <MoriMascot mascot={avatar} size={size} mood={mood} gazeTracking={gazeTracking} />;
  }
  if (!avatar) {
    return (
      <MoriMascot
        mascot={defaultBuiltinMascotForAssistant(kind)}
        size={size}
        mood={mood}
        gazeTracking={gazeTracking}
      />
    );
  }
  return <GazePetOrImage name={name} avatar={avatar} size={size} gazeTracking={gazeTracking} />;
}

function moodForAssistantStatus(status: AssistantProfileSummary["status"]): MoriIconMood {
  if (status === "running") return "thinking";
  if (status === "waiting") return "waiting";
  if (status === "error") return "error";
  return "idle";
}

export function MoriAssistantDock({
  assistants,
  activeAssistantId,
  activeMood,
  onSelectAssistant,
  onOpenSidebar,
  onCreateAssistant,
}: {
  assistants: AssistantProfileSummary[];
  activeAssistantId: string;
  activeMood?: MoriIconMood;
  onSelectAssistant: (assistantId: string) => void;
  onOpenSidebar: () => void;
  onCreateAssistant: () => void;
}) {
  return (
    <nav className="mori-assistant-dock" aria-label={i18n.t("moriSidebar.switch")}>
      <div className="mori-assistant-dock-track">
        {assistants.map((item) => {
          const active = item.id === activeAssistantId;
          const mood = active && activeMood ? activeMood : moodForAssistantStatus(item.status);
          return (
            <button
              key={item.id}
              type="button"
              className={`mori-dock-item${active ? " is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              title={active ? `${item.name} · 点击展开助理侧边栏` : `切换到 ${item.name}`}
              onClick={() => {
                if (active) onOpenSidebar();
                else onSelectAssistant(item.id);
              }}
            >
              <span className="mori-dock-figure">
                <MoriGazePortrait
                  kind={item.kind}
                  name={item.name}
                  avatar={item.avatar}
                  size={active ? 48 : 42}
                  mood={mood}
                  gazeTracking
                />
                {item.status === "running" || item.status === "waiting" ? (
                  <span className={`mori-dock-status is-${item.status}`} aria-hidden="true" />
                ) : null}
              </span>
              <span className="mori-dock-pill">
                <span className="mori-dock-name">{item.name}</span>
                {active ? <ChevronRight size={12} strokeWidth={2.2} aria-hidden="true" /> : null}
              </span>
            </button>
          );
        })}
        <button type="button" className="mori-dock-item mori-dock-add"
          title={moriOperatorUiText("新建工作助理")} aria-label={moriOperatorUiText("新建工作助理")}
          aria-haspopup="dialog" onClick={onCreateAssistant}>
          <span className="mori-dock-figure"><span className="mori-add-assistant-placeholder"><Plus size={21} strokeWidth={1.8} aria-hidden="true"/></span></span>
          <span className="mori-dock-pill">{moriOperatorUiText("新增")}</span>
        </button>
      </div>
    </nav>
  );
}

export function MoriHeaderAssistantSwitcher({
  assistants,
  activeAssistantId,
  onSelectAssistant,
  onCreateAssistant,
}: {
  assistants: AssistantProfileSummary[];
  activeAssistantId: string;
  onSelectAssistant: (assistantId: string) => void;
  onCreateAssistant: () => void;
}) {
  const others = assistants.filter((item) => item.id !== activeAssistantId);

  return (
    <nav className="mori-header-switcher" aria-label={i18n.t("moriSidebar.other")}>
      {others.map((item) => (
        <button
          key={item.id}
          type="button"
          className="mori-header-switcher-item"
          title={`切换到 ${item.name}`}
          aria-label={`切换到 ${item.name}`}
          onClick={() => onSelectAssistant(item.id)}
        >
          <span className="mori-header-switcher-figure">
            <MoriGazePortrait
              kind={item.kind}
              name={item.name}
              avatar={item.avatar}
              size={26}
              mood={moodForAssistantStatus(item.status)}
              gazeTracking
            />
            {item.status === "running" || item.status === "waiting" ? (
              <span className={`mori-header-switcher-status is-${item.status}`} aria-hidden="true" />
            ) : null}
          </span>
        </button>
      ))}
      <button type="button" className="mori-header-switcher-item mori-header-switcher-add"
        title={moriOperatorUiText("新建工作助理")} aria-label={moriOperatorUiText("新建工作助理")}
        aria-haspopup="dialog" onClick={onCreateAssistant}>
        <span className="mori-add-assistant-placeholder"><Plus size={16} strokeWidth={1.8} aria-hidden="true"/></span>
      </button>
    </nav>
  );
}

/** Always scoped to the assistant whose customization list is on screen. */
export function MoriRemoveAssistantAction({assistant,onRemove}:{assistant:AssistantProfileSummary;onRemove:()=>void}) {
  const personal=assistant.kind==="personal";
  const blocked=personal || assistant.removalBlocked!==false || assistant.status==="running" || assistant.status==="waiting" || (assistant.pendingApprovalCount??0)>0;
  const hint=personal ? "内置个人助理不可移除。" : blocked ? "仍有运行、排队、待确认、待核对或后续跟进，暂不能移除。" : "仅从助理列表移除，本地资料会保留。";
  const hintId=useId();
  return <div className="mori-customization-remove">
    <button type="button" className="mori-customization-remove-button" aria-haspopup="dialog" aria-describedby={hintId}
      disabled={blocked} onClick={onRemove}>{moriOperatorUiText("移除")}</button>
    <small id={hintId}>{moriOperatorUiText(hint)}</small>
  </div>;
}

export type MoriSidebarTab = "topics" | "followups" | "web" | "customize";

const SIDEBAR_TABS: ReadonlyArray<{ id: MoriSidebarTab; label: string }> = [
  { id: "topics", label: "活动" },
  { id: "followups", label: "跟进" },
  { id: "web", label: "网页" },
  { id: "customize", label: "自定义" },
];

export function TopicSidebarList({assistantId,view,currentSessionId,sessionBusy,onOpenSession}:{
  assistantId:string;view:TopicSidebarView;currentSessionId?:string|undefined;sessionBusy:boolean;onOpenSession:(session:TopicSidebarSession)=>void;
}){
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set());
  const {topics,unassigned}=view;
  type TopicRow=TopicSidebarView["topics"][number];
  const [selectedItem,setSelectedItem]=useState<{topic:TopicRow;item:TopicRow["items"][number]}>();
  const context=selectedItem?.topic.detailContext;
  const selectedLocal=context?.platform==="desktop"?context:undefined;
  const selectedExternal=context?.platform==="feishu"||context?.platform==="wechat"?context:undefined;
  const sessionRow=(s:TopicSidebarSession)=>(
    <li key={s.threadId}><button type="button"
      className={"mori-sidebar-session-item"+(s.threadId===currentSessionId?" is-active":"")}
      disabled={sessionBusy} onClick={()=>onOpenSession(s)}>
      {s.kind==="project" ? <ListChecks size={14} aria-hidden /> : s.platform==="feishu"?
        <img className="mori-session-platform-icon" src="./platform-icons/feishu.png" alt="飞书" width={14} height={14}/>:
        s.platform==="wechat"?<MessageCircle size={14} aria-label="微信"/>:<MessageCircle size={14} aria-hidden />}
      <span className="mori-sidebar-session-title">{s.title}</span>
      {s.kind==="project"?<span className="mori-topic-sidebar-state">{i18n.t("moriSidebar.projectSession")}</span>:
        s.threadId===currentSessionId?<Check size={13} aria-hidden/>:
        (s.state==="retired"||s.state==="interrupted")?<span className="mori-topic-sidebar-state">{i18n.t("moriSidebar.historySession")}</span>:null}
    </button></li>
  );
  const topicRow=(topic:TopicSidebarView["topics"][number])=>{
      const open=expanded.has(topic.id);
      return <section className="mori-sidebar-group mori-topic-sidebar-group" key={topic.id}>
        <button type="button" className="mori-sidebar-feed-item mori-topic-sidebar-toggle" aria-expanded={open}
          onClick={()=>setExpanded(before=>{const next=new Set(before);if(next.has(topic.id))next.delete(topic.id);else next.add(topic.id);return next;})}>
          <ChevronRight size={15} className={open?"is-open":""} aria-hidden/>
          <span className="mori-sidebar-feed-copy"><strong>{topic.title}</strong>
            <span>{i18n.t("moriSidebar.topicCount",{sessions:topic.sessions.length,items:topic.items.length})}
              {topic.historyOnly?" · "+moriOperatorUiText("历史记录 · 待分类"):!topic.open?" · "+i18n.t("moriSidebar.archived"):""}
              {topic.leaseRecovery?" · "+moriOperatorUiText("原回合待核对"):""}</span>
          </span>
        </button>
        {open?<div className="mori-topic-sidebar-detail">
          {topic.summary&&topic.summary!==topic.title?<p className="mori-sidebar-topic-summary">{topic.summary}</p>:null}
          {topic.leaseRecovery&&<p role="status" className="mori-sidebar-empty">{moriOperatorUiText(topic.leaseRecovery.reason)} {moriOperatorUiText("打开话题时会重新核对原回执。")}</p>}
          {topic.sessions.length?<><div className="mori-sidebar-group-title">{i18n.t("moriSidebar.relatedSessions")}</div>
            <ul className="mori-sidebar-feed">{topic.sessions.map(sessionRow)}</ul></>:<p className="mori-sidebar-empty">{i18n.t("moriSidebar.noRelatedSession")}</p>}
          {topic.items.length?<><div className="mori-sidebar-group-title">{i18n.t("moriSidebar.itemProgress")}</div>
            <ul className="mori-sidebar-feed">{topic.items.map(item=><li key={item.id}>
              <button type="button" className="mori-topic-sidebar-progress" onClick={()=>setSelectedItem({topic,item})}>
                <span className="mori-sidebar-session-title">{item.title}</span><span className="mori-topic-sidebar-state">{moriOperatorUiText(stageText[item.stage])}{item.activeExecution&&!(["running","stopping","review"].includes(item.stage))?" · "+moriOperatorUiText("另有工作执行中"):""}</span><ChevronRight size={12} aria-hidden/>
              </button>
            </li>)}</ul></>:null}
        </div>:null}
      </section>;
  };
  const inProgress=topics.filter(topic=>topic.inProgress);
  const unfinished=topics.filter(topic=>topic.unfinished&&!topic.inProgress);
  const history=topics.filter(topic=>!topic.unfinished&&!topic.inProgress);
  return <div className="mori-sidebar-activity">
    {inProgress.length?<section className="mori-sidebar-group" aria-label={i18n.t("moriSidebar.inProgress")}>
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.inProgress")}</div>
      {inProgress.map(topicRow)}
    </section>:null}
    {unfinished.length?<section className="mori-sidebar-group" aria-label={i18n.t("moriSidebar.unfinished")}>
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.unfinished")}</div>
      {unfinished.map(topicRow)}
    </section>:null}
    {history.length?<section className="mori-sidebar-group" aria-label={i18n.t("moriSidebar.recentHistory")}>
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.recentHistory")}</div>
      {history.map(topicRow)}
    </section>:null}
    {unassigned.length?<section className="mori-sidebar-group">
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.unassignedChats")}</div>
      <ul className="mori-sidebar-feed">{unassigned.map(sessionRow)}</ul>
    </section>:null}
    {!topics.length&&!unassigned.length?<p className="mori-sidebar-empty">{i18n.t("moriSidebar.noTopics")}</p>:null}
    {selectedItem?<MoriActivityItemDialog assistantId={assistantId} topicId={selectedItem.topic.id} itemId={selectedItem.item.id}
      topicTitle={selectedItem.topic.title} title={selectedItem.item.title} stage={selectedItem.item.stage}
      {...(selectedLocal?.threadId?{threadId:selectedLocal.threadId}:selectedExternal?.platform?{platform:selectedExternal.platform}:{})}
      onClose={()=>setSelectedItem(undefined)}/>:null}
  </div>;
}

function MoriTopicSidebar({assistantId,currentSessionId,sessionBusy,onOpenSession,pendingInput,onOpenPrimaryPending}:{
  assistantId:string;currentSessionId?:string|undefined;sessionBusy:boolean;onOpenSession:(s:TopicSidebarSession)=>void;
  pendingInput?:MoriAssistantPendingInput|undefined;onOpenPrimaryPending:()=>void;
}){
  const [view,setView]=useState<TopicSidebarView>();
  const [error,setError]=useState(false);
  const request=useRef(0);
  useEffect(()=>{
    const api=window.eco;
    if(!api){setView(undefined);setError(true);return;}
    const reload=async()=>{
      const seq=++request.current;
      try{const next=await api.moriAssistantTopicSidebar(assistantId);
        if(seq===request.current){setView(next);setError(false);}
      }catch{if(seq===request.current){setView(undefined);setError(true);}}
    };
    void reload();
    const offA=api.onMoriAssistantsChanged(e=>{if(e.assistantId===assistantId)void reload();});
    const offO=api.onMoriOperatorChanged(id=>{if(!id||id===assistantId)void reload();});
    const offC=api.onMoriAssistantChanged(()=>void reload());
    const refresh=()=>void reload(); window.addEventListener("focus",refresh);
    return ()=>{++request.current;offA();offO();offC();window.removeEventListener("focus",refresh);};
  },[assistantId,currentSessionId]);
  return <div className="mori-sidebar-chat">
    <MoriActivityPending key={assistantId} assistantId={assistantId}
      {...(pendingInput?{pendingInput}:{})} {...(currentSessionId?{currentThreadId:currentSessionId}:{})}
      {...(view?{view}:{})} onOpenPrimaryPending={onOpenPrimaryPending}/>
    {view?<TopicSidebarList assistantId={assistantId} view={view} currentSessionId={currentSessionId} sessionBusy={sessionBusy} onOpenSession={onOpenSession}/>:
      <p role="status" className="mori-sidebar-empty">{i18n.t(error?"moriSidebar.topicUnavailable":"moriSidebar.loading")}</p>}
  </div>;
}

export function MoriAssistantSidebar({
  assistant,
  isPersonal,
  mood,
  activeTab,
  onSelectTab,
  onCustomize,
  onCollapseSidebar,
  onOpenTopicSession,
  currentSessionId,
  sessionBusy,
  pendingInput,
  onOpenPrimaryPending,
  onOpenCustomization,
  onRemoveAssistant,
  browserEnabled,
  onOpenBrowser,
}: {
  assistant: AssistantProfileSummary;
  isPersonal: boolean;
  mood: MoriIconMood;
  activeTab: MoriSidebarTab;
  onSelectTab: (tab: MoriSidebarTab) => void;
  onCustomize: () => void;
  onCollapseSidebar?: (() => void) | undefined;
  onOpenTopicSession: (session: TopicSidebarSession) => void;
  currentSessionId?: string | undefined;
  sessionBusy: boolean;
  pendingInput?: MoriAssistantPendingInput | undefined;
  onOpenPrimaryPending:()=>void;
  onOpenCustomization: (tab: MoriCustomizationTab) => void;
  onRemoveAssistant: () => void;
  browserEnabled?:boolean|undefined;
  onOpenBrowser?: ((assistantId:string,browserId?:string)=>void)|undefined;
}) {

  const sidebarId = useId();
  return (
    <section className="mori-codex-sidebar" aria-label={i18n.t("moriSidebar.sidebar")}>
      <header className="mori-sidebar-header">
        <div
          className="mori-sidebar-hero"
          title={onCollapseSidebar ? "点击收起侧边栏" : undefined}
          onClick={() => onCollapseSidebar?.()}
        >
          <div className="mori-sidebar-hero-avatar">
            <MoriGazePortrait
              kind={assistant.kind}
              name={assistant.name}
              avatar={assistant.avatar}
              size={68}
              mood={mood}
              gazeTracking
            />
            <button
              type="button"
              className="mori-sidebar-hero-edit"
              title={i18n.t("moriSidebar.edit")}
              aria-label={i18n.t("moriSidebar.edit")}
              onClick={(event) => {
                event.stopPropagation();
                onCustomize();
              }}
            >
              <Pencil size={13} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
          <span className="mori-sidebar-hero-name">
            <span>{assistant.name}</span>
          </span>
        </div>

        <div className="mori-sidebar-tabs" role="tablist" aria-label={i18n.t("moriSidebar.nav")}>
          {SIDEBAR_TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`${sidebarId}-${tab.id}`}
                aria-controls={`${sidebarId}-panel`}
                aria-selected={selected}
                className={`mori-sidebar-tab${selected ? " is-active" : ""}`}
                onClick={() => onSelectTab(tab.id)}
              >
                <span>{tab.id === "topics" ? i18n.t("moriSidebar.topics") : tab.id === "followups" ? i18n.t("moriSidebar.followups") : tab.id === "web" ? i18n.t("moriSidebar.web") : moriOperatorUiText(tab.label)}</span>
              </button>
            );
          })}
        </div>
      </header>
      <div key={`${assistant.id}:${activeTab}`} className="mori-sidebar-body" role="tabpanel"
        id={`${sidebarId}-panel`} aria-labelledby={`${sidebarId}-${activeTab}`} tabIndex={0}>
        {activeTab === "topics" ? (
          <MoriTopicSidebar key={assistant.id} assistantId={assistant.id}
            currentSessionId={currentSessionId} sessionBusy={sessionBusy}
            onOpenSession={onOpenTopicSession} pendingInput={pendingInput} onOpenPrimaryPending={onOpenPrimaryPending} />
        ) : activeTab === "followups" ? (
          <MoriFollowUps key={assistant.id} assistantId={assistant.id}/>
        ) : activeTab === "web" ? (
          <MoriBrowserSidebar assistant={assistant} enabled={browserEnabled} onOpenBrowser={onOpenBrowser}/>
        ) : activeTab === "customize" ? (
          <div className="mori-sidebar-customizations" aria-label={moriOperatorUiText("自定义")}>
            {assistantCustomizationGroups(isPersonal).map(({ title, entries }) => (
              <div className="mori-sidebar-group" key={title}>
                <div role="heading" aria-level={3} className="mori-sidebar-group-title">{moriOperatorUiText(title)}</div>
                <div className="mori-sidebar-links">
                  {entries.map(({ id, label, icon: Icon }) => (
                    <button type="button" key={id} className="mori-sidebar-link mori-sidebar-customization"
                      aria-haspopup="dialog" onClick={() => onOpenCustomization(id)}>
                      <Icon size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      <span>{moriOperatorUiText(label)}</span>
                      {id === "feishu" && assistant.hasFeishuChannel
                        ? <span className="mori-sidebar-customization-state">{moriOperatorUiText("已配置")}</span> : null}
                      <ChevronRight size={14} strokeWidth={ICON_STROKE} aria-hidden="true" className="mori-customization-chevron" />
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <MoriRemoveAssistantAction assistant={assistant} onRemove={onRemoveAssistant}/>
          </div>
        ) : null}
      </div>
    </section>
  );
}
