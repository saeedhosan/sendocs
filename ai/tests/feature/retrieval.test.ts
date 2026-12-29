import { randomUUID } from 'node:crypto'

import { cosineSimilarity } from 'ai'
import { MockEmbeddingModelV4 } from 'ai/test'
import { sql } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import config from '../../config/ai.js'
import { models, useModels } from '../../app/providers/ai.js'
import { db } from '../../app/providers/database.js'
import { type ChunkScope, replaceChunks, searchChunks } from '../../app/services/chunk-store.js'
import { retrieve } from '../../app/services/retriever.js'
import { ApiError } from '../../app/support/errors.js'
import { indexVersionFor } from '../../app/support/index-version.js'

vi.mock('ai', async (original) => {
  const ai = await original<typeof import('ai')>()

  return { ...ai, cosineSimilarity: vi.fn(ai.cosineSimilarity) }
})

const dims = 1536
const model = 'mock/mock-embedding'
const version = indexVersionFor(model, dims, 1)

/** A unit vector whose cosine similarity to the question vector is `score`. */
function vector(score: number): number[] {
  const values = Array.from({ length: dims }, () => 0)
  values[0] = score
  values[1] = Math.sqrt(1 - score * score)

  return values
}

const question = vector(1)

function useEmbeddings(fail = false): MockEmbeddingModelV4 {
  const embedding = new MockEmbeddingModelV4({
    modelId: 'mock-embedding',
    doEmbed: ({ values }) =>
      fail
        ? Promise.reject(new Error('provider down'))
        : Promise.resolve({ embeddings: values.map(() => question), warnings: [] }),
  })

  useModels({ ...models(), embedding, embeddingModelName: model })

  return embedding
}

function scope(ownerId: string = randomUUID()): ChunkScope {
  return { ownerId, requestId: randomUUID() }
}

/** Store one document whose chunks have the given scores, in order. */
async function store(target: ChunkScope, scores: number[], into = version): Promise<string> {
  const documentId = randomUUID()

  await replaceChunks(
    target,
    documentId,
    1,
    into,
    scores.map((score, index) => ({
      position: index + 1,
      page: index + 1,
      content: `Score ${String(score)}`,
      tokenCount: 2,
      embedding: vector(score),
    })),
  )

  return documentId
}

/** Store one document with one chunk per text and score, in order. */
async function storeTexts(target: ChunkScope, chunks: [content: string, score: number][]): Promise<string> {
  const documentId = randomUUID()

  await replaceChunks(
    target,
    documentId,
    1,
    version,
    chunks.map(([content, score], index) => ({ position: index + 1, page: index + 1, content, tokenCount: 2, embedding: vector(score) })),
  )

  return documentId
}

const options = (documentIds: string[], overrides: Partial<{ limit: number; minSimilarity: number }> = {}) => ({
  documentIds,
  indexVersion: version.id,
  limit: 8,
  minSimilarity: 0.3,
  ...overrides,
})

// The same contract with and without the optional extension.
describe.each([
  { name: 'without pgvector', pgvector: false },
  { name: 'with pgvector', pgvector: true },
])('$name', ({ pgvector }) => {
  beforeAll(async () => {
    if (pgvector) await db().execute(sql`create extension vector`)
  })

  beforeEach(() => {
    vi.mocked(cosineSimilarity).mockClear()
  })

  describe('searchChunks', () => {
    it('ranks hits by similarity, best first, and keeps the top 8', async () => {
      const target = scope()
      const documentId = await store(target, [0.4, 0.9, 0.5, 0.95, 0.6, 0.7, 0.8, 0.85, 0.65, 0.75])

      const hits = await searchChunks(target, [question], options([documentId]))

      expect(hits.map((hit) => hit.score.toFixed(2))).toEqual(['0.95', '0.90', '0.85', '0.80', '0.75', '0.70', '0.65', '0.60'])
      expect(hits[0]).toMatchObject({ documentId, page: 4, position: 4, content: 'Score 0.95' })
    })

    it('drops hits below the similarity floor', async () => {
      const target = scope()
      const documentId = await store(target, [0.1, 0.29, 0.3, 0.8])

      const hits = await searchChunks(target, [question], options([documentId]))

      expect(hits.map((hit) => hit.content)).toEqual(['Score 0.8', 'Score 0.3'])
    })

    it('finds nothing when every hit is below the floor', async () => {
      const target = scope()
      const documentId = await store(target, [0.05, 0.1, 0.2])

      expect(await searchChunks(target, [question], options([documentId]))).toEqual([])
    })

    it('never returns another owner’s chunks, even for the same ids', async () => {
      const mine = scope()
      const theirs = { ...scope(), requestId: mine.requestId }
      const theirDocument = await store(theirs, [0.99])

      expect(await searchChunks(mine, [question], options([theirDocument]))).toEqual([])
    })

    it('never returns chunks of another request of the same owner', async () => {
      const mine = scope()
      const otherDocument = await store(scope(mine.ownerId), [0.99])

      expect(await searchChunks(mine, [question], options([otherDocument]))).toEqual([])
    })

    it('reads only the documents the API listed as ready', async () => {
      const target = scope()
      const listed = await store(target, [0.6])
      await store(target, [0.99])

      const hits = await searchChunks(target, [question], options([listed]))

      expect(hits.map((hit) => hit.documentId)).toEqual([listed])
    })

    it('skips chunks made by another embedding model', async () => {
      const target = scope()
      const old = await store(target, [0.99], indexVersionFor(`other/${randomUUID()}`, dims, 1))

      expect(await searchChunks(target, [question], options([old]))).toEqual([])
    })

    it('never mixes index versions of the same model', async () => {
      const target = scope()
      const documentId = await store(target, [0.5])

      // The same document, re-chunked by a newer preprocessing version.
      await replaceChunks(target, documentId, 1, indexVersionFor(model, dims, pgvector ? 3 : 2), [
        { position: 1, page: 1, content: 'Rechunked', tokenCount: 1, embedding: vector(0.99) },
      ])

      const hits = await searchChunks(target, [question], options([documentId]))

      expect(hits.map((hit) => hit.content)).toEqual(['Score 0.5'])
    })

    it('ranks in the database only when pgvector is on', async () => {
      const target = scope()
      const documentId = await store(target, [0.8, 0.9])

      await searchChunks(target, [question], options([documentId]))

      expect(vi.mocked(cosineSimilarity).mock.calls).toHaveLength(pgvector ? 0 : 2)
    })

    it('breaks ties by oldest document, then position', async () => {
      const target = scope()
      const documentIds = [await store(target, [0.8, 0.8]), await store(target, [0.8, 0.8])]

      const hits = await searchChunks(target, [question], options(documentIds.toReversed(), { limit: 3 }))

      const [first, second] = documentIds
      expect(hits.map((hit) => [hit.documentId, hit.position])).toEqual([[first, 1], [first, 2], [second, 1]])
    })

    it('scores an all-zero vector 0', async () => {
      const target = scope()
      const documentId = await store(target, [0.8])
      const zero = question.map(() => 0)

      expect(await searchChunks(target, [zero], options([documentId], { minSimilarity: 0 }))).toMatchObject([{ score: 0 }])
      expect(await searchChunks(target, [zero], options([documentId]))).toEqual([])
    })

    it('returns nothing for an empty document list', async () => {
      expect(await searchChunks(scope(), [question], options([]))).toEqual([])
    })
  })

  describe('retrieve', () => {
    const defaults = { ...config.retrieval }

    afterEach(() => {
      useModels()
      Object.assign(config.retrieval, defaults)
    })
    it('applies the 0.70 floor when several files are searched', async () => {
      const embedding = useEmbeddings()
      const target = scope()
      const documentIds = [await store(target, [0.5, 0.9]), await store(target, [0.6, 0.75])]

      const hits = await retrieve({ ...target, documentIds, question: 'When is rent due?' })

      expect(embedding.doEmbedCalls.flatMap((call) => call.values)).toEqual(['When is rent due?'])
      expect(hits.map((hit) => hit.content)).toEqual(['Score 0.9', 'Score 0.75'])
    })

    it('also searches a follow-up together with the questions before it', async () => {
      const embedding = useEmbeddings()
      const target = scope()
      const documentIds = [await store(target, [0.9])]
      const turn = (question: string) => ({ question, answer: 'An earlier answer.' })

      await retrieve({ ...target, documentIds, question: 'And in May?', history: [turn('Old?'), turn('Rent in June?'), turn('Is it late?')] })

      expect(embedding.doEmbedCalls.flatMap((call) => call.values)).toEqual(['And in May?', 'Rent in June?\nIs it late?\nAnd in May?'])
    })

    it('scores a chunk by its closest question vector', async () => {
      const target = scope()
      const documentId = await store(target, [0.9])
      const unrelated = question.map((_, index) => (index === 5 ? 1 : 0))

      const hits = await searchChunks(target, [unrelated, question], options([documentId]))

      expect(hits[0]?.score).toBeCloseTo(0.9)
    })

    it('keeps weak matches when one file is searched', async () => {
      useEmbeddings()
      const target = scope()
      const documentId = await store(target, [0.2, 0.5])

      const hits = await retrieve({ ...target, documentIds: [documentId], question: 'What is this file?' })

      expect(hits.map((hit) => hit.content)).toEqual(['Score 0.5', 'Score 0.2'])
    })

    it('always includes the opening of one long file, within the limit', async () => {
      useEmbeddings()
      const target = scope()
      const documentId = await store(target, [0.1, 0.9, 0.8, 0.85, 0.7, 0.75, 0.6, 0.65, 0.5, 0.55])

      const hits = await retrieve({ ...target, documentIds: [documentId], question: 'What is this file?' })

      expect(hits).toHaveLength(8)
      expect(hits.at(-1)).toMatchObject({ position: 1, content: 'Score 0.1' })
    })

    it('finds an exact identifier below the similarity floor by its words', async () => {
      useEmbeddings()
      const target = scope()
      const documentIds = [
        await storeTexts(target, [['Invoice INV-104. Total due: $1,250.', 0.9]]),
        await storeTexts(target, [['Invoice INV-105. Total due: $980.', 0.6]]),
        await storeTexts(target, [['Payment is due within 30 days.', 0.5]]),
      ]
      const question = 'What is the total of INV-105?'

      expect((await retrieve({ ...target, documentIds, question })).map((hit) => hit.content)).toEqual([
        'Invoice INV-105. Total due: $980.',
        'Invoice INV-104. Total due: $1,250.',
      ])

      config.retrieval.mode = 'vector'

      expect((await retrieve({ ...target, documentIds, question })).map((hit) => hit.content)).toEqual(['Invoice INV-104. Total due: $1,250.'])
    })

    it('ranks the exact identifier above a closer near miss', async () => {
      useEmbeddings()
      const target = scope()
      const documentIds = [
        await storeTexts(target, [['Invoice INV-104 was paid in full.', 0.95]]),
        await storeTexts(target, [['Invoice INV-105 was paid in full.', 0.75]]),
        await storeTexts(target, [['Invoice INV-106 was paid in full.', 0.9]]),
      ]

      const hits = await retrieve({ ...target, documentIds, question: 'Was INV-105 paid?' })

      expect(hits[0]?.content).toBe('Invoice INV-105 was paid in full.')
    })

    it('ranks the exact identifier first in one long file', async () => {
      useEmbeddings()
      const target = scope()
      const documentId = await storeTexts(target, [
        ['Statement for March.', 0.5],
        ['Order ORD-2207 shipped on 2026-03-02.', 0.6],
        ['Order ORD-2208 shipped on 2026-03-15.', 0.4],
        ['Order ORD-2209 shipped on 2026-03-20.', 0.9],
      ])

      const hits = await retrieve({ ...target, documentIds: [documentId], question: 'When did ORD-2208 ship?' })

      expect(hits[0]?.content).toBe('Order ORD-2208 shipped on 2026-03-15.')
    })

    it('keeps an exact identifier even below the word-match floor', async () => {
      useEmbeddings()
      const target = scope()
      const documentIds = [await storeTexts(target, [['Ref INV-105.', 0.2]]), await store(target, [0.1])]

      const hits = await retrieve({ ...target, documentIds, question: 'What were the delivery terms and the total for INV-105?' })

      expect(hits.map((hit) => hit.content)).toEqual(['Ref INV-105.'])
    })

    it('puts a chunk both searches found first', async () => {
      useEmbeddings()
      const target = scope()
      const documentIds = [
        await storeTexts(target, [['Rent is due on the first day of each month.', 0.8]]),
        await storeTexts(target, [['The lease begins on January 1.', 0.85]]),
      ]

      const hits = await retrieve({ ...target, documentIds, question: 'When is rent due?' })

      expect(hits.map((hit) => hit.content)).toEqual(['Rent is due on the first day of each month.', 'The lease begins on January 1.'])
      expect(hits[0]?.score).toBeCloseTo(1 / 62 + 1 / 61)
    })

    it('drops a word match holding too few of the question’s words across files', async () => {
      useEmbeddings()
      const target = scope()
      const documentIds = [await storeTexts(target, [['Tenant name: Alex. Monthly rent: $900.', 0.3]]), await store(target, [0.2])]

      expect(await retrieve({ ...target, documentIds, question: 'What is the tenant’s passport number?' })).toEqual([])

      config.retrieval.minLexicalMatch = 0.3

      expect(await retrieve({ ...target, documentIds, question: 'What is the tenant’s passport number?' })).toHaveLength(1)
    })

    it('keeps the opening of one file when word matches fill the limit', async () => {
      useEmbeddings()
      const target = scope()
      const later = Array.from({ length: 10 }, (_, index): [string, number] => [`Rent for month ${String(index + 1)}.`, 0.5])
      const documentId = await storeTexts(target, [['Lease summary.', 0.1], ...later])

      const hits = await retrieve({ ...target, documentIds: [documentId], question: 'What is the rent?' })

      expect(hits).toHaveLength(8)
      expect(hits.at(-1)).toMatchObject({ position: 1, content: 'Lease summary.' })
    })

    it('adds no opening chunk to one file when the vector weight is 0', async () => {
      useEmbeddings()
      const target = scope()
      const later = Array.from({ length: 10 }, (_, index): [string, number] => [`Rent for month ${String(index + 1)}.`, 0.5])
      const documentId = await storeTexts(target, [['Lease summary.', 0.9], ...later])
      config.retrieval.vectorWeight = 0

      const hits = await retrieve({ ...target, documentIds: [documentId], question: 'What is the rent?' })

      expect(hits).toHaveLength(8)
      expect(hits.every((hit) => hit.content.startsWith('Rent for month'))).toBe(true)
    })

    it('skips the word search when its weight is 0', async () => {
      useEmbeddings()
      const target = scope()
      const documentIds = [
        await storeTexts(target, [['Invoice INV-104.', 0.9]]),
        await storeTexts(target, [['Invoice INV-105.', 0.6]]),
      ]
      config.retrieval.lexicalWeight = 0

      const hits = await retrieve({ ...target, documentIds, question: 'INV-105?' })

      expect(hits.map((hit) => hit.content)).toEqual(['Invoice INV-104.'])
      expect(hits[0]?.score).toBeCloseTo(0.9)
    })

    it('makes no provider call when no document is ready', async () => {
      const embedding = useEmbeddings()

      expect(await retrieve({ ...scope(), documentIds: [], question: 'Anything?' })).toEqual([])
      expect(embedding.doEmbedCalls).toHaveLength(0)
    })

    it('answers 503 when the embedding provider fails', async () => {
      useEmbeddings(true)
      const target = scope()
      const documentId = await store(target, [0.9])

      const result = retrieve({ ...target, documentIds: [documentId], question: 'Anything?' })

      await expect(result).rejects.toBeInstanceOf(ApiError)
      await expect(result).rejects.toMatchObject({ code: 'ai_unavailable', status: 503 })
    })
  })
})
