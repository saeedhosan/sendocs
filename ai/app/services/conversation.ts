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

/**
 * The texts to search with: the question alone, and after its latest
 * earlier questions, so "and the month before?" finds what it is about.
 */
export function searchTexts(question: string, history: Turn[] = []): string[] {
  const earlier = history.slice(-config.conversation.searchQuestions).map((turn) => turn.question)

  return earlier.length === 0 ? [question] : [question, [...earlier, question].join('\n')]
}
