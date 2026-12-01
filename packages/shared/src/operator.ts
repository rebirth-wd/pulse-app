/**
 * Operator (super-admin) contract (D28-D31). Routes under /v1/operator/*, authenticated with a Clerk session
 * token whose user id is on the API's OPERATOR_USER_IDS allowlist. The active Organization is ignored.
 * Operator reads never include lead contact details (D29).
 *
 * Also the "Link this business" request a not-yet-linked org sends: /v1/onboarding/link-request.
 */
import { z } from "zod";
import { MODULE_KEYS, ModuleKey, PLAN_IDS, PlanId, SubscriptionSource, SubscriptionStatus } from "./plans";

/** Clerk Organization id, e.g. org_2abc... */
export const ClerkOrgId = z
  .string()
  .trim()
  .regex(/^org_[A-Za-z0-9_]{4,64}$/, "That doesn't look like an org code (it starts with org_).");

export const OperatorMe = z.object({ userId: z.string() });
export type OperatorMe = z.infer<typeof OperatorMe>;

/** A business's plan as the operator sees it (D41). No Stripe ids. */
export const OperatorTenantPlan = z.object({
  plan: PlanId,
  source: SubscriptionSource,
  status: SubscriptionStatus,
  /** ISO time the paid period ends or renews. Null without a Stripe subscription. */
  currentPeriodEnd: z.string().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  /** True while Stripe is billing this business: the plan cannot be set by hand until that subscription ends. */
  stripeManaged: z.boolean(),
  /** What the business may use right now. */
  modules: z.array(ModuleKey),
  /** Modules the operator added, and removed, on top of the plan. */
  granted: z.array(ModuleKey),
  revoked: z.array(ModuleKey),
});
export type OperatorTenantPlan = z.infer<typeof OperatorTenantPlan>;

export const OperatorTenant = z.object({
  id: z.string().uuid(),
  name: z.string(),
  notifyEmail: z.string(),
  clerkOrgId: z.string().nullable(),
  /** ISO time the operator suspended the business (e.g. unpaid), or null when active. */
  suspendedAt: z.string().nullable(),
  createdAt: z.string(),
  siteKeys: z.array(z.string()),
  leadCount: z.number().int(),
  newCount: z.number().int(),
  /** `new` and older than 24 h. */
  overdueCount: z.number().int(),
  lastLeadAt: z.string().nullable(),
  billing: OperatorTenantPlan,
});
export type OperatorTenant = z.infer<typeof OperatorTenant>;

export const LinkRequestStatus = z.enum(["pending", "declined"]);
export const LinkRequest = z.object({
  orgId: z.string(),
  /** As the requester's browser reported it: display only. */
  orgName: z.string(),
  status: LinkRequestStatus,
  requestedAt: z.string(),
});
export type LinkRequest = z.infer<typeof LinkRequest>;

/** GET /v1/operator/overview */
export const OperatorOverview = z.object({ tenants: z.array(OperatorTenant), requests: z.array(LinkRequest) });
export type OperatorOverview = z.infer<typeof OperatorOverview>;

/** A lead as the operator's bell shows it: no name, email, phone or message. */
export const OperatorLead = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  tenantName: z.string(),
  projectLabel: z.string(),
  suburb: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
});
export type OperatorLead = z.infer<typeof OperatorLead>;

/** GET /v1/operator/notifications: the bell. The client keeps its own "seen up to" time. */
export const OperatorNotifications = z.object({
  leads: z.array(OperatorLead),
  pendingRequests: z.array(LinkRequest),
  overdue: z.array(z.object({ tenantId: z.string().uuid(), tenantName: z.string(), count: z.number().int() })),
});
export type OperatorNotifications = z.infer<typeof OperatorNotifications>;

export const OperatorAuditEntry = z.object({
  id: z.string().uuid(),
  actor: z.string(),
  action: z.string(),
  tenantId: z.string().uuid().nullable(),
  detail: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type OperatorAuditEntry = z.infer<typeof OperatorAuditEntry>;

/** PUT /v1/operator/tenants/:id/org */
export const LinkOrgBody = z.object({ orgId: ClerkOrgId });
export type LinkOrgBody = z.infer<typeof LinkOrgBody>;

/** POST /v1/operator/tenants/:id/suspend */
export const SuspendBody = z.object({ suspended: z.boolean() });
export type SuspendBody = z.infer<typeof SuspendBody>;

/** PUT /v1/operator/tenants/:id/plan: set the plan by hand (a comp, or back to Free). 409 while Stripe bills it. */
export const SetPlanBody = z.object({ plan: PlanId });
export type SetPlanBody = z.infer<typeof SetPlanBody>;

/** PUT /v1/operator/tenants/:id/modules/:module. `grant` adds it, `revoke` removes it, `clear` follows the plan again. */
export const ModuleOverrideMode = z.enum(["grant", "revoke", "clear"]);
export type ModuleOverrideMode = z.infer<typeof ModuleOverrideMode>;
export const SetModuleBody = z.object({ mode: ModuleOverrideMode });
export type SetModuleBody = z.infer<typeof SetModuleBody>;

/** One plan in the operator's plans-by-features grid (D62). */
export const PlanFeaturesRow = z.object({
  plan: PlanId,
  /** What the plan includes now. */
  modules: z.array(ModuleKey),
  /** What it included before anyone edited it; "Reset to defaults" goes back to this. */
  defaults: z.array(ModuleKey),
  /** Businesses on this plan: a change reaches all of them at once. */
  businesses: z.number().int(),
});
export type PlanFeaturesRow = z.infer<typeof PlanFeaturesRow>;

/** GET /v1/operator/plan-features, and the answer to a save or a reset. Every plan, cheapest first, Managed last. */
export const PlanFeatures = z.object({ plans: z.array(PlanFeaturesRow) });
export type PlanFeatures = z.infer<typeof PlanFeatures>;

/**
 * PUT /v1/operator/plan-features: which modules each plan includes. Plans left out stay as they are. Prices and
 * Stripe are not touched. A business's own overrides (PUT /v1/operator/tenants/:id/modules/:module) still win.
 */
export const PlanFeaturesUpdate = z.object({
  plans: z
    .array(z.object({ plan: PlanId, modules: z.array(ModuleKey).max(MODULE_KEYS.length) }))
    .min(1)
    .max(PLAN_IDS.length)
    .refine((rows) => new Set(rows.map((r) => r.plan)).size === rows.length, "Each plan can be listed once."),
});
export type PlanFeaturesUpdate = z.infer<typeof PlanFeaturesUpdate>;

/** POST /v1/operator/tenants: onboard a business. The API makes the site key and a starter form. */
export const TenantCreate = z.object({
  name: z.string().trim().min(2, "Enter the business name.").max(80),
  notifyEmail: z.string().trim().email("Enter the email that gets new-lead alerts.").max(200),
  website: z
    .string()
    .trim()
    .url("Enter the website address, e.g. https://example.com.au")
    .refine((u) => /^https?:\/\//.test(u), "Use an http(s) address."),
  /** Defaults to <website>/privacy/. */
  privacyUrl: z.string().trim().url("Enter the privacy policy address.").optional(),
  /** Link straight away (approving a request, or a pasted code). */
  orgId: ClerkOrgId.optional(),
});
export type TenantCreate = z.input<typeof TenantCreate>;

export const TenantCreated = z.object({ tenantId: z.string().uuid(), siteId: z.string().uuid(), siteKey: z.string() });
export type TenantCreated = z.infer<typeof TenantCreated>;

// ---------- Link this business (orgs that are not linked yet) ----------

/** GET/POST /v1/onboarding/link-request. `linked` means reload: the dashboard will open. */
export const LinkState = z.object({ state: z.enum(["none", "pending", "declined", "linked", "suspended"]) });
export type LinkState = z.infer<typeof LinkState>;

/** POST /v1/onboarding/link-request body. The org id comes from the verified token only. */
export const LinkRequestCreate = z.object({ orgName: z.string().trim().min(1).max(100) });
export type LinkRequestCreate = z.infer<typeof LinkRequestCreate>;
