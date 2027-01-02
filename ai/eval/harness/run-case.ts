import type { FastifyBaseLogger } from 'fastify'

import { answer } from '../../app/services/answerer.js'
import { type SearchHit, replaceChunks } from '../../app/services/chunk-store.js'
import { retrieve } from '../../app/services/retriever.js'
import { countTokens } from '../../app/support/tokens.js'
import { type EvaluationCase, type EvaluationFile, filesOf } from '../datasets/loader.js'
import type { CaseModels } from './models.js'

/** Everything a case produced, for scorer/score-case.ts to judge. */
export interface CaseOutcome {
  files: EvaluationFile[]
  /** The excerpts the chat model read, best first. */
  hits: SearchHit[]
  /** The text streamed to the owner. */
  answer: string
  /** What the owner is told when nothing was found. */
  message: string
  /** Undefined when the answer never finished. */
  found: boolean | undefined
  citations: { n: number; documentId: string; page: number | null }[]
  /** Every prompt sent to the chat model. */
  prompts: unknown[]
  /** Over several files, how close every chunk is, also those that search dropped. Real embeddings only. */
  similarities: { relevant: boolean; score: number }[]
  /** How many texts were embedded, for the free tier's limits. */
  embeddedTexts: number
}

export interface CaseScope {
  ownerId: string
  /** Owns the files a case marks as someone else's. */
  otherOwnerId: string
  requestId: string
}

/** Store a case's files, then retrieve and answer its question as the service does. */
export async function runCase(item: EvaluationCase, source: CaseModels, { ownerId, otherOwnerId, requestId }: CaseScope, logger: FastifyBaseLogger): Promise<CaseOutcome> {
  const files = filesOf(item)
  const scopeOf = (file: EvaluationFile) => ({ ownerId: file.owner === 'other' ? otherOwnerId : ownerId, requestId })
  // A search embeds the question, and a follow-up also its earlier questions.
  let embeddedTexts = 1 + item.history.length

  source.start(item)
  for (const file of files) {
    const { embeddings, embedded } = await source.embed(file, scopeOf(file))
    embeddedTexts += embedded
    await replaceChunks(scopeOf(file), file.documentId, 1, source.indexVersion, file.chunks.map((chunk, index) => {
      const embedding = embeddings[index]
      if (!embedding) throw new Error(`Missing embedding for ${item.id} chunk ${String(index)}.`)

      return { position: index + 1, page: chunk.page, content: chunk.content, tokenCount: countTokens(chunk.content), embedding }
    }))
  }

  const hits = await retrieve({ ownerId, requestId, documentIds: files.map((file) => file.documentId), question: item.question, history: item.history }, logger)
  const own = files.filter((file) => file.owner === 'same')
  const { similarity } = source
  const similarities = similarity === undefined || own.length < 2
    ? []
    : own.flatMap((file) => file.chunks.map((chunk) => ({ relevant: chunk.relevant, score: similarity(chunk.content) })))
  const outcome: CaseOutcome = { files, hits, similarities, answer: '', message: '', found: undefined, citations: [], prompts: source.prompts, embeddedTexts }
  for await (const event of answer(item.question, hits, undefined, { ownerId, requestId, correlationId: requestId }, logger, item.history)) {
    if (event.event === 'token') outcome.answer += event.data.text
    if (event.event === 'citation') outcome.citations.push(event.data)
    if (event.event === 'done') {
      outcome.found = event.data.found
      outcome.message = event.data.message ?? ''
    }
  }

  return outcome
}
