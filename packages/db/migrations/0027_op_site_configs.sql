-- D70: the operator console shows what each of a business's websites declared about itself (D67).
-- Additive: one new read-only function, nothing existing changes. Like every operator read it is SECURITY DEFINER
-- (pulse_app has no BYPASSRLS) and returns no lead data: only the site's own public description of itself.
CREATE FUNCTION pulse_op_site_configs(tenant uuid)
  RETURNS TABLE (site_id uuid, name text, site_keys text[], allowed_origins text[], config jsonb, synced_at timestamptz, error text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT s.id, s.name,
           coalesce((SELECT array_agg(k.key ORDER BY k.created_at) FROM site_keys k WHERE k.tenant_id = s.tenant_id AND k.site_id = s.id), '{}'),
           s.allowed_origins, c.config, c.synced_at, c.error
      FROM sites s LEFT JOIN site_configs c ON c.tenant_id = s.tenant_id AND c.site_id = s.id
     WHERE s.tenant_id = tenant
     ORDER BY s.created_at
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_op_site_configs(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_op_site_configs(uuid) TO pulse_app;
