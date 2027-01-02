# AI Service

Internal service for the AI assistant (Ask AI). Fastify 5, strict TypeScript 6. Package manager: Bun (`bun.lock`). Docker runs it on Bun; the code must run on any JavaScript runtime (Node.js, Bun, Deno). Design: `docs/ai.md`.

## Layout

- `bootstrap/app.ts` - main entry. `buildApp()` registers routes; it listens only when run directly.
- `app/foundation/server.ts` - low-level Fastify setup: create, listen, graceful shutdown.
- `config/encryption.ts` + `app/support/encryption.ts` - `AI_ENCRYPTION_KEY` and the keys derived from it; `searchToken()` hashes a search word for one owner; `encryptText()` / `decryptText()` protect chunk text, bound to owner and document, and only `chunk-store` and `ingestions` call them. `database/backfill.ts` fills what a migration leaves for the service (hashed words and encrypted text of older chunks); `migrate.ts` and `bun run db:migrate` run it.
- `config/` - one file per area, like Laravel's `config/`: a default-exported object with a comment block per key, read through `env()` from `app/support/env.ts`. Shared keys (`APP_ENV`, `APP_DEBUG`, `LOG_LEVEL`) come from the root `.env`; keys for this service only use the `AI_` prefix.
- `routes/` - route files; `health.ts` serves `GET /health`, `v1.ts` the token-checked API routes (`POST /v1/ingest` takes the file as an `application/octet-stream` body; `POST /v1/reembed` takes only ids and the file checksum and answers `file_needed` when the file must be sent; `POST /v1/documents/missing` and `GET /v1/documents/:id/ingestions` let the API reconcile and inspect ingests; `POST /v1/documents/text` returns a document's stored text by page).
- `app/http/` - `middleware/service-token.ts`, `validators/` (Zod schemas, checked with `validate()` from `app/support/validate.ts`, like `$request->validate()`), thin `controllers/` that call one action in `app/actions/`.
- `app/services/` - `extractor` (validates with `file-validator.ts` first: allowed format, size, zip limits, then the MIME type detected by `file-type` must match; then TXT/CSV in process; PDF/DOCX/XLSX through `sandbox.ts`, which runs `parse-worker.ts` → `parsers.ts` in a child process), `chunker`, `chunk-store` (the only code that touches `document_chunks` and `ai_indexed_documents`; deletes record ids in `ai_deletions` so a running ingest saves nothing; `searchChunks` ranks one request's ready chunks of one index version, in PostgreSQL if the optional `pgvector` extension is on, else in the service; `searchLexical` ranks them by shared words with PostgreSQL full-text search), `ingestions` (the lease, kept texts, and stage record of each ingest in `ai_ingestions`), `index-versions` (which embedding index version is active and which is being built; switches and prunes them), `retriever` (embeds the question, runs both searches with their floors, merges them with `fusion.ts`'s reciprocal-rank fusion in hybrid mode), `answerer` (prompt, streamed SSE events; `support/sse.ts` formats events), `grounding` (splits an answer into sentences and checks each one's citations), `budget` (`checkBudget()` refuses new work over the daily budgets). `app/support/tokens.ts` estimates tokens; `errors.ts` sends the `{ error: { code, message, details? } }` envelope.
- `app/models/` - Drizzle tables. `app/providers/database.ts` - `db()`, one pooled connection per process, closed on shutdown.
- `config/ai.ts` + `app/providers/ai.ts` - `models()` returns the chat model of `AI_PROVIDER` and the embedding model of `AI_EMBEDDING_PROVIDER` and the provider options every call passes; tests swap in the AI SDK's mock models with `useModels()`. Never call a live provider in tests; `tests/unit/ai-requests.test.ts` stubs `fetch` to check what each provider is sent.
- `.env.example` - for running without Docker; `dev`, `start`, and drizzle-kit load `ai/.env` if it exists. Docker uses the root `.env`.
- `docker/` - Docker-only scripts; `db-setup.sh` creates the database and role.
- `database/` - `migrations/` (from `bun run db:generate`), `migrate.ts` (production migrator, `bun run db:migrate:dist`). In development, `bun run db:migrate` runs `drizzle-kit migrate`; both use the same migrations table. In Docker, the pgsql service runs `docker/db-setup.sh` when its volume is first created, and `docker compose run --rm migrate --ai` migrates; on an older volume, run `docker compose exec pgsql sh /docker-entrypoint-initdb.d/ai-database.sh` once.
- `eval/` - the Ask AI evaluation; `eval/README.md` maps its folders.
- Other folders follow the tree in the design doc; empty ones keep a `.gitkeep`.

## Conventions

- kebab-case file names; named exports, except config files.
- ESM with `.js` extensions on relative imports (`nodenext`).
- Tests, dev, and production all use `buildApp()`, so they run the same app.
- Production runs compiled JS from `dist/`, never `.ts`.
- Portable code only: use web standards and `node:` built-ins that Bun and Deno support; no `Bun.*` or `Deno.*` APIs.
- Internal only: every route except `GET /health` will check `AI_SERVICE_TOKEN`.
- Owner isolation: every `document_chunks` query is scoped to one owner and request in one place; never query it directly from a route or action.

## Tests

- `tests/unit/` - pure logic. `tests/feature/` - routes through `app.inject()` and the AI database.
- Parser fixtures (PDF, DOCX, XLSX, a scanned PDF, a zip bomb) live in `tests/fixtures/`.
- Tests use the in-memory `pglite` connection (`AI_DB_CONNECTION` in `vitest.config.ts`), like Laravel's in-memory SQLite; no database server needed.

```bash
bun run dev                              # tsx watch
bun run test:types                       # tsc type check
bun run test:lint                        # ESLint
bunx vitest run tests/feature/health.test.ts
bun run test                             # everything
bun run eval                             # offline evaluation (CI runs it)
bun run eval:live --max-cost=0.5         # same cases with the real models; costs money
bun run eval:free                        # the same on Gemini's free tier; --repeat=3 runs each case 3 times
bun run eval:judge --free                # a second model checks the answers of the newest live run
bun run bench:retrieval                  # hybrid vs vector-only quality and latency
bun run build && bun run start           # compiled build
```
