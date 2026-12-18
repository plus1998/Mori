import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ChatGptModelCatalogService,
  resolveChatGptModelCatalogCachePath,
} from "../src/main/chatgpt-model-catalog";
import { PRICING_MARKDOWN } from "./openai-api-pricing-fixture";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
async function cachePath() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-chatgpt-catalog-"));
  directories.push(dir);
  return resolveChatGptModelCatalogCachePath(dir);
}
const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 };

test("ChatGPT reads and restarts stay offline; manual refresh persists models and exact official prices", async () => {
  const cache = await cachePath();
  const accounts: (string | undefined)[] = [];
  let priceCalls = 0;
  const options = {
    cachePath: cache,
    fetchModels: async (_signal: AbortSignal, accountId?: string) => {
      accounts.push(accountId);
      return [
        { id: "gpt-6.1-sol", displayName: "Sol" },
        { id: "oauth-preview", displayName: "Preview" },
      ];
    },
    fetchImpl: (async () => {
      priceCalls++;
      return new Response(PRICING_MARKDOWN);
    }) as typeof fetch,
    now: () => 1000,
  };
  const service = new ChatGptModelCatalogService(options);
  expect(await service.listModels()).toEqual([]);
  await service.getStatus();
  await service.addManualModel({ modelId: "local-only" });
  expect(accounts).toEqual([]);
  expect(priceCalls).toBe(0);
  await Promise.all([service.refresh("paused-account"), service.refresh("paused-account")]);
  expect(service.getLoadedDefaultModelId()).toBe("gpt-6.1-sol");
  expect(accounts).toEqual(["paused-account"]);
  expect(priceCalls).toBe(1);
  expect(await service.resolveApiRates("gpt-6.1-sol", usage)).toMatchObject({ input: 2, output: 10 });
  expect(await service.resolveApiRates("gpt-6.1-sol-preview", usage)).toBeNull();
  expect(await service.resolveApiRates("gpt-6.1-sol", { ...usage, inputTokens: 300_000 })).toMatchObject({
    input: 4,
  });
  expect(await service.resolveApiRates("gpt-6.1-sol", { ...usage, inputTokens: 300_000 }, true)).toBeNull();
  const restarted = new ChatGptModelCatalogService({ ...options, now: () => Number.MAX_SAFE_INTEGER });
  expect(await restarted.listModels()).toEqual(await service.listModels());
  expect(
    (await restarted.listModels()).find((m) => m.modelId === "oauth-preview")?.apiPricing,
  ).toBeUndefined();
  expect(await restarted.getStatus()).toMatchObject({ fetchedAt: 1000, pricingFetchedAt: 1000 });
  expect(await restarted.removeManualModel("local-only")).toBe(true);
  expect(await restarted.removeManualModel("gpt-6.1-sol")).toBe(false);
  expect(accounts).toHaveLength(1);
  expect(priceCalls).toBe(1);
});

for (const failure of ["oauth", "pricing", "empty"] as const) {
  test(`${failure} refresh failure preserves both cached snapshots and exposes the error after restart`, async () => {
    let broken = false;
    const options = {
      cachePath: await cachePath(),
      fetchModels: async () => {
        if (broken && failure === "oauth") throw new Error("OAuth requires authorization");
        return broken && failure === "empty"
          ? []
          : [{ id: broken ? "changed-model" : "gpt-6.1-sol", displayName: "Model" }];
      },
      fetchImpl: (async () =>
        new Response(
          broken && failure === "pricing" ? "changed pricing format" : PRICING_MARKDOWN,
        )) as typeof fetch,
      now: () => (broken ? 2000 : 1000),
    };
    const service = new ChatGptModelCatalogService(options);
    const snapshot = await service.refresh();
    broken = true;
    await expect(service.refresh()).rejects.toThrow();
    const restarted = new ChatGptModelCatalogService(options);
    expect(await restarted.listModels()).toEqual(snapshot);
    expect(await restarted.getStatus()).toMatchObject({
      fetchedAt: 1000,
      pricingFetchedAt: 1000,
      lastError: expect.any(String),
    });
  });
}

test("per-account models auto-fetch once, cache across restarts, refresh on force, and clear per account", async () => {
  const cache = await cachePath();
  const fetchCalls: string[] = [];
  let priceCalls = 0;
  let generation = 1;
  const options = {
    cachePath: cache,
    fetchModels: async (_signal: AbortSignal, accountId?: string) => {
      fetchCalls.push(accountId ?? "");
      if (accountId === "acct-plus") {
        return [{ id: generation === 1 ? "gpt-6.1-sol" : "gpt-6.1-sol-v2", displayName: "Sol" }];
      }
      return [{ id: "gpt-6-astra", displayName: "Astra", codexGatewayReasoningEfforts: ["high" as const] }];
    },
    fetchImpl: (async () => {
      priceCalls += 1;
      return new Response(PRICING_MARKDOWN);
    }) as typeof fetch,
    now: () => generation * 1000,
  };

  const service = new ChatGptModelCatalogService(options);
  const firstPlus = await service.listAccountModels("acct-plus");
  expect(firstPlus.refreshed).toBe(true);
  expect(firstPlus.models.map((m) => m.modelId)).toEqual(["gpt-6.1-sol"]);
  expect(firstPlus.models[0]?.apiPricing?.shortContext.input).toBe(2);
  expect(fetchCalls).toEqual(["acct-plus"]);
  expect(priceCalls).toBe(1);

  // Second read uses cache without hitting upstream.
  const cachedPlus = await service.listAccountModels("acct-plus");
  expect(cachedPlus.refreshed).toBe(false);
  expect(cachedPlus.models.map((m) => m.modelId)).toEqual(["gpt-6.1-sol"]);
  expect(fetchCalls).toEqual(["acct-plus"]);
  expect(priceCalls).toBe(1);

  // Another account caches independently without clobbering the first account.
  const firstPro = await service.listAccountModels("acct-pro");
  expect(firstPro.refreshed).toBe(true);
  expect(firstPro.models.map((m) => m.modelId)).toEqual(["gpt-6-astra"]);

  await service.addManualModel({ modelId: "not-verified-for-any-account" });
  expect(service.getLoadedRemoteAccountModels("acct-pro")?.map(m => m.modelId)).toEqual(["gpt-6-astra"]);
  expect(service.getLoadedRemoteAccountModels("acct-plus")?.map(m => m.modelId)).toEqual(["gpt-6.1-sol"]);
  expect(service.getLoadedRemoteAccountModels("not-loaded")).toBeUndefined();

  // Persisted per-account caches survive restart offline.
  const restarted = new ChatGptModelCatalogService({
    ...options,
    fetchModels: async () => {
      throw new Error("should not fetch cached account");
    },
  });
  expect((await restarted.listAccountModels("acct-plus")).models.map((m) => m.modelId)).toEqual(["gpt-6.1-sol", "not-verified-for-any-account"]);
  expect((await restarted.listAccountModels("acct-pro")).models.map((m) => m.modelId)).toEqual(["gpt-6-astra", "not-verified-for-any-account"]);
  expect(restarted.getLoadedRemoteAccountModels("acct-plus")?.map(m => m.modelId)).toEqual(["gpt-6.1-sol"]);
  expect(restarted.getLoadedRemoteAccountModels("acct-pro")?.map(m => m.modelId)).toEqual(["gpt-6-astra"]);
  expect(restarted.getLoadedRemoteAccountModels("acct-pro")?.[0]?.reasoningEfforts).toEqual(["high"]);
  expect(restarted.getLoadedRemoteAccountModels("acct-plus")?.[0]?.reasoningEfforts).toEqual([]);
  await service.removeManualModel("not-verified-for-any-account");
  expect(await restarted.resolveApiRates("gpt-6.1-sol", usage)).toMatchObject({ input: 2, output: 10 });

  // Force refresh updates only the refreshed account while keeping others intact.
  generation = 2;
  const forcedPlus = await service.listAccountModels("acct-plus", { force: true });
  expect(forcedPlus.refreshed).toBe(true);
  expect(forcedPlus.models.map((m) => m.modelId)).toEqual(["gpt-6.1-sol-v2"]);
  expect((await service.listAccountModels("acct-pro")).models.map((m) => m.modelId)).toEqual(["gpt-6-astra"]);

  // Clearing one account keeps shared pricing and other accounts' caches.
  expect(await service.clearAccountModels("acct-plus")).toBe(true);
  expect(await service.resolveApiRates("gpt-6.1-sol", usage)).toMatchObject({ input: 2, output: 10 });
  expect((await service.listAccountModels("acct-pro")).refreshed).toBe(false);
  expect((await service.listAccountModels("acct-plus")).refreshed).toBe(true);
});
