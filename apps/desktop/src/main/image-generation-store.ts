import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { MediaApiCompat } from "../shared/api-compat";
import {
  defaultImageGenerationChatModel,
  defaultImageGenerationEndpoint,
  defaultImageGenerationModel,
  defaultSupportsImageToImage,
  type GeneratedImageFile,
  type ImageGenerationAccount,
  type ImageGenerationApprovalMode,
  type ImageGenerationArtifact,
  type ImageGenerationArtifactStatus,
  type ImageGenerationCapability,
  type ImageGenerationProfileSaveInput,
  type ImageGenerationProfileSnapshot,
  type ImageGenerationProvider,
  type ImageGenerationSettingsSaveInput,
  type ImageGenerationSettingsSnapshot,
  type ImageGenerationSourceInput,
  type ImageGenerationToolInput,
  imageGenerationImageModelOptions,
  imageProviderForProtocol,
  isImageGenerationApprovalMode,
  isImageGenerationLoginProvider,
  isImageGenerationProvider,
  remapLegacyImageGenerationModel,
} from "../shared/image-generation";
import type { MediaCandidateService, ResolvedMediaCandidate } from "./media-candidates";

const IMAGE_PROTOCOL = {
  openai: "openai_images",
  openai_compatible: "openai_compatible_images",
  gemini: "gemini_generate_content",
} as const;

export const DEFAULT_IMAGE_PROFILE_ID = "00000000-0000-4000-8000-000000000002";

export interface ImageGenerationSecretCodec {
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(value: string): string;
}

interface ProfileRow {
  id: string;
  name: string;
  candidate_model_id: string | null;
  edit_candidate_model_id: string | null;
  candidate_detached: number;
  provider: string;
  endpoint: string;
  model: string;
  chat_model: string;
  supports_image_to_image: number;
  encrypted_api_key: string;
  created_at: string;
  updated_at: string;
}

interface SettingsRow {
  enabled: number;
  approval_mode: string;
  active_profile_id: string;
  last_api_profile_id: string | null;
  last_login_profile_id: string | null;
}

interface ArtifactRow {
  id: string;
  thread_id: string;
  tool_use_id: string | null;
  status: string;
  prompt: string;
  parameters_json: string;
  provider: string;
  profile_name: string;
  accounts_json: string;
  model: string;
  workspace_path: string;
  generation_root: string;
  images_json: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImageGenerationClientConfig {
  profileId: string;
  profileName: string;
  candidateModelId?: string;
  providerId?: string;
  apiCompat?: MediaApiCompat;
  endpointId?: string;
  proxyUrl?: string;
  editProvider?: ImageGenerationProvider;
  editModel?: string;
  provider: ImageGenerationProvider;
  endpoint: string;
  model: string;
  chatModel: string;
  supportsImageToImage: boolean;
  apiKey: string;
}

export interface ImageGenerationProfileSecret {
  profileId: string;
  apiKey: string;
}

export async function createImageGenerationStore(
  dbPath: string,
  secretCodec?: ImageGenerationSecretCodec,
  candidates?: MediaCandidateService,
): Promise<ImageGenerationStore> {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(dbPath);
  const store = new ImageGenerationStore(db, secretCodec, candidates);
  try {
    store.initialize();
    return store;
  } catch (error) {
    // Match the other feature stores: an initialization failure must not leave a database lock.
    db.close();
    throw error;
  }
}

export class ImageGenerationStore {
  constructor(
    private readonly db: DatabaseSyncType,
    private readonly secretCodec?: ImageGenerationSecretCodec,
    private readonly candidates?: MediaCandidateService,
  ) {}

  initialize(): void {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS image_generation_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        candidate_model_id TEXT,
        edit_candidate_model_id TEXT,
        candidate_detached INTEGER NOT NULL DEFAULT 0 CHECK(candidate_detached IN (0, 1)),
        provider TEXT NOT NULL CHECK(provider IN ('openai', 'gemini', 'openai_compatible', 'codex', 'chatgpt_web')),
        endpoint TEXT NOT NULL,
        model TEXT NOT NULL,
        supports_image_to_image INTEGER NOT NULL DEFAULT 0 CHECK(supports_image_to_image IN (0, 1)),
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS image_generation_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
        approval_mode TEXT NOT NULL DEFAULT 'always_ask' CHECK(approval_mode IN ('always_ask', 'always_allow')),
        active_profile_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(active_profile_id) REFERENCES image_generation_profiles(id)
      );
      CREATE TABLE IF NOT EXISTS image_generation_artifacts (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        tool_use_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('running', 'completed', 'failed')),
        prompt TEXT NOT NULL,
        parameters_json TEXT NOT NULL,
        provider TEXT NOT NULL,
        profile_name TEXT NOT NULL,
        model TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        generation_root TEXT NOT NULL,
        images_json TEXT NOT NULL,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS image_generation_artifacts_thread_idx
        ON image_generation_artifacts(thread_id, created_at DESC);
    `);
    this.db
      .prepare(
        "UPDATE image_generation_artifacts SET status = 'failed', error_code = 'interrupted', error_message = ?, updated_at = ? WHERE status = 'running'",
      )
      .run("应用退出时图片生成尚未完成，请重新生成。", new Date().toISOString());
    this.ensureProfileColumns();
    const artifactColumns = this.db.prepare("PRAGMA table_info(image_generation_artifacts)").all() as {
      name: string;
    }[];
    if (!artifactColumns.some((column) => column.name === "accounts_json")) {
      this.db.exec(
        "ALTER TABLE image_generation_artifacts ADD COLUMN accounts_json TEXT NOT NULL DEFAULT '[]'",
      );
    }
    this.ensureCodexProvider();
    this.migrateLoginProfiles();
    // These local navigation preferences do not change the synced active-profile contract.
    const settingsColumns = this.db.prepare("PRAGMA table_info(image_generation_settings)").all() as {
      name: string;
    }[];
    for (const column of ["last_api_profile_id", "last_login_profile_id"]) {
      if (!settingsColumns.some((item) => item.name === column))
        this.db.exec(`ALTER TABLE image_generation_settings ADD COLUMN ${column} TEXT`);
    }
    if (!settingsColumns.some((item) => item.name === "approval_mode")) {
      this.db.exec(
        "ALTER TABLE image_generation_settings ADD COLUMN approval_mode TEXT NOT NULL DEFAULT 'always_ask'",
      );
    }
    const count = Number(
      (
        this.db.prepare("SELECT COUNT(*) AS count FROM image_generation_profiles").get() as
          | { count: number | bigint }
          | undefined
      )?.count ?? 0,
    );
    if (count === 0) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO image_generation_profiles
           (id, name, provider, endpoint, model, chat_model, supports_image_to_image, encrypted_api_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
        )
        .run(
          DEFAULT_IMAGE_PROFILE_ID,
          "Default OpenAI",
          "openai",
          this.candidates ? "" : defaultImageGenerationEndpoint("openai"),
          this.candidates ? "" : defaultImageGenerationModel("openai"),
          defaultImageGenerationChatModel("openai"),
          !this.candidates && defaultSupportsImageToImage("openai") ? 1 : 0,
          now,
          now,
        );
      this.db
        .prepare(
          `INSERT OR REPLACE INTO image_generation_settings
           (singleton, enabled, active_profile_id, updated_at) VALUES (1, 0, ?, ?)`,
        )
        .run(DEFAULT_IMAGE_PROFILE_ID, now);
    }
    const defaultProfile = this.readProfileOptional(DEFAULT_IMAGE_PROFILE_ID);
    if (
      defaultProfile?.provider === "openai" &&
      defaultProfile.model === "gpt-image-1" &&
      !defaultProfile.candidate_model_id &&
      !(this.candidates && defaultProfile.encrypted_api_key)
    ) {
      this.db
        .prepare("UPDATE image_generation_profiles SET model = ?, updated_at = ? WHERE id = ?")
        .run(defaultImageGenerationModel("openai"), new Date().toISOString(), DEFAULT_IMAGE_PROFILE_ID);
    }
    const settings = this.readSettingsRow();
    if (!settings) {
      const first = this.db
        .prepare("SELECT id FROM image_generation_profiles ORDER BY created_at, id LIMIT 1")
        .get() as { id: string } | undefined;
      if (!first) throw new Error("创意绘画配置初始化失败：没有可用 Profile。");
      this.db
        .prepare(
          `INSERT INTO image_generation_settings
           (singleton, enabled, active_profile_id, updated_at) VALUES (1, 0, ?, ?)`,
        )
        .run(first.id, new Date().toISOString());
    }
    const active = this.readProfile(this.requireSettingsRow().active_profile_id);
    const rememberedColumn = isLoginRow(active) ? "last_login_profile_id" : "last_api_profile_id";
    this.db
      .prepare(
        `UPDATE image_generation_settings SET ${rememberedColumn} = active_profile_id WHERE singleton = 1`,
      )
      .run();
    this.archiveInactiveApiProfiles();
    this.migrateApiProfiles();
  }

  private archiveInactiveApiProfiles(): void {
    if (!this.candidates) return;
    this.db.prepare(`UPDATE image_generation_profiles
      SET candidate_model_id = NULL, edit_candidate_model_id = NULL,
        candidate_detached = CASE WHEN provider IN ('codex', 'chatgpt_web') THEN 0 ELSE 1 END
      WHERE
        (provider IN ('codex', 'chatgpt_web')
          AND (candidate_model_id IS NOT NULL OR edit_candidate_model_id IS NOT NULL OR candidate_detached <> 0))
        OR (provider NOT IN ('codex', 'chatgpt_web')
          AND id <> (SELECT active_profile_id FROM image_generation_settings WHERE singleton = 1)
          AND (candidate_model_id IS NOT NULL OR edit_candidate_model_id IS NOT NULL OR candidate_detached = 0))`).run();
  }

  getSettings(): ImageGenerationSettingsSnapshot {
    const settings = this.requireSettingsRow();
    const profiles = this.db
      .prepare(
        `SELECT id, name, candidate_model_id, edit_candidate_model_id, candidate_detached, provider, endpoint, model, chat_model, supports_image_to_image, encrypted_api_key, created_at, updated_at
         FROM image_generation_profiles ORDER BY name COLLATE NOCASE, created_at, id`,
      )
      .all() as unknown as ProfileRow[];
    return {
      enabled: settings.enabled === 1,
      approvalMode: isImageGenerationApprovalMode(settings.approval_mode)
        ? settings.approval_mode
        : "always_ask",
      activeProfileId: settings.active_profile_id,
      profiles: profiles.map((row) => this.toProfileSnapshot(row)),
      apiKeyEncryptionAvailable: this.canReadLegacySecret(),
    };
  }

  setEnabled(
    enabled: boolean,
    options?: { /** Cloud sync may flip enabled before secrets are applied. */ skipApiKeyCheck?: boolean },
  ): ImageGenerationSettingsSnapshot {
    if (enabled) {
      const active = this.readProfile(this.requireSettingsRow().active_profile_id);
      if (active.candidate_detached) throw new Error("请先重新选择创意绘画生成模型。");
      if (!options?.skipApiKeyCheck) this.requireClientConfig(active);
    }
    this.db
      .prepare("UPDATE image_generation_settings SET enabled = ?, updated_at = ? WHERE singleton = 1")
      .run(enabled ? 1 : 0, new Date().toISOString());
    return this.getSettings();
  }

  setApprovalMode(approvalMode: ImageGenerationApprovalMode): ImageGenerationSettingsSnapshot {
    if (!isImageGenerationApprovalMode(approvalMode)) {
      throw new Error("创意绘画审批模式无效。");
    }
    this.db
      .prepare("UPDATE image_generation_settings SET approval_mode = ?, updated_at = ? WHERE singleton = 1")
      .run(approvalMode, new Date().toISOString());
    return this.getSettings();
  }

  saveSettings(
    input: ImageGenerationSettingsSaveInput,
    options?: { skipApiKeyCheck?: boolean },
  ): ImageGenerationSettingsSnapshot {
    if (input.enabled === undefined && input.approvalMode === undefined) {
      throw new Error("创意绘画设置无效。");
    }
    if (input.approvalMode !== undefined && !isImageGenerationApprovalMode(input.approvalMode)) {
      throw new Error("创意绘画审批模式无效。");
    }
    if (input.enabled !== undefined) {
      this.setEnabled(input.enabled, options);
    }
    if (input.approvalMode !== undefined) {
      this.setApprovalMode(input.approvalMode);
    }
    return this.getSettings();
  }

  saveProfile(
    input: ImageGenerationProfileSaveInput,
    options: { fromSync?: boolean; placeholder?: boolean; activeSelection?: boolean } = {},
  ): ImageGenerationProfileSnapshot {
    const id = input.id ? normalizeUuid(input.id) : randomUUID();
    const name = normalizeName(input.name);
    const existing = this.readProfileOptional(id);
    const incomingProvider = normalizeProvider(input.provider);
    const apiProfile = !isImageGenerationLoginProvider(incomingProvider);
    const selected = this.requireSettingsRow().active_profile_id === id;
    // Cloud may stage the final selected profile before switching the singleton in
    // the same transaction. Old profiles and v1 secret packets never stage a route.
    const stagedSelection = options.fromSync && options.activeSelection;
    if (this.candidates && apiProfile && !selected && !stagedSelection && !options.placeholder) {
      if (!options.fromSync) throw new Error("只能配置当前选用的创意绘画模型。");
      return this.disconnectCandidateProfile(
        id, name, { provider: incomingProvider, endpoint: "", model: "", name }, existing, true,
      );
    }
    if (input.disconnect !== undefined && typeof input.disconnect !== "boolean")
      throw new Error("创意绘画解绑请求无效。");
    if (input.disconnect) {
      if (!input.id || options.placeholder) throw new Error("请选择要解除绑定的创意绘画配置。");
      return this.disconnectCandidateProfile(id, name, input, existing, options.fromSync === true);
    }
    if (
      (existing?.candidate_model_id || existing?.candidate_detached) &&
      options.fromSync &&
      !input.candidateModelId
    )
      return this.toProfileSnapshot(existing); // A v1 record cannot erase a v2 binding or revive a detached profile.
    if (input.candidateModelId !== undefined || input.editCandidateModelId !== undefined) {
      return this.saveCandidateProfile(id, name, input, existing, options.fromSync === true);
    }
    if (existing?.candidate_model_id) throw new Error("请重新选择创意绘画候选模型。");
    const provider = normalizeProvider(input.provider);
    if (
      this.candidates &&
      !isImageGenerationLoginProvider(provider) &&
      !options.fromSync &&
      !options.placeholder
    )
      throw new Error("请在服务商中配置图片生成模型，再选择候选模型。");
    if (existing && this.candidates && isLoginRow(existing) !== isImageGenerationLoginProvider(provider))
      throw new Error("API 和登录配置不能互相覆盖，请切换生成来源。");
    const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    const legacyPull = this.candidates && options.fromSync && !isImageGenerationLoginProvider(provider);
    // A v1 credential can arrive separately, after the API target. Never invent a target for it.
    const keyOnly = legacyPull && apiKey && !input.endpoint && !input.model;
    if (keyOnly && (!existing?.endpoint || !existing.model || existing.provider !== provider)) {
      throw new Error("找不到旧版创意绘画凭据对应的目标，请手动绑定模型。");
    }
    const placeholder =
      this.candidates &&
      !isImageGenerationLoginProvider(provider) &&
      (options.placeholder || (legacyPull && !input.endpoint && !input.model && !apiKey));
    const endpoint = placeholder
      ? ""
      : normalizeEndpoint(keyOnly ? existing?.endpoint : input.endpoint, provider);
    const model = placeholder ? "" : normalizeImageModel(keyOnly ? existing?.model : input.model, provider);
    if (
      legacyPull &&
      existing?.encrypted_api_key &&
      !apiKey &&
      (provider !== existing.provider || endpoint !== existing.endpoint || model !== existing.model)
    ) {
      throw new Error("旧绘画配置的模型或地址已改变。请手动绑定模型，不能沿用原密钥。");
    }
    const chatModel = normalizeChatModel(
      input.chatModel ?? (existing?.provider === provider ? existing.chat_model : undefined),
      provider,
    );
    const supportsImageToImage =
      typeof input.supportsImageToImage === "boolean"
        ? input.supportsImageToImage
        : existing
          ? existing.supports_image_to_image === 1
          : defaultSupportsImageToImage(provider);
    const duplicate = this.db
      .prepare("SELECT id FROM image_generation_profiles WHERE name = ? COLLATE NOCASE AND id <> ?")
      .get(name, id) as { id: string } | undefined;
    if (duplicate) throw new Error(`创意绘画 Profile 名称已存在：${name}`);
    let encryptedApiKey = existing?.encrypted_api_key ?? "";
    if (provider === "codex" || provider === "chatgpt_web") encryptedApiKey = "";
    else if (apiKey) {
      if (!this.secretCodec || !this.canReadLegacySecret()) {
        throw new Error("系统加密不可用，无法保存创意绘画 API Key。");
      }
      encryptedApiKey = this.secretCodec.encrypt(apiKey);
    }
    const now = new Date().toISOString();
    if (existing) {
      this.db
        .prepare(
          `UPDATE image_generation_profiles SET name = ?, provider = ?, endpoint = ?, model = ?, chat_model = ?,
           supports_image_to_image = ?, encrypted_api_key = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          name,
          provider,
          endpoint,
          model,
          chatModel,
          supportsImageToImage ? 1 : 0,
          encryptedApiKey,
          now,
          id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO image_generation_profiles
           (id, name, provider, endpoint, model, chat_model, supports_image_to_image, encrypted_api_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          name,
          provider,
          endpoint,
          model,
          chatModel,
          supportsImageToImage ? 1 : 0,
          encryptedApiKey,
          now,
          now,
        );
    }
    if (options.fromSync && this.candidates && apiKey && !isImageGenerationLoginProvider(provider))
      this.migrateApiProfiles(id);
    return this.toProfileSnapshot(this.readProfile(id));
  }

  activateProfile(
    id: string,
    options?: {
      /** Cloud sync may activate a profile before its API key is pulled. */ skipApiKeyCheck?: boolean;
    },
  ): ImageGenerationSettingsSnapshot {
    const profile = this.readProfile(normalizeUuid(id));
    if (!options?.skipApiKeyCheck) {
      this.requireClientConfig(profile);
    }
    this.db.exec("SAVEPOINT image_generation_activate");
    try {
      this.db
        .prepare(
          `UPDATE image_generation_settings SET active_profile_id = ?, updated_at = ?,
           ${isLoginRow(profile) ? "last_login_profile_id" : "last_api_profile_id"} = ? WHERE singleton = 1`,
        )
        .run(profile.id, new Date().toISOString(), profile.id);
      this.archiveInactiveApiProfiles();
      this.db.exec("RELEASE SAVEPOINT image_generation_activate");
    } catch (error) {
      this.db.exec("ROLLBACK TO SAVEPOINT image_generation_activate; RELEASE SAVEPOINT image_generation_activate");
      throw error;
    }
    return this.getSettings();
  }

  /** Login uses the existing account pool; its transport profile is managed internally. */
  selectSource(input: ImageGenerationSourceInput): ImageGenerationSettingsSnapshot {
    if (input.source !== "api" && input.source !== "chatgpt_login") throw new Error("创意绘画来源无效。");
    if (input.route !== undefined && input.route !== "chatgpt_web" && input.route !== "codex")
      throw new Error("ChatGPT Login 生图方式无效。");
    const settings = this.getSettings();
    const active = settings.profiles.find((profile) => profile.id === settings.activeProfileId);
    const profiles = [...settings.profiles].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const stored = this.requireSettingsRow();
    const remembered = profiles.find(
      (profile) =>
        profile.id === (input.source === "api" ? stored.last_api_profile_id : stored.last_login_profile_id),
    );
    const route =
      input.route ??
      (active && isImageGenerationLoginProvider(active.provider)
        ? active.provider
        : ((remembered && isImageGenerationLoginProvider(remembered.provider)
            ? remembered.provider
            : undefined) ??
          profiles.find((profile) => isImageGenerationLoginProvider(profile.provider))?.provider ??
          "chatgpt_web"));
    const matches = (profile: ImageGenerationProfileSnapshot) =>
      input.source === "api" ? !isImageGenerationLoginProvider(profile.provider) : profile.provider === route;
    let profile =
      active && matches(active)
        ? active
        : remembered && matches(remembered)
          ? remembered
          : profiles.find(matches);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (!profile) {
        const provider = input.source === "api" ? "openai" : route;
        const baseName =
          input.source === "api"
            ? "Default OpenAI"
            : `ChatGPT Login · ${route === "codex" ? "Codex" : "Web"}`;
        let name = baseName;
        let suffix = 2;
        const names = new Set(profiles.map((item) => item.name.toLowerCase()));
        while (names.has(name.toLowerCase())) name = `${baseName} (${suffix++})`;
        profile = this.saveProfile(
          {
            name,
            provider,
            endpoint: defaultImageGenerationEndpoint(provider),
            model: defaultImageGenerationModel(provider),
            chatModel: defaultImageGenerationChatModel(provider),
          },
          { placeholder: true },
        );
      }
      // An unconfigured API can be selected for editing, but must not leave drawing enabled:
      // enabled integrations also read their config when constructing the agent prompt.
      this.activateProfile(profile.id, { skipApiKeyCheck: true });
      if (
        input.source === "api" &&
        (!profile.hasApiKey || (!profile.candidateModelId && !settings.apiKeyEncryptionAvailable))
      )
        this.setEnabled(false);
      else if (settings.enabled) this.getActiveClientConfig();
      const result = this.getSettings();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  deleteProfile(id: string): ImageGenerationSettingsSnapshot {
    const normalized = normalizeUuid(id);
    const settings = this.requireSettingsRow();
    if (settings.active_profile_id === normalized) throw new Error("不能删除当前激活的创意绘画 Profile。");
    const count = Number(
      (
        this.db.prepare("SELECT COUNT(*) AS count FROM image_generation_profiles").get() as {
          count: number | bigint;
        }
      ).count,
    );
    if (count <= 1) throw new Error("至少必须保留一个创意绘画 Profile。");
    this.db.prepare("DELETE FROM image_generation_profiles WHERE id = ?").run(normalized);
    return this.getSettings();
  }

  isGenerationAvailable(): boolean {
    if (!this.requireSettingsRow().enabled) return false;
    try {
      this.getActiveClientConfig();
      return true;
    } catch {
      return false;
    }
  }

  getActiveClientConfig(
    capability: ImageGenerationCapability = "image_generation",
  ): ImageGenerationClientConfig {
    const settings = this.requireSettingsRow();
    return this.requireClientConfig(this.readProfile(settings.active_profile_id), capability);
  }

  /** For the legacy sync envelope only. The renderer never receives a pending target or retained key. */
  getLegacyProfileForSync(profileId: string) {
    const id = normalizeUuid(profileId);
    if (this.candidates && id !== this.requireSettingsRow().active_profile_id) return undefined;
    const row = this.readProfileOptional(id);
    if (
      !row ||
      row.candidate_model_id ||
      row.candidate_detached ||
      isLoginRow(row) ||
      !row.endpoint ||
      !row.model
    )
      return undefined;
    try {
      const provider = normalizeProvider(row.provider);
      return {
        provider,
        endpoint: normalizeEndpoint(row.endpoint, provider),
        model: normalizeImageModel(row.model, provider),
        chatModel: row.chat_model,
        supportsImageToImage: row.supports_image_to_image === 1,
      };
    } catch {
      return undefined;
    }
  }

  /** The candidate store owns credentials after migration. Never export retained rollback copies. */
  listProfileSecrets(): ImageGenerationProfileSecret[] {
    if (this.candidates) return [];
    const rows = this.db
      .prepare(
        `SELECT id, encrypted_api_key FROM image_generation_profiles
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
    const existing = this.readProfileOptional(id);
    if (existing?.candidate_model_id || existing?.candidate_detached) return;
    const result = this.db
      .prepare("UPDATE image_generation_profiles SET encrypted_api_key = '', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
    if (result.changes === 0) {
      throw new Error(`创意绘画 Profile 不存在：${id}`);
    }
  }

  createArtifact(input: {
    threadId: string;
    toolUseId?: string;
    prompt: string;
    parameters: Omit<ImageGenerationToolInput, "prompt">;
    config: ImageGenerationClientConfig;
    workspacePath: string;
    generationRoot: string;
  }): ImageGenerationArtifact {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO image_generation_artifacts
         (id, thread_id, tool_use_id, status, prompt, parameters_json, provider, profile_name,
          model, workspace_path, generation_root, images_json, created_at, updated_at)
         VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(
        id,
        input.threadId,
        input.toolUseId ?? null,
        input.prompt,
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

  recordArtifactAccount(id: string, account: ImageGenerationAccount): ImageGenerationArtifact {
    const artifact = this.getArtifact(id);
    const accounts = artifact.accounts ?? [];
    if (!accounts.some((item) => item.id === account.id)) {
      this.db
        .prepare("UPDATE image_generation_artifacts SET accounts_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify([...accounts, account]), new Date().toISOString(), id);
    }
    return this.getArtifact(id);
  }

  completeArtifact(id: string, images: GeneratedImageFile[]): ImageGenerationArtifact {
    this.updateArtifact(id, "completed", images);
    return this.getArtifact(id);
  }

  failArtifact(
    id: string,
    code: string,
    message: string,
    partialImages: GeneratedImageFile[] = [],
  ): ImageGenerationArtifact {
    this.updateArtifact(id, "failed", partialImages, code, message);
    return this.getArtifact(id);
  }

  getArtifact(id: string): ImageGenerationArtifact {
    const row = this.db.prepare("SELECT * FROM image_generation_artifacts WHERE id = ?").get(id) as unknown as
      | ArtifactRow
      | undefined;
    if (!row) throw new Error(`创意绘画产物不存在：${id}`);
    return toArtifact(row);
  }

  listArtifacts(threadId: string): ImageGenerationArtifact[] {
    const id = threadId.trim();
    if (!id) throw new Error("threadId 不能为空。");
    const rows = this.db
      .prepare(
        "SELECT * FROM image_generation_artifacts WHERE thread_id = ? ORDER BY created_at DESC, id DESC",
      )
      .all(id) as unknown as ArtifactRow[];
    return rows.map(toArtifact);
  }

  private updateArtifact(
    id: string,
    status: ImageGenerationArtifactStatus,
    images: GeneratedImageFile[],
    errorCode?: string,
    errorMessage?: string,
  ): void {
    this.db
      .prepare(
        `UPDATE image_generation_artifacts SET status = ?, images_json = ?, error_code = ?,
         error_message = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        status,
        JSON.stringify(images),
        errorCode ?? null,
        errorMessage ?? null,
        new Date().toISOString(),
        id,
      );
  }

  private ensureProfileColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(image_generation_profiles)").all() as Array<{
      name: string;
    }>;
    const names = new Set(columns.map((column) => column.name));
    for (const column of ["candidate_model_id", "edit_candidate_model_id"]) {
      if (!names.has(column)) this.db.exec(`ALTER TABLE image_generation_profiles ADD COLUMN ${column} TEXT`);
    }
    if (!names.has("candidate_detached")) {
      this.db.exec(`ALTER TABLE image_generation_profiles
        ADD COLUMN candidate_detached INTEGER NOT NULL DEFAULT 0 CHECK(candidate_detached IN (0, 1))`);
    }
    if (!names.has("supports_image_to_image")) {
      this.db.exec(
        `ALTER TABLE image_generation_profiles
         ADD COLUMN supports_image_to_image INTEGER NOT NULL DEFAULT 0
         CHECK(supports_image_to_image IN (0, 1))`,
      );
    }
    if (!names.has("chat_model")) {
      this.db.exec("ALTER TABLE image_generation_profiles ADD COLUMN chat_model TEXT NOT NULL DEFAULT ''");
    }
  }

  /**
   * Login profiles saved before chat_model existed. Codex rows could only hold "gpt-image-2" (the old
   * allow-list), and Web rows held the same value, so only that legacy image model is remapped.
   */
  private migrateLoginProfiles(): void {
    const rows = this.db
      .prepare(
        "SELECT id, provider, model, chat_model FROM image_generation_profiles WHERE provider IN ('codex', 'chatgpt_web')",
      )
      .all() as Array<Pick<ProfileRow, "id" | "provider" | "model" | "chat_model">>;
    for (const row of rows) {
      const provider = normalizeProvider(row.provider);
      const chatModel = row.chat_model || defaultImageGenerationChatModel(provider);
      const model = provider === "chatgpt_web" ? "" : remapLegacyImageGenerationModel(provider, row.model);
      if (model === row.model && chatModel === row.chat_model) continue;
      this.db
        .prepare("UPDATE image_generation_profiles SET model = ?, chat_model = ? WHERE id = ?")
        .run(model, chatModel, row.id);
    }
  }

  /** Resolve each operation independently. An edit must never reuse a generation-only credential. */
  private candidateRoute(id: string | null, capability: ImageGenerationCapability): ResolvedMediaCandidate {
    if (!id || !this.candidates)
      throw new Error(
        capability === "image_edit" ? "请在创意绘画中选择图片编辑模型。" : "请在创意绘画中选择图片生成模型。",
      );
    const route = this.candidates.resolve(id, capability);
    if (route.candidateModelId !== id || !route.capabilities.includes(capability))
      throw new Error("创意绘画候选模型能力不匹配，请重新选择。");
    const provider = imageProviderForProtocol(route.apiCompat);
    if (!route.apiKey?.trim()) throw new Error("请先在服务商中配置创意绘画模型的 API Key。");
    if (!route.endpoint || normalizeEndpoint(route.endpoint, provider) !== route.endpoint.replace(/\/+$/, ""))
      throw new Error("创意绘画端点无效，请重新配置服务商地址。");
    normalizeModel(route.modelId);
    return route;
  }

  private displayRoute(
    id: string | null,
    capability: ImageGenerationCapability,
  ): ResolvedMediaCandidate | undefined {
    if (!id) return undefined;
    try {
      return this.candidateRoute(id, capability);
    } catch {
      // A broken reference remains visible and repairable. Never return error text containing credentials.
      return undefined;
    }
  }

  private disconnectCandidateProfile(
    id: string,
    name: string,
    input: ImageGenerationProfileSaveInput,
    existing: ProfileRow | undefined,
    fromSync: boolean,
  ): ImageGenerationProfileSnapshot {
    const provider = normalizeProvider(input.provider);
    if ((existing && isLoginRow(existing)) || isImageGenerationLoginProvider(provider))
      throw new Error("登录配置没有需要解除的 API 模型绑定。");
    if (input.apiKey !== undefined || input.editCandidateModelId !== undefined)
      throw new Error("创意绘画解绑请求无效。");
    if (
      !fromSync &&
      (!existing ||
        (!existing.candidate_model_id && !existing.edit_candidate_model_id) ||
        input.candidateModelId !== (existing.candidate_model_id ?? undefined) ||
        input.expectedUpdatedAt !== existing.updated_at)
    ) {
      throw new Error("创意绘画绑定已改变，请刷新重试。");
    }
    if (
      fromSync &&
      existing?.candidate_detached &&
      !existing.candidate_model_id &&
      !existing.edit_candidate_model_id
    )
      return this.toProfileSnapshot(existing);

    const now = new Date().toISOString();
    this.db.exec("SAVEPOINT image_generation_disconnect");
    try {
      if (existing) {
        const result = this.db
          .prepare(`UPDATE image_generation_profiles
            SET candidate_model_id = NULL, edit_candidate_model_id = NULL, candidate_detached = 1, updated_at = ?
            WHERE id = ? AND updated_at = ?`)
          .run(now, id, existing.updated_at);
        if (Number(result.changes) !== 1) throw new Error("创意绘画绑定已改变，请刷新重试。");
      } else {
        this.db
          .prepare(`INSERT INTO image_generation_profiles
            (id, name, provider, endpoint, model, candidate_detached, created_at, updated_at)
            VALUES (?, ?, ?, '', '', 1, ?, ?)`)
          .run(id, name, provider, now, now);
      }
      this.db
        .prepare(`UPDATE image_generation_settings SET enabled = 0, updated_at = ?
          WHERE singleton = 1 AND active_profile_id = ? AND enabled = 1`)
        .run(now, id);
      this.db.exec("RELEASE SAVEPOINT image_generation_disconnect");
    } catch (error) {
      this.db.exec("ROLLBACK TO SAVEPOINT image_generation_disconnect");
      this.db.exec("RELEASE SAVEPOINT image_generation_disconnect");
      throw error;
    }
    return this.toProfileSnapshot(this.readProfile(id));
  }

  private saveCandidateProfile(
    id: string,
    name: string,
    input: ImageGenerationProfileSaveInput,
    existing: ProfileRow | undefined,
    fromSync: boolean,
  ): ImageGenerationProfileSnapshot {
    if (input.apiKey?.trim()) throw new Error("请在服务商中配置 API Key。");
    if (
      !fromSync &&
      input.expectedUpdatedAt !== undefined &&
      input.expectedUpdatedAt !== existing?.updated_at
    )
      throw new Error("创意绘画绑定已改变，请刷新重试。");
    if (isImageGenerationLoginProvider(input.provider) || (existing && isLoginRow(existing)))
      throw new Error("登录配置不能绑定 API 候选模型。");
    const generation = normalizeCandidateId(input.candidateModelId);
    const edit =
      input.editCandidateModelId === undefined ? null : normalizeCandidateId(input.editCandidateModelId);
    // Resolve changed bindings before the single write. Changing one purpose must not revalidate or
    // remove the other purpose's saved reference, e.g. when its provider is temporarily disabled.
    const route =
      fromSync || generation === existing?.candidate_model_id
        ? this.displayRoute(generation, "image_generation")
        : this.candidateRoute(generation, "image_generation");
    if (edit && !fromSync && edit !== existing?.edit_candidate_model_id)
      this.candidateRoute(edit, "image_edit");
    const provider = route ? imageProviderForProtocol(route.apiCompat) : normalizeProvider(input.provider);
    const duplicate = this.db
      .prepare("SELECT id FROM image_generation_profiles WHERE name = ? COLLATE NOCASE AND id <> ?")
      .get(name, id);
    if (duplicate) throw new Error(`创意绘画 Profile 名称已存在：${name}`);
    const now = new Date().toISOString();
    // The v1 columns are NOT NULL. Leave them empty for new references; preserve legacy rows for rollback.
    this.db
      .prepare(`INSERT INTO image_generation_profiles
      (id, name, candidate_model_id, edit_candidate_model_id, provider, endpoint, model, chat_model,
       supports_image_to_image, encrypted_api_key, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '', '', '', ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, candidate_model_id = excluded.candidate_model_id,
        edit_candidate_model_id = excluded.edit_candidate_model_id, candidate_detached = 0, updated_at = excluded.updated_at`)
      .run(id, name, generation, edit, provider, edit ? 1 : 0, now, now);
    return this.toProfileSnapshot(this.readProfile(id));
  }

  /** Credentials stay encrypted in the legacy row. No migration step contacts a model. */
  private migrateApiProfiles(onlyId?: string): void {
    if (!this.candidates) return;
    const profiles = this.db
      .prepare(`SELECT * FROM image_generation_profiles
      WHERE provider NOT IN ('codex', 'chatgpt_web') AND candidate_model_id IS NULL AND candidate_detached = 0
      AND id = (SELECT active_profile_id FROM image_generation_settings WHERE singleton = 1)
      AND (? IS NULL OR id = ?)`)
      .all(onlyId ?? null, onlyId ?? null) as unknown as ProfileRow[];
    for (const row of profiles) {
      // A pristine install has one empty placeholder. It must not create or select a provider.
      if (!row.encrypted_api_key && row.id === DEFAULT_IMAGE_PROFILE_ID) continue;
      let boundId: string | undefined;
      try {
        const provider = normalizeProvider(row.provider);
        if (isImageGenerationLoginProvider(provider)) continue;
        if (!row.encrypted_api_key) throw new Error("Missing image credential");
        const apiKey = this.decryptStoredApiKey(row.encrypted_api_key);
        const endpoint = normalizeEndpoint(row.endpoint, provider);
        if (!apiKey.trim() || !row.endpoint || row.endpoint.replace(/\/+$/, "") !== endpoint)
          throw new Error("Invalid image configuration");
        const edit = row.supports_image_to_image === 1;
        const candidateModelId = this.candidates.migrate({
          feature: "image",
          profileId: row.id,
          name: row.name,
          endpoint,
          modelId: normalizeModel(row.model),
          apiCompat: IMAGE_PROTOCOL[provider],
          apiKey,
          capabilities: edit ? ["image_generation", "image_edit"] : ["image_generation"],
        });
        const route = this.candidateRoute(candidateModelId, "image_generation");
        if (
          route.apiKey !== apiKey ||
          route.endpoint.replace(/\/+$/, "") !== endpoint ||
          route.modelId !== row.model ||
          route.apiCompat !== IMAGE_PROTOCOL[provider] ||
          (edit && !route.capabilities.includes("image_edit"))
        )
          throw new Error("Migrated image route did not match");
        const result = this.db
          .prepare(`UPDATE image_generation_profiles
          SET candidate_model_id = ?, edit_candidate_model_id = ?
          WHERE id = ? AND candidate_model_id IS NULL AND candidate_detached = 0 AND updated_at = ?`)
          .run(candidateModelId, edit ? candidateModelId : null, row.id, row.updated_at);
        if (Number(result.changes) !== 1) throw new Error("Image profile changed during migration");
        boundId = candidateModelId;
        this.candidates.markBound("image", row.id, candidateModelId);
      } catch {
        if (boundId)
          this.db
            .prepare(`UPDATE image_generation_profiles SET candidate_model_id = NULL,
          edit_candidate_model_id = NULL WHERE id = ? AND candidate_model_id = ? AND updated_at = ?`)
            .run(row.id, boundId, row.updated_at);
        this.candidates.markPending("image", row.id);
      }
    }
  }

  private requireClientConfig(
    row: ProfileRow,
    capability: ImageGenerationCapability = "image_generation",
  ): ImageGenerationClientConfig {
    if (row.candidate_model_id || row.candidate_detached || (this.candidates && !isLoginRow(row))) {
      const editing = capability === "image_edit";
      const route = this.candidateRoute(
        editing ? row.edit_candidate_model_id : row.candidate_model_id,
        capability,
      );
      const edit = editing ? route : this.displayRoute(row.edit_candidate_model_id, "image_edit");
      return {
        profileId: row.id,
        // New history and approval labels should name the actual provider, not the old profile card.
        profileName: route.providerName,
        candidateModelId: route.candidateModelId,
        providerId: route.providerId,
        apiCompat: route.apiCompat,
        endpointId: route.endpointId,
        provider: imageProviderForProtocol(route.apiCompat),
        endpoint: route.endpoint.replace(/\/+$/, ""),
        model: route.modelId,
        chatModel: "",
        supportsImageToImage: Boolean(edit),
        ...(edit ? { editProvider: imageProviderForProtocol(edit.apiCompat), editModel: edit.modelId } : {}),
        apiKey: route.apiKey,
        ...(route.proxyUrl ? { proxyUrl: route.proxyUrl } : {}),
      };
    }
    if (capability === "image_edit" && !row.supports_image_to_image)
      throw new Error("当前创意绘画配置未开启图片编辑。");
    if (row.provider !== "codex" && row.provider !== "chatgpt_web" && !row.encrypted_api_key)
      throw new Error(`创意绘画 Profile “${row.name}” 尚未配置 API Key。`);
    const apiKey =
      row.provider === "codex" || row.provider === "chatgpt_web"
        ? ""
        : this.decryptStoredApiKey(row.encrypted_api_key);
    return {
      profileId: row.id,
      profileName: row.name,
      provider: normalizeProvider(row.provider),
      endpoint: row.endpoint,
      model: normalizeImageModel(row.model, normalizeProvider(row.provider)),
      chatModel: normalizeChatModel(row.chat_model, normalizeProvider(row.provider)),
      supportsImageToImage: row.supports_image_to_image === 1,
      apiKey,
    };
  }

  private canReadLegacySecret(): boolean {
    try {
      return this.secretCodec?.isAvailable() ?? false;
    } catch {
      return false;
    }
  }

  private decryptStoredApiKey(stored: string): string {
    if (!this.secretCodec || !this.canReadLegacySecret()) {
      throw new Error("系统加密不可用，无法读取创意绘画 API Key。");
    }
    try {
      return this.secretCodec.decrypt(stored);
    } catch {
      throw new Error("创意绘画 API Key 解密失败，请在服务商中重新配置。");
    }
  }

  private ensureCodexProvider(): void {
    const row = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'image_generation_profiles'")
      .get() as { sql: string };
    if (row.sql.includes("'chatgpt_web'") || !row.sql.includes("'openai_compatible'")) return;
    // SQLite cannot alter CHECK constraints. Rebuild atomically, keeping the active profile FK.
    const columns = [
      "id",
      "name",
      "candidate_model_id",
      "edit_candidate_model_id",
      "candidate_detached",
      "provider",
      "endpoint",
      "model",
      "chat_model",
      "supports_image_to_image",
      "encrypted_api_key",
      "created_at",
      "updated_at",
    ].join(", ");
    this.db.exec("PRAGMA foreign_keys = OFF");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        row.sql
          .replace(
            /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?image_generation_profiles["`]?/i,
            "CREATE TABLE image_generation_profiles_next",
          )
          .replace(/'openai_compatible'(?:,\s*'codex')?/, "'openai_compatible', 'codex', 'chatgpt_web'"),
      );
      this.db.exec(`INSERT INTO image_generation_profiles_next (${columns})
        SELECT ${columns} FROM image_generation_profiles;
        DROP TABLE image_generation_profiles;
        ALTER TABLE image_generation_profiles_next RENAME TO image_generation_profiles;`);
      if (this.db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error("创意绘画配置迁移外键校验失败。");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON");
    }
  }

  private readSettingsRow(): SettingsRow | undefined {
    return this.db
      .prepare(
        "SELECT enabled, approval_mode, active_profile_id, last_api_profile_id, last_login_profile_id FROM image_generation_settings WHERE singleton = 1",
      )
      .get() as SettingsRow | undefined;
  }

  private requireSettingsRow(): SettingsRow {
    const row = this.readSettingsRow();
    if (!row) throw new Error("创意绘画全局设置缺失。");
    return row;
  }

  private readProfileOptional(id: string): ProfileRow | undefined {
    return this.db
      .prepare(
        `SELECT id, name, candidate_model_id, edit_candidate_model_id, candidate_detached, provider, endpoint, model, chat_model, supports_image_to_image, encrypted_api_key, created_at, updated_at
         FROM image_generation_profiles WHERE id = ?`,
      )
      .get(id) as unknown as ProfileRow | undefined;
  }

  private readProfile(id: string): ProfileRow {
    const row = this.readProfileOptional(id);
    if (!row) throw new Error(`创意绘画 Profile 不存在：${id}`);
    return row;
  }

  private toProfileSnapshot(row: ProfileRow): ImageGenerationProfileSnapshot {
    if (row.candidate_model_id || row.candidate_detached || (this.candidates && !isLoginRow(row))) {
      const generation = this.displayRoute(row.candidate_model_id, "image_generation");
      const edit = this.displayRoute(row.edit_candidate_model_id, "image_edit");
      // Unknown v1 protocols are non-routable. The API placeholder exists only to render a repair action.
      const provider = isImageGenerationProvider(row.provider) ? row.provider : "openai_compatible";
      return {
        id: row.id,
        name: row.name,
        ...(row.candidate_model_id ? { candidateModelId: row.candidate_model_id } : {}),
        ...(row.edit_candidate_model_id ? { editCandidateModelId: row.edit_candidate_model_id } : {}),
        ...(generation
          ? { providerName: generation.providerName }
          : row.candidate_detached
            ? { disconnected: true }
            : { candidateUnavailable: true }),
        ...(edit
          ? {
              editProviderName: edit.providerName,
              editProvider: imageProviderForProtocol(edit.apiCompat),
              editModel: edit.modelId,
            }
          : row.edit_candidate_model_id
            ? { editCandidateUnavailable: true }
            : {}),
        provider: generation ? imageProviderForProtocol(generation.apiCompat) : provider,
        endpoint: generation?.endpoint ?? "",
        model: generation?.modelId ?? "",
        chatModel: "",
        supportsImageToImage: Boolean(edit),
        hasApiKey: Boolean(generation),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    }
    return {
      id: row.id,
      name: row.name,
      provider: normalizeProvider(row.provider),
      endpoint: row.endpoint,
      model: row.model,
      chatModel: row.chat_model,
      supportsImageToImage: row.supports_image_to_image === 1,
      hasApiKey: Boolean(row.encrypted_api_key),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

function isLoginRow(row: ProfileRow): boolean {
  return isImageGenerationProvider(row.provider) && isImageGenerationLoginProvider(row.provider);
}

function normalizeCandidateId(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 512)
    throw new Error("请选择有效的创意绘画候选模型。");
  return value.trim();
}

function normalizeUuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new Error("创意绘画 Profile ID 无效。");
  }
  return value.toLowerCase();
}

function normalizeName(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("创意绘画 Profile 名称不能为空。");
  const name = value.trim();
  if (name.length > 80) throw new Error("创意绘画 Profile 名称不能超过 80 个字符。");
  return name;
}

function normalizeProvider(value: unknown): ImageGenerationProvider {
  if (!isImageGenerationProvider(value)) throw new Error("创意绘画供应商渠道无效。");
  return value;
}

function normalizeEndpoint(value: unknown, provider: ImageGenerationProvider): string {
  if (provider === "codex" || provider === "chatgpt_web") {
    const fixed = defaultImageGenerationEndpoint(provider);
    if (value && value !== fixed)
      throw new Error("Codex 登录生图使用固定地址，不能向自定义地址发送登录凭证。");
    return fixed;
  }
  const raw = typeof value === "string" ? value.trim() : "";
  const endpoint = raw || defaultImageGenerationEndpoint(provider);
  if (!endpoint) throw new Error("创意绘画 Base URL 不能为空。");
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error("创意绘画 Base URL 无效。");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("创意绘画 Base URL 必须使用 HTTP 或 HTTPS。");
  }
  if (parsed.username || parsed.password) throw new Error("创意绘画地址不能包含登录凭据。");
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
}

function normalizeModel(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("创意绘画模型不能为空。");
  const model = value.trim();
  if (model.length > 256) throw new Error("创意绘画模型不能超过 256 个字符。");
  return model;
}

/** Web route ignores any image model: the server chooses it, so the field is stored empty. */
function normalizeImageModel(value: unknown, provider: ImageGenerationProvider): string {
  if (provider === "chatgpt_web") return "";
  const model = normalizeModel(value);
  if (provider === "codex" && !imageGenerationImageModelOptions(provider).includes(model))
    throw new Error(`Codex 登录生图不支持图片模型：${model}`);
  return model;
}

/** API providers have no chat model and store empty; login routes fall back to their default when unset. */
function normalizeChatModel(value: unknown, provider: ImageGenerationProvider): string {
  if (!isImageGenerationLoginProvider(provider)) return "";
  if (value === undefined || (typeof value === "string" && !value.trim()))
    return defaultImageGenerationChatModel(provider);
  const model = normalizeModel(value);
  if (/\s/.test(model)) throw new Error("对话模型不能包含空白字符。");
  return model;
}

function parseJsonObject<T extends object>(raw: string, fallback: T): T {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function toArtifact(row: ArtifactRow): ImageGenerationArtifact {
  const provider = normalizeProvider(row.provider);
  const status: ImageGenerationArtifactStatus =
    row.status === "completed" || row.status === "failed" ? row.status : "running";
  return {
    id: row.id,
    threadId: row.thread_id,
    ...(row.tool_use_id ? { toolUseId: row.tool_use_id } : {}),
    status,
    prompt: row.prompt,
    parameters: parseJsonObject(row.parameters_json, {}),
    provider,
    profileName: row.profile_name,
    accounts: parseJsonArray<ImageGenerationAccount>(row.accounts_json),
    model: row.model,
    workspacePath: row.workspace_path,
    generationRoot: row.generation_root,
    images: parseJsonArray<GeneratedImageFile>(row.images_json),
    ...(row.error_code ? { errorCode: row.error_code } : {}),
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
