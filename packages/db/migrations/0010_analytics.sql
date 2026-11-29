CREATE TABLE "analytics_daily" (
	"tenant_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"date" date NOT NULL,
	"metric" text NOT NULL,
	"dimension" text DEFAULT '' NOT NULL,
	"value" integer NOT NULL,
	CONSTRAINT "analytics_daily_tenant_id_source_id_date_metric_dimension_pk" PRIMARY KEY("tenant_id","source_id","date","metric","dimension"),
	CONSTRAINT "analytics_daily_metric_check" CHECK ("analytics_daily"."metric" in ('visitors','pageviews','page','referrer','device','country')),
	CONSTRAINT "analytics_daily_value_check" CHECK ("analytics_daily"."value" >= 0),
	CONSTRAINT "analytics_daily_dimension_len" CHECK (char_length("analytics_daily"."dimension") <= 300)
);
--> statement-breakpoint
CREATE TABLE "analytics_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"label" text NOT NULL,
	"timezone" text DEFAULT 'Australia/Brisbane' NOT NULL,
	"last_synced_date" date,
	"oldest_synced_date" date,
	"last_attempt_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_sources_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "analytics_sources_tenant_provider_external_key" UNIQUE("tenant_id","provider","external_id"),
	CONSTRAINT "analytics_sources_provider_check" CHECK ("analytics_sources"."provider" in ('cloudflare','ga4')),
	CONSTRAINT "analytics_sources_external_id_check" CHECK ("analytics_sources"."external_id" ~ '^[A-Za-z0-9_-]{1,64}$'),
	CONSTRAINT "analytics_sources_label_len" CHECK (char_length("analytics_sources"."label") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "analytics_daily" ADD CONSTRAINT "analytics_daily_source_fk" FOREIGN KEY ("tenant_id","source_id") REFERENCES "public"."analytics_sources"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics_sources" ADD CONSTRAINT "analytics_sources_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_sources_due_idx" ON "analytics_sources" USING btree ("last_attempt_at");