CREATE TABLE "plan_features" (
	"plan_id" text PRIMARY KEY NOT NULL,
	"modules" text[] NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_features_plan_check" CHECK ("plan_features"."plan_id" in ('free','leads','site','pro','managed')),
	CONSTRAINT "plan_features_modules_check" CHECK ("plan_features"."modules" <@ ARRAY['analytics','enquiries','content','ai'])
);
