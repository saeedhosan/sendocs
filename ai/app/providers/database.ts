import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite'
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator'
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js'
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

import config from '../../config/database.js'
import { deletions } from '../models/deletion.js'
import { documentChunks } from '../models/document-chunk.js'
import { indexVersions } from '../models/index-version.js'
import { indexedDocuments } from '../models/indexed-document.js'
import { ingestions } from '../models/ingestion.js'
import { usageEvents } from '../models/usage-event.js'

const schema = { deletions, documentChunks, indexVersions, indexedDocuments, ingestions, usageEvents }

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>

interface Connection {
  database: Database
  migrate: () => Promise<void>
  close: () => Promise<void>
}

let current: Connection | undefined

function connect(): Connection {
  const migrationsFolder = config.migrations.folder

  if (config.default === 'pglite') {
    // Makes pgvector available; it is off until CREATE EXTENSION, as on a server.
    const client = new PGlite(config.connections.pglite.dataDir, { extensions: { vector } })
    const database = drizzlePglite({ client, schema })

    return {
      database,
      migrate: () => migratePglite(database, { migrationsFolder }),
      close: () => client.close(),
    }
  }

  const { pgsql } = config.connections
  const { pool } = config
  const client = postgres({
    host: pgsql.host,
    port: pgsql.port,
    database: pgsql.database,
    username: pgsql.username,
    password: pgsql.password,
    max: pool.max,
    idle_timeout: pool.idleTimeout,
    max_lifetime: pool.maxLifetime,
    connect_timeout: pool.connectTimeout,
    onnotice: () => undefined,
  })
  const database = drizzlePostgres(client, { schema })

  return {
    database,
    migrate: () => migratePostgres(database, { migrationsFolder }),
    close: () => client.end({ timeout: 5 }),
  }
}

function connection(): Connection {
  current ??= connect()

  return current
}

/**
 * The process-wide database, created on first use. Its pool keeps
 * connections open across requests, like Laravel under Octane.
 */
export function db(): Database {
  return connection().database
}

/**
 * Apply pending migrations on the default connection.
 */
export async function migrateDatabase(): Promise<void> {
  await connection().migrate()
}

/**
 * Close the connection and its pool. Called when the server shuts down.
 */
export async function closeDatabase(): Promise<void> {
  const closing = current

  current = undefined

  await closing?.close()
}
