export type StorageCategoryId =
  | "database"
  | "worktrees"
  | "claudeSessions"
  | "codexHome"
  | "piAgent"
  | "cursorSessions"
  | "antigravityData"
  | "mediaAttachments"
  | "imageLibrary"
  | "browserCaches"
  | "logs"
  | "otherUserData";

export type StorageUnmeteredId = never;

export interface StorageSubEntryUsage {
  name: string;
  bytes: number;
}

export interface StorageCategoryUsage {
  id: StorageCategoryId;
  path: string;
  bytes: number;
  exists: boolean;
  detail?: {
    threadCount?: number;
    fileCount?: number;
    reclaimableBytes?: number;
    worktreeCount?: number;
    trashedCount?: number;
    trashedBytes?: number;
    topEntries?: StorageSubEntryUsage[];
  };
}

export interface StorageUnmeteredItem {
  id: string;
  reason: string;
}

export interface StorageUsageSnapshot {
  totalBytes: number;
  categories: StorageCategoryUsage[];
  unmetered: StorageUnmeteredItem[];
}

export type StorageCleanupOlderThanUnit = "hours" | "days";

export type StorageCleanupAction =
  | "clearLogs"
  | "clearCodexHomeCaches"
  | "clearCodexSessions"
  | "clearClaudeSessions"
  | "clearPiAgent"
  | "clearCursorSessions"
  | "clearAntigravityCaches"
  | "clearAntigravityOrphanSessions"
  | "clearAntigravitySessions"
  | "clearMediaAttachments"
  | "purgeImageLibraryTrash"
  | "clearBrowserCaches"
  | "clearOrphanWorktrees"
  | "clearOldConversations"
  | "clearAllConversations"
  | "vacuumDatabase";

export interface StorageCleanupRequest {
  action: StorageCleanupAction;
  options?: {
    /** Only for clearLogs: delete upstream-*.log older than N days (mtime). */
    olderThanDays?: number;
    /**
     * For clearOldConversations: retention amount (positive).
     * Combined with olderThanUnit; required for that action.
     */
    olderThanValue?: number;
    /** For clearOldConversations: hours or days. Required with olderThanValue. */
    olderThanUnit?: StorageCleanupOlderThanUnit;
    /**
     * For clearClaudeSessions: remove only Eco worktree project dirs with no active Eco session and orphan file-history.
     * For clearCodexSessions: remove only rollout files not linked to any live Eco conversation.
     * For clearPiAgent orphansOnly: remove pi-agent/<threadId> dirs with no matching Eco thread.
     * Full clearPiAgent also deletes Eco threads whose coreKind is pi.
     * For clearCursorSessions orphansOnly: remove ~/.cursor/acp-sessions/<sessionId> dirs not linked to any Eco thread.
     * Full clearCursorSessions also deletes Eco Cursor ACP threads and wipes remaining session dirs.
     * For clearMediaAttachments: true cleans orphan/expired caches only; false also wipes temporary screenshots/uploads/selections.
     */
    orphansOnly?: boolean;
  };
}

export interface StorageCleanupResult {
  ok: boolean;
  freedBytes?: number;
  deletedCount?: number;
  skippedCount?: number;
  skippedThreadIds?: string[];
  errors?: string[];
  message?: string;
}

/** Retained by the main process so progress survives settings navigation. */
export interface StorageCleanupProgress {
  request: StorageCleanupRequest;
  status: "running" | "completed";
  phase: "preparing" | "conversations" | "files" | "compacting";
  processedCount: number;
  totalCount: number;
  deletedCount: number;
  skippedCount: number;
  failedCount: number;
  result?: StorageCleanupResult;
}
