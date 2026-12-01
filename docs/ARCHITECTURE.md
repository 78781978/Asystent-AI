# Architektura VERO LifeOS (stan: Etap 1 + fundamenty Etapu 2/3)

## Widok ogólny

```
┌──────────────────────── apps/mobile (Expo SDK 58, Development Build) ────────────────────────┐
│ Expo Router: Start · Rozmowy · Akcje (Command Center) · Pamięć · Profil + zadania/notatki/…   │
│ VeroVoiceProvider ──► @elevenlabs/react-native (WebRTC/LiveKit) ──► ElevenLabs Agent         │
│        │ client tools (vero_command, get_run_status) ──┐                                      │
│ TanStack Query · Zustand · SecureStore (sesja) · SQLite outbox · expo-notifications           │
└───────────────────────────────────────────────────────┼──────────────────────────────────────┘
                                   HTTPS + JWT (Supabase) │
┌──────────────────────────────────── apps/api (Fastify) ▼──────────────────────────────────────┐
│ Auth (JWT HS256/JWKS) → RequestContext {user, workspace(członkostwo), tz, correlation}        │
│ /v1/commands ─► Orchestrator: router deterministyczny PL ─► (opcjonalnie) planer Claude      │
│                     └─► Executor: Zod → idempotencja → STOP ALL → integracja → Policy        │
│                                   → Approval(R2/R3, hash payloadu) → Tool (tx.user = RLS)    │
│                                   → agent_steps, tool_executions, audit_events, usage_events │
│ /v1/tools/:name/invoke (głos) · CRUD /v1/tasks|notes|reminders|memory · /v1/approvals        │
│ /v1/control/stop-all · /v1/voice/sessions (token ElevenLabs) · /v1/webhooks/elevenlabs (HMAC)│
└──────────────────────────────────────────┬────────────────────────────────────────────────────┘
                                           │ Postgres (Supabase): RLS, triggery outboxu
┌─────────────────────────── apps/worker ──▼───────────────────────────┐
│ job_queue: claim (SKIP LOCKED) + lease 60 s + heartbeat + retry      │
│ backoff/jitter + dead-letter + per-user concurrency                  │
│ reminder.dispatch → notifications → Expo Push (APNs/FCM)             │
│ scheduleWorkflows → plan dnia (idempotentny per termin)              │
└──────────────────────────────────────────────────────────────────────┘
```

## Kluczowe decyzje
- **Monolit modularny** (API + worker) zamiast mikroserwisów (spec §41). Wyodrębnianie usług po pomiarach.
- **RLS w Postgresie egzekwowane także dla backendu**: API wykonuje zapytania danych użytkownika jako rola `authenticated` z `request.jwt.claims` w tej samej transakcji co zapisy systemowe (`apps/api/src/db.ts`). Błąd w kodzie API nie ujawni danych innego użytkownika — test A10 sprawdza obie warstwy.
- **Transakcyjny outbox w bazie**: trigger `private.reminder_schedule()` przy zapisie/zmianie przypomnienia tworzy `reminder_occurrences` i zadanie w `job_queue` (deduplikacja `dedupe_key = reminder:<occurrence>`). Anulowanie/zmiana terminu anuluje nieaktualne zadania.
- **Router deterministyczny przed LLM** (spec §47): proste zapisy (notatka/zadanie/przypomnienie/pamięć/plan dnia) nie wywołują modelu. Nierozpoznane fragmenty trafiają do planera Claude (tylko planowanie, bez wykonania) — gdy brak klucza, użytkownik dostaje uczciwy komunikat.
- **Głos = ten sam Tool Registry**: agent ElevenLabs wywołuje client tool `vero_command`, który trafia do `/v1/commands` (source=voice). Wynik zwracany agentowi to złożona z faktów odpowiedź. Klucz ElevenLabs tylko na serwerze; klient dostaje krótkotrwały `conversation_token`.
- **Zgody związane z payloadem**: `approvals.payload_hash = sha256(canonical{tool, version, user, workspace, input})`. Potwierdzenie wymaga hash, który widział użytkownik; przy wykonaniu hash jest liczony ponownie z zapisanego kroku.

## Model danych (zrealizowany)
Migracje `supabase/migrations/2026113000000{1..4}_*.sql`:
- tożsamość: `profiles`, `assistant_profiles`, `user_preferences`, `agent_controls`, `workspaces`, `workspace_members`, `devices`, `consent_records`
- produktywność: `conversations`, `messages`, `voice_sessions`, `projects`, `tasks`, `task_dependencies`, `note_folders`, `notes`, `note_versions`, `reminders`, `reminder_occurrences`, `calendar_events`
- pamięć: `memory_items` (FTS + trigram, tombstone przy usunięciu), `memory_embeddings` (pgvector, warunkowo)
- działania: `agent_runs`, `agent_steps`, `approvals`, `tool_executions`, `action_idempotency`, `job_queue`, `audit_events`
- powiadomienia/integracje/automatyzacje/użycie: `notifications`, `notification_preferences`, `integrations`, `private.integration_credentials`, `webhook_events`, `workflows`, `workflow_versions`, `workflow_runs`, `usage_events`

Tabele V1/V2 (documents, CRM, finance…) celowo NIE są tworzone przed użyciem (spec §40).

## Przepływ: „Przypomnij mi jutro o 10 o kontakcie z fabryką”
1. Mobile → `POST /v1/commands` (JWT, `x-timezone`).
2. API: kontekst z JWT; strefa z profilu/urządzenia; `routeCommand` → `create_reminder {remind_at: 2026-12-01T10:00:00+01:00, timezone: Europe/Warsaw}`.
3. Executor: schemat OK → policy (R1, poziom 2) allow → INSERT `reminders` jako `authenticated` (RLS) → trigger tworzy occurrence + job.
4. Odpowiedź z faktycznym id i datą; jeśli brak urządzenia z push — informacja w odpowiedzi.
5. Worker o 09:00Z: claim → walidacja właściciela i aktualności → notification (dedupe) → Expo Push → status `sent`/`no_device`.

## Środowiska
dev (lokalny Postgres + shim lub Supabase CLI), staging, prod — osobne projekty Supabase i klucze. Zmienne: `.env.example`.
