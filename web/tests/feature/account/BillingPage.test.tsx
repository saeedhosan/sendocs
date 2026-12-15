import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accountApi, billingApi } from '../../../src/features/account/api'
import { ApiError } from '../../../src/lib/api/client'
import { BillingPage } from '../../../src/features/account/pages/BillingPage'
import type { AccountUsage } from '../../../src/features/account/types'

vi.mock('../../../src/features/account/api', () => ({
  accountApi: { usage: vi.fn() },
  billingApi: { startCheckout: vi.fn(), openPortal: vi.fn() },
}))

const usageMock = vi.mocked(accountApi.usage)
const billing = vi.mocked(billingApi)

function makeUsage(overrides: Partial<AccountUsage> = {}): AccountUsage {
  return {
    plan: 'free',
    requests: { used: 2, limit: 5, remaining: 3, resetsAt: null },
    storage: { usedBytes: 50 * 1024 * 1024, limitBytes: 250 * 1024 * 1024 },
    itemsPerRequestLimit: 5,
    maxFileSizeBytes: 10 * 1024 * 1024,
    subscription: {
      plan: 'free',
      status: 'free',
      cancelAtPeriodEnd: false,
      currentPeriodEnd: null,
    },
    ...overrides,
  }
}

function paidUsage(subscription: Partial<AccountUsage['subscription']> = {}): AccountUsage {
  return makeUsage({
    plan: 'pro',
    requests: { used: 7, limit: 25, remaining: 18, resetsAt: '2027-01-10T12:00:00Z' },
    subscription: {
      plan: 'pro',
      status: 'active',
      cancelAtPeriodEnd: false,
      currentPeriodEnd: '2027-01-10T12:00:00Z',
      ...subscription,
    },
  })
}

function renderPage(entry = '/account/billing') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <BillingPage />
    </MemoryRouter>,
  )
}

describe('BillingPage', () => {
  beforeEach(() => {
    usageMock.mockReset()
    billing.startCheckout.mockReset()
    billing.openPortal.mockReset()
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

  it('sends a Free owner to Stripe Checkout for the chosen plan', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    usageMock.mockResolvedValue(makeUsage())
    billing.startCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com/c/pay/cs_1' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Max' }))

    expect(billing.startCheckout).toHaveBeenCalledWith('max')
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_1'))
    vi.unstubAllGlobals()
  })

  it('shows why checkout could not start', async () => {
    usageMock.mockResolvedValue(makeUsage())
    billing.startCheckout.mockRejectedValue(
      new ApiError('billing_unavailable', 'Paid plans are not available right now. Try again later.', 503),
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }))

    expect(await screen.findByText('Paid plans are not available right now. Try again later.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled()
  })

  it('confirms the checkout result from the return URL', async () => {
    usageMock.mockResolvedValue(makeUsage())
    renderPage('/account/billing?checkout=cancelled')

    expect(await screen.findByText('Checkout cancelled')).toBeInTheDocument()
  })

  it('does not show a paid plan from the return URL alone', async () => {
    usageMock.mockResolvedValue(makeUsage())
    renderPage('/account/billing?checkout=success&plan=max')

    expect(await screen.findByText('Payment received')).toBeInTheDocument()
    const plans = screen.getByRole('list', { name: 'Plans' })
    const current = within(plans).getByText('Current plan').closest('li') as HTMLElement
    expect(within(current).getByText('Free')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel plan' })).not.toBeInTheDocument()
  })

  it('rechecks usage while a successful checkout is being confirmed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    usageMock.mockResolvedValueOnce(makeUsage()).mockResolvedValue(paidUsage())
    renderPage('/account/billing?checkout=success')

    expect(await screen.findByText('Payment received')).toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(3000)

    expect(await screen.findByText('7 of 25 used')).toBeInTheDocument()
    expect(usageMock).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('opens the Stripe Customer Portal to manage a paid plan', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    usageMock.mockResolvedValue(paidUsage())
    billing.openPortal.mockResolvedValue({ url: 'https://billing.stripe.com/p/session/test_1' })
    renderPage()

    expect(await screen.findByText(/Renews on/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Manage billing' }))

    expect(billing.openPortal).toHaveBeenCalled()
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_1'))
    vi.unstubAllGlobals()
  })

  it('sends a plan switch to the Customer Portal', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    usageMock.mockResolvedValue(paidUsage())
    billing.openPortal.mockResolvedValue({ url: 'https://billing.stripe.com/p/session/test_1' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Switch to Max' }))

    expect(billing.openPortal).toHaveBeenCalled()
    expect(billing.startCheckout).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Free/ })).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('shows when a cancelled plan ends, with no plan switch', async () => {
    usageMock.mockResolvedValue(paidUsage({ status: 'canceling', cancelAtPeriodEnd: true }))
    renderPage()

    expect(await screen.findByText('Your plan is ending')).toBeInTheDocument()
    expect(screen.getByText(/Ends on/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Manage billing' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Switch to Max' })).not.toBeInTheDocument()
  })

  it('refuses to leave for anything but the Stripe Customer Portal', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    usageMock.mockResolvedValue(paidUsage())
    billing.openPortal.mockResolvedValue({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Manage billing' }))

    expect(await screen.findByText('Something went wrong. Try again in a moment.')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('warns about a failed payment', async () => {
    usageMock.mockResolvedValueOnce(paidUsage({ status: 'past_due' }))
    renderPage()

    expect(await screen.findByText('Your last payment failed')).toBeInTheDocument()
    expect(screen.getByText(/to keep Pro\. Stripe retries the payment/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Manage billing' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Switch to Max' })).not.toBeInTheDocument()
  })

  it('refuses to leave for anything but Stripe-hosted Checkout', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    usageMock.mockResolvedValue(makeUsage())
    billing.startCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com.evil.example/pay' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }))

    expect(await screen.findByText('Something went wrong. Try again in a moment.')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
