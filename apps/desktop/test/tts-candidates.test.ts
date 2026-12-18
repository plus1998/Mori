import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mediaBindings, reconcilePreparedMigrations } from "../src/main/candidate-bindings";
import { MediaCandidateCatalog, type ResolvedMediaCandidate } from "../src/main/media-candidates";
import { ProviderStore } from "../src/main/provider-store";
import { ttsCandidateConfig } from "../src/main/tts-candidates";
import { synthesizeSpeech, testTtsCandidate } from "../src/main/tts-client";
import { TtsMcpGateway } from "../src/main/tts-mcp-gateway";
import { TtsReadAloudService } from "../src/main/tts-read-aloud";
import { DEFAULT_TTS_PROFILE_ID, TtsStore } from "../src/main/tts-store";
import { DOUBAO_TTS_3_MODEL, DOUBAO_TTS_3_VOICES, defaultReadAloudVoice, defaultTtsModel } from "../src/shared/tts";
import { createTestProviderSecretCodec } from "./helpers/provider-secret-codec";
import { getProviderPresetById, findPresetEndpointVariant } from "../src/renderer/provider-presets";

const cleanups: (() => void | Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function fixture() {
  const db = new DatabaseSync(":memory:");
  cleanups.push(() => db.close());
  const codec = createTestProviderSecretCodec();
  const providers = new ProviderStore(db, codec);
  providers.initialize();
  const catalog = new MediaCandidateCatalog(providers, db);
  const store = new TtsStore(db, codec, catalog);
  return { db, codec, providers, catalog, store };
}

test("Google Gemini shares credentials across chat and native speech endpoints", () => {
  const { providers, catalog } = fixture();
  const preset = getProviderPresetById("gemini")!;
  const speech = findPresetEndpointVariant(preset, "gemini_interactions")!;
  expect(speech.version).toBe("v1beta");
  for (const primary of [preset, speech]) {
    const provider = providers.saveProvider({
      name: preset.name, baseUrl: preset.baseUrl, enabled: true, apiKey: "test-key",
      requestPath: primary.requestPath, version: primary.version ?? preset.version,
      apiCompat: primary.apiCompat, defaultModel: primary === preset ? preset.defaultModel : "",
    });
    const reader = providers.saveCandidateModel({
      providerId: provider.id, modelId: defaultTtsModel("gemini"),
      endpointId: primary === preset ? "protocol:gemini_interactions" : "default",
    });
    expect(ttsCandidateConfig(catalog.resolve(reader.id, "tts"))).toMatchObject({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "test-key",
    });
    const chat = providers.saveCandidateModel({
      providerId: provider.id, modelId: preset.defaultModel,
      endpointId: primary === preset ? "default" : "protocol:openai_chat_completions",
    });
    expect(chat).toMatchObject({ requestPath: "/v1beta", version: "openai" });
  }
});

function candidate(
  endpoint: string,
  overrides: Partial<ResolvedMediaCandidate> = {},
): ResolvedMediaCandidate {
  return {
    candidateModelId: "speech",
    providerId: "provider",
    providerName: "Speech",
    modelId: "same-model",
    endpoint,
    endpointId: "endpoint",
    endpointName: "Speech",
    apiCompat: "openai_audio_speech",
    capabilities: ["tts"],
    apiKey: "test-key-do-not-copy",
    ...overrides,
  };
}

function mockEndpoint(handler: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler });
  cleanups.push(() => server.stop(true));
  return server.url.origin;
}

const speech = { text: "你好。", voice: "alloy", style: "自然" };
const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0]);
const audioResponse = () => new Response(mp3, { headers: { "Content-Type": "audio/mpeg" } });

test("new installs remain unbound; same-name candidates use separate protocols and local preferences", () => {
  const { db, providers, catalog, store } = fixture();
  const provider = providers.saveProvider({
    name: "Mixed",
    baseUrl: "https://mixed.test/custom",
    enabled: true,
    apiKey: "private-new",
    defaultModel: "chat",
    apiCompat: "openai_chat_completions",
  });
  const add = (endpointId: string) =>
    providers.saveCandidateModel({
      providerId: provider.id,
      modelId: "same-model",
      endpointId,
    });
  const generate = add("protocol:openai_audio_speech");
  const reader = add("protocol:gemini_interactions");
  const chat = add("default");
  store.initialize();
  expect(
    catalog
      .list("tts")
      .map((item) => item.candidateModelId)
      .sort(),
  ).toEqual([generate.id, reader.id].sort());
  expect(store.getSettings().enabled).toBe(false);
  expect(store.getReadAloudSettings().candidateModelId).toBe("");
  expect(() => store.setEnabled(true)).toThrow();
  expect(() => store.saveProfile({ name: "chat", candidateModelId: chat.id })).toThrow();
  expect(() =>
    store.saveProfile({ name: "untrusted", candidateModelId: generate.id, apiKey: "do-not-save" }),
  ).toThrow();
  const active = store.saveProfile({
    id: DEFAULT_TTS_PROFILE_ID,
    name: "Generation",
    candidateModelId: generate.id,
  });
  expect(() => store.getReadAloudConfig()).toThrow();
  store.setEnabled(true);
  store.saveReadAloudSettings({
    profileId: "",
    candidateModelId: reader.id,
    voice: "Kore",
    style: "清楚",
  });
  expect(store.getReadAloudSettings().profiles).toEqual([]);
  expect(store.getReadAloudConfig()).toMatchObject({
    voice: "Kore",
    style: "清楚",
    config: {
      candidateModelId: reader.id,
      apiCompat: "gemini_interactions",
      baseUrl: "https://mixed.test/custom/v1beta",
    },
  });
  expect(store.getActiveClientConfig()).toMatchObject({
    candidateModelId: generate.id,
    apiCompat: "openai_audio_speech",
    baseUrl: "https://mixed.test/custom/v1",
  });
  expect(() => store.saveProfile({ name: "Unused", candidateModelId: generate.id })).toThrow("当前选用");
  store.setEnabled(false);
  store.initialize();
  expect(store.getReadAloudConfig().config.candidateModelId).toBe(reader.id);
  expect(store.getReadAloudSettings().profileId).toBe("");
  expect(store.getActiveClientConfig().candidateModelId).toBe(generate.id);
  expect(() =>
    store.saveReadAloudSettings({
      profileId: active.id,
      candidateModelId: reader.id,
      voice: "Puck",
      style: "x",
    }),
  ).toThrow();
  expect(
    db
      .prepare(
        "SELECT count(*) AS total FROM tts_profiles WHERE encrypted_api_key <> '' OR baseUrl <> '' OR model <> ''",
      )
      .get()?.total,
  ).toBe(0);
  expect(JSON.stringify([store.getSettings(), store.getReadAloudSettings()])).not.toContain("private-new");
});

test("legacy profiles migrate locally once with their own credentials, enabled state and reader selection", () => {
  const { codec, db, catalog, store, providers } = fixture();
  const legacy = new TtsStore(db, codec);
  legacy.initialize();
  const first = legacy.getSettings().profiles[0]!;
  legacy.saveProfile({ ...first, apiKey: "first-key", baseUrl: "https://old.test/voice/custom" });
  const second = legacy.saveProfile({
    name: "Reader",
    provider: first.provider,
    model: first.model,
    baseUrl: "https://old.test/voice/custom",
    apiKey: "second-key",
  });
  legacy.setEnabled(true);
  legacy.saveReadAloudSettings({ profileId: second.id, voice: "Puck", style: "轻松" });
  const encrypted = db.prepare("SELECT id, encrypted_api_key FROM tts_profiles ORDER BY id").all();
  store.initialize();
  expect(store.getSettings()).toMatchObject({ enabled: true, activeProfileId: first.id });
  const ids = store.getSettings().profiles.map((item) => item.candidateModelId);
  expect(store.getSettings().profiles.find(({ id }) => id === first.id)?.candidateModelId).toBeTruthy();
  expect(store.getSettings().profiles.find(({ id }) => id === second.id)?.candidateModelId).toBeUndefined();
  expect(store.getReadAloudConfig()).toMatchObject({
    voice: "Puck",
    style: "轻松",
    config: { apiKey: "second-key", profileId: second.id, baseUrl: "https://old.test/voice/custom" },
  });
  expect(store.getActiveClientConfig().apiKey).toBe("first-key");
  // Recovery must also recognize the live reader when the old synthesis row has already been archived.
  db.prepare("UPDATE media_candidate_migrations SET status = 'prepared' WHERE feature = 'tts' AND profile_id = ?")
    .run(second.id);
  reconcilePreparedMigrations(db);
  expect(db.prepare("SELECT status FROM media_candidate_migrations WHERE feature = 'tts' AND profile_id = ?")
    .get(second.id)).toMatchObject({ status: "bound" });
  expect(providers.listProviders().every((item) => item.id.startsWith("local-tts-"))).toBe(true);
  expect(store.listProfileSecrets()).toEqual([]);
  expect(db.prepare("SELECT id, encrypted_api_key FROM tts_profiles ORDER BY id").all()).toEqual(encrypted);
  expect(db.prepare("SELECT count(*) AS n FROM provider_configs WHERE api_key <> ''").get()?.n).toBe(0);
  expect(
    db.prepare("SELECT count(*) AS n FROM media_candidate_migrations WHERE status='bound'").get()?.n,
  ).toBe(2);
  expect(
    JSON.stringify([
      providers.listProviders(),
      catalog.list("tts"),
      store.getSettings(),
      store.getReadAloudSettings(),
      db.prepare("SELECT * FROM media_candidate_migrations").all(),
    ]),
  ).not.toContain("second-key");
  store.initialize();
  expect(store.getSettings().profiles.map((item) => item.candidateModelId)).toEqual(ids);
  expect(catalog.list("tts")).toHaveLength(2);
  const active = store.getActiveClientConfig();
  const provider = providers.getProvider(active.providerId!)!;
  providers.saveProvider({ ...provider, apiKey: "rotated-key" });
  expect(store.getActiveClientConfig().apiKey).toBe("rotated-key");
  expect(store.getReadAloudConfig().config.apiKey).toBe("second-key");
  providers.saveProvider({ ...provider, enabled: false });
  expect(store.isGenerationAvailable()).toBe(false);
  expect(store.getSettings().enabled).toBe(true);
  expect(() => store.getActiveClientConfig()).toThrow();
  expect(() => new TtsStore(db, codec).getActiveClientConfig()).toThrow();
  providers.saveProvider({ ...provider, enabled: true });
  expect(store.getActiveClientConfig().apiKey).toBe("rotated-key");
});

test("a corrupt key or interrupted reader update remains pending and never falls back to legacy credentials", () => {
  const { codec, db, store, catalog } = fixture();
  const legacy = new TtsStore(db, codec);
  legacy.initialize();
  const profile = legacy.getSettings().profiles[0]!;
  legacy.saveProfile({ ...profile, apiKey: "old-key" });
  legacy.setEnabled(true);
  const encrypted = db.prepare("SELECT encrypted_api_key FROM tts_profiles").get()?.encrypted_api_key;
  const locked = new TtsStore(
    db,
    {
      ...codec,
      decrypt() {
        throw new Error("private diagnostic");
      },
    },
    catalog,
  );
  locked.initialize();
  expect(locked.getSettings().profiles[0]).toMatchObject({ migrationPending: true, hasApiKey: false });
  expect(JSON.stringify(locked.getSettings())).not.toContain("private diagnostic");
  expect(catalog.list("tts")).toEqual([]);
  expect(() => locked.getActiveClientConfig()).toThrow();
  db.exec(
    "CREATE TRIGGER block_reader BEFORE UPDATE OF candidate_model_id ON tts_read_aloud_settings BEGIN SELECT RAISE(ABORT, 'blocked'); END",
  );
  store.initialize();
  expect(db.prepare("SELECT status FROM media_candidate_migrations").get()?.status).toBe("pending");
  expect(db.prepare("SELECT candidate_model_id FROM tts_profiles").get()?.candidate_model_id).toBeNull();
  expect(db.prepare("SELECT encrypted_api_key FROM tts_profiles").get()?.encrypted_api_key).toBe(encrypted);
  expect(() => store.getReadAloudConfig()).toThrow();
  expect(() => store.getActiveClientConfig()).toThrow();
  db.exec("DROP TRIGGER block_reader");
  store.initialize();
  expect(catalog.list("tts")).toHaveLength(1);
  expect(store.getReadAloudConfig().config.apiKey).toBe("old-key");
  expect(store.getActiveClientConfig().apiKey).toBe("old-key");
  expect(db.prepare("SELECT status FROM media_candidate_migrations").get()?.status).toBe("bound");
});

test("reader segments refresh credentials but cannot cross to a new target or reuse incompatible voices", async () => {
  const { db, codec, catalog } = fixture();
  let current = candidate("https://first.test", { apiCompat: "doubao_tts_v3", modelId: "alias" });
  const store = new TtsStore(db, codec, {
    ...catalog,
    resolve: () => current,
    migrate: () => {
      throw new Error("unexpected migration");
    },
    markBound() {},
    markPending() {},
  });
  store.initialize();
  const settings = {
    profileId: "",
    candidateModelId: current.candidateModelId,
    voice: DOUBAO_TTS_3_VOICES[0].value,
    style: "清晰",
  };
  expect(() => store.saveReadAloudSettings({ ...settings, voice: "zh_female_vv_uranus_bigtts" })).toThrow();
  expect(() => store.saveReadAloudSettings({ ...settings, style: " " })).toThrow();
  store.saveReadAloudSettings(settings);
  const requests: string[] = [];
  const reader = new TtsReadAloudService(store, async ({ config }) => {
    requests.push(config.apiKey);
    return { bytes: mp3, mimeType: "audio/mpeg" };
  });
  cleanups.push(() => reader.close());
  const requestId = crypto.randomUUID();
  const result = reader.start({
    requestId,
    threadId: "thread",
    entryId: "entry",
    sourceText: "读。".repeat(800),
  });
  expect(result.segmentCount).toBeGreaterThan(2);
  await reader.segment({ requestId, index: 0 });
  reader.read({ requestId, index: 0, offset: 0, length: 100 });
  current = { ...current, apiKey: "key-rotated" };
  await reader.segment({ requestId, index: 1 });
  current = { ...current, endpoint: "https://different.test" };
  await expect(reader.segment({ requestId, index: 2 })).rejects.toThrow();
  expect(requests).toEqual(["test-key-do-not-copy", "key-rotated"]);
  expect(store.getReadAloudSettings().requiresConfirmation).toBe(true);
  expect(reader.status().available).toBe(false);
  store.saveReadAloudSettings(settings);
  expect(reader.status().available).toBe(true);
  current = { ...current, apiCompat: "doubao_tts_sse" };
  expect(reader.status().available).toBe(false);
  expect(() => store.saveReadAloudSettings(settings)).toThrow();
  current = { ...current, apiCompat: "openai_images", capabilities: ["image_generation"] };
  expect(() => store.getReadAloudConfig()).toThrow();
});

test("billable probes are explicit, use protocol-selected voices and validate real audio, not a model list", async () => {
  const seen: string[] = [];
  const endpoint = mockEndpoint(async (request) => {
    const path = new URL(request.url).pathname;
    const body = await request.json();
    seen.push(path);
    if (path === "/custom/audio/speech") {
      expect(request.headers.get("authorization")).toBe("Bearer test-key-do-not-copy");
      expect(body).toMatchObject({ input: "你好。", voice: "alloy", response_format: "mp3" });
      return audioResponse();
    }
    if (path === "/custom/interactions") {
      expect(request.headers.get("x-goog-api-key")).toBe("test-key-do-not-copy");
      expect(body.generation_config.speech_config[0].voice).toBe("Kore");
      // A model listing or JSON success without an audio block cannot pass as a TTS probe.
      return Response.json({ models: ["wrong-success"] });
    }
    expect(request.headers.get("x-api-key")).toBe("test-key-do-not-copy");
    if (path === "/custom/api/v3/tts/unidirectional/sse") {
      expect(request.headers.get("x-api-resource-id")).toBe(DOUBAO_TTS_3_MODEL);
      expect(body.req_params.speaker).toBe("zh_female_vv_uranus_bigtts");
      return new Response(
        'data: {"code":0,"data":"' + mp3.toString("base64") + '"}\n\ndata: {"code":20000000}\n\n',
      );
    }
    expect(body.model_id).toBe("alias");
    expect(request.headers.has("x-api-resource-id")).toBe(false);
    return new Response(
      JSON.stringify({ event: "audio", audio: mp3.toString("base64") }) +
        "\n" +
        JSON.stringify({ event: "final", is_final: true, reason: "TTS_STREAM_FINAL_REASON_CLOSED" }),
    );
  });
  const route = candidate(endpoint + "/custom/");
  const signal = new AbortController().signal;
  expect(seen).toHaveLength(0);
  await testTtsCandidate(route, signal);
  await expect(
    testTtsCandidate({ ...route, apiCompat: "gemini_interactions" }, signal),
  ).rejects.toMatchObject({ code: "invalid_response" });
  // Explicit endpoint wins over the name, in both directions.
  await testTtsCandidate({ ...route, apiCompat: "doubao_tts_sse", modelId: DOUBAO_TTS_3_MODEL }, signal);
  await testTtsCandidate({ ...route, apiCompat: "doubao_tts_v3", modelId: "alias" }, signal);
  expect(defaultReadAloudVoice("doubao", "alias", "doubao_tts_v3")).toBe(DOUBAO_TTS_3_VOICES[0].value);
  expect(seen).toEqual([
    "/custom/audio/speech",
    "/custom/interactions",
    "/custom/api/v3/tts/unidirectional/sse",
    "/custom/api/v3/text-to-speech/" + DOUBAO_TTS_3_VOICES[0].value + "/streaming",
  ]);
  await expect(testTtsCandidate(route, AbortSignal.abort())).rejects.toMatchObject({ code: "cancelled" });
  await expect(
    testTtsCandidate({ ...route, apiCompat: "openai_audio_transcriptions" }, signal),
  ).rejects.toThrow();
  expect(seen).toHaveLength(4);
});

test("a redirect, invalid proxy or rejected key cannot leak credentials or fall back to a direct request", async () => {
  let thirdParty = 0;
  const thirdPartyUrl = mockEndpoint(() => {
    thirdParty++;
    return audioResponse();
  });
  let hits = 0;
  const original = mockEndpoint((request) => {
    hits++;
    if (new URL(request.url).pathname.startsWith("/denied")) {
      return Response.json(
        { error: { message: "rejected: test-key-do-not-copy" } },
        { status: 401, headers: { "x-request-id": "id-test-key-do-not-copy" } },
      );
    }
    return new Response(null, { status: 307, headers: { location: thirdPartyUrl + "/sink" } });
  });
  const run = (route: ResolvedMediaCandidate) =>
    synthesizeSpeech({ config: ttsCandidateConfig(route), toolInput: speech });
  await expect(run(candidate(original))).rejects.toThrow();
  expect(thirdParty).toBe(0);
  const denied = await run(candidate(original + "/denied")).catch((error: Error) => error);
  expect(denied).toMatchObject({
    code: "auth_failed",
    message: "rejected: [redacted]",
    requestId: "id-[redacted]",
  });
  await expect(run(candidate(original, { proxyUrl: "not-a-proxy-URL" }))).rejects.toMatchObject({
    code: "network_error",
  });
  expect(hits).toBe(2);
  expect(thirdParty).toBe(0);
});

test("tool form and MCP generation use the catalog, guard stale form targets, and preserve historical artifacts", async () => {
  const { providers, store } = fixture();
  const calls: string[] = [];
  const endpoint = mockEndpoint(async (request) => {
    calls.push(String(request.headers.get("Authorization")));
    expect(new URL(request.url).pathname).toBe("/path/v1/audio/speech");
    return audioResponse();
  });
  const provider = providers.saveProvider({
    name: "Mixed",
    baseUrl: endpoint + "/path/v1",
    enabled: true,
    apiKey: "test-key-a",
    defaultModel: "chat",
    apiCompat: "openai_chat_completions",
  });
  const model = providers.saveCandidateModel({
    providerId: provider.id,
    modelId: "speech-alias",
    endpointId: "protocol:openai_audio_speech",
  });
  store.initialize();
  const profile = store.saveProfile({
    id: DEFAULT_TTS_PROFILE_ID,
    name: "Voice",
    candidateModelId: model.id,
  });
  store.setEnabled(true);
  const root = await mkdtemp(join(tmpdir(), "mori-p4-speech-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const context = { threadId: "t", workspacePath: root, generationRoot: root };
  const gateway = new TtsMcpGateway({
    store,
    resolveWorkspacePath: () => root,
    resolveGenerationRoot: () => root,
    onArtifactChanged: () => {},
  });
  cleanups.push(() => gateway.close());
  const options = { profileId: profile.id, profileUpdatedAt: profile.updatedAt };
  expect(calls).toHaveLength(0);
  const generated = await gateway.generate(context, speech, options);
  expect(generated.artifact).toMatchObject({
    status: "completed",
    model: "speech-alias",
    profileName: "Voice",
  });
  providers.saveProvider({ ...provider, apiKey: "test-key-b" });
  const injection = await gateway.resolveInjection({ threadId: "t", sessionEnabled: true });
  expect(injection.enabled).toBe(true);
  const result = await fetch(String(injection.sdkEntry?.url).replace(/\/mcp$/, "/v1/tools/call"), {
    method: "POST",
    headers: {
      ...(injection.sdkEntry?.headers as Record<string, string>),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "create_speech", arguments: speech }),
  });
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ result: { structuredContent: { status: "completed" } } });
  expect(calls).toEqual(["Bearer test-key-a", "Bearer test-key-b"]);
  providers.saveProvider({ ...provider, baseUrl: endpoint + "/elsewhere" });
  await expect(gateway.generate(context, speech, options)).rejects.toThrow("刷新");
  providers.saveProvider({ ...provider, enabled: false });
  expect(await gateway.resolveGlobalCodexServer()).toBeUndefined();
  await expect(gateway.generate(context, speech)).rejects.toThrow();
  expect(calls).toHaveLength(2);
  expect(store.getArtifact(generated.artifact.id)).toEqual(generated.artifact);
  expect(JSON.stringify(store.listArtifacts("t"))).not.toContain("test-key");
});

test("temporary disable keeps references; explicit unlink blocks future segments and legacy re-import", async () => {
  const { mediaBindings } = await import("../src/main/candidate-bindings");
  const { db, codec, catalog, store } = fixture();
  const legacy = new TtsStore(db, codec);
  legacy.initialize();
  const initial = legacy.getSettings().profiles[0]!;
  legacy.saveProfile({ ...initial, apiKey: "local-legacy" });
  legacy.setEnabled(true);
  store.initialize();
  const { candidateModelId } = store.getActiveClientConfig();
  if (!candidateModelId) throw new Error("missing binding");
  const unlink = { id: initial.id, name: initial.name, candidateModelId, disconnect: true };
  expect(() => store.saveProfile(unlink)).toThrow("关闭");
  store.setEnabled(false);
  expect(mediaBindings(db, candidateModelId)).toHaveLength(2);
  store.saveProfile(unlink);
  expect(mediaBindings(db, candidateModelId)).toEqual(["在线朗读"]);
  const pinned = store.getReadAloudConfig();
  const reader = store.getReadAloudSettings();
  expect(() =>
    store.saveReadAloudSettings({ ...reader, candidateModelId: "stale", disconnect: true }),
  ).toThrow();
  store.saveReadAloudSettings({ ...reader, disconnect: true });
  expect(mediaBindings(db, candidateModelId)).toEqual([]);
  expect(() => store.refreshReadAloudRoute(pinned.config)).toThrow();
  store.initialize();
  expect(store.getReadAloudSettings()).toMatchObject({
    candidateModelId: "",
    voice: reader.voice,
    style: reader.style,
  });
  expect(store.getSettings().profiles[0]).toMatchObject({ migrationPending: false, hasApiKey: false });
  expect(() => store.getActiveClientConfig()).toThrow();
  expect(() => store.getReadAloudConfig()).toThrow();
  expect(() => new TtsStore(db, codec).getActiveClientConfig()).toThrow();
  expect(catalog.list("tts")).toHaveLength(1);
});

test("the desktop probe entry point requires opt-in and the normal client distinguishes timeout from cancellation", async () => {
  const { testSavedCandidateConnection } = await import("../src/main/candidate-connection-test");
  const { providers, catalog, store } = fixture();
  let hits = 0;
  const baseUrl = mockEndpoint(async (request) => {
    hits++;
    expect(new URL(request.url).pathname).toBe("/v1/audio/speech");
    expect((await request.json()).input).toBe("你好。");
    return audioResponse();
  });
  const provider = providers.saveProvider({
    name: "Audio",
    baseUrl,
    enabled: true,
    apiKey: "fake-key",
    defaultModel: "",
    apiCompat: "openai_audio_speech",
  });
  const saved = providers.saveCandidateModel({
    providerId: provider.id,
    modelId: "tts",
    endpointId: "default",
  });
  store.initialize();
  expect((await testSavedCandidateConnection(providers, catalog, saved.id)).ok).toBe(false);
  expect(hits).toBe(0);
  const success = await testSavedCandidateConnection(providers, catalog, saved.id, {
    confirmedBillable: true,
  });
  expect(success.ok).toBe(true);
  expect(hits).toBe(1);
  const timeout = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
  await expect(testTtsCandidate(catalog.resolve(saved.id, "tts"), timeout)).rejects.toMatchObject({
    code: "timeout",
  });
  expect(hits).toBe(1);
  expect(store.getSettings().enabled).toBe(false);
  expect(store.getReadAloudSettings().candidateModelId).toBe("");
});

test("manual repair keeps generation and reading independent and never writes the recovered key to a TTS row", () => {
  const { db, codec, catalog, providers, store } = fixture();
  const legacy = new TtsStore(db, codec);
  legacy.initialize();
  const bad = legacy.getSettings().profiles[0]!;
  db.prepare("UPDATE tts_profiles SET encrypted_api_key = ? WHERE id = ?").run("unreadable", bad.id);
  store.initialize();
  expect(store.getSettings().profiles[0]?.migrationPending).toBe(true);
  const provider = providers.saveProvider({
    name: "Repaired",
    baseUrl: "https://local.test",
    enabled: true,
    apiKey: "replacement-key",
    apiCompat: "gemini_interactions",
    defaultModel: "",
  });
  const fresh = providers.saveCandidateModel({
    providerId: provider.id,
    modelId: "speech",
    endpointId: "default",
  });
  store.saveProfile({ id: bad.id, name: bad.name, candidateModelId: fresh.id });
  expect(db.prepare("SELECT status FROM media_candidate_migrations").get()?.status).toBe("bound");
  expect(db.prepare("SELECT encrypted_api_key FROM tts_profiles").get()?.encrypted_api_key).toBe(
    "unreadable",
  );
  expect(store.getActiveClientConfig().apiKey).toBe("replacement-key");
  expect(() => store.getReadAloudConfig()).toThrow();
  store.initialize();
  expect(store.getSettings().profiles[0]?.candidateModelId).toBe(fresh.id);
  expect(catalog.list("tts")).toHaveLength(1);
});

test("archiving synthesis leaves only the current generator and independent live reader", () => {
  const { db, providers, store, codec } = fixture();
  const legacy = new TtsStore(db, codec);
  legacy.initialize();
  const previous = legacy.saveProfile({
    name: "Old speech preset",
    provider: "openai_compatible",
    model: "old-voice",
    baseUrl: "https://speech.invalid/v1",
    apiKey: "retained-legacy-key",
  });
  const secret = db.prepare("SELECT encrypted_api_key FROM tts_profiles WHERE id = ?").get(previous.id);
  const provider = providers.saveProvider({
    name: "Mock speech",
    baseUrl: "https://speech.invalid/v1",
    apiCompat: "openai_audio_speech",
    apiKey: "test-key",
    enabled: true,
    defaultModel: "",
  });
  const previousModel = providers.saveCandidateModel({ providerId: provider.id, modelId: "old-voice" });
  const currentModel = providers.saveCandidateModel({ providerId: provider.id, modelId: "live-voice" });
  // Simulate a version that remembered candidate links on archived presets.
  db.prepare("UPDATE tts_profiles SET candidate_model_id = ? WHERE id = ?").run(previousModel.id, previous.id);
  store.initialize();
  expect(store.getSettings().profiles.find(({ id }) => id === previous.id)?.candidateModelId).toBeUndefined();
  expect(mediaBindings(db, previousModel.id)).toEqual([]);
  expect(() => store.activateProfile(previous.id)).toThrow();
  expect(() => store.saveProfile({ id: previous.id, name: previous.name, candidateModelId: previousModel.id })).toThrow("当前选用");

  store.saveProfile({
    id: DEFAULT_TTS_PROFILE_ID,
    name: "Current speech",
    candidateModelId: currentModel.id,
  });
  const reader = store.saveReadAloudSettings({
    profileId: "",
    candidateModelId: previousModel.id,
    voice: "alloy",
    style: "steady",
  });
  expect(mediaBindings(db, previousModel.id)).toEqual(["在线朗读"]);
  expect(mediaBindings(db, currentModel.id)).toEqual(["语音合成 · Current speech"]);
  expect(store.getSettings()).toMatchObject({ enabled: false, activeProfileId: DEFAULT_TTS_PROFILE_ID });
  expect(store.getActiveClientConfig().candidateModelId).toBe(currentModel.id);
  expect(store.getReadAloudConfig().config.candidateModelId).toBe(previousModel.id);
  store.initialize();
  expect(store.getReadAloudConfig().config.candidateModelId).toBe(previousModel.id);
  expect(db.prepare("SELECT encrypted_api_key FROM tts_profiles WHERE id = ?").get(previous.id)).toEqual(secret);
  store.saveReadAloudSettings({ ...reader, disconnect: true });
  expect(mediaBindings(db, previousModel.id)).toEqual([]);
  providers.deleteCandidateModel(previousModel.id);
  expect(providers.getCandidateModel(previousModel.id)).toBeUndefined();
  expect(store.getSettings().profiles.some(({ id }) => id === previous.id)).toBe(true);
});
