-- Site content (D38). Hand-written: RLS and grants. RLS stays ENABLE + FORCE and pulse_app has no BYPASSRLS (D2).
-- The public endpoint needs no new function: it resolves a site key with pulse_site_for_key (ids and modules)
-- and then reads published rows inside that tenant's own scope.

ALTER TABLE content_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE content_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON content_items USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON content_items TO pulse_app;
