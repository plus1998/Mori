import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type ImageGenerationSecretCodec, ImageGenerationStore } from "../src/main/image-generation-store";

const temporaryDirectories: string[] = [];
const openDatabases: Database[] = [];

afterEach(async () => {
  for (const database of openDatabases.splice(0)) {
    try {
      database.close();
    } catch {
      // Ignore already-closed handles on Windows.
    }
  }
  for (const directory of temporaryDirectories.splice(0)) {
    try {
      await fs.rm(directory, { recursive: true, force: true });
    } catch {
      // Windows may keep the sqlite file locked briefly after close.
    }
  }
});

const codec: ImageGenerationSecretCodec = {
  isAvailable: () => true,
  encrypt: (value) => `encrypted:${Buffer.from(value).toString("base64")}`,
  decrypt: (value) => Buffer.from(value.slice("encrypted:".length), "base64").toString(),
};

async function createStore() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "eco-image-store-"));
  temporaryDirectories.push(directory);
  const database = new Database(path.join(directory, "settings.sqlite"));
  openDatabases.push(database);
  const store = new ImageGenerationStore(database as never, codec);
  store.initialize();
  return store;
}

test("new OpenAI image profiles use gpt-image-2", async () => {
  const store = await createStore();
  expect(store.getSettings().profiles[0]?.model).toBe("gpt-image-2");
  expect(store.getSettings().profiles[0]?.supportsImageToImage).toBe(true);
});

test("source selection creates Login without a user profile and reuses it across switches and restart", async () => {
  const store = await createStore();
  const apiId = store.getSettings().activeProfileId;
  const web = store.selectSource({ source: "chatgpt_login" });
  const webId = web.activeProfileId;
  expect(store.getActiveClientConfig()).toMatchObject({
    provider: "chatgpt_web",
    model: "",
    chatModel: "gpt-5.5",
    apiKey: "",
  });
  expect(store.setEnabled(true).enabled).toBe(true);
  store.selectSource({ source: "chatgpt_login", route: "codex" });
  expect(store.getActiveClientConfig()).toMatchObject({ provider: "codex", chatModel: "gpt-6.1-terra" });
  store.selectSource({ source: "chatgpt_login", route: "chatgpt_web" });
  expect(store.getSettings().activeProfileId).toBe(webId);
  store.initialize();
  expect(store.getSettings().activeProfileId).toBe(webId);
  const api = store.selectSource({ source: "api" });
  expect(api.activeProfileId).toBe(apiId);
  expect(api.enabled).toBe(false);
  expect(() => store.getActiveClientConfig()).toThrow("API Key");
  expect(store.selectSource({ source: "chatgpt_login" }).activeProfileId).toBe(webId);
  expect(store.getSettings().profiles).toHaveLength(3);
  expect(store.listProfileSecrets()).toEqual([]);
});

test("switching sources restores the last selected API profile without dropping its enabled state or key", async () => {
  const store = await createStore();
  const api = store.saveProfile({
    name: "My API",
    provider: "openai_compatible",
    endpoint: "https://example.com/v1",
    model: "custom-image",
    apiKey: "api-secret",
  });
  store.activateProfile(api.id);
  store.setEnabled(true);
  store.selectSource({ source: "chatgpt_login", route: "codex" });
  store.initialize();
  const restored = store.selectSource({ source: "api" });
  expect(restored.activeProfileId).toBe(api.id);
  expect(restored.enabled).toBe(true);
  expect(store.getActiveClientConfig()).toMatchObject({
    provider: "openai_compatible",
    apiKey: "api-secret",
    model: "custom-image",
  });
});

test("source selection preserves a legacy Login route and its image editing setting", async () => {
  const store = await createStore();
  const legacy = store.saveProfile({
    name: "My existing paid pool",
    provider: "codex",
    endpoint: "https://chatgpt.com/backend-api/codex",
    model: "gpt-image-2.6-flare",
    supportsImageToImage: false,
  });
  store.activateProfile(legacy.id);
  expect(store.selectSource({ source: "chatgpt_login" }).activeProfileId).toBe(legacy.id);
  store.selectSource({ source: "api" });
  store.selectSource({ source: "chatgpt_login" });
  expect(store.getActiveClientConfig()).toMatchObject({
    profileId: legacy.id,
    provider: "codex",
    supportsImageToImage: false,
  });
  expect(store.getSettings().profiles).toHaveLength(2);
});

test("managed Login names do not overwrite API profiles; invalid sources leave settings intact", async () => {
  const store = await createStore();
  store.saveProfile({
    name: "ChatGPT Login · Web",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-image-2",
    apiKey: "keep-me",
  });
  store.selectSource({ source: "chatgpt_login" });
  expect(store.getActiveClientConfig().profileName).toBe("ChatGPT Login · Web (2)");
  expect(store.listProfileSecrets()[0]?.apiKey).toBe("keep-me");
  const before = store.getSettings();
  expect(() => store.selectSource({ source: "invalid" as never })).toThrow("来源无效");
  expect(() => store.selectSource({ source: "chatgpt_login", route: "invalid" as never })).toThrow(
    "方式无效",
  );
  expect(store.getSettings()).toEqual(before);
});

test("Codex login profiles activate without a key and reject custom credential destinations", async () => {
  const store = await createStore();
  const profile = store.saveProfile({
    name: "Codex 账号池",
    provider: "codex",
    endpoint: "https://chatgpt.com/backend-api/codex",
    model: "gpt-image-2.6-flare",
  });
  expect(profile.hasApiKey).toBe(false);
  store.activateProfile(profile.id);
  expect(store.setEnabled(true).enabled).toBe(true);
  expect(store.getActiveClientConfig()).toMatchObject({ provider: "codex", apiKey: "" });
  expect(() =>
    store.saveProfile({
      name: "unsafe",
      provider: "codex",
      endpoint: "https://example.com",
      model: "gpt-image-2.6-flare",
    }),
  ).toThrow("固定地址");
  expect(() =>
    store.saveProfile({ name: "wrong model", provider: "codex", endpoint: "", model: "other" }),
  ).toThrow("不支持图片模型");
});

test("Codex image models are restricted to the three documented Codex image models", async () => {
  const store = await createStore();
  for (const model of ["gpt-image-2", "gpt-image-1", "other"]) {
    expect(() =>
      store.saveProfile({ name: `Codex ${model}`, provider: "codex", endpoint: "", model }),
    ).toThrow("不支持图片模型");
  }
  const sunburst = store.saveProfile({
    name: "Codex sunburst",
    provider: "codex",
    endpoint: "",
    model: "gpt-image-2.5-sunburst",
  });
  expect(sunburst.model).toBe("gpt-image-2.5-sunburst");
});

test("login chat models use route defaults and accept models from an evolving catalog", async () => {
  const store = await createStore();
  const codex = store.saveProfile({ name: "Codex chat", provider: "codex", endpoint: "", model: "gpt-image-2.6-flare" });
  expect(codex.chatModel).toBe("gpt-6.1-terra");
  expect(() =>
    store.saveProfile({
      id: codex.id,
      name: "Codex chat",
      provider: "codex",
      endpoint: "",
      model: "gpt-image-2.6-flare",
      chatModel: "invalid model",
    }),
  ).toThrow("对话模型不能包含空白字符");
  expect(store.saveProfile({
    id: codex.id,
    name: codex.name,
    provider: "codex",
    endpoint: "",
    model: codex.model,
    chatModel: "future-catalog-model",
  }).chatModel).toBe("future-catalog-model");
  const web = store.saveProfile({ name: "Web chat", provider: "chatgpt_web", endpoint: "", model: "" });
  expect(web.chatModel).toBe("gpt-5.5");
  const selected = store.saveProfile({
    id: web.id,
    name: "Web chat",
    provider: "chatgpt_web",
    endpoint: "",
    model: "",
    chatModel: "gpt-6-luna",
  });
  expect(selected.chatModel).toBe("gpt-6-luna");
  store.initialize();
  expect(store.getSettings().profiles.find((profile) => profile.id === web.id)?.chatModel).toBe("gpt-6-luna");
  expect(() =>
    store.saveProfile({ id: web.id, name: "Web chat", provider: "chatgpt_web", endpoint: "", model: "", chatModel: "invalid model" }),
  ).toThrow("对话模型不能包含空白字符");
});

test("API profiles store no chat model and Web profiles store no image model", async () => {
  const store = await createStore();
  const api = store.saveProfile({
    name: "API chat",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-image-2",
    apiKey: "key",
    chatModel: "gpt-5.5",
  });
  expect(api.chatModel).toBe("");
  const web = store.saveProfile({
    name: "Web image",
    provider: "chatgpt_web",
    endpoint: "",
    model: "gpt-image-2.6-flare",
  });
  expect(web.model).toBe("");
});

test("legacy Codex rows with the API image model migrate to the Codex defaults on initialize", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "eco-image-store-codex-migrate-"));
  temporaryDirectories.push(directory);
  const database = new Database(path.join(directory, "settings.sqlite"));
  openDatabases.push(database);
  const store = new ImageGenerationStore(database as never, codec);
  store.initialize();
  const codex = store.saveProfile({ name: "Legacy Codex", provider: "codex", endpoint: "", model: "gpt-image-2.6-flare" });
  database
    .prepare("UPDATE image_generation_profiles SET model = 'gpt-image-2', chat_model = '' WHERE id = ?")
    .run(codex.id);
  const migrated = new ImageGenerationStore(database as never, codec);
  migrated.initialize();
  expect(migrated.getSettings().profiles.find((profile) => profile.id === codex.id)).toMatchObject({
    model: "gpt-image-2.6-flare",
    chatModel: "gpt-6.1-terra",
  });
});

test("initialization preserves saved chat models outside the former fixed list", () => {
  const database = new Database(":memory:");
  openDatabases.push(database);
  const store = new ImageGenerationStore(database as never, codec);
  store.initialize();
  const profile = store.saveProfile({ name: "Codex", provider: "codex", endpoint: "", model: "gpt-image-2.6-flare" });
  store.activateProfile(profile.id);
  database.prepare("UPDATE image_generation_profiles SET chat_model = 'unknown-model' WHERE id = ?").run(profile.id);
  store.initialize();
  expect(store.getSettings().profiles.find((item) => item.id === profile.id)?.chatModel).toBe("unknown-model");
  expect(store.getActiveClientConfig().chatModel).toBe("unknown-model");
});

test("web image profiles use login credentials, default edits on, and respect explicit disabling", async () => {
  const store = await createStore();
  const profile = store.saveProfile({
    name: "Free",
    provider: "chatgpt_web",
    endpoint: "",
    model: "gpt-image-2",
  });
  expect(profile).toMatchObject({
    hasApiKey: false,
    supportsImageToImage: true,
    endpoint: "https://chatgpt.com/backend-api",
  });
  store.activateProfile(profile.id);
  store.setEnabled(true);
  expect(store.getActiveClientConfig()).toMatchObject({ provider: "chatgpt_web", apiKey: "" });
  store.saveProfile({
    id: profile.id,
    name: "Free",
    provider: "chatgpt_web",
    endpoint: "",
    model: "gpt-image-2",
    supportsImageToImage: false,
  });
  expect(store.getActiveClientConfig().supportsImageToImage).toBe(false);
});

test("legacy provider CHECK migration preserves active profile, encrypted key, and foreign keys", () => {
  const database = new Database(":memory:");
  openDatabases.push(database);
  database.exec(`CREATE TABLE image_generation_profiles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    provider TEXT NOT NULL CHECK(provider IN ('openai', 'gemini', 'openai_compatible')),
    endpoint TEXT NOT NULL, model TEXT NOT NULL, supports_image_to_image INTEGER NOT NULL DEFAULT 0,
    encrypted_api_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE image_generation_settings (singleton INTEGER PRIMARY KEY, enabled INTEGER NOT NULL,
    active_profile_id TEXT NOT NULL REFERENCES image_generation_profiles(id), updated_at TEXT NOT NULL);`);
  const id = "00000000-0000-4000-8000-000000000003";
  database
    .prepare(
      "INSERT INTO image_generation_profiles VALUES (?, 'Existing', 'openai', 'https://api.openai.com/v1', 'gpt-image-2', 1, ?, 'created', 'updated')",
    )
    .run(id, codec.encrypt("secret"));
  database.prepare("INSERT INTO image_generation_settings VALUES (1, 1, ?, 'updated')").run(id);
  const store = new ImageGenerationStore(database as never, codec);
  store.initialize();
  expect(store.getActiveClientConfig()).toMatchObject({
    profileId: id,
    apiKey: "secret",
    supportsImageToImage: true,
  });
  const profile = store.saveProfile({ name: "Codex", provider: "codex", endpoint: "", model: "gpt-image-2.6-flare" });
  store.activateProfile(profile.id);
  const web = store.saveProfile({
    name: "Free",
    provider: "chatgpt_web",
    endpoint: "",
    model: "gpt-image-2",
  });
  expect(web.provider).toBe("chatgpt_web");
  expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  store.initialize();
  expect(store.getSettings().activeProfileId).toBe(profile.id);
});

test("the built-in legacy OpenAI profile is migrated without changing custom profiles", async () => {
  const store = await createStore();
  const builtIn = store.getSettings().profiles[0]!;
  store.saveProfile({
    id: builtIn.id,
    name: builtIn.name,
    provider: builtIn.provider,
    endpoint: builtIn.endpoint,
    model: "gpt-image-1",
    supportsImageToImage: builtIn.supportsImageToImage,
  });
  const custom = store.saveProfile({
    name: "Custom legacy model",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-image-1",
    supportsImageToImage: false,
  });

  store.initialize();

  expect(store.getSettings().profiles.find((profile) => profile.id === builtIn.id)?.model).toBe(
    "gpt-image-2",
  );
  expect(store.getSettings().profiles.find((profile) => profile.id === custom.id)?.model).toBe("gpt-image-1");
  expect(store.getSettings().profiles.find((profile) => profile.id === custom.id)?.supportsImageToImage).toBe(
    false,
  );
});

test("image generation profiles keep one active config and do not expose API keys", async () => {
  const store = await createStore();
  const initial = store.getSettings();
  const defaultProfile = initial.profiles[0]!;
  store.saveProfile({
    id: defaultProfile.id,
    name: "OpenAI primary",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-image-1",
    supportsImageToImage: true,
    apiKey: "secret-openai",
  });
  const gemini = store.saveProfile({
    name: "Gemini",
    provider: "gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash-image",
    supportsImageToImage: true,
    apiKey: "secret-gemini",
  });

  store.activateProfile(gemini.id);
  store.setEnabled(true);
  const snapshot = store.getSettings();
  expect(snapshot.activeProfileId).toBe(gemini.id);
  expect(snapshot.profiles.every((profile) => profile.hasApiKey)).toBe(true);
  expect(JSON.stringify(snapshot)).not.toContain("secret-");
  expect(store.getActiveClientConfig()).toMatchObject({
    profileId: gemini.id,
    provider: "gemini",
    model: "gemini-2.5-flash-image",
    apiKey: "secret-gemini",
    supportsImageToImage: true,
  });
});

test("openai_compatible profiles default image-to-image off; OpenAI/Gemini default on", async () => {
  const store = await createStore();
  const compatible = store.saveProfile({
    name: "Local compatible",
    provider: "openai_compatible",
    endpoint: "http://example.com/v1",
    model: "image-model",
    apiKey: "key",
  });
  const openai = store.saveProfile({
    name: "Official OpenAI",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-image-2",
    apiKey: "key",
  });
  expect(compatible.supportsImageToImage).toBe(false);
  expect(openai.supportsImageToImage).toBe(true);
});

test("cloud sync can activate and enable a profile before API key arrives", async () => {
  const store = await createStore();
  const cloudId = "5605e042-97a3-41f1-ac97-8e3c22acf688";
  store.saveProfile({
    id: cloudId,
    name: "GPT-image-2",
    provider: "openai",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-image-1",
    supportsImageToImage: true,
  });
  expect(() => store.setEnabled(true)).toThrow("尚未配置 API Key");
  store.activateProfile(cloudId, { skipApiKeyCheck: true });
  store.setEnabled(true, { skipApiKeyCheck: true });
  expect(store.getSettings()).toMatchObject({
    enabled: true,
    activeProfileId: cloudId,
  });
});

test("image generation artifacts preserve tool id, parameters, success, and failure", async () => {
  const store = await createStore();
  const profile = store.getSettings().profiles[0]!;
  store.saveProfile({
    id: profile.id,
    name: profile.name,
    provider: "openai",
    endpoint: profile.endpoint,
    model: profile.model,
    supportsImageToImage: true,
    apiKey: "key",
  });
  const config = store.getActiveClientConfig();
  const running = store.createArtifact({
    threadId: "thread-1",
    toolUseId: "tool-1",
    prompt: "Draw a precise red square",
    parameters: { size: "1024x1024", count: 1 },
    config,
    workspacePath: "/workspace",
    generationRoot: "/workspace/worktree",
  });
  expect(running).toMatchObject({
    status: "running",
    toolUseId: "tool-1",
    parameters: { size: "1024x1024", count: 1 },
  });

  const completed = store.completeArtifact(running.id, [
    {
      absolutePath: "/workspace/worktree/.eco/generated-images/thread-1/a.png",
      relativePath: ".eco/generated-images/thread-1/a.png",
      mimeType: "image/png",
      bytes: 12,
    },
  ]);
  expect(completed.status).toBe("completed");
  expect(completed.images).toHaveLength(1);

  const failedArtifact = store.createArtifact({
    threadId: "thread-1",
    prompt: "Second image",
    parameters: {},
    config,
    workspacePath: "/workspace",
    generationRoot: "/workspace",
  });
  const failed = store.failArtifact(failedArtifact.id, "rate_limited", "quota exceeded");
  expect(failed).toMatchObject({
    status: "failed",
    errorCode: "rate_limited",
    errorMessage: "quota exceeded",
  });
  expect(store.listArtifacts("thread-1")).toHaveLength(2);
});

test("OpenAI-compatible profiles accept HTTP endpoints", async () => {
  const store = await createStore();
  const profile = store.saveProfile({
    name: "Local compatible",
    provider: "openai_compatible",
    endpoint: "http://example.com/v1",
    model: "image-model",
    apiKey: "key",
  });
  expect(profile.endpoint).toBe("http://example.com/v1");
  expect(profile.supportsImageToImage).toBe(false);
});

test("legacy databases without supports_image_to_image migrate to false", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "eco-image-store-legacy-"));
  temporaryDirectories.push(directory);
  const seed = new Database(path.join(directory, "settings.sqlite"));
  seed.exec(`
    CREATE TABLE image_generation_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      provider TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      model TEXT NOT NULL,
      encrypted_api_key TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE image_generation_settings (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
      active_profile_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const now = new Date().toISOString();
  seed
    .prepare(
      `INSERT INTO image_generation_profiles
     (id, name, provider, endpoint, model, encrypted_api_key, created_at, updated_at)
     VALUES (?, ?, 'openai', 'https://api.openai.com/v1', 'gpt-image-2', '', ?, ?)`,
    )
    .run("00000000-0000-4000-8000-000000000002", "Legacy", now, now);
  seed
    .prepare(
      `INSERT INTO image_generation_settings (singleton, enabled, active_profile_id, updated_at)
     VALUES (1, 0, ?, ?)`,
    )
    .run("00000000-0000-4000-8000-000000000002", now);
  seed.close();

  const database = new Database(path.join(directory, "settings.sqlite"));
  openDatabases.push(database);
  const store = new ImageGenerationStore(database as never, codec);
  store.initialize();
  expect(store.getSettings().profiles[0]?.supportsImageToImage).toBe(false);
  expect(store.getSettings().approvalMode).toBe("always_ask");
});

test("persists approvalMode across store restarts and rejects invalid values", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "eco-image-store-approval-"));
  temporaryDirectories.push(directory);
  const dbPath = path.join(directory, "settings.sqlite");
  const db1 = new Database(dbPath);
  openDatabases.push(db1);
  const store1 = new ImageGenerationStore(db1 as never, codec);
  store1.initialize();
  expect(store1.getSettings().approvalMode).toBe("always_ask");

  const updated = store1.saveSettings({ approvalMode: "always_allow" });
  expect(updated.approvalMode).toBe("always_allow");
  expect(updated.enabled).toBe(false);

  expect(() => store1.setApprovalMode("invalid" as never)).toThrow("创意绘画审批模式无效");
  expect(() => store1.saveSettings({})).toThrow("创意绘画设置无效");

  const db2 = new Database(dbPath);
  openDatabases.push(db2);
  const store2 = new ImageGenerationStore(db2 as never, codec);
  store2.initialize();
  expect(store2.getSettings().approvalMode).toBe("always_allow");

  expect(store2.setApprovalMode("always_ask").approvalMode).toBe("always_ask");
});
