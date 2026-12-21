import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'

export interface ListenOptions {
  host: string
  port: number
}

/**
 * Validation is strict: unknown fields are rejected, not silently dropped,
 * and values are never coerced, so "123" is not accepted as a number.
 */
export function createServer(options: FastifyServerOptions = {}): FastifyInstance {
  return Fastify({
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    ...options,
  })
}

export async function startServer(app: FastifyInstance, { host, port }: ListenOptions): Promise<void> {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void app.close().then(() => process.exit(0))
    })
  }

  try {
    await app.listen({ host, port })
  } catch (error) {
    app.log.error(error)
    process.exit(1)
  }
}
