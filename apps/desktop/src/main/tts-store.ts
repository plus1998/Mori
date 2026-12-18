import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import {
  DEFAULT_READ_ALOUD_STYLE,
  defaultReadAloudVoice,
  defaultTtsEndpoint,
  defaultTtsModel,
  type GeneratedAudioFile,
  isTtsProvider,
  isTtsVoiceCompatible,
  type ReadAloudSettingsInput,
  type ReadAloudSettingsSnapshot,
  resolveDoubaoTtsEndpoint,
  type TtsApiCompat,
  type TtsArtifact,
  type TtsArtifactStatus,
  type TtsProfileSaveInput,
  type TtsProfileSnapshot,
  type TtsProvider,
  type TtsSettingsSnapshot,
  type TtsToolInput,
} from "../shared/tts";
import type { MediaCandidateService } from "./media-candidates";
import {
  legacyTtsProtocol,
  normalizeTtsEndpoint,
  ttsCandidateConfig,
  ttsRouteFingerprint,
} from "./tts-candidates";

export const DEFAULT_TTS_PROFILE_ID = "00000000-0000-4000-8000-000000000003";

export interface TtsSecretCodec {
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(value: string): string;
}

interface ProfileRow {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  candidate_model_id: string | null;
  candidate_detached: number;
  encrypted_api_key: string;
  read_aloud_voice: string;
  read_aloud_style: string;
  created_at: string;
  updated_at: string;
}

interface ReaderRow {
  profile_id: string | null;
  candidate_model_id: string | null;
  route_fingerprint: string;
  voice: string;
  style: string;
  updated_at: string;
}

interface ArtifactRow {
  id: string;
  thread_id: string;
  tool_use_id: string | null;
  status: string;
  text: string;
  parameters_json: string;
  provider: string;
  profile_name: string;
  model: string;
  workspace_path: string;
  generation_root: string;
  audio_json: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface TtsClientConfig {
  candidateModelId?: string;
  providerId?: string;
  providerName?: string;
  apiCompat?: TtsApiCompat;
  proxyUrl?: string;
  profileId: string;
  profileName: string;
  provider: TtsProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface TtsProfileSecret {
  profileId: string;
  apiKey: string;
}

export async function createTtsStore(
  dbPath: string,
  secretCodec?: TtsSecretCodec,
  candidates?: MediaCandidateService,
): Promise<TtsStore> {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const sqlite = await import("node:sqlite");
  const store = new TtsStore(new sqlite.DatabaseSync(dbPath), secretCodec, candidates);
  store.initialize();
  return store;
}

export class TtsStore {
  constructor(
    private readonly db: DatabaseSyncType,
    private readonly secretCodec?: TtsSecretCodec,
    private readonly candidates?: MediaCandidateService,
  ) {}

  initialize(): void {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tts_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        provider TEXT NOT NULL CHECK(provider IN ('gemini', 'openai_compatible', 'doubao')),
        baseUrl TEXT NOT NULL,
        model TEXT NOT NULL,
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tts_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
        active_profile_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(active_profile_id) REFERENCES tts_profiles(id)
      );
      CREATE TABLE IF NOT EXISTS tts_artifacts (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        tool_use_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('running', 'completed', 'failed')),
        text TEXT NOT NULL,
        parameters_json TEXT NOT NULL,
        provider TEXT NOT NULL,
        profile_name TEXT NOT NULL,
        model TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        generation_root TEXT NOT NULL,
        audio_json TEXT NOT NULL,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tts_artifacts_thread_idx
        ON tts_artifacts(thread_id, created_at DESC);
    `);
    this.db
      .prepare(
        "UPDATE tts_artifacts SET status = 'failed', error_code = 'interrupted', error_message = ?, updated_at = ? WHERE status = 'running'",
      )
      .run("应用退出时语音生成尚未完成，请重新生成。", new Date().toISOString());
    this.ensureDoubaoProvider();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const columns = this.db.prepare("PRAGMA table_info(tts_profiles)").all() as unknown as {
        name: string;
      }[];
      if (!columns.some((column) => column.name === "candidate_model_id")) {
        this.db.exec("ALTER TABLE tts_profiles ADD COLUMN candidate_model_id TEXT");
      }
      if (!columns.some((column) => column.name === "candidate_detached")) {
        this.db.exec("ALTER TABLE tts_profiles ADD COLUMN candidate_detached INTEGER NOT NULL DEFAULT 0");
      }
      if (!columns.some((column) => column.name === "read_aloud_voice")) {
        this.db.exec("ALTER TABLE tts_profiles ADD COLUMN read_aloud_voice TEXT NOT NULL DEFAULT ''");
        this.db.exec(
          "UPDATE tts_profiles SET read_aloud_voice = CASE provider WHEN 'gemini' THEN 'Kore' WHEN 'doubao' THEN 'zh_female_vv_uranus_bigtts' ELSE '' END",
        );
      }
      if (!columns.some((column) => column.name === "read_aloud_style")) {
        this.db.exec("ALTER TABLE tts_profiles ADD COLUMN read_aloud_style TEXT NOT NULL DEFAULT ''");
        this.db.prepare("UPDATE tts_profiles SET read_aloud_style = ?").run(DEFAULT_READ_ALOUD_STYLE);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    const count = Number(
      (
        this.db.prepare("SELECT COUNT(*) AS count FROM tts_profiles").get() as
          | { count: number | bigint }
          | undefined
      )?.count ?? 0,
    );
    if (count === 0) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO tts_profiles
           (id, name, provider, baseUrl, model, encrypted_api_key, read_aloud_voice, read_aloud_style, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
        )
        .run(
          DEFAULT_TTS_PROFILE_ID,
          this.candidates ? "Speech" : "Gemini 3.8 Flash TTS",
          "gemini",
          this.candidates ? "" : defaultTtsEndpoint("gemini"),
          this.candidates ? "" : defaultTtsModel("gemini"),
          this.candidates ? "" : defaultReadAloudVoice("gemini"),
          this.candidates ? "" : DEFAULT_READ_ALOUD_STYLE,
          now,
          now,
        );
      this.db
        .prepare(
          `INSERT OR REPLACE INTO tts_settings
           (singleton, enabled, active_profile_id, updated_at) VALUES (1, 0, ?, ?)`,
        )
        .run(DEFAULT_TTS_PROFILE_ID, now);
    }
    const settings = this.readSettingsRow();
    if (!settings) {
      const first = this.db.prepare("SELECT id FROM tts_profiles ORDER BY created_at, id LIMIT 1").get() as
        | { id: string }
        | undefined;
      if (!first) throw new Error("语音生成配置初始化失败：没有可用 Profile。");
      this.db
        .prepare(
          `INSERT INTO tts_settings
           (singleton, enabled, active_profile_id, updated_at) VALUES (1, 0, ?, ?)`,
        )
        .run(first.id, new Date().toISOString());
    }
    // Migrate the reader once, then keep its choice and delivery independent of Agent settings.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tts_read_aloud_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        profile_id TEXT,
        voice TEXT NOT NULL,
        style TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(profile_id) REFERENCES tts_profiles(id) ON DELETE SET NULL
      );
      INSERT OR IGNORE INTO tts_read_aloud_settings (singleton, profile_id, voice, style, updated_at)
        SELECT 1, p.id, p.read_aloud_voice, p.read_aloud_style, p.updated_at
        FROM tts_profiles p JOIN tts_settings s ON s.active_profile_id = p.id WHERE s.singleton = 1;
    `);
    const readerColumns = this.db.prepare("PRAGMA table_info(tts_read_aloud_settings)").all() as unknown as {
      name: string;
    }[];
    if (!readerColumns.some((column) => column.name === "candidate_model_id")) {
      this.db.exec("ALTER TABLE tts_read_aloud_settings ADD COLUMN candidate_model_id TEXT");
    }
    if (!readerColumns.some((column) => column.name === "route_fingerprint")) {
      this.db.exec(
        "ALTER TABLE tts_read_aloud_settings ADD COLUMN route_fingerprint TEXT NOT NULL DEFAULT ''",
      );
    }
    this.migrateCandidates();
    this.archiveInactiveProfiles();
  }

  private archiveInactiveProfiles(): void {
    if (!this.candidates) return;
    this.db.prepare(`UPDATE tts_profiles SET candidate_model_id = NULL, candidate_detached = 1
      WHERE id <> (SELECT active_profile_id FROM tts_settings WHERE singleton = 1)
        AND (candidate_model_id IS NOT NULL OR candidate_detached = 0)`).run();
  }

  /** SQLite cannot alter CHECK constraints: rebuild tts_profiles to accept the doubao provider. */
  private ensureDoubaoProvider(): void {
    const row = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tts_profiles'")
      .get() as { sql: string } | undefined;
    if (!row?.sql || row.sql.includes("'doubao'") || !row.sql.includes("'openai_compatible'")) return;
    this.db.exec("PRAGMA foreign_keys = OFF");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        row.sql
          .replace(
            /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?tts_profiles["`]?/i,
            "CREATE TABLE tts_profiles_next",
          )
          .replace(/'openai_compatible'(?:,\s*'doubao')?/, "'openai_compatible', 'doubao'"),
      );
      this.db.exec(`INSERT INTO tts_profiles_next SELECT * FROM tts_profiles;
        DROP TABLE tts_profiles;
        ALTER TABLE tts_profiles_next RENAME TO tts_profiles;`);
      if (this.db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error("语音生成配置迁移外键校验失败。");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON");
    }
  }

  private migrateCandidates(): void {
    if (!this.candidates) return;
    // No remote requests and no write transaction held across the catalog's own SQLite connection.
    // Encrypted legacy fields are left untouched for explicit recovery, never for request fallback.
    const { active_profile_id: generationId } = this.requireSettingsRow();
    const reader = this.readReadAloudSettingsRow();
    const readerLegacyId = reader.candidate_model_id ? null : reader.profile_id;
    const rows = this.db
      .prepare(`SELECT * FROM tts_profiles
        WHERE candidate_model_id IS NULL AND candidate_detached = 0 AND encrypted_api_key <> ''
          AND (id = ? OR id = ?) ORDER BY id`)
      .all(generationId, readerLegacyId) as unknown as ProfileRow[];
    for (const row of rows) {
      try {
        const provider = normalizeProvider(row.provider);
        const modelId = normalizeModel(row.model);
        const apiCompat = legacyTtsProtocol(provider, modelId);
        const endpoint = normalizeTtsEndpoint(
          provider === "doubao" ? resolveDoubaoTtsEndpoint(row.baseUrl, modelId) : row.baseUrl,
        );
        const apiKey = this.decryptStoredApiKey(row.encrypted_api_key);
        if (!apiKey.trim()) throw new Error("语音服务商凭据为空。");
        const candidateModelId = this.candidates.migrate({
          feature: "tts",
          profileId: row.id,
          name: row.name,
          endpoint,
          modelId,
          apiCompat,
          apiKey,
          capabilities: ["tts"],
        });
        const config = this.resolveCandidate(candidateModelId, row);
        if (
          config.apiCompat !== apiCompat ||
          config.baseUrl !== endpoint ||
          config.model !== modelId ||
          config.apiKey !== apiKey
        ) {
          throw new Error("语音模型迁移校验失败。");
        }
        this.transaction(() => {
          if (row.id === generationId) {
            this.db
              .prepare(
                "UPDATE tts_profiles SET candidate_model_id = ? WHERE id = ? AND candidate_model_id IS NULL",
              )
              .run(candidateModelId, row.id);
          }
          // Copy the reader binding only once, for its old selected profile. Later profile edits
          // or changes of the active generation model must NOT change the read-aloud destination.
          this.db
            .prepare(
              "UPDATE tts_read_aloud_settings SET candidate_model_id = ?, route_fingerprint = ? WHERE profile_id = ? AND candidate_model_id IS NULL",
            )
            .run(candidateModelId, ttsRouteFingerprint(config), row.id);
        });
        this.candidates.markBound("tts", row.id, candidateModelId);
      } catch {
        // No decoder/provider exception text in the journal or snapshots.
        this.candidates.markPending("tts", row.id);
      }
    }
  }

  private transaction(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private resolveCandidate(
    id: unknown,
    profile?: { id: string; name: string },
  ): ReturnType<typeof ttsCandidateConfig> {
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("请先选择支持语音合成的候选模型。");
    }
    if (!this.candidates) throw new Error("语音候选服务不可用，请重新启动 Mori。");
    const route = this.candidates.resolve(id, "tts");
    if (route.candidateModelId !== id) throw new Error("语音候选模型绑定不匹配，请重新选择。");
    return ttsCandidateConfig(route, profile);
  }

  private saveCandidateProfile(
    id: string,
    name: string,
    input: TtsProfileSaveInput,
    existing: ProfileRow | undefined,
  ): TtsProfileSnapshot {
    if (input.apiKey !== undefined) throw new Error("请在服务商设置中管理 API Key。");
    if (!existing && input.id) throw new Error("语音合成配置已删除，请刷新重试。");
    const settings = this.requireSettingsRow();
    if (!existing || settings.active_profile_id !== id) {
      throw new Error("只能配置当前选用的语音合成模型。");
    }
    if (input.disconnect === true) {
      if (!existing?.candidate_model_id || existing.candidate_model_id !== input.candidateModelId) {
        throw new Error("语音绑定已改变，请刷新重试。");
      }
      if (settings.enabled) {
        throw new Error("请先关闭语音合成，再解除当前模型的绑定。");
      }
      // A deliberately detached legacy row must not be imported again on restart.
      this.db
        .prepare(
          "UPDATE tts_profiles SET candidate_model_id = NULL, candidate_detached = 1, updated_at = ? WHERE id = ?",
        )
        .run(new Date().toISOString(), id);
      return this.toProfileSnapshot(this.readProfile(id));
    }
    const config = this.resolveCandidate(input.candidateModelId);
    const duplicate = this.db
      .prepare("SELECT id FROM tts_profiles WHERE name = ? COLLATE NOCASE AND id <> ?")
      .get(name, id);
    if (duplicate) throw new Error(`语音生成 Profile 名称已存在：${name}`);
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE tts_profiles SET name = ?, candidate_model_id = ?, candidate_detached = 0, updated_at = ? WHERE id = ?",
      )
      .run(name, config.candidateModelId, now, id);
    if (existing?.encrypted_api_key && !existing.candidate_model_id && !existing.candidate_detached) {
      this.candidates?.markBound("tts", id, config.candidateModelId);
    }
    return this.toProfileSnapshot(this.readProfile(id));
  }

  isGenerationEnabled(): boolean {
    return this.requireSettingsRow().enabled === 1;
  }

  isGenerationAvailable(): boolean {
    try {
      this.getGenerationClientConfig();
      return true;
    } catch {
      return false;
    }
  }

  getSettings(): TtsSettingsSnapshot {
    const settings = this.requireSettingsRow();
    const profiles = this.listProfileRows();
    return {
      enabled: settings.enabled === 1,
      activeProfileId: settings.active_profile_id,
      profiles: profiles.map((row) => this.toProfileSnapshot(row)),
      apiKeyEncryptionAvailable: this.secretCodec?.isAvailable() ?? false,
    };
  }

  setEnabled(
    enabled: boolean,
    options?: { /** Cloud sync may flip enabled before secrets are applied. */ skipApiKeyCheck?: boolean },
  ): TtsSettingsSnapshot {
    if (enabled && (this.candidates || !options?.skipApiKeyCheck)) this.getActiveClientConfig();
    this.db
      .prepare("UPDATE tts_settings SET enabled = ?, updated_at = ? WHERE singleton = 1")
      .run(enabled ? 1 : 0, new Date().toISOString());
    return this.getSettings();
  }

  saveProfile(input: TtsProfileSaveInput): TtsProfileSnapshot {
    const id = input.id ? normalizeUuid(input.id) : randomUUID();
    const name = normalizeName(input.name);
    const existing = this.readProfileOptional(id);
    if (
      this.candidates ||
      existing?.candidate_model_id ||
      existing?.candidate_detached ||
      input.candidateModelId !== undefined ||
      input.disconnect
    ) {
      return this.saveCandidateProfile(id, name, input, existing);
    }
    const provider = normalizeProvider(input.provider);
    const model = normalizeModel(input.model);
    const endpoint = normalizeTtsEndpoint(input.baseUrl);
    const baseUrl = provider === "doubao" ? resolveDoubaoTtsEndpoint(endpoint, model) : endpoint;
    const duplicate = this.db
      .prepare("SELECT id FROM tts_profiles WHERE name = ? COLLATE NOCASE AND id <> ?")
      .get(name, id) as { id: string } | undefined;
    if (duplicate) throw new Error(`语音生成 Profile 名称已存在：${name}`);
    let encryptedApiKey = existing?.encrypted_api_key ?? "";
    const apiKey = input.apiKey?.trim();
    if (apiKey) {
      if (!this.secretCodec?.isAvailable()) {
        throw new Error("系统加密不可用，无法保存语音生成 API Key。");
      }
      encryptedApiKey = this.secretCodec.encrypt(apiKey);
    }
    const now = new Date().toISOString();
    if (existing) {
      this.db
        .prepare(
          `UPDATE tts_profiles SET name = ?, provider = ?, baseUrl = ?, model = ?,
           encrypted_api_key = ?, updated_at = ? WHERE id = ?`,
        )
        .run(name, provider, baseUrl, model, encryptedApiKey, now, id);
    } else {
      this.db
        .prepare(
          `INSERT INTO tts_profiles
           (id, name, provider, baseUrl, model, encrypted_api_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, name, provider, baseUrl, model, encryptedApiKey, now, now);
    }
    return this.toProfileSnapshot(this.readProfile(id));
  }

  activateProfile(
    id: string,
    options?: {
      /** Cloud sync may activate a profile before its API key is pulled. */ skipApiKeyCheck?: boolean;
    },
  ): TtsSettingsSnapshot {
    const profile = this.readProfile(normalizeUuid(id));
    if (this.candidates || !options?.skipApiKeyCheck) {
      this.requireClientConfig(profile);
    }
    this.transaction(() => {
      this.db
        .prepare("UPDATE tts_settings SET active_profile_id = ?, updated_at = ? WHERE singleton = 1")
        .run(profile.id, new Date().toISOString());
      this.archiveInactiveProfiles();
    });
    return this.getSettings();
  }

  deleteProfile(id: string): TtsSettingsSnapshot {
    const normalized = normalizeUuid(id);
    const settings = this.requireSettingsRow();
    if (settings.active_profile_id === normalized) throw new Error("不能删除当前激活的语音生成 Profile。");
    const count = Number(
      (
        this.db.prepare("SELECT COUNT(*) AS count FROM tts_profiles").get() as {
          count: number | bigint;
        }
      ).count,
    );
    if (count <= 1) throw new Error("至少必须保留一个语音生成 Profile。");
    this.db.prepare("DELETE FROM tts_profiles WHERE id = ?").run(normalized);
    return this.getSettings();
  }

  getActiveClientConfig(): TtsClientConfig {
    const settings = this.requireSettingsRow();
    return this.requireClientConfig(this.readProfile(settings.active_profile_id));
  }

  /** Resolve only the active candidate, once, for both the explicit tool and MCP. */
  getGenerationClientConfig(expected?: { profileId?: string; profileUpdatedAt?: string }): TtsClientConfig {
    const settings = this.requireSettingsRow();
    if (!settings.enabled) throw new Error("语音生成集成已关闭。");
    const row = this.readProfile(settings.active_profile_id);
    const config = this.requireClientConfig(row);
    if (
      (expected?.profileId && expected.profileId !== row.id) ||
      (expected?.profileUpdatedAt && expected.profileUpdatedAt !== this.profileVersion(row, config))
    ) {
      throw new Error("生成配置已改变，请刷新工具后重试。");
    }
    return config;
  }

  private profileVersion(row: ProfileRow, config: TtsClientConfig): string {
    return config.candidateModelId ? `${row.updated_at}:${ttsRouteFingerprint(config)}` : row.updated_at;
  }

  getReadAloudSettings(): ReadAloudSettingsSnapshot {
    const reader = this.readReadAloudSettingsRow();
    const useCatalog = Boolean(this.candidates || reader.candidate_model_id);
    const profiles = (useCatalog ? [] : this.listProfileRows()).map((preset) => {
      const { id, name, provider, model, hasApiKey, candidateModelId, apiCompat } =
        this.toProfileSnapshot(preset);
      return {
        id,
        name,
        provider,
        model,
        hasApiKey,
        ...(candidateModelId ? { candidateModelId } : {}),
        ...(apiCompat ? { apiCompat } : {}),
        ...(candidateModelId ? { voice: preset.read_aloud_voice, style: preset.read_aloud_style } : {}),
      };
    });
    const snapshot: ReadAloudSettingsSnapshot = {
      // A legacy profile can still label old output; online reading has one independent selection.
      profileId: useCatalog ? "" : reader.profile_id ?? "",
      voice: reader.voice,
      style: reader.style,
      profiles,
    };
    if (!useCatalog) return snapshot;

    snapshot.candidateModelId = reader.candidate_model_id ?? "";
    if (!reader.candidate_model_id) return snapshot;
    try {
      const config = this.resolveCandidate(reader.candidate_model_id);
      snapshot.model = config.model;
      if (config.apiCompat) snapshot.apiCompat = config.apiCompat;
      if (config.providerName) snapshot.providerName = config.providerName;
      snapshot.requiresConfirmation = ttsRouteFingerprint(config) !== reader.route_fingerprint;
    } catch (error) {
      snapshot.unavailableReason = error instanceof Error ? error.message : "请重新选择朗读模型。";
    }
    return snapshot;
  }

  saveReadAloudSettings(input: ReadAloudSettingsInput): ReadAloudSettingsSnapshot {
    if (input.disconnect === true) {
      const reader = this.readReadAloudSettingsRow();
      if (!reader.candidate_model_id || reader.candidate_model_id !== input.candidateModelId) {
        throw new Error("朗读绑定已改变，请刷新重试。");
      }
      this.db
        .prepare(
          "UPDATE tts_read_aloud_settings SET candidate_model_id = NULL, profile_id = NULL, route_fingerprint = '', updated_at = ? WHERE singleton = 1",
        )
        .run(new Date().toISOString());
      return this.getReadAloudSettings();
    }
    const voice = normalizeReadAloudField(input.voice, 256);
    const style = normalizeReadAloudField(input.style, 4000);
    if (!voice || !style) throw new Error("请填写朗读音色和风格。");
    const now = new Date().toISOString();
    if (
      this.candidates ||
      input.candidateModelId !== undefined ||
      this.readReadAloudSettingsRow().candidate_model_id
    ) {
      const config = this.resolveCandidate(input.candidateModelId);
      if (!isTtsVoiceCompatible(voice, config.apiCompat))
        throw new Error("音色与朗读模型不匹配，请重新选择。");
      // A named profile is an optional preset, not the source of the reader's routing or credentials.
      const preset = input.profileId ? this.readProfile(normalizeUuid(input.profileId)) : undefined;
      if (preset && preset.candidate_model_id !== config.candidateModelId) {
        throw new Error("朗读偏好对应的模型已改变，请重新选择。");
      }
      this.transaction(() => {
        this.db
          .prepare(
            `UPDATE tts_read_aloud_settings SET profile_id = ?, candidate_model_id = ?, route_fingerprint = ?,
           voice = ?, style = ?, updated_at = ? WHERE singleton = 1`,
          )
          .run(preset?.id ?? null, config.candidateModelId, ttsRouteFingerprint(config), voice, style, now);
        if (preset) {
          this.db
            .prepare("UPDATE tts_profiles SET read_aloud_voice = ?, read_aloud_style = ? WHERE id = ?")
            .run(voice, style, preset.id);
        }
      });
    } else {
      const profile = this.readProfile(normalizeUuid(input.profileId));
      this.db
        .prepare(
          "UPDATE tts_read_aloud_settings SET profile_id = ?, voice = ?, style = ?, updated_at = ? WHERE singleton = 1",
        )
        .run(profile.id, voice, style, now);
    }
    return this.getReadAloudSettings();
  }

  private readReadAloudSettingsRow(): ReaderRow {
    const row = this.db
      .prepare(
        "SELECT profile_id, candidate_model_id, route_fingerprint, voice, style, updated_at FROM tts_read_aloud_settings WHERE singleton = 1",
      )
      .get() as unknown as ReaderRow | undefined;
    if (!row) throw new Error("正文朗读设置缺失。");
    return row;
  }

  getReadAloudConfig(): { config: TtsClientConfig; voice: string; style: string; version: string } {
    const reader = this.readReadAloudSettingsRow();
    const voice = normalizeReadAloudField(reader.voice, 256);
    const style = normalizeReadAloudField(reader.style, 4000);
    if (this.candidates || reader.candidate_model_id) {
      const preset = reader.profile_id ? this.readProfileOptional(reader.profile_id) : undefined;
      const config = this.resolveCandidate(
        reader.candidate_model_id,
        preset,
      );
      if (ttsRouteFingerprint(config) !== reader.route_fingerprint) {
        throw new Error("朗读模型或端点已改变，请在朗读面板重新确认音色和风格。");
      }
      if (!style || !isTtsVoiceCompatible(voice, config.apiCompat)) {
        throw new Error("请在朗读面板中确认当前模型的音色与风格。");
      }
      return { config, voice, style, version: reader.updated_at };
    }
    if (!reader.profile_id) throw new Error("请在朗读面板中选择供应商。");
    const row = this.readProfile(reader.profile_id);
    if (!voice || !style) throw new Error("请在朗读面板中补齐音色和风格。");
    return {
      config: this.requireClientConfig(row),
      voice,
      style,
      version: `${row.updated_at}:${reader.updated_at}`,
    };
  }

  /** Before each new segment, allow key rotation but never re-route an in-progress reading. */
  refreshReadAloudRoute(pinned: TtsClientConfig): TtsClientConfig {
    if (!pinned.candidateModelId) return pinned;
    if (this.readReadAloudSettingsRow().candidate_model_id !== pinned.candidateModelId) {
      throw new Error("朗读绑定已解除或改变，请重新开始。");
    }
    const live = this.resolveCandidate(pinned.candidateModelId, {
      id: pinned.profileId,
      name: pinned.profileName,
    });
    if (ttsRouteFingerprint(live) !== ttsRouteFingerprint(pinned) || live.proxyUrl !== pinned.proxyUrl) {
      throw new Error("朗读服务商、模型或端点已改变，请停止后重新开始。");
    }
    return live;
  }

  /** Legacy callers only. TTS preferences and migration backups must never join account sync. */
  listProfileSecrets(): TtsProfileSecret[] {
    if (this.candidates) return [];
    const rows = this.db
      .prepare(
        `SELECT id, encrypted_api_key FROM tts_profiles
         WHERE encrypted_api_key <> '' AND candidate_model_id IS NULL AND candidate_detached = 0 ORDER BY id`,
      )
      .all() as unknown as Array<Pick<ProfileRow, "id" | "encrypted_api_key">>;
    return rows.map((row) => ({
      profileId: row.id,
      apiKey: this.decryptStoredApiKey(row.encrypted_api_key),
    }));
  }

  clearProfileApiKey(profileId: string): void {
    const id = normalizeUuid(profileId);
    if (
      this.candidates ||
      this.readProfile(id).candidate_model_id ||
      this.readProfile(id).candidate_detached
    ) {
      throw new Error("请在服务商设置中管理 API Key。");
    }
    const result = this.db
      .prepare("UPDATE tts_profiles SET encrypted_api_key = '', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
    if (result.changes === 0) {
      throw new Error(`语音生成 Profile 不存在：${id}`);
    }
  }

  createArtifact(input: {
    threadId: string;
    toolUseId?: string;
    text: string;
    parameters: Omit<TtsToolInput, "text">;
    config: TtsClientConfig;
    workspacePath: string;
    generationRoot: string;
  }): TtsArtifact {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO tts_artifacts
         (id, thread_id, tool_use_id, status, text, parameters_json, provider, profile_name,
          model, workspace_path, generation_root, audio_json, created_at, updated_at)
         VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(
        id,
        input.threadId,
        input.toolUseId ?? null,
        input.text,
        JSON.stringify(input.parameters),
        input.config.provider,
        input.config.profileName,
        input.config.model,
        input.workspacePath,
        input.generationRoot,
        now,
        now,
      );
    return this.getArtifact(id);
  }

  completeArtifact(id: string, audio: GeneratedAudioFile[]): TtsArtifact {
    this.updateArtifact(id, "completed", audio);
    return this.getArtifact(id);
  }

  failArtifact(
    id: string,
    code: string,
    message: string,
    partialAudio: GeneratedAudioFile[] = [],
  ): TtsArtifact {
    this.updateArtifact(id, "failed", partialAudio, code, message);
    return this.getArtifact(id);
  }

  getArtifact(id: string): TtsArtifact {
    const row = this.db.prepare("SELECT * FROM tts_artifacts WHERE id = ?").get(id) as unknown as
      | ArtifactRow
      | undefined;
    if (!row) throw new Error(`语音生成产物不存在：${id}`);
    return toArtifact(row);
  }

  listArtifacts(threadId: string): TtsArtifact[] {
    const id = threadId.trim();
    if (!id) throw new Error("threadId 不能为空。");
    const rows = this.db
      .prepare("SELECT * FROM tts_artifacts WHERE thread_id = ? ORDER BY created_at DESC, id DESC")
      .all(id) as unknown as ArtifactRow[];
    return rows.map(toArtifact);
  }

  deleteThreadArtifacts(threadId: string): number {
    const id = threadId.trim();
    if (!id) return 0;
    const res = this.db.prepare("DELETE FROM tts_artifacts WHERE thread_id = ?").run(id) as {
      changes?: number;
    };
    return res.changes ?? 0;
  }

  private updateArtifact(
    id: string,
    status: TtsArtifactStatus,
    audio: GeneratedAudioFile[],
    errorCode?: string,
    errorMessage?: string,
  ): void {
    this.db
      .prepare(
        `UPDATE tts_artifacts SET status = ?, audio_json = ?, error_code = ?,
         error_message = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        status,
        JSON.stringify(audio),
        errorCode ?? null,
        errorMessage ?? null,
        new Date().toISOString(),
        id,
      );
  }

  private requireClientConfig(row: ProfileRow): TtsClientConfig {
    // A migrated profile must fail closed, even if opened without a catalog (e.g. recovery tooling).
    if (this.candidates || row.candidate_model_id || row.candidate_detached) {
      return this.resolveCandidate(row.candidate_model_id, row);
    }
    if (!row.encrypted_api_key) throw new Error(`语音生成 Profile “${row.name}” 尚未配置 API Key。`);
    const apiKey = this.decryptStoredApiKey(row.encrypted_api_key);
    const { id, name, provider, baseUrl, model } = this.toProfileSnapshot(row);
    return {
      profileId: id,
      profileName: name,
      provider,
      baseUrl,
      model,
      apiKey,
    };
  }

  private decryptStoredApiKey(stored: string): string {
    if (!this.secretCodec?.isAvailable()) {
      throw new Error("系统加密不可用，无法读取语音生成 API Key。");
    }
    try {
      return this.secretCodec.decrypt(stored);
    } catch {
      throw new Error("语音生成 API Key 解密失败，请在服务商设置中重新配置。");
    }
  }

  private readSettingsRow(): { enabled: number; active_profile_id: string } | undefined {
    return this.db.prepare("SELECT enabled, active_profile_id FROM tts_settings WHERE singleton = 1").get() as
      | { enabled: number; active_profile_id: string }
      | undefined;
  }

  private requireSettingsRow(): { enabled: number; active_profile_id: string } {
    const row = this.readSettingsRow();
    if (!row) throw new Error("语音生成全局设置缺失。");
    return row;
  }

  private listProfileRows(): ProfileRow[] {
    return this.db
      .prepare("SELECT * FROM tts_profiles ORDER BY name COLLATE NOCASE, created_at, id")
      .all() as unknown as ProfileRow[];
  }

  private readProfileOptional(id: string): ProfileRow | undefined {
    return this.db
      .prepare(
        `SELECT id, name, provider, baseUrl, model, candidate_model_id, candidate_detached, encrypted_api_key, read_aloud_voice, read_aloud_style, created_at, updated_at
         FROM tts_profiles WHERE id = ?`,
      )
      .get(id) as unknown as ProfileRow | undefined;
  }

  private readProfile(id: string): ProfileRow {
    const row = this.readProfileOptional(id);
    if (!row) throw new Error(`语音生成 Profile 不存在：${id}`);
    return row;
  }

  private toProfileSnapshot(row: ProfileRow): TtsProfileSnapshot {
    if (this.candidates || row.candidate_model_id || row.candidate_detached) {
      const summary = {
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(row.candidate_model_id ? { candidateModelId: row.candidate_model_id } : {}),
      };
      try {
        const config = this.requireClientConfig(row);
        return {
          ...summary,
          provider: config.provider,
          baseUrl: config.baseUrl,
          model: config.model,
          hasApiKey: true,
          ...(config.apiCompat ? { apiCompat: config.apiCompat } : {}),
          ...(config.providerName ? { providerName: config.providerName } : {}),
          // The generation form's existing optimistic concurrency token also covers catalog edits.
          updatedAt: this.profileVersion(row, config),
        };
      } catch (error) {
        const migrationPending =
          !row.candidate_model_id && !row.candidate_detached && Boolean(row.encrypted_api_key);
        return {
          ...summary,
          provider: isTtsProvider(row.provider) ? row.provider : "gemini",
          baseUrl: "",
          model: "",
          hasApiKey: false,
          migrationPending,
          unavailableReason: migrationPending
            ? "旧配置迁移未完成，请检查密钥或重新选择语音模型。"
            : error instanceof Error
              ? error.message
              : "请重新选择语音模型。",
        };
      }
    }
    const provider = normalizeProvider(row.provider);
    return {
      id: row.id,
      name: row.name,
      provider,
      baseUrl: provider === "doubao" ? resolveDoubaoTtsEndpoint(row.baseUrl, row.model) : row.baseUrl,
      model: row.model,
      hasApiKey: Boolean(row.encrypted_api_key),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

function normalizeUuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new Error("语音生成 Profile ID 无效。");
  }
  return value.toLowerCase();
}

function normalizeName(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("语音生成 Profile 名称不能为空。");
  const name = value.trim();
  if (name.length > 80) throw new Error("语音生成 Profile 名称不能超过 80 个字符。");
  return name;
}

function normalizeProvider(value: unknown): TtsProvider {
  if (!isTtsProvider(value)) throw new Error("语音生成供应商渠道无效。");
  return value;
}

function normalizeModel(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("语音生成模型不能为空。");
  const model = value.trim();
  if (model.length > 256) throw new Error("语音生成模型不能超过 256 个字符。");
  return model;
}

function toArtifact(row: ArtifactRow): TtsArtifact {
  const provider = normalizeProvider(row.provider);
  const status: TtsArtifactStatus =
    row.status === "completed" || row.status === "failed" || row.status === "running"
      ? row.status
      : (() => {
          throw new Error("语音产物状态无效。");
        })();
  return {
    id: row.id,
    threadId: row.thread_id,
    ...(row.tool_use_id ? { toolUseId: row.tool_use_id } : {}),
    status,
    text: row.text,
    parameters: JSON.parse(row.parameters_json),
    provider,
    profileName: row.profile_name,
    model: row.model,
    workspacePath: row.workspace_path,
    generationRoot: row.generation_root,
    audio: JSON.parse(row.audio_json),
    ...(row.error_code ? { errorCode: row.error_code } : {}),
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeReadAloudField(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max)
    throw new Error(`正文朗读参数必须是字符串，且不能超过 ${max} 个字符。`);
  return value.trim();
}
