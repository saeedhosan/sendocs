import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'

import { documentChunks, type NewDocumentChunk } from '../../../app/models/document-chunk.js'
import { db } from '../../../app/providers/database.js'

const ownerId = randomUUID()

function chunk(overrides: Partial<NewDocumentChunk> = {}): NewDocumentChunk {
  return {
    documentId: randomUUID(),
    requestId: randomUUID(),
    ownerId,
    generation: 1,
    position: 1,
    page: 1,
    content: 'Statement for March',
    tokenCount: 4,
    embedding: [0.1, 0.2, 0.3],
    embeddingModel: 'test-embedding',
    embeddingDims: 3,
    indexVersion: 'test/test-embedding@3/p1',
    ...overrides,
  }
}

describe('document_chunks', () => {
  afterAll(async () => {
    await db().delete(documentChunks).where(eq(documentChunks.ownerId, ownerId))
  })

  it('stores a chunk with its embedding as a real array', async () => {
    const [stored] = await db().insert(documentChunks).values(chunk()).returning()

    expect(stored).toMatchObject({ ownerId, generation: 1, position: 1, embeddingDims: 3 })
    expect(stored?.embedding).toHaveLength(3)
    expect(stored?.embedding[0]).toBeCloseTo(0.1)
    expect(stored?.createdAt).toBeInstanceOf(Date)
  })

  it('allows a chunk without a page', async () => {
    const [stored] = await db().insert(documentChunks).values(chunk({ page: null })).returning()

    expect(stored?.page).toBeNull()
  })

  it('keeps one chunk per document position', async () => {
    const documentId = randomUUID()

    await db().insert(documentChunks).values(chunk({ documentId, position: 1 }))

    await expect(db().insert(documentChunks).values(chunk({ documentId, position: 1 }))).rejects.toThrow()
  })
})
