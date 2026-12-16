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
  return { ...secret, id: `${owner}:${secret.secret_key}`, user_id: owner, updated_at: "" };
}

function fakeCloud(a: Account, b: Account) {
  const accounts = { a, b };
  const reads: { owner: Owner; excludeRetired: boolean; sawRetired: boolean }[] = [];
  const writes: { owner: Owner; secrets: Ciphertext[]; revision: number | null }[] = [];
  let signedIn: Owner = "a";
  let switchDuringWrite: Owner | undefined;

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
        select() {
          return {
            eq(column: string, requestedOwner: Owner) {
              expect(column).toBe("user_id");
              let excludeRetired = false;
              return {
                or(filter: string) {
                  expect(filter).toBe("secret_kind.neq.proxy,secret_key.neq.upstream_proxy_url");
                  excludeRetired = true;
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
                then(resolve: (value: { data: UserSecretRow[]; error: null }) => void) {
                  expect(table).toBe("user_secrets");
                  const rows =
                    signedIn !== requestedOwner
                      ? []
                      : accounts[requestedOwner].secrets.filter(
                          (secret) => !excludeRetired || !retired(secret),
                        );
                  reads.push({ owner: requestedOwner, excludeRetired, sawRetired: rows.some(retired) });
                  resolve({ data: rows.map((secret) => userRow(requestedOwner, secret)), error: null });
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

async function fixture() {
  const vaultKey = await generateVaultKey();
  const remotePayload: EcoSyncedSettingsPayload = {
    ...emptyEcoSyncedSettingsPayload(),
    proxyBridge: { ...legacyRemoteHeaders, integratedWebSearch: remoteSearch },
  };
  const encryptedActive = await Promise.all(activeSecrets.map((secret) => seal(vaultKey, secret)));
  const cloud = fakeCloud(
    { revision: 5, payload: remotePayload, secrets: [opaqueLegacy, ...encryptedActive] },
    // Identical revision to exercise account binding, not accidental CAS revision mismatch.
    { revision: 5, payload: emptyEcoSyncedSettingsPayload(), secrets: [] },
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
    Array.from({ length: 3 }, () => ({ owner: "a", excludeRetired: true, sawRetired: false })),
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
