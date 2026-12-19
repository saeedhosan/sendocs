import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../../src/config/app'
import { ContactPage } from '../../../src/features/landing/pages/ContactPage'
import { GuestLayout } from '../../../src/layouts/GuestLayout'
import { stubSession } from '../../helpers/auth'
import { renderWithProviders } from '../../helpers/render'

function renderContact() {
  return renderWithProviders(
    <Routes>
      <Route element={<GuestLayout />}>
        <Route path="contact" element={<ContactPage />} />
      </Route>
    </Routes>,
    { initialEntries: ['/contact'] },
  )
}

beforeEach(() => {
  stubSession(false)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function json(status: number, body: unknown): Response {
  return new Response(status === 202 ? '{}' : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Routes the session call as signed out and answers POST /contact with `reply`. */
function stubContact(reply: () => Response) {
  const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
    void _init
    const url = String(input)

    if (url.endsWith('/auth/session')) {
      return Promise.resolve(
        json(401, { error: { code: 'unauthenticated', message: 'Not signed in.' } }),
      )
    }

    if (url.endsWith('/contact')) {
      return Promise.resolve(reply())
    }

    return Promise.resolve(json(404, { error: { code: 'not_found', message: 'Not found.' } }))
  })

  vi.stubGlobal('fetch', fetchMock)

  return fetchMock
}

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Name'), 'Ada Lovelace')
  await user.type(screen.getByLabelText('Email address'), 'ada@example.com')
  await user.selectOptions(screen.getByLabelText('Topic'), 'billing')
  await user.type(screen.getByLabelText('Message'), 'How do I change my plan?')
}

describe('ContactPage', () => {
  it('shows one email inbox and the LinkedIn route', () => {
    renderContact()

    expect(screen.getByRole('heading', { level: 1, name: 'Contact us' })).toBeInTheDocument()

    const email = screen.getByRole('heading', { name: 'Email' }).closest('article')!
    expect(within(email).getByRole('link', { name: app.emails.contact })).toHaveAttribute(
      'href',
      `mailto:${app.emails.contact}`,
    )

    const linkedin = screen.getByRole('heading', { name: 'LinkedIn' }).closest('article')!
    const link = within(linkedin).getByRole('link', { name: 'Connect on LinkedIn' })
    expect(link).toHaveAttribute('href', app.social.linkedin)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('links to the booking page', () => {
    renderContact()

    const card = screen.getByRole('heading', { name: 'Book a call' }).closest('article')!
    const link = within(card).getByRole('link', { name: 'Schedule a call' })
    expect(link).toHaveAttribute('href', app.social.booking)
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('offers an Other topic', () => {
    renderContact()

    expect(screen.getByRole('option', { name: 'Other' })).toHaveValue('other')
  })

  it('checks the form before sending', async () => {
    const user = userEvent.setup()
    const fetchMock = stubContact(() => json(202, {}))
    renderContact()

    await user.click(screen.getByRole('button', { name: 'Send message' }))

    expect(await screen.findByText('Enter your name.')).toBeInTheDocument()
    expect(screen.getByText('Message must be at least 10 characters.')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/contact'))).toBe(false)
  })

  it('sends the message and confirms it', async () => {
    const user = userEvent.setup()
    const fetchMock = stubContact(() => json(202, {}))
    renderContact()

    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Send message' }))

    expect(await screen.findByRole('heading', { name: 'Message sent' })).toBeInTheDocument()

    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/contact'))!
    const init = call[1]!
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      topic: 'billing',
      message: 'How do I change my plan?',
      website: '',
    })
  })

  it('shows server field errors and rate limits', async () => {
    const user = userEvent.setup()
    let reply = json(422, {
      error: {
        code: 'validation_failed',
        message: 'The given data was invalid.',
        details: { email: 'The email field must be a valid email address.' },
      },
    })
    stubContact(() => reply)
    renderContact()

    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(
      await screen.findByText('The email field must be a valid email address.'),
    ).toBeInTheDocument()

    reply = json(429, { error: { code: 'rate_limited', message: 'Too many requests. Try again shortly.' } })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument()
  })

  it('links to the other public pages from the header and footer', () => {
    renderContact()

    for (const link of screen.getAllByRole('link', { name: 'Terms' })) {
      expect(link).toHaveAttribute('href', '/terms')
    }
    for (const link of screen.getAllByRole('link', { name: 'Privacy' })) {
      expect(link).toHaveAttribute('href', '/privacy')
    }
  })
})
