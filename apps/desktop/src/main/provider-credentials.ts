import type { DatabaseSync } from "node:sqlite";
import { parseUpstreamProxyUrl } from "@eco/gateway";

export interface ProviderSecretCodec {
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(value: string): string;
}

interface ProtectedStorage {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

/** Never fall back to Electron's unprotected Linux basic_text key or the legacy plain:v1 codec. */
export function createProviderSecretCodec(storage: ProtectedStorage): ProviderSecretCodec {
  return {
    isAvailable() {
      if (!storage.isEncryptionAvailable()) return false;
      if (process.platform !== "linux") return true;
      const backend = storage.getSelectedStorageBackend?.();
      return !!backend && backend !== "basic_text" && backend !== "unknown";
    },
    encrypt(value) {
      return "safe-v1:" + storage.encryptString(value).toString("base64");
    },
    decrypt(value) {
      if (!value.startsWith("safe-v1:")) throw new Error(UNREADABLE);
      return storage.decryptString(Buffer.from(value.slice("safe-v1:".length), "base64"));
    },
  };
}

export interface ProviderCredentialRow {
  id: string;
  /** Read only during legacy migration; always blank for new or migrated providers. */
  api_key: string;
  encrypted_api_key: string;
  upstream_proxy_url: string;
  encrypted_upstream_proxy_url: string;
}

const UNAVAILABLE = "系统安全存储不可用，请解锁钥匙串后重试，或重新配置服务商凭据。";
const UNREADABLE = "服务商凭据无法读取，请解锁安全存储或重新输入密钥与代理。";
const PENDING = "旧服务商凭据尚未安全迁移，请解锁安全存储后重启或重新输入凭据。";

function proxyOrigin(value: string): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol + "//" + url.host;
  } catch {
    return "";
  }
}

/** Reject malformed input without propagating gateway parse errors that contain the submitted URL. */
function checkedProxy(value: string): string {
  try {
    return parseUpstreamProxyUrl(value) ?? "";
  } catch {
    throw new Error("无效的上游代理 URL，请填写 http、https 或 socks5 代理地址。");
  }
}

export class ProviderCredentials {
  private readonly unreadable = new Map<string, string>();

  private identity(row: ProviderCredentialRow): string {
    return JSON.stringify([row.encrypted_api_key, row.encrypted_upstream_proxy_url]);
  }

  constructor(
    private readonly db: DatabaseSync,
    private readonly codec?: ProviderSecretCodec,
  ) {}

  private available(): boolean {
    try {
      return this.codec?.isAvailable() === true;
    } catch {
      return false;
    }
  }

  private encrypt(value: string): string {
    if (!value) return "";
    if (!this.codec || !this.available()) throw new Error(UNAVAILABLE);
    try {
      const encrypted = this.codec.encrypt(value);
      // Verify first: a locked or misconfigured backend must not destroy the previous working key.
      if (
        !encrypted ||
        encrypted === value ||
        encrypted.startsWith("plain:") ||
        this.codec.decrypt(encrypted) !== value
      )
        throw new Error();
      return encrypted;
    } catch {
      throw new Error("服务商凭据加密失败，请检查系统安全存储后重试。");
    }
  }

  private decrypt(value: string): string {
    if (!value) return "";
    if (!this.codec || !this.available()) throw new Error(UNAVAILABLE);
    try {
      if (value.startsWith("plain:")) throw new Error();
      const secret = this.codec.decrypt(value);
      if (!secret || secret === value) throw new Error();
      return secret;
    } catch {
      throw new Error(UNREADABLE);
    }
  }

  /** Migrate independently; leave a locked row intact for the next startup, never use its plaintext. */
  initialize(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all();
    for (const field of ["encrypted_api_key", "encrypted_upstream_proxy_url"]) {
      if (!columns.some((column) => column.name === field)) {
        this.db.exec(`ALTER TABLE provider_configs ADD COLUMN ${field} TEXT NOT NULL DEFAULT ''`);
      }
    }
    const legacy = this.db
      .prepare(`
      SELECT id, api_key, encrypted_api_key, upstream_proxy_url, encrypted_upstream_proxy_url
      FROM provider_configs WHERE api_key <> '' OR upstream_proxy_url <> ''
    `)
      .all() as unknown as ProviderCredentialRow[];
    for (const row of legacy) {
      const origin = proxyOrigin(row.upstream_proxy_url);
      if (!row.api_key && row.upstream_proxy_url === origin) continue;
      let key: string;
      let proxy: string;
      try {
        // Conflicting old/new secrets can appear after a downgrade. Don't pick one silently.
        if (
          (row.api_key && row.encrypted_api_key) ||
          (row.upstream_proxy_url !== origin && row.encrypted_upstream_proxy_url)
        )
          continue;
        key = row.api_key ? this.encrypt(row.api_key) : row.encrypted_api_key;
        proxy =
          row.upstream_proxy_url !== origin
            ? this.encrypt(checkedProxy(row.upstream_proxy_url))
            : row.encrypted_upstream_proxy_url;
      } catch {
        continue;
      }
      this.db
        .prepare(`
        UPDATE provider_configs SET api_key = '', encrypted_api_key = ?,
          upstream_proxy_url = ?, encrypted_upstream_proxy_url = ? WHERE id = ?
      `)
        .run(key, origin, proxy, row.id);
    }
    // Diagnose keys from another installation without retaining their plaintext. Startup and other
    // providers stay usable even if one credential cannot be decrypted with the current system key.
    if (!this.available()) return;
    const protectedRows = this.db
      .prepare(`
      SELECT id, '' AS api_key, encrypted_api_key, upstream_proxy_url, encrypted_upstream_proxy_url
      FROM provider_configs WHERE api_key = '' AND (encrypted_api_key <> '' OR encrypted_upstream_proxy_url <> '')
    `)
      .all() as unknown as ProviderCredentialRow[];
    for (const row of protectedRows) {
      try {
        this.read(row);
      } catch {
        // read() records only the failed ciphertext identity for the redacted settings view.
      }
    }
  }

  private pending(row: ProviderCredentialRow): boolean {
    return !!row.api_key || row.upstream_proxy_url !== proxyOrigin(row.upstream_proxy_url);
  }

  view(row: ProviderCredentialRow) {
    const proxy = proxyOrigin(row.upstream_proxy_url);
    const error = this.pending(row)
      ? PENDING
      : (row.encrypted_api_key || row.encrypted_upstream_proxy_url) && !this.available()
        ? UNAVAILABLE
        : this.unreadable.get(row.id) === this.identity(row)
          ? UNREADABLE
          : undefined;
    return {
      hasApiKey: !!(row.api_key || row.encrypted_api_key),
      ...(proxy ? { upstreamProxyUrl: proxy } : {}),
      ...(error ? { credentialError: error } : {}),
    };
  }

  read(row: ProviderCredentialRow) {
    if (this.pending(row)) throw new Error(PENDING);
    try {
      const apiKey = this.decrypt(row.encrypted_api_key);
      const proxy = row.encrypted_upstream_proxy_url
        ? checkedProxy(this.decrypt(row.encrypted_upstream_proxy_url))
        : checkedProxy(row.upstream_proxy_url);
      if (proxyOrigin(proxy) !== row.upstream_proxy_url) throw new Error(UNREADABLE);
      this.unreadable.delete(row.id);
      return { apiKey, ...(proxy ? { upstreamProxyUrl: proxy } : {}) };
    } catch {
      if (!this.available()) throw new Error(UNAVAILABLE);
      this.unreadable.set(row.id, this.identity(row));
      throw new Error(UNREADABLE);
    }
  }

  /** Called inside the provider transaction. Omitted secrets and an unchanged, redacted proxy are no-ops. */
  save(
    id: string,
    existing: ProviderCredentialRow | undefined,
    apiKey: string | undefined,
    proxyUrl: string | undefined,
  ): void {
    if (apiKey !== undefined) {
      this.db
        .prepare("UPDATE provider_configs SET api_key = '', encrypted_api_key = ? WHERE id = ?")
        .run(this.encrypt(apiKey), id);
    }
    if (proxyUrl !== undefined) {
      const proxy = checkedProxy(proxyUrl);
      const origin = proxyOrigin(proxy);
      if (proxy && existing && proxy === proxyOrigin(existing.upstream_proxy_url)) return;
      this.db
        .prepare(`
        UPDATE provider_configs SET upstream_proxy_url = ?, encrypted_upstream_proxy_url = ? WHERE id = ?
      `)
        .run(origin, proxy === origin ? "" : this.encrypt(proxy), id);
    }
  }
}
