import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Feature tests share one database; run files one at a time.
    fileParallelism: false,
  },
})
