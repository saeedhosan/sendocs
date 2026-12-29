import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { APICallError } from 'ai'
import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { documentChunks } from '../../app/models/document-chunk.js'
import { usageEvents } from '../../app/models/usage-event.js'
import { models, useModels } from '../../app/providers/ai.js'
import { db } from '../../app/providers/database.js'
import { deleteChunks } from '../../app/services/chunk-store.js'
import { buildApp } from '../../bootstrap/app.js'
import { png } from '../fixtures/images.js'

const token = 'test-service-token'
const vector = Array.from({ length: 1536 }, () => 0.01)

function serve(body: ConstructorParameters<typeof Response>[0], init: ResponseInit = {}): void {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, init)))
}

function useEmbeddings(fail = false): MockEmbeddingModelV4 {
  const embedding = new MockEmbeddingModelV4({
    modelId: 'mock-embedding',
    doEmbed: ({ values }) => {
      if (fail) {
        return Promise.reject(new Error('provider down'))
      }

      return Promise.resolve({ embeddings: values.map(() => vector), warnings: [] })
    },
  })

  useModels({ ...models(), embedding, embeddingModelName: 'mock/mock-embedding' })

  return embedding
}

function useReader(reply: string | Error, finish: 'stop' | 'length' | 'content-filter' | 'error' = 'stop'): MockLanguageModelV4 {
  const chat = new MockLanguageModelV4({
    doGenerate: () =>
      reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve({
            content: [{ type: 'text', text: reply }],
            finishReason: { unified: finish, raw: finish },
            usage: {
              inputTokens: { total: 300, noCache: 300, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 20, text: 20, reasoning: undefined },
            },
            warnings: [],
          }),
  })

  useModels({ ...models(), chat })

  return chat
}

const providerError = (statusCode: number, message = 'provider error'): APICallError =>
  new APICallError({ message, url: 'https://provider.test', requestBodyValues: {}, statusCode, isRetryable: false })

function payload(overrides: Record<string, unknown> = {}) {
  return {
    documentId: randomUUID(),
    requestId: randomUUID(),
    ownerId: randomUUID(),
    generation: 1,
    mimeType: 'text/plain',
    downloadUrl: 'http://rustfs:9000/sendocs-private/file?X-Amz-Signature=abc',
    maxBytes: 1024,
    ...overrides,
  }
}

describe('POST /v1/ingest', () => {
  const app = buildApp()

  const ingest = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
    app.inject({ method: 'POST', url: '/v1/ingest', payload: body as object, headers })

  const chunksOf = (documentId: string) =>
    db().select().from(documentChunks).where(eq(documentChunks.documentId, documentId))

  beforeEach(() => {
    useEmbeddings()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useModels()
  })

  afterAll(async () => {
    await app.close()
  })

  it.each([
    ['no token', {}],
    ['a wrong token', { authorization: 'Bearer wrong' }],
    ['a token without Bearer', { authorization: token }],
  ])('rejects %s', async (_name, headers) => {
    const response = await ingest(payload(), headers)

    expect(response.statusCode).toBe(401)
    expect(response.json()).toMatchObject({ error: { code: 'unauthenticated' } })
  })

  it('rejects a call without an owner before any query', async () => {
    const body: Partial<ReturnType<typeof payload>> = payload()
    delete body.ownerId
    const response = await ingest(body)

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({
      error: { code: 'validation_failed', details: { ownerId: expect.any(String) as string } },
    })
  })

  it('rejects ids that are not UUIDs', async () => {
    const response = await ingest(payload({ requestId: 'not-a-uuid' }))

    expect(response.statusCode).toBe(422)
  })

  it('stores chunks for a text file and reports ready', async () => {
    serve('The rent is due on the first day of each month.')
    const body = payload()

    const response = await ingest(body)
    const rows = await chunksOf(body.documentId)

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ready', chunks: 1, model: 'mock/mock-embedding', indexVersion: 'mock/mock-embedding@1536/p1' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      ownerId: body.ownerId,
      requestId: body.requestId,
      generation: 1,
      position: 1,
      page: null,
      content: 'The rent is due on the first day of each month.',
      embeddingModel: 'mock/mock-embedding',
      embeddingDims: 1536,
    })
  })

  it('stores PDF chunks with their page numbers', async () => {
    serve(readFileSync(new URL('../fixtures/sample.pdf', import.meta.url)))
    const body = payload({ mimeType: 'application/pdf', maxBytes: 100_000 })

    const response = await ingest(body)
    const rows = await chunksOf(body.documentId)

    expect(response.json()).toMatchObject({ status: 'ready', chunks: 2 })
    expect(rows.map((row) => [row.position, row.page]).sort()).toEqual([
      [1, 1],
      [2, 2],
    ])
  })

  it('reads a scanned PDF with the chat model and records its usage', async () => {
    const chat = useReader('<<<PAGE 1>>>\nRent is 1200 USD per month.')
    serve(readFileSync(new URL('../fixtures/scanned.pdf', import.meta.url)))
    const body = payload({ mimeType: 'application/pdf', maxBytes: 100_000 })

    const response = await ingest(body)
    const rows = await chunksOf(body.documentId)
    const usage = await db().select().from(usageEvents).where(eq(usageEvents.requestId, body.requestId))

    expect(response.json()).toMatchObject({ status: 'ready', chunks: 1 })
    expect(rows[0]).toMatchObject({ page: 1, content: 'Rent is 1200 USD per month.' })
    expect(JSON.stringify(chat.doGenerateCalls[0]?.prompt)).toContain('application/pdf')
    expect(usage.find((event) => event.kind === 'read_document')).toMatchObject({ inputTokens: 300, outputTokens: 20, status: 'ok' })
  })

  it('reads a photo with the chat model', async () => {
    useReader('Passport number X123')
    serve(png)
    const body = payload({ mimeType: 'image/png' })

    expect((await ingest(body)).json()).toMatchObject({ status: 'ready', chunks: 1 })
    expect((await chunksOf(body.documentId))[0]).toMatchObject({ page: 1, content: 'Passport number X123' })
  })

  it.each([
    ['without text', 'NO_TEXT', 'stop'],
    ['cut off at the token limit', 'Half of the te', 'length'],
    ['blocked by the content filter', 'Half', 'content-filter'],
    ['refused as too large', providerError(413), 'stop'],
    ['refused as damaged by Gemini', providerError(400, 'The document has no pages.'), 'stop'],
    ['refused as damaged by Anthropic', providerError(400, 'Could not process image'), 'stop'],
  ] as const)('reports a photo %s as unsupported', async (_name, reply, finish) => {
    useReader(reply, finish)
    serve(png)
    const body = payload({ mimeType: 'image/png' })

    expect((await ingest(body)).json()).toMatchObject({ status: 'unsupported', chunks: 0 })
    expect(await chunksOf(body.documentId)).toHaveLength(0)
  })

  it.each([
    ['is down', providerError(503)],
    ['is rate limited', providerError(429)],
    ['rejects the API key', providerError(400, 'API key not valid. Please pass a valid API key.')],
    ['has no credit left', providerError(400, 'Your credit balance is too low to access the API.')],
    ['gives no reason', providerError(400)],
    ['has a model without file input', providerError(400, 'This model does not support image input.')],
  ])('answers 503 for a photo when the provider %s, after one call', async (_name, error) => {
    const chat = useReader(error)
    serve(png)

    const response = await ingest(payload({ mimeType: 'image/png' }))

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({ error: { code: 'ai_unavailable' } })
    expect(chat.doGenerateCalls).toHaveLength(1)
  })

  it('answers 503 for a photo when the provider stops with an error', async () => {
    useReader('Half of the te', 'error')
    serve(png)

    expect((await ingest(payload({ mimeType: 'image/png' }))).statusCode).toBe(503)
  })

  it('embeds all chunks of a document in batches', async () => {
    const embedding = useEmbeddings()
    serve(Array.from({ length: 3000 }, (_, index) => `word${String(index)}`).join(' '))
    const body = payload({ maxBytes: 100_000 })

    const response = await ingest(body)
    const { chunks } = response.json<{ chunks: number }>()

    expect(chunks).toBeGreaterThan(1)
    expect(embedding.doEmbedCalls.flatMap((call) => call.values)).toHaveLength(chunks)
    expect(await chunksOf(body.documentId)).toHaveLength(chunks)
  })

  it.each([
    ['a file that is not the image it claims', 'PNG', { mimeType: 'image/png' }],
    ['an empty file', '   ', {}],
    ['a file over the size limit', 'x'.repeat(2048), {}],
  ])('reports %s as unsupported with no chunks or embedding call', async (_name, file, overrides) => {
    const embedding = useEmbeddings()
    serve(file)
    const body = payload(overrides)

    const response = await ingest(body)

    expect(response.json()).toMatchObject({ status: 'unsupported', chunks: 0 })
    expect(embedding.doEmbedCalls).toHaveLength(0)
    expect(await chunksOf(body.documentId)).toHaveLength(0)
  })

  it('stops reading as soon as the stream passes the size limit', async () => {
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(512))
      },
    })
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(stream)))

    const response = await ingest(payload())

    expect(response.json()).toMatchObject({ status: 'unsupported' })
  })

  it('reports an older generation as superseded and keeps the newer chunks', async () => {
    const body = payload({ generation: 2 })
    serve('Newer text.')
    await ingest(body)

    serve('Older text.')
    const response = await ingest({ ...body, generation: 1 })
    const rows = await chunksOf(body.documentId)

    expect(response.json()).toMatchObject({ status: 'superseded', chunks: 0 })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ generation: 2, content: 'Newer text.' })
  })

  it('skips the download and embedding for an older generation', async () => {
    const body = payload({ generation: 2 })
    serve('Newer text.')
    await ingest(body)
    const embedding = useEmbeddings()
    const fetch = vi.fn(() => Promise.resolve(new Response('Older text.')))
    vi.stubGlobal('fetch', fetch)

    const response = await ingest({ ...body, generation: 1 })

    expect(response.json()).toMatchObject({ status: 'superseded' })
    expect(fetch).not.toHaveBeenCalled()
    expect(embedding.doEmbedCalls).toHaveLength(0)
  })

  it.each(['document', 'request', 'owner'] as const)(
    'aborts with no download or embedding when the %s was deleted',
    async (scope) => {
      const body = payload()
      const id = { document: body.documentId, request: body.requestId, owner: body.ownerId }[scope]
      await deleteChunks(scope, id)
      const embedding = useEmbeddings()
      const fetch = vi.fn(() => Promise.resolve(new Response('Some text.')))
      vi.stubGlobal('fetch', fetch)

      const response = await ingest(body)

      expect(response.json()).toMatchObject({ status: 'superseded', chunks: 0 })
      expect(fetch).not.toHaveBeenCalled()
      expect(embedding.doEmbedCalls).toHaveLength(0)
      expect(await chunksOf(body.documentId)).toHaveLength(0)
    },
  )

  it('aborts before embedding when the document is deleted during the download', async () => {
    const body = payload()
    const embedding = useEmbeddings()
    vi.stubGlobal('fetch', async () => {
      await deleteChunks('document', body.documentId)

      return new Response('Some text.')
    })

    const response = await ingest(body)

    expect(response.json()).toMatchObject({ status: 'superseded' })
    expect(embedding.doEmbedCalls).toHaveLength(0)
    expect(await chunksOf(body.documentId)).toHaveLength(0)
  })

  it('refuses a redirect from storage', async () => {
    serve(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })

    const response = await ingest(payload())

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: { code: 'download_refused' } })
  })

  it('refuses a URL that is not http or https', async () => {
    const response = await ingest(payload({ downloadUrl: 'file:///etc/passwd' }))

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: { code: 'download_refused' } })
  })

  it('answers 502 when storage fails, so the API retries', async () => {
    serve('missing', { status: 403 })

    const response = await ingest(payload())

    expect(response.statusCode).toBe(502)
    expect(response.json()).toMatchObject({ error: { code: 'download_failed' } })
  })

  it('answers 503 when the embedding provider fails, and stores nothing', async () => {
    useEmbeddings(true)
    serve('Some text.')
    const body = payload()

    const response = await ingest(body)

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({ error: { code: 'ai_unavailable' } })
    expect(await chunksOf(body.documentId)).toHaveLength(0)
  })
})
