/** Where the interactive terminal panel is shown: docked below the conversation or as a task-panel tab. */
export type TerminalPlacement = "bottom" | "side";

export const TERMINAL_PLACEMENT_STORAGE_KEY = "eco.terminal-placement";

export function normalizeTerminalPlacement(value: unknown): TerminalPlacement {
  return value === "side" ? "side" : "bottom";
}

export function readStoredTerminalPlacement(): TerminalPlacement {
  try {
    return normalizeTerminalPlacement(localStorage.getItem(TERMINAL_PLACEMENT_STORAGE_KEY));
  } catch {
    return "bottom";
  }
}

export function persistTerminalPlacement(placement: TerminalPlacement): void {
  try {
    localStorage.setItem(TERMINAL_PLACEMENT_STORAGE_KEY, normalizeTerminalPlacement(placement));
  } catch {
    // The preference still applies in memory when storage is unavailable.
  }
}