# Runbook operacyjny (szkic — rozbudować w Etapie 4)

| Sytuacja | Objaw | Działanie |
|---|---|---|
| Awaria ElevenLabs | `POST /v1/voice/sessions` → 502 `voice_provider_error` | Aplikacja pokazuje komunikat i czat tekstowy. Sprawdź status dostawcy; nie przełączaj na innego dostawcę bez decyzji. |
| Awaria Supabase/Postgres | `/health` 500 | Worker i API ponawiają; zadania kolejki nie giną (durable). Po powrocie: `select status, count(*) from job_queue group by 1`. |
| Zablokowana kolejka | rosnące `queued`, brak `succeeded` | Sprawdź workery (`locked_by`, `lease_until`). Wygasłe lease wracają automatycznie. Dead-letter: `select * from job_queue where status='dead'` → analiza `last_error`, ręczne `update ... set status='queued', attempts=0`. |
| Awaria Expo Push | zadania `reminder.dispatch` w retry | Backoff do 1 h, max 5 prób → dead. Powiadomienia nie są duplikowane (rollback + dedupe_key). |
| Wyciek klucza | — | Rotacja w panelu dostawcy, aktualizacja secrets managera, restart API/worker. Klucze nigdy w repo/kliencie. |
| STOP ALL globalny (incydent) | — | `update agent_controls set stopped = true` (wszyscy) — policy blokuje nowe działania; komunikat do użytkowników. |
| Rollback migracji | — | Migracje tylko do przodu; rollback = nowa migracja kompensująca. Nigdy destrukcyjnie na prod bez backupu i zgody. |
| Recovery z backupu | — | PITR Supabase; po odtworzeniu: weryfikacja RLS (`pnpm test` na kopii), ponowne zaplanowanie przypomnień (trigger przy `update reminders set remind_at = remind_at` nie wystarczy — uruchomić skrypt reschedule, do napisania). |
