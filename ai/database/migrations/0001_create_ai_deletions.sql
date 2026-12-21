CREATE TABLE "ai_deletions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ai_deletions_created_at_index" ON "ai_deletions" USING btree ("created_at");