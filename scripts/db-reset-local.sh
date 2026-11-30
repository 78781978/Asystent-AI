#!/usr/bin/env bash
# Odtwarza lokalną bazę testową (bez Dockera): shim Supabase + wszystkie migracje.
# Użycie: DATABASE_URL=postgres://postgres:postgres@localhost:5432/vero_test bash scripts/db-reset-local.sh
set -euo pipefail
URL="${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/vero_test}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL'
drop schema if exists public cascade;
drop schema if exists private cascade;
drop schema if exists auth cascade;
create schema public;
SQL
psql "$URL" -v ON_ERROR_STOP=1 -q -f "$ROOT/tests/db/supabase-shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "→ $(basename "$f")"
  psql "$URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
psql "$URL" -v ON_ERROR_STOP=1 -q -f "$ROOT/supabase/seed.sql" >/dev/null
echo "OK: baza zresetowana"
