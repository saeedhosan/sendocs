import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { connectedAppsApi } from '../../../src/features/account/api'
import { ConnectedAppsPage } from '../../../src/features/account/pages/ConnectedAppsPage'

vi.mock('../../../src/features/account/api', () => ({
  connectedAppsApi: { list: vi.fn(), disconnect: vi.fn(), removeFile: vi.fn() },
}))

const api = vi.mocked(connectedAppsApi)
const statement = { id: 'file-1', name: 'bank-statement.pdf', requestTitle: 'Apartment rental' }
const passport = { id: 'file-2', name: 'passport.jpg', requestTitle: 'Tax 2026' }
const apps = [
  { id: 'app-1', name: 'Claude', lastActiveAt: '2026-12-30T10:00:00Z', files: [statement, passport] },
  { id: 'app-2', name: 'Cursor', lastActiveAt: '2026-12-29T10:00:00Z', files: [statement] },
]

function renderPage() {
  render(<ConnectedAppsPage />, { wrapper: MemoryRouter })
}

describe('ConnectedAppsPage', () => {
  beforeEach(() => {
    api.list.mockReset().mockResolvedValue({ data: apps })
    api.disconnect.mockReset().mockResolvedValue()
    api.removeFile.mockReset().mockResolvedValue()
  })

  it('disconnects one app and keeps the others', async () => {
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude' }))

    expect(api.disconnect).toHaveBeenCalledWith('app-1')
    expect(await screen.findByText('Cursor')).toBeInTheDocument()
    expect(screen.queryByText('Claude')).not.toBeInTheDocument()
  })

  it('keeps the app listed when disconnecting fails', async () => {
    api.disconnect.mockRejectedValue(new Error('offline'))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('Claude')).toBeInTheDocument()
  })

  it('removes one file from one app', async () => {
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Stop Claude from reading bank-statement.pdf' }))

    expect(api.removeFile).toHaveBeenCalledWith('app-1', 'file-1')
    expect(screen.getByRole('list', { name: 'Files Claude can read' })).not.toHaveTextContent('bank-statement.pdf')
    expect(screen.getByRole('list', { name: 'Files Claude can read' })).toHaveTextContent('passport.jpg')
    expect(screen.getByRole('list', { name: 'Files Cursor can read' })).toHaveTextContent('bank-statement.pdf')
  })

  it('keeps the file listed when removing it fails', async () => {
    api.removeFile.mockRejectedValue(new Error('offline'))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Stop Claude from reading passport.jpg' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('passport.jpg')).toBeInTheDocument()
  })

  it('says when no app is connected', async () => {
    api.list.mockResolvedValue({ data: [] })
    renderPage()

    expect(await screen.findByText('No connected apps')).toBeInTheDocument()
  })

  it('retries after the list fails to load', async () => {
    api.list.mockRejectedValueOnce(new Error('offline'))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Claude')).toBeInTheDocument()
  })
})
