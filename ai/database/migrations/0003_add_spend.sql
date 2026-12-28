CREATE TABLE "ai_spend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid,
	"cost_micros" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_spend_cost_micros_check" CHECK ("ai_spend"."cost_micros" >= 0)
);
--> statement-breakpoint
CREATE INDEX "ai_spend_created_at_index" ON "ai_spend" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_spend_owner_id_index" ON "ai_spend" USING btree ("owner_id");