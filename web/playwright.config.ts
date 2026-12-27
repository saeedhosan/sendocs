import os from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

// `bun run test:journey`: one real user journey against a running stack, with
// nothing mocked. Everything else runs `tests/e2e` against the dev server.
const journey = process.env.JOURNEY === 'true'

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

// Keep run artifacts (including the always-written .last-run.json) out of the
// repo; the e2e suite also runs inside the docker web container as root.
const outputDir = path.join(os.tmpdir(), 'playwright-results')

export default defineConfig({
  testDir: journey ? './tests/journey' : './tests/e2e',
  outputDir,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // A second try would hide a real failure of the stack.
  retries: process.env.CI && !journey ? 1 : 0,
  timeout: journey ? 90_000 : 30_000,
  expect: { timeout: journey ? 15_000 : 5_000 },
  reporter: process.env.CI ? 'github' : 'list',
  // Serve the SPA without requiring the compose stack: unauthenticated
  // journeys only need the client, and a reachable-or-not API proxy both
  // funnel into the same guest state.
  webServer: journey
    ? undefined
    : {
        command: 'bun run dev',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
        env: {
          PLAYWRIGHT: 'true',
        },
      },
  use: {
    baseURL,
    trace: journey ? 'retain-on-failure' : 'on-first-retry',
    screenshot: journey ? 'only-on-failure' : 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
