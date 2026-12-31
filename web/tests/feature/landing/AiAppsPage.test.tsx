import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiAppsPage } from '@/features/landing/pages/AiAppsPage'
import { stubSession } from '../../helpers/auth'
import { renderWithProviders } from '../../helpers/render'

beforeEach(() => {
  stubSession(false)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AI apps page', () => {
  it('explains how to connect, what is asked first, and how to disconnect', () => {
    renderWithProviders(<AiAppsPage />)

    expect(screen.getByRole('heading', { level: 1, name: 'Use Sendocs in your AI app' })).toBeInTheDocument()
    for (const name of ['Claude', 'ChatGPT', 'Files stay closed until you allow them', 'Disconnect at any time']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument()
    }
    expect(screen.getByRole('row', { name: /Deleting.*Asks every time/ })).toBeInTheDocument()
    expect(screen.getByText('Do I need a paid plan?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
  })

  it('copies the server address', async () => {
    const user = userEvent.setup()
    renderWithProviders(<AiAppsPage />)

    await user.click(screen.getByRole('button', { name: 'Copy server address' }))

    expect(await navigator.clipboard.readText()).toBe('https://api.sendocs.app/mcp')
    expect(screen.getByRole('status')).toHaveTextContent('Copied to clipboard')
  })
})
