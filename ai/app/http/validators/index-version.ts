import { z } from 'zod'

/**
 * Body of POST /v1/index/activate and /v1/index/prune: one index version
 * id, such as "openai/text-embedding-3-small@1536/p1".
 */
export const indexVersionRequest = z.strictObject({
  indexVersion: z.string().min(1).max(200),
})
