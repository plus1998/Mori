import type { ThinkingEffort } from "./ipc";

/**
 * Shared model and normalization helpers for quota-recommended account selection.
 * Applies strictly to the three providers with account quota recommendation:
 * Codex (ChatGPT login), Antigravity (ACP), and Grok (ACP).
 * Other agents/sources (Claude Code, Pi, Codex custom providers) remain manual-only.
 */

export const RECOMMENDABLE_PROVIDERS = ["codex", "antigravity", "grok"] as const;
export type RecommendableProvider = (typeof RECOMMENDABLE_PROVIDERS)[number];

const RECOMMENDED_THINKING_EFFORTS: readonly ThinkingEffort[] = [
  "off",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export function isRecommendedThinkingEffort(value: unknown): value is ThinkingEffort {
  return typeof value === "string" && (RECOMMENDED_THINKING_EFFORTS as readonly string[]).includes(value);
}

export type AccountSelectionMode = "recommended" | "manual";

export interface RecommendedProviderRule {
  provider: RecommendableProvider;
  /** Optional explicit model ID. Omit to pick the winning account's available default model. */
  modelId?: string;
  /** Optional Codex reasoning effort (requires explicit modelId and provider === "codex"). */
  reasoningEffort?: ThinkingEffort;
  /** Optional Antigravity thinking level (requires explicit modelId and provider === "antigravity"). */
  thinkingLevel?: string;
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
      ...(rule.reasoningEffort ? { reasoningEffort: rule.reasoningEffort } : {}),
      ...(rule.thinkingLevel ? { thinkingLevel: rule.thinkingLevel } : {}),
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
      const effort = rule.provider === "codex" ? rule.reasoningEffort : rule.provider === "antigravity" ? rule.thinkingLevel : undefined;
      if (!rule.modelId) return label;
      return effort ? `${label} (${rule.modelId} · ${effort})` : `${label} (${rule.modelId})`;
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
    let reasoningEffort: ThinkingEffort | undefined;
    if (row.reasoningEffort !== undefined && row.reasoningEffort !== null && row.reasoningEffort !== "") {
      if (row.provider !== "codex") {
        return {
          ok: false,
          error:
            row.provider === "grok"
              ? "Grok 暂不支持设置思考强度。"
              : `${recommendedProviderLabel(row.provider)} 不使用 Codex 思考强度字段 reasoningEffort。`,
        };
      }
      if (!isRecommendedThinkingEffort(row.reasoningEffort)) {
        return { ok: false, error: `${fieldPrefix}.providers[${i}].reasoningEffort 无效。` };
      }
      if (!modelId) {
        return { ok: false, error: "Codex 设置思考强度前请先指定模型。" };
      }
      reasoningEffort = row.reasoningEffort;
    }
    let thinkingLevel: string | undefined;
    if (row.thinkingLevel !== undefined && row.thinkingLevel !== null) {
      if (typeof row.thinkingLevel !== "string") {
        return { ok: false, error: `${fieldPrefix}.providers[${i}].thinkingLevel 必须为文本。` };
      }
      const trimmedLevel = row.thinkingLevel.trim();
      if (trimmedLevel) {
        if (row.provider !== "antigravity") {
          return {
            ok: false,
            error:
              row.provider === "grok"
                ? "Grok 暂不支持设置思考强度。"
                : `${recommendedProviderLabel(row.provider)} 不使用 Antigravity 思考强度字段 thinkingLevel。`,
          };
        }
        if (trimmedLevel.length > 64) {
          return { ok: false, error: `${fieldPrefix}.providers[${i}].thinkingLevel 长度不能超过 64。` };
        }
        if (!modelId) {
          return { ok: false, error: "Antigravity 设置思考强度前请先指定模型。" };
        }
        thinkingLevel = trimmedLevel;
      }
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
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(thinkingLevel ? { thinkingLevel } : {}),
      ...(accountIds ? { accountIds } : {}),
    });
  }
  return { ok: true, value: { providers } };
}
