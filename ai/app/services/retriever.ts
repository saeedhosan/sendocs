import { embedMany } from 'ai'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import { models } from '../providers/ai.js'
import { ApiError } from '../support/errors.js'
import { guardedEmbedding, refusal } from './spend-guard.js'
import { recordUsage } from './usage-recorder.js'
import { type Turn, searchTexts } from './conversation.js'
import { type ChunkScope, type SearchHit, searchChunks } from './chunk-store.js'

export interface RetrieveInput extends ChunkScope {
  documentIds: string[]
  question: string
  /** The earlier chat about the file; its latest questions guide the search. */
  history?: Turn[]
}

/**
 * Find the excerpts that best answer a question about one request: embed
 * the question with the current embedding model, then rank that
 * request's ready chunks. A follow-up is also searched together with the
 * questions before it. An empty result means "not found".
 *
 * With one document, the owner already chose where to look, so its opening
 * and best chunks always reach the chat model, which decides if they hold
 * the answer. The similarity floor only filters across several documents.
 */
export async function retrieve(input: RetrieveInput, logger?: FastifyBaseLogger): Promise<SearchHit[]> {
  if (input.documentIds.length === 0) {
    return []
  }

  const { embeddingOptions, embeddingModelName, embeddingProviderName, embeddingModelId } = models()
  const started = performance.now()
  let vectors: number[][]

  try {
    const result = await embedMany({ model: guardedEmbedding({ ownerId: input.ownerId, correlationId: input.requestId, logger }), values: searchTexts(input.question, input.history), providerOptions: embeddingOptions, maxRetries: 3 })
    vectors = result.embeddings
    if (logger) await recordUsage({ ownerId: input.ownerId, requestId: input.requestId, correlationId: input.requestId, kind: 'embed_question', provider: embeddingProviderName, model: embeddingModelId, inputTokens: result.usage.tokens, latencyMs: Math.round(performance.now() - started), status: 'ok' }, logger)
  } catch (error) {
    const refused = refusal(error)
    if (refused) throw refused
    if (logger) await recordUsage({ ownerId: input.ownerId, requestId: input.requestId, correlationId: input.requestId, kind: 'embed_question', provider: embeddingProviderName, model: embeddingModelId, inputTokens: 0, latencyMs: Math.round(performance.now() - started), status: 'failed', errorCode: 'ai_unavailable' }, logger)
    throw new ApiError('ai_unavailable', 'The embedding provider is unavailable.', 503)
  }

  const oneDocument = input.documentIds.length === 1
  const hits = await searchChunks({ ownerId: input.ownerId, requestId: input.requestId }, vectors, {
    documentIds: input.documentIds,
    model: embeddingModelName,
    limit: config.retrieval.limit,
    minSimilarity: oneDocument ? null : config.retrieval.minSimilarity,
    includeOpening: oneDocument,
  })

  // Scores only: never the question or a chunk's text.
  logger?.info(
    { event: 'ai.retrieval', requestId: input.requestId, documents: input.documentIds.length, hits: hits.length, topScore: hits[0]?.score ?? null },
    'AI retrieval',
  )

  return hits
}
