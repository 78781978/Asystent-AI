# Rejestr funkcjonalności — 60 punktów specyfikacji

Stan na: 2026-12-01 (koniec sesji 1). Legenda:
- ✅ **wdrożone + przetestowane** (testy automatyczne uruchomione, wynik w `TEST_REPORT.md`)
- 🟡 **wdrożone, nietestowane na urządzeniu / częściowe** (kod istnieje, typecheck/bundle OK, brak testu fizycznego lub tylko część zakresu)
- 🔑 **wymaga klucza API / konta** (kod gotowy, brak poświadczeń — NIE uznawane za gotowe produkcyjnie)
- ⏳ **oczekuje** (zaplanowane, niezaczęte) · 🗺 **roadmapa V1/V2** (świadomie poza MVP)

| # | Punkt | Etap | Status | Co jest / czego brakuje |
|---|---|---|---|---|
| 1 | Rola i wizja | — | ✅ | Zasady w `CLAUDE.md`; odpowiedzi składane z faktów (`composeReply`), testy „brak fałszywego sukcesu” |
| 2 | Stos i decyzje | MVP | ✅ | ADR-001…011; wersje zweryfikowane w npm; lockfile |
| 3 | VERO Voice | MVP | 🔑🟡 | `VoiceProvider` (ElevenLabs RN SDK, token z backendu, mute/end, transkrypcja w store, fallback do czatu, obsługa błędów połączenia). Brak `ELEVENLABS_API_KEY/AGENT_ID` → niezweryfikowane; brak testu na urządzeniu (słuchawki, barge-in, połączenia przychodzące) |
| 4 | Uruchamianie / integracja z OS | MVP/V1 | 🟡 | MVP: przycisk mikrofonu, czat, deep link `vero://`, akcje w powiadomieniu. V1 (widżety, App Intents, share sheet) ⏳ |
| 5 | VERO Memory | MVP | ✅ | 4 warstwy (fact/preference/project/procedure), status proposed/confirmed/archived/deleted, źródło, pewność, wrażliwość, wygaśnięcie, sprzeczności, tryb bez pamięci, eksport, tombstone. Embeddingi pgvector 🗺 (ADR-006) |
| 6 | VERO Actions | MVP | ✅ | Tool Registry (19 narzędzi), stany przebiegów/kroków, idempotencja, anulowanie, raport, deduplikacja |
| 7 | Device Agent | MVP/V1 | 🟡 | Capability Registry + dialer/SMS/e-mail/mapy/link przez systemowe ekrany (status `accepted`). Kontakty, EventKit, QR, aparat ⏳ V1 |
| 8 | VERO Planner | MVP | 🟡 | Zadania (priorytety, podzadania, cykliczność, tagi, kontekst, widoki dziś/tydzień/backlog/zaległe), plan dnia, deadline ≠ blok czasu, UTC+IANA+DST. Brak: widok kalendarza, proponowanie harmonogramu, synchronizacja Google/MS ⏳ |
| 9 | VERO Remind | MVP | ✅ | Czas, cykliczne, akcje (wykonane/przełóż/jutro/anuluj), dedup po occurrence, rotacja tokenów, brak urządzenia, wrażliwe na lock screen. Warunkowe/lokalizacyjne 🗺 V1. Test fizyczny push ⏳ |
| 10 | VERO Inbox | V1 | 🗺 | Tylko narzędzie `send_email` (R3 + zgoda) z adapterem mock; Gmail/Graph OAuth ⏳ |
| 11 | VERO Notes | MVP | ✅ | Notatki, pomysły (inbox), wierny zapis źródłowy, tagi, przypięcie, wersjonowanie, konflikt (obie wersje), eksport MD/TXT, offline outbox. Foldery w UI, tryby „uporządkuj/streść” (LLM) ⏳ |
| 12 | VERO Vision | V1 | 🗺 | — |
| 13 | VERO Research | V1 | 🗺 | — |
| 14 | VERO Business (wiele firm) | V1/V2 | 🟡 | Architektura workspaces + członkostwa + RLS + przełączanie nagłówkiem. Moduły CRM/oferty/demo-przestrzenie ⏳ |
| 15 | VERO Social | V2 | 🗺 | — |
| 16 | VERO Finance | V1/V2 | 🗺 | — |
| 17 | VERO Travel / tłumacz | V1/V2 | 🗺 | — |
| 18 | VERO Calls | V2 | 🗺 | Tylko otwarcie dialera (pkt 7) |
| 19 | VERO Focus | MVP/V1 | ⏳ | Plan dnia i „jedna rzecz teraz” — ekran Focus/pomodoro niezaczęty |
| 20 | VERO Life | V1 | 🗺 | — |
| 21 | VERO Briefing | V1 | 🟡 | Plan dnia (zadania, przypomnienia, zaległe) wysyłany przez worker; pogoda/dojazdy jawnie „niedostępne” |
| 22 | VERO Automations | MVP/V1 | ✅ | MVP: harmonogram + reguła „plan dnia”, wersjonowanie, podgląd przed włączeniem, pause/stop, historia, dry-run bez efektów, idempotencja terminu, STOP ALL. Edytor graficzny/głosowy ⏳ |
| 23 | Architektura wieloagentowa | MVP | 🟡 | VERO CORE = orchestrator + router intencji + planer LLM. Manifesty agentów (Personal/Memory/Device/Communication…) ⏳ |
| 24 | VERO Autopilot (DAG) | V1 | 🗺 | Kolejka z lease/heartbeat/recovery gotowa jako fundament |
| 25 | Poziomy autonomii | MVP | ✅ | 1–5 w preferencjach; policy: Doradca bez zapisu, Sekretarz domyślnie, R2 od poziomu 3, R3 zawsze zgoda, R4 odmowa. Per-narzędzie/workspace ⏳ |
| 26 | VERO Proactive | V1 | 🗺 | — |
| 27 | VERO Twin | V1 | 🗺 | — |
| 28 | VERO Teach | V1 | 🗺 | `workflow_versions` jako fundament |
| 29 | VERO Skills | V2 | 🗺 | — |
| 30 | VERO Shopping | V1 | 🗺 | — |
| 31 | VERO Meetings | V1/V2 | 🗺 | — |
| 32 | VERO Documents | V1 | 🗺 | — |
| 33 | VERO Knowledge | V1/V2 | 🗺 | — |
| 34 | VERO Family | V2 | 🗺 | — |
| 35 | Privacy Vault | V2 | 🗺 | Sekrety odrzucane z pamięci AI (✅ test) |
| 36 | Command Center | MVP/V1 | ✅ | Zgody, przebiegi, automatyzacje, integracje, użycie, STOP ALL (backend + UI), anulowanie przebiegu z uczciwym raportem |
| 37 | Powiadomienia | MVP | 🟡 | Expo push + kategorie + akcje + preferencje per kategoria (backend) + quiet hours + dedup + rotacja tokenu + odsubskrybowanie przy wylogowaniu. UI preferencji per kategoria ⏳; test fizyczny ⏳ |
| 38 | UX/UI design system | MVP | 🟡 | Tokeny (kolory spec), VoiceOrb (8 stanów, reduce motion, etykiety), TranscriptBubble, ActionPreview, ApprovalSheet, TaskCard, ReminderCard, Empty/Error/Loading/Offline, StatusPill (tekst+kolor). Brak: audyt VoiceOver/TalkBack na urządzeniu, IntegrationStatus/UsageMeter jako osobne komponenty, WorkspaceSwitcher |
| 39 | Ekrany i nawigacja | MVP | 🟡 | Logowanie, onboarding 18+, Start, Rozmowy, rozmowa, Akcje, Pamięć, Profil, Prywatność, zadania (+szczegóły), notatki (+edytor), przypomnienia. Brak: splash z marką, konfiguracja głosu (katalog), osobny ekran użycia |
| 40 | Model danych | MVP | ✅ | 4 migracje, RLS wszędzie, testy izolacji A/B, anon, tabele systemowe tylko dla backendu |
| 41 | Backend, API, kolejka | MVP | ✅ | Moduły z §41, Zod, kontekst z JWT, webhooki z podpisem+replay+dedup, kolejka durable. OpenAPI (generowany) ⏳ |
| 42 | ElevenLabs | MVP | 🔑🟡 | Token WebRTC z backendu, sesja powiązana z user/workspace/device, dynamic variables z ograniczoną pamięcią, client tools, webhook post-call (HMAC), ewidencja użycia. Wymaga klucza i konfiguracji agenta (`ELEVENLABS_SETUP.md`) |
| 43 | Bezpieczeństwo i model zagrożeń | MVP | ✅ | R0–R4, zgody z hash payloadu+TTL, injection, fałszywy run_id, cudzy workspace, schematy strict, rate limit, redakcja logów — testy. SSRF/upload — nie dotyczy jeszcze (brak fetch/uploadu) |
| 44 | Prywatność, prawo, sklepy | MVP | 🟡 | Onboarding 18+, zgody z wersją, eksport, usunięcie konta, cofanie integracji, opt-out pamięci, retencja opisana. Lista do weryfikacji prawnej w `PRIVACY.md`. Polityki sklepów — do weryfikacji przed publikacją |
| 45 | Panel admin | V2 | 🗺 | — |
| 46 | Subskrypcje | V1/V2 | 🗺 | RevenueCat ⏳ (wymaga konta) |
| 47 | Koszty i wydajność | MVP | 🟡 | Deterministyczne zapisy bez LLM, `usage_events` (szac. vs rzeczywiste), limity statement_timeout. Budżety per run/miesiąc i alerty ⏳ |
| 48 | Offline i synchronizacja | MVP | 🟡 | Outbox SQLite (notatki/zadania), client_id dedup (✅ test API), konflikty wersji notatek (✅), baner offline, brak symulowania AI, czyszczenie przy wylogowaniu. Cache odczytu offline ⏳; test na urządzeniu ⏳ |
| 49 | Otwarte API, MCP | V1/V2 | 🗺 | Katalog narzędzi `/v1/tools` (JSON Schema) jako fundament |
| 50 | VERO Home | V2 | 🗺 | — |
| 51 | VERO Context | V1 | 🗺 | Strefa czasu urządzenia/profilu ✅ |
| 52 | VERO Capture | MVP/V1 | ⏳ | Share sheet / widżet ⏳ |
| 53 | VERO Teams | V2 | 🗺 | Role owner/admin/member/viewer w schemacie + policy viewer ✅ |
| 54 | VERO Coach | V2 | 🗺 | — |
| 55 | VERO Import | V2 | 🗺 | — |
| 56 | Repozytorium i konfiguracja | MVP | ✅ | Struktura monorepo, `.env.example`, tryby mock/not_configured, CI |
| 57 | Testy i kryteria odbioru | MVP | 🟡 | A01–A13 automatycznie ✅; A11, A14, A15 wymagają urządzenia (część serwerowa A15 ✅). E2E mobilne ⏳ |
| 58 | Observability | MVP | 🟡 | Correlation IDs, logi bez treści, audit trail. Sentry, metryki p50/p95, dashboardy, runbook pełny ⏳ (szkic w `RUNBOOK.md`) |
| 59 | Roadmapa | — | ✅ | `ROADMAP.md` |
| 60 | Instrukcja wykonawcza | — | 🟡 | Kroki 1–6, 8 ✅; krok 7 (demo PL) ✅ w trybie tekstowym (test), głosowo 🔑 |

## Wymagające kluczy / kont (blokery produkcyjne)
| Usługa | Zmienne | Do czego |
|---|---|---|
| Supabase (projekt dev/staging/prod) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` lub JWKS, `DATABASE_URL` | Auth (OTP e-mail), baza, RLS na prawdziwym Supabase |
| ElevenLabs | `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID`, `ELEVENLABS_WEBHOOK_SECRET` | Rozmowa głosowa, webhook post-call |
| Anthropic | `ANTHROPIC_API_KEY` | Planer dla poleceń spoza routera |
| Expo / EAS | `EAS_PROJECT_ID`, `EXPO_ACCESS_TOKEN` (opcjonalnie) | Development Build, push |
| Apple Developer / Google Play Console | — | APNs/FCM, TestFlight, internal testing |
| Google / Microsoft OAuth | `OAUTH_*` | Kalendarz/poczta (V1) |
| Sentry, RevenueCat | `SENTRY_DSN`, klucze RC | Monitoring, subskrypcje |
