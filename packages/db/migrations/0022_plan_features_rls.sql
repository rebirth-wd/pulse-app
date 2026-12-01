-- Plan features in the database (D62). Hand-written. Additive only: one new table (0021), new functions, and
-- pulse_plan_modules() now reads the table. Seeded with the map that was in code, so nothing changes until the
-- operator edits it. Prices and Stripe are untouched: this is only which modules a plan includes.
--
-- plan_features is not tenant-owned: RLS on with no policy and no grants for the app role. Everyone reads it
-- through pulse_plan_modules() (inside the entitlement query that already runs, so gating costs no extra round
-- trip); the operator writes it through the audited functions below. Per-business overrides still win, because
-- pulse_effective_modules() applies them on top of whatever this returns.

ALTER TABLE plan_features ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE plan_features FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON plan_features FROM pulse_app;
--> statement-breakpoint

-- The defaults: the map that lived in pulse_plan_modules() (0007). Must match PLANS in @rebirth-wd/shared
-- (apps/api/src/modules/billing/billing.test.ts checks every plan). "Reset to defaults" goes back to this.
CREATE FUNCTION pulse_plan_default_modules(plan text) RETURNS text[]
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT CASE plan
      WHEN 'free' THEN ARRAY['analytics']
      WHEN 'leads' THEN ARRAY['analytics','enquiries']
      WHEN 'site' THEN ARRAY['analytics','enquiries','content']
      WHEN 'pro' THEN ARRAY['analytics','enquiries','content','ai']
      WHEN 'managed' THEN ARRAY['analytics','enquiries','content','ai']
      ELSE ARRAY[]::text[]
    END
  $$;
--> statement-breakpoint

INSERT INTO plan_features (plan_id, modules)
  SELECT p, pulse_plan_default_modules(p) FROM unnest(ARRAY['free','leads','site','pro','managed']) p
  ON CONFLICT (plan_id) DO NOTHING;
--> statement-breakpoint

-- Plan -> modules, now from the table. A plan without a row (a plan added later) uses its default.
CREATE OR REPLACE FUNCTION pulse_plan_modules(plan text) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT coalesce((SELECT f.modules FROM plan_features f WHERE f.plan_id = plan), pulse_plan_default_modules(plan))
  $$;
--> statement-breakpoint

-- The operator's grid: every plan, what it includes now, its default, and how many businesses are on it.
CREATE FUNCTION pulse_op_plan_features()
  RETURNS TABLE (plan_id text, modules text[], default_modules text[], businesses integer, updated_by text, updated_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT p.id, pulse_plan_modules(p.id), pulse_plan_default_modules(p.id),
           (SELECT count(*)::integer FROM subscriptions s WHERE s.plan = p.id),
           f.updated_by, f.updated_at
      FROM unnest(ARRAY['free','leads','site','pro','managed']) WITH ORDINALITY AS p(id, n)
      LEFT JOIN plan_features f ON f.plan_id = p.id
     ORDER BY p.n
  $$;
--> statement-breakpoint

-- Internal: applies {"plan": ["module", ...], ...}. Plans left out stay as they are. Writes one audit row listing
-- every plan that really changed, and none when nothing did. Returns how many plans changed.
CREATE FUNCTION pulse_plan_features_apply(actor text, changes jsonb, audit_action text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    known constant text[] := ARRAY['analytics','enquiries','content','ai'];
    k text;
    wanted text[];
    cur text[];
    changed jsonb := '[]'::jsonb;
  BEGIN
    IF changes IS NULL OR jsonb_typeof(changes) <> 'object' THEN RAISE EXCEPTION 'unknown_plan'; END IF;
    LOCK TABLE plan_features IN SHARE ROW EXCLUSIVE MODE;
    FOR k IN SELECT jsonb_object_keys(changes) ORDER BY 1 LOOP
      IF k NOT IN ('free','leads','site','pro','managed') THEN RAISE EXCEPTION 'unknown_plan'; END IF;
      IF jsonb_typeof(changes -> k) <> 'array' THEN RAISE EXCEPTION 'unknown_module'; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(changes -> k) e WHERE jsonb_typeof(e) <> 'string' OR NOT ((e #>> '{}') = ANY (known))) THEN
        RAISE EXCEPTION 'unknown_module';
      END IF;
      -- Always stored in the one order, without repeats.
      SELECT coalesce(array_agg(m ORDER BY array_position(known, m)), ARRAY[]::text[]) INTO wanted
        FROM (SELECT DISTINCT e #>> '{}' AS m FROM jsonb_array_elements(changes -> k) e) d;
      cur := pulse_plan_modules(k);
      IF cur IS DISTINCT FROM wanted THEN
        INSERT INTO plan_features (plan_id, modules, updated_by, updated_at) VALUES (k, wanted, actor, now())
          ON CONFLICT (plan_id) DO UPDATE SET modules = EXCLUDED.modules, updated_by = EXCLUDED.updated_by, updated_at = now();
        changed := changed || jsonb_build_object('plan', k, 'from', to_jsonb(cur), 'to', to_jsonb(wanted));
      END IF;
    END LOOP;
    IF jsonb_array_length(changed) > 0 THEN
      INSERT INTO operator_audit (actor, action, tenant_id, detail) VALUES (actor, audit_action, NULL, jsonb_build_object('changes', changed));
    END IF;
    RETURN jsonb_array_length(changed);
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_plan_features_apply(text, jsonb, text) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION pulse_op_set_plan_features(actor text, changes jsonb) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT pulse_plan_features_apply(actor, changes, 'set_plan_features') $$;
--> statement-breakpoint

CREATE FUNCTION pulse_op_reset_plan_features(actor text) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT pulse_plan_features_apply(
      actor,
      (SELECT jsonb_object_agg(p, to_jsonb(pulse_plan_default_modules(p))) FROM unnest(ARRAY['free','leads','site','pro','managed']) p),
      'reset_plan_features')
  $$;
--> statement-breakpoint

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pulse_op_plan_features()', 'pulse_op_set_plan_features(text,jsonb)', 'pulse_op_reset_plan_features(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pulse_app', f);
  END LOOP;
END
$$;
