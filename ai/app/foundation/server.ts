import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'

import type { AppConfig } from '../../config/app.js'

export function createServer(options: FastifyServerOptions = {}): FastifyInstance {
  return Fastify(options)
}

export async function startServer(app: FastifyInstance, config: AppConfig): Promise<void> {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void app.close().then(() => process.exit(0))
    })
  }

  try {
    await app.listen({ host: config.host, port: config.port })
  } catch (error) {
    app.log.error(error)
    process.exit(1)
  }
}
