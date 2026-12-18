insert into storage.buckets (id,name,public) values ('file-shares','file-shares',false);

create table public.file_shares (
  id uuid primary key,
  owner_id uuid not null,
  digest text not null unique check (digest ~ '^[0-9a-f]{64}$'),
  name text not null,
  size bigint not null check (size >= 0),
  password_hash text,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours',
  revoked_at timestamptz,
  attempts integer not null default 0,
  window_start timestamptz not null default now()
);
create index file_shares_expiry on public.file_shares(expires_at);
alter table public.file_shares enable row level security;
revoke all on public.file_shares from public, anon, authenticated;
grant all on public.file_shares to service_role;

create function public.may_upload_share(object_name text) returns boolean
language sql security definer set search_path = '' stable as $$
  select exists(select 1 from public.file_shares
    where owner_id=auth.uid() and owner_id::text || '/' || id::text = object_name
    and revoked_at is null and published_at is null and expires_at > now());
$$;
revoke all on function public.may_upload_share(text) from public;
grant execute on function public.may_upload_share(text) to authenticated;
create policy "upload pending file share" on storage.objects for insert to authenticated
  with check (bucket_id='file-shares' and public.may_upload_share(name));

create function public.file_share_attempt(share_id uuid) returns boolean
language sql set search_path = '' as $$
  update public.file_shares set
    attempts=case when window_start < now()-interval '1 minute' then 1 else attempts+1 end,
    window_start=case when window_start < now()-interval '1 minute' then now() else window_start end
  where id=share_id and revoked_at is null and expires_at>now()
    and (attempts<8 or window_start<now()-interval '1 minute')
  returning true;
$$;
revoke all on function public.file_share_attempt(uuid) from public,anon,authenticated;
grant execute on function public.file_share_attempt(uuid) to service_role;

-- An account deletion must also invalidate links before the next object sweep.
create function public.expire_deleted_user_file_shares() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.file_shares set expires_at=now(), revoked_at=now() where owner_id=old.id;
  return old;
end;
$$;
revoke all on function public.expire_deleted_user_file_shares() from public;
create trigger expire_deleted_user_file_shares after delete on auth.users
  for each row execute function public.expire_deleted_user_file_shares();

-- The worker uses only the server-configured API URL. It needs no secret and
-- can delete only rows whose expiry has elapsed. Hosts without these extensions
-- must schedule POST /functions/v1/file-share/cleanup externally.
create function public.schedule_file_share_cleanup(api_base text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  command_text text;
begin
  if not exists(select 1 from pg_catalog.pg_extension where extname='pg_cron')
     or not exists(select 1 from pg_catalog.pg_extension where extname='pg_net') then
    return false;
  end if;
  if api_base is null or api_base !~ '^https?://[^[:space:]]+$' then
    raise exception 'invalid server API base';
  end if;
  command_text := format('select net.http_post(url := %L, body := %L::jsonb, timeout_milliseconds := 30000)',
    rtrim(api_base,'/') || '/functions/v1/file-share/cleanup', '{}');
  if not exists(select 1 from cron.job where jobname='mori-file-share-cleanup' and active and command=command_text) then
    perform cron.schedule('mori-file-share-cleanup','*/15 * * * *',command_text);
  end if;
  return true;
end;
$$;
revoke all on function public.schedule_file_share_cleanup(text) from public,anon,authenticated;
grant execute on function public.schedule_file_share_cleanup(text) to service_role;
