import { UserFacingErrorText } from "./UserFacingErrorText";
import { ChevronDown, ChevronRight, ExternalLink, FolderOpen, RotateCcw, X } from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { WorkspaceFileWriteRequest, WorkspaceFileWriteResult, WorkspacePathInfo } from "../shared/ipc";
import { type ContextMenuBox, contextMenuBoxForPoint } from "./context-menu-layout";
import { MaterialFileIcon } from "./MaterialFileIcon";
import { WorkspaceFileOpenActions } from "./WorkspaceFileOpenActions";
import {
  type WorkspaceFile,
  WorkspaceFilePreview,
  type WorkspaceFilePreviewTarget,
} from "./WorkspaceFilePreview";
import {
  ancestorDirectories,
  basename,
  parentDirectory,
  type WorkspaceEntry,
  type WorkspacePathSegment,
  workspacePathSegments,
} from "./workspace-file-browser-logic";
import { isWorkspacePathContained, type WorkspaceFileReference } from "./workspace-file-reference";
import "./workspace-file-browser.css";

interface WorkspaceApi {
  inspectWorkspacePath(input: { path: string }): Promise<WorkspacePathInfo>;
  listWorkspaceEntries(input: { workspacePath: string; directoryPath: string }): Promise<WorkspaceEntry[]>;
  readWorkspaceFile(input: { workspacePath: string; filePath: string }): Promise<WorkspaceFile>;
  openContainingFolder(filePath: string): Promise<void>;
  writeWorkspaceFile(input: WorkspaceFileWriteRequest): Promise<WorkspaceFileWriteResult>;
}

type FileViewerTarget = WorkspaceFileReference & {
  requestId: number;
};

export interface WorkspaceFileViewerProps {
  workspacePath: string;
  threadId?: string;
  target?: FileViewerTarget;
  readOnly?: boolean;
  onViewedFileChange?: (target: FileViewerTarget) => void;
}

export function WorkspaceFileViewerContextMenu({
  onOpenContainingFolder,
}: {
  onOpenContainingFolder: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="menuitem"
      className="workspace-diff-context-menu-item"
      onClick={onOpenContainingFolder}
    >
      <ExternalLink size={14} aria-hidden />
      {t("workspace.diff.openContainingFolder")}
    </button>
  );
}

interface FileNavigatorBranchProps {
  directoryPath: string;
  depth: number;
  currentFilePath?: string;
  entriesByDirectory: Readonly<Record<string, WorkspaceEntry[]>>;
  expandedDirectories: ReadonlySet<string>;
  loadingDirectories: ReadonlySet<string>;
  onSelectFile: (path: string) => void;
  onToggleDirectory: (path: string) => void;
  onContextMenu?: (event: MouseEvent<HTMLButtonElement>, entry: WorkspaceEntry) => void;
}

function FileNavigatorBranch({
  directoryPath,
  depth,
  currentFilePath,
  entriesByDirectory,
  expandedDirectories,
  loadingDirectories,
  onSelectFile,
  onToggleDirectory,
  onContextMenu,
}: FileNavigatorBranchProps) {
  const entries = entriesByDirectory[directoryPath] ?? [];
  return (
    <div role={depth === 0 ? "tree" : "group"} className="workspace-file-viewer__tree-group">
      {entries.map((entry) => {
        const isDirectory = entry.kind === "directory";
        const isExpanded = isDirectory && expandedDirectories.has(entry.path);
        const isLoading = isDirectory && loadingDirectories.has(entry.path);
        return (
          <div key={entry.path}>
            <button
              type="button"
              role="treeitem"
              aria-expanded={isDirectory ? isExpanded : undefined}
              aria-selected={!isDirectory && entry.path === currentFilePath}
              className={[
                "workspace-file-viewer__tree-item",
                isDirectory ? "is-directory" : "is-file",
                entry.path === currentFilePath ? "is-current" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={{ paddingLeft: 10 + depth * 22 }}
              onClick={() => (isDirectory ? onToggleDirectory(entry.path) : onSelectFile(entry.path))}
              onContextMenu={onContextMenu ? (event) => onContextMenu(event, entry) : undefined}
            >
              <span className="workspace-file-viewer__tree-chevron">
                {isDirectory ? isExpanded ? <ChevronDown /> : <ChevronRight /> : null}
              </span>
              {isDirectory ? <FolderOpen size={16} aria-hidden="true" /> : (
                <span className="workspace-file-viewer__tree-icon">
                  <MaterialFileIcon path={entry.path} size={16} />
                </span>
              )}
              <span className="workspace-file-viewer__tree-name">{entry.name}</span>
              {isLoading ? <span className="workspace-file-viewer__tree-loading" aria-hidden="true" /> : null}
            </button>
            {isExpanded ? (
              <FileNavigatorBranch
                directoryPath={entry.path}
                depth={depth + 1}
                {...(currentFilePath ? { currentFilePath } : {})}
                entriesByDirectory={entriesByDirectory}
                expandedDirectories={expandedDirectories}
                loadingDirectories={loadingDirectories}
                onSelectFile={onSelectFile}
                onToggleDirectory={onToggleDirectory}
                {...(onContextMenu ? { onContextMenu } : {})}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function WorkspaceFileViewer({
  workspacePath,
  threadId,
  target,
  readOnly,
  onViewedFileChange,
}: WorkspaceFileViewerProps) {
  const { t } = useTranslation();
  const api = window.eco as unknown as WorkspaceApi | undefined;
  const [file, setFile] = useState<WorkspaceFile | null>(null);
  const [pathKind, setPathKind] = useState<WorkspacePathInfo["kind"]>();
  const [directoryPath, setDirectoryPath] = useState<string>();
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] = useState<FileViewerTarget | undefined>(target);
  const [navigatorRoot, setNavigatorRoot] = useState<WorkspacePathSegment | null>(null);
  const [entriesByDirectory, setEntriesByDirectory] = useState<Record<string, WorkspaceEntry[]>>({});
  const [expandedDirectories, setExpandedDirectories] = useState<Set<string>>(() => new Set());
  const [loadingDirectories, setLoadingDirectories] = useState<Set<string>>(() => new Set());
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ path: string; x: number; y: number; trigger: HTMLElement }>();
  const [menuBox, setMenuBox] = useState<ContextMenuBox>();
  const [contextMenuError, setContextMenuError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const requestRef = useRef(0);
  const navigatorRequestRef = useRef(0);
  const activePathRef = useRef(target?.path);
  const activeTargetRef = useRef(activeTarget);
  activeTargetRef.current = activeTarget;
  // Must NOT seed with target.requestId: mount + open uses the same id, and the
  // early-return would skip the first read (path shown, "no file to display").
  const appliedTargetRequestRef = useRef<number | undefined>(undefined);
  const navigatorRef = useRef<HTMLDivElement | null>(null);
  const breadcrumbRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) return;
    setMenuBox(
      contextMenuBoxForPoint(
        contextMenu,
        { height: menuRef.current.getBoundingClientRect().height },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
    menuRef.current.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(undefined);
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !menuRef.current?.contains(event.target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        contextMenu.trigger.focus();
        close();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu]);

  const openContextMenu = useCallback((event: MouseEvent<HTMLElement>, path: string) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenuError(null);
    setMenuBox(undefined);
    setContextMenu({ path, x: event.clientX, y: event.clientY, trigger: event.currentTarget });
  }, []);

  const openContainingFolder = useCallback((path: string) => {
    setContextMenu(undefined);
    setContextMenuError(null);
    if (!api?.openContainingFolder) {
      setContextMenuError(t("fileBrowser.apiUnavailable"));
      return;
    }
    void api.openContainingFolder(path).catch((error: unknown) => {
      setContextMenuError(error instanceof Error ? error.message : String(error));
    });
  }, [api, t]);

  const confirmDiscardIfDirty = useCallback(() => {
    if (!dirtyRef.current) return true;
    return window.confirm(t("fileBrowser.unsavedConfirm"));
  }, [t]);

  const breadcrumbs = useMemo(
    () => activeTarget ? workspacePathSegments(workspacePath, activeTarget.path, pathKind === "directory" ? "directory" : "file") : [],
    [activeTarget, pathKind, workspacePath],
  );

  const readFile = useCallback(
    async (fileTarget: FileViewerTarget, requestId: number) => {
      if (!api) {
        setErrorMessage(t("fileBrowser.apiUnavailable"));
        setStatus("error");
        return;
      }
      setStatus("loading");
      setErrorMessage(null);
      setPathKind(undefined);
      setDirectoryPath(undefined);
      try {
        const info = await api.inspectWorkspacePath({ path: fileTarget.path });
        if (requestId !== requestRef.current) return;
        setPathKind(info.kind);
        if (info.kind === "missing") throw new Error(t("fileViewer.openFailed"));
        if (info.kind === "unsupported") throw new Error(t("fileViewer.unsupportedPath"));
        if (info.kind === "directory") {
          const entries = await api.listWorkspaceEntries({ workspacePath, directoryPath: fileTarget.path });
          if (requestId !== requestRef.current) return;
          setEntriesByDirectory((current) => ({ ...current, [fileTarget.path]: entries }));
          setExpandedDirectories(new Set());
          setDirectoryPath(fileTarget.path);
          setFile(null);
          setDirty(false);
          setStatus("idle");
          return;
        }
        const result = await api.readWorkspaceFile({
          workspacePath,
          filePath: fileTarget.path,
        });
        if (requestId !== requestRef.current) return;
        setFile(result);
        setDirty(false);
        setStatus("idle");
      } catch (error) {
        if (requestId === requestRef.current) {
          setErrorMessage(error instanceof Error ? error.message : t("fileBrowser.readFailed"));
          setStatus("error");
        }
      }
    },
    [api, t, workspacePath],
  );

  const loadDirectory = useCallback(
    async (directoryPath: string, navigatorRequestId: number) => {
      if (!api) {
        setDirectoryError(t("fileBrowser.apiUnavailable"));
        return false;
      }
      setLoadingDirectories((current) => new Set(current).add(directoryPath));
      try {
        const entries = await api.listWorkspaceEntries({ workspacePath, directoryPath });
        if (navigatorRequestId !== navigatorRequestRef.current) return false;
        setEntriesByDirectory((current) => ({ ...current, [directoryPath]: entries }));
        setDirectoryError(null);
        return true;
      } catch (error) {
        if (navigatorRequestId === navigatorRequestRef.current) {
          setDirectoryError(error instanceof Error ? error.message : t("fileBrowser.directoryLoadFailed"));
        }
        return false;
      } finally {
        if (navigatorRequestId === navigatorRequestRef.current) {
          setLoadingDirectories((current) => {
            const next = new Set(current);
            next.delete(directoryPath);
            return next;
          });
        }
      }
    },
    [api, t, workspacePath],
  );

  useEffect(() => {
    if (target && appliedTargetRequestRef.current === target.requestId) return;
    if (target && !confirmDiscardIfDirty()) {
      appliedTargetRequestRef.current = target.requestId;
      const current = activeTargetRef.current;
      if (current) {
        onViewedFileChange?.({ ...current, requestId: target.requestId });
      }
      return;
    }
    const requestId = ++requestRef.current;
    appliedTargetRequestRef.current = target?.requestId;
    activePathRef.current = target?.path;
    setActiveTarget(target);
    setFile(null);
    setPathKind(undefined);
    setDirectoryPath(undefined);
    setNavigatorRoot(null);
    setContextMenu(undefined);
    setContextMenuError(null);
    navigatorRequestRef.current += 1;
    setLoadingDirectories(new Set());
    setDirectoryError(null);
    setDirty(false);
    setErrorMessage(null);
    if (!target) {
      setStatus("idle");
      return;
    }
    void readFile(target, requestId);
  }, [confirmDiscardIfDirty, onViewedFileChange, readFile, target]);

  useEffect(() => {
    if (!navigatorRoot) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      const node = event.target as Node;
      if (
        !navigatorRef.current?.contains(node) &&
        !breadcrumbRef.current?.contains(node) &&
        !menuRef.current?.contains(node)
      ) {
        setNavigatorRoot(null);
        setContextMenu(undefined);
        setContextMenuError(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNavigatorRoot(null);
        setContextMenu(undefined);
        setContextMenuError(null);
      }
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [navigatorRoot]);

  const openNavigator = useCallback(
    (segment: WorkspacePathSegment) => {
      if (!activeTarget) return;
      const rootPath = segment.kind === "file" ? parentDirectory(segment.path) : segment.path;
      const requestId = ++navigatorRequestRef.current;
      const branch = [...new Set([rootPath, ...ancestorDirectories(rootPath, activeTarget.path)])];
      setNavigatorRoot(segment);
      setContextMenu(undefined);
      setContextMenuError(null);
      setDirectoryError(null);
      setExpandedDirectories(new Set(branch));
      void (async () => {
        for (const directoryPath of branch) {
          if (!(await loadDirectory(directoryPath, requestId))) return;
        }
      })();
    },
    [activeTarget, loadDirectory],
  );

  const toggleDirectory = useCallback(
    (directoryPath: string) => {
      if (expandedDirectories.has(directoryPath)) {
        setExpandedDirectories((current) => {
          const next = new Set(current);
          next.delete(directoryPath);
          return next;
        });
        return;
      }
      setExpandedDirectories((current) => new Set(current).add(directoryPath));
      if (!entriesByDirectory[directoryPath]) {
        void loadDirectory(directoryPath, navigatorRequestRef.current);
      }
    },
    [entriesByDirectory, expandedDirectories, loadDirectory],
  );

  const selectFile = useCallback(
    (filePath: string) => {
      if (filePath === activePathRef.current) return;
      if (!confirmDiscardIfDirty()) return;
      const requestId = ++requestRef.current;
      const nextTarget: FileViewerTarget = { path: filePath, requestId };
      appliedTargetRequestRef.current = requestId;
      activePathRef.current = filePath;
      setActiveTarget(nextTarget);
      setNavigatorRoot(null);
      setFile(null);
      setDirty(false);
      setErrorMessage(null);
      onViewedFileChange?.(nextTarget);
      void readFile(nextTarget, requestId);
    },
    [confirmDiscardIfDirty, onViewedFileChange, readFile],
  );

  const retry = () => {
    if (!activeTarget) return;
    if (!confirmDiscardIfDirty()) return;
    const requestId = ++requestRef.current;
    const nextTarget = { ...activeTarget, requestId };
    appliedTargetRequestRef.current = requestId;
    setActiveTarget(nextTarget);
    setDirty(false);
    onViewedFileChange?.(nextTarget);
    void readFile(nextTarget, requestId);
  };

  const previewTarget: WorkspaceFilePreviewTarget | undefined = activeTarget;

  const navigatorRootPath = navigatorRoot
    ? navigatorRoot.kind === "file"
      ? parentDirectory(navigatorRoot.path)
      : navigatorRoot.path
    : undefined;

  return (
    <div className="workspace-file-viewer">
      {breadcrumbs.length > 0 ? (
        <div className="workspace-file-viewer__header">
          <nav
            ref={breadcrumbRef}
            className="workspace-file-viewer__breadcrumbs"
            aria-label={t("fileViewer.pathLabel")}
          >
            {breadcrumbs.map((segment, index) => (
              <span className="workspace-file-viewer__breadcrumb-part" key={segment.path}>
                {index > 0 ? (
                  <ChevronRight className="workspace-file-viewer__breadcrumb-separator" aria-hidden="true" />
                ) : null}
                <button
                  type="button"
                  className={segment.kind === "file" ? "is-file" : ""}
                  aria-haspopup="tree"
                  aria-expanded={navigatorRoot?.path === segment.path}
                  title={t("fileViewer.openDirectory", { name: segment.name })}
                  onClick={() => openNavigator(segment)}
                  onContextMenu={(event) => openContextMenu(event, segment.path)}
                >
                  {segment.name}
                </button>
              </span>
            ))}
          </nav>
          {activeTarget ? (
            <WorkspaceFileOpenActions
              key={activeTarget.path}
              filePath={activeTarget.path}
              shareRoot={isWorkspacePathContained(workspacePath, activeTarget.path)
                ? workspacePath
                : parentDirectory(activeTarget.path)}
              requestId={activeTarget.requestId}
              workspacePath={workspacePath}
              pending={pathKind !== "file" && pathKind !== "directory"}
              {...(pathKind === "directory" ? { kind: "directory" } : {})}
              {...(threadId ? { threadId } : {})}
            />
          ) : null}
        </div>
      ) : null}
      {navigatorRoot && navigatorRootPath ? (
        <div
          ref={navigatorRef}
          className="workspace-file-viewer__navigator"
          role="dialog"
          aria-label={t("fileViewer.fileList", { name: navigatorRoot.name })}
        >
          <div className="workspace-file-viewer__navigator-head">
            <span onContextMenu={(event) => openContextMenu(event, navigatorRootPath)}>
              <FolderOpen aria-hidden="true" />
              {basename(navigatorRootPath)}
            </span>
            <button
              type="button"
              aria-label={t("fileViewer.closeFileList")}
              title={t("fileViewer.closeFileList")}
              onClick={() => {
                setNavigatorRoot(null);
                setContextMenu(undefined);
                setContextMenuError(null);
              }}
            >
              <X aria-hidden="true" />
            </button>
          </div>
          {contextMenuError ? (
            <div className="workspace-file-viewer__context-error" role="alert">
              <span><UserFacingErrorText error={contextMenuError} /></span>
              <button
                type="button"
                aria-label={t("common.close")}
                onClick={() => setContextMenuError(null)}
              >
                <X aria-hidden="true" />
              </button>
            </div>
          ) : null}
          <div className="workspace-file-viewer__navigator-body">
            {directoryError ? (
              <div className="workspace-file-viewer__navigator-error" role="status">
                <span>
                  {t("fileBrowser.directoryLoadFailed")}: <UserFacingErrorText error={directoryError} />
                </span>
                <button
                  type="button"
                  onClick={() => void loadDirectory(navigatorRootPath, navigatorRequestRef.current)}
                >
                  <RotateCcw aria-hidden="true" />
                  {t("fileBrowser.retry")}
                </button>
              </div>
            ) : loadingDirectories.has(navigatorRootPath) && !entriesByDirectory[navigatorRootPath] ? (
              <div className="workspace-file-viewer__navigator-message">
                {t("fileViewer.loadingDirectory")}
              </div>
            ) : entriesByDirectory[navigatorRootPath]?.length === 0 ? (
              <div className="workspace-file-viewer__navigator-message">{t("fileViewer.emptyDirectory")}</div>
            ) : (
              <FileNavigatorBranch
                directoryPath={navigatorRootPath}
                depth={0}
                {...(activeTarget?.path ? { currentFilePath: activeTarget.path } : {})}
                entriesByDirectory={entriesByDirectory}
                expandedDirectories={expandedDirectories}
                loadingDirectories={loadingDirectories}
                onSelectFile={selectFile}
                onToggleDirectory={toggleDirectory}
                onContextMenu={(event, entry) => openContextMenu(event, entry.path)}
              />
            )}
          </div>
        </div>
      ) : null}
      {!navigatorRoot && contextMenuError ? (
        <div className="workspace-file-viewer__context-error" role="alert">
          <span><UserFacingErrorText error={contextMenuError} /></span>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setContextMenuError(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {contextMenu ? createPortal(
        <div
          ref={menuRef}
          className="workspace-diff-context-menu"
          role="menu"
          aria-label={t("workspace.diff.fileMenuLabel")}
          style={menuBox ?? { position: "fixed", visibility: "hidden" }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <WorkspaceFileViewerContextMenu
            onOpenContainingFolder={() => openContainingFolder(contextMenu.path)}
          />
        </div>,
        document.body,
      ) : null}
      <div className="workspace-file-viewer__preview">
        {status === "loading" ? (
          <div className="workspace-file-browser__message">
            {t("fileViewer.loadingPath", { name: basename(activeTarget?.path || "") })}
          </div>
        ) : status === "error" ? (
          <div className="workspace-file-browser__error">
            <p>
              {t("fileViewer.openFailed")}: <UserFacingErrorText error={errorMessage || t("fileBrowser.unknownError")} />
            </p>
            <button type="button" onClick={retry} disabled={!activeTarget}>
              <RotateCcw size={13} aria-hidden="true" />
              {t("fileBrowser.retry")}
            </button>
          </div>
        ) : directoryPath ? (
          <div className="workspace-file-viewer__directory" aria-label={t("fileViewer.fileList", { name: basename(directoryPath) })}>
            {directoryError ? <p role="status"><UserFacingErrorText error={directoryError} /></p> : null}
            {entriesByDirectory[directoryPath]?.length === 0 ? (
              <div className="workspace-file-viewer__navigator-message">{t("fileViewer.emptyDirectory")}</div>
            ) : (
              <FileNavigatorBranch
                directoryPath={directoryPath}
                depth={0}
                entriesByDirectory={entriesByDirectory}
                expandedDirectories={expandedDirectories}
                loadingDirectories={loadingDirectories}
                onSelectFile={selectFile}
                onToggleDirectory={toggleDirectory}
                onContextMenu={(event, entry) => openContextMenu(event, entry.path)}
              />
            )}
          </div>
        ) : file ? (
          <WorkspaceFilePreview
            file={readOnly ? { ...file, readOnly: true } : file}
            workspacePath={workspacePath}
            onDirtyChange={setDirty}
            onReload={retry}
            {...(previewTarget ? { target: previewTarget } : {})}
          />
        ) : (
          <div className="workspace-file-browser__message">{t("fileViewer.noFile")}</div>
        )}
      </div>
    </div>
  );
}
