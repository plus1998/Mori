export type ThreadDevelopmentMode = "direct" | "isolated";
export type ThreadWorktreeLifecycle = "creating" | "active" | "archived" | "missing" | "removed" | "error";

export interface WorktreeSnapshot {
  ref: string;
  commit: string;
  head: string;
  indexTree: string;
  workTree: string;
  createdAt: string;
}

export interface ThreadWorktreeRecord {
  snapshot?: WorktreeSnapshot;
  id: string;
  threadId: string;
  workspacePath: string;
  repositoryPath: string;
  worktreePath: string;
  /** Only legacy automatically created branches belong to Mori. Empty for new checkouts. */
  branchName: string;
  lastUsedAt?: string;
  targetBranch: string;
  baseCommit: string;
  state: ThreadWorktreeLifecycle;
  createdAt: string;
  updatedAt: string;
  threadTitle?: string;
  repositoryRoot?: string;
  /** Git administrative directory identifies this checkout across branch switches. */
  gitDirectory?: string;
  gitIdentity?: string;
  /** Empty means detached HEAD. branchName remains the Mori-owned branch only. */
  checkoutBranch?: string;
  lastHeadCommit?: string;
  error?: string;
  /** User acknowledgement applies only to this exact branch tip and target history. */
  confirmedCommit?: string;
  confirmedTargetCommit?: string;
}

export interface ThreadWorkLocation {
  mode: ThreadDevelopmentMode | "needs_choice";
  worktree?: ThreadWorktreeRecord;
  /** The next turn must rebuild context from saved conversation history. */
  contextResetPending?: boolean;
}

export interface ThreadWorktreeStatus {
  exists: boolean;
  workspacePath: string;
  worktreePath: string;
  changedFiles: string[];
  ignoredFiles?: string[];
  protectedIgnoredFiles?: string[];
  dependencyDirs?: string[];
  buildOutputs?: string[];
  canArchive?: boolean;
  canRestore?: boolean;
  canDeleteArchived?: boolean;
  canCleanArtifacts?: boolean;
  shared?: boolean;
  canForceDelete?: boolean;
  location?: ThreadWorkLocation;
  branchExists?: boolean;
  merged?: "git" | "content" | "confirmed" | "unmerged";
  branchCommit?: string;
  ownedBranchCommit?: string;
  targetCommit?: string;
  canClean?: boolean;
  canReattach?: boolean;
  canForget?: boolean;
  canDiscardMissing?: boolean;
  blockingReasons?: string[];
  error?: string;
}

export interface ThreadWorktreeActionRequest {
  threadId: string;
  /** Reject a stale click after another worktree has been selected. */
  worktreeId: string;
  expectedBranchCommit?: string;
  expectedTargetCommit?: string;
  expectedForceReview?: string;
  expectedSnapshot?: string;
  expectedArtifacts?: string[];
  bulk?: boolean;
}

export interface ManagedWorktreeForceReview {
  token: string;
  changedFiles: string[];
  ignoredFiles: string[];
  /** Presentation metadata from the same lstat scan, never used to authorize deletion. */
  entryKinds?: {
    changed: Readonly<Record<string, WorktreeReviewEntryKind>>;
    ignored: Readonly<Record<string, WorktreeReviewEntryKind>>;
  };
  branch: string;
  head: string;
}

export type WorktreeReviewEntryKind = "directory" | "symlink";

export interface ThreadWorkLocationRequest {
  threadId: string;
  choice: "project" | "new_worktree" | "reattach";
  worktreeId?: string;
}

export const defaultWorktreeKeepCount = 15;

export interface ThreadSidebarState {
  pinned: string[];
  archived: string[];
}

export interface SidebarUpdate {
  state: ThreadSidebarState;
  changedThreadId?: string;
  location?: ThreadWorkLocation;
}

export interface WorktreeSettings {
  autoCleanup?: boolean;
  keepCount?: number;
  /** Empty selects the platform-specific Mori data directory. */
  rootPath: string;
}

export interface WorktreeSettingsSnapshot extends WorktreeSettings {
  autoCleanup: boolean;
  keepCount: number;
  defaultRootPath: string;
}

export interface ManagedWorktree extends ThreadWorktreeStatus {
  record: ThreadWorktreeRecord;
  threadTitle: string;
  pinned?: boolean;
  autoCleanupError?: string;
  threadExists: boolean;
  attached: boolean;
  busy: boolean;
}
