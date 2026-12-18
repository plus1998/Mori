import type { GatewayAgentCore } from "../types.js";

/** Matches desktop `DEFAULT_UPSTREAM_USER_AGENT` when the client and host provide no UA. */
export const DEFAULT_UPSTREAM_USER_AGENT = "Mori/0.0.0";

/**
 * Harness that issued the request, stamped by the desktop bridge
 * (`x-eco-agent-core`). PI stamps itself; the bridge fills the default per face.
 */
export const GATEWAY_AGENT_CORE_HEADER = "x-eco-agent-core";

export const GATEWAY_AGENT_CORES: readonly GatewayAgentCore[] = ["codex", "claude", "pi"];

export function isGatewayAgentCore(value: string | undefined): value is GatewayAgentCore {
  return value !== undefined && (GATEWAY_AGENT_CORES as readonly string[]).includes(value);
}

/** Read the stamped Harness; unknown or missing values return undefined. */
export function readGatewayAgentCore(clientHeaders: Headers): GatewayAgentCore | undefined {
  const raw = clientHeaders.get(GATEWAY_AGENT_CORE_HEADER)?.trim().toLowerCase();
  return isGatewayAgentCore(raw) ? raw : undefined;
}

/** Keep the client's native User-Agent; use Mori's identity only if it is absent. */
export function applyUpstreamUserAgent(
  headers: Record<string, string>,
  clientHeaders: Headers,
  userAgentFallback?: string,
): void {
  headers["user-agent"] =
    clientHeaders.get("user-agent")?.trim() || userAgentFallback?.trim() || DEFAULT_UPSTREAM_USER_AGENT;
}
