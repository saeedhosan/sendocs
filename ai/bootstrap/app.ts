import type { FastifyInstance, FastifyServerOptions } from 'fastify'

import { createServer, startServer } from '../app/foundation/server.js'
import { loadAppConfig } from '../config/app.js'
import { healthRoutes } from '../routes/health.js'

export function buildApp(options: FastifyServerOptions = {}): FastifyInstance {
  const app = createServer(options)

  healthRoutes(app)

  return app
}

if (import.meta.main) {
  const config = loadAppConfig()

  await startServer(buildApp({ logger: { level: config.logLevel } }), config)
}
