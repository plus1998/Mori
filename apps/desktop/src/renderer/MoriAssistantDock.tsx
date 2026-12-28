import { i18n } from "./i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronRight,
  Circle,
  CircleCheck,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";
import type { AssistantProfileSummary } from "../shared/mori-assistants";
import type { MoriAssistantSession } from "../shared/mori-assistant";
import type { ThreadSummary } from "../shared/ipc";
import {
  FOREST_MASCOT_KEYS,
  OCEAN_MASCOT_KEYS,
  defaultBuiltinMascotForAssistant,
  isBuiltinMascotKey,
  petAvatar,
  type AssistantPortrait,
  type BuiltinMascotKey,
  type MoriAvatarSettings,
} from "../shared/mori-avatar";
import type { MoriPetAsset, MoriPetList } from "../shared/mori-pet";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
import { MoriAvatar } from "./MoriAvatar";
import type { MoriIconMood } from "./MoriIcon";
import {
  BUILTIN_MASCOTS,
  MoriMascot,
  computePetGazeDirection,
  subscribeGlobalPointer,
} from "./MoriMascot";
import { MoriPetSprite } from "./MoriPetSprite";
import { WorkPortrait } from "./WorkPortrait";
import { FeishuRoomsSidebarList } from "./FeishuRooms";
import { MoriApprovalsSidebarList, type SelectedApprovalItem } from "./MoriOperatorApprovalsTab";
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

const firstPetFrame = (petKey: string): MoriAvatarSettings => ({
  petKey,
  animation: "idle",
  frame: 0,
  zoom: 1,
});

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
    if (!gazeTracking || petAsset?.version !== 2) {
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

  if (petAsset && petAsset.version === 2 && gazeTracking) {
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
}: {
  assistants: AssistantProfileSummary[];
  activeAssistantId: string;
  activeMood?: MoriIconMood;
  onSelectAssistant: (assistantId: string) => void;
  onOpenSidebar: () => void;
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
      </div>
    </nav>
  );
}

export function MoriHeaderAssistantSwitcher({
  assistants,
  activeAssistantId,
  onSelectAssistant,
}: {
  assistants: AssistantProfileSummary[];
  activeAssistantId: string;
  onSelectAssistant: (assistantId: string) => void;
}) {
  const others = assistants.filter((item) => item.id !== activeAssistantId);
  if (others.length === 0) return null;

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
    </nav>
  );
}

export type MoriSidebarTab = "home" | "activity" | "chat" | "groups" | "approvals";

const SIDEBAR_TABS: ReadonlyArray<{ id: MoriSidebarTab; label: string }> = [
  { id: "home", label: "主页" },
  { id: "activity", label: "活动" },
  { id: "chat", label: "对话" },
  { id: "groups", label: "群聊" },
  { id: "approvals", label: "审批" },
];

export function MoriAssistantSidebar({
  assistant,
  isPersonal,
  mood,
  activeTab,
  onSelectTab,
  onCustomize,
  onCollapseSidebar,
  tasks,
  taskStatusLabels,
  onOpenTask,
  sessions,
  currentSessionId,
  sessionBusy,
  historyQuery,
  onHistoryQueryChange,
  onSwitchSession,
  onNewSession,
  onOpenSettings,
  onOpenTracker,
  onOpenKnowledge,
  onOpenFeishuSettings,
  selectedFeishuRoomId,
  onSelectFeishuRoom,
  selectedApproval,
  onSelectApproval,
}: {
  assistant: AssistantProfileSummary;
  isPersonal: boolean;
  mood: MoriIconMood;
  activeTab: MoriSidebarTab;
  onSelectTab: (tab: MoriSidebarTab) => void;
  onCustomize: () => void;
  onCollapseSidebar?: (() => void) | undefined;
  tasks: ThreadSummary[];
  taskStatusLabels: Record<string, string>;
  onOpenTask: (taskId: string) => void;
  sessions: MoriAssistantSession[];
  currentSessionId?: string | undefined;
  sessionBusy: boolean;
  historyQuery: string;
  onHistoryQueryChange: (value: string) => void;
  onSwitchSession: (threadId: string) => void;
  onNewSession: () => void;
  onOpenSettings: () => void;
  onOpenTracker: () => void;
  onOpenKnowledge: () => void;
  onOpenFeishuSettings: () => void;
  selectedFeishuRoomId?: string | undefined;
  onSelectFeishuRoom: (chatId: string) => void;
  selectedApproval: SelectedApprovalItem | null;
  onSelectApproval: (item: SelectedApprovalItem) => void;
}) {
  const orderedTasks = [...tasks].reverse();
  const isTaskInProgress = (status: ThreadSummary["status"]) =>
    status === "running" || status === "queued" || status === "blocked" || status === "awaiting_plan";
  const inProgressTasks = orderedTasks.filter((task) => isTaskInProgress(task.status));
  const completedTasks = orderedTasks.filter((task) => !isTaskInProgress(task.status));
  const feishuSessions = sessions.filter((s) => s.imPlatform === "feishu");
  const pendingApprovals = assistant.pendingApprovalCount ?? 0;

  return (
    <section className="mori-codex-sidebar" aria-label={i18n.t("moriSidebar.sidebar")}>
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
          const badge = tab.id === "approvals" && pendingApprovals > 0 ? pendingApprovals : 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`mori-sidebar-tab${selected ? " is-active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
            >
              <span>{tab.label}</span>
              {badge > 0 ? <span className="mori-sidebar-tab-badge">{badge > 9 ? "9+" : badge}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="mori-sidebar-body">
        {activeTab === "activity" ? (
          <div className="mori-sidebar-activity">
            {inProgressTasks.length > 0 ? (
              <div className="mori-sidebar-group">
                <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.running")}</div>
                <ul className="mori-sidebar-feed">
                  {inProgressTasks.map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        className="mori-sidebar-feed-item"
                        onClick={() => onOpenTask(task.id)}
                      >
                        <Circle className="mori-sidebar-feed-icon is-running" size={16} strokeWidth={1.7} aria-hidden="true" />
                        <span className="mori-sidebar-feed-copy">
                          <strong>{task.title}</strong>
                          <span>{task.message || taskStatusLabels[task.status] || "进行中"}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {completedTasks.length > 0 ? (
              <div className="mori-sidebar-group">
                <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.done")}</div>
                <ul className="mori-sidebar-feed">
                  {completedTasks.slice(0, 20).map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        className="mori-sidebar-feed-item"
                        onClick={() => onOpenTask(task.id)}
                      >
                        <CircleCheck className="mori-sidebar-feed-icon is-done" size={16} strokeWidth={1.8} aria-hidden="true" />
                        <span className="mori-sidebar-feed-copy">
                          <strong>{task.title}</strong>
                          <span>{task.message || taskStatusLabels[task.status] || "已完成"}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {inProgressTasks.length === 0 && completedTasks.length === 0 ? (
              <p className="mori-sidebar-empty">{i18n.t("moriSidebar.empty")}</p>
            ) : null}
          </div>
        ) : activeTab === "home" ? (
          <div className="mori-sidebar-group">
            <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.shortcuts")}</div>
            <div className="mori-sidebar-links">
              <button type="button" className="mori-sidebar-link" onClick={onOpenSettings}>
                <Settings size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>{isPersonal ? "个人助理设置" : "当前工作伙伴设置"}</span>
              </button>
              <button type="button" className="mori-sidebar-link" onClick={onOpenTracker}>
                <ListChecks size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>{i18n.t("moriSidebar.follow")}</span>
              </button>
              <button type="button" className="mori-sidebar-link" onClick={onOpenKnowledge}>
                <BookOpen size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>{isPersonal ? "知识库与记忆" : "知识库"}</span>
              </button>
            </div>
          </div>
        ) : activeTab === "chat" ? (
          <div className="mori-sidebar-chat">
            <button
              type="button"
              className="mori-sidebar-link is-primary"
              disabled={sessionBusy}
              onClick={onNewSession}
            >
              <Plus size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>{i18n.t("moriSidebar.newChat")}</span>
            </button>
            <label className="mori-sidebar-search">
              <Search size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <input
                type="text"
                placeholder={i18n.t("moriSidebar.searchHint")}
                aria-label={i18n.t("moriSidebar.search")}
                value={historyQuery}
                onChange={(event) => onHistoryQueryChange(event.target.value)}
              />
            </label>
            {sessions.length > 0 ? (
              <ul className="mori-sidebar-feed">
                {sessions.map((item) => {
                  const selected = item.threadId === currentSessionId;
                  return (
                    <li key={item.threadId}>
                      <button
                        type="button"
                        className={`mori-sidebar-session-item${selected ? " is-active" : ""}`}
                        disabled={sessionBusy}
                        onClick={() => onSwitchSession(item.threadId)}
                      >
                        {item.imPlatform === "feishu" ? (
                          <img
                            className="mori-session-platform-icon"
                            src="./platform-icons/feishu.png"
                            alt={i18n.t("moriSidebar.feishu")}
                            width={14}
                            height={14}
                          />
                        ) : null}
                        <span className="mori-sidebar-session-title">{item.title}</span>
                        {selected ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mori-sidebar-empty">{historyQuery ? "未找到匹配的对话" : "暂无历史对话"}</p>
            )}
          </div>
        ) : activeTab === "groups" ? (
          !isPersonal ? (
            <FeishuRoomsSidebarList
              key={assistant.id}
              id={assistant.id}
              selectedChatId={selectedFeishuRoomId}
              onSelectChatId={onSelectFeishuRoom}
              onSetup={onOpenFeishuSettings}
            />
          ) : (
            <div className="mori-sidebar-group">
              <div className="mori-sidebar-group-title">{i18n.t("moriSidebar.groups")}</div>
              {feishuSessions.length > 0 ? (
                <ul className="mori-sidebar-feed">
                  {feishuSessions.map((item) => (
                    <li key={item.threadId}>
                      <button
                        type="button"
                        className={`mori-sidebar-session-item${item.threadId === currentSessionId ? " is-active" : ""}`}
                        disabled={sessionBusy}
                        onClick={() => onSwitchSession(item.threadId)}
                      >
                        <img
                          className="mori-session-platform-icon"
                          src="./platform-icons/feishu.png"
                          alt={i18n.t("moriSidebar.feishu")}
                          width={14}
                          height={14}
                        />
                        <span className="mori-sidebar-session-title">{item.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mori-sidebar-empty">{i18n.t("moriSidebar.noGroups")}</p>
              )}
              <button type="button" className="mori-sidebar-link" onClick={onOpenFeishuSettings}>
                <Settings size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>{i18n.t("moriSidebar.channels")}</span>
              </button>
            </div>
          )
        ) : (
          <MoriApprovalsSidebarList
            key={assistant.id}
            assistantId={assistant.id}
            selected={selectedApproval}
            onSelect={onSelectApproval}
          />
        )}
      </div>
    </section>
  );
}

export function MoriIdentityModal({
  assistant,
  onClose,
  onSave,
}: {
  assistant: AssistantProfileSummary;
  onClose: () => void;
  onSave: (patch: { name?: string; avatar?: AssistantPortrait | null }) => Promise<void>;
}) {
  const [name, setName] = useState(assistant.name);
  const [avatar, setAvatar] = useState<AssistantPortrait | null>(assistant.avatar ?? null);
  const [petList, setPetList] = useState<MoriPetList>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setName(assistant.name);
    setAvatar(assistant.avatar ?? null);
    setError("");
  }, [assistant.id, assistant.name, assistant.avatar]);

  const refreshPets = useCallback(async () => {
    try {
      if (window.eco?.moriPetsList) {
        setPetList(await window.eco.moriPetsList());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refreshPets();
  }, [refreshPets]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const applyAvatar = async (next: AssistantPortrait | null) => {
    const previous = avatar;
    setAvatar(next);
    setError("");
    setBusy(true);
    try {
      await onSave({ avatar: next });
    } catch (err) {
      setAvatar(previous);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const commitName = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(i18n.t("moriSidebar.blank"));
      setName(assistant.name);
      return;
    }
    if (trimmed.length > 60) {
      setError(i18n.t("moriSidebar.longName"));
      return;
    }
    if (trimmed === assistant.name) return;
    setError("");
    setBusy(true);
    try {
      await onSave({ name: trimmed });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const importPet = async () => {
    if (!window.eco?.moriPetsImport) return;
    setBusy(true);
    setError("");
    try {
      const pet = await window.eco.moriPetsImport();
      if (pet) {
        await refreshPets();
        await applyAvatar(firstPetFrame(pet.key));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const effectiveBuiltin: BuiltinMascotKey | null = isBuiltinMascotKey(avatar)
    ? avatar
    : !avatar
      ? defaultBuiltinMascotForAssistant(assistant.kind)
      : null;
  const activePetKey = petAvatar(avatar)?.petKey ?? null;

  return (
    <div
      className="mori-identity-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="mori-identity-modal"
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t("moriSidebar.customize")}
      >
        <button
          type="button"
          className="mori-identity-close"
          aria-label={i18n.t("moriSidebar.close")}
          onClick={onClose}
        >
          <X size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>

        <div className="mori-identity-hero">
          <div className="mori-identity-preview">
            <MoriGazePortrait
              kind={assistant.kind}
              name={name || assistant.name}
              avatar={avatar}
              size={84}
              gazeTracking
            />
          </div>
          <label className="mori-identity-name-wrap">
            <input
              ref={nameInputRef}
              type="text"
              className="mori-identity-name-input"
              aria-label={i18n.t("moriSidebar.name")}
              value={name}
              maxLength={60}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => void commitName()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void commitName();
                  nameInputRef.current?.blur();
                }
              }}
            />
            <Pencil className="mori-identity-name-icon" size={13} strokeWidth={1.8} aria-hidden="true" />
          </label>
        </div>

        <div className="mori-identity-section">
          <div className="mori-identity-section-title">{i18n.t("moriSidebar.forest")}</div>
          <div className="mori-identity-grid" role="group" aria-label={i18n.t("moriSidebar.forestAvatars")}>
            {FOREST_MASCOT_KEYS.map((key) => {
              const def = BUILTIN_MASCOTS[key];
              const selected = effectiveBuiltin === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={`mori-identity-tile${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  disabled={busy}
                  title={`${def.label}（${def.zhLabel}）`}
                  onClick={() => void applyAvatar(key)}
                >
                  <MoriMascot mascot={key} size={50} gazeTracking />
                  <span className="mori-identity-tile-label">{def.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mori-identity-section">
          <div className="mori-identity-section-title">{i18n.t("moriSidebar.ocean")}</div>
          <div className="mori-identity-grid" role="group" aria-label={i18n.t("moriSidebar.oceanAvatars")}>
            {OCEAN_MASCOT_KEYS.map((key) => {
              const def = BUILTIN_MASCOTS[key];
              const selected = effectiveBuiltin === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={`mori-identity-tile${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  disabled={busy}
                  title={`${def.label}（${def.zhLabel}）`}
                  onClick={() => void applyAvatar(key)}
                >
                  <MoriMascot mascot={key} size={50} gazeTracking />
                  <span className="mori-identity-tile-label">{def.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mori-identity-section">
          <div className="mori-identity-section-title">{i18n.t("moriSidebar.pets")}</div>
          <div className="mori-identity-grid" role="group" aria-label={i18n.t("moriSidebar.avatars")}>
            <button
              type="button"
              className="mori-identity-tile is-import"
              disabled={busy}
              title={i18n.t("moriSidebar.import")}
              aria-label={i18n.t("moriSidebar.import")}
              onClick={() => void importPet()}
            >
              <Plus size={22} strokeWidth={1.6} aria-hidden="true" />
            </button>
            {petList?.pets.map((pet) => {
              const selected = activePetKey === pet.key;
              return (
                <button
                  key={pet.key}
                  type="button"
                  className={`mori-identity-tile${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  disabled={busy}
                  title={pet.name}
                  onClick={() => void applyAvatar(firstPetFrame(pet.key))}
                >
                  <MoriAvatar avatar={firstPetFrame(pet.key)} size={50} />
                  <span className="mori-identity-tile-label">{pet.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {error ? (
          <p className="mori-identity-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
