import config from '../../config/ai.js'
import { countTokens } from '../support/tokens.js'

export interface Page {
  /** Page number from 1, or null for formats without pages. */
  page: number | null
  text: string
}

export interface Chunk {
  position: number
  page: number | null
  content: string
  tokenCount: number
}

interface Word {
  text: string
  tokens: number
}

function words(text: string): Word[] {
  return (text.match(/\S+\s*/g) ?? []).map((word) => ({ text: word, tokens: countTokens(word) }))
}

function join(window: Word[]): string {
  return window
    .map((word) => word.text)
    .join('')
    .trim()
}

/**
 * Split pages into chunks of about `size` tokens, each starting with the
 * last `overlap` tokens of the one before. A chunk never crosses a page,
 * so every citation points at one page. Positions count from 1 across
 * the whole document.
 */
export function chunk(pages: Page[], size = config.chunks.size, overlap = config.chunks.overlap): Chunk[] {
  const chunks: Chunk[] = []

  const push = (page: number | null, window: Word[]): void => {
    const content = join(window)

    if (content !== '') {
      chunks.push({ position: chunks.length + 1, page, content, tokenCount: countTokens(content) })
    }
  }

  for (const { page, text } of pages) {
    const all = words(text)
    let start = 0

    while (start < all.length) {
      let end = start
      let tokens = 0

      // Take words up to the size; a single oversized word still makes a chunk.
      while (end < all.length && (end === start || tokens + (all[end]?.tokens ?? 0) <= size)) {
        tokens += all[end]?.tokens ?? 0
        end++
      }

      push(page, all.slice(start, end))

      if (end >= all.length) {
        break
      }

      // Step back over the last words for the overlap, always moving forward.
      let next = end
      let carried = 0

      while (next > start + 1 && carried + (all[next - 1]?.tokens ?? 0) <= overlap) {
        carried += all[next - 1]?.tokens ?? 0
        next--
      }

      start = next
    }
  }

  return chunks
}
