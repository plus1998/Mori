import type { AssistantProfileSummary } from "./mori-assistants";
import type { MoriAssistantSession } from "./mori-assistant";

/** Logical (CSS) size of the popover. The panel always opens compact and
 * grows downward (top and x fixed) to the expanded height on user request. */
export const MORI_TRAY_WIDTH = 340;
export const MORI_TRAY_COMPACT_HEIGHT = 126;
export const MORI_TRAY_EXPANDED_HEIGHT = 640;

/** Global tray preference + per-thread unread state. `threadId` is globally unique across assistants. */
export interface MoriTrayState {
  /** Global user preference, default `true`. Only honoured on macOS hosts. */
  enabled: boolean;
  /** Only assistants whose settings are enabled. */
  assistants: AssistantProfileSummary[];
  /** Desktop threads with an unseen final answer or pending question/approval. */
  unreadThreadIds: string[];
  /** Derived from `unreadThreadIds` via the owning assistant of each thread. */
  unreadAssistantIds: string[];
}

export interface MoriTraySendResult {
  threadId: string;
}

export const MORI_TRAY_CHANNELS = {
  state: "mori-tray:state",
  setEnabled: "mori-tray:set-enabled",
  snapshot: "mori-tray:snapshot",
  workGroupFeed: "mori-tray:work-group-feed",
  send: "mori-tray:send",
  markRead: "mori-tray:mark-read",
  hide: "mori-tray:hide",
  setExpanded: "mori-tray:set-expanded",
  openMain: "mori-tray:open-main",
  changed: "mori-tray:changed",
  openChat: "mori-tray:open-chat",
} as const;

export function isMoriTraySupportedPlatform(platform: string): boolean {
  return platform === "darwin";
}

/** On-disk tray preference. Unread is persisted; seen-final counters are intentionally session-local. */
export interface MoriTrayPersistedState {
  version: 1;
  enabled: boolean;
  unreadThreadIds: string[];
}

export function defaultMoriTrayPersistedState(): MoriTrayPersistedState {
  return { version: 1, enabled: true, unreadThreadIds: [] };
}

export function parseMoriTrayPersistedState(value: unknown): MoriTrayPersistedState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("菜单栏小窗状态文件无效。");
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || typeof raw.enabled !== "boolean" || !Array.isArray(raw.unreadThreadIds)) {
    throw new Error("菜单栏小窗状态文件无效。");
  }
  const seen = new Set<string>();
  const unreadThreadIds: string[] = [];
  for (const item of raw.unreadThreadIds) {
    if (typeof item !== "string" || !item.trim()) throw new Error("菜单栏小窗未读状态无效。");
    const id = item.trim();
    if (!seen.has(id)) {
      seen.add(id);
      unreadThreadIds.push(id);
    }
  }
  return { version: 1, enabled: raw.enabled, unreadThreadIds };
}

function imThreadIdSet(
  imSessionByKey: ReadonlySet<string> | Record<string, string> | undefined,
): Set<string> {
  if (!imSessionByKey) return new Set();
  // Reuse a caller-supplied Set as-is; only materialise one for the record form.
  if (imSessionByKey instanceof Set) return imSessionByKey as Set<string>;
  return new Set(Object.values(imSessionByKey));
}

/**
 * A session is tray-visible only when it is a desktop conversation.
 * Both markers are checked: `imPlatform` on the session record and membership
 * in `imSessionByKey` values (an IM session may lack the former after legacy
 * creation, and vice versa).
 */
export function isDesktopMoriSession(
  session: Pick<MoriAssistantSession, "threadId" | "imPlatform">,
  imSessionByKey?: ReadonlySet<string> | Record<string, string>,
): boolean {
  if (session.imPlatform) return false;
  return !imThreadIdSet(imSessionByKey).has(session.threadId);
}

export function desktopMoriSessions<T extends MoriAssistantSession>(
  sessions: readonly T[],
  imSessionByKey?: ReadonlySet<string> | Record<string, string>,
): T[] {
  const imIds = imThreadIdSet(imSessionByKey);
  return sessions.filter((session) => !session.imPlatform && !imIds.has(session.threadId));
}

/**
 * Resolve the thread a tray snapshot should show without touching the main
 * window's `currentThreadId`: an explicit desktop thread wins, then the
 * current thread only when it is itself a desktop thread, then the most
 * recent desktop session (sessions are newest-first), else `undefined`
 * (blank, sendable). An explicit thread that is not in `desktopSessions`
 * (forged, cross-assistant, or IM) throws instead of leaking another thread.
 */
export function resolveTrayThreadId(input: {
  requestedThreadId?: string;
  currentThreadId?: string;
  desktopSessions: readonly Pick<MoriAssistantSession, "threadId">[];
}): string | undefined {
  if (input.requestedThreadId) {
    if (!input.desktopSessions.some((s) => s.threadId === input.requestedThreadId)) {
      throw new Error("只能查看本助理的桌面对话。");
    }
    return input.requestedThreadId;
  }
  if (input.currentThreadId && input.desktopSessions.some((s) => s.threadId === input.currentThreadId)) {
    return input.currentThreadId;
  }
  return input.desktopSessions[0]?.threadId;
}

export function unreadAssistantIdsFrom(
  unreadThreadIds: readonly string[],
  ownerByThreadId: ReadonlyMap<string, string> | Record<string, string>,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const threadId of unreadThreadIds) {
    const owner: string | undefined =
      ownerByThreadId instanceof Map ? ownerByThreadId.get(threadId) : (ownerByThreadId as Record<string, string>)[threadId];
    if (owner && !seen.has(owner)) {
      seen.add(owner);
      result.push(owner);
    }
  }
  return result;
}
