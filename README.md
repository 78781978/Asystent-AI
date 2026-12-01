# VERO LifeOS AI

**Your voice. Your life. Your AI.** — mobilny asystent głosowy AI (iOS/Android), który rozmawia, pamięta ustalenia i rzeczywiście zapisuje/wykonuje sprawy. Głos: ElevenLabs Agents.

Stan: **Etap 1 (pionowy MVP) zbudowany i przetestowany po stronie backendu**; aplikacja mobilna kompiluje się i bunduje, testy na urządzeniach i głos na żywo czekają na klucze/urządzenia. Szczegóły: [`docs/FEATURE_REGISTRY.md`](docs/FEATURE_REGISTRY.md), [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md).

## Struktura
`apps/api` (Fastify) · `apps/worker` (kolejka, push) · `apps/mobile` (Expo SDK 58) · `packages/contracts` (Zod) · `packages/domain` · `supabase/migrations` · `docs/` · instrukcje dla Claude Code: [`CLAUDE.md`](CLAUDE.md)

## Wymagania
Node ≥ 22, pnpm 10, PostgreSQL 16 (lokalnie) lub projekt Supabase; do aplikacji: Xcode / Android Studio lub konto EAS.

## Uruchomienie lokalne (bez kluczy — tryb dev/mock)
```bash
pnpm install
cp .env.example .env                       # uzupełnij SUPABASE_JWT_SECRET dowolnym ≥16 znaków dla dev-loginu
# Baza: lokalny Postgres
createdb vero_dev
DATABASE_URL=postgres://postgres:postgres@localhost:5432/vero_dev pnpm db:reset:local
pnpm dev:api                               # http://localhost:8787  (GET /v1/capabilities pokaże, co jest skonfigurowane)
PUSH_MODE=mock pnpm dev:worker
```
Szybki test tekstowego przebiegu (demo PL):
```bash
TOKEN=$(curl -s -XPOST localhost:8787/v1/dev/login -H 'content-type: application/json' -d '{"email":"ja@vero.local"}' | jq -r .access_token)
curl -s -XPOST localhost:8787/v1/commands -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"text":"Cześć VERO. Zapisz pomysł na nowy projekt, przypomnij mi jutro o 10 i powiedz, co zapisałeś"}' | jq .reply
```

## Supabase (dev/staging/prod)
1. Utwórz osobne projekty dla środowisk. `supabase link` → `supabase db push` (migracje z `supabase/migrations`). **Nie uruchamiaj `tests/db/supabase-shim.sql` na Supabase.**
2. API: `DATABASE_URL` (połączenie z puli, rola `postgres`), `SUPABASE_URL` (JWKS) lub `SUPABASE_JWT_SECRET`. `AUTH_DEV_LOGIN=false`.
3. Auth: włącz logowanie e-mail OTP. Aplikacja: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`.

## Aplikacja mobilna (Development Build — Expo Go nie jest wspierane)
```bash
cd apps/mobile
npx expo prebuild && npx expo run:ios        # lub run:android
# albo: eas build --profile development --platform ios|android
pnpm start                                   # Metro dla dev clienta
```
`EXPO_PUBLIC_API_URL` musi wskazywać adres API osiągalny z telefonu.

## ElevenLabs
Konfiguracja agenta, client tools, webhook i scenariusze testów: [`docs/ELEVENLABS_SETUP.md`](docs/ELEVENLABS_SETUP.md). Klucze wpisuje właściciel w `.env`/secrets managerze — nigdy w kodzie ani w aplikacji.

## Testy
```bash
service postgresql start      # lub dowolny Postgres 16; DATABASE_URL domyślnie .../vero_test
pnpm lint && pnpm typecheck && pnpm test
```
Testy integracyjne resetują bazę `vero_test` (shim Supabase + migracje).

## Dokumentacja
[Spec](docs/PRODUCT_SPEC.md) · [Architektura](docs/ARCHITECTURE.md) · [Roadmapa](docs/ROADMAP.md) · [Bezpieczeństwo](docs/SECURITY.md) · [Prywatność](docs/PRIVACY.md) · [ADR](docs/DECISIONS.md) · [API](docs/API.md) · [Runbook](docs/RUNBOOK.md)
