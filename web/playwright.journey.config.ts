import os from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

/**
 * The full user journey against a running stack. Unlike `tests/e2e`, nothing is
 * mocked and no server is started: see `tests/journey/compose.yaml`.
 */
export default defineConfig({
  testDir: './tests/journey',
  outputDir: path.join(os.tmpdir(), 'playwright-journey'),
  forbidOnly: Boolean(process.env.CI),
  // A second try would hide a real failure, so there is none.
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: process.env.JOURNEY_BASE_URL ?? 'http://localhost:3000',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
