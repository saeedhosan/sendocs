import { embedMany } from 'ai'
import type { FastifyBaseLogger } from 'fastify'

import { embeddingFor } from '../providers/ai.js'
import { checkBudget } from '../services/budget.js'
import { chunk, type Page } from '../services/chunker.js'
import type { IngestRequest } from '../http/validators/ingest.js'
import { type ChunkText, indexedCopy, isOutdated, keepChunks, replaceChunks } from '../services/chunk-store.js'
import { writableIndexVersion } from '../services/index-versions.js'
import { type IngestOutcome, finishIngestion, finishReading, settleIngestion, startIngestion } from '../services/ingestions.js'
import { type IndexVersion, embeddingModelName } from '../support/index-version.js'
import { extract } from '../services/extractor.js'
import { readScan } from '../services/scan-reader.js'
import { ApiError } from '../support/errors.js'
import { countTokens } from '../support/tokens.js'
import { recordUsage } from '../services/usage-recorder.js'

/** The ingest fields and the file the API sent in the body. */
export type IngestInput = IngestRequest & { file: Uint8Array }

export interface IngestResult {
  status: 'ready' | 'unsupported' | 'superseded'
  chunks: number
  model: string
  indexVersion: string
}

/** Who a provider call is recorded for. */
export interface EmbedScope {
  ownerId: string
  requestId: string
}

/** The file's pages, read by the chat model when they are only pictures. */
async function readPages(file: Uint8Array, input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<Page[] | null> {
  const extraction = await extract(file, input.mimeType)

  if (extraction.status === 'text') {
    return extraction.pages
  }

  if (extraction.status === 'unsupported') {
    return null
  }

  const scope = { ownerId: input.ownerId, requestId: input.requestId }

  // A deleted or replaced file must not be sent to the provider.
  if (await isOutdated(scope, input.documentId, input.generation)) {
    return null
  }

  return readScan(file, extraction.mimeType, extraction.pageCount, { ...scope, correlationId: correlationId ?? input.requestId }, logger)
}

/** Embed a document's chunk texts with one index version's model. */
export async function embed(values: string[], version: IndexVersion, input: EmbedScope, logger?: FastifyBaseLogger, correlationId?: string): Promise<number[][]> {
  if (values.length === 0) {
    return []
  }

  const started = performance.now()
  const usage = { ownerId: input.ownerId, requestId: input.requestId, correlationId: correlationId ?? input.requestId, kind: 'embed_document' as const, provider: version.provider, model: version.model }

  try {
    const { model, options } = embeddingFor(version)
    const result = await embedMany({ model, values, providerOptions: options, maxRetries: 3 })
    if (logger) await recordUsage({ ...usage, inputTokens: result.usage.tokens || countTokens(values.join(' ')), latencyMs: Math.round(performance.now() - started), status: 'ok' }, logger)
    return result.embeddings
  } catch {
    if (logger) await recordUsage({ ...usage, inputTokens: 0, latencyMs: Math.round(performance.now() - started), status: 'failed', errorCode: 'ai_unavailable' }, logger)
    throw new ApiError('ai_unavailable', 'The embedding provider is unavailable.', 503)
  }
}

/**
 * The chunks of the file itself: extracted and chunked. A file over the
 * owner's plan limit ("maxBytes") is unsupported, because retrying cannot
 * help.
 */
async function readChunks(input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<ChunkText[] | null> {
  const pages = input.file.byteLength > input.maxBytes ? null : await readPages(input.file, input, logger, correlationId)

  return pages === null ? null : chunk(pages)
}

/**
 * Ingest one document the API sent, extract its text (or read a scan with the chat
 * model), chunk and embed it, and store the chunks for its generation in
 * an index version: the active one, or the one a migration names. A file
 * that cannot be read stores no chunks and reports unsupported. The ingest
 * stops as superseded when the document, request, or owner was deleted or
 * a newer generation is stored: checked before reading the file, before
 * reading a scan, before embedding, and again when saving.
 *
 * Safe to repeat: a version that already holds this file's chunks keeps
 * them, a run that failed after reading the file resumes with the texts it
 * read, and a second call while one is running is refused with `409
 * ingest_running`. A migration sends the file here only after POST
 * /v1/reembed answered "file_needed".
 */
export async function ingestDocument(input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<IngestResult> {
  const version = await writableIndexVersion(input.indexVersion)
  const model = embeddingModelName(version)
  const scope = { ownerId: input.ownerId, requestId: input.requestId }
  const result = (status: IngestResult['status'], chunks = 0): IngestResult => ({ status, chunks, model, indexVersion: version.id })

  if (await isOutdated(scope, input.documentId, input.generation)) {
    return result('superseded')
  }

  const copy = await indexedCopy(scope, input.documentId, version.id)

  if (copy !== undefined && copy.generation >= input.generation) {
    const status = copy.chunks > 0 ? 'ready' : 'unsupported'
    await settleIngestion(input.documentId, version, status)

    return result(status, copy.chunks)
  }

  // A retry of an unsupported file reads it again; stored chunks are kept.
  if (copy !== undefined && copy.chunks > 0 && copy.checksum === input.checksum) {
    if ((await keepChunks(scope, input.documentId, input.generation, version)) === 'superseded') {
      return result('superseded')
    }

    await settleIngestion(input.documentId, version, 'ready')

    return result('ready', copy.chunks)
  }

  await checkBudget(input.ownerId)

  const run = await startIngestion(input, version)

  if (run === 'superseded') {
    return result('superseded')
  }

  const finish = (outcome: IngestOutcome): Promise<void> => finishIngestion(input, version, run.attempt, outcome, logger, correlationId)
  let started = performance.now()
  const elapsed = (): number => Math.round(performance.now() - started)
  let reading = run.texts === null

  try {
    const chunks = run.texts ?? (await readChunks(input, logger, correlationId))

    if (chunks === null) {
      const saved = await replaceChunks(scope, input.documentId, input.generation, version, [], input.checksum)
      const status = saved === 'superseded' ? 'superseded' : 'unsupported'
      await finish({ status, readMs: elapsed() })

      return result(status)
    }

    if (reading) {
      await finishReading(input, version, run.attempt, chunks, elapsed())
      reading = false
      started = performance.now()
    }

    if (await isOutdated(scope, input.documentId, input.generation)) {
      await finish({ status: 'superseded' })

      return result('superseded')
    }

    const vectors = await embed(chunks.map((item) => item.content), version, input, logger, correlationId)

    const saved = await replaceChunks(
      scope,
      input.documentId,
      input.generation,
      version,
      chunks.map((item, index) => ({ ...item, embedding: vectors[index] ?? [] })),
      input.checksum,
    )
    const status = saved === 'superseded' ? 'superseded' : 'ready'
    await finish({ status, embedMs: elapsed() })

    return result(status, status === 'ready' ? chunks.length : 0)
  } catch (error) {
    await finish({
      status: 'failed',
      errorCode: error instanceof ApiError ? error.code : 'internal_error',
      ...(reading ? { readMs: elapsed() } : { embedMs: elapsed() }),
    })

    throw error
  }
}
