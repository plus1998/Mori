import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { resolveCursorAcpSessionsDir } from "@eco/runtime";
import { resolveCodexHomeDir } from "@eco/runtime/codex-config-sync";
import type {
  StorageCleanupAction,
  StorageCleanupOlderThanUnit,
  StorageCleanupProgress,
  StorageCleanupRequest,
  StorageCleanupResult,
} from "../shared/storage-usage";
import { isAntigravityAccountId } from "./antigravity-accounts";
import {
  encodeClaudeProjectDirName,
  isEcoClaudeProjectDirName,
  resolveClaudeFileHistoryDir,
  resolveClaudeProjectsDir,
} from "./claude-session-paths";
import type { ConversationStore } from "./conversation-store";
import { resolveAcpThreadAgentId } from "./resolve-acp-thread-agent-id";
import {
  CODEX_EXTRA_TOP_DIRS,
  collectSafeBrowserCacheDirs,
  MEDIA_ATTACHMENT_TOP_DIRS,
  measureDatabaseBytes,
  measurePathBytes,
} from "./storage-inventory";
import { getUpstreamLogBaseDir } from "./upstream-log";

const UPSTREAM_LOG_NAME = /^upstream-\d{4}-\d{2}-\d{2}\.log$/;
const APP_LOG_FILE_NAME = /\.log(?:\.\d+)?$/u;
/** Safe-to-regenerate directories under CODEX_HOME only. */
const CODEX_HOME_CACHE_DIRS = [
  "eco-pending-spawns",
  "eco-forced-plan-delegations",
  "log",
  "tmp",
  "shell_snapshots",
] as const;
const ANTIGRAVITY_CACHE_FILE_NAME = /^mori-(?:quota|models)-v1-[a-f0-9]{64}\.json$/u;
const ANTIGRAVITY_LOG_FILE_NAME = /\.log(?:\.\d+)?$/u;
const ORPHAN_TEMP_AGE_MS = 24 * 60 * 60 * 1000;
const INTER_DELETE_YIELD_MS = 2;

export interface ThreadDeleteOptions {
  /** True when batch cleanup already pre-deleted this thread's external session. */
  skipAntigravitySessionDelete?: boolean;
  skipCursorSessionDelete?: boolean;
  /** True during bulk cleanup so prompt-image GC runs once at the end of the batch. */
  deferPostDeleteHousekeeping?: boolean;
  /** Allow deleting Mori records whose Antigravity login generation is already retired. */
  allowRetiredAntigravityGeneration?: boolean;
}

export interface BatchExternalPreDeleteResult {
  predeletedAntigravityThreadIds: Set<string>;
  predeletedCursorThreadIds: Set<string>;
  failedThreadErrors: Map<string, string>;
}

export interface StorageCleanupDeps {
  userDataDir: string;
  databasePath: string;
  conversationStore: ConversationStore;
  deleteThreadWithExternalState: (threadId: string, options?: ThreadDeleteOptions) => Promise<void>;
  /** Optional batch accelerator for Antigravity/Cursor external session deletion. */
  prepareBatchDeleteThreads?: (
    threads: readonly CleanupThread[],
  ) => Promise<BatchExternalPreDeleteResult>;
  /** Runs once after a batch conversation deletion completes (e.g. prompt-image GC). */
  runPostBatchHousekeeping?: () => Promise<void>;
  onProgress?: (progress: Omit<StorageCleanupProgress, "request" | "status" | "result">) => void;
  logsDir?: string;
  appLogsDir?: string;
  codexHomeDir?: string;
  claudeProjectsDir?: string;
  claudeFileHistoryDir?: string;
  piAgentDir?: string;
  cursorSessionsDir?: string;
  antigravityAccountsDir?: string;
  worktreesDir?: string;
  isAntigravityAccountBusy?: (accountId: string) => boolean;
  hasActiveAntigravityAccountMutations?: () => boolean;
  onAntigravityAccountCachesCleared?: (accountId: string) => void;
  cleanAntigravityOrphanSessions?: (
    linkedSessionIdsByAccount: ReadonlyMap<string, ReadonlySet<string>>,
    allLinkedSessionIds: ReadonlySet<string>,
  ) => Promise<{ deletedCount: number; errors: string[] }>;
  listLinkedCodexThreadIds?: () => ReadonlySet<string>;
  sweepPromptImages?: (options?: { minAgeMs?: number }) => Promise<{ removed: number }>;
  pruneOrphanImageDisplayArtifacts?: (activeThreadIds: ReadonlySet<string>) => Promise<number>;
  purgeImageLibraryTrash?: () => Promise<{ deletedCount: number; freedBytes: number; errors: string[] }>;
  clearOrphanWorktrees?: () => Promise<{
    deletedCount: number;
    skippedCount: number;
    freedBytes: number;
    errors: string[];
  }>;
}

export async function runStorageCleanup(
  deps: StorageCleanupDeps,
  request: StorageCleanupRequest,
): Promise<StorageCleanupResult> {
  switch (request.action) {
    case "clearLogs":
      return clearLogs(
        deps.logsDir ?? getUpstreamLogBaseDir(),
        request.options?.olderThanDays,
        deps.appLogsDir,
      );
    case "clearCodexHomeCaches":
      return clearCodexHomeCaches(
        deps.codexHomeDir ?? resolveCodexHomeDir(deps.userDataDir),
        await collectAdditionalCodexHomes(deps.userDataDir, deps.codexHomeDir),
      );
    case "clearCodexSessions":
      return clearCodexSessions(deps, request.options?.orphansOnly === true);
    case "clearClaudeSessions":
      return clearClaudeSessions(deps, request.options?.orphansOnly === true);
    case "clearPiAgent":
      return clearPiAgent(deps, request.options?.orphansOnly === true);
    case "clearCursorSessions":
      return clearCursorSessions(deps, request.options?.orphansOnly === true);
    case "clearAntigravityCaches":
      return clearAntigravityCaches(deps);
    case "clearAntigravityOrphanSessions":
      return clearAntigravityOrphanSessions(deps);
    case "clearAntigravitySessions":
      return clearAntigravitySessions(deps);
    case "clearMediaAttachments":
      return clearMediaAttachments(deps, request.options?.orphansOnly === true);
    case "purgeImageLibraryTrash":
      return purgeImageLibraryTrash(deps);
    case "clearBrowserCaches":
      return clearBrowserCaches(deps);
    case "clearOrphanWorktrees":
      return clearOrphanWorktrees(deps);
    case "clearOldConversations":
      return clearOldConversations(deps, request.options?.olderThanValue, request.options?.olderThanUnit);
    case "clearAllConversations":
      return clearAllConversations(deps);
    case "vacuumDatabase":
      return vacuumDatabase(deps);
    default: {
      const _exhaustive: never = request.action;
      throw new Error(`Unknown storage cleanup action: ${String(_exhaustive)}`);
    }
  }
}

export async function clearLogs(
  logsDir: string,
  olderThanDays?: number,
  appLogsDir?: string,
): Promise<StorageCleanupResult> {
  const cutoffMs =
    typeof olderThanDays === "number" && Number.isFinite(olderThanDays) && olderThanDays > 0
      ? Date.now() - olderThanDays * 24 * 60 * 60 * 1000
      : undefined;

  let freedBytes = 0;
  let deletedCount = 0;
  const errors: string[] = [];

  const cleanDir = async (dir: string, matcher: RegExp) => {
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
    for (const name of entries) {
      if (!matcher.test(name)) {
        continue;
      }
      const filePath = path.join(dir, name);
      try {
        const stat = await fs.lstat(filePath);
        if (!stat.isFile()) {
          continue;
        }
        if (cutoffMs !== undefined && stat.mtimeMs >= cutoffMs) {
          continue;
        }
        const size = stat.size;
        await fs.unlink(filePath);
        freedBytes += size;
        deletedCount += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          errors.push(`${name}: ${errorMessage(error)}`);
        }
      }
    }
  };

  await cleanDir(logsDir, UPSTREAM_LOG_NAME);
  if (appLogsDir && path.resolve(appLogsDir) !== path.resolve(logsDir)) {
    await cleanDir(appLogsDir, APP_LOG_FILE_NAME);
  }

  return {
    ok: errors.length === 0,
    freedBytes,
    deletedCount,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

async function collectAdditionalCodexHomes(userDataDir: string, primaryCodexHome?: string): Promise<string[]> {
  const resolvedPrimary = path.resolve(primaryCodexHome ?? resolveCodexHomeDir(userDataDir));
  const homes = new Set<string>();

  const assistantCodex = path.resolve(userDataDir, "mori-assistant", "codex");
  if (assistantCodex !== resolvedPrimary) {
    homes.add(assistantCodex);
  }

  for (const topDir of CODEX_EXTRA_TOP_DIRS) {
    const root = path.resolve(userDataDir, topDir);
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(root, entry.name);
      if (candidate !== resolvedPrimary) {
        homes.add(candidate);
      }
    }
  }
  return [...homes];
}

export async function clearCodexHomeCaches(
  codexHomeDir: string,
  extraCodexHomes: readonly string[] = [],
): Promise<StorageCleanupResult> {
  const allHomes = [...new Set([path.resolve(codexHomeDir), ...extraCodexHomes.map((h) => path.resolve(h))])];
  let freedBytes = 0;
  let deletedCount = 0;
  const errors: string[] = [];

  for (const home of allHomes) {
    for (const name of CODEX_HOME_CACHE_DIRS) {
      const target = path.join(home, name);
      try {
        const measured = await measurePathBytes(target);
        if (!measured.exists) {
          continue;
        }
        await fs.rm(target, { recursive: true, force: true });
        freedBytes += measured.bytes;
        deletedCount += 1;
      } catch (error) {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    freedBytes,
    deletedCount,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

function collectLinkedCodexSessionIds(
  deps: StorageCleanupDeps,
  threads: ReadonlyArray<Pick<CleanupThread, "id" | "coreKind">>,
): Set<string> {
  const keepIds = new Set<string>(deps.listLinkedCodexThreadIds?.() ?? []);
  for (const thread of threads) {
    if (thread.coreKind !== "codex") continue;
    const session = deps.conversationStore.getThreadCoreSession?.(thread.id);
    const externalId = session?.coreKind === "codex" ? session.externalSessionId.trim() : "";
    if (externalId) keepIds.add(externalId);
  }
  return keepIds;
}

async function pruneCodexSessionsUnderDir(
  sessionsDir: string,
  keepCodexIds: ReadonlySet<string>,
): Promise<{ deletedCount: number; errors: string[] }> {
  let deletedCount = 0;
  const errors: string[] = [];
  const keepList = [...keepCodexIds];

  const visit = async (dir: string, isRoot: boolean): Promise<boolean> => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return true;
      }
      errors.push(`${dir}: ${errorMessage(error)}`);
      return false;
    }

    let remainingEntries = 0;
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        remainingEntries += 1;
        continue;
      }
      if (entry.isDirectory()) {
        const emptied = await visit(fullPath, false);
        if (!emptied) remainingEntries += 1;
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) {
        remainingEntries += 1;
        continue;
      }
      const isKept = keepList.some((id) => entry.name.includes(id));
      if (isKept) {
        remainingEntries += 1;
        continue;
      }
      try {
        await fs.unlink(fullPath);
        deletedCount += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          errors.push(`${entry.name}: ${errorMessage(error)}`);
          remainingEntries += 1;
        }
      }
    }

    if (!isRoot && remainingEntries === 0) {
      await fs.rmdir(dir).catch(() => {});
      return true;
    }
    return remainingEntries === 0;
  };

  await visit(sessionsDir, true);
  return { deletedCount, errors };
}

/**
 * Clean Codex rollout `.jsonl` session histories under `CODEX_HOME/sessions/`
 * (and multi-account Codex homes).
 * - orphansOnly: delete rollout files not linked to any live Eco conversation.
 * - full: delete every idle Eco Codex conversation first, then wipe unlinked rollouts & caches.
 */
export async function clearCodexSessions(
  deps: StorageCleanupDeps,
  orphansOnly: boolean,
): Promise<StorageCleanupResult> {
  const primaryCodexHome = path.resolve(deps.codexHomeDir ?? resolveCodexHomeDir(deps.userDataDir));
  const extraHomes = await collectAdditionalCodexHomes(deps.userDataDir, primaryCodexHome);
  const allHomes = [...new Set([primaryCodexHome, ...extraHomes])];

  const measureAllCodexBytes = async () => {
    const totals = await Promise.all(allHomes.map((home) => measurePathBytes(home)));
    return totals.reduce((sum, item) => sum + item.bytes, 0);
  };

  const before = await measureAllCodexBytes();

  if (orphansOnly) {
    const liveThreads = deps.conversationStore.listThreads();
    const keepIds = collectLinkedCodexSessionIds(deps, liveThreads);
    let deletedCount = 0;
    const errors: string[] = [];
    for (const home of allHomes) {
      const res = await pruneCodexSessionsUnderDir(path.join(home, "sessions"), keepIds);
      deletedCount += res.deletedCount;
      errors.push(...res.errors);
    }
    const after = await measureAllCodexBytes();
    return {
      ok: errors.length === 0,
      freedBytes: Math.max(0, before - after),
      deletedCount,
      ...(errors.length > 0 ? { errors } : {}),
    };
  }

  const threadResult = await clearConversationBatch(deps, (thread) => thread.coreKind === "codex");
  const skippedThreadIds = threadResult.skippedThreadIds ?? [];
  const errors = [...(threadResult.errors ?? [])];
  const deletedThreadCount = threadResult.deletedCount ?? 0;

  deps.onProgress?.({
    phase: "files",
    processedCount: 0,
    totalCount: 0,
    deletedCount: deletedThreadCount,
    skippedCount: skippedThreadIds.length,
    failedCount: errors.length,
  });

  const survivingThreads = deps.conversationStore.listCleanupThreads();
  const keepIds = collectLinkedCodexSessionIds(deps, survivingThreads);
  let deletedFileCount = 0;
  for (const home of allHomes) {
    const res = await pruneCodexSessionsUnderDir(path.join(home, "sessions"), keepIds);
    deletedFileCount += res.deletedCount;
    errors.push(...res.errors);
  }
  const cacheResult = await clearCodexHomeCaches(primaryCodexHome, extraHomes);
  if (cacheResult.errors?.length) {
    errors.push(...cacheResult.errors);
  }

  const after = await measureAllCodexBytes();
  const dbFreed = threadResult.freedBytes ?? 0;
  return {
    ok: errors.length === 0 && skippedThreadIds.length === 0,
    freedBytes: Math.max(0, before - after) + dbFreed,
    deletedCount: deletedThreadCount + deletedFileCount + (cacheResult.deletedCount ?? 0),
    ...(skippedThreadIds.length > 0 ? { skippedThreadIds } : {}),
    ...(errors.length > 0 ? { errors } : {}),
    ...(skippedThreadIds.length > 0
      ? {
          message: "Some Codex conversations were skipped because their state changed or they are still active.",
        }
      : {}),
  };
}

/**
 * Claude JSONL under projects/ and file-history/.
 * orphansOnly:
 * - remove Eco worktree project dirs that no active thread still references
 * - remove dead file-history/<sessionId> dirs whose session JSONL no longer exists in any project (including external CLI)
 * Full clear also empties leftover Claude CLI file-history — same confirm path as full wipe.
 */
export async function clearClaudeSessions(
  deps: StorageCleanupDeps,
  orphansOnly: boolean,
): Promise<StorageCleanupResult> {
  const projectsDir = deps.claudeProjectsDir ?? resolveClaudeProjectsDir();
  const fileHistoryDir = deps.claudeFileHistoryDir ?? resolveClaudeFileHistoryDir();

  const beforeProjects = (await measurePathBytes(projectsDir)).bytes;
  const beforeHistory = (await measurePathBytes(fileHistoryDir)).bytes;
  const before = beforeProjects + beforeHistory;

  if (orphansOnly) {
    const keepDirNames = new Set<string>();
    const keepSessionIds = new Set<string>();
    for (const thread of deps.conversationStore.listThreads()) {
      const session = deps.conversationStore.getSdkSession(thread.id);
      if (session?.sessionId) {
        keepSessionIds.add(session.sessionId);
      }
      if (session?.cwd) {
        keepDirNames.add(encodeClaudeProjectDirName(session.cwd));
      }
      if (thread.workspacePath) {
        keepDirNames.add(encodeClaudeProjectDirName(thread.workspacePath));
      }
    }

    let deletedCount = 0;
    const errors: string[] = [];
    let names: string[] = [];
    try {
      names = await fs.readdir(projectsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    for (const name of names) {
      if (!isEcoClaudeProjectDirName(name)) {
        continue;
      }
      if (keepDirNames.has(name)) {
        continue;
      }
      const dirPath = path.join(projectsDir, name);
      try {
        const children = await fs.readdir(dirPath);
        const hasActiveSession = children.some((child) => {
          const base = child.replace(/\.jsonl$/i, "");
          return keepSessionIds.has(base) || keepSessionIds.has(child);
        });
        if (hasActiveSession) {
          continue;
        }
        await fs.rm(dirPath, { recursive: true, force: true });
        deletedCount += 1;
      } catch (error) {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }

    // Collect every surviving session JSONL across all project dirs (including external Claude Code CLI)
    // so we only prune file-history directories whose session no longer exists anywhere.
    const liveProjectSessionIds = new Set<string>(keepSessionIds);
    const remainingProjects = await fs.readdir(projectsDir, { withFileTypes: true }).catch(() => []);
    for (const project of remainingProjects) {
      if (!project.isDirectory()) continue;
      const children = await fs.readdir(path.join(projectsDir, project.name)).catch(() => []);
      for (const child of children) {
        if (child.toLowerCase().endsWith(".jsonl")) {
          liveProjectSessionIds.add(child.slice(0, -".jsonl".length));
        }
      }
    }

    const historyEntries = await fs.readdir(fileHistoryDir, { withFileTypes: true }).catch(() => []);
    for (const entry of historyEntries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (liveProjectSessionIds.has(entry.name)) continue;
      const historyPath = path.join(fileHistoryDir, entry.name);
      try {
        await fs.rm(historyPath, { recursive: true, force: true });
        deletedCount += 1;
      } catch (error) {
        errors.push(`file-history/${entry.name}: ${errorMessage(error)}`);
      }
    }

    const after =
      (await measurePathBytes(projectsDir)).bytes + (await measurePathBytes(fileHistoryDir)).bytes;
    return {
      ok: errors.length === 0,
      freedBytes: Math.max(0, before - after),
      deletedCount,
      ...(errors.length > 0 ? { errors } : {}),
    };
  }

  // Full clear: projects + leftover Claude CLI file-history
  const errors: string[] = [];
  let deletedCount = 0;
  for (const target of [projectsDir, fileHistoryDir]) {
    try {
      const measured = await measurePathBytes(target);
      if (!measured.exists) {
        continue;
      }
      await fs.rm(target, { recursive: true, force: true });
      await fs.mkdir(target, { recursive: true });
      deletedCount += 1;
    } catch (error) {
      errors.push(`${target}: ${errorMessage(error)}`);
    }
  }

  const after = (await measurePathBytes(projectsDir)).bytes + (await measurePathBytes(fileHistoryDir)).bytes;
  return {
    ok: errors.length === 0,
    freedBytes: Math.max(0, before - after),
    deletedCount,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

/**
 * Eco-owned `userData/pi-agent/<threadId>/` (sessions JSONL, skills mounts, auth).
 * orphansOnly: remove thread dirs whose id is not in the conversation DB.
 * Full clear: delete every Eco thread with coreKind=pi (so the chat cannot be reopened),
 * then wipe leftover `pi-agent/` dirs. Running/queued PI threads are skipped.
 */
export async function clearPiAgent(
  deps: StorageCleanupDeps,
  orphansOnly: boolean,
): Promise<StorageCleanupResult> {
  const piAgentDir = deps.piAgentDir ?? path.join(deps.userDataDir, "pi-agent");
  const before = (await measurePathBytes(piAgentDir)).bytes;

  if (orphansOnly) {
    const keepIds = new Set(deps.conversationStore.listThreads().map((thread) => thread.id));
    let deletedCount = 0;
    const errors: string[] = [];
    let names: string[] = [];
    try {
      names = await fs.readdir(piAgentDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    for (const name of names) {
      if (keepIds.has(name)) {
        continue;
      }
      const dirPath = path.join(piAgentDir, name);
      try {
        const stat = await fs.lstat(dirPath);
        if (!stat.isDirectory()) {
          continue;
        }
        await fs.rm(dirPath, { recursive: true, force: true });
        deletedCount += 1;
      } catch (error) {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }

    const after = (await measurePathBytes(piAgentDir)).bytes;
    return {
      ok: errors.length === 0,
      freedBytes: Math.max(0, before - after),
      deletedCount,
      ...(errors.length > 0 ? { errors } : {}),
    };
  }

  const threadResult = await clearConversationBatch(deps, (thread) => thread.coreKind === "pi");
  const skippedThreadIds = threadResult.skippedThreadIds ?? [];
  const errors = threadResult.errors ?? [];
  const deletedThreadCount = threadResult.deletedCount ?? 0;
  // Keep failed deletions and conversations created while the cleanup was running.
  const keepIds = new Set(deps.conversationStore.listCleanupThreads().map((thread) => thread.id));
  deps.onProgress?.({
    phase: "files",
    processedCount: 0,
    totalCount: 0,
    deletedCount: deletedThreadCount,
    skippedCount: skippedThreadIds.length,
    failedCount: errors.length,
  });
  let deletedDirCount = 0;
  let names: string[] = [];
  try {
    names = await fs.readdir(piAgentDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      errors.push(errorMessage(error));
    }
  }

  for (const name of names) {
    if (keepIds.has(name) || deps.conversationStore.getThread(name)) {
      continue;
    }
    const dirPath = path.join(piAgentDir, name);
    try {
      const stat = await fs.lstat(dirPath);
      if (!stat.isDirectory() && !stat.isFile()) {
        continue;
      }
      await fs.rm(dirPath, { recursive: true, force: true });
      deletedDirCount += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }
  }

  const after = (await measurePathBytes(piAgentDir)).bytes;
  return {
    ok: errors.length === 0 && skippedThreadIds.length === 0,
    freedBytes: Math.max(0, before - after) + (threadResult.freedBytes ?? 0),
    deletedCount: deletedThreadCount + deletedDirCount,
    ...(skippedThreadIds.length > 0 ? { skippedThreadIds } : {}),
    ...(errors.length > 0 ? { errors } : {}),
    ...(skippedThreadIds.length > 0
      ? {
          message: "Some PI conversations were skipped because their state changed or they are still active.",
        }
      : {}),
  };
}

function isCursorAcpThread(thread: Pick<CleanupThread, "coreKind" | "acpAgentId">): boolean {
  return thread.coreKind === "acp" && resolveAcpThreadAgentId(thread) === "cursor";
}

function isAntigravityAcpThread(thread: Pick<CleanupThread, "coreKind" | "acpAgentId">): boolean {
  return thread.coreKind === "acp" && resolveAcpThreadAgentId(thread) === "antigravity";
}

function collectLinkedCursorSessionIds(
  deps: StorageCleanupDeps,
  threads: ReadonlyArray<Pick<CleanupThread, "id" | "coreKind" | "acpAgentId">>,
): Set<string> {
  const keepSessionIds = new Set<string>();
  for (const thread of threads) {
    if (!isCursorAcpThread(thread)) {
      continue;
    }
    const session = deps.conversationStore.getThreadCoreSession(thread.id);
    const sessionId = session?.coreKind === "acp" ? session.externalSessionId.trim() : "";
    if (sessionId) {
      keepSessionIds.add(sessionId);
    }
  }
  return keepSessionIds;
}

/**
 * Cursor ACP session directories under `~/.cursor/acp-sessions/<sessionId>/`.
 * orphansOnly: remove session dirs not linked to any existing Eco Cursor ACP thread.
 * Full clear: delete every Eco Cursor ACP thread, then remove remaining unlinked session dirs.
 */
export async function clearCursorSessions(
  deps: StorageCleanupDeps,
  orphansOnly: boolean,
): Promise<StorageCleanupResult> {
  const cursorSessionsDir = deps.cursorSessionsDir ?? resolveCursorAcpSessionsDir();
  const before = (await measurePathBytes(cursorSessionsDir)).bytes;

  if (orphansOnly) {
    const keepSessionIds = collectLinkedCursorSessionIds(deps, deps.conversationStore.listThreads());
    let deletedCount = 0;
    const errors: string[] = [];
    let names: string[] = [];
    try {
      names = await fs.readdir(cursorSessionsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    for (const name of names) {
      if (keepSessionIds.has(name)) {
        continue;
      }
      const dirPath = path.join(cursorSessionsDir, name);
      try {
        const stat = await fs.lstat(dirPath);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          continue;
        }
        await fs.rm(dirPath, { recursive: true, force: true });
        deletedCount += 1;
      } catch (error) {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }

    const after = (await measurePathBytes(cursorSessionsDir)).bytes;
    return {
      ok: errors.length === 0,
      freedBytes: Math.max(0, before - after),
      deletedCount,
      ...(errors.length > 0 ? { errors } : {}),
    };
  }

  const threadResult = await clearConversationBatch(deps, isCursorAcpThread);
  const skippedThreadIds = threadResult.skippedThreadIds ?? [];
  const errors = threadResult.errors ?? [];
  const deletedThreadCount = threadResult.deletedCount ?? 0;
  // Preserve failed/skipped deletions and Cursor chats created while cleanup ran.
  const keepSessionIds = collectLinkedCursorSessionIds(deps, deps.conversationStore.listCleanupThreads());
  deps.onProgress?.({
    phase: "files",
    processedCount: 0,
    totalCount: 0,
    deletedCount: deletedThreadCount,
    skippedCount: skippedThreadIds.length,
    failedCount: errors.length,
  });

  let deletedDirCount = 0;
  let names: string[] = [];
  try {
    names = await fs.readdir(cursorSessionsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      errors.push(errorMessage(error));
    }
  }

  for (const name of names) {
    if (keepSessionIds.has(name)) {
      continue;
    }
    const dirPath = path.join(cursorSessionsDir, name);
    try {
      const stat = await fs.lstat(dirPath);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        continue;
      }
      await fs.rm(dirPath, { recursive: true, force: true });
      deletedDirCount += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }
  }

  const after = (await measurePathBytes(cursorSessionsDir)).bytes;
  return {
    ok: errors.length === 0 && skippedThreadIds.length === 0,
    freedBytes: Math.max(0, before - after) + (threadResult.freedBytes ?? 0),
    deletedCount: deletedThreadCount + deletedDirCount,
    ...(skippedThreadIds.length > 0 ? { skippedThreadIds } : {}),
    ...(errors.length > 0 ? { errors } : {}),
    ...(skippedThreadIds.length > 0
      ? {
          message: "Some Cursor conversations were skipped because their state changed or they are still active.",
        }
      : {}),
  };
}

/**
 * Safe-to-remove files under `userData/antigravity-accounts/`:
 * - interrupted `.deleted-*` account removals (when no account mutation is active)
 * - per-account `.signed-out-*` retired CLI archives
 * - per-account `mori-logs/*.log*` logs
 * - per-account `antigravity-cli/mori-(quota|models)-v1-*.json` caches
 * Active account profiles, OAuth tokens, settings, and live CLI histories stay intact.
 */
export async function clearAntigravityCaches(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  const accountsDir = deps.antigravityAccountsDir ?? path.join(deps.userDataDir, "antigravity-accounts");
  const before = (await measurePathBytes(accountsDir)).bytes;
  let topEntries: string[];
  try {
    topEntries = await fs.readdir(accountsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: true, freedBytes: 0, deletedCount: 0 };
    }
    throw error;
  }

  let deletedCount = 0;
  const errors: string[] = [];
  const hasActiveMutations = deps.hasActiveAntigravityAccountMutations?.() === true;

  for (const name of topEntries) {
    const entryPath = path.join(accountsDir, name);
    if (name.startsWith(".deleted-")) {
      if (hasActiveMutations) {
        continue;
      }
      try {
        const stat = await fs.lstat(entryPath);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          continue;
        }
        await fs.rm(entryPath, { recursive: true, force: true });
        deletedCount += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          errors.push(`${name}: ${errorMessage(error)}`);
        }
      }
      continue;
    }

    if (!isAntigravityAccountId(name)) {
      continue;
    }
    if (deps.isAntigravityAccountBusy?.(name)) {
      continue;
    }

    let accountStat;
    try {
      accountStat = await fs.lstat(entryPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      errors.push(`${name}: ${errorMessage(error)}`);
      continue;
    }
    if (accountStat.isSymbolicLink() || !accountStat.isDirectory()) {
      continue;
    }

    // 1. Retired CLI archives left behind after sign-out.
    try {
      const accountEntries = await fs.readdir(entryPath);
      for (const childName of accountEntries) {
        if (!childName.startsWith(".signed-out-")) {
          continue;
        }
        const signedOutPath = path.join(entryPath, childName);
        try {
          const stat = await fs.lstat(signedOutPath);
          if (stat.isSymbolicLink() || !stat.isDirectory()) {
            continue;
          }
          await fs.rm(signedOutPath, { recursive: true, force: true });
          deletedCount += 1;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            errors.push(`${name}/${childName}: ${errorMessage(error)}`);
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`${name}: ${errorMessage(error)}`);
      }
    }

    // 2. Per-account ACP process logs under mori-logs/.
    const logsDir = path.join(entryPath, "mori-logs");
    try {
      const logEntries = await fs.readdir(logsDir);
      for (const logName of logEntries) {
        if (!ANTIGRAVITY_LOG_FILE_NAME.test(logName)) {
          continue;
        }
        const logPath = path.join(logsDir, logName);
        try {
          const stat = await fs.lstat(logPath);
          if (stat.isSymbolicLink() || !stat.isFile()) {
            continue;
          }
          await fs.unlink(logPath);
          deletedCount += 1;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            errors.push(`${name}/mori-logs/${logName}: ${errorMessage(error)}`);
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`${name}/mori-logs: ${errorMessage(error)}`);
      }
    }

    // 3. Reconstructable model and quota caches under antigravity-cli/.
    const cliDir = path.join(entryPath, "antigravity-cli");
    let clearedCacheForAccount = false;
    try {
      const cliEntries = await fs.readdir(cliDir);
      for (const cacheName of cliEntries) {
        if (!ANTIGRAVITY_CACHE_FILE_NAME.test(cacheName)) {
          continue;
        }
        const cachePath = path.join(cliDir, cacheName);
        try {
          const stat = await fs.lstat(cachePath);
          if (stat.isSymbolicLink() || !stat.isFile()) {
            continue;
          }
          await fs.unlink(cachePath);
          deletedCount += 1;
          clearedCacheForAccount = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            errors.push(`${name}/antigravity-cli/${cacheName}: ${errorMessage(error)}`);
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`${name}/antigravity-cli: ${errorMessage(error)}`);
      }
    }
    if (clearedCacheForAccount) {
      deps.onAntigravityAccountCachesCleared?.(name);
    }
  }

  const after = (await measurePathBytes(accountsDir)).bytes;
  return {
    ok: errors.length === 0,
    freedBytes: Math.max(0, before - after),
    deletedCount,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

/**
 * Clean native Antigravity CLI sessions that are no longer linked to any live
 * Mori conversation (using `agy conversations clean --yes` per idle account).
 */
export async function clearAntigravityOrphanSessions(
  deps: StorageCleanupDeps,
): Promise<StorageCleanupResult> {
  const accountsDir = deps.antigravityAccountsDir ?? path.join(deps.userDataDir, "antigravity-accounts");
  const before = (await measurePathBytes(accountsDir)).bytes;
  if (!deps.cleanAntigravityOrphanSessions) {
    return { ok: true, freedBytes: 0, deletedCount: 0 };
  }

  const linkedByAccount = new Map<string, Set<string>>();
  const allLinked = new Set<string>();
  for (const thread of deps.conversationStore.listThreads()) {
    if (!isAntigravityAcpThread(thread)) continue;
    const session = deps.conversationStore.getThreadCoreSession(thread.id);
    const sessionId = session?.coreKind === "acp" ? session.externalSessionId.trim() : "";
    if (!sessionId) continue;
    allLinked.add(sessionId);
    const accountId = thread.runtimeConfig?.antigravityAccountId?.trim();
    if (accountId) {
      let set = linkedByAccount.get(accountId);
      if (!set) {
        set = new Set<string>();
        linkedByAccount.set(accountId, set);
      }
      set.add(sessionId);
    }
  }

  const res = await deps.cleanAntigravityOrphanSessions(linkedByAccount, allLinked);
  const after = (await measurePathBytes(accountsDir)).bytes;
  return {
    ok: res.errors.length === 0,
    freedBytes: Math.max(0, before - after),
    deletedCount: res.deletedCount,
    ...(res.errors.length > 0 ? { errors: res.errors } : {}),
  };
}

/**
 * Delete every Eco Antigravity ACP thread along with its native CLI session
 * (via batched `agy conversations clean --yes`), keeping account profiles and
 * active sign-ins intact.
 */
export async function clearAntigravitySessions(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  const accountsDir = deps.antigravityAccountsDir ?? path.join(deps.userDataDir, "antigravity-accounts");
  const before = (await measurePathBytes(accountsDir)).bytes;
  const threadResult = await clearConversationBatch(deps, isAntigravityAcpThread);
  const skippedThreadIds = threadResult.skippedThreadIds ?? [];
  const errors = [...(threadResult.errors ?? [])];
  let deletedCount = threadResult.deletedCount ?? 0;

  // Also sweep any leftover orphan native sessions on idle accounts.
  if (deps.cleanAntigravityOrphanSessions && skippedThreadIds.length === 0) {
    const orphanRes = await clearAntigravityOrphanSessions(deps);
    deletedCount += orphanRes.deletedCount ?? 0;
    if (orphanRes.errors?.length) errors.push(...orphanRes.errors);
  }

  const after = (await measurePathBytes(accountsDir)).bytes;
  return {
    ok: errors.length === 0 && skippedThreadIds.length === 0,
    freedBytes: Math.max(0, before - after) + (threadResult.freedBytes ?? 0),
    deletedCount,
    ...(skippedThreadIds.length > 0 ? { skippedThreadIds } : {}),
    ...(errors.length > 0 ? { errors } : {}),
    ...(skippedThreadIds.length > 0
      ? {
          message: "Some Antigravity conversations were skipped because their state changed or they are still active.",
        }
      : {}),
  };
}

async function emptyDirectoryContents(
  dir: string,
  options?: { olderThanMs?: number },
): Promise<{ deletedCount: number; errors: string[] }> {
  let deletedCount = 0;
  const errors: string[] = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { deletedCount, errors };
    }
    throw error;
  }

  const cutoffMs =
    options?.olderThanMs !== undefined ? Date.now() - options.olderThanMs : undefined;

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    try {
      const stat = await fs.lstat(fullPath);
      if (stat.isSymbolicLink()) continue;
      if (cutoffMs !== undefined && stat.mtimeMs >= cutoffMs) continue;
      await fs.rm(fullPath, { recursive: true, force: true });
      deletedCount += 1;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") continue;
      errors.push(`${entry.name}: ${errorMessage(error)}`);
    }
  }
  return { deletedCount, errors };
}

/**
 * Clean conversation media & transient attachments under `userData`:
 * - orphansOnly: run prompt-image CAS GC, remove orphan `prompt-images/messages/<threadId>`
 *   and `image-display/<threadId>` dirs, and remove screenshots/uploads older than 24h.
 * - full: also wipe all `computer-use-screenshots/`, `composer-files/`, `browser-selections/`.
 * Never touches `image-library/` (user-owned generated originals) or live referenced prompt images.
 */
export async function clearMediaAttachments(
  deps: StorageCleanupDeps,
  orphansOnly: boolean,
): Promise<StorageCleanupResult> {
  const mediaPaths = MEDIA_ATTACHMENT_TOP_DIRS.map((name) => path.join(deps.userDataDir, name));
  const measureMedia = async () => {
    const totals = await Promise.all(mediaPaths.map((target) => measurePathBytes(target)));
    return totals.reduce((sum, item) => sum + item.bytes, 0);
  };

  const before = await measureMedia();
  let deletedCount = 0;
  const errors: string[] = [];

  const liveThreads = deps.conversationStore.listThreads();
  const activeThreadIds = new Set(liveThreads.map((thread) => thread.id));
  const hasRunningThread = liveThreads.some(
    (thread) => thread.status === "running" || thread.status === "queued",
  );

  // 1. Prompt-image CAS garbage collection.
  if (deps.sweepPromptImages) {
    try {
      const gc = await deps.sweepPromptImages(
        !orphansOnly && !hasRunningThread ? { minAgeMs: 0 } : undefined,
      );
      deletedCount += gc.removed;
    } catch (error) {
      errors.push(`prompt-images: ${errorMessage(error)}`);
    }
  }

  // 2. Legacy `prompt-images/messages/<threadId>` orphan dirs.
  const promptMessagesDir = path.join(deps.userDataDir, "prompt-images", "messages");
  const promptMessageEntries = await fs.readdir(promptMessagesDir, { withFileTypes: true }).catch(() => []);
  for (const entry of promptMessageEntries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (activeThreadIds.has(entry.name)) continue;
    try {
      await fs.rm(path.join(promptMessagesDir, entry.name), { recursive: true, force: true });
      deletedCount += 1;
    } catch (error) {
      errors.push(`prompt-images/messages/${entry.name}: ${errorMessage(error)}`);
    }
  }

  // 3. Orphan `image-display/<encodedThreadId>` dirs (never touch `personal:*` scopes).
  if (deps.pruneOrphanImageDisplayArtifacts) {
    try {
      deletedCount += await deps.pruneOrphanImageDisplayArtifacts(activeThreadIds);
    } catch (error) {
      errors.push(`image-display: ${errorMessage(error)}`);
    }
  }
  const imageDisplayDir = path.join(deps.userDataDir, "image-display");
  const encodedLiveIds = new Set([...activeThreadIds].map((id) => encodeURIComponent(id)));
  const imageDisplayEntries = await fs.readdir(imageDisplayDir, { withFileTypes: true }).catch(() => []);
  for (const entry of imageDisplayEntries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const decoded = (() => {
      try {
        return decodeURIComponent(entry.name);
      } catch {
        return entry.name;
      }
    })();
    if (decoded.startsWith("personal:") || encodedLiveIds.has(entry.name) || activeThreadIds.has(decoded)) {
      continue;
    }
    try {
      await fs.rm(path.join(imageDisplayDir, entry.name), { recursive: true, force: true });
      deletedCount += 1;
    } catch (error) {
      errors.push(`image-display/${entry.name}: ${errorMessage(error)}`);
    }
  }

  // 4. Transient screenshots, mobile uploads, and browser selections.
  const screenshotRes = await emptyDirectoryContents(
    path.join(deps.userDataDir, "computer-use-screenshots"),
    orphansOnly ? { olderThanMs: ORPHAN_TEMP_AGE_MS } : undefined,
  );
  deletedCount += screenshotRes.deletedCount;
  errors.push(...screenshotRes.errors);

  const composerRes = await emptyDirectoryContents(
    path.join(deps.userDataDir, "composer-files"),
    orphansOnly ? { olderThanMs: ORPHAN_TEMP_AGE_MS } : undefined,
  );
  deletedCount += composerRes.deletedCount;
  errors.push(...composerRes.errors);

  if (!orphansOnly) {
    const selectionsRes = await emptyDirectoryContents(
      path.join(deps.userDataDir, "browser-selections"),
    );
    deletedCount += selectionsRes.deletedCount;
    errors.push(...selectionsRes.errors);
  }

  const after = await measureMedia();
  return {
    ok: errors.length === 0,
    freedBytes: Math.max(0, before - after),
    deletedCount,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

export async function purgeImageLibraryTrash(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  if (!deps.purgeImageLibraryTrash) {
    return { ok: true, freedBytes: 0, deletedCount: 0 };
  }
  const result = await deps.purgeImageLibraryTrash();
  return {
    ok: result.errors.length === 0,
    freedBytes: result.freedBytes,
    deletedCount: result.deletedCount,
    ...(result.errors.length > 0 ? { errors: result.errors } : {}),
  };
}

/**
 * Clean safe-to-rebuild Chromium/Electron caches under `userData` without
 * touching Cookies, Local Storage, IndexedDB, or CloakBrowser binaries.
 */
export async function clearBrowserCaches(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  const cacheDirs = await collectSafeBrowserCacheDirs(deps.userDataDir);
  const measureAll = async () => {
    const totals = await Promise.all(cacheDirs.map((dir) => measurePathBytes(dir)));
    return totals.reduce((sum, item) => sum + item.bytes, 0);
  };
  const before = await measureAll();

  let deletedCount = 0;
  const errors: string[] = [];

  for (const dir of cacheDirs) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      errors.push(`${path.relative(deps.userDataDir, dir)}: ${errorMessage(error)}`);
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      try {
        await fs.rm(fullPath, { recursive: true, force: true });
        deletedCount += 1;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // Skip files actively locked by the live Electron Chromium process on Windows/macOS.
        if (code === "ENOENT" || code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") {
          continue;
        }
        errors.push(`${path.relative(deps.userDataDir, fullPath)}: ${errorMessage(error)}`);
      }
    }
  }

  const after = await measureAll();
  return {
    ok: errors.length === 0,
    freedBytes: Math.max(0, before - after),
    deletedCount,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

export async function clearOrphanWorktrees(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  if (!deps.clearOrphanWorktrees) {
    return { ok: true, freedBytes: 0, deletedCount: 0, skippedCount: 0 };
  }
  const result = await deps.clearOrphanWorktrees();
  return {
    ok: result.errors.length === 0,
    freedBytes: result.freedBytes,
    deletedCount: result.deletedCount,
    ...(result.skippedCount > 0 ? { skippedCount: result.skippedCount } : {}),
    ...(result.errors.length > 0 ? { errors: result.errors } : {}),
  };
}

async function clearOldConversations(
  deps: StorageCleanupDeps,
  olderThanValue: number | undefined,
  olderThanUnit: StorageCleanupOlderThanUnit | undefined,
): Promise<StorageCleanupResult> {
  const cutoffMs = resolveOlderThanCutoffMs(olderThanValue, olderThanUnit);
  if (cutoffMs === undefined) {
    return {
      ok: false,
      errors: ["clearOldConversations requires a positive olderThanValue and olderThanUnit (hours|days)."],
    };
  }

  return clearConversationBatch(deps, (thread) => {
    const updatedAt = Date.parse(thread.updatedAt);
    return Number.isFinite(updatedAt) && updatedAt < cutoffMs;
  });
}

async function clearAllConversations(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  return clearConversationBatch(deps);
}

export type CleanupThread = Pick<
  import("../shared/ipc").ThreadSummary,
  "id" | "status" | "updatedAt" | "coreKind" | "acpAgentId"
>;

async function clearConversationBatch(
  deps: StorageCleanupDeps,
  eligible: (thread: CleanupThread) => boolean = () => true,
): Promise<StorageCleanupResult> {
  // Snapshot only the candidate IDs/metadata, never entire conversation projections.
  const threads = deps.conversationStore.listCleanupThreads().filter(eligible);
  const skippedThreadIds: string[] = [];
  const errors: string[] = [];
  let deletedCount = 0;
  let processedCount = 0;
  const report = () => {
    deps.onProgress?.({
      phase: "conversations",
      totalCount: threads.length,
      processedCount,
      deletedCount,
      skippedCount: skippedThreadIds.length,
      failedCount: errors.length,
    });
  };
  report();

  const dbBefore = (await measureDatabaseBytes(deps.databasePath)).bytes;

  // Pre-delete external ACP sessions (Antigravity / Cursor) in batches for
  // currently idle candidates before walking the local thread deletions.
  let predeletedAntigravity = new Set<string>();
  let predeletedCursor = new Set<string>();
  let batchFailedErrors = new Map<string, string>();
  if (threads.length > 0 && deps.prepareBatchDeleteThreads) {
    const idleCandidates = threads.filter((candidate) => {
      const thread = deps.conversationStore.getThread(candidate.id);
      return Boolean(
        thread &&
          thread.updatedAt === candidate.updatedAt &&
          eligible(thread) &&
          thread.status !== "running" &&
          thread.status !== "queued",
      );
    });
    if (idleCandidates.length > 0) {
      const pre = await deps.prepareBatchDeleteThreads(idleCandidates);
      predeletedAntigravity = pre.predeletedAntigravityThreadIds;
      predeletedCursor = pre.predeletedCursorThreadIds;
      batchFailedErrors = pre.failedThreadErrors;
    }
  }

  for (const candidate of threads) {
    // Yield a minimal timer turn between deletions so IPC, input, timers, and
    // active conversations stay responsive without the old 25ms drag.
    await pause(INTER_DELETE_YIELD_MS);
    const batchError = batchFailedErrors.get(candidate.id);
    if (batchError) {
      errors.push(`${candidate.id}: ${batchError}`);
      processedCount += 1;
      report();
      continue;
    }
    try {
      const thread = deps.conversationStore.getThread(candidate.id);
      if (
        !thread ||
        thread.updatedAt !== candidate.updatedAt ||
        !eligible(thread) ||
        thread.status === "running" ||
        thread.status === "queued"
      ) {
        skippedThreadIds.push(candidate.id);
      } else {
        await deps.deleteThreadWithExternalState(thread.id, {
          skipAntigravitySessionDelete: predeletedAntigravity.has(thread.id),
          skipCursorSessionDelete: predeletedCursor.has(thread.id),
          deferPostDeleteHousekeeping: true,
          allowRetiredAntigravityGeneration: true,
        });
        deletedCount += 1;
      }
    } catch (error) {
      errors.push(`${candidate.id}: ${errorMessage(error)}`);
    }
    processedCount += 1;
    report();
  }

  let freedBytes: number | undefined;
  const hasVacuum = typeof deps.conversationStore.vacuum === "function";
  if (deletedCount > 0 && (deps.runPostBatchHousekeeping || hasVacuum)) {
    deps.onProgress?.({
      phase: "compacting",
      totalCount: threads.length,
      processedCount,
      deletedCount,
      skippedCount: skippedThreadIds.length,
      failedCount: errors.length,
    });
    if (deps.runPostBatchHousekeeping) {
      try {
        await deps.runPostBatchHousekeeping();
      } catch (error) {
        errors.push(`housekeeping: ${errorMessage(error)}`);
      }
    }
    if (hasVacuum) {
      try {
        deps.conversationStore.pruneMaintenanceGarbage?.();
        deps.conversationStore.vacuum();
        const dbAfter = (await measureDatabaseBytes(deps.databasePath)).bytes;
        freedBytes = Math.max(0, dbBefore - dbAfter);
      } catch (error) {
        errors.push(`vacuum: ${errorMessage(error)}`);
      }
    }
  }

  return {
    ok: errors.length === 0 && skippedThreadIds.length === 0,
    deletedCount,
    ...(freedBytes !== undefined ? { freedBytes } : {}),
    ...(skippedThreadIds.length > 0 ? { skippedThreadIds } : {}),
    ...(errors.length > 0 ? { errors } : {}),
  };
}

function resolveOlderThanCutoffMs(
  olderThanValue: number | undefined,
  olderThanUnit: StorageCleanupOlderThanUnit | undefined,
): number | undefined {
  if (
    typeof olderThanValue !== "number" ||
    !Number.isFinite(olderThanValue) ||
    olderThanValue <= 0 ||
    (olderThanUnit !== "hours" && olderThanUnit !== "days")
  ) {
    return undefined;
  }
  const msPerUnit = olderThanUnit === "hours" ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  return Date.now() - olderThanValue * msPerUnit;
}

async function vacuumDatabase(deps: StorageCleanupDeps): Promise<StorageCleanupResult> {
  const beforeTotal = (await measureDatabaseBytes(deps.databasePath)).bytes;
  deps.conversationStore.pruneMaintenanceGarbage?.();
  deps.conversationStore.vacuum();
  const afterTotal = (await measureDatabaseBytes(deps.databasePath)).bytes;
  return {
    ok: true,
    freedBytes: Math.max(0, beforeTotal - afterTotal),
  };
}

export function isStorageCleanupAction(value: unknown): value is StorageCleanupAction {
  return (
    value === "clearLogs" ||
    value === "clearCodexHomeCaches" ||
    value === "clearCodexSessions" ||
    value === "clearClaudeSessions" ||
    value === "clearPiAgent" ||
    value === "clearCursorSessions" ||
    value === "clearAntigravityCaches" ||
    value === "clearAntigravityOrphanSessions" ||
    value === "clearAntigravitySessions" ||
    value === "clearMediaAttachments" ||
    value === "purgeImageLibraryTrash" ||
    value === "clearBrowserCaches" ||
    value === "clearOrphanWorktrees" ||
    value === "clearOldConversations" ||
    value === "clearAllConversations" ||
    value === "vacuumDatabase"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
