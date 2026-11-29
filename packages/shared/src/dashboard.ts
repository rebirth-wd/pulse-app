/**
 * Dashboard contract (Phase 6). Routes under /v1/dashboard/*, authenticated with a Clerk session token
 * (`Authorization: Bearer <token>`). The tenant comes only from the token's active Organization (D7, D25).
 */
import { z } from "zod";
import { FeatureKey } from "./features";
import { EnquiryStatus, Journey, SiteFormConfig } from "./core";
import { Entitlements } from "./plans";

export const OrgRole = z.enum(["admin", "member"]);
export type OrgRole = z.infer<typeof OrgRole>;

/** One lead as the dashboard sees it. Dates are ISO strings. */
export const DashboardEnquiry = z.object({
  id: z.string().uuid(),
  siteId: z.string().uuid(),
  status: EnquiryStatus,
  project: z.string(),
  projectLabel: z.string(),
  budget: z.string().nullable(),
  timing: z.string().nullable(),
  suburb: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  message: z.string().nullable(),
  estimate: z.object({ min: z.number().int(), max: z.number().int() }).nullable(),
  /** Job value in whole dollars, set by the business. */
  value: z.number().int().nullable(),
  /** `new` and older than 24 h (same rule as the follow-up cron). */
  overdue: z.boolean(),
  createdAt: z.string(),
  contactedAt: z.string().nullable(),
});
export type DashboardEnquiry = z.infer<typeof DashboardEnquiry>;

/** GET /v1/dashboard/enquiries/:id adds consent evidence, the journey and notes. */
export const EnquiryNote = z.object({ id: z.string().uuid(), authorId: z.string(), body: z.string(), createdAt: z.string() });
export type EnquiryNote = z.infer<typeof EnquiryNote>;

export const DashboardEnquiryDetail = DashboardEnquiry.extend({
  consentText: z.string(),
  consentedAt: z.string(),
  journey: Journey.extend({ page: z.string().optional() }).partial().nullable(),
  notes: z.array(EnquiryNote),
});
export type DashboardEnquiryDetail = z.infer<typeof DashboardEnquiryDetail>;

/** Saved views of the inbox. `todo` = new + contacted + quoted. */
export const INBOX_VIEWS = ["todo", "new", "contacted", "quoted", "won", "lost", "all"] as const;
export const InboxView = z.enum(INBOX_VIEWS);
export type InboxView = z.infer<typeof InboxView>;

/** GET /v1/dashboard/enquiries?view=todo&q=bulimba&cursor=...&limit=50 */
export const EnquiryListQuery = z.object({
  view: InboxView.default("todo"),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type EnquiryListQuery = z.input<typeof EnquiryListQuery>;

export const EnquiryList = z.object({ items: z.array(DashboardEnquiry), nextCursor: z.string().nullable() });
export type EnquiryList = z.infer<typeof EnquiryList>;

/** PATCH /v1/dashboard/enquiries/:id */
export const EnquiryUpdate = z
  .object({
    status: EnquiryStatus.optional(),
    value: z.number().int().nonnegative().max(100_000_000).nullable().optional(),
  })
  .refine((v) => v.status !== undefined || v.value !== undefined, "Nothing to update.");
export type EnquiryUpdate = z.infer<typeof EnquiryUpdate>;

/** POST /v1/dashboard/enquiries/:id/notes */
export const NoteCreate = z.object({ body: z.string().trim().min(1, "Write a note first.").max(4000) });
export type NoteCreate = z.infer<typeof NoteCreate>;

/** GET /v1/dashboard/summary: the Today tiles. */
export const DashboardSummary = z.object({
  newCount: z.number().int(),
  overdueCount: z.number().int(),
  openCount: z.number().int(),
  /** Whole dollars: the business's value where set, else the ballpark midpoint, over open leads. */
  pipelineValue: z.number().int(),
});
export type DashboardSummary = z.infer<typeof DashboardSummary>;

export const DashboardSite = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** Public site keys used in the embed snippet. */
  keys: z.array(z.string()),
  allowedOrigins: z.array(z.string()),
  privacyUrl: z.string(),
  formConfig: SiteFormConfig,
});
export type DashboardSite = z.infer<typeof DashboardSite>;

/** GET /v1/dashboard/me */
export const DashboardMe = z.object({
  tenant: z.object({ id: z.string().uuid(), name: z.string() }),
  role: OrgRole,
  sites: z.array(DashboardSite),
  /** The tenant's plan and the modules it may use (D33). */
  entitlements: Entitlements,
  /**
   * Per-client features the operator switched on (Phase 1 prototype). Off by default and never part of a plan.
   * Optional so a newer dashboard keeps working against an API deployed before it existed.
   */
  features: z.array(FeatureKey).optional(),
});
export type DashboardMe = z.infer<typeof DashboardMe>;

/** PUT /v1/dashboard/sites/:id/form-config (org admins only). Body: SiteFormConfig. Returns DashboardSite. */
export const FormConfigUpdate = SiteFormConfig.superRefine((cfg, ctx) => {
  const seen = new Set<string>();
  cfg.projects.forEach((p, i) => {
    if (seen.has(p.value)) ctx.addIssue({ code: "custom", path: ["projects", i, "value"], message: "Each project needs a different value." });
    seen.add(p.value);
    if ((p.priceMin == null) !== (p.priceMax == null))
      ctx.addIssue({ code: "custom", path: ["projects", i, "priceMax"], message: "Set both ends of the price range, or neither." });
    if (p.priceMin != null && p.priceMax != null && p.priceMin > p.priceMax)
      ctx.addIssue({ code: "custom", path: ["projects", i, "priceMax"], message: "The top of the range must be at least the bottom." });
  });
});

/** 403 body when the signed-in Organization is not linked to a Pulse tenant yet. */
export const OrgNotLinked = z.object({ error: z.literal("org_not_linked"), orgId: z.string() });
