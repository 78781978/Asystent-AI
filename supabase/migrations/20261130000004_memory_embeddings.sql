-- VERO LifeOS — migracja 0004: embeddingi pamięci (pgvector)
-- Supabase udostępnia rozszerzenie "vector". Lokalnie (bez pgvector) migracja pomija tę część,
-- a wyszukiwanie pamięci działa w trybie pełnotekstowym + trigramowym (patrz docs/DECISIONS.md, ADR-006).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'vector') then
    create extension if not exists vector;
    execute $sql$
      create table if not exists public.memory_embeddings (
        memory_id uuid primary key references public.memory_items(id) on delete cascade,
        user_id uuid not null references auth.users(id) on delete cascade,
        workspace_id uuid not null references public.workspaces(id) on delete cascade,
        model text not null,
        embedding vector(1024) not null,
        created_at timestamptz not null default now()
      )$sql$;
    execute 'alter table public.memory_embeddings enable row level security';
    execute $sql$create policy memory_embeddings_read on public.memory_embeddings for select to authenticated
      using (user_id = auth.uid() and private.is_workspace_member(workspace_id))$sql$;
    execute 'grant select on public.memory_embeddings to authenticated';
    execute 'create index if not exists memory_embeddings_hnsw on public.memory_embeddings using hnsw (embedding vector_cosine_ops)';
  else
    raise notice 'pgvector niedostępny — pomijam memory_embeddings (tryb FTS+trigram)';
  end if;
end $$;

-- Usunięcie wpisu pamięci (status deleted) usuwa też embedding.
create or replace function private.memory_drop_embedding() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'deleted' and to_regclass('public.memory_embeddings') is not null then
    execute 'delete from public.memory_embeddings where memory_id = $1' using new.id;
  end if;
  return new;
end $$;
create trigger memory_items_drop_embedding after update of status on public.memory_items
  for each row execute function private.memory_drop_embedding();
