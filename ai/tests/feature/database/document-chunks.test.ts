import { randomUUID } from 'node:crypto'

import { eq, sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'

import { documentChunks, type NewDocumentChunk } from '../../../app/models/document-chunk.js'
import { closeDatabase, db } from '../../../app/providers/database.js'
import { withOwner } from '../../../app/support/with-owner.js'

function chunkFor(ownerId: string, position = 1): NewDocumentChunk {
  return {
    documentId: randomUUID(),
    requestId: randomUUID(),
    ownerId,
    generation: 1,
    position,
    page: 1,
    content: 'Statement for March',
    tokenCount: 4,
    embedding: [0.1, 0.2, 0.3],
    embeddingModel: 'test-embedding',
    embeddingDims: 3,
  }
}

describe('document_chunks row-level security', () => {
  const ownerA = randomUUID()
  const ownerB = randomUUID()

  afterAll(async () => {
    for (const owner of [ownerA, ownerB]) {
      await withOwner(owner, (tx) => tx.delete(documentChunks).where(eq(documentChunks.ownerId, owner)))
    }

    await closeDatabase()
  })

  it('stores the embedding as a real array', async () => {
    const [stored] = await withOwner(ownerA, (tx) => tx.insert(documentChunks).values(chunkFor(ownerA)).returning())

    expect(stored?.embedding).toHaveLength(3)
    expect(stored?.embedding[0]).toBeCloseTo(0.1)
  })

  it('shows an owner only their own chunks, even with no filter', async () => {
    await withOwner(ownerB, (tx) => tx.insert(documentChunks).values(chunkFor(ownerB)))

    const seenByA = await withOwner(ownerA, (tx) => tx.select().from(documentChunks))

    expect(seenByA.length).toBeGreaterThan(0)
    expect(seenByA.every((chunk) => chunk.ownerId === ownerA)).toBe(true)
  })

  it('returns no rows when no owner is set', async () => {
    const rows = await db().select().from(documentChunks)

    expect(rows).toHaveLength(0)
  })

  it('rejects a chunk written for another owner', async () => {
    await expect(
      withOwner(ownerA, (tx) => tx.insert(documentChunks).values(chunkFor(ownerB, 2))),
    ).rejects.toThrow()
  })

  it('cannot update another owner\'s chunks', async () => {
    const updated = await withOwner(ownerA, (tx) =>
      tx.update(documentChunks).set({ content: 'changed' }).where(eq(documentChunks.ownerId, ownerB)).returning(),
    )

    expect(updated).toHaveLength(0)
  })

  it('does not keep the owner on the pooled connection after the transaction', async () => {
    await withOwner(ownerA, (tx) => tx.select().from(documentChunks))

    const [setting] = await db().execute<{ owner: string | null }>(
      sql`select nullif(current_setting('app.owner_id', true), '') as owner`,
    )

    expect(setting?.owner ?? null).toBeNull()
  })

  it('runs as a role that cannot turn row-level security off', async () => {
    await expect(db().execute(sql`alter table document_chunks disable row level security`)).rejects.toThrow()
  })

  it('rejects an owner id that is not a UUID', async () => {
    await expect(withOwner('not-a-uuid', () => Promise.resolve())).rejects.toThrow('UUID')
  })
})
