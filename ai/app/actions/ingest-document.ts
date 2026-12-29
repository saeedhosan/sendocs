import { embedMany } from 'ai'
import type { FastifyBaseLogger } from 'fastify'

import { embeddingFor } from '../providers/ai.js'
import { checkBudget } from '../services/budget.js'
import { chunk, type Page } from '../services/chunker.js'
import type { IngestRequest } from '../http/validators/ingest.js'
import { type ChunkText, indexedCopy, isOutdated, replaceChunks, storedTexts } from '../services/chunk-store.js'
import { writableIndexVersion } from '../services/index-versions.js'
import { type IndexVersion, embeddingModelName } from '../support/index-version.js'
import { download, FileTooLargeError } from '../services/downloader.js'
import { extract } from '../services/extractor.js'
import { readScan } from '../services/scan-reader.js'
import { ApiError } from '../support/errors.js'
import { countTokens } from '../support/tokens.js'
import { recordUsage } from '../services/usage-recorder.js'

/**
 * A file the API sent in the body ("file"), or, until the API moves over,
 * a signed URL to download it from ("downloadUrl").
 */
export type IngestInput = IngestRequest | (Omit<IngestRequest, 'downloadUrl'> & { file: Uint8Array })

export interface IngestResult {
  status: 'ready' | 'unsupported' | 'superseded'
  chunks: number
  model: string
  indexVersion: string
}

async function fetchFile(input: IngestInput): Promise<Uint8Array | null> {
  if ('file' in input) {
    // Over the owner's plan limit: unsupported, as for a download.
    return input.file.byteLength > input.maxBytes ? null : input.file
  }

  try {
    return await download(input.downloadUrl, input.maxBytes)
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      return null
    }

    throw error
  }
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

async function embed(values: string[], version: IndexVersion, input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<number[][]> {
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

/** The chunks of the file itself: downloaded, extracted, and chunked. */
async function readChunks(input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<ChunkText[] | null> {
  const file = await fetchFile(input)
  const pages = file === null ? null : await readPages(file, input, logger, correlationId)

  return pages === null ? null : chunk(pages)
}

/**
 * Download one document, extract its text (or read a scan with the chat
 * model), chunk and embed it, and store the chunks for its generation in
 * an index version: the active one, or the one a migration names. A file
 * that cannot be read stores no chunks and reports unsupported. The ingest
 * stops as superseded when the document, request, or owner was deleted or
 * a newer generation is stored: checked before the download, before
 * reading a scan, before embedding, and again when saving.
 *
 * A migration is cheap and safe to repeat: a version that already holds
 * this generation is left as it is, and the chunk texts of another version
 * with the same preprocessing are re-embedded without the download.
 */
export async function ingestDocument(input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<IngestResult> {
  const version = await writableIndexVersion(input.indexVersion)
  const model = embeddingModelName(version)
  const scope = { ownerId: input.ownerId, requestId: input.requestId }
  const result = (status: IngestResult['status'], chunks = 0): IngestResult => ({ status, chunks, model, indexVersion: version.id })

  if (await isOutdated(scope, input.documentId, input.generation)) {
    return result('superseded')
  }

  if (input.indexVersion !== undefined) {
    const copy = await indexedCopy(scope, input.documentId, version.id)

    if (copy !== undefined && copy.generation >= input.generation) {
      return result(copy.chunks > 0 ? 'ready' : 'unsupported', copy.chunks)
    }
  }

  await checkBudget(input.ownerId)

  const stored = input.indexVersion === undefined ? undefined : await storedTexts(scope, input.documentId, input.generation, version)
  const chunks = stored ?? (await readChunks(input, logger, correlationId))
  const texts = chunks ?? []

  if (texts.length > 0 && (await isOutdated(scope, input.documentId, input.generation))) {
    return result('superseded')
  }

  const vectors = await embed(texts.map((item) => item.content), version, input, logger, correlationId)

  const saved = await replaceChunks(
    scope,
    input.documentId,
    input.generation,
    version,
    texts.map((item, index) => ({ ...item, embedding: vectors[index] ?? [] })),
  )

  if (saved === 'superseded') {
    return result('superseded')
  }

  return result(chunks === null ? 'unsupported' : 'ready', texts.length)
}
