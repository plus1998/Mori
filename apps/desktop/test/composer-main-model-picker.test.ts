import { codexQuotaPeriod, codexQuotaResetAt } from "../src/renderer/codex-quota-reminder";
import { expect, test } from "bun:test";
import { associateOAuthModelEfforts, buildMainModelProviderOptions, canEditProviderInPicker, modelPickerAccountMode, resolvePickerThinkingEffort,
  shouldAutoFetchCodexCatalog, thinkingEffortsForModel } from "../src/renderer/ComposerMainModelPicker";
import { assistantConversationModelPatch, assistantModelPatch, assistantModelRef } from "../src/renderer/mori-assistant-model";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import type { CandidateModelView, CommitModelOptionView } from "../src/shared/ipc";

test("Login subagents inherit the process account while OAuth roles select their own account", () => {
  expect(modelPickerAccountMode("login", "main")).toBe("select");
  expect(modelPickerAccountMode("login", "subagent")).toBe("inherit");
  for (const purpose of ["main", "subagent", "auxiliary", "vision", "approval"] as const) {
    expect(modelPickerAccountMode("oauth", purpose)).toBe("select");
    expect(modelPickerAccountMode("custom-provider", purpose)).toBe("none");
  }
  for (const purpose of ["auxiliary", "vision", "approval"] as const) {
    expect(modelPickerAccountMode("login", purpose)).toBe("none");
  }
});

test("assistant uses the Login catalog and only allowed custom providers", () => {
  expect(modelPickerAccountMode("login", "assistant")).toBe("select");
  const candidates = ["enabled", "excluded"].map((providerId) => ({
    providerId, providerName: providerId, candidateModelId: providerId, modelId: "custom", modelLabel: "Custom",
  })) as CommitModelOptionView[];
  const catalog = ["model-a", "model-b"].map((modelId) => ({ modelId, displayName: modelId }));
  const providers = buildMainModelProviderOptions(candidates, catalog, true, false, new Set(["enabled"]));
  expect(providers.map((provider) => provider.id)).toEqual(["enabled", "login"]);
  expect(providers[1]?.models.map((model) => model.id)).toEqual(["model-a", "model-b"]);
  expect(buildMainModelProviderOptions([], [], true, false)[0]?.models).toEqual([]);
});

test("assistant model changes keep rotation order and do not leak Login account into custom models", () => {
  const accountIds = ["one", "two", "three"];
  const login = { providerId: "openai", accountId: "two", modelId: "model-b", thinkingEffort: "medium" } as const;
  const settings = { ...DEFAULT_MORI_ASSISTANT_SETTINGS, accountIds, ...assistantModelPatch(login, accountIds) };
  expect(settings.accountIds).toEqual(["two", "one", "three"]);
  expect(accountIds).toEqual(["one", "two", "three"]);
  expect(assistantModelRef(settings, settings.accountIds[0])).toEqual(login);
  const custom = { providerId: "local", modelId: "custom" };
  const next = { ...settings, ...assistantModelPatch(custom, settings.accountIds) };
  expect(next.modelSource).toBe("custom");
  expect(next.accountIds).toEqual(settings.accountIds);
  expect(assistantModelRef(next, next.accountIds[0])).toEqual({ ...custom, thinkingEffort: "medium" });
});

test("groups candidate models by provider while preserving each model identity", () => {
  const candidates = [
    { candidateModelId: "a-messages", providerId: "openrouter", providerName: "OpenRouter",
      modelId: "model-a", modelLabel: "Model A" },
    { candidateModelId: "b-responses", providerId: "openrouter", providerName: "OpenRouter",
      modelId: "model-b", modelLabel: "Model B" },
    { candidateModelId: "c-system-one", providerId: "other", providerName: "Other",
      modelId: "model-c", modelLabel: "Model C" },
  ] as CommitModelOptionView[];
  const providers = buildMainModelProviderOptions(candidates,
    [{ modelId: "gpt-5.6-luna", displayName: "Luna" }], true);
  expect(providers.map((entry) => entry.name)).toEqual([
    "OpenRouter", "Other", "ChatGPT Login", "ChatGPT OAuth",
  ]);
  expect(providers[0]?.models).toEqual([
    { id: "model-a", name: "Model A", candidateModelId: "a-messages" },
    { id: "model-b", name: "Model B", candidateModelId: "b-responses" },
  ]);
  expect(providers[0]?.icon).toBe("./provider-icons/openrouter.ico");
  expect(providers[2]?.models).toEqual([{ id: "gpt-5.6-luna", name: "Luna" }]);
  expect(buildMainModelProviderOptions(candidates, [], false).some((entry) => entry.id === "login"))
    .toBe(false);
});

test("shows only supported thinking strengths from the Login catalog", () => {
  const providers = buildMainModelProviderOptions([], [
    { modelId: "gpt-5", displayName: "GPT-5", reasoningEfforts: ["none", "low", "high", "unsupported"] },
  ], true);
  expect(providers.find((entry) => entry.id === "login")?.models[0]?.reasoningEfforts)
    .toEqual(["off", "low", "high"]);
});

test("associates OAuth models with the official Codex catalog by exact ID", () => {
  const [matched, unknown] = associateOAuthModelEfforts([
    { id: "gpt-6.1-terra", name: "Terra", reasoningEfforts: [] },
    { id: "unlisted", name: "Unlisted", reasoningEfforts: [] },
  ], [{ modelId: "gpt-6.1-terra", reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"] }]);
  expect(matched?.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(matched?.unsupportedCatalogEfforts).toEqual(["ultra"]);
  expect(unknown?.reasoningUnknown).toBe(true);
  expect(thinkingEffortsForModel(unknown, {})).toEqual([]);
});

test("treats an empty official effort list as unknown", () => {
  const [model] = associateOAuthModelEfforts([{ id: "test", name: "Test" }],
    [{ modelId: "test", reasoningEfforts: [] }]);
  expect(model?.reasoningUnknown).toBe(true);
  expect(thinkingEffortsForModel(model, {})).toEqual([]);
});

test("uses low for an unset strength and respects model-supported levels", () => {
  expect(resolvePickerThinkingEffort(undefined, ["off", "low", "medium", "high"])).toBe("low");
  expect(resolvePickerThinkingEffort("high", ["off", "low", "medium", "high"])).toBe("high");
  expect(resolvePickerThinkingEffort(undefined, ["medium", "high"])).toBe("medium");
  expect(resolvePickerThinkingEffort(undefined, [])).toBeUndefined();
});

test("waits for a custom model capability before offering or saving a strength", () => {
  const model = { id: "model-a", name: "Model A", candidateModelId: "candidate-a" };
  expect(thinkingEffortsForModel(model, {})).toEqual([]);
  expect(thinkingEffortsForModel(model, {
    "candidate-a": { id: "candidate-a", resolvedSupportsReasoning: false } as CandidateModelView,
  })).toEqual([]);
  expect(thinkingEffortsForModel(model, {
    "candidate-a": { id: "candidate-a", resolvedSupportsReasoning: true } as CandidateModelView,
  })).toContain("low");
});


test("identifies standard quota periods without rounding other windows", () => {
  expect(codexQuotaPeriod(5 * 3_600)).toBe("hours");
  expect(codexQuotaPeriod(7 * 24 * 3_600)).toBe("week");
  expect(codexQuotaPeriod(30 * 24 * 3_600)).toBe("month");
  expect(codexQuotaPeriod(29 * 24 * 3_600)).toBe("hours");
  expect(codexQuotaPeriod(0)).toBe("unknown");
});


test("resolves each quota window reset from its absolute or snapshot-relative time", () => {
  const window = { usedPercent: 20, limitWindowSeconds: 18_000, resetAfterSeconds: 300, resetAt: 1_800_000_000 };
  expect(codexQuotaResetAt(window, 1_700_000_000_000)).toBe(1_800_000_000_000);
  expect(codexQuotaResetAt({ ...window, resetAt: 0 }, 1_700_000_000_000)).toBe(1_700_000_300_000);
  expect(codexQuotaResetAt({ ...window, resetAt: 0, resetAfterSeconds: 0 }, 1_700_000_000_000)).toBeUndefined();
});


test("the Login picker preserves explicit Fast availability from the catalog", () => {
  const login = buildMainModelProviderOptions([], [
    { modelId: "fast", displayName: "Fast model", supportsFast: true },
    { modelId: "standard", displayName: "Standard model", supportsFast: false },
    { modelId: "unknown", displayName: "Unknown model" },
  ], true).find(provider => provider.id === "login")!;
  expect(login.models.map(model => model.supportsFast)).toEqual([true, false, undefined]);
});

test("auto-fetches Codex catalog only when no models and no fetchedAt are cached", () => {
  expect(shouldAutoFetchCodexCatalog({
    models: [],
    status: { sourceUrl: "https://example.test", remoteCount: 0, manualCount: 0 },
  })).toBe(true);
  expect(shouldAutoFetchCodexCatalog({
    models: [],
    status: { sourceUrl: "https://example.test", remoteCount: 0, manualCount: 0, fetchedAt: 1000 },
  })).toBe(false);
  expect(shouldAutoFetchCodexCatalog({
    models: [{ modelId: "gpt-6.1-sol", displayName: "Sol", reasoningEfforts: [], hidden: false, origin: "remote" }],
    status: { sourceUrl: "https://example.test", remoteCount: 1, manualCount: 0 },
  })).toBe(false);
});

test("project subagent eligibility matches candidate identity, not provider or model label", () => {
  const base = { providerId: "fixture", providerName: "Fixture", modelId: "same-model", modelLabel: "Same Model" };
  const candidates = [{ ...base, candidateModelId: "allowed-endpoint" }, { ...base, candidateModelId: "other-endpoint" }] as CommitModelOptionView[];
  const build = (ids?: ReadonlySet<string>) =>
    buildMainModelProviderOptions(candidates, [], false, false, undefined, ids);
  expect(build(new Set(["allowed-endpoint"]))[0]?.models.map((entry) => entry.candidateModelId)).toEqual(["allowed-endpoint"]);
  expect(build(new Set())).toEqual([]);
  expect(build()[0]?.models.map((entry) => entry.candidateModelId)).toEqual(["allowed-endpoint", "other-endpoint"]);
});

test("resolves custom provider logos from official host and apiCompat consistently with Settings", () => {
  const candidates = [
    {
      candidateModelId: "cand-tailscale",
      providerId: "tailscale-strata",
      providerName: "TailscaleStrata",
      providerBaseUrl: "https://ai-studio.tailb1947b.ts.net",
      providerApiCompat: "anthropic",
      modelId: "qwen4-35b-a3b-gsq-rco-iq3_xxs",
      modelLabel: "qwen4-35b-a3b-gsq-rco-iq3_xxs",
    },
    {
      candidateModelId: "cand-1cat",
      providerId: "1cat",
      providerName: "1Cat",
      providerBaseUrl: "https://api.1cat.example",
      providerApiCompat: "openai_chat_completions",
      modelId: "DeepSeek-V4.1-Flash",
      modelLabel: "DeepSeek-V4.1-Flash",
    },
    {
      candidateModelId: "cand-deepseek-renamed",
      providerId: "custom-ds",
      providerName: "主力代理",
      providerBaseUrl: "https://api.deepseek.com",
      providerApiCompat: "anthropic",
      modelId: "deepseek-v4-flash",
      modelLabel: "deepseek-v4-flash",
    },
    {
      candidateModelId: "cand-bailian-coding",
      providerId: "bailian-coding",
      providerName: "官方百炼",
      providerBaseUrl: "https://coding.dashscope.aliyuncs.com",
      providerApiCompat: "anthropic",
      modelId: "qwen-plus",
      modelLabel: "qwen-plus",
    },
    {
      candidateModelId: "cand-openrouter",
      providerId: "openrouter-custom",
      providerName: "My Router",
      providerBaseUrl: "https://openrouter.ai/api/v1",
      providerApiCompat: "openai_chat_completions",
      modelId: "anthropic/claude-sonnet-4",
      modelLabel: "claude-sonnet-4",
    },
  ] as CommitModelOptionView[];

  const providers = buildMainModelProviderOptions(candidates, [], false, false);
  const byId = Object.fromEntries(providers.map((provider) => [provider.id, provider.icon]));
  expect(byId["tailscale-strata"]).toBe("./provider-icons/claude.ico");
  expect(byId["1cat"]).toBe("./provider-icons/openai.svg");
  expect(byId["custom-ds"]).toBe("./provider-icons/deepseek.ico");
  expect(byId["bailian-coding"]).toBe("./provider-icons/bailian.png");
  expect(byId["openrouter-custom"]).toBe("./provider-icons/openrouter.ico");
});

test("allows quick provider editing only for unmanaged custom providers", () => {
  expect(canEditProviderInPicker("tailscale-strata", false)).toBe(true);
  expect(canEditProviderInPicker("login", false)).toBe(false);
  expect(canEditProviderInPicker("oauth", false)).toBe(false);
  expect(canEditProviderInPicker("tailscale-strata", true)).toBe(false);
});


test("conversation route changes atomically bind the exact candidate and Harness, preserving the account pool", () => {
  const providers = [{id:"local",name:"Fixture",models:[
    {id:"cand-a",modelId:"same",candidateModelId:"cand-a",label:"Same · endpoint A"},
    {id:"cand-b",modelId:"same",candidateModelId:"cand-b",label:"Same · endpoint B"},
    {id:"unique",modelId:"unique",candidateModelId:"cand-unique",label:"Unique"},
  ]}];
  const saved = {...DEFAULT_MORI_ASSISTANT_SETTINGS,accountIds:["one","two"]};
  const selection = {providerId:"local",modelId:"same",candidateModelId:"cand-b",thinkingEffort:"max"} as const;
  const next = {...saved,...assistantConversationModelPatch("pi",selection,saved,providers)};
  expect(next).toMatchObject({agent:"pi",accountMode:"manual",modelSource:"custom",providerId:"local",model:"cand-b",reasoningEffort:"max",accountIds:["one","two"]});
  expect(assistantModelRef(next,undefined,providers)).toEqual(selection);
  expect(assistantConversationModelPatch("claude",{providerId:"local",modelId:"unique",candidateModelId:"cand-unique"},next,providers))
    .toMatchObject({agent:"claude",model:"unique",reasoningEffort:"off"});
  expect(()=>assistantConversationModelPatch("pi",{providerId:"openai",modelId:"gpt"},saved,providers)).toThrow("自定义模型");
  expect(()=>assistantConversationModelPatch("pi",{providerId:"local",modelId:"same",candidateModelId:"missing"},saved,providers)).toThrow("候选模型");
  expect(()=>assistantConversationModelPatch("pi",{providerId:"local",modelId:"other",candidateModelId:"cand-b"},saved,providers)).toThrow("候选模型");
  expect(assistantConversationModelPatch("codex",{providerId:"openai",modelId:"login",accountId:"two",thinkingEffort:"high"},next,providers))
    .toMatchObject({agent:"codex",modelSource:"chatgpt",providerId:"",model:"login",accountIds:["two","one"]});
});
