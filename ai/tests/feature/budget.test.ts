import { randomUUID } from 'node:crypto'

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'

import { usageEvents } from '../../app/models/usage-event.js'
import { models, useModels } from '../../app/providers/ai.js'
import { db } from '../../app/providers/database.js'
import { checkBudget } from '../../app/services/budget.js'
import { buildApp } from '../../bootstrap/app.js'
import { ingestFile } from '../support/ingest.js'

const spend = (ownerId: string, dollars: number, createdAt = new Date()) =>
  db().insert(usageEvents).values({
    ownerId, requestId: randomUUID(), kind: 'answer', model: 'test', inputTokens: 1, outputTokens: 1,
    costMicros: dollars * 1_000_000, latencyMs: 1, status: 'ok', createdAt,
  })

describe('daily AI budget', () => {
  const app = buildApp()
  const ownerId = randomUUID()

  beforeEach(async () => {
    await db().delete(usageEvents)
  })

  afterEach(() => {
    useModels()
  })

  afterAll(async () => {
    await app.close()
  })

  it('stops one owner at $1 a day and leaves the others alone', async () => {
    await spend(ownerId, 0.99)
    await expect(checkBudget(ownerId)).resolves.toBeUndefined()

    await spend(ownerId, 0.01)
    await expect(checkBudget(ownerId)).rejects.toMatchObject({ code: 'ai_budget_exceeded', status: 429 })
    await expect(checkBudget(randomUUID())).resolves.toBeUndefined()
  })

  it('stops everyone at $10 a day', async () => {
    await spend(randomUUID(), 10)

    await expect(checkBudget(ownerId)).rejects.toMatchObject({ code: 'ai_budget_exceeded' })
  })

  it('does not count earlier days', async () => {
    await spend(ownerId, 20, new Date(Date.now() - 24 * 60 * 60 * 1000))

    await expect(checkBudget(ownerId)).resolves.toBeUndefined()
  })

  it('refuses a model without a price', async () => {
    useModels({ ...models(), chatModelName: 'unknown' })

    await expect(checkBudget(ownerId)).rejects.toMatchObject({ code: 'ai_model_unpriced', status: 503 })
  })

  it('refuses questions and files over the budget', async () => {
    await spend(ownerId, 1)
    const post = (url: string, payload: object) =>
      app.inject({ method: 'POST', url, headers: { authorization: 'Bearer test-service-token' }, payload: { ownerId, requestId: randomUUID(), ...payload } })

    const responses = await Promise.all([
      post('/v1/answer', { documentIds: [randomUUID()], question: 'Rent?' }),
      ingestFile(
        app,
        { ownerId, requestId: randomUUID(), documentId: randomUUID(), generation: 1, mimeType: 'text/plain', maxBytes: 1024 },
        'Rent is due on the first.',
      ),
    ])

    for (const response of responses) {
      expect(response.statusCode).toBe(429)
      expect(response.json()).toMatchObject({ error: { code: 'ai_budget_exceeded' } })
    }
  })
})
