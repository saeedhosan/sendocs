import { randomUUID } from 'node:crypto'

import { simulateReadableStream } from 'ai'
import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'

import { models, useModels } from '../../app/providers/ai.js'
import { type ChunkScope, replaceChunks } from '../../app/services/chunk-store.js'
import { indexVersionFor } from '../../app/support/index-version.js'
import { buildApp } from '../../bootstrap/app.js'

const auth = { authorization: 'Bearer test-service-token' }
const vector = Array.from({ length: 1536 }, (_, index) => (index === 0 ? 1 : 0))

let chat: MockLanguageModelV4

function useModelsReplying(deltas: string[], failEmbedding = false): void {
  const embedding = new MockEmbeddingModelV4({
    modelId: 'mock-embedding',
    doEmbed: ({ values }) =>
      failEmbedding
        ? Promise.reject(new Error('provider down'))
        : Promise.resolve({ embeddings: values.map(() => vector), warnings: [] }),
  })

  chat = new MockLanguageModelV4({
    doStream: () =>
      Promise.resolve({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            ...deltas.map((delta) => ({ type: 'text-delta' as const, id: '1', delta })),
            { type: 'text-end', id: '1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: 5, text: 5, reasoning: undefined },
              },
            },
          ],
        }),
      }),
  })

  useModels({ ...models(), chat, embedding, embeddingModelName: 'mock/mock-embedding' })
}

async function store(scope: ChunkScope, content: string): Promise<string> {
  const documentId = randomUUID()

  await replaceChunks(scope, documentId, 1, indexVersionFor('mock/mock-embedding', 1536, 1), [
    { position: 1, page: 3, content, tokenCount: 5, embedding: vector },
  ])

  return documentId
}

/** Parse a text/event-stream body into its events. */
function events(body: string): { event: string; data: unknown }[] {
  return body
    .split('\n\n')
    .filter((block) => block.trim() !== '')
    .map((block) => {
      const [eventLine = '', dataLine = ''] = block.split('\n')

      return { event: eventLine.replace('event: ', ''), data: JSON.parse(dataLine.replace('data: ', '')) as unknown }
    })
}

describe('POST /v1/answer', () => {
  const app = buildApp()
  const scope = { ownerId: randomUUID(), requestId: randomUUID() }

  const ask = (body: unknown, headers: Record<string, string> = auth) =>
    app.inject({ method: 'POST', url: '/v1/answer', payload: body as object, headers })

  const payload = (overrides: Record<string, unknown> = {}) => ({
    ...scope,
    documentIds: [] as string[],
    question: 'When is rent due?',
    ...overrides,
  })

  beforeEach(() => {
    useModelsReplying(['Rent is due on the 1st [1].'])
  })

  afterEach(() => {
    useModels()
  })

  afterAll(async () => {
    await app.close()
  })

  it('refuses a caller without the service token', async () => {
    const response = await ask(payload(), { authorization: 'Bearer wrong' })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toMatchObject({ error: { code: 'unauthenticated' } })
  })

  it.each([
    ['an empty question', { question: '   ' }],
    ['a question over 500 characters', { question: 'a'.repeat(501) }],
    ['a document id that is not a UUID', { documentIds: ['nope'] }],
    ['a file with an unknown field', { files: [{ label: 'Invoice', fileName: 'a.pdf', type: 'application/pdf', sizeBytes: 1, uploadedAt: '2026-12-30T10:00:00+00:00', status: 'ready', selected: true, storageKey: 'private/a' }] }],
    ['a malformed earlier turn', { history: [{ question: 'Rent?' }] }],
    ['an unknown field', { model: 'gpt-expensive' }],
  ])('rejects %s', async (_name, overrides) => {
    const response = await ask(payload(overrides))

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({ error: { code: 'validation_failed' } })
  })

  it('streams a cited answer as Server-Sent Events', async () => {
    const documentId = await store(scope, 'Rent is due on the 1st of each month.')

    const response = await ask(payload({ documentIds: [documentId] }))

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('text/event-stream; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-cache')
    expect(response.headers['x-accel-buffering']).toBe('no')
    expect(events(response.body)).toEqual([
      { event: 'stage', data: { stage: 'thinking' } },
      { event: 'citation', data: { n: 1, documentId, page: 3 } },
      { event: 'token', data: { text: 'Rent is due on the 1st [1].' } },
      { event: 'done', data: { found: true, citations: [1] } },
    ])
  })

  it('gives the chat model the earlier conversation, without streaming it back', async () => {
    const documentId = await store(scope, 'Rent is due on the 1st of each month.')

    const response = await ask(payload({ documentIds: [documentId], history: [{ question: 'How much is rent?', answer: 'It is $900 [2].' }] }))

    expect(events(response.body).at(-1)).toEqual({ event: 'done', data: { found: true, citations: [1] } })
    expect(response.body).not.toContain('$900')
    expect(JSON.stringify(chat.doStreamCalls[0]?.prompt)).toContain('It is $900.')
  })

  it('never answers when nothing matches', async () => {
    const response = await ask(payload())

    expect(events(response.body)).toEqual([
      { event: 'stage', data: { stage: 'thinking' } },
      { event: 'done', data: { found: false, citations: [] } },
    ])
    expect(chat.doStreamCalls).toHaveLength(0)
  })

  it('sends no other owner’s text when nothing matches', async () => {
    const theirs = await store({ ownerId: randomUUID(), requestId: scope.requestId }, 'Their secret.')

    await ask(payload({ documentIds: [theirs] }))

    expect(chat.doGenerateCalls).toHaveLength(1)
    expect(JSON.stringify(chat.doGenerateCalls[0]?.prompt)).not.toContain('Their secret.')
  })

  it('never answers from another owner’s chunks, even with their document id', async () => {
    const theirs = await store({ ownerId: randomUUID(), requestId: scope.requestId }, 'Their secret.')

    const response = await ask(payload({ documentIds: [theirs] }))

    expect(events(response.body)).toEqual([
      { event: 'stage', data: { stage: 'thinking' } },
      { event: 'done', data: { found: false, citations: [] } },
    ])
    expect(chat.doStreamCalls).toHaveLength(0)
  })

  it('sends no ids or text beyond the document id, page, and answer', async () => {
    const documentId = await store(scope, 'Rent is due on the 1st of each month.')

    const response = await ask(payload({ documentIds: [documentId] }))

    expect(response.body).not.toContain(scope.ownerId)
    expect(response.body).not.toContain('Rent is due on the 1st of each month.')
  })

  it('answers 503 in the envelope when the embedding provider fails', async () => {
    useModelsReplying([], true)
    const documentId = await store(scope, 'Some text.')

    const response = await ask(payload({ documentIds: [documentId] }))

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({ error: { code: 'ai_unavailable' } })
  })
})
