DROP INDEX "screening_tenant_status_idx";--> statement-breakpoint
CREATE INDEX "screening_queue_idx" ON "screening_matches" USING btree ("tenant_id","status","created_at","id");