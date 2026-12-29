import type { FastifyBaseLogger } from 'fastify'

import type { ReembedRequest } from '../http/validators/reembed.js'
import { checkBudget } from '../services/budget.js'
import { indexedCopy, isOutdated, replaceChunks, storedTexts } from '../services/chunk-store.js'
import { writableIndexVersion } from '../services/index-versions.js'
import { embeddingModelName } from '../support/index-version.js'
import { embed } from './ingest-document.js'

export interface ReembedResult {
  status: 'ready' | 'unsupported' | 'superseded' | 'file_needed'
  chunks: number
  model: string
  indexVersion: string
}

/**
 * Write one document into the index version a migration is building,
 * without its file. The chunk texts already stored in another version are
 * re-embedded when they came from the same file (by checksum) with the
 * same preprocessing. Otherwise the answer is "file_needed", and the API
 * sends the file to POST /v1/ingest; this service never fetches it. A
 * version that already holds this generation is left as it is, and a
 * deleted or replaced document stops as superseded.
 */
export async function reembedDocument(input: ReembedRequest, logger?: FastifyBaseLogger, correlationId?: string): Promise<ReembedResult> {
  const version = await writableIndexVersion(input.indexVersion)
  const scope = { ownerId: input.ownerId, requestId: input.requestId }
  const result = (status: ReembedResult['status'], chunks = 0): ReembedResult => ({ status, chunks, model: embeddingModelName(version), indexVersion: version.id })

  if (await isOutdated(scope, input.documentId, input.generation)) {
    return result('superseded')
  }

  const copy = await indexedCopy(scope, input.documentId, version.id)

  if (copy !== undefined && copy.generation >= input.generation) {
    return result(copy.chunks > 0 ? 'ready' : 'unsupported', copy.chunks)
  }

  const texts = await storedTexts(scope, input.documentId, input.checksum, version)

  if (texts === undefined) {
    return result('file_needed')
  }

  await checkBudget(input.ownerId)

  const vectors = await embed(texts.map((item) => item.content), version, input, logger, correlationId ?? input.requestId)

  const saved = await replaceChunks(
    scope,
    input.documentId,
    input.generation,
    version,
    texts.map((item, index) => ({ ...item, embedding: vectors[index] ?? [] })),
    input.checksum,
  )

  return saved === 'superseded' ? result('superseded') : result('ready', texts.length)
}
