import type { AcpAgentId, CoreKind } from "@eco/runtime/core-runtime";
import { isCoreKind } from "@eco/runtime/core-runtime";

export function isLegacyGrokCore(value: unknown): boolean {
  return value === "cursor" || value === "grok";
}

/** Translate legacy first-class core IDs to the Grok ACP binding. */
export function upgradeLegacyGrokCore(input: {
  coreKind?: string | null | undefined;
  acpAgentId?: string | null | undefined;
}): { coreKind?: CoreKind; acpAgentId?: AcpAgentId } {
  if (isLegacyGrokCore(input.coreKind)) {
    return { coreKind: "acp", acpAgentId: "grok" };
  }
  if (!isCoreKind(input.coreKind)) {
    return {};
  }
  if (input.coreKind === "acp") {
    return { coreKind: "acp", acpAgentId: input.acpAgentId === "antigravity" ? "antigravity" : "grok" };
  }
  return { coreKind: input.coreKind };
}

/**
 * Whether a persisted `thread_core_sessions.core_kind` may be overwritten by `requested`.
 * Allows silent legacy `grok` → `acp` upgrade; other mismatches are incompatible.
 */
export function isCompatibleCoreSessionKindWrite(existing: string, requested: string): boolean {
  if (existing === requested) {
    return true;
  }
  return upgradeLegacyGrokCore({ coreKind: existing }).coreKind === requested;
}
