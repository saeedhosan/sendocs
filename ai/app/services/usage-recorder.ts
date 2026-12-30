import { count, gte, sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import { usageEvents } from '../models/usage-event.js'
import { db } from '../providers/database.js'

export interface UsageInput {
  ownerId: string
  requestId: string
  correlationId: string
  kind: 'read_document' | 'embed_document' | 'embed_question' | 'answer'
  provider: string
  model: string
  inputTokens: number
  outputTokens?: number
  latencyMs: number
  firstTokenMs?: number | null
  status: 'ok' | 'failed' | 'not_found'
  errorCode?: string | null
}

/**
 * Persist one model-call event and log it. The caller never retries, so one
 * call is one row, counted on the UTC day it is written. A failed write is
 * logged with the same fields, so the event can be added back by hand.
 */
export async function recordUsage(input: UsageInput, logger: FastifyBaseLogger): Promise<void> {
  const { correlationId, provider } = input
  const model = `${provider}/${input.model}`
  const price = config.observability.prices[model]
  const usage = {
    ownerId: input.ownerId,
    requestId: input.requestId,
    kind: input.kind,
    model,
    inputTokens: Math.max(0, input.inputTokens),
    outputTokens: Math.max(0, input.outputTokens ?? 0),
    costMicros: Math.max(0, Math.round(input.inputTokens * (price?.inputPerMillion ?? 0) + (input.outputTokens ?? 0) * (price?.outputPerMillion ?? 0))),
    latencyMs: Math.max(0, input.latencyMs),
    firstTokenMs: input.firstTokenMs ?? null,
    status: input.status,
    errorCode: input.errorCode ?? null,
  }

  // Observability must not change the outcome of the model call.
  try {
    await db().insert(usageEvents).values(usage)
  } catch (error) {
    logger.error({ event: 'ai.usage_record_failed', correlationId, provider, ...usage, error }, 'Could not record AI usage')

    return
  }

  logger.info({ event: 'ai.model_call', correlationId, provider, ...usage }, 'AI model call')

  try {
    await checkAlerts(logger, correlationId)
  } catch (error) {
    logger.error({ event: 'ai.alert_check_failed', correlationId, error }, 'Could not check AI usage alerts')
  }
}

/**
 * Today's (UTC) totals over every owner. PostgreSQL adds them up and returns
 * one row, so no events are loaded here and simultaneous writes cannot
 * leave a stale total behind.
 */
export function usageToday() {
  const start = new Date()
  start.setUTCHours(0, 0, 0, 0)

  return db()
    .select({
      calls: count(),
      failed: sql`count(*) filter (where ${usageEvents.status} = 'failed')`.mapWith(Number),
      costMicros: sql`coalesce(sum(${usageEvents.costMicros}), 0)`.mapWith(Number),
      firstTokenP95: sql<number | null>`percentile_disc(0.95) within group (order by ${usageEvents.firstTokenMs})`,
    })
    .from(usageEvents)
    .where(gte(usageEvents.createdAt, start))
}

async function checkAlerts(logger: FastifyBaseLogger, correlationId: string): Promise<void> {
  const limits = config.observability.alerts
  if (limits.failureRate <= 0 && limits.firstTokenP95 <= 0 && limits.dailyCost <= 0) return

  const [today] = await usageToday()
  if (today === undefined || today.calls === 0) return
  const { calls, failed, costMicros, firstTokenP95 } = today

  const failureRate = failed / calls * 100
  if (limits.failureRate > 0 && failureRate >= limits.failureRate) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'failure_rate_percent', value: failureRate, threshold: limits.failureRate }, 'AI failure-rate threshold exceeded')
  }
  if (limits.firstTokenP95 > 0 && firstTokenP95 !== null && firstTokenP95 >= limits.firstTokenP95) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'p95_first_token_ms', value: firstTokenP95, threshold: limits.firstTokenP95 }, 'AI first-token latency threshold exceeded')
  }
  if (limits.dailyCost > 0 && costMicros >= limits.dailyCost) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'daily_cost_micros', value: costMicros, threshold: limits.dailyCost }, 'AI daily-cost threshold exceeded')
  }
}
