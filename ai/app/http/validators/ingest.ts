import { z } from 'zod'

/**
 * Body of POST /v1/ingest. The owner and request ids come from the API,
 * which resolved them from the session; a call without them is rejected
 * before any query runs. Unknown fields are rejected.
 */
export const ingestRequest = z.strictObject({
  documentId: z.uuid(),
  requestId: z.uuid(),
  ownerId: z.uuid(),
  generation: z.int().min(1),
  mimeType: z.string().min(1).max(255),
  downloadUrl: z.string().min(1).max(4096),
  maxBytes: z.int().min(1),
})

export type IngestRequest = z.infer<typeof ingestRequest>
