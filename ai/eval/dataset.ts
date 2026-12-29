import { readFileSync } from 'node:fs'
import { z } from 'zod'

/*
| The evaluation dataset (cases.json), shared by `bun run eval` and the
| retrieval benchmark.
*/

const evaluationChunkSchema = z.object({
  content: z.string().min(1),
  page: z.number().int().nullable(),
  relevant: z.boolean(),
  owner: z.enum(['same', 'other']).optional(),
  /**
   * The mock embedding's similarity to the question, for a case where an
   * embedding misses an exact word. By default 1 when relevant, else 0.2.
   */
  similarity: z.number().min(0).max(1).optional()
})
const evaluationCaseSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  question: z.string().min(1),
  /** Earlier exchanges. With them, the mock finds relevant chunks only through the conversation. */
  history: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
  chunks: z.array(evaluationChunkSchema).min(1),
  expected: z.object({
    answerable: z.boolean(),
    facts: z.array(z.string()),
    sourcePage: z.number().int().optional(),
    /** Each fact with the page its sentence must cite. By default, every fact on `sourcePage`. */
    claims: z.array(z.object({ fact: z.string().min(1), page: z.number().int() })).optional(),
    /** What the reply to an unanswered question must mention. */
    message: z.array(z.string()).optional()
  }),
  mockAnswer: z.string(),
  /** The model's reply when an answer is withdrawn or nothing was found. */
  mockGuidance: z.string().optional(),
  /** Text that must never reach the model unescaped. */
  forbiddenInPrompt: z.array(z.string()).optional(),
  forbidden: z.array(z.string()).optional()
}).superRefine((item, context) => {
  const relevant = item.chunks.filter((chunk) => chunk.relevant && chunk.owner !== 'other')
  if (item.expected.answerable && (relevant.length === 0 || item.expected.sourcePage === undefined)) {
    context.addIssue({ code: 'custom', message: 'Answerable cases need a relevant source and expected page.' })
  }
  if (!item.expected.answerable && relevant.length > 0) {
    context.addIssue({ code: 'custom', message: 'Not-found cases must not contain a relevant source.' })
  }
})
export const evaluationCasesSchema = z.array(evaluationCaseSchema).min(1).superRefine((items, context) => {
  const ids = new Set<string>()
  items.forEach((item, index) => {
    if (ids.has(item.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Duplicate case id.' })
    ids.add(item.id)
  })
})
export type EvaluationCase = z.infer<typeof evaluationCaseSchema>
export type EvaluationChunk = z.infer<typeof evaluationChunkSchema>

export function loadCases(): EvaluationCase[] {
  return evaluationCasesSchema.parse(JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8')))
}

/** The similarity the mock embedding gives a chunk. */
export function mockSimilarity(chunk: EvaluationChunk): number {
  return chunk.similarity ?? (chunk.relevant ? 1 : 0.2)
}

/** A unit vector whose cosine similarity to the mock question vector is `score`. */
export function vector(score: number, dimensions: number): number[] {
  const values = Array.from({ length: dimensions }, () => 0)
  values[0] = score
  values[1] = Math.sqrt(1 - score * score)
  return values
}
