import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  API_COMPAT_THEME,
  isMediaApiCompat,
  MEDIA_PROTOCOLS,
  type MediaApiCompat,
  type ModelCapability,
  normalizeModelCapabilities,
  supportsModelCapability,
} from "../shared/api-compat";
import type { CandidateModelView, ProviderConfigView, ProviderEndpoint } from "../shared/ipc";
import {
  isMediaCapability,
  type MediaCandidateOption,
  type MediaCapability,
} from "../shared/media-candidates";
import {
  assertEndpointCredentialOrigin,
  candidateEndpoints,
  mediaEndpointRoot,
} from "../shared/provider-endpoints";
import type { ProviderStore } from "./provider-store";

export interface ResolvedMediaCandidate extends MediaCandidateOption {
  apiKey: string;
  proxyUrl?: string;
}

type Feature = "asr" | "tts" | "image";
export interface LegacyMediaSource {
  feature: Feature;
  profileId: string;
  name: string;
  endpoint: string;
  modelId: string;
  apiCompat: MediaApiCompat;
  capabilities: ModelCapability[];
  apiKey: string;
}

export interface MediaCandidateService {
  resolve(candidateModelId: string, capability: MediaCapability): ResolvedMediaCandidate;
  migrate(source: LegacyMediaSource): string;
  markBound(feature: Feature, profileId: string, candidateModelId: string): void;
  markPending(feature: Feature, profileId: string): void;
}

export function isLocalMediaProvider(id: string): boolean {
  return id.startsWith("local-tts-");
}

function viewFor(
  provider: ProviderConfigView,
  candidate: CandidateModelView,
  capability: MediaCapability,
): MediaCandidateOption {
  if (!provider.enabled || candidate.providerId !== provider.id || provider.authMethod !== "api_key") {
    throw new Error("服务商已停用、已移除或不支持 API 密钥，请在服务商设置中检查。");
  }
  if (provider.credentialError) throw new Error(provider.credentialError);
  const { apiCompat } = candidate;
  if (!isMediaApiCompat(apiCompat) || !supportsModelCapability(candidate, capability)) {
    throw new Error("所选模型的上游端点不再支持此功能，请重新选择。");
  }
  const endpointId = candidate.endpointId || "default";
  const custom = provider.endpoints?.find((row) => row.id === endpointId);
  if (endpointId !== "default" && endpointId !== "protocol:" + apiCompat && custom?.apiCompat !== apiCompat) {
    throw new Error("候选模型的端点已删除或协议不匹配，请重新绑定。");
  }
  if (
    !candidate.modelId.trim() ||
    !candidate.baseUrl ||
    (endpointId === "default" && provider.apiCompat !== apiCompat)
  ) {
    throw new Error("当前候选模型缺少有效地址、协议或模型 ID。");
  }
  assertEndpointCredentialOrigin(provider, candidate);
  const declaredPolicy = custom?.versionPolicy ?? candidate.versionPolicy;
  const endpoint = mediaEndpointRoot({
    baseUrl: candidate.baseUrl,
    apiCompat,
    requestPath: candidate.requestPath ?? "",
    version: candidate.version || provider.version,
    ...(declaredPolicy ? { versionPolicy: declaredPolicy } : {}),
  });
  return {
    candidateModelId: candidate.id,
    providerId: provider.id,
    providerName: provider.name,
    endpointId,
    endpointName: custom?.name || API_COMPAT_THEME[apiCompat].label,
    modelId: candidate.modelId,
    ...(candidate.displayName ? { displayName: candidate.displayName } : {}),
    apiCompat,
    endpoint,
    capabilities: normalizeModelCapabilities(apiCompat, candidate.capabilities),
  };
}

/** The migration ledger never contains credentials or error strings from clients. Each row can resume
 * after a crash between (1) saving the catalog and (2) updating the feature's own SQLite connection. */
export class MediaCandidateCatalog implements MediaCandidateService {
  constructor(
    private readonly providers: ProviderStore,
    private readonly db: DatabaseSync,
    private readonly snapshotReady = true,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS media_candidate_migrations (
        feature TEXT NOT NULL, profile_id TEXT NOT NULL,
        provider_id TEXT, endpoint_id TEXT, candidate_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending', 'prepared', 'bound')),
        version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(feature, profile_id)
      );
    `);
  }

  list(capability: MediaCapability): MediaCandidateOption[] {
    if (!isMediaCapability(capability)) throw new Error("请选择有效的模型能力。");
    const options: MediaCandidateOption[] = [];
    for (const provider of this.providers.listProviders()) {
      if (
        !provider.enabled ||
        provider.authMethod !== "api_key" ||
        !provider.hasApiKey ||
        provider.credentialError
      )
        continue;
      for (const candidate of this.providers.listCandidateModels(provider.id)) {
        if (!supportsModelCapability(candidate, capability)) continue;
        try {
          options.push(viewFor(provider, candidate, capability));
        } catch {
          // A broken target stays visible in its saved preference as unavailable, never as a new choice.
        }
      }
    }
    return options;
  }

  resolve(candidateModelId: string, capability: MediaCapability): ResolvedMediaCandidate {
    if (!candidateModelId?.trim() || !isMediaCapability(capability))
      throw new Error("请先选择对应的候选模型。");
    const candidate = this.providers.getCandidateModel(candidateModelId);
    const provider = candidate && this.providers.getProvider(candidate.providerId);
    if (!provider || !candidate) throw new Error("候选模型或服务商已移除，请在设置中重新绑定。");
    const option = viewFor(provider, candidate, capability);
    // Secrets are requested only after the caller, endpoint and origin have been checked.
    const credentials = this.providers.getProviderWithSecret(provider.id);
    if (!credentials?.apiKey.trim()) throw new Error("服务商尚未配置可用密钥，请在本机配置或同步凭据。");
    const proxyUrl = credentials.upstreamProxyUrl;
    return { ...option, apiKey: credentials.apiKey, ...(proxyUrl ? { proxyUrl } : {}) };
  }

  migrate(source: LegacyMediaSource): string {
    const { feature, profileId, apiCompat, modelId, name, apiKey } = source;
    const capability: MediaCapability = feature === "image" ? "image_generation" : feature;
    if (!this.snapshotReady) throw new Error("安全存储不可用，暂缓迁移。");
    if (
      !isMediaApiCompat(apiCompat) ||
      MEDIA_PROTOCOLS[apiCompat].type !== capability ||
      !source.endpoint.trim() ||
      !apiKey.trim() ||
      !profileId.trim() ||
      !modelId.trim()
    ) {
      throw new Error("原配置不完整或协议未知，请手动重新绑定。");
    }
    const capabilities = normalizeModelCapabilities(apiCompat, source.capabilities);
    if (!capabilities.includes(capability)) throw new Error("此模型未声明原功能所需的能力。");
    const endpoint = mediaEndpointRoot({
      apiCompat,
      baseUrl: source.endpoint,
      requestPath: "",
      version: "",
      versionPolicy: "none",
    });
    const id = createHash("sha256")
      .update(JSON.stringify([feature, profileId]))
      .digest("hex")
      .slice(0, 24);
    const providerId = (feature === "tts" ? "local-tts-" : "media-" + feature + "-") + id;
    const endpointId = "migrated-" + id;
    const candidateId = "cand-media-" + id;
    const prior = this.db
      .prepare("SELECT status, candidate_id FROM media_candidate_migrations WHERE feature=? AND profile_id=?")
      .get(feature, profileId) as { status: string; candidate_id?: string } | undefined;
    const verify = (model: CandidateModelView) => {
      const route = this.resolve(model.id, capability);
      if (
        route.modelId !== modelId ||
        route.apiCompat !== apiCompat ||
        route.endpoint !== endpoint ||
        route.apiKey !== apiKey ||
        capabilities.some((item) => !route.capabilities.includes(item)) ||
        (route.proxyUrl && !this.providers.hasMigratedOutboundProxy(route.providerId))
      ) {
        throw new Error("原模型与已有绑定存在冲突，请手动选择。");
      }
    };
    const recorded = prior?.candidate_id || candidateId;
    const previous = this.providers.getCandidateModel(recorded);
    if (previous) {
      verify(previous);
      this.record(feature, profileId, previous, "prepared");
      return previous.id;
    }
    if (prior?.candidate_id) throw new Error("之前迁移的候选已被移除，请重新绑定。");
    // Reuse only a unique, exact same protocol, proxy scope, address and credential. In particular,
    // never turn a previously local-only TTS secret into a cloud-synced provider or vice versa.
    const reusable: CandidateModelView[] = [];
    for (const provider of this.providers.listProviders()) {
      if (
        !provider.enabled ||
        isLocalMediaProvider(provider.id) !== (feature === "tts") ||
        provider.authMethod !== "api_key" ||
        provider.credentialError ||
        (provider.upstreamProxyUrl && !this.providers.hasMigratedOutboundProxy(provider.id))
      )
        continue;
      for (const model of this.providers.listCandidateModels(provider.id)) {
        if (model.apiCompat !== apiCompat || model.modelId !== modelId) continue;
        try {
          verify(model);
          reusable.push(model);
        } catch {
          /* different credentials or authority: leave intact */
        }
      }
    }
    if (reusable.length > 1) throw new Error("原配置匹配多个候选，请确认要使用的端点。");
    const matched = reusable[0];
    // The service owns its credentials. For ASR, a provider that already serves the exact
    // legacy root and protocol can own the missing model without making another provider.
    const asrTarget =
      !matched && feature === "asr" ? this.findAsrMigrationEndpoint(endpoint, apiCompat, apiKey) : undefined;
    this.markPending(feature, profileId);
    const target =
      matched ??
      this.providers.runInTransaction(() => {
        if (asrTarget) {
          const created = this.providers.saveCandidateModel({
            id: candidateId,
            providerId: asrTarget.providerId,
            modelId,
            endpointId: asrTarget.endpointId,
            capabilities,
          });
          verify(created);
          return created;
        }
        if (this.providers.getProvider(providerId)) throw new Error("迁移目标已存在，请手动重新绑定。");
        const url = new URL(endpoint);
        this.providers.saveProvider({
          id: providerId,
          name: name.trim() || API_COMPAT_THEME[apiCompat].label,
          baseUrl: url.origin,
          requestPath: url.pathname === "/" ? "" : url.pathname,
          apiCompat,
          authMethod: "api_key",
          enabled: true,
          apiKey,
          defaultModel: "",
          endpoints: [
            {
              id: endpointId,
              name: API_COMPAT_THEME[apiCompat].label,
              apiCompat,
              requestPath: url.pathname === "/" ? "" : url.pathname,
              version: "v1",
              versionPolicy: "none",
            },
          ],
        });
        const created = this.providers.saveCandidateModel({
          id: candidateId,
          providerId,
          modelId,
          endpointId,
          capabilities,
        });
        verify(created);
        return created;
      });
    this.record(feature, profileId, target, "prepared");
    return target.id;
  }

  private findAsrMigrationEndpoint(endpoint: string, apiCompat: MediaApiCompat, apiKey: string) {
    const origin = new URL(endpoint).origin;
    const matches: { providerId: string; endpointId: string }[] = [];
    for (const provider of this.providers.listProviders()) {
      if (
        !provider.enabled ||
        isLocalMediaProvider(provider.id) ||
        provider.authMethod !== "api_key" ||
        !provider.hasApiKey ||
        provider.credentialError ||
        (provider.upstreamProxyUrl && !this.providers.hasMigratedOutboundProxy(provider.id))
      ) {
        continue;
      }
      let routes: ProviderEndpoint[];
      try {
        // Adding a missing candidate never introduces a cross-origin use of a provider key.
        if (new URL(provider.baseUrl).origin !== origin) continue;
        routes = candidateEndpoints(provider, "").filter((route) => {
          if (route.apiCompat !== apiCompat) return false;
          try {
            return mediaEndpointRoot(route) === endpoint;
          } catch {
            return false;
          }
        });
        if (!routes.length) continue;
        const credentials = this.providers.getProviderWithSecret(provider.id);
        if (credentials?.apiKey !== apiKey ||
            (credentials.upstreamProxyUrl && !this.providers.hasMigratedOutboundProxy(provider.id))) continue;
      } catch {
        continue;
      }
      // Default and its built-in protocol twin are equivalent; named routes are not
      // interchangeable. Preserve a unique explicitly configured endpoint when possible.
      const custom = routes.filter((route) => route.id !== "default" && !route.id.startsWith("protocol:"));
      if (custom.length > 1) {
        throw new Error("原语音配置匹配多个服务商端点，请在服务商设置中确认。");
      }
      const route = custom[0] ?? routes.find((entry) => entry.id === "default") ?? routes[0];
      if (route) matches.push({ providerId: provider.id, endpointId: route.id });
    }
    if (matches.length > 1) throw new Error("原语音配置匹配多个服务商，请手动选择。");
    return matches[0];
  }

  markPending(feature: Feature, profileId: string): void {
    this.db
      .prepare(`INSERT INTO media_candidate_migrations(feature,profile_id,status) VALUES (?,?,'pending')
      ON CONFLICT(feature,profile_id) DO UPDATE SET status='pending'`)
      .run(feature, profileId);
  }

  markBound(feature: Feature, profileId: string, candidateModelId: string): void {
    const model = this.providers.getCandidateModel(candidateModelId);
    if (!model) throw new Error("迁移后候选不存在，请重新选择。");
    this.record(feature, profileId, model, "bound");
  }

  private record(
    feature: Feature,
    profileId: string,
    model: CandidateModelView,
    status: "bound" | "prepared",
  ) {
    this.db
      .prepare(`INSERT INTO media_candidate_migrations(feature,profile_id,provider_id,endpoint_id,candidate_id,status)
      VALUES (?,?,?,?,?,?) ON CONFLICT(feature,profile_id) DO UPDATE SET
        provider_id=excluded.provider_id,endpoint_id=excluded.endpoint_id,
        candidate_id=excluded.candidate_id,status=excluded.status`)
      .run(feature, profileId, model.providerId, model.endpointId || "default", model.id, status);
  }
}
