import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  isMoriVaultEntryKind,
  isValidMoriVaultKey,
  MORI_VAULT_MAX_NAME_LENGTH,
  MORI_VAULT_MAX_NOTE_LENGTH,
  MORI_VAULT_MAX_SITE_LENGTH,
  MORI_VAULT_MAX_USERNAME_LENGTH,
  MORI_VAULT_MAX_VALUE_LENGTH,
  moriVaultEnvVarName,
  normalizeMoriVaultKey,
  suggestMoriVaultKeyBase,
  type MoriVaultApprovalMode,
  type MoriVaultEntryKind,
  type MoriVaultEntryPublic,
  type MoriVaultSaveInput,
} from "../shared/mori-vault";

const VAULT_FILE_VERSION = 2;
const LEGACY_VAULT_FILE_VERSION = 1;
const SAFE_STORAGE_PREFIX = "safe-v1:";
const CIPHER_ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface MoriVaultSecretCodec {
  isAvailable(): boolean;
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export interface ElectronSafeStorageLike {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?: () => string;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export function createElectronSafeStorageMoriVaultCodec(
  safeStorage: ElectronSafeStorageLike,
): MoriVaultSecretCodec {
  const isAvailable = (): boolean =>
    safeStorage.isEncryptionAvailable() &&
    !(process.platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text");
  return {
    isAvailable,
    encrypt(plaintext: string): string {
      if (!isAvailable()) {
        throw new Error("系统安全存储不可用，无法加密保存密码箱内容。");
      }
      return `${SAFE_STORAGE_PREFIX}${safeStorage.encryptString(plaintext).toString("base64")}`;
    },
    decrypt(ciphertext: string): string {
      if (!isAvailable()) {
        throw new Error("系统安全存储不可用，无法解密密码箱内容。");
      }
      if (!ciphertext.startsWith(SAFE_STORAGE_PREFIX)) {
        throw new Error("密码箱主密钥存储格式无效。");
      }
      try {
        return safeStorage.decryptString(Buffer.from(ciphertext.slice(SAFE_STORAGE_PREFIX.length), "base64"));
      } catch {
        throw new Error("系统安全存储解密密码箱主密钥失败，请检查系统钥匙串/凭据状态。");
      }
    },
  };
}

interface EncryptedPayload {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredVaultEntry {
  id: string;
  key: string;
  kind: MoriVaultEntryKind;
  name: string;
  site: string;
  username: string;
  note: string;
  approvalMode: MoriVaultApprovalMode;
  secret: EncryptedPayload;
  createdAt: string;
  updatedAt: string;
}

interface StoredVaultFileV1 {
  version: typeof LEGACY_VAULT_FILE_VERSION;
  entries: StoredVaultEntry[];
}

interface StoredVaultFileV2 {
  version: typeof VAULT_FILE_VERSION;
  wrappedKey?: string;
  entries: StoredVaultEntry[];
}

export interface MoriVaultResolvedSecret {
  entry: MoriVaultEntryPublic;
  value: string;
}

function toPublicEntry(entry: StoredVaultEntry): MoriVaultEntryPublic {
  return {
    id: entry.id,
    key: entry.key,
    kind: entry.kind,
    name: entry.name,
    site: entry.site,
    username: entry.username,
    note: entry.note,
    approvalMode: entry.approvalMode,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function isApprovalMode(value: unknown): value is MoriVaultApprovalMode {
  return value === "always_ask" || value === "always_allow";
}

function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.iv === "string" &&
    record.iv.length > 0 &&
    typeof record.tag === "string" &&
    record.tag.length > 0 &&
    typeof record.ciphertext === "string"
  );
}

function parseStoredEntry(value: unknown): StoredVaultEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("密码箱数据损坏，原文件已保留。");
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    !record.id.trim() ||
    typeof record.key !== "string" ||
    !isValidMoriVaultKey(record.key) ||
    typeof record.name !== "string" ||
    !record.name.trim() ||
    typeof record.note !== "string" ||
    !isApprovalMode(record.approvalMode) ||
    !isEncryptedPayload(record.secret) ||
    typeof record.createdAt !== "string" ||
    typeof record.updatedAt !== "string"
  ) {
    throw new Error("密码箱条目格式无效，原文件已保留。");
  }
  const kind: MoriVaultEntryKind = record.kind === undefined
    ? "secret"
    : isMoriVaultEntryKind(record.kind)
      ? record.kind
      : (() => {
          throw new Error("密码箱条目类型无效，原文件已保留。");
        })();
  const site = record.site === undefined
    ? ""
    : typeof record.site === "string"
      ? record.site
      : (() => {
          throw new Error("密码箱条目格式无效，原文件已保留。");
        })();
  const username = record.username === undefined
    ? ""
    : typeof record.username === "string"
      ? record.username
      : (() => {
          throw new Error("密码箱条目格式无效，原文件已保留。");
        })();
  return {
    id: record.id,
    key: record.key,
    kind,
    name: record.name,
    site,
    username,
    note: record.note,
    approvalMode: record.approvalMode,
    secret: record.secret,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * Encrypted local vault dedicated to Mori Assistant.
 * Secrets are encrypted with AES-256-GCM and the master key is wrapped via
 * OS secure storage (Electron safeStorage / Keychain / DPAPI) rather than
 * stored in a plaintext key file on disk.
 */
export class MoriVaultStore {
  private entries: StoredVaultEntry[] = [];
  private masterKey: Buffer | undefined;
  private wrappedKey: string | undefined;
  private writes: Promise<void> = Promise.resolve();
  private loaded = false;

  constructor(
    readonly filePath: string,
    private readonly secretCodec: MoriVaultSecretCodec,
    readonly legacyKeyFilePath: string = `${filePath}.key`,
  ) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    let raw: string | undefined;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    if (raw === undefined) {
      this.entries = [];
      this.loaded = true;
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("密码箱文件无法解析，原文件已保留。");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("密码箱文件格式无效，原文件已保留。");
    }
    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.entries)) {
      throw new Error("密码箱文件格式无效，原文件已保留。");
    }

    if (record.version === LEGACY_VAULT_FILE_VERSION) {
      await this.loadAndMigrateV1(record as unknown as StoredVaultFileV1);
      return;
    }

    if (record.version !== VAULT_FILE_VERSION) {
      throw new Error("密码箱文件版本无效，原文件已保留。");
    }

    const file = record as unknown as StoredVaultFileV2;
    const entries = file.entries.map(parseStoredEntry);
    const wrappedKey = typeof file.wrappedKey === "string" && file.wrappedKey.trim()
      ? file.wrappedKey.trim()
      : undefined;

    if (entries.length > 0) {
      if (!wrappedKey) {
        throw new Error("密码箱主密钥数据缺失，无法解密已保存的条目。");
      }
      const key = this.unwrapMasterKey(wrappedKey);
      for (const entry of entries) {
        this.decryptValue(entry.secret, entry.id, key);
      }
      this.masterKey = key;
      this.wrappedKey = wrappedKey;
    } else if (wrappedKey && this.secretCodec.isAvailable()) {
      this.masterKey = this.unwrapMasterKey(wrappedKey);
      this.wrappedKey = wrappedKey;
    }
    this.entries = entries;
    this.loaded = true;
  }

  private async loadAndMigrateV1(file: StoredVaultFileV1): Promise<void> {
    const entries = file.entries.map(parseStoredEntry);
    if (entries.length === 0) {
      await this.persist([], undefined);
      await fs.rm(this.legacyKeyFilePath, { force: true });
      this.entries = [];
      this.loaded = true;
      return;
    }

    const legacyKey = await this.readLegacyPlaintextKey();
    if (!legacyKey) {
      throw new Error("密码箱旧版密钥文件缺失，无法迁移已保存的条目。");
    }
    for (const entry of entries) {
      this.decryptValue(entry.secret, entry.id, legacyKey);
    }
    if (!this.secretCodec.isAvailable()) {
      throw new Error("系统安全存储不可用，无法将密码箱主密钥迁移至系统安全存储。");
    }
    const wrappedKey = this.secretCodec.encrypt(legacyKey.toString("base64"));
    await this.persist(entries, wrappedKey);
    await fs.rm(this.legacyKeyFilePath, { force: true });
    this.masterKey = legacyKey;
    this.wrappedKey = wrappedKey;
    this.entries = entries;
    this.loaded = true;
  }

  listPublic(): MoriVaultEntryPublic[] {
    return this.entries.map(toPublicEntry);
  }

  getPublicById(id: string): MoriVaultEntryPublic | undefined {
    const entry = this.entries.find((item) => item.id === id);
    return entry ? toPublicEntry(entry) : undefined;
  }

  getPublicByKey(key: string): MoriVaultEntryPublic | undefined {
    const normalized = normalizeMoriVaultKey(key);
    const entry = this.entries.find((item) => item.key === normalized);
    return entry ? toPublicEntry(entry) : undefined;
  }

  getSecretByKey(key: string): MoriVaultResolvedSecret | undefined {
    const normalized = normalizeMoriVaultKey(key);
    const entry = this.entries.find((item) => item.key === normalized);
    if (!entry) return undefined;
    const masterKey = this.requireMasterKey();
    return {
      entry: toPublicEntry(entry),
      value: this.decryptValue(entry.secret, entry.id, masterKey),
    };
  }

  getSecretById(id: string): MoriVaultResolvedSecret | undefined {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry) return undefined;
    const masterKey = this.requireMasterKey();
    return {
      entry: toPublicEntry(entry),
      value: this.decryptValue(entry.secret, entry.id, masterKey),
    };
  }

  async save(input: MoriVaultSaveInput): Promise<MoriVaultEntryPublic> {
    if (!this.loaded) await this.load();
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("密码箱条目参数无效。");
    }
    const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : undefined;
    const existing = id ? this.entries.find((item) => item.id === id) : undefined;
    if (id && !existing) {
      throw new Error("要更新的密码箱条目不存在。");
    }

    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > MORI_VAULT_MAX_NAME_LENGTH) {
      throw new Error(`名称需要 1–${MORI_VAULT_MAX_NAME_LENGTH} 个字符。`);
    }

    const kind = input.kind ?? existing?.kind ?? "secret";
    if (!isMoriVaultEntryKind(kind)) {
      throw new Error("条目类型无效。");
    }

    const rawSite = typeof input.site === "string" ? input.site.trim() : (existing && input.site === undefined ? existing.site : "");
    if (rawSite.length > MORI_VAULT_MAX_SITE_LENGTH) {
      throw new Error(`网站或应用地址不能超过 ${MORI_VAULT_MAX_SITE_LENGTH} 个字符。`);
    }
    const rawUsername = typeof input.username === "string"
      ? input.username.trim()
      : (existing && input.username === undefined ? existing.username : "");
    if (rawUsername.length > MORI_VAULT_MAX_USERNAME_LENGTH) {
      throw new Error(`账号不能超过 ${MORI_VAULT_MAX_USERNAME_LENGTH} 个字符。`);
    }
    const site = kind === "login" ? rawSite : "";
    const username = kind === "login" ? rawUsername : "";

    const rawKey = typeof input.key === "string" ? normalizeMoriVaultKey(input.key) : "";
    const key = rawKey || existing?.key || this.generateUniqueKey(name, site);
    if (!isValidMoriVaultKey(key)) {
      throw new Error("引用标识必须以字母开头，仅支持字母、数字、点、横线和下划线（1–64 字符）。");
    }

    const note = typeof input.note === "string"
      ? input.note.trim()
      : (existing && input.note === undefined ? existing.note : "");
    if (note.length > MORI_VAULT_MAX_NOTE_LENGTH) {
      throw new Error(`用途备注不能超过 ${MORI_VAULT_MAX_NOTE_LENGTH} 个字符。`);
    }

    const approvalMode = input.approvalMode ?? existing?.approvalMode ?? "always_ask";
    if (!isApprovalMode(approvalMode)) {
      throw new Error("审批模式无效。");
    }

    const envName = moriVaultEnvVarName(key);
    for (const item of this.entries) {
      if (existing && item.id === existing.id) continue;
      if (item.key.toLowerCase() === key.toLowerCase()) {
        throw new Error(`引用标识「${key}」已存在（不区分大小写）。`);
      }
      if (moriVaultEnvVarName(item.key) === envName) {
        throw new Error(`引用标识「${key}」与已有条目「${item.key}」的环境变量名 ${envName} 冲突。`);
      }
    }

    const hasNewValue = typeof input.value === "string" && input.value.length > 0;
    if (!existing && !hasNewValue) {
      throw new Error(kind === "login" ? "密码不能为空。" : "密钥内容不能为空。");
    }
    if (hasNewValue && input.value!.length > MORI_VAULT_MAX_VALUE_LENGTH) {
      throw new Error(`敏感内容不能超过 ${MORI_VAULT_MAX_VALUE_LENGTH} 个字符。`);
    }

    const { masterKey, wrappedKey } = this.ensureMasterKey();
    const now = new Date().toISOString();
    const entryId = existing?.id ?? randomUUID();
    const secret = hasNewValue
      ? this.encryptValue(input.value!, entryId, masterKey)
      : existing!.secret;

    const nextEntry: StoredVaultEntry = {
      id: entryId,
      key,
      kind,
      name,
      site,
      username,
      note,
      approvalMode,
      secret,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const nextEntries = existing
      ? this.entries.map((item) => (item.id === existing.id ? nextEntry : item))
      : [...this.entries, nextEntry];

    await this.persist(nextEntries, wrappedKey);
    this.entries = nextEntries;
    return toPublicEntry(nextEntry);
  }

  async delete(id: string): Promise<boolean> {
    if (!this.loaded) await this.load();
    const trimmed = id.trim();
    if (!trimmed) throw new Error("密码箱条目 ID 无效。");
    const nextEntries = this.entries.filter((item) => item.id !== trimmed);
    if (nextEntries.length === this.entries.length) return false;
    await this.persist(nextEntries, nextEntries.length > 0 ? this.wrappedKey : undefined);
    if (nextEntries.length === 0) {
      this.masterKey = undefined;
      this.wrappedKey = undefined;
    }
    this.entries = nextEntries;
    return true;
  }

  private generateUniqueKey(name: string, site: string): string {
    const usedKeys = new Set(this.entries.map((item) => item.key.toLowerCase()));
    const usedEnvVars = new Set(this.entries.map((item) => moriVaultEnvVarName(item.key)));
    const isAvailable = (candidate: string) =>
      isValidMoriVaultKey(candidate) &&
      !usedKeys.has(candidate.toLowerCase()) &&
      !usedEnvVars.has(moriVaultEnvVarName(candidate));

    const base = suggestMoriVaultKeyBase(name, site);
    if (base) {
      if (isAvailable(base)) return base;
      for (let suffix = 2; suffix < 10_000; suffix++) {
        const candidate = `${base.slice(0, 56)}_${suffix}`;
        if (isAvailable(candidate)) return candidate;
      }
    }

    for (let attempt = 0; attempt < 32; attempt++) {
      const candidate = `vault_${randomBytes(3).toString("hex")}`;
      if (isAvailable(candidate)) return candidate;
    }
    return `vault_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }

  private async readLegacyPlaintextKey(): Promise<Buffer | undefined> {
    try {
      const encoded = (await fs.readFile(this.legacyKeyFilePath, "utf8")).trim();
      const decoded = Buffer.from(encoded, "base64");
      if (decoded.length !== KEY_BYTES) {
        throw new Error("密码箱旧版密钥文件格式无效。");
      }
      return decoded;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  private unwrapMasterKey(wrappedKey: string): Buffer {
    if (!this.secretCodec.isAvailable()) {
      throw new Error("系统安全存储不可用，无法解密密码箱条目。");
    }
    const encoded = this.secretCodec.decrypt(wrappedKey).trim();
    const decoded = Buffer.from(encoded, "base64");
    if (decoded.length !== KEY_BYTES) {
      throw new Error("密码箱主密钥格式无效。");
    }
    return decoded;
  }

  private ensureMasterKey(): { masterKey: Buffer; wrappedKey: string } {
    if (this.masterKey && this.wrappedKey) {
      return { masterKey: this.masterKey, wrappedKey: this.wrappedKey };
    }
    if (!this.secretCodec.isAvailable()) {
      throw new Error("系统安全存储不可用，无法安全保存密码箱条目。");
    }
    const created = randomBytes(KEY_BYTES);
    const wrapped = this.secretCodec.encrypt(created.toString("base64"));
    this.masterKey = created;
    this.wrappedKey = wrapped;
    return { masterKey: created, wrappedKey: wrapped };
  }

  private requireMasterKey(): Buffer {
    if (!this.masterKey) {
      throw new Error("密码箱密钥尚未加载。");
    }
    return this.masterKey;
  }

  private encryptValue(value: string, entryId: string, key: Buffer): EncryptedPayload {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(CIPHER_ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
    cipher.setAAD(Buffer.from(`mori-vault:v1:${entryId}`, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
  }

  private decryptValue(payload: EncryptedPayload, entryId: string, key: Buffer): string {
    try {
      const iv = Buffer.from(payload.iv, "base64");
      const tag = Buffer.from(payload.tag, "base64");
      const ciphertext = Buffer.from(payload.ciphertext, "base64");
      const decipher = createDecipheriv(CIPHER_ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
      decipher.setAAD(Buffer.from(`mori-vault:v1:${entryId}`, "utf8"));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
      throw new Error("密码箱条目解密失败，请检查本地密钥文件。");
    }
  }

  private persist(entries: StoredVaultEntry[], wrappedKey: string | undefined): Promise<void> {
    const payload: StoredVaultFileV2 = {
      version: VAULT_FILE_VERSION,
      ...(wrappedKey ? { wrappedKey } : {}),
      entries,
    };
    const content = JSON.stringify(payload, null, 2);
    const write = this.writes.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const temp = `${this.filePath}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, content, { mode: 0o600 });
        await fs.rename(temp, this.filePath);
      } finally {
        await fs.rm(temp, { force: true });
      }
    });
    this.writes = write.catch(() => {});
    return write;
  }
}
