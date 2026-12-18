import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createProviderStore } from "../src/main/provider-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";
import { removeTempDirectory } from "./helpers/temp-directory";

const sqliteAvailable = await (async () => {
  try {
    await import("node:sqlite");
    return true;
  } catch {
    return false;
  }
})();

test.skipIf(!sqliteAvailable)("legacy route protocol conflict requires model confirmation", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-candidate-protocol-migration-"));
  const filename = path.join(dir, "eco.sqlite");
  try {
    let store = await createProviderStore(filename, testProviderCodec);
    const provider = store.saveProvider({
      name: "Mixed",
      baseUrl: "https://api.test",
      apiKey: "key",
      apiCompat: "openai_responses",
      defaultModel: "model",
      enabled: true,
    });
    const candidate = store.saveCandidateModel({ providerId: provider.id, modelId: "model" });
    store.saveRouteProfile({
      name: "legacy",
      routes: (["main", "explore", "architect", "coder", "reviewer", "tester"] as const).map((role) => ({
        role,
        providerId: provider.id,
        modelId: "model",
        apiCompat: "anthropic" as const,
      })),
    });
    const db = new DatabaseSync(filename);
    try {
      db.exec("DROP INDEX provider_candidate_identity; ALTER TABLE provider_candidate_models DROP COLUMN endpoint_id");
      db.prepare("UPDATE provider_candidate_models SET api_compat = NULL WHERE id = ?").run(candidate.id);
    } finally {
      db.close();
    }
    store = await createProviderStore(filename, testProviderCodec);
    expect(store.listCandidateModels(provider.id)[0]?.apiCompat).toBeUndefined();
    expect(() =>
      store.saveCandidateModel({ id: candidate.id, providerId: provider.id, modelId: "model" }),
    ).toThrow("请确认模型协议");
    const repaired = store.saveCandidateModel({
      providerId: provider.id,
      modelId: "model",
      apiCompat: "anthropic",
    });
    expect(repaired.id).toBe(candidate.id);
    expect(repaired.apiCompat).toBe("anthropic");
  } finally {
    await removeTempDirectory(dir);
  }
});

test.skipIf(!sqliteAvailable)(
  "candidate remote compaction migrates as off and persists per model",
  async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-candidate-remote-compaction-"));
    const filename = path.join(dir, "eco.sqlite");
    let store = await createProviderStore(filename, testProviderCodec);
    const provider = store.saveProvider({
      name: "Responses",
      baseUrl: "https://example.test",
      apiKey: "test",
      defaultModel: "legacy",
      enabled: true,
      apiCompat: "openai_responses",
    });
    const legacy = store.saveCandidateModel({
      providerId: provider.id,
      modelId: "legacy",
      manualSpec: { contextTokens: 128_000, supportsNativeWebSearch: false },
    });
    const db = new DatabaseSync(filename);
    try {
      // Simulate the pre-upgrade schema with a real candidate row.
      db.exec("ALTER TABLE provider_candidate_models DROP COLUMN manual_supports_remote_compaction");
      store = await createProviderStore(filename, testProviderCodec);
      expect(store.listCandidateModels(provider.id)[0]?.manualSpec).toEqual(legacy.manualSpec);
      const remote = store.saveCandidateModel({
        providerId: provider.id,
        modelId: "remote",
        manualSpec: { supportsRemoteCompaction: true },
      });
      store = await createProviderStore(filename, testProviderCodec);
      expect(
        store.listCandidateModels(provider.id).find((model) => model.id === remote.id)?.manualSpec
          ?.supportsRemoteCompaction,
      ).toBe(true);
      expect(
        store.listCandidateModels(provider.id).find((model) => model.id === legacy.id)?.manualSpec
          ?.supportsRemoteCompaction,
      ).toBeUndefined();
      store.syncCandidateModels(provider.id, [
        { id: "remote", displayName: "Remote" },
        { id: "added", displayName: "Added" },
      ]);
      expect(
        store.listCandidateModels(provider.id).find((model) => model.id === remote.id)?.manualSpec
          ?.supportsRemoteCompaction,
      ).toBe(true);
      expect(
        store.listCandidateModels(provider.id).find((model) => model.modelId === "added")?.manualSpec,
      ).toBeUndefined();
      store.saveCandidateModel({ ...remote, manualSpec: { supportsRemoteCompaction: false } });
      expect(
        store.listCandidateModels(provider.id).find((model) => model.id === remote.id)?.manualSpec
          ?.supportsRemoteCompaction,
      ).toBe(false);
      const { manualSpec: _manualSpec, ...withoutManual } = remote;
      store.saveCandidateModel(withoutManual);
      expect(
        store.listCandidateModels(provider.id).find((model) => model.id === remote.id)?.manualSpec,
      ).toBeUndefined();
    } finally {
      db.close();
      await removeTempDirectory(dir);
    }
  },
);

test.skipIf(!sqliteAvailable)("provider version defaults to v1 and persists custom value", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-version-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const defaulted = store.saveProvider({
    name: "DefaultVersion",
    baseUrl: "https://api.example.com",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });
  expect(defaulted.version).toBe("v1");
  expect(store.listProviders()[0]?.version).toBe("v1");

  const custom = store.saveProvider({
    id: defaulted.id,
    name: "DefaultVersion",
    baseUrl: "https://api.example.com",
    version: "v2",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });
  expect(custom.version).toBe("v2");

  const emptied = store.saveProvider({
    id: defaulted.id,
    name: "DefaultVersion",
    baseUrl: "https://api.example.com",
    version: "  ",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });
  expect(emptied.version).toBe("v1");
});

test.skipIf(!sqliteAvailable)(
  "supplier endpoints update default references and preserve additional endpoint definitions",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-model-endpoints-"));
    try {
      const store = await createProviderStore(path.join(dir, "eco.sqlite"), testProviderCodec);
      const provider = store.saveProvider({
        name: "Mixed",
        baseUrl: "http://localhost:8000",
        requestPath: "/old",
        version: "v1",
        apiKey: "k",
        defaultModel: "a",
        apiCompat: "openai_responses",
        enabled: true,
      });
      const response = store.saveCandidateModel({ providerId: provider.id, modelId: "a" });
      const messages = store.saveCandidateModel({
        providerId: provider.id,
        modelId: "b",
        baseUrl: "https://messages.example.test",
        requestPath: "/anthropic",
        version: "v3",
        apiCompat: "anthropic",
      });
      const pathOnly = store.saveCandidateModel({
        providerId: provider.id,
        modelId: "c",
        requestPath: "/custom",
      });
      const other = store.saveProvider({ ...provider, id: "other" });
      const otherModel = store.saveCandidateModel({ providerId: other.id, modelId: "a" });
      store.saveProvider({
        id: provider.id,
        name: "Mixed",
        baseUrl: "http://localhost:9000",
        requestPath: "/new",
        version: "v2",
        apiKey: "k",
        defaultModel: "a",
        apiCompat: "openai_chat_completions",
        enabled: true,
      });
      const models = store.listCandidateModels(provider.id);
      expect(models.find((model) => model.id === response.id)).toMatchObject({
        baseUrl: "http://localhost:9000",
        requestPath: "/new",
        version: "v2",
        apiCompat: "openai_chat_completions",
      });
      expect(models.find((model) => model.id === messages.id)).toMatchObject({
        baseUrl: "https://messages.example.test",
        requestPath: "/anthropic",
        version: "v3",
        apiCompat: "anthropic",
      });
      expect(models.find((model) => model.id === pathOnly.id)).toMatchObject({
        baseUrl: "http://localhost:9000",
        requestPath: "/custom",
        version: "v1",
      });
      expect(store.listCandidateModels(other.id)).toEqual([otherModel]);
      // Endpoint references keep following supplier changes after reopening storage.
      const updated = store.listProviders().find((entry) => entry.id === provider.id)!;
      store.saveProvider({ ...updated, baseUrl: "https://new.example.test", requestPath: "", version: "" });
      const reopened = await createProviderStore(path.join(dir, "eco.sqlite"), testProviderCodec);
      expect(
        reopened.listCandidateModels(provider.id).find((model) => model.id === response.id),
      ).toMatchObject({
        baseUrl: "https://new.example.test",
        requestPath: "",
        version: "v1",
        apiCompat: "openai_chat_completions",
      });
    } finally {
      await removeTempDirectory(dir);
    }
  },
);

test.skipIf(!sqliteAvailable)("fresh provider store does not auto-seed providers or routes", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-store-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const settings = store.getSettings();
  expect(settings.providers).toHaveLength(0);
  expect(settings.routeProfiles).toHaveLength(0);
});

test.skipIf(!sqliteAvailable)(
  "provider lookup and partial saves preserve subscription authentication",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-subscription-auth-"));
    const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);
    const input = {
      id: "eco-coding-chatgpt",
      name: "ChatGPT OAuth",
      baseUrl: "https://api.openai.com",
      apiCompat: "openai_responses" as const,
      tokenCountMode: "openai_responses" as const,
      authMethod: "chatgpt_subscription" as const,
      credentialPoolId: "chatgpt-default",
      apiKey: "",
      defaultModel: "gpt-6-astra",
      enabled: true,
    };
    const saved = store.saveProvider(input);
    expect(saved.authMethod).toBe(input.authMethod);
    expect(saved.credentialPoolId).toBe(input.credentialPoolId);

    // Settings reads must see the same authentication as the provider list;
    // otherwise the built-in provider migration emits settings.updated on every read.
    for (let read = 0; read < 3; read += 1) {
      expect(store.getProviderWithSecret(input.id)).toEqual({
        ...store.listProviders()[0],
        apiKey: "",
      });
      expect(store.getProviderWithSecret(input.id)?.updatedAt).toBe(saved.updatedAt);
    }

    // An edit that omits auth fields must retain the existing subscription binding.
    const edited = store.saveProvider({
      id: input.id,
      name: input.name,
      baseUrl: input.baseUrl,
      apiKey: "",
      defaultModel: input.defaultModel,
      enabled: true,
    });
    expect(edited.authMethod).toBe(input.authMethod);
    expect(edited.credentialPoolId).toBe(input.credentialPoolId);
    expect(store.listProviders()[0]?.authMethod).toBe(input.authMethod);
    expect(store.listProviders()[0]?.credentialPoolId).toBe(input.credentialPoolId);
  },
);

test.skipIf(!sqliteAvailable)("route profiles have no active flag semantics", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-profiles-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const provider = store.saveProvider({
    name: "P",
    baseUrl: "https://api.example.com",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });

  const routes = (modelId: string) => [
    { role: "main" as const, providerId: provider.id, modelId },
    { role: "explore" as const, providerId: provider.id, modelId },
    { role: "architect" as const, providerId: provider.id, modelId },
    { role: "coder" as const, providerId: provider.id, modelId },
    { role: "reviewer" as const, providerId: provider.id, modelId },
    { role: "tester" as const, providerId: provider.id, modelId },
  ];

  const first = store.saveRouteProfile({
    name: "方案一",
    routes: routes("m1"),
  });

  const second = store.saveRouteProfile({
    name: "方案二",
    routes: routes("m2"),
  });

  const profiles = store.listRouteProfiles();
  expect(store.getSettings().routeProfiles).toEqual([]);
  expect(profiles).toHaveLength(2);
  expect(profiles.every((profile) => !("isActive" in profile))).toBe(true);
  expect(first.id).not.toBe(second.id);
});

test.skipIf(!sqliteAvailable)(
  "settings do not seed Mori roles or derived orchestrations",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-orchestration-"));
    const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

    const provider = store.saveProvider({
      name: "P",
      baseUrl: "https://api.example.com",
      apiKey: "k",
      defaultModel: "m1",
      enabled: true,
    });

    store.saveRouteProfile({
      name: "默认编程",
      routes: [
        { role: "main", providerId: provider.id, modelId: "planner-model" },
        { role: "explore", providerId: provider.id, modelId: "explore-model" },
        { role: "architect", providerId: provider.id, modelId: "architect-model" },
        { role: "coder", providerId: provider.id, modelId: "coder-model" },
        { role: "reviewer", providerId: provider.id, modelId: "reviewer-model" },
        { role: "tester", providerId: provider.id, modelId: "tester-model" },
      ],
    });

    const settings = store.getSettings();
    expect(settings.agentTemplates).toEqual([]);
    expect(settings.mainAgentConfigs).toEqual([]);
    expect(settings.mainAgentPrompts).toEqual([]);
    expect(settings.subagentOrchestrations).toEqual([]);
    expect(settings.routeProfiles).toEqual([]);
    expect(store.listRouteProfiles()[0]?.name).toBe("默认编程");
  },
);

test.skipIf(!sqliteAvailable)("provider token count mode is persisted explicitly", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-token-count-mode-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const provider = store.saveProvider({
    name: "P",
    baseUrl: "https://api.example.com",
    apiKey: "k",
    defaultModel: "m1",
    tokenCountMode: "openai_responses",
    enabled: true,
  });
  expect(provider.tokenCountMode).toBe("openai_responses");
  expect(store.getProviderWithSecret(provider.id)?.tokenCountMode).toBe("openai_responses");

  expect(() =>
    store.saveProvider({
      id: provider.id,
      name: "P",
      baseUrl: "https://api.example.com",
      apiKey: "",
      defaultModel: "m1",
      tokenCountMode: "invalid" as never,
      enabled: true,
    }),
  ).toThrow("无效的 Provider token 计数模式");
});

test.skipIf(!sqliteAvailable)("legacy local counting is read as native server counting", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-native-count-migration-"));
  const filename = path.join(dir, "eco.sqlite");
  const store = await createProviderStore(filename, testProviderCodec);
  const provider = store.saveProvider({
    name: "P",
    baseUrl: "https://example.test",
    apiKey: "test",
    defaultModel: "m",
    enabled: true,
  });
  expect(provider.tokenCountMode).toBe("provider_native");
  const db = new DatabaseSync(filename);
  try {
    db.prepare("UPDATE provider_configs SET token_count_mode = 'local_heuristic' WHERE id = ?").run(
      provider.id,
    );
    expect(store.getProviderWithSecret(provider.id)?.tokenCountMode).toBe("provider_native");
    expect(
      store.saveProvider({
        id: provider.id,
        name: "P",
        baseUrl: "https://example.test",
        defaultModel: "m",
        enabled: true,
      }).tokenCountMode,
    ).toBe("provider_native");
    expect(
      db.prepare("SELECT token_count_mode FROM provider_configs WHERE id = ?").get(provider.id),
    ).toMatchObject({ token_count_mode: "provider_native" });
  } finally {
    db.close();
    await removeTempDirectory(dir);
  }
});

test.skipIf(!sqliteAvailable)("candidate model manual pricing preserves zero values", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-candidate-zero-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const provider = store.saveProvider({
    name: "P",
    baseUrl: "https://api.example.com",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });

  const saved = store.saveCandidateModel({
    providerId: provider.id,
    modelId: "free-model",
    manualSpec: {
      inputPerM: 0,
      outputPerM: 0,
      cacheReadPerM: 0,
      cacheWritePerM: 0,
      priceMultiplier: 0,
    },
  });

  expect(saved.manualSpec).toEqual({
    inputPerM: 0,
    outputPerM: 0,
    cacheReadPerM: 0,
    cacheWritePerM: 0,
    priceMultiplier: 0,
  });
  expect(store.listCandidateModels(provider.id)[0]?.manualSpec).toEqual(saved.manualSpec);
});

test.skipIf(!sqliteAvailable)(
  "upstream model sync adds candidates without overwriting manual metadata",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-candidate-sync-"));
    const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);
    const provider = store.saveProvider({
      id: "eco-coding-chatgpt",
      name: "ChatGPT OAuth",
      baseUrl: "https://api.openai.com",
      apiKey: "",
      authMethod: "chatgpt_subscription",
      defaultModel: "gpt-5",
      enabled: true,
    });

    const first = store.syncCandidateModels(provider.id, [
      { id: "gpt-5.6-luna", displayName: "GPT-5.6 Luna" },
    ]);
    expect(first.changed).toBe(true);
    expect(first.models[0]?.displayName).toBe("GPT-5.6 Luna");

    store.saveCandidateModel({
      id: first.models[0]!.id,
      providerId: provider.id,
      modelId: "gpt-5.6-luna",
      displayName: "我的模型",
      manualSpec: { contextTokens: 12345 },
    });
    const second = store.syncCandidateModels(provider.id, [
      { id: "gpt-5.6-luna", displayName: "官方名称" },
      { id: "gpt-5.6-mini", displayName: "GPT-5.6 Mini" },
    ]);
    expect(second.changed).toBe(true);
    expect(second.models).toHaveLength(2);
    expect(second.models.find((model) => model.modelId === "gpt-5.6-luna")).toMatchObject({
      displayName: "我的模型",
      manualSpec: { contextTokens: 12345 },
    });
  },
);

test.skipIf(!sqliteAvailable)("deletes the only unreferenced provider and its candidate models", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-delete-only-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const provider = store.saveProvider({
    name: "Only",
    baseUrl: "https://api.example.com",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });
  store.saveCandidateModel({
    providerId: provider.id,
    modelId: "m1",
  });

  store.deleteProvider(provider.id);

  expect(store.listProviders()).toEqual([]);
  expect(store.listCandidateModels(provider.id)).toEqual([]);
});

test.skipIf(!sqliteAvailable)(
  "deleting a provider archives the complete retired preset before enforcing foreign keys",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-delete-route-"));
    const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

    const provider = store.saveProvider({
      name: "Referenced",
      baseUrl: "https://api.example.com",
      apiKey: "k",
      defaultModel: "m1",
      enabled: true,
    });
    store.saveCandidateModel({
      providerId: provider.id,
      modelId: "m1",
    });
    store.saveRouteProfile({
      name: "Uses provider",
      routes: [
        { role: "main", providerId: provider.id, modelId: "m1" },
        { role: "explore", providerId: provider.id, modelId: "m1" },
        { role: "architect", providerId: provider.id, modelId: "m1" },
        { role: "coder", providerId: provider.id, modelId: "m1" },
        { role: "reviewer", providerId: provider.id, modelId: "m1" },
        { role: "tester", providerId: provider.id, modelId: "m1" },
      ],
    });

    store.deleteProvider(provider.id);

    expect(store.listProviders()).toEqual([]);
    expect(store.listCandidateModels(provider.id)).toEqual([]);
    expect(store.listRouteProfiles()).toEqual([]);
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path.join(dir, "eco-coding.sqlite"), { readOnly: true });
    try {
      const archive = db.prepare("SELECT snapshot_json FROM retired_model_route_profiles_archive").all();
      expect(archive).toHaveLength(1);
      const snapshot = JSON.parse(String(archive[0]?.snapshot_json));
      expect(snapshot.profile.name).toBe("Uses provider");
      expect(snapshot.routes).toHaveLength(6);
      expect(snapshot.routes.map((row: { provider_id: string }) => row.provider_id)).toEqual(Array(6).fill(provider.id));
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  },
);

test.skipIf(!sqliteAvailable)("deleting an unreferenced provider does not rewrite routes", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-delete-unreferenced-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const retained = store.saveProvider({
    name: "Retained",
    baseUrl: "https://retained.example.com",
    apiKey: "k",
    defaultModel: "retained-model",
    enabled: true,
  });
  const removed = store.saveProvider({
    name: "Removed",
    baseUrl: "https://removed.example.com",
    apiKey: "k",
    defaultModel: "removed-model",
    enabled: true,
  });
  store.saveRouteProfile({
    name: "Retained routes",
    routes: [
      { role: "main", providerId: retained.id, modelId: "planner-model" },
      { role: "explore", providerId: retained.id, modelId: "explore-model" },
      { role: "architect", providerId: retained.id, modelId: "architect-model" },
      { role: "coder", providerId: retained.id, modelId: "coder-model" },
      { role: "reviewer", providerId: retained.id, modelId: "reviewer-model" },
      { role: "tester", providerId: retained.id, modelId: "tester-model" },
    ],
  });
  const routesBeforeDelete = store.listRouteProfiles()[0]?.routes;

  store.deleteProvider(removed.id);

  expect(store.listProviders().map((entry) => entry.id)).toEqual([retained.id]);
  expect(store.listRouteProfiles()[0]?.routes).toEqual(routesBeforeDelete);
});

test.skipIf(!sqliteAvailable)("rejects deleting an unknown provider", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-delete-missing-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  expect(() => store.deleteProvider("missing")).toThrow("找不到 Provider：missing");
});

test.skipIf(!sqliteAvailable)("per-provider upstream proxy persists, validates, and clears", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-proxy-"));
  const store = await createProviderStore(path.join(dir, "eco-coding.sqlite"), testProviderCodec);

  const saved = store.saveProvider({
    name: "ProxyProvider",
    baseUrl: "https://api.example.com",
    upstreamProxyUrl: " socks5://127.0.0.1:7890 ",
    apiKey: "k",
    defaultModel: "m1",
    enabled: true,
  });
  expect(saved.upstreamProxyUrl).toBe("socks5://127.0.0.1:7890");
  expect(store.getProviderWithSecret(saved.id)?.upstreamProxyUrl).toBe("socks5://127.0.0.1:7890");

  // Omitting the field keeps the existing value; empty string clears it.
  const kept = store.saveProvider({
    id: saved.id,
    name: "ProxyProvider",
    baseUrl: "https://api.example.com",
    apiKey: "k2",
    defaultModel: "m1",
    enabled: true,
  });
  expect(kept.upstreamProxyUrl).toBe("socks5://127.0.0.1:7890");
  const cleared = store.saveProvider({
    id: saved.id,
    name: "ProxyProvider",
    baseUrl: "https://api.example.com",
    upstreamProxyUrl: "  ",
    apiKey: "k2",
    defaultModel: "m1",
    enabled: true,
  });
  expect(cleared.upstreamProxyUrl).toBeUndefined();

  store.saveProvider({
    id: saved.id,
    name: "ProxyProvider",
    baseUrl: "https://api.example.com",
    upstreamProxyUrl: "socks5://127.0.0.1:7890",
    apiKey: "k2",
    defaultModel: "m1",
    enabled: true,
  });
  store.clearProviderUpstreamProxy(saved.id);
  expect(store.getProviderWithSecret(saved.id)?.upstreamProxyUrl).toBeUndefined();
  expect(() => store.clearProviderUpstreamProxy("missing")).toThrow("找不到 Provider：missing");

  expect(() =>
    store.saveProvider({
      id: saved.id,
      name: "ProxyProvider",
      baseUrl: "https://api.example.com",
      upstreamProxyUrl: "ftp://127.0.0.1:21",
      apiKey: "k2",
      defaultModel: "m1",
      enabled: true,
    }),
  ).toThrow(/无效的上游代理 URL/);
});

test.skipIf(!sqliteAvailable)(
  "provider endpoint changes roll back if a referenced endpoint is removed",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-endpoint-rollback-"));
    try {
      const store = await createProviderStore(path.join(dir, "eco.sqlite"), testProviderCodec);
      const provider = store.saveProvider({
        name: "Rollback",
        baseUrl: "https://old.test",
        defaultModel: "a",
        enabled: true,
      });
      const model = store.saveCandidateModel({
        providerId: provider.id,
        modelId: "a",
        requestPath: "/separate",
      });
      expect(() => store.saveProvider({ ...provider, baseUrl: "https://new.test", endpoints: [] })).toThrow(
        "仍被候选模型引用",
      );
      expect(store.getProviderWithSecret(provider.id)?.baseUrl).toBe("https://old.test");
      expect(store.getCandidateModel(model.id)?.requestPath).toBe("/separate");
    } finally {
      await removeTempDirectory(dir);
    }
  },
);

test.skipIf(!sqliteAvailable)(
  "legacy endpoint copies become deduplicated supplier references and new rows store no address",
  async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-endpoint-reference-migration-"));
    const filename = path.join(dir, "eco.sqlite");
    try {
      let store = await createProviderStore(filename, testProviderCodec);
      const provider = store.saveProvider({
        name: "Migration",
        baseUrl: "https://supplier.test",
        requestPath: "/default",
        apiCompat: "openai_responses",
        defaultModel: "default",
        enabled: true,
      });
      const original = store.saveCandidateModel({ providerId: provider.id, modelId: "default" });
      const one = store.saveCandidateModel({ providerId: provider.id, modelId: "one" });
      const two = store.saveCandidateModel({ providerId: provider.id, modelId: "two" });
      const db = new DatabaseSync(filename);
      try {
        db.exec("DROP INDEX provider_candidate_identity; ALTER TABLE provider_candidate_models DROP COLUMN endpoint_id");
        db.prepare(
          "UPDATE provider_candidate_models SET base_url = ?, request_path = ?, version = 'v1', api_compat = 'openai_responses'",
        ).run(provider.baseUrl, "/default");
        db.prepare(
          "UPDATE provider_candidate_models SET request_path = '/anthropic', api_compat = 'anthropic' WHERE id IN (?, ?)",
        ).run(one.id, two.id);
        store = await createProviderStore(filename, testProviderCodec);
        const candidates = store.listCandidateModels(provider.id);
        expect(candidates.find((model) => model.id === original.id)?.endpointId).toBe("default");
        expect(candidates.find((model) => model.id === one.id)?.endpointId).toBe(
          candidates.find((model) => model.id === two.id)?.endpointId,
        );
        expect(store.listProviders()[0]?.endpoints).toHaveLength(1);
        const fresh = store.getProviderWithSecret(provider.id)!;
        store.saveProvider({ ...fresh, baseUrl: "https://new-supplier.test" });
        expect(store.getCandidateModel(one.id)).toMatchObject({
          baseUrl: "https://new-supplier.test",
          requestPath: "/anthropic",
          apiCompat: "anthropic",
        });
        const row = db
          .prepare(
            "SELECT base_url, request_path, version, api_compat FROM provider_candidate_models WHERE id = ?",
          )
          .get(one.id);
        expect(row).toMatchObject({ base_url: null, request_path: null, version: null, api_compat: null });
        const reopened = await createProviderStore(filename, testProviderCodec);
        expect(reopened.getCandidateModel(two.id)?.endpointId).toBe(
          store.getCandidateModel(one.id)?.endpointId,
        );
        expect(reopened.listProviders()[0]?.endpoints).toHaveLength(1);
      } finally {
        db.close();
      }
    } finally {
      await removeTempDirectory(dir);
    }
  },
);
