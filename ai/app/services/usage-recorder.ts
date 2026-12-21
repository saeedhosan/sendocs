import { gte } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import { usageEvents } from '../models/usage-event.js'
import { db } from '../providers/database.js'

export interface UsageInput {
  ownerId: string
  requestId: string
  correlationId: string
  kind: 'embed_document' | 'embed_question' | 'answer'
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
  const price = config.observability.modelPrices[`${input.provider}/${input.model}`]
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
  const limits = config.observability
  if (limits.failureRatePercent <= 0 && limits.p95FirstTokenMs <= 0 && limits.dailyCostMicros <= 0) return
  const start = new Date()
  start.setUTCHours(0, 0, 0, 0)
  const rows = await db().select({
    status: usageEvents.status, firstTokenMs: usageEvents.firstTokenMs, costMicros: usageEvents.costMicros,
  }).from(usageEvents).where(gte(usageEvents.createdAt, start))
  if (!rows.length) return

  const failureRate = rows.filter((row) => row.status === 'failed').length / rows.length * 100
  if (limits.failureRatePercent > 0 && failureRate >= limits.failureRatePercent) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'failure_rate_percent', value: failureRate, threshold: limits.failureRatePercent }, 'AI failure-rate threshold exceeded')
  }
  const firstToken = rows.map((row) => row.firstTokenMs).filter((n): n is number => n !== null).sort((a, b) => a - b)
  const p95 = firstToken[Math.max(0, Math.ceil(firstToken.length * 0.95) - 1)]
  if (p95 !== undefined && limits.p95FirstTokenMs > 0 && p95 >= limits.p95FirstTokenMs) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'p95_first_token_ms', value: p95, threshold: limits.p95FirstTokenMs }, 'AI first-token latency threshold exceeded')
  }
  const dailyCost = rows.reduce((sum, row) => sum + row.costMicros, 0)
  if (limits.dailyCostMicros > 0 && dailyCost >= limits.dailyCostMicros) {
    logger.warn({ event: 'ai.alert', correlationId, metric: 'daily_cost_micros', value: dailyCost, threshold: limits.dailyCostMicros }, 'AI daily-cost threshold exceeded')
  }
}
