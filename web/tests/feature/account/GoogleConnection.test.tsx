import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoogleConnection } from '../../../src/features/account/components/GoogleConnection'
import { renderWithProviders } from '../../helpers/render'

function renderConnection(googleConnected: boolean) {
  return renderWithProviders(<GoogleConnection />, {
    initialSession: {
      user: {
        id: '1',
        name: 'Alex Morgan',
        email: 'alex@example.com',
        emailVerifiedAt: null,
        hasPassword: true,
        googleConnected,
      },
      csrfToken: 'csrf-123',
      expiresAt: '2099-01-01T00:00:00Z',
    },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GoogleConnection', () => {
  it('asks for the password and reports a wrong one', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { code: 'invalid_credentials', message: 'Email or password is incorrect.' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderConnection(false)

    const connect = screen.getByRole('button', { name: 'Connect Google' })
    await userEvent.click(connect)
    expect(screen.getByText('Enter your password.')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    await userEvent.type(screen.getByLabelText('Password'), 'wrongpassword')
    await userEvent.click(connect)
    expect(await screen.findByText('Password is incorrect.')).toBeInTheDocument()
  })

  it('shows Google as connected', () => {
    renderConnection(true)

    expect(screen.getByText('Google is connected')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect Google' })).not.toBeInTheDocument()
  })
})
