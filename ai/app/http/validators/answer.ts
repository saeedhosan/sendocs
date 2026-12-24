import { z } from 'zod'

/**
 * Body of POST /v1/answer. The API resolves the owner from the session
 * and lists the request's ready documents; only those are searched.
 * `history` is the saved chat about the file, oldest first. Unknown
 * fields are rejected.
 */
export const answerRequest = z.strictObject({
  requestId: z.uuid(),
  ownerId: z.uuid(),
  documentIds: z.array(z.uuid()).max(1000),
  question: z.string().trim().min(1).max(500),
  history: z.array(z.strictObject({ question: z.string().max(2000), answer: z.string().max(10_000) })).max(30).default([]),
})

export type AnswerRequest = z.infer<typeof answerRequest>
