import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

/*
| The evaluation dataset (cases.json), shared by `bun run eval` and the
| retrieval benchmark. Bump its "version" whenever a case or a document
| changes; reports also record a hash of the content.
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
  similarity: z.number().min(0).max(1).optional(),
  /** Chunks naming the same document are stored as one file; without it, each chunk is a file of its own. */
  document: z.string().min(1).optional()
})
/** A fact, or a list of wordings of it of which any one counts. */
const factSchema = z.union([z.string().min(1).transform((fact) => [fact]), z.array(z.string().min(1)).min(1)])
const evaluationCaseSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  question: z.string().min(1),
  /** Earlier exchanges. With them, the mock finds relevant chunks only through the conversation. */
  history: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
  chunks: z.array(evaluationChunkSchema).min(1),
  expected: z.object({
    answerable: z.boolean(),
    facts: z.array(factSchema),
    sourcePage: z.number().int().optional(),
    /** Each fact with the page its sentence must cite. By default, every fact on `sourcePage`. */
    claims: z.array(z.object({ fact: factSchema, page: z.number().int() })).optional(),
    /** What a partial answer must say the file does not hold. */
    missing: z.array(factSchema).optional(),
    /** What the reply to an unanswered question must mention. */
    message: z.array(factSchema).optional()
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
const evaluationCasesSchema = z.array(evaluationCaseSchema).min(1).superRefine((items, context) => {
  const ids = new Set<string>()
  items.forEach((item, index) => {
    if (ids.has(item.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Duplicate case id.' })
    ids.add(item.id)
  })
})
export type EvaluationCase = z.infer<typeof evaluationCaseSchema>
export type EvaluationChunk = z.infer<typeof evaluationChunkSchema>

const datasetSchema = z.object({
  version: z.number().int().min(1),
  /** Longer files that several cases ask about, one string per page. */
  documents: z.record(z.string(), z.array(z.string().min(1)).min(1)),
  /** A case holds its own `chunks`, or names a `document` and its `relevantPages`. */
  cases: z.array(z.looseObject({
    document: z.string().optional(),
    relevantPages: z.array(z.number().int()).default([])
  }))
})
export interface Dataset {
  version: number
  hash: string
  cases: EvaluationCase[]
}

export function parseDataset(json: string): Dataset {
  const { version, documents, cases } = datasetSchema.parse(JSON.parse(json))
  const expanded = cases.map(({ document, relevantPages, ...item }) => {
    if (document === undefined) return item
    const pages = documents[document]
    if (!pages) throw new Error(`Unknown evaluation document "${document}".`)
    if (relevantPages.some((page) => page < 1 || page > pages.length)) {
      throw new Error(`A relevant page is outside the evaluation document "${document}".`)
    }

    return {
      ...item,
      chunks: pages.map((content, index) => ({ content, page: index + 1, relevant: relevantPages.includes(index + 1), document }))
    }
  })

  return {
    version,
    hash: createHash('sha256').update(json).digest('hex').slice(0, 12),
    cases: evaluationCasesSchema.parse(expanded)
  }
}

export function loadDataset(): Dataset {
  return parseDataset(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'))
}

export interface EvaluationFile {
  documentId: string
  owner: 'same' | 'other'
  chunks: EvaluationChunk[]
}

/** The files a case stores, each with a new document id. */
export function filesOf(item: EvaluationCase): EvaluationFile[] {
  const files = new Map<string, EvaluationFile>()
  for (const [index, chunk] of item.chunks.entries()) {
    const owner = chunk.owner ?? 'same'
    const key = `${owner}:${chunk.document ?? `#${String(index)}`}`
    const file = files.get(key) ?? { documentId: randomUUID(), owner, chunks: [] }
    file.chunks.push(chunk)
    files.set(key, file)
  }

  return [...files.values()]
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
