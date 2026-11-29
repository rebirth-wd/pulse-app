-- "Add your website" (D42): a business adds its own site from the dashboard. Function only: no table changes.
-- The app role cannot insert into sites or site_keys (D2, D19), so this is the one audited door. The caller (the
-- API, after it verified an org admin's session) passes the tenant from that session and the plan's site limit.
-- If the tenant has no alert email yet (self-serve signups start without one), the one given here is stored.
CREATE FUNCTION pulse_tenant_add_site(tenant uuid, user_id text, site_key text, site_name text, allowed_origins text[],
                                      privacy_url text, consent_text text, form_config jsonb, notify_email text,
                                      max_sites integer)
  RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    s uuid;
    cur tenants%ROWTYPE;
  BEGIN
    -- The row lock makes two requests at once queue up, so the site limit cannot be passed by a double click.
    SELECT * INTO cur FROM tenants t WHERE t.id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    IF (SELECT count(*) FROM sites x WHERE x.tenant_id = tenant) >= greatest(coalesce(max_sites, 0), 0) THEN RAISE EXCEPTION 'site_limit'; END IF;
    IF coalesce(btrim(cur.notify_email), '') = '' THEN
      IF coalesce(btrim(notify_email), '') = '' THEN RAISE EXCEPTION 'notify_email_required'; END IF;
      UPDATE tenants t SET notify_email = btrim(pulse_tenant_add_site.notify_email) WHERE t.id = tenant;
    END IF;
    IF EXISTS (SELECT 1 FROM site_keys k WHERE k.key = site_key) THEN RAISE EXCEPTION 'site_key_in_use'; END IF;
    INSERT INTO sites (tenant_id, name, allowed_origins, privacy_url, consent_text, form_config)
      VALUES (tenant, site_name, allowed_origins, privacy_url, consent_text, form_config) RETURNING id INTO s;
    INSERT INTO site_keys (key, tenant_id, site_id) VALUES (site_key, tenant, s);
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (user_id, 'add_site', tenant, jsonb_build_object('name', site_name, 'siteKey', site_key, 'origins', to_jsonb(allowed_origins)));
    RETURN s;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_tenant_add_site(uuid,text,text,text,text[],text,text,jsonb,text,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_tenant_add_site(uuid,text,text,text,text[],text,text,jsonb,text,integer) TO pulse_app;
