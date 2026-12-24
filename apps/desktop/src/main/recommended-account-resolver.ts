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

export const ACCOUNT_BURST_MS = 30_000;

export type CurrentAccount = Pick<ResolvedRecommendedAccount, "provider" | "accountId">;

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

type BatchLoads = Record<RecommendableProvider, Map<string, number>>;

export interface RecommendedAccountSelector {
  (
    policy: RecommendedAccountPolicy,
    sources: RecommendedAccountSources,
    excluded?: ReadonlySet<string>,
    current?: CurrentAccount,
  ): Promise<ResolvedRecommendedAccount>;
  recommendAntigravity(
    rule: Pick<RecommendedProviderRule, "modelId" | "thinkingLevel">,
    sources: AntigravityRecommendationSources,
    options?: {
      now?: number;
      eligible?: (id: string) => boolean;
      accountLoads?: ReadonlyMap<string, number>;
      continuing?: boolean;
    },
  ): Promise<Awaited<ReturnType<typeof recommendAntigravityAccount>>>;
}

// Share reservations across overlapping allocations (assistant, operator, and
// Multi-Agents). Back-to-back calls after an earlier batch completes start fresh
// with weekly reset order unless the caller passes explicit active burst loads.
export function createRecommendedAccountSelector(): RecommendedAccountSelector {
  let batch: { until: number; pending: number; loads: BatchLoads } | undefined;
  const withBatch = async <T>(now: number, run: (loads: BatchLoads) => Promise<T>): Promise<T> => {
    if (!batch || !batch.pending || now >= batch.until) {
      batch = {
        until: now + ACCOUNT_BURST_MS,
        pending: 0,
        loads: { codex: new Map(), antigravity: new Map(), grok: new Map() },
      };
    }
    const group = batch;
    group.pending++;
    try {
      return await run(group.loads);
    } finally {
      group.pending--;
    }
  };

  const select = ((
    policy: RecommendedAccountPolicy,
    sources: RecommendedAccountSources,
    excluded?: ReadonlySet<string>,
    current?: CurrentAccount,
  ) =>
    withBatch((sources.now ?? Date.now)(), (loads) =>
      selectRecommendedAccount(policy, sources, excluded, current, loads),
    )) as RecommendedAccountSelector;

  select.recommendAntigravity = (rule, sources, options = {}) => {
    const now = options.now ?? Date.now();
    return withBatch(now, (loads) =>
      recommendAntigravityAccount(rule, sources, {
        ...options,
        now,
        ...(options.continuing ? {} : { reservations: loads.antigravity }),
      }),
    );
  };

  return select;
}

function takeAccount<T extends { accountId: string; quota: DispatchQuota; index: number }>(
  ready: T[], now: number, reservations?: Map<string, number>, active?: ReadonlyMap<string, number>,
): T | undefined {
  const load = (id: string) => (reservations?.get(id) ?? 0) + (active?.get(id) ?? 0);
  ready.sort((a, b) => load(a.accountId) - load(b.accountId) ||
    compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index);
  const winner = ready.shift();
  // Reserve synchronously before another resolved quota probe can select the same account.
  if (winner && reservations) reservations.set(winner.accountId, (reservations.get(winner.accountId) ?? 0) + 1);
  return winner;
}

export type AntigravityRecommendationSources = Pick<RecommendedAccountSources, "listAntigravityAccounts" | "agy">;

export async function recommendAntigravityAccount(
  rule: Pick<RecommendedProviderRule, "modelId" | "thinkingLevel">,
  sources: AntigravityRecommendationSources,
  options: {
    now?: number;
    eligible?: (id: string) => boolean;
    accountLoads?: ReadonlyMap<string, number>;
    continuing?: boolean;
    reservations?: Map<string, number>;
  } = {},
) {
  const { now = Date.now(), eligible = () => true, accountLoads } = options;
  const skipped: string[] = [];
  const allAccounts = await sources.listAntigravityAccounts();
  const available = allAccounts.filter(({ id }) => eligible(id));
  if (!available.length) {
    skipped.push(
      allAccounts.length > 0
        ? "antigravity · 所选账号范围内无可用已登录账号"
        : "antigravity · 无已登录账号",
    );
  }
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
        const summary = agyDispatchQuota(quota, model, options.continuing ? "continue" : "recommend");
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
  const winner = takeAccount(ready, now, options.reservations, accountLoads);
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
 * An existing thread checks its own binding first. New selections use weekly reset order.
 */
export async function selectRecommendedAccount(
  policy: RecommendedAccountPolicy,
  sources: RecommendedAccountSources,
  excluded: ReadonlySet<string> = new Set(),
  current?: CurrentAccount,
  batch?: BatchLoads,
): Promise<ResolvedRecommendedAccount> {
  if (!policy.providers.length) {
    throw new Error("推荐账号模式至少需要选择一个提供商。");
  }
  const clock = sources.now ?? Date.now;
  const skipped: string[] = [];

  // Probe only the bound account on continuation. If unusable, run the normal
  // provider order without querying that same account twice.
  const boundRule = current && policy.providers.find(rule =>
    rule.provider === current.provider && (!rule.accountIds?.length || rule.accountIds.includes(current.accountId)) &&
    !excluded.has(current.accountId) && !excluded.has(recommendedAccountExclusionKey(current.provider, current.accountId)));
  const passes = policy.providers.map(rule => ({ rule, continuing: false }));
  if (boundRule) passes.unshift({ rule: boundRule, continuing: true });
  for (const { rule, continuing } of passes) {
    const reservations = continuing ? undefined : batch?.[rule.provider];
    const whitelist = rule.accountIds?.length ? new Set(rule.accountIds) : undefined;
    const eligible = (id: string) =>
      (rule !== boundRule || (id === current?.accountId) === continuing) &&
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
            const summary = codexDispatchQuota(quota, subscription, continuing ? "continue" : "recommend");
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
      const winner = takeAccount(ready, clock(), reservations);
      if (winner) {
        return {
          provider: "codex",
          accountId: winner.accountId,
          modelId: winner.modelId,
          ...(winner.reasoningEffort ? { reasoningEffort: winner.reasoningEffort } : {}),
          skipped,
        };
      }
      continue;
    }

    if (rule.provider === "antigravity") {
      const result = await recommendAntigravityAccount(rule, sources, {
        now: clock(), eligible, continuing, ...(reservations ? { reservations } : {}),
      });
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
    while (ready.length) {
      const candidate = takeAccount(ready, clock(), reservations)!;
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
        if (reservations) reservations.set(candidate.accountId, reservations.get(candidate.accountId)! - 1);
        skipped.push(`grok:${candidate.accountId} · ${errorText(error)}`);
      }
    }
  }

  throw new Error(`无可用推荐账号 · ${skipped.join("，")}`);
}

export function recommendedAccountExclusionKey(provider: RecommendableProvider, accountId: string): string {
  return `${provider}:${accountId}`;
}
