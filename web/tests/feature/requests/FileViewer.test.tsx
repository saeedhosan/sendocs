import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

function open(file: RequestDocument) {
  const item = { id: 'i1', label: 'Bank statement', position: 1, state: 'uploaded' as const, document: file }

  render(
    <FileViewer
      requestId="r1"
      item={item}
      asking={false}
      enabling={false}
      onAskingChange={() => undefined}
      onEnable={() => undefined}
      onClose={() => undefined}
    />,
  )
}

beforeEach(() => {
  get.mockReset()
})

function serve(file: RequestDocument) {
  get.mockResolvedValue({
    items: [{ id: 'i1', label: 'Bank statement', position: 1, state: 'uploaded', document: file }],
  } as unknown as RequestDetail)
}

describe('FileViewer', () => {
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
