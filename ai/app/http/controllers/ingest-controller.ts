import type { FastifyRequest } from 'fastify'

import { type IngestResult, ingestDocument } from '../../actions/ingest-document.js'
import { validate } from '../../support/validate.js'
import { ingestRequest } from '../validators/ingest.js'

/**
 * POST /v1/ingest: ingest one document and report its status.
 */
export function ingest(request: FastifyRequest): Promise<IngestResult> {
  return ingestDocument(validate(ingestRequest, request.body), request.log, request.id)
}
