import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ui/toast', () => ({
  toast: { add: vi.fn() },
}))

import { toast } from '@/components/ui/toast'
import { RequestDetailPage } from '@/features/requests/pages/RequestDetailPage'
import type { QaStatus, RequestDetail, RequestItem } from '@/features/requests/types'

const fetchMock = vi.fn<typeof fetch>()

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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function posts() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
}

/** Serve the detail on GET and `enable` on the opt-in POST. */
async function openPage(items: RequestItem[], enable?: () => Response) {
  const request: RequestDetail = {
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

  fetchMock.mockImplementation(async (_url, init) =>
    init?.method === 'POST' && enable ? enable() : json(request),
  )

  render(
    <MemoryRouter initialEntries={['/requests/r1']}>
      <Routes>
        <Route path="/requests/:id" element={<RequestDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )

  return screen.findByRole('button', { name: 'Open Ask AI' })
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.mocked(toast.add).mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AskAiPanel', () => {
  it('is disabled while nothing is uploaded', async () => {
    expect(await openPage([waiting])).toBeDisabled()
  })

  it('lists only uploaded documents and enables none by opening', async () => {
    const user = userEvent.setup()
    await user.click(await openPage([item('i1', 'Bank statement', null), waiting]))

    expect(
      screen.getByRole('button', { name: 'Enable: Ask AI for Bank statement' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Ask AI for Passport/ }),
    ).not.toBeInTheDocument()
    expect(posts()).toHaveLength(0)
  })

  it('enables only the selected document', async () => {
    const user = userEvent.setup()
    await user.click(
      await openPage(
        [item('i1', 'Bank statement', null), item('i2', 'Payslip', null)],
        () => json({ documentId: 'doc-i1', qaStatus: 'pending' }),
      ),
    )
    await user.click(
      screen.getByRole('button', { name: 'Enable: Ask AI for Bank statement' }),
    )

    expect(await screen.findByText('Preparing this document')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Ask AI for Bank statement/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Enable: Ask AI for Payslip' }),
    ).toBeEnabled()
    expect(posts().map(([url]) => url)).toEqual([
      '/api/v1/requests/r1/items/i1/assistant',
    ])
  })

  it('offers a retry only for a failed document', async () => {
    const user = userEvent.setup()
    await user.click(
      await openPage([
        item('i1', 'Bank statement', 'failed'),
        item('i2', 'Payslip', 'ready'),
        item('i3', 'Photo', 'unsupported'),
      ]),
    )

    expect(
      screen.getAllByRole('button', { name: /Ask AI for/ }).map((button) => button.textContent),
    ).toEqual(['Try again'])
    expect(screen.getByText('Ready for questions')).toBeInTheDocument()
    expect(screen.getByText('Not supported')).toBeInTheDocument()
  })

  it('reports a failure and lets the owner try again', async () => {
    const user = userEvent.setup()
    await user.click(
      await openPage([item('i1', 'Bank statement', null)], () =>
        json({ error: { code: 'internal_error', message: 'Boom.' } }, 500),
      ),
    )
    const enable = screen.getByRole('button', { name: 'Enable: Ask AI for Bank statement' })
    await user.click(enable)

    await waitFor(() => {
      expect(toast.add).toHaveBeenCalledWith({ type: 'error', title: 'Boom.' })
    })
    expect(enable).toBeEnabled()
  })
})
