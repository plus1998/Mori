import type { WorktreeReviewEntryKind } from "../shared/thread-worktree";

interface PathFile {
  kind: "file" | "symlink";
  name: string;
  path: string;
}

export interface WorktreeReviewFolder {
  kind: "directory";
  name: string;
  path: string;
  /** Number of exact preview entries at or below this node (inferred folders aren't entries). */
  entries: number;
  selfEntries: number;
  folders: Map<string, WorktreeReviewFolder>;
  files: Map<string, PathFile>;
}

export type WorktreeReviewPath = PathFile | WorktreeReviewFolder;
export const WORKTREE_REVIEW_PAGE_SIZE = 48;

function folder(name: string, path: string): WorktreeReviewFolder {
  return { kind: "directory", name, path, entries: 0, selfEntries: 0, folders: new Map(), files: new Map() };
}

/** A projection of the reviewed strings only: opening a branch never reads a directory. */
export function groupWorktreeReviewPaths(paths: readonly string[],
  kinds?: Readonly<Record<string, WorktreeReviewEntryKind>>): WorktreeReviewFolder {
  const root = folder("", "");
  const kindOf = (path: string) => kinds && Object.hasOwn(kinds, path) ? kinds[path] : undefined;

  for (const raw of paths) {
    const relative = raw.replace(/\/$/u, "");
    const parts = relative.split("/");
    const type = kindOf(relative);
    let parent = root;
    root.entries++;
    if (parts.some(part => !part || part === "." || part === "..")) {
      // Defensive legacy display only. Never reinterpret a non-relative entry.
      root.files.set(raw, { kind: type === "symlink" ? type : "file", name: raw, path: raw });
      continue;
    }
    let prefix = "";
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]!;
      prefix = prefix ? `${prefix}/${name}` : name;
      const leaf = i === parts.length - 1;
      if (!leaf && kindOf(prefix) === "symlink") {
        // In a contradictory old/mocked listing, show the reported path as
        // text under the last safe parent, not as children of a link.
        parent.files.set(raw, { kind: "file", name: parts.slice(i).join("/"), path: raw });
        break;
      }
      if (leaf && (type === "symlink" || (type !== "directory" && !raw.endsWith("/")))) {
        parent.files.set(raw, { kind: type === "symlink" ? type : "file", name, path: raw });
        break;
      }
      let child = parent.folders.get(name);
      if (!child) {
        child = folder(name, prefix);
        parent.folders.set(name, child);
      }
      child.entries++;
      if (leaf) child.selfEntries++;
      parent = child;
    }
  }
  return root;
}

export function sortWorktreeReviewLevel(folder: WorktreeReviewFolder, compare: (a: string, b: string) => number):
  WorktreeReviewPath[] {
  const byName = (a: WorktreeReviewPath, b: WorktreeReviewPath) => compare(a.name, b.name);
  return [...[...folder.folders.values()].sort(byName), ...[...folder.files.values()].sort(byName)];
}

export function displayWorktreeReviewPath(path: string): string {
  return path.replace(/[\r\n\t]/g, char => ({ "\r": "\\r", "\n": "\\n", "\t": "\\t" })[char] ?? char);
}
