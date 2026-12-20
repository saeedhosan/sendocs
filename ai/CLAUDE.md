# AI Service

Internal service for the AI assistant (Ask AI). Fastify 5, strict TypeScript 6, Node 26. Package manager: Bun (`bun.lock`); Node runs the code. Design: `docs/features/ai-assistant.md`.

## Layout

- `bootstrap/app.ts` - main entry. `buildApp()` registers routes; it listens only when run directly.
- `app/foundation/server.ts` - low-level Fastify setup: create, listen, graceful shutdown.
- `config/` - env config, validated at startup. Keys use the `AI_` prefix (shared root `.env`).
- `routes/` - route files; `health.ts` serves `GET /health`.
- Other folders follow the tree in the design doc; empty ones keep a `.gitkeep`.

## Conventions

- kebab-case file names; named exports only.
- ESM with `.js` extensions on relative imports (`nodenext`).
- Tests, dev, and production all use `buildApp()`, so they run the same app.
- Production runs compiled JS from `dist/`, never `.ts`.
- Internal only: every route except `GET /health` will check `AI_SERVICE_TOKEN`.

## Tests

- `tests/unit/` - pure logic. `tests/feature/` - routes through `app.inject()`.

```bash
bun run dev                              # tsx watch
bun run test:lint                        # tsc and ESLint
bunx vitest run tests/feature/health.test.ts
bun run test                             # everything
bun run build && bun run start           # compiled build
```
