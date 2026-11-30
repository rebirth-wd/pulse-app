-- "Report a problem" (D57). Hand-written. Additive only.
-- The table is tenant-owned (RLS ENABLE + FORCE, D2), and the app role gets no grant on it at all: a report is
-- written by pulse_report_problem (which caps how many a business can send a day) and read or closed only by the
-- operator functions, like link_requests (0005). Closing a report is audited.

ALTER TABLE problem_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE problem_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON problem_reports USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
REVOKE ALL ON problem_reports FROM pulse_app;
--> statement-breakpoint

-- A signed-in person in a business reports a problem. The caller passes the tenant and user of a verified session,
-- never values from the request. At most 10 reports per business in any 24 hours.
CREATE FUNCTION pulse_report_problem(tenant uuid, user_id text, page text, message text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE new_id uuid;
  BEGIN
    PERFORM 1 FROM tenants t WHERE t.id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    IF (SELECT count(*) FROM problem_reports r WHERE r.tenant_id = tenant AND r.created_at > now() - interval '24 hours') >= 10 THEN
      RAISE EXCEPTION 'too_many_reports';
    END IF;
    INSERT INTO problem_reports (tenant_id, user_id, page, message)
      VALUES (tenant, pulse_report_problem.user_id, pulse_report_problem.page, pulse_report_problem.message)
      RETURNING id INTO new_id;
    RETURN new_id;
  END
  $$;
--> statement-breakpoint

-- The operator's list: open reports first, then newest. Carries the business name, never lead details.
CREATE FUNCTION pulse_op_problem_reports(max integer)
  RETURNS TABLE (id uuid, tenant_id uuid, tenant_name text, user_id text, page text, message text, status text, created_at timestamptz, resolved_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT r.id, r.tenant_id, t.name, r.user_id, r.page, r.message, r.status, r.created_at, r.resolved_at
    FROM problem_reports r JOIN tenants t ON t.id = r.tenant_id
    ORDER BY (r.status = 'open') DESC, r.created_at DESC
    LIMIT least(greatest(max, 1), 200)
  $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_open_problem_reports() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT count(*)::integer FROM problem_reports r WHERE r.status = 'open' $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_resolve_problem_report(actor text, report uuid, resolved boolean) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE owner_tenant uuid;
  BEGIN
    UPDATE problem_reports r
      SET status = CASE WHEN resolved THEN 'resolved' ELSE 'open' END,
          resolved_at = CASE WHEN resolved THEN coalesce(r.resolved_at, now()) END
      WHERE r.id = report
      RETURNING r.tenant_id INTO owner_tenant;
    IF NOT FOUND THEN RAISE EXCEPTION 'report_not_found'; END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, CASE WHEN resolved THEN 'problem_resolved' ELSE 'problem_reopened' END, owner_tenant, jsonb_build_object('reportId', report));
  END
  $$;
--> statement-breakpoint

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pulse_report_problem(uuid,text,text,text)', 'pulse_op_problem_reports(integer)', 'pulse_op_open_problem_reports()',
    'pulse_op_resolve_problem_report(text,uuid,boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pulse_app', f);
  END LOOP;
END
$$;
