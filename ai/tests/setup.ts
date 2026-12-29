import { afterAll, beforeAll, beforeEach } from 'vitest'

import { closeDatabase, migrateDatabase } from '../app/providers/database.js'
import { useResolver } from '../app/services/downloader.js'

/*
| Tests use the in-memory "pglite" connection (set in vitest.config.ts), like
| Laravel tests use in-memory SQLite. Each test file gets a fresh database
| with every migration applied, so no database server is needed.
*/

beforeAll(async () => {
  await migrateDatabase()
})

afterAll(async () => {
  await closeDatabase()
})

/*
| Like the AI providers, DNS is never live in tests: every host name
| resolves to one public address. A test that needs other answers swaps in
| its own resolver with useResolver().
*/

beforeEach(() => {
  useResolver(() => Promise.resolve(['52.216.10.20']))
})
