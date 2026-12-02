-- The business's own questions and the visitor's answers, kept with the lead as they were worded (D69).
-- Additive: a nullable column the Worker already deployed never reads or writes.
ALTER TABLE "enquiries" ADD COLUMN "details" jsonb;
--> statement-breakpoint
-- Data only, demo site only: two example questions so the demo shows a guided form. A site that already has
-- questions of its own is left alone. Both can be changed or removed in Settings.
UPDATE sites
  SET form_config = form_config || '{"questions": [
    {"id": "layout", "label": "Is the layout changing?", "type": "buttons", "options": ["Same layout, new everything", "Moving plumbing or walls", "Not sure yet"]},
    {"id": "home", "label": "What kind of home is it?", "type": "dropdown", "options": ["House", "Townhouse", "Unit or apartment", "Queenslander", "New build", "Something else"]}
  ]}'::jsonb
  WHERE id IN (SELECT site_id FROM site_keys WHERE key = 'pk_calder_vale_demo')
    AND NOT (form_config ? 'questions');
