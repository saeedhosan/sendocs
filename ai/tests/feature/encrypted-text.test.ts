import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { documentChunks } from '../../app/models/document-chunk.js'
import { db } from '../../app/providers/database.js'
import { type ChunkScope, backfillEncryption, replaceChunks, searchChunks, searchLexical, storedTexts } from '../../app/services/chunk-store.js'
import { indexVersionFor } from '../../app/support/index-version.js'

const version = indexVersionFor('mock/mock-embedding', 4, 1)
const text = 'Invoice INV-104 for Jane Client, account 99-1234.'

function scope(): ChunkScope {
  return { ownerId: randomUUID(), requestId: randomUUID() }
}

async function store(target: ChunkScope): Promise<string> {
  const documentId = randomUUID()

  await replaceChunks(target, documentId, 1, version, [{ position: 1, page: 1, content: text, tokenCount: 1, embedding: [1, 0, 0, 0] }], 'a'.repeat(64))

  return documentId
}

const rawContent = async (documentId: string) => {
  const [row] = await db().select({ content: documentChunks.content }).from(documentChunks).where(eq(documentChunks.documentId, documentId))

  return row?.content ?? ''
}

const lexical = (target: ChunkScope, documentId: string) =>
  searchLexical(target, ['INV-104'], { documentIds: [documentId], indexVersion: version.id, limit: 8, minMatch: null })

const vector = (target: ChunkScope, documentId: string) =>
  searchChunks(target, [[1, 0, 0, 0]], { documentIds: [documentId], indexVersion: version.id, limit: 8, minSimilarity: null })

describe('encrypted chunk text', () => {
  it('stores only ciphertext, and every read gets the text back', async () => {
    const target = scope()
    const documentId = await store(target)

    const stored = await rawContent(documentId)
    expect(stored).toMatch(/^enc:v1:/)
    for (const part of ['Invoice', 'INV-104', 'Jane', '99-1234']) {
      expect(stored).not.toContain(part)
    }

    expect((await vector(target, documentId)).map((hit) => hit.content)).toEqual([text])
    expect((await lexical(target, documentId)).map((hit) => hit.content)).toEqual([text])

    const other = indexVersionFor('mock/other-embedding', 4, 1)
    expect((await storedTexts(target, documentId, 'a'.repeat(64), other))?.map((chunk) => chunk.content)).toEqual([text])
  })

  it('cannot read a value moved to another owner’s row', async () => {
    const victim = scope()
    const attacker = scope()
    const stolen = await rawContent(await store(victim))
    const own = await store(attacker)

    await db().update(documentChunks).set({ content: stolen }).where(eq(documentChunks.documentId, own))

    await expect(vector(attacker, own)).rejects.toThrow('could not be decrypted')
  })

  it('encrypts text stored before encryption, which stays readable and searchable', async () => {
    const target = scope()
    const documentId = await store(target)
    await db().update(documentChunks).set({ content: text }).where(eq(documentChunks.documentId, documentId))

    expect((await vector(target, documentId)).map((hit) => hit.content)).toEqual([text])
    expect(await backfillEncryption(2)).toBeGreaterThanOrEqual(1)
    expect(await rawContent(documentId)).toMatch(/^enc:v1:/)
    expect((await lexical(target, documentId)).map((hit) => hit.content)).toEqual([text])
    expect(await backfillEncryption()).toBe(0)
  })
})
