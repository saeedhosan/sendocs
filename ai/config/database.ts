import { env } from '../app/support/env.js'

export default {
  /*
  |--------------------------------------------------------------------------
  | Database Connection
  |--------------------------------------------------------------------------
  |
  | The AI service's own PostgreSQL database. It is separate from the API's
  | database, with its own credentials: the two services never read each
  | other's tables and talk only over HTTP.
  |
  */

  connection: {
    host: env('AI_DB_HOST', '127.0.0.1'),
    port: env('AI_DB_PORT', 5432),
    database: env('AI_DB_DATABASE', 'sendocs_ai'),
    username: env('AI_DB_USERNAME', 'sendocs_ai'),
    password: env('AI_DB_PASSWORD', ''),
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
