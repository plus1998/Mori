import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mediaBindings } from "../src/main/candidate-bindings";
import { imageGenerationAvailability } from "../src/main/image-generation-availability";
import { testImageCandidate } from "../src/main/image-generation-client";
import {
  ImageGenerationMcpGateway,
  type ImageGenerationApprovalInput,
} from "../src/main/image-generation-mcp-gateway";
import { ImageGenerationStore } from "../src/main/image-generation-store";
import { MediaCandidateCatalog, type ResolvedMediaCandidate } from "../src/main/media-candidates";
import { ProviderStore } from "../src/main/provider-store";
import { testProviderCodec as codec } from "./helpers/provider-secret-codec";

const cleanups: (() => Promise<void> | void)[] = [];
const realFetch = globalThis.fetch;
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

afterEach(async () => {
  globalThis.fetch = realFetch;
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function fixture() {
  const db = new DatabaseSync(":memory:");
  cleanups.push(() => db.close());
  const providers = new ProviderStore(db, codec);
  providers.initialize();
  const catalog = new MediaCandidateCatalog(providers, db);
  const images = new ImageGenerationStore(db, codec, catalog);
  return { db, providers, catalog, images };
}

const legacyInput = {
  name: "Old API",
  provider: "openai_compatible" as const,
  endpoint: "https://drawing.invalid/custom/models/gateway/v1",
  model: "example-image",
  apiKey: "mock-legacy-credential",
  supportsImageToImage: true,
};

test("migration preserves existing API/login choices, approvals, edit capability, credentials and archived metadata without requests", () => {
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    throw new Error("Unexpected request");
  }) as typeof fetch;
  const { db, providers, catalog, images } = fixture();
  const old = new ImageGenerationStore(db, codec);
  old.initialize();
  const profile = old.saveProfile(legacyInput);
  old.activateProfile(profile.id);
  old.saveSettings({ enabled: true, approvalMode: "always_allow" });
  const artifact = old.createArtifact({
    config: old.getActiveClientConfig(),
    threadId: "history",
    prompt: "old request",
    parameters: {},
    workspacePath: "/tmp",
    generationRoot: "/tmp",
  });
  old.completeArtifact(artifact.id, []);
  const legacyKey = db
    .prepare("SELECT encrypted_api_key FROM image_generation_profiles WHERE id=?")
    .get(profile.id);
  images.initialize();
  expect(images.getSettings()).toMatchObject({
    enabled: true,
    approvalMode: "always_allow",
    activeProfileId: profile.id,
  });
  const active = images.getSettings();
  expect(active.activeProfileId).toBe(profile.id);
  const saved = active.profiles.find((item) => item.id === profile.id)!;
  const candidate = catalog.list("image_generation")[0]!;
  expect(candidate).toBeDefined();
  expect(saved).toMatchObject({
    candidateModelId: candidate.candidateModelId,
    editCandidateModelId: candidate.candidateModelId,
    model: legacyInput.model,
    endpoint: legacyInput.endpoint,
    supportsImageToImage: true,
  });
  expect(images.getActiveClientConfig("image_edit")).toMatchObject({
    endpoint: legacyInput.endpoint,
    apiKey: legacyInput.apiKey,
  });
  expect(images.listProfileSecrets()).toEqual([]);
  expect(
    db.prepare("SELECT encrypted_api_key FROM image_generation_profiles WHERE id=?").get(profile.id),
  ).toEqual(legacyKey);
  expect(
    db.prepare("SELECT api_key FROM provider_configs WHERE id=?").get(candidate.providerId)?.api_key,
  ).toBe("");
  expect(JSON.stringify(active)).not.toContain(legacyInput.apiKey);
  const provider = providers.getProvider(candidate.providerId)!;
  providers.saveProvider({ ...provider, apiKey: "mock-rotated-key" });
  images.initialize();
  expect(catalog.list("image_generation").length).toBe(1);
  expect(images.getActiveClientConfig().apiKey).toBe("mock-rotated-key");
  const login = images.selectSource({ source: "chatgpt_login", route: "codex" });
  expect(login.activeProfileId).not.toBe(profile.id);
  expect(mediaBindings(db, candidate.candidateModelId)).toEqual([]);
  const returned = images.selectSource({ source: "api" });
  expect(returned).toMatchObject({ activeProfileId: profile.id, enabled: false });
  expect(returned.profiles.find(({ id }) => id === profile.id)).toMatchObject({ disconnected: true });
  expect(() => images.getActiveClientConfig()).toThrow();
  expect(images.getArtifact(artifact.id)).toMatchObject({
    status: "completed",
    model: legacyInput.model,
    profileName: profile.name,
  });
  providers.saveProvider({ ...provider, enabled: false });
  expect(images.isGenerationAvailable()).toBe(false);
  expect(imageGenerationAvailability(images.getSettings()).available).toBe(false);
  expect(() => images.getActiveClientConfig()).toThrow();
  expect(() => images.getActiveClientConfig("image_edit")).toThrow();
  expect(images.getSettings().activeProfileId).toBe(profile.id);
  expect(requests).toBe(0);
});

test("unreadable legacy secrets are pending, not used; restart retries and preserves generation-only settings", () => {
  const { db, catalog, images } = fixture();
  const old = new ImageGenerationStore(db, codec);
  old.initialize();
  const profile = old.saveProfile({ ...legacyInput, supportsImageToImage: false });
  old.activateProfile(profile.id);
  old.setEnabled(true);
  const broken = new ImageGenerationStore(
    db,
    {
      ...codec,
      decrypt: () => {
        throw new Error(legacyInput.apiKey);
      },
    },
    catalog,
  );
  broken.initialize();
  expect(broken.isGenerationAvailable()).toBe(false);
  expect(JSON.stringify(broken.getSettings())).not.toContain(legacyInput.apiKey);
  expect(broken.getSettings().profiles.find((item) => item.id === profile.id)?.candidateUnavailable).toBe(
    true,
  );
  expect(
    db.prepare("SELECT status FROM media_candidate_migrations WHERE profile_id=?").get(profile.id)?.status,
  ).toBe("pending");
  expect(catalog.list("image_generation")).toHaveLength(0);
  images.initialize();
  expect(images.isGenerationAvailable()).toBe(true);
  expect(catalog.list("image_generation")).toHaveLength(1);
  expect(catalog.list("image_edit")).toHaveLength(0);
  expect(() => images.getActiveClientConfig("image_edit")).toThrow("编辑");
  expect(
    db.prepare("SELECT status FROM media_candidate_migrations WHERE profile_id=?").get(profile.id)?.status,
  ).toBe("bound");
});

test("a sync reference may arrive before provider secrets; a v1 pull cannot replace it or enable fallback", () => {
  const { db, providers, images } = fixture();
  images.initialize();
  const original = images.getSettings();
  expect(original.enabled).toBe(false);
  expect(providers.listProviders()).toHaveLength(0);
  const pending = images.saveProfile(
    {
      id: original.activeProfileId,
      name: "Pending API",
      provider: "openai",
      endpoint: "",
      model: "",
      candidateModelId: "remote-image",
    },
    { fromSync: true },
  );
  images.setEnabled(true, { skipApiKeyCheck: true });
  expect(pending).toMatchObject({ candidateUnavailable: true, candidateModelId: "remote-image" });
  expect(images.isGenerationAvailable()).toBe(false);
  expect(() => images.getActiveClientConfig()).toThrow("移除");
  const stale = images.saveProfile({ ...legacyInput, id: pending.id }, { fromSync: true });
  expect(stale.candidateModelId).toBe("remote-image");
  expect(() => images.saveProfile({ ...legacyInput, id: pending.id })).toThrow();
  const provider = providers.saveProvider({
    name: "Remote",
    baseUrl: "https://drawing.invalid/v1",
    apiCompat: "openai_images",
    defaultModel: "",
    apiKey: "mock-remote-key",
    enabled: true,
  });
  providers.saveCandidateModel({
    providerId: provider.id,
    id: "remote-image",
    modelId: "remote-model",
    capabilities: ["image_generation"],
  });
  expect(images.isGenerationAvailable()).toBe(true);
  expect(images.getActiveClientConfig()).toMatchObject({ model: "remote-model", apiKey: "mock-remote-key" });
  expect(
    db.prepare("SELECT encrypted_api_key FROM image_generation_profiles WHERE id=?").get(pending.id)
      ?.encrypted_api_key,
  ).toBe("");
  expect(() => images.saveProfile({ ...pending, editCandidateModelId: "remote-image" })).toThrow();
  expect(images.getActiveClientConfig().supportsImageToImage).toBe(false);
});

test("direct panel and MCP share explicit creation/edit routes, follow key rotation and reject undeclared editing", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-image-candidate-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "ref.png"), Buffer.from(png, "base64"));
  const received: { path: string; auth: string | null; googleKey: string | null; body: unknown }[] = [];
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      received.push({
        path: url.pathname,
        auth: request.headers.get("authorization"),
        googleKey: request.headers.get("x-goog-api-key"),
        body: await request.json(),
      });
      return Response.json(
        url.pathname.endsWith("generateContent")
          ? { candidates: [{ content: { parts: [{ inlineData: { data: png, mimeType: "image/png" } }] } }] }
          : { data: [{ b64_json: png }] },
      );
    },
  });
  cleanups.push(() => upstream.stop(true));
  const { db, providers, catalog, images } = fixture();
  images.initialize();
  const generator = providers.saveProvider({
    name: "Generate",
    baseUrl: upstream.url.origin,
    requestPath: "/images-proxy",
    apiCompat: "openai_images",
    defaultModel: "",
    apiKey: "mock-generate-key",
    enabled: true,
  });
  const editor = providers.saveProvider({
    name: "Edit",
    baseUrl: upstream.url.origin,
    requestPath: "/team/models/gateway/v1beta",
    apiCompat: "gemini_generate_content",
    version: "v1beta",
    defaultModel: "",
    apiKey: "mock-edit-key",
    enabled: true,
  });
  const generation = providers.saveCandidateModel({
    providerId: generator.id,
    modelId: "same",
    capabilities: ["image_generation"],
  });
  const edit = providers.saveCandidateModel({
    providerId: editor.id,
    modelId: "same",
    capabilities: ["image_edit"],
  });
  expect(catalog.list("image_generation").map((item) => item.candidateModelId)).toEqual([generation.id]);
  expect(catalog.list("image_edit").map((item) => item.candidateModelId)).toEqual([edit.id]);
  const profile = images.saveProfile({
    id: images.getSettings().activeProfileId,
    name: "Mixed",
    provider: "openai",
    endpoint: "",
    model: "",
    candidateModelId: generation.id,
    editCandidateModelId: edit.id,
  });
  expect(
    db
      .prepare("SELECT endpoint, model, encrypted_api_key FROM image_generation_profiles WHERE id=?")
      .get(profile.id),
  ).toEqual({ endpoint: "", model: "", encrypted_api_key: "" });
  expect(profile).toMatchObject({ provider: "openai", editProvider: "gemini", supportsImageToImage: true });
  images.activateProfile(profile.id);
  images.setEnabled(true);
  const approvals: ImageGenerationApprovalInput[] = [];
  const gateway = new ImageGenerationMcpGateway({
    store: images,
    authorize: async (request) => {
      approvals.push(request);
    },
    resolveWorkspacePath: () => root,
    resolveGenerationRoot: () => root,
    onArtifactChanged: () => {},
  });
  cleanups.push(() => gateway.close());
  const injection = await gateway.resolveInjection({ threadId: "agent", sessionEnabled: true });
  expect(injection.autoApproveTools).toBe(true);
  expect(injection.promptAppend).toContain("1..3");
  expect(received).toHaveLength(0);
  const context = { threadId: "panel", workspacePath: root, generationRoot: root };
  const direct = await gateway.generate(
    context,
    { prompt: "sample", quality: "low" },
    { profileId: profile.id, profileUpdatedAt: profile.updatedAt },
  );
  expect(direct.artifact).toMatchObject({
    status: "completed",
    provider: "openai",
    profileName: "Generate",
    model: "same",
  });
  expect(received[0]).toMatchObject({
    path: "/images-proxy/v1/images/generations",
    auth: "Bearer mock-generate-key",
    googleKey: null,
  });
  providers.saveProvider({ ...editor, apiKey: "mock-rotated-edit" });
  const remote = injection.codexServer!;
  const api = new URL("/v1/tools/call", remote.url);
  const response = await fetch(api, {
    method: "POST",
    headers: remote.httpHeaders,
    body: JSON.stringify({
      name: "create_image",
      arguments: { prompt: "modify", input_images: ["ref.png"], size: "1K" },
    }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    result: { structuredContent: { status: "completed", provider: "gemini" } },
  });
  expect(approvals.map(({ capability, target }) => ({ capability, target }))).toEqual([
    {
      capability: "image_edit",
      target: {
        profileName: "Edit",
        provider: "gemini",
        apiCompat: "gemini_generate_content",
        endpoint: upstream.url.origin + "/team/models/gateway/v1beta",
        model: "same",
        chatModel: "",
      },
    },
  ]);
  expect(JSON.stringify(approvals)).not.toContain("mock-");
  expect(received[1]).toMatchObject({
    path: "/team/models/gateway/v1beta/models/same:generateContent",
    auth: null,
    googleKey: "mock-rotated-edit",
    body: { contents: [{ parts: [{ inlineData: { data: png } }, { text: "modify" }] }] },
  });
  const directEdit = await gateway.generate(context, {
    prompt: "modify",
    input_images: ["ref.png"],
    size: "1K",
  });
  expect(directEdit.artifact).toMatchObject({ provider: "gemini", profileName: "Edit" });
  expect(received[2]).toEqual(received[1]);
  expect(JSON.stringify(images.listArtifacts("panel"))).not.toContain("mock-");
  providers.saveProvider({ ...editor, enabled: false });
  expect(images.getSettings().profiles.find((item) => item.id === profile.id)?.editCandidateUnavailable).toBe(
    true,
  );
  await expect(gateway.generate(context, { prompt: "modify", input_images: ["ref.png"] })).rejects.toThrow(
    "停用",
  );
  expect(received).toHaveLength(3);
  expect(images.getActiveClientConfig().model).toBe("same");
});

function probeRoute(overrides: Partial<ResolvedMediaCandidate> = {}): ResolvedMediaCandidate {
  return {
    candidateModelId: "probe",
    providerId: "mock",
    providerName: "Mock Provider",
    endpointId: "default",
    endpointName: "Images",
    modelId: "test-image",
    endpoint: "https://images.invalid/custom/gateway",
    apiCompat: "openai_compatible_images",
    apiKey: "mock-private-key",
    capabilities: ["image_generation"],
    ...overrides,
  };
}

test("paid probe checks actual PNG bytes, sends only an embedded sample for edit-only models, and redacts echoed keys", async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), init });
    if (requests.length === 1) return Response.json({ data: [{ b64_json: png }] });
    if (requests.length === 2) return Response.json({ data: [{ b64_json: "bm90LWFuLWltYWdl" }] });
    return Response.json({ error: { message: "wrong token mock-private-key" } }, { status: 403 });
  }) as typeof fetch;
  const signal = new AbortController().signal;
  await testImageCandidate(probeRoute({ capabilities: ["image_edit"] }), signal);
  expect(requests[0]!.url).toBe("https://images.invalid/custom/gateway/images/edits");
  expect(requests[0]!.init?.redirect).toBe("error");
  expect((requests[0]!.init?.body as FormData).get("image[]")).toBeInstanceOf(Blob);
  await expect(testImageCandidate(probeRoute(), signal)).rejects.toThrow("图片");
  await expect(testImageCandidate(probeRoute(), signal)).rejects.toThrow("wrong token [redacted]");
  await expect(testImageCandidate(probeRoute(), AbortSignal.abort())).rejects.toThrow("取消");
  await expect(testImageCandidate(probeRoute({ capabilities: ["tts"] }), signal)).rejects.toThrow();
  await expect(testImageCandidate(probeRoute({ proxyUrl: "invalid-proxy" }), signal)).rejects.toThrow("代理");
  expect(requests).toHaveLength(3);
});

test("a cross-origin 307 never forwards image prompts or credentials", async () => {
  let rejectedDestination = 0;
  const sink = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => {
      rejectedDestination++;
      return Response.json({ data: [{ b64_json: png }] });
    },
  });
  cleanups.push(() => sink.stop(true));
  const redirector = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.redirect(sink.url, 307),
  });
  cleanups.push(() => redirector.stop(true));
  await expect(
    testImageCandidate(probeRoute({ endpoint: redirector.url.origin }), new AbortController().signal),
  ).rejects.toThrow();
  expect(rejectedDestination).toBe(0);
});

test("an interrupted bind rolls back its preference and reuses the prepared candidate at restart", () => {
  const { db, catalog, images } = fixture();
  const legacy = new ImageGenerationStore(db, codec);
  legacy.initialize();
  const prior = legacy.saveProfile(legacyInput);
  legacy.activateProfile(prior.id);
  const interrupted = new ImageGenerationStore(db, codec, {
    resolve: catalog.resolve.bind(catalog),
    migrate: catalog.migrate.bind(catalog),
    markPending: catalog.markPending.bind(catalog),
    markBound: () => {
      throw new Error("Interrupted");
    },
  });
  interrupted.initialize();
  expect(
    interrupted.getSettings().profiles.find((profile) => profile.id === prior.id)?.candidateModelId,
  ).toBeUndefined();
  expect(() => interrupted.getActiveClientConfig()).toThrow("选择图片生成模型");
  const prepared = catalog.list("image_generation")[0]!.candidateModelId;
  images.initialize();
  expect(images.getActiveClientConfig().candidateModelId).toBe(prepared);
  expect(catalog.list("image_generation")).toHaveLength(1);
});

test("an unknown old protocol is pending and repairable, and a late v1 secret restores only its original target", () => {
  const { db, catalog, images } = fixture();
  const legacy = new ImageGenerationStore(db, codec);
  legacy.initialize();
  const broken = legacy.saveProfile(legacyInput);
  legacy.activateProfile(broken.id);
  db.exec("PRAGMA ignore_check_constraints=ON");
  db.prepare("UPDATE image_generation_profiles SET provider='removed_protocol' WHERE id=?").run(broken.id);
  db.exec("PRAGMA ignore_check_constraints=OFF");
  images.initialize();
  const unavailable = images.getSettings().profiles.find((row) => row.id === broken.id)!;
  expect(unavailable.candidateUnavailable).toBe(true);
  expect(() => images.getActiveClientConfig()).toThrow("选择");
  expect(catalog.list("image_generation")).toHaveLength(0);
  const arriving = images.saveProfile(
    { ...legacyInput, name: "V1 Remote", apiKey: "" },
    { fromSync: true, activeSelection: true },
  );
  expect(arriving.candidateUnavailable).toBe(true);
  images.activateProfile(arriving.id, { skipApiKeyCheck: true });
  const synced = images.saveProfile(
    {
      id: arriving.id,
      name: arriving.name,
      provider: arriving.provider,
      endpoint: "",
      model: "",
      apiKey: "mock-remote",
    },
    { fromSync: true },
  );
  expect(synced.endpoint).toBe(legacyInput.endpoint);
  expect(synced.supportsImageToImage).toBe(true);
  expect(synced.hasApiKey).toBe(true);
  expect(images.getActiveClientConfig().endpoint).toBe(legacyInput.endpoint);
  expect(images.getSettings().profiles.find(({ id }) => id === broken.id)?.disconnected).toBe(true);
  expect(images.getLegacyProfileForSync(broken.id)).toBeUndefined();
});

test("repairing or clearing an edit binding neither requires a live generator nor overwrites the generator preference", () => {
  const { images, providers } = fixture();
  images.initialize();
  const generator = providers.saveProvider({
    name: "Generator",
    baseUrl: "https://drawing.invalid/v1",
    apiCompat: "openai_images",
    defaultModel: "",
    apiKey: "mock-generator",
    enabled: true,
  });
  const editor = providers.saveProvider({
    name: "Editor",
    baseUrl: "https://editor.invalid/v1",
    apiCompat: "openai_images",
    defaultModel: "",
    apiKey: "mock-editor",
    enabled: true,
  });
  const draw = providers.saveCandidateModel({
    providerId: generator.id,
    modelId: "draw",
    capabilities: ["image_generation"],
  });
  const edit = providers.saveCandidateModel({
    providerId: editor.id,
    modelId: "edit",
    capabilities: ["image_edit"],
  });
  const original = images.saveProfile({
    id: images.getSettings().activeProfileId,
    name: "Default",
    provider: "openai",
    model: "",
    endpoint: "",
    candidateModelId: draw.id,
    editCandidateModelId: edit.id,
  });
  providers.saveProvider({ ...generator, enabled: false });
  const clear = images.saveProfile({
    id: original.id,
    name: original.name,
    provider: original.provider,
    model: "",
    endpoint: "",
    candidateModelId: draw.id,
  });
  expect(clear).toMatchObject({ candidateModelId: draw.id, candidateUnavailable: true });
  expect(clear.editCandidateModelId).toBeUndefined();
  expect(() => images.saveProfile({ ...clear, editCandidateModelId: draw.id })).toThrow();
  const repaired = images.saveProfile({ ...clear, editCandidateModelId: edit.id });
  expect(repaired).toMatchObject({ candidateModelId: draw.id, editCandidateModelId: edit.id });
  expect(repaired.candidateUnavailable).toBe(true);
});

test("the image MCP sends no data or creates an artifact when its approved edit target changes", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-image-approval-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "ref.png"), Buffer.from(png, "base64"));
  let requests = 0;
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      requests++;
      return Response.json({ data: [{ b64_json: png }] });
    },
  });
  cleanups.push(() => upstream.stop(true));
  const { providers, images } = fixture();
  images.initialize();
  const add = (name: string) => {
    const provider = providers.saveProvider({
      name,
      enabled: true,
      baseUrl: upstream.url.origin,
      requestPath: "/" + name,
      defaultModel: "",
      apiKey: "mock-image-" + name,
      apiCompat: "openai_images",
    });
    return {
      provider,
      model: providers.saveCandidateModel({
        providerId: provider.id,
        modelId: "same-image",
        capabilities: ["image_generation", "image_edit"],
      }),
    };
  };
  const first = add("initial");
  const second = add("replacement");
  const profile = images.saveProfile({
    ...legacyInput,
    id: images.getSettings().activeProfileId,
    name: "photo",
    apiKey: "",
    model: "",
    candidateModelId: first.model.id,
    editCandidateModelId: first.model.id,
  });
  images.activateProfile(profile.id);
  images.saveSettings({ enabled: true, approvalMode: "always_ask" });
  let handleApproval: ((request: ImageGenerationApprovalInput) => Promise<void>) | undefined;
  const gateway = new ImageGenerationMcpGateway({
    store: images,
    authorize: (request) => handleApproval?.(request) ?? Promise.reject(new Error("not approved")),
    resolveWorkspacePath: () => root,
    resolveGenerationRoot: () => root,
    onArtifactChanged: () => {},
  });
  cleanups.push(() => gateway.close());
  const server = (await gateway.resolveInjection({ threadId: "image-thread", sessionEnabled: true }))
    .codexServer;
  if (!server) throw new Error("Expected test MCP listener.");
  const endpoint = new URL("/v1/tools/call", server.url);
  const call = () =>
    fetch(endpoint, {
      method: "POST",
      headers: server.httpHeaders,
      body: JSON.stringify({
        name: "create_image",
        arguments: { prompt: "approval fixture", input_images: ["ref.png"] },
      }),
    });
  handleApproval = async ({ capability, target }) => {
    expect(capability).toBe("image_edit");
    expect(target.endpoint).toBe(upstream.url.origin + "/initial/v1");
    expect(requests).toBe(0);
    // Simulate a settings update while the user is reading the pending card.
    images.saveProfile({
      id: profile.id,
      name: profile.name,
      provider: "openai",
      endpoint: "",
      model: "",
      candidateModelId: first.model.id,
      editCandidateModelId: second.model.id,
    });
  };
  const changed = await call();
  expect(changed.status).toBe(400);
  expect(await changed.json()).toMatchObject({ error: expect.stringContaining("未发送数据") });
  expect(requests).toBe(0);
  expect(images.listArtifacts("image-thread")).toHaveLength(0);

  handleApproval = async () => {
    throw new Error("declined in fixture");
  };
  expect((await call()).status).toBe(400);
  expect(requests).toBe(0);

  handleApproval = async ({ target }) => {
    expect(target.endpoint).toBe(upstream.url.origin + "/replacement/v1");
    // A key rotation does not change the approved endpoint, model or account route.
    providers.saveProvider({ ...second.provider, apiKey: "fixture-key-rotated" });
  };
  expect((await call()).status).toBe(200);
  expect(requests).toBe(1);
  expect(images.listArtifacts("image-thread").map((row) => row.status)).toEqual(["completed"]);

  // The real stdio-to-HTTP/Claude streamable entry uses the same gate, and
  // an MCP cancellation while the approval is open sends nothing upstream.
  const init = await fetch(server.url, { method: "POST", headers: server.httpHeaders, body: JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fixture", version: "1" } },
  }) });
  const session = init.headers.get("mcp-session-id");
  if (!session) throw new Error("Missing MCP session.");
  const post = (body: unknown) => fetch(server.url, { method: "POST",
    headers: { ...server.httpHeaders, "mcp-session-id": session }, body: JSON.stringify(body) });
  const entered = Promise.withResolvers<void>();
  handleApproval = async ({ signal }) => {
    if (!signal) throw new Error("Missing approval cancellation path.");
    entered.resolve();
    await new Promise<void>((resolve) => { signal.addEventListener("abort", () => resolve(), { once: true }); });
    signal.throwIfAborted();
  };
  const cancelledCall = post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {
    name: "create_image", arguments: { prompt: "cancel fixture", input_images: ["ref.png"] },
  } });
  await entered.promise;
  const cancel = await post({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } });
  expect(cancel.status).toBe(202);
  const cancelled = await cancelledCall;
  expect(cancelled.status).toBe(202);
  expect(await cancelled.text()).toBe("");
  expect(requests).toBe(1);

  images.setApprovalMode("always_allow");
  handleApproval = undefined;
  expect((await call()).status).toBe(200);
  expect(requests).toBe(2);
});

test("archives previous drawing bindings without reopening migrated credentials or removing images", () => {
  const { db, images, catalog, providers } = fixture();
  const legacy = new ImageGenerationStore(db, codec);
  legacy.initialize();
  const previous = legacy.saveProfile(legacyInput);
  const current = legacy.saveProfile({
    ...legacyInput,
    name: "Current drawing",
    model: "current-image",
  });
  legacy.activateProfile(current.id);
  legacy.setEnabled(true);
  const artifact = legacy.createArtifact({
    config: legacy.getActiveClientConfig(),
    threadId: "history",
    prompt: "existing drawing",
    parameters: {},
    workspacePath: "/tmp",
    generationRoot: "/tmp",
  });
  legacy.completeArtifact(artifact.id, []);

  const provider = providers.saveProvider({
    name: "Previous generator",
    baseUrl: "https://archived.invalid/v1",
    apiCompat: "openai_images",
    defaultModel: "",
    apiKey: "fixture-only",
    enabled: true,
  });
  const previousCandidate = providers.saveCandidateModel({
    providerId: provider.id,
    modelId: "old-linked",
    capabilities: ["image_generation", "image_edit"],
  }).id;
  const key = db.prepare("SELECT encrypted_api_key FROM image_generation_profiles WHERE id = ?").get(previous.id);
  db.prepare("UPDATE image_generation_profiles SET candidate_model_id = ?, edit_candidate_model_id = ? WHERE id = ?")
    .run(previousCandidate, previousCandidate, previous.id);
  images.initialize();
  const settings = images.getSettings();
  const previousBound = settings.profiles.find((profile) => profile.id === previous.id)!;
  const activeBound = settings.profiles.find((profile) => profile.id === current.id)!;
  const activeCandidate = activeBound.candidateModelId!;
  const unlink = (profile: typeof activeBound, updatedAt = profile.updatedAt) =>
    images.saveProfile({
      id: profile.id,
      name: profile.name,
      provider: profile.provider,
      endpoint: "",
      model: "",
      disconnect: true,
      candidateModelId: profile.candidateModelId!,
      expectedUpdatedAt: updatedAt,
    });

  expect(mediaBindings(db, previousCandidate)).toEqual([]);
  expect(previousBound).toMatchObject({ id: previous.id, disconnected: true });
  expect(previousBound.candidateModelId).toBeUndefined();
  expect(previousBound.editCandidateModelId).toBeUndefined();
  expect(() => unlink(previousBound, "stale")).toThrow("当前选用");
  expect(() => unlink(activeBound, "stale")).toThrow("绑定已改变");
  providers.deleteCandidateModel(previousCandidate);
  expect(providers.getCandidateModel(previousCandidate)).toBeUndefined();
  expect(db.prepare("SELECT encrypted_api_key FROM image_generation_profiles WHERE id = ?").get(previous.id))
    .toEqual(key);
  expect(images.getSettings()).toMatchObject({ activeProfileId: current.id, enabled: true });
  expect(images.getActiveClientConfig().candidateModelId).toBe(activeCandidate);
  images.setEnabled(false);
  expect(mediaBindings(db, activeCandidate)).toEqual(["创意绘画 · Current drawing", "图片编辑 · Current drawing"]);
  images.setEnabled(true);

  const active = unlink(activeBound);
  expect(active).toMatchObject({ id: current.id, disconnected: true });
  expect(active.candidateModelId).toBeUndefined();
  expect(active.editCandidateModelId).toBeUndefined();
  expect(mediaBindings(db, activeCandidate)).toEqual([]);
  expect(images.getSettings()).toMatchObject({ activeProfileId: current.id, enabled: false });
  expect(() => images.setEnabled(true, { skipApiKeyCheck: true })).toThrow("重新选择");
  expect(images.getArtifact(artifact.id)).toMatchObject({ model: "current-image", status: "completed" });
  expect(images.getLegacyProfileForSync(previous.id)).toBeUndefined();

  // An older device can still send v1 preferences and its secret packet; it cannot restore the binding.
  expect(images.saveProfile({ ...legacyInput, id: previous.id }, { fromSync: true }).disconnected).toBe(true);
  images.initialize();
  expect(images.getSettings().profiles.find(({ id }) => id === previous.id)?.disconnected).toBe(true);
  expect(catalog.list("image_generation")).toHaveLength(1);

  images.saveProfile({
    id: current.id,
    name: current.name,
    provider: current.provider,
    endpoint: "",
    model: "",
    candidateModelId: activeCandidate,
  });
  expect(images.getSettings().enabled).toBe(false);
  images.setEnabled(true);
  expect(images.getActiveClientConfig().candidateModelId).toBe(activeCandidate);
  expect(() => images.getActiveClientConfig("image_edit")).toThrow("选择图片编辑模型");
});

test("accepts an explicit synced drawing unlink within a catalog transaction", () => {
  const { db, providers, images } = fixture();
  images.initialize();
  const id = "00000000-0000-4000-8000-000000000100";
  const input = {
    id,
    name: "Detached on the other device",
    provider: "openai" as const,
    endpoint: "",
    model: "",
    disconnect: true,
  };
  providers.runInTransaction(() => {
    expect(images.saveProfile(input, { fromSync: true }).disconnected).toBe(true);
  });
  expect(
    db.prepare("SELECT candidate_detached FROM image_generation_profiles WHERE id=?").get(id),
  ).toMatchObject({ candidate_detached: 1 });
  const login = images.selectSource({ source: "chatgpt_login" });
  expect(() => images.saveProfile({ ...input, id: login.activeProfileId }, { fromSync: true })).toThrow(
    "登录配置",
  );
});
