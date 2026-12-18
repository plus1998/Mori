import { createHash } from "node:crypto";
import {
  type CodexGatewayCatalogRoute,
  type CodexRemoteCompactionSupport,
  resolveCodexRemoteCompaction,
} from "@eco/runtime";
import { resolveUpstreamApiCompat } from "../shared/api-compat";
import type { EcoProviderForCodexCatalog } from "./codex-runtime-run";

export function createCodexRemoteCompactionResolver(
  providers: readonly EcoProviderForCodexCatalog[],
  routes: readonly CodexGatewayCatalogRoute[] = [],
) {
  return (ref: {
    providerId: string; modelId: string; apiCompat?: string; candidateModelId?: string;
  }): CodexRemoteCompactionSupport => {
    if (ref.providerId === "openai") return "v2";
    if (ref.providerId === "eco-coding-chatgpt") return "unsupported";
    const provider = providers.find((entry) => entry.id === ref.providerId);
    const exactMatch = (model: { modelId: string; candidateModelId?: string }) => model.modelId === ref.modelId &&
      (!ref.candidateModelId || model.candidateModelId === ref.candidateModelId);
    const candidates = provider?.models?.filter(exactMatch) ?? [];
    const matchingRoutes = routes.filter(entry => entry.providerId === ref.providerId && exactMatch(entry));
    const candidate = candidates.length === 1 ? candidates[0] : undefined;
    const route = candidates.length < 2 && matchingRoutes.length === 1 ? matchingRoutes[0] : undefined;
    // Candidate settings are authoritative; a persisted thread snapshot may predate a toggle.
    const supportsRemoteCompaction = candidate
      ? candidate.manualSpec?.supportsRemoteCompaction === true
      : route?.manualSpec?.supportsRemoteCompaction === true;
    const apiCompat = ref.apiCompat ?? route?.apiCompat ?? provider?.apiCompat;
    if (
      apiCompat !== undefined &&
      apiCompat !== "anthropic" &&
      apiCompat !== "openai_responses" &&
      apiCompat !== "openai_chat_completions"
    ) {
      throw new Error(`Unsupported Codex model protocol: ${apiCompat}`);
    }
    return resolveCodexRemoteCompaction({
      providerId: ref.providerId,
      modelId: ref.modelId,
      apiCompat: resolveUpstreamApiCompat(apiCompat, provider?.apiCompat),
      supportsRemoteCompaction,
    });
  };
}

export function assertCodexSubagentCompactionCompatible(
  mainSupport: CodexRemoteCompactionSupport,
  roles: readonly { providerId: string; modelId: string; apiCompat?: string; candidateModelId?: string; roleId: string }[],
  resolveSupport: ReturnType<typeof createCodexRemoteCompactionResolver>,
): void {
  for (const role of roles) {
    if (resolveSupport(role) !== mainSupport) {
      throw new Error(
        `Codex 原生 SubAgents 继承主会话的远程压缩设置，SubAgents「${role.roleId}」所选模型「${role.providerId} / ${role.modelId}」与主模型设置不一致。请在候选模型中统一远程压缩开关，或关闭该 SubAgents 后重试。`,
      );
    }
  }
}

export function fingerprintCodexProviderConfig(configToml: string): string {
  return createHash("sha256").update(configToml).digest("hex");
}
