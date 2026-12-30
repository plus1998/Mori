import { encryptSecretWithVaultKey, generateVaultKey } from "@eco/shared";
import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAgentOrchestrationStore } from "../src/main/agent-orchestration-store";
import { createAsrSettingsStore } from "../src/main/asr-settings-store";
import {
  checkProviderEdit,
  mediaBindings,
  reconcilePreparedMigrations,
} from "../src/main/candidate-bindings";
import { testSavedCandidateConnection } from "../src/main/candidate-connection-test";
import {
  resolveCandidateModelRouteDefaults,
  resolveDispatchModelReference,
} from "../src/main/candidate-model-defaults";
import { resolveCandidateModelRequestRoute } from "../src/main/candidate-model-request-route";
import { createGitSettingsStore } from "../src/main/git-settings-store";
import { createImageGenerationStore } from "../src/main/image-generation-store";
import { createIntegratedWebSearchSettingsStore } from "../src/main/integrated-web-search-settings-store";
import { MediaCandidateCatalog } from "../src/main/media-candidates";
import { createPackageScriptArgsStore } from "../src/main/package-script-args-store";
import { createPersonalizationSettingsStore } from "../src/main/personalization-settings-store";
import { listProviderUpstreamModels, testRoleRoutes } from "../src/main/provider-models";
import { createProviderStore } from "../src/main/provider-store";
import { createProxyBridgeSettingsStore } from "../src/main/proxy-bridge-settings-store";
import { createSshBookmarkStore } from "../src/main/ssh-bookmark-store";
import {
  type EcoPlainSecret,
  type EcoSyncedSettingsPayload,
  mergeDomainIntoPayload,
  syncAccountConfig,
  syncAccountConfigDomain,
  ECO_SETTINGS_SYNC_DOMAINS,
} from "../src/main/supabase-settings-sync";
import { createDesktopSettingsSyncHooks } from "../src/main/supabase-settings-sync-hooks";
import { createTtsStore } from "../src/main/tts-store";
import { createWorkflowSettingsStore } from "../src/main/workflow-settings-store";
import { API_COMPAT_THEME, MEDIA_PROTOCOLS, type MediaApiCompat } from "../src/shared/api-compat";
import { AGENT_ROLES, type CandidateModelView } from "../src/shared/ipc";
import { candidateEndpoints, mediaEndpointRoot } from "../src/shared/provider-endpoints";
import { createTestProviderSecretCodec } from "./helpers/provider-secret-codec";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function desktop() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-catalog-test-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "eco.sqlite");
  const db = new DatabaseSync(dbPath);
  cleanups.push(() => db.close());
  const codec = createTestProviderSecretCodec();
  const store = await createProviderStore(dbPath, codec);
  const catalog = new MediaCandidateCatalog(store, db);
  const image = await createImageGenerationStore(dbPath, codec, catalog);
  const tts = await createTtsStore(dbPath, codec, catalog);
  const asr = await createAsrSettingsStore(dbPath, codec, catalog);
  const hooks = createDesktopSettingsSyncHooks({
    providerStore: store,
    asrSettingsStore: asr,
    imageGenerationStore: image,
    catalogSync: {
      db,
      codec,
      references: (id) => mediaBindings(db, id),
    },
    workflowSettingsStore: await createWorkflowSettingsStore(dbPath),
    agentOrchestrationStore: await createAgentOrchestrationStore(dbPath),
    proxyBridgeSettingsStore: await createProxyBridgeSettingsStore(dbPath),
    integratedWebSearchSettingsStore: await createIntegratedWebSearchSettingsStore(dbPath, codec),
    gitSettingsStore: await createGitSettingsStore(dbPath),
    personalizationSettingsStore: await createPersonalizationSettingsStore(dbPath),
    packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "package-args.json")),
    sshBookmarkStore: await createSshBookmarkStore(dbPath, codec),
  });
  return { dir, db, codec, dbPath, store, catalog, image, tts, asr, hooks };
}

type Device = Awaited<ReturnType<typeof desktop>>;

async function pullAccountThroughMock(
  device: Device,
  payload: EcoSyncedSettingsPayload,
  secrets: EcoPlainSecret[],
) {
  const vaultKey = await generateVaultKey();
  const rows = await Promise.all(
    secrets.map(async (secret, i) => ({
      ...(secret.kind === "image" || secret.kind === "asr"
        ? { ciphertext: "old-vault-unreadable-fixture", nonce: "old-vault-nonce-fixture" }
        : await encryptSecretWithVaultKey(vaultKey, secret.value)),
      id: `secret-${i}`,
      user_id: "fixture-user",
      secret_kind: secret.kind,
      secret_key: secret.key,
      key_version: 1,
      updated_at: "",
    })),
  );
  const client = {
    from(table: string) {
      if (table === "user_settings")
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { user_id: "fixture-user", payload, revision: 1, updated_at: "" },
                error: null,
              }),
            }),
          }),
        };
      if (table === "user_secrets")
        return { select: () => ({ eq: async () => ({ data: rows, error: null }) }) };
      throw new Error(`Unexpected mock table: ${table}`);
    },
    async rpc(name: string) {
      if (name !== "eco_mark_device_vault_synced") throw new Error(`Unexpected mock RPC: ${name}`);
      return { error: null };
    },
  } as unknown as Parameters<typeof syncAccountConfig>[0]["client"];
  return syncAccountConfig({
    client,
    hooks: device.hooks,
    mode: "pull",
    userId: "fixture-user",
    deviceId: "fixture-device",
    getVaultKey: () => vaultKey,
    allowCreateVaultKey: false,
    saveVaultKey: () => {
      throw new Error("Unexpected vault write");
    },
  });
}

function allRoutes(candidate: CandidateModelView) {
  return AGENT_ROLES.map((role) => ({
    role,
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    candidateModelId: candidate.id,
  }));
}

function populate({ store, tts, asr, image }: Device) {
  const provider = store.saveProvider({
    name: "Mixed",
    baseUrl: "https://mixed.invalid/gateway/v1",
    enabled: true,
    apiKey: "private-test-key",
    defaultModel: "",
    apiCompat: "openai_chat_completions",
  });
  const add = (protocol: string) =>
    store.saveCandidateModel({
      providerId: provider.id,
      modelId: "shared",
      endpointId: "protocol:" + protocol,
    });
  const chat = add("openai_chat_completions");
  const vector = add("openai_embeddings");
  const transcription = add("openai_audio_transcriptions");
  const speech = add("openai_audio_speech");
  const drawing = add("openai_images");
  const edit = store.saveCandidateModel({
    providerId: provider.id,
    modelId: "shared",
    endpointId: "protocol:gemini_generate_content",
    capabilities: ["image_edit"],
  });
  const microphone = asr.listProfiles().activeProfileId;
  asr.saveProfile({
    id: microphone,
    name: "Dictate",
    systemPrompt: "Names",
    candidateModelId: transcription.id,
  });
  asr.saveInputDevice({ inputDeviceId: "this-computer-only" });
  tts.saveProfile({ id: tts.getSettings().activeProfileId, name: "Narrate", candidateModelId: speech.id });
  tts.setEnabled(true);
  tts.saveReadAloudSettings({
    candidateModelId: speech.id,
    profileId: "",
    voice: "alloy",
    style: "private-local-style",
  });
  const picture = image.saveProfile({
    id: image.getSettings().activeProfileId,
    name: "Pictures",
    provider: "openai",
    model: "",
    endpoint: "",
    candidateModelId: drawing.id,
    editCandidateModelId: edit.id,
  });
  image.activateProfile(picture.id);
  image.saveSettings({ enabled: true, approvalMode: "always_ask" });
  return { provider, chat, vector, transcription, speech, drawing, edit, microphone, picture };
}

test("same-name models stay independent across all feature stores and reference checks", async () => {
  const d = await desktop();
  const m = populate(d);
  expect(d.store.listCandidateModels(m.provider.id)).toHaveLength(6);
  expect(d.store.listRouteCandidates(m.provider.id).map((r) => r.id)).toEqual([m.chat.id]);
  expect(d.store.listEmbeddingModels().map((r) => r.candidateModelId)).toEqual([m.vector.id]);
  for (const [capability, row] of [
    ["asr", m.transcription],
    ["tts", m.speech],
    ["image_generation", m.drawing],
    ["image_edit", m.edit],
  ] as const) {
    const options = d.catalog.list(capability);
    expect(options.map((option) => option.candidateModelId)).toEqual([row.id]);
    expect(JSON.stringify(options)).not.toContain("private-test-key");
    expect(options[0]?.endpoint).toBe("https://mixed.invalid/gateway/v1");
    expect(mediaBindings(d.db, row.id).length).toBeGreaterThan(0);
    expect(() => resolveCandidateModelRequestRoute(d.store, row.id)).toThrow();
  }
  expect(mediaBindings(d.db, m.speech.id)).toHaveLength(2);
  expect(() =>
    resolveCandidateModelRouteDefaults([{ role: "main", providerId: m.provider.id, modelId: "shared" }], {
      isBuiltInCodexProvider: () => false,
      isChatGptSubscriptionProvider: () => false,
      listCandidateModels: (id) => d.store.listCandidateModels(id),
    }),
  ).toThrow("多个端点");
  const previous = d.asr.getClientConfig();
  d.store.saveProvider({ ...m.provider, apiKey: "rotated-test-key" });
  expect(previous?.apiKey).toBe("private-test-key");
  expect(d.asr.getClientConfig()?.apiKey).toBe("rotated-test-key");
  expect(d.tts.getActiveClientConfig().apiKey).toBe("rotated-test-key");
  expect(d.tts.getReadAloudConfig().config.apiKey).toBe("rotated-test-key");
  expect(d.image.getActiveClientConfig().apiKey).toBe("rotated-test-key");
  expect(d.image.getActiveClientConfig("image_edit").apiKey).toBe("rotated-test-key");
  d.store.saveProvider({ ...m.provider, enabled: false });
  expect(d.catalog.list("asr")).toEqual([]);
  expect(d.asr.get().candidateModelId).toBe(m.transcription.id);
  expect(() => d.asr.getClientConfig()).toThrow();
  expect(d.tts.isGenerationAvailable()).toBe(false);
  expect(d.image.isGenerationAvailable()).toBe(false);
  d.store.saveProvider({ ...m.provider, enabled: true });
  expect(d.asr.getClientConfig()?.apiKey).toBe("rotated-test-key");
});

test("two isolated desktops sync metadata first, protected secrets separately, and never copy microphone or speech preferences", async () => {
  const a = await desktop();
  const b = await desktop();
  const m = populate(a);
  const local = b.catalog.migrate({
    feature: "tts",
    apiCompat: "openai_audio_speech",
    profileId: "local",
    name: "Private legacy speech",
    endpoint: "https://tts.invalid/custom",
    modelId: "voice",
    capabilities: ["tts"],
    apiKey: "local-tts-secret",
  });
  const metadata = a.hooks.collectSettingsPayload();
  const serialized = JSON.stringify(metadata);
  expect(serialized).not.toContain("private-test-key");
  expect(serialized).not.toContain("private-local-style");
  expect(serialized).not.toContain("this-computer-only");
  expect(metadata.asrPrompt).toBe("Names");
  expect(metadata.asr).toBeUndefined();
  expect(metadata.imageGeneration).toBeUndefined();
  const localDrawing = b.image.getSettings();
  await b.hooks.applySettingsPayload(metadata);
  expect(b.asr.get().candidateModelId).toBeUndefined();
  expect(b.asr.getActiveSystemPrompt()).toBe("Names");
  expect(b.tts.getSettings().enabled).toBe(false);
  const secrets = a.hooks.collectPlainSecrets();
  expect(secrets.filter((s) => s.value === "private-test-key").map((s) => s.kind)).toEqual(["provider"]);
  b.hooks.applyPlainSecrets(secrets);
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("private-test-key");
  expect(b.image.getSettings()).toEqual(localDrawing);
  expect(b.catalog.resolve(local, "tts").apiKey).toBe("local-tts-secret");
  expect(JSON.stringify(b.hooks.collectPlainSecrets())).not.toContain("local-tts-secret");
  expect(JSON.stringify(b.hooks.collectSettingsPayload())).not.toContain("Private legacy speech");
  await b.hooks.applySettingsPayload(metadata);
  await a.hooks.applySettingsPayload(b.hooks.collectSettingsPayload());
  expect(a.asr.listProfiles().inputDeviceId).toBe("this-computer-only");
  expect(a.store.listCandidateModels(m.provider.id)).toHaveLength(6);
  expect(a.tts.getReadAloudSettings().style).toBe("private-local-style");
  expect(b.store.listCandidateModels(m.provider.id).map((p) => p.id)).toEqual(
    a.store.listCandidateModels(m.provider.id).map((p) => p.id),
  );
});

test("catalog batch rejects duplicate IDs and incompatible endpoints without changing local media", async () => {
  const d = await desktop();
  const m = populate(d);
  const original = d.hooks.collectSettingsPayload();
  const duplicate = structuredClone(original);
  duplicate.candidateModels!.push(duplicate.candidateModels![0]!);
  await expect(d.hooks.applySettingsPayload(duplicate)).rejects.toThrow("重复");
  const crossOrigin = structuredClone(original);
  crossOrigin.providers[0]!.baseUrl = "https://new.invalid";
  await expect(d.hooks.applySettingsPayload(crossOrigin)).rejects.toThrow("跨域");
  expect(d.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("private-test-key");
  const movePath = structuredClone(original);
  movePath.providers[0]!.baseUrl = "https://mixed.invalid/new-path";
  await expect(d.hooks.applySettingsPayload(movePath)).rejects.toThrow("仍在使用");
  expect(d.asr.getClientConfig()?.endpoint).toBe("https://mixed.invalid/gateway/v1");
  const legacy = structuredClone(original);
  delete legacy.providerCatalogVersion;
  delete legacy.candidateModels;
  legacy.providers = [];
  legacy.asr = { activeProfileId: "", profiles: [] };
  legacy.imageGeneration = { activeProfileId: "", profiles: [], enabled: false };
  await d.hooks.applySettingsPayload(legacy);
  d.hooks.applyPlainSecrets([]);
  d.hooks.applyDomainPlainSecrets([{ kind: "provider", key: m.provider.id, value: "obsolete" }], "providers");
  expect(d.image.getSettings().enabled).toBe(true);
  expect(d.asr.getClientConfig()?.apiKey).toBe("private-test-key");
  expect(d.image.getActiveClientConfig("image_edit").candidateModelId).toBe(m.edit.id);
});

test("billing confirmation and endpoint origin checks precede any media traffic, including after cloud import", async () => {
  const d = await desktop();
  const requests: string[] = [];
  const target = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      requests.push(req.url);
      return new Response("ok");
    },
  });
  cleanups.push(() => {
    target.stop(true);
  });
  const endpoint = {
    id: "custom",
    name: "custom",
    baseUrl: target.url.origin,
    requestPath: "/gateway",
    version: "v1",
    versionPolicy: "none" as const,
    apiCompat: "openai_audio_speech" as const,
  };
  const provider = d.store.saveProvider({
    name: "test",
    enabled: true,
    baseUrl: "https://provider.invalid",
    defaultModel: "",
    apiKey: "do-not-display",
    endpoints: [endpoint],
  });
  const m = d.store.saveCandidateModel({
    providerId: provider.id,
    endpointId: endpoint.id,
    modelId: "voice",
  });
  const probe = async (route: { endpoint: string; apiKey: string }) => {
    await fetch(route.endpoint);
    throw new Error("bad response " + route.apiKey);
  };
  const run = (confirmedBillable: boolean) =>
    testSavedCandidateConnection(d.store, d.catalog, m.id, { mediaProbe: probe, confirmedBillable });
  expect((await run(true)).ok).toBe(false);
  const inbound = d.hooks.collectSettingsPayload();
  inbound.providers[0]!.endpoints![0]!.credentialOrigin = target.url.origin;
  await d.hooks.applySettingsPayload(inbound);
  expect((await run(true)).ok).toBe(false);
  expect(requests).toHaveLength(0);
  d.store.saveProvider({ ...provider, endpoints: [{ ...endpoint, credentialOrigin: target.url.origin }] });
  expect(JSON.stringify(d.hooks.collectSettingsPayload())).not.toContain("credentialOrigin");
  expect((await run(false)).ok).toBe(false);
  expect(requests).toHaveLength(0);
  const result = await run(true);
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain("do-not-display");
  expect(requests).toEqual([target.url.origin + "/gateway"]);
  expect(() =>
    checkProviderEdit(provider, { ...provider, baseUrl: target.url.origin }, [], () => []),
  ).toThrow("授权");
});

test("all 15 media protocol roots preserve gateway paths, avoid duplicate versions and never append v1 to Doubao", () => {
  const protocols = Object.keys(MEDIA_PROTOCOLS) as MediaApiCompat[];
  const endpoints = candidateEndpoints(
    { baseUrl: "https://service.invalid/gateway", apiCompat: "anthropic" },
    "Default",
  );
  for (const apiCompat of protocols) {
    const endpoint = endpoints.find((row) => row.id === "protocol:" + apiCompat)!;
    expect(endpoint.name).toBe(API_COMPAT_THEME[apiCompat].label);
    const suffix = apiCompat.startsWith("doubao_") ? "" : apiCompat.startsWith("gemini_") ? "/v1beta" : "/v1";
    expect(mediaEndpointRoot(endpoint)).toBe("https://service.invalid/gateway" + suffix);
    expect(mediaEndpointRoot({ ...endpoint, baseUrl: "https://service.invalid/gateway/v2" })).toBe(
      "https://service.invalid/gateway/v2",
    );
    expect(mediaEndpointRoot({ ...endpoint, versionPolicy: "none" })).toBe("https://service.invalid/gateway");
  }
  expect(protocols).toHaveLength(15);
});

test("interrupted migration resumes by profile ID with distinct authentication scopes and no duplicate rows", async () => {
  const d = await desktop();
  const legacy = {
    feature: "asr" as const,
    profileId: d.asr.listProfiles().activeProfileId,
    name: "import",
    apiCompat: "openai_chat_audio" as const,
    modelId: "whisper",
    endpoint: "https://speech.invalid/edge",
    apiKey: "speech-key",
    capabilities: ["asr"] as ["asr"],
  };
  const first = d.catalog.migrate(legacy);
  const second = d.catalog.migrate({ ...legacy, profileId: "second", apiKey: "different-key" });
  expect(first).not.toBe(second);
  const reopen = await createProviderStore(d.dbPath, d.codec);
  const restarted = new MediaCandidateCatalog(reopen, d.db);
  expect(restarted.migrate(legacy)).toBe(first);
  expect(restarted.resolve(first, "asr").endpoint).toBe("https://speech.invalid/edge");
  d.db.prepare("UPDATE asr_profiles SET candidate_model_id=? WHERE id=?").run(first, legacy.profileId);
  reconcilePreparedMigrations(d.db);
  expect(
    d.db.prepare("SELECT status FROM media_candidate_migrations WHERE profile_id=?").get(legacy.profileId)
      ?.status,
  ).toBe("bound");
  expect(reopen.listProviders()).toHaveLength(2);
  expect(JSON.stringify(d.db.prepare("SELECT * FROM media_candidate_migrations").all())).not.toContain(
    "speech-key",
  );
  expect(() => restarted.migrate({ ...legacy, apiKey: "not-same" })).toThrow("冲突");
});

test("role tests and dispatch resolve explicit same-name candidates and never group distinct gateway paths", async () => {
  const d = await desktop();
  const { id: providerId } = d.store.saveProvider({
    name: "roles",
    enabled: true,
    apiKey: "role-fixture-key",
    defaultModel: "",
    apiCompat: "anthropic",
    baseUrl: "https://routes.invalid",
    endpoints: ["one", "two"].map((id) => ({
      id,
      name: id,
      apiCompat: "anthropic",
      version: "v1",
      requestPath: "/" + id,
    })),
  });
  const add = (endpointId: string) =>
    d.store.saveCandidateModel({ providerId, modelId: "shared", endpointId });
  const a = add("one");
  const b = add("two");
  const c = add("protocol:openai_audio_speech");
  const calls: string[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    calls.push(String(url));
    return Response.json({
      type: "message",
      role: "assistant",
      model: "shared",
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  }) as typeof fetch;
  const result = await testRoleRoutes(
    d.store,
    {
      routes: [
        { role: "one", providerId, modelId: "shared", candidateModelId: a.id },
        { role: "other", providerId, modelId: "shared", candidateModelId: b.id },
        { role: "duplicate", providerId, modelId: "shared", candidateModelId: b.id },
        { role: "ambiguous", providerId, modelId: "shared" },
        { role: "not-chat", providerId, modelId: "shared", candidateModelId: c.id },
        { role: "removed", providerId, modelId: "shared", candidateModelId: "gone" },
      ],
    },
    fetcher,
  );
  expect(result.passed).toBe(3);
  expect(result.failed).toBe(3);
  expect(calls).toEqual(["https://routes.invalid/one/v1/messages", "https://routes.invalid/two/v1/messages"]);
  expect(resolveDispatchModelReference(d.store, providerId, b.id)).toEqual({
    providerId,
    modelId: "shared",
    candidateModelId: b.id,
  });
  expect(() => resolveDispatchModelReference(d.store, providerId, "shared")).toThrow("多个端点");
  expect(() => resolveDispatchModelReference(d.store, providerId, c.id)).toThrow("对话");
});

test("model list and candidate probe do not forward credentials or POST bodies across redirects", async () => {
  const d = await desktop();
  let count = 0;
  const other = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      count++;
      return Response.json({ data: [{ id: "invalid" }] });
    },
  });
  const first = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return Response.redirect(other.url.href, 307);
    },
  });
  cleanups.push(() => {
    first.stop(true);
    other.stop(true);
  });
  const provider = d.store.saveProvider({
    name: "Redirect",
    baseUrl: first.url.origin,
    enabled: true,
    apiCompat: "anthropic",
    apiKey: "never-forward-test",
    defaultModel: "",
  });
  const model = d.store.saveCandidateModel({ providerId: provider.id, modelId: "chat" });
  expect((await listProviderUpstreamModels(d.store, { providerId: provider.id })).ok).toBe(false);
  const result = await testSavedCandidateConnection(d.store, d.catalog, model.id);
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain("never-forward-test");
  expect(count).toBe(0);
});

test("desktop pull rolls metadata, profile references, provider keys and proxies back together if a late secret fails", async () => {
  const a = await desktop();
  const b = await desktop();
  const m = populate(a);
  const batch = b.hooks.applyCatalogBatch;
  if (!batch) throw new Error("expected atomic catalog sync");
  const data = a.hooks.collectSettingsPayload();
  const secrets = a.hooks.collectPlainSecrets();
  await batch(data, secrets);
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("private-test-key");
  const changed = structuredClone(data);
  const provider = changed.providers.find((row) => row.id === m.provider.id);
  if (!provider) throw new Error("missing fixture provider");
  provider.name = "renamed";
  changed.asrPrompt = "new words";
  const rotation = [
    { kind: "provider" as const, key: m.provider.id, value: "rotated-key" },
    { kind: "provider-proxy" as const, key: m.provider.id, value: "http://auth:dummy@localhost:1234" },
  ];
  await expect(
    batch(changed, [...rotation, { kind: "provider", key: "missing", value: "invalid" }]),
  ).rejects.toThrow("missing");
  expect(b.store.getProvider(m.provider.id)?.name).toBe("Mixed");
  expect(b.asr.getActiveSystemPrompt()).toBe("Names");
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("private-test-key");
  expect(b.store.getProviderWithSecret(m.provider.id)?.upstreamProxyUrl).toBeUndefined();
  await batch(changed, rotation);
  expect(b.asr.getActiveSystemPrompt()).toBe("new words");
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("rotated-key");
  expect(b.store.getProviderWithSecret(m.provider.id)?.upstreamProxyUrl).toBe(
    "http://auth:dummy@localhost:1234",
  );
  expect(JSON.stringify(b.hooks.collectSettingsPayload())).not.toContain("dummy");
  await batch(changed, [], "asr");
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("rotated-key");
  await batch(changed, [], "providers");
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("");
});

test("a full pull ignores old presets without deleting a candidate used by local drawing", async () => {
  const a = await desktop();
  const b = await desktop();
  const m = populate(a);
  const local = a.hooks.collectSettingsPayload();
  expect(local.routeProfiles).toBeUndefined();
  await pullAccountThroughMock(b, {
    ...local, routeProfiles: [{ id: "remote-older", name: "Cloud preset", routes: allRoutes(m.chat) }],
  }, a.hooks.collectPlainSecrets());
  expect(b.store.listRouteProfiles()).toEqual([]);
  b.store.saveRouteProfile({ id: "local-older", name: "Local preset", routes: allRoutes(m.chat) });
  b.image.saveProfile({
    id: b.image.getSettings().activeProfileId,
    name: "Local drawing",
    provider: "openai",
    endpoint: "",
    model: "",
    candidateModelId: m.drawing.id,
  });
  const chat = a.store.saveCandidateModel({
    providerId: m.provider.id,
    modelId: "new-chat",
    endpointId: "protocol:openai_chat_completions",
  });
  a.store.deleteCandidateModel(m.chat.id);
  const remote = {
    ...a.hooks.collectSettingsPayload(),
    // Unsupported or malformed retired rows must not break the canonical provider pull.
    routeProfiles: [{ id: "remote-older", name: "Cloud preset", routes: [] }],
  };
  const removal = structuredClone(remote);
  removal.candidateModels = (removal.candidateModels ?? []).filter(
    (candidate) => candidate.id !== m.drawing.id,
  );
  const secrets = a.hooks.collectPlainSecrets();
  await expect(pullAccountThroughMock(b, removal, secrets)).rejects.toThrow("Local drawing");
  expect(b.store.getCandidateModel(chat.id)).toBeUndefined();
  expect(b.store.listRouteProfiles()[0]?.routes[0]?.candidateModelId).toBe(m.chat.id);
  expect(await pullAccountThroughMock(b, remote, secrets)).toMatchObject({ settingsPulled: true });
  expect(b.image.getActiveClientConfig().candidateModelId).toBe(m.drawing.id);
  expect(b.store.listRouteProfiles()[0]?.routes[0]?.candidateModelId).toBe(m.chat.id);
  expect(b.store.getSettings().routeProfiles).toEqual([]);
  expect(b.store.getCandidateModel(chat.id)?.modelId).toBe("new-chat");
  expect(b.store.getCandidateModel(m.chat.id)).toBeUndefined();
});

test("a full pull preserves an out-of-scope local speech binding and rolls back the whole catalog batch", async () => {
  const a = await desktop();
  const b = await desktop();
  const m = populate(a);
  const batch = b.hooks.applyCatalogBatch!;
  await batch(a.hooks.collectSettingsPayload(), a.hooks.collectPlainSecrets());
  b.tts.saveProfile({
    id: b.tts.getSettings().activeProfileId,
    name: "Local narration",
    candidateModelId: m.speech.id,
  });
  const remote = a.hooks.collectSettingsPayload();
  remote.candidateModels = (remote.candidateModels ?? []).filter((candidate) => candidate.id !== m.speech.id);
  remote.asrPrompt = "not yet committed";
  await expect(batch(remote, a.hooks.collectPlainSecrets())).rejects.toThrow("Local narration");
  expect(b.store.getCandidateModel(m.speech.id)?.id).toBe(m.speech.id);
  expect(b.tts.getSettings().profiles[0]?.candidateModelId).toBe(m.speech.id);
  expect(b.asr.getActiveSystemPrompt()).toBe("Names");
});

test("omitted provider slice data preserves candidates and never writes the retired presets", async () => {
  const d = await desktop();
  const m = populate(d);
  d.store.saveRouteProfile({ name: "saved route", routes: allRoutes(m.chat) });
  const local = d.hooks.collectSettingsPayload();
  const partial = structuredClone(local);
  delete partial.candidateModels;
  partial.routeProfiles = [{ id: "old-remote", name: "Old cloud", routes: [] }];
  const merged = mergeDomainIntoPayload(local, partial, "providers");
  expect(merged.candidateModels).toBeUndefined();
  expect(merged.routeProfiles).toBeUndefined();
  await d.hooks.applyCatalogBatch!(merged, d.hooks.collectPlainSecrets(), "providers");
  expect(d.store.getCandidateModel(m.chat.id)?.id).toBe(m.chat.id);
  expect(d.store.listRouteProfiles()[0]?.name).toBe("saved route");
});

test("cloud path and version changes cannot inherit a device's cross-origin credential grant", async () => {
  const d = await desktop();
  const provider = d.store.saveProvider({
    name: "Mixed",
    baseUrl: "https://main.invalid",
    enabled: true,
    apiKey: "fixture-only",
    defaultModel: "",
    apiCompat: "openai_chat_completions",
    endpoints: [
      {
        id: "alternate",
        name: "alternate",
        baseUrl: "https://alternate.invalid",
        requestPath: "/initial",
        version: "v1",
        apiCompat: "openai_images",
        credentialOrigin: "https://alternate.invalid",
      },
    ],
  });
  const candidate = d.store.saveCandidateModel({
    providerId: provider.id,
    modelId: "draw",
    endpointId: "alternate",
  });
  const unchanged = d.hooks.collectSettingsPayload();
  const secrets = d.hooks.collectPlainSecrets();
  await d.hooks.applyCatalogBatch!(unchanged, secrets);
  expect(d.catalog.resolve(candidate.id, "image_generation").endpoint).toContain("/initial/v1");

  const changed = structuredClone(unchanged);
  const endpoint = changed.providers[0]?.endpoints?.[0];
  if (!endpoint) throw new Error("missing fixture endpoint");
  endpoint.requestPath = "/replaced";
  endpoint.version = "v2";
  await d.hooks.applyCatalogBatch!(changed, secrets);
  expect(d.store.getProvider(provider.id)?.endpoints?.[0]?.credentialOrigin).toBeUndefined();
  expect(() => d.catalog.resolve(candidate.id, "image_generation")).toThrow("未授权");
});

test("a masked legacy endpoint requires a replacement key but can be repaired in place", async () => {
  const d = await desktop();
  const provider = d.store.saveProvider({
    name: "legacy",
    baseUrl: "https://original.invalid",
    enabled: true,
    apiKey: "original-fixture-key",
    defaultModel: "",
    apiCompat: "openai_chat_completions",
  });
  const model = d.store.saveCandidateModel({ providerId: provider.id, modelId: "keep-id" });
  d.db
    .prepare("UPDATE provider_configs SET base_url=? WHERE id=?")
    .run("https://original.invalid?legacy-option=enabled", provider.id);
  const current = d.store.getProvider(provider.id)!;
  expect(current).toMatchObject({ baseUrl: "", hasApiKey: true, enabled: false });
  const repaired = { ...current, baseUrl: "https://repaired.invalid", enabled: true };
  const candidates = d.store.listCandidateModels(provider.id);
  expect(() =>
    checkProviderEdit(
      current,
      { ...repaired, confirmedCredentialOrigin: repaired.baseUrl },
      candidates,
      () => [],
    ),
  ).toThrow("重新输入 API Key");
  expect(() => d.store.getProviderWithSecret(provider.id)).toThrow("旧服务地址");
  const withKey = { ...repaired, apiKey: "replacement-fixture-key" };
  expect(() => checkProviderEdit(current, withKey, candidates, () => ["local binding"])).toThrow(
    "local binding",
  );
  checkProviderEdit(current, withKey, candidates, () => []);
  d.store.saveProvider(withKey);
  expect(d.store.getProviderWithSecret(provider.id)).toMatchObject({
    baseUrl: repaired.baseUrl,
    apiKey: withKey.apiKey,
  });
  expect(d.store.getCandidateModel(model.id)?.baseUrl).toBe(repaired.baseUrl);
});

test("drawing settings stay on the choosing device even when legacy media settings and keys arrive", async () => {
  const a = await desktop();
  const b = await desktop();
  const m = populate(a);
  const local = b.image.selectSource({ source: "chatgpt_login", route: "codex" });
  b.image.setApprovalMode("always_allow");
  const before = b.image.getSettings();
  const payload = a.hooks.collectSettingsPayload();
  expect(payload.imageGeneration).toBeUndefined();
  expect(payload.asr).toBeUndefined();
  expect(payload.asrPrompt).toBe("Names");
  payload.imageGeneration = {
    bindingVersion: 2,
    enabled: true,
    approvalMode: "always_ask",
    activeProfileId: m.picture.id,
    profiles: [
      {
        id: m.picture.id,
        name: "Old drawing",
        provider: "openai",
        candidateModelId: m.drawing.id,
        editCandidateModelId: m.edit.id,
        endpoint: "https://unused.invalid",
      },
    ],
  };
  expect(
    await pullAccountThroughMock(b, payload, [
      ...a.hooks.collectPlainSecrets(),
      { kind: "image", key: m.picture.id, value: "obsolete-image-fixture" },
    ]),
  ).toMatchObject({ settingsPulled: true, secretsPulled: 1 });
  expect(b.image.getSettings()).toEqual(before);
  expect(b.image.getSettings().activeProfileId).toBe(local.activeProfileId);
  expect(b.asr.getActiveSystemPrompt()).toBe("Names");
  expect(b.store.getProviderWithSecret(m.provider.id)?.apiKey).toBe("private-test-key");
  expect(ECO_SETTINGS_SYNC_DOMAINS).not.toContain("imageGeneration");
  await expect(
    syncAccountConfigDomain({
      client: {} as Parameters<typeof syncAccountConfigDomain>[0]["client"],
      domain: "imageGeneration",
      hooks: b.hooks,
      mode: "pull",
      userId: "test",
      deviceId: "test",
      getVaultKey: () => "",
      saveVaultKey() {},
      allowCreateVaultKey: false,
    }),
  ).rejects.toThrow("仅保存在本机");
});

test("account push never writes local drawing or ASR profile data and preserves existing cloud legacy snapshots", async () => {
  const d = await desktop();
  const m = populate(d);
  const vaultKey = await generateVaultKey();
  const legacySecret = {
    secret_kind: "image",
    secret_key: "legacy-only",
    key_version: 1,
    ciphertext: "opaque-older-vault-data",
    nonce: "opaque-older-nonce",
  };
  const legacyAsrSecret = { ...legacySecret, secret_kind: "asr", secret_key: "legacy-asr" };
  async function push(previous?: EcoSyncedSettingsPayload, domain?: "providers") {
    let written:
      | {
          p_payload: EcoSyncedSettingsPayload;
          p_secrets: (typeof legacySecret)[];
          p_expected_revision: number | null;
        }
      | undefined;
    const client = {
      from(table: string) {
        if (table === "user_settings")
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: previous
                    ? { user_id: "fixture-user", payload: previous, revision: 7, updated_at: "" }
                    : null,
                  error: null,
                }),
              }),
            }),
          };
        if (table === "user_secrets") {
          // PostgREST's exact-count read model used before replacing any snapshot.
          const rows = previous ? [legacySecret, legacyAsrSecret].map((secret, i) => ({
            ...secret, id: `fixture-secret-${i}`, user_id: "fixture-user", updated_at: "",
          })) : [];
          const query = {
            range: async (from: number, to: number) => ({
              data: rows.slice(from, to + 1), count: rows.length, error: null,
            }),
            order: () => query,
          };
          return { select: () => ({ eq: () => query }) };
        }
        throw new Error(`Unexpected mock table: ${table}`);
      },
      async rpc(name: string, args: typeof written) {
        if (name === "eco_mark_device_vault_synced") return { error: null };
        if (name !== "eco_replace_account_config" || !args) throw new Error(`Unexpected mock RPC: ${name}`);
        written = args;
        return {
          data: { user_id: "fixture-user", payload: args.p_payload, revision: 8, updated_at: "" },
          error: null,
        };
      },
    } as unknown as Parameters<typeof syncAccountConfig>[0]["client"];
    const request = {
      client,
      hooks: d.hooks,
      userId: "fixture-user",
      deviceId: "fixture-device",
      mode: "push" as const,
      getVaultKey: () => vaultKey,
      saveVaultKey() {},
      allowCreateVaultKey: false,
    };
    if (domain) await syncAccountConfigDomain({ ...request, domain });
    else await syncAccountConfig(request);
    if (!written) throw new Error("missing mock account write");
    return written;
  }

  const fresh = await push();
  expect(fresh.p_payload.imageGeneration).toBeUndefined();
  expect(fresh.p_payload.asr).toBeUndefined();
  expect(fresh.p_payload.asrPrompt).toBe("Names");
  expect(fresh.p_secrets.map((secret) => secret.secret_kind)).toEqual(["provider"]);
  const previous = structuredClone(fresh.p_payload);
  previous.imageGeneration = {
    enabled: true,
    activeProfileId: "remote-old",
    profiles: [
      {
        id: "remote-old",
        name: "Cloud archive",
        provider: "openai",
        endpoint: "https://cloud-archive.invalid",
        model: "old",
      },
    ],
  };
  previous.asr = {
    activeProfileId: "remote-dictation",
    profiles: [
      {
        id: "remote-dictation",
        name: "Old ASR",
        systemPrompt: "older prompt",
        endpoint: "https://old-speech.invalid",
        model: "previous",
      },
    ],
  };
  const updated = await push(previous);
  expect(updated.p_expected_revision).toBe(7);
  expect(updated.p_payload.imageGeneration).toEqual(previous.imageGeneration);
  expect(updated.p_payload.asr).toEqual(previous.asr);
  expect(updated.p_payload.asrPrompt).toBe("Names");
  expect(updated.p_secrets).toContainEqual(legacySecret);
  expect(updated.p_secrets).toContainEqual(legacyAsrSecret);
  expect(JSON.stringify(updated.p_payload.imageGeneration)).not.toContain(m.drawing.id);
  previous.asrPrompt = "cloud prompt unaffected by provider sync";
  const providersOnly = await push(previous, "providers");
  expect(providersOnly.p_payload.asrPrompt).toBe(previous.asrPrompt);
  expect(providersOnly.p_payload.imageGeneration).toEqual(previous.imageGeneration);
  expect(providersOnly.p_secrets).toContainEqual(legacySecret);
});

test("Ark Seedance uses the video endpoint and never appears among image or chat models", async () => {
  const {store, catalog} = await desktop();
  const provider = store.saveProvider({
    name: "Ark", baseUrl: "https://ark.cn-beijing.volces.com", enabled:true,
    apiKey:"ark-test-key", defaultModel:"", apiCompat:"openai_chat_completions",
  });
  const video = store.saveCandidateModel({
    providerId:provider.id, modelId:"doubao-seedance-2-6-flash-261215", endpointId:"protocol:ark_seedance",
  });
  expect(video.capabilities).toEqual(["video_generation"]);
  expect(catalog.list("video_generation").map(row=>row.candidateModelId)).toContain(video.id);
  expect(catalog.resolve(video.id,"video_generation").endpoint).toBe("https://ark.cn-beijing.volces.com/api/v3");
  expect(()=>catalog.resolve(video.id,"image_generation")).toThrow();
  expect(JSON.stringify(catalog.list("video_generation"))).not.toContain("ark-test-key");
});

test("Gemini video candidates use the native API root and stay separate from chat and speech", async () => {
  const { store, catalog } = await desktop();
  const provider = store.saveProvider({
    name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com", enabled: true,
    apiKey: "gemini-test-key", defaultModel: "", apiCompat: "openai_chat_completions",
    requestPath: "/v1beta", version: "openai",
  });
  const video = store.saveCandidateModel({
    providerId: provider.id, modelId: "models/gemini-omni-1.2-flash",
    endpointId: "protocol:gemini_interactions_video",
  });
  expect(video.capabilities).toEqual(["video_generation"]);
  expect(catalog.list("video_generation").map((row) => row.candidateModelId)).toContain(video.id);
  expect(() => catalog.resolve(video.id, "tts")).toThrow();
  expect(() => catalog.resolve(video.id, "image_generation")).toThrow();
  const routes: string[] = [];
  const result = await testSavedCandidateConnection(store, catalog, video.id, {
    mediaProbe: async (route) => { routes.push(route.endpoint); },
  });
  expect(result.ok).toBe(true);
  expect(routes).toEqual(["https://generativelanguage.googleapis.com/v1beta"]);
});
