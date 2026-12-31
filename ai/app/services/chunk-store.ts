import { cosineSimilarity } from 'ai'
import { type SQL, and, asc, between, count, desc, eq, gt, gte, inArray, isNull, ne, not, notExists, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import { type DeletionScope, deletions } from '../models/deletion.js'
import { documentChunks } from '../models/document-chunk.js'
import { indexVersions } from '../models/index-version.js'
import { indexedDocuments } from '../models/indexed-document.js'
import { ingestions } from '../models/ingestion.js'
import { usageEvents } from '../models/usage-event.js'
import { type Database, db } from '../providers/database.js'
import { decryptText, encryptText, searchToken } from '../support/encryption.js'
import { ApiError } from '../support/errors.js'
import { type IndexVersion, embeddingModelName } from '../support/index-version.js'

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

/** A chunk's text and place, without its vector. */
export type ChunkText = Omit<ChunkInput, 'embedding'>

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * The lock every write to an index holds shared and a switch of the
 * active index takes exclusive, so no write lands in a version while it
 * is retired.
 */
export const INDEX_LOCK = 'ai_index_versions'

/**
 * Take a transaction lock on one id. Ingest holds its request and owner
 * locks shared, so ingests run side by side, while a delete of that
 * request or owner takes them exclusive and waits for running ingests.
 */
export async function lock(tx: Transaction, id: string, shared = false): Promise<void> {
  if (shared) {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${id}, 0))`)
  } else {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`)
  }
}

/**
 * What a document's encrypted text is bound to: its owner and document, so a
 * value moved to another owner's or document's row cannot be read.
 */
export function textContext(ownerId: string, documentId: string): string {
  return `${ownerId}\0${documentId}`
}

/** A hit or row with its text decrypted. */
function readable<T extends { content: string; documentId: string }>(ownerId: string, row: T): T {
  return { ...row, content: decryptText(row.content, textContext(ownerId, row.documentId)) }
}

function scoped(scope: ChunkScope, documentId: string, version: string) {
  return and(
    eq(documentChunks.ownerId, scope.ownerId),
    eq(documentChunks.requestId, scope.requestId),
    eq(documentChunks.documentId, documentId),
    eq(documentChunks.indexVersion, version),
  )
}

function indexedScope(scope: ChunkScope, documentId: string) {
  return and(
    eq(indexedDocuments.ownerId, scope.ownerId),
    eq(indexedDocuments.requestId, scope.requestId),
    eq(indexedDocuments.documentId, documentId),
  )
}

/**
 * True when the document, its request, or its owner was deleted, or a
 * newer generation of the document is already stored in any index.
 */
export async function outdated(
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
    .select({ generation: indexedDocuments.generation })
    .from(indexedDocuments)
    .where(and(indexedScope(scope, documentId), gt(indexedDocuments.generation, generation)))
    .limit(1)

  return newer.length > 0
}

/**
 * Whether an ingest for this generation is already pointless: run before
 * reading the file and the embedding, so a deleted or replaced document
 * costs no provider call. replaceChunks checks again under its lock.
 */
export function isOutdated(scope: ChunkScope, documentId: string, generation: number): Promise<boolean> {
  return outdated(db(), scope, documentId, generation)
}

/**
 * The generation, chunk count, and file checksum of a document in one
 * index version, if it is stored there.
 */
export async function indexedCopy(
  scope: ChunkScope,
  documentId: string,
  version: string,
): Promise<{ generation: number; chunks: number; checksum: string | null } | undefined> {
  const [row] = await db()
    .select({ generation: indexedDocuments.generation, chunks: indexedDocuments.chunks, checksum: indexedDocuments.checksum })
    .from(indexedDocuments)
    .where(and(indexedScope(scope, documentId), eq(indexedDocuments.indexVersion, version)))

  return row
}

/**
 * The chunk texts of a document's file, from another index version made
 * with the same preprocessing, so a re-embed stores them without the file.
 * Only a copy made from the same file, by its checksum, is used. Undefined
 * when no such copy is stored; the API then sends the file.
 */
export async function storedTexts(
  scope: ChunkScope,
  documentId: string,
  checksum: string,
  target: IndexVersion,
): Promise<ChunkText[] | undefined> {
  const [source] = await db()
    .select({ version: indexedDocuments.indexVersion, generation: indexedDocuments.generation })
    .from(indexedDocuments)
    .innerJoin(indexVersions, eq(indexVersions.id, indexedDocuments.indexVersion))
    .where(
      and(
        indexedScope(scope, documentId),
        ne(indexedDocuments.indexVersion, target.id),
        eq(indexedDocuments.checksum, checksum),
        gt(indexedDocuments.chunks, 0),
        eq(indexVersions.preprocessing, target.preprocessing),
      ),
    )
    .orderBy(asc(indexedDocuments.indexVersion))
    .limit(1)

  if (source === undefined) {
    return undefined
  }

  const rows = await db()
    .select({
      position: documentChunks.position,
      page: documentChunks.page,
      content: documentChunks.content,
      tokenCount: documentChunks.tokenCount,
    })
    .from(documentChunks)
    .where(and(scoped(scope, documentId, source.version), eq(documentChunks.generation, source.generation)))
    .orderBy(asc(documentChunks.position))

  return rows.map((row) => ({ ...row, content: decryptText(row.content, textContext(scope.ownerId, documentId)) }))
}

/**
 * The chunk texts of a document in one index version, from one position to
 * another, and how many chunks it has. One query checks the file's checksum
 * and reads the text, so text of another file is never returned. Empty when
 * that file's text is not stored.
 */
export async function textsBetween(
  scope: ChunkScope,
  documentId: string,
  checksum: string,
  version: string,
  first: number,
  last: number,
): Promise<{ position: number; page: number | null; content: string; total: number }[]> {
  const rows = await db()
    .select({
      documentId: documentChunks.documentId,
      position: documentChunks.position,
      page: documentChunks.page,
      content: documentChunks.content,
      total: indexedDocuments.chunks,
    })
    .from(documentChunks)
    .innerJoin(
      indexedDocuments,
      and(
        eq(indexedDocuments.indexVersion, documentChunks.indexVersion),
        eq(indexedDocuments.documentId, documentChunks.documentId),
        eq(indexedDocuments.generation, documentChunks.generation),
      ),
    )
    .where(and(scoped(scope, documentId, version), eq(indexedDocuments.checksum, checksum), between(documentChunks.position, first, last)))
    .orderBy(asc(documentChunks.position))

  return rows.map((row) => readable(scope.ownerId, row))
}

/**
 * The words of each text, parsed by the ai_search_vector function: stop
 * words such as "what" and "the" are dropped and the rest stemmed, while
 * values such as INV-105, 2026-03-15, and 1,250 stay whole, so only the
 * same value matches. Chunks and questions are parsed the same way. The
 * text is only parsed by the query, never stored.
 */
async function textWords(query: Database | Transaction, texts: string[]): Promise<string[][]> {
  if (texts.length === 0) {
    return []
  }

  const rows = await query
    .select({ words: sql<string[]>`tsvector_to_array(ai_search_vector(text))` })
    .from(
      sql`unnest(array[${sql.join(
        texts.map((text) => sql`${text}`),
        sql`, `,
      )}]::text[]) with ordinality as texts(text, n)`,
    )
    .orderBy(sql`n`)

  return rows.map((row) => row.words)
}

/**
 * The stored search_vector of each text: its words as keyed hashes for one
 * owner (searchToken), so the column holds no readable word, with the
 * positions PostgreSQL gave them, so ranking still counts how often and
 * where a word appears. Hashes are hex, so they need no quoting beyond the
 * tsvector quotes.
 */
async function searchVectors(query: Database | Transaction, ownerId: string, texts: string[]): Promise<string[]> {
  if (texts.length === 0) {
    return []
  }

  const rows = await query
    .select({
      words: sql<string[] | null>`(select array_agg(lexeme order by lexeme) from unnest(ai_search_vector(text)))`,
      positions: sql<(string | null)[] | null>`(select array_agg(array_to_string(positions, ',') order by lexeme) from unnest(ai_search_vector(text)))`,
    })
    .from(
      sql`unnest(array[${sql.join(
        texts.map((text) => sql`${text}`),
        sql`, `,
      )}]::text[]) with ordinality as texts(text, n)`,
    )
    .orderBy(sql`n`)

  return rows.map(({ words, positions }) =>
    (words ?? [])
      .map((word, index) => {
        const at = positions?.[index]

        return `'${searchToken(ownerId, word)}'${at === null || at === undefined || at === '' ? '' : `:${at}`}`
      })
      .join(' '),
  )
}

/** A retired index version takes no more writes. */
async function refuseRetired(tx: Transaction, version: IndexVersion): Promise<void> {
  const [stored] = await tx.select({ state: indexVersions.state }).from(indexVersions).where(eq(indexVersions.id, version.id))

  if (stored?.state === 'retired') {
    throw new ApiError('index_retired', 'This index version is retired.', 409)
  }
}

/**
 * Give a stored copy of the same file a newer ingest generation, so a
 * repeated ingest keeps its chunks instead of reading and embedding the
 * file again. Under the same locks and checks as replaceChunks.
 */
export async function keepChunks(scope: ChunkScope, documentId: string, generation: number, version: IndexVersion): Promise<ReplaceResult> {
  return db().transaction(async (tx) => {
    await lock(tx, INDEX_LOCK, true)
    await lock(tx, scope.ownerId, true)
    await lock(tx, scope.requestId, true)
    await lock(tx, documentId)

    await refuseRetired(tx, version)

    if (await outdated(tx, scope, documentId, generation)) {
      return 'superseded'
    }

    await tx.update(documentChunks).set({ generation }).where(scoped(scope, documentId, version.id))
    await tx
      .update(indexedDocuments)
      .set({ generation, updatedAt: new Date() })
      .where(and(indexedScope(scope, documentId), eq(indexedDocuments.indexVersion, version.id)))

    return 'replaced'
  })
}

/**
 * Replace a document's chunks in one index version with those of one
 * ingest generation. A lock per document serializes writers, and a newer
 * stored generation wins, so an old job never overwrites a newer result,
 * and a deleted document, request, or owner gets nothing saved. Other
 * versions keep their copy. A version is registered as "building" on its
 * first write; a retired one is refused. Every vector must have the
 * version's length. The checksum of the file is kept with the copy, so a
 * later re-embed can reuse its texts.
 */
export async function replaceChunks(
  scope: ChunkScope,
  documentId: string,
  generation: number,
  version: IndexVersion,
  chunks: ChunkInput[],
  checksum: string | null = null,
): Promise<ReplaceResult> {
  const { dims } = version

  for (const chunk of chunks) {
    if (chunk.embedding.length !== dims) {
      throw new Error(`Embedding has ${String(chunk.embedding.length)} dimensions, expected ${String(dims)}`)
    }
  }

  const vectors = await searchVectors(db(), scope.ownerId, chunks.map((chunk) => chunk.content))

  return db().transaction(async (tx) => {
    await lock(tx, INDEX_LOCK, true)
    await lock(tx, scope.ownerId, true)
    await lock(tx, scope.requestId, true)
    await lock(tx, documentId)

    await tx
      .insert(indexVersions)
      .values({
        id: version.id,
        provider: version.provider,
        model: version.model,
        dims: version.dims,
        preprocessing: version.preprocessing,
        state: 'building',
      })
      .onConflictDoNothing()

    await refuseRetired(tx, version)

    if (await outdated(tx, scope, documentId, generation)) {
      return 'superseded'
    }

    await tx.delete(documentChunks).where(scoped(scope, documentId, version.id))

    if (chunks.length > 0) {
      await tx.insert(documentChunks).values(
        chunks.map((chunk, index) => ({
          ...chunk,
          content: encryptText(chunk.content, textContext(scope.ownerId, documentId)),
          searchVector: vectors[index] ?? '',
          documentId,
          ownerId: scope.ownerId,
          requestId: scope.requestId,
          generation,
          embeddingModel: embeddingModelName(version),
          embeddingDims: dims,
          indexVersion: version.id,
        })),
      )
    }

    await tx
      .insert(indexedDocuments)
      .values({ indexVersion: version.id, documentId, ownerId: scope.ownerId, requestId: scope.requestId, generation, checksum, chunks: chunks.length })
      .onConflictDoUpdate({
        target: [indexedDocuments.indexVersion, indexedDocuments.documentId],
        set: { generation, checksum, chunks: chunks.length, updatedAt: new Date() },
      })

    return 'replaced'
  })
}

const deleteColumns = {
  document: documentChunks.documentId,
  request: documentChunks.requestId,
  owner: documentChunks.ownerId,
}

const deleteIndexedColumns = {
  document: indexedDocuments.documentId,
  request: indexedDocuments.requestId,
  owner: indexedDocuments.ownerId,
}

const deleteIngestionColumns = {
  document: ingestions.documentId,
  request: ingestions.requestId,
  owner: ingestions.ownerId,
}

/**
 * Delete every chunk of a document, request, or owner in every index
 * version, and remember the id so an ingest still running for it saves
 * nothing. Deleting an owner also deletes their usage events. Safe to
 * repeat.
 */
export async function deleteChunks(scope: DeletionScope, id: string): Promise<void> {
  await db().transaction(async (tx) => {
    await lock(tx, id)

    await tx.insert(deletions).values({ id, scope }).onConflictDoNothing()
    await tx.delete(documentChunks).where(eq(deleteColumns[scope], id))
    await tx.delete(indexedDocuments).where(eq(deleteIndexedColumns[scope], id))
    await tx.delete(ingestions).where(eq(deleteIngestionColumns[scope], id))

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
  /** The index version to read, normally the active one. */
  indexVersion: string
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
 * Only the given documents (the API's ready list) and chunks of one index
 * version, with the question's vector length, are read; hits below the
 * floor, if any, are dropped.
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
    eq(documentChunks.indexVersion, options.indexVersion),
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
  const kept = !options.includeOpening || opening === undefined || hits.includes(opening) ? hits : [...hits.slice(0, limit - 1), opening]

  return kept.map((hit) => readable(scope.ownerId, hit))
}

/** A full-text hit, with how many of the question's exact values it holds. */
export interface LexicalHit extends SearchHit {
  /** Values with a digit, such as INV-105, 2026-03-15, or 1,250. */
  identifiers: number
}

/** A question word that is an exact value: it holds a digit, like INV-105. */
function isIdentifier(word: string): boolean {
  return /\d/.test(word)
}

export interface LexicalOptions {
  documentIds: string[]
  /** The index version to read, normally the active one. */
  indexVersion: string
  limit: number
  /** The share of a question's words a chunk must hold; null keeps any match. */
  minMatch: number | null
}

/** One word as tsquery input: quoted, so it is matched as it is. */
function quoted(word: string): string {
  return `'${word.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`
}

/**
 * Rank one request's chunks by the words they share with the questions,
 * with PostgreSQL full-text search, so an invoice number, a date, a name,
 * or an amount is found even when its embedding is not close. The score is
 * the share of one question's words that a chunk holds, the best over all
 * question texts. A chunk holding more of the question's exact values, such
 * as INV-105, ranks first and passes the minMatch floor; then equal shares
 * go by full-text rank, then oldest document first, then in document order. The same scope, ready documents, and index
 * version as searchChunks are enforced in the query. A question with no
 * searchable word, such as "what is it?", finds nothing.
 */
export async function searchLexical(scope: ChunkScope, texts: string[], options: LexicalOptions): Promise<LexicalHit[]> {
  const searchable = texts.filter((text) => text.trim() !== '')

  if (searchable.length === 0 || options.documentIds.length === 0 || options.limit < 1) {
    return []
  }

  const questions = (await textWords(db(), searchable)).filter((words) => words.length > 0)

  if (questions.length === 0) {
    return []
  }

  // Stored words are keyed hashes, so the question's words are hashed the same way.
  const token = (word: string) => searchToken(scope.ownerId, word)
  const vector = documentChunks.searchVector
  // A word is a lookup in the chunk's sorted vector.
  const holds = (word: string) => sql`(${vector} @@ ${quoted(token(word))}::tsquery)::int`
  const anyQuestion = sql`${[...new Set(questions.flat())].map((word) => quoted(token(word))).join(' | ')}::tsquery`
  const shares = questions.map((words) => sql`(${sql.join(words.map(holds), sql` + `)})::float8 / ${words.length}`)
  const match = sql<number>`greatest(${sql.join(shares, sql`, `)})`
  const identifierWords = [...new Set(questions.flat())].filter(isIdentifier)
  const identifiers = identifierWords.length === 0 ? sql<number>`0` : sql<number>`(${sql.join(identifierWords.map(holds), sql` + `)})`

  const ranked = db()
    .select({
      ...hitColumns,
      createdAt: documentChunks.createdAt,
      score: match.mapWith(Number).as('score'),
      identifiers: identifiers.mapWith(Number).as('identifiers'),
      rank: sql<number>`ts_rank(${vector}, ${anyQuestion})`.mapWith(Number).as('rank'),
    })
    .from(documentChunks)
    .where(
      and(
        eq(documentChunks.ownerId, scope.ownerId),
        eq(documentChunks.requestId, scope.requestId),
        inArray(documentChunks.documentId, options.documentIds),
        eq(documentChunks.indexVersion, options.indexVersion),
        sql`${vector} @@ ${anyQuestion}`,
      ),
    )
    .as('ranked')

  const rows = await db()
    .select({
      documentId: ranked.documentId,
      page: ranked.page,
      position: ranked.position,
      content: ranked.content,
      score: ranked.score,
      identifiers: ranked.identifiers,
    })
    .from(ranked)
    .where(
      options.minMatch === null
        ? gt(ranked.score, 0)
        : and(gt(ranked.score, 0), or(gte(ranked.score, options.minMatch), gt(ranked.identifiers, 0))),
    )
    .orderBy(desc(ranked.identifiers), desc(ranked.score), desc(ranked.rank), asc(ranked.createdAt), asc(ranked.documentId), asc(ranked.position))
    .limit(options.limit)

  return rows.map((row) => readable(scope.ownerId, row))
}

/**
 * Not deleted: no row in ai_deletions for the document, request, or owner.
 */
function notDeleted() {
  return notExists(
    db()
      .select({ id: deletions.id })
      .from(deletions)
      .where(
        or(
          eq(deletions.id, indexedDocuments.documentId),
          eq(deletions.id, indexedDocuments.requestId),
          eq(deletions.id, indexedDocuments.ownerId),
        ),
      ),
  )
}

/**
 * How many documents with chunks in one version, not deleted, are missing
 * from another or stored there at an older generation. Zero means the
 * other version covers everything the first one can answer from.
 */
export async function countMissing(query: Database | Transaction, from: string, to: string): Promise<number> {
  const target = alias(indexedDocuments, 'target')

  const [row] = await query
    .select({ missing: count() })
    .from(indexedDocuments)
    .where(
      and(
        eq(indexedDocuments.indexVersion, from),
        gt(indexedDocuments.chunks, 0),
        notDeleted(),
        notExists(
          query
            .select({ documentId: target.documentId })
            .from(target)
            .where(
              and(
                eq(target.indexVersion, to),
                eq(target.documentId, indexedDocuments.documentId),
                gte(target.generation, indexedDocuments.generation),
              ),
            ),
        ),
      ),
    )

  return row?.missing ?? 0
}

/** Which of these documents one index version does not hold. */
export async function missingDocuments(version: string, documentIds: string[]): Promise<string[]> {
  if (documentIds.length === 0) {
    return []
  }

  const rows = await db()
    .select({ documentId: indexedDocuments.documentId })
    .from(indexedDocuments)
    .where(and(eq(indexedDocuments.indexVersion, version), inArray(indexedDocuments.documentId, documentIds)))
  const stored = new Set(rows.map((row) => row.documentId))

  return documentIds.filter((id) => !stored.has(id))
}

/** How many documents with chunks one index version holds, not deleted. */
export async function countIndexed(version: string): Promise<number> {
  const [row] = await db()
    .select({ documents: count() })
    .from(indexedDocuments)
    .where(and(eq(indexedDocuments.indexVersion, version), gt(indexedDocuments.chunks, 0), notDeleted()))

  return row?.documents ?? 0
}

/** Delete every chunk of one index version, as when it is pruned. */
export async function deleteIndexChunks(tx: Transaction, version: string): Promise<void> {
  await tx.delete(documentChunks).where(eq(documentChunks.indexVersion, version))
  await tx.delete(indexedDocuments).where(eq(indexedDocuments.indexVersion, version))
  await tx.delete(ingestions).where(eq(ingestions.indexVersion, version))
}

/**
 * Give stored chunks without a search vector one, a batch at a time, as
 * after migration 0006 replaced the readable vector with keyed hashes.
 * Returns how many chunks it filled. Safe to run again.
 */
export async function backfillSearchVectors(batchSize = 500): Promise<number> {
  let filled = 0

  for (;;) {
    const rows = await db()
      .select({ id: documentChunks.id, ownerId: documentChunks.ownerId, documentId: documentChunks.documentId, content: documentChunks.content })
      .from(documentChunks)
      .where(isNull(documentChunks.searchVector))
      .limit(batchSize)

    if (rows.length === 0) {
      return filled
    }

    await db().transaction(async (tx) => {
      for (const row of rows) {
        const [vector] = await searchVectors(tx, row.ownerId, [decryptText(row.content, textContext(row.ownerId, row.documentId))])
        await tx.update(documentChunks).set({ searchVector: vector ?? '' }).where(eq(documentChunks.id, row.id))
      }
    })

    filled += rows.length
  }
}

/**
 * Encrypt the text of chunks stored before it was encrypted, a batch at a
 * time. Returns how many it encrypted. Safe to run again.
 */
export async function backfillEncryption(batchSize = 500): Promise<number> {
  let encrypted = 0

  for (;;) {
    const rows = await db()
      .select({ id: documentChunks.id, ownerId: documentChunks.ownerId, documentId: documentChunks.documentId, content: documentChunks.content })
      .from(documentChunks)
      .where(not(sql`starts_with(${documentChunks.content}, 'enc:v1:')`))
      .limit(batchSize)

    if (rows.length === 0) {
      return encrypted
    }

    await db().transaction(async (tx) => {
      for (const row of rows) {
        await tx
          .update(documentChunks)
          .set({ content: encryptText(row.content, textContext(row.ownerId, row.documentId)) })
          .where(eq(documentChunks.id, row.id))
      }
    })

    encrypted += rows.length
  }
}
