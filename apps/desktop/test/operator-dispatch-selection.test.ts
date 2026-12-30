import { expect, test } from "bun:test";
import {
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  dispatchCandidates,
  type OperatorDispatchDefaults,
  type ProjectProfileRecord,
} from "../src/shared/im-operator";
import { validateOperatorPolicyBundle } from "../src/shared/im-operator-policy-validator";
import { createDispatchProbe } from "../src/main/operator-dispatch-probe";
import { selectDispatch, type DispatchProbe } from "../src/main/operator-dispatch-selection";
import { selectRecommendedAccount } from "../src/main/recommended-account-resolver";
import { codexDispatchQuota } from "../src/shared/operator-dispatch-quota";

const now = Date.now();
const early = now + 3600000;
const late = now + 7200000;
const defaults: OperatorDispatchDefaults = {
  coreKind: "claude",
  bashReviewMode: "auto",
  additionalCandidates: [
    { coreKind: "codex", accountId: "A", providerId: "openai", modelId: "gpt" },
    { coreKind: "acp", antigravityAccountId: "B", modelId: "gemini" },
    { coreKind: "acp", antigravityAccountId: "B", modelId: "claude" },
    { coreKind: "acp", grokAccountId: "C", modelId: "grok" },
  ],
};

function codex(weekly: number, fiveHour: number) {
  return {
    planType: "plus",
    email: "",
    fetchedAt: now,
    rateLimit: {
      allowed: true,
      limitReached: false,
      primaryWindow: {
        limitWindowSeconds: 604800,
        usedPercent: 100 - weekly,
        resetAt: 0,
        resetAfterSeconds: 7200,
      },
      secondaryWindow: {
        limitWindowSeconds: 18000,
        usedPercent: 100 - fiveHour,
        resetAt: early / 1000,
        resetAfterSeconds: 0,
      },
    },
  };
}

test("policy keeps ordering and shared permission through normalization, legacy is one row", () => {
  const validate = (dispatchDefaults: OperatorDispatchDefaults) =>
    validateOperatorPolicyBundle({ ...DEFAULT_OPERATOR_POLICY_BUNDLE, dispatchDefaults });
  expect(validate(defaults).normalized?.dispatchDefaults).toEqual(defaults);
  const legacy = { coreKind: "pi", bashReviewMode: "always" } as const;
  expect(dispatchCandidates(validate(legacy).normalized!.dispatchDefaults!)).toEqual([{ coreKind: "pi" }]);
  expect(validate({ ...legacy, additionalCandidates: [{ coreKind: "pi" }] }).ok).toBe(false);
  expect(validate({ ...legacy, additionalCandidates: [{ coreKind: "acp", accountId: "A" }] }).ok).toBe(false);
});

test("weekly window supplies the reset independently of short reset and exact thresholds are usable", () => {
  for (const weekly of [4.99, 5, 5.01]) {
    const result = codexDispatchQuota(codex(weekly, 10));
    expect(result.resetAt).toBe(late);
    expect(result.fiveHourResetAt).toBe(early);
    expect(Boolean(result.blocked)).toBe(weekly < 5);
  }
  for (const fiveHour of [9.99, 10, 10.01]) {
    const result = codexDispatchQuota(codex(50, fiveHour));
    expect(Boolean(result.blocked)).toBe(fiveHour < 10);
  }
  for (const fiveHour of [4.99, 5, 5.01]) {
    const result = codexDispatchQuota(codex(50, fiveHour), undefined, "continue");
    expect(Boolean(result.blocked)).toBe(fiveHour < 5);
  }
  expect(codexDispatchQuota(codex(50, 9.99)).blocked).toBe("5 小时剩余额度低于 10%");
  expect(codexDispatchQuota(codex(50, 4.99), undefined, "continue").blocked).toBe("5 小时剩余额度低于 5%");
  expect(codexDispatchQuota(codex(50, 0)).blocked).toBe("5 小时额度已耗尽");
});

test("mixed dispatch uses per-model quota groups, one query per account and skips failed or removed models", async () => {
  let calls = 0;
  const probe = createDispatchProbe({
    defaults: () => ({}) as never,
    defaultGrok: () => undefined,
    checkRoute: () => {},
    codex: async () => ({ quota: codex(75, 25), models: ["gpt"] }),
    agy: async () => {
      calls++;
      return {
        catalog: { models: ["gemini", "claude"].map((id) => ({ id, displayName: id })), thinkingLevels: [] },
        quota: {
          fetchedAt: now,
          windows: [
            {
              id: "1",
              name: "Weekly",
              group: "Gemini Models",
              window: "weekly",
              remainingFraction: 0.0499,
              resetAt: early - 1,
            },
            {
              id: "2",
              name: "Weekly",
              group: "Claude and GPT Models",
              window: "weekly",
              remainingFraction: 0.05,
              resetAt: early,
            },
          ],
        },
      };
    },
    grokModels: async () => [],
    grok: async () => {
      throw new Error("断开连接");
    },
  });
  const result = await selectDispatch(
    {
      ...defaults,
      additionalCandidates: [
        ...defaults.additionalCandidates!,
        { coreKind: "acp", antigravityAccountId: "B", modelId: "removed" },
      ],
    },
    "/",
    undefined,
    probe,
  );
  // Codex has 25% left in its tightest window. Claude has just 5%, with an earlier reset.
  expect(result).toMatchObject({ antigravityAccountId: "B", modelId: "claude", bashReviewMode: "auto" });
  expect(calls).toBe(1);
  expect(result.skipped.join()).toContain("5%");
  expect(result.skipped.join()).toContain("断开连接");
  expect(result.skipped.join()).toContain("模型不可用");
});

test("weekly beats earlier non-weekly resets, then known resets, then stable order", async () => {
  const probe: DispatchProbe = async (candidate) => ({
    candidate,
    quota: candidate.grokAccountId
      ? { resetAt: early }
      : candidate.accountId || candidate.antigravityAccountId
        ? { weekly: 50, resetAt: late }
        : {},
  });
  expect((await selectDispatch(defaults, "/", undefined, probe)).accountId).toBe("A");
  const nonWeekly = {
    ...defaults,
    additionalCandidates: [{ coreKind: "pi" as const }, defaults.additionalCandidates![3]!],
  };
  expect((await selectDispatch(nonWeekly, "/", undefined, probe)).grokAccountId).toBe("C");
  expect(
    (await selectDispatch(nonWeekly, "/", undefined, async (candidate) => ({ candidate, quota: {} })))
      .coreKind,
  ).toBe("claude");
});

test("a project can override only permission or pin one candidate, and all blocked never starts another account", async () => {
  const probe: DispatchProbe = async (candidate) => ({
    candidate,
    quota: candidate.accountId ? { weekly: 50 } : {},
  });
  const project = { defaultBashReviewMode: "always" } as ProjectProfileRecord;
  expect(await selectDispatch(defaults, "/", project, probe)).toMatchObject({
    accountId: "A",
    bashReviewMode: "always",
  });
  const pinned = { ...project, defaultCoreKind: "acp" as const, defaultGrokAccountId: "C" };
  const result = await selectDispatch(defaults, "/", pinned, probe);
  expect(result).toEqual({ coreKind: "acp", grokAccountId: "C", bashReviewMode: "always", skipped: [] });
  await expect(
    selectDispatch(defaults, "/", pinned, async (candidate) => {
      expect(candidate.grokAccountId).toBe("C");
      return { candidate, quota: { blocked: "已耗尽" } };
    }),
  ).rejects.toThrow("已耗尽");
  await expect(
    selectDispatch(defaults, "/", undefined, async () => {
      throw new Error("查询失败");
    }),
  ).rejects.toThrow("无可用派发候选");
});

test("many Grok candidates do not launch model discovery until eligible for selection", async () => {
  const catalogs: string[] = [];
  const probe = createDispatchProbe({
    defaults: () => ({}) as never,
    defaultGrok: () => undefined,
    checkRoute: () => {},
    codex: async () => ({ quota: codex(75, 25), models: ["gpt"] }),
    agy: async () => {
      throw new Error("unexpected");
    },
    grok: async () => undefined,
    grokModels: async (id) => {
      catalogs.push(id);
      return [{ id: "grok", displayName: "Grok", current: true, default: true }];
    },
  });
  const rows = Array.from({ length: 50 }, (_, i) => ({
    coreKind: "acp" as const,
    grokAccountId: String(i),
    modelId: i ? "grok" : "removed",
  }));
  const pool = {
    coreKind: "codex" as const,
    bashReviewMode: "auto" as const,
    accountId: "A",
    providerId: "openai",
    modelId: "gpt",
    additionalCandidates: rows,
  };
  expect((await selectDispatch(pool, "/", undefined, probe)).accountId).toBe("A");
  expect(catalogs).toEqual([]);
  const selected = await selectDispatch(pool, "/", undefined, probe, { coreKind: "acp" });
  expect(selected).toMatchObject({ grokAccountId: "1", modelId: "grok" });
  expect(selected.skipped.join()).toContain("模型不可用");
  expect(catalogs).toEqual(["0", "1"]);
});

test("manual dispatch prioritizes the earliest Codex billing date without overriding an explicit account", async () => {
  const candidates: OperatorDispatchDefaults = {
    coreKind: "codex", providerId: "openai", modelId: "gpt", accountId: "ample", bashReviewMode: "auto",
    additionalCandidates: [{ coreKind: "codex", providerId: "openai", modelId: "gpt", accountId: "ending" }],
  };
  const probe = createDispatchProbe({
    defaults: () => ({}) as never,
    defaultGrok: () => undefined,
    checkRoute: () => {},
    codex: async id => ({
      quota: codex(id === "ample" ? 90 : 15, 95),
      subscription: { status: "available", activeUntil: new Date(id === "ending" ? early : late).toISOString(), willRenew: true },
      models: ["gpt"],
    }),
    agy: async () => { throw new Error("unexpected"); },
    grok: async () => undefined,
    grokModels: async () => [],
  });
  expect((await selectDispatch(candidates, "/", undefined, probe)).accountId).toBe("ending");
  expect((await selectDispatch(candidates, "/", undefined, probe, { accountId: "ample" })).accountId).toBe("ample");
});


test("explicit ACP Neon uses exact native ID and independent High without changing configured account pool",async()=>{
  const modelId="gemini-4-neon",other="gemini-helium";
  const catalog=(selected:string)=>({modelId:selected,models:[{id:modelId,displayName:"Gemini Neon"},{id:other,displayName:"Gemini Helium"}],thinkingLevels:selected===modelId?[{value:"high",label:"High"}]:[{value:"low",label:"Low"}]});
  const quota={fetchedAt:now,windows:[{id:"weekly",name:"Weekly",group:"Gemini Models",window:"weekly" as const,remainingFraction:0.99,resetAt:late},{id:"short",name:"Five Hour",group:"Gemini Models",window:"5h" as const,remainingFraction:0.99,resetAt:early}]};
  const probes:Array<[string,string]>=[];
  const probe=createDispatchProbe({defaults:()=>({}) as never,checkRoute:()=>{throw Error("unexpected API route");},codex:async()=>{throw Error("unexpected Codex");},
    agy:async()=>({catalog:catalog(other),quota}),agyModel:async(id,model)=>{probes.push([id,model]);return catalog(model);},grok:async()=>{throw Error("unexpected Grok");},grokModels:async()=>[],defaultGrok:()=>undefined});
  const policy:OperatorDispatchDefaults={coreKind:"acp",bashReviewMode:"always",dispatchMode:"recommended",recommendedAccounts:{providers:[{provider:"codex",modelId:"some-codex"},{provider:"antigravity",modelId,thinkingLevel:"high"}]}};
  const explicit={coreKind:"acp" as const,acpAgentId:"antigravity" as const,modelId,antigravityThinkingLevel:"high"};
  const exact=await selectDispatch(policy,"/fixture",undefined,probe,{...explicit,antigravityAccountId:"agy-allowed"});
  expect(exact).toMatchObject({coreKind:"acp",modelId,antigravityAccountId:"agy-allowed",antigravityThinkingLevel:"high",bashReviewMode:"always"});
  expect(probes).toEqual([["agy-allowed",modelId]]);
  for(const bad of ["Gemini Neon (High)","gemini-neon-high"])
    await expect(selectDispatch(policy,"/fixture",undefined,probe,{...explicit,modelId:bad,antigravityAccountId:"agy-allowed"})).rejects.toThrow("模型不可用");
  await expect(selectDispatch(policy,"/fixture",undefined,probe,{...explicit,antigravityAccountId:"agy-allowed",antigravityThinkingLevel:"invented"})).rejects.toThrow("不支持思考强度");
  await expect(selectDispatch(policy,"/fixture",undefined,probe,{...explicit,providerId:"antigravity",antigravityAccountId:"agy-allowed"})).rejects.toThrow("不匹配");
  const requested:Array<[string,string|undefined]>=[];
  const narrowed=await selectDispatch(policy,"/fixture",undefined,probe,explicit,rule=>{
    expect(rule.providers).toEqual([{provider:"antigravity",modelId,thinkingLevel:"high"}]);
    return selectRecommendedAccount(rule,{pools:{codex:{ids:["codex"]},antigravity:{ids:["agy-allowed"]},grok:{ids:[]}},
      listCodexAccountIds:()=>{throw Error("must not fall back");},codex:async()=>{throw Error("must not fall back");},
      listAntigravityAccounts:()=>[{id:"agy-allowed",generation:"gen"},{id:"outside",generation:"gen"}],
      agy:async(id,_gen,model)=>{requested.push([id,model]);return {quota,catalog:catalog(model??other)};},listGrokAccounts:()=>[],grok:async()=>undefined,grokModels:async()=>[],now:()=>now});
  });
  expect(narrowed).toMatchObject({coreKind:"acp",antigravityAccountId:"agy-allowed",modelId,antigravityThinkingLevel:"high"});
  expect(requested).toEqual([["agy-allowed",modelId]]);
  await expect(selectDispatch(policy,"/fixture",undefined,probe,explicit,async()=>({provider:"antigravity",accountId:"agy-allowed",modelId:other,thinkingLevel:"high",skipped:[]}))).rejects.toThrow("未能满足明确指定");
});
