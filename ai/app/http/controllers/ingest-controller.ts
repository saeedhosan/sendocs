import type { FastifyRequest } from 'fastify'

import { type IngestInput, type IngestResult, ingestDocument } from '../../actions/ingest-document.js'

/**
 * POST /v1/ingest: ingest one document and report its status.
 */
export function ingest(request: FastifyRequest<{ Body: IngestInput }>): Promise<IngestResult> {
  return ingestDocument(request.body)
}
