import { ChevronDown, ChevronLeft, ChevronRight, File, FolderClosed, FolderOpen, Link2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WorktreeReviewEntryKind } from "../shared/thread-worktree";
import {
  displayWorktreeReviewPath,
  groupWorktreeReviewPaths,
  sortWorktreeReviewLevel,
  WORKTREE_REVIEW_PAGE_SIZE,
  type WorktreeReviewFolder,
} from "./worktree-review-paths";

type Formatting = { compare: Intl.Collator["compare"]; number: Intl.NumberFormat["format"] };

export function WorktreeReviewPaths({ label, paths, kinds }: {
  label: string;
  paths: readonly string[];
  kinds?: Readonly<Record<string, WorktreeReviewEntryKind>> | undefined;
}) {
  const { i18n } = useTranslation();
  const labelId = useId();
  const root = useMemo(() => groupWorktreeReviewPaths(paths, kinds), [paths, kinds]);
  const { compare, number } = useMemo(() => ({
    compare: new Intl.Collator(i18n.language, { numeric: true }).compare,
    number: new Intl.NumberFormat(i18n.language).format,
  }), [i18n.language]);
  return (
    <section className="worktrees-review-paths" aria-labelledby={labelId}>
      <h3 id={labelId}>{label}<span>{number(paths.length)}</span></h3>
      {paths.length ? <WorktreeReviewLevel folder={root} compare={compare} number={number} /> : null}
    </section>
  );
}

function WorktreeReviewLevel({ folder, compare, number }: { folder: WorktreeReviewFolder } & Formatting) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const rows = useMemo(() => sortWorktreeReviewLevel(folder, compare), [folder, compare]);
  const lastPage = Math.max(0, Math.ceil(rows.length / WORKTREE_REVIEW_PAGE_SIZE) - 1);
  const visiblePage = Math.min(page, lastPage);
  const start = visiblePage * WORKTREE_REVIEW_PAGE_SIZE;
  const end = Math.min(start + WORKTREE_REVIEW_PAGE_SIZE, rows.length);
  const list = useRef<HTMLUListElement>(null);
  const changedPage = useRef(false);
  useEffect(() => {
    if (changedPage.current) list.current?.firstElementChild?.scrollIntoView({ block: "nearest" });
    changedPage.current = false;
  }, [visiblePage]);
  const move = (delta: number) => {
    changedPage.current = true;
    setPage(Math.max(0, Math.min(lastPage, visiblePage + delta)));
  };
  return <>
    <ul ref={list} className="worktrees-review-level">
      {rows.slice(start, end).map(row => row.kind === "directory"
        ? <WorktreeReviewDirectory key={"directory:" + row.path} folder={row} compare={compare} number={number} />
        : <li key={row.path} className="worktrees-review-node" data-kind={row.kind}>
            <span className="worktrees-review-row" title={displayWorktreeReviewPath(row.path)}>
              {row.kind === "symlink" ? <Link2 size={14} aria-hidden /> : <File size={14} aria-hidden />}
              <span className="worktrees-review-path-name">{displayWorktreeReviewPath(row.name)}</span>
            </span>
          </li>)}
    </ul>
    {rows.length > WORKTREE_REVIEW_PAGE_SIZE ? (
      <div className="worktrees-review-page">
        <span role="status">{t("worktrees.reviewPage", { start: number(start + 1), end: number(end), total: number(rows.length) })}</span>
        <button type="button" aria-label={t("worktrees.reviewPrevious")} title={t("worktrees.reviewPrevious")}
          onClick={() => move(-1)} disabled={visiblePage === 0}><ChevronLeft size={14} aria-hidden /></button>
        <button type="button" aria-label={t("worktrees.reviewNext")} title={t("worktrees.reviewNext")}
          onClick={() => move(1)} disabled={end === rows.length}><ChevronRight size={14} aria-hidden /></button>
      </div>
    ) : null}
  </>;
}

function WorktreeReviewDirectory({ folder, compare, number }: { folder: WorktreeReviewFolder } & Formatting) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const title = displayWorktreeReviewPath(folder.path) + "/";
  const name = displayWorktreeReviewPath(folder.name);
  const expandable = Boolean(folder.folders.size || folder.files.size);
  const children = folder.entries - folder.selfEntries;
  return <li className="worktrees-review-node" data-kind="directory">
    {expandable ? (
      <button type="button" className="worktrees-review-row worktrees-review-disclosure" title={title}
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)}>
        {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
        {open ? <FolderOpen size={15} aria-hidden /> : <FolderClosed size={15} aria-hidden />}
        <span className="worktrees-review-path-name">{name}</span>
        <span className="worktrees-review-count" aria-hidden>{number(children)}</span>
      </button>
    ) : (
      <span className="worktrees-review-row" title={title}>
        <FolderClosed size={15} aria-hidden />
        <span className="worktrees-review-path-name">{name}</span>
      </span>
    )}
    {open ? <div className="worktrees-review-children" id={id}>
      <WorktreeReviewLevel folder={folder} compare={compare} number={number} />
    </div> : null}
  </li>;
}
