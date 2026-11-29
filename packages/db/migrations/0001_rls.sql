-- D2: tenant isolation. Hand-written (drizzle-kit cannot emit FORCE ROW LEVEL SECURITY).
-- Runs as the owner role. The app connects as pulse_app: no BYPASSRLS, not the owner, so RLS always applies.
-- LOGIN and the password are set out of band (deploy workflow / test setup), never in a migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulse_app') THEN
    CREATE ROLE pulse_app NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL; -- created concurrently (roles are cluster-wide)
END
$$;
--> statement-breakpoint
ALTER ROLE pulse_app NOBYPASSRLS;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO pulse_app;
--> statement-breakpoint

-- Transaction-local tenant, set only by withTenant(). Unset or empty means NULL, which matches no row.
CREATE FUNCTION pulse_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON tenants USING (id = pulse_current_tenant()) WITH CHECK (id = pulse_current_tenant());
--> statement-breakpoint

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sites FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON sites USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint

ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE enquiries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON enquiries USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint

ALTER TABLE email_suppressions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE email_suppressions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON email_suppressions USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint

-- site_keys is a public directory (key -> ids). Read-only for the app; keys are issued by the owner role.
GRANT SELECT ON site_keys TO pulse_app;
--> statement-breakpoint
GRANT SELECT ON tenants, sites TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON enquiries TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON email_suppressions TO pulse_app;
--> statement-breakpoint

-- The follow-up cron needs to know which tenants have overdue leads before it can enter withTenant().
-- Returns ids only. SECURITY DEFINER runs as the owner; search_path pinned.
CREATE FUNCTION pulse_tenants_with_overdue(cutoff timestamptz) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT DISTINCT tenant_id FROM enquiries WHERE status = 'new' AND overdue_at IS NULL AND created_at < cutoff $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_tenants_with_overdue(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_tenants_with_overdue(timestamptz) TO pulse_app;
