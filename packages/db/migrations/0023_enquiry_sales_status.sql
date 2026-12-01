-- A sales pitch is kept apart from leads with its own status (D63). Widening the check is additive: every row
-- that passed the old check passes the new one, and the Worker already deployed never writes 'sales'.
ALTER TABLE "enquiries" DROP CONSTRAINT "enquiries_status_check";--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_status_check" CHECK ("enquiries"."status" in ('new','contacted','quoted','won','lost','sales'));--> statement-breakpoint
-- Hand-written, data only: the demo site asks for a budget and a start time, as a new business's form now does.
-- Touches only the demo's own form, and only while it has no such setting, so it changes nothing anywhere else
-- and never undoes a choice made in Settings.
UPDATE sites
  SET form_config = form_config || '{"required": ["budget", "timing"]}'::jsonb
  WHERE id IN (SELECT site_id FROM site_keys WHERE key = 'pk_calder_vale_demo')
    AND NOT (form_config ? 'required');
