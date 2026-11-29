CREATE TABLE "consent_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"cookies" boolean NOT NULL,
	"tracking" boolean NOT NULL,
	"action" text NOT NULL,
	"banner_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_log_action_check" CHECK ("consent_log"."action" in ('necessary','custom','all'))
);
--> statement-breakpoint
CREATE TABLE "enquiry_attribution" (
	"tenant_id" uuid NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"source" text NOT NULL,
	"medium" text NOT NULL,
	"campaign" text,
	"referrer" text,
	"landing_page" text,
	"utm" jsonb,
	"pages" jsonb,
	"tracking_consent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_attribution_tenant_id_enquiry_id_pk" PRIMARY KEY("tenant_id","enquiry_id")
);
--> statement-breakpoint
CREATE TABLE "monthly_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period" text NOT NULL,
	"kind" text NOT NULL,
	"stats" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monthly_reports_period_format" CHECK ("monthly_reports"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "monthly_reports_kind_check" CHECK ("monthly_reports"."kind" in ('scheduled','manual'))
);
--> statement-breakpoint
CREATE TABLE "reply_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" text,
	CONSTRAINT "reply_drafts_tenant_enquiry_key" UNIQUE("tenant_id","enquiry_id"),
	CONSTRAINT "reply_drafts_status_check" CHECK ("reply_drafts"."status" in ('pending','sent','discarded')),
	CONSTRAINT "reply_drafts_source_check" CHECK ("reply_drafts"."source" in ('ai','template')),
	CONSTRAINT "reply_drafts_body_len" CHECK (char_length("reply_drafts"."body") between 1 and 8000)
);
--> statement-breakpoint
CREATE TABLE "sms_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enquiry_id" uuid,
	"to_number" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"provider" text,
	"provider_message_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "sms_messages_status_check" CHECK ("sms_messages"."status" in ('queued','sent','failed','blocked')),
	CONSTRAINT "sms_messages_body_len" CHECK (char_length("sms_messages"."body") between 1 and 1600)
);
--> statement-breakpoint
CREATE TABLE "sms_opt_outs" (
	"tenant_id" uuid NOT NULL,
	"phone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_opt_outs_tenant_id_phone_pk" PRIMARY KEY("tenant_id","phone"),
	CONSTRAINT "sms_opt_outs_e164" CHECK ("sms_opt_outs"."phone" ~ '^[+][1-9][0-9]{6,14}$')
);
--> statement-breakpoint
CREATE TABLE "tenant_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"resend_key_enc" text,
	"resend_key_updated_at" timestamp with time zone,
	"from_email" text,
	"ai_model" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entitlement_overrides" DROP CONSTRAINT "entitlement_overrides_module_check";--> statement-breakpoint
ALTER TABLE "consent_log" ADD CONSTRAINT "consent_log_site_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."sites"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_attribution" ADD CONSTRAINT "enquiry_attribution_enquiry_fk" FOREIGN KEY ("tenant_id","enquiry_id") REFERENCES "public"."enquiries"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_reports" ADD CONSTRAINT "monthly_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD CONSTRAINT "reply_drafts_enquiry_fk" FOREIGN KEY ("tenant_id","enquiry_id") REFERENCES "public"."enquiries"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_opt_outs" ADD CONSTRAINT "sms_opt_outs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_log_tenant_created_idx" ON "consent_log" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "consent_log_created_idx" ON "consent_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "enquiry_attribution_source_idx" ON "enquiry_attribution" USING btree ("tenant_id","source");--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_reports_scheduled_key" ON "monthly_reports" USING btree ("tenant_id","period") WHERE "monthly_reports"."kind" = 'scheduled';--> statement-breakpoint
CREATE INDEX "reply_drafts_tenant_created_idx" ON "reply_drafts" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "sms_messages_tenant_created_idx" ON "sms_messages" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "entitlement_overrides" ADD CONSTRAINT "entitlement_overrides_module_check" CHECK ("entitlement_overrides"."module" in ('analytics','enquiries','content','ai','instant-response','consent-banner','attribution','sms'));