import { sql } from 'drizzle-orm'
import { bigint, check, index, integer, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

export const usageEventKinds = ['read_document', 'embed_document', 'embed_question', 'answer'] as const

export const usageEventStatuses = ['ok', 'failed', 'not_found'] as const

/**
 * One row per model provider call: tokens, cost, and timing, never content.
 * Rows older than 90 days are purged.
 */
export const usageEvents = pgTable(
  'ai_usage_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    requestId: uuid('request_id').notNull(),
    kind: varchar('kind', { length: 20, enum: usageEventKinds }).notNull(),
    model: varchar('model', { length: 100 }).notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull(),
    latencyMs: integer('latency_ms').notNull(),
    firstTokenMs: integer('first_token_ms'),
    status: varchar('status', { length: 20, enum: usageEventStatuses }).notNull(),
    errorCode: varchar('error_code', { length: 50 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ai_usage_events_owner_id_created_at_index').on(table.ownerId, table.createdAt),
    index('ai_usage_events_created_at_index').on(table.createdAt),
    check('ai_usage_events_kind_check', sql`${table.kind} in ('read_document', 'embed_document', 'embed_question', 'answer')`),
    check('ai_usage_events_status_check', sql`${table.status} in ('ok', 'failed', 'not_found')`),
    check('ai_usage_events_input_tokens_check', sql`${table.inputTokens} >= 0`),
    check('ai_usage_events_output_tokens_check', sql`${table.outputTokens} >= 0`),
    check('ai_usage_events_cost_micros_check', sql`${table.costMicros} >= 0`),
  ],
)

export type UsageEvent = typeof usageEvents.$inferSelect
export type NewUsageEvent = typeof usageEvents.$inferInsert
