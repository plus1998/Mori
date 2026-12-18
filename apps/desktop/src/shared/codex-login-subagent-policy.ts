import type { ResolvedOrchestrationSnapshot } from "./agent-orchestration";
import type { ProviderConfigView, RuntimeRoleRouteConfig } from "./ipc";

export function isCodexLoginProvider(providerId: string, providers: readonly ProviderConfigView[]): boolean {
  if (providerId !== "openai") return false;
  const stored = providers.find((provider) => provider.id === providerId);
  return !stored || (stored.authMethod === "auth_json" && !stored.hasApiKey);
}

export function supportsMainModelProvider(
  coreKind: string | undefined,
  providerId: string,
  isLoginProvider: (providerId: string) => boolean,
): boolean {
  return (coreKind !== "claude" && coreKind !== "pi") || !isLoginProvider(providerId);
}

/** Validate the actual per-thread combination, not reusable orchestration resources. */
export function assertCodexLoginSubagentPolicy(input: {
  coreKind: string | undefined;
  snapshot: Pick<ResolvedOrchestrationSnapshot, "agents">;
  routes: readonly RuntimeRoleRouteConfig[];
  isCodexLoginProvider: (providerId: string) => boolean;
}): void {
  const main = input.routes.find((route) => route.role === "main");
  if (main && !supportsMainModelProvider(input.coreKind, main.providerId, input.isCodexLoginProvider)) {
    throw new Error("当前 Harness 无法使用 Codex Login 模型，请重新选择主模型。");
  }
  if (input.coreKind === "codex" && main && input.isCodexLoginProvider(main.providerId)) {
    for (const agent of input.snapshot.agents) {
      if (!agent.enabled || agent.agentKey === "main") continue;
      const route = input.routes.find(entry => entry.role === agent.agentKey) ?? agent.modelRef;
      const name = agent.displayName?.trim() || agent.agentKey;
      if (route.providerId !== main.providerId || !input.isCodexLoginProvider(route.providerId))
        throw new Error(`Codex Login 的 SubAgents 不能使用其他提供商：「${name}」。请停用该角色或使用当前账号中的模型。`);
      if (route.accountId && route.accountId !== main.accountId)
        throw new Error(`Codex Login 的 SubAgents 必须使用主会话账号：「${name}」。`);
    }
    return;
  }
  const conflict = input.snapshot.agents.find((agent) => {
    if (!agent.enabled || agent.agentKey === "main") return false;
    const route = input.routes.find((entry) => entry.role === agent.agentKey);
    return input.isCodexLoginProvider(route?.providerId ?? agent.modelRef.providerId);
  });
  if (conflict) {
    throw new Error(`子代理「${conflict.displayName?.trim() || conflict.agentKey}」使用 Codex Login，只有 Codex Login 主代理可以使用该子代理。请切换主模型，或在子代理编排中更换模型或禁用该子代理。`);
  }
}
