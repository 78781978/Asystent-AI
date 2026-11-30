-- VERO LifeOS — migracja 0003: silnik działań, zgody, kolejka, audyt, powiadomienia, integracje, workflow, użycie
-- Tabele w tej migracji są ZAPISYWANE wyłącznie przez backend (API/worker) po walidacji właściciela.
-- Klient (rola authenticated) ma co najwyżej odczyt własnych wierszy.

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  source text not null check (source in ('text','voice','workflow','notification','api')),
  input_text text check (char_length(input_text) <= 20000),
  status text not null default 'pending' check (status in (
    'pending','planning','awaiting_approval','queued','running','succeeded','partially_succeeded','failed','cancelled')),
  planner text not null default 'deterministic' check (planner in ('deterministic','llm','voice_agent','workflow')),
  summary text,
  error_code text,
  correlation_id text not null,
  cost_estimate_micros bigint not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index agent_runs_user_idx on public.agent_runs(user_id, created_at desc);
create index agent_runs_status_idx on public.agent_runs(user_id, status);

create table public.agent_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.agent_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  seq integer not null,
  tool_name text not null,
  tool_version integer not null default 1,
  risk text not null check (risk in ('R0','R1','R2','R3','R4')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  status text not null default 'pending' check (status in (
    'pending','awaiting_approval','queued','running','succeeded','failed','cancelled','skipped','unsupported')),
  approval_id uuid,
  user_message text,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (run_id, seq)
);
create index agent_steps_run_idx on public.agent_steps(run_id, seq);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  run_id uuid references public.agent_runs(id) on delete cascade,
  step_id uuid references public.agent_steps(id) on delete cascade,
  tool_name text not null,
  tool_version integer not null,
  risk text not null check (risk in ('R2','R3')),
  -- Zgoda jest związana z dokładnym hashem payloadu; zmiana treści/odbiorcy unieważnia zgodę.
  payload_hash text not null,
  preview jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired','consumed','invalidated')),
  expires_at timestamptz not null,
  decided_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index approvals_user_status_idx on public.approvals(user_id, status, created_at desc);

create table public.tool_executions (
  id uuid primary key default gen_random_uuid(),
  step_id uuid references public.agent_steps(id) on delete cascade,
  run_id uuid references public.agent_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  tool_name text not null,
  tool_version integer not null,
  idempotency_key text not null,
  status text not null check (status in ('succeeded','failed','accepted','awaiting_approval','unsupported','denied')),
  external_id text,
  duration_ms integer,
  error_code text,
  created_at timestamptz not null default now()
);
create index tool_executions_run_idx on public.tool_executions(run_id);

-- Deduplikacja wywołań narzędzi (A08: ponowienie po timeout nie tworzy duplikatu).
create table public.action_idempotency (
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  tool_name text not null,
  request_hash text not null,
  status text not null default 'in_progress' check (status in ('in_progress','completed','failed')),
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, idempotency_key)
);

-- ---------------------------------------------------------------------------
-- Trwała kolejka zadań (lease + heartbeat + retry + dead-letter)
-- ---------------------------------------------------------------------------
create table public.job_queue (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('reminder.dispatch','notification.send','workflow.run','run.execute','account.purge')),
  payload jsonb not null default '{}'::jsonb,
  user_id uuid references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  run_at timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','dead','cancelled')),
  priority smallint not null default 5,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  locked_by text,
  lease_until timestamptz,
  heartbeat_at timestamptz,
  last_error text,
  dedupe_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index job_queue_dedupe_uniq on public.job_queue(dedupe_key) where dedupe_key is not null;
create index job_queue_ready_idx on public.job_queue(status, run_at, priority);
create index job_queue_lease_idx on public.job_queue(status, lease_until) where status = 'running';

-- ---------------------------------------------------------------------------
-- Audyt
-- ---------------------------------------------------------------------------
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  actor text not null check (actor in ('user','assistant','system','worker','admin')),
  action text not null,
  target_type text,
  target_id text,
  run_id uuid,
  correlation_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_events_user_idx on public.audit_events(user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Powiadomienia
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  category text not null check (category in ('task','reminder','briefing','approval','error','integration','finance','security','business')),
  title text not null,
  body text not null default '',
  data jsonb not null default '{}'::jsonb,
  sensitive boolean not null default false,
  dedupe_key text not null,
  status text not null default 'pending' check (status in ('pending','sent','no_device','suppressed','failed','read')),
  provider_receipt jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  read_at timestamptz,
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on public.notifications(user_id, created_at desc);

create table public.notification_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('task','reminder','briefing','approval','error','integration','finance','security','business')),
  enabled boolean not null default true,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);

-- ---------------------------------------------------------------------------
-- Integracje
-- ---------------------------------------------------------------------------
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null,
  status text not null default 'not_configured' check (status in ('connected','expired','disabled','not_configured','unavailable','revoked')),
  mode text not null default 'production' check (mode in ('mock','sandbox','production')),
  scopes text[] not null default '{}',
  account_label text,
  connected_at timestamptz,
  revoked_at timestamptz,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider)
);

-- Sekrety OAuth: wyłącznie schemat private, brak grantów dla klienta; szyfrowane po stronie serwera.
create table private.integration_credentials (
  integration_id uuid primary key references public.integrations(id) on delete cascade,
  ciphertext bytea not null,
  key_id text not null,
  expires_at timestamptz,
  rotated_at timestamptz not null default now()
);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  status text not null default 'received' check (status in ('received','processed','rejected','duplicate')),
  unique (provider, provider_event_id)
);

-- ---------------------------------------------------------------------------
-- Automatyzacje (MVP: harmonogram + reguła briefing/przypomnienie)
-- ---------------------------------------------------------------------------
create table public.workflows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  status text not null default 'draft' check (status in ('draft','active','paused','archived')),
  current_version integer not null default 1,
  timezone text not null,
  max_runs integer,
  runs_count integer not null default 0,
  valid_until timestamptz,
  next_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workflow_versions (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version integer not null,
  definition jsonb not null,
  created_at timestamptz not null default now(),
  unique (workflow_id, version)
);

create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version integer not null,
  dry_run boolean not null default false,
  status text not null default 'running' check (status in ('running','succeeded','failed','cancelled','skipped')),
  scheduled_for timestamptz,
  output jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workflow_id, scheduled_for, dry_run)
);

-- ---------------------------------------------------------------------------
-- Użycie i koszty (szacowane vs rzeczywiste)
-- ---------------------------------------------------------------------------
create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete set null,
  kind text not null check (kind in ('voice_seconds','llm_input_tokens','llm_output_tokens','tool_call','search_query','telephony_seconds','push')),
  provider text not null,
  quantity numeric(14,3) not null,
  cost_micros bigint not null default 0,
  cost_is_estimate boolean not null default true,
  run_id uuid,
  created_at timestamptz not null default now()
);
create index usage_events_user_idx on public.usage_events(user_id, created_at desc);

create trigger integrations_touch before update on public.integrations for each row execute function private.touch_updated_at();
create trigger workflows_touch before update on public.workflows for each row execute function private.touch_updated_at();
create trigger job_queue_touch before update on public.job_queue for each row execute function private.touch_updated_at();
create trigger action_idem_touch before update on public.action_idempotency for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Transakcyjny outbox przypomnień: zapis przypomnienia => wystąpienie + zadanie w kolejce
-- ---------------------------------------------------------------------------
create or replace function private.reminder_schedule() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  occ_id uuid;
begin
  -- anuluj nieaktualne wystąpienia
  update public.reminder_occurrences
     set status = 'cancelled'
   where reminder_id = new.id and status = 'scheduled'
     and (new.status <> 'active' or scheduled_for <> new.remind_at);
  update public.job_queue
     set status = 'cancelled'
   where kind = 'reminder.dispatch' and status = 'queued'
     and payload->>'reminder_id' = new.id::text
     and (new.status <> 'active' or (payload->>'scheduled_for')::timestamptz <> new.remind_at);

  if new.status = 'active' then
    insert into public.reminder_occurrences(reminder_id, user_id, workspace_id, scheduled_for)
      values (new.id, new.user_id, new.workspace_id, new.remind_at)
      on conflict (reminder_id, scheduled_for) do update set status = 'scheduled'
        where public.reminder_occurrences.status = 'cancelled'
      returning id into occ_id;
    if occ_id is not null then
      insert into public.job_queue(kind, payload, user_id, workspace_id, run_at, dedupe_key, priority)
        values ('reminder.dispatch',
                jsonb_build_object('reminder_id', new.id, 'occurrence_id', occ_id, 'scheduled_for', new.remind_at),
                new.user_id, new.workspace_id, new.remind_at, 'reminder:' || occ_id::text, 2)
        on conflict (dedupe_key) where dedupe_key is not null
        do update set status = 'queued', run_at = excluded.run_at, attempts = 0
          where public.job_queue.status = 'cancelled';
    end if;
  end if;
  return new;
end $$;

create trigger reminders_schedule after insert or update of remind_at, status on public.reminders
  for each row execute function private.reminder_schedule();

-- ---------------------------------------------------------------------------
-- RLS: odczyt własnych wierszy, brak zapisu z klienta
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'agent_runs','agent_steps','approvals','tool_executions','audit_events','notifications',
    'integrations','workflows','workflow_versions','workflow_runs','usage_events','notification_preferences'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy %1$s_read_own on public.%1$I for select to authenticated
      using (user_id = auth.uid())$p$, t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- Preferencje powiadomień i oznaczenie jako przeczytane mogą być zmieniane przez klienta.
create policy notification_preferences_write on public.notification_preferences for insert to authenticated
  with check (user_id = auth.uid());
create policy notification_preferences_update on public.notification_preferences for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant insert, update on public.notification_preferences to authenticated;
create policy notifications_mark_read on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant update (status, read_at) on public.notifications to authenticated;

-- Tabele wyłącznie systemowe: RLS włączone bez polityk dla klienta.
alter table public.job_queue enable row level security;
alter table public.action_idempotency enable row level security;
alter table public.webhook_events enable row level security;
alter table private.integration_credentials enable row level security;
