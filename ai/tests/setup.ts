import { afterAll, beforeAll } from 'vitest'

import { closeDatabase, migrateDatabase } from '../app/providers/database.js'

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
