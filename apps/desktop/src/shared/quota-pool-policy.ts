import { nextDispatchQuotaResetAt } from "./operator-dispatch-quota";
import type { AntigravityAccountQuota, AntigravityAccountView, CoreAvailabilitySnapshot, GrokAccountQuota, GrokAccountQuotaResult, GrokApiKeyView, ThreadSummary } from "./ipc";
import { canUseOpenAIAccountCredentials, type OpenAIAccount } from "./openai-account";
import { codexAccountIdForThread, isCodexAuthThread } from "./codex-auth-thread";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { ModelRef } from "./agent-orchestration";
import type { QuotaPoolProvider } from "./quota-pool";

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
