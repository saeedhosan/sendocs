import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

/*
 * Each step crosses services that the API and web suites replace or mock, so it
 * can break in production while they pass. Keep everything else in those suites.
 * Only the AI provider is fake: see fake-ai.mjs.
 */

const lease = path.join(import.meta.dirname, '../../../ai/tests/fixtures/sample.pdf')

test('an owner collects a file from a client and asks AI about it', async ({ page, browser }) => {
  await test.step('the owner signs up', async () => {
    await page.goto('/register')
    await page.getByLabel('Full name').fill('Journey Owner')
    await page.getByLabel('Work email address').fill(`journey-${Date.now()}@example.com`)
    await page.getByLabel('Password', { exact: true }).fill('Journey-Passw0rd!')
    await page.getByLabel('Confirm password', { exact: true }).fill('Journey-Passw0rd!')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('heading', { name: 'Document Requests' })).toBeVisible()
  })

  const link = await test.step('the owner creates a request and copies its link', async () => {
    await page.getByRole('button', { name: 'New request' }).click()
    await page.getByLabel('Title').fill('Office lease')
    await page.getByLabel('Document 1', { exact: true }).fill('Signed lease')

    // The form starts with more than one empty row.
    while ((await page.getByLabel(/^Document \d+$/).count()) > 1) {
      await page.getByRole('button', { name: 'Remove document 2' }).click()
    }

    await page.getByRole('button', { name: 'Create request' }).click()
    const url = await page.getByLabel('Client portal link').inputValue()
    await page.getByRole('button', { name: 'Done' }).click()

    return url
  })

  // The client has another browser and no account.
  const clientContext = await browser.newContext()
  const client = await clientContext.newPage()

  await test.step('the client uploads the file', async () => {
    await client.goto(link)
    await expect(client.getByRole('heading', { name: 'Office lease' })).toBeVisible()
    await client.getByLabel('Choose a file for Signed lease').setInputFiles(lease)
    await expect(client.getByText('You may safely close this browser window.')).toBeVisible()
  })

  await test.step('the owner downloads the same file', async () => {
    await page.goto('/dashboard')
    await page.getByRole('link', { name: 'Office lease' }).click()
    await expect(page.getByText('sample.pdf')).toBeVisible()

    // DIAGNOSTIC, to be removed.
    const strip = (url: string) => url.split('?')[0]
    page.on('request', (r) => console.log('DIAG request', r.method(), strip(r.url())))
    page.on('response', async (r) => {
      console.log('DIAG response', r.status(), strip(r.url()), JSON.stringify(r.headers()))
      if (r.status() >= 400) console.log('DIAG body', (await r.text().catch(String)).slice(0, 600))
    })
    page.on('requestfailed', (r) => console.log('DIAG failed', strip(r.url()), r.failure()?.errorText))
    page.on('console', (m) => console.log('DIAG console', m.text().slice(0, 400)))
    console.log('DIAG href', strip((await page.getByRole('link', { name: 'Download' }).getAttribute('href')) ?? 'none'))
    setTimeout(() => console.log('DIAG page', strip(page.url())), 5000)
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download' }).click()
    expect(await readFile(await (await download).path())).toEqual(await readFile(lease))
  })

  await test.step('the owner asks AI about the file', async () => {
    await page.getByRole('button', { name: 'Ask AI about Signed lease' }).click()
    await page.getByLabel('Your question').fill('How much is the rent?')
    await page.getByRole('button', { name: 'Send question' }).click()
    // The first question waits for the worker to prepare the file.
    await expect(page.getByText('The rent is 1200 USD per month [1].')).toBeVisible({ timeout: 45_000 })
  })

  await clientContext.close()
})
