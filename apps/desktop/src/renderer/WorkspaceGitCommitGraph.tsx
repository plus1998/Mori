import { UserFacingErrorText } from "./UserFacingErrorText";
import { ChevronDown, Maximize2 } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GitCommitRecord } from "../shared/ipc";
import { GitGraphRowSvg } from "./GitGraphRowSvg";
import { computeGitGraphLayout, resolveGitGraphMetrics } from "./git-graph-layout";

const WorkspaceGitGraphModal = lazy(() =>
  import("./WorkspaceGitGraphModal").then((module) => ({ default: module.WorkspaceGitGraphModal })),
);

export const COMPACT_PAGE_SIZE = 15;
export const MAX_COMPACT_LANES = 4;
const MAX_COMPACT_COMMITS = 150;

export interface WorkspaceGitCommitGraphProps {
  workspacePath: string;
  workspaceLabel?: string;
  refreshToken?: string;
  /** When true, always show graph body (parent card handles collapse). */
  embedded?: boolean;
  /** Optional external control to open expanded modal (e.g. triggered from card headerAction). */
  externalModalOpen?: boolean;
  onExternalModalOpenChange?: (open: boolean) => void;
  /** When provided, delegates modal opening to the parent (so modal stays mounted even when card collapses). */
  onOpenExpandedModal?: (options?: { selectedSha?: string; initialCommits?: GitCommitRecord[] }) => void;
}

export interface CompactRefBadge {
  label: string;
  kind: "head" | "branch" | "tag" | "remote" | "decoration";
}

export interface CompactRefSummary {
  primary?: CompactRefBadge | undefined;
  overflowCount: number;
}

export function pickCompactRefSummary(commit: GitCommitRecord): CompactRefSummary {
  const branches = commit.branches ?? [];
  const remoteBranches = commit.remoteBranches ?? [];
  const tags = commit.tags ?? [];
  const decorations = commit.decorations ?? [];

  let primary: CompactRefBadge | undefined;
  if (commit.isHead && branches.length > 0) {
    primary = { label: branches[0]!, kind: "head" };
  } else if (branches.length > 0) {
    primary = { label: branches[0]!, kind: "branch" };
  } else if (tags.length > 0) {
    primary = { label: tags[0]!, kind: "tag" };
  } else if (remoteBranches.length > 0) {
    primary = { label: remoteBranches[0]!, kind: "remote" };
  } else if (decorations.length > 0) {
    primary = { label: decorations[0]!, kind: "decoration" };
  }

  const usedBranch = primary !== undefined && (primary.kind === "head" || primary.kind === "branch");
  const usedTag = primary?.kind === "tag";
  const overflowCount =
    branches.length - (usedBranch ? 1 : 0) + tags.length - (usedTag ? 1 : 0);
  return { primary, overflowCount: Math.max(0, overflowCount) };
}

export function WorkspaceGitCommitGraph({
  workspacePath,
  workspaceLabel,
  refreshToken = "",
  embedded = false,
  externalModalOpen,
  onExternalModalOpenChange,
  onOpenExpandedModal,
}: WorkspaceGitCommitGraphProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(embedded);
  const [commits, setCommits] = useState<GitCommitRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [internalModalOpen, setInternalModalOpen] = useState(false);
  const [selectedShaForModal, setSelectedShaForModal] = useState<string | undefined>();
  const sentinelRef = useRef<HTMLLIElement>(null);
  const graphBodyRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  const requestIdRef = useRef(0);

  const isControlled = externalModalOpen !== undefined;
  const modalOpen = onOpenExpandedModal ? false : isControlled ? externalModalOpen : internalModalOpen;

  const setModalOpen = useCallback(
    (open: boolean) => {
      if (isControlled) {
        onExternalModalOpenChange?.(open);
      } else {
        setInternalModalOpen(open);
      }
    },
    [isControlled, onExternalModalOpenChange],
  );

  const openModal = useCallback(
    (sha?: string) => {
      if (onOpenExpandedModal) {
        onOpenExpandedModal({
          ...(sha !== undefined && { selectedSha: sha }),
          initialCommits: commits,
        });
        return;
      }
      setSelectedShaForModal(sha);
      setModalOpen(true);
    },
    [commits, onOpenExpandedModal, setModalOpen],
  );

  const compactConfig = useMemo(() => resolveGitGraphMetrics("metro", "compact"), []);
  const layout = useMemo(() => computeGitGraphLayout(commits), [commits]);
  const totalLanes = Math.min(Math.max(layout.maxLanes, 1), MAX_COMPACT_LANES);

  const loadPage = useCallback(
    async (skip: number, replace: boolean) => {
      if (!window.eco?.listGitCommits) {
        return;
      }
      if (!replace && loadingMoreRef.current) {
        return;
      }
      const requestId = replace ? ++requestIdRef.current : requestIdRef.current;
      if (!replace) {
        loadingMoreRef.current = true;
      }
      setLoading(true);
      setError(undefined);
      try {
        const result = await window.eco.listGitCommits({
          workspacePath,
          skip,
          limit: COMPACT_PAGE_SIZE,
          all: true,
        });
        if (requestId !== requestIdRef.current) {
          return;
        }
        setCommits((current) => {
          const next = replace ? result.commits : [...current, ...result.commits];
          return next.slice(0, MAX_COMPACT_COMMITS);
        });
        setHasMore(
          result.hasMore &&
            (replace ? result.commits.length : skip + result.commits.length) < MAX_COMPACT_COMMITS,
        );
      } catch (loadError) {
        if (requestId !== requestIdRef.current) {
          return;
        }
        const message = loadError instanceof Error ? loadError.message : t("workspaceGit.historyLoadFailed");
        setError(message);
        if (replace) {
          setCommits([]);
          setHasMore(false);
        }
      } finally {
        if (!replace) {
          loadingMoreRef.current = false;
        }
        if (requestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [t, workspacePath],
  );

  useEffect(() => {
    if (embedded) {
      setExpanded(true);
    }
  }, [embedded]);

  useEffect(() => {
    setCommits([]);
    setHasMore(false);
    setSelectedShaForModal(undefined);
    setModalOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspacePath]);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    void loadPage(0, true);
  }, [expanded, loadPage, refreshToken]);

  useEffect(() => {
    if (!expanded || !hasMore || loading) {
      return;
    }
    const sentinel = sentinelRef.current;
    const root = graphBodyRef.current;
    if (!sentinel || !root) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadPage(commits.length, false);
        }
      },
      { root, rootMargin: "24px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [commits.length, expanded, hasMore, loadPage, loading]);

  const expandButton = (
    <button
      type="button"
      className="git-graph-expand-btn"
      title={t("workspaceGit.expandGraph")}
      aria-label={t("workspaceGit.expandGraph")}
      onClick={(event) => {
        event.stopPropagation();
        openModal();
      }}
    >
      <Maximize2 size={13} aria-hidden />
    </button>
  );

  const graphBody = (
    <div ref={graphBodyRef} className="thread-info-workspace-git-graph-body">
      {embedded && !onExternalModalOpenChange && !onOpenExpandedModal ? (
        <div className="git-graph-compact-header-row">{expandButton}</div>
      ) : null}
      {error ? <p className="thread-info-workspace-git-graph-error"><UserFacingErrorText error={error} /></p> : null}
      {commits.length === 0 && !loading && !error ? (
        <p className="thread-info-workspace-git-graph-empty">{t("workspaceGit.historyEmpty")}</p>
      ) : (
        <ol className="thread-info-workspace-git-graph-list git-graph-compact-list">
          {layout.rows.map((row) => {
            const commit = row.commit;
            const summary = pickCompactRefSummary(commit);
            return (
              <li key={commit.sha} className="git-graph-compact-row-item">
                <button
                  type="button"
                  className="git-graph-compact-row"
                  title={`${commit.subject}\n${commit.shortSha} · ${commit.author} · ${commit.relativeDate}${
                    commit.tags.length > 0 ? `\nTags: ${commit.tags.join(", ")}` : ""
                  }`}
                  onClick={() => openModal(commit.sha)}
                >
                  <GitGraphRowSvg
                    row={row}
                    config={compactConfig}
                    totalLanes={totalLanes}
                    maxVisibleLanes={MAX_COMPACT_LANES}
                  />
                  <span className="git-graph-compact-subject">{commit.subject}</span>
                  {summary.primary ? (
                    <span className="git-graph-compact-refs">
                      <span className={`git-graph-ref-badge is-${summary.primary.kind}`}>
                        {summary.primary.label}
                      </span>
                      {summary.overflowCount > 0 ? (
                        <span className="git-graph-ref-badge is-overflow">+{summary.overflowCount}</span>
                      ) : null}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
          {hasMore ? (
            <li ref={sentinelRef} className="thread-info-workspace-git-graph-sentinel" aria-hidden>
              {loading ? (
                <span className="thread-info-workspace-git-graph-loading">{t("common.loading")}</span>
              ) : null}
            </li>
          ) : null}
        </ol>
      )}
      {loading && commits.length === 0 ? (
        <p className="thread-info-workspace-git-graph-loading">{t("common.loading")}</p>
      ) : null}
    </div>
  );

  const modal = modalOpen ? (
    <Suspense fallback={null}>
      <WorkspaceGitGraphModal
        open={modalOpen}
        workspacePath={workspacePath}
        {...(workspaceLabel !== undefined && { workspaceLabel })}
        {...(refreshToken !== "" && { refreshToken })}
        initialCommits={commits}
        {...(selectedShaForModal !== undefined && { initialSelectedSha: selectedShaForModal })}
        onClose={() => setModalOpen(false)}
      />
    </Suspense>
  ) : null;

  if (embedded) {
    return (
      <>
        <div className="thread-info-workspace-git-graph is-expanded is-embedded">{graphBody}</div>
        {modal}
      </>
    );
  }

  return (
    <>
      <div
        className={expanded ? "thread-info-workspace-git-graph is-expanded" : "thread-info-workspace-git-graph"}
      >
        <div className="git-graph-compact-header-row">
          <button
            type="button"
            className="thread-info-workspace-git-graph-trigger"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            <span className="thread-info-workspace-git-graph-title">{t("workspaceGit.graph")}</span>
            <ChevronDown
              size={13}
              className={
                expanded ? "thread-info-workspace-git-chevron open" : "thread-info-workspace-git-chevron"
              }
              aria-hidden
            />
          </button>
          {expandButton}
        </div>
        {expanded ? graphBody : null}
      </div>
      {modal}
    </>
  );
}
