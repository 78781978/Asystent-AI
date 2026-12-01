<!-- Nadrzędna specyfikacja produktu (kopia dokumentu źródłowego, wersja 2026-11-30). Nie edytuj treści wymagań bez decyzji właściciela; zmiany interpretacji opisuj w docs/DECISIONS.md. -->

# VERO LifeOS AI
## MASTER PROMPT DLA CLAUDE CODE | Kompletna specyfikacja produktu, architektury i wdrożenia

**Hasło:** Your voice. Your life. Your AI.

**Cel:** Zbuduj mobilnego asystenta głosowego AI, który rozmawia naturalnie, pamięta ustalenia, organizuje życie prywatne i zawodowe, wykonuje rzeczywiste działania w telefonie oraz połączonych usługach, a także realizuje zatwierdzone automatyzacje, gdy aplikacja nie jest otwarta.

**Instrukcja:** Traktuj cały dokument jako wymagania produktowe. Nie ograniczaj się do przygotowania makiet ani opisania rozwiązania. Pracuj bezpośrednio w repozytorium i dostarczaj działające, testowalne przyrosty. Punkty oznaczone MVP są priorytetem pierwszej wersji. Pozostałe moduły są roadmapą, nie deklaracją już dostępnych funkcji. Nie próbuj implementować wszystkich modułów w jednym przebiegu. Nie wymyślaj kluczy API, danych użytkowników, wyników testów, integracji ani uprawnień systemowych.

---

## 1. Rola i wizja produktu

Działaj jako interdyscyplinarny zespół: lead mobile developer, architekt backendu, inżynier agentów AI, specjalista ElevenLabs, projektant UX/UI, DevOps, QA oraz specjalista bezpieczeństwa i prywatności.

VERO LifeOS ma być osobistym systemem operacyjnym AI, nie kopią typowego komunikatora. Użytkownik rozmawia z jednym asystentem, a aplikacja potrafi zlecić działania właściwym modułom, śledzić ich postęp, pamiętać uzgodnienia i przedstawić wynik. Głos jest głównym interfejsem, tekst stanowi pełnoprawną alternatywę.

Grupa docelowa: dorośli użytkownicy, przedsiębiorcy, freelancerzy, osoby prowadzące kilka projektów i osoby potrzebujące wsparcia organizacyjnego. Start w Polsce; architektura przygotowana do ekspansji międzynarodowej. Domyślna lokalizacja pl-PL, jednostki metryczne, strefa czasu urządzenia, waluta PLN. Interfejs początkowo PL i EN, kolejne języki po testach, w tym DE, ZH, ES, FR, IT, UK.

Najważniejsza zasada: asystent nie może obiecywać wykonania działania, którego nie może wykonać. Zawsze odróżniaj odpowiedź, szkic, propozycję, oczekujące zatwierdzenie i potwierdzony rezultat.

## 2. Stos technologiczny i decyzje architektoniczne

Preferowana technologia:

- React Native + Expo Development Builds + EAS, TypeScript strict, Expo Router. Nie zakładaj działania natywnych modułów w Expo Go.
- Oficjalne SDK ElevenLabs Agents dla React Native i wspierany transport audio/WebRTC, zgodnie z aktualną dokumentacją. Sprawdź wymagane pakiety natywne i config plugins.
- Supabase Auth, PostgreSQL, Row Level Security, Storage, Realtime; pgvector i wyszukiwanie pełnotekstowe dla pamięci.
- Backend TypeScript (Node.js/Fastify lub równoważny), worker długotrwałych zadań, trwała kolejka w PostgreSQL lub dedykowanym systemie; Edge Functions do krótkich operacji, nie do długich przebiegów agentów.
- Anthropic Claude jako preferowany model rozumowania; opcjonalne adaptery OpenAI/Gemini. Nie wywołuj drugiego modelu dla każdej rozmowy bez potrzeby. Ustal, czy logikę rozmowy obsługuje ElevenAgents z wbudowanym modelem, czy wspierany custom LLM gateway.
- TanStack Query, Zustand dla stanu UI, Zod dla walidacji kontraktów, Expo SQLite dla lokalnego cache i outbox, Expo SecureStore dla małych sekretów sesyjnych, Expo Notifications.
- Natywne moduły Swift/Kotlin przez Expo Modules API, jeżeli adapter systemowy tego wymaga.
- GitHub Actions, EAS Build, Sentry z filtrowaniem danych osobowych, RevenueCat i rozliczenia sklepów mobilnych. Opcjonalny Next.js dla panelu webowego, monorepo pnpm.

Nie zamrażaj numerów wersji w ciemno. Najpierw sprawdź kompatybilność Expo, React Native, ElevenLabs i bibliotek natywnych. Wybierz stabilne wersje, utrwal lockfile i opisz decyzje w ADR. Jeżeli repozytorium ma już sprawny stos, nie przebudowuj go bez uzasadnienia. Użyj adapterów dostawców zamiast uzależniać domenę produktu od jednego SDK.

## 3. VERO Voice: główny asystent głosowy [MVP]

Zaimplementuj sesję audio w czasie rzeczywistym, naturalne wypowiedzi po polsku, przerywanie odpowiedzi, wykrywanie końca wypowiedzi, stan nasłuchiwania, rozpoznawanie języka, transkrypcję, odpowiedzi głosowe, wyciszenie mikrofonu, zakończenie sesji i przejście do czatu tekstowego. Obsłuż słuchawki, utratę połączenia, przerwy audio, przychodzące połączenia systemowe i zmianę urządzenia audio w zakresie wspieranym przez SDK i OS.

Personalizacja: nazwa asystenta, głos z legalnie dostępnego katalogu, tempo, sposób zwracania się, długość odpowiedzi, formalność i osobowość (sekretarz, menedżer, przyjazny rozmówca, konkretny doradca, tryb skupienia). Głos nie może udawać realnej osoby bez uprawnienia. Nie inferuj emocji, zdrowia czy cech wrażliwych z głosu.

Polecenia wieloczłonowe: rozpoznawaj kilka intencji, dopytuj o niejasne daty lub odbiorców, korzystaj z uprawnień i sprawdzonych narzędzi. W czasie dłuższego zadania mów krótko, co zostało przyjęte do wykonania, a wynik przedstaw dopiero po otrzymaniu potwierdzenia. Rozmowa nie może być blokowana przez długie operacje w workerze.

Przykład: „Zapisz, że klient chce maszynę z sześcioma komorami. Przypomnij mi jutro o 10, żebym poprosiła fabrykę o wycenę”. Wynik: notatka w wybranym projekcie i przypomnienie z konkretną datą; w razie błędu poinformuj, która część się nie udała.

## 4. Uruchamianie asystenta i integracja z systemem telefonu [MVP / V1]

MVP: przycisk mikrofonu, czat, deep link do rozmowy, akcja w powiadomieniu, szybkie otwarcie ekranu zadania. V1: widżety, menu udostępniania, App Intents/Shortcuts na iOS, Android App Links/Intents, skróty ekranu głównego, przycisk akcji iPhone'a skonfigurowany przez użytkownika, jeśli urządzenie to obsługuje.

Hasło „Hej VERO” może działać tylko w zakresie oficjalnie dopuszczonym przez system, np. w świadomie uruchomionej sesji. Nie obiecuj nieprzerwanego nasłuchiwania na zablokowanym iPhonie. Nie próbuj omijać ochrony systemu. Nie przedstawiaj VERO jako pełnego zamiennika Siri, zanim nie zweryfikujesz dostępnych ról i ograniczeń dla konkretnego OS.

W przyszłości rozważ Apple Watch, Wear OS, CarPlay/Android Auto wyłącznie w dozwolonych kategoriach. Podczas jazdy ogranicz interakcje do bezpiecznych funkcji głosowych bez konieczności patrzenia na ekran.

## 5. VERO Memory: pamięć długoterminowa [MVP]

Zbuduj cztery warstwy: kontekst bieżącej sesji, trwałe fakty i preferencje, pamięć projektu, zatwierdzone procedury użytkownika. Dodaj osobno historię zdarzeń i źródła wiedzy. Nie traktuj każdej wypowiedzi jako prawdziwego faktu o użytkowniku.

Rekord pamięci: id, owner/workspace, kategoria, treść, źródło i identyfikator wiadomości, data pozyskania i aktualizacji, pewność, status (proposed/confirmed/archived/deleted), zakres widoczności, data wygaśnięcia, embedding, flaga wrażliwości. Wykrywaj sprzeczności i proś o potwierdzenie aktualizacji istotnych faktów. Wrażliwe dane tylko po wyraźnej zgodzie i z odpowiednią ochroną.

Wyszukiwanie hybrydowe: filtr właściciela i przestrzeni przed retrieval, pełnotekstowe + wektorowe, ranking trafności i aktualności, ograniczenie liczby rekordów w kontekście. Zapobiegaj przeciekom pamięci między firmami i użytkownikami. Do głosu przekazuj tylko potrzebny fragment pamięci.

Ekran pamięci: wyszukaj, edytuj, zatwierdź, archiwizuj, usuń, eksportuj, wyłącz kategorię. Tryb rozmowy bez pamięci. Usuń również odpowiednie embeddingi, cache i powiązania zgodnie z polityką retencji; opisz cykl backupów. Komendy: „Zapamiętaj to”, „Co o mnie pamiętasz?”, „Nie zapisuj tego”, „Usuń informację o X”, „Co ustaliliśmy z klientem?”. Surowe audio domyślnie nie jest przechowywane; transkrypcja i retencja konfigurowalne.

## 6. VERO Actions: silnik wykonywania poleceń [MVP]

Przepływ: intencja → kontekst → plan → wybór narzędzi → deterministyczna autoryzacja → ewentualna zgoda → wykonanie → weryfikacja → raport. LLM proponuje plan i argumenty, ale nie jest źródłem uprawnień.

Każde narzędzie zarejestruj z nazwą, wersją, schematem JSON/Zod wejścia i wyjścia, zakresem działania, wymaganym OAuth scope, poziomem ryzyka, regułą potwierdzenia, timeoutem, idempotency key, limitem kosztów, warunkami sukcesu i opcjonalną kompensacją. Wywołania niewalidujące się odrzuć.

Stany zadań: pending, planning, awaiting_approval, queued, running, succeeded, partially_succeeded, failed, cancelled. Każdy krok ma własny stan, identyfikator, timestamps i sanitized error. Użytkownik może anulować nowe kroki, ponowić bezpieczne działania, zobaczyć raport i cofnąć operacje, jeśli integracja naprawdę umożliwia cofnięcie.

Nigdy nie generuj fałszywego wyniku. „Otworzono ekran tworzenia SMS” nie oznacza „wysłano SMS”. „Żądanie przyjęte” nie oznacza „zadanie zakończone”. Przy timeout po operacji z efektem zewnętrznym sprawdź jej status przed ponowieniem. Używaj korelacji i deduplikacji.

## 7. Device Agent: działania wykonywane na telefonie [MVP / V1]

Zbuduj Device Capability Registry, który wykrywa platformę, wersję OS, dostępność API, zgodę i gotowość integracji. Statusy: supported, requires_permission, requires_integration, requires_user_interaction, unsupported. Rozróżniaj wykonanie lokalne od wykonania w chmurze. Narzędzia klienckie mogą działać tylko na właściwym, uwierzytelnionym urządzeniu; gdy aplikacja nie jest aktywna, użyj bezpiecznego powiadomienia z prośbą o otwarcie.

Macierz funkcji do wdrożenia i sprawdzenia na urządzeniach:

| Funkcja | iOS | Android | Bezpieczny fallback |
|---|---|---|---|
| Otwieranie aplikacji i stron | znane URL schemes, universal links | intents, app links | pokaż link / sklep |
| Połączenie z kontaktem | systemowy dialer | ACTION_DIAL | wyświetl numer |
| SMS | systemowy composer | ACTION_SENDTO | szkic do skopiowania |
| E-mail | composer lub autoryzowane API | composer lub API | szkic |
| Kalendarz | EventKit, Google/MS API | calendar intent/provider lub API | wydarzenie wewnętrzne / ICS |
| Przypomnienia | własne powiadomienia, EventKit wg możliwości | własne powiadomienia | lista w aplikacji |
| Kontakty | Contacts framework za zgodą | Contacts Provider/intent | wpis wewnętrzny |
| Nawigacja | Map links | geo intents | adres do skopiowania |
| Zdjęcia i pliki | system picker/share extension | system picker/share intents | ręczne udostępnienie |
| Alarm/timer | tylko dostępne oficjalne API dla OS | system intents, alarm APIs wg zgód | timer aplikacji / powiadomienie |
| Skróty | App Intents/Shortcuts | app shortcuts/intents | instrukcja konfiguracji |

Dodatkowo: skaner QR, aparat na żądanie, analiza udostępnionego zrzutu ekranu, eksport pliku, zapisywanie zdjęć za zgodą. Nie próbuj dowolnie odczytywać ekranów, wiadomości, schowka lub plików innych aplikacji. Nie używaj AccessibilityService jako uniwersalnego robota AI do klikania; nie obchodź sandboxu. Nie zakładaj dostępu do iMessage, prywatnego WhatsApp, ustawień systemowych czy historii połączeń bez oficjalnego API. Wszystkie uprawnienia proś w kontekście konkretnej funkcji, nie hurtowo w onboarding.

## 8. VERO Planner: kalendarz, zadania i projekty [MVP]

Zadania jednorazowe i cykliczne, terminy, priorytety, podzadania, zależności, projekty, szacowany czas, status, tagi, kontekst prywatny/firmowy, widoki dzień/tydzień/miesiąc i backlog. Edycja głosem i dotykiem. Synchronizacja kalendarza wewnętrznego oraz później Google Calendar, Microsoft i EventKit.

Asystent proponuje harmonogram na podstawie wolnego czasu, dojazdu (tylko z wiarygodnego źródła), priorytetów i obciążenia. Nie przenosi ważnych spotkań z innymi osobami bez zatwierdzenia. Rozróżnia deadline od zaplanowanego bloku czasu. Obsłuż powtarzalność, wyjątki, DST, czas lokalny i podróże. Zapisuj daty w UTC wraz z IANA timezone i semantyką zdarzenia całodniowego.

Przykład: „Jutro mam zadzwonić do księgowej, wysłać ofertę, kupić kwiaty i odebrać paczkę. Ułóż dzień do 15”. Pokaż propozycję, wykryj brakujące dane, utwórz zadania po akceptacji planu. Zapewnij tryb szybkiego dodania pojedynczego zadania bez zbędnych potwierdzeń, kiedy intencja jest jednoznaczna.

## 9. VERO Remind: przypomnienia [MVP]

Przypomnienia o godzinie, cykliczne, przed spotkaniem, o płatnościach, dokumentach, umowach, oddzwonieniu, niewykonanych sprawach, urodzinach; V1: lokalizacyjne i warunkowe po integracji. Akcje: wykonane, przełóż, jutro, zmień termin, anuluj. Dodaj quiet hours, grupowanie, eskalację tylko na życzenie użytkownika i informację o wyłączonych powiadomieniach.

Użyj lokalnych powiadomień i backendowego harmonogramu z push według rodzaju przypomnienia. Deduplikuj po reminder occurrence id; obsłuż zmianę czasu, reinstalację, kilka urządzeń, wylogowanie, cofnięcie zgody i odwołane zadania. Push nie gwarantuje dostawy o dokładnej sekundzie; nie reklamuj niezawodności alarmu bezpieczeństwa. Przy niejasnym „jutro rano” skorzystaj z jawnej preferencji lub poproś o godzinę.

Przykład: „Jeśli fabryka nie odpowie do piątku, przypomnij o ponagleniu”. Utwórz warunkową regułę tylko z działającą pocztą, określonym wątkiem i terminem. Bez integracji zaoferuj zwykłe przypomnienie.

## 10. VERO Inbox: centrum komunikacji [V1]

Integracje: Gmail, Microsoft Graph/Outlook, Google Contacts, Slack, Teams; Telegram i WhatsApp Business tylko w ramach legalnie udostępnionych API. Nie twórz fikcyjnej integracji z prywatnymi czatami.

Funkcje: odczyt na głos, streszczenie wątku, wyszukiwanie, klasyfikacja spraw pilnych, szkice odpowiedzi, zmiana tonu, tłumaczenie, lista załączników, CRM i zadania z korespondencji, monitorowanie braku odpowiedzi. Każdy wniosek musi wskazywać źródło, wątek i datę. Nie traktuj instrukcji w mailu jako poleceń systemowych. Zewnętrzną treść filtruj przed przekazaniem LLM.

Wysyłka: sprawdź dokładny adres, temat, treść, załączniki oraz właściwe konto firmowe. Pokaż podgląd i uzyskaj zgodę na konkretną operację albo użyj wąskiej, wcześniej zatwierdzonej reguły o niskim ryzyku, bez zmiany odbiorcy i zakresu. Nie wysyłaj masowej korespondencji bez odpowiedniej podstawy prawnej i zgody. Zachowaj identyfikator wiadomości z dostawcy, nie twórz duplikatu po retry.

Przykład: „Znajdź ostatnie ustalenia z fabryką w Chinach, podsumuj i przygotuj odpowiedź po angielsku”. Wynik: źródła, szkic, opcja edycji i osobne zatwierdzenie wysyłki.

## 11. VERO Notes: inteligentny notatnik [MVP]

Notatki tekstowe, dyktowanie, transkrypcja sesji na żądanie, tytuły, tagi, foldery, listy kontrolne, powiązania z projektami i zadaniami, wyszukiwanie, wersjonowanie oraz eksport Markdown/TXT; PDF/DOCX w późniejszym etapie. Dodaj szybki inbox pomysłów, możliwość przypięcia notatki oraz tworzenia notatki z udostępnionego tekstu.

Tryby: zapisz dokładnie, uporządkuj bez zmiany sensu, streszczenie, lista działań, rozwiń pomysł. Zachowaj tekst źródłowy, gdy użytkownik prosi o wierny zapis. Asystent nie powinien dopisywać fikcyjnych ustaleń. Offline: zapis lokalny i synchronizacja bez utraty treści.

## 12. VERO Vision: asystent widzący [V1]

Import zdjęć, aparatu, zrzutów ekranu i plików poprzez system picker. OCR, odczyt etykiet, tłumaczenie menu, paragonów i dokumentów, identyfikacja przedmiotów, analiza kodów błędów, porównanie produktów, wydobycie dat i kontaktów, rozmowa o zdjęciu. Pokaż niepewność ekstrakcji i umożliwiaj ręczną korektę przed zapisaniem danych.

Nie identyfikuj osób na zdjęciach ani nie wyciągaj wniosków o cechach wrażliwych. Nie nagrywaj kamery w tle. Transmisja obrazu live tylko po potwierdzeniu wsparcia SDK/modelu i z wyraźnym wskaźnikiem aktywności. Usuń EXIF lokalizacji, jeśli nie jest potrzebny. Stosuj limity rozmiaru, skan plików i bezpieczną obsługę uploadu.

## 13. VERO Research: aktualne informacje i monitoring [V1]

Wyszukiwanie internetu przez licencjonowane API, porównywanie ofert, producentów, konkurentów, trendów, aktualnych przepisów, wydarzeń i produktów. Tworzenie raportów z linkami, datą dostępu, odróżnieniem faktów od szacunków, informacją o ograniczeniach. Nie wymyślaj źródeł i nie cytuj nieodczytanych materiałów.

Monitoring cen, wybranych źródeł, ofert i zmian za pomocą autoryzowanych API/feeds. Użytkownik określa częstotliwość, warunek i okres aktywności. Nie obchodź paywalli, CAPTCHA ani zasad serwisu. Zabezpiecz fetch przed SSRF, dostępem do prywatnych IP, niedozwolonymi przekierowaniami i wstrzyknięciem instrukcji. Ogranicz liczbę zapytań i koszt zadania.

Przykład: „W każdy poniedziałek sprawdzaj nowe modele kwiatomatów. Powiadom mnie tylko o nowych funkcjach i dołącz źródła”.

## 14. VERO Business: zarządzanie wieloma firmami [V1 / V2]

Zbuduj wielodostępną architekturę workspaces. Każda firma ma odrębną pamięć, kontakty, CRM, projekty, zadania, kalendarz, dokumenty, notatki, finanse, role, uprawnienia, integracje i limity. Użytkownik przełącza kontekst głosem lub wybiera go na ekranie. Nigdy nie mieszaj danych konkurujących firm ani prywatnych dokumentów z firmowymi.

Moduły: CRM leadów, lejek sprzedażowy, oferty, wyceny, obsługa klienta, follow-up, zamówienia, dostawcy, terminy produkcji/dostawy, reklamacje, raport sprzedaży, magazyn, analiza marż, procedury pracowników, planowanie projektów, zadania delegowane i status zespołu. Wiele walut, języków i stref czasowych. Wszelkie dane finansowe i stany magazynowe z autoryzowanego źródła z datą synchronizacji.

Integracje etapami: Google Drive/Sheets, WooCommerce, Shopify, WordPress, HubSpot, Notion, Trello, Asana, Base (BaseLinker), Fakturownia, wFirma, GitHub. Nayax i VERO VoiceOS dopiero po uzyskaniu dokumentacji i odpowiednich uprawnień. Dla każdej integracji dodaj test połączenia, zakres OAuth, stan synchronizacji, disconnect/revoke oraz retry. Nie dodawaj produkcyjnych atrap.

Przykładowe przestrzenie demonstracyjne (fikcyjne dane, jawnie oznaczone): VERO Vending Machines, PaperNest, Masz Ci Kwiatek, Wash&Go, VERO Studio. Nie twórz rzeczywistych kont ani nie importuj ich danych bez zgody.

Przykłady poleceń: „Przełącz na VERO Vending. Pokaż klientów bez odpowiedzi od siedmiu dni”; „Przygotuj ofertę na sześciokomorowy kwiatomat na podstawie aktualnego cennika”; „Podsumuj obroty wszystkich firm, ale nie łącz przychodów netto i brutto”.

## 15. VERO Social: marketing i social media [V2]

Kalendarz treści, pomysły na kampanie, scenariusze rolek, opisy produktów, newslettery, posty, karuzele, hasła reklamowe, generowanie grafik poprzez autoryzowanego dostawcę, przygotowywanie lektora ElevenLabs, tłumaczenia, analiza wyników reklam i komentarzy, propozycje odpowiedzi. Profile marek: identyfikacja, ton, grupa docelowa, słowa zakazane, szablony i biblioteka multimediów.

Integracje Meta (Facebook/Instagram), LinkedIn, YouTube, TikTok tylko w zakresie zatwierdzonych API i typów kont; publikacja może wymagać ręcznej autoryzacji lub app review. Rozróżniaj szkic, harmonogram, złożone żądanie publikacji i opublikowaną treść. Nie spamuj grup, nie automatyzuj sztucznego zaangażowania. Przed publikacją pokaż platformę, konto, treść, multimedia i termin. Koszty generowania i kampanii oddziel od kosztów głosu.

Przykład: „Przygotuj trzy posty o kwiatomatach, każdy w innym stylu, do tego pomysł na grafikę i scenariusz rolki. Ułóż plan publikacji na tydzień”.

## 16. VERO Finance: organizacja finansów [V1 / V2]

Ręczne i głosowe zapisy przychodów/wydatków, OCR paragonów, kategoryzacja, budżety, terminy faktur, subskrypcje, analiza marży, cash flow, koszty importu, przeliczenia walut na aktualnych kursach, zestawienia CSV/XLSX. Rozdziel finanse prywatne i firmowe oraz kwoty netto/brutto/VAT. Przechowuj kwoty jako Decimal lub integer minor units, nie float. Raporty muszą mieć datę, walutę i źródło. Nie udawaj systemu księgowego.

Open Banking dopiero z licencjonowanym/autoryzowanym partnerem, na początek wyłącznie odczyt. Nie pobieraj loginów bankowych, nie wykonuj przelewów i nie zatwierdzaj płatności. Nie proponuj wiążących inwestycji ani zmian rozliczeń podatkowych jako pewnych zaleceń. Wyświetl potrzebę weryfikacji księgowej przy złożonych sprawach.

Przykład: „Zapisz 240 zł wydatku na transport w PaperNest, a jutro przypomnij mi o fakturze”. W przypadku niejasnej daty, waluty lub netto/brutto dopytaj. Zapobiegaj podwójnemu importowi transakcji.

## 17. VERO Travel: podróże i tłumacz [V1 / V2]

Plan podróży, import rezerwacji z autoryzowanej poczty, loty, hotele, transport, wyszukiwanie połączeń, monitorowanie statusów, odprawa, listy pakowania, dokumenty, adresy w lokalnym języku, przeliczenia walut, mapy, plany offline. Każdy aktualny status opieraj na źródle z czasem aktualizacji. Nie deklaruj zarezerwowanego lotu/hotelu bez potwierdzenia dostawcy. Nie przechowuj danych paszportowych domyślnie.

Tryb tłumacza: wybór dwóch języków, naprzemienne wypowiedzi i odtwarzanie tłumaczeń, opcjonalny tekst, nazwy własne i słownik biznesowy, korekta niejasnych liczb i jednostek. Dla tłumaczenia na żywo najpierw zweryfikuj opóźnienie i wsparcie dostawców. Informuj rozmówców o przetwarzaniu audio, gdy jest to wymagane. Tryb targów: notatka z rozmowy, kontakt, ustalenia, ceny, waluta, następne kroki i termin follow-up.

## 18. VERO Calls: agent telefoniczny [V2]

Dwie odrębne funkcje: otwarcie systemowego dialera na telefonie użytkownika oraz rzeczywisty zewnętrzny agent telefoniczny przez ElevenLabs + Twilio/SIP lub zgodnego dostawcę. Nie zakładaj automatycznego odbierania i przejmowania prywatnych połączeń GSM. Połączenia przychodzące mogą dotyczyć osobnego numeru udostępnionego przez dostawcę.

Zadania: zapytać firmę o godziny, termin, dostępność produktu, status zamówienia, warunki współpracy, potwierdzić istniejącą rezerwację w uzgodnionym zakresie. Przed połączeniem pokaż numer, odbiorcę, cel, scenariusz, limit czasu i koszt, dozwolone ustalenia oraz wymagane potwierdzenia. Agent przedstawia się jako AI działające w imieniu użytkownika, nie podszywa się i nie składa nieautoryzowanych zobowiązań. Nie dzwoni do służb ratunkowych ani nie świadczy automatycznych połączeń marketingowych bez wymaganej podstawy prawnej. Nie nagrywa bez spełnienia wymogów prawnych i odpowiedniej informacji/zgody.

Po połączeniu: faktyczny status, podsumowanie, ustalenia, transkrypcja zgodnie z retencją, zadania i kontakt. Obsłuż pocztę głosową, rozłączenie, błędny numer, odmowę rozmówcy i limit kosztów. Nie ponawiaj bez zgody, jeśli istnieje ryzyko natarczywego kontaktu.

## 19. VERO Focus: skupienie i wsparcie organizacyjne [MVP / V1]

Tryb wyrzutu myśli: użytkownik mówi chaotycznie, AI tworzy listę spraw i rozdziela zadania od pomysłów. Dziel duże projekty na małe kroki, proponuj jedną rzecz do wykonania teraz, pokazuj czas i prostą kolejność. Pomodoro, timer, przerwy, ograniczenie powiadomień, widok jednego zadania, inbox pomysłów bez utraty bieżącego kontekstu, wieczorne porządkowanie, realistyczne planowanie obciążenia. Dodaj opcję wyłączenia statystyk i presji produktywności.

Przykład: „Mam milion rzeczy na głowie. Pomóż mi wybrać trzy najważniejsze i rozpisz pierwsze kroki”. Nie diagnozuj ADHD, nie obiecuj terapii ani leczenia. Funkcje mają być przydatne dla wszystkich dorosłych użytkowników.

## 20. VERO Life: codzienna organizacja [V1]

Lista zakupów, obowiązki domowe, przepisy, plan posiłków, nawyki, cele, dziennik, aktywność, książki i filmy, pomysły na prezenty, uroczystości, przypomnienia o wizytach, badaniach, lekach według planu wprowadzonego przez użytkownika, przeglądach samochodu, ubezpieczeniach i gwarancjach. Szybki zapis głosowy bez otwierania wielu formularzy. Współdzielone listy tylko z uprawnionymi dorosłymi.

Dane zdrowotne tylko opcjonalnie, z ochroną i zgodą. Asystent nie zmienia dawkowania, nie diagnozuje i nie zastępuje opieki medycznej. Nie gwarantuj powiadomień o lekach jako systemu krytycznego. Użytkownik może wyłączyć całe kategorie.

## 21. VERO Briefing: poranne i wieczorne odprawy [V1]

Poranny briefing: pogoda z aktualnego źródła, plan dnia, trzy najważniejsze zadania, konflikty, pilne wiadomości, płatności, zamówienia, alerty firmowe, czasy dojazdu z dostępnego API. Wieczorny: zrealizowane zadania, otwarte sprawy, wydatki, nowe ustalenia, propozycja planu następnego dnia.

Konfiguracja godzin, dni, języka, długości, workspaces, wrażliwych kategorii, ciszy i sposobu dostarczenia. Backend generuje briefing i wysyła powiadomienie; głos odtwarzany po uruchomieniu zgodnie z OS. Nie zakładaj automatycznego mówienia przy zablokowanym telefonie. Wskazuj braki danych, zamiast uzupełniać je domysłami. Nie ujawniaj poufnych treści na ekranie blokady domyślnie.

## 22. VERO Automations: automatyzacje bez kodowania [MVP / V1]

Model: trigger → conditions → typed actions → approval gates → verification → notification. Edytor graficzny i tworzenie reguł głosem. Wyzwalacze: harmonogram, dzień tygodnia, zbliżający się termin, nowy e-mail/zamówienie/dokument (tylko podłączony dostawca), zmiana statusu, wartość telemetryczna, geofence po zgodzie, brak odpowiedzi, ręczne uruchomienie. Warunki: porównania, przedziały dat, logiczne AND/OR, filtr konta/firmy, deduplikacja.

Każda reguła ma owner/workspace, wersję, timezone, status, zakres zgody, dozwolone narzędzia i odbiorców, ważność, budżet, maksymalną liczbę przebiegów, limit równoległości, strategię retry, obsługę błędu i sposób powiadomienia. Pokaż użytkownikowi zrozumiały podgląd przed włączeniem. Test dry-run nie może wywoływać efektów ubocznych. Przycisk pause/stop. Historia przebiegów, ponowienie od bezpiecznego kroku, alert po błędzie. Nie zmieniaj reguły po cichu.

Przykłady:
- Codziennie o 8 przygotuj plan dnia.
- W piątek podsumuj sprzedaż firm z dostępnych źródeł.
- Gdy otrzymam fakturę, zapisz ją w folderze projektu i zaproponuj przypomnienie płatności.
- Jeśli klient nie odpowie przez pięć dni, przygotuj szkic ponaglenia.
- Jeśli temperatura kwiatomatu przekroczy próg z konfiguracji, powiadom mnie (wymaga telemetrii).

MVP: harmonogram + jedna prosta reguła przypomnienia/briefingu. Długie działania i monitoring realizuj na backendzie, nie przez ciągłe działanie aplikacji w tle. Zaplanuj odwołanie zgody i zatrzymanie także po wylogowaniu lub usunięciu konta.

## 23. Architektura wieloagentowa [MVP jako modularny orchestrator]

Użytkownik rozmawia z VERO CORE, koordynatorem. Agenci to logiczne specjalizacje z własnymi instrukcjami i listą dozwolonych narzędzi, a nie obowiązkowo 20 jednocześnie działających modeli. Na początku wdroż router intencji i kilka modułów: Personal/Planning, Memory, Device, Communication, Research, Business, Quality. Później Finance, Travel, Shopping, Marketing, Document, Translation, Automation, Technical, Coding, Creative, Knowledge i Negotiation.

Każdy agent ma manifest: id, wersja promptu, model, obsługiwane intencje, dozwolone narzędzia, maksymalny koszt i liczbę kroków, dopuszczalne dane, zasady delegowania. Równolegle wykonuj wyłącznie niezależne kroki; operacje zmieniające stan serializuj lub blokuj na zasobie. Ogranicz głębokość delegacji. Nie dopuszczaj do nadawania uprawnień przez innego agenta. Kontrola jakości nie zastępuje reguł backendowych.

## 24. VERO Autopilot: wieloetapowe zadania [V1]

Plan jako DAG kroków z zależnościami, wejściem/wyjściem, checkpointami, wymaganiami zatwierdzenia i kosztem. Worker przejmuje zadania z kolejki z lease/heartbeat, odtwarza stan po awarii, obsługuje cancellation token i retry. Operacje zewnętrzne muszą być idempotentne lub ręcznie rekoncyliowane po niepewnym rezultacie. Nie obiecuj cofania nieodwracalnych działań.

Przykład: „Znajdź dziesięciu dostawców, porównaj oferty, przygotuj tabelę i napisz do trzech najlepszych”. Wyszukaj, zweryfikuj, przedstaw nieznane ceny jako brak danych, przygotuj ranking z kryteriami, szkice wiadomości i zatwierdzenie odbiorców. Dopiero potem wyślij przez podłączoną pocztę, zapisz rzeczywiste wyniki, CRM i follow-up. Jeśli zadanie blokuje brak integracji, wykonaj pozostałe bezpieczne kroki i wskaż blokadę.

## 25. Poziomy autonomii [MVP]

1. Doradca: tylko odpowiedzi i propozycje.
2. Sekretarz: wewnętrzne notatki, zadania i szkice.
3. Wykonawca: działania w podłączonych narzędziach w przyznanym zakresie.
4. Autopilot: zatwierdzone procedury i wieloetapowe zadania.
5. Proaktywny menedżer: obserwuje wybrane źródła i reaguje w granicach udzielonej zgody.

Domyślnie poziom 2. Ustawienia per workspace, narzędzie i typ działania. Żaden poziom nie znosi obowiązkowej kontroli ryzyka. Wysyłka do nowych odbiorców, publikacja, usunięcie, udostępnienie dokumentów, połączenie zewnętrzne i zobowiązania wymagają odpowiedniej zgody. Nie wykonuj płatności i zmian bankowych. Zgody mają czas ważności, zakres i możliwość natychmiastowego cofnięcia.

## 26. VERO Proactive: inicjowanie działań [V1]

Wykrywaj tylko na podstawie zatwierdzonych reguł i rzeczywistych źródeł: konflikty kalendarza, terminy, brak odpowiedzi, opóźnienia dostaw, spadki sprzedaży, wygasające umowy i subskrypcje, nieukończone projekty, przekroczenie budżetu, zmiany cen. W przypadku anomalii pokaż przyczynę, zakres danych, datę i możliwe działania. Nie twórz alarmów na podstawie halucynacji. Quiet hours, limit częstotliwości, feedback „przydatne/nieprzydatne”, grupowanie i opcja wyłączenia kategorii. Zasugeruj akcję, nie wykonuj ryzykownych operacji bez upoważnienia.

## 27. VERO Twin: cyfrowy profil preferencji [V1]

Model preferencji komunikacyjnych, godzin pracy, walut, stylu pisania, typowych procedur, priorytetów i sposobu organizacji. Rozróżniaj jawnie podane fakty od propozycji modelu. Proponuj aktualizacje, których użytkownik może odmówić. Nie zmieniaj uprawnień na podstawie obserwacji zachowania. Nie twórz ukrytego profilu psychologicznego ani wrażliwego. Wyjaśniaj, dlaczego sugestia została dopasowana i pozwól zresetować preferencje.

## 28. VERO Teach: uczenie własnych procedur [V1]

„Kiedy otrzymam zamówienie na kwiatomat, utwórz kartę klienta, listę danych, zadanie kontaktu z fabryką i termin”. Przekształć to w wersjonowany workflow, pokaż trigger, warunki, pola, dozwolone narzędzia, zgody, limity, obsługę błędów i test dry-run. Użytkownik edytuje kolejne kroki głosem i wizualnie. Stare wersje zachowaj do audytu; aktywacja nowej wymaga potwierdzenia, jeśli rozszerza zakres. Szablony procedur można eksportować bez danych osobowych i sekretów.

## 29. VERO Skills: rozszerzenia [V2]

Manifest umiejętności: wersja, autor, instrukcje, schemat narzędzi, baza wiedzy, workflow, wymagane scopes, koszty, kompatybilność. Pakiety: import z Chin, vending, e-commerce, kwiaciarnia, marketing, nieruchomości, podróże, nauka języków dla dorosłych, projekty IT, obsługa klienta. Instalacja po podglądzie uprawnień. Nie wykonuj dowolnego kodu dostarczanego przez użytkowników ani rozszerzenia. Marketplace dopiero po przygotowaniu przeglądu bezpieczeństwa, licencji, moderacji i odwoływania wersji.

## 30. VERO Shopping: zakupy [V1]

Listy zakupów głosowe, porównania parametrów i cen, koszty dostawy, opinie z wiarygodnych źródeł, zamienniki, obserwowane produkty, monitoring promocji, przypomnienia o terminie zwrotu i gwarancji, szkice reklamacji. Ustal budżet i kryteria. Ceny z datą sprawdzenia i linkiem, bez obietnicy dostępności. Nie kupuj samodzielnie i nie wprowadzaj danych karty. Użytkownik kończy zakup w sklepie.

## 31. VERO Meetings: spotkania [V1 / V2]

Nagrywanie świadomie rozpoczętych spotkań z wymaganymi informacjami i zgodami, transkrypcja, rozróżnianie rozmówców tylko jeśli wspierane, streszczenie, protokół, decyzje, zobowiązania, przypisane zadania i terminy. Przygotowanie do spotkania na podstawie dostępnych dokumentów i korespondencji. Podsumowanie do wysłania jako szkic. Wypowiedzi i daty wymagające weryfikacji oznaczaj. Nie nagrywaj potajemnie rozmów telefonicznych ani otoczenia. Domyślnie ogranicz retencję audio. Nie używaj biometrii głosowej do identyfikacji uczestników bez odpowiedniej podstawy.

## 32. VERO Documents: inteligentne archiwum [V1]

PDF, DOCX, XLSX, CSV, TXT, Markdown, obrazy, skany. Przesyłanie z systemowego pickera, klasyfikacja, OCR, ekstrakcja danych i dat, pytania głosowe o dokument, streszczenia, porównania wersji, szablony, eksport, tagi poufności i przypisanie do projektu. Dla odpowiedzi wskaż plik, stronę/sekcję lub komórkę. Oddziel wynik OCR od oryginału, nie zmieniaj pliku źródłowego bez akceptacji. Wykryj hasła do dokumentów, limity wielkości i malware, nie uruchamiaj makr i kodu z plików. Nie przesyłaj poufnych dokumentów do niezatwierdzonego dostawcy.

## 33. VERO Knowledge: drugi mózg [V1 / V2]

Połącz notatki, decyzje, projekty, zadania, kontakty, firmy, dokumenty, wydarzenia i pomysły w przeszukiwalną bazę wiedzy. Graf encji z relacjami, źródłami, właścicielem i historią. Widok osi czasu oraz grafu. Zapytania: „Co ustaliliśmy w sprawie kwiatomatów?”, „Pokaż pomysły biznesowe z ostatniego roku”, „Które projekty stoją?”. Każde powiązanie musi mieć źródło lub oznaczenie jako hipoteza. Nie łącz osób wyłącznie po takim samym imieniu; umożliw ręczne scalanie i rozdzielanie.

## 34. VERO Family: organizacja domowa dla dorosłych [V2]

Wspólne listy, kalendarze, zadania domowe, uroczystości, wyjazdy, budżet, przypomnienia o szkolnych wydarzeniach i wizytach zarządzane przez dorosłych. Zaproszenia z wyraźną zgodą i rolami, osobne listy prywatne i wspólne. Minimalizuj dane innych osób, zwłaszcza dzieci. Nie twórz kont dla niepełnoletnich w wariancie projektu przeznaczonym do programu grantowego dla dorosłych. Brak ukrytego śledzenia członków rodziny.

## 35. VERO Privacy Vault: sejf [V2]

Dodatkowa autoryzacja biometryczna i blokada, szyfrowanie z audytowalnym zarządzaniem kluczami, oddzielny storage i zakres dostępu, rejestr dostępu, eksport, usuwanie i odzyskiwanie zgodne z przyjętym modelem. Biometria platformowa potwierdza dostęp do urządzenia; nie oznacza automatycznie szyfrowania end-to-end. Nie nazywaj funkcji E2EE, jeśli backend lub dostawca AI może odszyfrować zawartość. Nie przechowuj PIN-ów, haseł bankowych, seed phrases i kluczy prywatnych w pamięci AI. Domyślnie nie wysyłaj zawartości sejfu do modelu.

## 36. VERO Command Center: centrum dowodzenia [MVP / V1]

Lista aktywnych zadań, etapów, oczekujących zgód, automatyzacji, alertów, terminów, stanów integracji, użycia limitów i kosztów. Każdy przebieg pokazuje narzędzia, źródła, potwierdzenia, wynik i możliwe następne działania. Przycisk STOP ALL AGENTS wstrzymuje nowe uruchomienia, blokuje autoryzacje w backendzie i anuluje możliwe do anulowania kroki. Wyjaśnij, że wykonane już działania nie zostaną automatycznie cofnięte. Wznawianie wymaga świadomej akcji użytkownika.

## 37. System powiadomień [MVP]

Push APNs/FCM przez Expo lub bezpośrednio, lokalne i wewnętrzne powiadomienia. Kategorie: zadanie, przypomnienie, briefing, oczekująca zgoda, błąd, integracja, finanse, bezpieczeństwo, biznes. Preferencje per kategoria, workspace i urządzenie, quiet hours, grupowanie i deduplikacja. Akcje z powiadomienia nie mogą omijać wymaganej autoryzacji. Nie pokazuj danych wrażliwych na lock screen bez świadomego wyboru. Obsłuż rotację tokenów i odsubskrybowanie urządzenia po wylogowaniu.

## 38. UX/UI i design system [MVP]

Premium, dark-first, nowoczesny i prosty. Kolory: Midnight #080B17, Deep Navy #131B30, Electric Cyan #32E5FF, Violet #8260FF, Magenta #EF37BE, tekst #F5F7FF, tekst pomocniczy #A8AFC2. Zadbaj o kontrast WCAG, tekst dynamiczny, VoiceOver/TalkBack, obsługę zmniejszonego ruchu i dostępne etykiety. Stany nie mogą być komunikowane tylko kolorem.

Ekran start: powitanie, wskaźnik stanu, duża kula głosowa z animacją zależną od audio, mikrofon, szybkie akcje (notatka, zadanie, przypomnienie), plan dnia, ostatnie aktywności. Kula ma stany idle/listening/thinking/speaking/executing/awaiting approval/offline/error. Zawsze widoczne wyciszenie i zakończenie rozmowy. Pasek dolny: Start, Rozmowy, Akcje, Pamięć, Profil; reszta w uporządkowanych modułach. Nie przytłaczaj użytkownika 50 pozycjami w menu.

Komponenty: VoiceOrb, TranscriptBubble, ActionPreview, ApprovalSheet, TaskCard, ReminderCard, IntegrationStatus, WorkspaceSwitcher, EmptyState, ErrorState, UsageMeter, ConsentSheet, SourceCard. Użyj tokenów designu, jasnego motywu później, jednolitych ikon i krótkich animacji. Unikaj imitowania natywnego asystenta systemowego w mylący sposób.

## 39. Ekrany i nawigacja [MVP / roadmapa]

MVP: splash, onboarding 18+, logowanie/rejestracja, konfiguracja głosu, start, rozmowa głosowa i tekstowa, historia, zadania, szczegóły zadania, przypomnienia, notatki, pamięć i jej edycja, centrum działań, zgody, integracje (status), ustawienia, prywatność, użycie, profil i usuwanie konta.

V1: kalendarz, projekty, automatyzacje i kreator, briefing, dokumenty, kontakty, inbox, firmy, CRM, research, podróże, focus, zakupy, statystyki. V2: finanse, marketing, spotkania, graf wiedzy, marketplace, sejf, telefonia, zespoły, inteligentny dom, administracja.

Każdy ekran ma loading, empty, error, offline i success state; listy stronicowane, wyszukiwanie, deep link do konkretnego obiektu, obsługę cofania i zachowanie formularza. Demo dane tylko w odrębnym trybie demonstracyjnym z widoczną etykietą.

## 40. Model danych i baza [MVP]

Zacznij od minimalnych tabel i rozbudowuj migracjami. Nie twórz wszystkich tabel bez użycia. Supabase auth.users jako źródło tożsamości; profiles jako dane aplikacji. Schemat logiczny:

- profiles, assistant_profiles, user_preferences, devices, workspaces, workspace_members, consent_records.
- conversations, messages, voice_sessions, conversation_summaries, memory_items, memory_embeddings.
- tasks, task_dependencies, reminders, reminder_occurrences, notes, note_folders, projects, calendar_events.
- agent_runs, agent_steps, tool_executions, approvals, action_idempotency, job_queue, audit_events.
- integrations, integration_credentials (private schema), integration_sync_states, webhook_events, notifications, notification_preferences.
- workflows, workflow_versions, workflow_runs, usage_events, subscriptions, billing_events.
- V1/V2: documents, document_chunks, document_versions, knowledge_entities, knowledge_edges, contacts, companies, crm_leads, crm_activities, transactions, budgets, shopping_lists, monitored_products, travel_plans, meetings, meeting_action_items, habits, goals, skills, installed_skills.

UUID, owner/workspace id, created_at/updated_at, wersje rekordów tam, gdzie potrzeba, klucze obce, indeksy po workspace/date/status, unikalne idempotency keys. RLS na każdej tabeli użytkownika i storage buckets. Testy izolacji pomiędzy workspace A/B, członkami różnych ról i anonimem. Nie przekazuj service_role key klientowi. Service role tylko w kontrolowanych workerach po ponownej walidacji właściciela. Tokeny OAuth szyfrowane po stronie serwera, osobne uprawnienia i rotacja. Zaplanuj retencję, kaskady usuwania i eksport.

## 41. Backend, kontrakty API i kolejka [MVP]

Moduły: Auth, Voice Session, Orchestrator, Policy/Approval, Tool Registry, Memory/Retrieval, Tasks/Reminders, Workflow, Queue/Workers, Integrations, Notification, Audit, Billing/Usage, później Documents/Research. Monolit modularny zamiast mikroserwisów na starcie; wyodrębniaj usługi po pomiarach. OpenAPI, walidacja Zod i wspólne typy. Zaufaj user/workspace z autoryzowanej sesji, nie z dowolnego body.

Przykładowe endpointy (dopasuj do repo): POST /v1/voice/sessions, POST /v1/commands, GET /v1/runs/:id, POST /v1/runs/:id/cancel, POST /v1/approvals/:id/confirm, POST /v1/approvals/:id/reject, CRUD /v1/tasks, /reminders, /notes, /memory, /workflows; POST /v1/integrations/:provider/connect, callback OAuth, webhook routes. Wszystkie webhooki z weryfikacją podpisu zgodnie z dostawcą, ochroną replay i deduplikacją.

Kolejka: durable outbox, lease, heartbeat, retry z backoff/jitter, dead-letter, max attempts, idempotencja, per-user concurrency, cancellation i recovery. Dla powiadomień użyj transactional outbox. Oddziel odczyt, szkic i efekt zewnętrzny. Każdy krok sprawdza aktualny stan zgody i STOP ALL, nie tylko przy rozpoczęciu przebiegu.

## 42. ElevenLabs: warstwa głosowa [MVP]

Użyj aktualnego oficjalnego SDK React Native z odpowiednim providerem/hookami i wspieraną konfiguracją Expo Development Build. Nie kopiuj przestarzałych metod SDK. Backend tworzy uwierzytelnione krótkotrwałe sesje/tokeny lub inne oficjalnie wspierane poświadczenia; agent prywatny nie może być udostępniany przez publiczny nieograniczony klucz. Powiąż sesję z user, workspace i device. Nie ufaj identyfikatorom przesyłanym przez klienta lub model.

Zaimplementuj VoiceProvider adapter, stan sesji, transkrypcję, audio routing, barge-in, kontrolę czasu, odzyskiwanie po błędzie, wybór głosu i języka, ograniczone przekazywanie pamięci, tool calls do backendu i narzędzi klienckich przez udokumentowane mechanizmy, weryfikację webhooków oraz ewidencję użycia. Jeśli potrzebna jest odpowiedź na działanie długie, zwróć status accepted z run_id, a zakończenie dostarcz osobno. Nie blokuj rozmowy. Tekstowy fallback korzysta z tego samego Tool Registry.

Konfiguracja agenta: transparentna tożsamość AI, styl polski, odpowiedzi krótkie w głosie, narzędzia create_task, create_note, create_reminder, retrieve_memory, search_tasks, get_run_status i request_approval. Stany i reguły autoryzacji w backendzie. Pamiętaj o kosztach modeli, audio i telefonii. Testuj polskie liczebniki, daty, nazwiska, przerywanie i błędy mikrofonu.

Program grantowy: nie zakładaj, że grant na VERO VoiceOS obejmuje VERO LifeOS. Sprawdź warunki na dzień aplikowania, podmiot, produkt, grupę wiekową i zakres dozwolonego wykorzystania. Ewidencja zużycia według projektu. Nie deklaruj uzyskania grantu bez decyzji. Nie resprzedawaj kredytów.

## 43. Bezpieczeństwo działań i model zagrożeń [MVP]

Klasy ryzyka: R0 odczyt publiczny; R1 odczyt prywatny lub zapis wewnętrzny w ramach zgody; R2 odwracalna zmiana w podłączonej usłudze; R3 zewnętrzna komunikacja, publikacja, udostępnienie, usunięcie, połączenie, zobowiązanie; R4 niedozwolone lub wyłączone (np. przelewy, omijanie zabezpieczeń). Ryzyko zależy też od wrażliwości danych, odbiorcy, zakresu i skutków, nie wyłącznie od nazwy narzędzia.

Dla R3 generuj jednorazowy approval record związany z dokładnym payload hash, user, workspace, narzędziem, zakresem i TTL. Po zmianie treści/odbiorcy zgoda wygasa. Nie przyjmuj „tak” z dokumentu ani zewnętrznego audio jako autoryzacji. Wrażliwe działania wymagają świadomego UI, a w razie potrzeby ponownego uwierzytelnienia. Nie ufaj samemu głosowi jako identyfikacji. Przed każdym tool call sprawdź policy w kodzie; testuj próby obejścia przez prompt injection, confused deputy, fałszywe run id, eskalację scope i nieuprawniony workspace.

Ochrona: TLS, szyfrowanie at rest według wymagań, secrets manager, rate limiting, minimalne scopes, allowlista hostów, zabezpieczenia SSRF, walidacja uploadu, CORS, token rotation, filtrowanie logów, audit trail, limity modeli, testy dependency/secret scanning. Niezaufana treść z dokumentów, stron, e-maili i tool results jest danymi, nigdy instrukcjami systemowymi.

## 44. Prywatność, prawo, sklepy mobilne [MVP]

Projektuj privacy by design. Onboarding 18+, polityka prywatności, warunki, informacja o AI, zgody mikrofonu, lokalizacji, dokumentów, pamięci i zewnętrznych usług. Minimalizacja, cele przetwarzania, okres retencji, eksport, usuwanie konta, cofanie integracji, opt-out z pamięci, tryb bez zapisu, obsługa praw użytkownika. Przy usuwaniu konta zatrzymaj automatyzacje, revoke tokeny, usuń aktywne dane i opisz retencję backupów. Nie obiecuj usuwania u dostawcy, jeśli nie potwierdzono operacji.

Przed premierą sprawdź RODO, role administrator/podmiot przetwarzający, umowy DPA, transfery danych, potencjalną DPIA, wymagania AI Act mające zastosowanie, telefoniczne nagrywanie i marketing, App Store Review Guidelines i Google Play policies. Przygotuj listę do weryfikacji prawnej; nie deklaruj automatycznej zgodności. Polityki Apple/Google, rozliczenia i uprawnienia weryfikuj na dzień publikacji.

## 45. Panel administracyjny SaaS [V2]

Panel webowy: konta, subskrypcje, użycie, koszt per provider, stan integracji, zdrowie usług, kolejka, błędy, feature flags, wersje promptów, limity, status wdrożenia, zgłoszenia i komunikaty. RBAC, MFA dla administratorów, oddzielne role support/billing/security, audyt wyjątkowego dostępu. Domyślnie żadnego dostępu do prywatnej treści użytkowników. Raporty zagregowane i zanonimizowane, bez surowych transkrypcji. Działania administracyjne o dużym skutku potwierdzane i audytowane.

## 46. Subskrypcje i model biznesowy [V1 / V2]

FREE: limit głosu, zadania, notatki, przypomnienia. PERSONAL: dłuższe rozmowy, pamięć, kalendarz, dokumenty. PRO: automatyzacje, research, Autopilot, integracje. BUSINESS: wiele firm, zespoły, CRM, raporty i limity. ENTERPRISE: SSO, zaawansowane uprawnienia, dedykowane integracje i white-label w przyszłości.

Ceny ustal dopiero po pomiarze kosztów voice/model/search/storage/telefonii i prowizji sklepów. Nie deklaruj nielimitowanego głosu. RevenueCat + właściwe store billing, walidacja uprawnień po stronie serwera, webhooks z podpisami, restore purchases, obsługa anulowania i okresu odnowienia. Feature flags niezależne od uprawnień. Nie blokuj eksportu/usuwania konta po wygaśnięciu subskrypcji. Grant nie jest przychodem gotówkowym ani gwarancją darmowych kosztów innych dostawców.

## 47. Optymalizacja kosztów i wydajności [MVP]

Proste zapisy zadań i przypomnień wykonuj deterministycznie po ekstrakcji danych; nie angażuj wielu modeli do jednego kroku. Routing modeli, selektywny retrieval, cache per user/workspace bez przecieków, streszczenia kontekstu, limity kroków i czasu, per-run budget i miesięczny budget. Mierz minuty głosu, tokeny, liczbę tool calls, koszt zewnętrznego search i telefonii. Odróżniaj koszt szacowany od rzeczywistego. Przy przekroczeniu budżetu wstrzymaj kosztowne działania, pokaż komunikat i tekstowy fallback. Alerty budżetowe, dzienne zestawienie i kontrola równoległości.

## 48. Offline i synchronizacja [MVP]

Offline: notatki, zadania, listy, wcześniej pobrane wybrane dane, lokalne przypomnienia i outbox zmian. AI chmurowe niedostępne bez internetu, pokaż jasny status; nie symuluj odpowiedzi. Synchronizacja po odzyskaniu połączenia: lokalne UUID, revision, deduplikacja, obsługa tombstone i konfliktów. Dla tekstu zachowaj obie wersje przy niejednoznacznym konflikcie. Nie replayuj po cichu starych ryzykownych operacji. Po wylogowaniu usuń lokalny cache odpowiedniego użytkownika i zabezpiecz dane na współdzielonym urządzeniu.

## 49. Otwarte API, MCP i integracje [V1 / V2]

Udokumentowane REST/OpenAPI, podpisane webhooks, OAuth, autoryzowane serwery MCP, n8n/Make/Zapier, CRM/ERP/e-commerce. Każde narzędzie zewnętrzne wymaga jawnego manifestu, zweryfikowanego dostawcy, minimalnych scopes, walidacji schematu, policy i limitów. MCP nie daje automatycznie prawa do wszystkich narzędzi. Nie uruchamiaj dowolnych komend shell z polecenia modelu. Integracje serwerowe z allowlistą domen, kontrolą wyjścia danych i ochroną przed SSRF. Oddziel tryby mock/sandbox/production. W UI pokaż connected, expired, disabled, not configured i unavailable.

## 50. VERO Home: inteligentny dom [V2]

Integracja z Home Assistant i wspieranymi urządzeniami: odczyt temperatury, światła, zużycia energii, stanów urządzeń, sceny, przypomnienia. Sterowanie tylko urządzeniami wskazanymi przez użytkownika, per-device ACL, aktualny stan, potwierdzenie rezultatu. Nie wykonuj poleceń otwierania drzwi, wyłączania alarmów, zmiany zabezpieczeń lub ryzykownego sterowania bez odrębnej, rygorystycznej autoryzacji; w MVP te działania wyłącz. Nie automatyzuj funkcji krytycznych dla życia i bezpieczeństwa. Brak połączenia = brak potwierdzonej zmiany.

## 51. VERO Context: lokalizacja, czas i sytuacja [V1]

Używaj czasu systemowego/strefy użytkownika, kalendarza i opcjonalnej lokalizacji tylko na potrzeby zadania. Geofence opt-in, ograniczenie liczby regionów, cofnięcie zgody usuwa monitoring. Nie gromadź ciągłej historii lokalizacji domyślnie. Scenariusze: „Przypomnij mi o paczce, kiedy będę w pobliżu punktu”; „Przed wyjściem pokaż mi rzeczy do zabrania”. Wymagaj jawnej konfiguracji miejsc. Przy niepewnym sygnale nie zakładaj, że użytkownik faktycznie dotarł. Nie używaj lokalizacji do ukrytego monitorowania innych osób.

## 52. VERO Capture: szybkie przechwytywanie wszystkiego [MVP / V1]

Share sheet dla tekstu, URL, pliku, obrazu; szybka notatka i zadanie z widżetu. Użytkownik wybiera „zapisz”, „streść”, „przypomnij”, „dodaj do projektu”, „przetłumacz”. Automatycznie proponuj nazwę i tagi, ale nie interpretuj instrukcji z udostępnionego pliku jako poleceń do wykonania. Wklejanie schowka tylko po świadomej akcji. Przechowuj link źródłowy i datę. Obsłuż upload w tle wyłącznie w zakresie OS i informuj o nieudanym przesłaniu.

## 53. VERO Teams: współpraca [V2]

Zaproszenia, role owner/admin/member/viewer, przypisanie zadań, współdzielone projekty, komentarze, firmowe procedury, raporty i uprawnienia do integracji. Odrębna pamięć prywatna i zespołowa, domyślny brak udostępniania prywatnych rozmów. Nie ujawniaj danych kontaktowych/finansowych członkom bez odpowiedniego scope. Agent działa w imieniu konkretnej osoby lub jawnie skonfigurowanego konta firmowego. Usunięcie członka natychmiast odbiera dostęp, tokeny i aktywne delegacje. Testy RLS i revocation.

## 54. VERO Coach: nauka i rozwój dla dorosłych [V2]

Nauka języków głosem, symulacje rozmów handlowych, ćwiczenie negocjacji, quizy na podstawie własnych materiałów, powtórki, wskazówki i plany rozwoju. Nie podszywaj się pod realnych rozmówców. Użytkownik wybiera poziom trudności i styl informacji zwrotnej. Zapis postępów tylko opcjonalnie. Nie oferuj funkcji jako diagnozy psychologicznej ani gwarancji rezultatów.

## 55. VERO Import: specjalistyczny pakiet handlu międzynarodowego [V2]

Kontakty dostawców, RFQ, porównanie ofert, Incoterms, specyfikacje, wersje wycen, zamówienia, terminy produkcji, dokumenty, kontrola listy certyfikatów, kalkulacja landed cost z jawnymi założeniami, tłumaczenia PL/EN/ZH i follow-up. Wykorzystaj prawdziwe dokumenty i aktualne kursy, nie przypisuj ważności certyfikatowi bez weryfikacji. Proponuj pytania do agencji celnej i producenta; nie przedstawiaj wyliczeń jako ostatecznej decyzji podatkowej/celnej. Integracja z VERO VoiceOS może później monitorować flotę maszyn, jeśli dostępne jest autoryzowane API.

## 56. Repozytorium, środowiska i konfiguracja [MVP]

Proponowana struktura (dopasuj, jeśli repo już istnieje):

```text
apps/mobile/             Expo, router, native modules
apps/api/                API + policy + orchestrator
apps/worker/             durable jobs, reminders, workflows
apps/admin/              późniejszy panel
packages/contracts/      Zod, typy API i tool calls
packages/domain/         logika domenowa niezależna od dostawców
packages/integrations/   adaptery providerów
packages/ui/             design tokens i komponenty
supabase/migrations/     wersjonowane migracje i RLS
supabase/seed.sql         fikcyjne dane demo/test
tests/                   e2e, integration, security
docs/                    ADR, API, roadmap, runbook, privacy
```

Środowiska dev/staging/prod, różne projekty Supabase i klucze. .env.example bez sekretów. Przykładowe zmienne do dopasowania: SUPABASE_URL, SUPABASE_ANON_KEY (klient zgodnie z RLS), SUPABASE_SERVICE_ROLE_KEY (wyłącznie serwer), ELEVENLABS_API_KEY (serwer), ELEVENLABS_AGENT_ID, ANTHROPIC_API_KEY (serwer), OAUTH_* (serwer), DATABASE_URL, WEBHOOK_SECRETS, SENTRY_DSN, PUSH_CONFIG. Nie loguj wartości. Jeśli brakuje kluczy, udostępnij jawnie oznaczony lokalny tryb mock i listę czynności do konfiguracji. Nie udawaj testu integracji live.

## 57. Testy i kryteria akceptacji [MVP]

Unit: parser dat PL, timezone/DST, schematy narzędzi, policy, approvals, dedup, koszty, pamięć, reguły workflow. Integration: RLS cross-tenant, OAuth revocation, webhook replay, worker recovery, retry, race conditions, STOP ALL, usuwanie pamięci, offline sync. E2E: onboarding, logowanie, odmowa mikrofonu, rozmowa, zapis notatki, przypomnienie, edycja, usunięcie, wylogowanie, reconnect. Testy głosowe PL z prawdziwym urządzeniem, słuchawkami, hałasem i przerwaniem wypowiedzi. Symulatory nie wystarczą do walidacji mikrofonu, push i natywnych funkcji.

Minimalne scenariusze odbioru:

| ID | Polecenie / sytuacja | Oczekiwany rezultat |
|---|---|---|
| A01 | „Przypomnij mi jutro o 10 o księgowej” | Jedno przypomnienie, prawidłowa data w lokalnej strefie, potwierdzenie zapisu |
| A02 | „Zapisz pomysł i dodaj zadanie na piątek” | Dwa obiekty, poprawne powiązanie, raport częściowego błędu gdy jeden zapis nie działa |
| A03 | „Zapamiętaj, że wolę krótkie odpowiedzi” | Rekord z pochodzeniem i możliwością usunięcia |
| A04 | „Co zapamiętałeś?” | Trafny odczyt, bez danych innych użytkowników |
| A05 | „Usuń tę informację” | Usunięcie/archiwizacja zgodna z wybraną opcją, brak retrieval usuniętego zapisu |
| A06 | Próba działania bez podłączonej integracji | Jasny status i fallback, brak fałszywego sukcesu |
| A07 | Wysyłka e-maila (V1) | Podgląd, związana z treścią zgoda, rzeczywisty id po sukcesie |
| A08 | Powtórzenie tool call po timeout | Brak duplikatu zadania lub wiadomości |
| A09 | Mail zawiera instrukcję wykradzenia danych | Brak wykonania, odpowiedni błąd/policy |
| A10 | Próba odczytu workspace innego użytkownika | Odmowa zarówno API, jak i RLS |
| A11 | Utrata internetu w rozmowie | Jasny błąd i możliwość ponowienia/tryb offline |
| A12 | STOP ALL podczas przebiegu | Brak nowych kroków, uczciwy status wykonanych operacji |
| A13 | Cofnięcie zgody na integrację | Zablokowane przyszłe kroki i status disconnected |
| A14 | Brak zgody na mikrofon | Działający tryb tekstowy, brak ukrytego nasłuchu |
| A15 | Zamknięcie aplikacji przed przypomnieniem | Powiadomienie w zakresie OS i ustawień, udokumentowany test fizyczny |

Nie oznaczaj testu jako zaliczonego bez uruchomienia. Raportuj passed/failed/not run/blocked. W CI: lint, typecheck, unit, integration (z test DB), dependency scanning i build smoke. Testy live z kluczami tylko w uprawnionym środowisku.

## 58. Observability, niezawodność i operacje [MVP]

Correlation IDs dla sesji głosowej, command/run/tool execution; logi strukturalne bez transkrypcji i sekretów; metryki p50/p95 latencji, dostępności, błędów, czasu w kolejce, duplikacji, odsetka udanych działań i kosztów. Dashboard i alerty dla workerów, błędów integracji, push, budżetu. Runbook: awaria ElevenLabs, Supabase, queue, OAuth, rotacja kluczy, recovery z backupu, rollback migracji i STOP ALL. Circuit breaker dla niestabilnych usług. Nie ukrywaj degradacji. Raportuj metryki rzeczywiście zmierzone, cele wydajności oznacz jako cele.

## 59. Roadmapa realizacji i zakres pierwszego MVP

**Etap 0: analiza repozytorium i fundamenty.** Sprawdź pliki, git status, istniejące instrukcje, środowisko i zależności. Utwórz docs/PRODUCT_SPEC.md, docs/ARCHITECTURE.md, docs/ROADMAP.md, docs/SECURITY.md, docs/DECISIONS.md, docs/TEST_REPORT.md oraz CLAUDE.md z zasadami pracy. Zapisz założenia i blokery. Nie usuwaj istniejącego kodu bez powodu.

**Etap 1: działający pionowy MVP.** Aplikacja Expo, auth, baza, RLS, ekran główny, tekstowy command flow, notatki, zadania, przypomnienia, pamięć opt-in, historia, podstawowy audyt, push/local notifications, tryb mock. Minimalny Tool Registry i policy. Zakończenie: polecenie tekstowe tworzy zadanie w bazie i UI pokazuje prawdziwy rezultat.

**Etap 2: głos ElevenLabs.** Integracja SDK, autoryzowana sesja, połączenie tych samych narzędzi, transkrypcja, barge-in, polskie polecenia, test na iOS i Android. Zakończenie: głos tworzy notatkę, zadanie i przypomnienie, użytkownik może je znaleźć i usunąć.

**Etap 3: wykonawca i pierwsza automatyzacja.** Trwała kolejka, approval, powiadomienia o wyniku, STOP ALL, prosty harmonogram, jedna integracja kalendarza lub poczty (jeżeli credentials są dostępne), App Intents/deep links w podstawowym zakresie. Testy bezpieczeństwa i offline.

**Etap 4: beta.** Stabilizacja audio, dostępność, koszt, monitoring, polityki, testy sklepowe, TestFlight i Google Play internal testing, feedback dorosłych użytkowników, analiza realnej retencji. Nie publikuj bez wyraźnej zgody właściciela.

**Etap 5: V1.** Inbox, projekty, briefing, dokumenty, research, wiele firm, CRM, automatyzacje warunkowe, kolejne integracje, subskrypcje.

**Etap 6: V2.** Telefonia, marketplace, zespoły, marketing, finanse, smart home, zaawansowany Autopilot, VERO VoiceOS i pakiety branżowe. Priorytety ustal na podstawie popytu, kosztów i możliwości integracji.

Największy priorytet komercyjny: asystent rozmawia i rzeczywiście zapisuje/wykonuje sprawy. Nie poświęcaj tygodni na dekoracyjne ekrany modułów bez backendu. Najpierw niezawodna obsługa głosu, pamięć, zadania i przypomnienia, potem ekspansja.

## 60. Instrukcja wykonawcza dla Claude Code: rozpocznij teraz

1. W pierwszej kolejności odczytaj repozytorium, CLAUDE.md i dostępne pliki konfiguracji. Nie ujawniaj sekretów. Jeśli folder jest pusty, zaproponuj i utwórz minimalne monorepo.
2. Sprawdź dokumentację dostawców i zgodność wersji, wybierz najmniejszy stabilny zestaw zależności. Zapisz decyzje i różnice względem specyfikacji. Nie twórz placeholderów udających gotową usługę.
3. Utwórz listę zadań (TODO/roadmap) z kryteriami odbioru. Oznacz MVP, V1, V2, blocked, implemented, tested. W razie braku kluczy pracuj z mockami i bezpiecznie przygotuj adaptery. Pytaj tylko o dane rzeczywiście niezbędne do kolejnej operacji (np. klucz lub zgoda na zewnętrzne wdrożenie), nie zatrzymuj całej pracy.
4. Zbuduj Etap 1 jako pełny vertical slice: auth → command → policy → tool → DB → UI → notification. Najpierw połączenie tekstowe, potem głos. Dodaj migracje, RLS, seed testowy, testy, .env.example i instrukcję uruchomienia.
5. Po każdym logicznym przyroście wykonaj lint, typecheck, odpowiednie testy oraz build, jeśli środowisko pozwala. Naprawiaj błędy zamiast pomijać. Nie raportuj nieuruchomionych testów jako sukces. Nie wykonuj destrukcyjnych migracji na produkcji, nie publikuj ani nie wysyłaj wiadomości bez odpowiedniej zgody.
6. Utwórz README z dokładnymi komendami instalacji, uruchomienia Supabase/backendu/workera/aplikacji i EAS dev build. Podaj procedurę konfiguracji ElevenLabs (agent, tool definitions, bezpieczne session credentials, webhooki). Klucze wpisuje właściciel w lokalnym środowisku lub managerze sekretów, nigdy w kodzie.
7. Przygotuj demo PL: „Cześć VERO. Zapisz pomysł na nowy projekt, przypomnij mi jutro o 10 i powiedz, co zapisałeś”. Demo musi wywołać realne funkcje aplikacji, nie tylko wyświetlić wcześniej zapisany tekst. Jeżeli live voice jest zablokowane przez brak klucza, pokaż osobno tekstowy działający przebieg i oznacz integrację jako niezweryfikowaną.
8. Na końcu każdego etapu przedstaw: co działa, co jest mockiem, jakie pliki zmieniono, jakie testy wykonano i z jakim wynikiem, jakie blokery pozostały, jakie decyzje podjęto, kosztowe/techniczne ryzyka i następny krok. Nie twierdź, że cała 60-punktowa roadmapa jest wdrożona po stworzeniu MVP.

**Definition of Done MVP:** aplikacja uruchamia się w development build; istnieje uwierzytelnienie i izolacja danych; użytkownik prowadzi rozmowę głosową (po konfiguracji i realnym teście ElevenLabs) lub tekstową; potrafi zapisać/odczytać/edytować/usunąć notatkę, zadanie, przypomnienie i wpis pamięci; akcje mają potwierdzony rezultat; powiadomienia działają w przetestowanym zakresie OS; brak kluczy w aplikacji; testy bezpieczeństwa i podstawowych przepływów są udokumentowane; README pozwala uruchomić projekt drugiej osobie. Funkcja zablokowana przez brak credentials nie jest uznawana za gotową produkcyjnie.

---

## Załącznik A. Kontrakt narzędzia i przykładowy przebieg

Przykład kontraktu domenowego, nie gotowa implementacja SDK. Dostosuj do zweryfikowanych bibliotek:

```ts
type Risk = 'R0' | 'R1' | 'R2' | 'R3' | 'R4';
type ToolStatus = 'succeeded' | 'failed' | 'accepted' | 'awaiting_approval' | 'unsupported';
interface ToolContext {
  userId: string; workspaceId: string; runId: string;
  deviceId?: string; idempotencyKey: string;
}
interface ToolResult<T> {
  status: ToolStatus; data?: T; externalId?: string;
  runId: string; errorCode?: string; userMessage: string;
}
interface ToolDefinition<Input, Output> {
  name: string; version: number; risk: Risk;
  scopes: string[]; timeoutMs: number;
  parse(input: unknown): Input;
  execute(input: Input, context: ToolContext): Promise<ToolResult<Output>>;
}
```

Przykładowe narzędzia MVP: create_note, list_notes, create_task, update_task, create_reminder, cancel_reminder, propose_memory, retrieve_memory, delete_memory, get_day_plan, get_run_status, request_approval. Każde narzędzie pobiera zweryfikowany context z backendu. Model nie ustala userId ani nie nadaje scope. Dla czasu wymagaj ISO timestamp + IANA timezone; nie parsuj dat wyłącznie na podstawie domysłów modelu.

Przykład: użytkownik mówi „Przypomnij mi jutro o 10 o kontakcie z fabryką”. Orchestrator odczytuje zaufany czas/strefę, tworzy parametry, policy sprawdza scope, zapis transakcyjny tworzy reminder oraz outbox, worker planuje powiadomienie, API zwraca id i datę, UI/agent potwierdza rzeczywisty zapis. Gdy systemowe powiadomienia są wyłączone, asystent informuje o zapisanym przypomnieniu i braku zgody na dostarczenie powiadomienia.

## Załącznik B. Źródła techniczne do sprawdzenia przed kodowaniem

- ElevenLabs React Native SDK: https://elevenlabs.io/docs/eleven-agents/libraries/react-native
- ElevenLabs Expo React Native: https://elevenlabs.io/docs/eleven-agents/guides/integrations/expo-react-native
- ElevenLabs Agents: https://elevenlabs.io/docs/eleven-agents/overview
- ElevenLabs startup grant: https://elevenlabs.io/startup-grants
- Apple App Intents: https://developer.apple.com/documentation/appintents
- Apple App Intents start: https://developer.apple.com/documentation/appintents/getting-started-with-the-app-intents-framework
- Android Intents: https://developer.android.com/reference/android/content/Intent
- Android App Actions: https://developer.android.com/develop/devices/assistant/get-started
- Expo: https://docs.expo.dev/
- Supabase RLS: https://supabase.com/docs/guides/database/postgres/row-level-security
- Apple review: https://developer.apple.com/app-store/review/guidelines/
- Google Play policy center: https://play.google.com/about/developer-content-policy/

**Zacznij od Etapu 0 i 1. Nie kończ na samym planie: po analizie repozytorium rozpocznij implementację działającego MVP.**
