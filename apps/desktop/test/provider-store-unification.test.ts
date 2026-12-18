import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { ProviderStore } from "../src/main/provider-store";
import { AGENT_ROLES, type ProviderConfigInput, type ProviderEndpoint } from "../src/shared/ipc";
import { createTestProviderSecretCodec, testProviderCodec as codec } from "./helpers/provider-secret-codec";

const cleanup: DatabaseSync[] = [];
afterEach(() => {
  for (const db of cleanup.splice(0)) db.close();
});

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  cleanup.push(db);
  return db;
}

const input: ProviderConfigInput = {
  id: "provider",
  name: "Mixed",
  baseUrl: "https://api.example.test",
  apiCompat: "openai_chat_completions",
  apiKey: "fixture-initial-secret",
  enabled: true,
  defaultModel: "",
};
function fixture() {
  const db = database();
  const store = new ProviderStore(db, codec);
  store.initialize();
  const provider = store.saveProvider(input);
  return { db, store, provider, providerId: provider.id };
}

function legacyDb() {
  const db = database();
  db.exec(`
    CREATE TABLE provider_configs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL,
      api_key TEXT NOT NULL, upstream_proxy_url TEXT NOT NULL,
      default_model TEXT NOT NULL, enabled INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO provider_configs VALUES ('old','Legacy','https://legacy.test','fixture-legacy-key',
      'http://legacy-user:legacy-password@proxy.example:1234','shared',1,'2024','2025');
    CREATE TABLE provider_candidate_models (
      id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, model_id TEXT NOT NULL,
      display_name TEXT, manual_context_tokens INTEGER, manual_input_per_m REAL,
      sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(provider_id, model_id), FOREIGN KEY(provider_id) REFERENCES provider_configs(id) ON DELETE CASCADE
    );
    INSERT INTO provider_candidate_models VALUES ('stable','old','shared','Original',12000,0,7,'2024','2025');
  `);
  return db;
}

test("real inline UNIQUE upgrade preserves stable IDs, manual metadata and credentials across restart", () => {
  const db = legacyDb();
  const store = new ProviderStore(db, codec);
  store.initialize();
  expect(store.getCandidateModel("stable")).toMatchObject({
    endpointId: "default",
    displayName: "Original",
    sortOrder: 7,
    createdAt: "2024",
    updatedAt: "2025",
    manualSpec: { contextTokens: 12000, inputPerM: 0 },
  });
  const other = store.saveCandidateModel({
    id: "explicit-import",
    providerId: "old",
    modelId: "shared",
    endpointId: "protocol:openai_embeddings",
  });
  expect(other.id).toBe("explicit-import");
  expect(() =>
    db.exec(`INSERT INTO provider_candidate_models
    (id, provider_id, model_id, endpoint_id, created_at, updated_at)
    VALUES ('collision', 'old', 'shared', 'default', '', '')`),
  ).toThrow("UNIQUE");
  const fields = db.prepare("SELECT * FROM provider_configs WHERE id = 'old'").get();
  expect(fields?.api_key).toBe("");
  expect(fields?.encrypted_api_key).toMatch(/^safe-v1:/);
  const reopened = new ProviderStore(db, codec);
  reopened.initialize();
  reopened.initialize();
  expect(reopened.listCandidateModels("old").map((m) => m.id)).toEqual(["stable", "explicit-import"]);
  expect(reopened.getProviderWithSecret("old")).toMatchObject({
    apiKey: "fixture-legacy-key",
    upstreamProxyUrl: "http://legacy-user:legacy-password@proxy.example:1234",
  });
  expect(db.prepare("SELECT * FROM provider_configs WHERE id = 'old'").get()).toEqual(fields);
  for (const secret of ["fixture-legacy-key", "legacy-user", "legacy-password"]) {
    expect(JSON.stringify(fields)).not.toContain(secret);
    expect(JSON.stringify(reopened.getSettings())).not.toContain(secret);
  }
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});

test("legacy key waits for safe storage and is not returned to callers or mixed with another provider", () => {
  const db = legacyDb();
  const unavailable = new ProviderStore(db, { ...codec, isAvailable: () => false });
  unavailable.initialize();
  expect(unavailable.getProvider("old")?.credentialError).toContain("尚未安全迁移");
  expect(() => unavailable.getProviderWithSecret("old")).toThrow("尚未安全迁移");
  expect(unavailable.listProvidersWithSecrets()[0]).toMatchObject({ enabled: false, apiKey: "" });
  expect(JSON.stringify(unavailable.getSettings())).not.toContain("fixture-legacy-key");
  expect(() => unavailable.saveProvider(input)).toThrow("安全存储不可用");
  expect(unavailable.getProvider("provider")).toBeUndefined();
  expect(db.prepare("SELECT api_key FROM provider_configs WHERE id = 'old'").get()?.api_key).toBe(
    "fixture-legacy-key",
  );
  const recovered = new ProviderStore(db, codec);
  recovered.initialize();
  expect(recovered.getProviderWithSecret("old")?.apiKey).toBe("fixture-legacy-key");
  expect(db.prepare("SELECT api_key FROM provider_configs WHERE id = 'old'").get()?.api_key).toBe("");
  const locked = new ProviderStore(db, createTestProviderSecretCodec());
  locked.initialize();
  locked.saveProvider(input);
  const all = locked.listProvidersWithSecrets();
  expect(all.find((p) => p.id === "old")).toMatchObject({ enabled: false, apiKey: "" });
  expect(all.find((p) => p.id === "provider")).toMatchObject({
    enabled: true,
    apiKey: "fixture-initial-secret",
  });
  expect(() => locked.getProviderWithSecret("old")).toThrow("无法读取");
  expect(locked.getProvider("old")?.credentialError).toContain("无法读取");
  locked.saveProvider({ ...locked.getProvider("old")!, apiKey: "new", upstreamProxyUrl: "" });
  expect(locked.getProviderWithSecret("old")?.apiKey).toBe("new");
});

test("ordinary provider views and malformed-input errors never reveal API or proxy credentials", () => {
  const { store, db, provider } = fixture();
  const proxy = "socks5://fixture-private-name:fixture-private-password@proxy.test:8080";
  const saved = store.saveProvider({ ...provider, upstreamProxyUrl: proxy });
  expect(saved.upstreamProxyUrl).toBe("socks5://proxy.test:8080");
  store.saveProvider({ ...saved, name: "metadata-only" });
  expect(store.getProviderWithSecret(provider.id)?.upstreamProxyUrl).toBe(proxy);
  const row = db.prepare("SELECT * FROM provider_configs").get();
  const values = JSON.stringify([row, saved, store.getSettings()]);
  for (const value of ["fixture-private-name", "fixture-private-password", "fixture-initial-secret"])
    expect(values).not.toContain(value);
  expect(() =>
    store.saveProvider({ ...provider, apiKey: "replacement", upstreamProxyUrl: "http://bad-secret@" }),
  ).toThrow("无效的上游代理");
  expect(store.getProviderWithSecret(provider.id)?.apiKey).toBe("fixture-initial-secret");
  const broken = new ProviderStore(db, {
    ...codec,
    encrypt: (value) => {
      throw new Error(value);
    },
  });
  expect(() => broken.saveProvider({ ...provider, apiKey: "do-not-propagate" })).toThrow("加密失败");
  expect(store.getProviderWithSecret(provider.id)?.apiKey).toBe("fixture-initial-secret");
  const unprotected = new ProviderStore(db, { ...codec, encrypt: (value) => "plain:v1:" + value });
  expect(() => unprotected.saveProvider({ ...provider, apiKey: "secret" })).toThrow("加密失败");
  for (const baseUrl of [
    "https://user:pass@bad.test",
    "https://bad.test?token=fixture",
    "https://bad.test#fragment",
  ])
    expect(() => store.saveProvider({ ...provider, baseUrl })).toThrow("不能包含凭据");
  store.clearProviderApiKey(provider.id);
  store.clearProviderUpstreamProxy(provider.id);
  expect(store.getProviderWithSecret(provider.id)).toMatchObject({ apiKey: "", hasApiKey: false });
  expect(store.getProviderWithSecret(provider.id)).not.toHaveProperty("upstreamProxyUrl");
});

test("same upstream model in five protocols is filtered, refreshed, imported and reordered by endpoint", () => {
  const { store, db, providerId } = fixture();
  const base = { providerId, modelId: "shared" };
  const [chat] = store.bulkImportCandidateModels(providerId, ["shared", "  shared ", ""]);
  const [embed] = store.bulkImportCandidateModels(providerId, ["shared"], "protocol:openai_embeddings");
  const asr = store.saveCandidateModel({ ...base, endpointId: "protocol:openai_chat_audio" });
  const speech = store.saveCandidateModel({ ...base, endpointId: "protocol:openai_audio_speech" });
  const image = store.saveCandidateModel({ ...base, endpointId: "protocol:openai_images" });
  if (!chat || !embed) throw new Error("Missing candidates");
  expect(store.listCandidateModels(providerId)).toHaveLength(5);
  expect(store.listRouteCandidates(providerId).map((m) => m.id)).toEqual([chat.id]);
  expect(store.listEmbeddingModels().map((m) => m.candidateModelId)).toEqual([embed.id]);
  expect(image.capabilities).toEqual(["image_generation"]);
  expect(asr.capabilities).toEqual(["asr"]);
  expect(speech.capabilities).toEqual(["tts"]);
  expect(store.bulkImportCandidateModels(providerId, ["shared"], "protocol:openai_embeddings")).toEqual([]);
  store.syncCandidateModels(
    providerId,
    [{ id: "shared", displayName: "Only Embedding" }],
    "protocol:openai_embeddings",
  );
  expect(store.getCandidateModel(embed.id)?.displayName).toBe("Only Embedding");
  expect(store.getCandidateModel(chat.id)?.displayName).toBeUndefined();
  const ordered = [speech.id, asr.id, embed.id, image.id, chat.id];
  store.reorderCandidateModels(providerId, ordered);
  expect(() => store.reorderCandidateModels(providerId, [image.id, image.id])).toThrow("不能重复");
  expect(store.getProvider(providerId)?.defaultModel).toBe("shared");
  const reopened = new ProviderStore(db, codec);
  reopened.initialize();
  expect(reopened.listCandidateModels(providerId).map((model) => model.id)).toEqual(ordered);
  reopened.deleteCandidateModel(chat.id);
  expect(reopened.getProvider(providerId)?.defaultModel).toBe("");
  expect(reopened.listCandidateModels(providerId)).toHaveLength(4);
  expect(reopened.getCandidateModel(embed.id)?.displayName).toBe("Only Embedding");
});

test("ID edits are independent, endpoint changes retain metadata and batch rollback is atomic", () => {
  const { store, providerId, provider } = fixture();
  const base = { providerId, modelId: "dual" };
  const first = store.saveCandidateModel({
    ...base,
    id: "one",
    endpointId: "default",
    displayName: "Alias",
    sortOrder: 7,
    manualSpec: { contextTokens: 16000, outputPerM: 0 },
    modelsDevMapping: { providerKey: "up", modelId: "m" },
  });
  const second = store.saveCandidateModel({ ...base, id: "two", endpointId: "protocol:openai_audio_speech" });
  expect(() => store.saveCandidateModel({ ...base, displayName: "wrong" })).toThrow("多个端点");
  expect(() => store.saveCandidateModel({ ...base, id: "one", endpointId: second.endpointId })).toThrow(
    "已存在",
  );
  expect(() => store.saveCandidateModel({ ...base, id: "other", endpointId: "default" })).toThrow("已存在");
  const other = store.saveProvider({ ...provider, id: "other-provider" });
  expect(() => store.saveCandidateModel({ ...first, providerId: other.id })).toThrow("不能跨");
  expect(store.getCandidateModel("one")).toEqual(first);
  expect(store.getCandidateModel("two")).toEqual(second);
  const changed = store.saveCandidateModel({ ...base, id: "one", endpointId: "protocol:openai_images" });
  expect(changed).toMatchObject({
    id: first.id,
    displayName: "Alias",
    sortOrder: 7,
    manualSpec: first.manualSpec,
    modelsDevMapping: first.modelsDevMapping,
    capabilities: ["image_generation"],
  });
  expect(() => store.saveCandidateModel({ ...changed, capabilities: ["tts"] })).toThrow("不符合");
  store.saveCandidateModel({ ...changed, capabilities: ["image_edit", "image_generation", "image_edit"] });
  expect(store.getCandidateModel("one")?.capabilities).toEqual(["image_generation", "image_edit"]);
  expect(() =>
    store.runInTransaction(() => {
      store.saveProvider({ ...provider, apiKey: "changed-in-partial-import" });
      store.saveCandidateModel({ ...base, id: "three", endpointId: "default" });
      store.saveCandidateModel({ ...base, id: "conflict", endpointId: second.endpointId });
    }),
  ).toThrow("已存在");
  expect(store.getCandidateModel("three")).toBeUndefined();
  expect(store.getProviderWithSecret(providerId)?.apiKey).toBe("fixture-initial-secret");
});

test("an exact origin grant is required before embedding resolution, and does not survive an address change", () => {
  const { store, providerId, provider } = fixture();
  const endpoint: ProviderEndpoint = {
    id: "private",
    name: "Vector",
    baseUrl: "https://vector.test:444",
    requestPath: "/gateway",
    version: "v1",
    versionPolicy: "none",
    apiCompat: "openai_embeddings",
  };
  store.saveProvider({ ...provider, endpoints: [endpoint] });
  const vector = store.saveCandidateModel({ providerId, endpointId: endpoint.id, modelId: "vec" });
  const url = "https://vector.test:444/gateway";
  expect(store.listEmbeddingModels()).toEqual([]);
  expect(() => store.resolveEmbeddingProvider(vector.id, "vec", url)).toThrow("未授权");
  const authorized = { ...endpoint, credentialOrigin: "https://vector.test:444" };
  store.saveProvider({ ...provider, endpoints: [authorized] });
  expect(store.listEmbeddingModels()[0]?.baseURL).toBe(url);
  expect(store.resolveEmbeddingProvider(vector.id, "vec", url).apiKey).toBe("fixture-initial-secret");
  store.saveProvider({ ...provider, endpoints: [authorized], apiKey: "rotated" });
  expect(store.resolveEmbeddingProvider(vector.id, "vec", url).apiKey).toBe("rotated");
  store.saveProvider({ ...provider, endpoints: [{ ...authorized, baseUrl: "https://vector.test:445" }] });
  expect(store.getProvider(providerId)?.endpoints?.[0]?.credentialOrigin).toBeUndefined();
  expect(() => store.resolveEmbeddingProvider(vector.id, "vec", url)).toThrow("地址已变更");
  expect(() => store.resolveEmbeddingProvider(vector.id, "vec", "https://vector.test:445/gateway")).toThrow(
    "未授权",
  );
  for (const id of ["default", "protocol:fake", "protocol:openai_embeddings"])
    expect(() => store.saveProvider({ ...provider, endpoints: [{ ...endpoint, id }] })).toThrow("保留值");
});

test("route references survive restarts and old cloud payloads without ever choosing the first of multiple uses", () => {
  const { db, store, providerId } = fixture();
  const chat = store.saveCandidateModel({ providerId, modelId: "shared", endpointId: "default" });
  store.saveCandidateModel({ providerId, modelId: "shared", endpointId: "protocol:openai_embeddings" });
  const unique = store.saveCandidateModel({ providerId, modelId: "only", endpointId: "default" });
  const routes = AGENT_ROLES.map((role) => ({
    role,
    providerId,
    modelId: role === "main" ? "shared" : "only",
  }));
  const saved = store.saveRouteProfile({ id: "roles", name: "Roles", routes });
  expect(saved.routes.find((r) => r.role === "main")?.candidateModelId).toBeUndefined();
  expect(saved.routes.find((r) => r.role === "coder")?.candidateModelId).toBe(unique.id);
  db.exec("ALTER TABLE role_routes DROP COLUMN candidate_model_id");
  const reopened = new ProviderStore(db, codec);
  reopened.initialize();
  const legacy = reopened.listRouteProfiles()[0]!;
  expect(legacy.routes.find((r) => r.role === "main")?.candidateModelId).toBeUndefined();
  expect(legacy.routes.find((r) => r.role === "coder")?.candidateModelId).toBe(unique.id);
  reopened.replaceRouteProfilesForSync([
    {
      ...legacy,
      routes: routes.map((route) =>
        route.role === "main" ? { ...route, candidateModelId: chat.id } : route,
      ),
    },
  ]);
  reopened.replaceRouteProfilesForSync([{ ...legacy, routes }]);
  expect(reopened.listRouteProfiles()[0]?.routes.find((r) => r.role === "main")?.candidateModelId).toBe(
    chat.id,
  );
  expect(() => reopened.replaceRouteProfilesForSync([{ ...legacy, routes: [] }])).toThrow();
  expect(reopened.listRouteProfiles()[0]?.routes.find((r) => r.role === "main")?.candidateModelId).toBe(
    chat.id,
  );
});

test("legacy malformed and unsupported destinations are withheld from ordinary snapshots and never routed", () => {
  const db = legacyDb();
  db.exec(`
    ALTER TABLE provider_candidate_models ADD COLUMN base_url TEXT;
    UPDATE provider_candidate_models SET base_url = 'https://bad.test?access_token=inline-secret';
    UPDATE provider_configs SET base_url='https://legacy-user:legacy-pass@legacy.test';
  `);
  const store = new ProviderStore(db, codec);
  store.initialize();
  const snapshot = JSON.stringify([store.getSettings(), store.listCandidateModels("old")]);
  for (const hidden of ["legacy-user", "legacy-pass", "inline-secret"])
    expect(snapshot).not.toContain(hidden);
  expect(store.getProvider("old")?.credentialError).toContain("旧服务地址");
  expect(() => store.getProviderWithSecret("old")).toThrow("旧服务地址");
  expect(store.listProvidersWithSecrets()[0]).toMatchObject({ enabled: false, apiKey: "" });
  expect(store.listRouteCandidates("old")).toEqual([]);
  db.exec("UPDATE provider_configs SET base_url='https://safe.test', api_compat='unsupported-protocol'");
  expect(() => store.getProviderWithSecret("old")).toThrow("协议未知");
  expect(store.listRouteCandidates("old")).toEqual([]);
});

test("remote embeddings with missing secrets remain unavailable; a local keyless endpoint stays usable", () => {
  const { store, providerId, provider } = fixture();
  const candidate = store.saveCandidateModel({
    providerId,
    modelId: "vec",
    endpointId: "protocol:openai_embeddings",
  });
  store.clearProviderApiKey(providerId);
  expect(store.listEmbeddingModels()).toEqual([]);
  expect(() => store.resolveEmbeddingProvider(candidate.id, "vec", "https://api.example.test/v1")).toThrow(
    "密钥",
  );
  store.saveProvider({ ...provider, baseUrl: "http://127.0.0.1:5555" });
  expect(store.listEmbeddingModels()).toHaveLength(1);
  expect(store.resolveEmbeddingProvider(candidate.id, "vec", "http://127.0.0.1:5555/v1").apiKey).toBe("");
});

test("a partial schema failure rolls back both the legacy unique constraint and key migration", () => {
  const db = legacyDb();
  db.exec("CREATE TABLE provider_candidate_models_v2 (unexpected_column TEXT)");
  const store = new ProviderStore(db, codec);
  expect(() => store.initialize()).toThrow();
  expect(db.prepare("SELECT api_key FROM provider_configs WHERE id='old'").get()?.api_key).toBe(
    "fixture-legacy-key",
  );
  expect(db.prepare("SELECT id FROM provider_candidate_models").get()?.id).toBe("stable");
  expect(
    db
      .prepare("PRAGMA table_info(provider_candidate_models)")
      .all()
      .some((row) => row.name === "endpoint_id"),
  ).toBe(false);
  db.exec("DROP TABLE provider_candidate_models_v2");
  store.initialize();
  expect(store.getCandidateModel("stable")?.displayName).toBe("Original");
  expect(db.prepare("SELECT api_key FROM provider_configs WHERE id='old'").get()?.api_key).toBe("");
});

test("Codex effort declarations stay with the exact Responses endpoint and do not survive a changed address", () => {
  const { db, store, providerId } = fixture();
  const base = { ...input, apiCompat: "openai_responses" as const };
  store.saveProvider(base);
  const one = store.saveCandidateModel({
    providerId, modelId: "shared-name", endpointId: "default", codexGatewayReasoningEfforts: ["xhigh", "medium", "medium"],
  });
  const alias = store.saveCandidateModel({ providerId, modelId: "same-name-elsewhere", endpointId: "default" });
  expect(one.codexGatewayReasoningEfforts).toEqual(["medium", "xhigh"]);
  expect(alias.codexGatewayReasoningEfforts).toBeUndefined();
  const restarted = new ProviderStore(db, codec);
  restarted.initialize();
  expect(restarted.getCandidateModel(one.id)?.codexGatewayReasoningEfforts).toEqual(["medium", "xhigh"]);
  store.saveProvider({ ...base, requestPath: "/changed" });
  expect(store.getCandidateModel(one.id)?.codexGatewayReasoningEfforts).toBeUndefined();
  expect(() => store.saveCandidateModel({
    id: one.id, providerId, modelId: one.modelId, endpointId: "default", codexGatewayReasoningEfforts: ["guess" as never],
  })).toThrow("实际支持");
  expect(store.getCandidateModel(one.id)?.codexGatewayReasoningEfforts).toBeUndefined();
});
