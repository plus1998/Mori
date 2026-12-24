import { expect, test } from "bun:test";
import { lookupModelLimitsInCatalog } from "../src/models-dev-limits";
import {
  buildModelPricingSummary,
  classifyModelsDevProvider,
  expandModelLookupCandidates,
  filterOfficialModelsDevProviders,
  formatModelPricingLabel,
  formatRatePerMillion,
  isOfficialModelsDevProvider,
  isOpenRouterModelsDevProvider,
  listModelsDevCatalogOptions,
  lookupModelCostInCatalog,
  parseModelsDevCatalog,
  resolveProviderKeyFromBaseUrl,
} from "../src/models-dev-pricing";

const mockCatalog = parseModelsDevCatalog({
  anthropic: {
    id: "anthropic",
    models: {
      "claude-sonnet-4-6": {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      },
      "claude-haiku-4-5": {
        id: "claude-haiku-4-5",
        name: "Claude Haiku 4.5",
        cost: { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
      },
    },
  },
});

test("resolveProviderKeyFromBaseUrl maps anthropic", () => {
  expect(resolveProviderKeyFromBaseUrl("https://api.anthropic.com")).toBe("anthropic");
});

test("lookupModelCostInCatalog exact match", () => {
  const result = lookupModelCostInCatalog(mockCatalog, "anthropic", "claude-sonnet-4-6");
  expect(result?.rates.input).toBe(3);
  expect(result?.rates.output).toBe(15);
  expect(result?.rates.cacheRead).toBe(0.3);
  expect(result?.rates.cacheWrite).toBe(3.75);
});

test("lookupModelCostInCatalog resolves sonnet alias", () => {
  const result = lookupModelCostInCatalog(mockCatalog, "anthropic", "sonnet");
  expect(result?.modelId).toContain("claude-sonnet");
  expect(result?.rates.input).toBe(3);
});

test("lookupModelCostInCatalog searches all providers when hint missing", () => {
  const result = lookupModelCostInCatalog(mockCatalog, null, "claude-haiku-4-5");
  expect(result?.rates.input).toBe(0.8);
});

test("expandModelLookupCandidates normalizes openrouter anthropic ids", () => {
  expect(expandModelLookupCandidates("claude-opus-4-7", "openrouter")).toEqual([
    "claude-opus-4-7",
    "claude-opus-4.7",
    "anthropic/claude-opus-4-7",
    "anthropic/claude-opus-4.7",
  ]);
});

const openRouterCatalog = parseModelsDevCatalog({
  openrouter: {
    id: "openrouter",
    models: {
      "anthropic/claude-opus-4.7": {
        id: "anthropic/claude-opus-4.7",
        limit: { context: 1_000_000, output: 128_000 },
        cost: { input: 5, output: 25 },
      },
      "anthropic/claude-opus-4": {
        id: "anthropic/claude-opus-4",
        limit: { context: 200_000, output: 32_000 },
        cost: { input: 4, output: 20 },
      },
    },
  },
});

test("formatRatePerMillion compacts USD display", () => {
  expect(formatRatePerMillion(5)).toBe("$5");
  expect(formatRatePerMillion(0.5)).toBe("$0.5");
  expect(formatRatePerMillion(6.25)).toBe("$6.25");
});

test("formatModelPricingLabel uses Chinese segments", () => {
  const lookup = lookupModelCostInCatalog(mockCatalog, "anthropic", "claude-sonnet-4-6");
  expect(lookup).not.toBeNull();
  const label = formatModelPricingLabel(lookup!);
  expect(label).toContain("输入 $3/M");
  expect(label).toContain("缓存读 $0.3/M");
});

test("buildModelPricingSummary extracts rates", () => {
  const lookup = lookupModelCostInCatalog(mockCatalog, "anthropic", "claude-sonnet-4-6");
  const summary = buildModelPricingSummary(lookup!);
  expect(summary.inputPerM).toBe(3);
  expect(summary.cacheWritePerM).toBe(3.75);
});

test("lookupModelLimitsInCatalog resolves hyphenated id on openrouter", () => {
  const result = lookupModelLimitsInCatalog(openRouterCatalog, "openrouter", "claude-opus-4-7");
  expect(result?.modelId).toBe("anthropic/claude-opus-4.7");
  expect(result?.limits.contextTokens).toBe(1_000_000);
});

test("isOfficialModelsDevProvider keeps dedicated SDK providers and excludes openrouter", () => {
  expect(
    isOfficialModelsDevProvider("anthropic", {
      id: "anthropic",
      npm: "@ai-sdk/anthropic",
      models: {},
    }),
  ).toBe(true);
  expect(
    isOfficialModelsDevProvider("openrouter", {
      id: "openrouter",
      npm: "@openrouter/ai-sdk-provider",
      models: {},
    }),
  ).toBe(false);
  expect(
    isOpenRouterModelsDevProvider("openrouter", {
      npm: "@openrouter/ai-sdk-provider",
    }),
  ).toBe(true);
  expect(
    classifyModelsDevProvider("openrouter", {
      id: "openrouter",
      npm: "@openrouter/ai-sdk-provider",
      models: {},
    }),
  ).toBe("openrouter");
});

test("isOfficialModelsDevProvider rejects third-party resellers", () => {
  expect(
    isOfficialModelsDevProvider("packyapi", {
      id: "packyapi",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.packyapi.com/v1",
      models: {},
    }),
  ).toBe(false);
  expect(
    classifyModelsDevProvider("packyapi", {
      id: "packyapi",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.packyapi.com/v1",
      models: {},
    }),
  ).toBe("other");
});

test("isOfficialModelsDevProvider keeps first-party openai-compatible labs", () => {
  expect(
    isOfficialModelsDevProvider("deepseek", {
      id: "deepseek",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.deepseek.com",
      models: {},
    }),
  ).toBe(true);
  expect(
    classifyModelsDevProvider("deepseek", {
      id: "deepseek",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.deepseek.com",
      models: {},
    }),
  ).toBe("official");
});

test("parseModelsDevCatalog retains all tiers while filterOfficialModelsDevProviders filters", () => {
  const catalog = parseModelsDevCatalog({
    packyapi: {
      id: "packyapi",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.packyapi.com/v1",
      models: {
        "claude-opus-4-7": {
          id: "claude-opus-4-7",
          cost: { input: 1, output: 2 },
        },
        "vendor-only-model": {
          id: "vendor-only-model",
          cost: { input: 0.5, output: 1.5 },
        },
      },
    },
    openrouter: {
      id: "openrouter",
      npm: "@openrouter/ai-sdk-provider",
      models: {
        "anthropic/claude-opus-4.7": {
          id: "anthropic/claude-opus-4.7",
          cost: { input: 5, output: 25 },
        },
      },
    },
    anthropic: {
      id: "anthropic",
      npm: "@ai-sdk/anthropic",
      models: {
        "claude-sonnet-4-6": {
          id: "claude-sonnet-4-6",
          cost: { input: 3, output: 15 },
        },
      },
    },
    deepseek: {
      id: "deepseek",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.deepseek.com",
      models: {
        "deepseek-chat": {
          id: "deepseek-chat",
          cost: { input: 0.2, output: 0.2 },
        },
      },
    },
  });

  expect(Object.keys(catalog).sort()).toEqual(["anthropic", "deepseek", "openrouter", "packyapi"]);
  expect(Object.keys(filterOfficialModelsDevProviders(catalog)).sort()).toEqual([
    "anthropic",
    "deepseek",
  ]);
  expect(lookupModelCostInCatalog(catalog, null, "claude-opus-4-7")?.providerKey).toBe("openrouter");
  expect(lookupModelCostInCatalog(catalog, null, "vendor-only-model")?.providerKey).toBe("packyapi");
  expect(lookupModelCostInCatalog(catalog, "deepseek", "deepseek-chat")?.rates.input).toBe(0.2);
});

test("lookupModelCostInCatalog prioritizes official, then openrouter, then other", () => {
  const catalog = parseModelsDevCatalog({
    packyapi: {
      id: "packyapi",
      npm: "@ai-sdk/openai-compatible",
      models: {
        "claude-sonnet-4-6": { id: "claude-sonnet-4-6", cost: { input: 99, output: 99 } },
        "gpt-5": { id: "gpt-5", cost: { input: 88, output: 88 } },
        "claude-opus-4-7": { id: "claude-opus-4-7", cost: { input: 77, output: 77 } },
        "relay-exclusive": { id: "relay-exclusive", cost: { input: 0.3, output: 0.9 } },
      },
    },
    openrouter: {
      id: "openrouter",
      npm: "@openrouter/ai-sdk-provider",
      models: {
        "anthropic/claude-sonnet-4.6": {
          id: "anthropic/claude-sonnet-4.6",
          cost: { input: 3.5, output: 16 },
        },
        "openai/gpt-5": {
          id: "openai/gpt-5",
          cost: { input: 2.5, output: 10 },
        },
        "anthropic/claude-opus-4.7:free": {
          id: "anthropic/claude-opus-4.7:free",
          cost: { input: 0, output: 0 },
        },
        "anthropic/claude-opus-4.7": {
          id: "anthropic/claude-opus-4.7",
          cost: { input: 5, output: 25 },
        },
      },
    },
    anthropic: {
      id: "anthropic",
      npm: "@ai-sdk/anthropic",
      models: {
        "claude-sonnet-4-6": { id: "claude-sonnet-4-6", cost: { input: 3, output: 15 } },
        // Only an older sibling exists; fuzzy match must not shadow openrouter's exact 4.7.
        "claude-opus-4": { id: "claude-opus-4", cost: { input: 15, output: 75 } },
      },
    },
  });

  // Official wins over openrouter and other
  expect(lookupModelCostInCatalog(catalog, null, "claude-sonnet-4-6")).toMatchObject({
    providerKey: "anthropic",
    modelId: "claude-sonnet-4-6",
    rates: { input: 3, output: 15 },
  });

  // Explicit providerHint still wins for that endpoint
  expect(lookupModelCostInCatalog(catalog, "openrouter", "claude-sonnet-4-6")).toMatchObject({
    providerKey: "openrouter",
    modelId: "anthropic/claude-sonnet-4.6",
  });

  // OpenRouter exact vendor-prefixed match beats both official fuzzy and other exact
  expect(lookupModelCostInCatalog(catalog, null, "claude-opus-4-7")).toMatchObject({
    providerKey: "openrouter",
    modelId: "anthropic/claude-opus-4.7",
    rates: { input: 5, output: 25 },
  });

  // OpenRouter vendor-prefix match works for non-Anthropic families too
  expect(lookupModelCostInCatalog(catalog, null, "gpt-5")).toMatchObject({
    providerKey: "openrouter",
    modelId: "openai/gpt-5",
    rates: { input: 2.5, output: 10 },
  });

  // Other matches when neither official nor openrouter has the model
  expect(lookupModelCostInCatalog(catalog, null, "relay-exclusive")).toMatchObject({
    providerKey: "packyapi",
    modelId: "relay-exclusive",
    rates: { input: 0.3, output: 0.9 },
  });
});

test("listModelsDevCatalogOptions orders official, then openrouter, then other", () => {
  const options = listModelsDevCatalogOptions(
    parseModelsDevCatalog({
      packyapi: {
        id: "packyapi",
        npm: "@ai-sdk/openai-compatible",
        models: {
          "claude-opus-4-7": {
            id: "claude-opus-4-7",
            name: "Claude Opus 4.7",
            cost: { input: 1, output: 2 },
          },
        },
      },
      openrouter: {
        id: "openrouter",
        npm: "@openrouter/ai-sdk-provider",
        models: {
          "anthropic/claude-sonnet-4.6": {
            id: "anthropic/claude-sonnet-4.6",
            name: "Claude Sonnet 4.6",
            cost: { input: 3, output: 15 },
          },
        },
      },
      openai: {
        id: "openai",
        npm: "@ai-sdk/openai",
        models: {
          "gpt-5": {
            id: "gpt-5",
            name: "GPT-5",
            cost: { input: 2, output: 8 },
          },
        },
      },
      anthropic: {
        id: "anthropic",
        npm: "@ai-sdk/anthropic",
        models: {
          "claude-sonnet-4-6": {
            id: "claude-sonnet-4-6",
            name: "Claude Sonnet 4.6",
            cost: { input: 3, output: 15 },
          },
        },
      },
    }),
  );

  expect(options.map((item) => item.providerKey)).toEqual([
    "anthropic",
    "openai",
    "openrouter",
    "packyapi",
  ]);
});
