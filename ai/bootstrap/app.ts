import type { FastifyInstance, FastifyServerOptions } from 'fastify'

import { createServer, startServer } from '../app/foundation/server.js'
import { unpricedModels } from '../app/services/spend-guard.js'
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
  const app = buildApp({ logger: { level: loggingConfig.level } })

  for (const model of unpricedModels()) {
    app.log.error({ event: 'ai.model_unpriced', model }, 'AI model has no price in AI_MODEL_PRICES, so its calls are refused')
  }

  await startServer(app, appConfig)
}
