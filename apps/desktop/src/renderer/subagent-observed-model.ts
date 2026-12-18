import { readCodexNativeAgentLaunch } from "@eco/shared";
import type { ThreadRunProjectionAgent } from "../shared/ipc";

/**
 * The projection joins usage from the ledger by the child agent ID.
 * Context-window state can carry an estimated or configured model, so it
 * must not be used as evidence of a model that ran.
 */
export function readObservedSubagentModel(
  agent: Pick<ThreadRunProjectionAgent, "kind" | "usage">,
): string | undefined {
  if (agent.kind !== "subagent") return undefined;
  return agent.usage?.observedModelId?.trim() || undefined;
}

/** Badge falls back to the runtime's own launch report only, never a configured role model. */
export function readSubagentModelBadge(
  agent: Pick<ThreadRunProjectionAgent, "kind" | "usage" | "codexNativeLaunch">,
): { modelId: string; source: "usage" | "codex" } | undefined {
  const observed = readObservedSubagentModel(agent);
  if (observed) return { modelId: observed, source: "usage" };
  const modelId = agent.kind === "subagent" ? readCodexNativeAgentLaunch(agent.codexNativeLaunch)?.modelId : undefined;
  return modelId ? { modelId, source: "codex" } : undefined;
}
