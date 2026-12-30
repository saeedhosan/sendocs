import type { FastifyInstance, FastifyServerOptions } from 'fastify'

import { createServer, startServer } from '../app/foundation/server.js'
import { closeDatabase } from '../app/providers/database.js'
import appConfig from '../config/app.js'
import loggingConfig from '../config/logging.js'
import { registerErrorHandler } from '../app/support/errors.js'
import { safeError } from '../app/support/safe-error.js'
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

/**
 * Errors are logged through safeError, so a failed query or provider call
 * never writes client text to the logs. An error logged on its own would
 * otherwise also become the line's message, so it gets the safe one.
 */
export const loggerOptions = {
  level: loggingConfig.level,
  serializers: { err: (error: unknown) => safeError(error), error: (error: unknown) => safeError(error) },
  hooks: {
    logMethod(this: unknown, args: unknown[], method: (...args: unknown[]) => void): void {
      const [first, ...rest] = args

      if (first instanceof Error && typeof rest[0] !== 'string') {
        method.apply(this, [{ err: first }, safeError(first).message, ...rest])

        return
      }

      method.apply(this, args)
    },
  },
}

if (import.meta.main) {
  await startServer(buildApp({ logger: loggerOptions }), appConfig)
}
