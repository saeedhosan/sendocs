import { randomUUID } from 'node:crypto'

import { APICallError, embedMany, generateText, simulateReadableStream, streamText } from 'ai'
import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { spend } from '../../app/models/spend.js'
import { usageEvents } from '../../app/models/usage-event.js'
import { models, useModels } from '../../app/providers/ai.js'
import * as database from '../../app/providers/database.js'
import { answer } from '../../app/services/answerer.js'
import { deleteChunks } from '../../app/services/chunk-store.js'
import { guardedChat, guardedEmbedding, refusal, unpricedModels } from '../../app/services/spend-guard.js'
import { buildApp } from '../../bootstrap/app.js'
import config from '../../config/ai.js'

const { db } = database
const hour = 60 * 60 * 1000
const usage = (input: number | undefined, output: number | undefined) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
})
const vector = Array.from({ length: 1536 }, () => 0.01)
const defaults = { budgets: { ...config.budgets }, prices: { ...config.prices } }
const chatModel = 'openai/gpt-6-luna'

function useChat(result: Error | ReturnType<typeof usage>, before: () => Promise<void> = () => Promise.resolve()): MockLanguageModelV4 {
  const chat = new MockLanguageModelV4({
    doGenerate: async () => {
      await before()

      if (result instanceof Error) {
        throw result
      }

      return { content: [{ type: 'text', text: 'Hi' }], finishReason: { unified: 'stop', raw: 'stop' }, usage: result, warnings: [] }
    },
  })

  useModels({ ...models(), chat })

  return chat
}

const providerError = (statusCode?: number, isRetryable = false) =>
  new APICallError({ message: 'provider error', url: 'https://provider.test', requestBodyValues: {}, ...(statusCode === undefined ? {} : { statusCode }), isRetryable })

/** One call of at most 1,000 output tokens, so 1,000 to 2,000 micros at the price set below. */
const call = (ownerId: string, maxRetries = 0) =>
  generateText({ model: guardedChat({ ownerId }), prompt: 'Hello', maxOutputTokens: 1000, maxRetries })

const costs = async (ownerId: string) =>
  (await db().select().from(spend).where(eq(spend.ownerId, ownerId))).map((row) => row.costMicros)

const spent = (ownerId: string, dollars: number, createdAt = new Date()) =>
  db().insert(spend).values({ ownerId, costMicros: dollars * 1_000_000, createdAt })

describe('spend guard', () => {
  const app = buildApp()
  let ownerId: string

  beforeEach(async () => {
    ownerId = randomUUID()
    await db().delete(spend)
    config.prices[chatModel] = { inputPerMillion: 1, outputPerMillion: 1 }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    Object.assign(config.budgets, defaults.budgets)
    config.prices = { ...defaults.prices }
    useModels()
  })

  afterAll(async () => {
    await app.close()
  })

  it('reserves the highest cost before the call and keeps only the real cost after it', async () => {
    let during: number[] = []
    useChat(usage(10, 5), async () => {
      during = await costs(ownerId)
    })

    await call(ownerId)

    expect(during).toHaveLength(1)
    expect(during[0]).toBeGreaterThan(1000)
    expect(await costs(ownerId)).toEqual([15])
  })

  it('refuses a call that could pass the owner budget, without calling the provider', async () => {
    const chat = useChat(usage(10, 5))
    await spent(ownerId, 0.9995)

    const error: unknown = await call(ownerId).catch((thrown: unknown) => thrown)

    expect(refusal(error)).toMatchObject({ code: 'ai_budget_exceeded', status: 429 })
    expect(chat.doGenerateCalls).toHaveLength(0)
    expect(await costs(ownerId)).toEqual([999_500])

    // Another owner still has a budget.
    await expect(call(randomUUID())).resolves.toMatchObject({ text: 'Hi' })
  })

  it('refuses every owner once the total budget is used', async () => {
    const chat = useChat(usage(10, 5))
    await spent(randomUUID(), 10)

    await expect(call(ownerId)).rejects.toMatchObject({ code: 'ai_budget_exceeded' })
    expect(chat.doGenerateCalls).toHaveLength(0)
  })

  it('starts again at midnight UTC and drops rows older than yesterday', async () => {
    const now = new Date()
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    useChat(usage(10, 5))
    await spent(ownerId, 5, new Date(midnight - 1))
    await spent(ownerId, 7, new Date(midnight - 25 * hour))

    await call(ownerId)

    expect((await costs(ownerId)).sort((a, b) => a - b)).toEqual([15, 5_000_000])
  })

  it('never lets simultaneous calls pass the budget together', async () => {
    let release: () => void = () => undefined
    const finished = new Promise<void>((resolve) => (release = resolve))
    const chat = useChat(usage(10, 5), () => finished)
    // Room for three calls of 1,000 to 1,200 micros.
    config.budgets.ownerDaily = 0.0036

    const calls = Promise.allSettled(Array.from({ length: 10 }, () => call(ownerId)))
    await vi.waitFor(() => {
      expect(chat.doGenerateCalls).toHaveLength(3)
    })
    release()
    const results = await calls

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3)
    expect(chat.doGenerateCalls).toHaveLength(3)
    expect(await costs(ownerId)).toEqual([15, 15, 15])

    // The corrected costs leave room again.
    await expect(call(ownerId)).resolves.toBeDefined()
  })

  it('gives a reservation back when the provider answers with an error', async () => {
    useChat(providerError(500))

    await expect(call(ownerId)).rejects.toThrow('provider error')
    expect(await costs(ownerId)).toEqual([0])
  })

  it.each([
    ['the connection is lost', providerError()],
    ['the call times out', new DOMException('timeout', 'TimeoutError')],
    ['the provider reports no usage', usage(undefined, undefined)],
  ])('keeps the reservation when %s', async (_name, result) => {
    useChat(result)

    await call(ownerId).catch(() => undefined)

    const [cost] = await costs(ownerId)
    expect(cost).toBeGreaterThan(1000)
  })

  it('reserves every retry, and stops retrying when the budget is used', async () => {
    const chat = useChat(providerError(undefined, true))
    config.budgets.ownerDaily = 0.0015

    const error: unknown = await call(ownerId, 1).catch((thrown: unknown) => thrown)

    expect(refusal(error)).toMatchObject({ code: 'ai_budget_exceeded' })
    expect(chat.doGenerateCalls).toHaveLength(1)
  })

  it('refuses a model without a price, and allows one priced at zero', async () => {
    const chat = useChat(usage(10, 5))
    config.prices = {}

    await expect(call(ownerId)).rejects.toMatchObject({ code: 'ai_model_unpriced', status: 503 })
    expect(chat.doGenerateCalls).toHaveLength(0)
    expect(unpricedModels()).toEqual([chatModel, 'openai/text-embedding-3-small'])

    config.prices = { [chatModel]: { inputPerMillion: 0, outputPerMillion: 0 } }
    config.budgets.ownerDaily = 0

    await expect(call(ownerId)).resolves.toMatchObject({ text: 'Hi' })
  })

  it('refuses the call when the budget cannot be checked', async () => {
    const chat = useChat(usage(10, 5))
    vi.spyOn(db(), 'transaction').mockRejectedValue(new Error('database down'))

    await expect(call(ownerId)).rejects.toMatchObject({ code: 'ai_unavailable', status: 503 })
    expect(chat.doGenerateCalls).toHaveLength(0)
  })

  it('returns the reply and keeps the reservation when the cost cannot be corrected', async () => {
    useChat(usage(10, 5))
    vi.spyOn(db(), 'update').mockImplementation(() => {
      throw new Error('database down')
    })

    await expect(call(ownerId)).resolves.toMatchObject({ text: 'Hi' })
    const [cost] = await costs(ownerId)
    expect(cost).toBeGreaterThan(1000)
  })

  it('corrects a finished stream and keeps the reservation of one that was cut off', async () => {
    const useStream = (finished: boolean) => {
      const chat = new MockLanguageModelV4({
        doStream: () =>
          Promise.resolve({
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start' as const, id: '1' },
                { type: 'text-delta' as const, id: '1', delta: 'Hi' },
                ...(finished
                  ? [{ type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: 'stop' }, usage: usage(10, 5) }]
                  : [{ type: 'error' as const, error: new Error('cut off') }]),
              ],
            }),
          }),
      })
      useModels({ ...models(), chat })
    }
    const stream = async (owner: string) => {
      const result = streamText({ model: guardedChat({ ownerId: owner }), prompt: 'Hello', maxOutputTokens: 1000, maxRetries: 0, onError: () => undefined })
      await result.consumeStream()
    }

    useStream(true)
    await stream(ownerId)
    expect(await costs(ownerId)).toEqual([15])

    const cutOff = randomUUID()
    useStream(false)
    await stream(cutOff)
    const [cost] = await costs(cutOff)
    expect(cost).toBeGreaterThan(1000)
  })

  it('counts tokens itself when an embedding provider reports none', async () => {
    config.prices['openai/text-embedding-3-small'] = { inputPerMillion: 1, outputPerMillion: 0 }
    useModels({
      ...models(),
      embedding: new MockEmbeddingModelV4({ doEmbed: ({ values }) => Promise.resolve({ embeddings: values.map(() => vector), warnings: [] }) }),
    })

    const result = await embedMany({ model: guardedEmbedding({ ownerId }), values: ['two words'] })

    expect(result.usage.tokens).toBe(2)
    expect(await costs(ownerId)).toEqual([2])
  })

  it('keeps the spend, without the owner, when an owner is deleted', async () => {
    await spent(ownerId, 1)

    await deleteChunks('owner', ownerId)

    expect(await db().select().from(spend)).toMatchObject([{ ownerId: null, costMicros: 1_000_000 }])
  })

  it('answers 429 in the envelope when a question or a file is over the budget', async () => {
    await spent(ownerId, 1)
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('Some text.')))
    const headers = { authorization: 'Bearer test-service-token' }
    const ids = { requestId: randomUUID(), ownerId }

    const responses = await Promise.all([
      app.inject({ method: 'POST', url: '/v1/answer', headers, payload: { ...ids, documentIds: [randomUUID()], question: 'Rent?' } }),
      app.inject({
        method: 'POST',
        url: '/v1/ingest',
        headers,
        payload: { ...ids, documentId: randomUUID(), generation: 1, mimeType: 'text/plain', downloadUrl: 'http://storage.test/file', maxBytes: 1024 },
      }),
    ])
    vi.unstubAllGlobals()

    for (const response of responses) {
      expect(response.statusCode).toBe(429)
      expect(response.json()).toMatchObject({ error: { code: 'ai_budget_exceeded', details: { resetsAt: expect.stringMatching(/T00:00:00\.000Z$/) as string } } })
    }

    // No provider was called, so there is nothing to record.
    expect(await db().select().from(usageEvents).where(eq(usageEvents.ownerId, ownerId))).toHaveLength(0)
  })

  it.each([
    ['with excerpts', [{ documentId: randomUUID(), page: 1, position: 1, content: 'Rent is due.', score: 1 }]],
    ['with none', []],
  ])('ends an answer %s with a budget error when the budget runs out after the search', async (_name, hits) => {
    await spent(ownerId, 1)
    const events = []

    for await (const event of answer('Rent?', hits, { ownerId, requestId: randomUUID(), correlationId: 'call' })) {
      events.push(event)
    }

    expect(events).toMatchObject([{ event: 'stage' }, { event: 'error', data: { error: { code: 'ai_budget_exceeded' } } }])
  })
})
