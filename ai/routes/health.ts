import type { FastifyInstance } from 'fastify'

export function healthRoutes(app: FastifyInstance): void {
  // Docker calls this every 30 seconds; keep those requests out of the logs.
  app.get('/health', { logLevel: 'silent' }, () => ({ status: 'ok' }))
}
