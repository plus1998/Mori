import { UserFacingErrorText } from "./UserFacingErrorText";
import type { AuxiliaryModelSelection } from "../shared/auxiliary-model";
import {
  Check,
  ChevronDown,
  CloudDownload,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Play,
  Plus,
  Square,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type {
  GitSettingsSnapshot,
  GitWorkingTreeStatus,
  RoutePricingHint,
  RuntimeAgentRole,
  RuntimeRoleRouteConfig,
  SubagentEnabledSettings,
  WorkspaceDiffResult,
} from "../shared/ipc";
import { formatIpcInvokeError } from "./AppMessage";
import type { ComposerAgentModelLabel } from "./composer-agent-model-labels";
import { composerFloatingStyleForAnchor } from "./composer-floating";
import { GitCommitDialog } from "./GitCommitDialog";
import { GitPullConflictDialog } from "./GitPullConflictDialog";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { OverflowFadeText } from "./OverflowFadeText";
import { useEcoWorkspaceFileDiffLoader, WorkspaceDiffDrawer } from "./WorkspaceDiffDrawer";
import { resolveWorkspaceDiffSelection, type WorkspaceDiffSelection } from "./workspace-diff-paths";
import {
  cancelWorkspaceGitGeneration,
  getWorkspaceGitCommitEntryLabel,
  useWorkspaceGitAction,
} from "./workspace-git-action-store";

export interface WorkspaceGitSectionProps {
  worktreeControl?: ReactNode;
  summary?: boolean;
  actionsAnchor?: HTMLButtonElement;
  onActionsClose?: () => void;
  workspacePath?: string;
  workspaceLabel: string;
  gitStatus?: GitWorkingTreeStatus;
  gitStatusLoading?: boolean;
  gitBusy?: boolean;
  commitDisabled?: boolean;
  defaultCommitModelSelection?: AuxiliaryModelSelection;
  agentModelLabels?: ComposerAgentModelLabel[];
  routes?: readonly RuntimeRoleRouteConfig[];
  routePricingHints?: RoutePricingHint[];
  subagentEnabled?: SubagentEnabledSettings;
  gitSettings?: GitSettingsSnapshot;
  onCheckoutGitBranch?: (branch: string) => void | Promise<void>;
  onCreateGitBranch?: (branch: string) => void | Promise<void>;
  onOpenGitSettings?: () => void;
  onManageModelAccounts?: () => void;
  onSaveCommitModelPreference?: (selection: AuxiliaryModelSelection) => void | Promise<void>;
  onCommitSuccess?: () => void | Promise<void>;
  onPushSuccess?: () => void | Promise<void>;
  onOpenChangesReview?: () => void | Promise<void>;
  onChangesDiffLoaded?: (diff: WorkspaceDiffResult) => void | Promise<void>;
  onChangesDiffLoadingChange?: (loading: boolean) => void;
  onChangesDiffError?: (error?: string) => void;
  onPullSuccess?: () => void | Promise<void>;
  onPullError?: (message: string) => void;
  onResolveConflictsWithAgent?: (conflictFiles: string[]) => void | Promise<void>;
  onRefreshGitStatus?: (force?: boolean) => void | Promise<void>;
  scriptsDisabled?: boolean;
  onOpenScriptsDialog?: () => void;
  onCommitDialogOpenChange?: (open: boolean) => void;
}

export function resolveGitRemoteSyncAction(behindCount: number): "fetch" | "pull" {
  return behindCount > 0 ? "pull" : "fetch";
}

export function WorkspaceGitSection({
  worktreeControl,
  summary = false,
  actionsAnchor,
  onActionsClose,
  workspacePath,
  workspaceLabel,
  gitStatus,
  gitStatusLoading = false,
  gitBusy,
  commitDisabled,
  defaultCommitModelSelection,
  agentModelLabels = [],
  routes = [],
  routePricingHints = [],
  subagentEnabled,
  gitSettings,
  onCheckoutGitBranch,
  onCreateGitBranch,
  onSaveCommitModelPreference,
  onManageModelAccounts,
  onCommitSuccess,
  onPushSuccess,
  onOpenChangesReview,
  onChangesDiffLoaded,
  onChangesDiffLoadingChange,
  onChangesDiffError,
  onPullSuccess,
  onPullError,
  onResolveConflictsWithAgent,
  onRefreshGitStatus,
  scriptsDisabled,
  onOpenScriptsDialog,
  onCommitDialogOpenChange,
}: WorkspaceGitSectionProps) {
  const { t, i18n } = useTranslation();
  const formatCount = (value: number) => value.toLocaleString(i18n.resolvedLanguage ?? i18n.language);
  const loadFileDiff = useEcoWorkspaceFileDiffLoader();
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [commitDialogWorkspacePath, setCommitDialogWorkspacePath] = useState<string | undefined>();
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchCreateMode, setBranchCreateMode] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchError, setBranchError] = useState<string | undefined>();
  const branchWrapRef = useRef<HTMLDivElement>(null);
  const branchTriggerRef = useRef<HTMLButtonElement>(null);
  const [branchMenuStyle, setBranchMenuStyle] = useState<CSSProperties>(() => ({ visibility: "hidden" }));
  const [changesDrawerOpen, setChangesDrawerOpen] = useState(false);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState<string | undefined>();
  const [changesDiff, setChangesDiff] = useState<WorkspaceDiffResult | undefined>();
  const [changesRevision, setChangesRevision] = useState(0);
  const changesDiffRef = useRef<WorkspaceDiffResult | undefined>(undefined);
  const changesRequestRef = useRef(0);
  const reloadChangesDiffRef = useRef<() => Promise<void>>(async () => undefined);
  changesDiffRef.current = changesDiff;
  const [changeSelection, setChangeSelection] = useState<WorkspaceDiffSelection>();
  const [discardBusy, setDiscardBusy] = useState(false);
  const [remoteSyncOperation, setRemoteSyncOperation] = useState<"fetch" | "pull">();
  const [pullConflict, setPullConflict] = useState<string[] | undefined>();
  const [resolveConflictBusy, setResolveConflictBusy] = useState(false);
  const latestWorkspacePathRef = useRef(workspacePath);
  latestWorkspacePathRef.current = workspacePath;
  const workspaceGitAction = useWorkspaceGitAction(workspacePath);
  const commitEntryBusy = workspaceGitAction !== null;
  const canCancelCommitGeneration =
    workspaceGitAction?.phase === "generating" && Boolean(workspaceGitAction.generationRequestId);
  const commitEntryLabel = canCancelCommitGeneration
    ? t("git.commit.cancelGeneration")
    : getWorkspaceGitCommitEntryLabel(workspaceGitAction?.phase);

  // Keep the dialog bound to the workspace that opened it; close on project switch.
  useEffect(() => {
    if (commitDialogWorkspacePath && commitDialogWorkspacePath !== workspacePath) {
      setCommitDialogOpen(false);
      setCommitDialogWorkspacePath(undefined);
    }
  }, [workspacePath, commitDialogWorkspacePath]);

  const showCommitEntry = Boolean(
    workspacePath &&
      onSaveCommitModelPreference &&
      onCommitSuccess &&
      (gitStatus?.isGitRepository || !gitStatus),
  );
  const commitDialogVisible = Boolean(
    commitDialogOpen &&
      commitDialogWorkspacePath &&
      (!workspacePath || commitDialogWorkspacePath === workspacePath),
  );

  useEffect(() => {
    onCommitDialogOpenChange?.(commitDialogVisible);
    return () => {
      if (commitDialogVisible) {
        onCommitDialogOpenChange?.(false);
      }
    };
  }, [commitDialogVisible, onCommitDialogOpenChange]);

  const insertions = changesDiff?.totalAdditions ?? gitStatus?.insertions ?? 0;
  const deletions = changesDiff?.totalDeletions ?? gitStatus?.deletions ?? 0;
  const isGitStatusPending = Boolean(workspacePath && !gitStatus);
  const branchLabel = isGitStatusPending
    ? t("workspaceGit.fetching")
    : gitStatus?.isGitRepository
      ? (gitStatus.branch ?? "detached")
      : t("workspaceGit.notRepository");
  const showBranchPicker = Boolean(
    gitStatus?.isGitRepository && gitStatus.branches.length > 0 && onCheckoutGitBranch,
  );
  const branchPickerDisabled = gitBusy || branchBusy;
  const canPull = Boolean(
    gitStatus?.isGitRepository &&
      gitStatus.branch &&
      gitStatus.branch !== "detached" &&
      gitStatus.hasUpstream,
  );
  const remoteSyncAction = resolveGitRemoteSyncAction(gitStatus?.behindCount ?? 0);
  const hasRemoteUpdates = remoteSyncAction === "pull";
  const pullBusy = remoteSyncOperation !== undefined;
  const showPullEntry = Boolean(workspacePath && gitStatus?.isGitRepository);

  const closeBranchMenu = useCallback(() => {
    setBranchMenuOpen(false);
    setBranchCreateMode(false);
    setNewBranchName("");
    setBranchError(undefined);
  }, []);

  useEffect(() => {
    if (summary && !actionsAnchor) closeBranchMenu();
  }, [summary, actionsAnchor, closeBranchMenu]);

  const handleSelectBranch = useCallback(
    async (branch: string) => {
      if (!onCheckoutGitBranch || branchBusy || branch === gitStatus?.branch) {
        closeBranchMenu();
        return;
      }
      closeBranchMenu();
      setBranchBusy(true);
      try {
        await onCheckoutGitBranch(branch);
      } finally {
        setBranchBusy(false);
      }
    },
    [onCheckoutGitBranch, branchBusy, closeBranchMenu, gitStatus?.branch],
  );

  const handleCreateBranch = useCallback(async () => {
    const trimmed = newBranchName.trim();
    if (!onCreateGitBranch || !trimmed || branchBusy) {
      return;
    }
    setBranchBusy(true);
    setBranchError(undefined);
    try {
      await onCreateGitBranch(trimmed);
      closeBranchMenu();
    } catch (caught) {
      setBranchError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBranchBusy(false);
    }
  }, [onCreateGitBranch, newBranchName, branchBusy, closeBranchMenu]);

  const updateBranchMenuPosition = useCallback(() => {
    const anchor = branchTriggerRef.current;
    if (!anchor) {
      return;
    }
    setBranchMenuStyle(
      composerFloatingStyleForAnchor(anchor, {
        width: 240,
        minHeight: 120,
        prefer: "below",
        align: "start",
      }),
    );
  }, []);

  useLayoutEffect(() => {
    if (!branchMenuOpen) {
      return;
    }
    updateBranchMenuPosition();
    window.addEventListener("resize", updateBranchMenuPosition);
    window.addEventListener("scroll", updateBranchMenuPosition, true);
    return () => {
      window.removeEventListener("resize", updateBranchMenuPosition);
      window.removeEventListener("scroll", updateBranchMenuPosition, true);
    };
  }, [branchMenuOpen, updateBranchMenuPosition]);

  useEffect(() => {
    if (!branchMenuOpen) {
      return;
    }
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (
        branchWrapRef.current?.contains(target) ||
        (event.target as HTMLElement).closest(".thread-info-workspace-git-branch-menu")
      ) {
        return;
      }
      closeBranchMenu();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeBranchMenu();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [branchMenuOpen, closeBranchMenu]);

  async function reloadChangesDiff(options?: { manual?: boolean }) {
    if (!workspacePath || !window.eco) {
      return;
    }
    const requestId = ++changesRequestRef.current;
    const currentWorkspace = workspacePath;
    setChangesLoading(true);
    onChangesDiffLoadingChange?.(true);
    setChangesError(undefined);
    onChangesDiffError?.(undefined);
    try {
      const result = await window.eco.getWorkspaceDiff(workspacePath, { refresh: options?.manual === true });
      if (requestId !== changesRequestRef.current || latestWorkspacePathRef.current !== currentWorkspace) return;
      setChangesDiff(result);
      if (options?.manual) {
        // A manual refresh must also drop the cached per-file diffs.
        setChangesRevision((current) => current + 1);
      }
      setChangeSelection((current) => resolveWorkspaceDiffSelection(result.files, current));
      await onChangesDiffLoaded?.(result);
    } catch (caught) {
      if (requestId !== changesRequestRef.current || latestWorkspacePathRef.current !== currentWorkspace) return;
      const message = caught instanceof Error ? caught.message : String(caught);
      setChangesError(message);
      onChangesDiffError?.(message);
      if (!changesDiffRef.current) {
        setChangesDiff(undefined);
        setChangeSelection(undefined);
      }
    } finally {
      if (requestId === changesRequestRef.current && latestWorkspacePathRef.current === currentWorkspace) {
        setChangesLoading(false);
        onChangesDiffLoadingChange?.(false);
      }
    }
  }
  reloadChangesDiffRef.current = () => reloadChangesDiff();

  useEffect(() => {
    if (!workspacePath || !changesDrawerOpen || !window.eco?.onGitDiffChanged) return;
    return window.eco.onGitDiffChanged((event) => {
      if (event.workspacePath !== workspacePath) return;
      if (event.error) { setChangesError(event.error); return; }
      void reloadChangesDiffRef.current();
    });
  }, [workspacePath, changesDrawerOpen]);

  async function syncWorkspaceChangesState() {
    if (changesDrawerOpen) {
      await reloadChangesDiff();
      return;
    }
    setChangesDiff(undefined);
    setChangeSelection(undefined);
  }

  async function handleCommitSuccess(operationWorkspacePath: string) {
    if (latestWorkspacePathRef.current !== operationWorkspacePath) {
      return;
    }
    await onCommitSuccess?.();
    if (latestWorkspacePathRef.current !== operationWorkspacePath) {
      return;
    }
    await syncWorkspaceChangesState();
  }

  async function handleRemoteSync() {
    if (!workspacePath || !window.eco || pullBusy || gitBusy) {
      return;
    }
    const action = remoteSyncAction;
    setRemoteSyncOperation(action);
    onActionsClose?.();
    try {
      if (action === "fetch") {
        await window.eco.fetchGitChanges({ workspacePath });
        await onPullSuccess?.();
        return;
      }
      const result = await window.eco.pullGitChanges({
        workspacePath,
        ...(gitStatus?.branch && { branch: gitStatus.branch }),
      });
      if (result.conflicted) {
        setPullConflict(
          result.conflictFiles.length > 0 ? result.conflictFiles : [t("workspaceGit.unknownConflictFiles")],
        );
        await onPullSuccess?.();
        await syncWorkspaceChangesState();
        return;
      }
      await onPullSuccess?.();
      await syncWorkspaceChangesState();
    } catch (caught) {
      onPullError?.(formatIpcInvokeError(caught, t("workspaceGit.remoteSyncFailed")));
    } finally {
      setRemoteSyncOperation(undefined);
    }
  }

  async function handleConfirmResolveConflicts() {
    if (!pullConflict?.length || !onResolveConflictsWithAgent) {
      setPullConflict(undefined);
      return;
    }
    setResolveConflictBusy(true);
    try {
      await onResolveConflictsWithAgent(pullConflict);
      setPullConflict(undefined);
    } finally {
      setResolveConflictBusy(false);
    }
  }

  async function openChangesDrawer() {
    if (!workspacePath || !window.eco) {
      return;
    }
    if (onOpenChangesReview) {
      setChangesDrawerOpen(false);
      await onOpenChangesReview();
      return;
    }
    setChangesDrawerOpen(true);
    if (!changesLoading) {
      await reloadChangesDiff();
    }
  }

  function closeChangesDrawer() {
    setChangesDrawerOpen(false);
    setChangesError(undefined);
  }

  async function handleDiscardChange(path: string) {
    if (!workspacePath || !window.eco || discardBusy) {
      return;
    }
    setDiscardBusy(true);
    setChangesError(undefined);
    try {
      await window.eco.discardWorkspaceChanges({ workspacePath, path });
      await handleCommitSuccess(workspacePath);
    } catch (caught) {
      setChangesError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setDiscardBusy(false);
    }
  }

  async function handleDiscardAllChanges() {
    if (!workspacePath || !window.eco || discardBusy || !changesDiff?.fileCount) {
      return;
    }
    const confirmed = window.confirm(t("workspaceGit.confirmDiscardAll", { count: changesDiff.fileCount }));
    if (!confirmed) {
      return;
    }
    setDiscardBusy(true);
    setChangesError(undefined);
    try {
      await window.eco.discardWorkspaceChanges({ workspacePath });
      await handleCommitSuccess(workspacePath);
    } catch (caught) {
      setChangesError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setDiscardBusy(false);
    }
  }

  const secondaryActions = (
    <>
<li
          className={
            branchMenuOpen
              ? "thread-info-workspace-git-row thread-info-workspace-git-picker-row is-active"
              : "thread-info-workspace-git-row thread-info-workspace-git-picker-row"
          }
        >
          <GitBranch size={16} aria-hidden />
          {showBranchPicker ? (
            <div ref={branchWrapRef} className="thread-info-workspace-git-branch-wrap">
              <button
                ref={branchTriggerRef}
                type="button"
                className="thread-info-workspace-git-row-button"
                disabled={branchPickerDisabled}
                aria-expanded={branchMenuOpen}
                aria-haspopup="listbox"
                aria-label={t("workspaceGit.switchBranch")}
                onClick={() => {
                  setBranchMenuOpen((current) => {
                    const next = !current;
                    if (!next) {
                      setBranchCreateMode(false);
                      setNewBranchName("");
                      setBranchError(undefined);
                    } else {
                      updateBranchMenuPosition();
                    }
                    return next;
                  });
                }}
              >
                <span className="thread-info-workspace-git-picker-label">{branchLabel}</span>
                <ChevronDown
                  size={13}
                  className={
                    branchMenuOpen
                      ? "thread-info-workspace-git-chevron open"
                      : "thread-info-workspace-git-chevron"
                  }
                  aria-hidden
                />
              </button>
              {branchMenuOpen
                ? createPortal(
                    <div
                      className="thread-info-workspace-git-branch-menu"
                      role="listbox"
                      aria-label={t("workspaceGit.switchBranch")}
                      style={branchMenuStyle}
                    >
                      {branchCreateMode ? (
                        <div className="thread-info-workspace-git-branch-menu-body">
                          <div className="thread-info-workspace-git-branch-create">
                            <div className="thread-info-workspace-git-branch-menu-header">
                              {t("workspaceGit.newBranch")}
                            </div>
                            <input
                              className="thread-info-workspace-git-branch-create-input"
                              value={newBranchName}
                              placeholder={t("workspaceGit.branchName")}
                              disabled={branchBusy}
                              autoFocus
                              onChange={(event) => {
                                setNewBranchName(event.target.value);
                                setBranchError(undefined);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  void handleCreateBranch();
                                }
                                if (event.key === "Escape") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  setBranchCreateMode(false);
                                  setNewBranchName("");
                                  setBranchError(undefined);
                                }
                              }}
                            />
                            {branchError ? (
                              <p className="thread-info-workspace-git-branch-create-error"><UserFacingErrorText error={branchError} /></p>
                            ) : null}
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="thread-info-workspace-git-branch-menu-header">
                            {t("workspaceGit.branches")}
                          </div>
                          <div className="thread-info-workspace-git-branch-menu-body">
                            <ul className="thread-info-workspace-git-branch-menu-list">
                              {gitStatus!.branches.map((branch) => {
                                const isActive = branch === gitStatus?.branch;
                                return (
                                  <li key={branch}>
                                    <button
                                      type="button"
                                      role="option"
                                      aria-selected={isActive}
                                      className={isActive ? "is-active" : undefined}
                                      disabled={branchBusy}
                                      onClick={() => void handleSelectBranch(branch)}
                                    >
                                      <GitBranch size={16} aria-hidden />
                                      <span className="thread-info-workspace-git-branch-menu-label">
                                        {branch}
                                      </span>
                                      {isActive ? <Check size={14} aria-hidden /> : null}
                                    </button>
                                  </li>
                                );
                              })}
                              {onCreateGitBranch ? (
                                <li>
                                  <button
                                    type="button"
                                    className="thread-info-workspace-git-branch-menu-create"
                                    disabled={branchBusy}
                                    onClick={() => {
                                      setBranchCreateMode(true);
                                      setNewBranchName("");
                                      setBranchError(undefined);
                                    }}
                                  >
                                    <Plus size={14} aria-hidden />
                                    <span className="thread-info-workspace-git-branch-menu-label">
                                      {t("workspaceGit.newBranch")}
                                    </span>
                                  </button>
                                </li>
                              ) : null}
                            </ul>
                          </div>
                        </>
                      )}
                    </div>,
                    document.body,
                  )
                : null}
            </div>
          ) : (
            <span className="thread-info-workspace-git-picker-label">{branchLabel}</span>
          )}
        </li>

        {showCommitEntry ? (
          <li className="thread-info-workspace-git-row">
            <button
              type="button"
              className="thread-info-workspace-git-row-button"
              disabled={!canCancelCommitGeneration && (gitBusy || commitDisabled || commitEntryBusy)}
              onClick={() => {
                if (!workspacePath) return;
                if (canCancelCommitGeneration && workspaceGitAction) {
                  cancelWorkspaceGitGeneration(workspacePath, workspaceGitAction.operationId, (requestId) =>
                    window.eco?.cancelGitCommitMessage({ requestId }) ?? Promise.resolve(false),
                  );
                  return;
                }
                if (commitEntryBusy) return;
                // The dialog can generate from the working tree while the richer
                // status (remote, branches and ahead/behind) refreshes in the
                // background. Avoid blocking the first interaction on a forced
                // fetch or GitHub CLI probe.
                void onRefreshGitStatus?.();
                setCommitDialogWorkspacePath(workspacePath);
                setCommitDialogOpen(true);
                onActionsClose?.();
              }}
            >
              {canCancelCommitGeneration ? (
                <Square size={16} aria-hidden />
              ) : commitEntryBusy ? (
                <Loader2 size={16} className="spinning" aria-hidden />
              ) : (
                <GitCommitHorizontal size={16} aria-hidden />
              )}
              <span>{commitEntryLabel}</span>
            </button>
          </li>
        ) : null}

        {showPullEntry ? (
          <li className="thread-info-workspace-git-row">
            <button
              type="button"
              className="thread-info-workspace-git-row-button"
              disabled={!canPull || gitBusy || pullBusy}
              onClick={() => void handleRemoteSync()}
              title={
                !canPull
                  ? t("workspaceGit.noUpstream")
                  : hasRemoteUpdates
                    ? t("workspaceGit.behind", { count: gitStatus?.behindCount ?? 0 })
                    : t("workspaceGit.fetchUpdates")
              }
            >
              <CloudDownload size={16} aria-hidden />
              <span>
                {remoteSyncOperation
                  ? remoteSyncOperation === "pull"
                    ? t("workspaceGit.pulling")
                    : t("workspaceGit.fetching")
                  : hasRemoteUpdates
                    ? t("workspaceGit.pull")
                    : t("workspaceGit.fetch")}
              </span>
            </button>
          </li>
        ) : null}

        {onOpenScriptsDialog ? (
          <li className="thread-info-workspace-git-row">
            <button
              type="button"
              className="thread-info-workspace-git-row-button"
              disabled={scriptsDisabled}
              onClick={() => { onActionsClose?.(); onOpenScriptsDialog(); }}
            >
              <Play size={16} aria-hidden />
              <span>{t("dialog.scripts.title")}</span>
            </button>
          </li>
        ) : null}
    </>
  );

  return (
    <div className="thread-info-workspace-git">
      <ul className="thread-info-workspace-git-list">
        <li
          className={
            changesDrawerOpen
              ? "thread-info-workspace-git-row thread-info-workspace-git-changes-row is-active"
              : "thread-info-workspace-git-row thread-info-workspace-git-changes-row"
          }
        >
          <button
            type="button"
            className="thread-info-workspace-git-row-button"
            disabled={!workspacePath}
            aria-expanded={changesDrawerOpen}
            aria-haspopup="dialog"
            aria-label={t("workspaceGit.viewChanges")}
            onClick={() => void openChangesDrawer()}
          >
            <svg width={ICON_SIZE.md} height={ICON_SIZE.md} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={ICON_STROKE} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="3" y="2" width="14" height="16" rx="3" />
              <path d="M7.5 7.5h5M10 5v5M7.5 13.5h5" />
            </svg>
            {summary ? (
              <OverflowFadeText className="workspace-git-changes-label">{t("workspace.diff.changes")}</OverflowFadeText>
            ) : <span>{t("workspace.diff.changes")}</span>}
            <span className="thread-info-workspace-git-stats" aria-label={t("workspaceGit.changedLines")}>
              {gitBusy ? (
                <Loader2 size={12} className="spinning thread-info-workspace-git-stats-busy" aria-hidden />
              ) : (
                <>
                  <span className="git-commit-stat-add">+{formatCount(insertions)}</span>
                  <span className="git-commit-stat-del">-{formatCount(deletions)}</span>
                </>
              )}
            </span>
          </button>
        </li>
        {!summary ? secondaryActions : null}
      </ul>
      {!summary && worktreeControl ? (
        <div className="workspace-git-worktree-controls">{worktreeControl}</div>
      ) : null}
      {summary && actionsAnchor && onActionsClose ? (
        <WorkspaceGitActionsPopover
          anchor={actionsAnchor}
          onClose={onActionsClose}
          label={t("projectTree.actions", { name: workspaceLabel })}
        >
          <ul className="thread-info-workspace-git-list">{secondaryActions}</ul>
          {worktreeControl ? <div className="workspace-git-worktree-controls">{worktreeControl}</div> : null}
        </WorkspaceGitActionsPopover>
      ) : null}

      {showCommitEntry && commitDialogWorkspacePath ? (
        <GitCommitDialog
          key={commitDialogWorkspacePath}
          open={commitDialogOpen && commitDialogWorkspacePath === workspacePath}
          workspacePath={commitDialogWorkspacePath}
          statusLoading={gitStatusLoading && commitDialogWorkspacePath === workspacePath}
          {...(defaultCommitModelSelection
            ? { defaultModelSelection: defaultCommitModelSelection }
            : {})}
          {...(gitStatus && commitDialogWorkspacePath === workspacePath ? { gitStatus } : {})}
          {...(gitBusy !== undefined && { busy: gitBusy })}
          {...(commitDisabled !== undefined && { disabled: commitDisabled })}
          {...(onCheckoutGitBranch && { onCheckoutBranch: onCheckoutGitBranch })}
          {...(onCreateGitBranch && { onCreateBranch: onCreateGitBranch })}
          onClose={() => {
            setCommitDialogOpen(false);
          }}
          onManageModelAccounts={onManageModelAccounts}
          onSaveModelPreference={onSaveCommitModelPreference!}
          {...(onRefreshGitStatus && {
            onBeforeAction: () => onRefreshGitStatus(true),
          })}
          onSuccess={() => handleCommitSuccess(commitDialogWorkspacePath)}
          {...(onPushSuccess && { onPushSuccess })}
        />
      ) : null}

      <WorkspaceDiffDrawer
        open={changesDrawerOpen}
        loading={changesLoading && !changesDiff}
        refreshing={changesLoading}
        discardBusy={discardBusy}
        {...(changesError && { error: changesError })}
        {...(changesDiff && { diff: changesDiff })}
        {...(changeSelection && { selection: changeSelection })}
        loadFileDiff={loadFileDiff}
        revision={changesRevision}
        onSelectItem={setChangeSelection}
        onDiscardPath={(path) => void handleDiscardChange(path)}
        onDiscardAll={() => void handleDiscardAllChanges()}
        onRefresh={() => void reloadChangesDiff({ manual: true })}
        onClose={closeChangesDrawer}
      />

      {pullConflict && pullConflict.length > 0 ? (
        <GitPullConflictDialog
          conflictFiles={pullConflict}
          busy={resolveConflictBusy}
          onConfirmAgent={() => void handleConfirmResolveConflicts()}
          onDismiss={() => {
            if (!resolveConflictBusy) {
              setPullConflict(undefined);
            }
          }}
        />
      ) : null}
    </div>
  );
}


function WorkspaceGitActionsPopover({ anchor, onClose, label, children }: {
  anchor: HTMLButtonElement;
  onClose: () => void;
  label: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    const update = () => setStyle(composerFloatingStyleForAnchor(anchor, {
      width: 240, minHeight: 120, prefer: "below", align: "end",
    }));
    update();
    const frame = requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    });
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor]);

  useEffect(() => {
    const outside = (event: MouseEvent | FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || panelRef.current?.contains(target) || anchor.contains(target)) return;
      if (target instanceof Element && target.closest(".thread-info-workspace-git-branch-menu")) return;
      onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".thread-info-workspace-git-branch-menu")) return;
      onClose();
      anchor.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={panelRef} className="workspace-git-actions-popover" role="dialog" aria-label={label} style={style}>
      {children}
    </div>,
    document.body,
  );
}
