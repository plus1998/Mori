import type {
  AntigravityAccountQuota,
  AntigravityModelCatalog,
  GrokAccountQuota,
  GrokModelOption,
  ThinkingEffort,
} from "../shared/ipc";
import type { OpenAIAccountQuota, OpenAIAccountSubscription } from "../shared/openai-account";
import {
  agyDispatchQuota,
  codexDispatchQuota,
  compareDispatchQuota,
  grokDispatchQuota,
  type DispatchQuota,
} from "../shared/operator-dispatch-quota";
import type {
  RecommendableProvider,
  RecommendedAccountPolicy,
  RecommendedProviderRule,
} from "../shared/recommended-accounts";

export interface ResolvedRecommendedAccount {
  provider: RecommendableProvider;
  accountId: string;
  modelId: string;
  /** Optional Codex reasoning effort selected by the winning rule. */
  reasoningEffort?: ThinkingEffort;
  /** Optional Antigravity thinking level selected by the winning rule. */
  thinkingLevel?: string;
  /** Login generation (Antigravity) or updatedAt version (Grok) for ACP binding validation. */
  generation?: string;
  /** Populated when higher-priority tiers or accounts were skipped. */
  skipped: string[];
}

export interface RecommendedAccountSources {
  /** Selectable Codex ChatGPT Login account IDs. */
  listCodexAccountIds(): Promise<string[]> | string[];
  /** Query Codex quota + available non-hidden model IDs for an account. */
  codex(id: string): Promise<{
    quota: OpenAIAccountQuota;
    subscription?: OpenAIAccountSubscription;
    models: string[];
    defaultModelId?: string;
    /** Optional per-model supported reasoning efforts map for strict validation. */
    modelReasoningEfforts?: Record<string, readonly string[]>;
  }>;
  /** Connected Antigravity accounts with their current loginGeneration. */
  listAntigravityAccounts(): Promise<Array<{ id: string; generation: string }>> | Array<{ id: string; generation: string }>;
  /** Query Antigravity quota + model catalog for an account (optionally scoped to modelId for thinkingLevels). */
  agy(
    id: string,
    generation: string,
    modelId?: string,
  ): Promise<{ quota: AntigravityAccountQuota; catalog: AntigravityModelCatalog }>;
  /** Enabled Grok accounts with their current updatedAt version. */
  listGrokAccounts(): Promise<Array<{ id: string; generation: string }>> | Array<{ id: string; generation: string }>;
  /** Query Grok quota (returns undefined for API key accounts without quota). */
  grok(id: string): Promise<GrokAccountQuota | undefined>;
  /** List available Grok models (deferred until this account is eligible to win). */
  grokModels(id: string): Promise<GrokModelOption[]>;
  now?: () => number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type AntigravityRecommendationSources = Pick<RecommendedAccountSources, "listAntigravityAccounts" | "agy">;

export async function recommendAntigravityAccount(
  rule: Pick<RecommendedProviderRule, "modelId" | "thinkingLevel">,
  sources: AntigravityRecommendationSources,
  options: {
    now?: number;
    eligible?: (id: string) => boolean;
    accountLoads?: ReadonlyMap<string, number>;
  } = {},
) {
  const { now = Date.now(), eligible = () => true, accountLoads } = options;
  const skipped: string[] = [];
  const available = (await sources.listAntigravityAccounts()).filter(({ id }) => eligible(id));
  if (!available.length) skipped.push("antigravity · 无已登录账号");
  const probed = await Promise.all(
    available.map(async (account, index) => {
      try {
        const { quota, catalog } = await sources.agy(account.id, account.generation, rule.modelId);
        const targetId = rule.modelId ?? catalog.modelId;
        const model = targetId
          ? catalog.models.find((m) => m.id === targetId)
          : catalog.models[0];
        if (!model) {
          throw new Error(rule.modelId ? `模型 ${rule.modelId} 不可用` : "没有可用的 Antigravity 模型");
        }
        if (rule.thinkingLevel) {
          if (!catalog.thinkingLevels.some((level) => level.value === rule.thinkingLevel)) {
            throw new Error(`模型 ${model.id} 不支持思考强度 ${rule.thinkingLevel}`);
          }
        }
        const summary = agyDispatchQuota(quota, model);
        if (summary.blocked) throw new Error(summary.blocked);
        return {
          accountId: account.id,
          generation: account.generation,
          modelId: model.id,
          ...(rule.thinkingLevel ? { thinkingLevel: rule.thinkingLevel } : {}),
          quota: summary,
          index,
        };
      } catch (error) {
        return { reason: `antigravity:${account.id} · ${errorText(error)}` };
      }
    }),
  );
  const ready = probed.flatMap(item => {
    if ("accountId" in item) return [item];
    skipped.push(item.reason);
    return [];
  });
  // Only compare loads among compatible, quota-eligible accounts. A busy
  // account stays usable when no idle account supports the selected model.
  ready.sort((a, b) =>
    (accountLoads?.get(a.accountId) ?? 0) - (accountLoads?.get(b.accountId) ?? 0) ||
    compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index,
  );
  const winner = ready[0];
  const selected = winner && {
    accountId: winner.accountId,
    generation: winner.generation,
    modelId: winner.modelId,
    ...(winner.thinkingLevel ? { thinkingLevel: winner.thinkingLevel } : {}),
  };
  return { selected, skipped };
}

/**
 * Resolves a recommended account using strict tiered provider priority.
 * Tier N is only probed when all accounts in tiers 0..N-1 are unavailable, blocked, or incompatible.
 * Within each tier, eligible accounts use the shared expiry, balance and reset ordering.
 */
export async function selectRecommendedAccount(
  policy: RecommendedAccountPolicy,
  sources: RecommendedAccountSources,
  excluded: ReadonlySet<string> = new Set(),
): Promise<ResolvedRecommendedAccount> {
  if (!policy.providers.length) {
    throw new Error("推荐账号模式至少需要选择一个提供商。");
  }
  const clock = sources.now ?? Date.now;
  const skipped: string[] = [];

  for (const rule of policy.providers) {
    const whitelist = rule.accountIds?.length ? new Set(rule.accountIds) : undefined;
    const eligible = (id: string) =>
      (!whitelist || whitelist.has(id)) && !excluded.has(id) && !excluded.has(`${rule.provider}:${id}`);

    if (rule.provider === "codex") {
      const availableIds = (await sources.listCodexAccountIds()).filter(eligible);
      if (!availableIds.length) {
        skipped.push("codex · 无可用登录账号");
        continue;
      }
      const probed = await Promise.all(
        availableIds.map(async (accountId, index) => {
          try {
            const { quota, subscription, models, defaultModelId, modelReasoningEfforts } = await sources.codex(accountId);
            const summary = codexDispatchQuota(quota, subscription);
            if (summary.blocked) throw new Error(summary.blocked);
            const modelId = rule.modelId
              ? models.includes(rule.modelId)
                ? rule.modelId
                : undefined
              : (defaultModelId && models.includes(defaultModelId) ? defaultModelId : models[0]);
            if (!modelId) {
              throw new Error(rule.modelId ? `模型 ${rule.modelId} 不可用` : "没有可用的 Codex 登录模型");
            }
            if (rule.reasoningEffort) {
              const supported = modelReasoningEfforts?.[modelId];
              if (!supported || !supported.includes(rule.reasoningEffort)) {
                throw new Error(`模型 ${modelId} 不支持思考强度 ${rule.reasoningEffort}`);
              }
            }
            return {
              accountId,
              modelId,
              ...(rule.reasoningEffort ? { reasoningEffort: rule.reasoningEffort } : {}),
              quota: summary,
              index,
            };
          } catch (error) {
            return { reason: `codex:${accountId} · ${errorText(error)}` };
          }
        }),
      );
      for (const item of probed) if ("reason" in item && item.reason) skipped.push(item.reason);
      const ready = probed.filter(
        (
          item,
        ): item is {
          accountId: string;
          modelId: string;
          reasoningEffort?: ThinkingEffort;
          quota: DispatchQuota;
          index: number;
        } => "accountId" in item,
      );
      const now = clock();
      ready.sort((a, b) => compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index);
      if (ready[0]) {
        return {
          provider: "codex",
          accountId: ready[0].accountId,
          modelId: ready[0].modelId,
          ...(ready[0].reasoningEffort ? { reasoningEffort: ready[0].reasoningEffort } : {}),
          skipped,
        };
      }
      continue;
    }

    if (rule.provider === "antigravity") {
      const result = await recommendAntigravityAccount(rule, sources, { now: clock(), eligible });
      skipped.push(...result.skipped);
      if (result.selected) return { provider: "antigravity", ...result.selected, skipped };
      continue;
    }

    // Grok
    const available = (await sources.listGrokAccounts()).filter(({ id }) => eligible(id));
    if (!available.length) {
      skipped.push("grok · 无可用账号");
      continue;
    }
    const probed = await Promise.all(
      available.map(async (account, index) => {
        try {
          const quota = await sources.grok(account.id);
          const summary: DispatchQuota = quota ? grokDispatchQuota(quota) : {};
          if (summary.blocked) throw new Error(summary.blocked);
          return { accountId: account.id, generation: account.generation, quota: summary, index };
        } catch (error) {
          return { reason: `grok:${account.id} · ${errorText(error)}` };
        }
      }),
    );
    for (const item of probed) if ("reason" in item && item.reason) skipped.push(item.reason);
    const ready = probed.filter(
      (item): item is { accountId: string; generation: string; quota: DispatchQuota; index: number } =>
        "accountId" in item,
    );
    const now = clock();
    ready.sort((a, b) => compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index);
    for (const candidate of ready) {
      try {
        const models = await sources.grokModels(candidate.accountId);
        const model = rule.modelId
          ? models.find((m) => m.id === rule.modelId)
          : (models.find((m) => m.current) ?? models.find((m) => m.default) ?? models[0]);
        if (!model) {
          throw new Error(rule.modelId ? `模型 ${rule.modelId} 不可用` : "没有可用的 Grok 模型");
        }
        return {
          provider: "grok",
          accountId: candidate.accountId,
          generation: candidate.generation,
          modelId: model.id,
          skipped,
        };
      } catch (error) {
        skipped.push(`grok:${candidate.accountId} · ${errorText(error)}`);
      }
    }
  }

  throw new Error(`无可用推荐账号 · ${skipped.join("，")}`);
}

export function recommendedAccountExclusionKey(provider: RecommendableProvider, accountId: string): string {
  return `${provider}:${accountId}`;
}
