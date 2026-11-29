import { applyStripeEvent, isUuid, setStripeCustomer, type BillingApplyResult, type PgClient } from "@rebirth-wd/db";
import { PAID_PLAN_IDS, PLANS, planForLookupKey, type BillingPlan, type PaidPlanId } from "@rebirth-wd/shared";
import type { Bindings } from "../../types";
import { stripe, type StripeParams } from "./stripe";

/** "leads:29,site:59,pro:99" -> whole AUD per month. Unknown plans and bad numbers are dropped. */
export function parsePrices(raw: string | undefined): Partial<Record<PaidPlanId, number>> {
  const out: Partial<Record<PaidPlanId, number>> = {};
  for (const part of (raw ?? "").split(",")) {
    const [id, amount] = part.split(":").map((s) => s.trim());
    const n = Number(amount);
    if ((PAID_PLAN_IDS as readonly string[]).includes(id ?? "") && Number.isInteger(n) && n > 0 && n < 100_000) out[id as PaidPlanId] = n;
  }
  return out;
}

/** Free and the paid plans for the plan picker, cheapest first. */
export function planCatalogue(env: Bindings): BillingPlan[] {
  const prices = parsePrices(env.BILLING_PRICES_AUD);
  return (["free", ...PAID_PLAN_IDS] as const).map((id) => {
    const p = PLANS[id];
    return { id, name: p.name, summary: p.summary, modules: [...p.modules], seats: p.seats, sites: p.sites, priceAud: id === "free" ? 0 : (prices[id] ?? null), available: p.available };
  });
}

// Stripe Price ids by lookup key, per isolate. Keyed by mode so a test id is never used in live mode.
const priceIds = new Map<string, string>();

async function priceIdFor(env: Bindings, mode: string, lookupKey: string): Promise<string | undefined> {
  const cacheKey = `${mode}:${lookupKey}`;
  const hit = priceIds.get(cacheKey);
  if (hit) return hit;
  const res = await stripe<{ data: Array<{ id: string }> }>(env, "GET", "/prices", { "lookup_keys[0]": lookupKey, active: true, limit: 1 });
  const id = res.data[0]?.id;
  if (id) priceIds.set(cacheKey, id);
  return id;
}

/** Test hook: forget cached Stripe Price ids. */
export const clearPriceCache = () => priceIds.clear();

/** The tenant's Stripe customer, created on first use. Null for managed tenants (never billed through Stripe). */
export async function ensureCustomer(env: Bindings, client: PgClient, tenant: { id: string; name: string }): Promise<string | null> {
  // The idempotency key makes two quick clicks return the same customer instead of creating two.
  const created = await stripe<{ id: string }>(
    env,
    "POST",
    "/customers",
    { name: tenant.name.slice(0, 250), "metadata[tenant_id]": tenant.id },
    `pulse-customer-${tenant.id}`,
  );
  return setStripeCustomer(client, tenant.id, created.id);
}

export interface CheckoutInput {
  mode: string;
  tenantId: string;
  customerId: string;
  plan: PaidPlanId;
  /** Dashboard origin to return to. */
  returnTo: string;
}

/** A Stripe Checkout Session for one paid plan. Returns undefined when the plan has no Stripe Price yet. */
export async function createCheckout(env: Bindings, i: CheckoutInput): Promise<string | undefined> {
  const price = await priceIdFor(env, i.mode, PLANS[i.plan].lookupKey!);
  if (!price) return undefined;
  const params: StripeParams = {
    mode: "subscription",
    customer: i.customerId,
    // The tenant comes from the verified session, never the request body.
    client_reference_id: i.tenantId,
    "subscription_data[metadata][tenant_id]": i.tenantId,
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    billing_address_collection: "required",
    success_url: `${i.returnTo}/billing?checkout=success`,
    cancel_url: `${i.returnTo}/billing?checkout=cancelled`,
  };
  const gst = env.BILLING_GST_TAX_RATE_ID?.trim();
  if (gst) {
    // GST-registered seller (D40): a fixed inclusive tax rate, and the buyer's ABN for their tax invoice.
    params["subscription_data[default_tax_rates][0]"] = gst;
    params["tax_id_collection[enabled]"] = true;
    params["customer_update[name]"] = "auto";
    params["customer_update[address]"] = "auto";
  }
  const session = await stripe<{ url: string }>(env, "POST", "/checkout/sessions", params);
  return session.url;
}

export async function createPortal(env: Bindings, customerId: string, returnTo: string): Promise<string> {
  const session = await stripe<{ url: string }>(env, "POST", "/billing_portal/sessions", {
    customer: customerId,
    return_url: `${returnTo}/billing`,
    // Without this Stripe uses the account's default configuration, which must first be saved in its Dashboard.
    configuration: env.BILLING_PORTAL_CONFIGURATION?.trim() || undefined,
  });
  return session.url;
}

/** The parts of a Stripe event we read. Everything is optional: the payload is only trusted after its signature. */
export interface StripeEvent {
  id?: string;
  type?: string;
  created?: number;
  livemode?: boolean;
  data?: {
    object?: {
      id?: string;
      customer?: string | { id?: string } | null;
      status?: string;
      metadata?: Record<string, string> | null;
      cancel_at_period_end?: boolean;
      cancel_at?: number | null;
      /** Before API version 2025-03-31. */
      current_period_end?: number | null;
      items?: { data?: Array<{ current_period_end?: number | null; price?: { lookup_key?: string | null } | null }> };
    };
  };
}

export const HANDLED_EVENTS = ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"] as const;

/**
 * Applies a verified subscription event. Payment results need no handler of their own: a paid or failed invoice
 * changes the subscription's status, which arrives as customer.subscription.updated.
 */
export async function applyEvent(client: PgClient, e: StripeEvent): Promise<BillingApplyResult | "unhandled" | "malformed"> {
  if (!e.id || !e.type || !e.created) return "malformed";
  if (!(HANDLED_EVENTS as readonly string[]).includes(e.type)) return "unhandled";
  const sub = e.data?.object;
  if (!sub?.id) return "malformed";
  const item = sub.items?.data?.[0];
  const periodEnd = sub.current_period_end ?? item?.current_period_end ?? null;
  const tenant = sub.metadata?.tenant_id;
  return applyStripeEvent(client, {
    eventId: e.id,
    eventType: e.type,
    eventAt: new Date(e.created * 1000),
    tenantId: tenant && isUuid(tenant) ? tenant : null,
    customerId: typeof sub.customer === "string" ? sub.customer : (sub.customer?.id ?? null),
    subscriptionId: sub.id,
    plan: planForLookupKey(item?.price?.lookup_key) ?? null,
    status: e.type === "customer.subscription.deleted" ? "canceled" : (sub.status ?? null),
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
    // Newer Stripe billing modes schedule a portal cancellation with cancel_at instead of cancel_at_period_end.
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end) || sub.cancel_at != null,
  });
}
