import { closeDatabase, migrateDatabase } from '../app/providers/database.js'

/**
 * Apply pending migrations to the AI database. Production runs this compiled
 * file; development uses `drizzle-kit migrate`. Both share one migrations table.
 */
try {
  await migrateDatabase()
  console.log('AI database migrated.')
} finally {
  await closeDatabase()
}
