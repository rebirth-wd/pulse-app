-- AI drafts (D39). Hand-written: RLS and grants. RLS stays ENABLE + FORCE and pulse_app has no BYPASSRLS (D2).

ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ai_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON ai_usage USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ai_usage TO pulse_app;
