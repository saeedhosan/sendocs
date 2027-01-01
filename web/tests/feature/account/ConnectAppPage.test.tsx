import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectedAppsApi } from '../../../src/features/account/api'
import { ConnectAppPage } from '../../../src/features/account/pages/ConnectAppPage'
import { ApiError } from '../../../src/lib/api/client'
import { renderWithProviders } from '../../helpers/render'

vi.mock('../../../src/features/account/api', () => ({
  connectedAppsApi: { authorization: vi.fn(), answer: vi.fn() },
}))

const authorization = vi.mocked(connectedAppsApi.authorization)
const answer = vi.mocked(connectedAppsApi.answer)
const search = '?client_id=app-1&state=xyz'
const assign = vi.fn()

function renderPage(redirectUri = 'https://app.example/callback', canWrite = false, canReadFiles = false, canViewAccount = false) {
  authorization.mockResolvedValue({ appName: 'AI app', redirectUri, canWrite, canReadFiles, canViewAccount })

  return renderConnectApp()
}

function renderConnectApp() {
  return renderWithProviders(<ConnectAppPage />, {
    initialEntries: [`/connect-app${search}`],
    initialSession: {
      user: { id: '1', name: 'Alex Morgan', email: 'alex@example.com', emailVerifiedAt: null, hasPassword: true, googleConnected: false, pictureUrl: null },
      csrfToken: 'csrf-123',
      expiresAt: '2099-01-01T00:00:00Z',
    },
  })
}

describe('ConnectAppPage', () => {
  beforeEach(() => {
    for (const mock of [authorization, answer, assign]) {
      mock.mockReset()
    }

    vi.stubGlobal('location', { ...window.location, assign })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['Allow access', true],
    ['Cancel', false],
  ])('sends "%s" and returns to the app', async (button, approved) => {
    answer.mockResolvedValue({ redirectUrl: 'https://app.example/callback?state=xyz' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: button }))

    expect(answer).toHaveBeenCalledWith(search, approved)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://app.example/callback?state=xyz'))
  })

  it.each([
    ['https://app.example/callback', 'app.example'],
    ['http://localhost:51234/callback', 'an app on this computer'],
    ['cursor://anysphere.cursor-mcp/callback', 'the cursor app on this computer'],
  ])('shows where %s leads', async (redirectUri, label) => {
    renderPage(redirectUri)

    expect(await screen.findByText(label)).toBeInTheDocument()
  })

  it.each([
    [true, /permanently delete requests/],
    [false, /cannot change or delete anything/],
  ])('says what the app may do when canWrite is %s', async (canWrite, text) => {
    renderPage(undefined, canWrite)

    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it.each([
    [true, /read the text of a file/],
    [false, /cannot open files/],
  ])('says whether the app may read files when canReadFiles is %s', async (canReadFiles, text) => {
    renderPage(undefined, true, canReadFiles)

    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('says so only when the app may see the account', async () => {
    const { unmount } = renderPage(undefined, true, true, true)
    expect(await screen.findByText(/your name, email address, plan, usage, and invoices/)).toBeInTheDocument()
    unmount()

    renderPage()
    await screen.findByText(/It can see your requests/)
    expect(screen.queryByText(/your name, email address, plan, usage, and invoices/)).not.toBeInTheDocument()
  })

  it('offers no way to approve an invalid request', async () => {
    authorization.mockRejectedValue(new ApiError('invalid_authorization_request', 'This connection request is not valid.', 400))
    renderConnectApp()

    expect(await screen.findByText('This connection request is not valid.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Allow access' })).not.toBeInTheDocument()
  })

  it('lets the owner try again when the answer fails', async () => {
    answer.mockRejectedValue(new ApiError('internal_error', 'Something went wrong. Try again.', 500))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Allow access' }))

    expect(await screen.findByText('Something went wrong. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Allow access' })).toBeEnabled()
    expect(assign).not.toHaveBeenCalled()
  })
})
