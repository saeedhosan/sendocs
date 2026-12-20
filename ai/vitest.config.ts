import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // Like Laravel's phpunit.xml: tests use the in-memory database.
    env: {
      AI_DB_CONNECTION: 'pglite',
    },
  },
})
