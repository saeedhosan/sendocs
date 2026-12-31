import config from '../../config/ai.js'
import { countTokens } from '../support/tokens.js'

/** An earlier question about the same file and the reply the owner saw. */
export interface Turn {
  question: string
  answer: string
}

/**
 * The newest turns that fit the token budget, oldest first. Older turns
 * are dropped whole, so a long chat costs no more than the budget.
 */
export function recentTurns(history: Turn[], maxTokens = config.conversation.maxTokens): Turn[] {
  let left = maxTokens
  let start = history.length

  while (start > 0) {
    const turn = history[start - 1]
    left -= turn === undefined ? 0 : countTokens(turn.question) + countTokens(turn.answer)

    if (left < 0) {
      break
    }

    start -= 1
  }

  return history.slice(start)
}

/** The most of the last reply that is searched with, in characters. */
const maxReplyLength = 1000

/** A question without case, spacing, and punctuation, to spot one asked again. */
function normalized(question: string): string {
  return question.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

/** The earlier questions, each only once, without those that repeat the new one. */
function distinctQuestions(question: string, history: Turn[]): string[] {
  const latest = new Map<string, string>()

  for (const turn of history) {
    const key = normalized(turn.question)

    // Set again, a repeated question moves to its latest place.
    latest.delete(key)
    latest.set(key, turn.question)
  }

  latest.delete(normalized(question))

  return [...latest.values()]
}

/**
 * The texts to search with: the question alone, and after its latest
 * earlier questions, so "and the month before?" finds what it is about.
 *
 * With contextual replies on, a repeated question counts once, so asking it
 * again does not push the topic out. When the last reply asked something
 * back, it is searched too, so "yes" or "the second one" finds what it offered.
 */
export function searchTexts(question: string, history: Turn[] = []): string[] {
  const { contextual } = config.answer
  const questions = contextual ? distinctQuestions(question, history) : history.map((turn) => turn.question)
  const earlier = questions.slice(-config.conversation.searchQuestions)
  const reply = contextual ? (history.at(-1)?.answer ?? '') : ''

  return [
    question,
    ...(earlier.length === 0 ? [] : [[...earlier, question].join('\n')]),
    ...(/[?？؟]/u.test(reply) ? [`${reply.slice(-maxReplyLength)}\n${question}`] : []),
  ]
}
