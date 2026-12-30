import type { FastifyBaseLogger } from 'fastify'

import type { AnswerRequest } from '../http/validators/answer.js'
import { type AnswerEvent, answer } from '../services/answerer.js'
import { checkBudget } from '../services/budget.js'
import { recentTurns } from '../services/conversation.js'
import { retrieve } from '../services/retriever.js'

/**
 * Find the best excerpts of one request for a question, then stream the
 * cited answer. Retrieval runs first, so its failures can still be sent
 * as a normal error response.
 */
export async function answerQuestion(input: AnswerRequest, signal?: AbortSignal, logger?: FastifyBaseLogger, correlationId = input.requestId): Promise<AsyncGenerator<AnswerEvent>> {
  await checkBudget(input.ownerId)

  const hits = await retrieve(input, logger)

  return answer(input.question, hits, signal, { ownerId: input.ownerId, requestId: input.requestId, correlationId }, logger, recentTurns(input.history), input.files)
}
