ALTER TABLE "cases" ADD COLUMN "return_url" text;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;