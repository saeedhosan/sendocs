import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // Like Laravel's phpunit.xml: tests use the in-memory database, a
    // fixed service token, and a fixed encryption key.
    env: {
      AI_DB_CONNECTION: 'pglite',
      AI_SERVICE_TOKEN: 'test-service-token',
      AI_ENCRYPTION_KEY: 'base64:dGVzdC1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcyEhISE=',
    },
  },
})
