# Prywatność — założenia techniczne i lista do weryfikacji prawnej

> Dokument techniczny, **nie** polityka prywatności ani porada prawna. Przed premierą wymaga weryfikacji prawnika (RODO, AI Act, polityki App Store / Google Play).

## Wdrożone (privacy by design)
- Onboarding 18+ z zapisem zgód (`consent_records`: typ, wersja dokumentu, data, cofnięcie).
- Pamięć opt-in, tryb rozmowy bez pamięci („Nie zapisuj tego”), wyłączanie kategorii, przegląd/edycja/eksport/usunięcie.
- Dane wrażliwe (zdrowie, religia, orientacja, poglądy, identyfikatory) w pamięci tylko po osobnej zgodzie; cofnięcie zgody usuwa je. Sekrety (hasła, PIN, karty, klucze) nigdy nie są zapisywane.
- **Surowe audio nie jest przechowywane** przez VERO. Głos przetwarza ElevenLabs w czasie rozmowy (podmiot przetwarzający — DPA do zawarcia).
- Usunięcie wpisu pamięci: treść nadpisywana (tombstone), embedding usuwany (trigger), wpis znika z wyszukiwania.
- Usunięcie konta: zatrzymanie agentów i automatyzacji, anulowanie kolejki, odwołanie urządzeń i poświadczeń integracji, kaskadowe usunięcie danych. Kopie zapasowe Supabase: wygasają zgodnie z planem projektu (domyślnie do 7–30 dni zależnie od planu — **do potwierdzenia**). Nie deklarujemy usunięcia u dostawców bez potwierdzenia.
- Eksport wszystkich danych (`GET /v1/account/export`), eksport pamięci, eksport notatek MD/TXT.
- Brak danych wrażliwych na ekranie blokady domyślnie.
- Uprawnienia systemowe w kontekście (mikrofon przy pierwszej rozmowie, powiadomienia na żądanie). Zablokowane uprawnienia Android: kontakty, lokalizacja, nakładki.

## Retencja (domyślna, konfigurowalna)
| Dane | Domyślnie |
|---|---|
| Surowe audio | nie przechowujemy |
| Transkrypcje / wiadomości | `transcript_retention_days = 30` (job czyszczący — **do wdrożenia**, Etap 4) |
| Audyt | bez treści; retencja do ustalenia (propozycja 12 mies.) |
| Pamięć | do usunięcia przez użytkownika / `expires_at` |

## Lista do weryfikacji prawnej przed premierą
- [ ] Role: administrator (operator VERO) / podmioty przetwarzające (Supabase, ElevenLabs, Anthropic, Expo, Sentry) — umowy DPA, lokalizacja danych, transfery poza EOG (SCC/DPF)
- [ ] Podstawy prawne per cel; ocena DPIA (profilowanie preferencji, dane wrażliwe, głos)
- [ ] AI Act: obowiązki przejrzystości (informacja o AI — wdrożona w onboardingu i prompcie agenta)
- [ ] Nagrywanie rozmów / telefonia (V2), marketing (zgody)
- [ ] App Store Review Guidelines (AI, subskrypcje, uprawnienia mikrofonu, 18+), Google Play policies (Data safety)
- [ ] Polityka prywatności i regulamin (PL/EN), procedura obsługi praw osób (dostęp, sprostowanie, usunięcie, przenoszenie, sprzeciw)
