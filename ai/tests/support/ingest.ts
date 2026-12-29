import type { FastifyInstance, LightMyRequestResponse } from 'fastify'

/** The file of a test ingest: text, or the bytes of a fixture. */
export type IngestFile = string | Uint8Array

/**
 * Send POST /v1/ingest as the API does: the fields in the query and the
 * file as an application/octet-stream body.
 */
export function ingestFile(
  app: FastifyInstance,
  fields: Record<string, unknown>,
  file: IngestFile,
  headers: Record<string, string> = { authorization: 'Bearer test-service-token' },
): Promise<LightMyRequestResponse> {
  const query = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, String(value)]))

  return app.inject({
    method: 'POST',
    url: '/v1/ingest',
    query,
    body: typeof file === 'string' ? file : Buffer.from(file),
    headers: { ...headers, 'content-type': 'application/octet-stream' },
  })
}
