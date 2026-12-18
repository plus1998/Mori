import { expect, test } from "bun:test";
import { encryptSecretWithVaultKey, generateVaultKey } from "@eco/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  decryptUserSecrets,
  type DomainSettingsSyncHooks,
  ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET,
  ECO_PROXY_URL_SECRET,
  type EcoPlainSecret,
  type EcoSyncedSettingsPayload,
  emptyEcoSyncedSettingsPayload,
  pullUserSecrets,
  pushAccountConfigSnapshot,
  syncAccountConfig,
  syncAccountConfigDomain,
  type UserSecretRow,
  upsertEncryptedSecret,
} from "../src/main/supabase-settings-sync";

type Ciphertext = Pick<UserSecretRow, "secret_kind" | "secret_key" | "ciphertext" | "nonce" | "key_version">;
type Owner = "a" | "b";
type Account = { revision: number; payload: EcoSyncedSettingsPayload; secrets: Ciphertext[] };
type ReplaceArgs = {
  p_payload: EcoSyncedSettingsPayload;
  p_expected_revision: number | null;
  p_secrets: Ciphertext[];
};

const retired = (row: Ciphertext) => row.secret_kind === "proxy" && row.secret_key === ECO_PROXY_URL_SECRET;
const opaqueLegacy: Ciphertext = {
  secret_kind: "proxy",
  secret_key: ECO_PROXY_URL_SECRET,
  // This fixture deliberately cannot be decrypted, regardless of key.
  ciphertext: "opaque/retired/a",
  nonce: "not-a-vault-nonce",
  key_version: 1,
};

const legacyRemoteHeaders = {
  upstreamUserAgent: "  fixture-cloud-ua  ",
  upstreamUserAgents: { codex: "  fixture/cloud/1", obsoleteCore: ["opaque", null] },
};
const remoteSearch = { enabled: true, provider: "brave", approvalMode: "always_ask" } as const;
const localSearch = { enabled: true, provider: "tavily", approvalMode: "always_ask" } as const;

const activeSecrets = [
  { kind: "proxy", key: ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET, value: "local-test-search-key" },
  { kind: "provider-proxy", key: "test-provider", value: "socks5://explicit.invalid:1080" },
] satisfies EcoPlainSecret[];

async function seal(vaultKey: string, secret: EcoPlainSecret): Promise<Ciphertext> {
  const sealed = await encryptSecretWithVaultKey(vaultKey, secret.value);
  return {
    secret_kind: secret.kind,
    secret_key: secret.key,
    ciphertext: sealed.ciphertext,
    nonce: sealed.nonce,
    key_version: 1,
  };
}

function userRow(owner: Owner, secret: Ciphertext): UserSecretRow {
  return { ...secret, id: `${owner}:${secret.secret_kind}:${secret.secret_key}`, user_id: owner, updated_at: "" };
}

function fakeCloud(a: Account, b: Account, pageCap = Number.POSITIVE_INFINITY) {
  const accounts = { a, b };
  const reads: { owner: Owner; excludeRetired: boolean; sawRetired: boolean }[] = [];
  const writes: { owner: Owner; secrets: Ciphertext[]; revision: number | null }[] = [];
  let signedIn: Owner = "a";
  let switchDuringWrite: Owner | undefined;
  let removeOnCipherRead: string | undefined;
  let changeRevisionOnCipherRead = false;
  let replacementReadCount = 0;
  let incompleteReplacementRead = false;
  const cipherReads: Array<Array<{ kind: string; key: string }>> = [];

  const client = {
    auth: {
      async getSession() {
        return {
          data: { session: { user: { id: signedIn }, access_token: `fixture-auth-${signedIn}` } },
          error: null,
        };
      },
    },
    from(table: string) {
      return {
        select(columns: string) {
          return {
            eq(column: string, requestedOwner: Owner) {
              expect(column).toBe("user_id");
              let excludeRetired = false;
              let scope: [keyof UserSecretRow, Set<string>] | undefined;
              let range: [number, number] | undefined;
              return {
                or(filter: string) {
                  expect(filter).toBe("secret_kind.neq.proxy,secret_key.neq.upstream_proxy_url");
                  excludeRetired = true;
                  return this;
                },
                in(key: keyof UserSecretRow, choices: string[]) {
                  scope = [key, new Set(choices)]; return this;
                },
                order() { return this; },
                range(from: number, to: number) {
                  range = [from, to];
                  return this;
                },
                async maybeSingle() {
                  expect(table).toBe("user_settings");
                  if (signedIn !== requestedOwner) return { data: null, error: null };
                  const account = accounts[requestedOwner];
                  return {
                    data: {
                      user_id: requestedOwner,
                      payload: structuredClone(account.payload),
                      revision: account.revision,
                      updated_at: "",
                    },
                    error: null,
                  };
                },
                then(resolve: (value: { data: UserSecretRow[]; error: null; count: number }) => void) {
                  expect(table).toBe("user_secrets");
                  const exactRead = columns.includes("ciphertext") && scope?.[0] === "id";
                  if (exactRead && removeOnCipherRead) {
                    accounts[requestedOwner].secrets = accounts[requestedOwner].secrets.filter(row => row.secret_key !== removeOnCipherRead);
                    removeOnCipherRead = undefined;
                  }
                  if (exactRead && changeRevisionOnCipherRead) {
                    accounts[requestedOwner].revision++;
                    changeRevisionOnCipherRead = false;
                  }
                  const rows = signedIn !== requestedOwner ? [] :
                    accounts[requestedOwner].secrets.filter((secret) => !excludeRetired || !retired(secret))
                      .map((secret) => userRow(requestedOwner, secret))
                      .filter(row => !scope || scope[1].has(String(row[scope[0]])));
                  if (exactRead) cipherReads.push(rows.map(row => ({ kind: row.secret_kind, key: row.secret_key })));
                  reads.push({ owner: requestedOwner, excludeRetired, sawRetired: rows.some(retired) });
                  let page = rows;
                  if (range) {
                    const [from, to] = range;
                    if (!excludeRetired && columns.includes("ciphertext")) replacementReadCount++;
                    page = incompleteReplacementRead && !excludeRetired && from > 0
                      ? [] : rows.slice(from, Math.min(to + 1, from + pageCap));
                  }
                  resolve({ data: columns.includes("ciphertext") ? page : page.map(({ ciphertext, nonce, ...meta }) =>
                    meta as UserSecretRow), error: null, count: rows.length });

                },
              };
            },
          };
        },
      };
    },
    rpc(name: string, input: ReplaceArgs) {
      if (name === "eco_mark_device_vault_synced") return Promise.resolve({ error: null });
      expect(name).toBe("eco_replace_account_config");
      let authorization: string | undefined;
      return {
        setHeader(name: string, value: string) {
          expect(name).toBe("Authorization");
          authorization = value;
          return this;
        },
        then(resolve: (value: unknown) => void) {
          if (switchDuringWrite) {
            signedIn = switchDuringWrite;
            switchDuringWrite = undefined;
          }
          const owner =
            authorization === "Bearer fixture-auth-a"
              ? "a"
              : authorization === "Bearer fixture-auth-b"
                ? "b"
                : signedIn;
          const current = accounts[owner];
          expect(input.p_expected_revision).toBe(current.revision);
          writes.push({
            owner,
            secrets: structuredClone(input.p_secrets),
            revision: input.p_expected_revision,
          });
          accounts[owner] = {
            revision: current.revision + 1,
            payload: structuredClone(input.p_payload),
            secrets: structuredClone(input.p_secrets),
          };
          resolve({
            data: {
              user_id: owner,
              payload: input.p_payload,
              updated_at: "",
              revision: accounts[owner].revision,
            },
            error: null,
          });
        },
      };
    },
  } as unknown as SupabaseClient;

  return {
    accounts,
    client,
    reads,
    writes,
    cipherReads,
    get replacementReadCount() { return replacementReadCount; },
    interruptReplacementRead() { incompleteReplacementRead = true; },
    removeOnCipherRead(key: string) { removeOnCipherRead = key; },
    changeRevisionOnCipherRead() { changeRevisionOnCipherRead = true; },
    signIn(owner: Owner) {
      signedIn = owner;
    },
    switchDuringNextReplacement(owner: Owner) {
      switchDuringWrite = owner;
    },
  };
}

function localSettings() {
  const pulled: EcoPlainSecret[][] = [];
  const snapshots: EcoSyncedSettingsPayload[] = [];
  const hooks: DomainSettingsSyncHooks = {
    collectSettingsPayload() {
      return {
        ...emptyEcoSyncedSettingsPayload(),
        proxyBridge: {
          upstreamUserAgent: "local/legacy-UA",
          upstreamUserAgents: { codex: "fixture-local-ua" },
          integratedWebSearch: localSearch,
        },
      };
    },
    applySettingsPayload(payload) {
      snapshots.push(payload);
    },
    collectPlainSecrets() {
      // Even an outdated or injected adapter cannot write the retired secret again.
      return [...activeSecrets, { kind: "proxy", key: ECO_PROXY_URL_SECRET, value: "legacy-local-fixture" }];
    },
    applyPlainSecrets(secrets) {
      pulled.push(secrets);
    },
    applyDomainPlainSecrets(secrets) {
      pulled.push(secrets);
    },
  };
  return { pulled, snapshots, hooks };
}

async function fixture(pageCap?: number) {
  const vaultKey = await generateVaultKey();
  const remotePayload: EcoSyncedSettingsPayload = {
    ...emptyEcoSyncedSettingsPayload(),
    proxyBridge: { ...legacyRemoteHeaders, integratedWebSearch: remoteSearch },
    providers: [{ id: "test-provider", name: "Fixture provider", baseUrl: "https://upstream.invalid",
      version: "", requestPath: "", apiCompat: "anthropic", defaultModel: "", enabled: true }],
  };
  const encryptedActive = await Promise.all(activeSecrets.map((secret) => seal(vaultKey, secret)));
  const cloud = fakeCloud(
    { revision: 5, payload: remotePayload, secrets: [opaqueLegacy, ...encryptedActive] },
    // Identical revision to exercise account binding, not accidental CAS revision mismatch.
    { revision: 5, payload: emptyEcoSyncedSettingsPayload(), secrets: [] },
    pageCap,
  );
  const local = localSettings();
  const input = (userId: Owner) => ({
    client: cloud.client,
    userId,
    deviceId: "fixture-device",
    getVaultKey: () => vaultKey,
    saveVaultKey() {},
    allowCreateVaultKey: false,
    hooks: local.hooks,
  });
  return { cloud, local, input, vaultKey };
}

test("account, domain and sync status reads never request or decrypt the retired global proxy", async () => {
  const { cloud, local, input, vaultKey } = await fixture();
  const full = await syncAccountConfig({ ...input("a"), mode: "pull" });
  const proxy = await syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "proxyBridge" });
  const getStatusRows = await pullUserSecrets(cloud.client, "a");

  expect(cloud.reads).toEqual(
    [
      { owner: "a", excludeRetired: true, sawRetired: false },
      { owner: "a", excludeRetired: true, sawRetired: false },
      { owner: "a", excludeRetired: false, sawRetired: false }, // exact selected row ID
      { owner: "a", excludeRetired: true, sawRetired: false },
    ],
  );
  expect(full.secretsPulled).toBe(2);
  expect(proxy.secretsPulled).toBe(1);
  expect(local.pulled).toEqual([activeSecrets, activeSecrets.slice(0, 1)]);
  expect(local.snapshots).toHaveLength(2);
  for (const snapshot of local.snapshots)
    expect(snapshot.proxyBridge).toEqual({ integratedWebSearch: remoteSearch });
  expect(getStatusRows.some(retired)).toBe(false);

  // Defence in depth if an older transport supplies the row despite the query filter.
  expect(
    (await decryptUserSecrets(vaultKey, [userRow("a", opaqueLegacy), ...getStatusRows])).secrets,
  ).toEqual(activeSecrets);
  await expect(
    upsertEncryptedSecret(cloud.client, {
      userId: "a",
      kind: "proxy",
      key: ECO_PROXY_URL_SECRET,
      vaultKey,
      plaintext: "new value must not be accepted",
    }),
  ).rejects.toThrow("no longer syncs");
  expect(cloud.writes).toEqual([]);
});

test("CAS rewrites preserve existing opaque data only in its original account without creating a new remote proxy", async () => {
  const { cloud, input } = await fixture();
  const full = await syncAccountConfig({ ...input("a"), mode: "push" });
  expect(cloud.accounts.a.payload.proxyBridge).toEqual({
    ...legacyRemoteHeaders,
    integratedWebSearch: localSearch,
  });
  const proxy = await syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "proxyBridge" });
  expect(cloud.accounts.a.payload.proxyBridge).toEqual({
    ...legacyRemoteHeaders,
    integratedWebSearch: localSearch,
  });
  expect(full.secretsPushed).toBe(2);
  expect(proxy.secretsPushed).toBe(1);
  expect(cloud.writes.map(({ revision }) => revision)).toEqual([5, 6]);
  expect(cloud.writes.map(({ secrets }) => secrets.filter(retired))).toEqual([
    [opaqueLegacy],
    [opaqueLegacy],
  ]);
  expect(cloud.accounts.a.secrets.some((row) => row.secret_kind === "provider-proxy")).toBe(true);

  cloud.signIn("b");
  const another = await syncAccountConfig({ ...input("b"), mode: "push" });
  expect(another.secretsPushed).toBe(2);
  expect(cloud.accounts.b.secrets.some(retired)).toBe(false);
  expect(cloud.accounts.b.payload.proxyBridge).toEqual({ integratedWebSearch: localSearch });
  expect(cloud.accounts.a.secrets.filter(retired)).toEqual([opaqueLegacy]);
});

test("an account switch while the CAS is in flight cannot send the old account’s opaque proxy to the new account", async () => {
  const { cloud, input } = await fixture();
  cloud.switchDuringNextReplacement("b");
  await syncAccountConfig({ ...input("a"), mode: "push" });
  expect(cloud.writes[0]?.owner).toBe("a");
  expect(cloud.accounts.a.secrets.filter(retired)).toEqual([opaqueLegacy]);
  expect(cloud.accounts.b.secrets).toEqual([]);
  expect(cloud.accounts.a.payload.proxyBridge).toEqual({
    ...legacyRemoteHeaders,
    integratedWebSearch: localSearch,
  });
  expect(cloud.accounts.b.payload.proxyBridge).toEqual({});
  expect(cloud.accounts.b.revision).toBe(5);

  await expect(syncAccountConfig({ ...input("a"), mode: "push" })).rejects.toThrow(
    "signed-in account changed",
  );
  expect(cloud.writes).toHaveLength(1);
});

test("a raw snapshot writer cannot carry retired proxy ciphertext without an account-bound session", async () => {
  const noAuth = {
    rpc: () => {
      throw new Error("must not write this snapshot");
    },
  } as unknown as SupabaseClient;
  await expect(
    pushAccountConfigSnapshot(noAuth, {
      payload: emptyEcoSyncedSettingsPayload(),
      secrets: [opaqueLegacy],
    }),
  ).rejects.toThrow("account-bound session");
});

test("retired headers alone cannot cross to a snapshot without a bound session", async () => {
  const noAuth = {
    rpc() {
      throw new Error("must not write this snapshot");
    },
  } as unknown as SupabaseClient;
  await expect(
    pushAccountConfigSnapshot(noAuth, {
      payload: { ...emptyEcoSyncedSettingsPayload(), proxyBridge: legacyRemoteHeaders },
      secrets: [],
    }),
  ).rejects.toThrow("account-bound session");
});

test("full and domain sync ignore retired model/role presets on pull and preserve the prior remote value on push", async () => {
  const { cloud, local, input } = await fixture();
  const oldModels = [{ id: "remote-only-model-preset", name: "From an old device", routes: [] }];
  const oldRoles = [{ id: "remote-only-role-preset", name: "From an old device", source: "user" as const,
    updatedAt: "", agents: [], strategy: { kind: "autonomous" as const, guidancePrompt: "Not executed" } }];
  Object.assign(cloud.accounts.a.payload, { routeProfiles: oldModels, subagentOrchestrations: oldRoles });
  const collect = local.hooks.collectSettingsPayload;
  local.hooks.collectSettingsPayload = () => ({ ...collect(),
    routeProfiles: [{ ...oldModels[0]!, id: "ignore-local-model-preset" }],
    subagentOrchestrations: [{ ...oldRoles[0]!, id: "ignore-local-role-preset" }],
  });
  await syncAccountConfig({ ...input("a"), mode: "pull" });
  await syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "providers" });
  await syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "orchestration" });
  for (const snapshot of local.snapshots) {
    expect(snapshot.routeProfiles).toBeUndefined();
    expect(snapshot.subagentOrchestrations).toBeUndefined();
  }
  await syncAccountConfig({ ...input("a"), mode: "push" });
  await syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" });
  expect(cloud.accounts.a.payload.routeProfiles).toEqual(oldModels);
  expect(cloud.accounts.a.payload.subagentOrchestrations).toEqual(oldRoles);
  cloud.signIn("b");
  await syncAccountConfig({ ...input("b"), mode: "push" });
  expect(cloud.accounts.b.payload.routeProfiles).toBeUndefined();
  expect(cloud.accounts.b.payload.subagentOrchestrations).toBeUndefined();
});

test("bad SSH and former Cursor rows cannot be fetched or decrypted by a provider-only pull", async () => {
  const { cloud, local, input, vaultKey } = await fixture();
  const fromDifferentVault = await generateVaultKey();
  const { ECO_CURSOR_API_KEYS_SECRET, ECO_WORKFLOW_CURSOR_API_KEY_SECRET, decryptSecretsForDomainStatuses } =
    await import("../src/main/supabase-settings-sync");
  const providerKey = { kind: "provider" as const, key: "test-provider", value: "fixture-only-provider-key" };
  const sshKey = { kind: "ssh" as const, key: "ssh_password:synthetic-bookmark", value: "fixture-only-ssh" };
  const cursorKeys = { kind: "workflow" as const, key: ECO_CURSOR_API_KEYS_SECRET, value: "fixture-cursor-list" };
  cloud.accounts.a.payload.sshBookmarks = [{
    id: "synthetic-bookmark", name: "Fixture", host: "host.invalid", port: 22, username: "fixture",
    authType: "password", order: 0,
  }];
  cloud.accounts.a.secrets.push(
    await seal(vaultKey, providerKey), await seal(vaultKey, cursorKeys),
    await seal(fromDifferentVault, sshKey),
    await seal(fromDifferentVault, { kind: "workflow", key: ECO_WORKFLOW_CURSOR_API_KEY_SECRET, value: "old-Cursor" }),
  );

  expect(await syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "providers" }))
    .toMatchObject({ secretsPulled: 3, settingsPulled: true });
  expect(cloud.cipherReads).toEqual([[
    { kind: "provider-proxy", key: "test-provider" }, { kind: "provider", key: "test-provider" },
    { kind: "workflow", key: ECO_CURSOR_API_KEYS_SECRET },
  ]]);
  expect(local.pulled.at(-1)).toEqual([activeSecrets[1], providerKey, cursorKeys]);
  const statuses = await decryptSecretsForDomainStatuses(vaultKey, "a", cloud.accounts.a.payload,
    cloud.accounts.a.secrets.map(row => userRow("a", row)));
  expect(statuses.unavailable).toEqual(["defaultAgent", "sshBookmarks"]);
  expect(statuses.secrets).toContainEqual(providerKey);
  await expect(syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "sshBookmarks" }))
    .rejects.toThrow("A cloud credential could not be decrypted");
  expect(local.snapshots).toHaveLength(1);
  expect(local.pulled).toHaveLength(1);
  await expect(syncAccountConfig({ ...input("a"), mode: "pull" })).rejects.toThrow("A cloud credential could not be decrypted");
  expect(local.snapshots).toHaveLength(1);
  expect(cloud.writes).toEqual([]);
});

test("a provider-scoped damaged, duplicate, orphaned, lost or changing row fails atomically before any apply", async () => {
  for (const scenario of ["corrupt", "duplicate", "orphan", "disappears", "revision"] as const) {
    const { cloud, local, input, vaultKey } = await fixture();
    const good = await seal(vaultKey, { kind: "provider", key: "test-provider", value: "fixture-only" });
    cloud.accounts.a.secrets.push(good);
    switch (scenario) {
      case "corrupt": cloud.accounts.a.secrets.at(-1)!.ciphertext = "fixture-cannot-decrypt"; break;
      case "duplicate": cloud.accounts.a.secrets.push({ ...good }); break;
      case "orphan": good.secret_key = "not-in-provider-catalog"; break;
      case "disappears": cloud.removeOnCipherRead("test-provider"); break;
      case "revision": cloud.changeRevisionOnCipherRead(); break;
    }
    let failure: unknown;
    try { await syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "providers" }); }
    catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toMatch(/test-provider|not-in-provider-catalog|fixture-only/);
    expect(local.snapshots).toEqual([]);
    expect(local.pulled).toEqual([]);
    expect(cloud.writes).toEqual([]);
  }
});

test("the authenticated inventory distinguishes a lost cloud row from an intentionally empty scope", async () => {
  const { cloud, local, input, vaultKey } = await fixture();
  const provider = cloud.accounts.a.payload.providers[0]!;
  local.hooks.collectSettingsPayload = () => ({ ...emptyEcoSyncedSettingsPayload(), providers: [provider] });
  const providerKey = { kind: "provider" as const, key: provider.id, value: "fixture-new-provider-key" };
  local.hooks.collectPlainSecrets = () => [providerKey];
  await syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" });
  expect(cloud.accounts.a.payload.credentialInventory?.version).toBe(1);
  expect(JSON.stringify(cloud.accounts.a.payload.credentialInventory)).not.toContain(provider.id);
  cloud.accounts.a.secrets = cloud.accounts.a.secrets.filter(row => row.secret_kind !== "provider");
  await expect(syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "providers" }))
    .rejects.toThrow("incomplete or invalid");
  expect(local.snapshots).toEqual([]);
  expect(local.pulled).toEqual([]);
  local.hooks.collectPlainSecrets = () => []; // An intentional deletion in a later complete snapshot.
  await syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" });
  expect(await syncAccountConfigDomain({ ...input("a"), mode: "pull", domain: "providers" }))
    .toMatchObject({ settingsPulled: true, secretsPulled: 0 });
  expect(local.pulled).toEqual([[]]);
  const proxy = cloud.accounts.a.secrets.find(row => row.secret_key === ECO_INTEGRATED_WEB_SEARCH_API_KEY_SECRET)!;
  expect((await decryptUserSecrets(vaultKey, [userRow("a", proxy)])).secrets).toEqual(activeSecrets.slice(0, 1));
});

test("read-only diagnosis identifies every failed credential by declared display name and type only", async () => {
  const { cloud, vaultKey } = await fixture();
  const foreignKey = await generateVaultKey();
  const { diagnoseVaultCredentialsForDomain } = await import("../src/main/supabase-settings-sync");
  const provider = cloud.accounts.a.payload.providers[0]!;
  cloud.accounts.a.payload.providers[0] = { ...provider, name: "Synthetic Provider" };
  cloud.accounts.a.payload.sshBookmarks = [{
    id: "raw-ssh-internal-id", name: "Synthetic SSH bookmark", host: "private-host.invalid", port: 22,
    username: "fixture", authType: "password", order: 0,
  }];
  cloud.accounts.a.secrets.push(
    await seal(foreignKey, { kind: "provider", key: provider.id, value: "never-print-api-key" }),
    await seal(foreignKey, { kind: "ssh", key: "ssh_password:raw-ssh-internal-id", value: "never-print-password" }),
  );
  const run = (domain: "providers" | "sshBookmarks") =>
    diagnoseVaultCredentialsForDomain({ client: cloud.client, userId: "a", vaultKey, domain });
  const providerDiagnosis = await run("providers");
  const sshDiagnosis = await run("sshBookmarks");
  expect(providerDiagnosis).toEqual({
    domain: "providers", checked: 2, failures: [{ label: "Synthetic Provider", kind: "providerKey" }],
  });
  expect(sshDiagnosis).toEqual({
    domain: "sshBookmarks", checked: 1, failures: [{ label: "Synthetic SSH bookmark", kind: "sshPassword" }],
  });
  expect(JSON.stringify([providerDiagnosis, sshDiagnosis])).not.toMatch(/raw-ssh-internal|private-host|test-provider|never-print|ciphertext/);
  expect(cloud.writes).toEqual([]);
});

test("a provider push preserves unrelated encrypted rows across server-limited pages", async () => {
  const { cloud, input, vaultKey } = await fixture(1);
  const ssh = await seal(vaultKey, { kind: "ssh", key: "ssh_password:fixture-bookmark", value: "fixture-ssh" });
  cloud.accounts.a.secrets.push(ssh);
  const retained = cloud.accounts.a.secrets.filter(row => row.secret_kind !== "provider" && row.secret_kind !== "provider-proxy");
  await syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" });
  expect(cloud.replacementReadCount).toBeGreaterThan(1);
  expect(cloud.writes).toHaveLength(1);
  for (const ciphertext of retained) expect(cloud.accounts.a.secrets).toContainEqual(ciphertext);
});

test("an unfinished credential inventory never reaches the replacement RPC", async () => {
  const { cloud, input } = await fixture(1);
  const before = structuredClone(cloud.accounts.a);
  cloud.interruptReplacementRead();
  await expect(syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" }))
    .rejects.toMatchObject({ code: "settings_sync_invalid_credential_snapshot" });
  expect(cloud.writes).toEqual([]);
  expect(cloud.accounts.a).toEqual(before);
});

test("an unrelated inventory mismatch blocks a domain push without replacing cloud state", async () => {
  const { cloud, input, vaultKey } = await fixture();
  const ssh = await seal(vaultKey, { kind: "ssh", key: "ssh_password:fixture-bookmark", value: "fixture-ssh" });
  cloud.accounts.a.secrets.push(ssh);
  await syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" });
  cloud.accounts.a.secrets = cloud.accounts.a.secrets.filter(row => row.secret_kind !== "ssh");
  const before = structuredClone(cloud.accounts.a);
  await expect(syncAccountConfigDomain({ ...input("a"), mode: "push", domain: "providers" }))
    .rejects.toMatchObject({ code: "settings_sync_invalid_credential_snapshot" });
  expect(cloud.writes).toHaveLength(1);
  expect(cloud.accounts.a).toEqual(before);
});
