import type { FastifyBaseLogger } from 'fastify'\n\nimport type { AnswerRequest } from '../http/validators/answer.js'
import { type AnswerEvent, answer } from '../services/answerer.js'
import { retrieve } from '../services/retriever.js'

/**
 * Find the best excerpts of one request for a question, then stream the
 * cited answer. Retrieval runs first, so its failures can still be sent
 * as a normal error response.
 */
export async function answerQuestion(input: AnswerRequest, signal?: AbortSignal): Promise<AsyncGenerator<AnswerEvent>> {
  const hits = await retrieve(input)

  return answer(input.question, hits, signal)
}
