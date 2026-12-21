import type {
  AntigravityAccountQuota,
  AntigravityModelCatalog,
  GrokAccountQuota,
  GrokModelOption,
} from "../shared/ipc";
import type { OpenAIAccountQuota } from "../shared/openai-account";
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
} from "../shared/recommended-accounts";

export interface ResolvedRecommendedAccount {
  provider: RecommendableProvider;
  accountId: string;
  modelId: string;
  /** Login generation (Antigravity) or updatedAt version (Grok) for ACP binding validation. */
  generation?: string;
  /** Populated when higher-priority tiers or accounts were skipped. */
  skipped: string[];
}

export interface RecommendedAccountSources {
  /** Selectable Codex ChatGPT Login account IDs. */
  listCodexAccountIds(): Promise<string[]> | string[];
  /** Query Codex quota + available non-hidden model IDs for an account. */
  codex(id: string): Promise<{ quota: OpenAIAccountQuota; models: string[]; defaultModelId?: string }>;
  /** Connected Antigravity accounts with their current loginGeneration. */
  listAntigravityAccounts(): Promise<Array<{ id: string; generation: string }>> | Array<{ id: string; generation: string }>;
  /** Query Antigravity quota + model catalog for an account. */
  agy(id: string, generation: string): Promise<{ quota: AntigravityAccountQuota; catalog: AntigravityModelCatalog }>;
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

/**
 * Resolves a recommended account using strict tiered provider priority.
 * Tier N is only probed when all accounts in tiers 0..N-1 are unavailable, blocked, or incompatible.
 * Within each tier, accounts are ranked by the existing compareDispatchQuota rule
 * (weekly window preferred, then earliest upcoming reset).
 */
export async function selectRecommendedAccount(
  policy: RecommendedAccountPolicy,
  sources: RecommendedAccountSources,
  excluded: ReadonlySet<string> = new Set(),
): Promise<ResolvedRecommendedAccount> {
  if (!policy.providers.length) {
    throw new Error("推荐账号模式至少需要选择一个提供商。");
  }
  const now = sources.now ? sources.now() : Date.now();
  const skipped: string[] = [];

  for (const rule of policy.providers) {
    const whitelist = rule.accountIds?.length ? new Set(rule.accountIds) : undefined;
    const isExcluded = (accountId: string) =>
      excluded.has(accountId) || excluded.has(`${rule.provider}:${accountId}`);

    if (rule.provider === "codex") {
      const availableIds = (await sources.listCodexAccountIds()).filter(
        (id) => (!whitelist || whitelist.has(id)) && !isExcluded(id),
      );
      if (!availableIds.length) {
        skipped.push("codex · 无可用登录账号");
        continue;
      }
      const probed = await Promise.all(
        availableIds.map(async (accountId, index) => {
          try {
            const { quota, models, defaultModelId } = await sources.codex(accountId);
            const summary = codexDispatchQuota(quota);
            if (summary.blocked) throw new Error(summary.blocked);
            const modelId = rule.modelId
              ? models.includes(rule.modelId)
                ? rule.modelId
                : undefined
              : (defaultModelId && models.includes(defaultModelId) ? defaultModelId : models[0]);
            if (!modelId) {
              throw new Error(rule.modelId ? `模型 ${rule.modelId} 不可用` : "没有可用的 Codex 登录模型");
            }
            return { accountId, modelId, quota: summary, index };
          } catch (error) {
            return { reason: `codex:${accountId} · ${errorText(error)}` };
          }
        }),
      );
      for (const item of probed) if ("reason" in item && item.reason) skipped.push(item.reason);
      const ready = probed.filter((item): item is { accountId: string; modelId: string; quota: DispatchQuota; index: number } => "accountId" in item);
      ready.sort((a, b) => compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index);
      if (ready[0]) {
        return {
          provider: "codex",
          accountId: ready[0].accountId,
          modelId: ready[0].modelId,
          skipped,
        };
      }
      continue;
    }

    if (rule.provider === "antigravity") {
      const available = (await sources.listAntigravityAccounts()).filter(
        (item) => (!whitelist || whitelist.has(item.id)) && !isExcluded(item.id),
      );
      if (!available.length) {
        skipped.push("antigravity · 无已登录账号");
        continue;
      }
      const probed = await Promise.all(
        available.map(async (account, index) => {
          try {
            const { quota, catalog } = await sources.agy(account.id, account.generation);
            const targetId = rule.modelId ?? catalog.modelId;
            const model = targetId
              ? catalog.models.find((m) => m.id === targetId)
              : catalog.models[0];
            if (!model) {
              throw new Error(rule.modelId ? `模型 ${rule.modelId} 不可用` : "没有可用的 Antigravity 模型");
            }
            const summary = agyDispatchQuota(quota, model);
            if (summary.blocked) throw new Error(summary.blocked);
            return { accountId: account.id, generation: account.generation, modelId: model.id, quota: summary, index };
          } catch (error) {
            return { reason: `antigravity:${account.id} · ${errorText(error)}` };
          }
        }),
      );
      for (const item of probed) if ("reason" in item && item.reason) skipped.push(item.reason);
      const ready = probed.filter(
        (item): item is { accountId: string; generation: string; modelId: string; quota: DispatchQuota; index: number } =>
          "accountId" in item,
      );
      ready.sort((a, b) => compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index);
      if (ready[0]) {
        return {
          provider: "antigravity",
          accountId: ready[0].accountId,
          generation: ready[0].generation,
          modelId: ready[0].modelId,
          skipped,
        };
      }
      continue;
    }

    // Grok
    const available = (await sources.listGrokAccounts()).filter(
      (item) => (!whitelist || whitelist.has(item.id)) && !isExcluded(item.id),
    );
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
