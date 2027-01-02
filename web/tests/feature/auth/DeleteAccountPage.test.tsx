import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeleteAccountPage } from '../../../src/features/auth/pages/DeleteAccountPage'
import { renderWithProviders } from '../../helpers/render'

const fetchMock = vi.fn()

const sessionPayload = {
  user: {
    id: '1',
    name: 'Alex Morgan',
    email: 'alex@example.com',
    emailVerifiedAt: null,
    hasPassword: true,
    googleConnected: false,
  },
  csrfToken: 'csrf-123',
  expiresAt: '2099-01-01T00:00:00Z',
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function errorEnvelope(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } })
}

function renderPage(path = '/settings/delete') {
  return renderWithProviders(
    <Routes>
      <Route path="/settings/delete" element={<DeleteAccountPage />} />
      <Route path="/login" element={<h1>Sign in</h1>} />
    </Routes>,
    {
      initialEntries: [path],
      initialSession: sessionPayload,
    },
  )
}

function deleteCalls() {
  return fetchMock.mock.calls.filter((call) =>
    String(call[0]).endsWith('/auth/account'),
  )
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)

    if (url.endsWith('/auth/account')) {
      return Promise.resolve(new Response(null, { status: 204 }))
    }

    return Promise.resolve(errorEnvelope(404, 'not_found', 'Not found.'))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('DeleteAccountPage', () => {
  it('shows the shared dashboard header for a signed-in visitor', async () => {
    renderPage()

    expect(
      await screen.findByRole('button', { name: "Alex Morgan's account menu" }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Back to account' }),
    ).not.toBeInTheDocument()
  })

  it('emails a confirmation link once the account email is typed exactly', async () => {
    fetchMock.mockResolvedValue(json(202, {}))
    renderPage('/settings/delete')

    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Email me a confirmation link' })
    await userEvent.type(screen.getByLabelText('Confirm your email'), 'someone@example.com')
    await userEvent.click(send)
    expect(screen.getByText('Enter your account email exactly to confirm.')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    await userEvent.clear(screen.getByLabelText('Confirm your email'))
    await userEvent.type(screen.getByLabelText('Confirm your email'), 'alex@example.com')
    await userEvent.click(send)

    expect(await screen.findByRole('status')).toHaveTextContent('We sent a link to alex@example.com')
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/auth\/account\/deletion-link$/)
  })

  it('deletes from the emailed link only after the button is clicked', async () => {
    renderPage('/settings/delete?token=emailed-token')

    const button = await screen.findByRole('button', { name: 'Delete account' })
    expect(fetchMock).not.toHaveBeenCalled()
    await userEvent.click(button)

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    const [, init] = deleteCalls()[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({ token: 'emailed-token' })
  })

  it('offers a new link when the emailed one no longer works', async () => {
    fetchMock.mockResolvedValue(errorEnvelope(410, 'invalid_token', 'Expired.'))
    renderPage('/settings/delete?token=old-token')

    await userEvent.click(await screen.findByRole('button', { name: 'Delete account' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Request a new link' }))

    expect(screen.getByRole('button', { name: 'Email me a confirmation link' })).toBeInTheDocument()
  })
})
