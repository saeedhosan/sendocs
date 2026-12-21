import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'

export interface ListenOptions {
  host: string
  port: number
}

export function createServer(options: FastifyServerOptions = {}): FastifyInstance {
  return Fastify(options)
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
