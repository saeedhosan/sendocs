import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'

import { deletions } from '../../app/models/deletion.js'
import { documentChunks } from '../../app/models/document-chunk.js'
import { usageEvents } from '../../app/models/usage-event.js'
import { db } from '../../app/providers/database.js'
import { type ChunkScope, replaceChunks } from '../../app/services/chunk-store.js'
import { indexVersionFor } from '../../app/support/index-version.js'
import { buildApp } from '../../bootstrap/app.js'

const auth = { authorization: 'Bearer test-service-token' }
const vector = Array.from({ length: 1536 }, () => 0.01)
const testModel = indexVersionFor('test/test-model', 1536, 1)

function scope(ownerId: string = randomUUID()): ChunkScope {
  return { ownerId, requestId: randomUUID() }
}

async function store(target: ChunkScope, documentId = randomUUID(), generation = 1): Promise<string> {
  await replaceChunks(target, documentId, generation, testModel, [
    { position: 1, page: null, content: 'Secret text', tokenCount: 2, embedding: vector },
  ])

  return documentId
}

async function logUsage(target: ChunkScope): Promise<void> {
  await db().insert(usageEvents).values({
    ...target,
    kind: 'embed_document',
    model: 'test-model',
    inputTokens: 10,
    outputTokens: 0,
    costMicros: 1,
    latencyMs: 5,
    status: 'ok',
  })
}

const chunksOf = (documentId: string) =>
  db().select().from(documentChunks).where(eq(documentChunks.documentId, documentId))

const usageOf = (ownerId: string) => db().select().from(usageEvents).where(eq(usageEvents.ownerId, ownerId))

describe('DELETE /v1/{documents,requests,owners}/{id}', () => {
  const app = buildApp()

  const destroy = (path: string, headers: Record<string, string> = auth) =>
    app.inject({ method: 'DELETE', url: `/v1/${path}`, headers })

  afterAll(async () => {
    await app.close()
  })

  it.each(['documents', 'requests', 'owners'])('refuses %s deletes without the service token', async (kind) => {
    const target = scope()
    const documentId = await store(target)
    const id = { documents: documentId, requests: target.requestId, owners: target.ownerId }[kind] ?? ''

    const response = await destroy(`${kind}/${id}`, { authorization: 'Bearer wrong' })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toMatchObject({ error: { code: 'unauthenticated' } })
    expect(await chunksOf(documentId)).toHaveLength(1)
  })

  it.each(['documents', 'requests', 'owners'])('rejects a %s id that is not a UUID', async (kind) => {
    const response = await destroy(`${kind}/not-a-uuid`)

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: { code: 'validation_failed', details: { id: expect.any(String) as string } } })
  })

  it('deletes one document and leaves its request siblings', async () => {
    const target = scope()
    const deleted = await store(target)
    const kept = await store(target)

    const response = await destroy(`documents/${deleted}`)

    expect(response.statusCode).toBe(204)
    expect(response.body).toBe('')
    expect(await chunksOf(deleted)).toHaveLength(0)
    expect(await chunksOf(kept)).toHaveLength(1)
  })

  it('deletes every document of a request and leaves other requests', async () => {
    const target = scope()
    const other = scope(target.ownerId)
    const first = await store(target)
    const second = await store(target)
    const kept = await store(other)

    expect((await destroy(`requests/${target.requestId}`)).statusCode).toBe(204)

    expect(await chunksOf(first)).toHaveLength(0)
    expect(await chunksOf(second)).toHaveLength(0)
    expect(await chunksOf(kept)).toHaveLength(1)
  })

  it('deletes an owner with their chunks and usage events, and no one else', async () => {
    const target = scope()
    const stranger = scope()
    const owned = await store(target)
    const ownedElsewhere = await store(scope(target.ownerId))
    const strangers = await store(stranger)
    await logUsage(target)
    await logUsage(stranger)

    expect((await destroy(`owners/${target.ownerId}`)).statusCode).toBe(204)

    expect(await chunksOf(owned)).toHaveLength(0)
    expect(await chunksOf(ownedElsewhere)).toHaveLength(0)
    expect(await usageOf(target.ownerId)).toHaveLength(0)
    expect(await chunksOf(strangers)).toHaveLength(1)
    expect(await usageOf(stranger.ownerId)).toHaveLength(1)
  })

  it('keeps usage events when only a request is deleted', async () => {
    const target = scope()
    await logUsage(target)

    await destroy(`requests/${target.requestId}`)

    expect(await usageOf(target.ownerId)).toHaveLength(1)
  })

  it.each(['documents', 'requests', 'owners'])('returns 204 for an unknown or repeated %s delete', async (kind) => {
    const id = randomUUID()

    expect((await destroy(`${kind}/${id}`)).statusCode).toBe(204)
    expect((await destroy(`${kind}/${id}`)).statusCode).toBe(204)
    expect(await db().select().from(deletions).where(eq(deletions.id, id))).toHaveLength(1)
  })

  it.each([
    ['document', (_target: ChunkScope, documentId: string) => `documents/${documentId}`],
    ['request', (target: ChunkScope) => `requests/${target.requestId}`],
    ['owner', (target: ChunkScope) => `owners/${target.ownerId}`],
  ])('saves nothing from an ingest that finishes after its %s was deleted', async (_name, path) => {
    const target = scope()
    const documentId = randomUUID()

    await destroy(path(target, documentId))
    const result = await replaceChunks(target, documentId, 2, testModel, [
      { position: 1, page: null, content: 'Late text', tokenCount: 2, embedding: vector },
    ])

    expect(result).toBe('superseded')
    expect(await chunksOf(documentId)).toHaveLength(0)
  })
})
