CREATE TABLE "link_requests" (
	"org_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"org_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "link_requests_status_check" CHECK ("link_requests"."status" in ('pending','declined')),
	CONSTRAINT "link_requests_org_name_len" CHECK (char_length("link_requests"."org_name") between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "operator_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"tenant_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "operator_audit_created_idx" ON "operator_audit" USING btree ("created_at" DESC NULLS LAST);