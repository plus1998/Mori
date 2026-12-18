/** Placeholder titles that mean auto-title has not succeeded yet. */
export const PENDING_THREAD_TITLE_ZH = "新任务";
export const PENDING_THREAD_TITLE_EN = "New Task";
/** Historical placeholder still treated as an auto-generated title. */
export const LEGACY_PENDING_THREAD_TITLES = ["新编码任务"] as const;

export const pendingThreadTitles = new Set<string>([
  PENDING_THREAD_TITLE_ZH,
  PENDING_THREAD_TITLE_EN,
  ...LEGACY_PENDING_THREAD_TITLES,
]);

/** True when the visible thread title is still a default / replaceable placeholder. */
export function isPendingThreadTitle(title: string): boolean {
  return pendingThreadTitles.has(title.trim());
}

/**
 * Only Antigravity ACP pushes `session_info_update` titles natively.
 * Grok 2.0.21 ACP does not emit `session_info_update` yet, so Grok threads
 * use Mori's auxiliary model auto-title until upstream adds native title updates
 * (incoming `session_info_update` events are still honored if/when upstream adds them).
 */
export function coreOwnsSessionTitle(
  coreKind?: string | null,
  acpAgentId?: string | null,
): boolean {
  if (coreKind === "acp") {
    return acpAgentId === "antigravity";
  }
  return false;
}

/** A title may be regenerated only while it is still the original placeholder. */
export function canRegenerateThreadTitle(
  title: string,
  titleGenerating: boolean,
  coreKind?: string | null,
  acpAgentId?: string | null,
): boolean {
  return !coreOwnsSessionTitle(coreKind, acpAgentId) && !titleGenerating && isPendingThreadTitle(title);
}
