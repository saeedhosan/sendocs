import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accountApi } from '../../../src/features/account/api'
import { BillingPage } from '../../../src/features/account/pages/BillingPage'
import type { AccountUsage } from '../../../src/features/account/types'

vi.mock('../../../src/features/account/api', () => ({
  accountApi: { usage: vi.fn() },
}))

const usageMock = vi.mocked(accountApi.usage)

function makeUsage(overrides: Partial<AccountUsage> = {}): AccountUsage {
  return {
    plan: 'free',
    requests: { used: 2, limit: 5, remaining: 3, resetsAt: null },
    storage: { usedBytes: 50 * 1024 * 1024, limitBytes: 250 * 1024 * 1024 },
    itemsPerRequestLimit: 5,
    maxFileSizeBytes: 10 * 1024 * 1024,
    ...overrides,
  }
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/account/billing']}>
      <BillingPage />
    </MemoryRouter>,
  )
}

describe('BillingPage', () => {
  beforeEach(() => {
    usageMock.mockReset()
  })

  it('shows Free usage, limits, and the plan comparison', async () => {
    usageMock.mockResolvedValue(makeUsage())
    renderPage()

    expect(await screen.findByText('2 of 5 used')).toBeInTheDocument()
    expect(screen.getByText('3 left. Free requests do not reset.')).toBeInTheDocument()
    expect(screen.getByText('50 MB of 250 MB')).toBeInTheDocument()
    expect(screen.getByText('Up to 5')).toBeInTheDocument()
    expect(screen.getByText('10 MB')).toBeInTheDocument()

    const plans = screen.getByRole('list', { name: 'Plans' })
    const current = within(plans).getByText('Current plan').closest('li') as HTMLElement
    expect(within(current).getByText('Free')).toBeInTheDocument()
    expect(within(plans).getByText('$10 / month')).toBeInTheDocument()
    expect(within(plans).getByText('$20 / month')).toBeInTheDocument()
  })

  it('shows the renewal date for a paid plan', async () => {
    usageMock.mockResolvedValue(
      makeUsage({
        plan: 'pro',
        requests: { used: 7, limit: 25, remaining: 18, resetsAt: '2027-01-10T12:00:00Z' },
      }),
    )
    renderPage()

    expect(await screen.findByText('7 of 25 used')).toBeInTheDocument()
    expect(screen.getByText(/18 left\. Resets on/)).toBeInTheDocument()
  })

  it('offers a retry when usage cannot be loaded', async () => {
    usageMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(makeUsage())
    renderPage()

    const retry = await screen.findByRole('button', { name: 'Retry' })
    retry.click()

    expect(await screen.findByText('2 of 5 used')).toBeInTheDocument()
  })
})
