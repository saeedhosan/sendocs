import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { SessionPayload } from '../../src/features/auth/types.js'
import { expectAccessible } from '../helpers/accessibility'

const pictureUrl = 'https://lh3.googleusercontent.com/a/example'
const sessionPayload = {
  user: {
    id: '1',
    name: 'Alex Morgan',
    email: 'alex@example.com',
    emailVerifiedAt: null,
    hasPassword: true,
    googleConnected: false,
    pictureUrl,
  },
  csrfToken: 'csrf-123',
  expiresAt: '2099-01-01T00:00:00Z',
}

function json(status: number, body: unknown) {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  }
}

async function signInAndOpenAccount(page: Page, payload: SessionPayload = sessionPayload) {
  let signedIn = false

  await page.route('**/api/v1/auth/login', (route) => {
    signedIn = true
    return route.fulfill(json(200, payload))
  })
  await page.route('**/api/v1/auth/session', (route) =>
    route.fulfill(
      signedIn
        ? json(200, payload)
        : json(401, { error: { code: 'unauthenticated', message: 'Not signed in.' } }),
    ),
  )
  await page.goto('/login')
  await page.getByLabel('Email address').fill('alex@example.com')
  await page.getByLabel('Password', { exact: true }).fill('correcthorsebattery')
  await page.getByRole('button', { name: /^sign in$/i }).click()
  await page.goto('/account')
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
}

test.describe('account profile', () => {
  test('shows profile details without persisting session data in browser storage', async ({ page }) => {
    await signInAndOpenAccount(page)

    await expect(page.getByLabel('Full name')).toHaveValue('Alex Morgan')
    await expect(page.getByLabel('Email address')).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Update profile' })).toBeDisabled()
    await expectAccessible(page)
    await expect(page.getByRole('main').getByRole('img', { name: 'Alex Morgan profile picture' })).toBeVisible()

    const storageLength = await page.evaluate(() => sessionStorage.length)
    expect(storageLength).toBe(0)
  })

  // The dev server sends no CSP, so apply the one each production server sends.
  for (const file of ['public/.htaccess', 'docker/nginx.conf']) {
    test(`shows the Google picture under the image policy in ${file}`, async ({ page }) => {
      const config = await readFile(path.join(import.meta.dirname, '../..', file), 'utf8')
      const policies = [...config.matchAll(/img-src [^;]+/g)].map(([policy]) => policy)
      expect(policies.length).toBeGreaterThan(0)

      await page.route('**/account', async (route) => {
        const response = await route.fetch()
        await route.fulfill({
          response,
          headers: { ...response.headers(), 'content-security-policy': policies.join(', ') },
        })
      })
      await page.route(pictureUrl, (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"/>',
        }),
      )
      await signInAndOpenAccount(page)

      const picture = page.getByRole('main').locator(`img[src="${pictureUrl}"]`)
      await expect(picture).toHaveJSProperty('naturalWidth', 96)
    })
  }

  test('falls back to a single initial when the Google profile image fails', async ({ page }) => {
    await page.route(pictureUrl, (route) => route.fulfill({ status: 404, body: '' }))
    await signInAndOpenAccount(page)

    await expect(
      page.getByRole('main').getByRole('img', { name: 'Alex Morgan profile picture' }),
    ).toHaveText('A')
  })

  test('connects Google and returns to the account page', async ({ page }) => {
    await signInAndOpenAccount(page)
    await page.route('**/api/v1/auth/oauth/google/connect', (route) =>
      route.fulfill(json(200, { authUrl: '/auth/google/callback?code=google-code&state=state-token' })),
    )
    await page.route('**/api/v1/auth/oauth/google/callback*', (route) =>
      route.fulfill(json(200, { ...sessionPayload, user: { ...sessionPayload.user, googleConnected: true } })),
    )

    await page.getByLabel('Password', { exact: true }).fill('correcthorsebattery')
    await page.getByRole('button', { name: 'Connect Google' }).click()

    await expect(page).toHaveURL(/\/account$/)
    await expect(page.getByText('Google is connected')).toBeVisible()
  })

  test('updates the display name and refreshes the initials avatar', async ({ page }) => {
    const updatedSession = {
      ...sessionPayload,
      user: { ...sessionPayload.user, name: 'Alex Rivera', pictureUrl: null },
    }

    await page.route('**/api/v1/account', (route) =>
      route.fulfill(json(200, updatedSession)),
    )

    await signInAndOpenAccount(page, {
      ...sessionPayload,
      user: { ...sessionPayload.user, pictureUrl: null },
    })
    const nameField = page.getByLabel('Full name')
    await nameField.fill('Alex Rivera')
    await expect(page.getByRole('button', { name: 'Update profile' })).toBeEnabled()
    await page.getByRole('button', { name: 'Update profile' }).click()

    await expect(page.getByText('Your profile has been updated.')).toBeVisible()
    await expect(nameField).toHaveValue('Alex Rivera')
    await expect(page.getByRole('main').getByRole('img', { name: 'Alex Rivera profile picture' })).toHaveText('A')
  })

  test('opens Billing & usage from the account navigation', async ({ page }) => {
    await page.route('**/api/v1/account/usage', (route) =>
      route.fulfill(
        json(200, {
          plan: 'free',
          requests: { used: 2, limit: 5, remaining: 3, resetsAt: null },
          storage: { usedBytes: 52428800, limitBytes: 262144000 },
          itemsPerRequestLimit: 5,
          maxFileSizeBytes: 10485760,
          subscription: {
            plan: 'free',
            status: 'free',
            cancelAtPeriodEnd: false,
            currentPeriodEnd: null,
          },
        }),
      ),
    )
    await signInAndOpenAccount(page)

    await page.getByRole('link', { name: 'Billing & usage' }).click()

    await expect(page).toHaveURL(/\/account\/billing$/)
    await expect(page.getByRole('heading', { name: 'Billing & usage' })).toBeVisible()
    await expect(page.getByText('2 of 5 used')).toBeVisible()
    await expect(page.getByText('50 MB of 250 MB')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Upgrade to Pro' })).toBeVisible()
    await expectAccessible(page)
  })
})

test('returns to an app connection after signing in', async ({ page }) => {
  let signedIn = false
  const appUrl = 'http://localhost:3000/privacy?code=one-time'

  await page.route('**/api/v1/auth/login', (route) => {
    signedIn = true
    return route.fulfill(json(200, sessionPayload))
  })
  await page.route('**/api/v1/auth/session', (route) =>
    route.fulfill(
      signedIn
        ? json(200, sessionPayload)
        : json(401, { error: { code: 'unauthenticated', message: 'Not signed in.' } }),
    ),
  )
  await page.route('**/api/v1/mcp/authorization?client_id=app-1&state=xyz', (route) =>
    route.fulfill(
      json(
        200,
        route.request().method() === 'POST'
          ? { redirectUrl: appUrl }
          : { appName: 'AI app', redirectUri: 'https://app.example/callback', canWrite: true, canReadFiles: true, canViewAccount: true },
      ),
    ),
  )

  await page.goto('/connect-app?client_id=app-1&state=xyz')
  await page.getByLabel('Email address').fill('alex@example.com')
  await page.getByLabel('Password', { exact: true }).fill('correcthorsebattery')
  await page.getByRole('button', { name: /^sign in$/i }).click()

  await expect(page.getByRole('heading', { name: 'Connect AI app to Sendocs?' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Allow access' }).click()
  await expect(page).toHaveURL(appUrl)
})
