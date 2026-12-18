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
  canSwitchCursorAccount,
  clearCachedCursorQuotas,
  cursorQuotaResetIsDue,
  deleteCachedCursorQuota,
  fetchCachedCursorQuota,
  getCachedCursorQuota,
  readAllQuotaPools,
  readQuotaPoolForProvider,
  resolveEffectiveCursorQuotaResult,
  resolveQuotaPoolSwitchPolicy,
  setCachedCursorQuota,
  subscribeCachedCursorQuota,
  writeQuotaPoolForProvider,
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
  cursor: { available: true },
};

function baseInput(overrides: Partial<QuotaPoolSwitchPolicyInput> = {}): QuotaPoolSwitchPolicyInput {
  return {
    moriOpen: false,
    activeThread: undefined,
    composerCoreKind: "codex",
    composerAntigravity: false,
    composerAntigravityAccountId: undefined,
    composerCursorAccountId: undefined,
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
  clearCachedCursorQuotas();
});

describe("quota pool storage", () => {
  test("preserves legacy Codex storage key and isolates Antigravity and Cursor pools", () => {
    const storage = new MemoryStorage();
    expect(QUOTA_POOL_STORAGE_KEYS.codex).toBe("eco.codex-quota-pool.v1");

    storage.setItem(QUOTA_POOL_STORAGE_KEYS.codex, JSON.stringify(["codex-1", "codex-1", "codex-2"]));
    writeQuotaPoolForProvider("antigravity", ["agy-1", "agy-2", "agy-1"], storage);
    writeQuotaPoolForProvider("cursor", ["cur-1"], storage);

    const pools = readAllQuotaPools(storage);
    expect(pools.codex).toEqual({ ids: ["codex-1", "codex-2"] });
    expect(pools.antigravity).toEqual({ ids: ["agy-1", "agy-2"] });
    expect(pools.cursor).toEqual({ ids: ["cur-1"] });

    // Removing an account updates only that provider's pool
    writeQuotaPoolForProvider("codex", ["codex-2"], storage);
    expect(readQuotaPoolForProvider("codex", storage)).toEqual({ ids: ["codex-2"] });
    expect(readQuotaPoolForProvider("antigravity", storage)).toEqual({ ids: ["agy-1", "agy-2"] });
  });

  test("reports corrupted storage only for the affected provider", () => {
    const storage = new MemoryStorage();
    storage.setItem(QUOTA_POOL_STORAGE_KEYS.cursor, "not-json");
    writeQuotaPoolForProvider("codex", ["codex-1"], storage);

    const pools = readAllQuotaPools(storage);
    expect(pools.codex.error).toBeUndefined();
    expect(pools.codex.ids).toEqual(["codex-1"]);
    expect(pools.cursor.error).toBeTruthy();
    expect(pools.cursor.ids).toEqual([]);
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
      cursor: undefined,
    });
    expect(policy.blockedByTab).toEqual({
      codex: undefined,
      antigravity: undefined,
      cursor: undefined,
    });
  });

  test("unstarted conversation defaults initialTab to Antigravity or Cursor when active in composer", () => {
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
    expect(agyPolicy.blockedByTab).toEqual({ codex: undefined, antigravity: undefined, cursor: undefined });

    const cursorPolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        composerCoreKind: "acp",
        composerAntigravity: false,
        composerCursorAccountId: "cur-1",
      }),
    );
    expect(cursorPolicy.initialTab).toBe("cursor");
    expect(cursorPolicy.currentHarness).toBe("cursor");
    expect(cursorPolicy.currentAccountByTab.cursor).toBe("cur-1");
    expect(cursorPolicy.blockedByTab).toEqual({ codex: undefined, antigravity: undefined, cursor: undefined });
  });

  test("unstarted conversation blocks only unavailable harnesses without blocking others", () => {
    const policy = resolveQuotaPoolSwitchPolicy(
      baseInput({
        coreAvailability: {
          ...allAvailable,
          antigravity: { available: false },
          cursor: { available: false, reason: "Cursor CLI not found" },
        },
      }),
    );

    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.antigravity).toEqual({ kind: "harnessUnavailable", provider: "antigravity" });
    expect(policy.blockedByTab.cursor).toEqual({
      kind: "harnessUnavailable",
      provider: "cursor",
      detail: "Cursor CLI not found",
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
    expect(policy.blockedByTab.cursor).toBeUndefined();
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
    expect(policy.blockedByTab.cursor).toBeUndefined();

    const busyPolicy = resolveQuotaPoolSwitchPolicy(
      baseInput({ activeThread: thread, canEditComposerConfig: false }),
    );
    expect(busyPolicy.blockedByTab.codex).toEqual({ kind: "conversationBusy" });
  });

  test("existing Cursor thread allows switching Cursor accounts and handing off to other available harnesses", () => {
    const thread = {
      coreKind: "acp",
      acpAgentId: "cursor",
      status: "idle",
      runtimeConfig: {
        cursorAccountId: "cur-a",
      },
    } as Pick<ThreadSummary, "coreKind" | "acpAgentId" | "runtimeConfig" | "status">;

    const policy = resolveQuotaPoolSwitchPolicy(
      baseInput({ activeThread: thread, composerCoreKind: "acp", composerCursorAccountId: "cur-a" }),
    );
    expect(policy.initialTab).toBe("cursor");
    expect(policy.canSwitchHarness).toBe(true);
    expect(policy.currentAccountByTab.cursor).toBe("cur-a");
    expect(policy.blockedByTab.cursor).toBeUndefined();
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
    expect(policy.blockedByTab.cursor).toBeUndefined();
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
    expect(claudePolicy.blockedByTab.cursor).toBeUndefined();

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
    expect(busyPolicy.blockedByTab.cursor).toEqual({ kind: "conversationBusy" });

    const moriPolicy = resolveQuotaPoolSwitchPolicy(baseInput({ moriOpen: true }));
    expect(moriPolicy.blockedByTab).toEqual({
      codex: { kind: "moriOpen" },
      antigravity: { kind: "moriOpen" },
      cursor: { kind: "moriOpen" },
    });
  });
});

describe("account usability, reset detection and cache helpers", () => {
  test("validates Codex, Antigravity and Cursor switchability", () => {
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
      canSwitchCursorAccount({
        id: "cur-1",
        name: "Cursor 1",
        enabled: true,
        apiKeyPreview: "ck_***",
        createdAt: "2026-11-30",
        updatedAt: "2026-11-30",
      }),
    ).toBe(true);
    expect(
      canSwitchCursorAccount({
        id: "cur-2",
        name: "Cursor 2",
        enabled: false,
        apiKeyPreview: "ck_***",
        createdAt: "2026-11-30",
        updatedAt: "2026-11-30",
      }),
    ).toBe(false);
    expect(
      canSwitchCursorAccount({
        id: "cur-3",
        name: "Cursor 3",
        enabled: true,
        apiKeyPreview: "",
        oauthExpiresAt: 0,
        createdAt: "2026-11-30",
        updatedAt: "2026-11-30",
      }),
    ).toBe(false);
  });

  test("detects reset due for Antigravity and Cursor and caches Cursor quotas", () => {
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
      cursorQuotaResetIsDue(
        { planType: "pro", fetchedAt: 1_000, resetAt: 2_000, buckets: [{ kind: "total", usedPercent: 40 }] },
        2_000,
      ),
    ).toBe(true);

    setCachedCursorQuota("cur-1", {
      ok: true,
      quota: { planType: "pro", fetchedAt: 1_000, buckets: [{ kind: "total", usedPercent: 20 }] },
    });
    expect(getCachedCursorQuota("cur-1")).toEqual({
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
      cursor: "./agent-icons/grok.ico",
    });
    for (const key of keys) {
      expect(i18nCatalogs["zh-CN"].translation[key]).toBeTruthy();
      expect(i18nCatalogs["en-US"].translation[key]).toBeTruthy();
    }
  });

  test("deduplicates concurrent Grok quota fetches, notifies subscribers, and summarizes remaining percent", async () => {
    let calls = 0;
    let notifications = 0;
    const unsubscribe = subscribeCachedCursorQuota(() => {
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
      const first = fetchCachedCursorQuota("cur-dedupe", fetcher);
      const second = fetchCachedCursorQuota("cur-dedupe", fetcher);
      gate.resolve();
      const [r1, r2] = await Promise.all([first, second]);
      expect(calls).toBe(1);
      expect(r1).toEqual(r2);
      expect(notifications).toBe(1);
      expect(getCachedCursorQuota("cur-dedupe")).toEqual(r1);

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

      deleteCachedCursorQuota("cur-dedupe");
      expect(getCachedCursorQuota("cur-dedupe")).toBeUndefined();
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

    expect(resolveEffectiveCursorQuotaResult(undefined, undefined)).toBeUndefined();
    expect(resolveEffectiveCursorQuotaResult(undefined, older)).toEqual({ ok: true, quota: older });
    expect(resolveEffectiveCursorQuotaResult({ ok: true, quota: newer }, older)).toEqual({ ok: true, quota: newer });
    expect(resolveEffectiveCursorQuotaResult({ ok: true, quota: older }, newer)).toEqual({ ok: true, quota: newer });
    expect(resolveEffectiveCursorQuotaResult({ ok: false, code: "quotaRequestFailed" }, newer)).toEqual({
      ok: false,
      code: "quotaRequestFailed",
    });
  });
});
