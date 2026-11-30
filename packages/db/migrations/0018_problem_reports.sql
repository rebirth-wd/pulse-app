CREATE TABLE "problem_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"page" text NOT NULL,
	"message" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "problem_reports_status_check" CHECK ("problem_reports"."status" in ('open','resolved')),
	CONSTRAINT "problem_reports_page_len" CHECK (char_length("problem_reports"."page") between 1 and 200),
	CONSTRAINT "problem_reports_message_len" CHECK (char_length("problem_reports"."message") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "problem_reports" ADD CONSTRAINT "problem_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "problem_reports_created_idx" ON "problem_reports" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "problem_reports_tenant_idx" ON "problem_reports" USING btree ("tenant_id","created_at" DESC NULLS LAST);