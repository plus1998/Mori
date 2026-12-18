import { afterEach, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { generateVaultKey } from "@eco/shared";
import { CenterServerStore } from "../src/main/center-server-store";
import { DesktopEventCenter } from "../src/main/event-center";
import { MoriSubagentRoleStore } from "../src/main/mori-subagent-role-store";
import { SupabaseCenterDesktopClient } from "../src/main/supabase-center-client";
import { SshBookmarkStore } from "../src/main/ssh-bookmark-store";
import { createLocalSecretCodec } from "../src/main/local-secret-codec";
import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";
import {
  emptyEcoSyncedSettingsPayload, isEcoSyncedSettingsPayload, type DomainSettingsSyncHooks, type EcoSyncedSettingsPayload,
  type UserSettingsRow,
} from "../src/main/supabase-settings-sync";
import { bindMoriCloudRoleIdsToLocal, localMoriSubagentCloudSnapshot, parseMoriSubagentCloudSnapshot } from "../src/main/mori-subagent-cloud";

const account = "e2910e05-275d-4e68-811c-615ca6dbe2c3";
const otherAccount = "9da3b76c-019b-4752-9a86-a826eddc4605";
const origin = "https://mori-role-cloud-fixture.invalid";
const now = new Date("2032-01-01T00:00:00.000Z");
const legacy = {
  ...createBuiltInAgentTemplates()[0]!,
  id: "legacy.review", name: "Review", description: "Look for regressions", prompt: "Original instruction",
  builtIn: false, source: "user" as const, updatedAt: "2025-01-01T00:00:00.000Z",
  outputContract: "private local-only output policy", skills: ["/private/local-only-skill"],
  mcpServers: ["legacy-local-secret-connected-server"],
};
const stranger = { ...legacy, id: "outside-role", name: "Other device account" };
const draft = { name: "Rewrite", description: "Propose changes", instructions: "Keep edits focused." };

const cleanups: Array<() => void> = [];
afterEach(() => { for (const callback of cleanups.splice(0).reverse()) callback(); });

function baseCloud() {
  const state = {
    current: {
      user_id: account, updated_at: now.toISOString(), revision: 1,
      payload: { ...emptyEcoSyncedSettingsPayload(), git: { commitMessageInstructions: "unchanged  " },
        agentTemplates: [legacy] },
    } as UserSettingsRow & { payload: Partial<EcoSyncedSettingsPayload> & Record<string, unknown> },
    other: { user_id: otherAccount, revision: 5, payload: { version: 1, providers: [], agentTemplates: [stranger] } },
    calls: [] as string[],
    lastPatch: {} as Record<string, unknown>,
    lastFull: {} as Record<string, unknown>,
    rejectCAS: false,
    roleTableExists: true,
    roleCatalog: null as UserSettingsRow | null,
    rejectRoleCAS: false,
    missingRow: false,
  };
  const error = (code: string, message: string, status: number) => Response.json({ code, message }, { status });
  const fetchImpl: typeof fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)); const method = init?.method ?? "GET";
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    expect(url.origin).toBe(origin);
    const intent = method + " " + url.pathname;
    state.calls.push(intent);
    if (intent === "GET /auth/v1/user") {
      return Response.json({ id: account, aud: "authenticated", role: "authenticated", created_at: now.toISOString(),
        app_metadata: {}, user_metadata: {} });
    }
    if (intent === "GET /rest/v1/user_settings") {
      expect(url.searchParams.get("user_id")).toBe("eq." + account);
      expect(url.searchParams.get("select")).not.toContain("subagent_roles_v2");
      return Response.json(state.missingRow ? [] : [state.current]);
    }
    if (intent === "POST /rest/v1/user_settings") {
      const inserted = JSON.parse(String(init?.body)) as typeof state.current;
      if (!state.missingRow) return error("23505", "duplicate key", 409);
      expect(inserted.user_id).toBe(account);
      expect(inserted.revision).toBe(1);
      expect(isEcoSyncedSettingsPayload(inserted.payload)).toBe(true);
      state.current = inserted;
      state.missingRow = false;
      return Response.json(inserted);
    }
    if (intent === "PATCH /rest/v1/user_settings") {
      expect(url.searchParams.get("user_id")).toBe("eq." + account);
      const patch = JSON.parse(String(init?.body));
      if (state.rejectCAS || state.missingRow || url.searchParams.get("revision") !== "eq." + state.current.revision)
        return Response.json([]);
      expect(patch).not.toHaveProperty("secrets");
      expect(patch).not.toHaveProperty("subagent_roles_v2");
      state.current = { ...state.current, ...patch };
      return Response.json(state.current);
    }
    if (url.pathname === "/rest/v1/user_subagent_roles_v2") {
      if (!state.roleTableExists) return error("PGRST205", "missing role catalog", 404);
      if (method !== "POST") expect(url.searchParams.get("user_id")).toBe("eq." + account);
      if (method === "GET") return Response.json(state.roleCatalog ? [state.roleCatalog] : []);
      state.lastPatch = JSON.parse(String(init?.body));
      if (method === "POST" && state.roleCatalog) return error("23505", "duplicate key", 409);
      if (state.rejectCAS || state.rejectRoleCAS || (method === "PATCH" &&
          url.searchParams.get("revision") !== "eq." + state.roleCatalog?.revision)) return Response.json([]);
      if (method === "POST") expect(state.lastPatch.user_id).toBe(account);
      expect(state.lastPatch.revision).toBe((state.roleCatalog?.revision ?? 0) + 1);
      expect(parseMoriSubagentCloudSnapshot(state.lastPatch.payload)).not.toBeNull();
      state.roleCatalog = { ...state.lastPatch, user_id: account } as UserSettingsRow;
      return Response.json({ user_id: account });
    }
    if (intent === "POST /rest/v1/rpc/eco_replace_account_config_with_role_catalog") {
      const body = JSON.parse(String(init?.body)) as { p_payload: EcoSyncedSettingsPayload;
        p_expected_revision: number | null; p_secrets: unknown[]; p_subagent_roles_v2: unknown;
        p_expected_role_revision: number | null };
      state.lastFull = body;
      expect(auth).toMatch(/^Bearer .+\./);
      expect(body.p_payload).not.toHaveProperty("agentTemplates");
      if (state.rejectCAS || state.rejectRoleCAS ||
          body.p_expected_revision !== (state.missingRow ? null : state.current.revision) ||
          body.p_expected_role_revision !== (state.roleCatalog?.revision ?? null))
        return error("PT409", "settings_sync_conflict", 409);
      const previous = state.missingRow ? undefined : state.current.payload.agentTemplates;
      state.current = { ...state.current, revision: (body.p_expected_revision ?? 0) + 1,
        payload: { ...body.p_payload, ...(previous ? { agentTemplates: previous } : {}) } };
      state.missingRow = false;
      state.roleCatalog = { user_id: account, updated_at: now.toISOString(),
        revision: (body.p_expected_role_revision ?? 0) + 1, payload: body.p_subagent_roles_v2 };
      return Response.json([state.current]);
    }
    if (intent === "POST /rest/v1/rpc/eco_replace_account_config") {
      const body = JSON.parse(String(init?.body)) as {
        p_payload: EcoSyncedSettingsPayload; p_expected_revision: number | null; p_secrets: unknown[];
      };
      if (body.p_expected_revision !== (state.missingRow ? null : state.current.revision))
        return error("PT409", "settings_sync_conflict", 409);
      state.current = { ...state.current, revision: (body.p_expected_revision ?? 0) + 1, payload: { ...body.p_payload } };
      state.missingRow = false;
      return Response.json([state.current]);
    }
    if (intent === "GET /rest/v1/user_secrets")
      return Response.json([], { headers: { "content-range": "*/0" } });
    if (["GET /rest/v1/user_vault_wraps", "GET /rest/v1/vault_claims"].includes(intent)) return Response.json([]);
    if (intent === "POST /rest/v1/rpc/eco_mark_device_vault_synced") return Response.json(now.toISOString());
    throw new Error("Unexpected request to isolated Center: " + intent);
  }, { preconnect() {} });
  return { state, fetchImpl };
}

async function device(fetchImpl: typeof fetch, id: string, full = false, gitInstructions?: string) {
  const db = new DatabaseSync(":memory:");
  const roles = new MoriSubagentRoleStore(db); roles.initialize();
  const center = new CenterServerStore(db, { secretCodec: { encode: v => v, decode: v => v } });
  center.initialize();
  const enc = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
  center.saveSettings({ enabled: true, supabaseUrl: origin, anonKey: "fixture-anon", deviceId: id,
    deviceSecret: "fixture-device-secret", refreshToken: "fixture-refresh",
    accessToken: [enc({ alg: "HS256", typ: "JWT" }),
      enc({ sub: account, exp: now.getTime() / 1000 + 3600 }), "fixture"].join("."),
    accessTokenExpiresAt: "2032-01-01T01:00:00.000Z" });
  if (full) center.saveVaultKey(await generateVaultKey());
  const ssh = new SshBookmarkStore(db, createLocalSecretCodec());
  ssh.initialize();
  let payloadApplications = 0;
  const hooks: DomainSettingsSyncHooks = {
    collectSettingsPayload: () => ({ ...emptyEcoSyncedSettingsPayload(), sshBookmarks: ssh.getSnapshot().bookmarks,
      ...(gitInstructions && { git: { commitMessageInstructions: gitInstructions } }),
      // Even an adapter with legacy local data cannot send this through the new full writer.
      ...(full ? { agentTemplates: [{ ...legacy, name: "do not send local copy" }] } : {}) }),
    applySettingsPayload: (payload) => {
      payloadApplications++;
      if (payload.sshBookmarks !== undefined) ssh.replaceMetadata({ bookmarks: payload.sshBookmarks });
    },
    collectPlainSecrets: () => [],
    applyPlainSecrets: (_secrets, options) => {
      if (!options?.preserveSsh) for (const bookmark of ssh.list()) ssh.clearPassword(bookmark.id);
    },
    applyDomainPlainSecrets: () => {},
    collectMoriSubagentRoles: () => roles.exportSyncSnapshot(),
    applyMoriSubagentRoles: snapshot => roles.applySyncSnapshot(snapshot),
  };
  const client = new SupabaseCenterDesktopClient({ store: center, eventCenter: new DesktopEventCenter(),
    settingsSyncHooks: hooks, now: () => now, fetch: fetchImpl });
  cleanups.push(() => { client.dispose(); db.close(); });
  return { client, roles, center, ssh, applications: () => payloadApplications };
}

test("the desktop domain migrates legacy text, merges across two devices, and cannot be overwritten by an old client", async () => {
  const { state, fetchImpl } = baseCloud();
  const a = await device(fetchImpl, "909f7d63-4d62-4c93-9320-87e5805b78b0");
  const b = await device(fetchImpl, "d72bc848-adf5-4696-8a16-962595177de8");
  a.roles.importLegacyTemplates([legacy]);
  const modern = a.roles.save(draft);
  a.roles.save({ id: legacy.id, name: legacy.name, description: legacy.description, instructions: "Modern edit" });

  await b.client.syncConfigDomain("agentLibrary", "pull");
  expect(b.roles.list()[0]?.instructions).toBe(legacy.prompt);
  expect(b.roles.localCompatibilityTemplates()).toEqual([]);
  expect(a.roles.localCompatibilityTemplates()).toEqual([legacy]);
  expect(b.applications()).toBe(0);

  const originalLegacyPayload = structuredClone(state.current.payload);
  await a.client.syncConfigDomain("agentLibrary", "push");
  const written = parseMoriSubagentCloudSnapshot(state.roleCatalog?.payload)!;
  expect(written.roles.map(x => x.id)).toEqual([legacy.id, modern.id]);
  expect(JSON.stringify(state.lastPatch)).not.toMatch(/defaultTools|mcpServers|outputContract|private.local-only/);
  expect(state.current.payload).toEqual(originalLegacyPayload);

  // What an old full account writer does: update payload and revision, with no knowledge of the separate V2 catalog.
  state.current = { ...state.current, revision: state.current.revision + 1,
    payload: { ...originalLegacyPayload, agentTemplates: [{ ...legacy, prompt: "newer-looking stale old write",
      updatedAt: "2050-01-01T00:00:00.000Z" }] } };
  await b.client.syncConfigDomain("agentLibrary", "pull");
  expect(b.roles.list().find(x => x.id === legacy.id)?.instructions).toBe("Modern edit");
  b.roles.delete(legacy.id);
  await b.client.syncConfigDomain("agentLibrary", "push");
  await a.client.syncConfigDomain("agentLibrary", "pull");
  expect(a.roles.list().map(x => x.id)).toEqual([modern.id]);
  expect(a.roles.retiredIds()).toEqual([legacy.id]);
  expect(a.roles.localCompatibilityTemplates()).toEqual([legacy]);
  expect(state.other.payload.agentTemplates).toEqual([stranger]);
  expect(state.calls).not.toContain("GET /rest/v1/user_secrets");
  expect(state.calls).not.toContain("GET /rest/v1/user_vault_wraps");
  expect(a.center.getVaultKey()).toBe("");
});

test("explicit empty V2 never imports v1 residue and CAS/unsupported server preserve local roles", async () => {
  const { state, fetchImpl } = baseCloud();
  const a = await device(fetchImpl, "af96df96-4a4f-474e-9117-55cf58aae394");
  state.roleCatalog = { user_id: account, updated_at: now.toISOString(), revision: 1,
    payload: { version: 2, roles: [], retiredIds: [] } };
  await a.client.syncConfigDomain("agentLibrary", "pull");
  expect(a.roles.list()).toEqual([]);
  a.roles.save(draft);
  state.rejectCAS = true;
  await expect(a.client.syncConfigDomain("agentLibrary", "push")).rejects.toThrow(/another device/i);
  expect(state.roleCatalog?.payload).toEqual({ version: 2, roles: [], retiredIds: [] });
  expect(a.roles.list()).toHaveLength(1);
  state.roleTableExists = false;
  await expect(a.client.syncConfigDomain("agentLibrary", "pull")).rejects.toThrow("SubAgents V2");
  expect(a.roles.list()).toHaveLength(1);
});

test("whole account V2 uses the atomic wrapper and leaves old cloud data in the old payload", async () => {
  const { state, fetchImpl } = baseCloud();
  const a = await device(fetchImpl, "971af816-aeb4-486c-9d5a-1d3545fc9ed1", true);
  const newRole = a.roles.save(draft);
  const saved = structuredClone(state.current);
  state.rejectRoleCAS = true;
  await expect(a.client.syncConfig("push")).rejects.toThrow(/another device/i);
  expect(a.roles.list()).toEqual([newRole]);
  expect(state.roleCatalog).toBeNull();

  expect(state.current).toEqual(saved);
  state.rejectRoleCAS = false;
  await a.client.syncConfig("push");
  expect(state.current.payload.agentTemplates).toEqual([legacy]);
  expect(JSON.stringify(state.lastFull)).not.toMatch(/do not send local copy|private.local-only/);
  expect(parseMoriSubagentCloudSnapshot(state.roleCatalog?.payload)?.roles).toHaveLength(2);
  const b = await device(fetchImpl, "516ae4d0-3120-4120-86b1-e00c9b78dd9d", true);
  await b.client.syncConfig("pull");
  expect(b.roles.list().map(r => r.id)).toEqual([legacy.id, newRole.id]);
  expect(b.roles.localCompatibilityTemplates()).toEqual([]);
  expect(b.applications()).toBe(1);
});

test("an empty new account can publish V2 and a second device observes the shared role", async () => {
  const { state, fetchImpl } = baseCloud();
  const a = await device(fetchImpl, "02d4484c-b34a-4597-bf12-302a77d0a01d");
  const b = await device(fetchImpl, "121c34d6-8283-4d9b-a25f-88d08b317825");
  state.missingRow = true;
  expect((await b.client.syncConfigDomain("agentLibrary", "pull")).cloudEmpty).toBe(true);
  const newRole = a.roles.save(draft);
  await a.client.syncConfigDomain("agentLibrary", "push");
  await b.client.syncConfigDomain("agentLibrary", "pull");
  expect(b.roles.list()).toEqual([newRole]);
  expect(state.missingRow).toBe(true);
});

test("a malformed V2 candidate is not a signal to retry v1", () => {
  expect(() => parseMoriSubagentCloudSnapshot({ version: 3, roles: [], retiredIds: [] })).toThrow("版本");
  expect(() => parseMoriSubagentCloudSnapshot({ version: 2, roles: [{ ...draft, id: "legacy.id", updatedAt: now,
    tools: {} }], retiredIds: [] })).toThrow("无效");
  expect(() => parseMoriSubagentCloudSnapshot({ version: 2, roles: [], retiredIds: ["/private/path"] })).toThrow("无效");
});


test("path-shaped legacy IDs remain valid locally but are opaque across devices", () => {
  const role = { ...draft, id: "/private/old/role.json", updatedAt: "2026-12-17T02:01:00.000Z" };
  const local = { roles: [role], retiredIds: [] };
  const outgoing = localMoriSubagentCloudSnapshot(local);
  expect(outgoing.roles[0]?.id).toMatch(/^mori\.opaque-legacy\.[0-9a-f]{64}$/);
  expect(JSON.stringify(outgoing)).not.toContain("/private");
  expect(bindMoriCloudRoleIdsToLocal(outgoing, local).roles).toEqual([role]);
  const deleted = localMoriSubagentCloudSnapshot({ roles: [], retiredIds: [role.id] });
  expect(deleted.retiredIds).toEqual([outgoing.roles[0]?.id!]);
  expect(bindMoriCloudRoleIdsToLocal(deleted, local).retiredIds).toEqual([role.id]);
});

test("role-only bootstrap, a later Git push, and an explicitly empty SSH snapshot stay distinct across full and scoped pulls", async () => {
  const { state, fetchImpl } = baseCloud();
  state.missingRow = true;
  const a = await device(fetchImpl, "db26773b-52c5-4d51-be66-368048a4f411", true);
  const b = await device(fetchImpl, "db26773b-52c5-4d51-be66-368048a4f412", true);
  const local = b.ssh.save({ name: "Only on B", host: "fixture.invalid", port: 22, username: "fixture",
    authType: "password", password: "synthetic-test-password" });
  const assertPreserved = () => {
    expect(b.ssh.getPublic(local.id)?.name).toBe("Only on B");
    expect(b.ssh.getPassword(local.id)).toBe("synthetic-test-password");
  };

  const role = a.roles.save(draft);
  await a.client.syncConfigDomain("agentLibrary", "push");
  expect(state.missingRow).toBe(true);
  expect((await b.client.getSyncStatus()).domains.find(row => row.domain === "sshBookmarks")?.state).toBe("never_synced");
  expect((await b.client.syncConfigDomain("sshBookmarks", "pull")).cloudEmpty).toBe(true);
  expect(await b.client.syncConfig("pull")).toMatchObject({
    settingsPulled: false, subagentRolesPulled: true,
  });
  expect(b.roles.list()).toEqual([role]);
  expect(b.applications()).toBe(0);
  assertPreserved();

  await a.client.syncConfigDomain("git", "push");
  expect(state.current.payload).not.toHaveProperty("sshBookmarks");
  expect((await b.client.syncConfigDomain("sshBookmarks", "pull")).cloudEmpty).toBe(true);
  await b.client.syncConfig("pull");
  expect(b.applications()).toBe(1);
  assertPreserved();

  await a.client.syncConfigDomain("sshBookmarks", "push");
  expect(state.current.payload.sshBookmarks).toEqual([]);
  expect((await b.client.getSyncStatus()).domains.find(row => row.domain === "sshBookmarks")?.state).toBe("dirty");
  expect((await b.client.syncConfigDomain("sshBookmarks", "pull")).settingsPulled).toBe(true);
  expect(b.ssh.list()).toEqual([]);
  expect(b.ssh.getPassword(local.id)).toBeUndefined();
});

test("old servers and invalid role data report a roles-only problem without hiding other settings statuses", async () => {
  const { state, fetchImpl } = baseCloud();
  const a = await device(fetchImpl, "cdfa86a2-e42a-4b18-928f-04982aace852", true);
  state.roleTableExists = false;
  const old = await a.client.getSyncStatus();
  expect(old.domains.find(d => d.domain === "agentLibrary")?.state).toBe("requires_server_update");
  expect(old.domains.find(d => d.domain === "git")?.summary).toBeTruthy();
  expect(old.domains.find(d => d.domain === "sshBookmarks")?.state).toBe("cloud_empty");
  expect(state.calls.filter(call => call === "GET /rest/v1/user_settings")).toHaveLength(1);
  state.roleTableExists = true;
  state.roleCatalog = { user_id: account, updated_at: now.toISOString(), revision: 1, payload: { version: 7 } };
  const invalid = await a.client.getSyncStatus();
  expect(invalid.domains.find(d => d.domain === "agentLibrary")?.state).toBe("invalid_snapshot");
  expect(invalid.domains.filter(d => d.domain !== "agentLibrary")).toEqual(old.domains.filter(d => d.domain !== "agentLibrary"));
  expect(state.calls.some(call => call.startsWith("PATCH /rest/v1/user_settings"))).toBe(false);
  expect(a.applications()).toBe(0);
});

test("role-only reconcile exchanges new roles and tombstones without touching matched settings or secrets", async () => {
  const { state, fetchImpl } = baseCloud();
  state.current.payload = { ...emptyEcoSyncedSettingsPayload(), git: { commitMessageInstructions: "shared" } };
  const ordinary = structuredClone(state.current);
  const a = await device(fetchImpl, "41ba377d-aa48-4b4c-8de8-399d88191040", false, "shared");
  const b = await device(fetchImpl, "41ba377d-aa48-4b4c-8de8-399d88191041", false, "shared");
  const role = a.roles.save(draft);
  expect(await a.client.syncConfig("reconcile")).toMatchObject({ settingsPushed: false, subagentRolesPushed: true });
  expect(await b.client.syncConfig("reconcile")).toMatchObject({
    settingsPulled: false, settingsPushed: false, subagentRolesPulled: true,
  });
  expect(b.roles.list()).toEqual([role]);
  b.roles.delete(role.id);
  expect(await b.client.syncConfig("reconcile")).toMatchObject({ subagentRolesPushed: true });
  const after = state.roleCatalog?.revision;
  expect(await a.client.syncConfig("reconcile")).toMatchObject({ subagentRolesPulled: true });
  expect(a.roles.list()).toEqual([]);
  expect(state.roleCatalog?.revision).toBe(after); // receiving an identical catalog never advances CAS
  expect(parseMoriSubagentCloudSnapshot(state.roleCatalog?.payload)?.retiredIds).toEqual([role.id]);
  expect(state.current).toEqual(ordinary);
  expect(state.calls.filter(call => / (.+\/user_settings|.+\/user_secrets)$/.test(call))
    .every(call => call.startsWith("GET "))).toBe(true);
  expect(a.center.getVaultKey()).toBe("");
  expect(b.center.getVaultKey()).toBe("");
});

test("a normal settings conflict is still surfaced while roles converge independently", async () => {
  const { state, fetchImpl } = baseCloud();
  state.current.payload = { ...emptyEcoSyncedSettingsPayload(), git: { commitMessageInstructions: "server only" } };
  const ordinary = structuredClone(state.current);
  const a = await device(fetchImpl, "41ba377d-aa48-4b4c-8de8-399d88191042", false, "local only");
  const role = a.roles.save(draft);
  expect(await a.client.syncConfig("reconcile")).toMatchObject({
    needsUserChoice: true, settingsPulled: false, settingsPushed: false, subagentRolesPushed: true,
  });
  expect(parseMoriSubagentCloudSnapshot(state.roleCatalog?.payload)?.roles).toEqual([role]);
  expect(state.current).toEqual(ordinary);
});

test("a role-first reconcile has no legacy settings row, and a legacy first write doesn't change its catalog", async () => {
  const { state, fetchImpl } = baseCloud();
  state.missingRow = true;
  const a = await device(fetchImpl, "41ba377d-aa48-4b4c-8de8-399d88191043");
  const role = a.roles.save(draft);
  expect(await a.client.syncConfig("reconcile")).toMatchObject({ settingsPushed: false, subagentRolesPushed: true });
  expect(state.missingRow).toBe(true);
  const snapshot = structuredClone(state.roleCatalog);
  const legacy = await fetchImpl(origin + "/rest/v1/rpc/eco_replace_account_config", {
    method: "POST", body: JSON.stringify({
      p_payload: { ...emptyEcoSyncedSettingsPayload(), git: { commitMessageInstructions: "legacy settings" } },
      p_expected_revision: null, p_secrets: [],
    }),
  });
  expect(legacy.ok).toBe(true);
  expect(state.current.revision).toBe(1);
  expect(isEcoSyncedSettingsPayload(state.current.payload)).toBe(true);
  expect(state.roleCatalog).toEqual(snapshot);
  expect(parseMoriSubagentCloudSnapshot(state.roleCatalog?.payload)?.roles).toEqual([role]);
});

test("an existing empty legacy snapshot never requires a vault unlock just to receive roles", async () => {
  const { state, fetchImpl } = baseCloud();
  state.current.payload = emptyEcoSyncedSettingsPayload();
  const a = await device(fetchImpl, "41ba377d-aa48-4b4c-8de8-399d88191044");
  const b = await device(fetchImpl, "41ba377d-aa48-4b4c-8de8-399d88191045");
  const role = a.roles.save(draft);
  await a.client.syncConfigDomain("agentLibrary", "push");
  expect(await b.client.syncConfig("reconcile")).toMatchObject({
    settingsPulled: false, subagentRolesPulled: true, secretsPulled: 0,
  });
  expect(b.roles.list()).toEqual([role]);
  expect(b.center.getVaultKey()).toBe("");
  expect(state.calls).not.toContain("GET /rest/v1/user_secrets");
});
