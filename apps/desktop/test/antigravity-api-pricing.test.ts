import { expect, test } from "bun:test";
import { resolveSingleUsageBillingArtifacts } from "../src/main/usage-billing-artifacts";
import { projectBillingFromUsageLedger } from "../src/main/billing-projector";

test("Antigravity uses dated API prices, preserves unknown prices, and counts each turn", async () => {
  const usage = { inputTokens: 2163, outputTokens: 24, cacheReadTokens: 8675, cacheCreationTokens: 0, reasoningTokens: 22 };
  const bill = (requestKey: string, modelId: string, observedAt: number) => resolveSingleUsageBillingArtifacts({
    threadId: "agy-thread",
    role: "main",
    usage,
    source: "antigravity",
    modelId,
    requestKey,
    observedAt,
    runtimeRoutes: [],
    lookupPricing: async () => { throw new Error("Unexpected pricing lookup"); },
  });
  const early = await bill("first-turn", "gemini-4-carbon", Date.UTC(2026, 10, 30));
  const standard = await bill("second-turn", "gemini-4-carbon", Date.UTC(2026, 11, 1));
  const unknown = await bill("third-turn", "gemini-pro-orchestrator", Date.UTC(2026, 11, 1));
  expect(early.requestBilling.ecoCostUsd).toBeCloseTo(0.0054335, 9);
  expect(standard.requestBilling.ecoCostUsd).toBeCloseTo(0.010867, 9);
  expect(unknown.requestBilling.pricingResolved).toBe(false);
  const projection = projectBillingFromUsageLedger({
    events: [early.ledgerEvent, standard.ledgerEvent, unknown.ledgerEvent],
    resolveRates: event => event.requestKey === "first-turn" ? early : event.requestKey === "second-turn" ? standard : unknown,
  });
  expect(projection.snapshot?.primarySource).toBe("antigravity");
  expect(projection.snapshot?.totalTokens).toEqual({ input: 6489, output: 72, cacheRead: 26025, cacheCreation: 0 });
  expect(projection.snapshot?.pricingResolved).toBe(false);
});
