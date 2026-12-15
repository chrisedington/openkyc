ALTER TABLE "cases" ADD COLUMN "data_retained_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "data_removed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "cases_data_retained_idx" ON "cases" USING btree ("data_retained_until") WHERE "cases"."data_retained_until" is not null;--> statement-breakpoint
-- Cases of a person or business erased before this change hold no personal data any more.
UPDATE "cases" SET "data_removed_at" = "subjects"."erased_at" FROM "subjects" WHERE "cases"."subject_id" = "subjects"."id" AND "subjects"."erased_at" IS NOT NULL;--> statement-breakpoint
-- Cases closed before this change count their period from their decision, or their last change.
UPDATE "cases" SET "data_retained_until" = coalesce("decided_at", "updated_at") + make_interval(days => coalesce(("policy_snapshot"->'retention'->>'extractedDataDays')::int, 1825)) WHERE "state" IN ('approved', 'declined', 'expired', 'withdrawn') AND "data_removed_at" IS NULL;
