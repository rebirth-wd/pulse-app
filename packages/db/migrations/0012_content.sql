CREATE TABLE "content_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"image_url" text,
	"image_alt" text DEFAULT '' NOT NULL,
	"price_cents" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "content_items_tenant_kind_slug_key" UNIQUE("tenant_id","kind","slug"),
	CONSTRAINT "content_items_kind_check" CHECK ("content_items"."kind" in ('gallery','product','post')),
	CONSTRAINT "content_items_status_check" CHECK ("content_items"."status" in ('draft','published')),
	CONSTRAINT "content_items_slug_check" CHECK ("content_items"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("content_items"."slug") <= 80),
	CONSTRAINT "content_items_title_len" CHECK (char_length("content_items"."title") between 1 and 140),
	CONSTRAINT "content_items_summary_len" CHECK (char_length("content_items"."summary") <= 300),
	CONSTRAINT "content_items_body_len" CHECK (char_length("content_items"."body") <= 20000),
	CONSTRAINT "content_items_image_url_check" CHECK ("content_items"."image_url" is null or ("content_items"."image_url" ~ '^https://' and char_length("content_items"."image_url") <= 600)),
	CONSTRAINT "content_items_image_alt_len" CHECK (char_length("content_items"."image_alt") <= 200),
	CONSTRAINT "content_items_price_check" CHECK ("content_items"."price_cents" is null or "content_items"."price_cents" between 0 and 100000000)
);
--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_items_list_idx" ON "content_items" USING btree ("tenant_id","kind","position");