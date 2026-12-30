import { z } from 'zod'

/**
 * Body of POST /v1/reembed: a document an index migration needs in a new
 * index version, without its file. The checksum is the file's SHA-256 as
 * the API stored it.
 */
export const reembedRequest = z.strictObject({
  documentId: z.uuid(),
  requestId: z.uuid(),
  ownerId: z.uuid(),
  generation: z.number().int().min(1),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  indexVersion: z.string().min(1).max(200),
})

export type ReembedRequest = z.infer<typeof reembedRequest>
