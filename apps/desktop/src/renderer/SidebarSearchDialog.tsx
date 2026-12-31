import { UserFacingErrorText } from "./UserFacingErrorText";
import { i18n } from "./i18n";
import {
  Activity,
  Clock3,
  Folder,
  Globe,
  ListTodo,
  MessageCirclePlus,
  Monitor,
  Search,
  Server,
  MessageSquare,
} from "lucide-react";
import { type RefObject, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { pathToName } from "../shared/home-project";
import type { LandingComposerDraftSummary, ThreadSummary } from "../shared/ipc";
import type { ScheduleDefinition } from "../shared/scheduling";
import { matchesProjectSearchTerms } from "../shared/project-pinyin-search";
import type { ProjectTodo } from "../shared/project-todos";
import type { SshBookmarkView } from "../shared/ssh-bookmarks";
import type { WebChatItem } from "../shared/web-chat-list";

export interface SidebarSearchProject {
  path: string;
  name: string;
  /** Pinyin spellings of a Chinese project name, e.g. "会话存档" -> "huihuacundang". */
  searchTerms?: readonly string[];
}

export type SidebarSearchNewThreadDraft = LandingComposerDraftSummary;

type ThreadSearchStatus = "running" | "queued" | "drafts";

export type SidebarSearchResult =
  | { kind: "thread"; key: string; thread: ThreadSummary; projectName: string; statuses: ThreadSearchStatus[] }
  | {
      kind: "new_thread_draft";
      key: string;
      projectPath: string;
      projectName: string;
      prompt: string;
      hasAttachments: boolean;
      updatedAt: string;
    }
  | { kind: "scheduled_message"; key: string; message: ScheduleDefinition; thread: ThreadSummary }
  | { kind: "project"; key: string; project: SidebarSearchProject }
  | { kind: "todo"; key: string; todo: ProjectTodo; projectName: string }
  | { kind: "web_chat"; key: string; item: WebChatItem }
  | { kind: "ssh_bookmark"; key: string; bookmark: SshBookmarkView }
  | { kind: "browser_page"; key: string; page: SidebarSearchBrowserPage };

export interface SidebarSearchBrowserPage {
  id: string;
  title: string;
  url: string;
  faviconUrl?: string;
}

export type SidebarSearchCategory =
  | "all"
  | "projects"
  | "threads"
  | "todos"
  | "websites"
  | "ssh"
  | "pages";

interface SidebarSearchDialogProps {
  open: boolean;
  threads: readonly ThreadSummary[];
  draftThreadIds: ReadonlySet<string>;
  newThreadDrafts?: readonly SidebarSearchNewThreadDraft[];
  projects: readonly SidebarSearchProject[];
  scheduledMessages?: readonly ScheduleDefinition[];
  todos?: readonly ProjectTodo[];
  websites?: readonly WebChatItem[];
  sshBookmarks?: readonly SshBookmarkView[];
  browserPages?: readonly SidebarSearchBrowserPage[];
  schedulingError?: string;
  onClose: () => void;
  onSelectThread: (thread: ThreadSummary) => void;
  onSelectNewThreadDraft?: (projectPath: string) => void;
  onSelectProject: (path: string) => void;
  onSelectScheduledMessage?: (message: ScheduleDefinition, thread: ThreadSummary) => void;
  onSelectTodo?: (todo: ProjectTodo) => void;
  onSelectWebsite?: (item: WebChatItem) => void;
  onSelectSshBookmark?: (bookmark: SshBookmarkView) => void;
  onSelectBrowserPage?: (page: SidebarSearchBrowserPage) => void;
}

export type SearchGroupKey =
  | ThreadSearchStatus
  | "scheduled_message"
  | "thread"
  | "project"
  | "todo"
  | "web_chat"
  | "ssh_bookmark"
  | "browser_page";

/**
 * Per-group row budgets applied at render time, not in the result builder:
 * - "全部" keeps every group short so one screen can still show several kinds.
 * - A specific category tab lets bounded sources (projects, websites, SSH,
 *   pages) render fully so the list scrolls; unbounded ones (threads, todos)
 *   keep a generous cap with a truncation hint instead.
 */
export const ALL_VIEW_GROUP_LIMITS: Record<SearchGroupKey, number | null> = {
  running: null,
  queued: null,
  drafts: null,
  scheduled_message: 10,
  thread: 10,
  project: 8,
  todo: 10,
  web_chat: 8,
  ssh_bookmark: 8,
  browser_page: 8,
};
export const CATEGORY_VIEW_GROUP_LIMITS: Record<SearchGroupKey, number | null> = {
  running: null,
  queued: null,
  drafts: null,
  scheduled_message: 50,
  thread: 50,
  project: null,
  todo: 50,
  web_chat: null,
  ssh_bookmark: null,
  browser_page: null,
};
const GROUP_CATEGORY_BY_KEY: Record<SearchGroupKey, SidebarSearchCategory> = {
  running: "threads",
  queued: "threads",
  drafts: "threads",
  scheduled_message: "todos",
  thread: "threads",
  project: "projects",
  todo: "todos",
  web_chat: "websites",
  ssh_bookmark: "ssh",
  browser_page: "pages",
};

function resultGroupKey(result: SidebarSearchResult): SearchGroupKey {
  if (result.kind === "thread") return result.statuses[0] ?? "thread";
  if (result.kind === "new_thread_draft") return "drafts";
  return result.kind;
}

export function capResultsByGroup(
  results: readonly SidebarSearchResult[],
  limits: Record<SearchGroupKey, number | null>,
): SidebarSearchResult[] {
  const counts = new Map<SearchGroupKey, number>();
  const capped: SidebarSearchResult[] = [];
  for (const result of results) {
    const key = resultGroupKey(result);
    const limit = limits[key];
    if (limit == null) {
      capped.push(result);
      continue;
    }
    const seen = counts.get(key) ?? 0;
    if (seen >= limit) continue;
    counts.set(key, seen + 1);
    capped.push(result);
  }
  return capped;
}

const EMPTY_NEW_THREAD_DRAFTS: readonly SidebarSearchNewThreadDraft[] = [];
const EMPTY_MESSAGES: readonly ScheduleDefinition[] = [];
const EMPTY_TODOS: readonly ProjectTodo[] = [];
const EMPTY_WEBSITES: readonly WebChatItem[] = [];
const EMPTY_SSH: readonly SshBookmarkView[] = [];
const EMPTY_PAGES: readonly SidebarSearchBrowserPage[] = [];

function normalizeSearchText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function formatNewThreadDraftPreview(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim();
}

export function buildSidebarSearchResults(
  threads: readonly ThreadSummary[],
  projects: readonly SidebarSearchProject[],
  query: string,
  scheduledMessages: readonly ScheduleDefinition[] = EMPTY_MESSAGES,
  resources: {
    draftThreadIds?: ReadonlySet<string>;
    newThreadDrafts?: readonly SidebarSearchNewThreadDraft[];
    todos?: readonly ProjectTodo[];
    websites?: readonly WebChatItem[];
    sshBookmarks?: readonly SshBookmarkView[];
    browserPages?: readonly SidebarSearchBrowserPage[];
  } = {},
): SidebarSearchResult[] {
  const normalizedQuery = normalizeSearchText(query);
  const projectsByPath = new Map(projects.map((project) => [project.path, project]));
  const projectNames = new Map(projects.map((project) => [project.path, project.name]));
  const matchingThreads = [...threads]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .filter((thread) => !normalizedQuery || normalizeSearchText(thread.title).includes(normalizedQuery));
  const threadGroups: Record<ThreadSearchStatus | "thread", SidebarSearchResult[]> = {
    running: [],
    queued: [],
    drafts: [],
    thread: [],
  };
  for (const thread of matchingThreads) {
    // The first status determines the group. Show remaining statuses on the same row.
    const statuses: ThreadSearchStatus[] = [];
    if (thread.status === "running") statuses.push("running");
    if (thread.status === "queued" || thread.hasQueuedFollowUps) statuses.push("queued");
    if (resources.draftThreadIds?.has(thread.id)) statuses.push("drafts");
    threadGroups[statuses[0] ?? "thread"].push({
      kind: "thread",
      key: `thread:${thread.id}`,
      thread,
      statuses,
      projectName: projectNames.get(thread.workspacePath) ?? (pathToName(thread.workspacePath) || i18n.t("desktopGlobal.search.projectFallback")),
    });
  }
  const newThreadDraftResults: SidebarSearchResult[] = [];
  for (const draft of resources.newThreadDrafts ?? EMPTY_NEW_THREAD_DRAFTS) {
    if (!draft.prompt.trim() && !draft.hasAttachments) continue;
    const project = projectsByPath.get(draft.projectPath);
    if (!project) continue;
    if (
      normalizedQuery &&
      !normalizeSearchText(draft.prompt).includes(normalizedQuery) &&
      !normalizeSearchText(project.name).includes(normalizedQuery) &&
      !normalizeSearchText(project.path).includes(normalizedQuery) &&
      !matchesProjectSearchTerms(project.searchTerms, normalizedQuery)
    ) {
      continue;
    }
    newThreadDraftResults.push({
      kind: "new_thread_draft",
      key: `new_thread_draft:${draft.projectPath}`,
      projectPath: draft.projectPath,
      projectName: project.name,
      prompt: draft.prompt,
      hasAttachments: draft.hasAttachments,
      updatedAt: draft.updatedAt,
    });
  }
  const draftResults = [...threadGroups.drafts, ...newThreadDraftResults].sort((left, right) => {
    const leftUpdatedAt =
      left.kind === "new_thread_draft" ? left.updatedAt : left.kind === "thread" ? left.thread.updatedAt : "";
    const rightUpdatedAt =
      right.kind === "new_thread_draft" ? right.updatedAt : right.kind === "thread" ? right.thread.updatedAt : "";
    return rightUpdatedAt.localeCompare(leftUpdatedAt);
  });
  const projectResults = projects
    .filter(
      (project) =>
        !normalizedQuery ||
        normalizeSearchText(project.name).includes(normalizedQuery) ||
        normalizeSearchText(project.path).includes(normalizedQuery) ||
        matchesProjectSearchTerms(project.searchTerms, normalizedQuery),
    )
    .map(
      (project): SidebarSearchResult => ({
        kind: "project",
        key: `project:${project.path}`,
        project,
      }),
    );
  const threadsById = new Map(threads.map((thread) => [thread.id, thread]));
  const messageResults: SidebarSearchResult[] = [];
  for (const message of [...scheduledMessages].sort(
    (left, right) =>
      (left.nextRunAt ?? "9999").localeCompare(right.nextRunAt ?? "9999") ||
      right.createdAt.localeCompare(left.createdAt),
  )) {
    if (message.kind !== "session_message" || !message.threadId) continue;
    const thread = threadsById.get(message.threadId);
    if (!thread) continue;
    if (
      normalizedQuery &&
      ![message.name, message.prompt, thread.title].some((text) =>
        normalizeSearchText(text).includes(normalizedQuery),
      )
    )
      continue;
    messageResults.push({
      kind: "scheduled_message",
      key: `scheduled_message:${message.id}`,
      message,
      thread,
    });
  }
  const projectTodos = resources.todos ?? EMPTY_TODOS;
  const todoResults: SidebarSearchResult[] = projectTodos
    .filter(
      (todo) =>
        !normalizedQuery ||
        [todo.text, todo.projectPath].some((text) => normalizeSearchText(text).includes(normalizedQuery)),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((todo) => ({
      kind: "todo",
      key: `todo:${todo.id}`,
      todo,
      projectName: projectNames.get(todo.projectPath) ?? (pathToName(todo.projectPath) || i18n.t("desktopGlobal.search.projectFallback")),
    }));
  const websiteResults: SidebarSearchResult[] = (resources.websites ?? EMPTY_WEBSITES)
    .filter(
      (item) =>
        !normalizedQuery ||
        [item.title, item.url].some((text) => normalizeSearchText(text).includes(normalizedQuery)),
    )
    .map((item) => ({ kind: "web_chat", key: `web_chat:${item.id}`, item }));
  const sshResults: SidebarSearchResult[] = (resources.sshBookmarks ?? EMPTY_SSH)
    .filter(
      (bookmark) =>
        !normalizedQuery ||
        [bookmark.name, bookmark.host, bookmark.username, String(bookmark.port)].some((text) =>
          normalizeSearchText(text).includes(normalizedQuery),
        ),
    )
    .map((bookmark) => ({ kind: "ssh_bookmark", key: `ssh_bookmark:${bookmark.id}`, bookmark }));
  const pageResults: SidebarSearchResult[] = (resources.browserPages ?? EMPTY_PAGES)
    .filter(
      (page) =>
        !normalizedQuery ||
        [page.title, page.url].some((text) => normalizeSearchText(text).includes(normalizedQuery)),
    )
    .map((page) => ({ kind: "browser_page", key: `browser_page:${page.id}`, page }));
  return [
    ...threadGroups.running,
    ...threadGroups.queued,
    ...draftResults,
    ...messageResults,
    ...threadGroups.thread,
    ...projectResults,
    ...todoResults,
    ...websiteResults,
    ...sshResults,
    ...pageResults,
  ];
}

export function SidebarSearchDialog({
  open,
  threads,
  draftThreadIds,
  newThreadDrafts = EMPTY_NEW_THREAD_DRAFTS,
  projects,
  scheduledMessages = EMPTY_MESSAGES,
  todos = EMPTY_TODOS,
  websites = EMPTY_WEBSITES,
  sshBookmarks = EMPTY_SSH,
  browserPages = EMPTY_PAGES,
  schedulingError,
  onClose,
  onSelectThread,
  onSelectNewThreadDraft,
  onSelectProject,
  onSelectScheduledMessage,
  onSelectTodo,
  onSelectWebsite,
  onSelectSshBookmark,
  onSelectBrowserPage,
}: SidebarSearchDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [category, setCategory] = useState<SidebarSearchCategory>("all");
  const [loadedTodos, setLoadedTodos] = useState<readonly ProjectTodo[]>(EMPTY_TODOS);
  const deferredQuery = useDeferredValue(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsContainerRef = useRef<HTMLDivElement>(null);
  const activeResultRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const effectiveTodos = todos.length > 0 ? todos : loadedTodos;
  const results = useMemo(
    () =>
      buildSidebarSearchResults(threads, projects, deferredQuery, scheduledMessages, {
        draftThreadIds,
        newThreadDrafts,
        todos: effectiveTodos,
        websites,
        sshBookmarks,
        browserPages,
      }),
    [
      deferredQuery,
      draftThreadIds,
      newThreadDrafts,
      projects,
      threads,
      scheduledMessages,
      effectiveTodos,
      websites,
      sshBookmarks,
      browserPages,
    ],
  );
  const visibleResults = useMemo(
    () =>
      results.filter((result) => {
        if (category === "all") return true;
        if (category === "projects") return result.kind === "project";
        if (category === "threads") return result.kind === "thread" || result.kind === "new_thread_draft";
        if (category === "todos") return result.kind === "todo" || result.kind === "scheduled_message";
        if (category === "websites") return result.kind === "web_chat";
        if (category === "ssh") return result.kind === "ssh_bookmark";
        return result.kind === "browser_page";
      }),
    [category, results],
  );
  const groupTotals = useMemo(() => {
    const totals = new Map<SearchGroupKey, number>();
    for (const result of visibleResults) {
      const key = resultGroupKey(result);
      totals.set(key, (totals.get(key) ?? 0) + 1);
    }
    return totals;
  }, [visibleResults]);
  const displayedResults = useMemo(
    () =>
      capResultsByGroup(
        visibleResults,
        category === "all" ? ALL_VIEW_GROUP_LIMITS : CATEGORY_VIEW_GROUP_LIMITS,
      ),
    [category, visibleResults],
  );
  const { groupedResults, resultIndexByKey } = useMemo(() => {
    const grouped: Record<SearchGroupKey, SidebarSearchResult[]> = {
      running: [],
      queued: [],
      drafts: [],
      scheduled_message: [],
      thread: [],
      project: [],
      todo: [],
      web_chat: [],
      ssh_bookmark: [],
      browser_page: [],
    };
    const indexByKey = new Map<string, number>();
    displayedResults.forEach((result, index) => {
      grouped[resultGroupKey(result)].push(result);
      indexByKey.set(result.key, index);
    });
    return { groupedResults: grouped, resultIndexByKey: indexByKey };
  }, [displayedResults]);
  const activeResult = displayedResults[activeIndex];

  function switchCategory(nextCategory: SidebarSearchCategory) {
    setCategory(nextCategory);
    setActiveIndex(0);
    if (resultsContainerRef.current) resultsContainerRef.current.scrollTop = 0;
    inputRef.current?.focus();
  }

  function jumpToGroupCategory(groupKey: SearchGroupKey) {
    switchCategory(GROUP_CATEGORY_BY_KEY[groupKey]);
  }

  useEffect(() => {
    setActiveIndex((current) =>
      displayedResults.length === 0 ? 0 : Math.min(current, displayedResults.length - 1),
    );
  }, [displayedResults.length]);

  useEffect(() => {
    if (!open) return undefined;
    setQuery("");
    setActiveIndex(0);
    setCategory("all");
    if (!todos.length)
      void window.eco
        ?.listProjectTodos?.()
        .then(setLoadedTodos)
        .catch(() => setLoadedTodos(EMPTY_TODOS));
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, todos.length]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose, open]);

  useEffect(() => {
    if (activeIndex < 0) return;
    activeResultRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  function selectResult(result: SidebarSearchResult | undefined) {
    if (!result) return;
    if (result.kind === "thread") {
      onSelectThread(result.thread);
    } else if (result.kind === "new_thread_draft") {
      (onSelectNewThreadDraft ?? onSelectProject)(result.projectPath);
    } else if (result.kind === "scheduled_message") {
      onSelectScheduledMessage?.(result.message, result.thread);
    } else if (result.kind === "project") {
      onSelectProject(result.project.path);
    } else if (result.kind === "todo") {
      onSelectTodo?.(result.todo);
    } else if (result.kind === "web_chat") {
      onSelectWebsite?.(result.item);
    } else if (result.kind === "ssh_bookmark") {
      onSelectSshBookmark?.(result.bookmark);
    } else if (result.kind === "browser_page") {
      onSelectBrowserPage?.(result.page);
    }
    onClose();
  }

  return createPortal(
    <div className="sidebar-search-backdrop">
      <button
        type="button"
        className="sidebar-search-backdrop-close"
        aria-label={t("dialog.search.closeAria")}
        tabIndex={-1}
        onClick={onClose}
      />
      <section className="sidebar-search-dialog" role="dialog" aria-modal="true" aria-label={t("nav.search")}>
        <div className="sidebar-search-input-wrap">
          <Search size={19} aria-hidden />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder={t("nav.searchPlaceholder")}
            aria-label={t("nav.searchPlaceholder")}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={activeResult ? `${listboxId}-${activeIndex}` : undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              // IME composition (e.g. Chinese candidate confirm): do not hijack Enter/arrows.
              if (event.nativeEvent.isComposing || event.key === "Process" || event.keyCode === 229) {
                return;
              }
              if (event.key === "ArrowDown" && displayedResults.length > 0) {
                event.preventDefault();
                setActiveIndex((current) => (current + 1) % displayedResults.length);
                return;
              }
              if (event.key === "ArrowUp" && displayedResults.length > 0) {
                event.preventDefault();
                setActiveIndex(
                  (current) => (current - 1 + displayedResults.length) % displayedResults.length,
                );
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                selectResult(activeResult);
              }
            }}
          />
          <kbd>esc</kbd>
        </div>

        <div
          ref={resultsContainerRef}
          id={listboxId}
          className="sidebar-search-results"
          role="listbox"
          aria-label={t("nav.searchResults")}
        >
          {schedulingError && (
            <div className="sidebar-search-empty" role="alert">
              <UserFacingErrorText error={schedulingError} />
            </div>
          )}
          {visibleResults.length === 0 ? (
            <div className="sidebar-search-empty">{t("nav.noSearchResults")}</div>
          ) : (
            <>
              {(
                [
                  ["running", t("nav.running")],
                  ["queued", t("nav.searchQueued")],
                  ["drafts", t("nav.searchDrafts", "草稿")],
                  ["scheduled_message", t("scheduling.session_message")],
                  ["thread", t("nav.threads")],
                  ["project", t("nav.projects")],
                  ["todo", t("nav.todos", i18n.t("desktopGlobal.search.todoFallback"))],
                  ["web_chat", t("nav.websites", "网站")],
                  ["ssh_bookmark", t("nav.sshBookmarks", "SSH 书签")],
                  ["browser_page", t("nav.pages", "网页")],
                ] as const
              ).map(([groupKey, label]) => {
                const groupResults = groupedResults[groupKey];
                if (groupResults.length === 0) return null;
                return (
                  <SearchResultGroup
                    key={groupKey}
                    label={label}
                    results={groupResults}
                    total={groupTotals.get(groupKey) ?? groupResults.length}
                    resultIndexByKey={resultIndexByKey}
                    activeIndex={activeIndex}
                    listboxId={listboxId}
                    activeResultRef={activeResultRef}
                    onActivate={setActiveIndex}
                    onSelect={selectResult}
                    onSeeAll={category === "all" ? () => jumpToGroupCategory(groupKey) : undefined}
                  />
                );
              })}
            </>
          )}
        </div>
        <nav className="sidebar-search-categories" aria-label={t("nav.searchCategories", "搜索分类")}>
          {(
            [
              ["all", t("nav.all", "全部")],
              ["projects", t("nav.projects")],
              ["threads", t("nav.searchSessions", "会话")],
              ["todos", t("nav.todos", i18n.t("desktopGlobal.search.todoFallback"))],
              ["websites", t("nav.websites", "网站")],
              ["ssh", t("nav.sshBookmarks", "SSH 书签")],
              ["pages", t("nav.pages", "网页")],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={category === value ? "is-active" : ""}
              aria-pressed={category === value}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => switchCategory(value)}
            >
              {label}
            </button>
          ))}
        </nav>
      </section>
    </div>,
    document.body,
  );
}

interface SearchResultGroupProps {
  label: string;
  results: readonly SidebarSearchResult[];
  /** Total matches in this group before the current view budget cut them. */
  total: number;
  resultIndexByKey: ReadonlyMap<string, number>;
  activeIndex: number;
  listboxId: string;
  activeResultRef: RefObject<HTMLButtonElement | null>;
  onActivate: (index: number) => void;
  onSelect: (result: SidebarSearchResult) => void;
  /** In the "全部" view, jump to the dedicated category tab for this group. */
  onSeeAll?: (() => void) | undefined;
}

function SearchResultGroup({
  label,
  results,
  total,
  resultIndexByKey,
  activeIndex,
  listboxId,
  activeResultRef,
  onActivate,
  onSelect,
  onSeeAll,
}: SearchResultGroupProps) {
  const { t, i18n } = useTranslation();
  return (
    <section className="sidebar-search-group" role="group" aria-label={label}>
      <h2>{label}</h2>
      <div className="sidebar-search-group-list">
        {results.map((result) => {
          const index = resultIndexByKey.get(result.key) ?? -1;
          const active = index === activeIndex;
          return (
            <button
              key={result.key}
              id={`${listboxId}-${index}`}
              ref={active ? activeResultRef : undefined}
              type="button"
              role="option"
              aria-selected={active}
              className={active ? "sidebar-search-result is-active" : "sidebar-search-result"}
              onMouseEnter={() => onActivate(index)}
              onClick={() => onSelect(result)}
            >
              <span className="sidebar-search-result-icon" aria-hidden>
                {result.kind === "project" ? (
                  <Folder size={17} />
                ) : result.kind === "new_thread_draft" ? (
                  <MessageCirclePlus size={17} />
                ) : result.kind === "scheduled_message" ? (
                  <Clock3 size={17} />
                ) : result.kind === "todo" ? (
                  <ListTodo size={17} />
                ) : result.kind === "web_chat" ? (
                  <Globe size={17} />
                ) : result.kind === "ssh_bookmark" ? (
                  <Server size={17} />
                ) : result.kind === "browser_page" ? (
                  <Monitor size={17} />
                ) : result.thread.status === "running" ? (
                  <Activity size={17} />
                ) : (
                  <MessageSquare size={17} />
                )}
              </span>
              <span className="sidebar-search-result-title">
                {result.kind === "thread" && result.statuses.slice(1).map((status) => (
                  <span key={status} className="sidebar-search-extra-status">
                    {status === "queued" ? t("nav.searchQueued") : t("nav.searchDrafts", "草稿")}
                  </span>
                ))}
                {result.kind === "new_thread_draft" ? (
                  <>
                    <span className="sidebar-search-extra-status">{t("nav.newThread")}</span>
                    {formatNewThreadDraftPreview(result.prompt) || t("nav.searchImageDraft", "图片草稿")}
                  </>
                ) : result.kind === "project"
                  ? result.project.name
                  : result.kind === "scheduled_message"
                    ? result.message.name
                    : result.kind === "todo"
                      ? result.todo.text || i18n.t("desktopGlobal.search.todoFallback")
                      : result.kind === "web_chat"
                        ? result.item.title
                        : result.kind === "ssh_bookmark"
                          ? result.bookmark.name
                          : result.kind === "browser_page"
                            ? result.page.title
                            : result.thread.title}
              </span>
              <span className="sidebar-search-result-meta">
                {result.kind === "project"
                  ? result.project.path
                  : result.kind === "new_thread_draft"
                    ? result.projectName
                    : result.kind === "thread"
                      ? result.projectName
                      : result.kind === "todo"
                        ? result.projectName
                        : result.kind === "web_chat"
                          ? result.item.url
                          : result.kind === "ssh_bookmark"
                            ? `${result.bookmark.username}@${result.bookmark.host}:${result.bookmark.port}`
                            : result.kind === "browser_page"
                              ? result.page.url
                              : `${result.thread.title} · ${result.message.error ? t("scheduling.needsAttention") : result.message.enabled && result.message.nextRunAt ? new Date(result.message.nextRunAt).toLocaleString(i18n.language) : t("scheduling.paused")}`}
              </span>
            </button>
          );
        })}
      </div>
      {results.length < total ? (
        onSeeAll ? (
          <button
            type="button"
            className="sidebar-search-group-more"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onSeeAll}
          >
            {t("nav.searchSeeAll", "查看全部 {{total}} 个 →", { total })}
          </button>
        ) : (
          <div className="sidebar-search-group-more">
            {t("nav.searchTruncated", "共 {{total}} 个，仅显示前 {{shown}} 个，继续输入缩小范围", {
              total,
              shown: results.length,
            })}
          </div>
        )
      ) : null}
    </section>
  );
}
