import { cosineSimilarity } from 'ai'
import { type SQL, and, desc, eq, gt, inArray, sql } from 'drizzle-orm'

import config from '../../config/ai.js'
import { type DeletionScope, deletions } from '../models/deletion.js'
import { documentChunks } from '../models/document-chunk.js'
import { usageEvents } from '../models/usage-event.js'
import { type Database, db } from '../providers/database.js'

/**
 * The owner and request every chunk query is limited to. Like a tenant
 * global scope, ChunkStore is the only code that reads or writes
 * document_chunks, and it adds both filters to every query.
 */
export interface ChunkScope {
  ownerId: string
  requestId: string
}

export interface ChunkInput {
  position: number
  page: number | null
  content: string
  tokenCount: number
  embedding: number[]
}

export type ReplaceResult = 'replaced' | 'superseded'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * Take a transaction lock on one id. Ingest holds its request and owner
 * locks shared, so ingests run side by side, while a delete of that
 * request or owner takes them exclusive and waits for running ingests.
 */
async function lock(tx: Transaction, id: string, shared = false): Promise<void> {
  if (shared) {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${id}, 0))`)
  } else {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`)
  }
}

function scoped(scope: ChunkScope, documentId: string) {
  return and(
    eq(documentChunks.ownerId, scope.ownerId),
    eq(documentChunks.requestId, scope.requestId),
    eq(documentChunks.documentId, documentId),
  )
}

/**
 * True when the document, its request, or its owner was deleted, or a
 * newer generation of the document is already stored.
 */
async function outdated(
  query: Database | Transaction,
  scope: ChunkScope,
  documentId: string,
  generation: number,
): Promise<boolean> {
  const deleted = await query
    .select({ id: deletions.id })
    .from(deletions)
    .where(inArray(deletions.id, [documentId, scope.requestId, scope.ownerId]))
    .limit(1)

  if (deleted.length > 0) {
    return true
  }

  const newer = await query
    .select({ id: documentChunks.id })
    .from(documentChunks)
    .where(and(scoped(scope, documentId), gt(documentChunks.generation, generation)))
    .limit(1)

  return newer.length > 0
}

/**
 * Whether an ingest for this generation is already pointless: run before
 * the download and the embedding, so a deleted or replaced document
 * costs no provider call. replaceChunks checks again under its lock.
 */
export function isOutdated(scope: ChunkScope, documentId: string, generation: number): Promise<boolean> {
  return outdated(db(), scope, documentId, generation)
}

/**
 * Replace a document's chunks with those of one ingest generation. A lock
 * per document serializes writers, and a newer stored generation wins, so
 * an old job never overwrites a newer result, and a deleted document,
 * request, or owner gets nothing saved. Every vector must have the
 * configured length.
 */
export async function replaceChunks(
  scope: ChunkScope,
  documentId: string,
  generation: number,
  model: string,
  chunks: ChunkInput[],
): Promise<ReplaceResult> {
  const dims = config.embeddingDims

  for (const chunk of chunks) {
    if (chunk.embedding.length !== dims) {
      throw new Error(`Embedding has ${String(chunk.embedding.length)} dimensions, expected ${String(dims)}`)
    }
  }

  return db().transaction(async (tx) => {
    await lock(tx, scope.ownerId, true)
    await lock(tx, scope.requestId, true)
    await lock(tx, documentId)

    if (await outdated(tx, scope, documentId, generation)) {
      return 'superseded'
    }

    await tx.delete(documentChunks).where(scoped(scope, documentId))

    if (chunks.length > 0) {
      await tx.insert(documentChunks).values(
        chunks.map((chunk) => ({
          ...chunk,
          documentId,
          ownerId: scope.ownerId,
          requestId: scope.requestId,
          generation,
          embeddingModel: model,
          embeddingDims: dims,
        })),
      )
    }

    return 'replaced'
  })
}

const deleteColumns = {
  document: documentChunks.documentId,
  request: documentChunks.requestId,
  owner: documentChunks.ownerId,
}

/**
 * Delete every chunk of a document, request, or owner, and remember the
 * id so an ingest still running for it saves nothing. Deleting an owner
 * also deletes their usage events. Safe to repeat.
 */
export async function deleteChunks(scope: DeletionScope, id: string): Promise<void> {
  await db().transaction(async (tx) => {
    await lock(tx, id)

    await tx.insert(deletions).values({ id, scope }).onConflictDoNothing()
    await tx.delete(documentChunks).where(eq(deleteColumns[scope], id))

    if (scope === 'owner') {
      await tx.delete(usageEvents).where(eq(usageEvents.ownerId, id))
    }
  })
}

export interface SearchHit {
  documentId: string
  page: number | null
  position: number
  content: string
  score: number
}

export interface SearchOptions {
  documentIds: string[]
  model: string
  limit: number
  /** Null keeps every chunk, however weak its match. */
  minSimilarity: number | null
  /** Always include the first chunk, which usually says what a file is. */
  includeOpening?: boolean
}

/**
 * pgvector is optional: hosts without it, such as shared hosting, rank in
 * this service instead. Checked on every search, so an administrator can
 * run CREATE EXTENSION at any time without a restart.
 */
async function hasPgvector(): Promise<boolean> {
  const found = await db().select({ found: sql`1` }).from(sql`pg_extension`).where(sql`extname = 'vector'`)

  return found.length > 0
}

const hitColumns = {
  documentId: documentChunks.documentId,
  page: documentChunks.page,
  position: documentChunks.position,
  content: documentChunks.content,
}

/** Equal scores go oldest document first, then in document order. */
const tieOrder = [documentChunks.createdAt, documentChunks.documentId, documentChunks.position]

/** The best matches first. */
async function rankInDatabase(where: SQL | undefined, vectors: number[][], limit: number): Promise<SearchHit[]> {
  const distances = vectors.map((vector) => sql`${documentChunks.embedding}::vector <=> ${JSON.stringify(vector)}::vector`)
  // The distance to an all-zero vector is NaN; score it 0, like cosineSimilarity.
  const score = sql<number>`1 - coalesce(nullif(least(${sql.join(distances, sql`, `)}), 'NaN'), 1)`.mapWith(Number).as('score')

  return db()
    .select({ ...hitColumns, score })
    .from(documentChunks)
    .where(where)
    .orderBy(desc(score), ...tieOrder)
    .limit(limit)
}

/** The same ranking without pgvector: reads every matching chunk. */
async function rankInService(where: SQL | undefined, vectors: number[][]): Promise<SearchHit[]> {
  const rows = await db()
    .select({ ...hitColumns, embedding: documentChunks.embedding })
    .from(documentChunks)
    .where(where)
    .orderBy(...tieOrder)

  return rows
    .map(({ embedding, ...row }) => ({ ...row, score: Math.max(...vectors.map((vector) => cosineSimilarity(vector, embedding))) }))
    .sort((a, b) => b.score - a.score)
}

/**
 * Rank one request's chunks by cosine similarity to the question vectors;
 * a chunk scores by its closest one.
 * Only the given documents (the API's ready list) and chunks from the
 * current embedding model are read; hits below the floor, if any, are dropped.
 */
export async function searchChunks(scope: ChunkScope, vectors: number[][], options: SearchOptions): Promise<SearchHit[]> {
  const dims = vectors[0]?.length

  if (dims === undefined || options.documentIds.length === 0 || options.limit < 1) {
    return []
  }

  const where = and(
    eq(documentChunks.ownerId, scope.ownerId),
    eq(documentChunks.requestId, scope.requestId),
    inArray(documentChunks.documentId, options.documentIds),
    eq(documentChunks.embeddingModel, options.model),
    eq(documentChunks.embeddingDims, dims),
  )

  const { limit, minSimilarity } = options
  let ranked: SearchHit[]
  let opening: SearchHit | undefined

  if (await hasPgvector()) {
    ranked = await rankInDatabase(where, vectors, limit)
    opening = ranked.find((hit) => hit.position === 1)

    if (options.includeOpening && opening === undefined) {
      opening = (await rankInDatabase(and(where, eq(documentChunks.position, 1)), vectors, 1))[0]
    }
  } else {
    ranked = await rankInService(where, vectors)
    opening = ranked.find((hit) => hit.position === 1)
  }

  const hits = ranked.filter((hit) => minSimilarity === null || hit.score >= minSimilarity).slice(0, limit)

  return !options.includeOpening || opening === undefined || hits.includes(opening) ? hits : [...hits.slice(0, limit - 1), opening]
}
