/**
 * Plan catalogue and billing contract (D32-D34). A tenant's plan turns modules on; modules hold no plan logic.
 * Prices are not here: they live in the API's `BILLING_PRICES_AUD` var and in Stripe Prices (found by lookup key),
 * so a price change needs no package release.
 *
 * Which modules a plan includes is data, not code (D62): the operator edits it in /operator/plans and the
 * database (`pulse_plan_modules()`) is what gating reads. `PLANS[id].modules` below is only the default each plan
 * starts from and goes back to on "Reset to defaults"; an API test fails if it differs from the database's
 * defaults (`pulse_plan_default_modules()`). For what a plan includes right now, ask the API: the plan page's
 * `plans`, or the public `GET /v1/plans`.
 */
import { z } from "zod";

export const MODULE_KEYS = ["analytics", "enquiries", "content", "ai"] as const;
export const ModuleKey = z.enum(MODULE_KEYS);
export type ModuleKey = z.infer<typeof ModuleKey>;

/** `managed` = a Rebirth retainer client: every module, comped by the operator, never billed through Stripe. */
export const PLAN_IDS = ["free", "leads", "site", "pro", "managed"] as const;
export const PlanId = z.enum(PLAN_IDS);
export type PlanId = z.infer<typeof PlanId>;

/** Plans a business can buy through Stripe Checkout. */
export const PAID_PLAN_IDS = ["leads", "site", "pro"] as const;
export const PaidPlanId = z.enum(PAID_PLAN_IDS);
export type PaidPlanId = z.infer<typeof PaidPlanId>;

export interface PlanDefinition {
  id: PlanId;
  name: string;
  /** One line for the plan card. */
  summary: string;
  /** The default: what the plan includes until the operator changes it (D62). Not what gating reads. */
  modules: readonly ModuleKey[];
  /** Soft limits (D36): shown in the dashboard, not enforced by Clerk. */
  seats: number;
  sites: number;
  /** AI drafts per day. 0 = none. */
  aiPerDay: number;
  /** Stripe Price lookup key. Null for plans that are never billed through Stripe. */
  lookupKey: string | null;
  /** False while the module this plan adds is not built yet: shown as "coming soon" and not sold. */
  available: boolean;
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: { id: "free", name: "Free", summary: "Website analytics.", modules: ["analytics"], seats: 1, sites: 1, aiPerDay: 0, lookupKey: null, available: true },
  leads: {
    id: "leads",
    name: "Leads",
    summary: "Analytics plus the enquiry tracker: website form, lead inbox, alerts and follow-ups.",
    modules: ["analytics", "enquiries"],
    seats: 3,
    sites: 1,
    aiPerDay: 0,
    lookupKey: "pulse_leads_monthly",
    available: true,
  },
  site: {
    id: "site",
    name: "Site",
    summary: "Everything in Leads, plus editing your gallery, products and blog posts.",
    modules: ["analytics", "enquiries", "content"],
    seats: 5,
    sites: 1,
    aiPerDay: 0,
    lookupKey: "pulse_site_monthly",
    available: true,
  },
  pro: {
    id: "pro",
    name: "Pro",
    summary: "Everything in Site, plus AI drafts for replies, posts and image descriptions.",
    modules: ["analytics", "enquiries", "content", "ai"],
    seats: 10,
    sites: 2,
    aiPerDay: 50,
    lookupKey: "pulse_pro_monthly",
    available: false,
  },
  managed: {
    id: "managed",
    name: "Managed",
    summary: "Looked after by Rebirth Web Design as part of your retainer.",
    modules: ["analytics", "enquiries", "content", "ai"],
    seats: 10,
    sites: 5,
    aiPerDay: 50,
    lookupKey: null,
    available: true,
  },
};

/** What each module is called in the dashboard. */
export const MODULE_LABELS: Record<ModuleKey, string> = {
  analytics: "Website analytics",
  enquiries: "Enquiry tracker",
  content: "Site content",
  ai: "AI drafts",
};

/**
 * Modules that exist today. The others are planned (docs/plans/billing-and-tiers.md) and shown as "coming soon";
 * a plan whose own module is not built is not sold (`available: false`). Add a module here when it ships.
 */
export const LIVE_MODULES: readonly ModuleKey[] = ["analytics", "enquiries", "content"];

/** The cheapest paid plan whose default modules include `module`. Prefer `cheapestPlanIn` with the API's live plans. */
export function cheapestPlanWith(module: ModuleKey): PaidPlanId | undefined {
  return PAID_PLAN_IDS.find((id) => PLANS[id].modules.includes(module));
}

/** `modules` in the one order every list uses, without repeats. */
export function sortModules(modules: readonly ModuleKey[]): ModuleKey[] {
  return MODULE_KEYS.filter((m) => modules.includes(m));
}

const sameModules = (a: readonly ModuleKey[], b: readonly ModuleKey[]) => sortModules(a).join() === sortModules(b).join();

/** "Website analytics" -> "website analytics", but "AI drafts" stays as it is. */
const midSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label);

/**
 * One line for a plan card. The hand-written summary while the plan includes its default modules; once the
 * operator has changed them (D62) the line is built from the modules, so it never promises the wrong thing.
 */
export function planSummary(id: PlanId, modules: readonly ModuleKey[]): string {
  if (id === "managed" || sameModules(modules, PLANS[id].modules)) return PLANS[id].summary;
  const labels = sortModules(modules).map((m, i) => (i === 0 ? MODULE_LABELS[m] : midSentence(MODULE_LABELS[m])));
  if (labels.length === 0) return "No features are included yet.";
  if (labels.length === 1) return `${labels[0]}.`;
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}.`;
}

export function planForLookupKey(lookupKey: string | null | undefined): PaidPlanId | undefined {
  return PAID_PLAN_IDS.find((id) => PLANS[id].lookupKey === lookupKey);
}

/** Stripe subscription statuses we store, plus `active` for plans without a Stripe subscription. */
export const SUBSCRIPTION_STATUSES = ["active", "trialing", "past_due", "unpaid", "canceled", "incomplete", "incomplete_expired", "paused"] as const;
export const SubscriptionStatus = z.enum(SUBSCRIPTION_STATUSES);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

/** Statuses that keep the plan's modules. `past_due` keeps them while Stripe retries the card. */
export const ENTITLED_STATUSES: readonly SubscriptionStatus[] = ["active", "trialing", "past_due"];

export const SubscriptionSource = z.enum(["free", "stripe", "operator"]);
export type SubscriptionSource = z.infer<typeof SubscriptionSource>;

/** What a tenant may use right now. `modules` is computed in the database (plan, operator overrides). */
export const Entitlements = z.object({
  plan: PlanId,
  source: SubscriptionSource,
  status: SubscriptionStatus,
  modules: z.array(ModuleKey),
  /** ISO date the paid period ends or renews. Null without a Stripe subscription. */
  currentPeriodEnd: z.string().nullable(),
  cancelAtPeriodEnd: z.boolean(),
});
export type Entitlements = z.infer<typeof Entitlements>;

/** 402 body when the tenant's plan does not include the module a route belongs to. */
export const ModuleLocked = z.object({ error: z.literal("module_locked"), module: ModuleKey });
export type ModuleLocked = z.infer<typeof ModuleLocked>;

export const BillingMode = z.enum(["off", "test", "live"]);
export type BillingMode = z.infer<typeof BillingMode>;

export const BillingPlan = z.object({
  id: PlanId,
  name: z.string(),
  summary: z.string(),
  modules: z.array(ModuleKey),
  seats: z.number().int(),
  sites: z.number().int(),
  /** Whole Australian dollars per month. Null when the plan is not sold online. */
  priceAud: z.number().int().nullable(),
  /** False: the plan is announced but cannot be bought yet. */
  available: z.boolean(),
});
export type BillingPlan = z.infer<typeof BillingPlan>;

/** The cheapest plan a business can buy that includes `module`, from the API's live plans (cheapest first). */
export function cheapestPlanIn(plans: readonly BillingPlan[], module: ModuleKey): BillingPlan | undefined {
  return plans.find((p) => p.id !== "free" && p.modules.includes(module));
}

/**
 * GET /v1/plans: public, no sign-in, cached for a few minutes. What each plan includes right now (D62), for pages
 * that list plans outside the dashboard (the marketing site reads it when it builds). No tenant data.
 */
export const PublicPlans = z.object({
  /** Free and the paid plans, cheapest first. */
  plans: z.array(BillingPlan),
  gst: z.boolean(),
  /** Modules that are built. The rest are shown as "coming soon". */
  liveModules: z.array(ModuleKey),
});
export type PublicPlans = z.infer<typeof PublicPlans>;

/** GET /v1/dashboard/billing */
export const BillingOverview = z.object({
  /** `off`: online billing is not switched on, so Checkout and the portal are unavailable. */
  mode: BillingMode,
  entitlements: Entitlements,
  /** Free and the paid plans, cheapest first. */
  plans: z.array(BillingPlan),
  /** True when prices include GST (the seller is GST-registered). False: no GST is charged. */
  gst: z.boolean(),
  /** True when a Stripe customer exists, so "Manage billing" (the Customer Portal) works. */
  canManage: z.boolean(),
});
export type BillingOverview = z.infer<typeof BillingOverview>;

/** POST /v1/dashboard/billing/checkout (org admins only). Returns BillingRedirect. */
export const CheckoutRequest = z.object({ plan: PaidPlanId });
export type CheckoutRequest = z.infer<typeof CheckoutRequest>;

/** A Stripe-hosted page to send the browser to (Checkout or the Customer Portal). */
export const BillingRedirect = z.object({ url: z.string().url() });
export type BillingRedirect = z.infer<typeof BillingRedirect>;

/**
 * POST /v1/onboarding/start-free (org admins of an org that is not linked yet). Creates a Free tenant for the
 * session's org and returns LinkState `linked`. The org id comes from the verified token only.
 */
export const StartFreeRequest = z.object({ orgName: z.string().trim().min(1).max(100) });
export type StartFreeRequest = z.infer<typeof StartFreeRequest>;

/** GET /v1/onboarding/plans: what the plan step offers a signed-in org that has no Pulse account yet. */
export const OnboardingPlans = z.object({
  mode: BillingMode,
  /** Free and the paid plans, cheapest first. */
  plans: z.array(BillingPlan),
  gst: z.boolean(),
  /**
   * True while a business may start its own Pulse account ("Start free", D35). False or absent: accounts are set
   * up by Rebirth Web Design only (D72), so the plan step is not shown and POST /v1/onboarding/start-free answers 403.
   */
  selfServe: z.boolean().optional(),
});
export type OnboardingPlans = z.infer<typeof OnboardingPlans>;

/** The plan a visitor picked on the marketing site, carried as `?plan=` into dashboard sign-up. Managed is never offered. */
export const ChosenPlan = z.enum(["free", ...PAID_PLAN_IDS]);
export type ChosenPlan = z.infer<typeof ChosenPlan>;
