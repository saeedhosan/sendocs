import { randomUUID } from 'node:crypto'

import { afterAll, describe, expect, it } from 'vitest'

import type { DocumentText } from '../../app/actions/read-document-text.js'
import { type ChunkScope, deleteChunks, replaceChunks } from '../../app/services/chunk-store.js'
import { type Page, chunk } from '../../app/services/chunker.js'
import { activeIndexVersion } from '../../app/services/index-versions.js'
import { indexVersionFor } from '../../app/support/index-version.js'
import { buildApp } from '../../bootstrap/app.js'

const checksum = 'a'.repeat(64)

function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `Row ${String(index)}: rent paid, 1,250.00`).join('\n')
}

describe('POST /v1/documents/text', () => {
  const app = buildApp()

  const store = async (pages: Page[], version?: string) => {
    const scope: ChunkScope = { ownerId: randomUUID(), requestId: randomUUID() }
    const documentId = randomUUID()
    const index = version === undefined ? await activeIndexVersion() : indexVersionFor(version, 1536, 1)
    const embedding = Array.from({ length: index.dims }, () => 0.1)
    await replaceChunks(scope, documentId, 1, index, chunk(pages).map((item) => ({ ...item, embedding })), checksum)

    return { ...scope, documentId, checksum }
  }

  const read = (payload: Record<string, unknown>, token = 'test-service-token') =>
    app.inject({ method: 'POST', url: '/v1/documents/text', payload, headers: { authorization: `Bearer ${token}` } })

  afterAll(async () => {
    await app.close()
  })

  it('returns the text by page, without the overlap of its chunks', async () => {
    const pages = [
      { page: 1, text: lines(150) },
      { page: 2, text: 'Signed by both parties.' },
    ]
    expect(chunk(pages).length).toBeGreaterThan(2)

    const response = await read(await store(pages))

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ pages, nextPosition: null })
  })

  it('returns a long file in parts that join to its text', async () => {
    const text = lines(1500)
    const document = await store([{ page: null, text }])
    const parts: string[] = []
    let position: number | null = 1

    while (position !== null) {
      const part: DocumentText = (await read({ ...document, position })).json()
      expect(part.pages).toHaveLength(1)
      parts.push(part.pages[0]?.text ?? '')
      position = part.nextPosition
    }

    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('')).toBe(text)
  })

  it.each(['ownerId', 'requestId', 'documentId'])('finds nothing under another %s', async (field) => {
    const document = await store([{ page: 1, text: 'Secret' }])

    const response = await read({ ...document, [field]: randomUUID() })

    expect(response.statusCode).toBe(404)
    expect(response.json()).toMatchObject({ error: { code: 'text_not_found' } })
  })

  it('finds nothing for another version of the file', async () => {
    const document = await store([{ page: 1, text: 'Secret' }])

    expect((await read({ ...document, checksum: 'b'.repeat(64) })).statusCode).toBe(404)
  })

  it('finds nothing in an index that is not active', async () => {
    const document = await store([{ page: 1, text: 'Secret' }], 'test/other-model')

    expect((await read(document)).statusCode).toBe(404)
  })

  it('finds nothing after the document was deleted', async () => {
    const document = await store([{ page: 1, text: 'Secret' }])
    await deleteChunks('document', document.documentId)

    expect((await read(document)).statusCode).toBe(404)
  })

  it('finds nothing past the end', async () => {
    const document = await store([{ page: 1, text: 'Secret' }])

    expect((await read({ ...document, position: 2 })).statusCode).toBe(404)
  })

  it('needs the service token and a valid body', async () => {
    const document = await store([{ page: 1, text: 'Secret' }])

    expect((await read(document, 'wrong')).statusCode).toBe(401)
    expect((await read({ ...document, position: 0 })).statusCode).toBe(422)
    expect((await read({ ...document, checksum: undefined })).statusCode).toBe(422)
  })
})
