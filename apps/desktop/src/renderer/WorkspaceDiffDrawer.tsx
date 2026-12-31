import { UserFacingErrorText } from "./UserFacingErrorText";
import { ShareAction } from "./FileSharePanel";
import { CodeXml, Diff, Eye, FolderOpen, X } from "lucide-react";
import { Component, lazy, type ReactNode, Suspense, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { WorkspaceDiffResult, WorkspaceFileDiffResult } from "../shared/ipc";
import { i18n } from "./i18n";
import { clearVitePreloadRecovery } from "./vite-preload-recovery";
import { absoluteWorkspaceFilePath, WorkspaceDiffFileTree } from "./WorkspaceDiffFileTree";
import {
  resolveWorkspaceDiffSelection,
  summarizeWorkspaceDiffFolder,
  type WorkspaceDiffSelection,
} from "./workspace-diff-paths";
import { loadCachedWorkspaceFileDiff, readCachedWorkspaceFileDiff } from "./workspace-review-cache";

const GitDiffViewer = lazy(() =>
  import("./GitDiffViewer").then((module) => {
    clearVitePreloadRecovery();
    return { default: module.GitDiffViewer };
  }),
);

class DiffViewerErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error("[eco] Git diff viewer failed", error);
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }
    return (
      <div className="workspace-diff-viewer-error" role="alert">
        <span>{i18n.t("workspace.diff.viewerFailed")}</span>
        <button type="button" onClick={() => window.location.reload()}>
          {i18n.t("workspace.diff.reload")}
        </button>
      </div>
    );
  }
}

function DiffViewerLoading() {
  return (
    <div
      className="workspace-diff-code-loading"
      role="status"
      aria-label={i18n.t("workspace.diff.loadingViewer")}
    >
      <span />
      <span />
      <span />
    </div>
  );
}

function formatDiffStat(value: number): string {
  return value > 0 ? String(value) : "0";
}

type LoadWorkspaceFileDiff = (workspacePath: string, path: string) => Promise<WorkspaceFileDiffResult>;

interface WorkspaceDiffDrawerProps {
  open: boolean;
  loading: boolean;
  discardBusy?: boolean;
  error?: string;
  diff?: WorkspaceDiffResult;
  selection?: WorkspaceDiffSelection;
  loadFileDiff?: LoadWorkspaceFileDiff;
  revision?: number;
  onSelectItem: (selection: WorkspaceDiffSelection) => void;
  onDiscardPath?: (path: string) => void | Promise<void>;
  onDeletePath?: (path: string) => void | Promise<void>;
  onOpenContainingFolder?: (absolutePath: string) => void | Promise<void>;
  onDiscardAll?: () => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  onClose: () => void;
}

export interface WorkspaceDiffPanelProps {
  loading: boolean;
  discardBusy?: boolean;
  error?: string;
  diff?: WorkspaceDiffResult;
  selection?: WorkspaceDiffSelection;
  loadFileDiff?: LoadWorkspaceFileDiff;
  showHeader?: boolean;
  /** Bump to drop the per-file diff cache (e.g. after a manual refresh). */
  revision?: number;
  onSelectItem: (selection: WorkspaceDiffSelection) => void;
  onDiscardPath?: (path: string) => void | Promise<void>;
  onDeletePath?: (path: string) => void | Promise<void>;
  onOpenInFiles?: (absolutePath: string) => void;
  onOpenContainingFolder?: (absolutePath: string) => void | Promise<void>;
  onDiscardAll?: () => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  onClose?: () => void;
}

function WorkspaceDiffFilePreview({
  workspacePath,
  listRevision,
  activePath,
  activeFile,
  loadFileDiff,
}: {
  workspacePath?: string;
  listRevision: string;
  activePath: string;
  activeFile?: WorkspaceDiffResult["files"][number];
  loadFileDiff?: LoadWorkspaceFileDiff;
}) {
  const { t } = useTranslation();
  const identity = `${workspacePath ?? ""}::${activePath}`;
  const cacheKey = `${identity}::${listRevision}`;
  const [svgMode, setSvgMode] = useState<"code" | "preview">("preview");
  const [loaded, setLoaded] = useState<{ identity: string; result: WorkspaceFileDiffResult }>();
  const [failed, setFailed] = useState<{ key: string; message: string }>();
  const fileDiff =
    readCachedWorkspaceFileDiff(cacheKey) ?? (loaded?.identity === identity ? loaded.result : undefined);
  const fileError = failed?.key === cacheKey ? failed.message : undefined;

  useEffect(() => {
    if (!workspacePath || !loadFileDiff || !activePath) {
      return;
    }
    let cancelled = false;
    void loadCachedWorkspaceFileDiff(cacheKey, () => loadFileDiff(workspacePath, activePath))
      .then((result) => {
        if (cancelled) {
          return;
        }
        setLoaded({ identity, result });
        setFailed(undefined);
      })
      .catch((caught) => {
        if (cancelled) {
          return;
        }
        const message = caught instanceof Error ? caught.message : String(caught);
        setFailed({ key: cacheKey, message });
      });
    return () => {
      cancelled = true;
    };
  }, [activePath, cacheKey, identity, loadFileDiff, workspacePath]);

  if (!loadFileDiff || !workspacePath) {
    return <p className="workspace-diff-empty">{t("workspace.diff.contentUnavailable")}</p>;
  }
  if (fileError) {
    return (
      <p className="workspace-diff-empty" role="alert">
        <UserFacingErrorText error={fileError} />
      </p>
    );
  }
  if (!fileDiff) {
    return <DiffViewerLoading />;
  }
  const isSvg = /\.svg$/i.test(activePath);
  if (!isSvg && fileDiff.binary) {
    return (
      <WorkspaceDiffImage
        path={activePath}
        preview={fileDiff.imagePreview}
        unavailableLabel={t("workspace.diff.binaryFile")}
      />
    );
  }

  return (
    <>
      {isSvg ? (
        <div className="workspace-diff-drawer-mode-bar">
          <div className="settings-segmented-control" role="group" aria-label={t("workspace.diff.svgMode")}>
            <button
              type="button"
              className={svgMode === "preview" ? "active" : undefined}
              aria-pressed={svgMode === "preview"}
              onClick={() => setSvgMode("preview")}
            >
              <Eye size={14} aria-hidden />
              {t("fileBrowser.preview")}
            </button>
            <button
              type="button"
              className={svgMode === "code" ? "active" : undefined}
              aria-pressed={svgMode === "code"}
              onClick={() => setSvgMode("code")}
            >
              <CodeXml size={14} aria-hidden />
              {t("workspace.diff.codeMode")}
            </button>
          </div>
        </div>
      ) : null}
      {isSvg && svgMode === "preview" ? (
        <WorkspaceDiffImage
          path={activePath}
          preview={fileDiff.imagePreview}
          unavailableLabel={t("app.imagePreviewUnavailable")}
        />
      ) : (
        <WorkspaceDiffCode path={activePath} fileDiff={fileDiff} activeFile={activeFile} />
      )}
    </>
  );
}

function WorkspaceDiffImage({
  path,
  preview,
  unavailableLabel,
}: {
  path: string;
  preview: WorkspaceFileDiffResult["imagePreview"];
  unavailableLabel: string;
}) {
  const { t } = useTranslation();
  const [failedPreview, setFailedPreview] = useState<WorkspaceFileDiffResult["imagePreview"]>();
  if (!preview || failedPreview === preview) {
    return (
      <p className="workspace-diff-empty" role="status">
        {unavailableLabel}
      </p>
    );
  }
  return (
    <div className="workspace-diff-drawer-media">
      <img
        className={
          preview.mimeType === "image/svg+xml"
            ? "workspace-diff-drawer-media-img workspace-diff-drawer-media-img--svg"
            : "workspace-diff-drawer-media-img"
        }
        src={`data:${preview.mimeType};base64,${preview.base64}`}
        alt={path}
        onError={() => setFailedPreview(preview)}
      />
      {preview.source === "head" ? (
        <p className="workspace-diff-drawer-media-note" role="status">
          {t("workspace.diff.imageFromHead")}
        </p>
      ) : null}
    </div>
  );
}

function WorkspaceDiffCode({
  path,
  fileDiff,
  activeFile,
}: {
  path: string;
  fileDiff: WorkspaceFileDiffResult;
  activeFile: WorkspaceDiffResult["files"][number] | undefined;
}) {
  const { t } = useTranslation();
  if (fileDiff.binary) {
    return (
      <p className="workspace-diff-empty" role="status">
        {t("workspace.diff.binaryFile")}
      </p>
    );
  }
  if (!fileDiff.patch.trim()) {
    return <p className="workspace-diff-empty">{t("workspace.diff.noChanges")}</p>;
  }

  return (
    <>
      {fileDiff.patchTruncated ? (
        <p className="workspace-diff-drawer-truncated" role="status">
          {t("workspace.diff.truncated")}
        </p>
      ) : null}
      <DiffViewerErrorBoundary>
        <Suspense fallback={<DiffViewerLoading />}>
          <GitDiffViewer
            patch={fileDiff.patch}
            selectedPath={path}
            additions={activeFile?.additions ?? fileDiff.additions}
            deletions={activeFile?.deletions ?? fileDiff.deletions}
          />
        </Suspense>
      </DiffViewerErrorBoundary>
    </>
  );
}

function WorkspaceDiffFolderPreview({
  path,
  summary: { fileCount, additions, deletions },
}: {
  path: string;
  summary: ReturnType<typeof summarizeWorkspaceDiffFolder>;
}) {
  const { t } = useTranslation();
  return (
    <div className="workspace-diff-empty-state workspace-diff-folder-summary" role="status">
      <FolderOpen className="workspace-diff-folder-summary__icon" size={48} strokeWidth={1.25} aria-hidden />
      <p className="workspace-diff-empty-state__title">{t("workspace.diff.folderChanges")}</p>
      <p className="workspace-diff-folder-summary__path" title={path}>
        {path}
      </p>
      <p className="workspace-diff-folder-summary__file-count">
        {t("workspace.diff.fileCount", { count: fileCount })}
      </p>
      <div className="workspace-diff-folder-summary__stats" title={t("git.commit.changedLines")}>
        <span className="diff-stat-add">+{formatDiffStat(additions)}</span>
        <span className="diff-stat-del">-{formatDiffStat(deletions)}</span>
      </div>
      <p className="workspace-diff-empty-state__hint">{t("workspace.diff.folderChangesHint")}</p>
    </div>
  );
}

export function WorkspaceDiffPanel({
  loading,
  discardBusy = false,
  error,
  diff,
  selection,
  loadFileDiff,
  showHeader = false,
  revision = 0,
  onSelectItem,
  onDiscardPath,
  onDeletePath,
  onOpenInFiles,
  onOpenContainingFolder,
  onDiscardAll,
  onRefresh,
  refreshing = false,
  onClose,
}: WorkspaceDiffPanelProps) {
  const { t } = useTranslation();
  const files = diff?.files ?? [];
  const activeSelection = selection ?? resolveWorkspaceDiffSelection(files);
  const activeFile =
    activeSelection?.kind === "file" ? files.find((file) => file.path === activeSelection.path) : undefined;
  const activeFolder =
    activeSelection?.kind === "directory"
      ? { path: activeSelection.path, summary: summarizeWorkspaceDiffFolder(files, activeSelection.path) }
      : undefined;

  return (
    <>
      {showHeader ? (
        <header className="workspace-diff-drawer-header">
          <div className="workspace-diff-drawer-header-main">
            <h3 className="workspace-diff-drawer-title">{t("workspace.diff.changes")}</h3>
            {diff ? (
              <span className="workspace-diff-drawer-meta" title={t("git.commit.changedLines")}>
                <span className="diff-stat-add">+{formatDiffStat(diff.totalAdditions)}</span>
                <span className="diff-stat-del">-{formatDiffStat(diff.totalDeletions)}</span>
                <span className="workspace-diff-drawer-file-count">
                  {t("workspace.diff.fileCount", { count: diff.fileCount })}
                </span>
              </span>
            ) : null}
          </div>
          <div className="workspace-diff-drawer-header-actions">
            {onDiscardAll ? (
              <button
                type="button"
                className="workspace-diff-drawer-discard-all"
                disabled={discardBusy || files.length === 0}
                onClick={() => void onDiscardAll()}
              >
                {t("workspace.diff.discardAll")}
              </button>
            ) : null}
            {onClose ? (
              <button
                type="button"
                className="workspace-diff-drawer-close"
                onClick={onClose}
                aria-label={t("common.close")}
              >
                <X size={16} aria-hidden />
              </button>
            ) : null}
          </div>
        </header>
      ) : null}

      {loading && !diff ? (
        <div className="workspace-diff-drawer-state">{t("workspace.diff.loading")}</div>
      ) : error && files.length === 0 ? (
        <div className="workspace-diff-drawer-state workspace-diff-drawer-error" role="alert">
          <UserFacingErrorText error={error} />
        </div>
      ) : (
        <>
          {error ? (
            <div className="workspace-diff-drawer-error-banner" role="alert">
              <UserFacingErrorText error={error} />
            </div>
          ) : null}
          <div className="workspace-diff-drawer-body">
            <div className="workspace-diff-drawer-files">
              <WorkspaceDiffFileTree
                files={files}
                {...(diff?.workspacePath && {
                  rootLabel: diff.workspacePath.split(/[\\/]/).filter(Boolean).slice(-2).join(" / "),
                })}
                {...(activeSelection && { selection: activeSelection })}
                discardBusy={discardBusy}
                onSelectItem={onSelectItem}
                {...(diff?.workspacePath && { workspacePath: diff.workspacePath })}
                {...(onDiscardPath && { onDiscardPath })}
                {...(onDeletePath && { onDeletePath })}
                {...(onOpenInFiles && { onOpenInFiles })}
                {...(onOpenContainingFolder && { onOpenContainingFolder })}
                {...(onRefresh && { onRefresh })}
                refreshing={refreshing || loading}
              />
            </div>
            <div className="workspace-diff-drawer-preview">
              {activeFile && diff?.workspacePath && <div className="workspace-diff-drawer-mode-bar">
                <ShareAction review root={diff.workspacePath} path={absoluteWorkspaceFilePath(diff.workspacePath,activeFile.path)} disabled={activeFile.status==="deleted"}/>
              </div>}
              {files.length === 0 ? (
                <div className="workspace-diff-empty-state" role="status">
                  <Diff
                    className="workspace-diff-empty-state__icon"
                    size={48}
                    strokeWidth={1.25}
                    aria-hidden
                  />
                  <p className="workspace-diff-empty-state__title">{t("workspace.diff.emptyTitle")}</p>
                  <p className="workspace-diff-empty-state__hint">{t("workspace.diff.emptyHint")}</p>
                </div>
              ) : activeFile ? (
                <WorkspaceDiffFilePreview
                  {...(diff?.workspacePath && { workspacePath: diff.workspacePath })}
                  listRevision={
                    activeFile.revision !== undefined
                      ? `${revision}:${activeFile.revision}`
                      : `${revision}|${files
                          .map((file) => `${file.path}:${file.additions}:${file.deletions}:${file.status}`)
                          .join("|")}`
                  }
                  activePath={activeFile.path}
                  activeFile={activeFile}
                  {...(loadFileDiff && { loadFileDiff })}
                />
              ) : activeFolder?.summary.fileCount ? (
                <WorkspaceDiffFolderPreview {...activeFolder} />
              ) : (
                <p className="workspace-diff-empty">{t("workspace.diff.selectFile")}</p>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

export function WorkspaceDiffDrawer({
  open,
  loading,
  discardBusy = false,
  error,
  diff,
  selection,
  loadFileDiff,
  revision = 0,
  onSelectItem,
  onDiscardPath,
  onDeletePath,
  onOpenContainingFolder,
  onDiscardAll,
  onRefresh,
  refreshing = false,
  onClose,
}: WorkspaceDiffDrawerProps) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!open) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return createPortal(
    <>
      <button
        type="button"
        className="workspace-diff-drawer-backdrop"
        aria-label={t("workspace.diff.closePanel")}
        onClick={onClose}
      />
      <aside className="workspace-diff-drawer" aria-label={t("workspace.diff.workspaceChanges")}>
        <WorkspaceDiffPanel
          loading={loading}
          discardBusy={discardBusy}
          {...(error && { error })}
          {...(diff && { diff })}
          {...(selection && { selection })}
          {...(loadFileDiff && { loadFileDiff })}
          showHeader
          revision={revision}
          onSelectItem={onSelectItem}
          {...(onDeletePath && { onDeletePath })}
          {...(onOpenContainingFolder && { onOpenContainingFolder })}
          {...(onDiscardPath && { onDiscardPath })}
          {...(onDiscardAll && { onDiscardAll })}
          {...(onRefresh && { onRefresh })}
          refreshing={refreshing}
          onClose={onClose}
        />
      </aside>
    </>,
    document.body,
  );
}

export function useEcoWorkspaceFileDiffLoader(): LoadWorkspaceFileDiff {
  return useCallback(async (workspacePath, path) => {
    const eco = window.eco;
    if (!eco) {
      throw new Error(i18n.t("workspace.diff.contentUnavailable"));
    }
    return eco.getWorkspaceFileDiff({ workspacePath, path });
  }, []);
}
