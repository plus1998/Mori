import type { GrokAccountQuotaResult } from "../shared/ipc";
import { normalizePoolIds, type QuotaPoolsState, type QuotaPoolListState, type QuotaPoolProvider } from "../shared/quota-pool";
export { QUOTA_POOL_PROVIDERS, type QuotaPoolProvider, type QuotaPoolsState, type QuotaPoolListState } from "../shared/quota-pool";

export const QUOTA_POOL_PROVIDER_ICONS: Record<QuotaPoolProvider, string> = {
  codex: "./agent-icons/codex.ico",
  antigravity: "./agent-icons/gemini.png",
  grok: "./agent-icons/grok.ico",
};

export const QUOTA_POOL_STORAGE_KEYS: Record<QuotaPoolProvider, string> = {
  codex: "eco.codex-quota-pool.v1",
  antigravity: "eco.antigravity-quota-pool.v1",
  grok: "eco.grok-quota-pool.v1",
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readQuotaPoolForProvider(
  provider: QuotaPoolProvider,
  storage?: Storage,
): QuotaPoolListState {
  try {
    storage ??= window.localStorage;
    const key = QUOTA_POOL_STORAGE_KEYS[provider];
    let raw = storage.getItem(key);
    if (provider === "grok" && raw === null) {
      const legacyKey = "eco.cursor-quota-pool.v1";
      raw = storage.getItem(legacyKey);
    }
    return { ids: raw === null ? [] : normalizePoolIds(JSON.parse(raw)) };
  } catch (error) {
    return { ids: [], error: errorMessage(error) };
  }
}

export function readLegacyQuotaPools(storage?: Storage): QuotaPoolsState {
  return {
    codex: readQuotaPoolForProvider("codex", storage),
    antigravity: readQuotaPoolForProvider("antigravity", storage),
    grok: readQuotaPoolForProvider("grok", storage),
  };
}

export { quotaPoolProviderLabel, resolveQuotaPoolSwitchPolicy, canSwitchCodexAccount, canSwitchAntigravityAccount, canSwitchGrokAccount, antigravityQuotaResetIsDue, grokQuotaResetIsDue, resolveEffectiveGrokQuotaResult, type QuotaPoolSwitchPolicy, type QuotaPoolSwitchPolicyInput, type QuotaPoolBlockReason } from "../shared/quota-pool-policy";

// Session-scoped cache for real-time sync and in-flight dedupe across Composer, Quota Pool, and Settings
// (persisted snapshots are loaded from GrokApiKeyView.quota).
const grokQuotaSessionCache = new Map<string, GrokAccountQuotaResult>();
const grokQuotaListeners = new Set<() => void>();
const grokQuotaInFlight = new Map<string, Promise<GrokAccountQuotaResult>>();

function notifyGrokQuotaListeners(): void {
  for (const listener of grokQuotaListeners) listener();
}

export function subscribeCachedGrokQuota(listener: () => void): () => void {
  grokQuotaListeners.add(listener);
  return () => {
    grokQuotaListeners.delete(listener);
  };
}

export function getCachedGrokQuota(accountId: string): GrokAccountQuotaResult | undefined {
  return grokQuotaSessionCache.get(accountId);
}

export function setCachedGrokQuota(accountId: string, result: GrokAccountQuotaResult): void {
  grokQuotaSessionCache.set(accountId, result);
  notifyGrokQuotaListeners();
}

export function deleteCachedGrokQuota(accountId: string): void {
  if (!grokQuotaSessionCache.delete(accountId)) return;
  notifyGrokQuotaListeners();
}

export function clearCachedGrokQuotas(): void {
  if (!grokQuotaSessionCache.size) return;
  grokQuotaSessionCache.clear();
  notifyGrokQuotaListeners();
}

export function fetchCachedGrokQuota(
  accountId: string,
  query: (id: string) => Promise<GrokAccountQuotaResult>,
): Promise<GrokAccountQuotaResult> {
  const existing = grokQuotaInFlight.get(accountId);
  if (existing) return existing;
  const pending = Promise.resolve()
    .then(() => query(accountId))
    .then((result) => {
      setCachedGrokQuota(accountId, result);
      return result;
    })
    .finally(() => {
      if (grokQuotaInFlight.get(accountId) === pending) {
        grokQuotaInFlight.delete(accountId);
      }
    });
  grokQuotaInFlight.set(accountId, pending);
  return pending;
}
