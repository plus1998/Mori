create table public.mobile_live_activities (
  binding_id uuid primary key references public.device_bindings (id) on delete cascade,
  mobile_session_id uuid not null references auth.sessions (id) on delete cascade,
  activity_id text not null,
  thread_id text not null,
  activity_token text not null,
  device_token text,
  bundle_id text not null check (bundle_id in ('com.plus.ecoding', 'com.plus.ecoding.dev')),
  environment text not null check (environment in ('development', 'production')),
  language text not null check (language in ('zh', 'en')),
  notify_completion boolean not null default false,
  phase text not null check (phase in ('running', 'waiting', 'completed', 'interrupted')),
  pending_id text,
  last_alert_id text,
  sent_at timestamptz,
  expires_at timestamptz not null default (now() + interval '8 hours')
);

create index mobile_live_activities_session_idx on public.mobile_live_activities (mobile_session_id);

alter table public.mobile_live_activities enable row level security;
revoke all on public.mobile_live_activities from public, anon, authenticated;
grant select, insert, update, delete on public.mobile_live_activities to service_role;

-- Revoking a binding also revokes the push registration.
create function public.remove_revoked_live_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mobile_live_activities where binding_id = new.id;
  return new;
end;
$$;

revoke all on function public.remove_revoked_live_activity() from public;
create trigger remove_revoked_live_activity
after update of revoked_at on public.device_bindings
for each row when (new.revoked_at is not null)
execute function public.remove_revoked_live_activity();
