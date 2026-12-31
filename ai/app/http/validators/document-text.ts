import { z } from 'zod'

/**
 * Body of POST /v1/documents/text. The checksum is the file's SHA-256 as
 * the API stored it; "position" is the nextPosition of an earlier call.
 */
export const documentTextRequest = z.strictObject({
  documentId: z.uuid(),
  requestId: z.uuid(),
  ownerId: z.uuid(),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  position: z.number().int().min(1).max(1_000_000).default(1),
})

export type DocumentTextRequest = z.infer<typeof documentTextRequest>
