import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

export const deletionScopes = ['document', 'request', 'owner'] as const

/**
 * One row per document, request, or owner the API deleted. An ingest that
 * was already running when the delete arrived checks this table before it
 * saves, so deleted text is never stored again. Ids come from the API.
 */
export const deletions = pgTable(
  'ai_deletions',
  {
    id: uuid('id').primaryKey(),
    scope: varchar('scope', { length: 20, enum: deletionScopes }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('ai_deletions_created_at_index').on(table.createdAt)],
)

export type DeletionScope = (typeof deletionScopes)[number]
