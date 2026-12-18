import { afterEach, expect, test } from "bun:test";
import { encryptSecretWithVaultKey, generateVaultKey } from "@eco/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAgentOrchestrationStore } from "../src/main/agent-orchestration-store";
import { readSyncedAsrSystemPrompt } from "../src/main/asr-prompt-sync";
import { createAsrSettingsStore } from "../src/main/asr-settings-store";
import { assertCandidateUnbound, mediaBindings } from "../src/main/candidate-bindings";
import { CenterServerStore } from "../src/main/center-server-store";
import { DesktopEventCenter } from "../src/main/event-center";
import { createGitSettingsStore } from "../src/main/git-settings-store";
import { createIntegratedWebSearchSettingsStore } from "../src/main/integrated-web-search-settings-store";
import { MediaCandidateCatalog } from "../src/main/media-candidates";
import { createPackageScriptArgsStore } from "../src/main/package-script-args-store";
import { createPersonalizationSettingsStore } from "../src/main/personalization-settings-store";
import { createProviderStore } from "../src/main/provider-store";
import { createProxyBridgeSettingsStore } from "../src/main/proxy-bridge-settings-store";
import { createSshBookmarkStore } from "../src/main/ssh-bookmark-store";
import { SupabaseCenterDesktopClient } from "../src/main/supabase-center-client";
import {
  computeDomainSyncStatuses,
  emptyEcoSyncedSettingsPayload,
  type EcoSyncedSettingsPayload,
  type UserSecretRow,
  type UserSettingsRow,
} from "../src/main/supabase-settings-sync";
import { createDesktopSettingsSyncHooks } from "../src/main/supabase-settings-sync-hooks";
import { createWorkflowSettingsStore } from "../src/main/workflow-settings-store";
import { createTestProviderSecretCodec } from "./helpers/provider-secret-codec";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const account = "e2910e05-275d-4e68-811c-615ca6dbe2c3";
const deviceId = "909f7d63-4d62-4c93-9320-87e5805b78b0";
const now = new Date("2032-01-01T00:00:00.000Z");
const cloudOrigin = "https://center-fixture.invalid";
const legacyId = "02fa1d9e-e9e7-4706-906a-50b6a051065b";
const legacyAsr = {
  bindingVersion: 2 as const,
  activeProfileId: legacyId,
  inputDeviceId: "remote-mic",
  profiles: [
    { id: "not-active", name: "Older", systemPrompt: "must not be imported" },
    {
      id: legacyId,
      name: "Legacy cloud",
      systemPrompt: "common context",
      candidateModelId: "foreign",
      endpoint: "https://foreign.invalid",
      model: "foreign",
      apiMode: "audio_transcriptions",
    },
  ],
};
const retiredSecret = {
  id: "obsolete-credential",
  user_id: account,
  secret_kind: "asr",
  secret_key: legacyId,
  ciphertext: "old-ciphertext-may-be-unreadable",
  nonce: "old-nonce",
  key_version: 1,
  updated_at: now.toISOString(),
};

function fakeCloud(payload: EcoSyncedSettingsPayload, secrets: UserSecretRow[] = []) {
  const state = {
    settings: { user_id: account, payload, revision: 1, updated_at: now.toISOString() } as UserSettingsRow,
    secrets: [...secrets],
    calls: [] as string[],
    lastPush: undefined as { payload: EcoSyncedSettingsPayload; revision: number } | undefined,
    rejectPatch: false,
  };
  const fetchImpl: typeof fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      expect(url.origin).toBe(cloudOrigin);
      state.calls.push(method + " " + url.pathname);
      switch (`${method} ${url.pathname}`) {
        case "GET /auth/v1/user":
          return Response.json({
            id: account,
            aud: "authenticated",
            role: "authenticated",
            app_metadata: {},
            user_metadata: {},
            created_at: now.toISOString(),
          });
        case "GET /rest/v1/user_settings":
          return Response.json([state.settings]);
        case "PATCH /rest/v1/user_settings": {
          const body = JSON.parse(String(init?.body)) as NonNullable<typeof state.lastPush>;
          state.lastPush = body;
          if (state.rejectPatch || url.searchParams.get("revision") !== "eq." + state.settings.revision)
            return Response.json([]);
          state.settings = { ...state.settings, ...body };
          return Response.json(state.settings);
        }
        case "GET /rest/v1/user_secrets":
          return Response.json(state.secrets, { headers: { "Content-Range": state.secrets.length ? `0-${state.secrets.length - 1}/${state.secrets.length}` : "*/0" } });
        case "GET /rest/v1/user_vault_wraps":
          return Response.json([]);
        case "POST /rest/v1/rpc/eco_mark_device_vault_synced":
          return Response.json(now.toISOString());
        case "POST /rest/v1/rpc/eco_replace_account_config": {
          const body = JSON.parse(String(init?.body)) as {
            p_expected_revision: number;
            p_payload: EcoSyncedSettingsPayload;
            p_secrets: Array<Omit<UserSecretRow, "id" | "user_id" | "updated_at">>;
          };
          expect(body.p_expected_revision).toBe(state.settings.revision);
          state.lastPush = { payload: body.p_payload, revision: state.settings.revision + 1 };
          state.settings = { ...state.settings, ...state.lastPush };
          state.secrets = body.p_secrets.map((item, i) => ({
            ...item,
            id: "mock-" + i,
            user_id: account,
            updated_at: now.toISOString(),
          }));
          return Response.json([state.settings]);
        }
        default:
          throw new Error("Unexpected isolated center request: " + method + " " + url.pathname);
      }
    },
    { preconnect: () => {} },
  );
  return { state, fetchImpl };
}

async function localDevice(label: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-asr-prompt-test-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "isolated.db");
  const db = new DatabaseSync(file);
  cleanups.push(() => db.close());
  const codec = createTestProviderSecretCodec();
  const providers = await createProviderStore(file, codec);
  const catalog = new MediaCandidateCatalog(providers, db);
  const asr = await createAsrSettingsStore(file, codec, catalog);
  const center = new CenterServerStore(db, { secretCodec: { encode: codec.encrypt, decode: codec.decrypt } });
  center.initialize();
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const jwt = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ sub: account, exp: now.getTime() / 1_000 + 3_600 }),
    Buffer.from("fixture-signature").toString("base64url"),
  ].join(".");
  center.saveSettings({
    enabled: true,
    supabaseUrl: cloudOrigin,
    anonKey: "test-anon",
    deviceId,
    deviceSecret: "mock-device-secret",
    accessToken: jwt,
    refreshToken: "mock-refresh",
    accessTokenExpiresAt: "2032-01-01T01:00:00.000Z",
  });
  const hooks = createDesktopSettingsSyncHooks({
    catalogSync: { db, codec, references: (id) => mediaBindings(db, id) },
    providerStore: providers,
    asrSettingsStore: asr,
    workflowSettingsStore: await createWorkflowSettingsStore(file),
    agentOrchestrationStore: await createAgentOrchestrationStore(file),
    proxyBridgeSettingsStore: await createProxyBridgeSettingsStore(file),
    integratedWebSearchSettingsStore: await createIntegratedWebSearchSettingsStore(file, codec),
    gitSettingsStore: await createGitSettingsStore(file),
    personalizationSettingsStore: await createPersonalizationSettingsStore(file),
    packageScriptArgsStore: createPackageScriptArgsStore(path.join(dir, "package-args.json")),
    sshBookmarkStore: await createSshBookmarkStore(file, codec),
  });
  const provider = providers.saveProvider({
    name: "Provider " + label,
    baseUrl: `https://speech-${label}.invalid/v1`,
    apiCompat: "openai_audio_transcriptions",
    defaultModel: "",
    enabled: true,
    apiKey: "local-provider-key-" + label,
  });
  const candidate = providers.saveCandidateModel({
    providerId: provider.id,
    modelId: "speech-" + label,
    endpointId: "default",
  });
  asr.save({ candidateModelId: candidate.id, systemPrompt: "local " + label });
  asr.saveInputDevice({ inputDeviceId: "mic-" + label });
  const active = asr.listProfiles().activeProfileId;
  const archive = asr.saveProfile(
    { name: "Archive", disconnect: true, systemPrompt: "old text" },
    { fromSync: true },
  );
  db.prepare("UPDATE asr_profiles SET encrypted_api_key = 'archived-encrypted-bytes' WHERE id = ?").run(
    archive.id,
  );
  function client(fetchImpl: typeof fetch) {
    const c = new SupabaseCenterDesktopClient({
      store: center,
      eventCenter: new DesktopEventCenter(),
      settingsSyncHooks: hooks,
      now: () => now,
      fetch: fetchImpl,
    });
    cleanups.push(() => c.dispose());
    return c;
  }
  return { hooks, asr, providers, provider, candidate, active, archive, client, db, center };
}

test("ASR accepts only new prompt or one legacy active prompt, with explicit clear distinct from missing", () => {
  expect(readSyncedAsrSystemPrompt({ asr: legacyAsr })).toBe("common context");
  expect(readSyncedAsrSystemPrompt({ asr: { ...legacyAsr, bindingVersion: undefined } })).toBe(
    "common context",
  );
  expect(readSyncedAsrSystemPrompt({ asrPrompt: "", asr: legacyAsr })).toBe("");
  expect(readSyncedAsrSystemPrompt({ asrPrompt: "  two\nlines  " })).toBe("two\nlines");
  expect(readSyncedAsrSystemPrompt({ asrPrompt: "x".repeat(8_001) })).toHaveLength(8_000);
  expect(readSyncedAsrSystemPrompt({ asrPrompt: null, asr: legacyAsr })).toBeUndefined();
  expect(readSyncedAsrSystemPrompt({ asr: { ...legacyAsr, activeProfileId: "missing" } })).toBeUndefined();
  expect(
    readSyncedAsrSystemPrompt({
      asr: { ...legacyAsr, profiles: [{ id: legacyId }] },
    }),
  ).toBeUndefined();
  expect(
    readSyncedAsrSystemPrompt({
      asr: {
        ...legacyAsr,
        profiles: [
          { id: legacyId, systemPrompt: "first" },
          { id: legacyId, systemPrompt: "another" },
        ],
      },
    }),
  ).toBeUndefined();
  expect(
    readSyncedAsrSystemPrompt({ asr: { ...legacyAsr, profiles: [{ id: legacyId, systemPrompt: "" }] } }),
  ).toBe("");
});

test("ASR prompt edit switches no model, needs no configured model, and rejects a stale target profile", async () => {
  const a = await localDevice("edit");
  const before = a.asr.get();
  expect(
    a.asr.saveProfile({
      id: a.active,
      name: "Cannot rename with a prompt save",
      promptOnly: true,
      systemPrompt: "  edited  ",
    }),
  ).toMatchObject({ name: "Default", systemPrompt: "edited" });
  expect(a.asr.get()).toEqual({ ...before, systemPrompt: "edited" });
  expect(() =>
    a.asr.saveProfile({
      id: a.archive.id,
      name: a.archive.name,
      promptOnly: true,
      systemPrompt: "stale",
    }),
  ).toThrow();
  expect(a.asr.listProfiles().profiles.find((row) => row.id === a.archive.id)?.systemPrompt).toBe("old text");
  a.asr.save({ disconnect: true, systemPrompt: "text in a disabled setting" });
  const disabled = a.asr.get();
  a.asr.save({ promptOnly: true, systemPrompt: "" });
  expect(a.asr.get()).toEqual({ ...disabled, systemPrompt: "" });
  expect(a.asr.getClientConfig()).toBeUndefined();
});

test("user's ASR sync entry point needs no vault and changes only the prompt on two devices", async () => {
  const a = await localDevice("a");
  const b = await localDevice("b");
  const beforeA = a.asr.get();
  const beforeB = b.asr.get();
  const untouchedCloud = {
    ...emptyEcoSyncedSettingsPayload(),
    asr: legacyAsr,
    // Intentionally retain even the original spaces: this action must not normalize another domain.
    proxyBridge: { upstreamUserAgent: "  unaffected custom agent  " },
  };
  const cloud = fakeCloud(untouchedCloud, [retiredSecret]);
  const clientA = a.client(cloud.fetchImpl);
  const clientB = b.client(cloud.fetchImpl);
  expect(await clientB.syncConfigDomain("asr", "pull")).toMatchObject({
    settingsPulled: true,
    secretsPulled: 0,
    vaultStatus: { hasVaultKey: false, state: "idle" },
  });
  expect(b.asr.get()).toEqual({ ...beforeB, systemPrompt: "common context" });
  expect(
    b.asr
      .listProfiles()
      .profiles.map(({ id }) => id)
      .sort(),
  ).toEqual([b.active, b.archive.id].sort());
  const archived = b.db.prepare("SELECT * FROM asr_profiles WHERE id = ?").get(b.archive.id);
  expect(archived).toMatchObject({
    encrypted_api_key: "archived-encrypted-bytes",
    system_prompt: "old text",
  });
  expect(await clientA.syncConfigDomain("asr", "push")).toMatchObject({
    settingsPushed: true,
    secretsPushed: 0,
    vaultStatus: { hasVaultKey: false, state: "idle" },
  });
  expect(a.center.getDomainSyncTimes().asr).toBeTruthy();
  expect(cloud.state.lastPush?.payload).toEqual({ ...untouchedCloud, asrPrompt: "local a" });
  expect(JSON.stringify(cloud.state.lastPush)).not.toContain(a.candidate.id);
  expect(JSON.stringify(cloud.state.lastPush)).not.toContain("mic-a");
  expect(cloud.state.secrets).toEqual([retiredSecret]);
  await clientB.syncConfigDomain("asr", "pull");
  expect(b.asr.get()).toEqual({ ...beforeB, systemPrompt: "local a" });
  a.asr.save({ promptOnly: true, systemPrompt: "" });
  await clientA.syncConfigDomain("asr", "push");
  expect(cloud.state.lastPush?.payload.asrPrompt).toBe("");
  await clientB.syncConfigDomain("asr", "pull");
  expect(a.asr.get()).toEqual({ ...beforeA, systemPrompt: "" });
  expect(b.asr.get()).toEqual({ ...beforeB, systemPrompt: "" });
  // Legacy settings that have no ASR prompt are not an instruction to erase a local preference.
  b.asr.saveActiveSystemPrompt("keep after missing");
  cloud.state.settings.payload = emptyEcoSyncedSettingsPayload();
  await clientB.syncConfigDomain("asr", "pull");
  expect(b.asr.get()).toEqual({ ...beforeB, systemPrompt: "keep after missing" });
  const oldRemoteRow = structuredClone(cloud.state.settings);
  cloud.state.rejectPatch = true;
  await expect(clientB.syncConfigDomain("asr", "push")).rejects.toMatchObject({
    code: "settings_sync_conflict",
  });
  expect(cloud.state.settings).toEqual(oldRemoteRow);
  expect(cloud.state.secrets).toEqual([retiredSecret]);
  expect(b.asr.get()).toEqual({ ...beforeB, systemPrompt: "keep after missing" });
  expect(b.db.prepare("SELECT * FROM asr_profiles WHERE id = ?").get(b.archive.id)).toEqual(archived);
  expect(() => assertCandidateUnbound(mediaBindings(b.db, b.candidate.id))).toThrow();
  expect(cloud.state.calls.every((call) => /auth\/v1\/user|rest\/v1\/user_settings/.test(call))).toBe(true);
});

test("full sync still applies provider catalog/keys while preserving legacy ASR ciphertext without decrypting it", async () => {
  const a = await localDevice("full");
  const vault = await generateVaultKey();
  a.center.saveVaultKey(vault);
  const providerSecret = {
    ...retiredSecret,
    ...(await encryptSecretWithVaultKey(vault, "legitimate rotated provider key")),
    id: "new-provider-secret",
    secret_kind: "provider",
    secret_key: a.provider.id,
  };
  const local = a.hooks.collectSettingsPayload();
  expect(local.asr).toBeUndefined();
  expect(local.asrPrompt).toBe("local full");
  const cloud = fakeCloud({ ...local, asrPrompt: "", asr: legacyAsr }, [providerSecret, retiredSecret]);
  const client = a.client(cloud.fetchImpl);
  const before = a.asr.get();
  expect(await client.syncConfig("pull")).toMatchObject({ settingsPulled: true, secretsPulled: 1 });
  expect(a.asr.get()).toEqual({ ...before, systemPrompt: "" });
  expect(a.asr.getClientConfig()?.apiKey).toBe("legitimate rotated provider key");
  expect(() => assertCandidateUnbound(mediaBindings(a.db, a.candidate.id))).toThrow();
  a.asr.saveActiveSystemPrompt("outbound prompt");
  expect(await client.syncConfig("push")).toMatchObject({ settingsPushed: true, secretsPushed: 1 });
  expect(cloud.state.lastPush?.payload.asrPrompt).toBe("outbound prompt");
  expect(cloud.state.lastPush?.payload.asr).toEqual(legacyAsr);
  expect(cloud.state.lastPush?.payload.candidateModels).toContainEqual(
    expect.objectContaining({ id: a.candidate.id }),
  );
  expect(cloud.state.secrets).toContainEqual(
    expect.objectContaining({
      secret_kind: "asr",
      ciphertext: retiredSecret.ciphertext,
      nonce: retiredSecret.nonce,
    }),
  );
  expect(cloud.state.secrets.filter(({ secret_kind }) => secret_kind === "asr")).toHaveLength(1);
  expect(a.asr.get().candidateModelId).toBe(a.candidate.id);

  // The separate provider catalog still cannot delete a candidate in use on this device.
  cloud.state.settings.payload = {
    ...local,
    providers: [],
    candidateModels: [],
    asrPrompt: "must roll back if the catalog cannot be pulled",
  };
  await expect(client.syncConfig("pull")).rejects.toThrow("仍被引用");
  expect(a.asr.get()).toEqual({ ...before, systemPrompt: "outbound prompt" });
  expect(a.providers.getCandidateModel(a.candidate.id)).toBeDefined();
});

test("ASR sync status compares only prompts, not cloud routes, historical profiles, or missing vault", () => {
  const local = { ...emptyEcoSyncedSettingsPayload(), asrPrompt: "common context" };
  const spec = {
    localPayload: local,
    remotePayload: { ...emptyEcoSyncedSettingsPayload(), asr: legacyAsr },
    localSecrets: [],
    remoteSecrets: [],
    hasVaultKey: false,
    domainSyncTimes: {},
  };
  expect(computeDomainSyncStatuses(spec).find(({ domain }) => domain === "asr")?.state).toBe("synced");
});
