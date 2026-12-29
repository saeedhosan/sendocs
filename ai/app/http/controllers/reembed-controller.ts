import type { FastifyRequest } from 'fastify'

import { type ReembedResult, reembedDocument } from '../../actions/reembed-document.js'
import { validate } from '../../support/validate.js'
import { reembedRequest } from '../validators/reembed.js'

/**
 * POST /v1/reembed: write one document into a migration's index version
 * from its stored text; "file_needed" when the API must send the file.
 */
export function reembed(request: FastifyRequest): Promise<ReembedResult> {
  return reembedDocument(validate(reembedRequest, request.body), request.log, request.id)
}
