import { expect, test } from '@playwright/test'
import { expectAccessible } from '../helpers/accessibility'

/*
 * End-to-end coverage for the Phase 1 auth journeys.
 *
 * These are browser smoke tests for the client-side flows, so the API is
 * faked at the network boundary: the SPA talks to a mocked /api/v1 contract
 * instead of the compose stack. Real API behaviour is exercised by the
 * Laravel suite and the Vitest feature tests.
 */

const sessionPayload = {
  user: {
    id: '1',
    name: 'Alex Morgan',
    email: 'alex@example.com',
    emailVerifiedAt: null,
    hasPassword: true,
    googleConnected: false,
  },
  csrfToken: 'e2e-csrf',
  expiresAt: '2099-01-01T00:00:00Z',
}

function json(status: number, body: unknown): {
  status: number
  contentType: string
  body: string
} {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

test.describe('unauthenticated shell', () => {
  test('a guest is redirected from the dashboard to sign in', async ({ page }) => {
    await page.goto('/dashboard')

    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  })

  test('the sign-in form reports required fields', async ({ page }) => {
    await page.goto('/login')

    await page.getByRole('button', { name: /^sign in$/i }).click()

    await expect(page.getByText('Enter your email address.')).toBeVisible()
    await expect(page.getByText('Enter your password.')).toBeVisible()
    await expectAccessible(page)
  })

  test('a guest can reach account creation', async ({ page }) => {
    await page.goto('/login')

    await page.getByRole('link', { name: /create account/i }).click()

    await expect(page).toHaveURL(/\/register$/)
    await expect(
      page.getByRole('heading', { name: 'Create your account' }),
    ).toBeVisible()
  })

  test('forgot password confirms the reset email was requested', async ({ page }) => {
    await page.route('**/api/v1/auth/password/forgot', (route) =>
      route.fulfill({ status: 202, contentType: 'application/json', body: '{}' }),
    )

    await page.goto('/forgot-password')

    await page.getByLabel('Email address').fill('someone@example.com')
    await page.getByRole('button', { name: /send reset link/i }).click()

    await expect(
      page.getByRole('heading', { name: 'Check your inbox' }),
    ).toBeVisible()
  })
})

test.describe('authenticated shell', () => {
  test('restores a valid cookie session on a fresh application load', async ({ page }) => {
    let sessionCalls = 0
    await page.route('**/api/v1/auth/session', (route) => {
      sessionCalls += 1
      return route.fulfill(json(200, sessionPayload))
    })
    await page.route(/\/api\/v1\/requests(\?.*)?$/, (route) =>
      route.fulfill(json(200, { data: [], nextCursor: null })),
    )

    await page.goto('/dashboard')

    await expect(page.getByText('No document requests yet')).toBeVisible()
    expect(sessionCalls).toBeGreaterThan(0)
  })

  test('sign in moves a guest to the dashboard', async ({ page }) => {
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill(json(200, sessionPayload)),
    )
    await page.route(/\/api\/v1\/requests(\?.*)?$/, (route) =>
      route.fulfill(json(200, { data: [], nextCursor: null })),
    )

    await page.goto('/login')

    await page.getByLabel('Email address').fill('alex@example.com')
    await page.getByLabel('Password', { exact: true }).fill('correcthorsebattery')
    await page.getByRole('button', { name: /^sign in$/i }).click()

    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(
      page.getByText('No document requests yet'),
    ).toBeVisible()
  })

  test('an owner can delete their account', async ({ page }) => {
    let signedIn = false
    await page.route('**/api/v1/auth/account/deletion-link', (route) =>
      route.fulfill(json(202, {})),
    )
    await page.route('**/api/v1/auth/account', (route) =>
      route.fulfill({ status: 204 }),
    )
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
    await page.goto('/login')
    await page.getByLabel('Email address').fill('alex@example.com')
    await page.getByLabel('Password', { exact: true }).fill('correcthorsebattery')
    await page.getByRole('button', { name: /^sign in$/i }).click()
    await page.goto('/settings/delete')

    await expect(
      page.getByRole('heading', { name: 'Delete account' }),
    ).toBeVisible()

    await page.getByLabel('Confirm your email').fill(sessionPayload.user.email)
    await page.getByRole('button', { name: 'Email me a confirmation link' }).click()
    await expect(page.getByText('We sent a link to')).toBeVisible()

    await page.goto('/settings/delete?token=emailed-token')
    await page.getByRole('button', { name: /^delete account$/i }).click()

    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByRole('heading', { name: 'Sign in' }),
    ).toBeVisible()
  })

  test('a signed-in Google owner creates a password from the emailed link', async ({ page }) => {
    const user = { ...sessionPayload.user, hasPassword: false }
    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill(json(200, { ...sessionPayload, user })),
    )
    await page.route('**/api/v1/auth/password/reset', (route) =>
      route.fulfill(json(200, sessionPayload)),
    )

    await page.goto('/reset-password?token=emailed-token')
    await page.getByLabel('New password', { exact: true }).fill('correcthorsebattery')
    await page.getByLabel('Confirm new password').fill('correcthorsebattery')
    const reset = page.waitForRequest('**/api/v1/auth/password/reset')
    await page.getByRole('button', { name: 'Save password' }).click()

    expect((await reset).postDataJSON()).toEqual({
      token: 'emailed-token',
      password: 'correcthorsebattery',
    })
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('an unverified owner can resend the verification email', async ({ page }) => {
    let signedIn = false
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
    await page.route(/\/api\/v1\/requests(\?.*)?$/, (route) =>
      route.fulfill(json(200, { data: [], nextCursor: null })),
    )
    await page.route('**/api/v1/auth/email/resend', (route) =>
      route.fulfill(json(202, {})),
    )

    await page.goto('/login')
    await page.getByLabel('Email address').fill('alex@example.com')
    await page.getByLabel('Password', { exact: true }).fill('correcthorsebattery')
    await page.getByRole('button', { name: /^sign in$/i }).click()
    await page.goto('/dashboard')

    await expect(page.getByText('Verify your email address')).toBeVisible()
    await page.getByRole('button', { name: /resend email/i }).click()
    await expect(page.getByText(/verification email sent/i)).toBeVisible()
  })
})
