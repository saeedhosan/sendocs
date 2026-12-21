import { embed } from 'ai'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import { models } from '../providers/ai.js'
import { ApiError } from '../support/errors.js'
import { recordUsage } from './usage-recorder.js'
import { type ChunkScope, type SearchHit, searchChunks } from './chunk-store.js'

export interface RetrieveInput extends ChunkScope {
  documentIds: string[]
  question: string
}

/**
 * Find the excerpts that best answer a question about one request: embed
 * the question with the current embedding model, then rank that
 * request's ready chunks. An empty result means "not found".
 */
export async function retrieve(input: RetrieveInput, logger?: FastifyBaseLogger): Promise<SearchHit[]> {
  if (input.documentIds.length === 0) {
    return []
  }

  const { embedding, embeddingOptions, embeddingModelName, embeddingProviderName, embeddingModelId } = models()\n  const started = performance.now()
  let vector: number[]

  try {
    const result = await embed({ model: embedding, value: input.question, providerOptions: embeddingOptions, maxRetries: 3 })
    vector = result.embedding
  } catch {
    throw new ApiError('ai_unavailable', 'The embedding provider is unavailable.', 503)
  }

  return searchChunks({ ownerId: input.ownerId, requestId: input.requestId }, vector, {
    documentIds: input.documentIds,
    model: embeddingModelName,
    limit: config.retrieval.limit,
    minSimilarity: config.retrieval.minSimilarity,
  })
}
