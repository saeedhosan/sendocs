import type { FastifyRequest } from 'fastify'

import { type IngestResult, ingestDocument } from '../../actions/ingest-document.js'
import { ApiError } from '../../support/errors.js'
import { validate } from '../../support/validate.js'
import { ingestRequest } from '../validators/ingest.js'

/**
 * POST /v1/ingest: ingest one document and report its status. The API
 * sends the file itself as an application/octet-stream body, with the
 * other fields in the query; the service fetches nothing.
 */
export function ingest(request: FastifyRequest): Promise<IngestResult> {
  if (!(request.body instanceof Uint8Array)) {
    throw new ApiError('unsupported_media_type', 'Send the file as an application/octet-stream body.', 415)
  }

  const fields = validate(ingestRequest, request.query)

  if (request.body.byteLength === 0) {
    throw ApiError.validation({ body: 'The file is empty.' })
  }

  return ingestDocument({ ...fields, file: request.body }, request.log, request.id)
}
