# Bezpieczeństwo i model zagrożeń

## Klasy ryzyka (spec §43) — implementacja `packages/domain/src/policy/policy.ts`
| Klasa | Przykłady | Reguła |
|---|---|---|
| R0 | odczyt publiczny | dozwolone |
| R1 | odczyt prywatny, zapis wewnętrzny (notatka, zadanie, przypomnienie, pamięć) | od poziomu 2 (Sekretarz); poziom 1 = tylko propozycje |
| R2 | odwracalna zmiana w podłączonej usłudze | poziom ≥3 lub jednorazowa zgoda |
| R3 | e-mail, publikacja, udostępnienie, usunięcie zewnętrzne, połączenie, zobowiązanie | **zawsze** zgoda związana z hashem payloadu, TTL 15 min, jednorazowa |
| R4 | płatności, przelewy, omijanie zabezpieczeń | zawsze odmowa |

Dodatkowo każda decyzja uwzględnia: STOP ALL, rolę w workspace (viewer = tylko odczyt), wymaganą integrację i jej bieżący status — sprawdzane **przy każdym kroku**, także przy wykonaniu po zgodzie.

## Zagrożenia i mitigacje (z testami)
| Zagrożenie | Mitigacja | Test |
|---|---|---|
| Prompt injection w treści (e-mail/notatka) | router działa tylko na poleceniu użytkownika; treść zapisywana jako dane; planer LLM z instrukcją „dane ≠ polecenia”; R3 wymaga zgody w UI | A09 |
| Confused deputy / fałszywy `run_id` | executor weryfikuje `agent_runs.user_id` i workspace | `security.test.ts` |
| Eskalacja przez parametry modelu (`user_id` w input) | schematy `.strict()`, tożsamość tylko z JWT | A09 |
| Cudzy workspace w nagłówku | weryfikacja członkostwa → 403 | A10 |
| Obejście API bezpośrednio do bazy | RLS na wszystkich tabelach; tabele systemowe bez polityk zapisu dla klienta; `anon` bez dostępu | A10 (RLS) |
| Ponowne użycie / podmiana zgody | hash payloadu, status `consumed`, unieważnienie zatwierdzane w transakcji przed błędem | A07 |
| Duplikaty po timeout | `action_idempotency` (klucz + hash żądania), idempotencja polecenia, `client_id` | A08 |
| Zatrzymanie agentów | STOP ALL: blokada w policy, anulowanie kroków/zgód/automatyzacji/zadań kolejki | A12 |
| Cofnięcie integracji | status `revoked`, usunięcie poświadczeń, unieważnienie oczekujących zgód | A13 |
| Sekrety w pamięci AI | klasyfikator odrzuca hasła/PIN/karty/klucze; dane wrażliwe tylko po zgodzie | `commands.test.ts` |
| Webhook replay / fałszywy podpis | HMAC SHA-256 (`t.body`), okno 30 min, deduplikacja `webhook_events` | `security.test.ts` |
| Wyciek danych w logach | redakcja nagłówków auth, brak logowania treści, sanitizacja błędów (bez SQL/stack) | przegląd kodu |
| Brute force / nadużycie | `@fastify/rate-limit` per token/IP | konfiguracja |
| Push na lock screen | wrażliwe przypomnienia z ogólną treścią domyślnie | `worker.test.ts` |

## Zasady sekretów
- Klucze ElevenLabs, Anthropic, service role, OAuth — wyłącznie po stronie serwera (env / secrets manager). `.env.example` bez wartości.
- Klient: tylko `EXPO_PUBLIC_SUPABASE_ANON_KEY` (działa zgodnie z RLS) i URL API.
- Tokeny OAuth (V1): `private.integration_credentials` — szyfrowanie po stronie serwera (KMS), brak grantów dla ról klienckich.

## Do zrobienia przed betą
- [ ] Dependency scanning i secret scanning w CI (np. `pnpm audit`, gitleaks)
- [ ] Ochrona SSRF i allowlista hostów przy pierwszym fetch (Research/Documents)
- [ ] Walidacja uploadu (rozmiar, typ, malware) przy Documents/Vision
- [ ] Ponowne uwierzytelnienie dla wrażliwych działań (biometria platformowa)
- [ ] Test penetracyjny RLS na prawdziwym Supabase (PostgREST)
- [ ] Rotacja kluczy i runbook incydentu
