import { formatUserFacingError } from "./user-facing-error";
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Folder,
  FolderOpen,
  Home,
  LoaderCircle,
  MessageCirclePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Share2,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  type DragEvent,
  type CSSProperties,
  type FocusEvent,
  type MouseEvent as ReactMouseEvent,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { ThreadSummary } from "../shared/ipc";
import type { MultiAgentsSnapshot } from "../shared/multi-agents";
import { resolveMultiAgentsTaskDisplayStatus, summarizeMultiAgentsTasks } from "../shared/multi-agents";
import { groupSidebarThreads } from "./multi-agents-sidebar";
import type { AppLocale } from "../shared/locale";
import type { PlanExecutionStatus } from "../shared/plan-execution";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { coreDisplayName, coreIconSrc } from "./SidebarCoreSelector";
import { PROJECT_DRAG_MIME, type ProjectReorderPosition } from "./project-sidebar-order";
import { formatRelativeTime } from "./relative-time";
import { OverflowFadeText } from "./OverflowFadeText";
import { useSidebarPlanExecutions } from "./sidebar-plan-executions";
import { startConversationReferenceDrag } from "./conversation-reference-drag";
import { type ContextMenuBox, contextMenuBoxForPoint } from "./context-menu-layout";

export interface ProjectTreeItem {
  project: { path: string; name: string; pinned?: boolean; isHome?: boolean };
  projectThreads: ThreadSummary[];
  collapsed: boolean;
  visibleThreads: ThreadSummary[];
  hasMore: boolean;
}

interface ProjectSidebarTreeProps {
  multiAgentsSnapshot?: MultiAgentsSnapshot;
  projectTree: ProjectTreeItem[];
  currentProjectPath: string | undefined;
  activeThreadId: string | undefined;
  revealTarget?: { kind: "project" | "thread"; id: string; requestId: number } | undefined;
  unreadThreadIds: ReadonlySet<string>;
  pinnedThreadIds: ReadonlySet<string>;
  draftThreadIds?: ReadonlySet<string>;
  onSwitchProject: (path: string) => void;
  onSelectThread: (thread: ThreadSummary) => void;
  onShareThread?: (thread: ThreadSummary) => void;
  onToggleProjectCollapsed: (path: string) => void;
  onExpandProjectThreads: (path: string) => void;
  onReorderProjects: (draggedPath: string, targetPath: string, position: ProjectReorderPosition) => void;
  onOpenProjectPath: (path: string) => Promise<void>;
  onOpenProjectFolder?: ((path: string) => void) | undefined;
  onPinProject: (path: string) => void;
  onUnpinProject: (path: string) => void;
  onRemoveProject: (path: string) => void;
  onRenameProject: (path: string, name: string) => void;
  onResetProjectName: (path: string) => void;
  onOpenTerminalSettings?: ((path: string, name: string) => void) | undefined;
  customProjectNames?: Readonly<Record<string, string>> | undefined;
  onPinThread: (threadId: string) => void;
  onUnpinThread: (threadId: string) => void;
  deletingThreadId?: string | undefined;
  archivedThreads?: ThreadSummary[];
  onArchiveThread?: (thread: ThreadSummary, archived: boolean) => void;
  onDeleteThread: (thread: ThreadSummary) => void;
  pendingBashApprovalThreadIds?: ReadonlySet<string>;
  pendingPlanThreadIds?: ReadonlySet<string>;
}

function isExternalFileDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

function isInternalProjectDrag(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(PROJECT_DRAG_MIME);
}

function resolveDropPosition(event: DragEvent, element: HTMLElement): ProjectReorderPosition {
  const rect = element.getBoundingClientRect();
  const offsetY = event.clientY - rect.top;
  return offsetY < rect.height / 2 ? "before" : "after";
}

// App also renders streamed conversation content. Keep its changing callback
// identities outside the memoized tree, while dispatching to the latest committed
// handlers so project/thread actions never capture stale application state.
export function ProjectSidebarTree(props: ProjectSidebarTreeProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const actions = useMemo(() => ({
    onSwitchProject: (path: string) => latest.current.onSwitchProject(path),
    onSelectThread: (thread: ThreadSummary) => latest.current.onSelectThread(thread),
    onShareThread: (thread: ThreadSummary) => latest.current.onShareThread?.(thread),
    onToggleProjectCollapsed: (path: string) => latest.current.onToggleProjectCollapsed(path),
    onExpandProjectThreads: (path: string) => latest.current.onExpandProjectThreads(path),
    onReorderProjects: (from: string, to: string, position: ProjectReorderPosition) =>
      latest.current.onReorderProjects(from, to, position),
    onOpenProjectPath: (path: string) => latest.current.onOpenProjectPath(path),
    onOpenProjectFolder: (path: string) => {
      latest.current.onOpenProjectFolder?.(path);
    },
    onPinProject: (path: string) => latest.current.onPinProject(path),
    onUnpinProject: (path: string) => latest.current.onUnpinProject(path),
    onRemoveProject: (path: string) => latest.current.onRemoveProject(path),
    onRenameProject: (path: string, name: string) => latest.current.onRenameProject(path, name),
    onResetProjectName: (path: string) => latest.current.onResetProjectName(path),
    onOpenTerminalSettings: (path: string, name: string) =>
      latest.current.onOpenTerminalSettings?.(path, name),
    onPinThread: (id: string) => latest.current.onPinThread(id),
    onUnpinThread: (id: string) => latest.current.onUnpinThread(id),
    onArchiveThread: (thread: ThreadSummary, archived: boolean) => latest.current.onArchiveThread?.(thread, archived),
    onDeleteThread: (thread: ThreadSummary) => latest.current.onDeleteThread(thread),
  }), []);
  return (
    <MemoizedProjectSidebarTree
      {...props}
      {...actions}
      onOpenTerminalSettings={props.onOpenTerminalSettings ? actions.onOpenTerminalSettings : undefined}
      onOpenProjectFolder={props.onOpenProjectFolder ? actions.onOpenProjectFolder : undefined}
    />
  );
}

const MemoizedProjectSidebarTree = memo(ProjectSidebarTreeView);

function ProjectSidebarTreeView({
  multiAgentsSnapshot,
  projectTree,
  currentProjectPath,
  activeThreadId,
  revealTarget,
  unreadThreadIds,
  pinnedThreadIds,
  draftThreadIds,
  onSwitchProject,
  onSelectThread,
  onShareThread,
  onToggleProjectCollapsed,
  onExpandProjectThreads,
  onReorderProjects,
  onOpenProjectPath,
  onOpenProjectFolder,
  onPinProject,
  onUnpinProject,
  onRemoveProject,
  onRenameProject,
  onResetProjectName,
  onOpenTerminalSettings,
  customProjectNames,
  onPinThread,
  onUnpinThread,
  deletingThreadId,
  archivedThreads,
  onArchiveThread,
  onDeleteThread,
  pendingBashApprovalThreadIds,
  pendingPlanThreadIds,
}: ProjectSidebarTreeProps) {
  const { t, i18n } = useTranslation();
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const expandedForSelection = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!activeThreadId) return;
    const group = multiAgentsSnapshot?.groups?.find(group => group.children.some(child => child.id === activeThreadId));
    if (group && expandedForSelection.current !== activeThreadId) {
      expandedForSelection.current = activeThreadId;
      setExpandedGroups(current => current.has(group.source.id) ? current : new Set([...current, group.source.id]));
    }
  }, [activeThreadId, multiAgentsSnapshot?.groups]);
  const planSourceIdsKey = JSON.stringify(
    projectTree.flatMap((project) => project.collapsed ? [] : project.visibleThreads
      .filter((thread) => thread.status === "awaiting_plan" || pendingPlanThreadIds?.has(thread.id))
      .map((thread) => thread.id),
    ).sort(),
  );
  const planExecutions = useSidebarPlanExecutions(planSourceIdsKey);
  const locale = (i18n.resolvedLanguage ?? i18n.language) as AppLocale;
  const [fileDropActive, setFileDropActive] = useState(false);
  const [draggingPath, setDraggingPath] = useState<string>();
  const [dropTarget, setDropTarget] = useState<{ path: string; position: ProjectReorderPosition }>();
  const [openMenuPath, setOpenMenuPath] = useState<string>();
  const [threadContextMenu, setThreadContextMenu] = useState<{
    thread: ThreadSummary;
    x: number;
    y: number;
  }>();
  const [renamingPath, setRenamingPath] = useState<string>();
  const [renameDraft, setRenameDraft] = useState("");
  const [threadTooltip, setThreadTooltip] = useState<{ thread: ThreadSummary; projectName: string; top: number; left: number }>();
  const tooltipTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const renameDraftRef = useRef("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const treeRef = useRef<HTMLDivElement>(null);
  const revealThreadVisible =
    revealTarget?.kind === "thread" &&
    projectTree.some(
      (item) => !item.collapsed && item.visibleThreads.some((thread) => thread.id === revealTarget.id),
    );

  useEffect(() => {
    if (renamingPath) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingPath]);

  function hideThreadTooltip() {
    clearTimeout(tooltipTimerRef.current);
    setThreadTooltip(undefined);
  }

  function showThreadTooltip(
    event: ReactMouseEvent<HTMLButtonElement> | FocusEvent<HTMLButtonElement>,
    thread: ThreadSummary,
    projectName: string,
    delay: number,
  ) {
    clearTimeout(tooltipTimerRef.current);
    const rect = event.currentTarget.getBoundingClientRect();
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 88));
    const left = Math.max(8, Math.min(rect.right + 12, window.innerWidth - 328));
    tooltipTimerRef.current = setTimeout(() => setThreadTooltip({ thread, projectName, top, left }), delay);
  }

  useEffect(() => {
    const hide = () => hideThreadTooltip();
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      clearTimeout(tooltipTimerRef.current);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  function startRenameProject(projectPath: string, currentName: string) {
    renameDraftRef.current = currentName;
    setRenameDraft(currentName);
    setRenamingPath(projectPath);
    setOpenMenuPath(undefined);
  }

  function handleThreadContextMenu(event: ReactMouseEvent<HTMLElement>, thread: ThreadSummary) {
    event.preventDefault();
    event.stopPropagation();
    hideThreadTooltip();
    setOpenMenuPath(undefined);
    setThreadContextMenu({ thread, x: event.clientX, y: event.clientY });
  }

  function commitRenameProject() {
    const projectPath = renamingPath;
    if (!projectPath) {
      setRenamingPath(undefined);
      return;
    }
    setRenamingPath(undefined);
    onRenameProject(projectPath, renameDraftRef.current);
  }

  useLayoutEffect(() => {
    if (!revealTarget || (revealTarget.kind === "thread" && !revealThreadVisible)) {
      return;
    }
    const attribute = revealTarget.kind === "thread" ? "data-thread-id" : "data-project-path";
    const target = Array.from(treeRef.current?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? []).find(
      (element) => element.getAttribute(attribute) === revealTarget.id,
    );
    if (!target) {
      return;
    }
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
    target.classList.remove("sidebar-reveal-highlight");
    void target.offsetWidth;
    target.classList.add("sidebar-reveal-highlight");
    return () => target.classList.remove("sidebar-reveal-highlight");
  }, [revealTarget, revealThreadVisible]);

  useEffect(() => {
    if (!openMenuPath && !threadContextMenu) {
      return;
    }
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".sidebar-menu-wrap, .thread-context-menu")) {
        return;
      }
      setOpenMenuPath(undefined);
      setThreadContextMenu(undefined);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenuPath(undefined);
        setThreadContextMenu(undefined);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openMenuPath, threadContextMenu]);

  useEffect(() => {
    if (!threadContextMenu) return;
    const close = () => setThreadContextMenu(undefined);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [threadContextMenu]);

  function clearFileDropState() {
    dragCounterRef.current = 0;
    setFileDropActive(false);
  }

  function handleTreeDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!isExternalFileDrag(event)) {
      return;
    }
    event.preventDefault();
    dragCounterRef.current += 1;
    setFileDropActive(true);
  }

  function handleTreeDragOver(event: DragEvent<HTMLDivElement>) {
    if (isInternalProjectDrag(event)) {
      return;
    }
    if (!isExternalFileDrag(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setFileDropActive(true);
  }

  function handleTreeDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!isExternalFileDrag(event)) {
      return;
    }
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setFileDropActive(false);
    }
  }

  async function handleTreeDrop(event: DragEvent<HTMLDivElement>) {
    if (isInternalProjectDrag(event)) {
      return;
    }
    if (!isExternalFileDrag(event)) {
      return;
    }
    event.preventDefault();
    clearFileDropState();

    if (!window.eco) {
      return;
    }

    for (const file of event.dataTransfer.files) {
      const path = window.eco.getPathForFile(file);
      if (!path) {
        continue;
      }
      try {
        await onOpenProjectPath(path);
        return;
      } catch {
        // try next dropped item
      }
    }
  }

  function handleProjectDragStart(event: DragEvent<HTMLElement>, projectPath: string, isHome?: boolean) {
    event.dataTransfer.setData(PROJECT_DRAG_MIME, projectPath);
    // The Home project stays fixed in the sidebar but can still be referenced.
    event.dataTransfer.effectAllowed = isHome ? "copy" : "copyMove";
    setDraggingPath(projectPath);
  }

  function handleProjectDragEnd() {
    setDraggingPath(undefined);
    setDropTarget(undefined);
  }

  function handleProjectRowDragOver(event: DragEvent<HTMLElement>, projectPath: string, isHome?: boolean) {
    if (!isInternalProjectDrag(event) || isHome || event.dataTransfer.effectAllowed === "copy") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const position = resolveDropPosition(event, event.currentTarget);
    setDropTarget((current) => current?.path === projectPath && current.position === position
      ? current : { path: projectPath, position });
  }

  function handleProjectRowDrop(event: DragEvent<HTMLElement>, projectPath: string, isHome?: boolean) {
    if (!isInternalProjectDrag(event) || isHome) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const draggedPath = event.dataTransfer.getData(PROJECT_DRAG_MIME);
    if (!draggedPath || draggedPath === projectPath) {
      setDropTarget(undefined);
      setDraggingPath(undefined);
      return;
    }
    if (projectTree.some(({ project }) => project.isHome && project.path === draggedPath)) {
      setDropTarget(undefined);
      setDraggingPath(undefined);
      return;
    }
    const position = resolveDropPosition(event, event.currentTarget);
    onReorderProjects(draggedPath, projectPath, position);
    setDropTarget(undefined);
    setDraggingPath(undefined);
  }

  const treeClassNames = ["project-tree"];
  if (fileDropActive) {
    treeClassNames.push("project-tree-drop-target");
  }
  if (openMenuPath || threadContextMenu) {
    treeClassNames.push("project-tree-menu-open");
  }

  const displayProjectTree = [
    ...projectTree.filter(({ project }) => project.isHome),
    ...projectTree.filter(({ project }) => project.pinned && !project.isHome),
    ...projectTree.filter(({ project }) => !project.pinned && !project.isHome),
  ];

  function renderProjectItem({
    project,
    projectThreads,
    collapsed,
    visibleThreads,
    hasMore,
  }: ProjectTreeItem) {
    const rowClassNames = ["project-group-row"];
    if (draggingPath === project.path) {
      rowClassNames.push("dragging");
    }
    if (dropTarget?.path === project.path && dropTarget.position === "before") {
      rowClassNames.push("drop-before");
    }
    if (dropTarget?.path === project.path && dropTarget.position === "after") {
      rowClassNames.push("drop-after");
    }
    const isProjectActive = currentProjectPath === project.path && !activeThreadId;
    const projectMainClassNames = ["project-group-main"];
    if (isProjectActive) {
      projectMainClassNames.push("active");
    }
    if (openMenuPath === project.path) {
      projectMainClassNames.push("menu-open");
    }

    return (
      <li key={project.path} className="project-group">
        <div className={rowClassNames.join(" ")}>
          <fieldset
            aria-label={t("projectTree.dragArea", { name: project.name })}
            className={projectMainClassNames.join(" ")}
            data-project-path={project.path}
            draggable={renamingPath !== project.path}
            onDragStart={(event) => handleProjectDragStart(event, project.path, project.isHome)}
            onDragEnd={handleProjectDragEnd}
            onDragOver={(event) => handleProjectRowDragOver(event, project.path, project.isHome)}
            onDragLeave={(event) => {
              if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
              setDropTarget((current) => current?.path === project.path ? undefined : current);
            }}
            onDrop={(event) => handleProjectRowDrop(event, project.path, project.isHome)}
          >
            {renamingPath === project.path ? (
              <div className="project-group-rename">
                <input
                  ref={renameInputRef}
                  type="text"
                  className="project-rename-input"
                  value={renameDraft}
                  placeholder={t("projectTree.renamePlaceholder", { name: project.name })}
                  aria-label={t("projectTree.renameProject", { name: project.name })}
                  onChange={(event) => {
                    renameDraftRef.current = event.target.value;
                    setRenameDraft(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitRenameProject();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setRenamingPath(undefined);
                    }
                  }}
                  onBlur={commitRenameProject}
                />
              </div>
            ) : (
              <button
                type="button"
                className="project-group-toggle"
                aria-expanded={!collapsed}
                aria-label={
                  collapsed
                    ? t("projectTree.expandProject", { name: project.name })
                    : t("projectTree.collapseProject", { name: project.name })
                }
                onClick={() => onToggleProjectCollapsed(project.path)}
              >
                <span className="project-group-icon" aria-hidden>
                  {project.isHome ? (
                    <Home size={ICON_SIZE.md} strokeWidth={ICON_STROKE} />
                  ) : (
                    <Folder size={ICON_SIZE.md} strokeWidth={ICON_STROKE} />
                  )}
                  <ChevronRight size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} className="project-group-disclosure" />
                </span>
                <OverflowFadeText className="project-group-title">{project.name}</OverflowFadeText>
                {project.pinned && !project.isHome ? (
                  <span className="project-pin-indicator" title={t("projectTree.pinned")} aria-hidden>
                    <Pin size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
                  </span>
                ) : null}
              </button>
            )}
            <span
              className={
                openMenuPath === project.path ? "project-row-actions menu-open" : "project-row-actions"
              }
            >
              {!project.isHome ? (
                <span className="project-menu-wrap sidebar-menu-wrap">
                  <button
                    type="button"
                    className="project-menu-trigger"
                    title={t("projectTree.actions", { name: project.name })}
                    aria-label={t("projectTree.actions", { name: project.name })}
                    aria-haspopup="menu"
                    aria-expanded={openMenuPath === project.path}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenMenuPath((current) => (current === project.path ? undefined : project.path));
                    }}
                  >
                    <MoreHorizontal size={ICON_SIZE.md} strokeWidth={ICON_STROKE} />
                  </button>
                  {openMenuPath === project.path ? (
                    <div className="project-menu" role="menu">
                      <ProjectActionMenu
                        pinned={Boolean(project.pinned)}
                        hasCustomName={Boolean(customProjectNames?.[project.path])}
                        {...(onOpenTerminalSettings
                          ? {
                              onOpenTerminalSettings: () => {
                                setOpenMenuPath(undefined);
                                onOpenTerminalSettings(project.path, project.name);
                              },
                            }
                          : {})}
                        onTogglePin={() => {
                          if (project.pinned) {
                            onUnpinProject(project.path);
                          } else {
                            onPinProject(project.path);
                          }
                          setOpenMenuPath(undefined);
                        }}
                        onStartRename={() => {
                          startRenameProject(project.path, project.name);
                        }}
                        onResetName={() => {
                          onResetProjectName(project.path);
                          setOpenMenuPath(undefined);
                        }}
                        {...(onOpenProjectFolder
                          ? {
                              onOpenProjectFolder: () => {
                                setOpenMenuPath(undefined);
                                onOpenProjectFolder(project.path);
                              },
                            }
                          : {})}
                        onRemove={() => {
                          onRemoveProject(project.path);
                          setOpenMenuPath(undefined);
                        }}
                      />
                    </div>
                  ) : null}
                </span>
              ) : null}
              <button
                type="button"
                className="project-new-chat"
                title={t("projectTree.newThread", { name: project.name })}
                aria-label={t("projectTree.newThread", { name: project.name })}
                onClick={(event) => {
                  event.stopPropagation();
                  onSwitchProject(project.path);
                }}
              >
                <MessageCirclePlus size={ICON_SIZE.md} strokeWidth={ICON_STROKE} />
              </button>
            </span>
          </fieldset>
        </div>
        {!collapsed ? (
          projectThreads.length > 0 ? (
            <>
              {groupSidebarThreads(visibleThreads, projectThreads, multiAgentsSnapshot?.groups ?? [], expandedGroups).map(({ thread, depth, childCount }) => {
                const multiRun = multiAgentsSnapshot?.runs.find(run => run.sourceThreadId === thread.id);
                const memberEntry = multiAgentsSnapshot?.runs
                  .flatMap(run => run.tasks.map(task => ({ run, task })))
                  .find(({ run, task }) => task.threadId === thread.id && run.sourceThreadId !== thread.id);
                const memberTaskStatus = memberEntry
                  ? resolveMultiAgentsTaskDisplayStatus(memberEntry.run.status, memberEntry.task.status)
                  : undefined;
                const execution = planExecutions[thread.id];
                const displayStatus = sidebarThreadStatus(thread, execution?.status);
                const isThreadBusy = displayStatus === "running" || displayStatus === "queued";
                const isThreadAwaitingApproval = isThreadWaitingForApproval(thread, {
                  hasPendingBashApproval: pendingBashApprovalThreadIds?.has(thread.id) === true,
                  hasPendingPlan: pendingPlanThreadIds?.has(thread.id) === true,
                  ...(execution?.status ? { planExecutionStatus: execution.status } : {}),
                });
                const executionError = execution?.error
                  ? t("planExecution.loadFailed", { detail: formatUserFacingError(execution.error, { translate: t }) }) : undefined;
                const isThreadUnread = !memberEntry && unreadThreadIds.has(thread.id);
                const hasThreadStatusIndicator =
                  isThreadAwaitingApproval ||
                  isThreadBusy ||
                  executionError ||
                  displayStatus === "failed" ||
                  displayStatus === "blocked" ||
                  isThreadUnread;
                const isThreadPinned = pinnedThreadIds.has(thread.id);
                const rowClassName = [
                  "chat-item-row",
                  depth ? "is-multi-agents-child" : "",
                  activeThreadId === thread.id ? "active" : "",
                  isThreadPinned ? "is-thread-pinned" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div
                    key={thread.id}
                    className={rowClassName}
                    data-thread-id={thread.id}
                    onContextMenu={(event) => handleThreadContextMenu(event, thread)}
                  >
                    {childCount > 0 ? <button type="button" className="multi-agents-group-toggle" aria-label={t(expandedGroups.has(thread.id) ? "desktopGlobal.project.collapseRuns" : "desktopGlobal.project.expandRuns")} aria-expanded={expandedGroups.has(thread.id)} onClick={() => setExpandedGroups(current => { const next = new Set(current); if (next.has(thread.id)) next.delete(thread.id); else next.add(thread.id); return next; })}><ChevronRight size={13} style={{ transform: expandedGroups.has(thread.id) ? "rotate(90deg)" : undefined }} /></button> : null}
                    <button
                      type="button"
                      className="chat-item nested"
                      draggable
                      onDragStart={(event) => {
                        hideThreadTooltip();
                        startConversationReferenceDrag(event.dataTransfer, thread);
                      }}
                      aria-describedby={threadTooltip?.thread.id === thread.id ? "sidebar-thread-tooltip" : undefined}
                      onMouseEnter={(event) => showThreadTooltip(event, thread, project.name, 500)}
                      onMouseLeave={hideThreadTooltip}
                      onFocus={(event) => showThreadTooltip(event, thread, project.name, 0)}
                      onBlur={hideThreadTooltip}
                      onClick={() => { hideThreadTooltip(); onSelectThread(thread); }}
                    >
                      <span className="chat-item-title-row">
                        <OverflowFadeText className="chat-item-title">{thread.title}</OverflowFadeText>
                        {childCount > 0 ? (() => {
                          const multiSummary = multiRun ? summarizeMultiAgentsTasks(multiRun) : undefined;
                          return (
                            <span
                              className="multi-agents-group-progress"
                              title={multiRun ? t(`multiAgents.status.${multiRun.status}`) : t("desktopGlobal.project.relatedRuns")}
                            >
                              {multiRun && multiSummary
                                ? `${multiSummary.completed}/${multiSummary.total} · ${t(`multiAgents.status.${multiRun.status}`)}${multiSummary.needsAttention ? " · " + t("desktopGlobal.project.needsAttention") : ""}`
                                : t("desktopGlobal.project.executionCount",{count:childCount})}
                            </span>
                          );
                        })() : memberTaskStatus ? <span className="multi-agents-group-progress">{t(`multiAgents.status.${memberTaskStatus}`)}</span> : null}
                        {draftThreadIds?.has(thread.id) ? (
                          <span className="chat-item-draft" title={t("projectTree.draftHint")}>
                            {t("projectTree.draft")}
                          </span>
                        ) : null}
                      </span>
                      {hasThreadStatusIndicator ? (
                        <span className="chat-item-meta">
                          {executionError && !pendingBashApprovalThreadIds?.has(thread.id) ? (
                            <span className="status-dot failed" title={executionError ? formatUserFacingError(executionError) : undefined} role="img" aria-label={executionError ? formatUserFacingError(executionError) : undefined} />
                          ) : isThreadAwaitingApproval ? (
                            <span
                              className="chat-item-approval"
                              title={thread.message || t("projectTree.awaitingApproval")}
                            >
                              {t("projectTree.awaitingApproval")}
                            </span>
                          ) : isThreadBusy ? (
                            <span
                              className="chat-item-loading spinning"
                              title={thread.cancelling ? t("activity.stopping") : t("task.status.running")}
                              role="img"
                              aria-label={thread.cancelling ? t("activity.stopping") : t("task.status.running")}
                            >
                              <LoaderCircle
                                size={ICON_SIZE.sm}
                                strokeWidth={ICON_STROKE}
                                aria-hidden
                              />
                            </span>
                          ) : isThreadUnread ? (
                            <span
                              className="chat-item-unread-dot"
                              title={t("projectTree.completedUnread")}
                              role="status"
                              aria-label={t("projectTree.completedUnread")}
                            />
                          ) : (
                            <span className={`status-dot ${displayStatus}`} title={displayStatus} />
                          )}
                        </span>
                      ) : null}
                    </button>
                    <span
                      className={
                        hasThreadStatusIndicator
                          ? "chat-item-trailing chat-item-trailing-actions-only"
                          : "chat-item-trailing"
                      }
                    >
                      {!hasThreadStatusIndicator && isThreadPinned ? (
                        <span className="chat-item-trailing-label">
                          <span className="chat-item-pin-indicator" aria-hidden>
                            <Pin size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                          </span>
                        </span>
                      ) : null}
                      <span className="chat-item-trailing-actions">
                        {!hasThreadStatusIndicator ? (
                          <button
                            type="button"
                            className="chat-item-row-action"
                            title={isThreadPinned ? t("projectTree.unpin") : t("projectTree.pin")}
                            aria-label={
                              isThreadPinned
                                ? t("projectTree.unpinNamed", { name: thread.title })
                                : t("projectTree.pinNamed", { name: thread.title })
                            }
                            onClick={(event) => {
                              event.stopPropagation();
                              if (isThreadPinned) {
                                onUnpinThread(thread.id);
                              } else {
                                onPinThread(thread.id);
                              }
                            }}
                          >
                            {isThreadPinned ? (
                              <PinOff size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                            ) : (
                              <Pin size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                            )}
                          </button>
                        ) : null}
                        {!isThreadBusy ? (
                          <button
                            type="button"
                            className="chat-item-row-action chat-item-row-action-danger"
                            title={t("projectTree.deleteThread")}
                            aria-label={t("projectTree.deleteThreadNamed", { name: thread.title })}
                            disabled={deletingThreadId === thread.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              onDeleteThread(thread);
                            }}
                          >
                            {deletingThreadId === thread.id ? (
                              <LoaderCircle
                                size={ICON_SIZE.sm}
                                strokeWidth={ICON_STROKE}
                                className="spinning"
                                aria-hidden
                              />
                            ) : (
                              <Trash2 size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                            )}
                          </button>
                        ) : null}
                      </span>
                    </span>
                  </div>
                );
              })}
              {hasMore ? (
                <button
                  type="button"
                  className="project-expand"
                  onClick={() => onExpandProjectThreads(project.path)}
                >
                  {t("projectTree.showMore")}
                </button>
              ) : null}
            </>
          ) : (
            <p className="project-empty">{t("projectTree.noThreads")}</p>
          )
        ) : null}
      </li>
    );
  }

  function renderProjectSection(label: string, items: ProjectTreeItem[]) {
    if (items.length === 0) {
      return null;
    }
    return (
      <section className="project-tree-section" aria-label={label}>
        <div className="project-tree-section-label">{label}</div>
        <ul className="project-tree-section-list">{items.map(renderProjectItem)}</ul>
      </section>
    );
  }

  return (
    <div
      ref={treeRef}
      aria-label={t("projectTree.list")}
      className={treeClassNames.join(" ")}
      onDragEnter={handleTreeDragEnter}
      onDragOver={handleTreeDragOver}
      onDragLeave={handleTreeDragLeave}
      onDrop={handleTreeDrop}
      role="tree"
    >
      {projectTree.length === 0 ? (
        <p className="project-tree-empty-drop">{t("projectTree.dropFolder")}</p>
      ) : null}
      {renderProjectSection(t("nav.projects"), displayProjectTree)}
      {archivedThreads?.length ? (
        <details className="sidebar-archived-threads">
          <summary className="sidebar-action muted">
            <Archive size={ICON_SIZE.sm} aria-hidden />{t("worktrees.archivedChats", { count: archivedThreads.length })}
          </summary>
          {archivedThreads.map(thread => (
            <button type="button" key={thread.id} className="sidebar-action"
              title={thread.workspacePath} aria-label={t("worktrees.unarchiveChat", { name: thread.title })}
              onClick={() => onArchiveThread?.(thread, false)}>
              <ArchiveRestore size={ICON_SIZE.sm} aria-hidden />
              <span>{thread.title}</span>
            </button>
          ))}
        </details>
      ) : null}
      {threadContextMenu ? (
        <ThreadContextMenu
          thread={threadContextMenu.thread}
          x={threadContextMenu.x}
          y={threadContextMenu.y}
          pinned={pinnedThreadIds.has(threadContextMenu.thread.id)}
          busy={threadContextMenu.thread.status === "running" || threadContextMenu.thread.status === "queued"}
          onShare={() => {
            setThreadContextMenu(undefined);
            onShareThread?.(threadContextMenu.thread);
          }}
          onTogglePin={() => {
            const thread = threadContextMenu.thread;
            setThreadContextMenu(undefined);
            if (pinnedThreadIds.has(thread.id)) {
              onUnpinThread(thread.id);
            } else {
              onPinThread(thread.id);
            }
          }}
          onArchive={() => {
            const thread = threadContextMenu.thread;
            setThreadContextMenu(undefined);
            onArchiveThread?.(thread, true);
          }}
          onDelete={() => {
            const thread = threadContextMenu.thread;
            setThreadContextMenu(undefined);
            onDeleteThread(thread);
          }}
        />
      ) : null}
      {threadTooltip ? createPortal(
        <div id="sidebar-thread-tooltip" className="sidebar-thread-tooltip" role="tooltip" style={{ top: threadTooltip.top, left: threadTooltip.left }}>
          <div className="sidebar-thread-tooltip-heading">
            <span className="sidebar-thread-tooltip-title">
              {threadTooltip.thread.coreKind ? (
                <img
                  className="sidebar-thread-tooltip-core-icon"
                  src={coreIconSrc(threadTooltip.thread.coreKind, threadTooltip.thread.acpAgentId)}
                  alt={coreDisplayName(threadTooltip.thread.coreKind, threadTooltip.thread.acpAgentId)}
                  draggable={false}
                />
              ) : null}
              {threadTooltip.thread.title}
            </span>
            <span className="sidebar-thread-tooltip-time">{formatRelativeTime(threadTooltip.thread.updatedAt ?? threadTooltip.thread.createdAt, Date.now(), locale)}</span>
          </div>
          <div className="sidebar-thread-tooltip-project"><Folder size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />{threadTooltip.projectName}</div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

interface ThreadContextMenuProps {
  thread: ThreadSummary;
  x: number;
  y: number;
  pinned: boolean;
  busy: boolean;
  onShare: () => void;
  onTogglePin: () => void;
  onArchive: () => void;
  onDelete: () => void;
}

function ThreadContextMenu({
  thread,
  x,
  y,
  pinned,
  busy,
  onShare,
  onTogglePin,
  onArchive,
  onDelete,
}: ThreadContextMenuProps) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<ContextMenuBox>();

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    setBox(
      contextMenuBoxForPoint(
        { x, y },
        { height: menu.getBoundingClientRect().height },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [x, y]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  if (typeof document === "undefined") return null;
  const style: CSSProperties = box
    ? { position: box.position, top: box.top, left: box.left, width: box.width, zIndex: box.zIndex }
    : { position: "fixed", top: y, left: x, visibility: "hidden" };

  return createPortal(
    <div
      ref={menuRef}
      className="thread-context-menu project-menu"
      role="menu"
      aria-label={t("projectTree.contextMenuLabel")}
      style={style}
      onKeyDown={(event) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
    >
      <button type="button" className="project-menu-item" role="menuitem" onClick={onShare}>
        <Share2 size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("share.title")}</span>
      </button>
      <button type="button" className="project-menu-item" role="menuitem" onClick={onTogglePin}>
        {pinned ? <PinOff size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden /> : <Pin size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />}
        <span>{pinned ? t("projectTree.unpin") : t("projectTree.pin")}</span>
      </button>
      <button type="button" className="project-menu-item" role="menuitem"
        disabled={busy || thread.status === "awaiting_plan"} onClick={onArchive}>
        <Archive size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("worktrees.archiveChat")}</span>
      </button>
      <button
        type="button"
        className="project-menu-item danger"
        role="menuitem"
        disabled={busy}
        title={busy ? t("thread.stopFirst") : t("projectTree.deleteThreadNamed", { name: thread.title })}
        onClick={onDelete}
      >
        <Trash2 size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("projectTree.deleteThread")}</span>
      </button>
    </div>,
    document.body,
  );
}

export interface ProjectActionMenuProps {
  pinned: boolean;
  hasCustomName: boolean;
  onTogglePin: () => void;
  onStartRename: () => void;
  onResetName: () => void;
  onRemove: () => void;
  onOpenProjectFolder?: (() => void) | undefined;
  onOpenTerminalSettings?: () => void;
}

export function ProjectActionMenu({
  pinned,
  hasCustomName,
  onTogglePin,
  onStartRename,
  onResetName,
  onRemove,
  onOpenProjectFolder,
  onOpenTerminalSettings,
}: ProjectActionMenuProps) {
  const { t } = useTranslation();
  return (
    <>
      {onOpenProjectFolder ? (
        <button type="button" className="project-menu-item" role="menuitem" onClick={onOpenProjectFolder}>
          <FolderOpen size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
          <span>{t("projectTree.openFolder")}</span>
        </button>
      ) : null}
      <button
        type="button"
        className="project-menu-item"
        role="menuitem"
        onClick={onTogglePin}
      >
        {pinned ? (
          <PinOff size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        ) : (
          <Pin size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        )}
        <span>{pinned ? t("projectTree.unpin") : t("projectTree.pin")}</span>
      </button>
      <button
        type="button"
        className="project-menu-item"
        role="menuitem"
        onClick={onStartRename}
      >
        <Pencil size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("projectTree.rename")}</span>
      </button>
      {hasCustomName ? (
        <button
          type="button"
          className="project-menu-item"
          role="menuitem"
          onClick={onResetName}
        >
          <RotateCcw size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
          <span>{t("projectTree.resetName")}</span>
        </button>
      ) : null}
      {onOpenTerminalSettings ? (
        <button type="button" className="project-menu-item" role="menuitem" onClick={onOpenTerminalSettings}>
          <Terminal size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
          <span>{t("terminal.projectSettings")}</span>
        </button>
      ) : null}
      <button
        type="button"
        className="project-menu-item danger"
        role="menuitem"
        onClick={onRemove}
      >
        <Trash2 size={ICON_SIZE.md} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("projectTree.remove")}</span>
      </button>
    </>
  );
}

export function isThreadWaitingForApproval(
  thread: Pick<ThreadSummary, "status">,
  input?: {
    hasPendingBashApproval?: boolean;
    hasPendingPlan?: boolean;
    planExecutionStatus?: PlanExecutionStatus;
  },
): boolean {
  if (input?.hasPendingBashApproval === true) return true;
  if (thread.status === "awaiting_plan" || input?.hasPendingPlan === true) {
    return input?.planExecutionStatus === undefined;
  }
  return false;
}

/** Presentation only: the source's runtime must keep its real approval state. */
export function sidebarThreadStatus(
  thread: Pick<ThreadSummary, "status">,
  executionStatus?: PlanExecutionStatus,
): ThreadSummary["status"] {
  if (thread.status !== "awaiting_plan" || !executionStatus) return thread.status;
  if (executionStatus === "interrupted") return "blocked";
  if (executionStatus === "cancelled") return "idle";
  return executionStatus;
}
