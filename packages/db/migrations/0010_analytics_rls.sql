-- Website analytics (D37). Hand-written: RLS, grants and the cron's SECURITY DEFINER entry point.
-- RLS stays ENABLE + FORCE and pulse_app has no BYPASSRLS (D2).

ALTER TABLE analytics_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE analytics_sources FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON analytics_sources USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
ALTER TABLE analytics_daily ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE analytics_daily FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON analytics_daily USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics_sources, analytics_daily TO pulse_app;
--> statement-breakpoint

-- Cron entry point (D19: ids only). Sources that miss yesterday (in their own time zone) or whose 90 days of
-- history are not filled yet, for tenants whose plan includes analytics. A source that failed is left alone for
-- 6 hours. Least recently tried first. 90 must match ANALYTICS_HISTORY_DAYS in packages/db/src/analytics.ts.
CREATE FUNCTION pulse_analytics_due(max_rows integer)
  RETURNS TABLE (tenant_id uuid, source_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT s.tenant_id, s.id
      FROM analytics_sources s
      JOIN pg_timezone_names z ON z.name = s.timezone
     WHERE (s.last_synced_date IS NULL
            OR s.last_synced_date < (now() AT TIME ZONE s.timezone)::date - 1
            OR s.oldest_synced_date > (now() AT TIME ZONE s.timezone)::date - 90)
       AND (s.last_error IS NULL OR s.last_attempt_at IS NULL OR s.last_attempt_at < now() - interval '6 hours')
       AND 'analytics' = ANY (pulse_effective_modules(s.tenant_id))
     ORDER BY s.last_attempt_at ASC NULLS FIRST, s.created_at ASC
     LIMIT greatest(0, least(max_rows, 100))
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_analytics_due(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_analytics_due(integer) TO pulse_app;
