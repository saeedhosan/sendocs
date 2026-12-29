import { z } from 'zod'

/**
 * Body of POST /v1/ingest. The owner and request ids come from the API,
 * which resolved them from the session; a call without them is rejected
 * before any query runs. Unknown fields are rejected. "indexVersion" is
 * sent only by an index migration; without it the active index is written.
 */
export const ingestRequest = z.strictObject({
  documentId: z.uuid(),
  requestId: z.uuid(),
  ownerId: z.uuid(),
  generation: z.int().min(1),
  mimeType: z.string().min(1).max(255),
  downloadUrl: z.string().min(1).max(4096),
  maxBytes: z.int().min(1),
  indexVersion: z.string().min(1).max(200).optional(),
})

export type IngestRequest = z.infer<typeof ingestRequest>

/**
 * Query of POST /v1/ingest when the API sends the file itself as an
 * application/octet-stream body: the same fields, without "downloadUrl".
 * Query values arrive as text, so the numbers are coerced.
 */
export const ingestFileQuery = z.strictObject({
  documentId: z.uuid(),
  requestId: z.uuid(),
  ownerId: z.uuid(),
  generation: z.coerce.number().int().min(1),
  mimeType: z.string().min(1).max(255),
  maxBytes: z.coerce.number().int().min(1),
  indexVersion: z.string().min(1).max(200).optional(),
})

export type IngestFileQuery = z.infer<typeof ingestFileQuery>
