CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"position" integer NOT NULL,
	"page" integer,
	"content" text NOT NULL,
	"token_count" integer NOT NULL,
	"embedding" real[] NOT NULL,
	"embedding_model" varchar(100) NOT NULL,
	"embedding_dims" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"model" varchar(100) NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_micros" bigint NOT NULL,
	"latency_ms" integer NOT NULL,
	"first_token_ms" integer,
	"status" varchar(20) NOT NULL,
	"error_code" varchar(50),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_events_kind_check" CHECK ("ai_usage_events"."kind" in ('embed_document', 'embed_question', 'answer')),
	CONSTRAINT "ai_usage_events_status_check" CHECK ("ai_usage_events"."status" in ('ok', 'failed', 'not_found')),
	CONSTRAINT "ai_usage_events_input_tokens_check" CHECK ("ai_usage_events"."input_tokens" >= 0),
	CONSTRAINT "ai_usage_events_output_tokens_check" CHECK ("ai_usage_events"."output_tokens" >= 0),
	CONSTRAINT "ai_usage_events_cost_micros_check" CHECK ("ai_usage_events"."cost_micros" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "document_chunks_document_id_position_unique" ON "document_chunks" USING btree ("document_id","position");--> statement-breakpoint
CREATE INDEX "document_chunks_owner_id_request_id_index" ON "document_chunks" USING btree ("owner_id","request_id");--> statement-breakpoint
CREATE INDEX "ai_usage_events_owner_id_created_at_index" ON "ai_usage_events" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_events_created_at_index" ON "ai_usage_events" USING btree ("created_at");--> statement-breakpoint
CREATE POLICY "document_chunks_owner_isolation" ON "document_chunks" AS PERMISSIVE FOR ALL TO public USING ("document_chunks"."owner_id" = nullif(current_setting('app.owner_id', true), '')::uuid) WITH CHECK ("document_chunks"."owner_id" = nullif(current_setting('app.owner_id', true), '')::uuid);