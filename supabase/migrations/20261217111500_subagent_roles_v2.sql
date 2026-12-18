-- Keep SubAgents role definitions independent from the legacy settings envelope.
-- Existing clients can continue to replace payload and encrypted secrets without
-- overwriting a role definition written by a newer client.
alter table public.user_settings add column subagent_roles_v2 jsonb;

create function public.eco_valid_subagent_roles_v2(snapshot jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(snapshot) is distinct from 'object'
     or octet_length(snapshot::text) > 5242880
     or (snapshot - array['version', 'roles', 'retiredIds']::text[]) <> '{}'::jsonb
     or (snapshot -> 'version') is distinct from '2'::jsonb
     or jsonb_typeof(snapshot -> 'roles') is distinct from 'array'
     or jsonb_typeof(snapshot -> 'retiredIds') is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(snapshot -> 'roles') > 2000
     or jsonb_array_length(snapshot -> 'retiredIds') > 2000 then
    return false;
  end if;
  return not exists (
    select 1
    from jsonb_array_elements(snapshot -> 'roles') as r(value)
    where case
      when jsonb_typeof(r.value) <> 'object' then true
      else (r.value - array['id', 'name', 'description', 'instructions', 'updatedAt']::text[]) <> '{}'::jsonb
        or jsonb_typeof(r.value -> 'id') is distinct from 'string'
        or jsonb_typeof(r.value -> 'name') is distinct from 'string'
        or jsonb_typeof(r.value -> 'description') is distinct from 'string'
        or jsonb_typeof(r.value -> 'instructions') is distinct from 'string'
        or jsonb_typeof(r.value -> 'updatedAt') is distinct from 'string'
      end
  ) and not exists (
    select 1
    from jsonb_array_elements(snapshot -> 'retiredIds') as r(value)
    where jsonb_typeof(r.value) <> 'string'
  );
end;
$$;

alter table public.user_settings
  add constraint user_settings_subagent_roles_v2_snapshot
  check (subagent_roles_v2 is null or public.eco_valid_subagent_roles_v2(subagent_roles_v2));

create function public.eco_replace_account_config_with_subagent_roles(
  p_payload jsonb,
  p_expected_revision bigint,
  p_secrets jsonb,
  p_subagent_roles_v2 jsonb
)
returns table (
  user_id uuid,
  payload jsonb,
  updated_at timestamptz,
  revision bigint
)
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
  if account_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if (select public.eco_current_device_id()) is null then
    raise exception 'Current session is not authorized for an active Eco device.' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Settings payload must be a JSON object.' using errcode = '22023';
  end if;

  -- Read the previous value under the same locks, in the same order as the
  -- original RPC. Preserve compatibility data in place without letting the
  -- caller send locally collected legacy templates back to the account.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text, 0));
  select us.payload -> 'agentTemplates' into legacy_templates
  from public.user_settings as us
  where us.user_id = account_id
  for update;
  settings_payload := p_payload - 'agentTemplates';
  if legacy_templates is not null then
    settings_payload := settings_payload || jsonb_build_object('agentTemplates', legacy_templates);
  end if;

  -- The existing atomic RPC checks the authenticated account, active device,
  -- expected revision and holds that account's settings row lock until commit.
  select r.user_id, r.payload, r.updated_at, r.revision into strict saved
  from public.eco_replace_account_config(settings_payload, p_expected_revision, p_secrets) as r;

  -- Both SQL and JSON null are compatibility no-ops, not an instruction to clear
  -- roles. Explicit empty sets must carry a valid v2 envelope.
  if p_subagent_roles_v2 is not null and p_subagent_roles_v2 <> 'null'::jsonb then
    update public.user_settings as us
    set subagent_roles_v2 = p_subagent_roles_v2
    where us.user_id = account_id and us.user_id = saved.user_id
      and us.revision = saved.revision;
    if not found then
      raise exception 'Settings update not authorized for current device.' using errcode = '42501';
    end if;
  end if;

  return query select saved.user_id, saved.payload, saved.updated_at, saved.revision;
end;
$$;

revoke all on function public.eco_replace_account_config_with_subagent_roles(jsonb, bigint, jsonb, jsonb)
  from public;
grant execute on function public.eco_replace_account_config_with_subagent_roles(jsonb, bigint, jsonb, jsonb)
  to authenticated;
