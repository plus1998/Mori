-- Role-only writes must not create or advance a legacy user_settings row.
-- Move preview data first so accounts that already wrote an exact role-only
-- placeholder can be used by old settings clients again.
create table public.user_subagent_roles_v2 (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null check (public.eco_valid_subagent_roles_v2(payload)),
  updated_at timestamptz not null default now(),
  revision bigint not null default 1 check (revision > 0)
);

alter table public.user_subagent_roles_v2 enable row level security;
revoke all on public.user_subagent_roles_v2 from public, anon, authenticated;
grant select, insert, update on public.user_subagent_roles_v2 to authenticated;

create policy user_subagent_roles_v2_select_own
  on public.user_subagent_roles_v2 for select to authenticated
  using (user_id = (select auth.uid()) and (select public.eco_current_device_id()) is not null);
create policy user_subagent_roles_v2_insert_own
  on public.user_subagent_roles_v2 for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.eco_current_device_id()) is not null);
create policy user_subagent_roles_v2_update_own
  on public.user_subagent_roles_v2 for update to authenticated
  using (user_id = (select auth.uid()) and (select public.eco_current_device_id()) is not null)
  with check (user_id = (select auth.uid()) and (select public.eco_current_device_id()) is not null);

insert into public.user_subagent_roles_v2 (user_id, payload, updated_at)
select user_id, subagent_roles_v2, updated_at
from public.user_settings
where subagent_roles_v2 is not null;

delete from public.user_settings as old
where old.payload = '{"moriSubagentRolesOnly": true}'::jsonb
  and exists (
    select 1 from public.user_subagent_roles_v2 as moved
    where moved.user_id = old.user_id and moved.payload = old.subagent_roles_v2
  );

-- A whole-account push still commits settings, encrypted secrets and roles
-- atomically. The two revisions are independent; a conflict on either rolls
-- everything back. Scoped role writes never take the legacy settings lock.
create function public.eco_replace_account_config_with_role_catalog(
  p_payload jsonb,
  p_expected_revision bigint,
  p_secrets jsonb,
  p_subagent_roles_v2 jsonb,
  p_expected_role_revision bigint
)
returns table (user_id uuid, payload jsonb, updated_at timestamptz, revision bigint)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved record;
  account_id uuid := auth.uid();
  legacy_templates jsonb;
  settings_payload jsonb;
begin
  if account_id is null or (select public.eco_current_device_id()) is null then
    raise exception 'Current session is not authorized for an active Eco device.' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Settings payload must be a JSON object.' using errcode = '22023';
  end if;
  if p_subagent_roles_v2 is null or not public.eco_valid_subagent_roles_v2(p_subagent_roles_v2) then
    raise exception 'SubAgents role catalog is invalid.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text, 0));
  select us.payload -> 'agentTemplates' into legacy_templates
  from public.user_settings as us
  where us.user_id = account_id
  for update;
  settings_payload := p_payload - 'agentTemplates';
  if legacy_templates is not null then
    settings_payload := settings_payload || jsonb_build_object('agentTemplates', legacy_templates);
  end if;

  select r.user_id, r.payload, r.updated_at, r.revision into strict saved
  from public.eco_replace_account_config(settings_payload, p_expected_revision, p_secrets) as r;

  if p_expected_role_revision is null then
    insert into public.user_subagent_roles_v2 (user_id, payload)
    values (account_id, p_subagent_roles_v2)
    on conflict on constraint user_subagent_roles_v2_pkey do nothing;
  else
    update public.user_subagent_roles_v2 as catalog
    set payload = p_subagent_roles_v2, revision = catalog.revision + 1, updated_at = now()
    where catalog.user_id = account_id and catalog.revision = p_expected_role_revision;
  end if;
  if not found then
    raise exception 'settings_sync_conflict: SubAgents roles changed on another device.' using errcode = '40001';
  end if;

  return query select saved.user_id, saved.payload, saved.updated_at, saved.revision;
end;
$$;

revoke all on function public.eco_replace_account_config_with_role_catalog(jsonb, bigint, jsonb, jsonb, bigint)
  from public;
grant execute on function public.eco_replace_account_config_with_role_catalog(jsonb, bigint, jsonb, jsonb, bigint)
  to authenticated;

-- Preview role writers fail closed rather than reintroducing a placeholder.
-- The stable, pre-SubAgents settings endpoint is unchanged.
drop function public.eco_replace_account_config_with_subagent_roles(jsonb, bigint, jsonb, jsonb);
alter table public.user_settings drop column subagent_roles_v2;
