import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { isCodexGatewayReasoningEffort, knownCodexGatewayReasoningEfforts } from "../shared/codex-gateway-reasoning";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import {
  ProviderCredentials,
  type ProviderCredentialRow,
  type ProviderSecretCodec,
} from "./provider-credentials";
export { createProviderSecretCodec, type ProviderSecretCodec } from "./provider-credentials";
import {
  isChatApiCompat,
  normalizeModelCapabilities,
  normalizeUpstreamApiCompat,
  type ModelCapability,
  type UpstreamApiCompat,
} from "../shared/api-compat";
import {
  AGENT_ROLES,
  type AgentRole,
  type CandidateModelInput,
  type CandidateModelView,
  type ModelSettingsSnapshot,
  type ProviderConfigInput,
  type ProviderEndpoint,
  type ProviderConfigView,
  type RoleRouteConfig,
  type RouteManualSpec,
  type RouteProfileInput,
  type RouteProfileView,
  type ThinkingEffort,
} from "../shared/ipc";
import { normalizeStoredPriceMultiplier } from "../shared/manual-spec-pricing";
import { normalizeProviderTokenCountMode } from "../shared/provider-token-count";
import type { CodexCatalogModelView } from "../shared/models";
import { normalizeApiVersion, normalizeRequestPath, splitBaseUrlAndRequestPath } from "./provider-models";

import { assertEndpointCredentialOrigin, protocolEndpoint } from "../shared/provider-endpoints";
import type { EmbeddingModelOption } from "../shared/im-operator";
import { embeddingBaseURL } from "./embedding-client";

interface ProviderRow extends ProviderCredentialRow {
  endpoints_json: string;
  name: string;
  base_url: string;
  request_path: string;
  version: string;
  api_compat: string;
  token_count_mode: string;
  auth_method: string;
  credential_pool_id: string;
  default_model: string;
  enabled: number;
  created_at: string;
  updated_at: string;
}

interface RouteProfileRow {
  id: string;
  name: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface RouteRow {
  candidate_model_id: string | null;
  profile_id: string;
  role: AgentRole;
  provider_id: string;
  model_id: string;
  api_compat: string | null;
  thinking_effort: string | null;
  models_dev_provider_key: string | null;
  models_dev_model_id: string | null;
  manual_context_tokens: number | null;
  manual_input_per_m: number | null;
  manual_output_per_m: number | null;
  manual_cache_read_per_m: number | null;
  manual_cache_write_per_m: number | null;
  manual_price_multiplier: number | null;
}

interface LegacyRouteRow {
  role: AgentRole;
  provider_id: string;
  model_id: string;
  thinking_effort: string | null;
}

interface CandidateModelRow {
  capabilities_json: string | null;
  endpoint_id: string | null;
  id: string;
  provider_id: string;
  model_id: string;
  base_url: string | null;
  request_path: string | null;
  version: string | null;
  api_compat: string | null;
  token_count_mode: string | null;
  display_name: string | null;
  models_dev_provider_key: string | null;
  models_dev_model_id: string | null;
  manual_context_tokens: number | null;
  manual_max_output_tokens: number | null;
  manual_supports_image_input: number | null;
  manual_supports_reasoning: number | null;
  manual_supports_native_web_search: number | null;
  manual_supports_remote_compaction: number | null;
  manual_input_per_m: number | null;
  manual_output_per_m: number | null;
  manual_cache_read_per_m: number | null;
  manual_cache_write_per_m: number | null;
  manual_price_multiplier: number | null;
  codex_effort_signature?: string | null;
  codex_efforts_json?: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ProviderConfigSecret extends ProviderConfigView {
  apiKey: string;
}

const DEFAULT_ROUTE_PROFILE_ID = "default";

export async function createProviderStore(
  dbPath: string,
  codec?: ProviderSecretCodec,
): Promise<ProviderStore> {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(dbPath);
  const store = new ProviderStore(db, codec);
  try {
    store.initialize();
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}

export class ProviderStore {
  private readonly credentials: ProviderCredentials;
  private blockedLegacyProxyProviderIds = new Set<string>();
  constructor(
    private readonly db: DatabaseSyncType,
    codec?: ProviderSecretCodec,
  ) {
    this.credentials = new ProviderCredentials(db, codec);
  }

  /** SAVEPOINT also works inside a larger synchronous migration or settings pull. */
  runInTransaction<T>(operation: () => T): T {
    if (operation.constructor.name === "AsyncFunction") throw new Error("服务商事务只支持同步操作。");
    this.db.exec("SAVEPOINT provider_store");
    try {
      const result = operation();
      if (result instanceof Promise) throw new Error("服务商事务只支持同步操作。");
      this.db.exec("RELEASE provider_store");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK TO provider_store; RELEASE provider_store");
      } catch {
        // SQLite may have rolled back a fatal storage error already.
      }
      throw error;
    }
  }

  private readChatGptModels: (() => readonly CodexCatalogModelView[]) | undefined;

  setChatGptModelCatalog(readModels: () => readonly CodexCatalogModelView[]): void {
    this.readChatGptModels = readModels;
  }

  /** Stateless roles can also call account models, which are not database candidates. */
  listStatelessModelCandidates(providerId: string): CandidateModelView[] {
    const provider = this.getProvider(providerId);
    if (provider?.authMethod !== "chatgpt_subscription") return this.listRouteCandidates(providerId);
    if (!this.readChatGptModels) throw new Error("ChatGPT OAuth 模型目录尚未初始化。");
    return this.readChatGptModels().map((model, sortOrder) => ({
      id: `account:${encodeURIComponent(providerId)}:${encodeURIComponent(model.modelId)}`,
      providerId,
      modelId: model.modelId,
      displayName: model.displayName,
      baseUrl: provider.baseUrl,
      requestPath: provider.requestPath,
      version: provider.version,
      apiCompat: "openai_responses",
      tokenCountMode: "openai_responses",
      manualSpec: {
        ...(model.contextWindow !== undefined ? { contextTokens: model.contextWindow } : {}),
        ...(model.supportsImageInput !== undefined ? { supportsImageInput: model.supportsImageInput } : {}),
      },
      sortOrder,
      createdAt: provider.createdAt,
      updatedAt: provider.updatedAt,
    }));
  }

  initialize(): void {
    this.runInTransaction(() => this.initializeSchema());
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS provider_proxy_migration_protection (
        provider_id TEXT PRIMARY KEY
      );
      CREATE TABLE IF NOT EXISTS provider_configs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key TEXT NOT NULL,
        default_model TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS route_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    this.migrateProviderRequestPath();
    this.migrateProviderAuthMethod();
    this.migrateProviderVersion();
    this.migrateRoleRoutesToProfiles();
    this.migrateRoleRoutesThinkingEffort();
    this.migrateRoleRoutesModelsDevMapping();
    this.migrateRoleRoutesManualSpec();
    this.migrateProviderApiCompat();
    this.migrateProviderTokenCountMode();
    this.migrateProviderUpstreamProxy();
    this.credentials.initialize();
    this.migrateRoleRoutesApiCompat();
    this.migrateLegacyOpenaiApiCompatValues();
    this.createCandidateTable("provider_candidate_models");
    this.migrateCandidateModelEndpoints();
    this.migrateCandidateEndpointReferences();
    this.migrateManualPriceMultiplier();
    this.migrateCandidateIdentity();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS provider_candidate_codex_efforts (
        candidate_id TEXT PRIMARY KEY REFERENCES provider_candidate_models(id) ON DELETE CASCADE,
        endpoint_signature TEXT NOT NULL,
        efforts_json TEXT NOT NULL
      )
    `);
    this.migrateRouteCandidateIds();
  }

  getSettings(): ModelSettingsSnapshot {
    return {
      providers: this.listProviders(),
      routeProfiles: [], // Retired compatibility field, not desktop settings.
      agentTemplates: [],
      mainAgentConfigs: [],
      mainAgentPrompts: [],
      subagentOrchestrations: [],
    };
  }

  private providerView(row: ProviderRow): ProviderConfigView {
    const result = { ...providerRowToView(row), ...this.credentials.view(row) };
    if (!result.credentialError && !row.upstream_proxy_url && this.blockedLegacyProxyProviderIds.has(row.id)) {
      return { ...result, credentialError: "旧出站代理迁移未完成，请恢复系统安全存储后重启，或为此服务商单独配置代理。" };
    }
    return result;
  }

  setBlockedLegacyProxyProviderIds(ids: readonly string[]): void {
    this.blockedLegacyProxyProviderIds = new Set(ids);
  }

  /** A legacy cloud snapshot lacks this per-provider proxy. Absence alone cannot clear the migration. */
  hasMigratedOutboundProxy(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM provider_proxy_migration_protection WHERE provider_id = ?").get(id);
  }

  private forgetMigratedOutboundProxy(id: string): void {
    this.db.prepare("DELETE FROM provider_proxy_migration_protection WHERE provider_id = ?").run(id);
  }

  getProvider(id: string): ProviderConfigView | undefined {
    const row = this.getProviderRow(id);
    return row ? this.providerView(row) : undefined;
  }

  listProviders(): ProviderConfigView[] {
    return this.listProviderRows().map((row) => this.providerView(row));
  }

  listEmbeddingModels(): EmbeddingModelOption[] {
    return this.listProviders().flatMap((provider) => {
      if (!provider.enabled || provider.authMethod !== "api_key" || provider.credentialError) return [];
      return this.listCandidateModels(provider.id).flatMap((candidate) => {
        if (candidate.apiCompat !== "openai_embeddings" || !candidate.capabilities?.includes("embedding"))
          return [];
        try {
          assertEndpointCredentialOrigin(provider, candidate);
          if (!embeddingCredentialsReady(provider, candidate)) return [];
          return [
            {
              candidateModelId: candidate.id,
              providerName: provider.name,
              displayName: candidate.displayName || candidate.modelId,
              model: candidate.modelId,
              baseURL: candidateEmbeddingBaseURL(candidate),
            },
          ];
        } catch {
          // Keep an unauthorised/invalid target visible for repair in provider settings only.
          return [];
        }
      });
    });
  }

  resolveEmbeddingProvider(candidateModelId: string, model: string, baseURL: string) {
    const candidate = this.getCandidateModel(candidateModelId);
    const provider = candidate && this.getProvider(candidate.providerId);
    if (
      !provider?.enabled ||
      provider.authMethod !== "api_key" ||
      candidate?.apiCompat !== "openai_embeddings" ||
      !candidate.capabilities?.includes("embedding") ||
      candidate.modelId !== model
    ) {
      throw new Error("Embedding 服务商或模型已不可用，请在记忆设置中重新选择。");
    }
    if (candidateEmbeddingBaseURL(candidate) !== baseURL) {
      throw new Error("Embedding 服务地址已变更，请在记忆设置中重新验证并保存。");
    }
    assertEndpointCredentialOrigin(provider, candidate);
    const secret = this.getProviderWithSecret(provider.id);
    if (!secret || !embeddingCredentialsReady(secret, candidate))
      throw new Error("Embedding 服务商尚未配置可用密钥，请先在本机配置。");
    return { apiKey: secret.apiKey, proxyUrl: secret.upstreamProxyUrl };
  }

  listRouteCandidates(providerId: string) {
    return this.listCandidateModels(providerId).filter((candidate) =>
      candidate.capabilities?.some((capability) => capability === "chat" || capability === "triage"),
    );
  }

  listProvidersWithSecrets(): ProviderConfigSecret[] {
    return this.listProviderRows().map((row) => {
      try {
        const credentials = this.credentials.read(row);
        const provider = this.providerView(row);
        if (provider.credentialError) return { ...provider, enabled: false, apiKey: "" };
        return { ...provider, ...credentials };
      } catch {
        // One locked key must not disable unrelated providers or fall through to unauthenticated requests.
        return { ...this.providerView(row), enabled: false, apiKey: "" };
      }
    });
  }

  getProviderWithSecret(id: string): ProviderConfigSecret | undefined {
    const row = this.getProviderRow(id);
    if (!row) return undefined;
    const credentials = this.credentials.read(row);
    const provider = this.providerView(row);
    if (provider.credentialError) throw new Error(provider.credentialError);
    return { ...provider, ...credentials };
  }

  clearProviderApiKey(id: string): void {
    const result = this.db
      .prepare(
        "UPDATE provider_configs SET api_key = '', encrypted_api_key = '', updated_at = ? WHERE id = ?",
      )
      .run(new Date().toISOString(), id);
    if (result.changes === 0) {
      throw new Error(`找不到 Provider：${id}`);
    }
  }

  /** Clear the per-provider upstream proxy URL (cloud sync: secret no longer present). */
  clearProviderUpstreamProxy(id: string): void {
    const result = this.db
      .prepare(
        "UPDATE provider_configs SET upstream_proxy_url = '', encrypted_upstream_proxy_url = '', updated_at = ? WHERE id = ?",
      )
      .run(new Date().toISOString(), id);
    if (result.changes === 0) {
      throw new Error(`找不到 Provider：${id}`);
    }
  }

  saveProvider(input: ProviderConfigInput): ProviderConfigView {
    validateProviderInput(input);
    const now = new Date().toISOString();
    const existing = input.id ? this.getProviderRow(input.id) : undefined;
    const id = input.id ?? createProviderId(input.name);
    const authMethod = input.authMethod ?? existing?.auth_method ?? "api_key";
    if (authMethod === "chatgpt_subscription" && input.apiKey?.trim())
      throw new Error("chatgpt_subscription provider must not store an API key.");
    const createdAt = existing?.created_at ?? now;

    return this.runInTransaction(() => {
      this.db
        .prepare(`
          INSERT INTO provider_configs (
            id, name, base_url, request_path, version, api_compat, token_count_mode,
            api_key, auth_method, credential_pool_id, upstream_proxy_url, default_model, enabled, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            base_url = excluded.base_url,
            request_path = excluded.request_path,
            version = excluded.version,
            api_compat = excluded.api_compat,
            token_count_mode = excluded.token_count_mode,
            auth_method = excluded.auth_method,
            credential_pool_id = excluded.credential_pool_id,
            default_model = excluded.default_model,
            enabled = excluded.enabled,
            updated_at = excluded.updated_at
        `)
        .run(
          id,
          input.name.trim(),
          input.baseUrl.trim(),
          normalizeRequestPath(input.requestPath ?? existing?.request_path),
          normalizeApiVersion(input.version ?? existing?.version),
          normalizeUpstreamApiCompat(input.apiCompat ?? existing?.api_compat),
          normalizeProviderTokenCountMode(input.tokenCountMode ?? existing?.token_count_mode),
          "",
          authMethod,
          input.credentialPoolId?.trim() ?? existing?.credential_pool_id ?? "",
          "",
          input.defaultModel.trim(),
          input.enabled ? 1 : 0,
          createdAt,
          now,
        );

      this.credentials.save(
        id,
        existing,
        authMethod === "chatgpt_subscription" ? "" : input.apiKey?.trim() || undefined,
        input.upstreamProxyUrl,
      );
      if (input.upstreamProxyUrl !== undefined && input.upstreamProxyUrl.trim() !== existing?.upstream_proxy_url) {
        this.forgetMigratedOutboundProxy(id);
      }
      if (input.endpoints !== undefined) {
        const endpoints = normalizeEndpoints(input.endpoints);
        const used = this.db
          .prepare("SELECT DISTINCT endpoint_id FROM provider_candidate_models WHERE provider_id = ?")
          .all(id) as Array<{ endpoint_id: string }>;
        for (const row of used) {
          if (
            row.endpoint_id &&
            row.endpoint_id !== "default" &&
            !protocolEndpoint(input, row.endpoint_id) &&
            !endpoints.some((endpoint) => endpoint.id === row.endpoint_id)
          ) {
            throw new Error(`端点 ${row.endpoint_id} 仍被候选模型引用，请先修改模型端点。`);
          }
        }
        this.db
          .prepare("UPDATE provider_configs SET endpoints_json = ? WHERE id = ?")
          .run(JSON.stringify(endpoints), id);
      }
      if (existing) {
        const current = this.getProviderRow(id) ?? fail("服务商保存失败。");
        const declared = this.db
          .prepare(`
          SELECT DISTINCT endpoint_id FROM provider_candidate_models
          WHERE provider_id = ? AND capabilities_json IS NOT NULL
        `)
          .all(id);
        for (const row of declared) {
          const endpoint = String(row.endpoint_id);
          if (
            this.resolveEndpoint(existing, endpoint).apiCompat !==
            this.resolveEndpoint(current, endpoint).apiCompat
          ) {
            this.db
              .prepare(`
              UPDATE provider_candidate_models SET capabilities_json = NULL WHERE provider_id = ? AND endpoint_id = ?
            `)
              .run(id, endpoint);
          }
        }
      }
      this.syncDefaultModelFromCandidates(id);
      return this.providerView(this.getProviderRow(id) ?? fail(`Provider ${id} was not saved`));
    });
  }

  deleteProvider(id: string): void {
    if (!this.getProviderRow(id)) {
      throw new Error(`找不到 Provider：${id}`);
    }

    this.runInTransaction(() => {
      this.archiveRetiredRoutesForProviderDeletion(id);
      this.db.prepare("DELETE FROM provider_candidate_models WHERE provider_id = ?").run(id);
      this.db.prepare("DELETE FROM provider_configs WHERE id = ?").run(id);
      this.forgetMigratedOutboundProxy(id);
    });
  }

  /**
   * Keep the old schema untouched on upgrade. A later, explicit provider deletion must
   * unlink its original rows for SQLite foreign keys, so archive whole presets first.
   * An archive has no provider FK and is never a model/role source.
   */
  private archiveRetiredRoutesForProviderDeletion(providerId: string): void {
    const profiles = this.db.prepare(`
      SELECT p.* FROM route_profiles p
      WHERE EXISTS (SELECT 1 FROM role_routes r WHERE r.profile_id = p.id AND r.provider_id = ?)
    `).all(providerId);
    if (!profiles.length) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS retired_model_route_profiles_archive (
        archive_id INTEGER PRIMARY KEY,
        profile_id TEXT NOT NULL,
        archived_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      )
    `);
    const snapshot = this.db.prepare("SELECT * FROM role_routes WHERE profile_id = ? ORDER BY role");
    const archive = this.db.prepare(`
      INSERT INTO retired_model_route_profiles_archive (profile_id, archived_at, snapshot_json)
      VALUES (?, ?, ?)
    `);
    const deleteRoutes = this.db.prepare("DELETE FROM role_routes WHERE profile_id = ?");
    const deleteProfile = this.db.prepare("DELETE FROM route_profiles WHERE id = ?");
    for (const profile of profiles) {
      const profileId = String(profile.id);
      archive.run(profileId, new Date().toISOString(), JSON.stringify({ profile, routes: snapshot.all(profileId) }));
      deleteRoutes.run(profileId);
      deleteProfile.run(profileId);
    }
  }

  /** Available to upgrade/rollback fixtures only; not read by live settings. */
  listRouteProfiles(): RouteProfileView[] {
    return this.listRouteProfileRows().map((row) => profileRowToView(row, this.listRoutesForProfile(row.id)));
  }

  saveRouteProfile(input: RouteProfileInput): RouteProfileView {
    return this.runInTransaction(() => this.writeRouteProfile(input));
  }

  private writeRouteProfile(input: RouteProfileInput): RouteProfileView {
    validateRouteProfileInput(input);
    const now = new Date().toISOString();
    const existing = input.id ? this.getRouteProfileRow(input.id) : undefined;
    const id = input.id ?? createRouteProfileId(input.name);
    const createdAt = existing?.created_at ?? now;

    this.db
      .prepare(`
        INSERT INTO route_profiles (id, name, is_active, created_at, updated_at)
        VALUES (?, ?, 0, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          updated_at = excluded.updated_at
      `)
      .run(id, input.name.trim(), createdAt, now);

    this.saveProfileRoutes(id, input.routes);

    return profileRowToView(
      this.getRouteProfileRow(id) ?? fail(`Route profile ${id} was not saved`),
      this.listRoutesForProfile(id),
    );
  }

  deleteRouteProfile(id: string): void {
    const profiles = this.listRouteProfileRows();
    if (profiles.length <= 1) {
      throw new Error("至少保留一套 SubAgents 编排配置。");
    }
    const target = profiles.find((profile) => profile.id === id);
    if (!target) {
      throw new Error(`找不到路由配置：${id}`);
    }

    this.db.prepare("DELETE FROM role_routes WHERE profile_id = ?").run(id);
    this.db.prepare("DELETE FROM route_profiles WHERE id = ?").run(id);
  }

  /** Cloud settings pull: replace all route profiles with the snapshot (may be empty). */
  replaceRouteProfilesForSync(profiles: readonly RouteProfileInput[]): void {
    this.runInTransaction(() => {
      const current = new Map(this.listRouteProfiles().map((profile) => [profile.id, profile.routes]));
      this.db.prepare("DELETE FROM role_routes").run();
      this.db.prepare("DELETE FROM route_profiles").run();
      for (const profile of profiles) {
        const previous = profile.id ? current.get(profile.id) : undefined;
        this.writeRouteProfile({
          ...profile,
          routes: profile.routes.map((route) => {
            if (route.candidateModelId !== undefined) return route;
            const prior = previous?.find(
              (item) =>
                item.role === route.role &&
                item.providerId === route.providerId &&
                item.modelId === route.modelId,
            );
            return prior?.candidateModelId ? { ...route, candidateModelId: prior.candidateModelId } : route;
          }),
        });
      }
    });
  }

  private saveProfileRoutes(profileId: string, routes: RoleRouteConfig[]): void {
    const normalizedRoutes = normalizeProfileRoutes(routes);
    this.db.prepare("DELETE FROM role_routes WHERE profile_id = ?").run(profileId);
    for (const route of normalizedRoutes) {
      this.saveRoleRoute(profileId, route);
    }
  }

  private saveRoleRoute(profileId: string, route: RoleRouteConfig): void {
    if (!AGENT_ROLES.includes(route.role)) {
      throw new Error(`Unsupported role: ${route.role}`);
    }
    if (!this.getProviderRow(route.providerId)) {
      throw new Error(`Provider ${route.providerId} does not exist`);
    }
    if (!route.modelId.trim()) {
      throw new Error(`Model id is required for ${route.role}`);
    }

    let candidateId = route.candidateModelId?.trim();
    if (candidateId) {
      const bound = this.db
        .prepare("SELECT provider_id FROM provider_candidate_models WHERE id = ?")
        .get(candidateId);
      if (bound && bound.provider_id !== route.providerId) throw new Error("候选模型与路由服务商不匹配。");
    } else {
      const unique = this.db
        .prepare(`
        SELECT MIN(id) AS id FROM provider_candidate_models WHERE provider_id = ? AND model_id = ? HAVING COUNT(*) = 1
      `)
        .get(route.providerId, route.modelId.trim());
      if (unique?.id) candidateId = String(unique.id);
    }
    const thinkingEffort = normalizeThinkingEffort(route.thinkingEffort);
    const modelsDev = normalizeModelsDevMapping(route.modelsDevMapping);
    const manual = normalizeManualSpec(route.manualSpec);
    this.db
      .prepare(`
        INSERT INTO role_routes (
          profile_id, role, provider_id, model_id, candidate_model_id, api_compat, thinking_effort,
          models_dev_provider_key, models_dev_model_id,
          manual_context_tokens, manual_input_per_m, manual_output_per_m,
          manual_cache_read_per_m, manual_cache_write_per_m, manual_price_multiplier,
          updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(profile_id, role) DO UPDATE SET
          provider_id = excluded.provider_id,
          model_id = excluded.model_id,
          candidate_model_id = excluded.candidate_model_id,
          api_compat = excluded.api_compat,
          thinking_effort = excluded.thinking_effort,
          models_dev_provider_key = excluded.models_dev_provider_key,
          models_dev_model_id = excluded.models_dev_model_id,
          manual_context_tokens = excluded.manual_context_tokens,
          manual_input_per_m = excluded.manual_input_per_m,
          manual_output_per_m = excluded.manual_output_per_m,
          manual_cache_read_per_m = excluded.manual_cache_read_per_m,
          manual_cache_write_per_m = excluded.manual_cache_write_per_m,
          manual_price_multiplier = excluded.manual_price_multiplier,
          updated_at = excluded.updated_at
      `)
      .run(
        profileId,
        route.role,
        route.providerId,
        route.modelId.trim(),
        candidateId || null,
        route.apiCompat ?? null,
        thinkingEffort,
        modelsDev?.providerKey ?? null,
        modelsDev?.modelId ?? null,
        manual?.contextTokens ?? null,
        manual?.inputPerM ?? null,
        manual?.outputPerM ?? null,
        manual?.cacheReadPerM ?? null,
        manual?.cacheWritePerM ?? null,
        manual?.priceMultiplier ?? null,
        new Date().toISOString(),
      );
  }

  private listRoutesForProfile(profileId: string): RoleRouteConfig[] {
    return this.db
      .prepare(`
        SELECT profile_id, role, provider_id, model_id, candidate_model_id, api_compat, thinking_effort,
               models_dev_provider_key, models_dev_model_id,
               manual_context_tokens, manual_input_per_m, manual_output_per_m,
               manual_cache_read_per_m, manual_cache_write_per_m, manual_price_multiplier
        FROM role_routes
        WHERE profile_id = ?
        ORDER BY role
      `)
      .all(profileId)
      .map((row) => routeRowToConfig(row as unknown as RouteRow));
  }

  private migrateProviderRequestPath(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "request_path")) return;
    this.db.exec(`ALTER TABLE provider_configs ADD COLUMN request_path TEXT NOT NULL DEFAULT ''`);

    const rows = this.db.prepare("SELECT id, base_url, request_path FROM provider_configs").all() as Array<{
      id: string;
      base_url: string;
      request_path: string;
    }>;

    for (const row of rows) {
      if (row.request_path) {
        continue;
      }
      const split = splitBaseUrlAndRequestPath(row.base_url);
      // Only split `/anthropic`-style message prefixes; keep service roots like `/zen` in base_url.
      if (split.requestPath === "/anthropic" && split.baseUrl !== row.base_url) {
        this.db
          .prepare("UPDATE provider_configs SET base_url = ?, request_path = ? WHERE id = ?")
          .run(split.baseUrl, split.requestPath, row.id);
      }
    }
  }

  /** API path version (e.g. v1). Historical empty/missing rows normalize to v1 on read/write. */
  private migrateProviderVersion(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "version")) {
      this.db.exec(`ALTER TABLE provider_configs ADD COLUMN version TEXT NOT NULL DEFAULT 'v1'`);
    }
    // Backfill empty strings (and any null if schema ever allows) to default v1.
    this.db.exec(`UPDATE provider_configs SET version = 'v1' WHERE version IS NULL OR TRIM(version) = ''`);
  }

  /** Per-provider outbound proxy URL. Empty means Mori does not add a proxy. */
  private migrateProviderUpstreamProxy(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "upstream_proxy_url")) {
      this.db.exec(`ALTER TABLE provider_configs ADD COLUMN upstream_proxy_url TEXT NOT NULL DEFAULT ''`);
    }
    this.db.exec(`UPDATE provider_configs SET upstream_proxy_url = '' WHERE upstream_proxy_url IS NULL`);
  }

  private migrateRoleRoutesToProfiles(): void {
    const tables = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'role_routes'")
      .all() as Array<{ name: string }>;
    if (tables.length === 0) {
      this.db.exec(`
        CREATE TABLE role_routes (
          profile_id TEXT NOT NULL,
          role TEXT NOT NULL,
          provider_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          thinking_effort TEXT,
          models_dev_provider_key TEXT,
          models_dev_model_id TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (profile_id, role),
          FOREIGN KEY(profile_id) REFERENCES route_profiles(id),
          FOREIGN KEY(provider_id) REFERENCES provider_configs(id)
        );
      `);
      return;
    }

    const columns = this.db.prepare("PRAGMA table_info(role_routes)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "profile_id")) {
      return;
    }

    const legacyRoutes = this.db
      .prepare("SELECT role, provider_id, model_id, thinking_effort FROM role_routes ORDER BY role")
      .all() as unknown as LegacyRouteRow[];

    this.db.exec(`
      CREATE TABLE role_routes_migrated (
        profile_id TEXT NOT NULL,
        role TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        thinking_effort TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (profile_id, role),
        FOREIGN KEY(profile_id) REFERENCES route_profiles(id),
        FOREIGN KEY(provider_id) REFERENCES provider_configs(id)
      );
    `);

    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO route_profiles (id, name, is_active, created_at, updated_at)
        VALUES (?, ?, 1, ?, ?)
      `)
      .run(DEFAULT_ROUTE_PROFILE_ID, "默认", now, now);

    const insertRoute = this.db.prepare(`
      INSERT INTO role_routes_migrated (profile_id, role, provider_id, model_id, thinking_effort, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const route of legacyRoutes) {
      insertRoute.run(
        DEFAULT_ROUTE_PROFILE_ID,
        route.role,
        route.provider_id,
        route.model_id,
        route.thinking_effort,
        now,
      );
    }

    this.db.exec("DROP TABLE role_routes");
    this.db.exec("ALTER TABLE role_routes_migrated RENAME TO role_routes");
  }

  private migrateRoleRoutesThinkingEffort(): void {
    const columns = this.db.prepare("PRAGMA table_info(role_routes)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "thinking_effort")) {
      return;
    }
    this.db.exec("ALTER TABLE role_routes ADD COLUMN thinking_effort TEXT");
  }

  private migrateRoleRoutesModelsDevMapping(): void {
    const columns = this.db.prepare("PRAGMA table_info(role_routes)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "models_dev_provider_key")) {
      return;
    }
    this.db.exec(`
      ALTER TABLE role_routes ADD COLUMN models_dev_provider_key TEXT;
      ALTER TABLE role_routes ADD COLUMN models_dev_model_id TEXT;
    `);
  }

  private migrateRoleRoutesManualSpec(): void {
    const columns = this.db.prepare("PRAGMA table_info(role_routes)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "manual_context_tokens")) {
      return;
    }
    this.db.exec(`
      ALTER TABLE role_routes ADD COLUMN manual_context_tokens INTEGER;
      ALTER TABLE role_routes ADD COLUMN manual_input_per_m REAL;
      ALTER TABLE role_routes ADD COLUMN manual_output_per_m REAL;
      ALTER TABLE role_routes ADD COLUMN manual_cache_read_per_m REAL;
      ALTER TABLE role_routes ADD COLUMN manual_cache_write_per_m REAL;
    `);
  }

  private migrateProviderApiCompat(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "api_compat")) {
      return;
    }
    this.db.exec(`ALTER TABLE provider_configs ADD COLUMN api_compat TEXT NOT NULL DEFAULT 'anthropic'`);
  }

  private migrateProviderTokenCountMode(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "token_count_mode")) {
      return;
    }
    this.db.exec(
      `ALTER TABLE provider_configs ADD COLUMN token_count_mode TEXT NOT NULL DEFAULT 'provider_native'`,
    );
  }

  private migrateRouteCandidateIds(): void {
    const columns = this.db.prepare("PRAGMA table_info(role_routes)").all();
    if (columns.some((column) => column.name === "candidate_model_id")) return;
    this.db.exec(`
      ALTER TABLE role_routes ADD COLUMN candidate_model_id TEXT;
      UPDATE role_routes SET candidate_model_id = (
        SELECT MIN(c.id) FROM provider_candidate_models c
        WHERE c.provider_id = role_routes.provider_id AND c.model_id = role_routes.model_id
        HAVING COUNT(*) = 1
      );
    `);
  }

  private migrateRoleRoutesApiCompat(): void {
    const columns = this.db.prepare("PRAGMA table_info(role_routes)").all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "api_compat")) {
      return;
    }
    this.db.exec(`ALTER TABLE role_routes ADD COLUMN api_compat TEXT`);
  }

  /** Rename legacy `openai` stored value to `openai_responses`. */
  private migrateLegacyOpenaiApiCompatValues(): void {
    this.db.exec(`
      UPDATE provider_configs SET api_compat = 'openai_responses' WHERE api_compat = 'openai';
      UPDATE role_routes SET api_compat = 'openai_responses' WHERE api_compat = 'openai';
    `);
  }

  private listProviderRows(): ProviderRow[] {
    return this.db
      .prepare(`
        SELECT endpoints_json, id, name, base_url, request_path, version, api_compat, token_count_mode,
               CASE WHEN api_key = '' THEN '' ELSE 'pending' END AS api_key,
               encrypted_api_key, encrypted_upstream_proxy_url, auth_method, credential_pool_id,
               upstream_proxy_url, default_model, enabled, created_at, updated_at
        FROM provider_configs
        ORDER BY updated_at DESC, name ASC
      `)
      .all() as unknown as ProviderRow[];
  }

  private migrateProviderAuthMethod(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "auth_method")) {
      this.db.exec(`ALTER TABLE provider_configs ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'api_key'`);
    }
    if (!columns.some((column) => column.name === "credential_pool_id")) {
      this.db.exec(`ALTER TABLE provider_configs ADD COLUMN credential_pool_id TEXT NOT NULL DEFAULT ''`);
    }
    this.db.exec(
      `UPDATE provider_configs SET auth_method = 'api_key' WHERE auth_method IS NULL OR TRIM(auth_method) = ''`,
    );
    this.db.exec(`UPDATE provider_configs SET credential_pool_id = '' WHERE credential_pool_id IS NULL`);
  }

  private getProviderRow(id: string): ProviderRow | undefined {
    return this.db
      .prepare(`
        SELECT endpoints_json, id, name, base_url, request_path, version, api_compat, token_count_mode,
               CASE WHEN api_key = '' THEN '' ELSE 'pending' END AS api_key,
               encrypted_api_key, encrypted_upstream_proxy_url, auth_method, credential_pool_id,
               upstream_proxy_url, default_model, enabled, created_at, updated_at
        FROM provider_configs
        WHERE id = ?
      `)
      .get(id) as ProviderRow | undefined;
  }

  private listRouteProfileRows(): RouteProfileRow[] {
    return this.db
      .prepare(`
        SELECT id, name, is_active, created_at, updated_at
        FROM route_profiles
        ORDER BY updated_at DESC, name ASC
      `)
      .all() as unknown as RouteProfileRow[];
  }

  private getRouteProfileRow(id: string): RouteProfileRow | undefined {
    return this.db
      .prepare(`
        SELECT id, name, is_active, created_at, updated_at
        FROM route_profiles
        WHERE id = ?
      `)
      .get(id) as RouteProfileRow | undefined;
  }

  private migrateManualPriceMultiplier(): void {
    const roleColumns = this.db.prepare("PRAGMA table_info(role_routes)").all() as Array<{ name: string }>;
    if (!roleColumns.some((column) => column.name === "manual_price_multiplier")) {
      this.db.exec("ALTER TABLE role_routes ADD COLUMN manual_price_multiplier REAL");
    }
    const candidateColumns = this.db.prepare("PRAGMA table_info(provider_candidate_models)").all() as Array<{
      name: string;
    }>;
    if (
      candidateColumns.length > 0 &&
      !candidateColumns.some((column) => column.name === "manual_price_multiplier")
    ) {
      this.db.exec("ALTER TABLE provider_candidate_models ADD COLUMN manual_price_multiplier REAL");
    }
    if (
      candidateColumns.length > 0 &&
      !candidateColumns.some((column) => column.name === "manual_supports_native_web_search")
    ) {
      this.db.exec(
        "ALTER TABLE provider_candidate_models ADD COLUMN manual_supports_native_web_search INTEGER",
      );
    }
    if (
      candidateColumns.length > 0 &&
      !candidateColumns.some((column) => column.name === "manual_supports_remote_compaction")
    ) {
      this.db.exec(
        "ALTER TABLE provider_candidate_models ADD COLUMN manual_supports_remote_compaction INTEGER",
      );
    }
  }

  // ─── Candidate Models ───────────────────────────────────────────────────────

  private createCandidateTable(name: "provider_candidate_models" | "provider_candidate_models_v2"): void {
    this.db.exec(`
      CREATE TABLE ${name === "provider_candidate_models" ? "IF NOT EXISTS" : ""} ${name} (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        endpoint_id TEXT NOT NULL DEFAULT 'default',
        capabilities_json TEXT,
        base_url TEXT,
        request_path TEXT,
        version TEXT,
        api_compat TEXT,
        token_count_mode TEXT,
        display_name TEXT,
        models_dev_provider_key TEXT,
        models_dev_model_id TEXT,
        manual_context_tokens INTEGER,
        manual_max_output_tokens INTEGER,
        manual_supports_image_input INTEGER,
        manual_supports_reasoning INTEGER,
        manual_supports_native_web_search INTEGER,
        manual_supports_remote_compaction INTEGER,
        manual_input_per_m REAL,
        manual_output_per_m REAL,
        manual_cache_read_per_m REAL,
        manual_cache_write_per_m REAL,
        manual_price_multiplier REAL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(provider_id) REFERENCES provider_configs(id) ON DELETE CASCADE
      );
    `);
  }

  /** SQLite cannot drop the old inline UNIQUE constraint. Copy columns by name, never regenerate IDs. */
  private migrateCandidateIdentity(): void {
    const columns = this.db.prepare("PRAGMA table_info(provider_candidate_models)").all();
    if (!columns.some((column) => column.name === "capabilities_json"))
      this.db.exec("ALTER TABLE provider_candidate_models ADD COLUMN capabilities_json TEXT");
    const indexes = this.db.prepare("PRAGMA index_list(provider_candidate_models)").all();
    const legacy = indexes.some((index) => {
      if (!index.unique) return false;
      const keys = this.db
        .prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno")
        .all(String(index.name))
        .map((row) => row.name);
      return keys.join(",") === "provider_id,model_id";
    });
    const nullableEndpoint = columns.some((column) => column.name === "endpoint_id" && !column.notnull);
    if (legacy || nullableEndpoint) {
      this.db.exec(
        "UPDATE provider_candidate_models SET endpoint_id = 'default' WHERE endpoint_id IS NULL OR endpoint_id = ''",
      );
      this.createCandidateTable("provider_candidate_models_v2");
      const names = this.db
        .prepare("PRAGMA table_info(provider_candidate_models)")
        .all()
        .map((column) => '"' + String(column.name).replaceAll('"', '""') + '"')
        .join(", ");
      this.db.exec(`
        INSERT INTO provider_candidate_models_v2 (${names}) SELECT ${names} FROM provider_candidate_models;
        DROP TABLE provider_candidate_models;
        ALTER TABLE provider_candidate_models_v2 RENAME TO provider_candidate_models;
      `);
    }
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS provider_candidate_identity
      ON provider_candidate_models(provider_id, model_id, endpoint_id)
    `);
  }

  private migrateCandidateModelEndpoints(): void {
    const migrated = (
      this.db.prepare("PRAGMA table_info(provider_candidate_models)").all() as Array<{ name: string }>
    ).some((column) => column.name === "endpoint_id");
    if (migrated) return;
    const columns = new Set(
      (this.db.prepare("PRAGMA table_info(provider_candidate_models)").all() as Array<{ name: string }>).map(
        (column) => column.name,
      ),
    );
    for (const [name, type] of [
      ["base_url", "TEXT"],
      ["request_path", "TEXT"],
      ["version", "TEXT"],
      ["api_compat", "TEXT"],
      ["token_count_mode", "TEXT"],
    ] as const) {
      if (!columns.has(name))
        this.db.exec(`ALTER TABLE provider_candidate_models ADD COLUMN ${name} ${type}`);
    }
    // Materialize legacy defaults without changing existing model overrides or protocols.
    this.db.exec(`
      UPDATE provider_candidate_models
      SET base_url = COALESCE(base_url, (SELECT base_url FROM provider_configs WHERE id = provider_id)),
          request_path = COALESCE(request_path, (SELECT request_path FROM provider_configs WHERE id = provider_id)),
          version = COALESCE(version, (SELECT version FROM provider_configs WHERE id = provider_id)),
          api_compat = COALESCE(api_compat, CASE
            WHEN EXISTS (
              SELECT 1 FROM role_routes r
              WHERE r.provider_id = provider_candidate_models.provider_id
                AND r.model_id = provider_candidate_models.model_id
                AND r.api_compat IS NOT NULL
                AND r.api_compat <> (SELECT api_compat FROM provider_configs p WHERE p.id = provider_candidate_models.provider_id)
            ) THEN ''
            ELSE (SELECT api_compat FROM provider_configs p WHERE p.id = provider_candidate_models.provider_id)
          END),
          token_count_mode = COALESCE(token_count_mode, (SELECT token_count_mode FROM provider_configs WHERE id = provider_id))
      WHERE base_url IS NULL OR request_path IS NULL OR version IS NULL OR api_compat IS NULL OR token_count_mode IS NULL
    `);
  }

  private migrateCandidateEndpointReferences(): void {
    const providerColumns = this.db.prepare("PRAGMA table_info(provider_configs)").all() as Array<{
      name: string;
    }>;
    if (!providerColumns.some((column) => column.name === "endpoints_json")) {
      this.db.exec("ALTER TABLE provider_configs ADD COLUMN endpoints_json TEXT NOT NULL DEFAULT '[]'");
    }
    const columns = this.db.prepare("PRAGMA table_info(provider_candidate_models)").all() as Array<{
      name: string;
    }>;
    if (columns.some((column) => column.name === "endpoint_id")) return;
    this.runInTransaction(() => {
      this.db.exec(
        "ALTER TABLE provider_candidate_models ADD COLUMN endpoint_id TEXT NOT NULL DEFAULT 'default'",
      );
      const rows = this.db
        .prepare("SELECT * FROM provider_candidate_models")
        .all() as unknown as CandidateModelRow[];
      for (const row of rows) {
        const provider = this.getProviderRow(row.provider_id);
        if (!provider) throw new Error(`候选模型 ${row.id} 的供应商不存在。`);
        try {
          validateConnection(
            row.base_url ?? provider.base_url,
            row.request_path ?? provider.request_path,
            normalizeApiVersion(row.version ?? provider.version),
          );
        } catch {
          // Preserve malformed legacy data in place instead of copying credentials into public endpoints.
          this.db.prepare("UPDATE provider_candidate_models SET api_compat = '' WHERE id = ?").run(row.id);
          continue;
        }
        const endpointId = this.ensureProviderEndpoint(provider, {
          baseUrl: row.base_url ?? provider.base_url,
          requestPath: row.request_path ?? provider.request_path,
          version: row.version ?? provider.version,
          apiCompat: knownProtocol(row.api_compat ?? provider.api_compat),
          tokenCountMode: normalizeProviderTokenCountMode(row.token_count_mode ?? provider.token_count_mode),
        });
        // Ambiguous legacy protocols remain visibly unresolved until explicitly selected.
        this.db
          .prepare(
            "UPDATE provider_candidate_models SET endpoint_id = ?, base_url = NULL, request_path = NULL, version = NULL, api_compat = ?, token_count_mode = NULL WHERE id = ?",
          )
          .run(
            endpointId,
            knownProtocol(row.api_compat ?? provider.api_compat) ? null : (row.api_compat ?? ""),
            row.id,
          );
      }
    });
  }

  private resolveEndpoint(provider: ProviderRow, endpointId: string): ProviderEndpoint {
    if (endpointId === "default")
      return {
        id: "default",
        name: "Default",
        baseUrl: provider.base_url,
        requestPath: provider.request_path,
        version: normalizeApiVersion(provider.version),
        apiCompat: normalizeUpstreamApiCompat(provider.api_compat),
        ...(provider.api_compat.startsWith("doubao_") ? { versionPolicy: "none" as const } : {}),
        tokenCountMode: normalizeProviderTokenCountMode(provider.token_count_mode),
      };
    const builtin = protocolEndpoint(
      {
        baseUrl: provider.base_url,
        requestPath: provider.request_path,
        version: normalizeApiVersion(provider.version),
        tokenCountMode: normalizeProviderTokenCountMode(provider.token_count_mode),
      },
      endpointId,
    );
    if (builtin) return builtin;
    const endpoint = (JSON.parse(provider.endpoints_json || "[]") as ProviderEndpoint[]).find(
      (entry) => entry.id === endpointId,
    );
    if (!endpoint) throw new Error(`供应商 ${provider.name} 的端点 ${endpointId} 不存在。`);
    return { ...endpoint, baseUrl: endpoint.baseUrl || provider.base_url };
  }

  private ensureProviderEndpoint(
    provider: ProviderRow,
    input: { [Key in keyof ProviderEndpoint]?: ProviderEndpoint[Key] | undefined },
  ): string {
    const target = {
      requestPath: normalizeRequestPath(input.requestPath),
      version: normalizeApiVersion(input.version),
      apiCompat: input.apiCompat ?? normalizeUpstreamApiCompat(provider.api_compat),
      tokenCountMode: normalizeProviderTokenCountMode(input.tokenCountMode ?? provider.token_count_mode),
    };
    const baseUrl = input.baseUrl?.trim() || provider.base_url;
    validateConnection(baseUrl, target.requestPath, target.version);
    if (!knownProtocol(target.apiCompat)) throw new Error("未知的端点协议，请重新选择。");
    const matches = (endpoint: ProviderEndpoint) =>
      (endpoint.baseUrl || provider.base_url) === baseUrl &&
      endpoint.requestPath === target.requestPath &&
      endpoint.version === target.version &&
      endpoint.versionPolicy !== "none" &&
      endpoint.apiCompat === target.apiCompat &&
      normalizeProviderTokenCountMode(endpoint.tokenCountMode) === target.tokenCountMode;
    if (matches(this.resolveEndpoint(provider, "default"))) return "default";
    const latest = this.getProviderRow(provider.id) ?? fail("端点所属服务商已不存在。");
    const endpoints = JSON.parse(latest.endpoints_json || "[]") as ProviderEndpoint[];
    const existing = endpoints.find(matches);
    if (existing) return existing.id;
    const endpoint: ProviderEndpoint = {
      ...target,
      id: `endpoint-${crypto.randomUUID()}`,
      name: `${target.apiCompat} ${target.requestPath || "/"}`,
      ...(baseUrl !== provider.base_url ? { baseUrl } : {}),
    };
    endpoints.push(endpoint);
    this.db
      .prepare("UPDATE provider_configs SET endpoints_json = ? WHERE id = ?")
      .run(JSON.stringify(endpoints), provider.id);
    return endpoint.id;
  }

  private candidateToView(
    row: CandidateModelRow,
    provider = this.getProviderRow(row.provider_id),
  ): CandidateModelView {
    if (!provider) throw new Error(`候选模型 ${row.id} 的供应商不存在。`);
    const view = candidateRowToView(row);
    let endpoint: ProviderEndpoint;
    try {
      endpoint = this.resolveEndpoint(provider, row.endpoint_id || "default");
      validateConnection(endpoint.baseUrl, endpoint.requestPath, endpoint.version);
    } catch {
      // Show broken bindings for repair without exposing copied legacy URLs or falling back to another target.
      return { ...view, endpointId: row.endpoint_id || "default", capabilities: [] };
    }
    // Ambiguous and unknown legacy protocols must not become Anthropic by normalization.
    const protocol =
      row.api_compat !== null
        ? knownProtocol(row.api_compat)
        : endpoint.id === "default"
          ? knownProtocol(provider.api_compat)
          : knownProtocol(endpoint.apiCompat);
    if (protocol) {
      try {
        view.capabilities = normalizeModelCapabilities(
          protocol,
          row.capabilities_json === null
            ? undefined
            : (JSON.parse(row.capabilities_json) as ModelCapability[]),
        );
        view.apiCompat = protocol;
      } catch {
        // An incompatible or corrupt declaration stays visible for repair, but grants no capabilities.
        view.capabilities = [];
        delete view.apiCompat;
      }
    } else {
      view.capabilities = [];
      delete view.apiCompat;
    }
    let codexEfforts: ReturnType<typeof knownCodexGatewayReasoningEfforts> = [];
    if (view.apiCompat === "openai_responses" && view.manualSpec?.supportsReasoning !== false &&
        typeof row.codex_efforts_json === "string" &&
        row.codex_effort_signature === codexCandidateEndpointSignature(view.modelId, endpoint, provider.base_url)) {
      try { codexEfforts = knownCodexGatewayReasoningEfforts(JSON.parse(row.codex_efforts_json)); }
      catch { /* Corrupt local declaration is not route capability evidence. */ }
    }
    return {
      ...view,
      ...(codexEfforts.length ? { codexGatewayReasoningEfforts: codexEfforts } : {}),
      endpointId: endpoint.id,
      baseUrl: endpoint.baseUrl || provider.base_url,
      requestPath: endpoint.requestPath,
      version: endpoint.version,
      ...(endpoint.versionPolicy ? { versionPolicy: endpoint.versionPolicy } : {}),
      tokenCountMode: normalizeProviderTokenCountMode(endpoint.tokenCountMode),
    };
  }

  getCandidateModel(id: string): CandidateModelView | undefined {
    const row = this.db.prepare(`
      SELECT candidate.*, effort.endpoint_signature AS codex_effort_signature,
             effort.efforts_json AS codex_efforts_json
      FROM provider_candidate_models candidate LEFT JOIN provider_candidate_codex_efforts effort ON effort.candidate_id = candidate.id
      WHERE candidate.id = ?
    `).get(id) as CandidateModelRow | undefined;
    return row ? this.candidateToView(row) : undefined;
  }

  listCandidateModels(providerId: string): CandidateModelView[] {
    const provider = this.getProviderRow(providerId);
    if (!provider) return [];
    return this.db
      .prepare(`
        SELECT endpoint_id, capabilities_json, id, provider_id, model_id, base_url, request_path, version, api_compat, token_count_mode, display_name,
               models_dev_provider_key, models_dev_model_id,
               manual_context_tokens, manual_max_output_tokens,
               manual_supports_image_input, manual_supports_reasoning,
               manual_supports_native_web_search,
               manual_supports_remote_compaction,
               manual_input_per_m, manual_output_per_m,
               manual_cache_read_per_m, manual_cache_write_per_m, manual_price_multiplier,
               sort_order, created_at, updated_at,
               effort.endpoint_signature AS codex_effort_signature, effort.efforts_json AS codex_efforts_json
        FROM provider_candidate_models candidate LEFT JOIN provider_candidate_codex_efforts effort ON effort.candidate_id = candidate.id
        WHERE provider_id = ?
        ORDER BY sort_order ASC, model_id ASC, endpoint_id ASC, id ASC
      `)
      .all(providerId)
      .map((row) => this.candidateToView(row as unknown as CandidateModelRow, provider));
  }

  /** The same candidate catalog as the main picker, read once for cross-provider filtering. */
  listCandidateModelsForProviders(providerIds: readonly string[]): CandidateModelView[] {
    if (!providerIds.length) return [];
    const providers = new Map(this.listProviderRows().map(provider => [provider.id, provider]));
    const rows = this.db.prepare(`
      SELECT candidate.*, effort.endpoint_signature AS codex_effort_signature,
             effort.efforts_json AS codex_efforts_json
      FROM provider_candidate_models candidate
      LEFT JOIN provider_candidate_codex_efforts effort ON effort.candidate_id = candidate.id
      WHERE candidate.provider_id IN (SELECT value FROM json_each(?))
      ORDER BY candidate.sort_order, candidate.model_id, candidate.endpoint_id, candidate.id
    `).all(JSON.stringify(providerIds)) as unknown as CandidateModelRow[];
    return rows.flatMap(row => {
      const provider = providers.get(row.provider_id);
      return provider ? [this.candidateToView(row, provider)] : [];
    });
  }

  saveCandidateModel(input: CandidateModelInput): CandidateModelView {
    return this.runInTransaction(() => this.writeCandidate(input));
  }

  private nextCandidateOrder(providerId: string): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM provider_candidate_models WHERE provider_id = ?",
      )
      .get(providerId);
    return Number(row?.next_order ?? 0);
  }

  private writeCandidate(input: CandidateModelInput): CandidateModelView {
    const providerId = input.providerId.trim();
    const modelId = input.modelId.trim();
    if (!providerId) throw new Error("Provider ID 不能为空。");
    if (!modelId) throw new Error("Model ID 不能为空。");
    if (input.id !== undefined && (!input.id.trim() || input.id !== input.id.trim()))
      throw new Error("候选模型 ID 无效。");
    const provider = this.getProviderRow(providerId);
    if (!provider) throw new Error(`找不到 Provider：${providerId}`);
    const now = new Date().toISOString();
    let existing: CandidateModelRow | undefined;
    if (input.id) {
      existing = this.db.prepare("SELECT * FROM provider_candidate_models WHERE id = ?").get(input.id) as
        | CandidateModelRow
        | undefined;
      if (existing && existing.provider_id !== providerId) throw new Error("候选模型不能跨供应商移动。");
    } else if (input.endpointId === undefined) {
      // Legacy writes have no ID or endpoint reference. Never guess between multiple uses.
      const matches = this.db
        .prepare("SELECT * FROM provider_candidate_models WHERE provider_id = ? AND model_id = ? LIMIT 2")
        .all(providerId, modelId) as unknown as CandidateModelRow[];
      if (matches.length > 1) throw new Error("同名模型有多个端点，请重新选择候选模型。");
      existing = matches[0];
    }
    if (
      existing &&
      existing.api_compat !== null &&
      !knownProtocol(existing.api_compat) &&
      input.endpointId === undefined &&
      input.apiCompat === undefined
    ) {
      throw new Error(`模型 ${modelId} 的旧路由协议与供应商默认值冲突，请确认模型协议后保存。`);
    }
    let endpointId = input.endpointId ?? existing?.endpoint_id ?? "default";
    // Only old snapshots/clients carry connection fields. Materialize one reusable custom endpoint.
    if (
      input.endpointId === undefined &&
      [input.baseUrl, input.requestPath, input.version, input.apiCompat, input.tokenCountMode].some(
        (value) => value !== undefined,
      )
    ) {
      const current = existing ? this.candidateToView(existing) : providerRowToView(provider);
      endpointId = this.ensureProviderEndpoint(provider, {
        baseUrl: input.baseUrl ?? current.baseUrl,
        requestPath: input.requestPath ?? current.requestPath,
        version: input.version ?? current.version,
        apiCompat: input.apiCompat ?? current.apiCompat,
        tokenCountMode: input.tokenCountMode ?? current.tokenCountMode,
      });
      if (!input.id && existing && existing.api_compat !== "" && endpointId !== existing.endpoint_id)
        existing = undefined;
    }
    const endpoint = this.resolveEndpoint(
      this.getProviderRow(providerId) ?? fail("端点所属服务商已不存在。"),
      endpointId,
    );
    const duplicate = this.db
      .prepare(`
      SELECT id FROM provider_candidate_models WHERE provider_id = ? AND model_id = ? AND endpoint_id = ?
    `)
      .get(providerId, modelId, endpointId);
    if (duplicate && duplicate.id !== existing?.id)
      throw new Error("同一服务商、模型与端点的候选已存在，请选择已有候选或另一个端点。");

    const id = existing?.id ?? input.id ?? createCandidateModelId();
    const switched = existing && existing.endpoint_id !== endpointId;
    const previous = existing && this.candidateToView(existing);
    const mapping = input.modelsDevMapping ?? (switched ? previous?.modelsDevMapping : undefined);
    const manual = input.manualSpec ?? (switched ? previous?.manualSpec : undefined);
    const displayName = input.displayName ?? (switched ? previous?.displayName : undefined);
    const capabilities =
      input.capabilities === undefined
        ? previous?.apiCompat === endpoint.apiCompat
          ? (existing?.capabilities_json ?? null)
          : null
        : JSON.stringify(normalizeModelCapabilities(endpoint.apiCompat, input.capabilities));
    const order = input.sortOrder ?? existing?.sort_order ?? this.nextCandidateOrder(providerId);
    this.db
      .prepare(`
        INSERT INTO provider_candidate_models (
          id, provider_id, model_id, endpoint_id, capabilities_json, display_name,
          models_dev_provider_key, models_dev_model_id,
          manual_context_tokens, manual_max_output_tokens,
          manual_supports_image_input, manual_supports_reasoning,
          manual_supports_native_web_search,
          manual_supports_remote_compaction,
          manual_input_per_m, manual_output_per_m,
          manual_cache_read_per_m, manual_cache_write_per_m, manual_price_multiplier,
          sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          model_id = excluded.model_id,
          endpoint_id = excluded.endpoint_id,
          capabilities_json = excluded.capabilities_json,
          base_url = NULL, request_path = NULL, version = NULL, api_compat = NULL, token_count_mode = NULL,
          display_name = excluded.display_name,
          models_dev_provider_key = excluded.models_dev_provider_key,
          models_dev_model_id = excluded.models_dev_model_id,
          manual_context_tokens = excluded.manual_context_tokens,
          manual_max_output_tokens = excluded.manual_max_output_tokens,
          manual_supports_image_input = excluded.manual_supports_image_input,
          manual_supports_reasoning = excluded.manual_supports_reasoning,
          manual_supports_native_web_search = excluded.manual_supports_native_web_search,
          manual_supports_remote_compaction = excluded.manual_supports_remote_compaction,
          manual_input_per_m = excluded.manual_input_per_m,
          manual_output_per_m = excluded.manual_output_per_m,
          manual_cache_read_per_m = excluded.manual_cache_read_per_m,
          manual_cache_write_per_m = excluded.manual_cache_write_per_m,
          manual_price_multiplier = excluded.manual_price_multiplier,
          sort_order = excluded.sort_order,
          updated_at = excluded.updated_at
      `)
      .run(
        id,
        providerId,
        modelId,
        endpointId,
        capabilities,
        displayName?.trim() ?? null,
        mapping?.providerKey?.trim() ?? null,
        mapping?.modelId?.trim() ?? null,
        manual?.contextTokens ?? null,
        manual?.maxOutputTokens ?? null,
        triStateToNullableInt(manual?.supportsImageInput),
        triStateToNullableInt(manual?.supportsReasoning),
        nativeWebSearchToNullableInt(manual?.supportsNativeWebSearch),
        triStateToNullableInt(manual?.supportsRemoteCompaction),
        manual?.inputPerM ?? null,
        manual?.outputPerM ?? null,
        manual?.cacheReadPerM ?? null,
        manual?.cacheWritePerM ?? null,
        manual?.priceMultiplier ?? null,
        order,
        existing?.created_at ?? now,
        now,
      );
    const endpointSignature = codexCandidateEndpointSignature(modelId, endpoint, provider.base_url);
    if (input.codexGatewayReasoningEfforts !== undefined) {
      const values = input.codexGatewayReasoningEfforts;
      if (!Array.isArray(values) || values.some(value => !isCodexGatewayReasoningEffort(value)) ||
          (values.length > 0 && (endpoint.apiCompat !== "openai_responses" || manual?.supportsReasoning === false))) {
        throw new Error("请只登记该 Responses 端点实际支持的 Codex 推理档位。");
      }
      const chosen = knownCodexGatewayReasoningEfforts(values);
      if (!chosen.length) {
        this.db.prepare("DELETE FROM provider_candidate_codex_efforts WHERE candidate_id = ?").run(id);
      } else {
        this.db.prepare(`
          INSERT INTO provider_candidate_codex_efforts (candidate_id, endpoint_signature, efforts_json)
          VALUES (?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET
            endpoint_signature = excluded.endpoint_signature, efforts_json = excluded.efforts_json
        `).run(id, endpointSignature, JSON.stringify(chosen));
      }
    } else {
      this.db.prepare(`
        DELETE FROM provider_candidate_codex_efforts WHERE candidate_id = ? AND endpoint_signature <> ?
      `).run(id, endpointSignature);
    }
    this.syncDefaultModelFromCandidates(providerId);
    return this.getCandidateModel(id) ?? fail("候选模型保存失败。");
  }

  deleteCandidateModel(id: string): void {
    this.runInTransaction(() => {
      const existing = this.db
        .prepare("SELECT provider_id FROM provider_candidate_models WHERE id = ?")
        .get(id) as { provider_id: string } | undefined;
      if (!existing) throw new Error(`找不到候选模型：${id}`);
      this.db.prepare("DELETE FROM provider_candidate_codex_efforts WHERE candidate_id = ?").run(id);
      this.db.prepare("DELETE FROM provider_candidate_models WHERE id = ?").run(id);
      this.syncDefaultModelFromCandidates(existing.provider_id, true);
    });
  }

  reorderCandidateModels(providerId: string, orderedIds: string[]): void {
    this.runInTransaction(() => {
      const current = this.db
        .prepare("SELECT id FROM provider_candidate_models WHERE provider_id = ?")
        .all(providerId);
      const ids = new Set(orderedIds);
      if (
        ids.size !== orderedIds.length ||
        current.length !== orderedIds.length ||
        current.some((candidate) => !ids.has(String(candidate.id)))
      )
        throw new Error("请按候选 ID 提供当前服务商的全部模型，不能重复或遗漏。");
      const update = this.db.prepare(
        "UPDATE provider_candidate_models SET sort_order = ?, updated_at = ? WHERE id = ? AND provider_id = ?",
      );
      const now = new Date().toISOString();
      orderedIds.forEach((id, index) => {
        update.run(index, now, id, providerId);
      });
      this.syncDefaultModelFromCandidates(providerId);
    });
  }

  bulkImportCandidateModels(
    providerId: string,
    modelIds: string[],
    endpointId = "default",
  ): CandidateModelView[] {
    return this.runInTransaction(
      () =>
        this.importCandidates(
          providerId,
          modelIds.map((id) => ({ id })),
          endpointId,
          false,
        ).added,
    );
  }

  /** An upstream refresh only fills blanks on the selected endpoint. Other uses are untouched. */
  syncCandidateModels(
    providerId: string,
    models: Array<{ id: string; displayName?: string }>,
    endpointId = "default",
  ): { models: CandidateModelView[]; changed: boolean } {
    return this.runInTransaction(() => {
      const { changed } = this.importCandidates(providerId, models, endpointId, true);
      return { models: this.listCandidateModels(providerId), changed };
    });
  }

  private importCandidates(
    providerId: string,
    models: Array<{ id: string; displayName?: string }>,
    endpointId: string,
    refresh: boolean,
  ) {
    const provider = this.getProviderRow(providerId);
    if (!provider) throw new Error(`找不到 Provider：${providerId}`);
    this.resolveEndpoint(provider, endpointId);
    const existing = this.db.prepare(`
      SELECT id, display_name FROM provider_candidate_models WHERE provider_id = ? AND model_id = ? AND endpoint_id = ?
    `);
    const insert = this.db.prepare(`
      INSERT INTO provider_candidate_models
        (id, provider_id, model_id, endpoint_id, display_name, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const update = this.db.prepare(
      "UPDATE provider_candidate_models SET display_name = ?, updated_at = ? WHERE id = ?",
    );
    const now = new Date().toISOString();
    let nextOrder = this.nextCandidateOrder(providerId);
    const seen = new Set<string>();
    const added: CandidateModelView[] = [];
    let changed = false;
    for (const model of models) {
      const modelId = model.id.trim();
      if (!modelId || seen.has(modelId)) continue;
      seen.add(modelId);
      const row = existing.get(providerId, modelId, endpointId) as
        | { id: string; display_name: string | null }
        | undefined;
      const label = model.displayName?.trim() || modelId;
      if (row) {
        if (refresh && !row.display_name?.trim()) {
          update.run(label, now, row.id);
          changed = true;
        }
        continue;
      }
      const id = createCandidateModelId();
      insert.run(id, providerId, modelId, endpointId, refresh ? label : null, nextOrder++, now, now);
      if (!refresh) added.push(this.getCandidateModel(id) ?? fail("导入候选模型失败。"));
      changed = true;
    }
    if (changed) this.syncDefaultModelFromCandidates(providerId);
    return { changed, added };
  }

  /** Dedicated media, embedding and triage models must never become chat defaults. */
  private syncDefaultModelFromCandidates(providerId: string, deleting = false): void {
    const candidates = this.listCandidateModels(providerId);
    const firstCandidate = candidates.find(
      (candidate) => isChatApiCompat(candidate.apiCompat) && candidate.capabilities?.includes("chat"),
    );
    const row = this.getProviderRow(providerId);
    if (!deleting && !candidates.length && isChatApiCompat(row?.api_compat)) return;
    if (!row) {
      return;
    }
    const nextDefault = firstCandidate?.modelId.trim() ?? "";
    if (row.default_model === nextDefault) {
      return;
    }
    this.db
      .prepare("UPDATE provider_configs SET default_model = ?, updated_at = ? WHERE id = ?")
      .run(nextDefault, new Date().toISOString(), providerId);
  }
}

/** Existing loopback servers can be keyless. A not-yet-synced remote credential must not send memory. */
function embeddingCredentialsReady(provider: ProviderConfigView, candidate: CandidateModelView): boolean {
  if (provider.hasApiKey) return true;
  const hostname = new URL(candidate.baseUrl || provider.baseUrl).hostname;
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function candidateEmbeddingBaseURL(candidate: CandidateModelView): string {
  if (!candidate.baseUrl) throw new Error("Embedding 端点缺少服务地址。");
  return embeddingBaseURL(
    candidate.baseUrl,
    candidate.requestPath,
    candidate.version,
    candidate.versionPolicy,
  );
}

function providerRowToView(row: ProviderRow): ProviderConfigView {
  const provider: ProviderConfigView = {
    id: row.id,
    endpoints: [],
    name: row.name,
    baseUrl: row.base_url,
    requestPath: row.request_path ?? "",
    version: normalizeApiVersion(row.version),
    apiCompat: normalizeUpstreamApiCompat(row.api_compat),
    tokenCountMode: normalizeProviderTokenCountMode(row.token_count_mode),
    authMethod: normalizeProviderAuthMethod(row.auth_method),
    ...(row.credential_pool_id ? { credentialPoolId: row.credential_pool_id } : {}),
    defaultModel: row.default_model,
    enabled: row.enabled === 1,
    hasApiKey: !!(row.api_key || row.encrypted_api_key),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  try {
    validateConnection(provider.baseUrl, provider.requestPath, provider.version);
    if (!provider.baseUrl) throw new Error();
  } catch {
    provider.baseUrl = "";
    provider.requestPath = "";
    provider.version = "v1";
    provider.credentialError = "旧服务地址可能包含凭据或无效路径，请重新填写服务地址。";
  }
  try {
    provider.endpoints = normalizeEndpoints(JSON.parse(row.endpoints_json || "[]") as ProviderEndpoint[]);
  } catch {
    provider.credentialError = "服务商端点无法安全读取，请重新配置端点。";
  }
  if (!knownProtocol(row.api_compat)) provider.credentialError = "旧服务商协议未知，请确认协议后再使用凭据。";
  if (provider.credentialError) provider.enabled = false;
  return provider;
}

function profileRowToView(row: RouteProfileRow, routes: RoleRouteConfig[]): RouteProfileView {
  return {
    id: row.id,
    name: row.name,
    routes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function routeRowToConfig(row: RouteRow): RoleRouteConfig {
  const effort = parseThinkingEffort(row.thinking_effort);
  const modelsDevMapping = parseModelsDevMapping(row.models_dev_provider_key, row.models_dev_model_id);
  const manualSpec = parseManualSpecRow(row);
  const apiCompat = row.api_compat ? normalizeUpstreamApiCompat(row.api_compat) : undefined;
  return {
    role: row.role,
    providerId: row.provider_id,
    modelId: row.model_id,
    ...(row.candidate_model_id ? { candidateModelId: row.candidate_model_id } : {}),
    ...(apiCompat && { apiCompat }),
    ...(effort && { thinkingEffort: effort }),
    ...(modelsDevMapping && { modelsDevMapping }),
    ...(manualSpec && { manualSpec }),
  };
}

const THINKING_EFFORT_VALUES = new Set<ThinkingEffort>(["off", "low", "medium", "high", "xhigh", "max"]);

function parseThinkingEffort(value: string | null | undefined): ThinkingEffort | undefined {
  if (!value) {
    return undefined;
  }
  return THINKING_EFFORT_VALUES.has(value as ThinkingEffort) ? (value as ThinkingEffort) : undefined;
}

function normalizeThinkingEffort(value: ThinkingEffort | undefined): string | null {
  if (!value) {
    return null;
  }
  return THINKING_EFFORT_VALUES.has(value) ? value : null;
}

function parseModelsDevMapping(
  providerKey: string | null | undefined,
  modelId: string | null | undefined,
): RoleRouteConfig["modelsDevMapping"] {
  if (!providerKey?.trim() || !modelId?.trim()) {
    return undefined;
  }
  return {
    providerKey: providerKey.trim(),
    modelId: modelId.trim(),
  };
}

function normalizeModelsDevMapping(
  value: RoleRouteConfig["modelsDevMapping"],
): RoleRouteConfig["modelsDevMapping"] {
  if (!value?.providerKey.trim() || !value.modelId.trim()) {
    return undefined;
  }
  return {
    providerKey: value.providerKey.trim(),
    modelId: value.modelId.trim(),
  };
}

function parseManualSpecRow(row: RouteRow): RouteManualSpec | undefined {
  const contextTokens = parsePositiveInt(row.manual_context_tokens);
  const inputPerM = parseNonNegativeNumber(row.manual_input_per_m);
  const outputPerM = parseNonNegativeNumber(row.manual_output_per_m);
  const cacheReadPerM = parseNonNegativeNumber(row.manual_cache_read_per_m);
  const cacheWritePerM = parseNonNegativeNumber(row.manual_cache_write_per_m);
  const priceMultiplier = parseStoredPriceMultiplier(row.manual_price_multiplier);
  if (
    contextTokens === undefined &&
    inputPerM === undefined &&
    outputPerM === undefined &&
    cacheReadPerM === undefined &&
    cacheWritePerM === undefined &&
    priceMultiplier === undefined
  ) {
    return undefined;
  }
  return {
    ...(contextTokens !== undefined && { contextTokens }),
    ...(inputPerM !== undefined && { inputPerM }),
    ...(outputPerM !== undefined && { outputPerM }),
    ...(cacheReadPerM !== undefined && { cacheReadPerM }),
    ...(cacheWritePerM !== undefined && { cacheWritePerM }),
    ...(priceMultiplier !== undefined && { priceMultiplier }),
  };
}

function normalizeManualSpec(value: RouteManualSpec | undefined): RouteManualSpec | undefined {
  if (!value) {
    return undefined;
  }
  const contextTokens = parsePositiveInt(value.contextTokens);
  const inputPerM = parseNonNegativeNumber(value.inputPerM);
  const outputPerM = parseNonNegativeNumber(value.outputPerM);
  const cacheReadPerM = parseNonNegativeNumber(value.cacheReadPerM);
  const cacheWritePerM = parseNonNegativeNumber(value.cacheWritePerM);
  const priceMultiplier = parseStoredPriceMultiplier(value.priceMultiplier);
  if (
    contextTokens === undefined &&
    inputPerM === undefined &&
    outputPerM === undefined &&
    cacheReadPerM === undefined &&
    cacheWritePerM === undefined &&
    priceMultiplier === undefined
  ) {
    return undefined;
  }
  return {
    ...(contextTokens !== undefined && { contextTokens }),
    ...(inputPerM !== undefined && { inputPerM }),
    ...(outputPerM !== undefined && { outputPerM }),
    ...(cacheReadPerM !== undefined && { cacheReadPerM }),
    ...(cacheWritePerM !== undefined && { cacheWritePerM }),
    ...(priceMultiplier !== undefined && { priceMultiplier }),
  };
}

function parsePositiveInt(value: number | undefined | null): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  const rounded = Math.floor(value);
  return rounded > 0 ? rounded : undefined;
}

function parseNonNegativeNumber(value: number | undefined | null): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  return value >= 0 ? value : undefined;
}

function parseStoredPriceMultiplier(value: number | undefined | null): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return normalizeStoredPriceMultiplier(value);
}

function normalizeProfileRoutes(routes: RoleRouteConfig[]): RoleRouteConfig[] {
  const routesByRole = new Map<AgentRole, RoleRouteConfig>();
  for (const route of routes) {
    routesByRole.set(route.role, route);
  }
  return AGENT_ROLES.map((role) => {
    const route = routesByRole.get(role);
    if (!route) {
      throw new Error(`Route for ${role} is required.`);
    }
    return route;
  });
}

function validateProviderInput(input: ProviderConfigInput): void {
  if (!input.name.trim()) throw new Error("Provider name is required.");
  if (input.id !== undefined && (!input.id.trim() || input.id.trim() !== input.id))
    throw new Error("服务商 ID 无效。");
  if (input.apiCompat !== undefined && !knownProtocol(input.apiCompat))
    throw new Error("未知的服务商协议，请重新选择。");
  if (!input.baseUrl.trim().startsWith("http://") && !input.baseUrl.trim().startsWith("https://")) {
    throw new Error("Provider baseURL must start with http:// or https://.");
  }
  const requestPath = input.requestPath?.trim();
  if (requestPath && !requestPath.startsWith("/")) {
    throw new Error("请求端点须以 / 开头，例如 /anthropic。");
  }
  validateConnection(
    input.baseUrl.trim(),
    normalizeRequestPath(input.requestPath),
    normalizeApiVersion(input.version),
  );
  const authMethod = input.authMethod ?? "api_key";
  if (!["api_key", "oauth", "auth_json", "chatgpt_subscription"].includes(authMethod)) {
    throw new Error(`Unsupported provider auth method: ${authMethod}`);
  }
  if (authMethod === "chatgpt_subscription" && input.apiKey?.trim()) {
    throw new Error("chatgpt_subscription provider must not store an API key.");
  }
}

function normalizeProviderAuthMethod(
  value: string | undefined,
): "api_key" | "oauth" | "auth_json" | "chatgpt_subscription" {
  switch (value) {
    case "oauth":
    case "auth_json":
    case "chatgpt_subscription":
    case "api_key":
      return value;
    default:
      return "api_key";
  }
}

function validateRouteProfileInput(input: RouteProfileInput): void {
  if (!input.name.trim()) {
    throw new Error("路由配置名称不能为空。");
  }
  normalizeProfileRoutes(input.routes);
}

function createProviderId(name: string): string {
  const suffix = Math.random().toString(36).slice(2, 8);
  const normalizedName = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return `${normalizedName || "provider"}-${suffix}`;
}

function createRouteProfileId(name: string): string {
  const suffix = Math.random().toString(36).slice(2, 8);
  const normalizedName = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return `${normalizedName || "route-profile"}-${suffix}`;
}

function candidateRowToView(row: CandidateModelRow): CandidateModelView {
  const modelsDevMapping = parseModelsDevMapping(row.models_dev_provider_key, row.models_dev_model_id);
  const contextTokens = parsePositiveInt(row.manual_context_tokens);
  const maxOutputTokens = parsePositiveInt(row.manual_max_output_tokens);
  const inputPerM = parseNonNegativeNumber(row.manual_input_per_m);
  const outputPerM = parseNonNegativeNumber(row.manual_output_per_m);
  const cacheReadPerM = parseNonNegativeNumber(row.manual_cache_read_per_m);
  const cacheWritePerM = parseNonNegativeNumber(row.manual_cache_write_per_m);
  const priceMultiplier = parseStoredPriceMultiplier(row.manual_price_multiplier);
  const supportsImageInput =
    row.manual_supports_image_input === null || row.manual_supports_image_input === undefined
      ? undefined
      : row.manual_supports_image_input === 1;
  const supportsReasoning =
    row.manual_supports_reasoning === null || row.manual_supports_reasoning === undefined
      ? undefined
      : row.manual_supports_reasoning === 1;
  const supportsNativeWebSearch = nullableIntToNativeWebSearch(row.manual_supports_native_web_search);
  const supportsRemoteCompaction =
    row.manual_supports_remote_compaction == null ? undefined : row.manual_supports_remote_compaction === 1;
  const hasManualSpec =
    contextTokens !== undefined ||
    maxOutputTokens !== undefined ||
    inputPerM !== undefined ||
    outputPerM !== undefined ||
    cacheReadPerM !== undefined ||
    cacheWritePerM !== undefined ||
    priceMultiplier !== undefined ||
    supportsImageInput !== undefined ||
    supportsReasoning !== undefined ||
    supportsNativeWebSearch !== undefined ||
    supportsRemoteCompaction !== undefined;
  const manualSpec: RouteManualSpec | undefined = hasManualSpec
    ? {
        ...(contextTokens !== undefined && { contextTokens }),
        ...(maxOutputTokens !== undefined && { maxOutputTokens }),
        ...(supportsImageInput !== undefined && { supportsImageInput }),
        ...(supportsReasoning !== undefined && { supportsReasoning }),
        ...(supportsNativeWebSearch !== undefined && { supportsNativeWebSearch }),
        ...(supportsRemoteCompaction !== undefined && { supportsRemoteCompaction }),
        ...(inputPerM !== undefined && { inputPerM }),
        ...(outputPerM !== undefined && { outputPerM }),
        ...(cacheReadPerM !== undefined && { cacheReadPerM }),
        ...(cacheWritePerM !== undefined && { cacheWritePerM }),
        ...(priceMultiplier !== undefined && { priceMultiplier }),
      }
    : undefined;
  const view: CandidateModelView = {
    id: row.id,
    providerId: row.provider_id,
    modelId: row.model_id,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.display_name) view.displayName = row.display_name;
  if (modelsDevMapping) view.modelsDevMapping = modelsDevMapping;
  if (manualSpec) view.manualSpec = manualSpec;
  return view;
}

function codexCandidateEndpointSignature(modelId: string, endpoint: ProviderEndpoint, providerBaseUrl: string): string {
  return createHash("sha256").update(JSON.stringify([modelId, endpoint.id, endpoint.baseUrl || providerBaseUrl,
    endpoint.requestPath, endpoint.version, endpoint.versionPolicy, endpoint.apiCompat])).digest("hex");
}

function createCandidateModelId(): string {
  return "cand-" + crypto.randomUUID();
}

function nativeWebSearchToNullableInt(value: boolean | undefined): number | null {
  if (value === false) {
    return 0;
  }
  return null;
}

function nullableIntToNativeWebSearch(value: number | null | undefined): boolean | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return value !== 0;
}

function triStateToNullableInt(value: boolean | undefined): number | null {
  if (value === undefined) return null;
  return value ? 1 : 0;
}

function fail(message: string): never {
  throw new Error(message);
}

function knownProtocol(value: string | undefined | null): UpstreamApiCompat | undefined {
  const protocol = normalizeUpstreamApiCompat(value);
  return protocol === value || value === "openai" ? protocol : undefined;
}

function validateConnection(baseUrl: string | undefined, requestPath: string, version: string): void {
  if (baseUrl) {
    try {
      const url = new URL(baseUrl);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error();
    } catch {
      throw new Error("端点地址须是 HTTP(S) 地址，不能包含凭据、查询参数或片段。");
    }
  }
  if (
    /[?#\\\r\n]/.test(requestPath) ||
    /^\/\//.test(requestPath) ||
    /(^|\/)\.{1,2}(\/|$)/.test(requestPath) ||
    !/^[\w-][\w.-]*$/.test(version)
  )
    throw new Error("端点路径或版本无效，不能使用绝对地址、凭据或查询参数。");
}

function normalizeEndpoints(endpoints: readonly ProviderEndpoint[]): ProviderEndpoint[] {
  const ids = new Set<string>();
  return endpoints.map((endpoint) => {
    const id = endpoint.id.trim();
    if (!id || id === "default" || id.startsWith("protocol:") || ids.has(id))
      throw new Error("端点 ID 为空、重复或使用了保留值 default、protocol:。");
    ids.add(id);
    const baseUrl = endpoint.baseUrl?.trim();
    const requestPath = normalizeRequestPath(endpoint.requestPath);
    const version = normalizeApiVersion(endpoint.version);
    const apiCompat = knownProtocol(endpoint.apiCompat);
    if (!apiCompat) throw new Error("未知的端点协议，请重新选择。");
    if (endpoint.versionPolicy !== undefined && !["append", "none"].includes(endpoint.versionPolicy))
      throw new Error("未知的端点版本规则。");
    validateConnection(baseUrl, requestPath, version);
    // An address change invalidates consent; only retain the exact origin the user approved.
    const approved =
      baseUrl && endpoint.credentialOrigin === new URL(baseUrl).origin
        ? endpoint.credentialOrigin
        : undefined;
    return {
      id,
      name: endpoint.name.trim() || id,
      ...(baseUrl ? { baseUrl } : {}),
      ...(approved ? { credentialOrigin: approved } : {}),
      ...(endpoint.versionPolicy ? { versionPolicy: endpoint.versionPolicy } : {}),
      requestPath,
      version,
      apiCompat,
      tokenCountMode: normalizeProviderTokenCountMode(endpoint.tokenCountMode),
    };
  });
}
