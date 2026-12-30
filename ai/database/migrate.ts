import { closeDatabase, migrateDatabase } from '../app/providers/database.js'
import { backfill } from './backfill.js'

/**
 * Apply pending migrations to the AI database, then the backfill. Production
 * runs this compiled file; development uses `drizzle-kit migrate` and then
 * `database/backfill.ts` (`bun run db:migrate`). Both share one migrations table.
 */
try {
  await migrateDatabase()
  await backfill()
  console.log('AI database migrated.')
} finally {
  await closeDatabase()
}
