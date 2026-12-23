import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/features/requests/api', () => ({ requestsApi: { get: vi.fn() } }))

import { requestsApi } from '@/features/requests/api'
import { FileViewer } from '@/features/requests/components/FileViewer'
import type { RequestDetail, RequestDocument } from '@/features/requests/types'

const get = vi.mocked(requestsApi.get)

function document(overrides: Partial<RequestDocument>): RequestDocument {
  return {
    id: 'd1',
    originalName: 'statement.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1000,
    uploadedAt: '2026-06-01T11:00:00Z',
    downloadUrl: 'https://storage.test/download',
    previewUrl: 'https://storage.test/stale',
    qaStatus: null,
    ...overrides,
  }
}

function open(file: RequestDocument, asking = false) {
  const onAskingChange = vi.fn()
  const item = { id: 'i1', label: 'Bank statement', position: 1, state: 'uploaded' as const, document: file }

  render(
    <MemoryRouter>
      <FileViewer
        requestId="r1"
        item={item}
        asking={asking}
        enabling={false}
        onAskingChange={onAskingChange}
        onEnable={() => undefined}
        onClose={() => undefined}
      />
    </MemoryRouter>,
  )

  return onAskingChange
}

beforeEach(() => {
  get.mockReset()
})

function serve(file: RequestDocument) {
  get.mockResolvedValue({
    items: [{ id: 'i1', label: 'Bank statement', position: 1, state: 'uploaded', document: file }],
  } as unknown as RequestDetail)
}

/** Ask one question whose answer cites page 4. */
async function askForSource() {
  const events = [
    ['citation', { n: 1, itemId: 'i1', itemLabel: 'Bank statement', originalName: 'statement.pdf', page: 4 }],
    ['token', { text: 'It is $120 [1].' }],
    ['done', { found: true, citations: [1] }],
  ]
  const body = events
    .map(([event, data]) => `event: ${String(event)}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('')
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body)))

  await userEvent.type(screen.getByLabelText('Your question'), 'Total?{Enter}')
  await screen.findByRole('list', { name: 'Sources' })
}

const source = '[1] Bank statement · statement.pdf · page 4'

describe('FileViewer', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens a cited page from a freshly signed URL', async () => {
    const file = document({ qaStatus: 'ready' })
    serve(file)
    const onAskingChange = open(file, true)
    await askForSource()

    serve(document({ previewUrl: 'https://storage.test/fresh' }))
    await userEvent.click(screen.getByRole('button', { name: source }))

    expect(await screen.findByTitle('Bank statement')).toHaveAttribute(
      'src',
      'https://storage.test/fresh#page=4',
    )
    expect(onAskingChange).not.toHaveBeenCalled()
  })

  it('closes the chat to show a cited page on a small screen', async () => {
    const file = document({ qaStatus: 'ready' })
    serve(file)
    const onAskingChange = open(file, true)
    await askForSource()

    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
    await userEvent.click(screen.getByRole('button', { name: source }))

    expect(onAskingChange).toHaveBeenCalledWith(false)
  })

  it('lists sources as text when the file has no preview', async () => {
    const file = document({ previewUrl: null, qaStatus: 'ready' })
    serve(file)
    open(file, true)
    await askForSource()

    expect(screen.getByText(source)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: source })).not.toBeInTheDocument()
  })

  it('shows a PDF from a freshly signed URL', async () => {
    serve(document({ previewUrl: 'https://storage.test/fresh' }))
    open(document({}))

    expect(await screen.findByTitle('Bank statement')).toHaveAttribute(
      'src',
      'https://storage.test/fresh',
    )
  })

  it('shows an image as an image', async () => {
    const photo = document({ mimeType: 'image/png', previewUrl: 'https://storage.test/photo' })
    serve(photo)
    open(photo)

    expect(await screen.findByRole('img', { name: 'Bank statement' })).toHaveAttribute(
      'src',
      'https://storage.test/photo',
    )
  })

  it('offers only the download when the type has no preview', async () => {
    serve(document({ previewUrl: null }))
    open(document({ previewUrl: null }))

    expect(await screen.findByText(/This file type has no preview/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download file' })).toBeInTheDocument()
  })

  it('can retry when the URL cannot be fetched', async () => {
    serve(document({}))
    get.mockRejectedValueOnce(new Error('offline'))
    open(document({}))

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByTitle('Bank statement')).toBeInTheDocument()
  })
})
