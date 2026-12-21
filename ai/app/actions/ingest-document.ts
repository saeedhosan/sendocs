import { embedMany } from 'ai'

import { models } from '../providers/ai.js'
import { chunk } from '../services/chunker.js'
import { type ChunkScope, replaceChunks } from '../services/chunk-store.js'
import { download, FileTooLargeError } from '../services/downloader.js'
import { extract } from '../services/extractor.js'
import { ApiError } from '../support/errors.js'

export interface IngestInput extends ChunkScope {
  documentId: string
  generation: number
  mimeType: string
  downloadUrl: string
  maxBytes: number
}

export interface IngestResult {
  status: 'ready' | 'unsupported' | 'superseded'
  chunks: number
  model: string
}

async function fetchText(input: IngestInput) {
  try {
    return extract(await download(input.downloadUrl, input.maxBytes), input.mimeType)
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      return null
    }

    throw error
  }
}

async function embed(values: string[]): Promise<number[][]> {
  if (values.length === 0) {
    return []
  }

  const { embedding, embeddingOptions } = models()

  try {
    const result = await embedMany({ model: embedding, values, providerOptions: embeddingOptions, maxRetries: 3 })

    return result.embeddings
  } catch {
    throw new ApiError('ai_unavailable', 'The embedding provider is unavailable.', 503)
  }
}

/**
 * Download one document, extract its text, chunk and embed it, and store
 * the chunks for its generation. A file that cannot be read stores no
 * chunks and reports unsupported; an older generation never replaces a
 * newer one.
 */
export async function ingestDocument(input: IngestInput): Promise<IngestResult> {
  const model = models().embeddingModelName
  const scope = { ownerId: input.ownerId, requestId: input.requestId }
  const pages = await fetchText(input)
  const chunks = pages === null ? [] : chunk(pages)
  const vectors = await embed(chunks.map((item) => item.content))

  const stored = await replaceChunks(
    scope,
    input.documentId,
    input.generation,
    model,
    chunks.map((item, index) => ({ ...item, embedding: vectors[index] ?? [] })),
  )

  if (stored === 'superseded') {
    return { status: 'superseded', chunks: 0, model }
  }

  return { status: pages === null ? 'unsupported' : 'ready', chunks: chunks.length, model }
}
