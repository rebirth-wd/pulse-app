-- Operator (super-admin) access and "Link this business" requests (D28-D31). Hand-written.
-- RLS stays ENABLE + FORCE everywhere and pulse_app still has no BYPASSRLS (D2). Cross-tenant work goes only
-- through the SECURITY DEFINER functions below, like pulse_tenants_with_overdue (D19). The Worker calls the
-- pulse_op_* functions only after verifying an operator's Clerk session (OPERATOR_USER_IDS, D28).
-- Every operator change writes an operator_audit row in the same transaction. Reads expose no lead contact details.

-- Operator-level tables: RLS on, no policy, no grants. Only the functions below touch them.
ALTER TABLE operator_audit ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE operator_audit FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE link_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE link_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON operator_audit, link_requests FROM pulse_app;
--> statement-breakpoint

CREATE FUNCTION pulse_valid_org_id(org_id text) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT org_id ~ '^org_[A-Za-z0-9_]{4,64}$' $$;
--> statement-breakpoint

-- Dashboard entry point (replaces pulse_tenant_for_clerk_org in the Worker; that one stays for old deploys).
-- A verified org id -> its tenant and whether it is suspended, or, when unlinked, the state of its link request.
CREATE FUNCTION pulse_org_access(org_id text)
  RETURNS TABLE (tenant_id uuid, suspended boolean, request_status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT t.id, t.suspended_at IS NOT NULL, NULL::text FROM tenants t WHERE t.clerk_org_id = org_id
    UNION ALL
    SELECT NULL::uuid, false, r.status FROM link_requests r
     WHERE r.org_id = pulse_org_access.org_id AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.clerk_org_id = pulse_org_access.org_id)
  $$;
--> statement-breakpoint

-- "Link this business" button. Ids come from the verified token; org_name is display-only. Returns
-- 'linked' if the org is already linked, else 'pending'. A declined org may ask again. Capped at 200 open requests.
CREATE FUNCTION pulse_request_link(org_id text, user_id text, org_name text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    IF NOT pulse_valid_org_id(org_id) THEN RAISE EXCEPTION 'invalid_org_id'; END IF;
    IF EXISTS (SELECT 1 FROM tenants t WHERE t.clerk_org_id = pulse_request_link.org_id) THEN RETURN 'linked'; END IF;
    IF NOT EXISTS (SELECT 1 FROM link_requests r WHERE r.org_id = pulse_request_link.org_id)
       AND (SELECT count(*) FROM link_requests) >= 200 THEN
      RAISE EXCEPTION 'too_many_requests';
    END IF;
    INSERT INTO link_requests AS r (org_id, user_id, org_name, status, requested_at)
      VALUES (org_id, user_id, left(btrim(org_name), 100), 'pending', now())
      ON CONFLICT ON CONSTRAINT link_requests_pkey DO UPDATE SET user_id = excluded.user_id, org_name = excluded.org_name, status = 'pending', requested_at = now();
    RETURN 'pending';
  END
  $$;
--> statement-breakpoint

-- ---------- Operator reads (no lead contact details) ----------

CREATE FUNCTION pulse_op_tenants()
  RETURNS TABLE (id uuid, name text, notify_email text, clerk_org_id text, suspended_at timestamptz, created_at timestamptz,
                 site_keys text[], lead_count bigint, new_count bigint, overdue_count bigint, last_lead_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT t.id, t.name, t.notify_email, t.clerk_org_id, t.suspended_at, t.created_at,
           coalesce((SELECT array_agg(k.key ORDER BY k.created_at) FROM site_keys k WHERE k.tenant_id = t.id), '{}'),
           coalesce(e.total, 0), coalesce(e.fresh, 0), coalesce(e.overdue, 0), e.last_at
      FROM tenants t
      LEFT JOIN LATERAL (
        SELECT count(*) AS total,
               count(*) FILTER (WHERE q.status = 'new') AS fresh,
               count(*) FILTER (WHERE q.status = 'new' AND q.created_at < now() - interval '24 hours') AS overdue,
               max(q.created_at) AS last_at
          FROM enquiries q WHERE q.tenant_id = t.id
      ) e ON true
     ORDER BY t.name
  $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_link_requests()
  RETURNS TABLE (org_id text, user_id text, org_name text, status text, requested_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT r.org_id, r.user_id, r.org_name, r.status, r.requested_at FROM link_requests r ORDER BY r.requested_at DESC $$;
--> statement-breakpoint

-- Bell feed: newest leads across tenants. Project, suburb and status only: no name, email, phone or message.
CREATE FUNCTION pulse_op_recent_leads(max_rows integer)
  RETURNS TABLE (id uuid, tenant_id uuid, tenant_name text, project_label text, suburb text, status text, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT q.id, q.tenant_id, t.name, q.project_label, q.suburb, q.status, q.created_at
      FROM enquiries q JOIN tenants t ON t.id = q.tenant_id
     WHERE q.created_at > now() - interval '14 days'
     ORDER BY q.created_at DESC
     LIMIT least(greatest(max_rows, 1), 50)
  $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_audit(max_rows integer)
  RETURNS TABLE (id uuid, actor text, action text, tenant_id uuid, detail jsonb, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT a.id, a.actor, a.action, a.tenant_id, a.detail, a.created_at FROM operator_audit a
        ORDER BY a.created_at DESC LIMIT least(greatest(max_rows, 1), 200) $$;
--> statement-breakpoint

-- ---------- Operator changes (each one audited in the same transaction) ----------

CREATE FUNCTION pulse_op_link(actor text, tenant uuid, org_id text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE previous text;
  BEGIN
    IF NOT pulse_valid_org_id(org_id) THEN RAISE EXCEPTION 'invalid_org_id'; END IF;
    SELECT t.clerk_org_id INTO previous FROM tenants t WHERE t.id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    IF EXISTS (SELECT 1 FROM tenants t WHERE t.clerk_org_id = pulse_op_link.org_id AND t.id <> tenant) THEN
      RAISE EXCEPTION 'org_in_use';
    END IF;
    UPDATE tenants SET clerk_org_id = org_id WHERE id = tenant;
    DELETE FROM link_requests r WHERE r.org_id = pulse_op_link.org_id;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'link', tenant, jsonb_build_object('orgId', org_id, 'previousOrgId', previous));
  END
  $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_unlink(actor text, tenant uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE previous text;
  BEGIN
    SELECT t.clerk_org_id INTO previous FROM tenants t WHERE t.id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    UPDATE tenants SET clerk_org_id = NULL WHERE id = tenant;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'unlink', tenant, jsonb_build_object('previousOrgId', previous));
  END
  $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_set_suspended(actor text, tenant uuid, suspended boolean) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    UPDATE tenants SET suspended_at = CASE WHEN suspended THEN coalesce(suspended_at, now()) END WHERE id = tenant;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, CASE WHEN suspended THEN 'suspend' ELSE 'resume' END, tenant, '{}'::jsonb);
  END
  $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_decline_request(actor text, org_id text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    UPDATE link_requests r SET status = 'declined' WHERE r.org_id = pulse_op_decline_request.org_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'request_not_found'; END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'decline', NULL, jsonb_build_object('orgId', org_id));
  END
  $$;
--> statement-breakpoint

-- Onboard a business from the operator dashboard: tenant + site + site key, optionally linked to an org.
-- Same shape as the owner-role provision script (D23).
CREATE FUNCTION pulse_op_create_tenant(actor text, tenant_name text, notify_email text, site_key text, site_name text,
                                       allowed_origins text[], privacy_url text, consent_text text, form_config jsonb,
                                       org_id text)
  RETURNS TABLE (tenant_id uuid, site_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE t uuid; s uuid;
  BEGIN
    IF org_id IS NOT NULL THEN
      IF NOT pulse_valid_org_id(org_id) THEN RAISE EXCEPTION 'invalid_org_id'; END IF;
      IF EXISTS (SELECT 1 FROM tenants x WHERE x.clerk_org_id = org_id) THEN RAISE EXCEPTION 'org_in_use'; END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM site_keys k WHERE k.key = site_key) THEN RAISE EXCEPTION 'site_key_in_use'; END IF;
    INSERT INTO tenants (name, notify_email, clerk_org_id) VALUES (tenant_name, notify_email, org_id) RETURNING id INTO t;
    INSERT INTO sites (tenant_id, name, allowed_origins, privacy_url, consent_text, form_config)
      VALUES (t, site_name, allowed_origins, privacy_url, consent_text, form_config) RETURNING id INTO s;
    INSERT INTO site_keys (key, tenant_id, site_id) VALUES (site_key, t, s);
    IF org_id IS NOT NULL THEN DELETE FROM link_requests r WHERE r.org_id = pulse_op_create_tenant.org_id; END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'create_tenant', t, jsonb_build_object('name', tenant_name, 'siteKey', site_key, 'orgId', org_id));
    RETURN QUERY SELECT t, s;
  END
  $$;
--> statement-breakpoint

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pulse_org_access(text)', 'pulse_request_link(text,text,text)', 'pulse_op_tenants()', 'pulse_op_link_requests()',
    'pulse_op_recent_leads(integer)', 'pulse_op_audit(integer)', 'pulse_op_link(text,uuid,text)', 'pulse_op_unlink(text,uuid)',
    'pulse_op_set_suspended(text,uuid,boolean)', 'pulse_op_decline_request(text,text)',
    'pulse_op_create_tenant(text,text,text,text,text,text[],text,text,jsonb,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pulse_app', f);
  END LOOP;
END
$$;
