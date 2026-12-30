import {
  customType,
  index,
  integer,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

/** PostgreSQL's full-text search document type. */
const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
})

/**
 * One chunk of a document's text, with its embedding. Ids come from the API;
 * there are no foreign keys to the API's database. Every query must be scoped
 * to one owner and request; the AI service enforces that in one place. A
 * document has one copy per index version it is stored in.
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
    indexVersion: varchar('index_version', { length: 200 }).notNull(),
    /**
     * The chunk's words for full-text search, as keyed hashes for its owner
     * (searchToken), never readable words. Parsed by the ai_search_vector
     * function (migration 0004), which keeps values such as INV-105 and
     * 2026-03-15 whole. Null only for a chunk stored before migration 0006,
     * until the backfill fills it.
     */
    searchVector: tsvector('search_vector'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('document_chunks_index_version_document_id_position_unique').on(
      table.indexVersion,
      table.documentId,
      table.position,
    ),
    index('document_chunks_owner_id_request_id_index').on(table.ownerId, table.requestId),
  ],
)

export type DocumentChunk = typeof documentChunks.$inferSelect
export type NewDocumentChunk = typeof documentChunks.$inferInsert
