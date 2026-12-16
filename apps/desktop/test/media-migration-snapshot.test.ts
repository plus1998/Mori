import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import {
  captureMediaMigrationSnapshot,
  restoreMediaMigrationSnapshot,
  sealMediaMigrationSnapshot,
} from "../src/main/media-migration-snapshot";
import { ProviderStore } from "../src/main/provider-store";
import { createTestProviderSecretCodec, testProviderCodec as codec } from "./helpers/provider-secret-codec";

const locked = { ...codec, isAvailable: () => false };
const confirmation = { version: 1, confirm: true } as const;

function legacy() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE provider_configs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL,
      api_key TEXT NOT NULL, upstream_proxy_url TEXT NOT NULL,
      default_model TEXT NOT NULL, enabled INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO provider_configs VALUES ('saved', 'Saved', 'https://api.test', 'old-provider-fixture',
      'http://fixture-user:fixture-password@proxy.test:1000', 'alpha', 1, '', '');
    CREATE TABLE asr_settings (key TEXT PRIMARY KEY, value_json TEXT);
    INSERT INTO asr_settings VALUES ('snapshot', '{"device":"local-only-microphone"}');
    CREATE TABLE asr_profiles (id TEXT PRIMARY KEY, system_prompt TEXT, encrypted_api_key TEXT);
    INSERT INTO asr_profiles VALUES ('a', 'transcribe this', 'asr-ciphertext');
    CREATE TABLE asr_global_settings (singleton INTEGER PRIMARY KEY, active_profile_id TEXT REFERENCES asr_profiles(id));
    INSERT INTO asr_global_settings VALUES (1, 'a');
    CREATE TABLE tts_profiles (id TEXT PRIMARY KEY, encrypted_api_key TEXT);
    INSERT INTO tts_profiles VALUES ('speech', 'tts-ciphertext'), ('reader', 'reader-ciphertext');
    CREATE TABLE tts_settings (singleton INTEGER PRIMARY KEY, active_profile_id TEXT REFERENCES tts_profiles(id), enabled INTEGER);
    INSERT INTO tts_settings VALUES (1, 'speech', 0);
    CREATE TABLE tts_read_aloud_settings (singleton INTEGER PRIMARY KEY, profile_id TEXT REFERENCES tts_profiles(id), voice TEXT, style TEXT);
    INSERT INTO tts_read_aloud_settings VALUES (1, 'reader', 'Kore', 'read softly');
    CREATE TABLE image_generation_profiles (id TEXT PRIMARY KEY, supports_image_to_image INTEGER);
    INSERT INTO image_generation_profiles VALUES ('draw', 1);
    CREATE TABLE image_generation_settings (singleton INTEGER PRIMARY KEY, active_profile_id TEXT REFERENCES image_generation_profiles(id), approval_mode TEXT);
    INSERT INTO image_generation_settings VALUES (1, 'draw', 'always_ask');
    CREATE TABLE image_generation_artifacts (id TEXT PRIMARY KEY, prompt TEXT);
    INSERT INTO image_generation_artifacts VALUES ('pre', 'original history');
  `);
  return db;
}

function migrate(db: DatabaseSync) {
  expect(captureMediaMigrationSnapshot(db, codec)).toBe(true);
  const store = new ProviderStore(db, codec);
  store.initialize();
  const created = store.saveProvider({
    name: "Migrated",
    enabled: true,
    apiKey: "new-key",
    baseUrl: "https://migration.test",
    defaultModel: "",
  });
  store.saveCandidateModel({
    providerId: created.id,
    modelId: "voice",
    endpointId: "protocol:openai_audio_speech",
  });
  db.exec(`
    ALTER TABLE asr_profiles ADD COLUMN candidate_model_id TEXT;
    UPDATE asr_profiles SET candidate_model_id='candidate', system_prompt='changed during migration';
    ALTER TABLE image_generation_profiles ADD COLUMN edit_candidate_model_id TEXT;
    UPDATE image_generation_profiles SET edit_candidate_model_id='edit-id', supports_image_to_image=0;
    ALTER TABLE tts_read_aloud_settings ADD COLUMN candidate_model_id TEXT;
    UPDATE tts_read_aloud_settings SET candidate_model_id='voice-id', voice='new voice', style='new style';
    UPDATE tts_settings SET enabled=1, active_profile_id='reader';
    UPDATE image_generation_settings SET approval_mode='always_allow';
    CREATE TABLE media_candidate_migrations (feature TEXT, profile_id TEXT, status TEXT, PRIMARY KEY(feature, profile_id));
    INSERT INTO media_candidate_migrations VALUES ('tts','reader','bound');
  `);
  return store;
}

test("empty install needs no credentials; populated install blocks on unprotected, locked or unreadable storage", () => {
  const empty = new DatabaseSync(":memory:");
  const db = legacy();
  try {
    expect(captureMediaMigrationSnapshot(empty, locked)).toBe(true);
    expect(sealMediaMigrationSnapshot(empty, locked)).toBe(true);
    expect(captureMediaMigrationSnapshot(db, locked)).toBe(false);
    expect(
      captureMediaMigrationSnapshot(db, {
        isAvailable: () => true,
        encrypt: (value) => "plain:v1:" + value,
        decrypt: (value) => value.slice(9),
      }),
    ).toBe(false);
    expect(captureMediaMigrationSnapshot(db, codec)).toBe(true);
    expect(captureMediaMigrationSnapshot(db, createTestProviderSecretCodec())).toBe(false);
    const snapshot = JSON.stringify(db.prepare("SELECT * FROM media_migration_snapshots").get());
    for (const privateData of [
      "old-provider-fixture",
      "fixture-password",
      "local-only-microphone",
      "transcribe this",
      "asr-ciphertext",
      "read softly",
    ])
      expect(snapshot).not.toContain(privateData);
    expect(() => restoreMediaMigrationSnapshot(db, codec, confirmation)).toThrow("无法安全恢复");
  } finally {
    empty.close();
    db.close();
  }
});

test("interrupted capture resumes once, explicit restoration preserves activations and histories without plaintext", () => {
  const db = legacy();
  try {
    const store = migrate(db);
    const stored = db.prepare("SELECT encrypted_snapshot FROM media_migration_snapshots").get();
    expect(captureMediaMigrationSnapshot(db, codec)).toBe(true);
    expect(db.prepare("SELECT encrypted_snapshot FROM media_migration_snapshots").get()).toEqual(stored);
    expect(sealMediaMigrationSnapshot(db, codec)).toBe(true);
    db.exec("INSERT INTO image_generation_artifacts VALUES ('post', 'new history')");
    expect(() => restoreMediaMigrationSnapshot(db, codec, { version: 2, confirm: true } as never)).toThrow(
      "确认",
    );
    expect(() => restoreMediaMigrationSnapshot(db, createTestProviderSecretCodec(), confirmation)).toThrow(
      "无法安全恢复",
    );
    restoreMediaMigrationSnapshot(db, codec, confirmation);
    expect(store.listProviders().map((p) => p.id)).toEqual(["saved"]);
    expect(store.getProviderWithSecret("saved")).toMatchObject({
      apiKey: "old-provider-fixture",
      upstreamProxyUrl: "http://fixture-user:fixture-password@proxy.test:1000",
    });
    const row = db.prepare("SELECT * FROM provider_configs WHERE id='saved'").get();
    expect(row?.api_key).toBe("");
    expect(JSON.stringify(row)).not.toContain("old-provider-fixture");
    expect(JSON.stringify(row)).not.toContain("fixture-password");
    expect(db.prepare("SELECT * FROM asr_profiles").get()).toMatchObject({
      candidate_model_id: null,
      system_prompt: "transcribe this",
      encrypted_api_key: "asr-ciphertext",
    });
    expect(db.prepare("SELECT * FROM tts_read_aloud_settings").get()).toMatchObject({
      candidate_model_id: null,
      voice: "Kore",
      style: "read softly",
      profile_id: "reader",
    });
    expect(db.prepare("SELECT * FROM tts_settings").get()).toMatchObject({
      enabled: 0,
      active_profile_id: "speech",
    });
    expect(db.prepare("SELECT * FROM image_generation_profiles").get()).toMatchObject({
      edit_candidate_model_id: null,
      supports_image_to_image: 1,
    });
    expect(db.prepare("SELECT * FROM image_generation_settings").get()?.approval_mode).toBe("always_ask");
    expect(db.prepare("SELECT * FROM image_generation_artifacts").all()).toHaveLength(2);
    expect(db.prepare("SELECT * FROM media_candidate_migrations").all()).toHaveLength(0);
    expect(captureMediaMigrationSnapshot(db, codec)).toBe(false);
    expect(() => restoreMediaMigrationSnapshot(db, codec, confirmation)).toThrow();
  } finally {
    db.close();
  }
});

test("a later edit or new profile invalidates restoration, even after re-sealing on restart", () => {
  for (const change of [
    "UPDATE tts_settings SET enabled=0",
    "INSERT INTO asr_profiles (id) VALUES ('later')",
    "DELETE FROM media_candidate_migrations",
  ]) {
    const db = legacy();
    try {
      migrate(db);
      expect(sealMediaMigrationSnapshot(db, codec)).toBe(true);
      db.exec(change);
      expect(captureMediaMigrationSnapshot(db, codec)).toBe(true);
      expect(sealMediaMigrationSnapshot(db, codec)).toBe(true);
      expect(() => restoreMediaMigrationSnapshot(db, codec, confirmation)).toThrow("不能直接覆盖");
      expect(db.prepare("SELECT * FROM provider_configs").all()).toHaveLength(2);
    } finally {
      db.close();
    }
  }
});

test("restore transaction rolls back earlier writes if a later row fails", () => {
  const db = legacy();
  try {
    migrate(db);
    expect(sealMediaMigrationSnapshot(db, codec)).toBe(true);
    db.exec(
      `CREATE TRIGGER block_restore BEFORE UPDATE ON tts_settings BEGIN SELECT RAISE(ABORT, 'blocked'); END;`,
    );
    expect(() => restoreMediaMigrationSnapshot(db, codec, confirmation)).toThrow();
    expect(db.prepare("SELECT * FROM provider_configs").all()).toHaveLength(2);
    expect(db.prepare("SELECT * FROM media_candidate_migrations").all()).toHaveLength(1);
    expect(db.prepare("SELECT candidate_model_id FROM asr_profiles").get()?.candidate_model_id).toBe(
      "candidate",
    );
    db.exec("DROP TRIGGER block_restore");
    restoreMediaMigrationSnapshot(db, codec, confirmation);
    expect(db.prepare("SELECT * FROM provider_configs").all()).toHaveLength(1);
  } finally {
    db.close();
  }
});

test("desktop-style separate SQLite connections: upgrade, restart and explicitly restore all three media preferences", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { AsrSettingsStore } = await import("../src/main/asr-settings-store");
  const { TtsStore } = await import("../src/main/tts-store");
  const { ImageGenerationStore } = await import("../src/main/image-generation-store");
  const { MediaCandidateCatalog } = await import("../src/main/media-candidates");
  const dir = mkdtempSync(join(tmpdir(), "mori-media-upgrade-"));
  const connections: DatabaseSync[] = [];
  const open = () => {
    const db = new DatabaseSync(join(dir, "fixture.sqlite"));
    connections.push(db);
    db.exec("PRAGMA foreign_keys = ON");
    return db;
  };
  const close = () => {
    for (const connection of connections.splice(0)) connection.close();
  };
  const upgrade = () => {
    const registry = open();
    expect(captureMediaMigrationSnapshot(registry, codec)).toBe(true);
    const providers = new ProviderStore(open(), codec);
    providers.initialize();
    const catalog = new MediaCandidateCatalog(providers, registry);
    const tts = new TtsStore(open(), codec, catalog);
    const image = new ImageGenerationStore(open(), codec, catalog);
    const asr = new AsrSettingsStore(open(), codec, catalog);
    tts.initialize();
    image.initialize();
    asr.initialize();
    expect(sealMediaMigrationSnapshot(registry, codec)).toBe(true);
    return { registry, providers, catalog, asr, tts, image };
  };
  try {
    const original = open();
    const speech = new AsrSettingsStore(original, codec);
    const synthesis = new TtsStore(original, codec);
    const drawing = new ImageGenerationStore(original, codec);
    speech.initialize();
    synthesis.initialize();
    drawing.initialize();
    const transcription = speech.saveProfile({
      name: "Dictation",
      endpoint: "https://asr.test/private/v3/audio/transcriptions",
      apiMode: "audio_transcriptions",
      model: "speech",
      systemPrompt: "retain exact spelling",
      apiKey: "old-asr",
    });
    speech.activateProfile(transcription.id);
    speech.saveInputDevice({ inputDeviceId: "local-mic" });
    const voice = synthesis.getSettings().profiles[0]!;
    synthesis.saveProfile({ ...voice, baseUrl: "https://speech.test/gateway", apiKey: "old-tts" });
    synthesis.setEnabled(true);
    synthesis.saveReadAloudSettings({ profileId: voice.id, voice: "Puck", style: "gentle" });
    const painter = drawing.saveProfile({
      name: "Draw",
      provider: "openai_compatible",
      endpoint: "https://image.test/v1",
      model: "draw",
      apiKey: "old-image",
      supportsImageToImage: true,
    });
    drawing.activateProfile(painter.id);
    drawing.saveSettings({ enabled: true, approvalMode: "always_allow" });
    const privateTables = [
      "asr_profiles",
      "asr_global_settings",
      "tts_profiles",
      "tts_settings",
      "tts_read_aloud_settings",
      "image_generation_profiles",
      "image_generation_settings",
    ];
    const rows = (db: DatabaseSync) =>
      privateTables.map((table) => db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all());
    const before = rows(original);
    close();
    const first = upgrade();
    expect(first.asr.getClientConfig()).toMatchObject({
      apiKey: "old-asr",
      systemPrompt: "retain exact spelling",
    });
    expect(first.tts.getReadAloudConfig()).toMatchObject({
      voice: "Puck",
      style: "gentle",
      config: { apiKey: "old-tts" },
    });
    expect(first.image.getActiveClientConfig("image_edit")).toMatchObject({
      apiKey: "old-image",
      model: "draw",
    });
    const ids = first.providers
      .listProviders()
      .map((p) => p.id)
      .sort();
    expect(ids).toHaveLength(3);
    close();
    const second = upgrade();
    expect(
      second.providers
        .listProviders()
        .map((p) => p.id)
        .sort(),
    ).toEqual(ids);
    expect(second.catalog.list("tts")).toHaveLength(1);
    expect(second.catalog.list("asr")).toHaveLength(1);
    expect(second.catalog.list("image_edit")).toHaveLength(1);
    // Restore with only the maintenance connection open; no client requests or implicit fallback.
    close();
    const maintenance = open();
    restoreMediaMigrationSnapshot(maintenance, codec, confirmation);
    expect(rows(maintenance)).toEqual(before);
    expect(maintenance.prepare("SELECT * FROM provider_candidate_models").all()).toHaveLength(0);
    expect(maintenance.prepare("SELECT * FROM provider_configs").all()).toHaveLength(0);
    expect(maintenance.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("restoring a pre-reference candidate retains its custom gateway after normalization", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const providers = new ProviderStore(db, codec);
    providers.initialize();
    const provider = providers.saveProvider({
      name: "Gateway",
      baseUrl: "https://gateway.test",
      apiKey: "gateway-test-key",
      apiCompat: "anthropic",
      enabled: true,
      defaultModel: "",
    });
    const old = providers.saveCandidateModel({ providerId: provider.id, modelId: "custom" });
    db.exec(`
      DROP INDEX provider_candidate_identity;
      ALTER TABLE provider_candidate_models DROP COLUMN endpoint_id;
      UPDATE provider_candidate_models SET base_url = 'https://gateway.test',
        request_path = '/special', version = 'v3', api_compat = 'openai_responses';
    `);
    expect(captureMediaMigrationSnapshot(db, codec)).toBe(true);
    providers.initialize();
    expect(providers.getCandidateModel(old.id)).toMatchObject({ requestPath: "/special", version: "v3" });
    expect(sealMediaMigrationSnapshot(db, codec)).toBe(true);
    restoreMediaMigrationSnapshot(db, codec, confirmation);
    expect(providers.getCandidateModel(old.id)).toMatchObject({
      apiCompat: "openai_responses",
      requestPath: "/special",
      version: "v3",
    });
    expect(providers.getProviderWithSecret(provider.id)?.apiKey).toBe("gateway-test-key");
    expect(db.prepare("SELECT api_key FROM provider_configs").get()?.api_key).toBe("");
  } finally {
    db.close();
  }
});
