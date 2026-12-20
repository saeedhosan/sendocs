import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres, { type Sql } from 'postgres'

import config from '../../config/database.js'
import { documentChunks } from '../models/document-chunk.js'
import { usageEvents } from '../models/usage-event.js'

const schema = { documentChunks, usageEvents }

export type Database = PostgresJsDatabase<typeof schema>

let client: Sql | undefined
let database: Database | undefined

/**
 * The process-wide database, created on first use. Its pool keeps
 * connections open across requests, like Laravel under Octane.
 */
export function db(): Database {
  if (database === undefined) {
    const { connection, pool } = config

    client = postgres({
      host: connection.host,
      port: connection.port,
      database: connection.database,
      username: connection.username,
      password: connection.password,
      max: pool.max,
      idle_timeout: pool.idleTimeout,
      max_lifetime: pool.maxLifetime,
      connect_timeout: pool.connectTimeout,
      onnotice: () => undefined,
    })
    database = drizzle(client, { schema })
  }

  return database
}

/**
 * Close every pooled connection. Called when the server shuts down.
 */
export async function closeDatabase(): Promise<void> {
  if (client === undefined) {
    return
  }

  const closing = client

  client = undefined
  database = undefined

  await closing.end({ timeout: 5 })
}
