import type { FastifyRequest } from 'fastify'

import { type IngestResult, ingestDocument } from '../../actions/ingest-document.js'
import { ApiError } from '../../support/errors.js'
import { validate } from '../../support/validate.js'
import { ingestFileQuery, ingestRequest } from '../validators/ingest.js'

/**
 * POST /v1/ingest: ingest one document and report its status. The API
 * sends the file itself as an application/octet-stream body, with the
 * other fields in the query. A JSON body with "downloadUrl" is still
 * accepted while the API moves over.
 */
export function ingest(request: FastifyRequest): Promise<IngestResult> {
  if (request.body instanceof Uint8Array) {
    const query = validate(ingestFileQuery, request.query)

    if (request.body.byteLength === 0) {
      throw ApiError.validation({ body: 'The file is empty.' })
    }

    return ingestDocument({ ...query, file: request.body }, request.log, request.id)
  }

  return ingestDocument(validate(ingestRequest, request.body), request.log, request.id)
}
