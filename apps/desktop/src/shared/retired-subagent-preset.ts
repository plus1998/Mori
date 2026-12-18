import type { OrchestrationSelection, ResolvedOrchestrationSnapshot } from "./agent-orchestration";
import type { ThreadRuntimeConfig } from "./thread-runtime-config";

/** Historical snapshots remain readable, but a preset can no longer grant roles or policy. */
export function withoutRetiredSubagentSelection(selection: OrchestrationSelection): OrchestrationSelection {
  return selection.subagents.mode === "orchestration" ? { ...selection, subagents: { mode: "none" } } : selection;
}

export function isRetiredSubagentPreset(config: ThreadRuntimeConfig | undefined): boolean {
  const saved = config?.resolvedOrchestrationSnapshot;
  return !!(config?.orchestrationSelection?.subagents?.mode === "orchestration" ||
    saved?.selection?.subagents?.mode === "orchestration" || saved?.subagentOrchestrationDisplayName !== undefined);
}

export function projectRetiredSubagentPreset(
  config: ThreadRuntimeConfig,
  /** An unmanaged request may carry a saved child roster, but cannot start it. */
  withoutManagedRoster = false,
): ThreadRuntimeConfig {
  const legacy = isRetiredSubagentPreset(config);
  const saved = config.resolvedOrchestrationSnapshot;
  if (!legacy && (!withoutManagedRoster || !saved?.agents.length)) return config;
  let snapshot: ResolvedOrchestrationSnapshot | undefined;
  if (saved) {
    const { subagentOrchestrationDisplayName: _retiredName, ...main } = saved;
    snapshot = { ...main, selection: withoutRetiredSubagentSelection(main.selection),
      agents: [], strategy: { kind: "autonomous" } };
  }
  const selection = config.orchestrationSelection ?? snapshot?.selection;
  return { ...config,
    ...(selection ? { orchestrationSelection: withoutRetiredSubagentSelection(selection) } : {}),
    ...(snapshot ? { resolvedOrchestrationSnapshot: snapshot } : {}),
    subagentEnabled: { explore: false, architect: false, coder: false, reviewer: false, tester: false },
  };
}
