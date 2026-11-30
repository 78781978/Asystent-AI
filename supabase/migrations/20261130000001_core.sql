-- VERO LifeOS — migracja 0001: rdzeń (tożsamość, workspaces, zgody, urządzenia)
-- Zasady: UUID, owner/workspace, created_at/updated_at, RLS na każdej tabeli użytkownika.
-- Zapisy systemowe (przebiegi agentów, audyt, kolejka) wykonuje wyłącznie backend.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------------
-- Funkcje pomocnicze
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Profile i preferencje
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 120),
  locale text not null default 'pl-PL',
  timezone text not null default 'Europe/Warsaw',
  currency text not null default 'PLN',
  age_confirmed_at timestamptz,
  onboarding_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.assistant_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null default 'VERO' check (char_length(name) between 1 and 40),
  voice_id text,
  language text not null default 'pl',
  speech_rate numeric(3,2) not null default 1.00 check (speech_rate between 0.7 and 1.2),
  address_form text not null default 'ty' check (address_form in ('ty','pan_pani','imie')),
  response_length text not null default 'short' check (response_length in ('short','medium','long')),
  formality text not null default 'neutral' check (formality in ('casual','neutral','formal')),
  persona text not null default 'secretary' check (persona in ('secretary','manager','friendly','advisor','focus')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  autonomy_level smallint not null default 2 check (autonomy_level between 1 and 5),
  memory_enabled boolean not null default true,
  memory_disabled_categories text[] not null default '{}',
  transcript_retention_days integer not null default 30 check (transcript_retention_days between 0 and 3650),
  store_raw_audio boolean not null default false,
  quiet_hours_start time,
  quiet_hours_end time,
  default_morning_time time not null default '09:00',
  lock_screen_previews boolean not null default false,
  stats_enabled boolean not null default true,
  demo_mode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- STOP ALL AGENTS: stan sprawdzany przed KAŻDYM krokiem w backendzie.
create table public.agent_controls (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stopped boolean not null default false,
  stopped_at timestamptz,
  resumed_at timestamptz,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Workspaces
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null default 'personal' check (kind in ('personal','business')),
  is_demo boolean not null default false,
  timezone text not null default 'Europe/Warsaw',
  currency text not null default 'PLN',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workspaces_owner_idx on public.workspaces(owner_id);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','member','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members(user_id);

create or replace function private.is_workspace_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid()
  );
$$;

create or replace function private.workspace_role(ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.workspace_members m
  where m.workspace_id = ws and m.user_id = auth.uid();
$$;

create or replace function private.can_write_workspace(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.workspace_role(ws) in ('owner','admin','member'), false);
$$;

-- Polityki RLS wywołują helpery jako rola authenticated.
grant usage on schema private to authenticated;
revoke execute on all functions in schema private from public;
grant execute on function private.is_workspace_member(uuid), private.workspace_role(uuid),
  private.can_write_workspace(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Urządzenia i zgody
-- ---------------------------------------------------------------------------
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios','android','web')),
  push_token text,
  push_provider text check (push_provider in ('expo','apns','fcm')),
  os_version text,
  app_version text,
  notifications_permission text not null default 'undetermined'
    check (notifications_permission in ('granted','denied','undetermined')),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index devices_push_token_uniq on public.devices(push_token) where push_token is not null and revoked_at is null;
create index devices_user_idx on public.devices(user_id);

create table public.consent_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  consent_type text not null check (consent_type in (
    'terms','privacy_policy','ai_disclosure','age_18_plus','memory','microphone',
    'notifications','location','documents','external_services','sensitive_memory','marketing')),
  granted boolean not null,
  document_version text not null default '2026-11',
  scope jsonb not null default '{}'::jsonb,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  expires_at timestamptz
);
create index consent_records_user_idx on public.consent_records(user_id, consent_type, granted_at desc);

-- ---------------------------------------------------------------------------
-- Rejestracja: profil, preferencje, prywatny workspace
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ws_id uuid;
begin
  insert into public.profiles(id, display_name)
    values (new.id, nullif(new.raw_user_meta_data->>'display_name',''));
  insert into public.assistant_profiles(user_id) values (new.id);
  insert into public.user_preferences(user_id) values (new.id);
  insert into public.agent_controls(user_id) values (new.id);
  insert into public.workspaces(owner_id, name, kind) values (new.id, 'Prywatne', 'personal')
    returning id into ws_id; -- członkostwo 'owner' dodaje trigger on_workspace_created
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Workspace utworzony przez użytkownika automatycznie dodaje go jako właściciela.
create or replace function private.handle_new_workspace() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_members(workspace_id, user_id, role)
    values (new.id, new.owner_id, 'owner')
    on conflict do nothing;
  return new;
end $$;
create trigger on_workspace_created after insert on public.workspaces
  for each row execute function private.handle_new_workspace();

create trigger profiles_touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger assistant_profiles_touch before update on public.assistant_profiles for each row execute function private.touch_updated_at();
create trigger user_preferences_touch before update on public.user_preferences for each row execute function private.touch_updated_at();
create trigger workspaces_touch before update on public.workspaces for each row execute function private.touch_updated_at();
create trigger devices_touch before update on public.devices for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.assistant_profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.agent_controls enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.devices enable row level security;
alter table public.consent_records enable row level security;

create policy profiles_self on public.profiles for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy assistant_profiles_self on public.assistant_profiles for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy user_preferences_self on public.user_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- agent_controls: tylko odczyt dla klienta; zmiany przez API (STOP ALL / resume).
create policy agent_controls_read on public.agent_controls for select to authenticated
  using (user_id = auth.uid());

create policy workspaces_read on public.workspaces for select to authenticated
  using (private.is_workspace_member(id));
create policy workspaces_insert on public.workspaces for insert to authenticated
  with check (owner_id = auth.uid());
create policy workspaces_update on public.workspaces for update to authenticated
  using (private.workspace_role(id) in ('owner','admin'))
  with check (private.workspace_role(id) in ('owner','admin'));
create policy workspaces_delete on public.workspaces for delete to authenticated
  using (owner_id = auth.uid() and kind <> 'personal');

create policy workspace_members_read on public.workspace_members for select to authenticated
  using (private.is_workspace_member(workspace_id));

create policy devices_self on public.devices for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy consent_read on public.consent_records for select to authenticated
  using (user_id = auth.uid());
create policy consent_insert on public.consent_records for insert to authenticated
  with check (user_id = auth.uid());

-- Uprawnienia: anon nie ma dostępu do żadnych danych aplikacji.
revoke all on all tables in schema public from anon;
grant select, insert, update on public.profiles, public.assistant_profiles, public.user_preferences to authenticated;
grant select on public.agent_controls, public.workspace_members to authenticated;
grant select, insert, update, delete on public.workspaces, public.devices to authenticated;
grant select, insert on public.consent_records to authenticated;
