import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { ProviderCredentials, type ProviderCredentialRow, type ProviderSecretCodec } from "./provider-credentials";
import { isLoopbackEndpoint } from "./provider-models";
import {
  type ProxyBridgeSettingsSnapshot,
  UPSTREAM_AGENT_CORES,
  type UpstreamAgentCore,
} from "../shared/ipc";

const PROXY_BRIDGE_SETTINGS_KEY = "proxy_bridge";
const MAX_UPSTREAM_USER_AGENT_LENGTH = 512;
const PROXY_RETIREMENT_ERROR = "旧出站代理迁移未完成，请恢复系统安全存储后重启，或为服务商单独配置代理。";
type RetiredProxyConsumer = "desktop-update" | "chatgpt-subscription" | "disabled";
export interface ProxyRetirementResult {
  migratedProviderCount: number;
  blockedProviderIds: string[];
  blocked: boolean;
}

export function defaultProxyBridgeSettings(): ProxyBridgeSettingsSnapshot {
  return {};
}

export async function createProxyBridgeSettingsStore(dbPath: string, codec?: ProviderSecretCodec): Promise<ProxyBridgeSettingsStore> {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const sqlite = await import("node:sqlite");
  const store = new ProxyBridgeSettingsStore(new sqlite.DatabaseSync(dbPath), codec);
  store.initialize();
  return store;
}

export class ProxyBridgeSettingsStore {
  constructor(
    private readonly db: DatabaseSyncType,
    private readonly codec?: ProviderSecretCodec,
  ) {}

  initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS retired_outbound_proxy_routes (
        consumer TEXT PRIMARY KEY,
        encrypted_proxy_url TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS provider_proxy_migration_protection (
        provider_id TEXT PRIMARY KEY
      );
    `);
  }

  private getRawSettings(): Record<string, unknown> {
    const row = this.db
      .prepare(`SELECT value_json FROM workflow_settings WHERE key = ?`)
      .get(PROXY_BRIDGE_SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) return {};
    try {
      const parsed = JSON.parse(row.value_json) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }

  get(): ProxyBridgeSettingsSnapshot {
    try {
      return normalizeProxyBridgeSettingsSnapshot(this.getRawSettings());
    } catch {
      return defaultProxyBridgeSettings();
    }
  }

  /** One local, atomic retirement: only providers that already inherited the old route are materialized. */
  retireLegacyOutboundProxy(): ProxyRetirementResult {
    const legacy = this.get();
    const proxy = legacy.upstreamProxyUrl;
    // User-Agent controls are retired. Preserve their historical storage values verbatim,
    // alongside any unrelated legacy fields; remove only the old proxy keys during migration.
    const { enabled: _legacyEnabled, upstreamProxyUrl: _legacyUrl, ...retained } = this.getRawSettings();
    if (!proxy) {
      if (_legacyEnabled !== undefined || _legacyUrl !== undefined) this.saveRawSettings(retained);
      return { migratedProviderCount: 0, blockedProviderIds: [], blocked: false };
    }
    const enabled = legacy.enabled !== false;
    type ProxyMigrationProvider = ProviderCredentialRow & { base_url: string; api_compat: string; endpoints_json: string };
    const candidates = enabled ? this.db.prepare(`
      SELECT id, api_key, encrypted_api_key, upstream_proxy_url, encrypted_upstream_proxy_url, base_url, api_compat, endpoints_json
        FROM provider_configs
       WHERE enabled = 1 AND auth_method <> 'auth_json'
         AND trim(upstream_proxy_url) = '' AND trim(encrypted_upstream_proxy_url) = ''
    `).all() as unknown as ProxyMigrationProvider[] : [];
    const inherited = candidates.filter(provider => {
      if (provider.api_compat !== "openai_embeddings" || !isLoopbackEndpoint(provider.base_url)) return true;
      try {
        const endpoints = JSON.parse(provider.endpoints_json || "[]") as Array<{ apiCompat?: string; baseUrl?: string }>;
        if (endpoints.some(endpoint => endpoint.apiCompat !== "openai_embeddings" ||
            !isLoopbackEndpoint(endpoint.baseUrl || provider.base_url))) return true;
      } catch {
        // Retain the network route for a provider with unreadable legacy endpoint metadata.
        return true;
      }
      // An embedding-only provider on loopback already bypassed the old global proxy.
      return !!this.db.prepare(`
        SELECT 1 FROM provider_candidate_models WHERE provider_id = ?
          AND api_compat NOT IN ('', 'openai_embeddings') LIMIT 1
      `).get(provider.id);
    });
    try {
      if (!this.codec?.isAvailable()) throw new Error(PROXY_RETIREMENT_ERROR);
      const encrypted = this.codec.encrypt(proxy);
      if (!encrypted) throw new Error(PROXY_RETIREMENT_ERROR);
      const credentials = new ProviderCredentials(this.db, this.codec);
      this.db.exec("SAVEPOINT outbound_proxy_retirement");
      try {
        const keep = this.db.prepare(`
          INSERT OR IGNORE INTO retired_outbound_proxy_routes (consumer, encrypted_proxy_url) VALUES (?, ?)
        `);
        if (enabled) {
          keep.run("desktop-update", encrypted);
          keep.run("chatgpt-subscription", encrypted);
        } else keep.run("disabled", encrypted);
        const protect = this.db.prepare(
          "INSERT OR IGNORE INTO provider_proxy_migration_protection (provider_id) VALUES (?)",
        );
        for (const row of inherited) {
          credentials.save(row.id, row, undefined, proxy);
          protect.run(row.id);
        }
        this.saveRawSettings(retained);
        this.db.exec("RELEASE outbound_proxy_retirement");
      } catch (error) {
        this.db.exec("ROLLBACK TO outbound_proxy_retirement; RELEASE outbound_proxy_retirement");
        throw error;
      }
      return { migratedProviderCount: inherited.length, blockedProviderIds: [], blocked: false };
    } catch {
      // Never print the old address/credentials or allow formerly proxied traffic to slip to direct.
      return { migratedProviderCount: 0, blockedProviderIds: inherited.map(row => row.id), blocked: enabled };
    }
  }

  getDesktopUpdateProxyUrl(): string | undefined {
    return this.readRetiredProxy("desktop-update");
  }

  getLegacyChatGptSubscriptionProxy(): string | undefined {
    return this.readRetiredProxy("chatgpt-subscription");
  }

  finishLegacyChatGptSubscriptionProxyMigration(): void {
    this.db.prepare("DELETE FROM retired_outbound_proxy_routes WHERE consumer = ?").run("chatgpt-subscription");
  }

  private readRetiredProxy(consumer: RetiredProxyConsumer): string | undefined {
    const legacy = this.get();
    if (legacy.enabled !== false && legacy.upstreamProxyUrl) throw new Error(PROXY_RETIREMENT_ERROR);
    const row = this.db.prepare("SELECT encrypted_proxy_url FROM retired_outbound_proxy_routes WHERE consumer = ?")
      .get(consumer) as { encrypted_proxy_url: string } | undefined;
    if (!row) return undefined;
    try {
      if (!this.codec?.isAvailable()) throw new Error(PROXY_RETIREMENT_ERROR);
      const value = this.codec.decrypt(row.encrypted_proxy_url);
      const validated = normalizeProxyBridgeSettingsSnapshot({ upstreamProxyUrl: value }).upstreamProxyUrl;
      if (!validated) throw new Error(PROXY_RETIREMENT_ERROR);
      return validated;
    } catch {
      throw new Error(PROXY_RETIREMENT_ERROR);
    }
  }

  save(snapshot: ProxyBridgeSettingsSnapshot): ProxyBridgeSettingsSnapshot {
    this.saveRawSettings(normalizeProxyBridgeSettingsSnapshot(snapshot) as Record<string, unknown>);
    return this.get();
  }

  private saveRawSettings(settings: Record<string, unknown>): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO workflow_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(PROXY_BRIDGE_SETTINGS_KEY, JSON.stringify(settings), now);
  }
}

/** Trim + validate one upstream User-Agent override. Empty means "not configured". */
function normalizeUpstreamUserAgentValue(value: unknown): string | undefined {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.includes("\r") || trimmed.includes("\n")) {
    throw new Error("上游 User-Agent 不能包含换行符。");
  }
  if (trimmed.length > MAX_UPSTREAM_USER_AGENT_LENGTH) {
    throw new Error(`上游 User-Agent 不能超过 ${MAX_UPSTREAM_USER_AGENT_LENGTH} 个字符。`);
  }
  return trimmed;
}

export function normalizeProxyBridgeSettingsSnapshot(value: unknown): ProxyBridgeSettingsSnapshot {
  if (!value || typeof value !== "object") {
    return defaultProxyBridgeSettings();
  }
  const record = value as Record<string, unknown>;
  const result: ProxyBridgeSettingsSnapshot = {};

  if (typeof record.enabled === "boolean") {
    result.enabled = record.enabled;
  }

  const rawUa = normalizeUpstreamUserAgentValue(record.upstreamUserAgent);
  if (rawUa) {
    result.upstreamUserAgent = rawUa;
  }

  const rawUserAgents = record.upstreamUserAgents;
  if (rawUserAgents && typeof rawUserAgents === "object") {
    const perCore: Partial<Record<UpstreamAgentCore, string>> = {};
    for (const core of UPSTREAM_AGENT_CORES) {
      const normalized = normalizeUpstreamUserAgentValue((rawUserAgents as Record<string, unknown>)[core]);
      if (normalized) {
        perCore[core] = normalized;
      }
    }
    if (Object.keys(perCore).length > 0) {
      result.upstreamUserAgents = perCore;
    }
  }

  const rawProxy = typeof record.upstreamProxyUrl === "string" ? record.upstreamProxyUrl.trim() : "";
  if (rawProxy) {
    if (rawProxy.includes("\r") || rawProxy.includes("\n")) {
      throw new Error("上游代理 URL 不能包含换行符。");
    }
    let url: URL;
    try {
      url = new URL(rawProxy);
    } catch {
      throw new Error(`无效的上游代理 URL: ${rawProxy}`);
    }
    const protocol = url.protocol.toLowerCase();
    if (!["http:", "https:", "socks5:", "socks:"].includes(protocol)) {
      throw new Error("代理仅支持 http://、https://、socks5:// 或 socks://");
    }
    if (!url.hostname) {
      throw new Error("上游代理 URL 缺少主机名。");
    }
    result.upstreamProxyUrl = rawProxy;
  }

  return result;
}
