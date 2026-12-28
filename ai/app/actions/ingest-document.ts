import { embedMany } from 'ai'
import type { FastifyBaseLogger } from 'fastify'

import { models } from '../providers/ai.js'
import { chunk, type Page } from '../services/chunker.js'
import type { IngestRequest } from '../http/validators/ingest.js'
import { isOutdated, replaceChunks } from '../services/chunk-store.js'
import { download, FileTooLargeError } from '../services/downloader.js'
import { extract } from '../services/extractor.js'
import { readScan } from '../services/scan-reader.js'
import { ApiError } from '../support/errors.js'
import { guardedEmbedding, refusal } from '../services/spend-guard.js'
import { recordUsage } from '../services/usage-recorder.js'

export type IngestInput = IngestRequest

export interface IngestResult {
  status: 'ready' | 'unsupported' | 'superseded'
  chunks: number
  model: string
}

async function fetchFile(input: IngestInput): Promise<Uint8Array | null> {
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

async function embed(values: string[], input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<number[][]> {
  if (values.length === 0) {
    return []
  }

  const { embeddingOptions, embeddingProviderName, embeddingModelId } = models()
  const started = performance.now()

  try {
    const result = await embedMany({ model: guardedEmbedding({ ownerId: input.ownerId, correlationId: correlationId ?? input.requestId, logger }), values, providerOptions: embeddingOptions, maxRetries: 3 })
    if (logger) await recordUsage({ ownerId: input.ownerId, requestId: input.requestId, correlationId: correlationId ?? input.requestId, kind: 'embed_document', provider: embeddingProviderName, model: embeddingModelId, inputTokens: result.usage.tokens, latencyMs: Math.round(performance.now() - started), status: 'ok' }, logger)
    return result.embeddings
  } catch (error) {
    const refused = refusal(error)
    if (refused) throw refused
    if (logger) await recordUsage({ ownerId: input.ownerId, requestId: input.requestId, correlationId: correlationId ?? input.requestId, kind: 'embed_document', provider: embeddingProviderName, model: embeddingModelId, inputTokens: 0, latencyMs: Math.round(performance.now() - started), status: 'failed', errorCode: 'ai_unavailable' }, logger)
    throw new ApiError('ai_unavailable', 'The embedding provider is unavailable.', 503)
  }
}

/**
 * Download one document, extract its text (or read a scan with the chat
 * model), chunk and embed it, and store the chunks for its generation. A file that cannot be read stores no
 * chunks and reports unsupported. The ingest stops as superseded when the
 * document, request, or owner was deleted or a newer generation is stored:
 * checked before the download, before reading a scan, before embedding,
 * and again when saving.
 */
export async function ingestDocument(input: IngestInput, logger?: FastifyBaseLogger, correlationId?: string): Promise<IngestResult> {
  const model = models().embeddingModelName
  const scope = { ownerId: input.ownerId, requestId: input.requestId }
  const superseded: IngestResult = { status: 'superseded', chunks: 0, model }

  if (await isOutdated(scope, input.documentId, input.generation)) {
    return superseded
  }

  const file = await fetchFile(input)
  const pages = file === null ? null : await readPages(file, input, logger, correlationId)
  const chunks = pages === null ? [] : chunk(pages)

  if (chunks.length > 0 && (await isOutdated(scope, input.documentId, input.generation))) {
    return superseded
  }

  const vectors = await embed(chunks.map((item) => item.content), input, logger, correlationId)

  const stored = await replaceChunks(
    scope,
    input.documentId,
    input.generation,
    model,
    chunks.map((item, index) => ({ ...item, embedding: vectors[index] ?? [] })),
  )

  if (stored === 'superseded') {
    return superseded
  }

  return { status: pages === null ? 'unsupported' : 'ready', chunks: chunks.length, model }
}
