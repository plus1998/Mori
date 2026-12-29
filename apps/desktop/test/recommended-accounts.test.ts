import { DatabaseSync } from "node:sqlite";
import { QuotaPoolStore } from "../src/main/quota-pool-store";
import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
  recommendedPolicySummary,
  validateRecommendedAccountPolicy,
} from "../src/shared/recommended-accounts";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import {
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  type OperatorDispatchDefaults,
  type ProjectProfileRecord,
} from "../src/shared/im-operator";
import { validateOperatorPolicyBundle } from "../src/shared/im-operator-policy-validator";
import { createRecommendedAccountSelector, recommendAntigravityAccount, selectRecommendedAccount, type RecommendedAccountSources } from "../src/main/recommended-account-resolver";
import { MoriAssistantStore, parseAssistantSettings } from "../src/main/mori-assistant-store";
import { selectDispatch, type DispatchProbe } from "../src/main/operator-dispatch-selection";
import { OperatorStore } from "../src/main/operator-store";

const now = Date.now();
const early = now + 3_600_000;
const late = now + 7_200_000;

function codexQuota(weeklyRemaining: number, resetAfterSeconds: number, allowed = true) {
  return {
    planType: "plus",
    email: "",
    fetchedAt: now,
    rateLimit: {
      allowed,
      limitReached: !allowed,
      primaryWindow: {
        limitWindowSeconds: 604_800,
        usedPercent: 100 - weeklyRemaining,
        resetAt: 0,
        resetAfterSeconds,
      },
      secondaryWindow: {
        limitWindowSeconds: 18_000,
        usedPercent: 10,
        resetAt: Math.floor(early / 1000),
        resetAfterSeconds: 0,
      },
    },
  };
}

function agyQuota(remainingFraction: number, resetAt = early) {
  return {
    fetchedAt: now,
    windows: [
      {
        id: "w1",
        name: "Weekly",
        group: "Gemini Models",
        window: "weekly" as const,
        remainingFraction,
        resetAt,
      },
    ],
  };
}

function baseSources(overrides: Partial<RecommendedAccountSources> = {}): RecommendedAccountSources {
  return {
    pools: { codex: { ids: ["c1", "c2"] }, antigravity: { ids: ["a1", "a2"] }, grok: { ids: ["gr1"] } },
    now: () => now,
    listCodexAccountIds: () => ["c1", "c2"],
    codex: async (id) => ({
      quota: id === "c1" ? codexQuota(80, 7200) : codexQuota(50, 3600),
      models: ["gpt-6-luna", "gpt-5"],
      defaultModelId: "gpt-6-luna",
    }),
    listAntigravityAccounts: () => [{ id: "a1", generation: "g1" }],
    agy: async () => ({
      quota: agyQuota(0.9, early - 1000),
      catalog: {
        modelId: "gemini-pro",
        models: [{ id: "gemini-pro", displayName: "Gemini Pro" }],
        thinkingLevels: [],
      },
    }),
    listGrokAccounts: () => [{ id: "gr1", generation: "v1" }],
    grok: async () => ({
      fetchedAt: now,
      resetAt: late,
      buckets: [{ kind: "total", usedPercent: 20 }],
    }),
    grokModels: async () => [{ id: "grok-4", displayName: "Grok 4", current: true, default: true }],
    ...overrides,
  };
}

test("validates recommendable providers only and rejects empty or unsupported providers", () => {
  expect(validateRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY).ok).toBe(true);
  expect(validateRecommendedAccountPolicy({ providers: [] }).ok).toBe(false);
  expect(validateRecommendedAccountPolicy({ providers: [{ provider: "claude" }] }).ok).toBe(false);
  expect(validateRecommendedAccountPolicy({ providers: [{ provider: "pi" }] }).ok).toBe(false);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "codex" }, { provider: "codex" }],
    }).ok,
  ).toBe(false);
  const deduped = validateRecommendedAccountPolicy({
    providers: [{ provider: "codex", modelId: " gpt-6-luna ", accountIds: ["a", "a", " b "] }],
  });
  expect(deduped.ok).toBe(true);
  if (deduped.ok) {
    expect(deduped.value.providers[0]).toEqual({
      provider: "codex",
      modelId: "gpt-6-luna",
    });
  }
});

test("strict tiered priority only probes the highest usable tier, preferring the earliest weekly reset", async () => {
  let agyCalled = false;
  let grokCalled = false;
  const picked = await selectRecommendedAccount(
    { providers: [{ provider: "codex" }, { provider: "antigravity" }, { provider: "grok" }] },
    baseSources({
      agy: async () => {
        agyCalled = true;
        throw new Error("should not probe agy");
      },
      grok: async () => {
        grokCalled = true;
        throw new Error("should not probe grok");
      },
    }),
  );
  // c2 resets an hour earlier despite having less quota.
  expect(picked).toMatchObject({ provider: "codex", accountId: "c2", modelId: "gpt-6-luna" });
  expect(agyCalled).toBe(false);
  expect(grokCalled).toBe(false);
});

test("reordering priority to antigravity -> codex strictly prefers antigravity even if codex is available", async () => {
  let codexCalled = false;
  const picked = await selectRecommendedAccount(
    { providers: [{ provider: "antigravity" }, { provider: "codex" }] },
    baseSources({
      codex: async () => {
        codexCalled = true;
        throw new Error("should not probe codex");
      },
    }),
  );
  expect(picked).toMatchObject({
    provider: "antigravity",
    accountId: "a1",
    generation: "g1",
    modelId: "gemini-pro",
  });
  expect(codexCalled).toBe(false);
});

test("falls through to next tier honestly when all accounts in preferred tier are blocked or excluded", async () => {
  const picked = await selectRecommendedAccount(
    { providers: [{ provider: "codex" }, { provider: "antigravity" }] },
    baseSources({
      codex: async (id) => ({
        quota: id === "c1" ? codexQuota(3, 3600) : codexQuota(80, 3600, false),
        models: ["gpt-6-luna"],
      }),
    }),
  );
  expect(picked.provider).toBe("antigravity");
  expect(picked.accountId).toBe("a1");
  expect(picked.skipped.join(" ")).toContain("5%");
  expect(picked.skipped.join(" ")).toContain("限额");

  const withExclusion = await selectRecommendedAccount(
    { providers: [{ provider: "codex" }, { provider: "grok" }] },
    baseSources(),
    new Set(["codex:c1", "codex:c2"]),
  );
  expect(withExclusion.provider).toBe("grok");
  expect(withExclusion.accountId).toBe("gr1");
  expect(withExclusion.modelId).toBe("grok-4");
});

test("respects quota pool membership, optional modelId, and fails honestly when all tiers fail", async () => {
  const picked = await selectRecommendedAccount(
    { providers: [{ provider: "codex", modelId: "gpt-5" }] },
    baseSources({ pools: { ...baseSources().pools, codex: { ids: ["c1"] } } }),
  );
  expect(picked).toMatchObject({ provider: "codex", accountId: "c1", modelId: "gpt-5" });

  await expect(
    selectRecommendedAccount(
      { providers: [{ provider: "codex", modelId: "missing-model" }, { provider: "antigravity" }] },
      baseSources({
        listAntigravityAccounts: () => [],
      }),
    ),
  ).rejects.toThrow("无可用推荐账号");
});

test("MoriAssistantStore defaults new configs to recommended while preserving legacy manual configs", async () => {
  expect(DEFAULT_MORI_ASSISTANT_SETTINGS.accountMode).toBe("recommended");
  expect(DEFAULT_MORI_ASSISTANT_SETTINGS.recommendedAccounts.providers.map((p) => p.provider)).toEqual([
    "codex",
    "antigravity",
    "grok",
  ]);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-rec-store-"));
  try {
    const file = path.join(dir, "assistant.json");
    const legacyState = {
      version: 1,
      settings: {
        name: "Mori",
        agent: "codex",
        modelSource: "chatgpt",
        model: "gpt-6-luna",
        accountIds: ["legacy-acc"],
        providerId: "",
        reasoningEffort: "high",
        instructions: "hi",
        enabled: true,
      },
      sessions: [],
      draft: "",
      taskIds: [],
      sourceByMessage: {},
    };
    await fs.writeFile(file, JSON.stringify(legacyState), "utf8");
    const store = new MoriAssistantStore(file);
    await store.load();
    expect(store.state.settings.accountMode).toBe("manual");
    expect(store.state.settings.accountIds).toEqual(["legacy-acc"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("parseAssistantSettings validates recommended main and worker profiles", () => {
  const parsed = parseAssistantSettings({
    ...DEFAULT_MORI_ASSISTANT_SETTINGS,
    accountMode: "recommended",
    recommendedAccounts: { providers: [{ provider: "antigravity" }, { provider: "codex" }] },
    model: "",
    subtaskProfiles: [
      {
        name: "混选分身",
        agent: "codex",
        model: "",
        modelSource: "recommended",
        accountMode: "recommended",
        recommendedAccounts: { providers: [{ provider: "codex" }, { provider: "grok" }] },
      },
    ],
  });
  expect(parsed.accountMode).toBe("recommended");
  expect(parsed.subtaskProfiles[0]?.accountMode).toBe("recommended");
  expect(parsed.subtaskProfiles[0]?.modelSource).toBe("recommended");
  expect(parsed.subtaskProfiles[0]?.recommendedAccounts?.providers.map((p) => p.provider)).toEqual([
    "codex",
    "grok",
  ]);
  expect(() =>
    parseAssistantSettings({
      ...DEFAULT_MORI_ASSISTANT_SETTINGS,
      accountMode: "recommended",
      recommendedAccounts: { providers: [{ provider: "claude" }] },
    }),
  ).toThrow();
});

test("operator dispatch defaults, policy validator, and OperatorStore persist recommended policy", async () => {
  expect(DEFAULT_OPERATOR_DISPATCH_DEFAULTS.dispatchMode).toBe("recommended");
  const validated = validateOperatorPolicyBundle({
    ...DEFAULT_OPERATOR_POLICY_BUNDLE,
    dispatchDefaults: {
      coreKind: "codex",
      dispatchMode: "recommended",
      recommendedAccounts: { providers: [{ provider: "codex" }, { provider: "antigravity" }] },
      bashReviewMode: "allow_all",
    },
  });
  expect(validated.ok).toBe(true);
  expect(validated.normalized?.dispatchDefaults?.dispatchMode).toBe("recommended");

  const probe: DispatchProbe = async (candidate) => ({ candidate, quota: {} });
  const globalRec: OperatorDispatchDefaults = {
    coreKind: "codex",
    dispatchMode: "recommended",
    recommendedAccounts: { providers: [{ provider: "codex" }, { provider: "antigravity" }] },
    bashReviewMode: "allow_all",
  };
  const selectedGlobal = await selectDispatch(globalRec, "/repo", undefined, probe, {}, async (policy) => {
    expect(policy.providers.map((p) => p.provider)).toEqual(["codex", "antigravity"]);
    return { provider: "codex", accountId: "c1", modelId: "gpt-6-luna", skipped: [] };
  });
  expect(selectedGlobal).toEqual({
    coreKind: "codex",
    providerId: "openai",
    accountId: "c1",
    modelId: "gpt-6-luna",
    bashReviewMode: "allow_all",
    skipped: [],
  });

  // Project override with its own recommended policy
  const projectProfile = {
    defaultDispatchMode: "recommended",
    defaultRecommendedAccounts: { providers: [{ provider: "antigravity" }] },
    defaultBashReviewMode: "always",
  } as ProjectProfileRecord;
  const selectedProj = await selectDispatch(globalRec, "/repo", projectProfile, probe, {}, async (policy) => {
    expect(policy.providers.map((p) => p.provider)).toEqual(["antigravity"]);
    return { provider: "antigravity", accountId: "a1", generation: "g1", modelId: "gemini-pro", skipped: [] };
  });
  expect(selectedProj).toEqual({
    coreKind: "acp",
    antigravityAccountId: "a1",
    modelId: "gemini-pro",
    bashReviewMode: "always",
    skipped: [],
  });

  // SQLite round-trip
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-rec-op-"));
  try {
    const store = new OperatorStore(path.join(dir, "op.sqlite"));
    const saved = store.saveProjectProfile({
      projectPath: "/work/rec-proj",
      displayName: "RecProj",
      defaultDispatchMode: "recommended",
      defaultRecommendedAccounts: { providers: [{ provider: "grok" }, { provider: "codex" }] },
      enabledForOperator: true,
    });
    expect(saved.defaultDispatchMode).toBe("recommended");
    expect(saved.defaultRecommendedAccounts?.providers.map((p) => p.provider)).toEqual(["grok", "codex"]);
    store.close();
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("validates, resolves, and forwards per-provider reasoning effort / thinking level strictly", async () => {
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "codex", modelId: "gpt-6-luna", reasoningEffort: "high" }],
    }).ok,
  ).toBe(true);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "antigravity", modelId: "gemini-pro", thinkingLevel: "high" }],
    }).ok,
  ).toBe(true);
  // Reject missing modelId, wrong provider field, and Grok
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "codex", reasoningEffort: "high" }],
    }).ok,
  ).toBe(false);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "antigravity", thinkingLevel: "high" }],
    }).ok,
  ).toBe(false);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "codex", modelId: "gpt-6-luna", thinkingLevel: "high" }],
    }).ok,
  ).toBe(false);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "antigravity", modelId: "gemini-pro", reasoningEffort: "high" }],
    }).ok,
  ).toBe(false);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "grok", modelId: "grok-4", reasoningEffort: "high" }],
    }).ok,
  ).toBe(false);
  expect(
    validateRecommendedAccountPolicy({
      providers: [{ provider: "grok", modelId: "grok-4", thinkingLevel: "high" }],
    }).ok,
  ).toBe(false);

  expect(
    recommendedPolicySummary({
      providers: [
        { provider: "codex", modelId: "gpt-6-luna", reasoningEffort: "high" },
        { provider: "antigravity", modelId: "gemini-pro", thinkingLevel: "medium" },
      ],
    }),
  ).toBe("Codex (ChatGPT) (gpt-6-luna · high) → Antigravity (gemini-pro · medium)");

  // Codex passes reasoningEffort and skips unsupported effort cleanly to next tier
  const pickedCodex = await selectRecommendedAccount(
    { providers: [{ provider: "codex", modelId: "gpt-6-luna", reasoningEffort: "xhigh" }] },
    baseSources({
      codex: async () => ({
        quota: codexQuota(80, 3600),
        models: ["gpt-6-luna"],
        modelReasoningEfforts: { "gpt-6-luna": ["low", "high", "xhigh"] },
      }),
    }),
  );
  expect(pickedCodex).toMatchObject({
    provider: "codex",
    modelId: "gpt-6-luna",
    reasoningEffort: "xhigh",
  });

  const fellThroughToAgy = await selectRecommendedAccount(
    {
      providers: [
        { provider: "codex", modelId: "gpt-6-luna", reasoningEffort: "max" },
        { provider: "antigravity", modelId: "gemini-pro", thinkingLevel: "medium" },
      ],
    },
    baseSources({
      codex: async () => ({
        quota: codexQuota(80, 3600),
        models: ["gpt-6-luna"],
        modelReasoningEfforts: { "gpt-6-luna": ["low", "high"] },
      }),
      agy: async (_id, _gen, modelId) => {
        expect(modelId).toBe("gemini-pro");
        return {
          quota: agyQuota(0.8),
          catalog: {
            modelId: "gemini-pro",
            models: [{ id: "gemini-pro", displayName: "Gemini Pro" }],
            thinkingLevels: [
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
            ],
          },
        };
      },
    }),
  );
  expect(fellThroughToAgy).toMatchObject({
    provider: "antigravity",
    modelId: "gemini-pro",
    thinkingLevel: "medium",
  });
  expect(fellThroughToAgy.skipped.join(" ")).toContain("不支持思考强度 max");

  const probe: DispatchProbe = async (candidate) => ({ candidate, quota: {} });
  const dispatchSelCodex = await selectDispatch(
    {
      coreKind: "codex",
      dispatchMode: "recommended",
      recommendedAccounts: { providers: [{ provider: "codex", modelId: "gpt-6-luna", reasoningEffort: "high" }] },
      bashReviewMode: "allow_all",
    },
    "/repo",
    undefined,
    probe,
    {},
    async () => ({
      provider: "codex",
      accountId: "c1",
      modelId: "gpt-6-luna",
      reasoningEffort: "high",
      skipped: [],
    }),
  );
  expect(dispatchSelCodex.reasoningEffort).toBe("high");

  const dispatchSelAgy = await selectDispatch(
    {
      coreKind: "acp",
      dispatchMode: "recommended",
      recommendedAccounts: { providers: [{ provider: "antigravity", modelId: "gemini-pro", thinkingLevel: "medium" }] },
      bashReviewMode: "allow_all",
    },
    "/repo",
    undefined,
    probe,
    {},
    async () => ({
      provider: "antigravity",
      accountId: "a1",
      generation: "g1",
      modelId: "gemini-pro",
      thinkingLevel: "medium",
      skipped: [],
    }),
  );
  expect(dispatchSelAgy.antigravityThinkingLevel).toBe("medium");
});

test("Antigravity recommendation ranks only compatible accounts with usable quota for the requested model", async () => {
  const ids = ["missing", "blocked", "later", "winner", "tie", "offline"];
  const picked = await selectRecommendedAccount(
    { providers: [{ provider: "antigravity", modelId: "gemini-pro" }] },
    baseSources({
      pools: { ...baseSources().pools, antigravity: { ids } },
      listAntigravityAccounts: () => ids.map(id => ({ id, generation: `login-${id}` })),
      agy: async (id, generation, modelId) => {
        if (id === "offline") throw new Error("offline");
        expect(generation).toBe(`login-${id}`);
        expect(modelId).toBe("gemini-pro");
        return {
          quota: agyQuota(id === "blocked" ? 0.04 : 0.5, id === "later" ? late : early),
          catalog: {
            models: id === "missing" ? [] : [{ id: "gemini-pro", displayName: "Gemini Pro" }],
            thinkingLevels: [],
          },
        };
      },
    }),
  );
  expect(picked).toMatchObject({ accountId: "winner", generation: "login-winner", modelId: "gemini-pro" });
  expect(picked.skipped).toHaveLength(3);
});

test("Antigravity honors the quota pool and excludes earlier attempts before probing", async () => {
  const probes: string[] = [];
  const sources = baseSources();
  const picked = await selectRecommendedAccount(
    { providers: [{ provider: "antigravity" }] },
    {
      ...sources,
      pools: { ...sources.pools, antigravity: { ids: ["tried", "ready"] } },
      listAntigravityAccounts: () => ["outside", "tried", "ready"].map(id => ({ id, generation: id })),
      agy: async (id, generation) => {
        probes.push(id);
        return sources.agy(id, generation);
      },
    },
    new Set(["antigravity:tried"]),
  );
  expect(probes).toEqual(["ready"]);
  expect(picked.accountId).toBe("ready");
});

test("load balancing never picks an idle account with insufficient quota or an incompatible model", async () => {
  const result = await recommendAntigravityAccount({ modelId: "gemini-pro" }, {
    listAntigravityAccounts: () => ["limited", "incompatible", "busy"].map(id => ({ id, generation: id })),
    agy: async id => ({
      quota: agyQuota(id === "limited" ? 0.04 : 0.9),
      catalog: {
        models: id === "incompatible" ? [] : [{ id: "gemini-pro", displayName: "Gemini Pro" }],
        thinkingLevels: [],
      },
    }),
  }, { now, eligible: () => true, accountLoads: new Map([["busy", 2]]) });
  expect(result.selected?.accountId).toBe("busy");
  expect(result.skipped.join()).toContain("5%");
  expect(result.skipped.join()).toContain("模型 gemini-pro 不可用");
});

test("Codex ranks upcoming billing periods before weekly resets, then compares remaining quota", async () => {
  const day = 86_400_000;
  const ends = (delay: number) => ({ status: "available" as const, activeUntil: new Date(now + delay).toISOString(), willRenew: false });
  const balances = {
    firstReset: { quota: codexQuota(5, 30) },
    ample: { quota: codexQuota(95, 60) },
    later: { quota: codexQuota(75, 45), subscription: ends(7 * day) },
    renewing: { quota: codexQuota(10, 90), subscription: { ...ends(day / 2), willRenew: true } },
    sameEnd: { quota: codexQuota(8, 50), subscription: ends(day) },
    soon: { quota: codexQuota(12, 60), subscription: ends(day) },
    tie: { quota: codexQuota(30, 60), subscription: ends(day) },
    blocked: { quota: codexQuota(4, 60), subscription: ends(1000) },
    incompatible: { quota: codexQuota(90, 60), subscription: ends(2000) },
  };
  const sources = baseSources({
    pools: { ...baseSources().pools, codex: { ids: Object.keys(balances) } },
    listCodexAccountIds: () => Object.keys(balances),
    codex: async id => ({ ...balances[id as keyof typeof balances], models: id === "incompatible" ? [] : ["gpt"] }),
  });
  const policy = { providers: [{ provider: "codex" as const, modelId: "gpt" }] };
  const first = await selectRecommendedAccount(policy, sources);
  expect(first.accountId).toBe("renewing");
  expect(first.skipped.join()).toContain("5%");
  expect(first.skipped.join()).toContain("模型 gpt 不可用");
  const excluded = new Set([first.accountId]);
  for (const id of ["sameEnd", "tie", "soon", "later", "firstReset", "ample"]) {
    expect((await selectRecommendedAccount(policy, sources, excluded)).accountId).toBe(id);
    excluded.add(id);
  }
  expect((await selectRecommendedAccount({ providers: [{ provider: "antigravity" }, ...policy.providers] }, sources)).provider).toBe("antigravity");
});

test("Codex prioritizes a known billing date even when the renewal flag is missing", async () => {
  const result = await selectRecommendedAccount({ providers: [{ provider: "codex" }] }, baseSources({
    codex: async id => ({
      quota: codexQuota(90, id === "c1" ? 60 : 120),
      ...(id === "c2" ? { subscription: { status: "available" as const, activeUntil: new Date(early).toISOString() } } : {}),
      models: ["gpt"],
    }),
  }));
  expect(result.accountId).toBe("c2");
});

test("invalid, expired and distant Codex billing dates have no priority", async () => {
  const activeUntil = new Date(now + 60_000).toISOString();
  const available = { status: "available" as const, activeUntil, willRenew: false };
  for (const subscription of [
    { ...available, activeUntil: "invalid" },
    { ...available, activeUntil: new Date(now).toISOString() },
    { ...available, activeUntil: new Date(now + 7 * 86_400_000 + 1).toISOString() },
    { status: "unavailable" as const },
    { status: "error" as const },
  ]) {
    const result = await selectRecommendedAccount({ providers: [{ provider: "codex" }] }, baseSources({
      codex: async id => ({
        quota: codexQuota(id === "c1" ? 90 : 40, 60),
        ...(id === "c2" ? { subscription } : {}),
        models: ["gpt"],
      }),
    }));
    expect(result.accountId).toBe("c1");
  }
});

test("continuation keeps 2% weekly but below 2% seeks a replacement with at least 5%", async () => {
  const policy = { providers: [{ provider: "codex" as const }] };
  const current = { provider: "codex" as const, accountId: "c1" };
  const probes: string[] = [];
  let remaining = 2;
  let replacement = 5;
  const sources = baseSources({
    codex: async id => {
      probes.push(id);
      return { quota: id === "c1" ? codexQuota(remaining, 7200) : codexQuota(replacement, 60), models: ["gpt"] };
    },
  });
  expect((await selectRecommendedAccount(policy, sources, new Set(), current)).accountId).toBe("c1");
  expect(probes.splice(0)).toEqual(["c1"]);
  expect((await selectRecommendedAccount(policy, sources, new Set(["codex:c1"]), current)).accountId).toBe("c2");
  expect(probes.splice(0)).toEqual(["c2"]);
  remaining = 1.99;
  const next = await selectRecommendedAccount(policy, sources, new Set(), current);
  expect(next.accountId).toBe("c2");
  expect(next.skipped.join()).toContain("低于 2%");
  expect(probes).toEqual(["c1", "c2"]);
  replacement = 4.99;
  await expect(selectRecommendedAccount(policy, sources, new Set(), current)).rejects.toThrow("低于 5%");
});

test("continuation keeps 5% 5h quota but below 5% seeks a replacement with at least 10% 5h", async () => {
  const policy = { providers: [{ provider: "antigravity" as const }] };
  const current = { provider: "antigravity" as const, accountId: "a1" };
  let currentFiveHour = 0.05;
  let replacementFiveHour = 0.1;
  const makeAgy = (fiveHour: number, weeklyReset: number) => ({
    quota: {
      fetchedAt: now,
      windows: [
        { id: "h", name: "5h", group: "Gemini Models", window: "5h" as const, remainingFraction: fiveHour, resetAt: early },
        { id: "w", name: "Weekly", group: "Gemini Models", window: "weekly" as const, remainingFraction: 0.52, resetAt: weeklyReset },
      ],
    },
    catalog: {
      modelId: "gemini-pro",
      models: [{ id: "gemini-pro", displayName: "Gemini Pro" }],
      thinkingLevels: [],
    },
  });
  const sources = baseSources({
    listAntigravityAccounts: () => [{ id: "a1", generation: "g1" }, { id: "a2", generation: "g2" }],
    agy: async (id) => id === "a1" ? makeAgy(currentFiveHour, early) : makeAgy(replacementFiveHour, late),
  });
  expect((await selectRecommendedAccount(policy, sources, new Set(), current)).accountId).toBe("a1");
  currentFiveHour = 0.0499;
  const switched = await selectRecommendedAccount(policy, sources, new Set(), current);
  expect(switched.accountId).toBe("a2");
  expect(switched.skipped.join()).toContain("5 小时剩余额度低于 5%");
  replacementFiveHour = 0.0999;
  await expect(selectRecommendedAccount(policy, sources, new Set(), current)).rejects.toThrow("5 小时剩余额度低于 10%");
});

test("an existing Antigravity conversation keeps its quota even if a higher tier becomes usable", async () => {
  const current = { provider: "antigravity" as const, accountId: "a1" };
  const sources = baseSources();
  const policy = { providers: [{ provider: "codex" as const }, { provider: "antigravity" as const }] };
  const result = await selectRecommendedAccount(policy, {
    ...sources,
    agy: async (...args) => ({ ...await sources.agy(...args), quota: agyQuota(0.02) }),
  }, new Set(), current);
  expect(result.accountId).toBe("a1");
  sources.pools.antigravity.ids = ["other"];
  expect((await selectRecommendedAccount(policy, sources, new Set(), current)).accountId).toBe("c2");
});

test("only overlapping rapid allocations spread across usable accounts, never a continuing thread", async () => {
  const select = createRecommendedAccountSelector();
  const policy = { providers: [{ provider: "codex" as const }] };
  const sources = baseSources();
  const burst = await Promise.all([select(policy, sources), select(policy, sources), select(policy, sources)]);
  expect(burst.map(row => row.accountId)).toEqual(["c2", "c1", "c2"]);
  expect((await select(policy, sources)).accountId).toBe("c2");
  const current = { provider: "codex" as const, accountId: "c2" };
  const same = await Promise.all([select(policy, sources), select(policy, sources, new Set(), current)]);
  expect(same.map(row => row.accountId)).toEqual(["c2", "c2"]);
  const within = { ...sources, now: () => now + 29_999 };
  const concurrent = await Promise.all([select(policy, sources), select(policy, within)]);
  expect(concurrent.map(row => row.accountId)).toEqual(["c2", "c1"]);
  const later = { ...sources, now: () => now + 30_000 };
  const spaced = await Promise.all([select(policy, sources), select(policy, later)]);
  expect(spaced.map(row => row.accountId)).toEqual(["c2", "c2"]);
});

test("shared selector spreads overlapping assistant and Multi-Agents Antigravity allocations across accounts", async () => {
  const select = createRecommendedAccountSelector();
  const sources = baseSources({
    listAntigravityAccounts: () => [
      { id: "a1", generation: "g1" },
      { id: "a2", generation: "g2" },
    ],
    agy: async () => ({
      quota: agyQuota(0.8),
      catalog: { models: [{ id: "gemini-pro", displayName: "Gemini Pro" }], thinkingLevels: [] },
    }),
  });
  const [assistantPick, multiAgentPick] = await Promise.all([
    select({ providers: [{ provider: "antigravity", modelId: "gemini-pro" }] }, sources),
    select({ providers: [{ provider: "antigravity", modelId: "gemini-pro" }] }, sources),
  ]);
  expect(assistantPick.accountId).toBe("a1");
  expect(multiAgentPick.accountId).toBe("a2");
});

test("empty pools skip all probes including a bound account and never use an unlisted Grok key", async () => {
  const probes: string[] = [];
  const sources = baseSources({
    pools: { codex: { ids: [] }, antigravity: { ids: [], error: "读取失败" }, grok: { ids: ["gr1"] } },
    listCodexAccountIds: () => { throw new Error("unexpected Codex access"); },
    listAntigravityAccounts: () => { throw new Error("unexpected AGY access"); },
    listGrokAccounts: () => ["other", "gr1"].map(id => ({ id, generation: "1" })),
    grok: async id => { probes.push(id); return undefined; },
  });
  const policy = { providers: [{ provider: "codex" }, { provider: "antigravity" }, { provider: "grok" }] } as const;
  const selection = { providers: [...policy.providers] };
  const pick = await selectRecommendedAccount(selection, sources, new Set(), { provider: "codex", accountId: "c1" });
  expect(pick.accountId).toBe("gr1");
  expect(probes).toEqual(["gr1"]);
  sources.pools.grok.ids = [];
  await expect(selectRecommendedAccount(selection, sources)).rejects.toThrow(/额度池为空.*读取失败.*额度池为空/);
});

test("a provider read failure is reported and selection continues only through enabled pools", async () => {
  const result = await selectRecommendedAccount(
    { providers: [{ provider: "codex" }, { provider: "antigravity" }] },
    baseSources({ listCodexAccountIds: () => { throw new Error("offline"); } }),
  );
  expect(result.accountId).toBe("a1");
  expect(result.skipped.join()).toContain("offline");
});

test("invalid recommended dispatch settings cannot fall through to manual candidates", async () => {
  let probed = false;
  await expect(selectDispatch(
    { coreKind: "codex", dispatchMode: "recommended", bashReviewMode: "auto" },
    "/repo", undefined, async candidate => { probed = true; return { candidate, quota: {} }; },
  )).rejects.toThrow("推荐派发缺少提供商");
  expect(probed).toBe(false);
});

test("removing an account takes effect for continuation and dispatch without editing the policy", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const pools = new QuotaPoolStore(db);
    pools.snapshot({ codex: { ids: ["c1"] }, grok: { ids: [] }, antigravity: { ids: [] } });
    const probes: string[] = [];
    const sources = baseSources();
    const resolve = (policy: typeof DEFAULT_RECOMMENDED_ACCOUNT_POLICY) =>
      selectRecommendedAccount(policy, {
        ...sources, pools: pools.snapshot(),
        codex: id => { probes.push(id); return sources.codex(id); },
      }, new Set(), { provider: "codex", accountId: "c1" });
    expect((await resolve(DEFAULT_RECOMMENDED_ACCOUNT_POLICY)).accountId).toBe("c1");
    pools.setMember("codex", "c1", false);
    pools.setMember("codex", "c2", true);
    const dispatch = () => selectDispatch(DEFAULT_OPERATOR_DISPATCH_DEFAULTS, "/repo", undefined,
      async () => { throw new Error("unexpected manual selection"); }, {}, resolve);
    expect((await dispatch()).accountId).toBe("c2");
    pools.setMember("codex", "c2", false);
    await expect(dispatch()).rejects.toThrow("额度池为空");
    expect(probes).toEqual(["c1", "c2"]);
  } finally {
    db.close();
  }
});
