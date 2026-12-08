import fs from "node:fs/promises";
import path from "node:path";
import { resolveCursorAcpSessionsDir } from "@eco/runtime";
import { resolveCodexHomeDir } from "@eco/runtime/codex-config-sync";
import type {
  StorageCategoryId,
  StorageCategoryUsage,
  StorageSubEntryUsage,
  StorageUsageSnapshot,
} from "../shared/storage-usage";
import { resolveClaudeFileHistoryDir, resolveClaudeProjectsDir } from "./claude-session-paths";
import { getUpstreamLogBaseDir } from "./upstream-log";

/** Top-level userData directories holding conversation media and transient attachments. */
export const MEDIA_ATTACHMENT_TOP_DIRS = [
  "prompt-images",
  "image-display",
  "computer-use-screenshots",
  "composer-files",
  "browser-selections",
] as const;

/** Safe-to-rebuild Chromium/Electron cache directories (never includes Cookies/LocalStorage/IndexedDB). */
export const CHROMIUM_SAFE_CACHE_DIR_NAMES = [
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GraphiteDawnCache",
  "ShaderCache",
  "GrShaderCache",
  "Crashpad",
] as const;

/** Nested Chromium cache subpaths inside a profile or partition directory. */
export const CHROMIUM_PROFILE_SAFE_CACHE_SUBPATHS = [
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GraphiteDawnCache",
  "ShaderCache",
  "GrShaderCache",
  path.join("Service Worker", "CacheStorage"),
  path.join("Service Worker", "ScriptCache"),
] as const;

/** Top-level userData directories owned by Electron/browser caches, profiles, or bundled browsers. */
export const BROWSER_STORAGE_TOP_DIRS = [
  ...CHROMIUM_SAFE_CACHE_DIR_NAMES,
  "Partitions",
  "Service Worker",
  "blob_storage",
  "WebStorage",
  "account-browser-profiles",
  "browsers",
  "external-browser-profiles",
  "ab",
] as const;

/** Top-level userData directories owned by Codex multi-account/terminal profiles besides primary CODEX_HOME. */
export const CODEX_EXTRA_TOP_DIRS = ["codex-accounts", "codex-terminal"] as const;

export interface StorageInventoryPaths {
  userDataDir: string;
  databasePath: string;
  /** Override for tests; default from getUpstreamLogBaseDir(). */
  logsDir?: string;
  /** Optional Electron app logs directory (e.g. `app.getPath("logs")`). */
  appLogsDir?: string;
  /** Override for tests; default resolveCodexHomeDir(userDataDir). */
  codexHomeDir?: string;
  /** Override for tests; `~/.claude/projects`. */
  claudeProjectsDir?: string;
  /** Override for tests; `~/.claude/file-history`. */
  claudeFileHistoryDir?: string;
  /** Override for tests; `userData/pi-agent`. */
  piAgentDir?: string;
  /** Override for tests; `~/.cursor/acp-sessions`. */
  cursorSessionsDir?: string;
  /** Override for tests; `userData/antigravity-accounts`. */
  antigravityAccountsDir?: string;
  /** Override for tests; default `userData/worktrees`. */
  worktreesDir?: string;
  /** Override for tests; default `userData/image-library`. */
  imageLibraryDir?: string;
}

export interface BuildStorageUsageOptions {
  paths: StorageInventoryPaths;
  threadCount?: number;
  databaseReclaimableBytes?: number;
  worktreeCount?: number;
  imageLibraryTrash?: { count: number; bytes: number };
}

export interface MeasuredPath {
  bytes: number;
  exists: boolean;
  fileCount: number;
}

/** Recursive byte total; does not follow symlinks. Optionally skips exact resolved paths. */
export async function measurePathBytes(
  targetPath: string,
  excludePaths?: ReadonlySet<string>,
): Promise<MeasuredPath> {
  const resolvedRoot = path.resolve(targetPath);
  if (excludePaths?.has(resolvedRoot)) {
    return { bytes: 0, exists: false, fileCount: 0 };
  }
  try {
    const root = await fs.lstat(resolvedRoot);
    if (root.isSymbolicLink()) {
      return { bytes: 0, exists: true, fileCount: 0 };
    }
    if (!root.isDirectory()) {
      return { bytes: root.size, exists: true, fileCount: 1 };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { bytes: 0, exists: false, fileCount: 0 };
    }
    throw error;
  }

  let bytes = 0;
  let fileCount = 0;
  const visit = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (excludePaths?.has(fullPath)) {
        continue;
      }
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          continue;
        }
        throw error;
      }
      if (stat.isSymbolicLink()) {
        continue;
      }
      if (stat.isDirectory()) {
        await visit(fullPath);
        continue;
      }
      if (stat.isFile()) {
        bytes += stat.size;
        fileCount += 1;
      }
    }
  };
  await visit(resolvedRoot);
  return { bytes, exists: true, fileCount };
}

async function measureMultiplePaths(paths: readonly string[]): Promise<MeasuredPath> {
  const uniquePaths = [...new Set(paths.map((entry) => path.resolve(entry)))];
  const results = await Promise.all(uniquePaths.map((entry) => measurePathBytes(entry)));
  let bytes = 0;
  let fileCount = 0;
  let exists = false;
  for (const item of results) {
    if (item.exists) exists = true;
    bytes += item.bytes;
    fileCount += item.fileCount;
  }
  return { bytes, exists, fileCount };
}

export async function measureDatabaseBytes(databasePath: string): Promise<{
  bytes: number;
  exists: boolean;
  fileCount: number;
  path: string;
}> {
  const suffixes = ["", "-wal", "-shm"];
  let bytes = 0;
  let fileCount = 0;
  let anyExists = false;
  for (const suffix of suffixes) {
    const filePath = `${databasePath}${suffix}`;
    const measured = await measurePathBytes(filePath);
    if (measured.exists) {
      anyExists = true;
      bytes += measured.bytes;
      fileCount += measured.fileCount;
    }
  }
  return { bytes, exists: anyExists, fileCount, path: databasePath };
}

/** Claude session JSONL under projects/ plus leftover CLI file-history. */
export async function measureClaudeSessionBytes(
  projectsDir: string,
  fileHistoryDir: string,
): Promise<{ bytes: number; exists: boolean; fileCount: number; path: string }> {
  const [projects, history] = await Promise.all([
    measurePathBytes(projectsDir),
    measurePathBytes(fileHistoryDir),
  ]);
  return {
    path: projectsDir,
    bytes: projects.bytes + history.bytes,
    exists: projects.exists || history.exists,
    fileCount: projects.fileCount + history.fileCount,
  };
}

/** Collect all safe-to-rebuild Chromium/Electron cache directories under userData. */
export async function collectSafeBrowserCacheDirs(userDataDir: string): Promise<string[]> {
  const targets: string[] = [];
  for (const name of CHROMIUM_SAFE_CACHE_DIR_NAMES) {
    targets.push(path.join(userDataDir, name));
  }
  targets.push(path.join(userDataDir, "Service Worker", "CacheStorage"));
  targets.push(path.join(userDataDir, "Service Worker", "ScriptCache"));

  const appendProfileCaches = async (profileDir: string) => {
    for (const subpath of CHROMIUM_PROFILE_SAFE_CACHE_SUBPATHS) {
      targets.push(path.join(profileDir, subpath));
    }
  };

  // Electron Partitions/<partitionName>/*
  const partitionsDir = path.join(userDataDir, "Partitions");
  const partitionEntries = await fs.readdir(partitionsDir, { withFileTypes: true }).catch(() => []);
  for (const entry of partitionEntries) {
    if (entry.isDirectory()) {
      await appendProfileCaches(path.join(partitionsDir, entry.name));
    }
  }

  // account-browser-profiles/<accountHash>/<generation>/*
  const accountProfilesDir = path.join(userDataDir, "account-browser-profiles");
  const accountHashes = await fs.readdir(accountProfilesDir, { withFileTypes: true }).catch(() => []);
  for (const accountEntry of accountHashes) {
    if (!accountEntry.isDirectory()) continue;
    const generations = await fs
      .readdir(path.join(accountProfilesDir, accountEntry.name), { withFileTypes: true })
      .catch(() => []);
    for (const generation of generations) {
      if (generation.isDirectory()) {
        await appendProfileCaches(path.join(accountProfilesDir, accountEntry.name, generation.name));
      }
    }
  }

  // external-browser-profiles/cloakbrowser/<profile>/*
  const cloakProfilesDir = path.join(userDataDir, "external-browser-profiles", "cloakbrowser");
  const cloakProfiles = await fs.readdir(cloakProfilesDir, { withFileTypes: true }).catch(() => []);
  for (const profile of cloakProfiles) {
    if (profile.isDirectory()) {
      await appendProfileCaches(path.join(cloakProfilesDir, profile.name));
    }
  }

  return targets;
}

async function measureBrowserStorage(userDataDir: string): Promise<MeasuredPath & { reclaimableBytes: number }> {
  const topPaths = BROWSER_STORAGE_TOP_DIRS.map((name) => path.join(userDataDir, name));
  const [total, cacheDirs] = await Promise.all([
    measureMultiplePaths(topPaths),
    collectSafeBrowserCacheDirs(userDataDir),
  ]);
  const reclaimable = await measureMultiplePaths(cacheDirs);
  return {
    ...total,
    reclaimableBytes: Math.min(total.bytes, reclaimable.bytes),
  };
}

/**
 * Sum userData files not already counted in dedicated categories, and report
 * the largest remaining top-level entries so no hidden disk usage is opaque.
 */
export async function measureOtherUserDataBytes(
  userDataDir: string,
  exclusiveRelativeRoots: string[],
  databaseBasename: string,
  excludeAbsolutePaths?: ReadonlySet<string>,
): Promise<MeasuredPath & { topEntries: StorageSubEntryUsage[] }> {
  try {
    await fs.lstat(userDataDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { bytes: 0, exists: false, fileCount: 0, topEntries: [] };
    }
    throw error;
  }

  const exclusiveNames = new Set(exclusiveRelativeRoots.map((name) => path.normalize(name)));
  exclusiveNames.add(databaseBasename);
  exclusiveNames.add(`${databaseBasename}-wal`);
  exclusiveNames.add(`${databaseBasename}-shm`);

  let bytes = 0;
  let fileCount = 0;
  const entrySizes: StorageSubEntryUsage[] = [];
  let entries;
  try {
    entries = await fs.readdir(userDataDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { bytes: 0, exists: false, fileCount: 0, topEntries: [] };
    }
    throw error;
  }

  for (const entry of entries) {
    if (exclusiveNames.has(entry.name)) {
      continue;
    }
    const fullPath = path.resolve(userDataDir, entry.name);
    if (excludeAbsolutePaths?.has(fullPath)) {
      continue;
    }
    const measured = await measurePathBytes(fullPath, excludeAbsolutePaths);
    bytes += measured.bytes;
    fileCount += measured.fileCount;
    if (measured.bytes > 0) {
      entrySizes.push({ name: entry.name, bytes: measured.bytes });
    }
  }
  entrySizes.sort((a, b) => b.bytes - a.bytes);
  return { bytes, exists: true, fileCount, topEntries: entrySizes.slice(0, 5) };
}

export async function buildStorageUsageSnapshot(
  options: BuildStorageUsageOptions,
): Promise<StorageUsageSnapshot> {
  const { paths } = options;
  const userDataDir = path.resolve(paths.userDataDir);
  const logsDir = path.resolve(paths.logsDir ?? getUpstreamLogBaseDir());
  const appLogsDir = paths.appLogsDir ? path.resolve(paths.appLogsDir) : undefined;
  const codexHomeDir = path.resolve(paths.codexHomeDir ?? resolveCodexHomeDir(userDataDir));
  const claudeProjectsDir = path.resolve(paths.claudeProjectsDir ?? resolveClaudeProjectsDir());
  const claudeFileHistoryDir = path.resolve(paths.claudeFileHistoryDir ?? resolveClaudeFileHistoryDir());
  const piAgentDir = path.resolve(paths.piAgentDir ?? path.join(userDataDir, "pi-agent"));
  const cursorSessionsDir = path.resolve(paths.cursorSessionsDir ?? resolveCursorAcpSessionsDir());
  const antigravityAccountsDir = path.resolve(
    paths.antigravityAccountsDir ?? path.join(userDataDir, "antigravity-accounts"),
  );
  const worktreesDir = path.resolve(paths.worktreesDir ?? path.join(userDataDir, "worktrees"));
  const imageLibraryDir = path.resolve(paths.imageLibraryDir ?? path.join(userDataDir, "image-library"));
  const databaseBasename = path.basename(paths.databasePath);

  const moriAssistantCodexDir = path.resolve(userDataDir, "mori-assistant", "codex");
  const codexDirs = [
    codexHomeDir,
    ...CODEX_EXTRA_TOP_DIRS.map((name) => path.join(userDataDir, name)),
    moriAssistantCodexDir,
  ];
  const mediaDirs = MEDIA_ATTACHMENT_TOP_DIRS.map((name) => path.join(userDataDir, name));
  const logDirs = appLogsDir && appLogsDir !== logsDir ? [logsDir, appLogsDir] : [logsDir];

  const excludeAbsolutePaths = new Set<string>([
    codexHomeDir,
    piAgentDir,
    antigravityAccountsDir,
    worktreesDir,
    imageLibraryDir,
    moriAssistantCodexDir,
    ...CODEX_EXTRA_TOP_DIRS.map((name) => path.resolve(userDataDir, name)),
    ...MEDIA_ATTACHMENT_TOP_DIRS.map((name) => path.resolve(userDataDir, name)),
    ...BROWSER_STORAGE_TOP_DIRS.map((name) => path.resolve(userDataDir, name)),
  ]);
  if (appLogsDir) {
    excludeAbsolutePaths.add(appLogsDir);
  }
  excludeAbsolutePaths.add(logsDir);

  const [
    database,
    worktrees,
    claudeSessions,
    codexHome,
    piAgent,
    cursorSessions,
    antigravityData,
    mediaAttachments,
    imageLibrary,
    browserCaches,
    logs,
    otherUserData,
  ] = await Promise.all([
    measureDatabaseBytes(paths.databasePath),
    measurePathBytes(worktreesDir),
    measureClaudeSessionBytes(claudeProjectsDir, claudeFileHistoryDir),
    measureMultiplePaths(codexDirs),
    measurePathBytes(piAgentDir),
    measurePathBytes(cursorSessionsDir),
    measurePathBytes(antigravityAccountsDir),
    measureMultiplePaths(mediaDirs),
    measurePathBytes(imageLibraryDir),
    measureBrowserStorage(userDataDir),
    measureMultiplePaths(logDirs),
    measureOtherUserDataBytes(userDataDir, [], databaseBasename, excludeAbsolutePaths),
  ]);

  const categories: StorageCategoryUsage[] = [
    {
      id: "database" satisfies StorageCategoryId,
      path: database.path,
      bytes: database.bytes,
      exists: database.exists,
      detail: {
        ...(options.threadCount !== undefined ? { threadCount: options.threadCount } : {}),
        ...(options.databaseReclaimableBytes !== undefined && options.databaseReclaimableBytes > 0
          ? { reclaimableBytes: options.databaseReclaimableBytes }
          : {}),
        fileCount: database.fileCount,
      },
    },
    {
      id: "worktrees",
      path: worktreesDir,
      bytes: worktrees.bytes,
      exists: worktrees.exists,
      detail: {
        fileCount: worktrees.fileCount,
        ...(options.worktreeCount !== undefined ? { worktreeCount: options.worktreeCount } : {}),
      },
    },
    {
      id: "claudeSessions",
      path: claudeProjectsDir,
      bytes: claudeSessions.bytes,
      exists: claudeSessions.exists,
      detail: { fileCount: claudeSessions.fileCount },
    },
    {
      id: "codexHome",
      path: codexHomeDir,
      bytes: codexHome.bytes,
      exists: codexHome.exists,
      detail: { fileCount: codexHome.fileCount },
    },
    {
      id: "piAgent",
      path: piAgentDir,
      bytes: piAgent.bytes,
      exists: piAgent.exists,
      detail: { fileCount: piAgent.fileCount },
    },
    {
      id: "cursorSessions",
      path: cursorSessionsDir,
      bytes: cursorSessions.bytes,
      exists: cursorSessions.exists,
      detail: { fileCount: cursorSessions.fileCount },
    },
    {
      id: "antigravityData",
      path: antigravityAccountsDir,
      bytes: antigravityData.bytes,
      exists: antigravityData.exists,
      detail: { fileCount: antigravityData.fileCount },
    },
    {
      id: "mediaAttachments",
      path: path.join(userDataDir, "prompt-images"),
      bytes: mediaAttachments.bytes,
      exists: mediaAttachments.exists,
      detail: { fileCount: mediaAttachments.fileCount },
    },
    {
      id: "imageLibrary",
      path: imageLibraryDir,
      bytes: imageLibrary.bytes,
      exists: imageLibrary.exists,
      detail: {
        fileCount: imageLibrary.fileCount,
        ...(options.imageLibraryTrash !== undefined
          ? {
              trashedCount: options.imageLibraryTrash.count,
              trashedBytes: options.imageLibraryTrash.bytes,
            }
          : {}),
      },
    },
    {
      id: "browserCaches",
      path: userDataDir,
      bytes: browserCaches.bytes,
      exists: browserCaches.exists,
      detail: {
        fileCount: browserCaches.fileCount,
        ...(browserCaches.reclaimableBytes > 0 ? { reclaimableBytes: browserCaches.reclaimableBytes } : {}),
      },
    },
    {
      id: "logs",
      path: logsDir,
      bytes: logs.bytes,
      exists: logs.exists,
      detail: { fileCount: logs.fileCount },
    },
    {
      id: "otherUserData",
      path: userDataDir,
      bytes: otherUserData.bytes,
      exists: otherUserData.exists,
      detail: {
        fileCount: otherUserData.fileCount,
        ...(otherUserData.topEntries.length > 0 ? { topEntries: otherUserData.topEntries } : {}),
      },
    },
  ];

  const totalBytes = categories.reduce((sum, category) => sum + category.bytes, 0);

  return {
    totalBytes,
    categories,
    unmetered: [],
  };
}
