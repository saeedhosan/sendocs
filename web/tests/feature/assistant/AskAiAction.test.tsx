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

function item(id: string, label: string, qaStatus: QaStatus | null, qaRetrying = false): RequestItem {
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
      qaRetrying,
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

async function ask(question: string) {
  fireEvent.change(screen.getByLabelText('Your question'), { target: { value: question } })
  await press('Send question')
}

function posted() {
  return calls('POST').map(([url]) => url)
}

const enableUrl = '/api/v1/requests/r1/items/i1/assistant'
const questionsUrl = '/api/v1/requests/r1/questions'

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(toast.add).mockReset()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method !== 'POST') {
      return json(detail)
    }

    return url === questionsUrl
      ? new Response('event: done\ndata: {"found":false,"citations":[],"message":"Not in here."}\n\n')
      : enable()
  })
  vi.stubGlobal('fetch', ((url, init) =>
    String(url).includes('/conversation') ? Promise.resolve(json({ data: [], nextCursor: null })) : fetchMock(url, init)) as typeof fetch)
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

  it('opens the chat without preparing the file', async () => {
    serve(item('i1', 'Bank statement', null))
    await openPage()
    await press('Ask AI about Bank statement')
    await advance(60_000)

    const chat = within(screen.getByRole('dialog', { name: 'Ask AI' }))
    expect(chat.getByText('Bank statement · i1.pdf')).toBeInTheDocument()
    expect(chat.getByLabelText('Your question')).toHaveFocus()
    expect(chat.queryByText('Reading…')).not.toBeInTheDocument()
    expect(calls('POST')).toHaveLength(0)
  })

  it('prepares only the asked file on the first question, then answers it', async () => {
    serve(item('i1', 'Bank statement', null), item('i2', 'Payslip', null))
    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await openPage()
    await press('Ask AI about Bank statement')
    await ask('What is the total?')

    const button = screen.getByRole('button', { name: 'Ask AI about Bank statement' })
    // Progress shows only in the chat.
    expect(button).toHaveTextContent(/^Ask AI$/)
    expect(screen.getByText('What is the total?')).toBeInTheDocument()
    expect(screen.getByText('Reading…')).toBeInTheDocument()
    expect(posted()).toEqual([enableUrl])

    // The question waits in a closed chat too.
    await press('Close Ask AI')
    serve(item('i1', 'Bank statement', 'ready'), item('i2', 'Payslip', null))
    await advance(3_000)
    expect(posted()).toEqual([enableUrl, questionsUrl])
    await press('Ask AI about Bank statement')
    expect(screen.getByText('Not in here.')).toBeInTheDocument()
    expect(screen.getByText('Bank statement is ready for questions')).toBeInTheDocument()

    await ask('And the date?')
    expect(posted()).toEqual([enableUrl, questionsUrl, questionsUrl])

    const settled = calls('GET').length
    await advance(60_000)
    expect(calls('GET')).toHaveLength(settled)
  })

  it('ignores a status check that began before the file started', async () => {
    serve(item('i1', 'Bank statement', null), item('i2', 'Payslip', 'processing'))
    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await openPage()
    await press('Ask AI about Bank statement')

    let reply: (response: Response) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)))
    await advance(3_000)
    const outdated = json(detail)
    await ask('What is the total?')
    reply(outdated)
    await advance(0)
    expect(screen.getByText('Reading…')).toBeInTheDocument()

    serve(item('i1', 'Bank statement', 'ready'), item('i2', 'Payslip', 'processing'))
    await advance(3_000)
    expect(screen.getByText('Not in here.')).toBeInTheDocument()
  })

  it('says AI is busy while a failed attempt is tried again, then answers', async () => {
    const busy = 'AI is busy right now. Trying again, this can take a few minutes.'
    serve(item('i1', 'Bank statement', null))
    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await openPage()
    await press('Ask AI about Bank statement')
    await ask('What is the total?')
    expect(screen.getByText('Reading…')).toBeInTheDocument()
    expect(screen.queryByText(busy)).not.toBeInTheDocument()

    serve(item('i1', 'Bank statement', 'pending', true))
    await advance(3_000)
    expect(screen.getByText(busy)).toBeInTheDocument()
    expect(screen.queryByText('Reading…')).not.toBeInTheDocument()

    serve(item('i1', 'Bank statement', 'ready'))
    await advance(3_000)
    expect(screen.queryByText(busy)).not.toBeInTheDocument()
    expect(screen.getByText('Not in here.')).toBeInTheDocument()
  })

  it('prepares a stale file again on the next question', async () => {
    serve(item('i1', 'Bank statement', 'stale'))
    await openPage()
    await press('Ask AI about Bank statement')
    expect(posted()).toEqual([])

    await ask('What is the total?')

    expect(posted()).toEqual([enableUrl])
  })

  it('waits for a file that is already being prepared', async () => {
    serve(item('i1', 'Bank statement', 'processing'))
    await openPage()
    await press('Ask AI about Bank statement')
    await ask('What is the total?')
    expect(screen.getByText('Reading…')).toBeInTheDocument()
    expect(posted()).toEqual([])

    serve(item('i1', 'Bank statement', 'ready'))
    await advance(3_000)
    expect(posted()).toEqual([questionsUrl])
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

  it('shows no problem on the row, only which files are ready', async () => {
    serve(
      item('i1', 'Bank statement', 'failed'),
      item('i2', 'Payslip', 'ready'),
      item('i3', 'Photo', 'unsupported'),
    )
    await openPage()

    expect(screen.getAllByRole('button', { name: /^Ask AI about/ })).toHaveLength(3)
    expect(screen.getByText('Payslip is ready for questions')).toBeInTheDocument()
    expect(screen.queryByText('Ready')).not.toBeInTheDocument()
    expect(screen.queryByText(/invalid|couldn’t|can’t/i)).not.toBeInTheDocument()
  })

  it.each([
    ['unsupported', 'I can’t read this file.'],
    ['failed', 'I couldn’t read this file.'],
  ] as const)('explains a file that turns out %s in the chat, and can retry', async (status, message) => {
    // It starts from the same status, which must not end the new attempt.
    serve(item('i1', 'Bank statement', status))
    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await openPage()
    await press('Ask AI about Bank statement')
    await ask('What is the total?')
    expect(screen.getByText('Reading…')).toBeInTheDocument()

    await advance(3_000)
    expect(screen.getByText(new RegExp(`^${message}`))).toBeInTheDocument()
    expect(posted()).toEqual([enableUrl])

    await press('Try again')
    expect(screen.getByText('Reading…')).toBeInTheDocument()
    expect(posted()).toEqual([enableUrl, enableUrl])

    serve(item('i1', 'Bank statement', 'ready'))
    await advance(3_000)
    expect(screen.getByText('Not in here.')).toBeInTheDocument()
  })

  it('shows a failed start in the chat and lets the owner try again', async () => {
    serve(item('i1', 'Bank statement', null))
    enable = () => json({ error: { code: 'internal_error', message: 'Boom.' } }, 500)
    await openPage()
    await press('Ask AI about Bank statement')
    await ask('What is the total?')
    expect(screen.getByText('Boom.')).toBeInTheDocument()
    expect(toast.add).not.toHaveBeenCalled()

    enable = () => json({ documentId: 'doc-i1', qaStatus: 'pending' })
    await press('Try again')
    expect(screen.getByText('Reading…')).toBeInTheDocument()
  })
})
