ALTER TABLE "cases" ADD COLUMN "selfie_requested_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "cases" SET "selfie_requested_at" = "updated_at"
WHERE "state" = 'awaiting_applicant' AND "requested_steps" ? 'liveness_selfie';
