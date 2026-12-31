import { UserFacingErrorText } from "./UserFacingErrorText";
import { Archive, ArchiveRestore, Brush, ChevronDown, Copy, Ellipsis, FolderOpen, GitBranch, LoaderCircle, MessageCirclePlus, RefreshCw, Trash2 } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type {
  ManagedWorktree,
  ManagedWorktreeForceReview,
  ThreadWorkLocation,
  ThreadWorktreeRecord,
  WorktreeSettingsSnapshot,
} from "../shared/thread-worktree";
import { Switch } from "./components/Switch";
import "./worktree-settings.css";
import { WorktreeReviewPaths } from "./WorktreeReviewPaths";

interface Props {
  onOpenThread: (threadId: string) => void;
  onNewThread: (record: ThreadWorktreeRecord) => Promise<void>;
  onLocationChange: (threadId: string, location: ThreadWorkLocation) => void;
}

type BulkAction = "cleanup" | "archive" | "artifacts";
type Action = BulkAction | "restore" | "delete_archived" | "confirm" | "forget" | "force" | "discard_missing";
type Confirmation = {
  item: ManagedWorktree;
  action: Action;
  phase: "reviewing" | "ready" | "submitting" | "error" | "unavailable";
  review?: ManagedWorktreeForceReview;
  error?: string;
};

type BulkCleanupState = {
  action: BulkAction;
  processed?: number;
  items: ManagedWorktree[];
  submitting: boolean;
  error?: string | undefined;
};

const actionText = {
  archive: { title: "worktrees.archive", hint: "worktrees.archiveHint", accept: "worktrees.archive", done: "worktrees.archiveDone" },
  restore: { title: "worktrees.restore", hint: "worktrees.restoreHint", accept: "worktrees.restore", done: "worktrees.restoreDone" },
  delete_archived: { title: "worktrees.deleteArchivedTitle", hint: "worktrees.deleteArchivedHint", accept: "worktrees.deleteArchivedAction", done: "worktrees.deleteArchivedDone" },
  artifacts: { title: "worktrees.artifacts", hint: "worktrees.artifactsHint", accept: "worktrees.artifacts", done: "worktrees.artifactsDone" },
  cleanup: { title: "worktrees.cleanup", hint: "worktrees.cleanupHint", accept: "worktrees.cleanupAction", done: "worktrees.cleanupDone" },
  confirm: { title: "worktrees.confirmMerged", hint: "worktrees.confirmHint", accept: "worktrees.confirmAction", done: "worktrees.confirmDone" },
  forget: { title: "worktrees.forget", hint: "worktrees.forgetHint", accept: "worktrees.forgetDoneAction", done: "worktrees.forgetDone" },
  discard_missing: { title: "worktrees.discardMissingTitle", hint: "worktrees.discardMissingHint", accept: "worktrees.discardMissingAction", done: "worktrees.discardMissingDone" },
  force: { title: "worktrees.forceDialogTitle", hint: "worktrees.forceHint", accept: "worktrees.forceAction", done: "worktrees.forceDone" },
} as const;

function FileList({ label, paths }: { label: string; paths: string[] }) {
  const [open, setOpen] = useState(false);
  if (!paths.length) return null;
  return (
    <details className="worktrees-file-list" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{label} <span>{paths.length}</span></summary>
      {open ? (
        <textarea aria-label={label} readOnly rows={Math.min(8, paths.length)}
          value={paths.map(file => file.replace(/[\r\n]/g, char => char === "\r" ? "\\r" : "\\n")).join("\n")} />
      ) : null}
    </details>
  );
}

function projectPath(item: ManagedWorktree): string {
  return item.record.repositoryRoot ?? item.record.workspacePath;
}

function displayWorktreePath(worktreePath: string, defaultRoot?: string): string {
  // Shorten only the user's own home directory; the tooltip and copy action still use the full path.
  const home = defaultRoot?.match(/^((?:\/(?:Users|home)\/[^/]+)|(?:[A-Z]:[\\/]Users[\\/][^\\/]+))(?=[\\/]|$)/i)?.[1];
  if (!home || !worktreePath.startsWith(home) || !/[\\/]/.test(worktreePath.charAt(home.length))) return worktreePath;
  return "~" + worktreePath.slice(home.length);
}

function RowIconButton({ label, children, onClick, disabled, danger, expanded, controls }: {
  label: string;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  danger?: boolean;
  expanded?: boolean;
  controls?: string;
}) {
  return (
    <button type="button" className={"worktrees-icon-button worktrees-row-icon" + (danger ? " is-danger" : "")}
      aria-label={label} aria-expanded={expanded} aria-controls={controls} data-tooltip={label}
      disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

function displayError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "");
}

function errorHelp(message: string): string {
  if (/原项目目录不存在|rev-parse|not a git repository|cannot change to|不匹配|Git 身份/i.test(message))
    return "worktrees.helpRepository";
  if (/锁定|运行中|请先结束|工作树仍有打开|locked|busy/i.test(message))
    return "worktrees.helpBusy";
  return "worktrees.helpRefresh";
}

function deleteAction(item: ManagedWorktree): "force" | "cleanup" | "forget" | "discard_missing" | "delete_archived" | undefined {
  if (item.busy) return undefined;
  if (item.canForget) return "forget";
  if (item.canDiscardMissing) return "discard_missing";
  if (item.canDeleteArchived) return "delete_archived";
  if (item.error) return undefined;
  if (item.canClean) return "cleanup";
  return item.canForceDelete ? "force" : undefined;
}

function isBulkCleanable(item: ManagedWorktree): boolean {
  return !item.shared && !item.busy && !item.error && Boolean(item.canClean || item.canForget);
}

function outputs(item: ManagedWorktree) {
  return [...(item.dependencyDirs ?? []), ...(item.buildOutputs ?? [])];
}

function actionRequest(item: ManagedWorktree) {
  return {
    threadId: item.record.threadId,
    worktreeId: item.record.id,
    ...(item.branchCommit ? { expectedBranchCommit: item.branchCommit } : {}),
    ...(item.targetCommit ? { expectedTargetCommit: item.targetCommit } : {}),
    ...(item.record.snapshot ? { expectedSnapshot: item.record.snapshot.commit } : {}),
    expectedArtifacts: outputs(item),
  };
}

function bulkItemReasonKey(item: ManagedWorktree): string {
  if (item.canForget) return "worktrees.rowMissing";
  if (item.merged === "content") return "worktrees.contentMerged";
  if (item.merged === "confirmed") return "worktrees.confirmed";
  return "worktrees.merged";
}

function rowStatus(item: ManagedWorktree): { key: string; tone: "good" | "neutral" | "warn" } {
  if (item.busy) return { key: "worktrees.rowBusy", tone: "neutral" };
  if (item.canRestore) return { key: "worktrees.state.archived", tone: "neutral" };
  if (item.canForget || item.canDiscardMissing) return { key: "worktrees.rowMissing", tone: "neutral" };
  if (item.error || !item.exists) return { key: "worktrees.rowNeedsAttention", tone: "warn" };
  if (item.canClean) return { key: "worktrees.rowReady", tone: "good" };
  if (item.merged === "unmerged") return { key: "worktrees.rowUnmerged", tone: "neutral" };
  return { key: "worktrees.rowBlocked", tone: "warn" };
}

function WorktreeConfirmationDialog({ state, onCancel, onAccept, onRetry }: {
  state: Confirmation;
  onCancel: () => void;
  onAccept: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const { item, action, phase, review, error } = state;
  const texts = actionText[action];

  // Native top layer provides background inertness and confines keyboard focus.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancelButton.current?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    if (phase === "reviewing" || phase === "error" || phase === "unavailable")
      cancelButton.current?.focus({ preventScroll: true });
  }, [phase]);

  return createPortal(
    <dialog ref={dialog} className="worktrees-dialog" role={action === "force" || action === "discard_missing" || action === "delete_archived" ? "alertdialog" : undefined}
      aria-labelledby={titleId} aria-describedby={descriptionId}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); if (phase !== "submitting") onCancel(); }}>
      <header className="worktrees-dialog-header">
        <h2 id={titleId}>{t(texts.title)}</h2>
        <p className="worktrees-dialog-name">{item.threadTitle}</p>
      </header>
      <div className="worktrees-dialog-body">
        <p id={descriptionId}>{t(texts.hint, {
          commit: item.branchCommit?.slice(0, 12),
          branch: item.record.targetBranch,
        })}</p>
        {action === "archive" ? <FileList label={t("worktrees.changedList")} paths={item.changedFiles} /> : null}
        {action === "archive" || action === "artifacts" || action === "cleanup"
          ? <FileList label={t("worktrees.outputs")} paths={outputs(item)} /> : null}
        {phase === "reviewing" || phase === "submitting" ? (
          <div className="worktrees-dialog-status" role="status">
            <LoaderCircle size={16} className="thread-worktree-spinner" aria-hidden />
            {t(phase === "reviewing" ? "worktrees.reviewing" : "worktrees.submitting")}
          </div>
        ) : null}
        {phase === "unavailable" && error ? (
          <div className="worktrees-dialog-status" role="status"><UserFacingErrorText error={error} /></div>
        ) : null}
        {phase === "error" && error ? (
          <div className="worktrees-dialog-error" role="alert">
            <strong>{t(action === "force" ? "worktrees.forceReviewFailed" : "worktrees.actionFailed")}</strong>
            <p><UserFacingErrorText error={error} /></p>
            <p>{t(action === "force" ? "worktrees.reviewRetryHint" : errorHelp(error))}</p>
          </div>
        ) : null}
        {action === "force" && phase === "ready" && review ? (
          <div className="worktrees-dialog-review">
            <p>{t("worktrees.forceCounts", { changed: review.changedFiles.length, ignored: review.ignoredFiles.length })}</p>
            <p className="worktrees-dialog-preserved">{t("worktrees.forceBranch", {
              branch: review.branch, commit: review.head.slice(0, 12),
            })}</p>
            <WorktreeReviewPaths key={review.token + ":changed"} label={t("worktrees.reviewChanged")}
              paths={review.changedFiles} kinds={review.entryKinds?.changed} />
            <WorktreeReviewPaths key={review.token + ":ignored"} label={t("worktrees.reviewIgnored")}
              paths={review.ignoredFiles} kinds={review.entryKinds?.ignored} />
          </div>
        ) : null}
      </div>
      <footer className="worktrees-dialog-footer">
        <button type="button" ref={cancelButton} className="settings-secondary-button"
          disabled={phase === "submitting"} onClick={onCancel}>
          {t(phase === "unavailable" || (phase === "error" && action !== "force") ? "worktrees.backToList" : "common.cancel")}
        </button>
        {phase === "unavailable" || (phase === "error" && action !== "force") ? null : phase === "error" && action === "force" ? (
          <button type="button" className="settings-secondary-button" onClick={onRetry}>{t("worktrees.reviewAgain")}</button>
        ) : (
          <button type="button" className={action === "force" || action === "discard_missing" || action === "delete_archived" ? "worktrees-dialog-accept is-danger" : "worktrees-dialog-accept"}
            disabled={phase !== "ready"} onClick={onAccept}>{t(texts.accept)}</button>
        )}
      </footer>
    </dialog>,
    document.body,
  );
}

function WorktreeBulkCleanupDialog({
  state,
  onCancel,
  onAccept,
}: {
  state: BulkCleanupState;
  onCancel: () => void;
  onAccept: (selected: ManagedWorktree[]) => void;
}) {
  const { t } = useTranslation();
  const [excluded, setExcluded] = useState(new Set<string>());
  const selected = state.items.filter(item => !excluded.has(item.record.id));
  const action = state.action;
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancelButton.current?.focus({ preventScroll: true });
    return () => element.close();
  }, []);

  return createPortal(
    <dialog
      ref={dialog}
      className="worktrees-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!state.submitting) onCancel();
      }}
    >
      <header className="worktrees-dialog-header">
        <h2 id={titleId}>{t(action === "cleanup" ? "worktrees.bulkCleanTitle" : actionText[action].title)}</h2>
      </header>
      <div className="worktrees-dialog-body">
        <p id={descriptionId}>{t(action === "cleanup" ? "worktrees.bulkCleanHint" : actionText[action].hint)}</p>
        {state.submitting ? (
          <div className="worktrees-dialog-status" role="status">
            <LoaderCircle size={16} className="thread-worktree-spinner" aria-hidden />
            {t("worktrees.submitting")} {state.processed ?? 0} / {selected.length}
          </div>
        ) : null}
        {state.error ? (
          <div className="worktrees-dialog-error" role="alert">
            <p><UserFacingErrorText error={state.error} /></p>
          </div>
        ) : null}
        <ul className="worktrees-bulk-list">
          {state.items.map((item) => (
            <li key={item.record.id}>
              <label>
                <input type="checkbox" disabled={state.submitting} checked={!excluded.has(item.record.id)}
                  onChange={event => {
                    const next = new Set(excluded);
                    if (event.target.checked) next.delete(item.record.id);
                    else next.add(item.record.id);
                    setExcluded(next);
                  }} />
                <strong>{item.threadTitle}</strong>
              </label>
              <span>{action === "cleanup" ? t(bulkItemReasonKey(item))
                : action === "archive" ? t("worktrees.changesCount", { count: item.changedFiles.length })
                : t("worktrees.outputsCount", { count: outputs(item).length })}</span>
              <code title={item.record.worktreePath}>{projectPath(item)} · {(item.record.checkoutBranch ?? item.record.branchName) || "detached HEAD"}</code>
              {action === "archive" ? <FileList label={t("worktrees.changedList")} paths={item.changedFiles} /> : null}
              <FileList label={t("worktrees.outputs")} paths={outputs(item)} />
            </li>
          ))}
        </ul>
      </div>
      <footer className="worktrees-dialog-footer">
        <button
          type="button"
          ref={cancelButton}
          className="settings-secondary-button"
          disabled={state.submitting}
          onClick={onCancel}
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="worktrees-dialog-accept"
          disabled={state.submitting || selected.length === 0}
          onClick={() => onAccept(selected)}
        >
          {t(action === "archive" ? "worktrees.bulkArchive" : "worktrees.bulkCleanAction", { count: selected.length })}
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}

export function WorktreeSettingsPanel({ onOpenThread, onNewThread, onLocationChange }: Props) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<WorktreeSettingsSnapshot>();
  const [rootPath, setRootPath] = useState("");
  const [keepCount, setKeepCount] = useState("");
  const validCount = Number.isSafeInteger(Number(keepCount)) && Number(keepCount) >= 1;
  const [items, setItems] = useState<ManagedWorktree[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [detailId, setDetailId] = useState<string>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [bulkCleanup, setBulkCleanup] = useState<BulkCleanupState>();
  const listGeneration = useRef(0);
  const dialogGeneration = useRef(0);
  const actionInFlight = useRef(false);
  const focusRefreshPending = useRef(false);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | undefined>(undefined);

  useEffect(() => () => { ++dialogGeneration.current; }, []);

  // Finder/terminal changes are external to the renderer. Re-read Git when the user returns.
  useEffect(() => {
    if (busy || confirmation || bulkCleanup) return;
    const onReturn = () => {
      const api = window.eco;
      if (!api?.listManagedWorktrees || document.visibilityState === "hidden" || focusRefreshPending.current) return;
      focusRefreshPending.current = true;
      const generation = ++listGeneration.current;
      void api.listManagedWorktrees().then(next => {
        if (generation === listGeneration.current) setItems(next);
      }, caught => {
        if (generation === listGeneration.current) setError(displayError(caught));
      }).finally(() => { focusRefreshPending.current = false; });
    };
    // Location notifications update individual chats. Refresh the full Git list once at the end of a pass.
    const unsubscribe = window.eco?.onThreadSidebarChanged?.(update => {
      if (!update.changedThreadId) onReturn();
    });
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      unsubscribe?.();
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      ++listGeneration.current;
    };
  }, [busy, confirmation, bulkCleanup]);

  useEffect(() => {
    let active = true;
    const api = window.eco;
    if (!api?.getWorktreeSettings || !api.listManagedWorktrees) {
      setError(t("worktrees.unavailable"));
      setBusy(false);
      return;
    }
    void Promise.allSettled([
      api.getWorktreeSettings().then((nextSettings) => {
        if (!active) return;
        setSettings(nextSettings);
        setRootPath(nextSettings.rootPath);
        setKeepCount(String(nextSettings.keepCount));
      }),
      api.listManagedWorktrees().then((nextItems) => {
        if (active) setItems(nextItems);
      }),
    ]).then((results) => {
      if (!active) return;
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length) setError(failures.map((result) => displayError(result.reason)).join("\n"));
      setBusy(false);
    });
    return () => { active = false; };
  }, [t]);

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    ++listGeneration.current;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await operation();
    } catch (caught) {
      setError(displayError(caught));
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    const api = window.eco;
    if (!api?.listManagedWorktrees) throw new Error(t("worktrees.unavailable"));
    setItems(await api.listManagedWorktrees());
  }

  async function saveSettings(change: "root" | "count" | "toggle") {
    const api = window.eco;
    if (!api?.saveWorktreeSettings) throw new Error(t("worktrees.unavailable"));
    if (!settings) throw new Error(t("worktrees.unavailable"));
    const next = await api.saveWorktreeSettings({
      rootPath: change === "root" ? rootPath : settings.rootPath,
      keepCount: change === "count" ? Number(keepCount) : settings.keepCount,
      autoCleanup: change === "toggle" ? !settings.autoCleanup : settings.autoCleanup,
    });
    setSettings(next);
    if (change === "root") setRootPath(next.rootPath);
    if (change === "count") setKeepCount(String(next.keepCount));
    setNotice(t(change === "root" ? "worktrees.rootSaved" : "worktrees.policySaved"));
  }

  async function startChat(item: ManagedWorktree) {
    const api = window.eco;
    if (!api) throw new Error(t("worktrees.unavailable"));
    const latest = (await api.listManagedWorktrees()).find(candidate => candidate.record.id === item.record.id);
    if (!latest?.exists || latest.error || latest.record.state !== "active")
      throw new Error(latest?.error || t("worktrees.unavailableWorktree"));
    await onNewThread(latest.record);
  }

  function closeConfirmation(recoverFocus = true) {
    ++dialogGeneration.current; // Ignore a review that completes after the dialog is dismissed.
    setConfirmation(undefined);
    const element = trigger.current;
    trigger.current = undefined;
    if (recoverFocus) requestAnimationFrame(() => {
      if (element?.isConnected && !element.matches(":disabled")) element.focus();
      else refreshButton.current?.focus();
    });
  }

  async function recheckForceAvailability(item: ManagedWorktree, generation: number): Promise<ManagedWorktree | undefined> {
    const api = window.eco;
    if (!api?.listManagedWorktrees) throw new Error(t("worktrees.unavailable"));
    const latest = await api.listManagedWorktrees();
    if (generation !== dialogGeneration.current) return undefined;
    setItems(latest);
    const candidate = latest.find(row => row.record.id === item.record.id);
    if (candidate && deleteAction(candidate) === "force") return candidate;

    const key = candidate && deleteAction(candidate) === "cleanup"
      ? "worktrees.forceNowNormal" : "worktrees.forceNowBlocked";
    setConfirmation({ item: candidate ?? item, action: "force", phase: "unavailable", error: t(key) });
    return undefined;
  }

  async function reviewForceDelete(item: ManagedWorktree) {
    const generation = ++dialogGeneration.current;
    setConfirmation({ item, action: "force", phase: "reviewing" });
    try {
      const api = window.eco;
      if (!api?.prepareManagedWorktreeForceDelete) throw new Error(t("worktrees.unavailable"));
      const latest = await recheckForceAvailability(item, generation);
      if (!latest) return;
      const review = await api.prepareManagedWorktreeForceDelete({
        threadId: latest.record.threadId, worktreeId: latest.record.id,
      });
      if (generation !== dialogGeneration.current) return;
      const reviewedItem = await recheckForceAvailability(latest, generation);
      if (reviewedItem)
        setConfirmation({ item: reviewedItem, action: "force", phase: "ready", review });
    } catch (caught) {
      if (generation === dialogGeneration.current) {
        setConfirmation({ item, action: "force", phase: "error", error: displayError(caught) });
        // A concurrent update can have made this an ordinary deletion or a hard block.
        await recheckForceAvailability(item, generation).catch(() => undefined);
      }
    }
  }

  useEffect(() => {
    if (confirmation?.action !== "force" || confirmation.phase !== "ready") return;
    const onReturn = () => {
      if (document.visibilityState !== "hidden") void reviewForceDelete(confirmation.item);
    };
    window.addEventListener("focus", onReturn, { once: true });
    return () => window.removeEventListener("focus", onReturn);
  }, [confirmation]);

  function requestConfirmation(item: ManagedWorktree, action: Action, element: HTMLElement) {
    trigger.current = element;
    ++listGeneration.current;
    if (action === "force") void reviewForceDelete(item);
    else setConfirmation({ item, action, phase: "ready" });
  }

  async function executeConfirmation() {
    if (confirmation?.phase !== "ready" || actionInFlight.current) return;
    const { item, action, review } = confirmation;
    if (action === "force" && !review) return;
    actionInFlight.current = true;
    const generation = ++dialogGeneration.current;
    const request = {
      ...actionRequest(item),
      ...(review ? { expectedForceReview: review.token } : {}),
    };
    setConfirmation({ item, action, phase: "submitting" });
    setNotice(undefined);
    setError(undefined);
    try {
      const api = window.eco;
      if (!api) throw new Error(t("worktrees.unavailable"));
      if (action === "force" && !await recheckForceAvailability(item, generation)) return;
      const result = action === "force" ? await api.forceDeleteManagedWorktree(request)
        : action === "archive" ? await api.archiveManagedWorktree(request)
        : action === "restore" ? await api.restoreManagedWorktree(request)
        : action === "delete_archived" ? await api.deleteArchivedManagedWorktree(request)
        : action === "artifacts" ? await api.cleanManagedWorktreeArtifacts(request)
        : action === "cleanup" ? await api.cleanupManagedWorktree(request)
        : action === "forget" ? await api.forgetManagedWorktree(request)
        : action === "discard_missing" ? await api.discardMissingManagedWorktree(request)
        : await api.confirmManagedWorktreeMerged(request);
      if (generation !== dialogGeneration.current) return;
      if (result.location && item.attached) onLocationChange(item.record.threadId, result.location);
      setNotice(t(actionText[action].done));
      try { await refresh(); }
      catch (caught) { setError(displayError(caught)); }
      if (generation === dialogGeneration.current) closeConfirmation();
    } catch (caught) {
      if (generation === dialogGeneration.current) {
        // Never reuse the old review token on failure. Retrying only requests a new preview.
        setConfirmation({ item, action, phase: "error", error: displayError(caught) });
        if (action === "force") await recheckForceAvailability(item, generation).catch(() => undefined);
      }
    } finally {
      actionInFlight.current = false;
    }
  }

  async function executeBulkCleanup(selected: ManagedWorktree[]) {
    if (!bulkCleanup || bulkCleanup.submitting || actionInFlight.current) return;
    const api = window.eco;
    if (!api) {
      setBulkCleanup({ ...bulkCleanup, error: t("worktrees.unavailable") });
      return;
    }
    actionInFlight.current = true;
    setBulkCleanup({ ...bulkCleanup, submitting: true, error: undefined });
    setNotice(undefined);
    setError(undefined);
    let done = 0;
    const failures: string[] = [];
    try {
      const action = bulkCleanup.action;
      for (const item of selected) {
        const request = { ...actionRequest(item), bulk: true };
        try {
          const result = action === "archive" ? await api.archiveManagedWorktree(request)
            : action === "artifacts" ? await api.cleanManagedWorktreeArtifacts(request)
            : item.canForget ? await api.forgetManagedWorktree(request)
            : await api.cleanupManagedWorktree(request);
          if (result.location && item.attached) onLocationChange(item.record.threadId, result.location);
          done += 1;
        } catch (caught) {
          failures.push(`${item.threadTitle}: ${displayError(caught)}`);
        }
        setBulkCleanup({ ...bulkCleanup, submitting: true, processed: done + failures.length });
      }
      await refresh().catch((caught) => setError(displayError(caught)));
      setBulkCleanup(undefined);
      if (failures.length === 0) {
        setNotice(t(action === "cleanup" ? "worktrees.bulkCleanDone" : "worktrees.bulkDone", { count: done }));
      } else {
        setError(`${t("worktrees.bulkPartial", { count: done, done, failed: failures.length })} ${failures.join("；")}`);
      }
    } finally {
      actionInFlight.current = false;
    }
  }

  const bulkCleanableItems = items.filter(isBulkCleanable);
  const archivable = items.filter(item => item.canArchive && !item.busy && !item.error);
  const withArtifacts = items.filter(item => item.canCleanArtifacts && !item.busy && !item.error);

  const groups = new Map<string, [ManagedWorktree, ...ManagedWorktree[]]>();
  for (const item of items) {
    const key = item.record.repositoryPath || projectPath(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }

  return (
    <div className="worktrees-settings-panel">
      <header className="settings-page-header">
        <h1>{t("worktrees.title")}</h1>
        <p className="worktrees-subtitle">{t("worktrees.pageSubtitle")}</p>
      </header>
      {notice ? <p className="worktrees-notice" role="status">{notice}</p> : null}
      {error ? (
        <div className="worktrees-global-error" role="alert">
          <p>{t(errorHelp(error))}</p>
          <details><summary>{t("worktrees.technicalDetails")}</summary><p><UserFacingErrorText error={error} /></p></details>
        </div>
      ) : null}

      <section className="settings-section worktrees-setup" aria-labelledby="worktrees-setup-title">
        <div className="settings-section-head">
          <h2 className="settings-section-label" id="worktrees-setup-title">{t("worktrees.creationAndCleanup")}</h2>
        </div>
        <div className="worktrees-setting-row">
          <div className="worktrees-setting-copy">
            <label htmlFor="worktrees-root">{t("worktrees.root")}</label>
            <p id="worktrees-root-hint">{t("worktrees.rootHint")}</p>
          </div>
          <div className="worktrees-root-input">
            <input type="text" id="worktrees-root" spellCheck={false} value={rootPath}
              placeholder={settings ? displayWorktreePath(settings.defaultRootPath, settings.defaultRootPath) : undefined}
              title={rootPath || settings?.defaultRootPath} disabled={busy} aria-describedby="worktrees-root-hint"
              onChange={event => setRootPath(event.target.value)} />
            {settings && rootPath !== settings.rootPath ? (
              <button type="button" className="settings-secondary-button" disabled={busy} onClick={() => void run(() => saveSettings("root"))}>
                {t("common.save")}
              </button>
            ) : null}
          </div>
        </div>
        {settings ? <>
          <div className="worktrees-setting-row">
            <div className="worktrees-setting-copy">
              <span id="worktrees-auto-label">{t("worktrees.autoCleanup")}</span>
              <p id="worktrees-auto-hint">{t("worktrees.autoHint")}</p>
            </div>
            <Switch aria-labelledby="worktrees-auto-label" aria-describedby="worktrees-auto-hint"
              checked={settings.autoCleanup} disabled={busy} onCheckedChange={() => void run(() => saveSettings("toggle"))} />
          </div>
          <div className="worktrees-setting-row">
            <div className="worktrees-setting-copy">
              <label htmlFor="worktrees-keep">{t("worktrees.keepCount")}</label>
              <p>{t("worktrees.keepHint")}</p>
            </div>
            <div className="worktrees-root-input worktrees-retention-input">
              <input id="worktrees-keep" type="number" min="1" step="1" value={keepCount} aria-invalid={!validCount}
                disabled={busy || !settings.autoCleanup} onChange={event => setKeepCount(event.target.value)} />
              {settings.autoCleanup && keepCount !== String(settings.keepCount) ? (
                <button type="button" className="settings-secondary-button" disabled={busy || !validCount}
                  onClick={() => void run(() => saveSettings("count"))}>{t("common.save")}</button>
              ) : null}
            </div>
          </div>
        </> : null}
        <div className="worktrees-setting-row">
          <div className="worktrees-setting-copy">
            <span>{t("worktrees.confirmBeforeDeleting")}</span>
          </div>
          <span className="worktrees-setting-value">{t("worktrees.alwaysAsk")}</span>
        </div>
      </section>

      <section className="settings-section worktrees-managed" aria-busy={busy}>
        <div className="settings-section-head">
          <h2 className="settings-section-label">{t("worktrees.managed")}</h2>
          <div className="worktrees-section-actions">
            {withArtifacts.length > 0 ? (
              <button type="button" className="settings-secondary-button worktrees-bulk-clean-button" disabled={busy}
                onClick={() => setBulkCleanup({ action: "artifacts", items: withArtifacts, submitting: false })}>
                <Brush size={14} aria-hidden /> {t("worktrees.bulkArtifacts", { count: withArtifacts.length })}
              </button>
            ) : null}
            {archivable.length > 0 ? (
              <button type="button" className="settings-secondary-button worktrees-bulk-clean-button" disabled={busy}
                onClick={() => setBulkCleanup({ action: "archive", items: archivable, submitting: false })}>
                <Archive size={14} aria-hidden /> {t("worktrees.bulkArchive", { count: archivable.length })}
              </button>
            ) : null}
            {bulkCleanableItems.length > 0 ? (
              <button
                type="button"
                className="settings-secondary-button worktrees-bulk-clean-button"
                disabled={busy}
                onClick={() => setBulkCleanup({ action: "cleanup", items: bulkCleanableItems, submitting: false })}
              >
                <Trash2 size={14} aria-hidden />
                {t("worktrees.bulkCleanButton", { count: bulkCleanableItems.length })}
              </button>
            ) : null}
            <button type="button" ref={refreshButton} className="worktrees-icon-button"
              disabled={busy} aria-label={t("worktrees.refresh")} data-tooltip={t("worktrees.refresh")} onClick={() => void run(refresh)}>
              {busy ? <LoaderCircle size={16} className="thread-worktree-spinner" /> : <RefreshCw size={16} />}
            </button>
          </div>
        </div>
        {busy && !settings ? <p role="status">{t("worktrees.loading")}</p> : null}
        {!busy && !error && items.length === 0 ? (
          <div className="worktrees-empty">
            <GitBranch size={24} aria-hidden />
            <strong>{t("worktrees.empty")}</strong>
            <p>{t("worktrees.emptyHint")}</p>
          </div>
        ) : null}

        {[...groups].map(([key, group]) => {
          const root = projectPath(group[0]);
          return (
            <details className="worktrees-project" key={key} open>
              <summary>
                <span className="worktrees-project-copy" title={root}>
                  {root.split(/[\\/]/).filter(Boolean).at(-1) ?? root}
                </span>
                <span className="worktrees-count">{t(group.length === 1 ? "worktrees.singleCount" : "worktrees.count", { count: group.length })}</span>
                <ChevronDown size={16} className="worktrees-project-chevron" aria-hidden />
              </summary>
              {group.map(item => {
                const { record } = item;
                const status = rowStatus(item);
                const showDetails = detailId === record.id;
                const rowAction = deleteAction(item);
                const rowActionLabel = rowAction === "force" ? "worktrees.forceDelete"
                  : rowAction === "forget" ? "worktrees.forget"
                  : rowAction === "discard_missing" ? "worktrees.discardMissing"
                  : rowAction === "delete_archived" ? "worktrees.deleteArchived"
                  : "worktrees.rowClean";
                const detailsRegion = "mori-worktree-details-" + record.id;
                return (
                  <article className="worktrees-entry" key={record.id}>
                    <div className="worktrees-entry-row">
                      <div className="worktrees-entry-identity">
                        <strong title={item.threadTitle}>{item.threadTitle}</strong>
                        <code className="worktrees-entry-path" title={record.worktreePath}>
                          {displayWorktreePath(record.worktreePath, settings?.defaultRootPath)}
                        </code>
                      </div>
                      <div className="worktrees-row-actions">
                        {item.pinned ? <span className="worktrees-status neutral">{t("worktrees.pinned")}</span> : null}
                        {status.tone !== "good" ? (
                          <span className={"worktrees-status " + status.tone}>{t(status.key)}</span>
                        ) : null}
                        {item.canArchive || item.canRestore ? (
                          <RowIconButton label={t(item.canRestore ? "worktrees.restore" : "worktrees.archive")}
                            disabled={busy || item.busy}
                            onClick={event => requestConfirmation(item, item.canRestore ? "restore" : "archive", event.currentTarget)}>
                            {item.canRestore ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                          </RowIconButton>
                        ) : null}
                        {item.exists && !item.error ? (
                          <RowIconButton label={t("worktrees.newChat")} disabled={busy}
                            onClick={() => void run(() => startChat(item))}>
                            <MessageCirclePlus size={16} aria-hidden />
                          </RowIconButton>
                        ) : null}
                        <RowIconButton label={t("worktrees.viewDetails")} expanded={showDetails}
                          {...(showDetails ? { controls: detailsRegion } : {})}
                          onClick={() => setDetailId(showDetails ? undefined : record.id)}>
                          <Ellipsis size={17} aria-hidden />
                        </RowIconButton>
                        {rowAction ? (
                          <RowIconButton label={t(rowActionLabel)} danger={rowAction === "force" || rowAction === "discard_missing" || rowAction === "delete_archived"}
                            disabled={busy || item.busy} onClick={event => requestConfirmation(item, rowAction, event.currentTarget)}>
                            <Trash2 size={16} aria-hidden />
                          </RowIconButton>
                        ) : null}
                      </div>
                    </div>
                    {showDetails ? (
                      <section className="worktrees-entry-details" id={detailsRegion} aria-label={t("worktrees.details")}>
                        {item.error ? (
                          <div className="worktrees-entry-issue">
                            <p>{t(errorHelp(item.error))}</p>
                            <details><summary>{t("worktrees.technicalDetails")}</summary><p><UserFacingErrorText error={item.error} /></p></details>
                          </div>
                        ) : null}
                        <dl>
                          <dt>{t("worktrees.rowPath")}</dt>
                          <dd><code>{record.worktreePath}</code></dd>
                          <dt>{t("worktrees.branch")}</dt>
                          <dd><code>{record.checkoutBranch === "" ? "detached HEAD" : record.checkoutBranch ?? record.branchName}</code></dd>
                          <dt>{t("worktrees.target")}</dt><dd><code>{record.targetBranch}</code></dd>
                        </dl>
                        {item.blockingReasons?.some(reason => reason !== item.error) ? (
                          <ul className="worktrees-blocking-reasons">
                            {[...new Set(item.blockingReasons)].filter(reason => reason !== item.error)
                              .map(reason => <li key={reason}>{reason}</li>)}
                          </ul>
                        ) : null}
                        <FileList label={t("worktrees.changedList")} paths={item.changedFiles} />
                        <FileList label={t("worktrees.protectedIgnoredList")} paths={item.protectedIgnoredFiles ?? item.ignoredFiles ?? []} />
                        <FileList label={t("worktrees.outputs")} paths={outputs(item)} />
                        {item.autoCleanupError ? <p className="worktrees-entry-issue">{t("worktrees.autoFailed")} <UserFacingErrorText error={item.autoCleanupError} /></p> : null}
                        {item.shared ? <p>{t("worktrees.shared")}</p> : null}
                        {record.snapshot ? <p>{t("worktrees.snapshot")} · {new Date(record.snapshot.createdAt).toLocaleString()} · <code>{record.snapshot.commit.slice(0, 12)}</code></p> : null}
                        <div className="worktrees-entry-actions">
                          {item.canCleanArtifacts ? (
                            <button type="button" className="settings-secondary-button" disabled={busy || item.busy}
                              onClick={event => requestConfirmation(item, "artifacts", event.currentTarget)}>
                              {t("worktrees.artifacts")}
                            </button>
                          ) : null}
                          {item.threadExists ? (
                            <button type="button" className="settings-secondary-button" onClick={() => onOpenThread(record.threadId)}>
                              {t("worktrees.openChat")}
                            </button>
                          ) : null}
                          <button type="button" className="settings-secondary-button" disabled={busy || !item.exists}
                            onClick={() => void run(async () => {
                              if (!window.eco) throw new Error(t("worktrees.unavailable"));
                              await window.eco.openWorkspaceInFileManager(record.worktreePath);
                            })}>
                            <FolderOpen size={14} aria-hidden /> {t("worktrees.openFolder")}
                          </button>
                          <button type="button" className="settings-secondary-button" disabled={busy}
                            onClick={() => void run(async () => {
                              await navigator.clipboard.writeText(record.worktreePath);
                              setNotice(t("worktrees.copied"));
                            })}>
                            <Copy size={14} aria-hidden /> {t("worktrees.copyPath")}
                          </button>
                          {item.merged === "unmerged" && item.branchCommit && item.targetCommit && !item.error ? (
                            <button type="button" className="settings-secondary-button" disabled={busy || item.busy}
                              onClick={event => requestConfirmation(item, "confirm", event.currentTarget)}>
                              {t("worktrees.confirmMerged")}
                            </button>
                          ) : null}
                        </div>
                      </section>
                    ) : null}
                  </article>
                );
              })}
            </details>
          );
        })}
      </section>

      {confirmation ? (
        <WorktreeConfirmationDialog state={confirmation}
          onCancel={() => { if (!actionInFlight.current) closeConfirmation(); }}
          onAccept={() => void executeConfirmation()}
          onRetry={() => void reviewForceDelete(confirmation.item)} />
      ) : null}
      {bulkCleanup ? (
        <WorktreeBulkCleanupDialog
          state={bulkCleanup}
          onCancel={() => setBulkCleanup(undefined)}
          onAccept={selected => void executeBulkCleanup(selected)}
        />
      ) : null}
    </div>
  );
}
