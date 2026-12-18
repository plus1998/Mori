import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAgentOrchestrationStore } from "../src/main/agent-orchestration-store";
import { createAsrSettingsStore } from "../src/main/asr-settings-store";
import { createCursorApiKeyStore } from "../src/main/cursor-api-key-store";
import { createGitSettingsStore } from "../src/main/git-settings-store";
import { createImageGenerationStore } from "../src/main/image-generation-store";
import { createIntegratedWebSearchSettingsStore } from "../src/main/integrated-web-search-settings-store";
import { createLocalSecretCodec } from "../src/main/local-secret-codec";
import { createPackageScriptArgsStore } from "../src/main/package-script-args-store";
import { createPersonalizationSettingsStore } from "../src/main/personalization-settings-store";
import { createProviderStore } from "../src/main/provider-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";
import { createProxyBridgeSettingsStore } from "../src/main/proxy-bridge-settings-store";
import { createSshBookmarkStore } from "../src/main/ssh-bookmark-store";
import {
  filterSecretsForDomain,
  ECO_CURSOR_API_KEYS_SECRET,
  ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET,
  ECO_PROXY_URL_SECRET,
  mergeDomainSecrets,
  secretKindsForDomain,
} from "../src/main/supabase-settings-sync";
import { createDesktopSettingsSyncHooks } from "../src/main/supabase-settings-sync-hooks";
import { createWorkflowSettingsStore } from "../src/main/workflow-settings-store";

const sqliteAvailable = await (async () => {
  try {
    await import("node:sqlite");
    return true;
  } catch {
    return false;
  }
})();

test("providers domain covers both provider and provider-proxy secret kinds", () => {
  expect(secretKindsForDomain("providers")).toEqual(["provider", "provider-proxy", "workflow"]);
  expect(
    filterSecretsForDomain(
      [
        { kind: "provider", key: "p1", value: "k" },
        { kind: "provider-proxy", key: "p1", value: "socks5://x:1080" },
        { kind: "proxy", key: "upstream_proxy_url", value: "socks5://g:1080" },
      ],
      "providers",
    ).map((secret) => secret.kind),
  ).toEqual(["provider", "provider-proxy"]);
  expect(
    mergeDomainSecrets(
      [
        { kind: "provider-proxy", key: "p9", value: "socks5://old:1080" },
        { kind: "proxy", key: "upstream_proxy_url", value: "socks5://g:1080" },
      ],
      [
        { kind: "provider-proxy", key: "p1", value: "socks5://new:1080" },
        { kind: "proxy", key: "upstream_proxy_url", value: "socks5://g:1080" },
      ],
      "providers",
    )
      .filter((secret) => secret.kind === "provider-proxy")
      .map((secret) => secret.key),
  ).toEqual(["p1"]);
});

test.skipIf(!sqliteAvailable)(
  "desktop sync hooks sync provider proxies and independent Cursor key lists",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-provider-proxy-sync-"));
    const dbPath = path.join(dir, "eco-coding.sqlite");
    const codec = createLocalSecretCodec();
    const providerStore = await createProviderStore(dbPath, testProviderCodec);
    const imageGenerationStore = await createImageGenerationStore(dbPath);
    const cursorApiKeyStore = await createCursorApiKeyStore(dbPath);
    const cursorKey = cursorApiKeyStore.save({ name: "Work", apiKey: "cursor-key", enabled: false });
    const hooks = createDesktopSettingsSyncHooks({
      providerStore,
      cursorApiKeyStore,
      asrSettingsStore: await createAsrSettingsStore(dbPath),
      imageGenerationStore,
      workflowSettingsStore: await createWorkflowSettingsStore(dbPath),
      agentOrchestrationStore: await createAgentOrchestrationStore(dbPath),
      proxyBridgeSettingsStore: await createProxyBridgeSettingsStore(dbPath),
      integratedWebSearchSettingsStore: await createIntegratedWebSearchSettingsStore(dbPath, codec),
      gitSettingsStore: await createGitSettingsStore(dbPath),
      personalizationSettingsStore: await createPersonalizationSettingsStore(dbPath),
      packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "package-script-args.json")),
      sshBookmarkStore: await createSshBookmarkStore(dbPath, codec),
    });

    const provider = providerStore.saveProvider({
      name: "Proxied",
      baseUrl: "https://api.example.com",
      apiKey: "k",
      upstreamProxyUrl: "socks5://p.example:7890",
      defaultModel: "m1",
      enabled: true,
    });

    providerStore.saveProvider({
      ...provider,
      endpoints: [
        {
          id: "messages",
          name: "Messages",
          requestPath: "/anthropic",
          version: "v1",
          apiCompat: "anthropic",
        },
      ],
    });
    const candidate = providerStore.saveCandidateModel({
      providerId: provider.id,
      modelId: "m1",
      endpointId: "messages",
    });
    const endpointPayload = hooks.collectSettingsPayload();
    expect(endpointPayload.providers[0]?.endpoints?.[0]?.id).toBe("messages");
    expect(endpointPayload.candidateModels?.[0]).toMatchObject({ id: candidate.id, endpointId: "messages" });
    expect(endpointPayload.candidateModels?.[0]?.baseUrl).toBeUndefined();
    expect(endpointPayload.candidateModels?.[0]?.apiCompat).toBeUndefined();
    await hooks.applySettingsPayload({
      ...endpointPayload,
      providers: endpointPayload.providers.map((row) => ({ ...row, baseUrl: "https://cloud.test" })),
    });
    expect(providerStore.getCandidateModel(candidate.id)).toMatchObject({
      baseUrl: "https://cloud.test",
      apiCompat: "anthropic",
      requestPath: "/anthropic",
    });
    await hooks.applySettingsPayload({
      ...endpointPayload,
      providers: endpointPayload.providers.map((row) => ({ ...row, endpoints: [] })),
      candidateModels: endpointPayload.candidateModels!.map((row) => ({ ...row, endpointId: "default" })),
    });
    expect(providerStore.getCandidateModel(candidate.id)?.endpointId).toBe("default");
    expect(providerStore.listProviders()[0]?.endpoints).toEqual([]);

    const imageProfile = imageGenerationStore.saveProfile({
      name: "Local Codex models",
      provider: "codex",
      endpoint: "",
      model: "gpt-image-2.5-sunburst",
      chatModel: "gpt-6-luna",
    });
    imageGenerationStore.setApprovalMode("always_allow");
    const imagePayload = hooks.collectSettingsPayload();
    expect(imagePayload.imageGeneration).toBeUndefined();
    await hooks.applySettingsPayload({
      ...imagePayload,
      imageGeneration: {
        enabled: true,
        approvalMode: "always_ask",
        activeProfileId: imageProfile.id,
        profiles: [
          {
            id: imageProfile.id,
            name: imageProfile.name,
            provider: "codex",
            model: "gpt-image-2.5-flare",
            chatModel: "gpt-5.6-sol",
          },
        ],
      },
    });
    expect(imageGenerationStore.getSettings().approvalMode).toBe("always_allow");
    expect(
      imageGenerationStore.getSettings().profiles.find((row) => row.id === imageProfile.id),
    ).toMatchObject({
      model: "gpt-image-2.5-sunburst",
      chatModel: "gpt-6-luna",
    });

    // Collect: provider key + provider-proxy secret.
    const secrets = hooks.collectPlainSecrets();
    const cursorSecret = secrets.find((secret) => secret.key === ECO_CURSOR_API_KEYS_SECRET)!;
    expect(cursorSecret.kind).toBe("workflow");
    expect(JSON.parse(cursorSecret.value)[0]).toMatchObject({
      id: cursorKey.id,
      name: "Work",
      apiKey: "cursor-key",
      enabled: false,
    });
    expect(JSON.stringify(hooks.collectSettingsPayload())).not.toContain("cursor-key");
    cursorApiKeyStore.remove(cursorKey.id);
    hooks.applyDomainPlainSecrets(secrets, "providers");
    expect(cursorApiKeyStore.listWithSecrets()[0]).toMatchObject({
      id: cursorKey.id,
      apiKey: "cursor-key",
      enabled: false,
    });
    hooks.applyDomainPlainSecrets([], "providers");
    expect(cursorApiKeyStore.list()).toHaveLength(1);
    hooks.applyDomainPlainSecrets(
      [{ kind: "workflow", key: "acp_cursor_api_key", value: "legacy-cursor-key" }],
      "defaultAgent",
    );
    expect(cursorApiKeyStore.listWithSecrets().some((key) => key.apiKey === "legacy-cursor-key")).toBe(true);
    const fullSnapshot = [
      ...secrets,
      { kind: "workflow" as const, key: "acp_cursor_api_key", value: "legacy-cursor-key" },
    ];
    hooks.applyPlainSecrets(fullSnapshot);
    expect(cursorApiKeyStore.listWithSecrets().map((key) => key.apiKey)).toEqual(["cursor-key"]);
    hooks.applyPlainSecrets(
      fullSnapshot.map((secret) =>
        secret.key === ECO_CURSOR_API_KEYS_SECRET ? { ...secret, value: "[]" } : secret,
      ),
    );
    expect(cursorApiKeyStore.list()).toEqual([]);
    expect(secrets).toContainEqual({
      kind: "provider",
      key: provider.id,
      value: "k",
    });
    expect(secrets).toContainEqual({
      kind: "provider-proxy",
      key: provider.id,
      value: "socks5://p.example:7890",
    });

    // Apply without the provider-proxy secret: local proxy cleared, API key intact.
    hooks.applyDomainPlainSecrets(
      secrets.filter((secret) => !(secret.kind === "provider-proxy" && secret.key === provider.id)),
      "providers",
    );
    let withSecret = providerStore.getProviderWithSecret(provider.id)!;
    expect(withSecret.upstreamProxyUrl).toBeUndefined();
    expect(withSecret.apiKey).toBe("k");

    // Apply with the provider-proxy secret: local proxy restored.
    hooks.applyDomainPlainSecrets(secrets, "providers");
    withSecret = providerStore.getProviderWithSecret(provider.id)!;
    expect(withSecret.upstreamProxyUrl).toBe("socks5://p.example:7890");
    expect(withSecret.apiKey).toBe("k");

    // Unknown provider reference for provider-proxy is rejected.
    expect(() =>
      hooks.applyDomainPlainSecrets(
        [{ kind: "provider-proxy", key: "missing", value: "socks5://x:1080" }],
        "providers",
      ),
    ).toThrow("A cloud proxy credential references a missing provider.");
  },
);

test("provider and default-agent sync preserve each other's Cursor secrets", () => {
  const legacy = { kind: "workflow" as const, key: "acp_cursor_api_key", value: "legacy-key" };
  const keys = { kind: "workflow" as const, key: ECO_CURSOR_API_KEYS_SECRET, value: "[]" };
  expect(filterSecretsForDomain([legacy, keys], "providers")).toEqual([keys]);
  expect(filterSecretsForDomain([legacy, keys], "defaultAgent")).toEqual([legacy]);
  expect(mergeDomainSecrets([legacy, keys], [], "providers")).toEqual([legacy]);
  expect(mergeDomainSecrets([legacy, keys], [], "defaultAgent")).toEqual([keys]);
});

test.skipIf(!sqliteAvailable)("desktop sync hooks carry package script args and prefixes", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-script-overrides-sync-"));
  const dbPath = path.join(dir, "eco-coding.sqlite");
  const codec = createLocalSecretCodec();
  const packageScriptArgsStore = createPackageScriptArgsStore(path.join(dir, "package-script-args.json"));
  const hooks = createDesktopSettingsSyncHooks({
    providerStore: await createProviderStore(dbPath, testProviderCodec),
    asrSettingsStore: await createAsrSettingsStore(dbPath),
    imageGenerationStore: await createImageGenerationStore(dbPath),
    workflowSettingsStore: await createWorkflowSettingsStore(dbPath),
    agentOrchestrationStore: await createAgentOrchestrationStore(dbPath),
    proxyBridgeSettingsStore: await createProxyBridgeSettingsStore(dbPath),
    integratedWebSearchSettingsStore: await createIntegratedWebSearchSettingsStore(dbPath, codec),
    gitSettingsStore: await createGitSettingsStore(dbPath),
    personalizationSettingsStore: await createPersonalizationSettingsStore(dbPath),
    packageScriptArgsStore,
    sshBookmarkStore: await createSshBookmarkStore(dbPath, codec),
  });

  const workspace = path.join(dir, "repo");
  await packageScriptArgsStore.saveScriptOverrides(workspace, "dev", {
    args: "--port 3000",
    prefix: "nvm use 20",
  });
  await packageScriptArgsStore.warmCache();

  const payload = hooks.collectSettingsPayload();
  expect(payload.packageScriptArgs).toEqual({ [workspace]: { dev: "--port 3000" } });
  expect(payload.packageScriptPrefixes).toEqual({ [workspace]: { dev: "nvm use 20" } });

  // Cloud snapshot from an older app version: args only, local prefixes survive.
  await packageScriptArgsStore.saveScriptOverrides(workspace, "dev", { args: "--port 4000" });
  await hooks.applySettingsPayload({
    ...payload,
    packageScriptPrefixes: undefined,
  });
  expect(await packageScriptArgsStore.getWorkspaceOverrides(workspace)).toEqual({
    args: { dev: "--port 3000" },
    prefixes: { dev: "nvm use 20" },
  });

  // Full snapshot replaces both maps.
  await hooks.applySettingsPayload({
    ...payload,
    packageScriptArgs: { [workspace]: { build: "--verbose" } },
    packageScriptPrefixes: { [workspace]: { build: "nvm use 18" } },
  });
  expect(await packageScriptArgsStore.getWorkspaceOverrides(workspace)).toEqual({
    args: { build: "--verbose" },
    prefixes: { build: "nvm use 18" },
  });
});

test.skipIf(!sqliteAvailable)(
  "desktop sync hooks ignore local and remote retired User-Agents while still applying integrated search",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-agent-ua-sync-"));
    const dbPath = path.join(dir, "eco-coding.sqlite");
    const codec = createLocalSecretCodec();
    const proxyBridgeSettingsStore = await createProxyBridgeSettingsStore(dbPath);
    const integratedWebSearchSettingsStore = await createIntegratedWebSearchSettingsStore(dbPath, codec);
    const hooks = createDesktopSettingsSyncHooks({
      providerStore: await createProviderStore(dbPath, testProviderCodec),
      asrSettingsStore: await createAsrSettingsStore(dbPath),
      imageGenerationStore: await createImageGenerationStore(dbPath),
      workflowSettingsStore: await createWorkflowSettingsStore(dbPath),
      agentOrchestrationStore: await createAgentOrchestrationStore(dbPath),
      proxyBridgeSettingsStore,
      integratedWebSearchSettingsStore,
      gitSettingsStore: await createGitSettingsStore(dbPath),
      personalizationSettingsStore: await createPersonalizationSettingsStore(dbPath),
      packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "package-script-args.json")),
      sshBookmarkStore: await createSshBookmarkStore(dbPath, codec),
    });

    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath);
    const legacy = JSON.stringify({
      upstreamUserAgent: "  own/1  ",
      upstreamUserAgents: { codex: "codex/1" },
    });
    try {
      db.prepare(
        "INSERT INTO workflow_settings (key, value_json, updated_at) VALUES ('proxy_bridge', ?, '')",
      ).run(legacy);
      const payload = hooks.collectSettingsPayload();
      expect(payload.proxyBridge).not.toHaveProperty("upstreamUserAgent");
      expect(payload.proxyBridge).not.toHaveProperty("upstreamUserAgents");

      await hooks.applySettingsPayload({
        ...payload,
        proxyBridge: {
          upstreamUserAgent: "remote/2",
          upstreamUserAgents: { claude: "claude/2" },
          integratedWebSearch: { enabled: true, provider: "brave", approvalMode: "always_ask" },
        },
      });
      expect(integratedWebSearchSettingsStore.get()).toMatchObject({
        enabled: true,
        provider: "brave",
        approvalMode: "always_ask",
      });
      await hooks.applySettingsPayload({ ...payload, proxyBridge: {} });
      await hooks.applySettingsPayload({ ...payload, proxyBridge: undefined });
      expect(db.prepare("SELECT value_json FROM workflow_settings WHERE key='proxy_bridge'").get()).toEqual({
        value_json: legacy,
      });
    } finally {
      db.close();
    }
  },
);

test.skipIf(!sqliteAvailable)(
  "desktop hooks never reapply a global proxy and preserve a migrated provider until an explicit proxy arrives",
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-retired-global-proxy-sync-"));
    const dbPath = path.join(dir, "fixture.sqlite");
    const providerStore = await createProviderStore(dbPath, testProviderCodec);
    const proxyBridgeSettingsStore = await createProxyBridgeSettingsStore(dbPath, testProviderCodec);
    const integratedWebSearchSettingsStore = await createIntegratedWebSearchSettingsStore(
      dbPath,
      testProviderCodec,
    );
    const hooks = createDesktopSettingsSyncHooks({
      providerStore,
      proxyBridgeSettingsStore,
      integratedWebSearchSettingsStore,
      asrSettingsStore: await createAsrSettingsStore(dbPath),
      imageGenerationStore: await createImageGenerationStore(dbPath),
      workflowSettingsStore: await createWorkflowSettingsStore(dbPath),
      agentOrchestrationStore: await createAgentOrchestrationStore(dbPath),
      gitSettingsStore: await createGitSettingsStore(dbPath),
      personalizationSettingsStore: await createPersonalizationSettingsStore(dbPath),
      packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "package-script-args.json")),
      sshBookmarkStore: await createSshBookmarkStore(dbPath, testProviderCodec),
    });

    const provider = providerStore.saveProvider({
      name: "Previously inherited",
      baseUrl: "https://models.fixture.invalid",
      apiKey: "provider-key-fixture",
      defaultModel: "fixture",
      enabled: true,
    });
    const oldLocal = "socks5://legacy-local.fixture.invalid:1080";
    const oldCloud = "socks5://legacy-cloud.fixture.invalid:1080";
    proxyBridgeSettingsStore.save({ upstreamProxyUrl: oldLocal });
    expect(JSON.stringify(hooks.collectPlainSecrets())).not.toContain(oldLocal);
    expect(JSON.stringify(hooks.collectSettingsPayload())).not.toContain(oldLocal);

    expect(proxyBridgeSettingsStore.retireLegacyOutboundProxy().blocked).toBe(false);
    expect(proxyBridgeSettingsStore.get().upstreamProxyUrl).toBeUndefined();
    expect(providerStore.hasMigratedOutboundProxy(provider.id)).toBe(true);
    expect(providerStore.getProviderWithSecret(provider.id)?.upstreamProxyUrl).toBe(oldLocal);

    const providerKey = { kind: "provider", key: provider.id, value: "provider-key-fixture" } as const;
    const legacy = { kind: "proxy", key: ECO_PROXY_URL_SECRET, value: oldCloud } as const;
    const search = {
      kind: "proxy",
      key: ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET,
      value: "search-fixture",
    } as const;
    await hooks.applySettingsPayload({
      ...hooks.collectSettingsPayload(),
      proxyBridge: { upstreamUserAgents: { codex: "fixture/2" } },
    });
    hooks.applyPlainSecrets([providerKey, legacy, search]);
    expect(proxyBridgeSettingsStore.get().upstreamProxyUrl).toBeUndefined();
    expect(hooks.collectSettingsPayload().proxyBridge).not.toHaveProperty("upstreamUserAgents");
    expect(integratedWebSearchSettingsStore.getApiKey()).toBe("search-fixture");
    expect(providerStore.getProviderWithSecret(provider.id)?.upstreamProxyUrl).toBe(oldLocal);

    const explicit = "socks5://explicit.fixture.invalid:1080";
    hooks.applyDomainPlainSecrets(
      [providerKey, { kind: "provider-proxy", key: provider.id, value: explicit }],
      "providers",
    );
    expect(providerStore.getProviderWithSecret(provider.id)?.upstreamProxyUrl).toBe(explicit);
    expect(providerStore.hasMigratedOutboundProxy(provider.id)).toBe(false);
    expect(hooks.collectPlainSecrets()).toContainEqual({
      kind: "provider-proxy",
      key: provider.id,
      value: explicit,
    });
    expect(hooks.collectPlainSecrets().some((row) => row.key === ECO_PROXY_URL_SECRET)).toBe(false);
  },
);

test.skipIf(!sqliteAvailable)("the live desktop hooks never replace legacy local authority with v1 cloud templates", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { MoriSubagentRoleStore } = await import("../src/main/mori-subagent-role-store");
  const { createBuiltInAgentTemplates } = await import("../src/shared/agent-orchestration");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-subagent-role-hooks-"));
  const db = new DatabaseSync(path.join(dir, "config.sqlite"));
  const file = path.join(dir, "config.sqlite");
  try {
    const codec = createLocalSecretCodec();
    const orchestration = await createAgentOrchestrationStore(file);
    const legacy = { ...createBuiltInAgentTemplates()[0]!, id: "old-review", name: "Local review",
      description: "Local role", source: "user" as const, builtIn: false,
      prompt: "Original local instructions", mcpServers: ["private-local-grant"] };
    orchestration.saveAgentTemplate(legacy);
    const roleStore = new MoriSubagentRoleStore(db); roleStore.initialize();
    roleStore.importLegacyTemplates(orchestration.listAgentTemplates());
    const hooks = createDesktopSettingsSyncHooks({
      moriSubagentRoleStore: roleStore,
      providerStore: await createProviderStore(file, testProviderCodec),
      asrSettingsStore: await createAsrSettingsStore(file),
      workflowSettingsStore: await createWorkflowSettingsStore(file),
      agentOrchestrationStore: orchestration,
      integratedWebSearchSettingsStore: await createIntegratedWebSearchSettingsStore(file, codec),
      gitSettingsStore: await createGitSettingsStore(file),
      personalizationSettingsStore: await createPersonalizationSettingsStore(file),
      packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "args.json")),
      sshBookmarkStore: await createSshBookmarkStore(file, codec),
    });
    const outgoing = hooks.collectSettingsPayload();
    expect(outgoing.agentTemplates).toBeUndefined();
    expect(JSON.stringify(hooks.collectMoriSubagentRoles!())).not.toContain("private-local-grant");
    await hooks.applySettingsPayload({ ...outgoing, agentTemplates: [
      { ...legacy, id: "cloud-only-legacy", mcpServers: ["foreign-grant"] },
      { ...legacy, mcpServers: ["foreign-grant"] },
    ] });
    expect(orchestration.listAgentTemplates().find(x => x.id === legacy.id)?.mcpServers).toEqual(["private-local-grant"]);
    expect(orchestration.listAgentTemplates().some(x => x.id === "cloud-only-legacy")).toBe(false);
    await hooks.applySettingsPayload({ ...outgoing, agentTemplates: [] });
    expect(orchestration.listAgentTemplates().some(x => x.id === legacy.id)).toBe(true);
    await hooks.applyMoriSubagentRoles!({ retiredIds: [], roles: [{
      id: legacy.id, name: legacy.name, description: legacy.description, instructions: "Modern synced instructions",
      updatedAt: "2050-01-01T00:00:00.000Z",
    }] });
    expect(roleStore.list().find(x => x.id === legacy.id)?.instructions).toBe("Modern synced instructions");
    expect(roleStore.localCompatibilityTemplates().find(x => x.id === legacy.id)?.mcpServers).toEqual(["private-local-grant"]);
  } finally {
    db.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test.skipIf(!sqliteAvailable)("an existing but unreadable local SSH credential blocks SSH and full pushes, not providers", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-ssh-unreadable-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    const codec = createLocalSecretCodec();
    const ssh = await createSshBookmarkStore(dbPath, codec);
    const saved = ssh.save({ name: "Fixture bookmark", host: "fixture.invalid", username: "fictional", port: 22,
      authType: "password", password: "sample-only-local" });
    db.prepare("UPDATE ssh_bookmark_secrets SET encrypted_value = ? WHERE bookmark_id = ?")
      .run("safe-v1:synthetic-old-platform-value", saved.id);
    const hooks = createDesktopSettingsSyncHooks({
      providerStore: await createProviderStore(dbPath, testProviderCodec),
      asrSettingsStore: await createAsrSettingsStore(dbPath),
      workflowSettingsStore: await createWorkflowSettingsStore(dbPath),
      agentOrchestrationStore: await createAgentOrchestrationStore(dbPath),
      integratedWebSearchSettingsStore: await createIntegratedWebSearchSettingsStore(dbPath, codec),
      gitSettingsStore: await createGitSettingsStore(dbPath),
      personalizationSettingsStore: await createPersonalizationSettingsStore(dbPath),
      packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "args.json")),
      sshBookmarkStore: ssh,
    });
    expect(ssh.list()[0]?.hasPassword).toBe(true);
    expect(ssh.getPassword(saved.id)).toBeUndefined();
    expect(() => hooks.assertLocalSecretsReadableForPush?.("providers")).not.toThrow();
    expect(() => hooks.assertLocalSecretsReadableForPush?.("sshBookmarks")).toThrow("Nothing was uploaded");
    expect(() => hooks.assertLocalSecretsReadableForPush?.()).toThrow("Nothing was uploaded");
    const { sshBookmarks: _unsynced, ...withoutSsh } = hooks.collectSettingsPayload();
    await hooks.applySettingsPayload(withoutSsh);
    await hooks.applyPlainSecrets([], { preserveSsh: true });
    expect(ssh.getPublic(saved.id)?.name).toBe("Fixture bookmark");
    expect(ssh.list()[0]?.hasPassword).toBe(true);
  } finally {
    db.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
