import type { FastifyInstance } from 'fastify'

import { ingest } from '../app/http/controllers/ingest-controller.js'
import { verifyServiceToken } from '../app/http/middleware/service-token.js'
import { ingestSchema } from '../app/http/validators/ingest.js'

/**
 * Routes the API calls. Every one checks the service token first.
 */
export function v1Routes(app: FastifyInstance): void {
  void app.register(
    (v1) => {
      v1.addHook('onRequest', verifyServiceToken)

      v1.post('/ingest', { schema: ingestSchema }, ingest)

      return Promise.resolve()
    },
    { prefix: '/v1' },
  )
}
