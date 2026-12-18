// In-memory PostgreSQL; never connects to a Supabase service or an existing database.
import { PGlite } from "npm:@electric-sql/pglite@0.5.16";

const migration = await Deno.readTextFile(
  new URL(
    "../migrations/20261217111500_subagent_roles_v2.sql",
    import.meta.url,
  ),
);
const legacy = await Deno.readTextFile(
  new URL(
    "../migrations/20260921190000_enforce_device_sessions_v2_only.sql",
    import.meta.url,
  ),
);
const rpcStart = legacy.indexOf(
  "create or replace function public.eco_replace_account_config(",
);
const rpcEnd = legacy.indexOf(
  'drop policy if exists "vault_claims_insert_own_requester"',
  rpcStart,
);
const rlsStart = legacy.indexOf(
  'drop policy if exists "user_settings_select_own"',
);
const rlsEnd = legacy.indexOf(
  "create or replace function public.eco_replace_account_config(",
);
const alice = "10000000-0000-4000-8000-000000000001";
const bob = "10000000-0000-4000-8000-000000000002";
const roles = {
  version: 2,
  roles: [{
    id: "mori-role-review",
    name: "Review",
    description: "Review changes",
    instructions: "Report findings",
    updatedAt: "2026-12-17T00:00:00.000Z",
  }],
  retiredIds: [],
};

function assert(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}

async function prepareRoleDatabase() {
  assert(
    rpcStart >= 0 && rpcEnd > rpcStart && rlsStart >= 0 && rlsEnd > rlsStart,
    "legacy SQL sections missing",
  );
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      insert into auth.users (id) values ('${alice}'), ('${bob}');
      grant usage on schema auth to authenticated, anon;
      create function auth.uid() returns uuid stable language sql as
        $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      create function public.eco_current_device_id() returns uuid stable language sql as
        $$ select nullif(current_setting('test.device', true), '')::uuid $$;
      create table public.user_settings (
        user_id uuid primary key, payload jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now(), revision bigint not null default 1
      );
      create table public.user_secrets (
        user_id uuid not null, secret_kind text not null, secret_key text not null, ciphertext text not null,
        nonce text not null, key_version int not null, updated_at timestamptz not null,
        unique (user_id, secret_kind, secret_key)
      );
      alter table public.user_settings enable row level security;
      alter table public.user_secrets enable row level security;
      grant select, insert, update on public.user_settings to authenticated;
      grant select on public.user_secrets to authenticated;
    `);
    await db.exec(legacy.slice(rlsStart, rlsEnd));
    await db.exec(legacy.slice(rpcStart, rpcEnd));
    await db.exec(migration);
  } catch (error) {
    await db.close();
    throw error;
  }
  return db;
}

async function setIdentity(
  db: PGlite,
  uid: string,
  authorized = true,
  role: "authenticated" | "anon" = "authenticated",
) {
  await db.exec(`reset role; set role ${role}`);
  await db.query(
    "select set_config('test.uid', $1, false), set_config('test.device', $2, false)",
    [uid, authorized ? uid : ""],
  );
}

async function denied(status: string, work: () => Promise<unknown>) {
  let observed = "";
  try {
    await work();
  } catch (error) {
    observed = String((error as { code?: string }).code);
  }
  assert(
    observed === status,
    `expected ${status}, got ${observed || "success"}`,
  );
}

Deno.test("preview role snapshots preserve legacy interoperability, auth and atomic CAS", async () => {
  const db = await prepareRoleDatabase();
  try {
    const identity = (
      uid: string,
      authorized = true,
      role: "authenticated" | "anon" = "authenticated",
    ) => setIdentity(db, uid, authorized, role);
    const rpc = (
      revision: number | null,
      snapshot: unknown = roles,
      legacyMode = false,
    ) =>
      db.query<{ revision: number }>(
        legacyMode
          ? "select * from public.eco_replace_account_config($1::jsonb, $2, $3::jsonb)"
          : "select * from public.eco_replace_account_config_with_subagent_roles($1::jsonb, $2, $3::jsonb, $4::jsonb)",
        [
          JSON.stringify({
            oldField: !legacyMode,
            agentTemplates: legacyMode
              ? { olderClient: true }
              : { forged: true },
          }),
          revision,
          JSON.stringify(
            revision === null ? [] : [{
              secret_kind: "provider",
              secret_key: "fixture",
              ciphertext: "synthetic-only",
              nonce: "synthetic-only",
              key_version: 1,
            }],
          ),
          ...(!legacyMode ? [JSON.stringify(snapshot)] : []),
        ],
      );
    const read = async () =>
      (await db.query<
        {
          subagent_roles_v2: typeof roles | null;
          revision: number;
          payload: Record<string, unknown>;
        }
      >(
        "select subagent_roles_v2, revision, payload from public.user_settings",
      )).rows;
    await identity(alice);
    assert(
      Number((await rpc(null)).rows[0]?.revision) === 1,
      "initial RPC writes revision one",
    );
    assert(
      (await read())[0]?.subagent_roles_v2?.roles[0]?.id === roles.roles[0]!.id,
      "roles written",
    );
    assert(
      !("agentTemplates" in (await read())[0]!.payload),
      "new full RPC cannot upload local legacy templates",
    );
    await rpc(1, null, true);
    assert(
      (await read())[0]?.subagent_roles_v2?.roles.length === 1,
      "old RPC must preserve new column",
    );
    await db.exec(
      `update public.user_settings set payload = payload || '{"fromLegacyPartial":true}', revision = 3 where revision = 2`,
    );
    assert(
      (await read())[0]?.subagent_roles_v2?.roles.length === 1,
      "old partial update must preserve new column",
    );
    await rpc(3, null);
    assert(
      (await read())[0]?.subagent_roles_v2?.roles.length === 1,
      "new RPC null must preserve new column",
    );
    assert(
      JSON.stringify((await read())[0]?.payload.agentTemplates) ===
        '{"olderClient":true}',
      "new full RPC preserves older cloud templates",
    );
    await denied(
      "PT409",
      () => rpc(3, { version: 2, roles: [], retiredIds: [] }),
    );
    await denied("23514", () => rpc(4, { ...roles, localPath: "/synthetic" }));
    await denied(
      "23514",
      () =>
        rpc(4, {
          ...roles,
          roles: [{ ...roles.roles[0], endpoint: "synthetic" }],
        }),
    );
    await denied("23514", () => rpc(4, { ...roles, roles: [1] }));
    await denied(
      "23514",
      () =>
        db.exec(
          `update public.user_settings set subagent_roles_v2 = '{"version":1}'`,
        ),
    );
    assert(
      Number((await read())[0]?.revision) === 4,
      "errors must roll back the whole settings revision",
    );
    await denied("23514", () =>
      db.query(
        "select * from public.eco_replace_account_config_with_subagent_roles($1, 4, '[]'::jsonb, $2)",
        [
          JSON.stringify({ shouldRollback: true }),
          JSON.stringify({ ...roles, retiredIds: [1] }),
        ],
      ));
    assert(
      (await db.query(
        "select 1 from public.user_secrets where secret_key = 'fixture'",
      )).rows.length === 1,
      "invalid SubAgents payload must roll back the encrypted snapshot replacement",
    );
    await denied(
      "23514",
      () =>
        rpc(4, {
          ...roles,
          retiredIds: Array.from({ length: 2001 }, (_, i) => `role-${i}`),
        }),
    );
    await denied(
      "23514",
      () =>
        rpc(4, {
          ...roles,
          roles: [{ ...roles.roles[0], instructions: "x".repeat(5242881) }],
        }),
    );
    await identity(bob);
    assert(
      (await read()).length === 0,
      "other account must not see Alice roles",
    );
    await rpc(null);
    await identity(alice, false);
    assert((await read()).length === 0, "identity alone does not allow read");
    await denied("42501", () => rpc(4));
    await identity(alice, true, "anon");
    await denied("42501", () => rpc(4));
    await identity(alice);
    await rpc(4, { version: 2, roles: [], retiredIds: [roles.roles[0]!.id] });
    const cleared = (await read())[0];
    assert(
      Number(cleared?.revision) === 5 &&
        cleared?.subagent_roles_v2?.roles.length === 0,
      "explicit empty roles sync",
    );
    await identity(bob);
    assert(
      (await read())[0]?.subagent_roles_v2?.roles.length === 1,
      "Alice cannot change Bob roles",
    );
  } finally {
    await db.close();
  }
});

const roleCatalogMigration = await Deno.readTextFile(
  new URL(
    "../migrations/20261217113000_separate_subagent_role_catalog.sql",
    import.meta.url,
  ),
);

Deno.test("role catalog migration preserves preview data and leaves legacy first and later writes independent", async () => {
  const db = await prepareRoleDatabase();
  try {
    await db.query(
      `insert into public.user_settings (user_id, payload, subagent_roles_v2)
      values ($1, '{"moriSubagentRolesOnly":true}', $3),
             ($2, '{"version":1,"providers":[],"git":{"commitMessageInstructions":"keep"}}', $3)`,
      [alice, bob, JSON.stringify(roles)],
    );
    await db.exec(roleCatalogMigration);
    const oldRead = () =>
      db.query<{ payload: Record<string, unknown>; revision: number }>(
        "select user_id,payload,updated_at,revision from public.user_settings",
      );
    const readRoles = () =>
      db.query<{ payload: typeof roles; revision: number }>(
        "select user_id,payload,updated_at,revision from public.user_subagent_roles_v2",
      );
    const newFull = (
      settingsRevision: number,
      roleRevision: number,
      roleSnapshot: unknown = roles,
    ) =>
      db.query(
        "select * from public.eco_replace_account_config_with_role_catalog($1,$2,$3,$4,$5)",
        [
          JSON.stringify({
            version: 1,
            providers: [],
            agentTemplates: { forged: true },
          }),
          settingsRevision,
          "[]",
          JSON.stringify(roleSnapshot),
          roleRevision,
        ],
      );

    await setIdentity(db, bob);
    assert(
      (await oldRead()).rows[0]?.payload.git != null,
      "migration preserves real settings",
    );
    assert(
      (await readRoles()).rows[0]?.payload.roles.length === 1,
      "migration copies real role catalogs",
    );
    await setIdentity(db, alice);
    assert(
      (await oldRead()).rows.length === 0,
      "migration removes only the exact preview sentinel",
    );
    assert(
      (await readRoles()).rows[0]?.payload.roles.length === 1,
      "sentinel owner keeps migrated roles",
    );
    const legacyPayload = {
      version: 1,
      providers: [],
      agentTemplates: { olderClient: true },
    };
    const secret = {
      secret_kind: "provider",
      secret_key: "fixture",
      ciphertext: "synthetic",
      nonce: "synthetic",
      key_version: 1,
    };
    // A stable client can initialize and then push again even after roles exist.
    await db.query(
      "select * from public.eco_replace_account_config($1,null,'[]'::jsonb)",
      [JSON.stringify(legacyPayload)],
    );
    await db.query("select * from public.eco_replace_account_config($1,1,$2)", [
      JSON.stringify(legacyPayload),
      JSON.stringify([secret]),
    ]);
    await db.exec(
      "update public.user_settings set payload=payload || '{\"git\":{}}', revision=3 where revision=2",
    );
    assert(
      Number((await oldRead()).rows[0]?.revision) === 3,
      "legacy Git patch works",
    );
    assert(
      Number((await readRoles()).rows[0]?.revision) === 1,
      "legacy writes never move the role revision",
    );

    const tombstone = {
      version: 2,
      roles: [],
      retiredIds: [roles.roles[0]!.id],
    };
    await db.query(
      "update public.user_subagent_roles_v2 set payload=$1, revision=2 where revision=1",
      [JSON.stringify(tombstone)],
    );
    assert(
      Number((await oldRead()).rows[0]?.revision) === 3,
      "scoped role writes never move the legacy revision",
    );
    await denied("40001", () => newFull(3, 1));
    await denied("PT409", () => newFull(2, 2));
    await denied("22023", () => newFull(3, 2, { version: 7 }));
    assert(
      Number((await oldRead()).rows[0]?.revision) === 3,
      "either CAS failure rolls back legacy settings",
    );
    assert(
      (await db.query(
        "select 1 from public.user_secrets where secret_key='fixture'",
      )).rows.length === 1,
      "role CAS failure also rolls back encrypted-secret replacement",
    );
    await newFull(3, 2, tombstone);
    assert(
      JSON.stringify((await oldRead()).rows[0]?.payload.agentTemplates) ===
        '{"olderClient":true}',
      "new full push preserves the legacy catalog",
    );
    assert(
      (await readRoles()).rows[0]?.payload.retiredIds.length === 1,
      "valid role tombstone committed",
    );

    // The v2 table is independently isolated, including direct row APIs.
    const other = await db.query(
      "select user_id from public.user_subagent_roles_v2 where user_id=$1",
      [bob],
    );
    assert(other.rows.length === 0, "only the current account can read its roles");
    const otherWrite = await db.query(
      "update public.user_subagent_roles_v2 set revision=revision+1 where user_id=$1 returning user_id",
      [bob],
    );
    assert(otherWrite.rows.length === 0, "only the current account can update its roles");
    await setIdentity(db, bob);
    assert(Number((await readRoles()).rows[0]?.revision) === 1, "Bob's catalog was not modified");
    await setIdentity(db, alice, false);
    assert(
      (await readRoles()).rows.length === 0,
      "inactive device cannot read the catalog",
    );
    await denied("42501", () => newFull(4, 3));
    await setIdentity(db, alice, true, "anon");
    await denied("42501", readRoles);
  } finally {
    await db.close();
  }
});
