CREATE TABLE "site_configs" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"config" jsonb,
	"synced_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "site_configs_error_len" CHECK ("site_configs"."error" is null or char_length("site_configs"."error") <= 500),
	CONSTRAINT "site_configs_config_check" CHECK ("site_configs"."config" is null or pg_column_size("site_configs"."config") <= 131072)
);
--> statement-breakpoint
CREATE TABLE "site_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"collection" text NOT NULL,
	"values" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "site_entries_collection_check" CHECK ("site_entries"."collection" ~ '^[a-z][a-z0-9_-]{0,39}$'),
	CONSTRAINT "site_entries_status_check" CHECK ("site_entries"."status" in ('draft','published')),
	CONSTRAINT "site_entries_values_check" CHECK (jsonb_typeof("site_entries"."values") = 'object' and pg_column_size("site_entries"."values") <= 65536)
);
--> statement-breakpoint
CREATE TABLE "site_slots" (
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_slots_pkey" PRIMARY KEY("site_id","key"),
	CONSTRAINT "site_slots_key_check" CHECK ("site_slots"."key" ~ '^[a-z][a-z0-9_-]{0,39}$'),
	CONSTRAINT "site_slots_value_check" CHECK (pg_column_size("site_slots"."value") <= 65536)
);
--> statement-breakpoint
ALTER TABLE "site_configs" ADD CONSTRAINT "site_configs_site_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."sites"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_entries" ADD CONSTRAINT "site_entries_site_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."sites"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_slots" ADD CONSTRAINT "site_slots_site_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."sites"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_entries_list_idx" ON "site_entries" USING btree ("tenant_id","site_id","collection","position");--> statement-breakpoint
-- Hand-written from here (D67): RLS and grants. RLS stays ENABLE + FORCE and pulse_app has no BYPASSRLS (D2).
-- Additive only: three new tables, nothing existing changes. The public read resolves a site key with
-- pulse_site_for_key and then reads inside that tenant's own scope, like site content (0013), so no new
-- SECURITY DEFINER function is needed.
ALTER TABLE site_configs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE site_configs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON site_configs USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON site_configs TO pulse_app;
--> statement-breakpoint
ALTER TABLE site_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE site_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON site_entries USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_entries TO pulse_app;
--> statement-breakpoint
ALTER TABLE site_slots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE site_slots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON site_slots USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_slots TO pulse_app;
