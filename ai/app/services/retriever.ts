import { embedMany } from 'ai'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import { embeddingFor } from '../providers/ai.js'
import { ApiError } from '../support/errors.js'
import { countTokens } from '../support/tokens.js'
import { recordUsage } from './usage-recorder.js'
import { type Turn, searchTexts } from './conversation.js'
import { type ChunkScope, type LexicalHit, type SearchHit, searchChunks, searchLexical } from './chunk-store.js'
import { fuse } from './fusion.js'
import { activeIndexVersion } from './index-versions.js'

export interface RetrieveInput extends ChunkScope {
  documentIds: string[]
  question: string
  /** The earlier chat about the file; its latest questions guide the search. */
  history?: Turn[]
}

/**
 * Find the excerpts that best answer a question about one request: embed
 * the question with the model of the active index version, then rank that
 * request's ready chunks in it. During a migration the active version is
 * the old one, so search keeps working until the new one is switched in. A follow-up is also searched together with the
 * questions before it. An empty result means "not found".
 *
 * In hybrid mode, the same chunks are also searched by their words, so an
 * exact invoice number, date, name, or amount is found even when its
 * embedding is not close, and both rankings are merged by reciprocal-rank
 * fusion (fusion.ts). A chunk holding the question's exact values, such as
 * INV-105, goes before chunks that do not, so a near miss such as INV-104
 * never outranks it. Every search keeps the owner, request, document, and
 * index version filters.
 *
 * With one document, the owner already chose where to look, so its opening
 * and best chunks always reach the chat model, which decides if they hold
 * the answer. The floors only filter across several documents.
 */
export async function retrieve(input: RetrieveInput, logger?: FastifyBaseLogger): Promise<SearchHit[]> {
  if (input.documentIds.length === 0) {
    return []
  }

  const version = await activeIndexVersion()
  const usage = { ownerId: input.ownerId, requestId: input.requestId, correlationId: input.requestId, kind: 'embed_question' as const, provider: version.provider, model: version.model }
  const started = performance.now()
  const texts = searchTexts(input.question, input.history)
  let vectors: number[][]

  try {
    const { model, options } = embeddingFor(version)
    const result = await embedMany({ model, values: texts, providerOptions: options, maxRetries: 3 })
    vectors = result.embeddings
    if (logger) await recordUsage({ ...usage, inputTokens: result.usage.tokens || countTokens(input.question), latencyMs: Math.round(performance.now() - started), status: 'ok' }, logger)
  } catch {
    if (logger) await recordUsage({ ...usage, inputTokens: 0, latencyMs: Math.round(performance.now() - started), status: 'failed', errorCode: 'ai_unavailable' }, logger)
    throw new ApiError('ai_unavailable', 'The embedding provider is unavailable.', 503)
  }

  const { retrieval } = config
  const oneDocument = input.documentIds.length === 1
  const hybrid = retrieval.mode === 'hybrid' && retrieval.lexicalWeight > 0
  const scope = { ownerId: input.ownerId, requestId: input.requestId }
  const limit = hybrid ? Math.max(retrieval.candidates, retrieval.limit) : retrieval.limit
  const vectorHits = await searchChunks(scope, vectors, {
    documentIds: input.documentIds,
    indexVersion: version.id,
    limit,
    minSimilarity: oneDocument ? null : retrieval.minSimilarity,
    includeOpening: oneDocument,
  })
  const lexicalHits = hybrid
    ? await searchLexical(scope, texts, {
        documentIds: input.documentIds,
        indexVersion: version.id,
        limit,
        minMatch: oneDocument ? null : retrieval.minLexicalMatch,
      })
    : []
  const hits = hybrid
    ? keepOpening(
        exactFirst(
          fuse(
            [
              { hits: vectorHits, weight: retrieval.vectorWeight },
              { hits: lexicalHits, weight: retrieval.lexicalWeight },
            ],
            retrieval.rrfK,
          ),
          lexicalHits,
        ),
        retrieval.limit,
        // The opening comes from the vector search, so only while it counts.
        oneDocument && retrieval.vectorWeight > 0 ? vectorHits.find((hit) => hit.position === 1) : undefined,
      )
    : vectorHits

  // Scores only: never the question or a chunk's text.
  logger?.info(
    {
      event: 'ai.retrieval',
      requestId: input.requestId,
      mode: hybrid ? 'hybrid' : 'vector',
      documents: input.documentIds.length,
      vectorHits: vectorHits.length,
      lexicalHits: lexicalHits.length,
      hits: hits.length,
      topScore: hits[0]?.score ?? null,
    },
    'AI retrieval',
  )

  return hits
}

/**
 * Fused hits with those holding more of the question's exact values first;
 * otherwise in fused order.
 */
function exactFirst(hits: SearchHit[], lexicalHits: LexicalHit[]): SearchHit[] {
  const held = new Map(lexicalHits.map((hit) => [`${hit.documentId}:${String(hit.position)}`, hit.identifiers]))
  const identifiers = (hit: SearchHit) => held.get(`${hit.documentId}:${String(hit.position)}`) ?? 0

  return hits.toSorted((a, b) => identifiers(b) - identifiers(a))
}

/**
 * The best "limit" hits. With one document, its opening chunk takes the
 * last place if it did not make the cut, as in vector search.
 */
function keepOpening(hits: SearchHit[], limit: number, opening: SearchHit | undefined): SearchHit[] {
  const best = hits.slice(0, limit)

  if (opening === undefined || best.some((hit) => hit.position === opening.position)) {
    return best
  }

  return [...best.slice(0, limit - 1), hits.find((hit) => hit.position === opening.position) ?? opening]
}
