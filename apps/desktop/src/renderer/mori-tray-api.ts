import type { ConversationMessage } from "@eco/shared";
import type { PromptImageAttachment } from "../shared/ipc";
import type { MoriAssistantSession, MoriAssistantSnapshot } from "../shared/mori-assistant";
import type { AssistantProfileSummary } from "../shared/mori-assistants";
import { desktopMoriSessions, MORI_TRAY_COMPACT_HEIGHT } from "../shared/mori-tray";

/** `glass=1` means the native layer mounted a real AppKit Liquid Glass surface. */
export function isTrayGlassSearch(search: string): boolean {
  try {
    return new URLSearchParams(search).get("glass") === "1";
  } catch {
    return false;
  }
}

export function isTrayExpandedHeight(height: number): boolean {
  // Relative to the compact size so a work-area-clamped expanded window on a
  // small display still counts; the IPC resolve (not this) gates unread.
  return height > MORI_TRAY_COMPACT_HEIGHT + 24;
}

/** Normalise a wheel delta to CSS pixels (deltaMode 1 = lines, 2 = pages). */
export function normalizeTrayWheelDelta(deltaY: number, deltaMode: number): number {
  if (deltaMode === 1) return deltaY * 16;
  if (deltaMode === 2) return deltaY * 400;
  return deltaY;
}

/**
 * Accumulates small upward wheel/trackpad deltas so a deliberate pull-up
 * expands the tray while a stray flick does not. Positive (downward) deltas
 * and idle gaps reset the accumulation. Returns true once the threshold is
 * reached; the caller must ignore horizontal and pinch-zoom gestures first.
 */
export function createTrayWheelGesture(threshold = 60, idleResetMs = 300) {
  let accumulated = 0;
  let lastAt: number | undefined;
  return {
    push(deltaY: number, deltaMode: number, now: number): boolean {
      if (lastAt === undefined || now - lastAt > idleResetMs) accumulated = 0;
      lastAt = now;
      const delta = normalizeTrayWheelDelta(deltaY, deltaMode);
      if (delta >= 0) {
        accumulated = 0;
        return false;
      }
      accumulated += -delta;
      if (accumulated >= threshold) {
        accumulated = 0;
        return true;
      }
      return false;
    },
    reset(): void {
      accumulated = 0;
      lastAt = undefined;
    },
  };
}

/** Upward pointer drag (startY above currentY) past the threshold expands. */
export function trayDragShouldExpand(startY: number, currentY: number, threshold = 48): boolean {
  return startY - currentY >= threshold;
}

/** Downward pointer drag past the threshold collapses an expanded tray. */
export function trayDragShouldCollapse(startY: number, currentY: number, threshold = 48): boolean {
  return currentY - startY >= threshold;
}

/** Scroll offset to restore: at the bottom follow the newest content, else the remembered offset. */
export function trayRestoreScrollTop(input: {
  followEnd: boolean;
  saved: number | undefined;
  scrollHeight: number;
}): number {
  return input.followEnd ? input.scrollHeight : (input.saved ?? 0);
}

/** localStorage keys owned exclusively by the tray window. Never reuse main-window draft keys. */
export const MORI_TRAY_SELECTED_ASSISTANT_KEY = "mori-tray:selected-assistant";
export const MORI_TRAY_LAST_THREAD_PREFIX = "mori-tray:last-thread:";
export const MORI_TRAY_DRAFT_PREFIX = "mori-tray:draft:";

export function readTraySelectedAssistant(storage: Pick<Storage, "getItem"> | undefined): string | undefined {
  if (!storage) return undefined;
  try {
    const value = storage.getItem(MORI_TRAY_SELECTED_ASSISTANT_KEY);
    return value ? value : undefined;
  } catch {
    return undefined;
  }
}

export function writeTraySelectedAssistant(
  storage: Pick<Storage, "setItem"> | undefined,
  assistantId: string,
): void {
  if (!storage) return;
  try {
    storage.setItem(MORI_TRAY_SELECTED_ASSISTANT_KEY, assistantId);
  } catch {
    // Best-effort memory only.
  }
}

export function trayDraftKey(assistantId: string, threadId: string | undefined): string {
  // `undefined` is the backend-resolved default thread (current/recent, or blank
  // when there is none). There is no explicit "new conversation" entry point,
  // so the default bucket is the only non-explicit draft key.
  return `${assistantId}::${threadId ?? "default"}`;
}

export function trayDraftStorageKey(assistantId: string, threadId: string | undefined): string {
  return `${MORI_TRAY_DRAFT_PREFIX}${trayDraftKey(assistantId, threadId)}`;
}

export function trayLastThreadStorageKey(assistantId: string): string {
  return `${MORI_TRAY_LAST_THREAD_PREFIX}${assistantId}`;
}

/**
 * Read the remembered thread for an assistant.
 * `undefined` means no explicit memory: ask the backend for its current/recent
 * desktop thread (or a blank, sendable snapshot when there is none).
 */
export function readTrayLastThread(
  storage: Pick<Storage, "getItem"> | undefined,
  assistantId: string,
): string | undefined {
  if (!storage) return undefined;
  try {
    const value = storage.getItem(trayLastThreadStorageKey(assistantId));
    return value ? value : undefined;
  } catch {
    return undefined;
  }
}

export function writeTrayLastThread(
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
  assistantId: string,
  threadId: string | undefined,
): void {
  if (!storage) return;
  try {
    if (threadId) storage.setItem(trayLastThreadStorageKey(assistantId), threadId);
    else storage.removeItem(trayLastThreadStorageKey(assistantId));
  } catch {
    // Draft memory is best-effort; the in-memory selection still applies.
  }
}

export function readTrayDraft(
  storage: Pick<Storage, "getItem"> | undefined,
  assistantId: string,
  threadId: string | undefined,
): string {
  if (!storage) return "";
  try {
    return storage.getItem(trayDraftStorageKey(assistantId, threadId)) ?? "";
  } catch {
    return "";
  }
}

export function writeTrayDraft(
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
  assistantId: string,
  threadId: string | undefined,
  text: string,
): void {
  if (!storage) return;
  try {
    if (text) storage.setItem(trayDraftStorageKey(assistantId, threadId), text);
    else storage.removeItem(trayDraftStorageKey(assistantId, threadId));
  } catch {
    // See writeTrayLastThread.
  }
}

export function selectTrayAssistant(
  assistants: readonly AssistantProfileSummary[],
  storedId: string | undefined,
): string | undefined {
  if (assistants.some((assistant) => assistant.id === storedId)) return storedId;
  return assistants[0]?.id;
}

/** Tray history is desktop-only. The backend already filters; this is a second, explicit guard. */
export function trayDesktopSessions(
  snapshot: Pick<MoriAssistantSnapshot, "sessions"> | undefined,
): MoriAssistantSession[] {
  if (!snapshot) return [];
  return desktopMoriSessions(snapshot.sessions);
}

export function mergeTrayMessages(
  older: readonly ConversationMessage[],
  current: readonly ConversationMessage[],
): ConversationMessage[] {
  const byId = new Map<string, ConversationMessage>();
  for (const message of [...older, ...current]) {
    if (!byId.has(message.messageId)) byId.set(message.messageId, message);
  }
  return [...byId.values()].sort((a, b) => a.createdSeq - b.createdSeq || a.versionSeq - b.versionSeq);
}

export type TrayVisibleMessageKind = "user" | "assistant" | "hidden";

export function trayVisibleMessageKind(
  message: Pick<ConversationMessage, "role" | "channel">,
): TrayVisibleMessageKind {
  if (message.role === "user") return "user";
  if (message.role === "assistant" && (message.channel === "answer" || message.channel === "commentary")) {
    return "assistant";
  }
  // Thinking, tool and system rows stay in the main window's feed; the tray
  // shows the conversation itself plus a running/waiting status instead.
  return "hidden";
}

export interface TrayMessageImage {
  id: string;
  mediaType: PromptImageAttachment["mediaType"];
  data?: string;
  contentRef?: string;
  path?: string;
  byteLength?: number;
}

function isTrayMediaType(value: unknown): value is PromptImageAttachment["mediaType"] {
  return value === "image/jpeg" || value === "image/png" || value === "image/gif" || value === "image/webp";
}

export function trayMessageImages(message: Pick<ConversationMessage, "attachments">): TrayMessageImage[] {
  if (!Array.isArray(message.attachments)) return [];
  return message.attachments.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    if (!isTrayMediaType(record.mediaType)) return [];
    const data = typeof record.data === "string" && record.data.trim() ? record.data : undefined;
    const contentRef =
      typeof record.contentRef === "string" && /^sha256:[0-9a-f]{64}$/.test(record.contentRef.trim())
        ? record.contentRef.trim()
        : undefined;
    const path = typeof record.path === "string" && record.path.trim() ? record.path.trim() : undefined;
    if (!data && !contentRef && !path) return [];
    return [
      {
        id: contentRef ? `prompt-image:${contentRef}` : `prompt-image:${index}`,
        mediaType: record.mediaType,
        ...(data ? { data } : {}),
        ...(contentRef ? { contentRef } : {}),
        ...(path ? { path } : {}),
        ...(typeof record.byteLength === "number" ? { byteLength: record.byteLength } : {}),
      },
    ];
  });
}

export function shouldMarkTrayRead(input: {
  focused: boolean;
  hasNode: boolean;
  visible: boolean;
  hasOverflow: boolean;
  distanceFromBottom: number;
  /** When provided, unread may only clear after the expand animation has settled. */
  expanded?: boolean;
}): boolean {
  if (input.expanded === false) return false;
  if (!input.focused || !input.hasNode || !input.visible) return false;
  if (!input.hasOverflow) return true;
  return input.distanceFromBottom <= 120;
}

/** A snapshot may only be rendered/marked/sent against when it belongs to the current selection. */
export function traySnapshotMatchesSelection(
  snapshot: Pick<MoriAssistantSnapshot, "assistantId" | "currentThreadId"> | undefined,
  assistantId: string | undefined,
  threadId: string | undefined,
): boolean {
  if (!snapshot || !assistantId || snapshot.assistantId !== assistantId) return false;
  if (threadId !== undefined && snapshot.currentThreadId !== threadId) return false;
  return true;
}

/**
 * The thread a send/pagination/open-main must target: the explicit selection,
 * or the thread the backend resolved for the default view. `undefined` only
 * when the resolved view is a confirmed blank (no desktop history yet).
 */
export function traySendTargetId(
  selectedThreadId: string | undefined,
  snapshot: Pick<MoriAssistantSnapshot, "currentThreadId"> | undefined,
): string | undefined {
  return selectedThreadId ?? snapshot?.currentThreadId;
}

export function trayCurrentSessionTitle(
  snapshot: Pick<MoriAssistantSnapshot, "sessions"> | undefined,
  threadId: string | undefined,
): string | undefined {
  if (!threadId) return undefined;
  return snapshot?.sessions.find((session) => session.threadId === threadId)?.title;
}

/** Compose a free-text answer from per-question option selections and custom text. */
export function composeTrayQuestionAnswer(
  questions: readonly { id: string; header: string; question: string }[],
  selections: Readonly<Record<string, string>>,
  customs: Readonly<Record<string, string>>,
): string {
  const lines: string[] = [];
  for (const question of questions) {
    const selected = selections[question.id]?.trim();
    const custom = customs[question.id]?.trim();
    if (selected && custom) lines.push(`${question.header}: ${selected}（${custom}）`);
    else if (selected) lines.push(questions.length === 1 ? selected : `${question.header}: ${selected}`);
    else if (custom) lines.push(questions.length === 1 ? custom : `${question.header}: ${custom}`);
  }
  return lines.join("\n");
}

export function trayUnreadForAssistant(
  state: { unreadAssistantIds: readonly string[]; unreadThreadIds: readonly string[] } | undefined,
  assistantId: string,
  threadId: string | undefined,
): boolean {
  if (!state) return false;
  if (state.unreadAssistantIds.includes(assistantId)) return true;
  return Boolean(threadId && state.unreadThreadIds.includes(threadId));
}

/** Resolve a markdown file reference against the assistant's workspace path. */
export function resolveTrayFileReferencePath(
  referencePath: string,
  workspacePath: string | undefined,
): string | undefined {
  const trimmed = referencePath.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(trimmed)) return trimmed;
  const base = workspacePath?.trim().replace(/[\\/]+$/, "");
  if (!base) return undefined;
  const relative = trimmed.replace(/^\.[\\/]/, "");
  return relative ? `${base}/${relative}` : base;
}
