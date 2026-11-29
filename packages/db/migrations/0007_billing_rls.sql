-- Plans, entitlements and Stripe billing state (D32-D34). Hand-written: RLS, grants and SECURITY DEFINER functions.
-- RLS stays ENABLE + FORCE and pulse_app still has no BYPASSRLS (D2). The app role can read its own tenant's
-- subscription and overrides, and never writes them directly. Writes go through the functions below, which the
-- Worker calls only after verifying a Stripe webhook signature or a Clerk session.

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE subscriptions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON subscriptions USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
ALTER TABLE entitlement_overrides ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE entitlement_overrides FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON entitlement_overrides USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant());
--> statement-breakpoint
GRANT SELECT ON subscriptions, entitlement_overrides TO pulse_app;
--> statement-breakpoint
-- Webhook event ids: RLS on, no policy, no grants. Only pulse_billing_apply() touches it.
ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE billing_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON billing_events FROM pulse_app;
--> statement-breakpoint

-- Every tenant has exactly one subscription row. Tenants created by the owner role (provision) or by the operator
-- are Rebirth clients: plan `managed` (the column defaults). Self-serve signup sets `free` itself.
CREATE FUNCTION pulse_tenant_default_subscription() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    INSERT INTO subscriptions (tenant_id) VALUES (NEW.id) ON CONFLICT (tenant_id) DO NOTHING;
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_tenant_default_subscription() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER tenants_default_subscription AFTER INSERT ON tenants
  FOR EACH ROW EXECUTE FUNCTION pulse_tenant_default_subscription();
--> statement-breakpoint
-- Existing tenants (tenant #1) are Rebirth clients.
INSERT INTO subscriptions (tenant_id) SELECT id FROM tenants ON CONFLICT (tenant_id) DO NOTHING;
--> statement-breakpoint

-- Plan -> modules. Must match PLANS in @rebirth-wd/shared (apps/api/src/modules/billing/billing.test.ts checks every plan).
CREATE FUNCTION pulse_plan_modules(plan text) RETURNS text[]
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

-- What a tenant may use right now: (plan modules + operator grants) - operator removals. A Stripe status that is
-- not active, trialing or past_due falls back to Free. No subscription row means nothing (fail closed).
CREATE FUNCTION pulse_effective_modules(tenant uuid) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT coalesce(array_agg(x.m ORDER BY array_position(ARRAY['analytics','enquiries','content','ai'], x.m)), ARRAY[]::text[])
      FROM (
        SELECT unnest(pulse_plan_modules(CASE WHEN s.status IN ('active','trialing','past_due') THEN s.plan ELSE 'free' END)) AS m
          FROM subscriptions s WHERE s.tenant_id = tenant
        UNION
        SELECT o.module FROM entitlement_overrides o
         WHERE o.tenant_id = tenant AND o.granted AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.tenant_id = tenant)
        EXCEPT
        SELECT o.module FROM entitlement_overrides o WHERE o.tenant_id = tenant AND NOT o.granted
      ) x
  $$;
--> statement-breakpoint

-- Dashboard: one call for the plan, its state and the effective modules of the tenant in the verified session.
CREATE FUNCTION pulse_tenant_entitlements(tenant uuid)
  RETURNS TABLE (plan text, source text, status text, modules text[], current_period_end timestamptz, cancel_at_period_end boolean, has_customer boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT s.plan, s.source, s.status, pulse_effective_modules(s.tenant_id), s.current_period_end, s.cancel_at_period_end,
           s.stripe_customer_id IS NOT NULL
      FROM subscriptions s WHERE s.tenant_id = tenant
  $$;
--> statement-breakpoint

-- Public entry point (D19): a site key -> ids plus the tenant's modules, so the widget routes need no second query.
CREATE FUNCTION pulse_site_for_key(site_key text)
  RETURNS TABLE (tenant_id uuid, site_id uuid, modules text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT k.tenant_id, k.site_id, pulse_effective_modules(k.tenant_id) FROM site_keys k WHERE k.key = site_key $$;
--> statement-breakpoint

-- Follow-up cron: only tenants whose plan includes the enquiry tracker get overdue flags and digests.
CREATE OR REPLACE FUNCTION pulse_tenants_with_overdue(cutoff timestamptz) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT d.tenant_id
      FROM (SELECT DISTINCT e.tenant_id FROM enquiries e WHERE e.status = 'new' AND e.overdue_at IS NULL AND e.created_at < cutoff) d
     WHERE 'enquiries' = ANY (pulse_effective_modules(d.tenant_id))
  $$;
--> statement-breakpoint

-- Checkout: remember the tenant's Stripe customer the first time, and return the one on file. Managed tenants
-- (source operator) are never billed through Stripe, so they get none.
CREATE FUNCTION pulse_billing_set_customer(tenant uuid, customer text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE current text;
  BEGIN
    IF customer !~ '^cus_[A-Za-z0-9]{1,250}$' THEN RAISE EXCEPTION 'invalid_customer'; END IF;
    UPDATE subscriptions s SET stripe_customer_id = customer, updated_at = now()
     WHERE s.tenant_id = tenant AND s.stripe_customer_id IS NULL AND s.source <> 'operator';
    SELECT s.stripe_customer_id INTO current FROM subscriptions s WHERE s.tenant_id = tenant;
    RETURN current;
  END
  $$;
--> statement-breakpoint

-- Applies one verified Stripe event. Idempotent on the event id, ordered by the event's creation time (Stripe does
-- not deliver in order), and tied to the customer stored at checkout. Returns what happened:
--   applied | duplicate | ignored | stale | unknown_customer | tenant_mismatch | managed | unknown_plan
CREATE FUNCTION pulse_billing_apply(event_id text, event_type text, event_at timestamptz, tenant uuid, customer text,
                                    subscription text, new_plan text, new_status text, period_end timestamptz,
                                    cancel_at_end boolean) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    cur subscriptions%ROWTYPE;
    entitled constant text[] := ARRAY['active','trialing','past_due'];
  BEGIN
    INSERT INTO billing_events (id, type) VALUES (event_id, event_type) ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND THEN RETURN 'duplicate'; END IF;
    IF customer IS NULL OR new_status IS NULL THEN RETURN 'ignored'; END IF;

    SELECT * INTO cur FROM subscriptions s WHERE s.stripe_customer_id = customer FOR UPDATE;
    IF NOT FOUND THEN RETURN 'unknown_customer'; END IF;
    IF tenant IS NOT NULL AND cur.tenant_id <> tenant THEN RETURN 'tenant_mismatch'; END IF;
    IF cur.source = 'operator' THEN RETURN 'managed'; END IF;
    IF cur.stripe_event_at IS NOT NULL AND event_at < cur.stripe_event_at THEN RETURN 'stale'; END IF;

    -- An event about a subscription other than the one on file only counts if it takes over as the paying one.
    IF cur.stripe_subscription_id IS NOT NULL AND cur.stripe_subscription_id IS DISTINCT FROM subscription
       AND cur.status = ANY (entitled) AND NOT (new_status = ANY (entitled)) THEN
      RETURN 'ignored';
    END IF;

    IF new_status IN ('canceled', 'incomplete_expired') THEN
      UPDATE subscriptions s
         SET plan = 'free', source = 'free', status = 'active', stripe_subscription_id = NULL, current_period_end = NULL,
             cancel_at_period_end = false, stripe_event_at = event_at, updated_at = now()
       WHERE s.tenant_id = cur.tenant_id;
      RETURN 'applied';
    END IF;

    IF new_plan IS NULL OR new_plan NOT IN ('leads', 'site', 'pro') THEN RETURN 'unknown_plan'; END IF;
    UPDATE subscriptions s
       SET plan = new_plan, source = 'stripe', status = new_status, stripe_subscription_id = subscription,
           current_period_end = period_end, cancel_at_period_end = coalesce(cancel_at_end, false),
           stripe_event_at = event_at, updated_at = now()
     WHERE s.tenant_id = cur.tenant_id;
    RETURN 'applied';
  END
  $$;
--> statement-breakpoint

-- Self-serve signup (D35): a verified Clerk org that is not linked yet gets its own tenant on the Free plan.
-- No site and no site key, so it cannot take enquiries or send email. One tenant per org (unique clerk_org_id);
-- calling it again returns the same tenant. At most 3 signups per user and 50 in total per 24 hours.
-- Each signup is written to operator_audit so the operator sees it.
CREATE FUNCTION pulse_self_provision(org_id text, user_id text, org_name text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    t uuid;
    clean text := coalesce(nullif(left(btrim(org_name), 80), ''), 'My business');
  BEGIN
    IF NOT pulse_valid_org_id(org_id) THEN RAISE EXCEPTION 'invalid_org_id'; END IF;
    SELECT x.id INTO t FROM tenants x WHERE x.clerk_org_id = pulse_self_provision.org_id;
    IF FOUND THEN RETURN t; END IF;
    IF (SELECT count(*) FROM operator_audit a
         WHERE a.action = 'self_signup' AND a.actor = pulse_self_provision.user_id AND a.created_at > now() - interval '24 hours') >= 3
       OR (SELECT count(*) FROM operator_audit a WHERE a.action = 'self_signup' AND a.created_at > now() - interval '24 hours') >= 50 THEN
      RAISE EXCEPTION 'too_many_requests';
    END IF;
    BEGIN
      INSERT INTO tenants (name, notify_email, clerk_org_id) VALUES (clean, '', org_id) RETURNING id INTO t;
    EXCEPTION WHEN unique_violation THEN
      -- Two requests for the same org at once: the other one made the tenant.
      SELECT x.id INTO t FROM tenants x WHERE x.clerk_org_id = pulse_self_provision.org_id;
      RETURN t;
    END;
    -- The tenants trigger made a `managed` row; a self-serve business starts on Free.
    UPDATE subscriptions s SET plan = 'free', source = 'free', status = 'active', updated_at = now() WHERE s.tenant_id = t;
    DELETE FROM link_requests r WHERE r.org_id = pulse_self_provision.org_id;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (user_id, 'self_signup', t, jsonb_build_object('orgId', org_id, 'name', clean));
    RETURN t;
  END
  $$;
--> statement-breakpoint

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pulse_effective_modules(uuid)', 'pulse_tenant_entitlements(uuid)', 'pulse_site_for_key(text)',
    'pulse_billing_set_customer(uuid,text)', 'pulse_self_provision(text,text,text)',
    'pulse_billing_apply(text,text,timestamptz,uuid,text,text,text,text,timestamptz,boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pulse_app', f);
  END LOOP;
END
$$;
