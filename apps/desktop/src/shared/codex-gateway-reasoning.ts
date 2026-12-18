// These are wire values the pinned Codex role config accepts. Listing one here
// is not evidence that any endpoint supports it.
export const CODEX_GATEWAY_REASONING_EFFORTS = [
  "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent",
] as const;
export type CodexGatewayReasoningEffort = (typeof CODEX_GATEWAY_REASONING_EFFORTS)[number];

export function isCodexGatewayReasoningEffort(value: unknown): value is CodexGatewayReasoningEffort {
  return CODEX_GATEWAY_REASONING_EFFORTS.some(effort => effort === value);
}

export function knownCodexGatewayReasoningEfforts(values: unknown): CodexGatewayReasoningEffort[] {
  if (!Array.isArray(values)) return [];
  return CODEX_GATEWAY_REASONING_EFFORTS.filter(effort => values.includes(effort));
}
