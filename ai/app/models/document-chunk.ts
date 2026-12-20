import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  pgPolicy,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

/**
 * One chunk of a document's text, with its embedding. Ids come from the API;
 * there are no foreign keys to the API's database.
 *
 * Row-level security limits every query to the owner set with
 * `set_config('app.owner_id', ..., true)` in the current transaction.
 * When it is unset, no rows match.
 */
export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id').notNull(),
    requestId: uuid('request_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    generation: integer('generation').notNull(),
    position: integer('position').notNull(),
    page: integer('page'),
    content: text('content').notNull(),
    tokenCount: integer('token_count').notNull(),
    embedding: real('embedding').array().notNull(),
    embeddingModel: varchar('embedding_model', { length: 100 }).notNull(),
    embeddingDims: smallint('embedding_dims').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('document_chunks_document_id_position_unique').on(table.documentId, table.position),
    index('document_chunks_owner_id_request_id_index').on(table.ownerId, table.requestId),
    pgPolicy('document_chunks_owner_isolation', {
      for: 'all',
      using: sql`${table.ownerId} = nullif(current_setting('app.owner_id', true), '')::uuid`,
      withCheck: sql`${table.ownerId} = nullif(current_setting('app.owner_id', true), '')::uuid`,
    }),
  ],
).enableRLS()

export type DocumentChunk = typeof documentChunks.$inferSelect
export type NewDocumentChunk = typeof documentChunks.$inferInsert
