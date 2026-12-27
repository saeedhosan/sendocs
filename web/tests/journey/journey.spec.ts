import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

/*
 * One owner and one client use the real app from sign-up to a revoked link.
 * Only the AI provider is fake: see fake-ai.mjs.
 */

const lease = path.join(import.meta.dirname, '../../../ai/tests/fixtures/sample.pdf')

test('an owner collects a file from a client and asks AI about it', async ({ page, browser }) => {
  const email = `journey-${Date.now()}@example.com`
  const password = 'Journey-Passw0rd!'

  await test.step('the owner signs up', async () => {
    await page.goto('/register')
    await page.getByLabel('Full name').fill('Journey Owner')
    await page.getByLabel('Work email address').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByLabel('Confirm password', { exact: true }).fill(password)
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

    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download' }).click()
    expect(await readFile(await (await download).path())).toEqual(await readFile(lease))
  })

  const answer = page.getByText('The rent is 1200 USD per month [1].')

  await test.step('the owner asks AI about the file', async () => {
    await page.getByRole('button', { name: 'Ask AI about Signed lease' }).click()
    await page.getByLabel('Your question').fill('How much is the rent?')
    await page.getByRole('button', { name: 'Send question' }).click()
    // The first question waits for the worker to prepare the file.
    await expect(answer).toBeVisible({ timeout: 45_000 })
  })

  await test.step('the answer is still there after signing in again', async () => {
    await page.context().clearCookies()
    await page.goto('/login')
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('link', { name: 'Office lease' }).click()
    await page.getByRole('button', { name: 'Ask AI about Signed lease' }).click()
    await expect(answer).toBeVisible()
    await page.getByRole('button', { name: 'Close Ask AI' }).click()
  })

  await test.step('a revoked link stops working for the client', async () => {
    await page.getByRole('button', { name: 'Revoke link' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
    await expect(page.getByRole('button', { name: 'Revoke link' })).toBeDisabled()

    await client.goto(link)
    await client.reload()
    await expect(client.getByRole('heading', { name: 'This link is no longer active' })).toBeVisible()
  })

  await clientContext.close()
})
