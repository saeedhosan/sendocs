import type { FastifyRequest } from 'fastify'

import { missingDocuments } from '../../services/chunk-store.js'
import { activeIndexVersion } from '../../services/index-versions.js'
import { type IngestionStatus, ingestionsOf } from '../../services/ingestions.js'
import { validate } from '../../support/validate.js'
import { ingestionParams, missingDocumentsRequest } from '../validators/ingestion.js'

/**
 * POST /v1/documents/missing: which of these documents the active index
 * does not hold, so the API can correct their status.
 */
export async function findMissingDocuments(request: FastifyRequest): Promise<{ missing: string[] }> {
  const { documentIds } = validate(missingDocumentsRequest, request.body)
  const { id } = await activeIndexVersion()

  return { missing: await missingDocuments(id, documentIds) }
}

/**
 * GET /v1/documents/{id}/ingestions: the stage, durations, attempts, and
 * error of a document's latest ingest per index version. Never its text.
 */
export async function showIngestions(request: FastifyRequest): Promise<{ ingestions: IngestionStatus[] }> {
  const { id } = validate(ingestionParams, request.params)

  return { ingestions: await ingestionsOf(id) }
}
