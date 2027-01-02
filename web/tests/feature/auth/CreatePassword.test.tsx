import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChangePasswordPage } from '../../../src/features/auth/pages/ChangePasswordPage'
import { renderWithProviders } from '../../helpers/render'

function renderPage(hasPassword: boolean) {
  return renderWithProviders(<ChangePasswordPage />, {
    initialSession: {
      user: {
        id: '1',
        name: 'Alex Morgan',
        email: 'alex@example.com',
        emailVerifiedAt: null,
        hasPassword,
        googleConnected: false,
      },
      csrfToken: 'csrf-123',
      expiresAt: '2099-01-01T00:00:00Z',
    },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('password settings', () => {
  it('emails a link to an owner who has no password', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 202 })))
    vi.stubGlobal('fetch', fetchMock)
    renderPage(false)

    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }))

    expect(await screen.findByRole('status')).toHaveTextContent('We sent a link to alex@example.com')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/\/auth\/password\/forgot$/)
    expect(JSON.parse(init.body as string)).toEqual({ email: 'alex@example.com' })
  })

  it('keeps the change form for an owner with a password', () => {
    renderPage(true)

    expect(screen.getByRole('heading', { name: 'Change password' })).toBeInTheDocument()
    expect(screen.getByLabelText('Current password')).toBeInTheDocument()
  })
})
