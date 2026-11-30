-- VERO LifeOS — migracja 0002: rozmowy, pamięć, projekty, zadania, notatki, przypomnienia, kalendarz wewnętrzny

-- ---------------------------------------------------------------------------
-- Rozmowy
-- ---------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null default 'text' check (channel in ('text','voice')),
  title text,
  memory_mode text not null default 'normal' check (memory_mode in ('normal','no_memory')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_idx on public.conversations(user_id, workspace_id, updated_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant','system','tool')),
  content text not null check (char_length(content) <= 20000),
  run_id uuid,
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on public.messages(conversation_id, created_at);

create table public.voice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  device_id uuid references public.devices(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  provider text not null default 'elevenlabs',
  provider_conversation_id text,
  status text not null default 'created' check (status in ('created','active','ended','failed')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer
);
create index voice_sessions_user_idx on public.voice_sessions(user_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Projekty
-- ---------------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  description text,
  status text not null default 'active' check (status in ('active','on_hold','done','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index projects_ws_idx on public.projects(workspace_id, status);

-- ---------------------------------------------------------------------------
-- Zadania
-- ---------------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  parent_task_id uuid references public.tasks(id) on delete cascade,
  client_id uuid,
  title text not null check (char_length(title) between 1 and 500),
  description text check (char_length(description) <= 10000),
  status text not null default 'todo' check (status in ('todo','in_progress','done','cancelled')),
  priority smallint not null default 3 check (priority between 1 and 4),
  -- deadline (due_*) jest semantycznie różny od zaplanowanego bloku czasu (scheduled_*)
  due_at timestamptz,
  due_timezone text,
  due_all_day boolean not null default false,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  estimate_minutes integer check (estimate_minutes between 1 and 10000),
  tags text[] not null default '{}',
  context text not null default 'private' check (context in ('private','business')),
  recurrence_rule text check (recurrence_rule in ('daily','weekdays','weekly','monthly','yearly')),
  completed_at timestamptz,
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  fts tsvector generated always as (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(description,''))
  ) stored
);
create unique index tasks_client_id_uniq on public.tasks(user_id, client_id) where client_id is not null;
create index tasks_ws_status_due_idx on public.tasks(workspace_id, status, due_at);
create index tasks_user_due_idx on public.tasks(user_id, due_at) where deleted_at is null;
create index tasks_fts_idx on public.tasks using gin(fts);

create table public.task_dependencies (
  task_id uuid not null references public.tasks(id) on delete cascade,
  depends_on_task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on_task_id),
  check (task_id <> depends_on_task_id)
);

-- ---------------------------------------------------------------------------
-- Notatki (z wersjonowaniem)
-- ---------------------------------------------------------------------------
create table public.note_folders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  folder_id uuid references public.note_folders(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  client_id uuid,
  title text not null default '' check (char_length(title) <= 300),
  body text not null default '' check (char_length(body) <= 100000),
  -- Wierny zapis źródłowy (dyktowanie, udostępniony tekst) — nigdy nie nadpisywany przez AI.
  source_text text,
  source_url text,
  mode text not null default 'exact' check (mode in ('exact','organized','summary','action_list','expanded')),
  tags text[] not null default '{}',
  pinned boolean not null default false,
  is_idea boolean not null default false,
  checklist jsonb not null default '[]'::jsonb,
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  fts tsvector generated always as (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(body,''))
  ) stored
);
create unique index notes_client_id_uniq on public.notes(user_id, client_id) where client_id is not null;
create index notes_ws_idx on public.notes(workspace_id, updated_at desc) where deleted_at is null;
create index notes_fts_idx on public.notes using gin(fts);

create table public.note_versions (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version integer not null,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  unique (note_id, version)
);

create or replace function private.note_version_bump() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.title is distinct from old.title or new.body is distinct from old.body) then
    insert into public.note_versions(note_id, user_id, workspace_id, version, title, body)
      values (old.id, old.user_id, old.workspace_id, old.version, old.title, old.body)
      on conflict (note_id, version) do nothing;
    new.version := old.version + 1;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger notes_versioning before update on public.notes
  for each row execute function private.note_version_bump();

-- ---------------------------------------------------------------------------
-- Przypomnienia
-- ---------------------------------------------------------------------------
create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  client_id uuid,
  title text not null check (char_length(title) between 1 and 300),
  body text check (char_length(body) <= 2000),
  kind text not null default 'time' check (kind in ('time','recurring','before_event','payment','document','contract','callback','birthday','follow_up')),
  remind_at timestamptz not null,
  timezone text not null,
  recurrence_rule text check (recurrence_rule in ('daily','weekdays','weekly','monthly','yearly')),
  status text not null default 'active' check (status in ('active','done','cancelled')),
  sensitive boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index reminders_client_id_uniq on public.reminders(user_id, client_id) where client_id is not null;
create index reminders_user_time_idx on public.reminders(user_id, status, remind_at);

create table public.reminder_occurrences (
  id uuid primary key default gen_random_uuid(),
  reminder_id uuid not null references public.reminders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  scheduled_for timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','sent','no_device','suppressed','acked','cancelled','failed')),
  sent_at timestamptz,
  acked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reminder_id, scheduled_for)
);
create index reminder_occ_due_idx on public.reminder_occurrences(status, scheduled_for);

-- ---------------------------------------------------------------------------
-- Kalendarz wewnętrzny (UTC + IANA timezone + semantyka całodniowa)
-- ---------------------------------------------------------------------------
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 300),
  location text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null,
  all_day boolean not null default false,
  source text not null default 'internal' check (source in ('internal','google','microsoft','eventkit')),
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at >= starts_at)
);
create index calendar_events_user_time_idx on public.calendar_events(user_id, starts_at);

-- ---------------------------------------------------------------------------
-- Pamięć długoterminowa
-- ---------------------------------------------------------------------------
create table public.memory_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  layer text not null default 'fact' check (layer in ('fact','preference','project','procedure')),
  category text not null default 'general' check (char_length(category) between 1 and 60),
  content text not null check (char_length(content) between 1 and 4000),
  source_type text not null default 'user_explicit' check (source_type in ('user_explicit','conversation','import','assistant_proposal')),
  source_message_id uuid references public.messages(id) on delete set null,
  source_conversation_id uuid references public.conversations(id) on delete set null,
  confidence numeric(3,2) not null default 1.00 check (confidence between 0 and 1),
  status text not null default 'proposed' check (status in ('proposed','confirmed','archived','deleted')),
  visibility text not null default 'private' check (visibility in ('private','workspace')),
  sensitive boolean not null default false,
  expires_at timestamptz,
  supersedes_id uuid references public.memory_items(id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  fts tsvector generated always as (to_tsvector('simple', coalesce(category,'') || ' ' || coalesce(content,''))) stored
);
create index memory_items_scope_idx on public.memory_items(user_id, workspace_id, status);
create index memory_items_fts_idx on public.memory_items using gin(fts);
create index memory_items_trgm_idx on public.memory_items using gin(content gin_trgm_ops);

-- Twarde usunięcie treści: status 'deleted' czyści zawartość (tombstone bez treści).
create or replace function private.memory_tombstone() returns trigger
language plpgsql as $$
begin
  if new.status = 'deleted' and old.status <> 'deleted' then
    new.content := '[usunięto]';
    new.category := 'deleted';
    new.version := old.version + 1;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger memory_items_tombstone before update on public.memory_items
  for each row execute function private.memory_tombstone();

-- ---------------------------------------------------------------------------
-- Triggery updated_at
-- ---------------------------------------------------------------------------
create trigger conversations_touch before update on public.conversations for each row execute function private.touch_updated_at();
create trigger projects_touch before update on public.projects for each row execute function private.touch_updated_at();
create trigger tasks_touch before update on public.tasks for each row execute function private.touch_updated_at();
create trigger note_folders_touch before update on public.note_folders for each row execute function private.touch_updated_at();
create trigger reminders_touch before update on public.reminders for each row execute function private.touch_updated_at();
create trigger calendar_events_touch before update on public.calendar_events for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: dane prywatne właściciela w obrębie workspace, którego jest członkiem
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'conversations','messages','projects','tasks','task_dependencies','note_folders','notes',
    'note_versions','reminders','reminder_occurrences','calendar_events','memory_items'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy %1$s_select on public.%1$I for select to authenticated
      using (user_id = auth.uid() and private.is_workspace_member(workspace_id))$p$, t);
    execute format($p$create policy %1$s_insert on public.%1$I for insert to authenticated
      with check (user_id = auth.uid() and private.can_write_workspace(workspace_id))$p$, t);
    execute format($p$create policy %1$s_update on public.%1$I for update to authenticated
      using (user_id = auth.uid() and private.can_write_workspace(workspace_id))
      with check (user_id = auth.uid() and private.can_write_workspace(workspace_id))$p$, t);
    execute format($p$create policy %1$s_delete on public.%1$I for delete to authenticated
      using (user_id = auth.uid() and private.can_write_workspace(workspace_id))$p$, t);
  end loop;
end $$;

alter table public.voice_sessions enable row level security;
create policy voice_sessions_read on public.voice_sessions for select to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on
  public.conversations, public.messages, public.projects, public.tasks, public.task_dependencies,
  public.note_folders, public.notes, public.reminders, public.calendar_events, public.memory_items
  to authenticated;
-- Historia wersji i wystąpienia przypomnień: klient tylko czyta (zapis przez triggery/worker).
grant select on public.note_versions, public.reminder_occurrences, public.voice_sessions to authenticated;
-- Potwierdzenie (ack) wystąpienia przypomnienia z poziomu klienta
grant update (status, acked_at) on public.reminder_occurrences to authenticated;
