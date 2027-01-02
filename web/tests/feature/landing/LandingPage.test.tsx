import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LandingPage } from '../../../src/features/landing/pages/LandingPage'
import { GuestLayout } from '../../../src/layouts/GuestLayout'
import { renderWithProviders } from '../../helpers/render'

function renderHome() {
  return renderWithProviders(
    <Routes>
      <Route element={<GuestLayout />}>
        <Route index element={<LandingPage />} />
      </Route>
    </Routes>,
  )
}

describe('LandingPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('as a guest', () => {
    it('presents the hero and the sign-up actions', () => {
      renderHome()

      expect(
        screen.getByRole('heading', {
          name: 'Collect client documents without the back-and-forth.',
        }),
      ).toBeInTheDocument()

      expect(
        screen.getAllByRole('link', { name: 'Get started' })[0],
      ).toHaveAttribute('href', '/register')
      expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
        'href',
        '/login',
      )
    })

    it('shows the core features, the workflow, and the closing call to action', () => {
      renderHome()

      expect(
        screen.getByRole('heading', {
          name: 'Everything you need to collect documents.',
        }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'Private file storage' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'How it works' }),
      ).toBeInTheDocument()
      expect(screen.getByText('01 - Create a request')).toBeInTheDocument()
      expect(
        screen.getByRole('heading', {
          name: 'Ready to simplify document collection?',
        }),
      ).toBeInTheDocument()
    })

    it('offers a second hero action and the sign-up reassurances', () => {
      renderHome()

      expect(screen.getByRole('link', { name: 'See how it works' })).toHaveAttribute(
        'href',
        '/#how-it-works',
      )
      const hero = within(
        screen.getByRole('heading', { level: 1 }).closest('section')!,
      )
      expect(hero.getByText('No credit card required')).toBeInTheDocument()
      expect(hero.getByText('Clients need no account')).toBeInTheDocument()
    })

    it('answers common questions in the FAQ, one at a time', async () => {
      const user = userEvent.setup()
      renderHome()

      expect(
        screen.getByRole('heading', { name: 'Frequently asked questions' }),
      ).toBeInTheDocument()

      const first = screen.getByRole('button', { name: 'Who is Sendocs for?' })
      const files = screen.getByRole('button', { name: 'Which files can clients upload?' })
      expect(first).toHaveAttribute('aria-expanded', 'true')
      expect(files).toHaveAttribute('aria-expanded', 'false')

      await user.click(files)

      expect(files).toHaveAttribute('aria-expanded', 'true')
      expect(first).toHaveAttribute('aria-expanded', 'false')
      const answer = screen.getByRole('region', { name: 'Which files can clients upload?' })
      expect(answer).toHaveTextContent(/PDF, JPEG, PNG, DOCX, XLSX, CSV, or TXT/)

      await user.click(files)
      expect(files).toHaveAttribute('aria-expanded', 'false')
    })

    it('shows the site navigation in the header', () => {
      renderHome()

      const nav = screen.getByRole('navigation', { name: 'Main' })
      expect(within(nav).getByRole('link', { name: 'Features' })).toHaveAttribute('href', '/#features')
      expect(within(nav).getByRole('link', { name: 'How it works' })).toHaveAttribute('href', '/#how-it-works')
      expect(within(nav).getByRole('link', { name: 'AI apps' })).toHaveAttribute('href', '/docs/mcp')
      expect(within(nav).getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/#pricing')
      expect(within(nav).getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact')
    })

    it('points to the AI apps guide from the features section', () => {
      renderHome()

      expect(screen.getByRole('link', { name: 'See how to connect' })).toHaveAttribute('href', '/docs/mcp')
    })

    it('opens the mobile menu with the site links and log in', async () => {
      const user = userEvent.setup()
      renderHome()

      await user.click(screen.getByRole('button', { name: 'Open menu' }))

      const panel = document.getElementById('mobile-site-nav')!
      expect(within(panel).getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/#pricing')
      expect(within(panel).getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')

      await user.click(screen.getByRole('button', { name: 'Close menu' }))
      expect(document.getElementById('mobile-site-nav')).toBeNull()
    })

    it('gives the header links a section to land on', () => {
      renderHome()

      expect(document.getElementById('features')).not.toBeNull()
      expect(document.getElementById('how-it-works')).not.toBeNull()
      expect(document.getElementById('pricing')).not.toBeNull()
    })

    it('links to the legal pages from the footer', () => {
      renderHome()
      const footer = within(screen.getByRole('contentinfo'))

      expect(footer.getByRole('link', { name: 'AI apps' })).toHaveAttribute(
        'href',
        '/docs/mcp',
      )
      expect(footer.getByRole('link', { name: 'Terms' })).toHaveAttribute(
        'href',
        '/terms',
      )
      expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute(
        'href',
        '/privacy',
      )
      expect(footer.getByRole('link', { name: 'Contact' })).toHaveAttribute(
        'href',
        '/contact',
      )
    })
  })

  describe('as an authenticated owner', () => {
    it('shows the profile menu with its links for authenticated owner', async () => {
      const user = userEvent.setup()
      renderWithProviders(
        <Routes>
          <Route element={<GuestLayout />}>
            <Route index element={<LandingPage />} />
          </Route>
        </Routes>,
        {
          initialSession: {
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
          },
        },
      )

      expect(
        screen.getByRole('heading', {
          name: 'Collect client documents without the back-and-forth.',
        }),
      ).toBeInTheDocument()

      // Profile menu button should be present
      await user.click(
        await screen.findByRole('button', { name: "Alex Morgan's account menu" }),
      )
      expect(screen.getByRole('menuitem', { name: 'Connected apps' })).toHaveAttribute(
        'href',
        '/account/connected-apps',
      )
      expect(
        screen.queryByRole('link', { name: 'Log in' }),
      ).not.toBeInTheDocument()
    })
  })
})
