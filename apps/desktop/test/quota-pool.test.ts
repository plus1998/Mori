import { DatabaseSync } from "node:sqlite";
import { QuotaPoolStore } from "../src/main/quota-pool-store";
import { afterEach, describe, expect, test } from "bun:test";
import type { CoreAvailabilitySnapshot, ThreadSummary } from "../src/shared/ipc";
import type { OpenAIAccount } from "../src/shared/openai-account";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import {
  QUOTA_POOL_PROVIDER_ICONS,
  QUOTA_POOL_STORAGE_KEYS,
  antigravityQuotaResetIsDue,
  canSwitchAntigravityAccount,
  canSwitchCodexAccount,
  canSwitchGrokAccount,
  clearCachedGrokQuotas,
  grokQuotaResetIsDue,
  deleteCachedGrokQuota,
  fetchCachedGrokQuota,
  getCachedGrokQuota,
  readLegacyQuotaPools,
  readQuotaPoolForProvider,
  resolveEffectiveGrokQuotaResult,
  resolveQuotaPoolSwitchPolicy,
  setCachedGrokQuota,
  subscribeCachedGrokQuota,
  type QuotaPoolSwitchPolicyInput,
} from "../src/renderer/quota-pool";
import { summarizeGrokQuota } from "../src/renderer/GrokQuotaControl";

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.get(key) ?? null;
  }
  key(index: number) {
    return [...this.store.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
}

const allAvailable: CoreAvailabilitySnapshot = {
  antigravity: { available: true },
  claude: { available: true },
  codex: { available: true },
  pi: { available: true },
  grok: { available: true },
};

function baseInput(overrides: Partial<QuotaPoolSwitchPolicyInput> = {}): QuotaPoolSwitchPolicyInput {
  return {
    moriOpen: false,
    activeThread: undefined,
    composerCoreKind: "codex",
    composerAntigravity: false,
    composerAntigravityAccountId: undefined,
    composerGrokAccountId: undefined,
    composerCodexModel: undefined,
    canEditComposerConfig: true,
    canEditComposerModel: true,
    isStarting: false,
    isSavingSettings: false,
    coreAvailability: allAvailable,
    ...overrides,
  };
}

afterEach(() => {
  clearCachedGrokQuotas();
});

describe("quota pool storage", () => {
  test("preserves legacy Codex storage key and isolates Antigravity and Grok pools", () => {
    const storage = new MemoryStorage();
    expect(QUOTA_POOL_STORAGE_KEYS.codex).toBe("eco.codex-quota-pool.v1");

    storage.setItem(QUOTA_POOL_STORAGE_KEYS.codex, JSON.stringify(["codex-1", "codex-1", "codex-2"]));
    storage.setItem(QUOTA_POOL_STORAGE_KEYS.antigravity, JSON.stringify(["agy-1", "agy-2", "agy-1"]));
    storage.setItem(QUOTA_POOL_STORAGE_KEYS.grok, JSON.stringify(["cur-1"]));

    const pools = readLegacyQuotaPools(storage);
    expect(pools.codex).toEqual({ ids: ["codex-1", "codex-2"] });
    expect(pools.antigravity).toEqual({ ids: ["agy-1", "agy-2"] });
    expect(pools.grok).toEqual({ ids: ["cur-1"] });

    // Removing an account updates only that provider's pool
    storage.setItem(QUOTA_POOL_STORAGE_KEYS.codex, JSON.stringify(["codex-2"]));
    expect(readQuotaPoolForProvider("codex", storage)).toEqual({ ids: ["codex-2"] });
    expect(readQuotaPoolForProvider("antigravity", storage)).toEqual({ ids: ["agy-1", "agy-2"] });
  });

  test("migration is idempotent, preserves an emptied pool and imports the old Cursor key", () => {
    const db = new DatabaseSync(":memory:");
    const store = new QuotaPoolStore(db);
    expect(store.snapshot().codex.error).toBeTruthy();
    const storage = new MemoryStorage();
    storage.setItem("eco.cursor-quota-pool.v1", JSON.stringify(["old"]));
    const legacy = readLegacyQuotaPools(storage);
    expect(store.snapshot(legacy).grok.ids).toEqual(["old"]);
    store.setMember("grok", "old", false);
    store.setMember("codex", "a", true);
    store.setMember("codex", "b", true);
    expect(new QuotaPoolStore(db).snapshot(legacy)).toEqual({
      codex: { ids: ["a", "b"] }, grok: { ids: [] }, antigravity: { ids: [] },
    });
    db.close();
  });

  test("reports corrupted storage only for the affected provider", () => {
    const storage = new MemoryStorage();
    storage.setItem(QUOTA_POOL_STORAGE_KEYS.grok, "not-json");
    storage.setItem(QUOTA_POOL_STORAGE_KEYS.codex, JSON.stringify(["codex-1"]));

    const pools = readLegacyQuotaPools(storage);
    expect(pools.codex.error).toBeUndefined();
    expect(pools.codex.ids).toEqual(["codex-1"]);
    expect(pools.grok.error).toBeTruthy();
    expect(pools.grok.ids).toEqual([]);
  });
});

describe("resolveQuotaPoolSwitchPolicy", () => {
  test("unstarted conversation allows switching harness and account across all available providers", () => {
    const policy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        composerCoreKind: "codex",
        composerCodexModel: { providerId: "openai", modelId: "gpt-5", accountId: "codex-a" },
      }),
    );

    expect(policy.initialTab).toBe("codex");
    expect(policy.currentHarness).toBe("codex");
    expect(policy.canSwitchHarness).toBe(true);
    expect(policy.currentAccountByTab).toEqual({
      codex: "codex-a",
      antigravity: undefined,
      grok: undefined,
    });
    expect(policy.blockedByTab).toEqual({
      codex: undefined,
      antigravity: undefined,
      grok: undefined,
    });
  });

  test("unstarted conversation defaults initialTab to Antigravity or Grok when active in composer", () => {
    const agyPolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        composerCoreKind: "acp",
        composerAntigravity: true,
        composerAntigravityAccountId: "agy-1",
      }),
    );
    expect(agyPolicy.initialTab).toBe("antigravity");
    expect(agyPolicy.currentHarness).toBe("antigravity");
    expect(agyPolicy.currentAccountByTab.antigravity).toBe("agy-1");
    expect(agyPolicy.blockedByTab).toEqual({ codex: undefined, antigravity: undefined, grok: undefined });

    const grokPolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        composerCoreKind: "acp",
        composerAntigravity: false,
        composerGrokAccountId: "cur-1",
      }),
    );
    expect(grokPolicy.initialTab).toBe("grok");
    expect(grokPolicy.currentHarness).toBe("grok");
    expect(grokPolicy.currentAccountByTab.grok).toBe("cur-1");
    expect(grokPolicy.blockedByTab).toEqual({ codex: undefined, antigravity: undefined, grok: undefined });
  });

  test("unstarted conversation blocks only unavailable harnesses without blocking others", () => {
    const policy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        coreAvailability: {
          ...allAvailable,
          antigravity: { available: false },
          grok: { available: false, reason: "Grok CLI not found" },
        },
      }),
    );

    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.antigravity).toEqual({ kind: "harnessUnavailable", provider: "antigravity" });
    expect(policy.blockedByTab.grok).toEqual({
      kind: "harnessUnavailable",
      provider: "grok",
      detail: "Grok CLI not found",
    });
  });

  test("existing Codex Login thread allows switching Codex accounts and handing off to other available harnesses", () => {
    const thread = {
      coreKind: "codex",
      status: "idle",
      runtimeConfig: {
        orchestrationSelection: {
          mainModel: { providerId: "openai", modelId: "gpt-5", accountId: "codex-a" },
          mainPrompt: { mode: "builtin" },
          subagents: { mode: "none" },
        },
      },
    } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">;

    const policy = resolveQuotaPoolSwitchPolicy(baseInput({ activeThread: thread }));
    expect(policy.initialTab).toBe("codex");
    expect(policy.canSwitchHarness).toBe(true);
    expect(policy.currentAccountByTab.codex).toBe("codex-a");
    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.antigravity).toBeUndefined();
    expect(policy.blockedByTab.grok).toBeUndefined();
  });

  test("existing Codex thread using custom provider allows handing off to Codex Login and other harnesses when idle", () => {
    const thread = {
      coreKind: "codex",
      status: "idle",
      runtimeConfig: {
        orchestrationSelection: {
          mainModel: { providerId: "custom-provider", modelId: "foo" },
          mainPrompt: { mode: "builtin" },
          subagents: { mode: "none" },
        },
      },
    } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">;

    const policy = resolveQuotaPoolSwitchPolicy(baseInput({ activeThread: thread }));
    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.antigravity).toBeUndefined();
    expect(policy.blockedByTab.grok).toBeUndefined();

    const busyPolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({ activeThread: thread, canEditComposerConfig: false }),
    );
    expect(busyPolicy.blockedByTab.codex).toEqual({ kind: "conversationBusy" });
  });

  test("existing Grok thread allows switching Grok accounts and handing off to other available harnesses", () => {
    const thread = {
      coreKind: "acp",
      acpAgentId: "grok",
      status: "idle",
      runtimeConfig: {
        grokAccountId: "cur-a",
      },
    } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">;

    const policy = resolveQuotaPoolSwitchPolicy(
      baseInput({ activeThread: thread, composerCoreKind: "acp", composerGrokAccountId: "cur-a" }),
    );
    expect(policy.initialTab).toBe("grok");
    expect(policy.canSwitchHarness).toBe(true);
    expect(policy.currentAccountByTab.grok).toBe("cur-a");
    expect(policy.blockedByTab.grok).toBeUndefined();
    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.antigravity).toBeUndefined();
  });

  test("existing idle Antigravity thread allows switching Antigravity accounts via context handoff and preserves currentAccountId", () => {
    const thread = {
      coreKind: "acp",
      acpAgentId: "antigravity",
      status: "idle",
      runtimeConfig: {
        antigravityAccountId: "agy-a",
      },
    } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">;

    const policy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        activeThread: thread,
        composerCoreKind: "acp",
        composerAntigravity: true,
        composerAntigravityAccountId: "agy-a",
      }),
    );
    expect(policy.initialTab).toBe("antigravity");
    expect(policy.canSwitchHarness).toBe(true);
    expect(policy.currentAccountByTab.antigravity).toBe("agy-a");
    expect(policy.blockedByTab.antigravity).toBeUndefined();
    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.grok).toBeUndefined();
  });

  test("existing idle Claude thread allows cross-harness takeover while busy thread and Mori view block switching", () => {
    const claudePolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        activeThread: { coreKind: "claude", status: "idle" } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">,
        composerCoreKind: "claude",
      }),
    );
    expect(claudePolicy.canSwitchHarness).toBe(true);
    expect(claudePolicy.blockedByTab.codex).toBeUndefined();
    expect(claudePolicy.blockedByTab.antigravity).toBeUndefined();
    expect(claudePolicy.blockedByTab.grok).toBeUndefined();

    const busyPolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        activeThread: { coreKind: "claude", status: "running" } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">,
        composerCoreKind: "claude",
        canEditComposerConfig: false,
      }),
    );
    expect(busyPolicy.canSwitchHarness).toBe(false);
    expect(busyPolicy.blockedByTab.codex).toEqual({ kind: "conversationBusy" });
    expect(busyPolicy.blockedByTab.antigravity).toEqual({ kind: "conversationBusy" });
    expect(busyPolicy.blockedByTab.grok).toEqual({ kind: "conversationBusy" });

    const moriPolicy = resolveQuotaPoolSwitchPolicy(baseInput({ moriOpen: true }));
    expect(moriPolicy.blockedByTab).toEqual({
      codex: { kind: "moriOpen" },
      antigravity: { kind: "moriOpen" },
      grok: { kind: "moriOpen" },
    });
  });
});

describe("account usability, reset detection and cache helpers", () => {
  test("validates Codex, Antigravity and Grok switchability", () => {
    const codexAccount = {
      id: "codex-1",
      name: "Codex 1",
      proxyMode: "system",
      isLoggedIn: true,
      authState: "configured",
      hasProfileData: false,
      createdAt: "2026-11-30",
    } as OpenAIAccount;
    expect(canSwitchCodexAccount(codexAccount)).toBe(true);
    expect(
      canSwitchCodexAccount({
        ...codexAccount,
        quotaRefresh: { authRequired: true, failedAt: 1, error: "relogin" },
      }),
    ).toBe(false);

    expect(
      canSwitchAntigravityAccount({
        id: "agy-1",
        name: "AGY 1",
        proxyMode: "system",
        connected: true,
        webHasSession: false,
      }),
    ).toBe(true);
    expect(
      canSwitchAntigravityAccount({
        id: "agy-2",
        name: "AGY 2",
        proxyMode: "system",
        connected: false,
        webHasSession: true,
      }),
    ).toBe(false);

    expect(
      canSwitchGrokAccount({
        id: "cur-1",
        name: "Grok 1",
        enabled: true,
        apiKeyPreview: "ck_***",
        createdAt: "2026-11-30",
        updatedAt: "2026-11-30",
      }),
    ).toBe(true);
    expect(
      canSwitchGrokAccount({
        id: "cur-2",
        name: "Grok 2",
        enabled: false,
        apiKeyPreview: "ck_***",
        createdAt: "2026-11-30",
        updatedAt: "2026-11-30",
      }),
    ).toBe(false);
    expect(
      canSwitchGrokAccount({
        id: "cur-3",
        name: "Grok 3",
        enabled: true,
        apiKeyPreview: "",
        oauthExpiresAt: 0,
        createdAt: "2026-11-30",
        updatedAt: "2026-11-30",
      }),
    ).toBe(false);
  });

  test("detects reset due for Antigravity and Grok and caches Grok quotas", () => {
    expect(
      antigravityQuotaResetIsDue(
        {
          fetchedAt: 1_000,
          windows: [{ id: "w1", group: "gemini", name: "5h", window: "5h", remainingFraction: 0.5, resetAt: 2_000 }],
        },
        2_500,
      ),
    ).toBe(true);
    expect(
      antigravityQuotaResetIsDue(
        {
          fetchedAt: 2_500,
          windows: [{ id: "w1", group: "gemini", name: "5h", window: "5h", remainingFraction: 1, resetAt: 2_000 }],
        },
        3_000,
      ),
    ).toBe(false);

    expect(
      grokQuotaResetIsDue(
        { planType: "pro", fetchedAt: 1_000, resetAt: 2_000, buckets: [{ kind: "total", usedPercent: 40 }] },
        2_000,
      ),
    ).toBe(true);

    setCachedGrokQuota("cur-1", {
      ok: true,
      quota: { planType: "pro", fetchedAt: 1_000, buckets: [{ kind: "total", usedPercent: 20 }] },
    });
    expect(getCachedGrokQuota("cur-1")).toEqual({
      ok: true,
      quota: { planType: "pro", fetchedAt: 1_000, buckets: [{ kind: "total", usedPercent: 20 }] },
    });
  });

  test("all new quota pool i18n keys exist in both zh-CN and en-US", () => {
    const keys = [
      "codexQuotaPool.removeAccount",
      "codexQuotaPool.switchHarnessHint",
      "codexQuotaPool.moriOpen",
      "codexQuotaPool.differentHarness",
      "codexQuotaPool.unsupportedThreadHarness",
      "codexQuotaPool.codexNonLoginThread",
      "codexQuotaPool.antigravityExistingThread",
      "codexQuotaPool.harnessUnavailable",
      "codexQuotaPool.harnessUnavailableDetail",
      "codexQuotaPool.noCodexModels",
      "grokQuota.accountQuota",
    ] as const;
    expect(QUOTA_POOL_PROVIDER_ICONS).toEqual({
      codex: "./agent-icons/codex.ico",
      antigravity: "./agent-icons/gemini.png",
      grok: "./agent-icons/grok.ico",
    });
    for (const key of keys) {
      expect(i18nCatalogs["zh-CN"].translation[key]).toBeTruthy();
      expect(i18nCatalogs["en-US"].translation[key]).toBeTruthy();
    }
  });

  test("deduplicates concurrent Grok quota fetches, notifies subscribers, and summarizes remaining percent", async () => {
    let calls = 0;
    let notifications = 0;
    const unsubscribe = subscribeCachedGrokQuota(() => {
      notifications += 1;
    });
    const gate = Promise.withResolvers<void>();
    try {
      const fetcher = async () => {
        calls += 1;
        await gate.promise;
        return {
          ok: true as const,
          quota: {
            planType: "Free",
            fetchedAt: 5_000,
            resetAt: 10_000,
            buckets: [{ kind: "total" as const, usedPercent: 52 }],
          },
        };
      };
      const first = fetchCachedGrokQuota("cur-dedupe", fetcher);
      const second = fetchCachedGrokQuota("cur-dedupe", fetcher);
      gate.resolve();
      const [r1, r2] = await Promise.all([first, second]);
      expect(calls).toBe(1);
      expect(r1).toEqual(r2);
      expect(notifications).toBe(1);
      expect(getCachedGrokQuota("cur-dedupe")).toEqual(r1);

      expect(summarizeGrokQuota(r1.ok ? r1.quota : undefined)).toEqual({
        remaining: 48,
        percent: 48,
        miniWindows: [{ usedPercent: 52 }],
      });
      expect(
        summarizeGrokQuota({
          planType: "pro",
          fetchedAt: 1,
          buckets: [
            { kind: "total", usedPercent: 20.4 },
            { kind: "auto", usedPercent: 87.6 },
          ],
        }),
      ).toEqual({
        remaining: 12.4,
        percent: 12,
        miniWindows: [{ usedPercent: 20.4 }, { usedPercent: 87.6 }],
      });

      deleteCachedGrokQuota("cur-dedupe");
      expect(getCachedGrokQuota("cur-dedupe")).toBeUndefined();
      expect(notifications).toBe(2);
    } finally {
      unsubscribe();
    }
  });

  test("resolves effective Grok quota between persisted snapshots and live session cache", () => {
    const older = {
      planType: "Free",
      fetchedAt: 1_000,
      buckets: [{ kind: "total" as const, usedPercent: 20 }],
    };
    const newer = {
      planType: "Free",
      fetchedAt: 2_000,
      buckets: [{ kind: "total" as const, usedPercent: 55 }],
    };

    expect(resolveEffectiveGrokQuotaResult(undefined, undefined)).toBeUndefined();
    expect(resolveEffectiveGrokQuotaResult(undefined, older)).toEqual({ ok: true, quota: older });
    expect(resolveEffectiveGrokQuotaResult({ ok: true, quota: newer }, older)).toEqual({ ok: true, quota: newer });
    expect(resolveEffectiveGrokQuotaResult({ ok: true, quota: older }, newer)).toEqual({ ok: true, quota: newer });
    expect(resolveEffectiveGrokQuotaResult({ ok: false, code: "quotaRequestFailed" }, newer)).toEqual({
      ok: false,
      code: "quotaRequestFailed",
    });
  });
});

test("Antigravity pool refreshes count and unavailable windows at their next reset", () => {
  const bucket = { id: "d", group: "Gemini Models", name: "", window: "daily", resetAt: 200 };
  const quota = { fetchedAt: 100, windows: [], countedBuckets: [{ ...bucket, remainingAmount: 0 }] };
  expect(antigravityQuotaResetIsDue(quota, 199)).toBe(false);
  expect(antigravityQuotaResetIsDue(quota, 200)).toBe(true);
  expect(antigravityQuotaResetIsDue({ ...quota, fetchedAt: 201 }, 201)).toBe(false);
  expect(antigravityQuotaResetIsDue({ fetchedAt: 100, windows: [], unavailableBuckets: [bucket] }, 200)).toBe(true);
});
