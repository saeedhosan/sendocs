import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { billingApi } from '../../../src/features/account/api'
import { ApiError } from '../../../src/lib/api/client'
import { CheckoutPage } from '../../../src/features/account/pages/CheckoutPage'

vi.mock('../../../src/features/account/api', () => ({
  billingApi: { startCheckout: vi.fn(), openPortal: vi.fn() },
}))

const startCheckout = vi.mocked(billingApi.startCheckout)

function renderPage(entry = '/upgrade/pro') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/upgrade/:plan" element={<CheckoutPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('CheckoutPage', () => {
  beforeEach(() => {
    startCheckout.mockReset()
  })

  it('sends the owner to Stripe Checkout for the chosen plan', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    startCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com/c/pay/cs_1' })
    renderPage('/upgrade/max')

    await userEvent.click(await screen.findByRole('button', { name: 'Continue to payment' }))

    expect(startCheckout).toHaveBeenCalledWith('max')
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_1'))
    vi.unstubAllGlobals()
  })

  it('shows why checkout could not start', async () => {
    startCheckout.mockRejectedValue(
      new ApiError('billing_unavailable', 'Paid plans are not available right now. Try again later.', 503),
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Continue to payment' }))

    expect(await screen.findByText('Paid plans are not available right now. Try again later.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeEnabled()
  })

  it('refuses to leave for anything but Stripe-hosted Checkout', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    startCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com.evil.example/pay' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Continue to payment' }))

    expect(await screen.findByText('We could not open checkout. Try again in a moment.')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
