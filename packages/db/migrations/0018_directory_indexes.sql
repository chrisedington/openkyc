DROP INDEX "subjects_kind_idx";--> statement-breakpoint
CREATE INDEX "cases_subject_idx" ON "cases" USING btree ("tenant_id","subject_id");--> statement-breakpoint
CREATE INDEX "subjects_directory_idx" ON "subjects" USING btree ("tenant_id","kind","created_at","id");