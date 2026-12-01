# Roadmapa z kryteriami odbioru

Statusy szczegółowe: `FEATURE_REGISTRY.md`. Kolejność wg spec §59.

## Etap 0 — fundamenty ✅
Monorepo, dokumentacja (PRODUCT_SPEC, ARCHITECTURE, ROADMAP, SECURITY, DECISIONS, TEST_REPORT, FEATURE_REGISTRY, PRIVACY, RUNBOOK, ELEVENLABS_SETUP), CLAUDE.md, CI.

## Etap 1 — pionowy MVP ✅ (backend) / 🟡 (urządzenie)
**Kryterium:** polecenie tekstowe tworzy zadanie w bazie, UI pokazuje prawdziwy rezultat — ✅ (test demo PL, A01–A13).
Pozostało: uruchomienie Development Build na iOS/Android z prawdziwym Supabase; test fizyczny powiadomień (A15) i offline (A11).

## Etap 2 — głos ElevenLabs 🔑
- [x] Endpoint tokenu, VoiceProvider, client tools, webhook, użycie
- [ ] Konfiguracja agenta w ElevenLabs (prompt PL, narzędzia, webhook) — wymaga klucza
- [ ] Test na iOS i Android: polskie liczebniki/daty/nazwiska, barge-in, słuchawki, utrata sieci, brak zgody na mikrofon (A14)
**Kryterium:** głos tworzy notatkę, zadanie i przypomnienie, użytkownik może je znaleźć i usunąć.

## Etap 3 — wykonawca i pierwsza automatyzacja 🟡
- [x] Trwała kolejka, approval, powiadomienia o wyniku zgody, STOP ALL, harmonogram planu dnia
- [ ] Jedna integracja kalendarza lub poczty (Google Calendar lub Gmail) — wymaga klientów OAuth
- [ ] App Intents / Android App Shortcuts (podstawowe), share sheet (Capture)
- [ ] Testy bezpieczeństwa rozszerzone (SSRF przy research, upload), testy offline na urządzeniu

## Etap 4 — beta
Stabilizacja audio, audyt dostępności (VoiceOver/TalkBack), budżety kosztów i alerty, Sentry z filtrowaniem PII, metryki p50/p95, polityki prawne (weryfikacja prawnika), TestFlight + Google Play internal testing, feedback dorosłych użytkowników. **Bez publikacji bez zgody właściciela.**

## Etap 5 — V1
Inbox (Gmail/Graph), projekty i kalendarz (widoki), briefing z pogodą/dojazdami, dokumenty, research, wiele firm + CRM, automatyzacje warunkowe, Focus, Capture, Vision, Twin, Teach, subskrypcje (RevenueCat), embeddingi pamięci.

## Etap 6 — V2
Telefonia (ElevenLabs + Twilio/SIP), marketplace Skills, zespoły, marketing, finanse, smart home, Autopilot DAG, VERO VoiceOS, pakiety branżowe, panel admin.

## Najbliższe kroki (sesja 2)
1. Podłączyć projekt Supabase dev → `supabase db reset` na migracjach (weryfikacja poza shimem).
2. Klucze ElevenLabs → konfiguracja agenta wg `ELEVENLABS_SETUP.md` → test głosowy demo PL.
3. EAS Development Build iOS/Android → testy A11/A14/A15.
4. Ekran Focus + WorkspaceSwitcher + preferencje powiadomień per kategoria.
5. Google Calendar (odczyt) jako pierwsza integracja.
