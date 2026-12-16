-- One row per provider in a workspace. Where a provider was saved twice, the row the pipeline
-- already used is kept: the one turned on, then the one with a key, then the newest.
DELETE FROM "provider_configs" WHERE "id" IN (SELECT "id" FROM (SELECT "id", row_number() OVER (PARTITION BY "tenant_id", "family", "provider" ORDER BY "enabled" DESC, ("encrypted_credentials" IS NOT NULL) DESC, "updated_at" DESC, "id") AS "rank" FROM "provider_configs") AS "ranked" WHERE "rank" > 1);--> statement-breakpoint
DROP INDEX "provider_configs_tenant_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "provider_configs_tenant_provider_key" ON "provider_configs" USING btree ("tenant_id","family","provider");
