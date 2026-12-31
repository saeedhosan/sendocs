import config from '../../config/ai.js'
import type { DocumentTextRequest } from '../http/validators/document-text.js'
import { textsBetween } from '../services/chunk-store.js'
import { type Page, withoutOverlap } from '../services/chunker.js'
import { activeIndexVersion } from '../services/index-versions.js'
import { ApiError } from '../support/errors.js'

export interface DocumentText {
  pages: Page[]
  /** Where the next call continues, or null at the end. */
  nextPosition: number | null
}

/**
 * Part of a document's text, put back together from its stored chunks
 * without their overlap. A page cut by the limit continues in the next
 * part under the same number, so joining its texts gives the page back.
 */
export async function readDocumentText({ documentId, checksum, position, ...scope }: DocumentTextRequest): Promise<DocumentText> {
  const { id } = await activeIndexVersion()
  const last = position + config.text.chunks - 1

  // The chunk before is read too, to know what the first one repeats.
  const chunks = await textsBetween(scope, documentId, checksum, id, position - 1, last)
  const pages: Page[] = []

  for (const [index, chunk] of chunks.entries()) {
    if (chunk.position < position) {
      continue
    }

    const previous = chunks[index - 1]
    const text = previous?.page === chunk.page ? withoutOverlap(previous.content, chunk.content) : chunk.content
    const open = pages.at(-1)

    if (open?.page === chunk.page) {
      open.text += text
    } else {
      pages.push({ page: chunk.page, text })
    }
  }

  if (pages.length === 0) {
    throw new ApiError('text_not_found', 'The text of this file is not stored.', 404)
  }

  return { pages, nextPosition: last < (chunks[0]?.total ?? 0) ? last + 1 : null }
}
