-- Phase 6 (dashboard). Hand-written: RLS, grants and the Clerk org lookup (D2, D19, D25).

ALTER TABLE enquiry_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE enquiry_notes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON enquiry_notes USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
-- Notes are append-only for the app.
GRANT SELECT, INSERT ON enquiry_notes TO pulse_app;
--> statement-breakpoint
-- The dashboard edits a site's enquiry form (D20). Only that column; origins, keys and consent stay owner-managed.
GRANT UPDATE (form_config) ON sites TO pulse_app;
--> statement-breakpoint

-- Dashboard entry point: a verified Clerk org id -> its tenant id (or nothing). Ids only, like
-- pulse_tenants_with_overdue (D19). The org id comes only from a verified session token, never the request body.
CREATE FUNCTION pulse_tenant_for_clerk_org(org_id text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT id FROM tenants WHERE clerk_org_id = org_id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_tenant_for_clerk_org(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_tenant_for_clerk_org(text) TO pulse_app;
