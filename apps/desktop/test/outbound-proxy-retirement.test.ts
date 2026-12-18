import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { MediaCandidateCatalog } from "../src/main/media-candidates";
import { ProviderStore } from "../src/main/provider-store";
import { ProxyBridgeSettingsStore } from "../src/main/proxy-bridge-settings-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";
import type { ProviderConfigInput } from "../src/shared/ipc";

const fixtureProxy = "http://fixture:synthetic-pass@legacy-proxy.invalid:8080";
const explicitProxy = "http://custom:custom-pass@cfg-proxy.invalid:3128";

function fixture(opts: { locked?: boolean; failAt?: number } = {}) {
  const db = new DatabaseSync(":memory:");
  let available = !opts.locked;
  let writes = 0;
  let failAt = opts.failAt;
  const codec = {
    isAvailable: () => available,
    decrypt: testProviderCodec.decrypt,
    encrypt(value: string) {
      if (++writes === failAt) throw new Error("fixture interrupted");
      return testProviderCodec.encrypt(value);
    },
  };
  const providers = new ProviderStore(db, codec);
  const bridge = new ProxyBridgeSettingsStore(db, codec);
  providers.initialize();
  bridge.initialize();
  function add(id: string, overrides: Partial<ProviderConfigInput> = {}) {
    return providers.saveProvider({
      id, name: id, baseUrl: "https://models.invalid", defaultModel: "test",
      enabled: true, apiCompat: "openai_responses", ...overrides,
    });
  }
  return { db, providers, bridge, add, unlock: () => { available = true; },
    failAfter: (count: number) => { failAt = writes + count; } };
}

test("retirement is scoped, preserves explicit routes, and never supplies new providers", () => {
  const d = fixture();
  try {
    d.add("existing", { apiKey: "fake-provider-key" });
    d.add("configured", { upstreamProxyUrl: explicitProxy });
    d.add("retired", { enabled: false });
    d.add("codex-login", { authMethod: "auth_json" });
    d.add("local-model", { apiCompat: "openai_embeddings", baseUrl: "http://127.0.0.1:8080" });
    d.add("remote-embedding", { apiCompat: "openai_embeddings", baseUrl: "http://192.168.0.1:8080" });
    d.bridge.save({ enabled: true, upstreamProxyUrl: fixtureProxy, upstreamUserAgent: "fixture UA" });
    expect(d.bridge.retireLegacyOutboundProxy()).toEqual({ migratedProviderCount: 2, blockedProviderIds: [], blocked: false });

    expect(d.providers.getProviderWithSecret("existing")).toMatchObject({
      upstreamProxyUrl: fixtureProxy, apiKey: "fake-provider-key",
    });
    expect(d.providers.getProvider("existing")?.upstreamProxyUrl).toBe("http://legacy-proxy.invalid:8080");
    expect(d.providers.getProviderWithSecret("configured")?.upstreamProxyUrl).toBe(explicitProxy);
    expect(d.providers.getProviderWithSecret("remote-embedding")?.upstreamProxyUrl).toBe(fixtureProxy);
    for (const name of ["retired", "codex-login", "local-model"]) {
      expect(d.providers.getProviderWithSecret(name)?.upstreamProxyUrl).toBeUndefined();
    }
    expect(d.bridge.get()).toEqual({ upstreamUserAgent: "fixture UA" });
    expect(d.bridge.getDesktopUpdateProxyUrl()).toBe(fixtureProxy);
    expect(d.bridge.getLegacyChatGptSubscriptionProxy()).toBe(fixtureProxy);
    expect(JSON.stringify(d.db.prepare("SELECT * FROM retired_outbound_proxy_routes").all()))
      .not.toContain("synthetic-pass");

    d.bridge.finishLegacyChatGptSubscriptionProxyMigration();
    expect(d.bridge.getLegacyChatGptSubscriptionProxy()).toBeUndefined();
    expect(d.bridge.getDesktopUpdateProxyUrl()).toBe(fixtureProxy);

    d.add("new-provider");
    expect(d.providers.getProviderWithSecret("new-provider")?.upstreamProxyUrl).toBeUndefined();
    expect(d.bridge.retireLegacyOutboundProxy().migratedProviderCount).toBe(0);

    expect(d.providers.hasMigratedOutboundProxy("existing")).toBe(true);
    d.add("existing", { upstreamProxyUrl: "http://legacy-proxy.invalid:8080" });
    expect(d.providers.getProviderWithSecret("existing")?.upstreamProxyUrl).toBe(fixtureProxy);
    expect(d.providers.hasMigratedOutboundProxy("existing")).toBe(true);
    d.add("existing", { upstreamProxyUrl: "" });
    expect(d.providers.getProviderWithSecret("existing")?.upstreamProxyUrl).toBeUndefined();
    expect(d.providers.hasMigratedOutboundProxy("existing")).toBe(false);
  } finally {
    d.db.close();
  }
});

test("temporarily locked storage blocks only affected routes and retries without forgetting the old route", () => {
  const d = fixture({ locked: true });
  try {
    d.add("inherited");
    d.add("explicit", { upstreamProxyUrl: "http://opt-in.invalid:3128" });
    d.bridge.save({ upstreamProxyUrl: fixtureProxy, upstreamUserAgent: "legacy UA" });
    const blocked = d.bridge.retireLegacyOutboundProxy();
    expect(blocked).toEqual({ migratedProviderCount: 0, blockedProviderIds: ["inherited"], blocked: true });
    d.providers.setBlockedLegacyProxyProviderIds(blocked.blockedProviderIds);
    expect(() => d.providers.getProviderWithSecret("inherited")).toThrow("代理迁移未完成");
    expect(d.providers.getProviderWithSecret("explicit")?.upstreamProxyUrl).toBe("http://opt-in.invalid:3128");
    expect(() => d.bridge.getDesktopUpdateProxyUrl()).toThrow("代理迁移未完成");
    expect(() => d.bridge.getLegacyChatGptSubscriptionProxy()).toThrow("代理迁移未完成");
    expect(d.bridge.get().upstreamProxyUrl).toBe(fixtureProxy);

    d.unlock();
    const migrated = d.bridge.retireLegacyOutboundProxy();
    d.providers.setBlockedLegacyProxyProviderIds(migrated.blockedProviderIds);
    expect(migrated).toEqual({ migratedProviderCount: 1, blockedProviderIds: [], blocked: false });
    expect(d.providers.getProviderWithSecret("inherited")?.upstreamProxyUrl).toBe(fixtureProxy);
    expect(d.bridge.get()).toEqual({ upstreamUserAgent: "legacy UA" });
  } finally {
    d.db.close();
  }
});

test("a partial credential write rolls back all routes; disabled legacy values remain inactive", () => {
  const d = fixture();
  try {
    d.add("first");
    d.add("second");
    d.add("third");
    d.bridge.save({ enabled: true, upstreamProxyUrl: fixtureProxy });
    d.failAfter(3); // update + OAuth compatibility rows and one provider were staged.
    expect(d.bridge.retireLegacyOutboundProxy().blocked).toBe(true);
    expect(d.providers.getProviderWithSecret("first")?.upstreamProxyUrl).toBeUndefined();
    expect(d.providers.hasMigratedOutboundProxy("first")).toBe(false);
    expect(d.db.prepare("SELECT * FROM retired_outbound_proxy_routes").all()).toEqual([]);
    expect(d.bridge.get().upstreamProxyUrl).toBe(fixtureProxy);
    d.bridge.save({ enabled: false, upstreamProxyUrl: fixtureProxy });
    expect(d.bridge.retireLegacyOutboundProxy()).toEqual({ migratedProviderCount: 0, blockedProviderIds: [], blocked: false });
    expect(d.bridge.get()).toEqual({});
    expect(d.bridge.getDesktopUpdateProxyUrl()).toBeUndefined();
    expect(d.bridge.getLegacyChatGptSubscriptionProxy()).toBeUndefined();
    expect(d.providers.getProviderWithSecret("first")?.upstreamProxyUrl).toBeUndefined();
  } finally {
    d.db.close();
  }
});

test("a corrupt obsolete address cannot conceal or erase valid shared request headers", () => {
  const d = fixture();
  try {
    d.db.prepare("INSERT INTO workflow_settings VALUES ('proxy_bridge', ?, 'test')").run(
      JSON.stringify({ enabled: true, upstreamProxyUrl: "not-a-proxy!secret", upstreamUserAgent: "preserved" }),
    );
    d.bridge.retireLegacyOutboundProxy();
    expect(d.bridge.get()).toEqual({ upstreamUserAgent: "preserved" });
  } finally {
    d.db.close();
  }
});

test("a resumed legacy ASR migration accepts its materialized route, not a later unrelated proxy", () => {
  const d = fixture();
  try {
    const catalog = new MediaCandidateCatalog(d.providers, d.db);
    const original = {
      feature: "asr" as const, profileId: "recording-profile-test", name: "Speech",
      endpoint: "https://speech.invalid/v1", apiCompat: "openai_audio_transcriptions" as const,
      modelId: "whisper-fixture", apiKey: "fake-audio-key",
    };
    const candidate = catalog.migrate(original);
    const initial = catalog.resolve(candidate, "asr");
    expect(initial.proxyUrl).toBeUndefined();

    d.bridge.save({ upstreamProxyUrl: fixtureProxy });
    expect(d.bridge.retireLegacyOutboundProxy().migratedProviderCount).toBe(1);
    expect(catalog.migrate(original)).toBe(candidate);
    expect(catalog.resolve(candidate, "asr").proxyUrl).toBe(fixtureProxy);

    const supplier = d.providers.getProvider(initial.providerId)!;
    d.providers.saveProvider({ ...supplier, upstreamProxyUrl: explicitProxy });
    expect(() => catalog.migrate(original)).toThrow("已有绑定存在冲突");
  } finally {
    d.db.close();
  }
});

test("retiring the proxy preserves previously saved User-Agent fields, including historical extras", () => {
  const d = fixture();
  try {
    const historical = {
      upstreamUserAgent: "legacy-UA/mock ",
      upstreamUserAgents: { claude: "legacy-Claude", codex: "legacy-Codex", pi: "legacy-PI", historical: "unknown-but-kept" },
      unknownMetadata: { fixture: true },
    };
    d.db.prepare("INSERT INTO workflow_settings VALUES ('proxy_bridge', ?, 'test')").run(
      JSON.stringify({ ...historical, enabled: true, upstreamProxyUrl: fixtureProxy }),
    );
    expect(d.bridge.retireLegacyOutboundProxy().blocked).toBe(false);
    expect(d.bridge.getDesktopUpdateProxyUrl()).toBe(fixtureProxy);
    const persisted = d.db.prepare("SELECT value_json FROM workflow_settings WHERE key='proxy_bridge'").get() as { value_json: string };
    expect(JSON.parse(persisted.value_json)).toEqual(historical);
  } finally {
    d.db.close();
  }
});
