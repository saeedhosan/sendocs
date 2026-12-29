import { sql } from 'drizzle-orm'
import { check, pgTable, smallint, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core'

export const indexVersionStates = ['building', 'active', 'retired'] as const

/**
 * One row per embedding index: provider, model, vector length, and
 * preprocessing version. Exactly one is active and serves search; a
 * "building" one is being filled by a migration and is never searched
 * until it is switched in. Retired ones keep their chunks until pruned,
 * so a switch can be undone without re-embedding.
 */
export const indexVersions = pgTable(
  'ai_index_versions',
  {
    id: varchar('id', { length: 200 }).primaryKey(),
    provider: varchar('provider', { length: 50 }).notNull(),
    model: varchar('model', { length: 100 }).notNull(),
    dims: smallint('dims').notNull(),
    preprocessing: smallint('preprocessing').notNull(),
    state: varchar('state', { length: 20, enum: indexVersionStates }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('ai_index_versions_one_active_unique').on(table.state).where(sql`${table.state} = 'active'`),
    check('ai_index_versions_state_check', sql`${table.state} in ('building', 'active', 'retired')`),
  ],
)

export type IndexVersionRow = typeof indexVersions.$inferSelect
export type IndexVersionState = (typeof indexVersionStates)[number]
