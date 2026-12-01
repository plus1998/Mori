import type { FollowUpDeliveryMode } from "./ipc";

export function coreSupportsMidTurnFollowUp(
  coreKind: string | undefined,
  acpAgentId?: string,
): boolean {
  return (
    coreKind === "claude" ||
    coreKind === "codex" ||
    coreKind === "pi" ||
    (coreKind === "acp" && acpAgentId === "antigravity")
  );
}

/** Guide via native mid-turn input, or ACP cancel/resume when no such ingress exists (Cursor ACP). */
export function coreSupportsFollowUpEscalate(
  coreKind: string | undefined,
  acpAgentId?: string,
): boolean {
  return coreSupportsMidTurnFollowUp(coreKind, acpAgentId) || coreUsesInterruptForSteer(coreKind, acpAgentId);
}

/** Cursor ACP maps "steer" to cancel + resume; Claude/Codex/PI/Antigravity ACP use native mid-turn inject. */
export function coreUsesInterruptForSteer(
  coreKind: string | undefined,
  acpAgentId?: string,
): boolean {
  return coreKind === "acp" && acpAgentId !== "antigravity";
}

export function resolveFollowUpDeliveryModeForCore(
  coreKind: string | undefined,
  requested: FollowUpDeliveryMode,
  acpAgentId?: string,
): FollowUpDeliveryMode {
  if (coreSupportsMidTurnFollowUp(coreKind, acpAgentId) || coreUsesInterruptForSteer(coreKind, acpAgentId)) {
    return requested;
  }
  return "queue";
}
