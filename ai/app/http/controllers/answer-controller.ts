import type { FastifyReply, FastifyRequest } from 'fastify'

import { answerQuestion } from '../../actions/answer-question.js'
import { eventStreamHeaders, formatEvent } from '../../support/sse.js'
import { validate } from '../../support/validate.js'
import { answerRequest } from '../validators/answer.js'

/**
 * POST /v1/answer: stream a cited answer as Server-Sent Events. Errors
 * before the stream starts use the normal envelope; if the API hangs up,
 * the model call is cancelled.
 */
export async function answer(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const input = validate(answerRequest, request.body)
  const abort = new AbortController()
  const events = await answerQuestion(input, abort.signal, request.log, request.id)
  const response = reply.raw

  response.on('close', () => {
    if (!response.writableFinished) {
      abort.abort()
    }
  })

  reply.hijack()
  response.writeHead(200, eventStreamHeaders)

  for await (const event of events) {
    if (abort.signal.aborted) {
      break
    }

    response.write(formatEvent(event))
  }

  response.end()
}
