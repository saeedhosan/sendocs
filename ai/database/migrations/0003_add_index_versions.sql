CREATE TABLE "ai_index_versions" (
	"id" varchar(200) PRIMARY KEY NOT NULL,
	"provider" varchar(50) NOT NULL,
	"model" varchar(100) NOT NULL,
	"dims" smallint NOT NULL,
	"preprocessing" smallint NOT NULL,
	"state" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	CONSTRAINT "ai_index_versions_state_check" CHECK ("ai_index_versions"."state" in ('building', 'active', 'retired'))
);
--> statement-breakpoint
CREATE TABLE "ai_indexed_documents" (
	"index_version" varchar(200) NOT NULL,
	"document_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"chunks" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_indexed_documents_pkey" PRIMARY KEY("index_version","document_id")
);
--> statement-breakpoint
DROP INDEX "document_chunks_document_id_position_unique";--> statement-breakpoint
ALTER TABLE "document_chunks" ADD COLUMN "index_version" varchar(200);--> statement-breakpoint
UPDATE "document_chunks" SET "index_version" = "embedding_model" || '@' || "embedding_dims" || '/p1';--> statement-breakpoint
ALTER TABLE "document_chunks" ALTER COLUMN "index_version" SET NOT NULL;--> statement-breakpoint
INSERT INTO "ai_index_versions" ("id", "provider", "model", "dims", "preprocessing", "state")
SELECT DISTINCT "index_version", split_part("embedding_model", '/', 1), substr("embedding_model", strpos("embedding_model", '/') + 1), "embedding_dims", 1, 'retired'
FROM "document_chunks";--> statement-breakpoint
INSERT INTO "ai_indexed_documents" ("index_version", "document_id", "request_id", "owner_id", "generation", "chunks")
SELECT "index_version", "document_id", min("request_id"::text)::uuid, min("owner_id"::text)::uuid, max("generation"), count(*)
FROM "document_chunks"
GROUP BY "index_version", "document_id";--> statement-breakpoint
UPDATE "ai_index_versions" SET "state" = 'active', "activated_at" = now()
WHERE "id" = (SELECT "index_version" FROM "ai_indexed_documents" GROUP BY "index_version" ORDER BY count(*) DESC, "index_version" LIMIT 1);--> statement-breakpoint
CREATE UNIQUE INDEX "ai_index_versions_one_active_unique" ON "ai_index_versions" USING btree ("state") WHERE "ai_index_versions"."state" = 'active';--> statement-breakpoint
CREATE INDEX "ai_indexed_documents_document_id_index" ON "ai_indexed_documents" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "ai_indexed_documents_owner_id_request_id_index" ON "ai_indexed_documents" USING btree ("owner_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_chunks_index_version_document_id_position_unique" ON "document_chunks" USING btree ("index_version","document_id","position");