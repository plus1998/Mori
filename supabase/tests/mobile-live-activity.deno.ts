import { PGlite } from "npm:@electric-sql/pglite@0.5.16";

Deno.test("push registrations are private and revoked with their binding", async () => {
  const db = new PGlite();
  const binding = "00000000-0000-4000-8000-000000000001";
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.sessions (id uuid primary key);
      insert into auth.sessions values ('${binding}');
      create table public.device_bindings (id uuid primary key, revoked_at timestamptz);
      grant update on public.device_bindings to authenticated;
      insert into public.device_bindings values ('${binding}', null);
    `);
    await db.exec(
      await Deno.readTextFile(
        new URL(
          "../migrations/20261208110000_mobile_live_activities.sql",
          import.meta.url,
        ),
      ),
    );
    await db.exec(`
      set role service_role;
      insert into public.mobile_live_activities
        (binding_id, mobile_session_id, activity_id, thread_id, activity_token, bundle_id, environment, language, phase)
        values ('${binding}', '${binding}', 'activity', 'thr_test', 'token', 'com.plus.ecoding', 'production', 'en', 'running');
      reset role;
      set role authenticated;
    `);

    try {
      await db.query(
        "select activity_token from public.mobile_live_activities",
      );
      throw new Error("The client role could read a push token.");
    } catch (error) {
      if ((error as { code?: string }).code !== "42501") throw error;
    }

    await db.exec(`
      update public.device_bindings set revoked_at = now();
      reset role;
      set role service_role;
    `);
    const result = await db.query(
      "select activity_id from public.mobile_live_activities",
    );
    if (result.rows.length !== 0) {
      throw new Error("Revoking the binding left a push registration.");
    }
  } finally {
    await db.close();
  }
});

Deno.test("a phone can reserve only one remote activity across paired desktops", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.sessions (id uuid primary key);
      create table public.devices (id uuid primary key);
      create table public.device_bindings (id uuid primary key, revoked_at timestamptz);
      insert into auth.sessions values ('00000000-0000-4000-8000-000000000001');
      insert into public.devices values ('00000000-0000-4000-8000-000000000001');
      insert into public.device_bindings values
        ('00000000-0000-4000-8000-000000000001', null),
        ('00000000-0000-4000-8000-000000000002', null);
    `);
    for (
      const file of [
        "20261208110000_mobile_live_activities.sql",
        "20261208113000_automatic_mobile_live_activities.sql",
      ]
    ) {
      await db.exec(
        await Deno.readTextFile(
          new URL("../migrations/" + file, import.meta.url),
        ),
      );
    }
    const mobile = "00000000-0000-4000-8000-000000000001";
    const secondBinding = "00000000-0000-4000-8000-000000000002";
    await db.query(
      `
      insert into mobile_live_activity_settings
        (mobile_device_id, mobile_session_id, start_token, bundle_id, environment, language)
      values ($1, $1, 'start_token', 'com.plus.ecoding', 'production', 'en')`,
      [mobile],
    );
    const reserve = (binding: string) =>
      db.query(
        `
      insert into mobile_live_activities
        (binding_id, mobile_device_id, mobile_session_id, activity_id, thread_id, bundle_id, environment, language, phase)
      values ($1, $2, $2, 'activity', 'thread', 'com.plus.ecoding', 'production', 'en', 'running')`,
        [binding, mobile],
      );

    await reserve(mobile);
    try {
      await reserve(secondBinding);
      throw new Error(
        "A second desktop reserved a Live Activity on the same phone.",
      );
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
    }

    await db.query(
      "delete from mobile_live_activity_settings where mobile_device_id = $1",
      [mobile],
    );
    const registrations = await db.query(
      "select activity_id from mobile_live_activities",
    );
    if (registrations.rows.length) {
      throw new Error("Disabling tracking left an active reservation.");
    }
  } finally {
    await db.close();
  }
});
