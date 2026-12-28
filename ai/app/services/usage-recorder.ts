import { gte } from 'drizzle-orm'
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

/** Persist one model-call event and emit structured logs through Fastify's configured logger. */
export async function recordUsage(input: UsageInput, logger: FastifyBaseLogger): Promise<void> {
  const price = config.observability.prices[`${input.provider}/${input.model}`]
  const costMicros = Math.max(0, Math.round(input.inputTokens * (price?.inputPerMillion ?? 0) + (input.outputTokens ?? 0) * (price?.outputPerMillion ?? 0)))
  const model = `${input.provider}/${input.model}`

  try {
    await db().insert(usageEvents).values({
      ownerId: input.ownerId, requestId: input.requestId, kind: input.kind, model,
      inputTokens: Math.max(0, input.inputTokens), outputTokens: Math.max(0, input.outputTokens ?? 0),
      costMicros, latencyMs: Math.max(0, input.latencyMs), firstTokenMs: input.firstTokenMs ?? null,
      status: input.status, errorCode: input.errorCode ?? null,
    })
    logger.info({
      event: 'ai.model_call', correlationId: input.correlationId, ownerId: input.ownerId,
      requestId: input.requestId, kind: input.kind, provider: input.provider, model,
      inputTokens: input.inputTokens, outputTokens: input.outputTokens ?? 0, costMicros,
      latencyMs: input.latencyMs, firstTokenMs: input.firstTokenMs ?? null,
      status: input.status, errorCode: input.errorCode ?? null,
    }, 'AI model call')
    await checkAlerts(logger, input.correlationId)
  } catch (error) {
    // Observability must not change the outcome of the model call.
    logger.error({ event: 'ai.usage_record_failed', correlationId: input.correlationId, error }, 'Could not record AI usage')
  }
}

async function checkAlerts(logger: FastifyBaseLogger, correlationId: string): Promise<void> {
  const limits = config.observability.alerts
  if (limits.failureRate <= 0 && limits.firstTokenP95 <= 0 && limits.dailyCost <= 0) return
  const start = new Date()
  start.setUTCHours(0, 0, 0, 0)
  const rows = await db().select({
    status: usageEvents.status, firstTokenMs: usageEvents.firstTokenMs, costMicros: usageEvents.costMicros,
  }).from(usageEvents).where(gte(usageEvents.createdAt, start))
  if (!rows.length) return

  const failureRate = rows.filter((row) => row.status === 'failed').length / rows.length * 100
  if (limits.failureRate > 0 && failureRate >= limits.failureRate) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'failure_rate_percent', value: failureRate, threshold: limits.failureRate }, 'AI failure-rate threshold exceeded')
  }
  const firstToken = rows.map((row) => row.firstTokenMs).filter((n): n is number => n !== null).sort((a, b) => a - b)
  const p95 = firstToken[Math.max(0, Math.ceil(firstToken.length * 0.95) - 1)]
  if (p95 !== undefined && limits.firstTokenP95 > 0 && p95 >= limits.firstTokenP95) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'p95_first_token_ms', value: p95, threshold: limits.firstTokenP95 }, 'AI first-token latency threshold exceeded')
  }
  const dailyCost = rows.reduce((sum, row) => sum + row.costMicros, 0)
  if (limits.dailyCost > 0 && dailyCost >= limits.dailyCost) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'daily_cost_micros', value: dailyCost, threshold: limits.dailyCost }, 'AI daily-cost threshold exceeded')
  }
}
