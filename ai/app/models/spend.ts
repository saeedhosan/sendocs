import { sql } from 'drizzle-orm'
import { bigint, check, index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * One row per provider call, written before the call with its highest
 * possible cost and corrected afterwards. The daily budgets are sums over
 * this table. Deleting an owner clears `owner_id` but keeps the cost, so
 * closing an account never frees up the total budget.
 */
export const spend = pgTable(
  'ai_spend',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id'),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('ai_spend_created_at_index').on(table.createdAt),
    index('ai_spend_owner_id_index').on(table.ownerId),
    check('ai_spend_cost_micros_check', sql`${table.costMicros} >= 0`),
  ],
)
