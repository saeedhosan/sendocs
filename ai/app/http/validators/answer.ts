import { z } from 'zod'

const file = z.strictObject({
  label: z.string().max(200),
  fileName: z.string().max(255),
  type: z.string().max(255),
  sizeBytes: z.number().int().nonnegative(),
  uploadedAt: z.string().max(40),
  status: z.string().max(20),
  /** Whether the chat is about this file. */
  selected: z.boolean(),
})

export type RequestFile = z.infer<typeof file>

/**
 * Body of POST /v1/answer. The API resolves the owner from the session
 * and lists the request's ready documents; only those are searched.
 * `history` is the saved chat about the file, oldest first. `files` is
 * the request's files enabled for Ask AI. Unknown fields are rejected.
 */
export const answerRequest = z.strictObject({
  requestId: z.uuid(),
  ownerId: z.uuid(),
  documentIds: z.array(z.uuid()).max(1000),
  question: z.string().trim().min(1).max(500),
  history: z.array(z.strictObject({ question: z.string().max(2000), answer: z.string().max(10_000) })).max(30).default([]),
  files: z.array(file).max(50).default([]),
})

export type AnswerRequest = z.infer<typeof answerRequest>
