import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { MockEmbeddingModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { documentChunks } from '../../app/models/document-chunk.js'
import { models, useModels } from '../../app/providers/ai.js'
import { db } from '../../app/providers/database.js'
import { buildApp } from '../../bootstrap/app.js'

/**
 * POST /v1/ingest with the file itself in an application/octet-stream
 * body and the other fields in the query: the service downloads nothing.
 */

const token = 'test-service-token'
const vector = Array.from({ length: 1536 }, () => 0.01)
const auth = { authorization: `Bearer ${token}` }

function query(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const fields: Record<string, string | undefined> = {
    documentId: randomUUID(),
    requestId: randomUUID(),
    ownerId: randomUUID(),
    generation: '1',
    mimeType: 'text/plain',
    maxBytes: '1024',
    ...overrides,
  }

  return Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined))
}

describe('POST /v1/ingest with the file in the body', () => {
  const app = buildApp()
  const fetch = vi.fn()

  const ingest = (fields: Record<string, string>, body: string | Buffer, headers: Record<string, string> = auth) =>
    app.inject({
      method: 'POST',
      url: '/v1/ingest',
      query: fields,
      body,
      headers: { ...headers, 'content-type': 'application/octet-stream' },
    })

  const chunksOf = (documentId: string) =>
    db().select().from(documentChunks).where(eq(documentChunks.documentId, documentId))

  beforeEach(() => {
    fetch.mockReset()
    vi.stubGlobal('fetch', fetch)
    const embedding = new MockEmbeddingModelV4({
      modelId: 'mock-embedding',
      doEmbed: ({ values }) => Promise.resolve({ embeddings: values.map(() => vector), warnings: [] }),
    })
    useModels({ ...models(), embedding, embeddingModelName: 'mock/mock-embedding' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useModels()
  })

  afterAll(async () => {
    await app.close()
  })

  it('stores chunks for a text file without downloading anything', async () => {
    const fields = query()

    const response = await ingest(fields, 'The rent is due on the first day of each month.')

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ status: 'ready', chunks: 1 })
    expect(fetch).not.toHaveBeenCalled()

    const rows = await chunksOf(fields['documentId'] ?? '')

    expect(rows[0]?.content).toBe('The rent is due on the first day of each month.')
  })

  it('reads a PDF sent as bytes', async () => {
    const fields = query({ mimeType: 'application/pdf', maxBytes: String(1024 * 1024) })

    const response = await ingest(fields, readFileSync(new URL('../fixtures/sample.pdf', import.meta.url)))

    expect(response.json()).toMatchObject({ status: 'ready' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports a file over the owner plan limit as unsupported', async () => {
    const fields = query({ maxBytes: '10' })

    const response = await ingest(fields, 'This file is longer than ten bytes.')

    expect(response.json()).toMatchObject({ status: 'unsupported', chunks: 0 })
    expect(await chunksOf(fields['documentId'] ?? '')).toHaveLength(0)
  })

  it('refuses a body above the largest plan limit with 413', async () => {
    const response = await ingest(query(), Buffer.alloc(50 * 1024 * 1024 + 1, 'a'))

    expect(response.statusCode).toBe(413)
    expect(response.json()).toMatchObject({ error: { code: 'payload_too_large' } })
  })

  it('rejects a call without the token before it reads the file', async () => {
    const response = await ingest(query(), 'Some text.', {})

    expect(response.statusCode).toBe(401)
    expect(response.json()).toMatchObject({ error: { code: 'unauthenticated' } })
  })

  it.each([
    ['no owner', { ownerId: undefined }],
    ['an id that is not a UUID', { requestId: 'not-a-uuid' }],
    ['a generation that is not a number', { generation: 'one' }],
    ['a generation of zero', { generation: '0' }],
    ['a download URL as well', { downloadUrl: 'http://169.254.169.254/' }],
    ['an unknown field', { extra: 'x' }],
  ])('rejects %s with 422 and stores nothing', async (_name, overrides) => {
    const fields = query(overrides)

    const response = await ingest(fields, 'Some text.')

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: { code: 'validation_failed' } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects an empty file', async () => {
    const response = await ingest(query(), '')

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: { code: 'validation_failed' } })
  })
})
