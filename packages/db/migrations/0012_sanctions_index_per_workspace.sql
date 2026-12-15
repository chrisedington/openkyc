CREATE TABLE "sanctions_entries" (
	"tenant_id" text NOT NULL,
	"id" text NOT NULL,
	"source_list" text NOT NULL,
	"category" text NOT NULL,
	"entity_type" text NOT NULL,
	"primary_name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"birth_year" integer,
	"nationality" text,
	"programs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_url" text,
	"raw_record" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sanctions_entries_tenant_id_id_pk" PRIMARY KEY("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "sanctions_entries" ADD CONSTRAINT "sanctions_entries_tenant_id_organizations_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sanctions_tenant_source_idx" ON "sanctions_entries" USING btree ("tenant_id","source_list");