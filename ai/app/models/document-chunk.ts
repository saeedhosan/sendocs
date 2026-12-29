import { sql } from 'drizzle-orm'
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
 * The text search configuration the stored search vectors use. A question
 * must be parsed with the same one, so changing it needs a migration.
 */
export const SEARCH_CONFIG = 'english'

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
    /** The chunk's words for full-text search, kept by PostgreSQL itself. */
    searchVector: tsvector('search_vector')
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector(${sql.raw(`'${SEARCH_CONFIG}'`)}::regconfig, content)`),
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
