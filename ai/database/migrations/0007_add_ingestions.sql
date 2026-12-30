CREATE TABLE "ai_ingestions" (
	"index_version" varchar(200) NOT NULL,
	"document_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"checksum" char(64) NOT NULL,
	"stage" varchar(20) NOT NULL,
	"status" varchar(20) NOT NULL,
	"attempts" integer NOT NULL,
	"read_ms" integer,
	"embed_ms" integer,
	"error_code" varchar(50),
	"texts" text,
	"lease_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_ingestions_pkey" PRIMARY KEY("index_version","document_id"),
	CONSTRAINT "ai_ingestions_stage_check" CHECK ("ai_ingestions"."stage" in ('read', 'embed')),
	CONSTRAINT "ai_ingestions_status_check" CHECK ("ai_ingestions"."status" in ('running', 'ready', 'unsupported', 'superseded', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "ai_ingestions_document_id_index" ON "ai_ingestions" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "ai_ingestions_request_id_index" ON "ai_ingestions" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "ai_ingestions_owner_id_index" ON "ai_ingestions" USING btree ("owner_id");