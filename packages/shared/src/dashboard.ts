/**
 * Dashboard contract (Phase 6). Routes under /v1/dashboard/*, authenticated with a Clerk session token
 * (`Authorization: Bearer <token>`). The tenant comes only from the token's active Organization (D7, D25).
 */
import { z } from "zod";
import { FeatureKey } from "./features";
import { EnquiryStatus, Journey, SALES_PROJECT, SiteFormConfig, SUPPLY_PROJECT } from "./core";
import { Entitlements } from "./plans";
import { SiteConfigState } from "./site-config";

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
  /**
   * The business's own questions and what the visitor answered (D69), worded as they were when it was sent.
   * Optional so a newer dashboard keeps working against an API deployed before it existed.
   */
  details: z.array(z.object({ question: z.string(), answer: z.string() })).optional(),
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
/** `all` leaves sales pitches out; `sales` shows only them (D63). */
export const INBOX_VIEWS = ["todo", "new", "contacted", "quoted", "won", "lost", "all", "sales"] as const;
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
  /**
   * The config the website published about itself (D67): its collections, slots and features. Optional so a newer
   * dashboard keeps working against an API deployed before it existed.
   */
  siteConfig: SiteConfigState.optional(),
  /** True when "Publish now" can start a rebuild of this website (D70). Optional for the same reason. */
  publishNow: z.boolean().optional(),
  /** Image uploads for this site's content (D73). Off until storage is set up on the server; images then go in by address. */
  uploads: z.object({ enabled: z.boolean(), maxBytes: z.number().int() }).optional(),
});
export type DashboardSite = z.infer<typeof DashboardSite>;

/** GET /v1/dashboard/me */
export const DashboardMe = z.object({
  tenant: z.object({
    id: z.string().uuid(),
    name: z.string(),
    /** False for a business that has not said where new-enquiry alerts go yet (self-serve signups, D35). */
    hasNotifyEmail: z.boolean(),
  }),
  role: OrgRole,
  sites: z.array(DashboardSite),
  /** The tenant's plan and the modules it may use (D33). */
  entitlements: Entitlements,
  /**
   * Per-client features the operator switched on (Phase 1 prototype). Off by default and never part of a plan.
   * Optional so a newer dashboard keeps working against an API deployed before it existed.
   */
  features: z.array(FeatureKey).optional(),
  /**
   * True while businesses choose and pay for a plan themselves (D32-D35). False or absent: Pulse comes with the
   * website Rebirth Web Design built (D73), so the dashboard shows no Plan page, prices or payment notices.
   */
  selfServe: z.boolean().optional(),
});
export type DashboardMe = z.infer<typeof DashboardMe>;

/**
 * POST /v1/dashboard/sites (org admins only, needs the enquiry tracker). "Add your website" (D42): creates the
 * site with a public key and a starter enquiry form. Returns DashboardSite (201). 409 `site_limit` when the plan's
 * number of websites is used up. `notifyEmail` is required (422) while the business has no alert email.
 */
export const SiteCreate = z.object({
  website: z
    .string()
    .trim()
    .max(300)
    .url("Enter your website address, e.g. https://example.com.au")
    .refine((u) => /^https:\/\//i.test(u), "Use the https:// address of your website."),
  /** Shown in the dashboard. Defaults to the business name. */
  name: z.string().trim().min(2, "Enter a name for this website.").max(80).optional(),
  notifyEmail: z.string().trim().email("Enter the email that should get new enquiries.").max(200).optional(),
  /** Defaults to <website origin>/privacy/. */
  privacyUrl: z.string().trim().max(300).url("Enter your privacy policy address.").optional(),
});
export type SiteCreate = z.input<typeof SiteCreate>;

/** PUT /v1/dashboard/sites/:id/form-config (org admins only). Body: SiteFormConfig. Returns DashboardSite. */
export const FormConfigUpdate = SiteFormConfig.superRefine((cfg, ctx) => {
  const seen = new Set<string>();
  cfg.projects.forEach((p, i) => {
    if (p.value === SALES_PROJECT) ctx.addIssue({ code: "custom", path: ["projects", i, "value"], message: "That value is kept for sales pitches. Choose another." });
    if (p.value === SUPPLY_PROJECT) ctx.addIssue({ code: "custom", path: ["projects", i, "value"], message: "That value is kept for supply-only orders. Choose another." });
    if (seen.has(p.value)) ctx.addIssue({ code: "custom", path: ["projects", i, "value"], message: "Each project needs a different value." });
    seen.add(p.value);
    if ((p.priceMin == null) !== (p.priceMax == null))
      ctx.addIssue({ code: "custom", path: ["projects", i, "priceMax"], message: "Set both ends of the price range, or neither." });
    if (p.priceMin != null && p.priceMax != null && p.priceMin > p.priceMax)
      ctx.addIssue({ code: "custom", path: ["projects", i, "priceMax"], message: "The top of the range must be at least the bottom." });
  });
  const ids = new Set<string>();
  cfg.questions?.forEach((q, i) => {
    if (ids.has(q.id)) ctx.addIssue({ code: "custom", path: ["questions", i, "id"], message: "Each question needs a different key." });
    ids.add(q.id);
    if (new Set(q.options).size !== q.options.length) ctx.addIssue({ code: "custom", path: ["questions", i, "options"], message: "Each answer can be listed once." });
    if (q.projects?.some((v) => !seen.has(v))) ctx.addIssue({ code: "custom", path: ["questions", i, "projects"], message: "Choose from this form's own projects." });
  });
});

/** 403 body when the signed-in Organization is not linked to a Pulse tenant yet. */
export const OrgNotLinked = z.object({ error: z.literal("org_not_linked"), orgId: z.string() });
