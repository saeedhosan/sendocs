import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { type ChunkScope, type LexicalOptions, replaceChunks, searchLexical } from '../../app/services/chunk-store.js'
import { indexVersionFor } from '../../app/support/index-version.js'

const dims = 4
const version = indexVersionFor('mock/mock-embedding', dims, 1)

function scope(ownerId: string = randomUUID()): ChunkScope {
  return { ownerId, requestId: randomUUID() }
}

/** Store one document with one chunk per text, in order. */
async function store(target: ChunkScope, texts: string[], into = version): Promise<string> {
  const documentId = randomUUID()

  await replaceChunks(
    target,
    documentId,
    1,
    into,
    texts.map((content, index) => ({ position: index + 1, page: index + 1, content, tokenCount: 1, embedding: [1, 0, 0, 0] })),
  )

  return documentId
}

const options = (documentIds: string[], overrides: Partial<LexicalOptions> = {}): LexicalOptions => ({
  documentIds,
  indexVersion: version.id,
  limit: 8,
  minMatch: null,
  ...overrides,
})

describe('searchLexical', () => {
  it('ranks the chunk with the exact identifier first', async () => {
    const target = scope()
    const documentIds = [
      await store(target, ['Invoice INV-104. Total due: $1,250.']),
      await store(target, ['Invoice INV-105. Total due: $980.']),
      await store(target, ['Payment is due within 30 days.']),
    ]

    const hits = await searchLexical(target, ['What is the total of INV-105?'], options(documentIds))

    expect(hits.map((hit) => [hit.content, hit.score.toFixed(2)])).toEqual([
      ['Invoice INV-105. Total due: $980.', '1.00'],
      ['Invoice INV-104. Total due: $1,250.', '0.50'],
    ])
    expect(hits[0]).toMatchObject({ documentId: documentIds[1], page: 1, position: 1 })
  })

  it('matches dates, amounts, and names as whole words', async () => {
    const target = scope()
    const documentId = await store(target, ['Paid $1,250 to Dana Okafor on 2026-03-15.', 'Paid $900 to Lee on 2026-04-15.'])

    expect((await searchLexical(target, ['Was 1,250 paid on 2026-03-15?'], options([documentId])))[0]?.position).toBe(1)
    expect((await searchLexical(target, ['How much went to Okafor?'], options([documentId]))).map((hit) => hit.position)).toEqual([1])
  })

  it('never matches part of a hyphenated identifier', async () => {
    const target = scope()
    const other = await store(target, ['Invoice INV-104. Total due: $1,250.'])
    const listed = [other, await store(target, ['Order ORD-105 shipped.'])]

    expect(await searchLexical(target, ['INV-105'], options(listed))).toEqual([])
    expect(await searchLexical(target, ['What about INV-10?'], options(listed))).toEqual([])
    expect(await searchLexical(target, ['inv 104'], options(listed))).toEqual([])
    expect((await searchLexical(target, ['inv-104'], options(listed))).map((hit) => hit.documentId)).toEqual([other])
  })

  it('never matches part of a date or an amount', async () => {
    const target = scope()
    const documentId = await store(target, ['Paid $1,250 on 2026-03-15.', 'Paid $250 on 2026-04-15.', 'Due 03/15/2026.'])

    expect(await searchLexical(target, ['2026-03-16'], options([documentId]))).toEqual([])
    expect(await searchLexical(target, ['2026-05-15'], options([documentId]))).toEqual([])
    expect((await searchLexical(target, ['2026-03-15'], options([documentId]))).map((hit) => hit.position)).toEqual([1])
    expect((await searchLexical(target, ['03/15/2026'], options([documentId]))).map((hit) => hit.position)).toEqual([3])
    expect((await searchLexical(target, ['1,250'], options([documentId]))).map((hit) => hit.position)).toEqual([1])
    expect((await searchLexical(target, ['$250'], options([documentId]))).map((hit) => hit.position)).toEqual([2])
  })

  it('ranks a chunk holding the exact identifier above one holding more words', async () => {
    const target = scope()
    const nearMiss = await store(target, ['Invoice INV-104: total due, paid late.'])
    const exact = await store(target, ['Ref INV-105.'])

    const hits = await searchLexical(target, ['Was the total for INV-105 paid late?'], options([nearMiss, exact]))

    expect(hits.map((hit) => [hit.documentId, hit.identifiers])).toEqual([
      [exact, 1],
      [nearMiss, 0],
    ])
  })

  it('keeps a chunk holding the exact identifier below the match floor', async () => {
    const target = scope()
    const documentId = await store(target, ['Ref INV-105.'])

    const hits = await searchLexical(target, ['What were the delivery terms and total for INV-105?'], options([documentId], { minMatch: 0.5 }))

    expect(hits).toHaveLength(1)
  })

  it('scores a near-miss identifier only by its other words', async () => {
    const target = scope()
    const documentId = await store(target, ['Invoice INV-104. Total due: $1,250.'])

    const hits = await searchLexical(target, ['What is the total of INV-105?'], options([documentId]))

    expect(hits).toHaveLength(1)
    expect(hits[0]?.score).toBeCloseTo(1 / 2)
  })

  it('matches other forms of the same word', async () => {
    const target = scope()
    const documentId = await store(target, ['Both invoices were paid late.'])

    expect(await searchLexical(target, ['Which invoice was paid?'], options([documentId]))).toHaveLength(1)
  })

  it('finds nothing for a question of stop words only', async () => {
    const target = scope()
    const documentId = await store(target, ['What is it? It is what it is.'])

    expect(await searchLexical(target, ['What is it?'], options([documentId]))).toEqual([])
    expect(await searchLexical(target, ['  '], options([documentId]))).toEqual([])
  })

  it('finds nothing when no word matches', async () => {
    const target = scope()
    const documentId = await store(target, ['Tenant name: Alex. Monthly rent: $900.'])

    expect(await searchLexical(target, ['When does the warranty expire?'], options([documentId]))).toEqual([])
  })

  it('drops chunks holding too small a share of the question’s words', async () => {
    const target = scope()
    const documentId = await store(target, ['Tenant name: Alex. Monthly rent: $900.'])
    const question = ['What is the tenant’s passport number?']

    const hits = await searchLexical(target, question, options([documentId]))

    expect(hits).toHaveLength(1)
    expect(hits[0]?.score).toBeCloseTo(1 / 3)
    expect(await searchLexical(target, question, options([documentId], { minMatch: 0.5 }))).toEqual([])
  })

  it('scores a follow-up by the best of its search texts', async () => {
    const target = scope()
    const documentId = await store(target, ['Rent for May: $900.'])

    const hits = await searchLexical(target, ['and in May?', 'What was the rent in April?\nand in May?'], options([documentId]))

    expect(hits).toMatchObject([{ score: 1 }])
  })

  it('treats query syntax in a question as plain words', async () => {
    const target = scope()
    const documentId = await store(target, ["O'Brien & Co. paid (in full)."])

    const hits = await searchLexical(target, ["Did O'Brien & Co | paid ! :* \\ (full) <-> ' pay?"], options([documentId]))

    expect(hits).toHaveLength(1)
  })

  it('quotes every question word, whatever it holds', async () => {
    const target = scope()
    const documentId = await store(target, ['Path C:\\Users\\dana\\it\'s here, ref \'X-1\'.'])

    const hits = await searchLexical(target, ['C:\\Users\\dana\\it\'s ref \'X-1\''], options([documentId]))

    expect(hits).toMatchObject([{ score: 1 }])
  })

  it('breaks equal shares by full-text rank, then oldest document, then position', async () => {
    const target = scope()
    const once = await store(target, ['Rent is due.', 'Rent is due.'])
    const twice = await store(target, ['Rent, rent, rent is due.'])
    const later = await store(target, ['Rent is due.'])

    const hits = await searchLexical(target, ['When is rent due?'], options([later, twice, once]))

    expect(hits.map((hit) => [hit.documentId, hit.position])).toEqual([
      [twice, 1],
      [once, 1],
      [once, 2],
      [later, 1],
    ])
  })

  it('keeps the limit', async () => {
    const target = scope()
    const documentId = await store(target, ['Rent one.', 'Rent two.', 'Rent three.'])

    expect(await searchLexical(target, ['rent'], options([documentId], { limit: 2 }))).toHaveLength(2)
    expect(await searchLexical(target, ['rent'], options([documentId], { limit: 0 }))).toEqual([])
  })

  it('never returns another owner’s chunks, even for the same ids', async () => {
    const mine = scope()
    const theirs = { ...scope(), requestId: mine.requestId }
    const theirDocument = await store(theirs, ['Account SECRET-88421.'])

    expect(await searchLexical(mine, ['SECRET-88421'], options([theirDocument]))).toEqual([])
  })

  it('never returns chunks of another request of the same owner', async () => {
    const mine = scope()
    const otherDocument = await store(scope(mine.ownerId), ['Invoice INV-104.'])

    expect(await searchLexical(mine, ['INV-104'], options([otherDocument]))).toEqual([])
  })

  it('reads only the listed documents of the given index version', async () => {
    const target = scope()
    const listed = await store(target, ['Invoice INV-104.'])
    await store(target, ['Invoice INV-104 again.'])
    const otherVersion = await store(target, ['Invoice INV-104.'], indexVersionFor(`other/${randomUUID()}`, dims, 1))

    const hits = await searchLexical(target, ['INV-104'], options([listed, otherVersion]))

    expect(hits.map((hit) => hit.documentId)).toEqual([listed])
  })

  it('returns nothing for an empty document list', async () => {
    expect(await searchLexical(scope(), ['rent'], options([]))).toEqual([])
  })
})
