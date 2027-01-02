import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { expectAccessible } from '../helpers/accessibility'

/*
 * Browser tests for Ask AI, driven against a mocked /api/v1 contract. The AI
 * service and its relay are covered by their own suites.
 */

// Intercepted below; same-origin, so the browser never contacts another host.
const storageUrl = '/storage/statement.pdf'

const session = {
  user: { id: '1', name: 'Alex Morgan', email: 'alex@example.com', emailVerifiedAt: null, hasPassword: true, googleConnected: false },
  csrfToken: 'e2e-csrf',
  expiresAt: '2099-01-01T00:00:00Z',
}

function detail(qaStatus: string | null) {
  return {
    id: 'r1',
    title: '2024 Corporate Tax Return',
    status: 'complete',
    uploaded: 1,
    total: 1,
    lastActivityAt: null,
    createdAt: '2026-06-01T10:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    revokedAt: null,
    items: [
      {
        id: 'i1',
        label: 'Bank statement',
        position: 1,
        state: 'uploaded',
        document: {
          id: 'd1',
          originalName: 'statement.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1000,
          uploadedAt: '2026-06-01T10:00:00Z',
          downloadUrl: storageUrl,
          qaStatus,
          qaRetrying: false,
        },
      },
    ],
  }
}

function sse(events: [string, unknown][]): string {
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
}

/** An owner with one uploaded file, which is ready soon after the first question. */
async function openRequest(page: Page, answer: [string, unknown][]) {
  let enabled = false
  let saved: unknown[] = []

  await page.route(`**${storageUrl}`, (route) =>
    route.fulfill({
      contentType: 'application/pdf',
      headers: { 'content-disposition': 'attachment; filename="statement.pdf"' },
      body: 'Statement',
    }),
  )
  await page.route('**/api/v1/auth/session', (route) => route.fulfill({ json: session }))
  await page.route('**/api/v1/requests/r1', (route) =>
    route.fulfill({ json: detail(enabled ? 'ready' : null) }),
  )
  await page.route('**/api/v1/requests/r1/items/i1/assistant', (route) => {
    enabled = true
    return route.fulfill({ json: { documentId: 'd1', qaStatus: 'pending' } })
  })
  await page.route('**/api/v1/requests/r1/questions', (route) => {
    saved = [
      {
        id: 'm1',
        question: route.request().postDataJSON().question,
        answer: 'The closing balance is $4,210.55 [1].',
        status: 'answered',
        citations: [found[1]?.[1]],
        createdAt: '2026-06-01T10:00:00Z',
      },
    ]
    return route.fulfill({ contentType: 'text/event-stream', body: sse(answer) })
  })
  await page.route('**/api/v1/requests/r1/items/i1/conversation', (route) => {
    if (route.request().method() === 'DELETE') {
      saved = []
      return route.fulfill({ status: 204 })
    }

    return route.fulfill({ json: { data: saved, nextCursor: null } })
  })

  await page.goto('/requests/r1')
}

async function ask(page: Page, question: string) {
  await page.getByRole('button', { name: 'Ask AI about Bank statement' }).click()
  await page.getByLabel('Your question').fill(question)
  await page.getByRole('button', { name: 'Send question' }).click()
  await expect(page.getByText('Reading…')).toBeVisible()
}

const found: [string, unknown][] = [
  ['stage', { stage: 'thinking' }],
  ['citation', { n: 1, itemId: 'i1', itemLabel: 'Bank statement', originalName: 'statement.pdf', page: 2 }],
  ['token', { text: 'The closing balance is $4,210.55 [1].' }],
  ['done', { found: true, citations: [1] }],
]

const source = 'Download [1] Bank statement · statement.pdf · page 2'

test('an owner asks about a file and downloads the cited source', async ({ page }) => {
  await openRequest(page, found)
  await ask(page, 'What is the closing balance?')
  await expect(page.getByText('The closing balance is $4,210.55 [1].')).toBeVisible()
  await expectAccessible(page)

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: source }).click()
  expect((await download).suggestedFilename()).toBe('statement.pdf')

  // Files are never shown in the page.
  await expect(page.locator('iframe, embed, object')).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Ask AI' })).toBeVisible()
})

test('closing the chat keeps its answer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openRequest(page, found)
  await ask(page, 'What is the closing balance?')
  await expect(page.getByRole('button', { name: source })).toBeVisible()

  await page.getByRole('button', { name: 'Close Ask AI' }).click()
  await expect(page.getByRole('dialog', { name: 'Ask AI' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Ask AI about Bank statement' }).click()
  await expect(page.getByText('The closing balance is $4,210.55 [1].')).toBeVisible()
})

test('the chat is back after a reload, until it is cleared', async ({ page }) => {
  await openRequest(page, found)
  await ask(page, 'What is the closing balance?')
  await expect(page.getByRole('button', { name: source })).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'Ask AI about Bank statement' }).click()
  await expect(page.getByText('What is the closing balance?')).toBeVisible()
  await expect(page.getByRole('button', { name: source })).toBeVisible()

  await page.getByRole('button', { name: 'Clear chat' }).click()
  await page
    .getByRole('dialog', { name: 'Clear this chat?' })
    .getByRole('button', { name: 'Clear chat' })
    .click()
  await expect(page.getByText(/^Ask anything about this file/)).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'Ask AI about Bank statement' }).click()
  await expect(page.getByText(/^Ask anything about this file/)).toBeVisible()
  await expect(page.getByText('What is the closing balance?')).toHaveCount(0)
})

test('a question the file does not answer shows not found', async ({ page }) => {
  await openRequest(page, [
    ['done', { found: false, citations: [], message: 'This file does not name a landlord.' }],
  ])
  await ask(page, 'Who is the landlord?')

  await expect(page.getByText('This file does not name a landlord.')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Sources' })).toHaveCount(0)
})

test('the client portal shows no trace of Ask AI', async ({ page }) => {
  const requested: string[] = []
  page.on('request', (request) => requested.push(new URL(request.url()).pathname))
  await page.route('**/api/v1/portal/**', (route) =>
    route.fulfill({
      json: {
        title: 'Corporate Onboarding',
        status: 'complete',
        uploaded: 1,
        total: 1,
        lastActivityAt: null,
        expiresAt: '2099-01-01T00:00:00Z',
        maxFileSizeBytes: 10 * 1024 * 1024,
        items: [
          {
            id: 'i1',
            label: 'Bank statement',
            position: 1,
            state: 'uploaded',
            file: { originalName: 'statement.pdf', sizeBytes: 7, uploadedAt: '2026-06-01T10:00:00Z' },
          },
        ],
      },
    }),
  )

  await page.goto(`/portal/${'a'.repeat(43)}`)

  await expect(page.getByText('All documents received')).toBeVisible()
  await expect(page.getByText(/\bAI\b/)).toHaveCount(0)
  expect(requested.filter((path) => /\/api\/.*\/(assistant|questions|conversation)/.test(path))).toEqual([])
})
