import type { FastifyInstance, FastifyServerOptions } from 'fastify'

import { createServer, startServer } from '../app/foundation/server.js'
import { closeDatabase } from '../app/providers/database.js'
import appConfig from '../config/app.js'
import loggingConfig from '../config/logging.js'
import { registerErrorHandler } from '../app/support/errors.js'
import { healthRoutes } from '../routes/health.js'
import { v1Routes } from '../routes/v1.js'

export function buildApp(options: FastifyServerOptions = {}): FastifyInstance {
  const app = createServer(options)

  app.addHook('onClose', closeDatabase)

  registerErrorHandler(app)
  healthRoutes(app)
  v1Routes(app)

  return app
}

if (import.meta.main) {
  await startServer(buildApp({ logger: { level: loggingConfig.level } }), appConfig)
}
