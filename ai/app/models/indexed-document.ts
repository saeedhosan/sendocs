import { char, index, integer, pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

/**
 * One row per document stored in an index version, with the ingest
 * generation it holds and its chunk count (0 for an unsupported file).
 * It is what a migration compares to know which documents an index still
 * lacks, and what makes re-embedding the same generation a no-op. The
 * checksum is the SHA-256 of the file the chunks came from, as the API
 * sent it; a re-embed reuses the chunk texts only when it matches.
 */
export const indexedDocuments = pgTable(
  'ai_indexed_documents',
  {
    indexVersion: varchar('index_version', { length: 200 }).notNull(),
    documentId: uuid('document_id').notNull(),
    requestId: uuid('request_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    generation: integer('generation').notNull(),
    chunks: integer('chunks').notNull(),
    /** Null for a document stored before checksums were kept. */
    checksum: char('checksum', { length: 64 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'ai_indexed_documents_pkey', columns: [table.indexVersion, table.documentId] }),
    index('ai_indexed_documents_document_id_index').on(table.documentId),
    index('ai_indexed_documents_owner_id_request_id_index').on(table.ownerId, table.requestId),
  ],
)

export type IndexedDocument = typeof indexedDocuments.$inferSelect
