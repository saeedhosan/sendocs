import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // Like Laravel's phpunit.xml: tests use the in-memory database and a
    // fixed service token.
    env: {
      AI_DB_CONNECTION: 'pglite',
      AI_SERVICE_TOKEN: 'test-service-token',
    },
  },
})
