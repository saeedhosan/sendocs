import { sql } from 'drizzle-orm'
import { char, check, index, integer, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

export const ingestionStages = ['read', 'embed'] as const

export const ingestionStatuses = ['running', 'ready', 'unsupported', 'superseded', 'failed'] as const

/**
 * The latest ingest of a document into an index version: which stage it
 * reached, how long each took, and why it stopped. The lease keeps two
 * ingests of one document from paying for the same work. "texts" holds the
 * chunk texts, encrypted, from the end of the read stage until the
 * document is stored, so a retry does not read the file again.
 */
export const ingestions = pgTable(
  'ai_ingestions',
  {
    indexVersion: varchar('index_version', { length: 200 }).notNull(),
    documentId: uuid('document_id').notNull(),
    requestId: uuid('request_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    generation: integer('generation').notNull(),
    checksum: char('checksum', { length: 64 }).notNull(),
    stage: varchar('stage', { length: 20, enum: ingestionStages }).notNull(),
    status: varchar('status', { length: 20, enum: ingestionStatuses }).notNull(),
    /** Every run so far. Also tells a run whether a later one took over. */
    attempts: integer('attempts').notNull(),
    readMs: integer('read_ms'),
    embedMs: integer('embed_ms'),
    errorCode: varchar('error_code', { length: 50 }),
    texts: text('texts'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'ai_ingestions_pkey', columns: [table.indexVersion, table.documentId] }),
    index('ai_ingestions_document_id_index').on(table.documentId),
    index('ai_ingestions_request_id_index').on(table.requestId),
    index('ai_ingestions_owner_id_index').on(table.ownerId),
    check('ai_ingestions_stage_check', sql`${table.stage} in ('read', 'embed')`),
    check('ai_ingestions_status_check', sql`${table.status} in ('running', 'ready', 'unsupported', 'superseded', 'failed')`),
  ],
)

export type Ingestion = typeof ingestions.$inferSelect
