import { and, eq, gt, sql } from 'drizzle-orm'

import config from '../../config/ai.js'
import { documentChunks } from '../models/document-chunk.js'
import { db } from '../providers/database.js'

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

function scoped(scope: ChunkScope, documentId: string) {
  return and(
    eq(documentChunks.ownerId, scope.ownerId),
    eq(documentChunks.requestId, scope.requestId),
    eq(documentChunks.documentId, documentId),
  )
}

/**
 * Replace a document's chunks with those of one ingest generation. A lock
 * per document serializes writers, and a newer stored generation wins, so
 * an old job never overwrites a newer result. Every vector must have the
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
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${documentId}, 0))`)

    const newer = await tx
      .select({ id: documentChunks.id })
      .from(documentChunks)
      .where(and(scoped(scope, documentId), gt(documentChunks.generation, generation)))
      .limit(1)

    if (newer.length > 0) {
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
