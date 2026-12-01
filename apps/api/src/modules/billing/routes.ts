import { inTenant, planModules } from "@rebirth-wd/db";
import { CheckoutRequest, LIVE_MODULES, PLANS, type BillingOverview, type BillingRedirect, type PublicPlans } from "@rebirth-wd/shared";
import type { Context } from "hono";
import { dashboardOrigins, requireAdmin } from "../../lib/auth";
import { publicEntitlements } from "../../lib/entitlements";
import { PLANS_CACHE_KEY, PLANS_TTL } from "../../lib/plans";
import type { AppEnv, PulseModule } from "../../types";
import { applyEvent, createCheckout, createPortal, ensureCustomer, planCatalogue, type StripeEvent } from "./service";
import { billingMode, StripeError, verifyStripeSignature } from "./stripe";

const MAX_WEBHOOK_BODY = 256 * 1024;

/** Where Stripe sends the browser back to: the calling dashboard origin, if it is one of ours. */
function returnOrigin(c: Context<AppEnv>): string | undefined {
  const origins = dashboardOrigins(c.env);
  const origin = c.req.header("origin");
  return origin && origins.includes(origin) ? origin : origins[0];
}

const stripeFailed = (c: Context<AppEnv>, what: string, err: unknown) => {
  if (!(err instanceof StripeError)) throw err;
  console.error(`stripe ${what} failed`, err.status, err.code);
  return c.json({ error: "stripe_error" }, 502);
};

/**
 * Plans and Stripe billing (D34): the plan page's data, Checkout and Customer Portal sessions for org admins, and
 * the signed webhook that turns a paid subscription into entitlements. Card details never touch Pulse.
 */
export const billing: PulseModule = {
  name: "billing",
  routes(app) {
    // Public: what each plan includes right now (D62), for the marketing site's build. No tenant data. Kept at
    // the edge for five minutes so repeat reads never open the database.
    app.get("/plans", async (c) => {
      const headers = { "cache-control": `public, max-age=${PLANS_TTL}` };
      const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
      const hit = await cache?.match(PLANS_CACHE_KEY);
      if (hit) return c.json((await hit.json()) as PublicPlans, 200, headers);
      const body: PublicPlans = {
        plans: planCatalogue(c.env, await planModules(await c.var.db())),
        gst: Boolean(c.env.BILLING_GST_TAX_RATE_ID?.trim()),
        liveModules: [...LIVE_MODULES],
      };
      if (cache) {
        const put = cache.put(PLANS_CACHE_KEY, new Response(JSON.stringify(body), { headers: { "cache-control": `max-age=${PLANS_TTL}` } }));
        try {
          c.executionCtx.waitUntil(put);
        } catch {
          void put;
        }
      }
      return c.json(body, 200, headers);
    });

    app.get("/dashboard/billing", async (c) => {
      const access = await c.var.entitlements();
      const mode = billingMode(c.env);
      return c.json<BillingOverview>({
        mode,
        entitlements: publicEntitlements(access),
        plans: planCatalogue(c.env, await planModules(await c.var.db())),
        gst: Boolean(c.env.BILLING_GST_TAX_RATE_ID?.trim()),
        canManage: mode !== "off" && access.hasCustomer,
      });
    });

    app.post("/dashboard/billing/checkout", requireAdmin, async (c) => {
      const mode = billingMode(c.env);
      const returnTo = returnOrigin(c);
      if (mode === "off" || !returnTo) return c.json({ error: "billing_unavailable" }, 503);
      const parsed = CheckoutRequest.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: "validation", fields: { plan: "Choose a plan." } }, 422);
      // A plan whose module is not built yet is announced, not sold.
      if (!PLANS[parsed.data.plan].available) return c.json({ error: "plan_coming_soon" }, 409);
      const access = await c.var.entitlements();
      // Managed tenants pay Rebirth's retainer invoice, not Stripe.
      if (access.source === "operator") return c.json({ error: "managed_plan" }, 409);
      // A running subscription is changed in the Customer Portal, so nobody ends up paying twice.
      // A subscription that has ended (or never completed its first payment) cannot be revived there: a new Checkout is the way back.
      const ended = access.status === "incomplete" || access.status === "canceled" || access.status === "incomplete_expired";
      if (access.source === "stripe" && !ended) return c.json({ error: "already_subscribed" }, 409);
      const { tenantId } = c.var.auth;
      const client = await c.var.db();
      try {
        const tenant = await inTenant(client, tenantId, (r) => r.tenant.get());
        if (!tenant) return c.json({ error: "not_found" }, 404);
        const customerId = await ensureCustomer(c.env, client, tenant);
        if (!customerId) return c.json({ error: "managed_plan" }, 409);
        const url = await createCheckout(c.env, { mode, tenantId, customerId, plan: parsed.data.plan, returnTo });
        if (!url) {
          console.error(`no active Stripe price with lookup key for plan ${parsed.data.plan}; run stripe:sync`);
          return c.json({ error: "plan_unavailable" }, 503);
        }
        return c.json<BillingRedirect>({ url });
      } catch (err) {
        return stripeFailed(c, "checkout", err);
      }
    });

    app.post("/dashboard/billing/portal", requireAdmin, async (c) => {
      const mode = billingMode(c.env);
      const returnTo = returnOrigin(c);
      if (mode === "off" || !returnTo) return c.json({ error: "billing_unavailable" }, 503);
      const { tenantId } = c.var.auth;
      // The customer id is read under the tenant's own RLS scope.
      const customerId = await inTenant(await c.var.db(), tenantId, (r) => r.billing.customerId());
      if (!customerId) return c.json({ error: "no_customer" }, 409);
      try {
        return c.json<BillingRedirect>({ url: await createPortal(c.env, customerId, returnTo) });
      } catch (err) {
        return stripeFailed(c, "portal", err);
      }
    });

    // Public, but only a body signed with the endpoint's secret is read. Stripe retries anything that is not 2xx.
    app.post("/billing/stripe/webhook", async (c) => {
      const mode = billingMode(c.env);
      const secret = c.env.STRIPE_WEBHOOK_SECRET;
      if (mode === "off" || !secret) return c.json({ error: "billing_unavailable" }, 503);
      const raw = await c.req.text();
      if (raw.length > MAX_WEBHOOK_BODY) return c.json({ error: "too_large" }, 413);
      if (!(await verifyStripeSignature(raw, c.req.header("stripe-signature"), secret))) return c.json({ error: "invalid_signature" }, 400);
      let event: StripeEvent;
      try {
        event = JSON.parse(raw) as StripeEvent;
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      // A test-mode event must never change live billing state, or the other way round.
      if (event.livemode !== (mode === "live")) return c.json({ received: true, result: "wrong_mode" });
      const result = await applyEvent(await c.var.db(), event);
      if (result !== "applied" && result !== "duplicate" && result !== "unhandled") console.warn("stripe event not applied", event.type, event.id, result);
      return c.json({ received: true, result });
    });
  },
};
