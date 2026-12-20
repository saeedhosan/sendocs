import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'

import { type NewUsageEvent, usageEvents } from '../../../app/models/usage-event.js'
import { closeDatabase, db } from '../../../app/providers/database.js'

const ownerId = randomUUID()

function event(overrides: Partial<NewUsageEvent> = {}): NewUsageEvent {
  return {
    ownerId,
    requestId: randomUUID(),
    kind: 'answer',
    model: 'test-chat',
    inputTokens: 1200,
    outputTokens: 300,
    costMicros: 450,
    latencyMs: 2100,
    firstTokenMs: 400,
    status: 'ok',
    ...overrides,
  }
}

describe('ai_usage_events', () => {
  afterAll(async () => {
    await db().delete(usageEvents).where(eq(usageEvents.ownerId, ownerId))
    await closeDatabase()
  })

  it('stores a usage event', async () => {
    const [stored] = await db().insert(usageEvents).values(event()).returning()

    expect(stored).toMatchObject({ kind: 'answer', status: 'ok', costMicros: 450 })
  })

  it.each([
    ['negative input tokens', { inputTokens: -1 }],
    ['negative output tokens', { outputTokens: -1 }],
    ['negative cost', { costMicros: -1 }],
  ])('rejects %s', async (_, overrides) => {
    await expect(db().insert(usageEvents).values(event(overrides))).rejects.toThrow()
  })

  it('rejects an unknown kind or status', async () => {
    const unknownKind = { kind: 'summary' } as unknown as Partial<NewUsageEvent>
    const unknownStatus = { status: 'maybe' } as unknown as Partial<NewUsageEvent>

    await expect(db().insert(usageEvents).values(event(unknownKind))).rejects.toThrow()
    await expect(db().insert(usageEvents).values(event(unknownStatus))).rejects.toThrow()
  })
})
