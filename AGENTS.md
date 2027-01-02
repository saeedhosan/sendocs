# Sendocs

An owner creates a document request; the API returns a magic link once; the client uploads one file per item without an account; the owner tracks progress and downloads through 5-minute signed URLs.

## Repo map

- `api/` - Laravel 13 API, PHP 8.4, Octane on FrankenPHP. Own rules in `api/CLAUDE.md`.
- `ai/` - internal AI service, Fastify + strict TypeScript, runtime-portable, run on Bun in Docker. Own rules in `ai/CLAUDE.md`.
- `web/` - React 19 + TypeScript + Vite, Bun, Tailwind 4, shadcn/Base UI. Own rules in `web/CLAUDE.md`.
- `cloud/`, `scripts/` - optional cloud server (AWS or Google Cloud): Terraform, and the deploy, backup, and restore scripts -> `docs/production.md`. `scripts/scan.sh` runs the security checks.
- `docs/` - design docs. One doc owns each rule; read only the one you need:
  - auth, sessions, cookies, CSRF -> `docs/features/auth-and-access.md`
  - request schema, uploads, file validation, storage -> `docs/features/document-requests.md`
  - magic link tokens, expiry, revocation -> `docs/features/secure-magic-link.md`
  - progress (derived, never stored) -> `docs/features/progress-tracking.md`
  - owner screens -> `docs/features/owner-dashboard.md`, `docs/features/owner-account.md`
  - client screens -> `docs/features/client-portal.md`
  - Ask AI on a request's documents (RAG), the AI service, MCP server and tools -> `docs/ai.md`
  - plans, quotas, Stripe -> `docs/subscription.md`
  - React-wide rules -> `docs/frontend.md`
  - why a stack choice was made -> `docs/decisions.md` (TD-001 to TD-013)
  - HTTP contract -> `api/docs/openapi/` (one `.yml` per area; shared ones in `components/`)
- Skip unless asked: `docs/screenshots/`, `docs/diagram/`, `docs/plans/`, `docs/performance.md`, `tests/load/` (k6), `bun.lock`, `composer.lock`.

## Run and test

All services run through the root `compose.yaml` (api, worker, scheduler, web, ai, pgsql, redis, rustfs S3 storage). One root `.env` from `.env.example`.

```bash
cp -n .env.example .env
docker compose build
docker compose run --rm migrate               # API and AI; --api or --ai for one
docker compose up -d                          # web :3000, api :8000
docker compose run --rm api composer test     # Pint, Rector, PHPStan, type coverage, Pest
docker compose run --rm web bun run test      # tsc, ESLint, Vitest, Playwright
docker compose run --rm ai bun run test       # tsc, ESLint, Vitest
./scripts/scan.sh                             # security checks, same as CI's Scan job
```

Run the narrowest check for what you changed (single test file or filter) before the full suite.

## Cross-cutting rules

- API errors always use the envelope `{ "error": { "code", "message", "details?" } }`, thrown as `App\Exceptions\ApiException`; the web client maps it to `ApiError`.
- An API change updates its owning feature doc and `api/docs/openapi/` in the same change.
- New stack choices are recorded in `docs/decisions.md`.
- Shared numbers (limits, quotas, expiry) live in one owning doc; do not repeat them elsewhere.
- Security invariants: only the SHA-256 hash of a magic link is stored; files are private under random keys; no public file paths; nothing secret reaches the web bundle.
- One origin: Vite (dev) and nginx (prod) proxy `/api` and `/health` to the API, so sessions and CSRF stay same-origin. No CORS.
- CI: `.github/workflows/ci.yml` runs the api, ai, and web suites; production ships on a version tag.
