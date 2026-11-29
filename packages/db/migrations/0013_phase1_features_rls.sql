-- Phase 1 prototype: per-client feature toggles, per-client settings and the feature tables. Hand-written.
-- Additive only: no existing column, row or function signature changes. RLS stays ENABLE + FORCE on every
-- tenant-owned table and pulse_app still has no BYPASSRLS (D2). Feature toggles reuse `entitlement_overrides`
-- (D33): a feature key is on for a tenant only when the operator granted it, so every feature is OFF for
-- existing and new tenants until switched on.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenant_settings','reply_drafts','enquiry_attribution','monthly_reports','consent_log','sms_messages','sms_opt_outs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = pulse_current_tenant()) WITH CHECK (tenant_id = pulse_current_tenant())', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- Settings (with the encrypted Resend key) are read-only for the app; only pulse_op_set_tenant_settings writes them.
GRANT SELECT ON tenant_settings TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON reply_drafts TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON enquiry_attribution TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON monthly_reports TO pulse_app;
--> statement-breakpoint
-- Consent log is append-only for the app. Old rows are removed by pulse_purge_consent_log().
GRANT SELECT, INSERT ON consent_log TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON sms_messages TO pulse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON sms_opt_outs TO pulse_app;
--> statement-breakpoint

CREATE FUNCTION pulse_feature_keys() RETURNS text[]
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT ARRAY['instant-response','consent-banner','attribution','sms'] $$;
--> statement-breakpoint

-- Same rule as before (0007), but feature keys in entitlement_overrides are not plan modules and never show up here.
CREATE OR REPLACE FUNCTION pulse_effective_modules(tenant uuid) RETURNS text[]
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
     WHERE x.m = ANY (ARRAY['analytics','enquiries','content','ai'])
  $$;
--> statement-breakpoint

-- Same as before (0008), but the operator's plan editor only ever sees plan modules in `granted` / `revoked`:
-- feature keys share the table and have their own toggles.
CREATE OR REPLACE FUNCTION pulse_op_plans()
  RETURNS TABLE (tenant_id uuid, plan text, source text, status text, current_period_end timestamptz, cancel_at_period_end boolean,
                 has_stripe_subscription boolean, modules text[], granted text[], revoked text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT s.tenant_id, s.plan, s.source, s.status, s.current_period_end, s.cancel_at_period_end,
           s.stripe_subscription_id IS NOT NULL AND s.status NOT IN ('canceled', 'incomplete_expired'),
           pulse_effective_modules(s.tenant_id),
           coalesce((SELECT array_agg(o.module ORDER BY o.module) FROM entitlement_overrides o
                      WHERE o.tenant_id = s.tenant_id AND o.granted AND NOT (o.module = ANY (pulse_feature_keys()))), '{}'),
           coalesce((SELECT array_agg(o.module ORDER BY o.module) FROM entitlement_overrides o
                      WHERE o.tenant_id = s.tenant_id AND NOT o.granted AND NOT (o.module = ANY (pulse_feature_keys()))), '{}')
      FROM subscriptions s
  $$;
--> statement-breakpoint

-- Features the operator switched on for a tenant. Keys only.
CREATE FUNCTION pulse_tenant_features(tenant uuid) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT coalesce(array_agg(o.module ORDER BY array_position(pulse_feature_keys(), o.module)), ARRAY[]::text[])
      FROM entitlement_overrides o
     WHERE o.tenant_id = tenant AND o.granted AND o.module = ANY (pulse_feature_keys())
  $$;
--> statement-breakpoint

-- Public entry point (D19): like pulse_site_for_key (kept for old deploys), plus the tenant's features.
CREATE FUNCTION pulse_site_access(site_key text)
  RETURNS TABLE (tenant_id uuid, site_id uuid, modules text[], features text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT k.tenant_id, k.site_id, pulse_effective_modules(k.tenant_id), pulse_tenant_features(k.tenant_id) FROM site_keys k WHERE k.key = site_key $$;
--> statement-breakpoint

-- ---------- Operator: feature toggles and per-client settings (audited, D29) ----------

CREATE FUNCTION pulse_op_set_feature(actor text, tenant uuid, feature text, enabled boolean) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    IF NOT (feature = ANY (pulse_feature_keys())) THEN RAISE EXCEPTION 'unknown_feature'; END IF;
    PERFORM 1 FROM tenants t WHERE t.id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    IF enabled THEN
      INSERT INTO entitlement_overrides (tenant_id, module, granted, reason, by_user_id)
        VALUES (tenant, feature, true, 'feature toggle', actor)
        ON CONFLICT (tenant_id, module) DO UPDATE SET granted = true, by_user_id = excluded.by_user_id, created_at = now();
    ELSE
      DELETE FROM entitlement_overrides o WHERE o.tenant_id = tenant AND o.module = feature;
    END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, CASE WHEN enabled THEN 'feature_on' ELSE 'feature_off' END, tenant, jsonb_build_object('feature', feature));
  END
  $$;
--> statement-breakpoint

-- What the operator may see of a client's settings. The Resend key itself never leaves the table: only whether one is saved.
CREATE FUNCTION pulse_op_tenant_settings(tenant uuid)
  RETURNS TABLE (from_email text, ai_model text, resend_key_set boolean, resend_key_updated_at timestamptz, features text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT s.from_email, s.ai_model, s.resend_key_enc IS NOT NULL, s.resend_key_updated_at, pulse_tenant_features(t.id)
      FROM tenants t LEFT JOIN tenant_settings s ON s.tenant_id = t.id
     WHERE t.id = tenant
  $$;
--> statement-breakpoint

-- Saves a client's settings. `resend_key_enc` is ciphertext made by the Worker; with key_action 'keep' it is ignored,
-- 'set' replaces the stored key, 'clear' removes it. The audit row records what changed, never the key.
CREATE FUNCTION pulse_op_set_tenant_settings(actor text, tenant uuid, new_from_email text, new_ai_model text, key_action text, new_resend_key_enc text)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    IF key_action NOT IN ('keep', 'set', 'clear') THEN RAISE EXCEPTION 'invalid_key_action'; END IF;
    IF key_action = 'set' AND (new_resend_key_enc IS NULL OR new_resend_key_enc !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') THEN
      RAISE EXCEPTION 'invalid_key_ciphertext';
    END IF;
    PERFORM 1 FROM tenants t WHERE t.id = tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    INSERT INTO tenant_settings (tenant_id, from_email, ai_model, resend_key_enc, resend_key_updated_at)
      VALUES (tenant, new_from_email, new_ai_model,
              CASE WHEN key_action = 'set' THEN new_resend_key_enc END,
              CASE WHEN key_action = 'set' THEN now() END)
      ON CONFLICT (tenant_id) DO UPDATE SET
        from_email = excluded.from_email,
        ai_model = excluded.ai_model,
        resend_key_enc = CASE key_action WHEN 'set' THEN excluded.resend_key_enc WHEN 'clear' THEN NULL ELSE tenant_settings.resend_key_enc END,
        resend_key_updated_at = CASE key_action WHEN 'keep' THEN tenant_settings.resend_key_updated_at ELSE now() END,
        updated_at = now();
    INSERT INTO operator_audit (actor, action, tenant_id, detail)
      VALUES (actor, 'settings', tenant, jsonb_build_object('fromEmail', new_from_email, 'aiModel', new_ai_model, 'resendKey', key_action));
  END
  $$;
--> statement-breakpoint

-- Monthly report cron: tenants with the attribution feature on, an alert address, and no scheduled report for
-- `report_period` yet. Ids only (D19).
CREATE FUNCTION pulse_tenants_due_report(report_period text, max_rows integer) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT t.id FROM tenants t
     WHERE t.notify_email <> ''
       AND 'attribution' = ANY (pulse_tenant_features(t.id))
       AND NOT EXISTS (SELECT 1 FROM monthly_reports r WHERE r.tenant_id = t.id AND r.period = report_period AND r.kind = 'scheduled')
     ORDER BY t.created_at
     LIMIT least(greatest(max_rows, 1), 50)
  $$;
--> statement-breakpoint

-- Retention: removes consent-log rows older than `cutoff` for every tenant. Returns how many went.
CREATE FUNCTION pulse_purge_consent_log(cutoff timestamptz) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE n integer;
  BEGIN
    DELETE FROM consent_log c WHERE c.created_at < cutoff;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
--> statement-breakpoint

-- SMS: a STOP (or START) reply arrives without a tenant. It applies to every business that has texted that number.
-- Returns how many businesses were affected. Numbers only: no message content is read or returned.
CREATE FUNCTION pulse_sms_inbound(msisdn text, opt_out boolean) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE n integer;
  BEGIN
    IF msisdn !~ '^[+][1-9][0-9]{6,14}$' THEN RAISE EXCEPTION 'invalid_phone'; END IF;
    IF opt_out THEN
      INSERT INTO sms_opt_outs (tenant_id, phone)
        SELECT DISTINCT m.tenant_id, msisdn FROM sms_messages m WHERE m.to_number = msisdn
        ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM sms_opt_outs o WHERE o.phone = msisdn;
    END IF;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
--> statement-breakpoint

-- Operator pressed "Send the monthly report now" for a client. Audit only: the report itself is queued by the API.
CREATE FUNCTION pulse_op_log_report(actor text, tenant uuid, period text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    PERFORM 1 FROM tenants t WHERE t.id = tenant;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found'; END IF;
    INSERT INTO operator_audit (actor, action, tenant_id, detail) VALUES (actor, 'monthly_report', tenant, jsonb_build_object('period', period));
  END
  $$;
--> statement-breakpoint

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pulse_tenant_features(uuid)', 'pulse_site_access(text)', 'pulse_op_set_feature(text,uuid,text,boolean)',
    'pulse_op_tenant_settings(uuid)', 'pulse_op_set_tenant_settings(text,uuid,text,text,text,text)',
    'pulse_tenants_due_report(text,integer)', 'pulse_purge_consent_log(timestamptz)', 'pulse_sms_inbound(text,boolean)',
    'pulse_op_log_report(text,uuid,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pulse_app', f);
  END LOOP;
END
$$;
