import { z } from 'zod'

/**
 * Body of POST /v1/answer. The API resolves the owner from the session
 * and lists the request's ready documents; only those are searched.
 * Unknown fields are rejected.
 */
export const answerRequest = z.strictObject({
  requestId: z.uuid(),
  ownerId: z.uuid(),
  documentIds: z.array(z.uuid()).max(1000),
  question: z.string().trim().min(1).max(500),
})

export type AnswerRequest = z.infer<typeof answerRequest>
