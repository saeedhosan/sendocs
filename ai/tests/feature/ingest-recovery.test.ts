import { randomUUID } from 'node:crypto'

import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'

import { documentChunks } from '../../app/models/document-chunk.js'
import { indexedDocuments } from '../../app/models/indexed-document.js'
import { type Ingestion, ingestions } from '../../app/models/ingestion.js'
import { models, useModels } from '../../app/providers/ai.js'
import { db } from '../../app/providers/database.js'
import { deleteChunks } from '../../app/services/chunk-store.js'
import { activeIndexVersion } from '../../app/services/index-versions.js'
import { finishIngestion, startIngestion } from '../../app/services/ingestions.js'
import { buildApp } from '../../bootstrap/app.js'
import { png } from '../fixtures/images.js'
import { readable } from '../support/chunks.js'
import { checksumOf, ingestFile } from '../support/ingest.js'

const vector = Array.from({ length: 1536 }, () => 0.01)
const secret = 'Passport number X123'

/** What the mocked providers do on the next call. */
let embeddingFails: boolean
let readerFails: boolean
/** Runs while the provider is embedding. */
let duringEmbedding: () => Promise<unknown>

function useProviders() {
  const reader = new MockLanguageModelV4({
    doGenerate: () =>
      readerFails
        ? Promise.reject(new Error('provider down'))
        : Promise.resolve({
            content: [{ type: 'text', text: secret }],
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: { total: 300, noCache: 300, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 20, text: 20, reasoning: undefined },
            },
            warnings: [],
          }),
  })
  const embedding = new MockEmbeddingModelV4({
    modelId: 'mock-embedding',
    doEmbed: async ({ values }) => {
      await duringEmbedding()

      if (embeddingFails) {
        throw new Error('provider down')
      }

      return { embeddings: values.map(() => vector), warnings: [] }
    },
  })

  useModels({ ...models(), chat: reader, embedding, embeddingModelName: 'mock/mock-embedding' })

  return { reader, embedding }
}

function scan(overrides: Record<string, unknown> = {}) {
  return {
    documentId: randomUUID(),
    requestId: randomUUID(),
    ownerId: randomUUID(),
    generation: 1,
    mimeType: 'image/png',
    maxBytes: 1024 * 1024,
    checksum: checksumOf(png),
    ...overrides,
  }
}

describe('ingest recovery', () => {
  const app = buildApp()
  const headers = { authorization: 'Bearer test-service-token' }
  let providers: ReturnType<typeof useProviders>

  const ingest = (body: Record<string, unknown>) => ingestFile(app, body, png)

  const rowOf = async (documentId: string): Promise<Ingestion | undefined> =>
    (await db().select().from(ingestions).where(eq(ingestions.documentId, documentId)))[0]

  const chunksOf = (documentId: string) => db().select().from(documentChunks).where(eq(documentChunks.documentId, documentId))

  const expireLease = (documentId: string) =>
    db().update(ingestions).set({ leaseUntil: sql`now() - interval '1 second'` }).where(eq(ingestions.documentId, documentId))

  beforeEach(() => {
    embeddingFails = false
    readerFails = false
    duringEmbedding = () => Promise.resolve()
    providers = useProviders()
  })

  afterEach(() => {
    useModels()
  })

  afterAll(async () => {
    await app.close()
  })

  it('embeds without reading the scan again after the embedding failed', async () => {
    const body = scan()
    embeddingFails = true
    expect((await ingest(body)).statusCode).toBe(503)

    const failed = await rowOf(body.documentId)
    expect(failed).toMatchObject({ stage: 'embed', status: 'failed', errorCode: 'ai_unavailable', attempts: 1, leaseUntil: null })
    expect(failed?.readMs).toBeTypeOf('number')
    expect(failed?.embedMs).toBeTypeOf('number')
    expect(failed?.texts).toMatch(/^enc:v1:/)

    embeddingFails = false
    expect((await ingest({ ...body, generation: 2 })).json()).toMatchObject({ status: 'ready', chunks: 1 })

    expect(providers.reader.doGenerateCalls).toHaveLength(1)
    expect((await chunksOf(body.documentId)).map(readable)[0]).toMatchObject({ content: secret, page: 1, generation: 2 })
    expect(await rowOf(body.documentId)).toMatchObject({ status: 'ready', errorCode: null, attempts: 2, texts: null, leaseUntil: null })
  })

  it('reads the file again when the kept texts came from another file', async () => {
    const body = scan()
    embeddingFails = true
    await ingest(body)

    embeddingFails = false
    await ingest({ ...body, checksum: 'a'.repeat(64) })

    expect(providers.reader.doGenerateCalls).toHaveLength(2)
  })

  it('records the read stage when the provider cannot read the scan', async () => {
    const body = scan()
    readerFails = true
    await ingest(body)

    expect(await rowOf(body.documentId)).toMatchObject({ stage: 'read', status: 'failed', errorCode: 'ai_unavailable', embedMs: null, texts: null })
  })

  it.each([
    ['same', 1],
    ['next', 2],
  ])('repeats a finished ingest of the %s generation without any provider call', async (_name, generation) => {
    const body = scan()
    await ingest(body)
    const [before] = await chunksOf(body.documentId)

    expect((await ingest({ ...body, generation })).json()).toMatchObject({ status: 'ready', chunks: 1 })

    const [after] = await chunksOf(body.documentId)
    const [indexed] = await db().select().from(indexedDocuments).where(eq(indexedDocuments.documentId, body.documentId))
    expect(after).toMatchObject({ id: before?.id, generation })
    expect(indexed?.generation).toBe(generation)
    expect(providers.reader.doGenerateCalls).toHaveLength(1)
    expect(providers.embedding.doEmbedCalls).toHaveLength(1)
  })

  it('refuses a duplicate call while the first one is running', async () => {
    const body = scan()
    let duplicate: Awaited<ReturnType<typeof ingest>> | undefined
    duringEmbedding = async () => {
      duplicate = await ingest({ ...body, generation: 2 })
    }

    expect((await ingest(body)).json()).toMatchObject({ status: 'ready' })

    expect(duplicate?.statusCode).toBe(409)
    expect(duplicate?.json()).toMatchObject({ error: { code: 'ingest_running' } })
    expect(providers.reader.doGenerateCalls).toHaveLength(1)
    expect(providers.embedding.doEmbedCalls).toHaveLength(1)
  })

  it('takes over a crashed ingest once its lease expires, and ignores the old run', async () => {
    const body = scan()
    const version = await activeIndexVersion()
    // A run that never finishes, as when the process is killed.
    expect(await startIngestion(body, version)).toEqual({ attempt: 1, texts: null })
    expect((await ingest(body)).statusCode).toBe(409)

    await expireLease(body.documentId)
    expect((await ingest(body)).json()).toMatchObject({ status: 'ready' })

    await finishIngestion(body, version, 1, { status: 'failed', errorCode: 'late' })
    expect(await rowOf(body.documentId)).toMatchObject({ status: 'ready', attempts: 2, errorCode: null })
  })

  it('closes the row of an ingest that crashed after storing the document', async () => {
    const body = scan()
    await ingest(body)
    await db().update(ingestions).set({ status: 'running', texts: 'enc:v1:left' }).where(eq(ingestions.documentId, body.documentId))

    await ingest(body)

    expect(await rowOf(body.documentId)).toMatchObject({ status: 'ready', texts: null })
  })

  it('stops an older generation once a newer one has started', async () => {
    const body = scan({ generation: 2 })
    embeddingFails = true
    await ingest(body)
    embeddingFails = false

    expect((await ingest({ ...body, generation: 1 })).json()).toMatchObject({ status: 'superseded' })
  })

  it.each(['document', 'request', 'owner'] as const)('deletes the kept texts with the %s', async (scope) => {
    const body = scan()
    embeddingFails = true
    await ingest(body)

    await deleteChunks(scope, { document: body.documentId, request: body.requestId, owner: body.ownerId }[scope])

    expect(await rowOf(body.documentId)).toBeUndefined()
  })

  it('shows the stages of an ingest without its text', async () => {
    const body = scan()
    embeddingFails = true
    await ingest(body)

    const response = await app.inject({ url: `/v1/documents/${body.documentId}/ingestions`, headers })

    expect(response.json()).toMatchObject({
      ingestions: [{ documentId: body.documentId, stage: 'embed', status: 'failed', attempts: 1, errorCode: 'ai_unavailable' }],
    })
    expect(response.json<{ ingestions: object[] }>().ingestions[0]).not.toHaveProperty('texts')
    expect(response.body).not.toContain(secret)
  })

  it('lists the documents the active index does not hold', async () => {
    const body = scan()
    await ingest(body)
    const lost = randomUUID()

    const response = await app.inject({
      method: 'POST',
      url: '/v1/documents/missing',
      payload: { documentIds: [body.documentId, lost] },
      headers,
    })

    expect(response.json()).toEqual({ missing: [lost] })
  })

  it('needs the service token for both ingestion routes', async () => {
    const list = await app.inject({ url: `/v1/documents/${randomUUID()}/ingestions` })
    const missing = await app.inject({ method: 'POST', url: '/v1/documents/missing', payload: { documentIds: [randomUUID()] } })

    expect([list.statusCode, missing.statusCode]).toEqual([401, 401])
  })
})
