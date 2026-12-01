# API v1 (skrót). Kontrakty: `packages/contracts/src/index.ts`. Katalog narzędzi z JSON Schema: `GET /v1/tools`.

Nagłówki: `Authorization: Bearer <JWT Supabase>`, opcjonalnie `x-workspace-id`, `x-timezone` (IANA), `x-device-id`, `x-correlation-id`.
Błędy: `{ "error": { "code", "message", "correlation_id" } }`.

| Metoda | Ścieżka | Opis |
|---|---|---|
| GET | /health, /v1/capabilities | zdrowie; co jest skonfigurowane (voice/llm: not_configured / configured_unverified) |
| POST | /v1/commands | polecenie tekstowe/głosowe → `CommandResponse` (run_id, status, reply z faktów, steps, clarifications, device_actions) |
| POST | /v1/tools/:name/invoke | pojedyncze narzędzie (client tools), `idempotency_key` wymagany |
| GET | /v1/runs, /v1/runs/:id · POST /v1/runs/:id/cancel | przebiegi i kroki; anulowanie z raportem wykonanych kroków |
| GET | /v1/approvals · POST /v1/approvals/:id/confirm `{payload_hash}` · /reject | zgody R2/R3 |
| POST | /v1/control/stop-all · /v1/control/resume | STOP ALL AGENTS |
| CRUD | /v1/tasks, /v1/notes (+ /versions, /export), /v1/reminders (snooze), /v1/memory (+ /export) | dane użytkownika (RLS) |
| GET/DELETE | /v1/conversations, /v1/conversations/:id/messages | historia |
| GET/PATCH | /v1/me, /v1/me/profile, /v1/me/preferences, /v1/me/assistant | profil i personalizacja |
| POST | /v1/onboarding, /v1/consents · GET /v1/consents | zgody |
| POST/DELETE | /v1/devices, /v1/devices/:id | rejestracja push / wylogowanie |
| GET/POST | /v1/notifications, /v1/notifications/:id/read | powiadomienia w aplikacji |
| GET/POST | /v1/integrations, /:provider/connect (mock w dev), /:provider/disconnect | statusy integracji |
| GET/POST | /v1/workflows, /v1/workflows/daily-briefing, /v1/workflows/:id/status | automatyzacja MVP |
| POST | /v1/voice/sessions, /v1/voice/sessions/:id/end | token ElevenLabs + zmienne dynamiczne |
| POST | /v1/webhooks/elevenlabs | webhook post-call (HMAC) |
| GET/DELETE | /v1/account/export, /v1/account `{confirm:"USUŃ KONTO"}` | prawa użytkownika |
| GET | /v1/audit, /v1/usage/summary | audyt, użycie |
| POST | /v1/dev/login | **tylko** `AUTH_DEV_LOGIN=true` poza produkcją |

OpenAPI generowany z Zod — ⏳ (Etap 3).
