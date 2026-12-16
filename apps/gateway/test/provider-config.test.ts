import { describe, expect, test } from "bun:test";
import { loadGatewayConfig, normalizeProvider } from "../src/provider-config.js";
import type { GatewayProvider } from "../src/types.js";

function provider(overrides: Partial<GatewayProvider> = {}): GatewayProvider {
  return {
    id: "p1",
    name: "P1",
    upstreamKind: "anthropic-messages",
    baseUrl: "https://api.example.com",
    apiKey: "key",
    upstreamModelId: "model-a",
    models: ["model-a"],
    ...overrides,
  };
}

describe("normalizeProvider", () => {
  test("keeps a valid per-provider proxy URL", () => {
    const normalized = normalizeProvider(
      provider({ upstreamProxyUrl: " socks5://127.0.0.1:7890 " }),
    );
    expect(normalized.upstreamProxyUrl).toBe("socks5://127.0.0.1:7890");
  });

  test("drops blank proxy URLs and rejects invalid ones", () => {
    expect(normalizeProvider(provider({ upstreamProxyUrl: "   " })).upstreamProxyUrl).toBeUndefined();
    expect(() => normalizeProvider(provider({ upstreamProxyUrl: "ftp://x:21" }))).toThrow(
      /Unsupported proxy protocol/,
    );
    expect(() => normalizeProvider(provider({ upstreamProxyUrl: "not a url" }))).toThrow(
      /Invalid upstream proxy URL/,
    );
  });
});

test("legacy gateway default cannot re-enable a global proxy", () => {
  const previousProviders = process.env.ECO_GATEWAY_PROVIDERS;
  const previousProxy = process.env.ECO_GATEWAY_PROXY_URL;
  process.env.ECO_GATEWAY_PROVIDERS = JSON.stringify([provider()]);
  process.env.ECO_GATEWAY_PROXY_URL = "http://ignored-default.example:8080";
  try {
    const config = loadGatewayConfig();
    expect(config).not.toHaveProperty("upstreamProxyUrl");
    expect(config.providers[0]).not.toHaveProperty("upstreamProxyUrl");
  } finally {
    if (previousProviders === undefined) delete process.env.ECO_GATEWAY_PROVIDERS;
    else process.env.ECO_GATEWAY_PROVIDERS = previousProviders;
    if (previousProxy === undefined) delete process.env.ECO_GATEWAY_PROXY_URL;
    else process.env.ECO_GATEWAY_PROXY_URL = previousProxy;
  }
});
