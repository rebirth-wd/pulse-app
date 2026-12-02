/**
 * The plan catalogue with prices, and the mode billing really runs in. App infrastructure: the billing module
 * (plan page, Checkout) and the signup module (plan step before a tenant exists) both read it.
 */
import { PAID_PLAN_IDS, PLANS, planSummary, sortModules, type BillingMode, type BillingPlan, type ModuleKey, type PaidPlanId, type PlanId } from "@rebirth-wd/shared";
import type { Bindings } from "../types";

/** Edge-cache key and lifetime (seconds) of the public `GET /v1/plans`. The operator's save drops the key. */
export const PLANS_CACHE_KEY = "https://pulse-cache.internal/plans/v1";
export const PLANS_TTL = 300;

/** Forgets the cached public plans in this data centre after the operator changes them. Other data centres catch up within PLANS_TTL. */
export async function dropPlansCache(): Promise<void> {
  const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
  await cache?.delete(PLANS_CACHE_KEY);
}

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

/**
 * Free and the paid plans for the plan picker, cheapest first. `modules` is what each plan includes right now
 * (D62, `planModules()` from the database); without it the defaults in PLANS are used. Once a plan's modules
 * differ from its default, its one-line summary is built from them.
 */
export function planCatalogue(env: Bindings, modules?: Partial<Record<PlanId, readonly ModuleKey[]>>): BillingPlan[] {
  const prices = parsePrices(env.BILLING_PRICES_AUD);
  return (["free", ...PAID_PLAN_IDS] as const).map((id) => {
    const p = PLANS[id];
    const included = sortModules(modules?.[id] ?? p.modules);
    return { id, name: p.name, summary: planSummary(id, included), modules: included, seats: p.seats, sites: p.sites, priceAud: id === "free" ? 0 : (prices[id] ?? null), available: p.available };
  });
}

/** Whether businesses sign themselves up and manage their own plan (D32-D35). Off unless SELF_SERVE is "on" (D72). */
export const selfServe = (env: Bindings): boolean => env.SELF_SERVE === "on";

/**
 * The mode billing really runs in. "off" unless BILLING_MODE is test or live AND the key is for that same mode,
 * so a live key can never be used while the Worker is in test mode (or the other way round).
 */
export function billingMode(env: Bindings): BillingMode {
  const mode = env.BILLING_MODE;
  if (mode !== "test" && mode !== "live") return "off";
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (!new RegExp(`^(sk|rk)_${mode}_`).test(key)) {
    if (key) console.error(`BILLING_MODE=${mode} but STRIPE_SECRET_KEY is not a ${mode}-mode key; billing stays off`);
    return "off";
  }
  return mode;
}
