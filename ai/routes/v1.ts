import type { FastifyInstance } from 'fastify'

import { answer } from '../app/http/controllers/answer-controller.js'
import { deleteDocument, deleteOwner, deleteRequest } from '../app/http/controllers/delete-controller.js'
import { readText } from '../app/http/controllers/document-text-controller.js'
import { activateIndex, pruneIndex, showIndex } from '../app/http/controllers/index-controller.js'
import { ingest } from '../app/http/controllers/ingest-controller.js'
import { findMissingDocuments, showIngestions } from '../app/http/controllers/ingestion-controller.js'
import { reembed } from '../app/http/controllers/reembed-controller.js'
import { verifyServiceToken } from '../app/http/middleware/service-token.js'
import appConfig from '../config/app.js'

/**
 * Routes the API calls. Every one checks the service token first.
 */
export function v1Routes(app: FastifyInstance): void {
  void app.register(
    (v1) => {
      v1.addHook('onRequest', verifyServiceToken)

      // A file the API sends to /ingest; buffered, up to the largest plan's limit.
      v1.addContentTypeParser(
        'application/octet-stream',
        { parseAs: 'buffer', bodyLimit: appConfig.ingestMaxBytes },
        (_request, body, done) => {
          done(null, body)
        },
      )

      v1.post('/ingest', ingest)
      v1.post('/reembed', reembed)
      v1.post('/documents/missing', findMissingDocuments)
      v1.post('/documents/text', readText)
      v1.get('/documents/:id/ingestions', showIngestions)
      v1.post('/answer', answer)
      v1.delete('/documents/:id', deleteDocument)
      v1.delete('/requests/:id', deleteRequest)
      v1.delete('/owners/:id', deleteOwner)
      v1.get('/index', showIndex)
      v1.post('/index/activate', activateIndex)
      v1.post('/index/prune', pruneIndex)

      return Promise.resolve()
    },
    { prefix: '/v1' },
  )
}
