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
 * How many of a chunk's last words the next chunk repeats: as many as fit
 * in `overlap` tokens, but never all of them, so chunking moves forward.
 */
function overlapLength(window: Word[], overlap: number): number {
  let length = 0
  let carried = 0

  while (length < window.length - 1) {
    carried += window[window.length - 1 - length]?.tokens ?? 0

    if (carried > overlap) {
      break
    }

    length++
  }

  return length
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

      start = end - overlapLength(all.slice(start, end), overlap)
    }
  }

  return chunks
}

/**
 * The text a chunk adds to the one before it on the same page, starting
 * with the whitespace between them, so joining the results gives the page's
 * text back. The repeat is worked out as chunk() did it: only looking for
 * the longest match would also drop real text that repeats itself, such as
 * equal rows. Chunks made with another overlap fall back to that match.
 */
export function withoutOverlap(previous: string, next: string, overlap = config.chunks.overlap): string {
  const before = words(previous)
  const after = words(next)
  let longest: number | undefined
  let repeated: number | undefined

  for (let length = Math.min(before.length, after.length); length > 0 && repeated === undefined; length--) {
    const tail = before.slice(-length)

    if (!tail.every((word, index) => word.text.trimEnd() === after[index]?.text.trimEnd())) {
      continue
    }

    longest ??= length

    // A stored chunk is trimmed; the repeat still has its last word's whitespace.
    const last = after[length - 1]

    if (last !== undefined && overlapLength([...before.slice(0, -1), last], overlap) === length) {
      repeated = length
    }
  }

  const length = repeated ?? longest ?? 0
  const gap = /\s*$/.exec(after[length - 1]?.text ?? ' ')?.[0] ?? ''
  const added = join(after.slice(length))

  return added === '' ? '' : gap + added
}
