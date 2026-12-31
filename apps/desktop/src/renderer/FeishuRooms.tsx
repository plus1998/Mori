import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Crown,
  MessagesSquare,
  RefreshCw,
  Search,
  Settings2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type FeishuRoomView, type GroupPost, RESPONSE_LABELS } from "../shared/feishu-rooms";
import type { AssistantProfileSummary } from "../shared/mori-assistants";
import { WorkPortrait } from "./WorkPortrait";
import "./work-rooms.css";

function OwnerBadge() {
  return <span className="room-owner" title={moriOperatorUiText("当前助理的主人")} role="img" aria-label={moriOperatorUiText("主人")}>
    <Crown size={13} strokeWidth={2} aria-hidden />
  </span>;
}

function clock(iso: string) {
  const date = new Date(iso);
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}
function day(iso: string) {
  return new Date(iso).toLocaleDateString("zh-CN", { month: "long", day: "numeric", year: "numeric" });
}

function useFeishuRoomsData(id: string, requested?: string) {
  const [view, setView] = useState<FeishuRoomView>();
  const [error, setError] = useState("");
  const [syncing, sync] = useState(false);
  const [revision, bump] = useState(0);
  const currentId = useRef<string | undefined>(undefined);

  useEffect(() => {
    const api = window.eco;
    if (!api) {
      setError("无法连接桌面端");
      return;
    }
    let disposed = false;
    let timer: number | undefined;
    let sequence = 0;
    const read = async () => {
      const seq = ++sequence;
      try {
        const next = await api.moriFeishuRooms(id, requested ?? currentId.current);
        if (!disposed && seq === sequence) {
          currentId.current = next.selectedId;
          setView(next);
          setError("");
        }
      } catch (err) {
        if (!disposed && seq === sequence) {
          setView(undefined);
          setError(String(err));
        }
      }
    };
    void read();
    const off = api.onMoriOperatorChanged(() => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void read();
      }, 250);
    });
    return () => {
      disposed = true;
      off();
      window.clearTimeout(timer);
    };
  }, [id, requested, revision]);

  async function refresh() {
    sync(true);
    try {
      if (view?.connected && window.eco) await window.eco.moriOperatorListChats({}, id);
      bump((v) => v + 1);
    } catch (err) {
      setError(String(err));
    } finally {
      sync(false);
    }
  }

  return { view, error, syncing, refresh };
}

export function FeishuRoomsSidebarList({
  id,
  selectedChatId,
  onSelectChatId,
  onSetup,
}: {
  id: string;
  selectedChatId?: string | undefined;
  onSelectChatId(chatId: string): void;
  onSetup(): void;
}) {
  const { view, error, syncing, refresh } = useFeishuRoomsData(id, selectedChatId);
  const [query, search] = useState("");
  const activeChatId = selectedChatId ?? view?.selectedId;
  const groups =
    view?.groups.filter((g) =>
      (g.name + " " + g.preview).toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];

  return (
    <div className="feishu-rooms-sidebar">
      <header className="feishu-rooms-sidebar-head">
        <strong>{moriOperatorUiText("飞书群聊")}</strong>
        <small>{groups.length}</small>
        <button
          type="button"
          title={view?.connected ? "同步飞书群列表" : "刷新本地记录"}
          onClick={() => void refresh()}
          disabled={syncing}
        >
          <RefreshCw size={13} className={syncing ? "spinning" : ""} />
        </button>
        <button type="button" title={moriOperatorUiText("飞书设置")} onClick={onSetup}>
          <Settings2 size={14} />
        </button>
      </header>
      <label className="feishu-rooms-sidebar-search">
        <Search size={13} />
        <input
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder={moriOperatorUiText("搜索群名或最近消息")}
        />
      </label>
      <div className="room-list feishu-rooms-sidebar-list">
        {groups.map((group) => (
          <button
            type="button"
            key={group.chatId}
            aria-current={group.chatId === activeChatId ? "page" : undefined}
            onClick={() => onSelectChatId(group.chatId)}
          >
            <WorkPortrait name={group.name} size={32} />
            <span>
              <strong>{group.name}</strong>
              <small title={group.preview}>
                {group.previewOwner && <OwnerBadge />}
                {group.preview || "暂无本地消息"}
              </small>
            </span>
            {group.at && (
              <time>
                {day(group.at) === day(new Date().toISOString())
                  ? clock(group.at)
                  : new Date(group.at).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}
              </time>
            )}
          </button>
        ))}
        {!groups.length && view && (
          <p className="mori-sidebar-empty">{query ? "没有匹配的群聊" : "暂无已接入的群聊"}</p>
        )}
      </div>
      {error && <p role="alert"><UserFacingErrorText error={error} /></p>}
      <footer className="feishu-rooms-sidebar-foot">
        <span className={view?.connected ? "online" : ""} />
        {view?.connected ? "飞书已连接" : "飞书未连接"} {moriOperatorUiText("· 仅本地收发记录")}
      </footer>
    </div>
  );
}

export function FeishuRooms({
  id,
  profiles,
  onSetup,
  onChat,
  hideSidebar = false,
  selectedChatId,
  onSelectChatId,
}: {
  id: string;
  profiles: AssistantProfileSummary[];
  onSetup(): void;
  onChat(id: string): void;
  hideSidebar?: boolean;
  selectedChatId?: string | undefined;
  onSelectChatId?: (chatId: string) => void;
}) {
  const [localRequested, chooseLocal] = useState<string>();
  const requested = selectedChatId ?? localRequested;
  const choose = (chatId: string) => {
    chooseLocal(chatId);
    onSelectChatId?.(chatId);
  };
  const { view, error, syncing, refresh } = useFeishuRoomsData(id, requested);
  const [query, search] = useState("");
  const [focused, focus] = useState(false);
  const [filter, filterBy] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const prevSelectedId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (prevSelectedId.current !== view?.selectedId) {
      prevSelectedId.current = view?.selectedId;
      filterBy("");
    }
  }, [view?.selectedId]);

  const room = view?.groups.find((group) => group.chatId === view.selectedId);
  const people = new Map(profiles.filter((p) => p.kind === "work").map((p) => [p.id, p]));
  const agent = (key: string) => people.get(key)?.name ?? "原助理";
  const author = (post: GroupPost) =>
    post.assistantId ? (people.get(post.assistantId)?.name ?? post.sender) : post.sender;
  const posts = view?.posts ?? [];
  const byId = new Map(posts.map((p) => [p.id, p]));
  const involved = new Set(
    posts.flatMap((post) => [
      ...(post.assistantId ? [post.assistantId] : []),
      ...post.responses.map((r) => r.assistantId),
    ]),
  );
  const visible = posts.filter(
    (post) =>
      !filter ||
      !involved.has(filter) ||
      post.assistantId === filter ||
      post.responses.some((r) => r.assistantId === filter),
  );
  const groups =
    view?.groups.filter((g) =>
      (g.name + " " + g.preview).toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  useLayoutEffect(() => {
    pinned.current = true;
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [room?.chatId, filter, focused]);
  useLayoutEffect(() => {
    if (scroll.current && pinned.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [view]);

  return (
    <div className={"feishu-rooms" + (focused ? " is-focused" : "") + (hideSidebar ? " is-chat-only" : "")}>
      {!hideSidebar ? (
      <aside>
        <header>
          <strong>{moriOperatorUiText("飞书群聊")}</strong>
          <small>{groups.length}</small>
          <button
            type="button"
            title={view?.connected ? "同步飞书群列表" : "刷新本地记录"}
            onClick={() => void refresh()}
            disabled={syncing}
          >
            <RefreshCw size={14} className={syncing ? "spinning" : ""} />
          </button>
          <button type="button" title={moriOperatorUiText("飞书设置")} onClick={onSetup}>
            <Settings2 size={15} />
          </button>
        </header>
        <label>
          <Search size={14} />
          <input value={query} onChange={(e) => search(e.target.value)} placeholder={moriOperatorUiText("搜索群名或最近消息")} />
        </label>
        <div className="room-list">
          {groups.map((group) => (
            <button
              type="button"
              key={group.chatId}
              aria-current={group.chatId === room?.chatId ? "page" : undefined}
              onClick={() => {
                choose(group.chatId);
                filterBy("");
                focus(true);
              }}
            >
              <WorkPortrait name={group.name} size={35} />
              <span>
                <strong>{group.name}</strong>
                <small title={group.preview}>
                  {group.previewOwner && <OwnerBadge />}{group.preview || "暂无本地消息"}
                </small>
              </span>
              {group.at && (
                <time>
                  {day(group.at) === day(new Date().toISOString())
                    ? clock(group.at)
                    : new Date(group.at).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}
                </time>
              )}
            </button>
          ))}
          {!groups.length && view && <p>{query ? "没有匹配的群聊" : "暂无已接入的群聊"}</p>}
        </div>
        {error && <p role="alert"><UserFacingErrorText error={error} /></p>}
        <footer>
          <span className={view?.connected ? "online" : ""} />
          {view?.connected ? "飞书已连接" : "飞书未连接"} {moriOperatorUiText("· 仅本地收发记录")}
        </footer>
      </aside>
      ) : null}
      <section>
        {room && (
          <header>
            <button
              type="button"
              className="room-back"
              onClick={() => focus(false)}
              aria-label={moriOperatorUiText("返回群聊列表")}
            >
              <ArrowLeft size={16} />
            </button>
            <strong title={room.chatId}>{room.name}</strong>
            <small>{moriOperatorUiText("只读")}</small>
            {room.sessionId && (
              <button type="button" onClick={() => room.sessionId && onChat(room.sessionId)}>
                {moriOperatorUiText("助理对话")} <ArrowUpRight size={13} />
              </button>
            )}
          </header>
        )}
        {error && focused && (
          <button type="button" className="room-back" onClick={() => focus(false)}>
            {moriOperatorUiText("返回群聊列表")}
          </button>
        )}
        {room && involved.size > 0 && (
          <nav aria-label={moriOperatorUiText("按参与助理筛选")}>
            <button type="button" aria-pressed={!filter} onClick={() => filterBy("")}>
              {moriOperatorUiText("全部消息")}
            </button>
            {[...involved].map((key) => (
              <button
                type="button"
                aria-pressed={key === filter}
                key={key}
                onClick={() => filterBy(key === filter ? "" : key)}
              >
                <WorkPortrait name={agent(key)} avatar={people.get(key)?.avatar} size={19} />
                {agent(key)}
                {key === id && <small>{moriOperatorUiText("当前")}</small>}
              </button>
            ))}
          </nav>
        )}
        <div
          className="room-timeline"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64;
          }}
        >
          {!room && !error && (
            <div className="room-empty">
              <MessagesSquare size={30} />
              <strong>{view ? "接入飞书群聊" : "正在读取群聊…"}</strong>
              {view && (
                <>
                  <p>{moriOperatorUiText("连接飞书应用并选择接入群，收发消息后即可查看助理回复和协作记录。")}</p>
                  <button type="button" onClick={onSetup}>
                    {moriOperatorUiText("配置飞书")} <ArrowRight size={14} />
                  </button>
                </>
              )}
            </div>
          )}
          {room && !visible.length && <p>{filter ? "没有匹配的消息" : "尚未收到这个群的消息"}</p>}
          {view?.more && <p>{moriOperatorUiText("显示最近 100 条本地消息")}</p>}
          {visible.map((post, i) => {
            const name = author(post);
            const profile = post.assistantId ? people.get(post.assistantId) : undefined;
            const quote = post.replyTo ? byId.get(post.replyTo) : undefined;
            const previous = visible[i - 1];
            return (
              <div key={post.id}>
                {(!previous || day(previous.at) !== day(post.at)) && (
                  <div className="room-date">{day(post.at)}</div>
                )}
                <article className={post.assistantId ? "is-agent" : ""}>
                  <WorkPortrait name={name} avatar={profile?.avatar} size={34} />
                  <div>
                    <header>
                      <strong>{name}</strong>
                      {post.isOwner && <OwnerBadge />}
                      {post.assistantId ? (
                        <b>Agent{profile?.roleTitle ? " · " + profile.roleTitle : ""}</b>
                      ) : post.bot ? (
                        <b>{moriOperatorUiText("机器人")}</b>
                      ) : null}
                      <time dateTime={post.at}>{clock(post.at)}</time>
                      {post.sent && !post.recalled && <small>{moriOperatorUiText("已发送")}</small>}
                    </header>
                    {post.replyTo && (
                      <div className="room-quote">
                        {quote?.isOwner && <OwnerBadge />}
                        {quote ? author(quote) + " · " + quote.text.slice(0, 90) : "回复较早的消息"}
                      </div>
                    )}
                    <div className="room-bubble">{post.text}</div>
                    {post.responses.map((r) => (
                      <div className="room-response" key={r.assistantId} data-handoff={r.hop ? "yes" : "no"}>
                        {r.hop && (
                          <>
                            {name}
                            <ArrowRight size={13} />
                          </>
                        )}
                        <WorkPortrait
                          size={16}
                          name={agent(r.assistantId)}
                          avatar={people.get(r.assistantId)?.avatar}
                        />
                        <strong>{agent(r.assistantId)}</strong>
                        {r.hop && <span>{moriOperatorUiText("交接 · 第")} {r.hop} {moriOperatorUiText("跳")}</span>}
                        <span data-state={r.status}>{RESPONSE_LABELS[r.status]}</span>
                      </div>
                    ))}
                  </div>
                </article>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
