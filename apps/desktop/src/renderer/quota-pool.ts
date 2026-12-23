import { nextDispatchQuotaResetAt } from "../shared/operator-dispatch-quota";
import type {
  AntigravityAccountQuota,
  AntigravityAccountView,
  CoreAvailabilitySnapshot,
  GrokAccountQuota,
  GrokAccountQuotaResult,
  GrokApiKeyView,
  ThreadSummary,
} from "../shared/ipc";
import { canUseOpenAIAccountCredentials, type OpenAIAccount } from "../shared/openai-account";
import { codexAccountIdForThread, isCodexAuthThread } from "../shared/codex-auth-thread";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { ModelRef } from "../shared/agent-orchestration";

export const QUOTA_POOL_PROVIDERS = ["codex", "antigravity", "grok"] as const;
export type QuotaPoolProvider = (typeof QUOTA_POOL_PROVIDERS)[number];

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

export interface QuotaPoolListState {
  ids: string[];
  error?: string;
}

export type QuotaPoolsState = Record<QuotaPoolProvider, QuotaPoolListState>;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readQuotaPoolForProvider(
  provider: QuotaPoolProvider,
  storage: Storage = window.localStorage,
): QuotaPoolListState {
  try {
    const key = QUOTA_POOL_STORAGE_KEYS[provider];
    let raw = storage.getItem(key);
    if (provider === "grok" && raw === null) {
      const legacyKey = "eco.cursor-quota-pool.v1";
      raw = storage.getItem(legacyKey);
      if (raw !== null) {
        storage.setItem(key, raw);
        storage.removeItem(legacyKey);
      }
    }
    if (raw === null) return { ids: [] };
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && id.trim())) {
      throw new Error(`Invalid ${provider} quota pool data.`);
    }
    return { ids: [...new Set(value)] };
  } catch (error) {
    return { ids: [], error: errorMessage(error) };
  }
}

export function readAllQuotaPools(storage: Storage = window.localStorage): QuotaPoolsState {
  return {
    codex: readQuotaPoolForProvider("codex", storage),
    antigravity: readQuotaPoolForProvider("antigravity", storage),
    grok: readQuotaPoolForProvider("grok", storage),
  };
}

export function writeQuotaPoolForProvider(
  provider: QuotaPoolProvider,
  ids: string[],
  storage: Storage = window.localStorage,
): string[] {
  const normalized = [...new Set(ids.filter((id) => typeof id === "string" && id.trim().length > 0))];
  storage.setItem(QUOTA_POOL_STORAGE_KEYS[provider], JSON.stringify(normalized));
  return normalized;
}

export type QuotaPoolBlockReason =
  | { kind: "moriOpen" }
  | { kind: "conversationBusy" }
  | { kind: "codexNonLoginThread" }
  | { kind: "antigravityExistingThread" }
  | { kind: "differentHarness"; currentHarnessLabel: string }
  | { kind: "unsupportedThreadHarness"; currentHarnessLabel: string }
  | { kind: "harnessUnavailable"; provider: QuotaPoolProvider; detail?: string };

export interface QuotaPoolSwitchPolicyInput {
  moriOpen: boolean;
  activeThread:
    | (Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig"> & {
        status?: ThreadSummary["status"];
      })
    | undefined;
  composerCoreKind: CoreKind;
  composerAntigravity: boolean;
  composerAntigravityAccountId: string | undefined;
  composerGrokAccountId: string | undefined;
  composerCodexModel: ModelRef | undefined;
  canEditComposerConfig: boolean;
  canEditComposerModel: boolean;
  isStarting: boolean;
  isSavingSettings: boolean;
  coreAvailability: CoreAvailabilitySnapshot | undefined;
}

export interface QuotaPoolSwitchPolicy {
  initialTab: QuotaPoolProvider;
  currentHarness: QuotaPoolProvider | undefined;
  canSwitchHarness: boolean;
  currentAccountByTab: Record<QuotaPoolProvider, string | undefined>;
  blockedByTab: Record<QuotaPoolProvider, QuotaPoolBlockReason | undefined>;
}

export function quotaPoolProviderLabel(provider: QuotaPoolProvider): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "antigravity":
      return "Antigravity";
    case "grok":
      return "Grok";
  }
}

function harnessLabelForThread(thread: Pick<ThreadSummary, "coreKind" | "acpAgentId">): string {
  switch (thread.coreKind) {
    case "acp":
      return thread.acpAgentId === "antigravity" ? "Antigravity" : "Grok";
    case "codex":
      return "Codex";
    case "claude":
      return "Claude";
    case "pi":
      return "Pi";
    default:
      return "Harness";
  }
}

export function resolveQuotaPoolSwitchPolicy(input: QuotaPoolSwitchPolicyInput): QuotaPoolSwitchPolicy {
  const {
    moriOpen,
    activeThread,
    composerCoreKind,
    composerAntigravity,
    composerAntigravityAccountId,
    composerGrokAccountId,
    composerCodexModel,
    canEditComposerConfig,
    canEditComposerModel,
    isStarting,
    isSavingSettings,
    coreAvailability,
  } = input;

  const currentHarness: QuotaPoolProvider | undefined = moriOpen
    ? undefined
    : activeThread
      ? activeThread.coreKind === "codex"
        ? "codex"
        : activeThread.coreKind === "acp"
          ? activeThread.acpAgentId === "antigravity"
            ? "antigravity"
            : "grok"
          : undefined
      : composerAntigravity
        ? "antigravity"
        : composerCoreKind === "acp"
          ? "grok"
          : composerCoreKind === "codex"
            ? "codex"
            : undefined;

  const initialTab: QuotaPoolProvider = currentHarness ?? "codex";

  const currentAccountByTab: Record<QuotaPoolProvider, string | undefined> = {
    codex: moriOpen
      ? undefined
      : activeThread
        ? codexAccountIdForThread(activeThread)
        : composerCoreKind === "codex" && composerCodexModel?.providerId === "openai"
          ? composerCodexModel.accountId
          : undefined,
    antigravity: moriOpen
      ? undefined
      : activeThread
        ? activeThread.acpAgentId === "antigravity"
          ? activeThread.runtimeConfig?.antigravityAccountId
          : undefined
        : composerAntigravity
          ? composerAntigravityAccountId
          : undefined,
    grok: moriOpen
      ? undefined
      : activeThread
        ? activeThread.coreKind === "acp" && activeThread.acpAgentId !== "antigravity"
          ? activeThread.runtimeConfig?.grokAccountId
          : undefined
        : composerCoreKind === "acp" && !composerAntigravity
          ? composerGrokAccountId
          : undefined,
  };

  if (moriOpen) {
    return {
      initialTab,
      currentHarness: undefined,
      canSwitchHarness: false,
      currentAccountByTab,
      blockedByTab: {
        codex: { kind: "moriOpen" },
        antigravity: { kind: "moriOpen" },
        grok: { kind: "moriOpen" },
      },
    };
  }

  // Unstarted conversation: can switch both harness and account for any available harness.
  if (!activeThread) {
    const blockedForDraft = (provider: QuotaPoolProvider): QuotaPoolBlockReason | undefined => {
      if (isStarting || isSavingSettings) return { kind: "conversationBusy" };
      if (provider === "codex" && coreAvailability?.codex.available === false) {
        return {
          kind: "harnessUnavailable",
          provider,
          ...(coreAvailability.codex.reason ? { detail: coreAvailability.codex.reason } : {}),
        };
      }
      if (provider === "antigravity" && coreAvailability && coreAvailability.antigravity?.available !== true) {
        return { kind: "harnessUnavailable", provider };
      }
      if (provider === "grok" && coreAvailability && coreAvailability.grok.available !== true) {
        return {
          kind: "harnessUnavailable",
          provider,
          ...(coreAvailability.grok.reason ? { detail: coreAvailability.grok.reason } : {}),
        };
      }
      return undefined;
    };

    return {
      initialTab,
      currentHarness,
      canSwitchHarness: true,
      currentAccountByTab,
      blockedByTab: {
        codex: blockedForDraft("codex"),
        antigravity: blockedForDraft("antigravity"),
        grok: blockedForDraft("grok"),
      },
    };
  }

  // Existing conversation: can switch accounts within the same harness OR hand off to another
  // available harness when idle (cross-Harness context takeover).
  const canSwitchNow = Boolean(
    canEditComposerConfig &&
      !isStarting &&
      !isSavingSettings &&
      activeThread.status !== "awaiting_plan",
  );
  const blockedForExisting = (provider: QuotaPoolProvider): QuotaPoolBlockReason | undefined => {
    if (provider === "codex" && currentHarness === "codex" && isCodexAuthThread(activeThread)) {
      if (!canEditComposerModel || isStarting || isSavingSettings) return { kind: "conversationBusy" };
      return undefined;
    }
    if (!canSwitchNow) {
      return { kind: "conversationBusy" };
    }
    if (provider === "codex" && coreAvailability?.codex.available === false) {
      return {
        kind: "harnessUnavailable",
        provider: "codex",
        ...(coreAvailability.codex.reason ? { detail: coreAvailability.codex.reason } : {}),
      };
    }
    if (provider === "antigravity" && coreAvailability && coreAvailability.antigravity?.available !== true) {
      return {
        kind: "harnessUnavailable",
        provider: "antigravity",
      };
    }
    if (provider === "grok" && coreAvailability && coreAvailability.grok.available !== true) {
      return {
        kind: "harnessUnavailable",
        provider: "grok",
        ...(coreAvailability.grok.reason ? { detail: coreAvailability.grok.reason } : {}),
      };
    }
    return undefined;
  };

  return {
    initialTab,
    currentHarness,
    canSwitchHarness: canSwitchNow,
    currentAccountByTab,
    blockedByTab: {
      codex: blockedForExisting("codex"),
      antigravity: blockedForExisting("antigravity"),
      grok: blockedForExisting("grok"),
    },
  };
}

export function canSwitchCodexAccount(account: OpenAIAccount): boolean {
  return !account.quotaRefresh?.authRequired && canUseOpenAIAccountCredentials(account);
}

export function canSwitchAntigravityAccount(account: AntigravityAccountView): boolean {
  return account.connected;
}

export function canSwitchGrokAccount(account: GrokApiKeyView): boolean {
  return account.enabled && account.oauthExpiresAt !== 0;
}

export function antigravityQuotaResetIsDue(quota: AntigravityAccountQuota | undefined, now: number): boolean {
  if (!quota) return false;
  const reset = nextDispatchQuotaResetAt(quota);
  return reset !== undefined && reset <= now;
}

export function grokQuotaResetIsDue(quota: GrokAccountQuota | undefined, now: number): boolean {
  if (!quota || quota.resetAt === undefined) return false;
  return quota.resetAt <= now && quota.fetchedAt < quota.resetAt;
}

export function resolveEffectiveGrokQuotaResult(
  cached: GrokAccountQuotaResult | undefined,
  persisted: GrokAccountQuota | undefined,
): GrokAccountQuotaResult | undefined {
  if (cached && persisted) {
    if (cached.ok && cached.quota.fetchedAt >= persisted.fetchedAt) return cached;
    if (!cached.ok) return cached;
    return { ok: true, quota: persisted };
  }
  return cached ?? (persisted ? { ok: true, quota: persisted } : undefined);
}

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
