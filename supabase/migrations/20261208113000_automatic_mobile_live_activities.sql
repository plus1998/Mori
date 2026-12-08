create table public.mobile_live_activity_settings (
  mobile_device_id uuid primary key references public.devices (id) on delete cascade,
  mobile_session_id uuid not null references auth.sessions (id) on delete cascade,
  start_token text not null,
  device_token text,
  bundle_id text not null check (bundle_id in ('com.plus.ecoding', 'com.plus.ecoding.dev')),
  environment text not null check (environment in ('development', 'production')),
  language text not null check (language in ('zh', 'en')),
  notify_completion boolean not null default false,
  show_title boolean not null default false
);

alter table public.mobile_live_activity_settings enable row level security;
revoke all on public.mobile_live_activity_settings from public, anon, authenticated;
grant select, insert, update, delete on public.mobile_live_activity_settings to service_role;

alter table public.mobile_live_activities
  alter column activity_token drop not null,
  add column mobile_device_id uuid unique references public.mobile_live_activity_settings (mobile_device_id) on delete cascade,
  add column upload_key_hash text unique,
  add column start_deadline timestamptz;
