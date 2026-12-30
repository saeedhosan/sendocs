import { z } from 'zod'

/**
 * Query of POST /v1/ingest; the file itself is the
 * application/octet-stream body. The owner and request ids come from the
 * API, which resolved them from the session; a call without them is
 * rejected before any query runs. Unknown fields are rejected, and query
 * values arrive as text, so the numbers are coerced. "checksum" is the
 * file's SHA-256 as the API stored it. "indexVersion" is sent only by an
 * index migration; without it the active index is written.
 */
export const ingestRequest = z.strictObject({
  documentId: z.uuid(),
  requestId: z.uuid(),
  ownerId: z.uuid(),
  generation: z.coerce.number().int().min(1),
  mimeType: z.string().min(1).max(255),
  maxBytes: z.coerce.number().int().min(1),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  indexVersion: z.string().min(1).max(200).optional(),
})

export type IngestRequest = z.infer<typeof ingestRequest>
