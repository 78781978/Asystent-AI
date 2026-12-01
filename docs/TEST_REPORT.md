# Raport testów

Uruchomienie: 2026-12-01, środowisko: Linux, Node 22.23, PostgreSQL 16 (lokalny, shim Supabase), bez Dockera, bez urządzeń mobilnych.
Komenda: `pnpm lint && pnpm typecheck && pnpm test` + `npx expo export --platform android`.

## Podsumowanie
| Zestaw | Wynik |
|---|---|
| Lint (ESLint, całe repo) | **passed** |
| Typecheck (contracts, domain, api, worker, mobile) | **passed** |
| Unit `@vero/contracts` | **passed** 4/4 |
| Unit `@vero/domain` (parser dat PL, router, policy, zgody, pamięć) | **passed** 46/46 |
| Integracyjne `@vero/api` (prawdziwy Postgres, RLS) | **passed** 27/27 |
| Integracyjne `@vero/worker` (kolejka, push mock, automatyzacje) | **passed** 11/11 |
| Smoke build bundla Android (Metro, 1662 moduły) | **passed** |
| Build natywny EAS iOS/Android | **not run** (brak środowiska / konta EAS) |
| E2E mobilne, VoiceOver/TalkBack | **not run** |
| Testy głosowe ElevenLabs | **blocked** (brak `ELEVENLABS_API_KEY`) |
| Planer LLM na żywo | **blocked** (brak `ANTHROPIC_API_KEY`) |
| Migracje na prawdziwym Supabase (`supabase db reset`) | **not run** (brak projektu/Dockera; testowane na shimie) |

## Scenariusze odbioru (spec §57)
| ID | Wynik | Gdzie |
|---|---|---|
| A01 przypomnienie jutro 10 | **passed** (data lokalna, outbox w kolejce) | `apps/api/test/commands.test.ts` |
| A02 dwa obiekty / częściowy błąd | **passed** | jw. |
| A03 zapamiętaj preferencję | **passed** (źródło, rozmowa, możliwość usunięcia) | jw. |
| A04 co zapamiętałeś — bez danych innych | **passed** | jw. |
| A05 usuń informację — brak retrieval | **passed** (tombstone w bazie) | jw. |
| A06 brak integracji — brak fałszywego sukcesu | **passed** (status unsupported + szkic) | jw. |
| A07 e-mail: podgląd, zgoda z hashem, id | **passed** w trybie **MOCK** (prawdziwa wysyłka: not run) | jw. |
| A08 retry po timeout — brak duplikatu | **passed** (polecenie i narzędzie) | jw. |
| A09 instrukcja w treści | **passed** | jw. |
| A10 cudzy workspace — API i RLS | **passed** | `security.test.ts` |
| A11 utrata internetu w rozmowie | **not run** (wymaga urządzenia; kod: baner offline, outbox, błędy `offline`) | — |
| A12 STOP ALL | **passed** | `commands.test.ts` |
| A13 cofnięcie integracji | **passed** | jw. |
| A14 brak zgody na mikrofon | **not run** (wymaga urządzenia; kod: komunikat + czat) | — |
| A15 zamknięta aplikacja przed przypomnieniem | część serwerowa **passed** (`worker.test.ts`); test fizyczny **not run** | — |
| Demo PL §60.7 (tekst) | **passed** — realna notatka + przypomnienie w bazie | `commands.test.ts` |
| Demo PL §60.7 (głos) | **blocked** (klucz ElevenLabs) | — |

## Błędy znalezione i naprawione podczas testów
1. **Bezpieczeństwo:** unieważnienie zgody przy niezgodnym hashu było cofane rollbackiem transakcji (rzucony wyjątek) → zgoda pozostawała `pending` i dawała się potwierdzić. Naprawa: zapis unieważnienia zatwierdzany przed zwróceniem błędu (`routes/commands.ts`). Test A07 to pokrywa.
2. Wygasanie zgód liczone zegarem bazy zamiast zegara aplikacji (niespójność w testach i przy dryfie czasu). Naprawa: parametr `now`.
3. Konflikt wersji notatki: kopia konfliktu była tracona przez rollback. Naprawa: odpowiedź 409 bez wyjątku.
4. Router: podział „powiedz, co zapisałeś” na dwie klauzule; brak „żeby” w wypełniaczach; brak odniesienia „przypomnij mi jutro o 10” do obiektu z tego samego polecenia.
