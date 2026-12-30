import { createHash } from 'node:crypto'

import type { FastifyInstance, LightMyRequestResponse } from 'fastify'

/** The file of a test ingest: text, or the bytes of a fixture. */
export type IngestFile = string | Uint8Array

/** The file's SHA-256, as the API stores it. */
export function checksumOf(file: IngestFile): string {
  return createHash('sha256').update(file).digest('hex')
}

/**
 * Send POST /v1/ingest as the API does: the fields in the query and the
 * file as an application/octet-stream body, with the file's checksum
 * unless the fields give one.
 */
export function ingestFile(
  app: FastifyInstance,
  fields: Record<string, unknown>,
  file: IngestFile,
  headers: Record<string, string> = { authorization: 'Bearer test-service-token' },
): Promise<LightMyRequestResponse> {
  const all: Record<string, unknown> = { checksum: checksumOf(file), ...fields }
  const query = Object.fromEntries(Object.entries(all).map(([key, value]) => [key, String(value)]))

  return app.inject({
    method: 'POST',
    url: '/v1/ingest',
    query,
    body: typeof file === 'string' ? file : Buffer.from(file),
    headers: { ...headers, 'content-type': 'application/octet-stream' },
  })
}
