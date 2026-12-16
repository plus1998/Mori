import { Database } from "bun:sqlite";
import { assertCandidateUnbound, mediaBindings } from "../src/main/candidate-bindings";
import { expect, test } from "bun:test";
import { transcribeAsr } from "../src/main/asr-client";
import { AsrSettingsStore, asrCandidateConfig, DEFAULT_ASR_PROFILE_ID } from "../src/main/asr-settings-store";
import { MediaCandidateCatalog, type ResolvedMediaCandidate } from "../src/main/media-candidates";
import { ProviderStore } from "../src/main/provider-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";

function setup(db: Database) {
  const providers = new ProviderStore(db as never, testProviderCodec);
  providers.initialize();
  const catalog = new MediaCandidateCatalog(providers, db as never);
  const store = new AsrSettingsStore(db as never, testProviderCodec, catalog);
  store.initialize();
  return { store, catalog, providers };
}

test("ASR catalog: only the current prompt and candidate join, rotate keys and block changed destinations", () => {
  const db = new Database(":memory:");
  try {
    const { store, providers, catalog } = setup(db);
    const provider = providers.saveProvider({
      name: "Speech",
      apiCompat: "openai_chat_completions",
      baseUrl: "https://example.test/bridge",
      apiKey: "speech-key-old",
      enabled: true,
      defaultModel: "same",
    });
    const chat = providers.saveCandidateModel({ providerId: provider.id, modelId: "same" });
    const candidate = providers.saveCandidateModel({
      providerId: provider.id,
      modelId: "same",
      endpointId: "protocol:openai_audio_transcriptions",
    });
    expect(catalog.list("asr").map((row) => row.candidateModelId)).toEqual([candidate.id]);
    expect(store.get().candidateModelId).toBeUndefined();
    const recording = store.save({ candidateModelId: candidate.id, systemPrompt: "meeting" });
    const second = store.saveProfile({
      name: "Home",
      candidateModelId: candidate.id,
      systemPrompt: "family",
    }, { fromSync: true });
    expect(second).toMatchObject({ disconnected: true, systemPrompt: "family" });
    expect(() => store.getClientConfig(second.id)).toThrow("音频未发送");
    expect(store.getClientConfig()?.systemPrompt).toBe("meeting");
    expect(store.getClientConfig()?.apiMode).toBe("audio_transcriptions");
    expect(() => store.save({ candidateModelId: chat.id, systemPrompt: "wrong" })).toThrow();
    expect(store.get().candidateModelId).toBe(candidate.id);
    expect(store.get().systemPrompt).toBe("meeting");
    expect(
      db.prepare("SELECT endpoint, model, encrypted_api_key FROM asr_profiles WHERE id = ?").get(second.id),
    ).toEqual({ endpoint: "", model: "", encrypted_api_key: "" });
    providers.saveProvider({ ...provider, apiKey: "speech-key-new" });
    expect(store.getClientConfig(recording.profileId, recording)?.apiKey).toBe("speech-key-new");
    expect(JSON.stringify([store.listProfiles(), store.get(), store.getStatus()])).not.toContain(
      "speech-key",
    );
    providers.saveProvider({ ...provider, baseUrl: "https://other.test", apiKey: "speech-key-new" });
    expect(() => store.getClientConfig(recording.profileId, recording)).toThrow("音频未发送");
    providers.saveProvider({ ...provider, enabled: false, apiKey: "speech-key-new" });
    expect(store.get().bindingState).toBe("unavailable");
    expect(store.getStatus().hasApiKey).toBe(false);
    expect(() => store.getClientConfig()).toThrow();
    expect(() => new AsrSettingsStore(db as never, testProviderCodec).getClientConfig()).toThrow();
  } finally {
    db.close();
  }
});

test("ASR upgrade: preserves active profile, device, encrypted rollback bytes and isolates a damaged key", () => {
  const db = new Database(":memory:");
  try {
    const legacy = new AsrSettingsStore(db as never, testProviderCodec);
    legacy.initialize();
    legacy.saveInputDevice({ inputDeviceId: "only-local" });
    const good = legacy.saveProfile({
      name: "Legacy",
      endpoint: "https://speech.test/custom/v3/audio/transcriptions",
      apiMode: "audio_transcriptions",
      model: "speech",
      systemPrompt: "team",
      apiKey: "private-speech-key",
    });
    legacy.activateProfile(good.id);
    db.prepare("UPDATE asr_profiles SET encrypted_api_key = 'damaged' WHERE id = ?").run(
      DEFAULT_ASR_PROFILE_ID,
    );
    const rollback = db
      .prepare("SELECT encrypted_api_key,endpoint FROM asr_profiles WHERE id=?")
      .get(good.id);
    db.exec("ALTER TABLE asr_profiles DROP COLUMN candidate_model_id");
    const { store, catalog } = setup(db);
    expect(store.get()).toMatchObject({
      profileId: good.id,
      systemPrompt: "team",
      bindingState: "ready",
      inputDeviceId: "only-local",
      endpoint: "https://speech.test/custom/v3",
      apiCompat: "openai_audio_transcriptions",
    });
    const candidate = store.get().candidateModelId;
    expect(candidate).toBeTruthy();
    expect(store.getClientConfig()?.apiKey).toBe("private-speech-key");
    expect(() => store.getClientConfig(DEFAULT_ASR_PROFILE_ID)).toThrow("音频未发送");
    const restarted = new AsrSettingsStore(db as never, testProviderCodec, catalog);
    restarted.initialize();
    expect(restarted.get().candidateModelId).toBe(candidate);
    expect(catalog.list("asr")).toHaveLength(1);
    expect(db.prepare("SELECT encrypted_api_key,endpoint FROM asr_profiles WHERE id=?").get(good.id)).toEqual(
      rollback,
    );
    const ledger = db.prepare("SELECT * FROM media_candidate_migrations ORDER BY profile_id").all();
    expect(ledger).toHaveLength(1);
    expect(ledger).toContainEqual(expect.objectContaining({ profile_id: good.id, status: "bound" }));
    expect(db.prepare("SELECT encrypted_api_key FROM asr_profiles WHERE id=?").get(DEFAULT_ASR_PROFILE_ID))
      .toEqual({ encrypted_api_key: "damaged" });
    expect(
      JSON.stringify([
        ledger,
        restarted.listProfiles(),
        db.prepare("SELECT api_key FROM provider_configs").all(),
      ]),
    ).not.toContain("private-speech-key");
  } finally {
    db.close();
  }
});

test("ASR sync: a remote reference waits for credentials; an older client cannot replace it with a URL", () => {
  const db = new Database(":memory:");
  try {
    const { store } = setup(db);
    store.saveInputDevice({ inputDeviceId: "local" });
    store.saveProfile(
      {
        id: DEFAULT_ASR_PROFILE_ID,
        name: "Synced",
        candidateModelId: "remote",
        systemPrompt: "remote prompt",
      },
      { fromSync: true },
    );
    expect(store.get()).toMatchObject({
      candidateModelId: "remote",
      bindingState: "unavailable",
      hasApiKey: false,
    });
    expect(() => store.getClientConfig()).toThrow();
    store.saveProfile(
      {
        id: DEFAULT_ASR_PROFILE_ID,
        name: "Synced",
        endpoint: "https://untrusted.test",
        model: "wrong",
        systemPrompt: "edited elsewhere",
      },
      { fromSync: true },
    );
    expect(store.get()).toMatchObject({ candidateModelId: "remote", endpoint: "", inputDeviceId: "local" });
    expect(() =>
      store.save({ endpoint: "https://untrusted.test", model: "wrong", systemPrompt: "" }),
    ).toThrow();
  } finally {
    db.close();
  }
});

function route(overrides: Partial<ResolvedMediaCandidate> = {}): ResolvedMediaCandidate {
  return {
    candidateModelId: "asr-1",
    providerId: "p",
    providerName: "Speech",
    endpointId: "custom",
    endpointName: "gateway",
    endpoint: "https://test.invalid/base",
    apiKey: "secret-test",
    modelId: "seed-asr-realtime-2.0",
    capabilities: ["asr"],
    apiCompat: "doubao_asr_idle",
    ...overrides,
  };
}

test("ASR explicit protocol overrides model naming; idle polling pins address, key and task identity", async () => {
  const config = asrCandidateConfig(route(), "Mori");
  const requests: { url: string; key: string | null; task: string | null }[] = [];
  const result = await transcribeAsr(
    config,
    { audioWavBase64: "AQID" },
    {
      pollIntervalMs: 0,
      fetch: (async (url, init) => {
        const headers = new Headers(init?.headers);
        expect(init?.redirect).toBe("error");
        requests.push({
          url: String(url),
          key: headers.get("X-Api-Key"),
          task: headers.get("X-Api-Request-Id"),
        });
        config.endpoint = "https://changed.invalid";
        config.apiKey = "different";
        return Response.json(requests.length === 1 ? {} : { result: { text: "ok" } }, {
          headers: { "x-api-status-code": requests.length === 2 ? "20000001" : "20000000" },
        });
      }) as typeof fetch,
    },
  );
  expect(result.text).toBe("ok");
  expect(requests.map((r) => r.url)).toEqual(
    ["submit", "query", "query"].map(
      (action) => "https://test.invalid/base/api/v3/auc/bigmodel/idle/" + action,
    ),
  );
  expect(
    requests.every((req) => req.key === "secret-test" && req.task && req.task === requests[0]?.task),
  ).toBe(true);
});

test("ASR blocks unsupported capabilities, invalid proxies and leaked upstream credentials", async () => {
  expect(() => asrCandidateConfig(route({ capabilities: ["tts"] }))).toThrow();
  expect(() => asrCandidateConfig(route({ apiCompat: "openai_audio_speech" }))).toThrow();
  expect(() => asrCandidateConfig(route({ endpoint: "https://user:key@example.test" }))).toThrow();
  let calls = 0;
  const options = {
    fetch: (async () => {
      calls++;
      return Response.json({ error: { message: "Bearer secret-test" } }, { status: 401 });
    }) as typeof fetch,
  };
  expect(() => asrCandidateConfig(route({ proxyUrl: "invalid-value" }))).toThrow("代理");
  const blocked = { ...asrCandidateConfig(route()), proxyUrl: "invalid-value" };
  await expect(transcribeAsr(blocked, { audioWavBase64: "AQID" }, options)).rejects.toThrow("代理");
  expect(calls).toBe(0);
  const config = asrCandidateConfig(route({ apiCompat: "openai_chat_audio" }));
  await expect(transcribeAsr(config, { audioWavBase64: "AQID" }, options)).rejects.toThrow(
    "Bearer [redacted]",
  );
});

test("ASR unknown legacy protocol remains repairable without guessing a transport", () => {
  const db = new Database(":memory:");
  try {
    db.exec(
      "CREATE TABLE asr_settings(key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    const legacy = JSON.stringify({
      apiMode: "other",
      apiKey: "opaque",
      model: "custom",
      systemPrompt: "keep me",
    });
    db.prepare("INSERT INTO asr_settings VALUES ('snapshot', ?, 'old')").run(legacy);
    const { store, catalog } = setup(db);
    expect(store.get()).toMatchObject({ bindingState: "pending", systemPrompt: "keep me", hasApiKey: false });
    expect(db.prepare("SELECT value_json FROM asr_settings").get()).toEqual({ value_json: legacy });
    expect(catalog.list("asr")).toEqual([]);
    expect(store.getClientConfig()).toBeUndefined();
  } finally {
    db.close();
  }
});

test("ASR interrupted final binding resumes its catalog entry after restart", () => {
  const db = new Database(":memory:");
  try {
    const legacy = new AsrSettingsStore(db as never, testProviderCodec);
    legacy.initialize();
    legacy.save({
      endpoint: "https://speech.test/compatible/v1",
      apiMode: "chat_completions",
      model: "speech",
      systemPrompt: "keep prompt",
      apiKey: "rollback-private-key",
    });
    db.exec(
      "CREATE TRIGGER stop_asr_binding BEFORE UPDATE OF candidate_model_id ON asr_profiles BEGIN SELECT RAISE(ABORT, 'simulated interruption'); END;",
    );
    const { store, catalog } = setup(db);
    expect(store.get().bindingState).toBe("pending");
    expect(() => store.getClientConfig()).toThrow("待迁移");
    expect(catalog.list("asr")).toHaveLength(1);
    const firstCandidate = catalog.list("asr")[0]?.candidateModelId;
    expect(db.prepare("SELECT status,candidate_id FROM media_candidate_migrations").get()).toEqual({
      status: "pending",
      candidate_id: firstCandidate,
    });
    db.exec("DROP TRIGGER stop_asr_binding");
    // This models abrupt exit immediately after the ledger was finalized.
    db.exec("UPDATE media_candidate_migrations SET status = 'bound'");
    const restarted = new AsrSettingsStore(db as never, testProviderCodec, catalog);
    restarted.initialize();
    expect(catalog.list("asr").map((row) => row.candidateModelId)).toEqual([firstCandidate]);
    expect(restarted.get()).toMatchObject({
      candidateModelId: firstCandidate,
      bindingState: "ready",
      systemPrompt: "keep prompt",
    });
    expect(restarted.getClientConfig()?.apiKey).toBe("rollback-private-key");
    expect(db.prepare("SELECT status FROM media_candidate_migrations").get()).toEqual({ status: "bound" });
  } finally {
    db.close();
  }
});

test("ASR can explicitly disconnect its only candidate without reviving the rollback credential", () => {
  const db = new Database(":memory:");
  try {
    const legacy = new AsrSettingsStore(db as never, testProviderCodec);
    legacy.initialize();
    legacy.save({
      endpoint: "https://speech.test/v1",
      apiMode: "audio_transcriptions",
      model: "speech",
      systemPrompt: "custom words",
      apiKey: "retained-encrypted",
    });
    const { store, catalog } = setup(db);
    expect(store.get().bindingState).toBe("ready");
    const { profileId, targetId, candidateModelId } = store.get();
    const oldRow = db
      .prepare("SELECT encrypted_api_key FROM asr_profiles WHERE id = ?")
      .get(DEFAULT_ASR_PROFILE_ID);
    const disconnected = store.saveProfile({
      id: DEFAULT_ASR_PROFILE_ID,
      name: "Default",
      systemPrompt: "custom words",
      disconnect: true,
    });
    expect(disconnected).toMatchObject({ disconnected: true, bindingState: "unbound", hasApiKey: false });
    expect(disconnected.candidateModelId).toBeUndefined();
    expect(store.getClientConfig()).toBeUndefined();
    expect(() =>
      store.getClientConfig(profileId, { candidateModelId: candidateModelId!, targetId: targetId! }),
    ).toThrow("音频未发送");
    expect(new AsrSettingsStore(db as never, testProviderCodec).getClientConfig()).toBeUndefined();
    store.saveProfile(
      {
        id: DEFAULT_ASR_PROFILE_ID,
        name: "Default",
        model: "older-model",
        endpoint: "https://stale.test",
        systemPrompt: "remote preference",
      },
      { fromSync: true },
    );
    store.clearProfileApiKey(DEFAULT_ASR_PROFILE_ID);
    store.initialize();
    expect(store.get().bindingState).toBe("unbound");
    expect(store.get().systemPrompt).toBe("remote preference");
    expect(
      db.prepare("SELECT encrypted_api_key FROM asr_profiles WHERE id = ?").get(DEFAULT_ASR_PROFILE_ID),
    ).toEqual(oldRow);
    expect(catalog.list("asr")).toHaveLength(1);
  } finally {
    db.close();
  }
});

test("ASR empty sync template preserves preferences and does not create a model", () => {
  const db = new Database(":memory:");
  try {
    const { store, catalog } = setup(db);
    const updated = store.saveProfile(
      {
        id: DEFAULT_ASR_PROFILE_ID,
        name: "Template",
        endpoint: "",
        model: "",
        systemPrompt: "new prompt",
      },
      { fromSync: true },
    );
    expect(updated).toMatchObject({ bindingState: "unbound", systemPrompt: "new prompt" });
    expect(store.getClientConfig()).toBeUndefined();
    expect(catalog.list("asr")).toHaveLength(0);
  } finally {
    db.close();
  }
});

test("ASR recording pins the proxy destination without pinning credentials", () => {
  const direct = asrCandidateConfig(route());
  const proxy = asrCandidateConfig(route({ proxyUrl: "https://first:key@proxy.test:8443" }));
  const rotated = asrCandidateConfig(
    route({ apiKey: "new", proxyUrl: "https://second:key2@proxy.test:8443" }),
  );
  const moved = asrCandidateConfig(route({ proxyUrl: "https://first:key@elsewhere.test:8443" }));
  expect(proxy.targetId).not.toBe(direct.targetId);
  expect(proxy.targetId).toBe(rotated.targetId);
  expect(proxy.targetId).not.toBe(moved.targetId);
});

test("ASR legacy cloud key waits for known metadata and joins it only in main", () => {
  const db = new Database(":memory:");
  try {
    const { store } = setup(db);
    expect(store.getLegacyProfileForSync(DEFAULT_ASR_PROFILE_ID)).toBeUndefined();
    const pending = store.saveProfile(
      {
        id: DEFAULT_ASR_PROFILE_ID,
        name: "Legacy remote",
        endpoint: "https://speech.test/custom",
        apiMode: "audio_transcriptions",
        model: "recorded",
        systemPrompt: "context",
      },
      { fromSync: true },
    );
    expect(pending).toMatchObject({ endpoint: "", model: "", hasApiKey: false, bindingState: "unbound" });
    const legacy = store.getLegacyProfileForSync(DEFAULT_ASR_PROFILE_ID)!;
    expect(legacy).toEqual({
      endpoint: "https://speech.test/custom",
      apiMode: "audio_transcriptions",
      model: "recorded",
    });
    store.saveProfile(
      {
        ...legacy,
        id: DEFAULT_ASR_PROFILE_ID,
        name: pending.name,
        systemPrompt: pending.systemPrompt,
        apiKey: "remote-protected-key",
      },
      { fromSync: true },
    );
    expect(store.get()).toMatchObject({ model: "recorded", bindingState: "ready" });
    expect(store.getLegacyProfileForSync(DEFAULT_ASR_PROFILE_ID)).toBeUndefined();
  } finally {
    db.close();
  }
});

test("ASR preserves an existing archived catalog model but only migrates and binds the current input", () => {
  const db = new Database(":memory:");
  try {
    const providers = new ProviderStore(db as never, testProviderCodec);
    providers.initialize();
    const provider = providers.saveProvider({
      name: "Existing speech provider",
      baseUrl: "https://speech.test/gateway",
      apiCompat: "openai_chat_completions",
      defaultModel: "",
      apiKey: "same-key-fixture",
      enabled: true,
      endpoints: [
        {
          id: "active-route",
          name: "Internal ASR",
          apiCompat: "openai_audio_transcriptions",
          requestPath: "/internal",
          version: "v1",
        },
        {
          id: "archived-route",
          name: "File ASR",
          apiCompat: "openai_audio_transcriptions",
          requestPath: "/file",
          version: "v1",
        },
      ],
    });
    const legacy = new AsrSettingsStore(db as never, testProviderCodec);
    legacy.initialize();
    const historical = legacy.saveProfile({
      name: "Previous profile",
      endpoint: "https://speech.test/gateway/file/v1",
      model: "same-model",
      systemPrompt: "old prompt",
      apiMode: "audio_transcriptions",
      apiKey: "same-key-fixture",
    });
    const active = legacy.saveProfile({
      name: "Current profile",
      endpoint: "https://speech.test/gateway/internal/v1",
      model: "same-model",
      systemPrompt: "current prompt",
      apiMode: "audio_transcriptions",
      apiKey: "same-key-fixture",
    });
    legacy.activateProfile(active.id);
    legacy.saveInputDevice({ inputDeviceId: "fixture-microphone" });

    const existingArchived = providers.saveCandidateModel({
      providerId: provider.id,
      endpointId: "archived-route",
      modelId: "same-model",
      capabilities: ["asr"],
    });
    db.prepare("UPDATE asr_profiles SET candidate_model_id = ? WHERE id = ?")
      .run(existingArchived.id, historical.id);
    const historicalSecret = db.prepare("SELECT encrypted_api_key FROM asr_profiles WHERE id = ?").get(historical.id);
    const catalog = new MediaCandidateCatalog(providers, db as never);
    const store = new AsrSettingsStore(db as never, testProviderCodec, catalog);
    store.initialize();
    store.initialize();
    expect(providers.listProviders().map((row) => row.id)).toEqual([provider.id]);
    const options = catalog.list("asr");
    expect(options.map((row) => [row.endpointId, row.endpoint]).sort()).toEqual([
      ["active-route", "https://speech.test/gateway/internal/v1"],
      ["archived-route", "https://speech.test/gateway/file/v1"],
    ]);
    const currentId = options.find((row) => row.endpointId === "active-route")!.candidateModelId;
    const oldId = options.find((row) => row.endpointId === "archived-route")!.candidateModelId;
    expect(store.get()).toMatchObject({
      profileId: active.id,
      candidateModelId: currentId,
      systemPrompt: "current prompt",
      inputDeviceId: "fixture-microphone",
    });
    expect(store.listProfiles().profiles.find((row) => row.id === historical.id)).toMatchObject({
      disconnected: true,
      systemPrompt: "old prompt",
    });
    expect(JSON.stringify(options)).not.toContain("same-key-fixture");
    expect(() => assertCandidateUnbound(mediaBindings(db as never, currentId))).toThrow("仍在使用");
    expect(mediaBindings(db as never, oldId)).toEqual([]);
    providers.deleteCandidateModel(oldId);
    expect(store.listProfiles().profiles.find((row) => row.id === historical.id)).toMatchObject({
      disconnected: true,
      systemPrompt: "old prompt",
      bindingState: "unbound",
    });
    expect(() => store.getClientConfig(historical.id)).toThrow("音频未发送");
    expect(store.getLegacyProfileForSync(historical.id)).toBeUndefined();
    expect(db.prepare("SELECT encrypted_api_key FROM asr_profiles WHERE id = ?").get(historical.id))
      .toEqual(historicalSecret);
    expect(store.getClientConfig()?.endpoint).toBe("https://speech.test/gateway/internal/v1");
    store.save({ disconnect: true, systemPrompt: "current prompt" });
    expect(mediaBindings(db as never, currentId)).toEqual([]);
    expect(store.getClientConfig()).toBeUndefined();
  } finally {
    db.close();
  }
});

test("ASR does not merge same-origin legacy models across different credentials or ambiguous providers", () => {
  const db = new Database(":memory:");
  try {
    const providers = new ProviderStore(db as never, testProviderCodec);
    providers.initialize();
    for (const id of ["a", "b"]) {
      providers.saveProvider({
        id,
        name: id,
        baseUrl: "https://speech.test/gateway/v1",
        apiCompat: "openai_audio_transcriptions",
        defaultModel: "",
        apiKey: "shared-key-fixture",
        enabled: true,
      });
    }
    const legacy = new AsrSettingsStore(db as never, testProviderCodec);
    legacy.initialize();
    legacy.save({
      endpoint: "https://speech.test/gateway/v1",
      model: "ambiguous",
      apiMode: "audio_transcriptions",
      systemPrompt: "leave untouched",
      apiKey: "shared-key-fixture",
    });
    const isolated = legacy.saveProfile({
      name: "Separate authority",
      endpoint: "https://speech.test/gateway/v1",
      model: "new-model",
      apiMode: "audio_transcriptions",
      systemPrompt: "leave untouched",
      apiKey: "different-key-fixture",
    });
    const catalog = new MediaCandidateCatalog(providers, db as never);
    const store = new AsrSettingsStore(db as never, testProviderCodec, catalog);
    store.initialize();

    const current = store.get();
    expect(current.bindingState).toBe("pending");
    expect(current.candidateModelId).toBeUndefined();
    expect(() => store.getClientConfig()).toThrow("待迁移");
    expect(providers.listCandidateModels("a")).toEqual([]);
    expect(providers.listCandidateModels("b")).toEqual([]);
    expect(catalog.list("asr")).toEqual([]);
    expect(store.listProfiles().profiles.find((row) => row.id === isolated.id))
      .toMatchObject({ disconnected: true, systemPrompt: "leave untouched" });
    expect(() => store.getClientConfig(isolated.id)).toThrow("音频未发送");
  } finally {
    db.close();
  }
});

test("a recording pinned to the previous profile cannot use either transport after the current selection changes", () => {
  const db = new Database(":memory:");
  try {
    const { store, providers } = setup(db);
    const provider = providers.saveProvider({
      name: "Speech fixture",
      baseUrl: "https://speech.invalid/v1",
      apiCompat: "openai_audio_transcriptions",
      defaultModel: "",
      apiKey: "local-only-fixture",
      enabled: true,
    });
    const first = providers.saveCandidateModel({ providerId: provider.id, modelId: "first", capabilities: ["asr"] });
    const second = providers.saveCandidateModel({ providerId: provider.id, modelId: "second", capabilities: ["asr"] });
    store.save({ candidateModelId: first.id, systemPrompt: "one" });
    const recorded = store.get();
    const incomingId = "00000000-0000-4000-8000-000000000301";
    store.saveProfile(
      { id: incomingId, name: "Current after sync", candidateModelId: second.id, systemPrompt: "two" },
      { fromSync: true, activeSelection: true },
    );
    expect(store.getClientConfig()?.model).toBe("first");
    store.activateProfile(incomingId);
    expect(() => store.getClientConfig(recorded.profileId, recorded)).toThrow("音频未发送");
    expect(store.getClientConfig()).toMatchObject({ model: "second" });
    expect(mediaBindings(db as never, first.id)).toEqual([]);
    const stale = store.saveProfile(
      { id: recorded.profileId!, name: "Older device", candidateModelId: first.id, systemPrompt: "one" },
      { fromSync: true },
    );
    expect(stale).toMatchObject({ disconnected: true, hasApiKey: false });
    store.initialize();
    store.activateProfile(recorded.profileId!);
    expect(store.getClientConfig()).toBeUndefined();
    expect(providers.getCandidateModel(first.id)).toBeDefined();
    expect(providers.getCandidateModel(second.id)).toBeDefined();
  } finally {
    db.close();
  }
});
