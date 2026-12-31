import { i18n } from "./i18n";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleAlert,
  CircleHelp,
  CircleStop,
  Clock3,
  Archive,
  LoaderCircle,
  TriangleAlert,
  MessageCircle,
  ListChecks,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import type { AssistantProfileSummary } from "../shared/mori-assistants";
import type { MoriAssistantPendingInput } from "../shared/mori-assistant";
import type { TopicActivityStage, TopicSidebarView, TopicSidebarSession } from "../shared/assistant-topic-activity";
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
  if (!loader) return Promise.reject(new Error(moriOperatorUiText("桌宠资源接口不可用。")));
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
              title={active ? moriOperatorUiText("{{v0}} · 点击展开助理侧边栏", {v0: item.name}) : moriOperatorUiText("切换到 {{v0}}", {v0: item.name})}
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
          title={moriOperatorUiText("切换到 {{v0}}", {v0: item.name})}
          aria-label={moriOperatorUiText("切换到 {{v0}}", {v0: item.name})}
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
  const hint=personal ? moriOperatorUiText("内置个人助理不可移除。") : blocked ? moriOperatorUiText("仍有运行、排队、待确认、待核对或后续跟进，暂不能移除。") : moriOperatorUiText("仅从助理列表移除，本地资料会保留。");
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

type TopicRow=TopicSidebarView["topics"][number];
type TopicItem=TopicRow["items"][number];
type TopicIconStage=TopicActivityStage|"unfinished"|"finished";
function itemIcon(stage:TopicIconStage){
  switch(stage){
    case "running":return LoaderCircle;
    case "done":return CircleCheck;
    case "finished":return Archive;
    case "stopped":case "stopping":return CircleStop;
    case "historical":return Archive;
    case "decision":case "user_review":return CircleHelp;
    case "blocked":case "changes":return CircleAlert;
    case "reconcile":case "review_pending":return TriangleAlert;
    case "review":return ListChecks;
    case "queued":return Clock3;
    default:return Circle;
  }
}
function topicStatus(topic:TopicRow):{stage:TopicIconStage;label:string}{
  if(topic.inProgress)return {stage:"running",label:i18n.t("moriSidebar.inProgress")};
  if(topic.leaseRecovery)return {stage:"reconcile",label:moriOperatorUiText("原回合待核对")};
  if(topic.historyOnly)return {stage:"historical",label:moriOperatorUiText("历史记录 · 待分类")};
  if(!topic.unfinished){
    if(topic.items.length&&topic.items.every(i=>i.stage==="done"))return {stage:"done",label:moriOperatorUiText(stageText.done)};
    if(topic.items.length&&topic.items.every(i=>i.stage==="stopped"))return {stage:"stopped",label:moriOperatorUiText(stageText.stopped)};
    if(!topic.open||topic.items.some(i=>i.stage==="historical"))return {stage:"historical",label:i18n.t("moriSidebar.archived")};
    return {stage:"finished",label:i18n.t("moriSidebar.ended")};
  }
  const stage=(["decision","user_review","reconcile","review_pending","blocked","changes","stopping","review","queued","running","received"] as const)
    .find(s=>topic.items.some(i=>i.stage===s));
  // A persisted running label without a verified live run must not masquerade
  // as a currently executing topic.
  return stage&&stage!=="running"?{stage,label:moriOperatorUiText(stageText[stage])}:{stage:"unfinished",label:i18n.t("moriSidebar.unfinished")};
}
function itemStatus(item:TopicItem){
  return moriOperatorUiText(stageText[item.stage])+(item.activeExecution&&!["running","stopping","review"].includes(item.stage)?" · "+moriOperatorUiText("另有工作执行中"):"");
}
function TopicStatusIcon({stage,label,animate=stage==="running"}:{stage:TopicIconStage;label:string;animate?:boolean}){
  const Icon=itemIcon(stage);
  return <span className="mori-topic-status-icon" data-stage={stage} title={label} role="img" aria-label={label}>
    <Icon size={15} strokeWidth={1.8} aria-hidden="true" className={animate?"mori-topic-status-spinner":undefined}/>
  </span>;
}
function TopicSessionRow({session:s,currentSessionId,sessionBusy,onOpenSession}:{
  session:TopicSidebarSession;currentSessionId?:string|undefined;sessionBusy:boolean;onOpenSession:(session:TopicSidebarSession)=>void;
}){
  return <li><button type="button" className={"mori-sidebar-session-item"+(s.threadId===currentSessionId?" is-active":"")}
    disabled={sessionBusy} onClick={()=>onOpenSession(s)}>
    {s.kind==="project"?<ListChecks size={14} aria-hidden/>:s.platform==="feishu"?
      <img className="mori-session-platform-icon" src="./platform-icons/feishu.png" alt={moriOperatorUiText("飞书")} width={14} height={14}/>:
      s.platform==="wechat"?<MessageCircle size={14} aria-label={moriOperatorUiText("微信")}/>:<MessageCircle size={14} aria-hidden/>}
    <span className="mori-sidebar-session-title">{s.title}</span>
    {s.kind==="project"?<span className="mori-topic-sidebar-state">{i18n.t("moriSidebar.projectSession")}</span>:
      s.threadId===currentSessionId?<Check size={13} aria-hidden/>:
      (s.state==="retired"||s.state==="interrupted")?<span className="mori-topic-sidebar-state">{i18n.t("moriSidebar.historySession")}</span>:null}
  </button></li>;
}
export function TopicSidebarList({view,currentSessionId,sessionBusy,onOpenSession,onOpenTopic}:{
  view:TopicSidebarView;currentSessionId?:string|undefined;sessionBusy:boolean;onOpenSession:(session:TopicSidebarSession)=>void;
  onOpenTopic:(id:string,trigger:HTMLButtonElement)=>void;
}){
  const {topics,unassigned}=view;
  const topicRow=(topic:TopicRow)=>{
    const status=topicStatus(topic),latest=topic.items[0]; // persisted updated_at DESC
    const detail=latest?.progress&&latest.progress!==stageText[latest.stage]?latest.progress:
      latest?.title&&latest.title!==topic.title?latest.title:topic.summary;
    // The Topic status remains authoritative even when its newest item
    // is completed but another item is still blocked/running. In mixed
    // states, identify that newest item rather than implying the whole
    // Topic has just reached the newest item's status.
    const newestDetail=latest&&latest.stage!==status.stage&&detail&&detail!==latest.title?
      latest.title+"："+detail:detail;
    const preview=status.label+(newestDetail?" · "+newestDetail:"");
    return <button type="button" key={topic.id} className="mori-sidebar-feed-item mori-topic-sidebar-row"
      data-topic-key={topic.id} onClick={e=>onOpenTopic(topic.id,e.currentTarget)}>
      <TopicStatusIcon {...status}/>
      <span className="mori-sidebar-feed-copy"><strong>{topic.title}</strong><span>{preview}</span></span>
      <ChevronRight className="mori-topic-row-arrow" size={13} aria-hidden/>
    </button>;
  };
  const groups=[
    {name:i18n.t("moriSidebar.inProgress"),items:topics.filter(t=>t.inProgress)},
    {name:i18n.t("moriSidebar.unfinished"),items:topics.filter(t=>t.unfinished&&!t.inProgress)},
    {name:i18n.t("moriSidebar.recentHistory"),items:topics.filter(t=>!t.unfinished&&!t.inProgress)},
  ];
  return <div className="mori-sidebar-activity">
    {groups.filter(g=>g.items.length).map(g=><section key={g.name} className="mori-sidebar-group mori-topic-list-group" aria-label={g.name}>
      <div className="mori-sidebar-group-title">{g.name}</div>{g.items.map(topicRow)}
    </section>)}
    {unassigned.length?<section className="mori-sidebar-group">
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.unassignedChats")}</div>
      <ul className="mori-sidebar-feed">{unassigned.map(s=><TopicSessionRow key={s.threadId} session={s} currentSessionId={currentSessionId} sessionBusy={sessionBusy} onOpenSession={onOpenSession}/>)}</ul>
    </section>:null}
    {!topics.length&&!unassigned.length?<p className="mori-sidebar-empty">{i18n.t("moriSidebar.noTopics")}</p>:null}
  </div>;
}
export function TopicSidebarDetail({assistantId,topic,currentSessionId,sessionBusy,onOpenSession}:{
  assistantId:string;topic:TopicRow;currentSessionId?:string|undefined;sessionBusy:boolean;
  onOpenSession:(session:TopicSidebarSession)=>void;
}){
  const [selectedItemId,setSelectedItemId]=useState<string>();
  const item=topic.items.find(i=>i.id===selectedItemId),status=topicStatus(topic);
  // Re-resolve the current item and its real scope on every projection
  // update; a removed/revoked item cannot keep a stale modal alive.
  useEffect(()=>{if(selectedItemId&&!item)setSelectedItemId(undefined);},[selectedItemId,item]);
  const context=topic.detailContext;
  return <section className="mori-topic-detail-page" aria-label={i18n.t("moriSidebar.topicDetail")}>
    <div className="mori-topic-detail-heading">
      <div className="mori-topic-detail-title"><TopicStatusIcon {...status}/><h3>{topic.title}</h3></div>
      <span className="mori-topic-detail-status">{status.label}</span>
      {topic.summary&&topic.summary!==topic.title?<p className="mori-sidebar-topic-summary">{topic.summary}</p>:null}
      {topic.leaseRecovery?<p role="status" className="mori-topic-detail-warning">{moriOperatorUiText(topic.leaseRecovery.reason)} {moriOperatorUiText("打开话题时会重新核对原回执。")}</p>:null}
    </div>
    <section className="mori-sidebar-group mori-topic-detail-items" aria-label={i18n.t("moriSidebar.itemProgress")}>
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.itemProgress")}</div>
      {topic.items.length?<ol className="mori-topic-timeline">
        {topic.items.map(i=><li key={i.id}>
          <button type="button" className="mori-topic-timeline-row" onClick={()=>setSelectedItemId(i.id)}>
            <TopicStatusIcon stage={i.stage} label={itemStatus(i)} animate={i.stage==="running"&&!!i.activeExecution}/>
            <span className="mori-topic-timeline-copy"><strong>{i.title}</strong>
              <span className="mori-topic-timeline-status">{itemStatus(i)}</span>
              {i.progress&&i.progress!==i.title&&i.progress!==stageText[i.stage]?<span className="mori-topic-timeline-preview">{i.progress}</span>:null}
            </span><ChevronRight size={13} aria-hidden className="mori-topic-row-arrow"/>
          </button>
        </li>)}
      </ol>:<p className="mori-sidebar-empty">{i18n.t("moriSidebar.noWorkItems")}</p>}
    </section>
    {topic.sessions.length?<section className="mori-sidebar-group mori-topic-related-sessions" aria-label={i18n.t("moriSidebar.relatedSessions")}>
      <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.relatedSessions")}</div>
      <ul className="mori-sidebar-feed">{topic.sessions.map(s=><TopicSessionRow key={s.threadId} session={s} currentSessionId={currentSessionId} sessionBusy={sessionBusy} onOpenSession={onOpenSession}/>)}</ul>
    </section>:null}
    {item?<MoriActivityItemDialog assistantId={assistantId} topicId={topic.id} itemId={item.id}
      topicTitle={topic.title} title={item.title} stage={item.stage}
      {...(context?.platform==="desktop"&&context.threadId?{threadId:context.threadId}:context?.platform==="feishu"||context?.platform==="wechat"?{platform:context.platform}:{})}
      onClose={()=>setSelectedItemId(undefined)}/>:null}
  </section>;
}

function MoriTopicSidebar({assistantId,currentSessionId,sessionBusy,onOpenSession,pendingInput,onOpenPrimaryPending,selectedTopicId,onSelectTopic}:{
  assistantId:string;currentSessionId?:string|undefined;sessionBusy:boolean;onOpenSession:(session:TopicSidebarSession)=>void;
  pendingInput?:MoriAssistantPendingInput|undefined;onOpenPrimaryPending:()=>void;
  selectedTopicId:string|undefined;onSelectTopic:(id:string|undefined)=>void;
}){
  const [view,setView]=useState<TopicSidebarView>();
  const [error,setError]=useState(false);
  const request=useRef(0);
  const root=useRef<HTMLDivElement>(null);
  const selectedTopic=view?.topics.find(t=>t.id===selectedTopicId);
  const listPosition=useRef<{top:number;trigger:HTMLButtonElement;topicId:string}|undefined>(undefined);
  const wasDetail=useRef(false);
  const openTopic=(id:string,trigger:HTMLButtonElement)=>{
    listPosition.current={top:root.current?.closest(".mori-sidebar-body")?.scrollTop??0,trigger,topicId:id};
    onSelectTopic(id);
  };
  // The real scroll container is shared with Pending. The list is kept
  // mounted but hidden, so opening a topic never mutates the main chat or
  // loses the scroll/focus position when the user returns.
  useLayoutEffect(()=>{
    const body=root.current?.closest(".mori-sidebar-body");
    if(!body)return;
    if(selectedTopic){
      if(!wasDetail.current){body.scrollTop=0;root.current?.closest(".mori-codex-sidebar")?.querySelector<HTMLElement>("[data-topic-back]")?.focus({preventScroll:true});}
      wasDetail.current=true;
    }else if(wasDetail.current){
      wasDetail.current=false;
      const saved=listPosition.current;
      if(saved){
        body.scrollTop=saved.top;
        const target=saved.trigger.isConnected?saved.trigger:[...root.current!.querySelectorAll<HTMLButtonElement>("[data-topic-key]")].find(b=>b.dataset.topicKey===saved.topicId);
        target?.focus({preventScroll:true});
      }
    }
  },[selectedTopic?.id]);
  useEffect(()=>{if(selectedTopicId&&!selectedTopic)onSelectTopic(undefined);},[selectedTopicId,selectedTopic,onSelectTopic]);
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
  return <div className="mori-sidebar-chat" ref={root}>
    <div className="mori-topic-sidebar-home" hidden={!!selectedTopic}>
      <MoriActivityPending key={assistantId} assistantId={assistantId}
        {...(pendingInput?{pendingInput}:{})} {...(currentSessionId?{currentThreadId:currentSessionId}:{})}
        {...(view?{view}:{})} onOpenPrimaryPending={onOpenPrimaryPending}/>
      {view?<TopicSidebarList view={view} currentSessionId={currentSessionId} sessionBusy={sessionBusy} onOpenSession={onOpenSession} onOpenTopic={openTopic}/>:
        <p role="status" className="mori-sidebar-empty">{i18n.t(error?"moriSidebar.topicUnavailable":"moriSidebar.loading")}</p>}
    </div>
    {selectedTopic?<TopicSidebarDetail key={selectedTopic.id} assistantId={assistantId} topic={selectedTopic} currentSessionId={currentSessionId}
      sessionBusy={sessionBusy} onOpenSession={onOpenSession}/>:null}
  </div>;
}

export function MoriAssistantSidebar({
  assistant,
  isPersonal,
  mood,
  activeTab,
  isOpen,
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
  isOpen:boolean;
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
  // A Topic is a whole sidebar destination, not an expansion under a tab.
  // Bind navigation to the assistant identity: switching/closing can't reopen
  // someone else's historical details, and the main composer is untouched.
  const [detail,setDetail]=useState<{assistantId:string;topicId:string}>();
  const selectedTopicId=isOpen&&activeTab==="topics"&&detail?.assistantId===assistant.id?detail.topicId:undefined;
  const onSelectTopic=useCallback((id:string|undefined)=>setDetail(id?{assistantId:assistant.id,topicId:id}:undefined),[assistant.id]);
  useEffect(()=>{if(detail&&(!isOpen||detail.assistantId!==assistant.id||activeTab!=="topics"))setDetail(undefined);},[assistant.id,activeTab,detail,isOpen]);
  return (
    <section className={"mori-codex-sidebar"+(selectedTopicId?" is-topic-detail":"")} aria-label={i18n.t("moriSidebar.sidebar")}>
      {selectedTopicId?<header className="mori-topic-detail-nav">
        <button type="button" className="mori-topic-detail-back" data-topic-back title={i18n.t("moriSidebar.backToActivity")}
          aria-label={i18n.t("moriSidebar.backToActivity")} onClick={()=>onSelectTopic(undefined)}>
          <ChevronLeft size={20} strokeWidth={2} aria-hidden/>
        </button>
      </header>:<header className="mori-sidebar-header">
        <div
          className="mori-sidebar-hero"
          title={onCollapseSidebar ? moriOperatorUiText("点击收起侧边栏") : undefined}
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
      </header>}
      <div key={`${assistant.id}:${activeTab}`} className="mori-sidebar-body" {...(!selectedTopicId?{
        role:"tabpanel",id:`${sidebarId}-panel`,"aria-labelledby":`${sidebarId}-${activeTab}`}: {})} tabIndex={0}>
        {activeTab === "topics" ? (
          <MoriTopicSidebar key={assistant.id} assistantId={assistant.id}
            currentSessionId={currentSessionId} sessionBusy={sessionBusy}
            onOpenSession={onOpenTopicSession} pendingInput={pendingInput} onOpenPrimaryPending={onOpenPrimaryPending}
            selectedTopicId={selectedTopicId} onSelectTopic={onSelectTopic} />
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
