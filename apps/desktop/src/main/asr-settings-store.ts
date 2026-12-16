import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { parseUpstreamProxyUrl } from "@eco/gateway";
import {
  DOUBAO_ASR_DEFAULT_ENDPOINT,
  DOUBAO_ASR_REALTIME_MODEL,
  type AsrCandidateProtocol,
  asrProtocol,
  isAsrApiMode,
  legacyAsrProtocol,
  normalizeAsrSystemPrompt,
} from "../shared/asr";
import type {
  AsrApiMode,
  AsrInputDeviceSaveInput,
  AsrProfileSaveInput,
  AsrProfileSnapshot,
  AsrProfilesSnapshot,
  AsrSettingsInput,
  AsrSettingsSnapshot,
  AsrSettingsStatus,
} from "../shared/ipc";
import type { MediaCandidateService, ResolvedMediaCandidate } from "./media-candidates";

/** Private to main. Not an IPC response, a persistent profile or a cloud payload. */
export interface AsrClientConfig {
  endpoint: string;
  apiMode: AsrApiMode;
  model: string;
  systemPrompt: string;
  apiKey: string;
  apiCompat?: AsrCandidateProtocol;
  candidateModelId?: string;
  targetId?: string;
  proxyUrl?: string;
}

export function normalizeAsrProxyUrl(raw?: string): string | undefined {
  try {
    const value = parseUpstreamProxyUrl(raw);
    if (!value) return undefined;
    const proxy = new URL(value);
    if ((proxy.pathname && proxy.pathname !== "/") || proxy.hash || proxy.search) {
      throw new Error("invalid proxy path");
    }
    decodeURIComponent(proxy.username);
    decodeURIComponent(proxy.password);
    return value;
  } catch {
    // The generic proxy parser may include raw credentials in its error.
    throw new Error("语音识别代理地址无效，请检查服务商代理设置。");
  }
}

/** Accept only a provider-resolved root. Do not infer the transport from a newly bound model name. */
export function asrCandidateConfig(route: ResolvedMediaCandidate, systemPrompt = ""): AsrClientConfig {
  const { apiMode, apiCompat } = asrProtocol(route.apiCompat);
  if (!route.capabilities.includes("asr") || !route.candidateModelId.trim()) {
    throw new Error("该候选模型尚未声明语音识别能力，请检查服务商配置。");
  }
  if (!route.apiKey.trim()) throw new Error("语音识别服务商密钥不可用，请前往服务商设置。");
  let url: URL;
  try {
    url = new URL(route.endpoint);
  } catch {
    throw new Error("语音识别端点地址无效，请检查服务商设置。");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("语音识别端点必须使用不含凭据和查询参数的 HTTP(S) 地址。");
  }
  const endpoint = url.toString().replace(/\/+$/, "");
  const model = normalizeAsrModel(route.modelId, apiMode);
  const proxyUrl = normalizeAsrProxyUrl(route.proxyUrl);
  const proxy = proxyUrl && new URL(proxyUrl);
  const proxyTarget = proxy ? proxy.protocol + "//" + proxy.host : null;
  // A credential rotation should work between capture and submit; a changed upstream or proxy destination should not.
  const targetId = createHash("sha256")
    .update(
      JSON.stringify([
        route.providerId,
        route.candidateModelId,
        route.endpointId,
        endpoint,
        apiCompat,
        model,
        proxyTarget,
      ]),
    )
    .digest("hex");
  return {
    endpoint,
    apiMode,
    apiCompat,
    model,
    systemPrompt: normalizeAsrSystemPrompt(systemPrompt),
    apiKey: route.apiKey,
    candidateModelId: route.candidateModelId,
    targetId,
    ...(proxyUrl ? { proxyUrl } : {}),
  };
}

export const ASR_MODEL = "qwen3-asr-flash";
export const MAX_ASR_MODEL_LENGTH = 256;
export const MAX_ASR_PROFILE_NAME_LENGTH = 80;
export const MAX_ASR_INPUT_DEVICE_ID_LENGTH = 512;
export const DEFAULT_ASR_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1";
export const DEFAULT_ASR_API_MODE: AsrApiMode = "chat_completions";
export const DEFAULT_ASR_PROFILE_ID = "00000000-0000-4000-8000-000000000001";
export const DEFAULT_ASR_PROFILE_NAME = "Default";
const DOUBAO_ASR_MODEL_PATTERN = /^[A-Za-z0-9._-]+$/;

export type {
  AsrApiMode,
  AsrInputDeviceSaveInput,
  AsrProfileSaveInput,
  AsrProfileSnapshot,
  AsrProfilesSnapshot,
  AsrSettingsInput,
  AsrSettingsSnapshot,
  AsrSettingsStatus,
};

export interface AsrSecretCodec {
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(value: string): string;
}

interface AsrProfileRow {
  /** NULL is a legacy/unassigned row; "" is an explicit disconnect and never migrates. */
  candidate_model_id: string | null;
  id: string;
  name: string;
  endpoint: string;
  api_mode: string;
  model: string;
  system_prompt: string;
  encrypted_api_key: string;
  created_at: string;
  updated_at: string;
}

interface AsrGlobalSettingsRow {
  active_profile_id: string;
  input_device_id: string | null;
}

export function normalizeAsrApiMode(value: unknown): AsrApiMode {
  return isAsrApiMode(value) ? value : DEFAULT_ASR_API_MODE;
}

function validateAsrApiMode(value: unknown): AsrApiMode {
  if (value === undefined) return DEFAULT_ASR_API_MODE;
  if (isAsrApiMode(value)) return value;
  throw new Error("ASR API 模式无效。");
}

export function normalizeAsrEndpoint(value: unknown, apiMode?: AsrApiMode): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    return apiMode === "doubao" ? DOUBAO_ASR_DEFAULT_ENDPOINT : DEFAULT_ASR_ENDPOINT;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("ASR Base URL 无效。");
  }
  if (parsed.username || parsed.password) {
    throw new Error("ASR Base URL 不得包含登录凭据。");
  }
  parsed.search = "";
  parsed.hash = "";
  if (apiMode === "doubao") {
    if (parsed.protocol === "wss:") parsed.protocol = "https:";
    else if (parsed.protocol === "ws:") parsed.protocol = "http:";
    else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("ASR Base URL 必须使用 HTTP、HTTPS、WS 或 WSS。");
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("ASR Base URL 必须使用 HTTP 或 HTTPS。");
  }
  let pathname = parsed.pathname.replace(/(?:\/chat\/completions)+\/?$/i, "");
  pathname = pathname.replace(/(?:\/audio\/transcriptions)+\/?$/i, "");
  if (apiMode === "doubao") {
    pathname = pathname.replace(/(?:\/api\/v3\/speech-to-text\/realtime)+\/?$/i, "");
    pathname = pathname.replace(/(?:\/api\/v3\/auc\/bigmodel\/recognize\/flash)+\/?$/i, "");
    pathname = pathname.replace(/(?:\/api\/v3\/auc\/bigmodel\/idle\/(?:submit|query))+\/?$/i, "");
    pathname = pathname.replace(/(?:\/api\/v3\/auc\/bigmodel\/(?:submit|query))+\/?$/i, "");
  }
  parsed.pathname = pathname || "/";
  return parsed.toString().replace(/\/+$/, "");
}

export function normalizeAsrModel(value: unknown, apiMode?: AsrApiMode): string {
  if (value === undefined) return apiMode === "doubao" ? DOUBAO_ASR_REALTIME_MODEL : ASR_MODEL;
  if (typeof value !== "string") throw new Error("ASR 模型必须是字符串。");
  const model = value.trim();
  if (!model) throw new Error("ASR 模型不能为空。");
  if (model.length > MAX_ASR_MODEL_LENGTH) {
    throw new Error(`ASR 模型不能超过 ${MAX_ASR_MODEL_LENGTH} 个字符。`);
  }
  if (apiMode === "doubao" && !DOUBAO_ASR_MODEL_PATTERN.test(model)) {
    throw new Error("豆包语音模型（资源 ID）只能包含字母、数字、点、下划线或连字符。");
  }
  return model;
}

export function normalizeAsrProfileName(value: unknown): string {
  if (typeof value !== "string") throw new Error("ASR profile 名称必须是字符串。");
  const name = value.trim();
  if (!name) throw new Error("ASR profile 名称不能为空。");
  if (name.length > MAX_ASR_PROFILE_NAME_LENGTH) {
    throw new Error(`ASR profile 名称不能超过 ${MAX_ASR_PROFILE_NAME_LENGTH} 个字符。`);
  }
  return name;
}

function normalizeProfileId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new Error("ASR profile ID 必须是有效 UUID。");
  }
  return value.toLowerCase();
}

function normalizeInputDeviceId(input: AsrInputDeviceSaveInput): string | null {
  if (input.inputDeviceId === undefined || input.inputDeviceId === null) return null;
  if (typeof input.inputDeviceId !== "string") throw new Error("ASR 输入设备 ID 必须是字符串。");
  const inputDeviceId = input.inputDeviceId.trim();
  if (!inputDeviceId) return null;
  if (inputDeviceId.length > MAX_ASR_INPUT_DEVICE_ID_LENGTH) {
    throw new Error(`ASR 输入设备 ID 不能超过 ${MAX_ASR_INPUT_DEVICE_ID_LENGTH} 个字符。`);
  }
  return inputDeviceId;
}

export function defaultAsrSettings(encryptionAvailable = false): AsrSettingsSnapshot {
  return {
    endpoint: DEFAULT_ASR_ENDPOINT,
    apiMode: DEFAULT_ASR_API_MODE,
    model: ASR_MODEL,
    systemPrompt: "",
    hasApiKey: false,
    apiKeyEncryptionAvailable: encryptionAvailable,
  };
}

export async function createAsrSettingsStore(
  dbPath: string,
  secretCodec?: AsrSecretCodec,
  candidates?: MediaCandidateService,
): Promise<AsrSettingsStore> {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(dbPath);
  const store = new AsrSettingsStore(db, secretCodec, candidates);
  try {
    store.initialize();
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}

export class AsrSettingsStore {
  constructor(
    private readonly db: DatabaseSyncType,
    private readonly secretCodec?: AsrSecretCodec,
    private readonly candidates?: MediaCandidateService,
  ) {}

  initialize(): void {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS asr_settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS asr_profiles (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(name) BETWEEN 1 AND 80),
          name_key TEXT NOT NULL UNIQUE,
          endpoint TEXT NOT NULL,
          api_mode TEXT NOT NULL CHECK(api_mode IN ('chat_completions', 'audio_transcriptions', 'doubao')),
          model TEXT NOT NULL,
          system_prompt TEXT NOT NULL,
          encrypted_api_key TEXT NOT NULL DEFAULT '',
          candidate_model_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS asr_global_settings (
          singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
          active_profile_id TEXT NOT NULL,
          input_device_id TEXT,
          updated_at TEXT NOT NULL,
          FOREIGN KEY(active_profile_id) REFERENCES asr_profiles(id)
        );
      `);

      const schema = this.db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'asr_profiles'")
        .get() as { sql: string } | undefined;
      if (schema?.sql && !/\bcandidate_model_id\b/i.test(schema.sql)) {
        this.db.exec("ALTER TABLE asr_profiles ADD COLUMN candidate_model_id TEXT");
      }
      const profileCount = Number(
        (
          this.db.prepare("SELECT COUNT(*) AS count FROM asr_profiles").get() as
            | { count: number | bigint }
            | undefined
        )?.count ?? 0,
      );
      const globalSettings = this.readGlobalSettingsOptional();
      if (profileCount === 0) {
        if (globalSettings) {
          throw new Error("ASR 全局设置引用了不存在的 profile。");
        }
        this.createInitialProfile();
      } else {
        if (!globalSettings) {
          throw new Error("ASR profile 已存在，但全局 active profile 设置缺失。");
        }
        if (!this.readProfileOptional(globalSettings.active_profile_id)) {
          throw new Error(`ASR active profile 不存在：${globalSettings.active_profile_id}`);
        }
      }
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Preserve the original initialization error.
      }
      throw error;
    }
    this.ensureDoubaoApiMode();
    this.archiveInactiveProfiles();
    this.migrateCandidateBindings();
  }

  private archiveInactiveProfiles(): void {
    if (!this.candidates) return;
    this.db.prepare(`UPDATE asr_profiles SET candidate_model_id = ''
      WHERE id <> (SELECT active_profile_id FROM asr_global_settings WHERE singleton = 1)
        AND (candidate_model_id IS NULL OR candidate_model_id <> '')`).run();
  }

  /** Run after COMMIT: the provider store owns a different SQLite connection.
   * The migration ledger is restartable; the original encrypted record stays intact for rollback. */
  private migrateCandidateBindings(): void {
    const candidates = this.candidates;
    if (!candidates) return;
    const rows = this.db
      .prepare("SELECT * FROM asr_profiles WHERE id = ? AND candidate_model_id IS NULL")
      .all(this.readGlobalSettings().active_profile_id) as unknown as AsrProfileRow[];
    for (const row of rows) {
      // A pristine default or a legacy sync waiting for its separate secret has nothing to migrate.
      if (!row.encrypted_api_key) {
        if (this.isInvalidInitialLegacyProfile(row)) candidates.markPending("asr", row.id);
        continue;
      }
      try {
        const apiMode = validateAsrApiMode(row.api_mode);
        const endpoint = normalizeAsrEndpoint(row.endpoint, apiMode);
        const modelId = normalizeAsrModel(row.model, apiMode);
        const apiCompat = legacyAsrProtocol(apiMode, modelId);
        const apiKey = this.decryptApiKey(row.encrypted_api_key);
        if (!apiKey.trim()) throw new Error("ASR 凭据不可用。");
        const candidateModelId = candidates.migrate({
          feature: "asr",
          profileId: row.id,
          name: row.name,
          endpoint,
          modelId,
          apiCompat,
          apiKey,
          capabilities: ["asr"],
        });
        const verified = this.resolveCandidate(candidateModelId, row.system_prompt);
        if (
          verified.config.apiCompat !== apiCompat ||
          verified.config.model !== modelId ||
          verified.config.endpoint !== endpoint ||
          verified.config.apiKey !== apiKey
        ) {
          throw new Error("语音识别候选模型与原配置不匹配。");
        }
        // The feature lookup is the commit gate. A restart after writing the ledger but before
        // updating the profile reuses the verified candidate and retries the update.
        candidates.markBound("asr", row.id, candidateModelId);
        const result = this.db
          .prepare(
            "UPDATE asr_profiles SET candidate_model_id = ? WHERE id = ? AND candidate_model_id IS NULL AND updated_at = ?",
          )
          .run(candidateModelId, row.id, row.updated_at);
        if (!result.changes) throw new Error("语音配置已更改，请重试。");
      } catch {
        candidates.markPending("asr", row.id);
      }
    }
  }

  private resolveCandidate(id: string, systemPrompt: string) {
    if (!this.candidates) throw new Error("语音识别候选目录不可用，请检查服务商设置。");
    const route = this.candidates.resolve(id, "asr");
    if (route.candidateModelId !== id) throw new Error("候选模型引用不一致，请重新选择语音识别模型。");
    return { config: asrCandidateConfig(route, systemPrompt), providerName: route.providerName };
  }

  /** SQLite cannot alter CHECK constraints: rebuild asr_profiles to accept the doubao api_mode. */
  private ensureDoubaoApiMode(): void {
    const row = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'asr_profiles'")
      .get() as { sql: string } | undefined;
    if (!row?.sql || row.sql.includes("'doubao'") || !row.sql.includes("'audio_transcriptions'")) return;
    this.db.exec("PRAGMA foreign_keys = OFF");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        row.sql
          .replace(
            /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?asr_profiles["`]?/i,
            "CREATE TABLE asr_profiles_next",
          )
          .replace(/'audio_transcriptions'(?:,\s*'doubao')?/, "'audio_transcriptions', 'doubao'"),
      );
      this.db.exec(`INSERT INTO asr_profiles_next SELECT * FROM asr_profiles;
        DROP TABLE asr_profiles;
        ALTER TABLE asr_profiles_next RENAME TO asr_profiles;`);
      if (this.db.prepare("PRAGMA foreign_key_check").all().length) {
        throw new Error("ASR 配置迁移外键校验失败。");
      }
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Preserve the original migration error.
      }
      throw error;
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON");
    }
  }

  listProfiles(): AsrProfilesSnapshot {
    const globalSettings = this.readGlobalSettings();
    const profiles = this.db
      .prepare(
        `SELECT id, name, endpoint, api_mode, model, system_prompt, encrypted_api_key, created_at, updated_at, candidate_model_id
         FROM asr_profiles
         ORDER BY name COLLATE NOCASE, created_at, id`,
      )
      .all() as unknown as AsrProfileRow[];
    return {
      profiles: profiles.map((profile) => this.toProfileSnapshot(profile)),
      activeProfileId: globalSettings.active_profile_id,
      ...(globalSettings.input_device_id ? { inputDeviceId: globalSettings.input_device_id } : {}),
      apiKeyEncryptionAvailable: this.secretCodec?.isAvailable() ?? false,
    };
  }

  get(): AsrSettingsSnapshot {
    const globalSettings = this.readGlobalSettings();
    const profile = this.readProfile(globalSettings.active_profile_id);
    return {
      ...this.toProfileSettingsSnapshot(profile),
      ...(globalSettings.input_device_id ? { inputDeviceId: globalSettings.input_device_id } : {}),
    };
  }

  /** The only ASR preference that may be synchronized across devices. No routing or key access. */
  getActiveSystemPrompt(): string {
    const row = this.db
      .prepare(
        `SELECT p.system_prompt FROM asr_profiles p
         JOIN asr_global_settings g ON g.active_profile_id = p.id AND g.singleton = 1`,
      )
      .get() as { system_prompt: string } | undefined;
    return normalizeAsrSystemPrompt(row?.system_prompt);
  }

  /** Cloud data can update the text only; it cannot select, create, or modify a profile or credentials. */
  saveActiveSystemPrompt(prompt: string): void {
    if (typeof prompt !== "string") return;
    this.db
      .prepare(
        `UPDATE asr_profiles SET system_prompt = ?
         WHERE id = (SELECT active_profile_id FROM asr_global_settings WHERE singleton = 1)`,
      )
      .run(normalizeAsrSystemPrompt(prompt));
  }

  getStatus(): AsrSettingsStatus {
    const profile = this.readProfile(this.readGlobalSettings().active_profile_id);
    const snapshot = this.toProfileSnapshot(profile);
    return {
      activeProfileId: profile.id,
      activeProfileName: profile.name,
      hasApiKey: snapshot.hasApiKey,
      apiKeyEncryptionAvailable: this.secretCodec?.isAvailable() ?? false,
      model: snapshot.model,
    };
  }

  getClientConfig(
    profileId?: string,
    expected?: { candidateModelId?: string; targetId?: string },
  ): AsrClientConfig | undefined {
    const activeId = this.readGlobalSettings().active_profile_id;
    const id = profileId === undefined ? activeId : normalizeProfileId(profileId);
    if (this.candidates && id !== activeId)
      throw new Error("录音期间语音识别配置已改变，音频未发送。请确认配置后重新录音。");
    const profile = this.readProfile(id);
    if (
      expected?.candidateModelId !== undefined &&
      profile.candidate_model_id !== expected.candidateModelId
    ) {
      throw new Error("录音期间识别模型已更改，音频未发送。请确认配置后重新录音。");
    }
    if (profile.candidate_model_id === "") return undefined;
    if (profile.candidate_model_id) {
      const { config } = this.resolveCandidate(profile.candidate_model_id, profile.system_prompt);
      if (expected?.targetId !== undefined && config.targetId !== expected.targetId) {
        throw new Error("录音期间识别端点或代理已更改，音频未发送。请确认配置后重新录音。");
      }
      return config;
    }
    if (this.candidates || expected?.targetId !== undefined) {
      if (profile.encrypted_api_key) throw new Error("原语音配置待迁移，请在语音输入中重新选择识别模型。");
      return undefined;
    }
    if (!profile.encrypted_api_key) return undefined;
    const apiMode = validateAsrApiMode(profile.api_mode);
    return {
      endpoint: normalizeAsrEndpoint(profile.endpoint, apiMode),
      apiMode,
      model: normalizeAsrModel(profile.model, apiMode),
      systemPrompt: normalizeAsrSystemPrompt(profile.system_prompt),
      apiKey: this.decryptApiKey(profile.encrypted_api_key),
    };
  }

  /** For the legacy sync codec only: resolve metadata without keychain access or an IPC DTO. */
  getLegacyProfileForSync(
    profileId: string,
  ): { endpoint: string; apiMode: AsrApiMode; model: string } | undefined {
    const id = normalizeProfileId(profileId);
    if (this.candidates && id !== this.readGlobalSettings().active_profile_id) return undefined;
    const profile = this.readProfileOptional(id);
    if (!profile || profile.candidate_model_id != null || !profile.endpoint.trim() || !profile.model.trim()) {
      return undefined;
    }
    try {
      const apiMode = validateAsrApiMode(profile.api_mode);
      const endpoint = normalizeAsrEndpoint(profile.endpoint, apiMode);
      const url = new URL(endpoint);
      if (url.username || url.password) return undefined;
      return { endpoint, apiMode, model: normalizeAsrModel(profile.model, apiMode) };
    } catch {
      return undefined;
    }
  }

  clearProfileApiKey(profileId: string): void {
    const id = normalizeProfileId(profileId);
    if (this.readProfile(id).candidate_model_id != null) return; // Legacy sync never modifies provider credentials.
    const result = this.db
      .prepare("UPDATE asr_profiles SET encrypted_api_key = '', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
    if (result.changes === 0) {
      throw new Error(`ASR profile 不存在：${id}`);
    }
  }

  save(input: AsrSettingsInput): AsrSettingsSnapshot {
    const activeProfile = this.readProfile(this.readGlobalSettings().active_profile_id);
    this.saveProfile({
      ...input,
      id: activeProfile.id,
      name: activeProfile.name,
    });
    return this.get();
  }

  saveProfile(
    input: AsrProfileSaveInput,
    options: { fromSync?: boolean; activeSelection?: boolean } = {},
  ): AsrProfileSnapshot {
    const id = input.id === undefined ? randomUUID() : normalizeProfileId(input.id);
    if (input.promptOnly === true) {
      if (id !== this.readGlobalSettings().active_profile_id) {
        throw new Error("只能编辑当前语音输入的提示词。");
      }
      this.saveActiveSystemPrompt(input.systemPrompt);
      return this.toProfileSnapshot(this.readProfile(id));
    }
    // Upsert used by legacy adapters and local import.
    const existing = this.readProfileOptional(id);
    const name = normalizeAsrProfileName(input.name);
    const nameKey = name.toLocaleLowerCase();
    const systemPrompt = normalizeAsrSystemPrompt(input.systemPrompt);
    const duplicate = this.db
      .prepare("SELECT id FROM asr_profiles WHERE name_key = ? AND id <> ?")
      .get(nameKey, id) as { id: string } | undefined;
    if (duplicate) {
      throw new Error(`ASR profile 名称已存在：${name}`);
    }

    const requestedId = input.candidateModelId?.trim();
    if (input.candidateModelId !== undefined && (!requestedId || requestedId.length > 512)) {
      throw new Error("请选择有效的语音识别候选模型。");
    }
    if (input.disconnect && (requestedId || (!existing && !options.fromSync))) {
      throw new Error("只能解除已有语音配置的绑定。");
    }
    const archive = this.candidates && id !== this.readGlobalSettings().active_profile_id
      && !(options.fromSync && options.activeSelection);
    if (archive && !options.fromSync) throw new Error("只能配置当前选用的语音识别模型。");
    const candidateModelId = input.disconnect || archive
      ? ""
      : (requestedId ?? (options.fromSync ? existing?.candidate_model_id : undefined));
    if (candidateModelId != null) {
      if (candidateModelId && !options.fromSync) this.resolveCandidate(candidateModelId, systemPrompt);
      const now = new Date().toISOString();
      // Legacy columns remain untouched on old rows. A new preference stores only the binding and prompt.
      this.db
        .prepare(
          `INSERT INTO asr_profiles
           (id, name, name_key, endpoint, api_mode, model, system_prompt, candidate_model_id, created_at, updated_at)
         VALUES (?, ?, ?, '', 'chat_completions', '', ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, name_key = excluded.name_key, system_prompt = excluded.system_prompt,
           candidate_model_id = excluded.candidate_model_id, updated_at = excluded.updated_at`,
        )
        .run(id, name, nameKey, systemPrompt, candidateModelId, now, now);
      return this.toProfileSnapshot(this.readProfile(id));
    }
    if (existing?.candidate_model_id != null || (this.candidates && !options.fromSync)) {
      throw new Error("请先在语音输入中选择服务商提供的识别模型。");
    }

    if (options.fromSync && !input.model?.trim() && !input.endpoint?.trim() && !input.apiKey?.trim()) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO asr_profiles
           (id, name, name_key, endpoint, api_mode, model, system_prompt, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key,
           system_prompt = excluded.system_prompt, updated_at = excluded.updated_at`,
        )
        .run(
          id,
          name,
          nameKey,
          this.candidates ? "" : DEFAULT_ASR_ENDPOINT,
          DEFAULT_ASR_API_MODE,
          this.candidates ? "" : ASR_MODEL,
          systemPrompt,
          now,
          now,
        );
      return this.toProfileSnapshot(this.readProfile(id));
    }
    const apiMode = validateAsrApiMode(input.apiMode);
    const endpoint = normalizeAsrEndpoint(input.endpoint, apiMode);
    const model = normalizeAsrModel(input.model, apiMode);
    const requestedKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    let encryptedApiKey = existing?.encrypted_api_key ?? "";
    if (encryptedApiKey && !requestedKey) {
      if (
        this.candidates &&
        existing &&
        (existing.api_mode !== apiMode || existing.endpoint !== endpoint || existing.model !== model)
      ) {
        throw new Error("旧语音配置的目标发生变化，请手动重新绑定，不能沿用原密钥。");
      }
      this.decryptApiKey(encryptedApiKey);
    }
    if (requestedKey) {
      if (!this.secretCodec?.isAvailable()) {
        throw new Error("系统加密不可用，无法保存新的 ASR API key。");
      }
      encryptedApiKey = this.secretCodec.encrypt(requestedKey);
    }

    const now = new Date().toISOString();
    if (existing) {
      this.db
        .prepare(
          `UPDATE asr_profiles
           SET name = ?, name_key = ?, endpoint = ?, api_mode = ?, model = ?, system_prompt = ?,
               encrypted_api_key = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(name, nameKey, endpoint, apiMode, model, systemPrompt, encryptedApiKey, now, id);
    } else {
      this.db
        .prepare(
          `INSERT INTO asr_profiles
             (id, name, name_key, endpoint, api_mode, model, system_prompt, encrypted_api_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, name, nameKey, endpoint, apiMode, model, systemPrompt, encryptedApiKey, now, now);
    }
    if (this.candidates && requestedKey) this.migrateCandidateBindings();
    return this.toProfileSnapshot(this.readProfile(id));
  }

  deleteProfile(profileId: string): AsrProfilesSnapshot {
    const id = normalizeProfileId(profileId);
    const profile = this.readProfile(id);
    const globalSettings = this.readGlobalSettings();
    if (globalSettings.active_profile_id === id) {
      throw new Error(`不能删除当前 active ASR profile：${profile.name}`);
    }
    const count = Number(
      (
        this.db.prepare("SELECT COUNT(*) AS count FROM asr_profiles").get() as
          | { count: number | bigint }
          | undefined
      )?.count ?? 0,
    );
    if (count <= 1) {
      throw new Error("至少必须保留一个 ASR profile。");
    }
    this.db.prepare("DELETE FROM asr_profiles WHERE id = ?").run(id);
    return this.listProfiles();
  }

  activateProfile(profileId: string): AsrSettingsSnapshot {
    const id = normalizeProfileId(profileId);
    this.readProfile(id);
    this.db.exec("SAVEPOINT asr_activate_profile");
    try {
      this.db
        .prepare("UPDATE asr_global_settings SET active_profile_id = ?, updated_at = ? WHERE singleton = 1")
        .run(id, new Date().toISOString());
      this.archiveInactiveProfiles();
      this.db.exec("RELEASE SAVEPOINT asr_activate_profile");
    } catch (error) {
      this.db.exec("ROLLBACK TO SAVEPOINT asr_activate_profile; RELEASE SAVEPOINT asr_activate_profile");
      throw error;
    }
    return this.get();
  }

  saveInputDevice(input: AsrInputDeviceSaveInput): AsrProfilesSnapshot {
    const inputDeviceId = normalizeInputDeviceId(input);
    this.db
      .prepare("UPDATE asr_global_settings SET input_device_id = ?, updated_at = ? WHERE singleton = 1")
      .run(inputDeviceId, new Date().toISOString());
    return this.listProfiles();
  }

  private createInitialProfile(): void {
    let legacy: Record<string, unknown> | undefined;
    let apiMode: AsrApiMode = DEFAULT_ASR_API_MODE;
    let endpoint = "";
    let model = "";
    let encryptedApiKey = "";
    try {
      legacy = this.readLegacySnapshot();
      apiMode = validateAsrApiMode(legacy?.apiMode);
      if (legacy || !this.candidates) {
        endpoint = normalizeAsrEndpoint(legacy?.endpoint, apiMode);
        model = normalizeAsrModel(legacy?.model, apiMode);
      }
      encryptedApiKey = typeof legacy?.apiKey === "string" ? legacy.apiKey : "";
    } catch (error) {
      if (!this.candidates) throw error;
      // Preserve the original snapshot verbatim. Unknown protocols must never get the default transport.
      endpoint = "";
      model = "";
    }
    const systemPrompt = normalizeAsrSystemPrompt(legacy?.systemPrompt);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO asr_profiles
           (id, name, name_key, endpoint, api_mode, model, system_prompt, encrypted_api_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        DEFAULT_ASR_PROFILE_ID,
        DEFAULT_ASR_PROFILE_NAME,
        DEFAULT_ASR_PROFILE_NAME.toLocaleLowerCase(),
        endpoint,
        apiMode,
        model,
        systemPrompt,
        encryptedApiKey,
        now,
        now,
      );
    this.db
      .prepare(
        `INSERT INTO asr_global_settings
           (singleton, active_profile_id, input_device_id, updated_at)
         VALUES (1, ?, NULL, ?)`,
      )
      .run(DEFAULT_ASR_PROFILE_ID, now);
  }

  private legacySnapshotRow(): { value_json: string } | undefined {
    return this.db.prepare("SELECT value_json FROM asr_settings WHERE key = ?").get("snapshot") as
      | { value_json: string }
      | undefined;
  }

  private isInvalidInitialLegacyProfile(profile: AsrProfileRow): boolean {
    return (
      profile.id === DEFAULT_ASR_PROFILE_ID &&
      !profile.endpoint &&
      !profile.model &&
      !!this.legacySnapshotRow()
    );
  }

  private readLegacySnapshot(): Record<string, unknown> | undefined {
    const row = this.legacySnapshotRow();
    if (!row) return undefined;
    try {
      const value = JSON.parse(row.value_json);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("ASR 设置数据无效。");
      }
      return value as Record<string, unknown>;
    } catch {
      throw new Error("ASR 设置无法迁移：数据格式无效。");
    }
  }

  private readGlobalSettingsOptional(): AsrGlobalSettingsRow | undefined {
    return this.db
      .prepare("SELECT active_profile_id, input_device_id FROM asr_global_settings WHERE singleton = 1")
      .get() as AsrGlobalSettingsRow | undefined;
  }

  private readGlobalSettings(): AsrGlobalSettingsRow {
    const settings = this.readGlobalSettingsOptional();
    if (!settings) throw new Error("ASR 全局设置缺失。");
    return settings;
  }

  private readProfileOptional(profileId: string): AsrProfileRow | undefined {
    return this.db
      .prepare(
        `SELECT id, name, endpoint, api_mode, model, system_prompt, encrypted_api_key, created_at, updated_at, candidate_model_id
         FROM asr_profiles WHERE id = ?`,
      )
      .get(profileId) as AsrProfileRow | undefined;
  }

  private readProfile(profileId: string): AsrProfileRow {
    const profile = this.readProfileOptional(profileId);
    if (!profile) throw new Error(`ASR profile 不存在：${profileId}`);
    return profile;
  }

  private toProfileSnapshot(profile: AsrProfileRow): AsrProfileSnapshot {
    if (profile.candidate_model_id != null || this.candidates) {
      const candidateModelId = profile.candidate_model_id;
      const disconnected = candidateModelId === "";
      const base: AsrProfileSnapshot = {
        id: profile.id,
        name: profile.name,
        createdAt: profile.created_at,
        updatedAt: profile.updated_at,
        systemPrompt: normalizeAsrSystemPrompt(profile.system_prompt),
        hasApiKey: false,
        endpoint: "",
        model: "",
        apiMode: DEFAULT_ASR_API_MODE,
        bindingState: candidateModelId
          ? "unavailable"
          : !disconnected && (profile.encrypted_api_key || this.isInvalidInitialLegacyProfile(profile))
            ? "pending"
            : "unbound",
        ...(candidateModelId ? { candidateModelId } : {}),
        ...(disconnected ? { disconnected: true } : {}),
      };
      if (!candidateModelId) return base;
      try {
        const { config, providerName } = this.resolveCandidate(candidateModelId, profile.system_prompt);
        return {
          ...base,
          hasApiKey: true,
          bindingState: "ready",
          providerName,
          apiMode: config.apiMode,
          model: config.model,
          endpoint: config.endpoint,
          ...(config.apiCompat ? { apiCompat: config.apiCompat } : {}),
          ...(config.targetId ? { targetId: config.targetId } : {}),
        };
      } catch {
        // A missing key, disabled provider or invalid endpoint affects only its own profile.
        return base;
      }
    }
    const apiMode = validateAsrApiMode(profile.api_mode);
    return {
      id: profile.id,
      name: profile.name,
      endpoint: normalizeAsrEndpoint(profile.endpoint, apiMode),
      apiMode,
      model: normalizeAsrModel(profile.model, apiMode),
      systemPrompt: normalizeAsrSystemPrompt(profile.system_prompt),
      hasApiKey: profile.encrypted_api_key.length > 0,
      createdAt: profile.created_at,
      updatedAt: profile.updated_at,
    };
  }

  private toProfileSettingsSnapshot(profile: AsrProfileRow): AsrSettingsSnapshot {
    const {
      id,
      name,
      createdAt: _created,
      updatedAt: _updated,
      ...snapshot
    } = this.toProfileSnapshot(profile);
    return {
      ...snapshot,
      apiKeyEncryptionAvailable: this.secretCodec?.isAvailable() ?? false,
      profileId: id,
      profileName: name,
    };
  }

  private decryptApiKey(stored: string): string {
    if (!this.secretCodec) {
      throw new Error("ASR API key 已存储但当前系统无法解密，请检查系统密钥链。");
    }
    try {
      return this.secretCodec.decrypt(stored);
    } catch {
      throw new Error("ASR API key 解密失败，请检查系统密钥链。");
    }
  }
}
