import { UserFacingErrorText } from "./UserFacingErrorText";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Check,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Loader2,
  RefreshCw,
  Search,
  Tag,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type {
  GitCommitDetailFile,
  GitCommitDetailResult,
  GitCommitRecord,
} from "../shared/ipc";
import { copyTextToClipboard } from "./clipboard";
import { GitGraphRowSvg } from "./GitGraphRowSvg";
import {
  computeGitGraphLayout,
  filterGitGraphCommits,
  resolveGitGraphMetrics,
  type GitGraphDensity,
  type GitGraphTemplateId,
} from "./git-graph-layout";

export const MODAL_PAGE_SIZE = 80;
export const MODAL_PREFETCH_THRESHOLD_ROWS = 24;

export function appendUniqueGitCommits(
  current: readonly GitCommitRecord[],
  incoming: readonly GitCommitRecord[],
): GitCommitRecord[] {
  if (incoming.length === 0) return current as GitCommitRecord[];
  const seen = new Set(current.map((commit) => commit.sha));
  const uniqueIncoming = incoming.filter((commit) => {
    if (seen.has(commit.sha)) return false;
    seen.add(commit.sha);
    return true;
  });
  if (uniqueIncoming.length === 0) return current as GitCommitRecord[];
  return [...current, ...uniqueIncoming];
}

export interface CommitPrefetchCheck {
  lastVirtualIndex: number;
  rowCount: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  hasLoadMoreError: boolean;
  isFiltering: boolean;
  scrollTop: number;
  thresholdRows?: number;
}

export function shouldPrefetchNextCommitPage({
  lastVirtualIndex,
  rowCount,
  hasMore,
  loading,
  loadingMore,
  hasLoadMoreError,
  isFiltering,
  scrollTop,
  thresholdRows = MODAL_PREFETCH_THRESHOLD_ROWS,
}: CommitPrefetchCheck): boolean {
  if (!hasMore || loading || loadingMore || hasLoadMoreError) return false;
  if (rowCount <= 0 || lastVirtualIndex < 0) return false;
  if (isFiltering && scrollTop <= 0) return false;
  return lastVirtualIndex >= rowCount - thresholdRows;
}

export interface WorkspaceGitGraphModalProps {
  open: boolean;
  workspacePath: string;
  workspaceLabel?: string;
  refreshToken?: string;
  initialCommits?: GitCommitRecord[];
  initialSelectedSha?: string;
  onClose: () => void;
}

export type CommitRefBadgeKind = "head" | "branch" | "remote" | "tag" | "decoration";

export interface CommitRefBadge {
  kind: CommitRefBadgeKind;
  label: string;
}

export interface CommitRefBadgeSource {
  isHead?: boolean;
  branches?: readonly string[];
  remoteBranches?: readonly string[];
  tags?: readonly string[];
  decorations?: readonly string[];
}

function dedupe(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (value && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

/** Classify and de-duplicate ref badges for a commit (HEAD first, then branches, remotes, tags). */
export function buildCommitRefBadges(commit: CommitRefBadgeSource): CommitRefBadge[] {
  const branches = dedupe(commit.branches ?? []);
  const remoteBranches = dedupe(commit.remoteBranches ?? []);
  const tags = dedupe(commit.tags ?? []);
  const badges: CommitRefBadge[] = [];
  if (commit.isHead) {
    badges.push({ kind: "head", label: branches[0] ?? "HEAD" });
  }
  const remainingBranches = commit.isHead && branches.length > 0 ? branches.slice(1) : branches;
  for (const label of remainingBranches) badges.push({ kind: "branch", label });
  for (const label of remoteBranches) badges.push({ kind: "remote", label });
  for (const label of tags) badges.push({ kind: "tag", label });
  if (badges.length === 0) {
    for (const label of dedupe(commit.decorations ?? [])) {
      badges.push({ kind: "decoration", label });
    }
  }
  return badges;
}

export function formatCommitTimestamp(iso: string | undefined, fallback: string): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString();
}

export function formatFileStatusLetter(status: GitCommitDetailFile["status"]): string {
  switch (status) {
    case "added":
      return "A";
    case "modified":
      return "M";
    case "deleted":
      return "D";
    case "renamed":
      return "R";
    case "copied":
      return "C";
    default:
      return "?";
  }
}

type Scope = "all" | "current";

function RefBadges({
  badges,
  color,
}: {
  badges: CommitRefBadge[];
  color?: string | undefined;
}) {
  if (badges.length === 0) return null;
  return (
    <span className="git-graph-modal-refs">
      {badges.map((badge, index) => (
        <span
          key={`${badge.kind}-${badge.label}-${index}`}
          className={`git-graph-ref-badge is-${badge.kind}`}
          style={
            badge.kind === "branch" && color
              ? ({ "--ref-color": color } as CSSProperties)
              : undefined
          }
        >
          {badge.kind === "tag" ? <Tag size={11} aria-hidden /> : null}
          {badge.kind === "head" ? <GitBranch size={11} aria-hidden /> : null}
          {badge.label}
        </span>
      ))}
    </span>
  );
}

export function WorkspaceGitGraphModal(props: WorkspaceGitGraphModalProps) {
  const { open, workspacePath, workspaceLabel, refreshToken = "", initialCommits, initialSelectedSha, onClose } = props;
  const { t } = useTranslation();
  const [scope, setScope] = useState<Scope>("all");
  const [templateId, setTemplateId] = useState<GitGraphTemplateId>("metro");
  const [density, setDensity] = useState<GitGraphDensity>("standard");
  const [searchQuery, setSearchQuery] = useState("");
  const [commits, setCommits] = useState<GitCommitRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [loadMoreError, setLoadMoreError] = useState<string | undefined>(undefined);
  const [selectedSha, setSelectedSha] = useState<string | undefined>(undefined);
  const [copiedSha, setCopiedSha] = useState<string | undefined>(undefined);
  const [detail, setDetail] = useState<GitCommitDetailResult | undefined>(undefined);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const fetchedCountRef = useRef(0);
  const detailCacheRef = useRef(new Map<string, GitCommitDetailResult>());
  const wasOpenRef = useRef(false);
  const initialSelectedAppliedRef = useRef(false);
  const initialScrolledRef = useRef(false);

  const templateConfig = useMemo(
    () => resolveGitGraphMetrics(templateId, density),
    [templateId, density],
  );
  const visibleCommits = useMemo(
    () => filterGitGraphCommits(commits, searchQuery),
    [commits, searchQuery],
  );
  const layout = useMemo(() => computeGitGraphLayout(visibleCommits), [visibleCommits]);

  const virtualizer = useVirtualizer({
    count: layout.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => templateConfig.rowHeight,
    overscan: 12,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [templateConfig.rowHeight, virtualizer]);

  const loadPage = useCallback(
    async (skip: number, replace: boolean, all: boolean) => {
      if (!window.eco?.listGitCommits) return;
      if (replace) {
        const requestId = ++requestIdRef.current;
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setLoadMoreError(undefined);
        setLoading(true);
        setError(undefined);
        try {
          const result = await window.eco.listGitCommits({ workspacePath, skip, limit: MODAL_PAGE_SIZE, all });
          if (requestId !== requestIdRef.current) return;
          fetchedCountRef.current = result.commits.length;
          setCommits(result.commits);
          setHasMore(result.hasMore && result.commits.length > 0);
        } catch {
          if (requestId !== requestIdRef.current) return;
          fetchedCountRef.current = 0;
          setError(t("workspaceGit.historyLoadFailed"));
          setCommits([]);
          setHasMore(false);
        } finally {
          if (requestId === requestIdRef.current) setLoading(false);
        }
      } else {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
        setLoadMoreError(undefined);
        const requestId = requestIdRef.current;
        try {
          const result = await window.eco.listGitCommits({ workspacePath, skip, limit: MODAL_PAGE_SIZE, all });
          if (requestId !== requestIdRef.current) return;
          fetchedCountRef.current = skip + result.commits.length;
          setCommits((current) => appendUniqueGitCommits(current, result.commits));
          setHasMore(result.hasMore && result.commits.length > 0);
        } catch {
          if (requestId !== requestIdRef.current) return;
          setLoadMoreError(t("workspaceGit.historyLoadFailed"));
        } finally {
          if (requestId === requestIdRef.current) {
            loadingMoreRef.current = false;
            setLoadingMore(false);
          }
        }
      }
    },
    [t, workspacePath],
  );

  // Open / scope / refresh: seed from initialCommits on first open (all scope), then fetch.
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (justOpened && scope === "all" && initialCommits && initialCommits.length > 0) {
      setCommits(initialCommits);
    }
    void loadPage(0, true, scope === "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scope, refreshToken, workspacePath]);

  useEffect(() => {
    detailCacheRef.current.clear();
  }, [workspacePath, refreshToken]);

  useEffect(() => {
    if (!open) {
      initialSelectedAppliedRef.current = false;
      initialScrolledRef.current = false;
      return;
    }
    if (initialSelectedAppliedRef.current || !initialSelectedSha) return;
    initialSelectedAppliedRef.current = true;
    setSelectedSha(initialSelectedSha);
  }, [open, initialSelectedSha]);

  useEffect(() => {
    if (!open || !initialSelectedSha || initialScrolledRef.current) return;
    if (!scrollRef.current) return;
    const idx = layout.shaToRowIndex.get(initialSelectedSha);
    if (idx !== undefined) {
      initialScrolledRef.current = true;
      virtualizer.scrollToIndex(idx, { align: "center" });
    }
  }, [open, initialSelectedSha, layout.shaToRowIndex, virtualizer]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (selectedSha) {
          setSelectedSha(undefined);
        } else if (document.activeElement === searchInputRef.current) {
          setSearchQuery("");
          searchInputRef.current?.blur();
        } else {
          onClose();
        }
        return;
      }
      if (document.activeElement === searchInputRef.current) return;
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const currentIndex = selectedSha ? layout.shaToRowIndex.get(selectedSha) ?? -1 : -1;
      const nextIndex =
        event.key === "ArrowDown"
          ? Math.min(currentIndex + 1, layout.rows.length - 1)
          : Math.max(currentIndex - 1, 0);
      const row = layout.rows[nextIndex];
      if (!row) return;
      setSelectedSha(row.commit.sha);
      virtualizer.scrollToIndex(nextIndex, { align: "auto" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, selectedSha, layout, onClose, virtualizer]);

  // Seamlessly prefetch the next page before the user reaches the end.
  const virtualItems = virtualizer.getVirtualItems();
  const lastVirtualIndex = virtualItems[virtualItems.length - 1]?.index ?? -1;
  const isFiltering = searchQuery.trim() !== "";

  const maybePrefetchNextPage = useCallback(() => {
    const scrollTop = scrollRef.current?.scrollTop ?? 0;
    if (
      shouldPrefetchNextCommitPage({
        lastVirtualIndex,
        rowCount: layout.rows.length,
        hasMore,
        loading,
        loadingMore: loadingMore || loadingMoreRef.current,
        hasLoadMoreError: loadMoreError !== undefined,
        isFiltering,
        scrollTop,
      })
    ) {
      const nextSkip = fetchedCountRef.current > 0 ? fetchedCountRef.current : commits.length;
      void loadPage(nextSkip, false, scope === "all");
    }
  }, [
    commits.length,
    hasMore,
    isFiltering,
    lastVirtualIndex,
    layout.rows.length,
    loadMoreError,
    loadPage,
    loading,
    loadingMore,
    scope,
  ]);

  useEffect(() => {
    maybePrefetchNextPage();
  }, [maybePrefetchNextPage]);

  // Detail lazy load with session cache.
  useEffect(() => {
    if (!selectedSha) {
      setDetail(undefined);
      setDetailError(false);
      return;
    }
    const cached = detailCacheRef.current.get(selectedSha);
    if (cached) {
      setDetail(cached);
      setDetailLoading(false);
      setDetailError(false);
      return;
    }
    if (!window.eco?.getGitCommitDetail) {
      setDetailError(true);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(false);
    void window.eco
      .getGitCommitDetail({ workspacePath, sha: selectedSha })
      .then((result) => {
        if (cancelled) return;
        detailCacheRef.current.set(selectedSha, result);
        setDetail(result);
        setDetailLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setDetailError(true);
        setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSha, workspacePath]);

  const handleCopySha = useCallback(async (sha: string, event: React.MouseEvent) => {
    event.stopPropagation();
    if (await copyTextToClipboard(sha)) {
      setCopiedSha(sha);
      window.setTimeout(() => setCopiedSha((current) => (current === sha ? undefined : current)), 1500);
    }
  }, []);

  const selectRow = useCallback(
    (sha: string, index: number) => {
      setSelectedSha(sha);
      virtualizer.scrollToIndex(index, { align: "auto" });
    },
    [virtualizer],
  );

  if (!open) return null;

  const countLabel = isFiltering
    ? t("workspaceGit.commitCountFiltered", { matched: visibleCommits.length, count: commits.length })
    : t("workspaceGit.commitCount", { count: commits.length });
  const tailStatusHeight = loadingMore || loadMoreError ? 36 : 0;

  const segmented = (
    options: readonly { value: string; label: string }[],
    value: string,
    onChange: (value: string) => void,
    ariaLabel: string,
  ) => (
    <div className="git-graph-segmented" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? "is-active" : ""}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );

  return createPortal(
    <div className="git-graph-modal-backdrop" onClick={onClose}>
      <div
        className="git-graph-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("workspaceGit.graphModalTitle")}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="git-graph-modal-toolbar">
          <div className="git-graph-modal-title-row">
            <GitCommitHorizontal size={16} aria-hidden />
            <h2 className="git-graph-modal-title">
              {t("workspaceGit.graphModalTitle")}
              {workspaceLabel ? ` · ${workspaceLabel}` : ""}
            </h2>
            <span className="git-graph-modal-count">{countLabel}</span>
          </div>
          <div className="git-graph-modal-controls">
            {segmented(
              [
                { value: "all", label: t("workspaceGit.scopeAll") },
                { value: "current", label: t("workspaceGit.scopeCurrent") },
              ],
              scope,
              (value) => {
                const nextScope = value as Scope;
                if (nextScope !== scope && scrollRef.current) {
                  scrollRef.current.scrollTop = 0;
                }
                setScope(nextScope);
              },
              t("workspaceGit.graphModalTitle"),
            )}
            {segmented(
              [
                { value: "metro", label: t("workspaceGit.templateMetro") },
                { value: "blackarrow", label: t("workspaceGit.templateBlackarrow") },
              ],
              templateId,
              (value) => setTemplateId(value as GitGraphTemplateId),
              t("workspaceGit.graphModalTitle"),
            )}
            {segmented(
              [
                { value: "compact", label: t("workspaceGit.densityCompact") },
                { value: "standard", label: t("workspaceGit.densityStandard") },
                { value: "relaxed", label: t("workspaceGit.densityRelaxed") },
              ],
              density,
              (value) => setDensity(value as GitGraphDensity),
              t("workspaceGit.graphModalTitle"),
            )}
            <div className="git-graph-search-box">
              <Search size={14} aria-hidden />
              <input
                ref={searchInputRef}
                className="git-graph-search-input"
                type="search"
                value={searchQuery}
                placeholder={t("workspaceGit.searchPlaceholder")}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="git-graph-search-clear"
                  aria-label={t("common.close")}
                  onClick={() => setSearchQuery("")}
                >
                  <X size={13} aria-hidden />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className="git-graph-modal-icon-btn"
              aria-label={t("workspaceGit.refreshGraph")}
              title={t("workspaceGit.refreshGraph")}
              onClick={() => void loadPage(0, true, scope === "all")}
            >
              <RefreshCw size={15} aria-hidden />
            </button>
            <button
              type="button"
              className="git-graph-modal-icon-btn"
              aria-label={t("common.close")}
              onClick={onClose}
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>

        <div className="git-graph-modal-body">
          <div className="git-graph-modal-list-wrap">
            {error && commits.length === 0 ? (
              <p className="git-graph-modal-error"><UserFacingErrorText error={error} /></p>
            ) : loading && commits.length === 0 ? (
              <p className="git-graph-modal-loading">
                <Loader2 size={14} className="is-spinning" aria-hidden /> {t("common.loading")}
              </p>
            ) : visibleCommits.length === 0 ? (
              <p className="git-graph-modal-empty">
                {isFiltering ? t("workspaceGit.detailNoMatch") : t("workspaceGit.historyEmpty")}
              </p>
            ) : (
              <div
                ref={scrollRef}
                className="git-graph-modal-scroll"
                style={{ height: "100%", overflowY: "auto" }}
                onScroll={maybePrefetchNextPage}
              >
                <div
                  className="git-graph-modal-virtual"
                  style={{
                    height: virtualizer.getTotalSize() + tailStatusHeight,
                    position: "relative",
                    width: "100%",
                  }}
                >
                  {virtualItems.map((virtualRow) => {
                    const row = layout.rows[virtualRow.index];
                    if (!row) return null;
                    const commit = row.commit;
                    const badges = buildCommitRefBadges(commit);
                    const laneColor = templateConfig.colors[row.colorIndex % templateConfig.colors.length];
                    return (
                      <div
                        key={commit.sha}
                        className={`git-graph-modal-row${selectedSha === commit.sha ? " is-selected" : ""}`}
                        style={{
                          height: templateConfig.rowHeight,
                          transform: `translateY(${virtualRow.start}px)`,
                          position: "absolute",
                          top: 0,
                          left: 0,
                          right: 0,
                        }}
                        onClick={() => setSelectedSha(commit.sha)}
                      >
                        <GitGraphRowSvg row={row} config={templateConfig} totalLanes={layout.maxLanes} />
                        <div className="git-graph-modal-row-main">
                          <RefBadges badges={badges} color={laneColor} />
                          <span className="git-graph-modal-subject">
                            {row.isMergeCommit ? (
                              <GitMerge size={12} aria-label={t("workspaceGit.mergeCommit")} />
                            ) : null}
                            {commit.subject}
                          </span>
                        </div>
                        <div className="git-graph-modal-meta">
                          <button
                            type="button"
                            className="git-graph-modal-sha-btn"
                            title={t("workspaceGit.copySha")}
                            aria-label={t("workspaceGit.copySha")}
                            onClick={(event) => void handleCopySha(commit.sha, event)}
                          >
                            {copiedSha === commit.sha ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                            {commit.shortSha}
                          </button>
                          <span className="git-graph-modal-author">{commit.author}</span>
                          <span className="git-graph-modal-date">{commit.relativeDate}</span>
                        </div>
                      </div>
                    );
                  })}
                  {loadingMore ? (
                    <div
                      className="git-graph-modal-tail-status"
                      style={{
                        height: tailStatusHeight,
                        transform: `translateY(${virtualizer.getTotalSize()}px)`,
                      }}
                    >
                      <Loader2 size={13} className="is-spinning" aria-hidden />
                      <span>{t("common.loading")}</span>
                    </div>
                  ) : loadMoreError ? (
                    <div
                      className="git-graph-modal-tail-status is-error"
                      style={{
                        height: tailStatusHeight,
                        transform: `translateY(${virtualizer.getTotalSize()}px)`,
                      }}
                    >
                      <span><UserFacingErrorText error={loadMoreError} /></span>
                      <button
                        type="button"
                        className="git-graph-modal-retry-btn"
                        onClick={() => {
                          const nextSkip = fetchedCountRef.current > 0 ? fetchedCountRef.current : commits.length;
                          void loadPage(nextSkip, false, scope === "all");
                        }}
                      >
                        {t("common.retry")}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </div>

          {selectedSha ? (
            <aside className="git-graph-detail-pane" aria-label={t("workspaceGit.detailTitle")}>
              <div className="git-graph-detail-header">
                <h3>{t("workspaceGit.detailTitle")}</h3>
                <button
                  type="button"
                  className="git-graph-detail-close"
                  aria-label={t("common.close")}
                  onClick={() => setSelectedSha(undefined)}
                >
                  <X size={15} aria-hidden />
                </button>
              </div>
              {detailLoading ? (
                <p className="git-graph-detail-loading">
                  <Loader2 size={14} className="is-spinning" aria-hidden /> {t("workspaceGit.detailLoading")}
                </p>
              ) : detailError || !detail ? (
                <p className="git-graph-detail-error">{t("workspaceGit.detailLoadFailed")}</p>
              ) : (
                <div className="git-graph-detail-content">
                  <p className="git-graph-detail-subject">{detail.subject}</p>
                  {detail.body ? <pre className="git-graph-detail-body">{detail.body}</pre> : null}
                  <RefBadges badges={buildCommitRefBadges(detail)} />
                  <dl className="git-graph-detail-meta-grid">
                    <div>
                      <dt>SHA</dt>
                      <dd>
                        <button
                          type="button"
                          className="git-graph-modal-sha-btn"
                          title={t("workspaceGit.copySha")}
                          onClick={(event) => void handleCopySha(detail.sha, event)}
                        >
                          {copiedSha === detail.sha ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                          {detail.sha}
                        </button>
                      </dd>
                    </div>
                    <div>
                      <dt>{t("workspaceGit.detailAuthor")}</dt>
                      <dd>
                        {detail.author} &lt;{detail.authorEmail}&gt;
                      </dd>
                    </div>
                    <div>
                      <dt>{t("workspaceGit.detailDate")}</dt>
                      <dd>{formatCommitTimestamp(detail.authoredAt, detail.relativeDate)}</dd>
                    </div>
                    {detail.parents.length > 0 ? (
                      <div>
                        <dt>{t("workspaceGit.detailParents")}</dt>
                        <dd className="git-graph-detail-parents">
                          {detail.parents.map((parent) => {
                            const parentIndex = layout.shaToRowIndex.get(parent);
                            return (
                              <button
                                key={parent}
                                type="button"
                                className="git-graph-detail-parent-chip"
                                disabled={parentIndex === undefined}
                                onClick={() => {
                                  if (parentIndex !== undefined) selectRow(parent, parentIndex);
                                }}
                              >
                                {parent.slice(0, 7)}
                              </button>
                            );
                          })}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  <div className="git-graph-detail-files">
                    <div className="git-graph-detail-files-header">
                      <span>{t("workspaceGit.detailFiles", { count: detail.files.length })}</span>
                      <span className="git-graph-detail-file-stats">
                        <span className="is-additions">+{detail.totalAdditions}</span>{" "}
                        <span className="is-deletions">-{detail.totalDeletions}</span>
                      </span>
                    </div>
                    {detail.files.length === 0 ? (
                      <p className="git-graph-detail-no-files">{t("workspaceGit.detailNoFiles")}</p>
                    ) : (
                      <ul>
                        {detail.files.map((file) => (
                          <li key={`${file.status}-${file.path}`} className="git-graph-detail-file-row">
                            <span className={`git-graph-detail-file-status is-${file.status}`}>
                              {formatFileStatusLetter(file.status)}
                            </span>
                            <span className="git-graph-detail-file-path">
                              {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                            </span>
                            <span className="git-graph-detail-file-stats">
                              {file.binary
                                ? t("workspaceGit.detailBinary")
                                : `+${file.additions} -${file.deletions}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </aside>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
