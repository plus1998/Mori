/**
 * Build SettingsSyncHooks from Desktop provider / ASR / image / workflow / orchestration stores.
 */

import type { CandidateModelInput, RouteProfileInput } from "../shared/ipc";
import type { AgentOrchestrationStore } from "./agent-orchestration-store";
import type { AsrSettingsStore } from "./asr-settings-store";
import type { CursorApiKeyStore } from "./cursor-api-key-store";
import { type GitSettingsStore, normalizeGitSettingsSnapshot } from "./git-settings-store";
import type { ImageGenerationStore } from "./image-generation-store";
import type { IntegratedWebSearchSettingsStore } from "./integrated-web-search-settings-store";
import { isLocalMediaProvider } from "./media-candidates";
import type { PackageScriptArgsStore } from "./package-script-args-store";
import {
  normalizePersonalizationSettingsSnapshot,
  type PersonalizationSettingsStore,
} from "./personalization-settings-store";
import type { ProjectOrchestrationSettingsStore } from "./project-orchestration-settings-store";
import {
  applyProviderCatalog,
  type CatalogStores,
  type CatalogSyncContext,
  type CatalogSyncDomain,
  publicEndpoint,
  retainedProviderIds,
} from "./provider-catalog-sync";
import type { ProviderStore } from "./provider-store";
import type { ProxyBridgeSettingsStore } from "./proxy-bridge-settings-store";
import { resolveOutboundProxyUrl, resolveUpstreamUserAgentOverrides } from "./proxy-bridge-settings-store";
import type { SshBookmarkStore } from "./ssh-bookmark-store";
import { sshBookmarkSecretKeyKey, sshBookmarkSecretPasswordKey } from "./ssh-bookmark-store";
import {
  type DomainSettingsSyncHooks,
  ECO_CURSOR_API_KEYS_SECRET,
  ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET,
  ECO_PROXY_URL_SECRET,
  ECO_WORKFLOW_CURSOR_API_KEY_SECRET,
  type EcoPlainSecret,
  type EcoSettingsSyncDomain,
  type EcoSyncedProxyBridgeSettings,
  type EcoSyncedSettingsPayload,
  type EcoSyncedWorkflowSettings,
  emptyEcoSyncedSettingsPayload,
  filterSecretsForDomain,
  syncableAgentTemplates,
} from "./supabase-settings-sync";
import type { WorkflowSettingsStore } from "./workflow-settings-store";

export function createDesktopSettingsSyncHooks(input: {
  catalogSync?: CatalogSyncContext;
  providerStore: ProviderStore;
  cursorApiKeyStore?: CursorApiKeyStore;
  asrSettingsStore: AsrSettingsStore;
  /** Legacy caller compatibility: drawing settings are no longer read or written by sync. */
  imageGenerationStore?: ImageGenerationStore;
  workflowSettingsStore: WorkflowSettingsStore;
  agentOrchestrationStore: AgentOrchestrationStore;
  proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
  integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
  gitSettingsStore: GitSettingsStore;
  personalizationSettingsStore: PersonalizationSettingsStore;
  packageScriptArgsStore: PackageScriptArgsStore;
  projectOrchestrationSettingsStore?: ProjectOrchestrationSettingsStore;
  sshBookmarkStore: SshBookmarkStore;
}): DomainSettingsSyncHooks {
  let protectedProviders = new Set<string>();
  return {
    collectSettingsPayload: () => collectPayload(input),
    collectAsrSystemPrompt: () => input.asrSettingsStore.getActiveSystemPrompt(),
    applyAsrSystemPrompt: (prompt) => input.asrSettingsStore.saveActiveSystemPrompt(prompt),
    applySettingsPayload: async (payload) => {
      const retained = retainedProviderIds(input.providerStore, payload);
      await applyPayload(input, payload);
      protectedProviders = retained;
    },
    ...(input.catalogSync
      ? {
          applyCatalogBatch: async (
            payload: EcoSyncedSettingsPayload,
            secrets: EcoPlainSecret[],
            domain?: CatalogSyncDomain,
          ) => {
            const retained = retainedProviderIds(input.providerStore, payload);
            if (domain === "asr") {
              applyProviderCatalog(input, payload, undefined, domain);
              return;
            }
            const { cursorApiKeyStore, ...stores } = input;
            await applyPayload(
              input,
              payload,
              ({ providerStore }) => {
                // Only these adapters share the catalog's SQLite transaction. Cursor and unrelated
                // stores have their own connections and must not be written while this lock is held.
                const scoped = {
                  ...stores,
                  providerStore,
                  protectedProviders: retained,
                };
                if (!domain || domain === "providers") applyDomainSecrets(scoped, secrets, "providers");
              },
              domain,
            );
            protectedProviders = retained;
            if (!domain || domain === "providers") {
              const cursor = secrets.find(
                (row) => row.kind === "workflow" && row.key === ECO_CURSOR_API_KEYS_SECRET,
              );
              if (cursor && cursorApiKeyStore) cursorApiKeyStore.applySyncedKeys(cursor.value);
            }
            if (!domain) {
              for (const other of ["defaultAgent", "proxyBridge", "sshBookmarks"] as const) {
                applyDomainSecrets({ ...input, protectedProviders }, secrets, other);
              }
            }
          },
        }
      : {}),
    collectPlainSecrets: () => collectSecrets(input),
    applyPlainSecrets: (secrets) => applySecrets({ ...input, protectedProviders }, secrets),
    applyDomainPlainSecrets: (secrets, domain) =>
      applyDomainSecrets({ ...input, protectedProviders }, secrets, domain),
  };
}

function isUserOwnedSource(source: string | undefined): boolean {
  return source === "user" || source === undefined;
}

function collectPayload(input: {
  providerStore: ProviderStore;
  asrSettingsStore: AsrSettingsStore;
  workflowSettingsStore: WorkflowSettingsStore;
  agentOrchestrationStore: AgentOrchestrationStore;
  proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
  integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
  gitSettingsStore: GitSettingsStore;
  personalizationSettingsStore: PersonalizationSettingsStore;
  packageScriptArgsStore: PackageScriptArgsStore;
  sshBookmarkStore: SshBookmarkStore;
}): EcoSyncedSettingsPayload {
  const providers = input.providerStore
    .listProviders()
    .filter((row) => !isLocalMediaProvider(row.id))
    .map((provider) => ({
      id: provider.id,
      endpoints: (provider.endpoints ?? []).map(publicEndpoint),
      name: provider.name,
      baseUrl: provider.baseUrl,
      requestPath: provider.requestPath,
      version: provider.version,
      apiCompat: provider.apiCompat,
      ...(provider.tokenCountMode ? { tokenCountMode: provider.tokenCountMode } : {}),
      ...(provider.authMethod ? { authMethod: provider.authMethod } : {}),
      ...(provider.credentialPoolId ? { credentialPoolId: provider.credentialPoolId } : {}),
      defaultModel: provider.defaultModel,
      enabled: provider.enabled,
    }));

  const orchestration = input.agentOrchestrationStore;
  const packageScriptOverrides = input.packageScriptArgsStore.getAllSnapshotSync();
  const proxyBridge = input.proxyBridgeSettingsStore.get();
  const upstreamUserAgents = resolveUpstreamUserAgentOverrides(proxyBridge);

  return {
    version: 1,
    providerCatalogVersion: 2,
    providers,
    asrPrompt: input.asrSettingsStore.getActiveSystemPrompt(),
    mainAgentConfigs: [],
    mainAgentPrompts: orchestration.listMainAgentPrompts().filter((row) => isUserOwnedSource(row.source)),
    subagentOrchestrations: orchestration
      .listSubagentOrchestrations()
      .filter((row) => isUserOwnedSource(row.source)),
    agentTemplates: syncableAgentTemplates(orchestration.listAgentTemplates()),
    candidateModels: providers.flatMap((provider) =>
      input.providerStore.listCandidateModels(provider.id).map(
        (candidate): CandidateModelInput => ({
          id: candidate.id,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          endpointId: candidate.endpointId ?? "default",
          ...(candidate.capabilities !== undefined ? { capabilities: candidate.capabilities } : {}),
          ...(candidate.displayName ? { displayName: candidate.displayName } : {}),
          ...(candidate.modelsDevMapping ? { modelsDevMapping: candidate.modelsDevMapping } : {}),
          ...(candidate.manualSpec ? { manualSpec: candidate.manualSpec } : {}),
          sortOrder: candidate.sortOrder,
        }),
      ),
    ),
    routeProfiles: input.providerStore.listRouteProfiles().map(
      (profile): RouteProfileInput => ({
        id: profile.id,
        name: profile.name,
        routes: profile.routes,
      }),
    ),
    proxyBridge: {
      ...(proxyBridge.upstreamUserAgent ? { upstreamUserAgent: proxyBridge.upstreamUserAgent } : {}),
      ...(upstreamUserAgents ? { upstreamUserAgents } : {}),
      integratedWebSearch: {
        enabled: input.integratedWebSearchSettingsStore.get().enabled,
        provider: input.integratedWebSearchSettingsStore.get().provider,
        approvalMode: input.integratedWebSearchSettingsStore.get().approvalMode,
      },
    },
    git: input.gitSettingsStore.get(),
    personalization: input.personalizationSettingsStore.get(),
    packageScriptArgs: packageScriptOverrides.args,
    packageScriptPrefixes: packageScriptOverrides.prefixes,
    sshBookmarks: input.sshBookmarkStore.getSnapshot().bookmarks,
  };
}

async function applyPayload(
  input: {
    catalogSync?: CatalogSyncContext;
    providerStore: ProviderStore;
    asrSettingsStore: AsrSettingsStore;
    workflowSettingsStore: WorkflowSettingsStore;
    agentOrchestrationStore: AgentOrchestrationStore;
    proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
    integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
    gitSettingsStore: GitSettingsStore;
    personalizationSettingsStore: PersonalizationSettingsStore;
    packageScriptArgsStore: PackageScriptArgsStore;
    projectOrchestrationSettingsStore?: ProjectOrchestrationSettingsStore;
    sshBookmarkStore: SshBookmarkStore;
  },
  payload: EcoSyncedSettingsPayload,
  applyProtectedFields?: (stores: CatalogStores) => void,
  catalogDomain?: CatalogSyncDomain,
): Promise<void> {
  if (payload.version !== 1) {
    throw new Error(`Unsupported settings payload version: ${String(payload.version)}`);
  }

  const remoteTemplateIds = new Set((payload.agentTemplates ?? []).map((template) => template.id));
  const remoteMainPromptIds = new Set((payload.mainAgentPrompts ?? []).map((prompt) => prompt.id));
  const remoteSubagentIds = new Set(
    (payload.subagentOrchestrations ?? []).map((orchestration) => orchestration.id),
  );

  applyProviderCatalog(input, payload, applyProtectedFields, catalogDomain);

  // Templates before orchestrations that reference them; configs/prompts before workflow selection.
  for (const template of payload.agentTemplates ?? []) {
    if (!isUserOwnedSource(template.source) || template.builtIn) {
      continue;
    }
    input.agentOrchestrationStore.saveAgentTemplate({
      ...template,
      source: "user",
      builtIn: false,
    });
  }
  for (const prompt of payload.mainAgentPrompts ?? []) {
    if (!isUserOwnedSource(prompt.source)) {
      continue;
    }
    input.agentOrchestrationStore.saveMainAgentPrompt({ ...prompt, source: "user" });
  }
  for (const orchestration of payload.subagentOrchestrations ?? []) {
    if (!isUserOwnedSource(orchestration.source)) {
      continue;
    }
    input.agentOrchestrationStore.saveSubagentOrchestration({
      ...orchestration,
      source: "user",
    });
  }

  if (payload.proxyBridge) {
    applyProxyBridgeSettingsPayload(input, payload.proxyBridge);
  } else {
    const current = input.proxyBridgeSettingsStore.get();
    if (current.upstreamUserAgent || current.upstreamUserAgents) {
      const { upstreamUserAgent: _removedUa, upstreamUserAgents: _removedPerCore, ...rest } = current;
      input.proxyBridgeSettingsStore.save(rest);
    }
  }

  // Drop local-only user orchestration after workflow defaults point at the cloud snapshot.
  for (const template of input.agentOrchestrationStore.listAgentTemplates()) {
    if (!isUserOwnedSource(template.source) || template.builtIn) {
      continue;
    }
    if (!remoteTemplateIds.has(template.id)) {
      input.agentOrchestrationStore.deleteAgentTemplate(template.id);
    }
  }
  for (const prompt of input.agentOrchestrationStore.listMainAgentPrompts()) {
    if (!isUserOwnedSource(prompt.source) || remoteMainPromptIds.has(prompt.id)) {
      continue;
    }
    input.workflowSettingsStore.clearDefaultMainAgentPromptReference(prompt.id);
    input.projectOrchestrationSettingsStore?.clearMainAgentPromptReference(prompt.id);
    input.agentOrchestrationStore.deleteMainAgentPrompt(prompt.id);
  }
  for (const orchestration of input.agentOrchestrationStore.listSubagentOrchestrations()) {
    if (!isUserOwnedSource(orchestration.source) || remoteSubagentIds.has(orchestration.id)) {
      continue;
    }
    input.agentOrchestrationStore.deleteSubagentOrchestration(orchestration.id);
  }

  if (payload.git !== undefined) {
    input.gitSettingsStore.save(normalizeGitSettingsSnapshot(payload.git));
  }
  if (payload.personalization !== undefined) {
    input.personalizationSettingsStore.save(
      normalizePersonalizationSettingsSnapshot(payload.personalization),
    );
  }
  if (payload.packageScriptArgs !== undefined || payload.packageScriptPrefixes !== undefined) {
    // Older cloud snapshots have no prefixes key: keep the local ones.
    const current = input.packageScriptArgsStore.getAllSnapshotSync();
    await input.packageScriptArgsStore.replaceAll({
      args: payload.packageScriptArgs ?? current.args,
      prefixes: payload.packageScriptPrefixes ?? current.prefixes,
    });
  }
  if (payload.sshBookmarks !== undefined) {
    input.sshBookmarkStore.replaceMetadata({ bookmarks: payload.sshBookmarks });
  }
}

function applyProxyBridgeSettingsPayload(
  input: {
    proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
    integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
  },
  proxyBridge: EcoSyncedProxyBridgeSettings,
): void {
  const current = input.proxyBridgeSettingsStore.get();
  input.proxyBridgeSettingsStore.save({
    ...(current.enabled === undefined ? {} : { enabled: current.enabled }),
    ...(proxyBridge.upstreamUserAgent ? { upstreamUserAgent: proxyBridge.upstreamUserAgent } : {}),
    ...(proxyBridge.upstreamUserAgents ? { upstreamUserAgents: proxyBridge.upstreamUserAgents } : {}),
    ...(current.upstreamProxyUrl ? { upstreamProxyUrl: current.upstreamProxyUrl } : {}),
  });
  if (proxyBridge.integratedWebSearch) {
    input.integratedWebSearchSettingsStore.save({
      enabled: proxyBridge.integratedWebSearch.enabled,
      provider: proxyBridge.integratedWebSearch.provider,
      approvalMode: proxyBridge.integratedWebSearch.approvalMode,
    });
  }
}

function collectSecrets(input: {
  providerStore: ProviderStore;
  cursorApiKeyStore?: CursorApiKeyStore;
  asrSettingsStore: AsrSettingsStore;
  workflowSettingsStore: WorkflowSettingsStore;
  proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
  integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
  sshBookmarkStore: SshBookmarkStore;
}): EcoPlainSecret[] {
  const secrets: EcoPlainSecret[] = [];
  if (input.cursorApiKeyStore) {
    secrets.push({
      kind: "workflow",
      key: ECO_CURSOR_API_KEYS_SECRET,
      value: JSON.stringify(input.cursorApiKeyStore.listWithSecrets()),
    });
  }

  for (const provider of input.providerStore.listProvidersWithSecrets()) {
    if (isLocalMediaProvider(provider.id)) continue;
    if (provider.credentialError) throw new Error("部分服务商凭据不可读，已停止同步以保护云端密钥。");
    if (provider.apiKey.trim()) {
      secrets.push({ kind: "provider", key: provider.id, value: provider.apiKey });
    }
    const providerProxyUrl = provider.upstreamProxyUrl?.trim();
    if (providerProxyUrl) {
      secrets.push({ kind: "provider-proxy", key: provider.id, value: providerProxyUrl });
    }
  }

  const cursorApiKey = input.workflowSettingsStore.get().acpCursorApiKey?.trim();
  if (cursorApiKey) {
    secrets.push({
      kind: "workflow",
      key: ECO_WORKFLOW_CURSOR_API_KEY_SECRET,
      value: cursorApiKey,
    });
  }

  const proxyUrl = resolveOutboundProxyUrl(input.proxyBridgeSettingsStore.get());
  if (proxyUrl) {
    secrets.push({ kind: "proxy", key: ECO_PROXY_URL_SECRET, value: proxyUrl });
  }

  const integratedWebSearchApiKey = input.integratedWebSearchSettingsStore.getApiKey()?.trim();
  if (integratedWebSearchApiKey) {
    secrets.push({
      kind: "proxy",
      key: ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET,
      value: integratedWebSearchApiKey,
    });
  }

  for (const bookmark of input.sshBookmarkStore.getSnapshot().bookmarks) {
    const password = input.sshBookmarkStore.getPassword(bookmark.id);
    if (password?.trim()) {
      secrets.push({
        kind: "ssh",
        key: sshBookmarkSecretPasswordKey(bookmark.id),
        value: password,
      });
    }
    const storedKey = input.sshBookmarkStore.getStoredKey(bookmark.id);
    if (storedKey?.trim()) {
      secrets.push({
        kind: "ssh",
        key: sshBookmarkSecretKeyKey(bookmark.id),
        value: storedKey,
      });
    }
  }

  return secrets;
}

function applySecrets(
  input: {
    protectedProviders: ReadonlySet<string>;
    providerStore: ProviderStore;
    cursorApiKeyStore?: CursorApiKeyStore;
    asrSettingsStore: AsrSettingsStore;
    workflowSettingsStore: WorkflowSettingsStore;
    proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
    integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
    sshBookmarkStore: SshBookmarkStore;
  },
  secrets: EcoPlainSecret[],
): void {
  applyDomainSecrets(input, secrets, "providers");
  applyDomainSecrets(input, secrets, "defaultAgent");
  applyDomainSecrets(input, secrets, "proxyBridge");
  applyDomainSecrets(input, secrets, "sshBookmarks");
}

function applyDomainSecrets(
  input: {
    protectedProviders: ReadonlySet<string>;
    providerStore: ProviderStore;
    cursorApiKeyStore?: CursorApiKeyStore;
    asrSettingsStore: AsrSettingsStore;
    workflowSettingsStore: WorkflowSettingsStore;
    proxyBridgeSettingsStore: ProxyBridgeSettingsStore;
    integratedWebSearchSettingsStore: IntegratedWebSearchSettingsStore;
    sshBookmarkStore: SshBookmarkStore;
  },
  secrets: EcoPlainSecret[],
  domain: EcoSettingsSyncDomain,
): void {
  const domainSecrets = filterSecretsForDomain(secrets, domain);
  const secretIds = new Set(domainSecrets.map((secret) => `${secret.kind}:${secret.key}`));

  if (domain === "providers") {
    const cursorKeys = domainSecrets.find(
      (secret) => secret.kind === "workflow" && secret.key === ECO_CURSOR_API_KEYS_SECRET,
    );
    if (cursorKeys && input.cursorApiKeyStore) input.cursorApiKeyStore.applySyncedKeys(cursorKeys.value);
    input.providerStore.runInTransaction(() => {
      for (const provider of input.providerStore.listProvidersWithSecrets()) {
        if (isLocalMediaProvider(provider.id) || input.protectedProviders.has(provider.id)) continue;
        if (provider.credentialError) throw new Error("部分服务商凭据不可读，请先恢复本地安全存储。");
        if (provider.apiKey && !secretIds.has(`provider:${provider.id}`)) {
          input.providerStore.clearProviderApiKey(provider.id);
        }
        const hasProviderProxy = (provider.upstreamProxyUrl ?? "").trim().length > 0;
        if (hasProviderProxy && !secretIds.has(`provider-proxy:${provider.id}`)) {
          input.providerStore.clearProviderUpstreamProxy(provider.id);
        }
      }
      for (const secret of domainSecrets) {
        if (!secret.value.trim()) {
          continue;
        }
        if (input.protectedProviders.has(secret.key)) continue;
        if (isLocalMediaProvider(secret.key)) throw new Error("本地语音合成凭据不可通过同步覆盖。");
        if (secret.kind === "provider") {
          const existing = input.providerStore.getProvider(secret.key);
          if (!existing) {
            throw new Error(`Cloud provider secret references missing provider: ${secret.key}`);
          }
          input.providerStore.saveProvider({
            id: existing.id,
            name: existing.name,
            baseUrl: existing.baseUrl,
            requestPath: existing.requestPath,
            version: existing.version,
            apiCompat: existing.apiCompat,
            ...(existing.tokenCountMode ? { tokenCountMode: existing.tokenCountMode } : {}),
            ...(existing.authMethod ? { authMethod: existing.authMethod } : {}),
            ...(existing.credentialPoolId ? { credentialPoolId: existing.credentialPoolId } : {}),
            defaultModel: existing.defaultModel,
            enabled: existing.enabled,
            apiKey: secret.value,
          });
        }
        if (secret.kind === "provider-proxy") {
          const existing = input.providerStore.getProvider(secret.key);
          if (!existing) {
            throw new Error(`Cloud provider proxy secret references missing provider: ${secret.key}`);
          }
          // Unlike the masked renderer edit form, a secret pull explicitly owns the proxy authentication.
          input.providerStore.clearProviderUpstreamProxy(existing.id);
          input.providerStore.saveProvider({
            id: existing.id,
            name: existing.name,
            baseUrl: existing.baseUrl,
            requestPath: existing.requestPath,
            version: existing.version,
            apiCompat: existing.apiCompat,
            ...(existing.tokenCountMode ? { tokenCountMode: existing.tokenCountMode } : {}),
            ...(existing.authMethod ? { authMethod: existing.authMethod } : {}),
            ...(existing.credentialPoolId ? { credentialPoolId: existing.credentialPoolId } : {}),
            defaultModel: existing.defaultModel,
            enabled: existing.enabled,
            upstreamProxyUrl: secret.value,
          });
        }
      }
    });
    return;
  }

  if (domain === "defaultAgent") {
    if (!secretIds.has(`workflow:${ECO_WORKFLOW_CURSOR_API_KEY_SECRET}`)) {
      const { acpCursorApiKey: _removed, ...workflow } = input.workflowSettingsStore.get();
      input.workflowSettingsStore.save(workflow);
    }
    for (const secret of domainSecrets) {
      if (!secret.value.trim() || secret.kind !== "workflow") {
        continue;
      }
      if (secret.key === ECO_WORKFLOW_CURSOR_API_KEY_SECRET) {
        if (input.cursorApiKeyStore) {
          // A current key-list snapshot supersedes the old single-key secret.
          // Otherwise a full pull would restore a key the user already deleted.
          if (
            !secrets.some((entry) => entry.kind === "workflow" && entry.key === ECO_CURSOR_API_KEYS_SECRET)
          ) {
            input.cursorApiKeyStore.migrateLegacy(secret.value);
          }
          const { acpCursorApiKey: _removed, ...workflow } = input.workflowSettingsStore.get();
          input.workflowSettingsStore.save(workflow);
          continue;
        }
        const current = input.workflowSettingsStore.get();
        input.workflowSettingsStore.save({
          ...current,
          acpCursorApiKey: secret.value,
        });
      }
    }
    return;
  }

  if (domain === "proxyBridge") {
    if (!secretIds.has(`proxy:${ECO_PROXY_URL_SECRET}`)) {
      const { upstreamProxyUrl: _removed, ...proxy } = input.proxyBridgeSettingsStore.get();
      input.proxyBridgeSettingsStore.save(proxy);
    }
    if (!secretIds.has(`proxy:${ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET}`)) {
      input.integratedWebSearchSettingsStore.save({ apiKey: "" });
    }
    for (const secret of domainSecrets) {
      if (!secret.value.trim() || secret.kind !== "proxy") {
        continue;
      }
      if (secret.key === ECO_PROXY_URL_SECRET) {
        input.proxyBridgeSettingsStore.save({
          ...input.proxyBridgeSettingsStore.get(),
          upstreamProxyUrl: secret.value,
        });
      }
      if (secret.key === ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET) {
        input.integratedWebSearchSettingsStore.save({ apiKey: secret.value });
      }
    }
    return;
  }

  if (domain === "sshBookmarks") {
    for (const bookmark of input.sshBookmarkStore.getSnapshot().bookmarks) {
      const passwordKey = sshBookmarkSecretPasswordKey(bookmark.id);
      const keyKey = sshBookmarkSecretKeyKey(bookmark.id);
      if (bookmark.authType === "password" && !secretIds.has(`ssh:${passwordKey}`)) {
        input.sshBookmarkStore.clearPassword(bookmark.id);
      }
      if (bookmark.authType === "key" && bookmark.keySource === "stored" && !secretIds.has(`ssh:${keyKey}`)) {
        input.sshBookmarkStore.clearStoredKey(bookmark.id);
      }
    }
    for (const secret of domainSecrets) {
      if (!secret.value.trim() || secret.kind !== "ssh") {
        continue;
      }
      const passwordPrefix = "ssh_password:";
      const keyPrefix = "ssh_key:";
      if (secret.key.startsWith(passwordPrefix)) {
        const bookmarkId = secret.key.slice(passwordPrefix.length);
        if (!input.sshBookmarkStore.getPublic(bookmarkId)) {
          continue;
        }
        input.sshBookmarkStore.setPassword(bookmarkId, secret.value);
      } else if (secret.key.startsWith(keyPrefix)) {
        const bookmarkId = secret.key.slice(keyPrefix.length);
        if (!input.sshBookmarkStore.getPublic(bookmarkId)) {
          continue;
        }
        input.sshBookmarkStore.setStoredKey(bookmarkId, secret.value);
      }
    }
  }
}

export { emptyEcoSyncedSettingsPayload };
