import { env } from '../app/support/env.js'

function connectionName(name: string): 'pgsql' | 'pglite' {
  if (name !== 'pgsql' && name !== 'pglite') {
    throw new Error(`AI_DB_CONNECTION must be pgsql or pglite, got "${name}"`)
  }

  return name
}

export default {
  /*
  |--------------------------------------------------------------------------
  | Default Database Connection
  |--------------------------------------------------------------------------
  |
  | The connection the service uses. "pgsql" is the real database. "pglite"
  | is PostgreSQL compiled to WebAssembly, running in memory inside the
  | process; the tests use it, like Laravel tests use in-memory SQLite.
  |
  */

  default: connectionName(env('AI_DB_CONNECTION', 'pgsql')),

  /*
  |--------------------------------------------------------------------------
  | Database Connections
  |--------------------------------------------------------------------------
  |
  | The AI service's own PostgreSQL database is separate from the API's,
  | with its own credentials: the two services never read each other's
  | tables and talk only over HTTP.
  |
  */

  connections: {
    pgsql: {
      host: env('AI_DB_HOST', '127.0.0.1'),
      port: env('AI_DB_PORT', 5432),
      database: env('AI_DB_DATABASE', 'sendocs_ai'),
      username: env('AI_DB_USERNAME', 'sendocs_ai'),
      password: env('AI_DB_PASSWORD', ''),
    },

    pglite: {
      dataDir: env('AI_DB_PGLITE_DATA_DIR', 'memory://'),
    },
  },

  /*
  |--------------------------------------------------------------------------
  | Migrations
  |--------------------------------------------------------------------------
  |
  | drizzle-kit writes the SQL migration files to this folder, and
  | database/migrate.ts applies the pending ones.
  |
  */

  migrations: {
    folder: 'database/migrations',
  },

  /*
  |--------------------------------------------------------------------------
  | Connection Pool
  |--------------------------------------------------------------------------
  |
  | Like Laravel under Octane, each process keeps its connections open and
  | reuses them across requests. Connections are opened on first use, closed
  | when idle, recycled after their lifetime, and closed on shutdown.
  | Times are in seconds.
  |
  */

  pool: {
    max: env('AI_DB_POOL_MAX', 10),
    idleTimeout: env('AI_DB_POOL_IDLE_TIMEOUT', 30),
    maxLifetime: env('AI_DB_POOL_MAX_LIFETIME', 1800),
    connectTimeout: env('AI_DB_CONNECT_TIMEOUT', 5),
  },
}
