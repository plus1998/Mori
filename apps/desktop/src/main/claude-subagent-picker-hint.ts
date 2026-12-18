const prefix = "[Mori runtime context: The user's SubAgents picker selected the exact registered Claude Agent key ";
const suffix = ". If you delegate the selected task, use that key rather than resolving a same-name display label. The picker does not override normal tool permissions or require delegation.]";

export function claudePickedRoleHint(sdkKey: string): string {
  return prefix + JSON.stringify(sdkKey) + suffix;
}

export function hasLegacyClaudePickerMarker(text: string): boolean {
  return text.includes("\n\n" + prefix) && text.trimEnd().endsWith(suffix);
}

/** Old builds appended this exact marker to the SDK user text. Only an exact
 * already-bound main-session UUID may use this compatibility normalization. */
export function matchesLegacyClaudePickerPrompt(visible: string, saved: string): boolean {
  const head = visible.trim() + "\n\n" + prefix;
  if (!saved.startsWith(head) || !saved.endsWith(suffix)) return false;
  try {
    const key: unknown = JSON.parse(saved.slice(head.length, -suffix.length));
    return typeof key === "string" && Boolean(key) && saved === visible.trim() + "\n\n" + claudePickedRoleHint(key);
  } catch { return false; }
}
