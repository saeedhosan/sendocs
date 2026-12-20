import { defineConfig } from 'drizzle-kit'

import config from './config/database.js'

const { connection, migrations } = config

export default defineConfig({
  dialect: 'postgresql',
  schema: './app/models/*.ts',
  out: migrations.folder,
  dbCredentials: {
    host: connection.host,
    port: connection.port,
    database: connection.database,
    user: connection.username,
    password: connection.password,
    ssl: false,
  },
})
