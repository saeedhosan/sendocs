import { randomUUID } from 'node:crypto'

import { sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type NewUsageEvent, usageEvents } from '../../app/models/usage-event.js'
import { db } from '../../app/providers/database.js'
import { recordUsage, type UsageInput, usageToday } from '../../app/services/usage-recorder.js'
import config from '../../config/ai.js'

const alerts = { ...config.observability.alerts }

function event(overrides: Partial<NewUsageEvent> = {}): NewUsageEvent {
  return {
    ownerId: randomUUID(), requestId: randomUUID(), kind: 'answer', model: 'test', inputTokens: 1, outputTokens: 1,
    costMicros: 10, latencyMs: 1, firstTokenMs: null, status: 'ok', ...overrides,
  }
}

// 1,000 input and 200 output tokens of this model cost 200 micros.
const call: UsageInput = {
  ownerId: randomUUID(), requestId: randomUUID(), correlationId: 'test', kind: 'answer', provider: 'openai',
  model: 'gpt-6-luna', inputTokens: 1000, outputTokens: 200, latencyMs: 900, firstTokenMs: 400, status: 'ok',
}

function fakeLogger() {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

  return { ...logger, asLogger: logger as unknown as FastifyBaseLogger }
}

describe('usage totals', () => {
  beforeEach(async () => {
    await db().delete(usageEvents)
  })

  afterEach(() => {
    Object.assign(config.observability.alerts, alerts)
    vi.restoreAllMocks()
  })

  it('is zero without events', async () => {
    expect(await usageToday()).toEqual([{ calls: 0, failed: 0, costMicros: 0, firstTokenP95: null }])
  })

  it('adds up today only, over every owner and status', async () => {
    const midnight = new Date()
    midnight.setUTCHours(0, 0, 0, 0)

    await db().insert(usageEvents).values([
      ...Array.from({ length: 20 }, (_, index) => event({ firstTokenMs: (index + 1) * 100, createdAt: midnight })),
      event({ status: 'failed', costMicros: 0 }),
      event({ status: 'not_found' }),
      event({ costMicros: 5000, firstTokenMs: 90_000, createdAt: new Date(midnight.getTime() - 1) }),
    ])

    expect(await usageToday()).toEqual([{ calls: 22, failed: 1, costMicros: 210, firstTokenP95: 1900 }])
  })

  it('counts every one of many simultaneous calls', async () => {
    const { asLogger } = fakeLogger()

    await Promise.all(Array.from({ length: 50 }, () => recordUsage(call, asLogger)))

    expect(await usageToday()).toMatchObject([{ calls: 50, costMicros: 50 * 200 }])
  })

  it('warns once each threshold is reached', async () => {
    Object.assign(config.observability.alerts, { failureRate: 50, firstTokenP95: 400, dailyCost: 200 })
    const { asLogger, warn } = fakeLogger()
    await db().insert(usageEvents).values(event({ status: 'failed', costMicros: 0 }))

    await recordUsage(call, asLogger)

    expect(warn.mock.calls.map(([fields]) => fields as unknown)).toEqual([
      expect.objectContaining({ metric: 'failure_rate_percent', value: 50 }),
      expect.objectContaining({ metric: 'p95_first_token_ms', value: 400 }),
      expect.objectContaining({ metric: 'daily_cost_micros', value: 200 }),
    ])
  })

  it('logs every field of an event it could not write, without failing the call', async () => {
    const { asLogger, error, info } = fakeLogger()
    vi.spyOn(db(), 'insert').mockImplementation(() => {
      throw new Error('connection lost')
    })

    await expect(recordUsage(call, asLogger)).resolves.toBeUndefined()

    expect(info).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ event: 'ai.usage_record_failed', ownerId: call.ownerId, model: 'openai/gpt-6-luna', costMicros: 200 }),
      expect.any(String),
    )
  })

  it('reads only today through the index at 5,000 events a day', async () => {
    await db().execute(sql`
      insert into ai_usage_events (owner_id, request_id, kind, model, input_tokens, output_tokens, cost_micros, latency_ms, first_token_ms, status, created_at)
      select gen_random_uuid(), gen_random_uuid(), 'answer', 'test', 1, 1, 10, 1, n % 3000, 'ok', now() - interval '1 day' * (n % 10)
      from generate_series(1, 50000) n`)
    await db().execute(sql`analyze ai_usage_events`)

    const plan = JSON.stringify(await db().execute(sql`explain ${usageToday()}`))

    expect(plan).toContain('ai_usage_events_created_at_index')
    expect(plan).not.toContain('Seq Scan')
    expect(await usageToday()).toMatchObject([{ calls: 5_000, costMicros: 50_000 }])
  })
})
