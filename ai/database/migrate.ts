import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

import config from '../config/database.js'

/**
 * Apply pending migrations as the migration role, which owns the tables.
 */
const client = postgres({
  host: config.connection.host,
  port: config.connection.port,
  database: config.connection.database,
  username: config.migrations.username,
  password: config.migrations.password,
  max: 1,
  onnotice: () => undefined,
})

try {
  await migrate(drizzle(client), { migrationsFolder: config.migrations.folder })
  console.log('AI database migrated.')
} finally {
  await client.end()
}
