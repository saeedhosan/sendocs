import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ui/toast', () => ({
  toast: { add: vi.fn() },
}))

import { toast } from '@/components/ui/toast'
import { RequestDetailPage } from '@/features/requests/pages/RequestDetailPage'
import type { QaStatus, RequestDetail, RequestItem } from '@/features/requests/types'

const fetchMock = vi.fn<typeof fetch>()
let detail: RequestDetail
let enable: () => Response

function item(id: string, label: string, qaStatus: QaStatus | null): RequestItem {
  return {
    id,
    label,
    position: 1,
    state: 'uploaded',
    document: {
      id: `doc-${id}`,
      originalName: `${id}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: 1000,
      uploadedAt: '2026-06-01T11:00:00Z',
      downloadUrl: null,
      qaStatus,
    },
  }
}

const waiting: RequestItem = {
  id: 'w1',
  label: 'Passport',
  position: 9,
  state: 'waiting',
  document: null,
}

function serve(...items: RequestItem[]) {
  detail = {
    id: 'r1',
    title: 'Tax Return',
    status: 'waiting',
    uploaded: items.filter((entry) => entry.document).length,
    total: items.length,
    lastActivityAt: null,
    createdAt: '2026-06-01T10:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    revokedAt: null,
    items,
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function calls(method: 'GET' | 'POST') {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === method)
}

function advance(ms: number) {
  return act(() => vi.advanceTimersByTimeAsync(ms))
}

async function openPage() {
  const view = render(
    <MemoryRouter initialEntries={['/requests/r1']}>
      <Routes>
        <Route path="/requests/:id" element={<RequestDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
  await advance(0)

  return view
}

async function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
  await advance(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(toast.add).mockReset()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (_url, init) =>
    init?.method === 'POST' ? enable() : json(detail),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Ask AI on a file row', () => {
  it('offers the button only on uploaded files and enables nothing by itself', async () => {
    serve(item('i1', 'Bank statement', null), waiting)
    await openPage()

    expect(screen.getAllByRole('button', { name: /^Ask AI about/ })).toHaveLength(1)
    await advance(60_000)
    expect(calls('POST')).toHaveLength(0)
    expect(calls('GET')).toHaveLength(1)
  })

  it('opens the pressed file, prepares only it, then starts the chat by itself', async () => {
    serve(item('i1', 'Bank statement', null), item('i2', 'Payslip', null))
    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await openPage()
    await press('Ask AI about Bank statement')

    const button = screen.getByRole('button', { name: 'Ask AI about Bank statement' })
    expect(button).toHaveTextContent('Preparing…')

    const chat = within(screen.getByRole('dialog', { name: 'Ask AI' }))
    expect(chat.getByText('Bank statement · i1.pdf')).toBeInTheDocument()
    expect(chat.getByText(/AI is reading this file/)).toBeInTheDocument()
    expect(calls('POST').map(([url]) => url)).toEqual([
      '/api/v1/requests/r1/items/i1/assistant',
    ])

    serve(item('i1', 'Bank statement', 'ready'), item('i2', 'Payslip', null))
    await advance(3_000)
    expect(chat.getByLabelText('Your question')).toHaveFocus()
    expect(button).toHaveTextContent('Ask AI')

    const settled = calls('GET').length
    await advance(60_000)
    expect(calls('GET')).toHaveLength(settled)
  })

  it('never shows the file itself', async () => {
    serve(item('i1', 'Bank statement', 'ready'))
    await openPage()
    await press('Ask AI about Bank statement')

    expect(screen.getByRole('dialog', { name: 'Ask AI' })).toBeInTheDocument()
    expect(document.querySelector('iframe, embed, object')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Open/ })).not.toBeInTheDocument()
  })

  it('keeps checking after a failed poll, and stops once the request is gone', async () => {
    serve(item('i1', 'Bank statement', 'processing'))
    await openPage()

    fetchMock.mockResolvedValueOnce(json({}, 500))
    await advance(3_000)
    expect(calls('GET')).toHaveLength(2)

    fetchMock.mockResolvedValueOnce(json({ error: { code: 'not_found', message: 'x' } }, 404))
    await advance(3_000)
    expect(calls('GET')).toHaveLength(3)
    await advance(60_000)
    expect(calls('GET')).toHaveLength(3)
  })

  it('stops checking when the page closes', async () => {
    serve(item('i1', 'Bank statement', 'pending'))
    const { unmount } = await openPage()
    unmount()
    await advance(60_000)
    expect(calls('GET')).toHaveLength(1)
  })

  it('explains files AI could not use in the chat, not on the row', async () => {
    serve(
      item('i1', 'Bank statement', 'failed'),
      item('i2', 'Payslip', 'ready'),
      item('i3', 'Photo', 'unsupported'),
    )
    enable = () => json({ documentId: 'doc-i3', qaStatus: 'pending' })
    await openPage()

    expect(screen.getAllByRole('button', { name: /^Ask AI about/ })).toHaveLength(3)
    expect(screen.getByText('Payslip is ready for questions')).toBeInTheDocument()
    expect(screen.queryByText('Ready')).not.toBeInTheDocument()
    expect(screen.queryByText(/invalid|couldn’t|can’t/i)).not.toBeInTheDocument()

    await press('Ask AI about Bank statement')
    expect(screen.getByRole('alert')).toHaveTextContent('I couldn’t prepare this file.')

    await press('Ask AI about Photo')
    expect(screen.getByRole('alert')).toHaveTextContent('I can’t read this file.')
    expect(calls('POST')).toHaveLength(0)

    await press('Try again')
    expect(calls('POST').map(([url]) => url)).toEqual([
      '/api/v1/requests/r1/items/i3/assistant',
    ])
    expect(screen.getByText(/AI is reading this file/)).toBeInTheDocument()
  })

  it('shows an error in the chat of its file and lets the owner try again', async () => {
    serve(item('i1', 'Bank statement', null), item('i2', 'Payslip', 'ready'))
    enable = () => json({ error: { code: 'internal_error', message: 'Boom.' } }, 500)
    await openPage()
    await press('Ask AI about Bank statement')
    expect(screen.getByRole('alert')).toHaveTextContent('Boom.')
    expect(toast.add).not.toHaveBeenCalled()

    await press('Ask AI about Payslip')
    expect(screen.queryByText('Boom.')).not.toBeInTheDocument()

    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await press('Ask AI about Bank statement')
    expect(screen.getByText(/AI is reading this file/)).toBeInTheDocument()
  })
})
