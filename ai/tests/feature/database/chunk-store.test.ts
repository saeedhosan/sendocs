import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { documentChunks } from '../../../app/models/document-chunk.js'
import { db } from '../../../app/providers/database.js'
import { type ChunkInput, type ChunkScope, replaceChunks } from '../../../app/services/chunk-store.js'
import { indexVersionFor } from '../../../app/support/index-version.js'
import { readable } from '../../support/chunks.js'

const dims = 1536
const testModel = indexVersionFor('test/test-model', dims, 1)

function vector(seed = 0.1): number[] {
  return Array.from({ length: dims }, () => seed)
}

function chunk(position: number, content = `Chunk ${String(position)}`): ChunkInput {
  return { position, page: 1, content, tokenCount: 3, embedding: vector() }
}

function scope(): ChunkScope {
  return { ownerId: randomUUID(), requestId: randomUUID() }
}

async function stored(documentId: string) {
  return db()
    .select()
    .from(documentChunks)
    .where(eq(documentChunks.documentId, documentId))
    .orderBy(documentChunks.position)
    .then((rows) => rows.map(readable))
}

describe('replaceChunks', () => {
  it('stores the chunks with their scope, generation, and model', async () => {
    const owner = scope()
    const documentId = randomUUID()

    const result = await replaceChunks(owner, documentId, 1, testModel, [chunk(1), chunk(2)])
    const rows = await stored(documentId)

    expect(result).toBe('replaced')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ ...owner, generation: 1, embeddingModel: 'test/test-model', embeddingDims: dims })
  })

  it('replaces older chunks with a newer generation', async () => {
    const owner = scope()
    const documentId = randomUUID()

    await replaceChunks(owner, documentId, 1, testModel, [chunk(1), chunk(2), chunk(3)])
    await replaceChunks(owner, documentId, 2, testModel, [chunk(1, 'New text')])
    const rows = await stored(documentId)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ generation: 2, content: 'New text' })
  })

  it('never lets an older generation overwrite a newer one', async () => {
    const owner = scope()
    const documentId = randomUUID()

    await replaceChunks(owner, documentId, 3, testModel, [chunk(1, 'Newest')])
    const result = await replaceChunks(owner, documentId, 2, testModel, [chunk(1, 'Old')])
    const rows = await stored(documentId)

    expect(result).toBe('superseded')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ generation: 3, content: 'Newest' })
  })

  it('serializes concurrent writers for one document', async () => {
    const owner = scope()
    const documentId = randomUUID()

    const results = await Promise.all([
      replaceChunks(owner, documentId, 1, testModel, [chunk(1, 'One'), chunk(2)]),
      replaceChunks(owner, documentId, 2, testModel, [chunk(1, 'Two')]),
    ])
    const rows = await stored(documentId)

    expect(results).toContain('replaced')
    expect(rows.every((row) => row.generation === 2)).toBe(true)
  })

  it('clears the chunks when a generation has none', async () => {
    const owner = scope()
    const documentId = randomUUID()

    await replaceChunks(owner, documentId, 1, testModel, [chunk(1)])
    await replaceChunks(owner, documentId, 2, testModel, [])

    expect(await stored(documentId)).toHaveLength(0)
  })

  it('never touches another owner', async () => {
    const ownerA = scope()
    const ownerB = { ...ownerA, ownerId: randomUUID() }
    const documentId = randomUUID()
    const otherDocument = randomUUID()

    await replaceChunks(ownerA, documentId, 1, testModel, [chunk(1)])
    await replaceChunks(ownerB, otherDocument, 5, testModel, [chunk(1)])
    await replaceChunks(ownerB, documentId, 9, testModel, [])

    const rows = await stored(documentId)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ ownerId: ownerA.ownerId, generation: 1 })
  })

  it('rejects a vector of the wrong length before writing', async () => {
    const documentId = randomUUID()
    const bad = { ...chunk(1), embedding: [0.1, 0.2] }

    await expect(replaceChunks(scope(), documentId, 1, testModel, [bad])).rejects.toThrow(
      'Embedding has 2 dimensions, expected 1536',
    )
    expect(await stored(documentId)).toHaveLength(0)
  })
})
