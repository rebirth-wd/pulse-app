/**
 * Plans, entitlements and Stripe billing state (D32-D34). The app role reads a tenant's subscription only through
 * the SECURITY DEFINER functions in migration 0007; it never writes `subscriptions` directly.
 */
import type { PgClient } from "./client";
import { OperatorError } from "./operator";
import type { MODULE_KEYS, PLAN_IDS, SUBSCRIPTION_SOURCES } from "./schema";

export type ModuleKeyValue = (typeof MODULE_KEYS)[number];
export type PlanIdValue = (typeof PLAN_IDS)[number];
export type SubscriptionSourceValue = (typeof SUBSCRIPTION_SOURCES)[number];

export interface TenantEntitlements {
  plan: PlanIdValue;
  source: SubscriptionSourceValue;
  /** Stripe subscription status, or `active` without a Stripe subscription. */
  status: string;
  /** Effective modules: plan (Free when the Stripe status is not active) plus operator overrides. */
  modules: ModuleKeyValue[];
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  hasCustomer: boolean;
}

/** Entitlements of the tenant in a verified session. Undefined only if the tenant has no subscription row. */
export async function tenantEntitlements(client: PgClient, tenantId: string): Promise<TenantEntitlements | undefined> {
  const { rows } = await client.query<{
    plan: PlanIdValue;
    source: SubscriptionSourceValue;
    status: string;
    modules: ModuleKeyValue[];
    current_period_end: Date | null;
    cancel_at_period_end: boolean;
    has_customer: boolean;
  }>("SELECT * FROM pulse_tenant_entitlements($1)", [tenantId]);
  const r = rows[0];
  if (!r) return undefined;
  return {
    plan: r.plan,
    source: r.source,
    status: r.status,
    modules: r.modules,
    currentPeriodEnd: r.current_period_end,
    cancelAtPeriodEnd: r.cancel_at_period_end,
    hasCustomer: r.has_customer,
  };
}

/**
 * Which modules each plan includes right now (D62): the operator's saved map, or the default for a plan nobody
 * has edited. No tenant data, so no session is needed. One small query.
 */
export async function planModules(client: PgClient): Promise<Record<PlanIdValue, ModuleKeyValue[]>> {
  const { rows } = await client.query<{ plan: PlanIdValue; modules: ModuleKeyValue[] }>(
    "SELECT p AS plan, pulse_plan_modules(p) AS modules FROM unnest(ARRAY['free','leads','site','pro','managed']) p",
  );
  return Object.fromEntries(rows.map((r) => [r.plan, r.modules])) as Record<PlanIdValue, ModuleKeyValue[]>;
}

/**
 * Stores the tenant's Stripe customer id the first time and returns the one on file (which may be an older one).
 * Returns null for managed tenants, which are never billed through Stripe.
 */
export async function setStripeCustomer(client: PgClient, tenantId: string, customerId: string): Promise<string | null> {
  const { rows } = await client.query<{ id: string | null }>("SELECT pulse_billing_set_customer($1, $2) AS id", [tenantId, customerId]);
  return rows[0]?.id ?? null;
}

export const BILLING_APPLY_RESULTS = ["applied", "duplicate", "ignored", "stale", "unknown_customer", "tenant_mismatch", "managed", "unknown_plan"] as const;
export type BillingApplyResult = (typeof BILLING_APPLY_RESULTS)[number];

export interface StripeEventInput {
  eventId: string;
  eventType: string;
  /** The event's `created` time. */
  eventAt: Date;
  /** From the subscription's metadata, when present. Checked against the customer's tenant. */
  tenantId?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
  plan?: string | null;
  status?: string | null;
  currentPeriodEnd?: Date | null;
  cancelAtPeriodEnd?: boolean | null;
}

/** Applies one verified Stripe webhook event. Call only after checking the Stripe signature. */
export async function applyStripeEvent(client: PgClient, e: StripeEventInput): Promise<BillingApplyResult> {
  const { rows } = await client.query<{ result: BillingApplyResult }>("SELECT pulse_billing_apply($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS result", [
    e.eventId,
    e.eventType,
    e.eventAt.toISOString(),
    e.tenantId ?? null,
    e.customerId ?? null,
    e.subscriptionId ?? null,
    e.plan ?? null,
    e.status ?? null,
    e.currentPeriodEnd?.toISOString() ?? null,
    e.cancelAtPeriodEnd ?? null,
  ]);
  return rows[0]!.result;
}

/**
 * Self-serve signup (D35): gives a verified, unlinked Clerk org its own tenant on the Free plan and returns the
 * tenant id. Idempotent per org. Throws OperatorError("too_many_requests" | "invalid_org_id").
 */
export async function selfProvision(client: PgClient, orgId: string, userId: string, orgName: string): Promise<string> {
  try {
    const { rows } = await client.query<{ id: string }>("SELECT pulse_self_provision($1, $2, $3) AS id", [orgId, userId, orgName]);
    return rows[0]!.id;
  } catch (e) {
    const msg = (e as { message?: string }).message;
    if (msg === "too_many_requests" || msg === "invalid_org_id") throw new OperatorError(msg);
    throw e;
  }
}
