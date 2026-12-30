import { randomUUID } from 'node:crypto'

import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import config from '../../config/encryption.js'
import { documentChunks } from '../../app/models/document-chunk.js'
import { db } from '../../app/providers/database.js'
import { type ChunkScope, backfillSearchVectors, replaceChunks, searchLexical } from '../../app/services/chunk-store.js'
import { indexVersionFor } from '../../app/support/index-version.js'

const version = indexVersionFor('mock/mock-embedding', 4, 1)

function scope(): ChunkScope {
  return { ownerId: randomUUID(), requestId: randomUUID() }
}

async function store(target: ChunkScope, text: string): Promise<string> {
  const documentId = randomUUID()

  await replaceChunks(target, documentId, 1, version, [{ position: 1, page: 1, content: text, tokenCount: 1, embedding: [1, 0, 0, 0] }])

  return documentId
}

const storedVector = async (documentId: string) => {
  const [row] = await db()
    .select({ vector: sql<string | null>`${documentChunks.searchVector}::text` })
    .from(documentChunks)
    .where(eq(documentChunks.documentId, documentId))

  return row?.vector
}

const search = (target: ChunkScope, question: string, documentId: string) =>
  searchLexical(target, [question], { documentIds: [documentId], indexVersion: version.id, limit: 8, minMatch: null })

describe('hashed search words', () => {
  it('stores no readable word, yet finds the chunk', async () => {
    const target = scope()
    const documentId = await store(target, 'Invoice INV-104 for Jane, total 1,250.')

    const vector = await storedVector(documentId)
    expect(vector).toMatch(/^'[0-9a-f]{32}'/)
    for (const word of ['invoice', 'inv-104', 'jane', '1,250']) {
      expect(vector).not.toContain(word)
    }

    expect(await search(target, 'Which invoice is INV-104?', documentId)).toHaveLength(1)
  })

  it('hashes the same word differently for each owner', async () => {
    const first = await store(scope(), 'Rent is due.')
    const second = await store(scope(), 'Rent is due.')

    expect(await storedVector(first)).not.toBe(await storedVector(second))
  })

  it('fills chunks left without a vector by migration 0006', async () => {
    const target = scope()
    const documentId = await store(target, 'The lease begins on January 1.')
    await db().update(documentChunks).set({ searchVector: null }).where(eq(documentChunks.documentId, documentId))

    expect(await search(target, 'When does the lease begin?', documentId)).toEqual([])
    expect(await backfillSearchVectors(2)).toBeGreaterThanOrEqual(1)
    expect(await search(target, 'When does the lease begin?', documentId)).toHaveLength(1)
    expect(await backfillSearchVectors()).toBe(0)
  })

  it('stores and searches nothing without an encryption key', async () => {
    const target = scope()
    const documentId = await store(target, 'Rent is due.')
    const key = config.key
    config.key = ''

    try {
      await expect(store(target, 'Rent is due.')).rejects.toMatchObject({ code: 'encryption_not_configured', status: 503 })
      await expect(search(target, 'rent', documentId)).rejects.toMatchObject({ code: 'encryption_not_configured' })
    } finally {
      config.key = key
    }
  })
})
