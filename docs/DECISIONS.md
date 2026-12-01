# Rejestr decyzji (ADR)

## ADR-001 Stos i wersje (2026-11-30)
Sprawdzone w rejestrze npm w dniu decyzji: Expo SDK 58 (`expo@58.1.0`, RN 0.88.1, React 19.3.0) — wersje modułów z `bundledNativeModules.json` SDK 58; `@elevenlabs/react-native@1.3.0` (peer: `@livekit/react-native ^2.12`, `@livekit/react-native-webrtc ^144.1.2`) → wybrano LiveKit 2.12.0 / webrtc 144.2.0 oraz `@livekit/react-native-expo-plugin@1.1.0` (najnowszy wspierający LiveKit 2.x; 1.2.0 wymaga 3.x — niezgodne z SDK ElevenLabs). Backend: Node 22, Fastify 5, Zod 4, pg 8, jose 6, Luxon 3. TypeScript 5.9 (nie 7.x — świeży port natywny, ryzyko zgodności narzędzi). Lockfile `pnpm-lock.yaml` utrwalony.
**Do weryfikacji**: build natywny EAS z LiveKit/WebRTC na SDK 58 (nie uruchomiony — brak środowiska iOS/Android w sesji).

## ADR-002 Monorepo pnpm, `node-linker=hoisted`
Wymagane przez Metro/Expo w monorepo. Pakiety współdzielone konsumowane jako źródło TS (bez kroku build).

## ADR-003 Fastify zamiast Edge Functions dla logiki agentów
Spec §2: Edge Functions tylko dla krótkich operacji. Orchestrator, executor i worker to długożyjące procesy Node.

## ADR-004 RLS egzekwowane również w API
API łączy się rolą backendu, ale zapytania danych użytkownika wykonuje po `set local role authenticated` z claims z JWT. Tabele systemowe zapisywane wyłącznie przez backend; klient ma do nich tylko SELECT własnych wierszy.

## ADR-005 Router deterministyczny PL + opcjonalny planer Claude
Najtańsza i najbardziej przewidywalna ścieżka dla 80% poleceń MVP. Planer: `claude-opus-5-5`, `effort: low`, `tool_choice: auto`, model tylko proponuje wywołania. **Niezweryfikowany na żywo** (brak `ANTHROPIC_API_KEY`). TODO przy włączaniu: dodać obsługę refusal fallback (`server-side-fallback`), pomiar kosztów, prompt caching stabilnego prefiksu.

## ADR-006 Pamięć: FTS + trigram teraz, pgvector warunkowo
Lokalny Postgres nie ma pgvector — migracja 0004 tworzy `memory_embeddings` tylko gdy rozszerzenie jest dostępne (Supabase: tak). Ranking hybrydowy w `rankMemories` przyjmuje `vectorScore`, gdy embeddingi zostaną dodane (V1: wybór modelu embeddingów, koszt).

## ADR-007 Logika głosu: agent ElevenLabs + client tool `vero_command`
ElevenAgents prowadzi rozmowę (wbudowany LLM agenta), a każde działanie deleguje do backendu przez client tool `vero_command` (tekst polecenia → ten sam orchestrator). Zalety: jedna ścieżka autoryzacji, deterministyczne daty z zaufaną strefą, brak zaufania do identyfikatorów od modelu. Alternatywa (custom LLM gateway) rozważana w Etapie 2 po pomiarach latencji.

## ADR-008 Zgody R3 nie mogą być zatwierdzane z powiadomienia
Kategorie powiadomień „approval” mają wyłącznie akcję „Sprawdź” (otwiera ApprovalSheet). Akcje przypomnień (Wykonane/+1h/Jutro) to zmiany wewnętrzne R1 wykonywane tokenem użytkownika.

## ADR-009 Quiet hours nie tłumią przypomnień ustawionych świadomie
Przypomnienie o konkretnej godzinie to jawna decyzja użytkownika — dostarczamy je. Quiet hours dotyczą planu dnia i (w V1) powiadomień proaktywnych. Do potwierdzenia z właścicielem produktu.

## ADR-010 Integracje: tylko statusy + tryb MOCK w dev
Bez skonfigurowanych klientów OAuth żadna integracja nie jest „connected” w produkcji. `INTEGRATIONS_MOCK=true` (tylko dev/test) pozwala przetestować przepływ zgody e-mail z jawną etykietą `[MOCK]` i deterministycznym id. Produkcyjny adapter zwraca `adapter_not_implemented` zamiast udawać wysyłkę.

## ADR-011 Polskie formy neutralne w odpowiedziach
Komunikaty systemowe w formie bezosobowej („Zapisano”, „Ustawiono”), aby nie zakładać płci asystenta/użytkownika.

## Różnice względem specyfikacji (świadome)
- Folder `packages/integrations` i `packages/ui` jeszcze nie wydzielone — adaptery w `apps/api/src/services`, komponenty w `apps/mobile/src/components`. Wydzielenie przy pierwszej drugiej konsumpcji.
- Testy lokalne używają shimu Supabase (`tests/db/supabase-shim.sql`) zamiast Supabase CLI (brak Dockera w środowisku). Migracje są pisane pod Supabase i muszą zostać zweryfikowane `supabase db reset` przed staging.
