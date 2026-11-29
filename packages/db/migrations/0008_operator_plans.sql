-- Operator plan management (D33, D41). Functions only: no table changes.
-- The operator sees each tenant's plan, can set a plan by hand (comp a client, or move one back to Free) and can
-- grant or remove single modules. Every change writes operator_audit in the same transaction (D29).

-- Plan, state and overrides for every tenant. No Stripe ids leave the database: only whether they exist.
CREATE FUNCTION pulse_op_plans()
  RETURNS TABLE (tenant_id uuid, plan text, source text, status text, current_period_end timestamptz, cancel_at_period_end boolean,
                 has_stripe_subscription boolean, modules text[], granted text[], revoked text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT s.tenant_id, s.plan, s.source, s.status, s.current_period_end, s.cancel_at_period_end,
           s.stripe_subscription_id IS NOT NULL AND s.status NOT IN ('canceled', 'incomplete_expired'),
           pulse_effective_modules(s.tenant_id),
           coalesce((SELECT array_agg(o.module ORDER BY o.module) FROM entitlement_overrides o WHERE o.tenant_id = s.tenant_id AND o.granted), '{}'),
           coalesce((SELECT array_agg(o.module ORDER BY o.module) FROM entitlement_overrides o WHERE o.tenant_id = s.tenant_id AND NOT o.granted), '{}')
      FROM subscriptions s
  $$;
--> statement-breakpoint

-- Sets a tenant's plan by hand. Refused while a Stripe subscription is running (`stripe_subscription_active`):
-- the business must cancel it first, otherwise Stripe would keep charging for a plan Pulse no longer shows.
-- A paid plan set here is a comp: source `operator`, never billed. The Stripe customer id is kept, so the
-- business can still open its invoices and can subscribe again later.
CREATE FUNCTION pulse_op_set_plan(actor text, tenant uuid, new_plan text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    cur subscriptions%ROWTYPE;
  BEGIN
    IF new_plan IS NULL OR new_plan NOT IN ('free', 'leads', 'site', 'pro', 'managed') THEN RAISE EXCEPTION 'unknown_plan'; END IF;
    SELECT * INTO cur FROM subscriptions s WHERE s.tenant_id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    IF cur.stripe_subscription_id IS NOT NULL AND cur.status NOT IN ('canceled', 'incomplete_expired') THEN
      RAISE EXCEPTION 'stripe_subscription_active';
    END IF;
    UPDATE subscriptions s
       SET plan = new_plan,
           source = CASE WHEN new_plan = 'free' THEN 'free' ELSE 'operator' END,
           status = 'active', stripe_subscription_id = NULL, current_period_end = NULL, cancel_at_period_end = false, updated_at = now()
     WHERE s.tenant_id = tenant;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'set_plan', tenant, jsonb_build_object('from', cur.plan, 'to', new_plan));
  END
  $$;
--> statement-breakpoint

-- Adds (`grant`) or removes (`revoke`) one module for a tenant on top of its plan, or goes back to the plan (`clear`).
CREATE FUNCTION pulse_op_set_module(actor text, tenant uuid, module_key text, mode text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    IF module_key IS NULL OR module_key NOT IN ('analytics', 'enquiries', 'content', 'ai') THEN RAISE EXCEPTION 'unknown_module'; END IF;
    IF mode IS NULL OR mode NOT IN ('grant', 'revoke', 'clear') THEN RAISE EXCEPTION 'unknown_mode'; END IF;
    PERFORM 1 FROM tenants t WHERE t.id = tenant;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    IF mode = 'clear' THEN
      DELETE FROM entitlement_overrides o WHERE o.tenant_id = tenant AND o.module = module_key;
    ELSE
      INSERT INTO entitlement_overrides (tenant_id, module, granted, by_user_id)
        VALUES (tenant, module_key, mode = 'grant', actor)
        ON CONFLICT (tenant_id, module) DO UPDATE SET granted = EXCLUDED.granted, by_user_id = EXCLUDED.by_user_id, created_at = now();
    END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'set_module', tenant, jsonb_build_object('module', module_key, 'mode', mode));
  END
  $$;
--> statement-breakpoint

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pulse_op_plans()', 'pulse_op_set_plan(text,uuid,text)', 'pulse_op_set_module(text,uuid,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pulse_app', f);
  END LOOP;
END
$$;
