import { and, asc, eq, sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import type { IngestRequest } from '../http/validators/ingest.js'
import { type Ingestion, ingestions } from '../models/ingestion.js'
import { db } from '../providers/database.js'
import { decryptText, encryptText } from '../support/encryption.js'
import { ApiError } from '../support/errors.js'
import type { IndexVersion } from '../support/index-version.js'
import { safeError } from '../support/safe-error.js'
import { type ChunkText, lock, outdated, textContext } from './chunk-store.js'

/** One ingest that holds the document's lease. */
export interface IngestRun {
  /** Later runs have a higher number; only the latest may write its row. */
  attempt: number
  /** The chunk texts an earlier run read from this file, if it got that far. */
  texts: ChunkText[] | null
}

/** What an operator may see of an ingest: never its text. */
export type IngestionStatus = Omit<Ingestion, 'texts' | 'checksum' | 'ownerId' | 'requestId'>

const lease = sql`now() + make_interval(secs => ${config.ingest.lease})`

function rowOf(documentId: string, version: IndexVersion) {
  return and(eq(ingestions.documentId, documentId), eq(ingestions.indexVersion, version.id))
}

function runOf(documentId: string, version: IndexVersion, attempt: number) {
  return and(rowOf(documentId, version), eq(ingestions.attempts, attempt))
}

/**
 * Take the document's lease for one ingest. Refused with `409
 * ingest_running` while another ingest holds it, so a duplicate call never
 * pays for the same work; a crashed ingest's lease runs out. Texts an
 * earlier run read from the same file are handed over. Superseded when the
 * document is deleted or a newer generation has started.
 */
export async function startIngestion(input: IngestRequest, version: IndexVersion): Promise<IngestRun | 'superseded'> {
  const { documentId, requestId, ownerId, generation, checksum } = input

  return db().transaction(async (tx) => {
    await lock(tx, ownerId, true)
    await lock(tx, requestId, true)
    await lock(tx, documentId)

    if (await outdated(tx, { ownerId, requestId }, documentId, generation)) {
      return 'superseded'
    }

    const [previous] = await tx
      .select({
        generation: ingestions.generation,
        checksum: ingestions.checksum,
        attempts: ingestions.attempts,
        readMs: ingestions.readMs,
        texts: ingestions.texts,
        leased: sql<boolean>`coalesce(${ingestions.leaseUntil} > now(), false)`,
      })
      .from(ingestions)
      .where(rowOf(documentId, version))

    if (previous !== undefined && previous.generation > generation) {
      return 'superseded'
    }

    if (previous?.leased) {
      throw new ApiError('ingest_running', 'This document is already being ingested.', 409)
    }

    const texts = previous?.checksum === checksum ? previous.texts : null
    const attempt = (previous?.attempts ?? 0) + 1
    const row = {
      requestId,
      ownerId,
      generation,
      checksum,
      stage: texts === null ? ('read' as const) : ('embed' as const),
      status: 'running' as const,
      attempts: attempt,
      readMs: texts === null ? null : previous?.readMs,
      embedMs: null,
      errorCode: null,
      texts,
      leaseUntil: lease,
      updatedAt: sql`now()`,
    }

    await tx
      .insert(ingestions)
      .values({ indexVersion: version.id, documentId, ...row })
      .onConflictDoUpdate({ target: [ingestions.indexVersion, ingestions.documentId], set: row })

    return {
      attempt,
      texts: texts === null ? null : (JSON.parse(decryptText(texts, textContext(ownerId, documentId))) as ChunkText[]),
    }
  })
}

/**
 * Record that the file was read, keeping its chunk texts for a retry, and
 * renew the lease for the embed stage.
 */
export async function finishReading(input: IngestRequest, version: IndexVersion, attempt: number, texts: ChunkText[], readMs: number): Promise<void> {
  await db()
    .update(ingestions)
    .set({
      stage: 'embed',
      readMs,
      texts: encryptText(JSON.stringify(texts), textContext(input.ownerId, input.documentId)),
      leaseUntil: lease,
      updatedAt: sql`now()`,
    })
    .where(runOf(input.documentId, version, attempt))
}

export interface IngestOutcome {
  status: Exclude<Ingestion['status'], 'running'>
  readMs?: number
  embedMs?: number
  errorCode?: string
}

/**
 * Record how an ingest ended and free its lease. The kept texts are
 * dropped unless it failed. Never throws: the ingest's own outcome stands
 * even when it cannot be recorded, and the lease then runs out.
 */
export async function finishIngestion(
  input: IngestRequest,
  version: IndexVersion,
  attempt: number,
  outcome: IngestOutcome,
  logger?: FastifyBaseLogger,
  correlationId?: string,
): Promise<void> {
  const { documentId, requestId, ownerId, generation } = input

  try {
    const [row] = await db()
      .update(ingestions)
      .set({ ...outcome, ...(outcome.status === 'failed' ? {} : { texts: null }), leaseUntil: null, updatedAt: sql`now()` })
      .where(runOf(documentId, version, attempt))
      .returning({ stage: ingestions.stage, readMs: ingestions.readMs, embedMs: ingestions.embedMs })

    logger?.info(
      { event: 'ai.ingest', correlationId, documentId, requestId, ownerId, generation, indexVersion: version.id, attempt, ...outcome, ...row },
      'AI ingest finished',
    )
  } catch (error) {
    logger?.error({ event: 'ai.ingest_record_failed', correlationId, documentId, error: safeError(error) }, 'Could not record an AI ingest')
  }
}

/**
 * Close the row of an ingest that stored the document but crashed before
 * recording it.
 */
export async function settleIngestion(documentId: string, version: IndexVersion, status: 'ready' | 'unsupported'): Promise<void> {
  await db()
    .update(ingestions)
    .set({ status, errorCode: null, texts: null, leaseUntil: null, updatedAt: sql`now()` })
    .where(and(rowOf(documentId, version), eq(ingestions.status, 'running')))
}

/** The latest ingest of a document into each index version. */
export async function ingestionsOf(documentId: string): Promise<IngestionStatus[]> {
  return db()
    .select({
      indexVersion: ingestions.indexVersion,
      documentId: ingestions.documentId,
      generation: ingestions.generation,
      stage: ingestions.stage,
      status: ingestions.status,
      attempts: ingestions.attempts,
      readMs: ingestions.readMs,
      embedMs: ingestions.embedMs,
      errorCode: ingestions.errorCode,
      leaseUntil: ingestions.leaseUntil,
      updatedAt: ingestions.updatedAt,
    })
    .from(ingestions)
    .where(eq(ingestions.documentId, documentId))
    .orderBy(asc(ingestions.indexVersion))
}
