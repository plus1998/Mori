/**
 * Shared model and normalization helpers for quota-recommended account selection.
 * Applies strictly to the three providers with account quota recommendation:
 * Codex (ChatGPT login), Antigravity (ACP), and Grok (ACP).
 * Other agents/sources (Claude Code, Pi, Codex custom providers) remain manual-only.
 */

export const RECOMMENDABLE_PROVIDERS = ["codex", "antigravity", "grok"] as const;
export type RecommendableProvider = (typeof RECOMMENDABLE_PROVIDERS)[number];

export type AccountSelectionMode = "recommended" | "manual";

export interface RecommendedProviderRule {
  provider: RecommendableProvider;
  /** Optional explicit model ID. Omit to pick the winning account's available default model. */
  modelId?: string;
  /** Optional account ID whitelist. Omit or leave empty to consider all available accounts. */
  accountIds?: string[];
}

export interface RecommendedAccountPolicy {
  /** Strictly ordered priority tiers (index 0 is tried first, next tier only if prior tier has no usable account). */
  providers: RecommendedProviderRule[];
}

export const DEFAULT_RECOMMENDED_ACCOUNT_POLICY: RecommendedAccountPolicy = {
  providers: [
    { provider: "codex" },
    { provider: "antigravity" },
    { provider: "grok" },
  ],
};

export function cloneRecommendedAccountPolicy(policy: RecommendedAccountPolicy): RecommendedAccountPolicy {
  return {
    providers: policy.providers.map((rule) => ({
      provider: rule.provider,
      ...(rule.modelId ? { modelId: rule.modelId } : {}),
      ...(rule.accountIds?.length ? { accountIds: [...rule.accountIds] } : {}),
    })),
  };
}

export function isRecommendableProvider(value: unknown): value is RecommendableProvider {
  return typeof value === "string" && (RECOMMENDABLE_PROVIDERS as readonly string[]).includes(value);
}

export function recommendedProviderLabel(provider: RecommendableProvider): string {
  switch (provider) {
    case "codex":
      return "Codex (ChatGPT)";
    case "antigravity":
      return "Antigravity";
    case "grok":
      return "Grok";
  }
}

export function recommendedPolicySummary(policy: RecommendedAccountPolicy | undefined): string {
  if (!policy?.providers.length) return "未配置推荐提供商";
  return policy.providers
    .map((rule) => {
      const label = recommendedProviderLabel(rule.provider);
      return rule.modelId ? `${label} (${rule.modelId})` : label;
    })
    .join(" → ");
}

export function validateRecommendedAccountPolicy(
  value: unknown,
  fieldPrefix = "recommendedAccounts",
): { ok: true; value: RecommendedAccountPolicy } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: `${fieldPrefix} 配置无效。` };
  }
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.providers) || raw.providers.length === 0) {
    return { ok: false, error: "推荐账号模式至少需要选择一个提供商（Codex / Antigravity / Grok）。" };
  }
  const seen = new Set<RecommendableProvider>();
  const providers: RecommendedProviderRule[] = [];
  for (let i = 0; i < raw.providers.length; i++) {
    const item = raw.providers[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `${fieldPrefix}.providers[${i}] 无效。` };
    }
    const row = item as Record<string, unknown>;
    if (!isRecommendableProvider(row.provider)) {
      return {
        ok: false,
        error: `仅支持为 Codex Login、Antigravity 和 Grok 开启推荐账号（不支持 ${String(row.provider)}）。`,
      };
    }
    if (seen.has(row.provider)) {
      return { ok: false, error: `推荐提供商 ${recommendedProviderLabel(row.provider)} 重复。` };
    }
    seen.add(row.provider);
    let modelId: string | undefined;
    if (row.modelId !== undefined && row.modelId !== null) {
      if (typeof row.modelId !== "string") {
        return { ok: false, error: `${fieldPrefix}.providers[${i}].modelId 必须为文本。` };
      }
      const trimmed = row.modelId.trim();
      if (trimmed.length > 160) {
        return { ok: false, error: `${fieldPrefix}.providers[${i}].modelId 长度不能超过 160。` };
      }
      if (trimmed) modelId = trimmed;
    }
    let accountIds: string[] | undefined;
    if (row.accountIds !== undefined && row.accountIds !== null) {
      if (!Array.isArray(row.accountIds) || row.accountIds.some((id) => typeof id !== "string" || !id.trim())) {
        return { ok: false, error: `${fieldPrefix}.providers[${i}].accountIds 必须为非空字符串数组。` };
      }
      const deduped = [...new Set(row.accountIds.map((id) => id.trim()))];
      if (deduped.length) accountIds = deduped;
    }
    providers.push({
      provider: row.provider,
      ...(modelId ? { modelId } : {}),
      ...(accountIds ? { accountIds } : {}),
    });
  }
  return { ok: true, value: { providers } };
}
