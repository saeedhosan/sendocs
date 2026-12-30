-- search_vector held the chunk's readable words. It now holds keyed hashes
-- written by the service, which needs AI_ENCRYPTION_KEY to make them, so the
-- old words are cleared here and refilled by the backfill after migrating.
ALTER TABLE "document_chunks" ALTER COLUMN "search_vector" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "document_chunks" ALTER COLUMN "search_vector" DROP EXPRESSION;--> statement-breakpoint
UPDATE "document_chunks" SET "search_vector" = NULL;
