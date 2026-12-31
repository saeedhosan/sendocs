import type { FastifyRequest } from 'fastify'

import { type DocumentText, readDocumentText } from '../../actions/read-document-text.js'
import { validate } from '../../support/validate.js'
import { documentTextRequest } from '../validators/document-text.js'

/**
 * POST /v1/documents/text: the stored text of one document, by page. The
 * API decides who may read it before it calls.
 */
export function readText(request: FastifyRequest): Promise<DocumentText> {
  return readDocumentText(validate(documentTextRequest, request.body))
}
