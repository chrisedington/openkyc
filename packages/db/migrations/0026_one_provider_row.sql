-- One row per provider in a workspace. Where a provider was saved twice, a copy that is off and
-- holds no key is dropped while another row for it remains: nothing reads it. Any other pair stops
-- this migration at the unique index for an operator to choose, because only the app can read a
-- key, so SQL cannot tell which copy works. docs/self-hosting.md says how.
DELETE FROM "provider_configs" AS "copy" WHERE NOT "copy"."enabled" AND "copy"."encrypted_credentials" IS NULL AND EXISTS (SELECT 1 FROM "provider_configs" AS "other" WHERE "other"."tenant_id" = "copy"."tenant_id" AND "other"."family" = "copy"."family" AND "other"."provider" = "copy"."provider" AND "other"."id" <> "copy"."id" AND ("other"."enabled" OR "other"."encrypted_credentials" IS NOT NULL OR ("other"."updated_at", "other"."id") > ("copy"."updated_at", "copy"."id")));--> statement-breakpoint
DROP INDEX "provider_configs_tenant_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "provider_configs_tenant_provider_key" ON "provider_configs" USING btree ("tenant_id","family","provider");
