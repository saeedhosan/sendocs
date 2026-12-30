import { randomUUID } from 'node:crypto'

import { MockEmbeddingModelV4 } from 'ai/test'
import { and, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import config from '../../config/ai.js'
import { documentChunks } from '../../app/models/document-chunk.js'
import { indexVersions } from '../../app/models/index-version.js'
import { indexedDocuments } from '../../app/models/indexed-document.js'
import { models, useEmbeddingModel, useModels } from '../../app/providers/ai.js'
import { db } from '../../app/providers/database.js'
import { deleteChunks } from '../../app/services/chunk-store.js'
import { retrieve } from '../../app/services/retriever.js'
import { indexVersionFor } from '../../app/support/index-version.js'
import { buildApp } from '../../bootstrap/app.js'
import { readable } from '../support/chunks.js'
import { checksumOf, ingestFile } from '../support/ingest.js'

const auth = { authorization: 'Bearer test-service-token' }
const dims = 1536
const oldVersion = indexVersionFor('mock/old-embedding', dims, 1)
const newVersion = indexVersionFor('mock/new-embedding', dims, 1)

/** A vector made by one model: old and new vectors never look alike. */
const vectorOf = (model: 'old' | 'new'): number[] =>
  Array.from({ length: dims }, (_value, index) => (index === (model === 'old' ? 0 : 1) ? 1 : 0))

interface Embeddings {
  old: MockEmbeddingModelV4
  new: MockEmbeddingModelV4
  failNew: boolean
}

const embeddings: Embeddings = {
  old: new MockEmbeddingModelV4({
    modelId: 'old-embedding',
    doEmbed: ({ values }) => Promise.resolve({ embeddings: values.map(() => vectorOf('old')), warnings: [] }),
  }),
  new: new MockEmbeddingModelV4({
    modelId: 'new-embedding',
    doEmbed: ({ values }) =>
      embeddings.failNew
        ? Promise.reject(new Error('provider down'))
        : Promise.resolve({ embeddings: values.map(() => vectorOf('new')), warnings: [] }),
  }),
  failNew: false,
}

/** Configure an embedding model, as AI_EMBEDDING_MODEL would. */
function configure(model: 'old' | 'new'): void {
  useModels({ ...models(), embedding: embeddings[model], embeddingModelName: `mock/${model}-embedding` })
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    documentId: randomUUID(),
    requestId: randomUUID(),
    ownerId: randomUUID(),
    generation: 1,
    mimeType: 'text/plain',
    maxBytes: 1024,
    ...overrides,
  }
}

const versionsOf = (documentId: string) =>
  db()
    .selectDistinct({ indexVersion: documentChunks.indexVersion })
    .from(documentChunks)
    .where(eq(documentChunks.documentId, documentId))
    .then((rows) => rows.map((row) => row.indexVersion).sort())

describe('index migrations', () => {
  const app = buildApp()
  const rent = 'The rent is due on the first day of each month.'

  const call = (method: 'GET' | 'POST', url: string, body?: object) =>
    app.inject({ method, url, headers: auth, ...(body === undefined ? {} : { payload: body }) })

  const ingest = (body: Record<string, unknown>, file = rent) => ingestFile(app, body, file)

  /** POST /v1/reembed for an ingested document, as a migration job sends it: no file. */
  const reembed = (body: ReturnType<typeof payload>, overrides: Record<string, unknown> = {}) =>
    call('POST', '/v1/reembed', {
      documentId: body.documentId,
      requestId: body.requestId,
      ownerId: body.ownerId,
      generation: body.generation,
      checksum: checksumOf(rent),
      indexVersion: newVersion.id,
      ...overrides,
    })

  /** The chunk texts one index version holds for a document. */
  const textsOf = (documentId: string, indexVersion: string) =>
    db()
      .select({ content: documentChunks.content, ownerId: documentChunks.ownerId, documentId: documentChunks.documentId, indexVersion: documentChunks.indexVersion })
      .from(documentChunks)
      .where(eq(documentChunks.documentId, documentId))
      .then((rows) => rows.filter((row) => row.indexVersion === indexVersion).map((row) => readable(row).content))

  /** A document ingested into the active index; returns its payload. */
  async function ingested(overrides: Record<string, unknown> = {}) {
    const body = payload(overrides)
    const response = await ingest(body)

    expect(response.json()).toMatchObject({ status: 'ready' })

    return body
  }

  beforeEach(async () => {
    // Coverage counts every owner, so each test starts from empty indexes.
    await db().delete(documentChunks)
    await db().delete(indexedDocuments)
    await db().delete(indexVersions)
    embeddings.failNew = false
    // The old model stays reachable while the new one is being built.
    useEmbeddingModel(oldVersion.id, { model: embeddings.old, options: {}, providerName: 'mock', modelId: 'old-embedding' })
    useEmbeddingModel(newVersion.id, { model: embeddings.new, options: {}, providerName: 'mock', modelId: 'new-embedding' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useModels()
    useEmbeddingModel()
  })

  afterAll(async () => {
    await app.close()
  })

  it('serves the old index, migrates to the new one, switches, and switches back', async () => {
    configure('old')
    const first = await ingested()
    const second = await ingested({ requestId: first.requestId, ownerId: first.ownerId })

    expect((await call('GET', '/v1/index')).json()).toMatchObject({
      active: { id: oldVersion.id },
      target: { id: oldVersion.id },
      migrating: false,
    })

    // The model changes: the new version is built while the old one serves.
    configure('new')

    expect((await call('GET', '/v1/index')).json()).toMatchObject({
      active: { id: oldVersion.id },
      target: { id: newVersion.id },
      migrating: true,
      documents: { missing: 2 },
    })

    const scope = { ownerId: first.ownerId, requestId: first.requestId }
    const question = { ...scope, documentIds: [first.documentId, second.documentId], question: 'When is rent due?' }

    // A file enabled mid-migration goes to the active index, with the old model.
    const late = await ingested({ requestId: first.requestId, ownerId: first.ownerId })
    expect(await versionsOf(late.documentId)).toEqual([oldVersion.id])
    expect(await retrieve(question)).toHaveLength(2)

    // Partial migration: one file done, so the switch is refused.
    const migrated = await reembed(first)
    expect(migrated.json()).toEqual({ status: 'ready', chunks: 1, model: 'mock/new-embedding', indexVersion: newVersion.id })
    // Re-embedded from the stored text, with no file sent.
    expect(await textsOf(first.documentId, newVersion.id)).toEqual([rent])

    const refused = await call('POST', '/v1/index/activate', { indexVersion: newVersion.id })
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toMatchObject({ error: { code: 'index_incomplete', details: { missing: 2 } } })
    expect(await retrieve(question)).toHaveLength(2)

    // A retry after a provider failure, then a repeat, are both safe.
    embeddings.failNew = true
    expect((await reembed(second)).statusCode).toBe(503)
    embeddings.failNew = false
    expect((await reembed(second)).json()).toMatchObject({ status: 'ready' })

    const calls = embeddings.new.doEmbedCalls.length
    expect((await reembed(second)).json()).toMatchObject({ status: 'ready', chunks: 1 })
    expect(embeddings.new.doEmbedCalls).toHaveLength(calls)

    await reembed(late)

    // Complete: the switch happens at once, and the old copy is kept.
    const switched = await call('POST', '/v1/index/activate', { indexVersion: newVersion.id })
    expect(switched.statusCode).toBe(200)
    expect(switched.json()).toMatchObject({ active: { id: newVersion.id } })
    expect(await versionsOf(first.documentId)).toEqual([newVersion.id, oldVersion.id].sort())

    const oldCalls = embeddings.old.doEmbedCalls.length
    expect(await retrieve(question)).toHaveLength(2)
    expect(embeddings.old.doEmbedCalls).toHaveLength(oldCalls)

    // The retired index takes no more writes.
    const retired = await ingest({ ...payload(), indexVersion: oldVersion.id })
    expect(retired.statusCode).toBe(409)
    expect(retired.json()).toMatchObject({ error: { code: 'index_retired' } })

    // Switch back: nothing changed, so nothing is re-embedded.
    configure('old')
    expect((await call('GET', '/v1/index')).json()).toMatchObject({ migrating: true, documents: { missing: 0 } })
    expect((await call('POST', '/v1/index/activate', { indexVersion: oldVersion.id })).json()).toMatchObject({
      active: { id: oldVersion.id },
    })
    expect(embeddings.old.doEmbedCalls).toHaveLength(oldCalls)
    expect(await retrieve(question)).toHaveLength(2)
  })

  it('needs a file again once a newer generation reaches the active index', async () => {
    configure('old')
    const body = await ingested()

    configure('new')
    await reembed(body)
    expect((await call('GET', '/v1/index')).json()).toMatchObject({ documents: { missing: 0 } })

    // The owner retries the file: generation 2 lands in the active index.
    await ingest({ ...body, generation: 2 })
    expect((await call('GET', '/v1/index')).json()).toMatchObject({ documents: { missing: 1 } })

    // The older migration job is now superseded; the new one catches up.
    expect((await reembed(body)).json()).toMatchObject({ status: 'superseded' })
    expect((await reembed({ ...body, generation: 2 })).json()).toMatchObject({ status: 'ready' })
    expect((await call('GET', '/v1/index')).json()).toMatchObject({ documents: { missing: 0 } })
  })

  it('does not wait for deleted files', async () => {
    configure('old')
    const body = await ingested()

    configure('new')
    await deleteChunks('document', body.documentId)

    expect((await call('GET', '/v1/index')).json()).toMatchObject({ documents: { missing: 0 } })
    expect((await call('POST', '/v1/index/activate', { indexVersion: newVersion.id })).statusCode).toBe(200)
  })

  it('reads the file again when the preprocessing changed', async () => {
    configure('old')
    const body = await ingested()
    const rechunked = indexVersionFor('mock/old-embedding', dims, 2)

    config.chunks.version = 2

    try {
      useEmbeddingModel(rechunked.id, { model: embeddings.old, options: {}, providerName: 'mock', modelId: 'old-embedding' })

      // Old chunks were made by other rules, so the file is needed.
      expect((await reembed(body, { indexVersion: rechunked.id })).json()).toMatchObject({ status: 'file_needed', chunks: 0 })
      expect(await textsOf(body.documentId, rechunked.id)).toEqual([])

      const response = await ingest({ ...body, indexVersion: rechunked.id })

      expect(response.json()).toMatchObject({ status: 'ready', indexVersion: rechunked.id })
      expect(await textsOf(body.documentId, rechunked.id)).toEqual([rent])
    } finally {
      config.chunks.version = 1
    }
  })

  it('needs the file for a copy from another file or one kept before checksums', async () => {
    configure('old')
    const body = await ingested()

    configure('new')
    const calls = embeddings.new.doEmbedCalls.length

    expect((await reembed(body, { checksum: checksumOf('Another file.') })).json()).toMatchObject({ status: 'file_needed' })

    await db().update(indexedDocuments).set({ checksum: null }).where(eq(indexedDocuments.documentId, body.documentId))
    expect((await reembed(body)).json()).toMatchObject({ status: 'file_needed' })
    expect(embeddings.new.doEmbedCalls).toHaveLength(calls)

    // The API then sends the file, and the copy keeps its checksum.
    expect((await ingest({ ...body, indexVersion: newVersion.id })).json()).toMatchObject({ status: 'ready', indexVersion: newVersion.id })
    const [stored] = await db()
      .select({ checksum: indexedDocuments.checksum })
      .from(indexedDocuments)
      .where(and(eq(indexedDocuments.documentId, body.documentId), eq(indexedDocuments.indexVersion, newVersion.id)))
    expect(stored?.checksum).toBe(checksumOf(rent))
  })

  it('needs the file for an unsupported file, and stops for a deleted one', async () => {
    configure('old')
    const unsupported = payload()
    expect((await ingest({ ...unsupported, mimeType: 'application/zip' })).json()).toMatchObject({ status: 'unsupported' })
    const deleted = await ingested()
    await deleteChunks('document', deleted.documentId)

    configure('new')
    expect((await reembed(unsupported)).json()).toMatchObject({ status: 'file_needed' })
    expect((await reembed(deleted)).json()).toMatchObject({ status: 'superseded' })
  })

  it('takes no file and rejects a malformed checksum', async () => {
    configure('old')
    const body = await ingested()
    configure('new')

    const short = await reembed(body, { checksum: 'abc' })
    expect(short.statusCode).toBe(422)
    expect(short.json()).toMatchObject({ error: { code: 'validation_failed' } })

    const withFile = await reembed(body, { file: 'The rent is due on the fifth.' })
    expect(withFile.statusCode).toBe(422)
  })

  it('only activates the configured version and prunes only retired ones', async () => {
    configure('old')
    await ingested()

    const other = await call('POST', '/v1/index/activate', { indexVersion: newVersion.id })
    expect(other.statusCode).toBe(409)
    expect(other.json()).toMatchObject({ error: { code: 'index_not_configured' } })

    const active = await call('POST', '/v1/index/prune', { indexVersion: oldVersion.id })
    expect(active.statusCode).toBe(409)
    expect(active.json()).toMatchObject({ error: { code: 'index_in_use' } })

    configure('new')
    const building = await call('POST', '/v1/index/prune', { indexVersion: newVersion.id })
    expect(building.json()).toMatchObject({ error: { code: 'index_in_use', details: { state: 'building' } } })

    configure('old')
    await call('GET', '/v1/index')

    // Now retired: its chunks and its row go.
    const pruned = await call('POST', '/v1/index/prune', { indexVersion: newVersion.id })
    expect(pruned.statusCode).toBe(204)
    expect(await db().select().from(indexVersions).where(eq(indexVersions.id, newVersion.id))).toEqual([])
    expect(await db().select().from(documentChunks).where(eq(documentChunks.indexVersion, newVersion.id))).toEqual([])
    expect((await call('POST', '/v1/index/prune', { indexVersion: newVersion.id })).statusCode).toBe(204)
  })

  it('requires the service token', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/index' })

    expect(response.statusCode).toBe(401)
  })
})
